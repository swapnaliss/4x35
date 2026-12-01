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
