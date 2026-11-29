import { defineConfig } from "vitest/config";

// Unit and property tests live beside the codec (`src/**/*.test.ts`, M2-01 deliverables).
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 120_000,
  },
});
