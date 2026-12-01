/**
 * The dataset stage of the structuring pipeline (M2-11; ADR 0007, 0008, 0018). Pure: the rows come
 * through the `DatasetLookup` port, which the server implements over the read-only dataset
 * repository (GeoNames postal codes and Japan Post KEN_ALL_ROME).
 *
 * A `dataset` value is produced only on a **unique** match corroborated by an input span, and it
 * cites the dataset version, the record key and that span (P-DS-1, P-DS-2). Zero or several matches
 * produce no value and a finding (P-DS-3). The outcome depends only on the request and the rows,
 * never on their order (P-DS-4).
 *
 * Corroboration uses transform-table normalisation only: NFC, case fold (upper then lower),
 * whitespace collapse and, at the "folded" level, Latin-ASCII folding (`latin-ascii@1`). Nothing is
 * fuzzy-matched or spelling-corrected. See `.kiro/specs/dataset-lookup/design.md`.
 */
import type { Element } from "../elements.js";
import type { Candidate, Finding } from "../proposal.js";
import type { ElementRef, Provenance, Span } from "../provenance.js";
import { latinAscii } from "../transforms/latin-ascii.js";
import type { DatasetOutcome, DatasetPort, DatasetRequest } from "./pipeline.js";

export const GEONAMES_DATASET = "geonames-postal";
export const JAPAN_POST_DATASET = "japanpost-roman";

export const DATASET_NO_MATCH = "dataset.no_match";
export const DATASET_AMBIGUOUS = "dataset.ambiguous";
export const DATASET_PARTIAL_COVERAGE = "dataset.partial_coverage";

/** One GeoNames postal row as the repository returns it (values verbatim). */
export interface GeonamesPlace {
  /** The `dataset_versions` id, e.g. `geonames-postal@2026-11-24.2192f2f6db21`. */
  readonly datasetVersion: string;
  readonly country: string;
  readonly postcode: string;
  readonly place: string;
  readonly admin1Name: string | null;
  readonly admin1Code: string | null;
  readonly admin2Name: string | null;
  readonly admin2Code: string | null;
  readonly admin3Name: string | null;
  readonly admin3Code: string | null;
}

/** One Japan Post KEN_ALL_ROME record (split town rows already merged by the seed). */
export interface JpPostRecord {
  readonly datasetVersion: string;
  /** Seven digits. */
  readonly postcode: string;
  readonly prefectureKanji: string;
  readonly cityKanji: string;
  readonly townKanji: string;
  readonly prefectureRoman: string;
  readonly cityRoman: string;
  readonly townRoman: string;
}

/** What one record needs looked up. */
export interface DatasetKeys {
  readonly geonames: { readonly country: string; readonly postcodeKey: string } | null;
  readonly jpPost: string | null;
}

/** The rows for one record's keys; `null` means that dataset is off (missing, empty, timed out). */
export interface DatasetHits {
  readonly geonames: readonly GeonamesPlace[] | null;
  readonly jpPost: readonly JpPostRecord[] | null;
}

/** The port the server implements over the read-only dataset repository. */
export interface DatasetLookup {
  readonly lookup: (keys: DatasetKeys) => Promise<DatasetHits>;
}

export const DATASETS_OFF: DatasetHits = Object.freeze({ geonames: null, jpPost: null });

export type CoverageRule = "no-lookup" | "miss-is-partial";

/**
 * Countries where GeoNames postal data is missing or partial (M0-08, `docs/evidence/datasets.md`
 * §4–5). `no-lookup`: never looked up; `miss-is-partial`: a postcode the extract lacks is reported
 * as partial coverage, not as no match. JP uses Japan Post instead (ADR 0018).
 */
export const PARTIAL_COVERAGE: Readonly<
  Record<string, { readonly rule: CoverageRule; readonly defect: string }>
> = Object.freeze({
  AE: { rule: "no-lookup", defect: "bogus: number pairs that are not postcodes" },
  HK: { rule: "no-lookup", defect: "placeholder: one 999077 row; Hong Kong has no postcodes" },
  TW: { rule: "no-lookup", defect: "no GeoNames postal rows" },
  GB: {
    rule: "no-lookup",
    defect: "truncated: outward code only (GB_full is Royal Mail copyright)",
  },
  NL: { rule: "no-lookup", defect: "truncated: 4 digits only" },
  CA: { rule: "no-lookup", defect: "truncated: forward sortation area only" },
  IE: { rule: "no-lookup", defect: "truncated: Eircode routing key only" },
  CN: { rule: "miss-is-partial", defect: "truncated: codes ending 00 only" },
  BR: { rule: "miss-is-partial", defect: "truncated: major CEPs (-000) only" },
});

/** GeoNames codes that carry a country prefix (`L-4968`, `LV-5101`, `MD-6501`, `AZ 0100`). */
const PREFIXES: Readonly<Record<string, string>> = Object.freeze({
  LU: "L",
  LV: "LV",
  MD: "MD",
  AZ: "AZ",
});

/**
 * The lookup key of a postcode: upper case with every non-alphanumeric removed, and the country
 * prefix of LU/LV/MD/AZ codes dropped. The seed stores it next to the verbatim postcode; the lookup
 * computes it from the PstCd candidate, so `10115`, `75 001` and `L-4968` meet their rows.
 */
export function postcodeKey(country: string, postcode: string): string {
  const key = postcode
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
  const prefix = PREFIXES[country.toUpperCase()];
  return prefix !== undefined && key.startsWith(prefix) && /^\d+$/.test(key.slice(prefix.length))
    ? key.slice(prefix.length)
    : key;
}

const collapse = (s: string): string => s.replace(/\s+/gu, " ").trim();
const caseFold = (s: string): string => s.toUpperCase().toLowerCase();

/** Exact level: NFC, case fold, whitespace collapse. */
export function exactForm(s: string): string {
  return collapse(caseFold(s.normalize("NFC")));
}

/** Folded level: the exact level after Latin-ASCII folding (`latin-ascii@1`). */
export function foldedForm(s: string): string {
  return collapse(caseFold(latinAscii(s.normalize("NFC"))));
}

const PSTCD: ElementRef = Object.freeze({ element: "PstCd", index: 0 });
const TWNNM: ElementRef = Object.freeze({ element: "TwnNm", index: 0 });

const refOf = (c: Candidate): ElementRef =>
  typeof c.element === "string" ? { element: c.element, index: 0 } : c.element;
const sameRef = (a: ElementRef, b: ElementRef) => a.element === b.element && a.index === b.index;
const sourceOf = (p: Provenance): Span | null =>
  p.kind === "span"
    ? p.span
    : p.kind === "transform" || p.kind === "dataset"
      ? p.source
      : p.kind === "inferred" && "span" in p.from
        ? p.from.span
        : null;
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const sameSpan = (a: Span, b: Span) => a.start === b.start && a.end === b.end;

/** The record's single PstCd candidate (value and source), or null when there is none or several. */
function postcodeCandidate(
  candidates: readonly Candidate[],
): { value: string; source: Span | null } | null {
  const found = candidates.filter((c) => refOf(c).element === "PstCd");
  const values = new Set(found.map((c) => c.value));
  const first = found[0];
  if (values.size !== 1 || !first) return null;
  return { value: first.value, source: sourceOf(first.provenance) };
}

/** What a record needs looked up: Japan Post for JP, GeoNames for every other country. */
export function datasetKeys(request: DatasetRequest): DatasetKeys {
  const none: DatasetKeys = { geonames: null, jpPost: null };
  const country = request.country;
  if (!country) return none;
  const pc = postcodeCandidate(request.candidates);
  if (!pc) return none;
  if (country === "JP") {
    const digits = pc.value.normalize("NFKC").replace(/\D/g, "");
    return digits.length === 7 ? { geonames: null, jpPost: digits } : none;
  }
  const key = postcodeKey(country, pc.value);
  return key.length > 0 ? { geonames: { country, postcodeKey: key }, jpPost: null } : none;
}

const EMPTY: DatasetOutcome = Object.freeze({
  candidates: [],
  findings: [],
  knownTown: [],
  replaces: [],
});

function finding(ruleId: string, message: string): Finding {
  return { ruleId, severity: "warn", target: PSTCD, message };
}

/**
 * Resolve one record's dataset rows into candidates, findings and validator flags. Pure and
 * order-independent: rows are sorted before use (P-DS-4).
 */
export function resolveDatasetCandidates(
  request: DatasetRequest,
  hits: DatasetHits,
): DatasetOutcome {
  const keys = datasetKeys(request);
  if (keys.jpPost !== null) {
    return hits.jpPost === null ? EMPTY : resolveJapanPost(request, keys.jpPost, hits.jpPost);
  }
  if (keys.geonames !== null) {
    return hits.geonames === null ? EMPTY : resolveGeonames(request, keys.geonames, hits.geonames);
  }
  return EMPTY;
}

/** Adapt a `DatasetLookup` to the pipeline's `DatasetPort`. */
export function datasetPort(lookup: DatasetLookup): DatasetPort {
  return Object.freeze({
    lookup: async (request: DatasetRequest): Promise<DatasetOutcome> => {
      const keys = datasetKeys(request);
      if (keys.geonames === null && keys.jpPost === null) return EMPTY;
      return resolveDatasetCandidates(request, await lookup.lookup(keys));
    },
  });
}

// ---------------------------------------------------------------------------------------------
// GeoNames

const compareStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function placeSortKey(p: GeonamesPlace): string {
  return [
    p.place,
    p.postcode,
    p.admin1Code ?? "",
    p.admin1Name ?? "",
    p.admin2Code ?? "",
    p.admin2Name ?? "",
    p.admin3Code ?? "",
    p.admin3Name ?? "",
    p.datasetVersion,
  ].join("\u0000");
}

/** Word runs: maximal runs of characters other than whitespace and , ; : / ( ) . */
const WORD = /[^\s,;:/().]+/gu;

interface Run {
  readonly span: Span;
  readonly text: string;
}

/** Every run of 1..8 consecutive words on one line, with its span in the record text. */
function wordRuns(lines: readonly string[]): Run[] {
  const runs: Run[] = [];
  let base = 0;
  for (const line of lines) {
    const words = [...line.matchAll(WORD)].map((m) => ({
      start: base + (m.index ?? 0),
      end: base + (m.index ?? 0) + m[0].length,
    }));
    for (let i = 0; i < words.length; i += 1) {
      for (let j = i; j < Math.min(words.length, i + 8); j += 1) {
        const a = words[i];
        const b = words[j];
        if (!a || !b) continue;
        runs.push({
          span: { start: a.start, end: b.end },
          text: line.slice(a.start - base, b.end - base),
        });
      }
    }
    base += line.length + 1;
  }
  return runs;
}

function resolveGeonames(
  request: DatasetRequest,
  key: { country: string; postcodeKey: string },
  rows: readonly GeonamesPlace[],
): DatasetOutcome {
  const coverage = PARTIAL_COVERAGE[key.country];
  if (coverage?.rule === "no-lookup") {
    return {
      ...EMPTY,
      findings: [
        finding(
          DATASET_PARTIAL_COVERAGE,
          `GeoNames postal data for ${key.country} is not usable for lookups (${coverage.defect}); no dataset value is proposed.`,
        ),
      ],
    };
  }
  const mine = rows
    .filter(
      (r) => r.country === key.country && postcodeKey(r.country, r.postcode) === key.postcodeKey,
    )
    .sort((a, b) => compareStrings(placeSortKey(a), placeSortKey(b)));
  const byPlace = new Map<string, GeonamesPlace>();
  for (const r of mine) {
    const k = exactForm(r.place);
    if (!byPlace.has(k)) byPlace.set(k, r);
  }
  const places = [...byPlace.values()];
  const label = `${key.country} ${key.postcodeKey}`;
  if (places.length === 0) {
    return coverage?.rule === "miss-is-partial"
      ? {
          ...EMPTY,
          findings: [
            finding(
              DATASET_PARTIAL_COVERAGE,
              `GeoNames postal data for ${key.country} is partial (${coverage.defect}) and does not list ${label}; no dataset value is proposed.`,
            ),
          ],
        }
      : {
          ...EMPTY,
          findings: [
            finding(
              DATASET_NO_MATCH,
              `GeoNames lists no place for ${label}; no dataset value is proposed.`,
            ),
          ],
        };
  }
  if (places.length > 1) {
    return {
      ...EMPTY,
      findings: [
        finding(
          DATASET_AMBIGUOUS,
          `GeoNames lists ${places.length} distinct places for ${label}; no dataset value is proposed.`,
        ),
      ],
    };
  }
  const place = places[0] as GeonamesPlace;
  const exact = exactForm(place.place);
  const folded = foldedForm(place.place);
  const text = request.lines.join("\n");
  const cite = (source: Span): Candidate => ({
    element: "TwnNm",
    value: place.place,
    provenance: {
      kind: "dataset",
      datasetId: place.datasetVersion,
      recordKey: `${place.country}|${place.postcode}|${place.place}`,
      unique: true,
      source,
    },
  });
  const noMatch = (): DatasetOutcome => ({
    ...EMPTY,
    findings: [
      finding(
        DATASET_NO_MATCH,
        `GeoNames lists one place for ${label}, but the input does not corroborate it; no dataset value is proposed.`,
      ),
    ],
  });

  // (a) The record already has a TwnNm candidate: validate it, or restore the dataset spelling.
  const towns = request.candidates.filter((c) => sameRef(refOf(c), TWNNM));
  if (towns.length > 0) {
    const sources = towns.map((c) => sourceOf(c.provenance));
    const first = sources[0];
    if (towns.length !== 1 || !first || sources.some((s) => s === null)) return noMatch();
    const written = text.slice(first.start, first.end);
    const town = towns[0] as Candidate;
    if (exactForm(written) === exact) {
      return town.provenance.kind === "span" || town.provenance.kind === "transform"
        ? { ...EMPTY, knownTown: [TWNNM] }
        : EMPTY;
    }
    if (foldedForm(written) === folded) {
      return { ...EMPTY, candidates: [cite(first)], replaces: [TWNNM] };
    }
    return noMatch();
  }

  // (b) No TwnNm candidate: the place must occur exactly once as a run of words.
  const excluded = request.candidates
    .filter((c) => {
      const e = refOf(c).element;
      return e === "PstCd" || e === "Ctry";
    })
    .map((c) => sourceOf(c.provenance))
    .filter((s): s is Span => s !== null);
  const runs = wordRuns(request.lines).filter((r) => !excluded.some((x) => overlaps(x, r.span)));
  const exactRuns = runs.filter((r) => exactForm(r.text) === exact);
  if (exactRuns.length === 1) {
    const run = exactRuns[0] as Run;
    return {
      ...EMPTY,
      candidates: [
        { element: "TwnNm", value: run.text, provenance: { kind: "span", span: run.span } },
      ],
      knownTown: [TWNNM],
    };
  }
  if (exactRuns.length === 0) {
    const foldedRuns = runs.filter((r) => foldedForm(r.text) === folded);
    if (foldedRuns.length === 1) {
      return { ...EMPTY, candidates: [cite((foldedRuns[0] as Run).span)] };
    }
  }
  return noMatch();
}

// ---------------------------------------------------------------------------------------------
// Japan Post

/** Placeholder towns that are never a value or a corroboration (M0-08 §5). */
export function isPlaceholderTown(townKanji: string): boolean {
  const t = townKanji.trim();
  return t === "" || t === "以下に掲載がない場合" || t.endsWith("一円");
}

/** The town without its trailing `（…）` qualifier: `白山（２〜５丁目）` → `白山`. */
export function townBase(townKanji: string): string {
  const t = townKanji.trim();
  const open = t.indexOf("（");
  return (open > 0 && t.endsWith("）") ? t.slice(0, open) : t).trim();
}

/** The romanised town without its trailing `(…)` qualifier: `HAKUSAN(2-5-CHOUME)` → `HAKUSAN`. */
export function townBaseRoman(townRoman: string): string {
  const t = townRoman.trim();
  const open = t.indexOf("(");
  return (open > 0 && t.endsWith(")") ? t.slice(0, open) : t).trim();
}

/** Wave dashes: Shift_JIS 0x8160 decodes to U+FF5E, the UTF-8 file has U+301C. Length-preserving. */
const foldWave = (s: string): string => s.replace(/～/g, "〜");

/** The span of the only occurrence of `needle` in `text`, or null (absent or repeated). */
function uniqueOccurrence(text: string, needle: string): Span | null {
  if (needle.length === 0) return null;
  const first = text.indexOf(needle);
  if (first < 0) return null;
  if (text.indexOf(needle, first + 1) >= 0) return null;
  return { start: first, end: first + needle.length };
}

const splitParts = (s: string): string[] => s.split(/[\s　]+/u).filter((p) => p.length > 0);

/** Split a two-part city's romaji after the first `SHI` (市) or `GUN` (郡) token. */
function splitCityRoman(kanjiParts: readonly string[], roman: string): string[] | null {
  const words = splitParts(roman);
  if (kanjiParts.length === 1) return words.length > 0 ? [words.join(" ")] : null;
  if (kanjiParts.length !== 2) return null;
  const head = kanjiParts[0] as string;
  const marker = head.endsWith("市") ? "SHI" : head.endsWith("郡") ? "GUN" : null;
  if (!marker) return null;
  const at = words.indexOf(marker);
  if (at <= 0 || at >= words.length - 1) return null;
  return [words.slice(0, at + 1).join(" "), words.slice(at + 1).join(" ")];
}

/** Default element of a Japan Post piece without a parser candidate on its span (M2-12 mapping). */
function defaultElement(piece: "prefecture" | "city" | "town", kanji: string): Element | null {
  if (piece === "prefecture") return "CtrySubDvsn";
  if (piece === "town") return "TwnLctnNm";
  if (/[市町村]$/u.test(kanji)) return "TwnNm";
  if (kanji.endsWith("区")) return "DstrctNm";
  return null;
}

interface Corroborated {
  readonly record: JpPostRecord;
  readonly cityParts: readonly { kanji: string; span: Span }[];
  readonly town: { kanji: string; span: Span };
}

function corroborate(text: string, r: JpPostRecord): Corroborated | null {
  if (isPlaceholderTown(r.townKanji)) return null;
  const base = foldWave(townBase(r.townKanji.normalize("NFC")));
  const town = uniqueOccurrence(text, base);
  if (!town) return null;
  const cityParts: { kanji: string; span: Span }[] = [];
  for (const part of splitParts(foldWave(r.cityKanji.normalize("NFC")))) {
    const span = uniqueOccurrence(text, part);
    if (!span) return null;
    cityParts.push({ kanji: part, span });
  }
  if (cityParts.length === 0) return null;
  const spans = [...cityParts.map((p) => p.span), town];
  for (let i = 0; i < spans.length; i += 1) {
    for (let j = i + 1; j < spans.length; j += 1) {
      if (overlaps(spans[i] as Span, spans[j] as Span)) return null;
    }
  }
  return { record: r, cityParts, town: { kanji: base, span: town } };
}

function jpSortKey(r: JpPostRecord): string {
  return [
    r.postcode,
    r.prefectureKanji,
    r.cityKanji,
    r.townKanji,
    r.prefectureRoman,
    r.cityRoman,
    r.townRoman,
    r.datasetVersion,
  ].join("\u0000");
}

function resolveJapanPost(
  request: DatasetRequest,
  postcode: string,
  rows: readonly JpPostRecord[],
): DatasetOutcome {
  const text = foldWave(request.lines.join("\n"));
  const label = `JP ${postcode}`;
  const mine = rows
    .filter((r) => r.postcode === postcode)
    .sort((a, b) => compareStrings(jpSortKey(a), jpSortKey(b)));
  const found = new Map<string, Corroborated>();
  for (const r of mine) {
    const c = corroborate(text, r);
    if (!c) continue;
    const k = [r.prefectureKanji, r.cityKanji, townBase(r.townKanji)].join("|");
    if (!found.has(k)) found.set(k, c);
  }
  const matches = [...found.values()];
  if (matches.length === 0) {
    return {
      ...EMPTY,
      findings: [
        finding(
          DATASET_NO_MATCH,
          mine.length === 0
            ? `Japan Post lists no record for ${label}; no romanised value is proposed.`
            : `Japan Post lists ${label}, but no record's kanji city and town occur in the input; no romanised value is proposed.`,
        ),
      ],
    };
  }
  if (matches.length > 1) {
    return {
      ...EMPTY,
      findings: [
        finding(
          DATASET_AMBIGUOUS,
          `Japan Post lists ${matches.length} distinct records for ${label} that the input corroborates; no romanised value is proposed.`,
        ),
      ],
    };
  }
  const m = matches[0] as Corroborated;
  const r = m.record;
  const recordKey = `${r.postcode}|${r.prefectureKanji}|${r.cityKanji}|${r.townKanji}`;
  const pieces: {
    piece: "prefecture" | "city" | "town";
    kanji: string;
    span: Span;
    roman: string;
  }[] = [];
  const pref = foldWave(r.prefectureKanji.normalize("NFC")).trim();
  const prefSpan = uniqueOccurrence(text, pref);
  if (
    prefSpan &&
    ![...m.cityParts.map((p) => p.span), m.town.span].some((s) => overlaps(s, prefSpan))
  ) {
    pieces.push({
      piece: "prefecture",
      kanji: pref,
      span: prefSpan,
      roman: collapse(r.prefectureRoman),
    });
  }
  const cityRoman = splitCityRoman(
    m.cityParts.map((p) => p.kanji),
    r.cityRoman,
  );
  if (cityRoman) {
    m.cityParts.forEach((p, i) => {
      pieces.push({ piece: "city", kanji: p.kanji, span: p.span, roman: cityRoman[i] ?? "" });
    });
  }
  pieces.push({
    piece: "town",
    kanji: m.town.kanji,
    span: m.town.span,
    roman: collapse(townBaseRoman(r.townRoman)),
  });

  const candidates: Candidate[] = [];
  const replaces: ElementRef[] = [];
  const claimed = new Set<string>();
  for (const p of pieces) {
    if (p.roman.length === 0) continue;
    const onSpan = request.candidates.filter((c) => {
      const s = sourceOf(c.provenance);
      return s !== null && sameSpan(s, p.span) && c.provenance.kind !== "dataset";
    });
    let ref: ElementRef | null = null;
    let replacing = false;
    if (onSpan.length === 1) {
      ref = refOf(onSpan[0] as Candidate);
      replacing = true;
    } else if (onSpan.length === 0) {
      const e = defaultElement(p.piece, p.kanji);
      const taken = e !== null && request.candidates.some((c) => refOf(c).element === e);
      ref = e !== null && !taken ? { element: e, index: 0 } : null;
    }
    if (!ref || claimed.has(`${ref.element}#${ref.index}`)) continue;
    claimed.add(`${ref.element}#${ref.index}`);
    if (replacing) replaces.push(ref);
    candidates.push({
      element: ref,
      value: p.roman,
      provenance: {
        kind: "dataset",
        datasetId: r.datasetVersion,
        recordKey,
        unique: true,
        source: p.span,
      },
    });
  }
  return { candidates, findings: [], knownTown: [], replaces };
}
