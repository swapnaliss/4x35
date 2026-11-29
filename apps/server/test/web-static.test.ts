// The web app served by the API process (M1-07): SPA routes get index.html, assets their bytes and
// type, and `/api`, `/healthz`, `/readyz` and traversal never reach the file server.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const dist = mkdtempSync(join(tmpdir(), "web-dist-"));
mkdirSync(join(dist, "assets"));
writeFileSync(join(dist, "index.html"), "<!doctype html><title>4x35</title>");
writeFileSync(join(dist, "assets", "app-1.js"), "console.log(1)");
writeFileSync(join(tmpdir(), "outside-web-dist.txt"), "secret-ish");

const app = createApp({ version: "0.1.0", commit: "test" }, { webDist: dist });

describe("web assets (M1-07)", () => {
  it("serves index.html for SPA routes, with security headers and no cache", async () => {
    for (const path of ["/", "/invite", "/sign-in", "/w/00000000-0000-4000-8000-000000000000"]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(await res.text()).toContain("<title>4x35</title>");
    }
  });

  it("serves hashed assets as immutable, and a missing asset is not index.html", async () => {
    const res = await app.request("/assets/app-1.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect((await app.request("/assets/missing.js")).status).toBe(404);
  });

  it("never answers /api, /healthz or /readyz, nor a path outside dist", async () => {
    expect((await app.request("/api/v1/unknown")).headers.get("content-type")).not.toContain(
      "html",
    );
    expect((await (await app.request("/healthz")).json()) as object).toHaveProperty("status", "ok");
    expect((await app.request("/readyz")).headers.get("content-type")).not.toContain("html");
    const traversal = await app.request("/..%2Foutside-web-dist.txt");
    expect(await traversal.text()).not.toContain("secret-ish");
    expect((await app.request("/invite", { method: "POST" })).status).toBe(404);
  });
});
