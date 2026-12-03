// Shared client for the M3-08 load test (`.kiro/specs/performance/`). Node 24 built-ins only.
//
// The e2e account is one user, so every virtual user shares that user's rate-limit buckets
// (apps/server/src/security/rate-limit.ts: API 300/min, upload 10/min; login 5/min per IP + email).
// The runner therefore caps its own request rate (`Pace`) below the API limit, signs in a few
// sessions once and reuses them, and counts every 429 it still meets (waiting out Retry-After).
// No credential or `.env` value is ever printed or written to a report.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";

export const REPO = join(import.meta.dirname, "..", "..");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/** Reads `.env` (this checkout's, else the main checkout's) into an object; never prints it. */
export function loadEnv() {
  const candidates = [join(REPO, ".env")];
  try {
    const common = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      {
        cwd: REPO,
        encoding: "utf8",
      },
    ).trim();
    candidates.push(join(dirname(common), ".env"));
  } catch {
    // not a git checkout: only the local .env
  }
  const file = candidates.find((p) => existsSync(p));
  const out = {};
  if (!file) return out;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/** p50 / p95 / max (nearest rank) of a list of milliseconds, rounded to 0.1 ms. */
export function stats(values) {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  const rank = (p) => v[Math.max(0, Math.ceil((p / 100) * n) - 1)];
  const r = (x) => (x === undefined ? null : Math.round(x * 10) / 10);
  return { n, p50: r(rank(50)), p95: r(rank(95)), max: r(v[n - 1]) };
}

/**
 * Client-side pacing shared by every session: at most `perMinute` requests start in any rolling
 * 60 s, so the single account stays under the server's 300/min. Waiting here is outside the
 * measured latency (a request's clock starts when it is sent).
 */
export class Pace {
  constructor(perMinute) {
    this.perMinute = perMinute;
    this.starts = [];
  }
  async take() {
    for (;;) {
      const now = Date.now();
      while (this.starts.length && now - this.starts[0] >= 60_000) this.starts.shift();
      if (this.starts.length < this.perMinute) {
        this.starts.push(now);
        return;
      }
      await sleep(60_000 - (now - this.starts[0]) + 5);
    }
  }
}

/** Every request the run made, for the per-endpoint table and the 429 count. */
export class Recorder {
  constructor() {
    this.rows = [];
  }
  add(row) {
    this.rows.push(row);
  }
  since(t0, scenario) {
    return this.rows.filter((r) => r.t >= t0 && (!scenario || r.scenario === scenario));
  }
}

/** `/api/v1/workspaces/<uuid>/batches/<uuid>/records` → `/…/workspaces/{id}/batches/{batchId}/records`. */
export function routeOf(method, path) {
  const p = path
    .split("?")[0]
    .replace(/\/workspaces\/[0-9a-f-]{36}/, "/workspaces/{id}")
    .replace(/\/batches\/[0-9a-f-]{36}/, "/batches/{batchId}")
    .replace(/\/records\/[0-9a-f-]{36}/, "/records/{recordId}")
    .replace(/\/preflight-runs\/[0-9a-f-]{36}/, "/preflight-runs/{runId}");
  return `${method} ${p}`;
}

/** One signed-in session (cookie + CSRF token). */
export class Session {
  constructor(ctx, label) {
    this.ctx = ctx;
    this.label = label;
    this.cookie = "";
    this.csrf = "";
  }

  async login(email, password) {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${this.ctx.base}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: this.ctx.base },
        body: JSON.stringify({ email, password }),
      });
      if (res.status === 429 && attempt < 3) {
        this.ctx.counters.login429++;
        await sleep(Number(res.headers.get("retry-after") ?? 60) * 1000 + 500);
        continue;
      }
      if (res.status !== 200) throw new Error(`login (${this.label}): HTTP ${res.status}`);
      const set = res.headers.getSetCookie();
      this.cookie = set.map((c) => c.split(";")[0]).join("; ");
      const me = await res.json();
      this.csrf = me.csrfToken;
      return me;
    }
  }

  /**
   * One API call. Returns { status, ms, body }. `ms` is the admitted attempt's latency (send to
   * full body read). A 429 is counted, waited out (Retry-After) and retried, up to 5 times.
   */
  async call(method, path, { json, form, scenario = "", raw = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      await this.ctx.pace.take();
      const headers = { cookie: this.cookie, origin: this.ctx.base };
      if (method !== "GET") headers["x-csrf-token"] = this.csrf;
      let body;
      if (json !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(json);
      } else if (form !== undefined) body = form;
      const t = Date.now();
      const t0 = performance.now();
      let status = 0;
      let parsed = null;
      let error = null;
      try {
        const res = await fetch(`${this.ctx.base}${path}`, { method, headers, body });
        status = res.status;
        const text = await res.text();
        if (!raw && text && /json/.test(res.headers.get("content-type") ?? ""))
          parsed = JSON.parse(text);
        else parsed = text;
        if (status === 429) {
          const ms = performance.now() - t0;
          this.ctx.rec.add({ t, scenario, route: routeOf(method, path), status, ms });
          if (attempt < 5) {
            await sleep(Number(res.headers.get("retry-after") ?? 5) * 1000 + 250);
            continue;
          }
        }
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      const ms = performance.now() - t0;
      if (status !== 429)
        this.ctx.rec.add({ t, scenario, route: routeOf(method, path), status, ms, error });
      return { status, ms, body: parsed, error };
    }
  }

  async ok(method, path, opts = {}) {
    const r = await this.call(method, path, opts);
    if (r.status < 200 || r.status > 299)
      throw new Error(
        `${routeOf(method, path)}: HTTP ${r.status} ${r.error ?? JSON.stringify(r.body)?.slice(0, 300)}`,
      );
    return r;
  }
}

/** Generates a synthetic set with the repo's generator (P-LOAD-1: one seed per file). */
export function synth(seed, rows, tmp) {
  const out = join(tmp, `synth-${seed}-${rows}`);
  if (!existsSync(join(out, "contractors.csv"))) {
    mkdirSync(out, { recursive: true });
    execFileSync(
      process.execPath,
      [
        join(REPO, "packages/synth/dist/src/cli.js"),
        "--seed",
        String(seed),
        "--rows",
        String(rows),
        "--out",
        out,
      ],
      {
        stdio: ["ignore", "ignore", "inherit"],
      },
    );
  }
  return {
    csv: readFileSync(join(out, "contractors.csv")),
    pain: readFileSync(join(out, "payroll.pain.001.001.09.xml")),
  };
}

/** Upload a CSV list with `mapping: review`, then confirm the suggested columns, pack and form. */
export async function uploadList(
  s,
  ws,
  name,
  bytes,
  scenario,
  pack = { id: "cbpr-plus-generic", version: "1.1.0" },
) {
  const t0 = performance.now();
  const startedAt = Date.now();
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "text/csv" }), name);
  form.append("form", "structured");
  form.append("mapping", "review");
  const up = await s.call("POST", `/api/v1/workspaces/${ws}/batches`, { form, scenario });
  // A refused upload (422) still leaves a failed batch: record it for the cleanup.
  if (up.body?.batchId) s.ctx.created.push(up.body.batchId);
  if (up.status < 200 || up.status > 299)
    throw new Error(
      `upload ${name}: HTTP ${up.status} ${up.body?.reason ?? ""} ${up.body?.detail ?? ""}`.trim(),
    );
  if (up.body.duplicate) throw new Error(`P-LOAD-1: ${name} was deduplicated`);
  const id = up.body.batch.id;
  s.ctx.created.push(id);
  const map = await s.ok("GET", `/api/v1/workspaces/${ws}/batches/${id}/mapping`, { scenario });
  const columns = map.body.suggestions.map((x) => ({ column: x.column, role: x.role }));
  await s.ok("PUT", `/api/v1/workspaces/${ws}/batches/${id}/mapping`, {
    json: { columns, pack, form: "structured" },
    scenario,
  });
  return { id, t0, startedAt };
}

/** Upload a payment file (its mapping is fixed by the format). */
export async function uploadPayment(s, ws, name, bytes, scenario) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "application/xml" }), name);
  const up = await s.ok("POST", `/api/v1/workspaces/${ws}/batches`, { form, scenario });
  if (up.body.duplicate) throw new Error(`P-LOAD-1: ${name} was deduplicated`);
  s.ctx.created.push(up.body.batch.id);
  return up.body.batch.id;
}

/**
 * Waits until each batch reaches one of `states`, polling the batch list once per `everyMs` for all
 * of them together. Returns id → { ms (from its t0), status }. A batch in `failed` ends its wait.
 */
export async function waitForStates(
  s,
  ws,
  pending,
  states,
  { everyMs = 1000, timeoutMs, scenario, untilFirst = false },
) {
  const done = new Map();
  const deadline = Math.min(...pending.map((p) => p.startedAt + timeoutMs));
  while (done.size < pending.length && Date.now() < deadline) {
    const r = await s.call("GET", `/api/v1/workspaces/${ws}/batches`, { scenario });
    const now = performance.now();
    if (r.status === 200) {
      for (const b of r.body.batches) {
        const p = pending.find((x) => x.id === b.id);
        if (!p || done.has(b.id)) continue;
        if (states.includes(b.status) || b.status === "failed")
          done.set(b.id, {
            ms: now - p.t0,
            status: b.status,
            failureReason: b.failureReason ?? null,
          });
      }
    }
    if (untilFirst && done.size > 0) break;
    if (done.size < pending.length) await sleep(everyMs);
  }
  for (const p of pending) {
    if (done.has(p.id)) continue;
    const expired = Date.now() >= p.startedAt + timeoutMs;
    done.set(p.id, { ms: null, status: expired ? "timeout" : "pending" });
  }
  return done;
}

/** All records of a batch (review queue pages of 200). */
export async function allRecords(s, ws, batch, scenario) {
  const out = [];
  let cursor = "";
  do {
    const r = await s.ok(
      "GET",
      `/api/v1/workspaces/${ws}/batches/${batch}/records?limit=200${cursor ? `&cursor=${cursor}` : ""}`,
      { scenario },
    );
    out.push(...r.body.items);
    cursor = r.body.nextCursor ?? "";
  } while (cursor);
  return out;
}

/** Dead letters for the workspace (owner route), or null when the role cannot read them. */
export async function deadLetters(s, ws) {
  const r = await s.call("GET", `/api/v1/workspaces/${ws}/admin/dead-letters?limit=1000`, {
    scenario: "ops",
  });
  if (r.status !== 200) return { readable: false, status: r.status, items: [] };
  const items = r.body.items ?? r.body.deadLetters ?? r.body;
  return { readable: true, status: 200, items: Array.isArray(items) ? items : [] };
}

/** Writes JSON, then formats it with the repo's biome (so a committed report passes the lint). */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  const biome = join(REPO, "node_modules", ".bin", "biome");
  if (existsSync(biome)) {
    try {
      execFileSync(biome, ["format", "--write", path], { cwd: REPO, stdio: "ignore" });
    } catch {
      // a path outside the biome includes (e.g. .review/) is left as written
    }
  }
}

export const newRunId = () => `ld${Date.now().toString(36)}${randomUUID().slice(0, 4)}`;

/** P-LOAD-1: throws unless every file's sha256 is distinct. Returns the count. */
export function assertDistinctSha(files) {
  const seen = new Set();
  for (const f of files) {
    if (seen.has(f.sha256))
      throw new Error(`P-LOAD-1 failed: sha256 ${f.sha256.slice(0, 12)}… repeats`);
    seen.add(f.sha256);
  }
  return seen.size;
}

/** S5's error rule: a network error or any non-2xx answer, 429 included. */
export const isError = (r) => Boolean(r.error) || r.status < 200 || r.status > 299;

/**
 * The verdict of one scenario against its target. Latency targets allow equality (p95 ≤ max) and
 * need every attempt to have succeeded; the S5 target is a strict rate (< maxRate) plus zero dead
 * jobs. `value` carries the measured number exactly as recorded (never rounded in our favour).
 */
export function judge(target, r, deadJobs) {
  if ("maxRate" in target) {
    const met = typeof r.errorRate === "number" && r.errorRate < target.maxRate && deadJobs === 0;
    const value =
      typeof r.errorRate === "number"
        ? `error rate ${r.errorRate * 100}% (${r.errors}/${r.requests}), dead jobs ${deadJobs}`
        : "no result";
    return { met, value };
  }
  const met = typeof r.p95 === "number" && r.p95 <= target.maxMs && (r.failed ?? 0) === 0;
  let value =
    typeof r.p95 === "number" ? `p95 ${r.p95} ms (target ${target.maxMs} ms)` : "no result";
  if (r.failed) value += `, ${r.failed} of ${r.attempted} failed`;
  return { met, value };
}
