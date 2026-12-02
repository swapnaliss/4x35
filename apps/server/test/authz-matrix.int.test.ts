/**
 * The authz matrix test (M1-03 AC 1), against a real Postgres 17 through the HTTP app.
 *   1. Every route (the OpenAPI document plus Hono's own route table) is classified in
 *      `src/authz/matrix.ts`, and every matrix entry is a real route. An unclassified route fails.
 *   2. Each route runs as: anonymous, an owner of another workspace, a reviewer, an owner. A permitted
 *      cell answers 2xx; a forbidden cell answers 401, 403 or 404, never 200.
 *   3. P-cross-workspace-denied at the API: workspace routes called by workspace A's owner with
 *      workspace B's ids in the path, the query and body arrays never touch or return B's rows.
 *   4. The token column (M3-01): each route runs with a bearer token for every non-empty scope set; a
 *      cell is permitted exactly when the route names a scope the token holds (P-TOK-2), and every
 *      served route states its token cell. Cross-workspace ids reach no token request either.
 * Later tickets add their routes to the matrix; this test then covers them.
 */
import { randomUUID } from "node:crypto";
import { TOKEN_SCOPES, type TokenScope } from "@4x35/core";
import { forWorkspace } from "@4x35/db";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import type { App } from "../src/app.js";
import {
  AUTHZ_MATRIX,
  inconsistentEntries,
  type RouteClass,
  routeKey,
} from "../src/authz/matrix.js";
import { issueInvite, issueReset } from "../src/identity/invites.js";
import { issueToken } from "../src/identity/tokens.js";
import { ingestUpload } from "../src/ingest/upload.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import {
  addMember,
  call,
  email,
  PASSWORD,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
  testApp,
} from "./identity-support.js";
import { seedLinkFixture, seedOpenLink } from "./link-support.js";
import { seedPreflightRun } from "./preflight-support.js";
import { seedReviewBatch } from "./review-support.js";
import { csvForm, syntheticCsv, uploadAndProcess } from "./slice-support.js";
import { urlFor } from "./support.js";

type Caller = "anonymous" | "other workspace owner" | "reviewer" | "owner";
const PUT_MAPPING = "PUT /api/v1/workspaces/{id}/batches/{batchId}/mapping";
// Review (M2-17): each request gets a fresh review batch (no parse or structuring run).
const DECISIONS = "POST /api/v1/workspaces/{id}/records/{recordId}/decisions";
const BULK_APPROVE = "POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve";
const REVIEW_ROUTES: readonly string[] = [
  "GET /api/v1/workspaces/{id}/batches/{batchId}/records",
  "GET /api/v1/workspaces/{id}/records/{recordId}",
  DECISIONS,
  BULK_APPROVE,
];
// Linking (M2-20): a fresh fixture per request; resolve needs a fresh open (ambiguous) link.
const LINKS_GET = "GET /api/v1/workspaces/{id}/batches/{batchId}/links";
const LINKS_POST = "POST /api/v1/workspaces/{id}/batches/{batchId}/links";
const LINK_RESOLVE = "POST /api/v1/workspaces/{id}/links/{linkId}/resolve";
// Pre-flight (M2-21): a fresh parsed payment file per request; the run route needs a finished run.
const PREFLIGHT_POST = "POST /api/v1/workspaces/{id}/batches/{batchId}/preflight";
const PREFLIGHT_LIST = "GET /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs";
const PREFLIGHT_RUN = "GET /api/v1/workspaces/{id}/preflight-runs/{runId}";
const CALLERS: readonly Caller[] = ["anonymous", "other workspace owner", "reviewer", "owner"];

/** Every route the app serves: the OpenAPI document and Hono's route table (plain app.get too). */
function servedRoutes(app: App): string[] {
  const doc = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "4x35", version: "test" },
  });
  const keys = new Set<string>();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of Object.keys(item ?? {})) {
      if (["get", "post", "put", "patch", "delete"].includes(method))
        keys.add(routeKey(method, path));
    }
  }
  for (const r of app.routes) if (r.method !== "ALL") keys.add(routeKey(r.method, r.path));
  return [...keys].sort();
}

/** The request body plus B's ids as extra fields (JSON keys, or multipart fields for an upload). */
function withForeignIds(
  body: Record<string, unknown> | FormData | undefined,
  ids: readonly string[],
  b: SeededWorkspace,
): Record<string, unknown> | FormData {
  if (body instanceof FormData) {
    for (const id of ids) body.append("ids", id);
    body.append("workspaceId", b.id);
    body.append("userIds", b.owner.id);
    return body;
  }
  return { ...(body ?? {}), ids, workspaceId: b.id, userIds: [b.owner.id] };
}

/** Runs per route of the path P-cross-workspace-denied property (FC_NUM_RUNS raises it). */
const CROSS_RUNS = Math.max(20, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

/** A body one more request can consume: a FormData is read once, so it is copied. */
function freshBody(body: Record<string, unknown> | FormData): Record<string, unknown> | FormData {
  if (!(body instanceof FormData)) return body;
  const copy = new FormData();
  for (const [k, v] of body.entries()) copy.append(k, v);
  return copy;
}

function permitted(cls: RouteClass, caller: Caller): boolean {
  switch (cls.access) {
    case "public":
      return true;
    case "session":
      return caller !== "anonymous";
    case "reviewer":
      return caller === "reviewer" || caller === "owner";
    case "owner":
      return caller === "owner";
  }
}

describe.skipIf(!hasDatabase)("authz matrix (M1-03, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let a: SeededWorkspace;
  let b: SeededWorkspace;
  let jobs: JobRuntime | undefined;

  beforeAll(async () => {
    t = await createTestDatabase("authz-matrix", { migrate: true });
    app = testApp(t.db, t.pool);
    a = await seedWorkspace(t.db, "a");
    b = await seedWorkspace(t.db, "b");
    // The upload route enqueues in its transaction (M1-07): a send-only pg-boss, no workers.
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  /** A request the route accepts when the caller is allowed: fresh targets in workspace `w`. */
  async function requestFor(key: string, w: SeededWorkspace) {
    const [method = "", template = ""] = key.split(" ");
    let path = template.replace("{id}", w.id);
    let body: Record<string, unknown> | FormData | undefined;
    if (template.includes("{userId}")) {
      const target = await addMember(t.db, w.id, "matrix-target", "reviewer");
      path = path.replace("{userId}", target.id);
    }
    if (key === PUT_MAPPING) {
      // A CSV batch of `w` uploaded for review, waiting for its column map (M2-05).
      const { batch } = await ingestUpload(t.db, {
        workspaceId: w.id,
        userId: w.owner.id,
        bytes: syntheticCsv(),
        form: "hybrid",
        mapping: "review",
      });
      path = path.replace("{batchId}", batch.id);
      body = {
        columns: [
          { column: 0, role: "name" },
          { column: 1, role: "addressLine1" },
          { column: 2, role: "addressLine2" },
          { column: 3, role: "country" },
        ],
        pack: { id: "core-minimal", version: "0.1.0" },
        form: "hybrid",
      };
    } else if (key === LINKS_GET || key === LINKS_POST) {
      const f = await seedLinkFixture(t.db, { workspaceId: w.id, userId: w.owner.id });
      path = path.replace("{batchId}", f.paymentBatchId);
      if (key === LINKS_POST) body = { masterBatchId: f.masterBatchId };
    } else if (key === PREFLIGHT_POST || key === PREFLIGHT_LIST || key === PREFLIGHT_RUN) {
      const f = await seedPreflightRun(t.db, { workspaceId: w.id, userId: w.owner.id });
      path = path.replace("{batchId}", f.paymentBatchId).replace("{runId}", f.runId);
      if (key === PREFLIGHT_POST) body = { packId: "zkb", packVersion: "1.1.0" };
    } else if (key === LINK_RESOLVE) {
      const f = await seedOpenLink(t.db, { workspaceId: w.id, userId: w.owner.id });
      path = path.replace("{linkId}", f.ambiguousLinkId);
      body = { masterRecordId: null };
    } else if (REVIEW_ROUTES.includes(key)) {
      // A review batch of `w` with one record (M2-17): needs_review for a decision (an edit, which a
      // records:edit token may make too), auto_approvable for bulk approve.
      const rb = await seedReviewBatch(t.db, {
        workspaceId: w.id,
        userId: w.owner.id,
        n: 1,
        statuses: [key === BULK_APPROVE ? "auto_approvable" : "needs_review"],
      });
      const recordId = rb.records[0]?.id ?? "";
      path = path.replace("{batchId}", rb.batchId).replace("{recordId}", recordId);
      if (key === DECISIONS) {
        body = {
          action: "edit",
          proposalVersion: 0,
          fields: [{ element: "TwnNm", index: 0, value: "Testville" }],
        };
      }
      if (key === BULK_APPROVE) body = { items: [{ id: recordId, proposalVersion: 0 }] };
    } else if (template.includes("{batchId}")) {
      // A processed batch of `w` with both export artefacts (M1-07).
      const s = await uploadAndProcess(t.db, w.id, w.owner.id);
      path = path.replace("{batchId}", s.batchId).replace("{exportId}", s.exportIds[0] ?? "");
    } else if (template.includes("{exportId}")) {
      // The workspace-level download (M2-22): an artefact of a processed batch of `w`.
      const s = await uploadAndProcess(t.db, w.id, w.owner.id);
      path = path.replace("{exportId}", s.exportIds[0] ?? "");
    }
    if (template.includes("{tokenId}")) {
      // A live token of `w` (M3-01), revoked by the DELETE cell.
      const { row } = await issueToken(t.db, w.id, w.owner.id, {
        scopes: ["records:read"],
        expiresInDays: 1,
      });
      path = path.replace("{tokenId}", row.id);
    }
    switch (key) {
      case "POST /api/v1/workspaces/{id}/tokens":
        body = { scopes: ["batches:read_summary"], expiresInDays: 7 };
        break;
      case "POST /api/v1/auth/login":
        body = { email: w.owner.email, password: PASSWORD };
        break;
      case "POST /api/v1/invites/accept": {
        const inv = await issueInvite(t.db, w.id, email("matrix-invitee"), "reviewer");
        if (inv.kind !== "issued") throw new Error("invite");
        body = { token: inv.token, password: PASSWORD };
        break;
      }
      case "POST /api/v1/password-reset": {
        const m = await addMember(t.db, w.id, "matrix-reset", "reviewer");
        const r = await issueReset(t.db, w.id, m.id);
        if (r.kind !== "issued") throw new Error("reset");
        body = { token: r.token, password: "matrix new password 1" };
        break;
      }
      case "POST /api/v1/workspaces/{id}/invites":
        body = { email: email("matrix-new"), role: "reviewer" };
        break;
      case "POST /api/v1/workspaces":
        body = { name: "Synthetic matrix workspace" };
        break;
      case "POST /api/v1/workspaces/{id}/batches":
        body = csvForm(syntheticCsv());
        break;
      case "PATCH /api/v1/workspaces/{id}/members/{userId}":
        body = { role: "reviewer" };
        break;
      case "PATCH /api/v1/workspaces/{id}/settings":
        body = { llmOptIn: false };
        break;
    }
    return { method, path, body };
  }

  async function sessionOf(caller: Caller): Promise<TestSession | undefined> {
    switch (caller) {
      case "anonymous":
        return undefined;
      case "other workspace owner":
        return sessionFor(t.db, b.owner.id);
      case "reviewer":
        return sessionFor(t.db, a.reviewer.id);
      case "owner":
        return sessionFor(t.db, a.owner.id);
    }
  }

  /** Everything of workspace B a cross-workspace call could change, as one comparable string. */
  async function snapshotB(): Promise<string> {
    const q = async (text: string) => (await t.pool.query(text, [b.id])).rows;
    return JSON.stringify({
      ws: await q("select id, name, settings from workspaces where id = $1"),
      members: await q(
        "select user_id, role from memberships where workspace_id = $1 order by user_id",
      ),
      invites: await q("select id, used_at from invites where workspace_id = $1 order by id"),
      resets: await q(
        "select id, used_at from password_resets where workspace_id = $1 order by id",
      ),
      users: await q(
        "select u.id, u.password_hash from users u join memberships m on m.user_id = u.id where m.workspace_id = $1 order by u.id",
      ),
      // Thin slice (M1-07): B's batches, records, proposals and exports.
      batches: await q("select id, status from batches where workspace_id = $1 order by id"),
      records: await q(
        "select r.id, r.status from records r join batches b on b.id = r.batch_id where b.workspace_id = $1 order by r.id",
      ),
      proposals: await q(
        "select count(*)::int as n from proposals p join records r on r.id = p.record_id join batches b on b.id = r.batch_id where b.workspace_id = $1",
      ),
      exports: await q(
        "select count(*)::int as n from exports e join batches b on b.id = e.batch_id where b.workspace_id = $1",
      ),
      // Linking (M2-20): B's link runs and links (with their resolutions).
      linkRuns: await q(
        "select r.id, r.status from link_runs r join batches b on b.id = r.payment_batch_id where b.workspace_id = $1 order by r.id",
      ),
      links: await q(
        "select l.id, l.resolution, l.master_record_id from payment_file_links l join batches b on b.id = l.payment_batch_id where b.workspace_id = $1 order by l.id",
      ),
      // Pre-flight (M2-21): B's pre-flight jobs and runs.
      preflightJobs: await q(
        "select j.id, j.status from preflight_jobs j join batches b on b.id = j.batch_id where b.workspace_id = $1 order by j.id",
      ),
      preflightRuns: await q(
        "select r.id from preflight_runs r join batches b on b.id = r.batch_id where b.workspace_id = $1 order by r.id",
      ),
      // Review (M2-17): B's decisions.
      decisions: await q(
        "select count(*)::int as n from decisions d join records r on r.id = d.record_id join batches b on b.id = r.batch_id where b.workspace_id = $1",
      ),
      sessions: await q(
        "select count(*)::int as n from sessions s join memberships m on m.user_id = s.user_id where m.workspace_id = $1",
      ),
    });
  }

  it("authz matrix: every served route is classified, and every entry is a served route", () => {
    const served = servedRoutes(app);
    expect(served.filter((k) => AUTHZ_MATRIX[k] === undefined)).toEqual([]);
    expect(Object.keys(AUTHZ_MATRIX).filter((k) => !served.includes(k))).toEqual([]);
    expect(inconsistentEntries()).toEqual([]);
    expect(AUTHZ_MATRIX["GET /healthz"]).toEqual({
      access: "public",
      workspace: false,
      token: null,
    });
    expect(AUTHZ_MATRIX["GET /readyz"]).toEqual({
      access: "public",
      workspace: false,
      token: null,
    });
    // The token column (M3-01): every served route states its cell, a scope from the closed list
    // or null.
    for (const k of served) {
      const cell = AUTHZ_MATRIX[k]?.token;
      expect(cell === null || TOKEN_SCOPES.includes(cell as TokenScope), `${k} token cell`).toBe(
        true,
      );
    }
  });

  it("authz matrix: an unclassified route is detected by the enumeration and refused at request time (fail closed)", async () => {
    const extra = testApp(t.db, t.pool);
    extra.get("/api/v1/unclassified", (c) => c.json({ leaked: true }, 200));
    expect(servedRoutes(extra).filter((k) => AUTHZ_MATRIX[k] === undefined)).toEqual([
      "GET /api/v1/unclassified",
    ]);
    const owner = await sessionFor(t.db, a.owner.id);
    const res = await call(extra, "/api/v1/unclassified", { session: owner });
    expect(res.status).toBe(404);
  });

  for (const [key, cls] of Object.entries(AUTHZ_MATRIX)) {
    it(`authz matrix: ${key} (${cls.access}${cls.workspace ? ", workspace" : ""}) for anonymous, another workspace's owner, reviewer and owner`, async () => {
      const cells: string[] = [];
      for (const caller of CALLERS) {
        const r = await requestFor(key, a);
        const s = await sessionOf(caller);
        const res = await call(app, r.path, {
          method: r.method,
          ...(s ? { session: s } : {}),
          ...(r.body === undefined ? {} : { body: r.body }),
        });
        const allow = permitted(cls, caller);
        cells.push(`${caller}: ${res.status}`);
        if (allow) {
          expect(res.status, `${key} as ${caller} (permitted)`).toBeGreaterThanOrEqual(200);
          expect(res.status, `${key} as ${caller} (permitted)`).toBeLessThan(300);
        } else {
          expect([401, 403, 404], `${key} as ${caller} (forbidden)`).toContain(res.status);
          expect(res.headers.get("content-type")).toBe("application/problem+json");
        }
      }
      console.log(`authz matrix ${key}: ${cells.join(", ")}`);
    });
  }

  /** Every non-empty scope set of the closed list (15). */
  const SCOPE_SETS = TOKEN_SCOPES.reduce<TokenScope[][]>(
    (acc, s) => acc.concat(acc.map((x) => [...x, s])),
    [[]],
  ).filter((x) => x.length > 0);

  /** One token of workspace `w` per scope set, issued once (straight through `issueToken`). */
  const tokenCache = new Map<string, string>();
  async function tokenFor(w: SeededWorkspace, scopes: readonly TokenScope[]): Promise<string> {
    const key = `${w.id}:${scopes.join(",")}`;
    const hit = tokenCache.get(key);
    if (hit !== undefined) return hit;
    const { token } = await issueToken(t.db, w.id, w.owner.id, {
      scopes: [...scopes],
      expiresInDays: 1,
    });
    tokenCache.set(key, token);
    return token;
  }

  it("authz matrix · token column: a route missing from the matrix has no token cell and is caught", () => {
    const extra = testApp(t.db, t.pool);
    extra.get("/api/v1/workspaces/:id/unclassified", (c) => c.json({}, 200));
    const missing = servedRoutes(extra).filter((k) => AUTHZ_MATRIX[k]?.token === undefined);
    expect(missing).toEqual(["GET /api/v1/workspaces/{id}/unclassified"]);
  });

  for (const [key, cls] of Object.entries(AUTHZ_MATRIX)) {
    it(`authz matrix · token column: ${key} (token ${cls.token ?? "none"}) for every scope set`, async () => {
      let permittedCells = 0;
      // One prepared target per route (a processed batch costs a parse and a structuring run); only
      // a multipart body is rebuilt, since a FormData is consumed by one request.
      const prepared = await requestFor(key, a);
      for (const scopes of SCOPE_SETS) {
        // A decision bumps the record's version, so each permitted one needs a fresh target.
        const r =
          prepared.body instanceof FormData || key === DECISIONS
            ? await requestFor(key, a)
            : prepared;
        const token = await tokenFor(a, scopes);
        const res = await call(app, r.path, {
          method: r.method,
          headers: { authorization: `Bearer ${token}` },
          ...(r.body === undefined ? {} : { body: r.body }),
        });
        const allow = cls.token !== null && scopes.includes(cls.token);
        if (allow) {
          permittedCells += 1;
          expect(res.status, `${key} with [${scopes}] (permitted)`).toBeGreaterThanOrEqual(200);
          expect(res.status, `${key} with [${scopes}] (permitted)`).toBeLessThan(300);
        } else {
          expect(res.status, `${key} with [${scopes}] (forbidden)`).toBe(403);
          expect(res.headers.get("content-type")).toBe("application/problem+json");
        }
      }
      console.log(`authz matrix token ${key}: ${permittedCells} of ${SCOPE_SETS.length} permitted`);
    });
  }

  const workspaceRoutes = Object.entries(AUTHZ_MATRIX).filter(([, cls]) => cls.workspace);

  // One test per workspace route, in matrix order, with its B target built once. On B's path
  // fast-check varies A's token (every non-empty scope set; the all-scope one always, as an example)
  // and B's ids added to the query: a rejected request changes nothing, so one target serves every
  // run. A's path with B's ids is one deterministic request with the all-scope token, as before.
  for (const [key] of workspaceRoutes) {
    it(`authz matrix · token column · P-cross-workspace-denied: ${key}: a token of A never touches or returns B's rows (path, query, body arrays; ${CROSS_RUNS} runs)`, async () => {
      const bIds = [b.id, b.owner.id, b.reviewer.id, randomUUID()];
      // B's workspace in the path: 404 (a token only reaches its own workspace) or 403 (no token).
      const rb = await requestFor(key, b);
      const beforePath = await snapshotB();
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom(...SCOPE_SETS),
          fc.subarray(bIds),
          async (scopes, extra) => {
            const token = await tokenFor(a, scopes);
            const q = extra.length === 0 ? "" : `?ids=${extra.join(",")}`;
            const inB = await call(app, `${rb.path}${q}`, {
              method: rb.method,
              headers: { authorization: `Bearer ${token}` },
              ...(rb.body === undefined ? {} : { body: freshBody(rb.body) }),
            });
            expect([403, 404], `${key} with [${scopes}]`).toContain(inB.status);
            expect(await snapshotB(), `${key} with [${scopes}]`).toBe(beforePath);
          },
        ),
        { numRuns: CROSS_RUNS, examples: [[[...TOKEN_SCOPES], []]] },
      );
      // A's path with B's ids in the query and in body arrays.
      const auth = { authorization: `Bearer ${await tokenFor(a, [...TOKEN_SCOPES])}` };
      const query = `?workspaceId=${b.id}&ids=${bIds.join(",")}&userId=${b.owner.id}`;
      const r = await requestFor(key, a);
      const before = await snapshotB();
      const res = await call(app, `${r.path}${query}`, {
        method: r.method,
        headers: auth,
        ...(r.method === "GET" ? {} : { body: withForeignIds(r.body, bIds, b) }),
      });
      const text = await res.text();
      expect([200, 201, 204, 400, 403, 404], key).toContain(res.status);
      for (const id of bIds) expect(text.includes(id), `${key} response holds ${id}`).toBe(false);
      expect(await snapshotB(), key).toBe(before);
    });
  }

  it("authz matrix · P-cross-workspace-denied: the workspace route list is not empty", () => {
    expect(workspaceRoutes.length).toBeGreaterThan(0);
  });

  // Every workspace route, in matrix order, gets its own test. The setup (a valid target in B, an
  // owner and a reviewer session of A) is built once per route: a rejected request changes nothing,
  // so one target serves every run. fast-check varies only the caller and B's ids added to the query.
  // Before, one test rebuilt all of it for every route in sequence and outgrew its 30 s budget as the
  // M2 routes joined the matrix.
  for (const [key] of workspaceRoutes) {
    it(`authz matrix · P-cross-workspace-denied: ${key} with workspace B's id in the path answers 404 and changes nothing in B (${CROSS_RUNS} runs)`, async () => {
      const before = JSON.parse(await snapshotB());
      const r = await requestFor(key, b); // a valid request, but in workspace B
      const mid = await snapshotB(); // B once requestFor seeded its target (a member, a batch)
      // requestFor may only add its target to B.
      expect(JSON.parse(mid).invites, key).toEqual(before.invites);
      expect(JSON.parse(mid).resets, key).toEqual(before.resets);
      expect(JSON.parse(mid).ws, key).toEqual(before.ws);
      const sessions = {
        owner: await sessionFor(t.db, a.owner.id),
        reviewer: await sessionFor(t.db, a.reviewer.id),
      };
      const bIds = [b.id, b.owner.id, b.reviewer.id, randomUUID()];
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom("owner" as const, "reviewer" as const),
          fc.subarray(bIds),
          async (caller, extra) => {
            const query = extra.length === 0 ? "" : `?ids=${extra.join(",")}`;
            const res = await call(app, `${r.path}${query}`, {
              method: r.method,
              session: sessions[caller],
              ...(r.body === undefined ? {} : { body: freshBody(r.body) }),
            });
            expect(res.status, `${key} as A's ${caller}`).toBe(404);
            expect(await res.text(), key).not.toMatch(/sha256|recordCount|byCountry/);
            expect(await snapshotB(), `${key} as A's ${caller}`).toBe(mid);
          },
        ),
        { numRuns: CROSS_RUNS },
      );
    });
  }

  it("authz matrix · P-cross-workspace-denied: B's member id under A's workspace path answers 404", async () => {
    const owner = await sessionFor(t.db, a.owner.id);
    for (const [key] of workspaceRoutes.filter(([k]) => k.includes("{userId}"))) {
      const before = await snapshotB();
      const [method = "", template = ""] = key.split(" ");
      const path = template.replace("{id}", a.id).replace("{userId}", b.owner.id);
      const res = await call(app, path, {
        method,
        session: owner,
        ...(method === "PATCH" ? { body: { role: "reviewer" } } : {}),
      });
      expect(res.status, key).toBe(404);
      expect(await snapshotB(), key).toBe(before);
    }
  });

  // One test per workspace route, in matrix order (one deterministic request each, as before).
  for (const [key] of workspaceRoutes) {
    it(`authz matrix · P-cross-workspace-denied: ${key}: B's ids in the query and in body arrays are ignored, never acted on or returned`, async () => {
      const bIds = [b.id, b.owner.id, b.reviewer.id, randomUUID()];
      const query = `?workspaceId=${b.id}&ids=${bIds.join(",")}&userId=${b.owner.id}`;
      const r = await requestFor(key, a);
      const before = await snapshotB();
      const owner = await sessionFor(t.db, a.owner.id);
      const res = await call(app, `${r.path}${query}`, {
        method: r.method,
        session: owner,
        ...(r.method === "GET" ? {} : { body: withForeignIds(r.body, bIds, b) }),
      });
      const text = await res.text();
      expect([200, 201, 204, 400, 401, 403, 404], key).toContain(res.status);
      for (const id of bIds) expect(text.includes(id), `${key} response holds ${id}`).toBe(false);
      expect(await snapshotB(), key).toBe(before);
    });
  }

  it("authz matrix · P-cross-workspace-denied: B's owner is still owner after every cross-workspace call above", async () => {
    // Nothing above demoted or reset them (vitest runs a file's tests in order).
    expect(
      (await forWorkspace({ workspaceId: b.id }, t.db).memberships.get(b.owner.id))?.role,
    ).toBe("owner");
  });
});
