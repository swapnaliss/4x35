// XLSX parse job (M2-02, ADR 0006, `.kiro/specs/ingest-xlsx/`): reads the default sheet of an
// uploaded workbook (the first sheet with a header row) into Records and fans out the structuring
// job. The same shape as the CSV parse job: one transaction per attempt with the batch row locked,
// so a replay finds the batch no longer `uploaded` and changes nothing.
//   uploaded → parsing → parsed → structuring   (records inserted, structuring jobs enqueued)
//   uploaded → parsing → failed(reason)         (the XLSX check fails, no address columns, quota)
// A record's location is `{kind: "cell", sheet, row: sheet row number, columns}`, plus the reader's
// findings on that row (`ingest.xlsx.leading_zero_lost`), never a changed value.
import { CORE_MINIMAL_REF, transitionBatch } from "@4x35/core";
import { forWorkspace, type RecordInsert, type Tx } from "@4x35/db";
import { extractRecords, type XlsxFinding } from "@4x35/formats";
import { fanOut } from "../jobs/enqueue.js";
import { defineJob } from "../jobs/registry.js";
import { columnsFor, parseEntry, sheetOf } from "../modules/ingest/mapping/columns.js";
import { STRUCTURE_COUNTRY_JOB, STRUCTURE_STEP } from "../modules/structuring/structure.job.js";
import { currentContext } from "../obs/request-id.js";
import { QUOTA_REASON, rowQuota } from "../security/quota.js";
import { BatchUploaded } from "./parse-csv.job.js";
import { parseXlsxInWorker } from "./parse-worker.js";
import { XLSX_REASONS } from "./xlsx.js";

export const PARSE_XLSX_JOB = "ingest.parse-xlsx";

const INSERT_SLICE = 500;

async function fail(tx: Tx, workspaceId: string, batchId: string, reason: string) {
  transitionBatch("parsing", "failed");
  await forWorkspace({ workspaceId }, tx).batches.transition(batchId, ["parsing"], "failed", {
    failureReason: reason,
  });
}

/** The findings of one sheet row, as stored on its record (code, column, digits, expected). */
function findingsByRow(findings: readonly XlsxFinding[]) {
  const out = new Map<
    number,
    { code: string; column?: number; digits?: number; expected?: number }[]
  >();
  for (const f of findings) {
    if (f.row === undefined) continue;
    const list = out.get(f.row) ?? [];
    list.push({
      code: f.code,
      ...(f.column === undefined ? {} : { column: f.column }),
      ...(f.digits === undefined ? {} : { digits: f.digits }),
      ...(f.expected === undefined ? {} : { expected: f.expected }),
    });
    out.set(f.row, list);
  }
  return out;
}

export async function parseXlsxBatch(tx: Tx, event: BatchUploaded): Promise<void> {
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

  const check = await parseXlsxInWorker(batch.original, sheetOf(batch.columnMap));
  if (!check.ok) return fail(tx, workspaceId, batchId, check.reason);
  const { table } = check;
  const quota = await rowQuota(tx, workspaceId);
  if (quota.used + table.rows.length > quota.limit) {
    return fail(tx, workspaceId, batchId, QUOTA_REASON);
  }
  const { source, cols, stored: columnMap, readable } = columnsFor(batch.columnMap, table);
  if (!readable) {
    return fail(tx, workspaceId, batchId, XLSX_REASONS.noAddressColumns);
  }
  const byRow = findingsByRow(table.findings);
  const values: Omit<RecordInsert, "batchId">[] = extractRecords(source, cols, table.sheet).map(
    (r) => {
      const findings = byRow.get(r.location.row);
      return {
        location: {
          ...r.location,
          columns: [...r.location.columns],
          ...(findings ? { findings } : {}),
        },
        partyRole: r.partyRole,
        name: r.name,
        // The cells' text exactly as read: never trimmed, never padded (R5, ADR 0011).
        originalLines: [...r.originalLines],
        countryHint: r.countryHint,
        status: "pending",
      };
    },
  );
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

export const parseXlsxJob = defineJob({
  kind: PARSE_XLSX_JOB,
  schema: BatchUploaded,
  handler: ({ tx, payload }) => parseXlsxBatch(tx, payload),
});
