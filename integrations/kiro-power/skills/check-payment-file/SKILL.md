---
name: check-payment-file
description: Pre-flight the party addresses in a pain.001 payment file against a 4x35 rule pack and explain the findings. Use when the user asks to check, validate or pre-flight a pain.001 file, or asks whether its addresses are structured or hybrid enough for a bank's rules.
---
# Check a payment file

Use the `4x35` MCP server bundled with this power. It runs locally over stdio and opens no network
connection, so the file never leaves this machine.

## Steps

1. **Find the file.** Ask for it if the user has not named one. Pass `preflight_pain001` an
   **absolute path**. The server runs inside the power's own directory, so a relative path would be
   resolved there, not in the user's workspace. Build the absolute path from the workspace root.
2. **Choose the pack.** Call `list_packs`. If the user named a bank or scheme, pick the matching pack.
   Otherwise say which packs exist and use the one they choose. With a single pack, say that you are
   using it. A pack id can be `<id>` (its highest version) or `<id>@<version>`.
3. **Run the check.** Call `preflight_pain001` with `{ "path": "<absolute path>", "packId": "<pack>" }`.
4. **Report.** Start with the result's `checkedAgainst` value. It already reads
   "checked against `<pack>@<version>`"; quote it as it is. Then give:
   - the message version and the number of transactions, from `file` and `summary`
   - the totals from `summary`: transactions with findings, the `reject`, `strip` and `warn` counts,
     and the transactions per `status` (red, amber, green)
   - for each transaction that has findings: its `txId` (`<pmtInfIndex>:<txIndex>`), `endToEndId`
     and `status`, then each party's role and form, and each finding's severity, code and message.
     A debtor-side party is listed under every transaction of its payment-information block
5. **Explain.** A finding with stage `rules` carries the rule id in its `code`. For each distinct
   rule id, call `explain_rule` once to get the rule's
   note and its source. Quote the source's title, URL and retrieved date. Never quote bank guide text:
   the note is the pack's own paraphrase.
6. **Suggest the next step.** For an unstructured or over-length address, offer the
   `structure-address` skill on that party's lines.

## Wording rules

- A finding is about the rules in the pack. Say "checked against `<pack>@<version>`". Never say or
  imply what a bank or a payment system will do with the file.
- Severities are the pack's: `reject`, `strip` and `warn` are its labels for how serious a rule
  break is. They do not predict a bank's handling.
- Swift's cutover date for unstructured addresses is not set; it was deferred on 27 Aug 2026. Never
  present a date as fixed or near.
- Do not edit the file. This power only reads it.

## Errors

A tool error comes back as a result with `isError: true` and the text
`{"error":{"code":"…","message":"…"}}`. It has no structured content: the SDK client checks
structured content against the success schema, so the server sends errors as text only. Parse the
text and explain the code. Do not retry with the same input.

| Code | What to tell the user |
|---|---|
| `file.not_found`, `file.not_a_file`, `file.unreadable` | The path is wrong or unreadable. Check that it is absolute. |
| `file.too_large` | The file is over 10 MiB. Split it. |
| `pain001.doctype_forbidden` | The file declares a `<!DOCTYPE`. It is refused for safety and nothing after it is read. |
| `pain001.encoding_unsupported`, `pain001.decode_error`, `pain001.not_well_formed` | The file is not readable XML in a supported encoding. |
| `pain001.not_pain001`, `pain001.unsupported_version`, `pain001.no_parties` | The file is not a pain.001 in a version the server reads, or it has no party addresses. |
| `pack.not_found`, `pack.version_not_declared` | Call `list_packs` and choose a pack and version that exist. |
| `internal.error` | Report it as a fault in the server. |

Malformed arguments come back as `isError: true` with the text
`MCP error -32602: Input validation error: …`. Fix the argument it names.
