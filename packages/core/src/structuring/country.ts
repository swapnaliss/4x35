/**
 * Country-only structuring (M1-07, pure). The thin slice proposes one element, `Ctry`, and only
 * when an input span proves it (ADR 0008, `.kiro/specs/ingest/design.md`, P-country-span-only).
 *
 * A country span is a whole trimmed line, or the last token of a line (after the last comma or
 * whitespace). It is recognised against the bundled list (`countries.ts`): an ISO 3166-1 alpha-2
 * code, an alpha-3 code or an English name. Codes as a line's last token count only when written in
 * upper case (so "in" or "de" inside a street line is never a country); a whole line may be in any
 * case. `Ctry` holds at most 2 characters, so only an alpha-2 span yields a value: the span itself
 * when already upper case (`span`), else `case.upper@1` of it (`transform`). Alpha-3 codes and names
 * are recognised so that a second, different country makes the record ambiguous (no `Ctry`); they
 * yield no value themselves until M2-10 adds the `country-alias` transform. Nothing is inferred
 * from a hint, a column name or a default.
 */
import { buildProposal, type Candidate, type PackRef, type Proposal } from "../proposal.js";
import { nfc, recordInput } from "../provenance.js";
import { COUNTRY_LIST_ID, countryByAlpha2, countryByAlpha3, countryByName } from "./countries.js";

export type CountrySpanKind = "alpha2" | "alpha3" | "name";

export interface CountrySpan {
  /** UTF-16 offsets `[start, end)` into `nfc(recordInput(originalLines))`. */
  readonly start: number;
  readonly end: number;
  readonly kind: CountrySpanKind;
  /** The country the span names (alpha-2). */
  readonly alpha2: string;
}

export type CountryOutcome =
  /** One country, named by an alpha-2 span: `Ctry` is proposed. */
  | "proposed"
  /** No country span at all. */
  | "none"
  /** Spans name two or more different countries. */
  | "ambiguous"
  /** One country, but only by alpha-3 code or name (needs M2-10's `country-alias`). */
  | "not_coded";

export interface CountryDetection {
  readonly spans: readonly CountrySpan[];
  readonly outcome: CountryOutcome;
  /** The `Ctry` candidate when `outcome` is `proposed`, else null. */
  readonly candidate: Candidate | null;
}

export { COUNTRY_LIST_ID };

const ALPHA2_ANY = /^[A-Za-z]{2}$/;
const ALPHA3_ANY = /^[A-Za-z]{3}$/;
const UPPER2 = /^[A-Z]{2}$/;
const UPPER3 = /^[A-Z]{3}$/;

function trimBounds(text: string, start: number, end: number): [number, number] {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s] ?? "")) s++;
  while (e > s && /\s/.test(text[e - 1] ?? "")) e--;
  return [s, e];
}

/** A whole line in any case: alpha-2, alpha-3 or an English name. */
function wholeLine(token: string, start: number, end: number): CountrySpan | undefined {
  if (ALPHA2_ANY.test(token)) {
    const c = countryByAlpha2(token);
    return c ? { start, end, kind: "alpha2", alpha2: c.alpha2 } : undefined;
  }
  if (ALPHA3_ANY.test(token)) {
    const c = countryByAlpha3(token);
    if (c) return { start, end, kind: "alpha3", alpha2: c.alpha2 };
  }
  const named = countryByName(token);
  return named ? { start, end, kind: "name", alpha2: named.alpha2 } : undefined;
}

/** The last token of a longer line: upper-case codes, or a name after the last comma. */
function lastToken(text: string, s: number, e: number): CountrySpan | undefined {
  const line = text.slice(s, e);
  const ws = Math.max(line.lastIndexOf(","), ...[...line.matchAll(/\s/g)].map((m) => m.index));
  if (ws >= 0) {
    const [ts, te] = trimBounds(text, s + ws + 1, e);
    const token = text.slice(ts, te);
    if (UPPER2.test(token)) {
      const c = countryByAlpha2(token);
      if (c) return { start: ts, end: te, kind: "alpha2", alpha2: c.alpha2 };
    }
    if (UPPER3.test(token)) {
      const c = countryByAlpha3(token);
      if (c) return { start: ts, end: te, kind: "alpha3", alpha2: c.alpha2 };
    }
  }
  const comma = line.lastIndexOf(",");
  if (comma >= 0) {
    const [ns, ne] = trimBounds(text, s + comma + 1, e);
    const named = ns < ne ? countryByName(text.slice(ns, ne)) : undefined;
    if (named) return { start: ns, end: ne, kind: "name", alpha2: named.alpha2 };
  }
  return undefined;
}

/** Every country span of a record's input, in input order (at most one per line). */
export function findCountrySpans(originalLines: readonly string[]): CountrySpan[] {
  const text = nfc(recordInput(originalLines));
  const spans: CountrySpan[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    const lineEnd = lineStart + line.length;
    const [s, e] = trimBounds(text, lineStart, lineEnd);
    if (s < e) {
      const span = wholeLine(text.slice(s, e), s, e) ?? lastToken(text, s, e);
      if (span) spans.push(span);
    }
    lineStart = lineEnd + 1;
  }
  return spans;
}

/** Detects the record's country and builds the `Ctry` candidate when a single alpha-2 span names it. */
export function detectCountry(originalLines: readonly string[]): CountryDetection {
  const spans = findCountrySpans(originalLines);
  if (spans.length === 0) return { spans, outcome: "none", candidate: null };
  const countries = new Set(spans.map((s) => s.alpha2));
  if (countries.size > 1) return { spans, outcome: "ambiguous", candidate: null };
  const coded = spans.filter((s) => s.kind === "alpha2").at(-1);
  if (!coded) return { spans, outcome: "not_coded", candidate: null };
  const text = nfc(recordInput(originalLines));
  const written = text.slice(coded.start, coded.end);
  const source = { start: coded.start, end: coded.end };
  const candidate: Candidate =
    written === coded.alpha2
      ? { element: "Ctry", value: coded.alpha2, provenance: { kind: "span", span: source } }
      : {
          element: "Ctry",
          value: coded.alpha2,
          provenance: { kind: "transform", transform: { id: "case.upper", version: 1 }, source },
        };
  return { spans, outcome: "proposed", candidate };
}

/** The country-only Proposal of one record: `Ctry` or nothing, always through `buildProposal`. */
export function proposeCountry(
  record: { readonly id: string; readonly originalLines: readonly string[] },
  pack: PackRef,
): { proposal: Proposal; detection: CountryDetection } {
  const detection = detectCountry(record.originalLines);
  const proposal = buildProposal(record, pack, detection.candidate ? [detection.candidate] : []);
  return { proposal, detection };
}
