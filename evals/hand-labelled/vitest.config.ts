import { defineConfig } from "vitest/config";

// The hand-labelled set's tests (M3-06). `evals/` is not an npm workspace, so this project is listed
// in the root `vitest.workspace.ts` explicitly; `npx vitest run evals/hand-labelled` also runs it.
export default defineConfig({
  test: {
    name: "evals-hand-labelled",
    include: ["test/**/*.test.ts"],
  },
});
