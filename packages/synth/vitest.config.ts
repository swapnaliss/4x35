import { defineConfig } from "vitest/config";

// M2-24: unit and property tests of the generator and the committed demo set.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 300_000,
  },
});
