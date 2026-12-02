/**
 * The structuring job's classification step on a real Postgres 17 with real pg-boss workers (M2-15
 * AC 3 and AC 4). Twenty synthetic records: the first 8 rows of the demo master list
 * (`data/demo/contractors.csv`, M2-24) and the 12 parties of the pain.001 ingest fixture
 * (`fixtures/ingest/pain001/pain.001.001.09-default-lf-spaces.xml`, fictional parties, uploaded for
 * the hybrid form). Each record lands in exactly one of `auto_approvable | needs_review |
 * already_valid`, and its Proposal row holds the confidence, the risk and the classification
 * (state, reasons, threshold, table version). Re-running on unchanged data changes nothing.
 */
import { readFileSync } from "node:fs";
import {
  CLASSIFIED_STATES,
  CORE_MINIMAL_CLASSIFY_PACK,
  classify,
  DEFAULT_AUTO_APPROVE_THRESHOLD,
  type Element,
  type RecordLocation,
  type TargetForm,
  unconsumedInput,
} from "@4x35/core";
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
  classifyInput,
  readerFindingCodes,
  STRUCTURE_COUNTRY_JOB,
  sourceElements,
  structureChunk,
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

const ROOT = new URL("../../../../", import.meta.url);
/** Header plus the first 8 data rows of the synthetic demo master list. */
function contractors8(): Uint8Array {
  const text = readFileSync(new URL("data/demo/contractors.csv", ROOT), "utf8");
  return new TextEncoder().encode(`${text.split("\n").slice(0, 9).join("\n")}\n`);
}
const PAIN001 = "pain.001.001.09-default-lf-spaces.xml";
const pain001 = () =>
  new Uint8Array(readFileSync(new URL(`fixtures/ingest/pain001/${PAIN001}`, ROOT)));
function xmlForm(bytes: Uint8Array, form: TargetForm): FormData {
  const fd = new FormData();
  fd.append("file", new File([bytes], PAIN001, { type: "application/xml" }));
  fd.append("form", form);
  return fd;
}

interface Row {
  record_id: string;
  batch_id: string;
  status: string;
  form: TargetForm;
  original_lines: string[];
  location: RecordLocation;
  name: string | null;
  fields: {
    element: Element;
    index: number;
    value: string;
    provenance: { kind: "span" };
    origin?: "llm";
    confidence: number | null;
  }[];
  findings: { ruleId: string; severity: "reject" | "strip" | "warn"; target: null }[];
  rejected: unknown[];
  confidence: number | null;
  risk: number | null;
  classification: {
    state: string;
    reasons: string[];
    threshold: number;
    tableVersion: string;
    pack: string;
    knownTown: { element: Element; index: number }[];
  } | null;
}

describe.skipIf(!hasDatabase)("classify job (M2-15, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let owner: TestSession;
  const batchIds: string[] = [];

  beforeAll(async () => {
    t = await createTestDatabase("classify_job", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "classify-job");
    owner = await sessionFor(t.db, ws.owner.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  const upload = async (body: FormData) => {
    const res = await call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body,
    });
    expect(res.status).toBe(201);
    const id = ((await res.json()) as { batch: { id: string } }).batch.id;
    await waitFor(`batch ${id} ready_for_review`, async () => {
      const { rows } = await t.pool.query<{ status: string }>(
        "select status from batches where id = $1",
        [id],
      );
      return rows[0]?.status === "ready_for_review" ? true : undefined;
    });
    return id;
  };

  const rows = async (): Promise<Row[]> =>
    (
      await t.pool.query<Row>(
        `select r.id as record_id, r.batch_id, r.status, b.form, r.original_lines, r.location, r.name,
                p.fields, p.findings, p.rejected, p.confidence, p.risk, p.classification
           from records r
           join batches b on b.id = r.batch_id
           join proposals p on p.record_id = r.id
          where r.batch_id = any($1::uuid[])
          order by r.batch_id, r.id`,
        [batchIds],
      )
    ).rows;

  /** Classify a stored row again from what the database holds (the stored evidence included). */
  const reclassify = (r: Row) =>
    classify(
      { fields: r.fields, findings: r.findings, rejected: r.rejected },
      CORE_MINIMAL_CLASSIFY_PACK,
      r.form,
      r.classification?.threshold ?? Number.NaN,
      {
        knownTown: r.classification?.knownTown ?? [],
        source: sourceElements({ originalLines: r.original_lines, location: r.location }),
        sourceFindings: readerFindingCodes(r.location),
        input: classifyInput({
          originalLines: r.original_lines,
          location: r.location,
          name: r.name,
        }),
      },
    );

  it("AC 3: 20 synthetic records each land in exactly one state, with confidence, risk and threshold persisted", async () => {
    batchIds.push(await upload(csvForm(contractors8())));
    batchIds.push(await upload(xmlForm(pain001(), "hybrid")));

    const all = await rows();
    expect(all).toHaveLength(20);
    expect(new Set(all.map((r) => r.record_id)).size).toBe(20);
    const counts: Record<string, number> = {};
    for (const r of all) {
      expect(CLASSIFIED_STATES, r.record_id).toContain(r.status);
      counts[r.status] = (counts[r.status] ?? 0) + 1;
      expect(r.classification?.state).toBe(r.status);
      expect(r.classification?.threshold).toBe(DEFAULT_AUTO_APPROVE_THRESHOLD);
      expect(r.classification?.tableVersion).toBe("2");
      expect(r.classification?.pack).toBe("core-minimal@0.1.0");
      expect(typeof r.confidence).toBe("number");
      expect(r.confidence).toBeGreaterThanOrEqual(0);
      expect(r.confidence).toBeLessThanOrEqual(1);
      expect(Number.isInteger(r.risk)).toBe(true);
      for (const f of r.fields) expect(typeof f.confidence).toBe("number");
      if (r.status === "needs_review") expect(r.classification?.reasons.length).toBeGreaterThan(0);
      else expect(r.classification?.reasons).toEqual([]);
      // Table v2, C6: a stored record with input text no field consumed is never auto-approvable.
      const loose = unconsumedInput(
        { fields: r.fields },
        classifyInput({ originalLines: r.original_lines, location: r.location, name: r.name }),
      );
      if (loose.length > 0) {
        expect(r.status, r.record_id).not.toBe("auto_approvable");
        if (r.status === "needs_review") {
          expect(r.classification?.reasons).toContain("classify.reason.unconsumed_input");
        }
      }
    }
    // Exactly one state per record: the three counts add up to 20.
    expect(CLASSIFIED_STATES.reduce((n, s) => n + (counts[s] ?? 0), 0)).toBe(20);
    // Every state is reached by this set (already_valid by the pain.001 hybrid and structured
    // parties).
    for (const s of CLASSIFIED_STATES) expect(counts[s] ?? 0, s).toBeGreaterThan(0);
    console.info(`classify-job: states ${JSON.stringify(counts)}`);

    // Risk tiers: an empty mandatory element ranks a record above every complete one. (An
    // already_valid record keeps its Proposal's risk but lists no reasons, so it is skipped here.)
    for (const r of all.filter((x) => x.status !== "already_valid")) {
      const empty = r.classification?.reasons.includes("classify.reason.mandatory_missing");
      const reject = r.classification?.reasons.includes("classify.reason.reject_finding");
      if (empty && !reject) expect(r.risk).toBeGreaterThan(1000);
      if (!empty && !reject) expect(r.risk).toBeLessThanOrEqual(1000);
    }

    // One structuring job per batch (one chunk each), keyed by (batch, pack, step, chunk).
    for (const id of batchIds) {
      const structure = (await jobsOfBatch(t.db, id)).filter(
        (j) => j.name === STRUCTURE_COUNTRY_JOB,
      );
      expect(structure).toHaveLength(1);
    }
  });

  it("AC 4: classifying the stored data again gives the stored state, confidence and risk", async () => {
    for (const r of await rows()) {
      const c = reclassify(r);
      expect([c.state, c.confidence, c.risk, [...c.reasons]], r.record_id).toEqual([
        r.status,
        r.confidence,
        r.risk,
        r.classification?.reasons,
      ]);
      expect(c.fields.map((f) => f.confidence)).toEqual(r.fields.map((f) => f.confidence));
    }
  });

  it("AC 4: a replayed job writes nothing; a fresh run on unchanged data gives identical results", async () => {
    const snapshot = (rs: Row[]) =>
      rs.map((r) => ({
        id: r.record_id,
        status: r.status,
        confidence: r.confidence,
        risk: r.risk,
        classification: r.classification,
        fields: r.fields,
        findings: r.findings,
      }));
    const before = snapshot(await rows());
    const runAll = async () => {
      for (const batchId of batchIds) {
        const ids = (
          await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(batchId)
        ).map((r) => r.id);
        await t.pool.query("update batches set status = 'structuring' where id = $1", [batchId]);
        await withTx(t.db, (tx) =>
          structureChunk(tx, { workspaceId: ws.id, batchId, recordIds: ids }),
        );
      }
    };

    // Replay (a redelivered job): only `pending` records get a Proposal, so nothing is written.
    await runAll();
    const replayed = await rows();
    expect(replayed).toHaveLength(20);
    expect(snapshot(replayed)).toEqual(before);

    // A fresh run: the same records back to `pending`, their Proposals removed (test setup).
    await t.pool.query(
      "delete from proposals where record_id in (select id from records where batch_id = any($1::uuid[]))",
      [batchIds],
    );
    await t.pool.query("update records set status = 'pending' where batch_id = any($1::uuid[])", [
      batchIds,
    ]);
    await runAll();
    const fresh = await rows();
    expect(fresh).toHaveLength(20);
    expect(snapshot(fresh)).toEqual(before);
  });

  it("the threshold comes from workspaces.settings.autoApproveThreshold and is stored", async () => {
    await t.pool.query(
      `update workspaces set settings = settings || '{"autoApproveThreshold": 0.99}'::jsonb where id = $1`,
      [ws.id],
    );
    const batchId = batchIds[0] as string;
    await t.pool.query(
      "delete from proposals where record_id in (select id from records where batch_id = $1)",
      [batchId],
    );
    await t.pool.query("update records set status = 'pending' where batch_id = $1", [batchId]);
    const ids = (await forWorkspace({ workspaceId: ws.id }, t.db).records.listByBatch(batchId)).map(
      (r) => r.id,
    );
    await t.pool.query("update batches set status = 'structuring' where id = $1", [batchId]);
    await withTx(t.db, (tx) => structureChunk(tx, { workspaceId: ws.id, batchId, recordIds: ids }));
    const stored = (await rows()).filter((r) => r.batch_id === batchId);
    expect(stored).toHaveLength(8);
    for (const r of stored) {
      expect(r.classification?.threshold).toBe(0.99);
      // No table score reaches 0.99, so nothing is auto-approvable at this threshold.
      expect(r.status).not.toBe("auto_approvable");
    }
  });
});
