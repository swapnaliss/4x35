# Implementation Plan: Storyboard e2e (M2-26)

## Overview

One Playwright spec, `e2e/storyboard.spec.ts`, drives the deployed Render service through the four storyboard scenes from 0:35 to 2:10 with synthetic data in the `e2e` workspace. Small pure helpers live in `e2e/lib/` and carry the fast-check properties P1 to P8. No product code changes. The spec holds no `page.route` call. Every property test uses `numRuns: 100` (the design's floor), domain arbitraries and the boundary lengths from `iso20022-addresses.md`. Each property task also records one planted-bug implementation, its counterexample and its seed, in the task's notes before the real helper is restored.

Property tests are not marked optional: the specs steering requires each property to be proven against a planted bug.

## Tasks

- [ ] 1. Scaffold the e2e directory and the spec skeleton (M2-26)
  - Create `e2e/storyboard.spec.ts` as one `test.describe.serial` block with exactly four empty `test.step` calls named `"0:35-0:55 upload, pick the bank, health report"`, `"0:55-1:35 review queue and bulk approve"`, `"1:35-1:55 link and pre-flight the payment file"` and `"1:55-2:10 export and verify"`.
  - Add the header comment stating the run rule: CI runs `make e2e-prod` on main after deploy when the e2e secrets exist, and `/gate` runs it otherwise.
  - Create the empty `e2e/lib/` directory with a vitest include for `e2e/lib/*.test.ts`.
  - Add no step for 0:00-0:35, the Crew app clause or 2:10-3:00.
  - _Requirements: R2.6, R8.1, R8.2, R8.3, R10.3_

- [ ] 2. Pure helpers and their property tests (M2-26)
  - [ ] 2.1 Implement `validateEnv` and `parseHealthz` in `e2e/lib/env.ts` (M2-26)
    - `validateEnv` checks `APP_BASE_URL`, `E2E_USER_EMAIL`, `E2E_USER_PASSWORD` in that order and returns the first missing or empty name.
    - `parseHealthz` is total and returns `{healthy:true, sha}` or `{healthy:false}`.
    - Add example unit tests: each single-missing variable, one healthy body, one malformed body.
    - _Requirements: R1.5, R2.1, R2.2_

  - [ ] 2.2 Property test P1 env validation finds the first missing variable (M2-26)
    - Test name contains `P1`, in `e2e/lib/env.p1.test.ts`. `fc.record` over three optional fields including empty and whitespace-only strings. `numRuns: 100`.
    - Plant a bug (for example `validateEnv` treats an empty string as present). Record the counterexample and seed here, then restore the real code.
    - **Validates: P1**
    - _Requirements: R1.5_

  - [ ] 2.3 Property test P2 healthz parsing is total (M2-26)
    - Test name contains `P2`, in `e2e/lib/healthz.p2.test.ts`. `fc.oneof` of well-formed, partial and arbitrary JSON values including `null`. `numRuns: 100`.
    - Plant a bug (for example `parseHealthz` throws on `null`, or returns `healthy:true` with an empty `sha`). Record the counterexample and seed, then restore.
    - **Validates: P2**
    - _Requirements: R2.1, R2.2_

  - [ ] 2.4 Implement `generateRunId`, `appendRunColumn` and `suffixMsgId` in `e2e/lib/runid.ts` (M2-26)
    - `generateRunId` returns a lowercase alphanumeric, fixed-length token.
    - `appendRunColumn` returns new rows with a `run` column and does not mutate its input.
    - `suffixMsgId` splices the `MsgId` text by byte position, leaves every other byte unchanged and does not mutate its input.
    - Add example unit tests on the `contractors.csv` header and a `pain.001.001.09` `MsgId` fragment.
    - _Requirements: R3.1, R3.2, R3.3, R3.4_

  - [ ] 2.5 Property test P3 run IDs are distinct and safely shaped (M2-26)
    - Test name contains `P3`, in `e2e/lib/runid.p3.test.ts`. Sample at least 100 IDs per run. `numRuns: 100`.
    - Plant a bug (for example a constant or one-character ID). Record the counterexample and seed, then restore.
    - **Validates: P3**
    - _Requirements: R3.1_

  - [ ] 2.6 Property test P4 appending the run column preserves everything else (M2-26)
    - Test name contains `P4`, in `e2e/lib/append-run-column.p4.test.ts`. Domain arbitraries: CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD, whitespace runs of 3 or more, tabs, non-breaking spaces, lengths around 15/16/17 and 34/35/36. `numRuns: 100`.
    - Plant a bug (the design's example: drop the last row). Record the counterexample and seed, then restore.
    - **Validates: P4**
    - _Requirements: R3.2, R3.4_

  - [ ] 2.7 Property test P5 suffixing MsgId changes only MsgId (M2-26)
    - Test name contains `P5`, in `e2e/lib/suffix-msgid.p5.test.ts`. `MsgId` text from the same Unicode and boundary-length arbitraries inside a minimal well-formed envelope. `numRuns: 100`.
    - Plant a bug (for example the splice is off by one byte, or it trims surrounding whitespace). Record the counterexample and seed, then restore.
    - **Validates: P5**
    - _Requirements: R3.3, R3.4_

  - [ ] 2.8 Implement `isEveryTenth` and `hashMatches` in `e2e/lib/keys-and-hash.ts` (M2-26)
    - `isEveryTenth(i)` is `(i + 1) % 10 === 0`.
    - `hashMatches(buffer, expectedHex)` compares the sha256 hex of the buffer with the lowercased expected value.
    - Add example unit tests: index 8, 9 and 10; one known hash pair and one tampered pair.
    - _Requirements: R5.6, R7.3, R7.4_

  - [ ] 2.9 Property test P6 every-tenth selection is periodic (M2-26)
    - Test name contains `P6`, in `e2e/lib/every-tenth.p6.test.ts`. `fc.nat()` for the index. `numRuns: 100`.
    - Plant a bug (for example `i % 10 === 0`). Record the counterexample and seed, then restore.
    - **Validates: P6**
    - _Requirements: R5.6_

  - [ ] 2.10 Property test P8 sha256 comparison is byte-sensitive (M2-26)
    - Test name contains `P8`, in `e2e/lib/hash.p8.test.ts`. `fc.uint8Array()` and a `fc.nat()` mutation offset modulo length. `numRuns: 100`.
    - Plant a bug (the design's example: lowercase only the expected hex, not the computed one). Record the counterexample and seed, then restore.
    - **Validates: P8**
    - _Requirements: R7.3, R7.4_

- [ ] 3. Evidence writer (M2-26)
  - [ ] 3.1 Implement `buildEvidenceEntry`, `appendEntry` and the thin I/O shell in `e2e/lib/evidence.ts` (M2-26)
    - Define the `EvidenceEntry`, `EvidenceFile`, `PartialMeasurements` and `StepTiming` types from the design.
    - `buildEvidenceEntry` copies present fields, always sets `runId` and a `stepTimings` array, and sets `failingStep` only when given.
    - `appendEntry` returns `{runs:[...file.runs, entry]}` without mutating its input.
    - The shell reads or starts `docs/evidence/storyboard-run-<date>.json`, appends and writes it. It has no branching logic.
    - Add example unit tests: one complete entry, one entry with a `failingStep`.
    - _Requirements: R9.1, R9.2, R9.3, R9.4_

  - [ ] 3.2 Property test P7 evidence entries always have a valid, traceable shape (M2-26)
    - Test name contains `P7`, in `e2e/lib/evidence.p7.test.ts`. `fc.record` with optional fields for every `PartialMeasurements` key, `fc.option` for `failingStep`, arbitrary run IDs. `numRuns: 100`.
    - Plant a bug (for example `appendEntry` mutates `file.runs`, or `failingStep` is always present). Record the counterexample and seed, then restore.
    - **Validates: P7**
    - _Requirements: R9.1, R9.2, R9.3, R9.4_

- [ ] 4. Playwright config `e2e/playwright.config.ts` (M2-26)
  - Read `use.baseURL` from `APP_BASE_URL`.
  - One project `chrome` with `channel: "chrome"`, `fullyParallel: false`, one worker.
  - Set `use.trace: "on"`, `use.screenshot: "on"` and `outputDir` under `.review/M2-26/`.
  - Add a smoke unit test that the config exposes `baseURL` when `APP_BASE_URL` is set.
  - _Requirements: R1.1, R1.2, R1.3_

- [ ] 5. Makefile target `e2e-prod` (M2-26)
  - Add `e2e-prod` to `Makefile`: run `scripts/fetch-xsd.sh`, then `playwright test -c e2e/playwright.config.ts`.
  - Add the target to `.PHONY`.
  - _Requirements: R1.4_

- [ ] 6. Spec bootstrap: env guard, healthz, sign-in, run identity (M2-26)
  - In `test.beforeAll`, call `validateEnv` and fail naming the missing variable before any request.
  - Fetch `/healthz` from `APP_BASE_URL`, run `parseHealthz`, fail unless healthy, and keep `sha` in the measurements.
  - Sign in as the E2E_User and select the `e2e` workspace. Leave the LLM step off. Create records only in that workspace.
  - Generate the Run_ID. Build in-memory copies of `data/demo/contractors.csv` (with `appendRunColumn`) and `data/demo/payroll.pain.001.001.09.xml` (with `suffixMsgId`). Write nothing under `data/demo/`.
  - _Requirements: R1.5, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R3.1, R3.2, R3.3, R3.4_

- [ ] 7. Step 1: 0:35-0:55 upload, pick the bank, health report (M2-26)
  - Upload the Master_List through the Batches screen and accept the auto-detected mapping.
  - Assert the `run` column is mapped as "Not read".
  - Select `cbpr-plus-generic` at its latest version and the Structured target form.
  - Read before and after totals, review buckets and the per-country table from the screen and from the API. Fail naming any value that differs.
  - Record the values, the `<pack>@<version>` reference and the step wall time. Word every number as "checked against `<pack>@<version>`".
  - _Requirements: R3.5, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7_

- [ ] 8. Step 2: 0:55-1:35 review queue and bulk approve (M2-26)
  - Open `r0061` (kanji), `r0002` and `r0003` in the Review_Queue. Assert each proposed field has a `data-provenance` attribute.
  - Assert at least one field shows "Left empty" with "Not found in the input; not guessed".
  - Start the Clear_500_Time clock, bulk-approve with Shift+A then Shift+Enter, and record the bulk-approved count.
  - Clear the remaining proposals by keyboard: `a`, and `u` where `isEveryTenth` is true.
  - Stop the clock when the queue is empty. Record the Clear_500_Time in seconds and the count of records in each state.
  - If the time exceeds 10 minutes, record it with `clear500TargetMissed: true`, finish the run and report the miss as a BL-01 finding.
  - Change record state only through Review_Queue actions.
  - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10_

- [ ] 9. Step 3: 1:35-1:55 link and pre-flight the payment file (M2-26)
  - Upload the Payment_File and link it to this run's Master_List.
  - Resolve ambiguous matches with `1` and no-match results with `n`.
  - Run the Preflight_Run against the `nordea` pack at `1.1.0` (design: its MIG targets pain.001.001.09).
  - Read red and green counts before and after from the `preflight-change` element and from the API. Fail naming any count that differs.
  - Record the counts and `nordea@1.1.0`. Word the result as "checked against `<pack>@<version>`" and never say a bank accepts or rejects the file.
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9_

- [ ] 10. Step 4: 1:55-2:10 export and verify (M2-26)
  - Download the payment-file export (corrected pain.001 and Audit_Report) and the master-list export (corrected CSV and Audit_Report).
  - Compute each artefact's sha256 with `hashMatches` against the Audit_Report value. Fail naming the artefact on a mismatch.
  - Validate the corrected pain.001 against the XSD with `xmllint-wasm`.
  - Re-import the corrected CSV and assert the original columns hold unchanged values.
  - Add no Crew app check.
  - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7_

- [ ] 11. Wire the evidence writer into the spec (M2-26)
  - Accumulate `PartialMeasurements` and `StepTiming` across the four steps.
  - In `afterAll`, call `buildEvidenceEntry` with the Run_ID and the failing step name if any, then append to `docs/evidence/storyboard-run-<date>.json`.
  - State each "after" number as measured, with no pass claim. Keep the file free of any non-synthetic value.
  - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5, R9.6_

- [ ] 12. CI workflow conditional run (M2-26)
  - In `.github/workflows/ci.yml` (hot file, one ticket at a time), add a job on main after deploy that runs `make e2e-prod` when the e2e secrets are set and skips with a visible notice otherwise.
  - _Requirements: R10.1, R10.2_

- [ ] 13. Checkpoint - Ensure all tests pass
  - Run the vitest helper and property tests, `biome check` and `tsc --noEmit`. Confirm `! grep -n "page.route" e2e/storyboard.spec.ts`.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Production run 1 (M2-26)
  - Run `make e2e-prod` against the deployed main SHA with the e2e secrets set.
  - Confirm the Evidence_File gains one entry with the deployed SHA, measurements and no failing step.
  - _Requirements: R1.4, R2.1, R2.2, R9.1, R9.2_

- [ ] 15. Production run 2, repeatability (M2-26)
  - Run `make e2e-prod` again straight after run 1 and confirm it passes with a new Run_ID and a second entry beside the first.
  - _Requirements: R3.6, R9.1, R9.3_

- [ ] 16. File BL-01 findings (M2-26)
  - Edit BL-01 (7312356401 tracks the gold-row rejections) to list each product defect the runs surfaced, and the Clear_500_Time if over 10 minutes, each with a `blocker` comment on the owning ticket. Change no product code.
  - _Requirements: R5.9_

- [ ] 17. Log the Kiro actions (M2-26)
  - Add a row to `docs/kiro-usage.md` for this spec's creation and task runs: date, ticket M2-26, surface, what ran, Kiro version, credits.
  - _Requirements: R9.2_

- [ ] 18. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Property IDs P1 to P8 match the design's Properties 1 to 8.
- Tasks 14 to 17 act on production and on tracking documents. They need the e2e secrets and a human decision where noted.
- `.github/workflows/*` and `package-lock.json` are hot files: task 12 owns the workflow edit.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.4", "2.8", "3.1", "4", "5"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.5", "2.6", "2.7", "2.9", "2.10", "3.2"] },
    { "id": 3, "tasks": ["6"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10"] },
    { "id": 8, "tasks": ["11", "12"] },
    { "id": 9, "tasks": ["13"] },
    { "id": 10, "tasks": ["14"] },
    { "id": 11, "tasks": ["15"] },
    { "id": 12, "tasks": ["16"] },
    { "id": 13, "tasks": ["17"] },
    { "id": 14, "tasks": ["18"] }
  ]
}
```

## As-built note (Claude Code, M2-26)

- Built: tasks 1, 3–11 (one serial test in `e2e/storyboard.spec.ts`, helpers inline, evidence written by the spec), 14–17.
- Not built: task 2's property tests P1–P8 for the inline helpers (the owner asked for the minimum the ticket and gates require; the ticket has no property-test AC) and task 12 (CI workflow: the e2e credentials are not CI secrets, so per Scope 6 `/gate` runs `make e2e-prod`; `.github/workflows/*` is a hot file).
- The empty-field reason on production reads either "Not found in the input; not guessed." or "Nothing in the input could be placed in this field."; the spec accepts both with the "Left empty" badge.
- The health review buckets are `auto_approvable | needs_review | already_valid | reviewed | pending`; the bulk-approved count is read from the records list (`status = approved`).
