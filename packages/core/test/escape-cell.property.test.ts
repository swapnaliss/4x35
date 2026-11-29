/**
 * P-escape-cell-safe (M1-07, extended by M1-08, `.kiro/specs/security-baseline/design.md`): for any
 * string, `escapeCell` never returns a cell a spreadsheet reads as a formula (`=`, `+`, `-`, `@`, tab
 * or CR first), never shortens or changes a safe cell, adds at most one leading quote, and
 * `unescapeCell` returns the exact original. Run against the real function and a planted bug.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { csvLine, ESCAPE_MARK, escapeCell, FORMULA_PREFIXES, unescapeCell } from "../src/index.js";
import { addressLine, NUM_RUNS } from "./arbitraries.js";

const cell = fc.oneof(
  { weight: 3, arbitrary: addressLine },
  { weight: 2, arbitrary: fc.string({ unit: "binary" }) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.constantFrom(...FORMULA_PREFIXES, ESCAPE_MARK, `${ESCAPE_MARK}=`), addressLine)
      .map(([p, rest]) => p + rest),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom("=SUM(A1:A2)", "+1", "-1", "@cmd", "\t=1", "\r=1", "'", "''=1", ""),
  },
);

const formulaLead = (v: string) => FORMULA_PREFIXES.some((p) => v.startsWith(p));

function safe(escapeFn: (v: string) => string, unescapeFn: (v: string) => string) {
  return fc.property(cell, (v) => {
    const out = escapeFn(v);
    expect(formulaLead(out)).toBe(false);
    expect(unescapeFn(out)).toBe(v);
    if (formulaLead(v) || v.startsWith(ESCAPE_MARK)) expect(out).toBe(`${ESCAPE_MARK}${v}`);
    else expect(out).toBe(v);
  });
}

describe("P-escape-cell-safe (M1-07, M1-08)", () => {
  it(`P-escape-cell-safe: no escaped cell begins with =, +, -, @, tab or CR, and unescapeCell returns the original (${NUM_RUNS} runs)`, () => {
    fc.assert(safe(escapeCell, unescapeCell), { numRuns: NUM_RUNS });
  });

  it("P-escape-cell-safe: the planted bug (tab and CR forgotten) is caught", () => {
    const planted = (v: string) => (/^[=+\-@']/.test(v) ? `'${v}` : v);
    const result = fc.check(safe(planted, unescapeCell), { numRuns: NUM_RUNS, seed: 7072 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `P-escape-cell-safe: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
    );
  });

  it("P-escape-cell-safe: the planted bug (a leading quote not escaped, so unescape is lossy) is caught", () => {
    const planted = (v: string) => (formulaLead(v) ? `'${v}` : v);
    const result = fc.check(safe(planted, unescapeCell), { numRuns: NUM_RUNS, seed: 7073 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `P-escape-cell-safe: planted lossy-unescape bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
    );
  });

  it("csvLine escapes, then quotes", () => {
    expect(csvLine(["=1", 'a"b', "x,y", "plain", "'q"])).toBe(`'=1,"a""b","x,y",plain,''q`);
  });
});
