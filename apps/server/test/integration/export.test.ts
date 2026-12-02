/**
 * M2-22 integration (`.kiro/specs/export/`), real Postgres 17 + pg-boss (send-only; the
 * `export.build` and `preflight.run` handlers run in-process on the enqueued payloads):
 *   AC 2  the demo CSV (UTF-8 BOM, `;`, CRLF), the Windows-1252 demo CSV and the demo XLSX export
 *         with the same encoding / delimiter / EOL / sheets; re-reading the export through the
 *         M2-01 / M2-02 readers gives the original columns and values unchanged, new columns appended.
 *   AC 3  the corrected pain.001.001.09 and .03 pass the XSD; a byte diff against the original shows
 *         changes only inside `PstlAdr` (and `MsgId` when the user chose a new one).
 *   AC 4  a signed file refuses export until the user confirms; the audit report records it.
 *   AC 5  the same Idempotency-Key returns the same export; a later export is a new set; the
 *         original upload's sha256 is unchanged.
 *   AC 6  the audit report's artefact hashes equal the sha256 of the downloaded files.
 *   plus  the > 500-record job path, the 10 s in-request budget (measured), workspace scoping.
 * Every value is synthetic (the M2-24 demo set and the M2-03 fixtures).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { MessageVersion } from "@4x35/core";
import { type Database, forWorkspace, withTx } from "@4x35/db";
import { detectCsvFormat, parseCsv, parseXlsx, readPain001, validateXsd } from "@4x35/formats";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { parseCsvBatch } from "../../src/ingest/parse-csv.job.js";
import { parseXlsxBatch } from "../../src/ingest/parse-xlsx.job.js";
import { ingestUpload } from "../../src/ingest/upload.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import { type ExportJobPayload, exportBuild } from "../../src/modules/export/job.js";
import { EXPORT_JOB } from "../../src/modules/export/service.js";
import { xsdText } from "../../src/modules/preflight/repository.js";
import { structureChunk } from "../../src/modules/structuring/structure.job.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import {
  demo,
  demoWithTransactions,
  gold,
  runPreflightJobs,
  seedMasterList,
  seedPaymentFile,
} from "../preflight-support.js";
import { urlFor } from "../support.js";

const SIGNED = new URL(
  "../../../../fixtures/ingest/pain001/pain.001.001.09-signed.xml",
  import.meta.url,
);
const PLAIN = /^[A-Za-z0-9 ,.'/-]*$/;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

interface Artefact {
  id: string;
  setId: string;
  kind: string;
  fileName: string;
  sha256: string;
  size: number;
  meta: Record<string, unknown>;
}

/** Uploads, parses and structures a master list in CSV or XLSX (every record reaches review). */
async function seedList(
  db: Database,
  workspaceId: string,
  userId: string,
  file: string,
  format: "csv" | "xlsx",
): Promise<string> {
  const { batch } = await ingestUpload(db, {
    workspaceId,
    userId,
    bytes: demo(file),
    form: "hybrid",
    fileName: file,
    ...(format === "xlsx" ? { format: "xlsx" as const } : {}),
  });
  const event = { type: "BatchUploaded" as const, workspaceId, batchId: batch.id };
  await withTx(db, (tx) =>
    format === "xlsx" ? parseXlsxBatch(tx, event) : parseCsvBatch(tx, event),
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
        {
          llm: null,
        },
      ),
    );
  }
  return batch.id;
}

/** The bytes between consecutive ranges, in order (prefix, gaps, suffix). */
function gaps(
  bytes: Uint8Array,
  ranges: readonly { byteStart: number; byteEnd: number }[],
): Buffer[] {
  const out: Buffer[] = [];
  let from = 0;
  for (const r of [...ranges].sort((a, b) => a.byteStart - b.byteStart)) {
    out.push(Buffer.from(bytes.subarray(from, r.byteStart)));
    from = r.byteEnd;
  }
  out.push(Buffer.from(bytes.subarray(from)));
  return out;
}

/** Ranges that may change: every party's PstlAdr, plus GrpHdr/MsgId when asked. */
function editable(bytes: Uint8Array, withMsgId: boolean) {
  const r = readPain001(bytes);
  if (!r.ok) throw new Error("unreadable pain.001");
  const ranges: { byteStart: number; byteEnd: number }[] = r.document.parties.map(
    (p) => p.location,
  );
  if (withMsgId && r.document.msgId) ranges.push(r.document.msgId);
  return { ranges, version: r.document.version };
}

describe.skipIf(!hasDatabase)("export (M2-22, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let a: SeededWorkspace;
  let b: SeededWorkspace;
  let reviewer: TestSession;
  let outsider: TestSession;
  let master: string;
  let edited = 0;

  const base = (w: string) => `/api/v1/workspaces/${w}`;

  async function exportBatch(batchId: string, body?: object, key?: string) {
    return call(app, `${base(a.id)}/batches/${batchId}/exports`, {
      method: "POST",
      session: reviewer,
      ...(body === undefined ? {} : { body }),
      ...(key === undefined ? {} : { headers: { "Idempotency-Key": key } }),
    });
  }

  async function download(id: string, session = reviewer) {
    return call(app, `${base(a.id)}/exports/${id}/download`, { session });
  }

  async function bytesOf(id: string): Promise<Uint8Array> {
    const res = await download(id);
    expect(res.status).toBe(200);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Exports a batch through the job path (202) and runs the queued `export.build` in-process. */
  async function exportViaJob(batchId: string, body?: object): Promise<Artefact[]> {
    const res = await exportBatch(batchId, body);
    expect(res.status).toBe(202);
    const { setId } = (await res.json()) as { setId: string };
    const rows = await t.db.execute<{ data: { payload: ExportJobPayload } }>(
      sql`select data from pgboss.job where name = ${EXPORT_JOB} and singleton_key like ${`%/export.${setId}/%`}`,
    );
    expect(rows.rows).toHaveLength(1);
    const payload = rows.rows[0]?.data.payload as ExportJobPayload;
    await withTx(t.db, (tx) => exportBuild(tx, payload));
    // A replay of the same job writes nothing new (idempotent by set id).
    await withTx(t.db, (tx) => exportBuild(tx, payload));
    const ov = await call(app, `${base(a.id)}/batches/${batchId}/exports`, { session: reviewer });
    const { sets } = (await ov.json()) as { sets: { id: string; artefacts: Artefact[] }[] };
    const set = sets.find((s) => s.id === setId);
    expect(set, "the job wrote the export set").toBeDefined();
    return set?.artefacts ?? [];
  }

  async function preflight(batch: string, packId: string): Promise<void> {
    const res = await call(app, `${base(a.id)}/batches/${batch}/preflight`, {
      method: "POST",
      session: reviewer,
      body: { packId, packVersion: "1.1.0" },
    });
    expect(res.status, packId).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };
    await runPreflightJobs(t.db, job.id);
  }

  beforeAll(async () => {
    t = await createTestDatabase("export", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
    a = await seedWorkspace(t.db, "ex-a");
    b = await seedWorkspace(t.db, "ex-b");
    reviewer = await sessionFor(t.db, a.reviewer.id);
    outsider = await sessionFor(t.db, b.owner.id);
    master = await seedMasterList(t.db, a.id, a.owner.id);

    // A reviewer edits 12 matched master records to the generator's address and marks one unknown.
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(master);
    const rowOf = (r: (typeof records)[number]) => (r.location as { row: number }).row;
    const ordered = [...records].sort((x, y) => rowOf(x) - rowOf(y));
    const all = gold();
    const candidates = all
      .map((g, i) => ({ g, r: ordered[i] }))
      .filter(
        ({ g, r }) =>
          r &&
          g.link.status === "matched" &&
          g.elements.TwnNm !== undefined &&
          !["SG", "HK", "MO", "MC", "VA"].includes(g.country) &&
          Object.values(g.elements).every((v) => PLAIN.test(v)) &&
          (r.status === "needs_review" || r.status === "auto_approvable"),
      );
    for (const { g, r } of candidates.slice(0, 12)) {
      if (!r) continue;
      const fields = Object.entries({ ...g.elements, Ctry: g.country }).map(([element, value]) => ({
        element,
        index: 0,
        value,
      }));
      const res = await call(app, `${base(a.id)}/records/${r.id}/decisions`, {
        method: "POST",
        session: reviewer,
        body: { action: "edit", proposalVersion: r.version, fields },
      });
      expect(res.status, g.id).toBe(200);
      // An edit of an auto-approvable record goes back to review (M2-19 owner decision, #41).
      if (r.status === "needs_review") edited += 1;
    }
    const other = ordered.find(
      (r) => !candidates.slice(0, 12).some((c) => c.r?.id === r.id) && r.status === "needs_review",
    );
    if (other) {
      const res = await call(app, `${base(a.id)}/records/${other.id}/decisions`, {
        method: "POST",
        session: reviewer,
        body: { action: "unknown", proposalVersion: other.version },
      });
      expect(res.status).toBe(200);
    }
  }, 300_000);

  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  it("AC 2, 5, 6: the demo CSV exports in its layout; same key replays; hashes match the downloads", async () => {
    const started = performance.now();
    const res = await exportBatch(master, undefined, "export-ac5-key");
    const ms = performance.now() - started;
    console.log(`M2-22: in-request export of the 500-record demo list took ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(10_000);
    expect(res.status).toBe(201);
    const first = (await res.json()) as { setId: string; exports: Artefact[] };
    expect(first.exports.map((e) => e.kind)).toEqual([
      "corrected-list",
      "audit-csv",
      "audit-json",
      "original",
      "findings-csv",
    ]);

    // AC 5: the same key replays the same export; no new rows.
    const again = await exportBatch(master, undefined, "export-ac5-key");
    expect(again.status).toBe(201);
    const second = (await again.json()) as { setId: string; exports: Artefact[] };
    expect(second.setId).toBe(first.setId);
    expect(second.exports.map((e) => e.id)).toEqual(first.exports.map((e) => e.id));
    const repos = forWorkspace({ workspaceId: a.id }, t.db);
    expect(await repos.exports.listByBatch(master)).toHaveLength(first.exports.length);
    // A later export is a new set of new rows.
    const later = await exportBatch(master, undefined, "export-ac5-later");
    const third = (await later.json()) as { setId: string; exports: Artefact[] };
    expect(third.setId).not.toBe(first.setId);
    expect(await repos.exports.listByBatch(master)).toHaveLength(2 * first.exports.length);
    const batch = await repos.batches.get(master);
    expect(batch && sha(batch.original)).toBe(batch?.sha256);
    expect(sha(demo("contractors.csv"))).toBe(batch?.sha256);
    // Undecided records remain, so the batch keeps its status (no drawn edge to `exported`).
    expect(batch?.status).toBe("ready_for_review");

    // AC 2: same encoding, BOM, delimiter, EOL; original columns and values unchanged.
    const byKind = new Map(first.exports.map((e) => [e.kind, e]));
    const list = byKind.get("corrected-list") as Artefact;
    expect(list.fileName).toBe("contractors.corrected.csv");
    const out = await bytesOf(list.id);
    const original = demo("contractors.csv");
    const fOut = detectCsvFormat(out);
    const fIn = detectCsvFormat(original);
    if (!fOut.ok || !fIn.ok) throw new Error("detect failed");
    expect(fOut.format).toEqual(fIn.format);
    expect(fIn.format).toMatchObject({ encoding: "utf-8", bom: true, delimiter: ";", eol: "\r\n" });
    const before = parseCsv(original, fIn.format);
    const after = parseCsv(out, fOut.format);
    const width = before.headers.length;
    expect(after.headers.slice(0, width)).toEqual(before.headers);
    expect(after.headers.slice(width)).toContain("4x35 status");
    expect(after.rows).toHaveLength(before.rows.length);
    before.rows.forEach((r, i) => {
      expect(after.rows[i]?.cells.slice(0, width)).toEqual(r.cells);
    });
    const status = after.headers.indexOf("4x35 status");
    const statuses = after.rows.map((r) => r.cells[status]);
    expect(edited).toBeGreaterThan(0);
    expect(statuses.filter((s) => s === "edited")).toHaveLength(edited);
    expect(statuses.filter((s) => s === "unknown")).toHaveLength(1);
    const twn = after.headers.indexOf("TwnNm");
    after.rows.forEach((r) => {
      const s = r.cells[status];
      if (s !== "edited" && s !== "approved") expect(r.cells[twn]).toBe("");
      else expect(r.cells[twn]).not.toBe("");
    });

    // AC 6: every hash in the audit report equals the sha256 of the downloaded file.
    const audit = JSON.parse(
      new TextDecoder().decode(await bytesOf((byKind.get("audit-json") as Artefact).id)),
    ) as {
      upload: { sha256: string };
      artefacts: { kind: string; fileName: string; sha256: string }[];
      records: { decision: string | null; approver: string | null }[];
      checkedAgainst: { ref: string };
    };
    expect(audit.upload.sha256).toBe(batch?.sha256);
    expect(audit.artefacts.length).toBeGreaterThanOrEqual(3);
    for (const listed of audit.artefacts) {
      const art = byKind.get(listed.kind) as Artefact;
      const res2 = await download(art.id);
      expect(res2.headers.get("content-disposition")).toBe(
        `attachment; filename="${listed.fileName}"`,
      );
      expect(sha(new Uint8Array(await res2.arrayBuffer()))).toBe(listed.sha256);
    }
    expect(audit.records).toHaveLength(edited + 1);
    expect(audit.records.every((r) => r.approver === a.reviewer.id)).toBe(true);
    const csv = new TextDecoder().decode(await bytesOf((byKind.get("audit-csv") as Artefact).id));
    expect(csv.split("\r\n").filter((l) => l.startsWith("record,"))).toHaveLength(edited + 1);
    for (const listed of audit.artefacts) expect(csv).toContain(listed.sha256);

    // Workspace scoping: another workspace's session cannot read the export.
    const foreign = await call(app, `${base(b.id)}/exports/${list.id}/download`, {
      session: outsider,
    });
    expect(foreign.status).toBe(404);
    const audits = await t.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_events where action = 'export.created' and workspace_id = ${a.id}`,
    );
    expect(audits.rows[0]?.n).toBe(2);
  }, 120_000);

  it("AC 2: the Windows-1252 CSV and the demo XLSX round-trip in their own layout", async () => {
    const win = await seedList(t.db, a.id, a.owner.id, "contractors-win1252.csv", "csv");
    const res = await exportBatch(win);
    expect(res.status).toBe(201);
    const { exports } = (await res.json()) as { exports: Artefact[] };
    const list = exports.find((e) => e.kind === "corrected-list") as Artefact;
    const out = await bytesOf(list.id);
    const original = demo("contractors-win1252.csv");
    const fOut = detectCsvFormat(out);
    const fIn = detectCsvFormat(original);
    if (!fOut.ok || !fIn.ok) throw new Error("detect failed");
    // The detector names the single-byte Latin code page it sees (no 0x80–0x9F byte: ISO-8859-1).
    expect(["windows-1252", "iso-8859-1"]).toContain(fIn.format.encoding);
    expect(fOut.format).toEqual(fIn.format);
    const before = parseCsv(original, fIn.format);
    const after = parseCsv(out, fIn.format);
    expect(after.headers.slice(0, before.headers.length)).toEqual(before.headers);
    before.rows.forEach((r, i) => {
      expect(after.rows[i]?.cells.slice(0, r.cells.length)).toEqual(r.cells);
    });

    const xl = await seedList(t.db, a.id, a.owner.id, "contractors.xlsx", "xlsx");
    const res2 = await exportBatch(xl);
    expect(res2.status).toBe(201);
    const x = ((await res2.json()) as { exports: Artefact[] }).exports.find(
      (e) => e.kind === "corrected-list",
    ) as Artefact;
    expect(x.fileName).toBe("contractors.corrected.xlsx");
    const xOut = await bytesOf(x.id);
    const xIn = demo("contractors.xlsx");
    const pIn = parseXlsx(xIn);
    const pOut = parseXlsx(xOut);
    if (!pIn.ok || !pOut.ok) throw new Error("xlsx unreadable");
    expect(pOut.sheets).toEqual(pIn.sheets);
    expect(pOut.table.headers.slice(0, pIn.table.headers.length)).toEqual(pIn.table.headers);
    expect(pOut.table.headers).toContain("4x35 status");
    pIn.table.rows.forEach((r, i) => {
      expect(pOut.table.rows[i]?.cells.slice(0, r.cells.length)).toEqual(r.cells);
    });
    // Every other sheet is untouched.
    for (const sheet of pIn.sheets.filter((s) => s !== pIn.table.sheet)) {
      const a1 = parseXlsx(xIn, { sheet });
      const a2 = parseXlsx(xOut, { sheet });
      if (a1.ok && a2.ok) expect(a2.table).toEqual(a1.table);
    }
  }, 300_000);

  it("AC 3: the corrected pain.001.001.09 (600 transactions: job path) and .03 (in request) pass the XSD and differ only inside PstlAdr", async () => {
    for (const [file, pack, bytes] of [
      ["payroll.pain.001.001.09.xml", "nordea", demoWithTransactions(600)],
      ["payroll.pain.001.001.03.xml", "danske", demo("payroll.pain.001.001.03.xml")],
    ] as const) {
      const pay = await seedPaymentFile(t.db, {
        workspaceId: a.id,
        userId: a.owner.id,
        bytes,
        fileName: file,
        master,
      });
      // Before a pre-flight there is nothing to export.
      expect((await exportBatch(pay)).status).toBe(409);
      await preflight(pay, pack);
      const records = (await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(pay))
        .length;
      // 600 transactions make more than 500 records: the export runs as a job.
      if (file.endsWith(".09.xml")) expect(records).toBeGreaterThan(500);
      let artefacts: Artefact[];
      if (records > 500) {
        artefacts = await exportViaJob(pay);
      } else {
        const res = await exportBatch(pay);
        expect(res.status).toBe(201);
        artefacts = ((await res.json()) as { exports: Artefact[] }).exports;
      }
      const pf = artefacts.find((e) => e.kind === "payment-file") as Artefact;
      expect(pf, file).toBeDefined();
      expect(pf.fileName).toBe(file.replace(/\.xml$/, ".corrected.xml"));
      expect(Number(pf.meta.changed)).toBeGreaterThan(0);
      const out = await bytesOf(pf.id);
      const original = bytes;
      const o = editable(original, false);
      const n = editable(out, false);
      expect(gaps(out, n.ranges)).toEqual(gaps(original, o.ranges));
      expect(Buffer.from(out).equals(Buffer.from(original))).toBe(false);
      const xsd = xsdText(o.version as MessageVersion);
      expect(xsd, "run ./scripts/fetch-xsd.sh").not.toBeNull();
      const check = await validateXsd(out, o.version as MessageVersion, xsd as string);
      expect(check.errors).toEqual([]);
      expect(check.valid).toBe(true);
    }
  }, 300_000);

  it("AC 4: a signed file refuses export until the user confirms; the audit report records it", async () => {
    const bytes = new Uint8Array(readFileSync(SIGNED));
    const pay = await seedPaymentFile(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes,
      fileName: "signed.pain.001.001.09.xml",
      master,
    });
    await preflight(pay, "nordea");
    const refused = await exportBatch(pay);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { type: string }).type).toMatch(/signature_unconfirmed$/);
    const repos = forWorkspace({ workspaceId: a.id }, t.db);
    expect(await repos.exports.listByBatch(pay)).toHaveLength(0);

    const res = await exportBatch(pay, { confirmSignature: true, newMsgId: true });
    expect(res.status).toBe(201);
    const { exports } = (await res.json()) as { exports: Artefact[] };
    const pf = exports.find((e) => e.kind === "payment-file") as Artefact;
    const out = await bytesOf(pf.id);
    const o = editable(bytes, true);
    const n = editable(out, true);
    expect(gaps(out, n.ranges)).toEqual(gaps(bytes, o.ranges));
    const audit = JSON.parse(
      new TextDecoder().decode(
        await bytesOf((exports.find((e) => e.kind === "audit-json") as Artefact).id),
      ),
    ) as {
      signature: { signed: boolean; confirmed: boolean; confirmedBy: string; newMsgId: string };
    };
    expect(audit.signature).toMatchObject({
      signed: true,
      confirmed: true,
      confirmedBy: a.reviewer.id,
    });
    const read = readPain001(out);
    expect(read.ok && read.document.msgId).toBeTruthy();
    const msgId =
      read.ok && read.document.msgId
        ? new TextDecoder().decode(
            out.subarray(read.document.msgId.byteStart, read.document.msgId.byteEnd),
          )
        : null;
    expect(msgId).toBe(audit.signature.newMsgId);
    const csv = new TextDecoder().decode(
      await bytesOf((exports.find((e) => e.kind === "audit-csv") as Artefact).id),
    );
    expect(csv).toMatch(/^signature,.*confirmed/m);
  }, 120_000);
});
