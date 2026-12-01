/**
 * Structural check of the power against the Agent Plugin format recorded by M0-02 on kiro-cli 3.5.0
 * and re-checked on 3.8.0 (M3-03 scope 4):
 *
 *   node scripts/validate.ts [--dir <power dir>]      (default: this power)
 *
 * Prints one line per problem and exits 1 when there is any; prints a summary and exits 0 otherwise.
 * The same checks are exported for the tests. `mcpConfigProblems` is the P-PWR-1 checker: it is also
 * run on the repository's own `.kiro/settings/mcp.json`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PLUGIN_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
export const MCP_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";
/** The skills the ticket names (M3-03 scope 2). */
export const REQUIRED_SKILLS = ["check-payment-file", "structure-address", "explain-rule"] as const;

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
/** Any scheme://, plus bare www. hosts: a URL in a server config means a remote server or a fetch. */
const URL_LIKE = /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i;
/** The only allowed form of an env value: a reference resolved from the launching shell. */
const ENV_REFERENCE = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
/** Keys that point a client at a remote server or carry literal credentials. */
const REMOTE_KEYS = new Set(["url", "serverUrl", "headers"]);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const isObject = (v: unknown): v is Record<string, Json> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readJson(path: string, problems: string[]): Json | undefined {
  if (!existsSync(path)) {
    problems.push(`${path}: missing`);
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Json;
  } catch (e) {
    problems.push(`${path}: not valid JSON (${(e as Error).message})`);
    return undefined;
  }
}

/**
 * P-PWR-1 (the static half): an MCP config holds no literal env value and no URL. Every string in
 * the file is scanned for a URL; an `env` object may hold only `${NAME}` references; `url`,
 * `serverUrl` and `headers` keys are refused. Returns one message per violation.
 *
 * One exception: a top-level `$schema` equal to `MCP_SCHEMA`. It is the format identifier of the
 * Agent Plugin `mcp.json`, not an endpoint, and kiro-cli 3.8.0 starts a power's servers only when it
 * is there (measured in M3-03: without it the server was never spawned). Any other `$schema` value,
 * or a `$schema` anywhere else, is checked like every other string.
 */
export function mcpConfigProblems(config: unknown, label = "mcp.json"): string[] {
  const problems: string[] = [];
  if (isObject(config) && "$schema" in config && config.$schema !== MCP_SCHEMA)
    problems.push(`${label}: $schema must be ${MCP_SCHEMA} when present`);
  const walk = (v: unknown, at: string): void => {
    if (at === "$schema" && v === MCP_SCHEMA) return;
    if (typeof v === "string") {
      if (URL_LIKE.test(v)) problems.push(`${label}: ${at} holds a URL`);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        walk(x, `${at}[${i}]`);
      });
      return;
    }
    if (!isObject(v)) return;
    for (const [k, x] of Object.entries(v)) {
      const here = at ? `${at}.${k}` : k;
      if (REMOTE_KEYS.has(k)) problems.push(`${label}: ${here} is not allowed (local stdio only)`);
      if (k === "env") {
        if (!isObject(x))
          problems.push(`${label}: ${here} must be an object of \${NAME} references`);
        else
          for (const [name, value] of Object.entries(x))
            if (typeof value !== "string" || !ENV_REFERENCE.test(value))
              problems.push(
                `${label}: ${here}.${name} is a literal value, not a \${NAME} reference`,
              );
      }
      walk(x, here);
    }
  };
  walk(config, "");
  return problems;
}

/** Problems with the MCP servers of a config (`mcp.json` in a power, `.kiro/settings/mcp.json`). */
export function mcpServerProblems(config: unknown, label: string, baseDir: string): string[] {
  const problems: string[] = [];
  if (!isObject(config) || !isObject(config.mcpServers)) return [`${label}: mcpServers is missing`];
  const servers = Object.entries(config.mcpServers);
  if (servers.length === 0) problems.push(`${label}: mcpServers is empty`);
  for (const [name, s] of servers) {
    const at = `${label}: mcpServers.${name}`;
    if (!isObject(s)) {
      problems.push(`${at} is not an object`);
      continue;
    }
    if (s.type !== undefined && s.type !== "stdio") problems.push(`${at}.type must be "stdio"`);
    if (typeof s.command !== "string" || s.command === "")
      problems.push(`${at}.command must be a non-empty string`);
    if (!Array.isArray(s.args) || s.args.some((a) => typeof a !== "string")) {
      problems.push(`${at}.args must be an array of strings`);
      continue;
    }
    for (const a of s.args as string[]) {
      if (a.startsWith("-") || !/[/\\]|\.[cm]?js$/.test(a)) continue;
      if (isAbsolute(a)) {
        problems.push(`${at}.args: "${a}" is absolute; it breaks when the directory moves`);
        continue;
      }
      const target = resolve(baseDir, a);
      if (relative(baseDir, target).startsWith(".."))
        problems.push(`${at}.args: "${a}" points outside ${baseDir}`);
      else if (!existsSync(target))
        problems.push(`${at}.args: "${a}" does not exist in ${baseDir}`);
    }
  }
  return problems;
}

/** `{name, description}` from a SKILL.md front matter block, or null when there is none. */
export function frontMatter(text: string): Record<string, string> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
  if (!m?.[1]) return null;
  const out: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv?.[1]) out[kv[1]] = (kv[2] ?? "").replace(/^["']|["']$/g, "").trim();
  }
  return out;
}

function pluginProblems(dir: string): string[] {
  const problems: string[] = [];
  const p = readJson(join(dir, "plugin.json"), problems);
  if (p === undefined) return problems;
  if (!isObject(p)) return ["plugin.json: not an object"];
  const str = (k: string) => typeof p[k] === "string" && (p[k] as string).trim() !== "";
  if (p.$schema !== PLUGIN_SCHEMA) problems.push(`plugin.json: $schema must be ${PLUGIN_SCHEMA}`);
  if (!str("name")) problems.push("plugin.json: name is missing");
  else if (!KEBAB.test(p.name as string)) problems.push("plugin.json: name must be kebab-case");
  if (!str("version")) problems.push("plugin.json: version is missing");
  else if (!SEMVER.test(p.version as string))
    problems.push("plugin.json: version must be a semantic version");
  if (!str("description")) problems.push("plugin.json: description is missing");
  if (!isObject(p.author) || typeof p.author.name !== "string" || p.author.name.trim() === "")
    problems.push("plugin.json: author.name is missing");
  if (
    !Array.isArray(p.keywords) ||
    p.keywords.length === 0 ||
    p.keywords.some((k) => typeof k !== "string" || k.trim() === "")
  )
    problems.push("plugin.json: keywords must be a non-empty array of strings");
  if (p.license !== undefined && !str("license"))
    problems.push("plugin.json: license must be a string");
  return problems;
}

function skillProblems(dir: string): string[] {
  const problems: string[] = [];
  const skills = join(dir, "skills");
  if (!existsSync(skills) || !statSync(skills).isDirectory()) return ["skills/: missing"];
  const names = readdirSync(skills).filter((d) => statSync(join(skills, d)).isDirectory());
  for (const required of REQUIRED_SKILLS)
    if (!names.includes(required)) problems.push(`skills/${required}/SKILL.md: missing`);
  for (const name of names) {
    const file = join(skills, name, "SKILL.md");
    if (!existsSync(file)) {
      problems.push(`skills/${name}/SKILL.md: missing`);
      continue;
    }
    const fm = frontMatter(readFileSync(file, "utf8"));
    if (!fm) {
      problems.push(`skills/${name}/SKILL.md: no front matter`);
      continue;
    }
    if (fm.name !== name) problems.push(`skills/${name}/SKILL.md: name must be "${name}"`);
    if (!fm.description) problems.push(`skills/${name}/SKILL.md: description is missing`);
  }
  return problems;
}

/** Every problem with the power in `dir`; empty when it is valid. */
export function validatePower(dir: string): string[] {
  const problems = [...pluginProblems(dir), ...skillProblems(dir)];
  const mcpProblems: string[] = [];
  const mcp = readJson(join(dir, "mcp.json"), mcpProblems);
  problems.push(...mcpProblems);
  if (mcp !== undefined) {
    // kiro-cli 3.8.0 ignores a power's mcp.json without this identifier: the server never starts.
    if (!isObject(mcp) || mcp.$schema !== MCP_SCHEMA)
      problems.push(`mcp.json: $schema must be ${MCP_SCHEMA} (Kiro starts no server without it)`);
    problems.push(...mcpConfigProblems(mcp), ...mcpServerProblems(mcp, "mcp.json", dir));
  }
  // The bundled rule-pack module looks for a package.json above the bundle when it loads, so the
  // server exits at start without one (measured in M3-03, BL-01).
  if (!existsSync(join(dir, "package.json")))
    problems.push("package.json: missing (the bundled server needs one above server/)");
  return problems;
}

function main(argv: string[]): number {
  const i = argv.indexOf("--dir");
  if (i >= 0 && !argv[i + 1]) {
    console.error("usage: validate.ts [--dir <power dir>]");
    return 2;
  }
  const dir = resolve(
    i >= 0 ? (argv[i + 1] as string) : join(dirname(fileURLToPath(import.meta.url)), ".."),
  );
  const problems = validatePower(dir);
  for (const p of problems) console.error(`validate: ${p}`);
  if (problems.length > 0) {
    console.error(`validate: ${dir}: ${problems.length} problem(s)`);
    return 1;
  }
  console.error(`validate: ${dir}: plugin.json, mcp.json and ${REQUIRED_SKILLS.length} skills ok`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));
