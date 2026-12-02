/**
 * API tokens against a real Postgres 17 through the HTTP app (M3-01, `.kiro/specs/api-tokens/`).
 *   AC 1  the plaintext comes back once; the row holds hash + prefix; no log line, audit row or
 *         idempotency row holds it (P-TOK-1 end to end)
 *   AC 2  P-TOK-2 as a fast-check property over real bearer requests: every matrix route × scope sets
 *   AC 3  revoked and expired tokens answer 401 problem+json on the very next request
 *   AC 6  token.created / token.used (first per UTC day) / token.revoked audit events with actor_kind
 *   AC 7  a token in the query string or the body answers 400 and is never logged
 * plus bearer + cookie (400), another workspace (404), per-token rate-limit buckets and a token upload
 * audited with actor_kind `token`.
 */
import { TOKEN_SCOPES, type TokenScope } from "@4x35/core";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import { type App, createApp } from "../src/app.js";
import { AUTHZ_MATRIX } from "../src/authz/matrix.js";
import { hashToken } from "../src/identity/tokens.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import { createLogger } from "../src/obs/logger.js";
import {
  AUTH,
  call,
  controlledClock,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  type TestSession,
} from "./identity-support.js";
import { seedLinkFixture } from "./link-support.js";
import { seedPreflightRun } from "./preflight-support.js";
import { seedReviewBatch } from "./review-support.js";
import { csvForm, syntheticCsv, uploadAndProcess } from "./slice-support.js";
import { urlFor } from "./support.js";

const NUM_RUNS = Math.max(200, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

interface Issued {
  id: string;
  token: string;
  prefix: string;
  scopes: TokenScope[];
  status: string;
  expiresAt: string;
}

describe.skipIf(!hasDatabase)("API tokens (M3-01, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let a: SeededWorkspace;
  let b: SeededWorkspace;
  let owner: TestSession;
  let jobs: JobRuntime | undefined;
  /** Every log line the app wrote during this file. */
  const logs: string[] = [];
  /** Every plaintext token this file was given. */
  const plaintexts: string[] = [];
  /** The rate limiter's clock: real, except where a test pins it. */
  const clock = controlledClock();

  beforeAll(async () => {
    t = await createTestDatabase("tokens", { migrate: true });
    app = createApp(
      { version: "0.1.0", commit: "test" },
      {
        db: t.db,
        auth: AUTH,
        logger: createLogger({ level: "debug", destination: { write: (s) => logs.push(s) } }),
        rateLimitClock: clock.now,
      },
    );
    a = await seedWorkspace(t.db, "tok-a");
    b = await seedWorkspace(t.db, "tok-b");
    owner = await sessionFor(t.db, a.owner.id);
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  async function issue(
    scopes: readonly TokenScope[],
    w: SeededWorkspace = a,
    s: TestSession = owner,
    expiresInDays?: number,
  ): Promise<Issued> {
    const res = await call(app, `/api/v1/workspaces/${w.id}/tokens`, {
      method: "POST",
      session: s,
      body: { scopes, ...(expiresInDays === undefined ? {} : { expiresInDays }) },
    });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as Issued;
    plaintexts.push(body.token);
    return body;
  }

  const bearer = (token: string, path: string, init: { method?: string; body?: unknown } = {}) =>
    call(app, path, { ...init, headers: { authorization: `Bearer ${token}` } });

  const auditOf = async (subject: string) =>
    (
      await t.pool.query(
        "select action, actor_id, actor_kind from audit_events where subject = $1 order by at, action",
        [subject],
      )
    ).rows as { action: string; actor_id: string; actor_kind: string }[];

  it("AC 1 · P-TOK-1: the token is returned once; the row holds only its SHA-256 and 8-character prefix", async () => {
    const issued = await issue(["batches:read_summary"]);
    expect(issued.token).toMatch(/^4x35_[A-Za-z0-9]{43}$/);
    expect(issued.prefix).toBe(issued.token.slice(0, 8));
    expect(issued.prefix).toHaveLength(8);
    expect(issued.status).toBe("active");
    const days = (Date.parse(issued.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9); // default 30
    expect(days).toBeLessThanOrEqual(30);

    const row = (
      await t.pool.query(
        "select row_to_json(api_tokens)::text as j from api_tokens where id = $1",
        [issued.id],
      )
    ).rows[0] as { j: string };
    expect(row.j).toContain(hashToken(issued.token));
    expect(row.j).not.toContain(issued.token);
    expect(row.j).not.toContain(issued.token.slice(5));

    // The list never shows the token or its hash.
    const list = await call(app, `/api/v1/workspaces/${a.id}/tokens`, { session: owner });
    const listed = await list.text();
    expect(list.status).toBe(200);
    expect(listed).toContain(issued.prefix);
    expect(listed).not.toContain(issued.token);
    expect(listed).not.toContain(hashToken(issued.token));
  });

  it("AC 1: an issue request outside the rules is refused (no scope, unknown scope, 0 or 91 days)", async () => {
    for (const body of [
      { scopes: [] },
      { scopes: ["records:approve"] },
      { scopes: ["records:read", "records:read"] },
      { scopes: ["records:read"], expiresInDays: 0 },
      { scopes: ["records:read"], expiresInDays: 91 },
    ]) {
      const res = await call(app, `/api/v1/workspaces/${a.id}/tokens`, {
        method: "POST",
        session: owner,
        body,
      });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const ninety = await issue(["records:read"], a, owner, 90);
    expect((Date.parse(ninety.expiresAt) - Date.now()) / 86_400_000).toBeGreaterThan(89.9);
  });

  it("only an owner's session manages tokens: a reviewer gets 403, a token gets 403, another workspace's owner 404", async () => {
    const reviewer = await sessionFor(t.db, a.reviewer.id);
    const res = await call(app, `/api/v1/workspaces/${a.id}/tokens`, {
      method: "POST",
      session: reviewer,
      body: { scopes: ["records:read"] },
    });
    expect(res.status).toBe(403);
    const all = await issue([...TOKEN_SCOPES]);
    expect((await bearer(all.token, `/api/v1/workspaces/${a.id}/tokens`)).status).toBe(403);
    const otherOwner = await sessionFor(t.db, b.owner.id);
    const cross = await call(app, `/api/v1/workspaces/${a.id}/tokens/${all.id}`, {
      method: "DELETE",
      session: otherOwner,
    });
    expect(cross.status).toBe(404);
    expect((await bearer(all.token, `/api/v1/workspaces/${a.id}/batches`)).status).toBe(200);
  });

  it("AC 2 · P-TOK-2 over real requests: a bearer is admitted exactly when the route's scope is held", async () => {
    // One token per scope subset (16), and one processed batch of A for the {batchId} routes.
    const subsets = TOKEN_SCOPES.reduce<TokenScope[][]>(
      (acc, s) => acc.concat(acc.map((x) => [...x, s])),
      [[]],
    ).filter((s) => s.length > 0);
    const tokens = new Map<string, string>();
    for (const s of subsets) tokens.set(s.join(","), (await issue(s)).token);
    const slice = await uploadAndProcess(t.db, a.id, a.owner.id);
    // A review record of A (M2-17) for the {recordId} routes. A token edit keeps it needs_review and
    // bumps its version, so each decision is sent at the version read just before it.
    const review = await seedReviewBatch(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      n: 1,
      statuses: ["needs_review"],
    });
    const recordId = review.records[0]?.id ?? "";
    const versionOf = async () =>
      (
        (await t.pool.query("select version from records where id = $1", [recordId])).rows[0] as {
          version: number;
        }
      ).version;
    const routes = Object.entries(AUTHZ_MATRIX);
    // M2-20: starting a link run needs a payment file and a master list of `a`.
    const lf = await seedLinkFixture(t.db, { workspaceId: a.id, userId: a.owner.id });
    const linkStart = (method: string, template: string) =>
      method === "POST" && template.endsWith("/links");
    // M2-21: a parsed payment file of `a` with one finished pre-flight run.
    const pf = await seedPreflightRun(t.db, { workspaceId: a.id, userId: a.owner.id });
    const preflightStart = (method: string, template: string) =>
      method === "POST" && template.endsWith("/preflight");
    const pathOf = (template: string, method = "GET") =>
      (linkStart(method, template)
        ? template.replace("{batchId}", lf.paymentBatchId)
        : preflightStart(method, template)
          ? template.replace("{batchId}", pf.paymentBatchId)
          : template
      )
        .replace("{runId}", pf.runId)
        .replace("{id}", a.id)
        .replace("{batchId}", slice.batchId)
        .replace("{exportId}", slice.exportIds[0] ?? "")
        .replace("{recordId}", recordId)
        .replace("{userId}", a.reviewer.id)
        .replace("{tokenId}", "00000000-0000-4000-8000-000000000000");
    const seen: string[] = [];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...routes),
        fc.constantFrom(...subsets),
        async ([key, cls], scopes) => {
          const [method = "", template = ""] = key.split(" ");
          const token = tokens.get(scopes.join(",")) ?? "";
          const body = linkStart(method, template)
            ? { masterBatchId: lf.masterBatchId }
            : preflightStart(method, template)
              ? { packId: "zkb", packVersion: "1.1.0" }
              : method === "POST" && template.endsWith("/batches")
                ? csvForm(syntheticCsv())
                : template.endsWith("/decisions")
                  ? {
                      action: "edit",
                      proposalVersion: await versionOf(),
                      fields: [{ element: "TwnNm", index: 0, value: "Testville" }],
                    }
                  : method === "GET" || method === "DELETE"
                    ? undefined
                    : {};
          const res = await call(app, pathOf(template, method), {
            method,
            headers: { authorization: `Bearer ${token}` },
            ...(body === undefined ? {} : { body }),
          });
          const allowed = cls.token !== null && scopes.includes(cls.token);
          seen.push(`${key} [${scopes.join(",")}] ${res.status}`);
          if (allowed) return res.status >= 200 && res.status < 300;
          return (
            res.status === 403 && res.headers.get("content-type") === "application/problem+json"
          );
        },
      ),
      { numRuns: NUM_RUNS, seed: 20261201 },
    );
    console.log(`P-TOK-2 over HTTP: ${seen.length} requests, e.g. ${seen.slice(0, 3).join("; ")}`);
  });

  it("a token reaches only its own workspace (404), and a bearer with a session cookie is refused (400)", async () => {
    const tok = await issue(["batches:read_summary"]);
    const other = await bearer(tok.token, `/api/v1/workspaces/${b.id}/batches`);
    expect(other.status).toBe(404);
    expect(other.headers.get("content-type")).toBe("application/problem+json");
    const both = await call(app, `/api/v1/workspaces/${a.id}/batches`, {
      session: owner,
      headers: { authorization: `Bearer ${tok.token}` },
    });
    expect(both.status).toBe(400);
  });

  it("AC 3: a revoked token gets 401 problem+json on the next request; an expired one too", async () => {
    const tok = await issue(["batches:read_summary"]);
    const path = `/api/v1/workspaces/${a.id}/batches`;
    expect((await bearer(tok.token, path)).status).toBe(200);
    const del = await call(app, `/api/v1/workspaces/${a.id}/tokens/${tok.id}`, {
      method: "DELETE",
      session: owner,
    });
    expect(del.status).toBe(204);
    const after = await bearer(tok.token, path);
    expect(after.status).toBe(401);
    expect(after.headers.get("content-type")).toBe("application/problem+json");
    expect(after.headers.get("www-authenticate")).toBe('Bearer realm="4x35"');
    // Revoking again changes nothing and still answers 204.
    const again = await call(app, `/api/v1/workspaces/${a.id}/tokens/${tok.id}`, {
      method: "DELETE",
      session: owner,
    });
    expect(again.status).toBe(204);

    const exp = await issue(["batches:read_summary"]);
    expect((await bearer(exp.token, path)).status).toBe(200);
    await t.pool.query(
      "update api_tokens set expires_at = now() - interval '1 second' where id = $1",
      [exp.id],
    );
    const expired = await bearer(exp.token, path);
    expect(expired.status).toBe(401);
    expect(expired.headers.get("content-type")).toBe("application/problem+json");

    // Unknown and malformed tokens: the same 401.
    for (const raw of [`4x35_${"A".repeat(43)}`, "4x35_short", "not-a-token"]) {
      expect((await bearer(raw, path)).status, raw).toBe(401);
    }
    const listed = (await (
      await call(app, `/api/v1/workspaces/${a.id}/tokens`, { session: owner })
    ).json()) as { tokens: Issued[] };
    expect(listed.tokens.find((x) => x.id === tok.id)?.status).toBe("revoked");
    expect(listed.tokens.find((x) => x.id === exp.id)?.status).toBe("expired");
  });

  it("AC 6: token.created and token.revoked (session), token.used once per UTC day (token)", async () => {
    const tok = await issue(["batches:read_summary", "batches:upload"]);
    const subject = `token:${tok.id}`;
    const path = `/api/v1/workspaces/${a.id}/batches`;
    await Promise.all([bearer(tok.token, path), bearer(tok.token, path), bearer(tok.token, path)]);
    await bearer(tok.token, path);
    let events = await auditOf(subject);
    expect(events.filter((e) => e.action === "token.used")).toEqual([
      { action: "token.used", actor_id: tok.id, actor_kind: "token" },
    ]);
    // The next UTC day: one more.
    await t.pool.query(
      "update api_tokens set last_used_at = now() - interval '1 day' where id = $1",
      [tok.id],
    );
    await bearer(tok.token, path);
    await bearer(tok.token, path);
    events = await auditOf(subject);
    expect(events.filter((e) => e.action === "token.used")).toHaveLength(2);

    // An upload through the token is audited with the token as actor.
    const up = await call(app, path, {
      method: "POST",
      headers: { authorization: `Bearer ${tok.token}` },
      body: csvForm(syntheticCsv()),
    });
    expect(up.status).toBe(201);
    const batchId = ((await up.json()) as { batch: { id: string } }).batch.id;
    expect(await auditOf(`batch:${batchId}`)).toEqual([
      { action: "batch.uploaded", actor_id: tok.id, actor_kind: "token" },
    ]);
    const createdBy = (
      await t.pool.query("select created_by from batches where id = $1", [batchId])
    ).rows[0] as { created_by: string };
    expect(createdBy.created_by).toBe(a.owner.id);

    await call(app, `/api/v1/workspaces/${a.id}/tokens/${tok.id}`, {
      method: "DELETE",
      session: owner,
    });
    events = await auditOf(subject);
    expect(events.find((e) => e.action === "token.created")).toEqual({
      action: "token.created",
      actor_id: a.owner.id,
      actor_kind: "session",
    });
    expect(events.find((e) => e.action === "token.revoked")).toEqual({
      action: "token.revoked",
      actor_id: a.owner.id,
      actor_kind: "session",
    });
  });

  it("rate limits count per token (ADR 0005): the bucket key names the token, never the user", async () => {
    const tok = await issue(["batches:read_summary"]);
    await bearer(tok.token, `/api/v1/workspaces/${a.id}/batches`);
    const keys = (
      await t.pool.query("select key from rate_limit_buckets where key like $1", [`%${tok.id}%`])
    ).rows as { key: string }[];
    expect(keys.map((k) => k.key)).toEqual([`api:token:${tok.id}`]);
  });

  it("the per-token upload limit (10/min) answers 429 problem+json with Retry-After; another token is unaffected", async () => {
    const tok = await issue(["batches:upload"]);
    const other = await issue(["batches:upload"]);
    const path = `/api/v1/workspaces/${a.id}/batches`;
    const up = (token: string) =>
      call(app, path, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: csvForm(syntheticCsv(1)),
      });
    // A request with no file: the limiter counts and decides before the body is read, so an
    // admitted one reaches the route (400, no file) without the cost of a parse worker.
    const noFile = (token: string) =>
      call(app, path, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: new FormData(),
      });
    // The limiter's clock is pinned 30 s into one window, so however long the uploads take (a
    // loaded machine), all 11 fall in that window (BL-01).
    clock.set(Date.UTC(2030, 0, 1, 12, 0, 30));
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 10; i++) statuses.push((await up(tok.token)).status);
      expect(statuses).toEqual(Array(10).fill(201));
      const eleventh = await up(tok.token);
      expect(eleventh.status).toBe(429);
      expect(eleventh.headers.get("content-type")).toBe("application/problem+json");
      // Retry-After counts to the window's end: 30 s from the pinned instant.
      expect(eleventh.headers.get("retry-after")).toBe("30");
      expect((await up(other.token)).status).toBe(201);
      // Still refused within the window; admitted once the clock passes into the next one.
      clock.advance(29_000);
      expect((await noFile(tok.token)).status).toBe(429);
      clock.advance(1_000);
      expect((await noFile(tok.token)).status).toBe(400);
    } finally {
      clock.real();
    }
  });

  it("AC 7: a token in the query string or the body answers 400, and the value is never logged", async () => {
    const tok = await issue(["batches:read_summary"]);
    const from = logs.length;
    const q = await call(app, `/api/v1/workspaces/${a.id}/batches?access_token=${tok.token}`);
    expect(q.status).toBe(400);
    const encoded = await call(
      app,
      `/api/v1/workspaces/${a.id}/batches?t=${encodeURIComponent(` ${tok.token}`)}`,
    );
    expect(encoded.status).toBe(400);
    const json = await call(app, "/api/v1/workspaces", {
      method: "POST",
      session: owner,
      body: { name: "Synthetic", token: tok.token },
    });
    expect(json.status).toBe(400);
    const form = await app.request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `email=x%40example.test&password=${tok.token}`,
    });
    expect(form.status).toBe(400);
    for (const res of [q, encoded, json, form]) {
      const text = await res.text();
      expect(text).not.toContain(tok.token);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
    }
    const lines = logs.slice(from);
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const l of lines) expect(l).not.toContain(tok.token.slice(5, 37));
  });

  it("AC 1 · P-TOK-1 end to end: no log line, audit row or idempotency row holds any plaintext token", async () => {
    expect(plaintexts.length).toBeGreaterThan(10);
    const dump = (
      await t.pool.query(`select coalesce(string_agg(t, '|'), '') as d from (
          select row_to_json(x)::text as t from api_tokens x
          union all select row_to_json(x)::text from audit_events x
          union all select row_to_json(x)::text from idempotency_keys x
          union all select key from rate_limit_buckets) s`)
    ).rows[0] as { d: string };
    const all = logs.join("\n");
    for (const p of plaintexts) {
      const secret = p.slice(5);
      expect(all.includes(secret), "a log line holds a token").toBe(false);
      expect(dump.d.includes(secret), "a table holds a token").toBe(false);
    }
  });
});
