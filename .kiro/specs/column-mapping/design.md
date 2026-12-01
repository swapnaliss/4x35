`column-mapping` extends the parent spec [`ingest`](../ingest/requirements.md) for the CSV and XLSX formats ([`ingest-csv`](../ingest-csv/requirements.md), [`ingest-xlsx`](../ingest-xlsx/requirements.md)). `ingest` stays the parent spec for upload, dedup and the parse job. `column-mapping` owns detection, the mapping API and the mapping screen.

# Design Document

## Overview

M2-05 (ADR 0005, ADR 0006, ADR 0012), core journey step 3: "Map columns (auto-detected), pick a bank pack and the target form (structured or hybrid)". The thin slice (M1-07) reads only the headers `name`, `address1` to `address4` and `country`; a real ERP export rarely uses those names. This spec adds pure column-role detection, a `GET`/`PUT` mapping endpoint pair, an upload-time `mapping` option that defers the parse job until a person confirms the map, and the mapping screen at `/w/$workspaceId/batches/$batchId/mapping`, built to `docs/design/screens/upload-and-mapping.md`.

Detection only suggests. A person confirms every map; the parse job reads only the confirmed map, or falls back to M1-07's header detection when no mapping was requested. Detection invents no value: it assigns a Role to each source column and a Reason_Key for the assignment. No new value is proposed — the mapping step only decides which existing column feeds which structuring input.

Decisions fixed before this design, matching requirements.md and the repo as it stands:

- `apps/server/src/modules/ingest/mapping/{aliases,detect,confirm,columns}.ts` already exist and are pure (no DB, framework or SDK import — `purity.test.ts`'s existing scan already covers `src/modules/`). This design documents their shape; it does not propose a different one. `routes.ts` in the same directory and the web screen under `apps/web/src/features/mapping/` do not exist yet and are this design's remaining deliverable.
- `aliases.ts` defines `TARGET_ROLES` (the closed Role list, including `ignore`), `ADDRESS_LINE_ROLES`, and the closed header Alias_Table across English, German, French, Spanish, Dutch, Italian and Japanese, matched after `normaliseHeader` (NFKC, lower case, letters/digits only, any script).
- `detect.ts`'s `detectColumns(headers, rows)` already implements the four-signal order of Requirement 2 to 4 (header alias → IBAN mod-97 / ISO 3166 value shape → blank-header position → `ignore`), reading at most `SAMPLE_ROWS = 50` rows, with `SHAPE_SHARE = 0.8` as Requirement 3's 80% threshold. `columnKeys(headers)` already computes the Column_Key (header text when non-blank, unique and not itself shaped like `#<n>`, else `#<n>` 1-based).
- `confirm.ts`'s `validateMap` already implements the Map_Validator (`mapping.column_twice`, `mapping.role_twice`, `mapping.address_order`, `mapping.no_address`, plus `mapping.column_unknown` for a column index or role the schema did not already reject); `storedMap`, `mappingState`, `assignmentsOf` and `extractionMap` already implement the Stored_Map read/write shape (`@mapping`, `@sheet`, role → Column_Key) and the role-to-`CsvColumnMap` projection the parse jobs consume.
- `columns.ts`'s `columnsFor` already dispatches a parse job between a confirmed Stored_Map (column keys substituted for headers, so `extractRecords` needs no branching on map origin) and M1-07's `defaultColumnMap` fallback; `parseEntry` already tells a parse job whether to start (unmapped `uploaded`), continue (confirmed, `parsing`) or skip (pending review, or already past parsing). This design's Parse_Job integration section describes how `parse-csv.job.ts` and `parse-xlsx.job.ts` call these two functions; it does not introduce a third column-resolution path.
- `batches.column_map` (jsonb, already nullable, already written by the CSV and XLSX parse jobs) is reused unchanged for the Stored_Map and for `{"@mapping":"pending"}`; no migration (Requirement 11.5, ADR: additive jsonb shape change needs no schema change, matching `ingest-xlsx`'s `location.findings` precedent).
- The `ingest` spec's `upload.ts`/`routes.ts` own the upload route, `FORMATS` table and guard; this spec adds the `mapping` multipart field and its 3 states (`auto`/`review`/fixed-format-422) to that existing route, the same way `ingest-xlsx` added an `xlsx` entry to `FORMATS` without rewriting the route.
- Packs come from `CORE_MINIMAL` (`@4x35/core`) plus `listPacks()` (`@4x35/rulepacks`'s `packages/rulepacks/src/index.ts:223`), each resolved with `loadPack` for `title`, `sources`, `effective_from` and `messageVersions`' `forms` (`packSchema`, `packages/rulepacks/schema.ts`). `apps/server` does not yet declare `@4x35/rulepacks` as a workspace dependency (PRP M2-05 assumption 4, `LOCK`); this design's Mapping_Api depends on that dependency existing and flags it as a hot-file (`package-lock.json`) coordination item, not something this ticket resolves unilaterally.
- Idempotency: the existing `idempotency` middleware (`apps/server/src/middleware/idempotency.ts`) runs on every POST by default; this design extends it to PUT for the mapping route specifically (Requirement 9.5), since `Mapping_Put` is the only PUT route in the API today.

Out of scope: saved mapping templates per workspace (`/backlog`); the health report screen (M2-16); a mapping step for pain.001 or MT101 (their mapping is fixed by format and answers 409/422, never a Mapping_Get/Put body).

## Architecture

```mermaid
flowchart LR
    upload["Upload_Service\nPOST /batches\nmultipart: file, form, mapping?"] -->|mapping=auto or absent| autoParse["enqueue Parse_Job\n(M1-07 header map)"]
    upload -->|"mapping=review, csv/xlsx"| pending["batch stays uploaded\ncolumn_map = {'@mapping':'pending'}\nno job"]
    upload -->|"mapping=review, pain001/mt101"| refuse422["422 problem+json\n(fixed by format)"]

    pending --> get["Mapping_Get\nGET .../mapping"]
    get --> worker["Parse_Worker (preview)\nparseCsv / parseXlsx (check mode)"]
    worker --> detect["Mapping_Detector\ndetectColumns(headers, sampleRows)"]
    detect --> screen["Mapping_Screen\n/w/:id/batches/:id/mapping"]
    screen -->|person edits roles, picks sheet/pack/form| put["Mapping_Put\nPUT .../mapping"]
    put --> validate["Map_Validator\nvalidateMap"]
    validate -->|Map_Reason| reject422["422 problem+json\nreason: Map_Reason"]
    validate -->|ok| tx["one tx:\nstore column_map (storedMap)\nset pack/version/form\nuploaded -> parsing\naudit batch.mapping_confirmed\nenqueue Parse_Job (batch,pack,parse,0)"]
    tx --> parseJob["Parse_Job\nparse-csv.job.ts / parse-xlsx.job.ts\ncolumnsFor(column_map, table)"]
    parseJob --> records["Records\n(LINE_ORDER columns, country hint)"]
```

`detectColumns` and `validateMap` are pure functions of their inputs (headers, sample rows, column count): no I/O, no clock, no RNG, matching the determinism argument `ingest-csv`'s and `ingest-xlsx`'s designs make for their own pure functions (P-MAP-1 formalizes this for detection). `Mapping_Get`'s preview parse runs in the Parse_Worker (Requirement 6.5) — the same resource-limited worker thread the upload and parse jobs already use (`apps/server/src/ingest/parse-worker.ts`), never on the event loop, so a large or hostile file cannot block a request. `Mapping_Put`'s state change (Stored_Map, pack/version/form, state transition, audit event, job enqueue) is one database transaction (Requirement 9.1), the same outbox pattern every other state change in the codebase uses (`enqueueInTx`, `apps/server/src/jobs/enqueue.ts`): a rolled-back confirmation leaves no job and no partial write.

## Components and Interfaces

### `apps/server/src/modules/ingest/mapping/aliases.ts` — Alias_Table (exists)

```ts
export const TARGET_ROLES = [
  "name", "addressLine1", "addressLine2", "addressLine3", "addressLine4",
  "street", "buildingNumber", "postcode", "town", "region",
  "country", "iban", "account", "ignore",
] as const;
export type TargetRole = (typeof TARGET_ROLES)[number];
export const ADDRESS_LINE_ROLES = ["addressLine1", "addressLine2", "addressLine3", "addressLine4"] as const;
export const isAddressLine: (r: TargetRole) => r is AddressLineRole;
export function normaliseHeader(header: string): string; // NFKC, lower case, \p{L}\p{N} only
export function matchHeader(header: string): { kind: "role"; role: TargetRole }
  | { kind: "line"; line: 1 | 2 | 3 | 4 } | { kind: "nextLine" } | undefined;
```

The closed table lists header words (English, German, French, Spanish, Dutch, Italian, Japanese) for every Role, plus address-line stems (`address`, `adresse`, `adresszeile`, `住所`, …) matched with or without a trailing line number (Requirement 2.4's "no digit" case returns `{kind: "nextLine"}`; a trailing digit or line word returns `{kind: "line", line}`). No alias is added at run time (Requirement 2.3); a new language or header word is a change to this file, reviewed like any other closed table (`never-invent` steering's closed transform table is the same shape of commitment).

### `apps/server/src/modules/ingest/mapping/detect.ts` — Mapping_Detector (exists)

```ts
export const SAMPLE_ROWS = 50;
export const SHAPE_SHARE = 0.8;
export interface Suggestion {
  readonly column: number; readonly key: string; readonly header: string;
  readonly role: TargetRole; readonly confidence: "high" | "medium" | "low"; readonly reason: Reason;
}
export function columnKeys(headers: readonly string[]): string[];
export function isIban(value: string): boolean; // ISO 13616 mod-97
export function detectColumns(headers: readonly string[], rows: readonly (readonly string[])[]): Suggestion[];
```

`detectColumns` reads `rows.slice(0, SAMPLE_ROWS)` once (Requirement 1.5) and runs two passes:

1. **Per-column signal** (Requirement 2, 3): the Alias_Table first (`high`, `header`); failing that, the IBAN mod-97 share (`high`, `ibanChecksum`) — checked even when the header's own alias match is `account`, so a value-shape IBAN overrides an `account` header (Requirement 3.2) but not any other header role (Requirement 3.4's "only as stated in 3.2"); failing that, the ISO 3166 alpha-2 share via `countryByAlpha2` (`medium`, `countryCodes`); failing that, no signal yet.
2. **Position fallback** (Requirement 4.1–4.2): only when no column's first-pass signal names an address line at all, every remaining blank-header column with at least one non-blank sample becomes a candidate address line, left to right (`low`, `position`).
3. **Uniqueness pass**, left to right: the first column to want a Role keeps it; a later column wanting an already-held Role becomes `ignore`/`taken` (Requirement 4.4); a column with no signal at all becomes `ignore`/`noMatch` (Requirement 4.3). Address lines are then renumbered 1..k with no gap by sorted role name (so "address2" alone, with no "address1", is read as line 1 — consistent with the Map_Validator's own order rule).

Every `Suggestion` carries `column`, `key` (Column_Key), `header`, `role`, `reason` (Requirement 1.2–1.4). `detectColumns` imports only `@4x35/core`'s `countryByAlpha2` and this directory's own modules — no DB, framework or SDK (Requirement 22.4).

### `apps/server/src/modules/ingest/mapping/confirm.ts` — Map_Validator and Stored_Map (exists)

```ts
export const MAP_PROBLEMS = ["mapping.column_unknown", "mapping.column_twice",
  "mapping.role_twice", "mapping.address_order", "mapping.no_address"] as const;
export const LINE_ORDER = [...ADDRESS_LINE_ROLES, "street", "buildingNumber", "postcode", "town", "region"] as const;
export const MAPPING_KEY = "@mapping";
export const SHEET_KEY = "@sheet";
export function validateMap(assignments: readonly ColumnAssignment[], columnCount: number):
  { ok: true } | { ok: false; reason: MapProblem };
export function storedMap(assignments: readonly ColumnAssignment[], keys: readonly string[], sheet?: string): Record<string, string>;
export function mappingState(columnMap: Readonly<Record<string, string>> | null): "auto" | "pending" | "confirmed";
export function assignmentsOf(columnMap: Readonly<Record<string, string>>, keys: readonly string[]): ColumnAssignment[];
export function extractionMap(columnMap: Readonly<Record<string, string>>): CsvColumnMap; // name/address/country only
```

`validateMap` is Requirement 5 verbatim: a column named twice (`column_twice`), a non-`ignore` Role held twice (`role_twice`), an Address_Line_Role assigned out of order (`address_order` — `addressLine3` without `addressLine1`/`addressLine2`), or no address line, `street` or `country` at all (`no_address`); `mapping.column_unknown` covers a column index or role string outside the schema's own enums, which the zod body schema (Requirement 7.1) should already reject before `validateMap` runs, so this reason is defensive rather than reachable through the API in practice. `extractionMap` deliberately drops `iban` and `account` — they stay in the Stored_Map for the UI and for a future reconciliation ticket, never on a record (Requirement 10.4): the function's return type (`CsvColumnMap`, `@4x35/formats`) has no field for them.

### `apps/server/src/modules/ingest/mapping/columns.ts` — Parse-job entry (exists)

```ts
export function columnsFor<T extends RecordSource>(columnMap: Readonly<Record<string, string>> | null, table: T):
  { source: T; cols: CsvColumnMap; stored: Record<string, string>; readable: boolean };
export function sheetOf(columnMap: Readonly<Record<string, string>> | null): string | undefined;
export function parseEntry(status: string | undefined, columnMap: Readonly<Record<string, string>> | null):
  "start" | "continue" | "skip";
```

`columnsFor` is the one place a parse job decides which columns to read: a confirmed Stored_Map projects through `extractionMap` and substitutes `columnKeys(table.headers)` for the table's own headers (so `extractRecords`' header-indexed lookup works unchanged against Column_Keys); any other `column_map` (null, or `{"@mapping":"auto"}` which the parse jobs never write explicitly but `mappingState` treats the same as absent) falls back to `defaultColumnMap`. `parseEntry` is how `parse-csv.job.ts`/`parse-xlsx.job.ts` (both owned by the `ingest`/`ingest-csv`/`ingest-xlsx` specs, not rewritten here) decide whether to run at all: `"start"` for an unmapped `uploaded` batch (today's M1-07 behavior, unchanged), `"continue"` for a `parsing` batch whose map is `confirmed` (the state `Mapping_Put`'s transaction leaves it in), `"skip"` for a `pending` batch (nothing to parse yet) or any batch already past `parsing`.

### `apps/server/src/modules/ingest/mapping/routes.ts` — Mapping_Api (new)

```ts
// GET  /api/v1/workspaces/{id}/batches/{batchId}/mapping
// PUT  /api/v1/workspaces/{id}/batches/{batchId}/mapping
```

**`Mapping_Get`** (Requirement 6):

1. Load the batch through the Batch_Repository (workspace-scoped); 404 if absent or another workspace's (Requirement 12.3).
2. Run the Parse_Worker's existing check/parse entry points in "check" mode on `batch.original` (the same `checkCsvInWorker`/`checkXlsxInWorker` the upload path already uses) to get `headers`, the first 5 data rows (`SAMPLE_ROWS` constrains detection's own read to 50, but the response's `sampleRows` is capped at 5 per Requirement 6.1) and, for XLSX, `sheets` and the selected `sheet` (Requirement 6.2). A `sheet` query parameter re-runs the XLSX check with that sheet (Requirement 6.6); a name absent from `sheets` is `mapping.sheet_unknown`, 422 — the same reason the Map_Validator-adjacent sheet check in `Mapping_Put` uses (Requirement 7.5), reused here for symmetry rather than inventing a second code for the same fact.
3. Run `detectColumns(headers, sampleRows)` for `suggestions`.
4. Read `batch.columnMap`; when `mappingState(...) === "confirmed"`, decode it with `assignmentsOf` and include it as the Stored_Map (`stored`) alongside the freshly computed `suggestions`, so a re-opened confirmed mapping shows what was actually saved, not a new guess.
5. Resolve `packs`: `CORE_MINIMAL` plus `listPacks()` (`@4x35/rulepacks`), each loaded with `loadPack` for `title`, `sources`, `effective_from` and the forms allowed per `messageVersions` (Requirement 6.3–6.4).
6. Return `{format, headers, sampleRows, suggestions, stored?, sheets?, sheet?, packs}`, `200`.

**`Mapping_Put`** (Requirement 7–9):

1. Validate the body against `{columns: [{column, role}], sheet?, pack: {id, version}, form}` with zod; a schema mismatch is 400 (Requirement 7.1).
2. Load and lock the batch (workspace-scoped). Not `uploaded`: 409 (Requirement 8.1). Format `pain001`/`mt101`: 409, "the mapping is fixed by the format" (Requirement 8.2) — checked before the state check so a payment-file batch answers the same 409 regardless of its current state, matching the ticket's framing that this is a format fact, not a lifecycle one.
3. Run `validateMap(body.columns, headers.length)`; a `MapProblem` is 422 with that reason (Requirement 7.2).
4. Resolve the named pack from `packs` (the same list `Mapping_Get` computes); unknown `id`/`version` is 422 `mapping.pack_unknown` (Requirement 7.3); a `form` the pack's `messageVersions` does not allow for any version it declares is 422 `mapping.form_not_allowed` (Requirement 7.4).
5. For XLSX, a `sheet` absent from the workbook's `sheets` is 422 `mapping.sheet_unknown` (Requirement 7.5).
6. Check the dedup key: another batch of the workspace already holding `(sha256, pack.id, pack.version, form)` is 409 with that batch's id (Requirement 8.3) — the same `batches_dedup_key` unique index `ingest-csv`'s upload path already relies on, read here before the transaction so the 409 carries the existing row's id without a constraint-violation round trip.
7. In one transaction: `storedMap(assignments, columnKeys(headers), sheet)` into `batches.column_map`; set `packId`, `packVersion`, `form`; transition `uploaded` → `parsing`; `recordAudit(tx, {action: "batch.mapping_confirmed", ...})` (a new `AUDIT_ACTIONS` entry, `apps/server/src/audit/record.ts`); write the `BatchUploaded` event; `enqueueInTx(tx, PARSE_CSV_JOB | PARSE_XLSX_JOB, event, {batchId, packRef, step: PARSE_STEP, chunk: 0})` (Requirement 9.1–9.3). A transaction failure leaves the batch `uploaded` and enqueues nothing (Requirement 9.4) — `withTx`'s existing rollback behavior, not new code.
8. Any 4xx response under steps 1–6 leaves the batch, its Stored_Map and the job queue untouched (Requirement 7.6, 8.4) — none of those checks execute inside the write transaction.
9. `Idempotency-Key` replay (Requirement 9.5): the existing `idempotency` middleware, applied to PUT for this route (today it only wraps POST — Requirement 9.5 is the reason this design extends its method match rather than adding a second idempotency mechanism).

Both routes: 401 with no session (Requirement 12.1); `Mapping_Put` additionally 403 with no valid CSRF token (Requirement 12.2, the same `csrf.ts` check every other state-changing route uses); 404 for a caller outside the workspace (Requirement 12.3); 403 for a member who is neither reviewer nor owner (Requirement 12.4, `requireRole("reviewer")`). Both routes are described in the zod-openapi document (Requirement 6.7) alongside `upload`/`list` in the same file's `createRoute` pattern.

### Upload integration — `mapping` multipart field (Requirement 11, owned jointly with `ingest`)

`apps/server/src/ingest/routes.ts`'s upload handler gains an optional multipart field `mapping` (`"auto" | "review"`, default `"auto"`):

- Absent or `"auto"`: unchanged — `ingestUpload` runs exactly as it does today, enqueuing the Parse_Job at upload with the M1-07 header map (Requirement 11.1).
- `"review"` with a CSV or XLSX `guard.kind`: `ingestUpload` inserts the batch, writes `column_map = {"@mapping": "pending"}`, and enqueues no Parse_Job — the batch stays `uploaded` (Requirement 11.2). This is a new branch inside `ingestUpload`'s existing per-format dispatch (`FORMATS` table, `apps/server/src/ingest/upload.ts`), parallel to the existing check/fail/enqueue branches, not a second upload function.
- `"review"` with `pain001`/`mt101`: 422, no batch (Requirement 11.3) — checked in the route before `ingestUpload` is called at all, the same place `refusedWorkbook`'s pre-batch 415 check already runs, so a payment file with `mapping=review` never reaches the insert path. **R11.3 is a decided requirement of this ticket**: a payment-file upload that asks for a mapping review is rejected outright, because pain.001 and MT101 mapping is fixed by the message format and there is nothing for a person to confirm.
- The batch resource (`BatchSchema`, `apps/server/src/batches/schema.ts`) gains a `mapping` field, `"auto" | "pending" | "confirmed"`, computed with `mappingState(row.columnMap)` (Requirement 11.4) alongside the existing `format` field.
- No schema migration: `column_map` is already nullable jsonb (Requirement 11.5).

### Problem types

Every `Mapping_Api` 4xx uses the existing `problem()`/`problemBody()` helpers (`apps/server/src/middleware/problem.ts`), `application/problem+json`, `type: "about:blank"` for the generic cases and a URN type only where the ticket calls for a response the client must tell apart from another by `type` alone — matching `ingest-xlsx`'s precedent (`urn:4x35:problem:upload.<format>_not_supported`) rather than introducing URNs for every reason code. Concretely:

- 400 (bad body), 401, 403 (no CSRF or wrong role), 404: `about:blank`, generic `detail`, no `reason` field — the same shape every other route in the API already returns for these statuses.
- 422 from `validateMap`, `mapping.pack_unknown`, `mapping.form_not_allowed`, `mapping.sheet_unknown`: `about:blank` with a `reason` field carrying the `MapProblem`/reason string, the same `{type: "about:blank", ..., reason}` shape `ingest-csv`'s/`ingest-xlsx`'s rejected-upload 422 already uses (`RejectedProblem` in `routes.ts`) — reusing an established shape rather than inventing `urn:4x35:problem:mapping.*` types, since the client already knows to read `reason` on a mapping 422 and nothing here needs a type-level distinction a URN would add.
- 409 from "not `uploaded`" or "fixed by format": `about:blank`, no extra field — the caller already knows why (it tried to map a batch it should not have).
- 409 from the dedup key (Requirement 8.3): `about:blank` with a `batchId` field naming the existing batch — the same field `ingestUpload`'s own 200-duplicate-upload response already carries, reused rather than renamed.
- 11.3's payment-file-with-`mapping=review` 422: `about:blank`, `detail` explaining the mapping is fixed by the format; no batch id, since no batch is written.

A URN type is introduced only if a future ticket needs the mapping 422/409 family distinguished by `type` the way the XLSX refusal family is (e.g., a client dispatching on `type` without parsing `reason`); nothing in this ticket's requirements calls for it, so none is added here.

## Data Models

No new table. `batches.column_map` (existing, nullable jsonb) holds:

```ts
// pending review, nothing confirmed
{ "@mapping": "pending" }
// confirmed
{ "@mapping": "confirmed", "@sheet"?: "<sheet name>", [role: string]: string }
// M1-07 fallback shape, written by the parse job itself when no mapping step ran
{ name?: string; address1?: string; address2?: string; address3?: string; address4?: string; country?: string }
```

`batches.form`, `.packId`, `.packVersion` (existing, already NOT NULL) are overwritten by `Mapping_Put`'s transaction instead of only being set at upload. `BatchSchema` (`apps/server/src/batches/schema.ts`) adds `mapping: z.enum(["auto", "pending", "confirmed"])`. `Mapping_Get`'s response and `Mapping_Put`'s body are new zod schemas in `routes.ts`:

```ts
const Suggestion = z.object({
  column: z.number().int().nonnegative(), key: z.string(), header: z.string(),
  role: z.enum(TARGET_ROLES), confidence: z.enum(["high", "medium", "low"]), reason: z.enum(REASONS),
});
const PackSummary = z.object({
  id: z.string(), version: z.string(), title: z.string(),
  sources: z.array(z.object({ title: z.string(), url: z.string().optional(), retrieved: z.string() })),
  effective_from: z.string(), forms: z.array(z.enum(["structured", "hybrid"])),
});
const MappingGetResponse = z.object({
  format: z.enum(["csv", "xlsx"]), headers: z.array(z.string()),
  sampleRows: z.array(z.array(z.string())), suggestions: z.array(Suggestion),
  stored: z.record(z.string(), z.string()).optional(),
  sheets: z.array(z.string()).optional(), sheet: z.string().optional(),
  packs: z.array(PackSummary),
});
const MappingPutBody = z.object({
  columns: z.array(z.object({ column: z.number().int().nonnegative(), role: z.enum(TARGET_ROLES) })),
  sheet: z.string().optional(),
  pack: z.object({ id: z.string(), version: z.string() }),
  form: z.enum(["structured", "hybrid"]),
});
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework classified the two named properties (Requirement 18) as the only ones amenable to property-based testing: `detectColumns` and `validateMap` are pure functions with universal input/output behavior over an effectively infinite header/row/map space, exactly the parser/business-logic case PBT fits. The rest of this ticket's acceptance criteria are API wiring, transaction behavior, authorization, UI rendering and i18n coverage — integration, example-based, accessibility and snapshot concerns, covered in Testing Strategy, not by additional named properties, matching the division `ingest-csv`'s and `ingest-xlsx`'s designs already use.

### Property 1: Detection is deterministic and reads only the sample (P-MAP-1)

FOR ALL generated headers and Sample_Rows, calling `detectColumns` twice on the same headers and rows SHALL return identical Suggestions (same `column`, `key`, `header`, `role`, `confidence`, `reason` for every column, in the same order), AND appending additional rows after the first `SAMPLE_ROWS` (50) SHALL NOT change the Suggestions returned for the original headers and rows.

**Validates: Requirements 18.1**

### Property 2: A valid map is exactly one with no duplicate column, no duplicate role, and address lines in order (P-MAP-2)

FOR ALL generated column maps (`ColumnAssignment[]` over a generated `columnCount`), `validateMap` SHALL return `ok` if and only if every column index appears at most once, every Role other than `ignore` is held by at most one column, and the Address_Line_Roles present are exactly `addressLine1` through some `addressLine_k` with no gap; AND for all generated headers and Sample_Rows, the Suggestions `detectColumns` returns SHALL pass `validateMap`, except when the Suggestions hold no Address_Line_Role, no `street` and no `country` (`mapping.no_address`, which is a property of the input having no address signal at all, not a defect in detection).

**Validates: Requirements 18.2, 18.3**

### Reflection on redundancy

- The two properties are not merged: P-MAP-1 is about `detectColumns` alone (determinism, bounded reads) and makes no claim about validity; P-MAP-2 is about `validateMap` alone plus the one cross-cutting claim (detection's own output is validator-clean, modulo the no-address case) that ties the two pure functions together. A `detectColumns` that was deterministic but produced a map `validateMap` always rejected would pass P-MAP-1 and fail P-MAP-2's second half; a `validateMap` that was internally inconsistent (accepted a column-twice map on some inputs) would fail P-MAP-2's first half without implicating detection at all. Keeping them separate lets a failure point at the right function.
- Requirement 18.2's "accept... only when" and 18.3's "Suggestions... pass the Map_Validator" are not split into two properties under the P-MAP-2 ticket ID, because the ticket itself (`requirements.md` 18.1–18.3) names only two properties and groups 18.2/18.3 under the one ID `P-MAP-2`; the design keeps that grouping rather than inventing a third ID the ticket does not use.
- Requirement 18.4 (≥300 runs), 18.5 (generator coverage: seven languages, blank/duplicate headers, whitespace/NFC/NFD/script coverage) and 18.6 (planted bug per property with counterexample and seed) are test-configuration and process requirements, not properties themselves — satisfied by Test Configuration and the planted-bug table below, the same split `ingest-csv`'s and `ingest-xlsx`'s designs use for their own ticket-mandated run counts and planted-bug records.

### Test configuration

- **Library**: fast-check 4.10.2, `numRuns` at least 300 per Requirement 18.4.
- **Domain arbitraries**, no bare `fc.string()` (the existing `mapping.property.test.ts` already builds these; this section documents the shape rather than proposing a new one):
  - `header`: a union of alias words from every one of the seven Alias_Table languages (`name`, `Firmenname`, `Adresse 2`, `住所`, `Dirección`, `PLZ`, `Straße`, `IBAN`, `Konto`, …), plain unrelated words, the blank header `""`, and a bounded `fc.string()` fallback for header shapes the alias list cannot anticipate (duplicated headers arise naturally from repeating the same drawn value across columns in the table generator).
  - `cell`: IBAN-shaped strings (valid mod-97 examples and near-misses), ISO 3166 alpha-2 codes and non-codes, postcode-and-town-shaped text, and free text mixing Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics; NFC and NFD forms of the same text; whitespace runs of 3 or more, tabs and non-breaking spaces — the steering's standard corpus, reused here even though no field-length limit applies to a mapping sample cell, for the same reason `ingest-xlsx`'s design reuses it: one corpus stresses every codec and detector consistently.
  - `table`: 1 to 8 columns of `header`, 0 to `SAMPLE_ROWS`+extra rows of `cell` per column (so Property 1's "rows after 50 don't matter" clause has rows to add), with a configurable fraction of columns shaped to trigger each detection signal (IBAN share, country-code share, blank-header position) so the generator reaches every branch of `detectColumns`, not just the header-alias path.
  - `columnMap`: `columnCount` from 0 to 12, a list of `{column, role}` drawn with a configurable duplicate rate (same column or same role repeated) and a configurable "address lines out of order" rate, so the generator produces both valid and each invalid shape `validateMap` must reject.
- **Test files**: `apps/server/src/modules/ingest/mapping/mapping.property.test.ts` (exists) holds both properties; test names contain `P-MAP-1` and `P-MAP-2` verbatim. Each tagged in a comment above its test: `**Feature: column-mapping, Property <n>: <property text>**`.
- **Planted bug per property**, restored after its counterexample and seed are recorded in `docs/kiro-usage.md` and the table below:

| Property | Planted bug | Caught | Seed |
|---|---|---|---|
| P1 (P-MAP-1) | `detectColumns` reads `rows` instead of `rows.slice(0, SAMPLE_ROWS)`, so a row appended after 50 changes a value-shape signal (`ibanChecksum`/`countryCodes`) | run 1 | 20261205 |
| P2 (P-MAP-2) | `validateMap`'s address-order check uses `.some` against `ADDRESS_LINE_ROLES.slice(0, lines)` with `lines` the *count* of address roles held rather than the *highest numbered* one held, so `addressLine1` + `addressLine3` (skipping 2) wrongly passes | run 1 | 20261205 |

## Error Handling

- `Mapping_Get` on a non-`uploaded` batch: not an error — returns the stored data as-is (the screen itself shows the batch's current state per Requirement 15.4; the API does not refuse a read).
- `Mapping_Get`/`Mapping_Put` with no session: 401. `Mapping_Put` with no/invalid CSRF: 403. Caller outside the workspace: 404. Caller without reviewer rights: 403. (Requirement 12.)
- `Mapping_Put` body failing the zod schema: 400, no `reason` field (the schema error is enough; not echoed verbatim per the problem-response convention of never echoing request content).
- `Mapping_Put` with a `MapProblem` from `validateMap`: 422, `reason` set to the `MapProblem`.
- `Mapping_Put` with an unknown pack id/version: 422 `mapping.pack_unknown`. Form not allowed by the pack: 422 `mapping.form_not_allowed`. Unknown sheet: 422 `mapping.sheet_unknown`.
- `Mapping_Put` on a batch not `uploaded`, or on a `pain001`/`mt101` batch: 409, no `reason` field.
- `Mapping_Put` naming the same `(sha256, pack, version, form)` as another batch: 409 with `batchId`.
- Upload with `mapping=review` on a `pain001`/`mt101` file: 422, no batch written. **This is R11.3, decided in requirements.md**: a payment file's mapping is fixed by the message format, so a review request on one is refused outright rather than silently ignored or silently treated as `auto`.
- Any 4xx from `Mapping_Put` (steps 1–6 of its Components description): the batch, its Stored_Map and the job queue are left exactly as they were (Requirement 7.6, 8.4) — the validation, pack/form and dedup checks all run before the transaction opens.
- A transaction failure during the confirm (step 7): the batch stays `uploaded`, no Parse_Job is enqueued (Requirement 9.4) — standard `withTx` rollback, not a new recovery path.
- Mapping screen: API failure on `Mapping_Get` or `Mapping_Put` shows the ErrorState with a trace id and "Try again", keeping the person's chosen roles in memory rather than discarding them (Requirement 15.3).

## Testing Strategy

**Unit tests** (`apps/server/src/modules/ingest/mapping/*.test.ts`):

- `detect.test.ts` (exists): the alias table's coverage per language; the German-header fixture (Requirement 2.5: `Name`/`Straße`/`PLZ`/`Ort`/`Land` → `name`/`street`/`postcode`/`town`/`country`); the four-unnamed-column fixture (Requirement 4.1–4.2); an IBAN-shaped column under an `account` header (Requirement 3.2) versus under a `name` header (not overridden, Requirement 3.4); a role already taken by an earlier column (Requirement 4.4's `taken`); a column with no signal at all (`noMatch`); detection on every CSV fixture of M2-01 and every XLSX fixture of M2-02 (Requirement 19.1) plus the two new M2-05 fixtures (`german-headers.csv`, `unnamed-address.csv`, `fixtures/ingest/mapping/`).
- `confirm.test.ts` (new, alongside the existing `detect.test.ts`): one example per `MapProblem` (`column_twice`, `role_twice`, `address_order`, `no_address`, `column_unknown`); `storedMap`'s exact output shape (`@mapping`, `@sheet`, role keys only, `ignore` dropped); `mappingState`'s three outcomes including an unrecognized `@mapping` value falling back to `auto`; `assignmentsOf` dropping a Stored_Map key whose Column_Key no longer matches the table (a header renamed since confirmation); `extractionMap` never including `iban`/`account`.
- `columns.test.ts` (new): `columnsFor` on a confirmed map substitutes `columnKeys` for headers; on a pending/null map falls through to `defaultColumnMap`; `parseEntry`'s three outcomes against every `(status, mappingState)` combination Requirement 10.1 and the `ingest` spec's state machine make reachable.
- `routes.test.ts` (or colocated with the integration suite below): the zod-openapi document actually describes both routes (Requirement 6.7) — a contract test resembling the existing `openapi.contract.test.ts`.

**Property tests**: P-MAP-1 and P-MAP-2 as specified above, each ≥300 runs, each with a planted-bug record in `docs/kiro-usage.md`.

**Integration tests** (`apps/server/test/integration/mapping.test.ts`, new, local Postgres, Requirement 20):

- A valid `Mapping_Put` moves the batch to `parsing` and enqueues exactly one Parse_Job, both inside the same transaction (checked by reading the job queue and the batch row after commit, matching the pattern `ingest-csv`'s and `ingest-xlsx`'s own integration suites use) (Requirement 20.1).
- Replaying the same `Idempotency-Key` returns the first response and creates no second Parse_Job (Requirement 20.2).
- A duplicate `(sha256, pack, version, form)` answers 409 with the existing batch's id (Requirement 20.3).
- A form the pack does not allow answers 422, `reason: "mapping.form_not_allowed"`, `application/problem+json` (Requirement 20.4).
- `Authz_Matrix_Test` entries for both `Mapping_Get` and `Mapping_Put`: 404 for a user of another workspace, 401 with no session, 403 with no CSRF token on the PUT (Requirement 20.5, 12.6) — new rows in `apps/server/src/authz/matrix.ts` plus the corresponding cases in `apps/server/test/integration/authz-matrix.int.test.ts`.
- Re-running the Parse_Job for the same batch leaves the stored Records unchanged (Requirement 10.5) — the existing idempotent-by-`(batch, pack, parse, 0)` job key, exercised once more for the mapped case.

**End-to-end** (`apps/web/e2e/column-mapping.spec.ts`, new, Playwright, local stack, Requirement 21):

- Upload a CSV with `mapping=review`, accept the suggestions, pick a pack and a form, confirm, and reach the batch status page using only the keyboard (`Tab`, arrow keys, `Ctrl+Enter`) (Requirement 21.1, 16.1–16.4).
- The empty state (no columns), the loading state (skeleton rows, "Matching columns") and the error state (API failure, trace id, "Try again") each screenshotted to `.review/` (Requirement 21.2, 15.1–15.3).
- An `@axe-core/playwright` scan of the Mapping_Screen reports no WCAG 2.2 AA violation (Requirement 21.3, 16.6).

**Web unit/component tests** (`apps/web/src/features/mapping/*.test.tsx`, new):

- `data-testid`s present and correct: `mapping-role-<column>` per row (Requirement 13.4), `mapping-pack` (14.3), `mapping-form` (14.6), `mapping-confirm` (14.8).
- The role-swap behavior (Requirement 13.6): picking a Role already held by another row moves it there, sets the vacated row to `ignore`, and announces the swap in a polite live region — a copy-sync'd string (`upload.mapping.swapped`, already in `docs/design/screens/upload-and-mapping.md`'s Copy table).
- The `fail` state when no Address_Line_Role, `street` or `country` is mapped (Requirement 13.7); Confirm's `aria-disabled` and tooltip while `validateMap` returns a Map_Reason (Requirement 13.8).
- No literal JSX text in any file under `features/mapping/` (Requirement 17.3, the existing `no-literal-strings` lint rule extended to this directory) and no key used by the screen missing from `en.json` (Requirement 17.4) — both enforced the same way the existing web test suite already enforces them for other features.
- `Copy_Sync` (`apps/web/scripts/sync-copy.mjs`) picks up every `upload.mapping.*`/`upload.pack.*`/`upload.form.*` key already in `docs/design/screens/upload-and-mapping.md`'s Copy table (Requirement 17.2) — no new keys need inventing beyond what that table already lists, since the screen spec predates this design and already names them.

**Out of this spec's test scope** (owned by the `ingest` spec's integration suite): the shared upload guard checks (ZIP/XML/size), the shared daily row quota, and the parse worker's timeout/crash paths — all already proven once for CSV/XLSX uploads and shared infrastructure here.

## Requirements Traceability

| Requirement | Design element |
|---|---|
| R1 (detect a role for every column) | `Mapping_Detector` (Components); `detect.test.ts` |
| R2 (header aliases) | `aliases.ts` Alias_Table (Components); `detect.test.ts` German-header case |
| R3 (value-shape detection) | `detectColumns` signal order (Components); `detect.test.ts` IBAN/country-code cases |
| R4 (position fallback, `ignore`) | `detectColumns` passes 2–3 (Components); `detect.test.ts` unnamed-address case |
| R5 (Map_Validator) | `confirm.ts` `validateMap` (Components); P-MAP-2; `confirm.test.ts` |
| R6 (`Mapping_Get`) | Mapping_Api — `Mapping_Get` (Components); `routes.test.ts`; integration tests |
| R7 (`Mapping_Put` rejections) | Mapping_Api — `Mapping_Put` steps 1–5 (Components); Error Handling; integration test 20.4 |
| R8 (refuse unmappable batch) | Mapping_Api — `Mapping_Put` steps 2, 6 (Components); Error Handling; integration test 20.3 |
| R9 (confirm transaction) | Mapping_Api — `Mapping_Put` steps 7–9 (Components); integration tests 20.1–20.2 |
| R10 (parse with confirmed map) | `columns.ts` `columnsFor`/`parseEntry` (Components); `columns.test.ts`; integration test (R10.5) |
| R11 (hold parse for review) | Upload integration — `mapping` field (Components); Error Handling (R11.3) |
| R12 (authz) | Mapping_Api authz (Components); `Authz_Matrix_Test` entries; integration test 20.5 |
| R13 (mapping table UI) | Mapping_Screen (web, Testing Strategy); component tests |
| R14 (sheet/pack/form pickers) | Mapping_Screen (web); component tests |
| R15 (empty/loading/error states) | Testing Strategy — e2e states; Error Handling |
| R16 (keyboard/a11y) | Testing Strategy — e2e axe scan and keyboard path |
| R17 (i18next keys) | Testing Strategy — web unit tests, Copy_Sync |
| R18 (properties) | Correctness Properties; Test configuration; planted-bug table |
| R19 (fixture detection) | `detect.test.ts` fixture cases; `fixtures/ingest/mapping/` |
| R20 (API integration proof) | Testing Strategy — integration tests |
| R21 (screen e2e proof) | Testing Strategy — Playwright spec |
| R22 (traceability) | This table; `docs/kiro-usage.md`; `ui-reviewer` gate (web, out of this design's test scope) |

## As-built notes (M2-05)

Where this section and the text above differ, this section is right. Kiro wrote the text above while
the pure modules were being written; Claude Code finished the rest from the tasks and recorded here
what was built.

**Kiro's five points, answered**
- Problem types: `about:blank` with a `reason` field (as M2-01's 422), no new URNs. The web app maps
  `reason` to copy (`CONFIRM_REASONS` in `features/mapping/MappingScreen.tsx`).
- R11.3 (`mapping=review` on a payment file): not a 422. A payment file is always parsed at upload
  (`review` applies to `master_list` batches only); its `GET …/mapping` answers `editable: false` and
  its `PUT` answers 409. The integration test "a payment file's mapping is fixed by its format"
  proves it.
- The swap: choosing an input another column holds gives that column this column's previous input
  (`assignRole`, web), announced in a polite live region. `Not read` is never swapped.
- Web-side validator: not a copy of `validateMap`. The screen cannot produce a column with two roles
  or a role on two columns (one Select per column plus the swap), so it checks only what the person
  can still get wrong: no address part and no country (`mapRequired`) and address lines with a gap
  (`addressOrder`) (`checkRoles`, `apps/web/test/mapping.test.ts`). The server validates everything
  again (P-MAP-2).
- `@4x35/rulepacks`: this ticket does not hold the lock on `package-lock.json`, so `apps/server`
  does not declare the dependency. It imports the workspace package through the npm workspace link
  (`node_modules/@4x35/rulepacks`), with a TypeScript project reference in
  `apps/server/tsconfig.json`, and the Dockerfile's runtime stage copies `packages/rulepacks`
  (`package.json`, `dist`, `packs`). BL-01 logs the declaration for the lock holder. Task 2 is done
  that way.

**As built**
- Endpoints follow the existing API: `GET|PUT /api/v1/workspaces/{id}/batches/{batchId}/mapping`
  (the authZ middleware takes the workspace from `/workspaces/{id}`). Both are `reviewer`,
  workspace-scoped, token `null` in `authz/matrix.ts`.
- `GET` works in every state except `purged` (409). It previews in the parse worker
  (`previewTableInWorker`, mode `preview`: headers, the first 50 rows, the row count, the sheets) and
  answers 422 with the reader's `reason` when the file or the sheet cannot be read
  (`xlsx.no_header` for a sheet without a header row).
- `PUT`: pack, form, sheet and map are checked before the transaction (the preview must not hold the
  row lock); inside it the batch is locked, its state and the dedup key are checked, then the
  transition with `column_map`, pack and form, the audit event `batch.mapping_confirmed` (roles,
  pack, form; never a header or a cell) and the parse job, keyed `(batch, <pack ref>, parse, 0)`.
  A failing enqueue rolls everything back (integration test "same transaction").
- `Idempotency-Key` handling (`middleware/idempotency.ts`) now covers PUT as well as POST.
- Parse jobs: `parseEntry` lets a job start on `uploaded` (not pending) or continue on `parsing` with a
  confirmed map; `columnsFor` reads by column key for a confirmed map (so `location.columns` holds
  keys such as `#2`) and keeps M1-07's header names otherwise. Structuring still runs
  `core-minimal@0.1.0` whatever pack the batch names: evaluating a rule pack is later work.
- The batch resource gains `format` and `mapping` (`auto | pending | confirmed`).
- The web upload sends `mapping=review` for `.csv` and `.xlsx` and opens the mapping screen; it now
  takes `.csv`, `.xlsx`, `.xml` and `.txt`.

**Properties and planted bugs** (`mapping.property.test.ts`, 300 runs each)
- P-MAP-1, seed 20261205. Besides determinism, it appends 20 rows of a strong shape (`DE`, `NL` or an
  IBAN) after the first 50 and expects the same result. Planted bug: detection reads 60 rows
  (`rows.slice(0, SAMPLE_ROWS + 10)`). Caught at seed 20261205, counterexample headers
  `["name","name","name","","","name"]`, no rows, tail cell `DE`.
- P-MAP-2, seed 20261206. Planted bug: `validateMap` accepts a role on two columns. Caught at seed
  20261206, counterexample `[{column 1, account}, {column 0, account}, {column 2, buildingNumber}]`.

**Tests as built**
- `apps/server/src/modules/ingest/mapping/{detect,columns}.test.ts`, `mapping.property.test.ts`
- `apps/server/test/integration/mapping.test.ts` (AC 3), `apps/server/test/integration/authz-matrix.test.ts`
  (AC 4 cells), plus the mapping routes in `test/authz-matrix.int.test.ts`, the PUT in
  `test/identity.int.test.ts` (P-csrf-required) and `batch.mapping_confirmed` in `test/audit.int.test.ts`
- `apps/web/test/mapping.test.ts` (roles, copy keys), `no-literal-strings.test.ts` now covers `features/`
- `apps/web/e2e/column-mapping.spec.ts` (AC 5–7); the root `playwright.config.ts` re-roots the web
  config so the gate runs from the repository root
- Where `tasks.md` names a test file that was not written: `confirm.test.ts` (each `MapProblem` is
  proved through the API in `mapping.test.ts`, and `storedMap`, `mappingState` and `extractionMap` in
  `columns.test.ts` and `detect.test.ts`); `rulepacks-dep.test.ts` (the dependency is not declared,
  see above); `purity.test.ts` (the pure modules import only `@4x35/core`, the pure `@4x35/formats`
  codecs and each other; `routes.ts` and `packs.ts` are the I/O side). Tasks 17 (design review) and
  18 (final gate) are ticked in the PR, not here.
