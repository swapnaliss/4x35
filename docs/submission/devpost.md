# 4x35: Devpost submission text

<!--
Owner, in M4-SUBMIT: paste each section into the matching Devpost field. This file holds no credentials.
The private "testing credentials" field is filled from `.sandbox-credentials.md` (never pasted here).
Every number below is in docs/submission/claims.md; check with
`node scripts/check-claims.mjs docs/submission/devpost.md docs/submission/claims.md`.
OWNER CHECK (M4-05 scope 4, not done by the agent, no Devpost login): compare these headings with the live
form and its length limits (the tagline limit is usually 60 characters; the one below is 50).
-->

## Project name

4x35

## Tagline

SWIFT's MT messages died. Their addresses didn't.

## Category

**Resurrection** (Kiroween 2026).

**The dead technology.** SWIFT MT messages carried a party's address as free text: the four 35-character
address lines. MT is giving way to ISO 20022, which wants the address split into elements: street, building
number, postcode, town, country. The free-text lines never left the supplier masters, payroll exports and ERP
files that feed today's payment files. 4x35 brings that format back to life in the shape the new standard asks
for, and keeps a record of where every piece came from.

## Inspiration

A bank notice quoted in a user forum thread (an IFS Community thread, May-Jul 2026) says the unstructured
address field "will be ignored" by the bank's system. The people who feel it first are AP and payroll clerks
holding thousands of supplier and employee addresses typed as free text, often with only the country filled
in. Tools exist for banks and large treasury systems. We wanted one a mid-size payer could use.

The deadline itself is uncertain. Swift postponed the removal of unstructured addresses on 27 Aug 2026, and no
new date is set. Some market infrastructures keep their own dates. That is a reason to fix the data carefully,
not in a panic.

## What it does

1. **Upload** a supplier or employee list (CSV or XLSX), a pain.001 file (`.03`, `.09` or `.12`) or an MT101
   file. Columns are auto-detected and mapped.
2. **Pick a bank rule pack and a target form** (structured or hybrid). Packs are versioned data built from
   public bank guides, with the source URL and retrieval date kept for each rule. The guides' text is never
   copied.
3. **Health report:** what passes and what fails, why, by country. Every result reads "checked against
   `<pack>@<version>`". 4x35 does not predict what a bank will do.
4. **Review queue:** sorted by risk, keyboard-first. Every proposed field carries its provenance (`span`,
   `transform`, `dataset`, `inferred`, `human` or `external`) and a reason. A value with no provenance is not
   proposed: the field stays empty for a person. Over-length values are findings, never truncated. Dataset
   values need a unique match backed by a span of the input, and are never auto-approved. A person approves
   every change; records that meet the auto-approval rules can be approved in bulk.
5. **Link** approved addresses into the payment file by account and normalised name. Ambiguous matches go to
   review.
6. **Pre-flight** the payment file against the pack, transaction by transaction.
7. **Export** the corrected payment file (edited by byte splice of the address ranges only, then checked
   against the XSD), the corrected list in its original layout, and an audit report (record, before, after,
   approver, pack version).

**One scripted run on production, on synthetic data** (2026-12-03, the figures are in
`docs/evidence/storyboard-run-2026-12-03.json`):

- Health of a 500-record synthetic list, checked against `cbpr-plus-generic@1.1.0`, structured: before review
  0 pass / 500 fail; after review 171 pass / 329 fail.
- Review: 81 auto-approvable, bulk-approved; then by keyboard 378 approved and 41 marked unknown.
- Link: 482 matched, 6 ambiguous, 7 none.
- Pre-flight of the payroll pain.001 file, checked against `nordea@1.1.0`: 494 transactions; before: 494 red;
  after: 337 red, 10 amber, 147 green.
- Export: the corrected pain.001 is valid against the XSD with 0 findings, and the corrected list re-imports
  with its original headers unchanged.

The records still failing come from rows whose text has no country and from a charset rule. We show them as
findings. The run has not been repeated on the packs since updated (`nordea@1.2.0`, `cbpr-plus-generic@1.2.0`).

**Accuracy, per country with n.** Deterministic pipeline (no LLM, dataset lookup off) on a hand-labelled set of
211 addresses in 20 countries. The reference is Claude-drafted and owner sample-reviewed, and precision on it is
in-sample, so it is not a headline. Structured address, field exact match 42.1% (495/1177), all mandatory fields
correct 32.7% (69/211), invented values 0. Examples: DE 54.5% (n = 13), JP 53.5% (n = 10), GB 13.4% (n = 13,
postcodes in this set are partial). Countries with n below 10 are marked "small sample". The full table is in
the README and on the app's `/accuracy` page. On a synthetic set (500 rows, the generator's own gold,
reported separately) field exact match is 42.4% (1093/2580), invented 0.

The optional LLM labeller was run live once on 2026-12-03 (`claude-haiku-5-5`) with 0 invented values. That run
measures agreement with earlier recorded responses and cost, not accuracy, and is never blended with the
figures above.

The same engine is also an **MCP server** (stdio, local, no network), a **Kiro power** that wraps it, and a
**Kiro Crew app** that answers in a chat channel with counts only.

All supplier, employee and payment data in the app, the demo and the judge sandboxes is synthetic.

## How we built it

**Stack.** Node.js 24 and TypeScript in one npm-workspaces modular monolith: a pure `core` package (no I/O),
format codecs, rule packs, Drizzle on Postgres 17, pg-boss jobs in Postgres, a Hono API with generated OpenAPI,
and a React SPA, hosted on Render in Frankfurt. Design decisions are recorded as ADRs.

**Kiro, used for real.** The full account, with evidence, is `docs/kiro-writeup.md`; every Kiro session and its
credit use is in `docs/kiro-usage.md`.

- **Specs.** 39 specs with 554 requirements and 1270 tasks in `.kiro/specs/`: EARS requirements, a design with
  named correctness properties, and tasks. Work on a capability started from its tasks. Most came from one
  headless Kiro CLI spec turn given the ticket and the ADRs; one (`ingest-pain001`) was written in the Kiro IDE.
- **Property-based testing.** Each spec names its properties (for example never invent, exact spans, no
  truncation, never auto-approve dataset values) and each property is a fast-check test with a planted bug the
  test must catch.
- **Steering.** 8 files in `.kiro/steering/`, authored by Kiro from our project documents. The ISO 20022
  address rules load only when Kiro touches `packages/core` or `packages/rulepacks`; never-invent is always in
  context.
- **Hooks.** 3 hooks: re-run the property tests when a core file is saved, re-run the pack checks when a pack is
  saved, and log each completed spec task. They fired in real Kiro CLI sessions, and one failed run is kept as
  evidence.
- **Custom agent.** 1 agent, `rulepack-author`, drafts a rule pack from a public guide and checks its own output
  for copied guide text. Its draft is evidence only: the shipped packs were encoded from the spec tasks.
- **MCP and power.** The project's own MCP server (`list_packs`, `structure_address`, `preflight_pain001`,
  `explain_rule`) is wired in through `.kiro/settings/mcp.json`. The `4x35` Kiro power bundles it, and Kiro
  called the tools through the power on a synthetic payment file (Kiro CLI) and on a synthetic address (Kiro IDE,
  [screenshot](https://github.com/swapnaliss/4x35/blob/main/docs/evidence/kiro-power/kiro-ide-power.png)).
- **Crew.** The Kiro Crew app is in its own public repo, `swapnaliss/4x35-crew`, with its own `.kiro/`. Its token
  holds two scopes and its replies carry counts only. It ran live against production with one synthetic upload.

**Other AI tools, disclosed.** Claude Code (Anthropic) executed the tickets (implementation, tests, pull
requests) and reviewed independently, including the UI review of every frontend change. Claude (Opus 5.5)
drafted the 211 labels of the hand-labelled accuracy reference without running or reading the pipeline; the
owner reviewed a 20-record sample. The optional in-app LLM labeller is `claude-haiku-5-5`: opt-in per
workspace, off in the judge sandboxes, and off in the deterministic accuracy figures. No code from any earlier
project is used. Third-party data (chromium-i18n, GeoNames, Japan Post) is used within its licences, listed in
`NOTICE`. Swift's address model is not used.

## Challenges we ran into

- **Honest measurement.** There was no independent human-labelled set in time, so the reference is labelled for
  what it is: Claude-drafted, owner sample-reviewed. The optional LLM is also a Claude model, so its results are
  agreement with that reference, kept on a separate line.
- **Not inventing has a cost.** Many fields stay empty, and some addresses cannot be fixed from the text alone
  (no country in the text). Some transactions stay red after the run above, and we show that rather than fill
  the gaps.
- **Kiro hooks.** Hooks fire only for the agent's own write tool, and one run where two hooks overlapped failed
  on a test timeout. We kept that failure as evidence that failures are reported.
- **Postal-code data.** GeoNames has no usable postcodes for some countries, so the app never looks those up and
  reports partial coverage instead.

## Accomplishments that we're proud of

- Zero invented values on the hand-labelled set and on the synthetic set, enforced by property tests and a CI
  job that fails otherwise.
- Payment files are edited by byte splice of the address ranges only, and the corrected XML stays valid against
  the XSD. A spreadsheet goes out in the layout it came in.
- Per-country accuracy with n, published in the app, with the limits of the reference stated next to it.
- Nine bank and scheme rule packs built from public guides, each rule citing its source, no guide text copied.

## What we learned

- Writing the spec in Kiro first, then building against its task list, kept review edits small and visible:
  each is logged next to the Kiro session it changed.
- A planted bug per property catches weak tests.
- One overall accuracy figure hides the story. Per-country numbers with n show where the parsers are weak.

## What's next for 4x35

- An independent, human-labelled reference set to replace the Claude-drafted one.
- Continuous checks on the supplier master at entry time; more packs (every major bank, Fedwire, SEPA, CHAPS).
- The same review-plus-rules engine for other ISO 20022 data gaps (purpose codes, LEIs, remittance
  information); distribution through payroll bureaus and small banks.

## Built with

Kiro (CLI, IDE, Crew, powers, hooks, steering, specs), Node.js, TypeScript, Hono, zod, Drizzle ORM, PostgreSQL,
pg-boss, React, Vite, TanStack Router, TanStack Query, Tailwind CSS, shadcn/ui, Model Context Protocol SDK,
Anthropic SDK (optional), vitest, fast-check, Playwright, Biome, Docker, GitHub Actions, Render. Data:
chromium-i18n address metadata, GeoNames, Japan Post (attributions in `NOTICE`).

## Links

| Field | Value |
|---|---|
| App | <https://fourx35-7k5q.onrender.com> |
| Repo | <https://github.com/swapnaliss/4x35> (Apache-2.0). **[OWNER PLACEHOLDER: the repo is made public at M4-SUBMIT]** |
| Video | https://youtu.be/Z2qwm9yttLw |
| Crew app repo | <https://github.com/swapnaliss/4x35-crew> |
| Kiro usage write-up | `docs/kiro-writeup.md` in the repo |
| Blog post | <https://dev.to/swapnaliss/the-address-format-that-outlived-its-network-building-4x35-with-kiro-1hnl> |
| Judge credentials | **[OWNER PLACEHOLDER: Devpost private field, filled from `.sandbox-credentials.md`; never pasted into this repo]** |

## Testing instructions for judges

- Open the app and sign in with the judge credentials in the Devpost private field. Each judge has a sandbox
  workspace of their own with synthetic data only, and the LLM step is off.
- The sandbox holds `contractors.csv` (a list of 500 synthetic records) and `payroll.pain.001.001.09.xml`, both
  ready for review.
- Every sandbox is reset nightly at 03:00 UTC: its batches are removed and the seed is written again. Judge
  sandboxes are kept until 2027-01-30.
- What to try:
  1. Open the health report for `contractors.csv` and filter by country.
  2. In the review queue, open a Japanese, an Indian and a German record and read each field's provenance and
     reason. Note the fields left empty.
  3. Bulk-approve the auto-approvable records, then step through the rest with the keyboard.
  4. Link the approved list into the payroll file, run the pre-flight against a pack, and open a red
     transaction to see the rule and its source.
  5. Export the corrected file, the corrected list and the audit report.
  6. Optional: upload your own synthetic CSV (no real personal data, please). Uploads are deleted after 30 days.
- The `/accuracy` page shows the per-country accuracy tables.
