#!/usr/bin/env node
// Production-dependency licences for the attributions page (M3-12, AC 3). No dependency: Node only.
//
//   node scripts/licences.mjs            writes apps/web/src/generated/licences.json
//   node scripts/licences.mjs --check    verifies the committed file is what a fresh run writes
//   --root <dir>                         repository root (default: this script's parent; tests)
//
// The production dependencies are every package in package-lock.json that is not dev-only and not
// a workspace link. Each licence is read from the installed `node_modules/<pkg>/package.json`; an
// optional platform binary that is not installed on this machine (for example another OS's
// @node-rs/argon2 build) falls back to the lockfile's `license` field, so the file is the same on
// every platform. Exit 1, naming the package, when a licence is missing or not on the allow-list
// (OSI-approved permissive licences): the web build runs this script, so the build fails.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** SPDX ids accepted: permissive and OSI-approved (or public-domain dedications). */
export const ALLOWED = new Set([
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "Python-2.0",
  "Unlicense",
  "Zlib",
]);

/**
 * True when an SPDX expression can be used under allowed licences only: an `OR` needs one allowed
 * alternative, an `AND` needs every term allowed. Parentheses group; `WITH` exceptions are refused.
 */
export function permissive(expression) {
  if (typeof expression !== "string" || expression.trim() === "") return false;
  const tokens = expression
    .replace(/[()]/g, (p) => ` ${p} `)
    .trim()
    .split(/\s+/);
  let i = 0;
  const term = () => {
    const t = tokens[i++];
    if (t === "(") {
      const v = or();
      if (tokens[i++] !== ")") throw new Error("unbalanced");
      return v;
    }
    if (t === undefined || t === ")" || /^(AND|OR|WITH)$/.test(t)) throw new Error("syntax");
    if (tokens[i] === "WITH") throw new Error("exception");
    return ALLOWED.has(t);
  };
  const and = () => {
    let v = term();
    while (tokens[i] === "AND") {
      i++;
      v = term() && v;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (tokens[i] === "OR") {
      i++;
      v = and() || v;
    }
    return v;
  };
  try {
    const v = or();
    return i === tokens.length && v;
  } catch {
    return false;
  }
}

/** The licence field of a package.json: `license`, or the legacy `licenses` / object forms. */
function licenceOf(pkg) {
  const l = pkg.license ?? pkg.licenses;
  if (typeof l === "string") return l;
  if (Array.isArray(l)) {
    const types = l.map((x) => (typeof x === "string" ? x : x?.type)).filter(Boolean);
    return types.length > 1 ? `(${types.join(" OR ")})` : types[0];
  }
  return l?.type;
}

/** `{ packages, problems }` for the repository at `root`. */
export function collect(root) {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const seen = new Map();
  const problems = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path.includes("node_modules/") || entry.dev || entry.link) continue;
    const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    const manifest = join(root, path, "package.json");
    let licence;
    let version = entry.version;
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, "utf8"));
      licence = licenceOf(pkg);
      version = pkg.version ?? version;
    } else if (entry.optional) {
      licence = entry.license;
    } else {
      problems.push(`${name}@${version}: not installed (run npm ci)`);
      continue;
    }
    const key = `${name}@${version}`;
    if (seen.has(key)) continue;
    seen.set(key, { name, version, licence: licence ?? null });
    if (!licence) problems.push(`${key}: no licence field`);
    else if (!permissive(licence))
      problems.push(`${key}: licence "${licence}" is not on the allow-list`);
  }
  const packages = [...seen.values()].sort((a, b) =>
    a.name === b.name ? a.version.localeCompare(b.version) : a.name < b.name ? -1 : 1,
  );
  return { packages, problems };
}

export function render(packages) {
  return `${JSON.stringify({ generatedFrom: "package-lock.json (production dependencies)", packages }, null, 2)}\n`;
}

function main(argv) {
  const check = argv.includes("--check");
  const r = argv.indexOf("--root");
  const root = r >= 0 ? argv[r + 1] : join(dirname(fileURLToPath(import.meta.url)), "..");
  const out = join(root, "apps", "web", "src", "generated", "licences.json");
  const { packages, problems } = collect(root);
  for (const p of problems) console.error(`licences: ${p}`);
  if (problems.length > 0) {
    console.error(`licences: ${problems.length} production dependencies fail the licence policy`);
    return 1;
  }
  const text = render(packages);
  if (check) {
    const committed = existsSync(out) ? readFileSync(out, "utf8") : "";
    if (committed !== text) {
      console.error(
        "licences: apps/web/src/generated/licences.json is stale; run node scripts/licences.mjs",
      );
      return 1;
    }
    console.log(
      `licences: ${packages.length} production dependencies, all on the allow-list; file current`,
    );
    return 0;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(`licences: ${packages.length} production dependencies written`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
