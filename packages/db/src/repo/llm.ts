// Global LLM repository (M2-14, ADR 0014). Two kinds of global access, neither holds workspace data:
//   cache   the read-through `llm_cache`, keyed by (record hash, prompt version, model)
//   spend   today's total cost across every workspace, a single number for the daily spend cap
// Per-workspace usage rows are written and read through `forWorkspace(...).llmUsage`.
import { and, eq, sql } from "drizzle-orm";
import { llmCache, llmUsage } from "../schema/index.js";
import type { Executor } from "./types.js";

export interface LlmCacheKey {
  readonly recordHash: string;
  readonly promptVersion: string;
  readonly model: string;
}

export interface LlmCacheEntry extends LlmCacheKey {
  readonly response: unknown;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
}

export interface LlmRepository {
  readonly cache: {
    get(key: LlmCacheKey): Promise<(LlmCacheEntry & { at: Date }) | undefined>;
    /** Inserts the entry; an existing entry for the key is kept (the first response wins). */
    put(entry: LlmCacheEntry): Promise<void>;
  };
  /** Total `cost_usd` recorded on `day` (UTC, `YYYY-MM-DD`) across all workspaces. */
  spentOn(day: string): Promise<number>;
}

export function llmRepository(db: Executor): LlmRepository {
  return {
    cache: {
      get: async (key) => {
        const [row] = await db
          .select()
          .from(llmCache)
          .where(
            and(
              eq(llmCache.recordHash, key.recordHash),
              eq(llmCache.promptVersion, key.promptVersion),
              eq(llmCache.model, key.model),
            ),
          );
        return row;
      },
      put: async (entry) => {
        await db
          .insert(llmCache)
          .values({
            recordHash: entry.recordHash,
            promptVersion: entry.promptVersion,
            model: entry.model,
            response: entry.response,
            inputTokens: entry.inputTokens,
            outputTokens: entry.outputTokens,
            costUsd: entry.costUsd,
          })
          .onConflictDoNothing();
      },
    },
    spentOn: async (day) => {
      const [row] = await db
        .select({ total: sql<number>`coalesce(sum(${llmUsage.costUsd}), 0)`.mapWith(Number) })
        .from(llmUsage)
        .where(eq(llmUsage.day, day));
      return row?.total ?? 0;
    },
  };
}
