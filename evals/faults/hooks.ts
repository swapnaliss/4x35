/**
 * Harness-only fault injection (M2-25, `.kiro/specs/evals/` decision 9). `--inject-fault <name>`
 * registers a synchronous Node module hook in the eval process, before the pipeline is imported, that
 * resolves one core module to a faulty wrapper when a given core module imports it. Product code is
 * untouched and has no flag: the swap exists only inside this process.
 */
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

interface Fault {
  /** The module that imports the target (its URL ends with this). */
  readonly importer: string;
  /** The module to replace (its resolved URL ends with this). */
  readonly target: string;
  /** The wrapper, relative to this file. */
  readonly wrapper: string;
  readonly description: string;
}

export const FAULTS: Readonly<Record<string, Fault>> = {
  "non-unique-substring": {
    importer: "/packages/core/dist/src/structuring/pipeline.js",
    target: "/packages/core/dist/src/structuring/locate.js",
    wrapper: "./non-unique-locate.ts",
    description: "the LLM locator binds a repeated substring to its first occurrence",
  },
};

export function isFault(name: string): boolean {
  return Object.hasOwn(FAULTS, name);
}

/** Registers the hook; returns a counter of how many times the swap happened. */
export function injectFault(name: string): () => number {
  const fault = FAULTS[name];
  if (!fault) throw new Error(`unknown fault ${name} (known: ${Object.keys(FAULTS).join(", ")})`);
  const wrapperUrl = pathToFileURL(fileURLToPath(new URL(fault.wrapper, import.meta.url))).href;
  let swaps = 0;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (context.parentURL?.endsWith(fault.importer) && resolved.url.endsWith(fault.target)) {
        swaps += 1;
        return { ...resolved, url: wrapperUrl, shortCircuit: true };
      }
      return resolved;
    },
  });
  return () => swaps;
}
