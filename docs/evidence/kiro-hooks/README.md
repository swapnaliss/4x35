# Kiro hooks: evidence that each hook fired in real Kiro (M3-05)

Kiro CLI 3.7.1, headless (`kiro-cli chat --no-interactive --trust-all-tools --trust-workspace`), on this
repository, 2026-12-01. Every hook script appends to `$KIRO_HOOK_LOG` when it is set: the stdin event Kiro sent,
each command it ran with its output, and its exit status. Each entry is tagged with `$KIRO_SESSION_ID`, which only
Kiro sets for a hook command. The sessions ran with `KIRO_HOOK_LOG` pointing at a scratch file. The logs here are
excerpts of those files with local paths replaced by `<repo>`, `<home>` and `<tmp>`.

| Hook | Trigger | What made it fire | Evidence | Result |
|---|---|---|---|---|
| `rulepack-saved` | `PostFileSave` on `packages/rulepacks/packs/<id>/<version>.json` | the agent wrote `packages/rulepacks/packs/_test/0.0.1.json` back unchanged with its file-write tool | `rulepack-saved.log`, `hooks-session-run2.transcript.txt` | `packs:check` 3/3 packs, `loader.test.ts` 12/12, exit 0 |
| `core-saved` | `PostFileSave` on `packages/core/src/**/*.ts` | the agent wrote `packages/core/src/json.ts` back unchanged | `core-saved.log`, `hooks-session-core.transcript.txt` | `test:property` 37/37, exit 0 |
| `spec-task-done` | `PostTaskExec` | Kiro ran task 7.1 of `.kiro/specs/kiro-automation/` in spec mode | `spec-task-done.log`, `spec-task-session.transcript.txt`, and the row in `docs/kiro-usage.md` § Spec task log | row `kiro-automation · 7.1 · done` appended |

The file writes were byte-identical (`git status` stayed clean). This matches the M0-02 finding that
`PostFileSave` fires only for the agent's own write tool.

`core-saved-overlap-failure.log` is the first attempt, kept as found. One agent turn saved the pack and then
the core file, so Kiro ran the two hooks at the same time. On the loaded shared machine, the core property test
`P-chunking-covers-once` hit vitest's 5 s default timeout, and the hook reported `exit=1`. That run shows a failing
hook is reported, not hidden. Saving the core file in a session of its own passed (`core-saved.log`). See BL-01
7301083692 and 7281220966.

The task-7.1 session also ran `node --test scripts/kiro/test/`. Those tests call `log-usage.mjs` with synthetic
`sess_test` events, and they wrote into the same log; `spec-task-done.log` keeps only the entries from Kiro's own
event. Since then, the test helper clears `KIRO_HOOK_LOG` for the scripts it runs.

Reproduce from a shell (the same action Kiro runs; the event goes on stdin):

```bash
echo '{"hook_event_name":"PostFileSave","file_path":"'"$PWD"'/packages/core/src/json.ts"}' \
  | KIRO_HOOK_LOG=/tmp/hooks.log node scripts/kiro/core-saved.mjs --event-stdin
```
