# Requirements Document

## Introduction

Ticket M2-17 is the server side of review (pillar P4, journey step 5): a human approves, edits, marks unknown or reopens every Record, and each decision is append-only and transactional (ADR 0004). A stale write returns 409 through `records.version` (architecture §7). The optional four-eyes rule stops the batch's uploader approving (ADR 0013). A value written through an API token carries `external` provenance and needs a session reviewer's approval (ADR 0008, architecture §2). The review grid (M2-18), record detail (M2-19), linking (M2-20), the MCP server and the Crew app build on these endpoints.

Out of scope (ticket): the review grid and record detail UI (M2-18, M2-19); API token issuing and scopes (M3-01); linking decisions for payment files (M2-20).

Properties V1 to V4 are named by the ticket and kept verbatim in `design.md` next to P1 to P4.

Decisions taken before this spec (stated, not reopened):

- The pure function `decide(input): DecideResult` and `batchStatusAfter(batchStatus, allSettled)` live in `packages/core/src/review/decide.ts`.
- `proposalVersion` is `records.version`.
- No schema migration: the `decisions` table exists and stays append-only for the `fourx35_app` role.
- A token `edit` from `auto_approvable` has no drawn edge to `needs_review` in architecture §2. It is refused as `illegal_transition`, and the gap is logged to BL-01 for an owner call. (Superseded by the M2-19 owner decision: the edge `auto_approvable -> needs_review` exists; see R23.)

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
4. WHEN the Action is `approve`, `edit` or `unknown` and the record status is `auto_approvable` or `needs_review`, THE Decide_Function SHALL return ok with the new status `approved`, `edited` or `unknown` respectively, except as stated in R5 and R23.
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
5. ~~IF a Token_Actor requests the Action `edit` from the record status `auto_approvable`, THEN THE Decide_Function SHALL return the Refusal `illegal_transition`.~~ Superseded by the M2-19 owner decision: WHEN a Token_Actor requests the Action `edit` from the record status `auto_approvable`, THE Decide_Function SHALL return the record status `needs_review` (see R23.2).
6. WHEN a Token_Actor requests the Action `unknown` or `reopen`, THE Decide_Function SHALL apply the transitions of R2.4 and R2.5.
7. WHEN a Session_Actor requests the Action `edit` from the record status `needs_review`, THE Decide_Function SHALL return the record status `edited`. (Narrowed by the M2-19 owner decision: from `auto_approvable` see R23.1.)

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


## M2-19: record detail (UI) and the auto_approvable -> needs_review edge

Written in Kiro (spec mode) from `.github/plan/M2-19-record-detail.md` and `docs/design/screens/record-detail.md`, 2026-12-02.

Out of scope (ticket): changing how Proposals are built; editing the original lines; linking (M2-20). The screen spec's ambiguous-link panel, XML preview, "Approve this value" and the single-key shortcuts other than those in R28 are not required by the ticket and are not specified here.

Owner decision (2026-12-02, issue #41, BL-01 7335850984), in scope: the Record state machine gains the edge `auto_approvable -> needs_review`. An `edit` on an `auto_approvable` record, by a Session_Actor or a Token_Actor holding `records:edit`, moves it to `needs_review`, with `human` or `external` provenance on the edited field, instead of answering 409 `illegal_transition`. Edits from `needs_review` are unchanged (session to `edited`, token stays `needs_review`). The never-invent rules and append-only Decisions are unchanged. This supersedes the earlier M2-17 decision (intro bullet, R2.4, R5.5 and R5.7 above).

Decisions taken before this section (stated, not reopened):

- The web app depends on neither `packages/core` nor zod, and no dependency is added. `GET /api/v1/workspaces/{id}/records/{recordId}` therefore gains an additive `context` object, computed on the server from the Element_Map and the pack.
- Edit mode edits the whole Record as ONE `edit` Decision. `Ctrl+Enter` saves and `Esc` cancels. A decided Record needs Reopen before Edit.
- The API does not expose actor names. The UI says "you", "a reviewer" or "an API token".
- Previous and next (`[` and `]`) follow the Review_Grid filter, carried as search params.
- An over-length value is saved whole with a `length.exceeded` finding.

Glossary additions:

- **Record_Detail**: the route `apps/web/src/routes/batches/$batchId/records/$recordId.tsx`, also usable as a side panel from the Review_Grid.
- **Record_Context**: the `context` object of the record detail answer: `form`, `messageVersion` (or null), `pack` `{id, version}`, `charset` `{id, characters}` (or null), `adrLineOverflow` (boolean) and `elements` `[{element, max, maxOccurs}]` for the batch's message version in XSD order.
- **Original_Lines**: the immutable original four lines of the Record shown in Record_Detail.
- **Field_Row**: one row of Record_Detail for one element of the target form, with value, provenance kind and reason.
- **Highlight_Function**: the pure function in `apps/web/src/lib/highlight.ts` that returns the range of the Original_Lines to highlight for a field.
- **Edit_Mode**: the state of Record_Detail in which each Field_Row has an inline input.
- **Live_Validation**: the length, character set and element availability checks that Edit_Mode runs while typing, from the Record_Context.
- **Conflict_Panel**: the panel Record_Detail shows on a 409 with the user's version and the latest version.
- **Record_Detail_E2E**: `apps/web/e2e/record-detail.spec.ts`.

### Requirement 23: State-machine edge for edits of auto-approvable records

**User Story:** As an AP clerk, I want to correct a record the system marked auto-approvable, so that my correction goes back through review instead of failing.

#### Acceptance Criteria

1. WHEN a Session_Actor requests the Action `edit` from the record status `auto_approvable`, THE Decide_Function SHALL return the record status `needs_review`.
2. WHEN a Token_Actor holding `records:edit` requests the Action `edit` from the record status `auto_approvable`, THE Decide_Function SHALL return the record status `needs_review`.
3. WHEN the Decide_Function returns ok for an `edit` from `auto_approvable`, THE Decide_Function SHALL give each changed or new value the provenance `human` (Session_Actor) or `external` (Token_Actor), as in R7.4.
4. WHEN a Session_Actor requests the Action `edit` from the record status `needs_review`, THE Decide_Function SHALL return the record status `edited`, and WHEN a Token_Actor does so, THE Decide_Function SHALL return `needs_review`.
5. THE RECORD_EDGES in `packages/core/src/state/record.ts` and the Record state machine in `docs/architecture.md` §2 SHALL both draw the edge `auto_approvable -> needs_review`.
6. THE V1 property SHALL treat `auto_approvable -> needs_review` as a drawn transition, and no other new edge SHALL be reachable.
7. WHEN the Review_Service stores an `edit` from `auto_approvable`, THE Review_Service SHALL append one Decision with the Action `edit`, keep earlier Decisions, and apply R8.1 unchanged.

### Requirement 24: Record route, data and context

**User Story:** As a reviewer, I want one screen per record with everything needed to judge it, so that I decide with full context.

#### Acceptance Criteria

1. THE Record_Detail SHALL be a route at `/batches/:batchId/records/:recordId` and SHALL be usable as a side panel from the Review_Grid.
2. WHEN Record_Detail opens, THE Review_Api_Client SHALL read `GET /api/v1/workspaces/{id}/records/{recordId}` and render the Original_Lines, the latest Proposal, its findings and the Decision history from the answer.
3. THE Review_Routes SHALL add the Record_Context to the record detail answer without removing or renaming an existing field.
4. THE Review_Routes SHALL compute the Record_Context from the Element_Map of the batch's message version, the pack, the Pack_Charset and the Placement_Pack.
5. WHERE the batch has no pain.001 message version, THE Review_Routes SHALL return `messageVersion` null and the elements allowed for the form.
6. THE Record_Detail SHALL take element lengths, occurrences, the character set and availability only from the Record_Context, with no import of `packages/core` or zod.
7. THE Record_Detail SHALL show one Field_Row for each element of the Record_Context in XSD order.
8. THE Record_Detail SHALL show the Original_Lines as read-only text with `dir="auto"` and the length of each line.
9. THE Record_Detail SHALL show the Decision history as a list, oldest first, with the action, the actor kind ("you", "a reviewer" or "an API token"), the time, the pack version and the proposal version.
10. THE Record_Detail SHALL show the scope line "checked against `<pack>@<version>`" from the Record_Context, and the form.
11. THE Record_Detail SHALL show each finding with its severity, rule id, the element it concerns and what would make it pass.

### Requirement 25: Provenance and reason per field

**User Story:** As a treasury analyst, I want every value to show where it came from, so that I can see why it is what it is.

#### Acceptance Criteria

1. THE Record_Detail SHALL show on each Field_Row with a value the value, the provenance kind and a reason sentence.
2. WHEN the provenance kind is `span`, THE Record_Detail SHALL show the highlighted substring and the line and characters it came from.
3. WHEN the provenance kind is `span` and the Proposal marks the span as labelled by the LLM, THE Record_Detail SHALL show "labelled by the LLM, located in your input".
4. WHEN the provenance kind is `transform`, THE Record_Detail SHALL show the transform table entry and its version (for example "ISO 9 Cyrillic, v1").
5. WHEN the provenance kind is `dataset`, THE Record_Detail SHALL show the dataset, the record key and the licence attribution (GeoNames, chromium-i18n or Japan Post).
6. WHEN the provenance kind is `inferred`, THE Record_Detail SHALL show the rule that inferred the value.
7. WHEN the provenance kind is `human` or `external`, THE Record_Detail SHALL show the actor kind and the time.
8. WHEN a Field_Row has no value, THE Record_Detail SHALL show the status `empty` and the reason it was left empty, which for an element with no source in the input is "not found in the input; not guessed".
9. WHEN a Field_Row has a Needs_Individual_Value, THE Record_Detail SHALL show the dashed chip and end its accessible name with "Needs individual approval".
10. THE Record_Detail SHALL show a value whole, with no truncation.
11. WHEN a Record has no Proposal fields, THE Record_Detail SHALL show every Field_Row as empty with the reason "Nothing in the input could be placed in this field" and an empty state with Edit as an action.

### Requirement 26: Span highlight (D1)

**User Story:** As a reviewer, I want the exact source text of a field highlighted, so that I can check the claim against the input.

#### Acceptance Criteria

1. WHEN a Field_Row with provenance `span` or `transform` is focused or hovered, THE Record_Detail SHALL highlight in the Original_Lines the range the Highlight_Function returns.
2. WHEN a used span in the Original_Lines is focused, THE Record_Detail SHALL highlight its Field_Row and scroll it into view.
3. FOR ALL generated Proposals, FOR ANY field with provenance `span` or `transform`, THE Highlight_Function SHALL return a range in the original lines equal to the field's source offsets, with the same line, start and end (D1).
4. THE Highlight_Function SHALL be pure, with no DOM, network or clock access.
5. THE D1 property SHALL use domain arbitraries with whitespace runs, tabs, non-breaking spaces and NFC and NFD forms of CJK, Devanagari, Arabic, Cyrillic and Latin text, and SHALL run at least 1,000 runs.
6. IF a field has provenance `dataset`, `inferred`, `human`, `external` or no value, THEN THE Highlight_Function SHALL return no range, except a `dataset` value corroborated by an input span, for which it SHALL return that span.
7. THE design.md SHALL record for D1 one deliberately wrong Highlight_Function that the property fails on, with the counterexample and seed.
8. THE Record_Detail SHALL show the highlight as fill plus underline, never colour alone.

### Requirement 27: Edit mode and live validation

**User Story:** As an AP clerk, I want to fix flagged fields inline and see problems while typing, so that I correct a record in one save.

#### Acceptance Criteria

1. WHILE the record status is `approved`, `edited` or `unknown`, THE Record_Detail SHALL offer Reopen and SHALL NOT offer Edit until the Record is reopened.
2. WHEN Edit is activated on a Record with the status `auto_approvable` or `needs_review`, THE Record_Detail SHALL enter Edit_Mode with one input per element of the Record_Context.
3. WHERE the Record_Context has no element for a Field_Row (for example `Flr` in pain.001.001.03), THE Record_Detail SHALL show no input for it and, WHEN `adrLineOverflow` is true and the form is hybrid, SHALL route that value to an `AdrLine` input with a note.
4. WHILE in Edit_Mode, THE Record_Detail SHALL run Live_Validation on each input: length against `max`, characters against the Record_Context charset, and availability of the element.
5. IF a value exceeds the element's `max`, THEN THE Record_Detail SHALL show a `length.exceeded` finding with both numbers and SHALL keep the whole value in the input.
6. IF a value has a character outside the charset, THEN THE Record_Detail SHALL show a `charset.outside` finding and SHALL keep the value as typed.
7. WHEN Save is activated, THE Record_Detail SHALL send ONE `edit` Decision with the full Field_List and `proposalVersion` equal to the Record `version`.
8. WHEN the edit answers 200, THE Record_Detail SHALL show the returned Proposal, and for an over-length value SHALL show the full value as returned by the API.
9. THE Record_Detail SHALL never shorten, trim or replace a value in the UI.
10. WHEN `u` marks the Record unknown, THE Record_Detail SHALL open a confirm dialog and, on confirm, send the Action `unknown`.
11. WHEN Reopen is confirmed, THE Record_Detail SHALL send the Action `reopen` and show the status returned by the API.
12. IF an edit save fails other than 409, THEN THE Record_Detail SHALL keep the typed values, show the problem detail and offer a retry with the same `Idempotency-Key`.
13. IF a decision answers 403 `four_eyes`, THEN THE Record_Detail SHALL disable Approve with the reason, and keep Edit and Mark unknown available.

### Requirement 28: Keyboard

**User Story:** As an AP clerk, I want the whole screen to work by keyboard, so that I fix records without a mouse.

#### Acceptance Criteria

1. THE Record_Detail SHALL be reachable and operable with `Tab` and `Shift+Tab` through the header, original line spans, Field_Rows and actions.
2. WHILE in Edit_Mode, WHEN `Esc` is pressed, THE Record_Detail SHALL leave Edit_Mode and discard the typed values.
3. WHILE in Edit_Mode, WHEN `Ctrl+Enter` is pressed, THE Record_Detail SHALL save as in R27.7.
4. WHEN `]` is pressed and no Text_Field or dialog has focus, THE Record_Detail SHALL open the next Record in the Review_Grid filter, and WHEN `[` is pressed, the previous one.
5. THE Record_Detail SHALL read the Review_Grid filter from search params and SHALL apply it to previous and next.
6. IF the key event target is a Text_Field or inside a dialog, THEN THE Record_Detail SHALL ignore every single-key shortcut.
7. WHEN `u` is pressed and no Text_Field or dialog has focus, THE Record_Detail SHALL open the mark unknown dialog.
8. WHEN Record_Detail closes, THE Record_Detail SHALL return focus to the Review_Grid row of that Record.
9. WHEN a dialog opens, THE Record_Detail SHALL trap focus and return it to the trigger on close.

### Requirement 29: States including 404 and 409

**User Story:** As an AP clerk, I want every state designed, so that I know what to do next.

#### Acceptance Criteria

1. WHILE the record request is loading, THE Record_Detail SHALL render the header and Skeleton rows with the visible caption "Loading proposal and evidence".
2. IF the record request fails, THEN THE Record_Detail SHALL render an error state with the problem title, detail, trace id and a retry action, and keep "Back to review".
3. IF the record request answers 404, THEN THE Record_Detail SHALL render "This record is no longer available" with a link to the batches.
4. IF a decision answers 409 `version_conflict` or `illegal_transition`, THEN THE Record_Detail SHALL show the Conflict_Panel with the user's version and the latest version, `currentVersion` and `currentStatus`.
5. WHEN "Load the latest version" is activated in the Conflict_Panel, THE Record_Detail SHALL reread the record and replace the shown version.
6. IF a decision answers 409 `batch_not_in_review`, THEN THE Record_Detail SHALL show an error message and disable the actions.
7. WHEN a decision answers 200, THE Record_Detail SHALL show the new status and the new history row.
8. WHEN the Record has no Proposal fields, THE Record_Detail SHALL render the empty state of R25.11.

### Requirement 30: Copy, i18n and claims

**User Story:** As a finance lead, I want the screen to state only what the pack's rules say, so that nobody reads a promise about the bank.

#### Acceptance Criteria

1. THE Record_Detail SHALL take every user-visible string from `apps/web/src/i18n/en.json`, synced from the Copy table of `docs/design/screens/record-detail.md` by `apps/web/scripts/sync-copy.mjs`.
2. THE Record_Detail SHALL show no text that says the bank "will accept" or "will reject" a file or record.
3. THE Record_Detail SHALL state findings as what the pack's rules say, in the form "checked against `<pack>@<version>`".
4. THE Record_Detail SHALL show no confidence number or bank outcome.
5. THE Record_Detail SHALL name an actor only as "you", "a reviewer" or "an API token".
6. THE Record_Detail SHALL show element names in mono and untranslated.
7. THE `no-literal-strings` test and `copy-sync.test.ts` SHALL pass for the route and component files.

### Requirement 31: Accessibility, usage log and proof

**User Story:** As a maintainer, I want the ticket's acceptance criteria proved on synthetic data, so that the screen is trustworthy.

#### Acceptance Criteria

1. THE Record_Detail SHALL show a table with a caption and `scope` headers, one row per element, with the reason as visible text.
2. THE Record_Detail SHALL set `dir="auto"` on values and original lines, and `lang` where the script is known.
3. THE Record_Detail_E2E SHALL run axe at 375, 768 and 1440 in light and dark in view, edit and error states, with zero WCAG 2.2 AA violations.
4. THE Record_Detail_E2E SHALL use seeded synthetic records only: one Japanese, one Indian, one German and one with an empty mandatory element.
5. THE Spec_Author SHALL log the Kiro session in `docs/kiro-usage.md`.
6. THE Spec_Author SHALL record the record selectors and the seeded record keys for M2-26.
7. WHEN the `ui-reviewer` agent reviews screenshots at 375, 768 and 1440 in light and dark for all states, THE `ui-reviewer` SHALL return PASS (AC 9).

### M2-19 acceptance criteria (verbatim)

Copied from `.github/plan/M2-19-record-detail.md`:

1. D1 passes at ≥ 1,000 runs.
2. On seeded synthetic records (one Japanese, one Indian, one German, one with an empty mandatory
   element), Playwright asserts each field's provenance label, the highlighted span text, the dataset
   citation and the "not guessed" reason for the empty field.
3. Editing StrtNm to 71 characters shows `length.exceeded`, saves the full value (API response
   checked) and never shortens it in the UI.
4. On a pain.001.001.03 batch, the Flr input is absent or routed to AdrLine per the element map, as
   the pack allows (Playwright).
5. A 409 on save shows both versions and reload works.
6. `[`/`]`, `Esc`, `Ctrl+Enter` work by keyboard alone; focus returns to the grid row on close.
7. axe: zero WCAG 2.2 AA violations in view, edit and error states.
8. No hard-coded user-facing string; no text says the bank "will accept" or "reject".
9. `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states.

### Traceability (M2-19)

| AC | Requirements |
|---|---|
| 1 | 26.3, 26.5 |
| 2 | 25.1 to 25.8, 31.4 |
| 3 | 27.5, 27.7, 27.8, 27.9 |
| 4 | 24.4, 27.3 |
| 5 | 29.4, 29.5 |
| 6 | 28.2 to 28.4, 28.8 |
| 7 | 31.3 |
| 8 | 30.1, 30.2, 30.7 |
| 9 | 31.7 |

Requirements with no AC of their own (R23, 24.1 to 24.3, 24.5 to 24.11, 26.6 to 26.8, 27.1, 27.10 to 27.13, 28.5 to 28.7, 28.9, 29.1 to 29.3, 29.6 to 29.8, 30.3 to 30.6, 31.1, 31.2, 31.5, 31.6) come from the ticket's scope items, the screen spec, or the owner decision.
