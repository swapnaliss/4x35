`ingest-xlsx` is a child of the parent spec [`ingest`](../ingest/requirements.md). `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-xlsx` owns the XLSX codec.

# Requirements Document

## Introduction

Ticket M2-02 (ADR 0001, ADR 0011), pillar P1 "ingest anything, round-trip its layout". Most AP and payroll exports arrive as Excel workbooks, and the corrected list must re-import without remapping. This spec adds an XLSX codec to the pure workspace `packages/formats`: classify a workbook, read one sheet into a table, report lost leading zeros, and write new columns into the original workbook with every original cell untouched. ADR 0011 fixes SheetJS 0.20.3 from the cdn.sheetjs.com tarball with a pinned integrity hash, the `xlsx` book type only, original cells untouched and new values escaped against formula injection. The promise is "same columns and values", not identical formatting.

The `ingest` spec keeps the upload route, dedup and the parse job pattern. This spec adds the XLSX format to them: a `FORMATS` row `xlsx`, a parse job `ingest.parse-xlsx`, an entry in the Parse_Worker, and 415 refusals for the other spreadsheet formats.

Out of scope: preserving styles, column widths or conditional formatting byte for byte; the mapping UI's sheet picker (M2-05); the export endpoint (M2-22); `.xls`, `.xlsb`, `.xlsm` and `.ods` files (refused, not read).

## Glossary

- **Formats_Package**: the workspace `packages/formats`, pure (no DB access, no I/O). `packages/formats/src/xlsx/` is the only place that imports SheetJS.
- **Sheetjs_Library**: SheetJS 0.20.3 from `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, with its integrity hash in `package-lock.json`.
- **Xlsx_Parser**: `parseXlsx(bytes, { sheet? })` in `packages/formats/src/xlsx/parse.ts`.
- **Xlsx_Writer**: `writeXlsx(originalBytes, sheet, newColumns, valuesByRow)` in `packages/formats/src/xlsx/write.ts`, where `valuesByRow` is a `Map<sheetRow, string[]>`.
- **Xlsx_Classifier**: `classifyWorkbook(bytes)` in `packages/formats/src/xlsx/detect.ts`. It returns `xlsx`, `xls`, `xlsb`, `xlsm`, `ods` or `undefined`.
- **Leading_Zero_Check**: the code in `packages/formats/src/xlsx/leading-zero.ts`.
- **Xlsx_Row**: `{ index, sheetRow, cells }` where `index` and `sheetRow` are the same 1-based sheet row number and `cells` is an array of strings.
- **Xlsx_Table**: `{ sheet, headers, header, rows, findings }`, the Parsed_Table shape of the `ingest-csv` spec with Xlsx_Rows and without byte ranges.
- **Header_Row**: the first non-blank row of a sheet whose non-blank cells are all text cells.
- **Default_Sheet**: the first sheet that has a Header_Row.
- **Cell_Text**: the formatted text of a cell (SheetJS `w`), else the raw value of the cell as text; a blank cell has the Cell_Text "".
- **Merged_Range**: a range of merged cells in a sheet. Only its anchor (top-left) cell holds a value.
- **Record_Extractor**: `extractRecords(table, columnMap)` in `packages/formats/src/csv/extract.ts`, widened to take the sheet name.
- **Cell_Location**: the Record location `{kind: "cell", sheet, row, columns, findings?}`, where `findings` is optional and stored in the `location` jsonb column.
- **Postcode_Column**: a column whose header matches post code, postcode, zip, PLZ, postleitzahl, code postal, CAP, CP, postnummer or postinumero.
- **Account_Column**: a column whose header matches account, acct, konto, IBAN, compte or rekening.
- **Chromium_Zip_Pattern**: the `zip` pattern of the committed snapshot `data/chromium-i18n/<CC>.json`.
- **Finding**: a coded, machine-readable report of a condition in a file or a value. A Finding code starts with `ingest.xlsx.`.
- **Formula_Escaper**: `escapeCell` in `packages/core/src/export/escape-cell.ts`.
- **Upload_Guard**: `guardUpload(bytes, declaredKind)` in `packages/core/src/ingest/guard.ts`, owned by the `security-baseline` spec.
- **Zip_Directory_Reader**: `readZipDirectory` in `packages/core/src/ingest/guard.ts`.
- **Upload_Service**: the upload route code in `apps/server/src/ingest/`, owned by the `ingest` spec.
- **Parse_Worker**: the ingest worker thread `apps/server/src/ingest/parse-worker.ts`.
- **Xlsx_Parse_Job**: the pg-boss job `ingest.parse-xlsx`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.
- **Xlsx_Fixture_Generator**: `fixtures/ingest/xlsx/make-fixtures.ts`.
- **Kiro_Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Pin the spreadsheet library

**User Story:** As a security reviewer, I want the spreadsheet library pinned to the maintained release, so that no dependency carries the advisories of npm `xlsx` 0.18.5.

#### Acceptance Criteria

1. THE Formats_Package and `apps/server` SHALL declare the Sheetjs_Library as a dependency from the `cdn.sheetjs.com` tarball URL.
2. THE `package-lock.json` SHALL hold an `integrity` value for the Sheetjs_Library entry.
3. THE `package-lock.json` SHALL resolve no dependency to npm `xlsx@0.18.5`.
4. THE Formats_Package SHALL import the Sheetjs_Library only in files under `packages/formats/src/xlsx/`.
5. THE Xlsx_Parser and the Xlsx_Writer SHALL use the book type `xlsx` only.

### Requirement 2: Parse a workbook into a table

**User Story:** As an AP clerk, I want my workbook read as a table, so that its rows can be structured and reviewed.

#### Acceptance Criteria

1. WHEN the Xlsx_Parser receives the bytes of a workbook, THE Xlsx_Parser SHALL return `{ ok: true, sheets, table, findings }`, where `sheets` lists the name of every sheet and `table` is an Xlsx_Table.
2. THE Xlsx_Parser SHALL set the Cell_Text of each cell to the formatted text of the cell, else the raw value of the cell as text, and "" for a blank cell.
3. THE Xlsx_Parser SHALL return no blank row in `rows`.
4. THE Xlsx_Parser SHALL set `index` and `sheetRow` of each Xlsx_Row to the 1-based row number of that row in the sheet.
5. THE Xlsx_Parser SHALL take the first non-blank row of a sheet whose non-blank cells are all text cells as the Header_Row, and the non-blank rows after it as `rows`.
6. WHEN no `sheet` option is given, THE Xlsx_Parser SHALL read the Default_Sheet.
7. WHEN the `sheet` option names a sheet of the workbook, THE Xlsx_Parser SHALL read that sheet.
8. WHILE a sheet holds a Merged_Range, THE Xlsx_Parser SHALL return the value of the anchor cell in the anchor position and "" in every other cell of the range.
9. IF the bytes cannot be read as a workbook, THEN THE Xlsx_Parser SHALL return `{ ok: false, findings }` with the Finding `ingest.xlsx.unreadable`.
10. IF the selected sheet, or every sheet when none is selected, has no Header_Row, THEN THE Xlsx_Parser SHALL return `{ ok: false, sheets, findings }` with the Finding `ingest.xlsx.no_header`.
11. IF the `sheet` option names a sheet that the workbook does not hold, THEN THE Xlsx_Parser SHALL return `{ ok: false, sheets, findings }` with the Finding `ingest.xlsx.sheet_not_found`.
12. THE Xlsx_Parser SHALL perform no I/O.

### Requirement 3: Classify a workbook by content

**User Story:** As an AP clerk, I want a file in another spreadsheet format named for what it is, so that I know to export it as `.xlsx`.

#### Acceptance Criteria

1. WHEN the Xlsx_Classifier receives bytes, THE Xlsx_Classifier SHALL return `xlsx` for a ZIP with `[Content_Types].xml` and `xl/workbook.xml` whose workbook main content type is the spreadsheetml `sheet.main+xml`.
2. WHEN the bytes start with the OLE2 magic, THE Xlsx_Classifier SHALL return `xls`.
3. WHEN the central directory of a ZIP holds `xl/workbook.bin`, THE Xlsx_Classifier SHALL return `xlsb`.
4. WHEN the central directory of a ZIP holds `mimetype` and `content.xml` and no `[Content_Types].xml`, THE Xlsx_Classifier SHALL return `ods`.
5. WHEN the central directory of a ZIP holds `xl/vbaProject.bin`, or the workbook main content type contains `macroEnabled`, THE Xlsx_Classifier SHALL return `xlsm`.
6. WHEN the bytes match none of the formats, THE Xlsx_Classifier SHALL return `undefined`.
7. THE Xlsx_Classifier SHALL read the ZIP central directory with the Zip_Directory_Reader and SHALL inflate only `[Content_Types].xml`, with a cap on the output size.
8. THE Xlsx_Classifier SHALL perform no I/O.

### Requirement 4: Refuse the other spreadsheet formats

**User Story:** As an AP clerk, I want an `.xls`, `.xlsb`, `.xlsm` or `.ods` upload refused with a clear reason, so that I can re-export the file as `.xlsx`.

#### Acceptance Criteria

1. THE Upload_Service SHALL treat the file extensions `.xls`, `.xlsb`, `.xlsm` and `.ods` as the declared upload kind `xlsx`.
2. WHEN a file with a declared kind `xlsx` is uploaded, THE Upload_Service SHALL run the Upload_Guard ZIP checks (entries, size, ratio, paths) first and then run the Xlsx_Classifier.
3. IF the Xlsx_Classifier returns `xls`, THEN THE Upload_Service SHALL return a Problem_Response with status 415 and type `urn:4x35:problem:upload.xls_not_supported`.
4. IF the Xlsx_Classifier returns `xlsb`, THEN THE Upload_Service SHALL return a Problem_Response with status 415 and type `urn:4x35:problem:upload.xlsb_not_supported`.
5. IF the Xlsx_Classifier returns `xlsm`, THEN THE Upload_Service SHALL return a Problem_Response with status 415 and type `urn:4x35:problem:upload.xlsm_not_supported`.
6. IF the Xlsx_Classifier returns `ods`, THEN THE Upload_Service SHALL return a Problem_Response with status 415 and type `urn:4x35:problem:upload.ods_not_supported`.
7. WHEN the Upload_Service refuses a format under criteria 4.3 to 4.6, THE Upload_Service SHALL write no batch and no Record.

### Requirement 5: Write new columns into the original workbook

**User Story:** As a treasury analyst, I want the corrected list in my original workbook, so that the ERP imports it without remapping.

#### Acceptance Criteria

1. WHEN the Xlsx_Writer receives the original bytes, a sheet name, the new columns and the values by sheet row, THE Xlsx_Writer SHALL return `{ ok: true, bytes }`.
2. THE Xlsx_Writer SHALL read the original workbook with its formulas and number formats.
3. THE Xlsx_Writer SHALL append the new header cells on the Header_Row after the last used column and the new values of each sheet row after the last used column.
4. THE Xlsx_Writer SHALL leave the value, the type and the formula text of every original cell unchanged.
5. THE Xlsx_Writer SHALL keep every sheet other than the named sheet.
6. THE Xlsx_Writer SHALL write the whole workbook with the book type `xlsx` on every call, and SHALL NOT return the original bytes as a shortcut when no value is given.
7. IF the named sheet is not in the workbook, THEN THE Xlsx_Writer SHALL return `{ ok: false, findings }` with the Finding `ingest.xlsx.sheet_not_found` and no bytes.
8. THE Xlsx_Writer SHALL perform no I/O.

### Requirement 6: Escape new values against formula injection

**User Story:** As a security reviewer, I want every new value stored as text, so that the corrected list cannot run a formula when it is opened.

#### Acceptance Criteria

1. THE Xlsx_Writer SHALL set every new cell, header cells included, as a text cell whose value is the Formula_Escaper result for the new value.
2. THE Xlsx_Writer SHALL write no new cell as a formula.
3. WHEN a new value starts with `=`, `+`, `-` or `@`, THE Xlsx_Writer SHALL store the Formula_Escaper result of the value as text.
4. THE Xlsx_Writer SHALL leave an original cell unchanged when the cell starts with `=`, `+`, `-` or `@`.

### Requirement 7: Report lost leading zeros

**User Story:** As an AP clerk, I want a warning when Excel dropped the leading zeros of a postcode or account number, so that I do not send a wrong address or account.

#### Acceptance Criteria

1. WHEN a numeric non-date cell holds a non-negative integer, and its column is a Postcode_Column or an Account_Column, or the other values of the column include an all-digit text value with a leading zero, THE Leading_Zero_Check SHALL compare the digit count of the cell with the expected length.
2. WHERE the column is a Postcode_Column and the row has a country whose Chromium_Zip_Pattern is digits only of a fixed length, THE Leading_Zero_Check SHALL take that length as the expected length.
3. WHERE the expected length is not set by criterion 7.2, THE Leading_Zero_Check SHALL take the length of the longest all-digit value in the column as the expected length.
4. IF the digit count of the cell is below the expected length, THEN THE Leading_Zero_Check SHALL return the Finding `ingest.xlsx.leading_zero_lost` with `row`, `column`, `digits` and `expected`.
5. THE Leading_Zero_Check SHALL leave the value of every cell unchanged and SHALL NOT pad it.
6. WHEN the Xlsx_Parse_Job stores a Record, THE Xlsx_Parse_Job SHALL store the Findings of the Record's row in `location.findings` of the Cell_Location.
7. WHEN a fixture holds the number `1234` in the postcode column of a German row, THE Leading_Zero_Check SHALL return `ingest.xlsx.leading_zero_lost` for that cell and the Record SHALL keep the value `1234`.

### Requirement 8: Extract records from a sheet

**User Story:** As an AP clerk, I want each row of the sheet turned into a record, so that structuring starts from what I uploaded.

#### Acceptance Criteria

1. WHEN the Record_Extractor receives an Xlsx_Table, the sheet name and a column map, THE Record_Extractor SHALL return one record per data row with the Cell_Location `{kind: "cell", sheet, row: sheetRow, columns}`.
2. THE Record_Extractor SHALL take the original lines, the name and the country hint from the Cell_Text of the cells, copied exactly as read.
3. THE Record_Extractor SHALL keep the location `{kind: "cell", sheet: null, row, columns}` for a CSV table.

### Requirement 9: Accept XLSX through the upload route

**User Story:** As an AP clerk, I want to upload a workbook like a CSV, so that its addresses reach the structuring step.

#### Acceptance Criteria

1. WHEN a valid `.xlsx` file is uploaded, THE Upload_Service SHALL create a batch of kind `master_list` with format `xlsx`, encoding `utf-8`, and delimiter and EOL null, and enqueue the Xlsx_Parse_Job in the upload transaction.
2. THE Parse_Worker SHALL hold an entry with `format: "xlsx"` beside the CSV, pain.001 and MT101 entries, with the same limits.
3. WHEN the Xlsx_Parse_Job runs, THE Xlsx_Parse_Job SHALL store one Record per data row of the Default_Sheet and then fan out the country structuring jobs as the CSV parse job does.
4. WHEN the Xlsx_Parse_Job runs again for the same batch, THE Xlsx_Parse_Job SHALL leave the stored records unchanged, with the job idempotent by (batch, core-minimal, parse, 0).
5. WHEN a two-sheet workbook is uploaded through the API, THE Xlsx_Parse_Job SHALL create Records from the Default_Sheet with the location `{sheet, row, columns}`.

### Requirement 10: Limits and failure

**User Story:** As an AP clerk, I want a clear reason when a workbook cannot be used, so that I know how to fix the upload.

#### Acceptance Criteria

1. IF the Xlsx_Parser returns the Finding `ingest.xlsx.unreadable`, THEN THE Upload_Service SHALL move the batch to `failed` with the reason `xlsx.unreadable`.
2. IF the Xlsx_Parser returns the Finding `ingest.xlsx.no_header`, THEN THE Upload_Service SHALL move the batch to `failed` with the reason `xlsx.no_header`.
3. IF the Default_Sheet has no address column in the column map, THEN THE Upload_Service SHALL move the batch to `failed` with the reason `xlsx.no_address_columns`.
4. IF the Default_Sheet has more than 20,000 data rows, THEN THE Upload_Service SHALL move the batch to `failed` with the reason `rows.limit`.
5. IF the Parse_Worker times out or crashes, THEN THE Upload_Service SHALL move the batch to `failed` with the reason `parse.timeout` or `parse.crashed`.
6. IF the rows of the upload exceed the daily row quota of the workspace, THEN THE Upload_Service SHALL move the batch to `failed` with the reason `quota.rows_per_day`.
7. WHEN the Upload_Service moves a batch to `failed` under criteria 10.1 to 10.6, THE Upload_Service SHALL return a Problem_Response with status 422 that carries the batch id and the reason, and SHALL enqueue no Xlsx_Parse_Job.

### Requirement 11: Prove the round-trip with properties

**User Story:** As a reviewer, I want the round-trip invariants proven by property tests, so that the codec cannot silently alter a workbook.

#### Acceptance Criteria

1. FOR ALL generated workbooks, reading a workbook, writing it with no new values and reading it again SHALL return the same sheets, headers, cell values and cell types for every original cell (`P-XLSX-1`).
2. FOR ALL generated workbooks and new columns, after the Xlsx_Writer appends the new columns, every original cell SHALL keep its value, its type and its formula text (`P-XLSX-2`).
3. FOR ALL generated new values that start with `=`, `+`, `-` or `@`, the Xlsx_Writer SHALL store the value as escaped text and never as a formula (`P-XLSX-3`).
4. THE test suite SHALL run each of `P-XLSX-1`, `P-XLSX-2` and `P-XLSX-3` as one fast-check test with at least 300 runs.
5. THE test suite SHALL generate workbooks with strings, numbers, booleans, dates, formulas, empty cells and non-Latin text.
6. THE design SHALL record, for each of the three properties, one planted bug that makes the property fail, with its counterexample and seed.

### Requirement 12: Provide synthetic fixtures

**User Story:** As a developer, I want fictional workbook fixtures, so that tests never touch real parties.

#### Acceptance Criteria

1. THE Xlsx_Fixture_Generator SHALL generate, in `fixtures/ingest/xlsx/` with the Sheetjs_Library, a two-sheet workbook whose first sheet has no Header_Row, with merged header cells, dates, numeric postcodes including a German row with the number `1234`, formulas and non-Latin text.
2. THE Xlsx_Fixture_Generator SHALL generate one `.xls` file, one `.xlsb` file, one `.xlsm` file and one `.ods` file.
3. THE Xlsx_Fixture_Generator SHALL use fictional names and addresses only.
4. WHEN the Xlsx_Fixture_Generator runs with `--check`, THE Xlsx_Fixture_Generator SHALL rebuild each fixture in memory and compare the parsed content of the rebuilt fixture with the file on disk.

### Requirement 13: Integration tests

**User Story:** As a reviewer, I want the upload behaviour proven on the local Postgres, so that the route and the codec are known to work together.

#### Acceptance Criteria

1. WHEN the `.xls`, `.xlsb`, `.xlsm` and `.ods` fixtures are uploaded, THE integration test SHALL check a Problem_Response with a distinct type for each and no batch and no Record written.
2. WHEN the two-sheet fixture is uploaded, THE integration test SHALL check that the Records come from the Default_Sheet with the location `{sheet, row, columns}`.

### Requirement 14: Traceability and module boundary

**User Story:** As a reviewer, I want the spec and its log in the repo, so that the ticket's work can be audited.

#### Acceptance Criteria

1. THE Kiro spec SHALL exist at `.kiro/specs/ingest-xlsx/` with the properties `P-XLSX-1`, `P-XLSX-2` and `P-XLSX-3` named.
2. THE Kiro_Usage_Log SHALL hold an entry for the `ingest-xlsx` spec with the date, the ticket M2-02, the surface, what ran, the Kiro version and the credits used.
3. THE Formats_Package SHALL contain no database access and no network access in `packages/formats/src/xlsx/`.
