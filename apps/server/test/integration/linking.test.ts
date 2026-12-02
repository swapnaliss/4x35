/**
 * M2-20 integration (`.kiro/specs/payment-file-link/`), real Postgres 17 + pg-boss (send-only; the
 * `linking.link` handler runs in-process on the enqueued payloads):
 *   AC 2  the synthetic demo master list and pain.001 (M2-24, `data/demo/`) give exactly gold's
 *         `matched | ambiguous | none` per creditor party (482 / 6 / 6); the debtor, the paying
 *         company, is in scope and in no master row: `none`.
 *   AC 3  a party whose master record is `needs_review` is `matched` but not applied (L2) until a
 *         reviewer approves the record.
 *   AC 4  resolving records a `link.resolved` audit event with actor and time; the same
 *         Idempotency-Key twice appends nothing; the same choice again is a no-op; another is 409.
 *   AC 5  another workspace's master batch, payment batch or link answers 404 and changes nothing.
 *   L4    a replayed chunk and a second POST for the same pair write nothing new.
 * Every value is synthetic.
 */
import { readFileSync } from "node:fs";
import { forWorkspace, withTx } from "@4x35/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { parseCsvBatch } from "../../src/ingest/parse-csv.job.js";
import { parseMt101Batch } from "../../src/ingest/parse-mt101.job.js";
import { parsePain001Batch } from "../../src/ingest/parse-pain001.job.js";
import { ingestUpload } from "../../src/ingest/upload.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import { linkChunk } from "../../src/modules/linking/job.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { runLinkJobs, seedLinkFixture, seedOpenLink } from "../link-support.js";
import { urlFor } from "../support.js";

const DEMO = new URL("../../../../data/demo/", import.meta.url);
const demo = (f: string) => new Uint8Array(readFileSync(new URL(f, DEMO)));

interface Gold {
  id: string;
  link: { status: "matched" | "ambiguous" | "none"; endToEndId: string };
}

describe.skipIf(!hasDatabase)("payment-file linking (M2-20, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let a: SeededWorkspace;
  let b: SeededWorkspace;
  let owner: TestSession;
  let reviewer: TestSession;

  beforeAll(async () => {
    t = await createTestDatabase("linking", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
    a = await seedWorkspace(t.db, "link-a");
    b = await seedWorkspace(t.db, "link-b");
    owner = await sessionFor(t.db, a.owner.id);
    reviewer = await sessionFor(t.db, a.reviewer.id);
  }, 120_000);
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  const linksPath = (w: string, batch: string, q = "") =>
    `/api/v1/workspaces/${w}/batches/${batch}/links${q}`;
  const list = async (batch: string, q = "") => {
    const res = await call(app, linksPath(a.id, batch, q), { session: reviewer });
    expect(res.status).toBe(200);
    return (await res.json()) as {
      run: { id: string; status: string; chunks: number; masterBatchId: string } | null;
      counts: {
        matched: number;
        ambiguous: number;
        none: number;
        notApplied: number;
        open: number;
      };
      items: {
        id: string;
        status: string;
        partyRecordId: string;
        partyRole: string;
        maskedAccount: string | null;
        applied: boolean;
        masterRecordId: string | null;
        resolution: { choice: string; actorId: string; at: string } | null;
        candidates: { recordId: string; recordStatus: string; proposedLines: string[] | null }[];
      }[];
    };
  };
  const auditCount = async (action: string, subject: string) =>
    (
      await t.pool.query(
        "select count(*)::int as n from audit_events where action = $1 and subject = $2",
        [action, subject],
      )
    ).rows[0].n as number;

  it("AC 2: the demo master list and pain.001 link to gold's statuses: 482 matched, 6 ambiguous, 6 none (creditors); the debtor is none", async () => {
    const gold = readFileSync(new URL("gold.jsonl", DEMO), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Gold);
    const master = await ingestUpload(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: demo("contractors.csv"),
      form: "hybrid",
      fileName: "contractors.csv",
    });
    await withTx(t.db, (tx) =>
      parseCsvBatch(tx, { type: "BatchUploaded", workspaceId: a.id, batchId: master.batch.id }),
    );
    const xml = demo("payroll.pain.001.001.09.xml");
    const pay = await ingestUpload(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: xml,
      form: "hybrid",
      format: "pain001",
      fileName: "payroll.pain.001.001.09.xml",
    });
    await withTx(t.db, (tx) =>
      parsePain001Batch(tx, { type: "BatchUploaded", workspaceId: a.id, batchId: pay.batch.id }),
    );

    // Before any run: run null, zero counts.
    const before = await list(pay.batch.id);
    expect(before.run).toBeNull();
    expect(before.items).toEqual([]);

    const res = await call(app, linksPath(a.id, pay.batch.id), {
      method: "POST",
      session: owner,
      body: { masterBatchId: master.batch.id },
    });
    expect(res.status).toBe(202);
    const { run } = (await res.json()) as { run: { id: string; chunks: number; status: string } };
    expect(run.status).toBe("queued");
    // 494 creditors + 1 debtor in scope: 3 chunks of ≤ 200.
    expect(run.chunks).toBe(3);
    const payloads = await runLinkJobs(t.db, pay.batch.id);
    expect(payloads.map((p) => p.partyRecordIds.length)).toEqual([200, 200, 95]);

    const out = await list(pay.batch.id);
    expect(out.run?.status).toBe("done");
    // Gold per creditor, by EndToEndId in document order.
    const e2e = [
      ...new TextDecoder().decode(xml).matchAll(/<EndToEndId>([^<]+)<\/EndToEndId>/g),
    ].map((m) => m[1] ?? "");
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(
      pay.batch.id,
    );
    const creditors = records
      .filter((r) => r.partyRole === "creditor")
      .sort(
        (x, y) =>
          (x.location as { byteStart: number }).byteStart -
          (y.location as { byteStart: number }).byteStart,
      );
    expect(creditors).toHaveLength(494);
    expect(e2e).toHaveLength(494);
    const byParty = new Map(out.items.map((i) => [i.partyRecordId, i]));
    const tally = { matched: 0, ambiguous: 0, none: 0 };
    for (const [i, c] of creditors.entries()) {
      const got = byParty.get(c.id)?.status as keyof typeof tally;
      const expected = gold.filter((g) => g.link.endToEndId === e2e[i]).map((g) => g.link.status);
      expect(expected.length, e2e[i]).toBeGreaterThan(0);
      for (const s of expected) expect(got, e2e[i]).toBe(s);
      tally[got] += 1;
    }
    console.log(`M2-20 AC 2 demo creditor links: ${JSON.stringify(tally)}`);
    expect(tally).toEqual({ matched: 482, ambiguous: 6, none: 6 });
    const debtor = records.filter((r) => r.partyRole === "debtor");
    expect(debtor).toHaveLength(1);
    expect(byParty.get(debtor[0]?.id ?? "")?.status).toBe("none");
    expect(out.counts).toMatchObject({ matched: 482, ambiguous: 6, none: 7, open: 13 });
    // Each ambiguous party lists its two master rows; accounts are masked to the last four.
    const amb = out.items.filter((i) => i.status === "ambiguous");
    expect(amb.every((i) => i.candidates.length === 2)).toBe(true);
    expect(
      out.items.every((i) => i.maskedAccount === null || /^•••• .{1,4}$/.test(i.maskedAccount)),
    ).toBe(true);
    // The master records are still pending (no structuring here): nothing is applied (L2).
    expect(out.items.some((i) => i.applied)).toBe(false);
    expect(out.counts.notApplied).toBe(482);
    // One PaymentFileLinked event with the counts.
    expect(await auditCount("payment_file.linked", `batch:${pay.batch.id}`)).toBe(1);
    expect(await auditCount("links.requested", `batch:${pay.batch.id}`)).toBe(1);

    // L4: the same pair again answers 200 with the same run and enqueues nothing; a replayed chunk
    // writes nothing new.
    const again = await call(app, linksPath(a.id, pay.batch.id), {
      method: "POST",
      session: owner,
      body: { masterBatchId: master.batch.id },
    });
    expect(again.status).toBe(200);
    expect(((await again.json()) as { run: { id: string } }).run.id).toBe(run.id);
    const p0 = payloads[0];
    if (!p0) throw new Error("no payload");
    await withTx(t.db, (tx) => linkChunk(tx, p0));
    const replay = await list(pay.batch.id);
    expect(replay.items.map((i) => [i.id, i.status])).toEqual(
      out.items.map((i) => [i.id, i.status]),
    );
    expect(await auditCount("payment_file.linked", `batch:${pay.batch.id}`)).toBe(1);
    expect(await auditCount("links.requested", `batch:${pay.batch.id}`)).toBe(1);

    // Status filter.
    const onlyAmb = await list(pay.batch.id, "?status=ambiguous");
    expect(onlyAmb.items).toHaveLength(6);
  });

  it("AC 2 (MT101): the demo MT101 parties link by account without the slash; every party gets one link", async () => {
    const mt = await ingestUpload(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: demo("payroll.mt101.txt"),
      form: "hybrid",
      format: "mt101",
    });
    await withTx(t.db, (tx) =>
      parseMt101Batch(tx, { type: "BatchUploaded", workspaceId: a.id, batchId: mt.batch.id }),
    );
    const csv = await ingestUpload(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: demo("contractors-win1252.csv"),
      form: "structured",
    });
    await withTx(t.db, (tx) =>
      parseCsvBatch(tx, { type: "BatchUploaded", workspaceId: a.id, batchId: csv.batch.id }),
    );
    const res = await call(app, linksPath(a.id, mt.batch.id), {
      method: "POST",
      session: owner,
      body: { masterBatchId: csv.batch.id },
    });
    expect(res.status).toBe(202);
    await runLinkJobs(t.db, mt.batch.id);
    const out = await list(mt.batch.id);
    const records = await forWorkspace({ workspaceId: a.id }, t.db).records.listByBatch(
      mt.batch.id,
    );
    expect(out.items).toHaveLength(records.length);
    console.log(`M2-20 MT101 demo links: ${JSON.stringify(out.counts)}`);
    expect(out.counts.matched).toBeGreaterThan(0);
  });

  it("AC 3: a party whose master record is needs_review is matched but not applied until approved (L2)", async () => {
    const f = await seedLinkFixture(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      masterStatuses: ["needs_review"],
    });
    const res = await call(app, linksPath(a.id, f.paymentBatchId), {
      method: "POST",
      session: reviewer,
      body: { masterBatchId: f.masterBatchId },
    });
    expect(res.status).toBe(202);
    await runLinkJobs(t.db, f.paymentBatchId);
    const out = await list(f.paymentBatchId);
    const matched = out.items.find((i) => i.status === "matched");
    expect(matched?.masterRecordId).toBe(f.masterIds[0]);
    expect(matched?.applied).toBe(false);
    expect(matched?.candidates[0]?.recordStatus).toBe("needs_review");
    expect(matched?.candidates[0]?.proposedLines).toEqual([
      "Sample Road 1",
      "10115 Testville",
      "DE",
    ]);
    expect(out.counts).toMatchObject({ matched: 1, ambiguous: 1, none: 1, notApplied: 1, open: 2 });

    // A reviewer approves the master record (M2-17): now it is applied.
    const rec = await call(app, `/api/v1/workspaces/${a.id}/records/${f.masterIds[0]}/decisions`, {
      method: "POST",
      session: reviewer,
      body: { action: "approve", proposalVersion: 0 },
    });
    expect(rec.status).toBe(200);
    const after = await list(f.paymentBatchId);
    expect(after.items.find((i) => i.status === "matched")?.applied).toBe(true);
    expect(after.counts.notApplied).toBe(0);
  });

  it("AC 4: resolving records link.resolved with actor and time; the same Idempotency-Key twice appends nothing", async () => {
    const f = await seedOpenLink(t.db, { workspaceId: a.id, userId: a.owner.id });
    const path = `/api/v1/workspaces/${a.id}/links/${f.ambiguousLinkId}/resolve`;
    const pick = f.masterIds[2] ?? "";
    const send = (body: unknown, key?: string) =>
      call(app, path, {
        method: "POST",
        session: reviewer,
        body,
        ...(key ? { headers: { "idempotency-key": key } } : {}),
      });
    const first = await send({ masterRecordId: pick }, "m2-20-resolve-1");
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    const replay = await send({ masterRecordId: pick }, "m2-20-resolve-1");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(firstBody);
    expect(await auditCount("link.resolved", `link:${f.ambiguousLinkId}`)).toBe(1);
    const row = (
      await t.pool.query(
        "select actor_id, actor_kind, at from audit_events where action = 'link.resolved' and subject = $1",
        [`link:${f.ambiguousLinkId}`],
      )
    ).rows[0];
    expect(row.actor_id).toBe(a.reviewer.id);
    expect(row.actor_kind).toBe("session");
    expect(row.at).toBeInstanceOf(Date);
    // The same choice without a key: 200, no new event. Another choice: 409. A non-candidate: 422.
    expect((await send({ masterRecordId: pick })).status).toBe(200);
    expect(await auditCount("link.resolved", `link:${f.ambiguousLinkId}`)).toBe(1);
    const other = await send({ masterRecordId: f.masterIds[1] });
    expect(other.status).toBe(409);
    expect(other.headers.get("content-type")).toBe("application/problem+json");
    const listed = await list(f.paymentBatchId);
    const item = listed.items.find((i) => i.id === f.ambiguousLinkId);
    expect(item?.resolution).toMatchObject({ choice: "master_record", actorId: a.reviewer.id });
    expect(item?.masterRecordId).toBe(pick);
    expect(listed.counts.open).toBe(1);

    // The unmatched party: only "keep the original address" (null) is possible.
    const nonePath = `/api/v1/workspaces/${a.id}/links/${f.noneLinkId}/resolve`;
    const bad = await call(app, nonePath, {
      method: "POST",
      session: reviewer,
      body: { masterRecordId: f.masterIds[0] },
    });
    expect(bad.status).toBe(422);
    const keep = await call(app, nonePath, {
      method: "POST",
      session: reviewer,
      body: { masterRecordId: null },
    });
    expect(keep.status).toBe(200);
    expect(((await keep.json()) as { link: { resolution: string } }).link.resolution).toBe(
      "keep_original",
    );
    // A matched link has nothing to resolve.
    const matched = listed.items.find((i) => i.status === "matched");
    const m = await call(app, `/api/v1/workspaces/${a.id}/links/${matched?.id}/resolve`, {
      method: "POST",
      session: reviewer,
      body: { masterRecordId: null },
    });
    expect(m.status).toBe(409);
  });

  it("AC 5: another workspace's master batch, payment batch or link answers 404 and changes nothing", async () => {
    const mine = await seedLinkFixture(t.db, { workspaceId: a.id, userId: a.owner.id });
    const theirs = await seedOpenLink(t.db, { workspaceId: b.id, userId: b.owner.id });
    const snapshot = async () =>
      JSON.stringify(
        (
          await t.pool.query(
            "select l.id, l.resolution, l.master_record_id from payment_file_links l join batches b on b.id = l.payment_batch_id where b.workspace_id = $1 order by l.id",
            [b.id],
          )
        ).rows,
      );
    const before = await snapshot();
    const runs = async () =>
      (await t.pool.query("select count(*)::int as n from link_runs")).rows[0].n as number;
    const runsBefore = await runs();
    const cross = await call(app, linksPath(a.id, mine.paymentBatchId), {
      method: "POST",
      session: owner,
      body: { masterBatchId: theirs.masterBatchId },
    });
    expect(cross.status).toBe(404);
    expect(cross.headers.get("content-type")).toBe("application/problem+json");
    const crossPay = await call(app, linksPath(a.id, theirs.paymentBatchId), {
      method: "POST",
      session: owner,
      body: { masterBatchId: mine.masterBatchId },
    });
    expect(crossPay.status).toBe(404);
    expect(
      (await call(app, linksPath(a.id, theirs.paymentBatchId), { session: owner })).status,
    ).toBe(404);
    const crossLink = await call(
      app,
      `/api/v1/workspaces/${a.id}/links/${theirs.ambiguousLinkId}/resolve`,
      {
        method: "POST",
        session: owner,
        body: { masterRecordId: null },
      },
    );
    expect(crossLink.status).toBe(404);
    expect(await runs()).toBe(runsBefore);
    expect(await snapshot()).toBe(before);
    // Wrong kinds: a master list as the payment file is 422.
    const wrong = await call(app, linksPath(a.id, mine.masterBatchId), {
      method: "POST",
      session: owner,
      body: { masterBatchId: mine.masterBatchId },
    });
    expect(wrong.status).toBe(422);
  });
});
