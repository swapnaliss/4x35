# Design Document

## Overview

M2-17 is the server side of review (pillar P4, journey step 5, ADR 0004, ADR 0008, ADR 0013). A reviewer or an API token (`records:edit`) decides one Record at a time — approve, edit, mark unknown or reopen — through `decide()`, the pure function already drafted in `packages/core/src/review/decide.ts`. The server applies an ok `DecideResult` in one transaction (ADR 0004): append the Decision, move the record, raise `records.version` by compare-and-set, write the audit event, and move the batch when every record becomes settled or one stops being settled. A separate bulk-approve endpoint approves many `auto_approvable` records at once, also in one transaction, honoring four-eyes and version checks per item.

This design describes `decide.ts` **as built**, not as re-specified: the ten decisions below were taken before this spec and are stated, not reopened. Two places where the code differs from the plain reading of `requirements.md` are called out as discrepancies and resolved in favor of the code.

## Decisions taken (stated, not reopened)

1. **`decide(input): DecideResult`** and **`batchStatusAfter(batchStatus, allSettled)`** live in `packages/core/src/review/decide.ts`. Refusals: `version_conflict` (409, carries `currentVersion`), `illegal_transition` (409), `batch_not_in_review` (409), `four_eyes` (403), `token_cannot_approve` (403), `invalid_fields` (422). These are exactly `DECIDE_REFUSALS` in the code.
2. **`proposalVersion` is `records.version`** (`records.version` is the optimistic-concurrency column, `packages/db/src/schema/batches.ts:91`).
3. **Transitions only as drawn in architecture §2.** A session `edit` moves the record to `edited`. A token `edit` stores the value through `tokenFieldWrite` (`external` provenance) and leaves the record's status at `recordStatusAfterWrite`'s result, which is always `needs_review` for a token write (never auto-approvable, per P-TOK-3). ~~A token `edit` from `auto_approvable` is refused `illegal_transition`, because architecture §2 draws no edge from `auto_approvable` to `needs_review`.~~ Superseded by the M2-19 owner decision: an `edit` from `auto_approvable` (session or token) moves the record to `needs_review` over the new edge `auto_approvable -> needs_review`.
4. **Edit sends the full field list.** Unchanged values (same value as the current Proposal, by `(element, index)` key) keep their stored provenance; changed or new values get `human{actorId}` (session) or `external{tokenId}` (token), and no other kind. Values are never trimmed or truncated. An over-length value produces `length.exceeded` (from `buildProposal`, R6/ADR 0008). A value with a character outside the pack's charset produces `charset.outside`. A changed value whose element the batch's message version lacks is placed in the next `AdrLine` when the form is hybrid, the pack's `PlacementPack` allows `adrLineOverflow` for that version, and `place()` fits it there (ADR 0009); otherwise the value stays put and the Proposal carries `element.unavailable_in_version`. Prior findings aimed at an edited or removed field are dropped; others carry over (the `length.exceeded` finding is always dropped and redone, since `buildProposal` recomputes it from scratch).
5. **Four-eyes**: the batch's uploader (`batches.created_by`) can never approve, in a single decision or in bulk, while `workspaces.settings.fourEyes` is on. A token actor can never approve regardless of four-eyes (`token_cannot_approve` always wins for `approve`).
6. **Settled statuses** are `approved`, `edited`, `unknown`, `already_valid` (`SETTLED_RECORD_STATES`). A decision is accepted only while the batch is `ready_for_review` or `reviewed` (`REVIEWABLE_BATCH_STATES`). Each accepted decision is written in one transaction: the Decision row, `records.version + 1` by compare-and-set, the audit event, and — in the same transaction — the batch's move via `batch.reviewed` / `batch.reopened`.
7. **Four endpoints**, all under `/api/v1/workspaces/{id}/...`, each an `AUTHZ_MATRIX` row with `access: "reviewer"`, `workspace: true`, and token cells `records:read`, `records:read`, `records:edit`, `null` respectively (list, detail, decision, bulk-approve). Bulk approve accepts at most 1,000 items, runs in one transaction, and writes exactly one `decision.bulk_approved` audit event for the whole call.
8. **No migration.** The `decisions` table (`packages/db/src/schema/review.ts`) already exists; `drizzle/0002_immutability.sql` already makes it (and `audit_events`) append-only by trigger, and `drizzle/0006_purge_tombstone_app_role.sql` already revokes `UPDATE, DELETE, TRUNCATE` on `decisions` and `audit_events` from the `fourx35_app` role. This ticket writes no new migration.
9. **Properties V1–V4** are the ticket's own IDs, kept verbatim next to P1–P4 below, each with one fast-check test in `packages/core/test/decide.property.test.ts`, `numRuns` ≥ 1000.
10. **Server files**: `apps/server/src/modules/review/{routes.ts,repository.ts,service.ts}`; queries added as methods on `packages/db/src/repo/workspace.ts` (the existing workspace-scoped repository factory); tests in `apps/server/test/integration/review-api.test.ts`; four new rows in `apps/server/src/authz/matrix.ts`; the OpenAPI snapshot (`apps/server/test/openapi.contract.test.ts`) regenerated.

## Discrepancies between requirements.md and the code (code wins)

- **R7.3 names `targetStatus` as "the new Record status"**, and `requirements.md`'s Decide_Result glossary entry describes an ok result generically. The code's `targetStatus()` returns `undefined` (not a refusal value) when a move is not drawn, and `decide()` converts that into the `illegal_transition` refusal itself; `targetStatus` is a pure helper, not part of `DecideResult`. Design below documents `targetStatus` as an internal helper, not a wire-level concept.
- **R5.5** ("a Token_Actor requests `edit` from `auto_approvable`... Refusal `illegal_transition`") matches the code (`targetStatus` returns `undefined` for `("auto_approvable", "edit", "token")` because `canTransitionRecord("auto_approvable", "needs_review")` is not drawn). This was confirmed at M2-17 and is superseded by the M2-19 owner decision (edge `auto_approvable -> needs_review` drawn; `targetStatus` now returns `needs_review` for that case).
- **Order of refusal checks**: `requirements.md` R2 lists `version_conflict` (R2.2) before `batch_not_in_review` (R2.3), but the code checks `batch_not_in_review` first, then `token_cannot_approve`/`four_eyes` for `approve`, then `version_conflict`, then `illegal_transition`. This changes which refusal wins when more than one applies to the same request (e.g., a stale `approve` by the uploader under four-eyes returns `four_eyes`, not `version_conflict`). The design and the property tests follow the code's order; `requirements.md` is not amended by this ticket (never-invent: the code is the already-reviewed implementation, not a requirement to re-derive).

### BL-01 log entry

The gap "a token `edit` from `auto_approvable` has no drawn edge to `needs_review`" was logged to BL-01 for an owner call. Superseded by the M2-19 owner decision (issue #41): the edge is drawn and such an edit is allowed, so no client needs to reopen first. The M2-17 text that refused it as `illegal_transition` no longer applies.

## Architecture

```mermaid
flowchart LR
    rev["Review_Routes (zod-openapi)"] --> svc["Review_Service"]
    svc --> repo["Review_Repository → workspace.ts (workspace-scoped)"]
    svc --> decide["decide() / batchStatusAfter() (packages/core, pure)"]
    svc --> audit["Audit_Writer (decision.recorded, decision.bulk_approved, batch.reviewed, batch.reopened)"]
    repo --> db[("records, proposals, decisions, batches")]
    decide --> elementmap["ELEMENT_MAP / place() (ADR 0009)"]
    decide --> proposal["buildProposal (R6, ADR 0008)"]
    rev --> matrix["Authz_Matrix"]
    rev --> idem["Idempotency_Middleware"]
```

Record states (architecture §2):

```
pending → proposed → auto_approvable | needs_review | already_valid
auto_approvable | needs_review → approved | edited | unknown
auto_approvable → needs_review                (an edit; M2-19 owner decision)
approved | edited | unknown → needs_review   (reopen)
```

`decide()` never widens this set: `targetStatus()` calls `canTransitionRecord(from, to)` for every candidate move and returns `undefined` — which `decide()` turns into `illegal_transition` — for any move not drawn above.

## Components and Interfaces

### Decide_Function (`packages/core/src/review/decide.ts`, pure, already built)

```ts
function decide(input: DecideInput): DecideResult
function batchStatusAfter(current: BatchStatus, allSettled: boolean): BatchStatus
function targetStatus(from: RecordStatus, action: ReviewAction, actorKind: "session" | "token"): RecordStatus | undefined
function bulkApproveVerdict(input: {...}): "ok" | "conflict" | "forbidden" | "not_auto_approvable"
```

`DecideInput` carries the record `{id, status, version, originalLines}`, the batch `{status, createdBy, form, messageVersion}`, the current Proposal `{pack, fields, findings}`, the `ReviewActor` (`{kind: "session"|"token", id}`), `fourEyes: boolean`, the `PlacementPack | null`, the `CharsetId | null`, and the request `{action, proposalVersion, fields?}`.

`DecideResult` is either:
- `{ok: true, status, version, decision: {action, fields}, proposal: Proposal | null}`, or
- `{ok: false, reason, currentVersion, currentStatus}`.

Refusal → HTTP status (`DECIDE_REFUSALS`):

| Refusal | HTTP |
|---|---|
| `version_conflict` | 409 |
| `illegal_transition` | 409 |
| `batch_not_in_review` | 409 |
| `four_eyes` | 403 |
| `token_cannot_approve` | 403 |
| `invalid_fields` | 422 |

Check order inside `decide()` (as built): `batch_not_in_review` → (`approve` only: `token_cannot_approve` then `four_eyes`) → `version_conflict` → `illegal_transition` (via `targetStatus`) → for `edit`, `invalid_fields` (via `editProposal`/`validEditFields`).

### Review_Service (`apps/server/src/modules/review/service.ts`, new)

Orchestrates one call: loads the record, its batch and its latest Proposal through `Review_Repository`, builds a `DecideInput`, calls `decide()`, and on `ok` applies the transaction steps below. On a Refusal it returns the refusal to the route unchanged (no transaction opened for a refusal — no slow or background work, engineering-standards.md).

Bulk approve: for each item, loads the record's `{status, version}` inside the transaction's row lock, computes `bulkApproveVerdict`, and for every `"ok"` item appends a Decision (`action: "approve"`), moves the record to `approved`, and bumps `version`. All items are processed in the one transaction; a per-item `"conflict"`/`"forbidden"`/`"not_auto_approvable"` changes nothing for that item.

### Review_Repository (`apps/server/src/modules/review/repository.ts`, new) → `packages/db/src/repo/workspace.ts` (extended)

New methods on the existing `forWorkspace(...)` factory (workspace-scoped; structure.md "every query on workspace data goes through the workspace-scoped repository layer"):

- `records.listForReview(batchId, {status?, country?, ruleId?, cursor?, limit?})`: joins `records` → latest `proposals` by `record_id` (as `proposals.listByRecord` already does, ordered by `createdAt`), filters, and orders by `proposals.risk DESC NULLS LAST, records.id ASC` (R9.2). Cursor is `(risk, id)` keyset-encoded.
- `records.detail(recordId)`: the record, its original lines, latest Proposal, and `decisions.listByRecord` (Decision history) — reuses existing `records.get`, `proposals.listByRecord`, `decisions.listByRecord`.
- `records.applyDecision(tx, {id, expectedVersion, newStatus, decisionRow, newProposal?})`: one compare-and-set `UPDATE records SET status = $1, version = version + 1 WHERE id = $2 AND version = $3 AND <workspace scope>`, in the same `tx` as `decisions.insert` and (for an edit) `proposals.insert`. Zero rows updated ⇒ the service returns 409 and the transaction rolls back (R8.5); nothing else about the row is touched on that path.
- `batches.updateStatusIfBatchReviewState(tx, batchId, to)`: the existing `batches.transition` method, called with `from: ["ready_for_review", "reviewed"]` as appropriate.

No new table, no schema change (decision 8). `decisions.insert` already refuses when the record or proposal is out of workspace scope (`OutOfScopeError`), which backs R13.7/R13.8 for the decision route; the bulk route checks workspace and batch scope per item explicimente via `bulkApproveVerdict`'s `record === undefined` ⇒ `"forbidden"`.

### Review_Routes (`apps/server/src/modules/review/routes.ts`, new)

Four zod-openapi routes, Problem_Response on every error path (no raw zod message, per `defaultHook` in `app.ts`):

#### `GET /api/v1/workspaces/{id}/batches/{batchId}/records`
Query: `status?`, `country?`, `ruleId?`, `sort` (only `risk` is defined; default and only value), `cursor?`, `limit?` (default/max per existing pagination convention). 200: `{items: RecordSummary[], nextCursor: string | null}`, each item carrying the record and its latest Proposal summary (status, risk, confidence, top findings). Token scope: `records:read`.

#### `GET /api/v1/workspaces/{id}/records/{recordId}`
200: `{record, originalLines, proposal: {fields, findings, confidence}, decisions: Decision[]}`. 404 if the record is not in the path's workspace. Token scope: `records:read`.

#### `POST /api/v1/workspaces/{id}/records/{recordId}/decisions`
Request body: `{action: "approve"|"edit"|"unknown"|"reopen", proposalVersion: number, fields?: EditField[]}`.

- 200: `{record, batch, decision, proposal}` — `record` is the updated `{id, status, version}`, `batch` is `{id, status}` after any move, `decision` is the stored Decision row, `proposal` is the new Proposal for an edit or the record's existing Proposal otherwise.
- 409 (`version_conflict | illegal_transition | batch_not_in_review`): Problem_Response body `{type, title, status: 409, detail, currentVersion, currentStatus}`.
- 403 (`four_eyes | token_cannot_approve`): Problem_Response, status 403.
- 422 (`invalid_fields`): Problem_Response, status 422.
- 404: record id not in the path's workspace.

Token scope: `records:edit`. CSRF required on the session path (`authorize` middleware, existing).

#### `POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve`
Request body: `{items: [{id: string, proposalVersion: number}]}`, at most 1,000 items (over that: 422 Problem_Response, request rejected before any DB work).

200 body:
```json
{
  "results": [
    { "id": "<uuid>", "reason": "ok" },
    { "id": "<uuid>", "reason": "conflict", "currentVersion": 3 },
    { "id": "<uuid>", "reason": "forbidden" },
    { "id": "<uuid>", "reason": "not_auto_approvable", "currentStatus": "needs_review" }
  ],
  "batch": { "id": "<uuid>", "status": "reviewed" }
}
```
Per-item `reason` is exactly `bulkApproveVerdict`'s return type: `ok | conflict | forbidden | not_auto_approvable`. Token cell is `null` (R12.8): a bearer request gets 403.

### Authz_Matrix additions (`apps/server/src/authz/matrix.ts`)

```ts
"GET /api/v1/workspaces/{id}/batches/{batchId}/records": { access: "reviewer", workspace: true, token: "records:read" },
"GET /api/v1/workspaces/{id}/records/{recordId}": { access: "reviewer", workspace: true, token: "records:read" },
"POST /api/v1/workspaces/{id}/records/{recordId}/decisions": { access: "reviewer", workspace: true, token: "records:edit" },
"POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve": { access: "reviewer", workspace: true, token: null },
```
These satisfy `inconsistentEntries()`'s rules (workspace-true rows must be `reviewer`/`owner`, a non-null token cell only on a workspace route reachable by `reviewer`/`owner`).

## Data Models

No schema change. Existing tables used as-is:

- `records` (`packages/db/src/schema/batches.ts`): `status`, `version` (compare-and-set target).
- `proposals` (`packages/db/src/schema/review.ts`): the latest row per `record_id` is "the current Proposal"; a new row is inserted for an edit, never updated.
- `decisions` (`packages/db/src/schema/review.ts`): append-only (`drizzle/0002_immutability.sql` trigger on UPDATE/DELETE; `0006_purge_tombstone_app_role.sql` additionally revokes those grants from `fourx35_app`). Columns: `recordId`, `proposalId` (the Proposal the decision produced, or the prior one for approve/unknown/reopen — repository detail below), `action`, `fields` (null except edit), `actorId`, `actorKind`, `at`.
- `batches`: `status`, `createdBy` (the Uploader for four-eyes).

**Proposal linkage on approve/unknown/reopen**: `decisions.proposalId` is NOT NULL, so a non-edit decision must reference a proposal id. The repository inserts the Decision with `proposalId` set to the record's current (latest) Proposal id — the decision records "which Proposal this action was taken against," not a new one. Only `edit` creates a fresh `proposals` row and points `decisions.proposalId` at it.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Prework

Acceptance Criteria Testing Prework:

2.1 Decide_Function accepts Decide_Input, returns Decide_Result without I/O; Core_Package imports nothing impure.
  Thoughts: a static/purity check (no I/O import), not a property over inputs.
  Testable: no (covered by existing `purity.test.ts` style check, not PBT)

2.2 proposalVersion mismatch → version_conflict with currentVersion.
  Thoughts: holds for all record/request/version combinations where versions differ, regardless of action/status/actor. Exactly V2.
  Testable: yes - property (V2)

2.3 batch status not in {ready_for_review, reviewed} → batch_not_in_review.
  Thoughts: holds for all other inputs once batch status is wrong, but the check order means it is pre-empted only by nothing (it's first). Testable as a property but overlaps with V1 (illegal-state framing) — fold into V1 as "no result is accepted when a precondition gate fails."
  Testable: yes - property (folded into V1 narrative, kept here as one direction of V1)

2.4–2.6, R3.1 record status transitions, illegal_transition otherwise.
  Thoughts: this is exactly V1 — the record's resulting status (when ok) is always reachable by a drawn edge, and the function never returns ok for an undrawn move.
  Testable: yes - property (V1)

2.7 ok result carries {action, fields|null}.
  Thoughts: shape invariant, implied by V1/V4's result inspection; not independently interesting as a property (no input varies its truth). Covered as an assertion inside V1's test, not a separate property.
  Testable: no (subsumed by V1)

2.8 batchStatusAfter transition table.
  Thoughts: small closed function over an enum × boolean; a property ("for all batchStatus and allSettled, the result matches the table") is a reasonable PBT target distinct from V1 (V1 is about records, this is about batches). Could be its own property but the ticket only names V1–V4 and batch-status behavior is exercised through the service-level integration tests (R8.3/R8.4) with concrete examples, not a core property. Decision: keep as unit tests (4 cases), not a 5th property, since the ticket fixes V1–V4 as the closed set.
  Testable: yes - example (not added as a 5th core property; ticket scope is V1-V4)

5.1 token approve → token_cannot_approve.
  Thoughts: for all token actors requesting approve, regardless of other fields, refused. This is a specific slice of "four-eyes/approval" behavior distinct from V3 (V3 is about the uploader under four-eyes); token refusal is unconditional. Could stand alone, but it's a one-line invariant inside decide() with no interesting input variation beyond actor.kind — covered well by a handful of examples (any status, any batch) rather than 1000 random runs. 
  Testable: yes - example / edge-case (not promoted to a 5th property)

5.2–5.4, 5.7 token/session edit → provenance kind, resulting status.
  Thoughts: this is V4's core: for all edits (session or token), every changed/new field's provenance kind matches the actor kind exactly, and values are never shortened. The resulting status side (5.3/5.4 token → needs_review, 5.7 session → edited) is part of V1 (reachable-transitions) since it's just which edge was taken.
  Testable: yes - property (V4 for provenance; V1 for the resulting status)

5.5 ~~token edit from auto_approvable → illegal_transition.~~ Superseded by the M2-19 owner decision: token edit from auto_approvable → needs_review (R23.2).
  Thoughts: (superseded by the M2-19 owner decision: the move is now drawn, so this is no longer an undrawn move; it is a named example of the new edge.) Formerly: one concrete edge case of V1 (an undrawn move). Exercised as a V1 generated case (the generator can reach this combination) and also as a named unit test since it is the BL-01 gap.
  Testable: yes - edge-case (covered by V1's generator; also a named example test)

6.1, 6.3 four-eyes blocks uploader approve; never ok for uploader approve under four-eyes.
  Thoughts: exactly V3's statement.
  Testable: yes - property (V3)

6.4 four-eyes off allows uploader approve.
  Thoughts: the complementary direction of V3 — without it V3 could be trivially "satisfied" by a decide() that always refuses approve. Fold into V3 as a two-sided property (refused iff four-eyes on and actor is uploader and action is approve).
  Testable: yes - property (folded into V3)

7.1–7.3 edit reads full field list; unique/in-range (else invalid_fields); unchanged value keeps provenance.
  Thoughts: 7.2 (invalid_fields on duplicate/out-of-range) is a property about rejection; 7.3 (unchanged keeps provenance) is part of V4's provenance statement (the "unless changed" half).
  Testable: yes - property (7.3 folds into V4; 7.2 is a focused property, see below)

7.4–7.5 changed/new → human|external only; never trimmed/truncated.
  Thoughts: V4, verbatim.
  Testable: yes - property (V4)

7.6–7.7 over-length → length.exceeded kept whole; out-of-charset → charset.outside kept whole.
  Thoughts: both are "value kept in full, finding attached" — the same shape as V4's "never shortened" clause, but with a concrete finding-code assertion. Natural to test as two edge-case-style properties nested under V4's umbrella statement, generated by lengths around 15/16/17, 34/35/36, 69/70/71 and charset-outside characters respectively.
  Testable: yes - property (part of V4; see Property V4 sub-clauses)

7.8–7.9 element-map overflow to AdrLine or element.unavailable_in_version.
  Thoughts: this exercises `place()`/`routeUnavailable`, which already has its own property coverage in `element-map.test.ts`'s domain; within decide.ts, it is value-for-value behavior conditioned on hybrid/overflow/fits — a real "for all edits whose element the version lacks" property, but distinct from V1-V4 as named by the ticket. Covered as integration-level examples (AC 7) and as a unit test on `editProposal`'s routing, not promoted to a 5th core property (the ticket fixes V1-V4).
  Testable: yes - example (AC 7, integration + core unit test; not a 5th property)

7.10 drop prior findings on edited/removed fields, carry over others.
  Thoughts: a bookkeeping invariant on the new Proposal's findings; testable as a property but orthogonal to V1-V4's statements. Covered by a core unit test (`decide.test.ts`) with concrete findings, since the ticket's four named properties do not include a "findings carry-over" property.
  Testable: yes - example (unit test, not promoted)

7.11 new Proposal built through buildProposal (rejects invalid provenance).
  Thoughts: by construction (editProposal always calls buildProposal and returns undefined -> invalid_fields if anything is rejected) — this is an implementation fact best shown by a unit test planting an invalid candidate, not a property with meaningful input variation beyond what V4 already covers.
  Testable: no (structural; covered incidentally by V4's existing-provenance assumption)

8.1–8.4 transactional apply; batch move rules.
  Thoughts: these are Review_Service/DB behavior (transactions, compare-and-set), not pure-core behavior; integration tests only (AC 2, 5, 8).
  Testable: no (integration, not PBT — I/O)

12.4, 12.6 bulk approve only auto_approvable; stale version → conflict.
  Thoughts: `bulkApproveVerdict` is a pure function with real input variation (status × version × actor × fourEyes × uploader) — a legitimate property, but it is a thin wrapper combining four-eyes (V3) and version (V2) logic already covered; the ticket's four named properties (V1-V4) are stated over `decide`, not `bulkApproveVerdict`. Treated as integration-level coverage (AC 3) plus a core unit test table for `bulkApproveVerdict`, not a 5th property.
  Testable: yes - example (AC 3, integration; core unit test table)

### Reflection on redundancy

- V1 (state machine) and the "batch_not_in_review" gate (2.3) are combined: V1's statement is "every resulting status is reached only through a drawn edge, under all the gates decide() enforces" — version and refusal gates are prerequisites checked before V1's transition logic runs, not separate properties, since a V1 test generates inputs across all gate outcomes and only asserts on the transition/status shape.
- V3 is stated two-sided (refused iff uploader+approve+fourEyes-on) rather than one-sided, so it cannot be trivially satisfied by a decide() that refuses everything.
- V4 is stated as one property with three clauses (provenance kind, no truncation, findings-on-overflow are a separate concern left to AC 7 integration tests) to avoid three near-duplicate properties that would all generate the same edit-field arbitrary and differ only in the assertion.
- 7.6/7.7 (length/charset findings) are written as explicit sub-clauses of V4 rather than separate properties 5 and 6, because the ticket fixes the set at V1–V4 and both are instances of "value kept in full; the system records a finding instead of shortening it."

### Property 1: V1 Record state reached only through a drawn edge

FOR ALL `DecideInput` values generated across record status, batch status, action, actor kind, four-eyes, proposal/version agreement and edit field lists, THE Decide_Function SHALL satisfy: whenever `decide(input).ok` is `true`, the pair `(input.record.status, result.status)` is either `input.record.status === result.status` is impossible to assert in general (every ok move changes status) — precisely, `(from, to) = (input.record.status, result.status)` is a member of `RECORD_EDGES` for the *effective* action (treating a token `edit` as targeting `needs_review`, and a session `edit` from `auto_approvable` as targeting `needs_review` too, per the M2-19 owner decision), and whenever `decide(input).ok` is `false` with `reason: "illegal_transition"`, no edge for `(input.record.status, action, actor.kind)` exists in `RECORD_EDGES`.

**Validates: Requirements 2.4, 2.5, 2.6, 3.1, 5.3, 5.4, 5.5, 5.7**

### Property 2: V2 Stale version changes nothing

FOR ALL `DecideInput` values whose `request.proposalVersion` differs from `input.record.version`, THE Decide_Function SHALL satisfy: the result is `{ok: false, reason: "version_conflict", currentVersion: input.record.version, currentStatus: input.record.status}`, with no status, no Decision and no Proposal returned.

**Validates: Requirements 2.2, 4.1**

### Property 3: V3 Four-eyes blocks exactly the uploader's approve

FOR ALL `DecideInput` values with `request.action === "approve"` and `actor.kind === "session"`, THE Decide_Function SHALL satisfy: `decide(input).ok === false && result.reason === "four_eyes"` if and only if `input.fourEyes === true && actor.id === input.batch.createdBy` (and the batch and version checks otherwise pass) — equivalently, with four-eyes on the uploader is never approved, and with four-eyes off or the actor not the uploader, `four_eyes` is never the refusal reason.

**Validates: Requirements 6.1, 6.3, 6.4**

### Property 4: V4 Edit provenance is exact and values are never shortened

FOR ALL `DecideInput` values with `request.action === "edit"` and a well-formed `request.fields` list, THE Decide_Function SHALL satisfy, for every field in the resulting Proposal: (a) if its `(element, index)` and value match the prior Proposal's field exactly, its provenance kind is unchanged; (b) otherwise its provenance kind is `"human"` naming `actor.id` when `actor.kind === "session"`, or `"external"` naming `actor.id` when `actor.kind === "token"`, and no other kind; (c) its `value` string is character-for-character identical to the requested value (never trimmed or truncated), with a `length.exceeded` finding attached when the value's length exceeds the element's limit, and a `charset.outside` finding attached when the value has a character outside `input.charset` (when `input.charset` is not null).

**Validates: Requirements 7.3, 7.4, 7.5, 7.6, 7.7**

## Property Test Plan

File: `packages/core/test/decide.property.test.ts`. Library: fast-check (already a dependency; `packages/core/test/arbitraries.ts` already exports `NUM_RUNS = Math.max(1000, ...)`, `addressLine`, `originalLines`, `element`, `elementRef`, `normalForm`, `lengthAroundLimit`, `word`). Each property is implemented as a **single** fast-check test whose name contains the property id (`V1`, `V2`, `V3`, `V4`). `numRuns: NUM_RUNS` (≥ 1000) on every test.

Domain arbitraries used (steering `specs.md`, reusing/extending `arbitraries.ts`):
- Address line text: `addressLine` already generates whitespace runs (3+), tabs, NBSP; extended here with `fc.oneof` over CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics code-point ranges, each passed through `normalForm` to yield both NFC and NFD.
- Lengths: `lengthAroundLimit(element)` already targets `max-1, max, max+1`; this ticket adds explicit cases at 15/16/17 (`BldgNb`/`PstCd` limit 16), 34/35/36 (`TwnNm`/`CtrySubDvsn` limit 35), and 69/70/71 (`StrtNm`/`AdrLine` limit 70).
- `recordStatus`, `batchStatus`, `reviewAction`, `actorKind`: `fc.constantFrom(...)` over the respective const arrays (`RECORD_STATES`, `BATCH_STATES`, `REVIEW_ACTIONS`, `["session","token"]`).
- `editFieldList`: generated from `elementRef` plus the length/charset arbitraries above, de-duplicated by `(element, index)` to produce both valid and (occasionally, for V1's `invalid_fields`-adjacent cases) duplicate-key lists.

Each property test plants one deliberately wrong implementation before being restored, and records the counterexample and seed fast-check reports (per `specs.md`: "a property that never failed proves nothing"):

- **V1** — planted bug: `targetStatus` returns `to` unconditionally, skipping the `canTransitionRecord` guard (i.e., `return to;` instead of `return canTransitionRecord(from, to) ? to : undefined;`). Expected failure: a generated input with `from: "pending"` (no decision edge is drawn from `pending`) and any action yields `ok: true` with a status that is not a drawn edge; fast-check shrinks to the minimal `(from: "pending", action: "approve", actorKind: "session")` case. The counterexample and the seed fast-check prints on failure are recorded in the test file's header comment once this run is captured during task execution.
- **V2** — planted bug: the version check reads `request.proposalVersion !== record.version + 1` (off-by-one) instead of `!== record.version`. Expected failure: any input where `proposalVersion === record.version` now wrongly refuses, and fast-check shrinks to `proposalVersion = record.version = 0`.
- **V3** — planted bug: the four-eyes check drops the `actor.id === batch.createdBy` comparison, becoming `if (input.fourEyes)` only. Expected failure: a second member (not the uploader) approving under four-eyes is wrongly refused `four_eyes`; shrinks to any non-uploader session actor with `fourEyes: true`.
- **V4** — planted bug: `editProposal` always stamps `{kind: "human", actorId: actor.id}` regardless of `actor.kind` (drops the token branch). Expected failure: a token edit's changed field gets `human` provenance instead of `external`; shrinks to a single-field token edit.

The exact counterexample values and the seed fast-check reports are captured in the test file as a comment above each test (`// planted bug counterexample: seed=<n>, counterexample=<path>`) when the task that adds the property is executed, per the task's acceptance step.

## Error Handling

- Every Refusal maps to a `Problem_Response` (`application/problem+json`): `{type: "about:blank", title, status, detail, ...extra}`. `version_conflict`/`illegal_transition`/`batch_not_in_review` add `currentVersion` and `currentStatus`; `four_eyes`/`token_cannot_approve` add nothing extra; `invalid_fields` adds nothing extra (422).
- A record id or batch id outside the path's workspace: `Review_Repository` methods return `undefined`/empty (workspace-scoped queries), and `Review_Routes` turns that into 404 before calling `decide()` — never a 403 or a leak of the record's existence.
- `records.applyDecision`'s compare-and-set matching zero rows (a race the `decide()` version check did not catch because another writer committed between the read and the write) rolls back the transaction and the route returns the same 409 `version_conflict` shape, re-reading the current `version`/`status` for the body (R8.5).
- Bulk approve: a thrown error inside the one transaction rolls back every item's write; the route returns 500 (no partial apply). A business-level per-item outcome (`conflict`/`forbidden`/`not_auto_approvable`) is not an error — it is a result entry, and the transaction commits normally with only the `"ok"` items changed.
- `Idempotency_Middleware` wraps the decision and bulk-approve POSTs (already applied to all POST/PUT/PATCH by `createApp`, no opt-out needed here): a repeated `Idempotency-Key` with the same body replays the stored response and appends no new Decision row; a reused key with a different body gets 422 from the middleware itself, before the route runs.

## Testing Strategy

### Unit tests (`packages/core/test/decide.test.ts`, extends existing core test conventions)
- `targetStatus` table: every `(from, action, actorKind)` combination named in R2.4–R2.6, R5.3–R5.5, R5.7, including the BL-01 gap case (`auto_approvable`, `edit`, `token`) → ~~`undefined`~~ `needs_review` (superseded by the M2-19 owner decision).
- `batchStatusAfter` table: the four `(current, allSettled)` cases (R2.8).
- `bulkApproveVerdict` table: `ok`, `conflict` (version mismatch), `forbidden` (token actor; uploader under four-eyes; `record === undefined`), `not_auto_approvable` (any other status).
- Findings carry-over (R7.10): an edit that changes one field keeps a prior finding targeting a different, unchanged field, and drops a prior finding targeting the changed field.
- Element-map overflow (R7.8/R7.9): one example with `adrLineOverflow: true` and room on the line (→ `AdrLine`), one with the line full or overflow disallowed (→ `element.unavailable_in_version`).
- Invalid fields (R7.2): duplicate `(element, index)` pair and an out-of-range index both → `invalid_fields`.

### Property tests (`packages/core/test/decide.property.test.ts`)
Properties V1–V4 as specified above, `numRuns` ≥ 1000, one test per property, planted-bug record as described.

### Integration tests (`apps/server/test/integration/review-api.test.ts`), per ticket AC 2–8

| AC | Test |
|---|---|
| AC 2 | Two concurrent `POST .../decisions` (two separate DB connections/clients) approving the same record at the same `proposalVersion`: assert exactly one 200 and one 409 `version_conflict`, exactly one new `decisions` row, `records.version` incremented by exactly 1. |
| AC 3 | Seed a batch of 500 synthetic records: 3 with a stale `proposalVersion`, 2 with ids from a second (foreign) workspace, 5 `needs_review` (not `auto_approvable`), the rest `auto_approvable`. One `POST .../bulk-approve` call with all 500 ids; assert the result array has exactly 3 `conflict`, 2 `forbidden`, 5 `not_auto_approvable`, 490 `ok`, and that only the 490 `ok` records are `approved` in the database afterward. |
| AC 4 | With `fourEyes: true`, the uploader's `POST .../decisions {action: "approve"}` returns 403 problem+json (`reason` implied by status); a second workspace member's approve on a different record of the same batch succeeds (200). Repeat with `fourEyes: false`: the uploader's approve succeeds. |
| AC 5 | Reopen an `approved` record: assert 200, status `needs_review`, two `decisions` rows exist for the record (the original approve and the reopen), and if the batch was `reviewed` it is now `ready_for_review`. |
| AC 6 | Two `POST .../decisions` with the same `Idempotency-Key` and body: assert the second response is byte-identical to the first (replayed header present) and exactly one `decisions` row exists. |
| AC 7 | (a) `POST .../decisions {action: "edit", fields: [...71-char StrtNm...]}` → 200, the returned proposal has a `length.exceeded` finding targeting `StrtNm`, and the field's stored value is the full 71-character string (never truncated). (b) On a `pain.001.001.03` batch, hybrid form, pack with `adrLineOverflow: true`, an edit placing a value into `BldgNm` (absent from PostalAddress6) → the value appears as the next `AdrLine`, no `element.unavailable_in_version` finding; with `adrLineOverflow: false` or no room on the line → the value stays on `BldgNm` with an `element.unavailable_in_version` finding. |
| AC 8 | 200 sequential `POST .../decisions` calls against a 500-record batch on the local stack; the test measures and prints the p95 latency, asserting it is ≤ 300 ms. |

Additionally, **P-TOK-3 over HTTP** (R14.2, R14.3):
- A token holding only `batches:read_summary` calls all four review routes (`GET .../records`, `GET .../records/{id}`, `POST .../decisions`, `POST .../bulk-approve`): every one returns 403 problem+json.
- A token holding `records:edit` calls `POST .../records/{recordId}/decisions` with `{action: "edit", fields: [...]}`: 200, the stored field's provenance is `{kind: "external", tokenId: <token id>}`, and the record's status is `needs_review` afterward.

### Authz matrix test (`apps/server/test/integration/authz-matrix.int.test.ts`, extended)
Four new rows covered: both GET routes reachable by a reviewer with `records:read` token and refused to a token lacking it; the decision route reachable by a reviewer with `records:edit` and refused to any other token; the bulk-approve route reachable by a reviewer in a session and refused (403) to any bearer token, per R13.1–R13.3 and R14.4.

### OpenAPI contract
`apps/server/test/openapi.contract.test.ts`'s snapshot is regenerated to include the four new routes, their request/response schemas (including the `currentVersion`/`currentStatus` 409 extension and the bulk-approve per-item `reason` enum), per R13.6.

## As-built notes (M2-17, Claude Code review)

- **Audit events.** One audit event per decision (`decision.recorded`, subject `record:<uuid>`) and one per bulk approve (`decision.bulk_approved`, subject `batch:<uuid>`). The batch's move is not a separate event: its data carries `batchFrom` and `batchTo`, so a decision that settles the last record still writes exactly one row (the audit test checks one row per action). `batch.reviewed` and `batch.reopened` were dropped; `record` was added to the audit subject kinds.
- **Data hashed** (never stored): decision `{batchId, decisionId, proposalId, action, from, to, version, batchFrom, batchTo}`; bulk `{approved: record ids, ok, conflict, forbidden, notAutoApprovable, batchFrom, batchTo}`.
- **Refusal order in `decide`:** `batch_not_in_review`, then `token_cannot_approve` and `four_eyes` (approve only), then `version_conflict`, then `illegal_transition`, then `invalid_fields`. R2 lists the checks without an order; every refusal changes nothing, so V2 holds in any order.
- **Edit Proposal.** The edit writes a new `proposals` row with the same pack ref, `confidence` and `classification` null, and `risk` carried from the previous Proposal (the queue order stays stable). The Decision's `proposal_id` is that new row; for approve, unknown and reopen it is the current Proposal. Bulk Decisions point at each record's latest Proposal.
- **Locks.** A decision locks the batch row, then the record row (`FOR UPDATE`), the same order as bulk approve (batch, then its records in id order), so the two never deadlock; the second of two concurrent approves waits, reads the bumped version and answers 409.
- **Bulk duplicates.** The same id twice in one bulk request: the first is `ok`, the second `conflict`.
- **No migration.** `decisions`, `proposals.risk` and the indexes `proposals_record_created_idx` and `records_batch_status_idx` serve every query; AC 8 measured p95 31.3 ms on the local stack.
- **Paths** follow the repo's convention (role routes live under `/api/v1/workspaces/{id}`), not the ticket's shorthand `/api/batches/...`.


## M2-18 design: review grid (UI)

Written by Claude Code (the Kiro turn was refused by the permission check; see `docs/kiro-usage.md`). Screen spec: `docs/design/screens/review-queue.md`.

- **Files.** Route `apps/web/src/routes/batches/$batchId/review.tsx` (data, keyboard, decisions, states); `apps/web/src/components/review/` holds `ReviewRow.tsx` (row, compact proposal, expanded region), `BulkDialog.tsx`, `HelpDialog.tsx`, `FilterChips.tsx`, `ProvenanceBadge.tsx`, `model.ts` (pure helpers) and `useWindowedRows.ts`.
- **Windowing without a dependency.** The ticket names `@tanstack/react-virtual` (latest 3.14.31 on the registry, published 2026-11-30). The worker did not hold the `package-lock.json` resource, so `useWindowedRows` implements the same shape (count, getKey, estimateSize, overscan, getScrollElement, measureElement, scrollToIndex, items, totalSize): prefix sums over measured heights (ResizeObserver), binary search for the window, the focused row always kept. Swapping in TanStack Virtual is a local change in the route; the deviation is for the manager to confirm.
- **Per-row reads.** The list API has no fields or findings, so rendered rows read `GET …/records/{id}` through `useQueries`, key `["review-record", ws, id, version]`, with a module-level limiter of six. A decision answer seeds the new version's key.
- **Optimistic approve.** `setQueryData` patches the row in the infinite query (no reordering); the previous `{status, version}` is restored on failure. 409 bodies keep `currentVersion` and `currentStatus` (`toProblem` extended). A `four_eyes` 403 disables approve for the session.
- **Bulk.** The eligible list is frozen when sending starts; each chunk carries its own Idempotency-Key, reused by "Try the remaining records again".
- **Keyboard scope.** One `onKeyDown` on the page root; events from text fields and dialogs are ignored.
- **Confidence bands.** High ≥ 0.8 (the confidence table's default threshold), Medium ≥ 0.5, Low below, Not scored for null: an ordinal grouping, not accuracy.
- **Return from record detail (M2-19).** The focused row id, selection, expanded rows and scroll position are kept in memory per batch and filter and restored on return.

### Kiro review notes (M2-18 design)

Reviewed and revised by Kiro (spec mode), 2026-12-02.

- **Requirement coverage.** The design covers R15 to R22. New since the first draft: R16.2 and R16.3 (one `onKeyDown` ignores Text_Field and dialog targets), R17.7 to R17.11, R18.8 and R18.9 (chunk failure, disabled Esc and Cancel), R21.4 and R21.5 (row read failure, 429 retry in `apps/web/src/lib/api.ts` with at most 5 tries and 1 to 60 s).
- **No properties.** M2-18 is UI. Its acceptance criteria are Playwright examples (`review-grid.spec.ts`), so no fast-check property is added. Bulk chunking (R18.5) and the filter split (R15.4) are pure helpers in `model.ts` and keep example unit tests.
- **Deviation record.** The dependency-free Windowing_Hook replaces `@tanstack/react-virtual`. The BL-01 entry for the manager is not yet in `.github/plan/BL-01-backlog.md` (task 15.2).
- **Four-eyes.** The grid learns it only from the first 403 `four_eyes` answer (R17.8).


## M2-19 design: record detail

Covers R23 to R31. Screen spec: `docs/design/screens/record-detail.md`. Ticket: `.github/plan/M2-19-record-detail.md`.

### State-machine edge (R23)

The edge `auto_approvable -> needs_review` is drawn in `RECORD_EDGES` (`packages/core/src/state/record.ts`) and in `docs/architecture.md` §2. `targetStatus` rows that change:

| from | action | actor | before | now |
|---|---|---|---|---|
| `auto_approvable` | `edit` | session | `edited` | `needs_review`, provenance `human` |
| `auto_approvable` | `edit` | token (`records:edit`) | `undefined` (`illegal_transition`) | `needs_review`, provenance `external` |
| `needs_review` | `edit` | session | `edited` | `edited` (unchanged) |
| `needs_review` | `edit` | token | `needs_review` | `needs_review` (unchanged) |

Never-invent and append-only Decisions are unchanged: values are stored whole with `human` or `external` provenance, the edit appends one Decision, earlier Decisions stay, and R8.1 applies as before. V1 treats the new edge as drawn; no other new edge is reachable. The V1 and `targetStatus` tests gain these rows (no new property).

### Record_Context contract (R24)

`GET /api/v1/workspaces/{id}/records/{recordId}` keeps every existing field and adds:

```ts
context: {
  form: "structured" | "hybrid";
  messageVersion: string | null;            // null when the batch has no pain.001 version
  pack: { id: string; version: string };
  charset: { id: string; characters: string } | null;
  adrLineOverflow: boolean;
  elements: { element: string; max: number; maxOccurs: number }[];  // XSD order
}
```

The route computes it from core `ELEMENT_MAP` for the batch's message version (all elements allowed for the form when `messageVersion` is null), the pack, its charset and the Placement_Pack. The web app imports neither `packages/core` nor zod, and no dependency is added; Live_Validation reads only this object. The OpenAPI schema and the route's response type gain the field as optional-additive.

### Highlight function and D1 (R26)

`apps/web/src/lib/highlight.ts` exports pure `sourceSpan(provenance)`, `highlightRanges(originalLines, span): { line, start, end }[]` and `highlightOf(originalLines, provenance)` (no DOM, network or clock). `span` uses its span, `transform` and `dataset` their `source`, `inferred` its `from.span`; every other kind has none (empty list). As built (Claude Code review of this section): core defines the offsets on `nfc(lines.join("\n"))` (`recordInput` + `proposeField`), so the ruler shows the NFC lines and the function returns one range per line the span touches, never the `\n` separators. A span that crosses a line break therefore yields two ranges.

**Property D1** (ticket ID kept): FOR ALL generated proposals and FOR ANY field with provenance `span` or `transform`, THE Highlight_Function SHALL return a range in the original lines equal to the field's source offsets (same line, start, end), and `originalLines[line].slice(start, end)` SHALL equal the span text.

**Validates: R26.3, R26.5, R26.6**

- Test: ONE fast-check test in `apps/web/src/lib/highlight.property.test.ts`, name containing `D1`, `numRuns: 1000` (ticket minimum).
- Arbitraries: domain arbitraries per the specs steering, not bare `fc.string()`. Address lines with whitespace runs (3 or more), tabs and non-breaking spaces; letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics; NFC and NFD forms; line lengths around 15/16/17, 34/35/36 and 69/70/71. The proposal's span offsets are drawn from positions in the generated lines; transform fields draw the source span of their input.
- Planted bug (as built): offsets counted on the lines without their `\n` separators, so every range after the first line slides by one per line. (The originally drafted bug, "offsets from the NFC copy", is not a bug: the NFC text is the reference core verifies spans against.) Counterexample: lines `["", "AAAA…" (69 x A)]`, span `{start: 0, end: 1}` (the separator, which must highlight nothing): the bug highlights the first `A`. Seed: `1919`, caught after 1 run. The real code is unchanged (the bug is a wrapper in the test, R26.7).

### Components (`apps/web/src/components/record/`)

Route `apps/web/src/routes/batches/$batchId/records/$recordId.tsx` owns data (`useQuery` on the record, `useMutation` for decisions), the single `onKeyDown` (ignores Text_Field and dialog targets, R28.6), search params and states. Components:

- `RecordHeader.tsx`: status, scope line "checked against `<pack>@<version>`", form, previous/next, actions.
- `OriginalLines.tsx`: read-only lines, `dir="auto"`, length per line, highlight from `highlightRange`, focusable spans.
- `FieldTable.tsx` / `FieldRow.tsx`: captioned table, one row per context element, value, provenance, reason, inline input in edit mode.
- `ProvenanceDetail.tsx`: per-kind detail (span, LLM label, transform and version, dataset and licence, inferred rule, actor and time, empty reason).
- `FindingsList.tsx`, `HistoryList.tsx` (oldest first; actor "you", "a reviewer" or "an API token"), `ConflictPanel.tsx`, `UnknownDialog.tsx`, `ReopenDialog.tsx`, `RecordStates.tsx` (loading, error, 404, empty).
- `model.ts`: pure helpers (live validation from the context, actor label, previous/next from filter), example unit tests.

### Behaviour

- **Edit mode** is ONE `edit` Decision: all inputs, full Field_List, `proposalVersion` = record `version`. `Ctrl+Enter` saves, `Esc` discards. On a decided record (`approved`, `edited`, `unknown`) Reopen is offered first and Edit is not.
- **Live validation** from the context: length against `max`, characters against `charset.characters`, element availability. Over-length values stay whole in the input and show `length.exceeded` with both numbers; the save sends them whole and the API stores them with that finding. The UI never trims or replaces a value. No input for an element missing from the context; with `adrLineOverflow` and form hybrid the value routes to an `AdrLine` input with a note.
- **Actors** appear only as "you", "a reviewer" or "an API token".
- **Previous/next** (`]`, `[`) follow the Review_Grid filter, carried as search params; closing returns focus to the grid row.
- **Errors**: 409 shows the Conflict_Panel with both versions and "Load the latest version"; other save failures keep typed values and retry with the same `Idempotency-Key`; 403 `four_eyes` disables Approve only.

### E2E plan (`apps/web/e2e/record-detail.spec.ts`, seeded synthetic records: Japanese, Indian, German, one with an empty mandatory element)

| AC | Test |
|---|---|
| AC1 | `npx vitest run apps/web/src/lib/highlight.property.test.ts` (D1, 1,000 runs) |
| AC2 | Open each seeded record; assert provenance label per row, highlighted span text on focus, dataset citation, and "not found in the input; not guessed" on the empty field |
| AC3 | Edit `StrtNm` to 71 characters; assert `length.exceeded`, the save request body and API response carry all 71, and the input and row still show 71 |
| AC4 | On a pain.001.001.03 batch, `Flr` has no input, or routes to `AdrLine` when `adrLineOverflow` and hybrid |
| AC5 | Two contexts: save with a stale version; Conflict_Panel shows both versions; "Load the latest version" rereads |
| AC6 | Keyboard only: `[`/`]` move, `Esc` cancels, `Ctrl+Enter` saves, focus returns to the grid row on close |
| AC7 | axe at 375/768/1440, light and dark, in view, edit and error states: zero WCAG 2.2 AA violations |
| AC8 | `no-literal-strings` and `copy-sync.test.ts`; `! grep -rniE "will (accept\|reject)" apps/web/src` |
| AC9 | Screenshots at 375/768/1440, light and dark, all states, for `ui-reviewer` (PASS) |

### Testing strategy

One property (D1), one fast-check test. Everything else is example-based: `model.ts` unit tests, the extended `decide` and `targetStatus` tests, a server integration test for `context`, and the e2e above. The UI itself is not property-tested.
