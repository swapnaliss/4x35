/**
 * Audit events (M1-08 AC 5, `.kiro/specs/security-baseline/design.md`), real Postgres + pg-boss:
 *   each audited action (sign-in success and failure, sign-out, invite create/accept, reset-link
 *   issue/use, role change, upload, export create, download) writes exactly one `audit_events` row
 *   in its own transaction; a rolled-back action writes none;
 *   P-audit-hash-stable: the same data with keys in any order hashes the same (planted bug caught);
 *   no audit row holds an address, a file name or an email in clear text.
 */
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import type { App } from "../src/app.js";
import { AUDIT_ACTIONS, auditHash, emailHash } from "../src/audit/record.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import {
  call,
  email,
  PASSWORD,
  type SeededWorkspace,
  seedUser,
  seedWorkspace,
  sessionCookieOf,
  sessionFor,
  testApp,
} from "./identity-support.js";
import { runLinkJobs, seedLinkFixture } from "./link-support.js";
import { seedPreflightRun } from "./preflight-support.js";
import { seedReviewBatch } from "./review-support.js";
import { csvForm, syntheticCsv, uploadAndProcess } from "./slice-support.js";
import { urlFor } from "./support.js";

const NUM_RUNS = Math.max(1000, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

/** A JSON value with nested objects, so key order matters at every level. */
const json: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: "small" },
    fc.string(),
    fc.integer(),
    fc.boolean(),
    fc.constant(null),
    fc.array(tie("value"), { maxLength: 4 }),
    tie("object"),
  ),
  object: fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), tie("value"), { maxKeys: 5 }),
})).object;

/** The same value with every object's keys inserted in the reverse order (recursively). */
function reorder(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reorder);
  if (v !== null && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).reverse()) out[k] = reorder((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

function stable(hash: (d: unknown) => string) {
  return fc.property(json, (data) => {
    expect(hash(reorder(data))).toBe(hash(data));
    expect(hash(data)).toMatch(/^[0-9a-f]{64}$/);
  });
}

describe("P-audit-hash-stable (M1-08)", () => {
  it(`P-audit-hash-stable: the same data with keys in any order hashes the same (${NUM_RUNS} runs)`, () => {
    fc.assert(stable(auditHash), { numRuns: NUM_RUNS });
    expect(auditHash({ a: 1 })).not.toBe(auditHash({ a: 2 }));
  });

  it("P-audit-hash-stable: the planted bug (JSON.stringify without sorting keys) is caught", () => {
    const planted = (d: unknown) => auditHash(d, (v) => JSON.stringify(v));
    const result = fc.check(stable(planted), { numRuns: NUM_RUNS, seed: 9091 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `P-audit-hash-stable: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
    );
  });
});

describe.skipIf(!hasDatabase)("audit events (M1-08, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime;
  let w: SeededWorkspace;
  const emails: string[] = [];

  beforeAll(async () => {
    t = await createTestDatabase("audit", { migrate: true });
    app = testApp(t.db, t.pool);
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    w = await seedWorkspace(t.db, "audit");
    emails.push(w.owner.email, w.reviewer.email);
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  const allRows = async () =>
    (await t.pool.query("select * from audit_events order by at, id")).rows as {
      id: string;
      action: string;
      workspace_id: string | null;
      actor_id: string | null;
      actor_kind: string;
      subject: string;
      data_hash: string;
    }[];

  /** Runs `act` and returns the audit rows it added. */
  async function added(act: () => Promise<void>) {
    const before = new Set((await allRows()).map((r) => JSON.stringify(r)));
    await act();
    return (await allRows()).filter((r) => !before.has(JSON.stringify(r)));
  }

  it("AC 5: each audited action writes exactly one audit_events row", async () => {
    const owner = await sessionFor(t.db, w.owner.id);
    const seen: Record<string, number> = {};
    const expectOne = async (action: string, act: () => Promise<void>) => {
      const rows = await added(act);
      expect(
        rows.map((r) => r.action),
        action,
      ).toEqual([action]);
      seen[action] = rows.length;
      return rows[0];
    };

    const ok = await expectOne("auth.login.succeeded", async () => {
      const res = await call(app, "/api/v1/auth/login", {
        method: "POST",
        body: { email: w.owner.email, password: PASSWORD },
      });
      expect(res.status).toBe(200);
      expect(sessionCookieOf(res)).toBeDefined();
    });
    expect(ok).toMatchObject({ workspace_id: null, actor_id: w.owner.id, actor_kind: "session" });
    expect(ok?.subject).toBe(`user:${w.owner.id}`);

    const failedKnown = await expectOne("auth.login.failed", async () => {
      const res = await call(app, "/api/v1/auth/login", {
        method: "POST",
        body: { email: w.reviewer.email, password: "synthetic wrong password" },
      });
      expect(res.status).toBe(401);
    });
    expect(failedKnown).toMatchObject({ actor_id: w.reviewer.id, subject: "login" });
    expect(failedKnown?.data_hash).toBe(
      auditHash({ emailHash: emailHash(w.reviewer.email), knownUser: true }),
    );
    const unknown = email("audit-unknown");
    emails.push(unknown);
    const failedUnknown = await expectOne("auth.login.failed", async () => {
      const res = await call(app, "/api/v1/auth/login", {
        method: "POST",
        body: { email: unknown, password: "synthetic wrong password" },
      });
      expect(res.status).toBe(401);
    });
    expect(failedUnknown?.actor_id).toBeNull();

    const outSession = await sessionFor(t.db, w.reviewer.id);
    await expectOne("auth.logout", async () => {
      const res = await call(app, "/api/v1/auth/logout", { method: "POST", session: outSession });
      expect(res.status).toBe(204);
    });

    const invitee = email("audit-invitee");
    emails.push(invitee);
    let token = "";
    const created = await expectOne("invite.created", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/invites`, {
        method: "POST",
        session: owner,
        body: { email: invitee, role: "reviewer" },
      });
      expect(res.status).toBe(201);
      token = ((await res.json()) as { token: string }).token;
    });
    expect(created?.workspace_id).toBe(w.id);
    await expectOne("invite.accepted", async () => {
      const res = await call(app, "/api/v1/invites/accept", {
        method: "POST",
        body: { token, password: PASSWORD },
      });
      expect(res.status).toBe(200);
    });

    const member = await seedUser(t.db, "audit-member");
    emails.push(member.email);
    await call(app, `/api/v1/workspaces/${w.id}/members/${member.id}`, {
      method: "PATCH",
      session: owner,
      body: { role: "reviewer" },
    }); // not a member yet: 404, and no row (checked by the rollback test below)
    const { forWorkspace } = await import("@4x35/db");
    await forWorkspace({ workspaceId: w.id }, t.db).memberships.add(member.id, "reviewer");
    let resetToken = "";
    await expectOne("reset_link.issued", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/members/${member.id}/reset-link`, {
        method: "POST",
        session: owner,
      });
      expect(res.status).toBe(201);
      resetToken = ((await res.json()) as { token: string }).token;
    });
    await expectOne("reset_link.used", async () => {
      const res = await call(app, "/api/v1/password-reset", {
        method: "POST",
        body: { token: resetToken, password: "synthetic new password 7" },
      });
      expect(res.status).toBe(204);
    });
    await expectOne("member.role_changed", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/members/${member.id}`, {
        method: "PATCH",
        session: owner,
        body: { role: "owner" },
      });
      expect(res.status).toBe(200);
    });

    await expectOne("batch.uploaded", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/batches`, {
        method: "POST",
        session: owner,
        body: csvForm(syntheticCsv()),
      });
      expect(res.status).toBe(201);
    });

    const processed = await uploadAndProcess(t.db, w.id, w.owner.id);
    const base = `/api/v1/workspaces/${w.id}/batches/${processed.batchId}/exports`;
    let exportId = "";
    await expectOne("export.created", async () => {
      const res = await call(app, base, { method: "POST", session: owner });
      expect(res.status).toBe(201);
      exportId = ((await res.json()) as { exports: { id: string }[] }).exports[0]?.id ?? "";
    });
    await expectOne("export.downloaded", async () => {
      const res = await call(app, `${base}/${exportId}`, { session: owner });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    });

    // Column mapping (M2-05): a CSV uploaded for review, then its map confirmed.
    const review = csvForm(syntheticCsv());
    review.append("mapping", "review");
    const uploaded = await call(app, `/api/v1/workspaces/${w.id}/batches`, {
      method: "POST",
      session: owner,
      body: review,
    });
    const reviewId = ((await uploaded.json()) as { batch: { id: string } }).batch.id;
    await expectOne("batch.mapping_confirmed", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/batches/${reviewId}/mapping`, {
        method: "PUT",
        session: owner,
        body: {
          columns: [
            { column: 0, role: "name" },
            { column: 1, role: "addressLine1" },
            { column: 2, role: "addressLine2" },
            { column: 3, role: "country" },
          ],
          pack: { id: "core-minimal", version: "0.1.0" },
          form: "hybrid",
        },
      });
      expect(res.status).toBe(200);
    });

    // API tokens (M3-01): issue and revoke by the owner's session, first use of the day by the token.
    let apiToken = "";
    let apiTokenId = "";
    const issued = await expectOne("token.created", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/tokens`, {
        method: "POST",
        session: owner,
        body: { scopes: ["batches:read_summary"] },
      });
      expect(res.status).toBe(201);
      ({ token: apiToken, id: apiTokenId } = (await res.json()) as { token: string; id: string });
    });
    expect(issued).toMatchObject({ actor_id: w.owner.id, actor_kind: "session" });
    const used = await expectOne("token.used", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/batches`, {
        headers: { authorization: `Bearer ${apiToken}` },
      });
      expect(res.status).toBe(200);
    });
    expect(used).toMatchObject({ actor_id: apiTokenId, actor_kind: "token" });
    expect(used?.subject).toBe(`token:${apiTokenId}`);
    await expectOne("token.revoked", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/tokens/${apiTokenId}`, {
        method: "DELETE",
        session: owner,
      });
      expect(res.status).toBe(204);
    });
    // M2-14: the owner turns the optional LLM step on.
    const optIn = await expectOne("workspace.llm_opt_in_changed", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/settings`, {
        method: "PATCH",
        session: owner,
        body: { llmOptIn: true },
      });
      expect(res.status).toBe(200);
    });
    expect(optIn).toMatchObject({ actor_id: w.owner.id, actor_kind: "session" });
    expect(optIn?.subject).toBe(`workspace:${w.id}`);

    // Review (M2-17): a decision on one record, then a bulk approve; each one row.
    const reviewBatch = await seedReviewBatch(t.db, {
      workspaceId: w.id,
      userId: w.owner.id,
      n: 3,
    });
    const [r0, r1] = reviewBatch.records.map((r) => r.id);
    const decided = await expectOne("decision.recorded", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/records/${r0}/decisions`, {
        method: "POST",
        session: owner,
        body: { action: "approve", proposalVersion: 0 },
      });
      expect(res.status).toBe(200);
    });
    expect(decided).toMatchObject({ actor_id: w.owner.id, actor_kind: "session" });
    expect(decided?.subject).toBe(`record:${r0}`);
    const bulk = await expectOne("decision.bulk_approved", async () => {
      const res = await call(
        app,
        `/api/v1/workspaces/${w.id}/batches/${reviewBatch.batchId}/bulk-approve`,
        { method: "POST", session: owner, body: { items: [{ id: r1, proposalVersion: 0 }] } },
      );
      expect(res.status).toBe(200);
    });
    expect(bulk?.subject).toBe(`batch:${reviewBatch.batchId}`);

    // Linking (M2-20): a link run asked for, then a person resolves the ambiguous party; each one row.
    const lf = await seedLinkFixture(t.db, { workspaceId: w.id, userId: w.owner.id });
    const requested = await expectOne("links.requested", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/batches/${lf.paymentBatchId}/links`, {
        method: "POST",
        session: owner,
        body: { masterBatchId: lf.masterBatchId },
      });
      expect(res.status).toBe(202);
    });
    expect(requested?.subject).toBe(`batch:${lf.paymentBatchId}`);
    await runLinkJobs(t.db, lf.paymentBatchId);
    const amb = (
      await t.pool.query(
        "select id from payment_file_links where payment_batch_id = $1 and status = 'ambiguous'",
        [lf.paymentBatchId],
      )
    ).rows[0]?.id as string;
    const resolved = await expectOne("link.resolved", async () => {
      const res = await call(app, `/api/v1/workspaces/${w.id}/links/${amb}/resolve`, {
        method: "POST",
        session: owner,
        body: { masterRecordId: null },
      });
      expect(res.status).toBe(200);
    });
    expect(resolved).toMatchObject({ actor_id: w.owner.id, actor_kind: "session" });
    expect(resolved?.subject).toBe(`link:${amb}`);

    // Pre-flight (M2-21): a pre-flight asked for is one row (ids and counts only).
    const pf = await seedPreflightRun(t.db, { workspaceId: w.id, userId: w.owner.id });
    const seedCompleted = (await allRows()).filter(
      (r) => r.action === "preflight.completed" && r.subject === `batch:${pf.paymentBatchId}`,
    );
    const preflight = await expectOne("preflight.requested", async () => {
      const res = await call(
        app,
        `/api/v1/workspaces/${w.id}/batches/${pf.paymentBatchId}/preflight`,
        { method: "POST", session: owner, body: { packId: "zkb", packVersion: "1.1.0" } },
      );
      expect(res.status).toBe(202);
    });
    expect(preflight).toMatchObject({ actor_id: w.owner.id, actor_kind: "session" });
    expect(preflight?.subject).toBe(`batch:${pf.paymentBatchId}`);
    // The worker (mode "all") runs that pre-flight and writes one `preflight.completed` (system) on
    // its own schedule. Drain it here, so no later test's row capture picks it up (BL-01 pre-gate
    // M2). The seed's own run (bnp-paribas, run in-process) already wrote one for this batch.
    const completedFor = async () =>
      (await allRows()).filter(
        (r) => r.action === "preflight.completed" && r.subject === `batch:${pf.paymentBatchId}`,
      );
    const fromSeed = seedCompleted.length;
    let completed = await completedFor();
    while (completed.length === fromSeed) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      completed = await completedFor();
    }
    const fromRequest = completed.filter((r) => !seedCompleted.some((x) => x.id === r.id));
    expect(fromRequest).toHaveLength(1);
    expect(fromRequest[0]).toMatchObject({ actor_id: null, actor_kind: "system" });

    expect(Object.keys(seen).sort()).toEqual([...AUDIT_ACTIONS].sort());
    console.log(
      `AC 5: one row each for ${Object.keys(seen).length} actions: ${Object.keys(seen).join(", ")}`,
    );
  });

  it("AC 5: a rolled-back action writes no audit row", async () => {
    const rows = await added(async () => {
      await expect(
        ingestUpload(
          t.db,
          { workspaceId: w.id, userId: w.owner.id, bytes: syntheticCsv(), form: "hybrid" },
          {
            afterInsert: async () => {
              throw new Error("synthetic failure after insert");
            },
          },
        ),
      ).rejects.toThrow("synthetic failure after insert");
      // A refused action (an invite for an existing member) writes none either.
      const owner = await sessionFor(t.db, w.owner.id);
      const res = await call(app, `/api/v1/workspaces/${w.id}/invites`, {
        method: "POST",
        session: owner,
        body: { email: w.reviewer.email, role: "reviewer" },
      });
      expect(res.status).toBe(409);
    });
    expect(rows).toEqual([]);
  });

  it("AC 5: no audit row holds an address, a file name or an email in clear text", async () => {
    const rows = await allRows();
    expect(rows.length).toBeGreaterThan(10);
    const text = JSON.stringify(rows).toLowerCase();
    for (const e of emails) expect(text).not.toContain(e.toLowerCase());
    for (const needle of [
      "sample road",
      "testville",
      "example supplier",
      "synthetic.csv",
      ".csv",
    ]) {
      expect(text).not.toContain(needle);
    }
    for (const r of rows) {
      expect(r.subject).toMatch(
        /^((user|invite|reset|batch|record|export|workspace|token|link):[0-9a-f-]{36}|login)$/,
      );
      expect(r.data_hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
