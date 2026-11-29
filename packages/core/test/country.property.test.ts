/**
 * P-country-span-only (M1-07, `.kiro/specs/ingest/design.md`): every proposed `Ctry` traces to a
 * span of the NFC input through `span` or `case.upper@1`, and a record with no country span has no
 * `Ctry` proposal. Run against the real `proposeCountry` and against a planted bug.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CORE_MINIMAL,
  COUNTRIES,
  detectCountry,
  findCountrySpans,
  getTransform,
  nfc,
  type Proposal,
  proposeCountry,
  recordInput,
} from "../src/index.js";
import { addressLine, NUM_RUNS } from "./arbitraries.js";

const RECORD_ID = "00000000-0000-4000-8000-000000000007";

const country = fc.constantFrom(...COUNTRIES);
/** A country written the way supplier lists write it: code in any case, alpha-3, or name. */
const countryText = country.chain((c) =>
  fc.constantFrom(
    c.alpha2,
    c.alpha2.toLowerCase(),
    `${c.alpha2[0]}${c.alpha2[1]?.toLowerCase()}`,
    c.alpha3,
    c.name,
    c.name.toLowerCase(),
  ),
);
/** A line that may carry a country: alone, after a comma, after a space, or not at all. */
const lineWithCountry = fc.oneof(
  { weight: 3, arbitrary: addressLine },
  { weight: 2, arbitrary: countryText },
  { weight: 2, arbitrary: fc.tuple(addressLine, countryText).map(([a, c]) => `${a}, ${c}`) },
  { weight: 2, arbitrary: fc.tuple(addressLine, countryText).map(([a, c]) => `${a} ${c}`) },
  {
    weight: 1,
    arbitrary: fc.tuple(countryText, fc.constantFrom(" ", "\t", "  ")).map(([c, w]) => w + c + w),
  },
);
const lines = fc.array(lineWithCountry, { minLength: 0, maxLength: 5 });

/** The property, over any `propose` with proposeCountry's shape. */
function spanOnly(propose: (lines: readonly string[]) => Proposal) {
  return fc.property(lines, (originalLines) => {
    const proposal = propose(originalLines);
    const text = nfc(recordInput(originalLines));
    const ctry = proposal.fields.filter((f) => f.element === "Ctry");
    expect(ctry.length).toBeLessThanOrEqual(1);
    for (const f of ctry) {
      const p = f.provenance;
      if (p.kind === "span") {
        expect(text.slice(p.span.start, p.span.end)).toBe(f.value);
      } else if (p.kind === "transform") {
        expect(p.transform).toEqual({ id: "case.upper", version: 1 });
        const t = getTransform(p.transform.id, p.transform.version);
        expect(t?.apply(text.slice(p.source.start, p.source.end))).toBe(f.value);
      } else {
        throw new Error(`Ctry provenance ${p.kind} is neither span nor case.upper`);
      }
      // The value is a code of the bundled list, and its span is one the detector found.
      expect(COUNTRIES.some((c) => c.alpha2 === f.value)).toBe(true);
      const src = p.kind === "span" ? p.span : p.source;
      expect(
        findCountrySpans(originalLines).some((s) => s.start === src.start && s.end === src.end),
      ).toBe(true);
    }
    // No country span: no Ctry.
    if (findCountrySpans(originalLines).length === 0) expect(ctry).toEqual([]);
  });
}

const real = (originalLines: readonly string[]) =>
  proposeCountry({ id: RECORD_ID, originalLines }, CORE_MINIMAL).proposal;

describe("P-country-span-only (M1-07)", () => {
  it(`P-country-span-only: every Ctry is a span or case.upper of the NFC input (${NUM_RUNS} runs)`, () => {
    fc.assert(spanOnly(real), { numRuns: NUM_RUNS });
  });

  it(`P-country-span-only: a record without a country span gets no Ctry (${NUM_RUNS} runs)`, () => {
    fc.assert(
      fc.property(fc.array(addressLine, { maxLength: 5 }), (originalLines) => {
        fc.pre(findCountrySpans(originalLines).length === 0);
        expect(real(originalLines).fields.filter((f) => f.element === "Ctry")).toEqual([]);
        expect(detectCountry(originalLines).outcome).toBe("none");
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("P-country-span-only: the planted bug (a default country when none is found) is caught", () => {
    // Planted bug: when no span names a country, fall back to "DE" with a made-up span.
    // buildProposal would reject an invented span, so the bug fakes provenance the checker cannot
    // see: it returns the proposal of a record whose first line is "DE".
    const planted = (originalLines: readonly string[]) =>
      detectCountry(originalLines).candidate
        ? real(originalLines)
        : proposeCountry({ id: RECORD_ID, originalLines: ["DE", ...originalLines] }, CORE_MINIMAL)
            .proposal;
    const result = fc.check(spanOnly(planted), { numRuns: NUM_RUNS, seed: 7071 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `P-country-span-only: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
    );
  });
});
