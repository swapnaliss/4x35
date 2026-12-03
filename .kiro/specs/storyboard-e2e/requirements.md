# Requirements Document

## Introduction

Storyboard e2e (ticket M2-26, ADR 0016) runs the demo storyboard for real against the deployed Render service, with synthetic data, through one Playwright spec. It produces the measured numbers that the README and the video may quote. It covers the storyboard scenes from 0:35 to 2:10 of PROJECT.md §2. It leaves out the Crew app clause of the 1:55–2:10 scene (M3-04), the Kiro scene (M4-03) and video recording. It does not change product code. A product defect found by the run goes to BL-01 with a `blocker` comment on the owning ticket.

BL-01 7312356401 records that gold rows still reject under every pack (141 lack a country, plus charset findings). The evidence file therefore reports "after" numbers as measured only, and the run asserts a red to green change only as the counts it measures.

## Glossary

- **Storyboard_Spec**: The Playwright spec `e2e/storyboard.spec.ts`, one serial test with one `test.step` per storyboard scene.
- **E2E_Config**: `e2e/playwright.config.ts`, the root Playwright project configuration.
- **E2E_Target**: The deployed Render service at the base URL given by `APP_BASE_URL`.
- **E2E_User**: The dedicated e2e user, with credentials from `E2E_USER_EMAIL` and `E2E_USER_PASSWORD`, created by an owner invite.
- **E2E_Workspace**: The production workspace named `e2e`. The Storyboard_Spec writes only there.
- **Run_ID**: An identifier unique to one run of the Storyboard_Spec.
- **Master_List**: The batch uploaded from `data/demo/contractors.csv` with the `run` column added.
- **Payment_File**: The batch uploaded from `data/demo/payroll.pain.001.001.09.xml` with its `MsgId` suffixed by the Run_ID.
- **Run_Column**: A column named `run` appended to the Master_List with the Run_ID in every row, mapped as "Not read".
- **Pack**: The rule pack `cbpr-plus-generic` at its latest version, reported as `<pack>@<version>`.
- **Health_Report**: The screen and API view of before and after totals, review buckets and the per-country table for a batch.
- **Review_Queue**: The risk-sorted review screen for a batch.
- **Auto_Approvable_Set**: The proposals the Review_Queue marks as approvable in bulk.
- **Preflight_Run**: The per-transaction check of the Payment_File against the Pack.
- **Audit_Report**: The audit report downloaded with an export.
- **Export_Artefact**: A file downloaded by the Storyboard_Spec: the corrected pain.001, the corrected CSV, or an Audit_Report.
- **Evidence_File**: `docs/evidence/storyboard-run-<date>.json`, holding the measurements of the runs of that date, one entry per run.
- **Trace_Directory**: `.review/M2-26/`, where Playwright writes traces and screenshots.
- **Make_Target**: The `make e2e-prod` target.
- **Gate_Runner**: The `/gate` command, which runs the Make_Target when CI lacks the e2e secrets.
- **CI_Workflow**: The GitHub Actions workflow that runs after a deploy of main.
- **Clear_500_Time**: The wall time from the start of bulk approval to the last remaining proposal resolved by keyboard, for the Master_List of 500 rows.

## Requirements

### Requirement 1: Playwright project and entry point

**User Story:** As a maintainer, I want one command that runs the storyboard against production, so that the M2 gate is checked the same way every time.

#### Acceptance Criteria

1. THE E2E_Config SHALL read the base URL from the `APP_BASE_URL` environment variable.
2. THE E2E_Config SHALL run the Storyboard_Spec as one serial test on the Chrome channel.
3. THE E2E_Config SHALL write traces and screenshots to the Trace_Directory.
4. WHEN the Make_Target runs, THE Make_Target SHALL fetch the XSDs with `scripts/fetch-xsd.sh` and then run the Storyboard_Spec.
5. IF `APP_BASE_URL`, `E2E_USER_EMAIL` or `E2E_USER_PASSWORD` is not set, THEN THE Storyboard_Spec SHALL fail before any request with a message naming the missing variable.

### Requirement 2: Deployed target and workspace isolation

**User Story:** As a maintainer, I want the run tied to a known deploy and a dedicated workspace, so that its numbers are attributable and production data stays untouched.

#### Acceptance Criteria

1. WHEN the Storyboard_Spec starts, THE Storyboard_Spec SHALL read `/healthz` from the E2E_Target and fail unless the response reports a healthy status.
2. WHEN `/healthz` reports healthy, THE Storyboard_Spec SHALL record the deployed commit SHA it reports.
3. WHEN the Storyboard_Spec signs in, THE Storyboard_Spec SHALL sign in as the E2E_User and select the E2E_Workspace.
4. THE Storyboard_Spec SHALL create and change records only in the E2E_Workspace.
5. THE Storyboard_Spec SHALL leave the span labeller (LLM) step off for the E2E_Workspace.
6. THE Storyboard_Spec SHALL use only the real API, database and Packs, and SHALL contain no `page.route` call.

### Requirement 3: Repeatable runs

**User Story:** As a maintainer, I want every run to upload new content, so that upload deduplication never short-circuits a run.

#### Acceptance Criteria

1. WHEN the Storyboard_Spec starts, THE Storyboard_Spec SHALL generate a Run_ID.
2. WHEN the Storyboard_Spec prepares the Master_List, THE Storyboard_Spec SHALL append the Run_Column carrying the Run_ID to `data/demo/contractors.csv`.
3. WHEN the Storyboard_Spec prepares the Payment_File, THE Storyboard_Spec SHALL suffix the pain.001 `MsgId` of `data/demo/payroll.pain.001.001.09.xml` with the Run_ID.
4. THE Storyboard_Spec SHALL leave the files under `data/demo/` unchanged on disk.
5. WHEN the Storyboard_Spec confirms the column mapping of the Master_List, THE Storyboard_Spec SHALL assert that the Run_Column is mapped as "Not read".
6. WHEN the Storyboard_Spec runs twice in a row, THE Storyboard_Spec SHALL pass on both runs.

### Requirement 4: Scene 0:35–0:55, upload, pick the bank, health report

**User Story:** As a finance lead, I want to upload a messy export, pick a bank pack and see how many records would fail, so that the size of the problem is measured.

#### Acceptance Criteria

1. WHEN the first test step runs, THE Storyboard_Spec SHALL upload the Master_List through the Batches screen.
2. WHEN the upload finishes, THE Storyboard_Spec SHALL accept the auto-detected column mapping.
3. WHEN the mapping is accepted, THE Storyboard_Spec SHALL select the Pack at its latest version and the Structured target form.
4. WHEN the batch is processed, THE Storyboard_Spec SHALL read the before and after totals, the review buckets and the per-country table of the Health_Report from the screen and from the API.
5. IF a Health_Report value read from the screen differs from the same value read from the API, THEN THE Storyboard_Spec SHALL fail the step and name the value.
6. WHEN the first test step ends, THE Storyboard_Spec SHALL record the Health_Report values, the Pack reference as `<pack>@<version>`, and the step wall time for the Evidence_File.
7. THE Storyboard_Spec SHALL describe every Health_Report number as "checked against `<pack>@<version>`".

### Requirement 5: Scene 0:55–1:35, review queue and bulk approve

**User Story:** As an AP clerk, I want to see why each field was proposed and clear the queue quickly, so that I approve only what is traceable to the input.

#### Acceptance Criteria

1. WHEN the second test step runs, THE Storyboard_Spec SHALL open the seeded Japanese record `r0061` (kanji), the Indian record `r0002` and the German record `r0003` in the Review_Queue.
2. WHEN a seeded record is open, THE Storyboard_Spec SHALL assert that each proposed field carries a `data-provenance` attribute.
3. WHEN the seeded records are open, THE Storyboard_Spec SHALL assert that at least one field shows "Left empty" with the text "Not found in the input; not guessed".
4. WHEN the assertions on the seeded records pass, THE Storyboard_Spec SHALL start the Clear_500_Time clock and bulk-approve the Auto_Approvable_Set with Shift+A then Shift+Enter.
5. WHEN the bulk approval finishes, THE Storyboard_Spec SHALL record the number of bulk-approved proposals.
6. WHEN the bulk approval finishes, THE Storyboard_Spec SHALL clear the remaining proposals by keyboard, pressing `a` to approve and `u` on every tenth remaining proposal to mark it unknown.
7. WHEN the Review_Queue is empty, THE Storyboard_Spec SHALL stop the Clear_500_Time clock and record the Clear_500_Time and the count of records in each state.
8. IF the Clear_500_Time exceeds 10 minutes, THEN THE Storyboard_Spec SHALL record the value in the Evidence_File with a `target_missed` flag and finish the run.
9. IF the Clear_500_Time exceeds 10 minutes, THEN THE Storyboard_Spec SHALL report the miss as a finding to be filed on BL-01.
10. THE Storyboard_Spec SHALL change a record's state only through Review_Queue keyboard or screen actions.

### Requirement 6: Scene 1:35–1:55, link and pre-flight the payment file

**User Story:** As a payroll specialist, I want the payment file linked to the approved list and pre-flighted, so that I see which transactions change from red to green.

#### Acceptance Criteria

1. WHEN the third test step runs, THE Storyboard_Spec SHALL upload the Payment_File.
2. WHEN the Payment_File is uploaded, THE Storyboard_Spec SHALL link it to the Master_List of the same run.
3. WHEN the link produces ambiguous matches, THE Storyboard_Spec SHALL resolve each by keyboard with `1`.
4. WHEN the link produces no-match results, THE Storyboard_Spec SHALL resolve each by keyboard with `n`.
5. WHEN the links are resolved, THE Storyboard_Spec SHALL run the Preflight_Run against one bank Pack.
6. WHEN the Preflight_Run finishes, THE Storyboard_Spec SHALL read the red and green transaction counts before and after from the `preflight-change` element and from the API.
7. IF a count read from the `preflight-change` element differs from the same count read from the API, THEN THE Storyboard_Spec SHALL fail the step and name the count.
8. WHEN the third test step ends, THE Storyboard_Spec SHALL record the red and green counts and the Pack reference for the Evidence_File.
9. THE Storyboard_Spec SHALL describe the Preflight_Run result as "checked against `<pack>@<version>`" and SHALL NOT state that a bank accepts or rejects the file.

### Requirement 7: Scene 1:55–2:10, export and verify

**User Story:** As a treasury analyst, I want the corrected files and an audit report, so that I can verify the files are the ones the audit describes.

#### Acceptance Criteria

1. WHEN the fourth test step runs, THE Storyboard_Spec SHALL download the payment-file export, which holds the corrected pain.001 and its Audit_Report.
2. WHEN the fourth test step runs, THE Storyboard_Spec SHALL download the master-list export, which holds the corrected CSV and its Audit_Report.
3. WHEN an Export_Artefact is downloaded, THE Storyboard_Spec SHALL compute its sha256 and compare it with the sha256 the matching Audit_Report states.
4. IF a computed sha256 differs from the Audit_Report value, THEN THE Storyboard_Spec SHALL fail the step and name the Export_Artefact.
5. WHEN the corrected pain.001 is downloaded, THE Storyboard_Spec SHALL validate it against the XSD with `xmllint-wasm`.
6. WHEN the corrected CSV is downloaded, THE Storyboard_Spec SHALL re-import it and assert that the original columns hold unchanged values.
7. THE Storyboard_Spec SHALL exclude the Crew app check from the fourth test step.

### Requirement 8: Scene-to-step traceability

**User Story:** As a reviewer, I want each storyboard scene tied to one test step, so that I can check coverage of the storyboard.

#### Acceptance Criteria

1. THE Storyboard_Spec SHALL contain exactly one `test.step` for each of the four storyboard scenes from 0:35 to 2:10, in storyboard order.
2. THE Storyboard_Spec SHALL name each `test.step` with the scene's time range.
3. THE Storyboard_Spec SHALL contain no step for the 0:00–0:35 scenes, the Crew app clause, or the 2:10–3:00 scenes.

### Requirement 9: Evidence file

**User Story:** As the author of the README and the video, I want every quoted number taken from one measured file, so that no claim rests on memory.

#### Acceptance Criteria

1. WHEN a run ends, THE Storyboard_Spec SHALL write an entry to the Evidence_File named with the run date, adding the entry beside those of earlier runs of the same date.
2. THE Evidence_File entry SHALL contain the deployed commit SHA, the Pack references, the Health_Report totals, the count of records in each state, the bulk-approved count, the red and green counts, the Clear_500_Time in seconds and the wall time of each step.
3. THE Evidence_File entry SHALL contain the Run_ID.
4. IF a step fails, THEN THE Storyboard_Spec SHALL write the entry with the measurements taken so far and the failing step name.
5. THE Evidence_File SHALL state each "after" number as measured, with no claim that the records pass any bank's checks.
6. THE Evidence_File SHALL contain no supplier, employee or payment value other than synthetic data.

### Requirement 10: Where the run executes

**User Story:** As a maintainer, I want the run to happen in CI when the credentials exist and at the gate otherwise, so that the check is never skipped without notice.

#### Acceptance Criteria

1. WHERE the e2e credentials are configured as CI secrets, THE CI_Workflow SHALL run the Make_Target on main after deploy.
2. IF the e2e credentials are not configured as CI secrets, THEN THE CI_Workflow SHALL skip the run and leave the Gate_Runner to run the Make_Target.
3. THE Storyboard_Spec SHALL document this rule in its header comment.

## Acceptance Criteria Traceability

The six ticket acceptance criteria are copied verbatim from `.github/plan/M2-26-storyboard-e2e.md`.

| Ticket AC | Text (verbatim) | Requirements |
|---|---|---|
| 1 | `make e2e-prod` passes against production at the deployed main SHA, recorded in the evidence file. | R1.4, R2.1, R2.2, R9.2 |
| 2 | The evidence file contains every measurement in Scope step 4, taken from that run. | R9.1, R9.2, R9.3, R9.4 |
| 3 | Time to clear 500 rows is measured and recorded (the target is under 10 minutes; a miss is recorded as a finding on BL-01, not hidden). | R5.7, R5.8, R5.9, R9.2 |
| 4 | The downloaded artefacts' sha256 values equal the audit report's, and the corrected pain.001 passes XSD validation. | R7.3, R7.4, R7.5 |
| 5 | No product-path mock: the run uses the real API, database and packs (the spec contains no `page.route` stubs; a grep proves it). | R2.6 |
| 6 | A second consecutive run passes too (the spec is repeatable: each run uploads into a new batch whose content differs only by a run ID column, so upload deduplication does not short-circuit it). | R3.1, R3.2, R3.3, R3.6 |

## Storyboard Scene Traceability

Scenes are from PROJECT.md §2, "Demo storyboard". Each scene in 0:35 to 2:10 maps to one `test.step` of `e2e/storyboard.spec.ts`.

| Scene | Storyboard text | Test step | Requirements |
|---|---|---|---|
| 0:35–0:55 | Upload the messy export, pick the bank, health report | Step 1 | R4.1–R4.7 |
| 0:55–1:35 | Review queue: Japanese, Indian and German address, reasons per field, a field left empty, bulk approve | Step 2 | R5.1–R5.10 |
| 1:35–1:55 | Pre-flight the payment file: red to green | Step 3 | R6.1–R6.9 |
| 1:55–2:10 | Export: corrected file, original layout, audit report | Step 4 | R7.1–R7.7 |

Excluded: scenes 0:00–0:20 and 0:20–0:35 (no product flow), the Crew app clause of 1:55–2:10 (M3-04), and scenes from 2:10 (Kiro, M4-03; recording, M4-03).
