import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AccuracySchema, DEFAULT_REPORTS_DIR } from "../src/accuracy/route.js";
import { classify } from "../src/authz/matrix.js";
import { createApp } from "../src/index.js";

// M3-07: `GET /api/v1/accuracy` serves the committed `evals/reports/accuracy.json` (AC 5) to the
// public accuracy page, and M3-08's `timeToClear500Rows` when `load.json` exists.
const COMMITTED = join(DEFAULT_REPORTS_DIR, "accuracy.json");
const committed = () => JSON.parse(readFileSync(COMMITTED, "utf8")) as Record<string, unknown>;

const dirWith = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "accuracy-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
};
const appFor = (accuracyReportsDir?: string) =>
  createApp(
    { version: "0.1.0", commit: "abc1234" },
    accuracyReportsDir ? { accuracyReportsDir } : {},
  );

describe("GET /api/v1/accuracy", () => {
  it("is public: no session, no workspace, no token", () => {
    expect(classify("GET", "/api/v1/accuracy")).toEqual({
      access: "public",
      workspace: false,
      token: null,
    });
  });

  // The web tests replay this exact body, built from the same committed file
  // (apps/web/test/accuracy-fixture.ts), so there is no copy of the report to drift.
  it("serves the committed report unchanged by default (evals/reports/accuracy.json)", async () => {
    const res = await appFor().request("/api/v1/accuracy");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const json = await res.json();
    expect(json).toEqual({ report: committed(), timeToClear500Rows: null });
    expect(AccuracySchema.parse(json)).toEqual(json);
  });

  it("answers report null when no report is committed (the page's empty state)", async () => {
    const res = await appFor(dirWith({})).request("/api/v1/accuracy");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ report: null, timeToClear500Rows: null });
  });

  it("reads timeToClear500Rows from load.json when M3-08 has committed it", async () => {
    const dir = dirWith({
      "accuracy.json": readFileSync(COMMITTED, "utf8"),
      "load.json": JSON.stringify({ timeToClear500Rows: { seconds: 412.5, n: 1 }, other: {} }),
    });
    const body = AccuracySchema.parse(await (await appFor(dir).request("/api/v1/accuracy")).json());
    expect(body.timeToClear500Rows).toEqual({ seconds: 412.5 });
  });

  it("answers only the version of a report in a newer format, so the page does not guess", async () => {
    const dir = dirWith({ "accuracy.json": JSON.stringify({ schemaVersion: 2, anything: [] }) });
    const body = await (await appFor(dir).request("/api/v1/accuracy")).json();
    expect(body).toEqual({ report: { schemaVersion: 2 }, timeToClear500Rows: null });
  });

  it("is a 500 problem, not a trimmed page, when the committed report does not parse", async () => {
    const broken = { ...committed(), handLabelled: { n: "many" } };
    const dir = dirWith({ "accuracy.json": JSON.stringify(broken) });
    const res = await appFor(dir).request("/api/v1/accuracy");
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
  });

  it("is in the OpenAPI document", () => {
    const doc = appFor().getOpenAPI31Document({
      openapi: "3.1.0",
      info: { title: "t", version: "0" },
    });
    expect(doc.paths?.["/api/v1/accuracy"]?.get?.operationId).toBe("getAccuracyReport");
  });
});
