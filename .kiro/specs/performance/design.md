# Design Document

## Overview

Performance (M3-08) builds Load_Runner, a dependency-free Node 24 script that drives the real 4x35
API through six scenarios (S1–S6), checks the results against the R2/R3 targets of
`docs/architecture.md` §1, and writes `evals/reports/load.json` and `docs/evidence/load-test.md`. It
runs once against a local Rehearsal_Container (`docker run --cpus 1 --memory 2g --memory-swap 2g`,
`MODE=all`) before the same code, with `--target prod`, runs against production. Every batch it
creates is recorded and removed through the retention Purge_Path at the end.

The runner's pure logic — percentile computation, the P-LOAD-1 distinctness assertion, 429/error
accounting, and target-verdict comparison — lives in plain functions with no I/O, importable by
`vitest`/`fast-check` without the runner's `fetch` or `child_process` calls. The scenarios and the
HTTP client are thin and are exercised only by the rehearsal and production runs themselves, per the
ticket's `INTEGRATION`/no-PBT guidance for network-bound code.

A small fix is in scope: the ticket asks that `packages/synth` accept `--rows` up to 20,000. It
already does — see "Verified: synth row limit" below — so this spec makes no change there.

## Reconciliation with requirements

`requirements.md` (written by the prior step) defines S1/S2 timing as starting "from the instant the
upload request is sent" (R5.7) and defines S4 timing generically as request-to-response (R5.8), which
does not fit a pre-flight that runs as an async job. The ticket's actual method, confirmed in this
design, is:

- **S1/S2**: time starts at the upload request, continues through `PUT mapping` (confirming suggested
  columns, pack `cbpr-plus-generic@1.1.0`, form `structured`), and ends at the first list-poll
  (`GET /workspaces/{id}/batches`, 1 Hz) that reports the batch `ready_for_review`. R5.7's "upload
  request is sent" start point is kept; its implication that nothing happens between upload and the
  poll is corrected by this design, since the mapping confirmation is required to reach
  `ready_for_review` at all (M2-05).
- **S4**: time starts at `POST .../preflight` (pack `nordea@1.1.0`) and ends when the pre-flight job
  reaches `done`, read from `GET /workspaces/{id}/preflight-runs/{runId}` via the job id returned by
  the start call, not from "the instant the full response body is received" (R5.8), because starting
  a pre-flight returns a job reference, not the result.

Requirement criteria that must be amended to match this design, listed without editing
`requirements.md`:
- **R5.7**: add that the elapsed time includes a successful `PUT mapping` call between the upload and
  the first poll.
- **R5.8**: split so it no longer covers S4; S4's timing (start of `POST .../preflight` to the job's
  `done` status) needs its own criterion. R5.8 as worded continues to describe S3's Review_Action
  timing correctly.

No other acceptance criterion in `requirements.md` conflicts with this design.

## Verified: synth row limit

`packages/synth/src/generate.ts:146` already defines `export const MAX_ROWS = 20_000;` and
`generate()` throws a `RangeError` outside `1..MAX_ROWS` (line 149-150). `cli.ts:27` rejects
`--rows` outside `1..MAX_ROWS` with a message naming the range. The id width rule (`generate.ts:151`)
keeps 4 digits through 9,999 rows and widens to 5 only above that, so `--seed 42 --rows 500` stays
byte-identical to the Demo_Set. R13's acceptance criteria are already met by the current code; this
design plans no change to `packages/synth`.

## Architecture

```mermaid
flowchart TD
    CLI["scripts/load/run.mjs\n(--target, --quick, --out, --only, --cleanup-check, --health)"]
    LIB["scripts/load/lib.mjs\npure: percentile, sha256Distinct,\nthrottleAccounting, targetVerdict\nio: httpClient, sessions, poll, synth-spawn"]
    S1["s1.mjs"]
    S2["s2.mjs"]
    S3["s3.mjs"]
    S4["s4.mjs"]
    S5["s5.mjs"]
    S6["clear-500.spec.ts (Playwright)"]
    TARGET["Load_Target\n(Rehearsal_Container or production)"]
    REPORT["evals/reports/load.json"]
    EVID["docs/evidence/load-test.md"]
    RUNLOG[".review/M3-08/run-<id>.json"]

    CLI --> LIB
    LIB --> S1 & S2 & S3 & S4 & S5
    CLI --> S6
    S1 & S2 & S3 & S4 & S5 & S6 --> TARGET
    CLI --> REPORT
    CLI --> RUNLOG
    CLI -.manual screenshots.-> EVID
    RUNLOG -->|purge at run end| TARGET
```

### Module layout

- `scripts/load/lib.mjs` — shared client and pure functions (see Components).
- `scripts/load/scenarios/s1.mjs` … `s6` is `scripts/load/clear-500.spec.ts` (Playwright, not a
  `.mjs` module, per the ticket).
- `scripts/load/run.mjs` — CLI entry: parses flags, loads `.env`, resolves the target, runs the
  requested scenarios in order, writes the report, runs cleanup.

### Local vs. production target

| | Local (`--target local`) | Production (`--target prod`) |
|---|---|---|
| Load_Target | Rehearsal_Container: the `Dockerfile` image, `docker run --cpus 1 --memory 2g --memory-swap 2g`, `MODE=all`, against `make up PORT_OFFSET=<n>` Postgres | `APP_BASE_URL` |
| Credentials | Runner seeds a synthetic local e2e owner the way `apps/web/e2e/global-setup.ts` does (same `hash()` call, same workspace name `e2e`) — no `E2E_USER_EMAIL`/`PASSWORD` needed locally | `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` from `.env`, dedicated `e2e` workspace, LLM off |
| Spend | $0 (local containers only) | $0 (LLM off for the `e2e` workspace; rehearsal required first) |
| Purpose | `--quick` rehearsal, required once per commit before a prod run (R2.7) | The numbers the report and evidence document quote |

`run.mjs` loads `.env` itself (the main checkout's `.env`, resolved relative to the repo root even
when `run.mjs` executes from this worktree) and never prints a value it reads, matching R1.2.

## Components and Interfaces

### `scripts/load/lib.mjs` — pure functions (no I/O, unit/property-testable)

```ts
// Nearest-rank percentile (R5.10). p in [0,100]. Throws on an empty array.
function percentile(sortedAscendingMs: number[], p: number): number

// Summarizes a list of raw (unsorted) elapsed times into {n, p50, p95, max}.
function summarize(elapsedMs: number[]): { n: number; p50: number; p95: number; max: number }

// P-LOAD-1 (R3.2-R3.4): throws naming the two seeds when two entries share a sha256; otherwise
// returns the entries unchanged. Pure given the already-computed {seed, sha256} pairs.
function assertDistinctSha256(
  files: { seed: number; sha256: string }[],
): { seed: number; sha256: string }[]

// 429 accounting (R4.2-R4.5): given a sequence of request outcomes, returns the count of
// Throttled_Responses and the total wait time added to elapsed time. Pure: outcomes are
// {status, retryAfterSeconds}[], already observed by the I/O layer.
function accountThrottling(
  outcomes: { status: number; retryAfterSeconds?: number }[],
): { throttled429: number; waitedMs: number }

// S5 error classification (R7.1): a failed request is 5xx, a 429, a transport failure, or a
// response that breaks the operation's contract (the caller passes a per-operation contract check).
function isS5Error(outcome: { status: number; transportFailed: boolean; contractOk: boolean }): boolean

// Target verdict (R6, R10.1-R10.4): compares a measured value against a target with a fixed
// comparator ("lte" for latency/error-rate targets, "eq" for the dead-letter target of 0).
function targetVerdict(
  measured: number,
  target: number,
  comparator: "lte" | "eq",
): { met: boolean; measured: number; target: number }

// Summary_Line (R10.2-R10.3, R8.7): renders one line per target, "met" or "missed", with the
// measured number unrounded in the target's favour.
function summaryLine(
  results: { name: string; verdict: { met: boolean; measured: number; target: number } }[],
): string
```

### `scripts/load/lib.mjs` — I/O helpers (used by scenarios, not unit-tested as properties)

- `loadEnv()` — reads `.env` from the repo root, validates `APP_BASE_URL` /
  `E2E_USER_EMAIL` / `E2E_USER_PASSWORD` are present for `--target prod` (R1.5), never logs a value.
- `health(baseUrl)` — `GET /healthz`; returns `{ healthy, commitSha, instanceSize }`.
- `createSessions(baseUrl, creds, count)` — signs in `count` times (`POST /api/v1/sessions` or
  equivalent), respecting the 5/min login limit; returns an array of cookie-jar-bearing clients. Used
  to make the 5 Sessions of S3 and to map 20 Virtual_Users of S5 onto those same 5 Sessions
  round-robin (R4.6, "one test account").
- `requestWithThrottleWait(client, req)` — issues one HTTP request; on 429, sleeps for
  `Retry-After` seconds, retries, and reports `{status, retryAfterSeconds, elapsedMs}` including the
  wait in `elapsedMs` (R4.2, R4.4). S5 callers use a non-waiting variant that counts the 429
  immediately as an error (R4.3) instead of retrying.
- `pollBatchesUntilReady(client, workspaceId, batchIds, intervalMs = 1000)` — polls
  `GET /workspaces/{id}/batches` once per second for *all* tracked batch ids at once (R-equivalent of
  "polls the batch list once per second for all its batches, not each batch"), returns the
  wall-clock time each batch id took to reach `ready_for_review`, resolution 1 s (stated in the
  report).
- `spawnSynth(seed, rows, outDir)` — shells out to
  `npm run synth -w packages/synth -- --seed <seed> --rows <rows> --out <outDir>` via
  `child_process.execFileSync`; returns the written file path.
- `sha256File(path)` — `node:crypto` `createHash("sha256")` over the file's bytes.
- `recordBatch(runLogPath, batchId)` — appends a batch id to `.review/M3-08/run-<id>.json` before the
  next request is sent (R11.1).
- `purgeRecordedBatches(client, runLogPath)` / `cleanupCheck(client, runLogPath)` — see Cleanup below.

### Scenario modules

Each `sN.mjs` exports `async function run(ctx, opts): Promise<RawResult>` where `ctx` carries the
HTTP client(s), workspace id, and run log, and `opts` carries `{ quick }` (quick ⇒ n = 1, R1.4).
`RawResult` is scenario-specific raw timing arrays plus side counts (throttled429, dead-letter count,
etc.); `run.mjs` calls `summarize()` on the timing arrays to build the report entry.

- **`s1.mjs`**: 10 (quick: 1) distinct 500-row Load_Files. Per file: `spawnSynth` → `sha256File` →
  (after all 10 are generated) `assertDistinctSha256` → upload
  (`POST /workspaces/{id}/batches`, recording the batch id via `recordBatch` before the next request,
  R11.1) → `PUT mapping` with suggested columns, pack `cbpr-plus-generic@1.1.0`, form `structured` →
  start the 1 Hz poll. Elapsed time = poll-detected-ready timestamp − upload-request-sent timestamp.
- **`s2.mjs`**: same shape as S1, 3 (quick: 1) distinct 20,000-row Load_Files. After all three reach
  `ready_for_review` or time out, reads `GET /workspaces/{id}/admin/dead-letters` and
  `GET /workspaces/{id}/batches/{batchId}/status` (the `jobs.failed`/`jobs.dead` counts from
  `apps/server/src/batches/status.ts:26-31`) for each S2 batch, recording both sources (see Dead
  letters below).
- **`s3.mjs`**: 300 (quick: 1) Review_Actions (approve, edit, unknown, and bulk-approve of 50) spread
  over the 5 Sessions from `createSessions`, run concurrently. Approve/edit/unknown use
  `POST /workspaces/{id}/records/{recordId}/decisions`; bulk-approve uses
  `POST /workspaces/{id}/batches/{batchId}/bulk-approve`. Each request goes through
  `requestWithThrottleWait`; elapsed time per action includes any 429 wait (R4.4), and the
  scenario's `throttled429` count is the sum.
- **`s4.mjs`**: 10 (quick: 1) pre-flights of one 500-transaction `payroll.pain.001.001.09.xml`
  Load_File generated by synth with a unique MsgId per run. Per iteration:
  `POST /workspaces/{id}/batches/{batchId}/preflight` (pack `nordea@1.1.0`) starts a job; the scenario
  polls `GET /workspaces/{id}/preflight-runs/{runId}` until status `done`. Elapsed time = `done`
  timestamp − `POST` request-sent timestamp.
- **`s5.mjs`**: 20 Virtual_Users for 5 minutes (quick: 1 user, shortened to one cycle), each mapped
  onto one of the 5 Sessions round-robin, mixing S1/S3/S4-style operations at R3 launch rates with
  human-paced think time between actions (think time value is a named constant, reported in the
  evidence document per the open point on derivation). Uses the non-waiting throttle variant: a 429
  is `isS5Error` immediately (R4.3), no retry. Reports per-endpoint elapsed times and the overall
  error rate via `summarize` plus `isS5Error` counts.
- **`clear-500.spec.ts`**: Playwright, keyboard-only. Uploads (or reuses an S1 batch already at
  `ready_for_review`), bulk-approves the auto-approvable proposals, then resolves the remaining
  proposals one by one from a recorded decision table (approve/edit/unknown), by keyboard. Reports
  wall time from the first bulk-approve keystroke to the last proposal's resolution, labelled
  "scripted, excludes human reading time" (R5.9).

### Rate limits as part of the system under test

One E2E_User account means one set of per-user buckets (`apps/server/src/security/rate-limit.ts:27-33`:
`api` 300/min, `upload` 10/min per user; `loginIpEmail` 5/min). The runner:
- Creates exactly 5 Sessions by 5 sign-ins total per run (not per scenario), staying inside the
  5/min login limit (R4.6); S3's 5 concurrent sessions and S5's 20 virtual users both reuse these
  same 5 Sessions.
- Never asks for a rate-limit exemption (R4.1); 429s are expected, especially in S2 (10 uploads/min
  cap met by S1's 10 uploads) and S5.
- Reports `throttled429` per scenario (R4.5) and records in the evidence document that all Sessions
  of the one E2E_User share its `api` and `upload` buckets (R4.7).

### Dead letters: two sources, both recorded

Per the ticket's note (BL-01 7191123123), the design uses two distinct sources and labels each:
- **`dead-letters` source**: `GET /workspaces/{id}/admin/dead-letters` (owner-only,
  `apps/server/src/admin/dead-letters.routes.ts:4`), read before S1 starts and after S5 ends; the
  count is the growth in entries for the E2E_Workspace's batches.
- **`jobs.failed`/`jobs.dead` source**: the batch status counts
  (`apps/server/src/batches/status.ts:26-31`, exposed at
  `GET /workspaces/{id}/batches/{batchId}/status`), summed across every batch the run created,
  read at the same before/after points.

Both numbers go into the Load_Report under distinct keys (`deadLetters.fromAdminRoute`,
`deadLetters.fromBatchStatus`), and the evidence document states which is which. R7.3's "read the
Dead_Letter_List" is satisfied by the admin-route source; the batch-status source is additional
corroboration, not a replacement, since a dead job can in principle be purged from the dead-letter
list before the run reads it.

This requires the E2E_User to be an **owner** (not merely a reviewer) of the `e2e` workspace, per
`apps/server/src/authz/matrix.ts:201-203`. The design records this as a precondition the `e2e`
workspace must satisfy (open point 2 of `requirements.md` is resolved this way); `Prerequisite_Check`
does not verify the role, so the local prerequisite check is unchanged and the runner itself fails
the run with a clear message if the dead-letters route returns 403.

### Memory evidence

- **Local**: `docker stats --no-stream` sampled once per second for the Rehearsal_Container's
  container id during the rehearsal run, written to the rehearsal's console output (not the
  production Load_Report, since the rehearsal result is marked `rehearsal: true` and is not a claim).
- **Production**: a screenshot of the Render memory graph and the Render CPU graph for the run
  window, taken by hand after the run (the runner holds no Render credential, per open point 5 of
  `requirements.md`), saved to `docs/evidence/load-test/*.png` and referenced from
  `docs/evidence/load-test.md`, with the S2 window's peak memory visibly under the 2 GB limit.

### Cleanup

- Every batch id created by any scenario or by `clear-500.spec.ts` is appended to
  `.review/M3-08/run-<id>.json` (one file per run, `<id>` a timestamp-based run id) by `recordBatch`
  before the next request is sent (R11.1).
- At the end of a run (success or failure), `run.mjs` calls `purgeRecordedBatches`, which — per the
  open point below — invokes whatever Purge_Path the running code already exposes for a batch, best
  effort, and does not touch batches not in its own run log (R11.3).
- `--cleanup-check` reads `.review/M3-08/run-<id>.json` (most recent, or `--out`-paired) and asks the
  API about every id (`GET /workspaces/{id}/batches/{batchId}/status` or equivalent); any id that
  comes back as existing in a state other than a tombstone makes the check exit non-zero (R11.4,
  R11.5).

**Open point carried into design, not resolved by it**: ADR 0023 purges a batch 30 days after
upload; there is no on-demand purge endpoint or job today. `purgeRecordedBatches` cannot bring a
Run_Batch to `purged` immediately with existing code. This design does not add an endpoint (out of
scope per the structure steering: `packages/db`/routes are hot files, and no ticket authorizes a new
endpoint here). Until one exists, `--cleanup-check` will find the run's batches still present (not
yet a tombstone) and will correctly exit non-zero; the maintainer logs this as a `BL-01` entry with
the numbers and this ticket, per R10.6, rather than loosening R11.5. AC6 ("none of the run's batch
ids exist") is therefore not achievable as literally worded until that backlog item lands; the
evidence document and the `BL-01` entry say so explicitly.

## Data Models

### `evals/reports/load.json`

```ts
interface LoadReport {
  commitSha: string;
  date: string; // ISO 8601
  instanceSize: string; // e.g. "1 CPU / 2 GB"
  rehearsal: boolean; // true when produced by --quick
  scenarios: {
    S1: ScenarioResult; S2: ScenarioResult; S3: ScenarioResult;
    S4: ScenarioResult; S5: ScenarioResult; S6: ScenarioResult;
  };
  targets: TargetResult[]; // R2 (S1-S4) and R3 (error rate, dead letters)
  deadLetters: { fromAdminRoute: number; fromBatchStatus: number; unmeasured: boolean };
  timeToClear500Rows: { ms: number; label: "scripted, excludes human reading time" };
  runBatchIds: string[];
  summary: string; // Summary_Line
}

interface ScenarioResult {
  n: number; p50: number; p95: number; max: number; // ms
  throttled429: number;
  errorRate?: number; // S5 only
}

interface TargetResult {
  name: string; // e.g. "R2 health-report-500"
  measured: number;
  target: number;
  met: boolean;
  backlogEntry?: string; // present when met === false
}
```

No file content, address or credential is ever written into this structure (R8.9); `ScenarioResult`
and `LoadReport` carry only counts, times and ids.

### `.review/M3-08/run-<id>.json`

```ts
interface RunLog {
  runId: string;
  startedAt: string;
  target: "local" | "prod";
  runBatchIds: string[]; // appended as each batch is created
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework analysis (see tool call) classified the requirements criteria as follows: criteria about the
pure computations (percentile, distinctness, throttle accounting, error classification, target
verdicts, summary line) are PROPERTY; criteria about network behavior, CLI flag parsing side effects,
screenshots, and manual Render steps are INTEGRATION or SMOKE, out of scope for PBT per the ticket's
own guidance (M3-08 §2's runner is the only in-scope "code" here; everything else is evidence
captured by hand or by the rehearsal/production run itself).

### Property 1: Percentile is a nearest-rank order statistic

*For any* non-empty array of non-negative numbers and any percentile `p` in `[0, 100]`,
`percentile(sortedAscending, p)` SHALL equal the array element at the nearest-rank index
`ceil(p / 100 * n) - 1` (clamped to `[0, n - 1]`), and in particular `percentile(arr, 100)` SHALL equal
`max(arr)` and `percentile(arr, 0)` SHALL equal `min(arr)`.

**Validates: Requirements 5.10, 6.1, 6.2, 6.3, 6.4**

### Property 2: Summarize is permutation-invariant and internally consistent

*For any* non-empty array of elapsed times, `summarize` on any permutation of that array SHALL
produce the same `{n, p50, p95, max}`, and the result SHALL satisfy `n === length`,
`p50 <= p95 <= max`, and `max === percentile(sorted, 100)`.

**Validates: Requirements 5.10, 8.2**

### Property 3: Distinct sha256 assertion (P-LOAD-1)

*For any* list of `{seed, sha256}` pairs with all-distinct seeds, `assertDistinctSha256` SHALL return
the list unchanged when every sha256 is distinct, and SHALL throw an error naming exactly the two
seeds of the first colliding pair when at least one sha256 value repeats.

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 5: S5 error classification is exactly the contract-violation union

*For any* outcome `{status, transportFailed, contractOk}`, `isS5Error` SHALL return `true` if and
only if `status >= 500`, OR `status === 429`, OR `transportFailed === true`, OR `contractOk === false`,
and SHALL return `false` for every other combination.

**Validates: Requirements 7.1, 4.3**

### Property 6: Target verdict matches the fixed comparator

*For any* measured value, target value, and comparator (`"lte"` or `"eq"`), `targetVerdict` SHALL set
`met` to `measured <= target` when the comparator is `"lte"`, to `measured === target` when the
comparator is `"eq"`, and SHALL always echo back the same `measured` and `target` it was given,
never widening `target` or rounding `measured` in the target's favour.

**Validates: Requirements 10.1, 10.2, 10.4**

### Redundancy reflection

P1 ("Percentile is a nearest-rank order statistic") and P2 ("Summarize is permutation-invariant and
internally consistent") both touch `percentile`/`summarize`, but they are kept separate: P1 is about
the order-statistic definition in isolation (any `p`), while P2 is about the aggregate object
`summarize` builds from a fixed set of four particular percentiles plus `n` and ordering invariants
across the whole array — collapsing them would hide the `p50 <= p95 <= max` invariant, which P1 alone
does not state. P4 ("Throttle accounting conserves counts and adds wait time") and P5 ("S5 error
classification is exactly the contract-violation union") could both be called "request outcome
classification," but they classify different things (429-and-wait bookkeeping for scenarios that
retry, versus a boolean error verdict for S5 which does not retry) with different callers in the
design (`s1`-`s4` use accounting with waits; `s5` uses the boolean), so they stay separate. No other
pair of properties was found redundant.

## Not implemented (as built)

Properties 4 and 7 were not built (M3-08). The runner has no separate `accountThrottling` or `summaryLine` function: throttle counts and wait time, and the summary line, are written straight into the runner's report fields, so there is no pure function to test. Properties 1, 2, 3, 5 and 6 are in `scripts/load/lib.test.mjs`. Recorded in `docs/kiro-writeup.md`.

### Not implemented: Property 4: Throttle accounting conserves counts and adds wait time

*For any* sequence of request outcomes, `accountThrottling` SHALL report `throttled429` equal to the
number of outcomes with `status === 429`, and `waitedMs` equal to the sum of
`retryAfterSeconds * 1000` over exactly those outcomes (zero contribution from non-429 outcomes).

**Validates: Requirements 4.2, 4.4, 4.5**

### Not implemented: Property 7: Summary line reports every target's measured number and verdict word

*For any* non-empty list of named target verdicts, `summaryLine` SHALL produce a string that, for
every entry, contains that entry's name, its exact `measured` number (unrounded), and the literal word
`"met"` when `verdict.met` is `true` or `"missed"` when it is `false`.

**Validates: Requirements 10.2, 10.3, 8.7**

## Error Handling

- **Missing environment variables** (`APP_BASE_URL`, `E2E_USER_EMAIL`, `E2E_USER_PASSWORD` for
  `--target prod`): `run.mjs` exits non-zero before any request, naming the missing variable, never
  its value (R1.5).
- **`/healthz` unhealthy or unreachable**: exit non-zero before any upload (R2.2).
- **Rehearsal not yet run at the same commit**: `run.mjs --target prod` refuses to start a
  non-`--quick` run unless a `--quick --target local` run at the same commit SHA has completed; the
  check reads the most recent rehearsal's recorded commit SHA from its report file (R2.7).
- **sha256 collision** (P-LOAD-1): exit non-zero before any request, naming the two seeds (R3.3).
- **429 during S1–S4**: wait `Retry-After`, retry, count it; never fail the run solely for a 429 that
  eventually succeeds (R4.2).
- **429 during S5**: count as an error immediately, no retry, no run failure by itself — only the
  aggregate error rate can fail the R3 target (R4.3, R7.2).
- **Dead-letter route forbidden** (E2E_User not an owner): the run fails with a message pointing at
  the workspace-role precondition in this design, rather than silently recording zero.
- **Database or Load_Target error mid-run**: the scenario's in-flight request fails; `run.mjs` still
  attempts cleanup for every batch id already recorded, then exits non-zero.
- **A missed R2/R3 target**: never causes the runner to widen a timeout or threshold (R10.4); recorded
  as `met: false` with the measured number and, where the maintainer judges the cause outside the
  measured path, a `BL-01` link (R10.1, R10.6).
- **Purge not available for a batch** (open point above): `--cleanup-check` exits non-zero and
  `run.mjs` logs that the batch could not be confirmed purged; this is reported, not swallowed.

## Testing Strategy

**Property tests** (vitest + fast-check, `numRuns: 100` — the ticket names no larger number, so the
steering's "at least the ticket's number" floor of 100 applies): one fast-check test per property
above, named with the property id (`P1`… `P7`), in `scripts/load/lib.test.ts`. Generators:
- Elapsed-time arrays: `fc.array(fc.nat({max: 300_000}), {minLength: 1})` (times in ms, realistic
  upper bound).
- Seed/sha256 pairs: seeds from `fc.array(fc.nat(), {minLength: 2})` filtered to unique entries, with
  sha256 values from a small alphabet (`fc.hexaString({minLength: 64, maxLength: 64})`) so collisions
  occur often enough to exercise the throw branch; the test also includes a hand-built pair with a
  forced duplicate to guarantee at least one failing case per run.
- Request outcomes: `fc.record({status: fc.constantFrom(200, 201, 404, 429, 500, 503), retryAfterSeconds: fc.option(fc.integer({min: 1, max: 60})), transportFailed: fc.boolean(), contractOk: fc.boolean()})`.
- Target verdict inputs: `fc.tuple(fc.float({min: 0, max: 1e6}), fc.float({min: 0, max: 1e6}), fc.constantFrom("lte", "eq"))`.

Each property task records one deliberately wrong implementation it must catch before the real
function is restored (steering requirement: "every property catches a planted bug"):
- **P1** (`percentile`): planted bug uses `Math.round` instead of `Math.ceil` for the rank index —
  caught by the boundary case `p=50` on an even-length array.
- **P2** (`summarize`): planted bug returns `p95` computed from the unsorted array — caught by
  `p50 <= p95` failing on a reverse-sorted input.
- **P3** (`assertDistinctSha256`, P-LOAD-1): planted bug compares only adjacent array entries instead
  of all pairs — caught when the duplicate pair is not adjacent after generation order.
- **P4** (`accountThrottling`): planted bug sums `retryAfterSeconds` instead of
  `retryAfterSeconds * 1000` — caught by any non-trivial `retryAfterSeconds`.
- **P5** (`isS5Error`): planted bug omits the `status === 429` branch — caught by any outcome with
  `status: 429, transportFailed: false, contractOk: true`.
- **P6** (`targetVerdict`): planted bug uses `<` instead of `<=` for `"lte"` — caught whenever
  `measured === target`.
- **P7** (`summaryLine`): planted bug rounds `measured` to an integer before interpolating — caught by
  any non-integer `measured`.

Each task that implements a property records the counterexample and seed fast-check reported against
the planted bug, then restores the correct implementation and confirms the same test passes.

**Unit tests** (vitest): CLI flag parsing (`--target`, `--quick`, `--out`, `--only`,
`--cleanup-check`, `--health` individually and combined), `.env` loading never logging a value (spy
on `console.log`/`console.error` and assert no credential substring appears), the login-rate budget
(5 sign-ins exactly, not 20, when mapping 20 virtual users onto 5 sessions), and the dead-letter
dual-source recording shape.

**Integration tests** (the rehearsal and production runs themselves, per the ticket's own validation
gate): `node scripts/load/run.mjs --target local --quick` against the Rehearsal_Container is the
closest thing to an automated integration test for this ticket; S1–S6 against a live target are
inherently INTEGRATION-classified (network, real database, real rate limiter) and are not
property-tested, matching the "Infrastructure and External Services" guidance to use 1–3
representative runs rather than PBT. `clear-500.spec.ts` is a Playwright integration/E2E test, run
once per rehearsal and once per production run, not property-tested (UI interaction, out of PBT
scope per the workflow's own exclusion list).

**Feature tag for property tests**:
`Feature: performance, Property {number}: {property text}` on each fast-check test, per steering.
