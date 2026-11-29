/**
 * P-escape-cell-safe (M1-07, `.kiro/specs/export/design.md`): `escapeCell` never returns a cell a
 * spreadsheet reads as a formula, never shortens or changes a safe cell, and only ever adds one
 * leading quote. Run against the real function and a planted bug.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { csvLine, escapeCell, FORMULA_PREFIXES } from "../src/index.js";
import { addressLine, NUM_RUNS } from "./arbitraries.js";

const cell = fc.oneof(
  { weight: 3, arbitrary: addressLine },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.constantFrom(...FORMULA_PREFIXES), addressLine)
      .map(([p, rest]) => p + rest),
  },
  { weight: 1, arbitrary: fc.constantFrom("=SUM(A1:A2)", "+1", "-1", "@cmd", "\t=1", "\r=1", "") },
);

function safe(escapeFn: (v: string) => string) {
  return fc.property(cell, (v) => {
    const out = escapeFn(v);
    expect(FORMULA_PREFIXES.some((p) => out.startsWith(p))).toBe(false);
    if (FORMULA_PREFIXES.some((p) => v.startsWith(p))) expect(out).toBe(`'${v}`);
    else expect(out).toBe(v);
  });
}

describe("P-escape-cell-safe (M1-07)", () => {
  it(`P-escape-cell-safe: escapeCell neutralises =, +, -, @, tab and CR and keeps every other cell (${NUM_RUNS} runs)`, () => {
    fc.assert(safe(escapeCell), { numRuns: NUM_RUNS });
  });

  it("P-escape-cell-safe: the planted bug (tab and CR forgotten) is caught", () => {
    const planted = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v);
    const result = fc.check(safe(planted), { numRuns: NUM_RUNS, seed: 7072 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `P-escape-cell-safe: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
    );
  });

  it("csvLine escapes, then quotes", () => {
    expect(csvLine(["=1", 'a"b', "x,y", "plain"])).toBe(`'=1,"a""b","x,y",plain`);
  });
});
