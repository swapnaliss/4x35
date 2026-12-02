import { relative } from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";
import weights from "./vitest.integration-weights.json" with { type: "json" };

// Balanced `--shard=i/N` for the `integration` project (BL-01 7341688406). CI runs the Postgres
// integration tests as N parallel jobs; vitest's own shard splits by path hash, which put the
// three slowest files (jobs, authz-matrix, logging: ~115 of ~235 s) in one shard. This assigns
// files greedily, slowest first, to the lightest shard, using the per-file seconds measured in CI
// (`vitest.integration-weights.json`). A file missing from that table weighs DEFAULT_SECONDS, so
// a new file always runs in exactly one shard; refreshing the table only rebalances.
// Without `--shard` vitest never calls `shard()`, so local and unit runs are unchanged.

const DEFAULT_SECONDS = 3;
const table: Record<string, number> = weights.seconds;

export default class IntegrationSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { root, shard } = this.ctx.config;
    const { index, count } = shard as { index: number; count: number };
    const keyed = files.map((spec) => {
      const path = relative(root, spec.moduleId).replaceAll("\\", "/");
      // `project:path` keeps two projects that include the same file apart.
      return { spec, key: `${spec.project.name}:${path}`, seconds: table[path] ?? DEFAULT_SECONDS };
    });
    // Deterministic: every shard computes the same assignment from the same file list.
    keyed.sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const load = new Array<number>(count).fill(0);
    const mine: TestSpecification[] = [];
    for (const item of keyed) {
      const target = load.indexOf(Math.min(...load));
      load[target] = (load[target] as number) + item.seconds;
      if (target === index - 1) mine.push(item.spec);
    }
    return mine;
  }
}
