#!/usr/bin/env node
/**
 * Appends one dated row (spec, task, outcome) to the "Spec task log" table of `docs/kiro-usage.md`.
 * Called by the `spec-task-done` Kiro hook (`PostTaskExec`), or from a shell:
 *
 *   node scripts/kiro/log-usage.mjs --spec <slug> --task <id> --outcome <word> [--title <text>]
 *                                   [--date YYYY-MM-DD] [--file <path>]
 *   node scripts/kiro/log-usage.mjs --event-stdin [--file <path>]     # the hook
 *
 * Exactly one row per call; a (spec, task) pair already in the table is a no-op (exit 0). From the
 * hook, `spec` is the directory of the event's `spec_name` (`.kiro/specs/<slug>/tasks.md`), `task` the
 * leading number of `task_name` ("2.1 Title" -> "2.1"), and only `task_success: true` is logged
 * (outcome `done`); a failed task leaves the file unchanged.
 *
 * Exit: 0 logged or already present or skipped; 2 bad arguments, unreadable event, or no
 * "Spec task log" table in the file.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { hookLog, parseArgs, REPO_ROOT, readHookEvent } from "./lib.mjs";

export const SECTION = "## Spec task log";
export const HEADER = "| Date | Spec | Task | Title | Outcome |";

const cell = (s) => String(s).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();

/** Splits a Kiro `task_name` ("1. Title", "2.1 Title") into its id and title. */
export function splitTaskName(taskName) {
  const m = /^\s*(\d+(?:\.\d+)*)\.?\s+(.*)$/s.exec(taskName);
  return m ? { task: m[1], title: m[2].trim() } : { task: taskName.trim(), title: "" };
}

/** The entry a `PostTaskExec` event describes, or `{ skip }` when it is not to be logged. */
export function entryFromEvent(event) {
  if (event.hook_event_name !== undefined && event.hook_event_name !== "PostTaskExec") {
    return { skip: `event ${event.hook_event_name} is not PostTaskExec` };
  }
  if (typeof event.spec_name !== "string" || typeof event.task_name !== "string") {
    return { skip: "event has no spec_name/task_name" };
  }
  if (event.task_success !== true) return { skip: `task not successful (${event.task_success})` };
  const specFile = event.spec_name;
  const spec = basename(specFile) === "tasks.md" ? basename(dirname(specFile)) : basename(specFile);
  return { spec, ...splitTaskName(event.task_name), outcome: "done" };
}

/** The table row for an entry. */
export function formatRow({ date, spec, task, title = "", outcome }) {
  return `| ${cell(date)} | ${cell(spec)} | ${cell(task)} | ${cell(title)} | ${cell(outcome)} |`;
}

/**
 * Returns the new file text with one row inserted at the end of the "Spec task log" table, the same
 * text when the (spec, task) pair is already there, or throws when the table is missing.
 */
export function insertRow(text, entry) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === SECTION);
  if (start < 0) throw new Error(`no "${SECTION}" section`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,6}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const header = lines.findIndex((l, i) => i > start && i < end && l.trim() === HEADER);
  if (header < 0) throw new Error(`no "${HEADER}" table under "${SECTION}"`);
  let last = header + 1; // the |---| separator
  for (let i = header + 2; i < end && lines[i].trim().startsWith("|"); i++) {
    last = i;
    const cells = lines[i].split(/(?<!\\)\|/).map((c) => c.trim());
    // cells: ["", date, spec, task, title, outcome, ""]
    if (cells[2] === cell(entry.spec) && cells[3] === cell(entry.task)) return text;
  }
  lines.splice(last + 1, 0, formatRow(entry));
  return lines.join("\n");
}

function main() {
  const { flags } = parseArgs(process.argv.slice(2));
  const file = typeof flags.file === "string" ? flags.file : join(REPO_ROOT, "docs/kiro-usage.md");
  let entry;
  try {
    if (flags["event-stdin"] === true) {
      entry = entryFromEvent(readHookEvent());
      if (entry.skip) {
        console.log(`log-usage: skipped (${entry.skip})`);
        hookLog(`spec-task-done skipped: ${entry.skip}`);
        return;
      }
    } else {
      for (const k of ["spec", "task", "outcome"]) {
        if (typeof flags[k] !== "string" || flags[k].trim() === "") {
          throw new Error(`--${k} <value> is required (or --event-stdin)`);
        }
      }
      entry = {
        spec: flags.spec,
        task: flags.task,
        outcome: flags.outcome,
        title: typeof flags.title === "string" ? flags.title : "",
      };
    }
    entry.date =
      typeof flags.date === "string" ? flags.date : new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) throw new Error("--date must be YYYY-MM-DD");

    const before = readFileSync(file, "utf8");
    const after = insertRow(before, entry);
    if (after === before) {
      console.log(`log-usage: (${entry.spec}, ${entry.task}) already logged in ${file}`);
      hookLog(`spec-task-done already logged: ${entry.spec} task ${entry.task}`);
      return;
    }
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, after);
    renameSync(tmp, file);
    console.log(`log-usage: ${formatRow(entry)}`);
    hookLog(`spec-task-done logged: ${formatRow(entry)}`);
  } catch (e) {
    console.error(`log-usage: ${e instanceof Error ? e.message : String(e)}`);
    hookLog(`spec-task-done error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
