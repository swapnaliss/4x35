/**
 * Bundle the server into one ESM file, `dist/server.js` (the `4x35-mcp` bin). The `@4x35/*`
 * workspaces are bundled in because they are not published; every third-party package stays an
 * external import and is a runtime dependency in `package.json`, so `npm pack -w apps/mcp` gives a
 * tarball that installs into an empty directory. Fails when the bundle imports a package that is
 * not a declared dependency (or a Node built-in).
 */
import { copyFileSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  version: string;
  dependencies: Record<string, string>;
};
const runtime = Object.keys(pkg.dependencies);
const formatsDir = join(root, "..", "..", "packages", "formats");

const result = await build({
  entryPoints: [join(root, "src", "cli.ts")],
  outfile: join(root, "dist", "server.js"),
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Every bare import except a workspace stays external; the check below lists what is left.
  plugins: [
    {
      name: "external-third-party",
      setup(b) {
        // `@4x35/formats` modules only declare functions and constants, so a module the server
        // does not use is dropped with its imports (SheetJS, papaparse, xmllint-wasm, ...): the
        // server needs the pain.001 reader only. Marked here rather than in that package's manifest.
        b.onResolve({ filter: /.*/ }, async (args) => {
          if (args.pluginData === "inner") return undefined;
          const formatsImport =
            args.path === "@4x35/formats" ||
            (args.path.startsWith(".") && args.importer.startsWith(formatsDir));
          if (formatsImport) {
            const r = await b.resolve(args.path, {
              kind: args.kind,
              resolveDir: args.resolveDir,
              importer: args.importer,
              pluginData: "inner",
            });
            return { ...r, sideEffects: false };
          }
          if (/^[./]/.test(args.path) || args.path.startsWith("@4x35/")) return undefined;
          return { path: args.path, external: true };
        });
      },
    },
  ],
  banner: { js: "#!/usr/bin/env node" },
  define: { __MCP_VERSION__: JSON.stringify(pkg.version) },
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
const packageOf = (spec: string) =>
  spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : (spec.split("/")[0] ?? spec);
const undeclared = new Set<string>();
for (const output of Object.values(result.metafile.outputs)) {
  for (const imp of output.imports) {
    if (!imp.external || builtins.has(imp.path)) continue;
    const name = packageOf(imp.path);
    if (!runtime.includes(name)) undeclared.add(name);
  }
}
if (undeclared.size > 0) {
  console.error(
    `bundle: imports packages that are not dependencies: ${[...undeclared].join(", ")}`,
  );
  process.exit(1);
}
// The tarball carries the licence and the data attributions (chromium-i18n, CC-BY 4.0) the bundle needs.
for (const f of ["LICENSE", "NOTICE"])
  copyFileSync(join(root, "..", "..", f), join(root, "dist", f));
console.error(`bundle: dist/server.js (${pkg.version}); external: ${runtime.join(", ")}`);
