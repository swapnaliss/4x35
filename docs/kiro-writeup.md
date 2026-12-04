# How Kiro built 4x35

4x35 was built with Kiro for specs, steering, hooks, a custom agent, MCP, a power and a Crew app. Claude Code
executed the tickets around them. The raw log of every Kiro action is [docs/kiro-usage.md](kiro-usage.md), and the
design record is [ADR `0019`](adr/0019-kiro-surfaces.md).

Every number on this page comes from [docs/evidence/kiro-stats.json](evidence/kiro-stats.json), which
[scripts/kiro-stats.mjs](../scripts/kiro-stats.mjs) computes from the tracked tree. Re-run it with
`node scripts/kiro-stats.mjs --out docs/evidence/kiro-stats.json --check-properties`. The page is checked with
`node scripts/kiro-stats.mjs --check-doc docs/kiro-writeup.md`, which fails on a number that is not in the stats
file or a link that is not a tracked file.

## Specs

**What.** One spec per capability in `.kiro/specs/<capability>/`: EARS `requirements.md`, a `design.md` with named
correctness properties and a planted-bug table, and a `tasks.md` checklist. There are 39 specs with 554
requirements and 1270 tasks. Of those tasks, 944 are ticked. 23 specs have every task ticked and 8 have none ticked.
The unticked specs are mostly ones written after the code (`export`, `storyboard-e2e`), or ones whose code was
built from the task list but never ticked back (`accessibility-i18n`, `security-baseline`). The count reports the
checkboxes as they are. It does not mean that work is missing.

**Why.** Work on a capability starts from its spec's tasks, so Kiro is part of the process, not decoration. Most
specs came from one headless `kiro-cli chat --mode spec` turn that was given the ticket, the ADRs and the
implementation decisions. Claude Code then built the tasks and wrote an "As-built notes" section where the code
differs from the spec.

**Evidence.** The spec rows in [docs/kiro-usage.md](kiro-usage.md) (Spec: 59 rows) and the specs themselves:

| Spec | Requirements | Tasks | Ticked |
|---|---|---|---|
| [accessibility-i18n](../.kiro/specs/accessibility-i18n/requirements.md) | 8 | 24 | 0 |
| [accuracy-eval](../.kiro/specs/accuracy-eval/requirements.md) | 24 | 72 | 72 |
| [api-tokens](../.kiro/specs/api-tokens/requirements.md) | 14 | 37 | 37 |
| [column-mapping](../.kiro/specs/column-mapping/requirements.md) | 22 | 48 | 45 |
| [confidence](../.kiro/specs/confidence/requirements.md) | 16 | 31 | 4 |
| [dataset-lookup](../.kiro/specs/dataset-lookup/requirements.md) | 13 | 35 | 35 |
| [domain-core](../.kiro/specs/domain-core/requirements.md) | 9 | 19 | 19 |
| [evals](../.kiro/specs/evals/requirements.md) | 15 | 27 | 27 |
| [export](../.kiro/specs/export/requirements.md) | 23 | 40 | 0 |
| [health-report](../.kiro/specs/health-report/requirements.md) | 16 | 21 | 0 |
| [identity](../.kiro/specs/identity/requirements.md) | 11 | 43 | 30 |
| [ingest](../.kiro/specs/ingest/requirements.md) | 6 | 10 | 0 |
| [ingest-csv](../.kiro/specs/ingest-csv/requirements.md) | 15 | 36 | 36 |
| [ingest-mt101](../.kiro/specs/ingest-mt101/requirements.md) | 10 | 29 | 29 |
| [ingest-pain001](../.kiro/specs/ingest-pain001/requirements.md) | 15 | 36 | 34 |
| [ingest-xlsx](../.kiro/specs/ingest-xlsx/requirements.md) | 14 | 44 | 44 |
| [jobs](../.kiro/specs/jobs/requirements.md) | 8 | 12 | 12 |
| [judge-sandboxes](../.kiro/specs/judge-sandboxes/requirements.md) | 11 | 48 | 0 |
| [kiro-automation](../.kiro/specs/kiro-automation/requirements.md) | 9 | 28 | 28 |
| [kiro-power](../.kiro/specs/kiro-power/requirements.md) | 12 | 26 | 24 |
| [llm-labeller](../.kiro/specs/llm-labeller/requirements.md) | 20 | 57 | 57 |
| [mcp-server](../.kiro/specs/mcp-server/requirements.md) | 14 | 30 | 30 |
| [observability](../.kiro/specs/observability/requirements.md) | 9 | 14 | 13 |
| [packs-continental](../.kiro/specs/packs-continental/requirements.md) | 12 | 37 | 37 |
| [packs-nordic](../.kiro/specs/packs-nordic/requirements.md) | 19 | 38 | 38 |
| [parsers-asia-mideast-brazil](../.kiro/specs/parsers-asia-mideast-brazil/requirements.md) | 16 | 24 | 24 |
| [parsers-europe-us](../.kiro/specs/parsers-europe-us/requirements.md) | 16 | 21 | 21 |
| [payment-file-link](../.kiro/specs/payment-file-link/requirements.md) | 15 | 42 | 37 |
| [performance](../.kiro/specs/performance/requirements.md) | 13 | 38 | 0 |
| [persistence](../.kiro/specs/persistence/requirements.md) | 11 | 12 | 12 |
| [preflight](../.kiro/specs/preflight/requirements.md) | 17 | 54 | 9 |
| [privacy-attribution](../.kiro/specs/privacy-attribution/requirements.md) | 12 | 32 | 32 |
| [retention](../.kiro/specs/retention/requirements.md) | 10 | 13 | 13 |
| [review](../.kiro/specs/review/requirements.md) | 31 | 56 | 56 |
| [rule-packs](../.kiro/specs/rule-packs/requirements.md) | 10 | 41 | 41 |
| [security-baseline](../.kiro/specs/security-baseline/requirements.md) | 14 | 17 | 0 |
| [storyboard-e2e](../.kiro/specs/storyboard-e2e/requirements.md) | 10 | 30 | 0 |
| [structuring-core](../.kiro/specs/structuring-core/requirements.md) | 13 | 22 | 22 |
| [synthetic-data](../.kiro/specs/synthetic-data/requirements.md) | 21 | 39 | 26 |

### Worked example: `ingest-pain001`

1. **Requirements (EARS).** [requirements.md](../.kiro/specs/ingest-pain001/requirements.md), `Requirement 7`:
   "IF the input contains `<!DOCTYPE`, THEN THE Pain001_Reader SHALL reject the input before any other parsing
   (`P-XML-4`)."
2. **Design.** [design.md](../.kiro/specs/ingest-pain001/design.md), property `P-XML-4`: for all generated inputs
   that contain `<!DOCTYPE` (any letter case, any position, UTF-8 or UTF-16 with or without a BOM), the reader
   returns `ingest.pain001.doctype_forbidden` and the parser is never invoked. The planted-bug table records the
   wrong implementation it must catch: a reader that decodes and scans before looking for the DOCTYPE.
3. **Tasks.** [tasks.md](../.kiro/specs/ingest-pain001/tasks.md), task `5.5`: the property test, its run count,
   the `scanXml` spy and the planted bug.
4. **Test.** [pain001.property.test.ts](../packages/formats/src/pain001/pain001.property.test.ts), the `P-XML-4`
   block.
5. **PR.** [#99](https://github.com/swapnaliss/4x35/pull/99), the pain.001 reader and byte-splice writer.

The design and tasks for this spec were written in a Kiro IDE spec session (see [IDE](#ide)).

## Steering

`.kiro/steering/` holds 8 files. Kiro authored all of them in headless sessions, from the ADRs, the engineering
standards and the design README (M0-10 and M1-06 in the usage log). Claude Code then reviewed them against the
sources, and the usage log lists each review edit.

| File | Rule it holds |
|---|---|
| [product.md](../.kiro/steering/product.md) | What the product is and is not, and the wording rules (results are "checked against" a pack version, never a forecast of what a bank decides) |
| [tech.md](../.kiro/steering/tech.md) | Stack and pinned versions |
| [structure.md](../.kiro/steering/structure.md) | Workspace layout and module boundaries (`packages/core` is pure) |
| [iso20022-addresses.md](../.kiro/steering/iso20022-addresses.md) | `PstlAdr` field lengths, hybrid rules, the elements `pain.001.001.03` lacks. Loaded only by `fileMatch` on `packages/core/**` and `packages/rulepacks/**` |
| [never-invent.md](../.kiro/steering/never-invent.md) | Every value has provenance, nothing is truncated, and dataset values need a unique match |
| [engineering-standards.md](../.kiro/steering/engineering-standards.md) | The rules every ticket follows |
| [specs.md](../.kiro/steering/specs.md) | How a spec is written here: EARS, named properties with planted bugs, the headless spec command |
| [design.md](../.kiro/steering/design.md) | Design-system rules for UI specs |

**Load check** (usage log, M0-10): before any tool call, Kiro listed the `inclusion: always` files in its context.
The `fileMatch` file appeared only after Kiro read a path under `packages/core`.

## Hooks

There are 3 hooks in `.kiro/hooks/`:

- [rulepack-saved](../.kiro/hooks/rulepack-saved.json): when a rule pack JSON is saved, it runs the schema check
  and the pack tests.
- [core-saved](../.kiro/hooks/core-saved.json): when a `packages/core` source file is saved, it runs the property
  tests.
- [spec-task-done](../.kiro/hooks/spec-task-done.json): when Kiro completes a spec task, it appends a row to the
  usage log's spec task log.

**Evidence that they fired in real Kiro CLI:** [docs/evidence/kiro-hooks/README.md](evidence/kiro-hooks/README.md),
with the hook logs and session transcripts. Two limits are recorded as found. `PostFileSave` fires only for the
agent's own write tool. One run, where two hooks overlapped, failed on a vitest timeout, and that failure is kept in
[core-saved-overlap-failure.log](evidence/kiro-hooks/core-saved-overlap-failure.log). The spec-task log in
[docs/kiro-usage.md](kiro-usage.md) has 1 row, which the hook wrote.

## Custom agent

There is 1 custom agent, [rulepack-author](../.kiro/agents/rulepack-author.md). It drafts a bank rule pack from a
public guide and a local capture of it. A copied-text guard,
[check-copied-text.mjs](../scripts/kiro/check-copied-text.mjs) (property `P-AUTH-1`), blocks any reproduced run of
the guide's text, because bank guide text is never copied into the repo.

One recorded run drafted a pack and synthetic fixture cases from the PMPG hybrid address guide. The draft parsed
with the pack schema and passed the guard, and the agent ran the guard on its own output before it answered.
Evidence: [comparison.md](evidence/kiro-agent/comparison.md) and [transcript.txt](evidence/kiro-agent/transcript.txt).
The draft is evidence only. No committed rule pack was authored by the agent: the shipped packs were encoded by
Claude Code from their spec tasks.

## MCP

The project's own MCP server ([apps/mcp](../apps/mcp/README.md)) is wired into Kiro through
[.kiro/settings/mcp.json](../.kiro/settings/mcp.json) (stdio, `node apps/mcp/dist/server.js`, no env values). It
exposes `list_packs`, `structure_address`, `preflight_pain001` and `explain_rule`, and it opens no network socket
(property `P-MCP-3`).

Kiro called these tools for real through the power, which bundles the same server: the
[power transcript](evidence/kiro-power/transcript.txt) shows Kiro calling `list_packs`, `preflight_pain001` and
`explain_rule`. The M0-02 spike first proved that Kiro can call a stdio MCP server with a `${VAR}` env reference
(usage log, MCP settings: 1 row). The server's own contract and property tests are in `apps/mcp/test/`.

## Property-based testing

Properties are named in each spec's `design.md`, and fast-check tests implement them. Each property names a
planted bug that its test must catch. The design's planted-bug table records the counterexample and seed. Kiro
itself wrote and ran property tests in the M0-02 spike, and when a deliberate bug was planted it reported the
counterexample, seed and shrink (usage log, PBT: 2 rows).

The stats script maps every property named in a spec to its test files: first by the property's id in a test
file, then by a test file named in the property's section, then by a test file the spec names that carries the
short id. It found 152 named properties. 140 map to a test file, across 91 test files. The full mapping, with how
each one was matched, is `property_map` in [kiro-stats.json](evidence/kiro-stats.json).

These properties have no test file. They are reported, not built here:

| Spec | Property | Why |
|---|---|---|
| accessibility-i18n | Property 3: P3 address values keep script, direction and text | As built, address values reuse the existing `dir="auto"` spans and an extended `langOf`, which has example tests only ([as-built note](kiro-usage.md)) |
| ingest | Property 2: Country comes only from a span (P-country-span-only) | Superseded: M2-10 replaced the thin-slice country structurer and deleted its test. The never-invent property of `structuring-core` covers country values now, but the `ingest` spec still names the old property |
| performance | Property 4: Throttle accounting conserves counts and adds wait time | Not built: the runner reports throttling in its own report fields and has no separate function to test (M3-08 note in the usage log) |
| performance | Property 7: Summary line reports every target's measured number and verdict word | Not built, for the same reason |
| storyboard-e2e | Property 1: Env validation finds the first missing variable | Not built: the helpers stayed inline in the storyboard spec ([as-built note](../.kiro/specs/storyboard-e2e/tasks.md)) |
| storyboard-e2e | Property 2: Healthz parsing is total and sha is present only when healthy | Not built (same note) |
| storyboard-e2e | Property 3: Run IDs are distinct and safely shaped | Not built (same note) |
| storyboard-e2e | Property 4: Appending the run column preserves everything else | Not built (same note) |
| storyboard-e2e | Property 5: Suffixing MsgId changes only MsgId | Not built (same note) |
| storyboard-e2e | Property 6: Every-tenth selection is periodic | Not built (same note) |
| storyboard-e2e | Property 7: Evidence entries always have a valid, traceable shape | Not built (same note) |
| storyboard-e2e | Property 8: sha256 comparison agrees with recomputation and is byte-sensitive | Not built (same note) |

## Powers

The `4x35` power ([integrations/kiro-power](../integrations/kiro-power/README.md): `plugin.json`, `mcp.json`,
`skills/`) runs locally over stdio with the bundled rule packs, so no data leaves the machine. It was installed
into Kiro CLI, and its `check-payment-file` skill ran on a synthetic pain.001 file. Kiro loaded the skill, called
the tools and answered "checked against `cbpr-plus-generic@1.1.0`". That run was re-recorded on the current packs
before submission. Evidence: [docs/evidence/kiro-power/README.md](evidence/kiro-power/README.md),
[transcript.txt](evidence/kiro-power/transcript.txt) and [kiro-cli-run.png](evidence/kiro-power/kiro-cli-run.png).
The usage log has 5 Power rows.

**Placeholder (owner):** a Kiro IDE screenshot of the installed power, to be saved as
`docs/evidence/kiro-power/kiro-ide-power.png`. It is not in the repo yet.

## Crew

The Crew app lives in its own public repo, [swapnaliss/4x35-crew](https://github.com/swapnaliss/4x35-crew)
(Apache-2.0), with its own `.kiro/` (steering and the `crew-app` spec Kiro wrote). It is a thin client of the
public API, and its token holds two scopes: upload, and read a batch summary. Its replies carry counts only, never
a name or an address. Properties `P-CREW-1` (no field value in any reply) and `P-CREW-2` (exactly two scopes) are
tested by replaying recorded real API responses: [docs/evidence/crew/README.md](evidence/crew/README.md).

**Live run on production.** Kiro Crew ran the app in its web dashboard chat with one synthetic CSV upload. The
reply gave counts per country and "checked against" a pack, plus a review link. The upload wrote an audit row with
`actor_kind = token`, matched to batch `76ab955b` and audit row `337d8f8e`. Evidence:
[notes.md](evidence/crew/notes.md) and [reply.png](evidence/crew/reply.png). The usage log has 2 Crew rows (the
M0-02 gateway spike and this run).

## IDE

The usage log has 1 Kiro IDE row: the `ingest-pain001` spec session (M2-03), where the IDE's spec orchestrator
wrote `design.md` and `tasks.md`. Every other logged Kiro action ran in Kiro CLI or Kiro Crew. The IDE was used
much less than the CLI, because headless CLI turns could be scripted from a ticket, and their credits could be read
before and after each turn.

**Placeholder (owner):** IDE screenshots (the power screenshot under [Powers](#powers), and any IDE spec session).

## CLI

Most logged work used `kiro-cli`, headless: `--mode spec` for spec authoring, and
`--no-interactive --trust-all-tools --trust-workspace` for steering, hook, agent and power runs. The power runs used
a narrower `--trust-tools` list with no shell. Versions seen in the log: CLI 3.5.0, 3.6.2, 3.7.1, 3.8.0 and 3.8.1,
and Crew 0.15.0 and 0.14.1.

**Spend.** The usage log has 76 rows: 74 Kiro actions across 48 tickets, plus 1 spec task row from the hook. Credits
were read with `/usage` before and after each action. The last pool reading in the log is 574.82 credits used of the
`kiroween26` pool of 4000 (14.37 %). Per-ticket figures in the log are pool deltas and can include a concurrent
worker, so they are not summed here.

## Web

Kiro Web was not used. The usage log has 0 Kiro Web rows.

## Kiro and other tools

Kiro wrote the specs, the steering, the hook configuration, the agent's drafts and the Crew app's spec, and it ran
the power and the Crew app. Claude Code (Anthropic) executed the tickets: branches, implementation from the spec
tasks, test runs, PRs and independent review. It also wrote the "As-built notes" where code differs from a spec.
Claude drafted the hand-labelled accuracy reference set, and the owner sample-reviewed it. The in-app LLM labeller is
opt-in, and its only real spend in the build was the live eval, at USD 0.029626. This matches the README's
"AI tools used" section. No code from any earlier project was used.

## Gaps reported, not built

- The properties listed under [Property-based testing](#property-based-testing) that have no test file.
- The Kiro IDE screenshot of the power (owner).
- Kiro Web: not used.
