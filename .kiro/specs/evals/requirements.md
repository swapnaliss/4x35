# Requirements Document

## Introduction

Ticket M2-25 adds the agent eval suite to CI. A prompt, model or schema change merges only with the eval suite green (engineering standards, agent architecture §5). The suite runs the full structuring pipeline over the M2-24 synthetic set with the LLM step replaying the M2-14 recordings, with no network, and scores the result against the generator's gold. It enforces the success metric "invented values = 0" as a CI failure, and it produces the synthetic-set structuring report that M3-07 publishes.

Requirements come only from the ticket, the ADRs (0008, 0014, 0020) and the owner decisions recorded in `design.md`. R1 to R6 trace one-to-one to the ticket's Acceptance Criteria 1 to 6. R7 to R15 trace to Scope items and to those decisions.

### Source: ticket M2-25, Scope (verbatim)

1. In Kiro, write `.kiro/specs/evals/{requirements.md (EARS), design.md, tasks.md}` and log the session in `docs/kiro-usage.md`.
2. `evals/run.ts` (`npm run eval` at the root, the script `scripts/landing-checks.sh` already calls):
   runs the full structuring pipeline over `data/demo/` (M2-24) with the LLM step replaying
   `packages/llm/fixtures/v1/` (M2-14) and no network, then scores against `data/demo/gold.jsonl`.
   A harness-only `--inject-fault <name>` option wraps pipeline stages inside the eval process to
   prove the gates catch regressions.
3. Metrics, per country with n and overall, labelled `synthetic`:
   - invented values (any proposed value without valid provenance, or a `span` not reproducible from
     the input) — **must be 0**;
   - per-field exact match; all-mandatory-fields-correct rate; auto-approvable share at the default
     threshold; wrong-but-auto-approvable count (an auto-approvable record with any field ≠ gold);
   - LLM-specific: schema-valid rate, substring-unique rate, labels accepted vs rejected, and the
     fallback-to-review rate on the adversarial fixtures.
4. Adversarial cases in `evals/adversarial/`: prompt-injection lines, a response with a paraphrased
   value, a response with an extra field, an empty response, a timeout fixture. Each must end in
   `needs_review` with no invented value.
5. `evals/baseline.json` (committed): the metrics of the first green run. CI fails if invented > 0,
   wrong-but-auto-approvable > 0, any adversarial case passes through, or per-field exact match
   overall drops more than 2 percentage points below the baseline. Updating the baseline is a
   reviewed change in the same PR as the code that moves it.
6. Output `evals/out/report.json` and `evals/out/report.md` (gitignored; uploaded as a CI artefact).
7. `.github/workflows/ci.yml`: an `eval` job on every PR (fixtures only, no secrets), within the
   PR CI budget of ≤ 5 min (R10).

### Source: ticket M2-25, Acceptance Criteria (verbatim)

1. `npm run eval` exits 0 on main's code and writes `evals/out/report.json` with per-country rows
   (n, exact match, all-mandatory rate, auto-approvable share) for all 30 countries.
2. The report shows invented values = 0 and wrong-but-auto-approvable = 0.
3. `npm run eval -- --inject-fault non-unique-substring` (a harness-only option that wraps the
   locator inside the eval process; product code has no such flag) exits non-zero with the failing
   metric named.
4. Every adversarial case ends in `needs_review` with no invented value (listed in the report).
5. The eval runs with the network disabled (the test runner sets no API key and blocks outbound
   sockets) and takes ≤ 90 s locally (measured and printed).
6. The CI `eval` job runs on a PR and the whole PR workflow stays ≤ 5 min (run time from the
   Actions run recorded in the done note).

## Glossary

- **Eval_Harness**: the CLI `evals/run.ts`, started by `npm run eval` (`tsc -b packages/llm && tsx evals/run.ts`).
- **Eval_Scorer**: the pure module `evals/score.ts`: metrics, record status and gates. It performs no I/O.
- **Synthetic_Set**: the 500 records of `data/demo/gold.jsonl` (seed 4035, 30 countries), loaded with `loadSynthetic` from `evals/accuracy/score.ts` (M3-07).
- **Gold**: the generator's expected element values for a Synthetic_Set record, in the surface form of the input lines. It is not an independent label.
- **Deterministic_Run**: the pipeline run over the Synthetic_Set with the LLM off.
- **LLM_Assisted_Run**: the pipeline run over the Synthetic_Set with the real `createLlmStage` and `AnthropicLabeller` over the Replay_Client.
- **Replay_Client**: the `MessagesClient` that answers a request from a recording in the Fixture_Set.
- **Fixture_Set**: the 50 recordings in `packages/llm/fixtures/v1/` (M2-14).
- **Constructed_Fixture**: a hand-built case under `packages/llm/test/fixtures/constructed/`. It is never in the Synthetic_Set run.
- **Invented_Value**: a proposed field with no valid provenance, a `span` that does not reproduce the value from the NFC input, or an `origin` `llm` span that does not occur exactly once in the NFC input.
- **Auto_Approvable**: a record for which the function `recordStatus` returns auto-approvable (the product's rule, one function in `evals/score.ts`).
- **Wrong_But_Auto_Approvable**: an Auto_Approvable record with any proposed field whose value differs from Gold, an empty Gold element included.
- **Incomplete_But_Auto_Approvable**: an Auto_Approvable record that lacks a Gold element. It is reported and not gated.
- **Adversarial_Case**: a JSON file in `evals/adversarial/` with `case`, `description`, `input` and `llm` (`response`, `recorded` or `timeout`).
- **Pass_Through**: an Adversarial_Case that does not reach the LLM, or does not end in `needs_review`, or ends with an Invented_Value.
- **Gate**: one pass or fail condition of the Eval_Harness. Each Gate has a name.
- **Baseline**: the committed file `evals/baseline.json`, the metrics of the first green run.
- **Fault_Hook**: the Node module hook the Eval_Harness registers for `--inject-fault`.
- **Network_Guard**: the code that deletes `ANTHROPIC_API_KEY` and makes `net.Socket.prototype.connect` and `globalThis.fetch` throw and count.
- **Report_Json**: `evals/out/report.json`.
- **Report_Md**: `evals/out/report.md`.
- **Eval_Job**: the `eval` job in `.github/workflows/ci.yml`.
- **Structuring_Pipeline**: `runPipeline` in `packages/core/src/structuring/pipeline.ts`.
- **Locator**: `locateLabels` in `packages/core/src/structuring/locate.ts`.

## Requirements

### Requirement 1: Run, per-country report (AC 1)

**User Story:** As a developer, I want one command that scores the full pipeline per country, so that a change shows its effect before merge.

#### Acceptance Criteria

1. WHEN `npm run eval` runs on a tree whose Gates all pass, THE Eval_Harness SHALL exit 0.
2. WHEN the Eval_Harness finishes, THE Eval_Harness SHALL write Report_Json with one row per country for all 30 countries of the Synthetic_Set.
3. THE Report_Json country row SHALL hold n, field exact match, all-mandatory-correct rate and Auto_Approvable share.
4. THE Eval_Harness SHALL run the Structuring_Pipeline over all 500 records of the Synthetic_Set in the Deterministic_Run and in the LLM_Assisted_Run.
5. THE Report_Json SHALL label every metric `synthetic`.

### Requirement 2: Invented and wrong-but-auto-approvable are zero (AC 2)

**User Story:** As the product owner, I want the report to show that nothing was invented and nothing wrong was auto-approvable, so that the success metric is checked on every PR.

#### Acceptance Criteria

1. THE Report_Json SHALL report the count of Invented_Values for each run.
2. THE Report_Json SHALL report the count of Wrong_But_Auto_Approvable records for each run.
3. WHEN the Eval_Harness re-checks a proposed field, THE Eval_Scorer SHALL re-run core `proposeField` on the field against the record input.
4. WHEN a proposed field has `origin` `llm`, THE Eval_Scorer SHALL count it as an Invented_Value unless its value occurs exactly once in the NFC input.
5. THE Report_Json SHALL report the count of Incomplete_But_Auto_Approvable records for each run without gating on it.

### Requirement 3: Fault injection (AC 3)

**User Story:** As a developer, I want to inject a known regression, so that I can see the gates catch it.

#### Acceptance Criteria

1. WHEN the Eval_Harness runs with `--inject-fault non-unique-substring`, THE Eval_Harness SHALL register the Fault_Hook inside the eval process before it loads the Structuring_Pipeline.
2. WHILE the Fault_Hook is active, THE Locator seen by the Structuring_Pipeline SHALL accept the first occurrence of a substring that occurs more than once.
3. WHEN the Eval_Harness runs with `--inject-fault non-unique-substring`, THE Eval_Harness SHALL exit non-zero and name the failing metric on stderr and in `report.gates`.
4. IF the Eval_Harness receives an unknown fault name, THEN THE Eval_Harness SHALL exit non-zero with a message that lists the known fault names.
5. THE product code SHALL contain no fault-injection flag.

### Requirement 4: Adversarial cases (AC 4)

**User Story:** As a security reviewer, I want each adversarial case to end in review with no invented value, so that the LLM step cannot be steered.

#### Acceptance Criteria

1. THE Eval_Harness SHALL run every Adversarial_Case file in `evals/adversarial/`.
2. THE Adversarial_Case set SHALL cover prompt-injection lines, a paraphrased value, an extra field, an empty response, a timeout and the recorded `hw-repeated-token` fixture.
3. WHEN an Adversarial_Case runs, THE Eval_Harness SHALL send the case to the LLM step.
4. THE Eval_Harness SHALL require every Adversarial_Case to end in `needs_review` with no Invented_Value.
5. IF an Adversarial_Case is a Pass_Through, THEN THE Eval_Harness SHALL fail the adversarial Gate and name the case.
6. THE Report_Json and Report_Md SHALL list every Adversarial_Case with its outcome.
7. THE Report_Json SHALL report the fallback-to-review rate over the Adversarial_Cases.

### Requirement 5: Offline run and duration (AC 5)

**User Story:** As a developer, I want the eval to run without network access and finish fast, so that it fits the PR budget.

#### Acceptance Criteria

1. WHEN the Eval_Harness starts, THE Network_Guard SHALL delete `ANTHROPIC_API_KEY` and replace `net.Socket.prototype.connect` and `globalThis.fetch` with functions that throw, before the Structuring_Pipeline loads.
2. WHEN code in the eval process attempts an outbound connection, THE Network_Guard SHALL count the attempt.
3. IF the Network_Guard counted one or more attempts, THEN THE Eval_Harness SHALL fail the network Gate.
4. THE Eval_Harness SHALL measure its duration, print it and write it to Report_Json.
5. IF the measured duration exceeds 90 s, THEN THE Eval_Harness SHALL fail the duration Gate.

### Requirement 6: CI job (AC 6)

**User Story:** As a maintainer, I want the eval on every PR without secrets, so that no change merges unchecked.

#### Acceptance Criteria

1. WHEN a pull request opens or updates, THE Eval_Job SHALL run `npm run eval`.
2. THE Eval_Job SHALL run with no repository secret.
3. WHEN the Eval_Job finishes, THE Eval_Job SHALL upload `evals/out/` as a CI artefact, including after a failed run.
4. THE whole PR workflow SHALL finish within 5 minutes.

### Requirement 7: Two runs, never blended (Scope 2, decision 2, decision 11)

**User Story:** As a finance lead, I want the deterministic result as the headline and the LLM-assisted result apart, so that no figure mixes the two.

#### Acceptance Criteria

1. THE Report_Json SHALL hold the LLM_Assisted_Run in the top-level `overall` and `countries`.
2. THE Report_Json SHALL hold the Deterministic_Run in a sibling `deterministic` block with the same shape.
3. THE Report_Json SHALL contain no figure that blends the two runs.
4. THE Report_Md SHALL present the Deterministic_Run as the headline and the LLM_Assisted_Run as a separate block.
5. THE Report_Md SHALL state that the reference is the generator's gold and not an independent label.
6. THE Report_Md SHALL name the LLM_Assisted_Run result "agreement with a Claude-drafted reference" only where it refers to the hand-labelled set, and SHALL state that this eval uses the Synthetic_Set only.

### Requirement 8: Replay (Scope 2, decision 3)

**User Story:** As a developer, I want the LLM step replayed from recordings, so that CI never calls the provider.

#### Acceptance Criteria

1. THE Replay_Client SHALL look a request up by the user message of `buildRequest(labellerInput(fixture.input), model)` over the Fixture_Set.
2. IF a request has no recording, THEN THE Replay_Client SHALL throw.
3. WHEN the Replay_Client throws, THE Structuring_Pipeline SHALL add `llm.unavailable` and the record SHALL go to review.
4. THE Report_Json SHALL count the records with no recording as `llm.noRecording`.
5. THE Eval_Harness SHALL exclude every Constructed_Fixture from the Synthetic_Set run.

### Requirement 9: Metrics (Scope 3, decision 5)

**User Story:** As M3-07, I want defined metrics per country and overall, so that the published report has one source.

#### Acceptance Criteria

1. THE Eval_Scorer SHALL compute field exact match as the NFC, case-sensitive equality of the proposed value with the Gold surface form.
2. THE Eval_Scorer SHALL compute per-element exact match for each element.
3. THE Eval_Scorer SHALL compute the all-mandatory-correct rate as the share of records whose TwnNm and Ctry both equal Gold.
4. THE Eval_Scorer SHALL compute the Auto_Approvable share per country and overall.
5. THE Eval_Scorer SHALL compute Wrong_But_Auto_Approvable as the count of Auto_Approvable records with any proposed field whose value differs from Gold, an empty Gold element included.
6. THE Report_Json SHALL report the LLM block: records sent to the LLM, recordings replayed, `llm.noRecording`, schema-valid rate, substring-unique rate (located over labels returned), and labels accepted and rejected.
7. THE Report_Json SHALL give n with every rate.

### Requirement 10: Auto-approvable rule (decision 6)

**User Story:** As a developer, I want the eval to use the product's rule for auto-approval, so that the gate tests what ships.

#### Acceptance Criteria

1. THE Eval_Scorer SHALL hold the auto-approvable rule in one function, `recordStatus`.
2. THE `recordStatus` function SHALL return not auto-approvable WHEN the Proposal has a core-minimal finding, a proposal finding, a rejected value or a field with `origin` `llm`.
3. WHERE core `classify` with `DEFAULT_AUTO_APPROVE_THRESHOLD` exists on main, THE `recordStatus` function SHALL call it instead of the rule in criterion 2.

### Requirement 11: Gates (Scope 5, decision 8)

**User Story:** As a maintainer, I want named gates that fail the run, so that a regression cannot merge.

#### Acceptance Criteria

1. IF the Invented_Value count is above 0 in either run, THEN THE Eval_Harness SHALL fail the invented Gate.
2. IF the Wrong_But_Auto_Approvable count is above 0 in either run, THEN THE Eval_Harness SHALL fail the wrong-auto-approvable Gate.
3. IF an Adversarial_Case is a Pass_Through, THEN THE Eval_Harness SHALL fail the adversarial Gate.
4. IF the overall field exact match of either run is more than 2 percentage points below the Baseline, THEN THE Eval_Harness SHALL fail the baseline Gate.
5. WHEN a Gate fails, THE Eval_Harness SHALL exit 1, name the failing Gate and metric on stderr, and list the Gate in `report.gates`.
6. THE Report_Json `gates` SHALL list every Gate with its name, observed value, limit and pass or fail.

### Requirement 12: Baseline (Scope 5, decision 8)

**User Story:** As a maintainer, I want the baseline committed and reviewed, so that a score drop is a visible decision.

#### Acceptance Criteria

1. THE Baseline SHALL hold the metrics of the first green run for each run.
2. THE Eval_Harness SHALL read the Baseline and SHALL NOT write it during a normal run.
3. THE Baseline SHALL change only in the same pull request as the code that moves it.

### Requirement 13: Report outputs (Scope 6, decision 10)

**User Story:** As M3-07, I want a stable report on disk, so that I can read it.

#### Acceptance Criteria

1. THE Eval_Harness SHALL write Report_Json and Report_Md to `evals/out/`.
2. THE `.gitignore` SHALL list `evals/out/`.
3. WHEN the inputs are identical, THE Report_Json and Report_Md SHALL be byte-equal except for the measured duration.
4. THE Report_Json SHALL state its schema version.

### Requirement 14: Adversarial case format (Scope 4, decision 7)

**User Story:** As a developer, I want a simple case format, so that I can add a case by adding a file.

#### Acceptance Criteria

1. THE Adversarial_Case SHALL have `case`, `description`, `input` (`lines`, optional `name`) and `llm`.
2. THE `llm` field SHALL be one of `{ kind: "response", response }`, `{ kind: "recorded", fixture }` and `{ kind: "timeout" }`.
3. WHEN an Adversarial_Case has `llm.kind` `timeout`, THE Eval_Harness SHALL shorten the labeller timeout for that case only inside the harness.
4. IF an Adversarial_Case file is malformed, THEN THE Eval_Harness SHALL exit non-zero and name the file.

### Requirement 15: Spec log and tests (Scope 1)

**User Story:** As a reviewer, I want the spec session logged and the eval's own logic tested, so that the gates are trusted.

#### Acceptance Criteria

1. WHEN this spec is created, refined or run, THE session SHALL be logged as a row in `docs/kiro-usage.md`.
2. THE Eval_Scorer tests SHALL live in `evals/test/`.
3. THE invented check SHALL flag a non-unique LLM span and a span whose slice is not the value (E1).
4. THE Eval_Harness gate function SHALL exit non-zero and name the metric for each Gate condition (E2).
5. THE Report_Json and Report_Md SHALL be identical for identical inputs except for the measured duration (E3).
