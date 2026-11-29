import { describe, expect, it } from "vitest";
import { createApp, readEnv, servesHttp } from "../src/index.js";

describe("hello server", () => {
  const app = createApp({ version: "0.1.0", commit: "abc1234" });

  it("GET /healthz answers 200 with status, version and commit", async () => {
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", version: "0.1.0", commit: "abc1234" });
  });

  it("GET /readyz answers 503 when no database is configured (M1-05)", async () => {
    const res = await app.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: "unavailable",
      checks: { database: "not configured" },
    });
  });

  it("GET /readyz answers 200 when the database probe answers, 503 when jobs are stopped", async () => {
    let started = true;
    const ready = createApp(
      { version: "0.1.0", commit: "abc1234" },
      { readiness: { database: async () => {}, jobsStarted: () => started } },
    );
    expect((await ready.request("/readyz")).status).toBe(200);
    started = false;
    const res = await ready.request("/readyz");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: "unavailable",
      checks: { database: "ok", jobs: "unavailable" },
    });
  });

  it("reads MODE, PORT, LOG_LEVEL and NODE_ENV with defaults", () => {
    expect(readEnv({})).toEqual({
      NODE_ENV: "development",
      MODE: "all",
      PORT: 8080,
      LOG_LEVEL: "info",
      COMMIT: "unknown",
      TRUSTED_PROXY_HOPS: 1,
    });
    const env = readEnv({ MODE: "worker", PORT: "9000", NODE_ENV: "production", COMMIT: "f00" });
    expect(env.MODE).toBe("worker");
    expect(env.PORT).toBe(9000);
  });

  it("treats an empty value as unset (a Render sync:false key not filled in yet)", () => {
    const env = readEnv({ APP_BASE_URL: "", SESSION_SECRET: "", LOG_LEVEL: "" });
    expect(env.APP_BASE_URL).toBeUndefined();
    expect(env.SESSION_SECRET).toBeUndefined();
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("falls back to RENDER_GIT_COMMIT when no commit was baked in", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(readEnv({ RENDER_GIT_COMMIT: sha }).COMMIT).toBe(sha);
    expect(readEnv({ COMMIT: "unknown", RENDER_GIT_COMMIT: sha }).COMMIT).toBe(sha);
    expect(readEnv({ COMMIT: "abc1234", RENDER_GIT_COMMIT: sha }).COMMIT).toBe("abc1234");
  });

  it("rejects an unknown MODE and names the key", () => {
    expect(() => readEnv({ MODE: "batch" })).toThrow(/MODE/);
  });

  it("MODE=worker serves no HTTP; web and all do", () => {
    expect(servesHttp("worker")).toBe(false);
    expect(servesHttp("web")).toBe(true);
    expect(servesHttp("all")).toBe(true);
  });
});
