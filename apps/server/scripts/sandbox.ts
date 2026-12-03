// Judge sandboxes (M3-09, `.kiro/specs/judge-sandboxes/`): the operator's command. Root npm scripts:
//
//   npm run sandbox:provision -- --count <n> [--target local|prod]
//       ensures n judge sandboxes + the synthetic-check sandbox, seeds the new ones, and writes the
//       new judges' credentials to `.sandbox-credentials.md` (repo root, gitignored). Passwords are
//       never printed or logged: stdout gets counts and workspace names only.
//   npm run sandbox:reset -- [--workspace <uuid>] [--target local|prod]
//       enqueues the `sandbox.reset` job (every sandbox, or one) for the worker, the same job the
//       03:00 UTC schedule sends, so the run writes its `job_timings` rows and audit events.
//   npm run sandbox:status -- [--target local|prod]
//       prints the sandbox count and, per sandbox, its last reset, last synthetic check and outcome
//       (the seed's batch statuses and record counts). No credentials.
//
// `--target local` (default) uses `DATABASE_URL` from the environment (never printed; `make up`
// prints how to export it). `--target prod` runs the same command inside the Render web service
// over `render ssh` (the production database accepts no external connection); provisioning then
// returns the credentials as JSON on the ssh channel and this process writes the file locally.
// Runs the built code (the npm script builds first) with Node's own type stripping.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createDb, createPool, databaseUrl, sandboxDirectory, withTx } from "@4x35/db";
import { startBoss } from "../dist/jobs/boss.js";
import { enqueueInTx } from "../dist/jobs/enqueue.js";
import {
  credentialsMarkdown,
  type ProvisionResult,
  provisionSandboxes,
} from "../dist/sandbox/provision.js";
import {
  checkSandbox,
  RESET_KEY,
  SANDBOX_RESET_JOB,
  SYNTHETIC_CHECK_NAME,
} from "../dist/sandbox/reset.js";
import "../dist/product.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const CREDENTIALS_FILE = join(REPO_ROOT, ".sandbox-credentials.md");
/** The Render web service (render.yaml `4x35`); override with RENDER_SERVICE_ID. */
const RENDER_SERVICE = process.env.RENDER_SERVICE_ID || "srv-dc59d1s9v7es739n2qfg";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    count: { type: "string" },
    workspace: { type: "string" },
    target: { type: "string", default: "local" },
    // Internal: the remote half of `--target prod provision` answers JSON on stdout.
    json: { type: "boolean", default: false },
  },
});
const command = positionals[0];

function fail(message: string): never {
  process.stderr.write(`sandbox: ${message}\n`);
  process.exit(1);
}

if (!["provision", "reset", "status"].includes(command ?? "")) {
  fail("usage: sandbox.ts provision --count <n> | reset [--workspace <uuid>] | status");
}
if (values.target !== "local" && values.target !== "prod") fail("--target is local or prod");
const count = values.count === undefined ? undefined : Number(values.count);
if (command === "provision" && (count === undefined || !Number.isInteger(count) || count < 0)) {
  fail("provision needs --count <n> (an integer >= 0)");
}
if (values.workspace !== undefined && !UUID.test(values.workspace)) fail("--workspace is a UUID");

function summary(r: ProvisionResult): string {
  return [
    `sandbox provision: created ${r.created.length}, already there ${r.existing}`,
    ...r.created.map((c) => `  ${c.workspace}  ${c.workspaceId}`),
    `  ${SYNTHETIC_CHECK_NAME}  ${r.syntheticCheck.workspaceId}${r.syntheticCheck.created ? " (created)" : ""}`,
    r.created.length > 0
      ? `credentials: ${CREDENTIALS_FILE} (gitignored; never commit)`
      : "credentials: none new",
  ].join("\n");
}

function writeCredentials(r: ProvisionResult, appUrl: string): void {
  if (r.created.length === 0) return;
  writeFileSync(CREDENTIALS_FILE, credentialsMarkdown(r, appUrl, new Date()), { mode: 0o600 });
}

/** Runs this command inside the Render service and returns its stdout (stderr passes through). */
function remote(args: readonly string[]): string {
  const cmd = `cd /app && node apps/server/scripts/sandbox.ts ${args.join(" ")}`;
  const res = spawnSync(
    "render",
    ["ssh", RENDER_SERVICE, "--output", "text", "--", "-o", "BatchMode=yes", cmd],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 * 1024 * 1024 },
  );
  if (res.status !== 0) fail(`render ssh failed (exit ${res.status ?? "signal"})`);
  return res.stdout;
}

if (values.target === "prod") {
  const args = [command as string];
  if (count !== undefined) args.push("--count", String(count));
  if (values.workspace !== undefined) args.push("--workspace", values.workspace);
  if (command === "provision") {
    const out = remote([...args, "--json"]);
    const line = out.split("\n").find((l) => l.startsWith("{"));
    if (!line) fail("provision answered no result");
    const r = JSON.parse(line) as ProvisionResult & { appUrl: string };
    writeCredentials(r, r.appUrl);
    process.stdout.write(`${summary(r)}\n`);
  } else {
    process.stdout.write(remote(args));
  }
  process.exit(0);
}

const pool = createPool({ connectionString: databaseUrl(), max: 4 });
const db = createDb(pool);
try {
  if (command === "status") {
    const list = await sandboxDirectory(db).list();
    const lines = [`sandboxes: ${list.length}`];
    for (const s of list) {
      const dir = sandboxDirectory(db);
      const reset = await dir.lastEvent(s.id, "sandbox.reset");
      const check = await dir.lastEvent(s.id, "sandbox.check");
      const result = await withTx(db, (tx) => checkSandbox(tx, s.id));
      const files = result.files.map((f) => `${f.status ?? "missing"} ${f.records}/${f.expected}`);
      lines.push(
        [
          s.name,
          `last reset ${reset?.toISOString() ?? "never"}`,
          ...(s.name === SYNTHETIC_CHECK_NAME
            ? [`last check ${check?.toISOString() ?? "never"}`]
            : []),
          `outcome ${result.ok ? "ok" : "not ready"} (${files.join(", ")})`,
        ].join("\t"),
      );
    }
    process.stdout.write(`${lines.join("\n")}\n`);
  } else {
    // provision and reset enqueue jobs: a send-only pg-boss (no workers, no schedules).
    const jobs = await startBoss({ connectionString: databaseUrl(), mode: "web", db });
    try {
      if (command === "provision") {
        const r = await provisionSandboxes(db, count as number);
        const appUrl = process.env.APP_BASE_URL || "(APP_BASE_URL not set)";
        if (values.json) process.stdout.write(`${JSON.stringify({ ...r, appUrl })}\n`);
        else {
          writeCredentials(r, appUrl);
          process.stdout.write(`${summary(r)}\n`);
        }
      } else {
        const payload = values.workspace === undefined ? {} : { workspaceId: values.workspace };
        const id = await withTx(db, (tx) => enqueueInTx(tx, SANDBOX_RESET_JOB, payload, RESET_KEY));
        process.stdout.write(
          `sandbox reset: ${id === null ? "already queued" : `enqueued job ${id}`} for ${values.workspace ?? "every sandbox"}\n`,
        );
      }
    } finally {
      await jobs.stop();
    }
  }
} catch (err) {
  // The class only: a database error can quote a value.
  process.stderr.write(
    `sandbox ${command}: failed (${err instanceof Error ? err.name : "error"})\n`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
