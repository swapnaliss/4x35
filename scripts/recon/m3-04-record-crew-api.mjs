// M3-04: records the 4x35 API responses that the Crew app's replay tests use
// (swapnaliss/4x35-crew, test/fixtures/api/recorded-local-run.json). It runs the real server from this
// checkout against a local, migrated Postgres, issues real scoped tokens in a new synthetic workspace,
// and uploads synthetic files. Token values never leave this process: they are replaced by <TOKEN>.
//
//   npx tsc -b apps/server packages/db
//   DATABASE_URL=<local postgres> COMMIT=$(git rev-parse --short HEAD) \
//     node scripts/recon/m3-04-record-crew-api.mjs <out.json>
//
// Local only: it writes a workspace, users and batches to DATABASE_URL. Never point it at production.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = new URL("../../", import.meta.url);
if (!/@(127\.0\.0\.1|localhost|172\.\d+\.\d+\.\d+)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("DATABASE_URL must be a local database");
}
const OUT = process.argv[2];
const PORT = 8580; // 8080 + PORT_OFFSET 500
const BASE = `http://127.0.0.1:${PORT}`;

const db = await import(new URL("packages/db/dist/index.js", ROOT).href);
const tokens = await import(new URL("apps/server/dist/identity/tokens.js", ROOT).href);

const pool = db.createPool();
const d = db.createDb(pool);
const identity = db.identityRepository(d);
const ws = await identity.createWorkspace("Synthetic Crew recording");
const owner = await identity.ensureUser(`crew-owner-${randomUUID().slice(0, 8)}@example.test`);
await db.forWorkspace({ workspaceId: ws.id }, d).memberships.add(owner.id, "owner");
const crew = await tokens.issueToken(d, ws.id, owner.id, {
  scopes: ["batches:upload", "batches:read_summary"],
  expiresInDays: 1,
});
const readOnly = await tokens.issueToken(d, ws.id, owner.id, {
  scopes: ["batches:read_summary"],
  expiresInDays: 1,
});
const revoked = await tokens.issueToken(d, ws.id, owner.id, {
  scopes: ["batches:upload", "batches:read_summary"],
  expiresInDays: 1,
});
await tokens.revokeToken(d, ws.id, owner.id, revoked.row.id);
const second = await tokens.issueToken(d, ws.id, owner.id, {
  scopes: ["batches:upload", "batches:read_summary"],
  expiresInDays: 1,
});
const burst = await tokens.issueToken(d, ws.id, owner.id, {
  scopes: ["batches:upload", "batches:read_summary"],
  expiresInDays: 1,
});

const server = spawn(process.execPath, [new URL("apps/server/dist/main.js", ROOT).pathname], {
  env: {
    PATH: process.env.PATH,
    DATABASE_URL: process.env.DATABASE_URL,
    PORT: String(PORT),
    MODE: "all",
    NODE_ENV: "development",
    LOG_LEVEL: "warn",
    SESSION_SECRET: "r".repeat(40),
    CSRF_SECRET: "q".repeat(40),
    APP_BASE_URL: BASE,
  },
  stdio: ["ignore", "inherit", "inherit"],
});
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${BASE}/healthz`)).status < 500) break;
  } catch {}
  if (i > 100) throw new Error("server did not start");
  await sleep(200);
}

const secrets = [crew.token, readOnly.token, revoked.token, second.token, burst.token];
const scrub = (s) => secrets.reduce((acc, t) => acc.split(t).join("<TOKEN>"), s);
const KEEP = ["content-type", "www-authenticate", "retry-after", "location"];

async function rec(label, path, init = {}, token = crew.token) {
  const headers = { ...(init.headers ?? {}) };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(scrub(text));
  } catch {
    body = scrub(text);
  }
  const h = {};
  for (const k of KEEP) if (res.headers.get(k) !== null) h[k] = scrub(res.headers.get(k));
  const out = {
    label,
    request: {
      method: init.method ?? "GET",
      path: path.replace(ws.id, "{workspaceId}"),
      idempotencyKey: headers["idempotency-key"] !== undefined,
      auth:
        token === null
          ? "none"
          : token === crew.token || token === second.token || token === burst.token
            ? "crew"
            : token === readOnly.token
              ? "read-only"
              : token === revoked.token
                ? "revoked"
                : "malformed",
    },
    response: { status: res.status, headers: h, body },
  };
  return out;
}

function upload(bytes, name, type, form = "hybrid") {
  const fd = new FormData();
  fd.set("file", new Blob([bytes], { type }), name);
  fd.set("form", form);
  return { method: "POST", body: fd, headers: { "idempotency-key": randomUUID() } };
}

async function flow(label, bytes, name, type) {
  const up = await rec(
    `${label}: upload`,
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(bytes, name, type),
  );
  const id = up.response.body?.batch?.id;
  const statuses = [];
  const reports = [];
  if (id !== undefined) {
    for (let i = 0; i < 300; i++) {
      const st = await rec(
        `${label}: status ${i}`,
        `/api/v1/workspaces/${ws.id}/batches/${id}/status`,
      );
      const key = `${st.response.body?.batch?.status}`;
      if (statuses.length === 0 || statuses.at(-1).response.body?.batch?.status !== key)
        statuses.push(st);
      const rp = await rec(
        `${label}: report ${i}`,
        `/api/v1/workspaces/${ws.id}/batches/${id}/report`,
      );
      if (
        reports.length === 0 ||
        reports.at(-1).response.body?.complete !== rp.response.body?.complete
      )
        reports.push(rp);
      if (rp.response.body?.complete === true || key === "failed") break;
      await sleep(500);
    }
  }
  return { upload: up, statuses, reports };
}

const csv = readFileSync(new URL("apps/server/test/fixtures/m1-slice-50.csv", ROOT));
const pain = readFileSync(
  new URL("fixtures/ingest/pain001/pain.001.001.09-default-lf-spaces.xml", ROOT),
);
const recording = {
  recordedAt: new Date().toISOString(),
  source:
    "4x35 main @ " +
    (process.env.COMMIT ?? "unknown") +
    ", apps/server dist run locally (MODE=all) against Postgres 17; real scoped tokens issued with issueToken, values replaced by <TOKEN>",
  workspaceId: "{workspaceId}",
  csv: await flow("csv", csv, "m1-slice-50.csv", "text/csv"),
  pain001: await flow("pain001", pain, "pain.001.001.09-default-lf-spaces.xml", "application/xml"),
  unsupported: await rec(
    "unsupported: PDF upload",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(Buffer.from("%PDF-1.7\n% synthetic\n"), "invoice.pdf", "application/pdf"),
  ),
  unauthorizedRevoked: await rec(
    "401: revoked token",
    `/api/v1/workspaces/${ws.id}/batches`,
    {},
    revoked.token,
  ),
  unauthorizedMalformed: await rec(
    "401: malformed token",
    `/api/v1/workspaces/${ws.id}/batches`,
    {},
    "not-a-token",
  ),
  forbiddenReadOnly: await rec(
    "403: read-only token uploads",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(csv, "m1-slice-50.csv", "text/csv"),
    readOnly.token,
  ),
  otherWorkspace: await rec("404: another workspace", `/api/v1/workspaces/${randomUUID()}/batches`),
  uploadRevoked: await rec(
    "401: revoked token uploads",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(csv, "m1-slice-50.csv", "text/csv"),
    revoked.token,
  ),
  uploadOtherWorkspace: await rec(
    "404: upload to another workspace",
    `/api/v1/workspaces/${randomUUID()}/batches`,
    upload(csv, "m1-slice-50.csv", "text/csv"),
  ),
  duplicate: await rec(
    "200: the same CSV again (new Idempotency-Key)",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(csv, "m1-slice-50.csv", "text/csv"),
    second.token,
  ),
  tooLarge: await rec(
    "413: a CSV over 10 MiB",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(Buffer.alloc(10 * 1024 * 1024 + 1, 0x61), "big.csv", "text/csv"),
    second.token,
  ),
  xls: await rec(
    "415: an OLE2 .xls workbook",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(
      Buffer.concat([
        Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
        Buffer.alloc(504),
      ]),
      "legacy.xls",
      "application/vnd.ms-excel",
    ),
    second.token,
  ),
  rejected: await rec(
    "422: an MT101 without a complete text block",
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(
      Buffer.from("{1:F01SYNTHBEBBAXXX0000000000}{2:I101SYNTHDEFFXXXXN}{4:\r\n:20:ABC\r\n"),
      "broken.mt101",
      "text/plain",
    ),
    second.token,
  ),
};
recording.failedStatus = await rec(
  "status of the rejected MT101 batch (failed)",
  `/api/v1/workspaces/${ws.id}/batches/${recording.rejected.response.body.batchId}/status`,
  {},
  second.token,
);
// 429: the 11th upload by one token in one fixed one-minute window (10 uploads/min per token, M3-01);
// up to 25 tries, since a window can roll over mid-burst.
for (let i = 0; i < 25; i++) {
  const r = await rec(
    `burst upload ${i + 1}`,
    `/api/v1/workspaces/${ws.id}/batches`,
    upload(
      Buffer.from(`id,name,address1,country\n${i},Synthetic ${i},1 Sample Street,DE\n`),
      `burst-${i}.csv`,
      "text/csv",
    ),
    burst.token,
  );
  if (r.response.status === 429) {
    recording.rateLimited = { ...r, label: `429: upload ${i + 1} by one token within a minute` };
    break;
  }
}

writeFileSync(OUT, `${JSON.stringify(recording, null, 2)}\n`);
for (const t of secrets) {
  if (readFileSync(OUT, "utf8").includes(t)) throw new Error("token leaked into recording");
}
server.kill("SIGTERM");
await pool.end();
console.log("recorded", OUT);
