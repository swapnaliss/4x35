Security baseline (M1-08). Extended by M2-01..M2-04 (formats call the guard and the parse worker) and M3-01 (per-token limits).

# Requirements Document

## Introduction

Ticket M1-08 (architecture §8, STRIDE) closes the first public attack surface that the M1-07 thin slice opened, before M2 adds more formats. It covers four threat groups from §8: denial of service (size and row limits, ZIP checks, worker-thread parsing with `resourceLimits` and a timeout, rate limits, per-workspace quotas), file attacks (`<!DOCTYPE` rejection, XLSX book type only, formula escaping of new values), repudiation (append-only audit events with actor and actor kind) and the information-disclosure and operability controls the ticket lists (security headers, the owner-only dead-letter route).

Extended by later tickets:
- M2-01 to M2-04 call the Upload_Guard first and parse inside the Parse_Worker. They add format parsing, not new limits.
- M3-01 adds per-token limits on the same Rate_Limit_Table.
- Every later mutating action calls Record_Audit in its transaction, and every writer of new cells uses Escape_Cell.

Out of scope: XLSX, pain.001 and MT101 parsing themselves (M2-02, M2-03, M2-04); XSD validation (M2-03); API token rate limits and scopes (M3-01); the privacy notice (M3-12); the retention purge (M2-23).

## Glossary

- **Security_Baseline**: the M1-08 deliverables as a whole: Upload_Guard, Body_Limit, Row_Limit, Parse_Worker, Rate_Limiter, Quota_Service, Record_Audit, Dead_Letter_Route, Escape_Cell and Security_Headers.
- **Upload_Guard**: `guardUpload(bytes, declaredKind)` in `packages/core/src/ingest/guard.ts`. Pure, on bytes. It returns `{ok: true, kind}` or `{ok: false, code}`.
- **Upload_Kind**: one of `csv`, `xlsx`, `pain001`, `mt101`.
- **Declared_Kind**: the Upload_Kind the client names: the multipart field `kind`, else the file name extension, else `csv`.
- **Sniffed_Kind**: the Upload_Kind the Upload_Guard derives from the content.
- **Upload_Routes**: every route that accepts a file upload, starting with `POST /api/v1/workspaces/{id}/batches`.
- **Body_Limit**: the streaming body limit on the Upload_Routes (Hono `bodyLimit`, 10 MiB plus 64 KiB multipart overhead).
- **Row_Limit**: 20,000 data rows per batch.
- **Parse_Worker**: `apps/server/src/ingest/parse-worker.ts`, which parses uploads in a `worker_threads` worker.
- **Rate_Limit_Table**: the table `rate_limit_buckets (key text, window_start timestamptz, count int, PK (key, window_start))`.
- **Rate_Limiter**: the code in `apps/server/src/security/rate-limit.ts` that admits or refuses a request against the Rate_Limit_Table.
- **Client_IP**: the client address taken from `X-Forwarded-For` after skipping `TRUSTED_PROXY_HOPS` trusted proxy hops (default 1).
- **Quota_Service**: the code in `apps/server/src/security/quota.ts`.
- **Rows_Per_Day_Quota**: `workspaces.settings.quotas.rowsPerDay`, default 100,000, counted per UTC day.
- **Record_Audit**: `recordAudit(tx, {workspaceId|null, actor|null, actorKind, action, subject, data})` in `apps/server/src/audit/record.ts`.
- **Audit_Table**: the table `audit_events`, append-only.
- **Canonical_JSON**: JSON with object keys sorted recursively and arrays kept in order.
- **Data_Hash**: the SHA-256, in lower-case hex, of the Canonical_JSON of an audit event's `data`.
- **Audited_Action**: one of `auth.login.succeeded`, `auth.login.failed`, `auth.logout`, `invite.created`, `invite.accepted`, `reset_link.issued`, `reset_link.used`, `member.role_changed`, `batch.uploaded`, `export.created`, `export.downloaded`.
- **Dead_Letter_Route**: `GET /api/v1/workspaces/{id}/admin/dead-letters` in `apps/server/src/admin/dead-letters.routes.ts`.
- **Escape_Cell**: `escapeCell` in `packages/core/src/export/escape-cell.ts`, with its inverse `unescapeCell`.
- **Formula_Prefix**: one of the characters `=`, `+`, `-`, `@`, tab or carriage return at the start of a cell.
- **Cell_Writer**: any source file under `packages/` or `apps/` that writes a CSV or XLSX cell.
- **Security_Headers**: the middleware in `apps/server/src/security/headers.ts`.
- **AuthZ_Matrix**: `apps/server/src/authz/matrix.ts`.
- **Problem_Response**: an RFC 9457 `application/problem+json` response.

## Requirements

### Requirement 1: Upload size and format

**User Story:** As a security reviewer, I want every upload checked on its bytes, so that a file cannot pass as something it is not.

#### Acceptance Criteria

1. IF an upload is larger than 10 MiB, THEN THE Upload_Guard SHALL return `{ok: false, code: "upload.too_large"}`.
2. THE Upload_Guard SHALL derive the Sniffed_Kind from the content and never from the file name: ZIP magic `PK\x03\x04` gives `xlsx`; after an optional byte-order mark and whitespace, `<?xml` or `<Document` gives `pain001`; `{1:` gives `mt101`; any other text gives `csv`.
3. IF the content has NUL bytes and is not a UTF-16 file with a byte-order mark, THEN THE Upload_Guard SHALL return `{ok: false, code: "upload.unknown_format"}`.
4. IF the Sniffed_Kind differs from the Declared_Kind, THEN THE Upload_Guard SHALL return `{ok: false, code: "upload.kind_mismatch"}`.
5. WHEN an upload passes every check, THE Upload_Guard SHALL return `{ok: true, kind}` with the Sniffed_Kind.
6. THE Upload_Guard SHALL perform no I/O and import no framework.
7. WHEN a client sends no `kind` field, THE Upload_Routes SHALL take the Declared_Kind from the file name extension, and `csv` when the extension names no Upload_Kind.

### Requirement 2: XML upload checks

**User Story:** As a security reviewer, I want XML uploads rejected when they declare entities, so that an XML external entity attack cannot start.

#### Acceptance Criteria

1. IF an XML upload contains `<!DOCTYPE` in any letter case, THEN THE Upload_Guard SHALL return `{ok: false, code: "xml.doctype"}`.
2. IF an XML upload contains `<!ENTITY` in any letter case, THEN THE Upload_Guard SHALL return `{ok: false, code: "xml.entity"}`.

### Requirement 3: ZIP upload checks

**User Story:** As a security reviewer, I want the ZIP directory checked before anything is unpacked, so that a ZIP bomb or a path-traversal entry never reaches the parser.

#### Acceptance Criteria

1. WHEN an upload has the ZIP magic, THE Upload_Guard SHALL read the End of Central Directory record and every central directory entry before any entry is decompressed.
2. IF the central directory has more than 1,000 entries, THEN THE Upload_Guard SHALL return `{ok: false, code: "zip.too_many_entries"}`.
3. IF the total uncompressed size of the entries exceeds 100 MiB, THEN THE Upload_Guard SHALL return `{ok: false, code: "zip.too_large_uncompressed"}`.
4. IF the total uncompressed size divided by the total compressed size exceeds 100, THEN THE Upload_Guard SHALL return `{ok: false, code: "zip.ratio"}`.
5. IF an entry name has a `..` segment, a leading `/` or `\`, or a drive letter, THEN THE Upload_Guard SHALL return `{ok: false, code: "zip.unsafe_path"}`.
6. IF the archive uses ZIP64 or its central directory cannot be read, THEN THE Upload_Guard SHALL return `{ok: false, code: "zip.malformed"}`.
7. IF the archive has no `[Content_Types].xml` or no `xl/workbook.xml`, THEN THE Upload_Guard SHALL return `{ok: false, code: "zip.not_xlsx"}`.

### Requirement 4: Upload route responses

**User Story:** As an AP clerk, I want a clear answer when an upload is refused, so that I know what to change.

#### Acceptance Criteria

1. THE Body_Limit SHALL answer 413 with a Problem_Response before the request body is fully read, when the body exceeds 10 MiB plus 64 KiB.
2. IF the Upload_Guard returns `upload.too_large`, THEN THE Upload_Routes SHALL return a Problem_Response with status 413.
3. IF the Upload_Guard returns `upload.kind_mismatch` or `upload.unknown_format`, THEN THE Upload_Routes SHALL return a Problem_Response with status 415.
4. IF the Upload_Guard returns `{ok: true}` for kind `xlsx`, `pain001` or `mt101`, THEN THE Upload_Routes SHALL return a Problem_Response with status 415 that says the format is not supported yet.
5. IF the Upload_Guard returns `xml.doctype`, `xml.entity` or a code starting with `zip.`, THEN THE Upload_Routes SHALL return a Problem_Response with status 422 carrying the code.
6. WHEN a request is refused by the Body_Limit or the Upload_Guard, THE Upload_Routes SHALL create no batch and enqueue no job.
7. THE Upload_Routes SHALL run the Upload_Guard before any parse.

### Requirement 5: Row limit

**User Story:** As an operator, I want a cap on rows per batch, so that one file cannot exhaust the parse step.

#### Acceptance Criteria

1. IF an upload has more than 20,000 data rows, THEN THE Parse_Worker SHALL fail the batch with the reason `rows.limit`.
2. WHEN an upload has 20,000 data rows or fewer, THE Row_Limit SHALL not fail the batch.

### Requirement 6: Parse in a worker thread

**User Story:** As an operator, I want parsing isolated in a worker with memory and time limits, so that a hostile file cannot take the server down.

#### Acceptance Criteria

1. THE Parse_Worker SHALL run each parse in a `worker_threads` worker with `resourceLimits` of `maxOldGenerationSizeMb: 256` and `maxYoungGenerationSizeMb: 32`.
2. THE Parse_Worker SHALL stop a parse that runs longer than 30 seconds of wall time.
3. THE Parse_Worker SHALL run one parse at a time per process and queue further parses in FIFO order.
4. IF a parse exceeds the wall timeout, THEN THE Parse_Worker SHALL terminate the worker and fail the batch with the reason `parse.timeout`.
5. IF a worker crashes or runs out of memory, THEN THE Parse_Worker SHALL fail the batch with the reason `parse.crashed`.
6. WHEN a parse times out or crashes, THE Parse_Worker SHALL leave the server process running and answering `GET /healthz`.

### Requirement 7: Rate limits

**User Story:** As an operator, I want request limits that hold across several web instances, so that password guessing and floods are slowed.

#### Acceptance Criteria

1. THE Rate_Limiter SHALL count requests in the Rate_Limit_Table in fixed windows, with one atomic `INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count` per request.
2. THE Rate_Limiter SHALL admit a request when the returned count is less than or equal to the limit.
3. THE Rate_Limiter SHALL limit login to 5 requests per minute per Client_IP and email, and to 20 requests per hour per Client_IP.
4. THE Rate_Limiter SHALL limit uploads to 10 requests per minute per user.
5. THE Rate_Limiter SHALL limit authenticated API requests to 300 requests per minute per user.
6. IF a request exceeds a limit, THEN THE Rate_Limiter SHALL return a Problem_Response with status 429 and a `Retry-After` header set to the seconds until the window ends.
7. WHEN a client sends a sixth login attempt for the same Client_IP and email within one minute, THE Rate_Limiter SHALL return 429.
8. IF the database fails while the Rate_Limiter counts a request, THEN THE Rate_Limiter SHALL return a Problem_Response with status 503 and the route SHALL not run.
9. THE Rate_Limiter SHALL never put an email in clear text in a key: the key holds the SHA-256 of the lower-cased email.
10. THE Rate_Limiter SHALL take the Client_IP from `X-Forwarded-For` after skipping `TRUSTED_PROXY_HOPS` hops, default 1.
11. FOR ALL request sequences, no (key, window) SHALL admit more requests than its limit (`P-rate-limit-bound`).

### Requirement 8: Per-workspace quota

**User Story:** As an operator, I want a daily row quota per workspace, so that one workspace cannot use all the capacity.

#### Acceptance Criteria

1. THE Quota_Service SHALL read the Rows_Per_Day_Quota from `workspaces.settings.quotas.rowsPerDay`, and use 100,000 when it is not set.
2. IF the rows already uploaded to the workspace on the current UTC day reach the Rows_Per_Day_Quota, THEN THE Upload_Routes SHALL return a Problem_Response with status 429.
3. IF a batch would take the rows of the current UTC day past the Rows_Per_Day_Quota, THEN THE Parse_Worker SHALL fail the batch with the reason `quota.rows_per_day`.

### Requirement 9: Audit events

**User Story:** As a security reviewer, I want an append-only record of who did what, so that no actor can deny an action.

#### Acceptance Criteria

1. WHEN an Audited_Action succeeds, THE Record_Audit SHALL insert exactly one Audit_Table row in the transaction of that action.
2. IF the transaction of an Audited_Action rolls back, THEN THE Record_Audit SHALL leave no Audit_Table row for it.
3. THE Record_Audit SHALL store the Data_Hash and never the data itself.
4. THE Audit_Table row SHALL carry the actor, the actor kind, the action and a subject.
5. THE Record_Audit SHALL write a subject that is an id (`user:<uuid>`, `invite:<uuid>`, `batch:<uuid>`, `export:<uuid>`) and never a name, an email, a file name or an address.
6. WHEN a login fails, THE Record_Audit SHALL store the email only as its SHA-256 inside the hashed data.
7. WHERE an action has no workspace or no actor (login, logout, and a failed login for an unknown email), THE Record_Audit SHALL accept a null workspace id and a null actor.
8. THE Security_Baseline SHALL call Record_Audit for each Audited_Action: login success and failure, logout, invite create and accept, reset-link issue and use, role change, upload, export create and export download.
9. FOR ALL data, the Data_Hash SHALL be the SHA-256 hex of the Canonical_JSON of the data, so that the same data with keys in any order hashes the same and different data hashes differently (`P-audit-hash-stable`).
10. THE Audit_Table SHALL contain in no row an address, a file name or an email in clear text.

### Requirement 10: Dead-letter route

**User Story:** As a workspace owner, I want to see the failed jobs of my workspace, so that I can report permanent failures.

#### Acceptance Criteria

1. WHEN an owner of the workspace requests the Dead_Letter_Route, THE Dead_Letter_Route SHALL return status 200 with the result of `listDeadLetters` filtered to the batch ids of that workspace.
2. IF a reviewer requests the Dead_Letter_Route, THEN THE Dead_Letter_Route SHALL return status 403.
3. IF the workspace in the path is not the workspace of the session, THEN THE Dead_Letter_Route SHALL return status 404.
4. THE AuthZ_Matrix SHALL classify the Dead_Letter_Route as an owner route scoped to the workspace.
5. WHEN the AuthZ_Matrix test runs, THE AuthZ_Matrix SHALL pass for the Dead_Letter_Route.

### Requirement 11: Formula escaping

**User Story:** As a security reviewer, I want one escaping function for every new cell, so that opening an export in a spreadsheet runs no formula.

#### Acceptance Criteria

1. THE Escape_Cell SHALL be the single function every CSV and XLSX writer uses for new values.
2. FOR ALL strings `v`, THE Escape_Cell SHALL return a value that starts with no Formula_Prefix, and `unescapeCell(escapeCell(v))` SHALL equal `v` (`P-escape-cell-safe`).
3. IF a Cell_Writer builds a cell without `escapeCell` or `csvLine`, THEN THE writer lint test SHALL fail.

### Requirement 12: Security headers

**User Story:** As a security reviewer, I want browser protections on every response, so that the app limits what a page can load or leak.

#### Acceptance Criteria

1. THE Security_Headers SHALL set on every response a `Content-Security-Policy` that allows `self` only and no inline script.
2. THE Security_Headers SHALL set `X-Content-Type-Options: nosniff` on every response.
3. THE Security_Headers SHALL set `Referrer-Policy: same-origin` on every response.
4. WHILE `NODE_ENV` is `production`, THE Security_Headers SHALL set `Strict-Transport-Security` on every response.
5. THE download routes SHALL keep `Content-Disposition: attachment`.
6. WHEN the headers test requests `/`, an API route and a download, THE Security_Headers SHALL be present on each response.

### Requirement 13: Migration

**User Story:** As a developer, I want the schema change to apply cleanly, so that the security tables exist in every environment.

#### Acceptance Criteria

1. THE Security_Baseline SHALL add the Rate_Limit_Table and make `audit_events.workspace_id` and `audit_events.actor_id` nullable in one migration, `0005` (M2-01's `0004_batch_file_name` landed first).
2. WHEN the migration runs after the M1-02 chain, THE migration SHALL apply with no error.
3. WHEN `drizzle-kit check` runs after the migration, THE check SHALL show no drift.

### Requirement 14: Spec and usage record

**User Story:** As a reviewer, I want the spec and its Kiro usage recorded, so that the ticket's deliverables are traceable.

#### Acceptance Criteria

1. THE Security_Baseline SHALL record this spec at `.kiro/specs/security-baseline/` with `requirements.md`, `design.md` and `tasks.md`.
2. THE Security_Baseline SHALL record an entry for M1-08 in `docs/kiro-usage.md`.
