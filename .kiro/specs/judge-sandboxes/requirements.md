# Requirements Document

## Introduction

This is the spec of ticket M3-09, judge sandbox workspaces and the nightly reset. The rules require the app to stay testable until 29 Jan 2027. ADR 0013 gives each judge a sandbox workspace (cloned seed, nightly reset) with credentials in Devpost's private field. ADR 0023 exempts judge sandboxes from the 30-day purge until 29 Jan 2027. ADR 0015 requires a daily synthetic run of the core flow, which this ticket owns. The product stays invite-only: a judge signs in to their own sandbox, so one judge's edits never change what another judge sees. The seed is the synthetic demo set of M2-24 (`data/demo/`).

This spec covers the seed definition, the sandbox reset, provisioning, the two scheduled jobs, the LLM-off rule, the admin command line, the schedules admin view and the sandbox banner.

Out of scope: a no-login public demo mode, and email delivery of credentials.

Decisions taken before this spec and reflected as requirements: the seed batches, the reset steps, the job names and cron times, the CLI and its production target, the schedules view and the banner copy are fixed by the ticket owner and are not reopened here.

## Glossary

- **Sandbox_Workspace**: a workspace with `is_sandbox = true`.
- **Judge_Sandbox**: a Sandbox_Workspace created for one judge.
- **Check_Sandbox**: the Sandbox_Workspace named `synthetic-check`, which runs the Synthetic_Check.
- **Seed_Definition**: `apps/server/src/sandbox/seed.ts`. It names the seed files, their pinned sha256, the mapping, pack, pack version and form of each seed upload, and the Snapshot_Hash function.
- **Seed_Master_List**: `data/demo/contractors.csv`, uploaded as a master list.
- **Seed_Payment_File**: `data/demo/payroll.pain.001.001.09.xml`, uploaded as a payment file.
- **Seed_Batches**: the two batches created from the Seed_Master_List and the Seed_Payment_File.
- **Snapshot_Hash**: the function `sandboxSnapshot` that returns a content hash of the records, proposals and decision counts of a workspace. It uses no row ids and no timestamps.
- **Sandbox_Reset**: `resetSandbox(tx, workspaceId)` in `apps/server/src/sandbox/reset.ts`.
- **Sandbox_Provisioner**: `apps/server/src/sandbox/provision.ts`.
- **Sandbox_CLI**: `apps/server/scripts/sandbox.ts`, reached through the root npm scripts `sandbox:provision`, `sandbox:reset` and `sandbox:status`.
- **Reset_Job**: the pg-boss job `sandbox.reset`.
- **Reset_Workspace_Job**: the pg-boss job `sandbox.reset-workspace`.
- **Check_Job**: the pg-boss job `sandbox.check`.
- **Synthetic_Check**: the daily run of the core flow of ADR 0015 on the Check_Sandbox.
- **Job_Runner**: the `defineJob` wrapper of `apps/server/src/jobs/registry.ts` and the worker process of `apps/server/src/jobs/boss.ts`.
- **Job_Timings**: the `job_timings` table that the Job_Runner writes one row per attempt to.
- **Purge_Cascade**: the repository steps of `packages/db/src/repo/retention.ts` that delete exports, pre-flight runs, payment-file links and records of a batch, with proposals and decisions by cascade, as used by `apps/server/src/modules/retention/purge-job.ts`.
- **Purge_Job**: the job `retention.purge-batch`, with the Retention_Rule `isPurgeEligible` in `packages/core`.
- **Sandbox_Cutoff**: the constant `SANDBOX_PROTECTED_UNTIL`, the instant `2027-01-30T00:00:00Z`.
- **Audit_Log**: the `audit_events` table.
- **Credentials_File**: the local, gitignored file `.sandbox-credentials.md` at the repository root.
- **Schedules_Endpoint**: `GET /api/v1/workspaces/{id}/admin/schedules`.
- **Settings_Endpoint**: `PATCH /api/v1/workspaces/{id}/settings`.
- **Structuring_Job**: the pg-boss job that structures the records of a batch.
- **App_Shell**: `apps/web/src/app/Shell.tsx`.
- **Sandbox_Banner**: `apps/web/src/components/SandboxBanner.tsx`.
- **Sandbox_Membership**: a membership of the signed-in user whose workspace has `isSandbox` true.
- **Production_Operator**: the session that holds the DEPLOY resource.

## Requirements

### Requirement 1: Seed definition

**User Story:** As a judge, I want my sandbox to hold the synthetic demo set, so that I can run the storyboard end to end.

#### Acceptance Criteria

1. THE Seed_Definition SHALL name the Seed_Master_List with the mapping-confirm path, the detected columns, the pack `cbpr-plus-generic` at a pinned version and the form `structured`.
2. THE Seed_Definition SHALL name the Seed_Payment_File with automatic mapping and the pack `core-minimal`.
3. THE Seed_Definition SHALL pin the sha256 of the Seed_Master_List and of the Seed_Payment_File.
4. IF the sha256 of a seed file read from disk differs from its pinned value, THEN THE Seed_Definition SHALL fail with an error that names the file, the pinned sha256 and the actual sha256.
5. THE Seed_Definition SHALL set `purge_after` of each seed batch to `2027-01-30`.
6. THE Snapshot_Hash SHALL be computed from the records, proposals and decision counts of one workspace, and SHALL exclude row ids and timestamps.

### Requirement 2: Sandbox reset

**User Story:** As a judge, I want my sandbox returned to the seed state every night, so that I can start from a known state.

#### Acceptance Criteria

1. WHEN the Sandbox_Reset runs for a workspace, THE Sandbox_Reset SHALL lock the workspace row before any other step.
2. IF the workspace of a Sandbox_Reset request has `is_sandbox = false`, THEN THE Sandbox_Reset SHALL refuse the request and change no row of any workspace.
3. IF the workspace of a Sandbox_Reset request does not exist, THEN THE Sandbox_Reset SHALL refuse the request and change no row.
4. WHEN the Sandbox_Reset runs for a Sandbox_Workspace, THE Sandbox_Reset SHALL delete every batch of the workspace through the Purge_Cascade steps for exports, pre-flight runs, links and records, with proposals and decisions deleted by cascade.
5. WHEN the Sandbox_Reset has deleted the derived rows of a batch, THE Sandbox_Reset SHALL delete the batch row, including a batch row in status `purged`.
6. WHEN the Sandbox_Reset has deleted every batch, THE Sandbox_Reset SHALL write the Seed_Batches as uploads and enqueue their parse jobs in the same transaction.
7. WHEN the Sandbox_Reset completes, THE Sandbox_Reset SHALL write one `sandbox.reset` event to the Audit_Log that carries counts only.
8. THE Sandbox_Reset SHALL leave the sessions of the workspace members unchanged.
9. WHEN the parse, structuring and report jobs of the Seed_Batches have run to completion, THE Sandbox_Workspace SHALL have the same Snapshot_Hash as the seed snapshot.
10. FOR ALL Sandbox_Workspaces s, the Snapshot_Hash of `reset(reset(s))` SHALL equal the Snapshot_Hash of `reset(s)` (property P-SBX-1, idempotent and complete).
11. FOR ALL Sandbox_Workspaces s after random review actions, the Snapshot_Hash of `reset(s)` SHALL equal the Snapshot_Hash of the seed snapshot (property P-SBX-1).
12. FOR ALL workspaces w with `is_sandbox = false`, a Sandbox_Reset request for any workspace SHALL leave the Snapshot_Hash of w unchanged (property P-SBX-2).
13. FOR ALL non-Sandbox_Workspaces w, a Sandbox_Reset request for w SHALL change no row (property P-SBX-2).

### Requirement 3: Reset jobs

**User Story:** As the project owner, I want the reset to run every night without a person, so that each judge finds a fresh sandbox.

#### Acceptance Criteria

1. THE Reset_Job SHALL be scheduled with pg-boss at the cron `0 3 * * *` in the time zone UTC, with missed ticks run once.
2. WHEN the Reset_Job runs with a `workspaceId` payload, THE Reset_Job SHALL enqueue one Reset_Workspace_Job for that workspace.
3. WHEN the Reset_Job runs without a `workspaceId` payload, THE Reset_Job SHALL enqueue one Reset_Workspace_Job for each Sandbox_Workspace.
4. THE Reset_Job SHALL key each Reset_Workspace_Job as the nil batch id, the pack reference `sandbox:<workspaceId>`, the step `reset` and the chunk `0`.
5. WHEN a Reset_Workspace_Job runs, THE Reset_Workspace_Job SHALL call the Sandbox_Reset for its workspace in one transaction.
6. WHEN a Reset_Workspace_Job is delivered more than once for the same key, THE Reset_Workspace_Job SHALL leave the workspace with the same Snapshot_Hash as after one delivery.
7. WHEN the Job_Runner runs an attempt of the Reset_Job or the Reset_Workspace_Job, THE Job_Runner SHALL write one row to the Job_Timings.

### Requirement 4: Synthetic check

**User Story:** As the project owner, I want a daily check of the core flow, so that a broken sandbox is noticed before a judge finds it.

#### Acceptance Criteria

1. THE Check_Job SHALL be scheduled with pg-boss at the cron `30 3 * * *` in the time zone UTC.
2. WHEN the Check_Job runs, THE Check_Job SHALL read the Seed_Batches of the Check_Sandbox.
3. WHEN both Seed_Batches of the Check_Sandbox have reached the status `ready_for_review` and have the expected record counts, THE Check_Job SHALL write a `sandbox.check` event with the outcome `passed` to the Audit_Log.
4. IF a Seed_Batch of the Check_Sandbox is missing, is not in the status `ready_for_review`, or has an unexpected record count, THEN THE Check_Job SHALL write a `sandbox.check` event with the outcome `failed` to the Audit_Log and SHALL log an error.
5. WHEN the Job_Runner runs an attempt of the Check_Job, THE Job_Runner SHALL write one row to the Job_Timings.

### Requirement 5: Provisioning

**User Story:** As the project owner, I want to create the judge sandboxes with credentials in one command, so that I can paste them into Devpost's private field.

#### Acceptance Criteria

1. WHEN the Sandbox_Provisioner runs with a count n, THE Sandbox_Provisioner SHALL ensure that n Judge_Sandboxes exist.
2. WHEN the Sandbox_Provisioner creates a Judge_Sandbox, THE Sandbox_Provisioner SHALL set `is_sandbox = true` and the LLM opt-in to off.
3. WHEN the Sandbox_Provisioner creates a Judge_Sandbox, THE Sandbox_Provisioner SHALL create one judge user with the owner role in that workspace only.
4. THE Sandbox_Provisioner SHALL generate the password of each judge user with at least 20 characters and store it as an argon2id hash.
5. WHEN the Sandbox_Provisioner runs, THE Sandbox_Provisioner SHALL ensure that one Check_Sandbox exists, with a system user that has no password.
6. WHEN the Sandbox_Provisioner creates a Sandbox_Workspace, THE Sandbox_Provisioner SHALL seed the workspace through the Seed_Definition.
7. WHEN the Sandbox_Provisioner has created judge users, THE Sandbox_Provisioner SHALL return the credentials to its caller.
8. THE Sandbox_Provisioner SHALL write no generated password to any log, audit event or job payload.
9. WHEN the Sandbox_Provisioner runs again with the same count n, THE Sandbox_Provisioner SHALL create no additional Judge_Sandbox.
10. FOR ALL judge users u of a Judge_Sandbox, THE authorisation layer SHALL deny u every read of another workspace.

### Requirement 6: LLM stays off

**User Story:** As the project owner, I want judges to cause no LLM spend, so that the sandboxes cost nothing to leave open.

#### Acceptance Criteria

1. WHILE a workspace is a Sandbox_Workspace, THE Structuring_Job SHALL treat the workspace as not opted in to the LLM step.
2. IF a Settings_Endpoint request turns the LLM opt-in on for a Sandbox_Workspace, THEN THE Settings_Endpoint SHALL respond with status 409 and leave the setting unchanged.
3. WHILE a workspace is a Sandbox_Workspace, THE server SHALL apply the workspace quotas of ADR 0013 unchanged.

### Requirement 7: Retention protection

**User Story:** As the project owner, I want sandbox data kept until the end of the competition, so that judges can test until 29 Jan 2027.

#### Acceptance Criteria

1. WHILE `now` is earlier than the Sandbox_Cutoff, THE Purge_Job SHALL skip every batch of a Sandbox_Workspace.
2. WHEN `now` is at or after the Sandbox_Cutoff and the `purge_after` of a batch is earlier than `now`, THE Purge_Job SHALL purge a batch of a Sandbox_Workspace under the Retention_Rule.
3. THE Seed_Definition SHALL set `purge_after` of the Seed_Batches to `2027-01-30`.

### Requirement 8: Command line

**User Story:** As the project owner, I want one command line for sandbox operations, so that I can run them locally and on production the same way.

#### Acceptance Criteria

1. THE Sandbox_CLI SHALL provide the commands `provision --count <n>`, `reset` and `status`, reachable through the root npm scripts `sandbox:provision`, `sandbox:reset` and `sandbox:status`.
2. WHERE the option `--target prod` is given, THE Sandbox_CLI SHALL run the same command inside the Render service with `render ssh <service> --output text -- -o BatchMode=yes '<cmd>'`.
3. WHEN the command `provision` completes, THE Sandbox_CLI SHALL write the credentials to the Credentials_File.
4. THE Sandbox_CLI SHALL write no password to standard output, standard error or any log.
5. WHEN the command `status` runs, THE Sandbox_CLI SHALL print the count of Sandbox_Workspaces and, for each Sandbox_Workspace, the time and the outcome of the last reset.
6. THE Sandbox_CLI SHALL print no credential in the output of the command `status`.
7. THE repository `.gitignore` SHALL list the Credentials_File.

### Requirement 9: Schedules admin view

**User Story:** As a workspace owner, I want to see the registered schedules, so that I can confirm the nightly jobs exist.

#### Acceptance Criteria

1. WHEN an owner of the workspace requests the Schedules_Endpoint, THE Schedules_Endpoint SHALL return the pg-boss schedules with name, cron and time zone.
2. IF a user without the owner role requests the Schedules_Endpoint, THEN THE Schedules_Endpoint SHALL deny the request.
3. THE Schedules_Endpoint SHALL have a row in the authorisation matrix.

### Requirement 10: Sandbox banner

**User Story:** As a judge, I want to see that I am in a sandbox, so that I know the data is synthetic and resets nightly.

#### Acceptance Criteria

1. WHILE the signed-in user is in a Sandbox_Membership, THE App_Shell SHALL render the Sandbox_Banner.
2. WHILE the signed-in user is not in a Sandbox_Membership, THE App_Shell SHALL render no Sandbox_Banner.
3. THE Sandbox_Banner SHALL show the i18n key `appShell.sandbox.banner` with the text "Sandbox: resets nightly at 03:00 UTC; synthetic data only."
4. THE Sandbox_Banner SHALL have `role="note"` and be placed inside a landmark.
5. THE Sandbox_Banner SHALL be aligned to the content gutter and use the warning tokens at contrast level AA.
6. THE Sandbox_Banner SHALL be static, not sticky, so that the banner does not cover a focused element (WCAG 2.2 SC 2.4.11).

### Requirement 11: Production run

**User Story:** As the project owner, I want the judge sandboxes live on production, so that judges can sign in.

#### Acceptance Criteria

1. WHEN the deploy has finished, THE Production_Operator SHALL run `provision` for 6 Judge_Sandboxes, one manual `reset` and `status` on production through the Sandbox_CLI.
2. WHEN the manual reset on production has completed, THE Audit_Log SHALL hold a `sandbox.reset` event and THE Job_Timings SHALL hold a row for the run.

## Traceability

Each row carries the ticket's acceptance criterion verbatim.

| Ticket AC | Text (verbatim) | Requirements |
|---|---|---|
| 1 | P-SBX-1 and P-SBX-2 property tests pass on real Postgres (integration test): random review actions on a sandbox followed by reset produce the seed snapshot (compared by a content hash of records, proposals and decision counts); a non-sandbox workspace is untouched. | R1.6, R2.9, R2.10, R2.11, R2.12, R2.13 |
| 2 | The purge job skips sandboxes until 2027-01-30 (integration test with a clock set to 2026-12-31 and 2027-01-30). | R7.1, R7.2, R7.3 |
| 3 | Provisioning on production created 6 sandboxes; each judge login reaches its own workspace's health report with the seed data, and cannot read another sandbox (authZ matrix row for sandbox users). | R5.1, R5.3, R5.6, R5.10, R11.1 |
| 4 | The scheduled job is registered (`pg-boss` schedule row visible from the admin view) and the manual reset on production completed with an audit event and a `job_timings` row. | R3.1, R3.7, R9.1, R9.2, R9.3, R2.7, R11.2 |
| 5 | `.sandbox-credentials.md` is gitignored (`git check-ignore` succeeds) and no password appears in logs (grep of the provision run's log output for the generated passwords finds nothing). | R5.8, R8.3, R8.4, R8.7 |
| 6 | The banner shows only in sandbox workspaces; it is an i18n key, meets contrast, does not obscure focus (WCAG 2.2 SC 2.4.11), and `ui-reviewer` returns PASS on the app shell with and without it. | R10.1, R10.2, R10.3, R10.4, R10.5, R10.6 |

Requirements that come from the ticket scope and the ADRs rather than from one acceptance criterion: R1.1 to R1.5, R2.1 to R2.8 (ticket scope 3 and 4, ADR 0013), R4 (ticket scope 4, ADR 0015), R5.2, R5.4, R5.5, R5.9, R6 (ticket scope 5, ADR 0013), R8.1, R8.2, R8.5, R8.6.

## Existing code on the branch

Checked on this branch when the spec was written. The later tasks.md marks the first group as "verify" and the second as new work.

Exists, to verify or adjust:

- `.gitignore` line 9 already lists `.sandbox-credentials.md` (R8.7). The file is not tracked.
- `workspaces.is_sandbox` in `packages/db/src/schema/identity.ts` (R2, R5.2).
- `isPurgeEligible` and `SANDBOX_PROTECTED_UNTIL` in `packages/core/src/retention/` and the sandbox skip in `apps/server/src/modules/retention/purge-job.ts` (R7.1, R7.2). The Purge_Job integration test for the two clock values (AC 2) is to be checked.
- `packages/db/src/repo/retention.ts` (`retentionPurge`, the Purge_Cascade steps) (R2.4).
- The Job_Runner: `defineJob` with `schedule` in `apps/server/src/jobs/registry.ts`, schedule registration in `apps/server/src/jobs/boss.ts`, and the `job_timings` wrapper in `apps/server/src/obs/job-wrapper.ts` (R3.1, R3.7, R4.5). The `missed: once` option is not confirmed; it is to be checked.
- `apps/server/src/ingest/upload.ts` (`ingestUpload`) and `apps/server/src/modules/ingest/mapping/routes.ts` (mapping confirm) as the paths the seed uses (R1.1, R1.2, R2.6).
- The pattern of an owner-only admin endpoint in `apps/server/src/admin/dead-letters.routes.ts` and the matrix in `apps/server/src/authz/matrix.ts` (R9).
- The LLM opt-in setting in `apps/server/src/modules/identity/workspace-settings.ts` and `apps/server/src/modules/structuring/structure.job.ts` (R6). Neither refuses or ignores the setting for a sandbox yet.
- The app shell renders a banner for `membership?.isSandbox` in `apps/web/src/app/Shell.tsx` (line 241) with the key `appShell.sandbox.banner`. The text in `apps/web/src/i18n/en.json` is "Sandbox: synthetic data, reset nightly." and `docs/design/screens/app-shell.md` carries the same text. R10.3 sets the new text, so the key value and the screen doc are to be updated; the banner is inline in the shell, not yet a `SandboxBanner.tsx` component.
- `data/demo/contractors.csv` and `data/demo/payroll.pain.001.001.09.xml` (M2-24 seed set, generated by `packages/synth`).

Does not exist yet:

- `apps/server/src/sandbox/` (`seed.ts`, `reset.ts`, `provision.ts`).
- `apps/server/scripts/sandbox.ts` and the root scripts `sandbox:provision`, `sandbox:reset`, `sandbox:status`.
- The jobs `sandbox.reset`, `sandbox.reset-workspace` and `sandbox.check`, and the audit actions `sandbox.reset` and `sandbox.check` (the action list is in `apps/server/src/audit/record.ts`).
- The Schedules_Endpoint and its matrix row.
- `apps/web/src/components/SandboxBanner.tsx`.
- `apps/server/test/sandbox.int.test.ts`, `docs/evidence/sandboxes.md`, and the `docs/kiro-usage.md` entry.
