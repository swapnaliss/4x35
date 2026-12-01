/**
 * Entry point for `node --test scripts/kiro/test/` (the M3-05 Validation Gate form). Node 24 resolves
 * a directory argument like a module, to this `index.js`, so it loads every `*.test.mjs` here; each
 * file can also run on its own (`node --test scripts/kiro/test/log-usage.test.mjs`).
 */
import { readdirSync } from "node:fs";

const dir = new URL("./", import.meta.url);
for (const f of readdirSync(dir)
  .filter((n) => n.endsWith(".test.mjs"))
  .sort()) {
  await import(new URL(f, dir).href);
}
