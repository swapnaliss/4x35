# Design Document

## Overview

M3-02 (ADR 0001, ADR 0008, ADR 0009, ADR 0019, ADR 0020) adds the workspace `apps/mcp`: a local MCP server over stdio with four tools and bundled rule packs. It imports `@4x35/core`, `@4x35/rulepacks` and `@4x35/formats` directly. It does not call the hosted API, needs no token and opens no socket. Kiro wires it in M3-03; this spec does not touch `.kiro/settings/mcp.json`.

Out of scope (ticket): HTTP/SSE transport, authentication, the hosted API, LLM labelling, dataset lookups, writing corrected files, the Kiro power and `.kiro/settings/mcp.json` (M3-03).

## Decisions

These were fixed before this spec was written.

1. **Workspace and SDK.** `apps/mcp` uses `@modelcontextprotocol/sdk` 1.32.2 with `McpServer` and `StdioServerTransport`. The bin is `4x35-mcp`, pointing to `dist/server.js`. `--version` prints the package version and exits. The startup line goes to stderr only, because stdout is the protocol channel.
2. **Build.** `tsc -b` type-checks. `scripts/bundle.ts` bundles `src/cli.ts` with esbuild 0.28.2 into one ESM file `dist/server.js`. The `@4x35/*` workspaces are bundled in because they are not published. Third-party packages stay external runtime dependencies (`@modelcontextprotocol/sdk`, `zod`), so `npm pack -w apps/mcp` yields a tarball that installs into an empty directory. Then `scripts/bundle-packs.ts` copies every `packages/rulepacks/packs/<id>/<version>.json` whose id does not start with `_` (the `_test` packs are fixtures) into `dist/packs/<id>/<version>.json`, loads each with `loadPack` from there, and fails the build on any error. The server loads packs from `dist/packs` only.
3. **Tools and schemas.** Shared with the API where a schema exists: core's `ProvenanceSchema`, `ElementSchema`, `CountryCodeSchema`, `TARGET_FORMS`, `MESSAGE_VERSIONS`, `SEVERITIES`, `PARTY_ROLES`. No API endpoint structures an address or preflights a file (M3-01 handoff), so the rest are defined in `apps/mcp/src/schemas.ts`. The SDK derives the JSON Schemas in `tools/list` from the zod schemas. Tool shapes are in "Components and Interfaces".
4. **Tests.** Contract tests drive the built server through the SDK `Client` and `StdioClientTransport` and compare with golden files. A preload makes the network unusable for P-MCP-3. Property tests run in process. A vitest `globalSetup` builds the bundle first.
5. **Properties.** P-MCP-1, P-MCP-2, P-MCP-3 as listed under "Correctness Properties".
6. **Out of scope.** As above.

## Architecture

```mermaid
flowchart TB
    cli["src/cli.ts\n--version / start"] --> server["src/server.ts\nMcpServer + StdioServerTransport"]
    server --> reg["Tool_Registry\nsrc/tools/*.ts"]
    reg --> lp["list_packs"]
    reg --> sa["structure_address"]
    reg --> pf["preflight_pain001"]
    reg --> er["explain_rule"]
    lp --> packs["src/packs.ts\nload from dist/packs"]
    sa --> packs
    pf --> packs
    er --> packs
    sa --> core["@4x35/core\nrunPipeline, place, evaluate"]
    pf --> core
    pf --> fmt["@4x35/formats\ncontainsDoctype, readPain001"]
    packs --> rp["@4x35/rulepacks\nloadPack, listPacks, fileReader"]
```

- `src/cli.ts` parses `--version`, otherwise builds the server and connects the stdio transport. It writes one line to stderr after connecting.
- Each tool is a pure function `(input, deps) => Promise<ToolOutput>` in `src/tools/<name>.ts`. `src/server.ts` only registers them. The property tests call the same functions in process.
- `src/packs.ts` resolves the packs directory next to `dist/server.js` (`new URL("./packs", import.meta.url)`), calls `listPacks(dir)` and `loadPack(ref, dir)`, and caches the result for the process.
- No module in `apps/mcp/src` imports `node:net`, `node:http`, `node:https`, `node:dns` or `fetch`.

## Components and Interfaces

### Shared pieces

- `PackIdArg`: string matching `<id>` or `<id>@<version>`. `<id>` alone resolves to the highest version in the bundle by semver compare. An unknown id or version gives `pack.not_found`.
- `checkedAgainstLabel(pack)`: returns the text built from core's `checkedAgainst(pack)` params: `checked against <id>@<version>`.
- `toolError(code, message)`: returns `{isError: true, content: [{type: "text", text}], structuredContent: {error: {code, message}}}`.
- `ok(output)`: returns `{content: [{type: "text", text: JSON.stringify(output)}], structuredContent: output}` with object keys inserted in a fixed order (no `Date`, no random ids, no map iteration over unsorted input).

### `list_packs`

Input `{}`. Output `{packs: [{id, version, title, sources: [{id, url, retrieved}], effective_from, messageVersions: [{version, forms, adrLineOverflow}]}]}`, packs sorted by `<id>@<version>` and message versions in `MESSAGE_VERSIONS` order.

### `structure_address`

Input `{lines: string[1..4], countryHint?: alpha-2, packId, form: structured|hybrid, messageVersion}`.

Steps:

1. Resolve the pack; if `pack.messageVersions[messageVersion]` is undefined, return `pack.version_not_declared`.
2. Decide the country line. If `countryHint` is set, find the input line that resolves to that country with the core country-alias transform (`country-alias`). If found, pass it as `countryLine` in the `StructuringRecord`. If not found, add a `warn` finding `country_hint.unmatched` and pass no `countryLine`. The hint is never turned into a value.
3. `runPipeline(record, {pack: ref, charset: pack.charset})` with no `dataset` and no `llm` in the context, so `NO_DATASET` and no LLM call apply and no `dataset` provenance can appear.
4. Build a `RuleAddress` from the proposal fields (`fields` keyed by element, `adrLine` from `AdrLine` fields in index order) and call `place(address, messageVersion, form, pack)`.
5. Call `evaluate(pack, messageVersion, "creditor", address, {form})` for the placed values.
6. Output:

```
{
  country: {country: "JP"|null, finding?},
  fields: [{element, index, value, provenance, confidence: null, placedFrom?}],
  findings: [{source: "structuring"|"placement"|"rule", code|ruleId, severity, messageKey, element?, params}],
  rejected: [{element, reason}],
  checkedAgainst: "checked against <pack>@<version>"
}
```

   `provenance` is the proposal field's value, validated by `ProvenanceSchema` before return. A field whose provenance fails validation is dropped and reported as a `provenance.invalid` finding; this branch should be unreachable because the Proposal constructor rejects such values.
   `placedFrom` is set when `place` moved a value of an unavailable element into `AdrLine`.
   `fields` come from `Placement.elements` (structured elements in XSD order, then `AdrLine` in order), joined to the proposal field by element and value.

### `preflight_pain001`

Input `{path, packId}`.

1. `stat` the path. Larger than 10 MiB (the upload limit) gives `file.too_large` and nothing is read.
2. Open the file read-only. Read the prolog one byte at a time into a buffer, stopping at the first `>` that ends the prolog's last declaration or at `<!DOCTYPE` (case-insensitive match, same rule as `containsDoctype`). If the match occurs, close the file and return `pain001.doctype_forbidden`; no later byte has been read.
3. Otherwise read the rest, run `containsDoctype` on the whole buffer as a second check, then `readPain001(bytes)`. If `ok` is false, return `pain001.unreadable` with the reader findings.
4. Pack lookup; `pack.messageVersions[document.version]` undefined gives `pack.version_not_declared`.
5. For each party in document order, `evaluate(pack, document.version, role, address, context)` where `address` is built from the party's `originalLines` and `lineElements`, `role` is the party's `partyRole` (the initiating party has no pack rule and gets no findings), and `context` is the party's `PaymentContext`. Group by `(pmtInfIndex, txIndex)`.
6. Output `{messageVersion, transactions: [{pmtInfIndex, txIndex, parties: [{role, xpath, form, findings}]}], summary: {parties, findingsBySeverity: {reject, strip, warn}}, checkedAgainst}`.

The tool never opens the file for writing and never creates a file.

### `explain_rule`

Input `{packId, ruleId}`. Looks the rule up in the resolved pack's `rules` (which include `extends` ancestors). Output `{rule: {id, note, check, severity, parties, when, sourceRef, origin}, source: {id, url, title, retrieved}, checkedAgainst}`. The `note` is the pack's own note, written by us. `source` is the entry of `pack.sources` whose id equals `sourceRef`. An unknown rule gives `rule.not_found`.

### Error codes

`pack.not_found`, `pack.version_not_declared`, `rule.not_found`, `file.unreadable`, `file.too_large`, `pain001.doctype_forbidden`, `pain001.unreadable`. Malformed input is rejected by the SDK's zod validation before the tool runs, with the issue list in the MCP error; the server stays up.

## Data Models

- Zod input and output schemas live in `apps/mcp/src/schemas.ts`. Each tool exports `inputSchema`, `outputSchema` and a handler.
- `FieldValueSchema = {element: ElementSchema | "AdrLine", index: int >= 0, value: NonEmptyString, provenance: ProvenanceSchema, confidence: number|null, placedFrom?: ElementSchema}`.
- Provenance kinds are not redefined; the schema from `packages/core/src/entities/proposal.ts` is imported.
- `apps/mcp/test/golden/` holds `tools-list.json` and one `<case>.json` per call.

## Error Handling

- Every handler catches thrown errors from core, rulepacks and formats and maps them to a `Tool_Error`; an unmapped throw returns `internal.error` with the error name only, never input content.
- Logs go to stderr and contain no address lines or file contents.
- A failed call changes no process state, so the next call succeeds (R11.4).

## Testing Strategy

- **Contract tests** (`test/contract.test.ts`). A vitest `globalSetup` runs the build. The test starts `dist/server.js` as a child process with the SDK `StdioClientTransport`, calls `tools/list` and each tool, and compares with `test/golden/*.json`. `UPDATE_GOLDEN=1` rewrites the goldens. Cases: at least 12 `structure_address` inputs from `data/demo/gold.jsonl` covering JP, IN, DE, GB, US and one hybrid case; `list_packs`; `explain_rule` for one rule of each severity present in the bundled pack; `preflight_pain001` on `data/demo/payroll.pain.001.001.03.xml` and `.09.xml`; a malformed input followed by a successful call; a `<!DOCTYPE` file written to a temp directory; a grep over goldens for "will accept" and "will reject".
- **No network** (`test/no-network.mjs`). The preload replaces `net.connect`, `net.Socket.prototype.connect` and `dns.lookup` with functions that throw. The contract test starts the server with `node --import ./test/no-network.mjs dist/server.js` and calls every tool once. The stdio pipes to the parent are inherited file descriptors and use no `connect`.
- **Property tests** (`test/properties.test.ts`) call the tool functions in process with fast-check, at least 500 runs each.
- **Packaging**: the validation gate packs the workspace and runs `npx 4x35-mcp --version` from an empty temp directory.
- Data is synthetic only. No recorded LLM responses are needed because the MCP path has no LLM.

### Property test generators

Domain arbitraries, never bare `fc.string()`:

- Address line arbitrary: a street or town token from CJK, Devanagari, Arabic, Cyrillic or Latin with diacritics, joined by whitespace runs of 1 to 5 spaces, tabs and non-breaking spaces, in NFC or NFD form.
- Length arbitrary: tokens padded so that line and element lengths land on 15, 16, 17; 34, 35, 36; 69, 70, 71 (the limits in `iso20022-addresses.md`).
- Input arbitrary: 1 to 4 lines, `countryHint` absent or a country in scope, a pack from the bundle, `form`, and `messageVersion` among those the pack declares.

## Correctness Properties

### Property 1: P1 P-MCP-1 never invents or truncates

**Validates: Requirements 6.1, 6.3, 6.5, 6.6**

FOR ALL valid `structure_address` inputs, THE Structure_Tool SHALL satisfy: every `fields[i].provenance` parses with `ProvenanceSchema`, and `fields[i].value` is no longer than the limit of its element in the requested message version (`maxLengthIn`); an over-length value is absent from `fields` and a `length.exceeded` finding names its element.

Test: one fast-check test in `test/properties.test.ts`, named `P-MCP-1: ...`, `numRuns` 500 or more.
Planted bug: in `place` call site, replace the skip of an over-length value with `value.slice(0, limit)` (truncation). The property fails with a counterexample whose value is exactly one past a limit (for example a 36-character `TwnNm`); the counterexample and seed are recorded in `docs/kiro-usage.md` before the real code is restored. A second plant that drops provenance validation is not needed because the Proposal constructor already rejects it.

### Property 2: P2 P-MCP-2 deterministic output

**Validates: Requirements 7.1, 7.3**

FOR ALL valid `structure_address` inputs, THE Structure_Tool SHALL satisfy: two calls with the same input and the same Pack version return byte-identical `structuredContent` and `content` text.

Test: one fast-check test named `P-MCP-2: ...`, `numRuns` 500 or more, comparing `JSON.stringify` of two calls.
Planted bug: add a module-level counter or `Date.now()` into the output (for example a `generatedAt` field). The property fails on the first run; counterexample and seed are recorded.

### Property 3: P3 P-MCP-3 no network socket

**Validates: Requirements 12.1, 12.2, 12.3**

FOR ALL tool calls, THE MCP_Server SHALL satisfy: it calls none of `net.connect`, `net.Socket.prototype.connect` and `dns.lookup`.

Test: the property ranges over a finite set (the four tools), so it is one contract test, `P-MCP-3: server runs every tool with network calls disabled`, in `test/contract.test.ts`. It starts the server under `--import test/no-network.mjs` and calls each tool once. The test name contains the property ID and no other test does.
Planted bug: add a `dns.lookup("example.invalid", cb)` call at server start. The preload throws, the startup or first call fails, and the test fails; the failure output and the seed (none, deterministic) are recorded.

## Requirements Traceability

| Property | Requirements |
|---|---|
| P1 P-MCP-1 | R6.1, R6.3, R6.5, R6.6 |
| P2 P-MCP-2 | R7.1, R7.3 |
| P3 P-MCP-3 | R12.1, R12.2, R12.3 |

## As-built notes (M3-02)

Claude Code implemented the spec's tasks and made these review edits; Kiro wrote the spec above.

- **Layout.** The schemas live in `src/tools/schemas.ts` (not `src/schemas.ts`); `src/tools/errors.ts` holds `ToolError` and the codes; `src/prolog.ts` is the byte-wise prolog scan. `list_packs`, `explain_rule` and `preflight_pain001` are synchronous functions; `structure_address` is async (the pipeline is). `tsc -b` emits to `dist/lib/` (unused), so it never collides with the bundle `dist/server.js`. `src/packs.ts` walks up from its own file to find `dist/packs` (works from the bundle, an installed tarball and `src/` under vitest).
- **Bundle.** esbuild keeps every bare import external except `@4x35/*`; `@4x35/formats` modules are marked side-effect free in the bundle step so unused codecs (SheetJS, papaparse, xmllint-wasm, chardet, iconv-lite) drop out. That leaves `sax` (the pain.001 scanner) as a third runtime dependency beside the SDK and zod; `scripts/bundle.ts` fails the build if the bundle imports any package that is not a declared dependency. The bundle carries chromium-i18n-derived country formats (CC-BY 4.0), so the build copies the repository `LICENSE` and `NOTICE` into `dist/` and the tarball ships both.
- **Errors.** A `Tool_Error` carries no `structuredContent`: the SDK 1.32.2 client validates `structuredContent` against the success output schema even on `isError`, so the error is the text `{"error":{"code","message"}}` only. The reader's own codes pass through (`pain001.not_well_formed`, `pain001.encoding_unsupported`, `pain001.decode_error`, `pain001.not_pain001`, `pain001.unsupported_version`, `pain001.no_parties`) instead of one `pain001.unreadable`, plus `file.not_found`, `file.not_a_file` and `internal.error` (error class name only). Malformed input: SDK 1.32.2 answers with an `isError` result whose text is `MCP error -32602: Input validation error: ...` followed by one `<issue> at <path>` line per zod issue.
- **preflight_pain001.** The prolog scan stops on the `E` of `<!DOCTYPE` (test: the highest byte read is that `E`, the whole-file read never happens). There is no separate `containsDoctype` pass: `readPain001` already refuses a DOCTYPE anywhere (M2-03). Output: `file {messageVersion, signed, parties}`, `transactions[] {pmtInfIndex, txIndex, parties[] {role, xpath, form, evaluated, findings}, counts}`, `summary {transactions, withFindings, reject, strip, warn}`. `evaluated: false` marks the initiating party (no pack rule addresses it). The pack is resolved before the file is opened.
- **structure_address.** Findings have one shape for every stage: `{stage: input|structuring|placement|rules, code, severity, element, messageKey, params, message}`; for a rule, `message` is the pack rule's note. A hint that no line names gives `country_hint.unmatched`; lines that name another country give `country_hint.conflict` (both `warn`). `rejected` lists the Proposal's rejected candidates as `{element, reason}`.
- **explain_rule** has no `checkedAgainst` (it reports no check); it returns `pack {id, version}` and the source's `docVersion` and `locator` (the part after `#`). `list_packs` adds each pack's `chain` and rule count.
- **Goldens.** 22 cases: 14 `structure_address` inputs (JP, IN, DE, GB, US, three hybrid, hint matched / unmatched / conflicting, an over-length town) plus an unknown-pack error, `list_packs`, `explain_rule` for a `reject` and a `warn` rule plus an unknown rule, and `preflight_pain001` on both demo files and a committed DOCTYPE fixture (`test/fixtures/doctype.pain.001.xml`). Goldens are exempt from Biome formatting (`biome.json` override) because the test compares them byte for byte.
- **Preload.** `test/no-network.mjs` also blocks `net.createConnection` and `dns.promises.lookup`, and calls `syncBuiltinESMExports()`. The first P-MCP-3 plant (`import { lookup } from "node:dns"`) was **not** caught without that call: an ESM named import keeps the original binding. A probe test now checks all four blocks, including the named import.

### Planted bugs (recorded before the real code was restored)

| Property | Plant | Result |
|---|---|---|
| P-MCP-1 | `structure-address.ts` cut every structured value to 35 code points before placement | failed, seed 2094958223, counterexample `lines: ["AAAA…(71 × A) AB10 2WW ", "Juniper "]`, structured, pain.001.001.03, shrunk 11 times |
| P-MCP-2 | `checkedAgainst` gained a trailing space when `process.hrtime.bigint()` was odd | failed after 1 test, seed -1158923762, counterexample `lines: ["1 "]`, structured, pain.001.001.03 |
| P-MCP-3 | `cli.ts` called `lookup("localhost")` (ESM named import from `node:dns`) at startup | with `syncBuiltinESMExports()` in the preload: the server exits on start and the test fails with `MCP error -32000: Connection closed` (deterministic, no seed) |
