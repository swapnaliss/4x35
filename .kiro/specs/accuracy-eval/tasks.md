# Implementation Plan: accuracy-eval (M3-06 hand-labelled gold set)

## Overview

Ticket M3-06 (issue #55, ADR 0020, ADR 0009) builds the dataset part of the accuracy eval: a candidate drafter, a labelling sheet exporter, a label importer, the gold checker with its flags, and the review log. Scoring and the report belong to M3-07 and are not in this plan.

Implementation language: TypeScript 6.0.x on Node 24, ESM, strict, no `any`, Biome, vitest 5.1.0 and fast-check 4.10.2 (as fixed by the design and the tech steering).

Amended 2026-12-01 (owner decision, issue #55 comment 7315889692): Claude drafts the labels instead of the Owner labelling by hand. Group 11 records this. The independence rule is in the design amendment of the same date.

Two kinds of tasks appear here:

- **Worker tasks** write code, tests, drafted candidates, and log rows with an empty resolution. In group 11 the worker (Claude) also drafts the labels, imports them with `--labelled-by claude-draft`, and writes the review-log resolutions.
- **OWNER task** (11.4) is done by the human Owner: review the Claude draft and confirm on issue #55. A worker never writes `labelledBy: owner`, and never commits `v1/gold.jsonl` before task 11.1 has produced the labels.

Every task stays under `evals/hand-labelled/` (plus this spec directory). Hot files (`package-lock.json`, `packages/db/src/schema/*`, `.github/workflows/*`, `render.yaml`, `drizzle/`, `packages/core/src/provenance.ts`, `packages/rulepacks/schema.ts`) are not touched. No new npm dependency is added.

## Tasks

- [x] 1. Scaffold the hand-labelled eval folder (M3-06)
  - [x] 1.1 Create the folder layout and the empty review log
    - Create `evals/hand-labelled/{scripts/lib,v1,test/fixtures}` with placeholder-free files only as later tasks need them.
    - Create `v1/review-log.md` with the two-column table header `| Flag id | Resolution |` and no rows.
    - Do not create `v1/gold.jsonl`.
    - _Requirements: R1.1, R9.1_

  - [x] 1.2 Check test-runner and TypeScript wiring for `evals/` (coordination needed)
    - Read the root vitest config, root `tsconfig` and workspace list. Determine whether `evals/hand-labelled/test/*.test.ts` already runs and type-checks.
    - If it does, change nothing and record that in the task notes.
    - If a vitest `include` or tsconfig path is needed, make the smallest change in a non-hot file and record it. Adding an npm workspace entry changes `package-lock.json`, a hot file: do not make that change. Stop and report to the parent so one ticket owns it.
    - Confirm that `packages/core` exports needed by the evals (`ELEMENT_MAP`, `maxLengthIn`, `containsValue`, `tokens`, `valueLength`, `getTransform`, `TRANSFORMS`, `HYBRID_MAX_ADRLINE`) are importable. If one is not exported, report it. Do not edit `packages/core` in this task.
    - _Requirements: R10.4, R11.3_

- [x] 2. Gold schema, shared libraries and the P-GOLD-1 property (M3-06)
  - [x] 2.1 Implement `schema.ts`
    - Define `PARSER_COUNTRIES`, `GOLD_ELEMENTS`, `GOLD_LIMITS` (derived from `ELEMENT_MAP["pain.001.001.09"]` and `HYBRID_MAX_ADRLINE`), `ERROR_TYPES`, `FLAG_CODES` and `flagId`.
    - Define the zod schemas `CandidateRow` and `GoldRecord` as in the design. Shape only: limits are checked by the checker, and `adrLine` is capped at 7 (design M3).
    - Use only the 12 `.09` elements plus `AdrLine`; state no `.12` length (design M6).
    - _Requirements: R2.9, R6.2, R6.4, R7.10_

  - [x] 2.2 Implement `scripts/lib/csv.ts`
    - RFC 4180 reader and writer: LF line ends, UTF-8 without BOM, quote a field only when it holds a comma, quote, CR or LF. Never trim or alter a field.
    - _Requirements: R2.7, R2.9_

  - [x] 2.3 Implement the shared domain arbitraries in `test/arbitraries.ts`
    - `scriptWord`: letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, in NFC and NFD form.
    - `gap`: one space, a run of 3 or more spaces, a tab, NBSP (U+00A0) and an ideographic space.
    - `addressLine`: `scriptWord`s joined by `gap`, not whitespace-only, no newline.
    - `lengthAround(limit)`: code-point lengths `limit-1`, `limit` and `limit+1` for 16, 35 and 70 (15/16/17, 34/35/36, 69/70/71), and 2 for `Ctry`.
    - No bare `fc.string()`.
    - _Requirements: R11.2_

  - [x] 2.4 Implement `scripts/lib/trace.ts` (Trace_Check)
    - `traceValue(value, lines, element, datasetElements)` returns `span`, `transform` (with the transform id), `dataset` or `untraceable`, in that order (R8.1 to R8.4).
    - Span: substring after NFC and whitespace collapse, against each line and the lines joined by one space.
    - Transform: every contiguous token run (using `tokens`), one `TRANSFORMS` entry at a time, optionally after `whitespace.collapse`. No chains (design M1).
    - Dataset: only when the element is listed in `datasetElements`; no span check (R8.5).
    - Never alter the value.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5_

  - [x] 2.5 Implement `scripts/lib/checks.ts`
    - `checkRecord` and `checkSet` return the Flags: `length.exceeded`, `v03.unavailable` (slot is the form, design M4), `hybrid.twnnm_missing`, `hybrid.ctry_missing`, `hybrid.adrline_limit`, `hybrid.adrline_duplicates` (via `containsValue`), `trace.untraceable`, `empty.conflict` and, at set level, `input.duplicate`.
    - Length uses `valueLength` against `GOLD_LIMITS`. Flag ids come from `flagId`. A flag raised by both forms for the same element is reported once.
    - Read values only: never truncate, trim or rewrite (R7.11). Sort flags by id.
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8, R7.9, R7.10, R7.11, R8.7_

  - [x] 2.6 Write the P-GOLD-1 property test `test/p-gold-1.test.ts`
    - **Property 1: P1 P-GOLD-1 never invents a value**
    - Test name: `P1 P-GOLD-1 never invents a value`, tag `Feature: accuracy-eval, Property 1`. `numRuns: 500` (design test configuration; at least the steering floor of 100).
    - Build records from the construction table in the design (span substring, single transform, dataset-marked, invented town, `lengthAround` values, blank) using the 2.3 arbitraries, with an oracle independent of the checker. Assert the checker returns each value unchanged.
    - Add a direct example that a record with an invented town (not in the input, not in `dataset_elements`) is flagged `trace.untraceable` for `TwnNm`.
    - When `v1/gold.jsonl` exists, add `fc.constantFrom(...goldRecords)` to the domain with the oracle "no `trace.untraceable`, no `length.exceeded`". Add a separate plain loop test over the same records (the direct check, design M10). Both skip cleanly when the file is absent.
    - Planted-bug sub-step (do before restoring the real code):
      1. Change `traceValue` so it returns `span` for any value (accepts any value as a span).
      2. Run the test and confirm it fails on the invented-town construction.
      3. Record the shrunk counterexample and the fast-check seed in the Evidence list below.
      4. Restore the real `traceValue` and rerun until green.
    - Evidence: counterexample `_pending_`, seed `_pending_`.
    - **Validates: P1**
    - _Requirements: R1.2, R1.4, R1.5, R7.1, R7.7, R7.11, R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R10.4, R11.1, R11.2, R11.3, R11.4_

  - [x] 2.7 Create synthetic TEST fixtures in `test/fixtures/`
    - Files named `*.test-data.*`, each starting with a header stating they are synthetic test data and not the Owner's labels (R10.5).
    - Cover: one clean record per form, and one record per flag code (including `v03.unavailable` for each form, a `*` glob row for the log, and a duplicate input pair).
    - Fixtures are never named `gold.jsonl` and never read as `v1/gold.jsonl`.
    - _Requirements: R10.5_

- [x] 3. Curated data inputs for drafting (M3-06)
  - [x] 3.1 Implement `scripts/fictional-names.ts`
    - Export `PARTY_ROOTS` (coined words, none an existing company name), `LEGAL_FORMS` and `partyName(rng)`, the only source of party names.
    - _Requirements: R2.6, R4.1_

  - [x] 3.2 Implement `scripts/places.ts`
    - Export `PlaceRow` and `PLACES`: GeoNames postal rows copied verbatim (town and postcode together), Japan Post kanji and romaji pairs for JP, chromium-i18n area names for HK and AE (no postcode).
    - Cover all 14 Parser_Countries and at least 5 Other_Countries. Record each row's source. If a licence or term for a source is unclear, report it (design M8).
    - _Requirements: R2.4, R2.5_

  - [x] 3.3 Implement `scripts/templates.ts`
    - Export `Template` and `TEMPLATES`, written independently of `packages/synth/templates/*.ts` (do not read or copy them while writing).
    - Cover each of the eight `ERROR_TYPES` in at least one template, with templates for every Parser_Country and at least 5 Other_Countries.
    - _Requirements: R2.2, R2.3, R3.1_

- [x] 4. Candidate drafter and its tests (M3-06)
  - [x] 4.1 Implement `scripts/draft-candidates.ts`
    - `draftCandidates(opts)` is pure and seeded with a local PRNG (no `Math.random`, no `Date`). `writeCandidatesCsv` writes deterministic bytes via `lib/csv.ts`.
    - Fill each template from one `PlaceRow`, `partyName` and fictional street numbers. Redraw lines over 35 code points (`valueLength`), bounded attempts, then throw naming the template. Never truncate.
    - Enforce at least 200 candidates, at least 6 per Parser_Country, at least 5 Other_Countries, unique normalised inputs, and `CandidateRow` validation.
    - Import nothing from `packages/synth`.
    - Add a CLI entry with a documented default seed constant.
    - _Requirements: R2.1, R2.2, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R3.2, R4.1_

  - [x] 4.2 Write the P2 property test `test/p2-drafting.test.ts`
    - **Property 2: P2 drafting is deterministic and bounded**
    - Test name: `P2 drafting is deterministic and bounded`, tag `Feature: accuracy-eval, Property 2`. `numRuns: 100`.
    - Seeds from `fc.integer`. Two runs with one seed give byte-identical CSV text. Parse back with `readCsv`: every line has `valueLength` at most 35, every row validates as `CandidateRow`, and no two candidates share a normalised input.
    - Use a test-only templates override built from the 2.3 `scriptWord` and `gap` arbitraries to exercise the redraw-not-truncate rule, with lengths around 34, 35 and 36.
    - Planted-bug sub-step (before restoring the real code):
      1. Change the drafter to truncate over-length lines at 35 UTF-16 units, or to read `Math.random`.
      2. Run the test and confirm it fails.
      3. Record the shrunk counterexample and the seed in the Evidence list below.
      4. Restore the real drafter and rerun until green.
    - Evidence: counterexample `_pending_`, seed `_pending_`.
    - **Validates: P2**
    - _Requirements: R1.3, R1.4, R1.5, R2.7, R2.8, R2.9, R11.1, R11.2, R11.3_

  - [x] 4.3 Generate and commit `v1/candidates.csv`
    - Run the drafter with the documented default seed. Commit only `candidates.csv`. Do not create labels or `gold.jsonl`.
    - Confirm by test or script that it has at least 200 rows, at least 6 per Parser_Country, at least 5 Other_Countries, and every error type present.
    - _Requirements: R2.1, R2.3, R2.4, R2.5_

  - [x] 4.4 Write template-separation tests `test/separation.test.ts`
    - Assert no template pattern string of `templates.ts` appears in any `packages/synth/templates/*.ts` file. If that directory does not exist yet (M2-24 not merged), skip with a visible message rather than pass silently.
    - Assert the source of `draft-candidates.ts` and `templates.ts` has no import of `packages/synth`.
    - _Requirements: R3.1, R3.2, R3.3, R3.4_

  - [x] 4.5 Write fictional-data and no-PII tests `test/fictional-data.test.ts`
    - Assert every party name in `candidates.csv` (and in `v1/gold.jsonl` when it exists, and in the fixtures) is composed from `fictional-names.ts`.
    - Assert no record contains an email address, a phone number or an IBAN-shaped string.
    - Assert every town and postcode pair in `candidates.csv` exists as one row in `PLACES`.
    - _Requirements: R2.5, R2.6, R4.1, R4.2, R4.3_

- [x] 5. Checkpoint - drafting and checks are green
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R1.5, R10.5_

- [x] 6. Labelling sheet exporter (M3-06)
  - [x] 6.1 Check the SheetJS bundled zip API before using it
    - Inspect SheetJS 0.20.3 as installed: confirm which zip read and write calls the bundled container exposes (for example `XLSX.CFB`/zip utilities) and that the sheet XML can be read, edited and written back.
    - If the API differs from the design plan, STOP. Do not add a dependency. Report the finding to the parent and leave 6.2 unstarted.
    - Record the confirmed calls in the task notes.
    - _Requirements: R5.3_

  - [x] 6.2 Implement `scripts/export-sheet.ts` and the column map
    - Write one row per candidate with the columns in the design (read-only `id`, `country`, `line1` to `line4`; 12 structured and 12 hybrid element columns; `h_AdrLine1`, `h_AdrLine2`; `must_stay_empty`; `dataset_elements`; `note`; `drop`). Export the column map for the importer.
    - Inject freeze panes and data validation into `xl/worksheets/sheet1.xml` through the zip container confirmed in 6.1. Element order must follow the worksheet schema. Over-length rules use `errorStyle="warning"`.
    - Output to `$TMPDIR/labelling-sheet.xlsx`. Refuse a path inside the git work tree. Do not edit `.gitignore`.
    - _Requirements: R5.1, R5.2, R5.3_

  - [x] 6.3 Write sheet smoke tests `test/export-sheet.test.ts`
    - Assert the decorated XML contains the frozen pane and the data validation, the workbook still opens in SheetJS, and the exporter refuses an in-repo path.
    - _Requirements: R5.1, R5.2, R5.3_

- [x] 7. Label importer (M3-06)
  - [x] 7.1 Implement `scripts/import-labels.ts`
    - `importLabels(xlsx, candidates)` reads the sheet with the exporter's column map. Input lines and country come from the candidate matched by `id`.
    - A blank or whitespace-only cell is an expected empty value; non-blank cells keep their text exactly (no trim, no NFC rewrite). Skip rows with `drop` set. List cells accept only known element names.
    - Collect `{ row, reason }` per failing row (1-based sheet row) and write no `gold.jsonl` if any exists. `writeGoldJsonl` writes one object per line in `id` order, fixed key order, LF, UTF-8, no BOM.
    - Add a CLI entry. The worker never runs it on real labels.
    - _Requirements: R6.1, R6.2, R6.3, R6.5_

  - [x] 7.2 Write the P3 property test `test/p3-roundtrip.test.ts`
    - **Property 3: P3 import round-trip**
    - Test name: `P3 import round-trip`, tag `Feature: accuracy-eval, Property 3`. `numRuns: 200`.
    - Generate schema-valid `GoldRecord`s with distinct ids, `addressLine` input lines, `lengthAround` values, blank cells and both lists. Never generate whitespace-only non-blank values (the importer reads them as blank). Fill a sheet with the exporter's column map in memory, import it, and compare field by field.
    - Planted-bug sub-step (before restoring the real code):
      1. Change the importer to trim cell text, or to read a blank cell as `undefined`.
      2. Run the test and confirm it fails.
      3. Record the shrunk counterexample and the seed in the Evidence list below.
      4. Restore the real importer and rerun until green.
    - Evidence: counterexample `_pending_`, seed `_pending_`.
    - **Validates: P3**
    - _Requirements: R1.3, R1.4, R1.5, R6.1, R6.3, R6.5, R6.6, R11.1, R11.2, R11.3_

  - [x] 7.3 Write importer example tests `test/import-labels.test.ts`
    - Use the TEST fixtures. Assert a failing row is rejected with its row number and reason and that no output is written, a dropped row is skipped, an unknown element name in a list cell is an error, and a blank cell is an expected empty value.
    - _Requirements: R6.2, R6.3, R6.4, R6.5_

- [x] 8. Gold checker, review log and CLI (M3-06)
  - [x] 8.1 Implement review-log handling in `scripts/check-gold.ts`
    - `parseReviewLog` reads only the two-column table. `isResolved` accepts an exact id or a row id with `*` (each `*` matches any run of characters, other characters literal) and requires a non-empty resolution after trim.
    - `appendUnresolved` appends `| <flag id> | |` rows only for flags without a row. It never edits an existing row and never writes a resolution.
    - _Requirements: R9.1, R9.2, R9.3, R9.4_

  - [x] 8.2 Implement `stats` and the CLI in `scripts/check-gold.ts`
    - Flags `--gold`, `--log`, `--stats`, `--write-log`.
    - `--stats` prints the per-country n table, `coverage: met|not met` and the line `open flags: <n>`. Coverage is met only with at least 150 records, at least 6 for each of the 14 Parser_Countries and at least 5 Other_Countries with a record.
    - Exit 0 only when open flags are 0 and coverage is met; exit 1 otherwise; exit 2 for an unreadable file or a malformed JSON line (with the line number).
    - _Requirements: R9.5, R9.6, R9.7, R10.2, R10.3_

  - [x] 8.3 Write flag example tests `test/flags.test.ts`
    - One example per code in `FLAG_CODES` using the fixtures, including `v03.unavailable` once per form with distinct ids, `hybrid.adrline_duplicates` via `containsValue`, and `input.duplicate` on the later record. Assert flag ids follow `<recordId>:<code>[:<slot>]` and no value is altered.
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8, R7.9, R7.10, R7.11_

  - [x] 8.4 Write log, stats and exit-code tests `test/check-gold-cli.test.ts`
    - Assert `*` glob resolution, empty resolution stays open, `--write-log` appends empty-resolution rows and is idempotent, existing rows are never edited, `--stats` output format, and exit codes 0, 1 and 2 for coverage met, coverage not met, open flags and unreadable input. Use fixtures only.
    - _Requirements: R9.2, R9.3, R9.4, R9.5, R9.6, R9.7_

  - [x] 8.5 Write the Gold_File acceptance test `test/gold-file.test.ts`
    - When `v1/gold.jsonl` exists: every record validates against `GoldRecord`, there are at least 150 records, the coverage rules hold, and open flags are 0 against `review-log.md`. When it is absent, skip with a visible message. The worker never creates the file.
    - _Requirements: R10.1, R10.2, R10.3, R10.4_

- [x] 9. Checkpoint - exporter, importer and checker are green
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R1.5, R9.7_

- [x] 10. Hand-labelled README (M3-06)
  - Write `evals/hand-labelled/README.md`: how the set is made and that the Owner labels it, the template separation from the Synth_Templates, that the Labelling_Sheet is not committed, the default seed, the Apache-2.0 licence for the labels and the GeoNames CC-BY 4.0 credit. List chromium-i18n and Japan Post as inputs and flag the licence wording for the Owner (design M8). Leave the n-per-country table as a marked placeholder until task 12.1. Write no accuracy number.
  - _Requirements: R5.4, R12.1, R12.2, R12.4_

- [x] 11. Label drafting (Claude, owner decision 7315889692) and owner review
  Decision of 2026-12-01 on issue #55: Claude drafts the labels. Tasks 11.1 to 11.3 are worker tasks. Task 11.4 is the Owner's.

  - [x] 11.1 Claude drafts labels
    - Export the sheet with `export-sheet.ts` to `$TMPDIR/labelling-sheet.xlsx` (outside git). Label from `v1/candidates.csv` and the written rules only: the sheet's Instructions and Columns sheets, `evals/hand-labelled/README.md`, `schema.ts`, ADR 0008, ADR 0009 and the pain.001.001.09 lengths.
    - Independence rule: never run or read the 4x35 structuring pipeline, its parsers (`packages/core`, the address code in `packages/formats`), its datasets (GeoNames, Japan Post), the MCP `structure_address` tool, or any of their outputs or test goldens.
    - `dataset_elements` stays empty. Copy values as written. The only transforms are country name to alpha-2, upper case, postcode normalisation and Latin-ASCII folding. Use `must_stay_empty` where a value would have to be invented. Drop ambiguous rows with a note.
    - Write the labels as hand-written per-country label data, placed into the sheet by a script that only copies values. Label at least 150 records so that coverage holds (at least 6 per Parser_Country, at least 5 Other_Countries).
    - _Requirements: R5.1, R5.2, R10.1, R10.2_

  - [x] 11.2 Import the labels as `claude-draft`
    - Run `import-labels` with `--labelled-by claude-draft` (never `owner`) on the filled sheet to produce `v1/gold.jsonl`. Fix any rejected row (row number and reason are printed), then commit `v1/gold.jsonl`.
    - _Requirements: R6.1, R6.2, R10.1_

  - [x] 11.3 Resolve every flag in `review-log.md`
    - Run `check-gold --write-log` to append unresolved flags. For each flag, either fix the label and re-import, or write a resolution that states the rule. Use a `*` glob only for a genuine class of cases. Repeat until `check-gold --stats` prints `coverage: met` and `open flags: 0`.
    - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.7, R10.3_

  - [x] 11.4 OWNER: review the draft and confirm on issue #55 (done 2026-12-01: seeded 20-record sample, no corrections, https://github.com/swapnaliss/4x35/issues/55#issuecomment-7317487349)
    - Review the draft (all rows, or a stated sample) and post a comment on issue #55 confirming the review and naming the scope reviewed. Reviewed rows may become `labelledBy: claude-draft+owner-reviewed`. That is a re-import, recorded in `review-log.md`.
    - _Requirements: R10.6 (amended 2026-12-01)_

- [x] 12. Worker closing steps after the Owner is done (M3-06)
  - [x] 12.1 Fill the README n-per-country table and disclose the labelling
    - Update the README "Who labels it" section to disclose that the set is Claude-drafted (Opus 5.5) from the written rules. State the known limit: the M2-14 LLM labeller is also a Claude model, so accuracy for LLM-assisted structuring on this set is agreement with a Claude-drafted reference, not human ground truth. The deterministic pipeline is unaffected. Also state the Owner's review scope once task 11.4 is done.
    - Run `check-gold --stats` on `gold.jsonl` and copy the per-country table into `README.md` verbatim. Do not edit labels or the review log. Run the full `evals/hand-labelled` test suite, including `gold-file.test.ts`, and report the result.
    - _Requirements: R10.4, R12.3_

- [x] 13. Final checkpoint - ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R10.1, R10.2, R10.3, R10.4_

## Notes

- Property tests are required, not optional: the steering needs each property proven, and the dataset-quality checks stay in scope. No task is marked optional.
- Each property task records a planted bug with its counterexample and seed in its Evidence line before the real code is restored. A task marked `[x]` without a recorded counterexample and seed is not accepted.
- Task 1.2 and any change to a vitest include, a tsconfig path or an npm workspace entry needs coordination with the owner of the hot files. A workspace entry changes `package-lock.json` and is not made here.
- Task 6.1 gates 6.2. If the SheetJS zip API differs, stop and report. No dependency is added.
- Labels are Claude-drafted (owner decision 2026-12-01, issue #55 comment 7315889692) with `labelledBy: claude-draft`, never `owner`. Task 11.2 commits `v1/gold.jsonl`, not earlier tasks. The drafter must follow the independence rule in task 11.1. The Owner's task 11.4 is a review of the draft.
- Scoring and the report are out of scope (M3-07).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.1", "3.2"] },
    { "id": 3, "tasks": ["2.4", "3.3"] },
    { "id": 4, "tasks": ["2.5", "4.1"] },
    { "id": 5, "tasks": ["2.6", "2.7", "4.2", "4.3"] },
    { "id": 6, "tasks": ["4.4", "4.5"] },
    { "id": 7, "tasks": ["5"] },
    { "id": 8, "tasks": ["6.1", "8.1"] },
    { "id": 9, "tasks": ["6.2", "8.2"] },
    { "id": 10, "tasks": ["6.3", "7.1", "8.3", "8.4"] },
    { "id": 11, "tasks": ["7.2", "7.3", "8.5"] },
    { "id": 12, "tasks": ["9"] },
    { "id": 13, "tasks": ["10"] },
    { "id": 14, "tasks": ["11.1"] },
    { "id": 15, "tasks": ["11.2"] },
    { "id": 16, "tasks": ["11.3"] },
    { "id": 17, "tasks": ["11.4"] },
    { "id": 18, "tasks": ["12.1"] },
    { "id": 19, "tasks": ["13"] },
    { "id": 20, "tasks": ["14", "15.1"] },
    { "id": 21, "tasks": ["15.2"] },
    { "id": 22, "tasks": ["15.3", "15.4", "16.1", "17", "18.1"] },
    { "id": 23, "tasks": ["15.5", "15.6", "16.2", "18.2", "19.1"] },
    { "id": 24, "tasks": ["15.7", "16.3", "16.4", "19.2"] },
    { "id": 25, "tasks": ["16.5", "19.3"] },
    { "id": 26, "tasks": ["20"] },
    { "id": 27, "tasks": ["21"] },
    { "id": 28, "tasks": ["22"] }
  ]
}
```

## Scoring and report (M3-07)

Ticket M3-07 (issue #56). Requirements R13 to R24 in `requirements.md`, design under "Scoring and report (M3-07)". The M3-06 tasks above are unchanged. Tasks marked `[x]` are already in the code and were checked against it. The gaps G1 to G5 in `design.md` are open tasks below.

- [x] 14. Update the Kiro spec for scoring and report (M3-07)
  - `requirements.md` has R13 to R24 and `design.md` has the M3-07 sections, with P-ACC-1 and P-ACC-2.
  - _Requirements: R13.1, R13.2, R13.3, R13.4_

- [ ] 15. Score script and its tests (M3-07)
  - [x] 15.1 Define the report types in `evals/accuracy/report.ts`
    - `AccuracyReport`, `HAND_LABELLED_REFERENCE`, `LLM_ASSISTED_LABEL`, `SMALL_SAMPLE_BELOW`.
    - _Requirements: R16.1, R16.2, R16.3, R16.4_

  - [x] 15.2 Implement `evals/accuracy/score.ts`
    - Pure `scoreSets()`, `gitAt()`, the provenance re-check `inventedFields`, the metrics, the CLI `main()` with exit codes 0, 1 and 2, and `npm run eval:accuracy`.
    - Pipeline is `core-minimal@0.1.0`, no dataset, no LLM, no network.
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R14.5, R14.6, R15.1, R15.2, R15.3, R15.4, R15.5, R15.6, R15.7, R15.8, R15.9, R17.1, R17.2, R17.3, R17.4, R17.5, R18.1, R18.2, R18.3, R18.5_

  - [x] 15.3 Write example tests for determinism and the stamp (`p-acc-1.test.ts`)
    - Two CLI runs write identical files. `accuracy.md` ignores the commit stamp. `gitAt` returns the last input commit and its date. A pipeline whose output changes between runs is caught.
    - _Requirements: R17.6, R17.7, R17.9, R24.6, R24.8_

  - [x] 15.4 Write example tests for invented values (`p-acc-2.test.ts`)
    - The real pipeline invents nothing on either set. One value with no provenance exits 1. A span that does not hold its value counts as invented. A valid span exits 0.
    - _Requirements: R18.3, R18.4, R18.5, R24.5, R24.6_

  - [x] 15.5 Raise the P-ACC-1 property test to the steering floor (gap G2)
    - **Property 4: P-ACC-1 scoring is deterministic**
    - Keep the test name `P-ACC-1 the report bytes do not depend on record order`. Change `numRuns` from 25 to at least 100.
    - Add the domain arbitraries to the record inputs: whitespace runs of 3 or more, tabs, NBSP, NFC and NFD, CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, and lengths around 15/16/17, 34/35/36 and 69/70/71. Reuse `evals/hand-labelled/test/arbitraries.ts` where it fits.
    - **Validates: P-ACC-1**
    - _Requirements: R13.3, R17.8, R24.1, R24.2, R24.3_

  - [x] 15.6 Write the P-ACC-2 fast-check test (gap G1)
    - **Property 5: P-ACC-2 the invented count is the number of values without valid provenance**
    - Test name contains `P-ACC-2`. `numRuns` at least 100, with the 15.5 arbitraries.
    - Generate record sets and inject 0 to n values with no valid provenance at random positions, using the injectable pipeline. Assert the invented count equals the number injected, in total and per country, and that the CLI exit code is 1 when it is above 0 and 0 when it is 0. A field backed by a valid span is never counted.
    - **Validates: P-ACC-2**
    - _Requirements: R13.3, R18.2, R18.3, R18.6, R24.1, R24.2, R24.3_

  - [x] 15.7 Record the planted bugs with counterexample and seed (gap G3)
    - P-ACC-1: make the scorer depend on record order or on a call counter. Run the test, confirm it fails, write the shrunk counterexample and the fast-check seed in the Evidence line, restore the real code, rerun green.
    - P-ACC-2: make the validator accept every field, and separately make the exit code ignore the invented count. Same steps.
    - Evidence P-ACC-1 (planted: no record sort in `scoreSet` and no country sort in `formResult`; with only one of the two removed the property still holds, because each sort covers the other): `P-ACC-1 property on domain inputs` failed, seed `-1757707304`, shrunk counterexample: synthetic records `s-000` (AE) and `s-001` (AT), one line of 15 spaces each, reversed, so the country rows came out AT before AE. Restored, rerun green.
    - Evidence P-ACC-2 (planted 1: `inventedFields` accepts a field with no provenance): `P-ACC-2 property on domain inputs` failed, seed `-1544208717`, shrunk counterexample: one record `h-000` (AE, one line of 15 spaces) with 1 injected value; invented counted 0, expected 1. Planted 2 (`main` returns 0 when invented > 0): `one value with no provenance makes the job exit non-zero` and `a span that does not hold its value counts as invented` failed. Both restored, rerun green (23 tests). The seed-4035 `fc.check` test keeps a provenance-only count as a standing planted bug.
    - **Validates: P-ACC-1, P-ACC-2**
    - _Requirements: R13.4, R24.4, R24.5_

- [ ] 16. Report rendering, README snippet and wording checks (M3-07)
  - [x] 16.1 Implement the Markdown writer and the committed report
    - `reportMarkdown()` and `reportJson()` in `score.ts`. Commit `evals/reports/accuracy.json` and `evals/reports/accuracy.md`. Separate tables, hand-labelled first, Reference_Label in every hand-labelled caption, small-sample marker, no commit hash and no date in the Markdown.
    - _Requirements: R16.5, R16.6, R16.7, R16.8, R16.9, R16.10, R16.11, R16.12, R16.13, R17.6_

  - [x] 16.2 Implement `evals/accuracy/readme-snippet.ts` with `--check`
    - Fills the text between the `accuracy:begin` and `accuracy:end` markers from `accuracy.md`. `--check` writes nothing and exits 1 on a difference.
    - _Requirements: R22.1, R22.2, R22.3, R22.4_

  - [x] 16.3 Write report example tests (`report.test.ts`)
    - One row per country with n, separate tables, reference in every hand-labelled caption, LLM block never blended, partial-postcode notes, README section equals `accuracy.md`, `withSection` changes only the marked text, no bank-acceptance wording in the Markdown.
    - _Requirements: R16.4, R16.9, R16.10, R16.13, R22.3, R23.1, R23.2, R24.7_

  - [x] 16.4 Write tests for `readme-snippet.ts` as a command (gap G4)
    - Write mode changes only the text between the markers. `--check` exits 0 on a match and 1 on a difference and writes nothing. No path gives exit 2. Missing markers throw.
    - _Requirements: R22.1, R22.2, R22.4_

  - [ ] 16.5 Write the banned-phrase scan (gap G5)
    - Scan `accuracy.md`, every string value in `accuracy.json` and the Accuracy_Page i18n strings for banned phrases such as "accepted by", "will be accepted", "bank-approved" and "guarantee". Fail on a match. Check that the scan fails on a planted phrase.
    - The web i18n part runs after task 20 has added the keys.
    - _Requirements: R23.1, R23.2, R23.3_

- [x] 17. Add the `accuracy` job to CI (M3-07)
  - Job `accuracy` in `.github/workflows/ci.yml`: checkout with `fetch-depth: 0`, `npm run eval:accuracy`, job summary with `if: always()`, then `git diff --exit-code -- evals/reports/accuracy.md` and `readme-snippet.ts --check README.md`. No secret, no LLM call.
  - _Requirements: R19.1, R19.2, R19.3, R19.4, R19.5, R19.6_

- [ ] 18. Server route (M3-07)
  - [x] 18.1 Implement `apps/server/src/accuracy/route.ts`
    - `GET /api/v1/accuracy`, public entry in the authorization matrix, `Cache-Control: public, max-age=300`, zod schema, `report: null` when absent, version only for another `schemaVersion`, 500 problem on a bad file, `timeToClear500Rows` from `load.json`. `COPY evals/reports/` in the Dockerfile runtime image.
    - _Requirements: R20.1, R20.2, R20.3, R20.4, R20.5, R20.6, R20.7, R20.8_

  - [x] 18.2 Write route tests (`apps/server/test/accuracy.test.ts`)
    - Public access, committed report served unchanged, `report: null`, `load.json` value, newer `schemaVersion`, 500 problem on a bad report, entry in the OpenAPI document.
    - _Requirements: R20.1, R20.2, R20.4, R20.5, R20.6, R20.7_

- [ ] 19. Accuracy page in `apps/web` (M3-07)
  - [ ] 19.1 Build the `/accuracy` route and i18n keys
    - `apps/web/src/routes/accuracy.tsx` to `docs/design/screens/accuracy.md`. Public, TanStack Query on `GET /api/v1/accuracy`. Hand-labelled first, synthetic separate, deterministic headline, LLM-assisted blocks secondary and labelled, "not measured" note, "Time to clear 500 rows" or "not yet measured". States: loading, empty, error, unsupported format. Every string is an i18n key, and the Reference_Label has one key. The page formats `pct` and recomputes nothing.
    - _Requirements: R21.1, R21.2, R21.3, R21.4, R21.5, R21.6, R21.7, R21.8_

  - [ ] 19.2 Write page tests and the axe check
    - Replay the real response from `apps/web/test/accuracy-fixture.ts`, which reads the committed `evals/reports/accuracy.json`. Hold no copy of the report. Test each state, table captions and header scopes, keyboard-only use, and axe WCAG 2.2 AA in the loading, empty, error and loaded states.
    - _Requirements: R21.9, R21.10, R21.11, R21.13_

  - [ ] 19.3 Run the `ui-reviewer` agent on the page
    - Fix every finding and rerun until it returns PASS.
    - _Requirements: R21.12_

- [ ] 20. Checkpoint - scoring, report, route and page are green
  - Run `npx vitest run evals/accuracy`, the server accuracy test and the web accuracy tests. Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R24.1, R24.6_

- [ ] 21. Log the Kiro spec session in `docs/kiro-usage.md` (M3-07)
  - Add one row: date, ticket M3-07, surface, what ran, Kiro version, credits from `/usage` before and after.
  - _Requirements: R13.1_

- [ ] 22. Final checkpoint - ensure all tests pass
  - Run `./scripts/landing-checks.sh`. Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R14.1, R19.1, R22.3_
