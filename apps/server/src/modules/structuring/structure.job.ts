// Structuring job (M2-10; replaces M1-07's country-only stage). One chunk of ≤ 200 records per job,
// keyed (batch, core-minimal@0.1.0, structure, chunk) exactly as before, and the job kind is still
// `structuring.country` so jobs queued before a deploy keep running. The batch row is locked first,
// so chunks of one batch run one at a time; only records still `pending` get a Proposal, so a replay
// writes nothing. Each record runs core's structuring pipeline (country -> format -> parsers ->
// dataset port (M2-11: GeoNames / Japan Post, one lookup query per chunk) -> LLM port (M2-14: only
// for a workspace with `settings.llmOptIn`, `./llm.ts`) -> transliteration -> Proposal constructor). The chunk's pipelines run together so their
// dataset lookups share that one query; Proposals are then written in record order. The chunk that
// leaves no `pending` record moves the batch to `ready_for_review`.
// Each Proposal is classified before it is written (M2-15, core `classify`): its confidence, risk and
// classification are stored on the row, and the Record moves `proposed` -> `auto_approvable |
// needs_review | already_valid` in this same transaction (the StructuringCompleted step).
import { randomUUID } from "node:crypto";
import {
  type ClassifyEvidence,
  type ClassifyInput,
  classify,
  datasetPort,
  type RecordLocation,
  resolveThreshold,
  runPipeline,
  type SourceElement,
  type StructuringRecord,
  type TargetForm,
  transitionBatch,
  transitionRecord,
} from "@4x35/core";
import { datasetRepository, forWorkspace, proposalToRow, storedProposal, type Tx } from "@4x35/db";
import { z } from "zod";
import { defineJob } from "../../jobs/registry.js";
import type { Logger } from "../../obs/logger.js";
import { batchPack, packFindings } from "../../packs/batch-pack.js";
import { chunkDatasetLookup } from "./datasets.js";
import { chunkLlmPort, currentLlm, type LlmRuntime } from "./llm.js";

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
  record: {
    id: string;
    originalLines: readonly string[];
    location: RecordLocation;
    /** The party name stored apart from the lines: only keeps a repeated name line from the LLM. */
    name?: string | null;
  },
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
    ...(record.name ? { partyName: record.name } : {}),
  };
}

/**
 * The record input `classify` checks for text no field consumed (table v2, C6): the lines, the
 * MT101 option F flag and the party name, exactly what the pipeline ran on. Re-classifying a stored
 * row uses the same function on the stored record (M2-19).
 */
export function classifyInput(record: {
  originalLines: readonly string[];
  location: RecordLocation;
  name?: string | null;
}): ClassifyInput {
  return {
    originalLines: record.originalLines,
    mtOptionF: record.location.kind === "mt" && record.location.option === "F",
    ...(record.name ? { partyName: record.name } : {}),
  };
}

/**
 * Whether the reader left findings on the record (XLSX `location.findings`, e.g.
 * `ingest.xlsx.leading_zero_lost`): any such finding sends the record to review (BL-01 7274858566).
 */
export function hasReaderFindings(location: RecordLocation): boolean {
  return readerFindingCodes(location).length > 0;
}

/** The codes of the reader findings on a record (classification evidence, M2-15). */
export function readerFindingCodes(location: RecordLocation): string[] {
  return location.kind === "cell" ? (location.findings ?? []).map((f) => f.code) : [];
}

/**
 * The input's own structure, when the file carries one: a pain.001 party's `PstlAdr` children
 * (`lineElements`, parallel to the original lines). Null for address lines only (CSV, XLSX, MT101).
 * `classify` decides from it whether the input is already valid (M2-15).
 */
export function sourceElements(record: {
  originalLines: readonly string[];
  location: RecordLocation;
}): SourceElement[] | null {
  const loc = record.location;
  if (loc.kind !== "xml" || !loc.lineElements) return null;
  if (loc.lineElements.length !== record.originalLines.length) return null;
  return loc.lineElements.map((element, i) => ({
    element,
    value: record.originalLines[i] as string,
  }));
}

export async function structureChunk(
  tx: Tx,
  chunk: StructureChunk,
  logger?: Logger,
  options: {
    /** The LLM runtime; default the one the worker configured at startup (M2-14). */
    readonly llm?: LlmRuntime | null;
    /** The job id, carried on every LLM log line. */
    readonly correlationId?: string;
  } = {},
): Promise<void> {
  const repos = forWorkspace({ workspaceId: chunk.workspaceId }, tx);
  const batch = await repos.batches.lock(chunk.batchId);
  if (batch?.status !== "structuring") return;
  const form = batch.form as TargetForm;
  // The pack chosen on the mapping screen (M2-16, BL-01 7309124368): its charset drives
  // transliteration, its findings are stored with each Proposal, and its required elements are the
  // mandatory ones for `classify`. core-minimal@0.1.0 behaves as before (no charset, no pack findings).
  const pack = batchPack(batch.packId, batch.packVersion);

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
  // The optional LLM step (M2-14): only for a workspace that opted in; otherwise no port at all.
  // A judge sandbox never runs it (M3-09: no spend from judges), whatever its settings say.
  const workspace = await repos.workspace.get();
  const settings = workspace?.settings;
  // The auto-approve threshold (M2-15): the workspace's, else the confidence table default.
  const threshold = resolveThreshold(settings?.autoApproveThreshold);
  const llm = chunkLlmPort(options.llm === undefined ? currentLlm() : options.llm, {
    workspaceId: chunk.workspaceId,
    batchId: chunk.batchId,
    optIn: settings?.llmOptIn === true && workspace?.isSandbox !== true,
    ...(options.correlationId ? { correlationId: options.correlationId } : {}),
    ...(logger ? { logger } : {}),
  });
  const results = await Promise.all(
    records.map((record) =>
      runPipeline(
        structuringInput(
          {
            id: record.id,
            originalLines: record.originalLines,
            location: record.location as RecordLocation,
            name: record.name,
          },
          batch.columnMap,
        ),
        {
          pack: { id: pack.id, version: pack.version },
          charset: pack.charset,
          dataset,
          ...(llm ? { llm } : {}),
        },
      ),
    ),
  );

  for (const [i, record] of records.entries()) {
    const result = results[i] as (typeof results)[number];
    const proposal = result.proposal;
    const location = record.location as RecordLocation;
    const evidence: ClassifyEvidence = {
      knownTown: result.validators.knownTown,
      source: sourceElements({ originalLines: record.originalLines, location }),
      sourceFindings: readerFindingCodes(location),
      input: classifyInput({ originalLines: record.originalLines, location, name: record.name }),
    };
    const stored = storedProposal(proposal);
    const checked = packFindings(
      pack,
      { location, partyRole: record.partyRole, name: record.name },
      stored.fields,
      form,
    );
    const findings = [...stored.findings, ...checked];
    const c = classify({ ...proposal, findings }, pack.classify, form, threshold, evidence);
    await repos.proposals.insert(
      proposalToRow({
        id: randomUUID(),
        // Each field carries its table confidence; `classify` returns them in the Proposal's order.
        stored: {
          ...stored,
          findings,
          fields: stored.fields.map((f, k) => ({
            ...f,
            confidence: c.fields[k]?.confidence ?? null,
          })),
        },
        confidence: c.confidence,
        risk: c.risk,
        classification: {
          state: c.state,
          reasons: [...c.reasons],
          threshold: c.threshold,
          tableVersion: c.tableVersion,
          pack: c.pack,
          knownTown: (evidence.knownTown ?? []).map((r) => ({
            element: r.element,
            index: r.index,
          })),
        },
        createdAt: new Date(),
      }),
    );
    const proposed = transitionRecord("pending", "proposed");
    await repos.records.setStatus(record.id, transitionRecord(proposed, c.state));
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
  handler: ({ tx, payload, logger, jobId }) =>
    structureChunk(tx, payload, logger, { correlationId: jobId }),
});
