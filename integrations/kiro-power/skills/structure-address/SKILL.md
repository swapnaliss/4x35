---
name: structure-address
description: Structure one free-text payment address (up to 4 lines of 35 characters, MT style) into ISO 20022 structured or hybrid address elements, showing each field's provenance. Use when the user pastes an address block and asks for PstlAdr elements, a structured or hybrid address, or the TwnNm, PstCd or Ctry of an address.
---
# Structure an address

Use the `structure_address` tool of the `4x35` MCP server bundled with this power. It runs locally,
with no language model and no network.

## Steps

1. **Collect the input.** Get 1 to 4 address lines exactly as written. Keep their spelling, case and
   order. Do not fix, translate or complete them first. Ask for:
   - the target form: `structured` or `hybrid`
   - the message version: `pain.001.001.03`, `pain.001.001.09` or `pain.001.001.12`
   - optionally, the country as an ISO alpha-2 code (`countryHint`)
2. **Choose the pack.** Call `list_packs` and use the user's pack, or the only one, and say which.
3. **Call** `structure_address` with `lines`, `packId`, `form`, `messageVersion` and, if given,
   `countryHint`.
4. **Show every placed field** in a table with these columns:
   - `element`, plus `index` for `AdrLine`
   - `value`, exactly as returned
   - `provenance`: its kind and the span or transform it records
   - `placedFrom`, when a value was moved into an `AdrLine`
5. **Show what is missing.** List the `findings` with stage, severity, code and message, and list the
   `rejected` candidates with their reasons. If `needsReview` is true, say that a person must review
   the address before it is used.
6. Start the answer with the result's `checkedAgainst` value. It already reads
   "checked against `<pack>@<version>`"; quote it as it is.

## Never invent

- Every value you show must come from the tool's `fields`, with its provenance. Never fill, guess,
  complete or correct a field yourself, even when the answer looks obvious, such as a missing
  country, a postcode or a town spelling. A field with no provenance stays empty, and it is a
  finding for review.
- `countryHint` never becomes a value. It only marks an input line that names that country. If no
  line names it, or a line names another country, the tool returns a warning finding.
- Never truncate. An over-length value is left out with a `length.exceeded` finding. Report the
  finding; do not shorten the value.
- pain.001.001.03 has no `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` or `DstrctNm`. In hybrid form,
  the pack may place such a value in an `AdrLine` (`placedFrom` names the element). Otherwise it is a
  finding.
- Hybrid form needs `TwnNm` and `Ctry`, takes at most 2 `AdrLine`, and repeats no value.

## Wording rules

- Say "checked against `<pack>@<version>`". Never say or imply what a bank will do with the address.
- Swift's cutover date for unstructured addresses is not set; it was deferred on 27 Aug 2026. Never
  present a date as fixed or near.

## Errors

A tool error is a result with `isError: true` and the text `{"error":{"code":"…","message":"…"}}`,
with no structured content. Parse the text and explain the code. `pack.not_found` and
`pack.version_not_declared` mean that you should call `list_packs` and choose again. A malformed
argument, such as a fifth line or a line over 280 characters, comes back as
`MCP error -32602: Input validation error: …`.
