`ingest-xlsx` is a child of the parent spec [`ingest`](../ingest/requirements.md). `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-xlsx` owns the XLSX codec.

# Implementation Plan: ingest-xlsx

## Overview

Ticket M2-02 adds the XLSX codec to the pure workspace `packages/formats` (`parse`, `write`, `leading-zero`, with `detect` and `types` already present), proves P-XLSX-1, P-XLSX-2 and P-XLSX-3 with fast-check, generates reproducible fixtures, and wires the codec into the `ingest` spec's upload route and parse job. Language: TypeScript 6.0.x, strict, ESM, no `any`.

Some pieces already exist in the repo. Tasks marked verify/complete start from what is there and change only what is missing. Do not recreate these files:
- `packages/formats/src/xlsx/detect.ts` and `types.ts`.
- The SheetJS 0.20.3 dependency in `packages/formats/package.json` and `apps/server/package.json`.
- The ZIP checks and `kindFromFileName` mapping in `packages/core/src/ingest/guard.ts`. The `ZipEntry` `method` and `offset` fields were added by this ticket (M2-02, additive).

Hot files (coordinate, one ticket at a time): `package-lock.json` is touched only by task 2.1. The `"cell"` variant of `RecordLocationSchema` in `packages/core/src/entities/record.ts` is touched only by task 11.1. `packages/db/src/schema/*` and `drizzle/` are not touched: `location` is already `jsonb` and `batches.encoding`, `delimiter` and `eol` exist since M1-02. If a task finds it needs a schema change, stop and coordinate instead of editing them. `packages/core/src/ingest/guard.ts` belongs to the `security-baseline` spec; M2-02's only changes there are the additive `ZipEntry` fields and the spreadsheet extensions in `kindFromFileName`.

Tasks that edit the same file sit in different waves.

## Tasks

- [x] 1. Spec committed and format-valid (M2-02)
  - [x] 1.1 Validate and commit the spec
    - Run `validate_spec_format` on `requirements.md`, `design.md` and `tasks.md` and fix every error
    - Commit `.kiro/specs/ingest-xlsx/{requirements.md,design.md,tasks.md,.config.kiro}`
    - _Requirements: R14.1_

- [x] 2. Pin SheetJS (M2-02)
  - [x] 2.1 Verify and complete the SheetJS dependency (coordinated: `package-lock.json` is a hot file)
    - Confirm `packages/formats/package.json` and `apps/server/package.json` both declare `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`; add it to either one that lacks it
    - Run `npm ls xlsx -w apps/server` and confirm 0.20.3 resolved from `cdn.sheetjs.com`
    - Confirm the `package-lock.json` entry for the tarball holds an `integrity` value, and that no entry resolves npm `xlsx@0.18.5`; change the lockfile only if one of these fails
    - Add a test in `packages/formats/test/sheetjs-pin.test.ts` that reads `package-lock.json` and asserts the `integrity` value and the absence of `xlsx@0.18.5`
    - _Requirements: R1.1, R1.2, R1.3_

- [x] 3. Types, purity and the SheetJS import boundary (M2-02)
  - [x] 3.1 Verify and complete `packages/formats/src/xlsx/types.ts` and `index.ts`
    - Check `types.ts` against `design.md`: `XlsxFinding`, `XlsxRow` (`index`, `sheetRow`, `cells`, plus per-cell SheetJS type), `XlsxTable` (`sheet`, `headers`, `header`, `rows`, `findings`), `XlsxParseResult`, `XlsxWriteResult`, `WorkbookFormat`; add what is missing, change nothing that `detect.ts` already uses
    - Add the `XLSX_FINDINGS` constant with `ingest.xlsx.unreadable`, `ingest.xlsx.no_header`, `ingest.xlsx.sheet_not_found` and `ingest.xlsx.leading_zero_lost`
    - Create `packages/formats/src/xlsx/index.ts` exporting `classifyWorkbook`, `parseXlsx`, `writeXlsx`, `checkLeadingZeros`, the finding codes and the types, and re-export from the package entry point so `apps/server` imports `@4x35/formats`
    - _Requirements: R2.1, R14.3_

  - [x] 3.2 Extend `packages/formats/test/purity.test.ts`
    - No file under `packages/formats/src/xlsx/` imports a DB, framework or Node I/O or network module (`fs`, `net`, `http`, `pg`, `drizzle-orm`)
    - Only files under `packages/formats/src/xlsx/` import the Sheetjs_Library (scan all of `packages/formats/src`)
    - _Requirements: R1.4, R2.12, R3.8, R5.8, R14.3_

- [x] 4. Classification and refusal inputs (M2-02)
  - [x] 4.1 Verify and complete `classifyWorkbook` in `packages/formats/src/xlsx/detect.ts`
    - Confirm the `ZipEntry` `method` and `offset` change in `packages/core/src/ingest/guard.ts` is committed; if it is not, stop and coordinate with the `security-baseline` owner instead of re-deriving it
    - Check each rule of R3 against the existing code: `xlsx` by `[Content_Types].xml` plus `xl/workbook.xml` with the `sheet.main+xml` content type, `xls` by OLE2 magic, `xlsb` by `xl/workbook.bin`, `ods` by `mimetype` plus `content.xml` and no `[Content_Types].xml`, `xlsm` by `xl/vbaProject.bin` or a `macroEnabled` main type, `undefined` otherwise
    - Confirm only `[Content_Types].xml` is inflated, with an output cap; fix gaps in place
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8_

  - [x] 4.2 Verify and extend `detect.test.ts`
    - One example per `WorkbookFormat` and `undefined` for a non-spreadsheet ZIP; `xlsm` by both signals; `[Content_Types].xml` inflate cap respected
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7_

- [x] 5. Parser (M2-02)
  - [x] 5.1 Implement `parseXlsx` in `packages/formats/src/xlsx/parse.ts`
    - Follow the ten steps in `design.md`: `X.read` with `cellDates`, `cellFormula` and `cellNF`; catch a throw as `ingest.xlsx.unreadable`; sheet list in order; Header_Row is the first non-blank row whose non-blank cells are all text; Default_Sheet is the first sheet with a Header_Row
    - Build Cell_Text from `w`, else the raw value as text, `""` for a blank cell; fill merged ranges with the anchor value in the anchor position and `""` elsewhere; drop blank rows; set `index` and `sheetRow` to the 1-based sheet row
    - Return `ingest.xlsx.sheet_not_found` for an absent named sheet and `ingest.xlsx.no_header` when no candidate sheet has a Header_Row; run `checkLeadingZeros` and attach its findings to `table.findings`
    - Import SheetJS only inside `packages/formats/src/xlsx/`; book type `xlsx` only; no I/O
    - _Requirements: R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R2.12_

  - [x] 5.2 Write unit tests in `packages/formats/src/xlsx/parse.test.ts`
    - Two-sheet workbook with no Header_Row on sheet 1 selects sheet 2; merged header range yields anchor value and blank siblings; named sheet present and absent; date and formula cells give formatted text; blank rows dropped; corrupt bytes give `ingest.xlsx.unreadable`; all-numeric first row gives `ingest.xlsx.no_header`
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11_

- [x] 6. Leading-zero check (M2-02)
  - [x] 6.1 Implement `checkLeadingZeros` in `packages/formats/src/xlsx/leading-zero.ts`
    - Match Postcode_Column and Account_Column headers against the closed word lists in the glossary, case-insensitive and trimmed; also put a column in scope when another value is an all-digit text with a leading zero
    - Expected length: the digits-only fixed-length `zip` pattern of the row's country from `data/chromium-i18n/<CC>.json` (filtered at load by an exact `\d{n}` match), else the longest all-digit value in the column
    - Emit `ingest.xlsx.leading_zero_lost` with `row`, `column`, `digits` and `expected` for a numeric non-date non-negative integer cell with fewer digits than expected; never change or pad a value
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5_

  - [x] 6.2 Write unit tests in `packages/formats/src/xlsx/leading-zero.test.ts`
    - The ticket's AC 4 case: `1234` in the postcode column of a German row yields the finding and the value stays `1234`
    - Column with no country falls back to the longest-value rule; a quantity column that is neither postcode nor account gives no finding; a country with a non-fixed-length zip pattern falls back without error; a date cell is never flagged
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.7_

- [x] 7. Writer (M2-02)
  - [x] 7.1 Implement `writeXlsx` in `packages/formats/src/xlsx/write.ts`
    - Read with `cellDates`, `cellFormula` and `cellNF`; return `ingest.xlsx.sheet_not_found` and no bytes for an absent sheet
    - Append new header cells on the Header_Row and new values on each data row after the last used column; every new cell, headers included, is `{t: "s", v: escapeCell(value)}`, never a formula; rows with no entry in `valuesByRow` get empty text cells
    - Never write to an original address; keep every other sheet; call `X.write` with book type `xlsx` on every call and never return `originalBytes` as a shortcut; no I/O
    - _Requirements: R1.5, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R6.1, R6.2, R6.3, R6.4_

  - [x] 7.2 Write unit tests in `packages/formats/src/xlsx/write.test.ts`
    - Absent sheet gives `sheet_not_found` and no bytes; zero new columns still produces re-serialised bytes (no shortcut); a new header starting with `=` is escaped; an original cell starting with `=`, `+`, `-` or `@` is unchanged; other sheets are kept; rows with no entry are padded
    - _Requirements: R5.1, R5.5, R5.6, R5.7, R6.1, R6.3, R6.4_

- [x] 8. Shared test support (M2-02)
  - [x] 8.1 Build the domain arbitraries in `packages/formats/src/xlsx/test-support.ts`
    - `cellText` mixing CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, whitespace runs of 3 or more, tabs, non-breaking spaces, and lengths around 15, 16, 17; 34, 35, 36; 69, 70, 71
    - `xlsxCellValue` for strings, numbers, booleans, dates (1950 to 2100), simple formulas and empty cells; `xlsxWorkbook` of 1 to 3 sheets with distinct text headers and 0 to 50 data rows; `newColumnValues` with forced `=`, `+`, `-`, `@` prefixes and plain values; no bare `fc.string()`
    - _Requirements: R11.5_

- [x] 9. Property tests P-XLSX-1, P-XLSX-2 and P-XLSX-3 (M2-02)
  - [x] 9.1 Write property test P-XLSX-1 in `packages/formats/src/xlsx/round-trip.property.test.ts`
    - **Property 1: Unchanged round-trip (P-XLSX-1)**
    - **Validates: P-XLSX-1**
    - Test name contains `P1` and `P-XLSX-1`; `numRuns` at least 300; comment tag `**Feature: ingest-xlsx, Property 1: ...**`
    - Plant the bug from the `design.md` table (Header_Row taken from the first row instead of searched), run the test, record the counterexample and seed in the `design.md` table, then restore the real code and confirm it passes
    - _Requirements: R11.1, R11.4, R11.5, R11.6, R14.1_

  - [x] 9.2 Write property test P-XLSX-2 in `packages/formats/src/xlsx/write-preserves-originals.property.test.ts`
    - **Property 2: New columns preserve every original cell (P-XLSX-2)**
    - **Validates: P-XLSX-2**
    - Test name contains `P2` and `P-XLSX-2`; `numRuns` at least 300; checks value, type and formula text of every original cell
    - Plant the bug from the `design.md` table (`cellDates: false` on write), record the counterexample and seed in the `design.md` table, then restore the real code and confirm it passes
    - _Requirements: R11.2, R11.4, R11.5, R11.6, R5.4, R14.1_

  - [x] 9.3 Write property test P-XLSX-3 in `packages/formats/src/xlsx/write-escapes-formulas.property.test.ts`
    - **Property 3: Formula-prefixed new values are never written as formulas (P-XLSX-3)**
    - **Validates: P-XLSX-3**
    - Test name contains `P3` and `P-XLSX-3`; `numRuns` at least 300; every new value starts with `=`, `+`, `-` or `@`; asserts `t: "s"`, no `f`, and the escaped text after read-back
    - Plant the bug from the `design.md` table (skip `escapeCell`), record the counterexample and seed in the `design.md` table, then restore the real code and confirm it passes
    - _Requirements: R11.3, R11.4, R11.5, R11.6, R6.1, R6.2, R6.3, R14.1_

- [x] 10. Checkpoint - codec and properties
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R11.1, R11.2, R11.3_

- [x] 11. Record extraction and location findings (M2-02)
  - [x] 11.1 Add optional `findings` to the `"cell"` location (coordinated: `packages/core` schema)
    - In `packages/core/src/entities/record.ts` add the optional `findings` array (`code`, optional `row`, `column`, `digits`, `expected`) to the `"cell"` variant; additive, no migration
    - Add a test that a location without `findings` (CSV, stored rows) still parses and one with `findings` round-trips
    - _Requirements: R7.6_

  - [x] 11.2 Widen `extractRecords` in `packages/formats/src/csv/extract.ts`
    - Accept `ParsedTable | XlsxTable` and an optional `sheet`; location is `{kind: "cell", sheet: sheet ?? null, row, columns}`; copy Cell_Text exactly as read
    - Extend the existing extract tests: an XLSX table gives `sheet` and `sheetRow` in the location; a CSV table still gives `sheet: null`
    - _Requirements: R8.1, R8.2, R8.3_

- [x] 12. Fixtures (M2-02)
  - [x] 12.1 Write `fixtures/ingest/xlsx/make-fixtures.ts` and the generated files
    - Two-sheet `.xlsx` built with SheetJS: first sheet with no Header_Row, merged header cells, dates, numeric postcodes including a German row holding `1234`, formulas and non-Latin text; second sheet the Default_Sheet
    - One `.xls`, `.xlsb`, `.xlsm` and `.ods` file built from the format markers `classifyWorkbook` reads (OLE2 magic; ZIP with `xl/workbook.bin`; ZIP with `xl/vbaProject.bin`; ZIP with `mimetype` and `content.xml`)
    - Fictional names and addresses only; `--check` rebuilds each fixture in memory and compares parsed or classified content with the file on disk, exiting non-zero on a difference; runs under Node 24 type stripping
    - _Requirements: R12.1, R12.2, R12.3, R12.4_

  - [x] 12.2 Write fixture tests in `packages/formats/src/xlsx/fixtures.test.ts`
    - `classifyWorkbook` returns the expected format for each fixture; the two-sheet fixture parses to the second sheet; the German `1234` row yields `ingest.xlsx.leading_zero_lost`; `make-fixtures.ts --check` passes
    - _Requirements: R12.1, R12.2, R12.4, R7.7_

- [x] 13. Server glue in `apps/server/src/ingest/` (M2-02)
  - [x] 13.1 Add the `xlsx` format to `FORMATS` and create `xlsx.ts`
    - Widen `IngestFormat` to include `"xlsx"` and add the `FORMATS` row `{check: checkXlsx, kind: "master_list", job: ingest.parse-xlsx}` in `upload.ts`
    - Create `apps/server/src/ingest/xlsx.ts` with `checkXlsx(bytes)`: `parseXlsx`, then map `ingest.xlsx.unreadable` to `xlsx.unreadable`, `ingest.xlsx.no_header` to `xlsx.no_header`, no address column in `defaultColumnMap` to `xlsx.no_address_columns`, more than 20,000 data rows to `rows.limit`; on success return encoding `utf-8`, delimiter `null` and EOL `null`
    - On a failure reason insert the batch, move it to `failed(reason)` in the same transaction, enqueue no `ingest.parse-xlsx` job and answer 422 problem+json with `batchId` and `reason`; keep the quota and worker timeout and crash reasons shared
    - _Requirements: R9.1, R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7_

  - [x] 13.2 Route the classifier result in `routes.ts` and widen `ProblemSchema`
    - Remove the unconditional `415 NOT_SUPPORTED_YET` for `xlsx`; when `guard.kind === "xlsx"` run the Upload_Guard ZIP checks first, then `classifyWorkbook`
    - For `xls`, `xlsb`, `xlsm` and `ods` return 415 with type `urn:4x35:problem:upload.<format>_not_supported` and write no batch and no Record; for `xlsx` continue to the upload path; for `undefined` keep the existing `NOT_SUPPORTED_YET`
    - Widen `ProblemSchema.type` from the `about:blank` literal to a string; confirm `kindFromFileName` maps `.xls`, `.xlsb`, `.xlsm` and `.ods` to `xlsx`, adding a test if it is not covered
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7_

  - [x] 13.3 Add the `xlsx` entry to `parse-worker.ts`
    - Add `"xlsx"` to the `Format` union and a branch mirroring `csv`: dynamic import of `./xlsx.js`, `check` and `parse` modes, the same verdict shape and the existing `PARSE_LIMITS`
    - _Requirements: R9.2_

  - [x] 13.4 Create the parse job `ingest.parse-xlsx` in `parse-xlsx.job.ts`
    - Mirror `parse-csv.job.ts`: lock the batch, re-run the worker in `parse` mode, fail on the same reasons as 13.1, compute `defaultColumnMap(table.headers)`, call `extractRecords(table, columnMap, table.sheet)`, insert one Record per data row of the Default_Sheet with `location.findings` set from the Leading_Zero_Check findings of that row, then fan out the country structuring jobs
    - Idempotent by (batch, core-minimal, parse, 0); a second run leaves stored records unchanged; register the job with pg-boss beside the CSV job
    - _Requirements: R9.3, R9.4, R9.5, R7.6, R10.1, R10.2, R10.3, R10.4_

  - [x] 13.5 Cover the Xlsx_Writer in the escape lint test
    - Add the XLSX writer to `apps/server/test/escape-writers.test.ts` coverage without rewriting that test, and confirm it passes
    - _Requirements: R6.1, R6.3_

- [x] 14. Integration tests (M2-02)
  - [x] 14.1 Write the ticket's AC 5 test in `apps/server/test/integration/ingest-xlsx.test.ts`
    - Against local Postgres: upload the `.xls`, `.xlsb`, `.xlsm` and `.ods` fixtures; each returns 415 problem+json with its own distinct type and leaves no batch and no Record
    - _Requirements: R13.1, R4.3, R4.4, R4.5, R4.6, R4.7_

  - [x] 14.2 Write the ticket's AC 6 test in `apps/server/test/integration/ingest-xlsx.test.ts`
    - Upload the two-sheet fixture through the API; assert the batch has format `xlsx`, encoding `utf-8` and null delimiter and EOL, Records come from the Default_Sheet only with `location.sheet`, `row` and `columns`, and the German `1234` Record keeps `1234` with `ingest.xlsx.leading_zero_lost` in `location.findings`
    - Re-run `ingest.parse-xlsx` for the batch and assert the Records are unchanged
    - _Requirements: R13.2, R9.1, R9.3, R9.4, R9.5, R7.6, R7.7_

- [x] 15. Log the spec in `docs/kiro-usage.md` (M2-02)
  - [x] 15.1 Add the `ingest-xlsx` entry
    - Row with date, ticket M2-02, surface, what ran, Kiro version and credits used (from `/usage` before and after); point to the three planted bugs recorded in the `design.md` table
    - _Requirements: R14.2_

- [x] 16. Final checkpoint - validation gate
  - Run `npm ls xlsx -w apps/server`, the lockfile `integrity` grep for `cdn.sheetjs.com/xlsx-0.20.3`, `node fixtures/ingest/xlsx/make-fixtures.ts --check`, `npx vitest run packages/formats/src/xlsx`, `npx vitest run apps/server/test/integration/ingest-xlsx.test.ts`, `npx tsc -b`, `npx biome check packages/formats/src/xlsx fixtures/ingest/xlsx` and `./scripts/landing-checks.sh --fast`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R14.1, R14.2_

## Notes

- Property tests are required by the ticket (AC 3), so they are not optional.
- A property task is done only after its planted bug failed with a recorded counterexample and seed and the real code was restored.
- Do not mark a task `[x]` before its tests pass.
- Tasks 2.1, 3.1, 4.1 and 12.1 are verify/complete tasks: read the existing file first and change only what is missing.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["3.2", "4.1", "6.1", "11.1"] },
    { "id": 4, "tasks": ["4.2", "5.1", "6.2", "11.2"] },
    { "id": 5, "tasks": ["5.2", "7.1", "8.1"] },
    { "id": 6, "tasks": ["7.2", "12.1"] },
    { "id": 7, "tasks": ["9.1"] },
    { "id": 8, "tasks": ["9.2"] },
    { "id": 9, "tasks": ["9.3"] },
    { "id": 10, "tasks": ["10"] },
    { "id": 11, "tasks": ["12.2", "13.1"] },
    { "id": 12, "tasks": ["13.2", "13.3"] },
    { "id": 13, "tasks": ["13.4", "13.5"] },
    { "id": 14, "tasks": ["14.1"] },
    { "id": 15, "tasks": ["14.2"] },
    { "id": 16, "tasks": ["15.1"] },
    { "id": 17, "tasks": ["16"] }
  ]
}
```

Waves in short:
- 0 to 2: spec commit, SheetJS pin, types and index.
- 3 to 6: classification, leading-zero check, parser, location schema, extractor, writer, test support, fixtures.
- 7 to 10: property tests P-XLSX-1 to P-XLSX-3, one per wave because each plants a bug in shared codec files, then the checkpoint.
- 11 to 15: fixture tests, server glue, integration tests.
- 16 to 17: usage log and final gate.

Status (2026-11-30): every task done in M2-02; file names and planted bugs as built are in `design.md`, "As-built notes (M2-02)".
