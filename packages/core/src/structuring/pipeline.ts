/**
 * The structuring pipeline skeleton (M2-10; ADR 0007, 0008, 0018). Pure: the dataset and LLM stages
 * are ports other packages implement (no-ops until M2-11 and M2-14).
 *
 *   NFC -> country -> format (chromium `fmt`/`require`, ZZ defaults) -> parsers (registry)
 *       -> dataset port -> LLM port (only when required elements are still missing)
 *       -> locate the LLM's substrings (M2-14) -> transliteration where the pack charset requires
 *       it -> Proposal constructor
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
import {
  isLlmElement,
  type LlmElement,
  type LlmLabel,
  type LlmUnavailableReason,
  llmUnavailableFinding,
  locateLabels,
} from "./locate.js";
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

/**
 * What the LLM stage (M2-14) receives: only records the deterministic stages left incomplete.
 * `lines` are the record's address lines in NFC, without MT101 option F name (`1/`) lines; party
 * names are never part of a record's lines (they are stored apart). Input guardrail, ADR 0014.
 */
export interface LlmRequest extends DatasetRequest {
  /** Required elements the LLM may fill that are still without a candidate (never Ctry). */
  readonly missing: readonly LlmElement[];
}

/**
 * What the LLM stage returns: labels and substrings only (ADR 0014), or why there are none. The
 * pipeline locates every substring itself (`locateLabels`), so no adapter can turn model text into
 * a value. An adapter never throws for a provider failure: it answers `unavailable`.
 */
export type LlmOutcome =
  | { readonly kind: "labels"; readonly labels: readonly LlmLabel[] }
  | { readonly kind: "unavailable"; readonly reason: LlmUnavailableReason };

export interface LlmPort {
  readonly label: (request: LlmRequest) => Promise<LlmOutcome>;
}

export const NO_DATASET: DatasetPort = Object.freeze({ lookup: async () => [] });
export const NO_LLM: LlmPort = Object.freeze({
  label: async (): Promise<LlmOutcome> => ({ kind: "labels", labels: [] }),
});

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
  /** The LLM stage's outcome when it was called: label count kept, or why it gave none. */
  readonly llm: null | {
    readonly located: number;
    readonly unavailable: LlmUnavailableReason | null;
  };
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

/** The record's lines in NFC with their offsets into the NFC record input (what spans index). */
export function parserLines(originalLines: readonly string[]): ParserLine[] {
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
 * The required elements the LLM may fill that are still empty: `missingRequired` plus TwnNm (with
 * Ctry, core-minimal's mandatory element in both target forms), never Ctry (country detection owns
 * it). The LLM stage runs only when this is non-empty.
 */
export function llmMissing(
  format: CountryFormat | null,
  candidates: readonly Candidate[],
): LlmElement[] {
  const missing = missingRequired(format, candidates);
  const hasTown = candidates.some(
    (c) => (typeof c.element === "string" ? c.element : c.element.element) === "TwnNm",
  );
  if (!hasTown && !missing.includes("TwnNm")) missing.push("TwnNm");
  return missing.filter(isLlmElement);
}

/** MT101 option F codes its name lines `1/`: they never reach the LLM. */
const OPTION_F_NAME = /^1\//;
/** An option F line code (`2/`), and on a `3/` line the country code after it (`3/DE/`). */
const OPTION_F_CODE = /^(?:3\/[A-Z]{2}\/|3\/[A-Z]{2}$|\d\/)/;

const nameKey = (s: string) => nfc(s).trim().replace(/\s+/g, " ").toLocaleUpperCase("en");

/**
 * The input guardrail (ADR 0014): which lines reach the LLM, and which ranges of the NFC input it
 * never saw as address text. Option F name lines (`1/`) and any line that repeats the party name
 * are not sent; option F codes stay in the sent lines but are masked, so a label cannot bind to them.
 */
export function llmInput(
  record: Pick<StructuringRecord, "mtOptionF" | "partyName">,
  lines: readonly ParserLine[],
): { lines: string[]; masked: { start: number; end: number }[] } {
  const name = record.partyName ? nameKey(record.partyName) : "";
  const sent: string[] = [];
  const masked: { start: number; end: number }[] = [];
  for (const line of lines) {
    const body = record.mtOptionF === true ? line.text.replace(/^\d\//, "") : line.text;
    const isName =
      (record.mtOptionF === true && OPTION_F_NAME.test(line.text)) ||
      (name !== "" && nameKey(body) === name);
    if (isName) {
      masked.push({ start: line.start, end: line.start + line.text.length });
      continue;
    }
    sent.push(line.text);
    const code = record.mtOptionF === true ? OPTION_F_CODE.exec(line.text) : null;
    if (code) masked.push({ start: line.start, end: line.start + code[0].length });
  }
  return { lines: sent, masked };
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
      ...(candidate.origin === "llm" ? { origin: "llm" as const } : {}),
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
      // A parser that reports findings (M2-12 `analyse`) has them stored with the Proposal.
      if (parser.analyse) {
        const result = parser.analyse(input);
        candidates.push(...result.candidates);
        findings.push(...result.findings);
      } else candidates.push(...parser.parse(input));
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

  // 5. LLM port (M2-14), only for records still missing a required element it may fill. The
  // pipeline locates the returned substrings itself: exactly one occurrence or no value.
  const missing = llmMissing(format, candidates);
  let llmCalled = false;
  let llm: PipelineResult["llm"] = null;
  if (missing.length > 0 && ctx.llm) {
    llmCalled = true;
    const guarded = llmInput(record, lines);
    const outcome = await ctx.llm.label({
      country: country.country,
      candidates: [...candidates],
      lines: guarded.lines,
      missing,
    });
    if (outcome.kind === "unavailable") {
      findings.push(llmUnavailableFinding(outcome.reason));
      llm = { located: 0, unavailable: outcome.reason };
    } else {
      const located = locateLabels(
        record.originalLines,
        outcome.labels,
        candidates,
        guarded.masked,
      );
      candidates.push(...located.candidates);
      findings.push(...located.findings);
      llm = { located: located.candidates.length, unavailable: null };
    }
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
    llm,
    validators: { knownTown },
  };
}
