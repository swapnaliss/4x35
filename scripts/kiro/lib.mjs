/**
 * Shared helpers for the Kiro hook scripts (M3-05, spec `.kiro/specs/kiro-automation/`).
 * Node 24 built-ins only. Each script runs the same way from a shell (arguments) and from a Kiro hook
 * (`--event-stdin`: the hook event JSON on stdin; Kiro CLI does not substitute `{{filePath}}`,
 * BL-01 7138816550).
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository root this script lives in. */
export const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

/**
 * Parses `--flag value`, `--flag=value` and bare `--flag` (boolean) arguments; the rest are
 * positionals. Repeated flags collect into an array.
 */
export function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      positionals.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    let key;
    let value;
    if (eq > 0) {
      key = a.slice(2, eq);
      value = a.slice(eq + 1);
    } else {
      key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        value = next;
        i++;
      } else value = true;
    }
    if (key in flags) flags[key] = [flags[key], value].flat();
    else flags[key] = value;
  }
  return { flags, positionals };
}

/** Reads the hook event Kiro writes to stdin. Throws on empty or non-JSON input. */
export function readHookEvent() {
  const raw = readFileSync(0, "utf8").trim();
  hookLog(`hook event on stdin: ${raw}`);
  if (raw === "") throw new Error("--event-stdin given but stdin is empty");
  const event = JSON.parse(raw);
  if (typeof event !== "object" || event === null || Array.isArray(event)) {
    throw new Error("hook event on stdin is not a JSON object");
  }
  return event;
}

/** `file` as a `/`-separated path relative to `root`, or undefined when it lies outside it. */
export function repoRelative(root, file) {
  const abs = isAbsolute(file) ? file : resolve(root, file);
  const rel = relative(root, abs).split("\\").join("/");
  return rel.startsWith("../") || rel === ".." || isAbsolute(rel) ? undefined : rel;
}

/**
 * Runs a command and returns its exit status (1 when it could not start). Output goes to this
 * process's stdout/stderr and, when `$KIRO_HOOK_LOG` is set, is copied into that log as well.
 */
export function run(cmd, args, cwd) {
  const banner = `$ ${[cmd, ...args].join(" ")}   (in ${cwd})`;
  console.log(banner);
  const logging = Boolean(process.env.KIRO_HOOK_LOG);
  const r = spawnSync(cmd, args, {
    cwd,
    stdio: ["ignore", logging ? "pipe" : "inherit", logging ? "pipe" : "inherit"],
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (logging) {
    process.stdout.write(r.stdout ?? "");
    process.stderr.write(r.stderr ?? "");
    hookLog(`${banner}\n${r.stdout ?? ""}${r.stderr ?? ""}`);
  }
  if (r.error) {
    console.error(`could not run ${cmd}: ${r.error.message}`);
    return 1;
  }
  return r.status ?? 1;
}

/**
 * Appends a timestamped entry to `$KIRO_HOOK_LOG` when it is set, tagged with `$KIRO_SESSION_ID`
 * (Kiro sets it for hook commands), so a Kiro session's hook runs can be read back as evidence
 * (`docs/evidence/kiro-hooks/`). Never fails the hook.
 */
export function hookLog(line) {
  const file = process.env.KIRO_HOOK_LOG;
  if (!file) return;
  try {
    const session = process.env.KIRO_SESSION_ID ? ` [${process.env.KIRO_SESSION_ID}]` : "";
    appendFileSync(file, `${new Date().toISOString()}${session} ${line}\n`);
  } catch {
    // evidence logging is best effort
  }
}

/** Words as in `packages/rulepacks/test/no-copied-text.test.ts`: NFKC, lowercase, letter/digit runs. */
export function words(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
}
