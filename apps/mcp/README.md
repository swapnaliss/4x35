# 4x35 MCP server

A local [Model Context Protocol](https://modelcontextprotocol.io) server for 4x35. It turns free-text
payment addresses (up to 4 lines of 35 characters, as in MT messages) into ISO 20022 structured or
hybrid address elements. It also checks the party addresses in a pain.001 file against a bundled
rule pack.

- **Transport:** stdio only. There is no HTTP or SSE listener.
- **Local only:** the rule packs are bundled in the package (`dist/packs/`), and the server opens no
  network connection, so no data leaves the machine. A contract test runs every tool with network
  calls disabled (P-MCP-3).
- **No token, no account:** the server does not call the hosted 4x35 API.
- **Deterministic:** no language model and no reference-dataset lookup. The same input and the same
  pack version give byte-identical output (P-MCP-2).

## Install and run

Node.js 24 or later. From this repository:

```bash
npm ci
npm run build -w apps/mcp          # tsc, esbuild bundle -> dist/server.js, packs -> dist/packs/
node apps/mcp/dist/server.js --version
```

From a packed tarball, for example on another machine:

```bash
npm pack -w apps/mcp               # writes 4x35-mcp-<version>.tgz
npm install ./4x35-mcp-<version>.tgz
npx 4x35-mcp --version
```

The bin is `4x35-mcp` and it points to `dist/server.js`. With no arguments it speaks MCP on stdin and
stdout. Its one startup line goes to stderr, because stdout carries the protocol. `--help` prints the
usage.

An MCP client config (for example a `mcp.json`):

```json
{
  "mcpServers": {
    "4x35": { "command": "npx", "args": ["4x35-mcp"] }
  }
}
```

From a checkout, use `"command": "node", "args": ["apps/mcp/dist/server.js"]`. The server reads no
environment variables.

## Tools

Every tool's input and output schema comes from zod. `tools/list` publishes the derived JSON Schemas
(golden copy: `test/golden/tools-list.json`). Provenance, element, country-code, form,
message-version, severity and party-role schemas are the ones `@4x35/core` shares with the API.

| Tool | Input | Result |
|---|---|---|
| `list_packs` | none | The offered bundled version of each pack id: the latest, unless `OFFERED_VERSIONS` in `@4x35/rulepacks` pins an older one (any other bundled version is not listed, but still resolves when named as `<id>@<version>`): its id and version, its `extends` chain, its sources (URL and retrieved date), `effective_from`, the message versions with their forms and `AdrLine` overflow, and the rule count |
| `structure_address` | `lines` (1 to 4 strings), `countryHint?` (alpha-2), `packId` (`<id>` or `<id>@<version>`), `form` (`structured` or `hybrid`), `messageVersion` (`pain.001.001.03`, `.09` or `.12`) | The placed elements: each `element`, `index`, `value`, `provenance`, `confidence` (the M2-15 confidence-table score from core: an ordinal score between 0 and 1, not an accuracy) and `placedFrom`. Also the findings (by stage: input, structuring, placement, rules), the rejected candidates, the detected country, `needsReview` and `checkedAgainst` |
| `preflight_pain001` | `path` (a local file), `packId` | For each transaction (`CdtTrfTxInf`): its `txId`, `endToEndId`, `status` (red, amber, green) and counts, and every party it involves (its payment-information block's debtor side, then its own) with role, xpath, form and rule findings. Also a summary and `checkedAgainst`. See [Pre-flight output](#pre-flight-output) |
| `explain_rule` | `packId`, `ruleId` | The rule in our own words (`note`), what it checks, its severity, parties and condition, and the source it cites: title, URL, document version and retrieved date |

These rules hold for every tool:

- **Never invents a value.** Each value is a span of the input or a recorded transform of one, with
  its provenance. A value the lines do not support stays empty and becomes a finding.
  `countryHint` never becomes a value. It only marks an input line that names that country. If no
  line names it, or the lines name another country, you get a warning finding.
- **Never truncates.** A value longer than its element in the chosen message version is left out
  with a `length.exceeded` finding. pain.001.001.03 lacks `BldgNm`, `Flr`, `PstBx`, `Room`,
  `TwnLctnNm` and `DstrctNm`. In hybrid form, such a value goes to an `AdrLine` when the pack allows
  it (`placedFrom` names the source element). Otherwise it is a finding.
- **Wording:** a result says "checked against `<pack>@<version>`". It never says what a bank will do.
- **Read only:** `preflight_pain001` opens the file read-only (10 MiB at most) and never writes it.
  It reads the XML prolog one byte at a time and refuses a `<!DOCTYPE` before reading anything
  beyond it.

A failure that you can act on, such as an unknown pack or rule, an unreadable or oversized file, a
`<!DOCTYPE`, or a version the pack does not declare, comes back as a tool result with
`isError: true` and the text `{"error":{"code":"…","message":"…"}}`. For malformed input, the SDK
returns an MCP error (`-32602`) that lists each zod issue with its path. The server stays up after
both kinds of error.

### Pre-flight output

`preflight_pain001` runs core `runPreflight` (M2-21), the same composition as the hosted
pre-flight, on the file's parties and transactions (read by `preflightPartiesOf` and
`preflightTransactionsOf` from `@4x35/formats`). It has no master list, so no party is linked and it
reports only the "before" side: the file as it is. For the same file and pack, its findings are the
hosted run's "before" findings. The payment context per party is the core one: service level,
currency, debtor and creditor country, the debtor agent's country (from its BIC, else the debtor
account) and, for an agent, whether it has a BIC.

Changed on 2 Dec 2026 (BL-01 7308693891); the tool names, input and error codes are unchanged:

- `transactions` holds one entry per `CdtTrfTxInf`. `pmtInfIndex` and `txIndex` are never null now.
  The pseudo-transaction with `txIndex: null` for the debtor side is gone: the payment-information
  block's parties (debtor, debtor agent, ultimate debtor) are listed under each of its transactions,
  so their findings count once per transaction, as in the hosted run.
- New per transaction: `txId` (`<pmtInfIndex>:<txIndex>`), `endToEndId`, `status` (red = any
  `reject`; amber = `strip` or `warn` only; green = no finding).
- New in `summary`: `status` with the number of transactions per status.
- The initiating party is no longer listed: no pack rule addresses it. `evaluated` stays in the
  output for compatibility and is always `true`.
- Agent rules that depend on the debtor agent's country or on a BIC now apply, as they do in the
  hosted run.

## Rule packs

At build time, `scripts/bundle-packs.ts` copies `packages/rulepacks/packs/<id>/<version>.json` into
`dist/packs/`. It skips packs whose id starts with `_`, which are test fixtures. Then it loads each
copied pack with the real loader, so a broken pack fails the build. Pack notes are our own
paraphrases, and each rule cites its public source by URL. No bank guide text is copied.

## Tests

```bash
npm run test -w apps/mcp
```

This builds the bundle first. Then it runs:

- the contract tests (`test/contract.test.ts`): the built server runs as a child process behind the
  SDK client, and its output is compared with the goldens in `test/golden/`. Refresh them with
  `UPDATE_GOLDEN=1`.
- the P-MCP-3 no-network run (`test/no-network.mjs` preload)
- the prolog tests (`test/prolog.test.ts`)
- fast-check P-MCP-1 and P-MCP-2 (`test/properties.test.ts`, 500 runs each)

The inputs are synthetic: lines from the M2-24 demo set and its two pain.001 files.

The spec is `.kiro/specs/mcp-server/`.

## Licence

Apache-2.0, like the rest of 4x35. The build copies the repository's `LICENSE` and `NOTICE` into
`dist/`, so the tarball carries both. The bundle includes country formats derived from the
chromium-i18n address data (CC-BY 4.0), and `NOTICE` gives that attribution. The runtime
dependencies are installed from npm under their own licences: `@modelcontextprotocol/sdk` (MIT),
`zod` (MIT) and `sax` (BlueOak-1.0.0).
