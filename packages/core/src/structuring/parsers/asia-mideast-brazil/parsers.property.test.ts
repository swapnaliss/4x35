/**
 * Feature: parsers-asia-mideast-brazil. P-PAR-1..P-PAR-6 (M2-12 AC 2) for each of the seven
 * parsers, as fast-check properties named `P-PAR-<n> <CC>`: 1,000 runs for P-PAR-1 and P-PAR-2,
 * 300 for the others. Records mix each country's own vocabulary (postcode shapes, place names from
 * the chromium-i18n snapshot, keywords, MT101 option F codes, a labelled country line) with
 * multi-script noise words (Latin with diacritics in NFC and NFD, CJK, Devanagari, Arabic,
 * Cyrillic), whitespace runs (space, tab, NBSP) and over-length pieces. Each property is also run
 * once against a planted bug and must fail on it (seeds in design.md, "As-built notes").
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { word } from "../../../../test/arbitraries.js";
import type { Element } from "../../../elements.js";
import { buildProposal, type Candidate } from "../../../proposal.js";
import type { ParserInput } from "../types.js";
import { type GroupParser, type ParseResult, parserInput } from "./common.js";
import { ASIA_MIDEAST_BRAZIL_PARSERS } from "./index.js";

const RUNS_STRICT = 1000;
const RUNS = 300;
const PACK = { id: "cbpr-plus-generic", version: "1.0.0" };

type CC = "JP" | "IN" | "CN" | "SG" | "HK" | "AE" | "BR";

/** Each country's vocabulary: tokens its rules react to, written as records would carry them. */
const VOCAB: Record<CC, readonly string[]> = {
  JP: [
    "4-3-2",
    "1-1",
    "Hakusan",
    "Bunkyo-ku",
    "CHIYODA-KU",
    "Nishi ku",
    "Yokohama-shi",
    "Kawasaki City",
    "TOKYO",
    "Osaka",
    "Kanagawa",
    "Hyōgo-ken",
    "Tokyo-to",
    "Aichi Prefecture",
    "112-0001",
    "1000013",
    "〒530-0001",
    "東京都",
    "大阪府",
    "文京区",
    "大阪市",
    "北区",
    "白山",
    "四丁目",
    "5F",
    "Sample Bldg",
    "Room 501",
    "JAPAN",
  ],
  IN: [
    "Flat 4B",
    "House No 21",
    "Shanti Apartments",
    "12",
    "MG Road",
    "Anna Salai",
    "Near City Mall",
    "Opp. Temple",
    "MUMBAI",
    "New Delhi",
    "Delhi",
    "400001",
    "Mumbai-400069",
    "560 001",
    "MAHARASHTRA",
    "Tamil Nadu",
    "West Bengal",
    "PO Box 1234",
    "2nd Floor",
    "INDIA",
  ],
  CN: [
    "88",
    "No. 1",
    "Example Road",
    "Sample Lu",
    "Pudong New District",
    "Haidian Qu",
    "Chaoyang",
    "District",
    "Shanghai",
    "Beijing",
    "Guangzhou",
    "Guangdong Province",
    "Zhejiang",
    "Jiangsu Sheng",
    "200120",
    "上海市",
    "广东省",
    "广州市",
    "浦东新区",
    "Room 1203",
    "P.R. CHINA",
  ],
  SG: [
    "SINGAPORE",
    "068912",
    "S(461456)",
    "Blk 123",
    "Block 88A",
    "Ang Mo Kio Avenue 3",
    "#05-12",
    "UNIT #03-07",
    "Level 12",
    "Sample Tower",
    "10",
    "Raffles Place",
    "Sample Road",
    "12345",
  ],
  HK: [
    "Flat A",
    "Room 1203",
    "12/F",
    "G/F",
    "Sample Tower",
    "88",
    "Sample Road",
    "Queen's Road Central",
    "Wan Chai",
    "Central",
    "Tsim Sha Tsui",
    "Kowloon",
    "Hong Kong Island",
    "New Territories",
    "N.T.",
    "999077",
    "852000",
    "HONG KONG",
  ],
  AE: [
    "PO BOX 12345",
    "P.O. Box 54321",
    "POB 88",
    "Office 1203",
    "12th Floor",
    "Sample Tower",
    "Sheikh Sample Road",
    "DUBAI",
    "Abu Dhabi",
    "Emirate of Ajman",
    "Ras Al Khaimah",
    "Al Barsha",
    "00000",
    "UAE",
  ],
  BR: [
    "Rua Augusta",
    "Av. Paulista",
    "Alameda Sample",
    "1000",
    "s/n",
    "- Bela Vista",
    "Bairro Centro",
    "São Paulo - SP",
    "RIO DE JANEIRO RJ",
    "Curitiba/PR",
    "SP",
    "01310-100",
    "01305100",
    "CEP 20040-030",
    "40.000-000",
    "Apto 12",
    "5º andar",
    "BRASIL",
  ],
};

/** Elements each parser may emit (design.md per-country tables). */
const ALLOWED: Record<CC, readonly Element[]> = {
  JP: ["PstCd", "DstrctNm", "TwnNm", "CtrySubDvsn", "TwnLctnNm", "BldgNm", "Flr", "Room"],
  IN: ["PstCd", "TwnNm", "CtrySubDvsn", "StrtNm", "BldgNb", "BldgNm", "Room", "Flr", "PstBx"],
  CN: [
    "PstCd",
    "DstrctNm",
    "CtrySubDvsn",
    "TwnNm",
    "StrtNm",
    "BldgNb",
    "BldgNm",
    "Room",
    "Flr",
    "PstBx",
  ],
  SG: ["PstCd", "TwnNm", "BldgNb", "StrtNm", "Flr", "Room", "BldgNm"],
  HK: ["CtrySubDvsn", "TwnNm", "Room", "Flr", "BldgNm", "StrtNm", "BldgNb"],
  AE: ["PstBx", "CtrySubDvsn", "Room", "Flr", "BldgNm", "StrtNm", "BldgNb"],
  BR: ["PstCd", "TwnNm", "CtrySubDvsn", "StrtNm", "BldgNb", "DstrctNm", "Room", "Flr", "BldgNm"],
};

/** A postcode token per country with a zip pattern. */
const POSTCODE: Partial<Record<CC, fc.Arbitrary<string>>> = {
  JP: fc
    .tuple(fc.integer({ min: 100, max: 999 }), fc.integer({ min: 0, max: 9999 }), fc.boolean())
    .map(([a, b, dash]) => `${a}${dash ? "-" : ""}${String(b).padStart(4, "0")}`),
  IN: fc.integer({ min: 100000, max: 999999 }).map(String),
  CN: fc.integer({ min: 100000, max: 999999 }).map(String),
  SG: fc.integer({ min: 0, max: 999999 }).map((n) => String(n).padStart(6, "0")),
  BR: fc
    .tuple(fc.integer({ min: 0, max: 99999 }), fc.integer({ min: 0, max: 999 }), fc.boolean())
    .map(
      ([a, b, dash]) =>
        `${String(a).padStart(5, "0")}${dash ? "-" : ""}${String(b).padStart(3, "0")}`,
    ),
};

const separator = fc.constantFrom(" ", " ", ", ", ",", "-", " - ", "  ", "\t", " ", " / ");
const nf = (s: string) => fc.constantFrom(s.normalize("NFC"), s.normalize("NFD"));

const token = (cc: CC) =>
  fc.oneof(
    { weight: 5, arbitrary: fc.constantFrom(...VOCAB[cc]) },
    { weight: 1, arbitrary: POSTCODE[cc] ?? fc.constantFrom(...VOCAB[cc]) },
    { weight: 3, arbitrary: word },
  );

const line = (cc: CC) =>
  fc
    .array(fc.tuple(token(cc), separator), { minLength: 1, maxLength: 6 })
    .map((parts) => parts.map(([t, s], i) => (i === parts.length - 1 ? t : t + s)).join(""))
    .chain(nf);

interface Rec {
  lines: string[];
  mtOptionF: boolean;
  countryLine: number | null;
}

const record = (cc: CC): fc.Arbitrary<Rec> =>
  fc
    .tuple(fc.array(line(cc), { minLength: 1, maxLength: 5 }), fc.boolean(), fc.nat())
    .chain(([lines, mt, n]) =>
      fc.constantFrom<Rec>(
        { lines, mtOptionF: false, countryLine: null },
        { lines, mtOptionF: false, countryLine: n % lines.length },
        {
          lines: lines.map((l, i) =>
            i === 0 ? `1/${l}` : i === lines.length - 1 ? `3/${cc}/${l}` : `2/${l}`,
          ),
          mtOptionF: mt,
          countryLine: null,
        },
      ),
    );

const inputOf = (cc: CC, r: Rec): ParserInput =>
  parserInput(cc, r.lines, { mtOptionF: r.mtOptionF, countryLine: r.countryLine });

const parserFor = (cc: CC): GroupParser => {
  const p = ASIA_MIDEAST_BRAZIL_PARSERS.find((x) => x.countries.includes(cc));
  if (!p) throw new Error(cc);
  return p;
};

const sourceOf = (c: Candidate): { start: number; end: number } | null =>
  c.provenance.kind === "span"
    ? c.provenance.span
    : c.provenance.kind === "transform"
      ? c.provenance.source
      : null;

const elementOf = (c: Candidate): Element =>
  typeof c.element === "string" ? c.element : c.element.element;

// --- Property predicates (shared by the real parsers and the planted bugs) -----------------------

function neverInvents(input: ParserInput, r: ParseResult, lines: readonly string[]): boolean {
  const proposal = buildProposal({ id: "p", originalLines: lines }, PACK, r.candidates);
  return (
    proposal.rejected.length === 0 &&
    proposal.fields.length === r.candidates.length &&
    r.candidates.every((c) => c.provenance.kind === "span" || c.provenance.kind === "transform") &&
    input.text.length >= 0
  );
}

const LETTER = /[\p{L}\p{M}]/u;
const DIGIT = /\p{N}/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** Two neighbours of the same class in a space-delimited script: a cut inside a word. */
const sameWord = (a: string, b: string) =>
  a !== "" &&
  b !== "" &&
  !CJK.test(a) &&
  !CJK.test(b) &&
  ((LETTER.test(a) && LETTER.test(b)) || (DIGIT.test(a) && DIGIT.test(b)));

function neverTruncates(input: ParserInput, r: ParseResult): boolean {
  for (const c of r.candidates) {
    const s = sourceOf(c);
    if (!s) return false;
    const slice = input.text.slice(s.start, s.end);
    if (c.provenance.kind === "span" && c.value !== slice) return false;
    if (
      c.provenance.kind === "transform" &&
      c.value.replace(/\D/gu, "") !== slice.replace(/\D/gu, "")
    ) {
      return false;
    }
    const before = input.text.charAt(s.start - 1);
    const after = input.text.charAt(s.end);
    if (sameWord(before, slice.charAt(0)) || sameWord(slice.charAt(slice.length - 1), after))
      return false;
  }
  return true;
}

function disjoint(r: ParseResult): boolean {
  const ranges = r.candidates.map(sourceOf);
  for (let i = 0; i < ranges.length; i++) {
    for (let j = i + 1; j < ranges.length; j++) {
      const a = ranges[i];
      const b = ranges[j];
      if (!a || !b || (a.start < b.end && b.start < a.end)) return false;
    }
  }
  return true;
}

const settledOnly = (cc: CC, r: ParseResult) =>
  r.candidates.every((c) => ALLOWED[cc].includes(elementOf(c))) &&
  ((cc !== "HK" && cc !== "AE") || r.candidates.every((c) => elementOf(c) !== "PstCd"));

// Over-length pieces: a rule that emits the piece must emit it whole.
const longWord = fc
  .array(fc.constantFrom(..."abcdefghijklmnoprstuvwyz"), { minLength: 10, maxLength: 24 })
  .map((a) => `S${a.join("")}`);
const longName = fc.array(longWord, { minLength: 2, maxLength: 3 }).map((a) => a.join(" "));
const LONG: Record<
  CC,
  (name: string, one: string) => { lines: string[]; element: Element; value: string }
> = {
  JP: (_n, one) => ({
    lines: [`1-2 ${one}-shi`, "Kanagawa 220-0012"],
    element: "TwnNm",
    value: `${one}-shi`,
  }),
  IN: (n) => ({ lines: ["12 MG Road", `${n} 400001`], element: "TwnNm", value: n }),
  CN: (n) => ({
    lines: ["88 Example Road", `${n} District`],
    element: "DstrctNm",
    value: `${n} District`,
  }),
  SG: (n) => ({
    lines: [`Blk 12 ${n} Avenue 3`, "SINGAPORE 560123"],
    element: "StrtNm",
    value: `${n} Avenue 3`,
  }),
  HK: (n) => ({ lines: [`88 ${n} Road`, "Wan Chai"], element: "StrtNm", value: `${n} Road` }),
  AE: (n) => ({ lines: [`${n} Tower`, "PO BOX 1 DUBAI"], element: "BldgNm", value: `${n} Tower` }),
  BR: (n) => ({ lines: [`Rua ${n}, 12`, "Recife - PE"], element: "StrtNm", value: `Rua ${n}` }),
};

/** Words outside every rule's vocabulary: consonant-only Latin (no keyword can form), Cyrillic,
 * Devanagari and Arabic, four letters or more, no digits. */
const vocabFreeWord = fc.oneof(
  fc
    .array(fc.constantFrom(..."bcdfghjkmnpqrtvwxzBCDFGHJKMNPQRTVWXZ"), {
      minLength: 4,
      maxLength: 10,
    })
    .map((a) => a.join("")),
  fc
    .array(fc.constantFrom(..."МоскваулицаТверская"), { minLength: 4, maxLength: 10 })
    .map((a) => a.join("")),
  fc.array(fc.constantFrom(..."मुंबईनगरमार्ग"), { minLength: 4, maxLength: 8 }).map((a) => a.join("")),
  fc
    .array(fc.constantFrom(..."شارعالملكفهد"), { minLength: 4, maxLength: 8 })
    .map((a) => a.join("")),
);
const vocabFreeLines = fc.array(
  fc
    .array(fc.tuple(vocabFreeWord, fc.constantFrom(" ", ", ", "  ")), {
      minLength: 1,
      maxLength: 5,
    })
    .map((p) =>
      p
        .map(([w, s]) => w + s)
        .join("")
        .trim(),
    ),
  { minLength: 1, maxLength: 4 },
);

const noDigits = (cc: CC) => VOCAB[cc].filter((t) => !/\d/u.test(t));

for (const cc of ["JP", "IN", "CN", "SG", "HK", "AE", "BR"] as const) {
  const parser = parserFor(cc);
  describe(`parser.${cc.toLowerCase()} properties`, () => {
    it(`P-PAR-1 ${cc}: never invent (every candidate replays through buildProposal; span or transform only)`, () => {
      fc.assert(
        fc.property(record(cc), (r) => {
          const input = inputOf(cc, r);
          return neverInvents(input, parser.analyse(input), r.lines);
        }),
        { numRuns: RUNS_STRICT },
      );
    });

    it(`P-PAR-2 ${cc}: never truncate (whole slices, no cut inside a word, over-length pieces whole)`, () => {
      fc.assert(
        fc.property(record(cc), (r) => {
          const input = inputOf(cc, r);
          return neverTruncates(input, parser.analyse(input));
        }),
        { numRuns: RUNS_STRICT },
      );
      fc.assert(
        fc.property(longName, longWord, (n, one) => {
          const t = LONG[cc](n, one);
          const input = parserInput(cc, t.lines);
          const r = parser.analyse(input);
          const c = r.candidates.find((x) => elementOf(x) === t.element);
          return c?.value === t.value && neverTruncates(input, r);
        }),
        { numRuns: RUNS_STRICT },
      );
    });

    it(`P-PAR-3 ${cc}: determinism (same and cloned input give identical output)`, () => {
      fc.assert(
        fc.property(record(cc), (r) => {
          const input = inputOf(cc, r);
          const a = parser.analyse(input);
          const b = parser.analyse(input);
          const c = parser.analyse(structuredClone(input));
          expect(b).toEqual(a);
          expect(c).toEqual(a);
        }),
        { numRuns: RUNS },
      );
    });

    it(`P-PAR-4 ${cc}: robustness (any 4 x 35 string in any script returns within 50 ms)`, () => {
      // Warm every rule path once (V8 compiles each regex on first use, ~30 ms for the first call).
      parser.analyse(parserInput(cc, [VOCAB[cc].join(", "), VOCAB[cc].join(" ")]));
      parser.analyse(
        parserInput(
          cc,
          VOCAB[cc].map((t, i) => `${(i % 3) + 1}/${t}`),
          { mtOptionF: true },
        ),
      );
      const anyLine = fc.oneof(
        fc.string({ unit: "binary", maxLength: 35 }),
        fc.string({ unit: "grapheme", maxLength: 35 }),
        line(cc).map((l) => l.slice(0, 35)),
      );
      fc.assert(
        fc.property(fc.array(anyLine, { maxLength: 4 }), fc.boolean(), (lines, mt) => {
          const input = parserInput(cc, lines, { mtOptionF: mt });
          const timed = () => {
            const t0 = performance.now();
            parser.analyse(input);
            return performance.now() - t0;
          };
          // A slow rule is slow every time; one re-measure excludes a GC pause on a loaded machine.
          return timed() < 50 || timed() < 50;
        }),
        { numRuns: RUNS },
      );
    });

    it(`P-PAR-5 ${cc}: no input character is assigned to two elements`, () => {
      fc.assert(
        fc.property(record(cc), (r) => disjoint(parser.analyse(inputOf(cc, r)))),
        { numRuns: RUNS },
      );
    });

    it(`P-PAR-6 ${cc}: emit nothing unsettled`, () => {
      // (a) only the country's elements; HK and AE never PstCd.
      fc.assert(
        fc.property(record(cc), (r) => settledOnly(cc, parser.analyse(inputOf(cc, r)))),
        { numRuns: RUNS },
      );
      // (b) a record of words outside every rule's vocabulary yields no candidate.
      fc.assert(
        fc.property(
          vocabFreeLines,
          (lines) => parser.analyse(parserInput(cc, lines)).candidates.length === 0,
        ),
        { numRuns: RUNS },
      );
      // (c) removing the postcode token removes PstCd.
      const pc = POSTCODE[cc];
      if (pc) {
        let seen = 0;
        fc.assert(
          fc.property(
            fc.array(fc.constantFrom(...noDigits(cc)), { minLength: 1, maxLength: 4 }),
            pc,
            fc.nat(),
            (words, code, at) => {
              const i = at % (words.length + 1);
              const withCode = [...words.slice(0, i), code, ...words.slice(i)];
              const has = parser.analyse(parserInput(cc, [withCode.join(", ")])).candidates;
              if (has.some((c) => elementOf(c) === "PstCd")) seen++;
              const without = parser.analyse(parserInput(cc, [words.join(", ")])).candidates;
              return without.every((c) => elementOf(c) !== "PstCd");
            },
          ),
          { numRuns: RUNS },
        );
        expect(seen).toBeGreaterThan(RUNS / 2);
      }
      // (d) JP: a kanji-only record never yields a Latin value.
      if (cc === "JP") {
        const kanji = VOCAB.JP.filter((t) =>
          /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}〒\d-]+$/u.test(t),
        );
        fc.assert(
          fc.property(fc.array(fc.constantFrom(...kanji), { minLength: 1, maxLength: 6 }), (ts) =>
            parser
              .analyse(parserInput(cc, [ts.join("")]))
              .candidates.every((c) => !/\p{Script=Latin}/u.test(c.value)),
          ),
          { numRuns: RUNS },
        );
      }
    });
  });
}

// --- Planted bugs: each property must fail on a deliberately broken parser ----------------------

const wrap = (
  base: GroupParser,
  f: (r: ParseResult, input: ParserInput) => ParseResult,
): GroupParser => ({
  ...base,
  analyse: (input) => f(base.analyse(input), input),
  parse: (input) => f(base.analyse(input), input).candidates,
});

describe("planted bugs (each property catches its bug)", () => {
  const check = <T>(arb: fc.Arbitrary<T>, pred: (t: T) => boolean, seed: number) =>
    fc.check(fc.property(arb, pred), { numRuns: RUNS_STRICT, seed });

  it("P-PAR-1 catches a value with an invented trailing character", () => {
    const bad = wrap(parserFor("IN"), (r) => ({
      ...r,
      candidates: r.candidates.map((c) => ({ ...c, value: `${c.value}X` })),
    }));
    const out = check(
      record("IN"),
      (r) => {
        const input = inputOf("IN", r);
        return neverInvents(input, bad.analyse(input), r.lines);
      },
      1201,
    );
    expect(out.failed).toBe(true);
    console.log(`planted P-PAR-1: failed after ${out.numRuns} runs, seed 1201`);
  });

  it("P-PAR-2 catches a span shortened by one character", () => {
    const bad = wrap(parserFor("BR"), (r, input) => ({
      ...r,
      candidates: r.candidates.map((c) => {
        if (c.provenance.kind !== "span" || c.value.length < 2) return c;
        const { start, end } = c.provenance.span;
        return {
          ...c,
          value: input.text.slice(start, end - 1),
          provenance: { kind: "span", span: { start, end: end - 1 } },
        };
      }),
    }));
    const out = check(
      record("BR"),
      (r) => {
        const input = inputOf("BR", r);
        return neverTruncates(input, bad.analyse(input));
      },
      1202,
    );
    expect(out.failed).toBe(true);
    console.log(`planted P-PAR-2: failed after ${out.numRuns} runs, seed 1202`);
  });

  it("P-PAR-3 catches a random candidate order", () => {
    let flip = 0;
    const bad = wrap(parserFor("CN"), (r) => ({
      ...r,
      candidates: flip++ % 2 === 0 ? [...r.candidates] : [...r.candidates].reverse(),
    }));
    const out = check(
      record("CN"),
      (r) => {
        const input = inputOf("CN", r);
        return (
          JSON.stringify(bad.analyse(input)) === JSON.stringify(bad.analyse(structuredClone(input)))
        );
      },
      1203,
    );
    expect(out.failed).toBe(true);
    console.log(`planted P-PAR-3: failed after ${out.numRuns} runs, seed 1203`);
  });

  it("P-PAR-4 catches a parser that throws on a character outside the BMP", () => {
    const bad = wrap(parserFor("SG"), (r, input) => {
      if (/[\u{10000}-\u{10FFFF}]/u.test(input.text)) throw new Error("astral");
      return r;
    });
    const out = check(
      fc.array(fc.string({ unit: "binary", maxLength: 35 }), { maxLength: 4 }),
      (lines) => {
        try {
          bad.analyse(parserInput("SG", lines));
          return true;
        } catch {
          return false;
        }
      },
      1204,
    );
    expect(out.failed).toBe(true);
    console.log(`planted P-PAR-4: failed after ${out.numRuns} runs, seed 1204`);
  });

  it("P-PAR-5 catches a range assigned to a second element", () => {
    const bad = wrap(parserFor("HK"), (r) => {
      const first = r.candidates[0];
      if (!first || elementOf(first) === "TwnLctnNm") return r;
      return { ...r, candidates: [...r.candidates, { ...first, element: "TwnLctnNm" }] };
    });
    const out = check(record("HK"), (r) => disjoint(bad.analyse(inputOf("HK", r))), 1205);
    expect(out.failed).toBe(true);
    console.log(`planted P-PAR-5: failed after ${out.numRuns} runs, seed 1205`);
  });

  it("P-PAR-6 catches an AE parser that proposes a number as PstCd", () => {
    const bad = wrap(parserFor("AE"), (r, input) => {
      const m = /\d{5}/u.exec(input.text);
      if (!m) return r;
      const span = { start: m.index, end: m.index + 5 };
      return {
        ...r,
        candidates: [
          ...r.candidates,
          { element: "PstCd", value: m[0], provenance: { kind: "span", span } },
        ],
      };
    });
    const out = check(record("AE"), (r) => settledOnly("AE", bad.analyse(inputOf("AE", r))), 1206);
    expect(out.failed).toBe(true);
    console.log(`planted P-PAR-6: failed after ${out.numRuns} runs, seed 1206`);
  });
});
