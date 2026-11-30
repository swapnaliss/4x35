# Implementation Plan: ingest-pain001

## Overview

Ticket M2-03 adds the pain.001 codec to the pure workspace `packages/formats`: SAX reader with byte ranges, byte splice, address renderer, signature detection, `MsgId` replacement and offline XSD validation. It proves `P-XML-1..4` with fast-check, adds fictional fixtures, and wires the codec into the `ingest` spec's upload route and parse job. Language: TypeScript 6.0.x, strict, ESM, no `any`.

Already on disk when this plan was written (written, not yet tested or reviewed, so not marked `[x]`): `scan.ts`, `splice.ts`, `render.ts`, `postal-address-order.ts` in `packages/formats/src/pain001/`, and the `sax`, `@types/sax` and `xmllint-wasm` entries in `packages/formats/package.json` and `package-lock.json`.

Hot files (one ticket at a time): `package-lock.json` is touched only by task 2.1. `packages/db/src/schema/*` and `drizzle/` are not touched; if a task finds it needs a schema change, stop and coordinate. Tasks that edit the same file sit in different waves.

## Tasks

- [ ] 1. Spec committed and format-valid (M2-03)
  - [ ] 1.1 Validate and commit the spec
    - Run `validate_spec_format` on `requirements.md`, `design.md` and `tasks.md` and fix every error
    - 2026-11-30: committed; `validate_spec_format` not run (no Kiro session in the resumed run: no credit spend approved for it). Left open for the next Kiro session
    - Commit `.kiro/specs/ingest-pain001/{requirements.md,design.md,tasks.md,.config.kiro}`
    - _Requirements: R1.1, R1.2_

- [x] 2. Dependencies and parser decision (M2-03)
  - [x] 2.1 Verify the pinned dependencies
    - Confirm on the npm registry the versions of the chosen parser and `@types/sax`; confirm `xmllint-wasm` is 5.3.0 and was not already added by M0-04
    - Confirm `package-lock.json` changes only for these packages (the diff also drops two `devOptional` flags on `@types/node` and `undici-types`; explain or revert that)
    - 2026-11-30: registry checked (`sax` 1.6.1 latest, no dependencies; `xmllint-wasm` 5.3.0 was not added by M0-04, now in `packages/formats` and `apps/server`). Explained, kept: `xmllint-wasm` 5.3.0 declares a non-optional `peerDependencies: {"@types/node": ">=16"}`, so npm now reaches `@types/node` (and its `undici-types`) from a production dependency and drops their `devOptional` flags. No other lock change
    - _Requirements: R2.3, R2.4, R2.5_

  - [x] 2.2 Decide the parser licence question (needs a person)
    - `sax` 1.6.1 is BlueOak-1.0.0, which R2.3 does not clearly allow. Either record an accepted-licence decision in `design.md` and the PR handoff, or switch `scanXml` to `saxes` 6.0.0 (ISC) and update `package.json`, the lock file and the comparison table
    - Do not mark this task done without a recorded decision
    - 2026-11-30: decided. BlueOak-1.0.0 is OSI-approved (2024-01-19), so `sax` 1.6.1 meets R2.3 as written; recorded in `design.md` and the PR handoff
    - _Requirements: R2.3_

- [x] 3. Scanner and reader (M2-03)
  - [x] 3.1 Test `scan.ts`
    - `ByteOffsets` over 1-, 2-, 3- and 4-byte characters, a BOM, a query behind the cursor and an offset inside a surrogate pair
    - `containsDoctype` for letter cases, UTF-16LE and UTF-16BE, and a document without DOCTYPE
    - `decodeXml` for BOM, declared `ISO-8859-1`, UTF-16 BOM and invalid UTF-8
    - _Requirements: R2.1, R2.2, R4.1, R7.1_

  - [x] 3.2 Implement `readPain001` in `packages/formats/src/pain001/read.ts`
    - Order: `containsDoctype`, `decodeXml`, `scanXml`; detect the version from the root namespace; reject any other version with `ingest.pain001.unsupported_version`
    - One record per Party with a `PstlAdr` (Dbtr, Cdtr, UltmtDbtr, UltmtCdtr, InitgPty, agents) with `Xml_Location`, name, original lines, account and Payment_Context; handle default and prefixed namespaces by URI
    - No database, file or network access
    - _Requirements: R3.1, R3.2, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R6.1, R6.2_

  - [x] 3.3 Write reader unit tests in `read.test.ts`
    - Each fixture returns the expected parties, roles, XPaths and ranges; each slice starts with `<` + optional prefix + `PstlAdr` and ends with `</` + optional prefix + `PstlAdr>`; an unsupported version and a non-UTF-8 declaration are rejected with a Finding
    - _Requirements: R3.1, R3.2, R4.1, R5.1, R5.7, R6.1, R6.2, R6.3_

- [x] 4. Fixtures (M2-03)
  - [x] 4.1 Generate `fixtures/ingest/pain001/*.xml` with `make-fixtures.ts` and a `--check` mode
    - One each for .03, .09, .12; `ns2:` prefix; CRLF; tabs; several `PmtInf`; signed; DOCTYPE; XXE; `ISO-8859-1` declaration; fictional parties only
    - _Requirements: R14.1, R14.2, R14.3, R14.4_

- [x] 5. Property tests (M2-03)
  - [x] 5.1 Write the arbitraries in `test-support.ts`
    - Documents with 1 to 6 `PmtInf`, 1 to 4 transactions, default or random prefix, LF or CRLF, spaces, tabs or mixed indentation, whitespace runs of 3 or more and non-breaking spaces, names in CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics in NFC and NFD, value lengths 15/16/17, 34/35/36 and 69/70/71; random Splice_Sets. No bare `fc.string()`
    - _Requirements: R12.2_

  - [x] 5.2 Property `P-XML-1`: bytes outside the spliced ranges are unchanged
    - **Validates: P1**
    - Test name contains `P-XML-1`; `numRuns` 500 or more; also applied to `replaceMsgId` on the signed fixture
    - Plant a wrong implementation, record its counterexample and seed in `design.md`, then restore the real code
    - _Requirements: R9.2, R10.5, R12.1, R12.2, R1.4_

  - [x] 5.3 Property `P-XML-2`: splicing each range with its own bytes is the identity
    - **Validates: P2**
    - Test name contains `P-XML-2`; `numRuns` 500 or more; planted bug, counterexample and seed recorded in `design.md`
    - _Requirements: R9.3, R12.1, R12.2, R1.4_

  - [x] 5.4 Property `P-XML-3`: the reader finds what the splice reported
    - **Validates: P3**
    - Test name contains `P-XML-3`; `numRuns` 500 or more; compare reader output on the splice result with `splicedRanges`; planted bug, counterexample and seed recorded in `design.md`
    - _Requirements: R9.4, R12.1, R12.2, R1.4_

  - [x] 5.5 Property `P-XML-4`: any DOCTYPE is rejected before any other parsing
    - **Validates: P4**
    - Test name contains `P-XML-4`; `numRuns` 500 or more; generated DOCTYPE in any case, width and position; assert `scanXml` is never called; planted bug, counterexample and seed recorded in `design.md`
    - _Requirements: R7.1, R7.5, R1.4_

- [x] 6. Renderer and splice unit tests (M2-03)
  - [x] 6.1 Test `render.ts` and `postal-address-order.ts` in `render.test.ts`
    - Sequence order per version; escaping; prefix and indent reuse; `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` and `DstrctNm` refused for .03 with the element named; one character over every XSD length refused and never truncated; .12 refused as read-only
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8_

  - [x] 6.2 Test `splice.ts` in `splice.test.ts`
    - Adjacent edits, overlapping edits, out-of-range edits, empty replacement, `splicedRanges` order
    - _Requirements: R9.1_

- [x] 7. Signature and MsgId (M2-03)
  - [x] 7.1 Implement `detectSignature` and `replaceMsgId` in `signature.ts`
    - Use `scanXml`; a `Signature` in the xmldsig namespace at any depth and prefix; `replaceMsgId` splices the `GrpHdr/MsgId` text bytes only
    - _Requirements: R10.1, R10.2, R10.4_

  - [x] 7.2 Write tests in `signature.test.ts`
    - Signed fixture detected, unsigned fixtures not detected, a `Signature` in another namespace not detected, `replaceMsgId` changes only the `MsgId` text bytes
    - _Requirements: R10.1, R10.3, R10.5_

- [x] 8. XSD validation (M2-03)
  - [x] 8.1 Implement `validateXsd` in `xsd.ts`
    - `xmllint-wasm` against the XSDs in `schemas/xsd/`; no network
    - _Requirements: R11.1, R11.2_

  - [x] 8.2 Write tests in `xsd.test.ts`
    - .03 and .09 fixtures with every `PstlAdr` replaced by a rendered structured address are valid; the unchanged .12 fixture is valid for .12; an invalid file is reported with line and message
    - _Requirements: R11.3, R11.4_

- [x] 9. Security tests (M2-03)
  - [x] 9.1 Write `security.test.ts`
    - DOCTYPE and XXE fixtures are rejected; with throwing stubs for `fetch`, `node:http`, `node:https`, `node:net` and `node:fs`, reading the XXE fixture makes no call and resolves no entity
    - _Requirements: R7.1, R7.3_

- [x] 10. Exports and purity (M2-03)
  - [x] 10.1 Create `packages/formats/src/pain001/index.ts` and re-export it from `packages/formats/src/index.ts`
    - Export `readPain001`, `splice`, `splicedRanges`, `renderPostalAddress`, `detectSignature`, `replaceMsgId`, `validateXsd` and the types
    - Extend `packages/formats/test/purity.test.ts` so only `xsd.ts` may touch the XSD files and nothing imports a DB, framework or `node:net`
    - _Requirements: R15.1, R5.8_

- [x] 11. Server integration (M2-03)
  - [x] 11.1 Wire pain.001 into the `ingest` spec's upload and parse job in `apps/server/src/ingest/`
    - Sniff the format; on a Finding return problem+json and set the batch `failed`; on success create a `payment_file` batch and enqueue the parse job in the same transaction; the parse job re-runs `readPain001` and creates one record per Party with location and Payment_Context, idempotently
    - _Requirements: R7.2, R7.4, R13.1, R13.2_

  - [x] 11.2 Write `apps/server/test/integration/ingest-pain001.test.ts`
    - Upload the .09 fixture: one `payment_file` batch, one record per party with location and context stored; upload the DOCTYPE and XXE fixtures: problem+json
    - _Requirements: R7.2, R7.4, R13.1, R13.2_

- [x] 12. Kiro usage log (M2-03)
  - [x] 12.1 Keep the `docs/kiro-usage.md` entry for this spec current
    - Row with date, ticket M2-03, surface, what ran, Kiro version and credits used (from `/usage` before and after); the planted bugs are recorded in `design.md`
    - _Requirements: R1.3, R1.4_

- [x] 13. Final checkpoint - validation gate
  - Run `node fixtures/ingest/pain001/make-fixtures.ts --check`, `npx vitest run packages/formats/src/pain001`, `npx vitest run apps/server/test/integration/ingest-pain001.test.ts`, `npx tsc -b`, `npx biome check packages/formats/src/pain001 fixtures/ingest/pain001` and `./scripts/landing-checks.sh --fast`
  - Ensure all tests pass and task 2.2 has a recorded decision
  - _Requirements: R15.1_

## Notes

- Property tests are required by the ticket (AC 2, AC 3), so they are not optional.
- A property task is done only after its planted bug failed with a recorded counterexample and seed and the real code was restored.
- Do not mark a task `[x]` before its tests pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["3.1", "6.1", "6.2"] },
    { "id": 4, "tasks": ["3.2", "7.1", "8.1"] },
    { "id": 5, "tasks": ["3.3", "4.1", "7.2"] },
    { "id": 6, "tasks": ["5.1", "8.2", "9.1"] },
    { "id": 7, "tasks": ["5.2", "5.3", "5.4", "5.5"] },
    { "id": 8, "tasks": ["10.1"] },
    { "id": 9, "tasks": ["11.1"] },
    { "id": 10, "tasks": ["11.2"] },
    { "id": 11, "tasks": ["12.1"] },
    { "id": 12, "tasks": ["13"] }
  ]
}
```
