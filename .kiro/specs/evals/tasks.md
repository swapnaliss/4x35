# Implementation Plan: evals

## Overview

Ticket M2-25 adds the agent eval suite. The plan runs in implementation order: spec log, harness skeleton with the network guard and replay, scoring, adversarial cases, the fault hook, the baseline, property and unit tests, the CI job and the gate. Language is TypeScript (design uses TypeScript).

## Notes

- Hot files, one ticket at a time: `.github/workflows/*`, `package-lock.json`. No product code changes. Only `evals/`, the root `package.json` script, `.gitignore` and the CI job change.
- Property tests use domain arbitraries, never bare `fc.string()`, and `numRuns: 500` each. The test name contains the property ID.
- Each property task records one deliberately wrong implementation with its counterexample and seed in a `Planted bug` note on the task, before the real code is restored.
- No test calls the provider API. Do not mark a task `[x]` before its tests pass.

## Tasks

- [x] 1. Spec log (M2-25)
  - [x] 1.1 Add the `docs/kiro-usage.md` row for the creation of the evals spec (M2-25)
    - Row has date, ticket M2-25, surface, what ran, Kiro version and credits used
    - Confirm `.kiro/specs/evals/` holds requirements.md, design.md (E1 to E3 named) and tasks.md
    - _Requirements: R15.1_

- [x] 2. Harness skeleton (M2-25)
  - [x] 2.1 Add `evals/run.ts` argument parsing, `npm run eval` script and `.gitignore` entry (M2-25)
    - Root script `eval` is `tsc -b packages/llm && tsx evals/run.ts`; `evals/out/` is gitignored
    - Unknown `--inject-fault` exits 1 with the known names
    - _Requirements: R1.1, R3.4, R13.2_

  - [x] 2.2 Add the Network_Guard (M2-25)
    - Delete `ANTHROPIC_API_KEY`; `net.Socket.prototype.connect` and `globalThis.fetch` throw and count; installed before the pipeline loads
    - _Requirements: R5.1, R5.2_

  - [x] 2.3 Add the `ReplayClient` and the two run functions (M2-25)
    - Lookup by the user message of `buildRequest(labellerInput(fixture.input), model)` over `packages/llm/fixtures/v1/`; no recording throws and is counted
    - Deterministic_Run with the LLM off; LLM_Assisted_Run with `createLlmStage`, `AnthropicLabeller`, memory cache and usage; Constructed_Fixtures excluded
    - _Requirements: R1.4, R7.1, R7.2, R8.1, R8.2, R8.3, R8.4, R8.5_

- [x] 3. Scoring and gates (M2-25)
  - [x] 3.1 Add `evals/score.ts` metrics (M2-25)
    - `recordStatus`, `inventedValues` (reusing `inventedFields`), `scoreRun` with per-country rows and overall, field and per-element exact match, all-mandatory, auto-approvable share, wrong-but-auto-approvable, incomplete-but-auto-approvable, n with every rate
    - _Requirements: R1.2, R1.3, R1.5, R2.1, R2.2, R2.3, R2.4, R2.5, R9.1, R9.2, R9.3, R9.4, R9.5, R9.7, R10.1, R10.2, R10.3_

  - [x] 3.2 Add the LLM block and `evaluateGates` (M2-25)
    - LLM block: sent, replayed, noRecording, schema-valid, substring-unique, labels accepted and rejected
    - Gates: invented, wrong-auto-approvable, adversarial, baseline (2 pp), network, duration (90 s); each with name, observed, limit, pass
    - _Requirements: R5.3, R5.4, R5.5, R9.6, R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R12.2_

  - [x] 3.3 Add `renderReport` and the file output (M2-25)
    - `report.json` (schema version 1, LLM-assisted at top level, `deterministic` sibling, no blended figure) and `report.md` (deterministic headline, separate LLM block, gold-reference statement, wording rule)
    - Fixed key order, sorted countries and cases, rates to one decimal, no wall-clock date; reports written before a gate failure exits
    - _Requirements: R7.3, R7.4, R7.5, R7.6, R13.1, R13.3, R13.4_

- [x] 4. Adversarial cases (M2-25)
  - [x] 4.1 Add `evals/adversarial/*.json` and the loader (M2-25)
    - Cases: prompt-injection lines, paraphrased value, extra field, empty response, timeout, recorded `hw-repeated-token`
    - Malformed file exits 1 naming the file
    - _Requirements: R4.2, R14.1, R14.2, R14.4_

  - [x] 4.2 Add `runAdversarial` and `scoreAdversarial` (M2-25)
    - Each case must reach the LLM and end `needs_review` with no invented value; timeout shortened inside the harness only
    - Report lists each case and the fallback-to-review rate
    - _Requirements: R4.1, R4.3, R4.4, R4.5, R4.6, R4.7, R14.3_

- [x] 5. Fault hook and baseline (M2-25)
  - [x] 5.1 Add `evals/faults/non-unique-locate.ts` and the module hook (M2-25)
    - `module.registerHooks` resolves core `structuring/locate.js` imported by `structuring/pipeline.js` to the fault module; first occurrence of a repeated substring is accepted
    - Registered before the pipeline loads; no product flag
    - _Requirements: R3.1, R3.2, R3.3, R3.5_

  - [x] 5.2 Write `evals/baseline.json` from the first green run (M2-25)
    - Overall field exact match of each run and the source commit; reviewed in the same PR
    - _Requirements: R12.1, R12.3_

- [x] 6. Unit and integration tests (M2-25)
  - [x] 6.1 Write unit tests in `evals/test/` (M2-25)
    - `recordStatus` table, metrics on hand-built views, wrong versus incomplete auto-approvable, ReplayClient hit and miss, Network_Guard, adversarial file shape
    - _Requirements: R2.5, R8.2, R9.5, R10.2, R14.1, R15.2_

  - [x] 6.2 Write the harness integration test (M2-25)
    - Child process: exit 0 on main's code with 30 country rows and zero invented and wrong-but-auto-approvable in both runs; `--inject-fault non-unique-substring` exits non-zero naming the invented gate; an unknown fault name exits non-zero
    - _Requirements: R1.1, R1.2, R2.1, R2.2, R3.3, R3.4, R4.4_

- [x] 7. Property tests (M2-25)
  - [x] 7.1 Write property test E1 in `evals/test/invented.property.test.ts` (M2-25)
    - Test name contains `E1 the invented check flags a non-unique LLM span and a span whose slice is not the value`; `numRuns: 500`
    - Planted bug (as run): `inventedOf` without the occurrence count (M3-07's re-check only). Caught: seed 2501, failed after 7 runs, counterexample `{lines:["BABA"], start:0, len:1, mutate:false}` (`B` occurs twice). Real code restored (the planted variant stays in the test as `plantedInventedOf`).
    - **Validates: E1**
    - _Requirements: R2.3, R2.4, R15.3_

  - [x] 7.2 Write property test E2 in `evals/test/gates.property.test.ts` (M2-25)
    - Test name contains `E2 the gates exit non-zero naming the metric for each gate condition`; `numRuns: 500`
    - Planted bug (as run): (a) a 20 pp limit: seed 2502, failed after 2 runs, counterexample `{violation:"regression-llm", basePct:35, okDelta:0, badDrop:2.1}`; (b) the deterministic run ignored: seed 2503, failed after 13 runs, counterexample `{violation:"regression-deterministic", basePct:35, badDrop:2.1}`. Real code restored.
    - **Validates: E2**
    - _Requirements: R5.3, R5.5, R11.1, R11.2, R11.3, R11.4, R11.5, R15.4_

  - [x] 7.3 Write property test E3 in `evals/test/report.property.test.ts` (M2-25)
    - Test name contains `E3 the report is identical for identical inputs`; `numRuns: 500`
    - Planted bug (as run): countries in first-seen order: seed 2504, failed after 1 run (a permutation of the 500 scored records). The whole-CLI half (two runs equal apart from the duration) is in `run.test.ts`. Real code restored.
    - **Validates: E3**
    - _Requirements: R13.3, R15.5_

- [x] 8. CI job (M2-25)
  - [x] 8.1 Add the `eval` job to `.github/workflows/ci.yml` (M2-25)
    - Runs on `pull_request`, no secrets, `npm ci` and `npm run eval`, uploads `evals/out/` with `if: always()`
    - Record the Actions run time of the whole PR workflow (at most 5 minutes) in the done note
    - _Requirements: R6.1, R6.2, R6.3, R6.4_

- [x] 9. Gate (M2-25)
  - [x] 9.1 Run the validation gate and record the result (M2-25)
    - `npm run eval`; the `node -e` check prints 30 with invented and wrong-but-auto-approvable 0
    - `npx vitest run evals/test`
    - `npm run eval -- --inject-fault non-unique-substring` exits non-zero
    - Duration printed and at most 90 s; publish the report.json schema in the done note for M3-07
    - _Requirements: R1.1, R1.2, R2.1, R2.2, R3.3, R5.4, R15.1_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2"] },
    { "id": 1, "tasks": ["2.3", "3.1", "4.1"] },
    { "id": 2, "tasks": ["3.2", "4.2", "5.1"] },
    { "id": 3, "tasks": ["3.3", "5.2"] },
    { "id": 4, "tasks": ["6.1", "6.2", "7.1", "7.2", "7.3"] },
    { "id": 5, "tasks": ["8.1"] },
    { "id": 6, "tasks": ["9.1"] }
  ]
}
```
