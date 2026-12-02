// Export data access (M2-22): everything goes through the workspace-scoped repositories
// (`forWorkspace`); the module reads batches, records, proposals, decisions and pre-flight runs and
// writes only `exports` rows and audit events. Exports are new rows, never updated (architecture §7).
import {
  type BatchRow,
  type DecisionRow,
  type Executor,
  type ExportRow,
  forWorkspace,
  type PreflightRunRow,
  type ProposalRow,
  type RecordRow,
  type WorkspaceRepositories,
} from "@4x35/db";
import { type AuditData, recordAudit } from "../../audit/record.js";
import type { Actor } from "../../workspaces/caller.js";

export interface ExportRepository {
  readonly repos: WorkspaceRepositories;
  batch(id: string, lock?: boolean): Promise<BatchRow | undefined>;
  records(batchId: string): Promise<RecordRow[]>;
  /** The newest Proposal of each record (an edit writes a new one), by record id. */
  latestProposals(batchId: string, ids: readonly string[]): Promise<Map<string, ProposalRow>>;
  /** The newest decision of each record, by record id. */
  latestDecisions(ids: readonly string[]): Promise<Map<string, DecisionRow>>;
  /** The batch's newest pre-flight run with its results, or undefined. */
  latestRun(batchId: string): Promise<PreflightRunRow | undefined>;
  audit(
    actor: Actor,
    action: "export.created" | "export.downloaded",
    subject: string,
    data: AuditData,
  ): Promise<void>;
  insert(rows: Parameters<WorkspaceRepositories["exports"]["insert"]>[0][]): Promise<ExportRow[]>;
}

export function exportRepository(workspaceId: string, tx: Executor): ExportRepository {
  const repos = forWorkspace({ workspaceId }, tx);
  return {
    repos,
    batch: (id, lock = false) => (lock ? repos.batches.lock(id) : repos.batches.get(id)),
    records: (batchId) => repos.records.listByBatch(batchId),
    latestProposals: async (batchId, ids) =>
      new Map(
        (ids.length === 0 ? [] : await repos.proposals.latestByRecords(batchId, ids)).map((p) => [
          p.recordId,
          p,
        ]),
      ),
    latestDecisions: async (ids) => {
      const out = new Map<string, DecisionRow>();
      for (const id of ids) {
        const rows = await repos.decisions.listByRecord(id);
        const last = rows.reduce<DecisionRow | undefined>(
          (a, d) => (a === undefined || d.at.getTime() >= a.at.getTime() ? d : a),
          undefined,
        );
        if (last) out.set(id, last);
      }
      return out;
    },
    latestRun: async (batchId) => {
      const [newest] = await repos.preflightRuns.summariesByBatch(batchId);
      return newest ? repos.preflightRuns.get(newest.id) : undefined;
    },
    audit: async (actor, action, subject, data) => {
      await recordAudit(tx, {
        workspaceId,
        actor: actor.id,
        actorKind: actor.kind,
        action,
        subject,
        data,
      });
    },
    insert: async (rows) => {
      const out: ExportRow[] = [];
      for (const r of rows) out.push(await repos.exports.insert(r));
      return out;
    },
  };
}
