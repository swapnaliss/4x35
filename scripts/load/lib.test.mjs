// Property tests for the load runner's pure functions (M3-08, `.kiro/specs/performance/` task 11).
// Run: node --test scripts/load/  (landing checks). Each property also runs against its planted
// bug from the design and must find a counterexample there.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { assertDistinctSha, isError, judge, stats } from "./lib.mjs";

const RUNS = { numRuns: 200, seed: 3080 };
const latencies = fc.array(fc.double({ min: 0, max: 600_000, noNaN: true }), {
  minLength: 1,
  maxLength: 300,
});

/** Fails the test unless `prop` holds for `impl` and finds a counterexample for `planted`. */
function holdsAndCatches(prop, impl, planted) {
  fc.assert(prop(impl), RUNS);
  const r = fc.check(prop(planted), RUNS);
  assert.equal(r.failed, true, "the planted bug was not caught");
}

const r1 = (x) => Math.round(x * 10) / 10;

test("P1 (Feature: performance, Property 1): p95 is the nearest-rank order statistic", () => {
  const prop = (fn) =>
    fc.property(latencies, (xs) => {
      const v = [...xs].sort((a, b) => a - b);
      const k = Math.ceil(0.95 * v.length) - 1;
      assert.equal(fn(xs).p95, r1(v[k]));
      assert.equal(fn(xs).max, r1(v[v.length - 1]));
    });
  // Planted bug: rounds the rank index instead of taking the ceiling.
  const planted = (xs) => {
    const v = [...xs].sort((a, b) => a - b);
    return { ...stats(xs), p95: r1(v[Math.max(0, Math.round(0.95 * v.length) - 1)]) };
  };
  holdsAndCatches(prop, stats, planted);
});

test("P2 (Feature: performance, Property 2): stats are permutation-invariant and ordered", () => {
  const prop = (fn) =>
    fc.property(latencies, fc.integer(), (xs, salt) => {
      const shuffled = [...xs].sort((a, b) => ((a * 31 + salt) % 7) - ((b * 31 + salt) % 7));
      const a = fn(xs);
      assert.deepEqual(fn(shuffled), a);
      assert.ok(a.p50 <= a.p95 && a.p95 <= a.max);
      assert.equal(a.n, xs.length);
    });
  // Planted bug: p95 from the unsorted array.
  const planted = (xs) => ({ ...stats(xs), p95: r1(xs[Math.ceil(0.95 * xs.length) - 1]) });
  holdsAndCatches(prop, stats, planted);
});

test("P3 (Feature: performance, Property 3): P-LOAD-1 refuses any repeated sha256", () => {
  const hex = fc.stringMatching(/^[0-9a-f]{64}$/);
  const prop = (fn) =>
    fc.property(
      fc.uniqueArray(hex, { minLength: 2, maxLength: 30 }),
      fc.nat(),
      fc.nat(),
      (shas, i, j) => {
        const files = shas.map((sha256) => ({ sha256 }));
        assert.equal(fn(files), files.length);
        const a = i % files.length;
        const b = j % files.length;
        if (a === b) return;
        const dup = files.map((f, k) => (k === b ? { sha256: files[a].sha256 } : f));
        assert.throws(() => fn(dup), /P-LOAD-1/);
      },
    );
  // Planted bug: compares adjacent entries only.
  const planted = (files) => {
    for (let k = 1; k < files.length; k++)
      if (files[k].sha256 === files[k - 1].sha256) throw new Error("P-LOAD-1 failed");
    return files.length;
  };
  holdsAndCatches(prop, assertDistinctSha, planted);
});

test("P5 (Feature: performance, Property 5): every non-2xx answer, 429 included, is an S5 error", () => {
  const row = fc.record({
    status: fc.integer({ min: 0, max: 599 }),
    error: fc.option(fc.string(), { nil: null }),
  });
  const prop = (fn) =>
    fc.property(row, (r) => {
      const expected = Boolean(r.error) || r.status < 200 || r.status > 299;
      assert.equal(fn(r), expected);
    });
  // Planted bug: omits the 429 branch.
  const planted = (r) => r.status !== 429 && isError(r);
  holdsAndCatches(prop, isError, planted);
});

test("P6 (Feature: performance, Property 6): a latency verdict is p95 ≤ target with no failure; S5 is rate < 1%", () => {
  const prop = (fn) =>
    fc.property(
      fc.integer({ min: 1, max: 600_000 }),
      fc.integer({ min: 0, max: 600_000 }),
      fc.nat(3),
      (maxMs, p95, failed) => {
        const { met, value } = fn({ maxMs }, { p95, failed, attempted: 10 }, 0);
        assert.equal(met, p95 <= maxMs && failed === 0);
        assert.ok(value.includes(`p95 ${p95} ms`), "the measured number is printed as recorded");
        const rate = p95 / 600_000;
        assert.equal(
          fn({ maxRate: 0.01 }, { errorRate: rate, errors: 0, requests: 1 }, failed).met,
          rate < 0.01 && failed === 0,
        );
      },
    );
  // Planted bug: strict comparison where the target allows equality.
  const planted = (t, r, d) =>
    "maxMs" in t ? { met: r.p95 < t.maxMs && !r.failed, value: `p95 ${r.p95} ms` } : judge(t, r, d);
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 600_000 }),
      (m) => judge({ maxMs: m }, { p95: m, failed: 0 }, 0).met === true,
    ),
    RUNS,
  );
  holdsAndCatches(prop, judge, planted);
});
