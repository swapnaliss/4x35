# Requirements Document

## Introduction

Ticket M2-11 (ADR 0003, 0007, 0008, 0018) adds the dataset stage to the structuring pipeline from M2-10. Postcodes found in a record are looked up in GeoNames postal codes (every country except Japan) and Japan Post `KEN_ALL_ROME` (Japan). A `dataset` value is produced only on a unique match that an input span corroborates. Otherwise the record keeps its deterministic partial and carries a finding. A match also tells M2-15 that a town is known.

Out of scope (ticket): fuzzy matching or spelling correction; datasets other than GeoNames postal and Japan Post; showing citations in the UI (M2-19); confidence and auto-approval (M2-15). `dataset` values are never auto-approvable (ADR 0008).

## Ticket acceptance criteria (verbatim)

Copied from `.github/plan/M2-11-dataset-lookup.md`. Each is followed by the requirements that cover it.

1. The Kiro spec exists at `.kiro/specs/dataset-lookup/` with P-DS-1..4 named, and `docs/kiro-usage.md` has an entry. _Covered by R1._
2. P-DS-1..4 pass as fast-check property tests (at least 500 runs each) over generated lookup results and inputs. _Covered by R13._
3. The migration applies cleanly on a fresh database and rolls forward from M1's schema (`make migrate` twice is a no-op). _Covered by R2._
4. Seeding from the committed extracts twice leaves the same row counts, and `dataset_versions` holds the source URL, retrieval date and sha256. _Covered by R4, R5._
5. A JP fixture `〒112-0001 東京都文京区白山` with the matching sample row yields romanised prefecture, city and town values with `dataset` provenance citing the Japan Post record; the same postcode with a different kanji town yields no value and `dataset.no_match`. _Covered by R9, R12._
6. A postcode with two places in the extract yields no value and `dataset.ambiguous` with the count. _Covered by R8._
7. With the dataset tables empty, the structuring job still completes and the records carry the deterministic partial (integration test). _Covered by R10._
8. `make seed-datasets` against the real downloads completes on the local stack in under 5 minutes (time printed), and the row counts are recorded in the PR. _Covered by R4._

## Deviations from the ticket

- The ticket decodes Japan Post with iconv-lite. The brief decides on the built-in WHATWG `TextDecoder("shift_jis")`, so no new dependency (R4.6).
- GeoNames `allCountries.zip` is read by a built-in zip reader (`node:zlib`), also without a new dependency (R4.6).
- The ticket's "full files for GB, NL and CA only if M0-08 cleared their licences" is not exercised. The full files are not loaded, so those countries return `dataset.partial_coverage` (R11.2). IE is added to that list because `docs/evidence/datasets.md` §5 records its codes as routing keys only.
- `DatasetPort.lookup` in `pipeline.ts` returns bare candidates. The ticket's findings and `validators.knownTown` need a richer return, so R6.3 and R6.4 let it return a `DatasetOutcome` as well, keeping bare arrays valid.
- Seed hygiene (R4.4 and R4.5) comes from `docs/evidence/datasets.md` §5, which says what M2-11 must exclude.

## Glossary

- **Dataset_Spec**: the Kiro spec `.kiro/specs/dataset-lookup/`.
- **Usage_Log**: `docs/kiro-usage.md`.
- **Dataset_Core**: the pure module `packages/core/src/structuring/datasets.ts`. No I/O.
- **Dataset_Keys**: `DatasetKeys`, the lookup keys of one record: `geonames` (`{country, postcodeKey}`) and `jpPost` (a 7-digit postcode), each `null` when not applicable.
- **Dataset_Lookup**: the port in the Dataset_Core that returns the Dataset_Hits for a list of Dataset_Keys.
- **Dataset_Hits**: `DatasetHits`, `{geonames, jpPost}`. A `null` field means that dataset is off (missing table, nothing loaded, or timeout).
- **Dataset_Resolver**: the pure function `resolveDatasetCandidates(...)`.
- **Dataset_Outcome**: `DatasetOutcome` from `pipeline.ts`: `candidates`, `findings`, `knownTown` and `replaces`.
- **Structuring_Pipeline**: `runPipeline` in `packages/core/src/structuring/pipeline.ts`, with its `DatasetPort`.
- **Corroboration_Normaliser**: the comparison of an input span with a dataset value using only closed transform table entries: NFC, case fold, whitespace and Latin-ASCII folding.
- **Exact_Level**: NFC, case fold and whitespace.
- **Folded_Level**: the Exact_Level plus Latin-ASCII folding. `MUNCHEN` corroborates `München` at this level. `MUENCHEN` does not.
- **Place**: a distinct GeoNames place for a key, grouped by its Exact_Level form.
- **Dataset_Value**: a candidate whose provenance is `kind: "dataset"`.
- **Dataset_Citation**: the `DatasetProvenance` of a Dataset_Value: `datasetId`, `recordKey`, `unique: true` and `source` (the corroborating input span).
- **Dataset_Version**: a row of `dataset_versions`, for dataset id `geonames-postal` or `japanpost-roman` (the ids in `data/sources.json`).
- **Dataset_Schema**: `packages/db/src/schema/datasets.ts` and its `drizzle/` migration, defining `dataset_versions`, `geonames_postal` and `jp_post`.
- **Dataset_Repository**: `packages/db/src/repos/datasets.ts`, the read-only dataset repository outside the workspace-scoped repository layer.
- **Dataset_Seed**: `packages/db/seed/datasets/{geonames,jp-post}.ts`, run by `make seed-datasets`.
- **Source_Manifest**: `data/sources.json`.
- **Dataset_Fixtures**: `fixtures/datasets/geonames-sample.tsv`, `fixtures/datasets/jp-post-sample.csv` and `fixtures/datasets/README.md`.
- **Coverage_List**: the countries with partial or no GeoNames coverage, documented in `design.md`.
- **Dataset_Finding**: a finding with code `dataset.no_match`, `dataset.ambiguous` or `dataset.partial_coverage`, severity `warn`, targeting `PstCd`.
- **Known_Town**: `validators.knownTown`, the `knownTown` list of the Dataset_Outcome, read by M2-15.
- **Dataset_Adapter**: `apps/server/src/modules/structuring/datasets.ts`.
- **Structuring_Job**: the pg-boss job that runs the Structuring_Pipeline over a batch.
- **Property_Suite**: the fast-check tests for P-DS-1 to P-DS-4.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a reviewer, I want the Kiro spec written first and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Dataset_Spec SHALL contain `requirements.md` in EARS form, `design.md` naming P-DS-1, P-DS-2, P-DS-3 and P-DS-4, and `tasks.md`.
2. THE Usage_Log SHALL contain an entry for the creation of the Dataset_Spec.

### Requirement 2: Dataset schema and migration

**User Story:** As a developer, I want the dataset tables created by one migration, so that every environment has the same reference data layout.

#### Acceptance Criteria

1. THE Dataset_Schema SHALL define `geonames_postal` with country, postcode, place, admin1 to admin3 names and codes, and `dataset_version`, indexed on (`country`, postcode key).
2. THE Dataset_Schema SHALL define `jp_post` with postcode, prefecture, city and town in kanji and in romanised form, and `dataset_version`, indexed on (`postcode`).
3. THE Dataset_Schema SHALL define `dataset_versions` holding the source URL, retrieval date and sha256 of each loaded file.
4. IF M1-02 already created a table or index, THEN THE migration SHALL add only what is missing.
5. WHEN `make migrate` runs on a fresh database, THE migration SHALL apply without error.
6. WHEN `make migrate` runs on a database at the M1 schema, THE migration SHALL roll forward without error.
7. WHEN `make migrate` runs a second time, THE migration SHALL change nothing.

### Requirement 3: Dataset repository

**User Story:** As a developer, I want reference data read through one workspace-independent read-only repository, so that the structuring stage touches no workspace data.

#### Acceptance Criteria

1. THE Dataset_Repository SHALL read `dataset_versions`, `geonames_postal` and `jp_post` without a workspace identifier.
2. THE Dataset_Adapter SHALL read datasets through the Dataset_Repository only.

### Requirement 4: Idempotent seed

**User Story:** As an operator, I want to load the datasets once and re-run the command safely, so that setup is repeatable.

#### Acceptance Criteria

1. WHEN the Dataset_Seed runs and `dataset_versions` already holds the dataset version of the source file, THE Dataset_Seed SHALL leave the tables unchanged.
2. THE Dataset_Seed SHALL load only the columns that the Dataset_Schema defines.
3. THE Dataset_Seed SHALL record the source URL, retrieval date and sha256 of each loaded file in a `dataset_versions` row.
4. THE Dataset_Seed SHALL exclude GeoNames rows for AE and HK and keep one row of each group of exact duplicates (`docs/evidence/datasets.md` §5).
5. WHEN consecutive Japan Post rows share a postcode and a town opens `（` without closing it, THE Dataset_Seed SHALL merge those rows until the row that closes the bracket (`docs/evidence/datasets.md` §5).
6. THE Dataset_Seed SHALL decode the Japan Post file with `TextDecoder("shift_jis")` and read `allCountries.zip` with a built-in zip reader, without a new package dependency.
7. THE `make seed-datasets` target SHALL run the Dataset_Seed.
8. WHEN `make seed-datasets` runs against the real downloads on the local stack, THE Dataset_Seed SHALL print the elapsed time and complete in under 5 minutes.
9. WHERE the `--from-fixtures` option is given, THE Dataset_Seed SHALL read the Dataset_Fixtures and make no network request.
10. WHEN the Dataset_Seed runs twice on the Dataset_Fixtures, THE Dataset_Seed SHALL leave the same row counts as after the first run.

### Requirement 5: Fixtures

**User Story:** As a developer, I want committed extracts of both datasets, so that tests never use the network.

#### Acceptance Criteria

1. THE Dataset_Fixtures SHALL contain real rows from the pinned files, a few hundred rows across JP, IN, DE, GB, US and FR.
2. THE `fixtures/datasets/README.md` SHALL give the source, licence and attribution of each extract.
3. WHEN a test needs dataset rows, THE test SHALL seed them from the Dataset_Fixtures.

### Requirement 6: Port and pipeline integration

**User Story:** As a developer, I want the pipeline to ask the datasets through a core port, so that the core stays free of I/O.

#### Acceptance Criteria

1. THE Dataset_Core SHALL import no framework, SDK, database or other I/O module.
2. WHEN a record has a `PstCd` candidate and a settled country, THE Dataset_Core SHALL build Dataset_Keys from that candidate, with a `jpPost` key for JP and a `geonames` key for every other country.
3. THE Structuring_Pipeline SHALL accept from the `DatasetPort` either a bare candidate array or a Dataset_Outcome.
4. WHEN the `DatasetPort` returns a Dataset_Outcome, THE Structuring_Pipeline SHALL remove the candidates for each element in `replaces`, add the outcome candidates, add its findings to the Proposal and expose its `knownTown` as Known_Town.
5. WHEN a record has no `PstCd` candidate or no settled country, THE Dataset_Resolver SHALL return an empty Dataset_Outcome.

### Requirement 7: Corroboration normalisation

**User Story:** As a treasury analyst, I want a documented comparison between input text and dataset text, so that a match is never a guess.

#### Acceptance Criteria

1. THE Corroboration_Normaliser SHALL use only NFC, case fold, whitespace and Latin-ASCII folding from the transform table.
2. WHEN an input span equals a dataset value at the Exact_Level, THE Dataset_Resolver SHALL treat the span as an exact corroboration.
3. WHEN an input span equals a dataset value at the Folded_Level and not at the Exact_Level, THE Dataset_Resolver SHALL treat the span as a folded corroboration.
4. IF an input span equals a dataset value at neither level, THEN THE Dataset_Resolver SHALL treat the span as no corroboration.

### Requirement 8: GeoNames matching

**User Story:** As an AP clerk, I want a town proposed from a postcode only when the postcode and the text agree, so that nothing is invented.

#### Acceptance Criteria

1. WHEN the key returns no Place, THE Dataset_Resolver SHALL produce no value and the finding `dataset.no_match`.
2. WHEN the key returns two or more Places, THE Dataset_Resolver SHALL produce no value and the finding `dataset.ambiguous`, whose message carries the count.
3. WHEN the key returns exactly one Place and a `TwnNm` span candidate equals it at the Exact_Level, THE Dataset_Resolver SHALL keep that `span` value and add `TwnNm` to `knownTown`.
4. WHEN the key returns exactly one Place and an input span equals it at the Folded_Level only, THE Dataset_Resolver SHALL produce a Dataset_Value for `TwnNm` with the dataset spelling and a Dataset_Citation of that span.
5. IF the key returns exactly one Place and no input span corroborates it, THEN THE Dataset_Resolver SHALL produce no value and the finding `dataset.no_match`.

### Requirement 9: Japan Post matching

**User Story:** As a payroll specialist, I want romanised Japanese values only from a Japan Post record that the kanji input confirms, so that no romanisation is invented (ADR 0018).

#### Acceptance Criteria

1. THE Dataset_Resolver SHALL use Japan Post and not GeoNames for JP.
2. WHEN the record has a Japan postcode and kanji city and town text that equal the kanji fields of exactly one distinct Japan Post record for that postcode, THE Dataset_Resolver SHALL produce Dataset_Values with the romanised prefecture, city and town from that record.
3. WHEN the kanji text matches two or more distinct Japan Post records, THE Dataset_Resolver SHALL produce no value and the finding `dataset.ambiguous` carrying the count.
4. WHEN the kanji text matches no Japan Post record for the postcode, THE Dataset_Resolver SHALL produce no value and the finding `dataset.no_match`.
5. THE Dataset_Resolver SHALL use the Japan Post placeholder towns `以下に掲載がない場合` and towns ending `一円` neither as a value nor as corroboration.
6. WHEN the input is `〒112-0001 東京都文京区白山` and the matching sample row is loaded, THE Dataset_Resolver SHALL produce romanised prefecture, city and town values with `dataset` provenance citing that Japan Post record.
7. WHEN the input has the same postcode and a different kanji town, THE Dataset_Resolver SHALL produce no value and the finding `dataset.no_match`.

### Requirement 10: Server adapter and degradation

**User Story:** As an operator, I want the structuring job to finish when the datasets are missing or slow, so that a dataset problem never blocks a batch.

#### Acceptance Criteria

1. THE Dataset_Adapter SHALL run one query per chunk of at most 200 records.
2. THE Dataset_Adapter SHALL apply a timeout of 5 s to that query.
3. IF a dataset table is missing, a dataset is empty, or the query times out, THEN THE Dataset_Adapter SHALL turn that dataset off for the chunk and log a warning, without raising an error.
4. WHILE a dataset is off, THE Structuring_Job SHALL complete the chunk and keep the deterministic partial of each record.
5. WHEN the dataset tables are empty, THE Structuring_Job SHALL complete and the records SHALL carry the deterministic partial (integration test).

### Requirement 11: Coverage limits

**User Story:** As a treasury analyst, I want the stage to say when a dataset does not cover a country, so that a missing match is not read as a bad address.

#### Acceptance Criteria

1. THE `design.md` SHALL list the Coverage_List.
2. WHEN the settled country is on the Coverage_List (CN codes ending 00, BR major CEPs only, outward-only GB, NL and CA, IE routing keys, AE, HK and TW) and the lookup yields no unique corroborated match, THE Dataset_Resolver SHALL produce no value and the finding `dataset.partial_coverage` instead of a guess.

### Requirement 12: Provenance of dataset values

**User Story:** As a reviewer, I want every dataset value to name its source record and the input text that confirms it, so that I can verify it (ADR 0008).

#### Acceptance Criteria

1. THE Dataset_Resolver SHALL give every Dataset_Value a Dataset_Citation with `datasetId`, `recordKey`, `unique: true` and the corroborating `source` span.
2. THE Dataset_Resolver SHALL build every Dataset_Value so that the Proposal constructor accepts it.
3. IF the Dataset_Resolver cannot form a Dataset_Citation for a field, THEN THE Dataset_Resolver SHALL leave the field empty for review (never-invent steering).

### Requirement 13: Properties

**User Story:** As a reviewer, I want the dataset invariants proved by property tests, so that the never-invent rule holds for generated inputs.

#### Acceptance Criteria

1. FOR ALL generated lookup results and inputs, THE Dataset_Resolver SHALL produce a Dataset_Value only when the lookup returns exactly one distinct place and an input span corroborates it under the Corroboration_Normaliser (P-DS-1).
2. FOR ALL generated lookup results and inputs, every Dataset_Value SHALL cite its dataset, record key and corroborating span (P-DS-2).
3. FOR ALL generated lookup results with zero or several matches, THE Dataset_Resolver SHALL produce no value and the finding `dataset.no_match` or `dataset.ambiguous` (P-DS-3).
4. FOR ALL generated lookup results and inputs for a given Dataset_Version, THE Dataset_Resolver SHALL return the same Dataset_Outcome on repeated calls (P-DS-4).
5. THE Property_Suite SHALL run each of P-DS-1 to P-DS-4 with at least 500 runs, with the property ID in the test name.
6. THE Property_Suite SHALL use domain arbitraries (whitespace runs of 3 or more, tabs, non-breaking spaces, CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms) per the specs steering.
7. THE Property_Suite SHALL record, for each property, one deliberately wrong implementation that it fails on, with counterexample and seed (specs steering).
