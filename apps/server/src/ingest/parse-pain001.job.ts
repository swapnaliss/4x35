// pain.001 parse job (M2-03, ADR 0010, `.kiro/specs/ingest-pain001/` R13): reads an uploaded
// pain.001 file into one Record per party with a `PstlAdr`, then fans out the structuring job, like
// the CSV parse job (M1-07). One transaction per attempt with the batch row locked, so a replay finds
// the batch no longer `uploaded` and changes nothing (idempotent by batch, pack, step, chunk).
//   uploaded → parsing → parsed → structuring   (records inserted, structuring jobs enqueued)
//   uploaded → parsing → failed(reason)         (the reader or the quota refuses the file)
// Each Record's `location` holds the `PstlAdr` byte range and XPath, the PmtInf/transaction indexes,
// the party role, the line element names, the account and the payment context (version, service
// level, currencies, debtor and creditor countries) that packs (M2-21) and linking (M2-20) use.
import { CORE_MINIMAL_REF, transitionBatch } from "@4x35/core";
import { forWorkspace, type RecordInsert, type Tx } from "@4x35/db";
import { fanOut } from "../jobs/enqueue.js";
import { defineJob } from "../jobs/registry.js";
import { STRUCTURE_COUNTRY_JOB, STRUCTURE_STEP } from "../modules/structuring/structure.job.js";
import { currentContext } from "../obs/request-id.js";
import { QUOTA_REASON, rowQuota } from "../security/quota.js";
import { BatchUploaded } from "./parse-csv.job.js";
import { parsePain001InWorker } from "./parse-worker.js";

export const PARSE_PAIN001_JOB = "ingest.parse-pain001";

const INSERT_SLICE = 500;

async function fail(tx: Tx, workspaceId: string, batchId: string, reason: string) {
  await forWorkspace({ workspaceId }, tx).batches.transition(
    batchId,
    ["parsing"],
    transitionBatch("parsing", "failed"),
    { failureReason: reason },
  );
}

export async function parsePain001Batch(tx: Tx, event: BatchUploaded): Promise<void> {
  const { workspaceId, batchId } = event;
  const repos = forWorkspace({ workspaceId }, tx);
  const batch = await repos.batches.lock(batchId);
  if (batch?.status !== "uploaded") return; // replay or gone: nothing to do
  await repos.batches.transition(batchId, ["uploaded"], transitionBatch("uploaded", "parsing"));

  const check = await parsePain001InWorker(batch.original);
  if (!check.ok) return fail(tx, workspaceId, batchId, check.reason);
  const quota = await rowQuota(tx, workspaceId);
  if (quota.used + check.records.length > quota.limit) {
    return fail(tx, workspaceId, batchId, QUOTA_REASON);
  }
  const values: Omit<RecordInsert, "batchId">[] = check.records.map((r) => ({
    location: r.location,
    partyRole: r.partyRole,
    name: r.name,
    originalLines: r.originalLines,
    countryHint: r.countryHint,
    status: "pending",
  }));
  const ids: string[] = [];
  for (let i = 0; i < values.length; i += INSERT_SLICE) {
    ids.push(...(await repos.records.insertMany(batchId, values.slice(i, i + INSERT_SLICE))));
  }

  await repos.batches.transition(batchId, ["parsing"], transitionBatch("parsing", "parsed"));
  await repos.batches.transition(batchId, ["parsed"], transitionBatch("parsed", "structuring"));
  await fanOut(tx, batchId, STRUCTURE_STEP, ids, {
    kind: STRUCTURE_COUNTRY_JOB,
    packRef: CORE_MINIMAL_REF,
    payload: (recordIds) => ({ workspaceId, batchId, recordIds }),
  });
  currentContext()?.log.info({ count: ids.length }, "payment file parsed");
}

export const parsePain001Job = defineJob({
  kind: PARSE_PAIN001_JOB,
  schema: BatchUploaded,
  handler: ({ tx, payload }) => parsePain001Batch(tx, payload),
});
