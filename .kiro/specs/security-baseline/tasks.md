# Implementation Plan: security-baseline (M1-08)

## Overview

Security baseline (M1-08). Extended by M2-01..M2-04 (formats call the guard and the parse worker) and M3-01 (per-token limits). Tasks follow the data flow: migration, pure guard and escaping, audit, rate limits and quota, headers, parse worker, route wiring, dead-letter route, then the usage log and the checkpoint.

Every property task states these shared rules:
- The test uses fast-check with domain arbitraries, never a bare `fc.string()`, and its name contains the property ID.
- `numRuns` is at least the ticket's number: `NUM_RUNS` (at least 1000) for `P-escape-cell-safe`. The ticket gives none for `P-audit-hash-stable` (`NUM_RUNS`) and `P-rate-limit-bound` (100, real Postgres).
- The task records one planted bug (failing seed and counterexample) in `docs/kiro-usage.md`, then restores the real code.

## Tasks

- [ ] 1. Add migration `0005` and schema (M1-08)
  - `rate_limit_buckets (key, window_start, count)` with PK (key, window_start) and `CHECK (count >= 0)` in `packages/db/src/schema/ops.ts`; `audit_events.workspace_id` and `actor_id` nullable in `packages/db/src/schema/audit.ts`; `drizzle/0005_*.sql`
  - Hot files: coordinate; no other ticket changes them
  - The migration applies after the M1-02 chain; `drizzle-kit check` shows no drift
  - _Requirements: R13.1, R13.2, R13.3_

- [ ] 2. Implement the Upload_Guard in `packages/core/src/ingest/guard.ts` (M1-08)
  - Pure `guardUpload(bytes, declaredKind)`: size, content sniff, kind match, `<!DOCTYPE` and `<!ENTITY`, ZIP end-of-central-directory and central directory checks (entries, uncompressed size, ratio, unsafe path, ZIP64, `[Content_Types].xml` and `xl/workbook.xml`)
  - Export from `packages/core/src/index.ts`; no I/O and no framework import
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7_

- [ ] 3. Write the guard tests in `packages/core/test/guard.test.ts` (M1-08)
  - Fixtures generated in the test: 11 MB file, ZIP bomb over 100:1, 1,001 entries, entry `../x`, `<!DOCTYPE`, `<!ENTITY`, a `.csv` name with XLSX bytes, plus valid ZIP, ZIP64, unreadable directory, missing parts, drive-letter and `\` entries, lower-case `<!doctype`, UTF-16 BOM and NUL-byte cases
  - Each kind (`xlsx`, `pain001`, `mt101`) has its guard checks tested even though M2 builds the parsers
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7_

- [ ] 4. Add `unescapeCell` and make `escapeCell` the single writer function in `packages/core/src/export/escape-cell.ts` (M1-08)
  - Quote a leading `'` as well as each Formula_Prefix so `unescapeCell(escapeCell(v)) === v`; export from `packages/core/src/index.ts`
  - Writer lint test `apps/server/test/escape-writers.test.ts`: fails on a writer that builds cells without `escapeCell` or `csvLine`, shown on a planted sample writer
  - _Requirements: R11.1, R11.3_

- [ ] 5. Write property test P-escape-cell-safe in `packages/core/test/escape-cell.property.test.ts` (M1-08)
  - `numRuns` at least 1000 (`NUM_RUNS`); `cell` arbitrary with address lines, each Formula_Prefix, leading `'` and fixed cases
  - Keep the planted bug that forgets tab and CR as a permanent test; record the counterexample and seed in `docs/kiro-usage.md`, then restore the real code
  - **Validates: P1 (P-escape-cell-safe)**
  - _Requirements: R11.2_

- [ ] 6. Implement Record_Audit in `apps/server/src/audit/record.ts` (M1-08)
  - `recordAudit(tx, {workspaceId|null, actor|null, actorKind, action, subject, data})`, `canonicalJson` and `dataHash`; one `audit_events` row in the caller's transaction; only `data_hash` stored; subjects are ids
  - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5, R9.7, R9.10_

- [ ] 7. Write property test P-audit-hash-stable in `apps/server/test/audit.int.test.ts` (M1-08)
  - `numRuns` `NUM_RUNS`; `auditData`, `shuffleKeys` and `mutated` arbitraries; reference canonicaliser in the test
  - Keep the planted `JSON.stringify` without key sorting as a permanent test; record the counterexample and seed, then restore the real code
  - **Validates: P2 (P-audit-hash-stable)**
  - _Requirements: R9.9_

- [ ] 8. Implement the Rate_Limiter in `apps/server/src/security/rate-limit.ts` (M1-08)
  - One atomic `INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count`; fixed windows; limits for login (5/min per IP and email hash, 20/h per IP), upload (10/min per user) and API (300/min per user); 429 problem+json with `Retry-After`; 503 and no route run on a database error; Client_IP from `X-Forwarded-For` with `TRUSTED_PROXY_HOPS` (default 1)
  - Examples in `apps/server/test/rate-limit.int.test.ts`: sixth login returns 429 with `Retry-After`, 503 fail closed, no email in a key
  - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8, R7.9, R7.10_

- [ ] 9. Write property test P-rate-limit-bound in `apps/server/test/rate-limit.int.test.ts` (M1-08)
  - Real Postgres, no mocks; `numRuns` 100; `requestSequence` arbitrary with serial and parallel bursts and window edges
  - Keep the planted `count <= limit + 1` as a permanent test; record the counterexample and seed, then restore the real comparison
  - **Validates: P3 (P-rate-limit-bound)**
  - _Requirements: R7.11_

- [ ] 10. Implement the Quota_Service in `apps/server/src/security/quota.ts` (M1-08)
  - Read `workspaces.settings.quotas.rowsPerDay` (default 100,000); rows uploaded per UTC day; expose the upload-time check and the parse-time check
  - _Requirements: R8.1, R8.2, R8.3_

- [ ] 11. Implement the Parse_Worker and the Row_Limit in `apps/server/src/ingest/parse-worker.ts` (M1-08)
  - `worker_threads` with `resourceLimits` 256 MB old and 32 MB young generation; 30 s wall timeout; one parse at a time, FIFO; `parse.timeout`, `parse.crashed`, `rows.limit` and `quota.rows_per_day` fail the batch; the process keeps serving
  - Integration in `apps/server/test/limits.int.test.ts`: 20,001-row CSV fails with `rows.limit`; a parse past the timeout fails the batch and `/healthz` still answers; crash and quota cases
  - _Requirements: R5.1, R5.2, R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R8.3_

- [ ] 12. Wire the guard, Body_Limit, rate limits and quota into the Upload_Routes (M1-08)
  - Hono `bodyLimit` at 10 MiB + 64 KiB (413 before the body is fully read); Declared_Kind from the `kind` field, then the file extension, then `csv`; guard before any parse; status mapping 413, 415 (including "not supported yet" for `xlsx`, `pain001`, `mt101`) and 422; upload rate limit; daily quota 429; no batch or job on refusal
  - Examples in `apps/server/test/limits.int.test.ts`
  - _Requirements: R1.7, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R7.4, R8.2_

- [ ] 13. Wire Record_Audit into every Audited_Action (M1-08)
  - Login success and failure (email only as SHA-256), logout, invite create and accept, reset-link issue and use, role change, upload, export create and download, each in the action's own transaction
  - Examples in `apps/server/test/audit.int.test.ts`: exactly one row per action, a rolled-back action writes none, null workspace and actor accepted, no address, file name or email in clear text in any audit row
  - _Requirements: R9.1, R9.2, R9.6, R9.7, R9.8, R9.10_

- [ ] 14. Implement the Security_Headers middleware in `apps/server/src/security/headers.ts` (M1-08)
  - CSP `self` only with no inline script, `nosniff`, `Referrer-Policy: same-origin`, HSTS when `NODE_ENV=production`; downloads keep `Content-Disposition: attachment`
  - Examples in `apps/server/test/headers.int.test.ts`: headers on `/`, an API route and a download
  - _Requirements: R12.1, R12.2, R12.3, R12.4, R12.5, R12.6_

- [ ] 15. Add the Dead_Letter_Route in `apps/server/src/admin/dead-letters.routes.ts` (M1-08)
  - `GET /api/v1/workspaces/{id}/admin/dead-letters` over `listDeadLetters` filtered to the workspace's batch ids; owner 200, reviewer 403, other workspace 404; classify in `apps/server/src/authz/matrix.ts`; the matrix test passes
  - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5_

- [ ] 16. Record the spec and Kiro usage for M1-08 (M1-08)
  - Add the row to `docs/kiro-usage.md` (date, ticket M1-08, surface, what ran, Kiro version, credits) with the three planted-bug counterexamples and seeds
  - _Requirements: R14.1, R14.2_

- [ ] 17. Final checkpoint (M1-08)
  - Ensure all tests pass, including the ticket's validation gate (`guard escape` unit tests, `limits rate-limit audit headers authz` integration tests, the three property IDs found in the logs, `drizzle-kit check`). Ask the user if questions arise.
  - _Requirements: R11.2, R7.11, R9.9, R13.3_

## Notes

- A task is marked `[x]` only after its tests pass.
- Requirement R4.7 and R1.7 are checked in task 12; the guard itself stays free of HTTP.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2", "4", "14"] },
    { "id": 1, "tasks": ["3", "5", "6", "8", "10", "15"] },
    { "id": 2, "tasks": ["7", "9", "11", "13"] },
    { "id": 3, "tasks": ["12"] },
    { "id": 4, "tasks": ["16"] },
    { "id": 5, "tasks": ["17"] }
  ]
}
```
