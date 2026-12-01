/**
 * P1 P-GOLD-1 never invents a value (`.kiro/specs/accuracy-eval/design.md`, Property 1).
 * Feature: accuracy-eval, Property 1: every gold value is a span, a transform-table output or a
 * labeller-marked dataset value, and fits its pain.001.001.09 limit.
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { maxLengthIn } from "../../../packages/core/src/rules/element-map.js";
import { TRANSFORMS } from "../../../packages/core/src/transforms/table.js";
import {
  codePoints,
  type GoldRecord,
  LABEL_ELEMENTS,
  LABEL_VERSION,
  type LabelElement,
} from "../schema.js";
import { parseGold } from "../scripts/import-labels.js";
import { type Classify, pGold1Violations } from "../scripts/lib/checks.js";
import { normalise, windows } from "../scripts/lib/trace.js";
import { inputLines, lengthAround, scriptWord, spanOfLength } from "./arbitraries.js";
import { TEST_RECORDS } from "./fixtures/test-labels.js";

const GOLD = fileURLToPath(new URL("../v1/gold.jsonl", import.meta.url));

type Case = {
  record: GoldRecord;
  element: LabelElement;
  expect: "none" | "untraceable" | "length";
};

const record = (
  lines: string[],
  el: LabelElement,
  value: string | undefined,
  dataset: boolean,
): GoldRecord => ({
  ...(TEST_RECORDS[0] as GoldRecord),
  id: "c-0001",
  lines,
  structured: value === undefined ? {} : { [el]: value },
  hybrid: { fields: {}, adrLine: [] },
  mustStayEmpty: [],
  datasetElements: dataset ? [el] : [],
});

const element = fc.constantFrom(...LABEL_ELEMENTS);
const limit = (el: LabelElement) => maxLengthIn(LABEL_VERSION, el) ?? 70;

/** Each construction tags its expected outcome, so the oracle does not use the checker. */
const cases: fc.Arbitrary<Case> = fc.oneof(
  // span: a trimmed substring of one normalised line, within the element limit
  fc.tuple(inputLines, element, fc.nat(), fc.nat()).map(([lines, el, a, b]): Case => {
    const line = [...normalise(lines[a % lines.length] ?? "")];
    const start = a % line.length;
    const end = Math.min(line.length, start + 1 + (b % limit(el)));
    const value = line.slice(start, end).join("").trim();
    return { record: record(lines, el, value || undefined, false), element: el, expect: "none" };
  }),
  // transform: one transform-table entry applied to a token run
  fc
    .tuple(inputLines, element, fc.nat(), fc.constantFrom(...TRANSFORMS))
    .map(([lines, el, i, t]): Case => {
      const ws = [...windows(lines)];
      const value = normalise(t.apply(ws[i % ws.length] ?? ""));
      const ok = value.length > 0 && codePoints(value) <= limit(el);
      return {
        record: record(lines, el, ok ? value : undefined, false),
        element: el,
        expect: "none",
      };
    }),
  // dataset: not in the input, but the labeller marked the element
  fc.tuple(inputLines, element, scriptWord).map(([lines, el, w]): Case => {
    const value = [...`※${w}`].slice(0, limit(el)).join("");
    return { record: record(lines, el, value, true), element: el, expect: "none" };
  }),
  // invented: a value no line holds and no transform can produce, not marked dataset (R8.7)
  fc.tuple(inputLines, element, scriptWord).map(([lines, el, w]): Case => {
    const value = [...`※${w}`].slice(0, limit(el)).join("");
    return { record: record(lines, el, value, false), element: el, expect: "untraceable" };
  }),
  // length: a span of exactly limit-1, limit or limit+1 code points
  element
    .filter((el) => limit(el) >= 16)
    .chain((el) =>
      lengthAround(limit(el)).chain((n) =>
        spanOfLength(n).map(
          ({ value, lines }): Case => ({
            record: record(lines.slice(0, 4), el, value, false),
            element: el,
            expect: codePoints(value) > limit(el) ? "length" : "none",
          }),
        ),
      ),
    )
    .filter((c) => c.record.lines.length <= 4),
  // blank
  fc.tuple(inputLines, element).map(
    ([lines, el]): Case => ({
      record: record(lines, el, undefined, false),
      element: el,
      expect: "none",
    }),
  ),
);

function holds(c: Case, classify?: Classify): boolean {
  const before = structuredClone(c.record);
  const got = new Set(pGold1Violations(c.record, classify).map((f) => f.code));
  expect(c.record).toEqual(before); // R7.11: the checker never alters a value
  if (c.expect === "none") return got.size === 0;
  if (c.expect === "untraceable")
    return got.has("trace.untraceable") && !got.has("length.exceeded");
  return got.has("length.exceeded");
}

describe("P-GOLD-1", () => {
  it("P1 P-GOLD-1 never invents a value", () => {
    fc.assert(
      fc.property(cases, (c) => holds(c)),
      { numRuns: 500 },
    );
  });

  it("P1 P-GOLD-1 planted bug: a classifier that accepts any value as a span is caught", () => {
    const planted: Classify = () => ({ kind: "span" });
    const result = fc.check(
      fc.property(cases, (c) => holds(c, planted)),
      { numRuns: 500, seed: 20261201 },
    );
    expect(result.failed).toBe(true);
    const [counterexample] = result.counterexample ?? [];
    expect(counterexample?.expect).toBe("untraceable");
  });

  it("P1 P-GOLD-1 over the test fixture: an invented town is flagged, the fixture labels are clean", () => {
    for (const r of TEST_RECORDS) expect(pGold1Violations(r)).toEqual([]);
    const invented = { ...(TEST_RECORDS[0] as GoldRecord), structured: { TwnNm: "Potsdam" } };
    expect(pGold1Violations(invented).map((f) => f.id)).toEqual([
      "c-9001:trace.untraceable:structured.TwnNm",
    ]);
  });

  const gold = existsSync(GOLD) ? parseGold(readFileSync(GOLD, "utf8")) : [];

  it.skipIf(gold.length === 0)("P1 P-GOLD-1 over v1/gold.jsonl (property)", () => {
    fc.assert(
      fc.property(fc.constantFrom(...gold), (r) => pGold1Violations(r).length === 0),
      { numRuns: 500 },
    );
  });

  it.skipIf(gold.length === 0)("P-GOLD-1 direct check over every record of v1/gold.jsonl", () => {
    expect(gold.flatMap((r) => pGold1Violations(r)).map((f) => f.id)).toEqual([]);
  });
});
