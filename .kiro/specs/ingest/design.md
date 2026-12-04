Thin slice (M1-07). Extended by M2 (M2-01 encodings, M2-05 column mapping, M2-10 structuring pipeline).

# Design Document

## Overview

M1-07 (ADR 0003, 0006, 0008, 0013) builds the first honest path from an upload to a proposed `Ctry`: upload, parse job, country structuring job, status. The health report and the export are in their own specs. Only UTF-8 CSV is read. Nothing but `Ctry` is proposed. Decisions below are fixed and not reopened.

## Architecture

```mermaid
flowchart LR
    web["Web upload + poll"] --> upload["POST /batches"]
    upload -- "one tx: batch + BatchUploaded + enqueueInTx" --> parse["ingest.parse-csv"]
    parse -- "one tx: records, status, fanOut chunks <= 200" --> struct["structuring.country"]
    struct --> country["core/structuring/country.ts (pure)"]
    struct --> ready["batch ready_for_review"]
    web -- "every 2 s while active" --> status["GET /batches/{batchId}/status"]
    status --> progress["getBatchProgress"]
```

Batch: `uploaded → parsing → parsed → structuring → ready_for_review` (any active state → `failed(reason)`). Record: `pending → proposed → needs_review | auto_approvable`.

## Components and Interfaces

### Upload_Service (`apps/server/src/ingest/routes.ts`)
- `POST /api/v1/workspaces/{id}/batches`, role reviewer or owner, multipart field `file` (CSV, UTF-8, ≤ 10 MB) and optional `form` (`structured | hybrid`, default `hybrid`). Pack is `core-minimal@0.1.0`.
- One transaction: `INSERT` the batch (original bytes, sha256) `ON CONFLICT DO NOTHING` on `batches_dedup_key`, then `enqueueInTx(tx, "ingest.parse-csv", {batchId}, key)`. The job payload is the `BatchUploaded` event `{batchId}`. A conflict selects the existing batch and returns 200 without enqueueing; a new batch returns 201. A throw after the insert rolls back the batch and the job.
- The route goes through the workspace-scoped repository layer and the idempotency middleware from the `jobs` spec.

### Parse_Job (`apps/server/src/ingest/parse-csv.job.ts`)
- `defineJob({ kind: "ingest.parse-csv", schema: {batchId} })`. papaparse 5.7.1 with `header: true`. Header names are trimmed and lower-cased; `name`, `address1..address4` and `country` are matched. With no `addressN` column the batch becomes `failed` with a readable reason.
- Record: `location = {kind:"cell", sheet:null, row, columns}`, `originalLines` = the non-empty address cells then the country cell, `name` from the `name` column, `countryHint` = the alpha-2 code when the country cell is a known code.
- Statuses `uploaded → parsing → parsed → structuring`, then `fanOut(tx, batchId, "structuring", recordIds, {kind: "structuring.country", packRef})` in the same transaction. Records are inserted with `ON CONFLICT DO NOTHING` on (batch, row) so a replay changes nothing.

### Country_Structurer (`packages/core/src/structuring/country.ts`, pure)
```ts
function structureCountry(record: {id: string; originalLines: readonly string[]}, packRef: PackRef): Proposal;
```
- Country_List: the 30 countries of `data/chromium-i18n` (alpha-2 and English name) plus their alpha-3 codes. The source is cited in a comment.
- A Country_Span is a whole trimmed line, or the last comma- or space-separated token of a line. Codes match in that position only when upper case.
- `Ctry` has maximum length 2, so only an alpha-2 span yields `Ctry`: `span` provenance when already upper case, transform `case.upper@1` otherwise, built through `buildProposal`. Alpha-3 codes and English names are recognised only to detect a second, different country. Two different countries give no `Ctry`. Names and alpha-3 get no `Ctry` until M2-10's `country-alias` transform.
- Spans are located in `nfc(line)`. No I/O, no framework import.

### Structuring_Job (`apps/server/src/structuring/country.job.ts`)
- `defineJob({ kind: "structuring.country", schema: {recordIds} })`. Locks the batch row (`SELECT … FOR UPDATE`), loads the chunk's records still `pending`, inserts one proposal each, sets `proposed`, then `needs_review` or `auto_approvable` (`isAutoApprovable`; no `Ctry` gives `needs_review`). A replay finds no `pending` record and changes nothing. The chunk that leaves no `pending` record in the batch moves it `structuring → ready_for_review`.

### Status (`apps/server/src/batches/status.ts`)
`GET /api/v1/workspaces/{id}/batches/{batchId}/status` returns `getBatchProgress(tx, workspaceId, batchId)`; `undefined` gives 404 problem+json. The UI polls it every 2 s while the batch is `uploaded`, `parsing`, `parsed` or `structuring`.

### AuthZ
Both routes are added to `apps/server/src/authz/matrix.ts` (upload: reviewer or owner, workspace-scoped; status: session member, workspace-scoped).

## Data Models

Uses the `batches`, `records` and `proposals` tables from the `persistence` spec. No new table. `batches_dedup_key` is the unique index (workspace, sha256, pack_id, pack_version, form).

## Correctness Properties

*A property is a characteristic that holds across all valid executions. It bridges the human-readable requirements and machine-checked guarantees.*

All other criteria (statuses, routes, 404, rollback, header failure) vary little with input and are tested as examples in `apps/server/test/slice.int.test.ts` and `packages/core/test/country.test.ts`.

### Property 1: Upload is deduplicated (P-upload-dedup)

FOR ALL CSV files and forms, THE Upload_Service SHALL satisfy: uploading the same bytes twice in the same workspace for the same pack and form returns the same batch id (201 then 200) and leaves exactly one set of records and one Parse_Job.

**Validates: Requirements 1.7**

- **Test**: `apps/server/test/slice.int.test.ts`, name contains `P-upload-dedup`, real Postgres and pg-boss.
- **Library**: fast-check 4.10.2. `numRuns`: 20, since each run runs a real parse job. The ticket names none for this property (the integration test is the acceptance criterion).
- **Domain arbitrary**: `supplierCsv` builds CSV text with header names in random case and padding, rows from the shared `addressLine` arbitrary (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD, whitespace runs of 3 or more, tabs, non-breaking spaces), lines of length 15/16/17, 34/35/36 and 69/70/71, and country cells as codes, names or empty.
- **Planted bug**: a plain `INSERT` without `ON CONFLICT` that creates a second batch, or a dedup key that omits `form`. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real insert is restored.

### Property 2: Country comes only from a span (P-country-span-only), superseded by P-STR-1 (M2-10)

**Superseded (as built).** M2-10 replaced the thin-slice country structurer with the structuring pipeline and deleted `packages/core/test/country.property.test.ts`. Country values are now covered by `P-STR-1` (never invents) in `packages/core/src/structuring/pipeline.property.test.ts`. The text below is the original M1-07 design.

FOR ALL records, THE Country_Structurer SHALL satisfy: every proposed `Ctry` traces to a span of the NFC input through `span` or `case.upper`, and a record with no country span has no `Ctry` proposal.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6, 3.7**

- **Test**: `packages/core/test/country.property.test.ts`, name contains `P-country-span-only`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS` from `packages/core/test/arbitraries.ts`, which is at least 1000 (ticket: ≥ 1,000).
- **Domain arbitrary**: `recordWithCountry` composes address lines from the shared `addressLine` arbitrary with an optional country token appended after a comma or a space, drawn from the Country_List as alpha-2 (upper and mixed case), alpha-3, English names, and near-misses (`"Chinatown"`, `"IN"` mid-line, a code inside a word). Lines mix NFC and NFD, whitespace runs, tabs and no-break spaces. A second country can be added to a different line.
- **Check**: the oracle reads `provenance.start/end` from the proposal, slices `nfc(line)` and requires `span`: equal to the value; `transform`: id `case.upper` and `upper(slice) = value`. With no country-shaped span in the generated input it requires no `Ctry`.
- **Planted bug**: the structurer returns `Ctry` for an alpha-3 code or a name by looking it up in the list (an invented value, not a span). The property fails on it; the counterexample and seed are recorded in `docs/kiro-usage.md` before the real structurer is restored. Also kept as a permanent test `P-country-span-only catches planted bug: list lookup`.

## Error Handling

- Header without any `addressN` column: batch `failed` with the reason shown on the batch status screen.
- Invalid `form`, size or encoding: problem+json, no batch.
- Structuring job throw: pg-boss retries, then dead letter (`jobs` spec); a chunk replay is safe.
- Unknown batch or foreign workspace on status: 404.

## Testing Strategy

Examples cover: 201 then 200, rollback after insert (forced throw), no `addressN` column, header case and padding, record shape, chunking above 200 records, structuring replay, 404 status, and the authZ matrix test. The two properties above use fast-check. The synthetic fixture `apps/server/test/fixtures/m1-slice-50.csv` (50 fictional suppliers in 12 countries) is shared with the `health-report` and `export` specs.
