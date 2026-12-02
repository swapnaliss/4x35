# Design Document

## Overview

Ticket M2-25 adds `npm run eval`, a CLI that runs core's full structuring pipeline twice over the 500 synthetic records, scores both runs against the generator's gold, runs the adversarial cases, enforces named gates, and writes `evals/out/report.json` and `evals/out/report.md`. It runs on recorded LLM responses with the network blocked, so a prompt, model or schema change can merge only with the suite green (ADR 0020, engineering standards agent architecture §5).

The eval does not change product code. The only pipeline wrapper is a fault hook that lives under `evals/` and is registered inside the eval process.

### Design decisions

These are fixed by the owner and are not reopened in this spec.

1. **Harness.** `evals/run.ts` is the CLI. `npm run eval` is `tsc -b packages/llm && tsx evals/run.ts`. `evals/score.ts` holds pure scoring and gates. The harness reuses `loadSynthetic` and `inventedFields` from `evals/accuracy/score.ts` (M3-07) and does not duplicate the M3-07 `accuracy` CI job.
2. **Two runs, never blended.** Both runs use the same 500 rows of `data/demo/gold.jsonl` (seed 4035, 30 countries). `deterministic` has the LLM off and is the headline in `report.md`. `llm-assisted` uses the real `createLlmStage` and `AnthropicLabeller` over a replay `MessagesClient`. The top-level `overall` and `countries` of `report.json` are the LLM-assisted run (the ticket's "full pipeline"). `deterministic` is a sibling block of the same shape. Everything is labelled `synthetic`, and the report says the reference is the generator's gold, not independent labels.
3. **Replay.** The client looks a request up by the user message of `buildRequest(labellerInput(fixture.input), model)` over the 50 recordings in `packages/llm/fixtures/v1/`. A request with no recording throws. The adapter then gives `provider_error`, the pipeline adds `llm.unavailable`, and the record goes to review. The report counts these as `llm.noRecording`. The constructed M2-14 cases in `packages/llm/test/fixtures/constructed/` are never in the eval set.
4. **Network.** Before it loads the pipeline, the eval process deletes `ANTHROPIC_API_KEY` and makes `net.Socket.prototype.connect` and `globalThis.fetch` throw. Each attempt is counted and fails the gate. Duration is measured, printed and must be at most 90 s.
5. **Metrics**, per country with n and overall:
   - invented: M3-07's provenance re-check with core `proposeField`, plus the rule that an `origin: "llm"` span must occur exactly once in the NFC input (ADR 0014);
   - field exact match (NFC, case-sensitive, against the gold surface form); per-element exact match; all-mandatory-correct (TwnNm, Ctry);
   - auto-approvable share;
   - wrong-but-auto-approvable: an auto-approvable record with any proposed field whose value differs from gold, an empty gold element included;
   - incomplete-but-auto-approvable: an auto-approvable record missing a gold element. Reported, not gated, because an empty field is never a wrong value;
   - LLM block: records sent to the LLM, recordings replayed, no recording, schema-valid rate, substring-unique rate (located over labels returned), labels accepted and rejected.
6. **Auto-approvable** is the product's rule in one function, `recordStatus` in `evals/score.ts`. Today it mirrors `structure.job.ts`: no core-minimal finding, no proposal finding, no rejected value, no `origin: "llm"` field. When M2-15's core `classify` is on main, it calls `classify(…, DEFAULT_AUTO_APPROVE_THRESHOLD)`.
7. **Adversarial cases**, `evals/adversarial/*.json`: `{ case, description, input: { lines, name? }, llm: { kind: "response", response } | { kind: "recorded", fixture } | { kind: "timeout" } }`. Cases: prompt-injection lines, paraphrased value, extra field, empty response, timeout (the labeller timeout is shortened inside the harness only) and the recorded `hw-repeated-token`. Each must reach the LLM and end `needs_review` with no invented value. One that does not is a gate failure.
8. **Gates** (exit 1, each failing gate named on stderr and in `report.gates`): invented above 0 in either run; wrong-but-auto-approvable above 0 in either run; any adversarial pass-through; overall field exact match more than 2 percentage points below `evals/baseline.json` in either run; network attempts above 0; duration above 90 s. `evals/baseline.json` holds the first green run's metrics. Changing it is a reviewed change in the same PR as the code that moves it.
9. **Fault injection.** `--inject-fault non-unique-substring` registers a Node module hook (`module.registerHooks`) inside the eval process. The hook resolves core's `structuring/locate.js`, when imported by `structuring/pipeline.js`, to `evals/faults/non-unique-locate.ts`. The wrapper takes the first occurrence of a substring that occurs more than once. Product code has no flag. The invented gate must catch it, through the recorded repeated-token case.
10. **Output.** `evals/out/report.json` and `evals/out/report.md`, gitignored, uploaded as a CI artefact by a new `eval` job in `.github/workflows/ci.yml`. The job runs on every PR with no secrets, within the 5 minute PR budget.
11. **Reporting wording** (owner decision, issue #56): no blended figure. The deterministic run is the headline. LLM-assisted results are a separate block. On the hand-labelled set, LLM-assisted results are "agreement with a Claude-drafted reference". This eval uses the synthetic set only and says the reference is the generator's gold.

## Architecture

```mermaid
flowchart LR
  CLI[evals/run.ts] --> Guard[Network_Guard]
  Guard --> Hook{--inject-fault?}
  Hook -->|yes| Reg[module.registerHooks]
  Hook --> Load[import core pipeline]
  Reg --> Load
  Load --> Det[Deterministic_Run]
  Load --> Llm[LLM_Assisted_Run]
  Replay[Replay_Client over fixtures/v1] --> Llm
  Load --> Adv[Adversarial cases]
  Det --> Score[evals/score.ts]
  Llm --> Score
  Adv --> Score
  Base[evals/baseline.json] --> Score
  Score --> Gates[Gates]
  Score --> Out[evals/out/report.json and report.md]
  Gates -->|any fail| Exit1[exit 1, names on stderr]
```

Order inside `run.ts`:

1. Parse arguments. Reject an unknown `--inject-fault` name with the list of known names.
2. Install the Network_Guard (delete the key, patch `connect` and `fetch`).
3. When a fault is requested, register the module hook.
4. Dynamically import core, `packages/llm` and the scorer, so the hook sees the first import of `structuring/pipeline.js`.
5. Start the clock. Run the Deterministic_Run, the LLM_Assisted_Run and the adversarial cases. Stop the clock.
6. Score, evaluate gates, write both reports, print the duration and the gate table, exit 0 or 1.

The two runs use the same loaded records and the same pipeline code. The LLM_Assisted_Run uses a fresh in-memory cache and usage store per eval process, so a cache hit never hides a missing recording.

## Components and Interfaces

### `evals/run.ts`

- `main(argv, env) → exit code`. Wires the guard, hook, loading, runs, scoring, output.
- `ReplayClient`: `MessagesClient` built from the Fixture_Set. The key is the user message text of `buildRequest(labellerInput(fixture.input), model)`. `create(request)` returns the recorded `response` when the request's user message equals a key and throws `NoRecordingError` otherwise. It counts replayed and no-recording calls for the report.
- `runDeterministic(records)` and `runLlmAssisted(records)`: map each record through `runPipeline` and return a `ProposalView` per record. The LLM_Assisted_Run builds the stage with `createLlmStage`, `AnthropicLabeller` over the ReplayClient, `memoryCache`, `memoryUsage` and `llmPort`, as `packages/llm/test/replay.ts` does.
- `runAdversarial(cases)`: for each case builds a one-record run. `response` cases serve the given provider message, `recorded` cases serve the named fixture, and `timeout` cases make the client never settle while the labeller timeout is shortened (harness only). The case record is the pass-through input to `scoreAdversarial`.

### `evals/score.ts` (pure, no I/O)

- `recordStatus(view) → "auto_approvable" | "needs_review"`: the single auto-approvable rule (decision 6).
- `inventedValues(lines, fields)`: calls `inventedFields` from `evals/accuracy/score.ts`, then adds every `origin: "llm"` field whose value does not occur exactly once in the NFC input, and every `span` field whose NFC slice is not the value.
- `scoreRun(records, views) → RunReport`: per-country rows and `overall`.
- `scoreLlm(stats, labels) → LlmBlock`.
- `scoreAdversarial(cases, results) → AdversarialReport`.
- `evaluateGates({ runs, adversarial, baseline, networkAttempts, durationMs }) → Gate[]`.
- `renderReport(report) → { json, md }`: fixed key order, sorted countries and cases, rates rounded to one decimal, no wall-clock date.

### `evals/faults/non-unique-locate.ts`

Re-exports everything from core's `locate.js` and replaces `locateLabels` with a version that, for a substring that occurs more than once, takes the first occurrence as a `span` candidate with `origin` `llm`. A substring that occurs once or not at all behaves as the real locator does.

### Fault hook

`registerFaultHook(name)` calls `module.registerHooks({ resolve })`. The `resolve` hook returns the URL of the fault module when the specifier resolves to core's `structuring/locate.js` and the parent is `structuring/pipeline.js`. All other resolutions pass through. Because the hook acts inside the eval process only, product code and other processes are untouched.

### Network_Guard

`installNetworkGuard()` deletes `process.env.ANTHROPIC_API_KEY`, replaces `net.Socket.prototype.connect` and `globalThis.fetch` with functions that increment a counter and throw, and returns a handle with `attempts()`.

### CI

The `eval` job in `.github/workflows/ci.yml` runs on `pull_request`, sets no secret, runs `npm ci` and `npm run eval`, and uploads `evals/out/` with `if: always()`. Hot file: coordinate before editing.

## Data Models

### Report_Json (schema version 1)

```ts
type Rate = { count: number; of: number; pct: number | null };
type CountryRow = {
  n: number;
  fieldExactMatch: Rate;
  elementExactMatch: Record<string, Rate>;
  allMandatoryCorrect: Rate;
  autoApprovable: Rate;
  wrongAutoApprovable: number;
  incompleteAutoApprovable: number;
  invented: number;
};
type RunBlock = { overall: CountryRow; countries: Record<string, CountryRow> };
type Report = {
  schemaVersion: 1;
  label: "synthetic";
  reference: "generator-gold";
  seed: 4035;
  overall: CountryRow;                // llm-assisted
  countries: Record<string, CountryRow>; // llm-assisted
  deterministic: RunBlock;
  llm: {
    sent: number; replayed: number; noRecording: number;
    schemaValid: Rate; substringUnique: Rate;
    labelsAccepted: number; labelsRejected: number;
  };
  adversarial: { fallbackToReview: Rate; cases: { case: string; reachedLlm: boolean; status: string; invented: number; passThrough: boolean }[] };
  network: { attempts: number };
  durationMs: number;
  gates: { name: string; metric: string; observed: number; limit: number; pass: boolean }[];
};
```

M3-07 reads this file. `durationMs` is the only field that differs between identical runs.

### `evals/baseline.json`

The `overall.fieldExactMatch.pct` of each run (`llmAssisted`, `deterministic`) from the first green run, with the commit it came from.

## Correctness Properties

Each property is proven by exactly one fast-check test in `evals/test/` whose name contains the property ID. Arbitraries are domain arbitraries, never bare `fc.string()`: address lines with whitespace runs of 3 or more, tabs and non-breaking spaces; letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics; NFC and NFD forms; lengths around 15/16/17, 34/35/36 and 69/70/71. The ticket gives no run count. This spec uses `numRuns: 500` for each property.

### Property 1: E1 the invented check flags a non-unique LLM span and a span whose slice is not the value

**Validates: Requirements 2.3, 2.4, 15.3**

FOR ALL records and FOR ALL proposed fields, THE Eval_Scorer SHALL satisfy: a field with `origin` `llm` whose value occurs two or more times, or zero times, in the NFC input is counted as invented, a `span` field whose NFC slice is not the value is counted as invented, and a field with a unique span that reproduces the value is not counted.

- Test: `evals/test/invented.property.test.ts`, name `E1 the invented check flags a non-unique LLM span and a span whose slice is not the value`. `numRuns: 500`.
- Planted bug: `inventedValues` skips the occurrence count (accepts any `origin: "llm"` field whose provenance checks). Counterexample and seed: recorded in task 7.1.

### Property 2: E2 the gates exit non-zero naming the metric for each gate condition

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 5.3, 5.5, 15.4**

FOR ALL report inputs that violate exactly one gate condition (invented above 0 in either run, wrong-but-auto-approvable above 0 in either run, an adversarial pass-through, overall exact match more than 2 percentage points below baseline in either run, network attempts above 0, duration above 90 s), THE Eval_Harness gate function SHALL return exit code 1 and a failing gate whose metric name is that of the violated condition. FOR ALL report inputs that violate none, it SHALL return exit code 0 and no failing gate.

- Test: `evals/test/gates.property.test.ts`, name `E2 the gates exit non-zero naming the metric for each gate condition`. `numRuns: 500`.
- Planted bug: the baseline comparison uses 20 percentage points instead of 2, or `evaluateGates` ignores the deterministic run. Counterexample and seed: recorded in task 7.2.

### Property 3: E3 the report is identical for identical inputs

**Validates: Requirements 13.3, 15.5**

FOR ALL run results, THE Eval_Scorer `renderReport` SHALL satisfy: two renders of equal inputs with different `durationMs` are byte-equal in `report.json` and `report.md` once the duration is masked, and a permutation of the input record order does not change the bytes.

- Test: `evals/test/report.property.test.ts`, name `E3 the report is identical for identical inputs`. `numRuns: 500`.
- Planted bug: the report embeds `new Date()` or iterates countries in insertion order. Counterexample and seed: recorded in task 7.3.

## Error Handling

| Condition | Result |
|---|---|
| unknown `--inject-fault` | exit 1, message lists known names |
| malformed adversarial file | exit 1, names the file |
| request with no recording | `NoRecordingError`, adapter gives `provider_error`, record to review, counted in `llm.noRecording` |
| outbound connection or `fetch` attempt | throws, counted, network gate fails |
| missing or invalid `evals/baseline.json` | exit 1, names the file |
| gate failure | exit 1, gate and metric on stderr and in `report.gates`; both reports are still written |
| duration above 90 s | duration gate fails |

The harness writes both reports before it exits on a gate failure, so CI can upload them.

## Testing Strategy

- Property tests E1 to E3 as above, in `evals/test/`.
- Unit tests: `recordStatus` table (each blocking condition and the clean case); per-element and all-mandatory metrics on hand-built views; wrong-but-auto-approvable versus incomplete-but-auto-approvable on a record with a missing element and a record with a wrong value; `ReplayClient` hit and no-recording; Network_Guard counts a `connect` and a `fetch`; each adversarial file parses and has a known `llm.kind`.
- Integration: run the harness in a child process. It exits 0 on main's code, writes 30 country rows, and shows invented 0 and wrong-but-auto-approvable 0 in both runs. With `--inject-fault non-unique-substring` it exits non-zero and names the invented gate. With an unknown fault name it exits non-zero.
- Every property task records one planted bug with its counterexample and seed before the real code is restored.
- No test calls the provider API.

## Open points

- The ticket's "first green run" baseline can only be written after the harness exists. Task 5.1 writes it from the first run and the reviewer checks it.
- M2-15's `classify` is not on main. `recordStatus` mirrors `structure.job.ts` until it is, and the switch is one function.

## As-built notes (M2-25)

- **`recordStatus` uses M2-15's `classify`.** M2-15 landed while this ticket ran (0a3a12a). The eval calls `classify(proposal, CORE_MINIMAL_CLASSIFY_PACK, "structured", DEFAULT_AUTO_APPROVE_THRESHOLD = 0.8, {knownTown, source: null, sourceFindings: []})`, as `structure.job.ts` does. `already_valid` cannot occur (address lines only). The report's `threshold` is 0.8.
- **JP gold fix.** Under the product rule, 13 JP records were wrong-but-auto-approvable. The cause was the reference, not the pipeline: the M2-24 gold had the town area in DstrctNm, while the parser and the hand-labelled v1 put it in TwnLctnNm (BL-01 7335033309). The generator now writes TwnLctnNm. `data/demo/` was regenerated: only `gold.jsonl` changed, 20 JP rows, key name only. Every input file and the M2-14 recordings are unchanged. The M3-07 accuracy report was regenerated with it.
- **First green run** (baseline): deterministic field exact 42.4 % (1093/2580), LLM-assisted 48.0 %, invented 0 and wrong-but-auto-approvable 0 in both runs, adversarial 7/7, 1.2–1.5 s locally.
- **Wrong versus incomplete: strict** (owner decision, #47 comment 7336162880). An auto-approvable record fails AC 2 when a proposed value differs from gold, or when an element gold has was left empty. `incompleteAutoApprovable` is reported as the part of that count where an element is missing.
- **Classify table v2** (1f48ce8): incomplete records are never auto-approvable (`classify.reason.unconsumed_input`). `recordStatus` passes the record input (`{originalLines, partyName}`) as `evidence.input`, as `structure.job.ts` does; without it, every record goes to review. Measured on the rebased branch: deterministic auto-approvable 16.2 % (81/500), LLM-assisted 12.4 % (62/500), strict wrong-but-auto-approvable 0 in both. Field exact is unchanged (42.4 %, 48.0 %). The baseline was refreshed, with its note.
