API tokens and published OpenAPI contract (M3-01). Child of `identity` (M1-03); extends `security-baseline` (M1-08: Rate_Limiter, Record_Audit, secret scanning).

# Design Document

## Overview

M3-01 (ADR 0005, ADR 0013, ADR 0008; architecture §2, §5, §8) adds a second way to authenticate a request: a workspace-scoped `Api_Token` presented as `Authorization: Bearer <Token_String>`, beside the existing session cookie. It extends the AuthZ_Matrix with a `token` column, adds a per-token rate limit key, reuses `recordAudit` with `actorKind: "token"`, publishes the generated OpenAPI 3.1 document as the one typed contract, and adds an owner-only settings screen. `packages/core/src/identity/scopes.ts` already carries the pure scope logic (`TOKEN_SCOPES`, `tokenAllows`, `tokenLive`, `tokenFieldWrite`, `recordStatusAfterWrite`): this ticket wires it into the server and the web app. `api_tokens` exists from M1-02 and needs one column, `last_used_at`.

Out of scope (ticket): OAuth, token exchange, per-user personal tokens, a `records:approve` scope, the Crew app (M3-04), the MCP server (M3-02). `records:read` and `records:edit` have no route until the review API (M2-17); `P-TOK-3` is proven on the pure core write path (`tokenFieldWrite`, `recordStatusAfterWrite`), not through an HTTP route.

## Architecture

```mermaid
flowchart TB
    req["HTTP request"] --> log["requestLogging (M1-05)"]
    log --> secscan["rejectTokenShaped\nquery string + body scan"]
    secscan -->|"token-shaped string found"| r400["400 problem+json\n(before authentication)"]
    secscan --> sess["session(deps)\nreads cookie, never rejects"]
    sess --> bearer["bearerAuth(deps)\nreads Authorization header, never rejects"]
    bearer -->|"session AND bearer both present"| r400b["400 problem+json"]
    bearer --> authz["authorize(deps, matrix)"]
    authz -->|"no matrix entry"| nf["404"]
    authz -->|"public"| idem
    authz -->|"session, owner, reviewer"| rs["requireSession(auth)\n401 / 403 CSRF"]
    authz -->|"token entry not null,\nrequest authenticated by token"| rt["requireScope(route.token)\n401 unknown/expired/revoked token\n403 scope not granted\n404 foreign workspace"]
    rs --> wc["workspaceContext(db)"]
    rt --> wc
    wc --> rr["requireRole (owner/reviewer, session only)"]
    rr --> idem["idempotency (M1-04)"]
    idem --> route["Token_Routes / existing routes"]
    route --> svc["tokens.ts: issue / list / revoke"]
    route -- "one tx: insert/revoke + recordAudit" --> db[("Postgres")]
    bearer -- "first use of UTC day:\nCAS on last_used_at" --> db
    rl["apiRateLimit / uploadRateLimit\nkey token:<id> when actor is a token"] --> route
    openapi["GET /api/v1/openapi.json\n(public, no auth)"] --> doc["generateOpenApi(app)"]
    web["Tokens_Screen"] --> route
```

### Decision: Bearer_Auth is a middleware beside `session`, not inside it

`session(deps)` (identity, M1-03) only ever reads the cookie and sets `session`/`userId`; it never rejects. `Bearer_Auth` (`apps/server/src/identity/token-auth.ts`) follows the same shape: it reads `Authorization: Bearer …`, and when present and well-formed, looks the token up by `Token_Hash`, and if live, sets `tokenAuth` (`{ tokenId, workspaceId, scopes }`) and `actorKind: "token"` on the context. It never itself answers 401/403/404 for a missing or absent header — those decisions belong to `authorize`, which already owns every reject path for every other access class, exactly as requirement 4.5 and the existing `authorize` design require. `Bearer_Auth` *does* answer directly, before `authorize`, for the two checks that are not about the matrix:

- Requirement 3.5 (both a bearer header and a session cookie) → 400, checked right after both `session` and `bearerAuth` have run, before `authorize`.
- Requirement 9.2 (a token-shaped string in the query string or body) → 400, checked by `rejectTokenShaped` before any authentication middleware runs at all, so a leaked plaintext never reaches a log line written by a later step.

`authorize` is extended (not replaced): its matrix lookup now carries a `token` field; when the request is authenticated by a token (`c.var.tokenAuth` set, no `userId`), `authorize` runs a `requireScope` step instead of `requireSession`, in the same "first answer wins" loop used today.

### Decision: one matrix, one new column, enforced in the same place

`RouteClass` gains `token: TokenScope | null`. Every existing entry sets it: `null` for every public, session, owner and reviewer route (requirement 4.2), and the four Token_Route_Map scopes for batch upload, batch list, batch status and batch report. The Token_Routes themselves (`POST/GET/DELETE /tokens`) are `access: "owner"`, `token: null` — a bearer request can never manage tokens (requirement 2.3, 2.5).

```ts
export type Access = "public" | "session" | MembershipRole;
export interface RouteClass {
  readonly access: Access;
  readonly workspace: boolean;
  readonly token: TokenScope | null;
}
```

`classify` and `routeKey` are unchanged. `inconsistentEntries` gains one rule: `token !== null` implies `workspace === true` (a token-scoped route always names a workspace).

### Decision: `authorize` branches on which credential answered

```
for route with matrix entry cls:
  if cls.access === "public": next()
  if request has tokenAuth (and no userId):
    if cls.token === null: 403                      // req 4.3
    if cls.token not in tokenAuth.scopes: 403        // req 4.4 / P-TOK-2
    if tokenAuth.workspaceId !== path workspace id: 404  // req 3.4
    set workspaceId, actorKind = "token"; next()     // owner/reviewer role checks do not run for tokens
  else:
    requireSession -> 401 / 403 CSRF                 // existing path, unchanged
    workspaceContext -> 404
    requireRole(owner|reviewer) -> 403
```

A token never satisfies an `owner` or `reviewer` route class: those routes have `token: null`, so a bearer request to them is refused at the `cls.token === null` step with 403 before role is even considered — matching requirement 2.3 ("Token_Routes SHALL accept requests authenticated by session only") and keeping every other owner/reviewer route (e.g. invites, dead-letters) closed to tokens without listing them individually.

### Decision: `rejectTokenShaped` runs first and reads the body without consuming it for the route

The multipart upload route (`batches:upload`) must not be scanned this way (its body is file bytes, read once as a stream, and a CSV/XLSX payload commonly contains no `4x35_` substring but must not be double-read). `rejectTokenShaped` is registered as global middleware that:
1. Checks `c.req.query()` values and the raw query string for `TOKEN_LIKE` (from `packages/core/src/identity/scopes.ts`).
2. For `content-type` `application/json` or `application/x-www-form-urlencoded` or `text/*` only, reads and buffers the body with Hono's `c.req.text()` (which Hono caches, so the route handler's later `c.req.json()` replays the cached text, costing nothing extra), and scans it for `TOKEN_LIKE`.
3. Multipart bodies (`multipart/form-data`) are not scanned; the upload route's own guard (security-baseline) already bounds and inspects that body, and a token cannot meaningfully appear as file content without also failing the upload guard's sniffing.
4. On a match: `problem(c, 400)` immediately, and crucially the match is never interpolated into the log — only `c.var.log?.warn({ route: c.req.path }, "token-shaped string rejected")`, no value.

### Decision: `token:<id>` rate-limit subject, reusing `enforce`/`LIMITS`

`apiRateLimit` and `uploadRateLimit` (`apps/server/src/security/rate-limit.ts`) are extended to read `c.var.tokenAuth?.tokenId` ahead of `userId`: when a token authenticated the request, the subject is `token:<tokenId>` instead of `user:<userId>`, same `LIMITS.api` (300/min) and `LIMITS.upload` (10/min) as today (requirement 7.1, 7.2). No new `Limit` entries: the ticket's limits equal the existing per-user ones, just keyed differently. `LIMITS` itself is untouched; `rate_limit_buckets` already stores an arbitrary text key.

### Decision: audit reuses `recordAudit`, actor kind `token`, first-use CAS

`token.created` and `token.revoked` are written by `tokens.ts` inside the issue/revoke transaction, `actorKind: "session"`, `subject: token:<uuid>` (the Issuer acts through their session). `token.used` is written by `Bearer_Auth` with `actorKind: "token"`, once per Api_Token per UTC day, decided by one atomic statement:

```sql
UPDATE api_tokens
SET last_used_at = now()
WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < date_trunc('day', now() AT TIME ZONE 'UTC'))
RETURNING id;
```

A row returned means this request is the first of the UTC day; `Bearer_Auth` then calls `recordAudit` for `token.used` outside the request's own business transaction (there is none to join for a GET), in its own single-statement transaction. Concurrent requests race the `UPDATE ... WHERE` guard; only the request whose `UPDATE` actually changed the row (Postgres serializes per-row) gets `RETURNING id`, so exactly one `token.used` is written per token per day (requirement 8.4). `batch.uploaded` (requirement 8.5) is written by the existing upload route code, unchanged except `actorKind` now reflects `c.var.actorKind`.

### Decision: schema change is additive, one column, no new migration pattern

`api_tokens.last_used_at timestamptz, nullable` already exists in `packages/db/src/schema/identity.ts` (checked against the file: present). The M1-02 baseline table may or may not already have shipped this column in its migration; the ticket's SCHEMA claim covers adding it in a new migration file if `drizzle-kit check` shows drift against the already-updated schema source. No other `api_tokens` column changes (id, workspace_id, prefix, token_hash, scopes, expires_at, revoked_at, created_by, created_at are all already present per the schema file read for this design).

### Decision: OpenAPI document and snapshot

`@hono/zod-openapi` already generates a document from the app's registered routes; this ticket adds `GET /api/v1/openapi.json` (public, unauthenticated, `AUTHZ_MATRIX` entry `{access:"public", workspace:false, token:null}`) serving `app.getOpenAPIDocument({ openapi: "3.1.0", info: {...} })`-equivalent output, and commits the current output as `apps/server/openapi.snapshot.json`. `Contract_Test` (`apps/server/test/openapi.contract.test.ts`) fetches the live document and deep-equals it against the snapshot (minus any field that legitimately varies, e.g. none expected). Every operation must declare an `operationId` (requirement 12.2) and a `4xx`/`default` response with `application/problem+json` (requirement 12.3) — both added at route-registration time across every route, not just the new token routes, since the matrix test and contract test both run over the whole document.

### Decision: Tokens_Screen follows the existing settings screen pattern

Built from `docs/design/screens/workspace-admin.md`'s conventions (no dedicated `api-tokens.md` spec file exists yet in `docs/design/screens/`; per the design steering rule "a screen without a spec gets one from the `ux-designer` agent first," a task in `tasks.md` produces `docs/design/screens/api-tokens.md` before the screen is built). The design here only fixes the screen's data needs and states, not its visual spec.

## Components and Interfaces

### Token_Service (`apps/server/src/identity/tokens.ts`)

```ts
interface IssueTokenInput { readonly workspaceId: string; readonly issuedBy: string; readonly scopes: readonly TokenScope[]; readonly expiresInDays: number }
interface IssuedToken { readonly id: string; readonly token: string; readonly prefix: string; readonly scopes: readonly TokenScope[]; readonly expiresAt: Date; readonly createdAt: Date }

function generateTokenString(): string;         // "4x35_" + base62(32 random bytes), 48 chars total
function hashToken(token: string): string;       // sha256 hex, lower case
function issueToken(tx: Executor, input: IssueTokenInput): Promise<IssuedToken>;
function listTokens(tx: Executor, workspaceId: string): Promise<readonly TokenSummary[]>; // no hash, no plaintext
function revokeToken(tx: Executor, workspaceId: string, tokenId: string): Promise<boolean>; // false: not found/foreign
```

`issueToken` validates with `TokenIssueSchema` (core), generates the string with `node:crypto.randomBytes(32)` encoded base62, hashes it, inserts `{workspaceId, prefix: displayPrefix(token), tokenHash, scopes, expiresAt, createdBy: issuedBy}` through `forWorkspace(...).apiTokens.insert`, calls `recordAudit(tx, {action: "token.created", actorKind: "session", actor: issuedBy, subject: \`token:${id}\`, workspaceId, data: {scopeCount: scopes.length}})` in the same transaction, and returns the plaintext once. `revokeToken` sets `revoked_at = now()` through the workspace-scoped repository (so a foreign `tokenId` matches no row — `OutOfScopeError`-style scoping, same as every other workspace table) and audits `token.revoked`; returns whether a row was changed, letting the route answer 404 when it is not.

### Token_Routes (`apps/server/src/identity/token-routes.ts`, `@hono/zod-openapi`)

| Route | Access (session) | Status codes |
|---|---|---|
| `POST /api/v1/workspaces/{id}/tokens` | owner | 201, 400 (malformed id), 401, 403, 404 (foreign workspace), 400 (bad scopes/expiry: the schema-failure answer) |
| `GET /api/v1/workspaces/{id}/tokens` | owner | 200, 401, 403, 404 |
| `DELETE /api/v1/workspaces/{id}/tokens/{tokenId}` | owner | 204, 401, 403, 404 (foreign workspace or unknown tokenId) |

Request/response bodies validated by zod schemas built on `TokenIssueSchema`, `TokenScopeSchema` (core). `POST` response: `{token, id, prefix, scopes, expiresAt, createdAt}`. `GET` response: array of `{id, prefix, scopes, expiresAt, revokedAt, lastUsedAt, createdAt}` — no `tokenHash`, no plaintext (requirement 2.1).

### Bearer_Auth (`apps/server/src/identity/token-auth.ts`)

```ts
interface TokenAuth { readonly tokenId: string; readonly workspaceId: string; readonly scopes: readonly TokenScope[] }

function bearerAuth(deps: { db: Database }): MiddlewareHandler;   // sets c.var.tokenAuth, never rejects
function requireScope(deps: { db: Database }): (requiredByRoute: TokenScope | null) => MiddlewareHandler; // used inside authorize
function rejectTokenShaped(): MiddlewareHandler;                   // 400 before any auth, req 9.2/9.3
function bothCredentialsRejected(): MiddlewareHandler;             // 400 when session + bearer both present, req 3.5
```

`bearerAuth` parses `Authorization: Bearer (.+)`; if the captured value does not match `TOKEN_PATTERN`, sets nothing (the request falls through as unauthenticated — `authorize` then answers 401 for any non-public route, matching requirement 3.3's "does not match the pattern" case). Otherwise hashes it and looks up by `Token_Hash` through `identityRepository` (or a dedicated `apiTokens.findByHash` on the workspace-unscoped identity repository, since the token's workspace is not known yet at lookup time — mirroring how `findLiveSession` works today). `tokenLive(row, now)` (core) and "Issuer still exists" are checked; any failure leaves `tokenAuth` unset, which `authorize` turns into 401 for non-public routes (requirement 3.3). A live match sets `tokenAuth` and triggers the first-use CAS and audit (Decision above), fire-and-forget relative to the response but awaited before `next()` so test logs are deterministic.

### Scope_Registry (`packages/core/src/identity/scopes.ts`) — already implemented

`TOKEN_SCOPES`, `TokenScopeSchema`, `TOKEN_PREFIX`, `TOKEN_PATTERN`, `TOKEN_LIKE`, `TOKEN_DISPLAY_PREFIX_LENGTH`, `TOKEN_MAX_DAYS`/`TOKEN_DEFAULT_DAYS`, `TokenIssueSchema`, `displayPrefix`, `tokenAllows`, `tokenLive`, `tokenFieldWrite`, `recordStatusAfterWrite` — read in full for this design; no changes needed. `tokenAllows` is the function `P-TOK-2` tests directly; `tokenFieldWrite`/`recordStatusAfterWrite` are what `P-TOK-3` tests directly.

### AuthZ_Matrix (`apps/server/src/authz/matrix.ts`)

Adds `token: TokenScope | null` to every existing entry and to the three new Token_Routes entries, plus `GET /api/v1/openapi.json` (`public`). Example of the four Token_Route_Map entries after the change:

```ts
"POST /api/v1/workspaces/{id}/batches": { access: "reviewer", workspace: true, token: "batches:upload" },
"GET /api/v1/workspaces/{id}/batches": { access: "reviewer", workspace: true, token: "batches:read_summary" },
"GET /api/v1/workspaces/{id}/batches/{batchId}/status": { access: "reviewer", workspace: true, token: "batches:read_summary" },
"GET /api/v1/workspaces/{id}/batches/{batchId}/report": { access: "reviewer", workspace: true, token: "batches:read_summary" },
```

### Tokens_Screen (`apps/web/src/routes/settings/tokens.tsx`)

Data: `useQuery` on `GET /tokens` (empty/loading/error/success states per design rule §6), `useMutation` on `POST /tokens` (opens a copy-once `Dialog` showing `token` once, never refetched or re-shown) and `DELETE /tokens/{id}` (confirm, then invalidate the list). Scope and expiry chosen from `TOKEN_SCOPES` / 1–90 with 30 default, mirrored from `TokenIssueSchema`. Keyboard: create/copy/revoke reachable by Tab and Enter, `Dialog` traps focus and returns it to the trigger per design rule §6. Every string an i18n key under `settings.tokens.*`. Needs a `docs/design/screens/api-tokens.md` spec (ux-designer) before build, and `ui-reviewer` pass before merge, per workflow and design rule §1.

## Data Models

- `api_tokens.last_used_at timestamptz, nullable` (requirement 11.1) — confirmed present in `packages/db/src/schema/identity.ts`; a new migration adds it if `drizzle-kit check` finds drift against the M1-02 baseline (SCHEMA claimed per the ticket for exactly this reason). No other column changes to `api_tokens`.
- No change to `audit_events`: `actorKind: "token"` already exists in `AUDIT_ACTOR_KINDS` (read in `packages/db/src/schema/audit.ts` via `ActorKindSchema`), and the new actions `token.created`, `token.used`, `token.revoked` are added to `AUDIT_ACTIONS` in `apps/server/src/audit/record.ts`, with subjects `token:<uuid>` matching the existing `SUBJECT` regex (`token` is not yet one of its kinds — the regex `^((user|invite|reset|batch|export|workspace):[0-9a-f-]{36}|login)$` must be extended to include `token`, a one-line change alongside the new actions).
- No change to `rate_limit_buckets`: keys are opaque text; `token:<id>` is a new key shape, not a schema change.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Plaintext never stored or logged (P-TOK-1)

FOR ALL generated Token_Strings and FOR ALL sequences of issuing, listing, authenticating with and revoking that token through the Token_Module, THE Token_Module SHALL satisfy: no database row, no log line and no audit event ever contains the Token_String; only its Token_Hash and its Token_Prefix (the first 8 characters) are ever persisted or displayed after the issuing response.

**Validates: Requirements 9.1, 9.3, 9.4**

- **Test**: `apps/server/test/tokens.property.test.ts`, name contains `P-TOK-1`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS` from `packages/core/test/arbitraries.ts`, at least 1000 (ticket gives no number for this property; the pure-function 1,000 floor applies since the check is in-process against captured log/row text, no per-run database round trip required for the core part — the int-test variant that does touch Postgres may use a lower `numRuns` the same way `P-rate-limit-bound` does in `security-baseline`, but the minimum stated here is the 1000 floor for the core-logic property).
- **Domain arbitrary**: `issuedTokenScenario` built on `fc.tuple` of: a `Token_String` (generated the real way, `generateTokenString()`, never `fc.string()`), a sequence of actions drawn from `fc.array(fc.constantFrom("list", "authenticate", "revoke"))`, and workspace/user ids from the shared uuid arbitrary. The property runs the real `issueToken`/`listTokens`/`bearerAuth`-equivalent lookup/`revokeToken` functions against a captured in-memory log sink and the real row shape, then scans every captured row (as JSON) and every captured log line for the generated Token_String.
- **Check**: `JSON.stringify(allCapturedRows).includes(tokenString) === false` and `allLogLines.join("\n").includes(tokenString) === false`, while `allCapturedRows` does contain `hashToken(tokenString)` and `displayPrefix(tokenString)`.
- **Planted bug**: a token row inserter that stores `tokenHash: token` (the plaintext) instead of `hashToken(token)`. The property fails on the first generated token. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real insert is restored. The permanent test `P-TOK-1: the planted bug (plaintext stored instead of hash) is caught` keeps it.

### Property 2: Scope gates every bearer request (P-TOK-2)

FOR ALL routes in the AuthZ_Matrix and FOR ALL subsets of `TOKEN_SCOPES` granted to a token, THE Bearer_Auth SHALL satisfy: a bearer request to that route is allowed only if the route's `token` entry is non-null and is a member of the granted subset; otherwise the request is refused (401 for no/invalid/expired/revoked token, 403 for a route whose `token` is null or not in the granted subset, 404 for a token whose workspace does not match the path).

**Validates: Requirements 4.3, 4.4, 4.5, 4.7**

- **Test**: `apps/server/test/tokens.property.test.ts`, name contains `P-TOK-2`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS`, at least 1000 (ticket: "fast-check over endpoints × scope subsets", no explicit count — the 1,000 floor applies since this is tested against the pure `tokenAllows` plus the in-memory matrix, no database).
- **Domain arbitrary**: `routeAndScopeSet` draws a route key from `fc.constantFrom(...Object.keys(AUTHZ_MATRIX))` (every real route, not invented strings) and a scope subset from `fc.subarray(TOKEN_SCOPES)` (zero or more, including the empty set and the full set); a separate `fc.constantFrom(...TOKEN_SCOPES)` draws the "granted but wrong" case explicitly to guarantee near-miss coverage.
- **Check**: `tokenAllows(AUTHZ_MATRIX[route].token, grantedScopes) === (AUTHZ_MATRIX[route].token !== null && grantedScopes.includes(AUTHZ_MATRIX[route].token))`, i.e. the property restates `tokenAllows`'s own contract against the real matrix data, then a second assertion drives the actual `authorize` middleware with a constructed request (test-only matrix route, following the identity design's pattern of passing an extended matrix) and checks the resulting status is in `{200, 401, 403, 404}` consistent with the table above.
- **Planted bug**: `tokenAllows` reimplemented as `granted.length > 0` (ignores which scope is required). The property fails on any route/scope-subset pair where the granted set is non-empty but lacks the required scope. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real check is restored. The permanent test `P-TOK-2: the planted bug (any non-empty scope set allowed) is caught` keeps it.

### Property 3: Token writes are external, never auto-approvable, and leave the record in review (P-TOK-3)

FOR ALL input texts, elements, field values and token ids written through `tokenFieldWrite`, and FOR ALL non-empty field sets built from such writes, THE Scope_Registry SHALL satisfy: the resulting Field carries provenance kind `external`, `isAutoApprovable` is `false` for that field under any `validatorsAgree` value, and `recordStatusAfterWrite` over a field set containing at least one such field returns `needs_review`, never `auto_approvable`.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4**

- **Test**: `packages/core/test/scopes.property.test.ts`, name contains `P-TOK-3`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS`, at least 1000 (ticket gives no number; pure-function floor applies).
- **Domain arbitrary**: reuses the shared `addressLine`-style arbitrary from `packages/core/test/arbitraries.ts` (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD, whitespace runs of 3+, tabs, no-break spaces, lengths 15/16/17, 34/35/36, 69/70/71) for the input text and value, `fc.constantFrom(...ELEMENT names)` for the element, a bounded `fc.nat` for the index, and the shared uuid arbitrary (non-empty) for `tokenId`; a second arbitrary mixes `tokenFieldWrite` results with ordinary `span`/`transform`-provenance fields (built via the existing `proposeField` test helpers) so `recordStatusAfterWrite` is exercised over heterogeneous field sets, not only all-external ones.
- **Check**: for every successful `tokenFieldWrite` result, `field.provenance.kind === "external"` and `isAutoApprovable(field, true) === false` and `isAutoApprovable(field, false) === false`; for every field set containing at least one such field (plus zero or more span/transform fields, in any mix), `recordStatusAfterWrite(fields, true) === "needs_review"` and the same with `false`.
- **Planted bug**: `isAutoApprovable` modified to `return field.provenance.kind === "external" ? validatorsAgree : ...` (treats `external` like `span`/`transform`). The property fails on any token-written field with `validatorsAgree: true`. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real switch statement is restored. The permanent test `P-TOK-3: the planted bug (external treated as auto-approvable when validators agree) is caught` keeps it.

### Reflection on property coverage

`P-TOK-1`, `P-TOK-2` and `P-TOK-3` are the ticket's own IDs (kept verbatim) and each validates a distinct mechanism (storage/logging, scope gating, provenance-on-write) with no overlap; none subsumes another. A fourth candidate property — "token format round trip" (`generateTokenString` then `TOKEN_PATTERN.test` then `hashToken` is stable) — is folded into the example-based unit tests below rather than given its own property ID: the requirements (1.2, 1.8) describe a fixed format check and a storage fact, not a round trip between an encoder and a decoder (there is no `decodeToken`; `hashToken` is one-way), so it does not meet the bar of a distinct universal property and would be redundant with `P-TOK-1`'s coverage of what gets stored. Requirement 9.2 (reject token-shaped strings in query/body) is tested as an edge case (fixed fixtures: token in query, in JSON body, in form body, in multipart — excluded) rather than as a property, since the interesting variation is input *shape* (where the string sits), not a value that benefits from 1,000 random generations.

## Error Handling

| Condition | Status | Body |
|---|---|---|
| Malformed bearer value (no `Bearer` scheme or fails `TOKEN_PATTERN`) | 401 | Problem_Response |
| Bearer value matches no `Token_Hash`, or token expired, or revoked, or Issuer deleted | 401 | Problem_Response |
| Both `Authorization: Bearer` and Session_Cookie present | 400 | Problem_Response |
| Token-shaped string in query string or request body | 400 | Problem_Response (checked before authentication; value never logged) |
| Bearer request to a route with `token: null` | 403 | Problem_Response |
| Bearer request to a route whose required scope is not granted | 403 | Problem_Response |
| Token's workspace does not match the path workspace id | 404 | Problem_Response |
| `tokenId` in `DELETE` does not belong to the path workspace | 404 | Problem_Response |
| `scopes` empty or contains a value outside `TOKEN_SCOPES` | 400 | Problem_Response |
| `expiresInDays` outside 1–90 | 400 | Problem_Response |
| Token or upload rate limit exceeded (key `token:<id>`) | 429 | Problem_Response + `Retry-After` |
| Rate limiter database error | 503 | Problem_Response (fail closed, existing behavior) |
| `GET /openapi.json` always | 200 | the document, no auth |
| Live document drifts from `openapi.snapshot.json` | n/a | `Contract_Test` fails (CI-time, not runtime) |

Every Problem_Response follows the existing `problem(c, status)` helper (RFC 9457), unchanged shape from `security-baseline`/`identity`.

## Testing Strategy

**Unit, in `packages/core`**: `scopes.test.ts` for `displayPrefix`, `tokenLive` boundary (exactly at `expiresAt`), `TokenIssueSchema` validation (duplicate scopes, empty array, out-of-range `expiresInDays`, default 30), and `scopes.property.test.ts` for `P-TOK-3`.

**Unit/property, in `apps/server`**: `tokens.property.test.ts` for `P-TOK-1` and `P-TOK-2`. `tokens.int.test.ts` on real Postgres: issue → 201 with plaintext once; list omits hash/plaintext; revoke → 204 then next bearer request → 401 (requirement 5.1, "within one request"); expired token → 401 (requirement 5.2); no validity cache across two sequential requests after revocation (requirement 5.3, checked by revoking between two requests with no server restart); foreign workspace in path → 404 for both token and tokenId; both credentials present → 400; token-shaped string in query, JSON body, urlencoded body → 400 before auth, and absent from a grep of the test's own captured log output (requirement 9.4); first-use-per-day audit event exactly once under concurrent requests (`Promise.all` of N requests, assert exactly one `token.used` row for the day); `batch.uploaded` carries `actorKind: "token"` when uploaded via bearer.

**Integration, authZ matrix**: `authz-matrix.int.test.ts` (extended from `identity`) gains the `token` column coverage: every route in the OpenAPI document × every scope subset × tokens from a foreign workspace in the path, in the query, and in body id arrays, asserting the route answers only 401, 403 or 404 when the token should not be permitted (requirement 4.6, 4.7), and fails the suite if any route has no `token` entry.

**Contract**: `openapi.contract.test.ts` — live document declares `openapi: "3.1.x"`; every operation has `operationId`; every operation has a `4xx`/`default` response with `application/problem+json`; live document deep-equals `openapi.snapshot.json`; a reverted/edited snapshot makes the test fail (planted drift, not a property — this is a fixed structural check over one document, not a value that benefits from randomized input).

**Secret scanning**: example-based, not PBT — `scripts/check-no-secrets.sh` and `.gitleaks.toml` gain the `4x35_[A-Za-z0-9]{32}` pattern; a test (or the ticket's validation gate script) plants a token-shaped string in a temp file outside the repo and asserts gitleaks reports a finding.

**Web**: `apps/web` test for the Tokens_Screen's five states (empty, loading, error, success showing the copy-once dialog, and the keyboard-only create/copy/revoke path) plus `ui-reviewer` and `axe` per design rule §6 — example/snapshot-based, not PBT (UI rendering is explicitly out of scope for property-based testing per the workflow's PBT applicability rules).

All three correctness properties (`P-TOK-1`, `P-TOK-2`, `P-TOK-3`) use fast-check 4.10.2, `numRuns` at least 1000 (the ticket names no larger number for these three; `NUM_RUNS` from `packages/core/test/arbitraries.ts` already enforces this floor), domain arbitraries built from real token-generation code and the real matrix/scope tables (never bare `fc.string()`), and each records a planted-bug counterexample and seed in `docs/kiro-usage.md` before the real implementation is restored, per the specs steering rule.

## As-built notes (M3-01)

- **Files.** The routes live in `tokens.ts` (the ticket's deliverable path), not a separate `token-routes.ts`. `packages/core/src/identity/scopes.ts` (scopes, token shape, `tokenAllows`, `tokenLive`,
  `tokenFieldWrite`, `recordStatusAfterWrite`); `apps/server/src/identity/tokens.ts` (token bytes,
  hash, issue/revoke, routes); `apps/server/src/identity/token-auth.ts` (bearer lookup, first-use
  audit, query/body guard); `apps/server/src/authz/{matrix,enforce}.ts` (the `token` column and the
  bearer branch); `apps/server/src/openapi.ts` (document + `GET /api/v1/openapi.json`).
- **Schema failures answer 400**, not 422: the app's `defaultHook` answers every body that fails its
  schema with the same 400 problem.
- **Revoke is idempotent.** Revoking an already revoked token answers 204 and writes no second
  `token.revoked`; a token id of another workspace answers 404.
- **Bearer on every route class.** The bearer branch runs before the public shortcut, so a bearer on
  a public route (`/healthz`, `/api/v1/openapi.json`, sign-in) also answers 403 (its `token` is null).
  A non-bearer `Authorization` header is treated as a malformed token (401).
- **Token uploads** keep `batches.created_by` (NOT NULL, a user) = the token's issuer; the audit actor
  is the token. A token whose issuer was deleted (`created_by` null) answers 401.
- **POST /tokens is out of the idempotency store** (its 201 carries the plaintext); the response has
  `Cache-Control: no-store`.
- **Body guard** reads JSON, urlencoded and `text/*` bodies into Hono's body cache (as bytes, so the
  route reads the same bytes); multipart file content is data and is not scanned.
- **P-TOK-2** runs three ways: pure over the scope rule (`packages/core/test/scopes.property.test.ts`),
  over the real matrix × all 16 subsets (`apps/server/test/tokens.property.test.ts`), and over real
  bearer requests on Postgres (`tokens.int.test.ts`, 200 runs; the token column of
  `authz-matrix.int.test.ts`, every route × the 15 non-empty sets).
- **P-TOK-3** is proven on the pure core write path. No `records:*` route exists until the review API
  (M2-17) lands; that ticket maps its routes in the matrix (the matrix test fails until it does) and
  calls `tokenFieldWrite` for token edits.
- **Screen.** `apps/web/src/routes/settings/tokens.tsx` per `docs/design/screens/api-tokens.md`;
  e2e and design-review captures in `apps/web/e2e/thin-slice-api-tokens.spec.ts`.
