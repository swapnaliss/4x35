// The `linking.link` job (M2-20, ADR 0006/0022): one chunk (≤ 200 parties) of a link run. It links
// each party to the master list by account key + normalised name (core `linkParties`, L1), writes
// the links with ON CONFLICT DO NOTHING (a replayed chunk changes nothing, L4), and marks its chunk
// done. The chunk that completes the run moves it to `done` and writes the PaymentFileLinked event
// (`payment_file.linked`, ids and counts only).
import { linkParties } from "@4x35/core";
import type { Tx } from "@4x35/db";
import { z } from "zod";
import { defineJob } from "../../jobs/registry.js";
import { accountOf, LINK_JOB, linkingRepository, storedMatchKey } from "./repository.js";

export const LinkChunk = z.object({
  workspaceId: z.uuid(),
  runId: z.uuid(),
  chunk: z.number().int().min(0),
  partyRecordIds: z.array(z.uuid()).min(1).max(200),
});
export type LinkChunk = z.infer<typeof LinkChunk>;

export async function linkChunk(tx: Tx, payload: LinkChunk, now: Date = new Date()): Promise<void> {
  const { repos, linked } = linkingRepository(payload.workspaceId, tx);
  const run = await repos.linkRuns.get(payload.runId);
  // The run is gone (its batch was purged) or another workspace's: nothing to do.
  if (!run) return;
  const parties = await repos.records.lockInBatch(run.paymentBatchId, payload.partyRecordIds);
  const masters = await repos.records.listByBatch(run.masterBatchId);
  const links = linkParties(
    parties.map((r) => ({ id: r.id, account: accountOf(r.location), name: r.name })),
    masters.map((r) => ({ id: r.id, account: accountOf(r.location), name: r.name })),
  );
  const byId = new Map(parties.map((r) => [r.id, r]));
  await repos.paymentFileLinks.insertForRun(
    run.id,
    links.map((l) => ({
      partyLocation: byId.get(l.partyId)?.location ?? {},
      partyRecordId: l.partyId,
      masterRecordId: l.masterRecordId,
      candidateIds: [...l.candidateIds],
      status: l.status,
      matchKey: storedMatchKey(l.key),
    })),
  );
  const marked = await repos.linkRuns.markChunkDone(run.id, payload.chunk, now);
  if (marked?.finished) {
    const all = await repos.paymentFileLinks.listByRun(run.id);
    const n = (s: string) => all.filter((l) => l.status === s).length;
    await linked(run.paymentBatchId, {
      runId: run.id,
      masterBatchId: run.masterBatchId,
      matched: n("matched"),
      ambiguous: n("ambiguous"),
      none: n("none"),
    });
  }
}

export const linkJob = defineJob({
  kind: LINK_JOB,
  schema: LinkChunk,
  handler: ({ tx, payload }) => linkChunk(tx, payload),
});
