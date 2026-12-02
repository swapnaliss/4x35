/**
 * The review API (M2-17, `.kiro/specs/review/design.md`) against a real Postgres 17 through the HTTP
 * app. Every value is synthetic.
 *   AC 2  two concurrent approves at one version: one 200, one 409, one Decision, version + 1
 *   AC 3  bulk approve of 500 records (3 stale, 2 foreign, 5 not auto-approvable): exact counts
 *   AC 4  four-eyes: the uploader's approve is 403, a second member's succeeds; off, the uploader can
 *   AC 5  reopen: approved → needs_review, both Decisions kept, reviewed → ready_for_review
 *   AC 6  a repeated POST with the same Idempotency-Key replays and appends nothing
 *   AC 7  a 71-character StrtNm is kept whole with `length.exceeded`; BldgNm on pain.001.001.03
 *         goes to AdrLine (hybrid, pack overflow) or becomes a finding
 *   AC 8  review action p95 over 200 sequential decisions on a 500-record batch (printed)
 *   P-TOK-3 over HTTP (owner AC, #39 comment 7302459347): a `batches:read_summary`-only token gets
 *         403 on each review route; a `records:edit` token's edit is stored `external` and leaves the
 *         record in needs_review; a token's approve is 403; a session reviewer then approves.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { issueToken } from "../../src/identity/tokens.js";
import {
  addMember,
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "../identity-support.js";
import { seedReviewBatch } from "../review-support.js";

interface Field {
  element: string;
  index: number;
  value: string;
  provenance: { kind: string; actorId?: string; tokenId?: string };
}
interface DecisionBody {
  record: { id: string; status: string; version: number };
  batch: { id: string; status: string };
  decision: { id: string; action: string; actorKind: string };
  proposal: {
    fields: Field[];
    findings: { ruleId: string; target: { element: string; index: number } | null }[];
  };
}

describe.skipIf(!hasDatabase)("review API (M2-17, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let a: SeededWorkspace;
  let b: SeededWorkspace;

  beforeAll(async () => {
    t = await createTestDatabase("review-api", { migrate: true });
    app = testApp(t.db, t.pool);
    a = await seedWorkspace(t.db, "review-a");
    b = await seedWorkspace(t.db, "review-b");
  });
  afterAll(async () => {
    await t?.dropAndClose();
  });

  const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await t.pool.query(text, params)).rows as T[];
  const decisionsOf = async (recordId: string) =>
    (
      await q<{ n: number }>("select count(*)::int as n from decisions where record_id = $1", [
        recordId,
      ])
    )[0]?.n;
  const recordRow = async (id: string) =>
    (
      await q<{ status: string; version: number }>(
        "select status, version from records where id = $1",
        [id],
      )
    )[0];
  const batchStatus = async (id: string) =>
    (await q<{ status: string }>("select status from batches where id = $1", [id]))[0]?.status;
  const setFourEyes = (workspaceId: string, on: boolean) =>
    q(
      `update workspaces set settings = settings || jsonb_build_object('fourEyes', $2::boolean) where id = $1`,
      [workspaceId, on],
    );
  /** A fresh reviewer of `w` (the per-user API limit, 300/min, must not decide a test). */
  const reviewer = async (
    w: SeededWorkspace,
    role: "reviewer" | "owner" = "reviewer",
  ): Promise<TestSession> => sessionFor(t.db, (await addMember(t.db, w.id, "review", role)).id);
  const decide = (
    s: TestSession | { token: string },
    w: SeededWorkspace,
    recordId: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    call(app, `/api/v1/workspaces/${w.id}/records/${recordId}/decisions`, {
      method: "POST",
      body,
      ...("token" in s
        ? { headers: { ...headers, authorization: `Bearer ${s.token}` } }
        : { session: s, headers }),
    });

  it("AC 2: two concurrent approves of one record at one version: exactly one 200 and one 409, one Decision, version + 1", async () => {
    const batch = await seedReviewBatch(t.db, { workspaceId: a.id, userId: a.owner.id, n: 3 });
    const id = batch.records[0]?.id ?? "";
    const [s1, s2] = [await reviewer(a), await reviewer(a)];
    const before = await recordRow(id);
    const results = await Promise.all([
      decide(s1, a, id, { action: "approve", proposalVersion: 0 }),
      decide(s2, a, id, { action: "approve", proposalVersion: 0 }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    const conflict = results.find((r) => r.status === 409);
    expect(conflict?.headers.get("content-type")).toBe("application/problem+json");
    expect(await conflict?.json()).toMatchObject({
      status: 409,
      currentVersion: 1,
      currentStatus: "approved",
    });
    expect(await decisionsOf(id)).toBe(1);
    expect(await recordRow(id)).toEqual({
      status: "approved",
      version: (before?.version ?? 0) + 1,
    });
    console.log(
      `AC 2: concurrent approves answered ${statuses.join(" and ")}; decisions 1; version ${before?.version} -> ${(before?.version ?? 0) + 1}`,
    );
  });

  it("AC 3: bulk approve of 500 records with 3 stale, 2 foreign and 5 non-auto-approvable ids reports exactly those counts and approves only the ok items", async () => {
    const statuses = Array.from({ length: 500 }, (_, i): "needs_review" | "auto_approvable" =>
      i % 100 === 7 ? "needs_review" : "auto_approvable",
    );
    const batch = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 500,
      statuses,
    });
    const foreign = await seedReviewBatch(t.db, { workspaceId: b.id, userId: b.owner.id, n: 2 });
    const stale = new Set(
      batch.records
        .filter((r) => r.status === "auto_approvable")
        .slice(10, 13)
        .map((r) => r.id),
    );
    const items = [
      ...batch.records.map((r) => ({ id: r.id, proposalVersion: stale.has(r.id) ? 4 : 0 })),
      ...foreign.records.map((r) => ({ id: r.id, proposalVersion: 0 })),
    ];
    const s = await reviewer(a);
    const res = await call(
      app,
      `/api/v1/workspaces/${a.id}/batches/${batch.batchId}/bulk-approve`,
      {
        method: "POST",
        session: s,
        body: { items },
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      results: { id: string; result: string }[];
      batch: { status: string };
    };
    const count = (r: string) => body.results.filter((x) => x.result === r).length;
    const counts = {
      ok: count("ok"),
      conflict: count("conflict"),
      forbidden: count("forbidden"),
      not_auto_approvable: count("not_auto_approvable"),
    };
    expect(counts).toEqual({ ok: 492, conflict: 3, forbidden: 2, not_auto_approvable: 5 });
    expect(
      body.results
        .filter((x) => x.result === "forbidden")
        .map((x) => x.id)
        .sort(),
    ).toEqual(foreign.records.map((r) => r.id).sort());
    const db = await q<{ status: string; n: number }>(
      "select status, count(*)::int as n from records where batch_id = $1 group by status order by status",
      [batch.batchId],
    );
    expect(db).toEqual([
      { status: "approved", n: 492 },
      { status: "auto_approvable", n: 3 },
      { status: "needs_review", n: 5 },
    ]);
    const okIds = body.results.filter((x) => x.result === "ok").map((x) => x.id);
    const approved = await q<{ id: string }>(
      "select id from records where batch_id = $1 and status = 'approved'",
      [batch.batchId],
    );
    expect(approved.map((r) => r.id).sort()).toEqual([...okIds].sort());
    expect(
      (
        await q<{ n: number }>(
          "select count(*)::int as n from decisions d join records r on r.id = d.record_id where r.batch_id = $1",
          [batch.batchId],
        )
      )[0]?.n,
    ).toBe(492);
    expect(
      await q("select status, version from records where batch_id = $1 order by id", [
        foreign.batchId,
      ]),
    ).toEqual([
      { status: "auto_approvable", version: 0 },
      { status: "auto_approvable", version: 0 },
    ]);
    expect(body.batch.status).toBe("ready_for_review");
    console.log(`AC 3: 502 items -> ${JSON.stringify(counts)}; database: ${JSON.stringify(db)}`);
  });

  it("AC 4: with four-eyes on, the uploader's approve is 403 problem+json and a second member's succeeds; with four-eyes off the uploader can approve", async () => {
    const w = await seedWorkspace(t.db, "four-eyes");
    const batch = await seedReviewBatch(t.db, { workspaceId: w.id, userId: w.owner.id, n: 3 });
    const [r0, r1, r2] = batch.records.map((r) => r.id);
    const uploader = await sessionFor(t.db, w.owner.id);
    await setFourEyes(w.id, true);
    const refused = await decide(uploader, w, r0 ?? "", { action: "approve", proposalVersion: 0 });
    expect(refused.status).toBe(403);
    expect(refused.headers.get("content-type")).toBe("application/problem+json");
    expect(((await refused.json()) as { type: string }).type).toMatch(/four_eyes$/);
    expect(await recordRow(r0 ?? "")).toEqual({ status: "auto_approvable", version: 0 });
    // The uploader's bulk approve reports the item forbidden and changes nothing.
    const bulk = await call(
      app,
      `/api/v1/workspaces/${w.id}/batches/${batch.batchId}/bulk-approve`,
      {
        method: "POST",
        session: uploader,
        body: { items: [{ id: r1, proposalVersion: 0 }] },
      },
    );
    expect(((await bulk.json()) as { results: { result: string }[] }).results).toEqual([
      { id: r1, result: "forbidden" },
    ]);
    const second = await sessionFor(t.db, w.reviewer.id);
    const ok = await decide(second, w, r0 ?? "", { action: "approve", proposalVersion: 0 });
    expect(ok.status).toBe(200);
    await setFourEyes(w.id, false);
    const own = await decide(uploader, w, r2 ?? "", { action: "approve", proposalVersion: 0 });
    expect(own.status).toBe(200);
    console.log(
      "AC 4: four-eyes on: uploader 403, second member 200, uploader bulk item forbidden; off: uploader 200",
    );
  });

  it("AC 5: reopen moves an approved record back to needs_review, keeps both Decisions, and moves a reviewed batch back to ready_for_review", async () => {
    const batch = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 2,
      statuses: ["auto_approvable", "already_valid"],
    });
    const id = batch.records[0]?.id ?? "";
    const s = await reviewer(a);
    const approved = await decide(s, a, id, { action: "approve", proposalVersion: 0 });
    expect(approved.status).toBe(200);
    expect(((await approved.json()) as DecisionBody).batch.status).toBe("reviewed");
    expect(await batchStatus(batch.batchId)).toBe("reviewed");
    const reopened = await decide(s, a, id, { action: "reopen", proposalVersion: 1 });
    expect(reopened.status).toBe(200);
    const body = (await reopened.json()) as DecisionBody;
    expect(body.record).toMatchObject({ status: "needs_review", version: 2 });
    expect(body.batch.status).toBe("ready_for_review");
    expect(await batchStatus(batch.batchId)).toBe("ready_for_review");
    const detail = await call(app, `/api/v1/workspaces/${a.id}/records/${id}`, { session: s });
    const d = (await detail.json()) as { decisions: { action: string }[] };
    expect(d.decisions.map((x) => x.action)).toEqual(["approve", "reopen"]);
    expect(await decisionsOf(id)).toBe(2);
    console.log(
      "AC 5: approve -> batch reviewed; reopen -> record needs_review v2, batch ready_for_review, decisions [approve, reopen]",
    );
  });

  it("AC 6: repeating a POST with the same Idempotency-Key returns the stored response and appends nothing", async () => {
    const batch = await seedReviewBatch(t.db, { workspaceId: a.id, userId: a.owner.id, n: 3 });
    const [r0, r1] = batch.records.map((r) => r.id);
    const s = await reviewer(a);
    const key = { "Idempotency-Key": `review-${randomUUID()}` };
    const first = await decide(s, a, r0 ?? "", { action: "approve", proposalVersion: 0 }, key);
    const firstText = await first.text();
    const again = await decide(s, a, r0 ?? "", { action: "approve", proposalVersion: 0 }, key);
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(again.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await again.text()).toBe(firstText);
    expect(await decisionsOf(r0 ?? "")).toBe(1);
    expect(await recordRow(r0 ?? "")).toEqual({ status: "approved", version: 1 });
    // Bulk approve too.
    const bulkKey = { "Idempotency-Key": `bulk-${randomUUID()}` };
    const bulkBody = { items: [{ id: r1, proposalVersion: 0 }] };
    const path = `/api/v1/workspaces/${a.id}/batches/${batch.batchId}/bulk-approve`;
    const b1 = await call(app, path, {
      method: "POST",
      session: s,
      body: bulkBody,
      headers: bulkKey,
    });
    const b1Text = await b1.text();
    const b2 = await call(app, path, {
      method: "POST",
      session: s,
      body: bulkBody,
      headers: bulkKey,
    });
    expect(b2.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await b2.text()).toBe(b1Text);
    expect(await decisionsOf(r1 ?? "")).toBe(1);
    console.log(
      "AC 6: decision and bulk approve replayed with Idempotent-Replayed: true; one Decision each",
    );
  });

  it("AC 7: a 71-character StrtNm is kept whole with length.exceeded; BldgNm on pain.001.001.03 goes to AdrLine (hybrid, pack overflow) or becomes a finding", async () => {
    const s = await reviewer(a);
    const csv = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 1,
      statuses: ["needs_review"],
    });
    const street = `${"Synthetic Long Street Name ".repeat(3)}Ends Here`.slice(0, 71);
    expect([...street].length).toBe(71);
    const res = await decide(s, a, csv.records[0]?.id ?? "", {
      action: "edit",
      proposalVersion: 0,
      fields: [
        { element: "StrtNm", index: 0, value: street },
        { element: "TwnNm", index: 0, value: "Testville" },
        { element: "Ctry", index: 0, value: "DE" },
      ],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as DecisionBody;
    expect(body.record.status).toBe("edited");
    const strt = body.proposal.fields.find((f) => f.element === "StrtNm");
    expect(strt?.value).toBe(street);
    expect(strt?.provenance.kind).toBe("human");
    expect(
      body.proposal.findings.filter((f) => f.ruleId === "length.exceeded").map((f) => f.target),
    ).toEqual([{ element: "StrtNm", index: 0 }]);
    // Unchanged values keep their span provenance.
    expect(body.proposal.fields.find((f) => f.element === "TwnNm")?.provenance.kind).toBe("span");

    const bldg = async (pack: { id: string; version: string }, form: "hybrid" | "structured") => {
      const batch = await seedReviewBatch(t.db, {
        workspaceId: a.id,
        userId: a.owner.id,
        n: 1,
        statuses: ["needs_review"],
        pack,
        form,
        messageVersion: "pain.001.001.03",
      });
      const r = await decide(s, a, batch.records[0]?.id ?? "", {
        action: "edit",
        proposalVersion: 0,
        fields: [
          { element: "StrtNm", index: 0, value: "Sample Road" },
          { element: "TwnNm", index: 0, value: "Testville" },
          { element: "Ctry", index: 0, value: "DE" },
          { element: "BldgNm", index: 0, value: "Merrowind Tower" },
        ],
      });
      expect(r.status).toBe(200);
      return (await r.json()) as DecisionBody;
    };
    const routed = await bldg({ id: "cbpr-plus-generic", version: "1.1.0" }, "hybrid");
    expect(
      routed.proposal.fields
        .filter((f) => f.value === "Merrowind Tower")
        .map((f) => [f.element, f.index, f.provenance.kind]),
    ).toEqual([["AdrLine", 0, "human"]]);
    expect(routed.proposal.findings.map((f) => f.ruleId)).not.toContain(
      "element.unavailable_in_version",
    );
    for (const [pack, form] of [
      [{ id: "core-minimal", version: "0.1.0" }, "hybrid"],
      [{ id: "cbpr-plus-generic", version: "1.1.0" }, "structured"],
    ] as const) {
      const r = await bldg(pack, form);
      expect(
        r.proposal.fields.filter((f) => f.value === "Merrowind Tower").map((f) => f.element),
      ).toEqual(["BldgNm"]);
      expect(
        r.proposal.findings
          .filter((f) => f.ruleId === "element.unavailable_in_version")
          .map((f) => f.target),
      ).toEqual([{ element: "BldgNm", index: 0 }]);
    }
    console.log(
      "AC 7: StrtNm 71 chars kept whole + length.exceeded; BldgNm on pain.001.001.03: cbpr-plus-generic@1.1.0 hybrid -> AdrLine[0]; core-minimal hybrid and cbpr structured -> element.unavailable_in_version",
    );
  });

  it("AC 8: review action p95 ≤ 300 ms over 200 sequential decisions on a 500-record batch", async () => {
    const batch = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 500,
      statuses: ["auto_approvable", "needs_review"],
    });
    const s = await reviewer(a);
    const times: number[] = [];
    for (const [i, r] of batch.records.slice(0, 200).entries()) {
      const body =
        i % 4 === 3
          ? {
              action: "edit",
              proposalVersion: 0,
              fields: [
                { element: "StrtNm", index: 0, value: "Edited Sample Road" },
                { element: "Ctry", index: 0, value: "DE" },
              ],
            }
          : { action: i % 4 === 2 ? "unknown" : "approve", proposalVersion: 0 };
      const start = performance.now();
      const res = await decide(s, a, r.id, body);
      times.push(performance.now() - start);
      expect(res.status, `decision ${i}`).toBe(200);
    }
    const sorted = [...times].sort((x, y) => x - y);
    const p = (f: number) =>
      sorted[Math.min(sorted.length - 1, Math.ceil(f * sorted.length) - 1)] ?? Number.NaN;
    console.log(
      `AC 8: 200 sequential decisions on a 500-record batch: p50 ${p(0.5).toFixed(1)} ms, p95 ${p(0.95).toFixed(1)} ms, max ${(sorted.at(-1) ?? 0).toFixed(1)} ms (local stack)`,
    );
    expect(p(0.95)).toBeLessThanOrEqual(300);
  });

  it("P-TOK-3 over HTTP: a batches:read_summary token gets 403 on every review route; a records:edit token's edit is external and needs_review; its approve is 403; a session reviewer then approves", async () => {
    const batch = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 2,
      statuses: ["needs_review"],
    });
    const [r0, r1] = batch.records.map((r) => r.id);
    const tokenOf = async (scopes: ("batches:read_summary" | "records:read" | "records:edit")[]) =>
      (await issueToken(t.db, a.id, a.owner.id, { scopes, expiresInDays: 1 })).token;
    const summary = await tokenOf(["batches:read_summary"]);
    const routes = [
      { method: "GET", path: `/api/v1/workspaces/${a.id}/batches/${batch.batchId}/records` },
      { method: "GET", path: `/api/v1/workspaces/${a.id}/records/${r0}` },
      {
        method: "POST",
        path: `/api/v1/workspaces/${a.id}/records/${r0}/decisions`,
        body: {
          action: "edit",
          proposalVersion: 0,
          fields: [{ element: "TwnNm", index: 0, value: "Testville" }],
        },
      },
      {
        method: "POST",
        path: `/api/v1/workspaces/${a.id}/batches/${batch.batchId}/bulk-approve`,
        body: { items: [{ id: r1, proposalVersion: 0 }] },
      },
    ];
    for (const r of routes) {
      const res = await call(app, r.path, {
        method: r.method,
        headers: { authorization: `Bearer ${summary}` },
        ...(r.body ? { body: r.body } : {}),
      });
      expect(res.status, `${r.method} ${r.path}`).toBe(403);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
    }
    expect(await decisionsOf(r0 ?? "")).toBe(0);

    const edit = await tokenOf(["records:edit"]);
    const tokenId = (
      await q<{ id: string }>("select id from api_tokens where prefix = $1", [edit.slice(0, 8)])
    )[0]?.id;
    const res = await decide({ token: edit }, a, r0 ?? "", {
      action: "edit",
      proposalVersion: 0,
      fields: [
        { element: "StrtNm", index: 0, value: "Sample Road" },
        { element: "TwnNm", index: 0, value: "Testville Nord" },
        { element: "Ctry", index: 0, value: "DE" },
      ],
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as DecisionBody;
    expect(body.record).toMatchObject({ status: "needs_review", version: 1 });
    expect(body.decision.actorKind).toBe("token");
    expect(body.proposal.fields.find((f) => f.element === "TwnNm")?.provenance).toEqual({
      kind: "external",
      tokenId,
    });
    expect(body.proposal.fields.find((f) => f.element === "StrtNm")?.provenance.kind).toBe("span");
    const approve = await decide({ token: edit }, a, r0 ?? "", {
      action: "approve",
      proposalVersion: 1,
    });
    expect(approve.status).toBe(403);
    expect(((await approve.json()) as { type: string }).type).toMatch(/token_cannot_approve$/);
    // Reads with records:read.
    const read = await tokenOf(["records:read"]);
    const detail = await call(app, `/api/v1/workspaces/${a.id}/records/${r0}`, {
      headers: { authorization: `Bearer ${read}` },
    });
    expect(detail.status).toBe(200);
    // The external value needs a session reviewer's approval.
    const s = await reviewer(a);
    const ok = await decide(s, a, r0 ?? "", { action: "approve", proposalVersion: 1 });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as DecisionBody).record.status).toBe("approved");
    const audit = await q<{ actor_kind: string; actor_id: string }>(
      "select actor_kind, actor_id from audit_events where action = 'decision.recorded' and subject = $1 order by at",
      [`record:${r0}`],
    );
    expect(audit).toEqual([
      { actor_kind: "token", actor_id: tokenId },
      { actor_kind: "session", actor_id: expect.any(String) },
    ]);
    console.log(
      "P-TOK-3: read_summary token 403 on 4 review routes; records:edit edit -> external, needs_review; token approve 403; session approve 200",
    );
  });

  it("M2-19 owner decision (#41): an edit of an auto_approvable record moves it to needs_review, for a session reviewer (human) and a records:edit token (external); then a reviewer approves", async () => {
    const batch = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 2,
      statuses: ["auto_approvable"],
    });
    const [r0, r1] = batch.records.map((r) => r.id);
    const fields = [
      { element: "StrtNm", index: 0, value: "Sample Road" },
      { element: "TwnNm", index: 0, value: "Testville Ost" },
      { element: "Ctry", index: 0, value: "DE" },
    ];
    const member = await addMember(t.db, a.id, "review", "reviewer");
    const s = await sessionFor(t.db, member.id);
    // Session: was `auto_approvable → edited`; now the edited values go back to review.
    const bySession = await decide(s, a, r0 ?? "", {
      action: "edit",
      proposalVersion: 0,
      fields,
    });
    expect(bySession.status).toBe(200);
    const sBody = (await bySession.json()) as DecisionBody;
    expect(sBody.record).toMatchObject({ status: "needs_review", version: 1 });
    expect(sBody.decision).toMatchObject({ action: "edit", actorKind: "session" });
    expect(sBody.proposal.fields.find((f) => f.element === "TwnNm")?.provenance).toEqual({
      kind: "human",
      actorId: member.id,
    });
    expect(await recordRow(r0 ?? "")).toEqual({ status: "needs_review", version: 1 });
    // Token: was 409 illegal_transition; now stored `external`, record in needs_review.
    const token = (
      await issueToken(t.db, a.id, a.owner.id, {
        scopes: ["records:edit"],
        expiresInDays: 1,
      })
    ).token;
    const tokenId = (
      await q<{ id: string }>("select id from api_tokens where prefix = $1", [token.slice(0, 8)])
    )[0]?.id;
    const byToken = await decide({ token }, a, r1 ?? "", {
      action: "edit",
      proposalVersion: 0,
      fields,
    });
    expect(byToken.status).toBe(200);
    const tBody = (await byToken.json()) as DecisionBody;
    expect(tBody.record).toMatchObject({ status: "needs_review", version: 1 });
    expect(tBody.decision).toMatchObject({ action: "edit", actorKind: "token" });
    expect(tBody.proposal.fields.find((f) => f.element === "TwnNm")?.provenance).toEqual({
      kind: "external",
      tokenId,
    });
    expect(await recordRow(r1 ?? "")).toEqual({ status: "needs_review", version: 1 });
    // Decisions stay append-only: one edit each, then a session approve settles both.
    for (const id of [r0, r1]) {
      const ok = await decide(s, a, id ?? "", { action: "approve", proposalVersion: 1 });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as DecisionBody).record.status).toBe("approved");
      expect(await decisionsOf(id ?? "")).toBe(2);
    }
    expect(await batchStatus(batch.batchId)).toBe("reviewed");
    console.log(
      "M2-19 edge: session edit auto_approvable -> needs_review (human); token edit auto_approvable -> needs_review (external); approve -> approved",
    );
  });

  it("M2-19: GET record carries the edit context: the version's elements (no Flr on pain.001.001.03), lengths, AdrLine occurrences, overflow policy and the pack charset", async () => {
    const xml = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 1,
      statuses: ["needs_review"],
      pack: { id: "cbpr-plus-generic", version: "1.1.0" },
      form: "hybrid",
      messageVersion: "pain.001.001.03",
    });
    const s = await reviewer(a);
    const res = await call(app, `/api/v1/workspaces/${a.id}/records/${xml.records[0]?.id}`, {
      session: s,
    });
    expect(res.status).toBe(200);
    const { context } = (await res.json()) as {
      context: {
        form: string;
        messageVersion: string | null;
        pack: { id: string; version: string };
        charset: { id: string; characters: string } | null;
        adrLineOverflow: boolean;
        elements: { element: string; max: number; maxOccurs: number }[];
      };
    };
    expect(context).toMatchObject({
      form: "hybrid",
      messageVersion: "pain.001.001.03",
      pack: { id: "cbpr-plus-generic", version: "1.1.0" },
      adrLineOverflow: true,
    });
    expect(context.charset?.id).toBe("cbpr-plus");
    expect(context.elements.map((e) => e.element)).toEqual([
      "StrtNm",
      "BldgNb",
      "PstCd",
      "TwnNm",
      "CtrySubDvsn",
      "Ctry",
      "AdrLine",
    ]);
    expect(context.elements.find((e) => e.element === "StrtNm")).toEqual({
      element: "StrtNm",
      max: 70,
      maxOccurs: 1,
    });
    expect(context.elements.find((e) => e.element === "AdrLine")?.maxOccurs).toBe(2);

    const csv = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 1,
      statuses: ["needs_review"],
    });
    const plain = (await (
      await call(app, `/api/v1/workspaces/${a.id}/records/${csv.records[0]?.id}`, { session: s })
    ).json()) as { context: { messageVersion: string | null; elements: { element: string }[] } };
    expect(plain.context.messageVersion).toBeNull();
    expect(plain.context.elements.map((e) => e.element)).toContain("Flr");
  });

  it("the review queue: risk order, filters, cursor pages; another workspace's batch and record answer 404", async () => {
    const batch = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 30,
      statuses: ["needs_review", "auto_approvable", "already_valid"],
    });
    const s = await reviewer(a);
    const base = `/api/v1/workspaces/${a.id}/batches/${batch.batchId}/records`;
    const seen: { id: string; risk: number | null }[] = [];
    let cursor: string | null = null;
    do {
      const res = await call(app, `${base}?limit=7${cursor ? `&cursor=${cursor}` : ""}`, {
        session: s,
      });
      expect(res.status).toBe(200);
      const page = (await res.json()) as {
        items: { id: string; risk: number | null }[];
        nextCursor: string | null;
      };
      seen.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.map((x) => x.id).sort()).toEqual(batch.records.map((r) => r.id).sort());
    const risks = seen.map((x) => x.risk ?? -1);
    expect(risks).toEqual([...risks].sort((x, y) => y - x));
    const filtered = await call(app, `${base}?status=needs_review&country=DE`, { session: s });
    expect(((await filtered.json()) as { items: unknown[] }).items).toHaveLength(10);
    const none = await call(app, `${base}?country=FR`, { session: s });
    expect(((await none.json()) as { items: unknown[] }).items).toHaveLength(0);
    expect((await call(app, `${base}?cursor=not-a-cursor`, { session: s })).status).toBe(400);
    const foreign = await seedReviewBatch(t.db, { workspaceId: b.id, userId: b.owner.id, n: 1 });
    expect(
      (
        await call(app, `/api/v1/workspaces/${a.id}/batches/${foreign.batchId}/records`, {
          session: s,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(app, `/api/v1/workspaces/${a.id}/records/${foreign.records[0]?.id}`, {
          session: s,
        })
      ).status,
    ).toBe(404);
    expect(
      (await decide(s, a, foreign.records[0]?.id ?? "", { action: "approve", proposalVersion: 0 }))
        .status,
    ).toBe(404);
    expect(await recordRow(foreign.records[0]?.id ?? "")).toEqual({
      status: "auto_approvable",
      version: 0,
    });
  });
});
