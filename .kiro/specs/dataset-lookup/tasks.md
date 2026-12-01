# Implementation Plan: dataset-lookup

## Overview

Ticket M2-11 adds the dataset stage to the structuring pipeline. The plan runs bottom-up: log and schema first, then the pipeline port change, the pure resolver in `packages/core`, fixtures, the seed, the read-only repository, and last the server adapter and job wiring. Each property task (P-DS-1 to P-DS-4) records one planted bug, with the counterexample and seed, before the real code is restored. Language is TypeScript (design uses TypeScript).

## Notes

- Hot files (engineering coordination, one ticket at a time): `packages/db/src/schema/*`, `drizzle/` migrations and `packages/core/src/provenance.ts`.
- M2-11 adds only a NEW file `packages/db/src/schema/datasets.ts` and a NEW migration `drizzle/0008_*.sql`. It edits no existing file in those hot paths. If an index re-export is needed, coordinate it first.
- `packages/core/src/provenance.ts` is NOT touched. `DatasetProvenance` is used as it exists.
- `packages/core` stays pure: no I/O, framework, SDK or DB import (R6.1).
- Tests seed rows from `fixtures/datasets/` only (R5.3). Synthetic or committed extract data only, no network in tests.
- Property tests run at least 500 runs each, use domain arbitraries and put the property ID in the test name (R13.5, R13.6).

## Tasks

- [ ] 1. Spec and usage log
  - [ ] 1.1 Add the `docs/kiro-usage.md` row for the creation of the dataset-lookup spec (M2-11)
    - Row has date, ticket M2-11, surface, what ran, Kiro version and credits used
    - Confirm `.kiro/specs/dataset-lookup/` holds requirements.md, design.md (P-DS-1..4 named) and tasks.md
    - _Requirements: R1.1, R1.2_

- [ ] 2. Dataset schema and migration 0008 (M2-11)
  - [ ] 2.1 Add `packages/db/src/schema/datasets.ts` and migration `drizzle/0008_*.sql`
    - Define `dataset_versions` (id, dataset, source_url, retrieved, sha256, row_count, loaded_at; unique on dataset and sha256)
    - Define `geonames_postal` with an index on (`country`, `postcode_key`) and `jp_post` with an index on (`postcode`)
    - Both data tables reference `dataset_versions.id`
    - Migration adds only what M1-02 did not create, and grants `SELECT` only on the three tables to `fourx35_app`
    - New files only, no edit to existing hot files (see Notes)
    - _Requirements: R2.1, R2.2, R2.3, R2.4_

  - [ ] 2.2 Write migration tests
    - Applies on a fresh database
    - Rolls forward from the M1 schema
    - A second `make migrate` changes nothing
    - `fourx35_app` can `SELECT` and cannot write the three tables
    - _Requirements: R2.5, R2.6, R2.7_

- [ ] 3. Pipeline support for `DatasetOutcome` (M2-11)
  - [ ] 3.1 Update `packages/core/src/structuring/pipeline.ts`
    - Accept a bare candidate array or a `DatasetOutcome` from `DatasetPort`
    - For an outcome: drop candidates named in `replaces`, add `candidates`, add `findings` to the Proposal, expose `knownTown` as `validators.knownTown`
    - Bare arrays keep working unchanged
    - Do not touch `provenance.ts`
    - _Requirements: R6.3, R6.4_

  - [ ] 3.2 Write unit tests for the pipeline merge
    - Bare array, outcome with `replaces`, findings in the Proposal, `knownTown` exposed
    - _Requirements: R6.3, R6.4_

- [ ] 4. Core dataset resolver `packages/core/src/structuring/datasets.ts` (M2-11)
  - [ ] 4.1 Add types, `postcodeKey` and `datasetKeys`
    - Export `DatasetKeys`, `GeonamesPlace`, `JpPostRecord`, `DatasetHits`, `DatasetLookup`
    - `postcodeKey`: upper-case, strip non-alphanumerics, strip LU/LV/MD/AZ country prefix
    - `datasetKeys`: `jpPost` key for JP, `geonames` key for others, null fields when no `PstCd` candidate or no settled country
    - Import nothing with I/O
    - _Requirements: R6.1, R6.2, R6.5_

  - [ ] 4.2 Implement the Corroboration_Normaliser and GeoNames resolution
    - Exact level (NFC, case fold, whitespace) and Folded level (plus `latin-ascii@1`), nothing else
    - Group places by Exact form; 0 places gives `dataset.no_match`; 2 or more gives `dataset.ambiguous` with the count
    - One place: existing `TwnNm` equal at Exact keeps the span value and adds `knownTown`; equal at Folded replaces it with a `dataset` value; otherwise `dataset.no_match`
    - No `TwnNm` candidate: find the place once as a whole word run outside the `PstCd` and `Ctry` spans (Exact gives `span`, Folded gives `dataset`); not found or found more than once gives `dataset.no_match`
    - Build the Dataset_Citation (`datasetId`, `recordKey`, `unique: true`, `source`); omit the field when no citation can be formed
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R8.1, R8.2, R8.3, R8.4, R8.5, R12.1, R12.3_

  - [ ] 4.3 Implement Japan Post resolution, coverage list and `datasetPort`
    - Kanji city and town base each occurring exactly once and not overlapping; placeholder towns (`以下に掲載がない場合`, `一円`) never used
    - Count distinct corroborated triples: 0 gives `dataset.no_match`, 2 or more gives `dataset.ambiguous`, 1 emits romanised prefecture, city part(s) and town base with their kanji spans
    - Element assignment and `replaces` as in design.md
    - Coverage_List countries (CN, BR, GB, NL, CA, IE, TW) give `dataset.partial_coverage` instead of `dataset.no_match`; `dataset.ambiguous` stays unchanged
    - A `null` dataset in `DatasetHits` yields an empty outcome
    - `datasetPort(lookup)` adapts a batching `DatasetLookup` to the per-record `DatasetPort`
    - _Requirements: R6.2, R6.5, R9.1, R9.2, R9.3, R9.4, R9.5, R11.1, R11.2, R12.1, R12.2, R12.3_

  - [ ] 4.4 Add shared domain arbitraries `packages/core/src/structuring/datasets.arbitraries.ts`
    - Address text from Latin with diacritics, CJK, Devanagari, Arabic and Cyrillic words
    - Whitespace runs of 1, 2 and 3 or more, tabs and U+00A0; NFC and NFD forms
    - Name lengths at 34, 35, 36 (`TwnNm` family), 15, 16, 17 (`PstCd`) and 69, 70, 71 (surrounding text)
    - `GeonamesPlace` and `JpPostRecord` hit arrays of size 0 to 4, with accented/unaccented pairs and exact duplicates
    - No bare `fc.string()`
    - _Requirements: R13.6_

  - [ ] 4.5 Write unit tests `packages/core/src/structuring/datasets.test.ts`
    - `postcodeKey` per prefix style, including `L-4968` giving `4968`
    - GeoNames branches: Exact, Folded (`MUNCHEN` yes, `MUENCHEN` no), neither, word run found 0, 1 and 2 or more times
    - One example per Coverage_List country; AE and HK never looked up
    - Empty outcome with no `PstCd` candidate or no settled country
    - Every produced `dataset` candidate is accepted by `buildProposal`
    - _Requirements: R6.2, R6.5, R7.2, R7.3, R7.4, R8.1, R8.2, R8.3, R8.4, R8.5, R11.2, R12.2_

  - [ ] 4.6 Write the AC5 Japan Post fixture test
    - Seed the matching `1120001` row from `fixtures/datasets/jp-post-sample.csv`
    - `〒112-0001 東京都文京区白山` (country given) yields `CtrySubDvsn` `TOKYO TO`, `DstrctNm` `BUNKYOU KU`, `TwnLctnNm` `HAKUSAN`, all `dataset` provenance citing the Japan Post record
    - Same postcode with a different kanji town yields no value and `dataset.no_match`
    - Two corroborated records for one postcode give `dataset.ambiguous` with the count (ticket AC6 for Japan Post)
    - A GeoNames postcode with two places gives no value and `dataset.ambiguous` with the count (ticket AC6)
    - _Requirements: R8.2, R9.2, R9.3, R9.4, R9.6, R9.7, R12.1_

  - [ ] 4.7 Write property test for P-DS-1 in `packages/core/src/structuring/datasets.property.test.ts`
    - **Property 1: Dataset values require a unique, corroborated match (P-DS-1)**
    - Test name contains `P-DS-1`, `numRuns: 500` or more, tag `Feature: dataset-lookup, Property 1`
    - Planted bug: emit a value whenever the hits are non-empty, ignoring corroboration. Record the fast-check counterexample and seed in a comment above the test, then restore the real code and confirm green
    - **Validates: P-DS-1**
    - _Requirements: R7.2, R7.3, R7.4, R8.1, R8.2, R8.4, R8.5, R9.2, R9.3, R9.4, R13.1, R13.5, R13.7_

  - [ ] 4.8 Write property test for P-DS-2 in `packages/core/src/structuring/datasets.property.test.ts`
    - **Property 2: Every dataset value is fully cited and Proposal-valid (P-DS-2)**
    - Test name contains `P-DS-2`, `numRuns: 500` or more; `source` lies within the record text; `buildProposal` accepts the candidate
    - Planted bug: omit `recordKey` or point `source` outside the record bounds. Record the counterexample and seed, then restore the real code
    - **Validates: P-DS-2**
    - _Requirements: R12.1, R12.2, R13.2, R13.5, R13.7_

  - [ ] 4.9 Write property test for P-DS-3 in `packages/core/src/structuring/datasets.property.test.ts`
    - **Property 3: Zero or several matches never produce a value (P-DS-3)**
    - Test name contains `P-DS-3`, `numRuns: 500` or more; zero gives exactly one `dataset.no_match`, two or more gives exactly one `dataset.ambiguous` carrying the count
    - Planted bug: skip the `dataset.no_match` finding when the hit count is zero. Record the counterexample and seed, then restore the real code
    - **Validates: P-DS-3**
    - _Requirements: R8.1, R8.2, R9.3, R9.4, R13.3, R13.5, R13.7_

  - [ ] 4.10 Write property test for P-DS-4 in `packages/core/src/structuring/datasets.property.test.ts`
    - **Property 4: Resolution is order-independent and repeatable (P-DS-4)**
    - Test name contains `P-DS-4`, `numRuns: 500` or more; permuted `DatasetHits` arrays and a repeated call give an identical outcome by stable JSON
    - Planted bug: pick the first-seen place instead of grouping by Exact form. Record the counterexample and seed, then restore the real code
    - **Validates: P-DS-4**
    - _Requirements: R13.4, R13.5, R13.7_

- [ ] 5. Dataset fixtures (M2-11)
  - [ ] 5.1 Create `fixtures/datasets/geonames-sample.tsv`, `fixtures/datasets/jp-post-sample.csv` and `fixtures/datasets/README.md`
    - A few hundred real rows from the pinned files across JP, IN, DE, GB, US and FR
    - Include the `1120001` Bunkyo-ku Hakusan row, a two-place postcode, and rows for AE and HK, exact duplicates and a bracket-continuation Japan Post case so the seed hygiene can be tested
    - README gives source, licence and attribution of each extract
    - _Requirements: R5.1, R5.2_

- [ ] 6. Dataset seed `packages/db/seed/datasets/` (M2-11)
  - [ ] 6.1 Implement `common.ts`
    - sha256 of a file, built-in zip reader (central directory plus `node:zlib` `inflateRawSync`), version id builder `<dataset>@<retrieved>.<sha256 first 12>`
    - Transactional truncate, insert, retire superseded versions, record the new `dataset_versions` row; no-op without a transaction when `(dataset, sha256)` is present
    - Source resolution against `data/sources.json` (never rewritten), cache in `data/raw/`, `--from-fixtures` and `--fresh`; a sha256 that differs from the pin is logged and recorded, not failed
    - No new package dependency
    - _Requirements: R4.1, R4.2, R4.3, R4.6, R4.9_

  - [ ] 6.2 Implement `geonames.ts`
    - Stream `allCountries.zip`, exclude AE and HK, keep one row per group of exact duplicates, trim, empty string to `NULL`
    - Compute `postcode_key` with core `postcodeKey`, batch insert with `unnest`
    - _Requirements: R4.2, R4.4, R4.6_

  - [ ] 6.3 Implement `jp-post.ts`
    - Decode with `TextDecoder("shift_jis")`, merge rows with the same postcode until the open `（` closes, keep placeholder towns marked, batch insert
    - _Requirements: R4.2, R4.5, R4.6_

  - [ ] 6.4 Implement `cli.ts` and the `make seed-datasets` target
    - Parse `--from-fixtures` and `--fresh`, run both loaders, print rows and elapsed time per dataset
    - `--from-fixtures` makes no network request
    - Add `seed-datasets` to the `Makefile`
    - _Requirements: R4.7, R4.8, R4.9_

  - [ ] 6.5 Write seed tests
    - Seeding the fixtures twice leaves identical row counts; `dataset_versions` holds source URL, retrieval date and sha256 (ticket AC4)
    - AE and HK excluded, duplicates collapsed, bracket rows merged, Shift_JIS decoded
    - `--from-fixtures` makes no network call; a changed, unpinned sha256 still loads and is logged; a failure mid-transaction leaves the previous version intact
    - Elapsed time is printed
    - _Requirements: R4.1, R4.3, R4.4, R4.5, R4.8, R4.9, R4.10, R5.3_

- [ ] 7. Dataset repository `packages/db/src/repos/datasets.ts` (M2-11)
  - [ ] 7.1 Implement `loadedVersions`, `lookupGeonames` and `lookupJpPost`
    - Read-only, no workspace identifier anywhere, kept outside the workspace-scoped repository layer
    - Batched queries over a list of keys
    - _Requirements: R3.1_

  - [ ] 7.2 Write repository tests against the seeded fixtures
    - Lookups by key, empty table, no workspace parameter in any signature
    - _Requirements: R3.1, R5.3_

- [ ] 8. Server adapter and job wiring (M2-11)
  - [ ] 8.1 Implement `apps/server/src/modules/structuring/datasets.ts` (`createDatasetAdapter`)
    - One batched query per chunk of at most 200 records, `SET LOCAL statement_timeout = 5000` inside a savepoint
    - Read only through the Dataset_Repository
    - On `42P01`, empty dataset or timeout, return `{ geonames: null, jpPost: null }` (or the affected dataset only) for the chunk and log one `warn` line naming the cause; never raise
    - _Requirements: R3.2, R10.1, R10.2, R10.3_

  - [ ] 8.2 Wire `structure.job.ts`
    - Pass `datasetPort(createDatasetAdapter(pool))` as the dataset port to `runPipeline`
    - Chunks of at most 200 records, no slow work in a request
    - _Requirements: R10.1, R10.4_

  - [ ] 8.3 Write adapter degradation and job integration tests
    - Missing table, empty table and timeout each turn the dataset off for the chunk without raising and log a warning
    - Structuring job with empty dataset tables completes and every record keeps the deterministic partial with no dataset candidates and no dataset findings (ticket AC7)
    - Seeded fixtures: a record with a unique corroborated postcode gets a `dataset` value and `knownTown`
    - _Requirements: R10.3, R10.4, R10.5, R6.4_

- [ ] 9. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Record the real `make seed-datasets` timing and row counts in the PR (a manual step, not a code task)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "5.1"] },
    { "id": 1, "tasks": ["2.2", "3.2", "4.1", "6.1"] },
    { "id": 2, "tasks": ["4.2", "6.2", "6.3", "7.1"] },
    { "id": 3, "tasks": ["4.3", "6.4"] },
    { "id": 4, "tasks": ["4.4", "4.5", "4.6", "6.5", "7.2", "8.1"] },
    { "id": 5, "tasks": ["4.7", "8.2"] },
    { "id": 6, "tasks": ["4.8", "8.3"] },
    { "id": 7, "tasks": ["4.9"] },
    { "id": 8, "tasks": ["4.10"] },
    { "id": 9, "tasks": ["9"] }
  ]
}
```
