# Implementation Plan: export (M1-07 thin slice, M2-22 corrected artefacts)

## Overview

Thin slice (M1-07), extended by M2-22. Tasks 1 to 9 are M1-07 and stay as written. Tasks 10 onward are M2-22 and follow the data flow: migration, pure planners, E1 to E4, server build and routes, authZ, fixtures and integration tests, screen and Playwright, usage log, validation gate.

Most M2-22 code is already on the branch. A task titled "Verify" checks that code against the cited requirements and fills only the gap it finds. A task titled "Decide" records a decision for review and resolves nothing. Nothing is `[x]` until its tests pass.

Found on the branch when this plan was written: `packages/core/src/export/{payment-file,master-list,audit-report,escape-cell}.ts`, the four `packages/core/test/export` property tests and `escape-cell.property.test.ts`, `apps/server/src/modules/export/{routes,service,repository,job}.ts`, `drizzle/0013_exports_kinds.sql`, `apps/server/test/integration/export.test.ts`, the four M2-22 rows in `apps/server/src/authz/matrix.ts`, `apps/web/src/routes/batches/$batchId/export.tsx` and `apps/web/e2e/export.spec.ts`. Missing: `apps/server/test/fixtures/export/` and the M2-22 row in `docs/kiro-usage.md`.

Every property task states these shared rules:
- The test uses fast-check with domain arbitraries, never a bare `fc.string()`, and its name contains the property ID.
- `numRuns` is at least the ticket's number; the ticket gives none here, so `P-escape-cell-safe` uses `NUM_RUNS` (at least 1000) and `P-original-bytes-unchanged` uses 20.
- The task records one planted bug (failing seed and counterexample) in `docs/kiro-usage.md`, then restores the real code.

## Tasks

- [ ] 1. Confirm the reused Escape_Cell in `packages/core/src/export/escape-cell.ts` (M1-07)
  - The function exists and is exported from `packages/core/src/index.ts`; add no second copy
  - Example test for `csvLine` in `packages/core/test/escape-cell.property.test.ts`
  - _Requirements: R4.1, R4.2, R4.3_

- [ ] 2. Write property test P-escape-cell-safe in `packages/core/test/escape-cell.property.test.ts` (M1-07)
  - `numRuns` at least 1000 (`NUM_RUNS`); `cell` arbitrary with address lines, each Formula_Prefix and fixed cases
  - Keep the planted bug that forgets tab and CR, record seed 7072 and the counterexample, then restore the real code
  - **Validates: P-escape-cell-safe**
  - _Requirements: R4.2, R4.3, R4.4_

- [ ] 3. Implement the export build in `apps/server/src/export/build.ts` (M1-07)
  - Copy the uploaded bytes unchanged; build the Findings_CSV (header `location`, `findings`, `proposed (not approved)`, one row per record, every cell through `csvLine`); compute sha256
  - Examples on `m1-slice-50.csv`: 50 rows, empty Proposed_Column without a country span, no proposed value in another column
  - _Requirements: R2.1, R3.1, R3.2, R3.3, R3.4, R4.1_

- [ ] 4. Implement the Export_Service routes in `apps/server/src/export/routes.ts` (M1-07)
  - `POST .../exports` inserts both rows with sha256 and actor in one transaction; `GET .../exports/{exportId}` returns the bytes; 404 cases
  - Examples: rollback leaves no row, download equals stored bytes
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R5.1, R5.2_

- [ ] 5. Write property test P-original-bytes-unchanged in `apps/server/test/slice.int.test.ts` (M1-07)
  - Real Postgres; `uploadedCsvBytes` arbitrary; sha256 of the Original_Artefact equals the Upload_Sha256; `numRuns` 20
  - Plant the decode and re-encode build, record the counterexample and seed, then restore the byte copy
  - **Validates: P-original-bytes-unchanged**
  - _Requirements: R2.1, R2.2_

- [ ] 6. Classify the new routes in `apps/server/src/authz/matrix.ts` (M1-07)
  - Add the Create_Export_Route (reviewer, workspace) and the Download_Route (session, workspace); the matrix test passes
  - _Requirements: R7.1, R7.2, R7.3, R7.4_

- [ ] 7. Build the Export_Screen in `apps/web/src/routes/` (M1-07)
  - Create button, two downloads, empty, loading and error states, `en.json` keys, keyboard paths
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6_

- [ ] 8. Record the spec and Kiro usage for M1-07 export (M1-07)
  - Add the row to `docs/kiro-usage.md` with the two planted-bug counterexamples and seeds
  - _Requirements: R2.2, R4.4_

- [ ] 9. Final checkpoint (M1-07)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R2.2, R4.4_

- [ ] 10. Verify migration `drizzle/0013_exports_kinds.sql` (M2-22)
  - Check it adds `set_id` (uuid, default, indexed) and `meta` (jsonb), and the `kind` CHECK with exactly the six kinds
  - Check `packages/db/src/schema/export.ts` matches and that the batch foreign key cascades (Export_Purge); fill only a gap found
  - _Requirements: R20.1, R20.5_

- [ ] 11. Verify the Payment_File_Builder in `packages/core/src/export/payment-file.ts` (M2-22)
  - Check `paymentFileRefusal`, `paymentFileEdits` and `buildPaymentFile`: one splice per applied party, unapplied parties keep their bytes, `.12` refused, writer injected, Export_Meta counts
  - Check the file imports no I/O, framework or `@4x35/formats` module
  - _Requirements: R8.1, R8.3, R8.5, R8.7, R10.4, R11.1_

- [ ] 12. Verify the Master_List_Builder in `packages/core/src/export/master-list.ts` (M2-22)
  - Check `newColumns` for structured and hybrid (hybrid columns, then other held elements), the Status_Column last, `exportRowStatus`, and empty address cells for unknown and undecided records
  - Check the writer is injected, no `@4x35/formats` import, and Export_Meta counts (changed, total, undecided)
  - _Requirements: R13.1, R14.1, R14.5, R15.1, R15.2, R15.3, R15.4, R15.5, R15.6, R16.1, R23.3_

- [ ] 13. Verify the Audit_Report_Builder in `packages/core/src/export/audit-report.ts` (M2-22)
  - Check decided records only, the row fields (location, before, after with provenance, decision, approver, actor kind, time), Pack_Reference with source and retrieved date, upload and artefact hashes taken as input
  - Check the signature confirmation, the confirming actor and the New_Msg_Id are recorded, every CSV cell goes through `csvLine`, and "checked against" wording
  - _Requirements: R10.2, R10.3, R16.1, R17.1, R17.2, R17.3, R17.4, R17.5, R17.8, R23.1, R23.2_

- [ ] 14. Verify property test E1 in `packages/core/test/export/payment-file.property.test.ts` (M2-22)
  - Test name contains `E1`; `numRuns` is `NUM_RUNS` (at least 1000); `docSpecArb` for pain.001.001.03 and .09, applied-party subsets and optional `newMsgId`
  - Check the permanent test "E1: the planted bug (the writer normalises CRLF to LF) is caught" prints seed 2201 and the counterexample; add whatever is missing
  - **Validates: E1**
  - _Requirements: R8.4, R10.4_

- [ ] 15. Verify property test E2 in `packages/core/test/export/master-list.property.test.ts` (M2-22)
  - Test name contains `E2`; CSV and XLSX cases; `NUM_RUNS` at least 1000; domain arbitraries `generatedTable`, `workbook` and `recordArb`
  - Check the permanent test for the rebuilding writer (planted bug) is caught and prints seed 2202 and the counterexample
  - **Validates: E2**
  - _Requirements: R13.3, R14.3, R15.5_

- [ ] 16. Verify property test E3 in `packages/core/test/export/master-list.property.test.ts` (M2-22)
  - Test name contains `E3`; new cells with each Formula_Prefix are escaped, original cells never are, XLSX new cells are text and not formulas; `NUM_RUNS` at least 1000
  - Check the planted bug (writer escapes original cells too) is caught with seed 2202 and the counterexample recorded; the design notes E3 also has its own seed in the escape-cell tests, so confirm which seed applies
  - **Validates: E3**
  - _Requirements: R16.2, R16.3, R16.4_

- [ ] 17. Verify property test E4 in `packages/core/test/export/audit-report.property.test.ts` (M2-22)
  - Test name contains `E4`; `NUM_RUNS` at least 1000; decided and undecided statuses both generated; the CSV is read back through the M2-01 reader
  - Check the permanent test "E4: the planted bug (every record with a decision row is listed, reopened ones too) is caught" prints seed 2204 and the counterexample
  - **Validates: E4**
  - _Requirements: R17.2, R17.6_

- [ ] 18. Verify the XSD check in `apps/server/src/modules/export/service.ts` (M2-22)
  - Check `xmllint-wasm --nonet` runs against the pinned XSD of the file's version before the payment file row is written
  - Check a failing or unchecked file writes no `payment-file` row, the reason lands in the Export_Set notes, and wording is "checked against the XSD" with no bank outcome
  - Add an example test for each of the two refusal paths if one is missing
  - _Requirements: R8.2, R9.1, R9.2, R9.3, R9.4_

- [ ] 19. Verify `runExport` artefact building in `apps/server/src/modules/export/service.ts` (M2-22)
  - Check the pain.001 path (no pre-flight gives `no_preflight`, signed without confirmation gives `signature_unconfirmed`, new MsgId on unsigned gives `msgid_unsigned`, `.12` builds nothing and returns the reason)
  - Check the MT101 path changes only address fields and a writer refusal keeps the original field with a note; check the CSV and XLSX list path and the `original` and `findings-csv` rows
  - _Requirements: R8.2, R8.6, R10.1, R10.3, R10.5, R11.1, R11.2, R12.1, R12.2, R13.1, R14.1, R20.9_

- [ ] 20. Verify the Create_Export_Route, idempotency and the `export.build` job (M2-22)
  - Files: `apps/server/src/modules/export/{routes,job}.ts`; check 201 at 500 records or fewer, 202 above with the job enqueued in the request transaction, CSRF required, 404, 409 `not_ready`, 410 `gone`, body validation
  - Check the job key (batch, pack, `export.<setId>`, 0), replay of a written set writes no row, same `Idempotency-Key` replays, a new key creates a new Export_Set
  - _Requirements: R18.1, R18.2, R18.3, R18.4, R18.5, R18.6, R18.7, R18.8, R18.9, R18.10, R18.11_

- [ ] 21. Verify persistence and batch status transitions (M2-22)
  - Files: `apps/server/src/modules/export/{service,repository}.ts`, `packages/core/src/state/batch.ts`; check all rows, the `export.created` event and the audit event share one transaction, rows are only inserted, no record is changed
  - Check `reviewed -> exported` and `exported -> exported` only, and a batch with undecided records keeps its status
  - Check the audit event holds ids, kinds and hashes, never a payment value
  - _Requirements: R20.2, R20.3, R20.4, R20.6, R20.7, R20.8_

- [ ] 22. Verify the Overview_Route and the download routes (M2-22)
  - Check the Overview_Route lists sets newest first with sha256, size, actor and time, and the `.12` reason; check the Artefact_Download_Route streams with `Content-Disposition: attachment` and the `.corrected.<ext>`, `.audit.csv`, `.audit.json` names
  - Check `Download_Route_M1_07` still returns the stored bytes and 404s outside its batch; every query is workspace-scoped
  - _Requirements: R5.1, R5.2, R11.2, R19.1, R19.2, R19.3, R19.4, R19.5, R20.10_

- [ ] 23. Verify the AuthZ_Matrix rows for the M2-22 routes (M2-22)
  - Check the four rows in `apps/server/src/authz/matrix.ts` are `reviewer`, workspace true, token null, and the matrix test passes (`npm run test:integration -w apps/server -- authz-matrix`)
  - Add an example that an API token is refused on each export route
  - _Requirements: R21.1, R21.2, R21.3, R21.4_

- [ ] 24. Create round-trip fixtures under `apps/server/test/fixtures/export/` (M2-22)
  - Synthetic data only: a UTF-8 with BOM, `;` delimiter, CRLF CSV; a Windows-1252 CSV; the demo XLSX
  - Verify the existing integration test exports each in its own encoding, delimiter, line ending and sheets, and that re-reading through the M2-01 and M2-02 readers returns the original columns and values; point it at these fixtures
  - _Requirements: R13.2, R13.4, R14.2, R14.4_

- [ ] 25. Create the signed pain.001 fixture and verify the signature flow (M2-22)
  - Add a synthetic signed pain.001 fixture; integration test: export refused with 409 until confirmed, no row stored, confirmation and confirming actor in the audit report, New_Msg_Id replaced and recorded
  - _Requirements: R10.1, R10.2, R10.3_

- [ ] 26. Create the pain.001.001.03 and .09 export fixtures and verify the XSD and byte-diff test (M2-22)
  - Add synthetic fixtures (a .03 file served in the request, a .09 file of 600 transactions served by the job)
  - Verify the integration test checks the corrected files pass the real XSD and differ from the original only inside `PstlAdr` (and `MsgId` when chosen)
  - _Requirements: R8.4, R9.1, R10.4, R18.2, R18.3_

- [ ] 27. Verify the hash integration test in `apps/server/test/integration/export.test.ts` (M2-22)
  - Check the audit report's artefact hashes and upload hash equal `sha256sum` of the downloaded files, the same `Idempotency-Key` replays, a later export adds new rows and the original upload sha256 is unchanged
  - _Requirements: R17.5, R17.6, R17.7, R18.5, R18.6, R20.3, R20.4_

- [ ] 28. Verify the Export_Overview_Screen in `apps/web/src/routes/batches/$batchId/export.tsx` (M2-22)
  - The file exists, so check it against the screen spec `docs/design/screens/export.md`: what will be exported, undecided count warning, signature warning, previous exports with hash and actor, a download button per artefact
  - Check loading, empty, error, partial, success, queued, `.12` read-only and purged states, per-artefact progress and retry, "checked against" wording, and that every visible text is an i18n key in `apps/web/src/i18n/en.json` (run `apps/web/scripts/sync-copy.mjs`)
  - Check the M1-07 Export_Screen section is superseded
  - _Requirements: R11.3, R20.11, R22.1, R22.2, R22.3, R22.4, R22.5, R22.6, R22.10, R23.1, R23.2_

- [ ] 29. Verify the Playwright spec `apps/web/e2e/export.spec.ts` (M2-22)
  - The file exists; check keyboard-only create and download, loading, empty and error states, and zero axe WCAG 2.2 AA violations in every state
  - _Requirements: R22.5, R22.7, R22.8_

- [ ] 30. Verify the screenshot run for `ui-reviewer` (M2-22)
  - Check `apps/web/e2e/export.spec.ts` writes screenshots at 375, 768 and 1440, light and dark, in every state
  - Hand the screenshots to the `ui-reviewer` agent and record its verdict in the task notes; a FAIL reopens task 28
  - _Requirements: R22.9_

- [ ] 31. Decide the 10 s in-request budget (M2-22)
  - Decision task, open point 1: add a timeout around the in-request `runExport`, or drop the time figure from R18.2. Record the choice for review; do not implement either here
  - _Requirements: R18.2_

- [ ] 32. Decide the `newMsgId` request shape (M2-22)
  - Decision task, open point 2: keep the boolean flag with a server-generated value, or accept a user-typed value. Record for review
  - _Requirements: R10.3_

- [ ] 33. Decide the legacy Download_Route_M1_07 (M2-22)
  - Decision task, open point 3: keep it as `reviewer` only (R21.5 supersedes R7.2) or restore `session`. Record for review
  - _Requirements: R20.10, R21.5, R7.2_

- [ ] 34. Decide whether `findings-csv` stays an M2-22 artefact (M2-22)
  - Decision task, open point 5: the ticket does not list it among the new artefacts; R20.9 keeps it. Record for review
  - _Requirements: R20.9_

- [ ] 35. Decide the Export_Overview_Screen route (M2-22)
  - Decision task, open point 6: `/batches/:id/export` in the screen spec against `batches/$batchId/export.tsx` in the ticket. Record for review
  - _Requirements: R22.1, R20.11_

- [ ] 36. Decide how overview notes are localised (M2-22)
  - Decision task, open point 8: structured note codes with i18n keys, or server-authored English. Record for review
  - _Requirements: R22.6_

- [ ] 37. Decide the signature rule for MT101 (M2-22)
  - Decision task, open point 7: R10 applies to pain.001 only; confirm that MT101 needs no signature rule. Record for review
  - _Requirements: R10.1, R12.1_

- [ ] 38. Record the spec and Kiro usage for M2-22 export (M2-22)
  - Add the M2-22 row to `docs/kiro-usage.md` (date, ticket, surface, what ran, Kiro version, credits) with the planted-bug counterexamples and seeds 2201, 2202 and 2204
  - Note that the spec was written after the code was on the branch, so its tasks are "verify" tasks
  - _Requirements: R8.4, R13.3, R16.2, R17.6_

- [ ] 39. Run the M2-22 Validation Gate (M2-22)
  - Run `npx vitest run packages/core/test/export`, `npm run test:integration -w apps/server -- export`, `npm run test:integration -w apps/server -- authz-matrix`, `npx playwright test apps/web/e2e/export.spec.ts`, `npm run typecheck && npm run lint`
  - Fix only failures in the code this spec covers
  - _Requirements: R8.4, R13.3, R16.2, R17.6, R21.4, R22.8_

- [ ] 40. Final checkpoint (M2-22)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R8.4, R17.6, R22.8_

## Notes

- A task is marked `[x]` only after its tests pass.
- "Verify" tasks check existing code against the requirements and fill only the gap.
- "Decide" tasks record a decision for review and change no code.
- E1 to E4 use the ticket's IDs verbatim; the shared property rules above apply to each.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "10", "31", "32", "33", "34", "35", "36", "37"] },
    { "id": 1, "tasks": ["2", "3", "11", "12", "13"] },
    { "id": 2, "tasks": ["4", "14", "15", "17", "18"] },
    { "id": 3, "tasks": ["5", "6", "7", "16", "19"] },
    { "id": 4, "tasks": ["8", "20", "21", "23"] },
    { "id": 5, "tasks": ["9"] },
    { "id": 6, "tasks": ["22"] },
    { "id": 7, "tasks": ["24", "28"] },
    { "id": 8, "tasks": ["25", "29"] },
    { "id": 9, "tasks": ["26", "30"] },
    { "id": 10, "tasks": ["27"] },
    { "id": 11, "tasks": ["38"] },
    { "id": 12, "tasks": ["39"] },
    { "id": 13, "tasks": ["40"] }
  ]
}
```
