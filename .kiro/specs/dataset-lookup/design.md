# Design Document

## Overview

M2-11 adds the dataset stage to the structuring pipeline built in M2-10. A record with a settled
country and a `PstCd` candidate is looked up in GeoNames postal codes (every country except Japan)
or Japan Post `KEN_ALL_ROME` (Japan only). The stage never invents a value: a `dataset` candidate
is produced only when the lookup returns exactly one distinct place and an input span corroborates
it under a closed, documented normalisation (R6, R7, R8, R9, R12). Otherwise the record keeps its
deterministic partial from M2-10 and carries one of `dataset.no_match`, `dataset.ambiguous` or
`dataset.partial_coverage` (R8, R9, R11).

Four pieces carry this: `Dataset_Core` (pure resolver, R6), `Dataset_Schema`/`Dataset_Repository`
(reference tables, read-only, outside the workspace-scoped repository layer, R2, R3), `Dataset_Seed`
(idempotent load from `data/raw/` or the network, R4), and `Dataset_Adapter` (the server-side glue
that calls the repository and feeds the core port, with degradation, R10).

## Architecture

```mermaid
flowchart LR
  subgraph core["packages/core (pure, no I/O)"]
    P[pipeline.ts] -->|DatasetRequest| DS[datasets.ts: resolveDatasetCandidates]
    DS -->|DatasetOutcome| P
  end
  subgraph server["apps/server (I/O, adapters)"]
    J[structure.job.ts] --> A[modules/structuring/datasets.ts]
    A -->|DatasetPort.lookup| DS
    A --> R[packages/db/src/repos/datasets.ts]
  end
  subgraph db["packages/db"]
    R --> T[(dataset_versions\ngeonames_postal\njp_post)]
  end
  subgraph seed["packages/db/seed/datasets"]
    CLI[cli.ts] --> COMMON[common.ts] --> GN[geonames.ts] & JP[jp-post.ts]
    GN & JP --> T
  end
```

- `packages/core/src/structuring/datasets.ts` (Dataset_Core) is pure: `postcodeKey`, `datasetKeys`,
  `resolveDatasetCandidates` and `datasetPort`. No framework, SDK or DB import (R6.1). It never
  reads `data/raw/`, `data/sources.json` or a table; it only sees the `DatasetHits` its caller
  passes in.
- `packages/db/src/schema/datasets.ts` and `drizzle/0008_*.sql` (Dataset_Schema) add the three
  tables (R2).
- `packages/db/src/repos/datasets.ts` (Dataset_Repository) is the read-only reference-data
  repository for these tables. It takes no workspace id (R3.1), consistent with the structure
  steering's carve-out for GeoNames, Japan Post and chromium-i18n.
- `packages/db/seed/datasets/{common,geonames,jp-post,cli}.ts` (Dataset_Seed) populates the tables
  from `data/raw/` or the network, idempotently (R4).
- `apps/server/src/modules/structuring/datasets.ts` (Dataset_Adapter) is the only caller of the
  Dataset_Repository from the structuring job; it implements `DatasetPort` for `pipeline.ts` and
  degrades the chunk instead of failing it (R10).
- `fixtures/datasets/{geonames-sample.tsv,jp-post-sample.csv,README.md}` (Dataset_Fixtures) back
  deterministic tests and `--from-fixtures` seeding (R5).

## Components and Interfaces

### `packages/core/src/structuring/datasets.ts`

```ts
export function postcodeKey(country: string, value: string): string;
// upper-case, strip every non-alphanumeric character, then strip an LU/LV/MD/AZ country prefix
// ("L-4968" -> "4968"). One function; used by the seed (to build geonames_postal.postcode_key)
// and by the resolver (to build the lookup key from the record's PstCd candidate).

export interface DatasetKeys {
  readonly geonames: { readonly country: string; readonly postcodeKey: string } | null;
  readonly jpPost: string | null; // 7 digits
}
export function datasetKeys(request: DatasetRequest): DatasetKeys;
// null fields when the record has no PstCd candidate, no settled country, or the country is JP
// (geonames) / not JP (jpPost). Matches R6.2, R6.5.

export interface GeonamesPlace {
  readonly country: string;
  readonly postcode: string;
  readonly place: string;
  readonly admin1Name: string | null;
  readonly admin2Name: string | null;
  readonly datasetVersionId: string;
}
export interface JpPostRecord {
  readonly postcode: string;
  readonly prefectureKanji: string;
  readonly prefectureRomaji: string;
  readonly cityKanji: string;
  readonly cityRomaji: string;
  readonly townKanji: string;
  readonly townRomaji: string;
  readonly datasetVersionId: string;
}
export interface DatasetHits {
  readonly geonames: readonly GeonamesPlace[] | null; // null: GeoNames off for this call
  readonly jpPost: readonly JpPostRecord[] | null; // null: Japan Post off for this call
}

export interface DatasetLookup {
  readonly lookup: (keys: readonly DatasetKeys[]) => Promise<readonly DatasetHits[]>;
}

export function resolveDatasetCandidates(
  request: DatasetRequest,
  hits: DatasetHits,
): DatasetOutcome; // pure; DatasetRequest/DatasetOutcome imported from pipeline.ts

export function datasetPort(lookup: DatasetLookup): DatasetPort;
// adapts a batching DatasetLookup into pipeline.ts's per-record DatasetPort by building the
// DatasetKeys, calling lookup([keys]), and running resolveDatasetCandidates on the one result.
```

`pipeline.ts` already defines `DatasetRequest`, `DatasetOutcome` and `DatasetPort` (R6.3, R6.4) and
the merge behaviour: candidates named in `outcome.replaces` are dropped before `outcome.candidates`
are added, `outcome.findings` go into the Proposal, and `outcome.knownTown` is exposed as
`PipelineResult.validators.knownTown`. Dataset_Core targets these types unchanged; `datasets.ts`
does not duplicate or redefine them.

### `packages/db/src/schema/datasets.ts`

Drizzle table definitions for `dataset_versions`, `geonames_postal`, `jp_post` (see Data Models).
No business logic; `postcodeKey` computation happens at write time (seed) and read time (adapter
query), both calling the one core function.

### `packages/db/src/repos/datasets.ts`

```ts
export interface DatasetVersionRow { readonly id: string; readonly dataset: "geonames-postal" | "japanpost-roman"; }
export function loadedVersions(db): Promise<readonly DatasetVersionRow[]>;
export function lookupGeonames(db, keys: readonly {country: string; postcodeKey: string}[]): Promise<GeonamesPlace[]>;
export function lookupJpPost(db, postcodes: readonly string[]): Promise<JpPostRecord[]>;
```

Lives outside `packages/db/src/repos/<workspace>` (the workspace-scoped repository layer); it is
the same kind of global, read-only dataset repository the structure steering already carves out
for GeoNames, Japan Post and chromium-i18n. No workspace id parameter anywhere in this file (R3.1).
The seed loader (`packages/db/seed/datasets/common.ts`) also lives in `packages/db` but is seed-
only: it writes, under a transaction, and is never imported by `apps/server` at request time.

### `apps/server/src/modules/structuring/datasets.ts`

```ts
export function createDatasetAdapter(pool): DatasetLookup;
```

Implements `DatasetLookup.lookup` as: open a savepoint, `SET LOCAL statement_timeout = 5000`, call
`loadedVersions` once per chunk plus one batched query covering every key in the chunk, catch a
timeout or `42P01` (missing table) and return `{ geonames: null, jpPost: null }` for every key in
that chunk instead of throwing (R10.2, R10.3). Wired into `structure.job.ts` by passing
`datasetPort(createDatasetAdapter(pool))` as `ctx.dataset` to `runPipeline`.

### `packages/db/seed/datasets/{common,geonames,jp-post,cli}.ts`

- `common.ts`: shared helpers — sha256 of a file, the zip reader (central directory +
  `node:zlib.inflateRawSync`), the `dataset_versions` id builder
  (`${dataset}@${retrievedDate}.${sha256.slice(0, 12)}`), the transactional
  truncate/insert/retire/record sequence, and the `--from-fixtures` / `--fresh` / cache-in-
  `data/raw/` source resolution against `data/sources.json`.
- `geonames.ts`: streams `allCountries.zip`, excludes AE and HK, drops exact duplicate rows within
  a `(country, postcode)` group, trims values, empty string → `NULL`, computes `postcode_key`,
  batch-inserts with `unnest`.
- `jp-post.ts`: streams `KEN_ALL_ROME` decoded with `TextDecoder("shift_jis")`, merges open-
  bracket continuation rows, marks but keeps placeholder towns, batch-inserts.
- `cli.ts`: the `make seed-datasets` entry point; parses `--from-fixtures` / `--fresh`, runs both
  loaders, prints rows and elapsed time per dataset (R4.8).

## Data Models

### `dataset_versions`

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | `<dataset>@<retrieved date>.<sha256 first 12 hex>`, e.g. `geonames-postal@2026-11-24.2192f2f6db21` |
| `dataset` | text | `geonames-postal` \| `japanpost-roman` |
| `source_url` | text | from `data/sources.json` |
| `retrieved` | date | |
| `sha256` | text | 64 hex characters, the actual file hash (may differ from the pin) |
| `row_count` | integer | |
| `loaded_at` | timestamptz | |

Unique `(dataset, sha256)` (R2.3, R4.3). The restricted role `fourx35_app` (migration 0006) gets
`SELECT` only on this and the two tables below (new grant in the 0008 migration).

### `geonames_postal`

| Column | Type | Notes |
|---|---|---|
| `country` | text | ISO 3166-1 alpha-2 |
| `postcode` | text | verbatim from the file |
| `postcode_key` | text | `postcodeKey(country, postcode)` |
| `place` | text | |
| `admin1_name`, `admin1_code`, `admin2_name`, `admin2_code`, `admin3_name`, `admin3_code` | text, nullable | |
| `dataset_version` | text FK → `dataset_versions.id` | |

Index on `(country, postcode_key)` (R2.1).

### `jp_post`

| Column | Type | Notes |
|---|---|---|
| `postcode` | text | 7 digits |
| `prefecture_kanji`, `prefecture_romaji` | text | |
| `city_kanji`, `city_romaji` | text | |
| `town_kanji`, `town_romaji` | text | |
| `dataset_version` | text FK → `dataset_versions.id` | |

Index on `(postcode)` (R2.2). The migration adds only what M1-02 did not already create (R2.4) and
is a no-op on a second `make migrate` (R2.7).

### Core types

`DatasetKeys`, `GeonamesPlace`, `JpPostRecord`, `DatasetHits`, `DatasetLookup` as in Components
above. `DatasetRequest`, `DatasetOutcome`, `DatasetPort`, `Candidate`, `Finding`, `ElementRef`,
`DatasetProvenance` are the existing types from `pipeline.ts`, `proposal.ts` and `provenance.ts`
and are not redefined here.

## The rules

### Normalisation for corroboration (R7)

Two levels, built only from closed transform-table entries:

- **Exact**: NFC → case fold (upper then lower) → whitespace collapse.
- **Folded**: Exact, then Latin-ASCII folding (`latin-ascii@1`).

`MUNCHEN` corroborates `München` at Folded (Latin-ASCII folds `ü`→`u`); `MUENCHEN` does not (no
transform maps `ü`→`ue`).

### GeoNames (every country except JP) (R8, R11)

1. Group the key's places by their Exact-level form; the number of distinct groups is the place
   count.
2. 0 places → no value, finding `dataset.no_match` (or `dataset.partial_coverage` on the Coverage
   List — see below).
3. ≥2 places → no value, finding `dataset.ambiguous`, message carries the count.
4. Exactly 1 place:
   - a `TwnNm` candidate already exists for the record:
     - equal at Exact → keep the existing candidate, add `TwnNm` to `knownTown`.
     - equal at Folded only → replace it: a `dataset` value with the GeoNames spelling, citing the
       `TwnNm` candidate's span (`replaces` names that element).
     - neither → no value, finding `dataset.no_match`.
   - no `TwnNm` candidate: search the place name as a whole run of words in the record, outside the
     `PstCd` and `Ctry` spans, and it must occur exactly once:
     - Exact → a `span` candidate for `TwnNm` citing that run, add to `knownTown`.
     - Folded → a `dataset` value citing that run.
     - not found, or found more than once → no value, finding `dataset.no_match`.
5. Records with no `PstCd` candidate or no settled country: no lookup, no finding (R6.5).

Findings: severity `warn`, target the `PstCd` occurrence.

Citation (R12.1): `datasetId` = the `dataset_versions.id` that produced the hit, `recordKey` =
`<country>|<postcode>|<place>`, `unique: true`, `source` = the corroborating span.

### Japan Post (JP only; GeoNames unused for JP) (R9)

Key: the `PstCd` candidate's 7 digits.

A record is corroborated when, for one distinct Japan Post record:

- its kanji city occurs exactly once in the record (each part separately when the city has a
  space-separated ward, e.g. `横浜市　中区`), and
- its kanji town base (the town with any trailing `（…）` qualifier removed, e.g. `白山（２〜５丁目）`
  → `白山`) occurs exactly once,
- and the two occurrences do not overlap.

Count distinct corroborated `(prefecture, city, town base)` triples for the postcode:

- 0 → no value, finding `dataset.no_match`.
- ≥2 → no value, finding `dataset.ambiguous`, message carries the count.
- 1 → emit values:
  - romanised prefecture, only when the kanji prefecture itself also occurs in the record, citing
    the kanji prefecture span.
  - city part(s): split the romaji after the first `SHI` or `GUN` token (matching a kanji part
    ending `市` or `郡`) when the city has two kanji parts; each romaji part cites its own kanji
    span. When the split point cannot be found this way, skip city values entirely (the kanji
    candidate, if any, is left alone).
  - town base romaji (without its `(…)` qualifier), citing the kanji town-base span.

`recordKey` = `<postcode>|<prefecture>|<city>|<town>` (all kanji). Placeholder towns
(`以下に掲載がない場合`, towns ending `一円`) are stored but never used as a value or as corroboration
(R9.5).

Element assignment for each value: the element of an existing parser candidate whose span is
exactly that kanji span (that candidate is named in `replaces`); when there is no such candidate,
and only when that element has no other candidate: prefecture → `CtrySubDvsn`, city part ending
`市`/`町`/`村` → `TwnNm`, ending `区` → `DstrctNm`, town base → `TwnLctnNm`.

Worked example (R9.6, ticket AC5): `〒112-0001 東京都文京区白山` (country given) → `CtrySubDvsn`
`TOKYO TO`, `DstrctNm` `BUNKYOU KU`, `TwnLctnNm` `HAKUSAN`, all `dataset` citing the loaded Japan
Post record for `1120001`. The same postcode with a different kanji town → no value,
`dataset.no_match` (R9.7).

### Partial coverage (R11)

| Country | Defect (docs/evidence/datasets.md §5) | Rule |
|---|---|---|
| AE | Every row is a bogus 5+5-digit pair; the UAE has no postcode system | Excluded at seed time; never looked up |
| HK | One placeholder row for the whole territory | Excluded at seed time; never looked up |
| TW | No GeoNames postal rows at all | No lookup; a `PstCd` candidate with country TW produces no finding (nothing to query) |
| GB | GeoNames holds the outward code only (`AB10`), not the full postcode; the full file (`GB_full.csv.zip`) is Royal Mail copyright, not CC-BY | Lookup by outward code only; a miss gives `dataset.partial_coverage` |
| NL | 4-digit part only, no letter pair | Lookup by the 4-digit part only; a miss gives `dataset.partial_coverage` |
| CA | FSA only (3 characters) | Lookup by FSA only; a miss gives `dataset.partial_coverage` |
| IE | Eircode routing key only (3 characters) | Lookup by routing key only; a miss gives `dataset.partial_coverage` |
| CN | Codes ending `00` only (city-level) | Lookup by the full code; a miss gives `dataset.partial_coverage` (never widen to the city code) |
| BR | Major CEPs only (mostly `-000`) | Lookup by the full code; a miss gives `dataset.partial_coverage` (never match on the prefix alone) |

On this list, "the lookup yields no unique corroborated match" (0 places, or a single place with no
corroborating span) produces `dataset.partial_coverage` instead of `dataset.no_match`; an ambiguous
match (≥2 places) is still `dataset.ambiguous` (R11.2). TW never reaches the resolver with a hit at
all (no rows loaded), so its `PstCd` candidates simply get `dataset.partial_coverage` as the "0
places" outcome.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Dataset values require a unique, corroborated match (P-DS-1)

For all generated `DatasetRequest`s and `DatasetHits`, `resolveDatasetCandidates` SHALL produce a
`dataset`-provenance candidate for an element only when the hits contain exactly one distinct place
for that element's key and some span in the record's text corroborates that place's name at the
Exact or Folded level under the Corroboration_Normaliser.

**Validates: Requirements 7.2, 7.3, 7.4, 8.1, 8.2, 8.4, 8.5, 9.2, 9.3, 9.4, 13.1**

### Property 2: Every dataset value is fully cited and Proposal-valid (P-DS-2)

For all generated `DatasetRequest`s and `DatasetHits`, every `dataset`-provenance candidate that
`resolveDatasetCandidates` produces SHALL carry a `DatasetProvenance` with a non-empty `datasetId`,
a `recordKey` built from the matched record's fields, `unique: true`, and a `source` span that lies
within the record's text and corroborates the value; and SHALL be accepted (not rejected) when
passed through `buildProposal`.

**Validates: Requirements 12.1, 12.2, 13.2**

### Property 3: Zero or several matches never produce a value (P-DS-3)

For all generated `DatasetHits` with zero distinct places (or corroborated Japan Post triples) or
two or more, `resolveDatasetCandidates` SHALL produce no candidate for the corresponding element
and SHALL add exactly one finding with code `dataset.no_match` (zero) or `dataset.ambiguous` (two
or more, message containing the count).

**Validates: Requirements 8.1, 8.2, 8.5, 9.3, 9.4, 13.3**

### Property 4: Resolution is order-independent and repeatable (P-DS-4)

For all generated `DatasetRequest`s and `DatasetHits`, and for any permutation of the arrays inside
`DatasetHits`, `resolveDatasetCandidates` SHALL return a `DatasetOutcome` that is identical (by
stable JSON) to the outcome for the original order, and SHALL return that same outcome again on a
repeated call with the same arguments.

**Validates: Requirements 13.4**

## Error Handling

- **Missing or empty table, or query timeout** (`apps/server/src/modules/structuring/datasets.ts`):
  caught inside the savepoint; the affected dataset (`geonames`, `jpPost`, or both) is reported as
  `null` in `DatasetHits` for every record in the chunk, with one `warn`-level log line per chunk
  naming the cause (`42P01`, timeout, or "no loaded version"). `resolveDatasetCandidates` treats a
  `null` dataset exactly like "country not covered by this dataset": no lookup, no finding,
  `DatasetOutcome` is empty for that element (R10.3, R10.4).
- **Structuring job with datasets entirely off** (e.g. fresh database before the first seed): every
  chunk degrades as above; the job completes and every record keeps the deterministic partial from
  M2-10 with no dataset candidates and no dataset findings (R10.5, verified by integration test).
- **Seed against a changed pin** (`data/sources.json` sha256 no longer matches the downloaded
  file, because GeoNames regenerates `allCountries.zip` daily): the seed does not fail. It logs that
  the downloaded file is not the pinned one and records the actual sha256 in `dataset_versions.id`
  and `.sha256` — that row is the reviewed record of what was actually loaded. `data/sources.json`
  itself is never rewritten by the seed.
- **Seed re-run with an unchanged file**: `(dataset, sha256)` already present in `dataset_versions`
  → no-op for that dataset (tables untouched, no transaction opened) (R4.1).
- **Seed with a changed file**: single transaction — truncate the dataset's table, batch-insert the
  new rows, delete the superseded `dataset_versions` row(s) for that dataset, insert the new
  `dataset_versions` row. A failure anywhere in that transaction leaves the previous version intact.
- **Resolver with no `PstCd` candidate or no settled country**: `resolveDatasetCandidates` returns
  an empty `DatasetOutcome` ({ candidates: [], findings: [], knownTown: [], replaces: [] }); no
  lookup is attempted by the adapter for that record (R6.5).
- **Never-invent boundary**: if a citation cannot be built for a field (no matching element, no
  corroborating span), the resolver leaves the field out of `candidates` entirely rather than
  emitting a best-effort value (R12.3).

## Testing Strategy

**Unit and integration tests** (examples, edge cases, integration points — not enumerated further
in this document; see `tasks.md`):
- `postcodeKey` examples per country prefix style, including the LU/LV/MD/AZ stripping case.
- GeoNames rule branches: existing `TwnNm` candidate at Exact vs Folded vs neither; no existing
  candidate with the place found 0/1/2+ times as a word run.
- Japan Post worked example from R9.6/R9.7 (`〒112-0001 東京都文京区白山`) and its no-match variant.
- Partial-coverage table: one example per listed country (AE/HK/TW excluded at seed; GB/NL/CA/IE/CN/BR
  partial-coverage finding on a miss).
- Migration: `make migrate` twice is a no-op; fresh database and roll-forward from M1 schema.
- Seed idempotency: running against the fixtures twice gives identical row counts; `--from-fixtures`
  makes no network call; a changed-but-unpinned sha256 still loads and is logged, not failed.
- Adapter degradation: missing table, empty table, and timeout each turn the dataset off for the
  chunk without raising; the structuring job integration test with empty tables completes and
  produces the deterministic partial (R10.5, ticket AC7).

**Property tests** (`packages/core/src/structuring/datasets.property.test.ts`, fast-check):

PBT applies here: `resolveDatasetCandidates` is a pure function with a well-defined input/output
and universal properties (uniqueness-gated value production, citation completeness, negative-path
findings, order-independence) that must hold across a large input space of records and hit sets.

- One fast-check test per property, named with its ID: `P-DS-1`, `P-DS-2`, `P-DS-3`, `P-DS-4`.
- `numRuns: 500` minimum for each.
- Tag format on each test: `Feature: dataset-lookup, Property {n}: {property text}`.
- Domain arbitraries (per specs steering), shared across the four tests:
  - Address-line text: words drawn from Latin (with diacritics), CJK, Devanagari, Arabic and
    Cyrillic scripts, joined with whitespace runs of 1, 2 and 3+ spaces, tabs and non-breaking
    spaces (U+00A0).
  - Both NFC and NFD forms of the same generated text.
  - Place/town/city name lengths chosen around the `TwnNm`/`TwnLctnNm`/`DstrctNm`/`CtrySubDvsn`
    limit of 35 (34, 35, 36) and the `PstCd` limit of 16 (15, 16, 17), and around the `AdrLine`/
    `StrtNm` limit of 70 (69, 70, 71) for the surrounding record text.
  - `GeonamesPlace` and `JpPostRecord` hit arrays of size 0 to 4, including accented/unaccented
    spelling pairs of the same place and exact-duplicate entries (to exercise the Exact-level
    grouping).
- Each property task records one deliberately wrong implementation it catches, with the
  counterexample and seed fast-check reports, before the correct implementation is restored:
  - P-DS-1: emit a value whenever the hits are non-empty, ignoring corroboration.
  - P-DS-2: omit `recordKey` or point `source` outside the record bounds.
  - P-DS-3: skip the `dataset.no_match` finding when the hit count is zero.
  - P-DS-4: pick the first-seen place instead of grouping by Exact-level form, so shuffling the
    hits array changes the ambiguous/unique decision.

## As-built notes (M2-11)

Kiro wrote this spec in spec mode from the ticket and the decisions in the prompt; Claude Code wrote the code and
tests from its tasks. Where the build differs from or adds to the text above:

- **Japan Post split rows.** KEN_ALL_ROME cuts both the kanji and the romaji town at a fixed width, so either
  field can lose its closing bracket (in the 2026-10 file: 1,514 kanji and 1,725 romaji towns open a bracket
  without closing it). A record is "open" while *either* field has an unclosed bracket, and the next row with the same
  postcode continues it; a record still open when the postcode changes is emitted as it stands. Only the town base
  before the bracket is ever used, so an over-merge can only hide a record (no value), never make one up.
  Real file: 124,840 rows → 124,519 records.
- **Japan Post selection.** GeoNames counts distinct places before corroboration (strict, AC 6); Japan Post counts
  distinct *corroborated* (prefecture, city, town base) triples, because the input's kanji town is what selects the
  record (AC 5: another kanji town under the same postcode is `dataset.no_match`, not ambiguous).
- **GeoNames for JP** is not used at all, and Latin JP input is not matched against Japan Post romaji (`BUNKYOU KU`
  vs `Bunkyo-ku` would need spelling rules): JP romanisation happens only from kanji spans.
- **Logger.** `JobContext` gained an optional `logger` (passed by the pg-boss runner) so the adapter's degradation
  warning reaches the job log; the line carries the reason and counts only.
- **One query per chunk.** The job runs the chunk's pipelines with `Promise.all`; the adapter collects every
  record's keys in the same tick (`setImmediate`) and issues one `lookupChunk` statement (versions + GeoNames rows +
  Japan Post rows as JSON aggregates). Proposals are then written in record order.
- **Seed runtime.** `packages/db/seed/` sits outside the db package's `rootDir` (moving it would change
  `packages/db/dist/*` paths that `render.yaml` and the Dockerfile use), so the seed runs with Node's type
  stripping and is type-checked by `packages/db/seed/tsconfig.json` (referenced from the root `tsconfig.json`).
  Rows are inserted 5,000 at a time through `json_to_recordset`. The seed is not in the runtime image: production
  runs `make seed-datasets` from a checkout against the production URL (`ALLOW_REMOTE_DATABASE=1`).
- **Fixtures** are real rows from the pinned files: `geonames-sample.tsv` (220 lines, verbatim) and
  `jp-post-sample.csv` (32 lines, Shift_JIS decoded to UTF-8 with the seed's own decoder). Their README lists the
  selection; NOTICE names both.
- **Tests as built.** `datasets.test.ts` (20 examples incl. AC 5 and AC 6 through `runPipeline`),
  `datasets.property.test.ts` (P-DS-1..4 at 500 runs, a 2,000-run branch-coverage check, planted bugs: P-DS-1 an
  ambiguous postcode still gets a value, seed 1101; P-DS-2 the citation loses its dataset version, 1102; P-DS-3 no
  finding on no match, 1103; P-DS-4 only the first row counts, 1104; each fails), and
  `apps/server/test/integration/datasets.test.ts` (AC 4–7, one query per chunk, missing table, timeout, app-role
  grants). The property generators use a fixed pool of accented places and Japan Post records rather than random
  scripts; the record text around them is short, so the length-boundary arbitraries listed above were not needed
  for these properties (length is the Proposal constructor's concern).
