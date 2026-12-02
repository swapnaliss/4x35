# Implementation Plan: Review API (M2-17)

## Overview

Ticket M2-17 adds the server side of review. The work runs in six groups: the pure `decide()` core and its properties V1 to V4 (P1 to P4), the workspace-scoped repository methods, the service and routes, the authorization matrix with CSRF, idempotency and OpenAPI, the HTTP integration tests, and the Kiro usage log with the BL-01 entry. The language is TypeScript (strict, ESM, Node 24), as in the design.

Points the tasks carry over from `design.md`:

- `packages/core/src/review/decide.ts` is already built. Task 1.1 verifies and completes it against the design. It does not re-derive it.
- The code's refusal order wins over the order in R2: `batch_not_in_review`, then (`approve` only) `token_cannot_approve` and `four_eyes`, then `version_conflict`, then `illegal_transition`, then `invalid_fields`. `requirements.md` is not amended.
- `targetStatus` is an internal helper that returns `undefined`. `decide()` turns that into `illegal_transition`. It is not part of `DecideResult`.
- A token `edit` from `auto_approvable` is refused as `illegal_transition` (R5.5). The gap is logged to BL-01 and no code widens the state machine.
- No migration. The `decisions` table already exists and is append-only (`drizzle/0002_immutability.sql`, `drizzle/0006_purge_tombstone_app_role.sql`). A non-edit Decision points `decisions.proposalId` at the record's current Proposal. Only `edit` inserts a new `proposals` row.
- A zero-row compare-and-set on `records.version` rolls back and returns the 409 `version_conflict` shape with a re-read `currentVersion` and `currentStatus`.
- Bulk approve is one transaction and one `decision.bulk_approved` audit event. A thrown error rolls back all items and returns 500. Its token cell is null.

Every test uses synthetic data only. Property tests use domain arbitraries from `packages/core/test/arbitraries.ts`, never bare `fc.string()`, and `numRuns` of at least 1000. Each property task records one planted-bug counterexample and seed in a comment above the test, then restores the real code.

## Tasks

- [x] 1. Core decide function and properties (M2-17)
  - [x] 1.1 Verify and complete `decide.ts` against the design (M2-17)
    - Read `packages/core/src/review/decide.ts` and compare it with the Decide_Function section of `design.md`: `decide`, `batchStatusAfter`, `targetStatus`, `bulkApproveVerdict`, `DECIDE_REFUSALS`, `SETTLED_RECORD_STATES`, `REVIEWABLE_BATCH_STATES`.
    - Confirm the check order (batch gate, token and four-eyes on approve, version, transition, fields) and fix any gap. Keep the file free of framework, SDK, DB and I/O imports.
    - Confirm an ok result carries `{action, fields | null}` and that an edit goes through `buildProposal`, `tokenFieldWrite` and `recordStatusAfterWrite`.
    - Confirm the `(auto_approvable, edit, token)` case returns `illegal_transition`.
    - Export the review module from the `packages/core` index if it is not exported yet.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R6.1, R6.4, R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8, R7.9, R7.10, R7.11_

  - [x] 1.2 Write the V1 property test, P1 (M2-17)
    - Create `packages/core/test/decide.property.test.ts` with a header comment and one test named `V1 P1 record state reached only through a drawn edge`.
    - Generate `DecideInput` over record status, batch status, action, actor kind, four-eyes, version agreement and edit field lists. Use `RECORD_STATES`, `BATCH_STATES`, `REVIEW_ACTIONS` and the domain arbitraries (whitespace runs of 3 or more, tabs, NBSP, CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD).
    - Assert: an ok result's `(from, to)` is a drawn edge in architecture §2 for the effective action and `to` is in `RECORD_STATES`. An `illegal_transition` result has no drawn edge for `(status, action, actor.kind)`.
    - Use `numRuns: NUM_RUNS` (at least 1000).
    - Plant the bug: `targetStatus` returns `to` without the `canTransitionRecord` guard. Run the test, record `// planted bug counterexample: seed=<n>, counterexample=<path>` above the test (expected shrink: `from: "pending"`), then restore the real code and re-run green.
    - **Validates: P1**
    - _Requirements: R1.3, R1.4, R3.1, R2.4, R2.5, R2.6_

  - [x] 1.3 Write the V2 property test, P2 (M2-17)
    - Add one test named `V2 P2 stale version changes nothing` to `packages/core/test/decide.property.test.ts`.
    - Generate inputs whose `proposalVersion` differs from `record.version`, with the batch status in `ready_for_review` or `reviewed` and no `approve` refusal reachable first (the code checks the batch gate and approve refusals before the version).
    - Assert `{ok: false, reason: "version_conflict", currentVersion, currentStatus}` with no status, no Decision and no Proposal.
    - Use `numRuns: NUM_RUNS`.
    - Plant the bug: the check reads `proposalVersion !== record.version + 1`. Record the seed and counterexample above the test (expected shrink: `proposalVersion = record.version = 0`), then restore the real code.
    - **Validates: P2**
    - _Requirements: R1.3, R1.4, R4.1, R2.2_

  - [x] 1.4 Write the V3 property test, P3 (M2-17)
    - Add one test named `V3 P3 four-eyes blocks exactly the uploader approve` to `packages/core/test/decide.property.test.ts`.
    - Generate `approve` inputs by session actors in a reviewable batch. Assert the refusal `four_eyes` occurs if and only if four-eyes is on and `actor.id === batch.createdBy`, and that with four-eyes on the uploader is never ok. State the property two-sided so a function that refuses every approve fails it.
    - Use `numRuns: NUM_RUNS`.
    - Plant the bug: the check drops the `actor.id === batch.createdBy` comparison. Record the seed and counterexample above the test (expected shrink: a non-uploader session actor with `fourEyes: true`), then restore the real code.
    - **Validates: P3**
    - _Requirements: R1.3, R1.4, R6.1, R6.3, R6.4_

  - [x] 1.5 Write the V4 property test, P4 (M2-17)
    - Add one test named `V4 P4 edit provenance is exact and values are never shortened` to `packages/core/test/decide.property.test.ts`.
    - Generate edit field lists with lengths at 15, 16, 17; 34, 35, 36; 69, 70, 71, de-duplicated by `(element, index)`, plus characters outside the pack charset, for session and token actors.
    - Assert for every field of the new Proposal: an unchanged `(element, index, value)` keeps its provenance; a changed or new value has `human` naming `actor.id` (session) or `external` naming `actor.id` (token) and no other kind; the value is character-for-character the requested value; `length.exceeded` is present when the value exceeds the element limit; `charset.outside` is present when a character is outside `input.charset`.
    - Use `numRuns: NUM_RUNS`.
    - Plant the bug: `editProposal` always stamps `human` and drops the token branch. Record the seed and counterexample above the test (expected shrink: a single-field token edit), then restore the real code.
    - **Validates: P4**
    - _Requirements: R1.3, R1.4, R7.3, R7.4, R7.5, R7.6, R7.7_

  - [x] 1.6 Write the core unit tests in `packages/core/test/decide.test.ts` (M2-17)
    - Table for `targetStatus` over every `(from, action, actorKind)` in R2.4 to R2.6 and R5.3 to R5.5 and R5.7, including `(auto_approvable, edit, token)` returning `undefined`.
    - Table for `batchStatusAfter` (four cases, R2.8) and for `bulkApproveVerdict` (`ok`, `conflict`, `forbidden` for token, uploader under four-eyes and a missing record, `not_auto_approvable`).
    - Token `approve` is refused `token_cannot_approve` for every record status. Refusal order: a stale `approve` by the uploader under four-eyes returns `four_eyes`.
    - Findings carry-over (R7.10), element overflow to `AdrLine` and to `element.unavailable_in_version` (R7.8, R7.9), `invalid_fields` for a duplicate pair and an out-of-range index (R7.2), and an invalid-provenance candidate rejected through `buildProposal` (R7.11).
    - _Requirements: R2.4, R2.5, R2.6, R2.8, R5.1, R5.3, R5.4, R5.5, R5.6, R5.7, R7.2, R7.8, R7.9, R7.10, R7.11, R12.4, R12.6_

- [x] 2. Workspace-scoped repository (M2-17)
  - [x] 2.1 Add the review methods to `packages/db/src/repo/workspace.ts` (M2-17)
    - Add `records.listForReview(batchId, {status?, country?, ruleId?, cursor?, limit?})`: latest Proposal per record, ordered by `proposals.risk DESC NULLS LAST, records.id ASC`, with a `(risk, id)` keyset cursor.
    - Add `records.detail(recordId)` (record, original lines, latest Proposal, Decision history) by reusing `records.get`, `proposals.listByRecord` and `decisions.listByRecord`.
    - Add `records.applyDecision(tx, {id, expectedVersion, newStatus, decisionRow, newProposal?})`: one `UPDATE records SET status, version = version + 1 WHERE id AND version AND <workspace scope>` in the caller's transaction, with `decisions.insert` and, for an edit only, `proposals.insert`. Zero rows updated signals the compare-and-set failure.
    - A non-edit Decision sets `proposalId` to the latest Proposal id. Only `edit` creates a new `proposals` row.
    - Reach the batch move through the existing `batches.transition`. Return `undefined` or empty for ids outside the workspace. Add no `decisions` update or delete, no schema change and no migration.
    - _Requirements: R8.1, R8.2, R8.5, R8.6, R9.1, R9.2, R10.1, R13.7, R13.8_

  - [x] 2.2 Add the Review_Repository module `apps/server/src/modules/review/repository.ts` (M2-17)
    - Wrap the workspace-scoped methods from 2.1 for the service: list, detail, load the decide inputs (record, batch, latest Proposal, workspace four-eyes setting), apply a decision, count unsettled records of a batch, and per-item bulk lookups.
    - Resolve every id of a bulk array through the workspace-scoped layer, so an id outside the batch or workspace comes back as missing.
    - _Requirements: R8.6, R9.2, R10.1, R12.5, R13.7_

  - [x] 2.3 Write repository integration tests (M2-17)
    - Add tests against the local Postgres for: the risk ordering with nulls last then id, the keyset cursor across pages, the compare-and-set rejecting a stale `expectedVersion`, a cross-workspace id returning nothing, and `fourx35_app` getting a permission error on `UPDATE` or `DELETE` of `decisions`.
    - _Requirements: R8.5, R8.6, R9.2, R13.7, R13.8_

- [x] 3. Review service and routes (M2-17)
  - [x] 3.1 Implement the decision flow in `apps/server/src/modules/review/service.ts` (M2-17)
    - Load the record, batch and latest Proposal, build the `DecideInput` and call `decide()`. Return a Refusal as is, with no transaction opened and no slow or background work in the request.
    - On ok, in one transaction: append the Decision, set the record status, raise `records.version` by 1 by compare-and-set, store the new Proposal for an edit, and write `decision.recorded` through the Audit_Writer.
    - In the same transaction, when every record is settled and the batch is `ready_for_review`, call `batchStatusAfter` and move it to `reviewed` with `batch.reviewed`. When a record of a `reviewed` batch is not settled, move it to `ready_for_review` with `batch.reopened`.
    - On a zero-row compare-and-set, roll back, re-read `currentVersion` and `currentStatus` and return the `version_conflict` shape (409).
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.7, R11.1, R11.2, R11.3, R11.4, R11.6_

  - [x] 3.2 Implement bulk approve in `service.ts` (M2-17)
    - Accept at most 1,000 items. Process all items in one transaction. For each item run `bulkApproveVerdict` on the row-locked record. Approve only `ok` items (Decision `approve`, status `approved`, version + 1). Report `conflict`, `forbidden` and `not_auto_approvable` per item and leave those records unchanged.
    - Report every uploader item `forbidden` while four-eyes is on. Report an id outside the batch or workspace `forbidden`.
    - Write one `decision.bulk_approved` audit event for the call. Move the batch as in R8.3 when every record is then settled. A thrown error rolls back all items and returns 500.
    - _Requirements: R12.1, R12.3, R12.4, R12.5, R12.6, R12.7, R12.9, R6.2, R8.3_

  - [x] 3.3 Add the zod-openapi routes in `apps/server/src/modules/review/routes.ts` (M2-17)
    - Define the four routes: `GET /api/v1/workspaces/{id}/batches/{batchId}/records`, `GET /api/v1/workspaces/{id}/records/{recordId}`, `POST /api/v1/workspaces/{id}/records/{recordId}/decisions` and `POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve`.
    - Map refusals through `DECIDE_REFUSALS`: 409 with `currentVersion` and `currentStatus` for `version_conflict`, `illegal_transition` and `batch_not_in_review`; 403 for `four_eyes` and `token_cannot_approve`; 422 for `invalid_fields`. Return 404 before `decide()` for a record, batch or id outside the path's workspace. Return 422 for more than 1,000 bulk items before any DB work.
    - Return the 200 bodies from the design: `{record, batch, decision, proposal}`, `{items, nextCursor}`, the record detail, and `{results, batch}`. All errors are Problem_Responses.
    - _Requirements: R9.1, R9.3, R10.1, R10.2, R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R12.1, R12.2, R12.8, R13.6, R13.8_

  - [x] 3.4 Mount the routes in the app (M2-17)
    - Register the review routes in `apps/server/src/app.ts` behind the existing `authorize` middleware, so CSRF applies to session mutations and the token scope check applies to bearer calls. Keep the existing Idempotency_Middleware on the POST routes with no opt-out.
    - Use the existing `defaultHook` so a validation error is a Problem_Response with no raw zod message.
    - _Requirements: R13.3, R13.4, R13.5, R13.6_

- [x] 4. Authorization matrix, CSRF, idempotency and OpenAPI (M2-17)
  - [x] 4.1 Add the four rows to `apps/server/src/authz/matrix.ts` and extend its test (M2-17)
    - Add rows with `access: "reviewer"` and `workspace: true`, with token cells `records:read` (both GET routes), `records:edit` (decision) and `null` (bulk-approve).
    - Extend `apps/server/test/integration/authz-matrix.int.test.ts` so each of the four endpoints is covered: a reviewer session reaches it, a token without the required scope gets 403, and any bearer token gets 403 on bulk-approve. Make sure `inconsistentEntries()` stays empty.
    - _Requirements: R13.1, R13.2, R13.3, R14.4_

  - [x] 4.2 Write route-level tests for CSRF and idempotency in `apps/server/test/review-routes.test.ts` (M2-17)
    - A session POST to `decisions` and `bulk-approve` without a CSRF token is refused. A request with an `Idempotency-Key` repeated with the same body returns the stored response. A reused key with a different body gets 422 from the middleware before the route runs.
    - Cross-workspace ids on all four endpoints return 404 problem+json, never 403.
    - _Requirements: R13.4, R13.5, R13.8_

  - [x] 4.3 Regenerate the OpenAPI snapshot (M2-17)
    - Regenerate the snapshot checked by `apps/server/test/openapi.contract.test.ts` so it holds the four routes, the 409 `currentVersion` and `currentStatus` extension, and the bulk-approve per-item `reason` enum (`ok`, `conflict`, `forbidden`, `not_auto_approvable`). Review the diff so it holds only these routes.
    - _Requirements: R13.6_

- [x] 5. Checkpoint - core, repository, service and contract
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. HTTP integration tests (M2-17)
  - [x] 6.1 Create `apps/server/test/integration/review-api.test.ts` with the decision-flow cases (M2-17)
    - Synthetic workspaces, members, batches and records only. Build the fixtures with the synthetic data tooling already used by other integration tests.
    - AC 2: two concurrent approves at the same `proposalVersion` on two connections give exactly one 200 and one 409, one new Decision row, and `version` raised once.
    - AC 4: with four-eyes on, the uploader's approve returns 403 problem+json and a second member's approve of another record succeeds; with four-eyes off, the uploader can approve.
    - AC 5: reopen moves an approved record to `needs_review`, keeps both Decisions, and moves a `reviewed` batch back to `ready_for_review`.
    - AC 6: a repeated POST with the same `Idempotency-Key` returns the stored response and appends no Decision row.
    - _Requirements: R14.1, R8.1, R8.3, R8.4, R8.5, R6.1, R6.4, R11.2, R11.3, R13.5_

  - [x] 6.2 Add the bulk-approve case (AC 3) to `review-api.test.ts` (M2-17)
    - Seed 500 synthetic records: 3 stale versions, 2 ids from a foreign workspace, 5 `needs_review`, the rest `auto_approvable`. One call must return exactly 3 `conflict`, 2 `forbidden`, 5 `not_auto_approvable` and 490 `ok`, and the database must show only the 490 `ok` records approved. Assert one `decision.bulk_approved` audit event and the over-1,000 422.
    - _Requirements: R14.1, R12.1, R12.2, R12.4, R12.5, R12.6, R12.7_

  - [x] 6.3 Add the edit cases (AC 7) to `review-api.test.ts` (M2-17)
    - A 71-character StrtNm edit returns 200 with a `length.exceeded` finding on that field and the full 71-character value stored.
    - On a `pain.001.001.03` hybrid batch, an edit placing a value into `BldgNm` goes to the next `AdrLine` when the pack allows `adrLineOverflow` and there is room. With overflow disallowed or no room, the value stays and the Proposal carries `element.unavailable_in_version`.
    - Add a `charset.outside` case and an `invalid_fields` 422 case.
    - _Requirements: R14.1, R7.2, R7.6, R7.7, R7.8, R7.9, R11.4_

  - [x] 6.4 Add the latency case (AC 8) to `review-api.test.ts` (M2-17)
    - Make 200 sequential decisions on a 500-record batch on the local stack. Print the measured p95 and assert it is at most 300 ms.
    - _Requirements: R14.1, R8.7_

  - [x] 6.5 Add the token cases (P-TOK-3) to `review-api.test.ts` (M2-17)
    - A token holding only `batches:read_summary` gets 403 problem+json on all four routes.
    - A `records:edit` token's `edit` returns 200, the stored field has provenance `external` naming the token, and the record is `needs_review`.
    - A token `approve` returns 403 (`token_cannot_approve`). A token `edit` from an `auto_approvable` record returns 409 `illegal_transition` (the BL-01 gap, R5.5). A token on bulk-approve returns 403.
    - _Requirements: R14.1, R14.2, R14.3, R5.1, R5.2, R5.3, R5.4, R5.5, R12.8, R13.3_

- [x] 7. Kiro usage log and BL-01 (M2-17)
  - [x] 7.1 Add the row to `docs/kiro-usage.md` (M2-17)
    - Add a row with the date, ticket M2-17, surface, what ran (spec create, refine, run tasks), Kiro version and credits used (from `/usage` before and after), in the table's existing format.
    - _Requirements: R1.1, R1.2_

  - [x] 7.2 Add the BL-01 entry to `.github/plan/BL-01-backlog.md` (M2-17)
    - Log the gap: a token `edit` from `auto_approvable` has no drawn edge to `needs_review` in architecture §2. State the open owner call: add the edge `auto_approvable → needs_review`, or tell clients to `reopen` and then `edit`. State that until decided, the code refuses with `illegal_transition` (409) and no data is lost. Use the file's existing entry format and the next free ID.
    - _Requirements: R5.5_

- [x] 8. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- No task is marked done. Property, integration and unit test tasks are not optional, because the ticket's acceptance criteria require them.
- Each property task changes the real code to plant a bug and must restore it before the task closes. The counterexample and seed stay in the test file as a comment.
- Hot files (`packages/db/src/schema/*`, `drizzle/`, `package-lock.json`, `.github/workflows/*`) are not touched. `apps/server/src/authz/matrix.ts` and `packages/db/src/repo/workspace.ts` change in this ticket only.
- Four-eyes and token behavior follows the code's refusal order from the design, not the order in R2.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "4.1", "7.2"] },
    { "id": 1, "tasks": ["1.2", "1.6", "2.2"] },
    { "id": 2, "tasks": ["1.3", "2.3", "3.1"] },
    { "id": 3, "tasks": ["1.4", "3.2"] },
    { "id": 4, "tasks": ["1.5", "3.3"] },
    { "id": 5, "tasks": ["3.4"] },
    { "id": 6, "tasks": ["4.2"] },
    { "id": 7, "tasks": ["4.3"] },
    { "id": 8, "tasks": ["5"] },
    { "id": 9, "tasks": ["6.1"] },
    { "id": 10, "tasks": ["6.2"] },
    { "id": 11, "tasks": ["6.3"] },
    { "id": 12, "tasks": ["6.4"] },
    { "id": 13, "tasks": ["6.5"] },
    { "id": 14, "tasks": ["7.1"] },
    { "id": 15, "tasks": ["8"] },
    { "id": 16, "tasks": ["15.1", "15.2"] }
  ]
}
```


## Tasks (M2-18: review grid UI)

- [x] 9. Screen spec extended for the ticket (keyboard map, inline expansion, bulk results, 409 copy, states) by the `ux-designer` agent (AC 10)
- [x] 10. API client: `records`, `record`, `decide`, `bulkApprove`; the 409 fields in `toProblem` (`apps/web/src/lib/api.ts`, `problem.ts`) (AC 3, 4)
- [x] 11. `useWindowedRows` and the grid rows (`components/review/*`) (AC 2, 8)
- [x] 12. Route `review.tsx`: filters, keyboard, optimistic approve, mark unknown, bulk dialog, states; router entry (AC 1, 3, 4, 5, 6, 7)
- [x] 13. Copy keys synced into `en.json`; no literal strings (AC 9)
- [x] 14. `apps/web/e2e/review-grid.spec.ts` with axe captures in `.review/M2-18/`; ui-reviewer (AC 1–8, 10)

- [x] 15. Close the gaps found in the Kiro review of the M2-18 requirements (M2-18)
  - [x] 15.1 Check that `review-grid.spec.ts` or a unit test covers R16.6 (cancel the second `a`), R17.7 (`batch_not_in_review`), R17.10 (no send for a decided row), R18.8 (chunk failure and retry) and R21.4 (row read failure); add a test for each that is missing (M2-18)
    - _Requirements: R16.6, R17.7, R17.10, R18.8, R21.4_
  - [x] 15.2 Add the BL-01 entry for the dependency-free Windowing_Hook (deviation from `@tanstack/react-virtual`) for the manager (M2-18)
    - _Requirements: R15.3_

Kiro review of M2-18 (2026-12-02): tasks 9 to 14 stay `[x]`. Task 15 covers requirements added in that review; done by Claude Code: 15.1 adds the e2e test "Kiro review (R16.6, R17.7, R17.10, R18.8, R21.4)" in `review-grid.spec.ts` (none of the five was covered); 15.2 is BL-01 comment 7340826798 (filed on GitHub BL-01 #1, not in `.github/plan/BL-01-backlog.md`).
