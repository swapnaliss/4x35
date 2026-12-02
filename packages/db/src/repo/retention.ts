// Retention (M2-23, ADR 0023, `.kiro/specs/retention/`): the queries of the 30-day purge.
//
// `retentionScan(db)` is a system repository: the daily sweep runs outside any request and reads
// every workspace, so it returns ids, flags and dates only, never content. `retentionPurge(ctx, db)`
// purges one batch of one workspace: every statement filters by the batch, and the batch is first
// row-locked through `ctx.workspaceId`, so a batch of another workspace is never touched.
//
// Child rows go in dependency order: exports, pre-flight runs, payment-file links (either side),
// then records. Decisions and proposals go by the ON DELETE CASCADE from records: decisions are
// append-only (0002 raises on a direct DELETE, and the app role has no DELETE on them), and the
// cascade runs as the table owner. The batch row stays as a tombstone (0006).
import { and, asc, eq, inArray, lt, ne, or, type SQL, sql } from "drizzle-orm";
import {
  batches,
  decisions,
  exportsTable,
  linkRuns,
  paymentFileLinks,
  preflightJobs,
  preflightRuns,
  proposals,
  records,
  workspaces,
} from "../schema/index.js";
import type { Executor, WorkspaceContext } from "./types.js";

/** A batch past `purge_after`, with what the eligibility rule (core `isPurgeEligible`) reads. */
export interface PurgeCandidate {
  readonly id: string;
  readonly workspaceId: string;
  readonly status: string;
  readonly locked: boolean;
  readonly purgeAfter: Date;
  readonly isSandbox: boolean;
  readonly sha256: string;
}

export interface RetentionScan {
  /**
   * Batches with `purge_after < now` that are neither purged nor locked, oldest first, with their
   * workspace's sandbox flag. The caller applies the full rule (core `isPurgeEligible`).
   */
  expired(now: Date, limit?: number): Promise<PurgeCandidate[]>;
  /**
   * Deletes `llm_cache` rows written before `before` (they hold substrings of addresses). The table
   * is created by M2-14; until it exists this is a no-op that returns 0.
   */
  pruneLlmCache(before: Date): Promise<number>;
}

export interface RetentionPurge {
  /** The batch row-locked (`FOR UPDATE`) until the transaction ends, or undefined. */
  lock(batchId: string): Promise<PurgeCandidate | undefined>;
  deleteExports(batchId: string): Promise<number>;
  /** The batch's pre-flight runs, and (M2-21) its pre-flight jobs. Returns the number of runs. */
  deletePreflightRuns(batchId: string): Promise<number>;
  /**
   * Links whose payment batch is this batch, or whose master record belongs to it; then (M2-20) the
   * link runs of the batch as payment file or master list. Returns the number of links.
   */
  deletePaymentFileLinks(batchId: string): Promise<number>;
  /** Proposals and decisions of the batch's records (they go with the records). */
  countReview(batchId: string): Promise<{ proposals: number; decisions: number }>;
  /** Deletes the batch's records; their proposals and decisions go by cascade. */
  deleteRecords(batchId: string): Promise<number>;
  /**
   * Turns the batch into a tombstone: status `purged`, `original` emptied, `column_map` and
   * `file_name` cleared; `sha256` kept. False when it is not here or already purged.
   */
  tombstone(batchId: string): Promise<boolean>;
}

const DEFAULT_SCAN_LIMIT = 1000;

const candidateColumns = {
  id: batches.id,
  workspaceId: batches.workspaceId,
  status: batches.status,
  locked: batches.locked,
  purgeAfter: batches.purgeAfter,
  isSandbox: workspaces.isSandbox,
  sha256: batches.sha256,
};

async function deleted(rows: Promise<unknown[]>): Promise<number> {
  return (await rows).length;
}

export function retentionScan(db: Executor): RetentionScan {
  return {
    expired: async (now, limit = DEFAULT_SCAN_LIMIT) =>
      db
        .select(candidateColumns)
        .from(batches)
        .innerJoin(workspaces, eq(workspaces.id, batches.workspaceId))
        .where(
          and(lt(batches.purgeAfter, now), ne(batches.status, "purged"), eq(batches.locked, false)),
        )
        .orderBy(asc(batches.purgeAfter), asc(batches.id))
        .limit(limit),
    pruneLlmCache: async (before) => {
      const exists = await db.execute<{ t: string | null }>(
        sql`select to_regclass('public.llm_cache')::text as t`,
      );
      if (exists.rows[0]?.t == null) return 0;
      const res = await db.execute(sql`delete from llm_cache where at < ${before}`);
      return res.rowCount ?? 0;
    },
  };
}

export function retentionPurge(ctx: WorkspaceContext, db: Executor): RetentionPurge {
  const ws = ctx.workspaceId;
  // Every statement also requires the batch to belong to this workspace.
  const inScope = (batchId: string): SQL =>
    sql`exists (select 1 from ${batches} where ${batches.id} = ${batchId} and ${batches.workspaceId} = ${ws})`;
  const recordsOf = (batchId: string): SQL =>
    sql`(select ${records.id} from ${records} where ${records.batchId} = ${batchId})`;
  return {
    lock: async (batchId) => {
      const rows = await db
        .select(candidateColumns)
        .from(batches)
        .innerJoin(workspaces, eq(workspaces.id, batches.workspaceId))
        .where(and(eq(batches.id, batchId), eq(batches.workspaceId, ws)))
        .for("update", { of: batches });
      return rows[0];
    },
    deleteExports: (batchId) =>
      deleted(
        db
          .delete(exportsTable)
          .where(and(eq(exportsTable.batchId, batchId), inScope(batchId)))
          .returning({ id: exportsTable.id }),
      ),
    deletePreflightRuns: (batchId) =>
      deleted(
        db
          .delete(preflightRuns)
          .where(and(eq(preflightRuns.batchId, batchId), inScope(batchId)))
          .returning({ id: preflightRuns.id }),
      ).then(async (n) => {
        await db
          .delete(preflightJobs)
          .where(and(eq(preflightJobs.batchId, batchId), inScope(batchId)));
        return n;
      }),
    deletePaymentFileLinks: (batchId) =>
      deleted(
        db
          .delete(paymentFileLinks)
          .where(
            and(
              or(
                eq(paymentFileLinks.paymentBatchId, batchId),
                inArray(paymentFileLinks.masterRecordId, recordsOf(batchId)),
              ),
              inScope(batchId),
            ),
          )
          .returning({ id: paymentFileLinks.id }),
      ).then(async (n) => {
        await db
          .delete(linkRuns)
          .where(
            and(
              or(eq(linkRuns.paymentBatchId, batchId), eq(linkRuns.masterBatchId, batchId)),
              inScope(batchId),
            ),
          );
        return n;
      }),
    countReview: async (batchId) => {
      const proposalsOf = sql`(select ${proposals.id} from ${proposals} where ${proposals.recordId} in ${recordsOf(batchId)})`;
      const [p] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(proposals)
        .where(and(inArray(proposals.recordId, recordsOf(batchId)), inScope(batchId)));
      const [d] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(decisions)
        .where(
          and(
            or(
              inArray(decisions.recordId, recordsOf(batchId)),
              inArray(decisions.proposalId, proposalsOf),
            ),
            inScope(batchId),
          ),
        );
      return { proposals: p?.n ?? 0, decisions: d?.n ?? 0 };
    },
    deleteRecords: (batchId) =>
      deleted(
        db
          .delete(records)
          .where(and(eq(records.batchId, batchId), inScope(batchId)))
          .returning({ id: records.id }),
      ),
    tombstone: async (batchId) => {
      const rows = await db
        .update(batches)
        .set({ status: "purged", original: new Uint8Array(0), columnMap: null, fileName: null })
        .where(
          and(eq(batches.id, batchId), eq(batches.workspaceId, ws), ne(batches.status, "purged")),
        )
        .returning({ id: batches.id });
      return rows.length === 1;
    },
  };
}
