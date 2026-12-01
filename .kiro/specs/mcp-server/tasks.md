# Implementation Plan: MCP server (M3-02)

## Overview

Ticket M3-02 adds the workspace `apps/mcp`: a local stdio MCP server with four tools, bundled rule packs, contract tests and three properties. It calls `packages/core`, `packages/rulepacks` and `packages/formats` directly. Task 1 adds a workspace and dependencies, so it claims the `package-lock.json` hot file: run it alone, one ticket at a time.

Rules that apply to every property task (P-MCP-1, P-MCP-2, P-MCP-3):
- Use fast-check 4.10.2 with at least 500 runs. Use domain arbitraries, never bare `fc.string()`.
- The task first adds a deliberately wrong implementation, runs the test, and records the counterexample and seed in `docs/kiro-usage.md`. It then restores the real code and keeps the permanent test.
- The test name contains the property ID.

## Tasks

- [x] 1. Create the `apps/mcp` workspace (M3-02)
  - Add `apps/mcp/package.json` (`"type": "module"`, bin `4x35-mcp` to `dist/server.js`, `@modelcontextprotocol/sdk` 1.32.2 and `zod` as dependencies, esbuild 0.28.2 as a dev dependency), `tsconfig.json` and the Biome config entry.
  - Update `package-lock.json` and confirm `npm ci` passes.
  - _Requirements: R1.2, R2.5_

- [x] 2. Implement the server shell (M3-02)
  - [x] 2.1 Create `src/cli.ts` and `src/server.ts`
    - `--version` prints the package version and exits. Otherwise start `McpServer` on `StdioServerTransport` and write one startup line to stderr.
    - Write nothing to stdout except protocol messages. Open no HTTP or SSE listener.
    - _Requirements: R1.1, R1.3, R1.4, R1.5, R1.6_
  - [x] 2.2 Create `src/schemas.ts` and the shared helpers (M3-02)
    - Reuse `ProvenanceSchema`, `ElementSchema`, `CountryCodeSchema`, `TARGET_FORMS`, `MESSAGE_VERSIONS`, `SEVERITIES` and `PARTY_ROLES` from `packages/core`.
    - Add `PackIdArg`, `checkedAgainstLabel`, `toolError`, `ok` with fixed key order.
    - _Requirements: R3.2, R3.3, R7.2, R10.1, R11.2_
  - [x] 2.3 Create `src/packs.ts` (M3-02)
    - Load packs only from `dist/packs` next to the bundle, with `listPacks` and `loadPack`. Resolve `<id>` to the highest version.
    - _Requirements: R2.4, R11.2_

- [x] 3. Implement the tools (M3-02)
  - [x] 3.1 Implement `list_packs` in `src/tools/list-packs.ts`
    - _Requirements: R4.1, R4.2_
  - [x] 3.2 Implement `explain_rule` in `src/tools/explain-rule.ts`
    - _Requirements: R9.1, R9.2, R9.3, R9.4_
  - [x] 3.3 Implement `structure_address` in `src/tools/structure-address.ts`
    - Run `runPipeline` with no dataset and no LLM port, then `place`, then `evaluate` for `creditor`. Handle `countryHint` as a country line only when an input line resolves to it, else a `warn` finding.
    - Leave over-length values out with `length.exceeded`; never truncate. Return `placedFrom` on overflow into `AdrLine` and the Checked_Against_Label.
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R6.1, R6.2, R6.3, R6.4, R6.5, R10.1_
  - [x] 3.4 Implement `preflight_pain001` in `src/tools/preflight-pain001.ts`
    - Read-only open, 10 MiB limit, byte-at-a-time prolog read that stops at `<!DOCTYPE` (any case), then `readPain001` and per-party `evaluate` grouped by payment information and transaction index.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R10.1, R11.3_
  - [x] 3.5 Register the four tools in the Tool_Registry and map thrown errors to Tool_Error (M3-02)
    - _Requirements: R3.1, R3.2, R11.1, R11.2, R11.4_

- [x] 4. Build and bundle (M3-02)
  - [x] 4.1 Create `scripts/bundle.ts`
    - Bundle `src/cli.ts` with esbuild into one ESM `dist/server.js`; bundle `@4x35/*`, keep `@modelcontextprotocol/sdk` and `zod` external.
    - _Requirements: R2.5_
  - [x] 4.2 Create `scripts/bundle-packs.ts`
    - Copy every pack whose id does not start with `_` into `dist/packs/<id>/<version>.json`, load each with `loadPack` from there, and fail the build on any error.
    - _Requirements: R2.1, R2.2, R2.3_
  - [x] 4.3 Wire the `build` and `test` scripts in `apps/mcp/package.json`, including a vitest `globalSetup` that builds the bundle (M3-02)
    - _Requirements: R2.1, R13.1_

- [x] 5. Contract tests (M3-02)
  - [x] 5.1 Create `test/contract.test.ts` and `test/golden/tools-list.json`
    - Start the built server as a child process through the SDK `Client` and `StdioClientTransport`; compare `tools/list` with the golden. Support `UPDATE_GOLDEN=1`.
    - _Requirements: R3.1, R3.4, R13.1_
  - [x] 5.2 Add golden cases for `structure_address`, `list_packs` and `explain_rule` (M3-02)
    - At least 12 synthetic inputs from `data/demo/gold.jsonl` covering JP, IN, DE, GB, US and one hybrid case.
    - _Requirements: R4.1, R5.4, R9.1, R13.2, R13.5_
  - [x] 5.3 Add golden cases for `preflight_pain001` on the `.03` and `.09` demo files (M3-02)
    - _Requirements: R8.6, R8.7, R13.3_
  - [x] 5.4 Add the error and wording cases (M3-02)
    - Malformed input followed by a successful call; a `<!DOCTYPE` file in a temp directory that returns `pain001.doctype_forbidden`; a grep of all goldens for "will accept" and "will reject".
    - _Requirements: R8.3, R10.2, R10.3, R11.1, R11.4, R13.4_
  - [x] 5.5 Write contract test P-MCP-3 with `test/no-network.mjs`
    - The preload makes `net.connect`, `net.Socket.prototype.connect` and `dns.lookup` throw. Start the server with `--import` and call every tool once. The test name is `P-MCP-3: server runs every tool with network calls disabled`.
    - **Validates: P3**
    - _Requirements: R12.1, R12.2, R12.3_

- [x] 6. Property tests in `test/properties.test.ts` (M3-02)
  - [x] 6.1 Write the domain arbitraries
    - Lines with whitespace runs (3 or more), tabs, non-breaking spaces, NFC and NFD, CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, and lengths around 15/16/17, 34/35/36 and 69/70/71.
    - _Requirements: R14.2_
  - [x] 6.2 Write property test P-MCP-1
    - **Property 1: Never invents or truncates (P-MCP-1)**
    - **Validates: P1**
    - _Requirements: R6.1, R6.3, R6.5, R6.6, R14.1, R14.3_
  - [x] 6.3 Write property test P-MCP-2
    - **Property 2: Deterministic output (P-MCP-2)**
    - **Validates: P2**
    - _Requirements: R7.1, R7.3, R14.1, R14.3_

- [x] 7. README and spec log (M3-02)
  - [x] 7.1 Write `apps/mcp/README.md`
    - Install, the four tools, privacy (local only), and the exact `command` and `args` for M3-03.
    - _Requirements: R1.2, R12.1_
  - [x] 7.2 Log this spec action and the planted-bug records in `docs/kiro-usage.md` (M3-02)
    - Add a row with the date, ticket M3-02, surface, what ran, Kiro version and credits used, as the ticket's deliverables require.
    - _Requirements: R14.3_

- [x] 8. Packaging check (M3-02)
  - Run `npm pack -w apps/mcp`, install the tarball in an empty temp directory and run `npx 4x35-mcp --version`.
  - _Requirements: R2.5, R1.3_

- [x] 9. Final checkpoint - Ensure all tests pass
  - Run `npm run build -w apps/mcp` and `npm run test -w apps/mcp`; ensure all tests pass, ask the user if questions arise.
  - _Requirements: R13.1, R14.1_

## Notes

- Property tasks are not marked optional: the specs steering requires each property to be tested and shown to catch a planted bug.
- P-MCP-3 is proven by one contract test because the tool set is finite; it is the only test whose name contains `P-MCP-3`.
- Task 1 claims `package-lock.json`; no other ticket may change it at the same time.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3", "3.4"] },
    { "id": 3, "tasks": ["3.5", "4.1", "4.2"] },
    { "id": 4, "tasks": ["4.3", "6.1"] },
    { "id": 5, "tasks": ["5.1", "6.2", "6.3"] },
    { "id": 6, "tasks": ["5.2", "5.3", "5.4", "5.5"] },
    { "id": 7, "tasks": ["7.1", "7.2", "8"] },
    { "id": 8, "tasks": ["9"] }
  ]
}
```
