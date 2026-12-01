---
name: explain-rule
description: Explain one rule of a 4x35 rule pack, what it checks, its severity and the public source it cites. Use when the user asks why a pain.001 or address finding was raised, or what a rule id such as one from a pre-flight result means.
---
# Explain a rule

Use the `explain_rule` tool of the `4x35` MCP server bundled with this power.

## Steps

1. Get the rule id and the pack. A pre-flight or structuring result names both: a finding with stage
   `rules` carries the rule id in its `code`, and the result's `pack` gives the id and version. If the pack is unknown, call `list_packs`.
2. Call `explain_rule` with `{ "packId": "<id>@<version>", "ruleId": "<rule id>" }`.
3. Answer with:
   - the pack and version, as "rule `<rule id>` in `<pack>@<version>`"
   - the rule's `note`, which is the pack's own paraphrase
   - what it checks (`check`), its `severity`, the `parties` it applies to and its `when` condition
   - the source: `title`, `url`, `docVersion`, `retrieved` and the `locator` inside the document
   - its `origin`: whether the pack declares the rule itself or inherits it through `extends`

## Wording rules

- The note is the pack's paraphrase of a public guide. Quote the note, cite the source by title and
  URL, and never reproduce the guide's text.
- A severity is the pack's label for how serious a break is. It does not predict what a bank or
  payment system will do. Say that a file or address was "checked against `<pack>@<version>`".
- Swift's cutover date for unstructured addresses is not set; it was deferred on 27 Aug 2026. Never
  present a date as fixed or near.

## Errors

A tool error is a result with `isError: true` and the text `{"error":{"code":"…","message":"…"}}`,
with no structured content. `rule.not_found` means the rule id is not in that pack: check the id and
the version. `pack.not_found` or `pack.version_not_declared` means that you should call `list_packs`.
