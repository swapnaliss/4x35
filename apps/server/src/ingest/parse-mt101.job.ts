// MT101 parse job (M2-04, ADR 0006, `.kiro/specs/ingest-mt101/`): reads an uploaded MT101 file into
// Records, one per party with an address (50F, 50H, 59, 59F), and fans out the structuring job.
// The same shape as the CSV parse job: one transaction per attempt with the batch row locked, so a
// replay finds the batch no longer `uploaded` and changes nothing.
//   uploaded → parsing → parsed → structuring   (records inserted, structuring jobs enqueued)
//   uploaded → parsing → failed(reason)         (the MT101 check fails, or the daily row quota)
// The read runs in the resource-limited parse worker (`parse-worker.ts`).
import { CORE_MINIMAL_REF, transitionBatch } from "@4x35/core";
import { forWorkspace, type RecordInsert, type Tx } from "@4x35/db";
import { fanOut } from "../jobs/enqueue.js";
import { defineJob } from "../jobs/registry.js";
import { STRUCTURE_COUNTRY_JOB, STRUCTURE_STEP } from "../modules/structuring/structure.job.js";
import { currentContext } from "../obs/request-id.js";
import { QUOTA_REASON, rowQuota } from "../security/quota.js";
import { BatchUploaded } from "./parse-csv.job.js";
import { parseMt101InWorker } from "./parse-worker.js";

export const PARSE_MT101_JOB = "ingest.parse-mt101";

const INSERT_SLICE = 500;

async function fail(tx: Tx, workspaceId: string, batchId: string, reason: string) {
  transitionBatch("parsing", "failed");
  await forWorkspace({ workspaceId }, tx).batches.transition(batchId, ["parsing"], "failed", {
    failureReason: reason,
  });
}

export async function parseMt101Batch(tx: Tx, event: BatchUploaded): Promise<void> {
  const { workspaceId, batchId } = event;
  const repos = forWorkspace({ workspaceId }, tx);
  const batch = await repos.batches.lock(batchId);
  if (batch?.status !== "uploaded") return; // replay or gone: nothing to do
  await repos.batches.transition(batchId, ["uploaded"], transitionBatch("uploaded", "parsing"));

  const check = await parseMt101InWorker(batch.original);
  if (!check.ok) return fail(tx, workspaceId, batchId, check.reason);
  const quota = await rowQuota(tx, workspaceId);
  if (quota.used + check.parties.length > quota.limit) {
    return fail(tx, workspaceId, batchId, QUOTA_REASON);
  }
  const values: Omit<RecordInsert, "batchId">[] = check.parties.map((p) => ({
    location: { ...p.location, account: p.account },
    partyRole: p.partyRole,
    name: p.name,
    // The address lines exactly as read; option F lines keep their `2/` and `3/` codes (R2.8).
    originalLines: [...p.addressLines],
    countryHint: p.countryHint,
    status: "pending",
  }));
  const ids: string[] = [];
  for (let i = 0; i < values.length; i += INSERT_SLICE) {
    ids.push(...(await repos.records.insertMany(batchId, values.slice(i, i + INSERT_SLICE))));
  }

  await repos.batches.transition(batchId, ["parsing"], transitionBatch("parsing", "parsed"));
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

export const parseMt101Job = defineJob({
  kind: PARSE_MT101_JOB,
  schema: BatchUploaded,
  handler: ({ tx, payload }) => parseMt101Batch(tx, payload),
});
