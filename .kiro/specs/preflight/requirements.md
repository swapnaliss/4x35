# Requirements Document

## Introduction

Ticket M2-21 "Pre-flight + red→green" is journey step 7 (pillar P5): a payment file is checked, transaction by transaction, against the chosen bank pack, first as uploaded ("before", red) and then with the approved master-list addresses applied ("after", green). Every result says "checked against `<pack>@<version>`". Nothing here states that a bank will accept or reject a file. A PreflightRun is immutable (architecture §2). Linking of parties to approved addresses is ADR 0022 and the `payment-file-link` spec (M2-20). The jobs follow ADR 0006, the provenance rules ADR 0008, the element map ADR 0009 and the byte splice ADR 0010.

Out of scope (ticket): writing and downloading the corrected file (M2-22); new rules or packs (M2-07 to M2-09).

Properties F1 to F3 are named by the ticket and kept verbatim in `design.md` next to P1 to P3.

Decisions taken before this spec (stated, not reopened):

- API paths: `POST /api/v1/workspaces/{id}/batches/{batchId}/preflight`, `GET /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs` and `GET /api/v1/workspaces/{id}/preflight-runs/{runId}`.
- Core (pure, `packages/core/src/preflight/`) holds `apply.ts` (`buildAfter`) and `run.ts` (`runPreflight`). The "after" address goes through core `place` with the form of the master list batch.
- Pack context per party call: `serviceLevel`, `currency`, `debtorCountry`, `creditorCountry`, `partyBic` and `debtorAgentCountry`. The `form` is left unset.
- The job `preflight.run` is chunked at 200 transactions and writes chunk results into `preflight_jobs.chunk_results`. The chunk that completes the job splices, validates and inserts the immutable run in one transaction.
- Migration `0012` adds `preflight_jobs`, the `preflight_runs_no_update` trigger and the REVOKE on `preflight_runs`.
- The screen route is `/w/:workspaceId/batches/:batchId/preflight`.

## Glossary

- **Spec_Author**: the person or Kiro session that writes the spec files for this ticket.
- **Core_Package**: `packages/core`, which has no I/O.
- **Apply_Module**: `packages/core/src/preflight/apply.ts`.
- **Build_After_Function**: `buildAfter(input)` in the Apply_Module.
- **Run_Module**: `packages/core/src/preflight/run.ts`.
- **Run_Function**: `runPreflight({pack, version, transactions, parties, after})` in the Run_Module.
- **Place_Function**: `place(address, version, form, pack)` in `packages/core/src/rules/element-map.ts`.
- **Element_Map**: `ELEMENT_MAP` in `packages/core/src/rules/element-map.ts` (ADR 0009).
- **Evaluate_Function**: `evaluate(pack, version, party, address, context)` in `packages/core/src/rules/evaluate.ts`.
- **Applicable_Function**: `isApplicable(status)` in `packages/core/src/linking/match.ts`.
- **Payment_Batch**: a batch of kind `payment_file` (pain.001 or MT101).
- **Pain001_Batch**: a Payment_Batch whose file is a pain.001.
- **Master_Batch**: a batch of kind `master_list`.
- **Master_Form**: the address form (`structured` or `hybrid`) of the Master_Batch.
- **Transaction**: one `CdtTrfTxInf` of a pain.001 file.
- **Transaction_Parties**: the creditor, creditor agent and ultimate creditor of the Transaction, and the debtor, debtor agent and ultimate debtor of its `PmtInf`. The initiating party is not one of them.
- **Linked_Applied_Party**: a Transaction_Party whose Link has the status `matched` and whose Master_Record is accepted by the Applicable_Function.
- **After_Address**: the `RuleAddress` and the placed elements that the Build_After_Function returns for one Linked_Applied_Party.
- **Placement_Finding**: a `PlacementFinding` returned by the Place_Function.
- **Rule_Finding**: a finding of the Evaluate_Function.
- **Tx_Result**: `{txId, endToEndId, before, after, status, beforeStatus}` for one Transaction.
- **Tx_Status**: `red`, `amber` or `green`. `red` when any finding has severity `reject`; `amber` when findings exist and all have severity `strip` or `warn`; `green` when there is no finding.
- **Pack_Ref**: `<packId>@<packVersion>`.
- **Run_Summary**: the counts of Tx_Status before and after, the number of Transactions that moved from red to green (`fixed`), the number still red after (`remaining`), the link counts and the Xsd_Status.
- **Xsd_Status**: one of `valid`, `invalid`, `unavailable`, `not_run`.
- **Preflight_Run**: a row of `preflight_runs` (immutable): batch, pack, `results`, `summary`, `at`.
- **Preflight_Job**: a row of `preflight_jobs` (migration 0012) with `status` `queued`, `done` or `failed`.
- **Job_Handler**: the pg-boss job `preflight.run` in `apps/server/src/modules/preflight/job.ts`.
- **Chunk_Results**: `preflight_jobs.chunk_results`, the per-chunk Tx_Results keyed by chunk number.
- **Writer**: the M2-03 writer in `packages/formats` (`renderPostalAddress` and `splice`).
- **Xsd_Validator**: `validateXsd` in `packages/formats/src/pain001/xsd.ts` (xmllint-wasm, no network).
- **After_File**: the pain.001 bytes in memory with the `PstlAdr` ranges of Linked_Applied_Parties spliced. It is never stored or offered here.
- **Start_Endpoint**: `POST /api/v1/workspaces/{id}/batches/{batchId}/preflight`.
- **Runs_Endpoint**: `GET /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs`.
- **Run_Endpoint**: `GET /api/v1/workspaces/{id}/preflight-runs/{runId}`.
- **Preflight_Routes**: the zod-openapi routes in `apps/server/src/modules/preflight/routes.ts`.
- **Preflight_Repository**: the queries in `apps/server/src/modules/preflight/repository.ts`, implemented through the workspace-scoped repository layer.
- **Offered_Pack**: a pack that declares the message version of the file, with its source and retrieved date.
- **Problem_Response**: an `application/problem+json` response.
- **Problem_Base**: the base URI that the existing problem types of the server use.
- **Authz_Matrix**: the authorization matrix in `apps/server/src/authz/matrix.ts` and its test.
- **Audit_Writer**: the audit recorder in `apps/server/src/audit/record.ts`.
- **Purge_Job**: the retention job in `packages/db/src/repo/retention.ts` that deletes expired batches (ADR 0023).
- **Preflight_Screen**: the web route `/w/:workspaceId/batches/:batchId/preflight`, built to `docs/design/screens/preflight.md`.
- **Screen_Spec**: `docs/design/screens/preflight.md`.
- **Copy_Keys**: the `preflight.*` keys in `apps/web/src/i18n/en.json`, synced from the Copy table of the Screen_Spec.
- **Before_After_Band**: the M2-16 summary band component.
- **Preflight_E2E**: the Playwright spec `apps/web/e2e/preflight.spec.ts`.
- **UI_Reviewer**: the `ui-reviewer` agent.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a maintainer, I want the capability specified in Kiro and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Spec_Author SHALL write `.kiro/specs/preflight/{requirements.md (EARS), design.md, tasks.md}`.
2. THE Spec_Author SHALL log the Kiro session in `docs/kiro-usage.md`.
3. THE design.md SHALL name each of the properties F1 to F3 as a fast-check test under `packages/core/test/preflight/*.property.test.ts` with numRuns of at least 1000.
4. THE design.md SHALL record, for each of F1 to F3, one deliberately wrong implementation that the property fails on, with the counterexample and seed.

### Requirement 2: Build the "after" address

**User Story:** As a treasury analyst, I want the approved address placed into the message version of the file, so that the "after" view shows what the file would hold.

#### Acceptance Criteria

1. WHEN the Build_After_Function receives the fields of an approved or edited master Proposal for a Linked_Applied_Party, THE Build_After_Function SHALL build a `RuleAddress` from those fields and pass it to the Place_Function with the message version of the file, the Master_Form and the pack.
2. THE Build_After_Function SHALL return the placed elements, the After_Address `RuleAddress` and the Placement_Findings.
3. IF a field value is longer than the maximum length of its element in the Element_Map, THEN THE Build_After_Function SHALL leave that value out of the placed elements and SHALL return the finding `length.exceeded` with the length and the maximum.
4. THE Build_After_Function SHALL keep the party name of the file as the `name` of the After_Address.
5. WHERE the message version is `pain.001.001.12`, THE Build_After_Function SHALL compute the After_Address.
6. THE Build_After_Function SHALL import no framework, SDK or database module and SHALL perform no I/O.

### Requirement 3: Run the pack per transaction

**User Story:** As an AP clerk, I want each transaction checked before and after, so that I see which ones move from red to green.

#### Acceptance Criteria

1. WHEN the Run_Function receives a pack, a message version, Transactions, parties and After_Addresses, THE Run_Function SHALL return one Tx_Result per Transaction with `before` and `after` findings, `status` and `beforeStatus`.
2. THE Run_Function SHALL evaluate for each Transaction its own creditor, creditor agent and ultimate creditor and the debtor, debtor agent and ultimate debtor of its `PmtInf`, and SHALL evaluate no initiating party.
3. THE Run_Function SHALL compute `before` from the address as the file holds it and `after` from the After_Address of each Linked_Applied_Party and the file's address of every other Transaction_Party.
4. THE Run_Function SHALL add the Placement_Findings of a Linked_Applied_Party to the `after` findings of its Transaction.
5. THE Run_Function SHALL set Tx_Status for `status` from the `after` findings and for `beforeStatus` from the `before` findings, using the definition of Tx_Status.
6. THE Run_Function SHALL pass to each Evaluate_Function call the `serviceLevel` of the Transaction, else of its `PmtInf`, the `currency`, the `debtorCountry`, the `creditorCountry` (the country of the credited account IBAN, else the creditor `Ctry`) and no `form`.
7. WHEN the Run_Function evaluates a creditor agent or a debtor agent, THE Run_Function SHALL pass `partyBic` and SHALL pass `debtorAgentCountry` as characters 5 to 6 of the debtor agent BIC, else the country of the debtor IBAN.
8. IF the pack does not declare the message version, THEN THE Run_Function SHALL return an error that names the Pack_Ref and the version.
9. WHEN the Run_Function runs twice on the same inputs, THE Run_Function SHALL return equal results.
10. THE Run_Function SHALL import no framework, SDK or database module and SHALL perform no I/O.

### Requirement 4: Properties F1 to F3

**User Story:** As a maintainer, I want the pre-flight invariants proved by property tests, so that a regression is caught.

#### Acceptance Criteria

1. FOR ALL files, links and packs, THE Run_Function SHALL satisfy that the "after" view of a Transaction differs from its "before" view only in the `PstlAdr` of Linked_Applied_Parties (F1).
2. FOR ALL Linked_Applied_Parties, THE Build_After_Function SHALL satisfy that the placed elements contain no element that the Element_Map lacks for the message version, that a hybrid address has at most 2 `AdrLine` and has `TwnNm` and `Ctry`, and that every placed value fits its XSD maximum length (F2).
3. FOR ALL files, links and pack versions, THE Run_Function SHALL return the same results when run again and when the input order of Transactions, parties and links changes (F3).
4. THE property tests SHALL use domain arbitraries for address lines with whitespace runs, tabs, non-breaking spaces, NFC and NFD forms, Unicode letters from the countries in scope, and lengths around each field limit (15, 16, 17; 34, 35, 36; 69, 70, 71).
5. THE property tests SHALL run with numRuns of at least 1000.

### Requirement 5: Schema

**User Story:** As a maintainer, I want pre-flight jobs and immutable runs stored in Postgres, so that a run is recorded, idempotent and purged with its batch.

#### Acceptance Criteria

1. THE migration `0012_*` SHALL create `preflight_jobs` with `id`, `batch_id` (references `batches`, cascade delete), `pack_id`, `pack_version`, `status` (CHECK `queued | done | failed`), `chunks`, `done_chunks` (integer array), `chunk_results` (jsonb), `transactions` (integer), `run_id` (references `preflight_runs`), `failure_reason`, `created_by`, `created_at` and `finished_at`.
2. THE migration `0012_*` SHALL create the trigger `preflight_runs_no_update` on `preflight_runs` that executes `immutable_statement()` from migration 0002 before every UPDATE.
3. THE migration `0012_*` SHALL revoke UPDATE and TRUNCATE on `preflight_runs` from the role `fourx35_app`.
4. IF code updates a Preflight_Run through the Preflight_Repository, THEN THE database SHALL raise an error and SHALL leave the row unchanged.
5. WHEN a person starts a new run for the same batch and pack, THE Preflight_Repository SHALL insert a new Preflight_Run row and SHALL leave earlier rows unchanged.

### Requirement 6: Start a pre-flight run

**User Story:** As a treasury analyst, I want to start a pre-flight of a payment file against a pack, so that I see the result per transaction.

#### Acceptance Criteria

1. WHEN a member posts `{packId, packVersion}` to the Start_Endpoint for a parsed Pain001_Batch and no queued Preflight_Job exists for the batch and pack, THE Preflight_Routes SHALL insert a Preflight_Job, enqueue one Job_Handler job per chunk in the same transaction, and return 202.
2. WHEN a queued Preflight_Job exists for the same batch and the same pack, THE Preflight_Routes SHALL return 200 with that Preflight_Job and SHALL enqueue nothing.
3. IF the batch belongs to another workspace or does not exist, THEN THE Preflight_Routes SHALL return a 404 Problem_Response.
4. IF the batch is not a Payment_Batch, or is an MT101 batch, THEN THE Preflight_Routes SHALL return a 422 Problem_Response with the type `<Problem_Base>/preflight/wrong_kind`.
5. IF the pack id is not known, THEN THE Preflight_Routes SHALL return a 422 Problem_Response with the type `<Problem_Base>/preflight/pack_unknown`.
6. IF the pack does not have the requested version, or does not declare the message version of the file, THEN THE Preflight_Routes SHALL return a 422 Problem_Response with the type `<Problem_Base>/preflight/version_not_in_pack`.
7. IF the batch is not parsed yet, THEN THE Preflight_Routes SHALL return a 409 Problem_Response with the type `<Problem_Base>/preflight/not_parsed`.
8. THE Preflight_Routes SHALL do no pre-flight work inside the request.

### Requirement 7: Pre-flight job

**User Story:** As a maintainer, I want pre-flight to run as an idempotent background job, so that a retry or a replay changes nothing.

#### Acceptance Criteria

1. THE Job_Handler SHALL process at most 200 Transactions per chunk and SHALL use the key `(batchId, <Pack_Ref>, preflight.<jobId>, chunk)`.
2. WHEN the Job_Handler processes a chunk, THE Job_Handler SHALL write the Tx_Results of that chunk into Chunk_Results under the chunk number and SHALL add the chunk to `done_chunks`.
3. WHEN the Job_Handler replays a chunk that is already done, THE Job_Handler SHALL overwrite Chunk_Results with the same value and SHALL change no other row.
4. WHEN the Job_Handler completes the last chunk, THE Job_Handler SHALL, in one transaction, insert the Preflight_Run with the results and the Run_Summary, set `run_id` and `status` `done` on the Preflight_Job, write the audit event `preflight.completed` and emit the `PreflightCompleted` event.
5. THE audit event `preflight.completed` SHALL carry ids and counts only and SHALL carry no address, name or account value.
6. IF the Job_Handler fails after its retries, THEN THE Job_Handler SHALL set the Preflight_Job `status` to `failed` and store the reason in `failure_reason`.
7. THE Job_Handler SHALL read the Master_Batch address fields only through the workspace-scoped repository layer.
8. WHEN the Payment_Batch has no Link_Run, THE Job_Handler SHALL apply no address, so that `after` equals `before` for every Transaction.

### Requirement 8: XSD check of the "after" file

**User Story:** As an ERP admin, I want the corrected file checked against the pain.001 schema in memory, so that a schema error shows up before export.

#### Acceptance Criteria

1. WHEN the Job_Handler completes the last chunk for a pain.001.001.03 or pain.001.001.09 file, THE Job_Handler SHALL build the After_File with the Writer, splicing only the `PstlAdr` ranges of Linked_Applied_Parties, and SHALL validate it with the Xsd_Validator.
2. IF the Xsd_Validator reports errors, THEN THE Job_Handler SHALL store each error as a finding on the Preflight_Run and SHALL set the Xsd_Status to `invalid`.
3. IF the XSD file of the message version is missing, THEN THE Job_Handler SHALL store the run finding `xsd.unavailable`, SHALL set the Xsd_Status to `unavailable` and SHALL complete the run.
4. WHERE the message version is `pain.001.001.12`, THE Job_Handler SHALL set the Xsd_Status to `not_run` and SHALL build no After_File.
5. THE Job_Handler SHALL run the Xsd_Validator without network access.
6. THE Job_Handler SHALL store no After_File bytes in the database.
7. WHEN the Xsd_Validator reports no error, THE Job_Handler SHALL set the Xsd_Status to `valid`.

### Requirement 9: Run summary and result shape

**User Story:** As an AP clerk, I want counts before and after and the number of fixed transactions, so that I see what applying approved addresses changed.

#### Acceptance Criteria

1. THE Run_Summary SHALL contain the number of Transactions, the number of `red`, `amber` and `green` Transactions before and after, `fixed`, `remaining`, the Xsd_Status and the Pack_Ref.
2. THE Run_Summary SHALL set `fixed` to the number of Transactions with `beforeStatus` red and `status` green.
3. THE Run_Summary SHALL set `remaining` to the number of Transactions with `status` red.
4. THE Preflight_Run SHALL store, per Transaction, `txId`, `endToEndId`, `before`, `after`, `status`, `beforeStatus`, and per Transaction_Party its role and its link status (`matched`, `ambiguous`, `none`) and whether its address was applied.
5. THE Run_Summary SHALL contain the counts of Transaction_Parties by link status.
6. WHERE the message version is `pain.001.001.12`, THE Run_Summary SHALL state that export is not offered.

### Requirement 10: List runs for a batch

**User Story:** As a treasury analyst, I want to see the active job, past runs and the packs on offer for a file, so that I can choose a pack and rerun.

#### Acceptance Criteria

1. WHEN a member requests the Runs_Endpoint, THE Preflight_Routes SHALL return the active Preflight_Job with its progress (`chunks`, `done_chunks`, `transactions`), the Run_Summaries newest first, the Offered_Packs and the file facts.
2. THE Preflight_Routes SHALL return, per Offered_Pack, the pack id, the version, the title, the source title, the source URL and the retrieved date.
3. THE Preflight_Routes SHALL return the file facts `fileName`, `messageVersion`, `signed` and `transactions`.
4. THE Preflight_Routes SHALL list as Offered_Packs only packs that declare the message version of the file.
5. IF the batch belongs to another workspace or does not exist, THEN THE Preflight_Routes SHALL return a 404 Problem_Response.
6. THE Preflight_Routes SHALL return the failure reason of a failed Preflight_Job.

### Requirement 11: Read one run

**User Story:** As a treasury analyst, I want to read one run in full, so that I can see each transaction's findings.

#### Acceptance Criteria

1. WHEN a member requests the Run_Endpoint for a run of the workspace, THE Preflight_Routes SHALL return the Preflight_Run with its results, its Run_Summary and the run findings.
2. IF the run belongs to another workspace or does not exist, THEN THE Preflight_Routes SHALL return a 404 Problem_Response.
3. THE Preflight_Routes SHALL return the Pack_Ref and the pack source and retrieved date with each run.
4. THE Preflight_Routes SHALL mask every account number to its last 4 characters in every response.

### Requirement 12: Authorization and workspace scope

**User Story:** As a workspace owner, I want pre-flight limited to authorised people and scoped tokens, so that only they start runs.

#### Acceptance Criteria

1. THE Preflight_Routes SHALL allow the Start_Endpoint, the Runs_Endpoint and the Run_Endpoint to a session with the role reviewer or owner.
2. THE Preflight_Routes SHALL allow the Start_Endpoint to an API token with the scope `records:edit`.
3. THE Preflight_Routes SHALL allow the Runs_Endpoint and the Run_Endpoint to an API token with the scope `records:read`.
4. WHEN a session posts to the Start_Endpoint, THE Preflight_Routes SHALL require a valid CSRF token.
5. THE Preflight_Repository SHALL read and write only through the workspace-scoped repository layer.
6. THE Authz_Matrix test SHALL cover the Start_Endpoint, the Runs_Endpoint and the Run_Endpoint.
7. THE Preflight_Routes SHALL return every error as a Problem_Response.

### Requirement 13: Retention

**User Story:** As a data protection lead, I want pre-flight data deleted with its batch, so that no address data outlives the 30-day rule.

#### Acceptance Criteria

1. WHEN the Purge_Job deletes a Payment_Batch, THE Purge_Job SHALL delete its Preflight_Jobs together with its Preflight_Runs.

### Requirement 14: Pre-flight screen content

**User Story:** As a treasury analyst, I want one screen that shows each transaction before and after, so that I see red turn green.

#### Acceptance Criteria

1. THE Preflight_Screen SHALL follow the Screen_Spec and SHALL take every visible text from Copy_Keys.
2. THE Preflight_Screen SHALL show a pack picker that lists only the Offered_Packs with their source and retrieved date.
3. WHEN a run is shown, THE Preflight_Screen SHALL show the scope line "Checked against `<pack>@<version>`" with the source popover.
4. THE Preflight_Screen SHALL show the summary before → after in the Before_After_Band style with the counts of Pass, Warning, Fail and Needs review and the count of Transactions that moved from fail to pass.
5. THE Preflight_Screen SHALL show a link panel with the counts of matched, ambiguous and unmatched parties, each linking to the links screen (M2-20) and the review queue (M2-18) filtered to those parties.
6. THE Preflight_Screen SHALL show a Transactions grid with the columns Before, After, End-to-end id, Party, Country, Amount, Link and Findings, with each status shown as icon and text.
7. THE Preflight_Screen SHALL show filter chips Still failing, Fixed, Needs review and All.
8. WHEN a person expands a Transaction, THE Preflight_Screen SHALL show its findings with rule and element and the address before and after.
9. WHERE the file carries `ds:Signature`, THE Preflight_Screen SHALL show a warning that applying changes invalidates the signature.
10. THE Preflight_Screen SHALL show "checked against `<pack>@<version>`" and SHALL show no text that says a bank will accept or reject a file.
11. WHERE the message version is `pain.001.001.12`, THE Preflight_Screen SHALL show the results and SHALL not offer "Go to export".

### Requirement 15: Pre-flight screen states, keyboard and accessibility

**User Story:** As a keyboard user, I want every state and control reachable and readable, so that I can use the screen without a mouse or colour.

#### Acceptance Criteria

1. WHILE the Preflight_Job is queued, THE Preflight_Screen SHALL show the progress panel with done and total Transactions and SHALL poll the Runs_Endpoint every 2 seconds.
2. WHEN the Preflight_Job is done or failed, THE Preflight_Screen SHALL stop polling.
3. WHILE no result has arrived, THE Preflight_Screen SHALL show skeleton rows with the caption "Checking transactions".
4. IF the batch has no payment file or no transaction with an address, THEN THE Preflight_Screen SHALL show the empty state of the Screen_Spec.
5. IF the Preflight_Job failed, or a request fails, THEN THE Preflight_Screen SHALL show the error state with the stored reason, the trace id and "Run pre-flight again".
6. IF the Xsd_Status is `invalid`, THEN THE Preflight_Screen SHALL show the XSD finding and SHALL show no Transaction as pass because of it.
7. THE Preflight_Screen SHALL convey Before and After status by icon and text as well as colour.
8. THE Preflight_Screen SHALL support the keyboard map of the Screen_Spec.
9. THE Preflight_E2E SHALL run axe against WCAG 2.2 AA with zero violations on the loading, empty, in-progress, error and success states and SHALL complete a keyboard-only path.
10. WHEN the UI_Reviewer reviews screenshots of the Preflight_Screen at 375, 768 and 1440 pixels, in light and dark themes, in every state, THE UI_Reviewer SHALL return PASS.

### Requirement 16: Performance and integration tests

**User Story:** As a maintainer, I want the demo counts, the XSD check and the timing measured, so that the numbers shown come from a run.

#### Acceptance Criteria

1. WHEN a pre-flight of 500 Transactions runs on the local stack, THE Job_Handler SHALL complete it in at most 10 seconds, and the integration test SHALL measure and print the time.
2. WHEN the integration test pre-flights the synthetic demo pain.001.001.09 against each launch bank pack, THE integration test SHALL find each Transaction with an applied approved address red before and green after, and the counts SHALL equal the expected counts of the fixture.
3. WHEN the integration test validates the After_File of the .03 and .09 fixtures, THE Xsd_Validator SHALL report no error.
4. WHEN the integration test applies a fixture value longer than its element maximum, THE Preflight_Run SHALL hold a `length.exceeded` finding for that value and THE After_File SHALL hold no truncated value.
5. THE integration test SHALL run `UPDATE preflight_runs` through the Preflight_Repository and SHALL expect an error.
6. THE integration test SHALL start a second run for the same batch and pack and SHALL expect two Preflight_Run rows.
7. THE integration test SHALL use the real routes and the real job in the product path.
8. THE validation gate SHALL find no "will accept" and no "will reject" in `apps/web/src` and `apps/server/src`.

### Requirement 17: Handoff

**User Story:** As the author of M2-22, I want the run shape and the "after" builder published, so that the export starts from a run id.

#### Acceptance Criteria

1. THE design.md SHALL publish the Tx_Result shape, the Run_Summary shape and the entry point of the Build_After_Function.
2. THE design.md SHALL publish the selectors that the red to green assertion of M2-26 uses.

## Ticket Acceptance Criteria (M2-21, verbatim) and traceability

| # | Ticket acceptance criterion | Requirements |
|---|---|---|
| 1 | F1–F3 pass at ≥ 1,000 runs. | R1.3, R1.4, R4.1, R4.2, R4.3, R4.4, R4.5 |
| 2 | On the synthetic demo pain.001.001.09 (M2-24) checked against each launch bank pack, the integration test shows transactions red before and green after for every party with an applied approved address, and the counts match the fixture's expected values. | R3.1, R3.3, R3.5, R9.1, R9.2, R16.2, R16.7 |
| 3 | The XSD check of the in-memory "after" file passes for .03 and .09 fixtures; a fixture with a deliberately over-length applied value yields an XSD/length finding and is never truncated. | R2.3, R8.1, R8.2, R16.3, R16.4 |
| 4 | Pre-flight of 500 transactions completes in ≤ 10 s on the local stack (measured and printed). | R7.1, R16.1 |
| 5 | A PreflightRun row cannot be updated (a test attempts UPDATE through the repository and gets an error); a re-run creates a new row. | R5.2, R5.3, R5.4, R5.5, R16.5, R16.6 |
| 6 | The screen shows "checked against `<pack>@<version>`", never "will accept"/"will reject"; status is distinguishable without colour (Playwright checks the text/icon label). | R14.3, R14.6, R14.10, R15.7, R16.8 |
| 7 | Loading, empty, in-progress and error states render; the screen works by keyboard alone; axe reports zero WCAG 2.2 AA violations (Playwright). | R15.1, R15.3, R15.4, R15.5, R15.8, R15.9 |
| 8 | `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states. | R15.10 |

Remaining ticket scope items map as follows: scope 1 to R1; scope 2 to R2, R3, R4; scope 3 to R6, R7, R8; scope 4 to R10, R11, R12; scope 5 to R14, R15; scope 6 to R14.9; handoff to R17.

## Open points for design.md

1. **Route path of the screen.** The ticket names the file `apps/web/src/routes/batches/$batchId/preflight.tsx` and the screen spec says `/batches/:id/preflight`. The decision is `/w/:workspaceId/batches/:batchId/preflight`. The design confirms the file path under the router's workspace layout.
2. **API paths.** The ticket writes `/api/batches/{id}/preflight`. The decision uses the workspace-scoped `/api/v1/workspaces/{id}/...` form, as M2-20 does. R6 to R12 follow the decision.
3. **Link status per party in the run.** The screen's Link column, the link panel and the "Needs review" badge need the link status of each party, but decision 3 lists no such field in the Tx_Result. R9.4 stores a snapshot per party in the run so the immutable run stays readable after later link changes. The design confirms the shape, or reads link status live instead.
4. **Which link run and Master_Batch.** `payment_file_links` is unique per `(payment_batch_id, master_batch_id)`, so a Payment_Batch can have several. The decision takes the Master_Form from "the master list batch". The design states how the job picks the Master_Batch when there are several (for example the latest done Link_Run) and what the picker shows.
5. **Review status in "After".** Tx_Status has three values (red, amber, green). The screen has a fourth badge, Needs review, for ambiguous, unmatched or unapproved parties. R14.4 derives it from the stored link status. The design defines the exact rule for the grid and the counts.
6. **pain.001.001.12 and the XSD.** `renderPostalAddress` is read-only for .12, so no After_File can be spliced. R8.4 sets the Xsd_Status `not_run` rather than invent a check. The design confirms, and decides how the screen words it.
7. **"Go to export" before M2-22.** The Screen_Spec has a primary "Go to export" action. M2-22 is out of scope. The design decides whether the action is hidden or disabled with a reason (`aria-disabled` and tooltip) until M2-22 lands.
8. **Roles and CSRF.** The ticket and decisions state token scopes only. R12 copies the role rule (reviewer or owner) and the CSRF rule from the `payment-file-link` spec. The design confirms them against the authz matrix.
9. **Idempotency-Key.** The ticket does not require it. M2-20 supports it on its POST routes. The design decides whether the Start_Endpoint uses the Idempotency_Middleware.
10. **Request audit event.** Only `preflight.completed` is required. No event is written when a run is requested, unlike `links.requested`. The design confirms.
11. **Run findings shape.** The run finding codes other than `xsd.unavailable` (for XSD errors) are not named by the decisions. The design names them and their i18n keys under `rules.*` or `preflight.*`.
12. **Screen auto-start.** The Screen_Spec says a run starts automatically when new approvals exist since the last run. The ticket and decisions have no rule for this. No requirement covers it. The design decides whether to add it or to show the last run with "Run pre-flight again".
