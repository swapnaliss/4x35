// Country-only structuring job (M1-07). One chunk of ≤ 200 records per job, keyed
// (batch, core-minimal@0.1.0, structure, chunk). The batch row is locked first, so chunks of one
// batch run one at a time; only records still `pending` get a Proposal, so a replay writes nothing.
// The chunk that leaves no `pending` record moves the batch to `ready_for_review`.
import { randomUUID } from "node:crypto";
import {
  CORE_MINIMAL,
  checkCoreMinimal,
  proposeCountry,
  type TargetForm,
  transitionBatch,
  transitionRecord,
} from "@4x35/core";
import { forWorkspace, proposalToRow, storedProposal, type Tx } from "@4x35/db";
import { z } from "zod";
import { defineJob } from "../jobs/registry.js";

export const STRUCTURE_COUNTRY_JOB = "structuring.country";
export const STRUCTURE_STEP = "structure";

export const StructureChunk = z.object({
  workspaceId: z.uuid(),
  batchId: z.uuid(),
  recordIds: z.array(z.uuid()).min(1).max(200),
});
export type StructureChunk = z.infer<typeof StructureChunk>;

export async function structureChunk(tx: Tx, chunk: StructureChunk): Promise<void> {
  const repos = forWorkspace({ workspaceId: chunk.workspaceId }, tx);
  const batch = await repos.batches.lock(chunk.batchId);
  if (!batch || batch.status !== "structuring") return;
  const form = batch.form as TargetForm;

  for (const record of await repos.records.lockPending(chunk.batchId, chunk.recordIds)) {
    const { proposal } = proposeCountry(
      { id: record.id, originalLines: record.originalLines },
      CORE_MINIMAL,
    );
    await repos.proposals.insert(
      proposalToRow({
        id: randomUUID(),
        stored: storedProposal(proposal),
        confidence: null,
        createdAt: new Date(),
      }),
    );
    const findings = checkCoreMinimal(proposal.fields, form);
    const proposed = transitionRecord("pending", "proposed");
    const next =
      findings.length > 0 || proposal.findings.length > 0 || proposal.rejected.length > 0
        ? transitionRecord(proposed, "needs_review")
        : transitionRecord(proposed, "auto_approvable");
    await repos.records.setStatus(record.id, next);
  }

  const pending =
    (await repos.records.countByStatus(chunk.batchId)).find((r) => r.status === "pending")?.n ?? 0;
  if (pending === 0) {
    await repos.batches.transition(
      chunk.batchId,
      ["structuring"],
      transitionBatch("structuring", "ready_for_review"),
    );
  }
}

export const structureCountryJob = defineJob({
  kind: STRUCTURE_COUNTRY_JOB,
  schema: StructureChunk,
  handler: ({ tx, payload }) => structureChunk(tx, payload),
});
