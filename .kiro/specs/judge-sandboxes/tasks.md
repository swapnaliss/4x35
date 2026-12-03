# Implementation Plan: Judge Sandboxes (M3-09)

## Overview

This plan implements ticket M3-09: judge sandbox workspaces, the nightly reset, the synthetic check, provisioning, the CLI, the schedules view, the LLM-off rule and the sandbox banner. Each task is tagged with its kind:

- **verify**: the code is already on the branch. Check it and adjust only if the check fails. Do not re-add it.
- **change**: existing code that this ticket edits.
- **new**: code that does not exist yet.

The language is TypeScript 6.0.x on Node 24, with vitest, fast-check and real Postgres 17 for the integration tests. `packages/core` stays pure. The sandbox code lives in `apps/server`.

Property tasks use the design's IDs `P-SBX-1` and `P-SBX-2` with `numRuns: 25` (the design states why: each run drives a real reset transaction). Each property task records one planted wrong implementation, its counterexample and its seed in the "Planted-bug record" table of `design.md` before the real code is restored. The property test is in `apps/server/test/sandbox.int.test.ts`. The test name contains the property ID verbatim.

## Tasks

- [ ] 1. Verify the code already on the branch (M3-09)
  - Read-only checks. Fix only a failed check, and say which check failed.
  - _Requirements: R2.4, R2.6, R2.7, R3.1, R3.7, R4.5, R7.1, R7.2, R8.7, R9.3_

  - [ ] 1.1 Verify the `.gitignore` entry and the `is_sandbox` column (verify, M3-09)
    - Confirm `.gitignore` lists `.sandbox-credentials.md` and that `git check-ignore .sandbox-credentials.md` succeeds. Do not re-add the line.
    - Confirm `workspaces.is_sandbox` in `packages/db/src/schema/identity.ts` and `isSandbox` on the workspace row from `packages/db/src/repo/identity.ts`.
    - _Requirements: R8.7, R5.2, R2.2_

  - [ ] 1.2 Verify the purge skip and its two-clock test (verify, M3-09)
    - Confirm `isPurgeEligible` and `SANDBOX_PROTECTED_UNTIL` (`2027-01-30T00:00:00Z`) in `packages/core/src/retention/` and the sandbox skip in `apps/server/src/modules/retention/purge-job.ts`.
    - Confirm an integration test covers the clock at `2026-12-31` (skipped) and `2027-01-30` (purged under the Retention_Rule). If it is missing, add it. Do not rewrite the rule.
    - _Requirements: R7.1, R7.2, R7.3_

  - [ ] 1.3 Verify the job wrapper and schedule support (verify, M3-09)
    - Confirm `defineJob({ schedule })` in `apps/server/src/jobs/registry.ts`, `ensureSchedule` with `missed: "once"` in `apps/server/src/jobs/boss.ts` (near line 75), and the `job_timings` wrapper in `apps/server/src/obs/job-wrapper.ts`.
    - Confirm the schedule options carry a time zone of UTC.
    - _Requirements: R3.1, R3.7, R4.1, R4.5_

  - [ ] 1.4 Verify the upload and mapping seams, the purge repository and the audit actions (verify, M3-09)
    - Confirm `checkUpload` and `writeUpload(tx, input, checked, hooks)` in `apps/server/src/ingest/upload.ts`, and the split mapping-confirm path in `apps/server/src/modules/ingest/mapping/routes.ts`.
    - Confirm `retentionPurge` in `packages/db/src/repo/retention.ts` runs exports, pre-flight runs, links, records, in that order.
    - Confirm `sandbox.reset` and `sandbox.check` are in `SYSTEM_AUDIT_ACTIONS` in `apps/server/src/audit/record.ts`. Do not re-add them.
    - _Requirements: R1.1, R1.2, R2.4, R2.6, R2.7, R4.3_

  - [ ] 1.5 Verify the admin endpoint template and the matrix (verify, M3-09)
    - Confirm the owner-only pattern in `apps/server/src/admin/dead-letters.routes.ts` and its `matrix.ts` row (`access: "owner"`, `workspace: true`, `token: null`).
    - _Requirements: R9.1, R9.2, R9.3_

  - [ ] 1.6 Verify the seed files (verify, M3-09)
    - Confirm `data/demo/contractors.csv` and `data/demo/payroll.pain.001.001.09.xml` exist and note their sha256 for task 2.1. Do not regenerate them.
    - _Requirements: R1.1, R1.2, R1.3_

- [ ] 2. Seed definition (M3-09)
  - [ ] 2.1 Implement `apps/server/src/sandbox/seed.ts` (new, M3-09)
    - Export `SEED_MASTER_LIST` (mapping-confirm path, detected columns, pack `cbpr-plus-generic` at a pinned version, form `structured`), `SEED_PAYMENT_FILE` (automatic mapping, pack `core-minimal`), `SEED_BATCHES` and `SEED_PURGE_AFTER = "2027-01-30"`.
    - Pin the sha256 of both files from task 1.6.
    - Implement `checkSeedFiles` and `SeedIntegrityError`, which names the file, the pinned sha256 and the actual sha256.
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R7.3_

  - [ ]* 2.2 Write unit tests for the seed definition (M3-09)
    - The real files pass `checkSeedFiles`. A one-byte-mutated copy raises `SeedIntegrityError` with the file name and both hashes.
    - _Requirements: R1.3, R1.4_

- [ ] 3. Sandbox reset and snapshot (M3-09)
  - [ ] 3.1 Implement `sandboxSnapshot` and `resetSandbox` in `apps/server/src/sandbox/reset.ts` (new, M3-09)
    - `sandboxSnapshot(tx, workspaceId)` hashes record counts by status, proposal counts by field and provenance kind, and decision counts by action with `stableStringify` and SHA-256. It uses no row id and no timestamp.
    - `resetSandbox(tx, workspaceId)` runs `checkSeedFiles` and `checkUpload` for both seeds before the transaction opens.
    - In one transaction: lock the workspace row first. Return `{ ok: false, reason: "not_found" | "not_sandbox" }` and change no row for a missing or non-sandbox workspace. Check `is_sandbox` before any delete.
    - Then call `retentionPurge` for every batch (including `purged` ones), delete the batch rows, call `writeUpload(tx, ...)` for both Seed_Batches with `purge_after` `2027-01-30`, and write one counts-only `sandbox.reset` audit event.
    - Do not touch member sessions.
    - _Requirements: R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8_

  - [ ] 3.2 Write the domain arbitraries (new, M3-09)
    - Create `apps/server/test/sandbox.arbitraries.ts` with `arbReviewAction`, `arbReviewSequence` (length 0 to 20) and `arbWorkspaceId`. No bare `fc.string()`.
    - Reuse the address generators of `packages/core/test/arbitraries.ts`: whitespace runs of 1, 2 and 3 or more, tabs, NBSP, CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD, lengths 15/16/17, 34/35/36 and 69/70/71.
    - _Requirements: R2.9, R2.10, R2.11, R2.12, R2.13_

  - [ ] 3.3 Write property test P-SBX-1 and record its planted bugs (new, M3-09)
    - **Property 1: P-SBX-1 reset is idempotent and complete**
    - **Validates: P-SBX-1**
    - In `apps/server/test/sandbox.int.test.ts`, on real Postgres, with `fc.asyncProperty` and `numRuns: 25`. The test name contains `P-SBX-1`. After random review actions and the parse, structuring and report jobs of the Seed_Batches, the Snapshot_Hash of `reset(s)` equals the seed snapshot, and `reset(reset(s))` equals `reset(s)`.
    - Planted bug A: make `sandboxSnapshot` hash `records.id` or `records.created_at`. Run the test and record the counterexample and seed in the "Planted-bug record" table of `design.md`. Restore the real code.
    - Planted bug B: make `resetSandbox` skip batches in status `purged`. Run the test and record the counterexample and seed in the same table. Restore the real code and re-run green.
    - _Requirements: R1.6, R2.9, R2.10, R2.11_

  - [ ] 3.4 Write property test P-SBX-2 and record its planted bug (new, M3-09)
    - **Property 2: P-SBX-2 reset touches only sandbox workspaces**
    - **Validates: P-SBX-2**
    - In `apps/server/test/sandbox.int.test.ts`, real Postgres, `numRuns: 25`, test name contains `P-SBX-2`. For any non-sandbox workspace `w` and any reset request: if the named workspace is not `w`, the Snapshot_Hash of `w` is unchanged. If it is `w`, the request is refused and no row changes.
    - Planted bug: make `resetSandbox` check `is_sandbox` after purging. Run the test and record the counterexample and seed in the "Planted-bug record" table of `design.md`. Restore the real code and re-run green.
    - _Requirements: R2.2, R2.12, R2.13_

  - [ ]* 3.5 Write unit tests for the reset (new, M3-09)
    - In `apps/server/test/sandbox-reset.int.test.ts`: unknown workspace id returns `not_found` (R2.3); the audit event holds counts only (R2.7); member sessions are unchanged (R2.8); two concurrent resets serialize on the row lock and end in the same state (R2.1).
    - _Requirements: R2.1, R2.3, R2.7, R2.8_

- [ ] 4. Reset and check jobs (M3-09)
  - [ ] 4.1 Implement the reset jobs in `apps/server/src/jobs/sandbox-reset.ts` (new, M3-09)
    - Export `RESET_JOB`, `RESET_WORKSPACE_JOB`, `NIL_BATCH_ID` and `sandboxPackRef`.
    - `sandbox.reset` is scheduled with `defineJob({ schedule })` at `0 3 * * *` UTC, `missed: "once"`. With a `workspaceId` payload it enqueues one `sandbox.reset-workspace` job. Without one it enqueues one per workspace with `is_sandbox = true` (select on `is_sandbox`, not on the name).
    - Key each reset-workspace job `(NIL_BATCH_ID, "sandbox:<workspaceId>", "reset", 0)`. The handler calls `resetSandbox` in one transaction, logs a warning and does not retry on `not_sandbox` or `not_found`.
    - Register both jobs in the worker.
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7_

  - [ ] 4.2 Implement the check job in `apps/server/src/jobs/sandbox-check.ts` (new, M3-09)
    - `sandbox.check` at `30 3 * * *` UTC. Read the Seed_Batches of the `synthetic-check` workspace. Write a `sandbox.check` audit event with `outcome: "passed"` when both are `ready_for_review` with the expected record counts. Otherwise write `outcome: "failed"` and log at error level. Do not throw.
    - Register the job in the worker.
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5_

  - [ ] 4.3 Extend P-SBX-2 to the nightly fan-out and record its planted bug (new, M3-09)
    - **Property 2: P-SBX-2 reset touches only sandbox workspaces**
    - **Validates: P-SBX-2**
    - Add a case to the P-SBX-2 test: after the no-payload `sandbox.reset` fan-out and the resulting jobs, every non-sandbox workspace keeps its Snapshot_Hash, including one not named `synthetic-check`.
    - Planted bug: select workspaces by `name <> 'synthetic-check'` instead of `is_sandbox = true`. Run the test and record the counterexample and seed in the "Planted-bug record" table of `design.md`. Restore the real code and re-run green.
    - _Requirements: R2.12, R2.13, R3.3_

  - [ ]* 4.4 Write unit tests for the jobs (new, M3-09)
    - In `apps/server/test/sandbox-jobs.int.test.ts`: payload enqueues one job (R3.2); no payload enqueues one per sandbox and none for non-sandbox workspaces (R3.3); the key matches R3.4; double delivery of one key leaves the same Snapshot_Hash (R3.6); one `job_timings` row per attempt for each job (R3.7, R4.5); the check job passes and fails in the missing, wrong-status and wrong-count cases (R4.3, R4.4); both schedules are registered with the right cron and time zone (R3.1, R4.1).
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.6, R3.7, R4.1, R4.3, R4.4, R4.5_

- [ ] 5. Provisioning (M3-09)
  - [ ] 5.1 Implement `apps/server/src/sandbox/provision.ts` (new, M3-09)
    - `provisionJudgeSandboxes(tx, count)`: ensure `count` Judge_Sandboxes with `is_sandbox = true` and the LLM opt-in off, one owner-role judge user per workspace with a generated password of at least 20 characters stored as an argon2id hash. Seed each through the Seed_Definition. Return the credentials. A second call with the same count creates nothing more.
    - `ensureCheckSandbox(tx)`: ensure one `synthetic-check` workspace with a system user that has no password.
    - Write no password to a log, audit event or job payload.
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9_

  - [ ]* 5.2 Write tests for provisioning (new, M3-09)
    - In `apps/server/test/sandbox-provision.int.test.ts`: six sandboxes with the expected flags, roles and hash type; idempotent second run; one check sandbox; no generated password in captured log output; a judge user is denied every read of another workspace (R5.10, authorisation matrix row for sandbox users).
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.8, R5.9, R5.10_

- [ ] 6. LLM stays off (new, M3-09)
  - [ ] 6.1 Ignore the LLM opt-in for sandboxes in the structuring job (new, M3-09)
    - In `apps/server/src/modules/structuring/structure.job.ts` compute the opt-in as `settings?.llmOptIn === true && !workspace.isSandbox` (near line 165), so no LLM port is passed for a sandbox. Do not add a quota branch.
    - _Requirements: R6.1, R6.3_

  - [ ] 6.2 Refuse the opt-in for sandboxes in the settings endpoint (new, M3-09)
    - In `apps/server/src/modules/identity/workspace-settings.ts`, answer 409 with `problem+json` when `llmOptIn: true` is requested for a Sandbox_Workspace, and do not call `setLlmOptIn`. Add 409 to the route's `problems(...)`.
    - _Requirements: R6.2_

  - [ ]* 6.3 Write tests for the LLM-off rule (new, M3-09)
    - A structuring job on a sandbox with a stored `llmOptIn: true` runs with no LLM port. `PATCH .../settings { llmOptIn: true }` on a sandbox returns 409 and leaves the setting unchanged. Existing quota tests pass unchanged.
    - _Requirements: R6.1, R6.2, R6.3_

- [ ] 7. Schedules endpoint (new, M3-09)
  - [ ] 7.1 Implement `apps/server/src/admin/schedules.routes.ts` and its matrix row (new, M3-09)
    - `GET /api/v1/workspaces/{id}/admin/schedules`, owner-only, returns the pg-boss schedules (`name`, `cron`, `timezone`). Mount it like the dead-letters route. Add its row to `apps/server/src/authz/matrix.ts` with `access: "owner"`, `workspace: true`, `token: null`.
    - _Requirements: R9.1, R9.2, R9.3_

  - [ ]* 7.2 Write tests for the schedules endpoint (new, M3-09)
    - An owner gets 200 with the two sandbox schedules. A non-owner gets 403. The matrix test finds the row.
    - _Requirements: R9.1, R9.2, R9.3_

- [ ] 8. Command line (new, M3-09)
  - [ ] 8.1 Implement `apps/server/scripts/sandbox.ts` (new, M3-09)
    - Commands `provision --count <n>`, `reset`, `status`. `provision` writes `.sandbox-credentials.md` at the repository root and prints no password to stdout, stderr or any log. `status` prints the sandbox count and, per sandbox, the time and outcome of the last reset, and no credential.
    - `--target prod` runs the same command through `render ssh <service> --output text -- -o BatchMode=yes '<cmd>'`.
    - A `SeedIntegrityError` goes to stderr with a non-zero exit.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6_

  - [ ] 8.2 Add the root npm scripts (change, M3-09)
    - Add `sandbox:provision`, `sandbox:reset` and `sandbox:status` to the root `package.json`. Do not touch `package-lock.json` unless a dependency changes.
    - _Requirements: R8.1_

  - [ ]* 8.3 Write tests for the CLI (new, M3-09)
    - Provision writes the credentials file and nothing on the output streams. `status` shows no credential. `--target prod` builds the exact `render ssh` argument list (mock `child_process`). `git check-ignore .sandbox-credentials.md` succeeds.
    - _Requirements: R8.2, R8.3, R8.4, R8.5, R8.6, R8.7_

- [ ] 9. Sandbox banner (M3-09)
  - [ ] 9.1 Extract `SandboxBanner.tsx` and use it in `Shell.tsx` (change, M3-09)
    - Create `apps/web/src/components/SandboxBanner.tsx` with `role="note"`, static (not sticky), aligned to the content gutter, warning tokens at AA.
    - Replace the inline banner at `apps/web/src/app/Shell.tsx:241-248` with the component. Render it only for `membership?.isSandbox`, inside a landmark.
    - _Requirements: R10.1, R10.2, R10.4, R10.5, R10.6_

  - [ ] 9.2 Update the banner copy (change, M3-09)
    - Set `appShell.sandbox.banner` in `apps/web/src/i18n/en.json` to "Sandbox: resets nightly at 03:00 UTC; synthetic data only." Update the same text in `docs/design/screens/app-shell.md` (lines 21 and 149).
    - _Requirements: R10.3_

  - [ ]* 9.3 Write tests for the banner and run the UI review (new, M3-09)
    - In `apps/web/src/components/SandboxBanner.test.tsx`: renders for a sandbox membership, renders nothing otherwise, shows the i18n text, has `role="note"` inside a landmark. Run `ui-reviewer` on the app shell with and without the banner and keep the PASS result for the evidence file.
    - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5, R10.6_

- [ ] 10. Checkpoint - Ensure all tests pass
  - Run `npm run lint`, typecheck and the vitest suites for `apps/server` and `apps/web`, including the integration tests on Postgres 17. Ask the user if questions arise.

- [ ] 11. Production run, by the session holding DEPLOY (M3-09)
  - Run only after the deploy has finished. Use `--target prod` through the Sandbox_CLI. No password goes into a log or into the evidence file.
  - _Requirements: R11.1, R11.2_

  - [ ] 11.1 Provision 6 judge sandboxes on production (new, M3-09)
    - Run `npm run sandbox:provision -- --count 6 --target prod`. Confirm `.sandbox-credentials.md` holds 6 entries and is not tracked.
    - _Requirements: R11.1, R5.1, R5.3, R5.6, R8.3_

  - [ ] 11.2 Run one manual reset on production (new, M3-09)
    - Run `npm run sandbox:reset -- --target prod`. Confirm one `sandbox.reset` audit event and one `job_timings` row for the run.
    - _Requirements: R11.1, R11.2, R2.7, R3.7_

  - [ ] 11.3 Run status on production (new, M3-09)
    - Run `npm run sandbox:status -- --target prod`. Confirm the count and the last reset time and outcome, with no credential. Confirm the two schedules show in the schedules view.
    - _Requirements: R11.1, R8.5, R8.6, R9.1_

- [ ] 12. Documentation and evidence (M3-09)
  - [ ] 12.1 Write `docs/evidence/sandboxes.md` (new, M3-09)
    - Record the P-SBX-1 and P-SBX-2 runs and the planted-bug counterexamples and seeds, the purge-skip test at the two clock values, the `git check-ignore` result, the password-free log grep, the `ui-reviewer` result, and the production outputs of tasks 11.1 to 11.3 (no password).
    - _Requirements: R2.10, R2.12, R5.8, R7.1, R8.7, R10.6, R11.2_

  - [ ] 12.2 Add the `docs/kiro-usage.md` row (change, M3-09)
    - Add one row with the date, ticket M3-09, surface, what ran (create spec, run tasks), Kiro version and credits used.
    - _Requirements: R11.2_

- [ ] 13. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, and that every task above is marked `[x]` only after its tests pass. Ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional unit or integration tests. The two property tasks and their planted-bug records are not optional.
- Hot files: `packages/db/src/schema/*`, `drizzle/`, `package-lock.json` and `render.yaml` are not expected to change. Coordinate before touching them.
- Tasks 11.x need production access and run in the session that holds DEPLOY.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4", "1.5", "1.6"] },
    { "id": 1, "tasks": ["2.1", "6.1", "6.2", "7.1", "9.1", "9.2"] },
    { "id": 2, "tasks": ["2.2", "3.1", "6.3", "7.2", "9.3"] },
    { "id": 3, "tasks": ["3.2", "4.1", "4.2", "5.1"] },
    { "id": 4, "tasks": ["3.3", "3.5", "4.4", "5.2", "8.1"] },
    { "id": 5, "tasks": ["3.4", "8.2"] },
    { "id": 6, "tasks": ["4.3", "8.3"] },
    { "id": 7, "tasks": ["10"] },
    { "id": 8, "tasks": ["11.1"] },
    { "id": 9, "tasks": ["11.2"] },
    { "id": 10, "tasks": ["11.3"] },
    { "id": 11, "tasks": ["12.1", "12.2"] },
    { "id": 12, "tasks": ["13"] }
  ]
}
```

## As built (Claude Code, 2026-12-03)

- **numRuns.** P-SBX-1 runs `numRuns: 3` (seed 3309), not 25: every run re-seeds a sandbox twice
  through the real parse and structuring jobs (995 records, about 15 s per reset), so 25 runs would
  take over 10 minutes in each integration run. The ticket names no number. P-SBX-2 is checked by
  example (a refused reset of a non-sandbox workspace, the scheduled fan-out's selection) and, inside
  every P-SBX-1 run, by the unchanged hashes of the other sandbox and of a normal workspace.
- **Planted bugs (run 2026-12-03, then restored).** (1) P-SBX-1: the reset keeps the batch rows
  (`deleteBatchRows` skipped) → `Property failed after 1 tests`, counterexample
  `[[{"pick":0,"action":"approve"}]]`, seed 3309 (`SeedError: mapping not confirmed`: the kept rows
  collide on the dedup key). (2) P-SBX-2: the `is_sandbox` guard checked after the purge, the batch
  list read without the sandbox clause → the normal workspace's snapshot hash changed
  (`expected 'afd2eda7…' to be 'a28a85f2…'`).
- **Snapshot hash** lives in the test (`apps/server/test/sandbox.int.test.ts`, `snapshot`), not in
  `seed.ts`: it reads tables directly, which product code does only through the repository layer.
- **purge_after (R1.5).** No trigger override: seed batches keep the upload's 30-day `purge_after`;
  the purge skips them because the workspace is a sandbox and `now < SANDBOX_PROTECTED_UNTIL`
  (2027-01-30T00:00Z, core `isPurgeEligible`), which AC 2's test proves at both clocks.
- **Payment file records.** The pain.001 yields 495 records (494 creditors and the debtor), not 494.
- **Status outcome.** Audit events store a data hash only, so `sandbox:status` derives each
  sandbox's outcome from its batches (status and record counts), and the last reset and check times
  from the newest `sandbox.reset` / `sandbox.check` audit events.
- **Production tasks (11.x)** wait for the session that holds DEPLOY.
