# Design Document

This is the spec of ticket M2-23, the 30-day purge cascade.

## Overview

ADR 0023 sets the rule: a daily job purges uploads and derived records 30 days after upload,
cascading to proposals, decisions, links, pre-flight runs and exports, with audit events keeping
only hashes. Locked batches and judge sandboxes (until the Sandbox_Cutoff) are skipped. This
ticket builds:

- The pure Retention_Rule (`isPurgeEligible`) and the pure Cascade_Model (`purgeBatch`,
  `purgeAll`) in `packages/core/src/retention/`.
- `Migration_0006`: the tombstone-only `batches.original` trigger, the partial dedup index, the
  `audit_events.actor_kind` check extension, and the restricted `fourx35_app` role with its
  grants.
- The Purge_Repository (`packages/db/src/repo/retention.ts`), wrapped by the workspace-scoped
  `apps/server/src/modules/retention/repository.ts`, that purges one batch in one transaction.
- The Sweep_Job (`retention.sweep`) and Purge_Job (`retention.purge-batch`), registered through a
  `defineJob` extended with an optional `schedule`.
- The `System_Actor` (`actor_kind: "system"`, `actor_id: null`) for the `batch.purged` audit
  event, and the `APP_DATABASE_URL` / `fourx35_app` wiring in `startProcess`.

Out of scope (per requirements.md): a UI or API to lock batches, the nightly sandbox reset
(M3-09), backup retention (M3-12) and `render.yaml`.

This ticket builds every deliverable listed here, including `packages/core/src/retention/eligible.ts`,
`packages/core/src/retention/cascade.ts`, `packages/core/test/retention.property.test.ts`,
`drizzle/0006_purge_tombstone_app_role.sql`, the Purge_Repository, the server retention module,
the two jobs, the `APP_DATABASE_URL` wiring and `apps/server/test/integration/purge.test.ts`.

## Architecture

```mermaid
flowchart TB
    subgraph "packages/core/src/retention"
        eligible["eligible.ts\nisPurgeEligible, SANDBOX_PROTECTED_UNTIL,\nretentionCutoff"]
        cascade["cascade.ts\npurgeBatch, purgeAll, eligibleBatchIds"]
    end

    subgraph "packages/db/src/repo"
        retentionRepo["retention.ts\npurgeBatchTx, selectEligibleForUpdate"]
    end

    subgraph "apps/server/src/modules/retention"
        serverRepo["repository.ts\nworkspace-scoped wrapper"]
    end

    subgraph "apps/server/src/jobs"
        sweep["sweep.ts\nretention.sweep (defineJob + schedule)"]
        purgeJob["purge-batch.ts\nretention.purge-batch"]
        registry["registry.ts\ndefineJob(schedule?)"]
        boss["boss.ts\nstartBoss: registers schedules\nin worker/all modes"]
    end

    drizzle0006["drizzle/0006_purge_tombstone_app_role.sql"]

    eligible --> cascade
    cascade -. "same rule, run in Postgres" .-> retentionRepo
    eligible -. "same rule" .-> retentionRepo
    retentionRepo --> serverRepo
    serverRepo --> purgeJob
    serverRepo --> sweep
    sweep -- "enqueues (batchId, retention, purge, 0)" --> purgeJob
    registry --> boss
    sweep --> registry
    purgeJob --> registry
    drizzle0006 -. "fourx35_app grants,\ntombstone trigger,\npartial dedup index" .-> retentionRepo
```

### Decision: tombstone shape

A purged `batches` row keeps its primary key, `workspace_id`, `sha256`, `created_at` and
`purge_after`; it clears `original` (empty bytes), `column_map` and `file_name`, and moves
`status` to `purged`. `0002_immutability.sql`'s `batches_original_frozen` trigger is replaced
(not dropped and left unenforced) by one that allows exactly the move from a non-purged status to
`purged` with an empty `original`, and raises `immutable:...` for every other change — including
a second attempt to empty an already-purged row's `original`, which cannot happen because
`status` is already `purged` and the `WHEN` clause requires `OLD.status <> 'purged'`. This is why
Requirement 7.2 ("a second Purge_Job run writes no second audit event") is enforced at the
Purge_Repository's eligibility re-check (R3.6), not by the trigger: the trigger would silently
accept a no-op `UPDATE ... SET original = original`, so the repository must not issue that
`UPDATE` a second time at all.

### Decision: `batches_original_frozen` is a `WHEN`-guarded row trigger, not a statement trigger

Unlike the statement-level `immutable_statement()` on `decisions`/`audit_events`
(`.kiro/specs/persistence/design.md`), the Frozen_Columns triggers are already `FOR EACH ROW
WHEN (...)`, because a column freeze is a per-row business rule, not an append-only guarantee.
The migration keeps that shape and only widens the `WHEN` condition, so `0002`'s reasoning for
`batches.sha256` and `records.original_lines` (R4.3) is untouched.

### Decision: the dedup index becomes partial, not dropped

Requirement 4 asks for the same Batch_Key uniqueness while a batch is live, and a fresh upload of
the identical bytes after that batch is purged. A plain `WHERE status <> 'purged'` partial unique
index gives both without touching the Batch state machine or the upload path's `INSERT ... ON
CONFLICT` logic: a purged batch's row simply stops counting toward the constraint. Dropping the
dedup check entirely was rejected — it would let two live batches share a Batch_Key, which R4.6
and the `persistence` spec both forbid.

### Decision: `system` is a third `actor_kind`, not a sentinel user id

The audit schema's `actor_id` is nullable already (`persistence` design, `audit_events` DDL).
Using `actor_id = NULL` with `actor_kind = 'system'` needs no sentinel row in `users`, matches the
Glossary's System_Actor definition exactly, and keeps `decisions`/`exports`' own `actor_kind`
checks (`session`, `token` only) untouched (R5.7) — a purge never writes a `decisions` or
`exports` row, only `audit_events`, so widening only that one check is correct, not an oversight.

### Decision: purge order and one transaction

The Purge_Repository runs every step of one batch's purge in a single `withTx`, in the order
Requirement 3.3 states: lock the `batches` row (`SELECT ... FOR UPDATE`) first, so a concurrent
Purge_Job for the same batch (a retried attempt, or a second enqueue that slipped past the
Sweep_Job's singleton key) blocks instead of racing; re-check `isPurgeEligible` under the lock and
return `NO_PURGE_RESULT` with no audit write if it now fails (R3.6 — status already `purged`,
newly locked, or no longer expired); then count-and-delete `exports`, `preflight_runs` and
`payment_file_links` (both sides); count `proposals` and `decisions` of the batch's records (for
`PurgeCounts`, since cascading them is Postgres's job, not a separate `DELETE`); delete
`records`, which cascades `proposals` and `decisions` through `ON DELETE CASCADE` exactly as
`0001_schema.sql` already defines (R3.4 — the repository never issues `DELETE FROM decisions` or
`DELETE FROM proposals` itself, both because the cascade already does it and because `fourx35_app`
has no `DELETE` on `decisions`, only the table owner running the cascade does); update the batch
to the Tombstone through `transitionBatch(status, "purged", { purgeEligible: true })` so a caller
that reaches the tombstone write by any other path still goes through the Batch machine (R3.5);
and write the `batch.purged` Audit_Log row last, inside the same transaction, using the counts
gathered above. Any step raising rolls back the whole transaction, leaving the batch and every
Batch_Owned_Tables row unchanged (R3.7) and making a retried Purge_Job safe to run from the start
(R3.8: a transaction that failed after its first delete committed nothing, so retrying repeats
every step against the untouched pre-purge state).

```ts
// packages/db/src/repo/retention.ts
export interface PurgeResult {
  readonly purged: boolean;
  readonly counts: PurgeCounts; // from @4x35/core; NO_PURGE when purged is false
}
export async function purgeBatchTx(tx: Tx, batchId: string, now: Date): Promise<PurgeResult>;
export async function selectEligibleForSweep(tx: Tx, now: Date): Promise<readonly { id: string; workspaceId: string }[]>;
export async function pruneLlmCache(tx: Tx, cutoff: Date): Promise<number>; // 0 if llm_cache does not exist
```

`purgeBatchTx` is the only place `isPurgeEligible` and `purgeBatch`'s row-order are mirrored in
SQL; `apps/server/src/modules/retention/repository.ts` adds nothing but the workspace-scoped
wrapper required by the project rule that every query on workspace data goes through that layer —
`purgeBatchTx` itself takes a raw `batchId` because a purge is cross-workspace-safe by
construction (it locks and acts on exactly one batch row), but the server module still resolves
and passes `workspaceId` so the audit write and any future authorization check have it.

### Decision: `fourx35_app` and `APP_DATABASE_URL`

`Migration_0006` creates the login role `fourx35_app` without a password, wrapped in a nested
`BEGIN...EXCEPTION WHEN insufficient_privilege` block so a migrating role that cannot create
roles gets a `NOTICE` and the migration still completes (R8.2) — the app then falls back to the
Owner_Role connection, per R8.10. Where the role exists, it is granted `SELECT, INSERT, UPDATE,
DELETE` on every `public` table, sequence usage, and `ALTER DEFAULT PRIVILEGES` for tables
created by later migrations, then has `UPDATE, DELETE, TRUNCATE` on `decisions` and
`audit_events` revoked — this is the only place those three privileges are withheld; the
Owner_Role (`DATABASE_URL`) keeps them, because it runs the `ON DELETE CASCADE` that removes a
purged batch's `decisions` rows as the table owner, not as `fourx35_app` (R8.6, noted in a comment in `0006`). `startProcess` reads `APP_DATABASE_URL`:

- When set, the Drizzle pool the `Server` uses for ordinary request/job work connects with
  `APP_DATABASE_URL` (`fourx35_app`), while pg-boss, the readiness probe and `migrate.ts` keep
  connecting with `DATABASE_URL` (the Owner_Role) — R8.7, R8.9.
- At boot, before serving, the server grants `fourx35_app` the `pgboss` schema privileges it
  needs to enqueue inside its own transaction (`USAGE` and `SELECT, INSERT, UPDATE` on
  `pgboss.job`, `USAGE, SELECT` on `pgboss` sequences) — R8.8. This grant runs on the
  `DATABASE_URL` (Owner_Role) connection, once per boot, idempotently (`GRANT` is itself
  idempotent in Postgres).
- When unset, every connection — app, jobs, probe, migrations — uses `DATABASE_URL`, i.e. the
  Owner_Role (R8.10). This keeps today's single-`DATABASE_URL` deployments working unchanged;
  `APP_DATABASE_URL` is additive.

### Decision: `defineJob` gets an optional `schedule`; registration is boot-time, not per-sweep

```ts
export interface JobSpec<S extends z.ZodType> {
  // ...existing fields...
  readonly schedule?: { readonly cron: string; readonly key: string; readonly payload?: unknown };
}
```

`startBoss` already distinguishes `workers` (MODE `worker`/`all`) from send-only (MODE `web`) when
deciding whether to call `boss.work()`; the same `workers` boolean now also gates
`boss.schedule(def.kind, def.schedule.cron, def.schedule.payload ?? {}, { key: def.schedule.key,
tz: "UTC" })`, called once per registered kind that has a `schedule`, after `ensureQueues` and
before `boss.work()`. A Server in MODE `server` is `web` in the existing `Mode` enum
(`servesHttp`'s terms), so R6.3 ("Server runs in MODE `server`... leaves the Sweep_Job schedule
unregistered") maps onto `runsWorkers(mode) === false` — no new mode is introduced; "server" in
the requirement text is this ticket's name for `web`, matching `apps/server/src/jobs/boss.ts`'s
own comment block (`MODE=web  send-only instance: no workers... no cron`). Calling
`boss.schedule` with the same key again (a restart) is itself idempotent in pg-boss (it upserts
the schedule row), so no separate "already registered" check is needed in `defineJob` or
`startBoss`.

### Decision: Sweep_Job and Purge_Job are two kinds, sweep enqueues purge in its own transaction

```ts
// apps/server/src/jobs/sweep.ts
defineJob({
  kind: "retention.sweep",
  schema: z.object({}),
  schedule: { cron: "0 3 * * *", key: "retention-sweep-daily" },
  handler: async ({ tx }) => {
    const now = clock.now();
    const eligible = await selectEligibleForSweep(tx, now);
    for (const b of eligible) {
      await enqueueInTx(tx, "retention.purge-batch", { batchId: b.id }, {
        batchId: b.id, packRef: "retention", step: "purge", chunk: 0,
      });
    }
    await pruneLlmCache(tx, retentionCutoff(now));
  },
});

// apps/server/src/jobs/purge-batch.ts
defineJob({
  kind: "retention.purge-batch",
  schema: z.object({ batchId: z.uuid() }),
  handler: async ({ tx, payload }) => {
    await purgeBatchTx(tx, payload.batchId, clock.now());
  },
});
```

The Sweep_Job's handler already runs inside `withTx` (every `defineJob` handler does, per the
`jobs` design): selecting eligible batches, enqueuing one Purge_Job per batch through
`enqueueInTx` (which uses the same `JobKey` shape and singleton-key format as the `jobs` spec),
and the `llm_cache` prune all happen in that one transaction (R6.4, R6.7, R6.8). `enqueueInTx`'s
existing dedup-by-singleton-key behavior (returns `null`, enqueues nothing, when a job with the
same key is already queued/retrying/active) is what satisfies R6.5 without the Sweep_Job doing
its own existence check. The injected clock (R6.6, R7.*) is the same `Clock` abstraction used
elsewhere in `apps/server` (`now(): Date`), passed to `startBoss`/job construction rather than
read from `Date.now()` directly, so tests can fix "now" around the 30-day and Sandbox_Cutoff
edges exactly as the property tests do.

`pruneLlmCache` is written against `information_schema.tables` (`SELECT to_regclass('llm_cache')
IS NOT NULL`) before issuing the `DELETE`, so it is a no-op until M2-14 creates the table (R6.8) —
no `try/catch` around a `42P01` error, because that would also swallow an unrelated table-missing
bug in a later migration.

### Decision: retries, timings and the DLQ reuse the `jobs` design unchanged

`retention.purge-batch` is registered with the default `retryDelaySeconds`
(`DEFAULT_RETRY_DELAY_SECONDS = 2`), giving the `jobs` spec's existing 3-retries-with-backoff and
`retention.purge-batch.dlq` dead-letter queue for free (R7.4, R7.5) — this ticket adds no new
retry or DLQ mechanism. `job_timings` rows are written by the existing `observeAttempt` wrapper in
`boss.ts`'s `runJob`, which every registered kind already goes through (R7.3). The Purge_Job's
own transaction (`withTx` inside `runJob`) is what makes R7.1 ("purge exactly one batch in its own
transaction") hold without the job handler opening a second transaction itself.

## Components and Interfaces

### `packages/core/src/retention/eligible.ts` (new)

`isPurgeEligible(batch, workspace, now)`, `sandboxProtected(now)`, `retentionCutoff(now)`,
`SANDBOX_PROTECTED_UNTIL = new Date("2027-01-30T00:00:00.000Z")`, `RETENTION_DAYS = 30`. Pure, no
imports beyond `../state/batch.js`'s `BatchStatus` type.

### `packages/core/src/retention/cascade.ts` (new)

`PurgeCounts`, `ModelBatch`, `RetentionModel`, `NO_PURGE`, `purgeBatch(model, batchId)`,
`eligibleBatchIds(model, now)`, `purgeAll(model, now)`. Pure, operates over the in-memory
`RetentionModel` the property tests also build.

### `packages/db/src/repo/retention.ts` (new)

`purgeBatchTx`, `selectEligibleForSweep`, `pruneLlmCache`, as shown above. Internally:
`purgeBatchTx` issues `SELECT ... FROM batches WHERE id = $1 FOR UPDATE`, loads the owning
workspace's `is_sandbox`, calls `isPurgeEligible` with the same `now` the caller passed, and on
`false` returns `{ purged: false, counts: NO_PURGE }` with no further statements — not even a
`ROLLBACK`-worthy no-op `UPDATE`, matching R3.6 exactly. On `true` it runs the ordered
delete/count/update statements described in "purge order and one transaction," then calls
`recordAudit(tx, { workspaceId, actor: null, actorKind: "system", action: "batch.purged",
subject: \`batch:${batchId}\`, data: { sha256, counts } })` — `recordAudit`'s existing
`AuditData` type (`Record<string, string | number | boolean | null | readonly string[]>`) already
fits `{ sha256: string, exports: number, preflightRuns: number, ... }` without a new type, and its
`AUDIT_ACTIONS` tuple gains the one new literal `"batch.purged"`; `AuditInput.actorKind` widens
from `"session" | "token"` to `"session" | "token" | "system"` to carry the System_Actor, matching
the extended `audit_events.actor_kind` check.

### `apps/server/src/modules/retention/repository.ts` (new)

```ts
export interface RetentionRepository {
  purgeBatch(batchId: string, now: Date): Promise<PurgeResult>;
  eligibleForSweep(now: Date): Promise<readonly { id: string; workspaceId: string }[]>;
  pruneLlmCache(cutoff: Date): Promise<number>;
}
export function retentionRepository(tx: Tx): RetentionRepository; // thin pass-through to packages/db/src/repo/retention.ts
```

A thin wrapper, kept in `apps/server` rather than `packages/db` only because `apps/server`'s
module layout (`modules/<capability>/repository.ts`) is where the server-facing surface of every
other capability lives; it adds no logic beyond forwarding to `purgeBatchTx` et al.

### `apps/server/src/jobs/sweep.ts`, `purge-batch.ts` (new)

As shown in "Sweep_Job and Purge_Job are two kinds" above. Both imported (for their `defineJob`
side effect) from `apps/server/src/product.ts`, alongside the other product job kinds, so
`startBoss`'s queue/schedule creation picks them up at boot.

### `apps/server/src/jobs/registry.ts`, `boss.ts` (modified)

`JobSpec.schedule` (optional) added to `registry.ts`; `startBoss` in `boss.ts` calls
`boss.schedule(...)` per kind with a `schedule`, gated by the same `workers` boolean that already
gates `boss.work(...)`, as described above.

### `apps/server/src/env.ts`, `process.ts` (modified)

`APP_DATABASE_URL: z.string().min(1).optional()` added to `EnvSchema`. `startProcess` builds a
second pool/`Database` from `APP_DATABASE_URL` when set and passes it to `createApp` (the app and
job handlers) in place of the `DATABASE_URL` pool, while `startBoss`, `createProbePool` and
`migrate.ts`'s own call site keep `DATABASE_URL`. A new `grantAppRolePgBossAccess(db):
Promise<void>` runs once at boot (on the `DATABASE_URL` connection) before `startBoss`, issuing the
`pgboss`-schema grants to `fourx35_app` described above; it is a no-op (`DO $$ ... IF EXISTS ...
$$`) when `fourx35_app` does not exist, matching R8.2's "complete without error."

### Migration `0006_purge_tombstone_app_role.sql` (new)

Contains the `audit_events.actor_kind` check widening, the partial dedup index, the
tombstone-only `batches_original_frozen` trigger, and the `fourx35_app` role/grants as decided
above.

## Data Models

```mermaid
erDiagram
    batches ||--o{ records : "owns (cascade, deleted by purge)"
    records ||--o{ proposals : "owns (cascade)"
    proposals ||--o{ decisions : "owns (cascade)"
    records ||--o{ decisions : "owns (cascade)"
    batches ||--o{ payment_file_links : "owns (payment side, deleted by purge)"
    records ||--o{ payment_file_links : "owns (master side, deleted by purge)"
    batches ||--o{ preflight_runs : "owns (cascade, deleted by purge)"
    batches ||--o{ exports : "owns (cascade, deleted by purge)"
    workspaces ||--o{ audit_events : "has (batch.purged, never deleted)"
```

`RetentionModel` (`packages/core/src/retention/cascade.ts`) mirrors this graph in memory:
`workspaces`, `batches` (as `ModelBatch`), `records`, `proposals`, `decisions`,
`paymentFileLinks` (with `paymentBatchId` and nullable `masterRecordId`), `preflightRuns`,
`exports`. `PurgeCounts` is `{ exports, preflightRuns, paymentFileLinks, decisions, proposals,
records }` — the same shape `purgeBatchTx` gathers in SQL and hashes into the audit event's
`data_hash`, so the model and the database purge are checked against one definition of "what a
purge counts."

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Eligibility matches the rule (P1, T1)

FOR ALL generated batches, workspaces and clocks, THE Retention_Rule SHALL satisfy:
`isPurgeEligible(batch, workspace, now)` returns true if and only if `batch.purgeAfter < now`,
`batch.locked` is false, `batch.status` is not `"purged"`, and (`workspace.isSandbox` is false or
`now >= SANDBOX_PROTECTED_UNTIL`).

**Validates: Requirements 1.1, 1.4, 1.5, 1.6**

### Property 2: A purge removes every reference and empties the batch (P2, T2)

FOR ALL generated `RetentionModel` states and batch ids present in that state, THE Cascade_Model
SHALL satisfy: after `purgeBatch(model, batchId)`, no row of `records`, `proposals`, `decisions`,
`paymentFileLinks` (on either the payment-batch side or the master-record side), `preflightRuns`
or `exports` references `batchId`; the resulting batch has `status = "purged"`, zero
`originalBytes`, a null `columnMap`, and the same `sha256` as before; and every other batch's row
is unchanged.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

### Property 3: Purging twice is purging once (P3, T3)

FOR ALL generated `RetentionModel` states and clocks `now`, THE Cascade_Model SHALL satisfy:
`purgeAll(purgeAll(model, now), now)` equals `purgeAll(model, now)`, and no batch is eligible for
purge in the result at `now`.

**Validates: Requirements 2.5, 2.6**

### Redundancy Review

R2.1–R2.2 (which rows disappear) and the "sha256 kept, bytes emptied" clause of R2.3 are one
behavior to test: a property that only checked row counts would miss a kept bytes bug, and one
that only checked bytes would miss a forgotten row, so P2 asserts both in a single property
rather than splitting into "rows gone" and "bytes gone" properties. R1.2 ("read the clock only
from `now`") and R1.3 ("import no framework, SDK or I/O") are structural/purity constraints, not
input-varying behavior — they are enforced by `packages/core/test/purity.test.ts`'s existing
import-graph check, not a fast-check property. P3's second clause (no batch eligible after a
second sweep) is not split into its own property: it is a direct corollary of `purgeAll`'s
definition (`eligibleBatchIds` filtered by the same `isPurgeEligible` P1 already covers) and
checking it inside P3 costs nothing extra per run.

Each property is implemented as a single fast-check test in
`packages/core/test/retention.property.test.ts` (new), test names `T1 eligibility
matches the rule (...)`, `T2 a purge leaves nothing referencing the batch, and no bytes (...)`,
`T3 purging twice equals purging once (...)`, each containing its property ID in the surrounding
`describe`/`it` text. `NUM_RUNS` from `packages/core/test/arbitraries.ts` is `Math.max(1000,
Number(process.env.FC_NUM_RUNS ?? 0) || 0)`, never below the ticket's 1,000 (R9.1).

### Domain arbitraries (in `retention.property.test.ts`)

- `instant`: clocks concentrated around `SANDBOX_PROTECTED_UNTIL` (±120/90 days) and exactly at
  its ±2 ms boundary, not a bare date range — this is what makes the sandbox-cutoff edge show up
  in 1,000 runs instead of needing a dedicated example.
- `clockAndPurgeAfter`: pairs `now`/`purge_after` that are frequently equal or 1 ms apart, to hit
  the `<` vs `<=` boundary from R1.4 on nearly every run.
- `status`: drawn from the real `BATCH_STATES` tuple (includes `"purged"` and every active
  state), not a hand-picked subset.
- `modelArb`: builds a full `RetentionModel` — 1 to 3 workspaces (mixed sandbox/non-sandbox), 1 to
  6 batches (mixed locked/sandboxed/purged/live), and up to a dozen each of records, proposals,
  decisions, links (both sides) and preflight/export rows, indices wrapped with `pick`/`% length`
  so every generated size is valid and tombstoned batches are never given children (matching the
  invariant that a purged batch's rows are already gone).
- No bare `fc.string()` anywhere in this file: all identifiers are deterministic UUID-shaped
  strings (`uuid("b", i)`), and `sha256` is a deterministic 64-hex-digit value.

### Planted bugs (recorded in `tasks.md` with counterexample and seed)

| Property | Planted bug |
|---|---|
| T1 | `purgeAfter` compared with an off-by-one ms shift, equivalent to using `<=` for `<` |
| T1 | the lock is ignored (`locked: false` forced before the real check) |
| T1 | a sandbox is protected forever (never reaches the cutoff) |
| T2 | `payment_file_links` on the master-record side are kept after the purge |
| T2 | the tombstone keeps its original bytes |
| T3 | the tombstone itself is deleted instead of kept as an empty row |

Each bug is exercised by a dedicated `it(...)` in the file's second `describe` block, asserting
`fc.check(...).failed === true` and logging the seed and run count. The task that adds each
property records the counterexample and seed in `tasks.md`. The bug lives only inside that test's
local function, so the three properties above test the real
`isPurgeEligible`/`purgeBatch`/`purgeAll`.

## Error Handling

- **Row lock contention**: `SELECT ... FOR UPDATE` on the batch row blocks a concurrent Purge_Job
  for the same batch rather than racing it; the second transaction proceeds only after the first
  commits or rolls back, then re-reads the (possibly now-`purged`) row and takes the R3.6 no-op
  path.
- **Re-check failure (R3.6)**: no error — `purgeBatchTx` returns `{ purged: false, counts:
  NO_PURGE }`, the job handler treats this as success (nothing to do), and no audit row is
  written.
- **Mid-purge failure (R3.7/R3.8)**: any thrown error inside `purgeBatchTx` (a constraint
  violation, a lost connection) propagates out of the `withTx` callback; Drizzle rolls back the
  whole transaction, so a retried Purge_Job sees the pre-purge state again and repeats every step
  — this is the existing `withTx` rollback-and-rethrow behavior from `persistence`/`jobs`, not a
  new mechanism.
- **Restricted-role violations (R8.5)**: `fourx35_app` attempting `UPDATE`, `DELETE` or `TRUNCATE`
  on `decisions` or `audit_events` gets Postgres `42501`; neither the Purge_Repository nor any
  other `apps/server` code ever issues those statements against those two tables, so this is a
  defense against an application bug, not a path the repository takes deliberately — surfaced
  unchanged (not caught or translated), consistent with `persistence`'s "errors are not wrapped"
  precedent.
- **Role creation refused (R8.2)**: the migration's nested `BEGIN...EXCEPTION WHEN
  insufficient_privilege` catches only that one error class and raises a `NOTICE`; any other error
  during role creation or granting still fails the migration.
- **`llm_cache` absent (R6.8)**: `pruneLlmCache` checks `to_regclass('llm_cache') IS NOT NULL`
  before deleting; it does not rely on catching `42P01` (undefined table), so an unrelated
  undefined-table bug elsewhere in the same transaction is not masked.
- **Purge job exhausts retries (R7.5)**: after 3 retries (4 attempts total) pg-boss moves the job
  to `retention.purge-batch.dlq` automatically, per the existing `jobs` design's queue
  configuration; no new error handling is added for this path.
- **Audit write failure**: `recordAudit`'s existing subject-format assertion
  (`^((user|invite|reset|batch|export|workspace):[0-9a-f-]{36}|login)$`) already accepts
  `batch:<uuid>`; a malformed subject would throw before any `INSERT`, inside the same transaction
  as the rest of the purge, so it rolls back with it rather than leaving a purge committed without
  its audit event.

## Testing Strategy

### Unit and property tests (`packages/core`)

- P1, P2, P3 as fast-check tests in `packages/core/test/retention.property.test.ts` (new),
  `numRuns` from `NUM_RUNS` (≥ 1,000), each with its planted-bug counterpart as listed above.
- Unit examples (straightforward additions in the same file/package):
  `sandboxProtected`/cutoff boundary at exactly `2027-01-29T23:59:59.999Z` vs
  `2027-01-30T00:00:00.000Z`; `retentionCutoff(now)` returns `now - 30 days` exactly;
  `eligibleBatchIds` preserves model order.

### Integration tests (`apps/server/test/integration/purge.test.ts`, new)

Runs against real Postgres and pg-boss, connected as `fourx35_app` (R10.1) using synthetic data
only (R10.9):

- **Setup**: five batches per R10.2 — expired; not expired; expired and locked; expired in a
  sandbox with an injected clock before `SANDBOX_PROTECTED_UNTIL`; expired in a sandbox with an
  injected clock at/after it. Each batch gets a few `records`/`proposals`/`decisions`/
  `payment_file_links` (both sides)/`preflight_runs`/`exports` rows so the cascade has something
  to remove.
- **AC 2 (R10.2)**: asserts the five batches are created with the stated shapes.
- **AC 3 (R10.3)**: runs the Sweep_Job then drains the Purge_Job queue; asserts exactly the first
  and last of the five batches end up `purged`, and that the row count per Batch_Owned_Tables
  table for each matches what the setup created (none left over).
- **AC 4 (R10.4)**: for a purged batch, asserts `audit_events` holds every pre-purge event plus
  one `batch.purged` row with `actor_kind = "system"`, `actor_id = null`; scans every event's
  `data_hash`, `subject`, `action` and the never-stored raw `data` object for any synthetic
  address text used in the fixture, asserting none appears (the hash is opaque; the surrounding
  columns are checked directly).
- **AC 5 (R10.5)**: forces an error after the first delete step (a test-only hook or a
  constraint violation injected via a second connection) inside one Purge_Job attempt; asserts the
  batch and every Batch_Owned_Tables row are byte-for-byte intact afterward, then lets the job
  retry and asserts it purges the batch completely on the next attempt.
- **AC 6 (R10.6)**: starts a `Server` (or its job runtime alone) in MODE `worker` and in MODE
  `all`; calls pg-boss's `getSchedules()` and asserts the daily `retention.sweep` schedule
  (`0 3 * * *`, UTC, key `retention-sweep-daily`) is present; starts one in MODE `web` and asserts
  it is absent.
- **AC 7 (R10.7)**: as `fourx35_app`, issues `UPDATE`, `DELETE` and `TRUNCATE` against `decisions`
  and `audit_events` directly and asserts each is rejected with SQLSTATE `42501`.
- **AC 8 (R10.8)**: runs the sweep and purge jobs a second time with no newly eligible batches;
  asserts no new `batch.purged` audit row and no error.

### File layout

| File | Role |
|---|---|
| `packages/core/src/retention/eligible.ts` | Retention_Rule (new) |
| `packages/core/src/retention/cascade.ts` | Cascade_Model (new) |
| `packages/core/test/retention.property.test.ts` | P1/P2/P3 + planted bugs (new) |
| `packages/db/src/repo/retention.ts` | `purgeBatchTx`, `selectEligibleForSweep`, `pruneLlmCache` (new) |
| `apps/server/src/modules/retention/repository.ts` | workspace-scoped wrapper (new) |
| `apps/server/src/jobs/sweep.ts` | `retention.sweep` job + schedule (new) |
| `apps/server/src/jobs/purge-batch.ts` | `retention.purge-batch` job (new) |
| `apps/server/src/jobs/registry.ts` | `JobSpec.schedule` addition (modified) |
| `apps/server/src/jobs/boss.ts` | `boss.schedule(...)` registration in worker/all modes (modified) |
| `apps/server/src/env.ts` | `APP_DATABASE_URL` (modified) |
| `apps/server/src/process.ts` | dual-pool wiring, `pgboss` grant at boot (modified) |
| `apps/server/src/audit/record.ts` | `"batch.purged"` action, `"system"` actor kind (modified) |
| `apps/server/test/integration/purge.test.ts` | AC 2–10 integration test (new) |
| `drizzle/0006_purge_tombstone_app_role.sql` | tombstone trigger, partial index, actor_kind check, `fourx35_app` grants (new) |

**Dual coverage rationale**: the property tests prove the pure rule and model hold over the full
input space (clocks, lock/sandbox/status combinations, arbitrary reference graphs); the
integration test proves the same rule and model, implemented against real Postgres under the
restricted role, produce the same outcome on five concrete, representative batches, plus the
privilege and scheduling behavior that only exists once wired into the `Server` process.

## As-built notes (M2-23)

Review edits by Claude Code after implementation; the code is the reference where this section and
the text above differ.

- **Files.** The two jobs live in one module, `apps/server/src/modules/retention/purge-job.ts`
  (the ticket's deliverable path), not `apps/server/src/jobs/sweep.ts` and `purge-batch.ts`. It
  exports `sweepRetention(tx, now)` and `purgeBatch(tx, payload, hooks)` beside the two
  `defineJob` calls.
- **Repository shape.** `packages/db/src/repo/retention.ts` exports `retentionScan(db)`
  (`expired(now)`: batches past `purge_after`, not purged, not locked, with the workspace's
  `is_sandbox`; `pruneLlmCache(before)`) and `retentionPurge(ctx, db)` (`lock`, `deleteExports`,
  `deletePreflightRuns`, `deletePaymentFileLinks`, `countReview`, `deleteRecords`, `tombstone`).
  Every purge statement also requires the batch to belong to `ctx.workspaceId`. The server's
  `modules/retention/repository.ts` binds them to one transaction and adds `auditPurged` (the
  `batch.purged` event through `recordAudit`). There is no single `purgeBatchTx`: the order of steps
  is in `purge-job.ts`, so the AC 4 hook (`afterStep`) can interrupt it between steps.
- **Eligibility in the sweep** is applied twice: SQL narrows to expired, unlocked, non-purged
  batches, then core `isPurgeEligible` decides (sandbox cut-off included). The purge job re-checks
  under the row lock with the sweep's clock (`now` travels in the purge payload).
- **Schedule key.** The sweep's job key is `SWEEP_KEY` = (nil UUID, `retention`, `sweep`, 0), and
  pg-boss gets its `singletonKey` like any other job; the schedule uses `missed: "once"`, so a tick
  missed during a deploy runs once when a worker starts. There is no `retention-sweep-daily` key.
- **pgboss grants** are applied inside `startBoss` (option `appRole`, after `boss.start()`), not
  before it: on a fresh database the `pgboss` schema only exists once pg-boss has started. They are
  USAGE on the schema, DML on all its tables, sequence usage, EXECUTE on its functions and default
  privileges for later tables, retried up to 3 times (concurrent starts can race on a GRANT).
- **System audit actions.** `batch.purged` is in `SYSTEM_AUDIT_ACTIONS`, apart from
  `AUDIT_ACTIONS` (the user actions M1-08's coverage test enumerates). `recordAudit` refuses
  actor kind `system` with a user action, or with a non-null actor.
- **Not added:** the separate unit tests in tasks 9–11 (env parsing, schedule gating per mode,
  sweep with a stubbed repository). The integration test covers those paths on real Postgres and
  pg-boss. MODE `web` registers no schedule because `ensureSchedule` runs after the
  `if (!workers) continue` gate.
- **AC 2 with one clock per scenario.** One sweep cannot both protect and purge a sandbox batch,
  because the cut-off depends on the clock, not the batch. The test sweeps at 2027-01-20 (batch 1
  purged; 2, 3, 4 and 5 kept), checks in a rolled-back transaction that a sweep at 2027-02-01
  selects both sandbox batches, and purges batch 5 through its purge job at 2027-02-01. The end
  state is exactly batches 1 and 5 purged.
- **Clock.** There is no clock object. The sweep's payload has an optional `now` (ISO time): tests inject it, and a scheduled run leaves it out and uses the run's own time. The sweep passes its `now` to every purge job it enqueues.
- **Planted bugs**: see `tasks.md`, tasks 4–6.
