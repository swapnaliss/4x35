/**
 * Test helpers for scripts/kiro (no tests here). `node --test scripts/kiro/test/` also loads this
 * file; it defines no test, so it reports nothing.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT } from "../lib.mjs";

export const SCRIPTS = join(REPO_ROOT, "scripts", "kiro");
export const FIXTURES = join(SCRIPTS, "test", "fixtures");

/** Runs `node scripts/kiro/<script> ...args` and returns `{ status, out }` (stdout + stderr). */
export function runScript(script, args = [], { input, cwd = REPO_ROOT, env } = {}) {
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {
    cwd,
    input: input ?? "",
    encoding: "utf8",
    // A test run inside a Kiro hook session must not write its planted cases into the evidence log.
    env: { ...process.env, KIRO_HOOK_LOG: "", ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/**
 * A temporary copy of the parts of the repo the hook scripts need: the root `package.json` and
 * tsconfig base, the given packages (without `node_modules`), `docs/evidence/*.{json,md}`, and a
 * `node_modules` that links every installed package of the real repo except `@4x35/*`, which
 * points into the copy so a build there resolves the copied workspaces.
 */
export function repoCopy(packages) {
  const root = mkdtempSync(join(tmpdir(), "kiro-hooks-"));
  const skip = (src) => !/[\\/](node_modules|\.turbo)([\\/]|$)/.test(src);
  for (const f of ["package.json", "tsconfig.base.json"]) {
    cpSync(join(REPO_ROOT, f), join(root, f));
  }
  for (const p of packages) {
    cpSync(join(REPO_ROOT, "packages", p), join(root, "packages", p), {
      recursive: true,
      filter: skip,
    });
  }
  mkdirSync(join(root, "docs", "evidence"), { recursive: true });
  // The tracked evidence index and notes (packs cite them); never the gitignored *.txt captures.
  for (const f of readdirSync(join(REPO_ROOT, "docs/evidence"))) {
    if (f.endsWith(".json") || f.endsWith(".md")) {
      cpSync(join(REPO_ROOT, "docs/evidence", f), join(root, "docs/evidence", f));
    }
  }
  const nm = join(root, "node_modules");
  mkdirSync(join(nm, "@4x35"), { recursive: true });
  for (const entry of readdirSync(join(REPO_ROOT, "node_modules"))) {
    if (entry === "@4x35") continue;
    symlinkSync(join(REPO_ROOT, "node_modules", entry), join(nm, entry));
  }
  for (const entry of readdirSync(join(REPO_ROOT, "node_modules", "@4x35"))) {
    const target = packages.includes(entry)
      ? join("..", "..", "packages", entry)
      : join(REPO_ROOT, "node_modules", "@4x35", entry);
    symlinkSync(target, join(nm, "@4x35", entry));
  }
  return root;
}
