Thin slice (M1-07). Extended by M2 (M2-22 corrected artefacts).

# Design Document

## Overview

**M1-07.** M1-07 (ADR 0003, 0006, 0008, 0013) adds the export: the original file unchanged and a findings CSV, both stored in `exports` with sha256 and actor. No change is approved yet, so nothing is corrected. Decisions below are fixed and not reopened.

## Architecture

**M1-07.**

```mermaid
flowchart LR
    web["Web export screen"] --> create["POST /batches/{batchId}/exports"]
    create --> build["export/build.ts"]
    build --> repo["workspace-scoped repository: batch bytes, records, latest proposals"]
    build --> esc["core/export/escape-cell.ts (pure)"]
    build -- "one tx: two rows" --> exp[("exports")]
    web --> dl["GET /batches/{batchId}/exports/{exportId}"]
    dl --> exp
```

## Components and Interfaces

**M1-07.**

### Export_Service (`apps/server/src/export/{routes,build}.ts`)
- `POST /api/v1/workspaces/{id}/batches/{batchId}/exports`, role reviewer or owner, through the workspace-scoped repository layer. In one transaction it inserts two `exports` rows with `sha256` (hex of the row's bytes), `actorId` and `actorKind` of the requester:
  - kind `original`: the uploaded bytes of the batch, copied unchanged.
  - kind `findings-csv`: the Findings_CSV.
- Response: `{ exports: { id, kind }[] }`. An unknown batch or foreign workspace gives a 404 problem+json.
- `GET .../exports/{exportId}` returns the row's `bytes` with `Content-Type` `text/csv; charset=utf-8` for `findings-csv` and `text/csv` for `original`, and `Content-Disposition: attachment`. An export that is not of that batch and workspace gives 404.
- The export is built on request from stored bytes and records. No slow background work is needed for the thin slice (50 records, ≤ 10 MB file).

### Findings_CSV
Header: `location`, `findings`, `proposed (not approved)`. One row per record, in record order. `location` is the record's cell location (row, columns) from the original file. `findings` lists the ids of the `core-minimal@0.1.0` checks that fail for the record (health-report spec), joined by a space. The Proposed_Column holds the latest proposed `Ctry` value, or an empty cell. Each cell goes through `escapeCell`, then CSV quoting, through the core `csvLine` helper. Rows end with CRLF.

### Escape_Cell (`packages/core/src/export/escape-cell.ts`, pure)
Already exists in `packages/core` (added during M1-07 work, exported from `packages/core/src/index.ts` with `FORMULA_PREFIXES`, `quoteCsv` and `csvLine`, tested in `packages/core/test/escape-cell.property.test.ts`). This spec reuses it and adds no second copy.
```ts
function escapeCell(value: string): string; // prefixes "'" when value starts with = + - @ tab CR
```
M1-08 makes it the single function every CSV or XLSX writer uses.

### Export_Screen (`apps/web/src/routes/`)
Built with the M1-06 components. A button creates the export; two download links appear. Empty, loading and error states, i18n keys in `en.json`, keyboard paths.

### AuthZ
Both routes are added to `apps/server/src/authz/matrix.ts`: `POST /api/v1/workspaces/{id}/batches/{batchId}/exports` as `{access: "reviewer", workspace: true}` and `GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}` as `{access: "session", workspace: true}`.

## Data Models

**M1-07.** Uses the existing `exports` table (`packages/db/src/schema/export.ts`): `id`, `batch_id`, `kind`, `bytes`, `sha256` (CHECK 64 lower-case hex), `actor_id`, `actor_kind`, `at`. No schema change: `kind` is free text until M2-22 defines the set and its CHECK. M1-07 writes `original` and `findings-csv`. Exports are new rows, never updated.

## Correctness Properties

**M1-07.**

*A property is a characteristic that holds across all valid executions. It bridges the human-readable requirements and machine-checked guarantees.*

The remaining criteria (row counts, 404, authZ, CSV shape) vary little with input and are tested as examples.

### Property 1: Original bytes unchanged (P-original-bytes-unchanged)

FOR ALL uploaded files, THE Export_Service SHALL satisfy: the sha256 of the Original_Artefact equals the Upload_Sha256, and the downloaded bytes equal the uploaded bytes.

**Validates: Requirements 2.1, 2.2**

- **Test**: `apps/server/test/slice.int.test.ts`, name contains `P-original-bytes-unchanged`, real Postgres. The e2e `apps/web/e2e/thin-slice.spec.ts` asserts the same on the fixture.
- **Library**: fast-check 4.10.2. `numRuns`: 20, since each run uploads and exports through real Postgres. The ticket names none.
- **Domain arbitrary**: `uploadedCsvBytes` builds UTF-8 CSV with a header and rows from the shared `addressLine` arbitrary (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD, whitespace runs of 3 or more, tabs, non-breaking spaces), lengths 15/16/17, 34/35/36 and 69/70/71, with and without a BOM, LF, CRLF and CR line ends, with and without a final newline, and cells that start with `=`, `+`, `-`, `@`, tab or CR.
- **Planted bug**: the build step decodes the bytes to text and re-encodes them (normalising to NFC or line ends, or dropping the BOM), or passes the original through `escapeCell`. The counterexample and seed are recorded in `docs/kiro-usage.md` before the real byte copy is restored.

### Property 2: Escaped cells are formula-safe (P-escape-cell-safe)

FOR ALL cells, THE Escape_Cell SHALL satisfy: the result starts with none of `=`, `+`, `-`, `@`, tab or carriage return; a cell that starts with one of them becomes `'` plus the cell; every other cell is returned unchanged.

**Validates: Requirements 4.2, 4.3, 4.4**

- **Test**: `packages/core/test/escape-cell.property.test.ts`, name contains `P-escape-cell-safe`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS` from `packages/core/test/arbitraries.ts`, at least 1000. The ticket gives no number for this property; the 1,000 minimum of the other M1-07 property is used.
- **Domain arbitrary**: `cell` mixes the shared `addressLine` arbitrary with the same line prefixed by each of `FORMULA_PREFIXES`, and fixed cases (`=SUM(A1:A2)`, `+1`, `-1`, `@cmd`, `\t=1`, `\r=1`, empty).
- **Planted bug**: an escaper that handles `=`, `+`, `-`, `@` and forgets tab and carriage return. The test `P-escape-cell-safe: the planted bug (tab and CR forgotten) is caught` keeps it permanently and prints the seed (7072) and the counterexample. Both are recorded in `docs/kiro-usage.md`.

## Error Handling

**M1-07.**

- Unknown batch, foreign workspace or an export of another batch: 404 problem+json.
- A failure while inserting either row rolls back both rows.
- Export request failure in the UI: error state with a readable reason.

## Testing Strategy

**M1-07.** Examples in `apps/server/test/slice.int.test.ts` on `apps/server/test/fixtures/m1-slice-50.csv`: two rows with sha256 and actor, rollback leaves no row, findings CSV has 50 rows and the three headed columns, no proposed value outside the Proposed_Column, a record without a country span has an empty Proposed_Column, download returns the stored bytes, 404 cases, and the authZ matrix test. `csvLine` is covered in the core escape test. Playwright `thin-slice.spec.ts` downloads both artefacts and checks the original's sha256 against the upload's.

Note: ticket criterion 5 says the findings CSV contains no value outside the Proposed_Column that is not from the original row. The `findings` column holds check ids, which are not original values, so R3.4 is stated as "no proposed value outside the Proposed_Column". Confirm this reading at review.

---

# M2-22: corrected payment file, corrected list, audit report

Extends the M1-07 design above. M1-07 content is unchanged and kept for history; this section
documents the code on the branch for M2-22 (`packages/core/src/export/{payment-file,master-list,
audit-report}.ts`, `packages/core/test/export/*.property.test.ts`, `apps/server/src/modules/export/
{routes,service,repository,job}.ts`, `drizzle/0013_exports_kinds.sql`) and notes where it supersedes
M1-07 (R20.9–R20.11). Sources: `.github/plan/M2-22-export-artefacts.md`, `docs/design/screens/
export.md`, `.kiro/specs/preflight/design.md` (the pre-flight run this export reads), ADR 0004,
0010, 0011.

### Overview

An export request builds every artefact of a batch in one pass: the corrected payment file
(pain.001.001.03/.09 by byte splice of `PstlAdr`, MT101 by the M2-04 field writer, pain.001.001.12
none), the corrected master list (CSV/XLSX, original bytes plus new columns), the audit report (CSV
and JSON), the unchanged original, and — for CSV batches only, kept from M1-07 — the findings CSV.
All artefacts of one request share one `Export_Set` (`exports.set_id`) and are written as new rows
in one transaction with the `export.created` audit event; nothing already stored is ever modified.
A batch of 500 records or fewer builds in the request; a larger batch is built by the
`export.build` job, enqueued in the same transaction that returns 202.

### Architecture

```mermaid
flowchart LR
    screen["Export_Overview_Screen"] --> create["POST .../batches/{batchId}/exports"]
    screen --> overview["GET .../batches/{batchId}/exports"]
    screen --> dl["GET .../exports/{exportId}/download"]
    create --> svc["export/service.ts: runExport"]
    svc -- "<=500 records" --> tx1[("one tx: exports rows\n+ export.created audit\n+ batch -> exported")]
    create -- "> 500 records" --> job["enqueue export.build\n(batch, pack, export.<setId>, 0)"]
    job --> svc
    svc --> pf["core/export/payment-file.ts\n(pure: buildPaymentFile)"]
    svc --> ml["core/export/master-list.ts\n(pure: buildMasterList)"]
    svc --> ar["core/export/audit-report.ts\n(pure: auditReportCsv/Json)"]
    pf -- "writer" --> m203["@4x35/formats: splice, replaceMsgId (M2-03)"]
    ml -- "writer" --> m201m202["@4x35/formats: writeCsv (M2-01), writeXlsx (M2-02)"]
    svc -- "MT101" --> m204["@4x35/formats: renderField50F/59F, spliceFields (M2-04)"]
    svc --> xsd["xmllint-wasm --nonet (server, pinned XSD)"]
    svc --> repo["export/repository.ts\n(workspace-scoped: batches, records,\nproposals, decisions, preflightRuns, exports)"]
    repo --> db[("exports, batches, preflight_runs\n(read-only here)")]
```

`packages/core/src/export/*` stays pure (no I/O, no `@4x35/formats` import): the M2-03/M2-01/M2-02/
M2-04 writer functions are injected parameters. Only `apps/server/src/modules/export/service.ts`
does I/O: it reads the workspace-scoped repository, calls the injected writers, runs the XSD check,
and writes the `exports` rows.

### Components and Interfaces

#### Payment_File_Builder (`packages/core/src/export/payment-file.ts`, pure, built)

```ts
export const PAYMENT_FILE_WRITABLE = ["pain.001.001.03", "pain.001.001.09"] as const;

export interface PartySplice {
  readonly partyId: string;
  readonly byteStart: number;
  readonly byteEnd: number;
  /** The rendered PstlAdr of an applied party; null keeps the original bytes (R8.3). */
  readonly afterXml: string | null;
}

export interface SpliceEditPlan {
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly xml: string;
}

/** The M2-03 writer, injected (R8.5): core imports no I/O, framework or @4x35/formats module. */
export interface PaymentFileWriter {
  splice(original: Uint8Array, edits: readonly SpliceEditPlan[]): Uint8Array;
  replaceMsgId(bytes: Uint8Array, newMsgId: string): Uint8Array;
}

export type PaymentFileRefusal = "version_read_only" | "signature_unconfirmed";

export interface PaymentFileRequest {
  readonly version: string;
  readonly signed: boolean;
  readonly confirmSignature: boolean;
  readonly newMsgId: string | null;
}

/** Why no corrected file can be built, or null when it can (R11.1, R10.1, R10.5). */
export function paymentFileRefusal(r: PaymentFileRequest): PaymentFileRefusal | null;

/** One splice edit per applied party, sorted by byte offset; unapplied parties keep their bytes (R8.1, R8.3). */
export function paymentFileEdits(parties: readonly PartySplice[]): SpliceEditPlan[];

export interface PaymentFileBuild {
  readonly bytes: Uint8Array;
  readonly edits: readonly SpliceEditPlan[];
  readonly changed: number; // R8.7: Export_Meta counts
  readonly total: number;
  readonly newMsgId: string | null;
}

/** Address splice, then the optional MsgId replacement on the result (R10.3, R10.4). Throws on refusal. */
export function buildPaymentFile(
  original: Uint8Array,
  parties: readonly PartySplice[],
  request: PaymentFileRequest,
  writer: PaymentFileWriter,
): PaymentFileBuild;
```

`unchangedSegments` (same file) is the E1 test's oracle helper: it slices the original and the
output at the gaps between edits, so the property test can assert the gaps are byte-identical
without re-implementing the splice logic.

#### Master_List_Builder (`packages/core/src/export/master-list.ts`, pure, built)

```ts
export const EXPORT_ROW_STATUSES = ["approved", "edited", "unknown", "needs_review"] as const;
export const STATUS_COLUMN = "4x35 status"; // R15.3: appended after the address columns
export const HYBRID_COLUMNS = ["TwnNm", "Ctry", "AdrLine1", "AdrLine2"] as const; // R15.2

/** Hybrid: HYBRID_COLUMNS then any other structured element a decided record holds (R15.2). */
export function newColumns(form: TargetForm, extra?: readonly string[]): readonly string[];

export interface ListField { readonly element: string; readonly index: number; readonly value: string }
export interface ListRecord {
  readonly row: number; // the writer's row key: CSV ParsedRow.index, XLSX sheetRow
  readonly status: string;
  readonly fields: readonly ListField[]; // the latest Proposal's fields; empty when there is none
}

/** approved/edited -> that status; unknown -> unknown; anything else -> needs_review (R15.5). */
export function exportRowStatus(recordStatus: string): ExportRowStatus;

export interface MasterListPlan {
  readonly columns: readonly string[];
  readonly valuesByRow: ReadonlyMap<number, readonly string[]>;
  readonly changed: number; // R15.6: rows given values
  readonly total: number;
  readonly counts: Readonly<Record<ExportRowStatus, number>>;
}

export function planMasterList(form: TargetForm, records: readonly ListRecord[]): MasterListPlan;

/** The M2-01/M2-02 writer, injected (R14.5): original bytes + appended columns, or its findings. */
export type MasterListWriter = (
  original: Uint8Array,
  columns: readonly string[],
  valuesByRow: ReadonlyMap<number, readonly string[]>,
) => { readonly ok: true; readonly bytes: Uint8Array } | { readonly ok: false; readonly findings: readonly unknown[] };

export function buildMasterList(
  original: Uint8Array,
  form: TargetForm,
  records: readonly ListRecord[],
  writer: MasterListWriter,
): { readonly ok: true; readonly bytes: Uint8Array; readonly plan: MasterListPlan }
  | { readonly ok: false; readonly findings: readonly unknown[] };
```

Only `approved`/`edited` records get values (`rowValues`, same file); `unknown` and
`needs_review` (undecided or any other status) get empty address cells and only the status cell
filled (R15.5, R23.3: a field with no provenance stays empty). Each cell the writer places is
escaped by the M2-01/M2-02 writer through `escapeCell`/`csvLine`; original cells are never passed
through it (R16.1–R16.4).

#### Audit_Report_Builder (`packages/core/src/export/audit-report.ts`, pure, built)

```ts
export const DECIDED_STATUSES = ["approved", "edited", "unknown"] as const;
export const isDecided = (status: string): boolean; // R17.2

export interface AuditPackSource { readonly title: string; readonly url: string; readonly retrieved: string }
export interface AuditPack { readonly ref: string; readonly sources: readonly AuditPackSource[] } // R17.4, R23.1
export interface AuditArtefact { readonly kind: string; readonly fileName: string; readonly sha256: string; readonly size: number } // R17.5
export interface AuditField { readonly element: string; readonly index: number; readonly value: string; readonly provenance: string }
export interface AuditRecordInput {
  readonly recordId: string;
  readonly location: string;
  readonly status: string;
  readonly before: readonly string[]; // original lines, unchanged (R17.3)
  readonly after: readonly AuditField[]; // latest Proposal's elements with provenance
  readonly decision: string | null;
  readonly approver: string | null;
  readonly actorKind: string | null;
  readonly decidedAt: string | null;
}
export interface AuditSignature {
  readonly signed: boolean;
  readonly confirmed: boolean; // R10.2
  readonly confirmedBy: string | null;
  readonly newMsgId: string | null; // R10.3
}
export interface AuditInput {
  readonly batch: { readonly id: string; readonly fileName: string; readonly format: string; readonly sha256: string };
  readonly pack: AuditPack;
  readonly generatedAt: string;
  readonly actor: { readonly id: string; readonly kind: string };
  readonly artefacts: readonly AuditArtefact[]; // every artefact of the set except the audit report itself
  readonly records: readonly AuditRecordInput[];
  readonly signature: AuditSignature | null;
  readonly notes: readonly string[];
}

export function auditRecords(input: AuditInput): AuditRecordInput[]; // decided records only, in order (R17.2)
export function auditReportJson(input: AuditInput): AuditReportJson; // R17.1
export function auditReportCsv(input: AuditInput): string; // R17.1, CRLF line ends
```

The builder takes every hash as input (R17.8: it performs no hashing I/O itself — the server
computes `sha256Hex` and passes the results in). `auditReportCsv`'s cells go through `csvLine`
(`escape-cell.ts`, M1-07), so any `before`/`after`/`note` text that starts with a formula prefix is
escaped the same way a new master-list cell is.

#### Export_Service (`apps/server/src/modules/export/{routes,service,repository,job}.ts`)

`service.ts` → `runExport(tx, caller, batchId, setId, request)` is the one function both the
in-request path and the job call. It:

1. Loads the batch through the workspace-scoped repository (`export/repository.ts`), locked, and
   checks `exportable()` (R18.7–R18.9, R20.3): `gone` if purged, `not_ready` if the batch's status
   is outside the format's allowed set, `no_preflight` if the batch is pain.001 with no pre-flight
   run yet (R8.6).
2. Re-checks the stored upload's sha256 against its `batches.sha256` column before building
   anything (defence in depth for R20.4 — the original is never modified, so this should never
   mismatch; a mismatch throws rather than exports a wrong artefact).
3. Builds the format-specific artefacts:
   - **pain.001** (`buildPain001`): reads the latest `preflight_runs` row (`no_preflight` if none),
     maps each `after`-`applied` party from the stored run results to a `PartySplice`
     (`afterXml`/byte range), calls `paymentFileRefusal` then `buildPaymentFile` with
     `{splice, replaceMsgId}` from `@4x35/formats`, then **before storing**, XSD-validates the
     result with `xmllint-wasm --nonet` against the pinned schema of the file's version
     (`xsdText`/`validateXsd`, `packages/formats`). A file that fails the check, or that cannot be
     checked because the pinned XSD is missing, is **not offered**: no `payment-file` row is
     written and the reason is recorded in the Export_Set's notes (R9.2, R9.3) — the general rule
     stated once: *a file that fails the XSD check or cannot be checked is never offered for
     download.* `pain.001.001.12` and a `version_read_only` refusal add a note and build nothing
     (R11.1). A signed file with no `confirmSignature` refuses the whole export (`signature_
     unconfirmed`, R10.1); `newMsgId` requested on an unsigned file refuses it (`msgid_unsigned`,
     R10.5). The audit rows for this path are one per **applied party**, carrying the linked
     master record's latest decision and provenance (R17.3).
   - **MT101** (`buildMt101`): for every `approved`/`edited` record, renders the field through the
     M2-04 writer (`renderField50F` for the debtor, `renderField59F` for a creditor) and splices
     only that field's byte range (`spliceFields`); every non-address field is untouched (R12.2). A
     writer refusal keeps the party's original field and adds a note; it does not fail the export.
   - **CSV/XLSX** (`buildList`): builds the `ListRecord[]` from the batch's records and their
     latest Proposal, `planMasterList`, then `writeCsv`/`writeXlsx` (M2-01/M2-02) with the original
     bytes, columns and values (R13.1, R14.1). CSV batches additionally get the M1-07
     `findings-csv` artefact (kept — see Supersession below).
4. Adds the unchanged `original` artefact (`batch.original`, hash already known) and, for CSV, the
   `findings-csv` artefact.
5. Builds `AuditInput` from the format-specific `Built.records`/`pack`/`signature`/`notes` plus the
   hashes of every other artefact just built (`sha256Hex`), and appends `audit-csv`/`audit-json`.
6. Inserts every artefact as one `exports` row each, same `setId`, in the given transaction
   (`r.insert`), writes the `export.created` audit event with `{setId, exports: ["id:kind:sha256",
   ...], signatureConfirmed?, newMsgId?}` — ids, kinds and hashes only, never a payment value
   (R16.6-equivalent discipline from the preflight spec, carried here) — and transitions the batch
   to `exported` only along `reviewed -> exported` / `exported -> exported` (`canTransitionBatch`,
   `packages/core/src/state/batch.ts`); any other current status leaves the batch unchanged
   (R20.6, R20.7). All of this is the one transaction `runExport`'s caller opened (R20.2).

#### API contracts (M2-22)

**`POST /api/v1/workspaces/{id}/batches/{batchId}/exports`** — session reviewer or owner only, CSRF
required, `Idempotency-Key` honoured by the existing idempotency middleware (replays the same
response, writes no new row on the same key; a new key creates a new `Export_Set`, R18.5, R18.6).
Optional body `{confirmSignature?: boolean, newMsgId?: boolean}` (`newMsgId` is a request flag; the
server generates the value — Open point 2 below). Not-JSON or a body outside this shape: 400.

| Status | Body | When |
|---|---|---|
| 201 | `{setId, exports: ExportArtefact[]}` | built in the request (≤ 500 records) |
| 202 | `{setId, status: "queued"}` | enqueued as a job (> 500 records) |
| 404 | problem+json | batch missing or in another workspace |
| 409 `not_ready` | problem+json | batch status not exportable yet |
| 409 `no_preflight` | problem+json | pain.001 batch has no pre-flight run |
| 409 `signature_unconfirmed` | problem+json | signed file, no confirmation |
| 410 `gone` | problem+json | batch purged |
| 422 `msgid_unsigned` | problem+json | `newMsgId` requested on an unsigned file |

**`GET /api/v1/workspaces/{id}/batches/{batchId}/exports`** (Overview_Route) — session reviewer or
owner; returns what will be exported (`batch`, `counts`, `preflight` summary when pain.001,
`paymentFile.offered`/`reason`), the current `refusal` (if any) and every `Export_Set` of the
batch, **newest first**, each with its artefacts (id, kind, file name, sha256, size, actor, time,
meta). 404 for a missing/foreign batch.

**`GET /api/v1/workspaces/{id}/exports/{exportId}/download`** (Artefact_Download_Route) — session
reviewer or owner; streams the stored bytes as `Content-Disposition: attachment`, named with the
original file name plus a suffix: `.corrected.<ext>` for `payment-file`/`corrected-list`,
`.audit.csv`/`.audit.json` for the audit artefacts, the original name unchanged for `original`,
`.findings.csv` for `findings-csv` (`downloadName`, `service.ts`). 404 for an export outside the
workspace.

**`GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}`** (`Download_Route_M1_07`, the
M1-07 path) stays registered and behaves the same as the Artefact_Download_Route, scoped
additionally to the batch id in the path (R20.10).

#### `export.build` job (`apps/server/src/modules/export/job.ts`)

```ts
export const ExportJobPayload = z.object({
  workspaceId: z.uuid(),
  batchId: z.uuid(),
  setId: z.uuid(),
  actor: z.object({ kind: z.enum(["session", "token"]), id: z.uuid() }),
  confirmSignature: z.boolean(),
  newMsgId: z.boolean(),
});
```

Key (ADR 0006): `(batchId, <packId>@<packVersion>, export.<setId>, 0)` — one chunk, no fan-out,
since the build itself is bounded by `IN_REQUEST_MAX_RECORDS` only as the *request/job* split, not
a per-chunk split (R18.11: the slow build happens only in the job for batches over 500 records).
Enqueued with `enqueueInTx` inside the same transaction that returns the 202 (R18.3, architecture
rule: state change and its job enqueue in one transaction). Idempotent by `setId`: `exportBuild`
checks `exports.listBySet(setId)` first and does nothing if that set already has rows — a replay of
an already-built set writes no row (R18.4).

#### Migration `0013_exports_kinds.sql` (built)

```sql
ALTER TABLE "exports" ADD COLUMN "set_id" uuid DEFAULT gen_random_uuid() NOT NULL;
ALTER TABLE "exports" ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL;
CREATE INDEX "exports_set_idx" ON "exports" USING btree ("set_id");
ALTER TABLE "exports" ADD CONSTRAINT "exports_kind_check" CHECK ("exports"."kind" IN
  ('original', 'findings-csv', 'payment-file', 'corrected-list', 'audit-csv', 'audit-json'));
```

`exports.kind` had no CHECK before this migration (M1-07 left it free text); this is the first
constraint on it (R20.1). `set_id` groups the rows of one `Export_Set`; `meta` holds the per-artefact
detail the Export_Overview_Screen shows (file name, pack ref, counts, encoding/delimiter/EOL,
notes). `exports` already cascades on `batches` deletion (existing FK, M1-07), so `Export_Purge`
needs no change here (R20.5).

#### AuthZ_Matrix rows (M2-22, `apps/server/src/authz/matrix.ts`)

| Route | access | workspace | token |
|---|---|---|---|
| `POST /api/v1/workspaces/{id}/batches/{batchId}/exports` | reviewer | true | `null` (no scope exports) |
| `GET /api/v1/workspaces/{id}/batches/{batchId}/exports` | reviewer | true | `null` |
| `GET /api/v1/workspaces/{id}/exports/{exportId}/download` | reviewer | true | `null` |
| `GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}` (M1-07 path) | reviewer | true | `null` |

Every row requires a **session** reviewer or owner; `token: null` means no API token scope is
accepted for any export route (R21.2). This tightens the M1-07 Download_Route, whose own row said
`access: session` (any member) — R21.5 records that R7.2 no longer holds for either download path;
both are `reviewer` now (Open point 3 of requirements.md).

#### Batch status transitions (M2-22)

`canTransitionBatch` (`packages/core/src/state/batch.ts`) is the single source of truth for which
edges are legal. Export only ever requests `-> exported`, and only two edges reach it:
`reviewed -> exported` and `exported -> exported` (re-exporting an already-exported batch keeps it
`exported`). Any other current status (`parsed`, `structuring`, `ready_for_review`, or a batch with
`Undecided_Records` that never reached `reviewed`) is left unchanged by the export — the service
calls `canTransitionBatch` and only transitions when it returns true (R20.6, R20.7). Export itself
never writes to a `records` row (R20.8): every artefact is read-only over `records`/`proposals`/
`decisions`.

#### Master list columns (M2-22)

- **Structured** target form: every `STRUCTURED_ELEMENTS` element, in element-map order (ADR 0009),
  then `4x35 status` (R15.1).
- **Hybrid** target form: `TwnNm`, `Ctry`, `AdrLine1`, `AdrLine2`, then any other structured element
  held by at least one decided (`approved`/`edited`) record of the batch (`hybridExtraColumns`),
  then `4x35 status` (R15.2) — so a hybrid record's approved `PstCd` or `StrtNm` is never dropped
  just because the four hybrid columns don't name it.
- Only `approved`/`edited` rows get address-cell values, from their latest Proposal; `unknown`
  and anything else (`needs_review`) get empty address cells and only the status cell filled
  (R15.5, R23.3).
- Every new cell the writer places is passed through `escapeCell`; the writer never re-encodes an
  original cell, so no original cell is ever escaped (R16.1–R16.4).

#### pain.001.001.12 (read-only) and MT101 (M2-22)

- `.12` never gets a `payment-file` artefact (R11.1); the Overview_Route's `paymentFile.reason`
  returns `version_read_only` so the Export_Overview_Screen can state why no corrected file is
  offered, without the screen re-deriving the reason itself (R11.2, R11.3).
- MT101 goes through `readMt101`/`renderField50F`/`renderField59F`/`spliceFields` (M2-04); only the
  address fields of `approved`/`edited` parties change; every other MT101 field, including non-
  address fields of unchanged parties, keeps its original bytes (R12.1, R12.2). MT101 carries no
  `ds:Signature` concept, so R10's signature rule applies to pain.001 only (Open point 7 of
  requirements.md).

#### Export_Overview_Screen states (M2-22)

Built to `docs/design/screens/export.md`. States map to the screen spec's five:

- **Loading**: first load shows `Skeleton` rows (`export.progress.loading`); a queued/building
  artefact shows `ProgressPanel` in its row (`export.progress.building`) while other artefacts stay
  downloadable (R22.2).
- **Empty**: no decided record yet — `EmptyState` `export.empty.title`/`body` with "Go to review";
  the audit report is still offered, listing the batch and pack with no decisions (R22.4).
- **Error**: an artefact's build failure shows `fail` "Not available" with the reason and a retry,
  the other artefacts unaffected (R22.3); a purged batch (410 `gone`) shows `export.error.purged`;
  the XSD refusal shows `export.error.schema` with the pack's version and detail.
- **Partial** (undecided records, or a signature awaiting confirmation): the summary states the
  count, the payment-file artefact (when pain.001) shows `warning` "Ready with notes" when
  transactions still fail against the pack, and export is still allowed (R22.1, R22.10, R18's
  "undecided records do not block export").
- **Queued/in-progress** (job path, > 500 records): `export.m2.queued`, the screen polls the
  Overview_Route until the set's artefacts appear.
- **.12 read-only**: `export.m2.readOnly` beside the audit report, no payment-file row.
- **Success**: every artefact `pass` "Ready", hash and size shown, `Toast` on download
  (`export.success.saved`).
- **Gone**: `export.error.purged`/"Back to batches".

Wording throughout (service, audit report and screen): every rule result is phrased "checked
against `<pack>@<version>`" (R23.1); no artefact, note or screen text states that a bank accepts or
rejects the file (R23.2, product steering).

### Data Models

`exports` (`packages/db/src/schema/export.ts`) gains, via migration `0013`: `set_id` (uuid, default
`gen_random_uuid()`, indexed), `meta` (jsonb, default `{}`), and the `kind` CHECK listing
`EXPORT_KINDS = ["original", "findings-csv", "payment-file", "corrected-list", "audit-csv",
"audit-json"]`. Existing columns (`id`, `batch_id`, `kind`, `bytes`, `sha256`, `actor_id`,
`actor_kind`, `at`) are unchanged. Rows are still only ever inserted, never updated (R20.3); the
existing `batches` FK cascade purges a batch's `exports` rows with it (R20.5).

### Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — a formal statement about what the system should do. Properties serve as the bridge
between human-readable specifications and machine-verifiable correctness guarantees.*

The ticket names four properties verbatim — **E1, E2, E3, E4** — kept with those ids next to the
property numbers, per `specs.md`. The remaining M2-22 acceptance criteria (round-trip fixtures,
XSD-pass-plus-byte-diff, signature refusal, idempotency replay, screen a11y/keyboard, `ui-reviewer`
screenshots) are EXAMPLE or INTEGRATION: they describe one concrete scenario, an I/O boundary
(real Postgres, a real XSD validator, a rendered screen) or a fixed fixture set, not a universal
property over a pure function's input space; they are covered as examples in
`apps/server/test/integration/export.test.ts` and the Playwright suite `apps/web/e2e/export.spec.ts`.

#### Property 1: Payment file changes only its spliced ranges (E1)

FOR ALL generated pain.001.001.03 and pain.001.001.09 documents and their splice sets, THE
Payment_File_Builder SHALL satisfy: the bytes of the corrected file outside the spliced `PstlAdr`
ranges, and outside the `MsgId` text when a new one is applied, equal the original bytes in the
same order.

**Validates: Requirements R8.4, R10.4**

- **Test**: `packages/core/test/export/payment-file.property.test.ts`, name contains `E1`.
- **Library**: fast-check 4.10.2. `numRuns`: `NUM_RUNS` (`packages/core/test/arbitraries.ts`, at
  least 1,000, per steering and the ticket's "≥ 1,000 runs").
- **Domain arbitrary**: `docSpecArb` (`packages/formats/src/pain001/test-support.js`) generates a
  full pain.001 document spec (version `.03`/`.09`, up to 2 `PmtInf` × 3 transactions to keep 1,000
  runs near budget), filtered off `.12`; a 64-element boolean array picks, by party position,
  which parties get an "after" address; `town`/`ctry` are synthetic Latin place names and ISO
  country codes; `newMsgId` is `option(stringMatching(/^[A-Z0-9-]{1,35}$/))`. The document is built
  with `buildPain001`, read back with `readPain001` for real byte offsets, and every applied
  party's `PstlAdr` is rendered with `renderPostalAddress` through the real element map — so the
  generated XML already respects the length table (`TwnNm` ≤ 35, `Ctry` 2 letters) and ADR 0009.
- **Planted bug**: the writer normalises `\r\n` to `\n` after splicing (`PaymentFileWriter.splice`
  decodes, replaces line endings, and re-encodes). The permanent test "E1: the planted bug (the
  writer normalises CRLF to LF) is caught" keeps it and prints seed 2201 and the counterexample
  version.

#### Property 2: Corrected list keeps original columns and values, only new columns added (E2)

FOR ALL generated CSV and XLSX files and decided-record sets, THE Master_List_Builder SHALL
satisfy: the corrected list contains every original column, header and `Original_Cell` value
unchanged, in the same order, and adds only the planned `New_Columns`.

**Validates: Requirements R13.3, R14.3, R15.5**

- **Test**: `packages/core/test/export/master-list.property.test.ts`, name contains `E2` (shared
  generator with E3; the CSV and XLSX cases are separate `it`s: "E2/E3 CSV: ..." and "E2/E3 XLSX:
  ...").
- **Library**: fast-check 4.10.2, `numRuns`: `NUM_RUNS` (≥ 1,000).
- **Domain arbitrary**: `generatedTable`/`serialise` (`packages/formats/src/csv/test-support.js`)
  and `workbook`/`toXlsx` (`.../xlsx/test-support.js`) build synthetic tables and workbooks; a third
  of cell values are prefixed with a `FORMULA_PREFIXES` character or the escape mark (shared with
  E3, see below); `recordArb` generates a `ListRecord` per row with `status` from `RECORD_STATES`
  and `fields` shaped per target form (`hybrid`: `TwnNm`/`Ctry` plus up to 2 `AdrLine` and an extra
  structured element; `structured`: a non-empty subarray of `STRUCTURED_ELEMENTS`). Underlying cell
  text comes from the shared `addressLine` arbitrary family (CJK, Devanagari, Arabic, Cyrillic,
  Latin with diacritics, NFC/NFD, whitespace runs ≥ 3, tabs, NBSP; lengths 15/16/17, 34/35/36,
  69/70/71 as declared in `packages/core/test/arbitraries.ts`, reused here through
  `generatedTable`/`workbook`).
- **Planted bug**: the CSV writer rebuilds the whole file from the parsed table instead of
  appending to the original bytes (`rebuilt`, re-serialising every original cell through
  `csvLine`, which also escapes them — overlapping with E3). The permanent test "E3: the planted
  bug (the writer rebuilds the file, escaping original cells too) is caught" keeps it and prints
  seed 2202.

#### Property 3: New cells are escaped, original cells are not (E3)

FOR ALL generated new master-list cells, THE List_Writer SHALL satisfy: a new cell whose value
starts with `=`, `+`, `-`, `@`, tab or carriage return is written with a single quote prefixed, and
a new cell whose value does not start with one of them is written unchanged; FOR ALL original
cells, no original cell gains that prefix.

**Validates: Requirements R16.2, R16.3**

- **Test**: `packages/core/test/export/master-list.property.test.ts`, same `it`s as E2 (the CSV/XLSX
  property functions assert both E2 and E3 together per generated case, since both read the same
  writer output); the XLSX case additionally asserts a formula-like new cell is written as text
  (`c.t === "s"`, `c.f === undefined`) — R16.4.
- **Library**: fast-check 4.10.2, `numRuns`: `NUM_RUNS` (≥ 1,000).
- **Domain arbitrary**: same as E2; the dedicated `value` arbitrary is two-thirds plain
  address-like ASCII and one-third a `FORMULA_PREFIXES` or escape-mark character followed by short
  text, so most runs exercise the escape path directly; `formulaCols` additionally makes some
  *original* CSV columns start with `=`, to prove the writer never touches them.
- **Planted bug**: shared with E2 (seed 2202) for the rebuild bug, since a rewrite that escapes
  original cells is simultaneously an E2 and an E3 violation. The dedicated escape function itself
  (`escapeCell`) has its own property and planted-bug tests in `packages/core/test/escape-cell.
  property.test.ts` (`P-escape-cell-safe`, seeds 7072 and 7073, kept from M1-08) — E3 here tests
  that the *master-list writer* calls that function on every new cell and never on an original one,
  not `escapeCell`'s own correctness, which `P-escape-cell-safe` already covers.

#### Property 4: Audit report has one row per decided record, with artefact hashes matching (E4)

FOR ALL generated record sets and artefact lists, THE Audit_Report_Builder SHALL satisfy: the
report contains exactly one record row per `Decided_Record` (`approved`, `edited` or `unknown`),
in the input's order, with no row for an `Undecided_Record`; and every artefact hash and the
upload hash in the report equal the hashes passed in.

**Validates: Requirements R17.2, R17.6**

- **Test**: `packages/core/test/export/audit-report.property.test.ts`, name contains `E4`.
- **Library**: fast-check 4.10.2, `numRuns`: `NUM_RUNS` (≥ 1,000).
- **Domain arbitrary**: `recordArb` generates records with `status` from `RECORD_STATES` (decided
  and undecided statuses both appear), `before` from the shared `addressLine` arbitrary, `after`
  fields over the structured-element/provenance-kind domains, and optional decision/approver/
  actor/time; `inputArb` builds a full `AuditInput` with synthetic batch/pack/artefact hashes
  (`hex = stringMatching(/^[0-9a-f]{64}$/)`) and ISO timestamps. The CSV output is read back
  through the real `parseCsv` (M2-01 reader) to assert the round trip, not just string content.
- **Planted bug**: every record that has *any* decision value is listed as `approved`, including a
  reopened record whose current status is not decided (`loose.records.map(r => r.decision !== null
  ? {...r, status: "approved"} : r)`). The permanent test "E4: the planted bug (every record with a
  decision row is listed, reopened ones too) is caught" keeps it and prints seed 2204.

#### Property reflection

E1 (byte-level payment-file invariant), E2 (list column/value invariant) and E3 (new-cell escaping)
each cover a distinct artefact and a distinct failure mode (wrong splice math, a rewritten file,
missing escaping) even though E2 and E3 share one test generator and one planted bug for the CSV
writer — they are kept as two properties, not merged, because the XLSX case exercises E3 alone
(formula-as-text) without re-asserting E2's column-order invariant, and a future CSV writer bug
could violate one without the other. E4 is independent of all three: it is the only property over
`audit-report.ts`, not over a writer's bytes. No further consolidation found.

### Error Handling

- Unknown or foreign batch: 404 problem+json, for every M2-22 route.
- Batch not in an exportable status: 409 `not_ready`. Purged batch: 410 `gone`.
- pain.001 batch with no pre-flight run: 409 `no_preflight`.
- Signed file, no confirmation: 409 `signature_unconfirmed`; new `MsgId` on an unsigned file: 422
  `msgid_unsigned`.
- A corrected payment file that fails the XSD check, or that cannot be checked (pinned schema
  missing), is never stored or offered; the reason is recorded in the Export_Set's notes and shown
  on the screen — the export as a whole still succeeds with the other artefacts.
- A writer refusal on a single MT101 field keeps that party's original bytes and adds a note; it
  does not fail the export.
- `Idempotency-Key` replay returns the stored response; a failed insert of any artefact row rolls
  back the whole transaction (no partial `Export_Set`).
- Export request failure in the UI: `ErrorState` with the problem detail, trace id and retry; an
  artefact-specific build failure is scoped to that artefact's row only.

### Testing Strategy

- **Property tests** (E1–E4 above) in `packages/core/test/export/*.property.test.ts`, each at
  `NUM_RUNS` ≥ 1,000, each with a permanent planted-bug "is caught" test and its seed recorded in
  `docs/kiro-usage.md`.
- **Integration tests** (`apps/server/test/integration/export.test.ts`, real Postgres): round-trip
  fixtures (synthetic demo CSV — UTF-8 with BOM, `;` delimiter, CRLF; a Windows-1252 CSV; the demo
  XLSX) re-imported through the M2-01/M2-02 readers after export; the corrected pain.001.001.09
  (600 transactions, job path) and .03 (in-request path) passing the real XSD and differing only
  inside `PstlAdr`; a signed fixture refusing export until confirmed, with the confirmation
  recorded in the audit report; the same `Idempotency-Key` replaying one export while a new key
  creates a new row, with the original upload's sha256 unchanged throughout; the audit report's
  artefact hashes matching `sha256sum` of the downloaded files; and the AuthZ_Matrix test passing
  for every export route.
- **Screen tests** (`apps/web/e2e/export.spec.ts`, Playwright; exists, unproven until it passes — see Open
  point 4): keyboard-only operation, loading/empty/error states, zero axe WCAG 2.2 AA violations;
  `ui-reviewer` screenshots at 375/768/1440, light and dark, in every state.

#### Acceptance Criteria Traceability (M2-22)

Carried from `requirements.md` (verbatim ticket ACs; see that file's own version for the full
table, repeated here for the design's self-containedness):

| # | Ticket Acceptance Criterion (verbatim) | Properties / Tests |
|---|---|---|
| 1 | E1–E4 pass at ≥ 1,000 runs. | E1 (`payment-file.property.test.ts`, seed 2201), E2/E3 (`master-list.property.test.ts`, seed 2202), E4 (`audit-report.property.test.ts`, seed 2204) |
| 2 | Round-trip fixtures export in their layout and re-import unchanged. | `export.test.ts`: "AC 2, 5, 6: ..." and "AC 2: the Windows-1252 CSV and the demo XLSX round-trip ..." |
| 3 | Corrected pain.001.001.09/.03 pass XSD; byte diff shows changes only inside `PstlAdr` (and `MsgId`). | `export.test.ts`: "AC 3: ..."; E1 |
| 4 | A signed fixture refuses export until confirmed; the audit report records it. | `export.test.ts`: "AC 4: ..." |
| 5 | Same `Idempotency-Key` replays; a new key creates a new row; original sha256 unchanged. | `export.test.ts`: "AC 2, 5, 6: ..." |
| 6 | Audit report hashes equal `sha256sum` of the downloads. | `export.test.ts`: "AC 2, 5, 6: ..."; E4 |
| 7 | Export screen: keyboard-only, loading/empty/error states, zero axe violations. | `apps/web/e2e/export.spec.ts` (exists; unproven until the Playwright run passes; gaps in Open point 4) |
| 8 | `ui-reviewer` PASS at 375/768/1440, light/dark, all states. | `ui-reviewer` review (not run yet; unproven until it passes — Open point 4) |

#### Open Points (carried from requirements.md, design impact)

1. **10 s in-request budget.** The code splits only on `IN_REQUEST_MAX_RECORDS` (500); no wall-clock
   budget is enforced in the request path. Either add a timeout around `runExport`'s in-request
   call, or change R18.2 to drop the time figure — a design decision for review, not resolved here.
2. **`newMsgId` is a boolean request flag**, not a user-supplied string; the server generates it
   (`freshMsgId`, `4X35-` plus 24 hex characters). This design documents the code as built; the
   requirement (R10.3) already follows it.
3. **`Download_Route_M1_07` still registered** at `GET .../batches/{batchId}/exports/{exportId}`,
   now `access: reviewer` like every other export route — stricter than its original M1-07 row
   (`access: session`). R7.2 (M1-07) no longer holds for either download path; R21.5 records this.
4. **Export screen and e2e exist; AC 7 and AC 8 are unproven.**
   `apps/web/src/routes/batches/$batchId/export.tsx` and `apps/web/e2e/export.spec.ts` are both
   tracked. Ticket AC 7 and AC 8 stay unproven until the Playwright run and the `ui-reviewer` run
   pass. Gaps against R22 found by reading the files: the screen does not use `ProgressPanel`
   (R22.2), because the background build shows a plain "queued" paragraph
   (`data-testid="export-queued"`); it has no per-artefact failure reason or retry action (R22.3),
   because its only retry button belongs to the failed create request; and the e2e covers loading,
   empty, error, queued, signature, read-only and gone states but has no case for a failed artefact
   or for a build in progress with the other artefacts downloadable.
5. **`findings-csv` still built for CSV batches**, alongside the five M2-22 kinds, even though the
   ticket's M2-22 scope does not name it among the new artefacts (R20.9 keeps it; it is the M1-07
   artefact, unchanged).
6. **Screen route mismatch.** `docs/design/screens/export.md` gives `/batches/:id/export`; the
   ticket and the M1-07 thin-slice section give `batches/$batchId/export.tsx`
   (`/w/:workspaceId/batches/:batchId/export`). The screen task must confirm and reconcile this
   before building the route.
7. **Signed MT101.** R10's signature rule is pain.001-only (`ds:Signature`); MT101 has no
   signature concept in this design, matching R12.
8. **Overview notes are plain English, not i18n keys** (`export/service.ts` pushes sentences like
   "records not reviewed yet: kept as the original" directly into `notes`). This sits against
   R22.6 (every visible string from an i18n key); the screen task decides whether to localise via
   structured note codes or accept server-authored English for this field.

#### Supersession summary (M2-22 over M1-07)

| M1-07 | M2-22 | Note |
|---|---|---|
| `POST .../batches/{batchId}/exports` wrote only `original` + `findings-csv` | writes all kinds R8–R17 describe, plus `original`/`findings-csv`; returns `{setId, exports}` | R20.9 |
| `GET .../batches/{batchId}/exports/{exportId}` was the only download path, any session member | still registered (`Download_Route_M1_07`) but now `reviewer`-only; `GET .../exports/{exportId}/download` is the path the Export_Overview_Screen uses | R20.10, R21.5 |
| Export_Screen (health-report section) | Export_Overview_Screen (own route) supersedes it | R20.11 |
| `exports.kind` free text | CHECK-constrained to the six known kinds (migration 0013) | R20.1 |
