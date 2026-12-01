/**
 * Shared helpers for the DE, GB, US, FR, NL, ES and IT parsers (M2-13, spec `parsers-europe-us`).
 *
 * Every helper works on absolute offsets into `input.text` (the NFC record input), so a candidate's
 * value is always `input.text.slice(start, end)` (span) or a `postcode-format.<cc>@1` replay of that
 * slice (transform). Nothing here builds a value from anything else: no expansion, no case change, no
 * shortening (P-PAR-1, P-PAR-2). The `Collector` emits an element only when exactly one candidate
 * claims it and no two candidates share an input character (P-PAR-5, P-PAR-6).
 */
import type { Element } from "../../../elements.js";
import type { Candidate } from "../../../proposal.js";
import { nfc, recordInput } from "../../../provenance.js";
import { resolveCountry } from "../../../transforms/country-alias.js";
import { getTransform } from "../../../transforms/table.js";
import { countryFormat, zipPattern } from "../../chromium.js";
import type { ParserInput } from "../types.js";

/** `[start, end)` into `input.text`, with the text it covers. */
export interface Seg {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** One address line that survived the skip rules, split at commas into trimmed segments. */
export interface AddressLine {
  /** Index into the record's `originalLines`. */
  readonly index: number;
  /** The line's content (after any MT option F code), trimmed. */
  readonly content: Seg;
  readonly segments: readonly Seg[];
}

const WS = /\s/u;
const LETTER = /\p{L}/u;

/** Trim whitespace off both ends of `[start, end)`; null when nothing is left. */
export function trimSeg(text: string, start: number, end: number): Seg | null {
  let s = start;
  let e = end;
  while (s < e && WS.test(text.charAt(s))) s++;
  while (e > s && WS.test(text.charAt(e - 1))) e--;
  return s < e ? { start: s, end: e, text: text.slice(s, e) } : null;
}

/** A sub-range of a segment by offsets relative to the segment's text, trimmed. */
export function sub(text: string, seg: Seg, from: number, to: number): Seg | null {
  return trimSeg(text, seg.start + from, seg.start + to);
}

/** Split `[start, end)` at commas into trimmed, non-empty segments. */
export function splitSegments(text: string, start: number, end: number): Seg[] {
  const out: Seg[] = [];
  let at = start;
  for (let i = start; i <= end; i++) {
    if (i === end || text.charAt(i) === ",") {
      const s = trimSeg(text, at, i);
      if (s) out.push(s);
      at = i + 1;
    }
  }
  return out;
}

/** Whitespace-separated tokens of a segment. */
export function tokens(text: string, seg: Seg): Seg[] {
  const out: Seg[] = [];
  const re = /\S+/gu;
  const body = text.slice(seg.start, seg.end);
  for (let m = re.exec(body); m !== null; m = re.exec(body)) {
    const start = seg.start + m.index;
    out.push({ start, end: start + m[0].length, text: m[0] });
  }
  return out;
}

const OPTION_F_CODE = /^\s*([1-8])\//u;
const OPTION_F_TOWN = /^\s*3\/(?:[A-Za-z]{2}\/)?/u;
const CARE_OF = /^c\s*\/\s*o\b/iu;

/** Whether a piece of text, as a whole, names the given country (or any country when null). */
export function namesCountry(text: string, country: string | null): boolean {
  const r = resolveCountry(text);
  if (!r) return false;
  // A two- or three-letter code counts only in upper case: `de`, `it`, `es` are words.
  if ((r.kind === "alpha2" || r.kind === "alpha3") && text !== text.toUpperCase()) return false;
  return country === null || r.alpha2 === country;
}

/**
 * The record's address lines: the country line, empty lines, account lines (`/...`), `C/O` lines,
 * lines that are only a country, and MT option F name/identifier lines (`1/`, `4/`..`8/`) are
 * skipped; option F `2/` and `3/CC/` codes are cut off the content.
 */
export function addressLines(input: ParserInput): AddressLine[] {
  const out: AddressLine[] = [];
  for (const line of input.lines) {
    if (line.index === input.countryLine) continue;
    let from = 0;
    if (input.mtOptionF) {
      const code = OPTION_F_CODE.exec(line.text);
      if (code) {
        if (code[1] !== "2" && code[1] !== "3") continue;
        from =
          code[1] === "3"
            ? (OPTION_F_TOWN.exec(line.text)?.[0].length ?? code[0].length)
            : code[0].length;
      }
    }
    const content = trimSeg(input.text, line.start + from, line.start + line.text.length);
    if (!content) continue;
    if (content.text.startsWith("/")) continue;
    if (CARE_OF.test(content.text)) continue;
    if (namesCountry(content.text, null)) continue;
    const segments = splitSegments(input.text, content.start, content.end).filter(
      (s) => !namesCountry(s.text, input.country),
    );
    if (segments.length === 0) continue;
    out.push({ index: line.index, content, segments });
  }
  return out;
}

/** Drop trailing tokens (up to three) that together name the settled country. */
export function withoutTrailingCountry(text: string, seg: Seg, country: string): Seg | null {
  const toks = tokens(text, seg);
  for (let n = Math.min(3, toks.length - 1); n >= 1; n--) {
    const first = toks[toks.length - n];
    if (!first) continue;
    if (namesCountry(text.slice(first.start, seg.end), country)) {
      const last = toks[toks.length - n - 1];
      return last ? trimSeg(text, seg.start, last.end) : null;
    }
  }
  return seg;
}

export function hasLetter(s: string): boolean {
  return LETTER.test(s);
}

/** A span candidate over `seg`. */
export function spanOf(element: Element, seg: Seg): Candidate {
  return {
    element,
    value: seg.text,
    provenance: { kind: "span", span: { start: seg.start, end: seg.end } },
  };
}

/**
 * A PstCd candidate (spec R3.2-R3.4): the `postcode-format.<cc>@1` replay when it changes the text
 * into a form the country's chromium `zip` accepts (case-sensitive); else the span as written when
 * the pattern accepts it; else null (the field stays empty).
 */
export function postcodeOf(country: string, seg: Seg): Candidate | null {
  const zip = zipPattern(country);
  if (zip === undefined) return null;
  const valid = new RegExp(`^(?:${zip})$`, "u");
  const id = `postcode-format.${country.toLowerCase()}`;
  const value = getTransform(id, 1)?.apply(seg.text) ?? seg.text;
  if (value === seg.text || !valid.test(value)) {
    return valid.test(seg.text) ? spanOf("PstCd", seg) : null;
  }
  return {
    element: "PstCd",
    value,
    provenance: {
      kind: "transform",
      transform: { id, version: 1 },
      source: { start: seg.start, end: seg.end },
    },
  };
}

const sourceOf = (c: Candidate) =>
  c.provenance.kind === "span"
    ? c.provenance.span
    : c.provenance.kind === "transform"
      ? c.provenance.source
      : null;

const elementOf = (c: Candidate) => (typeof c.element === "string" ? c.element : c.element.element);

/**
 * Collects candidates and emits only the settled ones: an element offered twice (with any values) is
 * dropped entirely, and two candidates whose source spans overlap are both dropped.
 */
export class Collector {
  private readonly items: Candidate[] = [];

  add(c: Candidate | null | undefined): void {
    if (c && c.value.length > 0) this.items.push(c);
  }

  emit(): Candidate[] {
    const count = new Map<Element, number>();
    for (const c of this.items) count.set(elementOf(c), (count.get(elementOf(c)) ?? 0) + 1);
    const single = this.items.filter((c) => count.get(elementOf(c)) === 1);
    return single.filter((c) => {
      const a = sourceOf(c);
      if (!a) return false;
      return !single.some((d) => {
        if (d === c) return false;
        const b = sourceOf(d);
        return b !== null && a.start < b.end && b.start < a.end;
      });
    });
  }
}

/** Run a regex anchored on a segment's text; group offsets are relative to the segment. */
export function matchSeg(re: RegExp, seg: Seg): RegExpExecArray | null {
  return re.exec(seg.text);
}

/** The trimmed segment covering a named group of a `d`-flag match, or null. */
export function groupSeg(text: string, seg: Seg, m: RegExpExecArray, name: string): Seg | null {
  const ix = m.indices?.groups?.[name];
  if (!ix) return null;
  return sub(text, seg, ix[0], ix[1]);
}

/** `Postfach 12 34`, `PO Box 5`, ...: the box number as written, from a keyword pattern with a `box` group. */
export function poBoxOf(text: string, seg: Seg, re: RegExp): Seg | null {
  const m = re.exec(seg.text);
  return m ? groupSeg(text, seg, m, "box") : null;
}

/** All segments in the record that match a PO box keyword pattern. */
export function findPoBoxes(
  text: string,
  lines: readonly AddressLine[],
  re: RegExp,
): Array<{ line: number; seg: Seg; box: Seg }> {
  const out: Array<{ line: number; seg: Seg; box: Seg }> = [];
  lines.forEach((l, line) => {
    for (const seg of l.segments) {
      const box = poBoxOf(text, seg, re);
      if (box) out.push({ line, seg, box });
    }
  });
  return out;
}

/**
 * The `ParserInput` the pipeline builds for a record (same NFC text and line offsets as
 * `runPipeline`), for callers that run a parser on its own: tests, the fixture report, evals.
 */
export function parserInputFor(
  originalLines: readonly string[],
  country: string,
  options: { countryLine?: number | null; mtOptionF?: boolean } = {},
): ParserInput {
  const format = countryFormat(country);
  if (!format) throw new RangeError(`parserInputFor: no chromium-i18n format for ${country}`);
  let at = 0;
  const lines = originalLines.map((raw, index) => {
    const t = nfc(raw);
    const line = { index, text: t, start: at };
    at += t.length + 1;
    return line;
  });
  return {
    text: nfc(recordInput(originalLines)),
    lines,
    country,
    format,
    countryLine: options.countryLine ?? null,
    mtOptionF: options.mtOptionF === true,
  };
}

/** A town-like value: has a letter and is not only a keyword or number. */
export function townSeg(text: string, seg: Seg | null, country: string): Seg | null {
  if (!seg) return null;
  const t = withoutTrailingCountry(text, seg, country);
  return t && hasLetter(t.text) ? t : null;
}
