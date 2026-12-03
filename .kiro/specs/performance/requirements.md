# Requirements Document

## Introduction

Performance (ticket M3-08, ADR 0017) load-tests the one production service on its 1 CPU / 2 GB Render instance against the assumptions R2 and R3 of `docs/architecture.md` §1. R2 sets the health report, review action and pre-flight timings. R3 sets the launch load of 20 concurrent users. The test runs six scenarios (S1 to S6) with synthetic data, writes `evals/reports/load.json` and `docs/evidence/load-test.md`, and removes what it created. The README, the accuracy page and the video may quote a speed only from these measurements.

The ticket also asks for one small fix inside the measured path: the synthetic data generator accepts `--rows` up to 20,000.

The spec leaves out the 100× scale shape (architecture §11) and load tests of the LLM step. Requirements come only from the ticket M3-08, `docs/architecture.md` §1 and ADR 0017. `docs/evidence/load-spike.md` (M0-09) is the local baseline. `.kiro/specs/storyboard-e2e/` (M2-26) supplies the e2e user, the e2e workspace and `make e2e-prod`. `apps/server/src/security/rate-limit.ts` (M1-08) supplies the rate limits that the test runs under.

Open points are listed at the end of this document. They are not requirements.

## Glossary

- **Load_Runner**: The Node 24 script `scripts/load/run.mjs` and its modules `scripts/load/scenarios/*.mjs`. It uses Node built-ins only (`fetch`, `perf_hooks`) and adds no dependency.
- **Clear_Spec**: The Playwright spec `scripts/load/clear-500.spec.ts` that runs scenario S6.
- **Load_Target**: The service at the base URL given by `APP_BASE_URL`. With `--target prod` it is the production Render service. With `--target local` it is the local stack started by `make up`.
- **Rehearsal_Container**: The Load_Target started under `docker run --cpus 1 --memory 2g`.
- **E2E_User**: The e2e user of M2-26, with credentials from `E2E_USER_EMAIL` and `E2E_USER_PASSWORD`.
- **E2E_Workspace**: The workspace named `e2e` of M2-26, with the LLM step off.
- **Run_Batch**: A batch that the Load_Runner or the Clear_Spec uploaded in one run.
- **Load_File**: A synthetic CSV (500 or 20,000 rows) produced by the Synth_Generator for upload.
- **Synth_Generator**: The command `npm run synth -w packages/synth -- --seed <n> --rows <r>`.
- **Demo_Set**: The 500-row set the Synth_Generator writes for the demo data (`data/demo/`).
- **Health_Report**: The view of before and after totals, review buckets and per-country table of a batch, available once the batch reaches `ready_for_review`.
- **Review_Action**: One of: approve, edit, unknown, or a bulk approve of 50 records.
- **Preflight_File**: A pain.001.001.09 file with 500 transactions.
- **Rate_Limits**: The limits of `apps/server/src/security/rate-limit.ts`: per-user and per-token API 300 per minute, upload 10 per minute, and sign-in 5 per minute per client IP and email. They are counted in Postgres, in fixed windows, and shared by every session of the same user.
- **Session**: One signed-in cookie jar of the E2E_User held by the Load_Runner.
- **Throttled_Response**: An HTTP 429 response carrying `Retry-After`.
- **Scenario_S1** to **Scenario_S6**: The six scenarios defined in Requirement 5.
- **Virtual_User**: One simulated user of Scenario_S5, with its own Session.
- **Dead_Letter_List**: The owner-only route `GET /api/v1/workspaces/{id}/admin/dead-letters` (M1-08), which lists the jobs of the workspace's batches that pg-boss moved to a `<kind>.dlq` queue.
- **Load_Report**: `evals/reports/load.json`.
- **Evidence_Document**: `docs/evidence/load-test.md`, with its screenshots in `docs/evidence/load-test/*.png`.
- **Summary_Line**: The `summary` string in the Load_Report. It states which targets were met and which were missed.
- **Target_Table**: The R2 and R3 targets of Requirements 6 and 7.
- **Backlog_Entry**: A `BL-01` backlog item.
- **Purge_Path**: The retention path that removes a batch: the `retention.purge-batch` job, which leaves a tombstone (ADR 0023, M2-23).
- **Cleanup_Check**: The Load_Runner mode `--cleanup-check`, which asks the API about every recorded Run_Batch id.
- **Prerequisite_Check**: `python3 scripts/check-prereqs.py --ticket M3-08`, which reports only whether `E2E_USER_EMAIL` and `E2E_USER_PASSWORD` are present.

## Requirements

### Requirement 1: Load runner entry points

**User Story:** As a maintainer, I want one runner with fixed modes, so that the rehearsal, the production run, the cleanup check and the health check use the same code.

#### Acceptance Criteria

1. THE Load_Runner SHALL use Node 24 built-in modules only.
2. THE Load_Runner SHALL load `.env` itself and SHALL print no environment value.
3. THE Load_Runner SHALL accept `--target local`, `--target prod`, `--quick`, `--out <path>`, `--cleanup-check` and `--health`.
4. WHEN `--quick` is given, THE Load_Runner SHALL run each scenario once.
5. IF `APP_BASE_URL`, `E2E_USER_EMAIL` or `E2E_USER_PASSWORD` is not set, THEN THE Load_Runner SHALL exit non-zero before any request with a message naming the missing variable and no value.
6. WHEN `--health` is given, THE Load_Runner SHALL request `/healthz` on `APP_BASE_URL` and print the status only.
7. WHEN `--health` is given and `/healthz` does not report a healthy status, THE Load_Runner SHALL exit non-zero.

### Requirement 2: Target, workspace and run conditions

**User Story:** As a maintainer, I want every run tied to a known deploy, a dedicated workspace and a rehearsal first, so that its numbers are attributable and production is not disturbed.

#### Acceptance Criteria

1. WHEN the Load_Runner starts a run, THE Load_Runner SHALL read `/healthz` on the Load_Target and record the commit SHA it reports.
2. IF `/healthz` does not report a healthy status, THEN THE Load_Runner SHALL exit non-zero before any upload.
3. WHEN the Load_Runner starts a run, THE Load_Runner SHALL sign in as the E2E_User and write only to the E2E_Workspace.
4. THE Load_Runner SHALL leave the LLM step off for the E2E_Workspace, so that the run incurs no LLM spend.
5. THE Load_Runner SHALL record the instance size of the Load_Target in the Load_Report.
6. WHEN the Load_Runner runs with `--target local` for the rehearsal, THE Load_Target SHALL be the Rehearsal_Container.
7. WHEN a production run starts, THE Load_Runner SHALL have completed `--target local --quick` against the Rehearsal_Container at the same commit.
8. WHILE a production run is in progress, THE operator SHALL run no deploy and no sandbox reset.
9. THE Load_Runner SHALL use the real API, database and rule packs, with no mocked response and no `page.route` call.

### Requirement 3: Distinct, synthetic load files (P-LOAD-1)

**User Story:** As a maintainer, I want every uploaded file to be different and synthetic, so that upload deduplication cannot hide work and no real address is used.

#### Acceptance Criteria

1. THE Synth_Generator SHALL produce every Load_File with a seed that differs from the seed of every other Load_File of the same run.
2. WHEN the Load_Runner has produced every Load_File, THE Load_Runner SHALL compute the sha256 of each Load_File and assert that all values are distinct, before it sends any request to the Load_Target.
3. IF two Load_Files have the same sha256, THEN THE Load_Runner SHALL exit non-zero before any request and name the two seeds.
4. THE Load_Runner SHALL name this check P-LOAD-1 in its output.
5. FOR ALL runs, THE Load_Runner SHALL upload only files made by the Synth_Generator, and no supplier, employee or payment record SHALL come from any other source.
6. WHEN a Load_File is produced, THE Load_Runner SHALL record its seed, its row count and its sha256 in the Load_Report.

### Requirement 4: Rate limits are part of the system under test

**User Story:** As a maintainer, I want the test to run under the production rate limits, so that the measured numbers are the ones a real user sees.

#### Acceptance Criteria

1. THE Load_Runner SHALL leave the Rate_Limits unchanged and SHALL ask for no exemption.
2. WHEN a scenario other than Scenario_S5 receives a Throttled_Response, THE Load_Runner SHALL wait for the `Retry-After` time, repeat the request, and count the Throttled_Response.
3. WHEN a Virtual_User of Scenario_S5 receives a Throttled_Response, THE Load_Runner SHALL count it as an error.
4. WHEN a wait for `Retry-After` takes place, THE Load_Runner SHALL include the wait in the elapsed time of the operation that was throttled.
5. THE Load_Runner SHALL report, for each scenario, the number of Throttled_Responses it received.
6. WHERE a scenario runs with 5 concurrent Sessions, THE Load_Runner SHALL create each Session by one sign-in and SHALL keep within the sign-in limit of 5 per minute per client IP and email.
7. THE Load_Runner SHALL record in the Evidence_Document that the Sessions of one E2E_User share the user's API and upload buckets.

### Requirement 5: Scenarios and timing definitions

**User Story:** As a maintainer, I want each scenario and each timing defined once, so that the numbers mean the same on every run.

#### Acceptance Criteria

1. WHEN Scenario_S1 runs, THE Load_Runner SHALL upload 10 distinct 500-row CSV Load_Files and SHALL report the time to `ready_for_review` for each.
2. WHEN Scenario_S2 runs, THE Load_Runner SHALL upload 3 distinct 20,000-row CSV Load_Files, SHALL report the time to `ready_for_review` for each, and SHALL report the dead-letter count read from the Dead_Letter_List.
3. WHEN Scenario_S3 runs, THE Load_Runner SHALL run 300 Review_Actions (approve, edit, unknown, and bulk approve of 50) over 5 concurrent Sessions and SHALL report the elapsed time of each Review_Action.
4. WHEN Scenario_S4 runs, THE Load_Runner SHALL pre-flight the Preflight_File 10 times and SHALL report the elapsed time of each pre-flight.
5. WHEN Scenario_S5 runs, THE Load_Runner SHALL run 20 concurrent Virtual_Users for 5 minutes, mixing the operations of Scenario_S1, Scenario_S3 and Scenario_S4 at the R3 launch rates, and SHALL report the error rate and the p95 elapsed time per endpoint.
6. WHEN Scenario_S6 runs, THE Clear_Spec SHALL bulk-approve the auto-approvable proposals of a 500-row Run_Batch by keyboard only, SHALL resolve the remaining proposals by keyboard with recorded decisions, and SHALL report the wall time from the start of the bulk approval to the last proposal resolved as `timeToClear500Rows`.
7. THE Load_Runner SHALL time the "time to `ready_for_review`" of a batch from the instant the upload request is sent to the first poll of the batch status that reports `ready_for_review`.
8. THE Load_Runner SHALL time a Review_Action or a pre-flight from the instant the request is sent to the instant the full response body is received.
9. THE Load_Runner SHALL label the Scenario_S6 result "scripted, excludes human reading time" wherever it appears.
10. FOR ALL scenarios, THE Load_Runner SHALL report n, p50, p95 and max of the elapsed times, where p95 is the nearest-rank percentile of the n measurements.
11. THE Load_Runner SHALL run the scenarios in the order S1, S2, S3, S4, S5, S6, with no two scenarios running at the same time.

### Requirement 6: R2 targets

**User Story:** As a finance lead, I want measured timings for the health report, the review action and the pre-flight, so that the speed numbers I quote are real.

#### Acceptance Criteria

1. THE Load_Runner SHALL compare the p95 of Scenario_S1 with the R2 target of 30 s for the health report at 500 rows.
2. THE Load_Runner SHALL compare the p95 of Scenario_S2 with the R2 target of 5 minutes for the health report at 20,000 rows.
3. THE Load_Runner SHALL compare the p95 of Scenario_S3 with the R2 target of 300 ms for a Review_Action.
4. THE Load_Runner SHALL compare the p95 of Scenario_S4 with the R2 target of 10 s for the pre-flight of 500 transactions.
5. WHEN the Load_Runner writes the Load_Report, THE Load_Runner SHALL record for each R2 target the measured p95, the target and whether the target was met.
6. WHERE a scenario has fewer than 20 measurements, THE Load_Runner SHALL report the count n beside its p95.

### Requirement 7: R3 launch load, errors and dead letters

**User Story:** As a maintainer, I want the launch load of 20 concurrent users to run without errors and without lost jobs, so that the R3 assumption is checked.

#### Acceptance Criteria

1. WHEN Scenario_S5 ends, THE Load_Runner SHALL compute the error rate as the number of failed requests divided by the number of requests, where a failed request is a response with status 5xx, a Throttled_Response, a transport failure, or a response that breaks the operation's contract.
2. WHEN Scenario_S5 ends, THE Load_Runner SHALL compare the error rate with the R3 target of less than 1%.
3. WHEN Scenario_S5 ends, THE Load_Runner SHALL read the Dead_Letter_List for the E2E_Workspace and SHALL record the number of dead-letter jobs created during S1 to S5.
4. THE Load_Runner SHALL compare the dead-letter count after Scenario_S1 to Scenario_S5 with the R3 target of zero.
5. IF the Dead_Letter_List cannot be read, THEN THE Load_Runner SHALL record the dead-letter count as unmeasured and SHALL mark the dead-letter target as missed.
6. THE Load_Runner SHALL record the count of Virtual_Users of Scenario_S5 as 20.

### Requirement 8: Load report

**User Story:** As a maintainer, I want the results in one machine-readable file, so that the accuracy page and the README quote them without re-measuring.

#### Acceptance Criteria

1. WHEN a run ends, THE Load_Runner SHALL write the Load_Report to the path given by `--out`.
2. THE Load_Runner SHALL write in the Load_Report one entry for each of S1, S2, S3, S4, S5 and S6, each holding n, p50, p95 and max.
3. THE Load_Runner SHALL write in the Load_Report the commit SHA, the date of the run and the instance size.
4. THE Load_Runner SHALL write in the Load_Report the key `timeToClear500Rows` with the Scenario_S6 result.
5. THE Load_Runner SHALL write in the Load_Report `S5.errorRate` as a number between 0 and 1.
6. THE Load_Runner SHALL write in the Load_Report the dead-letter count after S1 to S5 and the Throttled_Response count of each scenario.
7. THE Load_Runner SHALL write in the Load_Report the Summary_Line, which states for each target of the Target_Table whether it was met or missed.
8. WHERE the run used `--quick`, THE Load_Runner SHALL mark the Load_Report as a rehearsal, and the Load_Report SHALL NOT be used as a claim.
9. THE Load_Runner SHALL write no file content, no address and no credential in the Load_Report.

### Requirement 9: Evidence document

**User Story:** As a reviewer, I want the method and the numbers in one document, so that I can check a speed claim against its source.

#### Acceptance Criteria

1. THE Evidence_Document SHALL state the method, the date, the commit SHA, the instance size, and the numbers against the Target_Table.
2. THE Evidence_Document SHALL include the Render memory graph and the Render CPU graph for the run window as screenshots in `docs/evidence/load-test/`.
3. THE Evidence_Document SHALL include a screenshot of the Render memory graph for Scenario_S2 that shows the peak memory against the 2 GB limit.
4. THE Evidence_Document SHALL state that Scenario_S6 is scripted and excludes human reading time.
5. THE Evidence_Document SHALL give the local baseline of `docs/evidence/load-spike.md` beside the production numbers it relates to.
6. THE Evidence_Document SHALL state which tests ran with the LLM step off.

### Requirement 10: Claims discipline

**User Story:** As a maintainer, I want a missed target reported as missed, so that no README, page or video claims a speed the system did not reach.

#### Acceptance Criteria

1. IF a measured value does not meet its target, THEN THE Load_Runner SHALL mark the target as missed in the Load_Report, with the measured number and a link to a Backlog_Entry.
2. THE Summary_Line SHALL state the measured number of each missed target without rounding in favour of the target.
3. IF a target is missed, THEN THE Summary_Line SHALL state "missed" for that target.
4. THE Load_Runner SHALL fix every timeout and every threshold of the Target_Table at the values of Requirements 6 and 7, and SHALL NOT widen a timeout or lower a threshold to turn a missed target into a met one.
5. IF a target is missed and the cause is a small defect inside the measured path, THEN THE maintainer SHALL profile it, fix it in this ticket and repeat the run.
6. IF a target is missed and the cause is not a small defect inside the measured path, THEN THE maintainer SHALL log the numbers and the owning ticket in a Backlog_Entry.
7. WHEN the Load_Runner exits, THE Load_Runner SHALL exit non-zero if any target of the Target_Table is missed, and SHALL print the Summary_Line.
8. THE Load_Report and the Evidence_Document SHALL be the only source of a speed number quoted by the README, the accuracy page, the video and the Devpost text.

### Requirement 11: Cleanup

**User Story:** As a maintainer, I want the run to remove what it created, so that production keeps no test data and the storyboard e2e is not disturbed.

#### Acceptance Criteria

1. WHEN the Load_Runner or the Clear_Spec creates a Run_Batch, THE Load_Runner SHALL record its id before it sends the next request.
2. WHEN a run ends, whether the scenarios passed or failed, THE Load_Runner SHALL remove every recorded Run_Batch through the Purge_Path.
3. THE Load_Runner SHALL leave unchanged every batch that the storyboard e2e owns.
4. WHEN `--cleanup-check` is given, THE Load_Runner SHALL ask the API about every recorded Run_Batch id and report the status the API returns for each id.
5. IF the API returns a Run_Batch as existing in any state other than a tombstone, THEN THE Load_Runner SHALL exit non-zero from the Cleanup_Check.
6. THE Load_Runner SHALL record the recorded Run_Batch ids in the Load_Report.

### Requirement 12: Post-run checks

**User Story:** As a maintainer, I want production confirmed healthy after the load run, so that the test leaves the service as it found it.

#### Acceptance Criteria

1. WHEN a production run and its cleanup have ended, THE Load_Runner SHALL pass `--cleanup-check`.
2. WHEN a production run and its cleanup have ended, `make e2e-prod` SHALL pass.
3. WHEN a production run and its cleanup have ended, THE Load_Runner SHALL pass `--health`.

### Requirement 13: Synthetic data generator row limit

**User Story:** As a maintainer, I want the Synth_Generator to produce 20,000 rows, so that the 20,000-row load files can be made.

#### Acceptance Criteria

1. WHEN `--rows` is a number from 1 to 20,000, THE Synth_Generator SHALL produce a set with that number of rows.
2. IF `--rows` is below 1 or above 20,000, THEN THE Synth_Generator SHALL exit non-zero with a message naming the allowed range 1 to 20,000.
3. WHEN `--rows` is 9,999 or less, THE Synth_Generator SHALL write row ids of 4 digits after the prefix `r`.
4. WHEN `--rows` is above 9,999, THE Synth_Generator SHALL write row ids of 5 digits after the prefix `r`.
5. WHEN `--seed 42 --rows 500` is run, THE Synth_Generator SHALL produce files byte-identical to the Demo_Set.
6. FOR ALL seeds and row counts, THE Synth_Generator SHALL produce byte-identical output on two runs with the same seed and row count.

## Traceability to the ticket's acceptance criteria

The six acceptance criteria of M3-08 are quoted verbatim.

| Ticket AC | Verbatim text | Covered by |
|---|---|---|
| AC1 | `evals/reports/load.json` holds S1–S6 results with n, p50, p95 and max, the commit SHA, the date and the instance size. | R8.1, R8.2, R8.3, R8.4, R5.10, R2.5 |
| AC2 | Each R2 target is met on production, or the report marks it missed with the measured number and a `BL-01` entry link; the summary line states which (no rounding in our favour). | R6.1, R6.2, R6.3, R6.4, R6.5, R8.7, R10.1, R10.2, R10.3 |
| AC3 | S5 error rate < 1% and zero jobs in dead-letter after S1–S5. | R7.1, R7.2, R7.3, R7.4, R7.5 |
| AC4 | P-LOAD-1: the run asserts all upload sha256 values are distinct before starting. | R3.1, R3.2, R3.3, R3.4 |
| AC5 | `docs/evidence/load-test.md` includes the Render memory graph for S2 showing peak memory under the 2 GB limit. | R9.2, R9.3 |
| AC6 | After cleanup, none of the run's batch ids exist (API check), `make e2e-prod` still passes, and production health is green. | R11.2, R11.4, R11.5, R12.1, R12.2, R12.3 |

Scope items of the ticket that carry no acceptance criterion map as follows: scope 1 (the Kiro spec and its usage-log entry) is a deliverable of the task list. Scope 2 maps to R1, R4, R5 and R7. Scope 3 maps to R8 and R9. Scope 4 (rehearsal, DEPLOY claim) maps to R2.6, R2.7 and R2.8. Scope 5 maps to R11. Scope 6 maps to R10. The in-scope fix to the Synth_Generator row limit maps to R13.

## Open points

1. **No on-demand purge.** No endpoint or job removes one batch on request. Retention purges a batch 30 days after `purge_after`, and a purged batch stays as a tombstone (status `purged`, `sha256` kept). The ticket says "none of the run's batch ids exist (API check)". R11.2 asks for removal through the Purge_Path, and R11.5 accepts a tombstone as removed. The design must find out whether the run can bring a Run_Batch to `purged` before 30 days without a new endpoint, and whether the API still returns a tombstone for its id. This spec adds no endpoint. If no existing path does it, AC6 and R11.2 cannot be met as the ticket words them. In that case a Backlog_Entry records it and the owner decides.
2. **E2E_User role.** The Dead_Letter_List is owner-only (M1-08). R7.3 holds only if the E2E_User is an owner of the E2E_Workspace. The design checks the invite role used by M2-26.
3. **Throttling against the targets.** Scenario_S3 sends 300 Review_Actions through 5 Sessions that share one 300-per-minute API bucket, and R4.2 adds the `Retry-After` wait to the elapsed time of the throttled action. The measured p95 of Scenario_S3 may therefore include a full-window wait. The design reports the p95 with and without the waits, and R6.3 compares the figure that includes them.
4. **S5 launch rates.** The ticket names "R3 launch rates" and gives 100,000 rows per day and 50 workspaces as launch figures. The design derives the per-minute operation mix from them and states the derivation in the Evidence_Document.
5. **Render graphs.** Screenshots of Render's memory and CPU graphs are taken by hand in the Render dashboard after the run, because the Load_Runner holds no Render credential.
