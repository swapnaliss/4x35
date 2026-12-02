/**
 * Builds real Proposals (through `buildProposal`) for the M2-15 classification tests: a four-line
 * record `street / postcode town / subdivision / country`, with each element's provenance kind and
 * origin chosen by the test. Every value is backed by its input span, so nothing is invented.
 *
 * C6 (owner decision 2026-12-02): the record holds only the text of the elements it is laid out
 * for, so a Proposal built from a plan consumes its whole input unless the test adds text with no
 * candidate (`textOnly`). `inputOf` gives the record input `classify` needs as evidence.
 */
import {
  buildProposal,
  type Candidate,
  type ClassifyEvidence,
  type ClassifyInput,
  type Element,
  type Finding,
  type Proposal,
  type ProvenanceKind,
} from "../src/index.js";

export interface RecordSpec {
  readonly street?: string;
  readonly postcode?: string;
  readonly town?: string;
  readonly sub?: string;
  readonly ctry?: string;
}

export interface FieldSpec {
  readonly kind: ProvenanceKind;
  readonly llm?: boolean;
}

export type PlanElement = "StrtNm" | "PstCd" | "TwnNm" | "CtrySubDvsn" | "Ctry";
export type FieldPlan = Partial<Record<PlanElement, FieldSpec>>;
const ALL: readonly PlanElement[] = ["StrtNm", "PstCd", "TwnNm", "CtrySubDvsn", "Ctry"];

export const DEFAULT_RECORD: Required<RecordSpec> = {
  street: "WACHOLDERWEG",
  postcode: "10115",
  town: "BERLIN",
  sub: "BE",
  ctry: "DE",
};

/**
 * The record's lines and the span of each element value in `lines.join("\n")`. With `only`, the
 * record holds just those elements' text (a line with none of them is left out); the spans of the
 * others are empty ranges and must not be used.
 */
export function layout(
  spec: RecordSpec = {},
  only: readonly PlanElement[] = ALL,
): {
  lines: string[];
  spans: Record<
    "StrtNm" | "PstCd" | "TwnNm" | "CtrySubDvsn" | "Ctry",
    { start: number; end: number }
  >;
  values: Record<"StrtNm" | "PstCd" | "TwnNm" | "CtrySubDvsn" | "Ctry", string>;
} {
  const r = { ...DEFAULT_RECORD, ...spec };
  const has = (e: PlanElement) => only.includes(e);
  const lines: string[] = [];
  const spans = {} as Record<PlanElement, { start: number; end: number }>;
  let at = 0;
  const empty = { start: 0, end: 0 };
  const line = (parts: readonly [PlanElement, string][]) => {
    const kept = parts.filter(([e]) => has(e));
    for (const [e] of parts) spans[e] = empty;
    if (kept.length === 0) return;
    let col = at;
    for (const [k, [e, v]] of kept.entries()) {
      if (k > 0) col += 1;
      spans[e] = { start: col, end: col + v.length };
      col += v.length;
    }
    const text = kept.map(([, v]) => v).join(" ");
    lines.push(text);
    at += text.length + 1;
  };
  line([["StrtNm", r.street]]);
  line([
    ["PstCd", r.postcode],
    ["TwnNm", r.town],
  ]);
  line([["CtrySubDvsn", r.sub]]);
  line([["Ctry", r.ctry]]);
  return {
    lines,
    spans,
    values: {
      StrtNm: r.street,
      PstCd: r.postcode,
      TwnNm: r.town,
      CtrySubDvsn: r.sub,
      Ctry: r.ctry,
    },
  };
}

function provenanceFor(kind: ProvenanceKind, span: { start: number; end: number }) {
  switch (kind) {
    case "span":
      return { kind, span } as const;
    case "transform":
      // Values are upper case, so `case.upper` replays to the same text.
      return { kind, transform: { id: "case.upper", version: 1 }, source: span } as const;
    case "dataset":
      return {
        kind,
        datasetId: "geonames-postal@2026-12-01.test",
        recordKey: "DE|10115|Berlin",
        unique: true,
        source: span,
      } as const;
    case "inferred":
      return { kind, ruleId: "test.rule", from: { span } } as const;
    case "human":
      return { kind, actorId: "11111111-1111-4111-8111-111111111111" } as const;
    case "external":
      return { kind, tokenId: "22222222-2222-4222-8222-222222222222" } as const;
  }
}

/** Candidates for the planned elements; values come from the record (span-backed; `transform` = `case.upper`). */
export function candidatesFor(
  spec: RecordSpec,
  plan: FieldPlan,
  textOnly: readonly PlanElement[] = [],
): Candidate[] {
  const { spans, values } = layout(spec, textOf(plan, textOnly));
  return (Object.entries(plan) as [keyof FieldPlan, FieldSpec][]).map(([element, f]) => ({
    element: element as Element,
    value: f.kind === "transform" ? values[element].toUpperCase() : values[element],
    provenance: provenanceFor(f.kind, spans[element]),
    ...(f.llm ? { origin: "llm" as const } : {}),
  }));
}

export function proposalFor(
  plan: FieldPlan,
  findings: readonly Finding[] = [],
  spec: RecordSpec = {},
  extra: readonly Candidate[] = [],
  /** Elements whose text the record holds with no candidate: input no field consumes (C6). */
  textOnly: readonly PlanElement[] = [],
): Proposal {
  const { lines } = layout(spec, textOf(plan, textOnly));
  const p = buildProposal(
    { id: "r-1", originalLines: lines },
    { id: "core-minimal", version: "0.1.0" },
    [...candidatesFor(spec, plan, textOnly), ...extra],
    findings,
  );
  INPUTS.set(p, { originalLines: lines });
  return p;
}

/** The elements whose text the record holds: the plan's, plus `textOnly`, in record order. */
export function textOf(plan: FieldPlan, textOnly: readonly PlanElement[] = []): PlanElement[] {
  return ALL.filter((e) => e in plan || textOnly.includes(e));
}

const INPUTS = new WeakMap<object, ClassifyInput>();

/** The record input a Proposal from `proposalFor` was built on. */
export function inputOf(p: object): ClassifyInput {
  const input = INPUTS.get(p);
  if (!input) throw new Error("inputOf: not a Proposal from proposalFor");
  return input;
}

/** `evidence` plus the record input of a Proposal from `proposalFor` (unless it names its own). */
export function withInput(p: object, evidence: ClassifyEvidence = {}): ClassifyEvidence {
  return "input" in evidence ? evidence : { ...evidence, input: inputOf(p) };
}

export const SPAN: FieldSpec = { kind: "span" };
export const warnOn = (element: Element, ruleId = "test.warn"): Finding => ({
  ruleId,
  severity: "warn",
  target: { element, index: 0 },
  message: "test",
});
