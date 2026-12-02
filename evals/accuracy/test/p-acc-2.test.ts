/**
 * P-ACC-2 (M3-07 AC 2, Feature: accuracy-eval): `invented` is the number of proposed values with no
 * valid provenance, and the eval exits non-zero when it is above 0.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { recordInput } from "../../../packages/core/src/index.js";
import {
  deterministicPipeline,
  type EvalRecord,
  inventedFields,
  loadHandLabelled,
  loadSynthetic,
  main,
  type Pipeline,
  type ProposedField,
  scoreSets,
} from "../score.js";
import { recordsArb } from "./arbitraries.js";

const HAND = loadHandLabelled().slice(0, 5);
const SYNTH = loadSynthetic().slice(0, 5);
const quiet = () => {};
const out = () => mkdtempSync(join(tmpdir(), "acc-p2-"));

/** The real pipeline plus one extra field on the first record. */
const withExtra =
  (extra: ProposedField): Pipeline =>
  async (r) => {
    const p = await deterministicPipeline(r);
    return r.id === HAND[0]?.id ? { ...p, fields: [...p.fields, extra] } : p;
  };

describe("P-ACC-2 invented values fail the eval", () => {
  it("the real deterministic pipeline invents nothing on either set", async () => {
    for (const r of [...loadHandLabelled(), ...loadSynthetic()]) {
      const p = await deterministicPipeline(r);
      expect(inventedFields(r.lines, p.fields), r.id).toEqual([]);
    }
  }, 60_000);

  it("one value with no provenance makes the job exit non-zero", async () => {
    const pipeline = withExtra({
      element: "TwnNm",
      index: 0,
      value: "Quorvane",
      provenance: undefined,
    });
    expect(
      await main({ outDir: out(), pipeline, handLabelled: HAND, synthetic: SYNTH, log: quiet }),
    ).toBe(1);
  }, 30_000);

  it("a span that does not hold its value counts as invented", async () => {
    const lines = HAND[0]?.lines ?? [];
    const pipeline = withExtra({
      element: "TwnNm",
      index: 0,
      value: "Nowhere-on-the-input",
      provenance: { kind: "span", span: { start: 0, end: Math.min(3, lines.join("\n").length) } },
    });
    expect(
      await main({ outDir: out(), pipeline, handLabelled: HAND, synthetic: SYNTH, log: quiet }),
    ).toBe(1);
  }, 30_000);

  it("a value backed by a valid span is not invented and the job exits 0", async () => {
    const r = HAND[0] as EvalRecord;
    const first = r.lines[0] ?? "";
    const pipeline = withExtra({
      element: "AdrLine",
      index: 0,
      value: first,
      provenance: { kind: "span", span: { start: 0, end: first.length } },
    });
    expect(
      await main({ outDir: out(), pipeline, handLabelled: HAND, synthetic: SYNTH, log: quiet }),
    ).toBe(0);
  }, 30_000);

  // The property over the real pipeline output: add one value with no provenance, or with a span
  // whose text is not the value, to any record of either set; `inventedFields` finds exactly that
  // one value and nothing the pipeline proposed.
  const RECORDS = [...loadHandLabelled(), ...loadSynthetic()];
  const injected = fc
    .tuple(
      fc.integer({ min: 0, max: RECORDS.length - 1 }),
      fc.string({ minLength: 1, maxLength: 20 }),
      fc.option(fc.tuple(fc.nat(200), fc.integer({ min: 1, max: 20 })), { nil: undefined }),
    )
    .map(([i, value, span]) => {
      const r = RECORDS[i] as EvalRecord;
      const len = recordInput([...r.lines]).length;
      const s = span ? Math.min(span[0], len - 1) : 0;
      const field: ProposedField = {
        element: "TwnNm",
        index: 9,
        value,
        provenance: span
          ? { kind: "span", span: { start: s, end: Math.min(len, s + span[1]) } }
          : undefined,
      };
      return { r, field };
    });
  const notItsSpan = ({ r, field }: { r: EvalRecord; field: ProposedField }) =>
    field.provenance?.kind !== "span" ||
    recordInput([...r.lines]).slice(field.provenance.span.start, field.provenance.span.end) !==
      field.value;

  it("P-ACC-2 property: exactly the injected value is counted as invented", async () => {
    const real = new Map<string, readonly ProposedField[]>();
    for (const r of RECORDS) real.set(r.id, (await deterministicPipeline(r)).fields);
    fc.assert(
      fc.property(injected, (c) => {
        fc.pre(notItsSpan(c));
        const fields = [...(real.get(c.r.id) ?? []), c.field];
        expect(inventedFields(c.r.lines, fields)).toEqual([c.field]);
      }),
      { numRuns: 200 },
    );
  }, 60_000);

  it("planted bug: a count that checks only for missing provenance fails the property", () => {
    // Recorded counterexample shape: a span provenance whose text is not the value.
    const naive = (fields: readonly ProposedField[]) => fields.filter((f) => !f.provenance);
    const run = fc.check(
      fc.property(injected, (c) => {
        fc.pre(notItsSpan(c));
        return naive([c.field]).length === 1;
      }),
      { numRuns: 200, seed: 4035 },
    );
    expect(run.failed).toBe(true);
  });

  it("P-ACC-2 property on domain inputs: the invented count equals the values injected, in total and per country", async () => {
    const at = { commit: "0".repeat(40), commitDate: "2026-12-01" };
    await fc.assert(
      fc.asyncProperty(
        recordsArb("h", 6).chain((recs) =>
          fc.tuple(
            fc.constant(recs),
            fc.array(fc.nat(4), { minLength: recs.length, maxLength: recs.length }),
          ),
        ),
        async ([records, extra]) => {
          const inject = new Map(records.map((r, i) => [r.id, extra[i] ?? 0]));
          const pipeline: Pipeline = async (r) => {
            const p = await deterministicPipeline(r);
            const added: ProposedField[] = Array.from(
              { length: inject.get(r.id) ?? 0 },
              (_, j) => ({
                element: "TwnLctnNm",
                index: j,
                value: `Injected ${j}`,
                provenance: undefined,
              }),
            );
            return { ...p, fields: [...p.fields, ...added] };
          };
          const report = await scoreSets({ handLabelled: records, synthetic: [], at, pipeline });
          const total = [...inject.values()].reduce((a, b) => a + b, 0);
          expect(report.handLabelled.invented).toBe(total);
          for (const form of report.handLabelled.deterministic.forms) {
            expect(form.total.invented).toBe(total);
            for (const row of form.countries) {
              const want = records
                .filter((r) => r.country === row.country)
                .reduce((a, r) => a + (inject.get(r.id) ?? 0), 0);
              expect(row.invented, row.country).toBe(want);
            }
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);
});
