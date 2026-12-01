/**
 * The demo-set generator stays dev-only (owner decision on M2-24, PR #108). `packages/synth` may write
 * raw, unescaped cells (`escape-writers.test.ts`, marker `escape-exempt: synthetic input (M2-24)`)
 * only because nothing shipped can reach it:
 * - nothing under apps/ imports the package (sources, tests, scripts) or depends on it (manifests);
 * - the Docker runtime stage copies no synth path;
 * - none of the workspaces the runtime stage copies (their sources and manifests) references it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
/** Module specifiers in a source file: `from "x"`, `import "x"`, `import("x")`, `require("x")`. */
const SPECIFIER =
  /(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["'`]([^"'`]+)["'`]/g;
/** A specifier that resolves to the generator: the package name or a path into packages/synth. */
const TO_SYNTH = /^@4x35\/synth(\/|$)|(^|\/)packages\/synth(\/|$)|^(\.\.\/)+synth(\/|$)/;

interface Source {
  readonly path: string;
  readonly source: string;
}

/** The files that import the synth package, or (manifests) depend on it. */
export function synthReferences(files: readonly Source[]): string[] {
  return files
    .filter((f) => {
      if (f.path.endsWith("package.json")) {
        const pkg = JSON.parse(f.source) as Record<string, Record<string, string> | undefined>;
        return ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].some(
          (k) => Object.keys(pkg[k] ?? {}).some((d) => TO_SYNTH.test(d)),
        );
      }
      return [...f.source.matchAll(SPECIFIER)].some((m) => TO_SYNTH.test(m[1] ?? ""));
    })
    .map((f) => f.path);
}

function filesUnder(dir: string): Source[] {
  const out: Source[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(tsx?|mts|cts|mjs|cjs|js)$|^package\.json$/.test(name)) {
        out.push({
          path: relative(ROOT, full).replaceAll("\\", "/"),
          source: readFileSync(full, "utf8"),
        });
      }
    }
  };
  walk(join(ROOT, dir));
  return out;
}

/** The Dockerfile's runtime stage (from `FROM … AS runtime` to the end). */
function runtimeStage(): string {
  const docker = readFileSync(join(ROOT, "Dockerfile"), "utf8");
  const at = docker.search(/^FROM\s+\S+\s+AS\s+runtime\b/m);
  if (at < 0) throw new Error("Dockerfile has no runtime stage");
  return docker.slice(at);
}

/** The workspace directories the runtime stage copies from the build stage (`packages/core`, …). */
function shippedWorkspaces(stage: string): string[] {
  const dirs = [
    ...stage.matchAll(/^COPY\s+--from=build\s+\/app\/((?:packages|apps|integrations)\/[^/\s]+)/gm),
  ].map((m) => m[1] ?? "");
  return [...new Set(dirs)].sort();
}

describe("packages/synth is dev-only (M2-24)", () => {
  it("nothing under apps/ imports or depends on @4x35/synth or packages/synth", () => {
    const files = filesUnder("apps");
    expect(files.length).toBeGreaterThan(100);
    expect(synthReferences(files)).toEqual([]);
  });

  it("the Docker runtime stage copies no synth path, and no shipped workspace references synth", () => {
    const stage = runtimeStage();
    expect(stage).not.toMatch(/synth/);
    const shipped = shippedWorkspaces(stage);
    expect(shipped).toEqual(
      expect.arrayContaining(["apps/server", "packages/core", "packages/formats"]),
    );
    expect(shipped).not.toContain("packages/synth");
    expect(synthReferences(shipped.flatMap(filesUnder))).toEqual([]);
  });

  it("planted: a shipped file importing the generator is caught", () => {
    const planted = [
      { path: "apps/server/src/demo.ts", source: `import { generate } from "@4x35/${"synth"}";` },
      {
        path: "packages/formats/src/x.ts",
        source: `import "../../packages/${"synth"}/src/cli.js";`,
      },
      {
        path: "apps/web/package.json",
        source: JSON.stringify({ devDependencies: { [`@4x35/${"synth"}`]: "0.1.0" } }),
      },
    ];
    expect(synthReferences(planted)).toEqual(planted.map((p) => p.path));
    expect(
      synthReferences([
        {
          path: "apps/server/src/ok.ts",
          source: "import { x } from './synthesis.js'; // packages/synth",
        },
      ]),
    ).toEqual([]);
  });
});
