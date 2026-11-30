/**
 * Properties T1 (eligibility), T2 (cascade) and T3 (idempotence) of `.kiro/specs/retention/`
 * (M2-23 AC 1), each at >= 1,000 runs (NUM_RUNS) over generated batch sets and clocks, and each also
 * run against a planted bug it must catch.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BATCH_STATES,
  type BatchStatus,
  eligibleBatchIds,
  isPurgeEligible,
  type ModelBatch,
  purgeAll,
  purgeBatch,
  type RetentionBatch,
  type RetentionModel,
  type RetentionWorkspace,
  retentionCutoff,
  SANDBOX_PROTECTED_UNTIL,
} from "../src/index.js";
import { NUM_RUNS } from "./arbitraries.js";

const DAY = 24 * 60 * 60 * 1000;
const CUTOFF = SANDBOX_PROTECTED_UNTIL.getTime();

/** Instants around the interesting edges: the sandbox cut-off and Nov 2026 – Apr 2027. */
const instant = fc.oneof(
  fc.integer({ min: CUTOFF - 120 * DAY, max: CUTOFF + 90 * DAY }).map((t) => new Date(t)),
  fc.integer({ min: -2, max: 2 }).map((d) => new Date(CUTOFF + d)),
);
const status = fc.constantFrom<BatchStatus>(...BATCH_STATES);

/** A clock and a purge_after that are often equal or 1 ms apart (the `<` edge). */
const clockAndPurgeAfter = fc.oneof(
  fc.tuple(instant, instant),
  fc
    .tuple(instant, fc.integer({ min: -1, max: 1 }))
    .map(([now, d]) => [now, new Date(now.getTime() + d)] as const),
);

const eligibilityCase = fc
  .record({
    times: clockAndPurgeAfter,
    status,
    locked: fc.boolean(),
    isSandbox: fc.boolean(),
  })
  .map(({ times: [now, purgeAfter], status, locked, isSandbox }) => ({
    now,
    batch: { status, locked, purgeAfter } satisfies RetentionBatch,
    workspace: { isSandbox } satisfies RetentionWorkspace,
  }));

/** The T1 rule written out from the ticket, independently of the implementation. */
function oracle(b: RetentionBatch, w: RetentionWorkspace, now: Date): boolean {
  const expired = b.purgeAfter.getTime() < now.getTime();
  const sandboxOver = now.getTime() >= Date.UTC(2027, 0, 30);
  return b.status !== "purged" && expired && !b.locked && (!w.isSandbox || sandboxOver);
}

type Eligible = typeof isPurgeEligible;
const t1 = (impl: Eligible) =>
  fc.property(eligibilityCase, ({ batch, workspace, now }) => {
    expect(impl(batch, workspace, now)).toBe(oracle(batch, workspace, now));
  });

// ---- the model generator: workspaces, batches and their child rows ----

const uuid = (prefix: string, i: number) =>
  `${prefix}${i.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`.slice(-36);

const modelArb: fc.Arbitrary<{ model: RetentionModel; now: Date }> = fc
  .record({
    now: instant,
    workspaces: fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
    batches: fc.array(
      fc.record({
        ws: fc.nat(),
        status,
        locked: fc.boolean(),
        purgeAfter: instant,
        bytes: fc.integer({ min: 1, max: 64 }),
      }),
      { minLength: 1, maxLength: 6 },
    ),
    records: fc.array(fc.nat(), { maxLength: 12 }),
    proposals: fc.array(fc.nat(), { maxLength: 12 }),
    decisions: fc.array(fc.nat(), { maxLength: 12 }),
    links: fc.array(fc.tuple(fc.nat(), fc.option(fc.nat(), { nil: null })), { maxLength: 8 }),
    runs: fc.array(fc.nat(), { maxLength: 6 }),
    exports: fc.array(fc.nat(), { maxLength: 6 }),
  })
  .map((g) => {
    const workspaces = g.workspaces.map((isSandbox, i) => ({ id: uuid("a", i), isSandbox }));
    const batches: ModelBatch[] = g.batches.map((b, i) => ({
      id: uuid("b", i),
      workspaceId: workspaces[b.ws % workspaces.length]?.id ?? "",
      status: b.status,
      locked: b.locked,
      purgeAfter: b.purgeAfter,
      sha256: i.toString(16).padStart(64, "0"),
      originalBytes: b.status === "purged" ? 0 : b.bytes,
      columnMap: b.status === "purged" ? null : { name: "Name" },
      fileName: b.status === "purged" ? null : `synthetic-${i}.csv`,
    }));
    const pick = <T>(xs: readonly T[], n: number): T => xs[n % xs.length] as T;
    // Tombstones have no children (that is what purged means).
    const live = batches.filter((b) => b.status !== "purged");
    const records = live.length
      ? g.records.map((n, i) => ({ id: uuid("c", i), batchId: pick(live, n).id }))
      : [];
    const proposals = records.length
      ? g.proposals.map((n, i) => ({ id: uuid("d", i), recordId: pick(records, n).id }))
      : [];
    const decisions = proposals.length
      ? g.decisions.map((n, i) => {
          const p = pick(proposals, n);
          return { id: uuid("e", i), recordId: p.recordId, proposalId: p.id };
        })
      : [];
    const paymentFileLinks = live.length
      ? g.links.map(([b, r], i) => ({
          id: uuid("f", i),
          paymentBatchId: pick(live, b).id,
          masterRecordId: r === null || records.length === 0 ? null : pick(records, r).id,
        }))
      : [];
    const preflightRuns = live.length
      ? g.runs.map((n, i) => ({ id: uuid("1", i), batchId: pick(live, n).id }))
      : [];
    const exports = live.length
      ? g.exports.map((n, i) => ({ id: uuid("2", i), batchId: pick(live, n).id }))
      : [];
    const model: RetentionModel = {
      workspaces,
      batches,
      records,
      proposals,
      decisions,
      paymentFileLinks,
      preflightRuns,
      exports,
    };
    return { model, now: g.now };
  });

/**
 * Ids of the rows of `m` that reference batch `id`, directly or through its records and proposals
 * as they were in `origin` (the model before the purge; default `m`).
 */
function referencing(m: RetentionModel, id: string, origin: RetentionModel = m): string[] {
  const recs = new Set(origin.records.filter((r) => r.batchId === id).map((r) => r.id));
  const props = new Set(origin.proposals.filter((p) => recs.has(p.recordId)).map((p) => p.id));
  return [
    ...m.records.filter((r) => r.batchId === id || recs.has(r.id)).map((r) => r.id),
    ...m.proposals.filter((p) => recs.has(p.recordId) || props.has(p.id)).map((p) => p.id),
    ...m.decisions.filter((d) => recs.has(d.recordId) || props.has(d.proposalId)).map((d) => d.id),
    ...m.paymentFileLinks
      .filter(
        (l) => l.paymentBatchId === id || (l.masterRecordId !== null && recs.has(l.masterRecordId)),
      )
      .map((l) => l.id),
    ...m.preflightRuns.filter((p) => p.batchId === id).map((p) => p.id),
    ...m.exports.filter((e) => e.batchId === id).map((e) => e.id),
  ];
}

type PurgeOne = typeof purgeBatch;
type PurgeEvery = (m: RetentionModel, now: Date) => RetentionModel;

/** T2 over one batch purge: nothing references it, its bytes are gone, other batches untouched. */
const t2 = (impl: PurgeOne) =>
  fc.property(modelArb, fc.nat(), ({ model }, n) => {
    const target = model.batches[n % model.batches.length] as ModelBatch;
    const before = referencing(model, target.id).length;
    const { model: after, counts } = impl(model, target.id);
    expect(referencing(after, target.id, model)).toEqual([]);
    const tomb = after.batches.find((b) => b.id === target.id);
    expect(tomb?.status).toBe("purged");
    expect(tomb?.originalBytes).toBe(0);
    expect(tomb?.columnMap).toBeNull();
    expect(tomb?.sha256).toBe(target.sha256);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(before);
    for (const b of model.batches) {
      if (b.id === target.id) continue;
      expect(after.batches.find((x) => x.id === b.id)).toEqual(b);
    }
  });

/** T3: a second daily run at the same clock changes nothing. */
const t3 = (impl: PurgeEvery) =>
  fc.property(modelArb, ({ model, now }) => {
    const once = impl(model, now);
    expect(impl(once, now)).toEqual(once);
    expect(eligibleBatchIds(once, now)).toEqual([]);
  });

function expectCaught<T>(name: string, property: fc.IProperty<T>, seed: number) {
  const result = fc.check(property, { numRuns: NUM_RUNS, seed });
  expect(result.failed, `${name}: the planted bug was not caught`).toBe(true);
  console.log(`${name}: planted bug caught after ${result.numRuns} runs; seed=${result.seed}`);
}

describe("retention properties (M2-23 AC 1)", () => {
  it(`T1 eligibility matches the rule (${NUM_RUNS} runs)`, () => {
    fc.assert(t1(isPurgeEligible), { numRuns: NUM_RUNS });
  });

  it(`T2 a purge leaves nothing referencing the batch, and no bytes (${NUM_RUNS} runs)`, () => {
    fc.assert(t2(purgeBatch), { numRuns: NUM_RUNS });
  });

  it(`T3 purging twice equals purging once (${NUM_RUNS} runs)`, () => {
    fc.assert(t3(purgeAll), { numRuns: NUM_RUNS });
  });

  it("retentionCutoff is now minus 30 days; eligibleBatchIds keeps model order", () => {
    const now = new Date("2027-01-20T12:00:00.000Z");
    expect(retentionCutoff(now).toISOString()).toBe("2026-12-21T12:00:00.000Z");
    const batch = (id: string): ModelBatch => ({
      id,
      workspaceId: "w",
      status: "parsed",
      locked: false,
      purgeAfter: new Date(0),
      sha256: "0".repeat(64),
      originalBytes: 1,
      columnMap: null,
      fileName: null,
    });
    const model: RetentionModel = {
      workspaces: [{ id: "w", isSandbox: false }],
      batches: [batch("z"), batch("a"), batch("m")],
      records: [],
      proposals: [],
      decisions: [],
      paymentFileLinks: [],
      preflightRuns: [],
      exports: [],
    };
    expect(eligibleBatchIds(model, now)).toEqual(["z", "a", "m"]);
  });

  it("the sandbox cut-off is 2027-01-30T00:00Z: protected through 29 Jan 2027", () => {
    const b: RetentionBatch = { status: "parsed", locked: false, purgeAfter: new Date(0) };
    const ws = { isSandbox: true };
    expect(isPurgeEligible(b, ws, new Date("2027-01-29T23:59:59.999Z"))).toBe(false);
    expect(isPurgeEligible(b, ws, new Date("2027-01-30T00:00:00.000Z"))).toBe(true);
  });
});

describe("retention properties catch their planted bugs", () => {
  it("T1 catches `<=` for `<` on purge_after", () => {
    const bug: Eligible = (b, w, now) =>
      isPurgeEligible({ ...b, purgeAfter: new Date(b.purgeAfter.getTime() - 1) }, w, now);
    expectCaught("T1 <=", t1(bug), 2301);
  });

  it("T1 catches an ignored lock", () => {
    const bug: Eligible = (b, w, now) => isPurgeEligible({ ...b, locked: false }, w, now);
    expectCaught("T1 lock", t1(bug), 2302);
  });

  it("T1 catches a sandbox protected forever", () => {
    const bug: Eligible = (b, w, now) => !w.isSandbox && isPurgeEligible(b, w, now);
    expectCaught("T1 sandbox", t1(bug), 2303);
  });

  it("T2 catches links forgotten on the master-record side", () => {
    const bug: PurgeOne = (m, id) => {
      const res = purgeBatch(m, id);
      const kept = m.paymentFileLinks.filter(
        (l) =>
          l.paymentBatchId !== id &&
          !res.model.paymentFileLinks.some((x) => x.id === l.id) &&
          l.masterRecordId !== null,
      );
      return {
        counts: res.counts,
        model: { ...res.model, paymentFileLinks: [...res.model.paymentFileLinks, ...kept] },
      };
    };
    expectCaught("T2 master links", t2(bug), 2304);
  });

  it("T2 catches bytes left on the tombstone", () => {
    const bug: PurgeOne = (m, id) => {
      const res = purgeBatch(m, id);
      const orig = m.batches.find((b) => b.id === id);
      return {
        counts: res.counts,
        model: {
          ...res.model,
          batches: res.model.batches.map((b) =>
            b.id === id ? { ...b, originalBytes: orig?.originalBytes ?? 0 } : b,
          ),
        },
      };
    };
    expectCaught("T2 bytes", t2(bug), 2305);
  });

  it("T3 catches a purge that re-purges tombstones (a second run changes the model)", () => {
    // The bug deletes the tombstone row on every run, so a second run differs from the first.
    const bug: PurgeEvery = (m, now) => {
      const once = purgeAll(m, now);
      const firstRun = new Set(eligibleBatchIds(m, now));
      return {
        ...once,
        batches: once.batches.filter((b) => b.status !== "purged" || firstRun.has(b.id)),
      };
    };
    expectCaught("T3 tombstone", t3(bug), 2306);
  });
});
