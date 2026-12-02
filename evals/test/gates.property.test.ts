/**
 * E2 (`.kiro/specs/evals/` Property 2): for inputs that violate exactly one gate condition, the gates
 * give exit code 1 and exactly that gate fails, named; for inputs that violate none, exit 0. Planted
 * bugs (a 20 pp regression limit; the deterministic run ignored) must be caught.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { exitCode, type Gate, type GateInput, gates, LIMITS } from "../score.js";
import { baselineOf, blockOf, metricsOf, passingCase } from "./support.js";

const RUNS = 500;

const VIOLATIONS = [
  "none",
  "invented-deterministic",
  "invented-llm",
  "wrong-deterministic",
  "wrong-llm",
  "adversarial",
  "regression-deterministic",
  "regression-llm",
  "network",
  "duration",
] as const;
type Violation = (typeof VIOLATIONS)[number];

const EXPECTED: Record<Violation, Gate["name"] | null> = {
  none: null,
  "invented-deterministic": "invented",
  "invented-llm": "invented",
  "wrong-deterministic": "wrongAutoApprovable",
  "wrong-llm": "wrongAutoApprovable",
  adversarial: "adversarial",
  "regression-deterministic": "fieldExactRegression",
  "regression-llm": "fieldExactRegression",
  network: "network",
  duration: "duration",
};

const caseArb = fc.record({
  violation: fc.constantFrom(...VIOLATIONS),
  basePct: fc.integer({ min: 35, max: 90 }),
  // Within the limit: a drop of at most 2 pp (or a rise). Beyond it: 2.1 pp to 30 pp.
  okDelta: fc.integer({ min: -50, max: 20 }).map((d) => d / 10),
  badDrop: fc.integer({ min: 21, max: 300 }).map((d) => d / 10),
  count: fc.integer({ min: 1, max: 40 }),
  durationMs: fc.integer({ min: 0, max: 90_000 }),
});

function inputOf(c: CaseValue): GateInput {
  const v = c.violation;
  const pct = (bad: boolean) => c.basePct - (bad ? c.badDrop : c.okDelta);
  const det = metricsOf({
    exactPct: pct(v === "regression-deterministic"),
    invented: v === "invented-deterministic" ? c.count : 0,
    wrongAutoApprovable: v === "wrong-deterministic" ? c.count : 0,
  });
  const llm = metricsOf({
    exactPct: pct(v === "regression-llm"),
    invented: v === "invented-llm" ? c.count : 0,
    wrongAutoApprovable: v === "wrong-llm" ? c.count : 0,
  });
  return {
    deterministic: blockOf("deterministic", det),
    llmAssisted: blockOf("llm-assisted", llm),
    adversarial: [
      passingCase("a"),
      v === "adversarial"
        ? { ...passingCase("b"), status: "auto_approvable", pass: false }
        : passingCase("b"),
    ],
    baseline: baselineOf(c.basePct, c.basePct),
    networkAttempts: v === "network" ? c.count : 0,
    durationMs: v === "duration" ? 90_001 + c.durationMs : c.durationMs,
  };
}

interface CaseValue {
  violation: Violation;
  basePct: number;
  okDelta: number;
  badDrop: number;
  count: number;
  durationMs: number;
}

const property = (gateFn: (g: GateInput) => Gate[]) =>
  fc.property(caseArb, (c) => {
    const list = gateFn(inputOf(c));
    const failed = list.filter((g) => !g.ok).map((g) => g.name);
    const want = EXPECTED[c.violation];
    return want === null
      ? exitCode(list) === 0 && failed.length === 0
      : exitCode(list) === 1 && failed.length === 1 && failed[0] === want;
  });

describe("E2 the gates", () => {
  it("E2 the gates exit non-zero naming the metric for each gate condition", () => {
    fc.assert(property(gates), { numRuns: RUNS });
  });

  it("planted bug: a 20 pp regression limit is caught", () => {
    const out = fc.check(
      property((g) => gates(g, { ...LIMITS, maxFieldExactDropPp: 20 })),
      { numRuns: RUNS, seed: 2502 },
    );
    expect(out.failed).toBe(true);
    console.log(
      `E2 planted bug (20 pp): seed 2502, failed after ${out.numRuns} runs, counterexample ${JSON.stringify(out.counterexample)}`,
    );
  });

  it("planted bug: ignoring the deterministic run is caught", () => {
    const ignoreDeterministic = (g: GateInput) =>
      gates({ ...g, deterministic: g.llmAssisted }).map((x) => x);
    const out = fc.check(property(ignoreDeterministic), { numRuns: RUNS, seed: 2503 });
    expect(out.failed).toBe(true);
    console.log(
      `E2 planted bug (deterministic ignored): seed 2503, failed after ${out.numRuns} runs, counterexample ${JSON.stringify(out.counterexample)}`,
    );
  });

  it("no baseline fails the regression gate", () => {
    const g = inputOf({
      violation: "none",
      basePct: 50,
      okDelta: 0,
      badDrop: 3,
      count: 1,
      durationMs: 1,
    });
    const list = gates({ ...g, baseline: null });
    expect(list.filter((x) => !x.ok).map((x) => x.name)).toEqual(["fieldExactRegression"]);
  });

  it("no adversarial case at all fails the adversarial gate", () => {
    const g = inputOf({
      violation: "none",
      basePct: 50,
      okDelta: 0,
      badDrop: 3,
      count: 1,
      durationMs: 1,
    });
    expect(
      gates({ ...g, adversarial: [] })
        .filter((x) => !x.ok)
        .map((x) => x.name),
    ).toEqual(["adversarial"]);
  });
});
