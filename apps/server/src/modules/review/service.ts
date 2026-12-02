// Review service (M2-17, `.kiro/specs/review/design.md`). Each decision runs in one transaction
// (ADR 0004): the batch row, then the record row, are locked; core `decide` validates the action;
// then the record's status and version move by compare-and-set, an edit's new Proposal and the
// Decision are appended, the batch moves to `reviewed` (every record settled) or back to
// `ready_for_review` (BatchReviewed / a reopen), and one audit event is written. An edit of an
// `auto_approvable` record (session or token) moves it to `needs_review` (M2-19 owner decision,
// #41). A refusal writes nothing. Bulk approve does the same for up to 1,000 records in one transaction, approving only
// `auto_approvable` records at the version the client saw.
import {
  type BatchStatus,
  type BulkVerdict,
  batchStatusAfter,
  bulkApproveVerdict,
  type DecideRefusal,
  decide,
  type EditField,
  type Finding,
  isSettled,
  type RecordLocation,
  type RecordStatus,
  type ReviewAction,
  type StoredField,
  type TargetForm,
  transitionBatch,
} from "@4x35/core";
import {
  type Database,
  type DecisionRow,
  type ProposalRow,
  type RecordRow,
  type ReviewPageQuery,
  storedProposal,
  type WorkspaceRepositories,
  withTx,
} from "@4x35/db";
import type { Caller } from "../../workspaces/caller.js";
import { type EditContext, editContext } from "./context.js";
import { messageVersionOf, reviewPackOf, reviewRepository } from "./repository.js";

export interface DecisionRequest {
  readonly action: ReviewAction;
  readonly proposalVersion: number;
  readonly fields?: readonly EditField[];
}

export type DecisionOutcome =
  | { readonly kind: "missing" }
  | {
      readonly kind: "refused";
      readonly reason: DecideRefusal;
      readonly currentVersion: number;
      readonly currentStatus: RecordStatus;
    }
  | {
      readonly kind: "ok";
      readonly record: RecordRow;
      readonly batch: { readonly id: string; readonly status: BatchStatus };
      readonly decision: DecisionRow;
      readonly proposal: ProposalRow;
    };

/** Whether every record of the batch is settled, and the batch's status after that (in `tx`). */
async function moveBatch(
  repos: WorkspaceRepositories,
  batch: { id: string; status: string },
): Promise<{ from: BatchStatus; to: BatchStatus }> {
  const from = batch.status as BatchStatus;
  const counts = await repos.records.countByStatus(batch.id);
  const allSettled = counts.every((c) => c.n === 0 || isSettled(c.status as RecordStatus));
  const to = batchStatusAfter(from, allSettled);
  if (to !== from) {
    const moved = await repos.batches.transition(batch.id, [from], transitionBatch(from, to));
    if (!moved) throw new Error("review: the locked batch changed status");
  }
  return { from, to };
}

export async function decideOnRecord(
  db: Database,
  caller: Caller,
  recordId: string,
  request: DecisionRequest,
): Promise<DecisionOutcome> {
  return withTx(db, async (tx): Promise<DecisionOutcome> => {
    const { repos, audit } = reviewRepository(caller.workspaceId, tx);
    // Lock order everywhere in review: the batch, then its records (no deadlock with bulk approve).
    const peek = await repos.records.get(recordId);
    if (!peek) return { kind: "missing" };
    const batch = await repos.batches.lock(peek.batchId);
    const record = await repos.records.lock(recordId);
    if (!batch || !record) return { kind: "missing" };
    const current = await repos.proposals.latestByRecord(record.id);
    const settings = (await repos.workspace.get())?.settings;
    const pack = reviewPackOf(batch.packId, batch.packVersion);

    const result = decide({
      record: {
        id: record.id,
        status: record.status as RecordStatus,
        version: record.version,
        originalLines: record.originalLines,
      },
      batch: {
        status: batch.status as BatchStatus,
        createdBy: batch.createdBy,
        form: batch.form as TargetForm,
        messageVersion: messageVersionOf(record.location as RecordLocation),
      },
      proposal: {
        pack: current
          ? { id: current.packId, version: current.packVersion }
          : { id: batch.packId, version: batch.packVersion },
        fields: (current?.fields ?? []) as StoredField[],
        findings: (current?.findings ?? []) as Finding[],
      },
      actor: caller.actor,
      fourEyes: settings?.fourEyes === true,
      placement: pack.placement,
      charset: pack.charset,
      request: {
        action: request.action,
        proposalVersion: request.proposalVersion,
        ...(request.fields === undefined ? {} : { fields: request.fields }),
      },
    });
    if (!result.ok) {
      return {
        kind: "refused",
        reason: result.reason,
        currentVersion: result.currentVersion,
        currentStatus: result.currentStatus,
      };
    }
    // A reviewable record always has a Proposal (pending and proposed records refuse every action).
    if (!current) throw new Error("review: a reviewable record without a Proposal");

    const advanced = await repos.records.advance(record.id, record.version, result.status);
    if (!advanced) throw new Error("review: the locked record changed version");
    let proposal = current;
    if (result.proposal) {
      const stored = storedProposal(result.proposal);
      proposal = await repos.proposals.insert({
        recordId: record.id,
        packId: stored.pack.id,
        packVersion: stored.pack.version,
        fields: [...stored.fields],
        findings: [...stored.findings],
        rejected: [...stored.rejected],
        // An edited Proposal is not classified (a person wrote it); it keeps its place in the queue.
        confidence: null,
        risk: current.risk,
        classification: null,
      });
    }
    const decision = await repos.decisions.insert({
      recordId: record.id,
      proposalId: proposal.id,
      action: result.decision.action,
      fields: result.decision.fields === null ? null : [...result.decision.fields],
      actorId: caller.actor.id,
      actorKind: caller.actor.kind,
    });
    const moved = await moveBatch(repos, batch);
    await audit(caller.actor, "decision.recorded", `record:${record.id}`, {
      batchId: batch.id,
      decisionId: decision.id,
      proposalId: proposal.id,
      action: decision.action,
      from: record.status,
      to: advanced.status,
      version: advanced.version,
      batchFrom: moved.from,
      batchTo: moved.to,
    });
    return {
      kind: "ok",
      record: advanced,
      batch: { id: batch.id, status: moved.to },
      decision,
      proposal,
    };
  });
}

export interface BulkItem {
  readonly id: string;
  readonly proposalVersion: number;
}

export interface BulkItemResult {
  readonly id: string;
  readonly result: BulkVerdict;
  /** The version after approval (`ok`) or the current one (`conflict`, `not_auto_approvable`). */
  readonly version?: number;
}

export type BulkOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "not_in_review"; readonly status: BatchStatus }
  | {
      readonly kind: "ok";
      readonly batch: { readonly id: string; readonly status: BatchStatus };
      readonly results: readonly BulkItemResult[];
    };

export async function bulkApprove(
  db: Database,
  caller: Caller,
  batchId: string,
  items: readonly BulkItem[],
): Promise<BulkOutcome> {
  return withTx(db, async (tx): Promise<BulkOutcome> => {
    const { repos, audit } = reviewRepository(caller.workspaceId, tx);
    const batch = await repos.batches.lock(batchId);
    if (!batch) return { kind: "missing" };
    const status = batch.status as BatchStatus;
    if (status !== "ready_for_review" && status !== "reviewed") {
      return { kind: "not_in_review", status };
    }
    const fourEyes = (await repos.workspace.get())?.settings.fourEyes === true;
    const rows = await repos.records.lockInBatch(
      batch.id,
      items.map((i) => i.id),
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const taken = new Set<string>();
    const results: BulkItemResult[] = items.map((item) => {
      const record = byId.get(item.id);
      let verdict = bulkApproveVerdict({
        record: record
          ? { status: record.status as RecordStatus, version: record.version }
          : undefined,
        proposalVersion: item.proposalVersion,
        actor: caller.actor,
        fourEyes,
        uploader: batch.createdBy,
      });
      // The same id twice: the first approves it, so the second saw a version that is now stale.
      if (verdict === "ok" && taken.has(item.id)) verdict = "conflict";
      if (verdict === "ok") taken.add(item.id);
      if (!record || verdict === "forbidden") return { id: item.id, result: verdict };
      return {
        id: item.id,
        result: verdict,
        version: verdict === "ok" ? record.version + 1 : record.version,
      };
    });

    const approve = [...taken].map((id) => ({ id, version: byId.get(id)?.version ?? -1 }));
    const approved = await repos.records.approveAutoApprovable(approve);
    if (approved.length !== approve.length) throw new Error("review: a locked record changed");
    const proposals = await repos.proposals.latestByRecords(batch.id, approved);
    const proposalOf = new Map(proposals.map((p) => [p.recordId, p.id]));
    await repos.decisions.insertMany(
      batch.id,
      approved.map((recordId) => {
        const proposalId = proposalOf.get(recordId);
        if (!proposalId) throw new Error("review: an auto-approvable record without a Proposal");
        return {
          recordId,
          proposalId,
          action: "approve",
          fields: null,
          actorId: caller.actor.id,
          actorKind: caller.actor.kind,
        };
      }),
    );
    const moved = await moveBatch(repos, batch);
    const count = (v: BulkVerdict) => results.filter((r) => r.result === v).length;
    await audit(caller.actor, "decision.bulk_approved", `batch:${batch.id}`, {
      approved: [...approved].sort(),
      ok: count("ok"),
      conflict: count("conflict"),
      forbidden: count("forbidden"),
      notAutoApprovable: count("not_auto_approvable"),
      batchFrom: moved.from,
      batchTo: moved.to,
    });
    return { kind: "ok", batch: { id: batch.id, status: moved.to }, results };
  });
}

export interface PageRequest extends Omit<ReviewPageQuery, "limit"> {
  readonly limit: number;
}

/** A page of the review queue, or undefined when the batch is not in this workspace. */
export async function recordsPage(
  db: Database,
  caller: Caller,
  batchId: string,
  q: PageRequest,
): Promise<
  | {
      rows: Awaited<ReturnType<WorkspaceRepositories["records"]["page"]>>;
      next: { risk: number; id: string } | null;
    }
  | undefined
> {
  return withTx(db, async (tx) => {
    const { repos } = reviewRepository(caller.workspaceId, tx);
    if (!(await repos.batches.getSummary(batchId))) return undefined;
    const rows = await repos.records.page(batchId, { ...q, limit: q.limit + 1 });
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      rows: page,
      next: rows.length > q.limit && last ? { risk: last.sortRisk, id: last.record.id } : null,
    };
  });
}

/** A record with its latest Proposal and its Decisions, or undefined when it is not here. */
export async function recordDetail(
  db: Database,
  caller: Caller,
  recordId: string,
): Promise<
  | {
      record: RecordRow;
      proposal: ProposalRow | null;
      decisions: DecisionRow[];
      context: EditContext;
    }
  | undefined
> {
  return withTx(db, async (tx) => {
    const { repos } = reviewRepository(caller.workspaceId, tx);
    const record = await repos.records.get(recordId);
    if (!record) return undefined;
    const batch = await repos.batches.get(record.batchId);
    if (!batch) return undefined;
    const pack = reviewPackOf(batch.packId, batch.packVersion);
    return {
      record,
      proposal: (await repos.proposals.latestByRecord(record.id)) ?? null,
      decisions: await repos.decisions.listByRecord(record.id),
      // M2-19: what the record-detail screen validates an edit against while the person types.
      context: editContext({
        form: batch.form as TargetForm,
        messageVersion: messageVersionOf(record.location as RecordLocation),
        placement: pack.placement,
        charset: pack.charset,
      }),
    };
  });
}
