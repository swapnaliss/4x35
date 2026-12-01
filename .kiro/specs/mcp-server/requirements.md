# Requirements Document

## Introduction

M3-02 adds `apps/mcp`, the project's own MCP server. It is a developer surface (pillar P6) that runs locally over stdio with rule packs bundled at build time, so no data leaves the machine (ADR 0019). It calls `packages/core`, `packages/rulepacks` and `packages/formats` directly. It does not call the hosted API and needs no token. It offers four tools: `list_packs`, `structure_address`, `preflight_pain001` and `explain_rule`. Domain rules apply unchanged: never invent, never truncate, provenance on every value, and the wording "checked against `<pack>@<version>`" (ADR 0008, ADR 0009). ADR 0020 requires contract tests for MCP.

The structuring path is deterministic only. It uses no LLM and no dataset lookup, because the datasets live in Postgres and a missing dataset means that provenance kind is not offered.

Out of scope (ticket): HTTP/SSE transport, authentication, calls to the hosted API, LLM labelling and dataset lookups in the MCP path, writing corrected files, and the Kiro power with `.kiro/settings/mcp.json` wiring (M3-03).

## Glossary

- **MCP_Server**: the `apps/mcp` process that speaks the Model Context Protocol over stdio and exposes the four tools.
- **Stdio_Transport**: the protocol channel on stdin and stdout; stdout carries protocol messages only.
- **Tool_Registry**: the part of the MCP_Server that registers the four tools with their zod input and output schemas.
- **Pack_Bundle**: the copy of the rule packs under `apps/mcp/dist/packs/<id>/<version>.json` made at build time from `packages/rulepacks`.
- **Pack_Bundler**: the build step `apps/mcp/scripts/bundle-packs.ts` that produces the Pack_Bundle.
- **Pack**: a versioned rule pack identified as `<id>@<version>`.
- **Pack_Ref**: the `packId` tool argument, either `<id>` or `<id>@<version>`.
- **List_Packs_Tool**: the `list_packs` tool.
- **Structure_Tool**: the `structure_address` tool.
- **Preflight_Tool**: the `preflight_pain001` tool.
- **Explain_Tool**: the `explain_rule` tool.
- **Structure_Result**: the output of the Structure_Tool: fields, findings, rejected candidates, detected country and the checked-against label.
- **Field_Value**: one placed element in a Structure_Result with element, index, value, provenance, confidence and optional `placedFrom`.
- **Provenance_Kind**: one of `span`, `transform`, `dataset`, `inferred`, `human`, `external` (ADR 0008).
- **Element_Limit**: the maximum length of an address element in the requested message version, taken from the element map in `packages/core`.
- **Finding**: a structured note about a value or rule outcome, with a code and a severity.
- **Checked_Against_Label**: the text "checked against `<pack>@<version>`".
- **Doctype_Guard**: the check in the Preflight_Tool that rejects a file containing `<!DOCTYPE`.
- **Tool_Error**: a tool result with `isError: true` and a structured `{error: {code, message}}` body.
- **Golden_File**: a committed expected tool response under `apps/mcp/test/golden/`.
- **Contract_Suite**: the tests in `apps/mcp/test/contract.test.ts` that drive the built MCP_Server through the SDK client.
- **Property_Suite**: the fast-check tests in `apps/mcp/test/properties.test.ts`.
- **No_Network_Preload**: the module `apps/mcp/test/no-network.mjs`, loaded with `node --import`, that makes `net.connect`, `net.Socket.prototype.connect` and `dns.lookup` throw.
- **Packed_Tarball**: the archive produced by `npm pack -w apps/mcp`.

## Requirements

### Requirement 1: Local stdio server

**User Story:** As a Kiro user, I want a local MCP server over stdio, so that I can use 4x35 tools without sending data off my machine.

#### Acceptance Criteria

1. THE MCP_Server SHALL serve the Model Context Protocol over the Stdio_Transport using the `@modelcontextprotocol/sdk` stdio server transport.
2. THE MCP_Server SHALL ship under the bin name `4x35-mcp`, which runs `dist/server.js`.
3. WHEN the MCP_Server is started with the `--version` flag, THE MCP_Server SHALL print the `apps/mcp` package version and exit.
4. WHEN the MCP_Server starts to serve, THE MCP_Server SHALL write one startup log line to stderr.
5. THE MCP_Server SHALL write only protocol messages to stdout.
6. THE MCP_Server SHALL open no HTTP or SSE listener.

### Requirement 2: Bundled rule packs

**User Story:** As a Kiro user, I want the server to ship with its rule packs, so that it works offline from an installed package.

#### Acceptance Criteria

1. WHEN the build runs, THE Pack_Bundler SHALL copy every `packages/rulepacks/packs/<id>/<version>.json` whose `<id>` does not start with `_` into the Pack_Bundle.
2. WHEN the Pack_Bundler has copied the packs, THE Pack_Bundler SHALL load each copied Pack from the Pack_Bundle with `loadPack`.
3. IF any copied Pack fails to load, THEN THE Pack_Bundler SHALL fail the build with the pack reference and the load error.
4. THE MCP_Server SHALL read Packs only from the Pack_Bundle at run time.
5. WHEN the Packed_Tarball is installed into an empty directory, THE `4x35-mcp` bin SHALL run `--version` successfully with `npx`.

### Requirement 3: Fixed tool list

**User Story:** As a tool author, I want a fixed tool list with typed schemas, so that clients can discover and validate calls.

#### Acceptance Criteria

1. WHEN a client calls `tools/list`, THE Tool_Registry SHALL return exactly the four tools `list_packs`, `structure_address`, `preflight_pain001` and `explain_rule`.
2. THE Tool_Registry SHALL derive the JSON Schema of each tool from its zod schema.
3. WHERE a zod schema for a value already exists in `packages/core` (`ProvenanceSchema`, `ElementSchema`, `CountryCodeSchema`, `TARGET_FORMS`, `MESSAGE_VERSIONS`, `SEVERITIES`, `PARTY_ROLES`), THE Tool_Registry SHALL reuse that schema.
4. THE Contract_Suite SHALL compare the `tools/list` response with `apps/mcp/test/golden/tools-list.json`.

### Requirement 4: List packs

**User Story:** As a user, I want to list the bundled packs, so that I know what I can check against.

#### Acceptance Criteria

1. WHEN a client calls `list_packs`, THE List_Packs_Tool SHALL return every Pack in the Pack_Bundle sorted by `<id>@<version>`.
2. THE List_Packs_Tool SHALL return for each Pack its id, version, title, sources (id, url, retrieved date), `effective_from`, and for each declared message version its forms and `adrLineOverflow`.

### Requirement 5: Structure an address

**User Story:** As an AP clerk, I want an address turned into structured fields with a reason for each, so that I can see what the deterministic path can prove.

#### Acceptance Criteria

1. WHEN a client calls `structure_address` with 1 to 4 `lines`, a `packId`, a `form` of `structured` or `hybrid` and a `messageVersion`, THE Structure_Tool SHALL run the core structuring pipeline with no dataset port and no LLM port.
2. WHEN the pipeline has produced a proposal, THE Structure_Tool SHALL place its values into the requested message version and form with the core element map.
3. WHEN placement is complete, THE Structure_Tool SHALL evaluate the Pack rules for the `creditor` party with the core rule evaluator.
4. THE Structure_Tool SHALL return in the Structure_Result the Field_Values, the findings from structuring, placement and rules, the rejected candidates with element and reason, the detected country and the Checked_Against_Label.
5. THE Structure_Tool SHALL return for each Field_Value the element, the index, the value, the provenance of the proposal field and the confidence, with confidence `null` until the confidence stage exists.
6. WHEN a value overflowed into `AdrLine`, THE Structure_Tool SHALL return the source element in `placedFrom` on that Field_Value.
7. IF the `countryHint` is given and an input line resolves to that country, THEN THE Structure_Tool SHALL pass that line to the pipeline as the country line.
8. IF the `countryHint` is given and no input line resolves to that country, THEN THE Structure_Tool SHALL return a `warn` finding and take `Ctry` only from the input lines.
9. IF the Pack declares no entry for the requested `messageVersion`, THEN THE Structure_Tool SHALL return a Tool_Error.

### Requirement 6: Never invent or truncate

**User Story:** As a treasury lead, I want every returned value to be traceable and untruncated, so that the server never invents or cuts data.

#### Acceptance Criteria

1. THE Structure_Tool SHALL return every Field_Value with a provenance that satisfies `ProvenanceSchema`.
2. THE Structure_Tool SHALL return no `dataset` provenance, because no dataset port is supplied.
3. WHERE a value exceeds the Element_Limit for the requested message version, THE Structure_Tool SHALL leave the value out of the Field_Values and return a `length.exceeded` Finding for its element.
4. IF no provenance supports a value, THEN THE Structure_Tool SHALL leave the element empty and return a Finding instead of a value.
5. THE Structure_Tool SHALL return no Field_Value longer than its Element_Limit.
6. FOR ALL valid `structure_address` inputs, every Field_Value SHALL carry a Provenance_Kind accepted by `ProvenanceSchema` and SHALL be no longer than its Element_Limit (P-MCP-1).

### Requirement 7: Deterministic output

**User Story:** As a reviewer, I want identical answers for identical input, so that results can be reproduced and compared with golden files.

#### Acceptance Criteria

1. WHEN the same tool input is given twice with the same Pack version, THE MCP_Server SHALL return byte-identical tool output.
2. THE MCP_Server SHALL order list and object members in tool output in a fixed order.
3. FOR ALL valid `structure_address` inputs, two calls with the same input and the same Pack version SHALL return byte-identical output (P-MCP-2).

### Requirement 8: Pre-flight a pain.001 file

**User Story:** As a payroll specialist, I want to pre-flight a pain.001 file locally, so that I see per-transaction findings before I send it to my bank.

#### Acceptance Criteria

1. WHEN a client calls `preflight_pain001` with a `path` and a `packId`, THE Preflight_Tool SHALL read the file from the local file system without writing to it.
2. WHEN the file is read, THE Doctype_Guard SHALL read the prolog one byte at a time and stop at `<!DOCTYPE` in any letter case.
3. IF the Doctype_Guard finds `<!DOCTYPE`, THEN THE Preflight_Tool SHALL return a Tool_Error with code `pain001.doctype_forbidden` and SHALL read no bytes beyond the prolog.
4. IF the file is larger than 10 MiB, THEN THE Preflight_Tool SHALL return a Tool_Error and SHALL not parse the file.
5. WHEN the file passes the Doctype_Guard, THE Preflight_Tool SHALL read it with `readPain001`.
6. WHEN the file has been read, THE Preflight_Tool SHALL evaluate the Pack rules for each party address with the party role, message version and payment context, and group results by payment information and transaction index.
7. THE Preflight_Tool SHALL return for each party its role, xpath, form and rule findings, plus a summary and the Checked_Against_Label.
8. IF the file cannot be read as a pain.001 document, THEN THE Preflight_Tool SHALL return a Tool_Error carrying the reader findings.
9. IF the Pack declares no entry for the message version of the file, THEN THE Preflight_Tool SHALL return a Tool_Error.

### Requirement 9: Explain a rule

**User Story:** As a user, I want a rule explained in plain words with its source, so that I can judge a finding.

#### Acceptance Criteria

1. WHEN a client calls `explain_rule` with a `packId` and a `ruleId`, THE Explain_Tool SHALL return the rule's note, check, severity, parties, condition and `sourceRef`.
2. THE Explain_Tool SHALL return the url, title and retrieved date of the source named by `sourceRef`.
3. THE Explain_Tool SHALL return rule text written by the project and no text copied from a bank or scheme guide.
4. IF the `ruleId` is not in the Pack, THEN THE Explain_Tool SHALL return a Tool_Error.

### Requirement 10: Result wording

**User Story:** As a product owner, I want result wording that never promises a bank outcome, so that the server follows the product claims rules.

#### Acceptance Criteria

1. THE MCP_Server SHALL include the Checked_Against_Label in every tool response that reports a check result.
2. THE MCP_Server SHALL phrase tool text without "will accept" or "will reject".
3. THE Contract_Suite SHALL search every Golden_File for "will accept" and "will reject" and find none.

### Requirement 11: Errors and availability

**User Story:** As a client developer, I want clear errors and a server that stays up, so that one bad call does not end my session.

#### Acceptance Criteria

1. IF a tool input fails zod validation, THEN THE MCP_Server SHALL return an MCP error that carries the zod issue list.
2. IF the Pack_Ref names no Pack in the Pack_Bundle, THEN THE MCP_Server SHALL return a Tool_Error.
3. IF a `path` cannot be read, THEN THE Preflight_Tool SHALL return a Tool_Error.
4. WHEN a call has failed, THE MCP_Server SHALL answer the next valid call successfully.

### Requirement 12: No network access

**User Story:** As a privacy-minded user, I want proof that the server makes no network calls, so that my data stays on my machine.

#### Acceptance Criteria

1. THE MCP_Server SHALL open no network socket and perform no DNS lookup.
2. WHEN the MCP_Server is started with the No_Network_Preload and every tool is called once, THE MCP_Server SHALL answer every call successfully.
3. FOR ALL tool calls, THE MCP_Server SHALL open no network socket (P-MCP-3).

### Requirement 13: Contract tests

**User Story:** As a maintainer, I want contract tests on the built server, so that the tool surface cannot drift unnoticed (ADR 0020).

#### Acceptance Criteria

1. THE Contract_Suite SHALL start the built `dist/server.js` as a child process and call `tools/list` and each tool through the SDK client over stdio.
2. THE Contract_Suite SHALL compare each tool response with a Golden_File on at least 12 synthetic inputs covering JP, IN, DE, GB and US addresses and one hybrid case.
3. THE Contract_Suite SHALL include one pain.001.001.03 file and one pain.001.001.09 file from the synthetic set in `data/demo`.
4. THE Contract_Suite SHALL include a malformed-input case that is followed by a successful call, and a `<!DOCTYPE` case.
5. THE Contract_Suite SHALL use synthetic data only.

### Requirement 14: Property tests

**User Story:** As a maintainer, I want property tests on the tool logic, so that the invariants hold for inputs nobody thought of.

#### Acceptance Criteria

1. THE Property_Suite SHALL run P-MCP-1 and P-MCP-2 with at least 500 runs each, in process on the tool functions.
2. THE Property_Suite SHALL generate address lines from domain arbitraries that include whitespace runs of 3 or more, tabs, non-breaking spaces, NFC and NFD forms, scripts from the countries in scope, and lengths around 15, 16, 17, 34, 35, 36, 69, 70 and 71.
3. WHEN a property test is added, THE Property_Suite SHALL record one planted bug that the property fails on, with its counterexample and seed.
