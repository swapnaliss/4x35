# Requirements Document

## Introduction

Ticket M2-15 turns a finished Proposal into a confidence, a risk rank and a Record state: `auto_approvable`, `needs_review` or `already_valid`. The review queue's value is that a person approves high-confidence proposals in bulk and spends time only on the rest (PROJECT.md journey step 5). Architecture §2 fixes which provenance kinds can ever be auto-approved: `dataset`, `inferred` and `external` never; LLM-labelled fields only when the deterministic validators agree (ADR 0008, ADR 0014).

Out of scope (ticket): changing parser or dataset outputs (M2-10 to M2-13); measuring the auto-approvable share on real data (M2-25 on the synthetic set, M3-07 on the hand-labelled set); any UI (M2-16, M2-18).

Properties C1 to C5 are named by the ticket and kept verbatim in `design.md` next to P1 to P5.

## Glossary

- **Spec_Author**: the person or Kiro session that writes the spec files for this ticket.
- **Classifier**: the pure function `classify` in `packages/core/src/structuring/classify.ts`.
- **Confidence_Table**: the closed, versioned table in `packages/core/src/structuring/confidence-table.ts` (`version: "1"`) that gives a field confidence per (provenance kind, LLM origin, validators agree yes/no).
- **Proposal**: the value built by `buildProposal` (ADR 0008): fields with provenance, findings and rejected candidates.
- **Field_Confidence**: the Confidence_Table value for one field of a Proposal.
- **Proposal_Confidence**: the minimum Field_Confidence over the mandatory fields for the target form.
- **Pack**: the rule pack the Proposal is checked against, identified by id and version.
- **Form**: the target address form, structured or hybrid.
- **Threshold**: the confidence a Proposal needs to be `auto_approvable`. The workspace setting is `workspaces.settings.autoApproveThreshold`.
- **Validators**: the deterministic checks that agree or disagree with a field's value.
- **Reason_Code**: an i18n key that explains why a record is `needs_review`.
- **Risk**: the number that orders the review queue.
- **Structuring_Job**: the job in `apps/server/src/modules/structuring/structure.job.ts` that runs the structuring pipeline per chunk.
- **Record**: a stored source record; its states are in `docs/architecture.md` §2.
- **Proposals_Table**: the `proposals` table in `packages/db`.
- **Core_Package**: `packages/core`, which has no I/O.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a maintainer, I want the capability specified in Kiro and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Spec_Author SHALL write `.kiro/specs/confidence/{requirements.md (EARS), design.md, tasks.md}`.
2. THE Spec_Author SHALL log the Kiro session in `docs/kiro-usage.md`.
3. THE design.md SHALL name each of the properties C1 to C5 as a fast-check test.

### Requirement 2: Confidence_Table

**User Story:** As a reviewer, I want a fixed table of field confidences, so that confidence is explainable and versioned.

#### Acceptance Criteria

1. THE Confidence_Table SHALL be a closed table with `version: "1"` that gives a Field_Confidence per (provenance kind, LLM origin, validators agree yes/no).
2. THE Classifier SHALL compute Proposal_Confidence as the minimum Field_Confidence over the mandatory fields for the Form.

### Requirement 3: Classification

**User Story:** As an AP clerk, I want each Proposal classified, so that I can bulk-approve the safe ones and review the rest.

#### Acceptance Criteria

1. THE Classifier SHALL expose `classify(proposal, pack, form, threshold)` that returns `{ state, confidence, risk, reasons[] }`.
2. WHEN the original input is already a structured or hybrid address that passes the Pack with no change, THE Classifier SHALL return the state `already_valid`.
3. WHEN requirements C1 to C3 hold, every mandatory element for the Form is present, and Proposal_Confidence is at least the Threshold, THE Classifier SHALL return the state `auto_approvable`.
4. IF the state is neither `already_valid` nor `auto_approvable`, THEN THE Classifier SHALL return the state `needs_review` with Reason_Codes that explain why.
5. THE Classifier SHALL give Risk so that the review queue orders reject findings first, then empty mandatory elements, then ascending confidence.

### Requirement 4: C1 provenance kinds never auto-approvable

**User Story:** As a compliance reviewer, I want fields that are not read from the input to need a person, so that nothing is invented silently.

#### Acceptance Criteria

1. IF a Proposal has any field of kind `dataset`, `inferred` or `external`, THEN THE Classifier SHALL NOT return the state `auto_approvable`.

### Requirement 5: C2 reject findings

**User Story:** As a reviewer, I want a Proposal with a reject finding to be reviewed, so that known violations are not approved in bulk.

#### Acceptance Criteria

1. IF a Proposal has any finding of severity `reject`, THEN THE Classifier SHALL NOT return the state `auto_approvable`.

### Requirement 6: C3 LLM-origin fields

**User Story:** As a compliance reviewer, I want LLM-labelled fields auto-approved only when deterministic checks agree (ADR 0014), so that the optional LLM step cannot approve itself.

#### Acceptance Criteria

1. IF an LLM-origin field has Validators that do not all agree, THEN THE Classifier SHALL NOT return the state `auto_approvable`.

### Requirement 7: C4 monotonicity

**User Story:** As a maintainer, I want confidence to fall when evidence worsens, so that the ranking is trustworthy.

#### Acceptance Criteria

1. WHEN a finding is added to a Proposal, THE Classifier SHALL return a confidence no higher than before.
2. WHEN a field is removed from a Proposal, THE Classifier SHALL return a confidence no higher than before.

### Requirement 8: C5 purity

**User Story:** As a maintainer, I want classification to be a pure function, so that a re-run gives the same result.

#### Acceptance Criteria

1. THE Classifier SHALL compute the classification as a pure function of the Proposal, the Pack version, the Confidence_Table version and the Threshold.

### Requirement 9: Threshold

**User Story:** As a workspace owner, I want to set the auto-approve threshold, so that I control how much is bulk-approvable.

#### Acceptance Criteria

1. THE Classifier SHALL read the Threshold from `workspaces.settings.autoApproveThreshold` (jsonb, no migration).
2. WHERE the workspace sets no `autoApproveThreshold`, THE Classifier SHALL use the default from the Confidence_Table file.
3. THE spec SHALL document the default Threshold.
4. THE Structuring_Job SHALL store the Threshold used on the Proposal.

### Requirement 10: Migration

**User Story:** As a maintainer, I want the classification stored, so that the review queue can sort and filter by it.

#### Acceptance Criteria

1. THE migration `drizzle/<next>_proposal_classification.sql` SHALL add `proposals.risk` (integer, indexed with `records.batch_id` access in mind).
2. THE migration `drizzle/<next>_proposal_classification.sql` SHALL add `proposals.classification` (jsonb: state, reasons, threshold, table version).

### Requirement 11: Structuring_Job

**User Story:** As a maintainer, I want classification to be the last structuring step, so that state and event stay consistent.

#### Acceptance Criteria

1. WHEN the final structuring step runs for a Record, THE Structuring_Job SHALL call `classify`.
2. WHEN `classify` returns, THE Structuring_Job SHALL persist confidence and Risk on the Proposal.
3. WHEN `classify` returns, THE Structuring_Job SHALL move the Record from `proposed` to its state in the same transaction as the `StructuringCompleted` event.

### Requirement 12: Acceptance criterion 1, property runs

**User Story:** As a maintainer, I want every property run at volume, so that the invariants are exercised.

#### Acceptance Criteria

1. THE properties C1 to C5 SHALL pass with fast-check at 1,000 runs or more each.

### Requirement 13: Acceptance criterion 2, table-driven unit test

**User Story:** As a maintainer, I want every table row and reason code tested, so that none is dead.

#### Acceptance Criteria

1. THE table-driven unit test SHALL cover every row of the Confidence_Table.
2. THE table-driven unit test SHALL cover every Reason_Code.

### Requirement 14: Acceptance criterion 3, integration test

**User Story:** As a maintainer, I want an end-to-end check on synthetic records, so that the job and storage agree with the Classifier.

#### Acceptance Criteria

1. WHEN an integration test structures 20 records from the synthetic fixtures, THE Structuring_Job SHALL place each record in exactly one of `auto_approvable`, `needs_review` or `already_valid`.
2. WHEN an integration test structures 20 records from the synthetic fixtures, THE Structuring_Job SHALL persist confidence, Risk and Threshold on each Proposal.

### Requirement 15: Acceptance criterion 4, idempotent re-run

**User Story:** As an operator, I want a re-run to change nothing, so that job retries are safe.

#### Acceptance Criteria

1. WHEN classification runs again on unchanged data, THE Structuring_Job SHALL produce identical states and confidences.
2. THE Structuring_Job SHALL stay idempotent, keyed by (batch, pack, step, chunk).

### Requirement 16: Acceptance criterion 5, core purity

**User Story:** As an architect, I want the core to stay pure, so that the import boundary holds.

#### Acceptance Criteria

1. THE Core_Package SHALL have no I/O import after this change, and the existing import-boundary check SHALL pass.


## Ticket Acceptance Criteria (verbatim, M2-15)

Added by Claude Code after the Kiro session: Kiro restated these in EARS (R12 to R16) and reported that it had not copied them word for word.

1. Properties C1–C5 pass with fast-check at ≥ 1,000 runs each.
2. A table-driven unit test covers every row of the confidence table and every reason code.
3. An integration test structures 20 records from the synthetic fixtures and finds each in exactly one of `auto_approvable | needs_review | already_valid`, with confidence, risk and threshold persisted on its Proposal.
4. Re-running classification on unchanged data produces identical states and confidences (idempotent job, keyed by (batch, pack, step, chunk)).
5. `packages/core` still has no I/O import (the existing import-boundary check passes).
