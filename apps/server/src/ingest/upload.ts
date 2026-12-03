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
// M2-04: an MT101 upload (`format: "mt101"`) runs the MT101 check in the same worker and becomes a
// `payment_file` batch (encoding `utf-8`, or `unknown` on a decode error; its EOL, kept on a
// `rows.limit` failure) whose parse job is `ingest.parse-mt101`; the same reject path applies.
// M2-02: an XLSX upload (`format: "xlsx"`) reads the default sheet in the same worker and becomes a
// `master_list` batch (encoding `utf-8`, no delimiter or EOL) whose parse job is `ingest.parse-xlsx`.
// M2-05: `mapping: "review"` keeps a CSV or XLSX batch `uploaded` (column_map `{"@mapping":
// "pending"}`, no parse job) until the mapping screen confirms its columns, pack and form.
import { createHash } from "node:crypto";
import { CORE_MINIMAL, type TargetForm, transitionBatch } from "@4x35/core";
import { type BatchRow, type Database, forWorkspace, type Tx, withTx } from "@4x35/db";
import { recordAudit } from "../audit/record.js";
import { enqueueInTx } from "../jobs/enqueue.js";
import { MAPPING_KEY } from "../modules/ingest/mapping/confirm.js";
import { QUOTA_REASON, rowQuota } from "../security/quota.js";
import { formatColumns } from "./csv.js";
import { eolColumn, MT101_ENCODING } from "./mt101.js";
import { type BatchUploaded, PARSE_CSV_JOB, PARSE_STEP } from "./parse-csv.job.js";
import { PARSE_MT101_JOB } from "./parse-mt101.job.js";
import { PARSE_PAIN001_JOB } from "./parse-pain001.job.js";
import {
  checkCsvInWorker,
  checkMt101InWorker,
  checkPain001InWorker,
  checkXlsxInWorker,
} from "./parse-worker.js";
import { PARSE_XLSX_JOB } from "./parse-xlsx.job.js";
import { XLSX_ENCODING } from "./xlsx.js";

/** The upload formats: CSV (M1-07, M2-01), pain.001 (M2-03), MT101 (M2-04), XLSX (M2-02). */
export type IngestFormat = "csv" | "pain001" | "mt101" | "xlsx";

export interface UploadInput {
  readonly workspaceId: string;
  /** The batch's creator: the session's user, or the issuer of the token that uploads (M3-01). */
  readonly userId: string;
  /** Who the audit event names (M3-01). Default: the session user `userId`. */
  readonly actor?: { readonly kind: "session" | "token"; readonly id: string };
  readonly bytes: Uint8Array;
  readonly form: TargetForm;
  /** The client's file name (multipart `filename`), stored as sent; purged with the batch. */
  readonly fileName?: string | null;
  /** The guard's sniffed kind (M2-03, M2-04); CSV when absent. */
  readonly format?: IngestFormat;
  /**
   * M2-05: `review` keeps a CSV or XLSX batch `uploaded` with no parse job until its column map is
   * confirmed (`PUT …/mapping`); `auto` (default) enqueues the parse job now with the M1-07 header
   * map. Payment files are always `auto`: the format fixes their mapping.
   */
  readonly mapping?: UploadMapping;
}

export const UPLOAD_MAPPINGS = ["auto", "review"] as const;
export type UploadMapping = (typeof UPLOAD_MAPPINGS)[number];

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

async function checkMt101(bytes: Uint8Array): Promise<Checked> {
  const v = await checkMt101InWorker(bytes);
  const undecoded = !v.ok && v.reason === "mt101.decode_error";
  return {
    verdict: v.ok ? { ok: true, rows: v.rows } : { ok: false, reason: v.reason },
    columns: {
      encoding: undecoded ? UNKNOWN_ENCODING : MT101_ENCODING,
      delimiter: null,
      eol: v.eol ? eolColumn(v.eol) : null,
    },
  };
}

async function checkXlsx(bytes: Uint8Array): Promise<Checked> {
  const v = await checkXlsxInWorker(bytes);
  return {
    verdict: v.ok ? { ok: true, rows: v.rows } : { ok: false, reason: v.reason },
    columns: { encoding: XLSX_ENCODING, delimiter: null, eol: null },
  };
}

/** Each format's check, batch kind and parse job. */
const FORMATS: Readonly<
  Record<
    IngestFormat,
    {
      readonly check: (bytes: Uint8Array) => Promise<Checked>;
      readonly kind: "master_list" | "payment_file";
      readonly job: string;
    }
  >
> = {
  csv: { check: checkCsv, kind: "master_list", job: PARSE_CSV_JOB },
  pain001: { check: checkPain001, kind: "payment_file", job: PARSE_PAIN001_JOB },
  mt101: { check: checkMt101, kind: "payment_file", job: PARSE_MT101_JOB },
  xlsx: { check: checkXlsx, kind: "master_list", job: PARSE_XLSX_JOB },
};

/** The format check of an upload (in the parse worker), run before its transaction. */
export type UploadCheck = Checked;

/** Runs the upload's format check in the resource-limited parse worker (outside any transaction). */
export function checkUpload(input: Pick<UploadInput, "bytes" | "format">): Promise<UploadCheck> {
  return FORMATS[input.format ?? "csv"].check(input.bytes);
}

export async function ingestUpload(
  db: Database,
  input: UploadInput,
  hooks: UploadHooks = {},
): Promise<UploadResult> {
  const checked = await checkUpload(input);
  return withTx(db, (tx) => writeUpload(tx, input, checked, hooks));
}

/**
 * The upload's writes in `tx` (M3-09: the sandbox seed writes its uploads inside the reset's
 * transaction): the batch, its audit event, then the parse job or the failure.
 */
export async function writeUpload(
  tx: Tx,
  input: UploadInput,
  checked: UploadCheck,
  hooks: UploadHooks = {},
): Promise<UploadResult> {
  const format = input.format ?? "csv";
  const spec = FORMATS[format];
  const review = input.mapping === "review" && spec.kind === "master_list";
  const { verdict, columns } = checked;
  const repos = forWorkspace({ workspaceId: input.workspaceId }, tx);
  let check: { ok: true } | { ok: false; reason: string } = verdict.ok ? { ok: true } : verdict;
  if (verdict.ok) {
    const quota = await rowQuota(tx, input.workspaceId);
    if (quota.used + verdict.rows > quota.limit) check = { ok: false, reason: QUOTA_REASON };
  }
  const { row, created } = await repos.batches.insertOrGetExisting({
    kind: spec.kind,
    format,
    original: input.bytes,
    sha256: sha256Hex(input.bytes),
    fileName: input.fileName ?? null,
    ...columns,
    packId: CORE_MINIMAL.id,
    packVersion: CORE_MINIMAL.version,
    form: input.form,
    ...(review ? { columnMap: { [MAPPING_KEY]: "pending" } } : {}),
    createdBy: input.userId,
  });
  // One audit event per upload, new, duplicate or rejected, in the upload's transaction: ids, the
  // hash and the size only, never the file name or its content.
  await recordAudit(tx, {
    workspaceId: input.workspaceId,
    actor: input.actor?.id ?? input.userId,
    actorKind: input.actor?.kind ?? "session",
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
  if (created && review) {
    // Awaiting its column map: the mapping PUT enqueues the parse job (M2-05).
    await hooks.afterInsert?.(tx, row);
  } else if (created) {
    const event: BatchUploaded = {
      type: "BatchUploaded",
      workspaceId: input.workspaceId,
      batchId: row.id,
    };
    await enqueueInTx(tx, spec.job, event, {
      batchId: row.id,
      packRef: `${CORE_MINIMAL.id}@${CORE_MINIMAL.version}`,
      step: PARSE_STEP,
      chunk: 0,
    });
    await hooks.afterInsert?.(tx, row);
  }
  return { batch: row, created };
}
