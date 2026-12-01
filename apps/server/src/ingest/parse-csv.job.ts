// Parse job (M1-07, ADR 0006): reads an uploaded CSV into Records and fans out the structuring job.
// One transaction per attempt: the batch row is locked, so a replay (or a second attempt after a
// failed one) finds the batch no longer `uploaded` and changes nothing.
//   uploaded → parsing → parsed → structuring   (records inserted, structuring jobs enqueued)
//   uploaded → parsing → failed(reason)         (no address columns, or the CSV check fails)
// M2-01: the file is read in its own encoding by `@4x35/formats` (detection is deterministic, so
// this is the format the upload stored). M1-08: `checkCsv` runs in the resource-limited parse worker
// (`parse-worker.ts`: `parse.timeout`, `parse.crashed`), and the daily row quota is checked again
// here (`quota.rows_per_day`), for uploads that raced each other past the upload-time check.
import { CORE_MINIMAL_REF, transitionBatch } from "@4x35/core";
import { forWorkspace, type RecordInsert, type Tx } from "@4x35/db";
import { extractRecords, LIST_PARTY_ROLE } from "@4x35/formats";
import { z } from "zod";
import { fanOut } from "../jobs/enqueue.js";
import { defineJob } from "../jobs/registry.js";
import { columnsFor, parseEntry } from "../modules/ingest/mapping/columns.js";
import { STRUCTURE_COUNTRY_JOB, STRUCTURE_STEP } from "../modules/structuring/structure.job.js";
import { currentContext } from "../obs/request-id.js";
import { QUOTA_REASON, rowQuota } from "../security/quota.js";
import { FAILURE_REASONS } from "./csv.js";
import { parseCsvInWorker } from "./parse-worker.js";

export const PARSE_CSV_JOB = "ingest.parse-csv";
export const PARSE_STEP = "parse";
export { LIST_PARTY_ROLE };

const INSERT_SLICE = 500;

/** The `BatchUploaded` event: the payload of the parse job, enqueued in the upload transaction. */
export const BatchUploaded = z.object({
  type: z.literal("BatchUploaded"),
  workspaceId: z.uuid(),
  batchId: z.uuid(),
});
export type BatchUploaded = z.infer<typeof BatchUploaded>;

async function fail(tx: Tx, workspaceId: string, batchId: string, reason: string) {
  transitionBatch("parsing", "failed");
  await forWorkspace({ workspaceId }, tx).batches.transition(batchId, ["parsing"], "failed", {
    failureReason: reason,
  });
}

export async function parseCsvBatch(tx: Tx, event: BatchUploaded): Promise<void> {
  const { workspaceId, batchId } = event;
  const repos = forWorkspace({ workspaceId }, tx);
  const batch = await repos.batches.lock(batchId);
  // Replay, gone, or still awaiting its mapping: nothing to do. A confirmed mapping (M2-05) moved
  // the batch to `parsing` in the PUT's transaction.
  const entry = parseEntry(batch?.status, batch?.columnMap ?? null);
  if (!batch || entry === "skip") return;
  if (entry === "start") {
    await repos.batches.transition(batchId, ["uploaded"], transitionBatch("uploaded", "parsing"));
  }

  const check = await parseCsvInWorker(batch.original);
  if (!check.ok) return fail(tx, workspaceId, batchId, check.reason);
  const quota = await rowQuota(tx, workspaceId);
  if (quota.used + check.table.rows.length > quota.limit) {
    return fail(tx, workspaceId, batchId, QUOTA_REASON);
  }
  const { source, cols, stored: columnMap, readable } = columnsFor(batch.columnMap, check.table);
  if (!readable) {
    return fail(tx, workspaceId, batchId, FAILURE_REASONS.noAddressColumns);
  }
  const values: Omit<RecordInsert, "batchId">[] = extractRecords(source, cols).map((r) => ({
    location: { ...r.location, columns: [...r.location.columns] },
    partyRole: r.partyRole,
    name: r.name,
    // Original cells exactly as read, decoded from the file's encoding: never trimmed (R5).
    originalLines: [...r.originalLines],
    countryHint: r.countryHint,
    status: "pending",
  }));
  const ids: string[] = [];
  for (let i = 0; i < values.length; i += INSERT_SLICE) {
    ids.push(...(await repos.records.insertMany(batchId, values.slice(i, i + INSERT_SLICE))));
  }

  await repos.batches.transition(batchId, ["parsing"], transitionBatch("parsing", "parsed"), {
    columnMap,
  });
  await repos.batches.transition(batchId, ["parsed"], transitionBatch("parsed", "structuring"));
  if (ids.length === 0) {
    await repos.batches.transition(
      batchId,
      ["structuring"],
      transitionBatch("structuring", "ready_for_review"),
    );
  } else {
    await fanOut(tx, batchId, STRUCTURE_STEP, ids, {
      kind: STRUCTURE_COUNTRY_JOB,
      packRef: CORE_MINIMAL_REF,
      payload: (recordIds) => ({ workspaceId, batchId, recordIds }),
    });
  }
  currentContext()?.log.info({ count: ids.length }, "batch parsed");
}

export const parseCsvJob = defineJob({
  kind: PARSE_CSV_JOB,
  schema: BatchUploaded,
  handler: ({ tx, payload }) => parseCsvBatch(tx, payload),
});
