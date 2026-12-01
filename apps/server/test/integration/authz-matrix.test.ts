/**
 * The column-mapping cells of the authZ matrix, named one by one (M2-05 AC 4), on a real Postgres 17.
 * The full matrix (`test/authz-matrix.int.test.ts`) runs every route, these two included, for every
 * caller and token scope; this file states the cells the ticket names:
 *   another workspace's owner → 404, no session → 401, the PUT without its CSRF token → 403,
 *   and a reviewer or owner of the workspace → 200.
 * Every value is synthetic.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestDatabase,
  hasDatabase,
  type TestDb,
} from "../../../../packages/db/test/harness.js";
import type { App } from "../../src/app.js";
import { AUTHZ_MATRIX } from "../../src/authz/matrix.js";
import { ingestUpload } from "../../src/ingest/upload.js";
import { type JobRuntime, startBoss } from "../../src/jobs/boss.js";
import {
  call,
  type SeededWorkspace,
  seedWorkspace,
  sessionFor,
  testApp,
} from "../identity-support.js";
import { syntheticCsv } from "../slice-support.js";
import { urlFor } from "../support.js";

// Run from the repo root (the gate) without the integration config: its timeouts, set here.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const GET = "GET /api/v1/workspaces/{id}/batches/{batchId}/mapping";
const PUT = "PUT /api/v1/workspaces/{id}/batches/{batchId}/mapping";
const CONFIRM = {
  columns: [
    { column: 0, role: "name" },
    { column: 1, role: "addressLine1" },
    { column: 2, role: "addressLine2" },
    { column: 3, role: "country" },
  ],
  pack: { id: "core-minimal", version: "0.1.0" },
  form: "hybrid",
};

describe.skipIf(!hasDatabase)("authz matrix · column mapping (M2-05 AC 4, real Postgres)", () => {
  let t: TestDb;
  let app: App;
  let jobs: JobRuntime | undefined;
  let a: SeededWorkspace;
  let b: SeededWorkspace;

  beforeAll(async () => {
    t = await createTestDatabase("authz-mapping", { migrate: true });
    app = testApp(t.db, t.pool);
    a = await seedWorkspace(t.db, "a");
    b = await seedWorkspace(t.db, "b");
    jobs = await startBoss({ connectionString: urlFor(t.name), mode: "web", db: t.db });
  });
  afterAll(async () => {
    await jobs?.stop();
    await t?.dropAndClose();
  });

  /** A CSV batch of workspace A waiting for its column map. */
  async function pendingBatch(): Promise<string> {
    const { batch } = await ingestUpload(t.db, {
      workspaceId: a.id,
      userId: a.owner.id,
      bytes: syntheticCsv(),
      form: "hybrid",
      mapping: "review",
    });
    return batch.id;
  }
  const path = (batchId: string) => `/api/v1/workspaces/${a.id}/batches/${batchId}/mapping`;

  it("both endpoints are in the matrix: reviewer access, workspace-scoped, no token scope", () => {
    for (const key of [GET, PUT]) {
      expect(AUTHZ_MATRIX[key]).toEqual({ access: "reviewer", workspace: true, token: null });
    }
  });

  it("another workspace's owner gets 404 on both, and the batch is unchanged", async () => {
    const id = await pendingBatch();
    const outsider = await sessionFor(t.db, b.owner.id);
    const get = await call(app, path(id), { session: outsider });
    const put = await call(app, path(id), { method: "PUT", session: outsider, body: CONFIRM });
    expect([get.status, put.status]).toEqual([404, 404]);
    expect(get.headers.get("content-type")).toBe("application/problem+json");
    const { rows } = await t.pool.query("select status from batches where id = $1", [id]);
    expect(rows[0]?.status).toBe("uploaded");
  });

  it("an unauthenticated call gets 401 on both", async () => {
    const id = await pendingBatch();
    const get = await call(app, path(id));
    const put = await call(app, path(id), { method: "PUT", body: CONFIRM });
    expect([get.status, put.status]).toEqual([401, 401]);
    expect(put.headers.get("content-type")).toBe("application/problem+json");
  });

  it("the PUT without its CSRF token gets 403 (GET is a safe method and needs none)", async () => {
    const id = await pendingBatch();
    const owner = await sessionFor(t.db, a.owner.id);
    const put = await call(app, path(id), {
      method: "PUT",
      session: owner,
      csrf: null,
      body: CONFIRM,
    });
    expect(put.status).toBe(403);
    expect(put.headers.get("content-type")).toBe("application/problem+json");
    const wrong = await call(app, path(id), {
      method: "PUT",
      session: owner,
      csrf: "not-the-token",
      body: CONFIRM,
    });
    expect(wrong.status).toBe(403);
    const { rows } = await t.pool.query("select status from batches where id = $1", [id]);
    expect(rows[0]?.status).toBe("uploaded");
  });

  it("a reviewer and an owner of the workspace get 200", async () => {
    const reviewer = await sessionFor(t.db, a.reviewer.id);
    const owner = await sessionFor(t.db, a.owner.id);
    const first = await pendingBatch();
    expect((await call(app, path(first), { session: reviewer })).status).toBe(200);
    expect(
      (await call(app, path(first), { method: "PUT", session: reviewer, body: CONFIRM })).status,
    ).toBe(200);
    const second = await pendingBatch();
    expect((await call(app, path(second), { session: owner })).status).toBe(200);
    expect(
      (await call(app, path(second), { method: "PUT", session: owner, body: CONFIRM })).status,
    ).toBe(200);
    console.log(
      "AC 4: mapping GET/PUT — other workspace 404, anonymous 401, no CSRF 403, members 200",
    );
  });
});
