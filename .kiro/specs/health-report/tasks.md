# Implementation Plan: health-report (M1-07 thin slice, M2-16 full report)

## Overview

Part 1 is the M1-07 thin slice, kept as history (tasks 1 to 6). Part 2 is the M2-16 full report (tasks 7 to 21, Requirements 6 to 16). M2-16 has one property, H1 (P1 in design.md), so task 9 is the only property task. Every other task is an example, integration, Playwright or scan task. M2-16 tasks follow the data flow: structuring with the batch pack, pure summary and its property, Health_Service and route, authZ, settings, integration test, copy, components, route, end-to-end tests, wording scan, review gate, usage log.

## Tasks

### M1-07 thin slice (history)

- [ ] 1. Implement the Core_Minimal_Pack in `packages/core/src/rules/core-minimal.ts` (M1-07)
  - Pure `checkRecord` with `ctry.missing` and `twnnm.missing`, pack `core-minimal@0.1.0`, description "structural checks only; no bank rules"
  - Example tests in `packages/core/test/core-minimal.test.ts`
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5_

- [ ] 2. Implement the Report_Service in `apps/server/src/report/{routes,build}.ts` (M1-07)
  - Totals, pass and fail by Country_Group, failed count by check, header "checked against core-minimal@0.1.0"; 404 for an unknown batch
  - Examples in `apps/server/test/slice.int.test.ts` on `m1-slice-50.csv`
  - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5_

- [ ] 3. Classify the Report_Route in `apps/server/src/authz/matrix.ts` (M1-07)
  - Add the route; the matrix test passes
  - _Requirements: R5.1, R5.2, R5.3_

- [ ] 4. Build the Report_Screen in `apps/web/src/routes/health-report.tsx` (M1-07)
  - Header, totals, by-country and by-check tables; empty, loading and error states; `en.json` keys; keyboard paths; no bank accept or reject wording
  - _Requirements: R3.1, R3.2, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6_

- [ ] 5. Record the spec and Kiro usage for M1-07 health-report (M1-07)
  - Add the row to `docs/kiro-usage.md`
  - _Requirements: R2.4_

- [ ] 6. Final checkpoint (M1-07)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R2.1_

### M2-16 full report

- [ ] 7. Make the Structuring_Job use the Batch_Pack (M2-16, BL-01 7309124368)
  - In `apps/server/src/modules/structuring/structure.job.ts`, take the pipeline charset from the Batch_Pack
  - Evaluate the Batch_Pack findings with `form` set to the target form of the batch, and store the findings with the Proposal
  - Call `classify` with the required elements of the Batch_Pack, not a fixed list
  - For a `core-minimal` batch the behaviour stays as in M1-07; add no special case
  - Example tests with two packs, `core-minimal` and `cbpr-plus-generic`, in `apps/server/test/structure-batch-pack.test.ts`
  - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5_

- [ ] 8. Implement the pure Health_Summary in `apps/server/src/report/health-summary.ts` (M2-16)
  - Types `HealthRow`, `HealthTotals`, `HealthCountryRow`, `HealthSummary`; function `summariseHealth(rows)` grouping by country including `null`
  - No I/O, no framework import
  - Example tests in `apps/server/test/health-summary.test.ts`: one row per Review_Bucket value, the `null` country group, zero rows
  - _Requirements: R8.1, R8.2, R8.5, R16.1_

- [ ] 9. Add property test H1 for the Health_Summary (M2-16)
  - File `apps/server/test/health-summary.property.test.ts`, exactly one fast-check test whose name contains `H1`, for example `P1 H1: totals are consistent with the per-country breakdown`, with `numRuns: 500` (the ticket's number; use at least 500)
  - Domain arbitraries in `apps/server/test/arbitraries/health.ts`: `arbCountry` (ISO codes of the countries in scope plus `null`), `arbResultBefore`, `arbResultAfter`, `arbReviewBucket`, `arbHealthRow`, `arbHealthRows` (length 0 to 500). No bare `fc.string()`.
  - Planted bug: first run a deliberately wrong `summariseHealth` that either drops `country === null` rows from `byCountry` while counting them in `totals`, or counts `after: "pending"` rows into `after.fail`. Record the variant, the counterexample and the seed in this task, then restore the real code and re-run green.
  - Planted bug record: variant `<fill in>`, counterexample `<fill in>`, seed `<fill in>`
  - **Validates: P1**
  - _Requirements: R8.6, R16.2, R16.3, R16.4_

- [ ] 10. Implement the Health_Service, response schema and Health_Route (M2-16)
  - `apps/server/src/report/health-service.ts` with `getHealth`: one workspace-scoped query over records, latest Proposals and the batch; no structuring in the request
  - Before_Result from the Batch_Pack evaluated over the persisted original lines (pain.001 `lineElements` as structured fields, other lines as `AdrLine`, form derived from the elements); After_Result from persisted findings (`pass`, `fail`, `pending`); Failing_Finding means `reject` or `strip`
  - Review_Bucket mapping from `records.status`, country from the Proposal `Ctry` or `null`, `complete` and `progress`, `batch.failureReason`, `checkedAgainst`, `llm` (`optIn`, `canChange`), `topRules` (at most 10, sorted by `before` desc, `after` desc, `ruleId` asc)
  - Response schema and `GET /api/v1/workspaces/{id}/batches/{batchId}/health` declared with zod-openapi in `apps/server/src/modules/preflight/health-route.ts`; 404 Problem_Response for an absent or cross-workspace batch, 403 for a missing role or scope
  - Remove the M1-07 Report_Route and Report_Screen from the routing table in the same change
  - Example tests in `apps/server/test/health-service.test.ts`: Failing_Finding predicate (none, `reject`, `strip`, `warn` only, mixed), `lineElements` against CSV rows, `complete` for each batch status, `topRules` tie-breaks, one example per `records.status`
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.7, R6.8, R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8, R7.9, R7.10, R7.11, R7.12, R7.13, R7.14, R8.1, R8.2, R8.3, R8.4_

- [ ] 11. Classify the Health_Route in `apps/server/src/authz/matrix.ts` (M2-16)
  - Add the row: reviewer role, API token scope `batches:read_summary`, workspace-scoped; the authz-matrix test passes
  - Add an example for an API token with the scope receiving the Health_Response
  - _Requirements: R6.6, R6.8, R6.9, R6.10_

- [ ] 12. Enforce and audit the LLM opt-in on the Settings_Route (M2-16)
  - Check `PATCH /api/v1/workspaces/{id}/settings` (built by M2-14): a reviewer who is not an owner gets a 403 Problem_Response before any write; an owner's change writes an audit entry in the same transaction. Add only what M2-14 lacks.
  - Set `llm.canChange` from the owner role in the Health_Service
  - Example tests in `apps/server/test/settings-llm-optin.test.ts`
  - _Requirements: R12.5, R12.6, R12.7_

- [ ] 13. Add the Health_Route integration test (M2-16)
  - `apps/server/test/integration/health-report.test.ts` on a Seeded_Batch of 500 synthetic records (no real data)
  - Assert the full Health_Response shape and that H1 holds on the real response
  - Authorization cases: reviewer 200, below reviewer 403, token with scope 200, token without scope 403, cross-workspace 404, absent batch 404
  - LLM opt-in cases: owner `canChange` true, reviewer false, non-owner PATCH 403, owner change audited
  - Performance: 50 local requests, print the measured p95, assert p95 at most 300 ms
  - _Requirements: R6.1, R6.6, R6.7, R6.8, R8.7, R12.2, R12.4, R12.5, R12.6, R12.7, R15.1, R15.2_

- [ ] 14. Write the screen spec and copy keys (M2-16)
  - If `docs/design/screens/health-report.md` is missing or does not cover the five states, have the `ux-designer` agent write or extend it first
  - Sync its Copy table into `apps/web/src/i18n/en.json` with `apps/web/scripts/sync-copy.mjs` (BL-01 7184280744); confidence heading wording, no Swift date, no bank accept or reject wording
  - _Requirements: R13.1, R13.2, R13.3, R13.5, R10.8, R10.9_

- [ ] 15. Build the Health_Screen components in `apps/web/src/components/health/` (M2-16)
  - `HealthBand` (before to after totals), `CheckedAgainst` ("checked against `<pack>@<version>`" with source and retrieved date), `CountryTable` (sortable by each column, sort order announced, n shown, Enter and Space on sort controls), `TopRules`, `ReviewBucketLinks`
  - Plain links to the Review_Queue with `?country=`, `?ruleId=` and `?status=`
  - `OptInPanel`: state for everyone, switch and one-line disclosure for owners only
  - `HealthStates`: skeleton, empty, error with retry, in-progress with counts, failed with reason
  - All text from Copy_Keys; visible focus on every control; `data-testid` selectors published for M2-26
  - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7, R10.9, R11.1, R11.2, R11.3, R11.4, R11.6, R12.1, R12.2, R12.3, R12.4, R13.1, R13.4, R14.1, R14.2, R14.3_

- [ ] 16. Build the Health_Screen route `apps/web/src/routes/batches/$batchId/health.tsx` (M2-16)
  - Fetch the real Health_Route with `@tanstack/react-query`; poll every 2 seconds while `complete` is false and stop when it becomes true; choose the state to render; no hard-coded user-facing string
  - _Requirements: R11.4, R11.5, R11.7, R13.4_

- [ ] 17. Add the Playwright tests in `apps/web/e2e/health-report.spec.ts` (M2-16)
  - Seeded_Batch content: before and after totals, per-country table with n, top failing rules, "checked against" wording
  - Loading, empty, error, in-progress and failed states, each stubbed with `page.route` in the test only
  - Keyboard-only test: Tab order, Enter and Space on sort and toggle, visible focus
  - axe check with zero WCAG 2.2 AA violations on the five states
  - _Requirements: R10.1, R10.2, R10.3, R10.5, R11.1, R11.2, R11.3, R11.4, R11.6, R14.1, R14.2, R14.3, R14.4, R15.3, R15.4, R15.5, R15.6_

- [ ] 18. Add the wording scan (M2-16)
  - Grep test that finds no `will accept` and no `will reject` in `apps/web/src`, plus a check that route and component files hold no hard-coded user-facing string
  - _Requirements: R13.3, R13.4, R15.7_

- [ ] 19. Run the `ui-reviewer` gate (M2-16)
  - Capture screenshots at 375, 768 and 1440 px, light and dark themes, in every state; fix findings until `ui-reviewer` returns PASS
  - _Requirements: R14.5_

- [ ] 20. Record the spec and Kiro usage for M2-16 health-report (M2-16)
  - Add the row to `docs/kiro-usage.md`: date, ticket M2-16, surface, what ran, Kiro version, credits
  - _Requirements: R16.5_

- [ ] 21. Final checkpoint (M2-16)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R6.1, R8.6, R15.1_

## Notes

- A task is marked `[x]` only after its tests pass.
- Tasks 1 to 6 are the M1-07 history and keep their numbers.
- Task 9 is the only property task. It must record a planted-bug run before the real code is restored.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3", "4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7", "8", "14"] },
    { "id": 6, "tasks": ["9", "10", "12"] },
    { "id": 7, "tasks": ["11", "15"] },
    { "id": 8, "tasks": ["13", "16"] },
    { "id": 9, "tasks": ["17", "18"] },
    { "id": 10, "tasks": ["19"] },
    { "id": 11, "tasks": ["20"] },
    { "id": 12, "tasks": ["21"] }
  ]
}
```
