/**
 * Feature: structuring-core. P-STR-4 (ISO 9 is reversible) and P-STR-6 (Latin-ASCII folding is the
 * identity on ASCII), 500 runs each (M2-10 AC 2), each with one planted bug it must catch.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeIso9, encodeIso9, ISO9_LETTERS } from "./iso9-cyrillic.js";
import { latinAscii } from "./latin-ascii.js";

const SIGNS = new Set(["Ъ", "ъ", "Ь", "ь"]);
const lowerLetters = ISO9_LETTERS.filter((c) => c === c.toLowerCase());
const plainLower = lowerLetters.filter((c) => !SIGNS.has(c));
const signLower = ["ъ", "ь"];

/**
 * A Cyrillic word as ISO 9 can round-trip it (the module comment states why): the signs ъ ь never
 * first and never doubled, and a word ending in a sign has at least three letters. Written in lower,
 * Title or UPPER case.
 */
const cyrillicWord = fc
  .tuple(
    fc.constantFrom(...plainLower),
    fc.array(
      fc.oneof(
        { weight: 5, arbitrary: fc.constantFrom(...plainLower) },
        { weight: 1, arbitrary: fc.constantFrom(...signLower) },
      ),
      { maxLength: 10 },
    ),
    fc.constantFrom("lower", "title", "upper"),
  )
  .map(([first, rest, casing]) => {
    const letters = [first];
    for (const c of rest) {
      const prev = letters[letters.length - 1] ?? "";
      if (SIGNS.has(c) && SIGNS.has(prev)) continue;
      letters.push(c);
    }
    const last = letters[letters.length - 1] ?? "";
    if (SIGNS.has(last) && letters.length < 3) letters.pop();
    const word = letters.join("");
    if (casing === "upper") return word.toUpperCase();
    if (casing === "title") return (word[0] ?? "").toUpperCase() + word.slice(1);
    return word;
  });

const separator = fc.constantFrom(" ", ", ", "-", " 12 ", ". ", "/");

/** Cyrillic text: words joined by spaces, digits and punctuation. */
const cyrillicText = fc
  .array(fc.tuple(cyrillicWord, separator), { minLength: 1, maxLength: 6 })
  .map((parts) =>
    parts
      .map(([w, s]) => w + s)
      .join("")
      .trimEnd(),
  );

describe("P-STR-4 ISO 9 is reversible", () => {
  it("P-STR-4: decode(encode(s)) = s for Cyrillic strings (500 runs)", () => {
    fc.assert(
      fc.property(cyrillicText, (s) => {
        expect(decodeIso9(encodeIso9(s))).toBe(s);
      }),
      { numRuns: 500 },
    );
  });

  it("P-STR-4 catches planted bug: sign case restored by position only (always lower case)", () => {
    const planted = (t: string) => decodeIso9(t).replace(/Ъ/g, "ъ").replace(/Ь/g, "ь");
    const out = fc.check(
      fc.property(cyrillicText, (s) => planted(encodeIso9(s)) === s),
      { numRuns: 500, seed: 2040 },
    );
    expect(out.failed).toBe(true);
    console.log(`P-STR-4: planted bug caught after ${out.numRuns} runs; seed=2040`);
  });
});

/** Any ASCII string, control characters included. */
const ascii = fc
  .array(fc.integer({ min: 0, max: 0x7f }), { maxLength: 80 })
  .map((cps) => String.fromCharCode(...cps));

describe("P-STR-6 Latin-ASCII folding is the identity on ASCII", () => {
  it("P-STR-6: latinAscii(s) = s for every ASCII string (500 runs)", () => {
    fc.assert(
      fc.property(ascii, (s) => {
        expect(latinAscii(s)).toBe(s);
      }),
      { numRuns: 500 },
    );
  });

  it("P-STR-6 catches planted bug: the ASCII apostrophe folded to a typographic quote", () => {
    const planted = (s: string) => latinAscii(s).replace(/'/g, "’");
    const out = fc.check(
      fc.property(ascii, (s) => planted(s) === s),
      { numRuns: 500, seed: 2060 },
    );
    expect(out.failed).toBe(true);
    console.log(`P-STR-6: planted bug caught after ${out.numRuns} runs; seed=2060`);
  });
});
