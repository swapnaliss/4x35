/**
 * P-rate-limit-bound (M1-08 AC 4, `.kiro/specs/security-baseline/design.md`), against the real
 * Postgres function (`rate_limit_buckets`, one atomic upsert per request):
 *   for random request sequences (keys, window offsets, concurrent bursts), no (key, window) admits
 *   more than its limit, and each (key, window) admits exactly min(requests, limit);
 *   the planted bug (admit `count <= limit + 1`) is caught.
 * Through the HTTP app: the sixth sign-in attempt in a minute answers 429 with `Retry-After`; the
 * per-IP hour limit; the upload limit; and a database error fails closed (503, the route never runs).
 */
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import type { App } from "../src/app.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import {
  type AdmitRule,
  admit,
  consume,
  LIMITS,
  type Limit,
  retryAfterSeconds,
  windowStart,
} from "../src/security/rate-limit.js";
import {
  call,
  controlledClock,
  PASSWORD,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  testApp,
} from "./identity-support.js";
import { csvForm, syntheticCsv } from "./slice-support.js";
import { urlFor } from "./support.js";

const RUNS = Number(process.env.FC_NUM_RUNS_DB ?? 100);

describe.skipIf(!hasDatabase)("rate limits (M1-08, real Postgres)", () => {
  let t: TestDb;
  let jobs: JobRuntime;
  let app: App;
  let w: SeededWorkspace;
  /**
   * The limiter's clock. Each HTTP limit test pins its own instant 30 s into a window (a different
   * hour each, so no two tests share a bucket), so the requests' wall-clock duration never moves a
   * window boundary into the assertion (BL-01).
   */
  const clock = controlledClock();
  const pinAt = (hour: number) => {
    const at = Date.UTC(2030, 0, 1, hour, 0, 30);
    clock.set(at);
    return at;
  };

  beforeAll(async () => {
    t = await createTestDatabase("rate-limit", { migrate: true });
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    app = testApp(t.db, t.pool, clock.now);
    w = await seedWorkspace(t.db, "rate");
  });
  afterEach(() => clock.real());
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  /** One request of a sequence: which key, which window (offset from a base), in which burst. */
  const request = fc.record({
    key: fc.integer({ min: 0, max: 3 }),
    window: fc.integer({ min: 0, max: 2 }),
  });
  const sequence = fc.record({
    max: fc.integer({ min: 1, max: 6 }),
    bursts: fc.array(fc.array(request, { minLength: 1, maxLength: 12 }), {
      minLength: 1,
      maxLength: 4,
    }),
  });

  function bound(rule: AdmitRule) {
    return fc.asyncProperty(sequence, async ({ max, bursts }) => {
      const run = randomUUID();
      const limit: Limit = { name: `prop-${run}`, max, windowMs: 60_000 };
      const base = Date.UTC(2026, 10, 29, 12, 0, 0);
      const admitted = new Map<string, number>();
      const asked = new Map<string, number>();
      for (const burst of bursts) {
        // A burst runs concurrently: the bound must hold under races, not only in sequence.
        const decisions = await Promise.all(
          burst.map(async (r) => {
            const now = base + r.window * limit.windowMs + 1_000;
            const d = await consume(t.db, limit, `k${r.key}`, now, rule);
            return { id: `k${r.key}@${r.window}`, d };
          }),
        );
        for (const { id, d } of decisions) {
          asked.set(id, (asked.get(id) ?? 0) + 1);
          if (d.admitted) admitted.set(id, (admitted.get(id) ?? 0) + 1);
          else expect(d.retryAfterSeconds).toBeGreaterThan(0);
        }
      }
      for (const [id, n] of asked) {
        expect(admitted.get(id) ?? 0).toBeLessThanOrEqual(max);
        expect(admitted.get(id) ?? 0).toBe(Math.min(n, max));
      }
    });
  }

  it(`P-rate-limit-bound: for random request sequences, no (key, window) admits more than its limit (${RUNS} runs, concurrent bursts)`, async () => {
    await fc.assert(bound(admit), { numRuns: RUNS });
  });

  it("P-rate-limit-bound: the planted bug (admit count <= limit + 1) is caught", async () => {
    const planted: AdmitRule = (count, max) => count <= max + 1;
    const result = await fc.check(bound(planted), { numRuns: RUNS, seed: 8081 });
    expect(result.failed, "the planted bug was not caught").toBe(true);
    console.log(
      `P-rate-limit-bound: planted bug caught after ${result.numRuns} runs; seed=${result.seed}; counterexample=${JSON.stringify(result.counterexample)}`,
    );
  });

  it("windows are fixed and Retry-After counts to the window end", () => {
    const now = Date.UTC(2026, 10, 29, 12, 0, 42, 500);
    expect(windowStart(now, 60_000).toISOString()).toBe("2026-11-29T12:00:00.000Z");
    expect(retryAfterSeconds(now, 60_000)).toBe(18);
  });

  const login = (ip: string, email: string, password = "synthetic wrong password") =>
    call(app, "/api/v1/auth/login", {
      method: "POST",
      body: { email, password },
      headers: { "x-forwarded-for": `198.51.100.250, ${ip}` },
    });

  it("AC 4: the sixth sign-in attempt in a minute answers 429 with Retry-After", async () => {
    const ip = "203.0.113.10";
    pinAt(1);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await login(ip, w.reviewer.email)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401]);
    const sixth = await login(ip, w.reviewer.email, PASSWORD);
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("content-type")).toContain("application/problem+json");
    const retry = Number(sixth.headers.get("retry-after"));
    // Retry-After counts to the window's end: 30 s from the pinned instant.
    expect(retry).toBe(30);
    // Another email from the same IP, and the same email from another IP, still get through.
    expect((await login(ip, w.owner.email, PASSWORD)).status).toBe(200);
    expect((await login("203.0.113.11", w.reviewer.email, PASSWORD)).status).toBe(200);
    // Once the clock passes into the next minute's window, the pair is admitted again.
    clock.advance(30_000);
    expect((await login(ip, w.reviewer.email, PASSWORD)).status).toBe(200);
    // Keys never hold the email in clear text.
    const keys = (await t.pool.query("select key from rate_limit_buckets")).rows.map((r) => r.key);
    expect(keys.join("\n")).not.toContain(w.reviewer.email);
    console.log(
      `AC 4: attempts 1-5 → ${statuses.join(",")}; attempt 6 → 429, Retry-After ${retry}`,
    );
  });

  it("the per-IP limit: the 21st attempt from one IP in an hour answers 429, whatever the email", async () => {
    const ip = "203.0.113.20";
    pinAt(2);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      statuses.push((await login(ip, `nobody-${i}@example.test`)).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses[20]).toBe(429);
    // The hour window ends 59 min 30 s after the pinned instant.
    clock.advance(59 * 60_000 + 29_000);
    expect((await login(ip, "nobody-late@example.test")).status).toBe(429);
    clock.advance(1_000);
    expect((await login(ip, "nobody-next@example.test")).status).toBe(401);
  });

  it("the upload limit: the 11th upload in a minute by one user answers 429", async () => {
    const s = await sessionFor(t.db, w.reviewer.id);
    const up = () =>
      call(app, `/api/v1/workspaces/${w.id}/batches`, {
        method: "POST",
        session: s,
        body: csvForm(syntheticCsv()),
      });
    // A request with no file: admitted, it reaches the route (400) without a parse worker.
    const noFile = () =>
      call(app, `/api/v1/workspaces/${w.id}/batches`, {
        method: "POST",
        session: s,
        body: new FormData(),
      });
    pinAt(3);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await up()).status);
    expect(statuses.slice(0, 10), JSON.stringify(statuses)).toEqual(Array(10).fill(201));
    expect(statuses[10]).toBe(429);
    // Refused to the window's last second; the next minute's window admits the user again.
    clock.advance(29_000);
    expect((await noFile()).status).toBe(429);
    clock.advance(1_000);
    expect((await noFile()).status).toBe(400);
  });

  it("the API limit: the 301st authenticated request in a minute by one user answers 429", async () => {
    const s = await sessionFor(t.db, w.owner.id);
    // Fill the user's current window to the limit directly, then one more request through the app.
    const sub = `user:${w.owner.id}`;
    const at = pinAt(4);
    for (let i = 0; i < LIMITS.api.max - 1; i++) await consume(t.db, LIMITS.api, sub, at);
    expect((await call(app, "/api/v1/me", { session: s })).status).toBe(200);
    const over = await call(app, "/api/v1/me", { session: s });
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBe(
      String(retryAfterSeconds(at, LIMITS.api.windowMs)),
    );
  });

  it("fails closed: when the count cannot be read, sign-in answers 503 and never runs (no session, no audit row)", async () => {
    const before = await t.pool.query("select count(*)::int as n from audit_events");
    const sessions = await t.pool.query("select count(*)::int as n from sessions");
    // A real database error: the limits table is briefly gone.
    await t.pool.query("alter table rate_limit_buckets rename to rate_limit_buckets_away");
    try {
      const res = await login("203.0.113.30", w.owner.email, PASSWORD);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("5");
      expect(res.headers.getSetCookie()).toEqual([]);
    } finally {
      await t.pool.query("alter table rate_limit_buckets_away rename to rate_limit_buckets");
    }
    expect((await t.pool.query("select count(*)::int as n from audit_events")).rows).toEqual(
      before.rows,
    );
    expect((await t.pool.query("select count(*)::int as n from sessions")).rows).toEqual(
      sessions.rows,
    );
  });
});
