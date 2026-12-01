#!/usr/bin/env node
/**
 * The `core-saved` hook action: a file under `packages/core/src/` was saved, so run the core
 * property tests (`npm run test:property -w packages/core`). The action does not depend on which
 * file changed: every invariant is re-checked.
 *
 *   node scripts/kiro/core-saved.mjs [<file>] [--root <repo>]   # shell; no file = run anyway
 *   node scripts/kiro/core-saved.mjs --event-stdin             # Kiro PostFileSave hook
 *
 * A saved file outside `packages/core/src/**.ts` is skipped with exit 0.
 * Exit: the test run's status (0 pass, non-zero a failing property); 2 usage or unreadable event.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { hookLog, parseArgs, REPO_ROOT, readHookEvent, repoRelative, run } from "./lib.mjs";

/** True when `file` is a TypeScript source of `packages/core/src/` under `root`. */
export function isCoreSource(root, file) {
  const rel = repoRelative(root, file);
  return rel !== undefined && /^packages\/core\/src\/.+\.ts$/.test(rel);
}

function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  const root = resolve(typeof flags.root === "string" ? flags.root : REPO_ROOT);
  let file = positionals[0];
  if (flags["event-stdin"] === true) {
    try {
      file = readHookEvent().file_path;
    } catch (e) {
      console.error(`core-saved: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(2);
    }
  }
  if (typeof file === "string" && !isCoreSource(root, file)) {
    console.log(`core-saved: ${file} is not packages/core/src/**/*.ts; skipped`);
    hookLog(`core-saved skipped ${file}`);
    return;
  }
  console.log(`core-saved: ${file ?? "(shell)"} -> core property tests`);
  const status = run("npm", ["run", "test:property", "-w", "packages/core"], root);
  hookLog(`core-saved ${file ?? "(shell)"} exit=${status}`);
  console.log(`core-saved: ${status === 0 ? "PASS" : "FAIL"}`);
  process.exit(status);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
