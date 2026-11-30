// Per-workspace daily row quota (M1-08 scope 5). `workspaces.settings.quotas.rowsPerDay` (default
// 100,000) bounds the data rows a workspace uploads per UTC day, counted as the records of its
// batches created since 00:00 UTC (failed batches do not count). The upload route refuses a new
// file once the day's rows reach the quota (429, `Retry-After` to midnight UTC); the parse job fails
// a batch whose rows would pass it (`quota.rows_per_day`).
import { type Executor, forWorkspace } from "@4x35/db";

export const DEFAULT_ROWS_PER_DAY = 100_000;
export const QUOTA_KEY = "rowsPerDay";
export const QUOTA_REASON = "quota.rows_per_day";
export const QUOTA_REACHED =
  "This workspace has uploaded its rows for today. Uploads open again at 00:00 UTC.";

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Whole seconds until the next 00:00 UTC (at least 1). */
export function secondsToUtcMidnight(now: Date): number {
  const next = startOfUtcDay(now).getTime() + 86_400_000;
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

export interface QuotaState {
  readonly limit: number;
  readonly used: number;
}

/** The workspace's quota and the rows it has used today. */
export async function rowQuota(
  db: Executor,
  workspaceId: string,
  now: Date = new Date(),
): Promise<QuotaState> {
  const repos = forWorkspace({ workspaceId }, db);
  const ws = await repos.workspace.get();
  const configured = ws?.settings.quotas?.[QUOTA_KEY];
  const limit =
    typeof configured === "number" && Number.isInteger(configured) && configured >= 0
      ? configured
      : DEFAULT_ROWS_PER_DAY;
  const used = await repos.batches.recordsSince(startOfUtcDay(now));
  return { limit, used };
}
