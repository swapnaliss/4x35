/**
 * Domain arbitraries for the accuracy-eval properties (M3-07 tasks 15.5 and 15.6): record lines with
 * whitespace runs of 3 or more, tabs, NBSP, NFC and NFD forms, CJK, Devanagari, Arabic, Cyrillic and
 * Latin with diacritics, at lengths around the 16, 35 and 70 character limits. Synthetic test data.
 */
import fc from "fast-check";
import type { EvalRecord } from "../score.js";

const FRAGMENTS = [
  "   ",
  "\t",
  " ",
  "Zéphronagasse",
  "Zéphronagasse",
  "東京都千代田区",
  "मुंबई",
  "دبي",
  "Москва",
  "Zürich",
  "Łódź",
  "Rua das Palmeiras, 397",
  "CEP 07500-000",
  "Chicago, IL 60601",
  "A-1010 Wien",
  "PO Box 18851",
  "UK",
] as const;

/** Exactly `length` characters (code units), built from the fragments. */
const lineArb = fc
  .tuple(
    fc.constantFrom(15, 16, 17, 34, 35, 36, 69, 70, 71),
    fc.array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 8 }),
  )
  .map(([length, parts]) => {
    let s = parts.join(" ");
    while (s.length < length) s += ` ${parts[s.length % parts.length]}`;
    return s.slice(0, length);
  });

const COUNTRIES = ["AE", "AT", "BR", "CN", "DE", "GB", "IN", "JP", "RU", "US"] as const;
const ELEMENTS = ["StrtNm", "BldgNb", "PstCd", "TwnNm", "CtrySubDvsn", "Ctry"] as const;

/** One record: 1 to 4 lines, a country, and a reference that is substrings of its lines. */
export const recordArb = (id: string): fc.Arbitrary<EvalRecord> =>
  fc
    .tuple(
      fc.constantFrom(...COUNTRIES),
      fc.array(lineArb, { minLength: 1, maxLength: 4 }),
      fc.subarray([...ELEMENTS]),
      fc.nat(),
    )
    .map(([country, lines, elements, seed]) => {
      const expected: Record<string, string> = {};
      elements.forEach((e, i) => {
        const line = lines[(seed + i) % lines.length] as string;
        expected[e] = e === "Ctry" ? country : line.trim().slice(0, 8);
      });
      return {
        id,
        country,
        name: "Test Party",
        lines,
        labelledBy: "claude-draft",
        expected: { structured: expected, hybrid: expected },
      };
    });

/** 1 to `max` records with distinct ids. */
export const recordsArb = (prefix: string, max: number): fc.Arbitrary<EvalRecord[]> =>
  fc
    .integer({ min: 1, max })
    .chain((n) =>
      fc.tuple(
        ...Array.from({ length: n }, (_, i) =>
          recordArb(`${prefix}-${String(i).padStart(3, "0")}`),
        ),
      ),
    );
