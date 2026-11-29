Thin slice (M1-07). Extended by M2: M2-05 (column mapping), M2-10 (structuring pipeline). **Parent spec** (decided in M2-01, BL-01 7139130264): `ingest` owns upload, dedup, the `BatchUploaded` event and the parse job; each format's codec has its own child spec: [`ingest-csv`](../ingest-csv/requirements.md) (M2-01), `ingest-xlsx` (M2-02), `ingest-pain001` (M2-03), `ingest-mt101` (M2-04).

# Requirements Document

## Introduction

Ticket M1-07 (ADR 0003, ADR 0006, ADR 0008, ADR 0013), thin slice only. This spec covers journey steps 1 and 2 in their thinnest honest form: an authenticated upload of a UTF-8 CSV, a parse job, country-only structuring and a status endpoint. The health report and the export belong to the `health-report` and `export` specs.

Extended by M2:
- M2-01 replaces the UTF-8-only parse with the encoding round-trip and decides whether `ingest` becomes the parent of `ingest-csv`, `ingest-xlsx`, `ingest-pain001` and `ingest-mt101`.
- M2-05 replaces header-name detection with column mapping.
- M2-10 replaces country-only structuring with the structuring pipeline and adds the `country-alias` transform.

Out of scope: XLSX, pain.001, MT101, encodings other than UTF-8, the column-mapping UI, rule packs and their schema, town, street and postcode structuring, review and approval, rate limits, upload hardening and audit writes (M1-08).

## Glossary

- **Upload_Route**: `POST /api/v1/workspaces/{id}/batches`.
- **Upload_Service**: the code in `apps/server/src/ingest/` behind the Upload_Route.
- **Batch_Uploaded_Event**: the event `BatchUploaded` with payload `{batchId}`, written in the upload transaction.
- **Dedup_Key**: the unique index `batches_dedup_key` over (workspace, sha256, pack, form).
- **Parse_Job**: the pg-boss job `ingest.parse-csv`.
- **Address_Columns**: the CSV header names `name`, `address1`, `address2`, `address3`, `address4` and `country`, matched case-insensitively after trimming.
- **Country_Structurer**: the pure function in `packages/core/src/structuring/country.ts`.
- **Country_List**: the 30 countries of `data/chromium-i18n`, each with its ISO alpha-2 code, ISO alpha-3 code and English name.
- **Country_Span**: a whole trimmed address line, or the last comma-separated or space-separated token of an address line, that matches the Country_List. An alpha-2 or alpha-3 code matches in that position only when written in upper case.
- **Structuring_Job**: the pg-boss job `structuring.country`.
- **Status_Route**: `GET /api/v1/workspaces/{id}/batches/{batchId}/status`.
- **Progress_Query**: `getBatchProgress(tx, workspaceId, batchId)`.
- **Status_Poller**: the web code that polls the Status_Route.
- **AuthZ_Matrix**: `apps/server/src/authz/matrix.ts`.
- **Pack_Ref**: `core-minimal@0.1.0`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.

## Requirements

### Requirement 1: Upload a CSV

**User Story:** As an AP clerk, I want to upload a supplier list, so that 4x35 stores it unchanged and starts to process it.

#### Acceptance Criteria

1. WHEN a reviewer or owner of the workspace sends a multipart request with the field `file` to the Upload_Route, THE Upload_Service SHALL store the original bytes and their sha256 in a new batch for Pack_Ref and the requested form.
2. WHERE the multipart field `form` is absent, THE Upload_Service SHALL use the form `hybrid`.
3. IF the field `form` is neither `structured` nor `hybrid`, THEN THE Upload_Service SHALL return a Problem_Response with status 400 and create no batch.
4. IF the file is larger than 10 MB or is not valid UTF-8, THEN THE Upload_Service SHALL return a Problem_Response and create no batch.
5. WHEN a batch is created, THE Upload_Service SHALL insert the batch, write the Batch_Uploaded_Event and enqueue the Parse_Job in one transaction with `enqueueInTx`.
6. WHEN an upload creates a new batch, THE Upload_Service SHALL return status 201 with the batch id.
7. WHEN an upload repeats the workspace, sha256, Pack_Ref and form of an existing batch, THE Upload_Service SHALL return status 200 with the existing batch id and create no second batch, no second set of records and no second Parse_Job (`P-upload-dedup`).
8. IF the upload transaction rolls back after the batch insert, THEN THE Upload_Service SHALL leave no batch and no job.

### Requirement 2: Parse the CSV into records

**User Story:** As an AP clerk, I want each CSV row turned into a record with its original lines kept, so that nothing I uploaded is altered.

#### Acceptance Criteria

1. WHEN the Parse_Job runs, THE Parse_Job SHALL move the batch from `uploaded` to `parsing`, parse the stored bytes with papaparse 5.7.1 and detect the Address_Columns by header name.
2. IF the header has no `address1`, `address2`, `address3` or `address4` column, THEN THE Parse_Job SHALL move the batch to `failed` with a readable reason.
3. WHEN a row is parsed, THE Parse_Job SHALL create a record whose location is `{kind: "cell", sheet: null, row, columns}`, whose original lines are the non-empty address cells followed by the country cell, and whose name is the `name` cell.
4. WHERE the country cell of a row is an ISO alpha-2 code of the Country_List, THE Parse_Job SHALL set the country hint of the record to that code.
5. WHEN all rows are stored, THE Parse_Job SHALL move the batch through `parsed` to `structuring` and fan out the Structuring_Job in chunks of at most 200 record ids, in one transaction.
6. WHEN the Parse_Job runs again for the same batch, THE Parse_Job SHALL leave the stored records unchanged.

### Requirement 3: Propose a country only from a span

**User Story:** As an AP clerk, I want a country proposed only when the input names one, so that nothing is invented.

#### Acceptance Criteria

1. WHEN the Country_Structurer receives the original lines of a record, THE Country_Structurer SHALL find the Country_Spans in the NFC-normalised lines.
2. WHEN exactly one country is found and the span is an alpha-2 code already in upper case, THE Country_Structurer SHALL propose `Ctry` with `span` provenance through `buildProposal`.
3. WHEN exactly one country is found and the span is an alpha-2 code not in upper case, THE Country_Structurer SHALL propose `Ctry` with the transform `case.upper@1` through `buildProposal`.
4. WHEN the only Country_Span is an alpha-3 code or an English name, THE Country_Structurer SHALL propose no `Ctry`.
5. IF the Country_Spans name two different countries, THEN THE Country_Structurer SHALL propose no `Ctry`.
6. IF a record has no Country_Span, THEN THE Country_Structurer SHALL propose no `Ctry`.
7. FOR ALL records, every proposed `Ctry` SHALL trace to a span of the NFC input through `span` or `case.upper`, and a record with no country span SHALL have no `Ctry` proposal (`P-country-span-only`, at least 1,000 runs).
8. THE Country_Structurer SHALL perform no I/O.

### Requirement 4: Run the structuring job

**User Story:** As an AP clerk, I want every record to reach review with its proposal, so that I can decide on each one.

#### Acceptance Criteria

1. WHEN the Structuring_Job runs for a chunk, THE Structuring_Job SHALL lock the batch row and, for each record still `pending`, insert its proposal and move the record to `proposed` and then to `needs_review` or `auto_approvable`.
2. IF a record has no `Ctry` proposal, THEN THE Structuring_Job SHALL move the record to `needs_review`.
3. WHEN the Structuring_Job runs again for a chunk whose records are no longer `pending`, THE Structuring_Job SHALL change no proposal and no record.
4. WHEN a chunk leaves no record of the batch `pending`, THE Structuring_Job SHALL move the batch from `structuring` to `ready_for_review`.

### Requirement 5: Report batch status

**User Story:** As an AP clerk, I want to see the progress of my upload, so that I know when I can review.

#### Acceptance Criteria

1. WHEN a member of the workspace requests the Status_Route, THE Status_Route SHALL return the result of the Progress_Query for that workspace and batch.
2. IF the Progress_Query returns `undefined`, THEN THE Status_Route SHALL return status 404.
3. WHILE the batch is in `uploaded`, `parsing`, `parsed` or `structuring`, THE Status_Poller SHALL request the Status_Route every 2 seconds.

### Requirement 6: Authorization

**User Story:** As a security reviewer, I want every new route classified, so that no route is open by accident.

#### Acceptance Criteria

1. THE Upload_Route SHALL accept only a session role of reviewer or owner in the workspace named in the path.
2. THE AuthZ_Matrix SHALL classify the Upload_Route and the Status_Route.
3. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for every new route.
