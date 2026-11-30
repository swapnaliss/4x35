/**
 * Security headers (M1-08 AC 7) on `/` (the web app), an API route, a problem answer and a download,
 * through the real app on a real Postgres. HSTS in production only.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, hasDatabase, type TestDb } from "../../../packages/db/test/harness.js";
import { type App, createApp } from "../src/app.js";
import { type JobRuntime, startBoss } from "../src/jobs/boss.js";
import { selectOne } from "../src/obs/health.js";
import { CONTENT_SECURITY_POLICY, HSTS } from "../src/security/headers.js";
import { AUTH, call, type SeededWorkspace, seedWorkspace, sessionFor } from "./identity-support.js";
import { uploadAndProcess } from "./slice-support.js";
import { urlFor } from "./support.js";

describe.skipIf(!hasDatabase)("security headers (M1-08)", () => {
  let t: TestDb;
  let jobs: JobRuntime;
  let dev: App;
  let prod: App;
  let w: SeededWorkspace;

  beforeAll(async () => {
    t = await createTestDatabase("headers", { migrate: true });
    jobs = await startBoss({
      connectionString: urlFor(t.name),
      mode: "all",
      db: t.db,
      pollingIntervalSeconds: 0.5,
    });
    const dist = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "m1-08-web-"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>4x35</title>");
    const deps = {
      db: t.db,
      auth: AUTH,
      readiness: { database: selectOne(t.pool) },
      webDist: dist,
    };
    dev = createApp({ version: "0.1.0", commit: "test" }, deps);
    prod = createApp({ version: "0.1.0", commit: "test" }, { ...deps, production: true });
    w = await seedWorkspace(t.db, "headers");
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  function expectHeaders(res: Response, hsts: boolean) {
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toBe(CONTENT_SECURITY_POLICY);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    expect(res.headers.get("strict-transport-security")).toBe(hsts ? HSTS : null);
  }

  it("AC 7: on /, an API route, a problem answer and a download; HSTS in production only", async () => {
    const s = await sessionFor(t.db, w.owner.id);
    const { batchId, exportIds } = await uploadAndProcess(t.db, w.id, w.owner.id);
    const download = `/api/v1/workspaces/${w.id}/batches/${batchId}/exports/${exportIds[0]}`;
    for (const [app, hsts] of [
      [dev, false],
      [prod, true],
    ] as const) {
      const page = await app.request("/");
      expect(page.status).toBe(200);
      expectHeaders(page, hsts);
      const api = await call(app, "/api/v1/me", { session: s });
      expect(api.status).toBe(200);
      expectHeaders(api, hsts);
      const refused = await call(app, "/api/v1/me");
      expect(refused.status).toBe(401);
      expectHeaders(refused, hsts);
      const file = await call(app, download, { session: s });
      expect(file.status).toBe(200);
      expectHeaders(file, hsts);
      expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="/);
      expectHeaders(await app.request("/healthz"), hsts);
    }
  });
});
