`ingest-mt101` is a child of the parent spec [`ingest`](../ingest/requirements.md). `ingest` stays the parent spec for upload, dedup and the parse job. `ingest-mt101` owns the MT101 codec.

# Implementation Plan: ingest-mt101

## Overview

Ticket M2-04 adds the MT101 codec (`charset`, `read`, `write`) to the pure workspace `packages/formats`, proves P1 (P-MT-1), P2 (P-MT-2) and P3 (P-MT-3) with fast-check, adds synthetic fixtures, and wires MT101 into the `ingest` spec's upload route, worker thread and a new parse job. Language: TypeScript 6.0.x, strict, ESM, no `any`.

Hot files (one ticket at a time): `packages/core/src/entities/record.ts` is not a listed hot file, but the `mt` location change in task 3.1 touches core; keep it to that variant. `packages/db/src/schema/*` and `drizzle/` are not touched (the location is jsonb). If a task finds it needs a schema change, stop and coordinate.

Tasks that edit the same file sit in different waves.

## Tasks

- [ ] 1. Spec committed and format-valid (M2-04)
  - [ ] 1.1 Validate and commit the spec
    - Run `validate_spec_format` on `requirements.md`, `design.md` and `tasks.md` and fix every error
    - Commit `.kiro/specs/ingest-mt101/{requirements.md,design.md,tasks.md,.config.kiro}`
    - _Requirements: R10.1_

- [ ] 2. Charset check (M2-04)
  - [ ] 2.1 Implement `packages/formats/src/mt101/charset.ts` and `charset.test.ts`
    - `mt101CharsetFindings(value)` built on `charactersOutside(value, "swift-x")`; one `mt101.charset` Finding naming the characters; no replacement
    - Unit tests: `é` and `東` give a Finding and the value is returned as given
    - _Requirements: R5.1, R5.3_

- [ ] 3. Reader (M2-04)
  - [ ] 3.1 Replace the `mt` variant of `RecordLocationSchema` in `packages/core/src/entities/record.ts`
    - New variant `{kind: "mt", message, txIndex, tag, option, byteStart, byteEnd}`; fix every compile error from the removed `field` key; no migration
    - _Requirements: R2.1, R2.2_

  - [ ] 3.2 Implement `packages/formats/src/mt101/read.ts`
    - Latin1 byte view, block split, Sequence_A and Sequence_B, EOL detection, UTF-8 fatal decoding per line
    - Records for 50F, 50H, 59, 59F with party role, account, name lines, address lines, verbatim `lines` and country hint; none for 50C, 50G, 50L, 59A
    - Findings `mt101.malformed` and `mt101.decode_error`
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R2.10, R2.11, R2.12, R10.4_

  - [ ] 3.3 Write `read.test.ts`
    - Examples listed in the design Testing Strategy, plus `purity.test.ts` for `src/mt101/`
    - _Requirements: R1.5, R1.6, R2.3, R2.6, R2.7, R2.9, R10.3_

- [ ] 4. Writer (M2-04)
  - [ ] 4.1 Implement `packages/formats/src/mt101/write.ts`
    - `renderField59F`, `renderField50F`, `spliceField`, `rewriteField` as in the design; all checks run so every Finding is returned
    - Never shorten a value; `mt101.value_too_long` for a value over 33 characters after its code, more than 4 coded lines, or an account line over 35 characters; `mt101.charset` through task 2.1
    - Join lines with the file's EOL
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R4.2, R4.3, R4.4, R4.5, R5.2, R6.1, R6.2, R6.4_

  - [ ] 4.2 Write `write.test.ts`
    - Ticket AC 4: a 59F with a 40-character street gives `mt101.value_too_long` and `rewriteField` returns bytes identical to the input
    - Street and number on one line when they fit, postcode form of the `3/` line, five coded lines, a 36-character account line, CRLF and LF joins
    - _Requirements: R3.2, R3.4, R4.1, R4.2, R4.3, R4.4, R6.4_

  - [ ] 4.3 Add `packages/formats/src/mt101/index.ts`
    - Export `readMt101`, `renderField59F`, `renderField50F`, `spliceField`, `rewriteField`, `mt101CharsetFindings` and the types; re-export from the `@4x35/formats` entry
    - _Requirements: R10.3_

- [ ] 5. Fixtures (M2-04)
  - [ ] 5.1 Write `fixtures/ingest/mt101/*.txt`
    - Several transactions; each option 50C, 50F, 50G, 50H, 50L, 59, 59A, 59F; one CRLF file; one 4 x 35 address with "C/O" and a PO box; fictional parties only
    - _Requirements: R9.1, R9.2, R9.3, R9.4_

  - [ ] 5.2 Write the fixture test in `read.test.ts` (`describe("fixtures")`)
    - Every fixture returns the expected Records (tag, option, account, name, lines, byte range) and none for 50C, 50G, 50L, 59A (ticket AC 3)
    - _Requirements: R9.5_

- [ ] 6. Property tests P1, P2 and P3 (M2-04)
  - [ ] 6.1 Build the domain arbitraries and write property test P1 in `mt101.property.test.ts`
    - Arbitraries in `test-support.ts` as in the design (no bare `fc.string()`; whitespace runs of 3 or more, tabs, NBSP, NFC and NFD, CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics; lengths 34, 35, 36)
    - **Property 1: bytes outside a replaced field are unchanged (P-MT-1)**
    - **Validates: P1**
    - Test name contains `P1` and `P-MT-1`; `numRuns` at least 500
    - Run the planted bug (`spliceField` trims whitespace of the byte after the field), record its counterexample and seed in `design.md` and `docs/kiro-usage.md`, then restore the real code
    - _Requirements: R6.1, R6.2, R7.1, R7.4, R7.5, R7.6_

  - [ ] 6.2 Write property test P2 in `mt101.property.test.ts`
    - **Property 2: re-emitting every field unchanged returns the original bytes (P-MT-2)**
    - **Validates: P2**
    - Test name contains `P2` and `P-MT-2`; `numRuns` at least 500
    - Run the planted bug (re-emit normalises EOL to LF), record counterexample and seed, restore the real code
    - _Requirements: R6.3, R7.2, R7.4, R7.5, R7.6_

  - [ ] 6.3 Write property test P3 in `mt101.property.test.ts`
    - **Property 3: every emitted line is at most 35 characters and in the SWIFT X set, or the write is refused (P-MT-3)**
    - **Validates: P3**
    - Test name contains `P3` and `P-MT-3`; `numRuns` at least 500; generate X-set and non-X-set text
    - Run the planted bug (the renderer cuts a value to 33 characters), record counterexample and seed, restore the real code
    - _Requirements: R3.5, R4.1, R4.2, R4.3, R4.4, R5.1, R5.2, R7.3, R7.4, R7.5, R7.6_

- [ ] 7. Checkpoint - codec and properties
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R7.4_

- [ ] 8. Server upload and parse job (M2-04)
  - [ ] 8.1 Add the MT101 entry to `apps/server/src/ingest/parse-worker.ts`
    - Same size, time and row limits as the CSV entry
    - _Requirements: R8.2_

  - [ ] 8.2 Update the upload route in `apps/server/src/ingest/`
    - Accept MT101 as a `payment_file` batch; sniff a `.txt` upload with no `kind` field; store format `mt101`, encoding `utf-8` and the EOL
    - On a Finding, return 422 problem+json with `batchId` and `reason`, write the batch as `failed(reason)`, enqueue no job; count Records against `rows.limit` and the daily row quota
    - Enqueue `ingest.parse-mt101` in the upload transaction
    - _Requirements: R8.1, R8.4, R8.5, R8.6_

  - [ ] 8.3 Implement the job `ingest.parse-mt101`
    - Re-read the stored bytes, insert Records, fan out the country structuring jobs in chunks of at most 200 record ids in one transaction; idempotent by (batch, pack, step, chunk)
    - _Requirements: R8.3, R8.7_

- [ ] 9. Integration test (M2-04)
  - [ ] 9.1 Write `apps/server/test/integration/ingest-mt101.test.ts`
    - Ticket AC 5, against local Postgres: uploading an MT101 fixture creates the expected Records; a `.txt` upload with no `kind` is accepted; a malformed file gives 422 and a `failed` batch; a repeated parse job leaves the records unchanged; Records count against `rows.limit`
    - _Requirements: R8.1, R8.3, R8.4, R8.5, R8.6, R8.7_

- [ ] 10. Log the spec in `docs/kiro-usage.md` (M2-04)
  - [ ] 10.1 Add the `ingest-mt101` entry
    - Row with date, ticket M2-04, surface, what ran, Kiro version and credits used (from `/usage` before and after); the three planted bugs with counterexample and seed
    - _Requirements: R10.2, R7.6_

- [ ] 11. Final checkpoint - validation gate
  - Run `npx vitest run packages/formats/src/mt101`, `npx vitest run apps/server/test/integration/ingest-mt101.test.ts`, `npx tsc -b`, `npx biome check packages/formats/src/mt101` and `./scripts/landing-checks.sh --fast`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R10.1_

## Notes

- Property tests are required by the ticket (AC 2), so they are not optional.
- A property task is done only after its planted bug failed with a recorded counterexample and seed and the real code was restored.
- Do not mark a task `[x]` before its tests pass.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["3.2"] },
    { "id": 3, "tasks": ["3.3", "4.1", "5.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "5.2"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["6.2"] },
    { "id": 7, "tasks": ["6.3"] },
    { "id": 8, "tasks": ["7"] },
    { "id": 9, "tasks": ["8.1"] },
    { "id": 10, "tasks": ["8.2"] },
    { "id": 11, "tasks": ["8.3"] },
    { "id": 12, "tasks": ["9.1"] },
    { "id": 13, "tasks": ["10.1"] },
    { "id": 14, "tasks": ["11"] }
  ]
}
```
