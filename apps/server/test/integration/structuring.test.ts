/**
 * The structuring job on a real Postgres 17 with real pg-boss workers (M2-10 AC 7): an uploaded CSV
 * fixture (`fixtures/structuring/structuring-upload.csv`, fictional parties) goes through parse and
 * the structuring pipeline; every stored Proposal field passes the Proposal constructor again, the
 * country outcomes match the fixture, and re-running the same chunk writes no duplicate rows.
 */
import { readFileSync } from "node:fs";
import { buildProposal, type Candidate, CORE_MINIMAL, type Element } from "@4x35/core";
import { forWorkspace, withTx } from "@4x35/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import {
  hasReaderFindings,
  STRUCTURE_COUNTRY_JOB,
  structureChunk,
  structuringInput,
} from "../../src/modules/structuring/structure.job.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { csvForm } from "../slice-support.js";
import { jobsOfBatch, urlFor, waitFor } from "../support.js";

const FIXTURE = new URL("../../../../fixtures/structuring/structuring-upload.csv", import.meta.url);
const bytes = () => new Uint8Array(readFileSync(FIXTURE));

/** Expected Ctry and provenance per fixture row (by party name). */
const EXPECTED: Record<string, { ctry: string | null; kind?: string; finding?: string }> = {
  "Example Supplier One": { ctry: "DE", kind: "span" },
  "Example Supplier Two": { ctry: "CN", kind: "transform" },
  "Example Supplier Three": { ctry: "IT", kind: "transform" },
  "Example Supplier Four": { ctry: null, finding: "country.conflict" },
  "Example Supplier Five": { ctry: "DE", kind: "inferred" },
  "Example Supplier Six": { ctry: null, finding: "country.unknown" },
  "Example Supplier Seven": { ctry: "RU", kind: "transform" },
  "Example Supplier Eight": { ctry: "JP", kind: "transform" },
  "Example Supplier Nine": { ctry: "ES", kind: "transform" },
  "Example Supplier Ten": { ctry: "PT", kind: "span" },
};

interface StoredField {
  element: string;
  index: number;
  value: string;
  provenance: Candidate["provenance"];
}

describe.skipIf(!hasDatabase)("structuring job (M2-10, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let owner: TestSession;
  let batchId = "";

  beforeAll(async () => {
    t = await createTestDatabase("structuring", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "structuring");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  const proposalRows = async () =>
    (
      await t.pool.query<{
        record_id: string;
        name: string;
        original_lines: string[];
        fields: StoredField[];
        findings: { ruleId: string }[];
        rejected: unknown[];
      }>(
        `select p.record_id, r.name, r.original_lines, p.fields, p.findings, p.rejected
           from proposals p join records r on r.id = p.record_id
          where r.batch_id = $1 order by r.name`,
        [batchId],
      )
    ).rows;

  it("AC 7: the uploaded CSV is structured; every stored field passes the Proposal constructor", async () => {
    const res = await call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body: csvForm(bytes()),
    });
    expect(res.status).toBe(201);
    batchId = ((await res.json()) as { batch: { id: string } }).batch.id;

    await waitFor("ready_for_review", async () => {
      const { rows } = await t.pool.query<{ status: string }>(
        "select status from batches where id = $1",
        [batchId],
      );
      return rows[0]?.status === "ready_for_review" ? true : undefined;
    });

    const rows = await proposalRows();
    expect(rows).toHaveLength(10);
    expect(new Set(rows.map((r) => r.record_id)).size).toBe(10);
    for (const row of rows) {
      const want = EXPECTED[row.name];
      expect(want, row.name).toBeDefined();
      const ctry = row.fields.find((f) => f.element === "Ctry");
      expect(ctry?.value ?? null, row.name).toBe(want?.ctry);
      if (want?.kind) expect(ctry?.provenance.kind, row.name).toBe(want.kind);
      if (want?.finding) expect(row.findings.map((f) => f.ruleId)).toContain(want.finding);

      // Replay every stored field through the constructor: nothing is rejected, nothing changes.
      const rebuilt = buildProposal(
        { id: row.record_id, originalLines: row.original_lines },
        CORE_MINIMAL,
        row.fields.map((f) => ({
          element: { element: f.element as Element, index: f.index },
          value: f.value,
          provenance: f.provenance,
        })),
      );
      expect(rebuilt.rejected, row.name).toEqual([]);
      expect(rebuilt.fields.map((f) => [f.element, f.index, f.value])).toEqual(
        row.fields.map((f) => [f.element, f.index, f.value]),
      );
    }
    // One structuring job per chunk (10 records = 1 chunk), keyed by (batch, pack, step, chunk).
    const structureJobs = (await jobsOfBatch(t.db, batchId)).filter(
      (j) => j.name === STRUCTURE_COUNTRY_JOB,
    );
    expect(structureJobs).toHaveLength(1);
  });

  it("AC 7: re-running the same chunk writes no duplicate rows", async () => {
    const before = await proposalRows();
    const records = await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(batchId);
    const recordIds = records.map((r) => r.id);
    // A redelivered job can run while the batch is still structuring: put it back there (test setup).
    await t.pool.query("update batches set status = 'structuring' where id = $1", [batchId]);
    for (let i = 0; i < 2; i++) {
      await withTx(t.db, (tx) => structureChunk(tx, { workspaceId: ws.id, batchId, recordIds }));
    }
    const after = await proposalRows();
    expect(after).toHaveLength(before.length);
    expect(after.map((r) => r.record_id).sort()).toEqual(before.map((r) => r.record_id).sort());
    const { rows } = await t.pool.query<{ status: string }>(
      "select status from batches where id = $1",
      [batchId],
    );
    expect(rows[0]?.status).toBe("ready_for_review");
  });

  it("a record with reader findings goes to review (BL-01 7274858566)", async () => {
    const loc = { kind: "cell" as const, sheet: "Sheet1", row: 2, columns: ["address1"] };
    expect(hasReaderFindings(loc)).toBe(false);
    expect(
      hasReaderFindings({
        ...loc,
        findings: [{ code: "ingest.xlsx.leading_zero_lost", column: 3, digits: 4, expected: 5 }],
      }),
    ).toBe(true);
    // End to end: a pending record whose only issue is a reader finding is set to needs_review.
    const repos = forWorkspace({ workspaceId: ws.id }, t.db);
    const rec = await repos.records.insert({
      batchId,
      location: { ...loc, findings: [{ code: "ingest.xlsx.leading_zero_lost", column: 3 }] },
      partyRole: "party",
      originalLines: ["Musterweg 4", "10115 Berlin", "DE"],
      status: "pending",
    });
    await t.pool.query("update batches set status = 'structuring' where id = $1", [batchId]);
    await withTx(t.db, (tx) =>
      structureChunk(tx, { workspaceId: ws.id, batchId, recordIds: [rec.id] }),
    );
    const { rows } = await t.pool.query<{ status: string }>(
      "select status from records where id = $1",
      [rec.id],
    );
    expect(rows[0]?.status).toBe("needs_review");
  });

  it("maps the record location to the pipeline's country field", () => {
    expect(
      structuringInput(
        {
          id: "r",
          originalLines: ["Sample Road 1", "DE"],
          location: { kind: "cell", sheet: null, row: 2, columns: ["address1", "country"] },
        },
        { address1: "address1", country: "country" },
      ),
    ).toMatchObject({ countryLine: 1, mtOptionF: false });
    expect(
      structuringInput(
        {
          id: "r",
          originalLines: ["Example 1", "Berlin", "DE"],
          location: {
            kind: "xml",
            xpath: "/Document/x",
            byteStart: 0,
            byteEnd: 1,
            lineElements: ["StrtNm", "TwnNm", "Ctry"],
          },
        },
        null,
      ),
    ).toMatchObject({ countryLine: 2 });
    expect(
      structuringInput(
        {
          id: "r",
          originalLines: ["2/RUA EXEMPLO 5", "3/PT/LISBOA"],
          location: {
            kind: "mt",
            message: 0,
            txIndex: 1,
            tag: "59",
            option: "F",
            byteStart: 0,
            byteEnd: 1,
          },
        },
        null,
      ),
    ).toMatchObject({ countryLine: null, mtOptionF: true });
  });
});
