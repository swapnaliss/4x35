# Implementation Plan: kiro-automation

## Overview

Ticket M3-05 delivers three `.kiro/hooks/` files, the `rulepack-author` custom agent, and the plain Node 24 ESM scripts in `scripts/kiro/` that back both the hooks and a shell. Properties P1 (hook validator), P2 (tokenizer parity), P-AUTH-1 (copied-text detection) and P4 (usage-log insertion/idempotence) are proved with fast-check under `node:test`. No implementation code is written in this task list.

Hot files (one ticket at a time): none of `packages/db/src/schema/*`, `drizzle/`, `packages/core/src/provenance.ts`, `packages/rulepacks/schema.ts`, `render.yaml`, `.github/workflows/*` or `package-lock.json` are touched by this ticket's scope. If a task finds it needs to touch one, stop and coordinate instead of editing it.

Tasks that write to the same file sit in different waves.

## Tasks

- [x] 1. Spec committed and format-valid (M3-05)
  - [x] 1.1 Validate and commit the spec
    - Run `validate_spec_format` on `requirements.md`, `design.md` and `tasks.md` and fix every error
    - Commit `.kiro/specs/kiro-automation/{requirements.md,design.md,tasks.md,.config.kiro}`
    - Log this session (create/refine) as a row in `docs/kiro-usage.md`
    - _Requirements: R8.1, R8.2_

- [x] 2. Hook validator (M3-05)
  - [x] 2.1 Implement `scripts/kiro/validate-hooks.mjs`
    - Pure `validateHookFile(path)` checking `version`, `hooks[].name/trigger/matcher/action/timeout/enabled` against the v1 shape and the recorded trigger set; a `main(dirPath)` CLI that validates every `*.json` under the given directory and exits 0 only if all pass
    - _Requirements: R1.2, R1.3_

  - [x] 2.2 [PBT] Write the P1 property test
    - `scripts/kiro/test/validate-hooks.property.test.mjs`, test name contains `P1`; `numRuns: 200`; arbitrary builds valid v1 hook JSON and single-field-broken mutations; asserts accept iff conforms, with a reported error on rejection
    - Record the planted bug (validator accepts any `trigger` string without checking the recorded set), its counterexample and seed in `docs/kiro-usage.md`, then restore the real check
    - **Validates: P1**
    - _Requirements: R1.2, R1.3_

  - [x] 2.3 Write `validate-hooks.test.mjs` unit tests and commit the three hook files
    - Unit tests: the three committed hook files validate; a hand-written malformed example is rejected with a listed reason
    - Create `.kiro/hooks/rulepack-saved.json`, `.kiro/hooks/core-saved.json`, `.kiro/hooks/spec-task-done.json` per `design.md`'s Components section (v1 shape, bare `node scripts/kiro/<script>.mjs` commands, no `{{filePath}}` interpolation)
    - Running `node scripts/kiro/validate-hooks.mjs .kiro/hooks` exits 0
    - _Requirements: R1.1, R1.4, R1.5, R1.6_

- [x] 3. Copied-text checker and its tokenizer (M3-05)
  - [x] 3.1 Implement `words` and `copiedRun` in `scripts/kiro/check-copied-text.mjs`
    - `words(text)`: NFKC-normalize, lowercase, split on anything not `\p{L}\p{N}`, drop empties — identical contract to `packages/rulepacks/test/no-copied-text.test.ts`
    - `copiedRun(note, capture, window = 12)`: first shared run of `window`-or-more consecutive words, or `undefined`
    - _Requirements: R5.2_

  - [x] 3.2 [PBT] Write the P2 property test
    - `scripts/kiro/test/check-copied-text.tokenizer.property.test.mjs`, test name contains `P2`; `numRuns: 200`; `wordTextArb` mixing CJK/Devanagari/Arabic/Cyrillic/Latin-with-diacritics, NFC/NFD forms, whitespace runs, tabs, non-breaking spaces; asserts output matches the reference `words()` in `no-copied-text.test.ts`
    - Record the planted bug (tokenizer splits on `/\s+/` instead of non-letter/digit runs), its counterexample and seed in `docs/kiro-usage.md`, then restore the real code
    - **Validates: P2**
    - _Requirements: R5.2_

  - [x] 3.3 [PBT] Write the P-AUTH-1 property test
    - `scripts/kiro/test/check-copied-text.property.test.mjs`, test name contains `P-AUTH-1`; `numRuns: 200`; `noteAndCaptureArb` builds planted-copy and no-overlap note/capture pairs from a shared word pool; asserts exit non-zero and a reported run iff a 12+-word shared run exists
    - Record the planted bug (`copiedRun` omits the NFKC normalization step), its counterexample and seed in `docs/kiro-usage.md`, then restore the real code
    - **Validates: P-AUTH-1**
    - _Requirements: R5.3, R5.4, R5.8_

  - [x] 3.4 Implement the `main()` CLI and fixtures, write unit tests
    - `main()`: `<packFile> [captureFile]`; loads the pack via `@4x35/rulepacks`'s `parsePack`/`refString`, resolves the capture (argument, or `docs/evidence/<bank>.txt`), skips with exit 0 when the capture file doesn't exist, else scans every rule's `note`
    - Author `scripts/kiro/test/fixtures/copied-pack.json` (valid, schema-conformant, one rule) and `scripts/kiro/test/fixtures/synthetic-capture.txt`, sharing a planted 12-plus-word run, both original to this project
    - `check-copied-text.test.mjs`: the fixture pair exits non-zero and names the run; every committed pack against its real evidence capture exits 0 when present, skip-message exit 0 when absent
    - _Requirements: R5.1, R5.5, R5.6, R5.7_

- [x] 4. Rulepack-saved and core-saved hooks (M3-05)
  - [x] 4.1 Implement `scripts/kiro/rulepack-saved.mjs`
    - `packIdFromPath(filePath)`; `checkPack(filePath, cwd)` running, in order, `npm run packs:check -w packages/rulepacks`, the pack's own vitest file, and `check-copied-text.mjs <filePath>`, fail-fast; `main()` reading stdin JSON (`file_path`) or falling back to `process.argv[2]`
    - _Requirements: R2.1, R2.2, R2.6_

  - [x] 4.2 Write `rulepack-saved.test.mjs`
    - A `file_path` outside `packages/rulepacks/packs/` exits 0 doing nothing; stdin JSON and a CLI path argument for the same pack trigger the identical check sequence (mocked `checkPack`); a planted invalid pack in a temp copy of the tree makes the script exit non-zero; the script exits 0 on the committed tree
    - _Requirements: R2.3, R2.4, R2.5, R2.6_

  - [x] 4.3 Implement `scripts/kiro/core-saved.mjs` and write `core-saved.test.mjs`
    - `main()` spawns `npm run test:property -w packages/core` and relays its exit code, from stdin JSON or no argument at all
    - Tests: stdin and no-argument shell invocation both run the same command; a planted failing property test in a temp copy makes the script exit non-zero; the script exits 0 on the committed tree
    - _Requirements: R3.1, R3.2, R3.3, R3.4_

- [x] 5. Usage logger and the spec-task-done hook (M3-05)
  - [x] 5.1 Implement `scripts/kiro/log-usage.mjs`
    - Pure `specLabelFromPath`, `taskLabelFromTaskName`, `logUsage(fileContents, spec, task, outcome, date)` managing the `## Spec task log` markdown table: inserts exactly one row for a new `(spec, task)` pair, returns input unchanged when the pair already exists
    - CLI `main()`: `--file --spec --task --outcome [--date]`, writes only when the content changed; missing a required flag exits 1 without writing
    - _Requirements: R4.3, R4.6_

  - [x] 5.2 [PBT] Write the P4 property test
    - `scripts/kiro/test/log-usage.property.test.mjs`, test name contains `P4`; `numRuns: 200`; `usageLogArb` builds existing-log shapes (0–20 distinct-pair rows) plus a `(spec, task, outcome, date)` tuple; asserts exactly one correct row results, other rows are unchanged, and a second identical call returns the identical string (idempotence)
    - Record the planted bug (row-match compares the rendered table cell instead of the decoded spec/task values, so a different outcome/date on a repeat call wrongly appends a duplicate), its counterexample and seed in `docs/kiro-usage.md`, then restore the real code
    - **Validates: P4**
    - _Requirements: R4.4, R4.5, R4.7_

  - [x] 5.3 Implement the hook mode of `scripts/kiro/log-usage.mjs` (`--event-stdin`; as built, no separate `spec-task-done.mjs`: the ticket names `log-usage.mjs` as the hook's command) and write its unit tests
    - `extractTaskEvent(raw)` pulling `spec_name`/`task_name`/`task_success`, returning `null` on any missing/wrong-typed field; `main()` calling `logUsage` (imported, not spawned) only when `task_success` is `true`
    - Tests: `task_success: true` calls `logUsage` with the derived spec/task; `task_success: false` leaves a sample `docs/kiro-usage.md` byte-identical; a malformed event is a no-op, not a crash
    - _Requirements: R4.1, R4.2_

  - [x] 5.4 Write `log-usage.test.mjs` CLI-level unit tests
    - `--file`/`--spec`/`--task`/`--outcome` writes to the named file; a missing flag exits 1 without writing
    - _Requirements: R4.6_

- [x] 6. Rulepack-author custom agent (M3-05)
  - [x] 6.1 Author `.kiro/agents/rulepack-author.md`
    - Front matter and instructions declaring the two inputs (bank guide URL, retrieved capture path under `docs/evidence/`) and two outputs (a `Draft_Pack` JSON matching `packages/rulepacks/schema.ts`'s shape, and a pack test file following the existing per-pack convention in `packages/rulepacks/test/`)
    - Instructions forbid copying sentences, logos or tables; require paraphrasing every rule's rationale; require running `check-copied-text.mjs` on the agent's own draft before presenting it, revising on failure
    - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5_

- [ ] 7. Script test suite runs clean (M3-05)
  - [ ] 7.1 Run `node --test scripts/kiro/test/` and fix any failure
    - Confirm every script uses only Node 24 built-in modules (no new npm dependency)
    - _Requirements: R9.1, R9.2, R9.3_

- [ ] 8. Agent exercise and evidence (checkpoint) (M3-05)
  - [ ] 8.1 Exercise `rulepack-author` once in real Kiro
    - Run the agent on the source of one launch pack (for example Nordea); save the transcript and a draft-versus-committed comparison to `docs/evidence/kiro-agent/`
    - Run `check-copied-text.mjs` on the draft and confirm it exits 0
    - File any real gap the comparison reveals to `BL-01`
    - _Requirements: R7.1, R7.2, R7.3_

  - [ ] 8.2 Capture per-hook evidence and confirm the usage-log row
    - Save a screenshot or Kiro log excerpt for each of the three hooks firing in real Kiro to `docs/evidence/kiro-hooks/`
    - Confirm the `spec-task-done` hook's appended row is present in `docs/kiro-usage.md`
    - _Requirements: R7.4, R7.5_

  - [ ] 8.3 Checkpoint: run the ticket's Validation Gate end to end
    - `node scripts/kiro/validate-hooks.mjs .kiro/hooks`; `node --test scripts/kiro/test/`; `check-copied-text.mjs` over every committed pack; the fixture non-zero check; the `log-usage.mjs` idempotence shell check; `docs/evidence/kiro-hooks/` and `docs/evidence/kiro-agent/` present and non-empty; `./scripts/landing-checks.sh`
    - _Requirements: R1.4, R2.4, R2.5, R3.3, R4.5, R5.5, R5.6, R7.4, R7.5_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "5.1"] },
    { "id": 2, "tasks": ["2.2", "3.2", "3.3", "5.2"] },
    { "id": 3, "tasks": ["2.3", "3.4", "4.1", "4.3", "5.3", "6.1"] },
    { "id": 4, "tasks": ["4.2", "5.4", "7.1"] },
    { "id": 5, "tasks": ["8.1", "8.2"] },
    { "id": 6, "tasks": ["8.3"] }
  ]
}
```

## Notes

- As built (M3-05): differences from the design (no `spec-task-done.mjs`, `--event-stdin`, capture resolution, exit codes, fixture names, one test file per script area) are listed in `design.md` § As-built notes.

- No implementation code is written by this task list's authoring step; tasks above are executed in later sessions.
- `numRuns: 200` for every property test, per `design.md`'s Test Configuration (the ticket names no number).
- Each `[PBT]` task records its planted bug's counterexample and seed in `docs/kiro-usage.md` before restoring the real implementation.
