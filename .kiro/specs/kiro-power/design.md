# Design Document

## Overview

M3-03 (ADR 0019) adds `integrations/kiro-power/`, a Kiro power that wraps the local MCP server from M3-02 so a Kiro user can check payment-file addresses with no data leaving the machine. It adds no MCP tool, no LLM use and no dataset use. It also adds `.kiro/settings/mcp.json` at the repo root for the project's own server.

Out of scope (ticket): publishing beyond the GitHub path, new MCP tools, LLM or dataset use in the power.

## Decisions

These were fixed before this spec was written.

1. **Layout.** `integrations/kiro-power/` holds `plugin.json`, `mcp.json`, `skills/{check-payment-file,structure-address,explain-rule}/SKILL.md`, `README.md`, `package.json`, `scripts/build.ts`, `scripts/validate.ts`, `test/power.test.ts`, and the committed build output `server/`.
   - `plugin.json`: `$schema` `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`, `name` `4x35`, `version` `0.1.0`, `description`, `author {name}`, `keywords[]`, `license` `Apache-2.0`.
   - `mcp.json`: `$schema` `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`, `mcpServers."4x35"` = `{"type":"stdio","command":"node","args":["server/4x35-mcp.mjs"]}`. No `env`, no URL.
   - Skill front matter: `name` (equal to the directory name) and `description`.
2. **Working directory (measured on kiro-cli 3.8.0).** An installed power is a copy at `~/.kiro/powers/installed/<name>/`, and its stdio server starts with that directory as working directory. The relative `server/4x35-mcp.mjs` therefore resolves inside the power. A relative `path` given to `preflight_pain001` would also resolve inside the power, so the `check-payment-file` skill passes an absolute path.
3. **Build.** `npm run build -w integrations/kiro-power` re-bundles the M3-02 entry with esbuild into one ESM file `server/4x35-mcp.mjs`, with every third-party package inlined (SDK, zod, sax). It copies `apps/mcp/dist/packs/**`, `LICENSE` and `NOTICE`, and writes `server/THIRD-PARTY-NOTICES.txt` with the licence text of each bundled package. The build fails when a bundled package's licence is not permissive. `server/` is committed, so an install from GitHub or a local path needs no `npm install`. esbuild is resolved through `apps/mcp`'s declared dev dependency; `package-lock.json` is not changed.
4. **Validator.** `scripts/validate.ts [--dir <power dir>]` checks the Power_Format recorded in M0-02. It exits 1 with one line per problem.
5. **Tests.** vitest with the MCP SDK client 1.32.2. P-PWR-1 is one property with two halves.
6. **Skill wording.** Fixed in Requirement 5 and in "Skills" below.
7. **Repo wiring.** `.kiro/settings/mcp.json` is `{"mcpServers":{"4x35":{"command":"node","args":["apps/mcp/dist/server.js"],"disabled":false}}}`.
8. **Evidence.** `kiro-cli powers install integrations/kiro-power`, then `check-payment-file` run once headless with `--agent-engine v3` on the synthetic file. The transcript goes to `docs/evidence/kiro-power/`. The IDE screenshot is an owner step.

## Architecture

```mermaid
flowchart TB
    subgraph build["npm run build -w integrations/kiro-power"]
        mcpdist["apps/mcp/dist/server.js\nand dist/packs"] --> builder["scripts/build.ts\nesbuild, copy, licences"]
        builder --> srv["server/4x35-mcp.mjs\nserver/packs/**\nserver/THIRD-PARTY-NOTICES.txt\nLICENSE, NOTICE"]
    end
    subgraph power["integrations/kiro-power (committed)"]
        pj["plugin.json"]
        mj["mcp.json"]
        sk["skills/*/SKILL.md"]
        srv
    end
    val["scripts/validate.ts"] --> power
    tests["test/power.test.ts"] --> power
    tests --> repo[".kiro/settings/mcp.json"]
    kiro["Kiro install\n~/.kiro/powers/installed/4x35"] --> power
    mj -->|"node server/4x35-mcp.mjs, cwd = power dir"| srv
```

- The power contains no source of its own for the server. The server is the M3-02 code, bundled.
- The power makes no change to `apps/mcp`. The M3-02 packs loader finds `dist/packs` by walking up from its own file; the builder therefore places the packs where that walk finds them from `server/4x35-mcp.mjs` (`server/packs/<id>/<version>.json`). The builder verifies this by loading each copied pack with the M3-02 pack loader path before it finishes. If the walk does not find the directory, the build fails and the design needs a follow-up in M3-02 (open question below).

## Components and Interfaces

### `scripts/build.ts`

1. Check that `apps/mcp/dist/server.js` and `apps/mcp/dist/packs` exist. If not, exit 1 naming the path.
2. Bundle `apps/mcp/src/cli.ts` with esbuild (`bundle`, `platform: node`, `target: node24`, `format: esm`, no externals, `define __MCP_VERSION__` from `apps/mcp/package.json`), banner `#!/usr/bin/env node`, to `server/4x35-mcp.mjs`. A `createRequire` banner is added only if a bundled CommonJS dependency needs `require` (decided at build time by running the bundle).
3. Read the metafile, list every `node_modules` package in the bundle, read its `package.json` licence and licence file. If a licence is not in the permissive list (`MIT`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `BlueOak-1.0.0`, `0BSD`), exit 1 naming the package and licence.
4. Write `server/THIRD-PARTY-NOTICES.txt`: for each package, name, version, licence id and licence text, sorted by name.
5. Copy `apps/mcp/dist/packs/**` to `server/packs/**`, and `LICENSE` and `NOTICE` to the power root.
6. The output has no timestamps, so a rebuild from the same inputs is byte-identical and `git diff` shows real changes only.

### `scripts/validate.ts`

Exports `validatePower(dir): Problem[]` and `checkMcpJson(value): Problem[]`, and a CLI wrapper `validate.ts [--dir <dir>]`.

`validatePower` checks:

- `plugin.json`: parses; `name` is kebab-case; `version` is semver; `description` is a non-empty string; `author.name` is a non-empty string; `keywords` is a non-empty string array; `license` is a string.
- `mcp.json`: parses; has `$schema`; `mcpServers` is an object; each entry has `type` `stdio`, `command` string and `args` string array; every `args` entry that is a relative path (does not start with `-` or `/`, contains a path separator or a file extension) exists inside `dir`, resolved without leaving `dir`.
- Skills: each `skills/*/SKILL.md` starts with `---` front matter holding `name` equal to its directory and a non-empty `description`; `check-payment-file`, `structure-address` and `explain-rule` all exist.
- It calls `checkMcpJson` on `mcp.json`.

Output: one line per problem, `<file>: <problem>`, exit 1; nothing but `ok` and exit 0 otherwise.

### `checkMcpJson(value)`

The P-PWR-1 half (a) checker. It walks every string in the parsed `mcp.json`, with the path of each string.

- A string anywhere that matches `/[a-z][a-z0-9+.-]*:\/\//i` is a problem, except the value at the top-level key `$schema`. (The schema reference is a URL by the plugin format and is metadata, not a connection.)
- For every server entry, each value in `env` must match `/^\$\{[A-Z_][A-Z0-9_]*\}$/`; any other value is a Literal_Env_Value problem.
- A server entry with a `url` key is a problem (it is a remote server).

### Skills

All three share these rules, repeated in each file so a skill works alone.

- Say "checked against `<pack>@<version>`" and name the pack source and retrieved date from the tool result. Never say what a bank will do with a file.
- State that Swift deferred the removal of unstructured addresses on 27 Aug 2026 and that the new date is not set. Do not present any date as near.
- State that the power does not send payments, connect to banks or certify compliance.
- When a tool result has `isError: true`, read the text `{"error":{"code","message"}}`, explain the code in plain words, and do not repeat the call until the input or the cause has changed. There is no `structuredContent` on an error.
- Local only: the server opens no network connection.

Per skill:

- `check-payment-file`: ask for the file path and make it absolute before the call; call `list_packs` if the user has not chosen a pack; call `preflight_pain001` with `{path, packId}`; summarise by transaction and severity (`reject`, `strip`, `warn`); call `explain_rule` for each distinct rule the user asks about. Error codes it explains: `pack.not_found`, `pack.version_not_declared`, `file.not_found`, `file.not_a_file`, `file.too_large`, `pain001.doctype_forbidden`, and the reader codes `pain001.*`.
- `structure-address`: take 1 to 4 lines; ask for `packId`, `form` and `messageVersion` if missing; call `structure_address`; show a table of element, value, provenance kind and span or transform; for an element with no value, say it is empty and why, from the finding; never propose a value the tool did not return; a `length.exceeded` finding is reported, never shortened by the agent.
- `explain-rule`: call `explain_rule` with `{packId, ruleId}`; give the note, the severity, who it applies to, and the source title, URL, document version and retrieved date.

### `.kiro/settings/mcp.json`

Exactly the JSON in Decision 7. It has no `env`. The path `apps/mcp/dist/server.js` needs `npm run build -w apps/mcp` first; the README of the power says so.

### Evidence run

`kiro-cli powers install integrations/kiro-power`, then a headless chat with `--agent-engine v3` asking the agent to use `check-payment-file` on the absolute path of the Synthetic_Payroll_File. The transcript is saved to `docs/evidence/kiro-power/transcript.md`; the file name and the command are recorded in the Usage_Log. The IDE screenshot (Powers panel, "Import power from GitHub" or local path) is an owner step recorded in tasks as open.

## Data Models

- `Problem = { file: string, message: string }`.
- `McpJson = { $schema?: string, mcpServers: Record<string, { type?: string, command: string, args: string[], env?: Record<string, string>, url?: string }> }`.
- No database, no event, no workspace data. All test data is synthetic.

## Error Handling

- The builder and validator exit 1 with a message that names the file and the problem; they leave existing output untouched on a failed licence check (write to a temp dir, then move).
- The validator never throws on a malformed file; invalid JSON is one problem line.
- Runtime errors come from the MCP_Server and are explained by the skills (Requirement 4.7).

## Testing Strategy

`test/power.test.ts` (vitest) covers each ticket acceptance criterion.

- **AC 1.** `validatePower` on the power returns no problem. A temp copy with `name` deleted from `plugin.json` makes the validator CLI exit 1 with a line naming `plugin.json`. Also unit cases: bad semver, missing skill, missing `args` file, front matter name mismatch.
- **AC 2.** Copy `integrations/kiro-power` to a temp directory. Read `command` and `args` from the copy's `mcp.json`. Start exactly those with the SDK `StdioClientTransport` and `cwd` set to the copy. `tools/list` returns the four tools. The test needs `server/` to be built; a vitest `globalSetup` runs `npm run build -w apps/mcp` and then the power build.
- **AC 4.** Read `.kiro/settings/mcp.json`; parse; assert no `env` literals; start `command` and `args` with the repo root as `cwd`; `tools/list` returns the four tools; the file is tracked (`git ls-files --error-unmatch`).
- **AC 6.** A test runs the grep over `skills/` and expects no match. The validation gate runs the same grep.
- **P-PWR-1.** See "Correctness Properties".
- No LLM, no recorded responses.

### Property test generators

The property ranges over configuration objects, not address text, so the address arbitraries of `specs.md` do not apply. Domain arbitraries:

- `serverName`: kebab-case or digits-and-letters names, including `4x35`.
- `command`: `node`, `npx`, an absolute path, or a relative path.
- `arg`: a flag (`--import`, `-y`), a relative file path, or a package name.
- `envRef`: `${NAME}` with `NAME` from letters, digits and underscores.
- `url`: `http`, `https`, `ws`, `wss`, `ftp` and `file` schemes with host, port, path, query and userinfo variations.
- `literal`: strings that look like secrets (long hex, base64, `sk-...`, empty string, string with a `$` but no braces, `${lower}`, `${NAME` unclosed).
- `cleanConfig`: `$schema` + one to three servers whose strings come from the arbitraries above with `env` holding only `envRef` values.
- `mutation`: choose a path in `cleanConfig` (a `command`, an `args` entry, an `env` value, or a new `url` key) and plant a `url` or a `literal`.

## Correctness Properties

### Property 1: P1 P-PWR-1 the power starts the bundled server with no network access and no env values (references only)

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5**

FOR ALL `mcp.json` objects with a planted URL or Literal_Env_Value, THE Power_Validator checker SHALL reject the object, and FOR ALL clean objects it SHALL accept them (half a). FOR the Power_Server started with the No_Network_Preload, THE Power_Server SHALL answer `preflight_pain001` on the Synthetic_Payroll_File without error, which means no connect and no DNS lookup happened (half b).

Tests (the ID is in both names; flagged below):

- Half a: one fast-check test `P-PWR-1a: checkMcpJson rejects planted URLs and literal env values`, `numRuns` 200 or more (ticket value: at least 200). It also asserts the committed `integrations/kiro-power/mcp.json` passes.
- Half b: one contract-style test `P-PWR-1b: server answers preflight_pain001 with network calls disabled`. It starts `node --import <repo>/apps/mcp/test/no-network.mjs server/4x35-mcp.mjs` from the copy with the copy as `cwd`, calls `preflight_pain001` with the absolute path of `data/demo/payroll.pain.001.001.09.xml` and a pack from `list_packs`, and asserts `isError` is not set and the result has transactions. The preload throws on `net.connect`, `net.createConnection`, `net.Socket.prototype.connect`, `dns.lookup` and `dns.promises.lookup`, so a socket attempt fails the call. The stdio pipes use inherited file descriptors, as in M3-02.

Flag for review: `specs.md` maps a property to exactly one fast-check test. Half b is not a property over generated input (one file, one call), as in P-MCP-3, so it is a contract test and shares the ID prefix. If the reviewer wants one test, half b moves into the fast-check test as a `beforeAll` fixture.

Planted bug: a checker that ignores `env` (it walks `command`, `args` and `url` but skips `env`). Half a fails on the first mutation that plants a literal in an `env` value, and shrinks to a one-server config with `env: {"A": "x"}`. The counterexample and the seed from the failing run are recorded in `docs/kiro-usage.md` before the real checker is restored. They are not known until that run, so this document records none. A second plant for half b: `server/4x35-mcp.mjs` calls `dns.lookup("example.invalid", cb)` at startup. The preload throws, startup fails and the test fails; failure output is recorded.

## Requirements Traceability

| Property or check | Requirements |
|---|---|
| P1 P-PWR-1 (a) | R9.1, R9.2, R9.3, R9.5, R9.6 |
| P1 P-PWR-1 (b) | R9.4, R9.5 |
| Validator, AC 1 | R7.1 to R7.8 |
| Clean-copy start, AC 2 | R8.1, R8.2 |
| Repo wiring, AC 4 | R10.1 to R10.4 |
| Skill grep, AC 6 | R5.2, R5.4, R12.1 |
| Evidence, AC 5 | R11.1 to R11.4 |

## Open Questions

- The M3-02 packs loader walks up from its own file to find `dist/packs`. If `server/packs` is not found from `server/4x35-mcp.mjs`, the builder fails. The fix would be a change in `apps/mcp/src/packs.ts` (M3-02 owns it) or placing the packs at `<power>/dist/packs`. The builder step 5 and R6.2 follow whichever location the walk accepts; the choice is made when the build is first run.
- The M0-02 recon fixtures were not re-read for this spec. The format rules in `validate.ts` come from the fixed decisions; the first task compares them to the fixtures.

## As-built notes (M3-03)

Review edits by Claude Code after the build and the real Kiro run. Where this section and the text above differ,
this section is what shipped.

- **Entry name `server/server.js`, not `server/4x35-mcp.mjs`.** The open question above resolved the other way. The
  M3-02 loader (`apps/mcp/src/packs.ts`) accepts a directory only when it holds both `packs/` and `server.js`. With
  `server/4x35-mcp.mjs`, the first test run returned `pack.not_found`. The bundle is now `server/server.js`, next to
  `server/packs/`, and `apps/mcp` is unchanged. The ESM syntax is fine because the power's `package.json` declares
  `"type": "module"`.
- **`mcp.json` keeps `$schema`, and Kiro requires it.** At first the build dropped `$schema` so that the file would
  hold no URL at all. With kiro-cli 3.8.0, the power then listed its three skills but no tools, and a wrapper script
  logged that the server was never spawned. With the `$schema` line added back, the same power spawned its server
  and answered `list_packs`. So `checkMcpJson` (as built: `mcpConfigProblems`) exempts only a top-level `$schema` equal
  to `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`. Any other `$schema` value is a problem. `validatePower`
  requires that exact value.
- **A bundle without a `package.json` above it.** When `@4x35/rulepacks` loaded, it walked up to the nearest
  `package.json` and threw `rulepacks: package root not found` when there was none. So a power copy without
  `package.json` exited before the handshake. The backlog pass fixed this in `packages/rulepacks/src/index.ts`
  (BL-01 7311504602): the walk now falls back to the module's own directory. A test starts the power with its
  `package.json` deleted and runs `preflight_pain001`.
- **The bundle is minified** (940 KiB, 9 packages inlined). It has a `createRequire` banner, because `ajv` and
  `zod-to-json-schema` are CommonJS. Every bundled licence is on the `scripts/licences.mjs` allow-list: MIT, ISC,
  BSD-3-Clause and BlueOak-1.0.0. A test rebuilds into a temp directory and compares the result byte for byte with
  the committed `server/`.
- **P-PWR-1 runtime half uses `test/no-socket.mjs`, given through `NODE_OPTIONS`.** This starts the server with the
  exact `command` and `args` from `mcp.json`. The preload blocks `connect`, `createConnection`,
  `Socket.prototype.connect`, `createServer`, `Server.prototype.listen`, `dgram.createSocket`, `dns.lookup`,
  `dns.resolve` and their promise forms. A positive-control test shows that it refuses `net.connect` and `listen`.
- **Planted bugs, as run:**

  | Plant | Result |
  |---|---|
  | Half a: `mcpConfigProblems` with the `env` branch disabled | `P-PWR-1 (checker)` failed after 4 runs, seed -1108617758. The shrunk counterexample was `[{"mcpServers":{"a":{"command":"node","args":[]}}},{"kind":"literal-env","name":"A","value":"A"}]` |
  | Half b: `import dns; dns.lookup("example.invalid")` at the top of a copied `server/server.js` | Under the preload, the server stopped at load with `P-PWR-1: socket attempted (dns.lookup)` and never answered `initialize` |

- **Test names.** There is one `describe` for P-PWR-1, with `P-PWR-1 (static)`, `P-PWR-1 (checker)` (fast-check, 300
  runs), `P-PWR-1 (runtime)` ×2, and the error-shape test for BL-01 7308693400.
- **Kiro run (task 9.1).** `docs/evidence/kiro-power/` holds the record. Headless use needs `--agent-engine v3` and
  `--trust-tools='kiro_powers,@4x35*'`. Kiro's 30,000-character preview cut the `preflight_pain001` output for 495
  transactions (217,948 characters), which is logged on BL-01.
