/**
 * Copy the rule packs into `dist/packs/<id>/<version>.json` (M3-02 scope 4). Every
 * `packages/rulepacks/packs/<id>/<version>.json` is copied except packs whose id starts with `_`
 * (test fixtures). Each copied pack is then loaded from `dist/packs` with the real loader, so a pack
 * whose `extends` ancestor was not bundled, or that fails its schema, fails the build.
 */
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listPacks, loadPack, PACKS_DIR, refString } from "@4x35/rulepacks";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "packs");

rmSync(out, { recursive: true, force: true });
const refs = listPacks(PACKS_DIR).filter((r) => !r.id.startsWith("_"));
for (const r of refs) {
  mkdirSync(join(out, r.id), { recursive: true });
  copyFileSync(join(PACKS_DIR, r.id, `${r.version}.json`), join(out, r.id, `${r.version}.json`));
}
for (const r of refs) loadPack(r, out);
console.error(
  `bundle-packs: ${refs.length} pack(s) -> dist/packs: ${refs.map(refString).join(", ")}`,
);
