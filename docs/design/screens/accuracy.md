# Accuracy

Serves first: **hackathon judge** (in under a minute: how often the pipeline gets an address right,
per country, with n, and what the figures are measured against), then **AP clerks and treasury
analysts** deciding how much review a batch will need, then the **developer** checking that a change
did not lower a country's figures. Route: `/accuracy`, public: it renders without a session and never
reads one (the report holds no personal data). Ticket M3-07 (issue #56).

Written by the `ux-designer` agent. The `frontend-design` skill was not installed in this session;
the rules in [`../README.md`](../README.md) apply on their own.

## Purpose

`/accuracy` publishes the committed evaluation report (`evals/reports/accuracy.json`, served by
`GET /api/v1/accuracy`) in plain language. It answers four questions, in this order:

1. **How often does the deterministic pipeline (no AI) propose the right fields?** Per country, with
   n, on the hand-labelled set. This is the headline (owner decision, #56 comment 7317858855).
2. **What is that measured against?** Every hand-labelled figure names its reference: "Claude-drafted,
   owner sample-reviewed".
3. **How does it do on the synthetic set?** Reported apart, with the caveat that its reference comes
   from the same generator.
4. **What about the AI step?** A separate, secondary block, "agreement with a Claude-drafted
   reference", never blended into the figures above. Today it says "Not measured here".

It is a document with tables, not a tool: no filters, no charts, no single "accuracy" number. Every
figure carries its n and its count ("37 of 40"), so a reader can see how much evidence stands behind
it.

## Frame

The public frame from [`privacy-and-attributions.md`](privacy-and-attributions.md) unchanged:
`PublicFrame` (skip link, 48px header with "4x35", `main#main`, footer), `OnThisPage`, `Section`,
`DateText` from `apps/web/src/app/public.tsx`. The page passes `current="accuracy"`.

**Public nav change.** `LegalLinks` gains a third link, **Accuracy** (`appShell.footer.accuracy`, to
`/accuracy`), after Privacy and Attributions; `current` widens to
`"privacy" | "attributions" | "accuracy"`. The same component already renders in the public footer,
the signed-in app footer and under the sign-in and invite panels, so the link appears in all four
places with no other change. The nav's label stays "About this service". At 375 the three links wrap
onto two lines if needed; each stays a 44px target.

`document.title`: "Accuracy · 4x35" (`app.documentTitle`, `page` = the `h1` text). Focus moves to
the `h1` on client-side arrival, as on every route.

## Layout

Reading column as on the other public pages: max 720px, body `--text-base`, `h1` `--text-xl`,
section `h2` `--text-lg`, form `h3` `--text-base` semibold. All numbers use tabular numerals.

Order inside `main` (DOM, reading and tab order, every width):

1. `h1` "Accuracy".
2. **Report line**: an inline `dl` in `--text-sm` muted: Report date (`DateText` from `commitDate`),
   Commit (short SHA, 7 characters, `code` with `translate="no"`, a link to the commit on GitHub;
   accessible name `accuracy.meta.commitLinkName` with the same short SHA, so the visible text is in the name, WCAG 2.5.3; the full SHA is in "About this report"), Checked against (each id in
   `checkedAgainst` in `code`, joined with `Intl.ListFormat`). `aria-label` `accuracy.meta.label`.
   Pairs separated by `--space-4`; they wrap as units.
3. `accuracy.page.intro`.
4. **Key facts** panel: `--color-surface`, 1px `--color-border`, `--radius-lg`, padding `--space-4`.
   A `dl` (`aria-label` `accuracy.facts.label`), three rows: Pipeline (a short `ul` of
   `accuracy.pipeline.rules` and the dataset and AI values), Invented values, Time to clear 500
   rows. Terms `--text-sm` muted, values `--text-base`.
5. "On this page" (the `OnThisPage` nav): Hand-labelled set, Synthetic set, AI-assisted results,
   What the figures mean, About this report.
6. Sections, each a `Section` with an `id`:

| Order | `id` | `h2` | Content |
|---|---|---|---|
| 1 | `hand-labelled` | `accuracy.handLabelled.title` | Lead line, set description, Reference block, then one **form block** per entry in `handLabelled.deterministic.forms` (structured, then hybrid) |
| 2 | `synthetic` | `accuracy.synthetic.title` | Lead line, set description, Reference block, form blocks from `synthetic.deterministic.forms` (structured only today) |
| 3 | `ai-assisted` | `accuracy.llm.title` | Lead line, then one sub-block per set (hand-labelled, then synthetic), each from that set's `llmAssisted` block |
| 4 | `definitions` | `accuracy.definitions.title` | A `dl` of plain-language definitions; static, renders at once |
| 5 | `report` | `accuracy.report.title` | A `dl` of report facts: commit (full SHA in `code`), date and checked against (reusing the `accuracy.meta.*` terms), transform table, auto-approval rule, threshold (`null` → `accuracy.report.thresholdNone`), format; then `accuracy.report.generated` |

**Reference block** (sections 1 and 2): a `p` with the bold term `accuracy.reference.term` followed by
the reference label (the one key per kind, below), then the detail sentence(s) in muted
`--text-sm`. Hand-labelled: `accuracy.reference.handLabelledDrafted` (with `drafted` = the
`claude-draft` count from `labelledBy`) and, when `ownerReviewedSample` is not null,
`accuracy.reference.handLabelledSample`.

**Form block** (repeated per form): `h3` with the form name; a muted line listing `elements` in
`code` (`accuracy.form.scored`); when `notScored` is not empty, a note line with the 16px info icon
(`aria-hidden`) and `accuracy.form.notScored`; then the **summary** and the **country table**.

- **Summary**: a `dl` (`aria-label` `accuracy.summary.label`) of the form's `total`: Addresses (n),
  Exact field match, All mandatory fields correct, Auto-approvable, Precision of auto-approvable,
  Invented values. Each value: the percentage at `--text-xl` `--weight-semibold`, and under it the
  count line in `--text-sm` muted (shape only: "{{count}} of {{of}} fields" for exact field match,
  "{{count}} of {{of}} addresses" for the others; this spec quotes no measured figure). Invented shows the
  bare number. No colour, no badges, no bars: the numbers are the content.
- **Country table** (`Table` from `components/ui/Table`, plain `table`, not a grid): caption
  `accuracy.table.caption`, which names the set, the form and the reference, so the reference sits
  next to every hand-labelled figure. Columns: Country (`th scope="row"`), n, Exact field match, All
  mandatory fields correct, Auto-approvable, Precision of auto-approvable, Invented values. All
  headers `th scope="col"`. Numeric columns right aligned. A rate cell holds the percentage, then
  the count line under it (muted). Rows sorted by localised country name. No sorting controls, no
  total row (the summary is the total).
- **Country cell**: line 1 the localised name (`Intl.DisplayNames`, type `region`) and the ISO code
  in `code` (`translate="no"`), as two `span`s; when `smallSample` is true, line 2 the **small
  sample tag**; then one line per entry in `notes` (muted `--text-sm`). Unknown codes show the code
  alone.
- **Small sample tag**: inline, `--text-xs` `--weight-medium`, 1px `--color-border-strong` outline,
  `--radius-sm`, the 16px info icon (`IconInfo`, `aria-hidden`) and the text
  `accuracy.country.smallSample`, with a visually hidden suffix so its accessible text is
  `accuracy.country.smallSampleName`. The row is not dimmed or tinted: icon and words carry it.

### 375

- Gutters 16px. Report line pairs stack one per line. Key facts `dl` stacks term over value.
- "On this page" is a vertical list of 44px rows.
- **Summary**: two columns (term over value); six items make three rows.
- **Country table below 640px** (`sm` breakpoint, the attributions table-to-card pattern): the
  `table` is not rendered; in its place the caption as visible text (`p` with an `id`) and a `ul`
  with `aria-labelledby` that caption. One `li` per country, separated by hairlines, padding
  `--space-3` 0:
  - line 1: country name and code, and to the right "n = 12" (`accuracy.card.n`), tabular;
  - the small sample tag and notes, if any;
  - a `dl` in two columns (term in muted `--text-sm`, value right aligned): the five metrics, each
    value "92.3%" with the count line under it.
  Nothing scrolls horizontally at 320px or at 400% zoom.

### 768

- Gutters 24px, reading column 720px centred. Summary in three columns (two rows). Report line on
  one or two lines.
- The country table renders as a table (seven columns fit in 720px: country about 160px, n 48px,
  the four rates about 104px each, invented 72px). Column headers wrap onto two lines rather than
  widening. The `Table` wrapper keeps its labelled, focusable scroll region as a fallback for 400%
  zoom or long country names; at 768 it does not scroll.

### 1440

- The public frame's two columns: the sticky 240px "On this page" column and the 720px reading
  column. Everything above the hand-labelled structured summary (h1, report line, intro, key facts)
  fits in the first screen, so the judge sees the headline summary without scrolling.
- Tables as at 768; the header row is not sticky (the tables are about 20 rows).

## Components

All existing; nothing new is added to the component library.

- `PublicFrame`, `OnThisPage`, `Section`, `DateText`, `LegalLinks` (one more link) from
  `apps/web/src/app/public.tsx`.
- `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell` (plain table).
- `IconInfo` for the small sample tag, the not-scored note and the not-measured note.
- `Skeleton` (text line, table row), `EmptyState`, `ErrorState` (problem+json, trace id, "Try
  again"), as specified in the design README.
- Page-local pieces built from the above: report line, key facts `dl`, summary `dl`, rate cell,
  country card list. The rate cell, summary and table are one component tree used for both the
  deterministic and the AI-assisted blocks, so a measured AI block needs no new UI.

## Data

`GET /api/v1/accuracy`: public, no session, no CSRF, cacheable. Returns
`{ report: AccuracyReport | null, timeToClear500Rows: { seconds } | null }` (shape in ticket M3-07).
TanStack Query key `["accuracy"]`, timeout 15 s, `staleTime` 5 min, `retry: false`, no polling (the
report changes only on deploy). Reuse `useSlow` and `useRetryWhenOnline` from `public.tsx`.

Formatting:
- `pct` is already rounded to one decimal; render with `Intl.NumberFormat` (`style: "percent"`,
  exactly one fraction digit) on `pct / 100`, so the locale's decimal sign and percent placement
  apply. Never recompute from `count / of`.
- `pct: null` (`of` is 0): the value is `accuracy.rate.noCases` and the count line is "0 of 0".
- Counts with `Intl.NumberFormat` (grouping on). Short SHA = first 7 characters of `commit`.
- Time to clear 500 rows: below 60 s `accuracy.duration.seconds`; otherwise
  `accuracy.duration.minutesSeconds` (whole minutes, remaining seconds rounded down).
- Fields scored for `fieldExact`: the count line says "fields" (`accuracy.rate.ofFields`); every
  other rate counts addresses (`accuracy.rate.ofAddresses`).

Mapping data ids to copy (unknown ids never break the page):
- `reference.kind`: `claude-draft-owner-sample-reviewed` → `accuracy.reference.handLabelled`;
  `generator` → `accuracy.reference.generator`; other → `accuracy.reference.unknown` (id in `code`).
- Country `notes`: `partial-postcode` → `accuracy.note.partialPostcode`; other →
  `accuracy.note.unknown` (id in `code`).
- `pipeline.dataset` / `pipeline.llm`: `off` / `on` → `accuracy.pipeline.*`; other → the raw value
  in `code`.
- `form`: `structured` / `hybrid` → `accuracy.form.*`; other → the raw id in `code`.

## States

Static parts (the frame, `h1`, intro, "On this page", the definitions section) render at once from
the bundle in every state.

### Empty

`report` is null (no report committed yet). In place of the report line, the key facts and
sections 1 to 3 and 5: one `EmptyState`, left aligned, title `accuracy.empty.title`, body
`accuracy.empty.body`, no action. "On this page" lists only "What the figures mean". If
`timeToClear500Rows` is present it still shows, as a one-row key facts `dl` above the EmptyState
(it is a separate measurement). No placeholder numbers, no zeros.

### Loading

- The report line becomes one Skeleton text line; the key facts panel keeps its frame with three
  Skeleton lines; sections 1 and 2 each show their `h2`, then a Skeleton summary (six blocks) and
  six Skeleton table rows, under one visible caption `accuracy.loading` (muted `--text-sm`) at the
  top of section 1. Sections 1 to 3 and the key facts carry `aria-busy="true"`.
- Skeleton heights match the loaded content, so an arriving `/accuracy#synthetic` link does not
  move. No shimmer under reduced motion.
- After 10 s, the caption becomes `publicPage.loading.slow`.

### Error

Network failure, 5xx, timeout after 15 s or offline: one inline `ErrorState` in place of the report
line, key facts and sections 1 to 3 and 5: title `accuracy.error.title`, lead `accuracy.error.body`,
then the problem detail (or `components.errorState.fallbackDetail`), "Error {{status}}", trace id
with copy, "Try again". The definitions section stays. Offline uses the shared offline title and
body and retries when the browser is back online. Not `role="alert"` (no user action); after a
successful retry, focus moves to the `h2` of section 1.

**Unsupported format**: `report.schemaVersion` is not 1. The same inline ErrorState with title
`accuracy.error.unsupportedTitle` and body `accuracy.error.unsupported`; no trace id, no figures.
The page never guesses at a format it does not know.

### Partial

Each case renders what is there and says what is not; nothing is filled in.

- **AI-assisted block not measured** (`status: "not-measured"`, today for both sets): the sub-block
  shows its `h3`, then a note panel (`--color-surface-raised`, 1px `--color-border`,
  `--radius-lg`, `IconInfo`, `role="note"`): bold `accuracy.llm.notMeasured`, then
  `accuracy.llm.notMeasuredBody`. No empty table, no dashes, no zeros.
- **Time to clear 500 rows** is null: the value is `accuracy.facts.timeNotMeasured` in plain text
  (muted). No target, no estimate.
- **A set has no forms** (`forms: []`): `accuracy.set.noForms` in place of its form blocks.
- **A form has no countries**: the summary renders; the table is replaced by
  `accuracy.table.noCountries`.
- **A rate with `of` = 0**: `accuracy.rate.noCases` (see Data).
- **`ownerReviewedSample` null on a Claude-drafted set**: the sample sentence is omitted.
- **Unknown ids** (reference kind, note, form, pipeline value): the `unknown` copy with the raw id in
  `code`; the rest of the block renders.

### Success

Today's committed report: the report line (date, short SHA, `core-minimal@0.1.0`); key facts
(pipeline off/off, invented 0 and 0, time to clear "Not yet measured" until M3-08 commits its
measurement); the hand-labelled section with its reference block and structured and hybrid blocks
(hybrid shows "Not scored yet: `AdrLine`"), 20 country rows each, GB, NL and CA carrying the
partial-postcode note; the synthetic section with a structured block of 30 country rows; the
AI-assisted section with two "Not measured here" notes; definitions; report facts.

When M3-11 commits a measured AI block, the sub-block renders the same form blocks, with captions
from `accuracy.llm.tableCaption` and the summary label `accuracy.llm.summaryLabel`. The deterministic
sections above do not change, and no figure anywhere combines the two.

## Interactions

- "On this page" links: in-page anchors that move focus to the section `h2` (existing `OnThisPage`
  behaviour). `/accuracy#hand-labelled`, `#synthetic`, `#ai-assisted`, `#definitions`, `#report`
  are stable, so the README and Devpost can deep-link.
- The commit link opens the commit on GitHub in the same tab (external-link rule from the privacy
  spec; its visible text is the SHA and its accessible name says "on GitHub").
- Table scroll regions (only when they overflow at high zoom) are focusable and scroll with the
  arrow keys, as `Table` already does.
- Nothing else is interactive: no sorting, filters, toggles or tooltips. Definitions live in their
  own section, not in hover text, so they work on touch and for screen readers.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Skip link, "4x35", commit link, "On this page" links, table scroll regions (only if they overflow), footer links; "Try again" and "Copy trace id" in the error state | Page |
| `Enter` | Follow the focused link; activate a button | Page |
| Arrow keys | Scroll a focused table region horizontally | Table region |

No single-key shortcuts on public routes. Tab order follows reading order at every width.

## Copy

Reused, not repeated: `app.name`, `app.documentTitle`, `appShell.skipLink.main`,
`appShell.footer.privacy`, `appShell.footer.attributions`, `appShell.footer.version`,
`publicPage.*`, and the `components.errorState.*`, `components.skeleton.*` keys.

Data, not copy: country names (from `Intl.DisplayNames`), ISO codes, element names, pack ids,
the commit SHA, the transform table id, the auto-approval rule id, source paths, set versions,
numbers and dates.

The reference label is **one key per reference kind**: `accuracy.reference.handLabelled` is the
only place the words "Claude-drafted, owner sample-reviewed" exist; every caption, summary label and
reference block interpolates it as `{{reference}}`. A later owner decision about the reference is a
change to that key (and its detail sentences) only.

New key outside the namespace, for the shared nav:

| Key | en |
|---|---|
| `appShell.footer.accuracy` | Accuracy |

Page keys:

| Key | en |
|---|---|
| `accuracy.page.title` | Accuracy |
| `accuracy.page.intro` | How often the 4x35 structuring pipeline proposes the same address fields as a reference, per country, with the number of addresses (n) behind every figure. The figures describe the pipeline on two test sets. They say nothing about what a bank will do with a payment. |
| `accuracy.meta.label` | Report |
| `accuracy.meta.date` | Report date |
| `accuracy.meta.commit` | Commit |
| `accuracy.meta.commitLinkName` | Commit {{commit}} on GitHub |
| `accuracy.meta.checkedAgainst` | Checked against |
| `accuracy.facts.label` | Key facts |
| `accuracy.facts.pipeline` | Pipeline |
| `accuracy.facts.invented` | Invented values |
| `accuracy.facts.inventedValue` | {{handLabelled}} in the hand-labelled set and {{synthetic}} in the synthetic set. The build fails if either is above 0. |
| `accuracy.facts.timeToClear` | Time to clear 500 rows |
| `accuracy.facts.timeMeasured` | {{duration}}, measured by the load test in the repository |
| `accuracy.facts.timeNotMeasured` | Not yet measured |
| `accuracy.pipeline.rules` | Deterministic rules |
| `accuracy.pipeline.datasetOff` | Dataset lookups off |
| `accuracy.pipeline.datasetOn` | Dataset lookups on |
| `accuracy.pipeline.llmOff` | AI step off |
| `accuracy.pipeline.llmOn` | AI step on |
| `accuracy.duration.seconds` | {{seconds}} s |
| `accuracy.duration.minutesSeconds` | {{minutes}} min {{seconds}} s |
| `accuracy.handLabelled.title` | Hand-labelled set |
| `accuracy.handLabelled.lead` | The main result: the deterministic pipeline, with no AI step. |
| `accuracy.handLabelled.about` | {{n}} messy addresses in {{countries}} countries. Set {{version}}, file <code>{{source}}</code> in the repository. |
| `accuracy.synthetic.title` | Synthetic set |
| `accuracy.synthetic.lead` | The deterministic pipeline, with no AI step. Reported apart from the hand-labelled set. |
| `accuracy.synthetic.about` | {{n}} synthetic addresses in {{countries}} countries, made by the project's test-data generator (M2-24, seed 4035). Set {{version}}, file <code>{{source}}</code> in the repository. |
| `accuracy.reference.term` | Reference: |
| `accuracy.reference.handLabelled` | Claude-drafted, owner sample-reviewed |
| `accuracy.reference.handLabelledDrafted` | Claude Opus 5.5 drafted the {{drafted}} reference labels from the written rules, without reading the pipeline's code. |
| `accuracy.reference.handLabelledSample` | The owner reviewed a sample of {{sample}} records, one per country, and made no corrections. |
| `accuracy.reference.generator` | made by the same generator as the addresses |
| `accuracy.reference.generatorDetail` | Because the reference values come from the same generator, this set is not independent: it shows whether the pipeline handles the patterns the generator writes. |
| `accuracy.reference.unknown` | {{kind}} |
| `accuracy.set.noForms` | The report has no results for this set. |
| `accuracy.form.structured` | Structured form |
| `accuracy.form.hybrid` | Hybrid form |
| `accuracy.form.scored` | Fields scored: {{elements}} |
| `accuracy.form.notScored` | Not scored yet: {{elements}}. These fields are left out of every figure for this form. |
| `accuracy.summary.label` | {{set}}, {{form}}, all countries together. Reference: {{reference}}. |
| `accuracy.metric.n` | Addresses (n) |
| `accuracy.metric.fieldExact` | Exact field match |
| `accuracy.metric.allMandatory` | All mandatory fields correct |
| `accuracy.metric.autoApprovable` | Auto-approvable |
| `accuracy.metric.precision` | Precision of auto-approvable |
| `accuracy.metric.invented` | Invented values |
| `accuracy.rate.ofFields` | {{count}} of {{of}} fields |
| `accuracy.rate.ofAddresses` | {{count}} of {{of}} addresses |
| `accuracy.rate.noCases` | No cases |
| `accuracy.table.caption` | {{set}}, {{form}}, per country. Reference: {{reference}}. |
| `accuracy.table.country` | Country |
| `accuracy.table.n` | n |
| `accuracy.table.noCountries` | The report has no per-country rows for this form. |
| `accuracy.card.n` | n = {{n}} |
| `accuracy.country.smallSample` | Small sample |
| `accuracy.country.smallSampleName` | Small sample: fewer than {{min}} addresses |
| `accuracy.note.partialPostcode` | Postcodes in this set are partial (outward code or area only). |
| `accuracy.note.unknown` | Note: {{id}} |
| `accuracy.llm.title` | AI-assisted results |
| `accuracy.llm.lead` | The same pipeline with the AI step on. Shown separately and never combined with the results above. |
| `accuracy.llm.handLabelledTitle` | Hand-labelled set: agreement with a Claude-drafted reference |
| `accuracy.llm.syntheticTitle` | Synthetic set: agreement with the generator's reference |
| `accuracy.llm.notMeasured` | Not measured here |
| `accuracy.llm.notMeasuredBody` | The checks that run on every change spend nothing on AI, so they do not run the AI step. AI-assisted figures appear here after a separate live run is committed. |
| `accuracy.llm.summaryLabel` | {{set}}, {{form}}, AI step on, all countries together. Agreement with reference: {{reference}}. |
| `accuracy.llm.tableCaption` | {{set}}, {{form}}, AI step on, per country. Agreement with reference: {{reference}}. |
| `accuracy.definitions.title` | What the figures mean |
| `accuracy.definitions.n` | The number of addresses behind a figure. Every row shows it. |
| `accuracy.definitions.reference` | The values each proposal is compared with. A reference can be wrong too, so this page says how each one was made. |
| `accuracy.definitions.fieldExact` | Of all the fields scored, the share where the proposed value equals the reference value exactly, after Unicode NFC normalisation. An empty field counts as correct only when the reference is empty too. |
| `accuracy.definitions.allMandatory` | The share of addresses where both mandatory fields, town (TwnNm) and country (Ctry), match the reference. Mandatory as defined in {{pack}}. |
| `accuracy.definitions.autoApprovable` | The share of addresses the classification marks auto-approvable for that form at the confidence threshold below: no blocking finding from {{pack}}, no rejected value, no address text left out of every field, and, for a structured address, no street, number, floor or room split that is only a guess. Auto-approvable addresses still need a person to approve them, in bulk. |
| `accuracy.definitions.precision` | Of the auto-approvable addresses, the share where every scored field matches the reference. The auto-approval rules were tuned on the hand-labelled set, so its precision is in-sample; the synthetic set was not used for tuning. |
| `accuracy.definitions.invented` | Proposed values with no valid source in the input. It is always 0: the build fails otherwise. |
| `accuracy.definitions.smallSample` | Fewer than {{min}} addresses. Read these figures with care. |
| `accuracy.definitions.notScored` | A field the pipeline does not propose yet for that form. It is left out of the figures; for the hybrid form, AdrLine is not scored yet. |
| `accuracy.definitions.referenceTerm` | Reference |
| `accuracy.definitions.notScoredTerm` | Not scored |
| `accuracy.definitions.packFallback` | the rule pack the report names |
| `accuracy.definitions.smallSampleFallback` | Fewer addresses than the report's small-sample limit. Read these figures with care. |
| `accuracy.report.title` | About this report |
| `accuracy.report.transformTable` | Transform table |
| `accuracy.report.autoApprovableRule` | Auto-approval rule |
| `accuracy.report.threshold` | Confidence threshold |
| `accuracy.report.thresholdNone` | None yet |
| `accuracy.report.format` | Report format |
| `accuracy.report.formatValue` | Version {{version}} |
| `accuracy.report.generated` | The evaluation runs on every change to the code. Its report is committed with the code, and the README copies its figures from the same report. Running it twice on the same commit gives the same report. |
| `accuracy.loading` | Loading the accuracy report |
| `accuracy.empty.title` | No accuracy report yet |
| `accuracy.empty.body` | No report has been committed to the repository, so there are no figures to show. They appear here once the evaluation runs and its report is committed. |
| `accuracy.error.title` | The accuracy report could not be loaded |
| `accuracy.error.body` | The figures come from the server, which did not answer. The explanations on this page do not depend on it. |
| `accuracy.error.unsupportedTitle` | This report is in a newer format |
| `accuracy.error.unsupported` | This page cannot read report format {{version}}. Reload the page to get the latest version of 4x35. |

The definitions section renders before the report arrives (loading, empty, error), so its two
terms without a metric key use `referenceTerm` and `notScoredTerm`, and `{{pack}}` and `{{min}}`
fall back to `packFallback` and `smallSampleFallback` until the report names them (added at build,
M3-07).

Where a key holds `<code>`, render it with i18next `Trans` mapping `code` to a `code` element with
`translate="no"`; no string is concatenated in code. Interpolated `{{set}}` is
`accuracy.handLabelled.title` or `accuracy.synthetic.title`; `{{form}}` is the form name;
`{{pack}}` is the first `checkedAgainst` id; `{{min}}` is `smallSampleBelow`; `{{reference}}` is the
reference label for that set's `reference.kind`.

Copy checks for the reviewer: no wording that a bank will accept or reject anything, and no
"compliant" or "certified"; "checked against `core-minimal@0.1.0`" is the only pack claim; no figure
without its n and count; no figure combines deterministic and AI-assisted results; the hand-labelled
reference label appears in every hand-labelled caption and summary label; no cutover date; "Time to
clear 500 rows" shows a number only when `timeToClear500Rows` is present. The seed (4035) and "made no
corrections" in `accuracy.reference.handLabelledSample` are static copy tied to M2-24 and M3-06:
whoever changes those facts changes the copy in the same PR.

## Accessibility

- Landmarks as in the public frame: `header`, `nav` "On this page", `main#main`, `footer` with
  `nav` "About this service". One `h1`; `h2` per section; `h3` per form block and per AI sub-block.
  No skipped levels.
- Tables: a caption naming set, form and reference (via `Table`'s `caption`, which labels both the
  table and its scroll region), `th scope="col"` for every column, the country cell as
  `th scope="row"`, so a screen reader announces the country, the column and then the value and
  its count. Numbers right aligned, tabular numerals.
- Below 640px the table becomes a labelled list of cards with a `dl` per country; nothing scrolls
  horizontally at 320px or at 400% zoom.
- Summary and key facts are `dl`s with visible terms; the summary has an `aria-label` naming set,
  form and reference.
- Small sample, not-scored and not-measured are text plus an `aria-hidden` icon, never colour or
  dimming alone. Notes are text in the country cell, not footnote symbols.
- `aria-busy="true"` on the loading regions; the loading caption is visible text; no live-region
  announcement on load. Focus moves to the section `h2` after a successful retry.
- Targets: 44 x 44 at 375 and 768 (header link, commit link, "On this page" rows, footer links,
  error buttons); at least 24 x 24 at 1440. Focus ring on every link, button and scroll region;
  scroll margin on headings clears the sticky header (WCAG 2.4.11).
- Dates in `time` elements with ISO `datetime`. SHA, pack ids, element names, codes and paths in
  `code` with `translate="no"`. Country names come from `Intl.DisplayNames` in the page locale.
- Contrast: all colours are existing tokens covered by the token contrast test; the small sample tag
  outline uses `--color-border-strong` (3:1 non-text).
- Axe with no WCAG 2.2 AA violations on `/accuracy`, signed out, in both themes, in the loading,
  empty, error and success states (acceptance 5).
