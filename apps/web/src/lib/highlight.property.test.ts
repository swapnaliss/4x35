// D1 (M2-19, `.kiro/specs/review/design.md` "Highlight function and D1"): for any `span` or
// `transform` field, the highlighted range in the original lines is exactly the field's source
// offsets. Generated proposals: four MT-style lines over domain alphabets (whitespace runs, tabs,
// NBSP, CJK, Devanagari, Arabic, Cyrillic, Latin with NFD diacritics) at the 15/16/17, 34/35/36 and
// 69/70/71 boundaries, and fields whose source span lies on one line or crosses line breaks.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  highlightOf,
  highlightRanges,
  type LineRange,
  type ProvenanceLike,
  rulerLines,
  type Span,
  spanText,
} from "./highlight";

const NUM_RUNS = 1000;

const ALPHABETS = [
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-/.,'",
  "   \t ",
  "東京都渋谷区神南丁目番地",
  "मुंबईनगरपालिकाभवन",
  "شارعالملكفهدالرياض",
  "МоскваулицаТверскаядом",
  "ÄÖÜäöüßéèçñ",
  "éàö", // NFD: letter + combining mark
];
const char = fc.constantFrom(...ALPHABETS).chain((a) => fc.constantFrom(...[...a]));
const lengths = fc.constantFrom(0, 1, 3, 15, 16, 17, 34, 35, 36, 69, 70, 71);
const line = lengths.chain((n) =>
  fc.array(char, { minLength: n, maxLength: n }).map((cs) => cs.join("")),
);
const lines = fc.array(line, { minLength: 1, maxLength: 4 });

/** A proposal field over `ls`: kind span or transform, its source span anywhere in the input. */
const fieldOver = (ls: string[]) => {
  const total = rulerLines(ls).join("\n").length;
  return fc
    .tuple(
      fc.nat({ max: Math.max(0, total) }),
      fc.nat({ max: Math.max(0, total) }),
      fc.constantFrom("span", "transform"),
    )
    .map(([a, b, kind]): { span: Span; provenance: ProvenanceLike } => {
      const span = { start: Math.min(a, b), end: Math.max(a, b) };
      return {
        span,
        provenance:
          kind === "span"
            ? { kind, span }
            : { kind, transform: { id: "nfc", version: 1 }, source: span },
      };
    });
};
const proposal = lines.chain((ls) => fieldOver(ls).map((f) => ({ ls, ...f })));

/** The input offsets a set of ruler ranges covers, mapped back through the `\n` separators. */
function covered(ls: readonly string[], ranges: readonly LineRange[]): number[] {
  const nfc = rulerLines(ls);
  const lineStart = (i: number) => nfc.slice(0, i).reduce((n, l) => n + l.length + 1, 0);
  return ranges.flatMap((r) =>
    Array.from({ length: r.end - r.start }, (_, k) => lineStart(r.line) + r.start + k),
  );
}

type Highlight = (ls: readonly string[], p: ProvenanceLike) => LineRange[];

const d1 = (highlight: Highlight) =>
  fc.property(proposal, ({ ls, span, provenance }) => {
    const text = rulerLines(ls).join("\n");
    const ranges = highlight(ls, provenance);
    // Exactly the source offsets: every input position in [start, end) except a line separator.
    const expected = Array.from({ length: span.end - span.start }, (_, k) => span.start + k).filter(
      (i) => text[i] !== "\n",
    );
    expect(covered(ls, ranges)).toEqual(expected);
    // One non-empty range per line touched, in line order, inside that line.
    const nfc = rulerLines(ls);
    for (const [i, r] of ranges.entries()) {
      expect(r.start).toBeLessThan(r.end);
      expect(r.end).toBeLessThanOrEqual(nfc[r.line]?.length ?? -1);
      if (i > 0) expect(r.line).toBeGreaterThan(ranges[i - 1]?.line ?? Number.POSITIVE_INFINITY);
    }
    // The highlighted text is the span text core verified, separators aside.
    expect(ranges.map((r) => nfc[r.line]?.slice(r.start, r.end)).join("")).toBe(
      spanText(ls, span).replaceAll("\n", ""),
    );
  });

/**
 * Planted bug (design.md D1): offsets counted on the lines without their `\n` separators, so every
 * range after the first line slides by one per line.
 */
const noSeparators: Highlight = (ls, p) => {
  const span = (p.kind === "span" ? p.span : p.source) as Span;
  const out: LineRange[] = [];
  let offset = 0;
  for (const [i, text] of rulerLines(ls).entries()) {
    const from = Math.max(span.start, offset);
    const to = Math.min(span.end, offset + text.length);
    if (from < to) out.push({ line: i, start: from - offset, end: to - offset });
    offset += text.length;
  }
  return out;
};

describe("highlight (M2-19)", () => {
  it(`D1: for any span or transform field the highlighted range is exactly the field's source offsets (${NUM_RUNS} runs)`, () => {
    fc.assert(d1(highlightOf), { numRuns: NUM_RUNS });
  });

  it("D1 catches the planted bug: offsets counted without the line separators", () => {
    const out = fc.check(d1(noSeparators), { numRuns: NUM_RUNS, seed: 1919 });
    expect(out.failed, "D1: the planted bug was not caught").toBe(true);
    console.log(
      `D1: planted bug caught after ${out.numRuns} runs; seed=${out.seed}; counterexample=${JSON.stringify(out.counterexample)}`,
    );
  });

  it("examples: one line, across a break, out of range, kinds without a span", () => {
    const ls = ["ACME GMBH", "MUSTERSTRASSE 1"];
    expect(highlightRanges(ls, { start: 10, end: 23 })).toEqual([{ line: 1, start: 0, end: 13 }]);
    expect(highlightRanges(ls, { start: 5, end: 13 })).toEqual([
      { line: 0, start: 5, end: 9 },
      { line: 1, start: 0, end: 3 },
    ]);
    expect(highlightRanges(ls, { start: 20, end: 99 })).toEqual([]);
    expect(highlightOf(ls, { kind: "human", actorId: "x" })).toEqual([]);
    expect(
      highlightOf(ls, { kind: "inferred", ruleId: "r", from: { span: { start: 0, end: 4 } } }),
    ).toEqual([{ line: 0, start: 0, end: 4 }]);
  });
});
