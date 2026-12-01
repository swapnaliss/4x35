import { defineConfig } from "vitest/config";

// The accuracy eval (M3-07). `evals/` is not an npm workspace, so this project is listed
// in the root `vitest.workspace.ts` explicitly; `npx vitest run evals/accuracy` also runs it.
export default defineConfig({
  test: {
    name: "evals-accuracy",
    include: ["test/**/*.test.ts"],
  },
});
