// The 30-day purge (ADR 0023, M2-23, `.kiro/specs/retention/`).
//
//   retention.sweep        scheduled daily at 03:00 UTC. In one transaction: selects the eligible
//                          batches (core `isPurgeEligible` at the run's clock), enqueues one
//                          `retention.purge-batch` job per batch, and deletes `llm_cache` rows older
//                          than 30 days (M2-14's table; a no-op until it exists).
//   retention.purge-batch  purges one batch in its own transaction (the job wrapper's): child rows
//                          in dependency order, then the tombstone, then the `batch.purged` audit
//                          event. Keyed (batch, "retention", "purge", 0); 3 retries, then the
//                          dead-letter queue; one `job_timings` row per attempt (ADR 0006).
//
// A purge job re-checks eligibility under the batch's row lock, so a replay, a second sweep or a
// batch locked in between changes nothing (T3).
import {
  BATCH_STATES,
  type BatchStatus,
  isPurgeEligible,
  type PurgeCounts,
  retentionCutoff,
  transitionBatch,
} from "@4x35/core";
import type { Tx } from "@4x35/db";
import { z } from "zod";
import { enqueueInTx } from "../../jobs/enqueue.js";
import { defineJob, type JobKey } from "../../jobs/registry.js";
import { type RetentionRepository, retentionRepository } from "./repository.js";

export const RETENTION_SWEEP_JOB = "retention.sweep";
export const RETENTION_PURGE_JOB = "retention.purge-batch";
/** Daily at 03:00 UTC. */
export const SWEEP_CRON = "0 3 * * *";
export const SWEEP_TZ = "UTC";
export const RETENTION_PACK_REF = "retention";
export const PURGE_STEP = "purge";
/** The sweep covers no single batch: its key uses the nil UUID. */
export const SWEEP_KEY: JobKey = {
  batchId: "00000000-0000-0000-0000-000000000000",
  packRef: RETENTION_PACK_REF,
  step: "sweep",
  chunk: 0,
};

/** `now`: the clock to purge at (tests inject it). A scheduled run has none: the run's own time. */
export const SweepPayload = z.object({ now: z.iso.datetime().optional() });
export type SweepPayload = z.infer<typeof SweepPayload>;

/** `now` is the sweep's clock, so the batch is judged at the same instant it was selected. */
export const PurgePayload = z.object({
  workspaceId: z.uuid(),
  batchId: z.uuid(),
  now: z.iso.datetime(),
});
export type PurgePayload = z.infer<typeof PurgePayload>;

/** The steps of one batch purge, in order. */
export const PURGE_STEPS = [
  "exports",
  "preflight_runs",
  "payment_file_links",
  "records",
  "tombstone",
  "audit",
] as const;
export type PurgeStep = (typeof PURGE_STEPS)[number];

export interface PurgeHooks {
  /** Called after each step, inside the transaction (AC 4 throws here to interrupt a purge). */
  readonly afterStep?: (step: PurgeStep) => void | Promise<void>;
}

export type PurgeOutcome =
  | { readonly purged: true; readonly sha256: string; readonly counts: PurgeCounts }
  | { readonly purged: false; readonly reason: "missing" | "not_eligible" };

export interface SweepResult {
  /** Batch ids a purge job was enqueued for (a key already queued is skipped by pg-boss). */
  readonly enqueued: readonly string[];
  readonly llmCacheDeleted: number;
}

function asBatchStatus(s: string): BatchStatus {
  const status = BATCH_STATES.find((x) => x === s);
  if (!status) throw new Error("retention: unknown batch status");
  return status;
}

/** One sweep at `now`, in `tx`: enqueue a purge per eligible batch, prune `llm_cache`. */
export async function sweepRetention(
  tx: Tx,
  now: Date,
  repo: RetentionRepository = retentionRepository(tx),
): Promise<SweepResult> {
  const enqueued: string[] = [];
  for (const c of await repo.expired(now)) {
    const batch = { status: asBatchStatus(c.status), locked: c.locked, purgeAfter: c.purgeAfter };
    if (!isPurgeEligible(batch, { isSandbox: c.isSandbox }, now)) continue;
    const payload: PurgePayload = {
      workspaceId: c.workspaceId,
      batchId: c.id,
      now: now.toISOString(),
    };
    await enqueueInTx(tx, RETENTION_PURGE_JOB, payload, {
      batchId: c.id,
      packRef: RETENTION_PACK_REF,
      step: PURGE_STEP,
      chunk: 0,
    });
    enqueued.push(c.id);
  }
  const llmCacheDeleted = await repo.pruneLlmCache(retentionCutoff(now));
  return { enqueued, llmCacheDeleted };
}

/** Purges one batch in `tx` if it is still eligible at `p.now` (checked under its row lock). */
export async function purgeBatch(
  tx: Tx,
  p: PurgePayload,
  hooks: PurgeHooks = {},
  repo: RetentionRepository = retentionRepository(tx),
): Promise<PurgeOutcome> {
  const now = new Date(p.now);
  const purge = repo.batchPurge(p.workspaceId);
  const batch = await purge.lock(p.batchId);
  if (!batch) return { purged: false, reason: "missing" };
  const status = asBatchStatus(batch.status);
  const rule = { status, locked: batch.locked, purgeAfter: batch.purgeAfter };
  if (!isPurgeEligible(rule, { isSandbox: batch.isSandbox }, now)) {
    return { purged: false, reason: "not_eligible" };
  }
  transitionBatch(status, "purged", { purgeEligible: true });
  const step = async (s: PurgeStep) => hooks.afterStep?.(s);

  const exports = await purge.deleteExports(batch.id);
  await step("exports");
  const preflightRuns = await purge.deletePreflightRuns(batch.id);
  await step("preflight_runs");
  const paymentFileLinks = await purge.deletePaymentFileLinks(batch.id);
  await step("payment_file_links");
  const review = await purge.countReview(batch.id);
  const records = await purge.deleteRecords(batch.id);
  await step("records");
  if (!(await purge.tombstone(batch.id))) throw new Error("retention: tombstone update failed");
  await step("tombstone");
  const counts: PurgeCounts = {
    exports,
    preflightRuns,
    paymentFileLinks,
    decisions: review.decisions,
    proposals: review.proposals,
    records,
  };
  await purge.auditPurged(batch.id, { sha256: batch.sha256, counts });
  await step("audit");
  return { purged: true, sha256: batch.sha256, counts };
}

export const retentionSweepJob = defineJob({
  kind: RETENTION_SWEEP_JOB,
  schema: SweepPayload,
  schedule: { cron: SWEEP_CRON, tz: SWEEP_TZ, key: SWEEP_KEY, payload: {} },
  handler: async ({ tx, payload }) => {
    await sweepRetention(tx, payload.now === undefined ? new Date() : new Date(payload.now));
  },
});

export const retentionPurgeJob = defineJob({
  kind: RETENTION_PURGE_JOB,
  schema: PurgePayload,
  handler: async ({ tx, payload }) => {
    await purgeBatch(tx, payload);
  },
});
