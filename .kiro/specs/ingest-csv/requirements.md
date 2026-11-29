`ingest-csv` extends `ingest` for the CSV format. `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-csv` owns the codec.

# Requirements Document

## Introduction

Ticket M2-01 (ADR 0001, ADR 0011), pillar P1 "ingest anything, round-trip its layout". The corrected supplier or employee list must re-import into the ERP without remapping. M1-07 shipped a thin UTF-8-only CSV path in the `ingest` spec. This spec replaces it with a CSV codec in the new workspace `packages/formats`: detect the file's encoding, delimiter, quote character, EOL and BOM, parse it with byte ranges, extract records, and write new columns back in the original layout with the original cells untouched.

The `ingest` spec keeps the upload route, dedup and the parse job. This spec changes only what those steps call for CSV: format detection and parsing replace the UTF-8-only parse, and the batch stores the detected format.

Out of scope: XLSX (M2-02), column auto-detection and the mapping UI (M2-05), the export endpoint and audit report (M2-22), and any change to the original cells of a row.

## Glossary

- **Formats_Package**: the workspace `packages/formats`, pure (no DB access, no I/O), created by this ticket (ADR 0001).
- **Csv_Detector**: `detectCsvFormat(bytes)` in `packages/formats/src/csv/`.
- **Csv_Parser**: `parseCsv(bytes, format)` in `packages/formats/src/csv/`.
- **Record_Extractor**: `extractRecords(table, columnMap)` in `packages/formats/src/csv/`.
- **Csv_Writer**: `writeCsv(originalBytes, format, newColumns, valuesByRow)` in `packages/formats/src/csv/`.
- **Csv_Format**: the detected layout of a file: encoding, BOM presence, delimiter, quote character and EOL.
- **Supported_Encodings**: UTF-8 with or without BOM, UTF-16LE with BOM, UTF-16BE with BOM, Windows-1252, ISO-8859-1 and Shift_JIS.
- **Supported_Delimiters**: comma, semicolon, tab and pipe.
- **Supported_EOLs**: `\r\n`, `\n` and `\r`.
- **Parsed_Table**: the result of the Csv_Parser: headers and rows, each row with its index, cells and byte range in the original bytes.
- **Byte_Range**: the start and end offsets of a row in the original bytes.
- **Finding**: a coded, machine-readable report of a condition in a file or a value. A Finding code starts with `ingest.csv.`.
- **Column_Map**: the mapping from header names to the record fields name, address lines and country. Until M2-05 lands, the Column_Map is the one M1-07 uses.
- **Formula_Escaper**: the formula-escaping helper from M1-08.
- **Upload_Service**: the upload route code in `apps/server/src/ingest/`, owned by the `ingest` spec.
- **Parse_Job**: the pg-boss job `ingest.parse-csv`, owned by the `ingest` spec.
- **Csv_Fixture_Generator**: `fixtures/ingest/csv/make-fixtures.ts`.
- **Kiro_Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Detect the CSV format

**User Story:** As an AP clerk, I want the file's encoding and layout recognised, so that my list is read correctly whatever system exported it.

#### Acceptance Criteria

1. WHEN the Csv_Detector receives the bytes of a file, THE Csv_Detector SHALL return the encoding from the Supported_Encodings, the delimiter from the Supported_Delimiters, the quote character, the EOL from the Supported_EOLs and whether a BOM is present.
2. IF the Csv_Detector finds more than one plausible value for the encoding, delimiter, quote character or EOL, THEN THE Csv_Detector SHALL return the candidates and a Finding and SHALL NOT select a value silently.
3. IF no Supported_Encodings candidate decodes the bytes, THEN THE Csv_Detector SHALL return a Finding and no format.
4. THE Csv_Detector SHALL return the same Csv_Format for the same bytes (`P-CSV-3`).
5. FOR ALL byte sequences, calling the Csv_Detector twice SHALL produce results with the same encoding, delimiter, quote character, EOL and BOM (`P-CSV-3`, at least 500 runs).
6. THE Csv_Detector SHALL perform no I/O.

### Requirement 2: Parse the CSV with byte ranges

**User Story:** As an AP clerk, I want every row kept exactly where it was in the file, so that the corrected list can be written back without altering my rows.

#### Acceptance Criteria

1. WHEN the Csv_Parser receives bytes and a Csv_Format, THE Csv_Parser SHALL return a Parsed_Table with the headers and, for each row, its index, its cells and its Byte_Range in the original bytes.
2. WHILE a quoted field contains a delimiter, a quote character or a line break, THE Csv_Parser SHALL keep the field in one cell of one row.
3. THE Csv_Parser SHALL set the Byte_Range of a row to cover the row and its EOL in the original bytes, including the BOM in the offsets.
4. IF the bytes contain a malformed quote, THEN THE Csv_Parser SHALL return a Finding that names the row.
5. THE Csv_Parser SHALL perform no I/O.

### Requirement 3: Extract records

**User Story:** As an AP clerk, I want each row turned into a record with its original lines, so that structuring starts from what I uploaded.

#### Acceptance Criteria

1. WHEN the Record_Extractor receives a Parsed_Table and a Column_Map, THE Record_Extractor SHALL return one record per data row with the location `{row, columns}`, the party role, the name, the original lines and the country hint.
2. THE Record_Extractor SHALL store the original lines as correct UTF-8 text decoded from the file's encoding.
3. WHERE the Column_Map is the M1-07 Column_Map, THE Record_Extractor SHALL detect the columns by the header names the `ingest` spec defines.

### Requirement 4: Write new columns in the original layout

**User Story:** As a treasury analyst, I want the corrected list in its original layout, so that the ERP imports it without remapping.

#### Acceptance Criteria

1. WHEN the Csv_Writer receives the original bytes, the Csv_Format, the new columns and the values by row, THE Csv_Writer SHALL return bytes in the original encoding, delimiter, quoting and EOL, with the BOM kept.
2. THE Csv_Writer SHALL derive the quote style and the BOM from the immutable original bytes at write time and SHALL add no column to the `batches` table.
3. THE Csv_Writer SHALL leave every original cell untouched and write only the new columns.
4. WHEN a new value contains the delimiter, the quote character, CR or LF, THE Csv_Writer SHALL quote the value with the file's quote character.
5. WHEN the original file quotes every header field, THE Csv_Writer SHALL quote every new value.

### Requirement 5: Unencodable values

**User Story:** As a treasury analyst, I want a clear finding when a value cannot be written in the file's encoding, so that no character is silently lost.

#### Acceptance Criteria

1. IF a new value contains a character that the original encoding cannot represent, THEN THE Csv_Writer SHALL return the Finding `ingest.csv.unencodable_value` that names the row and the column and SHALL write no bytes.
2. IF a new value contains a character that the original encoding cannot represent, THEN THE Csv_Writer SHALL NOT replace the character with a substitute or drop it.

### Requirement 6: Formula escaping

**User Story:** As a security reviewer, I want new values escaped against formula injection, so that the corrected list is safe to open in a spreadsheet.

#### Acceptance Criteria

1. WHEN a new value starts with `=`, `+`, `-` or `@`, THE Csv_Writer SHALL escape the value with the Formula_Escaper.
2. THE Csv_Writer SHALL pass every new value and every new header name through the Formula_Escaper before writing.
3. THE Csv_Writer SHALL leave an original cell unchanged when the cell starts with `=`, `+`, `-` or `@`.

### Requirement 7: Round-trip of an unchanged table

**User Story:** As an AP clerk, I want an unchanged file to come back byte for byte, so that I can trust the codec with my layout.

#### Acceptance Criteria

1. WHEN a Parsed_Table is decoded and encoded again without a change, THE Formats_Package SHALL return the original bytes.
2. FOR ALL generated tables in every encoding of the Supported_Encodings, decoding and encoding an unchanged table SHALL produce the original bytes (`P-CSV-1`, at least 500 runs).
3. WHEN a Shift_JIS fixture with Japanese addresses or a Windows-1252 fixture with `ø`, `é` and `ß` has no value change, THE Formats_Package SHALL return bytes identical to the fixture.

### Requirement 8: Original rows are an unchanged prefix

**User Story:** As a treasury analyst, I want every original row preserved inside the written row, so that only appended cells differ.

#### Acceptance Criteria

1. WHEN the Csv_Writer writes new columns, THE Csv_Writer SHALL produce, for every original row, a written row whose first bytes are the original bytes of that row without its EOL.
2. FOR ALL generated tables in every encoding of the Supported_Encodings, after writing new columns every original row's bytes SHALL be an unchanged prefix of the written row, and only the appended cells and the header extension SHALL differ (`P-CSV-2`, at least 500 runs).
3. WHEN a Shift_JIS fixture or a Windows-1252 fixture is written with appended columns, THE Formats_Package SHALL satisfy the prefix property of criterion 8.2.

### Requirement 9: Generated tables cover the messy cases

**User Story:** As a maintainer, I want the property tests to cover real CSV mess, so that the codec is proven on awkward files.

#### Acceptance Criteria

1. THE property tests for `P-CSV-1`, `P-CSV-2` and `P-CSV-3` SHALL generate tables with quotes, embedded delimiters, embedded newlines, empty cells and non-ASCII text in every encoding of the Supported_Encodings.

### Requirement 10: Format detection on the fixtures

**User Story:** As a maintainer, I want every encoding, delimiter and EOL covered by a fixture, so that detection is checked on realistic files.

#### Acceptance Criteria

1. THE Csv_Fixture_Generator SHALL generate, in `fixtures/ingest/csv/`, at least one fixture for each encoding of the Supported_Encodings, each delimiter of the Supported_Delimiters and each EOL of the Supported_EOLs from UTF-8 sources with fictional names and addresses.
2. WHEN the Csv_Fixture_Generator runs again on the same sources, THE Csv_Fixture_Generator SHALL generate identical files.
3. WHEN the Csv_Detector receives a fixture from `fixtures/ingest/csv/`, THE Csv_Detector SHALL return the expected encoding, delimiter, quote character, EOL and BOM of that fixture.

### Requirement 11: Limits and failure

**User Story:** As an AP clerk, I want a clear rejection when a file is too large or cannot be read, so that I know why my upload failed.

#### Acceptance Criteria

1. IF an upload has more than 20,000 data rows, THEN THE Upload_Service SHALL return a Problem_Response, as defined in the `ingest` spec, and move the batch to `failed` with a reason.
2. IF the bytes of an upload cannot be decoded, THEN THE Upload_Service SHALL return a Problem_Response, as defined in the `ingest` spec, and move the batch to `failed` with a reason.
3. WHEN the Upload_Service moves a batch to `failed` under criterion 11.1 or 11.2, THE Upload_Service SHALL enqueue no Parse_Job for that batch.

### Requirement 12: Store the detected format on the batch

**User Story:** As a treasury analyst, I want the batch to remember the detected layout, so that the export can use it.

#### Acceptance Criteria

1. WHEN the Upload_Service accepts a CSV upload, THE Upload_Service SHALL store the detected encoding, delimiter and EOL in the `encoding`, `delimiter` and `eol` columns of the batch row.

### Requirement 13: Records from a non-UTF-8 upload

**User Story:** As an AP clerk, I want addresses from a legacy-encoded file to arrive readable, so that structuring works on correct text.

#### Acceptance Criteria

1. WHEN a Windows-1252 CSV is uploaded through the API, THE Parse_Job SHALL create records whose original lines are correct UTF-8 text.

### Requirement 14: Module boundaries

**User Story:** As a maintainer, I want the codec to stay pure, so that it can run anywhere the server needs it.

#### Acceptance Criteria

1. THE Formats_Package SHALL contain no database access.

### Requirement 15: Spec traceability

**User Story:** As a reviewer, I want the spec session logged, so that the Kiro usage is traceable.

#### Acceptance Criteria

1. THE Kiro_Usage_Log SHALL contain an entry for the `ingest-csv` spec with the date, the ticket M2-01, the surface, what ran, the Kiro version and the credits used.
2. THE spec's `design.md` SHALL record, for each of `P-CSV-1`, `P-CSV-2` and `P-CSV-3`, the planted bug the property caught and its seed.
