/**
 * The 30-day purge (M2-23, `.kiro/specs/retention/`) on a real Postgres 17 and real pg-boss, with the
 * server started as `main.ts` starts it (MODE=worker) and the app connected as the restricted role
 * `fourx35_app` (migration 0006) through APP_DATABASE_URL:
 *   AC 2  of five batches (expired, not expired, expired+locked, expired in a sandbox before
 *         2027-01-30, expired in a sandbox after), exactly the first and last are purged; row counts
 *         per table prove the cascade (payment-file links on either side included)
 *   AC 3  audit_events keeps every earlier event of the batch plus `batch.purged`; no audit event
 *         holds address text (subject, action, data_hash and actor columns scanned)
 *   AC 4  a purge interrupted after its first delete leaves the batch intact; the retry purges it
 *   AC 5  the server start registers `retention.sweep` on a daily schedule (pg-boss getSchedules)
 * Also: the app role gets SQLSTATE 42501 for UPDATE, DELETE and TRUNCATE on decisions and
 * audit_events; the tombstone keeps sha256 only; the same file uploaded after a purge makes a new
 * batch; `llm_cache` rows older than 30 days go (the real table, migration 0009).
 * Every value is synthetic.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  createDb,
  createPool,
  type Database,
  forWorkspace,
  identityRepository,
  withTx,
} from "@4x35/db";
import { sql } from "drizzle-orm";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  rejection,
  sqlState,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import { auditHash, recordAudit } from "../../src/audit/record.js";
import { enqueueInTx, type ProcessHandle, readEnv, startProcess } from "../../src/index.js";
import { APP_ROLE, JOB_DATA_MAX_DAYS, JOB_RETENTION } from "../../src/jobs/boss.js";
import { listJobs } from "../../src/jobs/registry.js";
import {
  PURGE_STEP,
  purgeBatch,
  RETENTION_PACK_REF,
  RETENTION_PURGE_JOB,
  RETENTION_SWEEP_JOB,
  SWEEP_CRON,
  SWEEP_KEY,
  SWEEP_TZ,
  sweepRetention,
} from "../../src/modules/retention/purge-job.js";
import { urlFor, waitFor } from "../support.js";

/** A test-only password for the app role on the local or CI cluster (not a credential). */
const APP_PASSWORD = "synthetic-test-only-password";
/** The injected clocks: before and after the judge-sandbox cut-off (2027-01-30T00:00Z). */
const BEFORE = new Date("2027-01-20T12:00:00.000Z");
const AFTER = new Date("2027-02-01T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

const TABLES = [
  "records",
  "proposals",
  "decisions",
  "payment_file_links",
  "preflight_runs",
  "exports",
] as const;
type Table = (typeof TABLES)[number];
type Seeded = Record<Table, string[]>;

interface SeededBatch {
  readonly id: string;
  readonly workspaceId: string;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly rows: Seeded;
}

/** Address text the seeded records hold (scanned for in the audit log). */
const ADDRESS_TEXT: string[] = [];

function appUrl(dbName: string): string {
  const url = new URL(urlFor(dbName));
  url.username = APP_ROLE;
  url.password = APP_PASSWORD;
  return url.toString();
}

describe.skipIf(!hasDatabase)("30-day purge (M2-23, real Postgres + pg-boss, app role)", () => {
  let t: TestDb;
  let appPool: pg.Pool;
  let appDb: Database;
  let handle: ProcessHandle;
  let userId: string;
  let normalWs: string;
  let sandboxWs: string;
  const batches: SeededBatch[] = [];

  /** One batch with two records and a row in every child table; `createdAt` sets purge_after. */
  async function seed(label: string, workspaceId: string, createdAt: Date): Promise<SeededBatch> {
    const repos = forWorkspace({ workspaceId }, t.db);
    const bytes = new Uint8Array(randomBytes(24));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const batch = await repos.batches.insert({
      kind: "master_list",
      format: "csv",
      original: bytes,
      sha256,
      fileName: `synthetic-${label}.csv`,
      encoding: "utf-8",
      columnMap: { name: "Name" },
      packId: "synthetic-pack",
      packVersion: "1.0.0",
      form: "structured",
      createdBy: userId,
      createdAt,
    });
    const rows: Seeded = {
      records: [],
      proposals: [],
      decisions: [],
      payment_file_links: [],
      preflight_runs: [],
      exports: [],
    };
    for (let i = 0; i < 2; i++) {
      const lines = [`${label}-${i} Syntheticweg ${10 + i}`, `9${i}99 Fictionville`];
      ADDRESS_TEXT.push(...lines);
      const r = await repos.records.insert({
        batchId: batch.id,
        location: { kind: "cell", sheet: null, row: i + 2, columns: ["B"] },
        partyRole: "creditor",
        name: `Synthetic Supplier ${label}-${i}`,
        originalLines: lines,
      });
      rows.records.push(r.id);
      const p = await repos.proposals.insert({
        recordId: r.id,
        packId: "synthetic-pack",
        packVersion: "1.0.0",
        fields: [],
        findings: [],
        rejected: [],
      });
      rows.proposals.push(p.id);
      if (i === 0) {
        const d = await repos.decisions.insert({
          recordId: r.id,
          proposalId: p.id,
          action: "approve",
          actorId: userId,
          actorKind: "session",
        });
        rows.decisions.push(d.id);
      }
    }
    const link = await repos.paymentFileLinks.insert({
      paymentBatchId: batch.id,
      partyLocation: { kind: "cell", sheet: null, row: 2, columns: ["B"] },
      masterRecordId: null,
      matchKey: "synthetic",
      status: "none",
    });
    rows.payment_file_links.push(link.id);
    const run = await repos.preflightRuns.insert({
      batchId: batch.id,
      packId: "synthetic-pack",
      packVersion: "1.0.0",
      results: [],
      summary: {},
    });
    rows.preflight_runs.push(run.id);
    const exp = await repos.exports.insert({
      batchId: batch.id,
      kind: "findings-csv",
      bytes: new TextEncoder().encode("synthetic export"),
      sha256: createHash("sha256").update("synthetic export").digest("hex"),
      actorId: userId,
      actorKind: "session",
    });
    rows.exports.push(exp.id);
    await recordAudit(t.db, {
      workspaceId,
      actor: userId,
      actorKind: "session",
      action: "batch.uploaded",
      subject: `batch:${batch.id}`,
      data: { sha256 },
    });
    return { id: batch.id, workspaceId, sha256, bytes, rows };
  }

  /** How many of the batch's seeded rows still exist, per table. */
  async function remaining(b: SeededBatch): Promise<Record<Table, number>> {
    const out = {} as Record<Table, number>;
    for (const table of TABLES) {
      const res = await t.pool.query<{ n: number }>(
        `select count(*)::int as n from ${table} where id = any($1::uuid[])`,
        [b.rows[table]],
      );
      out[table] = res.rows[0]?.n ?? -1;
    }
    return out;
  }

  const seededCounts = (b: SeededBatch) =>
    Object.fromEntries(TABLES.map((tb) => [tb, b.rows[tb].length])) as Record<Table, number>;
  const none = Object.fromEntries(TABLES.map((tb) => [tb, 0])) as Record<Table, number>;

  async function batchRow(id: string) {
    const { rows } = await t.pool.query<{
      status: string;
      original: Buffer;
      sha256: string;
      column_map: unknown;
      file_name: string | null;
    }>("select status, original, sha256, column_map, file_name from batches where id = $1", [id]);
    return rows[0];
  }

  /** Waits until no retention job is queued, retrying or active. */
  async function retentionIdle(): Promise<void> {
    await waitFor("retention jobs to settle", async () => {
      const { rows } = await t.pool.query<{ n: number }>(
        `select count(*)::int as n from pgboss.job
          where name like 'retention.%' and state::text in ('created', 'retry', 'active')`,
      );
      return rows[0]?.n === 0 ? true : undefined;
    });
  }

  beforeAll(async () => {
    t = await createTestDatabase("purge", { migrate: true });
    // 0006 created the role without a password; the test cluster gets a test-only one.
    await t.pool.query(`ALTER ROLE ${APP_ROLE} WITH LOGIN PASSWORD '${APP_PASSWORD}'`);
    appPool = createPool({ connectionString: appUrl(t.name), max: 4 });
    appDb = createDb(appPool);

    const identity = identityRepository(t.db);
    userId = (await identity.ensureUser(`purge-${randomBytes(4).toString("hex")}@example.test`)).id;
    normalWs = (await identity.createWorkspace("Synthetic purge workspace")).id;
    sandboxWs = (await identity.createWorkspace("Synthetic judge sandbox")).id;
    await t.pool.query("update workspaces set is_sandbox = true where id = $1", [sandboxWs]);

    const old = new Date(BEFORE.getTime() - 40 * DAY); // purge_after = old + 30 d < BEFORE
    batches.push(await seed("expired", normalWs, old));
    batches.push(await seed("fresh", normalWs, new Date(AFTER.getTime() - 5 * DAY)));
    batches.push(await seed("locked", normalWs, old));
    batches.push(await seed("sandbox-before", sandboxWs, old));
    batches.push(await seed("sandbox-after", sandboxWs, old));
    await t.pool.query("update batches set locked = true where id = $1", [batches[2]?.id]);
    // A link on the master side: batch 2's payment party matched to a record of batch 1.
    const [b1, b2] = [batches[0], batches[1]];
    if (!b1 || !b2) throw new Error("seed failed");
    const cross = await forWorkspace({ workspaceId: normalWs }, t.db).paymentFileLinks.insert({
      paymentBatchId: b2.id,
      partyLocation: { kind: "cell", sheet: null, row: 3, columns: ["B"] },
      masterRecordId: b1.rows.records[0] ?? null,
      matchKey: "synthetic-cross",
      status: "matched",
    });
    b1.rows.payment_file_links.push(cross.id);

    handle = await startProcess(
      readEnv({
        MODE: "worker",
        DATABASE_URL: urlFor(t.name),
        APP_DATABASE_URL: appUrl(t.name),
        LOG_LEVEL: "error",
      }),
      { version: "0.1.0", commit: "test" },
      { pollingIntervalSeconds: 0.5 },
    );
  }, 120_000);

  afterAll(async () => {
    await handle?.stop();
    await appPool?.end();
    await t?.dropAndClose();
  }, 120_000);

  it("AC 5: the server start registers retention.sweep daily at 03:00 UTC", async () => {
    const schedules = await handle.jobs.boss.getSchedules(RETENTION_SWEEP_JOB);
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({
      name: RETENTION_SWEEP_JOB,
      cron: SWEEP_CRON,
      timezone: SWEEP_TZ,
    });
    expect(SWEEP_CRON).toBe("0 3 * * *");
    expect(schedules[0]?.data).toEqual({ key: SWEEP_KEY, payload: {} });
    console.log(
      `AC 5: schedule ${JSON.stringify({ cron: schedules[0]?.cron, tz: schedules[0]?.timezone })}`,
    );
  });

  it("the app role cannot UPDATE, DELETE or TRUNCATE decisions or audit_events (42501)", async () => {
    for (const table of ["decisions", "audit_events"]) {
      for (const stmt of [
        `update ${table} set id = id`,
        `delete from ${table}`,
        `truncate ${table}`,
      ]) {
        const err = await rejection(appPool.query(stmt));
        expect(sqlState(err), stmt).toBe("42501");
      }
      const ok = await appPool.query(`select count(*) from ${table}`);
      expect(ok.rowCount).toBe(1);
    }
    const who = await appPool.query<{ u: string }>("select current_user as u");
    expect(who.rows[0]?.u).toBe(APP_ROLE);
  });

  it("AC 2: of the five batches, a sweep before the cut-off purges only the expired one", async () => {
    const before = await Promise.all(batches.map(remaining));
    expect(before).toEqual(batches.map(seededCounts));
    await withTx(appDb, (tx) =>
      enqueueInTx(tx, RETENTION_SWEEP_JOB, { now: BEFORE.toISOString() }, SWEEP_KEY),
    );
    await waitFor("batch 1 purged", async () =>
      (await batchRow(batches[0]?.id ?? ""))?.status === "purged" ? true : undefined,
    );
    await retentionIdle();
    const after = await Promise.all(batches.map(remaining));
    expect(after[0]).toEqual(none);
    for (const i of [1, 2, 3, 4]) {
      const b = batches[i] as SeededBatch;
      expect(after[i], `batch ${i + 1}`).toEqual(seededCounts(b));
      expect((await batchRow(b.id))?.status).toBe("uploaded");
    }
    // Batch 2's own link stays: only the link whose master record was in batch 1 went.
    console.log(
      `AC 2 (sweep at ${BEFORE.toISOString()}): before ${JSON.stringify(before)} after ${JSON.stringify(after)}`,
    );
  });

  it("AC 2: after the cut-off, the expired sandbox batch is purged by its purge job (injected clock)", async () => {
    // A sweep after the cut-off would select both sandbox batches (rolled back here: selection only).
    const selected = await rejection(
      withTx(appDb, async (tx) => {
        const r = await sweepRetention(tx, AFTER);
        throw Object.assign(new Error("rollback"), { enqueued: r.enqueued });
      }),
    );
    expect(new Set((selected as { enqueued: string[] }).enqueued)).toEqual(
      new Set([batches[3]?.id, batches[4]?.id]),
    );
    const b5 = batches[4] as SeededBatch;
    await withTx(appDb, (tx) =>
      enqueueInTx(
        tx,
        RETENTION_PURGE_JOB,
        { workspaceId: b5.workspaceId, batchId: b5.id, now: AFTER.toISOString() },
        { batchId: b5.id, packRef: RETENTION_PACK_REF, step: PURGE_STEP, chunk: 0 },
      ),
    );
    await waitFor("batch 5 purged", async () =>
      (await batchRow(b5.id))?.status === "purged" ? true : undefined,
    );
    await retentionIdle();
    const counts = await Promise.all(batches.map(remaining));
    const statuses = await Promise.all(batches.map(async (b) => (await batchRow(b.id))?.status));
    expect(statuses).toEqual(["purged", "uploaded", "uploaded", "uploaded", "purged"]);
    expect(counts).toEqual([
      none,
      seededCounts(batches[1] as SeededBatch),
      seededCounts(batches[2] as SeededBatch),
      seededCounts(batches[3] as SeededBatch),
      none,
    ]);
    console.log(
      `AC 2 final: statuses ${JSON.stringify(statuses)} counts ${JSON.stringify(counts)}`,
    );
  });

  it("T2/tombstone: a purged batch keeps its sha256 only; the same file uploads as a new batch", async () => {
    for (const b of [batches[0], batches[4]] as SeededBatch[]) {
      const row = await batchRow(b.id);
      expect(row?.original.length).toBe(0);
      expect(row?.sha256).toBe(b.sha256);
      expect(row?.column_map).toBeNull();
      expect(row?.file_name).toBeNull();
    }
    const b1 = batches[0] as SeededBatch;
    const upload = {
      kind: "master_list",
      format: "csv",
      original: b1.bytes,
      sha256: b1.sha256,
      encoding: "utf-8",
      packId: "synthetic-pack",
      packVersion: "1.0.0",
      form: "structured",
      createdBy: userId,
      // Fresh at every injected clock of this file, so later sweeps leave it alone.
      createdAt: AFTER,
    };
    const repos = forWorkspace({ workspaceId: b1.workspaceId }, appDb);
    const again = await repos.batches.insertOrGetExisting(upload);
    expect(again.created).toBe(true);
    expect(again.row.id).not.toBe(b1.id);
    // A second live batch with the same dedup key is still the existing one.
    const twice = await repos.batches.insertOrGetExisting(upload);
    expect(twice).toMatchObject({ created: false, row: { id: again.row.id } });
    // A tombstone cannot get bytes back, and a live batch still cannot change its bytes.
    expect(
      sqlState(
        await rejection(
          appPool.query("update batches set original = '\\x00' where id = $1", [b1.id]),
        ),
      ),
    ).toBe("P0001");
    expect(
      sqlState(
        await rejection(
          appPool.query("update batches set original = '' where id = $1", [again.row.id]),
        ),
      ),
    ).toBe("P0001");
  });

  it("AC 3: audit keeps every earlier event plus batch.purged, and holds no address text", async () => {
    const { rows } = await t.pool.query<{
      action: string;
      subject: string;
      data_hash: string;
      actor_id: string | null;
      actor_kind: string;
      workspace_id: string | null;
    }>(
      "select action, subject, data_hash, actor_id::text, actor_kind, workspace_id::text from audit_events",
    );
    for (const b of [batches[0], batches[4]] as SeededBatch[]) {
      const mine = rows.filter((r) => r.subject === `batch:${b.id}`);
      expect(mine.map((r) => r.action).sort()).toEqual(["batch.purged", "batch.uploaded"]);
      const purged = mine.find((r) => r.action === "batch.purged");
      expect(purged).toMatchObject({
        actor_kind: "system",
        actor_id: null,
        workspace_id: b.workspaceId,
      });
      const counts = {
        exports: b.rows.exports.length,
        preflightRuns: b.rows.preflight_runs.length,
        paymentFileLinks: b.rows.payment_file_links.length,
        decisions: b.rows.decisions.length,
        proposals: b.rows.proposals.length,
        records: b.rows.records.length,
      };
      // The hash is of the sha256 and the counts, nothing else.
      expect(purged?.data_hash).toBe(auditHash({ sha256: b.sha256, ...counts }));
    }
    for (const b of batches.slice(1, 4)) {
      expect(rows.filter((r) => r.subject === `batch:${b.id}`).map((r) => r.action)).toEqual([
        "batch.uploaded",
      ]);
    }
    const text = rows
      .map((r) => Object.values(r).join(" "))
      .join("\n")
      .toLowerCase();
    for (const needle of [
      ...ADDRESS_TEXT,
      "syntheticweg",
      "fictionville",
      "synthetic supplier",
      ".csv",
    ]) {
      expect(text.includes(needle.toLowerCase()), needle).toBe(false);
    }
    for (const r of rows) expect(r.data_hash).toMatch(/^[0-9a-f]{64}$/);
    console.log(
      `AC 3: ${rows.length} audit rows scanned, ${ADDRESS_TEXT.length} address lines absent`,
    );
  });

  it("T3: a second sweep and a replayed purge job change nothing", async () => {
    const auditBefore = (await t.pool.query("select count(*)::int as n from audit_events")).rows[0];
    await withTx(appDb, (tx) =>
      enqueueInTx(
        tx,
        RETENTION_SWEEP_JOB,
        { now: BEFORE.toISOString() },
        { ...SWEEP_KEY, chunk: 1 },
      ),
    );
    await retentionIdle();
    const b1 = batches[0] as SeededBatch;
    const replay = await withTx(appDb, (tx) =>
      purgeBatch(tx, { workspaceId: b1.workspaceId, batchId: b1.id, now: AFTER.toISOString() }),
    );
    expect(replay).toEqual({ purged: false, reason: "not_eligible" });
    const auditAfter = (await t.pool.query("select count(*)::int as n from audit_events")).rows[0];
    expect(auditAfter).toEqual(auditBefore);
  });

  it("AC 4: a purge interrupted after its first delete rolls back fully; the retry purges", async () => {
    const ws = (await identityRepository(t.db).createWorkspace("Synthetic interrupted purge")).id;
    const b = await seed("interrupted", ws, new Date(BEFORE.getTime() - 40 * DAY));
    const payload = { workspaceId: ws, batchId: b.id, now: BEFORE.toISOString() };
    const steps: string[] = [];
    const err = await rejection(
      withTx(appDb, (tx) =>
        purgeBatch(tx, payload, {
          afterStep: (s) => {
            steps.push(s);
            throw new Error("forced failure after the first delete");
          },
        }),
      ),
    );
    expect((err as Error).message).toBe("forced failure after the first delete");
    expect(steps).toEqual(["exports"]);
    expect(await remaining(b)).toEqual(seededCounts(b));
    const row = await batchRow(b.id);
    expect(row?.status).toBe("uploaded");
    expect(Buffer.compare(row?.original ?? Buffer.alloc(0), Buffer.from(b.bytes))).toBe(0);
    const purgedEvents = await t.pool.query(
      "select 1 from audit_events where subject = $1 and action = 'batch.purged'",
      [`batch:${b.id}`],
    );
    expect(purgedEvents.rowCount).toBe(0);

    const retry = await withTx(appDb, (tx) => purgeBatch(tx, payload));
    expect(retry.purged).toBe(true);
    expect(await remaining(b)).toEqual(none);
    expect((await batchRow(b.id))?.status).toBe("purged");
  });

  it("purge jobs are timed in job_timings and nothing went to the dead-letter queue", async () => {
    const { rows } = await t.pool.query<{ kind: string; outcome: string; n: number }>(
      "select kind, outcome, count(*)::int as n from job_timings where kind like 'retention.%' group by 1, 2 order by 1, 2",
    );
    expect(rows).toEqual([
      { kind: RETENTION_PURGE_JOB, outcome: "completed", n: 2 },
      { kind: RETENTION_SWEEP_JOB, outcome: "completed", n: 2 },
    ]);
    const dlq = await t.pool.query("select 1 from pgboss.job where name like 'retention.%.dlq'");
    expect(dlq.rowCount).toBe(0);
  });

  it("BL-01 7191122789: every pg-boss queue drops job data and errors within the 30-day window", async () => {
    expect(JOB_DATA_MAX_DAYS).toBeLessThan(30);
    const names = listJobs().flatMap((d) => [d.kind, d.deadLetter]);
    expect(names).toContain(RETENTION_PURGE_JOB);
    for (const name of names) {
      const q = await handle.jobs.boss.getQueue(name);
      expect(q, name).toMatchObject(JOB_RETENTION);
    }
    console.log(`pg-boss retention: ${names.length} queues, worst case ${JOB_DATA_MAX_DAYS} days`);
  });

  it("llm_cache rows older than 30 days are deleted from the real table (M2-14, BL-01 7274811630)", async () => {
    expect(await withTx(appDb, (tx) => sweepRetention(tx, new Date(0)))).toEqual({
      enqueued: [],
      llmCacheDeleted: 0,
    });
    // Migration 0009's table, written as the owner; the sweep runs as the restricted app role.
    await t.pool.query(
      `insert into llm_cache (record_hash, prompt_version, model, response, input_tokens, output_tokens, cost_usd, at)
       values ('old', 'labeller-v1', 'claude-haiku-5-5', '[]', 1, 1, 0, $1),
              ('new', 'labeller-v1', 'claude-haiku-5-5', '[]', 1, 1, 0, $2)`,
      [new Date(BEFORE.getTime() - 31 * DAY), new Date(BEFORE.getTime() - 29 * DAY)],
    );
    // Rolled back, like the stand-in test before it: the sweep must not enqueue purges for the
    // batches later tests use.
    const res = await withTx(appDb, async (tx) => {
      const r = await sweepRetention(tx, BEFORE);
      const left = await tx.execute<{ record_hash: string }>(
        sql`select record_hash from llm_cache order by 1`,
      );
      throw Object.assign(new Error("rollback"), { r, left: left.rows.map((x) => x.record_hash) });
    }).catch((e: { r?: unknown; left?: unknown }) => e);
    expect(res).toMatchObject({ r: { llmCacheDeleted: 1 }, left: ["new"] });
    await t.pool.query("delete from llm_cache");
  });
});
