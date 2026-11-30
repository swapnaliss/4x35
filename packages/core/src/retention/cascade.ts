/**
 * The purge cascade as a pure model (M2-23 T2/T3, `.kiro/specs/retention/design.md`). The server's
 * purge (`apps/server/src/modules/retention/`) does the same in Postgres, in one transaction per
 * batch; the integration test checks it against the same rule.
 *
 * Purging a batch removes every row that references it (exports, pre-flight runs, payment-file
 * links on either side, decisions and proposals of its records, its records) and turns the batch
 * into a tombstone: status `purged`, no bytes, no column map, no file name; `sha256` stays.
 */
import type { BatchStatus } from "../state/batch.js";
import { isPurgeEligible } from "./eligible.js";

/** Rows deleted by one batch purge, per table. Counts only: this is what the audit event hashes. */
export interface PurgeCounts {
  readonly exports: number;
  readonly preflightRuns: number;
  readonly paymentFileLinks: number;
  readonly decisions: number;
  readonly proposals: number;
  readonly records: number;
}

export interface ModelBatch {
  readonly id: string;
  readonly workspaceId: string;
  readonly status: BatchStatus;
  readonly locked: boolean;
  readonly purgeAfter: Date;
  readonly sha256: string;
  /** Byte length of `original` (the bytes themselves do not matter to the rule). */
  readonly originalBytes: number;
  readonly columnMap: Readonly<Record<string, string>> | null;
  readonly fileName: string | null;
}

export interface RetentionModel {
  readonly workspaces: readonly { readonly id: string; readonly isSandbox: boolean }[];
  readonly batches: readonly ModelBatch[];
  readonly records: readonly { readonly id: string; readonly batchId: string }[];
  readonly proposals: readonly { readonly id: string; readonly recordId: string }[];
  readonly decisions: readonly {
    readonly id: string;
    readonly recordId: string;
    readonly proposalId: string;
  }[];
  readonly paymentFileLinks: readonly {
    readonly id: string;
    readonly paymentBatchId: string;
    readonly masterRecordId: string | null;
  }[];
  readonly preflightRuns: readonly { readonly id: string; readonly batchId: string }[];
  readonly exports: readonly { readonly id: string; readonly batchId: string }[];
}

export const NO_PURGE: PurgeCounts = Object.freeze({
  exports: 0,
  preflightRuns: 0,
  paymentFileLinks: 0,
  decisions: 0,
  proposals: 0,
  records: 0,
});

/** Purges one batch of the model: the rows that reference it go, the batch becomes a tombstone. */
export function purgeBatch(
  model: RetentionModel,
  batchId: string,
): { readonly model: RetentionModel; readonly counts: PurgeCounts } {
  const batch = model.batches.find((b) => b.id === batchId);
  if (!batch || batch.status === "purged") return { model, counts: NO_PURGE };
  const recordIds = new Set(model.records.filter((r) => r.batchId === batchId).map((r) => r.id));
  const proposalIds = new Set(
    model.proposals.filter((p) => recordIds.has(p.recordId)).map((p) => p.id),
  );
  const decisionGone = (d: RetentionModel["decisions"][number]) =>
    recordIds.has(d.recordId) || proposalIds.has(d.proposalId);
  const linkGone = (l: RetentionModel["paymentFileLinks"][number]) =>
    l.paymentBatchId === batchId || (l.masterRecordId !== null && recordIds.has(l.masterRecordId));
  const counts: PurgeCounts = {
    exports: model.exports.filter((e) => e.batchId === batchId).length,
    preflightRuns: model.preflightRuns.filter((p) => p.batchId === batchId).length,
    paymentFileLinks: model.paymentFileLinks.filter(linkGone).length,
    decisions: model.decisions.filter(decisionGone).length,
    proposals: proposalIds.size,
    records: recordIds.size,
  };
  const tombstone: ModelBatch = {
    ...batch,
    status: "purged",
    originalBytes: 0,
    columnMap: null,
    fileName: null,
  };
  return {
    counts,
    model: {
      workspaces: model.workspaces,
      batches: model.batches.map((b) => (b.id === batchId ? tombstone : b)),
      records: model.records.filter((r) => !recordIds.has(r.id)),
      proposals: model.proposals.filter((p) => !proposalIds.has(p.id)),
      decisions: model.decisions.filter((d) => !decisionGone(d)),
      paymentFileLinks: model.paymentFileLinks.filter((l) => !linkGone(l)),
      preflightRuns: model.preflightRuns.filter((p) => p.batchId !== batchId),
      exports: model.exports.filter((e) => e.batchId !== batchId),
    },
  };
}

/** The ids of the model's batches that are purge-eligible at `now` (T1), in model order. */
export function eligibleBatchIds(model: RetentionModel, now: Date): string[] {
  const sandbox = new Map(model.workspaces.map((w) => [w.id, w.isSandbox]));
  return model.batches
    .filter((b) => isPurgeEligible(b, { isSandbox: sandbox.get(b.workspaceId) ?? false }, now))
    .map((b) => b.id);
}

/** One daily run: purges every eligible batch at `now`. */
export function purgeAll(model: RetentionModel, now: Date): RetentionModel {
  let m = model;
  for (const id of eligibleBatchIds(model, now)) m = purgeBatch(m, id).model;
  return m;
}
