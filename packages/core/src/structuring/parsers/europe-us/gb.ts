/**
 * United Kingdom (`parser.gb`). chromium-i18n `%A%n%C%n%Z`, upper `CZ`, zip with every outward form
 * plus `GIR 0AA` and `BFPO n`; UPU (Royal Mail): number before the street, the post town in capitals,
 * the postcode last; the county is not needed.
 * - PstCd: `AN NAA` … `AANA NAA`, `GIR 0AA`, `BFPO 61` at the end of a line (span when written in
 *   capitals with the space; otherwise `postcode-format.gb@1`, which only upper-cases and inserts the
 *   space).
 * - TwnNm: the text before the postcode on its line, else the previous segment or line.
 * - CtrySubDvsn: a county from the closed list below, between the post town and the postcode.
 * - BldgNb + StrtNm: `10 Downing Street`; a number-less line ending in a street type -> StrtNm only.
 * - Room: `Flat 3`; BldgNm: a number-less line ending in a building word (`Rose Cottage`).
 * - PstBx: `PO Box 123` -> `123`.
 */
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
  sub,
  withoutTrailingCountry,
} from "./common.js";

/** Counties used in GB postal addresses (former postal counties and Northern Irish counties). */
export const GB_COUNTIES: readonly string[] = Object.freeze([
  "AVON",
  "BEDFORDSHIRE",
  "BERKSHIRE",
  "BUCKINGHAMSHIRE",
  "CAMBRIDGESHIRE",
  "CHESHIRE",
  "CLEVELAND",
  "CORNWALL",
  "CUMBRIA",
  "DERBYSHIRE",
  "DEVON",
  "DORSET",
  "COUNTY DURHAM",
  "DURHAM",
  "EAST SUSSEX",
  "ESSEX",
  "GLOUCESTERSHIRE",
  "HAMPSHIRE",
  "HEREFORDSHIRE",
  "HERTFORDSHIRE",
  "ISLE OF WIGHT",
  "KENT",
  "LANCASHIRE",
  "LEICESTERSHIRE",
  "LINCOLNSHIRE",
  "MERSEYSIDE",
  "MIDDLESEX",
  "NORFOLK",
  "NORTH YORKSHIRE",
  "NORTHAMPTONSHIRE",
  "NORTHUMBERLAND",
  "NOTTINGHAMSHIRE",
  "OXFORDSHIRE",
  "RUTLAND",
  "SHROPSHIRE",
  "SOMERSET",
  "SOUTH YORKSHIRE",
  "STAFFORDSHIRE",
  "SUFFOLK",
  "SURREY",
  "TYNE AND WEAR",
  "WARWICKSHIRE",
  "WEST MIDLANDS",
  "WEST SUSSEX",
  "WEST YORKSHIRE",
  "WILTSHIRE",
  "WORCESTERSHIRE",
  "GREATER MANCHESTER",
  "ABERDEENSHIRE",
  "ANGUS",
  "ARGYLL",
  "AYRSHIRE",
  "FIFE",
  "LANARKSHIRE",
  "MIDLOTHIAN",
  "WEST LOTHIAN",
  "EAST LOTHIAN",
  "PERTHSHIRE",
  "CLWYD",
  "DYFED",
  "GWENT",
  "GWYNEDD",
  "POWYS",
  "MID GLAMORGAN",
  "SOUTH GLAMORGAN",
  "WEST GLAMORGAN",
  "COUNTY ANTRIM",
  "COUNTY ARMAGH",
  "COUNTY DOWN",
  "COUNTY FERMANAGH",
  "COUNTY LONDONDERRY",
  "COUNTY TYRONE",
  "CO ANTRIM",
  "CO ARMAGH",
  "CO DOWN",
  "CO FERMANAGH",
  "CO LONDONDERRY",
  "CO TYRONE",
]);

const STREET_TYPES = new Set([
  "STREET",
  "ST",
  "ST.",
  "ROAD",
  "RD",
  "RD.",
  "LANE",
  "LN",
  "AVENUE",
  "AVE",
  "DRIVE",
  "DR",
  "CLOSE",
  "WAY",
  "GARDENS",
  "PLACE",
  "CRESCENT",
  "TERRACE",
  "SQUARE",
  "GROVE",
  "ROW",
  "WALK",
  "MEWS",
  "HILL",
  "PARADE",
  "GREEN",
  "VIEW",
  "RISE",
]);

const BUILDING_WORDS = new Set([
  "HOUSE",
  "COURT",
  "COTTAGE",
  "BUILDING",
  "MANSIONS",
  "LODGE",
  "TOWER",
  "CHAMBERS",
  "HALL",
  "FARM",
  "MILL",
]);

const POSTCODE = /(?<![\p{L}\p{N}])(?:GIR ?0AA|BFPO ?\d{1,4}|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})$/iu;
const NUMBER_FIRST = /^(?<no>\d{1,4}[a-z]?(?:-\d{1,4}[a-z]?)?)\s+(?<str>\p{L}.*)$/diu;
const FLAT = /^(?:flat|apartment)\s+(?<id>[a-z0-9]{1,6})$/diu;
const PO_BOX = /^p\.?\s?o\.?\s+box\s+(?<box>\d{1,8})$/diu;
const COUNTY = new Set(GB_COUNTIES);
const COUNTY_SUFFIX = new RegExp(
  `^(?<town>.*\\S)\\s+(?<c>${[...GB_COUNTIES]
    .sort((x, y) => y.length - x.length)
    .map((c) => c.split(" ").join("\\s+"))
    .join("|")})$`,
  "iud",
);

const lastWord = (s: string) => s.trim().split(/\s+/u).pop()?.toUpperCase() ?? "";
const isCounty = (s: string) => COUNTY.has(s.toUpperCase().replace(/\s+/gu, " "));

interface Pos {
  readonly line: number;
  readonly seg: number;
}

/** The segment before `p` (same line, else the last of the previous line), or null. */
function prev(lines: readonly AddressLine[], p: Pos): Pos | null {
  if (p.seg > 0) return { line: p.line, seg: p.seg - 1 };
  for (let l = p.line - 1; l >= 0; l--) {
    const n = (lines[l] as AddressLine).segments.length;
    if (n > 0) return { line: l, seg: n - 1 };
  }
  return null;
}

const segAt = (lines: readonly AddressLine[], p: Pos) =>
  (lines[p.line] as AddressLine).segments[p.seg] as Seg;

function parseGb(input: ParserInput): ReturnType<Parser["parse"]> {
  const { text } = input;
  const lines = addressLines(input);
  const out = new Collector();
  const boxes = findPoBoxes(text, lines, PO_BOX);
  const isBox = (s: Seg) => boxes.some((b) => b.seg.start === s.start);
  for (const b of boxes) out.add(spanOf("PstBx", b.box));

  const anchors: Array<{ at: Pos; pc: Seg; before: Seg | null }> = [];
  lines.forEach((l, line) => {
    l.segments.forEach((raw, seg) => {
      if (isBox(raw)) return;
      const s = withoutTrailingCountry(text, raw, "GB");
      if (!s) return;
      const m = POSTCODE.exec(s.text);
      if (!m) return;
      const pc = sub(text, s, m.index, s.text.length);
      if (pc) anchors.push({ at: { line, seg }, pc, before: sub(text, s, 0, m.index) });
    });
  });
  if (anchors.length !== 1) return out.emit();
  const a = anchors[0] as (typeof anchors)[number];
  out.add(postcodeOf("GB", a.pc));

  // Post town (and county), then everything above it.
  let townPos: Pos | null = null;
  let town: Seg | null = null;
  const acceptTown = (s: Seg | null): Seg | null =>
    s && /\p{L}/u.test(s.text) && !/\d/u.test(s.text) && !isBox(s) ? s : null;
  if (a.before) {
    // `GUILDFORD SURREY GU1 1AA`: a county at the end of the town text.
    let t: Seg = a.before;
    const m = COUNTY_SUFFIX.exec(t.text);
    const ct = m ? groupSeg(text, t, m, "c") : null;
    const tw = m ? groupSeg(text, t, m, "town") : null;
    if (ct && tw) {
      out.add(spanOf("CtrySubDvsn", ct));
      t = tw;
    }
    town = acceptTown(t);
    townPos = town ? a.at : null;
  } else {
    let p = prev(lines, a.at);
    if (p && isCounty(segAt(lines, p).text)) {
      out.add(spanOf("CtrySubDvsn", segAt(lines, p)));
      p = prev(lines, p);
    }
    if (p) {
      town = acceptTown(segAt(lines, p));
      townPos = town ? p : null;
    }
  }
  if (!town || !townPos) return out.emit();
  out.add(spanOf("TwnNm", town));

  // Above the post town: the street within two lines, then flat and building name lines at most
  // one line above the street (a party name further up is never read as a building).
  let streetFound = false;
  let streetLine = -1;
  for (let p = prev(lines, townPos); p && townPos.line - p.line <= 3; p = prev(lines, p)) {
    if (streetFound && p.line < streetLine - 1) break;
    const s = segAt(lines, p);
    if (isBox(s)) continue;
    const flat = FLAT.exec(s.text);
    if (flat) {
      out.add(spanOf("Room", groupSeg(text, s, flat, "id") ?? s));
      continue;
    }
    const nearEnough = townPos.line - p.line <= 2;
    const nf = NUMBER_FIRST.exec(s.text);
    if (nf && !streetFound && nearEnough) {
      const no = groupSeg(text, s, nf, "no");
      const str = groupSeg(text, s, nf, "str");
      if (no && str && !/\d/u.test(str.text)) {
        out.add(spanOf("BldgNb", no));
        out.add(spanOf("StrtNm", str));
        streetFound = true;
        streetLine = p.line;
      }
      continue;
    }
    if (/\d/u.test(s.text)) continue;
    const word = lastWord(s.text);
    if (STREET_TYPES.has(word) && !streetFound && nearEnough && s.text.includes(" ")) {
      out.add(spanOf("StrtNm", s));
      streetFound = true;
      streetLine = p.line;
    } else if (BUILDING_WORDS.has(word) && s.text.includes(" ")) {
      out.add(spanOf("BldgNm", s));
    }
  }
  return out.emit();
}

export const GB_PARSER: Parser = Object.freeze({
  id: "parser.gb",
  version: 1,
  countries: Object.freeze(["GB"]),
  parse: parseGb,
});
