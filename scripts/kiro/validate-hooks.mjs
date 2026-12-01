#!/usr/bin/env node
/**
 * Validates Kiro hook files against the v1 hook format recorded by the M0-02 recon (Kiro CLI 3.5.0)
 * and re-probed by M3-05 on Kiro CLI 3.7.1:
 *
 *   { "version": "v1",
 *     "hooks": [ { "name", "trigger", "matcher"?, "action": { "type": "command", "command" }
 *                  | { "type": "agent", "prompt" }, "timeout"?, "enabled"? } ] }
 *
 *   node scripts/kiro/validate-hooks.mjs <dir-or-file> [...]
 *
 * Beyond the shape: hook names are unique across the files given, `matcher` compiles as a regular
 * expression, a command never uses the `{{filePath}}`-style placeholders (not substituted by Kiro CLI,
 * BL-01 7138816550: the event arrives on stdin), and a `scripts/kiro/*.mjs` a command names exists.
 * Exit 0 when every file conforms; 1 otherwise (each problem printed); 2 on usage errors.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, REPO_ROOT } from "./lib.mjs";

/** Triggers documented for v1 hooks (IDE + CLI V3), as recorded in the M0-02 recon. */
export const TRIGGERS = new Set([
  "SessionStart",
  "SessionEnd",
  "Stop",
  "SubagentStop",
  "UserPromptSubmit",
  "PermissionRequest",
  "PreTaskExec",
  "PostTaskExec",
  "PreToolUse",
  "PostToolUse",
  "PostFileCreate",
  "PostFileSave",
  "PostFileDelete",
  "PreCompact",
  "PostCompact",
]);
const FILE_KEYS = new Set(["version", "hooks"]);
const HOOK_KEYS = new Set(["name", "trigger", "matcher", "action", "timeout", "enabled"]);
const ACTION_KEYS = { command: new Set(["type", "command"]), agent: new Set(["type", "prompt"]) };

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

/** Problems with one parsed hook document (empty when it conforms). `root` resolves script paths. */
export function validateHookDoc(doc, { root = REPO_ROOT } = {}) {
  const errors = [];
  if (!isObject(doc)) return ["the file is not a JSON object"];
  for (const k of Object.keys(doc)) if (!FILE_KEYS.has(k)) errors.push(`unknown key "${k}"`);
  if (doc.version !== "v1")
    errors.push(`version must be "v1" (got ${JSON.stringify(doc.version)})`);
  if (!Array.isArray(doc.hooks) || doc.hooks.length === 0) {
    errors.push("hooks must be a non-empty array");
    return errors;
  }
  doc.hooks.forEach((h, i) => {
    const at = `hooks[${i}]`;
    if (!isObject(h)) {
      errors.push(`${at} is not an object`);
      return;
    }
    for (const k of Object.keys(h)) if (!HOOK_KEYS.has(k)) errors.push(`${at}: unknown key "${k}"`);
    if (!nonEmpty(h.name)) errors.push(`${at}: name must be a non-empty string`);
    if (!TRIGGERS.has(h.trigger)) {
      errors.push(`${at}: trigger ${JSON.stringify(h.trigger)} is not a recorded v1 trigger`);
    }
    if (h.matcher !== undefined) {
      if (!nonEmpty(h.matcher)) errors.push(`${at}: matcher must be a non-empty string`);
      else {
        try {
          new RegExp(h.matcher);
        } catch (e) {
          errors.push(`${at}: matcher is not a valid regular expression (${e.message})`);
        }
      }
    }
    if (h.timeout !== undefined && !(Number.isInteger(h.timeout) && h.timeout > 0)) {
      errors.push(`${at}: timeout must be a positive integer (seconds)`);
    }
    if (h.enabled !== undefined && typeof h.enabled !== "boolean") {
      errors.push(`${at}: enabled must be a boolean`);
    }
    const a = h.action;
    if (!isObject(a)) {
      errors.push(`${at}: action must be an object`);
      return;
    }
    const allowed = ACTION_KEYS[a.type];
    if (allowed === undefined) {
      errors.push(`${at}: action.type must be "command" or "agent"`);
      return;
    }
    for (const k of Object.keys(a)) {
      if (!allowed.has(k)) errors.push(`${at}: action: unknown key "${k}" for type ${a.type}`);
    }
    if (a.type === "agent") {
      if (!nonEmpty(a.prompt)) errors.push(`${at}: action.prompt must be a non-empty string`);
      return;
    }
    if (!nonEmpty(a.command)) {
      errors.push(`${at}: action.command must be a non-empty string`);
      return;
    }
    if (/\{\{[^}]*\}\}/.test(a.command)) {
      errors.push(
        `${at}: action.command uses a {{…}} placeholder, which Kiro CLI does not substitute; read the event from stdin`,
      );
    }
    for (const m of a.command.matchAll(/scripts\/kiro\/[\w.-]+\.mjs/g)) {
      if (!existsSync(join(root, m[0]))) errors.push(`${at}: ${m[0]} does not exist`);
    }
  });
  return errors;
}

/** The `*.json` files of each argument (a directory or a file). */
export function hookFiles(paths) {
  return paths.flatMap((p) =>
    statSync(p).isDirectory()
      ? readdirSync(p)
          .filter((f) => f.endsWith(".json"))
          .sort()
          .map((f) => join(p, f))
      : [p],
  );
}

/** Validates files; returns `{ file, errors }[]` including cross-file duplicate-name errors. */
export function validateFiles(files, opts = {}) {
  const seen = new Map();
  return files.map((file) => {
    let doc;
    try {
      doc = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      return { file, errors: [`not valid JSON (${e.message})`], hooks: 0 };
    }
    const errors = validateHookDoc(doc, opts);
    for (const h of Array.isArray(doc?.hooks) ? doc.hooks : []) {
      if (!nonEmpty(h?.name)) continue;
      const other = seen.get(h.name);
      if (other !== undefined) errors.push(`hook name "${h.name}" is also used in ${other}`);
      else seen.set(h.name, basename(file));
    }
    return { file, errors, hooks: Array.isArray(doc?.hooks) ? doc.hooks.length : 0 };
  });
}

function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  if (positionals.length === 0) {
    console.error("usage: validate-hooks.mjs <dir-or-file> [...] [--root <repo>]");
    process.exit(2);
  }
  const root = resolve(typeof flags.root === "string" ? flags.root : REPO_ROOT);
  let files;
  try {
    files = hookFiles(positionals);
  } catch (e) {
    console.error(`validate-hooks: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  if (files.length === 0) {
    console.error(`validate-hooks: no *.json hook files in ${positionals.join(", ")}`);
    process.exit(1);
  }
  let bad = 0;
  for (const r of validateFiles(files, { root })) {
    if (r.errors.length === 0)
      console.log(`ok    ${r.file}  (${r.hooks} hook${r.hooks === 1 ? "" : "s"})`);
    else {
      bad++;
      for (const e of r.errors) console.error(`FAIL  ${r.file}: ${e}`);
    }
  }
  console.log(`\n${files.length - bad}/${files.length} hook files valid`);
  if (bad > 0) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
