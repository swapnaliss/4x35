# Design Document

## Overview

Ticket M2-14 adds an optional LLM stage to the structuring pipeline (ADR 0014). The LLM returns labels and substrings only. Core code (`locateLabels`) finds each substring in the NFC input and accepts it only when it occurs exactly once, as a `span` field. Every other outcome leaves the field empty and adds a finding, so the record goes to review. The stage is opt-in per workspace, cached by (record hash, prompt version, model), capped on batch tokens and daily spend, and recorded in `llm_usage`.

The stage never changes a deterministic value. It can only fill an element that has no candidate, and only through the Proposal constructor (ADR 0008).

### Design decisions

These are fixed by the ticket owner and are not open for change in this spec.

1. **Ports.** `LlmPort.label(request)` returns `Promise<LlmOutcome>`.
   ```ts
   type LlmOutcome =
     | { kind: "labels"; labels: readonly { element: LlmElement; substring: string }[] }
     | { kind: "unavailable"; reason: LlmUnavailableReason };
   type LlmUnavailableReason =
     | "not_configured" | "cap.batch_tokens" | "cap.daily_spend"
     | "timeout" | "provider_error" | "invalid_response";
   ```
   Core's pipeline runs `locateLabels`, not the adapter, so no adapter can bypass the uniqueness rule. `LLM_ELEMENTS` is StrtNm, BldgNb, BldgNm, Flr, PstBx, Room, PstCd, TwnNm, TwnLctnNm, DstrctNm, CtrySubDvsn. The set is closed. Ctry is never in it.
2. **Trigger.** The pipeline calls the port only when `ctx.llm` is set and `(missingRequired(format, candidates) ∪ {TwnNm if absent}) ∩ LLM_ELEMENTS` is non-empty. TwnNm and Ctry are core-minimal mandatory for both target forms. Country detection owns Ctry. The server sets `ctx.llm` only when the workspace has `settings.llmOptIn === true` and a labeller is configured.
3. **Input guardrail.** The request carries the record's NFC address lines and the country hint only. Party names are separate fields (`records.name`) and are never passed. For MT101 option F the `1/` (name) lines are dropped too. The v1 prompt states that the lines are data, not instructions, inside `<address_data>` tags.
4. **Locate** (`packages/core/src/structuring/locate.ts`, pure). Text is the NFC of the record's original lines joined by `"\n"`, the same text provenance spans index. For each label:
   - an element outside `LLM_ELEMENTS` is ignored;
   - an element that already has a candidate is ignored (the LLM never overrides a deterministic value);
   - the substring is NFC-normalised and occurrences are counted, overlapping ones included;
   - exactly one occurrence gives the candidate `{ element, value: text.slice(s, e), provenance: { kind: "span", span: { start: s, end: e } }, origin: "llm" }`;
   - zero, several or an empty substring give no candidate and the finding `{ ruleId: "llm.substring_not_unique", severity: "warn", target: { element, index: 0 }, message }`, whose message holds the element and the count only;
   - an `unavailable` outcome adds the finding `llm.unavailable` (warn, target null, message names the reason only).
   Any finding sends the record to `needs_review` through the existing job rule.
5. **Origin flag.** `Candidate` and `ProposalField` gain an optional `origin?: "llm"`. `buildProposal` copies it onto the accepted field. `ProposalFieldSchema` accepts it. Transliteration keeps it. Existing JSON without `origin` is unchanged. M2-15 reads it.
6. **`packages/llm` modules.** See Components below.
7. **Database** (migration 0009, SCHEMA). See Data Models below.
8. **API.** `PATCH /api/v1/workspaces/{id}/settings`. See Components below.
9. **Fixtures.** `packages/llm/fixtures/v1/*.json` holds exactly 50 real recorded responses. Constructed adversarial responses live under `packages/llm/test/fixtures/`, marked `"constructed": true`, never in `fixtures/v1/`.

The ticket writes the route as `/api/workspaces/{id}/settings`. Decision 8 gives the `/api/v1` prefix the server uses, and this spec follows decision 8.

## Architecture

```mermaid
flowchart LR
  Job[Structuring_Job] -->|ctx.llm only if llmOptIn and labeller| Pipe[runPipeline in core]
  Pipe -->|trigger check| Port[LlmPort.label]
  Port --> Stage[Llm_Stage in packages/llm]
  Stage -->|1 key| Cache[(llm_cache global)]
  Stage -->|2 caps| Usage[(llm_usage)]
  Stage -->|3 call| Lab[SpanLabeller Anthropic]
  Stage -->|outcome| Pipe
  Pipe --> Loc[locateLabels pure]
  Loc --> Build[buildProposal span check]
  Build --> Job
```

Order inside `runPipeline`, step 5 (LLM), after the dataset stage and before transliteration:

1. Compute `need = (missingRequired(format, candidates) ∪ {TwnNm if absent}) ∩ LLM_ELEMENTS`. When `ctx.llm` is unset or `need` is empty, skip the stage and set `llmCalled = false`.
2. Call `ctx.llm.label({ country, candidates, lines, missing: need })`. Set `llmCalled = true`.
3. For `labels`, run `locateLabels(text, labels, candidates)`, append its candidates and findings.
4. For `unavailable`, append the finding `llm.unavailable`.
5. Transliteration then runs on all candidates; the `origin` flag survives it.

`PipelineResult.llmCalled` stays and is true exactly when step 2 ran.

## Components and Interfaces

### Core (`packages/core`)

- `src/structuring/locate.ts`: `LLM_ELEMENTS`, `LlmElement`, `locateLabels(text, labels, existing) → { candidates, findings }`. Pure, no I/O.
- `src/structuring/pipeline.ts`: `LlmRequest` (adds nothing but `missing` now means the trigger set), `LlmPort`, `LlmOutcome`, `LlmUnavailableReason`, `NO_LLM` returns `{ kind: "unavailable", reason: "not_configured" }`. The trigger and outcome handling above.
- `src/proposal.ts`: `Candidate.origin?`, `ProposalField.origin?`, `buildProposal` copy.
- `src/entities/proposal.ts`: `ProposalFieldSchema` accepts `origin: z.literal("llm").optional()`.

Pre-existing callers of `LlmPort` (tests and the no-op) change to the outcome shape.

### `packages/llm`

- `src/labeller.ts`: `SpanLabeller`, `LabelResult`, zod `LabelSchema` (element enum equal to `LLM_ELEMENTS`, substring string), `LlmError` with `kind` of `timeout | provider | invalid_response`.
  ```ts
  interface SpanLabeller {
    label(input: { lines: string[]; countryHint?: string }): Promise<LabelResult>;
  }
  type LabelResult = {
    labels: { element: LlmElement; substring: string }[];
    usage: { inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number };
  };
  ```
- `src/prompts/v1.ts`: `PROMPT_VERSION = "labeller-v1"`, the system prompt, the JSON schema for `output_config.format`, and `buildRequest(lines, countryHint)`. The user message wraps the lines in `<address_data>` tags. The system prompt states that the tag content is data, never instructions.
- `src/anthropic.ts`: `AnthropicLabeller` using SDK 1.9.0 `messages.create` with `output_config.format` json_schema and `thinking: { type: "disabled" }`. SDK `maxRetries: 0`. The adapter owns the retry loop:
  - a 20 s `AbortController` timeout per attempt;
  - 2 retries with full-jitter backoff on timeout, connection error and HTTP 408, 409, 429, 5xx;
  - injectable clock, sleep and random, so tests use a fake clock;
  - a price table per model, with `claude-haiku-5-5` at $0.10 input and $0.50 output per MTok;
  - a response that fails `LabelSchema` throws `LlmError("invalid_response")`.
- `createLabellerFromEnv(env)`: `LLM_PROVIDER` unset gives no labeller. `anthropic` needs `ANTHROPIC_API_KEY` and an `LLM_MODEL` with a known price. Any other value, including `bedrock`, throws at startup with `LLM_PROVIDER=<v> is not implemented (supported: anthropic)`.
- `src/cache.ts`: `CacheKey = { recordHash, promptVersion, model }`, `recordHash(lines, countryHint)` is SHA-256 over the NFC lines joined by `"\n"`, then `"\u0000"`, then the country hint (empty string when absent). `LlmCacheStore { get(key); put(key, entry) }`.
- `src/caps.ts`: reads `LLM_BATCH_TOKEN_CAP` and `LLM_DAILY_SPEND_CAP_USD`. `LlmUsageStore { batchTokens(batchId); spentToday(day); record(row) }`, where `spentToday` sums across all workspaces. A cap is reached when the recorded value is greater than or equal to it.
- `src/stage.ts`: `createLlmStage({ labeller, cache, usage, caps, clock, logger, model })` returns an `LlmPort`. Per call:
  1. Build the request from lines and country hint only, then the Cache_Key.
  2. Cache hit: record a usage row (`cache_hit` true, 0 tokens, 0 cost) and return the cached labels.
  3. Cache miss: check caps, then call the labeller, record a usage row with tokens and cost, put the response in the cache.
  4. Every failure becomes `unavailable`. The stage never throws.
  5. Write one log line with outcome, `cacheHit`, tokens, cost, latency and correlation ID. The line holds no address content and no request or response body.
- `src/index.ts`: public exports.
- `scripts/llm-record.ts`: the Recorder (see Fixtures).

A failed response is not cached. Only a schema-valid response is put in the cache.

### Server (`apps/server`)

- `structure.job.ts`: loads the workspace settings once per chunk. Sets `ctx.llm` only when `llmOptIn === true` and a labeller is configured (injected at startup from `createLabellerFromEnv`). The stage is built with app-pool stores, so writes autocommit outside the job transaction.
- `src/modules/identity/workspace-settings.ts`: route `PATCH /api/v1/workspaces/{id}/settings`, body `{ llmOptIn: boolean }` validated by zod. Owner only (reviewer gets 403). CSRF comes from the session middleware. `Idempotency-Key` is required, and the idempotency middleware is extended from POST to POST and PATCH. The route writes the setting and the audit event `workspace.llm_opt_in_changed` with data `{ from, to }` in one transaction. The response is `{ llmOptIn, inferenceGeography: "global" }`. The OpenAPI description states that opted-in address lines may be processed in any geography. It makes no EU-only claim (architecture §10, Data residency).
- AuthZ matrix: one new row, owner 200, reviewer 403.

## Data Models

Migration `drizzle/0009_llm.sql` (SCHEMA resource; hot files `packages/db/src/schema/*` and `drizzle/`, one ticket at a time).

`llm_cache` (global, no workspace data in the key):

| Column | Type |
|---|---|
| record_hash | text |
| prompt_version | text |
| model | text |
| response | jsonb |
| input_tokens | int |
| output_tokens | int |
| cost_usd | numeric(12,6) |
| at | timestamptz not null default now() |

Primary key (record_hash, prompt_version, model).

`llm_usage` (workspace-scoped):

| Column | Type |
|---|---|
| id | uuid primary key |
| workspace_id | uuid, FK `workspaces` on delete cascade |
| batch_id | uuid null, no FK (ids only; outlives a purge like `job_timings`) |
| day | date |
| at | timestamptz |
| model | text |
| prompt_version | text |
| cache_hit | bool |
| outcome | text |
| input_tokens | int |
| output_tokens | int |
| cost_usd | numeric(12,6) |
| latency_ms | int |

Grants for the restricted role `fourx35_app`: `llm_cache` SELECT, INSERT, DELETE (the M2-23 30-day prune); `llm_usage` SELECT, INSERT only.

Repositories: a workspace-scoped `llmUsage` repository (insert, `batchTokens`); a global read-only aggregate for today's spend; a global `llmCache` repository (get, put). Cache and usage writes autocommit on the app pool, outside the job transaction, so recorded spend survives a rollback.

The `response` jsonb holds the schema-valid `labels` array only, plus the usage that produced it. It never holds the request lines.

Stored Proposal JSON gains an optional `origin: "llm"` on a field. A Proposal without it is byte-identical to before.

## Fixtures

- `packages/llm/fixtures/v1/*.json`: exactly 50 real recorded responses. The cases are synthetic addresses from `data/demo/gold.jsonl` that the deterministic pipeline leaves incomplete, plus hand-written synthetic cases (an injection line, a repeated token).
- `packages/llm/scripts/llm-record.ts` (`npm run llm:record -w packages/llm`): records each case, adds each response's usage cost to a running total, stops before the next call once the total reaches $0.10, and skips cases that already have a fixture.
- `packages/llm/test/fixtures/*.json`: Constructed_Fixtures for AC 3 and AC 4 (paraphrase, absent substring, repeated substring, malformed JSON), each with `"constructed": true`. A test asserts that no file in `fixtures/v1/` has that flag and that all 50 files exist.

## Correctness Properties

Each property is proven by exactly one fast-check test whose name contains the property ID. Arbitraries are domain arbitraries: address lines with whitespace runs of 3 or more, tabs and non-breaking spaces; Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics; NFC and NFD forms; lengths around 15/16/17, 34/35/36 and 69/70/71. Labels are generated as substrings of the input (unique and repeated), absent strings, paraphrases, NFD variants and elements outside `LLM_ELEMENTS`. The ticket gives no run count; this spec uses `numRuns: 500` for each property.

### Property 1: P1 every accepted label maps to a substring that occurs exactly once in the NFC input

**Validates: Requirements 2.1, 2.3, 3.1, 3.2, 3.3, 3.4, 8.3**

FOR ALL record lines and FOR ALL label lists, THE Locator SHALL satisfy: every returned candidate has a value whose NFC occurrence count in the NFC_Input is exactly 1, and every label whose substring occurs 0 or 2 or more times, or is empty, yields no candidate and one `llm.substring_not_unique` finding.

- Test: `locate.property.test.ts`, name `P1 every accepted label maps to a substring that occurs exactly once in the NFC input`. `numRuns: 500`.
- Planted bug: the locator uses `indexOf` (first occurrence) without counting, so a repeated token is accepted. Counterexample and seed: recorded in task 8.1 when the bug is run.

### Property 2: P2 no accepted value is anything other than that substring

**Validates: Requirements 2.2, 2.4, 2.7, 8.2, 14.3, 14.4**

FOR ALL record lines and FOR ALL label lists, THE Structuring_Pipeline SHALL satisfy: every Proposal field with `origin` `llm` has provenance `span`, `nfc(text).slice(start, end) === value`, and the value equals the NFC form of the label substring. This holds with the Proposal constructor in the loop, so a field the checker rejects does not count as accepted.

- Test: `locate.property.test.ts`, name `P2 no accepted value is anything other than that substring`. `numRuns: 500`.
- Planted bug: the locator builds the value from the label substring (the model's text, possibly NFD or trimmed) instead of `text.slice(s, e)`, so the value can differ from the input at its offsets. Counterexample and seed: recorded in task 8.2.

### Property 3: P3 an LLM failure leaves the deterministic partial and needs_review

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 6.2, 6.3, 6.4**

FOR ALL records and FOR ALL failures of kind schema-invalid response, timeout or cap reached, THE Structuring_Pipeline with the Llm_Stage SHALL satisfy: the Proposal fields equal the fields of the same run without the LLM, the Proposal holds the finding `llm.unavailable` with the reason in its message and no address content, and no exception escapes. The Proposal's findings are non-empty, which the existing Structuring_Job rule maps to `needs_review`.

- Test: `apps/server/test/llm-structuring.property.test.ts`, name `P3 an LLM failure leaves the deterministic partial and needs_review`. The fake labeller throws `LlmError` kinds or returns malformed output; a fake clock drives the timeout. `numRuns: 500`.
- Planted bug: on `unavailable` the pipeline drops the deterministic candidates (returns an empty partial) or omits the `llm.unavailable` finding. Counterexample and seed: recorded in task 8.3.

### Property 4: P4 the same cache key returns the cached response with no provider call

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5**

FOR ALL record lines, country hints, prompt versions and models, THE Llm_Stage SHALL satisfy: after one call on a key, a second call on the same key makes zero provider calls and returns an outcome equal to the first, and a call whose prompt version or model differs makes a provider call.

- Test: `packages/llm/test/stage.property.test.ts`, name `P4 the same cache key returns the cached response with no provider call`. A counting fake labeller and an in-memory `LlmCacheStore`. `numRuns: 500`.
- Planted bug: the stage skips the cache read (always calls the provider), or builds the key without the prompt version. Counterexample and seed: recorded in task 8.4.

## Error Handling

| Condition | Result |
|---|---|
| `ctx.llm` unset | no call, `llmCalled` false |
| response fails `LabelSchema` | `unavailable` `invalid_response`, not cached |
| attempt exceeds 20 s on all 3 attempts | `unavailable` `timeout` |
| 5xx, 408, 409, 429 or connection error on all 3 attempts | `unavailable` `provider_error` |
| per-batch token cap reached | `unavailable` `cap.batch_tokens` |
| daily spend cap reached | `unavailable` `cap.daily_spend` |
| cache or usage store throws | `unavailable` `provider_error` (the stage never throws) |
| label substring not unique | no candidate, `llm.substring_not_unique` |
| unknown `LLM_PROVIDER`, missing key or model, unknown price | startup error |

Retry attempts count as one call for the usage row (tokens and cost of the final response). A call that fails records a usage row with outcome set to the reason and zero tokens.

## Testing Strategy

- Property tests P1 to P4 as above.
- Unit tests: Anthropic adapter with an injected fake SDK, fake clock, sleep and random (timeout, 5xx after 2 retries, 429 then success, malformed JSON); `createLabellerFromEnv` cases; prompt builder; `recordHash` stability; NFC and NFD labels; pipeline trigger table (R15); `origin` round trip through `buildProposal`, `ProposalFieldSchema` and transliteration.
- Fixture replay (R2.7, R8): all 50 recorded responses through `locateLabels`; the injection fixture; Constructed_Fixtures for AC 3 and AC 4.
- Request test (R7): serialise the request for a fixture with a party name and an MT101 option F record; assert it contains only address lines.
- Log test (R10): capture pino output for a full fixture run and assert that no fixture address line appears.
- Migration tests: apply on a fresh database, roll forward, second run changes nothing, `fourx35_app` grants (llm_usage has no DELETE or UPDATE; llm_cache has no UPDATE).
- Server integration `llm-structuring`: opt-in false gives zero adapter calls (AC 1); second run gives zero calls and the same Proposal, with a cache-hit row in `llm_usage` (AC 5); small caps (AC 6); a rollback of the job keeps the usage rows.
- Server integration `authz-matrix`: the new settings row; plus owner 200 with audit event, reviewer 403, missing `Idempotency-Key`, bad body.
- No test calls the provider API. The Recorder is the only code that does, and it runs by hand.

## Open points

- The ticket and ADR give no values for `LLM_BATCH_TOKEN_CAP` and `LLM_DAILY_SPEND_CAP_USD`. This design assumes both are required when a labeller is configured, and `createLabellerFromEnv` fails at startup if either is missing or not a positive number. `fixtures/llm/SUMMARY.md` recommends a starting point of 0.32 USD per day and says M2-14 re-measures with its own prompt.
- The Recorder's $0.10 stop is the approved amount for this run, lower than the ticket's $1 ceiling.

## As-built notes (M2-14)

Review edits by Claude Code after implementation. Kiro wrote the sections above.

- **Names and option F codes (found reviewing the recordings).**
  - `demo-r0005` is a synthetic record that repeats the party name as its first address line, so the recording sent that line.
  - In `hw-mt-option-f-name`, the model labelled the line codes `2` and `3` as Flr and PstCd.
  - Fix: core's `llmInput` and `labellerInput` now drop any line that equals the record's party name (`StructuringRecord.partyName`, compared NFC, trimmed, spaces collapsed, upper case), as well as option F `1/` lines.
  - `locateLabels` takes `masked` ranges: lines that were not sent, and option F codes (`2/`, `3/CC/`). An occurrence touching a masked range does not count.
  - The fixtures stay exactly as recorded. The AC 7 test proves today's builder drops the name. The other 49 recorded requests equal what the builder makes today.
- **Review rule.** Until M2-15's validator rule exists, the structuring job sends every record that has an `origin: "llm"` field to `needs_review`. Without this, an obeyed injection (verbatim text, `injection-london`) could be auto-approved.
- **`usage_unavailable`** is a seventh unavailable reason. The usage store did not answer, so spend could not be checked and no call is made.
- **Logs.** The stage logs one line per record under an `llm` key. The server logger allow-lists exactly the fields in `LLM_FIELDS`, which never include text.
- **Test placement.**
  - P3 and P4 run in `packages/llm/test/stage.property.test.ts` (200 runs each, planted-bug seeds 1403 and 1404), so the gate's `npx vitest run packages/llm` covers them. The job's status rule is proven in `llm-structuring.test.ts`.
  - P1 and P2 run in `packages/core/test/locate.property.test.ts` (500 runs each, seeds 1401 and 1402).
- **The `llm_cache` prune** is tested against the real table in `apps/server/test/integration/purge.test.ts` (BL-01 7274811630).
- **Recording.** The owner ran `npm run llm:record -w packages/llm -- run`: 50 calls, $0.006548 (#36 comment 7315021451). Replay through `locateLabels`: 213 labels, 211 located exactly once, 2 not unique.

## Live eval (M3-11)

Ticket M3-11 adds a second eval that sends the labeller's requests to the real model. It covers R19 and R20. The M2-25 eval (`evals/run.ts`, `evals/harness.ts`) stays as it is: it replays recordings with the network blocked. The live eval reuses its loaders and the product's own request builder, so a live request is the request the product would send. The prompt does not change in this ticket.

### Decisions

1. **Run the real adapter, not the stage.** The live eval builds an `AnthropicLabeller` over a `cappedClient`. It does not use `createLlmStage`, because the stage's cache would hide calls and its caps are per batch in a database. The eval keeps its own totals in memory.
2. **One case at a time.** Every cap check sees the spend of all earlier attempts (R20.13).
3. **Cap check per attempt, not per case.** The adapter retries inside `label()`. The check lives in the client the adapter calls, so a retry is checked like a first attempt (R20.6).
4. **Bedrock is not run.** The report lists it as "not run" with the reason from R19.15. `LLM_PROVIDER` other than `anthropic` stops the run with the R12.5 message before the first attempt (R19.16).
5. **Fixtures are never edited in place.** A refreshed recording goes to `packages/llm/fixtures/v2/` through the Recorder (R19.18 to R19.20).

### Architecture

```mermaid
flowchart LR
  CLI[evals/live.ts main] --> Load[loadLiveCases]
  Load --> Run[runLive]
  Run -->|one case at a time| Lab[AnthropicLabeller]
  Lab --> Cap[cappedClient]
  Cap -->|bound check, then call| Prov[sdkClient or replay client]
  Run --> Loc[locateLabels and inventedFields]
  Run --> Rep[report builders]
  Rep --> Out[evals/reports/llm-live.json and .md]
```

With `--replay`, `Prov` is `replayClient` from `evals/harness.ts` over the recordings, the Eval_Network_Guard is installed, and the output directory is `evals/out/` (R19.12, R19.13). A request with no recording is counted `unavailable` and nothing is sent (R19.14). The replay run exists so CI and the cap test can exercise the whole runner without a key.

### Components and interfaces

`evals/live.ts` exports the pieces below. `main` is the only code that reads the environment, argv or the API key. Everything else takes its inputs as arguments, so tests drive it with fixtures.

- **Case loading.**
  - `loadLiveCases(options) → { cases: LiveCase[]; sources: LiveSources }`.
  - A `LiveCase` is `{ id, source: "recorded" | "hand-labelled", lines, name?, mtOptionF?, countryHint?, recorded? }`. `recorded` holds the recorded labels of a Recorded_Case, for the agreement and drift checks.
  - Recorded_Cases come from `loadRecordings()` in `evals/harness.ts` (`packages/llm/fixtures/v1/`).
  - A Hand_Labelled_Case is a row of `evals/hand-labelled/v1/gold.jsonl` kept only when `runPipeline` without an LLM answer calls the LlmPort for it. This is the same probe `llm-record.ts` uses in `select`: a port that records that it was called and returns no labels (R19.2).
  - `LiveSources` records which sources ran and how many cases each gave, so a run that has no Hand_Labelled_Cases says so in the report (R19.10).
  - Each case's request is `buildRequest(labellerInput(case), model)`, the call the product and the Recorder make (R19.3).
- **`cappedClient(inner, limits, ledger) → MessagesClient`.**
  - `limits` is `{ maxUsd, batchTokenCap, model }`. `ledger` is the mutable `{ spentUsd, tokens, attempts, stoppedBy }`.
  - Before each `create`, it computes `attemptBound(body, model)` (see the cost-bound argument). If `spentUsd + bound.usd > maxUsd`, it sets `stoppedBy = "spend_cap"`. If `tokens + bound.tokens > batchTokenCap`, it sets `stoppedBy = "batch_token_cap"`. In either case it throws a plain `Error` without a `status`, and makes no call. The adapter reads a status-less, non-connection error as `provider_error` and does not retry it, so the stopped attempt is not repeated.
  - On a response with `usage`, it adds the cost of the billed input and output tokens to `spentUsd` and the billed tokens to `tokens` (R20.7).
  - On an attempt that ends with no usage (timeout, connection error, HTTP error), it adds the bound of that attempt to `spentUsd` and `tokens` and rethrows (R20.8). Money for a failed attempt may or may not have been billed. Counting the bound keeps the total an upper limit.
- **`attemptBound(body, model) → { usd, tokens }`.**
  - `inputTokens = utf8ByteLength(JSON.stringify(body)) + 64`, `outputTokens = MAX_TOKENS`.
  - `usd = costUsd(model, inputTokens, outputTokens)` from `PRICES`. `tokens = inputTokens + outputTokens`.
- **`runLive(cases, deps) → LiveRun`.**
  - `deps` is `{ client, model, limits, now, sleep? }`. It builds `AnthropicLabeller({ client: cappedClient(client, …), model })` and loops over `cases` in order.
  - Before each case, if `ledger.stoppedBy` is set, it puts the case in `notSent` and does not call the labeller. Otherwise it calls `label()`, then `locateLabels` on the NFC input lines and, for the P-LLM-1 check, `inventedFields` from `evals/accuracy/score.ts` over the fields the pipeline builds from the located candidates.
  - It counts labels per case as `located` (exactly one occurrence), `notLocated` (0) and `ambiguous` (more than 1). An `invalid_response`, a timeout or a `provider_error` makes the case `failed` with the reason. Such a case has no labels and still costs what the ledger says.
  - A case the stop reached while it was running is `failed` with reason `provider_error`. The next case is `notSent`. The report names the cap through `stoppedBy`.
  - It never throws on a provider failure. It returns the ledger, the per-case results, the latencies and the retry and timeout counts.
- **Report builders.** `buildReport(run, meta) → LiveReport`, `reportJson(report)`, `reportMarkdown(report)`. Both files come from the same object. `main` writes them to `evals/reports/` in a live run and to `evals/out/` in replay (R19.13).
- **`main`.** Parses `--max-usd` (default 1), `--replay` and `--out`. It refuses before the first attempt when `--max-usd` is above 1 or not a positive number (R20.2, R20.3), and when `LLM_PROVIDER` is not `anthropic` (R19.16). It reads `ANTHROPIC_API_KEY` and `LLM_MODEL` and never prints them. It exits non-zero when `invented > 0` (R19.11), when a gate on the report fails, or when it refuses.
- **`evals/test/live-cap.test.ts`.** The P-LLM-2 property test, plus example tests for the refusals, the not-sent accounting, the retry check, and the report holding no key (see Testing Strategy below).

### Report JSON shape

`evals/reports/llm-live.json`. The field names are the contract for M4-01, M4-02 and M3-12.

```
{
  "schemaVersion": 1,
  "mode": "live" | "replay",
  "date": "<ISO 8601 date of the run>",
  "provider": "anthropic",
  "model": "<LLM_MODEL>",
  "promptVersion": "labeller-v1",
  "sources": { "recorded": <n run>, "handLabelled": <n run>,
               "handLabelledNote": "<why none ran, or null>" },
  "bedrock": { "status": "not run", "reason": "<R19.15 reason>" },
  "spendCap": { "maxUsd": <n>, "batchTokenCap": <n>, "stoppedBy": null | "spend_cap" | "batch_token_cap" },
  "costUsd": <n>,                      // sum of ledger spend, <= maxUsd
  "inputTokens": <n>, "outputTokens": <n>,
  "latencyMs": { "p50": <n>, "p95": <n> },
  "timeouts": <n>, "retries": <n>,
  "invented": <n>,                     // Invented_Count, must be 0
  "totals": { "cases": <n>, "sent": <n>, "notSent": <n>, "failed": <n>,
              "located": <n>, "notLocated": <n>, "ambiguous": <n>, "unavailable": <n> },
  "cases": [ { "id", "source", "status": "ok" | "failed" | "not_sent" | "unavailable",
               "reason": null | "<failure or cap name>",
               "located": <n>, "notLocated": <n>, "ambiguous": <n>, "invented": <n>,
               "inputTokens": <n>, "outputTokens": <n>, "costUsd": <n>, "latencyMs": <n>,
               "agreement": null | { "fields": <n compared>, "same": <n>, "pct": <n> },
               "requestId": null | "<request-id header>" } ],
  "notSent": [ "<case id>", ... ],
  "drift": [ { "id", "recorded": [ { "element", "substring" } ],
               "live": [ { "element", "substring" } ],
               "decision": "refresh" | "keep", "why": "<rule outcome>" } ]
}
```

Rules for the shape:
- A case with status `not_sent` or `unavailable` has zero `located`, `notLocated` and `ambiguous`. It is not counted in those totals (R20.11).
- `agreement` is set only for a Recorded_Case. It compares the live labels and the recorded labels per element: a field is the same when both runs give the same element with the same substring (R19.7).
- `requestId` is the only provider header value stored (R19.23). The report holds no key, no response body and no address text beyond the synthetic case lines the report already names by id only. The Markdown lists case ids, not lines.
- `p50` and `p95` use the nearest-rank method over the latencies of sent cases.
- `costUsd` is computed from token counts and `PRICES` (R19.8), not read from any provider figure.

`evals/reports/llm-live.md` renders the same object: a header (date, model, prompt version, sources, mode), the spend and cap lines, the totals, a drift table with the decision per case, the not-sent list and the Bedrock line.

### Drift decision rule

A case is a Drift_Case when its live labels are not equal to the recorded labels for the same request. Equal means the same multiset of (element, substring) pairs. Only Recorded_Cases can drift.

For each Drift_Case, in order:

1. If the live response fails P-LLM-1 (an invented value, or a response that is not schema-valid), the decision is **keep**. The recording in `v1` stays, and the case is logged to BL-01 as a regression (R19.19).
2. Else let `liveUnique` and `recordedUnique` be the counts of labels located exactly once in the NFC input for the live and the recorded response. If `liveUnique < recordedUnique`, the decision is **keep** and the case is logged to BL-01 (R19.19).
3. Else (`liveUnique ≥ recordedUnique` and P-LLM-1 holds) the decision is **refresh** (R19.18).

A refresh is made by running the Recorder for the case. The Recorder writes the new fixture to `packages/llm/fixtures/v2/` and does not touch `v1` (R19.20). The `run` mode of `packages/llm/scripts/llm-record.ts` currently writes to `fixtures/v1/`. The ticket needs a `v2` target, so a small change to the Recorder (an output directory option, `fixtures/v2/` for this use, and a run limited to the named cases) belongs to M3-11. Its own $0.10 stop stays. The M3-11 spend for refreshes counts against the same $1 ticket budget as the live run, and the tasks record the total.

After refresh recordings exist, the CI eval is pointed at `v2` only when the CI eval passes on `v2`. If it fails, the CI eval keeps reading `v1` (R19.21, R19.22). `v2` holds only the refreshed cases. A case with no `v2` file falls back to its `v1` recording, so the CI set stays at 50 cases. The report's `drift` list holds every drift case with its decision (R19.17).

### Cost-bound argument

The runner must not start an attempt that could take the total past the cap, and it cannot know an attempt's cost before the provider answers. It therefore uses an upper bound on the cost of one attempt and checks `spent + bound ≤ cap` first.

- **Output.** A request sets `max_tokens = MAX_TOKENS` (1024). The provider cannot bill more output tokens than that. So the output cost is at most `MAX_TOKENS × price.output`.
- **Input.** A token covers at least one byte of the UTF-8 text it came from, so the number of tokens of a text is at most its byte count. The request body is JSON. Its serialised UTF-8 length is therefore an upper limit on the input tokens that the system prompt, the user message and the schema add. The provider also adds a few framing tokens for roles and the structured-output format. The bound adds a fixed 64 tokens for these (R20.4). It is a margin, not a measured figure.
- **Bound.** `bound = ((bytes + 64) × price.input + MAX_TOKENS × price.output) / 1,000,000`. The inputs are the request body, the constants and `PRICES`. The same function gives the token share for the batch cap.
- **Why it is safe to add to the spend.** The spend only grows by the billed cost of a response, or by the bound when there is no usage (R20.7, R20.8). The billed cost of an attempt is at most its bound, so `spent` after any attempt never exceeds the `spent + bound` that the runner had checked before it. If the cap check passes before every attempt, then `spent ≤ cap` after every attempt, and so at the end of the run (R20.12).
- **What this relies on.** The 64-token margin and "a token is at least one byte" are assumptions about the provider. The runner checks the first: when a response reports `usage.input_tokens` greater than `bytes + 64`, the runner stops (`stoppedBy: "bound_violated"`), records the case and reports it. The bound is then wrong and the run does not continue. This is a check on the margin, not a guarantee that the provider bills the same way tomorrow.
- **Size.** For the v1 prompt the bound is a small fraction of a cent per attempt (about 1,200 input tokens and a 1,024-token output ceiling at $0.10 and $0.50 per million tokens give about $0.0006). The recorded run of 50 calls cost $0.006548. The bound is high because it assumes full output on every call, so a run stops earlier than the real spend would require only when the cap is close.

## Correctness Properties (M3-11)

These properties are added to the four above. They use the same style and the same domain arbitraries. The ticket gives the IDs P-LLM-1 and P-LLM-2, and they are kept verbatim.

### Property 5: P-LLM-1 no value outside the input: every labelled value is a located substring

**Validates: Requirements 19.4, 19.5, 19.6, 19.11, 2.1, 2.2, 3.1, 3.2**

FOR ALL record lines and FOR ALL live responses (recorded, generated or constructed), THE Live_Eval SHALL satisfy: each label's substring, after NFC normalisation, is counted `located` when it occurs exactly once in the NFC input lines, `not_located` when it occurs 0 times and `ambiguous` when it occurs more than once. A label counted `not_located` or `ambiguous` yields no value. Every accepted value is the NFC input slice at its span offsets. The provenance checker `inventedFields` over the fields the pipeline builds from the response finds 0, so the Invented_Count of the run is 0.

- Test: `evals/test/live-cap.test.ts`, name `P-LLM-1 no value outside the input: every labelled value is a located substring`. Responses are generated as unique substrings of the input, repeated tokens, absent strings, paraphrases, NFD variants and elements outside `LLM_ELEMENTS`, with the arbitraries described under Correctness Properties above. `numRuns` is at least 200; the ticket gives no number, and this spec follows P-LLM-2.
- This property restates P1 and P2 at the live runner's boundary. P1 and P2 prove `locateLabels` and the Proposal constructor. P-LLM-1 proves that `runLive` counts through them and does not add a path around them.
- Planted bug: the runner counts a label as located when its substring occurs once or more (`indexOf` without a count), so a repeated token is accepted. The task that adds the property records the counterexample and seed.

### Property 6: P-LLM-2 the live run stops before its spend exceeds the configured cap

**Validates: Requirements 20.4, 20.5, 20.6, 20.7, 20.8, 20.9, 20.10, 20.11, 20.12, 20.13, 20.14**

FOR ALL sequences of fixture responses (each with its usage, or none, or a failure) and FOR ALL caps, THE Live_Eval SHALL satisfy: the spent amount at the end of the run is less than or equal to the cap, and the runner never starts an Attempt whose Attempt_Bound added to the spent amount before it would pass the cap. Every case after the stop is `not_sent`, and it is not counted as located, not located or ambiguous.

- Test: `evals/test/live-cap.test.ts`, name `P-LLM-2 the live run stops before its spend exceeds the configured cap`. A fixture client returns generated responses with usage, responses with no usage, timeouts and HTTP errors. A recording client logs, before each `create`, the spent amount and the bound; the test asserts `spent + bound ≤ cap` at every logged attempt and `spent ≤ cap` at the end. The caps range from below one attempt's bound to above the whole run. Retries are in the sequence, so the check covers them. `numRuns: 200`.
- Planted bug: the cap check runs once per case instead of once per attempt, so a retry can pass the cap. A second planted bug drops the bound for an attempt with no usage. The task records the counterexample and seed of the first, since the ticket's property is the per-attempt stop.

The two properties are exercised by fast-check tests. The Live_Report shape, the refusals of `main` and the drift rule are exercised by example tests, listed next.

### Testing Strategy (M3-11)

- **Property tests.** P-LLM-1 and P-LLM-2 as above, both in `evals/test/live-cap.test.ts`, one test each.
- **Example tests** in the same file or beside it:
  - `--max-usd` above 1, zero, negative and not a number are refused before any attempt (R20.2, R20.3). No `--max-usd` gives a cap of 1 (R20.1).
  - A tiny cap (smaller than one case's bound) sends nothing and puts every case in `notSent`, with the report naming the cap (R20.10, AC 3 of the ticket).
  - A batch token cap smaller than the run stops it with `stoppedBy: "batch_token_cap"` (R20.9).
  - A retry (a 5xx then a success) is checked and counted as two attempts (R20.6).
  - `LLM_PROVIDER=bedrock` stops before the first attempt with the R12.5 message (R19.16). No Bedrock call is made (R19.15).
  - `--replay` answers from the recordings with the network guard installed, writes only under `evals/out/`, and a request with no recording is `unavailable` (R19.12 to R19.14).
  - The drift rule: an invented value gives `keep`, fewer unique labels gives `keep`, equal or more gives `refresh`. `v1` files are byte-identical after a run (R19.18 to R19.20).
  - The serialised report holds no string that looks like an API key and no header value other than `request-id` (R19.23).
- **Gate.** `npx vitest run evals/test/live-cap.test.ts`, then `npm run eval:live -- --max-usd 1`, then a check that `invented` is 0 and `costUsd` is at most 1, then `npm run eval` (M2-25) and `gitleaks`, as in the ticket's Validation Gate.
- **No test calls the provider.** Only `npm run eval:live` without `--replay` and the Recorder do. Both run by hand with the owner's key.

### Open points (M3-11)

- The ticket says the live run adds the hand-labelled records only if M3-06 has landed. `evals/hand-labelled/v1/gold.jsonl` exists in the tree. If the file is empty or missing at run time, the report states that only the Recorded_Cases ran (R19.10).
- The 64-token framing margin is an assumption. The `bound_violated` stop in the cost-bound argument is the check on it. If the first live run triggers it, raise the margin in a follow-up and re-run. Do not widen it silently.
- The Recorder change for a `v2` output directory touches `packages/llm/scripts/llm-record.ts`, which is not a hot file. It is the only edit this ticket makes outside `evals/` and the spec, apart from the CI eval's choice of fixture directory.

### As-built notes (M3-11)

Claude Code built task 11 from this section. Where the code differs, the code and this note are the contract:

- **Report field names.** `evals/reports/llm-live.json` as built: `schemaVersion`, `mode`, `date`, `provider`, `model`, `promptVersion`, `price {inputPerMTok, outputPerMTok}`, `caps {maxUsd, batchTokenCap}`, `set {recorded, handLabelled, handLabelledNote, run}`, `invented`, `labels {located, notLocated, ambiguous}`, `agreement {count, of, pct}`, `inputTokens`, `outputTokens`, `costUsd`, `costPerRecordUsd`, `latencyMs {p50, p95}`, `attempts`, `timeouts`, `retries`, `outcomes {ok|timeout|provider_error|invalid_response|not_sent: n}`, `stopped` (`null | "cap.usd" | "cap.batch_tokens" | "bound_violated"`), `bedrock` (one string), `notSent [id]`, `drift [{id, agreement, decision, recorded, live}]`, `cases [{id, source: "v1-recording" | "hand-labelled", outcome, labels, counts {located, notLocated, ambiguous}, invented [element#index], agreement, drift, decision, attempts, inputTokens, outputTokens, costUsd, latencyMs}]`. The gate reads `invented` and `costUsd` at the top level. No `requestId` is stored: the report needs none, so no header value is kept at all.
- **Reserve first.** `cappedClient` adds the attempt's bound to the ledger *before* the call and replaces it with the billed cost when usage comes back. The design above adds the bound after a failed attempt; reserving first gives the same totals and also covers a late answer to an attempt the labeller already timed out.
- **`bound_violated`.** A response whose billed input or output tokens exceed the bound stops the run (`stopped: "bound_violated"`).
- **Replay.** `--replay` runs the 50 recorded cases only; the hand-labelled cases have no recording, so they are listed in `set.handLabelled` with the note "not run in replay" rather than counted `unavailable`.
- **Drift rule.** `refresh` needs P-LLM-1 to hold *and* every live label located exactly once (no not-located or ambiguous label) *and* `liveUnique ≥ recordedUnique`; otherwise `keep`. A schema-invalid live answer to a recorded case is drift with `keep`.
- **v2 layering.** `loadRecordings` reads each v1 file name from `fixtures/v2/` when it exists there, else from v1. It was switched on after `npm run eval` passed with the three refreshed recordings.
- **Reviewed drift decisions.** The runner's rule is a location rule. The decision in the report was reviewed against the synthetic gold (`data/demo/gold.jsonl`): a refresh needs the live answer to be better or equal there. The report keeps both columns (`rule`, `decision`).
- **The batch token cap's value is not reported.** It comes from `.env`, so a live report names the key (`LLM_BATCH_TOKEN_CAP`).
- The planted-bug notes of 11.3 and 11.4 were not recorded.
