# Implementation Plan: confidence

## Overview

Ticket M2-15 adds confidence, risk and classification. The plan runs in implementation order: spec log; the confidence table; the classifier; the property tests; the migration and schema; the structuring job; the integration test; and the gate. Language is TypeScript (design uses TypeScript).

## Notes

- Hot files, one ticket at a time: `packages/db/src/schema/*` and `drizzle/` migrations. Coordinate before editing them. Migration `0010` adds only the two proposal columns and one index. `packages/core/src/provenance.ts` is not touched.
- `packages/core` stays pure: no I/O, framework, SDK or DB import.
- Property tests use domain arbitraries, never bare `fc.string()`, and `numRuns: 1000` each. The test name contains the property ID (P1 to P5, with C1 to C5 beside it).
- Each property task records one deliberately wrong implementation with its counterexample and seed in a `Planted bug` note on the task, before the real code is restored.
- Table values are ordinal scores, not measured accuracy. No copy presents them as accuracy.
- Do not mark a task `[x]` before its tests pass.
- Do not implement outside this ticket's deliverables.

## Tasks

- [ ] 1. Spec log (M2-15)
  - [ ] 1.1 Add the `docs/kiro-usage.md` row for the creation of the confidence spec
    - Row has date, ticket M2-15, surface, what ran, Kiro version and credits used
    - Confirm `.kiro/specs/confidence/` holds requirements.md, design.md (P1 to P5 with C1 to C5) and tasks.md
    - _Requirements: R1.1, R1.2, R1.3_

- [ ] 2. Core: confidence table (M2-15)
  - [ ] 2.1 Add `packages/core/src/structuring/confidence-table.ts`
    - `CONFIDENCE_TABLE_VERSION = "1"`, 24 frozen rows (6 kinds x origin x agree), `DEFAULT_AUTO_APPROVE_THRESHOLD = 0.8`, `lookupConfidence`
    - `autoApprovable` true only for `span` and `transform` rows with agree = yes
    - Comment states the values are ordinal scores, not accuracy
    - _Requirements: R2.1, R9.2, R9.3_

  - [ ] 2.2 Export the table and `CORE_MINIMAL_CLASSIFY_PACK` (mandatory `Ctry`, `TwnNm`) from the core index
    - _Requirements: R2.2, R3.1_

- [ ] 3. Core: classify (M2-15)
  - [ ] 3.1 Add the field validators in `packages/core/src/structuring/classify.ts`
    - `PstCd` against the chromium `zip` of the `Ctry` field's country, whole value
    - `TwnNm` in `evidence.knownTown`, `CtrySubDvsn` against sub keys and names (case-folded), `Ctry` as ISO alpha-2 with a chromium record
    - Not applicable when no zip, sub list or dataset confirmation exists
    - Deterministic field agrees when no applicable validator fails; LLM field needs one pass and no fail
    - _Requirements: R3.3, R6.1_

  - [ ] 3.2 Add `classify(proposal, pack, form, threshold, evidence?)`
    - Return `{ state, confidence, risk, reasons[], fieldConfidence[] }`; confidence is the minimum over mandatory elements, 0 when one is missing
    - `already_valid` rules, `auto_approvable` rules (C1, C2, C3, blocking findings, rejected candidates, source findings, mandatory present, threshold), else `needs_review`
    - Reason codes: the eight `classify.reason.*` keys, sorted and deduplicated, empty for the two other states
    - Risk: `tier * 1001 + (1000 - round(confidence * 1000))`
    - `TypeError` for a threshold outside [0,1]; no I/O import
    - _Requirements: R2.2, R3.1, R3.2, R3.3, R3.4, R3.5, R4.1, R5.1, R6.1, R8.1, R16.1_

  - [ ] 3.3 Write table-driven unit tests `packages/core/test/classify.test.ts`
    - One case per table row (24) and per reason code (8)
    - `already_valid` cases, risk tiers, threshold boundary
    - _Requirements: R13.1, R13.2, R3.2, R3.3, R3.4, R3.5_

- [ ] 4. Property tests (M2-15)
  - [ ] 4.1 Write the shared domain arbitraries in `packages/core/test/classify.property.test.ts`
    - Proposals built through `buildProposal`, whitespace runs, tabs, non-breaking spaces, CJK, Devanagari, Arabic, Cyrillic and diacritic Latin in NFC and NFD, lengths at 15/16/17, 34/35/36, 69/70/71
    - _Requirements: R12.1_

  - [ ] 4.2 Write property test P1 (C1)
    - Test name `P1 C1 dataset/inferred/external never auto_approvable`, `numRuns: 1000`
    - **Validates: P1**
    - Planted bug: record the wrong implementation, counterexample and seed here
    - _Requirements: R4.1, R12.1_

  - [ ] 4.3 Write property test P2 (C2)
    - Test name `P2 C2 reject finding never auto_approvable`, `numRuns: 1000`
    - **Validates: P2**
    - Planted bug: record the wrong implementation, counterexample and seed here
    - _Requirements: R5.1, R12.1_

  - [ ] 4.4 Write property test P3 (C3)
    - Test name `P3 C3 LLM field without agreeing validators never auto_approvable`, `numRuns: 1000`
    - **Validates: P3**
    - Planted bug: record the wrong implementation, counterexample and seed here
    - _Requirements: R6.1, R12.1_

  - [ ] 4.5 Write property test P4 (C4)
    - Test name `P4 C4 adding a finding or removing a field never raises confidence`, `numRuns: 1000`
    - **Validates: P4**
    - Planted bug: record the wrong implementation, counterexample and seed here
    - _Requirements: R7.1, R7.2, R12.1_

  - [ ] 4.6 Write property test P5 (C5)
    - Test name `P5 C5 classification is a pure function of its inputs`, `numRuns: 1000`
    - Reordered fields and findings, a different object for the same pack id@version, frozen inputs
    - **Validates: P5**
    - Planted bug: record the wrong implementation, counterexample and seed here
    - _Requirements: R8.1, R12.1_

- [ ] 5. Database: migration 0010 (M2-15)
  - [ ] 5.1 Add `drizzle/0010_proposal_classification.sql` and the schema change in `packages/db/src/schema/proposals.ts`
    - HOT FILES: `drizzle/` and `packages/db/src/schema/*` are coordinated, one ticket at a time; confirm no other ticket holds them before editing
    - `proposals.risk integer` (nullable), `proposals.classification jsonb` (nullable), index `proposals_record_risk_idx (record_id, risk)`
    - No grant change
    - _Requirements: R10.1, R10.2_

  - [ ] 5.2 Carry the new columns through `proposalToRow` and `storedProposal`
    - Per-field confidence goes into the stored `fields[].confidence`
    - _Requirements: R10.2, R11.2_

  - [ ] 5.3 Write migration tests
    - Applies on a fresh database; a second run changes nothing; index exists; old rows read with null `risk`
    - _Requirements: R10.1, R10.2_

- [ ] 6. Server: structuring job (M2-15)
  - [ ] 6.1 Build evidence and threshold in `apps/server/src/modules/structuring/structure.job.ts`
    - Evidence: `PipelineResult.validators.knownTown`, XML `lineElements` source elements, reader findings
    - Threshold from `workspaces.settings.autoApproveThreshold`, default from the table file; a bad stored value counts as unset
    - _Requirements: R9.1, R9.2, R11.1_

  - [ ] 6.2 Call `classify` before the Proposal insert and persist the result
    - Persist confidence, risk and classification (state, reasons, threshold, tableVersion, knownTown) on the Proposal row
    - Move the Record `proposed` to the returned state in the chunk transaction, with the `StructuringCompleted` step
    - Remove the old rule that sends every finding and every `origin: "llm"` field to review
    - _Requirements: R9.4, R11.1, R11.2, R11.3, R15.2_

- [ ] 7. Integration test (M2-15)
  - [ ] 7.1 Write `apps/server/test/integration/classify-job.test.ts`
    - 20 synthetic records: 8 rows of `data/demo/contractors.csv` and the 12 parties of `fixtures/ingest/pain001/pain.001.001.09-default-lf-spaces.xml`
    - Each record is in exactly one of `auto_approvable`, `needs_review`, `already_valid`; confidence, risk and threshold are persisted
    - Re-run on unchanged data gives identical states and confidences and writes nothing
    - _Requirements: R14.1, R14.2, R15.1, R15.2_

- [ ] 8. Validation gate (M2-15)
  - [ ] 8.1 Run the ticket's gate
    - `npx vitest run packages/core/test/classify.test.ts packages/core/test/classify.property.test.ts`
    - `make reset && npm run db:migrate`
    - `npm run test:integration -w apps/server -- classify-job`
    - `npm run typecheck -w packages/core && npm run lint -w packages/core`
    - Confirm the import-boundary check passes
    - _Requirements: R12.1, R13.1, R13.2, R14.1, R14.2, R15.1, R16.1_

## Task Dependency Graph

```json
{"waves":[{"id":0,"tasks":["1.1","2.1"]},{"id":1,"tasks":["2.2","5.1"]},{"id":2,"tasks":["3.1","5.2"]},{"id":3,"tasks":["3.2","5.3"]},{"id":4,"tasks":["3.3","4.1","6.1"]},{"id":5,"tasks":["4.2","4.3","4.4","4.5","4.6","6.2"]},{"id":6,"tasks":["7.1"]},{"id":7,"tasks":["8.1"]}]}
```


## Table v2 (owner decisions 2026-12-02)

- [x] 9.1 C6 `unconsumedInput` and `classify.reason.unconsumed_input`; job passes `classifyInput`.
- [x] 9.2 C7 structured split validators; hybrid unchanged.
- [x] 9.3 P6 and P7 with planted bugs (seeds 1506, 1507); unit cases; integration re-classify with input.
- [x] 9.4 Accuracy eval scores with `classify`; report and README refreshed.
