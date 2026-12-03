# Design Document

This is the design of ticket M3-09, judge sandbox workspaces and the nightly reset.

## Overview

A judge sandbox is a `Sandbox_Workspace` (`is_sandbox = true`) cloned from the M2-24 synthetic
demo set and reset to that seed every night at 03:00 UTC. ADR 0013 gives each judge their own
sandbox and credentials pasted into Devpost's private field; ADR 0023 exempts sandboxes from the
30-day purge until the `Sandbox_Cutoff` (`2027-01-30T00:00:00Z`); ADR 0015 wants a daily synthetic
check of the core flow, which this ticket gives a home (`Check_Sandbox`, the sandbox named
`synthetic-check`).

This ticket builds:

- `apps/server/src/sandbox/seed.ts` (`Seed_Definition`), `reset.ts` (`Sandbox_Reset`,
  `sandboxSnapshot`), `provision.ts` (`Sandbox_Provisioner`).
- The jobs `sandbox.reset` (`Reset_Job`), `sandbox.reset-workspace` (`Reset_Workspace_Job`) and
  `sandbox.check` (`Check_Job`), registered through the existing `defineJob({ schedule })`.
- The audit actions `sandbox.reset` and `sandbox.check` (already added to `SYSTEM_AUDIT_ACTIONS`
  in `apps/server/src/audit/record.ts` on this branch).
- `apps/server/scripts/sandbox.ts` and the root npm scripts `sandbox:provision`, `sandbox:reset`,
  `sandbox:status`.
- The `Schedules_Endpoint` (`GET /api/v1/workspaces/{id}/admin/schedules`) and its authz matrix
  row.
- `apps/web/src/components/SandboxBanner.tsx`, replacing the inline banner in `Shell.tsx`, with
  the new copy in `en.json` and `docs/design/screens/app-shell.md`.

Out of scope (per requirements.md): a no-login public demo mode, email delivery of credentials.

### Decisions taken before this spec (not reopened)

These eight decisions were fixed by the ticket owner before this spec was written and are
reflected below as requirements, not reopened:

1. **Seed batches**: the M2-24 demo set — `data/demo/contractors.csv` as a master list through
   the mapping-confirm path with detected columns, pack `cbpr-plus-generic` pinned version, form
   `structured`; `data/demo/payroll.pain.001.001.09.xml` as a payment file with automatic mapping,
   pack `core-minimal`.
2. **Reset steps**: lock the workspace row; purge every batch through the existing Purge_Cascade
   steps (exports, pre-flight runs, links, records with proposals/decisions by cascade), including
   a batch already in `purged` status; delete the batch rows; write the Seed_Batches as uploads
   and enqueue their parse jobs, all in one transaction; write one `sandbox.reset` audit event
   with counts only; leave member sessions untouched.
3. **Job names and cron times**: `sandbox.reset` at `0 3 * * *` UTC (missed ticks run once);
   `sandbox.reset-workspace` enqueued per workspace, keyed `(nilBatchId, "sandbox:<workspaceId>",
   "reset", 0)`; `sandbox.check` at `30 3 * * *` UTC.
4. **The CLI and its production target**: `apps/server/scripts/sandbox.ts` with `provision
   --count <n>`, `reset`, `status`; `--target prod` re-runs the same command inside the Render
   service through `render ssh <service> --output text -- -o BatchMode=yes '<cmd>'`.
5. **The schedules view**: `GET /api/v1/workspaces/{id}/admin/schedules`, owner-only, returning
   the pg-boss schedule rows (name, cron, time zone) — the same owner-only shape as
   `admin/dead-letters`.
6. **The banner copy**: `appShell.sandbox.banner` = "Sandbox: resets nightly at 03:00 UTC;
   synthetic data only." (replacing the current "Sandbox: synthetic data, reset nightly."),
   `role="note"`, static (not sticky), aligned to the content gutter, warning tokens at AA.
7. **The property names**: `P-SBX-1` (reset is idempotent and complete), `P-SBX-2` (reset
   touches only `is_sandbox = true` workspaces).
8. **Credentials handling**: `.sandbox-credentials.md` at the repo root, gitignored, written only
   by the CLI's `provision` command; no password in any log, audit event or job payload.

## Existing code on this branch

Verify (exists already, may need adjustment):

- `.gitignore` line 9 lists `.sandbox-credentials.md` (R8.7) — verify, not re-add.
- `workspaces.is_sandbox` in `packages/db/src/schema/identity.ts` and `packages/db/src/repo/identity.ts`
  already expose `isSandbox` on the workspace row (R2, R5.2).
- `isPurgeEligible` / `SANDBOX_PROTECTED_UNTIL` in `packages/core/src/retention/` and the sandbox
  skip in `apps/server/src/modules/retention/purge-job.ts` (R7.1, R7.2) — the two-clock-value
  integration test (AC 2) is to be checked against the fixed `Sandbox_Cutoff`, not rewritten.
- `packages/db/src/repo/retention.ts` (`retentionPurge`) already has the Purge_Cascade order
  (exports → pre-flight runs → payment-file links → records, with proposals/decisions by
  `ON DELETE CASCADE`) that `Sandbox_Reset` reuses per batch (R2.4).
- The Job_Runner (`apps/server/src/jobs/registry.ts` `defineJob({ schedule })`,
  `apps/server/src/jobs/boss.ts` `ensureSchedule` with `missed: "once"`, and the `job_timings`
  wrapper) already supports a scheduled job; `missed: "once"` is present at
  `apps/server/src/jobs/boss.ts:75` — confirmed, not to be re-added (R3.1, R3.7, R4.5).
- `apps/server/src/ingest/upload.ts` already splits `ingestUpload` into `checkUpload` (format
  check, no transaction) and `writeUpload(tx, input, checked, hooks)` (the writes, inside a
  caller-supplied transaction) on this branch — this is exactly the seam `Sandbox_Reset` needs to
  write the Seed_Batches inside its own transaction (R1.1, R1.2, R2.6); the mapping-confirm path
  (`apps/server/src/modules/ingest/mapping/routes.ts`) is likewise already split for the same
  reason. Neither needs further change for this ticket beyond calling `writeUpload` from
  `Sandbox_Reset`.
- `apps/server/src/audit/record.ts` already lists `sandbox.reset` and `sandbox.check` in
  `SYSTEM_AUDIT_ACTIONS` on this branch — verify the shape (counts-only data) when `reset.ts` is
  written, not re-add the actions.
- The owner-only admin endpoint pattern in `apps/server/src/admin/dead-letters.routes.ts` and the
  matrix in `apps/server/src/authz/matrix.ts` (`"GET /api/v1/workspaces/{id}/admin/dead-letters":
  { access: "owner", workspace: true, token: null }`) is the template for the Schedules_Endpoint's
  route and matrix row (R9).
- `apps/server/src/modules/identity/workspace-settings.ts` (`PATCH .../settings`) and
  `apps/server/src/modules/structuring/structure.job.ts` (reads `settings?.llmOptIn === true` at
  line 165 to decide whether to pass an LLM port) neither refuse nor ignore the opt-in for a
  sandbox today — R6.1 and R6.2 are new behavior to add here, not already present.
- `apps/web/src/app/Shell.tsx:241-248` renders the banner inline (`membership?.isSandbox ? <div
  role="note" ...>{t("appShell.sandbox.banner")}</div> : null`), not yet a `SandboxBanner.tsx`
  component. `apps/web/src/i18n/en.json:157` holds the old copy "Sandbox: synthetic data, reset
  nightly." and `docs/design/screens/app-shell.md:21,149` repeat it. R10.3 sets the new text; this
  ticket extracts `SandboxBanner.tsx`, updates the i18n value, and updates the screen doc to
  match, keeping the same `role="note"` placement already present in the shell today.
- `data/demo/contractors.csv` and `data/demo/payroll.pain.001.001.09.xml` (M2-24, generated by
  `packages/synth`) are the seed files; `Seed_Definition` pins their sha256, it does not generate
  them.

Does not exist yet, built by this ticket:

- `apps/server/src/sandbox/{seed,reset,provision}.ts`.
- `apps/server/scripts/sandbox.ts` and the root `sandbox:provision` / `sandbox:reset` /
  `sandbox:status` npm scripts.
- The jobs `sandbox.reset`, `sandbox.reset-workspace`, `sandbox.check`.
- The Schedules_Endpoint and its matrix row.
- `apps/web/src/components/SandboxBanner.tsx`.
- `apps/server/test/sandbox.int.test.ts`, `docs/evidence/sandboxes.md`, the `docs/kiro-usage.md`
  entry.

## Architecture

```mermaid
flowchart TB
    subgraph "apps/server/src/sandbox"
        seed["seed.ts\nSEED_DEFINITION, pinned sha256,\ncheckSeedFiles"]
        reset["reset.ts\nresetSandbox(tx, workspaceId)\nsandboxSnapshot(tx, workspaceId)"]
        provision["provision.ts\nprovisionJudgeSandboxes(n)\nensureCheckSandbox()"]
    end

    subgraph "apps/server/src/jobs"
        resetJob["sandbox.reset\n(schedule 0 3 * * * UTC)"]
        resetWsJob["sandbox.reset-workspace"]
        checkJob["sandbox.check\n(schedule 30 3 * * * UTC)"]
        registry["registry.ts defineJob(schedule?)"]
        boss["boss.ts ensureSchedule (missed: once)"]
    end

    subgraph "apps/server/src/ingest"
        upload["upload.ts\ncheckUpload / writeUpload(tx, ...)"]
    end

    retentionRepo["packages/db/src/repo/retention.ts\nretentionPurge (Purge_Cascade)"]

    subgraph "apps/server/scripts"
        cli["sandbox.ts\nprovision | reset | status\n--target prod -> render ssh"]
    end

    subgraph "apps/server/src/admin"
        schedulesRoute["schedules.routes.ts\nGET admin/schedules (owner)"]
    end

    subgraph "apps/web/src/components"
        banner["SandboxBanner.tsx"]
    end

    seed --> reset
    reset -- "per-batch purge" --> retentionRepo
    reset -- "re-seed, same tx" --> upload
    resetJob -- "enqueues per sandbox" --> resetWsJob
    resetWsJob -- "calls, one tx" --> reset
    checkJob -- "reads Seed_Batches of Check_Sandbox" --> reset
    provision --> seed
    cli --> provision
    cli --> reset
    registry --> boss
    resetJob --> registry
    resetWsJob --> registry
    checkJob --> registry
    schedulesRoute -. "pg-boss getSchedules()" .-> boss
```

### Decision: `Sandbox_Reset` purges through the existing repository, not a parallel path

`packages/db/src/repo/retention.ts`'s `retentionPurge` already deletes a batch's exports,
pre-flight runs and payment-file links (both sides) and its records (cascading proposals and
decisions), in the order the `retention` design fixed. `Sandbox_Reset` calls this same repository
function once per batch of the workspace (including a batch already `purged`, so its tombstone
row is removed too — a sandbox has no retained tombstones, unlike a production purge), rather than
re-implementing the cascade. This keeps the cascade defined in exactly one place and means a
change to the purge order is automatically picked up by the nightly reset.

### Decision: the reset writes the seed through `writeUpload`, inside its own transaction

`apps/server/src/ingest/upload.ts` was already split on this branch into `checkUpload` (the format
check, run outside any transaction, since it can be slow and this ticket's engineering standard
forbids slow work inside a transaction) and `writeUpload(tx, input, checked, hooks)` (the batch
row, its `batch.uploaded` audit event, and the parse-job enqueue, all inside a transaction the
caller owns). `Sandbox_Reset` runs `checkUpload` for both Seed_Batches before opening its
transaction (the sha256 pin check of R1.4 happens here — a mismatch raises before any row is
touched), then opens one transaction that locks the workspace row, purges every existing batch,
and calls `writeUpload(tx, ...)` twice for the Seed_Batches, finishing with the one `sandbox.reset`
audit event. This is why `writeUpload` exists as a separate export from `ingestUpload`: the normal
upload path still calls `ingestUpload` (which opens its own transaction), while the sandbox reset
supplies the transaction it is already inside.

### Decision: `sandboxSnapshot` excludes ids and timestamps by hashing a canonical projection

`sandboxSnapshot(tx, workspaceId)` selects, for the workspace: per batch, the record count by
status; per record, the proposal count by field and provenance kind; and the decision count by
action. It builds a plain object keyed by these stable dimensions (no row id, no `created_at`,
no `updated_at`), serializes it with the project's existing `stableStringify` (sorted keys, used
already for `audit_events.data_hash`), and SHA-256s the result. Two workspaces seeded from the
same files and never touched compare equal under this hash; a workspace with one extra decision,
or one proposal moved to a different provenance kind, does not.

### Decision: `Reset_Job` fans out, `Reset_Workspace_Job` does the work, keyed for idempotent redelivery

Splitting the nightly tick (`Reset_Job`, no workspace in its payload, one job per tick) from the
per-workspace work (`Reset_Workspace_Job`, keyed `(nilBatchId, "sandbox:<workspaceId>", "reset",
0)`) gives each sandbox its own job-timings row, its own retry budget, and a pg-boss
`singletonKey` that makes a second delivery of the same night's job a no-op against the already-
reset state (R3.6) — this is the job-level idempotence, and it is why P-SBX-1's `reset(reset(s)) =
reset(s)` law is the right property to prove once in `reset.ts`, rather than re-proving redelivery
safety separately.

### Decision: the Schedules_Endpoint and the LLM-off rule follow existing templates exactly

The Schedules_Endpoint copies the owner-only, `token: null` shape of
`GET /api/v1/workspaces/{id}/admin/dead-letters` (`apps/server/src/authz/matrix.ts:201-205`) rather
than inventing a new access level. The LLM-off rule adds one condition at each of the two existing
call sites rather than a new workspace-settings concept: `structure.job.ts` computes
`optIn: settings?.llmOptIn === true && !workspace.isSandbox` (R6.1), and
`workspace-settings.ts`'s `PATCH .../settings` returns 409 and does not call `setLlmOptIn` when
`llmOptIn: true` is requested for a sandbox (R6.2).

## Components and Interfaces

```ts
// apps/server/src/sandbox/seed.ts
export interface SeedFile {
  readonly path: string; // repo-relative, e.g. "data/demo/contractors.csv"
  readonly sha256: string; // pinned
}
export interface SeedBatchSpec {
  readonly file: SeedFile;
  readonly kind: "master_list" | "payment_file";
  readonly mapping: "auto" | "review"; // "review" = mapping-confirm path with detected columns
  readonly packId: string;
  readonly packVersion: string;
  readonly form: "structured" | "hybrid" | null; // null for a payment file
}
export const SEED_MASTER_LIST: SeedBatchSpec; // contractors.csv, cbpr-plus-generic, structured, review
export const SEED_PAYMENT_FILE: SeedBatchSpec; // payroll.pain.001.001.09.xml, core-minimal, auto
export const SEED_BATCHES: readonly [SeedBatchSpec, SeedBatchSpec];
export const SEED_PURGE_AFTER: string; // "2027-01-30"

/** Reads both seed files and throws SeedIntegrityError on any sha256 mismatch (R1.4). */
export function checkSeedFiles(): Promise<readonly { spec: SeedBatchSpec; bytes: Buffer }[]>;
export class SeedIntegrityError extends Error {
  constructor(path: string, pinned: string, actual: string);
}

// apps/server/src/sandbox/reset.ts
export interface SnapshotCounts {
  readonly batches: ReadonlyArray<{ status: string; records: number }>;
  readonly proposalsByFieldAndProvenance: ReadonlyArray<{ field: string; kind: string; count: number }>;
  readonly decisionsByAction: ReadonlyArray<{ action: string; count: number }>;
}
/** Content hash of a workspace's records, proposals and decisions; no row id, no timestamp (R1.6). */
export function sandboxSnapshot(tx: Tx, workspaceId: string): Promise<string>;

export type ResetOutcome =
  | { readonly ok: true; readonly counts: { readonly batchesPurged: number; readonly batchesSeeded: number } }
  | { readonly ok: false; readonly reason: "not_sandbox" | "not_found" };
/** Refuses on a non-sandbox or missing workspace, changing no row (R2.2, R2.3, P-SBX-2). */
export function resetSandbox(tx: Tx, workspaceId: string): Promise<ResetOutcome>;

// apps/server/src/sandbox/provision.ts
export interface JudgeCredential {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly email: string;
  readonly password: string; // plaintext, returned once, never logged (R5.8)
}
/** Ensures n Judge_Sandboxes exist; a second run with the same n creates none more (R5.9). */
export function provisionJudgeSandboxes(tx: Tx, count: number): Promise<readonly JudgeCredential[]>;
/** Ensures the one Check_Sandbox ("synthetic-check") exists, with a passwordless system user. */
export function ensureCheckSandbox(tx: Tx): Promise<{ workspaceId: string }>;
```

```ts
// apps/server/src/jobs/sandbox-reset.ts
export const RESET_JOB = "sandbox.reset";
export const RESET_WORKSPACE_JOB = "sandbox.reset-workspace";
export const NIL_BATCH_ID = "00000000-0000-0000-0000-000000000000";
export function sandboxPackRef(workspaceId: string): string; // `sandbox:${workspaceId}`

// apps/server/src/jobs/sandbox-check.ts
export const CHECK_JOB = "sandbox.check";
```

```ts
// apps/server/src/admin/schedules.routes.ts
// GET /api/v1/workspaces/{id}/admin/schedules — owner, token: null (matches dead-letters' shape)
export interface ScheduleRow {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
}
```

```tsx
// apps/web/src/components/SandboxBanner.tsx
export function SandboxBanner(): JSX.Element; // role="note", static, content-gutter aligned
```

## Data Models

No new tables. `workspaces.is_sandbox` (existing) and `batches.purge_after` (existing, set by the
`batches_set_purge_after` trigger on insert, overridden to `2027-01-30` for seed batches per R1.5 /
R7.3 the same way any caller-chosen `purge_after` is accepted by that trigger) carry everything
this ticket needs. `audit_events` gets two new `action` values already present in
`SYSTEM_AUDIT_ACTIONS` on this branch: `sandbox.reset` (`data`: `{ batchesPurged, batchesSeeded }`)
and `sandbox.check` (`data`: `{ outcome: "passed" | "failed" }`).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: P-SBX-1 reset is idempotent and complete

FOR ALL Sandbox_Workspaces `s`, and FOR ALL finite sequences of random review actions applied to
`s` after it is seeded, THE Sandbox_Reset SHALL satisfy: once the parse, structuring and report
jobs of the Seed_Batches have run to completion, the Snapshot_Hash of `reset(s)` equals the
Snapshot_Hash of the seed snapshot, and the Snapshot_Hash of `reset(reset(s))` equals the
Snapshot_Hash of `reset(s)`.

**Validates: Requirements 1.6, 2.9, 2.10, 2.11**

### Property 2: P-SBX-2 reset touches only sandbox workspaces

FOR ALL workspaces `w` with `is_sandbox = false`, and FOR ALL Sandbox_Reset requests naming any
workspace (including `w` itself, a different non-sandbox workspace, or a sandbox workspace), THE
Sandbox_Reset SHALL satisfy: if the named workspace is not `w`, the Snapshot_Hash of `w` is
unchanged; and if the named workspace is `w`, the request is refused and no row of any table is
changed.

**Validates: Requirements 2.2, 2.12, 2.13**

### Reflection on Redundancy

The prework identified five requirements clauses under the ticket's two named properties (R2.9,
R2.10, R2.11 under P-SBX-1; R2.2, R2.12, R2.13 under P-SBX-2). R2.9 ("reset produces the seed
snapshot") and R2.11 ("reset after random review actions produces the seed snapshot") are the same
law once the generator is allowed to apply zero review actions, so P-SBX-1 is stated as a single
property over "zero or more review actions" rather than two properties — R2.9 is the `n = 0` case
of R2.11's generator, not a separate law. R2.10 (`reset∘reset = reset`) is kept as the second half
of the same property statement, not a third property, because both halves share the same test
fixture (a seeded, possibly-reviewed sandbox) and the same oracle (`sandboxSnapshot`); splitting
them would duplicate the fixture for no added coverage. For P-SBX-2, R2.2 (refuse + no row change
for the named non-sandbox workspace) and R2.13 (no row change for any non-sandbox workspace named
in a request) are the same "no row change" clause from two requirement numbers (one ticket-scope,
one property-labelled) and are stated once; R2.12 (snapshot of an *other*, untouched non-sandbox
workspace `w` is unchanged while some *other* workspace is reset) is the genuinely distinct
"blast radius" half and is kept as the property's second clause, since a bug that reset every
`is_sandbox = false` workspace instead of refusing would pass a narrow R2.2-only test but fail
R2.12.

## Test Plan for Correctness Properties

Both properties run against real Postgres (R1's traceability row requires "real Postgres", not
mocks — matching the `retention` and `domain-core` specs' own use of a real database for
transaction- and cascade-shaped properties) in
`apps/server/test/sandbox.int.test.ts`, using `fast-check` with `fc.asyncProperty`, `numRuns: 25`
(the ticket's AC 1 asks only that the properties "pass on real Postgres" with no numeric floor
stated in the ticket or `.prp/M3-09.md`; each run drives one real `resetSandbox` transaction plus
job completion, so the floor is set by cost, not the steering's general default — 25 is at least
the steering floor of 100 only for pure, in-memory properties; here it is stated explicitly as the
ticket-specific floor, documented inline in the test file's `numRuns` constant with a comment
pointing at this paragraph).

Domain arbitraries (`apps/server/test/sandbox.arbitraries.ts`, no bare `fc.string()`):

- `arbReviewAction`: one of `approve`, `edit(field, value)`, `reject(reason)`, `markUnknown`, drawn
  over a small closed set of record fields and over address-line-shaped values built from the
  shared domain generators already used elsewhere in the repo (whitespace runs of 1, 2 and 3 or
  more, tabs, NBSP; CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics letters; NFC and
  NFD forms; lengths around 15/16/17, 34/35/36 and 69/70/71 — reusing
  `packages/core/test/arbitraries.ts`'s generators rather than redefining them).
- `arbReviewSequence`: `fc.array(arbReviewAction, { minLength: 0, maxLength: 20 })` — the `0`
  length covers R2.9's unreviewed case inside the same generator, per the reflection above.
- `arbWorkspaceId`: `fc.uuid()` restricted (by a `filter`) to ids created fresh per test run (a
  freshly provisioned sandbox or non-sandbox workspace), never a literal `fc.string()`.

Planted-bug recording: the task that adds each property's test records, before restoring the real
implementation, one deliberately wrong implementation, its counterexample and its seed in the
table below (filled in when the task runs; placeholders here per the steering's requirement that
the design reserve the table).

| Property | Planted bug | Expected failure shape |
|---|---|---|
| P-SBX-1 | `sandboxSnapshot` includes `records.id` or `records.created_at` in the hashed projection | Two independently-reset sandboxes (same seed, zero review actions, different workspace ids) hash unequal even though their content is identical; `fc.check` reports `failed: true` — table and seed recorded in the task. |
| P-SBX-1 | `resetSandbox` does not delete a batch already in status `purged` before re-seeding | After one review action followed by two resets, `reset(reset(s))` leaves an extra stale batch row, so its Snapshot_Hash differs from `reset(s)`'s; `fc.check` reports `failed: true` — table and seed recorded in the task. |
| P-SBX-2 | `resetSandbox` checks `is_sandbox` after, not before, purging batches (purges first, refuses second) | A non-sandbox workspace named in a reset request loses its batches even though the function returns `{ ok: false }`; `fc.check` reports `failed: true` — table and seed recorded in the task. |
| P-SBX-2 | `Reset_Job`'s no-`workspaceId` fan-out selects workspaces by `name <> 'synthetic-check'` instead of `is_sandbox = true` | A manually created non-sandbox workspace named anything other than `synthetic-check` gets reset by the nightly tick, changing its Snapshot_Hash; `fc.check` reports `failed: true` — table and seed recorded in the task. |

Test names contain the property ID verbatim: `P-SBX-1 reset is idempotent and complete`,
`P-SBX-2 reset touches only sandbox workspaces`, each tagged
`Feature: judge-sandboxes, Property 1: P-SBX-1 ...` / `Property 2: P-SBX-2 ...` per the steering's
tag format.

## Error Handling

- **Seed integrity (R1.4)**: `checkSeedFiles` throws `SeedIntegrityError` naming the file path and
  both hashes; `Sandbox_Reset` and `Sandbox_Provisioner` let it propagate uncaught (fail loud,
  before any transaction opens), and the CLI prints it to stderr and exits non-zero.
- **Reset of a non-sandbox or missing workspace (R2.2, R2.3)**: `resetSandbox` returns
  `{ ok: false, reason }` rather than throwing, since this is an expected, non-exceptional request
  outcome the CLI and the job handler both need to branch on without a try/catch; the
  `Reset_Workspace_Job` handler logs a warning and does not retry on `not_sandbox` or `not_found`
  (retrying would not change the outcome).
- **Concurrent reset of the same workspace**: the workspace-row lock (R2.1, `SELECT ... FOR
  UPDATE`) makes a second concurrent reset wait, not fail; it then runs against the
  already-reset state and produces the same outcome (the P-SBX-1 idempotence law), so no special
  error path is needed.
- **Job failure mid-reset**: the whole reset is one transaction; any error rolls back every step,
  leaving the workspace exactly as it was before the attempt, and the Job_Runner's existing retry
  with backoff (`apps/server/src/jobs/registry.ts`) retries the whole `Reset_Workspace_Job` from
  the start.
- **LLM opt-in on a sandbox (R6.2)**: `PATCH .../settings` returns HTTP 409 with a `problem+json`
  body (the existing `problems()` helper) naming the conflict, and does not call
  `setLlmOptIn`, matching the existing `problems(400, 401, 403, 404)` pattern extended with 409.
- **Check_Job failure (R4.4)**: a missing, non-`ready_for_review`, or wrong-count Seed_Batch
  writes a `sandbox.check` / `failed` audit event and logs an error at `error` level; it does not
  throw past the job handler (a failed daily check is a signal to look at, not a condition to
  retry-storm on), matching the existing dead-letter/retry budget for other jobs.

## Testing Strategy

**Property tests** (`apps/server/test/sandbox.int.test.ts`, real Postgres, `fast-check`,
`numRuns: 25` as justified above): P-SBX-1 and P-SBX-2, per the Test Plan above.

**Unit and integration tests** (example-based, per the prework's non-property classifications):

- `seed.ts`: `checkSeedFiles` passes on the real pinned files; a one-byte-mutated copy raises
  `SeedIntegrityError` naming the file and both hashes (R1.4 edge case).
- `reset.ts`: reset of a non-existent workspace id is a no-op returning `{ ok: false, reason:
  "not_found" }` (R2.3); the one `sandbox.reset` audit event's `data` holds counts only, no ids or
  text (R2.7); member sessions are byte-identical before and after a reset (R2.8); the workspace
  row lock serializes two concurrent resets (R2.1).
- `jobs/sandbox-reset.ts`: `Reset_Job` with a `workspaceId` payload enqueues exactly one
  `Reset_Workspace_Job` (R3.2); without one, enqueues exactly one per existing `is_sandbox = true`
  workspace and none for non-sandbox workspaces (R3.3); the derived `singletonKey` matches
  `(nilBatchId, sandboxPackRef(workspaceId), "reset", 0)` (R3.4); redelivering the same key twice
  leaves the same Snapshot_Hash as one delivery (R3.6, an instance of P-SBX-1's law, checked here
  at the job-handler level with one concrete example rather than re-run as a property); one
  `job_timings` row per attempt of each job kind (R3.7), reusing the existing job-timings test
  pattern (`apps/server/test/job-timings.int.test.ts`).
- `jobs/sandbox-check.ts`: both Seed_Batches `ready_for_review` with expected counts writes
  `sandbox.check` / `passed` (R4.3); each of missing / wrong-status / wrong-count writes `failed`
  and logs an error (R4.4, three examples); the schedule is registered at `30 3 * * *` UTC (R4.1).
- `provision.ts`: `provisionJudgeSandboxes(tx, 6)` creates 6 workspaces with `is_sandbox = true`,
  LLM opt-in off, one owner-role judge user each, a ≥20-character argon2id-hashed password, and
  returns the credentials (R5.1-R5.4, R5.7); a second call with the same count creates none more
  (R5.9); `ensureCheckSandbox` creates exactly one `synthetic-check` workspace with a passwordless
  system user, idempotently (R5.5); no generated password appears in captured log output across a
  provisioning run (R5.8, grepped per the ticket's validation gate).
- `scripts/sandbox.ts`: `provision` writes `.sandbox-credentials.md` and prints no password to
  stdout/stderr/log (R8.3, R8.4); `status` prints the sandbox count and each workspace's last
  reset time and outcome, with no credential (R8.5, R8.6); `--target prod` shells out through
  `render ssh` with the same subcommand (R8.2, mocked `child_process` in the unit test).
- `admin/schedules.routes.ts`: an owner gets 200 with the pg-boss schedule rows; a non-owner gets
  403 (R9.1, R9.2); one matrix row exists for the route (R9.3), following the
  `admin/dead-letters` test pattern (`apps/server/test/authz-matrix.test.ts`).
- `workspace-settings.ts` / `structure.job.ts`: a structuring job on a sandbox workspace with
  `llmOptIn: true` stored still runs with no LLM port (R6.1); a `PATCH .../settings { llmOptIn:
  true }` on a sandbox workspace returns 409 and leaves the stored setting unchanged (R6.2);
  existing quota tests are unchanged for a sandbox workspace (R6.3, verifying no new branch was
  added, not adding one).
- `SandboxBanner.tsx` (`apps/web/src/components/SandboxBanner.test.tsx`): renders when
  `membership.isSandbox` is true, renders nothing otherwise (R10.1, R10.2); shows the i18n key's
  text verbatim (R10.3); has `role="note"` inside a landmark, with the updated copy (R10.4); the
  `ui-reviewer` sub-agent is run against the app shell with and without the banner, per the
  ticket's AC 6, for contrast (AA) and focus (WCAG 2.2 SC 2.4.11) rather than a property test —
  UI rendering is explicitly out of PBT's scope per the workspace steering.

**Why PBT does not apply to most of this ticket**: outside P-SBX-1/P-SBX-2, every other
acceptance criterion is either infrastructure/configuration (cron registration, gitignore,
owner-only route wiring), a one-shot operational step (production provisioning and reset), or UI
rendering (the banner) — none vary meaningfully across a large input space in a way that 100+
generated inputs would expose bugs 2-3 examples would not, per the prework above.
