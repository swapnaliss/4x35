// Pre-flight test helpers (M2-21). Test-only; every value is synthetic (the M2-24 demo set).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { sql } from "drizzle-orm";
import { parseCsvBatch } from "../src/ingest/parse-csv.job.js";
import { parsePain001Batch } from "../src/ingest/parse-pain001.job.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { startLinkRun } from "../src/modules/linking/service.js";
import { type PreflightChunk, preflightChunk } from "../src/modules/preflight/job.js";
import { PREFLIGHT_JOB } from "../src/modules/preflight/repository.js";
import { startPreflight } from "../src/modules/preflight/service.js";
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

/** A small synthetic pain.001.001.09 (two creditors, unique per call). */
export function smallPaymentXml(tag = randomBytes(4).toString("hex")): Uint8Array {
  const tx = (n: number) => `      <CdtTrfTxInf>
        <PmtId><EndToEndId>E2E-${tag}-${n}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="EUR">100.00</InstdAmt></Amt>
        <Cdtr>
          <Nm>Synthetic Creditor ${tag} ${n}</Nm>
          <PstlAdr>
            <AdrLine>${n} Sample Street</AdrLine>
            <AdrLine>Testville</AdrLine>
          </PstlAdr>
        </Cdtr>
        <CdtrAcct><Id><Othr><Id>7001234567${n}</Id></Othr></Id></CdtrAcct>
      </CdtTrfTxInf>`;
  return new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>PF-${tag}</MsgId>
      <CreDtTm>2026-12-02T09:00:00</CreDtTm>
      <NbOfTxs>2</NbOfTxs>
      <InitgPty><Nm>Synthetic Payer ${tag}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>PF-${tag}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <ReqdExctnDt><Dt>2026-12-15</Dt></ReqdExctnDt>
      <Dbtr>
        <Nm>Synthetic Payer ${tag}</Nm>
        <PstlAdr><TwnNm>Beispielstadt</TwnNm><Ctry>DE</Ctry></PstlAdr>
      </Dbtr>
      <DbtrAcct><Id><IBAN>DE02120300000000202051</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><BICFI>SYNTDEF1XXX</BICFI></FinInstnId></DbtrAgt>
${tx(1)}
${tx(2)}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`);
}

/** A parsed small payment file of a workspace and one finished pre-flight run of it. */
export async function seedPreflightRun(
  db: Database,
  o: { workspaceId: string; userId: string; packId?: string },
): Promise<{ paymentBatchId: string; runId: string }> {
  const { batch } = await ingestUpload(db, {
    workspaceId: o.workspaceId,
    userId: o.userId,
    bytes: smallPaymentXml(),
    form: "hybrid",
    format: "pain001",
    fileName: "synthetic.pain.001.001.09.xml",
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
  const out = await startPreflight(db, caller, batch.id, {
    id: o.packId ?? "bnp-paribas",
    version: "1.1.0",
  });
  if (out.kind !== "ok") throw new Error(`preflight: ${out.kind}`);
  await runPreflightJobs(db, out.job.id);
  const job = await forWorkspace({ workspaceId: o.workspaceId }, db).preflightJobs.get(out.job.id);
  if (!job?.runId) throw new Error("preflight: no run written");
  return { paymentBatchId: batch.id, runId: job.runId };
}
