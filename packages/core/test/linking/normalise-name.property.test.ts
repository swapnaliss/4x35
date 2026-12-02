/**
 * M2-20 AC 1, property L3 of `.kiro/specs/payment-file-link/design.md`, 1,000 runs each:
 * `normaliseName` is idempotent and insensitive to case, NFC/NFD and whitespace runs. Names are
 * generated from Latin (with diacritics), Greek, Cyrillic, CJK, Devanagari and Arabic words,
 * punctuation, legal-form tokens and any Unicode text. Each property also catches a planted bug.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LEGAL_FORMS, normaliseName } from "../../src/index.js";

const RUNS = 1000;

const WORDS = [
  "Velmora",
  "Ærøskøbing",
  "Müller",
  "Straße",
  "ΣΟΦΟΚΛΗΣ",
  "Ελληνική",
  "Иванов",
  "株式会社東京",
  "देवनागरी",
  "شركة",
  "Café",
  "Ñandú",
  "İstanbul",
  "Trading",
];
const word = fc.oneof(
  fc.constantFrom(...WORDS),
  fc.constantFrom(...LEGAL_FORMS, "GmbH", "Ltd.", "K.K.", "Pvt", "S.A.R.L."),
  fc.string({ unit: "grapheme", minLength: 1, maxLength: 8 }),
  fc.string({ unit: "binary", minLength: 1, maxLength: 6 }),
);
const space = fc.constantFrom(" ", "  ", "\t", " ", " \n ", "　");
const punct = fc.constantFrom("", ".", ",", "-", "&", "(", ")", "'", "/");
const name = fc
  .array(fc.tuple(word, punct, space), { minLength: 1, maxLength: 6 })
  .map((parts) => parts.map(([w, p, s]) => `${w}${p}${s}`).join(""));

describe("L3 normaliseName", () => {
  it(`L3a: idempotent (${RUNS} runs)`, () => {
    fc.assert(
      fc.property(name, (n) => {
        const once = normaliseName(n);
        expect(normaliseName(once)).toBe(once);
      }),
      { numRuns: RUNS },
    );
  });

  it(`L3b: insensitive to case, NFC/NFD and whitespace runs (${RUNS} runs)`, () => {
    fc.assert(
      fc.property(name, space, (n, s) => {
        const base = normaliseName(n);
        expect(normaliseName(n.toUpperCase())).toBe(base);
        expect(normaliseName(n.toLowerCase())).toBe(base);
        expect(normaliseName(n.normalize("NFD"))).toBe(base);
        expect(normaliseName(n.normalize("NFC"))).toBe(base);
        expect(normaliseName(`${s}${n.replace(/ /g, `${s} `)}${s}`)).toBe(base);
      }),
      { numRuns: RUNS },
    );
  });

  it("L3: examples (legal forms, punctuation, the demo's doubled space)", () => {
    expect(normaliseName("Tessaline Trading Pvt Ltd")).toBe("tessaline trading");
    expect(normaliseName("TESSALINE  trading pvt. ltd.")).toBe("tessaline trading");
    expect(normaliseName("Müller GmbH")).toBe(normaliseName("MÜLLER gmbh"));
    expect(normaliseName("Straße AG")).toBe("strasse");
    expect(normaliseName("Ltd")).toBe("ltd");
    expect(normaliseName("   ")).toBeNull();
    expect(normaliseName(null)).toBeNull();
  });

  it("L3 catches a planted bug: lower-casing without NFC", () => {
    const buggy = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    const r = fc.check(
      fc.property(name, (n) => buggy(n.normalize("NFD")) === buggy(n.normalize("NFC"))),
      { numRuns: RUNS, seed: 20261202 },
    );
    expect(r.failed).toBe(true);
  });
});
