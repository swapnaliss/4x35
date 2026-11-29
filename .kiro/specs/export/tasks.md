# Implementation Plan: export (M1-07 thin slice)

## Overview

Thin slice (M1-07). Extended by M2 (M2-22). Tasks follow the data flow: `escapeCell` (reused), export build, routes, authZ matrix, screen, then the two property tasks and the usage log.

Every property task states these shared rules:
- The test uses fast-check with domain arbitraries, never a bare `fc.string()`, and its name contains the property ID.
- `numRuns` is at least the ticket's number; the ticket gives none here, so `P-escape-cell-safe` uses `NUM_RUNS` (at least 1000) and `P-original-bytes-unchanged` uses 20.
- The task records one planted bug (failing seed and counterexample) in `docs/kiro-usage.md`, then restores the real code.

## Tasks

- [ ] 1. Confirm the reused Escape_Cell in `packages/core/src/export/escape-cell.ts` (M1-07)
  - The function exists and is exported from `packages/core/src/index.ts`; add no second copy
  - Example test for `csvLine` in `packages/core/test/escape-cell.property.test.ts`
  - _Requirements: R4.1, R4.2, R4.3_

- [ ] 2. Write property test P-escape-cell-safe in `packages/core/test/escape-cell.property.test.ts` (M1-07)
  - `numRuns` at least 1000 (`NUM_RUNS`); `cell` arbitrary with address lines, each Formula_Prefix and fixed cases
  - Keep the planted bug that forgets tab and CR, record seed 7072 and the counterexample, then restore the real code
  - **Validates: P-escape-cell-safe**
  - _Requirements: R4.2, R4.3, R4.4_

- [ ] 3. Implement the export build in `apps/server/src/export/build.ts` (M1-07)
  - Copy the uploaded bytes unchanged; build the Findings_CSV (header `location`, `findings`, `proposed (not approved)`, one row per record, every cell through `csvLine`); compute sha256
  - Examples on `m1-slice-50.csv`: 50 rows, empty Proposed_Column without a country span, no proposed value in another column
  - _Requirements: R2.1, R3.1, R3.2, R3.3, R3.4, R4.1_

- [ ] 4. Implement the Export_Service routes in `apps/server/src/export/routes.ts` (M1-07)
  - `POST .../exports` inserts both rows with sha256 and actor in one transaction; `GET .../exports/{exportId}` returns the bytes; 404 cases
  - Examples: rollback leaves no row, download equals stored bytes
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R5.1, R5.2_

- [ ] 5. Write property test P-original-bytes-unchanged in `apps/server/test/slice.int.test.ts` (M1-07)
  - Real Postgres; `uploadedCsvBytes` arbitrary; sha256 of the Original_Artefact equals the Upload_Sha256; `numRuns` 20
  - Plant the decode and re-encode build, record the counterexample and seed, then restore the byte copy
  - **Validates: P-original-bytes-unchanged**
  - _Requirements: R2.1, R2.2_

- [ ] 6. Classify the new routes in `apps/server/src/authz/matrix.ts` (M1-07)
  - Add the Create_Export_Route (reviewer, workspace) and the Download_Route (session, workspace); the matrix test passes
  - _Requirements: R7.1, R7.2, R7.3, R7.4_

- [ ] 7. Build the Export_Screen in `apps/web/src/routes/` (M1-07)
  - Create button, two downloads, empty, loading and error states, `en.json` keys, keyboard paths
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6_

- [ ] 8. Record the spec and Kiro usage for M1-07 export (M1-07)
  - Add the row to `docs/kiro-usage.md` with the two planted-bug counterexamples and seeds
  - _Requirements: R2.2, R4.4_

- [ ] 9. Final checkpoint (M1-07)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R2.2, R4.4_

## Notes

- A task is marked `[x]` only after its tests pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5", "6", "7"] },
    { "id": 4, "tasks": ["8"] },
    { "id": 5, "tasks": ["9"] }
  ]
}
```
