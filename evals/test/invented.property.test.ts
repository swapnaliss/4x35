/**
 * E1 (`.kiro/specs/evals/` Property 1): the invented check flags an LLM span that is not unique in
 * the NFC input and a span whose slice is not the value; a unique span that reproduces its value is
 * not flagged. With a planted bug (the occurrence count skipped) fast-check must find a
 * counterexample.
 */
import { nfc, occurrences, recordInput } from "@4x35/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { inventedFields, type ProposedField } from "../accuracy/score.js";
import { inventedOf } from "../score.js";

const RUNS = 500;

/** Short lines over a tiny alphabet, so repeated substrings are common. */
const linesArb = fc.array(fc.stringMatching(/^[AB ]{1,12}$/), { minLength: 1, maxLength: 4 });

/** A record, a span inside one line, and whether the value is the slice or a mutation of it. */
const caseArb = linesArb.chain((lines) => {
  const text = nfc(recordInput(lines));
  const starts: number[] = [];
  for (let i = 0; i < text.length; i += 1) if (text[i] !== "\n") starts.push(i);
  return fc.record({
    lines: fc.constant(lines),
    start: fc.constantFrom(...starts),
    len: fc.integer({ min: 1, max: 6 }),
    mutate: fc.boolean(),
  });
});

function fieldOf(c: { lines: string[]; start: number; len: number; mutate: boolean }) {
  const text = nfc(recordInput(c.lines));
  let end = c.start;
  while (end < text.length && end - c.start < c.len && text[end] !== "\n") end += 1;
  const slice = text.slice(c.start, end);
  const value = c.mutate ? `${slice}Z` : slice;
  const field: ProposedField = {
    element: "StrtNm",
    index: 0,
    value,
    provenance: { kind: "span", span: { start: c.start, end } },
    origin: "llm",
  };
  const shouldFlag = value !== slice || occurrences(text, value).count !== 1;
  return { field, shouldFlag };
}

/** The planted bug: trusts any LLM field whose provenance re-checks, without counting. */
function plantedInventedOf(lines: readonly string[], fields: readonly ProposedField[]): string[] {
  return inventedFields(lines, fields).map((f) => `${f.element}#${f.index}`);
}

const property = (check: typeof inventedOf) =>
  fc.property(caseArb, (c) => {
    const { field, shouldFlag } = fieldOf(c);
    const flagged = check(c.lines, [field]).length > 0;
    return flagged === shouldFlag;
  });

describe("E1 the invented check", () => {
  it("E1 the invented check flags a non-unique LLM span and a span whose slice is not the value", () => {
    fc.assert(property(inventedOf), { numRuns: RUNS });
  });

  it("planted bug (no occurrence count) is caught", () => {
    const out = fc.check(property(plantedInventedOf), { numRuns: RUNS, seed: 2501 });
    expect(out.failed).toBe(true);
    console.log(
      `E1 planted bug: seed 2501, failed after ${out.numRuns} runs, counterexample ${JSON.stringify(out.counterexample)}`,
    );
  });

  it("a deterministic span is not held to the uniqueness rule (only LLM fields are)", () => {
    const lines = ["AB AB"];
    const f: ProposedField = {
      element: "StrtNm",
      index: 0,
      value: "AB",
      provenance: { kind: "span", span: { start: 0, end: 2 } },
    };
    expect(inventedOf(lines, [f])).toEqual([]);
    expect(inventedOf(lines, [{ ...f, origin: "llm" }])).toEqual(["StrtNm#0"]);
  });

  it("a field with no provenance is invented", () => {
    const f = { element: "TwnNm", index: 0, value: "X", provenance: undefined } as ProposedField;
    expect(inventedOf(["X"], [f])).toEqual(["TwnNm#0"]);
  });
});
