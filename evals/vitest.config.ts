import { defineConfig } from "vitest/config";

// The agent eval (M2-25). `evals/` is not an npm workspace, so this project is listed in the root
// `vitest.workspace.ts` explicitly; `npx vitest run evals/test` also runs it. Its tests import
// `@4x35/core` and `@4x35/llm` from their builds (`tsc -b packages/llm`, which `npm run eval` and the
// landing checks run first). The nested `evals/accuracy` and `evals/hand-labelled` are projects of
// their own.
export default defineConfig({
  test: {
    name: "evals",
    include: ["test/**/*.test.ts"],
  },
});
