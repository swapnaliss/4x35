/**
 * Health report on a real Postgres 17 with real pg-boss workers (M2-16 AC 1 and AC 6). The seeded
 * batch is the 500-row synthetic demo master list (`data/demo/contractors.csv`, M2-24), mapped on
 * the column-mapping API to `cbpr-plus-generic@1.1.0`, hybrid form, and structured by the real job.
 *   AC 1: `GET …/health` satisfies H1 on the real response (totals = per-country sums = records),
 *         and p95 over 50 sequential local requests is at most 300 ms (printed).
 *   AC 6: a reviewer gets 403 from `PATCH …/settings` and `llm.canChange: false`; an owner's change
 *         is applied and audited (`workspace.llm_opt_in_changed`).
 * Also: structuring used the batch's pack (BL-01 7309124368): every Proposal row names it and pack
 * findings carry `messageKey`; another workspace's batch answers 404.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import type { BatchHealth } from "../../src/report/health.js";
import { h1Violations } from "../health-support.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { urlFor, waitFor } from "../support.js";

const ROOT = new URL("../../../../", import.meta.url);
const PACK = { id: "cbpr-plus-generic", version: "1.1.0" };
const contractors = () => new Uint8Array(readFileSync(new URL("data/demo/contractors.csv", ROOT)));

describe.skipIf(!hasDatabase)("health report (M2-16, real Postgres + pg-boss)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let ws: SeededWorkspace;
  let other: SeededWorkspace;
  let owner: TestSession;
  let reviewer: TestSession;
  let batchId: string;
  const health = (session: TestSession, id = batchId, wsId = ws.id) =>
    call(app, `/api/v1/workspaces/${wsId}/batches/${id}/health`, { session });

  beforeAll(async () => {
    t = await createTestDatabase("health_report", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    ws = await seedWorkspace(t.db, "health");
    other = await seedWorkspace(t.db, "health-other");
    owner = await sessionFor(t.db, ws.owner.id);
    reviewer = await sessionFor(t.db, ws.reviewer.id);

    const body = new FormData();
    body.append("file", new File([contractors()], "contractors.csv"));
    body.append("form", "hybrid");
    body.append("mapping", "review");
    const up = await call(app, `/api/v1/workspaces/${ws.id}/batches`, {
      method: "POST",
      session: owner,
      body,
    });
    expect(up.status).toBe(201);
    batchId = ((await up.json()) as { batch: { id: string } }).batch.id;

    // Before the map is confirmed the batch has no records: an empty report that still holds H1.
    const empty = (await (await health(reviewer)).json()) as BatchHealth;
    expect(empty.totals.records).toBe(0);
    expect(h1Violations(0, empty)).toEqual([]);

    // contractors.csv: id;name;account;address1;address2;address3;address4
    const put = await call(app, `/api/v1/workspaces/${ws.id}/batches/${batchId}/mapping`, {
      method: "PUT",
      session: owner,
      body: {
        columns: [
          { column: 1, role: "name" },
          { column: 2, role: "account" },
          { column: 3, role: "addressLine1" },
          { column: 4, role: "addressLine2" },
          { column: 5, role: "addressLine3" },
          { column: 6, role: "addressLine4" },
        ],
        pack: PACK,
        form: "hybrid",
      },
    });
    expect(put.status).toBe(200);
    await waitFor(
      "batch ready_for_review",
      async () => {
        const r = await t.pool.query<{ status: string }>(
          "select status from batches where id = $1",
          [batchId],
        );
        const s = r.rows[0]?.status;
        if (s === "failed") throw new Error("batch failed");
        return s === "ready_for_review" ? s : undefined;
      },
      240_000,
    );
  }, 300_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  }, 120_000);

  it("AC 1: the seeded 500-row batch satisfies H1, checked against the batch's pack", async () => {
    const res = await health(reviewer);
    expect(res.status).toBe(200);
    const h = (await res.json()) as BatchHealth;
    expect(h.totals.records).toBe(500);
    expect(h1Violations(500, h)).toEqual([]);
    expect(h.complete).toBe(true);
    expect(h.progress).toEqual({ total: 500, structured: 500, pending: 0 });
    expect(h.checkedAgainst).toMatchObject({
      packId: PACK.id,
      version: PACK.version,
      ref: "cbpr-plus-generic@1.1.0",
      effectiveFrom: null,
    });
    expect(h.checkedAgainst.sourceUrl).toMatch(/^https:\/\//);
    expect(h.checkedAgainst.retrievedDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(h.topRules.length).toBeGreaterThan(0);
    for (const r of h.topRules) expect(r.messageKey).toMatch(/^rules\.check\.[a-z_]+$|^[a-z]/);
    // The original lines are address lines only: every record is measured before and after.
    expect(h.totals.before.pass + h.totals.before.fail).toBe(500);
    console.log(
      `M2-16 seeded batch (contractors.csv, ${h.checkedAgainst.ref}, hybrid): before pass ${h.totals.before.pass} fail ${h.totals.before.fail}; after pass ${h.totals.after.pass} fail ${h.totals.after.fail}; review ${JSON.stringify(h.totals.review)}; countries ${h.byCountry.length}; top rule ${h.topRules[0]?.ruleId} (${h.topRules[0]?.before}/${h.topRules[0]?.after})`,
    );

    // Structuring used the batch's pack (BL-01 7309124368).
    const packs = await t.pool.query<{ ref: string; n: string }>(
      `select p.pack_id || '@' || p.pack_version as ref, count(*) as n
         from proposals p join records r on r.id = p.record_id
        where r.batch_id = $1 group by 1`,
      [batchId],
    );
    expect(packs.rows).toEqual([{ ref: "cbpr-plus-generic@1.1.0", n: "500" }]);
    const keyed = await t.pool.query<{ n: string }>(
      `select count(*) as n from proposals p join records r on r.id = p.record_id,
              jsonb_array_elements(p.findings) f
        where r.batch_id = $1 and f ? 'messageKey' and f->>'pack' = 'cbpr-plus-generic@1.1.0'`,
      [batchId],
    );
    expect(Number(keyed.rows[0]?.n)).toBeGreaterThan(0);
  });

  it("AC 1: p95 <= 300 ms over 50 local requests (measured)", async () => {
    const ms: number[] = [];
    for (let i = 0; i < 50; i++) {
      const start = performance.now();
      const res = await health(reviewer);
      await res.arrayBuffer();
      ms.push(performance.now() - start);
      expect(res.status).toBe(200);
    }
    ms.sort((a, b) => a - b);
    const p95 = ms[Math.ceil(0.95 * ms.length) - 1] as number;
    const p50 = ms[Math.ceil(0.5 * ms.length) - 1] as number;
    console.log(
      `M2-16 GET /health on 500 records: p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${(ms.at(-1) as number).toFixed(1)} ms (n = 50)`,
    );
    expect(p95).toBeLessThanOrEqual(300);
  });

  it("is workspace-scoped: another workspace's owner gets 404", async () => {
    const stranger = await sessionFor(t.db, other.owner.id);
    expect((await health(stranger)).status).toBe(404);
    expect((await health(stranger, batchId, other.id)).status).toBe(404);
  });

  it("AC 6: a reviewer cannot change the LLM opt-in; an owner can, and it is audited", async () => {
    const before = (await (await health(reviewer)).json()) as BatchHealth;
    expect(before.llm).toEqual({ optIn: false, canChange: false });
    const asOwner = (await (await health(owner)).json()) as BatchHealth;
    expect(asOwner.llm).toEqual({ optIn: false, canChange: true });

    const settings = `/api/v1/workspaces/${ws.id}/settings`;
    const denied = await call(app, settings, {
      method: "PATCH",
      session: reviewer,
      body: { llmOptIn: true },
    });
    expect(denied.status).toBe(403);
    expect(((await (await health(reviewer)).json()) as BatchHealth).llm.optIn).toBe(false);

    const ok = await call(app, settings, {
      method: "PATCH",
      session: owner,
      body: { llmOptIn: true },
    });
    expect(ok.status).toBe(200);
    expect(((await (await health(reviewer)).json()) as BatchHealth).llm).toEqual({
      optIn: true,
      canChange: false,
    });
    // The audit row stores a hash of its data, not the data (audit module, M1-08).
    const audit = await t.pool.query<{ actor_id: string; actor_kind: string; subject: string }>(
      `select actor_id, actor_kind, subject from audit_events
        where workspace_id = $1 and action = 'workspace.llm_opt_in_changed'`,
      [ws.id],
    );
    expect(audit.rows).toEqual([
      { actor_id: ws.owner.id, actor_kind: "session", subject: `workspace:${ws.id}` },
    ]);
  });
});
