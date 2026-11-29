# Implementation Plan: ingest (M1-07 thin slice)

## Overview

Thin slice (M1-07). Extended by M2 (M2-01, M2-05, M2-10). Tasks follow the data flow: pure country structurer, parse job, structuring job, upload route, status route, authZ matrix, then the two property tasks and the usage log.

Every property task states these shared rules:
- The test uses fast-check with domain arbitraries, never a bare `fc.string()`, and its name contains the property ID.
- `numRuns` is at least the ticket's number (`NUM_RUNS`, at least 1000, for `P-country-span-only`).
- The task records one planted bug (failing seed and counterexample) in `docs/kiro-usage.md`, then restores the real code.

## Tasks

- [ ] 1. Implement the Country_Structurer in `packages/core/src/structuring/country.ts` (M1-07)
  - Pure `structureCountry`: Country_List of the 30 `data/chromium-i18n` countries (alpha-2, alpha-3, English name) with the source cited in a comment; spans as whole trimmed lines or last comma- or space-separated tokens; `Ctry` only from an alpha-2 span through `buildProposal` (`span`, or `case.upper@1`); two different countries or no span give no `Ctry`
  - Example tests in `packages/core/test/country.test.ts`
  - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.8_

- [ ] 2. Write property test P-country-span-only in `packages/core/test/country.property.test.ts` (M1-07)
  - `numRuns` at least 1000; `recordWithCountry` arbitrary with codes, names, near-misses, NFC and NFD, whitespace runs
  - Plant the list-lookup structurer that returns `Ctry` for names and alpha-3 codes, record the counterexample and seed, then restore the real code
  - **Validates: P2 (P-country-span-only)**
  - _Requirements: R3.7_

- [ ] 3. Implement the Parse_Job in `apps/server/src/ingest/parse-csv.job.ts` (M1-07)
  - papaparse 5.7.1, header detection by name, records with cell location, status moves, `fanOut` of `structuring.country` in chunks of at most 200 in one transaction
  - Examples in `apps/server/test/slice.int.test.ts`: no `addressN` column fails the batch with a reason, record shape, country hint, replay changes nothing
  - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6_

- [ ] 4. Implement the Structuring_Job in `apps/server/src/structuring/country.job.ts` (M1-07)
  - Lock the batch row, propose only for `pending` records, move records to `needs_review` or `auto_approvable`, move the batch to `ready_for_review` when no record is `pending`
  - Examples: replay changes nothing, batch moves only on the last chunk
  - _Requirements: R4.1, R4.2, R4.3, R4.4_

- [ ] 5. Implement the Upload_Route in `apps/server/src/ingest/routes.ts` (M1-07)
  - Multipart `file` and `form`, size and UTF-8 checks, one transaction with insert `ON CONFLICT DO NOTHING`, `BatchUploaded` and `enqueueInTx`; 201 or 200
  - Examples: invalid form 422, oversize, invalid UTF-8, rollback after insert leaves no batch and no job
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.8, R6.1_

- [ ] 6. Write property test P-upload-dedup in `apps/server/test/slice.int.test.ts` (M1-07)
  - Real Postgres and pg-boss; same bytes twice return the same batch id and one set of records; `numRuns` 20
  - Plant the insert without `ON CONFLICT`, record the counterexample and seed, then restore the real insert
  - **Validates: P1 (P-upload-dedup)**
  - _Requirements: R1.7_

- [ ] 7. Implement the Status_Route in `apps/server/src/batches/status.ts` and the poller (M1-07)
  - Serve `getBatchProgress(tx, workspaceId, batchId)`, `undefined` gives 404; the web polls every 2 s while the batch is active
  - _Requirements: R5.1, R5.2, R5.3_

- [ ] 8. Classify the new routes in `apps/server/src/authz/matrix.ts` (M1-07)
  - Add the Upload_Route and the Status_Route; the matrix test passes
  - _Requirements: R6.2, R6.3_

- [ ] 9. Record the spec and Kiro usage for M1-07 ingest (M1-07)
  - Add the row to `docs/kiro-usage.md` with the two planted-bug counterexamples and seeds
  - _Requirements: R3.7, R1.7_

- [ ] 10. Final checkpoint (M1-07)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R1.7, R3.7_

## Notes

- A task is marked `[x]` only after its tests pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "5"] },
    { "id": 2, "tasks": ["4", "6", "7"] },
    { "id": 3, "tasks": ["8"] },
    { "id": 4, "tasks": ["9"] },
    { "id": 5, "tasks": ["10"] }
  ]
}
```
