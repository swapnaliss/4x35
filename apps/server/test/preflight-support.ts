// Pre-flight test helpers (M2-21). Test-only; every value is synthetic (the M2-24 demo set).
import { readFileSync } from "node:fs";
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { sql } from "drizzle-orm";
import { parseCsvBatch } from "../src/ingest/parse-csv.job.js";
import { parsePain001Batch } from "../src/ingest/parse-pain001.job.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { startLinkRun } from "../src/modules/linking/service.js";
import { type PreflightChunk, preflightChunk } from "../src/modules/preflight/job.js";
import { PREFLIGHT_JOB } from "../src/modules/preflight/repository.js";
import { structureChunk } from "../src/modules/structuring/structure.job.js";
import { runLinkJobs } from "./link-support.js";

export const DEMO = new URL("../../../data/demo/", import.meta.url);
export const demo = (f: string): Uint8Array => new Uint8Array(readFileSync(new URL(f, DEMO)));

export interface Gold {
  id: string;
  country: string;
  name: string;
  elements: Record<string, string>;
  link: { status: "matched" | "ambiguous" | "none"; endToEndId: string };
}

export const gold = (): Gold[] =>
  readFileSync(new URL("gold.jsonl", DEMO), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Gold);

/** Uploads, parses and structures the demo master list (every record reaches review). */
export async function seedMasterList(
  db: Database,
  workspaceId: string,
  userId: string,
): Promise<string> {
  const { batch } = await ingestUpload(db, {
    workspaceId,
    userId,
    bytes: demo("contractors.csv"),
    form: "hybrid",
    fileName: "contractors.csv",
  });
  await withTx(db, (tx) =>
    parseCsvBatch(tx, { type: "BatchUploaded", workspaceId, batchId: batch.id }),
  );
  const ids = (await forWorkspace({ workspaceId }, db).records.listByBatch(batch.id)).map(
    (r) => r.id,
  );
  for (let i = 0; i < ids.length; i += 200) {
    await withTx(db, (tx) =>
      structureChunk(
        tx,
        { workspaceId, batchId: batch.id, recordIds: ids.slice(i, i + 200) },
        undefined,
        { llm: null },
      ),
    );
  }
  return batch.id;
}

/** Uploads and parses a pain.001 payment file, then links it to the master list. */
export async function seedPaymentFile(
  db: Database,
  o: { workspaceId: string; userId: string; bytes: Uint8Array; fileName: string; master: string },
): Promise<string> {
  const { batch } = await ingestUpload(db, {
    workspaceId: o.workspaceId,
    userId: o.userId,
    bytes: o.bytes,
    form: "hybrid",
    format: "pain001",
    fileName: o.fileName,
  });
  await withTx(db, (tx) =>
    parsePain001Batch(tx, {
      type: "BatchUploaded",
      workspaceId: o.workspaceId,
      batchId: batch.id,
    }),
  );
  const caller = {
    workspaceId: o.workspaceId,
    userId: o.userId,
    actor: { kind: "session" as const, id: o.userId },
  };
  const out = await startLinkRun(db, caller, batch.id, o.master);
  if (out.kind !== "ok") throw new Error(`link run: ${out.kind}`);
  await runLinkJobs(db, batch.id);
  return batch.id;
}

/** Runs every queued `preflight.run` chunk of one pre-flight job in-process (the worker's handler). */
export async function runPreflightJobs(db: Database, jobId: string): Promise<PreflightChunk[]> {
  const rows = await db.execute<{ data: { payload: PreflightChunk } }>(
    sql`select data from pgboss.job where name = ${PREFLIGHT_JOB} and singleton_key like ${`%/preflight.${jobId}/%`} order by singleton_key`,
  );
  const payloads = rows.rows.map((r) => r.data.payload).sort((a, b) => a.chunk - b.chunk);
  for (const p of payloads) await withTx(db, (tx) => preflightChunk(tx, p));
  return payloads;
}

/** The demo .09 file with `extra` more transactions (copies of the first ones, new EndToEndIds). */
export function demoWithTransactions(total: number): Uint8Array {
  const text = new TextDecoder().decode(demo("payroll.pain.001.001.09.xml"));
  const blocks = [...text.matchAll(/ {6}<CdtTrfTxInf>[\s\S]*?<\/CdtTrfTxInf>\n/g)].map((m) => m[0]);
  const extra = total - blocks.length;
  const copies = Array.from({ length: extra }, (_, i) =>
    (blocks[i] ?? "").replace(
      /<EndToEndId>[^<]*<\/EndToEndId>/,
      `<EndToEndId>E2E-X${i}</EndToEndId>`,
    ),
  ).join("");
  const last = text.lastIndexOf("    </PmtInf>");
  return new TextEncoder().encode(
    (text.slice(0, last) + copies + text.slice(last))
      .replaceAll(`<NbOfTxs>${blocks.length}</NbOfTxs>`, `<NbOfTxs>${total}</NbOfTxs>`)
      .replace("<MsgId>SYNTH-4035-09</MsgId>", `<MsgId>SYNTH-4035-09-${total}</MsgId>`),
  );
}
