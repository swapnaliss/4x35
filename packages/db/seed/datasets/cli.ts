/**
 * `make seed-datasets` (M2-11): load GeoNames postal codes and Japan Post KEN_ALL_ROME into the
 * local (or, with ALLOW_REMOTE_DATABASE=1 via make, the configured) database. Idempotent per
 * dataset version. Prints rows and elapsed time per dataset and in total; never prints an
 * environment value.
 *
 *   node packages/db/seed/datasets/cli.ts [--from-fixtures] [--fresh] [--only geonames|jp-post]
 *
 * --from-fixtures  load the committed extracts in fixtures/datasets/ (tests; no network)
 * --fresh          download the publisher files into a temporary directory instead of using data/raw/
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, createPool } from "@4x35/db";
import type { LoadResult, Log } from "./common.ts";
import { seedGeonames } from "./geonames.ts";
import { seedJpPost } from "./jp-post.ts";

const fmt = (n: number) => n.toLocaleString("en-GB");
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function describe(r: LoadResult): string {
  return r.status === "unchanged"
    ? `${r.dataset}: unchanged (${r.versionId}, ${fmt(r.rows)} rows), no-op in ${secs(r.ms)}`
    : `${r.dataset}: loaded ${fmt(r.rows)} rows (${fmt(r.excluded)} excluded, ${fmt(r.skipped)} skipped) as ${r.versionId} in ${secs(r.ms)}`;
}

async function main(argv: readonly string[]): Promise<void> {
  const fixtures = argv.includes("--from-fixtures");
  const fresh = argv.includes("--fresh");
  const onlyAt = argv.indexOf("--only");
  const only = onlyAt >= 0 ? argv[onlyAt + 1] : undefined;
  if (only !== undefined && only !== "geonames" && only !== "jp-post") {
    throw new Error("--only takes geonames or jp-post");
  }
  const log: Log = (line) => console.log(`seed-datasets: ${line}`);
  const t0 = performance.now();
  const tmpDir = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "seed-datasets-"));
  // A long load: no statement timeout for the seed connection.
  const pool = createPool({ max: 1, statementTimeoutMs: 0 });
  try {
    const db = createDb(pool);
    const opts = { fixtures, fresh, tmpDir };
    if (only !== "jp-post") log(describe(await seedGeonames(db, opts, log)));
    if (only !== "geonames") log(describe(await seedJpPost(db, opts, log)));
    log(`done in ${secs(performance.now() - t0)}`);
  } finally {
    await pool.end();
    await rm(tmpDir, { recursive: true, force: true });
  }
}

main(process.argv.slice(2)).catch((err: unknown) => {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : "unknown error";
  console.error(`seed-datasets: failed: ${msg}`);
  process.exit(1);
});
