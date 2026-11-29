Thin slice (M1-07). Extended by M2: M2-22 (corrected artefacts).

# Requirements Document

## Introduction

Ticket M1-07 (ADR 0003, ADR 0006, ADR 0008, ADR 0013), thin slice only. This spec covers journey step 8 in its thinnest honest form. Nothing is approved yet because review arrives in M2, so the export holds the original file unchanged and a findings CSV. Upload, parse and structuring belong to the `ingest` spec. The report belongs to the `health-report` spec.

Extended by M2:
- M2-22 replaces the export with corrected artefacts.

Out of scope: corrected payment file and corrected list, audit report, review and approval, XLSX, pain.001 and MT101 output, rate limits and audit writes (M1-08).

## Glossary

- **Export_Service**: the code in `apps/server/src/export/{routes,build}.ts`.
- **Create_Export_Route**: `POST /api/v1/workspaces/{id}/batches/{batchId}/exports`.
- **Download_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}`.
- **Exports_Table**: the `exports` table, one row per artefact with `kind`, `bytes`, `sha256`, `actor_id` and `actor_kind`.
- **Original_Artefact**: the export row of kind `original`, holding the uploaded bytes unchanged.
- **Findings_Artefact**: the export row of kind `findings-csv`.
- **Upload_Sha256**: the sha256 stored on the batch when the file was uploaded.
- **Findings_CSV**: the CSV in the Findings_Artefact, one row per record.
- **Proposed_Column**: the Findings_CSV column headed `proposed (not approved)`, holding the proposed `Ctry`.
- **Escape_Cell**: the pure function `escapeCell` in `packages/core/src/export/escape-cell.ts`.
- **Formula_Prefix**: one of the characters `=`, `+`, `-`, `@`, tab or carriage return at the start of a cell.
- **Export_Screen**: the web route that triggers the export and offers the downloads.
- **AuthZ_Matrix**: `apps/server/src/authz/matrix.ts`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.

## Requirements

### Requirement 1: Create the export

**User Story:** As an AP clerk, I want to export a batch, so that I get my original file and a list of findings.

#### Acceptance Criteria

1. WHEN a reviewer or owner of the workspace requests the Create_Export_Route for an existing batch, THE Export_Service SHALL insert one Exports_Table row of kind `original` and one of kind `findings-csv`.
2. THE Export_Service SHALL store on every Exports_Table row the sha256 of its bytes and the actor id and actor kind of the requester.
3. THE Export_Service SHALL insert both Exports_Table rows in one transaction.
4. WHEN the export is created, THE Export_Service SHALL return the id and kind of each of the two rows.
5. IF the batch does not exist in the workspace named in the path, THEN THE Export_Service SHALL return a Problem_Response with status 404.

### Requirement 2: Original file unchanged

**User Story:** As a finance lead, I want the original file returned byte for byte, so that nothing changed without my approval.

#### Acceptance Criteria

1. THE Export_Service SHALL store in the Original_Artefact the uploaded bytes of the batch unchanged.
2. FOR ALL uploaded files, THE sha256 of the Original_Artefact SHALL equal the Upload_Sha256.

### Requirement 3: Findings CSV

**User Story:** As an AP clerk, I want a findings list per record, so that I see what to fix.

#### Acceptance Criteria

1. THE Findings_CSV SHALL contain one row per record of the batch.
2. THE Findings_CSV SHALL contain for each record its location, its findings and the proposed `Ctry` in the Proposed_Column.
3. WHEN a record has no proposed `Ctry`, THE Findings_CSV SHALL leave the Proposed_Column empty for that record.
4. THE Findings_CSV SHALL contain no proposed value in a column other than the Proposed_Column.

### Requirement 4: Formula-injection escaping

**User Story:** As a security reviewer, I want every new cell escaped, so that opening the CSV in a spreadsheet runs no formula.

#### Acceptance Criteria

1. THE Findings_CSV SHALL pass every cell through Escape_Cell.
2. WHEN a cell starts with a Formula_Prefix, THE Escape_Cell SHALL return the cell with a single quote prefixed.
3. WHEN a cell does not start with a Formula_Prefix, THE Escape_Cell SHALL return the cell unchanged.
4. FOR ALL cells, THE Escape_Cell SHALL return a cell that starts with no Formula_Prefix.

### Requirement 5: Download

**User Story:** As an AP clerk, I want to download each artefact, so that I can use it.

#### Acceptance Criteria

1. WHEN a member of the workspace requests the Download_Route for an existing export of the batch, THE Export_Service SHALL return the stored bytes of that row.
2. IF the export does not exist for the batch and workspace named in the path, THEN THE Export_Service SHALL return a Problem_Response with status 404.

### Requirement 6: Export screen

**User Story:** As an AP clerk, I want an export screen that shows its state, so that I am never left with a blank page.

#### Acceptance Criteria

1. WHEN the Export_Screen creates an export, THE Export_Screen SHALL offer a download for each of the two artefacts.
2. WHILE the export request is pending, THE Export_Screen SHALL display a loading state.
3. IF the export request fails, THEN THE Export_Screen SHALL display an error state with a readable reason.
4. IF the batch has no export yet, THEN THE Export_Screen SHALL display an empty state.
5. THE Export_Screen SHALL take every visible text from i18n keys in `en.json`.
6. THE Export_Screen SHALL be operable by keyboard alone.

### Requirement 7: Authorization

**User Story:** As a security reviewer, I want the new routes classified, so that no route is open by accident.

#### Acceptance Criteria

1. THE Create_Export_Route SHALL accept only a reviewer or owner of the workspace named in the path.
2. THE Download_Route SHALL accept only a session member of the workspace named in the path.
3. THE AuthZ_Matrix SHALL classify the Create_Export_Route and the Download_Route.
4. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for both routes.
