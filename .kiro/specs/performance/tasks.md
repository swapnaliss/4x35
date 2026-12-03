# Implementation Plan: Performance (M3-08)

## Overview

This plan builds the Load_Runner (`scripts/load/`), runs it once as a rehearsal against a resource-capped local container, then once against production, and records the evidence. The pure functions in `scripts/load/lib.mjs` come first because every scenario and every property test depends on them. Scenarios follow in the ticket's order, then the report writer wires them into `run.mjs`.

Each task states its dependencies. Tasks marked `BLOCKED (owner action)` cannot be completed by a coding agent. They wait for the owner. A task that is blocked is still listed so the dependency graph stays complete.

Design points that the tasks rely on:
- `packages/synth` already enforces the row cap, so task 2 verifies it and changes no code.
- No on-demand purge exists (design, "Cleanup"). Task 16 reports this and does not add an endpoint.
- A missed target is a finding. No task widens a timeout or lowers a threshold (R10.4).

## Tasks

- [ ] 1. Review this spec (M3-08)
  - Read `requirements.md` and `design.md` against the ticket `.github/plan/M3-08-load-test.md`.
  - Apply the two corrections that the design's "Reconciliation with requirements" section lists for R5.7 and R5.8 to `requirements.md`, and make no other change to requirements.
  - Confirm every scope item and acceptance criterion of the ticket maps to a requirement.
  - Depends on: none.
  - _Requirements: R5.7, R5.8, R10.8_

- [ ] 2. Verify the synthetic generator row cap (M3-08)
  - [ ] 2.1 Add a verification test for `packages/synth`
    - Do not change `packages/synth/src/generate.ts` or `cli.ts`. The design records that `MAX_ROWS = 20_000` already holds.
    - Test that `--rows` at the lower and upper bounds is accepted, and that values just outside the range exit non-zero with a message naming the range.
    - Test the id width at both sides of the 9,999 boundary.
    - Test that `--seed 42 --rows 500` is byte-identical to the Demo_Set in `data/demo/`.
    - Test that two runs with the same seed and row count are byte-identical.
    - If any check fails, stop and report it. A failing check means the design's claim is wrong and the design must be corrected first.
    - Depends on: 1.
    - _Requirements: R13.1, R13.2, R13.3, R13.4, R13.5, R13.6_

- [ ] 3. Build the runner library, login and pacing (M3-08)
  - [ ] 3.1 Create `scripts/load/lib.mjs` with the pure functions
    - Implement `percentile`, `summarize`, `assertDistinctSha256`, `accountThrottling`, `isS5Error`, `targetVerdict` and `summaryLine` exactly as the design's Components section specifies. No I/O, Node built-ins only.
    - Name the distinctness check P-LOAD-1 in its error text.
    - Depends on: 2.1.
    - _Requirements: R1.1, R3.2, R3.3, R3.4, R5.10, R10.2, R10.3_

  - [ ] 3.2 Add environment loading, health check and CLI flags
    - Implement `loadEnv()` so it reads `.env` from the repository root, validates the required variables for the chosen target, and prints no value.
    - Implement `health()` and the `--health` mode, which prints status only and exits non-zero when unhealthy.
    - Parse `--target`, `--quick`, `--out`, `--cleanup-check` and `--health` in `scripts/load/run.mjs`. Add a unit test for flag parsing and one that fails if any credential substring reaches `console.log` or `console.error`.
    - Depends on: 3.1.
    - _Requirements: R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R2.1, R2.2_

  - [ ] 3.3 Implement sign-in and 429 handling
    - Implement `createSessions` so one sign-in creates one Session, and the run signs in only as many Sessions as it needs, inside the sign-in limit.
    - Implement `requestWithThrottleWait`, which waits `Retry-After`, repeats the request, counts the 429 and includes the wait in the elapsed time. Add the non-waiting variant that S5 uses.
    - Never request a rate-limit exemption. Sessions of one user share that user's buckets.
    - Depends on: 3.2.
    - _Requirements: R2.3, R2.9, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6_

  - [ ] 3.4 Implement the batch-list poll, synth spawn, hashing and batch recording
    - Implement `pollBatchesUntilReady`, which polls the batch list once per second for all tracked batches in one request, not once per batch.
    - Implement `spawnSynth` and `sha256File`.
    - Implement `recordBatch`, which appends the batch id to `.review/M3-08/run-<id>.json` before the next request is sent.
    - Depends on: 3.3.
    - _Requirements: R3.1, R3.5, R3.6, R5.7, R11.1_

- [ ] 4. Implement S1: distinct 500-row uploads (M3-08)
  - Create `scripts/load/scenarios/s1.mjs`.
  - Generate every Load_File with its own seed, assert distinct sha256 values before any request, then upload, confirm the mapping, poll, and time from the upload request to the first poll that reports `ready_for_review`.
  - `--quick` runs the scenario once.
  - Depends on: 3.4.
  - _Requirements: R3.1, R3.2, R5.1, R5.7, R6.1, R6.6_

- [ ] 5. Implement S2: distinct 20,000-row uploads and dead letters (M3-08)
  - Create `scripts/load/scenarios/s2.mjs`, reusing the S1 upload and poll path.
  - After the batches finish or time out, read the dead-letter route and the per-batch job counts, and keep the two numbers under separate keys.
  - If the dead-letter route returns 403, fail with a message that names the owner-role precondition. Do not record zero.
  - Depends on: 4.
  - _Requirements: R5.2, R6.2, R7.3, R7.5_

- [ ] 6. Implement S3: review actions over concurrent sessions (M3-08)
  - Create `scripts/load/scenarios/s3.mjs`.
  - Run approve, edit, unknown and bulk approve through concurrent Sessions with the waiting 429 handler. Report the p95 that includes the waits and, beside it, the p95 without them.
  - Depends on: 4.
  - _Requirements: R4.2, R4.4, R5.3, R5.8, R6.3_

- [ ] 7. Implement S4: pre-flight of a 500-transaction pain.001.001.09 (M3-08)
  - Create `scripts/load/scenarios/s4.mjs`.
  - Generate a Preflight_File with a unique MsgId per iteration, start the pre-flight, poll the pre-flight run until `done`, and time from the start request to `done`.
  - Depends on: 4.
  - _Requirements: R5.4, R6.4_

- [ ] 8. Implement S5: concurrent virtual users (M3-08)
  - Create `scripts/load/scenarios/s5.mjs`.
  - Map Virtual_Users onto the existing Sessions, mix the S1, S3 and S4 operations at the derived launch rates, and keep think time as a named constant.
  - Use the non-waiting 429 handler and classify each request with `isS5Error`. Report the error rate and the p95 per endpoint.
  - Read the dead-letter list at the end and record both dead-letter sources.
  - `--quick` shortens the run to one cycle for one user.
  - Depends on: 5, 6, 7.
  - _Requirements: R4.3, R5.5, R7.1, R7.2, R7.3, R7.4, R7.6_

- [ ] 9. Implement S6: keyboard-only clear of 500 rows (M3-08)
  - Create `scripts/load/clear-500.spec.ts` as a Playwright spec with no `page.route` and no mocked response.
  - Bulk-approve the auto-approvable proposals, resolve the rest from a recorded decision table, and time from the first bulk-approve to the last resolution.
  - Record each Run_Batch it creates through `recordBatch`. Label the result "scripted, excludes human reading time".
  - Depends on: 4.
  - _Requirements: R2.9, R5.6, R5.9, R11.1_

- [ ] 10. Write the report and wire the runner (M3-08)
  - [ ] 10.1 Implement the report writer and scenario orchestration in `run.mjs`
    - Run the scenarios one at a time in the order S1 to S6.
    - Write `evals/reports/load.json` with the fields in the design's Data Models section. Keep `timeToClear500Rows` as its own key. Write no file content, address or credential.
    - Mark `--quick` output as a rehearsal. Record the commit SHA, date, instance size and the Run_Batch ids.
    - Refuse a production run unless a rehearsal at the same commit has completed.
    - Print the Summary_Line and exit non-zero if any target is missed. Never widen a threshold.
    - Always attempt cleanup of recorded batches when the run ends, pass or fail.
    - Depends on: 8, 9.
    - _Requirements: R1.3, R2.5, R2.7, R5.11, R6.5, R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R10.1, R10.4, R10.7, R11.2, R11.6_

- [ ] 11. Property tests for the pure functions (M3-08)
  - All tests live in `scripts/load/lib.test.ts` with `numRuns: 100` at least. Name each test with its property ID and add the tag `Feature: performance, Property N: <text>`.
  - Use domain generators from the design, not bare `fc.string()`.
  - For each property, first run the test against the planted bug named in the design and record the counterexample and seed in a comment block at the top of that test. Then restore the real implementation and confirm the test passes.
  - [ ] 11.1 Write property test P1: percentile is a nearest-rank order statistic
    - Planted bug: rounds the rank index instead of taking the ceiling.
    - **Validates: P1**
    - Depends on: 10.1.
    - _Requirements: R5.10, R6.1, R6.2, R6.3, R6.4_

  - [ ] 11.2 Write property test P2: summarize is permutation-invariant and consistent
    - Planted bug: computes p95 from the unsorted array.
    - **Validates: P2**
    - Depends on: 11.1.
    - _Requirements: R5.10, R8.2_

  - [ ] 11.3 Write property test P3: distinct sha256 assertion (P-LOAD-1)
    - Planted bug: compares adjacent entries only.
    - **Validates: P3**
    - Depends on: 11.2.
    - _Requirements: R3.2, R3.3, R3.4_

  - [ ] 11.4 Write property test P4: throttle accounting conserves counts and wait time
    - Planted bug: sums seconds instead of milliseconds.
    - **Validates: P4**
    - Depends on: 11.3.
    - _Requirements: R4.2, R4.4, R4.5_

  - [ ] 11.5 Write property test P5: S5 error classification
    - Planted bug: omits the 429 branch.
    - **Validates: P5**
    - Depends on: 11.4.
    - _Requirements: R4.3, R7.1_

  - [ ] 11.6 Write property test P6: target verdict matches the comparator
    - Planted bug: uses a strict comparison where the target allows equality.
    - **Validates: P6**
    - Depends on: 11.5.
    - _Requirements: R10.1, R10.2, R10.4_

  - [ ] 11.7 Write property test P7: summary line reports every target
    - Planted bug: rounds the measured number before printing it.
    - **Validates: P7**
    - Depends on: 11.6.
    - _Requirements: R8.7, R10.2, R10.3_

- [ ] 12. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Depends on: 11.7.

- [ ] 13. Local rehearsal under a resource cap (M3-08)
  - Start the image with `docker run --cpus 1 --memory 2g --memory-swap 2g` in `MODE=all` against `make up`, and run `node scripts/load/run.mjs --target local --quick`.
  - Sample container memory during the run. Confirm the output is marked as a rehearsal and no value from `.env` is printed.
  - Fix anything the rehearsal exposes in the runner. Report a defect found in the product path instead of working around it.
  - Depends on: 12.
  - _Requirements: R2.6, R2.7, R2.9, R8.8_

- [ ] 14. Production run (M3-08)
  - [ ] 14.1 BLOCKED (owner action): production credentials and run handshake
    - The owner must set `APP_BASE_URL`, `E2E_USER_EMAIL` and `E2E_USER_PASSWORD` in `.env`. They must confirm the E2E_User is an owner of the `e2e` workspace with the LLM step off.
    - The owner must confirm no deploy and no sandbox reset will run during the run window, and then give the go-ahead.
    - The coding agent verifies only that the variables exist, by `python3 scripts/check-prereqs.py --ticket M3-08`, and never reads a value.
    - Depends on: 13.
    - _Requirements: R1.5, R2.3, R2.4, R2.8_

  - [ ] 14.2 Run `node scripts/load/run.mjs --target prod --out evals/reports/load.json`
    - Start only after 14.1 is done. Do not edit a threshold after seeing a result.
    - Confirm the report passes the ticket's validation one-liner, then commit the report.
    - Depends on: 14.1.
    - _Requirements: R2.1, R2.2, R2.5, R6.5, R7.2, R7.4, R8.1, R10.7_

  - [ ] 14.3 BLOCKED (owner action): `BL-01` entries for any missed target
    - For each target the report marks missed, the owner decides between a small in-ticket fix and a backlog entry. A small fix inside the measured path means profile, fix and repeat 14.2.
    - Otherwise the owner logs the numbers and the owning ticket as a `BL-01` entry, and the link goes into the report's target entry.
    - If no target is missed, record that in the report's evidence note and close this task.
    - Depends on: 14.2.
    - _Requirements: R10.1, R10.5, R10.6_

- [ ] 15. Evidence document (M3-08)
  - [ ] 15.1 Write `docs/evidence/load-test.md`
    - State method, date, commit SHA, instance size, and numbers against the targets with the Summary_Line unchanged.
    - State that S6 is scripted and excludes human reading time, that Sessions of one user share its API and upload buckets, which tests ran with the LLM step off, and how the S5 launch rates were derived.
    - Give the M0-09 local baseline beside the matching production numbers.
    - Name the two dead-letter sources and say which is which.
    - Depends on: 14.3.
    - _Requirements: R4.7, R9.1, R9.4, R9.5, R9.6, R10.8_

  - [ ] 15.2 BLOCKED (owner action): Render memory and CPU graph screenshots
    - The owner takes the Render memory and CPU graphs for the run window by hand and saves them under `docs/evidence/load-test/`. The memory graph for S2 must show peak memory against the 2 GB limit. The runner holds no Render credential.
    - After the files exist, reference them from the evidence document.
    - Depends on: 15.1.
    - _Requirements: R9.2, R9.3_

- [ ] 16. Cleanup and post-run checks (M3-08)
  - [ ] 16.1 BLOCKED (owner action): decision on on-demand purge
    - No endpoint or job removes one batch on request. Retention purges 30 days after `purge_after` and leaves a tombstone. The owner must choose: accept a tombstone after the retention window, add a purge path under its own ticket, or revise the ticket's "none exist" criterion.
    - Until this is decided, record in the evidence document that the run's batches remain, and log a `BL-01` entry.
    - Depends on: 14.2.
    - _Requirements: R11.2, R11.5_

  - [ ] 16.2 Implement and run `--cleanup-check`
    - Implement the check so it reads the latest run log, asks the API about each recorded id, prints each status, and exits non-zero for any id that exists in a state other than a tombstone.
    - Run it against production, then run `make e2e-prod` and `node scripts/load/run.mjs --target prod --health`. Report exact results. If the cleanup check fails because of the open purge decision, report it as failed and do not weaken the check.
    - Leave every batch owned by the storyboard e2e unchanged.
    - Depends on: 15.2, 16.1.
    - _Requirements: R11.3, R11.4, R11.5, R12.1, R12.2, R12.3_

- [ ] 17. Usage log entry (M3-08)
  - Add a row to `docs/kiro-usage.md` for each spec action of this ticket, with date, ticket, surface, what ran, Kiro version and credits used.
  - Take credits from `/usage` before and after. If a figure is unavailable, write "not recorded", not an estimate.
  - Depends on: 16.2.
  - _Requirements: R10.8_

- [ ] 18. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Depends on: 17.

## Notes

- Dependencies are listed under each task and mirrored in the graph below.
- Tasks marked `BLOCKED (owner action)` wait for the owner. The graph orders them but an agent cannot finish them.
- Each property test records its planted-bug counterexample and seed before the real code is restored.
- Scenario modules, `lib.mjs`, `run.mjs` and `lib.test.ts` are each written in separate waves so no two tasks edit the same file at once.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["3.2"] },
    { "id": 4, "tasks": ["3.3"] },
    { "id": 5, "tasks": ["3.4"] },
    { "id": 6, "tasks": ["4"] },
    { "id": 7, "tasks": ["5", "6", "7", "9"] },
    { "id": 8, "tasks": ["8"] },
    { "id": 9, "tasks": ["10.1"] },
    { "id": 10, "tasks": ["11.1"] },
    { "id": 11, "tasks": ["11.2"] },
    { "id": 12, "tasks": ["11.3"] },
    { "id": 13, "tasks": ["11.4"] },
    { "id": 14, "tasks": ["11.5"] },
    { "id": 15, "tasks": ["11.6"] },
    { "id": 16, "tasks": ["11.7"] },
    { "id": 17, "tasks": ["12"] },
    { "id": 18, "tasks": ["13"] },
    { "id": 19, "tasks": ["14.1"] },
    { "id": 20, "tasks": ["14.2"] },
    { "id": 21, "tasks": ["14.3", "16.1"] },
    { "id": 22, "tasks": ["15.1"] },
    { "id": 23, "tasks": ["15.2"] },
    { "id": 24, "tasks": ["16.2"] },
    { "id": 25, "tasks": ["17"] },
    { "id": 26, "tasks": ["18"] }
  ]
}
```
