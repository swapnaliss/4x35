/**
 * E3 (`.kiro/specs/evals/` Property 3): the report is identical for identical inputs. Property: any
 * order of the same 500 scored records gives byte-identical run blocks (records sorted by id,
 * countries by code). The planted bug (countries in first-seen order) must be caught. The whole-CLI
 * half (two runs give the same report.json apart from the measured duration) is in `run.test.ts`.
 */
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { type EvalRecord, loadSynthetic } from "../accuracy/score.js";
import { runRecords } from "../harness.js";
import { metrics, type RecordScore, type RunBlock, runBlock, scoreRecord } from "../score.js";

const RUNS = 500;
let scores: RecordScore[] = [];

beforeAll(async () => {
  const records: EvalRecord[] = loadSynthetic();
  const runs = await runRecords(records, null);
  scores = records.map((r, i) => scoreRecord(r, runs[i] as (typeof runs)[number]));
});

/** The planted bug: countries keyed in the order they are first seen, not sorted. */
function plantedRunBlock(mode: RunBlock["mode"], s: readonly RecordScore[]): RunBlock {
  const block = runBlock(mode, s);
  const seen = [...new Set(s.map((x) => x.country))];
  return {
    ...block,
    countries: Object.fromEntries(seen.map((c) => [c, metrics(s.filter((x) => x.country === c))])),
  };
}

const property = (build: typeof runBlock) =>
  fc.property(fc.shuffledSubarray(scores, { minLength: scores.length }), (perm) => {
    return (
      JSON.stringify(build("deterministic", perm)) ===
      JSON.stringify(build("deterministic", scores))
    );
  });

describe("E3 the report is identical for identical inputs", () => {
  it("E3 the report is identical for identical inputs (any order of the same scored records)", () => {
    expect(scores).toHaveLength(500);
    fc.assert(property(runBlock), { numRuns: RUNS });
  });

  it("planted bug (countries in first-seen order) is caught", () => {
    const out = fc.check(property(plantedRunBlock), { numRuns: RUNS, seed: 2504 });
    expect(out.failed).toBe(true);
    console.log(
      `E3 planted bug: seed 2504, failed after ${out.numRuns} runs (a permutation of the 500 records)`,
    );
  });
});
