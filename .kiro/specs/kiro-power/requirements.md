# Requirements Document

## Introduction

M3-03 (ADR 0019) adds the Kiro power in `integrations/kiro-power/`. A Kiro power is an Agent Plugin: `plugin.json`, `mcp.json` and `skills/*/SKILL.md`, shared through GitHub. It wraps the local MCP server from M3-02 (`apps/mcp`, tools `list_packs`, `structure_address`, `preflight_pain001`, `explain_rule`) so any Kiro user can check the addresses in a payment file with no data leaving the machine. The power ships its own bundled server and rule packs, so installing it needs no `npm install`. The ticket also wires the project's own MCP server into the repo's `.kiro/settings/mcp.json`, and records one real install and run as evidence.

Out of scope (ticket): publishing to any registry beyond the GitHub path (M4-SUBMIT makes the repo public), new MCP tools (M3-02 owns the tool set), and LLM or dataset use inside the power.

Items marked "added for review" below are not stated by the ticket. The reviewer diffs this document against the ticket and removes any that are unwanted. They come from the fixed design decisions given with this spec request.

The ticket's Scope and Acceptance Criteria are copied verbatim at the end of this document.

## Glossary

- **Kiro_Power**: the directory `integrations/kiro-power/` and what it contains.
- **Plugin_Manifest**: `integrations/kiro-power/plugin.json`.
- **Power_Mcp_Config**: `integrations/kiro-power/mcp.json`.
- **Power_Server**: the single self-contained ESM file `integrations/kiro-power/server/4x35-mcp.mjs`, the M3-02 server with every third-party package inlined.
- **Power_Packs**: the copy of `apps/mcp/dist/packs/**` under `integrations/kiro-power/server/`.
- **Power_Builder**: `integrations/kiro-power/scripts/build.ts`, run by `npm run build -w integrations/kiro-power`.
- **Power_Validator**: `integrations/kiro-power/scripts/validate.ts`, run by `npm run validate -w integrations/kiro-power`.
- **Power_Tests**: `integrations/kiro-power/test/power.test.ts`.
- **Skill**: a file `integrations/kiro-power/skills/<name>/SKILL.md` with front matter.
- **Check_Skill**: the Skill `check-payment-file`.
- **Structure_Skill**: the Skill `structure-address`.
- **Explain_Skill**: the Skill `explain-rule`.
- **Repo_Mcp_Config**: `.kiro/settings/mcp.json` at the repository root.
- **Power_Format**: the Agent Plugin format recorded in M0-02 (required keys, front matter, relative paths).
- **MCP_Server**: the `apps/mcp` server from M3-02.
- **Env_Reference**: a string of the form `${NAME}` with `NAME` made of upper-case letters, digits and underscores.
- **Literal_Env_Value**: any value in an `env` object of an MCP config that is not an Env_Reference.
- **No_Network_Preload**: `apps/mcp/test/no-network.mjs`, loaded with `node --import`, which makes `net.connect`, `net.createConnection`, `net.Socket.prototype.connect`, `dns.lookup` and `dns.promises.lookup` throw.
- **Tool_Error**: a tool result with `isError: true` and the text `{"error":{"code","message"}}` and no `structuredContent` (SDK 1.32.2 validates `structuredContent` on errors; BL-01 7308693400).
- **Checked_Against_Label**: the text "checked against `<pack>@<version>`".
- **Synthetic_Payroll_File**: `data/demo/payroll.pain.001.001.09.xml`.
- **Evidence_Dir**: `docs/evidence/kiro-power/`.
- **Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Kiro spec and usage log

**User Story:** As a maintainer, I want this capability specified in Kiro and logged, so that the build is auditable.

#### Acceptance Criteria

1. THE Kiro_Power build SHALL have the Kiro spec files `.kiro/specs/kiro-power/requirements.md`, `design.md` and `tasks.md`.
2. WHEN a Kiro spec action for `kiro-power` (create, refine or run tasks) is performed, THE maintainer SHALL log it as one row in the Usage_Log with date, ticket, surface, what ran, Kiro version and credits used.
3. THE design document SHALL name the property P-PWR-1: the power's `mcp.json` starts the bundled server with no network access and no env values (references only).

### Requirement 2: Power manifest

**User Story:** As a Kiro user, I want a valid power manifest, so that Kiro can install the power from GitHub or a local path.

#### Acceptance Criteria

1. THE Plugin_Manifest SHALL carry `$schema` set to `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`.
2. THE Plugin_Manifest SHALL carry `name` `4x35`, `version` `0.1.0`, a non-empty `description`, `author` with a `name`, a non-empty `keywords` array and `license` `Apache-2.0`.

### Requirement 3: Server wiring in the power

**User Story:** As a Kiro user, I want the power to start the bundled server, so that the tools work after install without extra setup.

#### Acceptance Criteria

1. THE Power_Mcp_Config SHALL carry `$schema` set to `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`.
2. THE Power_Mcp_Config SHALL define `mcpServers."4x35"` as `{"type":"stdio","command":"node","args":["server/4x35-mcp.mjs"]}`.
3. THE Power_Mcp_Config SHALL contain no `env` key and no URL in any server definition.
4. WHEN Kiro starts the server from an installed power, THE Power_Mcp_Config command SHALL resolve `server/4x35-mcp.mjs` relative to the power directory, which is the working directory of the server.

### Requirement 4: Skills

**User Story:** As a Kiro user, I want three skills, so that the agent knows how to use the tools safely.

#### Acceptance Criteria

1. THE Kiro_Power SHALL contain the Skills `check-payment-file`, `structure-address` and `explain-rule`, each with front matter holding `name` equal to its directory name and a non-empty `description`.
2. THE Check_Skill SHALL instruct the agent to pre-flight a pain.001 file against a chosen pack with `preflight_pain001` and to explain the findings.
3. THE Check_Skill SHALL instruct the agent to pass an absolute `path` to `preflight_pain001`, because an installed power runs the server with the power directory as working directory and a relative path would resolve inside it. (added for review)
4. THE Structure_Skill SHALL instruct the agent to structure one 4 × 35 address with `structure_address` and to show the provenance of each returned field.
5. THE Structure_Skill SHALL instruct the agent to leave a field empty when the tool returns no provenance for it.
6. THE Explain_Skill SHALL instruct the agent to explain a finding with `explain_rule` and to cite the rule's source.
7. WHEN a tool returns a Tool_Error, THE Skills SHALL instruct the agent to explain the error code and to leave the call unrepeated until the input or the cause has changed. (added for review)

### Requirement 5: Skill wording

**User Story:** As a product owner, I want the skills to follow the wording rules, so that the power never overpromises.

#### Acceptance Criteria

1. THE Skills SHALL phrase a check result as a Checked_Against_Label naming the pack, its version, the pack source and its retrieved date.
2. THE Skills SHALL state no prediction of what a bank will do with a file.
3. THE Skills SHALL state that the Swift date for removing unstructured addresses is not set (deferred on 27 Aug 2026).
4. THE Skills SHALL describe no cutover date as imminent.
5. THE Skills SHALL state that the power does not send payments, does not connect to banks and does not certify compliance.

### Requirement 6: Build step

**User Story:** As a Kiro user, I want the power to install from GitHub without `npm install`, so that it works from a plain copy.

#### Acceptance Criteria

1. WHEN `npm run build -w integrations/kiro-power` runs, THE Power_Builder SHALL bundle the MCP_Server entry into one ESM file `server/4x35-mcp.mjs` with every third-party package inlined, including `@modelcontextprotocol/sdk`, `zod` and `sax`. (added for review: the ticket allows a documented install command instead; the fixed decision is inlining.)
2. WHEN the Power_Builder runs, THE Power_Builder SHALL copy `apps/mcp/dist/packs/**` into the Power_Packs location, and `LICENSE` and `NOTICE` into the power.
3. WHEN the Power_Builder runs, THE Power_Builder SHALL write `server/THIRD-PARTY-NOTICES.txt` with the licence text of each bundled package. (added for review)
4. IF a bundled package has a licence that is not permissive, THEN THE Power_Builder SHALL fail the build and name the package and its licence. (added for review)
5. THE Power_Builder SHALL resolve esbuild through the dev dependency already declared by `apps/mcp` and SHALL leave `package-lock.json` unchanged. (added for review)
6. THE Kiro_Power SHALL keep the `server/` directory tracked in git, so that an install from GitHub or from a local path needs no `npm install`.
7. IF `apps/mcp/dist/server.js` or `apps/mcp/dist/packs` does not exist, THEN THE Power_Builder SHALL fail with a message that names the missing path. (added for review)

### Requirement 7: Structural validation

**User Story:** As a maintainer, I want a validator for the power format, so that a broken power is caught before it is shared.

#### Acceptance Criteria

1. WHEN `npm run validate -w integrations/kiro-power` runs, THE Power_Validator SHALL check the power directory against the Power_Format and exit 0 when no problem is found.
2. WHERE the `--dir <power dir>` argument is given, THE Power_Validator SHALL check that directory instead of `integrations/kiro-power`.
3. THE Power_Validator SHALL check that the Plugin_Manifest has the required keys with the required types: kebab-case `name`, semver `version`, `author.name`, non-empty `keywords`.
4. THE Power_Validator SHALL check that the Power_Mcp_Config has the `$schema` key and `mcpServers` entries with `type` `stdio`, a `command` and `args` as a string array.
5. THE Power_Validator SHALL check that every relative path in an `args` array exists inside the power directory.
6. THE Power_Validator SHALL check that every `skills/*/SKILL.md` has front matter with `name` equal to its directory name and a `description`, and that the three Skills named by the ticket exist.
7. IF the Power_Validator finds a problem, THEN THE Power_Validator SHALL print one line per problem and exit 1.
8. THE Power_Tests SHALL run the Power_Validator on a temp copy of the power with one `plugin.json` key deleted and expect exit 1.

### Requirement 8: Server starts from a clean copy

**User Story:** As a Kiro user, I want the exact configured command to start the server, so that the installed power works.

#### Acceptance Criteria

1. WHEN the Power_Tests copy the power directory to a temp directory and start exactly the `command` and `args` of the Power_Mcp_Config with the copy as working directory, THE Power_Server SHALL answer `tools/list` with exactly the tools `list_packs`, `structure_address`, `preflight_pain001` and `explain_rule`.
2. THE Power_Tests SHALL drive the server with the MCP SDK client 1.32.2 over stdio.

### Requirement 9: P-PWR-1 no env values, no network

**User Story:** As a privacy-minded user, I want proof that the power cannot leak a secret or reach the network, so that my payment data stays on my machine.

#### Acceptance Criteria

1. THE Power_Mcp_Config SHALL contain no URL in any string except the value of `$schema`.
2. THE Power_Mcp_Config SHALL contain no Literal_Env_Value, and an `env` object SHALL hold only Env_References.
3. THE Power_Tests SHALL check an `mcp.json` checker against generated `mcp.json` objects with a planted Literal_Env_Value or URL and expect the checker to reject each of them, for at least 200 runs.
4. WHEN the Power_Server is started with the No_Network_Preload and `preflight_pain001` is called with the absolute path of the Synthetic_Payroll_File, THE Power_Server SHALL answer the call without error.
5. FOR ALL generated `mcp.json` objects with a planted URL or Literal_Env_Value, THE checker SHALL reject the object (P-PWR-1, half a), and FOR the started Power_Server, no socket SHALL be opened during a `preflight_pain001` call (P-PWR-1, half b).
6. WHEN the property test is added, THE Power_Tests SHALL record one planted bug that the property fails on, a checker that ignores `env`, with its counterexample and seed.

### Requirement 10: Repo MCP wiring

**User Story:** As a developer of 4x35, I want Kiro to use the project's own MCP server while building, so that the tools are available in this repo.

#### Acceptance Criteria

1. THE Repo_Mcp_Config SHALL be valid JSON and tracked in git.
2. THE Repo_Mcp_Config SHALL define `mcpServers."4x35"` as `{"command":"node","args":["apps/mcp/dist/server.js"],"disabled":false}`.
3. THE Repo_Mcp_Config SHALL contain no secret value, and an `env` object, where present, SHALL hold only Env_References.
4. WHEN the Power_Tests start the Repo_Mcp_Config `command` and `args` with the repository root as working directory, THE MCP_Server SHALL answer `tools/list` with exactly the four M3-02 tools.

### Requirement 11: Evidence of a real install

**User Story:** As a judge, I want proof that the power works in real Kiro, so that the claim is verified.

#### Acceptance Criteria

1. WHEN the power is installed with `kiro-cli powers install integrations/kiro-power`, THE Check_Skill SHALL be run once headless with `--agent-engine v3` on the Synthetic_Payroll_File.
2. THE Evidence_Dir SHALL hold the transcript of that run and, as an owner step, a screenshot of the power in the Kiro IDE Powers panel.
3. THE Usage_Log SHALL link the Evidence_Dir files.
4. THE Evidence_Dir SHALL contain synthetic data only.

### Requirement 12: Wording grep

**User Story:** As a product owner, I want a mechanical wording check, so that banned phrases cannot slip in.

#### Acceptance Criteria

1. THE Skill files SHALL contain none of "will accept", "will reject" and "imminent" in any letter case, as checked by `grep -rniE 'will (accept|reject)|imminent' integrations/kiro-power/skills`.

## Ticket Scope and Acceptance Criteria (verbatim)

### Scope

1. Write or update the Kiro spec `.kiro/specs/kiro-power/{requirements.md (EARS), design.md, tasks.md}`
   in Kiro and log the session in `docs/kiro-usage.md`. Name the property **P-PWR-1** the power's
   `mcp.json` starts the bundled server with no network access and no env values (references only).
2. `integrations/kiro-power/`: `plugin.json` (name `4x35`, description, version, licence Apache-2.0),
   `mcp.json` (stdio command for the bundled `4x35-mcp`), and skills:
   `skills/check-payment-file/SKILL.md` (pre-flight a pain.001 against a chosen pack and explain the
   findings), `skills/structure-address/SKILL.md` (structure one 4 × 35 address, show provenance, never
   fill a field without one), `skills/explain-rule/SKILL.md`. Skill text carries the domain wording
   rules ("checked against `<pack>@<version>`", Swift date not set).
3. A build step `npm run build -w integrations/kiro-power` that copies the built MCP server and packs
   into the power directory so it installs from GitHub without `npm install` at the user's side, or
   documents the exact install command if Kiro requires one (from the M0-02 recon fixtures).
4. A structural validation script `integrations/kiro-power/scripts/validate.ts` that checks the files
   against the format recorded in M0-02 (required keys, skill frontmatter, relative paths exist).
5. `.kiro/settings/mcp.json` in this repo wiring the project's own MCP server (env references only).
6. Install and use the power in real Kiro once on a synthetic pain.001 from the M2-24 set; record the
   transcript and a screenshot in `docs/evidence/kiro-power/` (synthetic data only).

### Acceptance Criteria

1. `npm run validate -w integrations/kiro-power` passes and fails on a deliberately broken copy (missing
   `plugin.json` key) in a temp directory.
2. Starting the server with the exact command in `integrations/kiro-power/mcp.json` from a clean temp
   copy of the power directory answers `tools/list` with the four M3-02 tools (scripted SDK client).
3. P-PWR-1: a test asserts `mcp.json` contains no literal env values and no URL, and the started
   process opens no socket during a `preflight_pain001` call.
4. `.kiro/settings/mcp.json` is valid JSON, tracked, references no secret values, and starts the server
   (same scripted check as AC 2 with the repo path).
5. `docs/evidence/kiro-power/` holds a screenshot and transcript of the power installed in Kiro and
   running `check-payment-file` on a synthetic file, and `docs/kiro-usage.md` links them.
6. Skill files contain no "will accept" / "will reject" wording and no imminent-date claim (grep check).
