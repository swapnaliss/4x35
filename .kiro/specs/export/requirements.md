Thin slice (M1-07). Extended by M2-22 (corrected artefacts): R1 to R7 are M1-07 and stay; R8 onward are M2-22. Where M2-22 supersedes an M1-07 route or behaviour, R20 says so.

# Requirements Document

## Introduction

Ticket M1-07 (ADR 0003, ADR 0006, ADR 0008, ADR 0013), thin slice only. This spec covers journey step 8 in its thinnest honest form. Nothing is approved yet because review arrives in M2, so the export holds the original file unchanged and a findings CSV. Upload, parse and structuring belong to the `ingest` spec. The report belongs to the `health-report` spec.

Extended by M2:
- M2-22 (ADR 0004, ADR 0010, ADR 0011, architecture §7) adds the corrected payment file, the corrected list in its original layout and the audit report, which R8 to R23 specify.

Out of scope for M1-07 (now covered by M2-22 where R8 onward say so): corrected payment file and corrected list, audit report, review and approval, XLSX, pain.001 and MT101 output, rate limits and audit writes (M1-08).

Out of scope for M2-22: writing pain.001.001.12, PDF reports, sending files to banks.

## Glossary

- **Export_Service**: the code in `apps/server/src/export/{routes,build}.ts`.
- **Create_Export_Route**: `POST /api/v1/workspaces/{id}/batches/{batchId}/exports`.
- **Download_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}`.
- **Exports_Table**: the `exports` table, one row per artefact with `kind`, `bytes`, `sha256`, `actor_id` and `actor_kind`.
- **Original_Artefact**: the export row of kind `original`, holding the uploaded bytes unchanged.
- **Findings_Artefact**: the export row of kind `findings-csv`.
- **Upload_Sha256**: the sha256 stored on the batch when the file was uploaded.
- **Findings_CSV**: the CSV in the Findings_Artefact, one row per record.
- **Proposed_Column**: the Findings_CSV column headed `proposed (not approved)`, holding the proposed `Ctry`.
- **Escape_Cell**: the pure function `escapeCell` in `packages/core/src/export/escape-cell.ts`.
- **Formula_Prefix**: one of the characters `=`, `+`, `-`, `@`, tab or carriage return at the start of a cell.
- **Export_Screen**: the web route that triggers the export and offers the downloads.
- **AuthZ_Matrix**: `apps/server/src/authz/matrix.ts`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.

M2-22 terms:
- **Export_Set**: the Exports_Table rows written by one export request, sharing one `set_id`.
- **Export_Meta**: the `exports.meta` JSON of a row: file name, pack reference, counts and notes shown on the Export_Screen.
- **Export_Build_Job**: the `export.build` job that builds an Export_Set, keyed (batch, pack, `export.<setId>`, 0).
- **Create_Export_Body**: the optional JSON body `{confirmSignature, newMsgId}` of the Create_Export_Route.
- **Overview_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/exports`.
- **Artefact_Download_Route**: `GET /api/v1/workspaces/{id}/exports/{exportId}/download`.
- **Download_Route_M1_07**: the M1-07 Download_Route at `GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}`.
- **Idempotency_Key**: the `Idempotency-Key` request header.
- **Payment_File**: the uploaded pain.001 or MT101 file of a batch.
- **Preflight_Run**: the latest pre-flight run of the batch (spec `preflight`).
- **After_Address**: the applied address of a party in the Preflight_Run (spec `preflight`, `afterAddresses`).
- **Pstl_Adr_Range**: the byte range of a party's `PstlAdr` in the original Payment_File.
- **Payment_File_Builder**: `packages/core/src/export/payment-file.ts`.
- **Master_List_Builder**: `packages/core/src/export/master-list.ts`.
- **Audit_Report_Builder**: `packages/core/src/export/audit-report.ts`.
- **Splice_Writer**: the M2-03 byte-splice writer (`splice`, `replaceMsgId`), injected into the Payment_File_Builder.
- **List_Writer**: the M2-01 CSV writer or the M2-02 XLSX writer, injected into the Master_List_Builder.
- **Mt101_Writer**: the M2-04 MT101 adapter writer.
- **Xsd_Validator**: the server check that runs `xmllint-wasm` with `--nonet` against the pain.001 XSD of the file's version.
- **Corrected_Payment_File**: the Exports_Table row of kind `payment-file`.
- **Corrected_List**: the Exports_Table row of kind `corrected-list`.
- **Audit_Report_Csv**: the Exports_Table row of kind `audit-csv`.
- **Audit_Report_Json**: the Exports_Table row of kind `audit-json`.
- **Signature_Confirmation**: the user's confirmation, in the Create_Export_Body, that correcting addresses invalidates the `ds:Signature` of a signed Payment_File.
- **New_Msg_Id**: a new `GrpHdr/MsgId` the user requested for a signed Payment_File.
- **Decided_Record**: a record whose status is `approved`, `edited` or `unknown`.
- **Undecided_Record**: a record whose status is not a Decided_Record.
- **Target_Form**: `structured` or `hybrid`.
- **New_Columns**: the columns appended to the Corrected_List.
- **Status_Column**: the appended column headed `4x35 status`, valued `approved`, `edited`, `unknown` or `needs_review`.
- **Hybrid_Columns**: `TwnNm`, `Ctry`, `AdrLine1`, `AdrLine2`.
- **Structured_Columns**: every structured address element in element-map order.
- **Original_Cell**: a cell of the uploaded list. **New_Cell**: a cell 4x35 writes into the Corrected_List or an audit CSV.
- **Export_Purge**: the deletion of the Exports_Table rows with their batch (foreign-key cascade).
- **Export_Migration**: `drizzle/0013_exports_kinds.sql`.
- **Pack_Reference**: `<pack id>@<version>` with the pack's source and retrieved date.
- **Export_Overview_Screen**: the web screen `apps/web/src/routes/batches/$batchId/export.tsx`, specified in `docs/design/screens/export.md`. It supersedes the M1-07 Export_Screen section.

## Requirements

### Requirement 1: Create the export (M1-07)

**User Story:** As an AP clerk, I want to export a batch, so that I get my original file and a list of findings.

#### Acceptance Criteria

1. WHEN a reviewer or owner of the workspace requests the Create_Export_Route for an existing batch, THE Export_Service SHALL insert one Exports_Table row of kind `original` and one of kind `findings-csv`.
2. THE Export_Service SHALL store on every Exports_Table row the sha256 of its bytes and the actor id and actor kind of the requester.
3. THE Export_Service SHALL insert both Exports_Table rows in one transaction.
4. WHEN the export is created, THE Export_Service SHALL return the id and kind of each of the two rows.
5. IF the batch does not exist in the workspace named in the path, THEN THE Export_Service SHALL return a Problem_Response with status 404.

### Requirement 2: Original file unchanged (M1-07)

**User Story:** As a finance lead, I want the original file returned byte for byte, so that nothing changed without my approval.

#### Acceptance Criteria

1. THE Export_Service SHALL store in the Original_Artefact the uploaded bytes of the batch unchanged.
2. FOR ALL uploaded files, THE sha256 of the Original_Artefact SHALL equal the Upload_Sha256.

### Requirement 3: Findings CSV (M1-07)

**User Story:** As an AP clerk, I want a findings list per record, so that I see what to fix.

#### Acceptance Criteria

1. THE Findings_CSV SHALL contain one row per record of the batch.
2. THE Findings_CSV SHALL contain for each record its location, its findings and the proposed `Ctry` in the Proposed_Column.
3. WHEN a record has no proposed `Ctry`, THE Findings_CSV SHALL leave the Proposed_Column empty for that record.
4. THE Findings_CSV SHALL contain no proposed value in a column other than the Proposed_Column.

### Requirement 4: Formula-injection escaping (M1-07)

**User Story:** As a security reviewer, I want every new cell escaped, so that opening the CSV in a spreadsheet runs no formula.

#### Acceptance Criteria

1. THE Findings_CSV SHALL pass every cell through Escape_Cell.
2. WHEN a cell starts with a Formula_Prefix, THE Escape_Cell SHALL return the cell with a single quote prefixed.
3. WHEN a cell does not start with a Formula_Prefix, THE Escape_Cell SHALL return the cell unchanged.
4. FOR ALL cells, THE Escape_Cell SHALL return a cell that starts with no Formula_Prefix.

### Requirement 5: Download (M1-07)

**User Story:** As an AP clerk, I want to download each artefact, so that I can use it.

#### Acceptance Criteria

1. WHEN a member of the workspace requests the Download_Route for an existing export of the batch, THE Export_Service SHALL return the stored bytes of that row.
2. IF the export does not exist for the batch and workspace named in the path, THEN THE Export_Service SHALL return a Problem_Response with status 404.

### Requirement 6: Export screen (M1-07)

**User Story:** As an AP clerk, I want an export screen that shows its state, so that I am never left with a blank page.

#### Acceptance Criteria

1. WHEN the Export_Screen creates an export, THE Export_Screen SHALL offer a download for each of the two artefacts.
2. WHILE the export request is pending, THE Export_Screen SHALL display a loading state.
3. IF the export request fails, THEN THE Export_Screen SHALL display an error state with a readable reason.
4. IF the batch has no export yet, THEN THE Export_Screen SHALL display an empty state.
5. THE Export_Screen SHALL take every visible text from i18n keys in `en.json`.
6. THE Export_Screen SHALL be operable by keyboard alone.

### Requirement 7: Authorization (M1-07)

**User Story:** As a security reviewer, I want the new routes classified, so that no route is open by accident.

#### Acceptance Criteria

1. THE Create_Export_Route SHALL accept only a reviewer or owner of the workspace named in the path.
2. THE Download_Route SHALL accept only a session member of the workspace named in the path.
3. THE AuthZ_Matrix SHALL classify the Create_Export_Route and the Download_Route.
4. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for both routes.

### Requirement 8: Corrected payment file for pain.001.001.03 and .09 (M2-22)

**User Story:** As a treasury analyst, I want the payment file corrected only inside its address blocks, so that nothing else in the file changes.

#### Acceptance Criteria

1. WHEN an export is requested for a pain.001.001.03 or pain.001.001.09 Payment_File that has a Preflight_Run, THE Payment_File_Builder SHALL build one splice per party whose After_Address is applied, from the Preflight_Run, and pass the splices to the Splice_Writer.
2. THE Export_Service SHALL store the result as one Corrected_Payment_File row.
3. THE Payment_File_Builder SHALL leave the original bytes of every party without an applied After_Address in place.
4. FOR ALL generated pain.001.001.03 and pain.001.001.09 documents and splice sets, THE bytes of the Corrected_Payment_File outside the spliced Pstl_Adr_Ranges, and outside the `MsgId` text when a New_Msg_Id is applied, SHALL equal the original bytes in the same order (E1).
5. THE Payment_File_Builder SHALL receive the Splice_Writer as an injected function and import no I/O, framework or `@4x35/formats` module.
6. IF the batch has no Preflight_Run, THEN THE Export_Service SHALL return a Problem_Response with status 409 and code `no_preflight`.
7. THE Export_Meta of the Corrected_Payment_File SHALL hold the number of address blocks changed and the number of parties.

### Requirement 9: XSD validation before the payment file is stored (M2-22)

**User Story:** As a treasury analyst, I want a broken file never offered, so that I only download a file that passed the schema check.

#### Acceptance Criteria

1. WHEN the Payment_File_Builder has built a pain.001 file, THE Xsd_Validator SHALL validate it against the XSD of its version, with `xmllint-wasm` and `--nonet`, before the Export_Service stores it.
2. IF the corrected file fails the Xsd_Validator, THEN THE Export_Service SHALL store no Corrected_Payment_File row and SHALL record the reason in the Export_Meta notes of the Export_Set.
3. IF the Xsd_Validator cannot check the file, THEN THE Export_Service SHALL store no Corrected_Payment_File row and SHALL record the reason in the Export_Meta notes of the Export_Set.
4. THE Export_Service SHALL state the result as checked against the XSD of the file's version and SHALL NOT state that a bank accepts or rejects the file.

### Requirement 10: Signed files and a new MsgId (M2-22)

**User Story:** As a treasury analyst, I want a signed file refused until I confirm, so that I know the signature no longer holds.

#### Acceptance Criteria

1. IF the Payment_File contains `ds:Signature` and the Create_Export_Body holds no Signature_Confirmation, THEN THE Export_Service SHALL return a Problem_Response with status 409 and code `signature_unconfirmed` and SHALL store no row.
2. WHEN a Signature_Confirmation is present, THE Audit_Report_Builder SHALL record the confirmation and the confirming actor in the audit report.
3. WHERE the user requests a New_Msg_Id for a signed Payment_File with a Signature_Confirmation, THE Payment_File_Builder SHALL replace `GrpHdr/MsgId` through the Splice_Writer and the audit report SHALL record the New_Msg_Id.
4. THE Payment_File_Builder SHALL change no byte outside the spliced Pstl_Adr_Ranges and the `MsgId` text.
5. IF a New_Msg_Id is requested for an unsigned Payment_File, THEN THE Export_Service SHALL return a Problem_Response with status 422 and code `msgid_unsigned`.

### Requirement 11: pain.001.001.12 is read-only (M2-22)

**User Story:** As a treasury analyst, I want to know why no corrected pain.001.001.12 file exists, so that I do not look for it.

#### Acceptance Criteria

1. IF the Payment_File is pain.001.001.12, THEN THE Export_Service SHALL store no Corrected_Payment_File row.
2. WHEN the Overview_Route describes a pain.001.001.12 batch, THE Export_Service SHALL return the reason that no corrected file is offered.
3. WHEN the batch is pain.001.001.12, THE Export_Overview_Screen SHALL state why no corrected payment file is offered.

### Requirement 12: MT101 corrected file (M2-22)

**User Story:** As a treasury analyst, I want a corrected MT101 file with only address fields changed, so that the rest of the message stays as sent.

#### Acceptance Criteria

1. WHEN an export is requested for an MT101 Payment_File, THE Export_Service SHALL build the Corrected_Payment_File through the Mt101_Writer.
2. THE Mt101_Writer SHALL leave every non-address field of the MT101 file unchanged.

### Requirement 13: Corrected list in its original layout, CSV (M2-22)

**User Story:** As an AP clerk, I want the corrected list in the layout I uploaded, so that I can load it back into my system.

#### Acceptance Criteria

1. WHEN an export is requested for a CSV batch, THE Master_List_Builder SHALL pass the original bytes and the New_Columns to the List_Writer and THE Export_Service SHALL store the result as one Corrected_List row.
2. THE List_Writer SHALL write the Corrected_List in the original encoding, delimiter, quoting and line ending of the upload.
3. FOR ALL generated CSV files and decided records, THE Corrected_List SHALL contain every original column and Original_Cell value unchanged and SHALL add only the New_Columns (E2).
4. WHEN the Corrected_List is read again by the M2-01 reader, THE reader SHALL return the original columns and values unchanged.

### Requirement 14: Corrected list, XLSX (M2-22)

**User Story:** As a payroll specialist, I want my workbook returned with its sheets untouched, so that my formatting survives.

#### Acceptance Criteria

1. WHEN an export is requested for an XLSX batch, THE Master_List_Builder SHALL pass the original bytes and the New_Columns to the List_Writer and THE Export_Service SHALL store the result as one Corrected_List row.
2. THE List_Writer SHALL leave the original sheets untouched.
3. FOR ALL generated XLSX files and decided records, THE Corrected_List SHALL contain every Original_Cell with its value unchanged and SHALL add only the New_Columns (E2).
4. WHEN the Corrected_List is read again by the M2-02 reader, THE reader SHALL return the original columns and values unchanged.
5. THE Master_List_Builder SHALL receive the List_Writer as an injected function and import no I/O, framework or `@4x35/formats` module.

### Requirement 15: Appended columns and status (M2-22)

**User Story:** As an AP clerk, I want new columns per target form and a status per row, so that I see what was decided.

#### Acceptance Criteria

1. WHERE the Target_Form is structured, THE Master_List_Builder SHALL append the Structured_Columns.
2. WHERE the Target_Form is hybrid, THE Master_List_Builder SHALL append the Hybrid_Columns, then every other structured element that a Decided_Record holds.
3. THE Master_List_Builder SHALL append the Status_Column after the address columns.
4. WHEN a record is approved or edited, THE Master_List_Builder SHALL fill the address cells from the latest proposal of the record.
5. WHEN a record is unknown or an Undecided_Record, THE Master_List_Builder SHALL leave its new address cells empty and SHALL set the Status_Column to `unknown` or `needs_review` respectively.
6. THE Export_Meta of the Corrected_List SHALL hold the number of rows changed, the number of rows, and the number of undecided records.

### Requirement 16: Formula-injection escaping of new cells (M2-22)

**User Story:** As a security reviewer, I want every new cell escaped and no original cell touched, so that exports run no formula and keep the user's data.

#### Acceptance Criteria

1. THE List_Writer, THE Audit_Report_Csv and THE Audit_Report_Json builder SHALL pass every New_Cell through Escape_Cell.
2. FOR ALL generated New_Cells, THE Corrected_List SHALL hold every New_Cell that starts with a Formula_Prefix with a single quote prefixed (E3).
3. FOR ALL generated Original_Cells, THE Corrected_List SHALL hold no escaped Original_Cell (E3).
4. WHEN an XLSX New_Cell starts with a Formula_Prefix, THE List_Writer SHALL write it as text and not as a formula.

### Requirement 17: Audit report (M2-22)

**User Story:** As a finance lead, I want an audit report with every decision, so that I can show who approved what, against which pack.

#### Acceptance Criteria

1. WHEN an export is requested, THE Audit_Report_Builder SHALL build one Audit_Report_Csv row and one Audit_Report_Json document.
2. THE audit report SHALL hold one row per Decided_Record and no row for an Undecided_Record.
3. THE audit report SHALL hold for each row: the record location, the original lines as before, the address elements with provenance as after, the decision, the approver, the actor kind and the decision time.
4. THE audit report SHALL hold the Pack_Reference with the pack's source and retrieved date, worded as "checked against" the pack.
5. THE audit report SHALL hold the sha256 of the original upload and the sha256 of every other artefact of the Export_Set.
6. FOR ALL generated record sets, THE audit report SHALL hold exactly one row per Decided_Record, and every artefact hash in the report SHALL equal the sha256 of the stored artefact (E4).
7. WHEN the Export_Set is downloaded, THE artefact hashes in the audit report SHALL equal `sha256sum` of the downloaded files.
8. THE Audit_Report_Builder SHALL take the hashes as input and perform no hashing I/O.

### Requirement 18: Create the export set (M2-22)

**User Story:** As an AP clerk, I want one request to build every artefact, so that the files belong together.

#### Acceptance Criteria

1. WHEN a session reviewer or owner sends the Create_Export_Route with an optional Create_Export_Body, THE Export_Service SHALL build the artefacts of one Export_Set for the batch.
2. WHERE the batch has at most 500 records, THE Export_Service SHALL build the Export_Set inside the request, within a 10 s budget, and return status 201 with `{setId, exports}`.
3. WHERE the batch has more than 500 records, THE Export_Service SHALL enqueue the Export_Build_Job in the request transaction and return status 202 with `{setId, status: "queued"}`.
4. THE Export_Build_Job SHALL be idempotent by (batch, pack, `export.<setId>`, 0), and a replay of an Export_Set already written SHALL write no row.
5. WHEN the Create_Export_Route receives an Idempotency_Key it has seen, THE Export_Service SHALL return the same Export_Set and write no new row.
6. WHEN an export is requested again with a new Idempotency_Key, THE Export_Service SHALL create a new Export_Set with new rows.
7. IF the batch is not ready for export, THEN THE Export_Service SHALL return a Problem_Response with status 409 and code `not_ready`.
8. IF the batch has been purged, THEN THE Export_Service SHALL return a Problem_Response with status 410 and code `gone`.
9. IF the batch does not exist in the workspace, THEN THE Export_Service SHALL return a Problem_Response with status 404.
10. THE Create_Export_Route SHALL require the CSRF token of the session.
11. THE Export_Service SHALL do the slow build only in the Export_Build_Job when the batch has more than 500 records.

### Requirement 19: Overview and download (M2-22)

**User Story:** As an AP clerk, I want to see what will be exported and download each file under its original name, so that I recognise it.

#### Acceptance Criteria

1. WHEN a session reviewer or owner requests the Overview_Route, THE Export_Service SHALL return what will be exported and the previous Export_Sets of the batch, newest first, each with its artefacts, sha256, size, actor and time.
2. WHEN a session reviewer or owner requests the Artefact_Download_Route for an existing export of the workspace, THE Export_Service SHALL stream the stored bytes with `Content-Disposition: attachment`.
3. THE Artefact_Download_Route SHALL name the file with the original file name plus the suffix `.corrected.<ext>` for the Corrected_Payment_File and the Corrected_List, `.audit.csv` for the Audit_Report_Csv and `.audit.json` for the Audit_Report_Json.
4. IF the export does not exist in the workspace, THEN THE Export_Service SHALL return a Problem_Response with status 404.
5. THE Export_Service SHALL scope every Overview_Route and Artefact_Download_Route query to the workspace.

### Requirement 20: Persistence and supersession of M1-07 (M2-22)

**User Story:** As a security reviewer, I want exports stored as new rows in one transaction, so that originals stay unchanged and nothing is half written.

#### Acceptance Criteria

1. THE Export_Migration SHALL constrain `exports.kind` to `original`, `findings-csv`, `payment-file`, `corrected-list`, `audit-csv` and `audit-json`, and add `exports.set_id` and `exports.meta`.
2. THE Export_Service SHALL write the Exports_Table rows of one Export_Set, the `ExportCreated` event and the audit event in one transaction.
3. THE Export_Service SHALL store every export as a new row and SHALL never modify the original upload bytes or an earlier export row.
4. FOR ALL exports, THE sha256 of the original upload SHALL stay unchanged.
5. WHEN a batch is purged, THE Export_Purge SHALL delete its Exports_Table rows.
6. WHEN the batch status is `reviewed` or `exported` and the export is created, THE Export_Service SHALL move the batch to `exported`.
7. WHEN the batch has Undecided_Records, THE Export_Service SHALL keep the batch status unchanged.
8. THE Export_Service SHALL change no record.
9. THE Create_Export_Route of M2-22 SHALL supersede R1.1 and R1.4 of M1-07: it writes the artefact kinds R8 to R17 describe, in addition to the `original` and `findings-csv` rows, and returns `{setId, exports}`.
10. THE Artefact_Download_Route SHALL supersede the Download_Route_M1_07 as the path the Export_Overview_Screen uses, and R5.1 and R5.2 SHALL stay true for both paths.
11. THE Export_Overview_Screen SHALL supersede R6 of M1-07 and the M1-07 Export_Screen section of the health report.

### Requirement 21: Authorization (M2-22)

**User Story:** As a security reviewer, I want the new routes classified and enforced on the server, so that no route is open by accident.

#### Acceptance Criteria

1. THE Create_Export_Route, THE Overview_Route and THE Artefact_Download_Route SHALL accept only a session reviewer or owner of the workspace named in the path.
2. IF a request uses an API token, THEN THE Export_Service SHALL refuse it, because no token scope exports.
3. THE AuthZ_Matrix SHALL classify the Overview_Route and the Artefact_Download_Route.
4. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for every export route.
5. THE Artefact_Download_Route SHALL supersede R7.2 of M1-07, which accepted any session member.

### Requirement 22: Export screen (M2-22)

**User Story:** As an AP clerk, I want to see what will be exported and download it, so that I leave with the corrected files.

#### Acceptance Criteria

1. THE Export_Overview_Screen SHALL show what will be exported, the count of undecided records with a warning, the signature warning, the previous exports with hash and actor, and a download button per artefact.
2. WHILE an artefact is building, THE Export_Overview_Screen SHALL show a progress panel for that artefact and keep the other artefacts downloadable.
3. IF an artefact fails to build, THEN THE Export_Overview_Screen SHALL show its reason and a retry action and leave the other artefacts unaffected.
4. IF the batch has no decided record, THEN THE Export_Overview_Screen SHALL show an empty state.
5. THE Export_Overview_Screen SHALL show loading, empty, error, partial and success states.
6. THE Export_Overview_Screen SHALL take every visible text from i18n keys in `apps/web/src/i18n/en.json`, synced from the Copy table of `docs/design/screens/export.md` by `apps/web/scripts/sync-copy.mjs`.
7. THE Export_Overview_Screen SHALL be operable by keyboard alone.
8. THE Export_Overview_Screen SHALL have zero axe WCAG 2.2 AA violations.
9. THE Export_Overview_Screen SHALL pass the `ui-reviewer` agent on screenshots at 375, 768 and 1440, light and dark, in all states.
10. WHEN a batch holds Undecided_Records, THE Export_Overview_Screen SHALL still allow the export and SHALL show the count as a warning.

### Requirement 23: Wording (M2-22)

**User Story:** As a finance lead, I want exports to claim only what was checked, so that nobody reads a bank's acceptance into them.

#### Acceptance Criteria

1. THE Export_Service, THE audit report and THE Export_Overview_Screen SHALL word every rule result as "checked against" the Pack_Reference.
2. THE Export_Service, THE audit report and THE Export_Overview_Screen SHALL state no bank outcome (acceptance or rejection) for any file.
3. IF a field has no provenance, THEN THE Master_List_Builder SHALL leave the field empty.

## Acceptance Criteria Traceability (M2-22)

The ticket's 8 Acceptance Criteria, verbatim, mapped to requirements and tests.

| # | Ticket Acceptance Criterion (verbatim) | Requirements | Proof |
|---|---|---|---|
| 1 | E1–E4 pass at ≥ 1,000 runs (E1 on generated pain.001 .03 and .09 documents; E2/E3 on generated CSV and XLSX). | R8.4, R13.3, R14.3, R16.2, R16.3, R17.6 | `packages/core/test/export/payment-file.property.test.ts` (E1, seed 2201), `master-list.property.test.ts` (E2/E3, seed 2202), `audit-report.property.test.ts` (E4, seed 2204); E3 own seed in the escape-cell tests; `NUM_RUNS` at least 1000 |
| 2 | Round-trip fixtures: the synthetic demo CSV (UTF-8 with BOM, `;` delimiter, CRLF), a Windows-1252 CSV and the demo XLSX each export with the same encoding/delimiter/EOL/sheets; re-importing the export through the M2-01/M2-02 readers gives the original columns and values unchanged. | R13.2, R13.4, R14.2, R14.4 | `apps/server/test/integration/export.test.ts`: "AC 2, 5, 6: the demo CSV exports in its layout…" and "AC 2: the Windows-1252 CSV and the demo XLSX round-trip in their own layout" |
| 3 | The exported pain.001.001.09 and .03 pass XSD validation; a byte diff against the original shows changes only inside `PstlAdr` (and `MsgId` when the user chose a new one). | R8.4, R9.1, R10.4 | `export.test.ts`: "AC 3: the corrected pain.001.001.09 (600 transactions: job path) and .03 (in request) pass the XSD and differ only inside PstlAdr"; E1 |
| 4 | A signed fixture refuses export until the user confirms, and the audit report records the confirmation. | R10.1, R10.2, R10.3 | `export.test.ts`: "AC 4: a signed file refuses export until the user confirms; the audit report records it" |
| 5 | Exporting twice with the same `Idempotency-Key` returns the same export; a later export creates a new row; the original upload's sha256 is unchanged. | R18.5, R18.6, R20.3, R20.4 | `export.test.ts`: "AC 2, 5, 6: …same key replays; hashes match the downloads" |
| 6 | The audit report's artefact hashes equal `sha256sum` of the downloaded files (integration test). | R17.5, R17.6, R17.7 | `export.test.ts`: "AC 2, 5, 6: …hashes match the downloads"; E4 |
| 7 | The export screen works by keyboard alone, renders loading/empty/error states and has zero axe WCAG 2.2 AA violations (Playwright). | R22.5, R22.7, R22.8 | `apps/web/e2e/export.spec.ts` (Playwright) |
| 8 | `ui-reviewer` returns PASS on screenshots at 375/768/1440, light and dark, all states. | R22.9 | `ui-reviewer` review of the screenshots (not run yet) |

## Properties (M2-22)

| Property | Requirement | Planted bug | Seed |
|---|---|---|---|
| E1 | R8.4, R10.4 | the writer normalises CRLF to LF | 2201 |
| E2 | R13.3, R14.3, R15.5 | writer rebuilds the file (shared with E3) | 2202 |
| E3 | R16.2, R16.3 | the writer escapes original cells too | 2202 (E3 has its own seed, see the escape-cell tests) |
| E4 | R17.2, R17.6 | every record with a decision row is listed, reopened ones too | 2204 |

Each runs at `NUM_RUNS` of at least 1000, and each keeps its planted bug as a permanent "is caught" test.

## Decisions Taken (M2-22)

- `packages/core` stays pure: the planners take the M2-03, M2-01, M2-02 and M2-04 writers as injected functions. The XSD check is the server's and runs before the payment file is stored.
- Paths are workspace-scoped like every route. The Create_Export_Route answers 201 `{setId, exports}`, 202 `{setId, status: "queued"}` above 500 records, and 404, 409 (`not_ready`, `no_preflight`, `signature_unconfirmed`), 410 (`gone`) and 422 (`msgid_unsigned`).
- The batch moves to `exported` only along the drawn edges `reviewed → exported` and `exported → exported`.
- Hybrid columns are `TwnNm`, `Ctry`, `AdrLine1`, `AdrLine2`, then any other structured element a decided record holds, so no approved value is dropped.

## Open Points (code on the branch against the decisions and the ticket)

1. **10 s in-request budget.** The ticket gives a 10 s budget for builds in the request. The code on the branch splits only on the 500-record threshold (`IN_REQUEST_MAX_RECORDS`) and sets no time limit. R18.2 states the ticket's budget; the code needs a limit or the requirement needs a decision.
2. **`newMsgId` is a boolean.** The Create_Export_Body takes `newMsgId` as a boolean, and the server generates the value. The ticket says the user "may request a new `MsgId`" and does not say the user types it. R10.3 follows the code.
3. **Download_Route_M1_07 still registered.** `legacyDownloadRoute` stays at `GET .../batches/{batchId}/exports/{exportId}`. R20.10 keeps it as the M1-07 path. Its AuthZ_Matrix row is already `reviewer`, which is stricter than M1-07's R7.2 (any session member), so R7.2 no longer holds for either path (R21.5).
4. **Export screen and e2e exist; AC 7 and AC 8 are unproven.** `apps/web/src/routes/batches/$batchId/export.tsx` and `apps/web/e2e/export.spec.ts` are both tracked. Ticket AC 7 and AC 8 stay unproven until the Playwright run and the `ui-reviewer` run pass. Gaps against R22 found by reading the files: the screen does not use `ProgressPanel` (R22.2), because the background build shows a plain "queued" paragraph (`data-testid="export-queued"`). The screen has no per-artefact failure reason or retry action (R22.3), because its only retry button belongs to the failed create request. The e2e covers loading, empty, error, queued, signature, read-only and gone states, but has no case for a failed artefact or for a build in progress with the other artefacts downloadable. The M1-07 section on the report page and the screen spec's "Thin slice" section also still describe the report-page location that R20.11 supersedes.
5. **`findings-csv` still built.** The code writes `findings-csv` for CSV batches next to the M2-22 kinds. The ticket does not list it among the M2-22 artefacts; R20.9 keeps it.
6. **Screen spec route.** `docs/design/screens/export.md` gives the route `/batches/:id/export` and the ticket gives `batches/$batchId/export.tsx`. The M1-07 thin slice says the section replaces `/batches/:id/export`. The final route is for the screen task to confirm.
7. **Signed MT101.** The ticket's signature rule names `ds:Signature` only; R10 applies to pain.001 and R12 states no signature rule for MT101.
8. **Overview wording in the code.** `export/service.ts` writes notes as plain English ("records not reviewed yet: kept as the original") instead of i18n keys. The notes reach the screen as text, not keys, which sits against R22.6; the screen task decides how to localise them.
