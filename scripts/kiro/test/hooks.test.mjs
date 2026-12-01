/**
 * AC 2 (M3-05): each hook's script runs from a shell and exits 0 on the current tree, and non-zero
 * on a planted failure: an invalid pack in a temp copy (rulepack-saved), a failing property in a temp
 * copy of a core test (core-saved). Shell arguments and the stdin hook event take the same path.
 */
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { checkFile } from "../check-copied-text.mjs";
import { isCoreSource } from "../core-saved.mjs";
import { REPO_ROOT } from "../lib.mjs";
import { allPacks, packFromPath } from "../rulepack-saved.mjs";
import { repoCopy, runScript } from "./helpers.mjs";

const copies = [];
after(() => {
  for (const c of copies) rmSync(c, { recursive: true, force: true });
});

const event = (file) =>
  JSON.stringify({
    session_id: "sess_test",
    hook_event_name: "PostFileSave",
    cwd: REPO_ROOT,
    file_path: file,
  });

describe("rulepack-saved", () => {
  it("recognises pack files and nothing else", () => {
    const r = REPO_ROOT;
    assert.deepEqual(
      packFromPath(r, join(r, "packages/rulepacks/packs/cbpr-plus-generic/1.0.0.json")),
      {
        id: "cbpr-plus-generic",
        version: "1.0.0",
        rel: "packages/rulepacks/packs/cbpr-plus-generic/1.0.0.json",
      },
    );
    assert.equal(packFromPath(r, "packages/rulepacks/packs/_test/0.0.1.json")?.id, "_test");
    assert.equal(
      packFromPath(r, "packages/rulepacks/packs/cbpr-plus-generic/fixtures/forms.json"),
      undefined,
    );
    assert.equal(packFromPath(r, "packages/rulepacks/schema.ts"), undefined);
    assert.equal(packFromPath(r, "/elsewhere/packages/rulepacks/packs/a/1.0.0.json"), undefined);
    assert.ok(allPacks(r).length >= 1);
  });

  it("skips a saved file that is not a pack (shell and hook event alike)", () => {
    const file = "packages/rulepacks/packs/cbpr-plus-generic/fixtures/forms.json";
    const shell = runScript("rulepack-saved.mjs", [file]);
    const hook = runScript("rulepack-saved.mjs", ["--event-stdin"], {
      input: event(join(REPO_ROOT, file)),
    });
    assert.equal(shell.status, 0, shell.out);
    assert.equal(hook.status, 0, hook.out);
    assert.match(shell.out, /skipped/);
    assert.match(hook.out, /skipped/);
  });

  it("rejects an unreadable hook event with exit 2", () => {
    const r = runScript("rulepack-saved.mjs", ["--event-stdin"], { input: "not json" });
    assert.equal(r.status, 2, r.out);
  });

  const missing = allPacks(REPO_ROOT).flatMap((p) => checkFile(p.rel).missing);
  it("exits 0 on the current tree (every pack)", {
    skip:
      missing.length > 0 &&
      `guide captures not extracted (${missing.length} missing; run scripts/evidence-text.sh)`,
  }, () => {
    const r = runScript("rulepack-saved.mjs");
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /rulepack-saved: PASS/);
  });

  it("exits non-zero on an invalid pack in a temp copy, from a shell and from a hook event", () => {
    const root = repoCopy(["core", "rulepacks"]);
    copies.push(root);
    const rel = "packages/rulepacks/packs/_test/0.0.1.json";
    const pack = JSON.parse(readFileSync(join(root, rel), "utf8"));
    pack.rules[0].check = "not-a-check-in-the-vocabulary";
    writeFileSync(join(root, rel), JSON.stringify(pack, null, 2));

    const shell = runScript("rulepack-saved.mjs", [rel, "--root", root]);
    assert.notEqual(shell.status, 0, shell.out);
    assert.match(shell.out, /FAIL {2}_test@0\.0\.1 {2}pack\.unknown_check/);
    assert.doesNotMatch(shell.out, /FAIL {2}cbpr-plus-generic/); // only the planted pack is invalid
    assert.match(shell.out, /FAIL packs:check/);

    const hook = runScript("rulepack-saved.mjs", ["--event-stdin", "--root", root], {
      input: event(join(root, rel)),
    });
    assert.notEqual(hook.status, 0, hook.out);
    assert.match(hook.out, /FAIL packs:check/);
  });
});

describe("core-saved", () => {
  it("recognises core sources and nothing else", () => {
    assert.ok(isCoreSource(REPO_ROOT, join(REPO_ROOT, "packages/core/src/provenance.ts")));
    assert.ok(isCoreSource(REPO_ROOT, "packages/core/src/rules/x.ts"));
    assert.ok(!isCoreSource(REPO_ROOT, "packages/core/test/provenance.test.ts"));
    assert.ok(!isCoreSource(REPO_ROOT, "packages/rulepacks/src/index.ts"));
  });

  it("skips a saved file outside packages/core/src", () => {
    const r = runScript("core-saved.mjs", ["--event-stdin"], {
      input: event(join(REPO_ROOT, "packages/core/package.json")),
    });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /skipped/);
  });

  // The core property suite is the slow part, so each test runs it once: the current tree from a
  // shell here, the planted copy from a hook event below.
  it("exits 0 on the current tree from a shell", () => {
    const shell = runScript("core-saved.mjs");
    assert.equal(shell.status, 0, shell.out);
    assert.match(shell.out, /core-saved: PASS/);
  });

  it("exits non-zero on a failing property in a temp copy of a core test (hook event)", () => {
    const root = repoCopy(["core"]);
    copies.push(root);
    appendFileSync(
      join(root, "packages/core/test/smoke.prop.test.ts"),
      `
describe("planted failure (M3-05 hook test)", () => {
  it("every integer differs from 7", () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 20 }), (n) => n !== 7), { seed: 20261201 });
  });
});
`,
    );
    const r = runScript("core-saved.mjs", ["--event-stdin", "--root", root], {
      input: event(join(root, "packages/core/src/provenance.ts")),
    });
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /core-saved: FAIL/);
    assert.match(r.out, /planted failure/);
  });
});
