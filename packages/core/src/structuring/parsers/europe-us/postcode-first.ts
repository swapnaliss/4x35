/**
 * The shared engine for countries that write the postcode before the town (`%Z %C`): DE, FR, NL,
 * ES and IT (chromium-i18n `fmt`). It finds the one postcode anchor in the record, reads the town
 * after it, and hands the street segments (before it on the same line, else the nearest address line
 * above) to the country's street rule. Zero or several anchors: no PstCd, TwnNm, CtrySubDvsn or
 * street at all (P-PAR-6). PO box segments never count as anchors or streets.
 */
import type { Candidate } from "../../../proposal.js";
import type { ParserInput } from "../types.js";
import {
  type AddressLine,
  Collector,
  findPoBoxes,
  postcodeOf,
  type Seg,
  spanOf,
  sub,
} from "./common.js";

export interface PostcodeFirstRules {
  readonly country: string;
  /** Global (`g`), Unicode regex finding postcode tokens (with any CEPT prefix) inside a segment. */
  readonly postcode: RegExp;
  /** Anchored PO box pattern with a `box` group (flags `iud`). */
  readonly poBox: RegExp;
  /** Emits TwnNm (and CtrySubDvsn) from the text after the postcode. */
  readonly town: (text: string, seg: Seg, out: Collector) => void;
  /** Emits street elements from the street segments (in line order). */
  readonly street: (text: string, segs: readonly Seg[], out: Collector) => void;
  /** A segment that means "no street here" (Packstation, ...): the street is left for review. */
  readonly noStreet?: RegExp;
}

interface Anchor {
  readonly line: number;
  readonly segIndex: number;
  readonly pc: Seg;
  readonly before: Seg | null;
  readonly after: Seg | null;
}

export function parsePostcodeFirst(
  input: ParserInput,
  lines: readonly AddressLine[],
  rules: PostcodeFirstRules,
): Candidate[] {
  const { text } = input;
  const out = new Collector();
  const boxes = findPoBoxes(text, lines, rules.poBox);
  const isBox = (s: Seg) => boxes.some((b) => b.seg.start === s.start);
  for (const b of boxes) out.add(spanOf("PstBx", b.box));

  const anchors: Anchor[] = [];
  lines.forEach((l, line) => {
    l.segments.forEach((seg, segIndex) => {
      if (isBox(seg)) return;
      const re = new RegExp(rules.postcode.source, rules.postcode.flags);
      for (let m = re.exec(seg.text); m !== null; m = re.exec(seg.text)) {
        const pc = sub(text, seg, m.index, m.index + m[0].length);
        if (!pc) continue;
        anchors.push({
          line,
          segIndex,
          pc,
          before: sub(text, seg, 0, m.index),
          after: sub(text, seg, m.index + m[0].length, seg.text.length),
        });
      }
    });
  });
  if (anchors.length !== 1) return out.emit();
  const a = anchors[0] as Anchor;
  const here = lines[a.line] as AddressLine;

  out.add(postcodeOf(rules.country, a.pc));

  // Town: after the postcode in its segment, else the next segment, else the next line's first.
  const townSource =
    a.after ??
    here.segments[a.segIndex + 1] ??
    (a.segIndex === here.segments.length - 1 ? lines[a.line + 1]?.segments[0] : undefined) ??
    null;
  if (townSource && !isBox(townSource)) rules.town(text, townSource, out);

  // Street: the segments before the postcode on its line, else the nearest line above.
  let street: Seg[] = here.segments.slice(0, a.segIndex);
  if (a.before) street.push(a.before);
  if (street.length === 0) {
    for (let i = a.line - 1; i >= 0; i--) {
      const segs = (lines[i] as AddressLine).segments.filter((s) => !isBox(s));
      if (segs.length > 0) {
        street = segs;
        break;
      }
    }
  }
  street = street.filter((s) => !isBox(s));
  const blocked = rules.noStreet ? street.some((s) => rules.noStreet?.test(s.text)) : false;
  if (street.length > 0 && !blocked) rules.street(text, street, out);
  return out.emit();
}

/**
 * Street name then house number (DE, NL, IT): the last segment as `<street> <number>`, or a last
 * segment that is only a number after a street segment (`Via Roma, 12`).
 */
export function streetThenNumber(
  text: string,
  segs: readonly Seg[],
  number: string,
  out: Collector,
): void {
  const last = segs[segs.length - 1];
  if (!last) return;
  const both = new RegExp(`^(?<str>.*?\\p{L}.*?)\\s+(?<no>${number})$`, "iud").exec(last.text);
  if (both) {
    const str = both.indices?.groups?.str;
    const no = both.indices?.groups?.no;
    const s = str ? sub(text, last, str[0], str[1]) : null;
    const n = no ? sub(text, last, no[0], no[1]) : null;
    if (s && n) {
      out.add(spanOf("StrtNm", s));
      out.add(spanOf("BldgNb", n));
    }
    return;
  }
  const prev = segs[segs.length - 2];
  if (prev && new RegExp(`^(?:${number})$`, "iu").test(last.text) && /\p{L}/u.test(prev.text)) {
    if (/\d/u.test(prev.text)) return;
    out.add(spanOf("StrtNm", prev));
    out.add(spanOf("BldgNb", last));
  }
}
