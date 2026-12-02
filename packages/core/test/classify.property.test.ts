/**
 * M2-15 AC 1: properties C1-C5 of `.kiro/specs/confidence/design.md` (P1-P5), 1,000 runs each, and
 * each one run against a planted bug that it must catch. Table v2 (owner decisions 2026-12-02)
 * adds P6 (C6: an incomplete record is never auto-approvable) and P7 (C7: structured split
 * signals; the hybrid form never reads them).
 *
 * Inputs are real Proposals built by `buildProposal` from four-line records: Latin (with
 * diacritics and whitespace runs), CJK, Cyrillic, Devanagari and Arabic towns, towns around the
 * 35-character limit, valid and invalid postcodes for countries with and without a zip pattern, all
 * six provenance kinds with and without the LLM origin, findings of every severity, and evidence.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildProposal,
  type Candidate,
  type ClassifiableProposal,
  type ClassifyEvidence,
  type ClassifyPack,
  CORE_MINIMAL_CLASSIFY_PACK,
  classify,
  countryFormat,
  type Element,
  type Finding,
  ISO_3166_ALPHA2,
  mandatoryElements,
  type Proposal,
  type Provenance,
  type ProvenanceKind,
  type Span,
  type TargetForm,
  unconsumedInput,
} from "../src/index.js";
import {
  type FieldPlan,
  type FieldSpec,
  layout,
  proposalFor,
  type RecordSpec,
  textOf,
} from "./classify-support.js";

const RUNS = 1000;
const PLAN_ELEMENTS = ["StrtNm", "PstCd", "TwnNm", "CtrySubDvsn", "Ctry"] as const;
type PlanElement = (typeof PLAN_ELEMENTS)[number];

const OTHER_PACK: ClassifyPack = Object.freeze({
  id: "test-pack",
  version: "1.0.0",
  mandatory: (form: TargetForm) =>
    form === "structured" ? (["TwnNm", "PstCd", "StrtNm"] as Element[]) : (["TwnNm"] as Element[]),
});

const recordArb: fc.Arbitrary<RecordSpec> = fc.record({
  ctry: fc.constantFrom("DE", "GB", "US", "JP", "HK", "FR", "NO", "XX"),
  postcode: fc.constantFrom(
    "10115",
    "SW1A 1AA",
    "94105",
    "112-0001",
    "999077",
    "75001",
    "1011",
    "ABCDE",
  ),
  town: fc.oneof(
    fc.constantFrom(
      "BERLIN",
      "München",
      "東京",
      "Щёлково",
      "मुंबई",
      "دبي",
      "SAN FRANCISCO",
      "Saint-Étienne",
    ),
    fc.integer({ min: 34, max: 36 }).map((n) => "S".repeat(n)),
  ),
  street: fc.constantFrom(
    "WACHOLDERWEG",
    "Hauptstraße\t5",
    "MAIN   STREET",
    "Rue de la Paix",
    "白山",
  ),
  sub: fc.constantFrom("BE", "CA", "ZZZ", "TOKYO TO", "Île-de-France"),
});

const kindArb: fc.Arbitrary<ProvenanceKind> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom<ProvenanceKind>("span", "transform") },
  {
    weight: 1,
    arbitrary: fc.constantFrom<ProvenanceKind>("dataset", "inferred", "human", "external"),
  },
);
const fieldSpecArb: fc.Arbitrary<FieldSpec> = fc.record({ kind: kindArb, llm: fc.boolean() });
const planArb: fc.Arbitrary<FieldPlan> = fc.record(
  Object.fromEntries(PLAN_ELEMENTS.map((e) => [e, fieldSpecArb])) as Record<
    PlanElement,
    fc.Arbitrary<FieldSpec>
  >,
  { requiredKeys: [] },
);
const findingArb: fc.Arbitrary<Finding> = fc.record({
  ruleId: fc.constantFrom(
    "dataset.no_match",
    "dataset.partial_coverage",
    "dataset.ambiguous",
    "llm.unavailable",
    "country.conflict",
    "test.rule",
  ),
  severity: fc.constantFrom("warn", "warn", "strip", "reject"),
  target: fc.option(
    fc.constantFrom(...PLAN_ELEMENTS).map((element) => ({ element: element as Element, index: 0 })),
    { nil: null },
  ),
  message: fc.constant("generated"),
});
const sourceArb = fc.option(
  fc.constantFrom(
    [
      { element: "TwnNm", value: "Stavanger" },
      { element: "Ctry", value: "NO" },
      { element: "AdrLine", value: "Sjøgata 14" },
    ],
    [
      { element: "StrtNm", value: "Bankgata" },
      { element: "PstCd", value: "0150" },
      { element: "TwnNm", value: "Oslo" },
      { element: "Ctry", value: "NO" },
    ],
    [{ element: "AdrLine", value: "Bankgata 1" }],
  ),
  { nil: null },
);
const evidenceArb: fc.Arbitrary<ClassifyEvidence> = fc.record({
  knownTown: fc.boolean().map((b) => (b ? [{ element: "TwnNm" as Element, index: 0 }] : [])),
  source: sourceArb,
  sourceFindings: fc.constantFrom([], [], ["ingest.xlsx.leading_zero_lost"]),
});
const thresholdArb = fc.oneof(
  fc.constantFrom(0, 0.8, 1),
  fc.double({ min: 0, max: 1, noNaN: true }),
);

interface Input {
  readonly spec: RecordSpec;
  readonly plan: FieldPlan;
  /** Elements whose text the record holds with no candidate (C6); none unless a property adds it. */
  readonly textOnly?: readonly PlanElement[];
  /** The record input is left out of the evidence (C6). */
  readonly noInput?: boolean;
  readonly findings: readonly Finding[];
  readonly evidence: ClassifyEvidence;
  readonly pack: ClassifyPack;
  readonly form: TargetForm;
  readonly threshold: number;
}

const noisyArb: fc.Arbitrary<Input> = fc.record({
  spec: recordArb,
  plan: planArb,
  findings: fc.array(findingArb, { maxLength: 3 }),
  evidence: evidenceArb,
  pack: fc.constantFrom(CORE_MINIMAL_CLASSIFY_PACK, OTHER_PACK),
  form: fc.constantFrom<TargetForm>("structured", "hybrid"),
  threshold: thresholdArb,
});

/**
 * Inputs one change away from `auto_approvable`: a German record whose fields are deterministic
 * spans or transforms, informational findings at most and no source evidence. Mixed in so every
 * property also explores the boundary of the auto-approvable state.
 */
const cleanSpecArb: fc.Arbitrary<FieldSpec> = fc.record({
  kind: fc.constantFrom<ProvenanceKind>("span", "transform"),
  llm: fc.constant(false),
});
const cleanArb: fc.Arbitrary<Input> = fc.record({
  spec: fc.record({ town: fc.constantFrom("BERLIN", "München", "Frankfurt am Main") }),
  plan: fc.record(
    { Ctry: cleanSpecArb, TwnNm: cleanSpecArb, PstCd: cleanSpecArb, StrtNm: cleanSpecArb },
    { requiredKeys: ["Ctry", "TwnNm"] },
  ),
  findings: fc.array(
    findingArb.map((f) => ({
      ...f,
      ruleId: "dataset.partial_coverage",
      severity: "warn" as const,
    })),
    { maxLength: 1 },
  ),
  evidence: fc.record({ knownTown: evidenceArb.map((e) => e.knownTown ?? []) }),
  pack: fc.constant(CORE_MINIMAL_CLASSIFY_PACK),
  form: fc.constantFrom<TargetForm>("structured", "hybrid"),
  threshold: fc.constantFrom(0, 0.5, 0.8),
});
const inputArb: fc.Arbitrary<Input> = fc.oneof(noisyArb, cleanArb);

type Classifier = typeof classify;
const proposalOf = (i: Input): Proposal =>
  proposalFor(i.plan, i.findings, i.spec, [], i.textOnly ?? []);
/** The record's lines: the plan's elements plus `textOnly` (what `proposalFor` laid out). */
const linesOf = (i: Input): string[] => layout(i.spec, textOf(i.plan, i.textOnly ?? [])).lines;
/** The evidence with the record input, unless the input says to leave it out. */
const evidenceOf = (i: Input): ClassifyEvidence =>
  i.noInput ? i.evidence : { ...i.evidence, input: { originalLines: linesOf(i) } };
const run = (cls: Classifier, i: Input, p: ClassifiableProposal = proposalOf(i)) =>
  cls(p, i.pack, i.form, i.threshold, evidenceOf(i));

/** The Proposal's fields as candidates again (with their origin), minus the one at `drop`. */
function rebuildWithout(i: Input, p: Proposal, drop: number): Proposal {
  const candidates: Candidate[] = p.fields
    .filter((_, k) => k !== drop)
    .map((f) => ({
      element: { element: f.element, index: f.index },
      value: f.value,
      provenance: f.provenance,
      ...(f.origin === "llm" ? { origin: "llm" as const } : {}),
    }));
  return buildProposal({ id: "r-1", originalLines: linesOf(i) }, p.pack, candidates, i.findings);
}

/** An independent oracle for C3: does every validator of this LLM field agree? */
function llmFieldAgrees(
  f: Proposal["fields"][number],
  p: Proposal,
  evidence: ClassifyEvidence,
): boolean {
  const results: boolean[] = [];
  const ctry = p.fields.find((x) => x.element === "Ctry")?.value ?? "";
  const fmt = ISO_3166_ALPHA2.has(ctry) ? countryFormat(ctry) : null;
  if (f.element === "Ctry")
    results.push(ISO_3166_ALPHA2.has(f.value) && countryFormat(f.value) !== null);
  if (f.element === "PstCd" && fmt?.zip) results.push(fmt.zip.test(f.value));
  if (
    f.element === "TwnNm" &&
    (evidence.knownTown ?? []).some((r) => r.element === "TwnNm" && r.index === f.index)
  ) {
    results.push(true);
  }
  if (f.element === "CtrySubDvsn" && fmt) {
    const key = (s: string) =>
      s.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleUpperCase("en");
    if ([...fmt.subKeys, ...fmt.subNames].map(key).includes(key(f.value))) results.push(true);
  }
  if (p.findings.some((x) => x.target?.element === f.element && x.target.index === f.index)) {
    results.push(false);
  }
  return results.length > 0 && results.every(Boolean);
}

// --- C1 ------------------------------------------------------------------------------------------
const neverAutoKinds = fc.constantFrom<ProvenanceKind>("dataset", "inferred", "external");
const c1Arb = fc
  .tuple(inputArb, fc.constantFrom(...PLAN_ELEMENTS), neverAutoKinds, fc.boolean())
  .map(([i, element, kind, llm]) => ({ ...i, plan: { ...i.plan, [element]: { kind, llm } } }));
const P1 = (cls: Classifier) =>
  fc.property(c1Arb, (i) => {
    const p = proposalOf(i);
    fc.pre(p.fields.some((f) => ["dataset", "inferred", "external"].includes(f.provenance.kind)));
    return run(cls, i, p).state !== "auto_approvable";
  });

// --- C2 ------------------------------------------------------------------------------------------
const c2Arb = fc
  .tuple(inputArb, findingArb)
  .map(([i, f]) => ({ ...i, findings: [...i.findings, { ...f, severity: "reject" as const }] }));
const P2 = (cls: Classifier) => fc.property(c2Arb, (i) => run(cls, i).state !== "auto_approvable");

// --- C3 ------------------------------------------------------------------------------------------
// Bias towards LLM fields that cannot be verified: a street (no validator), an unconfirmed town, a
// postcode the zip rejects, or any field a finding aims at.
const c3Arb = fc
  .tuple(
    inputArb,
    fc.constantFrom<PlanElement>("StrtNm", "TwnNm", "PstCd", "CtrySubDvsn"),
    fc.constantFrom("as-is", "no-town", "bad-zip", "aimed"),
    findingArb,
  )
  .map(([i, element, mode, f]) => {
    const plan = { ...i.plan, [element]: { kind: "span" as const, llm: true } };
    switch (mode) {
      case "no-town":
        return { ...i, plan, evidence: { ...i.evidence, knownTown: [] } };
      case "bad-zip":
        return { ...i, plan, spec: { ...i.spec, ctry: "DE", postcode: "ABCDE" } };
      case "aimed":
        return {
          ...i,
          plan,
          findings: [...i.findings, { ...f, target: { element: element as Element, index: 0 } }],
        };
      default:
        return { ...i, plan };
    }
  });
const P3 = (cls: Classifier) =>
  fc.property(c3Arb, (i) => {
    const p = proposalOf(i);
    const unverified = p.fields.some(
      (f) => f.origin === "llm" && !llmFieldAgrees(f, p, i.evidence),
    );
    fc.pre(unverified);
    return run(cls, i, p).state !== "auto_approvable";
  });

// --- C4 ------------------------------------------------------------------------------------------
const c4Arb = fc.tuple(inputArb, findingArb, fc.nat());
const P4 = (cls: Classifier) =>
  fc.property(c4Arb, ([i, extra, n]) => {
    const p = proposalOf(i);
    const base = run(cls, i, p).confidence;
    const more = { ...i, findings: [...i.findings, extra] };
    if (run(cls, more).confidence > base) return false;
    if (p.fields.length === 0) return true;
    const fewer = rebuildWithout(i, p, n % p.fields.length);
    return run(cls, i, fewer).confidence <= base;
  });

// --- C5 ------------------------------------------------------------------------------------------
const c5Arb = fc.tuple(inputArb, fc.integer(), fc.integer());
const sortedFields = (fs: ReturnType<Classifier>["fields"]) =>
  [...fs].sort((a, b) => `${a.element}#${a.index}`.localeCompare(`${b.element}#${b.index}`));
const P5 = (cls: Classifier) =>
  fc.property(c5Arb, ([i, s1, s2]) => {
    const p = proposalOf(i);
    const a = run(cls, i, p);
    // The same inputs in another shape: fields and findings shuffled, a fresh pack object for the
    // same id@version (mandatory list in another order), a deep, frozen copy of the evidence.
    const shuffle = <T>(xs: readonly T[], seed: number) =>
      xs
        .map((x, k) => [Math.sin(seed + k * 7919), x] as const)
        .sort(([u], [v]) => u - v)
        .map(([, x]) => x);
    const pack: ClassifyPack = {
      id: i.pack.id,
      version: i.pack.version,
      mandatory: (form) => [...i.pack.mandatory(form)].reverse(),
    };
    const evidence = Object.freeze(structuredClone(evidenceOf(i)));
    const q: ClassifiableProposal = {
      fields: shuffle(p.fields, s1),
      findings: shuffle(p.findings, s2),
      rejected: [...p.rejected],
    };
    const b = cls(q, pack, i.form, i.threshold, evidence);
    const c = run(cls, i, p);
    const core = (x: ReturnType<Classifier>) => ({ ...x, fields: sortedFields(x.fields) });
    expect(core(b)).toEqual(core(a));
    expect(c).toEqual(a);
    return true;
  });

// --- C6 ------------------------------------------------------------------------------------------
// An element's text in the record with no candidate for it, or no record input at all.
const c6Arb = fc
  .tuple(inputArb, fc.subarray([...PLAN_ELEMENTS], { minLength: 1 }), fc.boolean())
  .map(([i, dropped, noInput]): Input => {
    const plan = Object.fromEntries(
      Object.entries(i.plan).filter(([e]) => !dropped.includes(e as PlanElement)),
    ) as FieldPlan;
    return noInput ? { ...i, noInput } : { ...i, plan, textOnly: dropped };
  });
/** An independent oracle for C6: a letter or digit of the input outside every cited span. */
function hasLooseText(p: Proposal, lines: readonly string[]): boolean {
  const text = lines.join("\n").normalize("NFC");
  const covered = new Set<number>();
  for (const f of p.fields) {
    const q = f.provenance as { span?: Span; source?: Span; from?: { span?: Span } };
    const s = q.span ?? q.source ?? q.from?.span;
    if (s) for (let k = s.start; k < s.end; k += 1) covered.add(k);
  }
  for (let k = 0; k < text.length; k += 1) {
    if (!covered.has(k) && /[\p{L}\p{N}]/u.test(text.charAt(k))) return true;
  }
  return false;
}
const P6 = (cls: Classifier) =>
  fc.property(c6Arb, (i) => {
    const p = proposalOf(i);
    fc.pre(i.noInput === true || hasLooseText(p, linesOf(i)));
    return run(cls, i, p).state !== "auto_approvable";
  });

// --- C7 ------------------------------------------------------------------------------------------
// A Singapore-style street line `[number] street [#floor-unit]`, every value a span, so the record
// is auto-approvable unless a split signal fires. The street may hold two street-type words or a
// trailing number; the unit may be one token (`#15-169`) or spaced (`#15 - 169`).
const C7_TYPES = ["Road", "Marg", "Avenue", "Place", "Street", "Lane"] as const;
const c7Arb = fc.record({
  words: fc.array(fc.constantFrom("Vintrasse", "Merrowind", "Ang", "Mo", "Kio", "Oxley", "Saint"), {
    minLength: 1,
    maxLength: 3,
  }),
  types: fc.array(fc.constantFrom(...C7_TYPES), { maxLength: 2 }),
  trailing: fc.option(fc.integer({ min: 1, max: 999 }), { nil: null }),
  bldgNb: fc.option(fc.integer({ min: 1, max: 999 }), { nil: null }),
  unit: fc.option(fc.tuple(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 999 })), {
    nil: null,
  }),
  unitSpaced: fc.boolean(),
  form: fc.constantFrom<TargetForm>("structured", "hybrid"),
});
type C7Input = typeof c7Arb extends fc.Arbitrary<infer T> ? T : never;
function c7Record(i: C7Input): { lines: string[]; proposal: Proposal } {
  const street = [
    ...i.words,
    ...i.types,
    ...(i.trailing === null ? [] : [String(i.trailing)]),
  ].join(" ");
  const parts: [Element | null, string][] = [];
  if (i.bldgNb !== null) parts.push(["BldgNb", String(i.bldgNb)]);
  parts.push(["StrtNm", street]);
  if (i.unit) {
    parts.push([null, "#"]);
    parts.push(["Flr", String(i.unit[0])]);
    parts.push([null, i.unitSpaced ? " - " : "-"]);
    parts.push(["Room", String(i.unit[1])]);
  }
  let line = "";
  const candidates: Candidate[] = [];
  for (const [k, [element, text]] of parts.entries()) {
    if (k > 0 && element !== null && parts[k - 1]?.[0] !== null) line += " ";
    if (k > 0 && element === null && text === "#") line += " ";
    if (element) {
      candidates.push({
        element,
        value: text,
        provenance: { kind: "span", span: { start: line.length, end: line.length + text.length } },
      });
    }
    line += text;
  }
  const lines = [line, "SINGAPORE 238621", "SG"];
  const at = line.length + 1;
  candidates.push(
    {
      element: "PstCd",
      value: "238621",
      provenance: { kind: "span", span: { start: at + 10, end: at + 16 } },
    },
    {
      element: "TwnNm",
      value: "SINGAPORE",
      provenance: { kind: "span", span: { start: at, end: at + 9 } },
    },
    {
      element: "Ctry",
      value: "SG",
      provenance: { kind: "span", span: { start: at + 17, end: at + 19 } },
    },
  );
  const proposal = buildProposal(
    { id: "r-7", originalLines: lines },
    { id: "core-minimal", version: "0.1.0" },
    candidates,
  );
  return { lines, proposal };
}
/** An independent oracle for C7: which split signal the record shows. */
const c7Signal = (i: C7Input): boolean =>
  i.types.length >= 2 ||
  (i.trailing !== null && i.bldgNb === null) ||
  (i.unit !== null && !i.unitSpaced);
const C7_IDS = new Set(["split.one_token", "street.number_glued", "street.type_once"]);
const P7 = (cls: Classifier) =>
  fc.property(c7Arb, (i) => {
    const { lines, proposal } = c7Record(i);
    expect(proposal.rejected).toEqual([]);
    const c = cls(proposal, CORE_MINIMAL_CLASSIFY_PACK, i.form, 0.8, {
      input: { originalLines: lines },
    });
    if (i.form === "hybrid") {
      // The hybrid form never reads the split signals: the record is auto-approvable.
      return (
        !c.fields.some((f) => f.validators.some((v) => C7_IDS.has(v.id))) &&
        c.state === "auto_approvable"
      );
    }
    // Structured: auto-approvable exactly when no split signal shows.
    return (c.state === "auto_approvable") === !c7Signal(i);
  });

// --- planted bugs ----------------------------------------------------------------------------------
const bugs: Record<Id, Classifier> = {
  // P1: a dataset value is scored as a span (its corroborating input span kept as the span, so C6
  // still sees the text as consumed).
  P1: (p, ...rest) =>
    classify(
      {
        ...p,
        fields: p.fields.map((f) =>
          f.provenance.kind === "dataset"
            ? {
                ...f,
                provenance: {
                  kind: "span",
                  span: (f.provenance as { source?: Span }).source,
                } as Pick<Provenance, "kind">,
              }
            : f,
        ),
      },
      ...rest,
    ),
  // P2: the reject check looks at warn findings only.
  P2: (p, ...rest) =>
    classify({ ...p, findings: p.findings.filter((f) => f.severity !== "reject") }, ...rest),
  // P3: an LLM field with no applicable validator is taken as agreeing (origin dropped).
  P3: (p, ...rest) =>
    classify({ ...p, fields: p.fields.map(({ origin: _o, ...f }) => f) }, ...rest),
  // P4: confidence is the minimum over the mandatory fields that are present (a removed one is
  // simply skipped).
  P4: (p, pack, form, threshold, evidence) => {
    const c = classify(p, pack, form, threshold, evidence);
    const m = new Set(mandatoryElements(pack, form));
    const present = c.fields.filter((f) => m.has(f.element)).map((f) => f.confidence);
    return { ...c, confidence: present.length > 0 ? Math.min(...present) : 1 };
  },
  // P5: confidence is the first mandatory field's, so it depends on field order.
  P5: (p, pack, form, threshold, evidence) => {
    const c = classify(p, pack, form, threshold, evidence);
    const m = new Set(mandatoryElements(pack, form));
    const first = c.fields.find((f) => m.has(f.element));
    return { ...c, confidence: first?.confidence ?? 0 };
  },
  // P6: coverage is counted per line: a line holding any field counts as consumed whole, and a
  // missing input is taken as complete.
  P6: (p, pack, form, threshold, evidence) => {
    const c = classify(p, pack, form, threshold, evidence);
    const input = evidence?.input;
    const lineOf = (at: number) =>
      input ? input.originalLines.join("\n").slice(0, at).split("\n").length - 1 : -1;
    const fieldLines = new Set(
      p.fields.flatMap((f) => {
        const q = f.provenance as { span?: Span; source?: Span; from?: { span?: Span } };
        const s = q.span ?? q.source ?? q.from?.span;
        return s ? [lineOf(s.start)] : [];
      }),
    );
    const loose = input
      ? unconsumedInput(p, input).filter((s) => !fieldLines.has(lineOf(s.start)))
      : [];
    if (loose.length > 0 || !c.reasons.includes("classify.reason.unconsumed_input")) return c;
    const reasons = c.reasons.filter((r) => r !== "classify.reason.unconsumed_input");
    return { ...c, reasons, state: reasons.length === 0 ? "auto_approvable" : c.state };
  },
  // P7: the split signals are read for the hybrid form instead of the structured one.
  P7: (p, pack, form, ...rest) =>
    classify(p, pack, form === "structured" ? "hybrid" : "structured", ...rest),
};

type Id = "P1" | "P2" | "P3" | "P4" | "P5" | "P6" | "P7";
/** Runs one property; returns fast-check's report when it fails, else null. */
function runProperty(
  id: Id,
  cls: Classifier,
  params: { readonly numRuns: number; readonly seed?: number; readonly maxSkipsPerRun: number },
): string | null {
  const report = <T>(out: fc.RunDetails<T>) =>
    out.failed ? (fc.defaultReportMessage(out) ?? "failed") : null;
  const p = { ...params };
  switch (id) {
    case "P1":
      return report(fc.check(P1(cls), p));
    case "P2":
      return report(fc.check(P2(cls), p));
    case "P3":
      return report(fc.check(P3(cls), p));
    case "P4":
      return report(fc.check(P4(cls), p));
    case "P5":
      return report(fc.check(P5(cls), p));
    case "P6":
      return report(fc.check(P6(cls), p));
    case "P7":
      return report(fc.check(P7(cls), p));
  }
}
const NAMES = {
  P1: "P1 C1 dataset/inferred/external never auto_approvable",
  P2: "P2 C2 reject finding never auto_approvable",
  P3: "P3 C3 LLM field without agreeing validators never auto_approvable",
  P4: "P4 C4 adding a finding or removing a field never raises confidence",
  P5: "P5 C5 classification is a pure function of its inputs",
  P6: "P6 C6 a record with input no field consumed (or no input) never auto_approvable",
  P7: "P7 C7 structured: auto_approvable exactly without a split signal; hybrid never reads them",
} as const;
const SEEDS = { P1: 1501, P2: 1502, P3: 1503, P4: 1504, P5: 1505, P6: 1506, P7: 1507 } as const;

describe("confidence properties (M2-15 C1-C5, table v2 C6-C7)", () => {
  for (const id of ["P1", "P2", "P3", "P4", "P5", "P6", "P7"] as const) {
    it(`${NAMES[id]} (${RUNS} runs)`, () => {
      expect(runProperty(id, classify, { numRuns: RUNS, maxSkipsPerRun: 100 })).toBeNull();
    });
    it(`${id} catches planted bug (seed ${SEEDS[id]})`, () => {
      const report = runProperty(id, bugs[id], {
        numRuns: RUNS,
        seed: SEEDS[id],
        maxSkipsPerRun: 100,
      });
      expect(report).not.toBeNull();
    });
  }
});
