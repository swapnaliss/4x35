/**
 * The thin slice end to end through the HTTP app and real pg-boss workers, on a real Postgres 17
 * (M1-07). Upload `m1-slice-50.csv` → parse job → structuring jobs → health report → export.
 *   P-upload-dedup               the same file twice: the same batch, one set of records (AC 3)
 *   P-original-bytes-unchanged   the exported original's sha256 equals the upload's (AC 2)
 *   findings CSV                 escaped cells; only "proposed (not approved)" adds a value (AC 5)
 *   rollback                     a forced failure after insert leaves no batch and no job (AC 6)
 *   status scope                 another workspace's batch id answers 404 (BL-01 7190153753)
 */
import { createHash } from "node:crypto";
import { escapeCell, FORMULA_PREFIXES } from "@4x35/core";
import { forWorkspace } from "@4x35/db";
import Papa from "papaparse";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import type { App } from "../src/app.js";
import { FINDINGS_HEADER, LOCATION_HEADER, PROPOSED_HEADER } from "../src/export/build.js";
import { checkCsv } from "../src/ingest/csv.js";
import { PARSE_CSV_JOB } from "../src/ingest/parse-csv.job.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "./identity-support.js";
import { csvForm, fixtureBytes, syntheticCsv } from "./slice-support.js";
import { urlFor, waitFor } from "./support.js";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe.skipIf(!hasDatabase)("thin slice (M1-07, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let a: SeededWorkspace;
  let b: SeededWorkspace;
  let owner: TestSession;
  let reviewer: TestSession;

  beforeAll(async () => {
    t = await createTestDatabase("slice", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    a = await seedWorkspace(t.db, "slice-a");
    b = await seedWorkspace(t.db, "slice-b");
    owner = await sessionFor(t.db, a.owner.id);
    reviewer = await sessionFor(t.db, a.reviewer.id);
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  const base = (w: SeededWorkspace) => `/api/v1/workspaces/${w.id}/batches`;

  async function upload(w: SeededWorkspace, s: TestSession, bytes: Uint8Array, form?: string) {
    return call(app, base(w), { method: "POST", session: s, body: csvForm(bytes, form) });
  }

  async function statusOf(w: SeededWorkspace, s: TestSession, batchId: string) {
    const res = await call(app, `${base(w)}/${batchId}/status`, { session: s });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      batch: { status: string; failureReason: string | null; recordCount: number };
      progress: { records: Record<string, number>; jobs: Record<string, number> };
    };
  }

  async function settled(w: SeededWorkspace, s: TestSession, batchId: string) {
    return waitFor(`batch ${batchId} settled`, async () => {
      const st = await statusOf(w, s, batchId);
      return ["ready_for_review", "failed"].includes(st.batch.status) ? st : undefined;
    });
  }

  const parseJobs = async () =>
    (
      await t.pool.query<{ n: number }>(
        "select count(*)::int as n from pgboss.job where name = $1",
        [PARSE_CSV_JOB],
      )
    ).rows[0]?.n ?? 0;

  let sliceBatch = "";

  it("slice: upload m1-slice-50.csv → ready_for_review → report (50 records, per country, core-minimal@0.1.0)", async () => {
    const res = await upload(a, reviewer, fixtureBytes());
    expect(res.status).toBe(201);
    const { batch } = (await res.json()) as { batch: { id: string; sha256: string } };
    expect(batch.sha256).toBe(sha(fixtureBytes()));
    sliceBatch = batch.id;

    const st = await settled(a, reviewer, batch.id);
    expect(st.batch.status).toBe("ready_for_review");
    expect(st.batch.recordCount).toBe(50);
    expect(st.progress.records.pending).toBe(0);
    // M2-13: the DE GB FR NL ES IT parsers settle TwnNm for 23 records (4 DE, 3 GB, 4 FR, 4 NL, 4 ES,
    // 4 IT); the other 27 (no country, or a country without an M2-13 parser) still lack TwnNm.
    // Table v2, C6 (owner decision 2026-12-02, #47): every row is `<n> Sample Street / Unit <n> /
    // <postcode> <town> / <country>`, and no parser consumes both address lines (DE reads `Unit 1`
    // as the street and drops `1 Sample Street`; FR leaves both), so none of the 23 is complete and
    // all 50 need review. The pack check below still passes those 23.
    expect(st.progress.records.needs_review).toBe(50);
    expect(st.progress.records.auto_approvable).toBe(0);
    const reasons = (
      await t.pool.query<{ reasons: string[] }>(
        `select p.classification->'reasons' as reasons
           from records r join proposals p on p.record_id = r.id
          where r.batch_id = $1`,
        [batch.id],
      )
    ).rows.map((r) => r.reasons);
    expect(reasons).toHaveLength(50);
    expect(reasons.filter((r) => r.includes("classify.reason.unconsumed_input"))).toHaveLength(50);

    const rep = await call(app, `${base(a)}/${batch.id}/report`, { session: reviewer });
    expect(rep.status).toBe(200);
    const report = (await rep.json()) as {
      checkedAgainst: string;
      complete: boolean;
      totals: { records: number; pass: number; fail: number };
      byCountry: { country: string | null; records: number }[];
      byCheck: { ruleId: string; records: number }[];
    };
    expect(report.checkedAgainst).toBe("checked against core-minimal@0.1.0");
    expect(report.complete).toBe(true);
    expect(report.totals).toEqual({ records: 50, checked: 50, pass: 23, fail: 27 });
    const coded = report.byCountry.filter((c) => c.country !== null);
    expect(coded.map((c) => c.country).sort()).toEqual(
      ["AT", "BE", "CH", "DE", "ES", "FR", "GB", "IE", "IT", "NL", "PL", "SE"].sort(),
    );
    // M2-10: names and alpha-3 codes resolve through country-alias (8 rows) and two postcode shapes
    // are unique to one country (IE Eircode, PL 00-001): 36 + 8 + 2 coded; 4 rows name no country.
    expect(coded.reduce((n, c) => n + c.records, 0)).toBe(46);
    expect(report.byCountry.find((c) => c.country === null)?.records).toBe(4);
    expect(report.byCheck).toEqual([
      expect.objectContaining({ ruleId: "ctry.missing", records: 4 }),
      expect.objectContaining({ ruleId: "twnnm.missing", records: 27 }),
    ]);
    console.log(`slice report: ${JSON.stringify(report.byCountry)}`);
  });

  it("P-upload-dedup: the same file, pack and form again returns the same batch id and one set of records", async () => {
    const jobsBefore = await parseJobs();
    const again = await upload(a, owner, fixtureBytes());
    expect(again.status).toBe(200);
    const body = (await again.json()) as { batch: { id: string }; duplicate: boolean };
    expect(body.duplicate).toBe(true);
    expect(body.batch.id).toBe(sliceBatch);
    expect(await parseJobs()).toBe(jobsBefore);
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(sliceBatch);
    expect(records).toHaveLength(50);
    // The other form is another batch; another workspace is another batch too.
    const structured = await upload(a, owner, fixtureBytes(), "structured");
    expect(structured.status).toBe(201);
    const other = await upload(b, await sessionFor(t.db, b.owner.id), fixtureBytes());
    expect(other.status).toBe(201);
  });

  it("P-upload-dedup: two concurrent uploads of one new file make one batch", async () => {
    const bytes = syntheticCsv(3);
    const [r1, r2] = await Promise.all([upload(a, owner, bytes), upload(a, owner, bytes)]);
    const ids = [
      ((await r1.json()) as { batch: { id: string } }).batch.id,
      ((await r2.json()) as { batch: { id: string } }).batch.id,
    ];
    expect([r1.status, r2.status].sort()).toEqual([200, 201]);
    expect(ids[0]).toBe(ids[1]);
    await settled(a, owner, ids[0] ?? "");
    expect(
      await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(ids[0] ?? ""),
    ).toHaveLength(3);
  });

  it("P-original-bytes-unchanged: export → the original artefact's sha256 and bytes equal the upload's", async () => {
    const res = await call(app, `${base(a)}/${sliceBatch}/exports`, {
      method: "POST",
      session: reviewer,
    });
    expect(res.status).toBe(201);
    const { exports } = (await res.json()) as {
      exports: { id: string; kind: string; sha256: string }[];
    };
    // M2-22 adds the corrected list and the audit report to the same export.
    expect(exports.map((e) => e.kind)).toEqual(
      expect.arrayContaining(["original", "findings-csv", "corrected-list", "audit-csv"]),
    );
    const original = exports.find((e) => e.kind === "original");
    expect(original?.sha256).toBe(sha(fixtureBytes()));
    const dl = await call(app, `${base(a)}/${sliceBatch}/exports/${original?.id}`, {
      session: reviewer,
    });
    expect(dl.status).toBe(200);
    // M2-22: the download keeps the uploaded file's name.
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment; filename="/);
    const bytes = new Uint8Array(await dl.arrayBuffer());
    expect(sha(bytes)).toBe(sha(fixtureBytes()));
    expect(Buffer.from(bytes).equals(Buffer.from(fixtureBytes()))).toBe(true);
    // Stored rows carry sha256 and actor.
    const rows = await forWorkspace({ workspaceId: a.id }, t.db).exports.listByBatch(sliceBatch);
    expect(rows.every((r) => r.actorId === a.reviewer.id && r.actorKind === "session")).toBe(true);
  });

  it("findings CSV: every cell escaped; outside 'proposed (not approved)' every value is the original row's", async () => {
    const res = await call(app, `${base(a)}/${sliceBatch}/exports`, {
      method: "POST",
      session: owner,
    });
    const { exports } = (await res.json()) as { exports: { id: string; kind: string }[] };
    const findings = exports.find((e) => e.kind === "findings-csv");
    const dl = await call(app, `${base(a)}/${sliceBatch}/exports/${findings?.id}`, {
      session: owner,
    });
    const text = await dl.text();
    const out = Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy" }).data;
    const checked = checkCsv(fixtureBytes());
    if (!checked.ok) throw new Error("fixture does not parse");
    const original = {
      header: checked.table.headers,
      rows: checked.table.rows.map((r) => r.cells),
    };
    const [header = [], ...rows] = out;
    expect(header).toEqual([LOCATION_HEADER, ...original.header, FINDINGS_HEADER, PROPOSED_HEADER]);
    expect(rows).toHaveLength(50);
    let escaped = 0;
    for (const [i, row] of rows.entries()) {
      for (const cell of row) {
        expect(
          FORMULA_PREFIXES.some((p) => cell.startsWith(p)),
          cell,
        ).toBe(false);
      }
      expect(row[0]).toBe(`row ${i + 2}`);
      const cells = row.slice(1, 1 + original.header.length);
      const source = original.rows[i] ?? [];
      cells.forEach((cell, j) => {
        expect(cell).toBe(escapeCell(source[j] ?? ""));
        if (cell !== (source[j] ?? "")) escaped++;
      });
      const f = row[1 + original.header.length] ?? "";
      const ids = ["ctry.missing", "twnnm.missing", "country.unknown", "country.conflict"];
      // M2-13: a record whose TwnNm a parser settled has no finding at all (empty cell).
      expect(f === "" || f.split("; ").every((id) => ids.includes(id))).toBe(true);
      expect(row[2 + original.header.length] ?? "").toMatch(/^(Ctry=[A-Z]{2})?$/);
    }
    expect(escaped).toBe(3); // "=Fictional…", "@Fictional…", "-2 Basement Level"
  });

  it("rollback: a forced failure after insert leaves no batch and no job", async () => {
    const bytes = syntheticCsv(2);
    const jobsBefore = await parseJobs();
    await expect(
      ingestUpload(
        t.db,
        { workspaceId: a.id, userId: a.owner.id, bytes, form: "hybrid" },
        {
          afterInsert: async () => {
            throw new Error("forced failure after insert");
          },
        },
      ),
    ).rejects.toThrow("forced failure after insert");
    const batches = await t.pool.query("select id from batches where sha256 = $1", [sha(bytes)]);
    expect(batches.rows).toHaveLength(0);
    expect(await parseJobs()).toBe(jobsBefore);
    // And the same file then uploads normally.
    expect((await upload(a, owner, bytes)).status).toBe(201);
  });

  it("a CSV without address columns fails the batch with a readable reason; an undecodable file is 422 and failed", async () => {
    const noAddress = new TextEncoder().encode("name,city,country\nExample Ltd,Sampleton,DE\n");
    const res = await upload(a, owner, noAddress);
    expect(res.status).toBe(201);
    const { batch } = (await res.json()) as { batch: { id: string } };
    const st = await settled(a, owner, batch.id);
    expect(st.batch.status).toBe("failed");
    expect(st.batch.failureReason).toBe("csv.no_address_columns");

    // M2-01: no supported encoding decodes 0x8D before a comma (Shift_JIS lead byte, undefined in
    // Windows-1252, a C1 control in ISO-8859-1), so the upload is rejected and the batch is failed.
    const undecodable = new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x8d, 0x2c, 0x63, 0x0a]);
    const bad = await upload(a, owner, undecodable);
    expect(bad.status).toBe(422);
    expect(bad.headers.get("content-type")).toBe("application/problem+json");
    const body = (await bad.json()) as { batchId: string; reason: string };
    expect(body.reason).toBe("csv.decode_error");
    expect((await statusOf(a, owner, body.batchId)).batch.status).toBe("failed");
  });

  it("P-cross-workspace-denied: another workspace's batch id under this workspace answers 404 (status, report, export)", async () => {
    const bOwner = await sessionFor(t.db, b.owner.id);
    const res = await upload(b, bOwner, syntheticCsv(1));
    const { batch } = (await res.json()) as { batch: { id: string } };
    await settled(b, bOwner, batch.id);
    for (const [method, suffix] of [
      ["GET", "status"],
      ["GET", "report"],
      ["POST", "exports"],
    ] as const) {
      const r = await call(app, `${base(a)}/${batch.id}/${suffix}`, { method, session: owner });
      expect(r.status, suffix).toBe(404);
      expect(await r.text()).not.toContain(batch.id);
    }
    const exportsOfB = await forWorkspace({ workspaceId: b.id }, t.db).exports.listByBatch(
      batch.id,
    );
    expect(exportsOfB).toHaveLength(0);
  });

  it("the batch list shows the workspace's batches without their bytes, newest first", async () => {
    const res = await call(app, base(a), { session: reviewer });
    expect(res.status).toBe(200);
    const { batches } = (await res.json()) as {
      batches: { id: string; size: number; recordCount: number }[];
    };
    const slice = batches.find((x) => x.id === sliceBatch);
    expect(slice).toEqual(
      expect.objectContaining({ size: fixtureBytes().byteLength, recordCount: 50 }),
    );
    expect(JSON.stringify(batches)).not.toContain("Sample Street");
  });
});
