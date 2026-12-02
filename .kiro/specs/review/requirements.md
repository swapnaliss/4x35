# Requirements Document

## Introduction

Ticket M2-17 is the server side of review (pillar P4, journey step 5): a human approves, edits, marks unknown or reopens every Record, and each decision is append-only and transactional (ADR 0004). A stale write returns 409 through `records.version` (architecture §7). The optional four-eyes rule stops the batch's uploader approving (ADR 0013). A value written through an API token carries `external` provenance and needs a session reviewer's approval (ADR 0008, architecture §2). The review grid (M2-18), record detail (M2-19), linking (M2-20), the MCP server and the Crew app build on these endpoints.

Out of scope (ticket): the review grid and record detail UI (M2-18, M2-19); API token issuing and scopes (M3-01); linking decisions for payment files (M2-20).

Properties V1 to V4 are named by the ticket and kept verbatim in `design.md` next to P1 to P4.

Decisions taken before this spec (stated, not reopened):

- The pure function `decide(input): DecideResult` and `batchStatusAfter(batchStatus, allSettled)` live in `packages/core/src/review/decide.ts`.
- `proposalVersion` is `records.version`.
- No schema migration: the `decisions` table exists and stays append-only for the `fourx35_app` role.
- A token `edit` from `auto_approvable` has no drawn edge to `needs_review` in architecture §2. It is refused as `illegal_transition`, and the gap is logged to BL-01 for an owner call.

## Glossary

- **Spec_Author**: the person or Kiro session that writes the spec files for this ticket.
- **Decide_Function**: the pure function `decide` in `packages/core/src/review/decide.ts`.
- **Batch_Status_Function**: the pure function `batchStatusAfter(batchStatus, allSettled)` in the same file.
- **Decide_Input**: the input of the Decide_Function: record `{id, status, version, originalLines}`, batch `{status, createdBy, form, messageVersion | null}`, current Proposal `{pack, fields, findings}`, Actor, Four_Eyes flag, Placement_Pack, Pack_Charset and request `{action, proposalVersion, fields?}`.
- **Decide_Result**: either an ok result (the new Record status, the Decision to append, and for an edit the new Proposal built through `buildProposal`) or a Refusal.
- **Refusal**: a Decide_Result with a reason: `version_conflict` (409, carries the current version), `illegal_transition` (409), `batch_not_in_review` (409), `four_eyes` (403), `token_cannot_approve` (403) or `invalid_fields` (422).
- **Action**: one of `approve`, `edit`, `unknown`, `reopen`.
- **Actor**: the party that decides, `{kind: session | token, id}`.
- **Session_Actor**: an Actor of kind `session`, a signed-in workspace member.
- **Token_Actor**: an Actor of kind `token`, an API token holding the scope `records:edit`.
- **Record**: a stored source record; its states are drawn in `docs/architecture.md` §2.
- **Settled_Status**: one of `approved`, `edited`, `unknown`, `already_valid`.
- **Decided_Status**: one of `approved`, `edited`, `unknown`.
- **Proposal**: the value built by `buildProposal` (ADR 0008): fields with provenance, findings and rejected candidates.
- **Field_List**: the full list of `{element, index, value}` an edit sends, after the edit.
- **Four_Eyes**: the workspace setting `workspaces.settings.fourEyes`.
- **Uploader**: the user in `batches.created_by` of the Record's batch.
- **Placement_Pack**: the PlacementPack of the rule pack, which says whether `adrLineOverflow` is allowed per message version.
- **Pack_Charset**: the CharsetId of the rule pack, or null.
- **Element_Map**: the per-message-version element map (ADR 0009) in `packages/core/src/rules/element-map.ts`.
- **Decision**: an append-only row in `decisions`: `{action, fields | null}` with actor and time.
- **Review_Service**: the service in `apps/server/src/modules/review/service.ts`.
- **Review_Routes**: the zod-openapi routes in `apps/server/src/modules/review/routes.ts`.
- **Review_Repository**: the queries in `apps/server/src/modules/review/repository.ts`, implemented as methods in `packages/db/src/repo/workspace.ts` (workspace-scoped).
- **Authz_Matrix**: the authorization matrix in `apps/server/src/authz/matrix.ts` and its test.
- **Idempotency_Middleware**: the existing middleware in `apps/server/src/middleware/idempotency.ts`.
- **Audit_Writer**: the audit recorder in `apps/server/src/audit/record.ts`.
- **Problem_Response**: an `application/problem+json` response.
- **Bulk_Approve_Endpoint**: `POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve`.
- **Core_Package**: `packages/core`, which has no I/O.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a maintainer, I want the capability specified in Kiro and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Spec_Author SHALL write `.kiro/specs/review/{requirements.md (EARS), design.md, tasks.md}`.
2. THE Spec_Author SHALL log the Kiro session in `docs/kiro-usage.md`.
3. THE design.md SHALL name each of the properties V1 to V4 as a fast-check test in `packages/core/test/decide.property.test.ts` with numRuns of at least 1000.
4. THE design.md SHALL record, for each of V1 to V4, one deliberately wrong implementation that the property fails on, with the counterexample and seed.

### Requirement 2: Decision validation (pure core)

**User Story:** As a reviewer, I want every action checked against the record state, version, actor and batch, so that no illegal change is stored.

#### Acceptance Criteria

1. THE Decide_Function SHALL accept a Decide_Input and return a Decide_Result without I/O, and THE Core_Package SHALL import no framework, SDK or database module in `decide.ts`.
2. IF the request `proposalVersion` differs from the record `version`, THEN THE Decide_Function SHALL return the Refusal `version_conflict` carrying the current version.
3. IF the batch status is neither `ready_for_review` nor `reviewed`, THEN THE Decide_Function SHALL return the Refusal `batch_not_in_review`.
4. WHEN the Action is `approve`, `edit` or `unknown` and the record status is `auto_approvable` or `needs_review`, THE Decide_Function SHALL return ok with the new status `approved`, `edited` or `unknown` respectively, except as stated in R5.
5. WHEN the Action is `reopen` and the record status is `approved`, `edited` or `unknown`, THE Decide_Function SHALL return ok with the new status `needs_review`.
6. IF the Action is not drawn for the record status in architecture §2, THEN THE Decide_Function SHALL return the Refusal `illegal_transition`.
7. WHEN the Decide_Function returns ok, THE Decide_Result SHALL contain the Decision to append as `{action, fields | null}`.
8. THE Batch_Status_Function SHALL return `reviewed` for the batch status `ready_for_review` when every record is settled, and `ready_for_review` for the batch status `reviewed` when one record is not settled.

### Requirement 3: V1 state machine never left

**User Story:** As a compliance reviewer, I want Record states reached only through drawn transitions, so that the audit trail is trustworthy.

#### Acceptance Criteria

1. FOR ALL generated decision sequences, THE Decide_Function SHALL give a record status that is reached only through the transitions drawn in architecture §2 and is in RECORD_STATES (V1).

### Requirement 4: V2 stale version changes nothing

**User Story:** As a reviewer, I want a stale decision rejected, so that two people never overwrite each other.

#### Acceptance Criteria

1. FOR ALL generated Decide_Inputs whose `proposalVersion` is not the record `version`, THE Decide_Function SHALL return `version_conflict` with no new status, no Decision and no Proposal (V2).

### Requirement 5: Token actors

**User Story:** As a treasury analyst, I want token edits stored as external values that a UI reviewer must approve, so that automation never approves its own work.

#### Acceptance Criteria

1. IF a Token_Actor requests the Action `approve`, THEN THE Decide_Function SHALL return the Refusal `token_cannot_approve`.
2. WHEN a Token_Actor requests the Action `edit`, THE Decide_Function SHALL store each changed or new value through `tokenFieldWrite` with provenance `external` naming the token.
3. WHEN a Token_Actor requests the Action `edit` from the record status `needs_review`, THE Decide_Function SHALL return the record status `needs_review` (`recordStatusAfterWrite`).
4. WHEN a Token_Actor requests the Action `edit` from a Decided_Status, THE Decide_Function SHALL return the record status `needs_review`.
5. IF a Token_Actor requests the Action `edit` from the record status `auto_approvable`, THEN THE Decide_Function SHALL return the Refusal `illegal_transition`.
6. WHEN a Token_Actor requests the Action `unknown` or `reopen`, THE Decide_Function SHALL apply the transitions of R2.4 and R2.5.
7. WHEN a Session_Actor requests the Action `edit`, THE Decide_Function SHALL return the record status `edited`.

### Requirement 6: Four-eyes

**User Story:** As a finance lead, I want the uploader of a batch unable to approve it, so that a second person checks every approval.

#### Acceptance Criteria

1. WHILE Four_Eyes is on, IF the Actor is the Uploader and the Action is `approve`, THEN THE Decide_Function SHALL return the Refusal `four_eyes`.
2. WHILE Four_Eyes is on, THE Bulk_Approve_Endpoint SHALL report every item of the Uploader as `forbidden`.
3. FOR ALL generated Decide_Inputs with Four_Eyes on, THE Decide_Function SHALL never return ok for an `approve` by the Uploader (V3).
4. WHILE Four_Eyes is off, THE Decide_Function SHALL allow the Uploader to approve.

### Requirement 7: Edit field handling

**User Story:** As an AP clerk, I want to correct a field and keep the full value with a finding when it does not fit, so that nothing is truncated or silently changed.

#### Acceptance Criteria

1. WHEN the Action is `edit`, THE Decide_Function SHALL read the request `fields` as the full Field_List after the edit.
2. IF the Field_List repeats an (element, index) pair, or an index is not below the `maxOccurs` of the element, THEN THE Decide_Function SHALL return the Refusal `invalid_fields`.
3. WHEN a value is unchanged from the current Proposal, THE Decide_Function SHALL keep its stored provenance.
4. WHEN a value is changed or new, THE Decide_Function SHALL give it provenance `human` naming the Actor (Session_Actor) or `external` naming the token (Token_Actor), and no other kind (V4).
5. THE Decide_Function SHALL keep every value whole, never trimmed or truncated (V4).
6. IF a value exceeds the element length limit, THEN THE Decide_Function SHALL keep the whole value and the new Proposal SHALL carry a `length.exceeded` finding on that field (V4).
7. IF a value has a character outside the Pack_Charset, THEN THE Decide_Function SHALL keep the whole value and the new Proposal SHALL carry a `charset.outside` finding on that field (V4).
8. WHEN the batch has a pain.001 message version and an edited value is in an element that version lacks, THE Decide_Function SHALL place the value in the next `AdrLine` WHERE the form is hybrid, the Placement_Pack allows `adrLineOverflow` for that version and `place()` fits it.
9. IF the value cannot be placed under R7.8, THEN THE Decide_Function SHALL keep the value and the new Proposal SHALL carry an `element.unavailable_in_version` finding on that field.
10. WHEN the Decide_Function builds a new Proposal, THE Decide_Function SHALL drop prior findings aimed at edited or removed fields and carry over the other findings.
11. THE Decide_Function SHALL build the new Proposal through `buildProposal`, so that a value without valid provenance is rejected.

### Requirement 8: Atomic decision recording

**User Story:** As a compliance reviewer, I want each decision to be one atomic, audited write, so that the history is complete.

#### Acceptance Criteria

1. WHEN the Review_Service applies an ok Decide_Result, THE Review_Service SHALL in one transaction append the Decision row, set the record status, raise `records.version` by 1 by compare-and-set, and write the audit event `decision.recorded` through the Audit_Writer.
2. WHEN the Review_Service applies an ok Decide_Result for an edit, THE Review_Service SHALL in the same transaction store the new Proposal.
3. WHEN every record of the batch is a Settled_Status after a decision and the batch is `ready_for_review`, THE Review_Service SHALL in the same transaction move the batch to `reviewed` and name the move (`batchFrom`, `batchTo`) in that decision's audit event.
4. WHEN a record of a `reviewed` batch is not a Settled_Status after a decision, THE Review_Service SHALL in the same transaction move the batch to `ready_for_review` and name the move (`batchFrom`, `batchTo`) in that decision's audit event.
5. IF the compare-and-set on `records.version` matches no row, THEN THE Review_Service SHALL return 409 and change nothing.
6. THE Review_Repository SHALL append Decisions only, with no update or delete of a `decisions` row.
7. THE Review_Service SHALL run no slow or background work inside the request.

### Requirement 9: List records endpoint

**User Story:** As an AP clerk, I want a risk-sorted page of a batch's records, so that I review the riskiest first.

#### Acceptance Criteria

1. WHEN a caller requests `GET /api/v1/workspaces/{id}/batches/{batchId}/records` with the optional `status`, `country`, `ruleId`, `sort=risk`, `cursor` and `limit` parameters, THE Review_Routes SHALL return a cursor page of records with their latest Proposal summary.
2. THE Review_Repository SHALL order the page by latest Proposal risk descending with nulls last, then by record id.
3. THE Review_Routes SHALL accept a token with the scope `records:read` on this route.

### Requirement 10: Record detail endpoint

**User Story:** As a reviewer, I want one record with its original lines, proposal and history, so that I can decide with full context.

#### Acceptance Criteria

1. WHEN a caller requests `GET /api/v1/workspaces/{id}/records/{recordId}`, THE Review_Routes SHALL return the record, its original lines, the latest Proposal (fields with provenance, findings, confidence) and the Decision history.
2. THE Review_Routes SHALL accept a token with the scope `records:read` on this route.

### Requirement 11: Decision endpoint

**User Story:** As a reviewer, I want to approve, edit, mark unknown or reopen one record, so that I control every change.

#### Acceptance Criteria

1. WHEN a caller posts `{action, proposalVersion, fields?}` to `POST /api/v1/workspaces/{id}/records/{recordId}/decisions` and the Decide_Function returns ok, THE Review_Routes SHALL return 200 with `{record, batch, decision, proposal}`.
2. IF the Decide_Function returns `version_conflict`, `illegal_transition` or `batch_not_in_review`, THEN THE Review_Routes SHALL return a Problem_Response with status 409 carrying `currentVersion` and `currentStatus`.
3. IF the Decide_Function returns `four_eyes` or `token_cannot_approve`, THEN THE Review_Routes SHALL return a Problem_Response with status 403.
4. IF the Decide_Function returns `invalid_fields`, THEN THE Review_Routes SHALL return a Problem_Response with status 422.
5. THE Review_Routes SHALL accept a token with the scope `records:edit` on this route.
6. IF the record id is not in the workspace of the path, THEN THE Review_Routes SHALL return a Problem_Response with status 404.

### Requirement 12: Bulk approve endpoint

**User Story:** As an AP clerk, I want to bulk-approve high-confidence records, so that I spend review time on the rest.

#### Acceptance Criteria

1. WHEN a caller posts `{items: [{id, proposalVersion}]}` with at most 1,000 items to the Bulk_Approve_Endpoint, THE Review_Service SHALL return one result per item: `ok`, `conflict`, `forbidden` or `not_auto_approvable`.
2. IF the request has more than 1,000 items, THEN THE Review_Routes SHALL return a Problem_Response with status 422.
3. THE Review_Service SHALL apply the whole request in one transaction.
4. THE Review_Service SHALL approve only a record whose status is `auto_approvable` and report every other record as `not_auto_approvable`, unchanged.
5. IF an item id is outside the batch or the workspace, THEN THE Review_Service SHALL report it as `forbidden`.
6. IF an item `proposalVersion` differs from the record `version`, THEN THE Review_Service SHALL report it as `conflict` and leave it unchanged.
7. WHEN the request is applied, THE Review_Service SHALL write one `decision.bulk_approved` audit event.
8. THE Bulk_Approve_Endpoint SHALL refuse a token (the Authz_Matrix token cell is null).
9. WHEN the bulk approval leaves every record of the batch settled, THE Review_Service SHALL move the batch as in R8.3.

### Requirement 13: Authorization, CSRF, idempotency and contract

**User Story:** As a security reviewer, I want every route authorized server-side and replay-safe, so that review is safe to expose.

#### Acceptance Criteria

1. THE Authz_Matrix SHALL hold a row for each of the four endpoints with access `reviewer` and workspace `true`.
2. THE Authz_Matrix SHALL hold the token cell `records:read` for the two GET routes, `records:edit` for the decision route and null for the Bulk_Approve_Endpoint.
3. IF a token without the required scope calls a review route, THEN THE Review_Routes SHALL return a Problem_Response with status 403.
4. THE Review_Routes SHALL require a CSRF token on session mutations.
5. WHERE the request has an `Idempotency-Key` header, THE Idempotency_Middleware SHALL return the stored response for a repeated POST and append nothing.
6. THE Review_Routes SHALL be zod-openapi routes that return errors as Problem_Responses, and the OpenAPI document SHALL be regenerated.
7. THE Review_Repository SHALL reach workspace data only through the workspace-scoped repository layer, including each id in a bulk array.
8. IF a cross-workspace id is used on any of the four endpoints, THEN THE Review_Routes SHALL return a Problem_Response with status 404.

### Requirement 14: Test coverage

**User Story:** As a maintainer, I want the behavior proved over HTTP, so that the contract holds.

#### Acceptance Criteria

1. THE `apps/server/test/integration/review-api.test.ts` SHALL cover acceptance criteria 2 to 8 of the ticket and P-TOK-3 over HTTP.
2. THE `review-api.test.ts` SHALL show that a token holding only `batches:read_summary` gets 403 on all four routes.
3. THE `review-api.test.ts` SHALL show that a `records:edit` token's edit succeeds with `external` provenance and the record in `needs_review`.
4. THE Authz_Matrix test SHALL cover all four endpoints.

## Acceptance criteria (verbatim)

Copied from `.github/plan/M2-17-review-api.md`:

1. Properties V1–V4 pass at ≥ 1,000 runs each.
2. Two concurrent approves of the same record at the same `proposalVersion` (integration test,
   two connections): exactly one 200 and one 409; one Decision row; `version` incremented once.
3. Bulk approve of 500 synthetic records with 3 stale versions, 2 foreign-workspace IDs and 5
   non-auto-approvable IDs returns per-item results with exactly those counts, and the database shows
   only the `ok` items approved.
4. With four-eyes on, the uploader's approve returns 403 problem+json and a second member's approve
   succeeds; with four-eyes off, the uploader can approve.
5. Reopen moves an approved record back to `needs_review`, keeps both Decisions, and moves a
   `reviewed` batch back to `ready_for_review`.
6. Repeating a POST with the same `Idempotency-Key` returns the stored response and appends nothing.
7. An `edit` with a 71-character StrtNm returns 200 with a finding `length.exceeded` on that field and
   the full value kept (never truncated); an edit putting a value into `BldgNm` on a pain.001.001.03
   batch is routed per the element map (AdrLine in hybrid if the pack allows, otherwise a finding).
8. Review action p95 ≤ 300 ms over 200 sequential decisions on a 500-record batch on the local stack
   (measured and printed by the integration test).
9. The authZ matrix test covers all four endpoints and passes.


## M2-18: review grid (UI)

Reviewed and revised by Kiro (spec mode), 2026-12-02.

First drafted by Claude Code from the ticket (the headless Kiro turn for M2-18 was refused by the permission check, logged in `docs/kiro-usage.md`). The screen spec is `docs/design/screens/review-queue.md`. The ticket is `.github/plan/M2-18-review-grid.md`.

Out of scope (ticket): record detail, edit form and provenance view (M2-19, including the `auto_approvable` to `needs_review` edge for token edits); linking review (M2-20); API changes beyond M2-17.

Decisions taken before this revision (stated, not reopened):

- The Windowing_Hook is dependency-free. This deviates from the ticket's `@tanstack/react-virtual` line and is recorded in BL-01 for the manager.
- Rendered rows read `GET /records/{id}`, because the list API carries no fields or findings.
- A 429 is retried after its `Retry-After`.
- Four-eyes is learned from the 403 answer, not known in advance.

Glossary additions:

- **Review_Grid**: the windowed `role="grid"` at `/w/:workspaceId/batches/:batchId/review` (`apps/web/src/routes/batches/$batchId/review.tsx`).
- **Grid_Row**: one record's `role="row"`; a card below 768px.
- **Expanded_Row**: the extra `gridcell` (`aria-colspan` 9) inside a Grid_Row with the original lines, proposed fields, findings and reasons.
- **Selection**: the records chosen for bulk approve, `{id, version, status, name}` as seen when chosen.
- **Bulk_Dialog**: the bulk approve confirmation and results dialog.
- **Help_Dialog**: the keyboard shortcuts dialog.
- **Windowing_Hook**: `apps/web/src/components/review/useWindowedRows.ts`.
- **Live_Region**: the one polite `role="status"` region of the screen.
- **Review_Api_Client**: the web client functions `records`, `record`, `decide` and `bulkApprove` in `apps/web/src/lib/api.ts`.
- **Text_Field**: an `input` other than checkbox, radio or button, a `textarea`, a `select`, or a `contenteditable` element.
- **Needs_Individual_Value**: a field value with provenance `dataset`, `inferred` or `external`.
- **Chunk**: one `bulk-approve` request of at most 1,000 items.
- **Row_Read**: one `GET /records/{recordId}` for a rendered row.
- **Review_E2E**: `apps/web/e2e/review-grid.spec.ts`.

### Requirement 15: Grid, data and filters

**User Story:** As an AP clerk, I want a risk-sorted, filterable grid that stays fast on large batches, so that I clear the queue quickly.

#### Acceptance Criteria

1. WHEN the Review_Grid opens, THE Review_Grid SHALL read `GET …/batches/{batchId}/records` in pages of 200 through TanStack Query (`useInfiniteQuery`) in the API's risk order.
2. WHEN the rendered window comes within one page-height of the loaded end and a next cursor exists, THE Review_Grid SHALL fetch the next page.
3. THE Review_Grid SHALL render through the Windowing_Hook only the visible rows plus overscan, and keep the focused row mounted.
4. WHEN the URL carries `status`, `country`, `ruleId` or `sort`, THE Review_Grid SHALL send record statuses, two-letter countries and rule ids to the API, and SHALL apply `status=reviewed`, `status=pending` and `country=none` in the browser after reading every page.
5. IF a URL filter value cannot be applied, THEN THE Review_Grid SHALL show it as a filter chip marked not applied with an explanatory note.
6. WHEN the page is reloaded, THE Review_Grid SHALL show the same filtered rows, with the URL as the only filter state.
7. THE Review_Grid SHALL show on each row the original lines, the proposed elements in compact form, a provenance badge per field, the status and the top finding.
8. WHEN a row is expanded, THE Review_Grid SHALL show per-field reasons inline and a link to record detail (M2-19).

### Requirement 16: Keyboard

**User Story:** As an AP clerk, I want to clear the queue by keyboard without triggering shortcuts by accident, so that I work fast and safely.

#### Acceptance Criteria

1. WHILE focus is in the Review_Grid and no Text_Field or dialog has focus, THE Review_Grid SHALL act on `j`/`k` and Arrow Down/Up (move), `Enter` (expand), `a` (approve), `u` (mark unknown), `e` (open record detail), `x` (select), `Shift+A` (select every auto-approvable record in the current filter), `Shift+Enter` (bulk approve), Home, End, Page Up, Page Down and Esc.
2. IF the key event target is a Text_Field, THEN THE Review_Grid SHALL ignore every single-key shortcut and change nothing (WCAG 2.1.4).
3. IF the key event target is inside a dialog, THEN THE Review_Grid SHALL ignore every single-key shortcut.
4. WHEN `?` is pressed or the "Keyboard shortcuts" button is activated, THE Help_Dialog SHALL open and list the keyboard map.
5. WHEN `a` is pressed on a record holding a Needs_Individual_Value, THE Review_Grid SHALL mark those fields and require a second `a` on the same row before sending the approval.
6. IF focus leaves the row or Esc is pressed, THEN THE Review_Grid SHALL cancel a pending second-`a` confirmation.
7. WHEN `Shift+Enter` is pressed with an empty Selection, THE Review_Grid SHALL announce that nothing is selected in the Live_Region and open no dialog.
8. WHERE the M2-19 route is registered, WHEN `e` is pressed, THE Review_Grid SHALL open record detail for the focused row.

### Requirement 17: Single decisions

**User Story:** As a reviewer, I want one-key approve and unknown with safe conflict handling, so that I never lose or overwrite a decision.

#### Acceptance Criteria

1. WHEN `a` or the Approve button approves a record, THE Review_Grid SHALL show the row as approved at once, advance focus to the next record that still needs review, and send `POST …/decisions` with `proposalVersion` equal to the row's `version`.
2. WHEN the decision answer is 200, THE Review_Grid SHALL replace the row's status and version with the answer's `record`.
3. IF an approve answers 409, 403 or any other error, THEN THE Review_Grid SHALL roll the row back to its previous status and version and return focus to that row.
4. WHEN a decision answers 409 `version_conflict` or `illegal_transition`, THE Review_Grid SHALL show `currentVersion` and `currentStatus` on the row and offer "Load the latest version".
5. WHEN "Load the latest version" is activated, THE Review_Grid SHALL reread the record and the list item, replace the row in place and clear the conflict message.
6. WHEN `u` marks a record unknown, THE Review_Grid SHALL send `unknown`, update the row only after the 200 answer, and not update the row optimistically.
7. WHEN a decision answers 409 `batch_not_in_review`, THE Review_Grid SHALL show an error message and refetch the batch health counts.
8. WHEN a decision answers 403 `four_eyes`, THE Review_Grid SHALL disable Approve and Bulk approve for this batch in this session with the reason as a tooltip, and keep Mark unknown and Open full record available.
9. IF a decision fails for any other reason, THEN THE Review_Grid SHALL show the problem detail and a retry that repeats the request with the same `Idempotency-Key`.
10. IF the row's status is `approved`, `edited`, `unknown`, `already_valid`, `pending` or `proposed`, THEN THE Review_Grid SHALL send no decision for `a` or `u` and announce the reason in the Live_Region.
11. THE Review_Grid SHALL apply no optimistic update to any action other than single approve.

### Requirement 18: Bulk approve

**User Story:** As an AP clerk, I want to bulk-approve the auto-approvable records in a confirmed, chunked and auditable way, so that I review only the rest.

#### Acceptance Criteria

1. WHEN `Shift+A` or the "Select auto-approvable" button is activated, THE Review_Grid SHALL read the remaining pages and add every loaded `auto_approvable` record of the current filter to the Selection.
2. WHEN `Shift+Enter` or the Bulk approve button is activated with a non-empty Selection, THE Bulk_Dialog SHALL open stating the count of selected `auto_approvable` records and the line "Checked against <pack>@<version>".
3. THE Bulk_Dialog SHALL list the selected records that are not `auto_approvable` as excluded and send none of them.
4. WHEN the selection holds no `auto_approvable` record, THE Bulk_Dialog SHALL state that nothing is eligible and offer only Close.
5. WHEN the user confirms, THE Bulk_Dialog SHALL send the eligible items in Chunks of at most 1,000, one request at a time, each Chunk with its own `Idempotency-Key`.
6. WHEN a Chunk answer arrives, THE Bulk_Dialog SHALL show the API's per-item results (`ok`, `conflict`, `forbidden`, `not_auto_approvable`) and counts equal to the API's.
7. WHEN any result is `conflict`, THE Bulk_Dialog SHALL list each conflicting record by name with a refresh action that rereads those records.
8. IF a Chunk request fails as a whole, THEN THE Bulk_Dialog SHALL stop sending, keep the results so far, show the problem detail and offer a retry of the unsent and failed Chunks with the same `Idempotency-Key` for the failed Chunk.
9. WHILE a Chunk request is in flight, THE Bulk_Dialog SHALL disable Esc and Cancel and show progress.
10. WHEN the bulk results arrive, THE Review_Grid SHALL update each `ok` row to approved, drop decided rows from the Selection and announce the counts in the Live_Region.

### Requirement 19: States and copy

**User Story:** As an AP clerk, I want every screen state designed, so that I always know what to do next.

#### Acceptance Criteria

1. WHILE the first page or the health counts are loading, THE Review_Grid SHALL render the toolbar and Skeleton rows with a visible caption.
2. WHEN the batch has nothing to review, THE Review_Grid SHALL render an empty state with a link to the health report.
3. WHEN the batch status is `uploaded`, `parsing`, `parsed` or `structuring`, THE Review_Grid SHALL render a still-structuring state with a link to the health report and no row actions.
4. WHEN the active filters match no record after the last page, THE Review_Grid SHALL render a no-match state with a clear-filters action.
5. IF the list or health request fails, THEN THE Review_Grid SHALL render an error state with the problem title, detail, trace id and a retry action that refetches.
6. WHEN the batch status is `reviewed` or no record remains `auto_approvable`, `needs_review` or pending, THE Review_Grid SHALL render an all-decided state with an onward link to export, and with a link to pre-flight once that route is registered.
7. THE Review_Grid SHALL take every user-visible string from `apps/web/src/i18n/en.json` (synced from the screen spec Copy table).
8. THE Review_Grid SHALL render reason codes through `classify.reason.<snake>` mapped to `reviewQueue.reason.<lowerCamel>`, with the raw code as fallback.
9. THE Review_Grid SHALL show confidence only as a band word and SHALL state no bank outcome.

### Requirement 20: Proof

**User Story:** As a maintainer, I want the ticket's acceptance criteria proved on synthetic data, so that the screen is trustworthy.

#### Acceptance Criteria

1. THE Review_E2E SHALL prove AC 1 to 8 on freshly seeded synthetic batches and print the elapsed time of the keyboard-only run on 500 records.
2. THE Review_E2E SHALL run axe at 375, 768 and 1440 in light and dark on every state.
3. WHEN the `ui-reviewer` agent reviews screenshots at 375, 768 and 1440 in light and dark for all states, THE `ui-reviewer` SHALL return PASS (AC 10).
4. THE `no-literal-strings` test SHALL pass for the route and component files (AC 9).

### Requirement 21: Row reads and rate limiting

**User Story:** As an AP clerk, I want per-row details to load without flooding the API, so that a fast keyboard run does not fail.

#### Acceptance Criteria

1. WHEN a row is in the rendered window, THE Review_Grid SHALL issue a Row_Read for it, with at most six Row_Reads in flight and the focused row first.
2. THE Review_Grid SHALL cache each Row_Read by `(recordId, version)`.
3. WHILE a row's Row_Read is in flight, THE Review_Grid SHALL show one Skeleton line in the proposal cell and the first rule id from the list item as its top finding.
4. IF a Row_Read fails, THEN THE Review_Grid SHALL show an inline error with retry and keep the row's original lines and actions.
5. IF a request answers 429, THEN THE Review_Api_Client SHALL wait the `Retry-After` seconds (at least 1, at most 60) and repeat the request, at most 5 tries, keeping the decision's `Idempotency-Key`.

### Requirement 22: Accessibility

**User Story:** As a keyboard and screen reader user, I want a grid that announces and shows focus, so that I can work without a mouse.

#### Acceptance Criteria

1. THE Review_Grid SHALL show a visible focus indicator on the active row.
2. THE Review_Grid SHALL keep one row in the tab order (roving `tabindex`).
3. WHEN a decision, selection or bulk result changes state, THE Live_Region SHALL announce it politely.
4. WHEN a dialog opens, THE Bulk_Dialog and THE Help_Dialog SHALL trap focus and return it to the trigger on close.
5. THE Review_Grid SHALL report zero axe violations of WCAG 2.2 AA in every state (AC 8).

### Traceability (M2-18 acceptance criteria, verbatim)

| AC | Text | Requirements |
|---|---|---|
| 1 | On a seeded 500-record synthetic batch, Playwright clears the queue by keyboard only (`Shift+A`, `Shift+Enter`, then `j`/`a`/`u` through the rest) and every record ends in a decided state; the test prints the elapsed time. | 16.1, 17.1, 17.6, 18.1, 18.5, 18.10, 20.1, 21.5 |
| 2 | Scrolling the 500-record grid renders at most a window of rows in the DOM (asserted) and INP for `a` on a row is ≤ 200 ms in a Playwright performance trace on the local build. | 15.3, 17.1, 20.1 |
| 3 | A forced 409 (a second session approves first) shows the conflict message and a working reload; the optimistic row state is rolled back. | 17.3, 17.4, 17.5 |
| 4 | Bulk approve with 3 stale items shows 3 conflicts and approves the rest; counts match the API. | 18.5, 18.6, 18.7, 18.10 |
| 5 | Filters from the URL (`?country=JP&status=needs_review`) restore the same view after reload. | 15.4, 15.5, 15.6 |
| 6 | Loading, empty, error and all-decided states render (Playwright). | 19.1 to 19.6 |
| 7 | Typing `a` inside a text input does not approve anything (Playwright). | 16.2, 16.3 |
| 8 | axe: zero WCAG 2.2 AA violations on every state; visible focus on the active row. | 20.2, 22.1, 22.5 |
| 9 | No hard-coded user-facing string in the route and component files. | 19.7, 20.4 |
| 10 | `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states. | 20.3 |

Requirements with no AC of their own (15.1, 15.2, 15.7, 15.8, 16.4 to 16.8, 17.2, 17.7 to 17.11, 18.1 to 18.4, 18.8, 18.9, 19.8, 19.9, 21.1 to 21.4, 22.2 to 22.4) come from the ticket's scope items 3 to 7 and the screen spec.

### Kiro review notes

- Every M2-18 criterion is now one EARS sentence with a Glossary system name; the old list items that were bare "THE ... SHALL" bundles of several behaviors were split (one thought each).
- Added from ticket scope: no shortcut in a Text_Field or dialog (R16.2, R16.3), Help_Dialog (R16.4), bulk chunks, per-item results and conflict refresh (R18), single 409 showing the current version with reload (R17.4, R17.5), optimistic update only for single approve (R17.6, R17.11), all states with their links (R19).
- Added the recorded decisions as requirements: Row_Reads (R21.1 to R21.4), the 429 retry (R21.5), four-eyes from the 403 (R17.8), the dependency-free Windowing_Hook (R15.3 and the decisions list).
- Added R22 (accessibility) for AC 8, and split the old R20 proof into testable parts.
- Added the traceability of every requirement; criteria without an AC are named.
- Open item: the BL-01 entry for the windowing deviation is not present in `.github/plan/BL-01-backlog.md` as of this review. This spec edit could not add it.
