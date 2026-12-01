# Design Document

## Overview

M3-05 (ADR 0009, ADR 0019). This spec delivers the three `.kiro/hooks/` files, the `rulepack-author` custom agent, and the plain-Node scripts in `scripts/kiro/` the hooks and a shell both call. Nothing here ships a production bank pack (M2-07..M2-09 own those); the agent's output is draft evidence, compared against a committed pack and filed to `BL-01` where it's a real gap.

Fixed facts, verified on Kiro CLI 3.7.1 in this repo (M0-02 recon) and not reopened here:
- Hooks are `.kiro/hooks/*.json`, v1 format: `{"version":"v1","hooks":[{"name","trigger","matcher","action":{"type":"command","command"},"timeout","enabled"}]}`.
- `{{filePath}}`-style placeholders are not substituted. Every hook command must read the event JSON from its own stdin.
- `PostFileSave` delivers `{session_id, hook_event_name, cwd, file_path}` and fires only for the agent's own file-write tool.
- `PostTaskExec` delivers `{session_id, hook_event_name, cwd, spec_name, task_name, task_success}`, where `spec_name` is the absolute path of the spec's `tasks.md` and `task_name` is `"1. <title>"`.
- `scripts/kiro/*.mjs` are plain Node 24 ESM, no new npm dependency, each runnable two ways: with a Hook_Event JSON on stdin, or from a shell with CLI arguments. Tests live in `scripts/kiro/test/*.test.mjs` under `node:test`.

Out of scope (ticket, unchanged): new bank packs for production; steering files (M0-10).

## Architecture

```mermaid
flowchart LR
    subgraph kiro[".kiro/hooks (v1 JSON)"]
        H1["rulepack-saved.json\ntrigger: PostFileSave\nmatcher: packages/rulepacks/packs/.../*.json"]
        H2["core-saved.json\ntrigger: PostFileSave\nmatcher: packages/core/src/**/*.ts"]
        H3["spec-task-done.json\ntrigger: PostTaskExec"]
    end

    H1 -- "stdin: PostFileSave event" --> S1["scripts/kiro/rulepack-saved.mjs"]
    H2 -- "stdin: PostFileSave event" --> S2["scripts/kiro/core-saved.mjs"]
    H3 -- "stdin: PostTaskExec event" --> S3["scripts/kiro/spec-task-done.mjs"]

    S1 --> C1["npm run packs:check -w packages/rulepacks"]
    S1 --> C2["pack's own vitest file"]
    S1 --> C3["scripts/kiro/check-copied-text.mjs <pack>"]
    S2 --> C4["npm run test:property -w packages/core"]
    S3 -- "task_success true" --> C5["scripts/kiro/log-usage.mjs --spec --task --outcome"]
    S3 -- "task_success false" --> skip["no-op: Usage_Log unchanged"]

    C5 --> LOG["docs/kiro-usage.md\n## Spec task log"]
    C3 --> WORDS["words(): NFKC-lowercase runs of letters/digits"]

    CLI["shell: node scripts/kiro/rulepack-saved.mjs <path>\nnode scripts/kiro/core-saved.mjs\nnode scripts/kiro/log-usage.mjs --file ... --spec ... --task ... --outcome ...\nnode scripts/kiro/check-copied-text.mjs <pack> [capture]"] -.-> S1
    CLI -.-> S2
    CLI -.-> C5
    CLI -.-> C3

    V["scripts/kiro/validate-hooks.mjs .kiro/hooks"] --> H1
    V --> H2
    V --> H3

    AGENT[".kiro/agents/rulepack-author.md"] -- "guide URL + docs/evidence/*.txt" --> DRAFT["Draft_Pack JSON + pack test file"]
    DRAFT --> C3
```

Every hook command is a thin dispatcher: parse stdin as JSON (or, run from a shell, parse `process.argv`), extract the one or two fields it needs (`file_path`, or `spec_name`/`task_name`/`task_success`), and call the same underlying function either way. The expensive work — `npm run packs:check`, the pack's vitest file, `npm run test:property`, the word-run scan — is a single code path regardless of invocation source, which is how Requirement 2.6 and 3.4 ("same action from shell and from a Hook_Event") are satisfied: there is only one implementation, not two.

## Components and Interfaces

### Hook files (`.kiro/hooks/*.json`)

Three files, each one hook, matching the recorded v1 shape:

```json
{
  "version": "v1",
  "hooks": [{
    "name": "rulepack-saved",
    "trigger": "PostFileSave",
    "matcher": "packages/rulepacks/packs/.*\\.json$",
    "action": {
      "type": "command",
      "command": "node scripts/kiro/rulepack-saved.mjs"
    },
    "timeout": 120,
    "enabled": true
  }]
}
```

`core-saved.json` is the same shape with `matcher` on `packages/core/src/.*\\.ts$` and `command: "node scripts/kiro/core-saved.mjs"`. `spec-task-done.json` has `trigger: "PostTaskExec"`, no `matcher` (the hook itself checks `task_success` from the event body, since the matcher regex in the recorded format matches a path-like string, which `PostTaskExec` events don't carry), and `command: "node scripts/kiro/spec-task-done.mjs"`.

Per the `{{filePath}}`-not-substituted fact, no hook command ever interpolates a path into the command string; each command is a bare `node <script>.mjs` and the script reads stdin.

### `scripts/kiro/validate-hooks.mjs`

```ts
function validateHookFile(path: string): { ok: true } | { ok: false; errors: string[] };
function main(dirPath: string): never; // exits 0 if every *.json in dirPath validates, else lists failures and exits 1
```

Checks, per file: `version === "v1"`; `hooks` is a non-empty array; each entry has a non-empty `name` and `trigger` from the recorded trigger set (`PreToolUse, PermissionRequest, PostToolUse, SessionStart, Stop, SubagentStop, UserPromptSubmit, PreTaskExec, PostTaskExec, PreCompact, PostCompact, PostFileCreate, PostFileSave, PostFileDelete`); `matcher`, if present, is a string; `action.type === "command"` and `action.command` is a non-empty string; `timeout`, if present, is a positive number; `enabled`, if present, is a boolean. This is the `Hook_Validator` of Requirement 1.

### `scripts/kiro/rulepack-saved.mjs`

```ts
function packIdFromPath(filePath: string): { packId: string; version: string } | null; // null when filePath doesn't match packages/rulepacks/packs/<id>/<version>.json
async function checkPack(filePath: string, cwd: string): Promise<{ ok: boolean; findings: string[] }>;
async function main(): Promise<never>;
```

`main()` reads all of stdin; if it parses as JSON with `file_path`, uses that; otherwise falls back to `process.argv[2]` (the shell-argument form). Either way it calls `packIdFromPath`, and if it doesn't match a `Pack_File`, exits 0 (not every saved file is a pack the hook cares about — the `matcher` in the hook JSON already filters this for the `PostFileSave` trigger, but the shell form has no matcher, so the script re-checks). When it does match, `checkPack` runs, in order: `npm run packs:check -w packages/rulepacks` (spawned with a timeout and the repo root as cwd); the pack's own test file (`packages/rulepacks/test/<packId>.test.ts` via `vitest run`, matching the existing per-pack test naming in `packages/rulepacks/test/`); and `node scripts/kiro/check-copied-text.mjs <filePath>`. The script exits non-zero and prints each failing step's name the moment any step fails (fail-fast), and exits 0 only when every step passes.

### `scripts/kiro/core-saved.mjs`

```ts
async function main(): Promise<never>;
```

Reads stdin (or takes no argument from the shell — there's nothing to extract, every core save runs the same command), and spawns `npm run test:property -w packages/core`, relaying its exit code. No path-dispatch logic, unlike `rulepack-saved.mjs`, because the action doesn't vary by which core file changed.

### `scripts/kiro/spec-task-done.mjs`

```ts
function extractTaskEvent(raw: string): { specName: string; taskName: string; taskSuccess: boolean } | null;
async function main(): Promise<never>;
```

`extractTaskEvent` parses the `PostTaskExec` JSON and pulls `spec_name`, `task_name`, `task_success`, returning `null` on any missing/wrong-typed field (treated as a no-op, never a crash — a malformed event must not corrupt the log). When `taskSuccess` is `true`, `main()` calls `logUsage` from `log-usage.mjs` (imported, not re-spawned, so there's one code path) with the spec and task derived from the event; when `false` or `null`, it exits 0 having touched nothing.

### `scripts/kiro/log-usage.mjs`

```ts
export function specLabelFromPath(specNamePath: string): string; // basename of the spec's directory, e.g. ".../kiro-automation/tasks.md" -> "kiro-automation"
export function taskLabelFromTaskName(taskName: string): string; // "1. Validate hooks" -> "1. Validate hooks" (kept verbatim; only trimmed)
export function logUsage(fileContents: string, spec: string, task: string, outcome: string, date: string): string; // pure: returns the new file contents
export async function main(): Promise<never>; // CLI: --file --spec --task --outcome [--date]
```

`logUsage` is the pure core: it finds (or creates, appended at end-of-file) the `## Spec task log` section, holding a markdown table `| Date | Spec | Task | Outcome |`. It parses existing rows, and if a row already has the same `(spec, task)` pair, returns `fileContents` unchanged (Requirement 4.5/4.7, the idempotence property). Otherwise it appends exactly one well-formed row and returns the new contents. `main()` reads `--file`, `--spec`, `--task`, `--outcome` (and an optional `--date`, defaulting to today in `YYYY-MM-DD`), reads the file, calls `logUsage`, and writes the result back only if it changed (so a repeated call doesn't even touch the file's mtime unnecessarily). `spec-task-done.mjs` imports `logUsage` directly (and `specLabelFromPath`/`taskLabelFromTaskName`) rather than shelling out, so the `PostTaskExec` path and the CLI path share the identical pure function.

### `scripts/kiro/check-copied-text.mjs`

```ts
export function words(text: string): string[]; // NFKC-normalize, lowercase, split on anything that is not \p{L}\p{N}, drop empties — identical contract to packages/rulepacks/test/no-copied-text.test.ts's words()
export function copiedRun(note: string, capture: string, window?: number): string | undefined; // default window 12
export async function main(): Promise<never>; // CLI: <packFile> [captureFile]; reads the pack's rule notes, scans each against the capture
```

Reuses the exact tokenizer contract already proven in `packages/rulepacks/test/no-copied-text.test.ts` (`words`, `copiedRun`, window 12) so the hook-facing checker and the existing vitest guard can never disagree on what counts as a 12-word copied run. `main()` loads the pack JSON (same `parsePack`/`refString` shape from `@4x35/rulepacks`), the capture file (argument, or derived from the pack's declared source — for the committed-pack case, `docs/evidence/<bank>.txt`; for the fixture case in Requirement 5.6, the second argument is passed explicitly), and runs `copiedRun` over every rule's `note`. Exits 0 when no rule's note shares a 12-plus word run with the capture; exits non-zero and prints the pack id, rule id and the shared run text otherwise. When the capture file doesn't exist (gitignored `docs/evidence/*.txt`, per the existing test's documented fallback), the check is skipped with a message and exits 0 — the planted fixture at `scripts/kiro/test/fixtures/copied-pack.json` plus its committed `Synthetic_Capture` fixture is what proves the detector, independent of whether real evidence is present (Requirement 5.6, 5.7).

### `scripts/kiro/test/fixtures/copied-pack.json` and its Synthetic_Capture

A minimal valid pack (schema-conformant, one rule) whose `note` field contains a run of 12 or more words that is copied verbatim into a companion fixture `scripts/kiro/test/fixtures/synthetic-capture.txt` — both authored by this project, not derived from any third-party guide, so they can be committed (unlike the real `docs/evidence/*.txt`).

### `.kiro/agents/rulepack-author.md`

A Markdown custom agent definition (front matter + instructions, no code). Declares its two inputs (a bank guide URL, and the retrieved capture path under `docs/evidence/`) and its two outputs (a `Draft_Pack` JSON following the `packages/rulepacks/schema.ts` shape — rule references restricted to the fixed vocabulary, `effective_from` as a date or `"not_set"`, `source` URL, `retrieved` date — and a pack test file alongside it, following the existing per-pack test convention in `packages/rulepacks/test/`). Its instructions state explicitly, as the forbidding rule: never copy a sentence, logo image, or table verbatim from the guide; paraphrase every rule's rationale in the author's own words; run `node scripts/kiro/check-copied-text.mjs` on its own draft before presenting it, and revise if that check fails. This file is reviewed as authored content (Requirement 6); it has no generated-input test surface of its own, since exercising it means running a real guide through a real LLM once (Requirement 7.1), not 100+ generated cases.

## Data Models

No database table. The only persistent artifacts are text files:

- `docs/kiro-usage.md`'s `## Spec task log` section: a markdown table, columns `Date | Spec | Task | Outcome`, one row per distinct `(spec, task)` pair ever logged by `log-usage.mjs`.
- `.kiro/hooks/*.json`: the `HookFile` shape above.
- `scripts/kiro/test/fixtures/copied-pack.json` / `synthetic-capture.txt`: static fixtures.
- `docs/evidence/kiro-hooks/*` and `docs/evidence/kiro-agent/*`: screenshots, log excerpts, transcripts — unstructured evidence files, not modeled further.

```ts
type HookEvent =
  | { session_id: string; hook_event_name: "PostFileSave"; cwd: string; file_path: string }
  | { session_id: string; hook_event_name: "PostTaskExec"; cwd: string; spec_name: string; task_name: string; task_success: boolean };
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework classified most acceptance criteria as example, integration or process-evidence items: hook wiring that spawns real npm scripts (Requirement 2, 3), the custom agent's authored content (Requirement 6), and the one-time evidence capture (Requirement 7, 8) don't vary meaningfully across generated inputs or are too costly to run 100+ times, so they stay example/integration tests. Four pieces of this ticket are pure functions with a real input space and are tested as properties below: hook-file validation, the copied-text word-run detector (P-AUTH-1, the ticket's named property), and the usage logger's insertion and idempotence behavior.

### Property 1: Hook validator accepts exactly the conforming files (P1)

FOR ALL JSON values built from the v1 hook shape — a `version` string, a `hooks` array of objects each with a `name`, a `trigger` drawn from the recorded trigger set, an optional `matcher` string, an `action` of `{type: "command", command: <string>}`, an optional positive-number `timeout` and an optional boolean `enabled` — and for all structurally-broken mutations of such a value (a missing `name`, a non-string `command`, a `trigger` outside the recorded set, a `version` other than `"v1"`), THE Hook_Validator SHALL accept the value if and only if it conforms to every stated constraint, and SHALL report at least one error naming the violated constraint whenever it rejects.

**Validates: Requirements 1.2, 1.3**

### Property 2: Word tokenization matches the reference contract (P2)

FOR ALL strings — including empty strings, strings of only separators, Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics, NFC and NFD forms of the same text, and mixed-case ASCII — THE Copied_Text_Checker's `words` function SHALL return the same array as `packages/rulepacks/test/no-copied-text.test.ts`'s `words` function (NFKC-lowercased runs of `\p{L}\p{N}`, empties dropped) for the same input.

**Validates: Requirements 5.2**

### Property 3: Copied-run detection is exact (P-AUTH-1)

FOR ALL pairs of a candidate pack-note string and a capture string — generated so that some pairs are built by concatenating a random 12-or-more-word run of the capture's own words into the note (a planted copy) and some pairs share no run of that length — THE Copied_Text_Checker SHALL exit non-zero and report a shared run if and only if some run of 12 or more consecutive `words()` of the note occurs as a run in `words()` of the capture, and FOR ALL packs drafted by the Rulepack_Author_Agent and their associated Evidence_Capture, running the Copied_Text_Checker SHALL exit 0.

**Validates: Requirements 5.3, 5.4, 5.8**

### Property 4: Usage log insertion is correct and idempotent (P4)

FOR ALL well-formed `docs/kiro-usage.md`-shaped file contents (a document with zero or more existing sections, optionally already containing a `## Spec task log` table with zero or more rows for distinct `(spec, task)` pairs), and FOR ALL `(spec, task, outcome, date)` tuples of non-empty strings containing no `|` or newline, calling `logUsage` SHALL result in a `## Spec task log` table that contains exactly one row for `(spec, task)` with that `outcome` and `date`, SHALL leave every other existing row unchanged, and calling `logUsage` a second time with the same tuple on the result SHALL return the identical string as the first call (idempotence).

**Validates: Requirements 4.3, 4.4, 4.5, 4.7**

### Reflection on Redundancy

- Requirement 4.1/4.2 (the hook calls the logger only when `task_success` is true, and leaves the log untouched otherwise) is dispatch logic in `spec-task-done.mjs`, not inside `logUsage` itself; it is covered by an example test (two cases: `task_success: true` calls through, `task_success: false` does not), not folded into Property 4, because the dispatcher has no input space worth generating over — it's a single boolean branch.
- Properties 1.3 and 1.2 collapse into Property 1 as a single "accept iff conforms" statement; testing acceptance and rejection as two properties would just be the two halves of the same iff and would not catch any bug the combined property misses.
- Requirements 5.3 and 5.4 collapse into Property 3 (P-AUTH-1) the same way: "exit 0 when no run is shared" and "exit non-zero and report when one is" are the two directions of the same detector correctness statement, and Requirement 5.8 (the agent's own drafts) is the same detector applied to the agent's specific outputs rather than a logically distinct behavior — one property covers all three.
- Property 2 (tokenizer parity) is kept separate from Property 3 rather than folded in, because Property 3's generator constructs its "shared run" cases out of `words()` output directly; if the tokenizer itself were broken identically in both the generator and the implementation, Property 3 could pass for the wrong reason. Property 2 cross-checks the implementation against the independently-already-tested reference tokenizer in `packages/rulepacks/test/no-copied-text.test.ts`, closing that gap.
- Requirement 4.6 (CLI flag parsing writes to `--file`) is not a property: argument parsing is a thin, non-input-varying wrapper around the already-covered pure `logUsage`, tested with one or two example invocations.

### Test Configuration for the Properties

- **Library**: fast-check 4.10.2 (pinned, per `.kiro/steering/tech.md`), under `vitest` where the script exposes a pure function; `scripts/kiro/` has no existing vitest setup, so each property test imports its target function directly and runs under `node:test` with fast-check used as a plain library call (`fc.assert(fc.property(...), {numRuns})`), not a vitest-specific integration — fast-check works standalone under `node:test`.
- **`numRuns`**: the ticket names no number for any property. Per `.kiro/steering/specs.md`'s general floor and the design workflow's 100+-iteration minimum, every property test below runs `numRuns: 200`.
- **Domain arbitraries** (no bare `fc.string()`), in `scripts/kiro/test/arbitraries.mjs`:
  - `hookFileArb`: builds valid v1 hook JSON objects (varying number of hooks, triggers, optional fields present/absent) and a `mutateInvalid` combinator that flips one required field to be the wrong type or removes it, for Property 1.
  - `wordTextArb`: mixes Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics, NFC and NFD forms, whitespace runs of 3+, tabs and non-breaking spaces, for Property 2 (reused from the pattern in `.kiro/steering/specs.md`).
  - `noteAndCaptureArb`: for Property 3, generates a capture from `wordTextArb`-shaped words, then either (a) builds a note sharing no run of 12+ capture words, or (b) builds a note that splices in a random contiguous 12+-word run taken from the generated capture, tagging which case it is so the test can assert the expected outcome.
  - `usageLogArb`: generates a `docs/kiro-usage.md`-shaped document (existing sections, an existing `Spec task log` table with 0–20 rows of distinct `(spec, task)` pairs drawn from a small alphabet plus Unicode text) and a `(spec, task, outcome, date)` tuple, for Property 4.
- **Test files**, each implementing exactly one property with exactly one fast-check test, tagged `**Feature: kiro-automation, Property <n>: <property text>**` in a comment above the test:
  - `scripts/kiro/test/validate-hooks.property.test.mjs` — test name contains `P1`
  - `scripts/kiro/test/check-copied-text.tokenizer.property.test.mjs` — test name contains `P2`
  - `scripts/kiro/test/check-copied-text.property.test.mjs` — test name contains `P-AUTH-1`
  - `scripts/kiro/test/log-usage.property.test.mjs` — test name contains `P4`
- **Planted bug per property**, recorded with its counterexample and seed in `docs/kiro-usage.md` before the real code is restored (every property must be shown catching a bug it was meant to catch):
  - P1: the validator accepts any `trigger` string instead of checking it against the recorded trigger set, so a hook with `trigger: "OnSave"` (not in the set) is wrongly accepted.
  - P2: the tokenizer splits on `/\s+/` instead of on anything that is not `\p{L}\p{N}`, so punctuation-joined words (e.g., `"word,word"`) are wrongly merged into one token, diverging from the reference `words()`.
  - P-AUTH-1: `copiedRun` compares `window` consecutive words but forgets the NFKC normalization step, so a note and capture that share a run only after normalization (e.g., full-width vs. half-width forms, or combining-mark NFD vs. NFC) are wrongly reported as not copied.
  - P4: `logUsage` matches an existing row for the same `(spec, task)` pair by exact string equality on the already-rendered table cell instead of comparing the decoded spec/task values, so a second call with the same pair but a different `date` or `outcome` wrongly appends a duplicate row instead of being recognized as the same pair (idempotence breaks for any outcome/date variation).

## Error Handling

- `validate-hooks.mjs` on a malformed `.kiro/hooks/*.json` file (invalid JSON, or valid JSON failing the schema check): prints the file path and every violated constraint, exits 1. Never silently skips a file.
- `rulepack-saved.mjs` on a `file_path` that doesn't match `packages/rulepacks/packs/<id>/<version>.json`: exits 0 (not an error — the hook simply has nothing to do for this save).
- `rulepack-saved.mjs` when `packs:check`, the pack's tests, or `check-copied-text.mjs` fail: prints which step failed and its output, exits with that step's non-zero code (fail-fast, no partial retry).
- `core-saved.mjs` when `test:property` fails: relays its exit code and output unchanged.
- `spec-task-done.mjs` on a `PostTaskExec` event missing `spec_name`, `task_name` or `task_success`, or with `task_success` false: exits 0 having called nothing — a malformed or unsuccessful event is never treated as a failure of the hook itself, only as "nothing to log."
- `log-usage.mjs` CLI when a required flag (`--file`, `--spec`, `--task`, `--outcome`) is missing: prints which flag is missing, exits 1, writes nothing.
- `check-copied-text.mjs` when the capture file doesn't exist (the expected state for gitignored `docs/evidence/*.txt`): prints a skip message, exits 0 — matching the existing `no-copied-text.test.ts` fallback, so a fresh checkout without evidence captures never fails this check by default. The fixture-based test (Requirement 5.6) is unaffected since its capture is committed.
- `check-copied-text.mjs` when a word-run is found: exits 1, printing the pack id, rule id, and the shared run text so a reviewer can see exactly what was copied.

## Testing Strategy

**Unit tests** (`scripts/kiro/test/*.test.mjs`, `node:test`), covering examples, dispatch logic and error paths the properties above don't target directly:
- `validate-hooks.test.mjs`: the three committed hook files each validate; a hand-written malformed example (wrong `version`) is rejected with a listed reason; running the CLI on `.kiro/hooks` exits 0 (Requirement 1.4).
- `rulepack-saved.test.mjs`: a `file_path` outside `packages/rulepacks/packs/` exits 0 doing nothing; a `PostFileSave` JSON on stdin and a CLI path argument for the same pack path trigger the identical sequence of checks (Requirement 2.6, via a mocked `checkPack`); a planted invalid pack in a temp copy of the tree makes `packs:check` fail and the script exits non-zero (Requirement 2.5).
- `core-saved.test.mjs`: stdin JSON and no-argument shell invocation both run `test:property` (Requirement 3.4); a planted failing property test in a temp copy makes the script exit non-zero (Requirement 3.3).
- `spec-task-done.test.mjs`: `task_success: true` calls `logUsage` with the derived spec/task (Requirement 4.1); `task_success: false` leaves a sample `docs/kiro-usage.md` byte-identical (Requirement 4.2); a malformed event (missing `spec_name`) is treated as a no-op, not a crash.
- `log-usage.test.mjs`: the CLI form with `--file`/`--spec`/`--task`/`--outcome` writes to the named file (Requirement 4.6); a missing flag exits 1 without writing.
- `check-copied-text.test.mjs`: running on `scripts/kiro/test/fixtures/copied-pack.json` against `synthetic-capture.txt` exits non-zero and names the shared run (Requirement 5.6); running on every committed pack against its real `docs/evidence/*.txt` capture exits 0 when the capture is present, and prints a skip message and exits 0 when it is absent (Requirement 5.5).
- `validate-hooks.test.mjs` (CLI-level) and the ticket's own validation gate commands are exercised once as written in the ticket, not reproduced as additional unit tests.

**Property tests**: Properties P1, P2, P-AUTH-1 and P4 as specified above, each `numRuns: 200`, each with a planted-bug record in `docs/kiro-usage.md`.

**Out of this spec's test scope** (one-time process evidence, not automated): exercising `rulepack-author` once in real Kiro on one launch pack's guide source (Requirement 7.1), the resulting transcript and draft-vs-committed comparison (Requirement 7.1–7.3), the per-hook screenshot or log excerpt (Requirement 7.4), and confirming the `spec-task-done` hook's row appears in `docs/kiro-usage.md` after firing in real Kiro (Requirement 7.5) — these are captured as evidence files and a usage-log row, per the ticket's Validation Gate and Handoff, not as part of `node --test scripts/kiro/test/`.

## Requirements Traceability

| Requirement | Design element |
|---|---|
| R1 (hook files, validator) | Hook files (Components); `validate-hooks.mjs`; Property 1 (P1); `validate-hooks.test.mjs` |
| R2 (pack saved hook) | `rulepack-saved.mjs` (Components); Error Handling; `rulepack-saved.test.mjs` |
| R3 (core saved hook) | `core-saved.mjs` (Components); Error Handling; `core-saved.test.mjs` |
| R4 (spec task usage log) | `spec-task-done.mjs`, `log-usage.mjs` (Components); Property 4 (P4); `spec-task-done.test.mjs`, `log-usage.test.mjs` |
| R5 (copied-text check, P-AUTH-1) | `check-copied-text.mjs` (Components); Property 2 (P2), Property 3 (P-AUTH-1); fixture files; `check-copied-text.test.mjs` |
| R6 (rulepack-author agent) | `.kiro/agents/rulepack-author.md` (Components) |
| R7 (agent exercise and evidence) | Testing Strategy — Out of this spec's test scope; `docs/evidence/kiro-agent/`, `docs/evidence/kiro-hooks/` |
| R8 (spec and usage record) | This document and its siblings; `docs/kiro-usage.md` session row |
| R9 (script tests) | All `scripts/kiro/test/*.test.mjs` above; Node-builtin-only is a static/lint fact enforced by code review, not a runtime test |

## As-built notes (M3-05)

Claude Code implemented the tasks from this spec; these notes record where the build differs from the design
above, and why. The requirements are unchanged.

- **No `spec-task-done.mjs`.** The ticket names `node scripts/kiro/log-usage.mjs` as the hook's command, so the
  dispatcher is `log-usage.mjs --event-stdin` (`entryFromEvent`): `spec` is the directory of `spec_name`, `task`
  the leading number of `task_name` (`"2.1 Title"` → `2.1`, title kept in its own column), and only
  `task_success: true` is logged. Any other event or a failed task exits 0 with the file unchanged (R4.1, R4.2).
- **Hooks read stdin only when told to.** Each hook command passes `--event-stdin`; without it a script takes
  shell arguments and never reads stdin, so a shell or CI run cannot block on an open pipe. An unreadable event
  exits 2.
- **`check-copied-text.mjs` has no `@4x35/rulepacks` import** (no build needed; it also checks the agent's draft,
  a fixture file and a transcript). It checks every string of the file except the bibliographic fields of
  `sources[]` (`id`, `url`, `title`, `docVersion`, `retrieved`, `evidence`), not only rule notes. Captures come
  from the file's `sources[].evidence` (a fixture file with `"pack": "<id>@<version>"` uses that pack's sources):
  `docs/evidence/sources.json#<id>` → `docs/evidence/<local_file basename>.txt`; a `.txt` path is used as is;
  a `schema` source, a source whose download failed, or our own document (`docs/evidence/datasets.md`) has no
  guide text and is skipped. Explicit captures can be passed after the file.
- **A missing capture is exit 3, not a silent pass.** The Validation Gate runs the check on every committed pack;
  a skip there would prove nothing. The node tests that need real captures skip with a message when they are
  absent (CI), as `no-copied-text.test.ts` does; BL-01 7270979123 tracks the CI gap.
- **Fixtures:** `synthetic-guide.txt` (our own text), `copied-pack.json` (a note repeats 14 of its words) and
  `clean-pack.json` (a paraphrase of the same capture, exit 0).
- **`log-usage.mjs`:** the table is `| Date | Spec | Task | Title | Outcome |` and lives in a committed
  `## Spec task log` section near the top of `docs/kiro-usage.md`; the script never creates it (a missing table is
  exit 2), so every call adds at most one line. Usage errors exit 2, not 1.
- **`rulepack-saved.mjs`:** "the pack's tests" are `test/loader.test.ts` plus `test/<id>.test.ts` when it exists
  (fixtures under `packs/<id>/fixtures/` are read by that file). With no argument it checks every pack. Steps are
  fail-fast. `--root <dir>` runs against a copy of the tree (the planted-failure tests).
- **`core-saved.mjs`:** `packages/core` had no `test:property` script; it is
  `vitest run .property.test.ts .prop.test.ts`.
- **Triggers** accepted by the validator also include `SessionEnd` (CLI V3, M0-02 recon). The validator also
  rejects unknown keys, a `{{…}}` placeholder in a command, a `scripts/kiro/*.mjs` that does not exist and a
  duplicate hook name.
- **Tests:** one file per script area (`validate-hooks`, `check-copied-text`, `log-usage`, `hooks` for
  `rulepack-saved` + `core-saved`), each holding its property next to its examples; `arbitraries.mjs` was not
  needed. `node --test scripts/kiro/test/` (the gate's form) resolves the directory to `scripts/kiro/test/index.js`,
  which imports every `*.test.mjs`: Node 24 does not expand a directory argument.
- **P2 oracle:** `no-copied-text.test.ts` cannot be imported under `node:test` (it calls vitest's `describe` at
  load), so P2 compares `words()` with an independent code-point tokenizer written in the test.
- **Planted bugs** (each property caught its bug; the real code was restored):

  | Property | Planted bug | Caught | Seed | Counterexample |
  |---|---|---|---|---|
  | P1 | validator accepts any string `trigger` | yes | -1568068645 | one hook with `trigger: "NotATrigger"` |
  | P2 | tokenizer splits on whitespace (`/\s+/`) | yes | -585793178 | `"No."` gave `["no."]`, the contract `["no"]` |
  | P2 | tokenizer drops the NFKC step (the bug the design planned for P-AUTH-1) | yes | -1960975388 | `"é"` (NFD) |
  | P-AUTH-1 | off-by-one: runs of 13 words compared, so an exact 12-word copy is missed | yes | 1651576383 | 12 copied words, nothing around them |
  | P-AUTH-1 | NFKC step dropped | **no** | n/a | P-AUTH-1's generator uses an ASCII word pool, so normalisation is P2's job (P2 above catches it) |
  | P4 | repeat detection compares the whole rendered row, not (spec, task) | yes | 1508203172 | row `(a, 1, A, done)`, then `(a, 1, 0, done)` appended a duplicate |

  P4's first generator rarely repeated an existing (spec, task) pair, and the P4 plant was **not** caught on the
  first try; the generator now reuses an existing pair in about half of the runs, and the plant is caught.
  P2 and P-AUTH-1 plants ran in a scratch copy of `scripts/kiro/` (the agent run was using the real files).
