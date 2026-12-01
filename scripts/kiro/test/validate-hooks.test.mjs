/**
 * AC 1 (M3-05): each hook JSON validates against the recorded hook format. P1 (design.md): the
 * validator accepts exactly the documents that conform, and names the problem when it rejects one.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import fc from "fast-check";
import { REPO_ROOT } from "../lib.mjs";
import { hookFiles, TRIGGERS, validateFiles, validateHookDoc } from "../validate-hooks.mjs";
import { runScript } from "./helpers.mjs";

const NUM_RUNS = 200;
const valid = () => ({
  version: "v1",
  hooks: [
    {
      name: "rulepack-saved",
      trigger: "PostFileSave",
      matcher: "packages/rulepacks/packs/[^/]+/[^/]+\\.json$",
      action: { type: "command", command: "node scripts/kiro/rulepack-saved.mjs --event-stdin" },
      timeout: 300,
      enabled: true,
    },
  ],
});

describe("validate-hooks", () => {
  it("accepts the three committed hook files (exit 0)", () => {
    const files = hookFiles([join(REPO_ROOT, ".kiro/hooks")]);
    const names = files.map((f) => f.split("/").pop()).sort();
    assert.deepEqual(names, ["core-saved.json", "rulepack-saved.json", "spec-task-done.json"]);
    for (const r of validateFiles(files)) assert.deepEqual(r.errors, [], r.file);
    const cli = runScript("validate-hooks.mjs", [join(REPO_ROOT, ".kiro/hooks")]);
    assert.equal(cli.status, 0, cli.out);
    assert.match(cli.out, /3\/3 hook files valid/);
  });

  it("rejects each kind of malformed hook with a reason", () => {
    const cases = [
      [(d) => (d.version = "v2"), /version must be "v1"/],
      [(d) => (d.hooks = []), /non-empty array/],
      [(d) => (d.extra = 1), /unknown key "extra"/],
      [(d) => (d.hooks[0].trigger = "OnSave"), /not a recorded v1 trigger/],
      [(d) => (d.hooks[0].matcher = "("), /not a valid regular expression/],
      [(d) => (d.hooks[0].timeout = 0), /timeout must be a positive integer/],
      [(d) => (d.hooks[0].enabled = "yes"), /enabled must be a boolean/],
      [(d) => (d.hooks[0].action.type = "shell"), /action.type must be/],
      [(d) => (d.hooks[0].action.command = ""), /action.command must be a non-empty string/],
      [
        (d) => (d.hooks[0].action.command = "node scripts/kiro/rulepack-saved.mjs {{filePath}}"),
        /placeholder/,
      ],
      [
        (d) => (d.hooks[0].action.command = "node scripts/kiro/nope.mjs"),
        /nope.mjs does not exist/,
      ],
      [(d) => delete d.hooks[0].name, /name must be a non-empty string/],
    ];
    for (const [mutate, reason] of cases) {
      const d = valid();
      mutate(d);
      const errors = validateHookDoc(d);
      assert.ok(
        errors.some((e) => reason.test(e)),
        `${reason}: ${errors.join("; ")}`,
      );
    }
  });

  it("rejects a duplicate hook name across files and an invalid file from the CLI (exit 1)", () => {
    const dir = mkdtempSync(join(tmpdir(), "hooks-"));
    writeFileSync(join(dir, "a.json"), JSON.stringify(valid()));
    writeFileSync(join(dir, "b.json"), JSON.stringify(valid()));
    writeFileSync(join(dir, "c.json"), "{ not json");
    const r = runScript("validate-hooks.mjs", [dir]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /also used in a\.json/);
    assert.match(r.out, /c\.json: not valid JSON/);
  });

  it("P1: accepts exactly the conforming documents", () => {
    const triggers = [...TRIGGERS];
    const conformingHook = fc.record(
      {
        name: fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/),
        trigger: fc.constantFrom(...triggers),
        matcher: fc.constantFrom("\\.ts$", "packages/core/src/.+\\.ts$", ".*"),
        action: fc.oneof(
          fc.record({
            type: fc.constant("command"),
            command: fc.constantFrom("node scripts/kiro/core-saved.mjs --event-stdin", "echo ok"),
          }),
          fc.record({ type: fc.constant("agent"), prompt: fc.constantFrom("Review the change.") }),
        ),
        timeout: fc.integer({ min: 1, max: 3600 }),
        enabled: fc.boolean(),
      },
      { requiredKeys: ["name", "trigger", "action"] },
    );
    const doc = fc.record({
      version: fc.constant("v1"),
      hooks: fc.array(conformingHook, { minLength: 1, maxLength: 4 }),
    });
    // One single-field break, or none.
    const breakage = fc.constantFrom(
      null,
      ["version", "v0"],
      ["trigger", "NotATrigger"],
      ["matcher", "[unclosed"],
      ["timeout", -5],
      ["enabled", 1],
      ["actionType", "run"],
      ["command", "node x.mjs {{filePath}}"],
      ["extraKey", true],
    );
    fc.assert(
      fc.property(doc, breakage, (d, b) => {
        if (b !== null) {
          const [field, value] = b;
          const h = d.hooks[0];
          if (field === "version") d.version = value;
          else if (field === "actionType") h.action = { type: value, command: "echo" };
          else if (field === "command") h.action = { type: "command", command: value };
          else if (field === "extraKey") h.unexpected = value;
          else h[field] = value;
        }
        const errors = validateHookDoc(d);
        return b === null
          ? errors.length === 0
          : errors.length > 0 && errors.every((e) => e.length > 0);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
