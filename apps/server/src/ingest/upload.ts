// Upload (M1-07, ADRs 0003/0006): the original bytes and their sha256 are stored in one transaction
// with the `BatchUploaded` event, which is the parse job enqueued in that transaction. A rolled-back
// upload leaves no batch and no job. The same (workspace, sha256, pack, form) returns the existing
// batch (P-upload-dedup): no second batch, no second job, no second set of records.
import { createHash } from "node:crypto";
import { CORE_MINIMAL, type TargetForm } from "@4x35/core";
import { type BatchRow, type Database, forWorkspace, type Tx, withTx } from "@4x35/db";
import { enqueueInTx } from "../jobs/enqueue.js";
import { type BatchUploaded, PARSE_CSV_JOB, PARSE_STEP } from "./parse-csv.job.js";

export interface UploadInput {
  readonly workspaceId: string;
  readonly userId: string;
  readonly bytes: Uint8Array;
  readonly form: TargetForm;
}

export interface UploadResult {
  readonly batch: BatchRow;
  /** False when the same file, pack and form was uploaded before (the existing batch). */
  readonly created: boolean;
}

export interface UploadHooks {
  /** Test seam (AC 6): runs inside the transaction after the batch and job are written. */
  readonly afterInsert?: (tx: Tx, batch: BatchRow) => Promise<void>;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function ingestUpload(
  db: Database,
  input: UploadInput,
  hooks: UploadHooks = {},
): Promise<UploadResult> {
  return withTx(db, async (tx) => {
    const repos = forWorkspace({ workspaceId: input.workspaceId }, tx);
    const { row, created } = await repos.batches.insertOrGetExisting({
      kind: "master_list",
      format: "csv",
      original: input.bytes,
      sha256: sha256Hex(input.bytes),
      encoding: "utf-8",
      packId: CORE_MINIMAL.id,
      packVersion: CORE_MINIMAL.version,
      form: input.form,
      createdBy: input.userId,
    });
    if (created) {
      const event: BatchUploaded = {
        type: "BatchUploaded",
        workspaceId: input.workspaceId,
        batchId: row.id,
      };
      await enqueueInTx(tx, PARSE_CSV_JOB, event, {
        batchId: row.id,
        packRef: `${CORE_MINIMAL.id}@${CORE_MINIMAL.version}`,
        step: PARSE_STEP,
        chunk: 0,
      });
      await hooks.afterInsert?.(tx, row);
    }
    return { batch: row, created };
  });
}
