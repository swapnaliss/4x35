/**
 * Judge sandboxes (M3-09, `.kiro/specs/judge-sandboxes/`) on a real Postgres 17 and real pg-boss: a
 * worker started as `main.ts` starts it (MODE=worker) runs every parse and structuring job, and the
 * app connects as the restricted role `fourx35_app` (migration 0006).
 *   AC 1  P-SBX-1 (fast-check): random review actions on a sandbox, then a reset, give the seed
 *         snapshot (content hash of batches, records, proposals and decision counts), and a second
 *         reset gives it again. P-SBX-2: a reset asked for a non-sandbox workspace changes nothing,
 *         the scheduled run resets sandboxes only, and the other workspaces' hashes never move.
 *   AC 2  the 30-day purge skips a sandbox batch at 2026-12-31 and purges it at 2027-01-30.
 *   AC 3  (local part) a judge signs in and reads its own sandbox's health report with the seed;
 *         another sandbox's batches answer 404 (the authZ row for sandbox users).
 *   AC 4  (local part) `sandbox.reset` (03:00 UTC) and `sandbox.check` (03:30 UTC) are registered and
 *         listed by the owner's admin view; a reset through the job writes a `sandbox.reset` audit
 *         event and `job_timings` rows; the synthetic check passes on `synthetic-check`.
 * Also: sessions survive a reset; the LLM step cannot be turned on in a sandbox (409).
 * Every value is synthetic.
 */
import { createHash, randomBytes } from "node:crypto";
import { stableStringify } from "@4x35/core";
import {
  createDb,
  createPool,
  type Database,
  type Executor,
  forWorkspace,
  identityRepository,
  sandboxDirectory,
  withTx,
} from "@4x35/db";
import { sql } from "drizzle-orm";
import fc from "fast-check";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import type { App } from "../src/app.js";
import { enqueueInTx, type ProcessHandle, readEnv, startProcess } from "../src/index.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { APP_ROLE } from "../src/jobs/boss.js";
import { purgeBatch, sweepRetention } from "../src/modules/retention/purge-job.js";
import { decideOnRecord } from "../src/modules/review/service.js";
import { type JudgeCredential, provisionSandboxes } from "../src/sandbox/provision.js";
import {
  CHECK_CRON,
  checkSandbox,
  enqueueSandboxResets,
  RESET_CRON,
  RESET_KEY,
  resetSandbox,
  runSyntheticCheck,
  SANDBOX_CHECK_JOB,
  SANDBOX_RESET_JOB,
  SANDBOX_RESET_WORKSPACE_JOB,
  SYNTHETIC_CHECK_NAME,
} from "../src/sandbox/reset.js";
import { type PreparedSeedFile, prepareSeed } from "../src/sandbox/seed.js";
import { call, sessionFor, testApp } from "./identity-support.js";
import { syntheticCsv } from "./slice-support.js";
import { urlFor, waitFor } from "./support.js";

/** A test-only password for the app role on the local or CI cluster (not a credential). */
const APP_PASSWORD = "synthetic-test-only-password";
const API = "/api/v1";
/** How long the worker gets to parse and structure the seed (994 rows) after a reset. */
const SEED_WAIT_MS = 90_000;
/** P-SBX-1 runs: each one re-seeds a sandbox twice through the real jobs. */
const PROPERTY_RUNS = 3;

function appUrl(dbName: string): string {
  const url = new URL(urlFor(dbName));
  url.username = APP_ROLE;
  url.password = APP_PASSWORD;
  return url.toString();
}

/** Keys that differ between two equal seeds: ids, foreign ids and timestamps. */
const VOLATILE = /(^id$|_id$|_at$|^at$)/;
function stable(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!VOLATILE.test(k)) out[k] = v;
  }
  return out;
}

/**
 * The content hash P-SBX-1 compares: the workspace's batches (no bytes, ids or times), their
 * records and proposals keyed by the batch's sha256 and the record's location, and the number of
 * decisions. Two equal seeds give equal hashes.
 */
async function snapshot(db: Executor, workspaceId: string): Promise<string> {
  const b = await db.execute<Record<string, unknown>>(
    sql`select sha256, kind, format, pack_id, pack_version, form, status, id as batch_ref
        from batches where workspace_id = ${workspaceId} order by sha256, status`,
  );
  const batches = b.rows.map(({ batch_ref, ...rest }) => rest);
  const r = await db.execute<Record<string, unknown>>(
    sql`select b.sha256 as batch_sha, r.* from records r join batches b on b.id = r.batch_id
        where b.workspace_id = ${workspaceId} order by b.sha256, r.location::text`,
  );
  const p = await db.execute<Record<string, unknown>>(
    sql`select b.sha256 as batch_sha, r.location::text as record_location, p.*
        from proposals p join records r on r.id = p.record_id join batches b on b.id = r.batch_id
        where b.workspace_id = ${workspaceId} order by b.sha256, r.location::text, p.created_at`,
  );
  const d = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from decisions dc join records r on r.id = dc.record_id
        join batches b on b.id = r.batch_id where b.workspace_id = ${workspaceId}`,
  );
  const content = {
    batches,
    records: r.rows.map(stable),
    proposals: p.rows.map(stable),
    decisions: d.rows[0]?.n ?? 0,
  };
  return createHash("sha256").update(stableStringify(content)).digest("hex");
}

describe.skipIf(!hasDatabase)("judge sandboxes (M3-09, real Postgres + pg-boss, app role)", () => {
  let t: TestDb;
  let appPool: pg.Pool;
  let appDb: Database;
  let handle: ProcessHandle;
  let app: App;
  let prepared: PreparedSeedFile[];
  let judges: readonly JudgeCredential[];
  let syntheticCheckWs: string;
  let normalWs: string;
  let seedHash: string;
  let normalHash: string;

  /** Waits until the worker brought the sandbox's seed to ready_for_review with every record. */
  async function seeded(workspaceId: string): Promise<void> {
    let last = "";
    try {
      await waitFor(
        `the seed of ${workspaceId}`,
        async () => {
          const r = await withTx(appDb, (tx) => checkSandbox(tx, workspaceId));
          last = r.files.map((f) => `${f.file}: ${f.status} ${f.records}/${f.expected}`).join("; ");
          return r.ok ? true : undefined;
        },
        SEED_WAIT_MS,
      );
    } catch (err) {
      throw new Error(`${(err as Error).message} (${last})`);
    }
  }

  async function reset(workspaceId: string) {
    const outcome = await withTx(appDb, (tx) => resetSandbox(tx, workspaceId, prepared));
    if (outcome.reset) await seeded(workspaceId);
    return outcome;
  }

  async function idle(): Promise<void> {
    await waitFor(
      "an idle queue",
      async () => {
        const res = await t.db.execute<{ n: number }>(
          sql`select count(*)::int as n from pgboss.job where state in ('created','retry','active')
              and name not like '%.dlq' and name not in ('retention.sweep','sandbox.reset','sandbox.check')`,
        );
        return (res.rows[0]?.n ?? 1) === 0 ? true : undefined;
      },
      SEED_WAIT_MS,
    );
  }

  async function batchesOf(workspaceId: string) {
    return forWorkspace({ workspaceId }, appDb).batches.list();
  }

  beforeAll(async () => {
    t = await createTestDatabase("sandbox", { migrate: true });
    await t.pool.query(`ALTER ROLE ${APP_ROLE} WITH LOGIN PASSWORD '${APP_PASSWORD}'`);
    appPool = createPool({ connectionString: appUrl(t.name), max: 6 });
    appDb = createDb(appPool);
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
    app = testApp(appDb, appPool);
    prepared = await prepareSeed();

    // A normal workspace with its own processed upload (P-SBX-2's control).
    const identity = identityRepository(appDb);
    normalWs = (await identity.createWorkspace("Synthetic normal workspace")).id;
    const user = await identity.ensureUser(`normal-${randomBytes(4).toString("hex")}@example.test`);
    await forWorkspace({ workspaceId: normalWs }, appDb).memberships.add(user.id, "owner");
    await ingestUpload(appDb, {
      workspaceId: normalWs,
      userId: user.id,
      bytes: syntheticCsv(3),
      form: "hybrid",
    });

    const provisioned = await provisionSandboxes(appDb, 2, prepared);
    judges = provisioned.created;
    syntheticCheckWs = provisioned.syntheticCheck.workspaceId;
    for (const j of judges) await seeded(j.workspaceId);
    await seeded(syntheticCheckWs);
    await idle();
    seedHash = await snapshot(appDb, judges[0]?.workspaceId ?? "");
    normalHash = await snapshot(appDb, normalWs);
  }, 300_000);

  afterAll(async () => {
    await handle?.stop();
    await appPool?.end();
    await t?.dropAndClose();
  }, 120_000);

  it("provisioning: 2 judge sandboxes + synthetic-check, LLM off, one owner each, seeded alike", async () => {
    expect(judges).toHaveLength(2);
    const list = await sandboxDirectory(appDb).list();
    expect(list.map((s) => s.name)).toEqual([
      "Judge sandbox 01",
      "Judge sandbox 02",
      SYNTHETIC_CHECK_NAME,
    ]);
    for (const j of judges) {
      expect(j.password.length).toBeGreaterThanOrEqual(20);
      const ws = await forWorkspace({ workspaceId: j.workspaceId }, appDb).workspace.get();
      expect(ws?.isSandbox).toBe(true);
      expect(ws?.settings.llmOptIn).toBe(false);
      const members = await forWorkspace({ workspaceId: j.workspaceId }, appDb).memberships.list();
      expect(members.map((m) => [m.email, m.role])).toEqual([[j.email, "owner"]]);
      // Every sandbox holds the same seed (P-SBX-1's reference).
      expect(await snapshot(appDb, j.workspaceId)).toBe(seedHash);
    }
    const again = await provisionSandboxes(appDb, 2, prepared);
    expect(again.created).toHaveLength(0);
    expect(again.existing).toBe(2);
    console.log(`provision: seed hash ${seedHash.slice(0, 16)}…`);
  });

  it("AC 1 P-SBX-1: random review actions, then reset, give the seed; reset(reset(s)) = reset(s)", async () => {
    const target = judges[0]?.workspaceId ?? "";
    const other = judges[1]?.workspaceId ?? "";
    const owner = (await forWorkspace({ workspaceId: target }, appDb).memberships.list())[0];
    if (!owner) throw new Error("no owner");
    const action = fc.record({
      pick: fc.nat({ max: 999 }),
      action: fc.constantFrom("approve" as const, "unknown" as const),
    });
    let applied = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 12 }), async (actions) => {
        const repos = forWorkspace({ workspaceId: target }, appDb);
        const records = (
          await Promise.all(
            (await repos.batches.list()).map((b) => repos.records.listByBatch(b.id)),
          )
        ).flat();
        for (const a of actions) {
          const rec = records[a.pick % records.length];
          if (!rec) continue;
          const proposal = await repos.proposals.latestByRecord(rec.id);
          if (!proposal) continue;
          const out = await decideOnRecord(
            appDb,
            {
              workspaceId: target,
              userId: owner.userId,
              actor: { kind: "session", id: owner.userId },
            },
            rec.id,
            { action: a.action, proposalVersion: rec.version },
          );
          if (out.kind === "ok") applied++;
        }
        const first = await reset(target);
        expect(first.reset).toBe(true);
        expect(await snapshot(appDb, target)).toBe(seedHash);
        const second = await reset(target);
        expect(second.reset).toBe(true);
        expect(await snapshot(appDb, target)).toBe(seedHash);
        // P-SBX-2: nothing else moved.
        expect(await snapshot(appDb, other)).toBe(seedHash);
        expect(await snapshot(appDb, normalWs)).toBe(normalHash);
      }),
      { numRuns: PROPERTY_RUNS, seed: 3309 },
    );
    expect(applied).toBeGreaterThan(0);
    console.log(`AC 1: P-SBX-1 held over ${PROPERTY_RUNS} runs (${applied} decisions undone)`);
  }, 900_000);

  it("AC 1 P-SBX-2: a reset of a non-sandbox workspace changes nothing; the scheduled run picks sandboxes only", async () => {
    const before = await snapshot(appDb, normalWs);
    const refused = await withTx(appDb, (tx) => resetSandbox(tx, normalWs, prepared));
    expect(refused).toEqual({ reset: false, reason: "not_sandbox" });
    expect(await snapshot(appDb, normalWs)).toBe(before);
    // The scheduled run's selection, rolled back (selection only).
    const picked = await withTx(appDb, async (tx) => {
      const ids = await enqueueSandboxResets(tx);
      await tx.execute(sql`select 1`);
      throw Object.assign(new Error("rollback"), { ids });
    }).catch((e: { ids?: string[] }) => e.ids ?? []);
    expect([...picked].sort()).toEqual(
      [...judges.map((j) => j.workspaceId), syntheticCheckWs].sort(),
    );
    expect(picked).not.toContain(normalWs);
  });

  it("AC 2: the purge skips a sandbox batch at 2026-12-31 and purges it at 2027-01-30", async () => {
    const ws = judges[1]?.workspaceId ?? "";
    const owner = (await forWorkspace({ workspaceId: ws }, appDb).memberships.list())[0];
    const bytes = new Uint8Array(randomBytes(24));
    const old = await forWorkspace({ workspaceId: ws }, t.db).batches.insert({
      kind: "master_list",
      format: "csv",
      original: bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      encoding: "utf-8",
      packId: "synthetic-pack",
      packVersion: "1.0.0",
      form: "structured",
      createdBy: owner?.userId ?? "",
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
    });
    const at = (iso: string) => new Date(iso);
    const swept = async (now: Date) =>
      withTx(appDb, async (tx) => {
        const r = await sweepRetention(tx, now);
        throw Object.assign(new Error("rollback"), { enqueued: r.enqueued });
      }).catch((e: { enqueued?: string[] }) => e.enqueued ?? []);
    expect(await swept(at("2026-12-31T12:00:00.000Z"))).not.toContain(old.id);
    const skipped = await withTx(appDb, (tx) =>
      purgeBatch(tx, { workspaceId: ws, batchId: old.id, now: "2026-12-31T12:00:00.000Z" }),
    );
    expect(skipped).toEqual({ purged: false, reason: "not_eligible" });
    expect(await swept(at("2027-01-30T00:00:00.000Z"))).toContain(old.id);
    const purged = await withTx(appDb, (tx) =>
      purgeBatch(tx, { workspaceId: ws, batchId: old.id, now: "2027-01-30T00:00:00.000Z" }),
    );
    expect(purged.purged).toBe(true);
    console.log(`AC 2: 2026-12-31 ${skipped.purged ? "purged" : "skipped"}, 2027-01-30 purged`);
    // Leave the sandbox as seeded for the next tests (the reset removes the tombstone too).
    await reset(ws);
    expect(await snapshot(appDb, ws)).toBe(seedHash);
  }, 300_000);

  it("AC 3 (local): a judge reads its own health report with the seed; another sandbox is 404", async () => {
    const [a, b] = judges;
    if (!a || !b) throw new Error("two judges");
    const login = await call(app, `${API}/auth/login`, {
      method: "POST",
      body: { email: a.email, password: a.password },
    });
    expect(login.status).toBe(200);
    const cookie = (login.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
    const get = (path: string) => app.request(`${API}${path}`, { headers: { cookie } });
    const me = (await (await get("/me")).json()) as {
      memberships: { workspaceId: string; isSandbox: boolean; role: string }[];
    };
    expect(me.memberships).toEqual([
      expect.objectContaining({ workspaceId: a.workspaceId, isSandbox: true, role: "owner" }),
    ]);
    const own = (await batchesOf(a.workspaceId)).find((x) => x.kind === "master_list");
    const theirs = (await batchesOf(b.workspaceId)).find((x) => x.kind === "master_list");
    const health = await get(`/workspaces/${a.workspaceId}/batches/${own?.id}/health`);
    expect(health.status).toBe(200);
    const body = (await health.json()) as { totals: { records: number } };
    expect(body.totals.records).toBe(500);
    const cross = [
      `/workspaces/${b.workspaceId}/batches/${theirs?.id}/health`,
      `/workspaces/${a.workspaceId}/batches/${theirs?.id}/health`,
      `/workspaces/${b.workspaceId}/batches`,
      `/workspaces/${syntheticCheckWs}/batches`,
    ];
    const statuses = await Promise.all(cross.map(async (p) => (await get(p)).status));
    expect(statuses).toEqual([404, 404, 404, 404]);
    console.log(`AC 3: own health 200 (500 records); cross-sandbox ${statuses.join(", ")}`);
  });

  it("AC 4 (local): schedules registered and listed; a reset through the job is audited and timed; the synthetic check passes", async () => {
    const reset = await handle.jobs.boss.getSchedules(SANDBOX_RESET_JOB);
    const check = await handle.jobs.boss.getSchedules(SANDBOX_CHECK_JOB);
    expect(reset[0]).toMatchObject({ cron: RESET_CRON, timezone: "UTC" });
    expect(check[0]).toMatchObject({ cron: CHECK_CRON, timezone: "UTC" });
    expect(RESET_CRON).toBe("0 3 * * *");

    const judge = judges[0];
    if (!judge) throw new Error("judge");
    const users = await forWorkspace({ workspaceId: judge.workspaceId }, appDb).memberships.list();
    const session = await sessionFor(appDb, users[0]?.userId ?? "");
    const listed = await call(app, `${API}/workspaces/${judge.workspaceId}/admin/schedules`, {
      session,
    });
    expect(listed.status).toBe(200);
    const { schedules } = (await listed.json()) as { schedules: { name: string; cron: string }[] };
    expect(schedules).toEqual(
      expect.arrayContaining([
        { name: SANDBOX_RESET_JOB, cron: RESET_CRON, timezone: "UTC" },
        { name: SANDBOX_CHECK_JOB, cron: CHECK_CRON, timezone: "UTC" },
      ]),
    );

    // A manual reset, as `npm run sandbox:reset -- --workspace <id>` sends it; the session survives.
    const started = new Date();
    await withTx(appDb, (tx) =>
      enqueueInTx(tx, SANDBOX_RESET_JOB, { workspaceId: judge.workspaceId }, RESET_KEY),
    );
    const at = await waitFor(
      "the sandbox.reset audit event",
      async () =>
        sandboxDirectory(appDb)
          .lastEvent(judge.workspaceId, "sandbox.reset")
          .then((d) => (d && d >= started ? d : undefined)),
      SEED_WAIT_MS,
    );
    await seeded(judge.workspaceId);
    expect(await snapshot(appDb, judge.workspaceId)).toBe(seedHash);
    const timings = await t.db.execute<{ kind: string; outcome: string }>(
      sql`select kind, outcome from job_timings where kind in (${SANDBOX_RESET_JOB}, ${SANDBOX_RESET_WORKSPACE_JOB})
          and at >= ${started}`,
    );
    expect(timings.rows).toEqual(
      expect.arrayContaining([
        { kind: SANDBOX_RESET_JOB, outcome: "completed" },
        { kind: SANDBOX_RESET_WORKSPACE_JOB, outcome: "completed" },
      ]),
    );
    const me = await call(app, `${API}/me`, { session });
    expect(me.status).toBe(200);

    const result = await withTx(appDb, (tx) => runSyntheticCheck(tx));
    expect(result?.ok).toBe(true);
    expect(
      await sandboxDirectory(appDb).lastEvent(syntheticCheckWs, "sandbox.check"),
    ).toBeDefined();
    console.log(
      `AC 4: reset audited at ${at.toISOString()}, job_timings ${timings.rows.map((r) => `${r.kind}:${r.outcome}`).join(", ")}; synthetic check ok`,
    );
  }, 300_000);

  it("scope 5: the LLM step cannot be turned on in a sandbox (409)", async () => {
    const judge = judges[1];
    if (!judge) throw new Error("judge");
    const users = await forWorkspace({ workspaceId: judge.workspaceId }, appDb).memberships.list();
    const session = await sessionFor(appDb, users[0]?.userId ?? "");
    const res = await call(app, `${API}/workspaces/${judge.workspaceId}/settings`, {
      method: "PATCH",
      session,
      body: { llmOptIn: true },
      headers: { "Idempotency-Key": randomBytes(8).toString("hex") },
    });
    expect(res.status).toBe(409);
    const ws = await forWorkspace({ workspaceId: judge.workspaceId }, appDb).workspace.get();
    expect(ws?.settings.llmOptIn).toBe(false);
  });
});
