/**
 * Builds real Proposals (through `buildProposal`) for the M2-15 classification tests: a four-line
 * record `street / postcode town / subdivision / country`, with each element's provenance kind and
 * origin chosen by the test. Every value is backed by its input span, so nothing is invented.
 */
import {
  buildProposal,
  type Candidate,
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

export type FieldPlan = Partial<
  Record<"StrtNm" | "PstCd" | "TwnNm" | "CtrySubDvsn" | "Ctry", FieldSpec>
>;

export const DEFAULT_RECORD: Required<RecordSpec> = {
  street: "WACHOLDERWEG",
  postcode: "10115",
  town: "BERLIN",
  sub: "BE",
  ctry: "DE",
};

/** The record's lines and the span of each element value in `lines.join("\n")`. */
export function layout(spec: RecordSpec = {}): {
  lines: string[];
  spans: Record<
    "StrtNm" | "PstCd" | "TwnNm" | "CtrySubDvsn" | "Ctry",
    { start: number; end: number }
  >;
  values: Record<"StrtNm" | "PstCd" | "TwnNm" | "CtrySubDvsn" | "Ctry", string>;
} {
  const r = { ...DEFAULT_RECORD, ...spec };
  const line1 = `${r.postcode} ${r.town}`;
  const lines = [r.street, line1, r.sub, r.ctry];
  const l1 = r.street.length + 1;
  const l2 = l1 + line1.length + 1;
  const l3 = l2 + r.sub.length + 1;
  return {
    lines,
    spans: {
      StrtNm: { start: 0, end: r.street.length },
      PstCd: { start: l1, end: l1 + r.postcode.length },
      TwnNm: { start: l1 + r.postcode.length + 1, end: l1 + line1.length },
      CtrySubDvsn: { start: l2, end: l2 + r.sub.length },
      Ctry: { start: l3, end: l3 + r.ctry.length },
    },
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
export function candidatesFor(spec: RecordSpec, plan: FieldPlan): Candidate[] {
  const { spans, values } = layout(spec);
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
): Proposal {
  const { lines } = layout(spec);
  return buildProposal(
    { id: "r-1", originalLines: lines },
    { id: "core-minimal", version: "0.1.0" },
    [...candidatesFor(spec, plan), ...extra],
    findings,
  );
}

export const SPAN: FieldSpec = { kind: "span" };
export const warnOn = (element: Element, ruleId = "test.warn"): Finding => ({
  ruleId,
  severity: "warn",
  target: { element, index: 0 },
  message: "test",
});
