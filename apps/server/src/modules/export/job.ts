// The `export.build` job (M2-22): an export of a batch of more than 500 records, enqueued in the
// request's transaction with key (batch, pack, `export.<setId>`, 0). It runs the same build as the
// request; a replay finds the set already written and does nothing (idempotent by set id).
import { forWorkspace } from "@4x35/db";
import { z } from "zod";
import { defineJob } from "../../jobs/registry.js";
import { EXPORT_JOB, runExport } from "./service.js";

export const ExportJobPayload = z.object({
  workspaceId: z.uuid(),
  batchId: z.uuid(),
  setId: z.uuid(),
  actor: z.object({ kind: z.enum(["session", "token"]), id: z.uuid() }),
  confirmSignature: z.boolean(),
  newMsgId: z.boolean(),
});
export type ExportJobPayload = z.infer<typeof ExportJobPayload>;

/** Runs one export job's payload (also the in-process entry point of the integration test). */
export async function exportBuild(
  tx: Parameters<typeof runExport>[0],
  payload: ExportJobPayload,
): Promise<void> {
  const done = await forWorkspace({ workspaceId: payload.workspaceId }, tx).exports.listBySet(
    payload.setId,
  );
  if (done.length > 0) return;
  await runExport(
    tx,
    { workspaceId: payload.workspaceId, actor: payload.actor },
    payload.batchId,
    payload.setId,
    { confirmSignature: payload.confirmSignature, newMsgId: payload.newMsgId },
  );
}

export const exportJob = defineJob({
  kind: EXPORT_JOB,
  schema: ExportJobPayload,
  handler: ({ tx, payload }) => exportBuild(tx, payload),
});
