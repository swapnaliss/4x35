// Upload (M1-07, ADRs 0003/0006): the original bytes and their sha256 are stored in one transaction
// with the `BatchUploaded` event, which is the parse job enqueued in that transaction. A rolled-back
// upload leaves no batch and no job. The same (workspace, sha256, pack, form) returns the existing
// batch (P-upload-dedup): no second batch, no second job, no second set of records.
// M2-01: the upload runs the CSV check (`checkCsv`, pure). An accepted file stores its detected
// encoding, delimiter and EOL; a rejected one (decode error, ambiguous detection, NUL, more than
// 20,000 data rows) is still written, then moved uploaded -> failed(reason) in the same
// transaction, with no parse job.
// M1-08: the check runs in the resource-limited parse worker (`parse-worker.ts`), never on the event
// loop; a file that passes the workspace's daily row quota fails with `quota.rows_per_day`; and the
// upload writes its audit event (`batch.uploaded`) in the same transaction.
// M2-03: a pain.001 upload (`format: "pain001"`) runs `readPain001` in the same worker instead and
// becomes a `payment_file` batch (encoding `utf-8`, the file's EOL, no delimiter) whose parse job is
// `ingest.parse-pain001`; a rejected file (non-UTF-8 declaration, not well-formed, other version,
// no party with a `PstlAdr`) is written and failed exactly like a rejected CSV.
import { createHash } from "node:crypto";
import { CORE_MINIMAL, type TargetForm, transitionBatch } from "@4x35/core";
import { type BatchRow, type Database, forWorkspace, type Tx, withTx } from "@4x35/db";
import { recordAudit } from "../audit/record.js";
import { enqueueInTx } from "../jobs/enqueue.js";
import { QUOTA_REASON, rowQuota } from "../security/quota.js";
import { formatColumns } from "./csv.js";
import { type BatchUploaded, PARSE_CSV_JOB, PARSE_STEP } from "./parse-csv.job.js";
import { PARSE_PAIN001_JOB } from "./parse-pain001.job.js";
import { checkCsvInWorker, checkPain001InWorker } from "./parse-worker.js";

export interface UploadInput {
  readonly workspaceId: string;
  readonly userId: string;
  readonly bytes: Uint8Array;
  readonly form: TargetForm;
  /** The client's file name (multipart `filename`), stored as sent; purged with the batch. */
  readonly fileName?: string | null;
  /** The guard's sniffed kind (M2-03); CSV when absent. */
  readonly format?: "csv" | "pain001";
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

interface Checked {
  readonly verdict: { ok: true; rows: number } | { ok: false; reason: string };
  readonly columns: { encoding: string; delimiter: string | null; eol: string | null };
}

async function checkCsv(bytes: Uint8Array): Promise<Checked> {
  const v = await checkCsvInWorker(bytes);
  const format = v.format ? formatColumns(v.format) : undefined;
  return {
    verdict: v.ok ? { ok: true, rows: v.rows } : { ok: false, reason: v.reason },
    columns: {
      encoding: format?.encoding ?? UNKNOWN_ENCODING,
      delimiter: format?.delimiter ?? null,
      eol: format?.eol ?? null,
    },
  };
}

async function checkPain001(bytes: Uint8Array): Promise<Checked> {
  const v = await checkPain001InWorker(bytes);
  return {
    verdict: v.ok ? { ok: true, rows: v.parties } : { ok: false, reason: v.reason },
    columns: { encoding: "utf-8", delimiter: null, eol: v.ok ? v.eol : null },
  };
}

export async function ingestUpload(
  db: Database,
  input: UploadInput,
  hooks: UploadHooks = {},
): Promise<UploadResult> {
  const pain001 = input.format === "pain001";
  const { verdict, columns } = pain001
    ? await checkPain001(input.bytes)
    : await checkCsv(input.bytes);
  return withTx(db, async (tx) => {
    const repos = forWorkspace({ workspaceId: input.workspaceId }, tx);
    let check: { ok: true } | { ok: false; reason: string } = verdict.ok ? { ok: true } : verdict;
    if (verdict.ok) {
      const quota = await rowQuota(tx, input.workspaceId);
      if (quota.used + verdict.rows > quota.limit) check = { ok: false, reason: QUOTA_REASON };
    }
    const { row, created } = await repos.batches.insertOrGetExisting({
      kind: pain001 ? "payment_file" : "master_list",
      format: pain001 ? "pain001" : "csv",
      original: input.bytes,
      sha256: sha256Hex(input.bytes),
      fileName: input.fileName ?? null,
      ...columns,
      packId: CORE_MINIMAL.id,
      packVersion: CORE_MINIMAL.version,
      form: input.form,
      createdBy: input.userId,
    });
    // One audit event per upload, new, duplicate or rejected, in the upload's transaction: ids, the
    // hash and the size only, never the file name or its content.
    await recordAudit(tx, {
      workspaceId: input.workspaceId,
      actor: input.userId,
      actorKind: "session",
      action: "batch.uploaded",
      subject: `batch:${row.id}`,
      data: {
        sha256: row.sha256,
        size: input.bytes.byteLength,
        form: input.form,
        duplicate: !created,
        rejected: check.ok ? null : check.reason,
      },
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
      await enqueueInTx(tx, pain001 ? PARSE_PAIN001_JOB : PARSE_CSV_JOB, event, {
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
