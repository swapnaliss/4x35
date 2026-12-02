/**
 * `classify` (M2-15, `.kiro/specs/confidence/`): a finished Proposal -> a confidence, a risk rank and
 * the Record state `auto_approvable | needs_review | already_valid`, with reason codes (i18n keys)
 * for anything sent to review. Pure: the result depends only on its arguments and the confidence
 * table version (C5).
 *
 * The rules that make a record reviewable are fixed by the architecture (§2, ADR 0008, ADR 0014):
 * - C1: a field of kind `dataset`, `inferred` or `external` (or `human`) is never auto-approved;
 * - C2: a `reject` finding is never auto-approved;
 * - C3: an LLM-origin field is auto-approved only when the deterministic validators agree.
 * Confidence is the minimum field confidence over the pack's mandatory elements for the form, so
 * adding a finding or removing a field never raises it (C4).
 *
 * Owner decision 2026-12-02 (#37, #47): an incomplete record is never auto-approvable. C6: when
 * the record input holds address text (a letter or digit) that no proposed field's span covers, or
 * the input is not given so coverage cannot be shown, the record needs review
 * (`classify.reason.unconsumed_input`). Coverage is read from the Proposal's own provenance, never
 * from a reference.
 *
 * Owner decision 2026-12-02 (#37): a structured address needs more than a hybrid one, because its
 * street, number, floor and room splits are the parser's own guesses. C7, structured form only: a
 * field whose split shows one of three heuristic signals disagrees (`validators_disagree`):
 * - `street.type_once`: StrtNm holds two street-type words (a street glued to a locality or a
 *   second street; the words are the parsers' own `STREET_SUFFIX`);
 * - `street.number_glued`: StrtNm holds a standalone number and the record has no BldgNb (the
 *   building number may be glued to the street);
 * - `split.one_token`: two fields with digits were cut out of one token with no space between
 *   (`#15-169` as Flr `15` and Room `169`).
 * The hybrid form never runs them, so its classification is unchanged.
 */
import {
  ELEMENT_MAX_LENGTH,
  ELEMENT_MAX_OCCURS,
  type Element,
  isElement,
  valueLength,
} from "../elements.js";
import type { Finding, PackRef } from "../proposal.js";
import type { ElementRef, Provenance, Span } from "../provenance.js";
import { nfc, recordInput } from "../provenance.js";
import { CORE_MINIMAL, CORE_MINIMAL_CHECKS, type TargetForm } from "../rules/core-minimal.js";
import { ISO_3166_ALPHA2 } from "../rules/country-codes.js";
import { containsValue, isBlank } from "../rules/text.js";
import { type CountryFormat, countryFormat } from "./chromium.js";
import { CONFIDENCE_TABLE_VERSION, confidenceRow } from "./confidence-table.js";
import type { CountryInput } from "./country.js";
import { STREET_SUFFIX } from "./parsers/asia-mideast-brazil/common.js";
import { llmInput, parserLines } from "./pipeline.js";

/** The states `classify` can give a `proposed` Record. */
export const CLASSIFIED_STATES = ["auto_approvable", "needs_review", "already_valid"] as const;
export type ClassifiedState = (typeof CLASSIFIED_STATES)[number];

/**
 * Why a record needs review: a closed list of i18n keys (M2-16 and M2-18 render them). Sorted in a
 * result; empty for `auto_approvable` and `already_valid`.
 */
export const REASON_CODES = [
  "classify.reason.below_threshold",
  "classify.reason.llm_unverified",
  "classify.reason.mandatory_missing",
  "classify.reason.provenance_not_auto",
  "classify.reason.reject_finding",
  "classify.reason.rejected_candidate",
  "classify.reason.review_finding",
  "classify.reason.source_finding",
  "classify.reason.unconsumed_input",
  "classify.reason.validators_disagree",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/**
 * `warn` findings that say something about dataset coverage, not about a value: they never block
 * auto-approval of a deterministic field by themselves (BL-01 7308783295). Every other `warn`, and
 * every `strip` and `reject`, sends the record to review.
 */
export const INFORMATIONAL_FINDINGS: ReadonlySet<string> = new Set([
  "dataset.ambiguous",
  "dataset.no_match",
  "dataset.partial_coverage",
]);

/** A pack as classification sees it: its reference and the elements it requires per form. */
export interface ClassifyPack extends PackRef {
  /** Elements the form requires. Ctry is always added: the validators read the country from it. */
  readonly mandatory: (form: TargetForm) => readonly Element[];
}

/** core-minimal@0.1.0: its two checks are the mandatory elements, for either form. */
export const CORE_MINIMAL_CLASSIFY_PACK: ClassifyPack = Object.freeze({
  id: CORE_MINIMAL.id,
  version: CORE_MINIMAL.version,
  mandatory: () => CORE_MINIMAL_CHECKS.map((c) => c.element),
});

/** One element of the input as the file itself structures it (pain.001 `lineElements`). */
export interface SourceElement {
  readonly element: string;
  readonly value: string;
}

/** What the Proposal itself does not hold, from the same deterministic pipeline run. */
export interface ClassifyEvidence {
  /** TwnNm occurrences a unique dataset place confirmed (`PipelineResult.validators.knownTown`). */
  readonly knownTown?: readonly ElementRef[];
  /** The input's own structured elements, or null/absent when the input is address lines only. */
  readonly source?: readonly SourceElement[] | null;
  /** Reader findings on the record (e.g. `ingest.xlsx.leading_zero_lost`). */
  readonly sourceFindings?: readonly string[];
  /**
   * The record input the pipeline ran on (C6). Without it no record is auto-approvable: whether
   * every piece of address text reached a field cannot be shown.
   */
  readonly input?: ClassifyInput;
}

/** The record as the pipeline saw it: its lines, and what `llmInput` keeps out of the address text. */
export type ClassifyInput = Pick<CountryInput, "originalLines" | "mtOptionF" | "partyName">;

/** The part of a Proposal (built or stored) that classification reads. */
export interface ClassifiableProposal {
  readonly fields: readonly {
    readonly element: Element;
    readonly index: number;
    readonly value: string;
    /** The kind always; the input span it cites (`span`, `source`, `from.span`) when it has one. */
    readonly provenance: Pick<Provenance, "kind">;
    readonly origin?: "llm";
  }[];
  readonly findings: readonly Pick<Finding, "ruleId" | "severity" | "target">[];
  readonly rejected: readonly unknown[];
}

export const VALIDATOR_IDS = [
  "country.iso",
  "finding.target",
  "postcode.zip",
  "split.one_token",
  "street.number_glued",
  "street.type_once",
  "subdivision.known",
  "town.known",
] as const;
export type ValidatorId = (typeof VALIDATOR_IDS)[number];

export interface ValidatorResult {
  readonly id: ValidatorId;
  readonly pass: boolean;
}

export interface FieldAssessment {
  readonly element: Element;
  readonly index: number;
  readonly confidence: number;
  readonly validatorsAgree: boolean;
  /** The validators that applied, in id order; a validator that cannot run is absent. */
  readonly validators: readonly ValidatorResult[];
}

export interface Classification {
  readonly state: ClassifiedState;
  /** Minimum field confidence over the mandatory elements; 0 when one is missing. */
  readonly confidence: number;
  /** Higher is reviewed first: reject findings, then empty mandatory elements, then low confidence. */
  readonly risk: number;
  readonly reasons: readonly ReasonCode[];
  /** One per Proposal field, in the Proposal's order. */
  readonly fields: readonly FieldAssessment[];
  readonly threshold: number;
  readonly tableVersion: typeof CONFIDENCE_TABLE_VERSION;
  /** `<id>@<version>` of the pack the mandatory elements came from. */
  readonly pack: string;
}

const AUTO_KINDS: ReadonlySet<string> = new Set(["span", "transform"]);

/** Risk tiers: `tier × RISK_TIER + (1000 − round(confidence × 1000))`. */
export const RISK_TIER = 1001;

export function riskOf(tier: 0 | 1 | 2, confidence: number): number {
  return tier * RISK_TIER + (1000 - Math.round(confidence * 1000));
}

/** The pack's mandatory elements for a form, with Ctry, deduplicated and in a fixed order. */
export function mandatoryElements(pack: ClassifyPack, form: TargetForm): Element[] {
  const set = new Set<Element>(["Ctry", ...pack.mandatory(form)]);
  return [...set].sort();
}

const refKey = (r: { element: string; index: number }) => `${r.element}#${r.index}`;
const fold = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleUpperCase("en");

const STREET_TYPE = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}])(?:${STREET_SUFFIX})(?![\\p{L}\\p{M}\\p{N}])`,
  "giu",
);
const NUMBER_TOKEN = /(?<![\p{L}\p{M}\p{N}])\d+\p{L}?(?![\p{L}\p{M}\p{N}])/u;
const DIGIT = /\p{N}/u;
const SPACE = /\s/u;

/**
 * C7 (structured form only): the split signals of one field. Each applies only where its signal
 * can be read, and is then a failing validator: there is no "pass" for a guess.
 */
export function splitValidators(
  field: ClassifiableProposal["fields"][number],
  record: {
    readonly fields: ClassifiableProposal["fields"];
    /** The NFC record input, or null when not given (C6 then keeps the record in review). */
    readonly text: string | null;
  },
): ValidatorResult[] {
  const out: ValidatorResult[] = [];
  if (field.element === "StrtNm") {
    if ((field.value.match(STREET_TYPE) ?? []).length >= 2) {
      out.push({ id: "street.type_once", pass: false });
    }
    if (NUMBER_TOKEN.test(field.value) && !record.fields.some((f) => f.element === "BldgNb")) {
      out.push({ id: "street.number_glued", pass: false });
    }
  }
  const own = citedSpan(field.provenance);
  const text = record.text;
  if (own && text !== null && DIGIT.test(field.value)) {
    const glued = record.fields.some((g) => {
      if (g === field || !DIGIT.test(g.value)) return false;
      const other = citedSpan(g.provenance);
      if (!other || other.end > text.length || own.end > text.length) return false;
      const [a, b] = own.start <= other.start ? [own, other] : [other, own];
      if (b.start < a.end) return false;
      return ![...text.slice(a.end, b.start)].some((ch) => SPACE.test(ch));
    });
    if (glued) out.push({ id: "split.one_token", pass: false });
  }
  return out;
}

/** The deterministic validators of one field. Exported for tests and the record detail (M2-19). */
export function fieldValidators(
  field: ClassifiableProposal["fields"][number],
  ctx: {
    readonly format: CountryFormat | null;
    readonly knownTown: ReadonlySet<string>;
    readonly targeted: ReadonlyMap<string, readonly Pick<Finding, "ruleId" | "severity">[]>;
    /** Structured form only (C7): the record the field belongs to. Absent for hybrid. */
    readonly structured?: Parameters<typeof splitValidators>[1];
  },
): ValidatorResult[] {
  const out: ValidatorResult[] = [];
  const key = refKey(field);
  if (ctx.structured) out.push(...splitValidators(field, ctx.structured));
  switch (field.element) {
    case "Ctry":
      out.push({
        id: "country.iso",
        pass: ISO_3166_ALPHA2.has(field.value) && countryFormat(field.value) !== null,
      });
      break;
    case "PstCd":
      if (ctx.format?.zip) out.push({ id: "postcode.zip", pass: ctx.format.zip.test(field.value) });
      break;
    case "TwnNm":
      if (ctx.knownTown.has(key)) out.push({ id: "town.known", pass: true });
      break;
    case "CtrySubDvsn": {
      const known = [...(ctx.format?.subKeys ?? []), ...(ctx.format?.subNames ?? [])].map(fold);
      if (known.includes(fold(field.value))) out.push({ id: "subdivision.known", pass: true });
      break;
    }
    default:
      break;
  }
  // A finding aimed at the field contradicts it: always for an LLM field; for a deterministic field
  // unless the finding is informational (dataset coverage).
  const aimed = ctx.targeted.get(key) ?? [];
  if (aimed.some((f) => field.origin === "llm" || !INFORMATIONAL_FINDINGS.has(f.ruleId))) {
    out.push({ id: "finding.target", pass: false });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Deterministic field: agrees when no applicable validator fails. LLM field: agrees only when at
 * least one applicable validator passes and none fails (no independent evidence is no agreement).
 */
export function validatorsAgree(
  origin: "llm" | undefined,
  validators: readonly ValidatorResult[],
): boolean {
  const failed = validators.some((v) => !v.pass);
  if (origin === "llm") return !failed && validators.some((v) => v.pass);
  return !failed;
}

/**
 * Whether the input is already a structured or hybrid address that passes the pack unchanged: at
 * least one structured element; every element known, non-blank, within its length and occurrence
 * limits; the mandatory elements present; Ctry an ISO code; and the form's shape (structured: no
 * AdrLine; hybrid: at most 2 AdrLine, none repeating TwnNm or PstCd).
 */
export function sourcePassesPack(
  source: readonly SourceElement[],
  pack: ClassifyPack,
  form: TargetForm,
): boolean {
  const counts = new Map<Element, number>();
  const lines: string[] = [];
  const values = new Map<Element, string>();
  let structured = false;
  for (const { element, value } of source) {
    if (!isElement(element) || typeof value !== "string" || isBlank(value)) return false;
    if (valueLength(value) > ELEMENT_MAX_LENGTH[element]) return false;
    const n = (counts.get(element) ?? 0) + 1;
    if (n > ELEMENT_MAX_OCCURS[element]) return false;
    counts.set(element, n);
    if (element === "AdrLine") lines.push(value);
    else {
      structured = true;
      values.set(element, value);
    }
  }
  if (!structured) return false;
  if (mandatoryElements(pack, form).some((e) => !counts.has(e))) return false;
  if (!ISO_3166_ALPHA2.has(values.get("Ctry") ?? "")) return false;
  if (form === "structured") return lines.length === 0;
  if (lines.length > 2) return false;
  const repeated = (["TwnNm", "PstCd"] as const)
    .map((e) => values.get(e))
    .filter((v): v is string => v !== undefined);
  return !lines.some((l) => repeated.some((v) => containsValue(l, v)));
}

/** The input span a field's provenance cites, or null (`human`, `external`, field-inferred). */
function citedSpan(p: Pick<Provenance, "kind">): Span | null {
  const q = p as Partial<{ span: Span; source: Span; from: { span?: Span } }>;
  const s = p.kind === "span" ? q.span : p.kind === "inferred" ? q.from?.span : q.source;
  return s && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start <= s.end ? s : null;
}

const ADDRESS_CHAR = /[\p{L}\p{N}]/u;

/**
 * The label words an element's own tag replaces: `Postfach 4242` is PstBx `4242`, `CEP 30000-000`
 * is PstCd `30000-000`. A word in this list directly before a PstBx or PstCd span on its line (only
 * spaces or `.`, `:`, `#`, `-` between) counts as consumed by that field. Floor and room words are
 * not listed: `2F`, `Room 11C`, `sala 9B` keep their word in review, since the word can carry
 * meaning the bare value loses.
 */
const ELEMENT_LABELS: Partial<Record<Element, RegExp>> = {
  PstBx:
    /(?:^|[^\p{L}\p{N}])(postfach|postbus|p\.?\s?o\.?\s?box|box|bp|bo[iî]te\s+postale|apartado(?:\s+de\s+correos)?|apdo|casella\s+postale|c\.\s?p|cp|caixa\s+postal)[\s.:#-]*$/iu,
  PstCd: /(?:^|[^\p{L}\p{N}])(cep|pin)[\s.:#-]*$/iu,
};

/**
 * C6: the ranges of address text in the NFC record input that no field's cited span covers. Address
 * text is any letter or digit; punctuation, spaces and symbols (`,`, `#`, `〒`) are not. The ranges
 * the LLM guardrail never treats as address text (a line repeating the party name, MT101 option F
 * name lines and line codes, `llmInput`) are skipped. Exported for tests and the record detail.
 */
export function unconsumedInput(
  proposal: Pick<ClassifiableProposal, "fields">,
  input: ClassifyInput,
): Span[] {
  const text = nfc(recordInput(input.originalLines));
  const covered = new Uint8Array(text.length);
  const mark = (s: { start: number; end: number }) => {
    for (let i = Math.max(0, s.start); i < Math.min(text.length, s.end); i += 1) covered[i] = 1;
  };
  const lineStart = (at: number) => text.lastIndexOf("\n", at - 1) + 1;
  for (const f of proposal.fields) {
    const s = citedSpan(f.provenance);
    if (!s) continue;
    mark(s);
    const label = ELEMENT_LABELS[f.element];
    const from = lineStart(s.start);
    const m = label?.exec(text.slice(from, s.start));
    if (m?.[1] !== undefined) {
      const at = from + (m.index ?? 0) + m[0].indexOf(m[1]);
      mark({ start: at, end: s.start });
    }
  }
  for (const m of llmInput(input, parserLines(input.originalLines)).masked) mark(m);
  const out: Span[] = [];
  let open: number | null = null;
  let last = -1;
  // Iterate by code point so a surrogate pair is one character.
  for (let i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i) as number);
    const loose = covered[i] === 0 && ADDRESS_CHAR.test(ch);
    if (loose) {
      if (open === null) open = i;
      last = i + ch.length;
    } else if (open !== null && (ch === "\n" || covered[i] === 1)) {
      out.push({ start: open, end: last });
      open = null;
    }
    i += ch.length;
  }
  if (open !== null) out.push({ start: open, end: last });
  return out;
}

export function classify(
  proposal: ClassifiableProposal,
  pack: ClassifyPack,
  form: TargetForm,
  threshold: number,
  evidence: ClassifyEvidence = {},
): Classification {
  if (
    typeof threshold !== "number" ||
    !Number.isFinite(threshold) ||
    threshold < 0 ||
    threshold > 1
  ) {
    throw new TypeError(`classify: threshold must be a number in [0, 1], got ${String(threshold)}`);
  }
  const t = threshold;
  const ctry = proposal.fields.find((f) => f.element === "Ctry");
  const format =
    ctry && ISO_3166_ALPHA2.has(ctry.value) ? (countryFormat(ctry.value) ?? null) : null;
  const knownTown = new Set((evidence.knownTown ?? []).map(refKey));
  const targeted = new Map<string, Pick<Finding, "ruleId" | "severity">[]>();
  for (const f of proposal.findings) {
    if (f.target === null) continue;
    const k = refKey(f.target);
    targeted.set(k, [...(targeted.get(k) ?? []), f]);
  }

  // C7: the structured form reads the split signals; the hybrid form never does.
  const structured =
    form === "structured"
      ? {
          fields: proposal.fields,
          text: evidence.input ? nfc(recordInput(evidence.input.originalLines)) : null,
        }
      : null;
  const reasons = new Set<ReasonCode>();
  const fields: FieldAssessment[] = proposal.fields.map((field) => {
    const validators = fieldValidators(field, {
      format,
      knownTown,
      targeted,
      ...(structured ? { structured } : {}),
    });
    const agree = validatorsAgree(field.origin, validators);
    const row = confidenceRow(
      field.provenance.kind,
      field.origin === "llm" ? "llm" : "deterministic",
      agree,
    );
    if (!AUTO_KINDS.has(field.provenance.kind)) reasons.add("classify.reason.provenance_not_auto");
    else if (!agree) {
      reasons.add(
        field.origin === "llm"
          ? "classify.reason.llm_unverified"
          : "classify.reason.validators_disagree",
      );
    }
    return {
      element: field.element,
      index: field.index,
      confidence: row.confidence,
      validatorsAgree: agree,
      validators,
    };
  });

  const mandatory = mandatoryElements(pack, form);
  let confidence = 1;
  let missing = false;
  for (const element of mandatory) {
    const present = fields.filter(
      (f, i) => f.element === element && !isBlank(proposal.fields[i]?.value),
    );
    if (present.length === 0) missing = true;
    for (const f of present) confidence = Math.min(confidence, f.confidence);
  }
  if (missing) {
    confidence = 0;
    reasons.add("classify.reason.mandatory_missing");
  }

  const hasReject = proposal.findings.some((f) => f.severity === "reject");
  if (hasReject) reasons.add("classify.reason.reject_finding");
  if (
    proposal.findings.some(
      (f) =>
        f.severity === "strip" || (f.severity === "warn" && !INFORMATIONAL_FINDINGS.has(f.ruleId)),
    )
  ) {
    reasons.add("classify.reason.review_finding");
  }
  const sourceFindings = evidence.sourceFindings ?? [];
  if (sourceFindings.length > 0) reasons.add("classify.reason.source_finding");
  if (proposal.rejected.length > 0) reasons.add("classify.reason.rejected_candidate");
  if (!missing && confidence < t) reasons.add("classify.reason.below_threshold");
  // C6: an incomplete record (or one whose input is not given) is never auto-approved.
  if (evidence.input === undefined || unconsumedInput(proposal, evidence.input).length > 0) {
    reasons.add("classify.reason.unconsumed_input");
  }

  const risk = riskOf(hasReject ? 2 : missing ? 1 : 0, confidence);
  const source = evidence.source ?? null;
  const alreadyValid =
    source !== null &&
    source.length > 0 &&
    !hasReject &&
    sourceFindings.length === 0 &&
    sourcePassesPack(source, pack, form);
  const state: ClassifiedState = alreadyValid
    ? "already_valid"
    : reasons.size === 0
      ? "auto_approvable"
      : "needs_review";

  return {
    state,
    confidence,
    risk,
    reasons: state === "needs_review" ? [...reasons].sort() : [],
    fields,
    threshold: t,
    tableVersion: CONFIDENCE_TABLE_VERSION,
    pack: `${pack.id}@${pack.version}`,
  };
}
