/**
 * United States (`parser.us`). chromium-i18n `%A%n%C, %S %Z`, upper `CS`, zip
 * `(\d{5})(?:[ \-](\d{4}))?`, `sub_keys` the state codes; UPU (USPS Pub. 28): number before the
 * street, units after it, `CITY, ST 12345` last.
 * - TwnNm, CtrySubDvsn, PstCd: `City, ST 12345`, `City ST 12345-6789`, `City, ST, 12345`, and the
 *   ZIP alone on the line after `City, ST`. ST must be a chromium US `sub_key` written in capitals, else
 *   the line is no anchor. No `postcode-format.us` exists, so the ZIP is a span or nothing.
 * - BldgNb + StrtNm: `123 Main St`; units `Apt 4B`, `Suite 200`, `Ste 200`, `Unit 5`, `Rm 3`, `#5`
 *   -> Room; `Fl 3`, `Floor 3` -> Flr (same line or their own line).
 * - PstBx: `PO Box 123`, `P.O. Box 123` -> `123`.
 */
import { countryFormat } from "../../chromium.js";
import type { Parser, ParserInput } from "../types.js";
import {
  type AddressLine,
  addressLines,
  Collector,
  findPoBoxes,
  groupSeg,
  postcodeOf,
  type Seg,
  spanOf,
  withoutTrailingCountry,
} from "./common.js";

const STATES = new Set(countryFormat("US")?.subKeys ?? []);
const ZIP = String.raw`\d{5}(?:[- ]\d{4})?`;
const CITY_ST_ZIP = new RegExp(
  `^(?<city>.*?\\p{L}.*?)\\s+(?<st>[a-z]{2})\\.?\\s+(?<zip>${ZIP})$`,
  "iud",
);
const ST_ZIP = new RegExp(`^(?<st>[a-z]{2})\\.?\\s+(?<zip>${ZIP})$`, "iud");
const ZIP_ONLY = new RegExp(`^(?<zip>${ZIP})$`, "ud");
const ST_ONLY = /^(?<st>[a-z]{2})\.?$/diu;
const UNIT_WORD = String.raw`(?:apt|apartment|suite|ste|unit|rm|room)\.?\s+(?<unit>[a-z0-9-]{1,6})|(?:fl|floor)\.?\s+(?<flr>\d{1,3})`;
const UNIT_HASH = String.raw`#\s?(?<hash>[a-z0-9-]{1,6})`;
const UNIT_KW = `${UNIT_WORD}|${UNIT_HASH}`;
const STREET = new RegExp(
  `^(?<no>\\d{1,6}[a-z]?(?:-\\d{1,6})?)\\s+(?<str>\\p{L}.*?)(?:\\s+(?:${UNIT_WORD})|\\s*${UNIT_HASH})?$`,
  "iud",
);
const UNIT_ONLY = new RegExp(`^(?:${UNIT_KW})$`, "iud");
const PO_BOX = /^(?:p\.?\s?o\.?\s?box|post\s+office\s+box)\s+(?<box>\d{1,8})$/diu;

interface Anchor {
  readonly city: Seg;
  readonly st: Seg;
  readonly zip: Seg;
  /** Line and segment of the city. */
  readonly line: number;
  readonly seg: number;
}

/** A chromium US `sub_key` as written in capitals (spec R9.2): `vt` is no state and no anchor. */
const isState = (s: Seg) => STATES.has(s.text);

function unit(text: string, seg: Seg, m: RegExpExecArray, out: Collector): void {
  const room = groupSeg(text, seg, m, "unit") ?? groupSeg(text, seg, m, "hash");
  if (room) out.add(spanOf("Room", room));
  const flr = groupSeg(text, seg, m, "flr");
  if (flr) out.add(spanOf("Flr", flr));
}

function findAnchors(text: string, lines: readonly AddressLine[]): Anchor[] {
  const found: Anchor[] = [];
  lines.forEach((l, line) => {
    const segs = l.segments.map((s) => withoutTrailingCountry(text, s, "US"));
    segs.forEach((s, seg) => {
      if (!s) return;
      let m = CITY_ST_ZIP.exec(s.text);
      if (m) {
        const city = groupSeg(text, s, m, "city");
        const st = groupSeg(text, s, m, "st");
        const zip = groupSeg(text, s, m, "zip");
        if (city && st && zip && isState(st)) found.push({ city, st, zip, line, seg });
        return;
      }
      m = ST_ZIP.exec(s.text);
      if (m) {
        const st = groupSeg(text, s, m, "st");
        const zip = groupSeg(text, s, m, "zip");
        const city = seg > 0 ? segs[seg - 1] : null;
        if (city && st && zip && isState(st) && /\p{L}/u.test(city.text)) {
          found.push({ city, st, zip, line, seg: seg - 1 });
        }
        return;
      }
      m = ZIP_ONLY.exec(s.text);
      if (!m) return;
      const zip = groupSeg(text, s, m, "zip");
      // `City, ST, 12345` on one line, or `City, ST` then the ZIP alone on the next line.
      let stSeg: Seg | null = null;
      let cityAt: { line: number; seg: number } | null = null;
      if (seg >= 2) {
        stSeg = segs[seg - 1] ?? null;
        cityAt = { line, seg: seg - 2 };
      } else if (seg === 0 && segs.length === 1 && line > 0) {
        const above = (lines[line - 1] as AddressLine).segments;
        if (above.length >= 2) {
          stSeg = above[above.length - 1] ?? null;
          cityAt = { line: line - 1, seg: above.length - 2 };
        }
      }
      if (!zip || !stSeg || !cityAt) return;
      const stm = ST_ONLY.exec(stSeg.text);
      const st = stm ? groupSeg(text, stSeg, stm, "st") : null;
      const city = (lines[cityAt.line] as AddressLine).segments[cityAt.seg] ?? null;
      if (st && city && isState(st) && /\p{L}/u.test(city.text)) {
        found.push({ city, st, zip, ...cityAt });
      }
    });
  });
  return found;
}

function parseUs(input: ParserInput): ReturnType<Parser["parse"]> {
  const { text } = input;
  const lines = addressLines(input);
  const out = new Collector();
  const boxes = findPoBoxes(text, lines, PO_BOX);
  const isBox = (s: Seg) => boxes.some((b) => b.seg.start === s.start);
  for (const b of boxes) out.add(spanOf("PstBx", b.box));

  const anchors = findAnchors(text, lines);
  if (anchors.length !== 1) return out.emit();
  const a = anchors[0] as Anchor;
  if (/\d/u.test(a.city.text)) return out.emit();
  out.add(spanOf("TwnNm", a.city));
  out.add(spanOf("CtrySubDvsn", a.st));
  out.add(postcodeOf("US", a.zip));

  // Street: segments before the city on its line, else up to two lines above (units may have
  // their own line between the street and the city).
  const here = (lines[a.line] as AddressLine).segments.slice(0, a.seg);
  const candidates: Seg[][] = here.length > 0 ? [here] : [];
  if (here.length === 0) {
    for (let l = a.line - 1; l >= 0 && l >= a.line - 2; l--) {
      candidates.push([...(lines[l] as AddressLine).segments]);
    }
  }
  let streetFound = false;
  for (const segs of candidates) {
    if (streetFound) break;
    for (const s of segs) {
      if (isBox(s)) continue;
      const u = UNIT_ONLY.exec(s.text);
      if (u) {
        unit(text, s, u, out);
        continue;
      }
      const m = STREET.exec(s.text);
      if (!m || streetFound) continue;
      const no = groupSeg(text, s, m, "no");
      const str = groupSeg(text, s, m, "str");
      if (no && str) {
        out.add(spanOf("BldgNb", no));
        out.add(spanOf("StrtNm", str));
        unit(text, s, m, out);
        streetFound = true;
      }
    }
  }
  return out.emit();
}

export const US_PARSER: Parser = Object.freeze({
  id: "parser.us",
  version: 1,
  countries: Object.freeze(["US"]),
  parse: parseUs,
});
