`ingest-xlsx` is a child of the parent spec [`ingest`](../ingest/requirements.md). `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-xlsx` owns the XLSX codec.

# Design Document

## Overview

M2-02 (ADR 0001, ADR 0011), pillar P1 "ingest anything, round-trip its layout". This spec adds an XLSX codec to `packages/formats`: classify a workbook by content, read one sheet into the M2-01 table shape (sheet name and sheet row numbers in place of byte ranges), flag numeric postcode/account cells that likely lost a leading zero, and write new columns into the original workbook with every original cell — value, type and formula text — untouched. The `ingest` spec keeps the upload route, dedup and the parse job pattern; this spec adds the XLSX row to `FORMATS`, the worker entry and the `ingest.parse-xlsx` job, and widens `extractRecords` to take a sheet name.

Decisions fixed before this design, matching requirements.md and the repo as it stands:
- `packages/formats/src/xlsx/{detect,types}.ts` already exist (`classifyWorkbook`, `XlsxFinding`, `XlsxTable`, `XlsxRow`, `WorkbookFormat`). This design adds `parse.ts`, `write.ts`, `leading-zero.ts` and `index.ts` beside them, and extends `packages/formats/src/csv/extract.ts`'s `extractRecords` to take a sheet name rather than adding a parallel XLSX extractor.
- SheetJS 0.20.3 is already a dependency of `packages/formats` and `apps/server` from the `cdn.sheetjs.com` tarball (`packages/formats/package.json:25`, `apps/server/package.json:36`); Requirement 1 is already satisfied by the checked-in `package.json`/`package-lock.json` and is proven again here only by the fixed test naming npm `xlsx@0.18.5`.
- `kindFromFileName` (`packages/core/src/ingest/guard.ts`) already maps `.xls`, `.xlsb`, `.xlsm`, `.ods` extensions to the declared kind `xlsx`, and `sniffKind` already returns `xlsx` for any ZIP-signature file; `checkZip` already runs the ZIP entry/size/ratio/path checks and the `[Content_Types].xml` + `xl/workbook.xml` presence check before this spec's classifier runs. `readZipDirectory`'s `ZipEntry` already carries `method` and `offset` (a diff already staged in the working tree, not yet committed) — `classifyWorkbook` and this spec's own ZIP reads depend on that shape being present; the design calls this out explicitly in Error Handling because it is a cross-cutting, uncommitted change outside this ticket's exclusive ownership.
- The route (`apps/server/src/ingest/routes.ts:216`) currently returns `415 NOT_SUPPORTED_YET` for every `guard.kind !== "csv" && !== "pain001" && !== "mt101"`, i.e. for `xlsx` unconditionally. This spec removes that branch for `xlsx` and adds it to the `FORMATS` table and the dispatch, matching the PRP's inherited M1-08 handoff ("XLSX answers 415 'not supported yet' — remove").
- Leading-zero expected length comes from the committed `data/chromium-i18n/<CC>.json` snapshot's `zip` pattern, filtered to patterns that are digits-only of one fixed length (e.g. `DE` `"\\d{5}"`, `SE`/`JP` `"\\d{3}(?:\\d{2,3})?"` is *not* fixed-length and is excluded). 7 of the 30 committed countries have a `\d{5}` pattern, 7 have `\d{4}`, 3 have `\d{6}`; the rest (ranges, letters, optional groups, hyphenated) are not fixed-length and fall through to criterion 7.3 (longest all-digit value in the column).
- `escapeCell`/`unescapeCell`/`FORMULA_PREFIXES` (`packages/core/src/export/escape-cell.ts`) are reused unchanged; the Xlsx_Writer is added to the lint test `apps/server/test/escape-writers.test.ts`'s coverage (that test is owned by the `ingest`/`security-baseline` lineage, not rewritten here, but this spec's writer must pass it).
- `location.findings` is new, optional, on the `"cell"` variant of `RecordLocationSchema` (`packages/core/src/entities/record.ts:7-13`); it is additive and needs no migration (the column is already `jsonb`).

Out of scope: preserving styles, column widths or conditional formatting byte for byte; the mapping UI's sheet picker (M2-05); the export endpoint (M2-22); `.xls`, `.xlsb`, `.xlsm` and `.ods` files (refused, not read).

## Architecture

```mermaid
flowchart LR
    subgraph formats["packages/formats/src/xlsx (pure)"]
        detect["classifyWorkbook\n(exists, M2-02 detect.ts)"]
        parse["parseXlsx"] --> lz["Leading_Zero_Check"]
        parse --> table["XlsxTable"]
        orig["originalBytes"] --> write["writeXlsx"]
    end
    upload["ingest spec: Upload_Service\nPOST /batches"] --> guard["guardUpload\n(ZIP checks, M1-08)"]
    guard -- "kind xlsx, ok" --> classify["classifyWorkbook"]
    classify -- "xls/xlsb/xlsm/ods" --> refuse["415 problem+json\ndistinct type per format\nno batch, no Record"]
    classify -- "xlsx" --> parseCheck["parseXlsx (check)"]
    parseCheck -- "finding or >20,000 rows" --> failed["batch -> failed(reason)\n422 problem+json\nno Xlsx_Parse_Job"]
    parseCheck -- "ok" --> store["batch row: encoding utf-8,\ndelimiter null, eol null"]
    store --> job["ingest.parse-xlsx\n(Parse_Worker, re-parses)"]
    job --> parse
    parse --> extract["extractRecords(table, columnMap, sheet)"]
    extract --> records["records, with location.findings\nfrom Leading_Zero_Check"]
    export["M2-22 (future)"] --> write
```

`classifyWorkbook` and `parseXlsx` are pure functions of the input bytes; `writeXlsx` is pure given the original bytes, the sheet name, the new columns and the values. The Upload_Service calls `guardUpload` (ZIP structural checks), then `classifyWorkbook` (content classification — a `.xlsx`-named file that is actually `.xls` is still a well-formed ZIP, so the guard's checks pass it through; only `classifyWorkbook` catches the mismatch), then `parseXlsx` to validate and store `headers` width and row count. The `ingest.parse-xlsx` job re-runs `classifyWorkbook` and `parseXlsx` rather than trusting stored columns, the same determinism argument `ingest-csv`'s design makes for `detectCsvFormat` (`P-XLSX-1` and `P-XLSX-2` do not individually prove determinism, but `classifyWorkbook` and `parseXlsx` have no hidden state — no clock, no RNG, no file-system reads — so two calls on the same bytes always classify and parse the same way).

## Components and Interfaces

### `packages/formats/src/xlsx/parse.ts` — `Xlsx_Parser`: `parseXlsx(bytes, { sheet? })`

```ts
function parseXlsx(bytes: Uint8Array, options?: { sheet?: string }): XlsxParseResult;
```

(`XlsxParseResult`, `XlsxTable`, `XlsxRow`, `XlsxFinding` are already defined in `packages/formats/src/xlsx/types.ts`.)

Steps:
1. `X.read(bytes, { type: "buffer", cellDates: true, cellFormula: true, cellNF: true })` (SheetJS). `cellDates: true` returns a JS `Date` for a cell SheetJS recognizes as a date (`XlsxCellType "d"`), so the Default_Sheet/Header_Row search below can treat a date cell as non-text without inspecting the number format string itself; `cellFormula: true` keeps `f` on a formula cell; `cellNF: true` keeps `z`, the number format, read-only state the writer must not disturb (Requirement 5.2's "number formats").
2. If `X.read` throws (corrupt ZIP inside an already-classified-`xlsx` workbook, or a workbook SheetJS cannot parse past the ZIP-structure check `classifyWorkbook` already passed), catch and return `{ ok: false, findings: [{ code: XLSX_FINDINGS.unreadable }] }`.
3. `sheets` is `workbook.SheetNames` in order.
4. For each candidate sheet (the named `sheet` option, else every sheet in order until one has a Header_Row): read the sheet's used range (`ws["!ref"]`); for each row from the top, build its `cells` by column (`A` = 0) up to the last used column, filling an entry for every merged range from its anchor cell and `""` for every other cell in that range (`ws["!merges"]`); a row is blank when every cell's `Cell_Text` is `""`; the first non-blank row whose non-blank cells are all `t === "s"` (string) is the Header_Row.
5. `Cell_Text` of a cell: its formatted text (`c.w`) when present, else its raw value coerced to a string (`c.v`, boolean rendered `"TRUE"`/`"FALSE"`, a `Date` rendered by the same ISO-free formatting SheetJS already put in `w` when `cellNF`/`cellDates` could compute it — in practice `c.w` is populated by SheetJS for every typed cell that has a number format, so the raw-value fallback mainly serves a cell with no format metadata); a cell absent from the sheet is `""`.
6. `rows` is every non-blank row after the Header_Row, in sheet order, each as `{ index: sheetRow, sheetRow, cells, types }` where `types[i]` is the cell's SheetJS `t` (`""` for an absent/blank cell).
7. If the `sheet` option names a sheet absent from `sheets`, return `{ ok: false, sheets, findings: [{ code: XLSX_FINDINGS.sheetNotFound, sheet }] }` before any row scan.
8. If no candidate sheet has a Header_Row (the named sheet, or — when no `sheet` option was given — every sheet), return `{ ok: false, sheets, findings: [{ code: XLSX_FINDINGS.noHeader }] }`.
9. Run `Leading_Zero_Check` (below) over the chosen table's rows and attach its findings to `table.findings`.
10. Return `{ ok: true, sheets, table }`.

No I/O: `parseXlsx` takes bytes and an options object and returns data; `X.read` with `type: "buffer"` touches no filesystem or network.

### `packages/formats/src/xlsx/leading-zero.ts` — `Leading_Zero_Check`

```ts
function checkLeadingZeros(table: XlsxTable, headers: readonly string[]): XlsxFinding[];
```

For each column (by header, matched case-insensitively and trimmed against `Postcode_Column`/`Account_Column` patterns — the same closed match lists the glossary defines):
1. Determine whether the column is "in scope": it is a Postcode_Column or Account_Column, or at least one other value in the column is an all-digit text cell (`t === "s"`, all characters `0`–`9`) with a leading `0`. A column with neither signal is skipped entirely — this is Requirement 7.1's gate, so a plain numeric quantity column (order count, unit price) is never flagged.
2. Determine the `expected` length: if the column is a Postcode_Column and some row's country cell maps (via `countryByAlpha2`) to a `Chromium_Zip_Pattern` that is digits-only and fixed-length (criterion 7.2), use that length for cells in that row (so a column mixing countries can compare each row against its own country's length, not a single column-wide length derived from one country); otherwise (criterion 7.3) use the length of the longest all-digit value anywhere in the column.
3. For each numeric non-date cell (`t === "n"`) in the column holding a non-negative integer, compare its digit count (the integer's decimal digit count, not `Cell_Text`'s formatted length) against the row's expected length; if short, emit `{ code: XLSX_FINDINGS.leadingZeroLost, row: sheetRow, column, digits, expected }`.
4. The check never writes to the cell; the value returned in `table.rows` is unchanged (criterion 7.5).

`Postcode_Column`/`Account_Column` header-matching and the `Chromium_Zip_Pattern` lookup both live in `leading-zero.ts`, reading the glossary's fixed word lists and the committed `data/chromium-i18n/<CC>.json` files' `zip` field, filtered at module load to patterns matching `/^\\d\{(\d+)\}$/` exactly (so `AE.json`'s absent `zip`, `SE`-style optional-length patterns, and `GB`-style letter patterns never produce a fixed length — they fall through to criterion 7.3 instead of silently miscomputing one).

### `packages/formats/src/xlsx/write.ts` — `Xlsx_Writer`: `writeXlsx(originalBytes, sheet, newColumns, valuesByRow)`

```ts
function writeXlsx(
  originalBytes: Uint8Array,
  sheet: string,
  newColumns: readonly string[],
  valuesByRow: ReadonlyMap<number, readonly string[]>, // keyed by sheetRow
): XlsxWriteResult; // { ok: true; bytes } | { ok: false; findings }
```

Steps:
1. `X.read(originalBytes, { type: "buffer", cellDates: true, cellFormula: true, cellNF: true })` — the same read options as the parser, so every original cell's value, type, formula (`f`) and number format (`z`) are present in memory to be left untouched.
2. If `sheet` is not in `workbook.SheetNames`, return `{ ok: false, findings: [{ code: XLSX_FINDINGS.sheetNotFound, sheet }] }` and no bytes — no other sheet or any part of the named sheet is touched.
3. Read the sheet's Header_Row (same detection as the parser) to find the last used column, `lastCol`. For each new column name in `newColumns`, in order, write a new header cell at `(Header_Row, lastCol + 1 + i)` as `{ t: "s", v: escapeCell(name) }` — never a formula, Requirement 6.2.
4. For each data row the parser would return (every non-blank row after the Header_Row), write the corresponding `valuesByRow.get(sheetRow)` (or `[]` when the row has no entry, so columns still line up and rows without new values get empty text cells) into the same new columns, each cell `{ t: "s", v: escapeCell(value) }`.
5. No original cell address is written to: the loop only ever sets addresses at or beyond `lastCol + 1`, so an original cell's `v`, `t`, `f` and `z` are the object SheetJS read in step 1, never replaced or mutated (Requirement 5.4, and the basis of `P-XLSX-2`).
6. Every other sheet in `workbook.SheetNames` is kept as read, untouched (Requirement 5.5).
7. `X.write(workbook, { type: "buffer", bookType: "xlsx", cellDates: true })` on every call — never a shortcut that returns `originalBytes` when `newColumns` is empty or `valuesByRow` is empty (Requirement 5.6; this is deliberate so `P-XLSX-1`, which calls the writer with no new values, actually exercises the full read-modify-write path rather than a bypass).
8. Return `{ ok: true, bytes: Uint8Array.from(result) }`.

No I/O: `writeXlsx` takes bytes and in-memory arguments and returns bytes.

### Formula escaping (Requirement 6)

Every new cell, header or data, is written as a text cell (`t: "s"`) whose `v` is `escapeCell(value)` (`@4x35/core`, unchanged — `packages/core/src/export/escape-cell.ts`). SheetJS never infers a `t: "s"` cell as a formula regardless of its leading character, so step 3/4 above, combined with never setting `t: "f"` or a `f` property on a new cell, already satisfies "write no new cell as a formula" (Requirement 6.2) without a separate guard; `escapeCell`'s leading-quote mark additionally defeats a spreadsheet application's own client-side reinterpretation of a `=`/`+`/`-`/`@`-prefixed text cell as a formula on open, which is the actual OWASP CSV-injection vector this control exists for.

### Record extraction — widen `extractRecords` (Requirement 8)

`packages/formats/src/csv/extract.ts` is changed, not duplicated:

```ts
// before (ingest-csv):
function extractRecords(table: ParsedTable, columnMap: CsvColumnMap): ExtractedRecord[];
// after (this spec):
function extractRecords(
  table: ParsedTable | XlsxTable,
  columnMap: CsvColumnMap,
  sheet?: string | null,
): ExtractedRecord[];
```

`ExtractedRecord.location` becomes `{ kind: "cell", sheet: sheet ?? null, row: row.index, columns }` — unchanged for CSV (`sheet` omitted, defaults to `null`, Requirement 8.3), and `sheet` for an XLSX call. `XlsxTable.rows[].cells` are plain `string[]`, the same shape `ParsedTable.rows[].cells` already is, so the row-filtering and column-lookup logic in `extractRecords` needs no branching on the table kind — only the one new `sheet` parameter and its threading into `location`. `Cell_Text` is copied exactly as `parseXlsx` produced it (criterion 8.2); no further trimming or rewriting happens in `extractRecords`, matching the CSV codec's existing contract.

### Server integration (owned by the `ingest` spec, consuming this codec)

- **`apps/server/src/ingest/upload.ts`**: add an `xlsx` entry to the `FORMATS` table (`upload.ts:105-119`) alongside `csv`, `pain001`, `mt101`: `{ check: checkXlsx, kind: "master_list", job: PARSE_XLSX_JOB }`. `IngestFormat` widens from `"csv" | "pain001" | "mt101"` to include `"xlsx"`.
- **`apps/server/src/ingest/xlsx.ts`** (new, mirroring `apps/server/src/ingest/csv.ts`): `checkXlsx(bytes)` calls `classifyWorkbook` first; a result other than `"xlsx"` returns `{ ok: false, reason: <format>_not_supported, format }` — but this path is reached only if the Upload_Service calls `checkXlsx` before the route's own `classifyWorkbook` branch (see routes.ts change below); the two call sites exist because the 415 "wrong spreadsheet format" rejection writes **no batch at all** (Requirement 4.7), while every other `checkXlsx` failure (unreadable, no header) still inserts the batch row and then moves it to `failed` (Requirement 10, matching the CSV codec's existing pattern in `apps/server/src/ingest/upload.ts`'s `ingestUpload`). `checkXlsx` then calls `parseXlsx` and returns `{ ok: true, format: {encoding:"utf-8", delimiter:null, eol:null}, table }` or a `reason` derived from the first finding (`failureReasonOf`-style mapping: `ingest.xlsx.unreadable` → `xlsx.unreadable`, `ingest.xlsx.no_header` → `xlsx.no_header`), plus the `rows.limit` check (>20,000 data rows) and the no-address-columns check (`defaultColumnMap(table.headers).address.length === 0` → `xlsx.no_address_columns`, the exact pattern `apps/server/src/ingest/parse-csv.job.ts:56-58` already uses for CSV, reused rather than reinvented for XLSX in the job — see below).
- **`apps/server/src/ingest/routes.ts`**: before the existing `if (guard.kind !== "csv" && guard.kind !== "pain001" && guard.kind !== "mt101") return problem(c, 415, NOT_SUPPORTED_YET)` (`routes.ts:214-217`), insert an `xlsx`-specific branch: when `guard.kind === "xlsx"`, call `classifyWorkbook(bytes)`; a result of `"xls" | "xlsb" | "xlsm" | "ods"` returns a `Problem_Response` with status 415 and `type: urn:4x35:problem:upload.<format>_not_supported` and **inserts no batch** (`ProblemSchema.type` widens from the `about:blank` literal to `string` to carry these URNs, matching the PRP's assumption 5); a result of `"xlsx"` falls through to the existing `ingestUpload` call with `format: "xlsx"`; a result of `undefined` falls through to `NOT_SUPPORTED_YET` (content that passed the ZIP guard but classifies as none of the five known spreadsheet formats — not named by this ticket's requirements, kept as the existing catch-all rather than invented as a sixth problem type).
- **`apps/server/src/ingest/parse-worker.ts`**: add an `"xlsx"` member to the `Format` union and a branch in `runInWorker` mirroring the `csv` branch: dynamic `import("./xlsx.js")`, `xlsx.checkXlsx(job.bytes)`, same `check`/`parse` mode split, same verdict shape (`{ ok: true, format, rows }` / `{ ok: false, reason, format? }`) as `CsvVerdict`. No new resource limits — Requirement 9.2 ("the same limits") means the existing `PARSE_LIMITS` (256 MB old-gen heap, 32 MB young-gen, 30 s timeout) apply unchanged; SheetJS's own decompression is bounded by the same ZIP ratio/size checks `checkZip` already ran in the guard before the worker ever sees the bytes.
- **`apps/server/src/ingest/parse-xlsx.job.ts`** (new, mirroring `parse-csv.job.ts`): locks the batch, re-runs the worker's `parse` mode, fails with `xlsx.unreadable`/`xlsx.no_header`/`xlsx.no_address_columns`/`rows.limit` on the same conditions `checkXlsx` already checked (re-checked here for the same determinism reason `ingest-csv`'s job re-detects rather than trusting the stored row), computes `defaultColumnMap(table.headers)` (CSV's existing function, unchanged — header matching is format-agnostic), calls `extractRecords(table, columnMap, table.sheet)`, and inserts one Record per returned entry with `location.findings` set from the Leading_Zero_Check findings matching that row's `sheetRow` (criterion 7.6) before fanning out the country structuring jobs exactly as `parse-csv.job.ts` does. Idempotent by `(batch, core-minimal, parse, 0)`, the same key shape the CSV and MT101 jobs already use (Requirement 9.4).

### `location.findings` (Requirement 7.6)

`packages/core/src/entities/record.ts`'s `"cell"` location variant gains:

```ts
z.object({
  kind: z.literal("cell"),
  sheet: z.string().nullable(),
  row: z.number().int().nonnegative(),
  columns: z.array(NonEmptyString).readonly(),
  findings: z.array(z.object({
    code: z.string(),
    row: z.number().int().nonnegative().optional(),
    column: z.number().int().nonnegative().optional(),
    digits: z.number().int().nonnegative().optional(),
    expected: z.number().int().nonnegative().optional(),
  })).readonly().optional(),
})
```

Optional and additive: a CSV record's location (no `findings`) and an existing stored row (written before this field existed) both still parse. No migration — `location` is already `jsonb`.

### Fixtures: `fixtures/ingest/xlsx/make-fixtures.ts` (Requirement 12)

Mirrors `fixtures/ingest/csv/make-fixtures.ts`'s shape: writes a two-sheet `.xlsx` with SheetJS (sheet 1 with no Header_Row, merged header cells, dates, numeric postcodes including a German row holding `1234`, formulas and non-Latin text; sheet 2 a normal table used as the Default_Sheet), plus one `.xls`, `.xlsb`, `.xlsm` and `.ods` file (the latter four built with minimal hand-rolled containers matching each format's `classifyWorkbook` signature — SheetJS itself writes `.xlsx` only, so the `.xls`/`.xlsb`/`.xlsm`/`.ods` fixtures are constructed directly from the format markers `classifyWorkbook` looks for: OLE2 magic bytes for `.xls`; a ZIP with `xl/workbook.bin` for `.xlsb`; a ZIP with `xl/vbaProject.bin` for `.xlsm`; a ZIP with `mimetype` + `content.xml` and no `[Content_Types].xml` for `.ods`). `--check` rebuilds every fixture in memory and compares its re-parsed content (via `parseXlsx`/`classifyWorkbook`, not a byte comparison, since SheetJS's own XLSX writer is not guaranteed byte-stable across runs the way a byte-splice writer is) against the committed file.

## Data Models

No new database table or column. `batches.encoding`, `batches.delimiter` and `batches.eol` (existing since M1-02) are populated for XLSX as `"utf-8"`, `null` and `null` (Requirement 9.1 — a workbook has no delimiter or line ending to report). The only schema change is the additive, optional `findings` field on the `"cell"` `RecordLocationSchema` variant above. `packages/formats/src/xlsx/` is DB-free and I/O-free by construction; its data models are the in-memory types already in `types.ts` (`XlsxFinding`, `XlsxTable`, `XlsxRow`, `XlsxParseResult`, `XlsxWriteResult`) plus the `XlsxColumnMap` reuse of `CsvColumnMap` (no new type — `defaultColumnMap`'s return shape is already format-agnostic).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework classified Requirement 11's three criteria (11.1–11.3) as properties — the ticket names exactly `P-XLSX-1..3` and the requirements document already states them in testable, universally-quantified form. The remaining requirements (classification by content, refusal routing, server wiring, fixtures, traceability) are architectural, integration or I/O-boundary facts outside the three pure functions these properties target; they are covered by unit and integration tests in Testing Strategy, not by additional named properties, matching the pattern `ingest-csv`'s and `ingest-mt101`'s designs already use.

### Property 1: Unchanged round-trip (P-XLSX-1)

FOR ALL generated workbooks, THE Xlsx_Parser and Xlsx_Writer SHALL satisfy: reading the workbook with `parseXlsx`, writing it again with `writeXlsx` passing no new columns and an empty `valuesByRow`, and reading the result with `parseXlsx` SHALL return the same `sheets`, the same `headers`, and for every original cell the same `Cell_Text` and the same SheetJS cell type (`t`) as the first read.

**Validates: Requirements 11.1**

### Property 2: New columns preserve every original cell (P-XLSX-2)

FOR ALL generated workbooks and all generated sets of new columns and new values, THE Xlsx_Writer SHALL satisfy: after `writeXlsx` appends the new columns, every cell at an address the original workbook used SHALL keep its value (`v`), its type (`t`) and its formula text (`f`, when present) unchanged from the value, type and formula text SheetJS read from the original bytes.

**Validates: Requirements 11.2**

### Property 3: Formula-prefixed new values are never written as formulas (P-XLSX-3)

FOR ALL generated new values whose text starts with `=`, `+`, `-` or `@`, THE Xlsx_Writer SHALL satisfy: the cell `writeXlsx` writes for that value is a text cell (`t: "s"`) holding `escapeCell(value)`, SHALL NOT be a formula cell (`t: "f"` or carrying an `f` property), and reading the written workbook back SHALL return that same escaped text as the cell's `Cell_Text`.

**Validates: Requirements 11.3**

### Reflection on redundancy

- P1 and P2 are not merged: P1 asserts a *closed* round-trip (no new columns, every original address returns the same value/type after a write-then-read cycle through the file format itself, catching a bug in SheetJS's own serialization or in `parseXlsx`'s Header_Row/Default_Sheet re-detection after a rewrite); P2 asserts an *open* round-trip (new columns are appended, and specifically the formula text `f`, which P1's no-new-columns case cannot exercise meaningfully since nothing shifts). A writer that passed P1 by returning the untouched `originalBytes` unchanged (the shortcut Requirement 5.6 forbids) would still fail P2 as soon as new columns are given, so the two properties catch different failure classes of the same forbidden shortcut.
- P3 is not folded into P2 because P2's "keeps its value/type/formula unchanged" statement is about *original* cells; P3 is about *new* cells and a different hazard (formula injection, not corruption), with its own requirement (6) and its own closed, security-relevant check (never `t: "f"`) that has no natural phrasing as a preservation property.
- Requirement 11.5 ("generate workbooks with strings, numbers, booleans, dates, formulas, empty cells and non-Latin text") is not a fourth property; it is a generator requirement folded into the shared arbitrary used by all three properties below, exactly as `ingest-csv`'s design folds its analogous requirement into `cellText`/`csvTable`.
- Requirement 11.4 ("run each property as one fast-check test with at least 300 runs") and 11.6 (planted bug per property) are test-configuration and process requirements, not properties themselves; they are satisfied by the Test Configuration subsection and the planted-bug table below.

### Test configuration

- **Library**: fast-check 4.10.2, `numRuns` at least 300 per Requirement 11.4 (the ticket's own floor, which exceeds `.kiro/specs/specs.md`'s general minimum).
- **Domain arbitraries**, in `packages/formats/src/xlsx/test-support.ts`, no bare `fc.string()`:
  - `xlsxCellValue`: a union arbitrary producing one of: a string drawn from `cellText` (below); a safe integer or float; a boolean; a `Date` within a bounded, representable range (1950–2100, avoiding SheetJS's own date-serial edge cases at the epoch boundary); a formula object `{ formula: "A1+1" }`-shaped value referencing another generated cell in the same sheet by address (kept simple — a single arithmetic reference — since the property is about preserving `f` text byte-for-byte, not about evaluating formulas); `undefined` (an empty cell).
  - `cellText`: mixes Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics; NFC and NFD forms of the same text; whitespace runs of 3 or more, tabs and non-breaking spaces; and strings at lengths 15, 16, 17, 34, 35, 36, 69, 70 and 71 code points (the field-limit boundaries `.kiro/steering/specs.md` calls for, reused here even though XLSX cells carry no 35-character SWIFT limit, so the same text corpus that stresses the MT101/pain.001 codecs also stresses this one).
  - `xlsxWorkbook`: builds a workbook of 1 to 3 sheets, each a header row of distinct string headers and 0 to 50 data rows of `xlsxCellValue`s, with a configurable fraction of rows holding a merged header range (sheet 1 only, header row) and a configurable fraction of numeric cells shaped to trigger (or not) the Leading_Zero_Check, so the same generator can seed both the round-trip properties and the `leading-zero.test.ts` unit tests.
  - `newColumnValues` (for P2 and P3): values from `cellText`, plus forced cases prefixed with each of `=`, `+`, `-`, `@` (for P3) and plain non-prefixed cases (for P2's non-security assertions).
- **Test files**: one file per property, test name containing its ticket ID verbatim:
  - `packages/formats/src/xlsx/round-trip.property.test.ts` — `P-XLSX-1`.
  - `packages/formats/src/xlsx/write-preserves-originals.property.test.ts` — `P-XLSX-2`.
  - `packages/formats/src/xlsx/write-escapes-formulas.property.test.ts` — `P-XLSX-3`.
  Each tagged in a comment above its test: `**Feature: ingest-xlsx, Property <n>: <property text>**`, one fast-check test per file, ≥300 runs.
- **Planted bug per property**, restored after its counterexample and seed are recorded in `docs/kiro-usage.md` (Requirement 14.2) and in the table below (filled in when the property task runs, per the `ingest-csv`/`ingest-mt101` precedent of recording the actual seed from the real run rather than a predicted one):

| Property | Planted bug | Caught | Seed |
|---|---|---|---|
| P1 (P-XLSX-1) | the writer drops every formula's text and keeps its cached value (`dropsFormulas` in `xlsx.property.test.ts`) | run 1 | 20261202 |
| P2 (P-XLSX-2) | the new columns start on the last used column instead of after it, overwriting it (`overwritesLastColumn`) | run 1 | 20261202 |
| P3 (P-XLSX-3) | new values are written as typed: the `escapeCell` quote is removed and a leading `=` becomes a formula (`writesRaw`) | run 2 | 20261202 |

## Error Handling

- Unreadable workbook (SheetJS throws, or the bytes fail `X.read` after passing `classifyWorkbook`): `parseXlsx` returns `{ ok: false, findings: [{ code: "ingest.xlsx.unreadable" }] }`; the Upload_Service inserts the batch and moves it to `failed("xlsx.unreadable")`, 422.
- No Header_Row on the selected sheet, or on every sheet when none is named: `{ ok: false, sheets, findings: [{ code: "ingest.xlsx.no_header" }] }`; `failed("xlsx.no_header")`, 422.
- Named sheet absent from the workbook: `{ ok: false, sheets, findings: [{ code: "ingest.xlsx.sheet_not_found" }] }` from both `parseXlsx` and `writeXlsx`; the parse path routes to the same 422/`failed` pattern (though the ticket's upload flow never supplies a `sheet` option before M2-05's sheet picker exists, so this path is reachable only from `writeXlsx`'s future M2-22 caller and from a direct unit test today).
- No address column in the Default_Sheet's column map: `failed("xlsx.no_address_columns")`, 422 — the exact CSV pattern, reused.
- More than 20,000 data rows: `failed("rows.limit")`, 422 — shared with every other format.
- Workbook classifies as `xls`/`xlsb`/`xlsm`/`ods`: **no batch is written**; 415 with a format-specific URN type (`upload.xls_not_supported`, etc.) — this is the one rejection path in this spec that differs from every other `failed(reason)` path, because the file was never accepted as an upload attempt of a supported kind at all (Requirement 4.7).
- Parse worker timeout/crash: `failed("parse.timeout")`/`failed("parse.crashed")` — unchanged, shared infrastructure (M1-08).
- Daily row quota exceeded: `failed("quota.rows_per_day")` — unchanged, shared infrastructure.
- `classifyWorkbook` reads `[Content_Types].xml` by its central-directory entry: M2-02 added `method` and `offset` to core's `ZipEntry` (`packages/core/src/ingest/guard.ts`, additive; the guard's own checks are unchanged).

## Testing Strategy

**Unit tests** (`packages/formats/src/xlsx/*.test.ts`):
- `detect.test.ts` (exists; extend if gaps found): one example per `WorkbookFormat` including `undefined` for a non-spreadsheet ZIP; confirms the uncommitted `ZipEntry.method`/`.offset` fields are consumed correctly for `.xlsb` (`xl/workbook.bin` in the central directory, no inflation needed) and `.xlsm` (`xl/vbaProject.bin`, or an inflated `[Content_Types].xml` containing the macroEnabled main type).
- `parse.test.ts`: a workbook with no Header_Row on sheet 1 and a Header_Row on sheet 2 confirms Default_Sheet selection; a merged header range confirms the anchor-only value and blank siblings; a named `sheet` option that exists / does not exist; a date cell's `Cell_Text` matches its formatted `w`; a formula cell's `Cell_Text` is its computed value, not its formula text (criterion 2.2's "formatted text... else the raw value" — the formula's cached value `v`, read with `cellFormula: true`, is what SheetJS reports as `w`/`v` for Cell_Text purposes; the formula text itself is not surfaced as a cell's text at all, only preserved internally for P-XLSX-2).
- `leading-zero.test.ts`: the fixture case from criterion 7.7 (a German postcode cell holding `1234` against the `DE` `\d{5}` pattern); a column with no country hint falling back to the longest-value rule (criterion 7.3); a column that is neither a Postcode_Column, Account_Column, nor has any leading-zero text value (no finding); a Postcode_Column whose country has a non-fixed-length `Chromium_Zip_Pattern` (falls through to 7.3, not a crash).
- `write.test.ts`: writing with an absent sheet name returns `sheet_not_found` and no bytes; writing zero new columns still invokes a full `X.write` cycle (asserted indirectly via P-XLSX-1, and directly here by checking the output byte length differs from `originalBytes` even when content is unchanged, proving no shortcut ran); a new header name itself starting with `=` is escaped the same as a data value.
- `test/purity.test.ts` (existing, scans `src/` recursively): extended to confirm no file under `src/xlsx/` imports a DB, framework or Node network module — SheetJS itself is a permitted pure in-memory dependency.

**Property tests**: P-XLSX-1 to P-XLSX-3 as specified above, each ≥300 runs, each with a planted-bug record in `docs/kiro-usage.md`.

**Integration tests** (`apps/server/test/integration/ingest-xlsx.test.ts`, local Postgres), owned by this spec per Requirement 13, exercising the `ingest` spec's upload route and the new `ingest.parse-xlsx` job together:
- Uploading the `.xls`, `.xlsb`, `.xlsm` and `.ods` fixtures each returns a `Problem_Response` with a distinct `type`, and leaves no batch row and no Record (Requirement 13.1).
- Uploading the two-sheet fixture creates Records from the Default_Sheet only, each with `location.sheet`, `location.row` and `location.columns` set, and the German-postcode row's Record carries `location.findings` containing `ingest.xlsx.leading_zero_lost` while its `originalLines` value stays `"1234"` (Requirement 13.2, 7.6, 7.7).
- Re-running `ingest.parse-xlsx` for the same batch leaves the stored Records unchanged (Requirement 9.4).

**Out of this spec's test scope** (owned by the `ingest` spec's integration suite, mirroring `ingest-csv`'s division): the 20,001-row rejection's shared quota machinery, the daily-quota rejection, and the worker timeout/crash paths — all already proven once for CSV and shared infrastructure here.

## Requirements Traceability

| Requirement | Design element |
|---|---|
| R1 (pin SheetJS) | Overview decisions (already satisfied); dependency-lock assertions in CI, not a new unit test here |
| R2 (parse a workbook into a table) | `Xlsx_Parser` (Components); `parse.test.ts`; subsumed into P-XLSX-1 |
| R3 (classify by content) | `classifyWorkbook` (existing, `detect.ts`); `detect.test.ts` |
| R4 (refuse other spreadsheet formats) | Routes change (Components); Error Handling; integration test 13.1 |
| R5 (write new columns, original untouched) | `Xlsx_Writer` (Components); P-XLSX-2 |
| R6 (escape against formula injection) | Formula escaping (Components); P-XLSX-3 |
| R7 (leading zeros) | `Leading_Zero_Check` (Components); `leading-zero.test.ts`; integration test 13.2 |
| R8 (extract records) | `extractRecords` widening (Components); covered by the `ingest-csv` spec's existing `extract.test.ts` plus a new sheet-name case |
| R9 (accept XLSX through upload) | Server integration (Components); integration tests |
| R10 (limits and failure) | Error Handling; `xlsx.ts`/`parse-xlsx.job.ts` |
| R11 (properties) | Correctness Properties; Test configuration; planted-bug table |
| R12 (fixtures) | Fixtures component |
| R13 (integration tests) | Testing Strategy — integration tests |
| R14 (traceability, module boundary) | `purity.test.ts`; `docs/kiro-usage.md` entry; this table |

## As-built notes (M2-02)

Claude Code's review of this spec against the code as built. Where this section and the text above differ, this section is right.

- **Read options** (`sheet.ts` `READ_OPTIONS`): `type: "array"`, `dense: true`, `cellFormula`, `cellNF`, `cellText`, and `cellDates: false`, so a date is the stored serial number with its date format (`t: "n"`, `z`). The writer uses the same read. It writes with `type: "array"`, `bookType: "xlsx"`, `bookSST: true` and `compression: true`. The steps above that say `type: "buffer"` and `cellDates: true` are superseded.
- **Text encoding on write.** SheetJS's reader decodes `_xHHHH_` (either case) in every text, and its writer does not encode it. XML also drops CR. So `writeXlsx` encodes every text cell before writing (`encodeXstring`): an underscore that starts `_xHHHH_` becomes `_x005F_`, and CR becomes `_x000D_`. Shared strings are used because SheetJS decodes inline strings inconsistently. The property generator found both problems; P-XLSX-1 holds only with this encoding.
- **CRLF in cells.** SheetJS's reader folds CRLF to LF on every text it reads. The written file holds `_x000D_` (Excel reads it back as CR), but a SheetJS re-read shows LF. P-XLSX-3 therefore compares new values with CRLF folded.
- **Dense rows.** SheetJS's dense writer reads `!data[r]` for each row of `!ref` without checking it. `writeXlsx` gives every row of the range an array before writing.
- **Cell text** (`cellText`): a whole number in `General` format is its exact digits, because Excel's General display rounds long numbers such as account numbers to `1.23457E+13`. Otherwise the text is `w`, else the raw value. A formula cell's text is its cached value.
- **Width.** The parser's row width is the longest stored row from the header down, not `!ref`. A declared range such as `A1:XFD1048576` over a few cells would otherwise cost a loop over 16,384 columns per row.
- **Leading zeros.** The check is `leadingZeroFindings(headers, rows, {sheet, countryColumn?})`. A postcode column on a row whose country is named is judged only by that country's fixed length from `CHROMIUM_POSTCODE_DIGITS`. A country without a fixed digit-only length gives no finding: a 6-digit RU postcode in a column with 5-digit DE ones is whole. Without a country, the expected length is the longest all-digit value. `postcode-digits.test.ts` re-derives the table from `data/chromium-i18n/*.json`, giving 23 countries (IE is excluded because its pattern takes letters). The finding carries `{row, column, digits, expected}` and never the value.
- **Refusal routing.** The file extensions `.xls`, `.xlsb`, `.xlsm` and `.ods` declare the kind `xlsx`, so the guard's ZIP checks run first. The route classifies when the guard passes an XLSX, or refuses it with `zip.not_xlsx` or `upload.unknown_format` (OLE2 `.xls` holds NUL bytes, so it is not sniffed). It answers 415 with `type` `urn:4x35:problem:upload.<fmt>_not_supported` (`REFUSED_WORKBOOKS` in `routes.ts`). `problem()` takes an optional type, and `ProblemSchema.type` is a string.
- **Server reasons**: `xlsx.unreadable`, `xlsx.no_header`, `xlsx.format_unsupported` (a non-xlsx file that reached the parser), `xlsx.no_address_columns`, and `rows.limit`. The batch is `master_list` / `xlsx` with encoding `utf-8` and null delimiter and EOL. The record location is `{kind: "cell", sheet, row: sheetRow, columns, findings?}`.
- **Files as built.** There is one property file, `xlsx.property.test.ts`, holding P-XLSX-1..3 (300 runs each, seed 20261202) and the planted-bug run. Classification, parsing, extraction and the leading-zero cases are in `parse.test.ts` over the fixtures, and the postcode table is in `postcode-digits.test.ts`. `write.test.ts`, `detect.test.ts`, `leading-zero.test.ts` and `fixtures.test.ts` are not separate files: the properties and `parse.test.ts` cover their cases. The fixtures are checked byte for byte by `make-fixtures.ts --check`, because SheetJS writes them deterministically.
- **Generators**: 1 to 3 sheets, each with a header row of non-blank text and 0 to 8 data rows. A cell is full-Unicode grapheme text, a tricky literal (`_x0041_`, CRLF, formula prefixes, quotes, CJK/Arabic/Devanagari/Cyrillic/Greek, emoji), an integer or double (never -0), a boolean, a date serial with a date format, a formula with its cached value (number, text or boolean), or empty. The 0–50 rows and the merged-range generator above were not built: a merged header range is in the `two-sheet.xlsx` fixture.
