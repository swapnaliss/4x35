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

Written by Claude Code from the ticket, not by Kiro: the headless `kiro-cli chat --mode spec` turn for M2-18 was refused by this session's permission check (logged in `docs/kiro-usage.md`). The screen spec is `docs/design/screens/review-queue.md` (extended by the `ux-designer` agent for M2-18).

Glossary additions:

- **Review_Grid**: the windowed `role="grid"` at `/w/:workspaceId/batches/:batchId/review` (`apps/web/src/routes/batches/$batchId/review.tsx`).
- **Grid_Row**: one record's `role="row"`; a card below 768px.
- **Expanded_Row**: the extra `gridcell` (`aria-colspan` 9) inside a Grid_Row with the original lines, proposed fields, findings and reasons.
- **Selection**: the records chosen for bulk approve, `{id, version, status, name}` as seen when chosen.
- **Bulk_Dialog**, **Help_Dialog**: the bulk approve confirmation and results dialog; the keyboard shortcuts dialog.
- **Windowing_Hook**: `apps/web/src/components/review/useWindowedRows.ts`.
- **Live_Region**: the one polite `role="status"` region of the screen.

### Requirement 15: Grid, data and filters

1. THE Review_Grid SHALL read `GET …/batches/{batchId}/records` in pages of 200 through TanStack Query (`useInfiniteQuery`), in the API's risk order, and fetch the next page WHEN the rendered window nears the loaded end.
2. THE Review_Grid SHALL read `GET …/records/{recordId}` only for rendered rows, at most six in flight, focused row first, cached by `(recordId, version)`.
3. THE Review_Grid SHALL render only the visible rows plus overscan (Windowing_Hook) and keep the focused row mounted.
4. WHEN the URL carries `status`, `country`, `ruleId` or `sort`, THE Review_Grid SHALL apply record statuses, two-letter countries and rule ids through the API, `reviewed`, `pending` and `country=none` in the browser after reading every page, and SHALL show any other value as a filter chip marked not applied with a note.
5. WHEN the page is reloaded, THE Review_Grid SHALL show the same filtered rows (the URL is the only filter state).

### Requirement 16: Keyboard

1. THE Review_Grid SHALL support j/k and Arrow Down/Up (move), Enter (expand), a (approve), u (mark unknown), e (open record detail), x (select), Shift+A (select every auto-approvable record in the view), Shift+Enter (bulk approve), Home/End/Page Up/Page Down, Esc and ? (Help_Dialog).
2. IF the key event target is a text field (input other than checkbox/radio/button, textarea, select, contenteditable) or inside a dialog, THEN THE Review_Grid SHALL ignore single-key shortcuts (WCAG 2.1.4).
3. WHEN `a` is pressed on a record holding a `dataset`, `inferred` or `external` value, THE Review_Grid SHALL ask for a second `a` before approving.

### Requirement 17: Single decisions

1. WHEN `a` approves, THE Review_Grid SHALL show the row as approved at once (optimistic), advance focus to the next record still needing review, and send `POST …/decisions` with `proposalVersion` = the row's version.
2. IF the answer is 409, a 403 or any error, THEN THE Review_Grid SHALL roll the row back to its previous status and version and keep focus on it.
3. WHEN the answer is 409 with `currentVersion` and `currentStatus`, THE Review_Grid SHALL show both with "Load the latest version", which rereads the record and replaces the row in place.
4. WHEN `u` marks unknown, THE Review_Grid SHALL wait for the answer (not optimistic).

### Requirement 18: Bulk approve

1. THE Bulk_Dialog SHALL state the count of selected auto-approvable records, list the other selected records as excluded, and say "Checked against <pack>@<version>".
2. WHEN confirmed, THE Bulk_Dialog SHALL send the eligible items in chunks of at most 1,000, one request at a time, and show the API's per-item results (ok, conflict, forbidden, not auto-approvable), listing conflicts by name with a refresh action.

### Requirement 19: States and copy

1. THE Review_Grid SHALL render loading, nothing to review (link to the health report), still structuring, filters match nothing, error with retry, and all decided (onward link) states.
2. THE Review_Grid SHALL take every user-visible string from `apps/web/src/i18n/en.json` (synced from the screen spec), render reason codes generically (`classify.reason.<snake>` → `reviewQueue.reason.<lowerCamel>`, fallback with the raw code), show confidence only as a band word, and never say a bank will accept or reject.

### Requirement 20: Proof

1. THE e2e `apps/web/e2e/review-grid.spec.ts` SHALL prove AC 1–8 on freshly seeded synthetic batches, with axe at 375/768/1440 in light and dark, and the ui-reviewer SHALL return PASS (AC 10).

### Traceability (M2-18 acceptance criteria, verbatim)

| AC | Text | Requirements |
|---|---|---|
| 1 | On a seeded 500-record synthetic batch, Playwright clears the queue by keyboard only (`Shift+A`, `Shift+Enter`, then `j`/`a`/`u` through the rest) and every record ends in a decided state; the test prints the elapsed time. | 16, 17, 18 |
| 2 | Scrolling the 500-record grid renders at most a window of rows in the DOM (asserted) and INP for `a` on a row is ≤ 200 ms in a Playwright performance trace on the local build. | 15.3, 17.1 |
| 3 | A forced 409 (a second session approves first) shows the conflict message and a working reload; the optimistic row state is rolled back. | 17.2, 17.3 |
| 4 | Bulk approve with 3 stale items shows 3 conflicts and approves the rest; counts match the API. | 18 |
| 5 | Filters from the URL (`?country=JP&status=needs_review`) restore the same view after reload. | 15.4, 15.5 |
| 6 | Loading, empty, error and all-decided states render (Playwright). | 19.1 |
| 7 | Typing `a` inside a text input does not approve anything (Playwright). | 16.2 |
| 8 | axe: zero WCAG 2.2 AA violations on every state; visible focus on the active row. | 19, 20 |
| 9 | No hard-coded user-facing string in the route and component files. | 19.2 |
| 10 | `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states. | 20 |
