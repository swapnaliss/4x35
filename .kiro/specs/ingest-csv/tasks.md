`ingest-csv` extends `ingest` for the CSV format. `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-csv` owns the codec.

# Implementation Plan: ingest-csv

## Overview

Ticket M2-01 creates the pure workspace `packages/formats` with the CSV codec (`detect`, `parse`, `extract`, `write`), proves P1 (P-CSV-1), P2 (P-CSV-2) and P3 (P-CSV-3) with fast-check, generates reproducible fixtures, and wires the codec into the `ingest` spec's upload route and parse job. Language: TypeScript 6.0.x, strict, ESM, no `any`.

Hot files (one ticket at a time): `package-lock.json` is touched only by task 2.1. `packages/db/src/schema/*` and `drizzle/` are not touched: the `encoding`, `delimiter` and `eol` columns exist since M1-02. If a task finds it needs a schema change, stop and coordinate instead of editing them.

Tasks that edit the same file sit in different waves.

## Tasks

- [x] 1. Spec committed and format-valid (M2-01)
  - [x] 1.1 Validate and commit the spec
    - Run `validate_spec_format` on `requirements.md`, `design.md` and `tasks.md` and fix every error
    - Commit `.kiro/specs/ingest-csv/{requirements.md,design.md,tasks.md,.config.kiro}`
    - _Requirements: R15.1_

- [x] 2. Create the `packages/formats` workspace (M2-01)
  - [x] 2.1 Add the workspace and pinned dependencies
    - Create `packages/formats/package.json` named `@4x35/formats`, `"type": "module"`, with papaparse 5.7.1, chardet 2.2.0, iconv-lite 0.7.3 and `@4x35/core`; add `@types/papaparse` only if papaparse ships no types, pinned
    - Add `tsconfig.json` (strict, project reference to `packages/core`) and register the workspace in the root `package.json` and root `tsconfig`
    - Update `package-lock.json` (hot file, this task only)
    - Confirm `escapeCell` and `countryByAlpha2` are exported by `@4x35/core`; if not, stop and report instead of adding them here
    - _Requirements: R14.1_

  - [x] 2.2 Define shared types and the purity boundary
    - Create `packages/formats/src/csv/types.ts` (re-exported by `index.ts`) with `CsvFormat`, `ParsedTable`, `ExtractedRecord`, `ColumnMap` and `Finding` types exactly as in `design.md`
    - Add `packages/formats/test/purity.test.ts`: no source file imports a DB, framework or Node I/O module (`fs`, `net`, `pg`, `drizzle-orm`)
    - _Requirements: R14.1, R1.6, R2.5_

- [x] 3. Implement format detection (M2-01)
  - [x] 3.1 Implement `detectCsvFormat` in `packages/formats/src/csv/detect.ts`
    - Follow the nine stages in `design.md`: BOM, lossless filter, UTF-8 priority, Latin family choice, chardet for Shift_JIS versus Latin, quote, EOL, delimiter, `quoteAll`
    - Return candidates and a Finding for ambiguity (`ingest.csv.encoding_ambiguous`, `ingest.csv.quote_ambiguous`, `ingest.csv.eol_mixed`, `ingest.csv.delimiter_ambiguous`) and `ingest.csv.decode_error` with no format when nothing decodes
    - Break delimiter ties in the fixed order `, ; \t |`, never by `Set` order
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.6_

  - [x] 3.2 Write unit tests in `detect.test.ts`
    - One example per encoding, delimiter and EOL; ambiguous encoding, tied delimiter, mixed EOL, undecodable bytes, `quoteAll`
    - _Requirements: R1.1, R1.2, R1.3_

- [x] 4. Implement the parser (M2-01)
  - [x] 4.1 Implement `parseCsv` in `packages/formats/src/csv/parse.ts`
    - Run papaparse in step mode with explicit delimiter, quote and newline; recover each row's byte range through `meta.cursor` and re-encoding of the consumed prefix; keep BOM length in all offsets
    - Keep quoted multi-line fields in one cell; skip blank physical records without emitting a row; return `ingest.csv.malformed_quotes`, `ingest.csv.nul_character` and `ingest.csv.unpaired_surrogate` with the row (BL-01 7189226229)
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5_

  - [x] 4.2 Write unit tests in `parse.test.ts`
    - Quoted multi-line field, malformed quote naming the row, blank physical record, BOM offsets
    - _Requirements: R2.1, R2.2, R2.3, R2.4_

- [x] 5. Implement record extraction (M2-01)
  - [x] 5.1 Implement `extractRecords` and `defaultColumnMap` in `packages/formats/src/csv/extract.ts`
    - One record per data row with location `{row, columns}`, party role, name, original lines and country hint
    - Reuse the M1-07 header names (`name`, `address1..address4`, `country`); set `countryHint` only on a `countryByAlpha2` match
    - _Requirements: R3.1, R3.2, R3.3_

  - [x] 5.2 Write unit tests in `parse.test.ts` (`describe("extractRecords …")`)
    - Header-name detection, country hint only on a match, Windows-1252 text with `ø`, `é`, `ß` arriving as correct UTF-8
    - _Requirements: R3.1, R3.2, R3.3_

- [x] 6. Implement the writer (M2-01)
  - [x] 6.1 Implement `writeCsv` in `packages/formats/src/csv/write.ts`
    - Splice by byte range: copy each original record without its EOL, append escaped and quoted new cells, then the original EOL; the BOM stays in the first record's copied bytes
    - Pass every new cell and new header name through `escapeCell`; never escape an original cell
    - Quote a new value when it holds the delimiter, quote, CR or LF, or when `quoteAll` is true
    - Return `ingest.csv.unencodable_value` with row and column for every unencodable value and no bytes; never substitute or drop a character
    - Pad rows with no entry in `valuesByRow` with empty cells
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R5.1, R5.2, R6.1, R6.2, R6.3_

  - [x] 6.2 Write unit tests in `write.test.ts`
    - `東京` into a Windows-1252 file yields `ingest.csv.unencodable_value` and no bytes; new `=`, `+`, `-`, `@` values are escaped while an original cell with the same prefix is unchanged; quoting of delimiter, quote, CR, LF; `quoteAll`; short rows padded
    - _Requirements: R4.4, R4.5, R5.1, R5.2, R6.1, R6.2, R6.3_

  - [x] 6.3 Re-export the codec from `index.ts`
    - Export `detectCsvFormat`, `parseCsv`, `extractRecords`, `defaultColumnMap`, `writeCsv` and the types, so `apps/server` imports one entry point (`@4x35/formats`)
    - _Requirements: R14.1_

- [x] 7. Property tests P1, P2 and P3 (M2-01)
  - [x] 7.1 Build the shared domain arbitraries in `packages/formats/src/csv/test-support.ts`
    - `cellText` mixing CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, whitespace runs of 3 or more, tabs, non-breaking spaces, empty strings, and the delimiter, quote or embedded `\n` and `\r\n` in a share of cells
    - `csvTable`, `supportedEncoding` (filters text to what the encoding can represent) and `newColumnValues` (adds forced delimiter, quote, CR, LF and `=`, `+`, `-`, `@` prefix cases); vary BOM and `quoteAll`; no bare `fc.string()`
    - Include lengths around 15, 16, 17; 34, 35, 36; 69, 70, 71 in the cell generator
    - _Requirements: R9.1_

  - [x] 7.2 Write property test P1 in `csv.property.test.ts`
    - **Property 1: Round-trip of an unchanged table (P-CSV-1)**
    - **Validates: P1**
    - Test name contains `P1` and `P-CSV-1`; `numRuns` at least 500; comment tag `**Feature: ingest-csv, Property 1: ...**`
    - Planted bug (as built): a writer that rebuilds the text and normalises EOLs to LF; caught on the first run, seed 2011 (recorded in `design.md`)
    - _Requirements: R7.1, R7.2, R9.1, R15.2_

  - [x] 7.3 Write property test P2 in `csv.property.test.ts`
    - **Property 2: Written rows keep the original as an unchanged prefix (P-CSV-2)**
    - **Validates: P2**
    - Test name contains `P2` and `P-CSV-2`; `numRuns` at least 500; includes original cells that start with `=`, `+`, `-` or `@`
    - Planted bug (as built): a writer that re-serialises every row and escapes the original cells too; caught on the first run, seed 2012 (recorded in `design.md`)
    - _Requirements: R8.1, R8.2, R4.3, R4.4, R6.1, R6.2, R6.3, R9.1, R15.2_

  - [x] 7.4 Write property test P3 in `csv.property.test.ts`
    - **Property 3: Detection is deterministic (P-CSV-3)**
    - **Validates: P3**
    - Test name contains `P3` and `P-CSV-3`; `numRuns` at least 500; includes tables with tied delimiters
    - Planted bug (as built): a quote-style check with a shared `/g` regex whose `lastIndex` leaks between calls; caught on the first run, seed 2013 (recorded in `design.md`)
    - _Requirements: R1.4, R1.5, R9.1, R15.2_

- [x] 8. Checkpoint - codec and properties
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R1.5, R7.2, R8.2_

- [x] 9. Fixtures (M2-01)
  - [x] 9.1 Write `fixtures/ingest/csv/make-fixtures.ts`, `manifest.json` and the generated files
    - Generate from UTF-8 sources with fictional names and addresses: at least one fixture per encoding, delimiter and EOL, including a Shift_JIS file with Japanese addresses, a Windows-1252 file with `ø`, `é`, `ß` and a `quoteAll` file
    - `manifest.json` records each filename and its expected `CsvFormat`
    - `--check` regenerates in memory and exits non-zero listing any file whose bytes differ; runs under Node 24 type stripping
    - _Requirements: R10.1, R10.2_

  - [x] 9.2 Write fixture tests
    - `detectCsvFormat` on every fixture returns its manifest entry
    - The Shift_JIS and Windows-1252 fixtures round-trip byte-identical with no change and satisfy the prefix property with appended columns
    - `make-fixtures.ts --check` passes
    - _Requirements: R10.3, R7.3, R8.3_

- [x] 10. Wire the codec into the `ingest` upload route and parse job (M2-01)
  - [x] 10.1 Update the upload route in `apps/server/src/ingest/`
    - Call `detectCsvFormat`, then `parseCsv` on success
    - On a Finding, a decode error or more than 20,000 data rows (`ingest.csv.too_many_rows`, raised here, not in the codec), insert the batch and move it to `failed(reason)` in the same transaction, enqueue no parse job, and answer `422 application/problem+json` with `batchId` and `reason`
    - On success, store `encoding`, `delimiter` and `eol` (`lf | crlf | cr`) on the batch row; no schema change
    - _Requirements: R11.1, R11.2, R11.3, R12.1_

  - [x] 10.2 Update the parse job `ingest.parse-csv`
    - Re-run `detectCsvFormat` and `parseCsv` instead of trusting the stored columns, then `extractRecords`; replace the M1-07 UTF-8-only parse; keep the job idempotent by (batch, pack, step, chunk)
    - Treat a detection or parse Finding the same way as in 10.1
    - _Requirements: R13.1, R3.2, R11.2_

- [x] 11. Integration tests (M2-01)
  - [x] 11.1 Write the ticket's AC 7 test in `apps/server/test/integration/ingest-csv.test.ts`
    - Against local Postgres: upload 20,001 data rows, expect 422 problem+json with `batchId` and `reason`, the batch ends in `failed`, and no parse job is enqueued
    - _Requirements: R11.1, R11.3_

  - [x] 11.2 Write the ticket's AC 8 test in `apps/server/test/integration/ingest-csv.test.ts`
    - Upload a Windows-1252 CSV through the API; assert records' `original_lines` are correct UTF-8 (`ø`, `é`, `ß`) and the batch row stores the detected encoding, delimiter and EOL
    - _Requirements: R13.1, R12.1_

- [x] 12. Log the spec in `docs/kiro-usage.md` (M2-01)
  - [x] 12.1 Add the `ingest-csv` entry
    - Row with date, ticket M2-01, surface, what ran, Kiro version and credits used (from `/usage` before and after); the three planted bugs are recorded in `design.md`
    - _Requirements: R15.1, R15.2_

- [x] 13. Final checkpoint - validation gate
  - Run `node fixtures/ingest/csv/make-fixtures.ts --check`, `npx vitest run packages/formats/src/csv`, `npx vitest run apps/server/test/integration/ingest-csv.test.ts`, `npx tsc -b`, `npx biome check packages/formats/src/csv fixtures/ingest/csv` and `./scripts/landing-checks.sh --fast`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R15.1_

## Notes

- Property tests are required by the ticket (AC 3), so they are not optional.
- A property task is done only after its planted bug failed with a recorded counterexample and seed and the real code was restored.
- Do not mark a task `[x]` before its tests pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["3.1", "4.1", "5.1"] },
    { "id": 4, "tasks": ["3.2", "4.2", "5.2", "6.1"] },
    { "id": 5, "tasks": ["6.2", "6.3", "7.1"] },
    { "id": 6, "tasks": ["7.2"] },
    { "id": 7, "tasks": ["7.3"] },
    { "id": 8, "tasks": ["7.4"] },
    { "id": 9, "tasks": ["8"] },
    { "id": 10, "tasks": ["9.1"] },
    { "id": 11, "tasks": ["9.2"] },
    { "id": 12, "tasks": ["10.1"] },
    { "id": 13, "tasks": ["10.2"] },
    { "id": 14, "tasks": ["11.1"] },
    { "id": 15, "tasks": ["11.2"] },
    { "id": 16, "tasks": ["12.1"] },
    { "id": 17, "tasks": ["13"] }
  ]
}
```
