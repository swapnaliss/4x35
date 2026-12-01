/**
 * Shared machinery for the JP, IN, CN, SG, HK, AE and BR parsers (M2-12; spec
 * `.kiro/specs/parsers-asia-mideast-brazil/`). Pure: no I/O.
 *
 * A parser reads the record's NFC lines, skips what is never an address element (the labelled
 * country line, account lines, `C/O` lines, MT101 option F `1/` name lines, a trailing country
 * token) and splits each remaining line into comma-separated segments with offsets into
 * `input.text`. Rules then claim character ranges through a `Builder`:
 * - a value is always `text.slice(start, end)` (`span`) or a closed-table transform of it;
 * - a range is never claimed twice (P-PAR-5), and an element is emitted at most once;
 * - a value is never shortened (P-PAR-2): a rule claims whole tokens, and an over-length value is
 *   emitted whole for the Proposal constructor to flag.
 * Anything no rule settles is left unclaimed and unemitted (P-PAR-6).
 */
import type { Element } from "../../../elements.js";
import type { Candidate, Finding } from "../../../proposal.js";
import { nfc, recordInput } from "../../../provenance.js";
import { resolveCountry } from "../../../transforms/country-alias.js";
import type { TransformRef } from "../../../transforms/table.js";
import { type CountryFormat, countryFormat } from "../../chromium.js";
import type { Parser, ParserInput } from "../types.js";

/** A rule's record of a candidate it produced: for M2-15's validators. */
export interface CandidateFlag {
  readonly element: Element;
  /** The rule that produced the candidate, e.g. `jp.postcode`. */
  readonly rule: string;
  /** PstCd only: whether the value matches the country's chromium-i18n `zip` pattern. */
  readonly zipMatch?: boolean;
}

export interface ParseResult {
  readonly candidates: readonly Candidate[];
  readonly findings: readonly Finding[];
  readonly flags: readonly CandidateFlag[];
}

/**
 * A `Parser` that also reports findings and per-candidate flags. `parse` returns
 * `analyse(input).candidates`, so the pipeline (which reads `parse` only) sees the same values.
 */
export interface GroupParser extends Parser {
  readonly analyse: (input: ParserInput) => ParseResult;
}

/** A trimmed range of `input.text`. */
export interface Piece {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface Segment extends Piece {
  /** Index of the line in `originalLines`. */
  readonly line: number;
  /** Position of the segment in its line (0-based) and the line's segment count. */
  readonly pos: number;
  readonly count: number;
}

export interface PreparedLine extends Piece {
  readonly index: number;
  readonly segments: readonly Segment[];
}

const TRIM_CHARS = /[\s,;]/u;

/** Shrinks `[start, end)` over whitespace, commas and semicolons at both ends. */
export function trimRange(text: string, start: number, end: number): Piece | null {
  let s = start;
  let e = end;
  while (s < e && TRIM_CHARS.test(text.charAt(s))) s++;
  while (e > s && TRIM_CHARS.test(text.charAt(e - 1))) e--;
  return s < e ? { start: s, end: e, text: text.slice(s, e) } : null;
}

/** Whitespace-delimited words of a piece, with absolute offsets. */
export function words(piece: Piece): Piece[] {
  const out: Piece[] = [];
  for (const m of piece.text.matchAll(/\S+/gu)) {
    const s = piece.start + (m.index ?? 0);
    out.push({ start: s, end: s + m[0].length, text: m[0] });
  }
  return out;
}

/** A sub-piece of `piece` from absolute `start` to `end`, trimmed. */
export function sub(text: string, start: number, end: number): Piece | null {
  return trimRange(text, start, end);
}

const ACCOUNT_LINE = /^\s*(?:\/|(?:A\/C|ACCT|ACCOUNT)\b)/iu;
const CARE_OF_LINE = /^\s*C\s?\/\s?O\b/iu;
const OPTION_F_CODE = /^\s*([1-8])\/(?:([A-Z]{2})\/)?/u;

/** The country token at the end of a line, when it names `country`: its start offset in the line. */
function trailingCountry(line: string, country: string): number | null {
  const ws = [...line.matchAll(/[^\s,;]+/gu)];
  for (let n = Math.min(3, ws.length); n >= 1; n--) {
    const first = ws[ws.length - n];
    if (!first || first.index === undefined) continue;
    const tail = line.slice(first.index).replace(/[\s,;.]+$/u, "");
    if (resolveCountry(tail)?.alpha2 === country) return first.index;
  }
  return null;
}

/**
 * The record's usable lines, each split into segments. Skips the labelled country line, account
 * and `C/O` lines, MT101 option F `1/` lines (and strips the `2/`, `3/CC/` codes), and a trailing
 * token that names the parser's country.
 */
export function prepare(input: ParserInput): PreparedLine[] {
  const out: PreparedLine[] = [];
  for (const line of input.lines) {
    if (input.countryLine !== null && line.index === input.countryLine) continue;
    let content = line.text;
    let offset = 0;
    if (input.mtOptionF) {
      const m = OPTION_F_CODE.exec(content);
      if (m) {
        if (m[1] !== "2" && m[1] !== "3") continue;
        offset = m[0].length;
        content = content.slice(offset);
      }
    }
    if (ACCOUNT_LINE.test(content) || CARE_OF_LINE.test(content)) continue;
    const cut = trailingCountry(content, input.country);
    if (cut !== null) content = content.slice(0, cut);
    const base = line.start + offset;
    const piece = trimRange(input.text, base, base + content.length);
    if (!piece) continue;
    const raw: Piece[] = [];
    let at = base;
    for (const part of content.split(/[,;]/u)) {
      const p = trimRange(input.text, at, at + part.length);
      if (p) raw.push(p);
      at += part.length + 1;
    }
    const segments = raw.map((p, pos) => ({ ...p, line: line.index, pos, count: raw.length }));
    out.push({ ...piece, index: line.index, segments });
  }
  return out;
}

/** Collects candidates while keeping claimed ranges disjoint and each element single. */
export class Builder {
  readonly candidates: Candidate[] = [];
  readonly findings: Finding[] = [];
  readonly flags: CandidateFlag[] = [];
  private readonly claimed: Array<readonly [number, number]> = [];

  constructor(
    readonly input: ParserInput,
    readonly format: CountryFormat,
  ) {}

  get text(): string {
    return this.input.text;
  }

  /** Whether no character of `[start, end)` is claimed. */
  free(start: number, end: number): boolean {
    return this.claimed.every(([s, e]) => end <= s || start >= e);
  }

  has(element: Element): boolean {
    return this.flags.some((f) => f.element === element);
  }

  /** Reserves a range without emitting a value (a placeholder, a landmark). */
  claim(start: number, end: number): boolean {
    if (start >= end || !this.free(start, end)) return false;
    this.claimed.push([start, end]);
    return true;
  }

  /** Emits `text.slice(start, end)` for `element` when the range is free and the element unset. */
  span(element: Element, start: number, end: number, rule: string): boolean {
    if (this.has(element) || !this.claim(start, end)) return false;
    const value = this.text.slice(start, end);
    this.candidates.push({ element, value, provenance: { kind: "span", span: { start, end } } });
    this.flags.push(this.flag(element, rule, value));
    return true;
  }

  spanPiece(element: Element, p: Piece | null | undefined, rule: string): boolean {
    return p ? this.span(element, p.start, p.end, rule) : false;
  }

  /** Emits a transform of `[start, end)`; the caller computes `value` with the same table entry. */
  transform(
    element: Element,
    transform: TransformRef,
    start: number,
    end: number,
    value: string,
    rule: string,
  ): boolean {
    if (this.has(element) || !this.claim(start, end)) return false;
    this.candidates.push({
      element,
      value,
      provenance: { kind: "transform", transform, source: { start, end } },
    });
    this.flags.push(this.flag(element, rule, value));
    return true;
  }

  finding(ruleId: string, message: string): void {
    if (this.findings.some((f) => f.ruleId === ruleId)) return;
    this.findings.push({ ruleId, severity: "warn", target: null, message });
  }

  /** The unclaimed, trimmed runs of a piece (claimed ranges split it). */
  freeRuns(piece: Piece): Piece[] {
    const cuts = this.claimed
      .filter(([s, e]) => s < piece.end && e > piece.start)
      .map(([s, e]) => [Math.max(s, piece.start), Math.min(e, piece.end)] as const)
      .sort((a, b) => a[0] - b[0]);
    const out: Piece[] = [];
    let at = piece.start;
    for (const [s, e] of cuts) {
      const p = trimRange(this.text, at, s);
      if (p) out.push(p);
      at = Math.max(at, e);
    }
    const last = trimRange(this.text, at, piece.end);
    if (last) out.push(last);
    return out;
  }

  /** The piece itself when no character of it is claimed. */
  whole(piece: Piece): Piece | null {
    return this.free(piece.start, piece.end) ? piece : null;
  }

  result(): ParseResult {
    return { candidates: this.candidates, findings: this.findings, flags: this.flags };
  }

  private flag(element: Element, rule: string, value: string): CandidateFlag {
    if (element !== "PstCd") return { element, rule };
    return { element, rule, zipMatch: this.format.zip ? this.format.zip.test(value) : false };
  }
}

/** Builds a `GroupParser` from a rule function. */
export function defineParser(
  country: string,
  rules: (b: Builder, lines: readonly PreparedLine[]) => void,
): GroupParser {
  const analyse = (input: ParserInput): ParseResult => {
    const b = new Builder(input, input.format);
    if (input.country === country) rules(b, prepare(input));
    return b.result();
  };
  return Object.freeze({
    id: `parser.${country.toLowerCase()}`,
    version: 1,
    countries: Object.freeze([country]),
    parse: (input: ParserInput) => analyse(input).candidates,
    analyse,
  });
}

/** Every segment of every prepared line, in order. */
export function allSegments(lines: readonly PreparedLine[]): Segment[] {
  return lines.flatMap((l) => l.segments);
}

/** Absolute range of capture group `g` of a `d`-flag match inside `piece`, trimmed. */
export function group(text: string, piece: Piece, m: RegExpExecArray, g: number): Piece | null {
  const at = m.indices?.[g];
  if (!at) return null;
  return trimRange(text, piece.start + at[0], piece.start + at[1]);
}

/** Folds case and Latin diacritics, for comparing a token against a name list (never a value). */
export function foldKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.\s-]+/gu, " ")
    .trim()
    .toUpperCase();
}

/** A lookup of names by `foldKey`. */
export function nameSet(names: readonly string[]): ReadonlySet<string> {
  return new Set(names.map(foldKey));
}

/** Letters, marks and digits: a span that starts or ends next to one of these cuts a word. */
export const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
/** Han, Hiragana, Katakana: scripts written without spaces, where a span may abut a neighbour. */
export const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const HAS_CJK = CJK_CHAR;

// --- Shared recognisers --------------------------------------------------------------------------

const B = "(?<![\\p{L}\\p{M}\\p{N}])";
const E = "(?![\\p{L}\\p{M}\\p{N}])";

const PO_BOX = new RegExp(
  `${B}(?:P\\.?\\s?O\\.?\\s?BOX|POB|POST\\s+BOX)(?:\\s+NO\\.?)?\\s*[.:#]?\\s*(\\d{1,10})${E}`,
  "giud",
);

/** `P.O. Box 123`, `PO BOX 123`, `POB 123`, `Post Box No. 123` -> PstBx `123`. */
export function poBox(b: Builder, segs: readonly Segment[], rule: string): void {
  for (const seg of segs) {
    for (const m of seg.text.matchAll(PO_BOX)) {
      const g = group(b.text, seg, m as RegExpExecArray, 1);
      if (g && b.span("PstBx", g.start, g.end, rule)) {
        // The keyword is part of the box designation, not free text for another rule.
        b.claim(seg.start + (m.index ?? 0), g.start);
      }
    }
  }
}

const ROOM = new RegExp(
  `${B}(?:FLAT|ROOM|RM\\.?|UNIT|OFFICE|SUITE|STE\\.?)(?:\\s*[.:#]\\s*|\\s+|(?=\\d))(?:NO\\.?\\s*)?[:#]?\\s*([A-Z]?\\d[\\dA-Z]{0,6}(?:-\\d{1,4}[A-Z]?)?|[A-Z])${E}`,
  "giud",
);

/** `Flat 4B`, `Room 1203`, `Unit 5`, `Office 1203`, `Suite 5` -> Room `4B` etc. */
export function room(b: Builder, segs: readonly Segment[], rule: string, re: RegExp = ROOM): void {
  for (const seg of segs) {
    for (const m of seg.text.matchAll(re)) {
      const g = group(b.text, seg, m as RegExpExecArray, 1);
      const start = seg.start + (m.index ?? 0);
      if (g && b.free(start, g.end) && b.span("Room", g.start, g.end, rule)) {
        b.claim(start, g.start);
      }
    }
  }
}

const FLOOR_PATTERNS: readonly RegExp[] = [
  new RegExp(`${B}(\\d{1,3}|G|LG|UG|B\\d?)\\s?\\/\\s?F${E}`, "giud"),
  new RegExp(`${B}(\\d{1,3})F${E}`, "gud"),
  new RegExp(`${B}(\\d{1,3}(?:ST|ND|RD|TH)?)\\s+FL(?:OOR|R)?\\.?${E}`, "giud"),
  new RegExp(`${B}(?:FLOOR|FLR\\.?|LEVEL)(?:\\s*(\\d{1,3})|\\s+(G))${E}`, "giud"),
];

/** `12/F`, `G/F`, `5F`, `12th Floor`, `Floor 12`, `Level 3` -> Flr `12`, `G`, `5`, `12th`, ... */
export function floor(
  b: Builder,
  segs: readonly Segment[],
  rule: string,
  patterns: readonly RegExp[] = FLOOR_PATTERNS,
): void {
  for (const re of patterns) {
    for (const seg of segs) {
      for (const m of seg.text.matchAll(re)) {
        const g =
          group(b.text, seg, m as RegExpExecArray, 1) ??
          group(b.text, seg, m as RegExpExecArray, 2);
        const start = seg.start + (m.index ?? 0);
        const end = start + m[0].length;
        if (g && b.free(start, end) && b.span("Flr", g.start, g.end, rule)) {
          b.claim(start, g.start);
          b.claim(g.end, end);
        }
      }
    }
  }
}

const BUILDING_WORD =
  /(?<![\p{L}\p{M}\p{N}])(?:BUILDING|BLDG\.?|TOWERS?|CENTRE|CENTER|PLAZA|HOUSE|MANSIONS?|COURT|COMPLEX|APARTMENTS?|APTS\.?|HEIGHTS|RESIDENCY|CHAMBERS|ARCADE|EDIFÍCIO|EDIFICIO|ED\.)(?![\p{L}\p{M}\p{N}])/iu;

const BUILDING_WORDS = new RegExp(BUILDING_WORD.source, "giu");
const SUFFIX_NEXT = () => new RegExp(`^\\s+(?:${STREET_SUFFIX})(?![\\p{L}\\p{M}\\p{N}])`, "iu");

/**
 * A free run with a building keyword -> BldgNm: from the run's start to its last keyword
 * (`Sakura Bldg`, `Shanti Apartments`), or the whole run when it starts with the keyword
 * (`Edifício Itália`). A keyword followed by a street type (`Tower Road`) is a street, not a
 * building. Text after the keyword stays free for the street rule.
 */
export function building(b: Builder, segs: readonly Segment[], rule: string): void {
  for (const seg of segs) {
    for (const run of b.freeRuns(seg)) {
      const kws = [...run.text.matchAll(BUILDING_WORDS)].filter(
        (m) => !SUFFIX_NEXT().test(run.text.slice((m.index ?? 0) + m[0].length)),
      );
      const last = kws.at(-1);
      if (!last) continue;
      const end = (last.index ?? 0) + last[0].length;
      const piece =
        (kws[0]?.index ?? 0) === 0 ? run : trimRange(b.text, run.start, run.start + end);
      if (!piece || !/\p{L}{2}/u.test(piece.text.replace(BUILDING_WORDS, ""))) continue;
      if (b.spanPiece("BldgNm", piece, rule)) return;
    }
  }
}

export const STREET_SUFFIX =
  "ROAD|RD\\.?|STREET|ST\\.?|AVENUE|AVE\\.?|LANE|LN\\.?|DRIVE|DR\\.?|WAY|BOULEVARD|BLVD\\.?|CRESCENT|CRES\\.?|CLOSE|PLACE|TERRACE|WALK|LINK|RISE|MARG|SALAI|PATH|HIGHWAY|EXPRESSWAY|LU|JIE|DADAO|HUTONG";

const STREET_NUM_FIRST = new RegExp(
  `^(?:NO\\.?\\s*)?(\\d{1,5}[A-Z]?(?:[/-]\\d{1,4}[A-Z]?)?)\\s*,?\\s+((?:[\\p{L}\\p{M}.'’-]+\\s+){0,6}(?:${STREET_SUFFIX})(?:\\s+\\d{1,3})?)$`,
  "iud",
);
const STREET_NUM_LAST = new RegExp(
  `^((?:[\\p{L}\\p{M}.'’-]+\\s+){1,6}(?:${STREET_SUFFIX}))\\s*,?\\s+NO\\.?\\s*(\\d{1,5}[A-Z]?)$`,
  "iud",
);
const STREET_NAME_ONLY = new RegExp(
  `^((?:[\\p{L}\\p{M}.'’-]+\\s+){1,6}(?:${STREET_SUFFIX})(?:\\s+\\d{1,3})?)$`,
  "iud",
);

/**
 * A free run that is a street: `88 Example Road` (BldgNb + StrtNm), `Jianguo Road No. 88`, or a
 * name with a street-type suffix alone (`Shenton Way`, `Ang Mo Kio Avenue 3`).
 */
export function street(b: Builder, segs: readonly Segment[], rule: string): void {
  for (const seg of segs) {
    for (const run of b.freeRuns(seg)) {
      if (b.has("StrtNm")) return;
      let m = STREET_NUM_FIRST.exec(run.text);
      if (m) {
        const num = group(b.text, run, m, 1);
        const name = group(b.text, run, m, 2);
        if (name && b.spanPiece("StrtNm", name, rule)) b.spanPiece("BldgNb", num, rule);
        continue;
      }
      m = STREET_NUM_LAST.exec(run.text);
      if (m) {
        const name = group(b.text, run, m, 1);
        const num = group(b.text, run, m, 2);
        if (name && b.spanPiece("StrtNm", name, rule)) b.spanPiece("BldgNb", num, rule);
        continue;
      }
      m = STREET_NAME_ONLY.exec(run.text);
      if (m) b.spanPiece("StrtNm", group(b.text, run, m, 1), rule);
    }
  }
}

export interface Match {
  readonly value: Piece;
  readonly whole: Piece;
  readonly seg: Segment;
  /** The match itself, relative to `seg` (use `group(text, seg, m, n)`). */
  readonly m: RegExpExecArray;
}

/** All non-overlapping matches of a `d`-flag global regex over the segments, group `g`, with the
 * whole match range. */
export function matches(b: Builder, segs: readonly Segment[], re: RegExp, g: number): Match[] {
  const out: Match[] = [];
  for (const seg of segs) {
    for (const m of seg.text.matchAll(re)) {
      const value = group(b.text, seg, m as RegExpExecArray, g);
      const s = seg.start + (m.index ?? 0);
      const whole = { start: s, end: s + m[0].length, text: m[0] };
      if (value) out.push({ value, whole, seg, m: m as RegExpExecArray });
    }
  }
  return out;
}

/**
 * The single free postcode token: when every match has the same text, the last one; when the
 * record holds different postcode-shaped tokens, none (the source does not settle which).
 */
export function uniqueToken<T extends { value: Piece }>(b: Builder, found: readonly T[]): T | null {
  const free = found.filter((f) => b.free(f.value.start, f.value.end));
  if (free.length === 0) return null;
  const texts = new Set(free.map((f) => f.value.text.replace(/\D/gu, "")));
  return texts.size === 1 ? (free[free.length - 1] ?? null) : null;
}

/** Splits a piece at its last `sep` match: [before, after]. */
export function lastWordRun(text: string, piece: Piece, end: number): Piece | null {
  // The run of letters, spaces, dots, apostrophes and hyphens directly before `end`.
  let s = end;
  while (s > piece.start && /[\p{L}\p{M}\s.'’-]/u.test(text.charAt(s - 1))) s--;
  const p = trimRange(text, s, end);
  if (!p) return null;
  // Strip separators left at the ends (`Mumbai-` before a PIN, `- Bela Vista`).
  let ps = p.start;
  let pe = p.end;
  while (ps < pe && /[\s.'’-]/u.test(text.charAt(ps))) ps++;
  while (pe > ps && /[\s'’-]/u.test(text.charAt(pe - 1))) pe--;
  const q = trimRange(text, ps, pe);
  return q && /\p{L}/u.test(q.text) ? q : null;
}

/**
 * A `ParserInput` for a record, built the way the pipeline builds it (NFC lines, offsets into
 * `nfc(recordInput(lines))`). For callers that run a parser directly (tests, evals).
 */
export function parserInput(
  country: string,
  originalLines: readonly string[],
  opts: { mtOptionF?: boolean; countryLine?: number | null } = {},
): ParserInput {
  const format = countryFormat(country);
  if (!format) throw new Error(`no chromium-i18n format for ${country}`);
  let at = 0;
  const lines = originalLines.map((raw, index) => {
    const text = nfc(raw);
    const line = { index, text, start: at };
    at += text.length + 1;
    return line;
  });
  return {
    text: nfc(recordInput(originalLines)),
    lines,
    country,
    format,
    countryLine: opts.countryLine ?? null,
    mtOptionF: opts.mtOptionF === true,
  };
}
