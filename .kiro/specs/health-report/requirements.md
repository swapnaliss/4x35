Thin slice (M1-07) in Requirements 1 to 5, kept as history. Extended by M2: M2-06 (pack schema) and M2-16 (full report, Requirements 6 to 16).

# Requirements Document

## Introduction

Ticket M1-07 (ADR 0003, ADR 0006, ADR 0008, ADR 0013), thin slice only. This spec covers journey step 4 in its thinnest honest form: two structural checks published as `core-minimal@0.1.0`, a report endpoint and a report screen. Upload, parse, structuring and the status endpoint belong to the `ingest` spec. The export belongs to the `export` spec.

Extended by M2:
- M2-06 moves `core-minimal` under the schema-validated pack format.
- M2-16 extends the report screen.

Out of scope: bank rules, rule packs and their schema, town, street or postcode checks, review and approval, rate limits, upload hardening and audit writes (M1-08).

## Glossary

M1-07 terms (history):

- **Core_Minimal_Pack**: the rule set `core-minimal@0.1.0` in `packages/core/src/rules/core-minimal.ts`, described as "structural checks only; no bank rules".
- **Pack_Ref**: `core-minimal@0.1.0`.
- **Ctry_Check**: the check `ctry.missing`, which fails a record that has no proposed `Ctry`.
- **TwnNm_Check**: the check `twnnm.missing`, which fails a record that has no proposed `TwnNm`.
- **Record_Result**: the outcome of the Core_Minimal_Pack for one record, `pass` when no check fails and `fail` otherwise.
- **Report_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/report`.
- **Report_Service**: the code in `apps/server/src/report/` behind the Report_Route.
- **Report_Header**: the text "checked against core-minimal@0.1.0".
- **Country_Group**: the proposed `Ctry` of a record, or `none` when the record has no proposed `Ctry`.
- **Report_Screen**: the web route `apps/web/src/routes/health-report.tsx`.
- **AuthZ_Matrix**: `apps/server/src/authz/matrix.ts`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.

## Requirements

## M1-07 thin slice (history)

Requirements 1 to 5 describe the shipped M1-07 country-only report. Requirements 6 to 16 (M2-16) replace the Report_Route and the Report_Screen. The Core_Minimal_Pack checks stay valid for batches that choose `core-minimal`.

### Requirement 1: Structural checks

**User Story:** As an AP clerk, I want each record checked for the elements every ISO 20022 address needs, so that I see which records are incomplete.

#### Acceptance Criteria

1. THE Core_Minimal_Pack SHALL contain exactly two checks, the Ctry_Check and the TwnNm_Check.
2. WHEN the form of the batch is `hybrid` or `structured`, THE Core_Minimal_Pack SHALL require `TwnNm` and `Ctry`.
3. WHEN a record has no proposed `Ctry`, THE Ctry_Check SHALL fail the record.
4. WHEN a record has no proposed `TwnNm`, THE TwnNm_Check SHALL fail the record.
5. THE Core_Minimal_Pack SHALL perform no I/O and import no framework.

### Requirement 2: Health report endpoint

**User Story:** As an AP clerk, I want a report of what passes and what fails, so that I know where to look first.

#### Acceptance Criteria

1. WHEN a member of the workspace requests the Report_Route for an existing batch, THE Report_Service SHALL return the total number of records, the number of records with Record_Result `pass` and the number with Record_Result `fail`.
2. WHEN a member of the workspace requests the Report_Route, THE Report_Service SHALL return the pass and fail counts for each Country_Group.
3. WHEN a member of the workspace requests the Report_Route, THE Report_Service SHALL return the number of failing records for each check.
4. WHEN a member of the workspace requests the Report_Route, THE Report_Service SHALL return the Report_Header.
5. IF the batch does not exist in the workspace named in the path, THEN THE Report_Service SHALL return a Problem_Response with status 404.

### Requirement 3: Report wording

**User Story:** As a finance lead, I want the report to claim only what it checked, so that no one reads it as a bank decision.

#### Acceptance Criteria

1. THE Report_Screen SHALL display the Report_Header.
2. THE Report_Screen SHALL contain no statement that a bank will accept or reject a file.

### Requirement 4: Report screen

**User Story:** As an AP clerk, I want a report screen that shows its state, so that I am never left with a blank page.

#### Acceptance Criteria

1. WHEN the Report_Screen loads a report, THE Report_Screen SHALL display the totals, the counts by Country_Group and the counts by check.
2. WHILE the report request is pending, THE Report_Screen SHALL display a loading state.
3. IF the report request fails, THEN THE Report_Screen SHALL display an error state with a readable reason.
4. IF the batch has no records, THEN THE Report_Screen SHALL display an empty state.
5. THE Report_Screen SHALL take every visible text from i18n keys in `en.json`.
6. THE Report_Screen SHALL be operable by keyboard alone.

### Requirement 5: Authorization

**User Story:** As a security reviewer, I want the new route classified, so that no route is open by accident.

#### Acceptance Criteria

1. THE Report_Route SHALL accept only a session member of the workspace named in the path.
2. THE AuthZ_Matrix SHALL classify the Report_Route.
3. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for the Report_Route.

## M2-16 full report

Ticket M2-16 "Health report screen" (journey step 4, storyboard 0:35 to 0:55) replaces the M1-07 country-only report with the full report over the batch's pack, using the classification from M2-15 and the pack schema from M2-06. It adds the owner-only LLM opt-in panel over the settings API built by M2-14. Shapes consumed: the Proposal findings and `records.status` (confidence spec, M2-15), the `Finding`, `EvaluablePack` and `checkedAgainst` shapes (rule-packs spec, M2-06).

Out of scope for M2-16: review actions (M2-17, M2-18), pre-flight of payment files (M2-21), the accuracy page (M3-07) and translations into other languages (M3-10). The report states that a batch was checked against a pack. It does not state that a bank accepts or rejects anything.

### M2-16 Glossary

- **Health_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/health`, declared with zod-openapi.
- **Health_Service**: the code behind the Health_Route in the module that owns the report query.
- **Health_Response**: the JSON body of the Health_Route.
- **Health_Row**: the per-record input of Health_Summary: country, before result, after result and review bucket.
- **Health_Summary**: the pure function `summariseHealth(rows)` in `apps/server/src/report/health-summary.ts`.
- **Batch_Pack**: the rule pack chosen for the batch, identified as `<packId>@<version>`.
- **Before_Result**: `pass` or `fail` for a record, from the Batch_Pack evaluated over the record's persisted original lines.
- **After_Result**: `pass`, `fail` or `pending` for a record, from the findings persisted with the record's Proposal.
- **Failing_Finding**: a finding with severity `reject` or `strip`.
- **Review_Bucket**: one of `auto_approvable`, `needs_review`, `already_valid`, `reviewed`, `pending`.
- **Country_Row**: one entry of `byCountry`, keyed by the Proposal's `Ctry` or `null`.
- **Top_Rule**: one entry of `topRules`, a rule with the number of records that have it before and after.
- **Checked_Against**: the Health_Response object `checkedAgainst` that names the Batch_Pack and its source.
- **Structuring_Job**: the job that structures the records of a batch and stores each Proposal.
- **Health_Screen**: the web route `apps/web/src/routes/batches/$batchId/health.tsx` with its components in `apps/web/src/components/health/`.
- **Opt_In_Panel**: the part of the Health_Screen that shows the LLM opt-in state.
- **Settings_Route**: `PATCH /api/v1/workspaces/{id}/settings`, built by M2-14.
- **Review_Queue**: the review screen of M2-18, reached by the links `?status=`, `?country=` and `?ruleId=`.
- **Screen_Spec**: `docs/design/screens/health-report.md`, the source of the screen copy.
- **Copy_Keys**: the i18n keys in `apps/web/src/i18n/en.json`, synced from the Screen_Spec.
- **Health_Tests**: `apps/server/test/integration/health-report.test.ts`, `apps/server/test/health-summary.property.test.ts` and `apps/web/e2e/health-report.spec.ts`.
- **Seeded_Batch**: a synthetic batch of 500 records created for the Health_Tests.
- **UI_Reviewer**: the `ui-reviewer` agent.

### Requirement 6: Health route contract

**User Story:** As an AP clerk, I want one endpoint that returns the whole report for a batch, so that the screen needs no further calls to show what passes and fails.

#### Acceptance Criteria

1. WHEN a caller with the reviewer role in the workspace requests the Health_Route for an existing batch, THE Health_Service SHALL return a Health_Response with the keys `batch`, `progress`, `checkedAgainst`, `complete`, `totals`, `byCountry`, `topRules` and `llm`.
2. THE Health_Response SHALL contain `batch` with the fields `id`, `status`, `form`, `format`, `fileName`, `sha256`, `createdAt` and `failureReason`.
3. THE Health_Response SHALL contain `progress` with the fields `total`, `structured` and `pending`.
4. THE Health_Response SHALL contain Checked_Against with the fields `packId`, `version`, `ref`, `title`, `sourceTitle`, `sourceUrl`, `retrievedDate`, `effectiveFrom` (a date or `null`), `messageVersion` (a value or `null`) and `ruleCount`.
5. THE Health_Response SHALL contain `llm` with the fields `optIn` and `canChange`.
6. WHEN an API token with the scope `batches:read_summary` requests the Health_Route, THE Health_Service SHALL return the Health_Response.
7. IF the batch belongs to another workspace than the workspace named in the path, or does not exist, THEN THE Health_Service SHALL return a Problem_Response with status 404.
8. IF the caller lacks the reviewer role, or the API token lacks the scope `batches:read_summary`, THEN THE Health_Service SHALL return a Problem_Response with status 403.
9. THE AuthZ_Matrix SHALL classify the Health_Route as reviewer role and API token scope `batches:read_summary`.
10. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for the Health_Route.

### Requirement 7: Before and after computation

**User Story:** As a treasury analyst, I want the report to show the pass rate before and after structuring, so that I see what the work changed.

#### Acceptance Criteria

1. THE Health_Service SHALL compute the Before_Result of each record by evaluating the Batch_Pack over the persisted original lines of the record.
2. WHEN the batch comes from a pain.001 file, THE Health_Service SHALL treat the `lineElements` of the original address as structured fields and every other original line as `AdrLine`.
3. THE Health_Service SHALL evaluate the original address in the batch's target form (the form the After check uses). *(As built: changed from "derive the form" after ui-reviewer round 1 found the derived form made lines-only addresses pass Before while failing After, so the two sides answered different questions.)*
4. THE Health_Service SHALL compute the After_Result of each record from the findings persisted with the record's Proposal.
5. WHERE the Batch_Pack is `core-minimal`, THE Health_Service SHALL add the core-minimal checks to the After_Result, as in M1-07.
6. WHEN a record has at least one Failing_Finding, THE Health_Service SHALL set the Before_Result or After_Result of that record to `fail`.
7. WHEN a record has a Proposal and no Failing_Finding, THE Health_Service SHALL set the After_Result of that record to `pass`.
8. WHEN a record has no Proposal, THE Health_Service SHALL set the After_Result of that record to `pending`.
9. THE Health_Service SHALL assign each record to the Review_Bucket given by `records.status`: `approved`, `edited` and `unknown` to `reviewed`, `pending` and `proposed` to `pending`, and the stored classification state to `auto_approvable`, `needs_review` or `already_valid`.
10. THE Health_Service SHALL set the country of a record to the `Ctry` of the Proposal, or to `null` when the Proposal has none.
11. THE Health_Service SHALL compute the Health_Response by a query over persisted records, Proposals and findings, and SHALL run no structuring in the request.
12. WHILE the batch status is `parsing` or `structuring`, THE Health_Service SHALL set `complete` to `false`.
13. WHEN the batch status is neither `parsing` nor `structuring` and `progress.pending` is 0, THE Health_Service SHALL set `complete` to `true`.
14. IF the batch has `failureReason`, THEN THE Health_Service SHALL return the reason in `batch.failureReason`.

### Requirement 8: Totals, countries and top rules

**User Story:** As an AP clerk, I want totals, a country table and the rules that fail most, so that I know where to look first.

#### Acceptance Criteria

1. THE Health_Response SHALL contain `totals` with `records`, `before` (`pass`, `fail`), `after` (`pass`, `fail`, `pending`) and `review` (`auto_approvable`, `needs_review`, `already_valid`, `reviewed`, `pending`).
2. THE Health_Response SHALL contain one Country_Row per country in `byCountry`, each with `country`, `records`, `before`, `after` and `review` in the shapes of `totals`.
3. THE Health_Response SHALL contain at most 10 Top_Rules, each with `ruleId`, `check` (a value or `null`), `severity`, `messageKey`, `before` and `after`, where `before` and `after` count the records with the rule.
4. THE Health_Service SHALL sort the Top_Rules by `before` descending, then `after` descending, then `ruleId` ascending.
5. THE Health_Summary SHALL compute `totals` and `byCountry` from a list of Health_Rows.
6. FOR ALL lists of Health_Rows, THE Health_Summary SHALL satisfy: each group of `totals` (`before`, `after`, `review`) sums to `totals.records`, `totals.records` equals the number of rows, and each total equals the sum of the same field over `byCountry` (property H1).
7. WHEN a request is made for the Seeded_Batch, THE Health_Service SHALL return a Health_Response that satisfies H1.

### Requirement 9: Structuring with the batch pack

**User Story:** As a finance lead, I want structuring to use the pack I chose, so that the "after" numbers are measured against the same rules as the "before" numbers.

#### Acceptance Criteria

1. THE Structuring_Job SHALL take the pipeline charset from the Batch_Pack.
2. THE Structuring_Job SHALL evaluate the Batch_Pack findings with the form set to the target form of the batch.
3. THE Structuring_Job SHALL store the pack findings with the Proposal.
4. THE Structuring_Job SHALL classify each Proposal with the required elements of the Batch_Pack.
5. WHERE the Batch_Pack is `core-minimal`, THE Structuring_Job SHALL behave as in M1-07.

### Requirement 10: Health screen content

**User Story:** As an AP clerk, I want a screen that shows before and after, by country and by rule, so that I can decide what to review first.

#### Acceptance Criteria

1. WHEN the Health_Screen loads a complete Health_Response, THE Health_Screen SHALL display a band with the before totals and the after totals.
2. THE Health_Screen SHALL display the wording "checked against `<pack>@<version>`" with the source and the retrieved date of the Checked_Against object.
3. THE Health_Screen SHALL display a per-country table with the number of records (n) of each Country_Row.
4. THE Health_Screen SHALL allow the per-country table to be sorted by each column, and SHALL announce the sort order of the table.
5. THE Health_Screen SHALL display the Top_Rules with their counts and the text of their `messageKey`.
6. THE Health_Screen SHALL display, for each Country_Row and each Top_Rule, a plain link to the Review_Queue with the query parameter `country` or `ruleId`.
7. THE Health_Screen SHALL display, for each Review_Bucket that has records, a plain link to the Review_Queue with the query parameter `status`.
8. THE Health_Screen SHALL display no Swift cutover date.
9. THE Health_Screen SHALL label the review buckets as confidence, and SHALL not present confidence as accuracy.

### Requirement 11: Health screen states

**User Story:** As an AP clerk, I want every state of the report to be visible, so that I am never left with a blank page.

#### Acceptance Criteria

1. WHILE the Health_Response is loading, THE Health_Screen SHALL display a skeleton.
2. IF the batch has zero records, THEN THE Health_Screen SHALL display an empty state.
3. IF the Health_Route request fails, THEN THE Health_Screen SHALL display the Problem_Response rendered as a readable reason, with a retry control.
4. WHILE `complete` is `false`, THE Health_Screen SHALL display the in-progress state with the counts of `progress`, and SHALL poll the Health_Route every 2 seconds.
5. WHEN `complete` becomes `true`, THE Health_Screen SHALL stop polling.
6. IF the batch status is `failed`, THEN THE Health_Screen SHALL display the failed state with the `failureReason`.
7. THE Health_Screen SHALL call the real Health_Route in the product path.

### Requirement 12: LLM opt-in panel

**User Story:** As a workspace owner, I want to switch the LLM step on or off from the report, so that I know when address lines leave the system.

#### Acceptance Criteria

1. THE Opt_In_Panel SHALL display the current LLM opt-in state, on or off.
2. WHERE the caller is an owner of the workspace, THE Opt_In_Panel SHALL display a switch that calls the Settings_Route.
3. WHERE the caller is an owner of the workspace, THE Opt_In_Panel SHALL display the one-line disclosure that address lines, not names, go to Anthropic when the LLM step is on.
4. WHERE the caller is a reviewer and not an owner, THE Opt_In_Panel SHALL display the state only and no switch.
5. IF a reviewer who is not an owner calls the Settings_Route to change the LLM opt-in, THEN THE Settings_Route SHALL return a Problem_Response with status 403.
6. WHEN an owner changes the LLM opt-in, THE Settings_Route SHALL write an audit entry for the change.
7. THE Health_Response SHALL set `llm.canChange` to `true` for an owner and to `false` for a reviewer who is not an owner.

### Requirement 13: Wording and copy

**User Story:** As a finance lead, I want the screen to claim only what was checked, so that no one reads it as a bank decision.

#### Acceptance Criteria

1. THE Health_Screen SHALL take every visible text from Copy_Keys.
2. THE Health_Screen SHALL keep the Copy_Keys in sync with the Copy table of the Screen_Spec.
3. THE Health_Screen SHALL contain no statement that a bank will accept or reject a file.
4. THE Health_Screen route files SHALL contain no hard-coded user-facing string.
5. WHEN the Screen_Spec is missing or does not cover the five states, THE project SHALL have the `ux-designer` agent write or extend the Screen_Spec before the Health_Screen is built.

### Requirement 14: Keyboard and accessibility

**User Story:** As a keyboard user, I want every control reachable and visible, so that I can use the report without a mouse.

#### Acceptance Criteria

1. THE Health_Screen SHALL make every control reachable by Tab in a logical order.
2. WHEN a control with a sort or toggle function has focus and the user presses Enter or Space, THE Health_Screen SHALL perform the function of the control.
3. THE Health_Screen SHALL display a visible focus indicator on every control.
4. THE Health_Screen SHALL render the loading, empty, error, in-progress and failed states with zero WCAG 2.2 AA violations reported by axe.
5. WHEN the UI_Reviewer reviews screenshots of the Health_Screen at widths 375, 768 and 1440 pixels, in light and dark themes, in every state, THE UI_Reviewer SHALL return PASS.

### Requirement 15: Performance and tests

**User Story:** As a developer, I want the report measured, so that the numbers in the repo come from a run.

#### Acceptance Criteria

1. WHEN 50 local requests are made to the Health_Route for the Seeded_Batch, THE Health_Tests SHALL measure the p95 response time and print it, and the p95 SHALL be at most 300 ms.
2. THE Health_Tests SHALL include an integration test on the Seeded_Batch for the Health_Response, the authorization cases and the LLM opt-in cases.
3. THE Health_Tests SHALL include a Playwright test that checks the Seeded_Batch content in the Health_Screen: before and after totals, per-country table with n, top failing rules and the "checked against" wording.
4. WHERE a Playwright test needs the loading, empty, error, in-progress or failed state, THE Health_Tests SHALL stub the Health_Route with `page.route` in the test only.
5. THE Health_Tests SHALL include a keyboard-only Playwright test.
6. THE Health_Tests SHALL include an axe check for the five states.
7. THE Health_Tests SHALL include a grep test that finds no "will accept" and no "will reject" in `apps/web/src`.

### Requirement 16: Property H1 and records

**User Story:** As a reviewer, I want the totals proven consistent for any batch, so that the report never contradicts itself.

#### Acceptance Criteria

1. THE Health_Summary SHALL be a pure function with no I/O in `apps/server/src/report/health-summary.ts`.
2. THE Health_Tests SHALL test property H1 with fast-check in `apps/server/test/health-summary.property.test.ts` with at least 500 runs.
3. THE Health_Tests SHALL use a domain arbitrary for Health_Rows with country codes from the countries in scope and `null`.
4. THE project SHALL record one planted bug for H1, with its counterexample and seed, in the task that adds the property.
5. WHEN the spec is updated, THE project SHALL add a row for the session to `docs/kiro-usage.md`.

## Traceability: ticket M2-16 acceptance criteria

The criteria are copied from `.github/plan/M2-16-health-report-screen.md`.

| # | Ticket acceptance criterion | Requirements |
|---|---|---|
| 1 | Against a seeded 500-row synthetic batch, `GET /api/batches/{id}/health` returns totals that satisfy H1 (property test plus an integration test on the seeded batch) and responds in p95 ≤ 300 ms over 50 local requests (measured, printed by the test). | R6.1, R7.11, R8.5, R8.6, R8.7, R15.1, R15.2, R16.1, R16.2 |
| 2 | The screen shows before and after totals, the per-country table with n, the top failing rules, and "checked against `<pack>@<version>`" with source and retrieved date: proven by a Playwright component or page test on the seeded batch. | R10.1, R10.2, R10.3, R10.5, R15.3 |
| 3 | Loading, empty, error, in-progress and failed states each render, proven by Playwright with network routing to stub the API responses in the test only (the product path calls the real API). | R11.1, R11.2, R11.3, R11.4, R11.6, R11.7, R15.4 |
| 4 | Every control is reachable and operable by keyboard alone (Tab order, Enter/Space on sort and toggle), shown by a Playwright keyboard-only test; visible focus on every control. | R10.4, R14.1, R14.2, R14.3, R15.5 |
| 5 | axe reports zero WCAG 2.2 AA violations on all five states. | R14.4, R15.6 |
| 6 | A reviewer cannot toggle LLM opt-in (control absent in the UI, 403 from the API); an owner can, and the change is audited. | R12.2, R12.4, R12.5, R12.6, R12.7, R15.2 |
| 7 | No hard-coded user-facing string in the route files (biome/i18n check or a grep test), and "will accept"/"will reject" appear nowhere in `apps/web/src`. | R13.1, R13.3, R13.4, R15.7 |
| 8 | `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states. | R14.5 |
