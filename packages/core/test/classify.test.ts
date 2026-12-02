/**
 * M2-15 AC 2 (`.kiro/specs/confidence/`): every row of the confidence table and every reason code,
 * table-driven, plus the validators, the risk order, `already_valid` and the pipeline end to end.
 * Table v2 (owner decisions 2026-12-02): C6, an incomplete record is never auto-approvable; C7,
 * structured split signals.
 *
 * `cls` passes the record input of a `proposalFor` Proposal as evidence (C6 needs it); pipeline
 * runs pass theirs explicitly.
 */
import { describe, expect, it } from "vitest";
import {
  type ClassifyEvidence,
  CONFIDENCE_TABLE,
  CONFIDENCE_TABLE_VERSION,
  CORE_MINIMAL_CLASSIFY_PACK,
  classify,
  confidenceRow,
  DEFAULT_AUTO_APPROVE_THRESHOLD,
  FIELD_ORIGINS,
  type Finding,
  PROVENANCE_KINDS,
  type Proposal,
  REASON_CODES,
  type ReasonCode,
  resolveThreshold,
  riskOf,
  runPipeline,
  sourcePassesPack,
  splitValidators,
  unconsumedInput,
} from "../src/index.js";
import {
  type FieldPlan,
  inputOf,
  proposalFor,
  SPAN,
  warnOn,
  withInput,
} from "./classify-support.js";

const PACK = CORE_MINIMAL_CLASSIFY_PACK;
const T = DEFAULT_AUTO_APPROVE_THRESHOLD;
const TOWN_KNOWN: ClassifyEvidence = { knownTown: [{ element: "TwnNm", index: 0 }] };
const cls: typeof classify = (p, pack, form, threshold, evidence = {}) =>
  classify(p, pack, form, threshold, withInput(p, evidence));

describe("confidence table v2", () => {
  it("has exactly one row per (kind × origin × agree): 24 rows", () => {
    expect(CONFIDENCE_TABLE.version).toBe("2");
    expect(CONFIDENCE_TABLE_VERSION).toBe("2");
    expect(CONFIDENCE_TABLE.defaultThreshold).toBe(0.8);
    const keys = CONFIDENCE_TABLE.rows.map((r) => `${r.kind}|${r.origin}|${r.validatorsAgree}`);
    expect(new Set(keys).size).toBe(24);
    for (const kind of PROVENANCE_KINDS)
      for (const origin of FIELD_ORIGINS)
        for (const agree of [true, false]) expect(keys).toContain(`${kind}|${origin}|${agree}`);
  });

  it("is ordered: agree >= disagree, deterministic >= llm, values in [0, 1]", () => {
    for (const kind of PROVENANCE_KINDS) {
      for (const origin of FIELD_ORIGINS) {
        expect(confidenceRow(kind, origin, true).confidence).toBeGreaterThanOrEqual(
          confidenceRow(kind, origin, false).confidence,
        );
      }
      for (const agree of [true, false]) {
        expect(confidenceRow(kind, "deterministic", agree).confidence).toBeGreaterThanOrEqual(
          confidenceRow(kind, "llm", agree).confidence,
        );
      }
    }
    for (const r of CONFIDENCE_TABLE.rows) {
      expect(r.confidence).toBeGreaterThanOrEqual(0);
      expect(r.confidence).toBeLessThanOrEqual(1);
      expect(r.autoApprovable).toBe(
        (r.kind === "span" || r.kind === "transform") && r.validatorsAgree,
      );
    }
  });

  // Each row through `classify`: Ctry is a deterministic span that agrees (0.95), and TwnNm takes
  // the row's kind, origin and agreement. Deterministic disagreement: a warn finding aimed at TwnNm.
  // LLM agreement: a known-town confirmation; LLM disagreement: none (no independent evidence).
  it.each(
    CONFIDENCE_TABLE.rows.map((r) => [
      `${r.kind} / ${r.origin} / ${r.validatorsAgree ? "agree" : "disagree"} = ${r.confidence}`,
      r,
    ]),
  )("row %s", (_name, row) => {
    const llm = row.origin === "llm";
    const plan: FieldPlan = { Ctry: SPAN, TwnNm: { kind: row.kind, llm } };
    const findings = !llm && !row.validatorsAgree ? [warnOn("TwnNm")] : [];
    const evidence = llm && row.validatorsAgree ? TOWN_KNOWN : {};
    const c = cls(proposalFor(plan, findings), PACK, "hybrid", T, evidence);
    const town = c.fields.find((f) => f.element === "TwnNm");
    expect(town?.confidence).toBe(row.confidence);
    expect(town?.validatorsAgree).toBe(row.validatorsAgree);
    expect(c.confidence).toBe(Math.min(0.95, row.confidence));
    expect(c.state).toBe(
      row.autoApprovable && row.confidence >= T ? "auto_approvable" : "needs_review",
    );
  });
});

const reject: Finding = {
  ruleId: "length.exceeded",
  severity: "reject",
  target: null,
  message: "t",
};

/** One minimal case per reason code. */
const REASON_CASES: Record<
  ReasonCode,
  () => { proposal: Proposal; evidence?: ClassifyEvidence; threshold?: number }
> = {
  "classify.reason.below_threshold": () => ({
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN }),
    threshold: 0.99,
  }),
  "classify.reason.llm_unverified": () => ({
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN, StrtNm: { kind: "span", llm: true } }),
  }),
  "classify.reason.mandatory_missing": () => ({ proposal: proposalFor({ Ctry: SPAN }) }),
  "classify.reason.provenance_not_auto": () => ({
    proposal: proposalFor({ Ctry: { kind: "inferred" }, TwnNm: SPAN }),
  }),
  "classify.reason.reject_finding": () => ({
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN }, [reject]),
  }),
  "classify.reason.rejected_candidate": () => ({
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN }, [], {}, [
      {
        element: "StrtNm",
        value: "NOT IN THE INPUT",
        provenance: { kind: "span", span: { start: 0, end: 3 } },
      },
    ]),
  }),
  "classify.reason.review_finding": () => ({
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN }, [
      { ruleId: "llm.unavailable", severity: "warn", target: null, message: "t" },
    ]),
  }),
  "classify.reason.source_finding": () => ({
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN }),
    evidence: { sourceFindings: ["ingest.xlsx.leading_zero_lost"] },
  }),
  "classify.reason.unconsumed_input": () => ({
    // The record holds a street line no field consumed.
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN }, [], {}, [], ["StrtNm"]),
  }),
  "classify.reason.validators_disagree": () => ({
    // A deterministic PstCd that the DE zip pattern does not accept.
    proposal: proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: SPAN }, [], { postcode: "1011" }),
  }),
};

describe("reason codes", () => {
  it("the case table covers the closed list exactly", () => {
    expect(Object.keys(REASON_CASES).sort()).toEqual([...REASON_CODES]);
    expect([...REASON_CODES]).toEqual([...REASON_CODES].sort());
  });

  it.each([...REASON_CODES])("%s", (code) => {
    const { proposal, evidence, threshold } = REASON_CASES[code]();
    const c = cls(proposal, PACK, "hybrid", threshold ?? T, evidence ?? {});
    expect(c.state).toBe("needs_review");
    expect(c.reasons).toContain(code);
    expect(c.reasons).toEqual([...c.reasons].sort());
  });

  it("the baseline is auto_approvable with no reasons", () => {
    const c = cls(proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: SPAN }), PACK, "structured", T);
    expect(c).toMatchObject({ state: "auto_approvable", reasons: [], confidence: 0.95 });
    expect(c.threshold).toBe(T);
    expect(c.tableVersion).toBe("2");
    expect(c.pack).toBe("core-minimal@0.1.0");
  });
});

describe("validators", () => {
  const fieldOf = (c: ReturnType<typeof classify>, e: string) =>
    c.fields.find((f) => f.element === e);

  it("PstCd: the chromium zip of the record's country", () => {
    const ok = cls(proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: SPAN }), PACK, "hybrid", T);
    expect(fieldOf(ok, "PstCd")?.validators).toEqual([{ id: "postcode.zip", pass: true }]);
    const gb = cls(
      proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: SPAN }, [], { ctry: "GB", postcode: "10115" }),
      PACK,
      "hybrid",
      T,
    );
    expect(fieldOf(gb, "PstCd")?.validatorsAgree).toBe(false);
    // HK has no zip pattern: not applicable, so a deterministic PstCd agrees and an LLM one does not.
    const hk = (llm: boolean) =>
      cls(
        proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: { kind: "span", llm } }, [], { ctry: "HK" }),
        PACK,
        "hybrid",
        T,
      );
    expect(fieldOf(hk(false), "PstCd")?.validators).toEqual([]);
    expect(fieldOf(hk(false), "PstCd")?.validatorsAgree).toBe(true);
    expect(fieldOf(hk(true), "PstCd")?.validatorsAgree).toBe(false);
    expect(hk(true).reasons).toContain("classify.reason.llm_unverified");
  });

  it("an LLM PstCd that the zip accepts is auto-approvable (C3 allows it)", () => {
    const c = cls(
      proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: { kind: "span", llm: true } }),
      PACK,
      "hybrid",
      T,
    );
    expect(c.state).toBe("auto_approvable");
  });

  it("TwnNm: known town only from the dataset stage; an LLM town needs it", () => {
    const llmTown: FieldPlan = { Ctry: SPAN, TwnNm: { kind: "span", llm: true } };
    expect(cls(proposalFor(llmTown), PACK, "hybrid", T).state).toBe("needs_review");
    const known = cls(proposalFor(llmTown), PACK, "hybrid", T, TOWN_KNOWN);
    expect(known.state).toBe("auto_approvable");
    expect(known.confidence).toBe(0.85);
  });

  it("CtrySubDvsn: a chromium sub key or name; Ctry: an ISO code with a chromium record", () => {
    const us = cls(
      proposalFor({ Ctry: SPAN, TwnNm: SPAN, CtrySubDvsn: { kind: "span", llm: true } }, [], {
        ctry: "US",
        postcode: "94105",
        town: "SAN FRANCISCO",
        sub: "CA",
      }),
      PACK,
      "hybrid",
      T,
    );
    expect(fieldOf(us, "CtrySubDvsn")?.validators).toEqual([
      { id: "subdivision.known", pass: true },
    ]);
    expect(fieldOf(us, "Ctry")?.validators).toEqual([{ id: "country.iso", pass: true }]);
    const xx = cls(proposalFor({ Ctry: SPAN, TwnNm: SPAN }, [], { ctry: "XX" }), PACK, "hybrid", T);
    expect(fieldOf(xx, "Ctry")?.validatorsAgree).toBe(false);
    expect(xx.reasons).toContain("classify.reason.validators_disagree");
  });

  it("dataset findings are informational for deterministic fields, not for LLM fields", () => {
    for (const ruleId of ["dataset.no_match", "dataset.ambiguous", "dataset.partial_coverage"]) {
      const det = cls(
        proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: SPAN }, [warnOn("PstCd", ruleId)]),
        PACK,
        "hybrid",
        T,
      );
      expect(det.state, ruleId).toBe("auto_approvable");
      const llm = cls(
        proposalFor({ Ctry: SPAN, TwnNm: SPAN, PstCd: { kind: "span", llm: true } }, [
          warnOn("PstCd", ruleId),
        ]),
        PACK,
        "hybrid",
        T,
      );
      expect(llm.state, ruleId).toBe("needs_review");
      expect(llm.reasons).toEqual(["classify.reason.llm_unverified"]);
    }
  });
});

describe("risk", () => {
  it("reject findings first, then empty mandatory elements, then ascending confidence", () => {
    const withReject = cls(proposalFor({ Ctry: SPAN, TwnNm: SPAN }, [reject]), PACK, "hybrid", T);
    const empty = cls(proposalFor({ Ctry: SPAN }), PACK, "hybrid", T);
    const low = cls(proposalFor({ Ctry: SPAN, TwnNm: { kind: "dataset" } }), PACK, "hybrid", T);
    const high = cls(proposalFor({ Ctry: SPAN, TwnNm: SPAN }), PACK, "hybrid", T);
    expect(withReject.risk).toBeGreaterThan(empty.risk);
    expect(empty.risk).toBeGreaterThan(low.risk);
    expect(low.risk).toBeGreaterThan(high.risk);
    expect(high.risk).toBe(riskOf(0, 0.95));
    expect(riskOf(0, 0.95)).toBe(50);
    expect(riskOf(1, 0)).toBe(2001);
    expect(riskOf(2, 0)).toBe(3002);
    // Tiers never overlap: the lowest tier-1 risk exceeds the highest tier-0 risk.
    expect(riskOf(1, 1)).toBeGreaterThan(riskOf(0, 0));
    expect(riskOf(2, 1)).toBeGreaterThan(riskOf(1, 0));
  });
});

describe("threshold", () => {
  it("a confidence equal to the threshold is auto-approvable", () => {
    const p = proposalFor({ Ctry: SPAN, TwnNm: SPAN });
    expect(cls(p, PACK, "hybrid", 0.95).state).toBe("auto_approvable");
    expect(cls(p, PACK, "hybrid", 0.951).state).toBe("needs_review");
  });

  it("classify rejects a threshold outside [0, 1]; resolveThreshold falls back to the default", () => {
    const p = proposalFor({ Ctry: SPAN, TwnNm: SPAN });
    for (const bad of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => cls(p, PACK, "hybrid", bad)).toThrow(TypeError);
    }
    for (const bad of [undefined, null, "0.5", -1, 2, Number.NaN])
      expect(resolveThreshold(bad)).toBe(0.8);
    expect(resolveThreshold(0)).toBe(0);
    expect(resolveThreshold(0.65)).toBe(0.65);
  });
});

describe("already_valid", () => {
  const hybrid = [
    { element: "TwnNm", value: "Stavanger" },
    { element: "Ctry", value: "NO" },
    { element: "AdrLine", value: "Sjøgata 14" },
  ];
  const structured = [
    { element: "StrtNm", value: "Bankgata" },
    { element: "BldgNb", value: "1" },
    { element: "PstCd", value: "0150" },
    { element: "TwnNm", value: "Oslo" },
    { element: "Ctry", value: "NO" },
  ];
  const unchanged = proposalFor({ Ctry: SPAN });

  it("a structured or hybrid source that passes the pack is already_valid", () => {
    expect(cls(unchanged, PACK, "hybrid", T, { source: hybrid }).state).toBe("already_valid");
    expect(cls(unchanged, PACK, "structured", T, { source: structured }).state).toBe(
      "already_valid",
    );
    expect(cls(unchanged, PACK, "hybrid", T, { source: structured }).state).toBe("already_valid");
    const c = cls(unchanged, PACK, "hybrid", T, { source: hybrid });
    expect(c.reasons).toEqual([]);
  });

  it.each([
    ["an AdrLine under a structured target", hybrid, "structured"],
    [
      "three AdrLine",
      [...hybrid, { element: "AdrLine", value: "b" }, { element: "AdrLine", value: "c" }],
      "hybrid",
    ],
    [
      "an AdrLine repeating TwnNm",
      [...hybrid.slice(0, 2), { element: "AdrLine", value: "Sjøgata 14, Stavanger" }],
      "hybrid",
    ],
    ["no TwnNm", hybrid.filter((e) => e.element !== "TwnNm"), "hybrid"],
    [
      "an unknown Ctry",
      hybrid.map((e) => (e.element === "Ctry" ? { ...e, value: "XX" } : e)),
      "hybrid",
    ],
    [
      "an over-length TwnNm",
      hybrid.map((e) => (e.element === "TwnNm" ? { ...e, value: "S".repeat(36) } : e)),
      "hybrid",
    ],
    [
      "an element outside PostalAddress24",
      [...structured, { element: "Dept", value: "A" }],
      "structured",
    ],
    ["a blank value", [...structured.slice(1), { element: "StrtNm", value: "  " }], "structured"],
    ["two TwnNm", [...structured, { element: "TwnNm", value: "Oslo" }], "structured"],
    ["address lines only", [{ element: "AdrLine", value: "Bankgata 1" }], "hybrid"],
  ] as const)("not with %s", (_n, source, form) => {
    expect(sourcePassesPack(source, PACK, form)).toBe(false);
    expect(cls(unchanged, PACK, form, T, { source }).state).toBe("needs_review");
  });

  it("not with a reject finding or a reader finding", () => {
    expect(
      cls(proposalFor({ Ctry: SPAN }, [reject]), PACK, "hybrid", T, { source: hybrid }).state,
    ).toBe("needs_review");
    expect(cls(unchanged, PACK, "hybrid", T, { source: hybrid, sourceFindings: ["x"] }).state).toBe(
      "needs_review",
    );
  });
});

describe("through the pipeline", () => {
  const run = (lines: string[]) =>
    runPipeline({ id: "r", originalLines: lines }, { pack: PACK, charset: null });

  it("M2-13 de-01 (WACHOLDERWEG 52A / D-10115 BERLIN / DE) is auto_approvable", async () => {
    const lines = ["WACHOLDERWEG 52A", "D-10115 BERLIN", "DE"];
    const r = await run(lines);
    const c = cls(r.proposal, PACK, "structured", T, {
      knownTown: r.validators.knownTown,
      input: { originalLines: lines },
    });
    expect(c.state).toBe("auto_approvable");
    // Every field is a span (`DE` written as the alpha-2 code); PstCd is a transform (`D-` dropped).
    expect(c.confidence).toBe(0.95);
    expect(c.fields.find((f) => f.element === "PstCd")?.confidence).toBe(0.9);
  });

  it("a parser finding reaches the Proposal and sends the record to review (BL-01 7301365866)", async () => {
    const lines = ["Sample Plaza, 9 Sample Lane", "Kwun Tong, Kowloon", "999077", "HONG KONG"];
    const r = await run(lines);
    expect(r.proposal.fields.find((f) => f.element === "Ctry")?.value).toBe("HK");
    expect(r.proposal.fields.some((f) => f.element === "PstCd")).toBe(false);
    expect(r.proposal.findings.map((f) => f.ruleId)).toContain("parser.hk.placeholder_postcode");
    const c = cls(r.proposal, PACK, "hybrid", T, { input: { originalLines: lines } });
    expect(c.state).toBe("needs_review");
    expect(c.reasons).toContain("classify.reason.review_finding");
  });

  it("a country inferred from the postcode shape is never auto-approved (C1)", async () => {
    const lines = ["Musterweg 4", "D-10115 Berlin"];
    const r = await run(lines);
    expect(r.proposal.fields.find((f) => f.element === "Ctry")?.provenance.kind).toBe("inferred");
    const c = cls(r.proposal, PACK, "hybrid", T, { input: { originalLines: lines } });
    expect(c.state).toBe("needs_review");
    expect(c.reasons).toContain("classify.reason.provenance_not_auto");
  });
});

describe("C6: an incomplete record is never auto-approvable (table v2)", () => {
  const clean: FieldPlan = { Ctry: SPAN, TwnNm: SPAN, PstCd: SPAN, StrtNm: SPAN };
  const run = (lines: string[], partyName?: string) =>
    runPipeline(
      { id: "r", originalLines: lines, ...(partyName ? { partyName } : {}) },
      { pack: PACK, charset: null },
    );

  it("a record whose whole input reached a field is auto_approvable", () => {
    const p = proposalFor(clean);
    expect(unconsumedInput(p, inputOf(p))).toEqual([]);
    expect(cls(p, PACK, "structured", T).state).toBe("auto_approvable");
  });

  it.each([["StrtNm"], ["PstCd"], ["CtrySubDvsn"]] as const)(
    "the text of %s with no field sends the record to review, in either form",
    (element) => {
      const plan = Object.fromEntries(Object.entries(clean).filter(([e]) => e !== element));
      const p = proposalFor(plan, [], {}, [], [element]);
      expect(unconsumedInput(p, inputOf(p))).toHaveLength(1);
      for (const form of ["structured", "hybrid"] as const) {
        const c = cls(p, PACK, form, T);
        expect(c.state).toBe("needs_review");
        expect(c.reasons).toEqual(["classify.reason.unconsumed_input"]);
      }
    },
  );

  it("without the record input nothing is auto_approvable (coverage cannot be shown)", () => {
    const p = proposalFor(clean);
    const c = classify(p, PACK, "structured", T, {});
    expect(c.state).toBe("needs_review");
    expect(c.reasons).toEqual(["classify.reason.unconsumed_input"]);
    // already_valid does not depend on it: the source passes the pack unchanged.
    const source = [
      { element: "TwnNm", value: "Oslo" },
      { element: "Ctry", value: "NO" },
    ];
    expect(classify(proposalFor({ Ctry: SPAN }), PACK, "hybrid", T, { source }).state).toBe(
      "already_valid",
    );
  });

  it("unconsumedInput gives the uncovered ranges; spaces, punctuation and symbols are not text", async () => {
    const lines = ["KITAHAMA 9-7-17", "CHUO-KU", "OSAKA-SHI 541-0041", "JP"];
    const r = await run(lines);
    const ranges = unconsumedInput(r.proposal, { originalLines: lines });
    expect(ranges.map((s) => lines.join("\n").slice(s.start, s.end))).toEqual(["9-7-17"]);
    const c = cls(r.proposal, PACK, "structured", T, { input: { originalLines: lines } });
    expect(c.reasons).toContain("classify.reason.unconsumed_input");
    // `〒` and `,` left over are not address text.
    const jp = ["〒100-0005", "東京都千代田区丸の内", "JP"];
    const rj = await run(jp);
    const left = unconsumedInput(rj.proposal, { originalLines: jp }).map((s) =>
      jp.join("\n").slice(s.start, s.end),
    );
    expect(left.join("")).not.toMatch(/〒/u);
  });

  it("a PstBx or PstCd label word before its value counts as consumed; floor and room words do not", async () => {
    const box = ["Postfach 42492", "90402 Nürnberg", "DE"];
    const rb = await run(box);
    expect(rb.proposal.fields.find((f) => f.element === "PstBx")?.value).toBe("42492");
    expect(unconsumedInput(rb.proposal, { originalLines: box })).toEqual([]);
    expect(cls(rb.proposal, PACK, "structured", T, { input: { originalLines: box } }).state).toBe(
      "auto_approvable",
    );
    const room = ["Room 11C, Halvorine Court", "116 Fennoquay Rd", "GUANGZHOU 510000", "PRC"];
    const rr = await run(room);
    expect(rr.proposal.fields.find((f) => f.element === "Room")?.value).toBe("11C");
    const left = unconsumedInput(rr.proposal, { originalLines: room }).map((s) =>
      room.join("\n").slice(s.start, s.end),
    );
    expect(left).toEqual(["Room"]);
  });

  it("a line repeating the party name is not address text (the llmInput guardrail)", async () => {
    const lines = ["Tirravon GmbH", "WACHOLDERWEG 52A", "D-10115 BERLIN", "DE"];
    const named = await run(lines, "Tirravon GmbH");
    expect(
      unconsumedInput(named.proposal, { originalLines: lines, partyName: "Tirravon GmbH" }),
    ).toEqual([]);
    // Without the name the same line is unconsumed text.
    expect(unconsumedInput(named.proposal, { originalLines: lines })).toHaveLength(1);
  });
});

describe("C7: structured split signals (table v2); the hybrid form never reads them", () => {
  const run = async (lines: string[]) => {
    const r = await runPipeline({ id: "r", originalLines: lines }, { pack: PACK, charset: null });
    const at = (form: "structured" | "hybrid") =>
      classify(r.proposal, PACK, form, T, { input: { originalLines: lines } });
    return { proposal: r.proposal, structured: at("structured"), hybrid: at("hybrid") };
  };
  const failing = (c: ReturnType<typeof classify>) =>
    c.fields.flatMap((f) => f.validators.filter((v) => !v.pass).map((v) => `${f.element}:${v.id}`));

  it.each([
    [
      "street.type_once: a street glued to a locality",
      ["162 Vintrasse Marg Connaught Place", "New Delhi 110001", "IN"],
      ["StrtNm:street.type_once"],
    ],
    [
      "street.number_glued: a number in the street and no BldgNb",
      ["Estravin Road 165", "KWUN TONG", "Hong Kong"],
      ["StrtNm:street.number_glued"],
    ],
    [
      "split.one_token: floor and unit cut out of one token",
      ["117 ANG MO KIO AVENUE 3 #15-169", "SINGAPORE 569933", "SG"],
      ["Flr:split.one_token", "Room:split.one_token"],
    ],
  ])("%s", async (_name, lines, expected) => {
    const { structured, hybrid } = await run(lines);
    expect(failing(structured)).toEqual(expected);
    expect(structured.state).toBe("needs_review");
    expect(structured.reasons).toEqual(["classify.reason.validators_disagree"]);
    // A field the signal marks scores as a disagreeing span (table row span/deterministic/false).
    const marked = structured.fields.find((f) => f.validators.some((v) => !v.pass));
    expect(marked?.confidence).toBe(confidenceRow("span", "deterministic", false).confidence);
    // Hybrid: unchanged by C7.
    expect(failing(hybrid)).toEqual([]);
    expect(hybrid.state).toBe("auto_approvable");
  });

  it.each([
    ["one street-type word and a BldgNb", ["162 Vintrasse Marg", "New Delhi 110001", "IN"]],
    ["a number in the street with a BldgNb", ["117 ANG MO KIO AVENUE 3", "SINGAPORE 569933", "SG"]],
    ["a German street and number", ["WACHOLDERWEG 52A", "D-10115 BERLIN", "DE"]],
  ])("no signal with %s: structured stays auto_approvable", async (_name, lines) => {
    const { structured } = await run(lines);
    expect(failing(structured)).toEqual([]);
    expect(structured.state).toBe("auto_approvable");
  });

  it("splitValidators reads only what it is given: no text, no one-token check", () => {
    const fields = [
      {
        element: "Flr",
        index: 0,
        value: "15",
        provenance: { kind: "span", span: { start: 1, end: 3 } },
      },
      {
        element: "Room",
        index: 0,
        value: "169",
        provenance: { kind: "span", span: { start: 4, end: 7 } },
      },
    ] as const;
    expect(splitValidators(fields[0], { fields, text: "#15-169" })).toEqual([
      { id: "split.one_token", pass: false },
    ]);
    expect(splitValidators(fields[0], { fields, text: "#15 169" })).toEqual([]);
    expect(splitValidators(fields[0], { fields, text: null })).toEqual([]);
  });
});
