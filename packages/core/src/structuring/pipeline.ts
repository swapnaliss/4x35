/**
 * The structuring pipeline skeleton (M2-10; ADR 0007, 0008, 0018). Pure: the dataset and LLM stages
 * are ports other packages implement (no-ops until M2-11 and M2-14).
 *
 *   NFC -> country -> format (chromium `fmt`/`require`, ZZ defaults) -> parsers (registry)
 *       -> dataset port -> LLM port (only when required elements are still missing)
 *       -> transliteration where the pack charset requires it -> Proposal constructor
 *
 * Every value reaches the Proposal through `buildProposal`, which replays its provenance, so the
 * stages can only drop a value, never invent one (P-STR-1). Transliteration extends a span or
 * transform candidate's chain with `iso9-cyrillic` and/or `latin-ascii` and keeps the result only
 * when it lies inside the pack charset; otherwise the field stays empty with the finding
 * `charset.no_deterministic_transform` (P-STR-5). Nothing is shortened (P-STR-2), and the output
 * depends only on the record, the pack and the transform table (P-STR-3).
 */
import type { Element } from "../elements.js";
import {
  buildProposal,
  type Candidate,
  type Finding,
  type PackRef,
  type Proposal,
} from "../proposal.js";
import { type ElementRef, nfc, type Provenance, recordInput } from "../provenance.js";
import { CHARSETS, type CharsetId, charactersOutside } from "../rules/charsets.js";
import { CYRILLIC } from "../transforms/iso9-cyrillic.js";
import {
  getTransform,
  TRANSFORM_TABLE_VERSION,
  type TransformRef,
  transformChain,
  transformRef,
} from "../transforms/table.js";
import { type CountryFormat, countryFormat } from "./chromium.js";
import { type CountryDetection, type CountryInput, detectCountry } from "./country.js";
import { PARSERS, parsersFor } from "./parsers/registry.js";
import type { Parser, ParserInput, ParserLine } from "./parsers/types.js";

export const CHARSET_NO_TRANSFORM = "charset.no_deterministic_transform";

export interface StructuringRecord extends CountryInput {
  readonly id: string;
}

/** What the dataset stage (M2-11) receives. */
export interface DatasetRequest {
  readonly country: string | null;
  readonly candidates: readonly Candidate[];
  /** The record's lines in NFC. */
  readonly lines: readonly string[];
}

/**
 * What the dataset stage returns (M2-11). `replaces` names occurrences whose existing candidate the
 * dataset value supersedes (the kanji span it romanises, the spelling it restores); `knownTown`
 * names span or transform candidates a unique dataset place confirmed at the exact level.
 */
export interface DatasetOutcome {
  readonly candidates: readonly Candidate[];
  readonly findings: readonly Finding[];
  readonly knownTown: readonly ElementRef[];
  readonly replaces: readonly ElementRef[];
}

export interface DatasetPort {
  /** A bare candidate array is accepted too (no findings, flags or replacements). */
  readonly lookup: (request: DatasetRequest) => Promise<readonly Candidate[] | DatasetOutcome>;
}

/** What the LLM stage (M2-14) receives: only records the deterministic stages left incomplete. */
export interface LlmRequest extends DatasetRequest {
  /** Required elements (chromium `require`, plus Ctry) still without a candidate. */
  readonly missing: readonly Element[];
}

export interface LlmPort {
  readonly label: (request: LlmRequest) => Promise<readonly Candidate[]>;
}

export const NO_DATASET: DatasetPort = Object.freeze({ lookup: async () => [] });
export const NO_LLM: LlmPort = Object.freeze({ label: async () => [] });

export interface PipelineContext {
  readonly pack: PackRef;
  /** The pack's character set, or null when the pack requires none (no transliteration). */
  readonly charset: CharsetId | null;
  readonly parsers?: readonly Parser[];
  readonly dataset?: DatasetPort;
  readonly llm?: LlmPort;
}

export interface PipelineResult {
  readonly proposal: Proposal;
  readonly country: CountryDetection;
  /** The country's format (with ZZ defaults), or null when no country was settled. */
  readonly format: CountryFormat | null;
  readonly transformTable: typeof TRANSFORM_TABLE_VERSION;
  /** Whether the LLM port was called. */
  readonly llmCalled: boolean;
  /** Deterministic validator flags for M2-15. `knownTown`: set by the dataset stage. */
  readonly validators: { readonly knownTown: readonly ElementRef[] };
}

/** chromium `require` letters -> the PostalAddress24 element that carries them. */
const REQUIRE_ELEMENT: Readonly<Record<string, Element>> = Object.freeze({
  C: "TwnNm",
  Z: "PstCd",
  S: "CtrySubDvsn",
  D: "DstrctNm",
});

/** Required elements with no candidate: Ctry, then the format's `require` letters we can map. */
export function missingRequired(
  format: CountryFormat | null,
  candidates: readonly Candidate[],
): Element[] {
  const have = new Set(
    candidates.map((c) => (typeof c.element === "string" ? c.element : c.element.element)),
  );
  const need: Element[] = ["Ctry"];
  for (const letter of format?.require ?? "") {
    const e = REQUIRE_ELEMENT[letter];
    if (e && !need.includes(e)) need.push(e);
  }
  return need.filter((e) => !have.has(e));
}

function parserLines(originalLines: readonly string[]): ParserLine[] {
  let at = 0;
  return originalLines.map((raw, index) => {
    const text = nfc(raw);
    const line = { index, text, start: at };
    at += text.length + 1;
    return line;
  });
}

const sourceOf = (p: Provenance) =>
  p.kind === "span" ? p.span : p.kind === "transform" ? p.source : null;

function targetOf(c: Candidate): { element: Element; index: number } {
  return typeof c.element === "string"
    ? { element: c.element, index: 0 }
    : { element: c.element.element, index: c.element.index };
}

/**
 * Bring one candidate inside the charset through the transform table, or drop it with a finding.
 * Exported for tests; the pipeline is the only product caller.
 */
export function transliterate(
  text: string,
  candidate: Candidate,
  charset: CharsetId,
): { candidate: Candidate } | { finding: Finding } {
  if (
    typeof candidate.value !== "string" ||
    charactersOutside(candidate.value, charset).length === 0
  ) {
    return { candidate };
  }
  const drop = (): { finding: Finding } => ({
    finding: {
      ruleId: CHARSET_NO_TRANSFORM,
      severity: "warn",
      target: targetOf(candidate),
      message: `No transform in ${TRANSFORM_TABLE_VERSION} brings this value inside the ${CHARSETS[charset].id} character set; the field is left for review.`,
    },
  });
  const p = candidate.provenance;
  const source = sourceOf(p);
  if (!source) return drop();
  let members: TransformRef[] = [];
  if (p.kind === "transform") {
    const chain = transformChain(p.transform);
    if (!chain) return drop();
    members = chain;
  }
  const extra: TransformRef[] = [];
  if (CYRILLIC.test(candidate.value)) extra.push({ id: "iso9-cyrillic", version: 1 });
  extra.push({ id: "latin-ascii", version: 1 });
  const ref = transformRef([...members, ...extra]);
  const t = getTransform(ref.id, ref.version);
  if (!t) return drop();
  const value = t.apply(text.slice(source.start, source.end));
  if (value.length === 0 || charactersOutside(value, charset).length > 0) return drop();
  return {
    candidate: {
      element: candidate.element,
      value,
      provenance: { kind: "transform", transform: ref, source },
    },
  };
}

/** Runs the pipeline on one record. Deterministic for a given record, pack, charset and table. */
export async function runPipeline(
  record: StructuringRecord,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const lines = parserLines(record.originalLines);
  const text = nfc(recordInput(record.originalLines));
  const findings: Finding[] = [];

  // 1. Country.
  const country = detectCountry(record);
  if (country.finding) findings.push(country.finding);
  let candidates: Candidate[] = country.candidate ? [country.candidate] : [];

  // 2. Format: the country's chromium record with the ZZ defaults.
  const format = country.country ? countryFormat(country.country) : null;

  // 3. Parsers for that country, in registry order.
  if (country.country && format) {
    const input: ParserInput = {
      text,
      lines,
      country: country.country,
      format,
      countryLine: record.countryLine ?? null,
      mtOptionF: record.mtOptionF === true,
    };
    for (const parser of parsersFor(country.country, ctx.parsers ?? PARSERS)) {
      candidates.push(...parser.parse(input));
    }
  }

  // 4. Dataset port (M2-11).
  const nfcLines = lines.map((l) => l.text);
  const found = await (ctx.dataset ?? NO_DATASET).lookup({
    country: country.country,
    candidates: [...candidates],
    lines: nfcLines,
  });
  const outcome: DatasetOutcome = Array.isArray(found)
    ? { candidates: found, findings: [], knownTown: [], replaces: [] }
    : (found as DatasetOutcome);
  if (outcome.replaces.length > 0) {
    const gone = new Set(outcome.replaces.map((r) => `${r.element}#${r.index}`));
    candidates = candidates.filter((c) => {
      const t = targetOf(c);
      return !gone.has(`${t.element}#${t.index}`);
    });
  }
  candidates.push(...outcome.candidates);
  findings.push(...outcome.findings);
  const knownTown = outcome.knownTown.map((r) => ({ element: r.element, index: r.index }));

  // 5. LLM port (M2-14), only for records still missing a required element.
  const missing = missingRequired(format, candidates);
  let llmCalled = false;
  if (missing.length > 0 && ctx.llm) {
    llmCalled = true;
    const labelled = await ctx.llm.label({
      country: country.country,
      candidates: [...candidates],
      lines: nfcLines,
      missing,
    });
    candidates.push(...labelled);
  }

  // 6. Transliteration where the pack charset requires it.
  if (ctx.charset !== null) {
    const charset = ctx.charset;
    const kept: Candidate[] = [];
    for (const c of candidates) {
      const r = transliterate(text, c, charset);
      if ("candidate" in r) kept.push(r.candidate);
      else findings.push(r.finding);
    }
    candidates = kept;
  }

  // 7. The Proposal constructor checks every value's provenance.
  const proposal = buildProposal(
    { id: record.id, originalLines: record.originalLines },
    ctx.pack,
    candidates,
    findings,
  );
  return {
    proposal,
    country,
    format,
    transformTable: TRANSFORM_TABLE_VERSION,
    llmCalled,
    validators: { knownTown },
  };
}
