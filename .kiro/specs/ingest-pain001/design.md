`ingest-pain001` extends the parent `ingest` spec for the pain.001 format. `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-pain001` owns the codec.

# Design Document

## Overview

M2-03 (ADR 0010, ADR 0001), pillar P1 "ingest anything, round-trip its layout" and pillar P5 "pre-flight and export". The corrected pain.001 file must differ from the uploaded file only where addresses change. This spec adds a pure pain.001 codec to `packages/formats` (created by M2-01): a position-reporting SAX reader that reports the byte range of every `PstlAdr`, a splicer that replaces those ranges only, a renderer for the replacement XML, signature detection, `MsgId` replacement and offline XSD validation. The `ingest` spec keeps the upload route, dedup and the parse job; this spec changes only what those steps call for pain.001.

Decisions fixed by the ticket and ADR 0010, not reopened here:
- Versions: pain.001.001.03 and .09 are read and written; .12 is read only.
- The writer never re-serialises the file. It copies the original bytes and replaces the `PstlAdr` ranges.
- `<!DOCTYPE` is rejected before any other parsing. No entity is resolved. No network or file access.
- XSD validation uses `xmllint-wasm` 5.3.0 against the XSDs pinned in `schemas/xsd.lock.json` (M0-04). No network.
- Only UTF-8 is read. Another declared encoding is a Finding.
- The signature flag is re-derived from the immutable original bytes at export time. No column is added.

Out of scope: pre-flight and the choice of edits (M2-21), linking (M2-20), the export endpoint (M2-22), re-signing, writing .12.

## Architecture

```mermaid
flowchart LR
    subgraph formats["packages/formats/src/pain001 (pure)"]
        bytes["original bytes"] --> dt["containsDoctype (raw bytes)"]
        dt -- "no DOCTYPE" --> dec["decodeXml (UTF-8 only)"]
        dec --> scan["scanXml (sax, strict, xmlns)"]
        scan --> read["readPain001 -> records + ranges"]
        scan --> sig["detectSignature"]
        scan --> mid["replaceMsgId"]
        read --> edits["Edit[] (M2-22 builds them)"]
        edits --> render["renderPostalAddress"]
        render --> splice["splice(original, edits)"]
        splice --> xsd["validateXsd (xmllint-wasm)"]
    end
    upload["ingest spec: Upload_Service"] --> read
    dt -- "DOCTYPE" --> reject["Finding doctype_forbidden -> problem+json"]
```

`readPain001`, `splice`, `renderPostalAddress`, `detectSignature`, `replaceMsgId` and `validateXsd` are pure functions of their arguments. `validateXsd` reads only the XSD files in the repository cache.

## Components and Interfaces

All files are in `packages/formats/src/pain001/`. Existing on disk when this design was written: `scan.ts`, `splice.ts`, `render.ts`, `postal-address-order.ts`. Still to write: `read.ts`, `signature.ts`, `xsd.ts`, `index.ts`, the tests and the fixtures.

### `scan.ts`: `containsDoctype`, `decodeXml`, `ByteOffsets`, `scanXml`

- `containsDoctype(bytes)` searches the raw bytes for `<!DOCTYPE` in any letter case, as single bytes and as UTF-16LE/BE code units, before any decoding (`P-XML-4`).
- `decodeXml(bytes)` accepts UTF-8 with or without a BOM. It refuses a UTF-16 BOM, a declared encoding other than UTF-8 and invalid UTF-8, each with a Finding.
- `scanXml(text, handlers)` runs `sax` in strict, namespace-aware mode. `sax` reports UTF-16 code-unit offsets. `ByteOffsets.at(units)` converts them exactly to UTF-8 byte offsets (BOM adds 3), with its own tests over 1-, 2-, 3- and 4-byte characters.
- Findings: `ingest.pain001.doctype_forbidden`, `.encoding_unsupported`, `.decode_error`, `.not_well_formed`, `.not_pain001`, `.unsupported_version`, `.no_parties`. Finding params never carry file content.

### `read.ts`: `readPain001(bytes)`

Returns `{ok: true, version, records, findings}` or `{ok: false, findings}`. Order of checks: `containsDoctype`, `decodeXml`, `scanXml`, version from the root `Document` namespace (`urn:iso:std:iso:20022:tech:xsd:pain.001.001.03|09|12`; any other is `unsupported_version`).

Each Party with a `PstlAdr` (Dbtr, Cdtr, UltmtDbtr, UltmtCdtr, InitgPty, and `FinInstnId` of agents) yields:

```ts
type Pain001Record = {
  location: {xpath: string; byteStart: number; byteEnd: number; pmtInfIndex: number | null; txIndex: number | null; partyRole: PartyRole};
  name: string;
  originalLines: readonly string[]; // AdrLine values, then structured elements already present, in document order
  account: string | null;           // IBAN, else Othr/Id
  context: {serviceLevel: string | null; currencies: readonly string[]; debtorCountry: string | null; creditorCountry: string | null};
};
```

`byteStart` is the `<` of the `PstlAdr` start tag and `byteEnd` is exclusive, just after the `>` of its end tag. A self-closing `<PstlAdr/>` is one range. Prefix and default namespace are handled by namespace URI, not by prefix text.

### `render.ts` and `postal-address-order.ts`

`renderPostalAddress(fields, version, {prefix, indent, eol})` emits children in the XSD sequence of the version (`PostalAddress6` for .03, `PostalAddress24` for .09, from `POSTAL_ADDRESS_ORDER`, read from the pinned XSDs). It XML-escapes values, reuses the replaced element's prefix and indentation, and returns a `RenderError` that names the element for: `version.read_only`, `element.unavailable_in_version`, `length.exceeded`, `value.empty`, `value.invalid_character`, `value.pattern`, `element.repeated`, `adrline.limit_exceeded`. It never truncates. Length is counted in code points. The order table lists element, maximum length and maximum occurrences, and M2-22 cross-checks it against M2-06's element map.

### `splice.ts`: `splice`, `splicedRanges`

`splice(original, edits)` sorts edits by start, rejects an out-of-range or overlapping edit (`SpliceError`), and returns the original bytes with each range replaced by the UTF-8 bytes of the edit XML. Adjacent edits are allowed. `splicedRanges` reports where each edit's XML lands in the output (each range shifted by the length deltas of the edits before it).

### `signature.ts`: `detectSignature`, `replaceMsgId`

`detectSignature(bytes)` is true when the file has a `Signature` element in namespace `http://www.w3.org/2000/09/xmldsig#`, at any depth and with any prefix. `replaceMsgId(bytes, newMsgId)` finds `GrpHdr/MsgId`, XML-escapes the new text, and splices the text bytes of that element only (`P-XML-1` applied). A `MsgId` that is not found or is empty-element is a Finding.

### `xsd.ts`: `validateXsd(bytes, version)`

Runs `xmllint-wasm` on the bytes against the cached XSD for the version. The XSD set is loaded from the repository (`schemas/xsd/`); no URL is dereferenced. Returns `{valid: true}` or `{valid: false, errors}` with line and message only, and no file content beyond the parser message.

### Server integration (owned by the `ingest` spec, consuming this codec)

- The Upload_Service sniffs a pain.001 file, calls `readPain001`, and on `ok: false` returns an RFC 9457 `application/problem+json` response with the Finding code and marks the batch `failed`.
- On success it creates a batch of kind `payment_file` and enqueues the parse job in the same transaction (outbox, ADR 0005/0006). The parse job re-runs `readPain001` on the stored original bytes and creates one record per Party with its location and Payment_Context, idempotently by (batch, step, chunk).
- No schema change is planned. `packages/db/src/schema/*` is a hot file. If the stored location or context needs a column that does not exist, stop and coordinate.

### Fixtures: `fixtures/ingest/pain001/`

Synthetic and fictional only. Files: one each for .03, .09 and .12 (default namespace, LF, spaces); `.09` with `ns2:` prefix; `.03` with CRLF and tabs; `.09` with several `PmtInf`; a signed file; a DOCTYPE file; an XXE file; a file declaring `ISO-8859-1`. A `make-fixtures.ts --check` mode regenerates them and fails on drift, as for CSV.

## SAX parser decision (R2, ticket Scope 2)

Requirements: positions that map exactly to bytes (character offsets only with an exact, tested conversion), maintained, OSI-approved licence, no native code. Versions and licences read from the npm registry on 2026-11-29.

| Candidate | Version | Licence | Native code | Positions | Verdict |
|---|---|---|---|---|---|
| `sax` | 1.6.1 (published 2026-07-24, `latest`) | BlueOak-1.0.0 (OSI-approved 2024-01-19) | none; no runtime dependencies | `position` and `startTagPosition`, UTF-16 code units | Chosen. |
| `saxes` | 6.0.0 (modified 2022-05-17) | ISC | none | `position`, `line`, `column`, UTF-16 code units; strict XML with namespaces | Licence fits. No release since 2022. |
| `sax-wasm` | 3.3.0 (modified 2026-10-20) | MIT | WebAssembly | line and character, not byte offsets | Rejected: no byte offsets, so no exact conversion without a second pass. |
| `@rgrove/parse-xml` | 5.2.0 (modified 2026-11-12) | ISC | none | optional node offsets in a tree | Rejected: not SAX, and builds the whole tree. |
| DOM round-trip (`@xmldom/xmldom`, `fast-xml-parser`) | n/a | n/a | none | n/a | Rejected by ADR 0010: reorders attributes and loses formatting. |

Chosen as built: `sax` 1.6.1, pinned in `packages/formats/package.json` with `@types/sax` 1.2.7, with `ByteOffsets` for the exact conversion.

**Licence finding resolved (task 2.2, 2026-11-30).** The open question was whether BlueOak-1.0.0 meets R2.3's "OSI-approved licence". It does: the Open Source Initiative approved the Blue Oak Model License 1.0.0 on 2024-01-19 (https://opensource.org/license/blue-oak-model-license, SPDX `BlueOak-1.0.0`; also listed at https://opensource.org/licenses). The npm registry entry for `sax` 1.6.1 (read 2026-11-30) has `"license": "BlueOak-1.0.0"`, no `dependencies`, `dist-tags.latest` 1.6.1. The lock file already holds three other BlueOak-1.0.0 packages. So `sax` stays; no ADR is needed because R2.3 is met as written. `saxes` remains the fallback: the scanner's handler interface in `scan.ts` isolates the parser.

## Data Models

No new tables. Records use the existing record entity. As built: `location` (JSON, `kind: "xml"`) holds `xpath`, `byteStart`, `byteEnd`, `pmtInfIndex`, `txIndex`, `partyRole`, `lineElements`, `account {iban, other, bic}` and `context {version, serviceLevel, currencies, debtorCountry, creditorCountry}` (optional fields added to core's `RecordLocationSchema`; no migration); `party_role`, `name`, `original_lines` and `country_hint` are the existing columns. The batch kind is `payment_file`. The original bytes are stored once and are immutable; the signature flag and the ranges are always re-derived from them.

## Correctness Properties

Prework: criteria about module boundaries, upload-route behaviour, the usage log and fixtures are covered by the purity test, integration test and fixture `--check`, not by property tests. R7.1/R7.5 and R9 carry the four properties the ticket names. Renderer limits (R8) are edge cases tested with generators around each field limit.

### Property 1: bytes outside the spliced ranges are unchanged (P-XML-1)

FOR ALL generated pain.001 documents and FOR ALL non-overlapping Splice_Sets over their ranges, THE Pain001_Splicer SHALL satisfy: the output bytes outside the spliced ranges equal the original bytes outside those ranges, in the same order. Also applied to `replaceMsgId` on the signed fixture.

**Validates: Requirements 9.2, 10.5**

### Property 2: splicing a range with its own bytes is the identity (P-XML-2)

FOR ALL generated documents, THE Pain001_Splicer SHALL satisfy: splicing every `PstlAdr` range with its own original bytes returns a file byte-equal to the original.

**Validates: Requirements 9.3**

### Property 3: the reader finds what the splice reported (P-XML-3)

FOR ALL generated documents and Splice_Sets that replace whole `PstlAdr` ranges with valid `PstlAdr` XML, THE Pain001_Reader SHALL satisfy: the parties, roles and XPaths read from the output equal those read from the original, and each range equals the range reported by `splicedRanges` (the original range shifted only by the length deltas of the edits before it).

**Validates: Requirements 9.4**

### Property 4: any DOCTYPE is rejected first (P-XML-4)

FOR ALL generated inputs that contain `<!DOCTYPE` (any letter case, at any position, in UTF-8, UTF-16LE or UTF-16BE, with or without a BOM, inside an otherwise valid document, before or after the declaration), THE Pain001_Reader SHALL satisfy: it returns `ok: false` with `ingest.pain001.doctype_forbidden`, and the parser is never invoked (a spy on `scanXml` is not called).

**Validates: Requirements 7.1, 7.5**

### Test configuration

- File (as built): `packages/formats/src/pain001/pain001.property.test.ts` holds all four (one file, so the `scanXml` spy is set up once). Each property is one fast-check test whose name contains its ID (`P-XML-1` and so on), with a comment `**Feature: ingest-pain001, Property <n>: <text>**` above it. `P-XML-1` is also applied to `replaceMsgId` on the signed fixture in `signature.test.ts`.
- `numRuns`: 500 for `P-XML-1..3` (ticket AC 2). 500 for `P-XML-4` as well.
- Arbitraries live in `packages/formats/src/pain001/test-support.ts`, not bare `fc.string()`: a document generator (all three versions) with 1 to 6 `PmtInf`, 1 to 4 transactions each, optional ultimate parties and agents with or without `PstlAdr`, default or random prefix (`ns2`, `p`, `pain`, `doc`), LF or CRLF, two or four spaces, a tab or mixed space-tab indentation, and party names and address values drawn from CJK, Devanagari, Arabic, Cyrillic, Greek and Latin with diacritics, in NFC and NFD, with tabs, non-breaking spaces, runs of 3 or more spaces and the characters `& < > " '`. `P-XML-1` splices arbitrary byte ranges of the document with arbitrary text (the splice is format-agnostic); `P-XML-2` splices random subsets of the `PstlAdr` ranges with their own bytes; `P-XML-3` replaces random subsets with `renderPostalAddress` output (.03/.09; hand-built for read-only .12) over `AdrLine` values including lengths 15/16/17, 34/35/36 and 69/70. Length 71 is a refusal, tested in `render.test.ts` for every element at `max + 1`.
- Planted bugs: each property task records one deliberately wrong implementation, its counterexample and seed, before the real code is restored. See the table below.

### Planted bugs

Each wrong implementation lives beside the real one in `pain001.property.test.ts` ("each property catches its planted bug") and runs on every test run, so the record cannot go stale: the test passes only if the property fails the wrong code. `fc.check` with `seed: 20261130`, `numRuns: 500`, `endOnFailure: true` (no shrinking). Recorded 2026-11-30.

| Property | Wrong implementation | Caught on | Seed |
|---|---|---|---|
| P1 `P-XML-1` | `offByOneSplice`: each edit starts one byte early, dropping the byte before it | run 1 (path `0`): the first generated case | 20261130 |
| P2 `P-XML-2` | `normalisingSplice`: NFC-normalises the replacement text | run 1 (path `0`): the first generated case (it holds NFD text) | 20261130 |
| P3 `P-XML-3` | `unitLengthSplice`: counts the replacement in UTF-16 units, so non-ASCII replacements truncate the tail | run 1 (path `0`): the first generated case (it holds a non-ASCII replacement) | 20261130 |
| P4 `P-XML-4` | `parseFirstReader`: decodes and SAX-scans before the DOCTYPE search | run 1 (path `0`): the first generated case; the `scanXml` spy was called | 20261130 |

Candidate wrong implementations (not yet run): P1, the splicer trims whitespace from the kept bytes after an edit; P2, the end offset is taken at the `>` of the start tag for a prefixed element; P3, `splicedRanges` ignores the delta of earlier edits; P4, the DOCTYPE search is case-sensitive.

## Error Handling

- Every rejection is a Finding with a code starting `ingest.pain001.`; the server maps it to problem+json (HTTP 422) and sets the batch `failed`. Findings carry no file content.
- `splice` throws `SpliceError` for a range outside the file or overlapping edits; `renderPostalAddress` throws `RenderError` with the element name. Neither truncates or substitutes.
- A file with no `PstlAdr` returns `ok: true` with no records and a `no_parties` Finding, and the Upload_Service reports an empty batch rather than inventing records.

## Testing Strategy

- Unit: `ByteOffsets` over 1/2/3/4-byte characters and a BOM; `containsDoctype` for every case and width; reader against every fixture (parties, roles, XPaths, ranges, and the slice starts with `<…PstlAdr` and ends with `</…PstlAdr>`); renderer for each error code and every length limit (one over is refused); `detectSignature` and `replaceMsgId` on the signed fixture; `validateXsd` for .03 and .09 with every `PstlAdr` replaced, and the unchanged .12.
- Security: DOCTYPE and XXE fixtures rejected; a test with spies proves no network call and no file read is made for the XXE fixture (`fetch`, `node:http`, `node:fs` are replaced by throwing stubs while the reader runs).
- Property: P1 to P4 as above.
- Purity: `packages/formats/test/purity.test.ts` (from M2-01) must still pass, with `xmllint-wasm` and the XSD reads confined to `xsd.ts`.
- Integration: `apps/server/test/integration/ingest-pain001.test.ts` on the local Postgres: upload the .09 fixture, expect a `payment_file` batch and one record per party with location and context; upload the DOCTYPE and XXE fixtures, expect problem+json.

## Requirements Traceability

| Requirement | Design element |
|---|---|
| R1 (spec record, parser decision) | SAX parser decision; Correctness Properties; Planted bugs |
| R2 (parser and dependencies) | SAX parser decision; `ByteOffsets` |
| R3, R4 (version, encoding) | `readPain001`; `decodeXml` |
| R5, R6 (records, exact ranges) | `readPain001`; `scanXml`; fixture unit tests |
| R7 (DOCTYPE, XXE) | `containsDoctype`; P4 `P-XML-4`; security tests; server integration |
| R8 (render) | `render.ts`; `postal-address-order.ts` |
| R9 (splice) | `splice.ts`; P1, P2, P3 |
| R10 (signature, MsgId) | `signature.ts`; P1 applied |
| R11 (XSD) | `xsd.ts` |
| R12 (property tests) | Test configuration |
| R13 (upload) | Server integration |
| R14 (fixtures) | Fixtures |
| R15 (boundaries) | Architecture; purity test |
