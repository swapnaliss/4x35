/**
 * The published OpenAPI contract (M3-01 AC 5). The live document served at `GET /api/v1/openapi.json`
 * must declare OpenAPI 3.1, give every operation an operationId and a problem+json error response,
 * and equal the committed `apps/server/openapi.snapshot.json`. An endpoint change without a snapshot
 * update fails here; regenerate with
 *   UPDATE_OPENAPI_SNAPSHOT=1 npm run test -w apps/server -- openapi && npx biome format --write apps/server/openapi.snapshot.json
 * and review the diff. No database is touched: the routes are registered, never called (the pool
 * points at a closed port and is never connected).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDb } from "@4x35/db";
import { createRoute, z } from "@hono/zod-openapi";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { type App, createApp } from "../src/app.js";
import { problems } from "../src/identity/routes.js";
import { OPENAPI_PATH, openApiDocument } from "../src/openapi.js";
import { AUTH } from "./identity-support.js";

const SNAPSHOT = fileURLToPath(new URL("../openapi.snapshot.json", import.meta.url));
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

const pool = new pg.Pool({ connectionString: "postgres://contract@127.0.0.1:1/none" });
afterAll(() => pool.end());

function fullApp(): App {
  return createApp({ version: "0.1.0", commit: "contract" }, { db: createDb(pool), auth: AUTH });
}

/** Stable JSON text of a document, as the snapshot stores it. */
function text(doc: unknown): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** The differences between a live document and the snapshot: operation keys added or removed, or "content". */
export function drift(live: unknown, snapshot: unknown): string[] {
  const ops = (d: unknown) => {
    const paths = (d as { paths?: Record<string, Record<string, unknown>> }).paths ?? {};
    return Object.entries(paths).flatMap(([p, item]) =>
      Object.keys(item)
        .filter((m) => (METHODS as readonly string[]).includes(m))
        .map((m) => `${m.toUpperCase()} ${p}`),
    );
  };
  const a = new Set(ops(live));
  const b = new Set(ops(snapshot));
  const out = [
    ...[...a].filter((k) => !b.has(k)).map((k) => `added ${k}`),
    ...[...b].filter((k) => !a.has(k)).map((k) => `removed ${k}`),
  ];
  if (out.length === 0 && text(live) !== text(snapshot)) out.push("content");
  return out;
}

describe("openapi contract (M3-01 AC 5)", () => {
  const app = fullApp();

  it(`GET ${OPENAPI_PATH} serves an OpenAPI 3.1 document without a session`, async () => {
    const res = await app.request(OPENAPI_PATH);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toMatch(/^3\.1\./);
    expect(Object.keys(doc.paths).length).toBeGreaterThan(10);
  });

  it("every operation has a unique operationId and a problem+json error response", () => {
    const doc = openApiDocument(app);
    const ids: string[] = [];
    for (const [path, item] of Object.entries(doc.paths ?? {})) {
      for (const m of METHODS) {
        const op = (item as Record<string, unknown>)[m] as
          | { operationId?: string; responses?: Record<string, { content?: object }> }
          | undefined;
        if (op === undefined) continue;
        const key = `${m.toUpperCase()} ${path}`;
        expect(op.operationId, `${key} has no operationId`).toMatch(/^[a-z][A-Za-z]+$/);
        ids.push(op.operationId ?? "");
        const errors = Object.entries(op.responses ?? {}).filter(([s]) => Number(s) >= 400);
        expect(errors.length, `${key} declares no error response`).toBeGreaterThan(0);
        for (const [status, r] of errors) {
          expect(Object.keys(r.content ?? {}), `${key} ${status} is not problem+json`).toContain(
            "application/problem+json",
          );
        }
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("the live document matches apps/server/openapi.snapshot.json", async () => {
    const live = (await (await app.request(OPENAPI_PATH)).json()) as unknown;
    if (process.env.UPDATE_OPENAPI_SNAPSHOT === "1") writeFileSync(SNAPSHOT, text(live));
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as unknown;
    expect(
      drift(live, snapshot),
      "the API changed without a snapshot update: run UPDATE_OPENAPI_SNAPSHOT=1 npm run test -w apps/server -- openapi",
    ).toEqual([]);
  });

  it("an intentional drift is caught: a route added without a snapshot update fails the comparison", async () => {
    const drifted = fullApp();
    drifted.openapi(
      createRoute({
        method: "get",
        path: "/api/v1/drift-probe",
        operationId: "driftProbe",
        responses: {
          200: { description: "probe", content: { "application/json": { schema: z.object({}) } } },
          ...problems(401),
        },
      }),
      (c) => c.json({}, 200),
    );
    const live = (await (await drifted.request(OPENAPI_PATH)).json()) as unknown;
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as unknown;
    expect(drift(live, snapshot)).toEqual(["added GET /api/v1/drift-probe"]);
  });

  it("an intentional drift is caught: a changed schema (same routes) fails the comparison", () => {
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as {
      info: { description: string };
    };
    const live = structuredClone(snapshot);
    live.info.description += " changed";
    expect(drift(live, snapshot)).toEqual(["content"]);
  });
});
