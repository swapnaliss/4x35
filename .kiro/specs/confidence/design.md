# Design Document

## Overview

Ticket M2-15 adds `classify` to `packages/core`. It reads a finished Proposal, scores each field from a closed table, takes the minimum over the mandatory elements as the confidence, and returns a state, a risk rank and reason codes. The structuring job calls it for each record and stores the result with the Proposal. Nothing in this stage creates a value: it only reads provenance, findings and evidence the pipeline already produced (ADR 0008, ADR 0014).

### Design decisions

These are fixed by the ticket owner and are not open for change in this spec.

1. **API.** `classify(proposal, pack, form, threshold, evidence?)` returns `{ state, confidence, risk, reasons[], fieldConfidence[] }`, in `packages/core/src/structuring/classify.ts`, pure with no I/O. `pack` is `{ id, version, mandatory(form) -> Element[] }`. The core-minimal pack's mandatory elements are `Ctry` and `TwnNm` for both forms. `evidence` is optional: `{ knownTown?: ElementRef[], source?: { element, value }[] | null, sourceFindings?: string[] }`. It holds what a Proposal does not: the dataset stage's known-town confirmations, the input's own structured elements (pain.001 `lineElements`), and reader findings such as `ingest.xlsx.leading_zero_lost`. C5 holds over (Proposal, evidence, pack id@version, table version, threshold). The evidence comes from the same deterministic pipeline run and is stored in the classification, so re-classifying from storage gives the same result.
2. **Table.** `confidence-table.ts` is closed and versioned (`version: "1"`), one row per (provenance kind x origin {deterministic, llm} x validatorsAgree {yes, no}), 6 x 2 x 2 = 24 rows. Each row has a confidence in [0,1] and `autoApprovable`, true only for `span` and `transform` rows with agree = yes. `DEFAULT_AUTO_APPROVE_THRESHOLD = 0.8`. The values are ordinal scores, not measured probabilities. No copy may present them as accuracy (CLAUDE.md claims discipline); M2-25 and M3-07 measure. Field confidence is the table row. Proposal confidence is the minimum field confidence over the pack's mandatory elements for the form. A missing mandatory element gives 0.
3. **Validators per field** (deterministic, pure):
   - `PstCd`: the chromium `zip` regex of the `Ctry` field's country matches the whole value.
   - `TwnNm`: listed in `evidence.knownTown`.
   - `CtrySubDvsn`: equals a chromium sub key or sub name, case-folded.
   - `Ctry`: an ISO alpha-2 code with a chromium record.
   A validator that cannot run (no zip, no sub list, no dataset confirmation) is "not applicable". Any finding whose target is the field makes it disagree. A deterministic (non-LLM) field agrees when no applicable validator fails. An LLM-origin field agrees only when at least one applicable validator passes and none fails.
4. **State.**
   - `already_valid` when `evidence.source` holds at least one structured (non-`AdrLine`) element and the source address passes the pack with no change: mandatory elements present and non-blank, every value within `ELEMENT_MAX_LENGTH`, `Ctry` a known ISO code, form fits (structured target: no `AdrLine`; hybrid target: at most 2 `AdrLine` and no `AdrLine` containing the `TwnNm` or `PstCd` value), and no reject finding.
   - Else `auto_approvable` when: C1 (no field of kind `dataset`, `inferred` or `external`; `human` fields are also never auto), C2 (no reject finding), C3 (every LLM field's validators agree), no blocking finding (`strip`, or `warn` outside the closed informational list `dataset.no_match`, `dataset.ambiguous`, `dataset.partial_coverage`), no rejected candidate, no source finding, every mandatory element present, and confidence >= threshold.
   - Otherwise `needs_review`.
5. **Reason codes** (i18n keys, closed list, sorted, deduplicated): `classify.reason.reject_finding`, `classify.reason.review_finding`, `classify.reason.source_finding`, `classify.reason.rejected_candidate`, `classify.reason.provenance_not_auto`, `classify.reason.llm_unverified`, `classify.reason.mandatory_missing`, `classify.reason.below_threshold`. The list is empty for `auto_approvable` and `already_valid`.
6. **Risk.** An integer, higher means review first (queue `ORDER BY risk DESC`): `tier * 1001 + (1000 - round(confidence * 1000))`. Tier 2 = any reject finding, tier 1 = an empty mandatory element, tier 0 = otherwise.
7. **Threshold.** `workspaces.settings.autoApproveThreshold` (jsonb, optional number in [0,1], no migration). Default from the table file. The value used is stored in the classification.
8. **Migration** `drizzle/0010_proposal_classification.sql`: `proposals.risk integer` (nullable for rows written before), `proposals.classification jsonb` (nullable; `{state, reasons, threshold, tableVersion, knownTown}`), index `proposals_record_risk_idx (record_id, risk)`. The existing table grants to `fourx35_app` cover new columns, so no grant changes. Per-field confidence is written into the stored `fields[].confidence`.
9. **Job.** `structure.job.ts` calls `classify` for each record before inserting its Proposal. It persists confidence, risk and classification on the Proposal row and moves the Record `proposed` to its state in the chunk transaction (the `StructuringCompleted` step). This replaces today's rule that sends every finding, and every `origin: "llm"` field, to review.
10. **Properties and tests.** C1 to C5 as fast-check properties, at least 1,000 runs each, each with a planted-bug test. Tests: `packages/core/test/classify.test.ts` (table-driven), `packages/core/test/classify.property.test.ts`, `apps/server/test/integration/classify-job.test.ts`.

Note on the ticket: it says `workspaces.settings.autoApproveThreshold` has "default from the table file, documented in the spec". The default is 0.8 (decision 2), documented under Data Models.

## Architecture

```mermaid
flowchart LR
  Pipe[runPipeline in core] -->|Proposal, validators.knownTown| Job[Structuring_Job]
  Job -->|source elements, reader findings| Ev[evidence]
  Job -->|proposal, pack, form, threshold, evidence| Cls[classify pure, core]
  Tbl[(confidence-table v1)] --> Cls
  Chr[chromium countryFormat] --> Cls
  Cls -->|state, confidence, risk, reasons| Job
  Job -->|one transaction| DB[(proposals row, record status)]
```

Order inside `classify`:

1. Resolve each field's validators (decision 3) and agreement.
2. Look up each field's row in the table: `fieldConfidence[]`.
3. Confidence = minimum over the pack's mandatory elements for the form; 0 for a missing one.
4. Decide the state (decision 4) and collect reason codes (decision 5).
5. Compute risk (decision 6).

The job runs `classify` after `runPipeline` for the whole chunk and before the Proposal insert, using the evidence from the same pipeline run. The state change and the `StructuringCompleted` event stay in one transaction (outbox rule).

## Components and Interfaces

### Core (`packages/core`)

- `src/structuring/confidence-table.ts`: `CONFIDENCE_TABLE_VERSION = "1"`, `CONFIDENCE_TABLE` (24 rows, frozen), `DEFAULT_AUTO_APPROVE_THRESHOLD = 0.8`, `lookupConfidence(kind, origin, agree)`.
- `src/structuring/classify.ts`:
  ```ts
  interface ClassifyPack { id: string; version: string; mandatory(form: TargetForm): readonly Element[] }
  interface ClassifyEvidence {
    knownTown?: readonly ElementRef[];
    source?: readonly { element: Element; value: string }[] | null;
    sourceFindings?: readonly string[];
  }
  type ReasonCode = typeof REASON_CODES[number];
  interface Classification {
    state: "auto_approvable" | "needs_review" | "already_valid";
    confidence: number; risk: number;
    reasons: readonly ReasonCode[];
    fieldConfidence: readonly { element: Element; index: number; confidence: number }[];
  }
  function classify(proposal: Proposal, pack: ClassifyPack, form: TargetForm,
    threshold: number, evidence?: ClassifyEvidence): Classification;
  ```
  `REASON_CODES` and `INFORMATIONAL_RULE_IDS` are exported closed lists. `classify` throws `TypeError` for a threshold outside [0,1]. It reads chromium data through `countryFormat`. It imports no I/O, framework, SDK or DB module.
- `src/rules/core-minimal.ts`: export `CORE_MINIMAL_CLASSIFY_PACK` with mandatory `Ctry`, `TwnNm` for both forms. No other change.

### Server and DB

- `apps/server/src/modules/structuring/structure.job.ts`: build evidence (`PipelineResult.validators.knownTown`, XML `lineElements` source elements, reader findings from `location.findings`), read the threshold from workspace settings (default from the table file), call `classify`, then insert the Proposal with `confidence`, `risk` and `classification`, then `setStatus` to the returned state. `hasReaderFindings` stays as the source of `sourceFindings`.
- `packages/db/src/schema/proposals.ts`: columns `risk`, `classification`; `proposalToRow` and `storedProposal` carry them. This is a hot file; one ticket at a time.

## Data Models

Stored classification (jsonb): `{ state, reasons, threshold, tableVersion, knownTown }`. `knownTown` is stored so that re-classifying from storage is identical (C5). The stored `fields[].confidence` carries `fieldConfidence`.

Default threshold: `DEFAULT_AUTO_APPROVE_THRESHOLD = 0.8`. The confidence values in the table are ordinal scores. They rank evidence strength and are not measured accuracy.

## Correctness Properties

Each property maps to exactly one fast-check test in `packages/core/test/classify.property.test.ts`, named with the property ID, `numRuns: 1000`.

Arbitraries are domain arbitraries, never bare `fc.string()`: Proposals built through `buildProposal` from address lines with whitespace runs (3 or more), tabs and non-breaking spaces; Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, in NFC and NFD; value lengths around each field limit (15, 16, 17; 34, 35, 36; 69, 70, 71); all six provenance kinds; `origin` llm or none; findings of all three severities; the core-minimal pack and a pack with other mandatory elements; thresholds in [0,1] including 0, 0.8 and 1.

### Property 1: P1 never auto-approves non-span provenance (C1)

FOR ALL Proposals with at least one field of kind `dataset`, `inferred` or `external`, any form, evidence and threshold in [0,1], THE Classifier SHALL satisfy `state !== "auto_approvable"`. (`already_valid` is allowed: it describes unchanged input, not a proposal.)

Test: `P1 C1 dataset/inferred/external never auto_approvable`.

**Validates: Requirements 4.1**

### Property 2: P2 reject finding blocks auto-approval (C2)

FOR ALL Proposals with at least one finding of severity `reject`, THE Classifier SHALL satisfy `state !== "auto_approvable"`.

Test: `P2 C2 reject finding never auto_approvable`.

**Validates: Requirements 5.1**

### Property 3: P3 unverified LLM field blocks auto-approval (C3)

FOR ALL Proposals with an `origin: "llm"` field whose validators do not all agree (a failing validator, a finding on the field, or no applicable validator), THE Classifier SHALL satisfy `state !== "auto_approvable"`.

Test: `P3 C3 LLM field without agreeing validators never auto_approvable`.

**Validates: Requirements 6.1**

### Property 4: P4 monotonicity (C4)

FOR ALL Proposals and every Proposal derived from it by adding a finding or removing a field, THE Classifier SHALL satisfy `confidence(derived) <= confidence(original)`.

Test: `P4 C4 adding a finding or removing a field never raises confidence`.

**Validates: Requirements 7.1, 7.2**

### Property 5: P5 purity (C5)

FOR ALL (Proposal, evidence, pack id@version, form, threshold), THE Classifier SHALL satisfy `classify(x) deep-equals classify(x')`, where x' has fields and findings in another order, a different object for the same pack id@version, and a deep copy of the evidence. The input is not mutated (it is frozen).

Test: `P5 C5 classification is a pure function of its inputs`.

**Validates: Requirements 8.1**

### Planted bugs

Each property task records one deliberately wrong implementation, its counterexample and seed, before the real code is restored. Planned bugs, recorded in `tasks.md` once run:

- P1: `autoApprovable` true for `dataset` rows.
- P2: reject check looks at `warn` only.
- P3: LLM field treated as agreeing when no validator applies.
- P4: confidence ignores findings on optional fields while a removed field raises the minimum (for example the minimum over present fields only).
- P5: a module-level cache keyed by pack id only, or sorting the input in place.

## Error Handling

- A threshold that is not a number in [0,1]: `classify` throws `TypeError`. The job treats a bad stored `autoApproveThreshold` as unset and uses the default (the settings route validates the range; this guards old rows).
- A country without a chromium record or zip pattern: the validator is "not applicable", never "fail".
- A missing mandatory element: confidence 0, tier 1 risk, reason `classify.reason.mandatory_missing`.
- Over-length values stay findings (`length.exceeded`, reject). The classifier never shortens a value.

## Testing Strategy

- `packages/core/test/classify.test.ts`: table-driven. One case per Confidence_Table row (24) and one per Reason_Code (8), the `already_valid` rules, the risk formula tiers, and the threshold boundary (confidence equal to the threshold is auto-approvable).
- `packages/core/test/classify.property.test.ts`: P1 to P5 above.
- `apps/server/test/integration/classify-job.test.ts`: 20 synthetic records (8 rows of `data/demo/contractors.csv` and the 12 parties of `fixtures/ingest/pain001/pain.001.001.09-default-lf-spaces.xml`). Each record is in exactly one of the three states, with confidence, risk and threshold persisted. A second run of the job writes nothing and leaves states and confidences identical.
- Synthetic data only. Tests replay recorded LLM responses where an LLM field is needed; no test calls a provider.
- The import-boundary check runs on `packages/core`.


## As-built notes (Claude Code, M2-15)

Where the code differs from the text above, and why:

1. **Ninth reason code `classify.reason.validators_disagree`.** Architecture §2 says a `span` or `transform` field is auto-approvable only "if validators agree". That covers deterministic fields too, not only LLM ones: a deterministic PstCd that its country's zip rejects, or a Ctry that is not an ISO code with a chromium record. Such a field is not auto-approvable, and this reason names it. `llm_unverified` stays for LLM-origin fields.
2. **Informational findings and agreement.** A finding aimed at a field is a failing validator (`finding.target`). For a deterministic field, the informational `dataset.*` findings do not count, so they never block it (BL-01 7308783295). For an LLM field every aimed finding counts.
3. **Ctry is always mandatory.** `mandatoryElements(pack, form)` adds Ctry to the pack's list, because the PstCd and CtrySubDvsn validators read the country from it. This also keeps C4 true for any pack: removing Ctry drops the confidence to 0 and can never raise it through a validator that stops applying.
4. **Result field names.** The result is `{state, confidence, risk, reasons, fields, threshold, tableVersion, pack}`. `fields[]` (one per Proposal field, in the Proposal's order) is `{element, index, confidence, validatorsAgree, validators[]}`, which is richer than the planned `fieldConfidence[]`. The table lookup is `confidenceRow(kind, origin, agree)`. `classify` accepts any `ClassifiableProposal` (fields, findings, rejected), so a stored Proposal can be re-classified.
5. **Threshold.** `classify` throws `TypeError` outside [0, 1], as designed. The job reads `workspaces.settings.autoApproveThreshold` through `resolveThreshold`, which falls back to `DEFAULT_AUTO_APPROVE_THRESHOLD` (0.8) for a missing or invalid value.
6. **Schema file.** The `proposals` table lives in `packages/db/src/schema/review.ts`; there is no `proposals.ts`. The stored `classification` is `{state, reasons, threshold, tableVersion, pack, knownTown}`.
7. **`already_valid` source checks.** An element name outside PostalAddress24 (for example `Dept`), a blank value or a second occurrence of a single-occurrence element means the source is not already valid. That is the conservative reading: the record is reviewed and nothing is lost.
8. **Planted bugs (seeds 1501–1505), each caught at 1,000 runs:** P1 dataset scored as a span; P2 reject findings dropped; P3 LLM origin dropped, so "no validator" counts as agreement; P4 minimum over the mandatory fields that are present only; P5 the first mandatory field's confidence (depends on field order). Inputs mix noisy records (Latin with diacritics and whitespace runs, CJK, Cyrillic, Devanagari, Arabic, towns of 34–36 characters, valid and invalid postcodes, all six kinds, LLM origin, every severity) with clean German records one change away from `auto_approvable`, so every property also reaches the auto-approvable boundary.


## Table v2 (owner decisions 2026-12-02, #37 c7335242107 and c7336163356, #47 c7336162880)

Written by Claude Code after the change; a Kiro spec turn could not run in this session (the CLI call
was refused by the session's permission check), so this section is not Kiro output.

The scores are unchanged; `CONFIDENCE_TABLE_VERSION` is `"2"` because the same Proposal can now get
a different state, and a stored classification names the rules that gave it.

- **C6, an incomplete record is never auto-approvable.** `classify` takes `evidence.input`
  (`ClassifyInput`: `originalLines`, `mtOptionF`, `partyName`). `unconsumedInput(proposal, input)`
  returns the ranges of the NFC record input holding a letter or digit that no field's cited span
  (`span`, `source` of transform/dataset, `from.span` of inferred) covers. Not address text: spaces,
  punctuation, symbols, and the ranges `llmInput` masks (a line repeating the party name, MT101
  option F name lines and codes). A PstBx or PstCd label word directly before its value (`Postfach`,
  `BP`, `Apartado`, `Casella Postale`, `CEP`, ...) counts as consumed; floor and room words
  (`2F`, `Room`, `sala`, `andar`) do not. Any range left, or no `input` at all (fail closed), adds
  the tenth reason `classify.reason.unconsumed_input`. Both forms. An empty mandatory element with a
  candidate in the input is already `mandatory_missing`, and its text is unconsumed too.
- **C7, structured split signals (structured form only; the hybrid form never runs them).**
  Failing validators on the field, so the reason is `validators_disagree` and the field scores as a
  disagreeing row: `street.type_once` (StrtNm holds two words of the parsers' `STREET_SUFFIX`),
  `street.number_glued` (StrtNm holds a standalone number and the record has no BldgNb),
  `split.one_token` (two digit-bearing fields cut from one token with no space between, e.g.
  `#15-169`). `splitValidators(field, {fields, text})` is exported.
- **Callers.** `structure.job.ts` passes `classifyInput(record)`; re-classifying a stored row (M2-19)
  passes the same. The MCP `structure_address` tool passes its lines.
- **Properties.** P6 (C6) and P7 (C7, structured auto-approvable exactly when no signal shows; hybrid
  never reads them), 1,000 runs each. Planted bugs: P6 line-granular coverage and a missing input
  taken as complete (seed 1506); P7 the signals read for the other form (seed 1507). The P1 planted
  bug now keeps the dataset source span as the span, so C6 does not mask it. `classify-support` lays a
  record out for its plan only, so a planned Proposal consumes its whole input.
- **Measured** (deterministic, hand-labelled v1, n = 211; rules derived from inspecting this set's
  failures, so these are in-sample): structured auto-approvable 69 -> 36, precision 52.2% -> 100.0%;
  hybrid 69 -> 40, precision 94.2% -> 100.0%. The hybrid drop is C6 alone.
