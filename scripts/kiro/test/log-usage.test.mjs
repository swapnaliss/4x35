/**
 * AC 3 (M3-05): log-usage.mjs appends exactly one well-formed line per call and is idempotent for a
 * repeated (spec, task) pair. P4 (design.md): insertion is correct and idempotent for any log shape.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import fc from "fast-check";
import { REPO_ROOT } from "../lib.mjs";
import {
  entryFromEvent,
  formatRow,
  HEADER,
  insertRow,
  SECTION,
  splitTaskName,
} from "../log-usage.mjs";
import { runScript } from "./helpers.mjs";

const NUM_RUNS = 200;
const ROW = /^\| \d{4}-\d{2}-\d{2} \| [^|]+ \| [^|]+ \| (?:[^|]|\\\|)* \| [^|]+ \|$/;
const tmpCopy = () => {
  const file = join(mkdtempSync(join(tmpdir(), "ku-")), "kiro-usage.md");
  copyFileSync(join(REPO_ROOT, "docs/kiro-usage.md"), file);
  return file;
};
const postTaskExec = (over = {}) =>
  JSON.stringify({
    session_id: "sess_test",
    hook_event_name: "PostTaskExec",
    cwd: REPO_ROOT,
    spec_name: join(REPO_ROOT, ".kiro/specs/kiro-automation/tasks.md"),
    task_name: "8.3 Checkpoint: run the ticket's Validation Gate end to end",
    task_success: true,
    ...over,
  });

describe("log-usage", () => {
  it("appends exactly one well-formed line, then is a no-op for the same (spec, task)", () => {
    const file = tmpCopy();
    const before = readFileSync(file, "utf8").split("\n");
    const args = ["--file", file, "--spec", "demo-spec", "--task", "1", "--outcome", "done"];
    assert.equal(runScript("log-usage.mjs", args).status, 0);
    const once = readFileSync(file, "utf8");
    const lines = once.split("\n");
    assert.equal(lines.length, before.length + 1);
    const added = lines.filter((l) => !before.includes(l));
    assert.equal(added.length, 1);
    assert.match(added[0], ROW);
    assert.match(added[0], /\| demo-spec \| 1 \|/);
    const again = runScript("log-usage.mjs", [...args.slice(0, -1), "failed"]);
    assert.equal(again.status, 0);
    assert.match(again.out, /already logged/);
    assert.equal(readFileSync(file, "utf8"), once);
  });

  it("logs a successful PostTaskExec event from stdin with the spec slug and task id", () => {
    const file = tmpCopy();
    const r = runScript("log-usage.mjs", ["--event-stdin", "--file", file], {
      input: postTaskExec(),
    });
    assert.equal(r.status, 0, r.out);
    assert.match(
      readFileSync(file, "utf8"),
      /\| kiro-automation \| 8\.3 \| Checkpoint: run the ticket's Validation Gate end to end \| done \|/,
    );
  });

  it("leaves the file unchanged for a failed task or another event", () => {
    const file = tmpCopy();
    const before = readFileSync(file, "utf8");
    for (const input of [
      postTaskExec({ task_success: false }),
      postTaskExec({ hook_event_name: "PreTaskExec", task_success: undefined }),
      JSON.stringify({ hook_event_name: "PostFileSave", file_path: "/x" }),
    ]) {
      const r = runScript("log-usage.mjs", ["--event-stdin", "--file", file], { input });
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /skipped/);
    }
    assert.equal(readFileSync(file, "utf8"), before);
  });

  it("exits 2 without writing on a missing flag, bad date, bad event or missing table", () => {
    const file = tmpCopy();
    const before = readFileSync(file, "utf8");
    assert.equal(
      runScript("log-usage.mjs", ["--file", file, "--spec", "s", "--task", "1"]).status,
      2,
    );
    assert.equal(
      runScript("log-usage.mjs", [
        "--file",
        file,
        "--spec",
        "s",
        "--task",
        "1",
        "--outcome",
        "done",
        "--date",
        "1 Dec",
      ]).status,
      2,
    );
    assert.equal(
      runScript("log-usage.mjs", ["--event-stdin", "--file", file], { input: "{" }).status,
      2,
    );
    assert.equal(readFileSync(file, "utf8"), before);
    const bare = join(mkdtempSync(join(tmpdir(), "ku-")), "bare.md");
    writeFileSync(bare, "# Kiro usage log\n");
    assert.equal(
      runScript("log-usage.mjs", [
        "--file",
        bare,
        "--spec",
        "s",
        "--task",
        "1",
        "--outcome",
        "done",
      ]).status,
      2,
    );
  });

  it("splits Kiro task names and derives the spec slug", () => {
    assert.deepEqual(splitTaskName("1. Write it"), { task: "1", title: "Write it" });
    assert.deepEqual(splitTaskName("2.10 Sub task"), { task: "2.10", title: "Sub task" });
    assert.deepEqual(splitTaskName("Unnumbered"), { task: "Unnumbered", title: "" });
    assert.equal(entryFromEvent(JSON.parse(postTaskExec())).spec, "kiro-automation");
  });

  it("P4: one correct row is inserted, other rows unchanged, and a repeat is identical", () => {
    const cellText = fc
      .stringMatching(/^[A-Za-z0-9][A-Za-z0-9 .|-]{0,12}$/)
      .map((s) => s.trim() || "x");
    const entry = fc.record({
      date: fc.constantFrom("2026-12-01", "2027-01-15"),
      spec: fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/),
      task: fc.stringMatching(/^[1-9](\.[1-9])?$/),
      title: cellText,
      outcome: fc.constantFrom("done", "failed"),
    });
    const log = fc.uniqueArray(entry, {
      maxLength: 20,
      selector: (e) => `${e.spec}\u0000${e.task}`,
    });
    fc.assert(
      // `reuse` >= 0 repeats an existing (spec, task) pair with a fresh date, title and outcome.
      fc.property(
        log,
        entry,
        fc.integer({ min: -1, max: 19 }),
        fc.boolean(),
        (rows, fresh, reuse, trailing) => {
          const old = reuse >= 0 && rows.length > 0 ? rows[reuse % rows.length] : undefined;
          const e = old === undefined ? fresh : { ...fresh, spec: old.spec, task: old.task };
          const text = [
            "# Kiro usage log",
            "",
            SECTION,
            "",
            HEADER,
            "|---|---|---|---|---|",
            ...rows.map(formatRow),
            "",
            "## Kiro actions by ticket",
            "",
            "| Date | Ticket |",
            trailing ? "" : "|---|---|",
          ].join("\n");
          const once = insertRow(text, e);
          const present = rows.some((r) => r.spec === e.spec && r.task === e.task);
          const before = text.split("\n");
          const after = once.split("\n");
          if (present) assert.equal(once, text);
          else {
            assert.equal(after.length, before.length + 1);
            const at = 6 + rows.length; // right after the last existing row
            assert.equal(after[at], formatRow(e));
            assert.match(after[at], ROW);
            assert.deepEqual([...after.slice(0, at), ...after.slice(at + 1)], before);
          }
          assert.equal(insertRow(once, e), once);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
