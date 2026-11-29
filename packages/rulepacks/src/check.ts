/**
 * `npm run packs:check -w packages/rulepacks`: load and resolve every pack under `packs/`, and
 * check that each source's `evidence` path exists in `docs/evidence/` (and, for
 * `sources.json#<id>`, that the id is listed there). Exits 1 on the first unsound pack.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listPacks, loadPack, PACKS_DIR, PackError, refString } from "./index.js";

const REPO_ROOT = join(PACKS_DIR, "..", "..", "..");

function evidenceProblem(evidence: string): string | undefined {
  const [path = "", anchor] = evidence.split("#");
  const file = join(REPO_ROOT, path);
  if (!existsSync(file)) return `${path} does not exist`;
  if (anchor !== undefined && path.endsWith("sources.json")) {
    const ids = (JSON.parse(readFileSync(file, "utf8")) as Array<{ id?: string }>).map((s) => s.id);
    if (!ids.includes(anchor)) return `${anchor} is not in ${path}`;
  }
  return undefined;
}

const refs = listPacks();
let failed = 0;
for (const ref of refs) {
  try {
    const pack = loadPack(ref);
    for (const s of pack.sources) {
      const problem = evidenceProblem(s.evidence);
      if (problem)
        throw new PackError("pack.sources_missing", refString(ref), `${s.id}: ${problem}`);
    }
    console.log(
      `ok    ${refString(ref)}  ${pack.rules.length} rules  chain ${pack.chain.join(" <- ")}`,
    );
  } catch (e) {
    failed++;
    console.error(`FAIL  ${refString(ref)}  ${e instanceof Error ? e.message : String(e)}`);
  }
}
console.log(`\n${refs.length - failed}/${refs.length} packs valid`);
if (refs.length === 0 || failed > 0) process.exit(1);
