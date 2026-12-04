# Kiro usage log

One entry per Kiro action, appended by every ticket that uses Kiro (CLAUDE.md: "log Kiro use"). M4-02 builds the
submission write-up from this file. Credits are read with `kiro-cli chat --no-interactive --trust-workspace "/usage"`
before and after each action. That read costs no credits. The balance has 2 decimals and can lag by one session.

## Spec task log

Appended by the `spec-task-done` hook (M3-05): `.kiro/hooks/spec-task-done.json` fires on Kiro's `PostTaskExec` and
runs `node scripts/kiro/log-usage.mjs --event-stdin`, which inserts one row per successfully completed spec task. A
repeated (spec, task) pair is a no-op. The hook cannot see credits: the session's row in the ticket tables below
carries them. Manual entries are only for Kiro work the hook cannot see.

| Date | Spec | Task | Title | Outcome |
|---|---|---|---|---|
| 2026-12-01 | kiro-automation | 7.1 | Run `node --test scripts/kiro/test/` and fix any failure | done |

## Kiro actions by ticket

Columns: date · ticket · surface · what ran · Kiro version · credits used · balance after (`kiroween26` pool of 4,000).

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-24 | M0-02 | Spec | `--mode spec` created `postcode-shape` in a scratch workspace: EARS `requirements.md`, `design.md`, `tasks.md` (3 tasks), with Kiro's refinement sub-agent | CLI 3.5.0 | 4.42 | 4.58 |
| 2026-11-24 | M0-02 | Spec + PBT | Ran all 3 spec tasks. Kiro wrote example tests and 2 fast-check property tests (idempotence, normalisation invariance) under vitest 5.1.0 and marked the tasks `[x]` | CLI 3.5.0 | 2.09 | 6.67 |
| 2026-11-24 | M0-02 | Steering, MCP settings, Hooks | One session: `inclusion: always` steering in context; workspace `.kiro/settings/mcp.json` stdio server called with a `${VAR}` env reference; `SessionStart` and `Stop` hooks fired | CLI 3.5.0 | 0.86 | 7.53 |
| 2026-11-24 | M0-02 | Hooks, Steering | Agent edit with its write tool: the `PostFileSave` hook ran vitest (exit 0, 18 tests); `fileMatch` steering loaded after a `src/**/*.ts` read | CLI 3.5.0 | 0.30 | 7.83 |
| 2026-11-24 | M0-02 | Hooks, Steering, Custom agent, Power | 4 sessions: hook event JSON on stdin captured; `/manual-guide` loaded manual steering; the `spike-reader` Markdown agent with `tools: ["read"]` read a file and could not write one; a local-path power (`plugin.json` + `mcp.json` + skill) activated by keyword | CLI 3.5.0 | 0.34 | 8.17 |
| 2026-11-24 | M0-02 | Spec + PBT | Re-ran spec task 3 with a deliberate bug: Kiro reported the counterexample, seed and shrink, and set the task back to `[-]` | CLI 3.5.0 | 1.30 | 9.47 |
| 2026-11-24 | M0-02 | Crew | Kiro Crew 0.15.0 gateway (source install) loaded the `hello-4x35` app; fixtures recorded in `fixtures/kiro-crew/`. Crew's own LLM path was not used | Crew 0.15.0 | 0 | 9.47 |

**M0-02 total: 9.31 credits** (0.16 → 9.47).

### M0-10 · steering and capability index

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-24 | M0-10 | Steering | One headless session (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace`) authored all seven steering files from `PROJECT.md`, `CLAUDE.md`, ADRs 0001/0007/0008/0009/0014/0019 and `docs/engineering-standards.md`: `product.md`, `tech.md`, `structure.md`, `iso20022-addresses.md`, `never-invent.md`, `engineering-standards.md`, `specs.md` | CLI 3.5.0 | 1.79 | 11.26 |
| 2026-11-24 | M0-10 | Steering | Load check: before any tool call Kiro listed the six `inclusion: always` steering files in its context (`tech`, `structure`, `specs`, `product`, `never-invent`, `engineering-standards`); `iso20022-addresses` (`inclusion: fileMatch` on `packages/core/**`, `packages/rulepacks/**`) appeared only after it read `packages/core/package.json` | CLI 3.5.0 | 0.26 | 11.52 |

Per steering file (all from the one authoring session above; the balance is read per session, so credits are not
split per file):

| Steering file | Inclusion | Authored in Kiro | Review edits (Claude Code, against the sources) |
|---|---|---|---|
| `product.md` | always | yes | none |
| `tech.md` | always | yes | removed one rule no source states ("do not bump a version without a ticket") |
| `structure.md` | always | yes | named the tickets that create `packages/formats` (M2-01) and `packages/synth` (M2-24) |
| `iso20022-addresses.md` | fileMatch `packages/core/**`, `packages/rulepacks/**` | yes | none |
| `never-invent.md` | always | yes | completed the ADR 0007 pipeline order and named the datasets |
| `engineering-standards.md` | always | yes | none |
| `specs.md` | always | yes | added the 16-character limit to the boundary lengths and the headless spec command and its two pitfalls from M0-02 |

`.kiro/specs/README.md` (the capability index) was generated from the tickets by a script and checked by hand; no
Kiro credits. **M0-10 total: 2.05 credits** (9.47 → 11.52; the pool is shared, so a concurrent worker's session could fall in a reading).

### M1-01 · domain-core spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-26 | M1-01 | Spec | `--mode spec` created `.kiro/specs/domain-core/` from the ticket, ADRs 0001/0008, architecture §2 and the steering: EARS `requirements.md` (R1–R9), `design.md` with P1–P8 (`P-never-invent` … `P-record-transitions`) and one planted bug per property, `tasks.md` (19 tasks, dependency graph), `.config.kiro`. Kiro's refinement pass removed criteria the ticket does not state | CLI 3.5.0 | 13.79 | 25.31 |
| 2026-11-26 | M1-01 | Spec (checkpoint) | Task 19 checkpoint: Kiro ran the core tests (`FC_NUM_RUNS=1000`), typecheck and lint, aligned `design.md`/`tasks.md` with the implemented code, recorded the planted-bug results (seed, runs to failure), and marked tasks 1–17 and 19 `[x]` | CLI 3.5.0 | 8.55 | 33.86 |

Tasks 1–17 were implemented by Claude Code from the spec's task list, in order; Kiro authored the spec and ran
the checkpoint. Review edits to Kiro's spec (Claude Code): Invite/Session/ApiToken dropped from task 7 (not in the
ticket); the active-state set for `→ failed` and the `purgeEligible` purge guard adopted from Kiro's design into the
code; the inferred-from-field chain rule added to `design.md`. **M1-01 total: 22.34 credits** (11.52 → 33.86). The
pool is shared and M1-06 ran Kiro in the same window, so both readings are pool deltas and may include its credits
(BL-01 7183592046).

### M1-06 · design steering

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-26 | M1-06 | Steering | One headless session (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace`) authored `.kiro/steering/design.md` (`inclusion: fileMatch` on `apps/web/**`, `docs/design/**`) from `docs/design/README.md` (written by the `ux-designer` agent), `apps/web/src/styles/tokens.css` and `app.css`: screens built to spec, token-to-utility map, status and provenance vocabularies, copy and i18n rules, accessibility, components to reuse | CLI 3.6.2 | 1.09 | 34.95 |

Review edits (Claude Code, against the sources): none. Kiro flagged two choices of its own, both checked against
`app.css`: the `ring-ring` and `h-row` / `h-row-compact` utility names exist (theme names `--color-ring`, `--spacing-row`),
and the added rule that a new colour becomes a token in both themes first matches the design README. This ticket is
design work, not a capability, so it has no `.kiro/specs/` entry. **M1-06 total: 1.09 credits** (33.86 → 34.95; the pool
is shared with concurrent workers).

### M1-02 · persistence spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-26 | M1-02 | Spec | `--mode spec` created `.kiro/specs/persistence/` from the ticket, architecture §2/§5/§7, ADRs 0003–0006/0023, the core entities and the steering: EARS `requirements.md` (R1–R11), then (resumed session) `design.md` with P1 (`P-entity-roundtrip`) and the trigger, purge and enum-CHECK decisions, `tasks.md` (12 tasks, dependency graph), `.config.kiro`. Kiro's own review tightened the decisions DELETE rule (depth > 1 **and** parent record gone) | CLI 3.6.2 | 11.32 | 46.27 |
| 2026-11-26 | M1-02 | Spec (checkpoint) | Task 12 checkpoint: Kiro ran `db:migrate` ×2, the db integration tests (20, P1 at 200 runs) and unit tests, `drizzle-kit check`, `db:generate` (no changes), typecheck and biome; aligned `design.md`/`tasks.md` with the implemented code (helper names, `0002_immutability.sql`, harness API, `entityGraph`, the planted bug and its seed) and marked tasks 1–10 and 12 `[x]` | CLI 3.6.2 | 5.85 | 52.12 |

Tasks 1–10 were implemented by Claude Code from the spec's task list; Kiro authored the spec and ran the checkpoint;
task 11 (this entry) is Claude Code's. Review edits to Kiro's spec (Claude Code): none to `requirements.md`; the design's
"purge_after only when null" and "`fc.oneof` over eight entities" were replaced by what was built (always overwritten;
one connected entity graph per run), through the checkpoint prompt. **M1-02 total: 17.17 credits** (34.95 → 52.12; the
pool is shared with concurrent workers, BL-01 7183592046).

### M1-04 · jobs spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-26 | M1-04 | Spec | `--mode spec` created `.kiro/specs/jobs/` from the ticket, ADRs 0005/0006 and the persistence spec, with the pg-boss 12.38.2 decisions supplied in the prompt (equal-jitter backoff, `exclusive` policy, `<kind>.dlq`, `fromDrizzle`-style executor, send-only web client): EARS `requirements.md` (R1–R8), `design.md` with P1 `P-chunking-covers-once`, P2 `P-handler-idempotent`, P3 `P-idempotency-key-replay` and one planted bug each, `tasks.md` (12 tasks, dependency graph), `.config.kiro` | CLI 3.6.2 | 10.42 | 62.54 |
| 2026-11-26 | M1-04 | Spec (checkpoint) | Task 12 checkpoint: Kiro ran the core chunk tests (4/4) and the server integration tests `jobs idempotency mode` (21/21) against the local Postgres, recorded the three planted-bug results (seeds 4041/4042/4043), aligned `design.md`/`tasks.md` with the code as built (signatures, `fromDrizzle` executor, dead count from pg-boss state `failed`, P2 at 20 runs) and marked tasks 1–10 and 12 `[x]` | CLI 3.6.2 | 3.16 | 65.70 |

Tasks 1–10 were implemented by Claude Code from the spec's task list; Kiro authored the spec and ran the checkpoint;
task 11 (this entry) is Claude Code's. Review edits to Kiro's spec (Claude Code): `requirements.md` trimmed to the
ticket — R2.5 (job data shape) removed, R1.2/R2.3/R5.2/R5.4/R6.2 reworded to what the ticket states, R7.4–R7.7 (409 in
flight, 5xx not stored, no-workspace pass-through, 24 h-stale replace) moved to design decisions, R7.5 "every POST by
default" added from the ticket's scope; the design's open question on P2's `numRuns` closed (the ticket names none).
**M1-04 total: 13.58 credits** (52.12 → 65.70; the pool is shared with concurrent workers, BL-01 7183592046).

### M1-05 · observability spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-26 | M1-05 | Spec | `--mode spec` created `.kiro/specs/observability/` from the ticket, ADR 0015, architecture §9, the jobs spec and the `job_timings` schema, with the implementation decisions supplied in the prompt (allow-list serializers, AsyncLocalStorage request context, `meta.requestId` in job data, per-attempt outcome rule, dedicated readiness probe pool, `<kind>.dlq` listing from `source_*` columns): EARS `requirements.md` (R1–R9), `design.md` with P1 `P-logs-carry-no-content` plus P2 (request id round trip), P3 (one `job_timings` row per attempt), P4 (serializer allow-list), P5 (dead-letter listing), `tasks.md` (14 tasks, dependency graph), `.config.kiro` | CLI 3.6.2 | 8.12 | 73.82 |
| 2026-11-26 | M1-05 | Spec (checkpoint) | Kiro ran the server integration tests `logging health job-timings` (15/15) and the unit tests (17/17), `tsc` and biome against the local Postgres; aligned `design.md`/`tasks.md` with the code as built (names, readiness checks, redaction as a `formatters.log` walker plus a top-level allow-list, P5 turned into an example check), recorded the four planted bugs (P1 seed 5051, P2 seed 5052, P3 seed 5053, P4 seed 5054), marked tasks 1–11 `[x]`, and left 13–14 open because they were not yet done | CLI 3.6.2 | 4.55 | 78.37 |

Tasks 1–11 were implemented by Claude Code from the spec's task list; Kiro authored the spec and ran the checkpoint;
task 13 (this entry) is Claude Code's. Task 12 (`render.yaml`) stays open: the blueprint is M0-07's (#9, BL-01
7191122349). Review edits to Kiro's spec (Claude Code): R2.1 now includes the `user-agent` header, which the ticket
allows; the glossary's Redactor is "the redaction step of the Logger", not pino's `redact` option (pino's paths cannot
express `*.original*`); P5 (50 runs of real dead letters, each 4 pg-boss attempts with backoff) was not runnable, so
it became an example check. **M1-05 total: 12.67 credits** (65.70 → 78.37; the pool is shared with concurrent
workers, BL-01 7183592046).

### M1-03 · identity spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-27 | M1-03 | Spec | `--mode spec` created `.kiro/specs/identity/` from the ticket, ADR 0013, the persistence/jobs/observability specs and the identity schema, with the implementation decisions supplied in the prompt (repository layer shape, `password_resets` migration, OWASP argon2id parameters, keyed session hash, sliding 12 h / 7 d expiry, HMAC CSRF token, hashed one-time tokens, middleware order, matrix shape, bootstrap behaviour): EARS `requirements.md` (R1–R11), `design.md` with P1 `P-cross-workspace-denied` and P2 `P-csrf-required`, `tasks.md` (11 tasks, dependency graph), `.config.kiro` | CLI 3.6.2 | 8.29 | 86.66 |
| 2026-11-27 | M1-03 | Spec (checkpoint) | Kiro ran `tsc` on the db and server tests, `no-raw-tables`, `repo-scope` (P1, 200 runs) and the server `identity`/`authz-matrix` integration tests against the local Postgres (all green); aligned `design.md` with the code as built (`FOR UPDATE` single use, one matrix-driven `authorize`, CSRF inside `requireSession`, idempotency opt-out of the token routes, `systemRepository`, absolute-cap check, bootstrap `.env` rules), recorded the planted bugs (P1 seed 3032, P2 seed 4242), marked the passing tasks `[x]` and added open sub-tasks 3.8, 3.9, 4.3, 5.5, 6.3, 9.3 for extra checks no test covers yet | CLI 3.6.2 | 14.54 | 101.20 |

Tasks were implemented by Claude Code from the spec's task list; Kiro authored the spec and ran the checkpoint; the
`docs/kiro-usage.md` task (this entry) is Claude Code's. Review edits to Kiro's spec (Claude Code): none to
`requirements.md` (R1–R11 diffed against the ticket's scope and AC: nothing invented). Three design choices Kiro
added beyond the prompt were kept as design decisions, not requirements: 409 when demoting a workspace's last owner,
an advisory lock in `bootstrap:admin`, and owners passing reviewer routes. Kiro's new sub-tasks (extra edge-case tests beyond the ticket's AC) stay open for a later pass. **M1-03 total: 22.83 credits**
(78.37 → 101.20; the pool is shared with concurrent workers, BL-01 7183592046).

### M1-07 · ingest, health-report and export specs (thin slice)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-29 | M1-07 | Spec | One `--mode spec` session created `.kiro/specs/ingest/`, `.kiro/specs/health-report/` and `.kiro/specs/export/` (each `requirements.md` in EARS, `design.md`, `tasks.md`, `.config.kiro`, marked "Thin slice (M1-07). Extended by M2") from the ticket, architecture §2, ADRs 0003/0006/0008/0013 and the jobs/identity/domain-core specs, with the implementation decisions supplied in the prompt (upload transaction with `ON CONFLICT DO NOTHING` on `batches_dedup_key` and in-transaction enqueue of the `BatchUploaded` parse job, header detection, alpha-2-only `Ctry` because `Ctry` holds two characters, row-locked idempotent structuring, `core-minimal@0.1.0` checks, status 404 on another workspace's batch, two export artefacts and `escapeCell`): properties `P-upload-dedup`, `P-country-span-only`, `P-original-bytes-unchanged`, `P-escape-cell-safe` | CLI 3.7.1 | 10.75 | 111.95 |

The tasks were implemented by Claude Code from the specs' task lists; Kiro authored the specs. Review edits to Kiro's
specs (Claude Code): ingest R1.3 answers 400 (not 422) for an invalid `form`, as the API's schema errors do; the
`ingest` header line names the extending tickets (M2-01, M2-05, M2-10) as the prompt asked. **M1-07 total: 10.75
credits** (101.20 → 111.95; the pool is shared with concurrent workers, BL-01 7183592046).

### M2-06 · rule-packs spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-29 | M2-06 | Spec | `--mode spec` created `.kiro/specs/rule-packs/` from the ticket, ADR 0009 and the address steering, with the design decisions supplied in the prompt (core `EvaluablePack`/`ResolvedRule`, `RuleAddress`, `when` semantics, `place` outcomes, the XSD-verified element map, loader error codes, wording guard): EARS `requirements.md` (R1–R9), `design.md` with P1–P5 = `P-RULE-1`..`P-RULE-5` and one planted bug each, `tasks.md` with a dependency graph, `.config.kiro` | CLI 3.7.1 | 12.29 | 124.24 |
| 2026-11-29 | M2-06 | Spec (checkpoint) | Tried a checkpoint to align `design.md`/`tasks.md` with the code as built. Kiro failed before starting (`ModelRegistryUnavailableError`, a server error, while api.github.com was also unreachable), so no credits were used and the alignment below was done by hand | CLI 3.7.1 | 0 | 124.24 |

Claude Code implemented the code and tests from the spec's tasks. Kiro wrote the spec. Claude Code reviewed it and made these edits:
- `requirements.md` R5.6 now says the `max-length` check reports the over-length finding. Kiro had written that the Evaluator returns `length.exceeded`, but that is the placer's code. Nothing else was invented: R1–R9 were diffed against the ticket's scope and AC.
- `design.md` was aligned by hand after the failed checkpoint:
  - The properties live in `packages/rulepacks/test/rules.property.test.ts`, because they run over the loaded test packs.
  - Sources gained an `id`, which is what `sourceRef` names.
  - The cycle test uses an in-memory reader.
  - The planted-bug seeds 6101–6105 are recorded.

**M2-06 total: 12.29 credits** (111.95 → 124.24; the pool is shared with concurrent workers, BL-01 7183592046).

### M2-01 · ingest-csv spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-29 | M2-01 | Spec | `--mode spec` created `.kiro/specs/ingest-csv/` from the ticket, ADRs 0001/0011 and the thin-slice `ingest` spec, with the implementation decisions supplied in the prompt (lossless-only encoding candidates, UTF-8 first, ISO-8859-1 vs Windows-1252 by bytes 0x80–0x9F, chardet ranking with a 10-point margin for Shift_JIS vs Latin, quote/EOL/delimiter rules and their ambiguity findings, papaparse step mode with `meta.cursor` byte ranges, byte-splice writer with `escapeCell`, 422 + `failed` batch on rejection): EARS `requirements.md` (R1–R15), `design.md` with P1 `P-CSV-1`, P2 `P-CSV-2`, P3 `P-CSV-3`, `tasks.md` (13 tasks, dependency graph), `.config.kiro`; each file says `ingest-csv` extends the parent `ingest` spec | CLI 3.7.1 | 10.62 | 134.86 |
| 2026-11-29 | M2-03 | Spec | Kiro IDE spec session (orchestrator, not `kiro-cli`) wrote `design.md` and `tasks.md` for `.kiro/specs/ingest-pain001/` after `requirements.md` (R1–R15): P1 `P-XML-1`, P2 `P-XML-2`, P3 `P-XML-3`, P4 `P-XML-4`, SAX parser comparison (`sax` 1.6.1 chosen as built; BlueOak-1.0.0 licence flagged as open finding, task 2.2), 13 tasks with dependency graph; planted-bug table left to be recorded when the property tasks run | not read | not read | not read |
| 2026-11-30 | M2-03 | Spec tasks | Resumed run executed tasks 2–13 of `.kiro/specs/ingest-pain001/tasks.md` in order and ticked them in the spec: licence decision for task 2.2 recorded in `design.md` (BlueOak-1.0.0 is OSI-approved, `sax` 1.6.1 kept), planted-bug table filled (4 wrong implementations, seed 20261130, each failing its property on run 1), test configuration updated to the as-built single property file. No Kiro session in this run (task 1.1 `validate_spec_format` left open for the next one) | none | 0 | not read |

The tasks were implemented by Claude Code from the spec's task list; Kiro authored the spec. Review edits to Kiro's
spec (Claude Code): R14.2 ("usable by `apps/mcp`") removed, the ticket does not ask for it; R15.2 now records the
planted bugs in `design.md` rather than in this log; `tasks.md` paths aligned with the ticket's deliverables (tests
beside the codec in `src/csv/`, one `csv.property.test.ts`, arbitraries in `src/csv/test-support.ts`) and the planted
bugs as built (seeds 2011–2013, table in `design.md`). The P3 planted bug was changed once: a stateful delimiter tie-break stopped being caught after the generator gained limit-length cells, so it became a shared `/g` regex state leak. **M2-01 total: 10.62 credits** (124.24 → 134.86; the pool is
shared with the concurrent M2-06, BL-01 7183592046).

### M1-08 · security-baseline spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-29 | M1-08 | Spec (failed) | Three `--mode spec` (v3) attempts failed before starting (`ModelRegistryUnavailableError`, a server error; `--list-models` answered `dispatch failure`), so no credits were used | CLI 3.7.1 | 0 | 134.86 |
| 2026-11-29 | M1-08 | Spec | One headless session on the V2 engine (`kiro-cli chat --v2 --no-interactive --trust-all-tools --trust-workspace`; spec mode is v3-only and v3 was down) created `.kiro/specs/security-baseline/` from the ticket, architecture §5/§8, the steering and the ingest/export/identity/observability specs, with the implementation decisions supplied in the prompt (pure byte guard and its codes, `rows.limit`, worker limits from M0-09, Postgres fixed-window buckets with one atomic upsert and fail-closed 503, daily row quota, `recordAudit` with nullable audit scope in migration 0004, owner dead-letters route, writer lint test, headers): EARS `requirements.md` (R1–R14), `design.md` with P1 `P-escape-cell-safe`, P2 `P-audit-hash-stable`, P3 `P-rate-limit-bound` (one planted bug each), `tasks.md` (17 tasks, 6 waves), `.config.kiro` | CLI 3.7.1 | 5.34 | 140.20 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec. Review edits to Kiro's spec
(Claude Code): R1–R14 diffed against the ticket's scope and AC (nothing invented). Kiro's choice of 100 runs for
`P-rate-limit-bound` (a database property; the ticket gives no number) was kept. The migration became `0005` after
M2-01's `0004_batch_file_name` landed first, and its `csv.too_many_rows` reason became `rows.limit` (M1-08 AC 3). **M1-08 total: 5.34 credits** (134.86 → 140.20; the pool is
shared with concurrent workers, BL-01 7183592046).

### M2-07 · rule-packs spec, CBPR+ generic pack section

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-30 | M2-07 | Spec | `--mode spec` updated `.kiro/specs/rule-packs/` from the ticket, with the decisions in the prompt: the 15 rules with check, params, form, severity and source; the `when.form` condition and `formOf`; `town-is-postcode` `compareWith`; charset verification from two public captures; the fixture format; the copied-text guard; the date test. It appended a "CBPR+ generic pack" section to each file. `requirements.md`: R10.1–R10.29 (EARS, one per rule with its source id) and four glossary terms. `design.md`: Decisions 1–8, a severity table, P6 = `P-PACK-1` and P7 = `P-PACK-2` with a planted bug each. `tasks.md`: tasks 30–41 and waves 20–26 | CLI 3.7.1 | 9.13 | 160.22 |

Claude Code implemented the tasks and reviewed Kiro's spec against the ticket. The review edits are in
`design.md`, "As-built notes (M2-07)":
- `placeholder-postcode-hk` was merged into `placeholder-value` (R10.13 reworded), because one check flags every punctuation-only value and two rules double-reported `-`.
- P6 coverage uses the forms the pack declares, not all three.
- No new arbitraries were added.
- The planted-bug results are recorded there.
- Kiro's change to the first sentence of `tasks.md` Status was kept and dated.

**M2-07 total: 9.13 credits** (151.09 → 160.22; the pool is shared with concurrent workers, BL-01 7183592046).

### M2-04 · ingest-mt101 spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-30 | M2-04 | Spec | `--mode spec` created `.kiro/specs/ingest-mt101/` from the ticket, the sibling `ingest-csv` spec, core's `swift-x` charset, `RecordLocationSchema` and `ELEMENTS`, with the implementation decisions supplied in the prompt (latin1 byte view with UTF-8 line decoding, CRLF/LF per file, `mt101.decode_error` / `mt101.malformed` → 422 + `failed` batch, the `mt` location `{message, txIndex, tag, option, byteStart, byteEnd}`, parties 50F/50H → debtor and 59/59F → creditor, F lines kept with their codes, the `2/`/`3/` render order, 33-character values and 4 coded lines → `mt101.value_too_long`, `ingest.parse-mt101` and the worker entry, `.txt` sniffing): EARS `requirements.md` (R1–R10), `design.md` with P1 `P-MT-1`, P2 `P-MT-2`, P3 `P-MT-3` and a planted-bug table, `tasks.md` (11 tasks, 15 waves), `.config.kiro`; each file says `ingest-mt101` is a child of `ingest` | CLI 3.7.1 | 5.87 | 155.10 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec. Review edits to Kiro's spec
(Claude Code): R1–R10 diffed against the ticket's scope and AC (nothing invented beyond the supplied decisions). R1.6
now reads "the file is not valid UTF-8" (the file is decoded once); R7.6 records the planted bugs in `design.md`, not in
this log; `design.md` interfaces and steps aligned with the code as built (`renderField50F` takes the verbatim first
line, `renderField`/`spliceFields` for re-emitting, `partyIdentifier`, `mt101.town_country_required`, the charset
helpers on core's `CHARSETS`); the P1 planted bug became "the splice swallows the EOL after the field", and P3 gained
"every given value stands whole on some line" so that its planted bug (values cut to 33 characters) is caught (seeds
2041–2043, table in `design.md`); tasks marked `[x]` after the gate passed. **M2-04 total: 5.87 credits** (149.23 →
155.10; the pool is shared with concurrent workers, BL-01 7183592046).

### M2-23 · retention spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-30 | M2-23 | Spec | `--mode spec` created `.kiro/specs/retention/` from the ticket, ADR 0023, architecture §2/§5, migrations 0002/0005 and the persistence, jobs and security-baseline specs. The prompt supplied the implementation decisions: tombstone rather than delete, with 0006 relaxing `batches_original_frozen` and making `batches_dedup_key` partial; a `system` audit actor kind; delete order with the decisions cascade; `retention.sweep` (daily at 03:00 UTC) enqueueing one `retention.purge-batch` per batch; `llm_cache` pruned when it exists; the `fourx35_app` role and `APP_DATABASE_URL` (owner decision on BL-01 7189226901). Output: EARS `requirements.md` (R1–R10), `design.md` with P1/P2/P3 = T1/T2/T3 and a planted bug each, `tasks.md` (13 tasks, 7 waves), `.config.kiro` | CLI 3.7.1 | 34.67 | 194.89 |

Claude Code implemented the code and tests; Kiro wrote the spec. It saw the ticket's work in progress in the worktree and left it alone.

Review edits to Kiro's spec (Claude Code):
- MODE `server` → `web` in R6.3 and the glossary, since the `Mode` enum has no `server`.
- The tasks' planted-bug records were filled in from the test run (seeds 2301–2306).
- A `design.md` "As-built notes (M2-23)" section covers the differences: one `purge-job.ts` module at the ticket's path; the repository split into `retentionScan` and `retentionPurge`; pgboss grants inside `startBoss`; no separate unit tests for tasks 9–11; and AC 2 run with one clock per scenario.
- Kiro's additions were kept: the purge re-checks eligibility under the row lock, and a second live batch with the same key is still deduplicated. Both are tested in `purge.test.ts`.
- Tasks were ticked after the gate passed.

**M2-23 total: 34.67 credits** (160.22 → 194.89). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-02 · ingest-xlsx spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-30 | M2-02 | Spec | `--mode spec` (`--no-interactive --trust-all-tools --trust-workspace`) created `.kiro/specs/ingest-xlsx/` from the ticket, ADR 0011, the sibling `ingest-csv`/`ingest-mt101` specs, the security-baseline spec, `ParsedTable`/`extractRecords`, the guard, `RecordLocationSchema` and the ingest glue. The prompt supplied the implementation decisions: SheetJS 0.20.3 from the cdn tarball and only `src/xlsx/` importing it, the `parseXlsx`/`XlsxTable` shape with sheet row numbers, the header-row and default-sheet rules, `writeXlsx` appending `escapeCell` text cells and always re-writing, the chromium-i18n leading-zero rule stored in `location.findings`, `classifyWorkbook` with the guard's ZIP checks first and 415 URN problem types per refused format, the `FORMATS` row, worker entry and `ingest.parse-xlsx` job, and the fixture builder. Output: EARS `requirements.md` (R1–R14), `design.md` with P1 `P-XLSX-1`, P2 `P-XLSX-2`, P3 `P-XLSX-3` and a planted-bug table, `tasks.md` (16 tasks, 18 waves), `.config.kiro`; each file says `ingest-xlsx` is a child of `ingest` | CLI 3.7.1 | ≤ 34.67 (pool delta shared with M2-23) | 194.89 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec. Kiro ran while the codec was being
written, so it read some files in progress and called the `ZipEntry` change "uncommitted, owned by security-baseline".
Review edits to Kiro's spec (Claude Code):
- R1–R14 were diffed against the ticket's scope and AC; nothing was invented beyond the decisions supplied.
- The planted-bug table was filled in with the bugs and results as built: dropped formula text (P1), new columns over the last used column (P2) and raw new values (P3), each caught at seed 20261202.
- The `ZipEntry` note was corrected: M2-02 added the fields (additive).
- An "As-built notes (M2-02)" section was added to `design.md`. It covers the SheetJS read and write options (`cellDates: false`, shared strings), the `_xHHHH_`/CR encoding and the CRLF fold that the generator found, the dense-row fill, the General-number text rule, the stored-width loop, the per-country leading-zero rule (23 countries re-derived from the snapshot by a test), the refusal routing, and the test files as built (one property file instead of three).
- Tasks were marked `[x]` after the gate passed.

**M2-02 total: within 34.67 credits** (160.22 → 194.89). This is the same pool window M2-23 logged: both specs ran at the same time, so the 34.67 covers both tickets and the split is unknown (BL-01 7183592046).

### M2-10 · structuring-core spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-11-30 | M2-10 | Spec | Two headless `--mode spec` turns (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`, the second with `--resume`) created `.kiro/specs/structuring-core/` from the ticket, ADRs 0007/0008/0018, the never-invent and ISO 20022 steering, `provenance.ts`, `proposal.ts`, `transforms.ts`, `charsets.ts`, M1-07's `country.ts` and job, with the implementation decisions supplied in the prompt (transform table v2 in `transforms/table.ts` behind a re-export so `provenance.ts` is not edited; chains recorded as `id@v>id@v` at version 2; ISO 9 Slavic subset; ICU-style Latin-ASCII; `postcode-format.<cc>`; `country-alias`; the chromium-i18n snapshot of every country plus ZZ; mapped, line and postcode-shape signals with `country.conflict`/`country.unknown`; the pipeline stages and no-op ports; the job move to `modules/structuring/`): EARS `requirements.md` (R1–R13), `design.md` naming P-STR-1..P-STR-6 with run counts and a planted bug each, `tasks.md` (22 tasks), `.config.kiro` | CLI 3.7.1 | 34.55 (pool delta, may include a concurrent worker) | 197.28 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec. Review edits to Kiro's spec
(Claude Code) are in `design.md`, "As-built notes (M2-10)": the entry point is `runPipeline` (async, because the
dataset and LLM ports are), the `charset.no_deterministic_transform` finding has severity `warn` like the country
findings (the field is empty; review decides), the postcode-shape rules as built, the P-STR-3 and P-STR-5 planted
bugs as built, and the recorded planted-bug runs and seeds. **M2-10 total: 34.55 credits** (162.73 → 197.28; the pool
is shared with concurrent workers, and this window overlaps the M2-02 and M2-23 specs above, so the M2-10
share is lower and unknown; BL-01 7183592046).
### M3-12 · privacy-attribution spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-12 | Spec | `--mode spec` (`--no-interactive --trust-all-tools --trust-workspace`) created `.kiro/specs/privacy-attribution/` from the ticket, PROJECT.md §1/§5/§9, ADRs 0014/0021/0023, the M0-03 and M0-04 evidence, NOTICE, `data/sources.json`, the rule pack sources, `eligible.ts`, the authz matrix and the runbook. The prompt supplied the implementation decisions: the core registry and its fields, P-ATTR-1 over seeds, fetch scripts, packs and NOTICE `[id: …]` markers, the public `GET /api/v1/legal` endpoint (the web app has no dependency on core), the P-RET-COPY divergence tests, `scripts/licences.mjs` with its allow-list, and the copy rules. Output: EARS `requirements.md` (R1–R12), `design.md` with P-ATTR-1 and P-RET-COPY and a planted bug each, `tasks.md` (11 tasks in waves, final gate task), `.config.kiro` | CLI 3.8.0 | 29.32 (pool delta, may include a concurrent worker) | 226.60 |

Claude Code implemented the code and tests; Kiro wrote the spec. It saw the work in progress in the worktree and left it alone.

Review edits to Kiro's spec (Claude Code):
- The sandbox date: Kiro chose "until 30 January 2027" (the exclusive instant as a date); the screen spec, written in parallel, shows the last protected day ("until the end of 29 Jan 2027 (UTC)"). The code follows the screen spec; `design.md` "As-built notes (M3-12)" records why.
- The planted-bug record was filled in from the runs (NOTICE without `geonames-postal`, the page skipping its card, a 31-day migration interval).
- File layout differences (one `app/public.tsx`, the licence tests inside `apps/web/test/`) are in the as-built notes.
- Tasks were ticked after the gate passed.

**M3-12 total: 29.32 credits** (197.28 → 226.60). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M3-05 · kiro-automation spec, hooks and the rulepack-author agent

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-05 | Hooks (probe) | A temporary probe hook and a one-task spec in the repo: `PreTaskExec`, `PostTaskExec`, `PostFileCreate` and `PostFileSave` fired. `{{filePath}}` still reached the shell literally on 3.7.1. `PostTaskExec` stdin carries `spec_name` (the absolute path of `tasks.md`), `task_name` (`"1. <title>"`) and `task_success`. Probe files removed | CLI 3.7.1 | 1.40 | 198.68 |
| 2026-12-01 | M3-05 | Spec | `--mode spec` created `.kiro/specs/kiro-automation/` from the ticket and the probe facts. Two sessions: EARS `requirements.md` (R1–R9), then `design.md` (P1, P2, P-AUTH-1, P4, one planted bug each) and `tasks.md` (8 tasks, waves) | CLI 3.7.1 | 27.92 | 226.60 |
| 2026-12-01 | M3-05 | Custom agent | `--agent rulepack-author` on the PMPG hybrid guide: draft pack (10 rules) and 26 fixture cases. It ran P-AUTH-1 on its own output (`docs/evidence/kiro-agent/`) | CLI 3.7.1 | 0.63 | 228.46 |
| 2026-12-01 | M3-05 | Hooks, Spec | Three agent-write sessions fired `rulepack-saved` and `core-saved` (one attempt hit a core-test timeout while the two hooks overlapped). Spec mode ran task 7.1 (`node --test scripts/kiro/test/`), and `spec-task-done` appended the first hook row in § Spec task log (`docs/evidence/kiro-hooks/`) | CLI 3.7.1 | 30.89 | 259.35 |

Claude Code implemented tasks 1–6 from Kiro's spec. Kiro ran task 7.1 itself, and the hook logged it. Review edits
to Kiro's spec (Claude Code), all in `design.md` § As-built notes:
- the ticket's `log-usage.mjs` replaces Kiro's separate `spec-task-done.mjs`;
- hooks read stdin only with `--event-stdin`;
- a missing capture exits 3 instead of skipping silently;
- the P2 oracle is independent;
- the planted-bug table is filled in. P-AUTH-1 did not catch the NFKC plant the design assigned to it; P2 caught
  it. P4 missed its plant until its generator was made to reuse an existing pair.

Unrelated to the hooks, the balance moved by 1.23 between the spec and the agent run (226.60 → 227.83).
**M3-05 total: within 62.07 credits** (197.28 → 259.35). This is a pool delta and may include a concurrent worker: M3-12 logged the same 197.28 → 226.60 window for its spec, so the two specs shared it and the split is unknown (BL-01 7183592046).


### M2-12 · parsers-asia-mideast-brazil spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-12 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/parsers-asia-mideast-brazil/` from the ticket, ADRs 0007/0008, the never-invent and ISO 20022 steering, the `structuring-core` spec, `parsers/types.ts`, `pipeline.ts`, `chromium.ts`, `proposal.ts`, `elements.ts`, the transform table and the chromium-i18n records for JP IN CN SG HK AE BR. The prompt supplied the implementation decisions: the `GroupParser`/`analyse` shape and why `types.ts` stays unchanged (AC 7), span/transform-only values, the claim set, the shared pre-processing and recognisers, the per-country element mapping with its chromium-i18n and UPU sources (JP ward/city/prefecture/town area and kanji spans, IN PIN/city/state/landmarks, CN district/province/municipality and Han spans, SG `SINGAPORE %Z`/Blk/`#05-12`, HK no postcode and `999077`, AE PO box/emirate, BR CEP transform/`CIDADE - UF`/street/bairro), P-PAR-1..6 with run counts, and the fixture format. Output: EARS `requirements.md` (R1–R16), `design.md` with one mapping table per country and P-PAR-1..P-PAR-6 each with a planted bug, `tasks.md` (24 tasks), `.config.kiro` | CLI 3.8.0 | 32.97 (pool delta, may include a concurrent worker) | 261.43 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec. Claude Code drafted `common.ts`
and the parsers from the same decisions while the Kiro turn was running, so Kiro read some of those files mid-write
and describes them as existing. Review edits to Kiro's spec (Claude Code) are in `design.md`, "As-built notes
(M2-12)": the rule ids as built, the JP whole-piece prefecture rule, the IN house-number and qualifier rules, the HK
locality list and end-of-piece matching, one property file instead of seven, the P-PAR-4 warm-up and single
re-measure, the planted bugs with their seeds, and the one test edited outside the parser folder. Tasks were ticked
after the gate passed. **M2-12 total: 32.97 credits** (228.46 → 261.43; a pool delta that may include a concurrent
worker, BL-01 7183592046).

### M2-13 · parsers-europe-us spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-13 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/parsers-europe-us/` from the ticket, the `structuring-core` spec, the never-invent and ISO 20022 steering, ADR 0007, the parser interface, `postcode-format.ts`, `proposal.ts`, `elements.ts` and the chromium-i18n records of DE GB US FR NL ES IT. The prompt supplied the implementation decisions: files and registration order, the common skip and segment rules, span or `postcode-format.<cc>@1` only, no `Ctry`, "settled or nothing" anchors, identifiers without keywords, the per-country mapping (DE `DE-` left empty, FR CEDEX kept in the town, ES floor/door, IT province only from `sub_keys`), P-PAR-1..6 with run counts, the fixture and report shape. Output: EARS `requirements.md` (R1–R16), `design.md` with a mapping table per country (UPU guide and chromium `fmt`/`zip` per row), P-PAR-1..P-PAR-6 and a planted-bug table, `tasks.md` (21 tasks), `.config.kiro`; each file says the spec is a child of `structuring-core` | CLI 3.8.0 | 21.86 (pool delta, may include a concurrent worker) | 250.32 |

Claude Code implemented the parsers, fixtures and tests from the spec's tasks; Kiro wrote the spec. Review edits to
Kiro's spec (Claude Code) are in `design.md`:
- The planted-bug table holds the bugs as built (wrappers around each parser) with their runs and seeds (2101–2106, all seven parsers).
- "As-built notes (M2-13)" covers the helpers as built (`addressLines`, `Collector`, `postcode-first.ts`), the postcode rule order, the US capital-state rule, the GB county, street-type and building lists, the IT unknown-province case, ES `3ºB`, and the tests and arbitraries as built.
- The implementation was changed to follow two of Kiro's requirements: R11.2 (`1012AB` becomes a transform even though the NL pattern accepts it) and R9.2 (a lower-case state is no anchor).
- Tasks were marked `[x]` after the gate passed.

**M2-13 total: 21.86 credits** (228.46 → 250.32). This is a pool delta and may include a concurrent worker (BL-01 7183592046).


### M3-01 · api-tokens spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-01 | Spec | `--mode spec` (`--no-interactive --trust-all-tools --trust-workspace`) created `.kiro/specs/api-tokens/` (a child of `identity`) from the ticket, architecture §2/§5/§8, ADRs 0005/0008/0013, the identity and security-baseline specs, the authZ matrix and enforcement, rate limits, audit, the `api_tokens` schema and `provenance.ts`. The prompt supplied the decisions: token format and storage, the closed scope list, the `token` column of the matrix and its 400/401/403/404 answers, the route-to-scope map on main, per-token limits, audit actions, the query/body guard, the OpenAPI route and snapshot, the screen path. Output: EARS `requirements.md` (R1–R13), `design.md` with `P-TOK-1`, `P-TOK-2`, `P-TOK-3` and a planted bug each, `tasks.md` (14 tasks), `.config.kiro` | CLI 3.7.1 | 30.55 | 227.83 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec.

Review edits to Kiro's spec (Claude Code):
- Kiro answered an invalid issue body (unknown or empty scopes, expiry outside 1–90) with 422. The API answers every schema failure with 400 (the app's `defaultHook`), so R1.4, R1.6, the design's error table and tasks 6 and 12 now say 400.
- The planted bugs were run as built, each caught by fast-check with a recorded seed: `P-TOK-1` (prefix = whole token, seed 20261211; plaintext stored as the hash, 20261212), `P-TOK-2` (any non-empty scope set admitted, 20261201 and 20261214; a route without a scope open to every token, 20261202 and 20261213), `P-TOK-3` (a token write recorded as a span, 20261203; `external` treated as auto-approvable when validators agree, 20261205; record status reading only the first field, 20261204).
- An "As-built notes (M3-01)" section was added to `design.md`.
- Tasks were marked `[x]` after the gate passed. Task 7 (P-TOK-3) is proven on the pure core write path: the HTTP `records:edit` route belongs to M2-17 (#39).

**M3-01 total: 30.55 credits** (197.28 → 227.83). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M3-04 · crew-app spec (in swapnaliss/4x35-crew)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-04 | Spec, Steering | Three headless `--mode spec` turns (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`, then `--resume` twice) in the separate public repo [swapnaliss/4x35-crew](https://github.com/swapnaliss/4x35-crew), with its `.kiro/steering/product.md` (counts only, two scopes, wording, no secrets) in context. The first turn read the Crew 0.15.0 fixtures from M0-02 and the API responses recorded from a real server run, and wrote `requirements.md` (EARS, R1 to R21). It returned six questions: unrecorded 413/415/422/429, the PDF 201, manifest field survival, the token request body, the tool-call timeout and file path trust. The second turn took the answers and wrote `design.md`, with P-CREW-1 to P-CREW-4 named, P-CREW-5 to P-CREW-14 as secondary properties, and a planted bug for each. It then stopped to ask whether to keep the code Claude Code had written in parallel. The third turn wrote `tasks.md` (16 tasks) as a checklist for that code | CLI 3.8.0 | 16.31 (pool delta, may include a concurrent worker) | 288.87 |

Kiro wrote the spec, and Claude Code wrote the code and tests in parallel from the same decisions.
Claude Code then checked every task against the requirements and changed the code where Kiro's text
asked for more:
- `unknown country` for a country value that is not a code
- the first-problem order for an unresolved `secret://` reference
- "no reason code was given"
- a corrupt settings file is kept under a new name
- `settings.json`
- an unknown-command sentence
- the error class only on stderr
- P-CREW-5 to P-CREW-14 in `test/secondary.property.test.ts`
- a hygiene test

Where the code keeps a different choice, `design.md` explains it under "As-built notes (M3-04)": the
stricter reason-code pattern (P-CREW-1), the reply sentences, pack ids, the replay helper and the
planted-bug results. Five planted bugs ran: failureReason unfiltered, any scope overlap, a 401 sentence
promising a rejection, the budget checked after the sleep, and no Idempotency-Key. Each one failed its
property test, and all 67 tests passed after the revert. Tasks were ticked after the local gate passed.

**M3-04 total: 16.31 credits** (272.56 → 288.87). This is a pool delta and may include a concurrent

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-03 | M3-04 AC 5 | Crew | Live run on production: Kiro Crew 0.14.1 (official installer, service) web dashboard chat, agent `fourx35` from swapnaliss/4x35-crew @ 2e1dc8f, one synthetic CSV upload (`docs/evidence/crew/notes.md`). One agent turn | Crew 0.14.1, CLI 3.8.1 | 0.17 (Crew's per-turn meter; the dashboard's pool badge read 574.8 before and after, it can lag by one session) | 574.8 |

worker (BL-01 7183592046).

### M3-06 · accuracy-eval spec (dataset part)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-06 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/accuracy-eval/` from the ticket (scope and AC verbatim), the specs, never-invent and ISO 20022 steering, the capability index, ADRs 0009/0020, `element-map.ts`, `text.ts`, the transform table and PROJECT.md §2/§9.1. The prompt supplied the decisions: file layout, PostalAddress24 label lengths, the trace classes, flag codes and ids, the review-log resolution rule, `--stats`, test fixtures marked as test data, and properties P1 = P-GOLD-1, P2 (drafting deterministic and bounded), P3 (import round trip). Output: EARS `requirements.md` (R1–R12, M3-07 section reserved), `design.md` with P1–P3, oracles and a planted bug each, `tasks.md` (13 task groups, owner tasks separate), `.config.kiro`; Kiro raised three open points and five notes | CLI 3.8.0 | 10.00 (pool delta, may include a concurrent worker) | 298.87 |

Claude Code implemented the scripts and tests from the spec's tasks (groups 1–10); Kiro wrote the spec. Review edits
to Kiro's spec (Claude Code) are in `design.md` "As-built notes (M3-06, worker half)": the three open points
answered (AdrLine cap 7, form in the `v03.unavailable` id, R12.4 now credits chromium-i18n and Japan Post), untrimmed
labels rejected rather than imported, test files as built, the vitest/tsconfig wiring, and the planted bugs with seeds.
Worker tasks 1–10 are marked `[x]`; owner tasks 11 and the closing tasks 12–13 stay open until the owner labels.

**M3-06 total: 10.00 credits** (288.87 → 298.87). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M3-06 · closing half: spec amendment for Claude-drafted labels

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-06 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-workspace --trust-tools='read,write,glob,grep' --mode spec`, no shell) amended `.kiro/specs/accuracy-eval/` for the owner's decision on #55 (comment 7315889692) that Claude drafts the labels. Task group 11 became "Label drafting (Claude) and owner review": 11.1–11.3 are worker tasks (the independence rule, the allowed transforms, `--labelled-by claude-draft`, flag resolution), and 11.4 is the owner's review. Task 12.1 gained the README disclosure. R10.6 is marked amended, with the new reading, and `design.md` gained "Amendment 2026-12-01: Claude-drafted labels". Kiro flagged a gap: the importer might lack `--labelled-by`. Claude Code checked and found it already exists (`import-labels.ts`, since #110) | CLI 3.8.0 | 1.82 (pool delta, may include a concurrent worker) | 386.34 |

Claude Code then did tasks 11.1–11.3, 12.1 and 13 from the amended tasks. It drafted the labels by hand per country,
imported 211 records as `claude-draft`, resolved 171 flags in `review-log.md` and filled the README table. Tasks
11.1–11.3, 12.1 and 13 were ticked after the gate passed. 11.4 (owner review) stays open.

**M3-06 closing-half total: 1.82 credits** (384.52 → 386.34). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-24 · synthetic-data spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-24 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/synthetic-data/` from the ticket, ADR 0020, PROJECT.md §9.1, `data/sources.json` and the specs and never-invent steering. The prompt supplied the decisions: the workspace layout, the seeded PRNG, the gold-first row shape, the extract from the pinned GeoNames and Japan Post files (the M2-11 loader has no file output yet), the AE/HK/TW handling (BL-01 7130373522), the noise ops, S1–S4 at ≥ 200 runs of 50-row sets, the outputs, the link cases and the CLI. Output: EARS `requirements.md`, `design.md` (module layout, row model, op order, surface forms, P1–P4 with a planted-bug table) and `tasks.md` (26 tasks) | CLI 3.8.0 | 11.13 (pool delta, may include a concurrent worker) | 272.56 |

Claude Code implemented the generator, templates, writers, tests and `data/demo/` from the spec's tasks, and Kiro wrote the spec. Claude Code's review edits to the spec are in `design.md`:
- The planted-bug table holds the four plants as built, with their seeds (2401–2404) and counterexamples.
- "As-built notes (M2-24)" covers the TypeScript extracts and their filters, `nameParts`, the name-only `ru` script and all-Hangul KR, the ambiguous-name variant (case and a doubled space), the CSV header names, the draft redraw fallback, the arbitraries as built and the MT101 subset.
- Tasks were marked `[x]` after the gate passed.

**M2-24 total: 11.13 credits** (261.43 → 272.56). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-11 · dataset-lookup spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-11 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/dataset-lookup/` from the ticket (scope and AC verbatim), ADRs 0003/0007/0008/0018, `docs/evidence/datasets.md` (M0-08), the never-invent steering, the `structuring-core` spec, `pipeline.ts`, `provenance.ts`, `proposal.ts`, the M0-08 loader prototype and `data/sources.json`. The prompt supplied the decisions: file layout, the three tables and the `postcode_key`, the seed's idempotency and pin policy (BL-01 7130372815), `TextDecoder("shift_jis")` instead of iconv-lite (no lockfile change), the `DatasetLookup` port and `DatasetOutcome` (`replaces`, `knownTown`), the exact and folded normalisation levels, the GeoNames and Japan Post rules, the partial-coverage list, the adapter's one query per chunk and degradation, and P-DS-1..4. Output: EARS `requirements.md` (R1–R13, AC verbatim, deviations listed), `design.md` with P-DS-1..4 each with an oracle and a planted bug, a Partial coverage table and Error Handling, `tasks.md` (9 task groups), `.config.kiro` | CLI 3.8.0 | 13.02 (pool delta, may include a concurrent worker) | 311.89 |

Claude Code implemented the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file).
Review edits to Kiro's spec (Claude Code) are in `design.md`, "As-built notes (M2-11)": the Japan Post split-row rule
as measured on the real file, corroboration-first selection for Japan Post, the job logger, the one-query batching,
the seed runtime and fixtures, and the tests with their planted-bug seeds. Tasks were ticked after the gate passed.
**M2-11 total: 13.02 credits** (298.87 → 311.89; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M3-02 · mcp-server spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-02 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/mcp-server/` from the ticket (scope and AC verbatim), ADRs 0008/0009/0019/0020, the never-invent and ISO 20022 steering, the core pipeline, `place`, `evaluate`, `ProvenanceSchema`, the pack loader and the pain.001 reader. The prompt supplied the decisions: the SDK server and bin, the esbuild bundle with `@4x35/*` inside and third-party packages external, the pack bundling, the four tool shapes, the shared core schemas, the `creditor` role, the `countryHint` rule, the byte-wise prolog read, the test layout and P1 = P-MCP-1, P2 = P-MCP-2, P3 = P-MCP-3. Output: EARS `requirements.md` (R1–R14), `design.md` (P1–P3, each with a planted bug), `tasks.md` (9 task groups, 9 waves), `.config.kiro`. Kiro flagged three additions for review (bare `<id>` resolves to the highest version, the `country_hint.unmatched` code, its error-code list); all three were kept | CLI 3.8.0 | 7.84 (pool delta, may include a concurrent worker) | 319.73 |

Claude Code implemented the workspace, tools, bundle and tests from the spec's tasks; Kiro wrote the spec. Claude Code's review edits are in `design.md` under "As-built notes (M3-02)": the file layout, the bundle, the error codes as built, the output shapes, the goldens, and the preload's `syncBuiltinESMExports()`, which the first P-MCP-3 plant showed was missing. The planted-bug table records the three plants: P-MCP-1 (seed 2094958223), P-MCP-2 (seed -1158923762), and P-MCP-3, which is deterministic. Tasks were marked `[x]` after the local gate passed.

**M3-02 total: 7.84 credits** (311.89 → 319.73). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-05 · column-mapping spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-05 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/column-mapping/` from the ticket (scope and AC verbatim), the screen spec `upload-and-mapping.md`, ADRs 0005/0006/0012 and the `ingest-csv`/`ingest-xlsx` specs. The prompt supplied the decisions: the detection signals and their order, the 14 target roles, column keys (`#<n>` for blank or repeated headers), P-MAP-1 and P-MAP-2, the GET/PUT contract and problem reasons, the `column_map` storage (no migration), the upload `mapping` field and the screen's test ids. Output: EARS `requirements.md` (R1–R22), `design.md` (components, P-MAP-1/2 with a planted bug each, error handling, traceability) and `tasks.md` (18 tasks); Kiro raised five points (problem types, review on a payment file, the swap, a web-side validator, the `@4x35/rulepacks` dependency) | CLI 3.8.0 | 23.04 (pool delta, may include a concurrent worker) | 337.55 |

Kiro wrote the spec while Claude Code wrote detection and the API in parallel from the same decisions
(Kiro read the work in progress and wrote its tasks to verify and finish those files). Claude Code
then built the rest from the tasks. Its review edits to the spec are in `design.md` "As-built notes
(M2-05)": Kiro's five points answered, the dependency handling, the planted bugs with seeds, and the
test files as built. Tasks were marked `[x]` after the gate passed.

**M2-05 total: 23.04 credits** (314.51 → 337.55). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-08 · packs-nordic spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-08 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/packs-nordic/` from the ticket, the M2-07 "CBPR+ generic pack" section of `rule-packs/design.md`, `schema.ts`, the generic pack, `evaluate.ts` and the five Nordic entries of `docs/evidence/sources.json`. The prompt supplied the decisions: the vocabulary additions (`debtorCountry`, `creditorCountry`, `notServiceLevel`, `ifAddressPresent`, month dates), every rule of the four packs with check, params, condition, severity and source section, the stated dates, the message versions per guide, P1 = P-PACK-1 and P2 = P-PACK-2 for each pack, and the M2-21 context fields. Output: EARS `requirements.md` (R1–R19, one requirement per bank rule with its source id and section), `design.md` (one section per pack, Properties 1–8 = P-PACK-1/P-PACK-2 per pack, planted bugs, the M2-21 handoff table) and `tasks.md` (13 tasks, the dependency graph), plus `.config.kiro` | CLI 3.8.0 | 24.14 (pool delta, may include a concurrent worker) | 378.51 |

Kiro wrote the spec while Claude Code built the vocabulary additions and the packs from the same
decisions. Kiro read some of that work in progress and describes the new conditions as already
present. Claude Code then wrote the fixtures and tests from the tasks. Its review edits are in
`design.md`, "As-built notes (M2-08)":
- the vocabulary change as built (the conditions are new);
- R15.5 reworded;
- the shared `bank-pack.ts` helper instead of two extra test files;
- fixture counts;
- the downstream golden and integration updates;
- the planted bugs, with their seeds;
- what is not encoded.

Tasks were marked `[x]` after the gate passed.

**M2-08 total: 24.14 credits** (354.37 → 378.51). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M3-03 · kiro-power spec and the power in Kiro

Credits here come from each session's `usage_summary` in `~/.kiro/sessions/<id>/sess_*/messages.jsonl`, read when the
session ended. The `/usage` pool readings are given as well. They are pool deltas and may include a concurrent worker
(BL-01 7183592046).

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-03 | Power | A throwaway probe power, installed with `kiro-cli powers install` from a scratch path. It found that a power's stdio server starts with `~/.kiro/powers/installed/<name>/` as its cwd, and that headless power use needs `--agent-engine v3`. Then uninstalled | CLI 3.8.0 | 0.13 (pool delta, 2 sessions) | 337.68 |
| 2026-12-01 | M3-03 | Spec | One headless `--mode spec` turn created `.kiro/specs/kiro-power/` from the ticket (scope and AC verbatim), ADR 0019, the specs and never-invent steering, the `mcp-server` spec, `apps/mcp/README.md`, the no-network preload and the bundle script. The command was `kiro-cli chat --no-interactive --agent-engine v3 --trust-workspace --trust-tools='read,write,glob,grep' --mode spec`, with no shell and no `--trust-all-tools`. The prompt supplied the decisions: the layout, the measured cwd, the self-contained `server/` bundle, the validator, the tests, P-PWR-1 and the wording rules. Output: EARS `requirements.md` (R1–R12, AC verbatim, 7 items flagged "added for review"), `design.md` (P-PWR-1 in two halves, with two planted bugs), `tasks.md` (11 tasks) and `.config.kiro`. Kiro flagged that the pack loader might not find `server/packs`; the first test run confirmed it | CLI 3.8.0 | 5.17 (pool delta 10.69, which includes a concurrent worker) | 348.47 |
| 2026-12-01 | M3-03 | Power | 10 short sessions to find why the installed power listed its skills but no tools. A wrapper logged the spawn. The cause was that kiro-cli 3.8.0 starts a power's MCP server only when `mcp.json` has the Agent Plugin `$schema`. A second fault was found on the way: the bundled server exited at start without a `package.json` above `server/`. The `$schema` is now checked by `validate.ts`, and the `package.json` fault was fixed in `@4x35/rulepacks` (BL-01 7311504602) | CLI 3.8.0 | 1.20 | 353.53 |
| 2026-12-01 | M3-03 | Power | The real power was installed from `integrations/kiro-power` and its `check-payment-file` skill was run on the synthetic `payroll.pain.001.001.09.xml`. Kiro loaded the skill and called `list_packs`, `preflight_pain001` (with an absolute path) and `explain_rule` ×2. It answered "checked against cbpr-plus-generic@1.0.0". Evidence: [`docs/evidence/kiro-power/transcript.txt`](evidence/kiro-power/transcript.txt) and [`kiro-cli-run.png`](evidence/kiro-power/kiro-cli-run.png) | CLI 3.8.0 | 0.83 | 354.37 |
| 2026-12-03 | M3-03 (M4 prep, BL-01 7301083196) | Power | Re-recorded the power run on the 1.1.0 packs. `kiro-cli powers install integrations/kiro-power` printed `Updated power "4x35"`, then one headless turn with the same command and flags (`--agent-engine v3`, `--trust-tools='kiro_powers,@4x35*,read,glob'`, no shell) on the synthetic `payroll.pain.001.001.09.xml`. Kiro loaded the skill and called `list_packs`, `preflight_pain001` and `explain_rule` (`charset`). It answered "checked against cbpr-plus-generic@1.1.0" with 166 `reject`, 0 `warn`. Four shell calls were refused. Evidence replaced: [`transcript.txt`](evidence/kiro-power/transcript.txt) and [`kiro-cli-run.png`](evidence/kiro-power/kiro-cli-run.png) | CLI 3.8.1 | 1.14 (session `usage_summary`; pool delta 1.15, may include a concurrent worker) | 574.82 |
| 2026-12-04 | M3-03 (M4 prep) | Power | Kiro IDE chat (IDE 1.5.11, profile copy on a headless display) with the power already installed in `~/.kiro/powers/installed/4x35/`. Prompt: structure the synthetic address `Birkenstr. 78 / D-51105 / Köln / Deutschland` (`data/demo/contractors.csv`, r0003) with the 4x35 power. Kiro activated the power through Kiro Powers, loaded its tools and called `@4x35/structure_address` with `packId` `cbpr-plus-generic`, form `structured`, `pain.001.001.09`. It answered "checked against cbpr-plus-generic@1.1.0" with five fields, each with its span or transform provenance, no findings. Each tool call was approved by hand (Supervised mode). Evidence: [`kiro-ide-power.png`](evidence/kiro-power/kiro-ide-power.png) | IDE 1.5.11 | 0.42 (IDE estimate) | not read |

Claude Code built the power, the validator and the tests from the spec's tasks, and Kiro wrote the spec. Claude Code's
review edits are in `design.md` under "As-built notes (M3-03)": the entry name `server/server.js`, the `$schema`
requirement, the `package.json` fault, and the planted-bug result. In that result, P-PWR-1's checker with `env` ignored failed
after 4 runs, seed -1108617758, and the shrunk counterexample was a literal `env` value `"A"`. Tasks were ticked after
the local gate passed. The Kiro IDE screenshot of the power was taken on 2026-12-04:
`docs/evidence/kiro-power/kiro-ide-power.png`. **M3-03 total: 7.33 credits** (session usage), plus 1.14 for the 2026-12-03
re-recording (pool 573.67 → 574.82).

### M2-09 · packs-continental spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-09 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/packs-continental/` as a child of `rule-packs`, from the ticket (scope and AC verbatim), the `rule-packs` spec (P6 = P-PACK-1, P7 = P-PACK-2), `cbpr-plus-generic@1.0.0`, `schema.ts`, `evaluate.ts`, the M2-07 helpers and the five `sources.json` entries. The prompt supplied the decisions: the `building-number-in-street` check, the `partyBic`/`debtorAgentCountry` context and the four condition keys with `EEA_COUNTRIES`, the rule table of each pack with source sections, stated dates and message versions, the fixture and test layout and the planted bugs. Output: EARS `requirements.md` (R1–R12, one requirement per bank rule with its source id and section), `design.md` (decisions, rule tables, context fields for M2-21, the pack → P-PACK-1/P-PACK-2 test-name table, planted bugs, demo-pack note), `tasks.md`, `.config.kiro`. Kiro flagged five source trade-offs (ZKB severity, BNP SDD in a pain.001 pack, BNP's non-EEA triggers, message versions, the Deutsche Bank no-BIC rule) | CLI 3.8.0 | 29.02 (pool delta, may include a concurrent worker) | 384.52 |

Claude Code implemented the code, packs, fixtures and tests from the same decisions while Kiro wrote the spec (Kiro read
the work in progress and wrote no file outside its folder). Claude Code's review edits are in `design.md`: the
planted-bug table as built (four P-PACK-1 plants, plus the P-PACK-2 plants shared with M2-08 at seed 808), the demo-pack measurement, and "As-built notes (M2-09)",
which answers Kiro's five trade-offs (kept and documented; the two BNP triggers that are not modelled are listed as accepted).
`sources.json` now names BNP's v3 row, which Kiro flagged. Tasks were marked `[x]` after the gate passed.

**M2-09 total: 29.02 credits** (355.50 → 384.52). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-14 · llm-labeller spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-14 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/llm-labeller/` from the ticket (scope and AC verbatim), ADRs 0008/0014, architecture §5 and §10, the steering, the `structuring-core` and `dataset-lookup` specs, `pipeline.ts`, `provenance.ts`, `proposal.ts`, the structuring job and the M0-03 recordings. The prompt supplied the decisions: the `LlmOutcome` port with locating in core, the trigger, the input guardrail, the `origin: "llm"` flag, the file layout of `packages/llm`, prompt version `labeller-v1`, the 20 s timeout and 2 jittered retries, the cache key, the caps, the two tables and their `fourx35_app` grants, the settings route and the fixture split (50 recorded, adversarial cases constructed). Output: EARS `requirements.md` (R1–R18, AC verbatim), `design.md` with P1–P4 each with a planted bug, `tasks.md` (10 task groups, 8 waves), `.config.kiro`. Kiro flagged two gap calls: both caps are required at startup when a labeller is configured (kept), and the P3 test placed in `apps/server/test/` | CLI 3.8.0 | 14.51 (pool delta, may include a concurrent worker) | 352.29 |

Claude Code implements the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file).
**M2-14 total so far: 14.51 credits** (337.78 → 352.29; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M3-07 · accuracy-eval spec (scoring and report part)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M3-07 | Spec | The first M3-07 worker's Kiro turn wrote the "Scoring and report" requirements and design in `.kiro/specs/accuracy-eval/` (commit 8b942dc) before the code. That worker stalled on API timeouts and logged no credit reading for it. | CLI 3.8.0 | not recorded | not recorded |
| 2026-12-02 | M3-07 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) reconciled the M3-07 part of `requirements.md` and `design.md` to the as-built scorer, report types, README snippet, server route and CI job, and replaced "Reserved for M3-07" in `tasks.md` with tasks 14–22. The prompt supplied the decisions: the report shape from `report.ts`, the commit stamp (last commit that changed an input, `-dirty` for uncommitted inputs), no hash or date in `accuracy.md` (the README copies it and a squash merge changes the hash), the API contract, the CI job and the owner decisions (#56 c7317858855, ADR 0020 amendment). Kiro found five gaps between the design and the tests (P-ACC-2 had no fast-check test; P-ACC-1 ran 25 times without the domain arbitraries; no planted-bug evidence; no test of `readme-snippet.ts` as a command; no banned-phrase scan of the web strings) and left those tasks open. Claude Code then closed them from the tasks: domain arbitraries, 100-run properties, planted bugs with seeds and shrunk counterexamples recorded in task 15.7. | CLI 3.8.0 | 12.46 (pool delta, may include a concurrent worker) | 409.77 |

Claude Code implements the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file).
**M3-07 total: 12.46 credits** (397.31 → 409.77; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M2-15 · confidence spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-01 | M2-15 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/confidence/` from the ticket, with the decisions supplied in the prompt: the `classify` signature and evidence, the 24-row versioned table and its default threshold of 0.8, the per-field validators, the state rules, the reason codes, the risk formula, migration 0010 and the job step. Output: EARS `requirements.md` (R1–R16), `design.md` with P1–P5 for C1–C5, each with a planned planted bug, `tasks.md` (8 task groups) and `.config.kiro`. Kiro reported two gaps itself: it had restated the ticket's AC in EARS instead of copying them verbatim, and it had not opened the ADRs, the steering or the sibling specs. Claude Code then appended the verbatim AC and the as-built notes | CLI 3.8.0 | 5.33 (pool delta, may include a concurrent worker) | 391.67 |

Claude Code implements the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file).
**M2-15 total: 5.33 credits** (386.34 → 391.67; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M2-17 · review spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-17 | Spec | Three headless `--mode spec` turns (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`). The first failed at start-up with `ModelRegistryUnavailableError` and wrote nothing. The second created `.kiro/specs/review/` with EARS `requirements.md` (R1–R14, the ticket's AC verbatim) and `.config.kiro` from the ticket, the sibling specs and ten decisions in the prompt: the `decide` contract and refusals, `proposalVersion` = `records.version`, the drawn transitions with the token-edit rule, the full-list edit with `human`/`external` provenance, the element map and charset findings, four-eyes, settled states and the batch move, the four endpoints with token cells, no migration, V1–V4 with planted bugs and the file layout. The third (`--resume`) wrote `design.md` against the drafted `decide.ts` and `tasks.md` (8 groups). Kiro flagged three points: R1.4 (planted bugs) came from the steering rule, not the ticket (kept); the refusal order in R2 differs from the code (noted in the as-built notes); and the token edit on an `auto_approvable` record has no drawn edge (logged as BL-01 7335850984). | CLI 3.8.0 | 26.16 (pool delta, may include a concurrent worker) | 441.42 |

Claude Code implemented the code and tests from the spec's tasks while Kiro wrote the spec. Kiro touched no other file. Claude Code's review edits:
- R8.3 and R8.4: the batch's move is named in the decision's audit event, not written as its own `batch.reviewed` or `batch.reopened` event;
- "As-built notes (M2-17)" at the end of `design.md`.

Tasks were marked `[x]` after the gate passed.
**M2-17 total: 26.16 credits** (415.26 → 441.42). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### M2-16 · health-report spec (full report)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-16 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) extended `.kiro/specs/health-report/` from the ticket, with the decisions from the start note supplied in the prompt: the `GET …/batches/{batchId}/health` contract, before (the batch's pack over the persisted original lines) and after (the stored Proposal findings plus `records.status`), fail = a reject or strip finding, structuring on the batch's pack (BL-01 7309124368), property H1 with a planned planted bug, the screen, its five states and the LLM opt-in panel. Output: EARS requirements for the M2-16 part with the 8 AC verbatim in a traceability table, `design.md` with P1 (H1), `tasks.md` tasks 7–21. The M1-07 part was kept as history. Kiro flagged its own additions to check (a 403 row, its definition of `complete`, a process requirement for the ux-designer). Claude Code implemented from the tasks | CLI 3.8.1 | 11.35 (pool delta, may include a concurrent worker) | 425.94 |

Claude Code implements the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file). The screen spec (`docs/design/screens/health-report.md`, "Full report (M2-16)") was written by the `ux-designer` agent, not Kiro.
**M2-16 total: 11.35 credits** (414.59 → 425.94; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M2-20 · payment-file-link spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-20 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/payment-file-link/` with EARS `requirements.md` (the ticket's AC verbatim), `design.md` (L1–L4 each with a planted bug, migration 0011, the job, the three endpoints, the test plan), `tasks.md` (10 task groups) and `.config.kiro`, from the ticket, ADR 0022, the architecture, the steering, the `review` and `ingest-pain001` specs, the new screen spec and seven decisions in the prompt: `normaliseName` and the closed legal-form list, `accountKey` (an IBAN recognised by checksum in either field), the party scope, the account on master and MT101 locations, `link_runs` and the new link columns with grants, the `linking.link` job and the PaymentFileLinked audit row, the routes with token cells. Kiro reported 15 gaps between the ticket, the decisions and the screen spec (paths, the job name, the run states, response fields, the master-list picker, the 482/6/6 creditor scope and the debtor, the event mapping), left as design "Open points". | CLI 3.8.0 | 17.14 (pool delta, may include a concurrent worker) | 458.71 |

Claude Code implemented the code and tests from the spec's tasks while Kiro wrote the spec. Kiro touched no other file. Claude Code's review edits: "Open points resolved and as-built notes (M2-20)" at the end of `design.md` (run states, response fields, the picker, the demo fixture, the account capture, the purge, the resolve refusals).

Tasks were marked `[x]` after the gate passed.
**M2-20 total: 17.14 credits** (441.57 → 458.71). This is a pool delta and may include a concurrent worker (BL-01 7183592046).

### Classify tightening (owner decisions 2026-12-02, #37 and #47)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | fix worker (#37, #47) | Spec | None. The headless `kiro-cli` call (credit read and spec turn) was refused by this session's permission check, so Claude Code wrote the "Table v2" sections of `.kiro/specs/confidence/design.md` and `tasks.md` and the accuracy-eval rule lines by hand, marked as not Kiro output. | not run | 0 | not read |

### M2-25 · evals spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-25 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/evals/` from the ticket (scope and AC verbatim), engineering standards §5, ADRs 0008/0014/0020, the `llm-labeller`, `synthetic-data` and `accuracy-eval` specs, `pipeline.ts`, `locate.ts`, the M2-14 replay helpers, the M3-07 scorer and the structuring job. The prompt supplied the decisions: two never-blended runs (deterministic headline, LLM-assisted replay), the replay client keyed on the rebuilt request, "no recording" as a provider error, the network guard, the metrics (wrong versus incomplete but auto-approvable), `recordStatus` as the one auto-approval function, the adversarial file shape, the gates, the module-hook fault injection and the CI job. Output: EARS `requirements.md` (R1–R15, AC verbatim), `design.md` with E1–E3 each with a planted bug, `tasks.md` (7 waves), `.config.kiro`. Kiro flagged the run count (500, as llm-labeller), the `recordStatus` switch to M2-15's `classify`, and the reference wording for the synthetic set | CLI 3.8.0 | 4.82 (pool delta, may include a concurrent worker) | 414.59 |

Claude Code implements the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file).
**M2-25 total so far: 4.82 credits** (409.77 → 414.59; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M2-18 · review spec (review grid UI)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-18 | Spec | Planned: one headless `--mode spec` turn to append the M2-18 UI requirements to `.kiro/specs/review/`. **The call was refused by the first worker session's permission check before it ran**, so Claude Code drafted the M2-18 sections (Requirements 15 to 20 with the 10 AC verbatim, "M2-18 design", tasks 9 to 14), marked as Claude Code's. `/usage` read before it: 458.71 used of 4,000. | CLI 3.8.1 | 0 (no Kiro turn ran) | 458.71 (pool) |
| 2026-12-02 | M2-18 | Spec | Resumed worker: one headless `--mode spec` review turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`), limited to `.kiro/specs/review/`, given the ticket, the screen spec and the drafted sections. Kiro rewrote Requirements 15 to 20 in EARS with glossary names, added R21 (row reads: at most 6 in flight, cached, inline failure, 429 retry) and R22 (focus, roving tabindex, live region, dialog focus), folded the scope items without an AC of their own into R16 to R19 (no shortcut in a text field or dialog, 409 with reload, single approve the only optimistic action, chunks of at most 1,000 with per-item results and refresh, the four states with links), kept the recorded decisions (no new dependency, per-row reads, 403 four-eyes) and the AC verbatim, and opened task 15 for requirements with no test. Claude Code then did task 15: one e2e test for R16.6, R17.7, R17.10, R18.8 and R21.4. | CLI 3.8.1 | 4.08 (pool delta, may include a concurrent worker) | 494.51 |

The screen spec (`docs/design/screens/review-queue.md`, "M2-18 scope" and the sections it changed) was written by the `ux-designer` agent, not Kiro.
**M2-18 total: 4.08 credits** (490.43 → 494.51; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M2-21 · preflight spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-21 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`, sub-agent `feature-requirements-first-workflow`) created `.kiro/specs/preflight/` from the ticket (its 8 AC verbatim in a traceability table), the screen spec, the architecture, ADRs 0006/0008/0009/0010/0022, the `payment-file-link`, `ingest-pain001`, `health-report`, `packs-nordic` and `packs-continental` specs and the code it builds on (`place`, `evaluate`, `isApplicable`, the pain.001 reader/render/splice/xsd, `batch-pack.ts`, the linking module). The prompt supplied the decisions: the repo's `/api/v1/workspaces/{id}/…` paths and status codes, pure `buildAfter`/`runPreflight`, the transaction's parties and rule context, F1–F3 at 1,000 runs each with a planted bug, the chunked idempotent `preflight.run` job and its completion transaction, migration 0012, the screen and the out-of-scope list. Output: EARS `requirements.md` (17 requirements, AC traceability), `design.md` (interfaces, job flow, migration, API contracts, authz rows, screen, F1–F3 with planted bugs, test plan, the M2-22/M2-26/M3-08 handoff), `tasks.md` (14 groups, dependency graph), `.config.kiro`; all passed `validate_spec_format`. Kiro flagged four open points (MT101 wording, the 500-transaction fixture, `chunk_results` size, the property run-count constant) and the `preflight.requested` audit event. The spec was written after the core and server code were already on the branch (the worker ran Kiro late), so its tasks mark those parts "verify" | CLI 3.8.x | not read (the worker was paused before reading `/usage` after the turn) | 490.43 (read at resume; 458.71 was the last logged balance, so the 31.72 delta includes concurrent workers) |

Claude Code implements the code and tests from the spec's tasks (the screen, `apps/web/e2e/preflight.spec.ts`
and the ui-review were built from tasks 10 and 12 after the resume); Kiro wrote the spec (it touched no other file).

### M2-19 · review spec (record detail UI and the auto_approvable → needs_review edge)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-19 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`), limited to `.kiro/specs/review/`, given the ticket, the screen spec, architecture §2, `state/record.ts`, `review/decide.ts`, the owner decision on #41 (BL-01 7335850984) and the implementation decisions (additive `context` on GET record, whole-record edit, actor wording, no new dependency). Kiro wrote "M2-19: record detail (UI) and the auto_approvable -> needs_review edge" (the 9 AC verbatim, R23 to R31 in EARS), marked R2.4, R5.5, R5.7 and the design's token-edit refusal as superseded by the owner decision, added "M2-19 design: record detail" (edge table, `context` contract, `highlightRange` and Property D1 with a planted bug, component split, e2e plan per AC) and tasks 16 to 29 with their dependency waves; `validate_spec_format` clean. Claude Code then ran tasks 16 to 29 from that list. Review edits (Claude Code): D1's planted bug changed from "offsets from the NFC copy" to "offsets counted without the `\n` separators", because core's offsets are defined on the NFC input (`nfc(lines.join("\n"))`), so the NFC copy is the correct reference, not the bug; `highlightRange` returns one range per line touched; the counterexample and seed filled in. | CLI 3.8.1 | 9.33 (pool delta, may include a concurrent worker) | 503.84 |

The screen spec (`docs/design/screens/record-detail.md`, "M2-19 scope", "Edit mode", "States" and the copy table) was updated by the `ux-designer` agent, not Kiro; Claude Code added three copy keys to it (`header.recordNav`, `header.unnamed`, `fields.captionNoVersion`).
**M2-19 total: 9.33 credits** (494.51 → 503.84; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M2-22 · export spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-22 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) extended `.kiro/specs/export/` (M1-07's spec) for M2-22 from the ticket's AC, `docs/design/screens/export.md`, ADRs 0008/0009 and the export code on the branch. Output: `requirements.md` (M2-22 requirements in EARS with AC traceability), `design.md` (core planners, E1–E4 with planted bugs and seeds 2201/2202/2204, the `export.build` job path above 500 records, migration 0013, API contracts, screen), `tasks.md` (tasks 10–40, 14 waves; existing code marked "verify"). Kiro listed open points: no 10 s time budget in code (the integration test asserts it), `newMsgId` is a boolean (the server generates the MsgId), the legacy download path is kept, per-artefact failure/retry on the screen (built in ui-review round 2 from task R22.3), and English export notes instead of i18n keys (to BL-01). The spec was written after the code was on the branch, so its tasks mark those parts "verify" | CLI 3.8.x | 25.50 (pool delta 503.84 → 529.34; may include concurrent workers) | 529.34 |

Claude Code implements the code and tests; Kiro wrote the spec (it touched no other file).

### M2-26 · storyboard-e2e spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-02 | M2-26 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/storyboard-e2e/` from the ticket (its 6 AC verbatim in a traceability table) and `PROJECT.md` §2: each storyboard scene 0:35 → 2:10 mapped to a step of `e2e/storyboard.spec.ts`. The prompt supplied the decisions (root Playwright project, base URL from `APP_BASE_URL`, the dedicated e2e user and workspace, the run-ID column and MsgId suffix, the seeded JP/IN/DE records, the evidence fields, no `page.route`, BL-01 7312356401). Output: EARS `requirements.md`, `design.md` (steps, evidence schema, `nordea@1.1.0` as the pre-flight bank pack, helper properties P1–P8), `tasks.md` (18 tasks). Kiro flagged: the pack choice, a clear-500 miss is a finding not a failure, the optional CI task (hot file) and the usage-log task. Claude Code built tasks 1, 3–11 and 14–17 from that list; the as-built note in `tasks.md` records what was not built (helper property tests, the CI workflow task) and why. | CLI 3.8.1 | 7.67 (pool delta, may include a concurrent worker) | 537.01 |

Claude Code wrote the spec file, config and Makefile target and ran them on production; Kiro wrote the spec (it touched no other file).
**M2-26 total: 7.67 credits** (529.34 → 537.01; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M3-09 · judge-sandboxes spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-03 | M3-09 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`, sub-agent `feature-requirements-first-workflow`) created `.kiro/specs/judge-sandboxes/` from the ticket (its 6 AC verbatim in a traceability table), ADRs 0013/0015/0023, the `retention` spec, the app-shell screen spec, the M2-24 demo README and the purge, job, upload and mapping code. The prompt supplied the decisions (seed through the upload and mapping-confirm paths with pinned sha256, reset through the purge cascade's steps plus deletion of the batch rows, `sandbox.reset` 03:00 UTC and `sandbox.check` 03:30 UTC, LLM forced off, the CLI with `--target prod` over `render ssh`, the admin schedules route, the banner). Output: EARS `requirements.md` (11 requirements), `design.md` (P-SBX-1/P-SBX-2 with a planted-bug table), `tasks.md` (13 groups), `.config.kiro`; `validate_spec_format` clean. Kiro flagged `numRuns`, two additions beyond the ticket (refuse an unknown workspace, idempotent provisioning) and the banner copy conflict with the design doc. Claude Code built the tasks; the as-built note in `tasks.md` lists what differs. | CLI 3.8.x | not read (headless turn; `/usage` not read before or after) | not read |

Claude Code implements the code and tests from the spec's tasks; Kiro wrote the spec (it touched no other file).

### M3-10 · accessibility-i18n spec

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-03 | M3-10 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) created `.kiro/specs/accessibility-i18n/` from the ticket (its 6 AC verbatim in a traceability table), ADRs 0012 and 0018, the i18n module, the router and the Playwright config. The prompt supplied the decisions: property **P-I18N-1** checked statically by `apps/web/scripts/check-i18n.ts` (TypeScript compiler API, `--root`, run from the web `lint` script), the `en-XA` generator and `?lng=en-XA`, `dir="auto"` + script-aware `lang` on address values, `apps/web/e2e/a11y.spec.ts` (every route × state × width × theme, the four axe tags, zero violations), the storyboard under `PLAYWRIGHT_LNG=en-XA`, the manual checks and the out-of-scope list. Output: EARS `requirements.md` (R1–R8 with AC traceability), `design.md` (checker, generator, `AddressText`/language map, spec layout, properties P1–P3 with planted bugs), `tasks.md` (14 tasks, dependency waves), `.config.kiro`. Kiro flagged: it did not read every listed file (engineering standards, design docs) so the design needs a conflict skim; the existing `apps/web/test/no-literal-strings.test.ts` overlaps the new check; `tsx` for the lint script; tasks 9 and 11 need a person or the ui-reviewer. Claude Code built the tasks from that list; as built, the address rendering reused the existing `dir="auto"` spans and extended `langOf` rather than adding an `AddressText` component, and the lint script runs `tsx` from the root dev dependencies (no lockfile change). | CLI 3.8.1 | 5.43 (pool delta, may include a concurrent worker) | 542.44 |

Claude Code implements the code, tests and evidence; Kiro wrote the spec (it touched no other file).
**M3-10 total: 5.43 credits** (537.01 → 542.44; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M3-08 · performance spec (load test)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-03 | M3-08 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`, sub-agent `feature-requirements-first-workflow`) created `.kiro/specs/performance/` from the ticket (its 6 AC verbatim in a traceability table), architecture §1 (R2, R3), ADR 0017, the M0-09 load spike, the storyboard-e2e spec and the rate limiter. The prompt supplied the decisions: Node built-ins only, `--target local\|prod`, one e2e account sharing the per-user limits (5 sessions, runner pacing, 429s counted), batch-list polling at 1 s, S1–S6 timing points, dead letters from pg-boss states plus the owner route (BL-01 7191123123), the synth 20,000-row cap. Output: EARS `requirements.md` (R1–R12 with AC traceability), `design.md` (runner modules, scenarios, report schema, properties P1–P7 with planted bugs, failure handling), `tasks.md` (18 tasks with a dependency graph), `.config.kiro`. Kiro listed five open points: no on-demand purge (AC 6), the e2e user's role for the owner-only dead-letter route, throttle waits inside S3's p95, the S5 launch-rate derivation, Render graphs taken by hand | CLI 3.8.x | 23.41 (pool delta 537.01 → 560.42, may include a concurrent worker) | 560.42 |

Claude Code built tasks 2–11 and 13 from that list (P1, P2, P3, P5, P6 as `scripts/load/lib.test.mjs`; P4 and P7 are covered by the runner's own report fields, not separate tests). Tasks 14–16 (production run, evidence numbers, cleanup) wait for the owner decision on the purge path (BL-01 7379294519) and the deploy of the CSV fix found by S2 (BL-01 7379723167). Kiro wrote the spec (it touched no other file).
**M3-08 total: 23.41 credits** (537.01 → 560.42; a pool delta that may include a concurrent worker, BL-01 7183592046).

### M3-11 · llm-labeller spec (live eval)

| Date | Ticket | Surface | What ran | Kiro | Credits | Balance |
|---|---|---|---|---|---|---|
| 2026-12-03 | M3-11 | Spec | One headless `--mode spec` turn (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace --mode spec`) updated `.kiro/specs/llm-labeller/` from the ticket: glossary terms, EARS Requirement 19 (live eval, 24 criteria) and Requirement 20 (live spend cap, 14 criteria), a "Live eval (M3-11)" design section with the report shape, the drift rule and the cost-bound argument, P-LLM-1 restated and P-LLM-2 added, and task 11 (11.1–11.7) with new dependency waves. Kiro ran `validate_spec_format` on each file and flagged its additions beyond the brief (`bound_violated`, a v2-then-v1 CI fallback, a v1-unchanged gate check). A first attempt failed with a Kiro `ClientNetworkError` before writing anything. Claude Code built tasks 11.1–11.4 and the recorder half of 11.5; the as-built note in `design.md` records the differences. Tasks 11.6 and 11.7 wait for the owner's spend approval on #60. | CLI 3.8.1 | 16.97 (pool delta, may include a concurrent worker) | 553.98 |

Claude Code wrote `evals/live.ts`, `evals/test/live-cap.test.ts` and the recorder's `run v2`; Kiro wrote the spec (it touched no other file).
**M3-11 total so far: 16.97 credits** (537.01 → 553.98; a pool delta that may include a concurrent worker, BL-01 7183592046).
