#!/usr/bin/env node
/**
 * The `rulepack-saved` hook action: a pack file `packages/rulepacks/packs/<id>/<version>.json` was
 * saved, so check it. In order, stopping at the first failure:
 *   1. `npm run packs:check -w packages/rulepacks` (every pack loads, resolves and cites evidence)
 *   2. the pack's tests: `test/loader.test.ts` plus `test/<id>.test.ts` when the pack has one
 *   3. P-AUTH-1: `check-copied-text.mjs` on the saved pack against its evidence captures
 *
 *   node scripts/kiro/rulepack-saved.mjs [<pack file>] [--root <repo>]   # shell; no file = every pack
 *   node scripts/kiro/rulepack-saved.mjs --event-stdin                  # Kiro PostFileSave hook
 *
 * A saved file that is not a pack (a fixture, a test pack's sibling) is skipped with exit 0.
 * Exit: 0 all steps pass or skipped; 1 a step failed; 2 usage or unreadable event.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkFile } from "./check-copied-text.mjs";
import { hookLog, parseArgs, REPO_ROOT, readHookEvent, repoRelative, run } from "./lib.mjs";

const PACK_PATH =
  /^packages\/rulepacks\/packs\/(_?[a-z0-9-]+)\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.json$/;

/** `{ id, version, rel }` when `file` is a pack file under `root`, else undefined. */
export function packFromPath(root, file) {
  const rel = repoRelative(root, file);
  const m = rel === undefined ? null : PACK_PATH.exec(rel);
  return m ? { id: m[1], version: m[2], rel } : undefined;
}

/** Every pack file under `root`, sorted. */
export function allPacks(root) {
  const dir = join(root, "packages/rulepacks/packs");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      readdirSync(join(dir, d.name))
        .filter((f) => f.endsWith(".json"))
        .map((f) => packFromPath(root, join(dir, d.name, f))),
    )
    .filter((p) => p !== undefined)
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

/** Runs the three steps for `packs`; returns 0 or the failing step's non-zero status. */
export function checkPacks(root, packs) {
  const pkg = join(root, "packages/rulepacks");
  if (run("npm", ["run", "packs:check", "-w", "packages/rulepacks"], root) !== 0) {
    console.error("rulepack-saved: FAIL packs:check");
    return 1;
  }
  const tests = ["test/loader.test.ts"];
  for (const p of packs) {
    const own = `test/${p.id}.test.ts`;
    if (existsSync(join(pkg, own)) && !tests.includes(own)) tests.push(own);
  }
  if (run("npx", ["vitest", "run", ...tests], pkg) !== 0) {
    console.error("rulepack-saved: FAIL pack tests");
    return 1;
  }
  for (const p of packs) {
    const r = checkFile(p.rel, { root });
    for (const h of r.hits) console.error(`COPIED ${p.rel} ${h.path} <- ${h.capture}: "${h.run}"`);
    for (const m of r.missing) console.error(`MISSING ${p.rel}: ${m}`);
    if (r.hits.length > 0 || r.missing.length > 0) {
      console.error("rulepack-saved: FAIL check-copied-text (P-AUTH-1)");
      return 1;
    }
    const line = `ok    P-AUTH-1 ${p.rel} vs ${r.captures.join(", ") || "(no guide capture)"}`;
    console.log(line);
    hookLog(line);
  }
  return 0;
}

function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  const root = resolve(typeof flags.root === "string" ? flags.root : REPO_ROOT);
  let file = positionals[0];
  if (flags["event-stdin"] === true) {
    try {
      file = readHookEvent().file_path;
    } catch (e) {
      console.error(`rulepack-saved: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(2);
    }
    if (typeof file !== "string") {
      console.log("rulepack-saved: event has no file_path; nothing to do");
      return;
    }
  }
  let packs;
  if (file === undefined) packs = allPacks(root);
  else {
    const p = packFromPath(root, file);
    if (p === undefined) {
      console.log(
        `rulepack-saved: ${file} is not packages/rulepacks/packs/<id>/<version>.json; skipped`,
      );
      hookLog(`rulepack-saved skipped ${file}`);
      return;
    }
    packs = [p];
  }
  const label = packs.map((p) => `${p.id}@${p.version}`).join(", ");
  console.log(`rulepack-saved: checking ${label}`);
  const status = checkPacks(root, packs);
  hookLog(`rulepack-saved ${label} exit=${status}`);
  console.log(`rulepack-saved: ${status === 0 ? "PASS" : "FAIL"} (${label})`);
  process.exit(status);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
