// Retention data access for the purge job (M2-23, `.kiro/specs/retention/design.md`). Every query is
// in the repository layer (`@4x35/db` `retentionScan` / `retentionPurge`); this module binds them to
// one transaction and adds the `batch.purged` audit event with the explicit system actor.
import type { PurgeCounts } from "@4x35/core";
import {
  type Executor,
  type PurgeCandidate,
  type RetentionPurge,
  type RetentionScan,
  retentionPurge,
  retentionScan,
} from "@4x35/db";
import { recordAudit } from "../../audit/record.js";

export type { PurgeCandidate };

export interface BatchPurgeRepository extends RetentionPurge {
  /**
   * Writes `batch.purged` (actor kind `system`, no actor id, subject `batch:<id>`). The data hashed
   * into `data_hash` is the batch's SHA-256 and the row counts: never an address, a file name or
   * the bytes.
   */
  auditPurged(batchId: string, data: { sha256: string; counts: PurgeCounts }): Promise<void>;
}

export interface RetentionRepository extends RetentionScan {
  /** The purge statements for one workspace's batches, in this transaction. */
  batchPurge(workspaceId: string): BatchPurgeRepository;
}

export function retentionRepository(tx: Executor): RetentionRepository {
  const scan = retentionScan(tx);
  return {
    expired: scan.expired,
    pruneLlmCache: scan.pruneLlmCache,
    batchPurge: (workspaceId) => ({
      ...retentionPurge({ workspaceId }, tx),
      auditPurged: async (batchId, { sha256, counts }) => {
        await recordAudit(tx, {
          workspaceId,
          actor: null,
          actorKind: "system",
          action: "batch.purged",
          subject: `batch:${batchId}`,
          data: { sha256, ...counts },
        });
      },
    }),
  };
}
