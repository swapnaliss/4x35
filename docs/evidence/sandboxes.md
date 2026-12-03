# Judge sandboxes (M3-09): evidence

No credential, password or address appears in this file. The credentials live only in the owner's
local, gitignored `.sandbox-credentials.md`.

## What a sandbox is

- A workspace with `is_sandbox = true`, the LLM step forced off, and one judge user who is its only
  owner. Seeded with the synthetic demo set (M2-24): `contractors.csv` (500 records, mapped with
  `cbpr-plus-generic@1.1.0`, structured) and `payroll.pain.001.001.09.xml` (495 records), both left
  at `ready_for_review`.
- Reset nightly at **03:00 UTC** (`sandbox.reset`, pg-boss schedule `0 3 * * *` UTC): batches and
  derived rows go through the purge cascade, the batch rows are removed, the seed is written again,
  and a `sandbox.reset` audit event is recorded. Sessions are kept.
- The daily synthetic core-flow check (ADR 0015) runs at 03:30 UTC (`sandbox.check`) on the
  `synthetic-check` sandbox.
- The 30-day purge skips sandboxes until 2027-01-30T00:00Z.

## Local run (2026-12-03, `make up PORT_OFFSET=100`, a local worker)

```
$ npm run sandbox:provision -- --count 2
sandbox provision: created 2, already there 0
  Judge sandbox 01  20080778-7122-4b3c-a8cc-4981afb74b50
  Judge sandbox 02  41b03bae-41bf-4d83-aac6-cf74a83ed7cf
  synthetic-check  5f93a33f-d138-4398-b003-f08fbaa03018 (created)
credentials: <repo>/.sandbox-credentials.md (gitignored; never commit)
```

The 2 generated passwords (32 characters each) occur 0 times in that output (checked by script).

```
$ npm run sandbox:reset
sandbox reset: enqueued job e5b94d4a-833a-41af-b44f-37886f476882 for every sandbox
$ node apps/server/scripts/sandbox.ts status
sandboxes: 3
Judge sandbox 01	last reset 2026-12-03T13:32:48.235Z	outcome ok (ready_for_review 500/500, ready_for_review 495/495)
Judge sandbox 02	last reset 2026-12-03T13:32:51.212Z	outcome ok (ready_for_review 500/500, ready_for_review 495/495)
synthetic-check	last reset 2026-12-03T13:32:53.221Z	last check never	outcome ok (ready_for_review 500/500, ready_for_review 495/495)
```

`job_timings` for that reset: `sandbox.reset` completed in 60 ms; `sandbox.reset-workspace`
completed in 2,963 ms, 279 ms and 417 ms (one row per sandbox). The worker re-seeded all three
within 20 s.

## Production (pending: run by the session holding DEPLOY, after the deploy of this change)

```bash
npm run sandbox:provision -- --count 6 --target prod   # writes .sandbox-credentials.md locally
npm run sandbox:reset -- --target prod                 # one manual reset through the job
npm run sandbox:status -- --target prod                # count, last reset, outcome per sandbox
```

Record here: the count (6 + `synthetic-check`), the manual reset time and its `job_timings` rows,
and the status output.
