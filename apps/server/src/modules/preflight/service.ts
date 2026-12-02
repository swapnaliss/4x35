// Pre-flight service (M2-21, `.kiro/specs/preflight/design.md`). Starting a pre-flight inserts the
// job and enqueues its chunk jobs in one transaction (ADR 0006); reading returns the batch's file
// facts, the packs on offer for its message version, the newest job and the runs. Every result is
// "checked against <pack>@<version>"; nothing here states what a bank will do.
import { type BatchStatus, CORE_MINIMAL, chunk as chunkIds, txIdOf } from "@4x35/core";
import { type Database, type PreflightJobRow, type PreflightRunRow, withTx } from "@4x35/db";
import { fanOut } from "../../jobs/enqueue.js";
import type { Caller } from "../../workspaces/caller.js";
import { findPack, offeredPacks, type PackOption } from "../ingest/mapping/packs.js";
import type { RunSummaryData, StoredResults } from "./job.js";
import {
  PREFLIGHT_JOB,
  preflightRepository,
  preflightStep,
  readPaymentFile,
} from "./repository.js";

/** Batch states whose records are all written (parsing is over and the batch is not gone). */
const PARSED: readonly BatchStatus[] = [
  "parsed",
  "structuring",
  "ready_for_review",
  "reviewed",
  "exported",
];

/** Transactions per chunk job (core `chunk`'s size). */
const CHUNK = 200;

export interface JobJson {
  readonly id: string;
  readonly pack: { readonly id: string; readonly version: string; readonly ref: string };
  readonly status: "queued" | "done" | "failed";
  readonly transactions: number;
  readonly transactionsDone: number;
  readonly chunks: number;
  readonly chunksDone: number;
  readonly runId: string | null;
  readonly failureReason: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
}

export function jobJson(j: PreflightJobRow): JobJson {
  const done = [...new Set(j.doneChunks)];
  const sizeOf = (c: number) =>
    c === j.chunks - 1 ? j.transactions - CHUNK * (j.chunks - 1) : CHUNK;
  return {
    id: j.id,
    pack: { id: j.packId, version: j.packVersion, ref: `${j.packId}@${j.packVersion}` },
    status: j.status === "done" ? "done" : j.status === "failed" ? "failed" : "queued",
    transactions: j.transactions,
    transactionsDone: Math.min(
      j.transactions,
      done.reduce((n, c) => n + sizeOf(c), 0),
    ),
    chunks: j.chunks,
    chunksDone: done.length,
    runId: j.runId,
    failureReason: j.failureReason,
    createdAt: j.createdAt.toISOString(),
    finishedAt: j.finishedAt ? j.finishedAt.toISOString() : null,
  };
}

export type StartOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "wrong_kind" }
  | { readonly kind: "not_parsed" }
  | { readonly kind: "gone" }
  | { readonly kind: "pack_unknown" }
  | { readonly kind: "version_not_in_pack"; readonly version: string }
  | { readonly kind: "no_transactions" }
  | { readonly kind: "ok"; readonly created: boolean; readonly job: JobJson };

/** Starts (or returns the queued) pre-flight of a payment batch against one pack version. */
export async function startPreflight(
  db: Database,
  caller: Caller,
  batchId: string,
  pack: { id: string; version: string },
): Promise<StartOutcome> {
  return withTx(db, async (tx): Promise<StartOutcome> => {
    const { repos, audit } = preflightRepository(caller.workspaceId, tx);
    const batch = await repos.batches.lock(batchId);
    if (!batch) return { kind: "missing" };
    if (batch.kind !== "payment_file" || batch.format !== "pain001") return { kind: "wrong_kind" };
    if (batch.status === "purged") return { kind: "gone" };
    if (!PARSED.includes(batch.status as BatchStatus)) return { kind: "not_parsed" };
    const option = findPack(pack.id, pack.version);
    if (!option || option.id === CORE_MINIMAL.id) return { kind: "pack_unknown" };
    const doc = readPaymentFile(batch.original);
    if (!doc) return { kind: "not_parsed" };
    if (!option.messageVersions.some((m) => m.version === doc.version)) {
      return { kind: "version_not_in_pack", version: doc.version };
    }
    const txIds = doc.transactions.map((t) => txIdOf(t.pmtInfIndex, t.txIndex));
    if (txIds.length === 0 || doc.parties.length === 0) return { kind: "no_transactions" };
    const active = await repos.preflightJobs.activeByBatch(batch.id, pack);
    if (active) return { kind: "ok", created: false, job: jobJson(active) };
    const row = await repos.preflightJobs.insert({
      batchId: batch.id,
      packId: option.id,
      packVersion: option.version,
      chunks: chunkIds(txIds).length,
      transactions: txIds.length,
      createdBy: caller.userId,
    });
    await fanOut(tx, batch.id, preflightStep(row.id), txIds, {
      kind: PREFLIGHT_JOB,
      packRef: option.ref,
      payload: (ids, chunk) => ({
        workspaceId: caller.workspaceId,
        jobId: row.id,
        chunk,
        txIds: ids,
      }),
    });
    await audit(caller.actor, "preflight.requested", `batch:${batch.id}`, {
      jobId: row.id,
      pack: option.ref,
      transactions: txIds.length,
      chunks: row.chunks,
    });
    return { kind: "ok", created: true, job: jobJson(row) };
  });
}

export interface PackJson {
  readonly id: string;
  readonly version: string;
  readonly ref: string;
  readonly title: string;
  readonly effectiveFrom: string | null;
  readonly sources: readonly { title: string; url: string; retrieved: string }[];
}

const packJson = (p: PackOption): PackJson => ({
  id: p.id,
  version: p.version,
  ref: p.ref,
  title: p.title,
  effectiveFrom: p.effectiveFrom,
  sources: p.sources,
});

export interface RunSummaryJson {
  readonly id: string;
  readonly pack: { readonly id: string; readonly version: string; readonly ref: string };
  readonly at: string;
  readonly summary: RunSummaryData;
}

const runSummaryJson = (r: Omit<PreflightRunRow, "results">): RunSummaryJson => ({
  id: r.id,
  pack: { id: r.packId, version: r.packVersion, ref: `${r.packId}@${r.packVersion}` },
  at: r.at.toISOString(),
  summary: r.summary as RunSummaryData,
});

export interface OverviewJson {
  readonly batch: {
    readonly id: string;
    readonly fileName: string | null;
    readonly format: string;
    readonly status: string;
    /** Null when the file is not a readable pain.001 (MT101, purged, not parsed). */
    readonly messageVersion: string | null;
    readonly signed: boolean;
    readonly transactions: number;
    readonly parties: number;
    /** The batch's own pack: the picker's default when it is on offer. */
    readonly packRef: string;
  };
  /** Rule packs that declare the file's message version (latest version of each). */
  readonly packs: readonly PackJson[];
  readonly job: JobJson | null;
  readonly runs: readonly RunSummaryJson[];
}

export type OverviewOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "ok"; readonly overview: OverviewJson };

/** The batch's file facts, the packs on offer, the newest job and every run (newest first). */
export async function preflightOverview(
  db: Database,
  caller: Caller,
  batchId: string,
): Promise<OverviewOutcome> {
  return withTx(db, async (tx): Promise<OverviewOutcome> => {
    const { repos } = preflightRepository(caller.workspaceId, tx);
    const batch = await repos.batches.get(batchId);
    if (!batch) return { kind: "missing" };
    const doc =
      batch.kind === "payment_file" && batch.format === "pain001"
        ? readPaymentFile(batch.original)
        : null;
    const packs = doc
      ? offeredPacks()
          .filter((p) => p.id !== CORE_MINIMAL.id)
          .filter((p) => p.messageVersions.some((m) => m.version === doc.version))
          .map(packJson)
      : [];
    const job = await repos.preflightJobs.latestByBatch(batch.id);
    const runs = await repos.preflightRuns.summariesByBatch(batch.id);
    return {
      kind: "ok",
      overview: {
        batch: {
          id: batch.id,
          fileName: batch.fileName,
          format: batch.format,
          status: batch.status,
          messageVersion: doc?.version ?? null,
          signed: doc?.signed ?? false,
          transactions: doc?.transactions.length ?? 0,
          parties: doc?.parties.length ?? 0,
          packRef: `${batch.packId}@${batch.packVersion}`,
        },
        packs,
        job: job ? jobJson(job) : null,
        runs: runs.map(runSummaryJson),
      },
    };
  });
}

export type RunOutcome =
  | { readonly kind: "missing" }
  | {
      readonly kind: "ok";
      readonly run: RunSummaryJson & { readonly batchId: string; readonly results: StoredResults };
    };

/** One run with its per-transaction results. */
export async function getPreflightRun(
  db: Database,
  caller: Caller,
  runId: string,
): Promise<RunOutcome> {
  return withTx(db, async (tx): Promise<RunOutcome> => {
    const { repos } = preflightRepository(caller.workspaceId, tx);
    const run = await repos.preflightRuns.get(runId);
    if (!run) return { kind: "missing" };
    return {
      kind: "ok",
      run: { ...runSummaryJson(run), batchId: run.batchId, results: run.results as StoredResults },
    };
  });
}
