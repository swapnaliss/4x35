// S1–S4 (M2-24 AC 1): each property runs at 200 seeds, each run generating a 50-row set.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type DemoSet, type GoldRow, generate } from "../src/generate.js";
import { writeDemoSet } from "../src/writers.js";
import { s2Violations, s3Violations, s4Violations } from "./support.js";

const RUNS = 200;
const ROWS = 50;
/** seedArb (design.md): the boundary seeds and any 32-bit seed. */
const seed = fc.oneof(
  fc.constantFrom(0, 1, 4035, 0xffffffff),
  fc.integer({ min: 0, max: 0xffffffff }),
);

// Explicit timeouts: the root `npx vitest run packages/synth` does not load this package's config.
describe("synthetic demo set properties (50-row sets, 200 runs each)", { timeout: 300_000 }, () => {
  it("P1 S1: the same seed gives byte-identical files, also after an unrelated generation", () => {
    fc.assert(
      fc.property(seed, seed, (s, other) => {
        const a = writeDemoSet(generate(s, ROWS));
        generate(other, 10);
        const b = writeDemoSet(generate(s, ROWS));
        expect([...b.keys()]).toEqual([...a.keys()]);
        for (const [name, bytes] of a)
          expect(Buffer.compare(Buffer.from(bytes), Buffer.from(b.get(name) ?? []))).toBe(0);
      }),
      { numRuns: RUNS },
    );
  });

  it("P2 S2: every gold value occurs in the rendered lines (after the row's renderOps)", () => {
    fc.assert(
      fc.property(seed, (s) => {
        const set = generate(s, ROWS);
        expect(set.rows.flatMap(s2Violations)).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("P3 S3: at most 4 lines of at most 35 characters, in the master rows and every payment", () => {
    fc.assert(
      fc.property(seed, (s) => {
        const set = generate(s, ROWS);
        expect([
          ...set.rows.flatMap((r) => s3Violations(r.id, r.lines)),
          ...set.payments.flatMap((p) => s3Violations(p.endToEndId, p.lines)),
        ]).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("P4 S4: every IBAN passes mod-97 and every name comes from the synthetic lists", () => {
    fc.assert(
      fc.property(seed, (s) => {
        expect(s4Violations(generate(s, ROWS))).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });
});

// Planted bugs (design.md table): each property must fail on a deliberately wrong implementation.
// The fixed fast-check seeds make the recorded counterexamples reproducible.
let counter = 0;
/** P1 plant: a module-level counter leaks into the pain.001 bytes, so a second call differs. */
function writeWithCounter(set: DemoSet): Map<string, Uint8Array> {
  const files = writeDemoSet(set);
  counter++;
  const name = "payroll.pain.001.001.09.xml";
  const xml = new TextDecoder().decode(files.get(name));
  files.set(name, new TextEncoder().encode(xml.replace("SYNTH-", `SYNTH-${counter}-`)));
  return files;
}
/** P2 plant: the po-box op drops the street from the lines but keeps StrtNm in the gold. */
const poBoxKeepsStreet = (r: GoldRow): GoldRow =>
  r.renderOps.some((o) => o.op === "po-box")
    ? { ...r, elements: { ...r.elements, StrtNm: "Larch Street", BldgNb: "12" } }
    : r;
/** P3 plant: name-in-lines adds the name line without the 4-line check. */
const nameLineUnchecked = (r: GoldRow): string[] => [r.name, ...r.lines];
/** P4 plant: IBAN check digits computed as 97 - mod97 instead of 98 - mod97. */
const ibanOffByOne = (a: string): string =>
  /^[A-Z]{2}\d{2}/.test(a)
    ? `${a.slice(0, 2)}${String(Number(a.slice(2, 4)) - 1).padStart(2, "0")}${a.slice(4)}`
    : a;

describe("planted bugs", { timeout: 300_000 }, () => {
  const failsOn = (p: fc.IRawProperty<[number]>, fcSeed: number) => {
    const r = fc.check(p, { numRuns: RUNS, seed: fcSeed });
    expect(r.failed).toBe(true);
    return r;
  };
  it("P1 catches planted bug: a module-level counter in the pain.001 writer", () => {
    failsOn(
      fc.property(seed, (s) => {
        const a = writeWithCounter(generate(s, ROWS));
        const b = writeWithCounter(generate(s, ROWS));
        for (const [name, bytes] of a)
          if (Buffer.compare(Buffer.from(bytes), Buffer.from(b.get(name) ?? [])) !== 0)
            return false;
        return true;
      }),
      2401,
    );
  });
  it("P2 catches planted bug: po-box keeps StrtNm and BldgNb in the gold", () => {
    failsOn(
      fc.property(
        seed,
        (s) => generate(s, ROWS).rows.map(poBoxKeepsStreet).flatMap(s2Violations).length === 0,
      ),
      2402,
    );
  });
  it("P3 catches planted bug: name-in-lines without the 4-line check", () => {
    failsOn(
      fc.property(
        seed,
        (s) =>
          generate(s, ROWS).rows.flatMap((r) => s3Violations(r.id, nameLineUnchecked(r))).length ===
          0,
      ),
      2403,
    );
  });
  it("P4 catches planted bug: IBAN check digits 97 - mod97", () => {
    failsOn(
      fc.property(seed, (s) => {
        const set = generate(s, ROWS);
        return (
          s4Violations({
            ...set,
            rows: set.rows.map((r) => ({ ...r, account: ibanOffByOne(r.account) })),
          }).length === 0
        );
      }),
      2404,
    );
  });
});
