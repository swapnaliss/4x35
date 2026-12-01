# Implementation Plan: API tokens and published OpenAPI contract (M3-01)

## Overview

Ticket M3-01 adds workspace-scoped bearer tokens beside the session cookie, publishes the generated OpenAPI 3.1 document with a committed snapshot and a contract test, and adds an owner-only Tokens_Screen. The pure scope logic already exists in `packages/core/src/identity/scopes.ts`; these tasks wire it into `apps/server` and `apps/web`.

Rules that apply to every property task (P-TOK-1, P-TOK-2, P-TOK-3):
- Use fast-check 4.10.2 with `NUM_RUNS` from `packages/core/test/arbitraries.ts` (at least 1000). Use domain arbitraries, never bare `fc.string()`.
- Planted-bug requirement: the task first adds a deliberately wrong implementation, runs the property, and records the counterexample and seed in `docs/kiro-usage.md`. It then restores the real code and keeps the permanent test `P-TOK-n: the planted bug (...) is caught`.
- The property test name contains the property ID.

`packages/db/src/schema/*` and `drizzle/` are hot files: run task 2 alone, one ticket at a time.

## Tasks

- [ ] 1. Extend audit actions and subjects for tokens (M3-01)
  - In `apps/server/src/audit/record.ts` add `token.created`, `token.used` and `token.revoked` to `AUDIT_ACTIONS`.
  - Extend the `SUBJECT` regex with the `token` kind so `token:<uuid>` is accepted.
  - Add a unit test that the three actions and `token:<uuid>` subjects are accepted and a malformed token subject is rejected.
  - _Requirements: R8.1, R8.2, R8.3_

- [ ] 2. Schema check and conditional migration (M3-01)
  - [ ] 2.1 Run `drizzle-kit check` against `packages/db/src/schema/identity.ts` and record whether `api_tokens.last_used_at` shows drift
    - Do not write a migration in this step. The design states the column is already in the schema source and a migration is needed only if the check shows drift.
    - _Requirements: R11.1, R11.3_
  - [ ] 2.2 Generate the `last_used_at` migration only if 2.1 shows drift
    - If 2.1 shows no drift, make no change and note "no drift" in the task log.
    - If it shows drift, add one drizzle migration that adds `api_tokens.last_used_at timestamptz` (nullable), apply it after the existing chain with no error, and re-run `drizzle-kit check` to confirm no drift.
    - _Requirements: R11.1, R11.2, R11.3_

- [ ] 3. Implement Token_Service (M3-01)
  - [ ] 3.1 Create `apps/server/src/identity/tokens.ts`
    - Implement `generateTokenString` (`4x35_` plus base62 of 32 `node:crypto` random bytes, left-padded to 43 characters), `hashToken` (SHA-256 lower-case hex), `issueToken`, `listTokens` and `revokeToken`.
    - Insert only `prefix` and `tokenHash` through the workspace-scoped repository. Return the Token_String only from `issueToken`. Make `listTokens` omit the hash.
    - Write `token.created` and `token.revoked` with `recordAudit` (actor kind `session`, subject `token:<uuid>`, no token or hash in the data) in the same transaction as the insert or revoke. `revokeToken` returns false for a foreign or unknown `tokenId`.
    - Add unit tests for the format `^4x35_[A-Za-z0-9]{43}$`, the 8-character prefix and the hash.
    - _Requirements: R1.1, R1.2, R1.7, R1.8, R2.1, R2.2, R2.4, R2.5, R8.1, R8.2, R8.6_
  - [ ] 3.2 Write property test P-TOK-1 in `apps/server/test/tokens.property.test.ts`
    - **Property 1: Plaintext never stored or logged (P-TOK-1)**
    - **Validates: P-TOK-1**
    - Use the `issuedTokenScenario` arbitrary (real `generateTokenString`, action sequences of list, authenticate and revoke, shared uuid arbitrary). Scan every captured row, log line and audit event for the Token_String.
    - Planted bug: an inserter that stores the plaintext in `tokenHash`. Record the counterexample and seed in `docs/kiro-usage.md`, restore `hashToken`, and keep `P-TOK-1: the planted bug (plaintext stored instead of hash) is caught`.
    - _Requirements: R9.1, R9.3, R9.4_

- [ ] 4. Add the `token` column to the AuthZ_Matrix and branch `authorize` (M3-01)
  - [ ] 4.1 Add `token: TokenScope | null` to `RouteClass` and every entry in `apps/server/src/authz/matrix.ts`
    - Set `batches:upload` on batch upload and `batches:read_summary` on batch list, status and report. Set `null` on every public, session, owner and reviewer route.
    - Add the three Token_Routes as `owner`, `workspace: true`, `token: null`, and `GET /api/v1/openapi.json` as `public`, `workspace: false`, `token: null`.
    - Add the `inconsistentEntries` rule that `token !== null` implies `workspace === true`, with a unit test.
    - _Requirements: R2.3, R4.1, R4.2, R12.4_
  - [ ] 4.2 Extend `authorize` to branch on the credential that answered
    - When `tokenAuth` is set and `userId` is not: respond 403 if the route's `token` is null, 403 if the scope is not granted (use `tokenAllows`), 404 if the token's workspace differs from the path workspace, otherwise set `workspaceId` and `actorKind: "token"` and skip role checks.
    - Respond 401 for a non-public route when no valid credential is present. Keep the session path unchanged. Make the Csrf_Guard skip token-authenticated requests.
    - _Requirements: R3.4, R3.6, R3.7, R4.3, R4.4, R4.5_

- [ ] 5. Implement Bearer_Auth and per-token rate limits (M3-01)
  - [ ] 5.1 Create `apps/server/src/identity/token-auth.ts`
    - Implement `bearerAuth` (parse `Authorization: Bearer`, match `TOKEN_PATTERN`, look up by `Token_Hash` on every request with no cache, check `tokenLive` and that the Issuer exists, set `tokenAuth` and `actorKind: "token"`, never reject).
    - Implement the first-use compare-and-set (`UPDATE api_tokens SET last_used_at ... RETURNING id`) and write `token.used` only when a row is returned.
    - Implement `rejectTokenShaped` (400 for `TOKEN_LIKE` in the query string or in JSON, urlencoded or text bodies, multipart not scanned, matched value never logged) and `bothCredentialsRejected` (400 when a bearer header and a Session_Cookie are both present).
    - _Requirements: R3.1, R3.2, R3.3, R3.5, R3.7, R5.1, R5.2, R5.3, R8.3, R8.4, R8.6, R9.2, R9.3_
  - [ ] 5.2 Key the Rate_Limiter by token in `apps/server/src/security/rate-limit.ts`
    - Make `apiRateLimit` and `uploadRateLimit` use `token:<tokenId>` when `tokenAuth` is set, with the existing `LIMITS.api` (300 per minute) and `LIMITS.upload` (10 per minute). Respond 429 with `Retry-After` when exceeded.
    - Write `batch.uploaded` with `actorKind` taken from `c.var.actorKind` in the upload route.
    - _Requirements: R7.1, R7.2, R7.3, R8.5_
  - [ ] 5.3 Write property test P-TOK-2 in `apps/server/test/tokens.property.test.ts`
    - **Property 2: Scope gates every bearer request (P-TOK-2)**
    - **Validates: P-TOK-2**
    - Use the `routeAndScopeSet` arbitrary (`fc.constantFrom(...Object.keys(AUTHZ_MATRIX))`, `fc.subarray(TOKEN_SCOPES)`, plus an explicit granted-but-wrong case). Assert the `tokenAllows` result and the status returned by `authorize`.
    - Planted bug: `tokenAllows` returns `granted.length > 0`. Record the counterexample and seed in `docs/kiro-usage.md`, restore the real check, and keep `P-TOK-2: the planted bug (any non-empty scope set allowed) is caught`.
    - _Requirements: R4.3, R4.4, R4.5, R4.7_

- [ ] 6. Implement Token_Routes and wire middleware order (M3-01)
  - [ ] 6.1 Create `apps/server/src/identity/token-routes.ts` with `@hono/zod-openapi`
    - Register `POST`, `GET` and `DELETE` under `/api/v1/workspaces/{id}/tokens`. Validate bodies with `TokenIssueSchema`: 400 for empty or unknown scopes and for `expiresInDays` outside 1 to 90, default 30. Respond 201, 200 (no hash, no plaintext) and 204, and 404 for a foreign `tokenId`.
    - Give each operation an `operationId` and a `application/problem+json` error response.
    - _Requirements: R1.1, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R12.2, R12.3_
  - [ ] 6.2 Wire the middleware chain and routes in the server app
    - Order: `requestLogging`, `rejectTokenShaped`, `session`, `bearerAuth`, `bothCredentialsRejected`, `authorize`, `workspaceContext`, `requireRole`, idempotency, routes. Mount Token_Routes.
    - _Requirements: R3.1, R3.5, R9.2_

- [ ] 7. Token write provenance (M3-01)
  - [ ] 7.1 Write property test P-TOK-3 in `packages/core/test/scopes.property.test.ts`
    - **Property 3: Token writes are external, never auto-approvable, and leave the record in review (P-TOK-3)**
    - **Validates: P-TOK-3**
    - Use the shared `addressLine` arbitrary (CJK, Devanagari, Arabic, Cyrillic, diacritics, NFC and NFD, whitespace runs of 3 or more, tabs, no-break spaces, lengths 15/16/17, 34/35/36, 69/70/71) and mixed field sets with `span` and `transform` fields.
    - Planted bug: `isAutoApprovable` treats `external` like `span` when validators agree. Record the counterexample and seed in `docs/kiro-usage.md`, restore the real switch, and keep `P-TOK-3: the planted bug (external treated as auto-approvable when validators agree) is caught`.
    - Add a unit test that no `records:approve` scope exists in `TOKEN_SCOPES`.
    - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5_

- [ ] 8. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Publish the OpenAPI contract (M3-01)
  - [ ] 9.1 Serve `GET /api/v1/openapi.json`
    - Serve the `@hono/zod-openapi` document with `openapi: "3.1.0"`, no authentication.
    - Add an `operationId` and an `application/problem+json` error response to every registered route, not only the token routes.
    - _Requirements: R12.1, R12.2, R12.3, R12.4_
  - [ ] 9.2 Generate and commit `apps/server/openapi.snapshot.json` from the live document
    - _Requirements: R12.5_
  - [ ] 9.3 Write `apps/server/test/openapi.contract.test.ts`
    - Assert `3.1.x`, an `operationId` per operation, a `application/problem+json` error response per operation, and deep equality with the snapshot.
    - Show the test fails when the snapshot is edited, and passes again after the snapshot is updated to match.
    - _Requirements: R12.1, R12.2, R12.3, R12.6, R12.7_

- [ ] 10. Secret scan updates (M3-01)
  - [ ] 10.1 Add the pattern `4x35_[A-Za-z0-9]{32}` to `scripts/check-no-secrets.sh` and `.gitleaks.toml`
    - Check that the pattern does not flag existing fixtures. Update `.gitleaksignore` only for synthetic test fixtures that need it.
    - _Requirements: R10.1_
  - [ ] 10.2 Add a test that plants a Token_Shaped_String in a temporary file outside the repository and asserts gitleaks reports a finding
    - _Requirements: R10.2_

- [ ] 11. Tokens settings screen (M3-01)
  - [ ] 11.1 Produce `docs/design/screens/api-tokens.md` with the `ux-designer` agent
    - The screen doc must exist before the screen is built. No `api-tokens.md` exists today. Follow the conventions of `docs/design/screens/workspace-admin.md`.
    - _Requirements: R13.1, R13.3, R13.5_
  - [ ] 11.2 Build `apps/web/src/routes/settings/tokens.tsx` to the screen doc from 11.1
    - Create (scopes from `TOKEN_SCOPES`, expiry 1 to 90 with 30 default), list and revoke with confirmation. Show the Token_String once in a copy-once dialog and never refetch it.
    - Implement empty, loading, error and success states. Take every string from `settings.tokens.*` keys in `apps/web/src/i18n/en.json`. Make create, copy and revoke work by keyboard with focus trapped in the dialog and returned to the trigger.
    - _Requirements: R13.1, R13.2, R13.3, R13.4, R13.5_
  - [ ] 11.3 Write web tests for the Tokens_Screen
    - Cover the empty, loading, error and success states, the copy-once dialog, the keyboard-only create, copy and revoke path, and an axe run with no WCAG 2.2 AA violations.
    - _Requirements: R13.2, R13.3, R13.5, R13.6_
  - [ ] 11.4 Run the `ui-reviewer` review on the Tokens_Screen and fix its findings
    - _Requirements: R13.7_

- [ ] 12. Integration tests (M3-01)
  - [ ] 12.1 Write `apps/server/test/tokens.int.test.ts` on real Postgres
    - Cover issue (201, plaintext once), list without hash, revoke (204) then 401 on the next bearer request, expiry 401, no validity cache, foreign workspace 404 for path and `tokenId`, both credentials 400, token-shaped string in query, JSON and urlencoded body 400 with the value absent from captured logs, one `token.used` row under concurrent `Promise.all` requests, `batch.uploaded` with actor kind `token`, 429 with `Retry-After`, and the 400 schema cases.
    - _Requirements: R1.1, R1.4, R1.6, R2.1, R2.2, R2.4, R3.3, R3.4, R3.5, R3.6, R5.1, R5.2, R5.3, R7.3, R8.1, R8.2, R8.3, R8.4, R8.5, R9.2, R9.3, R9.4_
  - [ ] 12.2 Extend `apps/server/test/authz-matrix.int.test.ts` with the `token` column
    - Cover every route of the OpenAPI_Document, fail if a route has no `token` entry, and run each route with a token for every scope set and with Foreign_Workspace_Ids in the path, query and body arrays, requiring 401, 403 or 404 when the token is not permitted.
    - _Requirements: R4.1, R4.6, R4.7_

- [ ] 13. Record the Kiro usage row (M3-01)
  - Add the M3-01 row to `docs/kiro-usage.md` (date, ticket, surface, what ran, Kiro version, credits from `/usage` before and after).
  - Confirm it holds the three planted-bug counterexamples and seeds from tasks 3.2, 5.3 and 7.1.
  - Confirm `.kiro/specs/api-tokens/` holds `requirements.md`, `design.md` and `tasks.md`.
  - _Requirements: R14.1, R14.2_

- [ ] 14. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Property tasks are not marked optional: the specs steering requires each property to be tested and shown to catch a planted bug.
- Task 2.2 is conditional on the 2.1 result, as the design states.
- Task 11.2 must not start before 11.1 has produced the screen doc.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2.1"] },
    { "id": 1, "tasks": ["2.2", "3.1", "4.1", "5.1", "7.1"] },
    { "id": 2, "tasks": ["3.2", "4.2", "5.2", "6.1"] },
    { "id": 3, "tasks": ["5.3", "6.2"] },
    { "id": 4, "tasks": ["8"] },
    { "id": 5, "tasks": ["9.1", "10.1", "11.1"] },
    { "id": 6, "tasks": ["9.2", "10.2", "11.2"] },
    { "id": 7, "tasks": ["9.3", "11.3"] },
    { "id": 8, "tasks": ["11.4", "12.1", "12.2"] },
    { "id": 9, "tasks": ["13"] },
    { "id": 10, "tasks": ["14"] }
  ]
}
```
