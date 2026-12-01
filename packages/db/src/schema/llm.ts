// The optional LLM step's tables (M2-14; ADR 0014; architecture §5, §10).
//
// `llm_cache` is global: its key is (sha256 of the NFC address lines and country hint, prompt
// version, model) and holds no workspace data. The response is the validated `{label, substring}`
// list, which can hold substrings of an address, so the retention sweep deletes rows older than 30
// days by `at` (M2-23, BL-01 7274811630).
//
// `llm_usage` is workspace-scoped: one row per provider call or cache hit (model, tokens, cost,
// latency, outcome). It holds ids and numbers only, never content. `batch_id` has no foreign key:
// the row outlives a batch purge, like `job_timings`, so spend stays counted. The restricted app
// role may read and insert these rows and never change them (migration 0009).
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { enumCheck, timestamptz } from "./columns.js";
import { workspaces } from "./identity.js";

/** What one `llm_usage` row records. */
export const LLM_USAGE_OUTCOMES = [
  "ok",
  "cache_hit",
  "timeout",
  "provider_error",
  "invalid_response",
] as const;
export type LlmUsageOutcome = (typeof LLM_USAGE_OUTCOMES)[number];

export const llmCache = pgTable(
  "llm_cache",
  {
    recordHash: text("record_hash").notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    /** The validated labels: `[{element, substring}]`. */
    response: jsonb("response").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull(),
    at: timestamptz("at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "llm_cache_pkey", columns: [t.recordHash, t.promptVersion, t.model] }),
    index("llm_cache_at_idx").on(t.at),
  ],
);

export const llmUsage = pgTable(
  "llm_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id"),
    /** UTC day of the call: the daily spend cap sums `cost_usd` over it. */
    day: date("day", { mode: "string" }).notNull(),
    at: timestamptz("at").notNull().defaultNow(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    cacheHit: boolean("cache_hit").notNull(),
    outcome: text("outcome").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6, mode: "number" }).notNull(),
    latencyMs: integer("latency_ms").notNull(),
  },
  (t) => [
    index("llm_usage_day_idx").on(t.day),
    index("llm_usage_batch_idx").on(t.batchId),
    index("llm_usage_workspace_day_idx").on(t.workspaceId, t.day),
    enumCheck("llm_usage", t.outcome, "outcome", LLM_USAGE_OUTCOMES),
    check(
      "llm_usage_counts_check",
      sql`${t.inputTokens} >= 0 AND ${t.outputTokens} >= 0 AND ${t.costUsd} >= 0 AND ${t.latencyMs} >= 0`,
    ),
  ],
);
