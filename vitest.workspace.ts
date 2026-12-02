import { defineConfig } from "vitest/config";
import IntegrationSequencer from "./vitest.integration-sequencer.ts";

// One vitest run over every workspace (root `npm test`). Each workspace is a project, so it can
// still run alone with `npm run test -w <path>`. vitest 5 has no `workspace` file: the name is
// historic. A workspace with `*.int.test.ts` excludes them in its own vitest.config.ts.
//
// `integration` (M0-06): tests against a real Postgres. Run with `npm run test:integration`
// (`--project integration`). Without DATABASE_URL they skip with a message, except in CI, where
// they fail instead.
export default defineConfig({
  test: {
    // Only `--shard` uses it (CI's integration shards, BL-01 7341688406); ordering is vitest's own.
    sequence: { sequencer: IntegrationSequencer },
    projects: [
      "packages/*",
      "apps/*",
      "integrations/*",
      // M3-06: the hand-labelled accuracy set's scripts and tests (not an npm workspace).
      "evals/hand-labelled",
      // M3-07: the accuracy eval (scorer, report, README snippet).
      "evals/accuracy",
      // M2-25: the agent eval harness (scorer, gates, replay, fault hook).
      "evals",
      {
        test: {
          name: "integration",
          // `test/integration/**/*.test.ts`: ticket-named integration files (M2-01 onwards).
          include: [
            "{packages,apps,integrations}/*/test/**/*.int.test.ts",
            "{packages,apps,integrations}/*/test/integration/**/*.test.ts",
          ],
          globalSetup: ["./vitest.integration-setup.ts"],
          // One shared database: files run one after another.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
