Thin slice (M1-07). Extended by M2: M2-06 (pack schema) and M2-16 (full report screen).

# Requirements Document

## Introduction

Ticket M1-07 (ADR 0003, ADR 0006, ADR 0008, ADR 0013), thin slice only. This spec covers journey step 4 in its thinnest honest form: two structural checks published as `core-minimal@0.1.0`, a report endpoint and a report screen. Upload, parse, structuring and the status endpoint belong to the `ingest` spec. The export belongs to the `export` spec.

Extended by M2:
- M2-06 moves `core-minimal` under the schema-validated pack format.
- M2-16 extends the report screen.

Out of scope: bank rules, rule packs and their schema, town, street or postcode checks, review and approval, rate limits, upload hardening and audit writes (M1-08).

## Glossary

- **Core_Minimal_Pack**: the rule set `core-minimal@0.1.0` in `packages/core/src/rules/core-minimal.ts`, described as "structural checks only; no bank rules".
- **Pack_Ref**: `core-minimal@0.1.0`.
- **Ctry_Check**: the check `ctry.missing`, which fails a record that has no proposed `Ctry`.
- **TwnNm_Check**: the check `twnnm.missing`, which fails a record that has no proposed `TwnNm`.
- **Record_Result**: the outcome of the Core_Minimal_Pack for one record, `pass` when no check fails and `fail` otherwise.
- **Report_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/report`.
- **Report_Service**: the code in `apps/server/src/report/` behind the Report_Route.
- **Report_Header**: the text "checked against core-minimal@0.1.0".
- **Country_Group**: the proposed `Ctry` of a record, or `none` when the record has no proposed `Ctry`.
- **Report_Screen**: the web route `apps/web/src/routes/health-report.tsx`.
- **AuthZ_Matrix**: `apps/server/src/authz/matrix.ts`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.

## Requirements

### Requirement 1: Structural checks

**User Story:** As an AP clerk, I want each record checked for the elements every ISO 20022 address needs, so that I see which records are incomplete.

#### Acceptance Criteria

1. THE Core_Minimal_Pack SHALL contain exactly two checks, the Ctry_Check and the TwnNm_Check.
2. WHEN the form of the batch is `hybrid` or `structured`, THE Core_Minimal_Pack SHALL require `TwnNm` and `Ctry`.
3. WHEN a record has no proposed `Ctry`, THE Ctry_Check SHALL fail the record.
4. WHEN a record has no proposed `TwnNm`, THE TwnNm_Check SHALL fail the record.
5. THE Core_Minimal_Pack SHALL perform no I/O and import no framework.

### Requirement 2: Health report endpoint

**User Story:** As an AP clerk, I want a report of what passes and what fails, so that I know where to look first.

#### Acceptance Criteria

1. WHEN a member of the workspace requests the Report_Route for an existing batch, THE Report_Service SHALL return the total number of records, the number of records with Record_Result `pass` and the number with Record_Result `fail`.
2. WHEN a member of the workspace requests the Report_Route, THE Report_Service SHALL return the pass and fail counts for each Country_Group.
3. WHEN a member of the workspace requests the Report_Route, THE Report_Service SHALL return the number of failing records for each check.
4. WHEN a member of the workspace requests the Report_Route, THE Report_Service SHALL return the Report_Header.
5. IF the batch does not exist in the workspace named in the path, THEN THE Report_Service SHALL return a Problem_Response with status 404.

### Requirement 3: Report wording

**User Story:** As a finance lead, I want the report to claim only what it checked, so that no one reads it as a bank decision.

#### Acceptance Criteria

1. THE Report_Screen SHALL display the Report_Header.
2. THE Report_Screen SHALL contain no statement that a bank will accept or reject a file.

### Requirement 4: Report screen

**User Story:** As an AP clerk, I want a report screen that shows its state, so that I am never left with a blank page.

#### Acceptance Criteria

1. WHEN the Report_Screen loads a report, THE Report_Screen SHALL display the totals, the counts by Country_Group and the counts by check.
2. WHILE the report request is pending, THE Report_Screen SHALL display a loading state.
3. IF the report request fails, THEN THE Report_Screen SHALL display an error state with a readable reason.
4. IF the batch has no records, THEN THE Report_Screen SHALL display an empty state.
5. THE Report_Screen SHALL take every visible text from i18n keys in `en.json`.
6. THE Report_Screen SHALL be operable by keyboard alone.

### Requirement 5: Authorization

**User Story:** As a security reviewer, I want the new route classified, so that no route is open by accident.

#### Acceptance Criteria

1. THE Report_Route SHALL accept only a session member of the workspace named in the path.
2. THE AuthZ_Matrix SHALL classify the Report_Route.
3. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for the Report_Route.
