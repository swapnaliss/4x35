/**
 * Build the power's self-contained server (M3-03 scope 3): `npm run build -w integrations/kiro-power`.
 *
 * Kiro installs a power by copying its directory (`~/.kiro/powers/installed/<name>/`) and starts
 * the stdio server with that directory as its working directory. Nothing runs `npm install` there,
 * so `server/` must hold everything the server needs:
 *
 *   server/server.js               apps/mcp/dist/server.js re-bundled with every package inlined
 *   server/packs/<id>/<v>.json     the bundled rule packs (the server loads them next to itself)
 *   server/LICENSE, server/NOTICE  the project licence and data attributions
 *   server/THIRD-PARTY-NOTICES.txt the licence text of every package inlined into the bundle
 *
 * `server/` is committed, so a GitHub import or a local-path install needs no build at the user's
 * side. Run `npm run build -w apps/mcp` first. esbuild is resolved through `apps/mcp`'s declared
 * dev dependency (the power declares no dependencies of its own). The build fails when a bundled
 * package's licence is not on the repository's permissive allow-list (`scripts/licences.mjs`).
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const POWER = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(POWER, "..", "..");
const MCP = join(REPO, "apps", "mcp");
const MCP_DIST = join(MCP, "dist");
// `--out <dir>` writes elsewhere; the freshness test builds into a temp dir and compares with `server/`.
const outFlag = process.argv.indexOf("--out");
const OUT =
  outFlag >= 0 && process.argv[outFlag + 1]
    ? resolve(process.argv[outFlag + 1] as string)
    : join(POWER, "server");
const ENTRY = "server.js";

type Esbuild = typeof import("esbuild");
const { build } = createRequire(join(MCP, "package.json"))("esbuild") as Esbuild;
const { permissive } = (await import(
  pathToFileURL(join(REPO, "scripts", "licences.mjs")).href
)) as {
  permissive: (spdx: string) => boolean;
};

for (const f of ["server.js", "LICENSE", "NOTICE", "packs"]) {
  if (!existsSync(join(MCP_DIST, f))) {
    console.error(
      `power build: apps/mcp/dist/${f} is missing; run npm run build -w apps/mcp first`,
    );
    process.exit(1);
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const result = await build({
  entryPoints: [join(MCP_DIST, "server.js")],
  outfile: join(OUT, ENTRY),
  absWorkingDir: REPO,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Inlined CommonJS packages call `require` for Node built-ins; ESM has none, so give them one.
  banner: {
    js: 'import { createRequire as __4x35CreateRequire } from "node:module";\nconst require = __4x35CreateRequire(import.meta.url);',
  },
  // Minified: the file is generated and committed, so a smaller diff and checkout matter more than
  // reading it. The sources are apps/mcp/src and the packages listed in THIRD-PARTY-NOTICES.txt.
  minify: true,
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

// Every bare import must be inlined: an external package would need `npm install` at the user's side.
const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));
for (const output of Object.values(result.metafile.outputs)) {
  const external = output.imports.filter((i) => i.external && !builtins.has(i.path));
  if (external.length > 0) {
    console.error(`power build: external imports left: ${external.map((i) => i.path).join(", ")}`);
    process.exit(1);
  }
}

interface Bundled {
  name: string;
  version: string;
  licence: string;
  dir: string;
}

/** The packages whose files went into the bundle, from the metafile inputs under node_modules. */
function bundledPackages(inputs: string[]): Bundled[] {
  const byDir = new Map<string, Bundled>();
  for (const input of inputs) {
    const parts = input.split(/[\\/]/);
    const at = parts.lastIndexOf("node_modules");
    if (at < 0) continue;
    const scoped = parts[at + 1]?.startsWith("@");
    const dir = parts.slice(0, at + (scoped ? 3 : 2)).join(sep);
    if (byDir.has(dir)) continue;
    const pkg = JSON.parse(readFileSync(join(REPO, dir, "package.json"), "utf8")) as {
      name: string;
      version: string;
      license?: string;
    };
    byDir.set(dir, { name: pkg.name, version: pkg.version, licence: pkg.license ?? "", dir });
  }
  return [...byDir.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const LICENCE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;

/** The licence text shipped in a package directory, or null when the package ships none. */
function licenceText(dir: string): string | null {
  const abs = join(REPO, dir);
  const file = readdirSync(abs).find((f) => LICENCE_FILE.test(f));
  return file ? readFileSync(join(abs, file), "utf8").trim() : null;
}

const packages = bundledPackages(Object.keys(result.metafile.inputs));
const problems: string[] = [];
const sections: string[] = [];
for (const p of packages) {
  if (!permissive(p.licence)) problems.push(`${p.name}@${p.version}: licence "${p.licence}"`);
  const text = licenceText(p.dir);
  sections.push(
    [
      `${p.name}@${p.version} (${p.licence})`,
      "-".repeat(72),
      text ?? `No licence file ships with this package; its package.json declares ${p.licence}.`,
    ].join("\n"),
  );
}
if (problems.length > 0) {
  console.error(
    `power build: bundled packages outside the licence allow-list:\n${problems.join("\n")}`,
  );
  process.exit(1);
}
writeFileSync(
  join(OUT, "THIRD-PARTY-NOTICES.txt"),
  [
    `Third-party packages inlined into ${ENTRY} by integrations/kiro-power/scripts/build.ts.`,
    "Each is used under the licence below. The 4x35 code itself is under LICENSE (Apache-2.0); the",
    "data attributions are in NOTICE.",
    "",
    ...sections,
    "",
  ].join("\n\n"),
);

cpSync(join(MCP_DIST, "packs"), join(OUT, "packs"), { recursive: true });
for (const f of ["LICENSE", "NOTICE"]) cpSync(join(MCP_DIST, f), join(OUT, f));

const size = readFileSync(join(OUT, ENTRY)).byteLength;
console.error(
  `power build: ${relative(REPO, join(OUT, ENTRY))} (${(size / 1024).toFixed(0)} KiB, ` +
    `${packages.length} packages inlined: ${packages.map((p) => p.name).join(", ")})`,
);
