`ingest-mt101` is a child of the parent spec [`ingest`](../ingest/requirements.md). `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-mt101` owns the MT101 codec.

# Design Document

## Overview

M2-04, pillar P1. This spec adds `packages/formats/src/mt101/{read,write,charset,index}.ts`, a pure codec for the party fields 50a and 59a of MT101 messages, and the server wiring that accepts an MT101 file as a `payment_file` batch. `packages/formats` already exists (created by M2-01); this ticket adds a folder to it and creates no workspace.

Decisions fixed before this design:
- **Scanning.** The structure is scanned byte-wise on a latin1 view of the bytes, so a string index is a byte offset. Each line's text is decoded as UTF-8 with fatal errors. EOL is CRLF or LF, detected per file. Invalid UTF-8 gives `mt101.decode_error`. No MT101 message, or no Block_4, gives `mt101.malformed`. The upload is then rejected with 422 and the batch is written as `failed(reason)`.
- **Location.** `message` is the 0-based message index in the file. `txIndex` 0 is Sequence_A, 1..n is the n-th Sequence_B. `tag` is "50" or "59". `option` is "" | "A" | "C" | "F" | "G" | "H" | "L". The byte range runs from the field's leading `:` to the end of its last line, EOL excluded. This replaces the unused `{kind:"mt", message, field}` variant of `RecordLocationSchema` in `packages/core/src/entities/record.ts`. The location is stored as jsonb, so no migration is needed.
- **Records.** 50F and 50H give party role `debtor`. 59 and 59F give `creditor`. `account` is the first line without its leading `/` when it starts with `/`, else null (a 50F party identifier such as `IDNO/DE/123` is not an account). F option: name lines are the `1/` lines; address lines are the `2/` and `3/` lines verbatim with their codes; lines with codes 4 to 8 stay in `lines` and are not address lines. Free format (50H, 59): the first line after the account is the name, the rest are address lines. Every Record carries all field lines verbatim (`lines`) so a field can be re-emitted. `countryHint` is the country code of the first `3/CC/` line when core knows it.
- **Writer.** `1/` name lines, then `2/` lines (street and building number on one line when it fits, else one line each; then building name, floor, room, PO box, district, town location, country subdivision, each address line, each on its own `2/` line), then `3/CC/Town` (or `3/CC/PostCode Town` when a postcode is approved). Each value must fit 33 characters after its `n/` code. The field holds at most 4 coded lines after the account line. The account line is at most 35 characters including its `/`. Otherwise `mt101.value_too_long`. `rewriteField(original, location, rendered)` returns the original bytes unchanged with the findings when the render failed.
- **Server.** A new job `ingest.parse-mt101` (records into `records`, then the country structuring fan-out like the CSV parse job). The worker gets an MT101 entry beside CSV with the same limits. The batch stores kind `payment_file`, format `mt101`, encoding `utf-8` and the EOL. Records count against the 20,000-row limit (`rows.limit`) and the daily row quota. A `.txt` upload with no `kind` field whose content is MT101 is accepted as MT101.

## Architecture

```mermaid
flowchart LR
    subgraph formats["packages/formats/src/mt101 (pure)"]
        read["readMt101"] --> recs["Mt_Records"]
        render["renderField59F / renderField50F"] --> charset["Mt101_Charset_Check"]
        render --> rewrite["rewriteField"]
        rewrite --> splice["spliceField"]
    end
    upload["ingest: Upload_Service"] --> worker["Parse_Worker (MT101 entry)"]
    worker --> read
    read -- "finding" --> failed["422 problem+json\nbatch failed(reason)"]
    read -- "ok" --> job["ingest.parse-mt101"]
    job --> records["records"]
    job --> fanout["country structuring fan-out"]
    export["M2-22 (future)"] --> rewrite
    link["M2-20 (future)"] --> recs
```

The reader and writer are pure functions of bytes (and, for the writer, the approved values). The server calls the reader inside the worker thread so a large file does not block the request.

## Components and Interfaces

### Reader: `packages/formats/src/mt101/read.ts`

As built (types in `types.ts`):

```ts
interface Mt101Location {
  kind: "mt"; message: number; txIndex: number;
  tag: string;            // "50", "59" (and every other tag for non-party fields)
  option: string;         // "" | "A" | "C" | "F" | "G" | "H" | "L" for 50a/59a
  byteStart: number; byteEnd: number;
}
interface Mt101Field { location: Mt101Location; lines: readonly string[] }   // every block-4 field
interface Mt101Message { index: number; eol: "\r\n" | "\n"; fields: readonly Mt101Field[]; transactions: number }
interface Mt101Party {
  location: Mt101Location;
  partyRole: "debtor" | "creditor";
  account: string | null;            // first line without its "/", when it starts with "/"
  partyIdentifier: string | null;    // 50F only: a first line `CODE/CC/id`, verbatim
  nameLines: readonly string[];      // F: the `1/` lines with their code; free format: the first line
  name: string | null;               // F: the `1/` lines' text joined by "\n"; free format: the first line
  addressLines: readonly string[];   // F: `2/` and `3/` lines with their codes; free format: the rest
  lines: readonly string[];          // every line of the field, verbatim
  countryHint: string | null;        // F: the first `3/CC/` line's code when core knows it
}
interface Mt101Finding { code: Mt101FindingCode; target?: string; length?: number; limit?: number;
  characters?: readonly string[]; message?: number }   // never the value itself

function readMt101(bytes: Uint8Array):
  | { ok: true; eol: "\r\n" | "\n"; messages: readonly Mt101Message[]; parties: readonly Mt101Party[] }
  | { ok: false; findings: readonly Mt101Finding[] };
function inspectMt101(bytes: Uint8Array, maxRows = MAX_DATA_ROWS): /* readMt101, or { ok: false, tooMany: true, eol } */;
```

Steps:
1. The whole file is decoded once with `TextDecoder("utf-8", {fatal: true})`; a failure gives `mt101.decode_error`. A UTF-8 BOM is skipped (offsets still count it).
2. Build a latin1 view of the bytes (one character per byte). Each `{1:` starts a message; it runs to the next `{1:` or the end of the file.
3. In the message, `{4:` must be followed by CRLF or LF (the message's EOL) and closed by `<EOL>-}`; otherwise `mt101.malformed`. Lines between are split on that EOL.
4. A field starts at a line `:<2 digits><optional letter>:`; following lines continue it. Text before the first field is `mt101.malformed`.
5. Sequence_A is the fields before the first `:21:`; each `:21:` starts a Sequence_B. `txIndex` counts them.
6. Every field is returned (`messages[].fields`) with its lines decoded as UTF-8; parties are made from 50F, 50H, 59 and 59F only.
7. Byte offsets are the latin1 string indices, so `byteStart` and `byteEnd` address the original bytes directly.

`countryHint` uses `countryByAlpha2` from `@4x35/core` (the bundled country list).

### Writer: `packages/formats/src/mt101/write.ts`

```ts
interface Mt101AddressFields {     // approved values by element name (`ELEMENTS` in core)
  StrtNm?, BldgNb?, BldgNm?, Flr?, Room?, PstBx?, PstCd?, TwnNm?, TwnLctnNm?, DstrctNm?,
  CtrySubDvsn?, Ctry?: string; AdrLine?: readonly string[];
}
type RenderResult =
  | { ok: true; text: string; lines: readonly string[] }   // text starts with `:59F:` / `:50F:`
  | { ok: false; findings: readonly Mt101Finding[] };

function renderField59F(account: string | null, nameLines: readonly string[], fields: Mt101AddressFields, options?: { eol?: "\r\n" | "\n" }): RenderResult;
// 50F: the first line is mandatory, passed verbatim: `/account` or a party identifier `CODE/CC/id`.
function renderField50F(firstLine: string, nameLines: readonly string[], fields: Mt101AddressFields, options?: { eol?: "\r\n" | "\n" }): RenderResult;
function renderField(location: { tag; option }, lines: readonly string[], eol): string;   // re-emit a read field
function spliceField(original: Uint8Array, location: { byteStart; byteEnd }, newText: string): Uint8Array;
function spliceFields(original: Uint8Array, edits: readonly { location; text }[]): Uint8Array;   // last first; overlap throws
function rewriteField(original: Uint8Array, location: { byteStart; byteEnd }, rendered: RenderResult):
  { bytes: Uint8Array; findings: readonly Mt101Finding[] };
```

`nameLines` are given without the `1/` code. The CRLF default is the FIN standard; the export passes the message's EOL.

Render order of `2/` lines: `StrtNm` and `BldgNb` joined by a space on one line when the joined value fits 33 characters, else one line each; then `BldgNm`, `Flr`, `Room`, `PstBx`, `DstrctNm`, `TwnLctnNm`, `CtrySubDvsn`, then each `AdrLine`. The `3/` line is `3/<Ctry>/<TwnNm>` or `3/<Ctry>/<PstCd> <TwnNm>`.

Checks, each adding a Finding and no text (all run, so a caller receives every Finding at once):
1. Charset on every new value and on the first line: `mt101.charset`.
2. Length of each value after its `n/` code, in code points: more than 33 gives `mt101.value_too_long`.
3. No `Ctry` or no `TwnNm` for the `3/` line: `mt101.town_country_required`.
4. Number of coded lines after the first line: more than 4 gives `mt101.value_too_long` (target `lines`).
5. First line (account with its `/`, or the 50F identifier): more than 35 gives `mt101.value_too_long`.

`spliceField` is `bytes[0..byteStart] + utf8(newText) + bytes[byteEnd..]`. `rewriteField` calls `spliceField` only when the render succeeded; otherwise it returns the original bytes and the Findings.

### Charset: `packages/formats/src/mt101/charset.ts`

`nonXCharacters(value)`, `isXLine(value)` and `charsetFinding(target, value)` use core's `CHARSETS["swift-x"]` without CR and LF (which only separate lines). `charsetFinding` returns one `mt101.charset` Finding naming the distinct characters in order. It never replaces a character. The `swift-x` set is not verified against a captured source yet (`verified: false`, BL-01), so the check reports against the set core holds and the audit report must not present it as certified.

### Server integration (owned by the `ingest` spec, consuming this codec)

- **Upload route.** `declaredKind` treats a `.txt` upload with no `kind` field as MT101 when core's `sniffKind` says MT101 (content starts with `{1:`); every other mismatch stays the guard's `upload.kind_mismatch`. The batch stores kind `payment_file`, format `mt101`, encoding `utf-8` and the EOL. A Finding gives `422 application/problem+json` with `batchId` and `reason`, the batch is inserted and moved to `failed(reason)` in the same transaction, and no job is enqueued.
- **Worker thread.** `parse-worker.ts` gets an `mt101` entry beside `csv` with the same limits (heap, time, one parse at a time): `checkMt101InWorker` (upload: EOL and party count) and `parseMt101InWorker` (job: the parties), both running `apps/server/src/ingest/mt101.ts` `checkMt101`.
- **Parse job.** `ingest.parse-mt101` locks the batch, re-reads the stored bytes in the worker, inserts one Record per party (`location`, `partyRole`, `name`, `originalLines` = the address lines, `countryHint`), then fans out the country structuring jobs in chunks of at most 200 record ids, in one transaction. A replay finds the batch no longer `uploaded` and changes nothing; the enqueue is keyed by (batch, pack, step, chunk).
- **Limits.** The number of Mt_Records counts against `rows.limit` (20,000) and the daily row quota.

### Fixtures: `fixtures/ingest/mt101/*.txt`

Hand-written, fictional parties. Files: several transactions with each option (50C, 50F, 50G, 50H, 50L; 59, 59A, 59F), a CRLF file, and a file with a 4 x 35 address holding "C/O" and a PO box. A test reads each fixture and compares against an expected-records table.

## Data Models

No schema change. The Record location is the `mt` variant of `RecordLocationSchema`, replaced as described above (jsonb). The batch row already holds kind, format, encoding and eol columns; this spec decides their values for MT101.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: P1 bytes outside a replaced field are unchanged (P-MT-1)

FOR ALL generated MT101 messages and all Mt_Records of them and all valid new field texts, THE Mt101_Writer SHALL satisfy: `spliceField(original, location, newText)` equals `original[0..byteStart] + utf8(newText) + original[byteEnd..]`, so every byte outside the Field_Range is unchanged.

**Validates: Requirements 6.1, 6.2, 7.1**

### Property 2: P2 re-emitting every field unchanged returns the original bytes (P-MT-2)

FOR ALL generated MT101 messages, THE Mt101_Writer SHALL satisfy: re-emitting every block-4 field (and, separately, every Mt_Record) from its read lines with `renderField` through `spliceFields` returns bytes identical to the original.

**Validates: Requirements 6.3, 7.2**

### Property 3: P3 every emitted line is at most 35 characters and in the SWIFT X set, or the write is refused (P-MT-3)

FOR ALL generated approved fields, account and name lines, THE Mt101_Writer SHALL satisfy: either every line of the rendered text (the first without its `:<tag>F:`) is at most 35 code points, every character is in the Swift_X_Set and every given value stands whole on some line (never shortened), or the result is `ok: false` with at least one Finding of `mt101.value_too_long`, `mt101.charset` or `mt101.town_country_required`, and `rewriteField` returns the original bytes.

**Validates: Requirements 3.5, 4.1, 4.2, 4.3, 4.4, 5.1, 5.2, 7.3**

### Test configuration

- **Library**: fast-check 4.10.2, `numRuns` at least 500 for each property (the ticket's number).
- **Domain arbitraries** in `packages/formats/src/mt101/test-support.ts`, no bare `fc.string()`:
  - `mt101Message`: builds a file from blocks `{1:}`, `{2:}`, `{3:}`, `{4:...-}`, `{5:}` with Sequence_A and 1 to 4 Sequence_B, every option of 50a and 59a, CRLF or LF, and a mix of non-party fields.
  - `partyText`: SWIFT X letters plus, in a separate run share, Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics (NFC and NFD), whitespace runs of 3 or more, tabs and non-breaking spaces. The generator for P1 and P2 may produce UTF-8 text because the codec keeps original bytes; the generator for P3 produces both X-set and non-X-set text, to hit both outcomes.
  - Lengths: values of 32, 33, 34 characters after a code, accounts of 34, 35, 36 characters, and 3, 4, 5 coded lines. Lengths 34, 35 and 36 are also used for whole lines.
- **Files**: `packages/formats/src/mt101/mt101.property.test.ts`: one `describe` per property titled `P<n> (P-MT-<n>)`, each with the property test (≥ 500 runs, `FC_NUM_RUNS` can raise it) and its planted-bug test; plus a reader model check (generated parties equal the read parties). The P3 test also asserts that both outcomes occur (more than 10% of renders succeed).
- **Planted bugs**: one deliberately wrong implementation per property, with the seed and counterexample recorded in the table below.

| Property | Planted bug (as run) | Caught | Seed |
|---|---|---|---|
| P1 (P-MT-1) | the splice also swallows the EOL after the field (`byteEnd + EOL`) | after 1 run: the first generated file with a party | 2041 |
| P2 (P-MT-2) | the re-emit joins lines with LF whatever the message's EOL | after 3 runs: a CRLF file with a multi-line field | 2042 |
| P3 (P-MT-3) | values cut to 33 characters instead of refused | after 50 runs: `{tag:"50", nameLines:["A"×36, "A"], TwnNm:"A", Ctry:"DE"}` | 2043 |

The planted implementations live in `mt101.property.test.ts` (one test per property asserts that `fc.check` fails on it with the seed above and logs the counterexample); the real code was never changed. Kiro's P1 bug ("trims whitespace of the byte after the field") became the EOL swallow, which the generator always reaches. P3's statement gained "every given value stands whole on some line": without it, cutting a value keeps every line valid and the planted bug would pass.

## Error Handling

- No MT101 message or no Block_4: `mt101.malformed`; the upload returns 422 and the batch is `failed(reason)`.
- Invalid UTF-8 anywhere in the file: `mt101.decode_error`; same rejection path; the batch's encoding is stored as `unknown`.
- Value too long, too many lines or account too long: `mt101.value_too_long`; the writer returns no text and `rewriteField` keeps the original bytes.
- Character outside the Swift_X_Set: `mt101.charset`; same behavior. No character is replaced.
- Row count over 20,000: `inspectMt101` reports `tooMany`, the Upload_Service fails the batch with `rows.limit` (EOL still stored), same rejection path as CSV.
- Missing country or town for the `3/` line: `mt101.town_country_required`; the writer returns no text.

## Testing Strategy

**Unit tests** (`packages/formats/src/mt101/*.test.ts`):
- `read.test.ts`: each fixture returns the expected records (R9.5); no Record for 50C, 50G, 50L, 59A; `message` and `txIndex` for a two-message file; account present and absent; `IDNO/DE/123` is not an account; codes 4 to 8 stay in `lines` and out of address lines; `mt101.malformed` and `mt101.decode_error`; CRLF and LF detection.
- `write.test.ts`: ticket AC 4: a 59F built from fields with a 40-character street yields `mt101.value_too_long` and `rewriteField` returns bytes identical to the input; street and number on one line when they fit; postcode form of the `3/` line; five coded lines; a 36-character account line.
- `charset.test.ts`: a value with `é` or `東` yields `mt101.charset` and is not replaced.
- `test/purity.test.ts` (M2-01, scans `src/` recursively): no source file in `src/mt101/` imports a DB, framework or Node I/O module.

**Property tests**: P1 to P3 as above.

**Integration test** (`apps/server/test/integration/ingest-mt101.test.ts`, local Postgres): ticket AC 5: uploading an MT101 fixture creates the expected Records; a `.txt` upload with no `kind` is accepted; a malformed file gives 422 and a `failed` batch; the parse job run twice leaves the records unchanged; the row limit counts Records.

## Requirements Traceability

| Requirement | Design element |
|---|---|
| R1 (read messages and blocks) | Reader steps 1 to 6; `read.test.ts` |
| R2 (Records for 50a and 59a) | Reader, `MtRecord`; `read.test.ts` |
| R3 (render F options) | Writer; `write.test.ts` |
| R4 (never shorten) | Writer checks 2 to 4; Property 3 (P-MT-3) |
| R5 (SWIFT X set) | Charset; Property 3 (P-MT-3) |
| R6 (replace one field) | `spliceField`; Properties 1 and 2 |
| R7 (properties) | Test configuration; planted-bug table |
| R8 (upload) | Server integration; integration test |
| R9 (fixtures) | Fixtures; `read.test.ts` |
| R10 (traceability, boundary) | `purity.test.ts`; `docs/kiro-usage.md` entry |
