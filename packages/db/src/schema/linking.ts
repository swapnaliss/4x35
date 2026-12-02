// Linking module (architecture §5, ADR 0022): payment-file party ↔ master-list record.
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { batches, records } from "./batches.js";
import { enumCheck, timestamptz } from "./columns.js";

/** PaymentFileLink status (architecture §2); `ambiguous` and `none` go to review. */
export const LINK_STATUSES = ["matched", "ambiguous", "none"] as const;
/** M2-20: a link run is queued until every chunk job has written its links. */
export const LINK_RUN_STATUSES = ["queued", "done"] as const;
/** M2-20: what a person chose for an ambiguous or unmatched party. */
export const LINK_RESOLUTIONS = ["master_record", "keep_original"] as const;
export const LINK_ACTOR_KINDS = ["session", "token"] as const;

/**
 * One linking of a payment-file batch against a master-list batch (M2-20): the state change the
 * `linking.link` chunk jobs are enqueued with. The same pair is linked once (unique), so asking
 * again returns the existing run.
 */
export const linkRuns = pgTable(
  "link_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentBatchId: uuid("payment_batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    masterBatchId: uuid("master_batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    /** `<packId>@<version>` of the payment batch: its party scope, and the job key's pack. */
    packRef: text("pack_ref").notNull(),
    status: text("status").notNull(),
    /** Chunk jobs enqueued (≤ 200 parties each); 0 when no party is in scope. */
    chunks: integer("chunks").notNull(),
    /** Chunk indexes whose links are written. The run is done when it holds every chunk. */
    doneChunks: integer("done_chunks").array().notNull().default(sql`'{}'::integer[]`),
    createdBy: uuid("created_by"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    uniqueIndex("link_runs_pair_key").on(t.paymentBatchId, t.masterBatchId),
    index("link_runs_master_idx").on(t.masterBatchId),
    enumCheck("link_runs", t.status, "status", LINK_RUN_STATUSES),
    check("link_runs_chunks_check", sql`${t.chunks} >= 0`),
  ],
);

export const paymentFileLinks = pgTable(
  "payment_file_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The payment-file batch that owns the link (purged with it). */
    paymentBatchId: uuid("payment_batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    /** Where the party sits in the payment file (a `RecordLocation`). */
    partyLocation: jsonb("party_location").notNull(),
    /**
     * The matched master-list record, or the one a person picked; null for an open `ambiguous` or
     * `none` link and for one resolved as "keep the original address".
     */
    masterRecordId: uuid("master_record_id").references(() => records.id, {
      onDelete: "cascade",
    }),
    /** SHA-256 hex of the account key and normalised name (never the values); "" without a key. */
    matchKey: text("match_key").notNull(),
    status: text("status").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    // M2-20 (0011): the run, the party's own record, the candidates and the resolution.
    runId: uuid("run_id").references(() => linkRuns.id, { onDelete: "cascade" }),
    partyRecordId: uuid("party_record_id").references(() => records.id, { onDelete: "cascade" }),
    /** The master records with the same key, sorted (≥ 2 for `ambiguous`). */
    candidateIds: uuid("candidate_ids").array().notNull().default(sql`'{}'::uuid[]`),
    resolution: text("resolution"),
    resolvedBy: uuid("resolved_by"),
    resolvedActorKind: text("resolved_actor_kind"),
    resolvedAt: timestamptz("resolved_at"),
  },
  (t) => [
    index("payment_file_links_batch_idx").on(t.paymentBatchId),
    index("payment_file_links_master_idx").on(t.masterRecordId),
    uniqueIndex("payment_file_links_run_party_key").on(t.runId, t.partyRecordId),
    enumCheck("payment_file_links", t.status, "status", LINK_STATUSES),
    enumCheck("payment_file_links", t.resolution, "resolution", LINK_RESOLUTIONS),
    enumCheck("payment_file_links", t.resolvedActorKind, "resolved_actor_kind", LINK_ACTOR_KINDS),
  ],
);
