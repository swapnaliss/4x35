/** `splice` and `splicedRanges` (M2-03, ADR 0010): examples; the properties are P-XML-1..3. */
import { describe, expect, it } from "vitest";
import { SpliceError, splice, splicedRanges } from "./splice.js";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("splice", () => {
  const original = enc("0123456789");

  it("replaces each range with its XML (UTF-8), edits given in any order", () => {
    const edits = [
      { byteStart: 6, byteEnd: 8, xml: "ü" },
      { byteStart: 1, byteEnd: 3, xml: "ABCD" },
    ];
    expect(dec(splice(original, edits))).toBe("0ABCD345ü89");
    expect(splicedRanges(original, edits)).toEqual([
      { byteStart: 8, byteEnd: 10 }, // "ü" is 2 bytes, after a +2 delta
      { byteStart: 1, byteEnd: 5 },
    ]);
  });

  it("adjacent edits, empty replacement, empty range (insertion) and no edits", () => {
    expect(
      dec(
        splice(original, [
          { byteStart: 2, byteEnd: 4, xml: "x" },
          { byteStart: 4, byteEnd: 6, xml: "" },
        ]),
      ),
    ).toBe("01x6789");
    expect(dec(splice(original, [{ byteStart: 5, byteEnd: 5, xml: "+" }]))).toBe("01234+56789");
    expect(dec(splice(original, [{ byteStart: 0, byteEnd: 10, xml: "all" }]))).toBe("all");
    expect(splice(original, [])).toEqual(original);
  });

  it("refuses overlapping and out-of-range edits, naming the edit", () => {
    const overlap = () =>
      splice(original, [
        { byteStart: 2, byteEnd: 5, xml: "" },
        { byteStart: 4, byteEnd: 6, xml: "" },
      ]);
    expect(overlap).toThrow(SpliceError);
    expect(overlap).toThrow("range.overlap (edit 1)");
    for (const [s, e] of [
      [-1, 2],
      [3, 2],
      [0, 11],
      [1.5, 2],
    ] as const) {
      expect(() => splice(original, [{ byteStart: s, byteEnd: e, xml: "" }])).toThrow(
        "range.invalid (edit 0)",
      );
      expect(() => splicedRanges(original, [{ byteStart: s, byteEnd: e, xml: "" }])).toThrow(
        SpliceError,
      );
    }
  });

  it("never mutates the original", () => {
    const copy = original.slice();
    splice(original, [{ byteStart: 0, byteEnd: 3, xml: "zzz" }]);
    expect(original).toEqual(copy);
  });
});
