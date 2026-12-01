import { defineConfig } from "vitest/config";

// The contract tests start the built server (`dist/server.js` + `dist/packs`), so the global setup
// builds it first: `tsc -b` is incremental and the bundle takes about a second.
export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
  },
});
