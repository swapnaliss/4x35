// The `preflight.run` job (M2-21, ADR 0006, `.kiro/specs/preflight/design.md`): one chunk (≤ 200
// transactions) of a requested pre-flight. It checks its transactions before and after (pure core
// `runPreflight`) and stores the results under its chunk index (a replay stores the same value, F3).
// The chunk that completes the job builds the "after" file in memory by byte splice of the applied
// parties' `PstlAdr` ranges (M2-03 writer), validates it against the pain.001 XSD (xmllint-wasm,
// --nonet), and in one transaction writes the immutable `preflight_runs` row, marks the job done and
// writes the PreflightCompleted audit event (`preflight.completed`, ids and counts only).
import {
  type EvaluablePack,
  type PreflightSummary,
  type PreflightTxResult,
  runPreflight,
  summarise,
} from "@4x35/core";
import type { Tx } from "@4x35/db";
import {
  type Pain001Document,
  RenderError,
  renderPostalAddress,
  type SpliceEdit,
  splice,
  validateXsd,
  WRITABLE_VERSIONS,
} from "@4x35/formats";
import { z } from "zod";
import { defineJob } from "../../jobs/registry.js";
import { batchPack } from "../../packs/batch-pack.js";
import {
  type LoadedInput,
  loadInput,
  PREFLIGHT_JOB,
  preflightRepository,
  readPaymentFile,
  xsdText,
} from "./repository.js";

export const PreflightChunk = z.object({
  workspaceId: z.uuid(),
  jobId: z.uuid(),
  chunk: z.number().int().min(0),
  txIds: z
    .array(z.string().regex(/^\d+:\d+$/))
    .min(1)
    .max(200),
});
export type PreflightChunk = z.infer<typeof PreflightChunk>;

/** A finding about the run as a whole (the "after" file's schema check), never a transaction's. */
export interface RunFinding {
  readonly code: string;
  readonly severity: "reject" | "warn";
  /** xmllint's message (it quotes element names and line numbers, never values we add). */
  readonly detail: string | null;
  /** The party whose rendered address caused it, when known. */
  readonly partyId: string | null;
}

/** One party as the run shows it: role, name and its `PstlAdr` before and after (applied only). */
export interface RunParty {
  readonly role: string;
  readonly name: string | null;
  /** The country the run checked: the applied address's Ctry, else the file's (two capitals). */
  readonly country: string | null;
  readonly beforeXml: string;
  /** The rendered "after" `PstlAdr`; null when the party was not applied. */
  readonly afterXml: string | null;
}

/** `preflight_runs.summary`: what the run list shows without the per-transaction results. */
export interface RunSummaryData extends PreflightSummary {
  readonly jobId: string;
  /** `<id>@<version>`. */
  readonly pack: string;
  readonly messageVersion: string;
  readonly signed: boolean;
  /** False for pain.001.001.12 (read-only: "after" is computed, no file is built). */
  readonly afterBuilt: boolean;
  readonly links: {
    readonly runId: string | null;
    readonly masterBatchId: string | null;
    readonly matched: number;
    readonly ambiguous: number;
    readonly none: number;
    readonly open: number;
  };
  readonly xsd: {
    readonly checked: boolean;
    readonly valid: boolean | null;
    readonly findings: number;
  };
  readonly requestedBy: string | null;
  readonly startedAt: string;
}

/** `preflight_runs.results`. */
export interface StoredResults {
  readonly transactions: readonly PreflightTxResult[];
  readonly parties: Readonly<Record<string, RunParty>>;
  readonly xsd: {
    /** True when the schema check ran. */
    readonly checked: boolean;
    readonly valid: boolean | null;
    readonly findings: readonly RunFinding[];
  };
}

const decoder = new TextDecoder();

/** The splice and schema check of the "after" file, plus every party's before/after XML. */
async function afterFile(
  input: LoadedInput,
  bytes: Uint8Array,
  results: readonly PreflightTxResult[],
): Promise<Pick<StoredResults, "parties" | "xsd"> & { built: boolean }> {
  const doc: Pain001Document = input.doc;
  const applied = new Map<string, NonNullable<PreflightTxResult["parties"][number]["placed"]>>();
  for (const r of results) {
    for (const p of r.parties) if (p.placed) applied.set(p.partyId, p.placed);
  }
  const findings: RunFinding[] = [];
  const edits: SpliceEdit[] = [];
  const parties: Record<string, RunParty> = {};
  const writable = (WRITABLE_VERSIONS as readonly string[]).includes(doc.version);
  for (const [id, fp] of input.fileParty) {
    const beforeXml = decoder.decode(bytes.subarray(fp.location.byteStart, fp.location.byteEnd));
    let afterXml: string | null = null;
    const placed = applied.get(id);
    if (placed && writable) {
      try {
        afterXml = renderPostalAddress(placed, doc.version, fp.layout);
        edits.push({
          byteStart: fp.location.byteStart,
          byteEnd: fp.location.byteEnd,
          xml: afterXml,
        });
      } catch (e) {
        if (!(e instanceof RenderError)) throw e;
        findings.push({
          code: `render.${e.code}`,
          severity: "reject",
          detail: e.element,
          partyId: id,
        });
      }
    }
    const appliedCtry = afterXml === null ? undefined : placed?.find((e) => e.element === "Ctry");
    const country = appliedCtry?.value ?? fp.countryHint;
    parties[id] = { role: fp.partyRole, name: fp.name, country, beforeXml, afterXml };
  }
  // pain.001.001.12 is read-only (R1): "after" is computed, no file is built; the original is checked.
  const file = writable ? splice(bytes, edits) : bytes;
  const xsd = xsdText(doc.version);
  if (xsd === null) {
    findings.push({ code: "xsd.unavailable", severity: "warn", detail: null, partyId: null });
    return { parties, built: writable, xsd: { checked: false, valid: null, findings } };
  }
  const result = await validateXsd(file, doc.version, xsd);
  for (const detail of result.errors) {
    findings.push({ code: "xsd.invalid", severity: "reject", detail, partyId: null });
  }
  return { parties, built: writable, xsd: { checked: true, valid: result.valid, findings } };
}

export async function preflightChunk(
  tx: Tx,
  payload: PreflightChunk,
  now: () => Date = () => new Date(),
): Promise<void> {
  const { repos, completed } = preflightRepository(payload.workspaceId, tx);
  const job = await repos.preflightJobs.get(payload.jobId);
  // The job is gone (its batch was purged), another workspace's, or already finished.
  if (!job || job.status !== "queued") return;
  const batch = await repos.batches.get(job.batchId);
  const doc = batch ? readPaymentFile(batch.original) : null;
  if (!batch || !doc) {
    await repos.preflightJobs.fail(job.id, "preflight.file_unreadable", now());
    return;
  }
  const bp = batchPack(job.packId, job.packVersion);
  const pack: EvaluablePack | null = bp.rules;
  if (pack === null || pack.messageVersions[doc.version] === undefined) {
    await repos.preflightJobs.fail(job.id, "preflight.version_not_in_pack", now());
    return;
  }
  const input = await loadInput(repos, batch.id, doc);
  const core = {
    pack,
    version: doc.version,
    parties: input.parties,
    transactions: input.transactions,
    links: input.links,
  };
  const results = runPreflight(core, new Set(payload.txIds));
  const row = await repos.preflightJobs.writeChunk(job.id, payload.chunk, results);
  if (!row || new Set(row.doneChunks).size < row.chunks) return;

  // Last chunk: lock the job so exactly one chunk writes the run.
  const locked = await repos.preflightJobs.lock(job.id);
  if (!locked || locked.status !== "queued") return;
  const byChunk = locked.chunkResults as Record<string, PreflightTxResult[]>;
  const all = Object.keys(byChunk)
    .map(Number)
    .sort((a, b) => a - b)
    .flatMap((k) => byChunk[String(k)] ?? []);
  const after = await afterFile(input, batch.original, all);
  const summary = summarise(all);
  const counts = (s: string) => input.links.filter((l) => l.status === s).length;
  const stored: StoredResults = { transactions: all, parties: after.parties, xsd: after.xsd };
  const data: RunSummaryData = {
    jobId: job.id,
    pack: bp.ref,
    messageVersion: doc.version,
    signed: doc.signed,
    afterBuilt: after.built,
    ...summary,
    links: {
      runId: input.linkRun?.id ?? null,
      masterBatchId: input.linkRun?.masterBatchId ?? null,
      matched: counts("matched"),
      ambiguous: counts("ambiguous"),
      none: counts("none"),
      open: input.links.filter((l) => l.status !== "matched" && l.resolution === null).length,
    },
    xsd: {
      checked: after.xsd.checked,
      valid: after.xsd.valid,
      findings: after.xsd.findings.length,
    },
    requestedBy: job.createdBy,
    startedAt: job.createdAt.toISOString(),
  };
  const run = await repos.preflightRuns.insert({
    batchId: batch.id,
    packId: bp.id,
    packVersion: bp.version,
    results: stored,
    summary: data,
    at: now(),
  });
  if (!(await repos.preflightJobs.finish(job.id, run.id, now()))) {
    throw new Error("preflight: the locked job changed");
  }
  await completed(batch.id, {
    jobId: job.id,
    runId: run.id,
    pack: bp.ref,
    transactions: summary.transactions,
    beforeRed: summary.before.red,
    afterRed: summary.after.red,
    fixed: summary.fixed,
    xsdValid: after.xsd.valid,
  });
}

export const preflightJob = defineJob({
  kind: PREFLIGHT_JOB,
  schema: PreflightChunk,
  handler: ({ tx, payload }) => preflightChunk(tx, payload),
});
