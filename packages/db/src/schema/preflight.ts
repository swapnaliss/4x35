// Pre-flight module (architecture §5): one run of a pack over a payment file. Rows are never updated
// (M2-21, 0012: a trigger refuses UPDATE and the app role has no UPDATE on it).
import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { batches } from "./batches.js";
import { enumCheck, timestamptz } from "./columns.js";

export const preflightRuns = pgTable(
  "preflight_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    packId: text("pack_id").notNull(),
    packVersion: text("pack_version").notNull(),
    /** Per-transaction results (M2-21, core `PreflightTxResult[]`). */
    results: jsonb("results").notNull(),
    summary: jsonb("summary").notNull(),
    at: timestamptz("at").notNull().defaultNow(),
  },
  (t) => [index("preflight_runs_batch_at_idx").on(t.batchId, t.at)],
);

/** M2-21: a pre-flight job is queued until its last chunk writes the immutable run. */
export const PREFLIGHT_JOB_STATUSES = ["queued", "done", "failed"] as const;

/**
 * One requested pre-flight (M2-21): the state change its `preflight.run` chunk jobs are enqueued
 * with, and the in-progress state the screen polls. Each chunk writes its results under its index in
 * `chunk_results` (a replayed chunk writes the same value: idempotent); the chunk that completes the
 * job inserts the `preflight_runs` row and sets `run_id`. Upload-derived (results quote addresses):
 * it cascades from the batch and the 30-day purge deletes it.
 */
export const preflightJobs = pgTable(
  "preflight_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    packId: text("pack_id").notNull(),
    packVersion: text("pack_version").notNull(),
    status: text("status").notNull(),
    /** Chunk jobs enqueued (≤ 200 transactions each). */
    chunks: integer("chunks").notNull(),
    /** Transactions in the file. */
    transactions: integer("transactions").notNull(),
    doneChunks: integer("done_chunks").array().notNull().default(sql`'{}'::integer[]`),
    /** `{ "<chunk>": PreflightTxResult[] }` until the run is written. */
    chunkResults: jsonb("chunk_results").notNull().default(sql`'{}'::jsonb`),
    runId: uuid("run_id").references(() => preflightRuns.id, { onDelete: "cascade" }),
    failureReason: text("failure_reason"),
    createdBy: uuid("created_by"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    index("preflight_jobs_batch_created_idx").on(t.batchId, t.createdAt),
    enumCheck("preflight_jobs", t.status, "status", PREFLIGHT_JOB_STATUSES),
    check("preflight_jobs_chunks_check", sql`${t.chunks} >= 0 and ${t.transactions} >= 0`),
  ],
);
