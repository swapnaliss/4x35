# Implementation Plan: retention

## Overview

Ticket M2-23, the 30-day purge cascade. The work runs in dependency order: migration `0006` and
the Drizzle schema, the pure core rule and cascade model, the three property tests (each with a
recorded planted bug), the database repository and its server wrapper, the `defineJob` schedule,
the two jobs, the `APP_DATABASE_URL` wiring, the integration test, and a final checkpoint.
Language: TypeScript (strict, ESM, Node 24), as the design specifies.

## Tasks

- [x] 1. Add migration 0006 and update the Drizzle schema (M2-23)
  - Write `drizzle/0006_purge_tombstone_app_role.sql` and register it in the Drizzle journal. This is a hot file: no other ticket edits `drizzle/` or `packages/db/src/schema/*` at the same time.
  - Replace the trigger `batches_original_frozen` so `batches.original` may change only to empty bytes and only on the move from a non-purged status to `purged`. Any other change raises an exception starting with `immutable:`. Keep the triggers that freeze `batches.sha256` and `records.original_lines`.
  - Replace the unique index `batches_dedup_key` with a partial unique index over the same columns `WHERE status <> 'purged'`.
  - Extend the `audit_events.actor_kind` check to accept `system` as well as `session` and `token`. Leave the `actor_kind` checks of `decisions` and `exports` unchanged.
  - Create the login role `fourx35_app` without a password inside a nested block that catches `insufficient_privilege`, raises a NOTICE and completes. Where the role exists, grant SELECT, INSERT, UPDATE and DELETE on the `public` tables, sequence usage and default privileges for later tables. Then revoke UPDATE, DELETE and TRUNCATE on `decisions` and `audit_events`. Run under the Owner_Role and keep it as table owner.
  - Update the schema in `packages/db/src/schema/*` so the `audit_events.actor_kind` type and check include `system`.
  - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.6, R5.6, R5.7, R8.1, R8.2, R8.3, R8.4, R8.5, R8.6_

- [x] 2. Implement the pure Retention_Rule in `packages/core` (M2-23)
  - Create `packages/core/src/retention/eligible.ts` with `isPurgeEligible(batch, workspace, now)`, `sandboxProtected(now)`, `retentionCutoff(now)`, `RETENTION_DAYS = 30` and the exported constant `SANDBOX_PROTECTED_UNTIL` set to `2027-01-30T00:00:00Z`.
  - The rule returns true only when `purge_after < now`, the batch is not locked, the status is not `purged`, and the workspace is not a sandbox or `now >= SANDBOX_PROTECTED_UNTIL`. Equal `purge_after` and `now` returns false.
  - Read the clock only from the `now` argument. Import no framework, SDK or I/O module, only the `BatchStatus` type from `../state/batch.js`.
  - Export the module from the `packages/core` index and confirm the existing purity check still passes.
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6_

- [x] 3. Implement the pure Cascade_Model in `packages/core` (M2-23)
  - Create `packages/core/src/retention/cascade.ts` with `PurgeCounts`, `ModelBatch`, `RetentionModel`, `NO_PURGE`, `purgeBatch(model, batchId)`, `eligibleBatchIds(model, now)` and `purgeAll(model, now)`.
  - `purgeBatch` removes the batch's `records`, `proposals`, `decisions`, `preflight_runs` and `exports`, and every `payment_file_links` row whose payment batch is the batch or whose master record belongs to it. It empties `original`, clears `column_map` and `file_name`, keeps `sha256`, sets status `purged`, and leaves other batches unchanged.
  - `purgeAll` applies `purgeBatch` to each batch for which `isPurgeEligible` returns true.
  - Export from the `packages/core` index. No I/O and no framework imports.
  - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6_

- [x] 4. Add property test T1 and record its planted bugs (M2-23)
  - In `packages/core/test/retention.property.test.ts`, add a fast-check test named with `P1` and `T1`: for all generated batches, workspaces and clocks, `isPurgeEligible` returns true if and only if the R1.1 conditions hold.
  - Add domain arbitraries (no bare `fc.string()`): clocks and `purge_after` values around the 30-day boundary (equal and 1 ms apart) and around `SANDBOX_PROTECTED_UNTIL` (±2 ms); batch status from the real `BATCH_STATES` tuple; locked, sandboxed and already purged batches.
  - Use `numRuns` of at least 1,000 (`NUM_RUNS` from `packages/core/test/arbitraries.ts`).
  - Planted bugs: write three wrong implementations inside dedicated `it(...)` blocks that assert `fc.check(...).failed === true`: `<=` in place of `<`, the lock ignored, and a sandbox protected forever. Run each against the property and record the counterexample and seed for each in this task's notes below before the real code is used. The real `isPurgeEligible` stays untouched.
  - Planted-bug record: `<=` for `<` caught after 1 run (seed 2301); lock ignored caught after 5 runs (seed 2302); sandbox protected forever caught after 25 runs (seed 2303). Counterexamples are printed by the test run.
  - Add unit examples for the cutoff boundary (`2027-01-29T23:59:59.999Z` against `2027-01-30T00:00:00.000Z`) and for `retentionCutoff(now)` returning `now` minus 30 days.
  - **Validates: P1**
  - _Requirements: R1.1, R1.4, R1.5, R1.6, R9.1, R9.2, R9.5, R9.6, R9.7, R9.10_

- [x] 5. Add property test T2 and record its planted bugs (M2-23)
  - In `packages/core/test/retention.property.test.ts`, add a fast-check test named with `P2` and `T2`: for all generated `RetentionModel` states and batch ids, after `purgeBatch` no row in `records`, `proposals`, `decisions`, `payment_file_links` (either side), `preflight_runs` or `exports` references the batch, its original bytes are empty, `sha256` is kept, and every other batch is unchanged.
  - Add a `modelArb` arbitrary: 1 to 3 workspaces (mixed sandbox), 1 to 6 batches (mixed locked, sandboxed, purged, live) and records, proposals, decisions, links on both sides, pre-flight runs and exports. Purged batches get no children. Use deterministic UUID-shaped identifiers and a 64-hex `sha256`.
  - Use `numRuns` of at least 1,000.
  - Planted bugs: write two wrong implementations in dedicated `it(...)` blocks asserting `fc.check(...).failed === true`: master-side `payment_file_links` kept, and tombstone keeps its original bytes. Run each and record the counterexample and seed in this task's notes before the real code is used.
  - Planted-bug record: master-side links kept caught after 1 run (seed 2304); original bytes kept caught after 1 run (seed 2305).
  - **Validates: P2**
  - _Requirements: R2.1, R2.2, R2.3, R2.4, R9.1, R9.3, R9.6, R9.8, R9.10_

- [x] 6. Add property test T3 and record its planted bug (M2-23)
  - In `packages/core/test/retention.property.test.ts`, add a fast-check test named with `P3` and `T3`: for all generated `RetentionModel` states and clocks, `purgeAll(purgeAll(s, now), now)` equals `purgeAll(s, now)`, and no batch is eligible in the result. Reuse `modelArb` and the clock arbitraries.
  - Use `numRuns` of at least 1,000.
  - Planted bug: a wrong `purgeAll` that deletes the tombstone, in a dedicated `it(...)` asserting `fc.check(...).failed === true`. Run it and record the counterexample and seed in this task's notes before the real code is used.
  - Planted-bug record: tombstone deleted caught after 4 runs (seed 2306).
  - Add a unit example that `eligibleBatchIds` preserves model order.
  - **Validates: P3**
  - _Requirements: R2.5, R2.6, R9.1, R9.4, R9.5, R9.9, R9.10_

- [x] 7. Implement the db repository `retention.ts` and the `system` audit actor (M2-23)
  - Create `packages/db/src/repo/retention.ts` with `purgeBatchTx(tx, batchId, now)`, `selectEligibleForSweep(tx, now)` and `pruneLlmCache(tx, cutoff)`.
  - `purgeBatchTx` runs in one transaction. It locks the batch row first with `SELECT ... FOR UPDATE`, loads the workspace `is_sandbox`, and re-checks `isPurgeEligible` at the job run time. If the batch is not eligible it purges nothing and writes no audit event.
  - When eligible, in order: count and delete `exports`, `preflight_runs` and `payment_file_links` (either side); count `proposals` and `decisions` of the batch records; delete `records` and leave `decisions` and `proposals` to `ON DELETE CASCADE`; update the batch to the Tombstone through `transitionBatch(status, "purged", { purgeEligible: true })`.
  - Write one `batch.purged` audit event with subject `batch:<id>`, actor kind `system`, actor id null and `data_hash` over the canonical JSON of the batch `sha256` and the per-table counts. Do this in the same transaction. Add `"batch.purged"` to the audit actions and widen the actor kind type to include `"system"` in `apps/server/src/audit/record.ts`. Keep address text, file names and bytes out of the hash, subject and action.
  - `selectEligibleForSweep` selects the batches the rule accepts at the given time. `pruneLlmCache` checks `to_regclass('llm_cache') IS NOT NULL` before deleting rows whose `at` is older than 30 days, and returns 0 when the table is absent.
  - Any step that raises rolls back the whole transaction.
  - Export from `packages/db`.
  - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R4.5, R5.1, R5.2, R5.3, R5.4, R5.5, R6.7, R6.8_

- [x] 8. Implement the server repository wrapper (M2-23)
  - Create `apps/server/src/modules/retention/repository.ts` with the `RetentionRepository` interface (`purgeBatch`, `eligibleForSweep`, `pruneLlmCache`) and `retentionRepository(tx)`. It forwards to `packages/db/src/repo/retention.ts` through the workspace-scoped repository layer and passes `workspaceId` for the audit write.
  - Run every query on workspace data through the repository layer. Do not read another module's tables.
  - _Requirements: R3.9_

- [x] 9. Add the optional `schedule` to `defineJob` and register it in boss (M2-23)
  - In `apps/server/src/jobs/registry.ts`, add `schedule?: { cron; key; payload? }` to `JobSpec`.
  - In `apps/server/src/jobs/boss.ts`, call `boss.schedule(kind, cron, payload ?? {}, { key, tz: "UTC" })` once per kind that has a schedule. Gate it by the same boolean that gates `boss.work()` (worker and all modes), after queue creation and before `boss.work()`. In MODE `web` (send-only) leave schedules unregistered.
  - Unit-test that a kind with a schedule registers only in worker and all modes and that a kind without one registers nothing.
  - _Requirements: R6.1, R6.2, R6.3_

- [x] 10. Implement the retention.sweep and retention.purge-batch jobs (M2-23)
  - Create `apps/server/src/jobs/sweep.ts`: `defineJob` with kind `retention.sweep`, schedule `0 3 * * *` in UTC and key `retention-sweep-daily`. In one transaction, take the time from the injected clock, select eligible batches, enqueue one `retention.purge-batch` job per batch with the key (batchId, "retention", "purge", 0) through `enqueueInTx` (a key already enqueued is not enqueued again), and call the `llm_cache` prune with a 30-day cutoff.
  - Create `apps/server/src/jobs/purge-batch.ts`: `defineJob` with kind `retention.purge-batch` and payload `{ batchId: uuid }`. It purges exactly one batch in the job's own transaction, in the worker process and not inside a request. A second run after a completed purge writes no second `batch.purged` event.
  - Register both kinds with the default retry settings: 3 retries with backoff, then the dead-letter queue `retention.purge-batch.dlq`. Confirm `job_timings` rows are written for both kinds by the existing `observeAttempt` wrapper.
  - Import both modules from `apps/server/src/product.ts` so boot picks them up.
  - Unit-test the sweep handler with a fixed clock and a stubbed repository, and the retry and dead-letter queue configuration of the purge kind.
  - _Requirements: R6.4, R6.5, R6.6, R6.7, R6.8, R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7_

- [x] 11. Wire APP_DATABASE_URL and the pgboss grants (M2-23)
  - In `apps/server/src/env.ts`, add `APP_DATABASE_URL: z.string().min(1).optional()` to the env schema.
  - In `apps/server/src/process.ts`, build the application Drizzle pool from `APP_DATABASE_URL` when set. Keep pg-boss, the readiness probe and the Migration_Runner on `DATABASE_URL`. When `APP_DATABASE_URL` is unset, every connection uses `DATABASE_URL`.
  - Add `grantAppRolePgBossAccess(db)`, run once at boot on the `DATABASE_URL` connection before `startBoss` when `APP_DATABASE_URL` is set. It grants `fourx35_app` `USAGE` on the `pgboss` schema, `SELECT, INSERT, UPDATE` on `pgboss.job` and `USAGE, SELECT` on `pgboss` sequences, and is a no-op when the role does not exist.
  - Unit-test env parsing and the connection selection with and without `APP_DATABASE_URL`.
  - _Requirements: R8.7, R8.8, R8.9, R8.10_

- [x] 12. Write the purge integration test on real Postgres and pg-boss (M2-23)
  - Create `apps/server/test/integration/purge.test.ts`. Use synthetic data only. Run the purge as `fourx35_app`.
  - Create five batches: expired; not expired; expired and locked; expired in a sandbox with an injected clock before 2027-01-30; expired in a sandbox with an injected clock after the Sandbox_Cutoff. Give each rows in every Batch_Owned_Tables table, with links on both sides.
  - Run the sweep and the purge jobs. Assert exactly the first and last batches are purged and assert the row count per Batch_Owned_Tables table.
  - Assert the Audit_Log holds every earlier event of a purged batch plus `batch.purged` with actor kind `system` and null actor id, and that no `data_hash`, subject, action or payload field contains address text.
  - Force an error after the first delete. Assert the batch and every Batch_Owned_Tables row are intact, then assert the retry purges the batch.
  - Start the Server in MODE `worker` and `all` and assert through pg-boss `getSchedules` that the daily sweep schedule is registered. Assert it is absent in MODE `web`.
  - Assert `fourx35_app` gets SQLSTATE 42501 on UPDATE, DELETE and TRUNCATE of `decisions` and `audit_events`.
  - Assert a second run finds no eligible batch and writes no second `batch.purged` event. Also assert a new upload of a purged batch's file creates a new batch and a second live batch with the same Batch_Key hits a unique violation.
  - _Requirements: R4.5, R4.6, R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7, R10.8, R10.9_

- [x] 13. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R9.1, R10.1_

## Notes

- Tasks were ticked after the M2-23 gate passed; the as-built differences are in `design.md`, "As-built notes (M2-23)".
- All tasks started unchecked. Property tasks (4, 5, 6) are not optional: the steering requires each property to show a planted bug it fails on, with counterexample and seed recorded in the task that adds it.
- `drizzle/` migrations and `packages/db/src/schema/*` are hot files. Task 1 is the only task that edits them.
- Logging the Kiro usage row in `docs/kiro-usage.md` is not part of this task list.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3", "4", "9"] },
    { "id": 2, "tasks": ["5", "7"] },
    { "id": 3, "tasks": ["6", "8"] },
    { "id": 4, "tasks": ["10", "11"] },
    { "id": 5, "tasks": ["12"] },
    { "id": 6, "tasks": ["13"] }
  ]
}
```
