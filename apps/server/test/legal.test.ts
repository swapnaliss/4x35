import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_SOURCES, RETENTION_DAYS, SANDBOX_PROTECTED_UNTIL } from "@4x35/core";
import { describe, expect, it } from "vitest";
import { classify } from "../src/authz/matrix.js";
import { createApp } from "../src/index.js";
import { LegalSchema } from "../src/legal/routes.js";

// M3-12: `GET /api/v1/legal` serves the purge's constants (P-RET-COPY, AC 2) and the data-source
// registry (P-ATTR-1, AC 1) to the public privacy and attributions pages.
describe("GET /api/v1/legal", () => {
  const app = createApp({ version: "0.1.0", commit: "abc1234" });

  it("is public: no session, no workspace", () => {
    expect(classify("GET", "/api/v1/legal")).toEqual({
      access: "public",
      workspace: false,
      token: null,
    });
  });

  it("answers the retention constants the purge job uses, unrestated", async () => {
    const res = await app.request("/api/v1/legal");
    expect(res.status).toBe(200);
    const body = LegalSchema.parse(await res.json());
    expect(body.retention).toEqual({
      days: RETENTION_DAYS,
      sandboxProtectedUntil: SANDBOX_PROTECTED_UNTIL.toISOString(),
      auditKeepsHashesOnly: true,
    });
  });

  it("answers the whole data-source registry, in registry order", async () => {
    const body = LegalSchema.parse(await (await app.request("/api/v1/legal")).json());
    expect(body.sources).toEqual(JSON.parse(JSON.stringify(DATA_SOURCES)));
    expect(body.sources.map((s) => s.id)).toEqual(DATA_SOURCES.map((s) => s.id));
  });

  it("matches the response the web tests replay (apps/web/test/fixtures/legal.json)", async () => {
    const recorded = JSON.parse(
      readFileSync(
        join(import.meta.dirname, "..", "..", "web", "test", "fixtures", "legal.json"),
        "utf8",
      ),
    ) as unknown;
    expect(await (await app.request("/api/v1/legal")).json()).toEqual(recorded);
  });

  it("is in the OpenAPI document", () => {
    const doc = app.getOpenAPI31Document({ openapi: "3.1.0", info: { title: "t", version: "0" } });
    expect(doc.paths?.["/api/v1/legal"]?.get).toBeDefined();
  });
});
