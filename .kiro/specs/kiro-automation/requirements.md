# Requirements Document

## Introduction

Ticket M3-05 adds Kiro automation to the 4x35 repository: three hooks in `.kiro/hooks/`, a custom agent `rulepack-author`, and the scripts in `scripts/kiro/` that the hooks call. Each script also runs from a shell with arguments, so the same action runs from a shell and from Kiro. The hooks run pack checks and pack tests when a pack is saved, property tests when a core file is saved, and append a log row to `docs/kiro-usage.md` when a spec task completes. The agent drafts a rule pack from a public bank guide in its own words, and a copied-text check enforces the invariant P-AUTH-1 (ADR 0009, ADR 0019).

Hook facts verified on Kiro CLI 3.7.1: hooks are v1 JSON files. The `{{filePath}}` placeholder is not substituted, so every hook command reads the event JSON from stdin. `PostFileSave` fires only for the agent's own file-write tool.

Out of scope (ticket): new bank packs for production (packs are M2-07 to M2-09; the agent's draft is evidence, not a pack) and steering files (M0-10).

## Glossary

- **Kiro_Automation**: The set of hooks, scripts and the custom agent delivered by M3-05.
- **Hook_File**: A JSON file in `.kiro/hooks/` in v1 format: `{"version":"v1","hooks":[{"name","trigger","matcher","action":{"type":"command","command"},"timeout","enabled"}]}`.
- **Rulepack_Saved_Hook**: The hook in `.kiro/hooks/rulepack-saved.json`.
- **Core_Saved_Hook**: The hook in `.kiro/hooks/core-saved.json`.
- **Spec_Task_Done_Hook**: The hook in `.kiro/hooks/spec-task-done.json`, triggered by `PostTaskExec`.
- **Hook_Event**: The JSON that Kiro writes to a hook command's stdin. `PostFileSave` carries `session_id`, `hook_event_name`, `cwd`, `file_path`. `PostTaskExec` carries `session_id`, `hook_event_name`, `cwd`, `spec_name` (the absolute path of the spec's `tasks.md`), `task_name` (`"1. <title>"`) and `task_success` (boolean).
- **Pack_File**: A file matching `packages/rulepacks/packs/<id>/<version>.json`.
- **Core_Source_File**: A file matching `packages/core/src/**/*.ts`.
- **Hook_Scripts**: The plain Node 24 ESM scripts in `scripts/kiro/`, with no new npm dependencies.
- **Hook_Validator**: `scripts/kiro/validate-hooks.mjs`, which checks Hook_Files against the hook format recorded in the M0-02 recon.
- **Usage_Logger**: `scripts/kiro/log-usage.mjs`.
- **Usage_Log**: `docs/kiro-usage.md`.
- **Spec_Task_Log**: The section of the Usage_Log named "Spec task log", a table that holds one row per (spec, task) pair.
- **Copied_Text_Checker**: `scripts/kiro/check-copied-text.mjs`, which implements P-AUTH-1 over a pack file and an evidence capture.
- **Word_Run**: A sequence of consecutive words, where words are NFKC-lowercased runs of letters and digits, as in `packages/rulepacks/test/no-copied-text.test.ts`.
- **Evidence_Capture**: The guide text captured in `docs/evidence/` (M0-04). These `.txt` files are third-party text and gitignored.
- **Synthetic_Capture**: An Evidence_Capture-shaped text file written by this project for test fixtures.
- **Rulepack_Author_Agent**: The custom agent defined in `.kiro/agents/rulepack-author.md`.
- **Draft_Pack**: The pack JSON and pack test file that the Rulepack_Author_Agent outputs. It is evidence, not a production pack.
- **Hook_Evidence**: The screenshot or Kiro log excerpt per hook in `docs/evidence/kiro-hooks/`.
- **Agent_Evidence**: The agent transcript and the draft-versus-committed comparison in `docs/evidence/kiro-agent/`.

## Requirements

### Requirement 1: Hook files

**User Story:** As a maintainer, I want the three hooks defined in the recorded Kiro format, so that Kiro runs them on the right events.

#### Acceptance Criteria

1. THE Kiro_Automation SHALL provide the Hook_Files `.kiro/hooks/rulepack-saved.json`, `.kiro/hooks/core-saved.json` and `.kiro/hooks/spec-task-done.json`.
2. THE Hook_Validator SHALL accept each Hook_File when it conforms to the hook format recorded in the M0-02 recon.
3. IF a Hook_File does not conform to the recorded hook format, THEN THE Hook_Validator SHALL report the file and exit non-zero.
4. WHEN `node scripts/kiro/validate-hooks.mjs .kiro/hooks` runs on the committed tree, THE Hook_Validator SHALL exit 0.
5. THE Kiro_Automation SHALL make each hook command call a script in `scripts/kiro/`.
6. THE Kiro_Automation SHALL make each hook command read its Hook_Event from stdin.

### Requirement 2: Pack saved hook

**User Story:** As a rule pack author, I want a saved pack checked and tested automatically, so that I see schema and test failures immediately.

#### Acceptance Criteria

1. WHEN a Hook_Event reports a save of a Pack_File, THE Rulepack_Saved_Hook SHALL run `npm run packs:check -w packages/rulepacks` and the tests of that pack.
2. WHEN a Hook_Event reports a save of a Pack_File, THE Rulepack_Saved_Hook SHALL run the Copied_Text_Checker on that Pack_File.
3. WHEN the Rulepack_Saved_Hook script runs on the committed tree, THE Hook_Scripts SHALL exit 0.
4. IF the pack check, the pack tests or the Copied_Text_Checker fail for the saved Pack_File, THEN THE Rulepack_Saved_Hook script SHALL exit non-zero.
5. IF a pack check fails on an invalid pack in a temporary copy of the tree, THEN THE Rulepack_Saved_Hook script SHALL exit non-zero.
6. WHEN the Rulepack_Saved_Hook script is run from a shell with a Pack_File path as an argument, THE Hook_Scripts SHALL perform the same checks as when run from a Hook_Event.

### Requirement 3: Core saved hook

**User Story:** As a core developer, I want property tests to run when I save a core file, so that I catch broken invariants at once.

#### Acceptance Criteria

1. WHEN a Hook_Event reports a save of a Core_Source_File, THE Core_Saved_Hook SHALL run `npm run test:property -w packages/core`.
2. WHEN the Core_Saved_Hook script runs on the committed tree, THE Hook_Scripts SHALL exit 0.
3. IF a property test fails in a temporary copy of a core test, THEN THE Core_Saved_Hook script SHALL exit non-zero.
4. WHEN the Core_Saved_Hook script is run from a shell, THE Hook_Scripts SHALL perform the same action as when run from a Hook_Event.

### Requirement 4: Spec task usage log

**User Story:** As a maintainer, I want completed spec tasks logged automatically, so that the Kiro usage record stays current.

#### Acceptance Criteria

1. WHEN a Hook_Event of type `PostTaskExec` reports `task_success` as true, THE Spec_Task_Done_Hook SHALL call the Usage_Logger with the spec, the task and the outcome.
2. IF a Hook_Event of type `PostTaskExec` reports `task_success` as false, THEN THE Spec_Task_Done_Hook SHALL leave the Usage_Log unchanged.
3. THE Usage_Logger SHALL derive the spec name from the `spec_name` path of the Hook_Event and the task from `task_name`.
4. WHEN the Usage_Logger is called, THE Usage_Logger SHALL insert exactly one well-formed table row, with the date, spec, task and outcome, into the Spec_Task_Log of the Usage_Log.
5. WHEN the Usage_Logger is called for a (spec, task) pair already present in the Spec_Task_Log, THE Usage_Logger SHALL leave the Usage_Log unchanged.
6. WHEN the Usage_Logger is run from a shell with `--file`, `--spec`, `--task` and `--outcome` arguments, THE Usage_Logger SHALL write to the file named by `--file`.
7. FOR ALL (spec, task) pairs, calling the Usage_Logger twice SHALL produce the same Usage_Log as calling it once (idempotence).

### Requirement 5: Copied-text check (P-AUTH-1)

**User Story:** As a reviewer, I want proof that a drafted pack copies no guide text, so that bank guide content is never reproduced (ADR 0009).

#### Acceptance Criteria

1. THE Copied_Text_Checker SHALL accept a pack file and an Evidence_Capture as inputs.
2. THE Copied_Text_Checker SHALL split both inputs into words by NFKC-lowercasing and taking runs of letters and digits.
3. WHEN a pack file shares no Word_Run of 12 or more consecutive words with the Evidence_Capture, THE Copied_Text_Checker SHALL exit 0.
4. IF a pack file shares a Word_Run of 12 or more consecutive words with the Evidence_Capture, THEN THE Copied_Text_Checker SHALL report the shared run and exit non-zero.
5. WHEN `check-copied-text.mjs` runs on every committed pack against its Evidence_Capture, THE Copied_Text_Checker SHALL exit 0 for each pack.
6. WHEN `check-copied-text.mjs` runs on `scripts/kiro/test/fixtures/copied-pack.json`, THE Copied_Text_Checker SHALL exit non-zero.
7. THE Kiro_Automation SHALL write the fixture `copied-pack.json` so that it contains a copied 12-word run from a Synthetic_Capture, because the real Evidence_Capture `.txt` files are third-party text and gitignored.
8. FOR ALL pack files and Evidence_Captures, a pack drafted by the Rulepack_Author_Agent SHALL share no Word_Run of 12 or more consecutive words with the Evidence_Capture (P-AUTH-1).

### Requirement 6: Rulepack-author agent

**User Story:** As a rule pack author, I want an agent that drafts a pack from a public bank guide in its own words, so that I start from a draft without copying guide text.

#### Acceptance Criteria

1. THE Kiro_Automation SHALL provide the Rulepack_Author_Agent in `.kiro/agents/rulepack-author.md`.
2. THE Rulepack_Author_Agent SHALL take as inputs a bank guide URL and the retrieved capture in `docs/evidence/`.
3. THE Rulepack_Author_Agent SHALL output a Draft_Pack JSON in its own words, with rule references to the fixed rule vocabulary, an `effective_from` value (a date or `not_set`), the source URL and the retrieved date.
4. THE Rulepack_Author_Agent SHALL output a pack test file with the Draft_Pack.
5. THE Rulepack_Author_Agent SHALL carry instructions that forbid copying sentences, logos or tables from the guide.

### Requirement 7: Agent exercise and evidence

**User Story:** As a reviewer, I want proof that the agent and hooks ran in real Kiro, so that the usage write-up rests on evidence.

#### Acceptance Criteria

1. WHEN the Rulepack_Author_Agent has been run once in Kiro on the source of one launch pack, THE Kiro_Automation SHALL store the transcript and the draft-versus-committed comparison in `docs/evidence/kiro-agent/`.
2. WHEN the Copied_Text_Checker runs on the Draft_Pack, THE Copied_Text_Checker SHALL exit 0.
3. WHEN the draft-versus-committed comparison shows a real gap, THE Kiro_Automation SHALL record the gap in `BL-01`.
4. THE Kiro_Automation SHALL store a screenshot or Kiro log excerpt for each hook in `docs/evidence/kiro-hooks/`.
5. WHEN the Spec_Task_Done_Hook has fired in real Kiro, THE Usage_Log SHALL contain the row it appended.

### Requirement 8: Spec and usage record

**User Story:** As a maintainer, I want the spec and its Kiro session recorded, so that the work follows the specs steering.

#### Acceptance Criteria

1. THE Kiro_Automation SHALL keep the spec at `.kiro/specs/kiro-automation/` with `requirements.md`, `design.md` and `tasks.md`.
2. WHEN a Kiro session creates or refines the `kiro-automation` spec, THE Kiro_Automation SHALL log that session in the Usage_Log.

### Requirement 9: Script tests

**User Story:** As a maintainer, I want the scripts tested without new dependencies, so that the hooks stay reliable.

#### Acceptance Criteria

1. THE Kiro_Automation SHALL provide tests for the Hook_Scripts in `scripts/kiro/test/*.test.mjs`, written with `node:test`.
2. WHEN `node --test scripts/kiro/test/` runs, THE Hook_Scripts tests SHALL pass.
3. THE Hook_Scripts SHALL use only Node 24 built-in modules.
