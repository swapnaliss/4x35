Thin slice (M1-07). Extended by M2 (M2-22 corrected artefacts).

# Design Document

## Overview

M1-07 (ADR 0003, 0006, 0008, 0013) adds the export: the original file unchanged and a findings CSV, both stored in `exports` with sha256 and actor. No change is approved yet, so nothing is corrected. Decisions below are fixed and not reopened.

## Architecture

```mermaid
flowchart LR
    web["Web export screen"] --> create["POST /batches/{batchId}/exports"]
    create --> build["export/build.ts"]
    build --> repo["workspace-scoped repository: batch bytes, records, latest proposals"]
    build --> esc["core/export/escape-cell.ts (pure)"]
    build -- "one tx: two rows" --> exp[("exports")]
    web --> dl["GET /batches/{batchId}/exports/{exportId}"]
    dl --> exp
```

## Components and Interfaces

### Export_Service (`apps/server/src/export/{routes,build}.ts`)
- `POST /api/v1/workspaces/{id}/batches/{batchId}/exports`, role reviewer or owner, through the workspace-scoped repository layer. In one transaction it inserts two `exports` rows with `sha256` (hex of the row's bytes), `actorId` and `actorKind` of the requester:
  - kind `original`: the uploaded bytes of the batch, copied unchanged.
  - kind `findings-csv`: the Findings_CSV.
- Response: `{ exports: { id, kind }[] }`. An unknown batch or foreign workspace gives a 404 problem+json.
- `GET .../exports/{exportId}` returns the row's `bytes` with `Content-Type` `text/csv; charset=utf-8` for `findings-csv` and `text/csv` for `original`, and `Content-Disposition: attachment`. An export that is not of that batch and workspace gives 404.
- The export is built on request from stored bytes and records. No slow background work is needed for the thin slice (50 records, ≤ 10 MB file).

### Findings_CSV
Header: `location`, `findings`, `proposed (not approved)`. One row per record, in record order. `location` is the record's cell location (row, columns) from the original file. `findings` lists the ids of the `core-minimal@0.1.0` checks that fail for the record (health-report spec), joined by a space. The Proposed_Column holds the latest proposed `Ctry` value, or an empty cell. Each cell goes through `escapeCell`, then CSV quoting, through the core `csvLine` helper. Rows end with CRLF.

### Escape_Cell (`packages/core/src/export/escape-cell.ts`, pure)
Already exists in `packages/core` (added during M1-07 work, exported from `packages/core/src/index.ts` with `FORMULA_PREFIXES`, `quoteCsv` and `csvLine`, tested in `packages/core/test/escape-cell.property.test.ts`). This spec reuses it and adds no second copy.
```ts
function escapeCell(value: string): string; // prefixes "'" when value starts with = + - @ tab CR
```
M1-08 makes it the single function every CSV or XLSX writer uses.

### Export_Screen (`apps/web/src/routes/`)
Built with the M1-06 components. A button creates the export; two download links appear. Empty, loading and error states, i18n keys in `en.json`, keyboard paths.

### AuthZ
Both routes are added to `apps/server/src/authz/matrix.ts`: `POST /api/v1/workspaces/{id}/batches/{batchId}/exports` as `{access: "reviewer", workspace: true}` and `GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}` as `{access: "session", workspace: true}`.

## Data Models

Uses the existing `exports` table (`packages/db/src/schema/export.ts`): `id`, `batch_id`, `kind`, `bytes`, `sha256` (CHECK 64 lower-case hex), `actor_id`, `actor_kind`, `at`. No schema change: `kind` is free text until M2-22 defines the set and its CHECK. M1-07 writes `original` and `findings-csv`. Exports are new rows, never updated.

## Correctness Properties

*A property is a characteristic that holds across all valid executions. It bridges the human-readable requirements and machine-checked guarantees.*

The remaining criteria (row counts, 404, authZ, CSV shape) vary little with input and are tested as examples.

### Property 1: Original bytes unchanged (P-original-bytes-unchanged)

FOR ALL uploaded files, THE Export_Service SHALL satisfy: the sha256 of the Original_Artefact equals the Upload_Sha256, and the downloaded bytes equal the uploaded bytes.

**Validates: Requirements 2.1, 2.2**

- **Test**: `apps/server/test/slice.int.test.ts`, name contains `P-original-bytes-unchanged`, real Postgres. The e2e `apps/web/e2e/thin-slice.spec.ts` asserts the same on the fixture.
- **Library**: fast-check 4.10.2. `numRuns`: 20, since each run uploads and exports through real Postgres. The ticket names none.
- **Domain arbitrary**: `uploadedCsvBytes` builds UTF-8 CSV with a header and rows from the shared `addressLine` arbitrary (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD, whitespace runs of 3 or more, tabs, non-breaking spaces), lengths 15/16/17, 34/35/36 and 69/70/71, with and without a BOM, LF, CRLF and CR line ends, with and without a final newline, and cells that start with `=`, `+`, `-`, `@`, tab or CR.
- **Planted bug**: the build step decodes the bytes to text and re-encodes them (normalising to NFC or line ends, or dropping the BOM), or passes the original through `escapeCell`. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real byte copy is restored.

### Property 2: Escaped cells are formula-safe (P-escape-cell-safe)

FOR ALL cells, THE Escape_Cell SHALL satisfy: the result starts with none of `=`, `+`, `-`, `@`, tab or carriage return; a cell that starts with one of them becomes `'` plus the cell; every other cell is returned unchanged.

**Validates: Requirements 4.2, 4.3, 4.4**

- **Test**: `packages/core/test/escape-cell.property.test.ts`, name contains `P-escape-cell-safe`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS` from `packages/core/test/arbitraries.ts`, at least 1000. The ticket gives no number for this property; the 1,000 minimum of the other M1-07 property is used.
- **Domain arbitrary**: `cell` mixes the shared `addressLine` arbitrary with the same line prefixed by each of `FORMULA_PREFIXES`, and fixed cases (`=SUM(A1:A2)`, `+1`, `-1`, `@cmd`, `\t=1`, `\r=1`, empty).
- **Planted bug**: an escaper that handles `=`, `+`, `-`, `@` and forgets tab and carriage return. The test `P-escape-cell-safe: the planted bug (tab and CR forgotten) is caught` keeps it permanently and prints the seed (7072) and the counterexample. Both are recorded in `docs/kiro-usage.md`.

## Error Handling

- Unknown batch, foreign workspace or an export of another batch: 404 problem+json.
- A failure while inserting either row rolls back both rows.
- Export request failure in the UI: error state with a readable reason.

## Testing Strategy

Examples in `apps/server/test/slice.int.test.ts` on `apps/server/test/fixtures/m1-slice-50.csv`: two rows with sha256 and actor, rollback leaves no row, findings CSV has 50 rows and the three headed columns, no proposed value outside the Proposed_Column, a record without a country span has an empty Proposed_Column, download returns the stored bytes, 404 cases, and the authZ matrix test. `csvLine` is covered in the core escape test. Playwright `thin-slice.spec.ts` downloads both artefacts and checks the original's sha256 against the upload's.

Note: ticket criterion 5 says the findings CSV contains no value outside the Proposed_Column that is not from the original row. The `findings` column holds check ids, which are not original values, so R3.4 is stated as "no proposed value outside the Proposed_Column". Confirm this reading at review.
