Thin slice (M1-07). Extended by M2 (M2-06 pack schema, M2-16 full report screen).

# Design Document

## Overview

M1-07 (ADR 0003, 0006, 0008, 0013) adds the health report: two structural checks under the pack `core-minimal@0.1.0` ("structural checks only; no bank rules"), a report endpoint and a report screen. Decisions below are fixed and not reopened.

## Architecture

```mermaid
flowchart LR
    web["Web health-report screen"] --> route["GET /batches/{batchId}/report"]
    route --> build["report/build.ts"]
    build --> repo["workspace-scoped repository: records + latest proposals"]
    build --> pack["core/rules/core-minimal.ts (pure)"]
```

The batch reaches `ready_for_review` in the `ingest` spec (Structuring_Job). The status endpoint and the UI polling belong to the `ingest` spec.

## Components and Interfaces

### Core_Minimal_Pack (`packages/core/src/rules/core-minimal.ts`, pure)
```ts
const CORE_MINIMAL: {id: "core-minimal"; version: "0.1.0"; description: "structural checks only; no bank rules"};
function checkRecord(fields: readonly {element: string}[], form: "structured" | "hybrid"): readonly CheckId[];
type CheckId = "ctry.missing" | "twnnm.missing";
```
`TwnNm` and `Ctry` are required in hybrid and in structured form. A record fails `ctry.missing` when its latest proposal has no `Ctry` field, and `twnnm.missing` when it has no `TwnNm` field. M1-07 proposes only `Ctry`, so every record fails `twnnm.missing`. That is the honest result, not a defect. M2-06 moves this pack under the schema-validated format.

### Report_Service (`apps/server/src/report/{routes,build}.ts`)
`GET /api/v1/workspaces/{id}/batches/{batchId}/report`, through the workspace-scoped repository layer. `build.ts` reads the records and latest proposals of the batch, applies `checkRecord` and returns:
```ts
{
  header: "checked against core-minimal@0.1.0",
  total: number, pass: number, fail: number,
  byCountry: {country: string /* proposed Ctry, or "none" */, pass: number, fail: number}[],
  byCheck: {check: CheckId, failed: number}[]
}
```
An unknown batch or a foreign workspace gives a 404 problem+json. The report is computed on request and stored nowhere. A record passes when `checkRecord` returns no check id.

### Report_Screen (`apps/web/src/routes/health-report.tsx`)
Built with the M1-06 components. It shows the header, totals, the by-country table and the by-check table. Empty, loading and error states, i18n keys in `en.json`, keyboard paths.

### Wording
The header is "checked against `<pack>@<version>`". No text says a bank will accept or reject a file.

### AuthZ
The Report_Route is added to `apps/server/src/authz/matrix.ts` (session member, workspace-scoped).

## Data Models

No new table. Reads `records` and `proposals` from the `persistence` spec.

## Correctness Properties

No property is assigned to this spec. Ticket M1-07 names none for `health-report`; the index lists H1 only for M2-16. The criteria are tested as examples.

## Error Handling

- Unknown batch or foreign workspace: 404 problem+json.
- Report request failure in the UI: error state with a readable reason.
- Batch with no records: empty state.

## Testing Strategy

Examples in `packages/core/test/core-minimal.test.ts`: each check fails and passes, both forms, `Ctry` present and absent. Examples in `apps/server/test/slice.int.test.ts` on the fixture `apps/server/test/fixtures/m1-slice-50.csv`: 50 records, per-country counts, header text, 404, and the authZ matrix test. Playwright `apps/web/e2e/thin-slice.spec.ts` asserts the 50 records and the header text, and axe at 375/768/1440 reports no serious or critical violation.
