/**
 * Spend caps and usage records (M2-14, ADR 0014, R9: LLM ≤ $10/month).
 *
 * Checked before every provider call (a cache hit costs nothing and is not capped):
 * - the per-batch token cap `LLM_BATCH_TOKEN_CAP`: input plus output tokens already recorded for
 *   the batch;
 * - the daily spend cap `LLM_DAILY_SPEND_CAP_USD`: cost recorded today (UTC) across all workspaces.
 * A reached cap skips the call; the record goes to review with its deterministic partial. Calls in
 * flight at the same time each see the totals from before them, so the cap can be passed by at
 * most the stage's concurrency times one call.
 *
 * Every call and every cache hit is recorded as one usage row (ids and numbers only).
 */

export interface LlmCaps {
  readonly batchTokenCap: number;
  readonly dailySpendCapUsd: number;
}

export type CapReason = "cap.batch_tokens" | "cap.daily_spend";

/** One `llm_usage` row as the stage records it: no content. */
export interface UsageRow {
  readonly batchId: string | null;
  /** UTC day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly cacheHit: boolean;
  readonly outcome: "ok" | "cache_hit" | "timeout" | "provider_error" | "invalid_response";
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly latencyMs: number;
}

/** The usage port: the server implements it on `llm_usage`, tests on memory. */
export interface LlmUsageStore {
  record(row: UsageRow): Promise<void>;
  /** Input plus output tokens recorded for the batch. */
  batchTokens(batchId: string): Promise<number>;
  /** Cost recorded on the UTC day across all workspaces. */
  spentOn(day: string): Promise<number>;
}

/** `YYYY-MM-DD` of the instant in UTC. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** Reads both caps from the environment; throws naming the keys (never their values). */
export function capsFromEnv(env: Readonly<Record<string, string | undefined>>): LlmCaps {
  const bad: string[] = [];
  const num = (key: string, integer: boolean): number => {
    const raw = env[key];
    const n = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(n) || n <= 0 || (integer && !Number.isInteger(n))) bad.push(key);
    return n;
  };
  const batchTokenCap = num("LLM_BATCH_TOKEN_CAP", true);
  const dailySpendCapUsd = num("LLM_DAILY_SPEND_CAP_USD", false);
  if (bad.length > 0) {
    throw new Error(`invalid environment: ${bad.join(", ")} must be set to a positive number`);
  }
  return { batchTokenCap, dailySpendCapUsd };
}

/** The cap a call would pass, or null when the call may go ahead. */
export async function capReached(
  caps: LlmCaps,
  usage: Pick<LlmUsageStore, "batchTokens" | "spentOn">,
  at: { readonly batchId: string | null; readonly day: string },
): Promise<CapReason | null> {
  if (at.batchId !== null && (await usage.batchTokens(at.batchId)) >= caps.batchTokenCap) {
    return "cap.batch_tokens";
  }
  if ((await usage.spentOn(at.day)) >= caps.dailySpendCapUsd) return "cap.daily_spend";
  return null;
}

/** An in-memory usage store (tests and the recorder). */
export function memoryUsage(): LlmUsageStore & { readonly rows: UsageRow[] } {
  const rows: UsageRow[] = [];
  return {
    rows,
    record: async (row) => {
      rows.push(row);
    },
    batchTokens: async (batchId) =>
      rows
        .filter((r) => r.batchId === batchId)
        .reduce((n, r) => n + r.inputTokens + r.outputTokens, 0),
    spentOn: async (day) => rows.filter((r) => r.day === day).reduce((n, r) => n + r.costUsd, 0),
  };
}
