// Structuring job (M2-10; replaces M1-07's country-only stage). One chunk of ≤ 200 records per job,
// keyed (batch, core-minimal@0.1.0, structure, chunk) exactly as before, and the job kind is still
// `structuring.country` so jobs queued before a deploy keep running. The batch row is locked first,
// so chunks of one batch run one at a time; only records still `pending` get a Proposal, so a replay
// writes nothing. Each record runs core's structuring pipeline (country -> format -> parsers ->
// dataset port (M2-11: GeoNames / Japan Post, one lookup query per chunk) -> LLM port, a no-op until
// M2-14 -> transliteration -> Proposal constructor). The chunk's pipelines run together so their
// dataset lookups share that one query; Proposals are then written in record order. The chunk that
// leaves no `pending` record moves the batch to `ready_for_review`.
import { randomUUID } from "node:crypto";
import {
  CORE_MINIMAL,
  checkCoreMinimal,
  datasetPort,
  type RecordLocation,
  runPipeline,
  type StructuringRecord,
  type TargetForm,
  transitionBatch,
  transitionRecord,
} from "@4x35/core";
import { datasetRepository, forWorkspace, proposalToRow, storedProposal, type Tx } from "@4x35/db";
import { z } from "zod";
import { defineJob } from "../../jobs/registry.js";
import type { Logger } from "../../obs/logger.js";
import { chunkDatasetLookup } from "./datasets.js";

export const STRUCTURE_COUNTRY_JOB = "structuring.country";
export const STRUCTURE_STEP = "structure";

export const StructureChunk = z.object({
  workspaceId: z.uuid(),
  batchId: z.uuid(),
  recordIds: z.array(z.uuid()).min(1).max(200),
});
export type StructureChunk = z.infer<typeof StructureChunk>;

/**
 * The pipeline's view of a stored record: which line the file labels as the country (the CSV
 * column mapped as `country`, the pain.001 `Ctry` element) and whether its lines carry MT101 option F
 * codes (`3/CC/...`).
 */
export function structuringInput(
  record: { id: string; originalLines: readonly string[]; location: RecordLocation },
  columnMap: Readonly<Record<string, string>> | null,
): StructuringRecord {
  const loc = record.location;
  let countryLine: number | null = null;
  if (loc.kind === "cell" && columnMap?.country !== undefined) {
    const i = loc.columns.indexOf(columnMap.country);
    countryLine = i >= 0 ? i : null;
  } else if (loc.kind === "xml" && loc.lineElements) {
    const i = loc.lineElements.indexOf("Ctry");
    countryLine = i >= 0 ? i : null;
  }
  return {
    id: record.id,
    originalLines: record.originalLines,
    countryLine,
    mtOptionF: loc.kind === "mt" && loc.option === "F",
  };
}

/**
 * Whether the reader left findings on the record (XLSX `location.findings`, e.g.
 * `ingest.xlsx.leading_zero_lost`): any such finding sends the record to review (BL-01 7274858566).
 */
export function hasReaderFindings(location: RecordLocation): boolean {
  return location.kind === "cell" && (location.findings?.length ?? 0) > 0;
}

export async function structureChunk(
  tx: Tx,
  chunk: StructureChunk,
  logger?: Logger,
): Promise<void> {
  const repos = forWorkspace({ workspaceId: chunk.workspaceId }, tx);
  const batch = await repos.batches.lock(chunk.batchId);
  if (batch?.status !== "structuring") return;
  const form = batch.form as TargetForm;

  const records = await repos.records.lockPending(chunk.batchId, chunk.recordIds);
  // Global read-only reference data (GeoNames, Japan Post): one lookup query for the chunk.
  const dataset = datasetPort(
    chunkDatasetLookup(datasetRepository(tx), {
      onOff: (reason, err) =>
        logger?.warn(
          { kind: STRUCTURE_COUNTRY_JOB, count: records.length, ...(err ? { err } : {}) },
          `structuring: dataset stage off for this chunk (${reason})`,
        ),
    }),
  );
  const results = await Promise.all(
    records.map((record) =>
      runPipeline(
        structuringInput(
          {
            id: record.id,
            originalLines: record.originalLines,
            location: record.location as RecordLocation,
          },
          batch.columnMap,
        ),
        // core-minimal declares no charset, so nothing is transliterated for it.
        { pack: CORE_MINIMAL, charset: null, dataset },
      ),
    ),
  );

  for (const [i, record] of records.entries()) {
    const proposal = (results[i] as (typeof results)[number]).proposal;
    await repos.proposals.insert(
      proposalToRow({
        id: randomUUID(),
        stored: storedProposal(proposal),
        confidence: null,
        createdAt: new Date(),
      }),
    );
    const findings = checkCoreMinimal(proposal.fields, form);
    const proposed = transitionRecord("pending", "proposed");
    const next =
      findings.length > 0 ||
      proposal.findings.length > 0 ||
      proposal.rejected.length > 0 ||
      hasReaderFindings(record.location as RecordLocation)
        ? transitionRecord(proposed, "needs_review")
        : transitionRecord(proposed, "auto_approvable");
    await repos.records.setStatus(record.id, next);
  }

  const pending =
    (await repos.records.countByStatus(chunk.batchId)).find((r) => r.status === "pending")?.n ?? 0;
  if (pending === 0) {
    await repos.batches.transition(
      chunk.batchId,
      ["structuring"],
      transitionBatch("structuring", "ready_for_review"),
    );
  }
}

export const structureJob = defineJob({
  kind: STRUCTURE_COUNTRY_JOB,
  schema: StructureChunk,
  handler: ({ tx, payload, logger }) => structureChunk(tx, payload, logger),
});
