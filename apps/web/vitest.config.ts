import { defineConfig } from "vitest/config";

// Component tests run in jsdom. Playwright specs (e2e/) are not vitest tests.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  test: {
    name: "web",
    environment: "jsdom",
    // M2-19: pure-function property tests sit next to their module (`src/lib/*.property.test.ts`).
    include: ["test/**/*.test.{ts,tsx}", "src/**/*.test.ts"],
    exclude: ["e2e/**", "node_modules/**", "dist/**"],
    setupFiles: ["./test/setup.ts"],
  },
});
