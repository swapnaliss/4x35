# Implementation Plan: Pre-flight + red→green (M2-21)

## Overview

Ticket M2-21 checks a payment file transaction by transaction against a bank pack, before and after the approved master-list addresses are applied. Language is TypeScript, as the design names concrete TypeScript modules.

State of the repo when this plan was written (read from disk, nothing run):

- Present: `packages/core/src/preflight/{apply.ts,run.ts,index.ts}`, `packages/core/test/preflight/preflight.property.test.ts` (F1 to F3 with planted-bug tests), `drizzle/0012_preflight_jobs.sql` and its journal and snapshot, `preflightJobs` in `packages/db/src/schema/preflight.ts`, `deletePreflightRuns` in `packages/db/src/repo/retention.ts` (deletes jobs too), the three Authz_Matrix rows in `apps/server/src/authz/matrix.ts`, the audit event names in `apps/server/src/audit/record.ts`, and `apps/server/src/modules/preflight/{routes,job,repository,service}.ts` registered in `apps/server/src/product.ts`.
- Absent: the web route `apps/web/src/routes/batches/$batchId/preflight.tsx`, the integration test `apps/server/test/integration/preflight.test.ts`, `apps/web/e2e/preflight.spec.ts`, the recorded counterexamples for F1 to F3, and a `docs/kiro-usage.md` row for M2-21.

Tasks for code that exists verify and complete it; they do not redo it. Items marked `[x]` are satisfied by files read on disk. Nothing was executed, so server code is `[ ]` until its tests pass.

## Tasks

- [ ] 1. Spec documents and ADR check (M2-21)
  - [x] 1.1 Confirm the spec files and ADR coverage
    - `requirements.md`, `design.md` and `.config.kiro` exist in `.kiro/specs/preflight/`.
    - No new architectural decision is introduced: ADR 0006 (jobs), 0008 (provenance), 0009 (element map), 0010 (byte splice), 0022 (link) and 0023 (retention) cover it. Write no new ADR.
    - _Requirements: R1.1_
  - [ ] 1.2 Run `validate_spec_format` on `tasks.md` and fix every error
    - _Requirements: R1.1_

- [ ] 2. Migration 0012, immutability and retention (M2-21)
  - [x] 2.1 Verify migration `drizzle/0012_preflight_jobs.sql`
    - Confirmed on disk: `preflight_jobs` with the R5.1 columns and the status CHECK, cascade on `batch_id`, trigger `preflight_runs_no_update` calling `immutable_statement()`, and `REVOKE UPDATE, TRUNCATE ON preflight_runs FROM fourx35_app`. It is in `drizzle/meta/_journal.json` (idx 12) with `0012_snapshot.json`.
    - _Requirements: R5.1, R5.2, R5.3_
  - [ ] 2.2 Extend `packages/db/test/schema.int.test.ts` for migration 0012
    - Assert `UPDATE preflight_runs` raises SQLSTATE P0001 and leaves the row unchanged, `UPDATE` and `TRUNCATE` are revoked for `fourx35_app`, and the `preflight_jobs` status CHECK rejects other values.
    - _Requirements: R5.2, R5.3, R5.4_
  - [x] 2.3 Verify retention deletes jobs with runs
    - Confirmed on disk: `deletePreflightRuns` in `packages/db/src/repo/retention.ts` deletes the batch's runs and its `preflight_jobs`; `apps/server/src/modules/retention/purge-job.ts` calls it.
    - _Requirements: R13.1_
  - [ ] 2.4 Extend `apps/server/test/integration/purge.test.ts` with a `preflight_jobs` row
    - Seed a job beside the existing run and assert the purge deletes both.
    - _Requirements: R13.1_

- [ ] 3. Core `apply.ts` and `run.ts` (M2-21)
  - [x] 3.1 Verify `buildAfter` in `packages/core/src/preflight/apply.ts`
    - Confirmed on disk: it places through `place`, returns `length.exceeded`-type placement findings without truncating, keeps the file's name, and imports no I/O. Do not rewrite.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6_
  - [x] 3.2 Verify `runPreflight` and `summarise` in `packages/core/src/preflight/run.ts`
    - Confirmed on disk: per-transaction parties without the initiating party, `before`/`after`, `statusOf`, context fields, deterministic ordering, `fixed` and `remaining`. Do not rewrite.
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.9, R3.10, R9.2, R9.3_
  - [ ] 3.3 Write example tests in `packages/core/test/preflight/preflight.test.ts`
    - Each not-applied reason of `buildAfter`, role scoping, status boundaries (one warn is amber, one reject among warns is red), `only` chunk filtering, the `TypeError` naming the Pack_Ref and version for an undeclared version, `summarise` arithmetic.
    - _Requirements: R2.3, R2.4, R3.2, R3.5, R3.8, R9.2, R9.3_
  - [ ] 3.4 Confirm `packages/core/test/purity.test.ts` covers `packages/core/src/preflight/`
    - Add the directory to its scan if missing.
    - _Requirements: R2.6, R3.10_

- [ ] 4. Property tests F1 to F3 and planted-bug evidence (M2-21)
  - [x] 4.1 Verify the F1 test
    - Confirmed on disk: test `F1: after differs from before only in the PstlAdr of linked, applied parties (1,000 runs)` with `numRuns: RUNS` (1000) and `F1 catches a planted bug` with seed 20261202.
    - **Validates: P1 (F1)**
    - _Requirements: R4.1, R4.5_
  - [x] 4.2 Verify the F2 test
    - Confirmed on disk: `F2: every applied address fits the element map and the XSD lengths (1,000 runs)` and its planted-bug test.
    - **Validates: P2 (F2)**
    - _Requirements: R4.2, R4.5_
  - [x] 4.3 Verify the F3 test
    - Confirmed on disk: `F3: the same file, links and pack version give the same results (1,000 runs)` and its planted-bug test.
    - **Validates: P3 (F3)**
    - _Requirements: R4.3, R4.5_
  - [ ] 4.4 Check the arbitraries against the steering
    - Confirm the shared generators give whitespace runs of 3 or more, tabs, non-breaking spaces, NFC and NFD, the five scripts, and lengths 15/16/17, 34/35/36, 69/70/71. Add what is missing to `packages/core/test/arbitraries.ts`.
    - _Requirements: R4.4_
  - [ ] 4.5 Record the F1 planted-bug evidence
    - Run the wrong implementation (a link applied whatever the master status), copy the counterexample and seed from `fc.check` into `design.md` "Planted bugs", then confirm the real code is restored and F1 passes.
    - **Validates: P1 (F1)**
    - _Requirements: R1.4_
  - [ ] 4.6 Record the F2 planted-bug evidence
    - Same procedure for the wrong implementation that skips `place()`.
    - **Validates: P2 (F2)**
    - _Requirements: R1.4_
  - [ ] 4.7 Record the F3 planted-bug evidence
    - Same procedure for the wrong implementation that returns results in input order.
    - **Validates: P3 (F3)**
    - _Requirements: R1.4_

- [ ] 5. Checkpoint - Ensure all tests pass
  - Run the core tests and the db tests once with `--run`. Ask the user if questions arise.
  - _Requirements: R1.3, R5.4_

- [ ] 6. Server module: routes, authz and problem types (M2-21)
  - [ ] 6.1 Verify `apps/server/src/modules/preflight/routes.ts` and `service.ts` against R6, R10, R11
    - Start returns 202 with a new job and 200 for a queued job on the same batch and pack, with no work in the request; 404, 422 `wrong_kind`, `pack_unknown`, `version_not_in_pack` and 409 `not_parsed` as `problem+json` under the Problem_Base; Runs returns the active job, summaries newest first, Offered_Packs with source and retrieved date, file facts and the failure reason; Run returns results, summary, findings and pack source; every account masked to the last 4 characters. Fix gaps only.
    - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R11.1, R11.2, R11.3, R11.4, R12.7_
  - [ ] 6.2 Verify `repository.ts` uses only the workspace-scoped repository layer
    - Confirm the three routes and the job read and write through `forWorkspace` and that a second run inserts a new `preflight_runs` row without updating earlier ones.
    - _Requirements: R5.5, R7.7, R12.5_
  - [x] 6.3 Verify the Authz_Matrix rows
    - Confirmed on disk in `apps/server/src/authz/matrix.ts`: Start is `reviewer`, workspace-scoped, token `records:edit`; Runs and Run are `reviewer`, workspace-scoped, token `records:read`.
    - _Requirements: R12.1, R12.2, R12.3_
  - [ ] 6.4 Extend `apps/server/test/authz-matrix.int.test.ts` for the three routes
    - Reviewer and owner sessions, scoped tokens, 403 for a wrong scope or a missing CSRF token on Start, 404 across workspaces.
    - _Requirements: R12.1, R12.2, R12.3, R12.4, R12.6_
  - [ ] 6.5 Add the three routes to the OpenAPI contract
    - Confirm `apps/server/test/openapi.contract.test.ts` passes with the preflight routes registered in `apps/server/src/product.ts`.
    - _Requirements: R12.7_

- [ ] 7. Job `preflight.run`: chunking and idempotency (M2-21)
  - [ ] 7.1 Verify `job.ts` chunking and key
    - At most 200 transactions per chunk, key `(batchId, <Pack_Ref>, preflight.<jobId>, chunk)`, chunk results written under the chunk number and added to `done_chunks`, a replay of a done chunk overwrites the same value and changes no other row, and a job with no Link_Run leaves `after` equal to `before`.
    - _Requirements: R7.1, R7.2, R7.3, R7.8_
  - [ ] 7.2 Verify the completion step
    - The chunk that completes the job inserts the Preflight_Run (results, Run_Summary with Pack_Ref, link counts, Xsd_Status, run findings, and the export-not-offered statement for `.12`), sets `run_id` and `status` `done`, writes `preflight.completed` and emits `PreflightCompleted`, all in one transaction. Failure after retries sets `failed` and `failure_reason`.
    - _Requirements: R7.4, R7.6, R9.1, R9.4, R9.5, R9.6_
  - [ ] 7.3 Verify the audit event carries ids and counts only
    - Check `preflight.completed` in `apps/server/src/audit/record.ts` and its call in `job.ts`: no address, name or account value.
    - _Requirements: R7.5_

- [ ] 8. Splice and XSD step (M2-21)
  - [ ] 8.1 Verify the in-memory After_File and XSD step in `job.ts`
    - For `.03` and `.09`, splice only the `PstlAdr` ranges of Linked_Applied_Parties with the Writer and validate with `validateXsd` without network; errors become run findings with Xsd_Status `invalid`; a missing XSD gives `xsd.unavailable` and `unavailable` and the run completes; no error gives `valid`; `.12` gives `not_run` and builds no file; no After_File bytes are stored.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7_

- [ ] 9. Checkpoint - Ensure all tests pass
  - Run the server unit tests and the job integration tests once with `--run`. Ask the user if questions arise.
  - _Requirements: R7.1, R8.1_

- [ ] 10. Web screen (M2-21)
  - [ ] 10.1 Add the `preflight.xsd.notRun` and `preflight.actions.exportDisabled` copy
    - Add both rows to the Copy table of `docs/design/screens/preflight.md`, then run `apps/web/scripts/sync-copy.mjs` to update `apps/web/src/i18n/en.json`. Do not hand-edit `en.json`.
    - _Requirements: R14.1, R14.11_
  - [ ] 10.2 Create `apps/web/src/routes/batches/$batchId/preflight.tsx` and register it in `apps/web/src/router.tsx`
    - Route `/w/:workspaceId/batches/:batchId/preflight`; pack picker of Offered_Packs with source and retrieved date; scope line "Checked against `<pack>@<version>`" with source popover; Before_After_Band summary; link panel with links to the links screen and the review queue; Transactions grid with columns Before, After, End-to-end id, Party, Country, Amount, Link, Findings; filter chips; expandable findings with rule, element and address before and after; signature warning; `data-testid="tx-row"` with `data-status-before` and `data-status-after`; "Go to export" disabled with a reason, and never offered for `.12`. Every visible text comes from `preflight.*` keys; no "will accept" or "will reject".
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R14.5, R14.6, R14.7, R14.8, R14.9, R14.10, R14.11, R17.2_
  - [ ] 10.3 Implement the states, polling and keyboard map
    - Progress panel with polling every 2 seconds while queued and no polling once done or failed, skeleton rows captioned "Checking transactions", empty state, error state with stored reason, trace id and "Run pre-flight again", XSD-invalid finding that does not mark a Transaction as pass, status by icon and text, and the Screen_Spec keyboard map.
    - _Requirements: R15.1, R15.2, R15.3, R15.4, R15.5, R15.6, R15.7, R15.8_
  - [ ] 10.4 Write component tests for the screen
    - Cover each state, the polling stop, the disabled export control, and the icon-and-text status labels.
    - _Requirements: R15.1, R15.2, R15.3, R15.4, R15.5, R15.7, R14.11_

- [ ] 11. Integration tests (M2-21)
  - [ ] 11.1 Create `apps/server/test/integration/preflight.test.ts`: demo run through the real routes and job
    - Ingest the synthetic demo `.09` payment file and master list, run the link job, approve matched records, then pre-flight against each launch pack that declares `.09` (and the `.03` file for packs that declare only `.03`). Each Transaction with an applied approved address is red before and green after, and the run counts equal the committed expected-counts table.
    - _Requirements: R3.1, R3.3, R3.5, R9.1, R9.2, R16.2, R16.7_
  - [ ] 11.2 Add the XSD and over-length cases
    - After_Files of the `.03` and `.09` fixtures validate with no error; a value one character over its element maximum yields a stored `length.exceeded` finding and no truncated value in the After_File.
    - _Requirements: R2.3, R8.1, R16.3, R16.4_
  - [ ] 11.3 Add the immutability and rerun cases
    - `UPDATE preflight_runs` through the repository connection raises an error and leaves the row unchanged; a second run for the same batch and pack gives two rows, the first unchanged.
    - _Requirements: R5.4, R5.5, R16.5, R16.6_
  - [ ] 11.4 Add the performance case
    - Pre-flight of 500 synthetic Transactions finishes in at most 10 seconds on the local stack; print the measured time.
    - _Requirements: R7.1, R16.1_
  - [ ] 11.5 Add the replay and no-Link_Run cases
    - A replayed chunk leaves one run and the same chunk results; a batch without a Link_Run gives `after` equal to `before`.
    - _Requirements: R7.3, R7.8_
  - [ ] 11.6 Add the wording gate
    - A test or script step that finds no "will accept" and no "will reject" in `apps/web/src` and `apps/server/src`.
    - _Requirements: R16.8_

- [ ] 12. End-to-end tests and review (M2-21)
  - [ ] 12.1 Create `apps/web/e2e/preflight.spec.ts`
    - Mirror `apps/web/e2e/links.spec.ts`. Cover loading, empty, in-progress, error and success states, a keyboard-only path, status read by accessible name (not colour), and axe WCAG 2.2 AA with zero violations on each state.
    - _Requirements: R15.7, R15.8, R15.9, R14.10_
  - [ ] 12.2 Capture screenshots at 375, 768 and 1440 pixels, light and dark, in every state
    - Write them to `.review/M2-21/` and run the `ui-reviewer` agent on them; fix findings until it returns PASS.
    - _Requirements: R15.10_

- [ ] 13. Handoff and usage log (M2-21)
  - [ ] 13.1 Confirm the handoff section of `design.md`
    - It publishes the Tx_Result shape, the Run_Summary shape, the `buildAfter` entry point and the red-to-green selectors, and matches the code as built.
    - _Requirements: R17.1, R17.2_
  - [ ] 13.2 Append the M2-21 row to `docs/kiro-usage.md`
    - Date, ticket M2-21, surface Spec, what ran, Kiro version, and credits from `/usage` before and after.
    - _Requirements: R1.2_

- [ ] 14. Final checkpoint - Ensure all tests pass
  - Run lint, typecheck and the full test set once with `--run`, then the e2e spec. Ask the user if questions arise.
  - _Requirements: R1.3, R16.1, R16.8_

## Notes

- `[x]` means the repo already satisfies the item, from reading files. Nothing was run while writing this plan.
- No requirement was added. Every item traces to an existing requirement.
- Open points in `design.md` (the MT101 wording conflict, the 500-transaction fixture source, `chunk_results` size, `RUNS` versus `NUM_RUNS`) need a human decision and are not tasks.
- `apps/server/src/audit/record.ts` lists `preflight.requested`, while `design.md` states that no `*.requested` event is written. Task 7.3 checks this and aligns the code or the design.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.3", "3.1", "3.2", "4.1", "4.2", "4.3", "6.3"] },
    { "id": 1, "tasks": ["1.2", "2.2", "3.3", "4.4", "6.1", "7.1"] },
    { "id": 2, "tasks": ["2.4", "3.4", "4.5", "6.2", "7.2", "10.1"] },
    { "id": 3, "tasks": ["4.6", "6.4", "7.3", "8.1"] },
    { "id": 4, "tasks": ["4.7", "6.5"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["10.2"] },
    { "id": 7, "tasks": ["10.3"] },
    { "id": 8, "tasks": ["10.4", "11.1"] },
    { "id": 9, "tasks": ["11.2"] },
    { "id": 10, "tasks": ["11.3"] },
    { "id": 11, "tasks": ["11.4"] },
    { "id": 12, "tasks": ["11.5"] },
    { "id": 13, "tasks": ["11.6"] },
    { "id": 14, "tasks": ["9"] },
    { "id": 15, "tasks": ["12.1"] },
    { "id": 16, "tasks": ["12.2"] },
    { "id": 17, "tasks": ["13.1"] },
    { "id": 18, "tasks": ["13.2"] },
    { "id": 19, "tasks": ["14"] }
  ]
}
```
