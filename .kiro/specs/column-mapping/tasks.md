`column-mapping` extends the parent spec [`ingest`](../ingest/requirements.md) for the CSV and XLSX formats ([`ingest-csv`](../ingest-csv/requirements.md), [`ingest-xlsx`](../ingest-xlsx/requirements.md)). `ingest` stays the parent spec for upload, dedup and the parse job. `column-mapping` owns detection, the mapping API and the mapping screen.

# Implementation Plan: column-mapping

## Overview

Ticket M2-05 adds column-role detection, the `GET`/`PUT` mapping endpoints, the upload `mapping` option that holds the parse job until a person confirms, and the mapping screen. It proves P-MAP-1 and P-MAP-2 with fast-check (at least 300 runs). Language: TypeScript 6.0.x, strict, ESM, no `any`.

Much of this exists in the working tree already (the as-built notes in `design.md` are out of date on the server side). Tasks marked verify/complete read the existing file first and change only what is missing. Do not recreate these files:
- `apps/server/src/modules/ingest/mapping/{aliases,detect,confirm,columns,packs,routes,index}.ts`, `detect.test.ts` and `mapping.property.test.ts`.
- `fixtures/ingest/mapping/{german-headers.csv,unnamed-address.csv}`.
- The `mapping` field in `apps/server/src/ingest/{routes,upload}.ts`, `BatchSchema.mapping` in `apps/server/src/batches/schema.ts`, the `batch.mapping_confirmed` action in `apps/server/src/audit/record.ts`, the two mapping entries in `apps/server/src/authz/matrix.ts`, the PUT branch in `apps/server/src/middleware/idempotency.ts`, and `columnsFor`/`parseEntry` use in `parse-csv.job.ts` and `parse-xlsx.job.ts`. These are uncommitted edits: confirm each against `design.md` before relying on it.
- `registerMappingRoutes` is already called in `apps/server/src/product.ts`.

Still to build: `confirm.test.ts`, `columns.test.ts`, the mapping integration test, the contract test for the two routes, the authz matrix test cases, everything under `apps/web/src/features/mapping/`, the web route and router entry, and `apps/web/e2e/column-mapping.spec.ts` (the ticket writes `e2e/column-mapping.spec.ts`; the repo's Playwright specs live in `apps/web/e2e/`, so the file goes there).

Hot files (coordinate, one ticket at a time): `package-lock.json` and `apps/server/package.json` are touched only by task 2.1, which adds `@4x35/rulepacks` as a workspace dependency of `apps/server`; no relative import of `packages/rulepacks` is allowed as a workaround. `packages/db/src/schema/*` and `drizzle/` are not touched: `batches.column_map` is already nullable jsonb (R11.5). If a task finds it needs a schema change, stop and coordinate. `packages/core/src/provenance.ts`, `packages/rulepacks/schema.ts`, `render.yaml` and `.github/workflows/*` are not touched. `packages/db/src/repo/workspace.ts` shows as modified in the working tree: task 8.3 only reads batches through it and edits it only if a repository method is missing.

Mapping adds no value to any record: it only chooses which source column feeds which structuring input (never-invent). No task writes a value that is not read from the input.

Tasks that edit the same file sit in different waves.

## Tasks

- [x] 1. Spec committed and format-valid (M2-05)
  - [x] 1.1 Validate and commit the spec
    - Files: `.kiro/specs/column-mapping/{requirements.md,design.md,tasks.md,.config.kiro}`
    - Run `validate_spec_format` on `requirements.md`, `design.md` and `tasks.md` and fix every error
    - Update the as-built notes in `design.md`: `routes.ts`, `packs.ts` and the upload, schema, audit, matrix and idempotency edits exist in the working tree
    - Proof: `validate_spec_format` reports no errors on all three documents
    - _Requirements: R22.1_

- [x] 2. Workspace dependency on `@4x35/rulepacks` (M2-05)
  - [x] 2.1 Declare `@4x35/rulepacks` in `apps/server` (coordinated: `package-lock.json` is a hot file)
    - Files: `apps/server/package.json`, `apps/server/tsconfig.json` (project reference), `package-lock.json`; test `apps/server/test/rulepacks-dep.test.ts`
    - Check `apps/server/package.json` for `@4x35/rulepacks` and the `tsconfig.json` reference; add what is missing as a workspace dependency, then run `npm install` and keep only the lockfile lines for this workspace link
    - Confirm `packs.ts` imports `listPacks` and `loadPack` from `@4x35/rulepacks` and uses no relative path into `packages/rulepacks`
    - Proof: `rulepacks-dep.test.ts` reads `apps/server/package.json` and asserts the dependency, and scans `apps/server/src/modules/ingest/mapping/` for a relative `packages/rulepacks` import; `npx tsc -b` passes
    - _Requirements: R6.3, R6.4_

- [x] 3. Pure modules verified (M2-05)
  - [x] 3.1 Verify and complete `aliases.ts`, `detect.ts`, `confirm.ts`, `columns.ts` and `index.ts`
    - Files: `apps/server/src/modules/ingest/mapping/{aliases,detect,confirm,columns,index}.ts`
    - Check each against the Components section of `design.md`: `TARGET_ROLES` with `ignore`, the closed alias table for the seven languages, `SAMPLE_ROWS = 50`, `SHAPE_SHARE = 0.8`, signal order header, IBAN mod-97, ISO 3166 alpha-2, blank-header position, `ignore`; `validateMap` reasons; `storedMap`, `mappingState`, `assignmentsOf`, `extractionMap` (drops `iban` and `account`); `columnsFor` and `parseEntry`
    - Fix gaps in place; add no alias at run time and no third column-resolution path
    - Proof: `npx vitest run apps/server/src/modules/ingest/mapping/detect.test.ts` passes
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R2.1, R2.2, R2.3, R3.1, R3.2, R3.3, R3.4, R4.1, R4.3, R4.4, R5.1, R5.2, R5.3, R5.4, R5.5, R10.2, R10.3, R10.4_

  - [x] 3.2 Confirm the purity scan covers the mapping directory
    - Files: `apps/server/test/purity.test.ts` (extend only if it does not already scan `src/modules/ingest/mapping/`)
    - `detect.ts`, `aliases.ts`, `confirm.ts` and `columns.ts` import no DB, framework, SDK or Node I/O module; only `@4x35/core` and files of the same directory
    - Proof: the purity test fails when a file in the directory imports `pg`, `hono` or `node:fs` (run once with a temporary import, then remove it)
    - _Requirements: R1.6, R5.7, R22.4_

- [x] 4. Unit tests for the validator and the parse entry (M2-05)
  - [x] 4.1 Write `apps/server/src/modules/ingest/mapping/confirm.test.ts`
    - One example per `MapProblem`: `column_twice`, `role_twice`, `address_order`, `no_address`, `column_unknown`; four address lines on four columns in order give `ok`
    - `storedMap` exact shape (`@mapping: confirmed`, `@sheet`, role keys only, `ignore` dropped); `mappingState` for null, `pending`, `confirmed` and an unrecognised value (falls back to `auto`); `assignmentsOf` drops a key whose Column_Key no longer matches the table; `extractionMap` never holds `iban` or `account`
    - Proof: `npx vitest run apps/server/src/modules/ingest/mapping/confirm.test.ts`
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R9.2, R10.4, R11.4_

  - [x] 4.2 Write `apps/server/src/modules/ingest/mapping/columns.test.ts`
    - `columnsFor` on a confirmed map substitutes `columnKeys(headers)` for headers; on null and on `{"@mapping":"pending"}` falls back to `defaultColumnMap`; `sheetOf` reads `@sheet`
    - `parseEntry` for every reachable `(status, mappingState)` pair: `start` for an unmapped `uploaded` batch, `continue` for a confirmed `parsing` batch, `skip` for a pending batch and for any batch past `parsing`
    - Proof: `npx vitest run apps/server/src/modules/ingest/mapping/columns.test.ts`
    - _Requirements: R10.1, R10.2, R10.3, R11.1, R11.2_

- [x] 5. Fixture detection (M2-05)
  - [x] 5.1 Verify and extend `detect.test.ts` over every fixture
    - Files: `apps/server/src/modules/ingest/mapping/detect.test.ts`, `fixtures/ingest/mapping/*`
    - Expected Roles for every CSV fixture of M2-01 and every XLSX fixture of M2-02 (read the headers and first 50 rows through `@4x35/formats`, not by hand-copied arrays); the German-header fixture gives `name`, `street`, `postcode`, `town`, `country` with `high`; the unnamed-address fixture gives `addressLine1` to `addressLine4` with `low` and `mapping.reason.position`
    - Add the cases that the existing file lacks: IBAN column under an `account` header becomes `iban` (3.2), under a `name` header stays `name` (3.4), a country-code column gets `medium`, a later column wanting a held Role gets `ignore`/`taken`, a column with no signal gets `ignore`/`noMatch`, a header with no digit takes the next free line
    - Fixtures hold fictional names and addresses only
    - Proof: `npx vitest run apps/server/src/modules/ingest/mapping/detect.test.ts`
    - _Requirements: R2.4, R2.5, R3.2, R3.3, R3.4, R4.1, R4.2, R4.3, R4.4, R19.1, R19.2, R19.3_

- [x] 6. Property tests P-MAP-1 and P-MAP-2 (M2-05)
  - [x] 6.1 Verify P-MAP-1 in `apps/server/src/modules/ingest/mapping/mapping.property.test.ts` and record its planted bug
    - **Property 1: Detection is deterministic and reads only the sample (P-MAP-1)**
    - **Validates: P-MAP-1**
    - Check the test name contains `P1` and `P-MAP-1`, `numRuns` is at least 300, the comment tag is `**Feature: column-mapping, Property 1: ...**`, and the arbitraries are the domain ones of `design.md` (seven languages, blank and duplicate headers, whitespace runs of 3 or more, tabs, non-breaking spaces, NFC and NFD, CJK, Devanagari, Arabic, Cyrillic, accented Latin; tables of 1 to 8 columns with more than 50 rows); no bare `fc.string()`
    - Plant the bug from the `design.md` table (`detectColumns` reads `rows` instead of `rows.slice(0, SAMPLE_ROWS)`), run the test, copy the counterexample and seed (`20261205`) from the fast-check output into the `design.md` table and `docs/kiro-usage.md`, then restore `detect.ts` and confirm the test passes and `git diff` shows no change to `detect.ts`
    - Proof: `npx vitest run apps/server/src/modules/ingest/mapping/mapping.property.test.ts -t P-MAP-1` fails on the planted bug and passes on the real code
    - _Requirements: R18.1, R18.4, R18.5, R18.6_

  - [x] 6.2 Verify P-MAP-2 in `apps/server/src/modules/ingest/mapping/mapping.property.test.ts` and record its planted bug
    - **Property 2: A valid map has no duplicate column, no duplicate role and ordered address lines (P-MAP-2)**
    - **Validates: P-MAP-2**
    - Check the test name contains `P2` and `P-MAP-2`, `numRuns` is at least 300, the comment tag is `**Feature: column-mapping, Property 2: ...**`; it covers both halves: `validateMap` accepts only a map with each column at most once, each non-`ignore` Role at most once and address lines `1..k` with no gap, and every `detectColumns` output passes `validateMap` except `mapping.no_address`
    - Plant the bug from the `design.md` table (address-order check counts the address roles held instead of using the highest numbered one, so `addressLine1` plus `addressLine3` passes), run the test, copy the counterexample and seed (`20261205`) into the `design.md` table and `docs/kiro-usage.md`, then restore `confirm.ts` and confirm the test passes with no diff to `confirm.ts`
    - Proof: `npx vitest run apps/server/src/modules/ingest/mapping/mapping.property.test.ts -t P-MAP-2` fails on the planted bug and passes on the real code
    - _Requirements: R18.2, R18.3, R18.4, R18.5, R18.6, R5.3_

- [x] 7. Checkpoint - pure modules and properties
  - Run `npx vitest run apps/server/src/modules/ingest/mapping`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R18.1, R18.2, R18.3_

- [x] 8. Mapping API (M2-05)
  - [x] 8.1 Verify and complete `packs.ts`
    - Files: `apps/server/src/modules/ingest/mapping/packs.ts`; test `apps/server/src/modules/ingest/mapping/packs.test.ts`
    - Return `core-minimal@0.1.0` from `CORE_MINIMAL` plus every pack from `listPacks()`, each loaded with `loadPack`, with `id`, `version`, `title`, `sources`, `effective_from` and the forms allowed per message version; a pack added by M2-07..09 appears with no code change
    - Proof: `packs.test.ts` asserts core-minimal is listed, every listed pack has all six fields, and the list equals `listPacks()` plus core-minimal
    - _Requirements: R6.3, R6.4_

  - [x] 8.2 Verify and complete `Mapping_Get` in `routes.ts`
    - Files: `apps/server/src/modules/ingest/mapping/routes.ts`
    - Workspace-scoped Batch_Repository load; 404 for an absent batch or another workspace's; preview parse in the Parse_Worker (check mode), never on the event loop; `headers`, 5 sample rows, `suggestions` from `detectColumns` over at most 50 rows, `stored` via `assignmentsOf` when `confirmed`, `sheets` and `sheet` for XLSX, a `sheet` query parameter re-runs the check, an unknown sheet gives 422 `mapping.sheet_unknown`, `packs` from task 8.1; no refusal for a non-`uploaded` batch
    - Describe the route in the zod-openapi document with `MappingGetResponse`
    - Proof: `mapping.test.ts` (task 12.1) reads a pending CSV, a pending two-sheet XLSX with and without `?sheet=`, and a confirmed batch
    - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R12.3, R12.5_

  - [x] 8.3 Verify and complete `Mapping_Put` in `routes.ts`
    - Files: `apps/server/src/modules/ingest/mapping/routes.ts`; `packages/db/src/repo/workspace.ts` only if a batch-by-key lookup is missing
    - Order of checks, all before the transaction: zod body (400), format `pain001`/`mt101` (409), state not `uploaded` (409), `validateMap` (422 with `reason`), pack and version (422 `mapping.pack_unknown`), form (422 `mapping.form_not_allowed`), XLSX sheet (422 `mapping.sheet_unknown`), dedup key `(sha256, pack id, pack version, form)` held by another batch (409 with `batchId`)
    - One transaction: `storedMap` into `batches.column_map`, set pack id, pack version and form, `uploaded` to `parsing`, `recordAudit` `batch.mapping_confirmed`, write `BatchUploaded`, `enqueueInTx` of `PARSE_CSV_JOB` or `PARSE_XLSX_JOB` keyed (batch, pack, parse, 0); no slow work in the request
    - Every 4xx leaves the batch, the Stored_Map and the queue unchanged; `requireRole("reviewer")`, CSRF and session as the other state-changing routes; problem+json via `problem()`
    - Proof: `mapping.test.ts` (task 12.1) and the contract test (task 11.1)
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R8.1, R8.2, R8.3, R8.4, R9.1, R9.2, R9.3, R9.4, R9.6, R12.1, R12.2, R12.3, R12.4, R12.5_

  - [x] 9.1 Verify the PUT branch of the idempotency middleware
    - Files: `apps/server/src/middleware/idempotency.ts`; test `apps/server/test/idempotency.int.test.ts` (add a PUT case; existing POST cases unchanged)
    - Applied to POST and PUT, keyed on method, path and body hash; a replay returns the stored response; the same key with a different body keeps its existing conflict behaviour
    - Proof: `npx vitest run apps/server/test/idempotency.int.test.ts` passes with a new PUT replay case
    - _Requirements: R9.5_

  - [x] 9.2 Verify the `batch.mapping_confirmed` audit action
    - Files: `apps/server/src/audit/record.ts`; test `apps/server/test/audit.int.test.ts`
    - The action is in `AUDIT_ACTIONS` once; the audit test lists it and `Mapping_Put` writes it in the confirm transaction
    - Proof: `npx vitest run apps/server/test/audit.int.test.ts`
    - _Requirements: R9.1_

- [x] 10. Upload option, batch resource and parse jobs (M2-05)
  - [x] 10.1 Verify and complete the upload `mapping` field
    - Files: `apps/server/src/ingest/routes.ts`, `apps/server/src/ingest/upload.ts`; test `apps/server/test/integration/mapping.test.ts` (cases in task 12.1)
    - Absent or `auto`: unchanged, Parse_Job enqueued at upload. `review` with CSV or XLSX: batch stays `uploaded`, `column_map = {"@mapping":"pending"}`, no job. `review` with pain.001 or MT101: 422 before `ingestUpload`, no batch. Any other value: 400
    - Do not rewrite the `FORMATS` table or the route; the change is one branch beside the existing check/fail/enqueue branches
    - Proof: three upload cases in `mapping.test.ts`
    - _Requirements: R11.1, R11.2, R11.3, R11.5_

  - [x] 10.2 Verify `BatchSchema.mapping`
    - Files: `apps/server/src/batches/schema.ts`; test `apps/server/test/openapi.contract.test.ts`
    - `mapping: z.enum(["auto","pending","confirmed"])` computed by `mappingState(row.columnMap)` next to `format`; payment-file batches report `auto`
    - Proof: the contract test asserts the field and enum; `mapping.test.ts` reads `pending` after a review upload and `confirmed` after the PUT
    - _Requirements: R11.4_

  - [x] 10.3 Verify the parse jobs read the confirmed map
    - Files: `apps/server/src/ingest/parse-csv.job.ts`, `apps/server/src/ingest/parse-xlsx.job.ts`, `apps/server/src/ingest/parse-worker.ts`; tests in `apps/server/test/integration/mapping.test.ts`
    - Both jobs call `parseEntry` to start, continue or skip, and `columnsFor` for the column map; the XLSX job reads `@sheet`; `iban` and `account` are never written to a record; line columns land in `LINE_ORDER` order and the country hint comes from the `country` column
    - Idempotent by (batch, pack, parse, 0): a second run leaves stored records unchanged
    - Proof: integration case in `mapping.test.ts` re-runs the job and compares records; a unit case with a map holding `iban` shows no IBAN text in any record
    - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5_

- [x] 11. Contract test (M2-05)
  - [x] 11.1 Extend `apps/server/test/openapi.contract.test.ts`
    - Both `GET` and `PUT .../batches/{batchId}/mapping` appear in the generated OpenAPI document with their zod schemas, the 400, 401, 403, 404, 409 and 422 responses, and the upload `mapping` field
    - Proof: `npx vitest run apps/server/test/openapi.contract.test.ts`
    - _Requirements: R6.7, R7.1_

- [x] 12. Integration and authorization tests (M2-05)
  - [x] 12.1 Write `apps/server/test/integration/mapping.test.ts` (ticket AC 3)
    - Against local Postgres: a valid PUT leaves the batch in `parsing`, the Stored_Map in `column_map`, one `batch.mapping_confirmed` audit row and exactly one Parse_Job, read after commit
    - Replay of the same `Idempotency-Key` returns the first response and leaves one job
    - Duplicate `(sha256, pack, version, form)` gives 409 with the existing `batchId`
    - A form the pack does not allow gives 422, `reason: "mapping.form_not_allowed"`, `application/problem+json`
    - Also: 400 bad body, 422 for each Map_Reason, `mapping.pack_unknown` and `mapping.sheet_unknown`; 409 for a non-`uploaded` batch and for a pain.001 batch; each 4xx leaves the batch, the map and the queue unchanged; a forced transaction failure leaves `uploaded` and no job; upload cases of task 10.1; parse cases of task 10.3
    - Fixtures are synthetic
    - Proof: `npx vitest run apps/server/test/integration/mapping.test.ts`
    - _Requirements: R20.1, R20.2, R20.3, R20.4, R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R8.1, R8.2, R8.3, R8.4, R9.1, R9.3, R9.4, R9.5, R10.5, R11.1, R11.2, R11.3_

  - [x] 12.2 Complete the authorization matrix for both endpoints (ticket AC 4)
    - Files: `apps/server/src/authz/matrix.ts`, `apps/server/test/authz-matrix.int.test.ts`
    - Verify the two matrix entries (session, reviewer role, CSRF on PUT); the matrix test checks for each endpoint 401 without a session, 404 for a user of another workspace, 403 for a member who is neither reviewer nor owner, and for the PUT 403 without a CSRF token
    - Proof: `npx vitest run apps/server/test/authz-matrix.int.test.ts` fails if either entry is removed from `matrix.ts`
    - _Requirements: R12.1, R12.2, R12.3, R12.4, R12.6, R20.5_

- [x] 13. Checkpoint - server side
  - Run `npx vitest run apps/server/src/modules/ingest/mapping apps/server/test/integration/mapping.test.ts apps/server/test/authz-matrix.int.test.ts` and `npx tsc -b`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R20.1, R20.5_

- [x] 14. Mapping screen (M2-05)
  - [x] 14.1 Sync the copy keys with `apps/web/scripts/sync-copy.mjs`
    - Files: `apps/web/src/i18n/en.json`; test `apps/web/test/copy-sync.test.ts`
    - Run `node apps/web/scripts/sync-copy.mjs` so every `upload.mapping.*`, `upload.pack.*` and `upload.form.*` key of the Copy table in `docs/design/screens/upload-and-mapping.md` is in `en.json`; do not hand-edit those keys. Keys the screen needs that the Copy table lacks go into the Copy table first, then sync (never straight into `en.json`)
    - The six `mapping.reason.*` Reason_Keys render from i18next keys; the repo has one catalogue, `en.json`, so "`mapping.json`" in R17.4 is the mapping key group of `en.json`
    - Proof: `npx vitest run apps/web/test/copy-sync.test.ts` passes; running the sync twice leaves `git diff` empty
    - _Requirements: R17.1, R17.2, R17.5_

  - [x] 14.2 Create the data layer in `apps/web/src/features/mapping/`
    - Files: `apps/web/src/features/mapping/{api.ts,useMapping.ts,validate.ts}`
    - `api.ts`: typed `GET`/`PUT` calls using the generated client types in `apps/web/src/generated`, CSRF header, a new `Idempotency-Key` per confirm; `useMapping.ts`: TanStack Query read keyed by batch and sheet, local role state seeded from `suggestions`, role-swap rule (picking a held Role moves it and sets the other column to `ignore`), chosen roles kept across an error; `validate.ts`: the four Map_Reasons for the Confirm tooltip and the `fail` state, mirroring the server `validateMap` (apps/web does not import from `apps/server`)
    - Proof: `apps/web/src/features/mapping/validate.test.ts` runs a shared table of cases (one per Map_Reason, one valid) against `validate.ts`; the same table is asserted against the server `validateMap` in `confirm.test.ts` so the two cannot drift
    - _Requirements: R13.6, R13.7, R13.8, R14.9, R15.3_

  - [x] 14.3 Build the Mapping_Table
    - Files: `apps/web/src/features/mapping/MappingTable.tsx`
    - One row per source column: header, three sample values in the mono font with `dir="auto"`, a role select with `data-testid="mapping-role-<column>"` preselected from the suggestion, the confidence band as text, the reason text from the Reason_Key; `review` badge "Check this mapping" on `low` with Confirm still enabled; table marked `fail` with the "Map at least the address lines or the country to continue." text when `validate.ts` reports `no_address`; polite live region for the swap announcement; accessible name of each select includes the column header; every string via `useT` keys
    - Proof: `MappingTable.test.tsx` (task 14.6)
    - _Requirements: R13.1, R13.2, R13.3, R13.4, R13.5, R13.6, R13.7, R16.4, R16.5_

  - [x] 14.4 Build the sheet, pack and form pickers and the Confirm action
    - Files: `apps/web/src/features/mapping/{SheetPicker,PackPicker,FormPicker,ConfirmBar}.tsx`
    - Sheet picker for `xlsx` only, reloading headers, rows and suggestions on change; pack select `data-testid="mapping-pack"` with options `<pack>@<version>`, source name, retrieved date, `effective_from` or "Effective from: not set"; wording "checked against `<pack>@<version>`" and no text saying a bank accepts or rejects a file; form radio group `data-testid="mapping-form"` offering only forms the pack allows; Confirm `data-testid="mapping-confirm"` with `aria-disabled="true"` and the reason as tooltip while the map is invalid, Ctrl+Enter or Cmd+Enter runs Confirm with a valid map, Escape closes an open select or tooltip; on 409 with `batchId` show "You uploaded this file with the same pack and form" and "Open that batch"; on success navigate to the batch status page
    - Proof: `PickersAndConfirm.test.tsx` (task 14.6)
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R14.5, R14.6, R14.7, R14.8, R14.9, R14.10, R13.8, R16.2, R16.3_

  - [x] 14.5 Add the route and the router entry
    - Files: `apps/web/src/routes/batches/$batchId/mapping.tsx`, `apps/web/src/router.tsx`
    - Route `/w/$workspaceId/batches/$batchId/mapping` composes the table, pickers and confirm bar inside `Shell`; empty state (no columns) with the designed `EmptyState`, loading state with skeleton rows and the visible text "Matching columns", error state with `ErrorState`, trace id and "Try again" keeping the chosen roles; a batch not in `uploaded` shows its current state with a link to the batch status page; Tab order covers sheet picker, role selects, pack, form and Confirm
    - Proof: `MappingRoute.test.tsx` (task 14.6) for each state; the e2e of task 15.1
    - _Requirements: R15.1, R15.2, R15.3, R15.4, R16.1_

  - [x] 14.6 Write the component tests
    - Files: `apps/web/src/features/mapping/{MappingTable,PickersAndConfirm,MappingRoute}.test.tsx`
    - `data-testid`s `mapping-role-<column>`, `mapping-pack`, `mapping-form`, `mapping-confirm`; role preselected from suggestions; swap moves the Role, sets the vacated column to `ignore` and announces it; `low` row shows the `review` badge and Confirm stays enabled; no-address map shows the `fail` text and `aria-disabled`; form options follow the selected pack; 409 with `batchId` shows the duplicate text and action; empty, loading and error states; tab order
    - Proof: `npx vitest run apps/web/src/features/mapping`
    - _Requirements: R13.1, R13.2, R13.4, R13.5, R13.6, R13.7, R13.8, R14.3, R14.6, R14.7, R14.8, R14.10, R15.1, R15.2, R15.3, R15.4, R16.1, R16.4_

  - [x] 14.7 Extend the literal-string and key-coverage tests to `features/`
    - Files: `apps/web/test/no-literal-strings.test.ts` (add `"features"` to `DIRS`), `apps/web/test/mapping-keys.test.ts`
    - The literal-string scan covers `features/mapping/` and the route file `routes/batches/$batchId/mapping.tsx`; `mapping-keys.test.ts` collects every key the mapping files pass to `t(...)` and asserts each resolves in `en.json`
    - Proof: `npx vitest run apps/web/test/no-literal-strings.test.ts apps/web/test/mapping-keys.test.ts`; a temporary JSX literal in `MappingTable.tsx` fails the scan, then is removed
    - _Requirements: R17.1, R17.3, R17.4_

- [x] 15. End-to-end (M2-05)
  - [x] 15.1 Write the keyboard path in `apps/web/e2e/column-mapping.spec.ts` (ticket AC 5)
    - Files: `apps/web/e2e/column-mapping.spec.ts`, `apps/web/e2e/helpers.ts` (only if a helper is missing)
    - On the local stack: upload a synthetic CSV with `mapping=review`, accept the suggestions, pick a pack and a form, confirm, and reach the batch status page using only Tab, arrow keys and Ctrl+Enter (no `click()` after sign-in)
    - Proof: `npx playwright test apps/web/e2e/column-mapping.spec.ts -g "keyboard"`
    - _Requirements: R21.1, R16.1, R16.2_

  - [x] 15.2 Add the states and the axe scan to `apps/web/e2e/column-mapping.spec.ts` (ticket AC 6 and 7)
    - Empty (no columns), loading (skeleton and "Matching columns") and error (API failure, trace id, "Try again") each screenshotted to `.review/`; `@axe-core/playwright` (already in `apps/web/package.json` at 4.14.1) scans the screen for WCAG 2.2 AA with zero violations
    - Proof: `npx playwright test apps/web/e2e/column-mapping.spec.ts`; three screenshots exist in `.review/`
    - _Requirements: R21.2, R21.3, R15.1, R15.2, R15.3, R16.6_

- [x] 16. Log the spec in `docs/kiro-usage.md` (M2-05)
  - [x] 16.1 Add the `column-mapping` entry
    - Files: `docs/kiro-usage.md`
    - Row with date, ticket M2-05, surface, what ran (create, refine, run tasks), Kiro version and credits used (from `/usage` before and after); point to the two planted bugs, counterexamples and seeds recorded in `design.md`
    - Proof: the row exists and names M2-05 and `column-mapping`
    - _Requirements: R22.2_

- [ ] 17. Design review (M2-05)
  - [ ] 17.1 Run the `ui-reviewer` agent on the Mapping_Screen
    - Files: none edited unless the reviewer reports a finding; reviewer output goes to `.review/`
    - Run `ui-reviewer` against `docs/design/` and `docs/design/screens/upload-and-mapping.md` (Phase 6b of `/start`); fix each finding in the files of tasks 14.3 to 14.5 and re-run until it passes
    - Proof: the reviewer verdict is a pass and is recorded in `.review/`
    - _Requirements: R22.3_

- [ ] 18. Final checkpoint - validation gate
  - Run `make up && make migrate`, `npx vitest run apps/server/src/modules/ingest/mapping`, `npx vitest run apps/server/test/integration/mapping.test.ts`, `npx vitest run apps/server/test/authz-matrix.int.test.ts`, `npx vitest run apps/web`, `npx playwright test apps/web/e2e/column-mapping.spec.ts`, `npx tsc -b`, `npx biome check apps/server/src/modules/ingest/mapping apps/web/src/features/mapping` and `./scripts/landing-checks.sh --fast`
  - Confirm `git diff package-lock.json` holds only the `@4x35/rulepacks` workspace link
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R18.4, R20.1, R21.1, R22.1_

## Notes

- Property tests are required by the ticket (AC 2), so they are not optional.
- A property task is done only after its planted bug failed with a recorded counterexample and seed and the real code was restored.
- Do not mark a task `[x]` before its tests pass.
- Tasks 3.1, 5.1, 6.1, 6.2, 8.1, 8.2, 8.3, 9.1, 9.2, 10.1, 10.2, 10.3 and 12.2 are verify/complete tasks: read the existing file first and change only what is missing.
- Ticket acceptance criteria map to tasks: AC 1 to 1.1 and 16.1; AC 2 to 5.1, 6.1 and 6.2; AC 3 to 12.1; AC 4 to 12.2; AC 5 to 15.1; AC 6 to 15.2; AC 7 to 15.2; AC 8 to 14.1 and 14.7; AC 9 to 17.1.
- The ticket names `e2e/column-mapping.spec.ts` and `mapping.json`; the repo uses `apps/web/e2e/` and the single catalogue `en.json`, so the tasks use those.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["3.2", "4.1", "4.2"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["6.2"] },
    { "id": 7, "tasks": ["7"] },
    { "id": 8, "tasks": ["8.1", "9.1", "9.2"] },
    { "id": 9, "tasks": ["8.2", "10.1", "10.2", "10.3"] },
    { "id": 10, "tasks": ["8.3"] },
    { "id": 11, "tasks": ["11.1", "12.1", "12.2"] },
    { "id": 12, "tasks": ["13"] },
    { "id": 13, "tasks": ["14.1"] },
    { "id": 14, "tasks": ["14.2"] },
    { "id": 15, "tasks": ["14.3", "14.4"] },
    { "id": 16, "tasks": ["14.5"] },
    { "id": 17, "tasks": ["14.6", "14.7"] },
    { "id": 18, "tasks": ["15.1"] },
    { "id": 19, "tasks": ["15.2"] },
    { "id": 20, "tasks": ["16.1"] },
    { "id": 21, "tasks": ["17.1"] },
    { "id": 22, "tasks": ["18"] }
  ]
}
```

Waves in short:
- 0 to 2: spec commit, the `@4x35/rulepacks` dependency (hot file), verify the pure modules.
- 3 to 7: purity, validator and parse-entry tests, fixture detection, P-MAP-1 and P-MAP-2 one per wave (both edit shared mapping files), checkpoint.
- 8 to 13: packs, idempotency, audit, `Mapping_Get`, upload option, batch resource, parse jobs, `Mapping_Put`, contract, integration and authz tests, checkpoint.
- 14 to 17: copy sync, data layer, table and pickers, route, component and literal-string tests.
- 18 to 22: keyboard e2e, states and axe, usage log, `ui-reviewer`, final gate.
