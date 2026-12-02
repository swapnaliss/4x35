# Implementation Plan: Payment File Link (M2-20)

## Overview

Ticket M2-20 links each payment-file party to a master-list record by account key plus normalised name (ADR 0022). The language is TypeScript (strict, ESM, Node 24), as in the design. The work runs in nine groups, in this order: open points, core and properties L1 to L4, ingest account capture, migration `0011` with the workspace-scoped repository and purge, the `linking.link` job, routes with audit and the authorization matrix, integration tests, the Links screen with Playwright, and the Kiro usage log row.

Points the tasks carry over from `design.md` and the workspace rules:

- `packages/core/src/linking/{index,legal-forms,normalise-name,match}.ts` already exist and are untracked. Task 2.1 verifies and completes them against the design. It does not rewrite them from scratch.
- Task 1 resolves the Open points in `design.md` with the user. The tasks that depend on the answers are 4.1 (run statuses), 6.2 (list response fields), 7.3 (fixtures) and 8.1 and 8.2 (screen). They must not start before task 1 is done.
- Hot files, one ticket at a time: `packages/db/src/schema/*` and `drizzle/` migrations (task 4.1 only), `package-lock.json` (no task here adds a dependency; if one is needed, coordinate first), `packages/core/src/provenance.ts` and `packages/rulepacks/schema.ts` (not touched).
- Tasks that write the same file sit in different waves. `design.md` is edited by tasks 1, 2.3, 2.5, 2.7, 2.9 and 6.4 and the Property tests share two test files, so those tasks are serialised.
- Every test uses synthetic data only. Property tests use the domain arbitraries from `packages/core/test/linking/arbitraries.ts`, never bare `fc.string()`, and `numRuns` of at least 1000.
- Each property task records one planted-bug counterexample and seed in the "Planted bugs" table of `design.md` and in a comment above the test, then restores the real code and re-runs green.
- Optional sub-tasks are marked `*` and may be skipped for a faster MVP. Property tasks and the integration tests required by the ticket's acceptance criteria are not optional.

## Tasks

- [ ] 1. Resolve the design Open points with the user (M2-20)
  - Ask the user, with the `user_input` tool, each question in the `## Open points` section of `design.md`: run statuses (`queued | done` only, or add `running` and `failed` with a retry path), the extra List response fields and ordering the screen needs (API or client side), the master-list picker data source, and fixture ownership (M2-24 or fixtures committed under `fixtures/linking/`).
  - Write each answer into `design.md` under the Open points section as a decision. If an answer changes a requirement, update `requirements.md` and ask the user before continuing.
  - Do not start tasks 4.1, 6.2, 7.3, 8.1 or 8.2 until this task is done.
  - _Requirements: R7.1, R10.2, R10.3, R13.2, R15.1_

- [ ] 2. Core linking functions and properties L1 to L4 (M2-20)
  - [ ] 2.1 Verify and complete `packages/core/src/linking/*` against the design (M2-20)
    - Read `legal-forms.ts`, `normalise-name.ts`, `match.ts` and `index.ts`. Compare them with the Core section of `design.md`: `LEGAL_FORMS_VERSION = "1"`, `LEGAL_FORMS`, `isLegalForm`, `normaliseName`, `isValidIban`, `accountKey`, `matchKey`, `linkParties`, `APPLICABLE_STATES`, `isApplicable`, `LINKABLE_ROLES`, `linkScope`, `maskAccount`.
    - Fix every gap: NFC, full case fold with final sigma, `\p{P}` removal, whitespace collapse, whole-token legal-form removal with the keep-all fallback, `null` for blank input, a valid IBAN in the other-id field reported as `IBAN:`, `none` for a missing key, sorted and de-duplicated `candidateIds`, order independence.
    - Keep the module free of framework, SDK, DB and I/O imports. Export the module from the `packages/core` index if it is not exported yet.
    - Check that the file set is tracked by the ticket: do not delete or move the untracked files.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R3.1, R3.2, R3.3, R3.4, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R5.1, R5.4, R5.5_

  - [ ]* 2.2 Write core unit tests for the linking functions (M2-20)
    - Create `packages/core/test/linking/match.test.ts`: `isValidIban` and `accountKey` tables (valid and invalid IBAN in each field, blank fields), `linkScope` (empty input, a subset, unknown roles mixed with known ones), `maskAccount` (short values, internal whitespace, both blank).
    - Create `packages/core/test/linking/normalise-name.test.ts`: null and blank input return `null`, a Greek final-sigma example, an all-legal-form name stays non-empty.
    - _Requirements: R2.4, R2.5, R3.1, R3.2, R3.3, R3.4, R5.4, R5.5_

  - [ ] 2.3 Add the linking domain arbitraries (M2-20)
    - Create `packages/core/test/linking/arbitraries.ts`, extending `packages/core/test/arbitraries.ts`: `scriptText` (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD), `whitespaceRun` (runs of 3 or more, tabs, NBSP), `legalFormToken`, `nameAroundLegalForms`, `ibanLike` (valid with computed check digits, and one-digit-mutated invalid), `accountInput`, `linkPartyArb`, `linkMasterArb` (0 to 12 entries, duplicate keys across ids, null accounts and names).
    - Include name lengths around 15, 16, 17; 34, 35, 36; 69, 70, 71 code points.
    - Export `NUM_RUNS` from the existing arbitraries module and reuse it (at least 1000).
    - _Requirements: R14.1, R14.2, R14.3, R14.4_

  - [ ] 2.4 Write the L1 property test, P1 (M2-20)
    - Create `packages/core/test/linking/match.property.test.ts` with a header comment and one test named `L1 P1 matched only when exactly one master shares the key`.
    - Assert against a brute-force oracle: `matched` with that id iff exactly one master has the same non-null `matchKey`; `ambiguous` with the sorted, de-duplicated id set iff two or more; `none` iff zero or the party's key is null.
    - Use `numRuns: NUM_RUNS`.
    - **Validates: P1 (L1)**
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R14.1_

  - [ ] 2.5 Record the L1 planted bugs (M2-20)
    - Plant bug 1: `linkParties` buckets by `accountKey` alone, ignoring the name. Run L1, record the counterexample and seed in the Planted bugs table of `design.md` and as `// planted bug counterexample: seed=<n>, counterexample=<path>` above the test, then restore the real code.
    - Plant bug 2: a multi-hit bucket returns `matched` with the first id. Record its counterexample and seed the same way, then restore the real code and re-run green.
    - **Validates: P1 (L1)**
    - _Requirements: R1.4, R14.1_

  - [ ] 2.6 Write the L2 property test, P2 (M2-20)
    - Add one test named `L2 P2 only approved or edited is applicable` to `packages/core/test/linking/match.property.test.ts`.
    - Draw statuses from `RECORD_STATES` and from arbitrary non-status strings. Assert `isApplicable` is true iff the status is `approved` or `edited`, and that a link's applied flag is true only for a `matched` link whose master status is accepted (always false for `ambiguous` and `none`).
    - Use `numRuns: NUM_RUNS`.
    - **Validates: P2 (L2)**
    - _Requirements: R5.1, R5.2, R5.3, R14.2_

  - [ ] 2.7 Record the L2 planted bug (M2-20)
    - Plant the bug: `isApplicable` accepts every status except `unknown` (so `needs_review` is applicable). Run L2, record the counterexample and seed in `design.md` and above the test, then restore the real code and re-run green.
    - **Validates: P2 (L2)**
    - _Requirements: R1.4, R14.2_

  - [ ] 2.8 Write the L3 property test, P3 (M2-20)
    - Create `packages/core/test/linking/normalise-name.property.test.ts` with one test named `L3 P3 normalisation idempotent and insensitive to case, NFC and whitespace`.
    - Assert idempotence, equal output for inputs that differ only in case, NFC versus NFD, or whitespace run length, and a non-null non-empty result for a name made only of legal-form tokens.
    - Use `numRuns: NUM_RUNS`.
    - **Validates: P3 (L3)**
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R14.3_

  - [ ] 2.9 Record the L3 planted bug (M2-20)
    - Plant the bug: `normaliseName` uses `toLowerCase()` only and skips the second NFC pass and the final-sigma mapping. Run L3, record the counterexample and seed in `design.md` and above the test, then restore the real code and re-run green.
    - **Validates: P3 (L3)**
    - _Requirements: R1.4, R14.3_

  - [ ] 2.10 Write the L4 property test, P4 (M2-20)
    - Add one test named `L4 P4 linking deterministic and order independent` to `packages/core/test/linking/match.property.test.ts`.
    - Assert that two runs on the same inputs, and a run after shuffling `parties` and `masters` independently, give the same `{status, masterRecordId, candidateIds}` per `partyId`.
    - Use `numRuns: NUM_RUNS`.
    - **Validates: P4 (L4)**
    - _Requirements: R4.6, R14.4_

  - [ ] 2.11 Record the L4 planted bug (M2-20)
    - Plant the bug: build `candidateIds` without the final `.sort()`. Run L4, record the counterexample and seed in `design.md` and above the test, then restore the real code and re-run green.
    - **Validates: P4 (L4)**
    - _Requirements: R1.4, R14.4_

- [ ] 3. Ingest account capture (M2-20)
  - [ ] 3.1 Capture the account for master CSV and XLSX rows (M2-20)
    - In `packages/formats/src/csv/extract.ts` and the XLSX path (`packages/formats/src/xlsx/`), copy the mapped `iban` or `account` cell into `location.account {iban, other}` of the `cell` location. Keep the `RecordLocationSchema` in `packages/core/src/entities/record.ts` as it is (it already carries the field).
    - Where no column map is stored, use the header `iban` or `account` in auto detection (`apps/server/src/modules/ingest/mapping/detect.ts`, `confirm.ts`).
    - _Requirements: R6.1, R6.2_

  - [ ] 3.2 Capture the account for MT101 parties (M2-20)
    - In `packages/formats/src/mt101/read.ts` and `types.ts`, store the account (the first account line minus the leading `/`) as `location.account` of the `mt` location, and `null` when absent. Leave the pain.001 `location.account {iban, other, bic}` in `packages/formats/src/pain001/read.ts` unchanged.
    - Do not change the MT101 writer or the byte-splice paths.
    - _Requirements: R6.3, R6.4_

  - [ ]* 3.3 Write ingest unit tests for account capture (M2-20)
    - Extend `packages/formats/src/csv/extract.test.ts`, the XLSX parse tests and `packages/formats/src/mt101/read.test.ts`: mapped and auto-detected `iban` and `account` columns, a row with no account, MT101 with and without an account line, and pain.001 unchanged.
    - Extend `apps/server/test/integration/ingest-csv.test.ts`, `ingest-xlsx.test.ts` and `ingest-mt101.test.ts` to assert `location.account` on stored records.
    - _Requirements: R6.1, R6.2, R6.3, R6.4_

- [ ] 4. Migration 0011, workspace-scoped repository and purge (M2-20)
  - [ ] 4.1 Add migration 0011 and the linking schema (M2-20)
    - Hot files: `packages/db/src/schema/*` and the `drizzle/` migrations. Confirm no other ticket is editing them before starting. Start only after task 1 is done, because the answer on run statuses may change the `link_runs.status` check.
    - Create `packages/db/src/schema/linking.ts` per the Data Models section: `link_runs` (all columns, CHECK `queued | done`, CHECK `chunks >= 0`, unique `(payment_batch_id, master_batch_id)`), the new `payment_file_links` columns (`run_id`, `party_record_id`, `candidate_ids`, `resolution`, `resolved_by`, `resolved_actor_kind`, `resolved_at`) with their CHECKs, and the unique index `(run_id, party_record_id)`.
    - Generate the migration `0011_*` with drizzle-kit, grant `fourx35_app` SELECT, INSERT, UPDATE and DELETE on `link_runs` and no TRUNCATE, and update the schema barrel export and the migration snapshot.
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5_

  - [ ] 4.2 Add the workspace-scoped linking repository methods (M2-20)
    - In `packages/db/src/repo/workspace.ts` (`forWorkspace(...)`) add `linkRuns.insert`, `getByPair`, `get`, `markChunkDone` (compare-and-set on `done_chunks`), `markDone` (compare-and-set on `status = 'queued'`), and `links.insertMany` (`ON CONFLICT (run_id, party_record_id) DO NOTHING`), `listByRun` (with the `status` filter), `get`, `resolve` (compare-and-set on `resolution IS NULL`) and `counts` (`matched`, `ambiguous`, `none`, `notApplied`, using the shared applicable-status constant re-exported from `@4x35/core`).
    - Create `apps/server/src/modules/linking/repository.ts` as the thin module over these methods. Every query goes through `forWorkspace(...)`. No bare table read.
    - _Requirements: R5.2, R7.4, R8.3, R10.6, R11.1, R12.4_

  - [ ] 4.3 Extend the purge to delete link runs and links (M2-20)
    - In `packages/db/src/repo/retention.ts` extend `deletePaymentFileLinks` to also match rows through `run_id`, add `deleteLinkRuns(batchId)` (where `payment_batch_id = batchId OR master_batch_id = batchId`), and call it before `deletePaymentFileLinks` in the existing per-batch sequence in `purge-job.ts`.
    - Add `linkRuns: number` to `PurgeCounts` in `packages/core/src/retention/cascade.ts` and update its callers and tests.
    - _Requirements: R7.6_

  - [ ]* 4.4 Write schema and repository tests (M2-20)
    - Create `packages/db/test/schema/linking.test.ts` (or extend the existing migration test): a duplicate `(payment_batch_id, master_batch_id)` is rejected, a duplicate `(run_id, party_record_id)` is rejected, the CHECKs reject bad values, `fourx35_app` has no TRUNCATE on `link_runs`.
    - Test `markChunkDone` and `markDone` return no change on a second call, and `links.resolve` changes nothing when `resolution` is already set.
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R8.7, R11.6_

- [ ] 5. The linking.link job (M2-20)
  - [ ] 5.1 Implement the `linking.link` job (M2-20)
    - Create `apps/server/src/modules/linking/job.ts` with `LINK_JOB = "linking.link"`, `LINK_STEP = "link"`, the `LinkChunk` zod payload `{workspaceId, runId, partyRecordIds (1 to 200)}`, and the handler, registered through `defineJob` in `apps/server/src/jobs/registry.ts` and keyed `(paymentBatchId, packRef, "link", chunk)`.
    - Handler: lock the `link_runs` row and return early if it is not `queued`; load the parties and the master batch records; call `linkParties`; store `match_key` as the SHA-256 of the match key and neither plaintext value; `insertMany` with `ON CONFLICT DO NOTHING`; `markChunkDone`; when all chunks are done, `markDone`, then write `payment_file.linked` (run id, master batch id, counts) in the same transaction. Only the transaction that flips `queued` to `done` writes the audit event.
    - Apply the outcome of task 1 on `PaymentFileLinked` (the audit row stands in for the event unless the user decided otherwise).
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7_

  - [ ]* 5.2 Write job integration tests (M2-20)
    - Create `apps/server/test/integration/linking-job.test.ts`: 201 ids make 2 chunks, a re-run of a done chunk changes no row and writes no second audit event, all chunks done gives status `done` and exactly one `payment_file.linked` row with correct counts, `match_key` is a hash and no account or name is stored.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.7_

- [ ] 6. Routes, audit and authorization matrix (M2-20)
  - [ ] 6.1 Implement the Start endpoint (M2-20)
    - Create `apps/server/src/modules/linking/routes.ts` and mount it in the server app. `POST /api/v1/workspaces/{id}/batches/{batchId}/links` with body `{masterBatchId}`: 404 for another workspace, 422 for a wrong batch kind, 409 for a payment batch not yet parsed; an existing run returns 200 and enqueues nothing; otherwise one transaction inserts the run, enqueues the jobs through `fanOut` for the `linkScope` roles, writes `links.requested` and returns 202. On a unique violation, re-read the pair and return 200.
    - Use problem+json for every refusal, the existing CSRF check on the session path and the Idempotency_Middleware.
    - _Requirements: R8.1, R9.1, R9.2, R9.3, R9.4, R9.5, R9.6, R9.7_

  - [ ] 6.2 Implement the List endpoint (M2-20)
    - `GET /api/v1/workspaces/{id}/batches/{batchId}/links?status=` returns `{run | null, counts, items}` with per-item `{id, status, partyRole, partyName, maskedAccount, applied, resolution, candidates}` and per-candidate `{recordId, name, maskedAccount, recordStatus, proposedLines | null}`. Mask every account with `maskAccount`. Filter by `status`. Count `notApplied`. Compute `applied` with `isApplicable`. 404 for another workspace.
    - Add any extra fields or ordering that task 1 decided belong to the API. Start only after task 1 is done.
    - _Requirements: R5.2, R5.3, R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7_

  - [ ] 6.3 Implement the Resolve endpoint (M2-20)
    - `POST /api/v1/workspaces/{id}/links/{linkId}/resolve` with body `{masterRecordId: string | null}`: 404 for another workspace, 409 for a `matched` link, 422 when the id is not a candidate, `keep_original` for null, same choice again returns 200 with no new audit event, a different choice returns 409 and leaves the resolution unchanged. Store actor id, actor kind and time and write `link.resolved` with subject `link:<id>`. CSRF on the session path; the Idempotency_Middleware replays the first response and appends no second audit event.
    - _Requirements: R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R11.7, R11.8, R11.9_

  - [ ] 6.4 Add the Authz_Matrix rows and update the OpenAPI document (M2-20)
    - In `apps/server/src/authz/matrix.ts` add: POST links `{access: "reviewer", workspace: true, token: "records:edit"}`, GET links `{access: "reviewer", workspace: true, token: "records:read"}`, POST resolve `{access: "reviewer", workspace: true, token: null}`.
    - Extend `apps/server/test/integration/authz-matrix.test.ts` to cover all three endpoints (reviewer and owner session, the token cells, no token on resolve, non-member 404). Regenerate the OpenAPI document if the repo commits one.
    - Record in `design.md` an "As-built notes (M2-20)" section with any deviation from the design.
    - _Requirements: R12.1, R12.2, R12.3, R12.5_

  - [ ]* 6.5 Write route integration tests (M2-20)
    - Create `apps/server/test/integration/linking.test.ts` covering each branch in the Integration tests table of `design.md`: Start (202, 200 replay, 404, 422, 409), CSRF and `Idempotency-Key` replay, List (no run, done run, `status` filter, `notApplied`, 404), Resolve (ambiguous, `none`, `matched` 409, invalid candidate 422, same choice 200 without a new audit event, different choice 409, CSRF, `Idempotency-Key`, 404).
    - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5, R9.6, R9.7, R10.1, R10.5, R10.6, R10.7, R11.1, R11.3, R11.4, R11.5, R11.6, R11.7, R11.8, R11.9_

- [ ] 7. Integration tests (M2-20)
  - [ ] 7.1 Test purge of link runs and links (M2-20)
    - Extend `apps/server/test/integration/purge.test.ts`: purging a payment batch removes its `link_runs` and `payment_file_links`, and purging a master batch referenced by a run does the same.
    - _Requirements: R7.6_

  - [ ] 7.2 Test that a `needs_review` master is matched but not applied (M2-20)
    - In `apps/server/test/integration/linking.test.ts`, link a party to a master record with status `needs_review` and assert `matched` with `applied: false` and `notApplied` of 1 (ticket AC 3, L2 integration check).
    - _Requirements: R5.2, R5.3, R10.6, R15.2_

  - [ ] 7.3 Test the demo counts 482 / 6 / 6 and the debtor `none` (M2-20)
    - Use the synthetic demo pain.001 under `fixtures/ingest/` and a synthetic master list. Use M2-24's fixtures if they have landed, otherwise commit equivalent synthetic fixtures under `fixtures/linking/` as decided in task 1. No real data.
    - Assert 482 matched, 6 ambiguous and 6 none for the creditors, and `none` for the debtor, through the Start and List endpoints after the job runs.
    - _Requirements: R15.1_

- [ ] 8. Links screen and Playwright (M2-20)
  - [ ] 8.1 Build the Links screen (M2-20)
    - Create `apps/web/src/routes/batches/$batchId/links.tsx` to `docs/design/screens/link-review.md`, using only the i18n keys of its Copy table in `apps/web/src/i18n/en.json` (run `apps/web/scripts/sync-copy.mjs`). Show the counts and the party list with masked accounts, the candidate list for an ambiguous party, and the designed loading, empty, error, partial and success states. Apply the answers of task 1 for the Start panel, the picker and any extra fields.
    - Register the route in the TanStack Router tree and add the query hooks for the three endpoints. Send a fresh `Idempotency-Key` on each resolve.
    - _Requirements: R13.1, R13.2, R13.3, R13.7_

  - [ ] 8.2 Add keyboard resolution to the Links screen (M2-20)
    - `j` and `k` move the selected party, `1` to `9` resolve the selected party to that candidate, `n` resolves it with `keep_original`. Keep focus order and visible focus rings, and announce results in a live region as the screen spec defines.
    - _Requirements: R13.4, R13.5, R13.6_

  - [ ] 8.3 Write the Playwright spec with axe and the keyboard-only path (M2-20)
    - Create `apps/web/e2e/links.spec.ts`: start a run, wait for completion, `j`/`k` navigation, resolve an ambiguous party with a digit key, resolve a no-match party with `n`, no pointer use. Cover the loading, empty and error states. Run axe against WCAG 2.2 AA (reuse the `gallery-a11y.spec.ts` harness) and assert zero violations.
    - _Requirements: R13.7, R13.8_

- [ ] 9. Kiro usage log (M2-20)
  - [ ] 9.1 Add the Kiro log row (M2-20)
    - Add a row to `docs/kiro-usage.md` for this spec: date, ticket M2-20, surface, what ran (create spec, run tasks), Kiro version, and credits used (from `/usage` before and after). Do not invent a credit number; use the measured values.
    - _Requirements: R1.2_

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Run the core, formats, db and server tests and `npm run lint`. Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R1.1, R1.3, R14.1, R14.2, R14.3, R14.4_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task references specific requirements for traceability.
- The `ui-reviewer` PASS on screenshots at 375, 768 and 1440 px, light and dark, all states (ticket AC 7) is an agent review gate outside this task list.
- Property tests validate the universal properties L1 to L4. Unit and integration tests validate the examples and boundaries.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2.1", "3.1", "3.2"] },
    { "id": 1, "tasks": ["2.2", "2.3", "3.3", "4.1"] },
    { "id": 2, "tasks": ["2.4", "2.8", "4.2"] },
    { "id": 3, "tasks": ["2.5", "4.3"] },
    { "id": 4, "tasks": ["2.6", "2.9", "4.4", "5.1"] },
    { "id": 5, "tasks": ["2.7", "5.2", "6.1"] },
    { "id": 6, "tasks": ["2.10", "6.2"] },
    { "id": 7, "tasks": ["2.11", "6.3"] },
    { "id": 8, "tasks": ["6.4"] },
    { "id": 9, "tasks": ["6.5", "7.1", "8.1"] },
    { "id": 10, "tasks": ["7.2", "8.2"] },
    { "id": 11, "tasks": ["7.3", "8.3"] },
    { "id": 12, "tasks": ["9.1"] },
    { "id": 13, "tasks": ["10"] }
  ]
}
```
