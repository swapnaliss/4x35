/**
 * P-ACC-1 (M3-07 AC 1, Feature: accuracy-eval): scoring is deterministic. The same sets, code and pack
 * versions give identical report bytes, whatever order the records arrive in.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  deterministicPipeline,
  type EvalRecord,
  gitAt,
  loadHandLabelled,
  loadSynthetic,
  main,
  type Pipeline,
  reportJson,
  reportMarkdown,
  scoreSets,
} from "../score.js";
import { recordsArb } from "./arbitraries.js";

const AT = { commit: "0".repeat(40), commitDate: "2026-12-01" };
const HAND = loadHandLabelled();
const SYNTH = loadSynthetic();
const quiet = () => {};

const bytes = async (
  hand: readonly EvalRecord[],
  synth: readonly EvalRecord[],
  pipeline: Pipeline = deterministicPipeline,
) => {
  const r = await scoreSets({ handLabelled: hand, synthetic: synth, at: AT, pipeline });
  return reportJson(r) + reportMarkdown(r);
};

describe("P-ACC-1 scoring is deterministic", () => {
  it("two CLI runs write byte-identical accuracy.json and accuracy.md", async () => {
    const a = mkdtempSync(join(tmpdir(), "acc-a-"));
    const b = mkdtempSync(join(tmpdir(), "acc-b-"));
    expect(await main({ outDir: a, log: quiet })).toBe(0);
    expect(await main({ outDir: b, log: quiet })).toBe(0);
    for (const f of ["accuracy.json", "accuracy.md"]) {
      expect(readFileSync(join(b, f))).toEqual(readFileSync(join(a, f)));
    }
  }, 60_000);

  it("P-ACC-1 the report bytes do not depend on record order", async () => {
    const hand = HAND.slice(0, 20);
    const synth = SYNTH.slice(0, 20);
    const expected = await bytes(hand, synth);
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(hand, { minLength: hand.length }),
        fc.shuffledSubarray(synth, { minLength: synth.length }),
        async (h, s) => {
          expect(await bytes(h, s)).toBe(expected);
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);

  it("planted bug: a pipeline whose output changes between runs is caught", async () => {
    // A stateful pipeline: the second run drops every value the first run kept. The byte oracle
    // used above must see the difference.
    let calls = 0;
    const drifting: Pipeline = async (r) => {
      calls += 1;
      const p = await deterministicPipeline(r);
      return calls > 10 ? { ...p, fields: [] } : p;
    };
    const hand = HAND.slice(0, 10);
    const first = await bytes(hand, [], drifting);
    const second = await bytes(hand, [], drifting);
    expect(second).not.toBe(first);
  }, 60_000);

  it("accuracy.md does not depend on the commit stamp, so a squash merge keeps the README in sync", async () => {
    const hand = HAND.slice(0, 10);
    const a = await scoreSets({ handLabelled: hand, synthetic: [], at: AT });
    const b = await scoreSets({
      handLabelled: hand,
      synthetic: [],
      at: { commit: `${"f".repeat(40)}-dirty`, commitDate: "2027-01-01" },
    });
    expect(reportJson(b)).not.toBe(reportJson(a));
    expect(reportMarkdown(b)).toBe(reportMarkdown(a));
  }, 60_000);

  it("gitAt stamps the last commit that changed an input, with its date", () => {
    const at = gitAt(process.cwd());
    expect(at.commit).toMatch(/^[0-9a-f]{40}(-dirty)?$/);
    expect(at.commitDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  const reorder = <T>(a: readonly T[], k: number): T[] => {
    const r = k % a.length;
    return [...a.slice(r), ...a.slice(0, r)].reverse();
  };

  it("P-ACC-1 property on domain inputs: the report bytes do not depend on record order", async () => {
    await fc.assert(
      fc.asyncProperty(recordsArb("h", 6), recordsArb("s", 6), fc.nat(), async (h, s, k) => {
        expect(await bytes(reorder(h, k), reorder(s, k))).toBe(await bytes(h, s));
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
