// Upload (M1-07, ADRs 0003/0006): the original bytes and their sha256 are stored in one transaction
// with the `BatchUploaded` event, which is the parse job enqueued in that transaction. A rolled-back
// upload leaves no batch and no job. The same (workspace, sha256, pack, form) returns the existing
// batch (P-upload-dedup): no second batch, no second job, no second set of records.
// M2-01: the upload runs the CSV check (`checkCsv`, pure). An accepted file stores its detected
// encoding, delimiter and EOL; a rejected one (decode error, ambiguous detection, NUL, more than
// 20,000 data rows) is still written, then moved uploaded -> failed(reason) in the same
// transaction, with no parse job.
import { createHash } from "node:crypto";
import { CORE_MINIMAL, type TargetForm, transitionBatch } from "@4x35/core";
import { type BatchRow, type Database, forWorkspace, type Tx, withTx } from "@4x35/db";
import { enqueueInTx } from "../jobs/enqueue.js";
import { checkCsv, formatColumns } from "./csv.js";
import { type BatchUploaded, PARSE_CSV_JOB, PARSE_STEP } from "./parse-csv.job.js";

export interface UploadInput {
  readonly workspaceId: string;
  readonly userId: string;
  readonly bytes: Uint8Array;
  readonly form: TargetForm;
  /** The client's file name (multipart `filename`), stored as sent; purged with the batch. */
  readonly fileName?: string | null;
}

export interface UploadResult {
  readonly batch: BatchRow;
  /** False when the same file, pack and form was uploaded before (the existing batch). */
  readonly created: boolean;
  /** The failure reason when the CSV check rejected the file (this upload or the earlier one). */
  readonly rejected?: string;
}

export interface UploadHooks {
  /** Test seam (AC 6): runs inside the transaction after the batch and job are written. */
  readonly afterInsert?: (tx: Tx, batch: BatchRow) => Promise<void>;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Encoding stored when no encoding could be detected (the column is NOT NULL). */
export const UNKNOWN_ENCODING = "unknown";

export async function ingestUpload(
  db: Database,
  input: UploadInput,
  hooks: UploadHooks = {},
): Promise<UploadResult> {
  const check = checkCsv(input.bytes);
  const format = check.format ? formatColumns(check.format) : undefined;
  return withTx(db, async (tx) => {
    const repos = forWorkspace({ workspaceId: input.workspaceId }, tx);
    const { row, created } = await repos.batches.insertOrGetExisting({
      kind: "master_list",
      format: "csv",
      original: input.bytes,
      sha256: sha256Hex(input.bytes),
      fileName: input.fileName ?? null,
      encoding: format?.encoding ?? UNKNOWN_ENCODING,
      delimiter: format?.delimiter ?? null,
      eol: format?.eol ?? null,
      packId: CORE_MINIMAL.id,
      packVersion: CORE_MINIMAL.version,
      form: input.form,
      createdBy: input.userId,
    });
    if (!check.ok) {
      if (!created) return { batch: row, created, rejected: row.failureReason ?? check.reason };
      const failed = await repos.batches.transition(
        row.id,
        ["uploaded"],
        transitionBatch("uploaded", "failed"),
        { failureReason: check.reason },
      );
      const batch = failed ?? row;
      await hooks.afterInsert?.(tx, batch);
      return { batch, created, rejected: check.reason };
    }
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
