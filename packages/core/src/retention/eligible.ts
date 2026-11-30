/**
 * Retention (ADR 0023, M2-23, `.kiro/specs/retention/`): which batches the daily purge removes.
 *
 * T1: a batch is purged iff `purge_after < now`, it is not locked, and its workspace is not a judge
 * sandbox, or the sandbox protection has ended. A batch already `purged` (a tombstone) is not
 * purged again. The clock is passed in: the core does no I/O.
 */
import type { BatchStatus } from "../state/batch.js";

/** Days an upload and everything derived from it are kept (ADR 0023). */
export const RETENTION_DAYS = 30;

/**
 * Judge sandboxes are protected through 29 Jan 2027 (UTC): the purge skips them while
 * `now < SANDBOX_PROTECTED_UNTIL` and treats them like any other workspace from this instant on.
 */
export const SANDBOX_PROTECTED_UNTIL: Date = new Date("2027-01-30T00:00:00.000Z");

/** The batch fields the rule reads. */
export interface RetentionBatch {
  readonly status: BatchStatus;
  readonly locked: boolean;
  readonly purgeAfter: Date;
}

/** The workspace fields the rule reads. */
export interface RetentionWorkspace {
  readonly isSandbox: boolean;
}

/** True while `now` is inside the judge-sandbox protection window. */
export function sandboxProtected(now: Date): boolean {
  return now.getTime() < SANDBOX_PROTECTED_UNTIL.getTime();
}

/** T1: true when the purge must remove `batch` at `now`. */
export function isPurgeEligible(
  batch: RetentionBatch,
  workspace: RetentionWorkspace,
  now: Date,
): boolean {
  if (batch.status === "purged") return false;
  if (batch.locked) return false;
  if (!(batch.purgeAfter.getTime() < now.getTime())) return false;
  if (workspace.isSandbox && sandboxProtected(now)) return false;
  return true;
}

/** Rows older than this instant are past retention (`llm_cache`, M2-14): `now` − 30 days. */
export function retentionCutoff(now: Date): Date {
  return new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
}
