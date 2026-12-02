# Requirements Document

## Introduction

Ticket M2-20 is journey step 6 (pillar P4/P5): approved master-list addresses reach the payment file being pre-flighted. Under ADR 0022, a PaymentFileLink matches each payment-file party to a master-list record by IBAN or account number plus a normalised name. Exactly one match links. Several matches or none go to review. Only `approved` or `edited` records are applied. The link is recorded and audited.

Out of scope (ticket): applying addresses to the file and pre-flight (M2-21); writing the corrected file (M2-22); fuzzy name matching beyond the normalisation below.

Properties L1 to L4 are named by the ticket and kept verbatim in `design.md` next to P1 to P4.

Decisions taken before this spec (stated, not reopened):

- Core (pure, `packages/core/src/linking/`) holds `legal-forms.ts`, `normalise-name.ts` and `match.ts`. The legal-form list is closed and versioned (`LEGAL_FORMS_VERSION = "1"`). Its tokens are removed for matching only.
- Ingest stores the account of every party that can be linked, so linking reads it from `location.account`.
- Migration `0011_*` adds `link_runs` and extends `payment_file_links`.
- The job is `linking.link` (pg-boss). The API is workspace-scoped and returns problem+json.

## Glossary

- **Spec_Author**: the person or Kiro session that writes the spec files for this ticket.
- **Core_Package**: `packages/core`, which has no I/O.
- **Normalise_Function**: `normaliseName(s)` in `packages/core/src/linking/normalise-name.ts`.
- **Legal_Forms_List**: the closed list in `packages/core/src/linking/legal-forms.ts` of normalised legal-form tokens (for example gmbh, ag, kg, ltd, limited, plc, llc, llp, inc, corp, pvt, private, kk, sa, sas, sarl, bv, nv, ab, oy, oyj, asa, aps, spa, srl, pte, pty, bhd, ooo, ltda), versioned by `LEGAL_FORMS_VERSION`.
- **Account_Key_Function**: `accountKey({iban, other})` in the linking module of Core_Package.
- **Account_Key**: the string `IBAN:<value>` or `ID:<value>` that Account_Key_Function returns.
- **Match_Function**: `linkParties(parties, masters)` in `packages/core/src/linking/match.ts`.
- **Applicable_Function**: `isApplicable(status)` in the same file.
- **Link_Scope_Function**: `linkScope(packParties)` in the same file.
- **Linkable_Roles**: `debtor`, `creditor`, `ultimate_debtor`, `ultimate_creditor`.
- **Party**: a Record of a payment-file batch (kind `payment_file`) with a party role.
- **Master_Record**: a Record of a master-list batch (kind `master_list`).
- **Payment_Batch**: a batch of kind `payment_file` (pain.001 or MT101).
- **Master_Batch**: a batch of kind `master_list`.
- **Link_Status**: one of `matched`, `ambiguous`, `none`.
- **Link**: a row of `payment_file_links`: a Party, its Link_Status, its Candidate_Ids and its Resolution.
- **Candidate_Ids**: the sorted ids of the Master_Records that match a Party; two or more for `ambiguous`.
- **Resolution**: the person's choice on a Link: `master_record` (a chosen Master_Record) or `keep_original`.
- **Applied_Flag**: true when the Link's Master_Record has a Record status accepted by Applicable_Function.
- **Link_Run**: a row of `link_runs` for one (Payment_Batch, Master_Batch) pair, with status `queued` or `done`.
- **Link_Job**: the pg-boss job `linking.link`.
- **Match_Key**: the SHA-256 of the Account_Key and the normalised name stored in `payment_file_links.match_key`.
- **Ingest_Extractors**: the master CSV/XLSX extraction, the MT101 ingest and the pain.001 ingest that store `location.account`.
- **Linking_Routes**: the zod-openapi routes in `apps/server/src/modules/linking/routes.ts`.
- **Linking_Repository**: the queries in `apps/server/src/modules/linking/repository.ts`, implemented through the workspace-scoped repository layer.
- **Start_Endpoint**: `POST /api/v1/workspaces/{id}/batches/{batchId}/links`.
- **List_Endpoint**: `GET /api/v1/workspaces/{id}/batches/{batchId}/links`.
- **Resolve_Endpoint**: `POST /api/v1/workspaces/{id}/links/{linkId}/resolve`.
- **Actor**: the party that acts, `{kind: session | token, id}`.
- **Authz_Matrix**: the authorization matrix in `apps/server/src/authz/matrix.ts` and its test.
- **Idempotency_Middleware**: the existing middleware in `apps/server/src/middleware/idempotency.ts`.
- **Audit_Writer**: the audit recorder in `apps/server/src/audit/record.ts`.
- **Problem_Response**: an `application/problem+json` response.
- **Purge_Job**: the retention job that deletes expired batches (ADR 0023).
- **Links_Screen**: `apps/web/src/routes/batches/$batchId/links.tsx`, built to `docs/design/screens/link-review.md`.
- **Links_E2E**: the Playwright spec `apps/web/e2e/links.spec.ts`.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a maintainer, I want the capability specified in Kiro and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Spec_Author SHALL write `.kiro/specs/payment-file-link/{requirements.md (EARS), design.md, tasks.md}`.
2. THE Spec_Author SHALL log the Kiro session in `docs/kiro-usage.md`.
3. THE design.md SHALL name each of the properties L1 to L4 as a fast-check test under `packages/core/test/linking/*.property.test.ts` with numRuns of at least 1000.
4. THE design.md SHALL record, for each of L1 to L4, one deliberately wrong implementation that the property fails on, with the counterexample and seed.

### Requirement 2: Name normalisation

**User Story:** As an AP clerk, I want names compared after a fixed normalisation, so that case, spacing, punctuation and legal forms do not hide a true match.

#### Acceptance Criteria

1. WHEN the Normalise_Function receives a non-blank string, THE Normalise_Function SHALL apply NFC, then a full case fold (toUpperCase, then toLowerCase, with final sigma mapped to σ), then NFC again.
2. THE Normalise_Function SHALL remove every character of Unicode category `\p{P}` and SHALL collapse whitespace runs to one space and trim the result.
3. THE Normalise_Function SHALL remove each whole token that is in the Legal_Forms_List.
4. IF removing the legal-form tokens removes every token, THEN THE Normalise_Function SHALL keep the tokens that were present before the removal.
5. IF the Normalise_Function receives null or a blank string, THEN THE Normalise_Function SHALL return null.
6. THE Legal_Forms_List SHALL be a closed list identified by `LEGAL_FORMS_VERSION` with the value `"1"`.
7. THE Core_Package SHALL import no framework, SDK or database module in the linking module.

### Requirement 3: Account key

**User Story:** As a treasury analyst, I want an IBAN or a domestic account number compared in a canonical form, so that formatting differences do not break a match.

#### Acceptance Criteria

1. WHEN the IBAN field or the other-id field holds a value that, with spaces removed and upper-cased, passes the ISO 13616 mod-97 check, THE Account_Key_Function SHALL return `IBAN:<value>` with that normalised value.
2. WHEN no field holds a valid IBAN and the other-id field holds a non-blank value, THE Account_Key_Function SHALL return `ID:<value>` with the other id exactly as given.
3. IF both fields are blank, THEN THE Account_Key_Function SHALL return null.
4. THE Account_Key_Function SHALL treat a valid IBAN found in the other-id field as an IBAN, because a master CSV holds IBANs and domestic numbers in one `account` column.

### Requirement 4: Matching

**User Story:** As an AP clerk, I want a party linked only when exactly one list record has the same account and name, so that no address is guessed.

#### Acceptance Criteria

1. WHEN exactly one Master_Record has the same Account_Key and the same normalised name as a Party, THE Match_Function SHALL return the status `matched` and that Master_Record id for the Party.
2. WHEN two or more Master_Records have the same Account_Key and normalised name as a Party, THE Match_Function SHALL return the status `ambiguous`, a null Master_Record id and the sorted Candidate_Ids.
3. WHEN no Master_Record has the same Account_Key and normalised name as a Party, THE Match_Function SHALL return the status `none`.
4. IF a Party has no Account_Key or no normalised name, THEN THE Match_Function SHALL return the status `none` for that Party.
5. THE Match_Function SHALL return, per Party, `{partyId, status, masterRecordId | null, candidateIds}`.
6. WHEN the Match_Function runs twice on the same inputs, or on the same inputs in any order, THE Match_Function SHALL return the same links per Party.

### Requirement 5: Applicability and scope

**User Story:** As a reviewer, I want only approved list records applied, so that an unreviewed proposal never reaches a payment file.

#### Acceptance Criteria

1. THE Applicable_Function SHALL return true for the record statuses `approved` and `edited` and false for every other status.
2. WHEN a Party is `matched` to a Master_Record that the Applicable_Function rejects, THE Linking_Repository SHALL report the Link with Applied_Flag false.
3. THE Linking_Routes SHALL never report a Link as applied unless the Applicable_Function accepts its Master_Record status.
4. THE Link_Scope_Function SHALL return the Linkable_Roles that appear in the pack's rule parties.
5. WHERE the pack has no rules, THE Link_Scope_Function SHALL return all four Linkable_Roles.

### Requirement 6: Account capture at ingest

**User Story:** As a maintainer, I want every linkable party and master record to carry its account, so that linking needs no re-parse.

#### Acceptance Criteria

1. WHEN the master CSV or XLSX extraction reads a row, THE Ingest_Extractors SHALL copy the mapped `iban` or `account` cell into `location.account {iban, other}` of the `cell` location.
2. WHERE no column map is stored, THE Ingest_Extractors SHALL use the header `iban` or `account` in auto detection.
3. WHEN the MT101 ingest reads a party, THE Ingest_Extractors SHALL store the account, the first line minus the leading `/`, as `location.account` of the `mt` location, and null when absent.
4. THE Ingest_Extractors SHALL keep the pain.001 `location.account {iban, other, bic}` unchanged.

### Requirement 7: Schema

**User Story:** As a maintainer, I want link runs and resolvable links stored in Postgres, so that linking is recorded, idempotent and purged with its batch.

#### Acceptance Criteria

1. THE migration `0011_*` SHALL create `link_runs` with `id`, `payment_batch_id` and `master_batch_id` (both referencing `batches` with cascade delete), `pack_ref`, `status` (CHECK `queued | done`), `chunks` (integer, CHECK at least 0), `done_chunks` (integer array, default empty), `created_by` (uuid, null), `created_at` and `finished_at` (null).
2. THE migration `0011_*` SHALL add the unique constraint `(payment_batch_id, master_batch_id)` on `link_runs`.
3. THE migration `0011_*` SHALL add to `payment_file_links` the columns `run_id` (references `link_runs`, cascade), `party_record_id` (references `records`, cascade), `candidate_ids` (uuid array, not null, default empty), `resolution` (null, CHECK `master_record | keep_original`), `resolved_by` (uuid, null), `resolved_actor_kind` (null, CHECK `session | token`) and `resolved_at` (null).
4. THE migration `0011_*` SHALL add the unique constraint `(run_id, party_record_id)` on `payment_file_links`.
5. THE migration `0011_*` SHALL grant the role `fourx35_app` SELECT, INSERT, UPDATE and DELETE on `link_runs` and no TRUNCATE.
6. WHEN the Purge_Job deletes a Payment_Batch, THE Purge_Job SHALL delete that batch's Link_Runs and their Links.

### Requirement 8: Link job

**User Story:** As a maintainer, I want linking to run as an idempotent background job, so that no request does slow work.

#### Acceptance Criteria

1. WHEN the Start_Endpoint creates a Link_Run, THE Linking_Repository SHALL enqueue one Link_Job per chunk of at most 200 party record ids in the same transaction that inserts the Link_Run.
2. THE Link_Job SHALL take the payload `{workspaceId, runId, partyRecordIds}` and SHALL use the key `(paymentBatchId, packRef, "link", chunk)`.
3. WHEN the Link_Job runs, THE Link_Job SHALL insert a Link per Party with `ON CONFLICT (run_id, party_record_id) DO NOTHING` and SHALL then mark its chunk done.
4. THE Link_Job SHALL store as Match_Key the SHA-256 of the Account_Key and the normalised name, and SHALL store neither value.
5. WHEN every chunk of a Link_Run is done, THE Link_Job SHALL set the Link_Run status to `done` and SHALL write the system audit event `payment_file.linked` carrying the run id, the Master_Batch id and the counts of `matched`, `ambiguous` and `none`.
6. THE Link_Job SHALL emit the `PaymentFileLinked` event in the same transaction that completes the Link_Run.
7. WHEN the Link_Job runs again for a chunk that is already done, THE Link_Job SHALL change no row and SHALL write no second audit event.

### Requirement 9: Start a link run

**User Story:** As an AP clerk, I want to link a payment file to a master list, so that approved addresses can reach the file.

#### Acceptance Criteria

1. WHEN a member posts `{masterBatchId}` to the Start_Endpoint for a parsed Payment_Batch and no Link_Run exists for the pair, THE Linking_Routes SHALL create a Link_Run, enqueue the Link_Job in the same transaction, write the audit event `links.requested` and return 202.
2. WHEN a Link_Run already exists for the pair, THE Linking_Routes SHALL return 200 with the existing Link_Run and SHALL enqueue nothing.
3. IF the Payment_Batch or the Master_Batch belongs to another workspace, THEN THE Linking_Routes SHALL return a 404 Problem_Response.
4. IF the batch is not a Payment_Batch or the master batch is not a Master_Batch, THEN THE Linking_Routes SHALL return a 422 Problem_Response.
5. IF the Payment_Batch is not parsed yet, THEN THE Linking_Routes SHALL return a 409 Problem_Response.
6. WHEN a session posts to the Start_Endpoint, THE Linking_Routes SHALL require a valid CSRF token.
7. WHERE an `Idempotency-Key` header is sent, THE Idempotency_Middleware SHALL replay the first response for the same key.

### Requirement 10: List links

**User Story:** As an AP clerk, I want to see the links of a payment file with their candidates, so that I can decide the open ones.

#### Acceptance Criteria

1. WHEN a member requests the List_Endpoint, THE Linking_Routes SHALL return `{run | null, counts, items}` where counts are `{matched, ambiguous, none, notApplied}`.
2. THE Linking_Routes SHALL return per item `{id, status, partyRole, partyName, maskedAccount, applied, resolution, candidates}`.
3. THE Linking_Routes SHALL return per candidate `{recordId, name, maskedAccount, recordStatus, proposedLines | null}`.
4. THE Linking_Routes SHALL mask every account to its last 4 characters in every response.
5. WHERE the query parameter `status` is `matched`, `ambiguous` or `none`, THE Linking_Routes SHALL return only the items with that Link_Status.
6. THE Linking_Routes SHALL count in `notApplied` the matched Links whose Applied_Flag is false.
7. IF the Payment_Batch belongs to another workspace, THEN THE Linking_Routes SHALL return a 404 Problem_Response.

### Requirement 11: Resolve a link

**User Story:** As a reviewer, I want to pick the right record for an ambiguous party, or keep the original address, so that no match is guessed.

#### Acceptance Criteria

1. WHEN a member posts `{masterRecordId}` to the Resolve_Endpoint for an `ambiguous` or `none` Link that is not resolved, THE Linking_Routes SHALL store the Resolution, the actor, the actor kind and the time, write the audit event `link.resolved` with the subject `link:<id>`, and return 200.
2. WHEN a member posts `{masterRecordId: null}`, THE Linking_Routes SHALL store the Resolution `keep_original`.
3. IF the Link has the status `matched`, THEN THE Linking_Routes SHALL return a 409 Problem_Response.
4. IF the `masterRecordId` is not one of the Candidate_Ids of the Link, THEN THE Linking_Routes SHALL return a 422 Problem_Response.
5. WHEN the same choice is posted for an already resolved Link, THE Linking_Routes SHALL return 200 and SHALL write no new audit event.
6. IF a different choice is posted for an already resolved Link, THEN THE Linking_Routes SHALL return a 409 Problem_Response and SHALL leave the stored Resolution unchanged.
7. WHEN a session posts to the Resolve_Endpoint, THE Linking_Routes SHALL require a valid CSRF token.
8. WHERE an `Idempotency-Key` header is sent, THE Idempotency_Middleware SHALL replay the first response for the same key and THE Audit_Writer SHALL append no second event.
9. IF the Link belongs to another workspace, THEN THE Linking_Routes SHALL return a 404 Problem_Response.

### Requirement 12: Authorization and workspace scope

**User Story:** As a workspace owner, I want linking limited to reviewers and owners and to scoped tokens, so that only authorised people and tools change links.

#### Acceptance Criteria

1. THE Linking_Routes SHALL allow the Start_Endpoint, the List_Endpoint and the Resolve_Endpoint to a session with the role reviewer or owner.
2. THE Linking_Routes SHALL allow the List_Endpoint to an API token with the scope `records:read` and the Start_Endpoint to an API token with the scope `records:edit`.
3. THE Linking_Routes SHALL refuse the Resolve_Endpoint to every API token.
4. THE Linking_Repository SHALL read and write only through the workspace-scoped repository layer.
5. THE Authz_Matrix test SHALL cover the Start_Endpoint, the List_Endpoint and the Resolve_Endpoint.

### Requirement 13: Links screen

**User Story:** As an AP clerk, I want a screen that shows the link counts and the open parties, so that I can decide them by keyboard.

#### Acceptance Criteria

1. THE Links_Screen SHALL follow `docs/design/screens/link-review.md` and use only i18n keys from its Copy table in `apps/web/src/i18n/en.json`.
2. THE Links_Screen SHALL show the counts by status and the party list with masked accounts.
3. WHEN a party is ambiguous, THE Links_Screen SHALL show each candidate with its masked account, name, proposed address and decision state.
4. WHEN the user presses `j` or `k`, THE Links_Screen SHALL move the selected party.
5. WHEN the user presses `1` to `9`, THE Links_Screen SHALL resolve the selected party to that candidate.
6. WHEN the user presses `n`, THE Links_Screen SHALL resolve the selected party with `keep_original`.
7. THE Links_Screen SHALL render designed loading, empty, error, partial and success states.
8. THE Links_E2E SHALL run axe against WCAG 2.2 AA with zero violations and SHALL complete a keyboard-only path.

### Requirement 14: Properties

**User Story:** As a maintainer, I want the linking invariants proved by property tests, so that a regression is caught.

#### Acceptance Criteria

1. FOR ALL parties and master lists, THE Match_Function SHALL return `matched` for a Party if and only if exactly one Master_Record has the same Account_Key and normalised name (L1, checked against a brute-force oracle).
2. FOR ALL record statuses outside `approved` and `edited`, THE Applicable_Function SHALL return false and THE Linking_Routes SHALL report the Link as not applied (L2).
3. FOR ALL names, THE Normalise_Function SHALL be idempotent and SHALL return the same value for inputs that differ only in case, NFC or NFD form, or whitespace runs (L3).
4. FOR ALL inputs, linking the same inputs twice, or in any input order, SHALL give the same links (L4).

### Requirement 15: Integration tests

**User Story:** As a maintainer, I want the demo counts and the approval rule checked end to end, so that the screen's numbers are true.

#### Acceptance Criteria

1. WHEN the integration test links the synthetic demo pain.001 to the synthetic master list, THE Linking_Routes SHALL report 482 matched, 6 ambiguous and 6 none for the creditors and `none` for the debtor.
2. WHEN a Party is matched to a Master_Record with the status `needs_review`, THE Linking_Routes SHALL report it as `matched` with Applied_Flag false.

## Ticket Acceptance Criteria (M2-20, verbatim)

1. Properties L1–L4 pass at ≥ 1,000 runs.
2. On the synthetic demo pain.001 and master list (M2-24's fixtures, or equivalent synthetic
   fixtures committed in this ticket if M2-24 has not landed), the integration test reports exact
   counts of `matched | ambiguous | none` that equal the fixture's expected counts.
3. A party whose master record is `needs_review` is linked as `matched` but flagged "not applied
   until approved", and is not applied (L2 integration check).
4. Resolving an ambiguous link records a Decision-like audit event with actor and time; resolving
   twice with the same `Idempotency-Key` appends nothing.
5. Cross-workspace `masterBatchId` returns 404; the authZ matrix test covers all endpoints.
6. The links screen works by keyboard alone, renders loading/empty/error states and has zero axe
   WCAG 2.2 AA violations (Playwright).
7. `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states.
