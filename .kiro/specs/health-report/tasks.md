# Implementation Plan: health-report (M1-07 thin slice)

## Overview

Thin slice (M1-07). Extended by M2 (M2-06, M2-16). No property is assigned to this spec, so every task is an example-test task. Tasks follow the data flow: pure checks, report service, authZ matrix, report screen, usage log.

## Tasks

- [ ] 1. Implement the Core_Minimal_Pack in `packages/core/src/rules/core-minimal.ts` (M1-07)
  - Pure `checkRecord` with `ctry.missing` and `twnnm.missing`, pack `core-minimal@0.1.0`, description "structural checks only; no bank rules"
  - Example tests in `packages/core/test/core-minimal.test.ts`
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5_

- [ ] 2. Implement the Report_Service in `apps/server/src/report/{routes,build}.ts` (M1-07)
  - Totals, pass and fail by Country_Group, failed count by check, header "checked against core-minimal@0.1.0"; 404 for an unknown batch
  - Examples in `apps/server/test/slice.int.test.ts` on `m1-slice-50.csv`
  - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5_

- [ ] 3. Classify the Report_Route in `apps/server/src/authz/matrix.ts` (M1-07)
  - Add the route; the matrix test passes
  - _Requirements: R5.1, R5.2, R5.3_

- [ ] 4. Build the Report_Screen in `apps/web/src/routes/health-report.tsx` (M1-07)
  - Header, totals, by-country and by-check tables; empty, loading and error states; `en.json` keys; keyboard paths; no bank accept or reject wording
  - _Requirements: R3.1, R3.2, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6_

- [ ] 5. Record the spec and Kiro usage for M1-07 health-report (M1-07)
  - Add the row to `docs/kiro-usage.md`
  - _Requirements: R2.4_

- [ ] 6. Final checkpoint (M1-07)
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R2.1_

## Notes

- A task is marked `[x]` only after its tests pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3", "4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6"] }
  ]
}
```
