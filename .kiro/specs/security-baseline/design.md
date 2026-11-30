Security baseline (M1-08). Extended by M2-01..M2-04 (formats call the guard and the parse worker) and M3-01 (per-token limits).

# Design Document

## Overview

M1-08 (architecture §5 and §8) hardens the thin slice before M2 adds formats. It adds a pure upload guard, a streaming body limit, a row limit, worker-thread parsing, Postgres-backed rate limits and a daily row quota, audit events written in the action's transaction, the owner-only dead-letter route, one formula-escaping function for every writer, and security headers. The decisions below are fixed and not reopened. No ADR is cited by the ticket; none of these decisions changes an architectural choice in an existing ADR (Postgres only, no Redis, pg-boss, modular monolith).

## Architecture

```mermaid
flowchart LR
    client["Client"] --> hdr["Security_Headers (every response)"]
    hdr --> rl["Rate_Limiter (Postgres)"]
    rl --> bl["Body_Limit (streaming, 10 MiB + 64 KiB)"]
    bl --> route["Upload route"]
    route --> guard["core/ingest/guard.ts (pure)"]
    route --> quota["Quota_Service: rows today"]
    route -- "one tx: batch + event + job + recordAudit" --> db[("Postgres")]
    db --> job["ingest.parse job"]
    job --> worker["parse-worker.ts (worker_threads, 256 MB, 30 s)"]
    worker --> rows["Row_Limit 20,000, quota check"]
    admin["GET /admin/dead-letters (owner)"] --> dl["listDeadLetters (M1-05)"]
    writers["CSV / XLSX writers"] --> esc["core/export/escape-cell.ts (pure)"]
```

## Components and Interfaces

### Upload_Guard (`packages/core/src/ingest/guard.ts`, pure)

```ts
type UploadKind = "csv" | "xlsx" | "pain001" | "mt101";
type GuardCode =
  | "upload.too_large" | "upload.unknown_format" | "upload.kind_mismatch"
  | "xml.doctype" | "xml.entity"
  | "zip.too_many_entries" | "zip.too_large_uncompressed" | "zip.ratio"
  | "zip.unsafe_path" | "zip.malformed" | "zip.not_xlsx";
function guardUpload(bytes: Uint8Array, declaredKind: UploadKind):
  | { ok: true; kind: UploadKind } | { ok: false; code: GuardCode };
```

Checks run in this order and the first failure wins:
1. Size ≤ 10 MiB, else `upload.too_large`.
2. Sniff from content. ZIP magic `PK\x03\x04` gives `xlsx`. After an optional BOM and whitespace, `<?xml` or `<Document` gives `pain001`. `{1:` gives `mt101`. Other text gives `csv`. NUL bytes in a file that does not start with a UTF-16 BOM give `upload.unknown_format`.
3. Sniffed ≠ declared gives `upload.kind_mismatch`. A `.csv` name with XLSX bytes is caught here.
4. XML kinds: the decoded text containing `<!DOCTYPE` gives `xml.doctype`; `<!ENTITY` gives `xml.entity`. Both match in any letter case.
5. `xlsx`: read the End of Central Directory and every central directory entry, with no decompression. ZIP64 or an unreadable directory gives `zip.malformed`. More than 1,000 entries gives `zip.too_many_entries`. Total uncompressed above 100 MiB gives `zip.too_large_uncompressed`. Total uncompressed ÷ total compressed above 100 gives `zip.ratio`. An entry name with a `..` segment, a leading `/` or `\`, or a drive letter gives `zip.unsafe_path`. A missing `[Content_Types].xml` or `xl/workbook.xml` gives `zip.not_xlsx`.

The guard returns codes, not HTTP statuses. The mapping to statuses lives in the route.

### Declared kind and route mapping (`apps/server/src/ingest/routes.ts`)

- Declared_Kind: multipart field `kind`, else the file name extension (`.csv`, `.xlsx`, `.xml`, `.txt`/`.mt101`), else `csv`. The extension only declares. The content decides.
- Status mapping: 413 `upload.too_large`; 415 `upload.kind_mismatch` and `upload.unknown_format`; 422 `xml.doctype`, `xml.entity` and every `zip.*`.
- A guard `ok` for `xlsx`, `pain001` or `mt101` returns 415 "not supported yet" until M2-02, M2-03 and M2-04 build them. The guard checks for those kinds exist and are tested now.
- Body_Limit: Hono `bodyLimit` on the Upload_Routes with 10 MiB + 64 KiB (multipart overhead). It answers 413 while the body streams in, before it is fully read. The exact 10 MiB check stays in the guard.
- Order on the upload route: Security_Headers, Rate_Limiter (user, 10/min), auth and CSRF, Body_Limit, guard, quota check, then one transaction (batch, event, job, `recordAudit`).

### Row limit and Parse_Worker (`apps/server/src/ingest/parse-worker.ts`)

- The parse job hands the stored bytes to a `worker_threads` worker created with `resourceLimits {maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32}` and a 30 s wall timeout. These are the values measured in M0-09 (`docs/evidence/load-spike.md` §5) and sit inside the ticket's 512 MB and 60 s.
- One parse at a time per process, FIFO. A second parse waits in a queue in the process.
- Outcomes: a timeout terminates the worker and fails the batch with `parse.timeout`. A worker `error` or `exit` with a non-zero code, or an out-of-memory error, fails the batch with `parse.crashed`. The process keeps serving.
- More than 20,000 data rows fails the batch with `rows.limit`. The parser counts rows and stops at row 20,001.
- When the batch would take today's rows past the quota, the batch fails with `quota.rows_per_day`.
- Failing a batch uses the existing `batches` transition to `failed(reason)` from the `domain-core` spec. The worker returns a result or an error code; it does not touch the database.

### Rate_Limiter (`apps/server/src/security/rate-limit.ts`)

Table `rate_limit_buckets (key text, window_start timestamptz, count int, PK(key, window_start))`, with an index on `window_start` for later purges and `CHECK (count >= 0)`.

One statement per request:
```sql
INSERT INTO rate_limit_buckets (key, window_start, count)
VALUES ($1, $2, 1)
ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_buckets.count + 1
RETURNING count;
```
`window_start` is the request time truncated to the window length (fixed windows). A request is admitted when the returned count ≤ limit. The row lock held by `ON CONFLICT DO UPDATE` serialises concurrent requests for one key, so two instances cannot both admit the last slot.

| Limit | Key | Window | Max |
|---|---|---|---|
| Login per client and email | `login:<ip>:<sha256(lower(email))>` | 1 min | 5 |
| Login per client | `login-ip:<ip>` | 1 h | 20 |
| Upload per user | `upload:<userId>` | 1 min | 10 |
| API per user | `api:<userId>` | 1 min | 300 |

- Over the limit: 429 problem+json with `Retry-After` = whole seconds from now to the window end (at least 1).
- Fail closed: a database error answers 503 problem+json and the route handler does not run.
- Keys hold no email in clear text. M3-01 adds per-token keys to the same table.
- Client_IP: the address `TRUSTED_PROXY_HOPS` entries from the right of `X-Forwarded-For` (default 1), else the socket address. A client-supplied left-most entry is never trusted.

### Quota_Service (`apps/server/src/security/quota.ts`)

- Limit: `workspaces.settings.quotas.rowsPerDay`, default 100,000.
- Rows today: the sum of the row counts of the workspace's batches uploaded since 00:00 UTC. The row count of a batch comes from its parse result.
- Upload route: 429 when today's rows already reach the quota. The parse step: fails the batch with `quota.rows_per_day` when this batch would pass the quota.

### Record_Audit (`apps/server/src/audit/record.ts`)

```ts
function recordAudit(tx: Tx, e: {
  workspaceId: string | null; actor: string | null;
  actorKind: ActorKind; action: AuditAction;
  subject: string; data: unknown;
}): Promise<void>;
function canonicalJson(v: unknown): string;   // keys sorted recursively, arrays in order
function dataHash(v: unknown): string;        // sha256 hex of canonicalJson(v)
```

- Inserts one `audit_events` row in the caller's transaction. It stores `data_hash` only. A rollback of the caller removes the row.
- Migration `0005` makes `audit_events.workspace_id` and `actor_id` nullable: login and logout have no workspace, and a failed login for an unknown email has no actor. The `data_hash` CHECK (64 lower-case hex) stays.
- Actions and subjects:

| Action | Subject |
|---|---|
| `auth.login.succeeded` | `user:<uuid>` |
| `auth.login.failed` | `user:<uuid>` when the email is known, else a fixed `login` subject. The email appears only as its SHA-256 in `data`. |
| `auth.logout` | `user:<uuid>` |
| `invite.created`, `invite.accepted` | `invite:<uuid>` |
| `reset_link.issued`, `reset_link.used` | `user:<uuid>` |
| `member.role_changed` | `user:<uuid>` |
| `batch.uploaded` | `batch:<uuid>` |
| `export.created`, `export.downloaded` | `export:<uuid>` |

- Subjects are ids, never names, emails, file names or addresses. `data` may hold them because only its hash is stored.
- Wiring: each M1-03, M1-07 route handler calls `recordAudit(tx, …)` inside the transaction that performs the action. Later mutating actions (M2 decisions, links, pre-flight, token use) do the same.

### Dead_Letter_Route (`apps/server/src/admin/dead-letters.routes.ts`)

`GET /api/v1/workspaces/{id}/admin/dead-letters`. It selects the workspace's batch ids through the workspace-scoped repository, calls `listDeadLetters(tx, {limit, batchIds})` from M1-05 and returns the list, which holds no payload. Owner gets 200, reviewer 403, another workspace 404. The route is `{access: "owner", workspace: true}` in the AuthZ_Matrix.

### Escape_Cell (`packages/core/src/export/escape-cell.ts`, pure)

`escapeCell(v)` prefixes `'` when `v` starts with `=`, `+`, `-`, `@`, tab, CR or `'` itself, and returns every other value unchanged. The leading `'` case is what makes the round trip exact: `unescapeCell(c)` removes one leading `'` when present, and `escapeCell` has already quoted every original value that starts with `'`. M1-07 added `escapeCell` and `csvLine`; M1-08 adds `unescapeCell` and the `'` rule. The result never begins with a Formula_Prefix because a Formula_Prefix start always gets the quote.

Writer lint test (`apps/server/test/escape-writers.test.ts`): scans the source of every Cell_Writer and fails when one builds cells without `escapeCell` or `csvLine`. The test runs on a planted sample writer that builds cells by string concatenation and asserts the scan flags it.

### Security_Headers (`apps/server/src/security/headers.ts`)

Middleware on every response, including errors and static files:
- `Content-Security-Policy`: sources `'self'` only, and no `'unsafe-inline'` in `script-src`.
- `X-Content-Type-Options: nosniff`.
- `Referrer-Policy: same-origin`.
- `Strict-Transport-Security` when `NODE_ENV=production`.
- Downloads keep `Content-Disposition: attachment`, set by the export routes. The middleware does not remove it.

### AuthZ

The Dead_Letter_Route is added to `apps/server/src/authz/matrix.ts`. The Upload_Routes keep their existing entry. The rate limiter and header middleware add no route.

## Data Models

- New table `rate_limit_buckets` (`packages/db/src/schema/ops.ts`), migration `0005`.
- `audit_events.workspace_id` and `actor_id` become nullable in the same migration (`packages/db/src/schema/audit.ts`). The append-only triggers and the `actor_kind` and `data_hash` CHECKs stay.
- No other table changes. Quota reads `workspaces.settings.quotas.rowsPerDay` from the existing `settings` JSON.
- Hot files touched: `packages/db/src/schema/*` and `drizzle/`. This ticket is the only one changing them in M1-08.

## Correctness Properties

*A property is a characteristic that holds across all valid executions. It bridges the human-readable requirements and machine-checked guarantees.*

All other criteria (guard codes, status mapping, headers, route authorization, timeouts, the 6th-login 429) vary little with input and are tested as examples: crafted fixtures built in the test (an 11 MB file, a ZIP bomb with ratio over 100:1, a ZIP with 1,001 entries, an entry `../x`, XML with `<!DOCTYPE` and with `<!ENTITY`, a `.csv` name with XLSX bytes) in `packages/core/test/guard.test.ts`, and the integration tests below.

### Property 1: Escaped cells are formula-safe and reversible (P-escape-cell-safe)

FOR ALL strings `v`, THE Escape_Cell SHALL satisfy: `escapeCell(v)` does not begin with `=`, `+`, `-`, `@`, tab or carriage return, and `unescapeCell(escapeCell(v)) === v`.

**Validates: Requirements 11.2**

- **Test**: `packages/core/test/escape-cell.property.test.ts`, name contains `P-escape-cell-safe`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS` from `packages/core/test/arbitraries.ts`, at least 1000 (ticket: ≥ 1,000).
- **Domain arbitrary**: `cell` mixes the shared `addressLine` arbitrary (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD, whitespace runs of 3 or more, tabs, no-break spaces, lengths 15/16/17, 34/35/36 and 69/70/71) with the same line prefixed by each Formula_Prefix, values with a leading `'` (alone and before a Formula_Prefix), and fixed cases (`=SUM(A1:A2)`, `+1`, `-1`, `@cmd`, `\t=1`, `\r=1`, `'=1`, empty).
- **Planted bug**: an escaper that handles `=`, `+`, `-` and `@` and forgets tab and CR. The permanent test `P-escape-cell-safe: the planted bug (tab and CR forgotten) is caught` runs the property against it and expects a failure. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real code is restored.

### Property 2: The audit hash is stable (P-audit-hash-stable)

FOR ALL JSON values `d` and every reordering of object keys in `d`, THE Record_Audit SHALL satisfy: `dataHash(d)` is the SHA-256 hex of the Canonical_JSON of `d`, equal for every key order, and `dataHash(d) ≠ dataHash(e)` when `d` and `e` differ in value (including array order).

**Validates: Requirements 9.9**

- **Test**: `apps/server/test/audit.int.test.ts` (pure part, no database call), name contains `P-audit-hash-stable`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS`, at least 1000. The ticket gives no number; the 1,000 minimum used by the other pure properties applies.
- **Domain arbitrary**: `auditData` builds nested objects and arrays whose keys and string values come from the shared `addressLine` arbitrary (Unicode scripts, NFC and NFD, whitespace runs, tabs, no-break spaces), emails, uuids and numbers. A `shuffleKeys` arbitrary rebuilds every object with its keys in a random order, at every depth. A `mutated` arbitrary changes one leaf, or swaps two array items that differ.
- **Check**: the hash equals an independent `createHash("sha256")` over a reference canonicaliser written in the test, equal for all shuffles, and different for `mutated`.
- **Planted bug**: `JSON.stringify(data)` without sorting keys. The property fails on any object with two keys in a different order. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real canonicaliser is restored. The permanent test `P-audit-hash-stable: the planted bug (no key sorting) is caught` keeps it.

### Property 3: No window admits more than its limit (P-rate-limit-bound)

FOR ALL request sequences (keys, limits and timestamps), THE Rate_Limiter SHALL satisfy: against the real Postgres statement, the number of admitted requests for any (key, window) is at most the limit of that key.

**Validates: Requirements 7.1, 7.2, 7.11**

- **Test**: `apps/server/test/rate-limit.int.test.ts`, name contains `P-rate-limit-bound`, real Postgres, no mocks.
- **Library**: fast-check 4.10.2. `numRuns`: 100. The ticket gives no number; each run touches the database, so the count is below the 1,000 of the pure properties. The 100 is a design choice and can be raised.
- **Domain arbitrary**: `requestSequence` draws a limit from 1 to 10, a few keys (including keys built from the SHA-256 of Unicode emails, lower-cased and mixed case, NFC and NFD) and request times placed inside, at the start of and at the end of one or more windows, with bursts that run in parallel (`Promise.all`) as well as in series.
- **Check**: the test counts the admitted requests per (key, window_start) and requires each count ≤ limit, and requires the stored `count` to equal the number of requests made.
- **Planted bug**: admit when `count <= limit + 1`. The property fails on the first (key, window) that receives limit + 1 requests. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real comparison is restored. The permanent test `P-rate-limit-bound: the planted bug (off by one) is caught` keeps it.

## Error Handling

- Guard failure: problem+json with the code (413, 415 or 422), no batch, no job.
- Body over 10 MiB + 64 KiB: 413 before the body is fully read.
- Rate limit: 429 with `Retry-After`. Database error in the limiter: 503, and the route does not run (fail closed).
- Parse timeout: batch `failed(parse.timeout)`. Crash or out of memory: `failed(parse.crashed)`. More than 20,000 rows: `failed(rows.limit)`. Quota: `failed(quota.rows_per_day)`. The server keeps answering `/healthz` in each case.
- Audit insert failure: the action's transaction rolls back, so no action happens without its audit row.
- Dead-letter route: 403 for a reviewer, 404 for a foreign workspace.

## Testing Strategy

Unit, in `packages/core`: `guard.test.ts` with fixtures generated in the test (list above, plus a valid ZIP, ZIP64, an unreadable directory, a ZIP missing `[Content_Types].xml`, a Windows drive-letter entry, a `\` entry, an `<!doctype` in lower case, a UTF-16 BOM file with NUL bytes, and a plain binary with NUL bytes), and `escape-cell.property.test.ts`. The writer lint test is `apps/server/test/escape-writers.test.ts`.

Integration, in `apps/server/test`, on real Postgres:
- `limits.int.test.ts`: a 20,001-row CSV fails the batch with `rows.limit`; a parse past the worker timeout fails with `parse.timeout` and `/healthz` still answers; a crash gives `parse.crashed`; the quota gives 429 at upload and `quota.rows_per_day` at parse; the body limit answers 413 early; the status mapping.
- `rate-limit.int.test.ts`: `P-rate-limit-bound`, the sixth login in a minute returns 429 with `Retry-After`, the 503 on a database error, the key holds no email, `X-Forwarded-For` with `TRUSTED_PROXY_HOPS`.
- `audit.int.test.ts`: `P-audit-hash-stable`, one row per Audited_Action, a rolled-back action writes no row, null workspace and actor are accepted, and a scan of every audit row for an address, file name or email in clear text.
- `headers.int.test.ts`: the four headers on `/`, an API route and a download, HSTS only in production.
- `authz.int.test.ts`: the Dead_Letter_Route returns 200, 403 and 404; the matrix test passes.

Migration: it applies after the M1-02 chain and `drizzle-kit check` shows no drift.

The validation gate in the ticket greps the unit and integration logs for each of the three property IDs.
