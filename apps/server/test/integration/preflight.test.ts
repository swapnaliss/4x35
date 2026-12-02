/**
 * M2-21 integration (`.kiro/specs/preflight/`), real Postgres 17 + pg-boss (send-only; the
 * `preflight.run` handler runs in-process on the enqueued payloads):
 *   AC 2  the synthetic demo master list (structured, then 40 records edited by a reviewer to their
 *         generator address through the M2-17 decisions API) and the demo pain.001.001.09, checked
 *         against every launch bank pack that declares .09 (Danske against the demo .03): every
 *         transaction whose creditor got an applied approved address is red before and green after;
 *         every other transaction keeps its status; the counts equal the committed fixture.
 *   AC 3  the in-memory "after" file passes the XSD for .03 and .09; an over-length approved value is
 *         a finding, the party keeps its original address, and nothing is truncated.
 *   AC 4  pre-flight of 500 transactions on the local stack in ≤ 10 s (measured and printed).
 *   AC 5  a run row refuses UPDATE (through the repository's executor and as the app role); a re-run
 *         writes a new row; the purge deletes runs and jobs.
 *   plus  start refusals, workspace scoping, audit events.
 * Every value is synthetic.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { forWorkspace, retentionPurge, withTx } from "@4x35/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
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
  type Gold,
  gold,
  runPreflightJobs,
  seedMasterList,
  seedPaymentFile,
} from "../preflight-support.js";
import { urlFor } from "../support.js";

const EXPECTED = new URL("../fixtures/preflight-demo-expected.json", import.meta.url);

/** Launch bank packs (M2-08, M2-09) and the demo file each is checked on. */
const PACKS_09 = [
  "nordea",
  "handelsbanken",
  "seb",
  "deutsche-bank",
  "bnp-paribas",
  "ing",
  "zkb",
] as const;
const PACK_VERSION = "1.1.0";

interface Tx {
  txId: string;
  endToEndId: string | null;
  beforeStatus: "red" | "amber" | "green";
  status: "red" | "amber" | "green";
  after: { ruleId: string; severity: string; partyId: string }[];
  parties: { partyId: string; role: string; link: string; masterRecordId: string | null }[];
}
interface Run {
  id: string;
  pack: { ref: string };
  summary: {
    transactions: number;
    before: { red: number; amber: number; green: number };
    after: { red: number; amber: number; green: number };
    fixed: number;
    remaining: number;
    appliedParties: number;
    xsd: { checked: boolean; valid: boolean | null };
    messageVersion: string;
  };
  results: {
    transactions: Tx[];
    parties: Record<string, { beforeXml: string; afterXml: string | null }>;
    xsd: {
      checked: boolean;
      valid: boolean | null;
      findings: { code: string; detail: string | null }[];
    };
  };
}

/** Latin-only values (no charset finding in cbpr-plus), so an edited address meets every pack. */
const PLAIN = /^[A-Za-z0-9 ,.'/-]*$/;
const CITY_STATES = new Set(["SG", "HK", "MO", "MC", "VA"]);

describe.skipIf(!hasDatabase)("pre-flight (M2-21, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let a: SeededWorkspace;
  let b: SeededWorkspace;
  let owner: TestSession;
  let reviewer: TestSession;
  let master: string;
  let pay09: string;
  let pay03: string;
  /** Gold rows whose master record a reviewer edited to the generator's address. */
  let edited: Gold[] = [];
  /** Master record id by gold id (CSV rows are in gold order). */
  const masterByGold = new Map<string, string>();

  const base = (w: string) => `/api/v1/workspaces/${w}`;

  async function start(batch: string, packId: string, packVersion = PACK_VERSION) {
    return call(app, `${base(a.id)}/batches/${batch}/preflight`, {
      method: "POST",
      session: reviewer,
      body: { packId, packVersion },
    });
  }

  async function runPack(batch: string, packId: string): Promise<Run> {
    const res = await start(batch, packId);
    expect(res.status, packId).toBe(202);
    const { job } = (await res.json()) as { job: { id: string; chunks: number } };
    await runPreflightJobs(t.db, job.id);
    const ov = await call(app, `${base(a.id)}/batches/${batch}/preflight-runs`, {
      session: reviewer,
    });
    expect(ov.status).toBe(200);
    const body = (await ov.json()) as { job: { status: string; runId: string } };
    expect(body.job.status).toBe("done");
    const run = await call(app, `${base(a.id)}/preflight-runs/${body.job.runId}`, {
      session: reviewer,
    });
    expect(run.status).toBe(200);
    return ((await run.json()) as { run: Run }).run;
  }

  beforeAll(async () => {
    t = await createTestDatabase("preflight", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
    a = await seedWorkspace(t.db, "pf-a");
    b = await seedWorkspace(t.db, "pf-b");
    owner = await sessionFor(t.db, a.owner.id);
    reviewer = await sessionFor(t.db, a.reviewer.id);
    master = await seedMasterList(t.db, a.id, a.owner.id);
    pay09 = await seedPaymentFile(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: demo("payroll.pain.001.001.09.xml"),
      fileName: "payroll.pain.001.001.09.xml",
      master,
    });
    pay03 = await seedPaymentFile(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: demo("payroll.pain.001.001.03.xml"),
      fileName: "payroll.pain.001.001.03.xml",
      master,
    });

    // A reviewer edits 40 matched master records to the generator's address (plus the country,
    // which the reviewer knows), through the M2-17 decisions API.
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(master);
    // Master rows are in gold order (`r0001`… is CSV row 1…).
    const rowOf = (r: (typeof records)[number]) => (r.location as { row: number }).row;
    const ordered = [...records].sort((x, y) => rowOf(x) - rowOf(y));
    const all = gold();
    expect(ordered).toHaveLength(all.length);
    const byId = new Map(all.map((g, i) => [g.id, ordered[i]]));
    for (const [id, r] of byId) if (r) masterByGold.set(id, r.id);
    const candidates = all.filter(
      (g) =>
        g.link.status === "matched" &&
        g.elements.TwnNm !== undefined &&
        // City-states keep the `country-in-town` warn (TwnNm "Singapore", Ctry SG): amber by design.
        !CITY_STATES.has(g.country) &&
        Object.values(g.elements).every((v) => PLAIN.test(v)) &&
        PLAIN.test(g.name),
    );
    edited = [];
    for (const g of candidates) {
      if (edited.length === 40) break;
      const r = byId.get(g.id);
      expect(r?.name, g.id).toBe(g.name);
      if (!r || (r.status !== "needs_review" && r.status !== "auto_approvable")) continue;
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
      // Owner decision on #41 (M2-19): an edit of an auto_approvable record lands in
      // needs_review, not edited, so the reviewer approves it before it can apply.
      const after = (await res.json()) as { record: { status: string; version: number } };
      if (after.record.status === "needs_review") {
        const ok = await call(app, `${base(a.id)}/records/${r.id}/decisions`, {
          method: "POST",
          session: reviewer,
          body: { action: "approve", proposalVersion: after.record.version },
        });
        expect(ok.status, g.id).toBe(200);
      }
      edited.push(g);
    }
    expect(edited).toHaveLength(40);
  }, 300_000);

  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  it("AC 2 + AC 3: the demo files against every launch bank pack: applied parties go red → green; counts match the fixture; the after file passes the XSD", async () => {
    const editedE2e = new Set(edited.map((g) => g.link.endToEndId));
    const counts: Record<string, unknown> = {};
    const plan = [
      ...PACKS_09.map((p) => ({ pack: p, batch: pay09, version: "pain.001.001.09" })),
      { pack: "danske", batch: pay03, version: "pain.001.001.03" },
    ];
    for (const { pack, batch, version } of plan) {
      const run = await runPack(batch, pack);
      expect(run.pack.ref).toBe(`${pack}@${PACK_VERSION}`);
      expect(run.summary.messageVersion).toBe(version);
      const txs = run.results.transactions;
      expect(txs).toHaveLength(494);
      let applied = 0;
      const appliedBefore = { red: 0, amber: 0, green: 0 };
      for (const tx of txs) {
        const creditor = tx.parties.find((p) => p.role === "creditor");
        if (creditor?.link === "applied") {
          applied++;
          expect(editedE2e.has(tx.endToEndId ?? ""), `${pack} ${tx.endToEndId}`).toBe(true);
          appliedBefore[tx.beforeStatus]++;
          // A transaction red before is green after once its creditor's approved address applies.

          expect(tx.status, `${pack} ${tx.endToEndId} after: ${JSON.stringify(tx.after)}`).toBe(
            "green",
          );
        } else {
          // Nothing applied: the after view is the file's, so the status is unchanged.
          expect(tx.status, `${pack} ${tx.endToEndId}`).toBe(tx.beforeStatus);
        }
      }
      // Every edited record's transaction (an ambiguous pair shares an id; all 40 are matched).
      expect(applied, pack).toBe(40);
      // Packs that reject a lines-only creditor address (cross-border) show all 40 red → green; the
      // others treat it as a warning or not at all, so fewer were red before (fixture below).
      if (pack === "nordea" || pack === "bnp-paribas") expect(appliedBefore.red, pack).toBe(40);
      expect(appliedBefore.red, pack).toBeGreaterThan(0);
      // AC 3: the in-memory after file (40 PstlAdr spliced) passes the pain.001 XSD.
      expect(run.results.xsd, pack).toEqual({ checked: true, valid: true, findings: [] });
      counts[`${pack}@${PACK_VERSION}`] = {
        version,
        before: run.summary.before,
        after: run.summary.after,
        fixed: run.summary.fixed,
        remaining: run.summary.remaining,
        appliedParties: run.summary.appliedParties,
        appliedBefore,
      };
    }
    console.log(`M2-21 AC 2 demo pre-flight counts: ${JSON.stringify(counts, null, 1)}`);
    if (process.env.UPDATE_FIXTURE === "1") {
      writeFileSync(EXPECTED, `${JSON.stringify(counts, null, 2)}\n`);
    }
    expect(counts).toEqual(JSON.parse(readFileSync(EXPECTED, "utf8")));
  }, 300_000);

  it("AC 3: an over-length approved value is a finding; the party keeps its original address; nothing is truncated", async () => {
    // A matched master record (not one of the 40) edited with a 71-character street name.
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(master);
    const editedIds = new Set(edited.map((g) => g.id));
    const status = new Map(records.map((x) => [x.id, x]));
    const target = gold().find(
      (g) =>
        g.link.status === "matched" &&
        !editedIds.has(g.id) &&
        status.get(masterByGold.get(g.id) ?? "")?.status === "needs_review",
    );
    const r = status.get(masterByGold.get(target?.id ?? "") ?? "");
    if (!target || !r) throw new Error("no needs_review matched record left");
    const long = `${"Overlongstreetname".repeat(4)}abcde`.slice(0, 71);
    expect([...long]).toHaveLength(71);
    const res = await call(app, `${base(a.id)}/records/${r.id}/decisions`, {
      method: "POST",
      session: reviewer,
      body: {
        action: "edit",
        proposalVersion: r.version,
        fields: [
          { element: "StrtNm", index: 0, value: long },
          { element: "TwnNm", index: 0, value: "Testville" },
          { element: "Ctry", index: 0, value: target.country },
        ],
      },
    });
    expect(res.status).toBe(200);
    for (const [batch, pack] of [
      [pay09, "bnp-paribas"],
      [pay03, "danske"],
    ] as const) {
      const run = await runPack(batch, pack);
      const tx = run.results.transactions.find((x) => x.endToEndId === target.link.endToEndId);
      const creditor = tx?.parties.find((p) => p.role === "creditor");
      expect(creditor?.link, pack).toBe("not_applied");
      const finding = tx?.after.find((f) => f.ruleId === "length.exceeded");
      expect(finding, pack).toMatchObject({ severity: "reject", partyId: creditor?.partyId });
      expect(tx?.status, pack).toBe("red");
      // The run never carries a shortened value: no after XML for the party, and no prefix of the
      // long value anywhere in the stored results.
      const party = run.results.parties[creditor?.partyId ?? ""];
      expect(party?.afterXml).toBeNull();
      const stored = JSON.stringify(run.results);
      expect(stored.includes(long.slice(0, 70)) && !stored.includes(long)).toBe(false);
      // The after file (the other applied parties) still passes the XSD.
      expect(run.results.xsd.valid).toBe(true);
    }
  }, 120_000);

  it("AC 4: pre-flight of 500 transactions completes in ≤ 10 s on the local stack (printed)", async () => {
    const bytes = demoWithTransactions(500);
    const batch = await seedPaymentFile(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes,
      fileName: "payroll-500.pain.001.001.09.xml",
      master,
    });
    const t0 = performance.now();
    const res = await start(batch, "bnp-paribas");
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string; transactions: number } };
    expect(job.transactions).toBe(500);
    const chunks = await runPreflightJobs(t.db, job.id);
    const ov = (await (
      await call(app, `${base(a.id)}/batches/${batch}/preflight-runs`, { session: reviewer })
    ).json()) as { job: { status: string; runId: string } };
    const ms = performance.now() - t0;
    expect(ov.job.status).toBe("done");
    expect(chunks.map((c) => c.txIds.length)).toEqual([200, 200, 100]);
    console.log(
      `M2-21 AC 4: pre-flight of 500 transactions (3 chunks, XSD included) took ${ms.toFixed(0)} ms`,
    );
    process.stdout.write(`M2-21 AC 4: pre-flight of 500 transactions took ${ms.toFixed(0)} ms\n`);
    expect(ms).toBeLessThanOrEqual(10_000);
  }, 120_000);

  it("AC 5: a run row refuses UPDATE; a re-run writes a new row; the purge deletes runs and jobs", async () => {
    const first = await runPack(pay09, "ing");
    // Through the repository layer's executor (the table owner): the 0012 trigger refuses.
    const err = await withTx(t.db, (tx) =>
      tx.execute(
        sql`update preflight_runs set summary = '{"tampered":true}'::jsonb where id = ${first.id}`,
      ),
    ).catch((e: unknown) => e);
    expect(String((err as { cause?: { message?: string } }).cause?.message ?? err)).toMatch(
      /immutable: UPDATE on preflight_runs/,
    );
    // As the restricted app role: no UPDATE privilege at all.
    const client = await t.pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role fourx35_app");
      const denied = await client
        .query("update preflight_runs set summary = '{}' where id = $1", [first.id])
        .catch((e: { code?: string }) => e);
      expect((denied as { code?: string }).code).toBe("42501");
      await client.query("rollback");
    } finally {
      client.release();
    }
    const again = await runPack(pay09, "ing");
    expect(again.id).not.toBe(first.id);
    const rows = await forWorkspace({ workspaceId: a.id }, t.db).preflightRuns.listByBatch(pay09);
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining([first.id, again.id]));
    const stillFirst = rows.find((r) => r.id === first.id);
    expect(stillFirst?.summary).toEqual(first.summary);

    // The purge (M2-23) deletes the batch's runs and jobs (they quote addresses).
    const purged = await withTx(t.db, async (tx) => {
      const p = retentionPurge({ workspaceId: a.id }, tx);
      return p.deletePreflightRuns(pay03);
    });
    expect(purged).toBeGreaterThan(0);
    const left = await t.pool.query(
      "select (select count(*)::int from preflight_runs where batch_id = $1) as runs, (select count(*)::int from preflight_jobs where batch_id = $1) as jobs",
      [pay03],
    );
    expect(left.rows[0]).toEqual({ runs: 0, jobs: 0 });
  }, 120_000);

  it("start refusals, a queued job answered once, workspace scope and audit events", async () => {
    const path = (batch: string, ws = a.id) => `${base(ws)}/batches/${batch}/preflight`;
    // A master list is not a payment file.
    let res = await start(master, "bnp-paribas");
    expect(res.status).toBe(422);
    expect(((await res.json()) as { type: string }).type).toMatch(/preflight\/wrong_kind$/);
    // Danske declares .03 only: the .09 file is refused.
    res = await start(pay09, "danske");
    expect(res.status).toBe(422);
    expect(((await res.json()) as { type: string }).type).toMatch(/version_not_in_pack$/);
    // Unknown pack and core-minimal (no rules).
    expect((await start(pay09, "no-such-pack")).status).toBe(422);
    expect((await start(pay09, "core-minimal", "0.1.0")).status).toBe(422);
    // A queued job for the same pack is returned (200), not duplicated.
    const one = await start(pay09, "zkb");
    expect(one.status).toBe(202);
    const two = await start(pay09, "zkb");
    expect(two.status).toBe(200);
    const j1 = ((await one.json()) as { job: { id: string } }).job.id;
    const j2 = ((await two.json()) as { job: { id: string } }).job.id;
    expect(j2).toBe(j1);
    await runPreflightJobs(t.db, j1);
    // A replayed chunk after the run is written changes nothing.
    const runsBefore = (
      await t.pool.query("select count(*)::int as n from preflight_runs where batch_id = $1", [
        pay09,
      ])
    ).rows[0].n as number;
    await runPreflightJobs(t.db, j1);
    const runsAfter = (
      await t.pool.query("select count(*)::int as n from preflight_runs where batch_id = $1", [
        pay09,
      ])
    ).rows[0].n as number;
    expect(runsAfter).toBe(runsBefore);

    // Another workspace: 404 on its own path and on A's ids; nothing written.
    const bOwner = await sessionFor(t.db, b.owner.id);
    res = await call(app, path(pay09, b.id), {
      method: "POST",
      session: bOwner,
      body: { packId: "zkb", packVersion: PACK_VERSION },
    });
    expect(res.status).toBe(404);
    res = await call(app, `${base(b.id)}/batches/${pay09}/preflight-runs`, { session: bOwner });
    expect(res.status).toBe(404);
    const ov = (await (
      await call(app, `${base(a.id)}/batches/${pay09}/preflight-runs`, { session: owner })
    ).json()) as {
      batch: { messageVersion: string; transactions: number; signed: boolean };
      packs: { ref: string; sources: { retrieved: string }[] }[];
      runs: { id: string }[];
    };
    expect(ov.batch).toMatchObject({
      messageVersion: "pain.001.001.09",
      transactions: 494,
      signed: false,
    });
    // Danske (.03 only) is not offered for the .09 file; every offered pack has a dated source.
    expect(ov.packs.map((p) => p.ref)).not.toContain("danske@1.1.0");
    expect(ov.packs.map((p) => p.ref)).toContain("bnp-paribas@1.1.0");
    expect(ov.packs.every((p) => p.sources.length > 0 && p.sources[0]?.retrieved)).toBe(true);
    const runId = ov.runs[0]?.id ?? "";
    res = await call(app, `${base(b.id)}/preflight-runs/${runId}`, { session: bOwner });
    expect(res.status).toBe(404);

    // Audit: one requested per started job, one completed per run (system).
    const n = async (action: string) =>
      (
        await t.pool.query(
          "select count(*)::int as n from audit_events where action = $1 and subject = $2",
          [action, `batch:${pay09}`],
        )
      ).rows[0].n as number;
    expect(await n("preflight.completed")).toBe(runsAfter);
    expect(await n("preflight.requested")).toBeGreaterThanOrEqual(runsAfter);
  }, 120_000);

  it("every message and stored result avoids promise wording", async () => {
    const rows = await t.pool.query(
      "select results::text as r, summary::text as s from preflight_runs",
    );
    for (const row of rows.rows as { r: string; s: string }[]) {
      expect(`${row.r}${row.s}`).not.toMatch(/will (accept|reject)/i);
    }
  });
});
