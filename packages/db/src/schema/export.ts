// Export module (architecture §5): artefacts built from a batch. Exports are new rows (§7).
// M2-22: the artefact kinds and their CHECK (BL-01 7189226539), the export set that groups the
// artefacts of one export request, and per-artefact metadata the export screen shows.

/** Artefact kinds. `original` and `findings-csv` are M1-07's; the rest are M2-22's. */
export const EXPORT_KINDS = [
  "original",
  "findings-csv",
  "payment-file",
  "corrected-list",
  "audit-csv",
  "audit-json",
] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

import { ActorKindSchema } from "@4x35/core";
import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { batches } from "./batches.js";
import { bytea, enumCheck, timestamptz } from "./columns.js";

export const exportsTable = pgTable(
  "exports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    /** Artefact kind (`EXPORT_KINDS`, CHECK since 0013). */
    kind: text("kind").notNull(),
    /** The export request this artefact belongs to: every artefact of one export shares it. */
    setId: uuid("set_id").notNull().defaultRandom(),
    /** File name, pack, counts and notes as the export screen shows them (never a payment value). */
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    bytes: bytea("bytes").notNull(),
    sha256: text("sha256").notNull(),
    actorId: uuid("actor_id").notNull(),
    actorKind: text("actor_kind").notNull(),
    at: timestamptz("at").notNull().defaultNow(),
  },
  (t) => [
    index("exports_batch_at_idx").on(t.batchId, t.at),
    index("exports_set_idx").on(t.setId),
    enumCheck("exports", t.kind, "kind", EXPORT_KINDS),
    enumCheck("exports", t.actorKind, "actor_kind", ActorKindSchema.options),
    check("exports_sha256_check", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);
