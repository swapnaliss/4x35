# Requirements Document

## Introduction

This is the spec of ticket M2-23, the 30-day purge cascade. Addresses are personal data. ADR 0023 sets the rule: a daily job purges uploads and derived records 30 days after upload, cascading to proposals, decisions, links, pre-flight runs and exports. Audit events keep only hashes. Locked batches and judge sandboxes (until 29 Jan 2027) are skipped. The Batch state machine ends in `purged`, which is a tombstone: the `batches` row stays, its bytes and address-bearing columns are cleared, and its `sha256` stays.

This spec covers the pure eligibility rule, the pure cascade model, the single-batch purge through the repository layer, the scheduled sweep and per-batch jobs (ADR 0006), the `llm_cache` clean-up, the explicit `system` audit actor, and the restricted `fourx35_app` database role that makes the append-only guarantee hold against the application. Migration `0006` carries the database changes.

Out of scope: a UI or API to lock batches, the nightly sandbox reset (M3-09), backup retention (M3-12) and `render.yaml`.

## Glossary

- **Retention_Rule**: the pure function `isPurgeEligible(batch, workspace, now)` in `packages/core/src/retention/eligible.ts`. It takes the clock as an argument and does no I/O.
- **Cascade_Model**: the pure functions `purgeBatch(state, batchId)` and `purgeAll(state, now)` over an in-memory model of the Batch_Owned_Tables.
- **Purge_Repository**: `packages/db/src/repo/retention.ts`, wrapped by `apps/server/src/modules/retention/repository.ts`. It is the workspace-scoped repository layer for purge queries.
- **Sweep_Job**: the scheduled pg-boss job `retention.sweep`.
- **Purge_Job**: the pg-boss job `retention.purge-batch`, one run per batch.
- **Purge_DLQ**: the dead-letter queue `retention.purge-batch.dlq`.
- **Job_Runner**: the `defineJob` wrapper of `jobs` and the worker process that registers jobs with pg-boss.
- **Server**: the Hono server process in `apps/server`, started with MODE `web`, `worker` or `all`.
- **Migration_0006**: the migration `drizzle/0006_*.sql` of this ticket.
- **Batch_Table**: the `batches` table.
- **Tombstone**: a `batches` row after the purge: `original` is empty bytes, `column_map` and `file_name` are cleared, `sha256` is kept and `status` is `purged`.
- **Batch_Owned_Tables**: `records`, `proposals`, `decisions`, `payment_file_links`, `preflight_runs` and `exports`.
- **Audit_Log**: the `audit_events` table.
- **Decision_Log**: the `decisions` table.
- **System_Actor**: the audit actor of kind `system` with a null actor id.
- **App_Role**: the database login role `fourx35_app`.
- **Owner_Role**: the role in `DATABASE_URL`, which runs migrations.
- **Sandbox_Cutoff**: the named constant `SANDBOX_PROTECTED_UNTIL`, the instant `2027-01-30T00:00:00Z`. A judge sandbox is protected through 2027-01-29 UTC.
- **Locked_Batch**: a batch whose `locked` flag is true.
- **Retention_Properties**: the fast-check tests T1, T2 and T3 in `packages/core/test/retention.property.test.ts`.
- **Purge_Integration_Test**: `apps/server/test/integration/purge.test.ts`, which runs against real Postgres and pg-boss.
- **LLM_Cache**: the `llm_cache` table created by M2-14.

## Requirements

### Requirement 1: Purge eligibility rule

**User Story:** As a workspace owner, I want exactly the expired, unprotected batches purged, so that personal data is removed on time and nothing protected is lost.

#### Acceptance Criteria

1. THE Retention_Rule SHALL return true for a batch if and only if the batch `purge_after` is earlier than `now`, the batch is not a Locked_Batch, the batch status is not `purged`, and the workspace is not a sandbox or `now` is at or after the Sandbox_Cutoff.
2. THE Retention_Rule SHALL read the clock only from its `now` argument.
3. THE Retention_Rule SHALL import no framework, SDK or I/O module.
4. WHEN `purge_after` equals `now`, THE Retention_Rule SHALL return false.
5. WHILE a workspace is a sandbox and `now` is earlier than the Sandbox_Cutoff, THE Retention_Rule SHALL return false for every batch of that workspace.
6. THE Retention_Rule SHALL define the Sandbox_Cutoff as the exported named constant `SANDBOX_PROTECTED_UNTIL` with the value `2027-01-30T00:00:00Z`.

### Requirement 2: Cascade model

**User Story:** As a privacy reviewer, I want a purge to leave no row that points at the batch, so that no address data survives in derived tables.

#### Acceptance Criteria

1. WHEN `purgeBatch` runs on a model state for a batch id, THE Cascade_Model SHALL remove every row of `records`, `proposals`, `decisions`, `preflight_runs` and `exports` that belongs to the batch.
2. WHEN `purgeBatch` runs on a model state for a batch id, THE Cascade_Model SHALL remove every `payment_file_links` row whose payment batch is the batch or whose master record belongs to the batch.
3. WHEN `purgeBatch` runs on a model state for a batch id, THE Cascade_Model SHALL replace the batch `original` with empty bytes, clear `column_map` and `file_name`, keep `sha256` and set the status to `purged`.
4. WHEN `purgeBatch` runs on a model state for a batch id, THE Cascade_Model SHALL leave the rows of every other batch unchanged.
5. WHEN `purgeAll` runs with a model state and `now`, THE Cascade_Model SHALL apply `purgeBatch` to each batch for which the Retention_Rule returns true.
6. WHEN `purgeAll` runs a second time on its own result with the same `now`, THE Cascade_Model SHALL return a state equal to the first result.

### Requirement 3: Purge of one batch in the database

**User Story:** As an operator, I want one batch purged atomically and in dependency order, so that an interrupted run never leaves a half-purged batch.

#### Acceptance Criteria

1. WHEN the Purge_Repository purges a batch, THE Purge_Repository SHALL run all steps in one transaction.
2. WHEN the Purge_Repository purges a batch, THE Purge_Repository SHALL lock the batch row first.
3. WHEN the Purge_Repository purges a batch, THE Purge_Repository SHALL, in this order, count and delete the `exports` rows, the `preflight_runs` rows and the `payment_file_links` rows where either side is the batch; count the `proposals` rows and the `decisions` rows of the batch records; delete the `records` rows; update the batch to the Tombstone.
4. WHEN the Purge_Repository deletes `records` rows, THE Purge_Repository SHALL leave the deletion of `decisions` and `proposals` to `ON DELETE CASCADE`.
5. WHEN the Purge_Repository purges a batch, THE Purge_Repository SHALL move the batch to `purged` only through the Batch machine transition with `purgeEligible: true`.
6. IF the batch row, once locked, is no longer eligible under the Retention_Rule at the job run time (already `purged`, now a Locked_Batch, or not expired), THEN THE Purge_Repository SHALL purge nothing and write no audit event.
7. IF any step of a batch purge raises an error, THEN THE Purge_Repository SHALL roll back the whole transaction and leave the batch and every Batch_Owned_Tables row unchanged.
8. WHEN a purge that failed after its first delete is retried, THE Purge_Job SHALL purge the batch completely.
9. THE Purge_Repository SHALL run every query on workspace data through the workspace-scoped repository layer.

### Requirement 4: Tombstone and dedup

**User Story:** As an AP clerk, I want to upload the same file again after its batch was purged, so that I can start fresh without the old data.

#### Acceptance Criteria

1. THE Migration_0006 SHALL replace the trigger `batches_original_frozen` so that `batches.original` may change only to empty bytes and only on the move of the batch status from a non-purged status to `purged`.
2. IF an UPDATE changes `batches.original` in any other way, THEN THE Batch_Table SHALL raise an exception whose message starts with `immutable:`.
3. THE Migration_0006 SHALL keep the triggers that freeze `batches.sha256` and `records.original_lines`.
4. THE Migration_0006 SHALL replace the unique index `batches_dedup_key` with a partial unique index over the same columns `WHERE status <> 'purged'`.
5. WHEN a file whose Batch_Key matches a purged batch is uploaded, THE Server SHALL create a new batch.
6. WHILE a batch is not purged, THE Batch_Table SHALL reject a second batch with the same Batch_Key with a unique violation.

### Requirement 5: Audit event for a purge

**User Story:** As an auditor, I want proof that a purge happened without any address data, so that accountability survives the deletion.

#### Acceptance Criteria

1. WHEN a batch is purged, THE Purge_Repository SHALL write one Audit_Log event with action `batch.purged` and subject `batch:<id>` in the same transaction as the purge.
2. WHEN the Purge_Repository writes the `batch.purged` event, THE Purge_Repository SHALL set the actor kind to `system` and the actor id to null.
3. WHEN the Purge_Repository writes the `batch.purged` event, THE Purge_Repository SHALL set `data_hash` to the SHA-256 of the canonical JSON of the batch `sha256` and the row count per table.
4. THE Purge_Repository SHALL keep address text, file names and upload bytes out of the `data_hash`, the subject and the action of every purge audit event.
5. WHEN a batch is purged, THE Audit_Log SHALL keep every earlier event of that batch.
6. THE Migration_0006 SHALL extend the `audit_events.actor_kind` check so that it accepts `system` in addition to `session` and `token`.
7. THE Migration_0006 SHALL keep the `actor_kind` values of `decisions` and `exports` at `session` and `token`.

### Requirement 6: Scheduled sweep

**User Story:** As an operator, I want the purge to run every day without a person, so that the 30-day promise holds.

#### Acceptance Criteria

1. THE Job_Runner `defineJob` SHALL accept an optional `schedule` made of a cron expression, a key and a payload.
2. WHEN a Server starts in MODE `worker` or `all`, THE Job_Runner SHALL register the Sweep_Job with pg-boss `schedule` using the cron expression `0 3 * * *` in time zone UTC.
3. WHILE a Server runs in MODE `web`, THE Job_Runner SHALL leave the Sweep_Job schedule unregistered.
4. WHEN the Sweep_Job runs, THE Sweep_Job SHALL, in one transaction, select the batches for which the Retention_Rule returns true at the job run time and enqueue one Purge_Job per batch with the key (batchId, "retention", "purge", 0).
5. WHEN the Sweep_Job runs a second time with the same eligible batches, THE Sweep_Job SHALL enqueue no second Purge_Job for a batch key already enqueued.
6. THE Sweep_Job SHALL take the run time from the injected clock.
7. WHEN the Sweep_Job runs, THE Sweep_Job SHALL delete in the same transaction every LLM_Cache row whose `at` is older than 30 days.
8. WHILE the LLM_Cache table does not exist, THE Sweep_Job SHALL skip the LLM_Cache deletion and complete without error.

### Requirement 7: Purge job execution and failure handling

**User Story:** As an operator, I want failed purges to retry and then surface, so that no expired batch stays silently.

#### Acceptance Criteria

1. WHEN a Purge_Job runs, THE Purge_Job SHALL purge exactly one batch in its own transaction.
2. WHEN a Purge_Job for a batch runs a second time after a completed purge, THE Purge_Job SHALL write no second `batch.purged` event.
3. WHEN the Sweep_Job or a Purge_Job runs, THE Job_Runner SHALL write its timing to `job_timings`.
4. IF a Purge_Job fails, THEN THE Job_Runner SHALL retry the job 3 times with backoff.
5. IF a Purge_Job fails after 3 retries, THEN THE Job_Runner SHALL move the job to the Purge_DLQ.
6. WHEN the Sweep_Job enqueues a Purge_Job, THE Sweep_Job SHALL enqueue it in the same transaction as the sweep selection.
7. THE Purge_Job SHALL do its work in the worker process and not inside a request.

### Requirement 8: Restricted application role

**User Story:** As a security reviewer, I want the application to connect with a role that cannot rewrite decisions or audit events, so that the append-only guarantee holds even for application bugs.

#### Acceptance Criteria

1. WHERE the migrating role may create roles, THE Migration_0006 SHALL create the login role App_Role without a password.
2. IF the migrating role may not create roles, THEN THE Migration_0006 SHALL raise a NOTICE, create no role and complete without error.
3. WHERE App_Role exists, THE Migration_0006 SHALL grant it SELECT, INSERT, UPDATE and DELETE on the tables of schema `public`, sequence usage, and default privileges for tables created later.
4. WHERE App_Role exists, THE Migration_0006 SHALL withhold UPDATE, DELETE and TRUNCATE on `decisions` and `audit_events` from App_Role.
5. IF App_Role runs UPDATE, DELETE or TRUNCATE on `decisions` or `audit_events`, THEN THE Decision_Log and THE Audit_Log SHALL reject the statement with SQLSTATE 42501.
6. THE Migration_0006 SHALL run under the Owner_Role and leave the Owner_Role as the owner of the tables.
7. WHERE the environment variable `APP_DATABASE_URL` is set, THE Server SHALL connect the Drizzle pool of the application with `APP_DATABASE_URL`.
8. WHERE the environment variable `APP_DATABASE_URL` is set, THE Server SHALL grant App_Role at boot the privileges it needs on the `pgboss` schema, so that jobs are enqueued in the state-change transaction.
9. THE Server SHALL connect pg-boss, the readiness probe and the Migration_Runner with `DATABASE_URL`.
10. WHILE `APP_DATABASE_URL` is unset, THE Server SHALL run every connection as the Owner_Role.

### Requirement 9: Property tests of the retention rules

**User Story:** As a maintainer, I want properties that prove the retention invariants and catch real bugs, so that a regression cannot reach a purge of protected data.

#### Acceptance Criteria

1. THE Retention_Properties SHALL run each of T1, T2 and T3 with fast-check at `numRuns` of at least 1,000.
2. THE Retention_Properties SHALL define T1 as: FOR ALL generated batches, workspaces and clocks, THE Retention_Rule SHALL return true if and only if the conditions of R1.1 hold.
3. THE Retention_Properties SHALL define T2 as: FOR ALL generated model states and batch ids, after `purgeBatch` no row in `records`, `proposals`, `decisions`, `payment_file_links` (on either side), `preflight_runs` or `exports` references the batch and its original bytes are empty.
4. THE Retention_Properties SHALL define T3 as: FOR ALL generated model states and clocks, `purgeAll(purgeAll(s, now), now)` SHALL equal `purgeAll(s, now)`.
5. THE Retention_Properties SHALL generate clocks and `purge_after` values around the 30-day boundary and around the Sandbox_Cutoff.
6. THE Retention_Properties SHALL generate batches that are locked, sandboxed and already purged, and links that reference the batch on the payment side and on the master side.
7. THE T1 test SHALL fail on a planted implementation that uses `<=` in place of `<`, and on one that ignores the lock.
8. THE T2 test SHALL fail on a planted implementation that forgets the links on the master side, and on one that keeps original bytes.
9. THE T3 test SHALL fail on a planted implementation that deletes the Tombstone.
10. THE Retention_Properties SHALL record, for each planted bug, the counterexample and seed in the task that adds the property.

### Requirement 10: Integration test on real Postgres

**User Story:** As a maintainer, I want the purge proven against real Postgres and pg-boss under the restricted role, so that the database behaviour matches the model.

#### Acceptance Criteria

1. THE Purge_Integration_Test SHALL run the purge as App_Role.
2. THE Purge_Integration_Test SHALL create five batches: expired, not expired, expired and locked, expired in a sandbox with an injected clock before 2027-01-30, and expired in a sandbox with an injected clock after the Sandbox_Cutoff.
3. WHEN the Purge_Integration_Test runs the sweep and the purge jobs, THE Purge_Integration_Test SHALL find exactly the first and the last of the five batches purged and assert the row count per Batch_Owned_Tables table.
4. WHEN a batch is purged, THE Purge_Integration_Test SHALL assert that the Audit_Log holds every earlier event of the batch plus `batch.purged`, and that no `data_hash`, subject, action or payload field contains address text.
5. WHEN the Purge_Integration_Test forces an error after the first delete, THE Purge_Integration_Test SHALL assert that the batch and every Batch_Owned_Tables row are intact, and that the retry purges the batch.
6. WHEN the Server starts in MODE `worker` or `all`, THE Purge_Integration_Test SHALL assert through pg-boss `getSchedules` that the daily Sweep_Job schedule is registered.
7. THE Purge_Integration_Test SHALL assert that App_Role gets SQLSTATE 42501 on UPDATE, DELETE and TRUNCATE of `decisions` and `audit_events`.
8. THE Purge_Integration_Test SHALL assert that a second run of the purge finds no eligible batch and writes no second `batch.purged` event.
9. THE Purge_Integration_Test SHALL use synthetic data only.
