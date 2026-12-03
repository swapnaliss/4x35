// The nightly judge-sandbox reset and the daily synthetic check (M3-09, ADR 0013, ADR 0015,
// `.kiro/specs/judge-sandboxes/`).
//
//   sandbox.reset            scheduled daily at 03:00 UTC. Without a workspace it enqueues one
//                            `sandbox.reset-workspace` job per sandbox; with one, that sandbox only.
//   sandbox.reset-workspace  resets one sandbox in one transaction: every batch goes through the
//                            purge cascade's steps (exports, pre-flight runs, links, records; their
//                            proposals and decisions by cascade), the batch rows go (tombstones too:
//                            sandbox data is synthetic), the seed is written again with its parse
//                            jobs, and a `sandbox.reset` audit event records the counts. Sessions are
//                            never touched, so a judge mid-review stays signed in.
//   sandbox.check            daily at 03:30 UTC: the synthetic core-flow check on the
//                            `synthetic-check` sandbox (every seed file reached `ready_for_review`
//                            with its records). Writes a `sandbox.check` audit event; a failure is
//                            logged at error level.
// P-SBX-2: every step re-reads `is_sandbox` under the workspace's row lock and every delete requires
// it, so a reset asked for any other workspace changes nothing.
import { forWorkspace, retentionPurge, sandboxDirectory, sandboxReset, type Tx } from "@4x35/db";
import { z } from "zod";
import { recordAudit } from "../audit/record.js";
import { enqueueInTx } from "../jobs/enqueue.js";
import { defineJob, type JobKey } from "../jobs/registry.js";
import type { Logger } from "../obs/logger.js";
import { type PreparedSeedFile, prepareSeed, SANDBOX_SEED, writeSeed } from "./seed.js";

export const SANDBOX_RESET_JOB = "sandbox.reset";
export const SANDBOX_RESET_WORKSPACE_JOB = "sandbox.reset-workspace";
export const SANDBOX_CHECK_JOB = "sandbox.check";
/** Daily at 03:00 UTC (the time the banner and the Devpost testing notes state). */
export const RESET_CRON = "0 3 * * *";
/** Daily at 03:30 UTC, after the reset's jobs had time to run. */
export const CHECK_CRON = "30 3 * * *";
export const SANDBOX_TZ = "UTC";
/** The sandbox the synthetic check runs on (no judge signs in to it). */
export const SYNTHETIC_CHECK_NAME = "synthetic-check";
const NIL = "00000000-0000-0000-0000-000000000000";
export const RESET_KEY: JobKey = { batchId: NIL, packRef: "sandbox", step: "reset", chunk: 0 };
export const CHECK_KEY: JobKey = { batchId: NIL, packRef: "sandbox", step: "check", chunk: 0 };
/** The key of one sandbox's reset: one queued reset per sandbox at a time. */
export function workspaceResetKey(workspaceId: string): JobKey {
  return { batchId: NIL, packRef: `sandbox:${workspaceId}`, step: "reset", chunk: 0 };
}

export const ResetPayload = z.object({ workspaceId: z.uuid().optional() });
export type ResetPayload = z.infer<typeof ResetPayload>;
export const ResetWorkspacePayload = z.object({ workspaceId: z.uuid() });

export type ResetOutcome =
  | {
      readonly reset: true;
      readonly purgedBatches: number;
      readonly deletedBatches: number;
      readonly seedBatches: readonly string[];
    }
  | { readonly reset: false; readonly reason: "not_sandbox" | "no_owner" };

/**
 * Resets one sandbox to its seed in `tx` (P-SBX-1). Refuses, changing nothing, unless the workspace
 * is a sandbox (P-SBX-2). `prepared` is the seed read and checked outside the transaction.
 */
export async function resetSandbox(
  tx: Tx,
  workspaceId: string,
  prepared: readonly PreparedSeedFile[],
): Promise<ResetOutcome> {
  const ctx = { workspaceId };
  const reset = sandboxReset(ctx, tx);
  if (!(await reset.lock())) return { reset: false, reason: "not_sandbox" };
  const owner = (await forWorkspace(ctx, tx).memberships.list())
    .filter((m) => m.role === "owner")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
  if (!owner) return { reset: false, reason: "no_owner" };

  // The purge cascade's steps (M2-23), without its 30-day eligibility rule: a sandbox is reset whole.
  const purge = retentionPurge(ctx, tx);
  const live = await reset.liveBatchIds();
  for (const batchId of live) {
    if (!(await purge.lock(batchId))) continue;
    await purge.deleteExports(batchId);
    await purge.deletePreflightRuns(batchId);
    await purge.deletePaymentFileLinks(batchId);
    await purge.deleteRecords(batchId);
  }
  const deletedBatches = await reset.deleteBatchRows();
  const seedBatches = await writeSeed(tx, workspaceId, owner.userId, prepared);
  await recordAudit(tx, {
    workspaceId,
    actor: null,
    actorKind: "system",
    action: "sandbox.reset",
    subject: `workspace:${workspaceId}`,
    data: { purgedBatches: live.length, deletedBatches, seedBatches },
  });
  return { reset: true, purgedBatches: live.length, deletedBatches, seedBatches };
}

/** Enqueues one reset job per sandbox in `tx` (the scheduled run). Returns the workspace ids. */
export async function enqueueSandboxResets(tx: Tx): Promise<string[]> {
  const ids = (await sandboxDirectory(tx).list()).map((s) => s.id);
  for (const workspaceId of ids) {
    await enqueueInTx(
      tx,
      SANDBOX_RESET_WORKSPACE_JOB,
      { workspaceId },
      workspaceResetKey(workspaceId),
    );
  }
  return ids;
}

export interface CheckResult {
  readonly ok: boolean;
  /** Per seed file: the batch's status and record count, or null when the batch is missing. */
  readonly files: readonly {
    readonly file: string;
    readonly status: string | null;
    readonly records: number;
    readonly expected: number;
  }[];
}

const DONE = new Set(["ready_for_review", "reviewed", "exported"]);

/**
 * Whether a sandbox holds its seed at `ready_for_review` (or later) with every record: the synthetic
 * core-flow check, and the status command's per-sandbox outcome. Batches pair with seed files in
 * creation order (the seed writes them in `SANDBOX_SEED` order).
 */
export async function checkSandbox(tx: Tx, workspaceId: string): Promise<CheckResult> {
  const batches = await sandboxDirectory(tx).batches(workspaceId);
  const files = SANDBOX_SEED.map((spec) => {
    const b = batches.find(
      (x) => x.kind === (spec.format === "csv" ? "master_list" : "payment_file"),
    );
    return {
      file: spec.file,
      status: b?.status ?? null,
      records: b?.records ?? 0,
      expected: spec.records,
    };
  });
  const ok = files.every(
    (f) => f.status !== null && DONE.has(f.status) && f.records === f.expected,
  );
  return { ok, files };
}

/** The daily synthetic check: runs `checkSandbox` on `synthetic-check` and audits the outcome. */
export async function runSyntheticCheck(tx: Tx, logger?: Logger): Promise<CheckResult | undefined> {
  const target = (await sandboxDirectory(tx).list()).find((s) => s.name === SYNTHETIC_CHECK_NAME);
  if (!target) {
    logger?.error({ kind: SANDBOX_CHECK_JOB }, "synthetic check: no synthetic-check sandbox");
    return undefined;
  }
  const result = await checkSandbox(tx, target.id);
  await recordAudit(tx, {
    workspaceId: target.id,
    actor: null,
    actorKind: "system",
    action: "sandbox.check",
    subject: `workspace:${target.id}`,
    data: {
      ok: result.ok,
      statuses: result.files.map((f) => f.status ?? "missing"),
      records: result.files.map((f) => String(f.records)),
    },
  });
  if (!result.ok) {
    logger?.error(
      { kind: SANDBOX_CHECK_JOB, statuses: result.files.map((f) => f.status) },
      "synthetic check failed: the seed did not reach ready_for_review",
    );
  }
  return result;
}

let seed: Promise<PreparedSeedFile[]> | undefined;
/** The seed, read and checked once per process (the files never change while it runs). */
function preparedSeed(): Promise<PreparedSeedFile[]> {
  seed ??= prepareSeed().catch((err: unknown) => {
    seed = undefined;
    throw err;
  });
  return seed;
}

export const sandboxResetJob = defineJob({
  kind: SANDBOX_RESET_JOB,
  schema: ResetPayload,
  schedule: { cron: RESET_CRON, tz: SANDBOX_TZ, key: RESET_KEY, payload: {} },
  handler: async ({ tx, payload }) => {
    if (payload.workspaceId === undefined) {
      await enqueueSandboxResets(tx);
      return;
    }
    await enqueueInTx(
      tx,
      SANDBOX_RESET_WORKSPACE_JOB,
      { workspaceId: payload.workspaceId },
      workspaceResetKey(payload.workspaceId),
    );
  },
});

export const sandboxResetWorkspaceJob = defineJob({
  kind: SANDBOX_RESET_WORKSPACE_JOB,
  schema: ResetWorkspacePayload,
  handler: async ({ tx, payload, logger }) => {
    const outcome = await resetSandbox(tx, payload.workspaceId, await preparedSeed());
    if (!outcome.reset) {
      logger?.warn(
        { kind: SANDBOX_RESET_WORKSPACE_JOB, reason: outcome.reason },
        "sandbox reset refused",
      );
    }
  },
});

export const sandboxCheckJob = defineJob({
  kind: SANDBOX_CHECK_JOB,
  schema: z.object({}),
  schedule: { cron: CHECK_CRON, tz: SANDBOX_TZ, key: CHECK_KEY, payload: {} },
  handler: async ({ tx, logger }) => {
    await runSyntheticCheck(tx, logger);
  },
});
