// Parse job (M1-07, ADR 0006): reads an uploaded CSV into Records and fans out the structuring job.
// One transaction per attempt: the batch row is locked, so a replay (or a second attempt after a
// failed one) finds the batch no longer `uploaded` and changes nothing.
//   uploaded → parsing → parsed → structuring   (records inserted, structuring jobs enqueued)
//   uploaded → parsing → failed(reason)         (no address columns, or not UTF-8)
import { CORE_MINIMAL_REF, countryByAlpha2, transitionBatch } from "@4x35/core";
import { forWorkspace, type RecordInsert, type Tx } from "@4x35/db";
import { z } from "zod";
import { fanOut } from "../jobs/enqueue.js";
import { defineJob } from "../jobs/registry.js";
import { currentContext } from "../obs/request-id.js";
import { STRUCTURE_COUNTRY_JOB, STRUCTURE_STEP } from "../structuring/country.job.js";
import { decodeUtf8, detectColumns, FAILURE_REASONS, readCsv, rowNumber } from "./csv.js";

export const PARSE_CSV_JOB = "ingest.parse-csv";
export const PARSE_STEP = "parse";
/** Party role of a master-list record (the CSV names no role). */
export const LIST_PARTY_ROLE = "party";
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
  if (!batch || batch.status !== "uploaded") return; // replay or gone: nothing to do
  await repos.batches.transition(batchId, ["uploaded"], transitionBatch("uploaded", "parsing"));

  const text = decodeUtf8(batch.original);
  if (text === undefined) return fail(tx, workspaceId, batchId, FAILURE_REASONS.notUtf8);
  const table = readCsv(text);
  const cols = detectColumns(table.header);
  if (cols.address.length === 0) {
    return fail(tx, workspaceId, batchId, FAILURE_REASONS.noAddressColumns);
  }

  const lineColumns = [...cols.address, ...(cols.country ? [cols.country] : [])];
  const values: Omit<RecordInsert, "batchId">[] = table.rows.map((row, i) => {
    const used = lineColumns.filter((c) => (row[c.index] ?? "").trim() !== "");
    const countryCell = cols.country ? (row[cols.country.index] ?? "").trim() : "";
    const hint = /^[A-Za-z]{2}$/.test(countryCell) ? countryByAlpha2(countryCell) : undefined;
    return {
      location: {
        kind: "cell",
        sheet: null,
        row: rowNumber(i),
        columns: used.map((c) => c.header),
      },
      partyRole: LIST_PARTY_ROLE,
      name: cols.name === undefined ? null : (row[cols.name] ?? null),
      // Original cells exactly as read: never trimmed or rewritten (R5).
      originalLines: used.map((c) => row[c.index] ?? ""),
      countryHint: hint?.alpha2 ?? null,
      status: "pending",
    };
  });
  const ids: string[] = [];
  for (let i = 0; i < values.length; i += INSERT_SLICE) {
    ids.push(...(await repos.records.insertMany(batchId, values.slice(i, i + INSERT_SLICE))));
  }

  const columnMap: Record<string, string> = {};
  if (cols.name !== undefined) columnMap.name = table.header[cols.name] ?? "name";
  for (const [n, c] of cols.address.entries()) columnMap[`address${n + 1}`] = c.header;
  if (cols.country) columnMap.country = cols.country.header;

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
