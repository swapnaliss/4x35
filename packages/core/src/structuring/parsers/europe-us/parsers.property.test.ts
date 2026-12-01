/**
 * Feature: parsers-europe-us. P-PAR-1..P-PAR-6 (M2-13 AC 2) for each of the seven parsers.
 *
 * Generators are per country: a well-formed record (street, number, postcode, town and the
 * country's extras, with street and town lengths around the 35 and 70 limits) and a messy variant of
 * it (name, account, C/O and country lines, MT101 option F codes, case changes, whitespace runs with
 * tabs and NBSP, NFD, free lines in Latin with diacritics, Cyrillic, CJK, Devanagari and Arabic).
 * P-PAR-4 also runs on arbitrary Unicode 4 x 35 inputs. Every property is also run against one
 * planted bug per parser and must fail on it (seeds and runs in design.md).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addressLine } from "../../../../test/arbitraries.js";
import type { Element } from "../../../elements.js";
import type { Candidate } from "../../../proposal.js";
import { proposeField } from "../../../provenance.js";
import type { Parser, ParserInput } from "../types.js";
import { parserInputFor } from "./common.js";
import { EUROPE_US_PARSERS } from "./index.js";

const RUNS_STRICT = 1000; // P-PAR-1, P-PAR-2
const RUNS = 300; // P-PAR-3..6
const BUDGET_MS = 50;

// ---------- generators ----------

/** Letters without K, F, V (no county or country name can be spelt by accident) plus diacritics. */
const LETTERS = [..."BCDGHLMNPRSTWZAEIOUÄÖÜÉÈÇÑ"];

/** Exactly `length` characters: words of 4..8 letters separated by one space; last word >= 4. */
function fill(length: number, seed: readonly number[]): string {
  const letter = (i: number) => LETTERS[(seed[i % seed.length] ?? 0) % LETTERS.length] as string;
  const words: number[] = [];
  let left = length;
  let k = 0;
  while (left > 0) {
    if (left <= 8) {
      words.push(left);
      left = 0;
    } else {
      const w = 4 + ((seed[k++ % seed.length] ?? 0) % 5);
      const rest = left - w - 1;
      if (rest >= 4) {
        words.push(w);
        left = rest;
      } else {
        words.push(left - 5);
        words.push(4);
        left = 0;
      }
    }
  }
  let i = 0;
  return words.map((w) => Array.from({ length: w }, () => letter(i++)).join("")).join(" ");
}

const lengthAround = fc.constantFrom(4, 8, 12, 20, 34, 35, 36, 69, 70, 71);
const seedArb = fc.array(fc.nat(1000), { minLength: 3, maxLength: 12 });
const nameArb = (min: number) =>
  fc.tuple(fc.constantFrom(min, 10, 16, 24), seedArb).map(([l, s]) => fill(l, s));
const caseArb = fc.constantFrom<"upper" | "title">("upper", "title");
const applyCase = (s: string, c: "upper" | "title") =>
  c === "upper"
    ? s.toUpperCase()
    : s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, a, b) => a + b.toUpperCase());

const digits = (n: number) =>
  fc.array(fc.integer({ min: 0, max: 9 }), { minLength: n, maxLength: n }).map((a) => a.join(""));

interface Generated {
  readonly lines: string[];
  /** Values the parser must emit whole (NFC), by element. */
  readonly expect: Partial<Record<Element, string>>;
  /** Index of the line holding the postcode (the anchor). */
  readonly anchorLine: number;
  /** The postcode text as written on the anchor line. */
  readonly postcode: string;
}

interface Parts {
  street: string;
  town: string;
  c: "upper" | "title";
  name: string;
}

const partsArb = fc
  .record({
    streetLen: lengthAround,
    townLen: fc.constantFrom(4, 8, 12, 20, 33),
    s1: seedArb,
    s2: seedArb,
    c: caseArb,
    name: nameArb(8),
  })
  .map(
    ({ streetLen, townLen, s1, s2, c, name }): Parts => ({
      street: applyCase(fill(streetLen, s1), c),
      town: applyCase(fill(townLen, s2), c),
      c,
      name: `${name.toUpperCase()} GMBH`,
    }),
  );

const withName = (name: string | null, lines: string[], anchor: number) =>
  name === null ? { lines, anchor } : { lines: [name, ...lines], anchor: anchor + 1 };

const nameOpt = (p: Parts) => fc.option(fc.constant(p.name), { nil: null });

const GEN: Record<string, fc.Arbitrary<Generated>> = {
  DE: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("5", "52a", "52A", "3-5", "12 b", "210", "1/3"),
        pc: digits(5),
        prefix: fc.boolean(),
        name: nameOpt(p),
      })
      .map(({ no, pc, prefix, name }) => {
        const written = prefix ? `D-${pc}` : pc;
        const r = withName(name, [`${p.street} ${no}`, `${written} ${p.town}`], 1);
        return {
          lines: r.lines,
          anchorLine: r.anchor,
          postcode: written,
          expect: { StrtNm: p.street, BldgNb: no, TwnNm: p.town, PstCd: pc },
        };
      }),
  ),
  GB: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("1", "10", "27b", "4-6"),
        pc: fc.constantFrom(
          "EC1Y 8SY",
          "M2 5BQ",
          "CR0 2YR",
          "DN16 9AA",
          "W1A 4ZZ",
          "GIR 0AA",
          "OX14 4PG",
        ),
        sameLine: fc.boolean(),
        name: nameOpt(p),
      })
      .map(({ no, pc, sameLine, name }) => {
        const town = p.town.toUpperCase();
        const body = sameLine
          ? [`${no} ${p.street}`, `${town} ${pc}`]
          : [`${no} ${p.street}`, town, pc];
        const r = withName(name, body, body.length - 1);
        return {
          lines: r.lines,
          anchorLine: r.anchor,
          postcode: pc,
          expect: { StrtNm: p.street, BldgNb: no, TwnNm: town, PstCd: pc },
        };
      }),
  ),
  US: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("1", "77", "1200", "48"),
        st: fc.constantFrom("CA", "NY", "TX", "IL", "WA", "ME"),
        zip: fc.constantFrom("94102", "10118", "62704-1234", "04101"),
        unit: fc.option(fc.constantFrom("APT 4B", "STE 400", "#12"), { nil: null }),
        name: nameOpt(p),
      })
      .map(({ no, st, zip, unit, name }) => {
        const street = unit ? `${no} ${p.street} ${unit}` : `${no} ${p.street}`;
        const r = withName(name, [street, `${p.town}, ${st} ${zip}`], 1);
        return {
          lines: r.lines,
          anchorLine: r.anchor,
          postcode: zip,
          expect: { StrtNm: p.street, BldgNb: no, TwnNm: p.town, PstCd: zip, CtrySubDvsn: st },
        };
      }),
  ),
  FR: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("12", "12 bis", "3 ter", "8"),
        pc: digits(5),
        cedex: fc.boolean(),
        name: nameOpt(p),
      })
      .map(({ no, pc, cedex, name }) => {
        const town = cedex ? `${p.town} CEDEX` : p.town;
        const r = withName(name, [`${no} ${p.street}`, `${pc} ${town}`], 1);
        return {
          lines: r.lines,
          anchorLine: r.anchor,
          postcode: pc,
          expect: { StrtNm: p.street, BldgNb: no, TwnNm: town, PstCd: pc },
        };
      }),
  ),
  NL: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("12-A", "591 hs", "7A", "12-II", "431"),
        d: fc.integer({ min: 1000, max: 9999 }),
        letters: fc.constantFrom("AB", "CJ", "GV", "XB", "ZZ", "DM"),
        name: nameOpt(p),
      })
      .map(({ no, d, letters, name }) => {
        const pc = `${d} ${letters}`;
        const r = withName(name, [`${p.street} ${no}`, `${pc} ${p.town}`], 1);
        return {
          lines: r.lines,
          anchorLine: r.anchor,
          postcode: pc,
          expect: { StrtNm: p.street, BldgNb: no, TwnNm: p.town, PstCd: pc },
        };
      }),
  ),
  ES: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("5", "12", "101"),
        fd: fc.option(fc.constantFrom(["3º", "B"], ["2º", "Izda"], ["4º", "2ª"]), { nil: null }),
        pc: digits(5),
        prov: fc.boolean(),
        name: nameOpt(p),
      })
      .map(({ no, fd, pc, prov, name }) => {
        const street = fd ? `${p.street}, ${no}, ${fd[0]} ${fd[1]}` : `${p.street}, ${no}`;
        const town = prov ? `${p.town} (${p.town})` : p.town;
        const r = withName(name, [street, `${pc} ${town}`], 1);
        const expect: Partial<Record<Element, string>> = {
          StrtNm: p.street,
          BldgNb: no,
          TwnNm: p.town,
          PstCd: pc,
        };
        if (prov) expect.CtrySubDvsn = p.town;
        if (fd) {
          expect.Flr = fd[0];
          expect.Room = fd[1];
        }
        return { lines: r.lines, anchorLine: r.anchor, postcode: pc, expect };
      }),
  ),
  IT: partsArb.chain((p) =>
    fc
      .record({
        no: fc.constantFrom("12", "3/A", "12A", "120"),
        pc: digits(5),
        prov: fc.option(fc.constantFrom("RM", "MI", "SI", "(BO)"), { nil: null }),
        name: nameOpt(p),
      })
      .map(({ no, pc, prov, name }) => {
        const town = prov ? `${p.town} ${prov}` : p.town;
        const r = withName(name, [`${p.street} ${no}`, `${pc} ${town}`], 1);
        const expect: Partial<Record<Element, string>> = {
          StrtNm: p.street,
          BldgNb: no,
          TwnNm: p.town,
          PstCd: pc,
        };
        if (prov) expect.CtrySubDvsn = prov.replace(/[()]/gu, "");
        return { lines: r.lines, anchorLine: r.anchor, postcode: pc, expect };
      }),
  ),
};

const COUNTRY_LINES: Record<string, string[]> = {
  DE: ["GERMANY", "DE", "Deutschland"],
  GB: ["UNITED KINGDOM", "GB", "UK"],
  US: ["USA", "US", "UNITED STATES"],
  FR: ["FRANCE", "FR"],
  NL: ["NETHERLANDS", "NL"],
  ES: ["SPAIN", "ES"],
  IT: ["ITALY", "IT"],
};

interface Case {
  readonly lines: string[];
  readonly countryLine: number | null;
  readonly mtOptionF: boolean;
}

const WS = fc.constantFrom(" ", "  ", "   ", "\t", " ", " \t ");

/** A messy variant of a generated record: what MT-era files look like. */
function messy(country: string): fc.Arbitrary<Case> {
  const gen = GEN[country] as fc.Arbitrary<Generated>;
  return fc
    .record({
      g: gen,
      account: fc.option(
        digits(12).map((d) => `/${country}${d}`),
        { nil: null },
      ),
      careOf: fc.option(fc.constantFrom("C/O A. TESTPERSON", "c/o Muster"), { nil: null }),
      countryLine: fc.option(fc.constantFrom(...(COUNTRY_LINES[country] ?? [])), { nil: null }),
      labelled: fc.boolean(),
      free: fc.array(addressLine, { maxLength: 2 }),
      freeAt: fc.nat(6),
      ws: WS,
      upper: fc.boolean(),
      nfd: fc.boolean(),
      optionF: fc.boolean(),
    })
    .map((m) => {
      let lines = [...m.g.lines];
      if (m.careOf) lines.splice(Math.max(0, lines.length - 2), 0, m.careOf);
      if (m.account) lines.unshift(m.account);
      lines.splice(Math.min(m.freeAt, lines.length), 0, ...m.free);
      lines = lines.map((l) => l.replace(/ /gu, (s, i: number) => (i % 3 === 0 ? m.ws : s)));
      if (m.upper) lines = lines.map((l) => l.toUpperCase());
      if (m.nfd) lines = lines.map((l) => l.normalize("NFD"));
      let countryLine: number | null = null;
      if (m.countryLine) {
        lines.push(m.countryLine);
        if (m.labelled) countryLine = lines.length - 1;
      }
      if (m.optionF) {
        lines = lines.map((l, i) =>
          i === 0 ? `1/${l}` : i === lines.length - 1 ? `3/${country}/${l}` : `2/${l}`,
        );
      }
      return { lines, countryLine, mtOptionF: m.optionF };
    });
}

/** P-PAR-4: arbitrary Unicode, at most 4 lines of at most 35 code points. */
const anyInput: fc.Arbitrary<Case> = fc
  .record({
    lines: fc.array(fc.string({ unit: "grapheme", maxLength: 35 }), { minLength: 0, maxLength: 4 }),
    countryLine: fc.option(fc.nat(4), { nil: null }),
    mtOptionF: fc.boolean(),
  })
  .map((r) => ({
    ...r,
    lines: r.lines.map((l) => [...l].slice(0, 35).join("")),
  }));

// ---------- helpers ----------

const inputOf = (c: Case, country: string): ParserInput =>
  parserInputFor(c.lines, country, { countryLine: c.countryLine, mtOptionF: c.mtOptionF });

const elementOf = (c: Candidate): Element =>
  typeof c.element === "string" ? c.element : c.element.element;

const sourceOf = (c: Candidate) =>
  c.provenance.kind === "span"
    ? c.provenance.span
    : c.provenance.kind === "transform"
      ? c.provenance.source
      : null;

const BOUNDARY = /[\p{L}\p{N}]/u;

function checkInvent(parser: Parser, c: Case, country: string): void {
  const input = inputOf(c, country);
  for (const cand of parser.parse(input)) {
    expect(["span", "transform"]).toContain(cand.provenance.kind);
    const r = proposeField(input.text, cand.element, cand.value, cand.provenance);
    expect(r.ok, JSON.stringify({ cand, reason: r.ok ? null : r.reason })).toBe(true);
  }
}

function checkBoundaries(parser: Parser, c: Case, country: string): void {
  const input = inputOf(c, country);
  for (const cand of parser.parse(input)) {
    const s = sourceOf(cand);
    expect(s).not.toBeNull();
    if (!s) continue;
    expect(BOUNDARY.test(input.text.charAt(s.start - 1)) && s.start > 0).toBe(false);
    expect(BOUNDARY.test(input.text.charAt(s.end))).toBe(false);
  }
}

function checkWhole(parser: Parser, g: Generated, country: string): void {
  const input = parserInputFor(g.lines, country);
  const got = new Map(parser.parse(input).map((c) => [elementOf(c), c.value]));
  for (const e of ["StrtNm", "TwnNm"] as const) {
    expect(got.get(e), `${e} in ${JSON.stringify(g.lines)}`).toBe(g.expect[e]?.normalize("NFC"));
  }
}

function checkDeterministic(parser: Parser, c: Case, country: string): void {
  const input = inputOf(c, country);
  const a = JSON.stringify(parser.parse(input));
  expect(JSON.stringify(parser.parse(input))).toBe(a);
  expect(JSON.stringify(parser.parse(structuredClone(input) as ParserInput))).toBe(a);
}

function checkRobust(parser: Parser, c: Case, country: string): void {
  const input = inputOf(c, country);
  const t0 = performance.now();
  const out = parser.parse(input);
  const ms = performance.now() - t0;
  expect(Array.isArray(out)).toBe(true);
  expect(ms).toBeLessThan(BUDGET_MS);
}

function checkDisjoint(parser: Parser, c: Case, country: string): void {
  const out = parser.parse(inputOf(c, country));
  const spans = out.map(sourceOf);
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i];
      const b = spans[j];
      if (a && b) expect(a.start < b.end && b.start < a.end).toBe(false);
    }
  }
}

function checkSettledOnce(parser: Parser, c: Case, country: string): void {
  const out = parser.parse(inputOf(c, country));
  const elements = out.map(elementOf);
  expect(new Set(elements).size).toBe(elements.length);
}

/** Two distinct anchors (the anchor line repeated with another postcode) -> no PstCd, no TwnNm. */
function twoAnchors(g: Generated, other: string): string[] {
  const line = g.lines[g.anchorLine] as string;
  const copy = line.replace(g.postcode, other);
  return [...g.lines, copy];
}

const OTHER_POSTCODE: Record<string, string> = {
  DE: "99998",
  GB: "SW1A 0AA",
  US: "LAKEVIEW, OR 97630",
  FR: "99998",
  NL: "9999 ZX",
  ES: "99998",
  IT: "99998",
};

function checkUnsettled(parser: Parser, g: Generated, country: string): void {
  let lines = twoAnchors(g, OTHER_POSTCODE[country] as string);
  if (country === "US") lines = [...g.lines, OTHER_POSTCODE.US as string];
  const els = new Set(parser.parse(parserInputFor(lines, country)).map(elementOf));
  expect(els.has("PstCd")).toBe(false);
  expect(els.has("TwnNm")).toBe(false);
  // Postcode removed: never a PstCd.
  const removed = g.lines.map((l, i) =>
    i === g.anchorLine ? l.replace(g.postcode, "").trim() : l,
  );
  const els2 = new Set(parser.parse(parserInputFor(removed, country)).map(elementOf));
  expect(els2.has("PstCd")).toBe(false);
}

// ---------- planted bugs ----------

const planted = {
  "P-PAR-1": (p: Parser): Parser => ({
    ...p,
    parse: (i) =>
      p.parse(i).map((c) => {
        // The value runs on past its span into the next characters of the input.
        const s = sourceOf(c);
        return s ? { ...c, value: i.text.slice(s.start, s.end + 2) } : c;
      }),
  }),
  "P-PAR-2": (p: Parser): Parser => ({
    ...p,
    parse: (i) =>
      p.parse(i).map((c) =>
        elementOf(c) === "StrtNm" && c.provenance.kind === "span" && c.value.length > 35
          ? {
              ...c,
              value: c.value.slice(0, 35),
              provenance: {
                kind: "span",
                span: { start: c.provenance.span.start, end: c.provenance.span.start + 35 },
              },
            }
          : c,
      ),
  }),
  "P-PAR-3": (p: Parser): Parser => {
    let calls = 0;
    return {
      ...p,
      parse: (i) => (calls++ % 2 === 0 ? [...p.parse(i)] : [...p.parse(i)].reverse()),
    };
  },
  "P-PAR-4": (p: Parser): Parser => ({
    ...p,
    parse: (i) => {
      if (i.lines.length === 4) throw new Error("planted");
      return p.parse(i);
    },
  }),
  "P-PAR-5": (p: Parser): Parser => ({
    ...p,
    parse: (i) => {
      const out = [...p.parse(i)];
      const town = out.find((c) => elementOf(c) === "TwnNm");
      return town ? [...out, { ...town, element: { element: "AdrLine", index: 0 } }] : out;
    },
  }),
  "P-PAR-6": (p: Parser): Parser => ({
    ...p,
    parse: (i) => {
      const out = [...p.parse(i)];
      const first = i.lines.find((l) => l.text.trim().length > 0);
      if (!first) return out;
      const start = first.start + (first.text.length - first.text.trimStart().length);
      const end = first.start + first.text.trimEnd().length;
      return [
        ...out,
        {
          element: "TwnNm",
          value: i.text.slice(start, end),
          provenance: { kind: "span", span: { start, end } },
        },
      ];
    },
  }),
} as const;

/** Runs a property against a planted bug: it must fail. Returns the run it failed on and the seed. */
function mustCatch<T>(arb: fc.Arbitrary<T>, check: (v: T) => void, seed: number) {
  const r = fc.check(
    fc.property(arb, (v) => {
      check(v);
    }),
    { numRuns: 1000, seed },
  );
  expect(r.failed).toBe(true);
  return { runs: r.numRuns, seed };
}

// ---------- properties ----------

describe.each(EUROPE_US_PARSERS.map((p) => [p.countries[0] as string, p] as const))(
  "parser %s",
  (country, parser) => {
    const gen = GEN[country] as fc.Arbitrary<Generated>;
    const mess = messy(country);

    it(`P-PAR-1 never invent (${country}): every candidate is a replayable span or transform`, () => {
      const coverage: Record<string, number> = {};
      fc.assert(
        fc.property(mess, (c) => {
          checkInvent(parser, c, country);
          for (const cand of parser.parse(inputOf(c, country))) {
            const k = `${elementOf(cand)}:${cand.provenance.kind}`;
            coverage[k] = (coverage[k] ?? 0) + 1;
          }
        }),
        { numRuns: RUNS_STRICT },
      );
      // The messy records must exercise the parser, not just pass through it empty.
      expect(coverage["StrtNm:span"] ?? 0).toBeGreaterThan(RUNS_STRICT / 5);
      expect(coverage["TwnNm:span"] ?? 0).toBeGreaterThan(RUNS_STRICT / 5);
      console.info(`coverage P-PAR-1 ${country} ${JSON.stringify(coverage)}`);
    });

    it(`P-PAR-2 never truncate (${country}): token-boundary spans; street and town emitted whole`, () => {
      fc.assert(
        fc.property(
          fc.oneof(
            mess,
            gen.map((g) => ({ g })),
          ),
          (v) => {
            if ("g" in v) checkWhole(parser, v.g, country);
            else checkBoundaries(parser, v, country);
          },
        ),
        { numRuns: RUNS_STRICT },
      );
    });

    it(`P-PAR-3 determinism (${country}): same input, same candidates`, () => {
      fc.assert(
        fc.property(mess, (c) => checkDeterministic(parser, c, country)),
        { numRuns: RUNS },
      );
    });

    it(`P-PAR-4 robustness (${country}): any 4 x 35 input returns within ${BUDGET_MS} ms`, () => {
      fc.assert(
        fc.property(fc.oneof(anyInput, mess), (c) => checkRobust(parser, c, country)),
        { numRuns: RUNS },
      );
    });

    it(`P-PAR-5 no input character in two elements (${country})`, () => {
      fc.assert(
        fc.property(mess, (c) => checkDisjoint(parser, c, country)),
        { numRuns: RUNS },
      );
    });

    it(`P-PAR-6 unsettled elements are not emitted (${country})`, () => {
      fc.assert(
        fc.property(
          fc.oneof(
            mess,
            gen.map((g) => ({ g })),
          ),
          (v) => {
            if ("g" in v) checkUnsettled(parser, v.g, country);
            else checkSettledOnce(parser, v, country);
          },
        ),
        { numRuns: RUNS },
      );
    });

    // Planted bugs (design.md "Planted bugs"): each property must fail on its deliberately wrong
    // parser. The runs-to-failure and seed are printed for the record.
    const caught = (id: string, r: { runs: number; seed: number }) =>
      console.info(`planted ${country} ${id} ${JSON.stringify(r)}`);

    it(`P-PAR-1 catches planted bug: the value runs past its span (${country})`, () => {
      const bug = planted["P-PAR-1"](parser);
      caught(
        "P-PAR-1",
        mustCatch(mess, (c) => checkInvent(bug, c, country), 2101),
      );
    });

    it(`P-PAR-2 catches planted bug: StrtNm span cut to 35 characters (${country})`, () => {
      const bug = planted["P-PAR-2"](parser);
      caught(
        "P-PAR-2",
        mustCatch(gen, (g) => checkWhole(bug, g, country), 2102),
      );
    });

    it(`P-PAR-3 catches planted bug: candidate order flips between calls (${country})`, () => {
      const bug = planted["P-PAR-3"](parser);
      caught(
        "P-PAR-3",
        mustCatch(mess, (c) => checkDeterministic(bug, c, country), 2103),
      );
    });

    it(`P-PAR-4 catches planted bug: throws on a four-line record (${country})`, () => {
      const bug = planted["P-PAR-4"](parser);
      const arb = fc.oneof(anyInput, mess);
      caught(
        "P-PAR-4",
        mustCatch(arb, (c) => checkRobust(bug, c, country), 2104),
      );
    });

    it(`P-PAR-5 catches planted bug: the town span also emitted as AdrLine (${country})`, () => {
      const bug = planted["P-PAR-5"](parser);
      caught(
        "P-PAR-5",
        mustCatch(mess, (c) => checkDisjoint(bug, c, country), 2105),
      );
    });

    it(`P-PAR-6 catches planted bug: a second TwnNm kept beside the first (${country})`, () => {
      const bug = planted["P-PAR-6"](parser);
      caught(
        "P-PAR-6",
        mustCatch(mess, (c) => checkSettledOnce(bug, c, country), 2106),
      );
    });
  },
);
