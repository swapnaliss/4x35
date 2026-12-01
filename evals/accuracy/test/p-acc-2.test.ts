/**
 * P-ACC-2 (M3-07 AC 2, Feature: accuracy-eval): `invented` is the number of proposed values with no
 * valid provenance, and the eval exits non-zero when it is above 0.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  deterministicPipeline,
  type EvalRecord,
  inventedFields,
  loadHandLabelled,
  loadSynthetic,
  main,
  type Pipeline,
  type ProposedField,
} from "../score.js";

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
});
