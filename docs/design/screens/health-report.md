# Health report

Serves first: **AP clerk** and the **finance or treasury lead** they report to; the **judge** sees
the headline in the storyboard ("412 would fail", 0:35 to 0:55). Route: `/batches/:id/health`.

> **Read [Full report (M2-16)](#full-report-m2-16) first.** It is the current spec for this screen
> and wins over every section above it, including [Thin slice (M1-07)](#thin-slice-m1-07), which
> stays below as history. The sections between here and the thin slice are the original M1-06
> design; where they differ from the M2-16 section, the M2-16 section wins.

## Purpose

Answer, for one batch and one pack version: how many records meet the pack's rules as they stand,
how many fail and why, and in which countries. It is the "before" picture. Every number on it is a
count from this batch, and every count opens the records behind it.

## Layout

Top to bottom:

1. **Header**: `h1` "Health report", file name, and the scope line "Checked against
   `{{pack}}` · {{form}} form · {{date}}" with the pack's source and retrieved date in a tooltip.
2. **Headline**: one sentence with one large number (`--text-2xl`, tabular): "**412** of 500
   records fail at least one rule in `cbpr-plus-generic@2026.11`." (example data). Below it, a status
   strip of StatusBadges with counts: Pass, Warning, Fail, Needs review, Left empty; each is a link to
   the review queue filtered to that status.
3. **Distribution bar**: one horizontal stacked bar (100% width, 12px high) of the same counts, with
   segments in status colours separated by 2px gaps and a text legend under it (icon + label +
   count). The bar is decoration for scanning; the legend and the strip carry the data.
4. **By country** table: Country (name + ISO code), Records (n), Pass, Warning, Fail, Needs review,
   Top finding. Sorted by Fail descending. Each count links to the filtered queue.
5. **By rule** table: Rule (plain name + rule id in mono), Severity (StatusBadge), Records, One
   synthetic example (original line in mono with the offending part underlined), "View records".
6. **Next step** panel: "Start review" (primary), with the line "Proposals are ready for {{count}}
   records. Nothing changes until a person approves it."

### 375

Header wraps; the scope line moves under the title. The headline number sits on its own line. The
status strip wraps into two rows of badges. The distribution bar stays (full width). Country and rule
tables become lists of cards (country name, n, then a line of three badges with counts). The
"Start review" button is full width below the headline as well as at the end.

### 768

Status strip on one line. Country table shows Country, Records, Fail, Needs review; Pass and Warning
move into an expandable row. Rule table shows Rule, Severity, Records.

### 1440

Header and headline across the full width; then a two-column body: left (7/12) the By country
table, right (5/12) the By rule table, each scrolling independently only if longer than the
viewport. The next-step panel is a sticky footer bar inside `main` (not covering content: `main`
gets matching bottom padding).

## Components

StatusBadge (with counts), Table (sortable headers), distribution bar (SVG with `role="img"` and an
accessible summary), Tooltip (pack source), ProgressPanel (while structuring), EmptyState,
ErrorState, Skeleton, Button.

## States

### Empty

The batch has zero records (for example a payment file with no parties that have addresses):
EmptyState "No addresses to check", body "This file has no party with an address. Nothing was
changed.", action "Upload another file".

### Loading

While the batch is `parsing` or `structuring`, the page shows a ProgressPanel in place of the
headline: "Structuring addresses", "Step 2 of 4: splitting lines", "220 of 500", "Updated 3 seconds
ago", polling every 2 s. The tables below show Skeleton rows captioned "The report fills in when
structuring finishes." The pack scope line is visible from the start, so the person knows what is
being checked.

### Error

- The batch failed (state `failed`): ErrorState with the stored reason ("Structuring stopped at step
  3: the pack `{{pack}}` could not be loaded"), the trace id, and "Try again" (re-enqueues the
  idempotent job), plus "Upload another file".
- The report request fails: ErrorState in place of the tables; the header stays.

### Partial

Structuring is done for some chunks and still running for others: the headline shows counts so far
with the label "So far: {{done}} of {{total}} records checked", the ProgressPanel stays visible above
it, and rows of the tables update in place. Rows that could not be read at upload are listed under a
`warning` line "{{count}} rows could not be read" with a link; they are excluded from the counts and
the headline says so.

### Success

All records are checked: the headline, strip, bar and tables are final; the ProgressPanel collapses
to the line "Done in {{duration}}". A polite announcement reads the headline once. If every record
already meets the pack's rules, the headline says "All {{total}} records meet the rules in
`{{pack}}`." and the next step becomes "Pre-flight the payment file" or "Export".

## Interactions

- Every count is a link to the review queue with the filter applied (status, country, rule).
- Sorting either table by any header; the sort is reflected in `aria-sort` and the URL.
- The pack name opens a popover: source URL (new tab), retrieved date, `effective_from` (a date or
  "not set"), message versions, the number of rules.
- "Start review" opens the review queue sorted by risk.
- The rule example underlines the offending characters in the original line; hovering or focusing
  the rule shows the full rule description (our words, never copied guide text).

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Move through header links, status strip, tables, next step | Page |
| `Enter` | Follow the focused count link | Links |
| `Enter` / `Space` | Sort by the focused column header | Table headers |
| `r` | Start review (same as the primary action) | Page, not in inputs |
| `p` | Open the pack details popover | Page, not in inputs |
| `Esc` | Close the pack popover | Popover |

## Copy

| Key | en |
|---|---|
| `healthReport.header.title` | Health report |
| `healthReport.header.scope` | Checked against {{pack}} · {{form}} form · {{date}} |
| `healthReport.header.formStructured` | structured |
| `healthReport.header.formHybrid` | hybrid |
| `healthReport.headline.failing` | {{failCount}} of {{total}} records fail at least one rule in {{pack}}. |
| `healthReport.headline.allPass` | All {{total}} records meet the rules in {{pack}}. |
| `healthReport.headline.soFar` | So far: {{done}} of {{total}} records checked |
| `healthReport.headline.excluded` | {{count}} rows could not be read and are not counted. |
| `healthReport.strip.label` | Records by status |
| `healthReport.bar.label` | Share of records by status |
| `healthReport.bar.summary` | Pass {{pass}}, Warning {{warning}}, Fail {{fail}}, Needs review {{review}}, Left empty {{empty}} |
| `healthReport.country.title` | By country |
| `healthReport.country.caption` | Records by country, sorted by most failures |
| `healthReport.country.country` | Country |
| `healthReport.country.records` | Records |
| `healthReport.country.pass` | Pass |
| `healthReport.country.warning` | Warning |
| `healthReport.country.fail` | Fail |
| `healthReport.country.review` | Needs review |
| `healthReport.country.topFinding` | Top finding |
| `healthReport.country.more` | Show pass and warning counts |
| `healthReport.rule.title` | By rule |
| `healthReport.rule.caption` | Findings by rule in {{pack}} |
| `healthReport.rule.rule` | Rule |
| `healthReport.rule.severity` | Severity |
| `healthReport.rule.records` | Records |
| `healthReport.rule.example` | Example |
| `healthReport.rule.viewRecords` | View records |
| `healthReport.next.body` | Proposals are ready for {{count}} records. Nothing changes until a person approves it. |
| `healthReport.next.startReview` | Start review |
| `healthReport.next.preflight` | Pre-flight the payment file |
| `healthReport.next.export` | Export |
| `healthReport.pack.source` | Source |
| `healthReport.pack.retrieved` | Retrieved {{date}} |
| `healthReport.pack.effectiveFrom` | Effective from: {{date}} |
| `healthReport.pack.effectiveNotSet` | Effective from: not set |
| `healthReport.pack.versions` | Message versions: {{versions}} |
| `healthReport.pack.ruleCount` | Rules: {{count}} |
| `healthReport.progress.title` | Structuring addresses |
| `healthReport.progress.tablesPending` | The report fills in when structuring finishes. |
| `healthReport.empty.title` | No addresses to check |
| `healthReport.empty.body` | This file has no party with an address. Nothing was changed. |
| `healthReport.empty.action` | Upload another file |
| `healthReport.error.batchFailed` | Structuring stopped at step {{step}}: {{reason}} |
| `healthReport.error.uploadAnother` | Upload another file |
| `healthReport.partial.unreadable` | {{count}} rows could not be read |
| `healthReport.partial.viewUnreadable` | View unreadable rows |
| `healthReport.success.done` | Done in {{duration}} |

### Added for the thin slice (M1-07)

| Key | en |
|---|---|
| `healthReport.header.scopeThin` | Checked against {{pack}} · {{form}} form |
| `healthReport.header.batch` | Batch {{hash}} · uploaded {{time}} |
| `healthReport.pack.coreMinimalNote` | Structural checks only; no bank rules. |
| `healthReport.totals.label` | Totals |
| `healthReport.totals.records` | Records |
| `healthReport.thin.townNote` | Every record fails "Town missing" in this version, because 4x35 does not propose towns yet. The finding says the address still needs a town; it does not say the address is wrong. |
| `healthReport.thin.countryNote` | A country is proposed only where your file's own text holds its two-letter ISO code (for example DE or fr). A country written as a name or a three-letter code is not converted yet, and where the text names none or two countries, none is proposed. Nothing is guessed. |
| `healthReport.thin.noReview` | Review is not available in this version yet, so these counts are not links and nothing can be approved. |
| `healthReport.thin.notReadyTitle` | This batch is still being checked. |
| `healthReport.thin.notReadyBody` | The report appears when checking finishes. |
| `healthReport.thin.viewProgress` | View progress |
| `healthReport.thin.failedTitle` | This batch stopped before its report was made. |
| `healthReport.thin.viewStatus` | Open the batch status |
| `healthReport.loading.report` | Loading the health report |
| `healthReport.empty.bodyCsv` | This file has a header row but no data rows. Nothing was changed. |
| `healthReport.country.captionThin` | Records by the country 4x35 proposed, sorted by most failures |
| `healthReport.country.proposedCountry` | Proposed country |
| `healthReport.country.nameWithCode` | {{name}} ({{code}}) |
| `healthReport.country.none` | No country proposed |
| `healthReport.rule.recordsFailing` | Records failing |
| `healthReport.rule.ctryMissing` | Country missing |
| `healthReport.rule.ctryMissingHint` | No line of the address holds exactly one country as a two-letter ISO code, so no Ctry was proposed and nothing was guessed. |
| `healthReport.rule.twnnmMissing` | Town missing |
| `healthReport.rule.twnnmMissingHint` | The {{form}} form needs a town (TwnNm). This version does not propose towns yet, so every record has this finding. |

### Added for the full report (M2-16)

New keys only. The full report also reuses keys from the tables above, from
[`batch-status.md`](batch-status.md#copy), [`upload-and-mapping.md`](upload-and-mapping.md#copy) and the
shared component copy in [`../README.md`](../README.md#component-copy). The list of reused keys is in
[Full report (M2-16): Copy](#copy-m2-16).

| Key | en |
|---|---|
| `healthReport.pack.opensNewTab` | (opens in a new tab) |
| `healthReport.pack.moreSources` | {{count}} more sources |
| `healthReport.band.title` | Before and after |
| `healthReport.band.beforeTitle` | Before |
| `healthReport.band.beforeCaption` | Your addresses as they stand |
| `healthReport.band.afterTitle` | After |
| `healthReport.band.afterCaption` | The proposed addresses, not applied yet |
| `healthReport.band.reviewTitle` | Review |
| `healthReport.band.reviewCaption` | Where each proposal stands |
| `healthReport.band.notChecked` | Not checked yet |
| `healthReport.band.stillStructuring` | Still structuring |
| `healthReport.band.autoApprovable` | Auto-approvable |
| `healthReport.band.alreadyValid` | Already valid |
| `healthReport.band.reviewed` | Reviewed |
| `healthReport.band.pending` | Pending |
| `healthReport.band.total` | {{total}} records |
| `healthReport.band.soFar` | So far |
| `healthReport.band.beforeSentence` | {{fail}} of {{total}} records fail at least one rule in {{pack}} as they stand. |
| `healthReport.band.beforeNone` | No record fails a rule in {{pack}} as it stands. |
| `healthReport.band.afterSentence` | With the proposed addresses, {{fail}} of {{total}} records fail at least one rule in {{pack}}. |
| `healthReport.band.afterNone` | With the proposed addresses, no record fails a rule in {{pack}}. |
| `healthReport.band.afterPending` | {{pending}} of {{total}} records are still being structured, so these counts will change. |
| `healthReport.band.failDefinition` | A record fails when it has at least one finding that {{pack}} marks reject or strip. Warnings do not count as fails. |
| `healthReport.band.reviewNote` | Auto-approvable says where a proposal came from, not whether it is right: every proposed value comes from your file's text and no check blocks it. A person still approves every change. |
| `healthReport.band.definitions` | What the review groups mean |
| `healthReport.band.defAutoApprovable` | Auto-approvable: every proposed value was copied from your file or changed by a fixed rule, and no finding blocks it. A person can approve these together. |
| `healthReport.band.defNeedsReview` | Needs review: at least one value or finding needs a person to look at it before it can be approved. |
| `healthReport.band.defAlreadyValid` | Already valid: the address already meets the rules in {{pack}} as it stands, so nothing is proposed. |
| `healthReport.band.defReviewed` | Reviewed: a person approved it, edited and approved it, or marked it unknown. |
| `healthReport.band.defPending` | Pending: 4x35 has not finished structuring it. |
| `healthReport.band.countLink` | {{group}}, {{label}}: {{count}} records. Show them in the review queue. |
| `healthReport.country.captionFull` | Records by proposed country: failures before and after, and where each stands in review |
| `healthReport.country.beforeFail` | Fail before |
| `healthReport.country.afterFail` | Fail after |
| `healthReport.country.autoApprovable` | Auto-approvable |
| `healthReport.country.alreadyValid` | Already valid |
| `healthReport.country.total` | All records |
| `healthReport.country.countLink` | {{column}} for {{country}}: {{count}} records. Show them in the review queue. |
| `healthReport.country.sortedHighFirst` | Sorted by {{column}}, highest first |
| `healthReport.country.sortedLowFirst` | Sorted by {{column}}, lowest first |
| `healthReport.country.sortedAToZ` | Sorted by {{column}}, A to Z |
| `healthReport.country.sortedZToA` | Sorted by {{column}}, Z to A |
| `healthReport.country.scrollHint` | Scroll sideways to see every column. |
| `healthReport.topRules.title` | Top failing rules |
| `healthReport.topRules.caption` | Rules in {{pack}} that the most records fail, before and after |
| `healthReport.topRules.before` | Records before |
| `healthReport.topRules.after` | Records after |
| `healthReport.topRules.severityReject` | Fail |
| `healthReport.topRules.severityStrip` | Fail: stripped |
| `healthReport.topRules.severityStripDescription` | {{pack}} marks this content as stripped, so the record counts as failing. |
| `healthReport.topRules.warnNote` | Warnings do not count as fails and are not listed here. Each one shows on its record. |
| `healthReport.topRules.none` | No record fails a rule in {{pack}}, before or after. |
| `healthReport.topRules.showAll` | Show all {{count}} failing rules |
| `healthReport.topRules.showFewer` | Show fewer rules |
| `healthReport.topRules.beforeLink` | {{rule}}, before: {{count}} records. Show them in the review queue. |
| `healthReport.topRules.afterLink` | {{rule}}, after: {{count}} records. Show them in the review queue. |
| `healthReport.topRules.viewRecordsNamed` | View records for {{rule}} ({{ruleId}}) |
| `healthReport.ruleName.requiredElements` | Required element missing |
| `healthReport.ruleName.forbiddenElements` | Element this pack does not use |
| `healthReport.ruleName.maxAdrline` | Too many address lines |
| `healthReport.ruleName.minAdrline` | Too few address lines |
| `healthReport.ruleName.adrlineLength` | Address line too long |
| `healthReport.ruleName.noDuplication` | Address line repeats a field |
| `healthReport.ruleName.maxLength` | Field too long |
| `healthReport.ruleName.charset` | Characters outside the allowed set |
| `healthReport.ruleName.placeholderValue` | Placeholder value |
| `healthReport.ruleName.countryInTown` | Country inside the town name |
| `healthReport.ruleName.townIsPostcode` | Town looks like a postcode or street |
| `healthReport.ruleName.addressInName` | Address inside the party name |
| `healthReport.ruleName.countryCodeValid` | Not an ISO country code |
| `healthReport.ruleName.addressRequiredWhen` | Address required for this payment |
| `healthReport.ruleName.buildingNumberInStreet` | Building number inside the street |
| `healthReport.ruleName.other` | Other rule |
| `healthReport.llm.title` | Span labeller |
| `healthReport.llm.intro` | An optional AI step for address lines the rules leave incomplete. It returns labels and positions only; every value still comes from your file. |
| `healthReport.llm.switchLabel` | Use the span labeller in this workspace |
| `healthReport.llm.disclosure` | When on, address lines (not party names) are sent to Anthropic, which may process them outside the EU. |
| `healthReport.llm.futureOnly` | A change applies to batches structured after it. This report stays as it is. |
| `healthReport.llm.ownerOnly` | Only a workspace owner can change this. |
| `healthReport.llm.saving` | Saving |
| `healthReport.llm.saveFailed` | The setting was not changed: {{title}} |
| `healthReport.llm.privacyLink` | What is sent and how long it is kept |
| `healthReport.progress.counter` | {{done}} of {{total}} records structured |
| `healthReport.progress.stepStructuring` | Proposing address fields and checking records |
| `healthReport.progress.countsChanging` | These counts change until structuring finishes. |
| `healthReport.next.title` | Next step |
| `healthReport.next.nothingToReview` | Every record already meets the rules in {{pack}}. Nothing needs review. |
| `healthReport.purged.title` | This batch was deleted 30 days after upload, so its report is no longer available. |
| `healthReport.exportIntro` | The export gives you the file exactly as you uploaded it, and a findings CSV against the batch's pack to work from. Approved changes are not written into either file yet. |

## Accessibility

- The headline is a paragraph directly after the `h1`, so a screen reader reaches the main finding
  second. The large number is part of the sentence, not a separate element.
- The distribution bar is `role="img"` with `aria-label` from `healthReport.bar.summary`; the legend
  is real text. No information exists only in the bar.
- Tables have captions, `scope="col"` headers and `aria-sort`; numeric columns are right aligned with
  tabular numerals; every count link's accessible name includes its context ("Fail, Japan, 38
  records").
- Country names are localised from ISO codes; the code is visible too, so no flag icons are needed
  (and none are used).
- The rule example's underline is a text decoration plus `mark` semantics, never colour only.
- ProgressPanel announcements are polite and throttled; the final headline is announced once.
- Single-key shortcuts (`r`, `p`) are inactive in inputs and can be turned off in the shortcuts
  dialog.

## Thin slice (M1-07)

> **Superseded by [Full report (M2-16)](#full-report-m2-16).** Kept as the record of what M1-07
> shipped. Do not build from it. In particular, the notes `healthReport.thin.townNote`,
> `healthReport.thin.countryNote` and `healthReport.thin.noReview` are not shown from M2-16 onward
> (their claims stopped being true when M2-10 began converting country names and alpha-3 codes and
> M2-18 adds review; BL-01 7280987002).

What ticket M1-07 (issue #20) builds of this spec. Where this section and the sections above
differ, this section wins until M2-16 builds the full screen.

Route: **`/w/:workspaceId/batches/:batchId/report`** (replaces `/batches/:id/health`). The
progress while a batch is working lives on its own route and spec,
[`batch-status.md`](batch-status.md); this page shows a finished report only.

### Built now

Top to bottom:

1. **Header**: `h1` "Health report" (`healthReport.header.title`); the line
   `healthReport.header.batch` (hash = first 12 characters of the SHA-256 in mono, local upload
   time); the scope line `healthReport.header.scopeThin` (`pack` = `core-minimal@0.1.0` in mono,
   `form` = `healthReport.header.formHybrid` or `formStructured`) with the pack note
   `healthReport.pack.coreMinimalNote` right after it, always visible (no popover in M1).
2. **Headline**: `healthReport.headline.failing` (or `healthReport.headline.allPass` when no record
   fails), the fail count in `--text-2xl` inside the sentence.
3. **Totals** (`healthReport.totals.label`, a definition list): Records (plain number), then a
   StatusBadge `pass` with count and a StatusBadge `fail` with count. A record passes when it has
   no finding; it fails when it has at least one. Not links.
4. **Notes**, directly under the totals, muted text with the `empty` and `review` icons where they
   help: `healthReport.thin.townNote`, `healthReport.thin.countryNote` and
   `healthReport.thin.noReview`. These three sentences are the honest frame for a report in which
   every record fails.
5. **By country** (`h2` `healthReport.country.title`): Table with caption
   `healthReport.country.captionThin`, columns `healthReport.country.proposedCountry`,
   `healthReport.country.records`, `healthReport.country.pass`, `healthReport.country.fail`. The
   country cell is `healthReport.country.nameWithCode` (name from `Intl.DisplayNames` in the UI
   language, code in mono); records with no proposal group under `healthReport.country.none`, which
   is always the last row. Other rows: Fail descending, then name. No flags.
6. **By rule** (`h2` `healthReport.rule.title`): Table with caption `healthReport.rule.caption`
   (`pack` = `core-minimal@0.1.0`), columns `healthReport.rule.rule`,
   `healthReport.rule.severity`, `healthReport.rule.recordsFailing`. Two rows, always both, even at
   0: "Country missing" over `ctry.missing` in mono with `healthReport.rule.ctryMissingHint` under
   it; "Town missing" over `twnnm.missing` with `healthReport.rule.twnnmMissingHint`. Severity is a
   StatusBadge `fail` for both (each is a reject in `core-minimal@0.1.0`).
7. **Export** (`h2`, `id="export"`): see [`export.md`](export.md#thin-slice-m1-07).

### Deferred to M2-16 (unless named)

The status strip with five statuses and links, the distribution bar, Warning / Needs review / Top
finding columns, rule examples with underlined spans, sortable headers, the pack popover (source,
retrieved date, `effective_from`), the shortcuts `r` and `p`, the "Start review" next-step panel
(M2-18), every count as a link to the filtered review queue (M2-18), unreadable-row partials
(M2-01), and the partial "So far" headline (the thin report is shown only once the batch is ready).

### States (thin)

- **Empty**: a ready batch with zero records: EmptyState `healthReport.empty.title`, body
  `healthReport.empty.bodyCsv`, action `healthReport.empty.action` (to `/w/:workspaceId#upload`).
  The header and scope line stay; the export section stays (the original file can still be
  exported).
- **Loading**: the header renders from the batch as soon as it is known; Skeleton blocks for the
  headline and both tables with the caption `healthReport.loading.report`.
- **Not ready** (batch `uploaded` to `structuring`): an EmptyState with the `running` StatusBadge,
  title `healthReport.thin.notReadyTitle`, body `healthReport.thin.notReadyBody`, action
  `healthReport.thin.viewProgress` (to batch status). No tables, no export.
- **Error**: batch `failed`: ErrorState titled `healthReport.thin.failedTitle` with the stored reason
  (the `batchStatus.reason.*` copy) and the link `healthReport.thin.viewStatus`. Batch not in this
  workspace: `batchStatus.notFound.title` and `batchStatus.notFound.back`. Report request fails:
  ErrorState with trace id and "Try again" in place of headline and tables; the header stays.
- **Success**: as Built now. A polite announcement reads the headline once on arrival.

### Keyboard path

Skip link, top bar, breadcrumb ("Batches", "Batch {{hash}}"), `h1` (focused on arrival), then the
export section's controls (the tables and notes hold no focusable element in M1; the tables are
plain captioned `table`s a screen reader can walk). No single-key shortcuts.

### Mobile and widths

- **375**: header lines wrap, the scope line and pack note each on their own line; the headline
  number stays inside its sentence; the totals stack as three rows. Both tables stay tables (they
  have three or four short columns) and fit at 320px: the country cell wraps, numbers right
  aligned; the rule hint wraps under the rule name. The export section follows.
- **768**: single 720px column; totals on one line.
- **1440**: header, headline, totals and notes across the content width (max 1280px); then two
  columns: By country (7/12) and By rule (5/12); the export section full width under them.

## Full report (M2-16)

What ticket M2-16 (issue #38) builds. **This section wins over every section above it**, including
the M1-06 design and the thin slice. Written by the `ux-designer` agent. The `frontend-design`
skill was not installed in this session, so the rules in [`../README.md`](../README.md) apply on
their own. The `ui-reviewer` agent approves the built screen; neither the designer nor the builder
does.

Serves first: the **AP clerk** and the **payroll specialist** (is my file in trouble, where, and how
much does 4x35 fix?), then the **judge** (storyboard 0:35 to 0:55: one sentence for before, one for
after, every number opening its records).

**Route:** `/w/:workspaceId/batches/:batchId/health`. The M1-07 route
`/w/:workspaceId/batches/:batchId/report` redirects there (replace, not push, so Back does not
bounce) and keeps its `#export` fragment. Batch status's "Open the health report" and the batches
home link to the new route.

**Data:** one request, `GET /api/v1/batches/{id}/health`, polled every 2 s while the batch is
`uploaded | parsing | parsed | structuring` and fetched once otherwise. The screen computes nothing
but sort order and display; every count comes from the response. The current `llmOptIn` value and
the caller's role come from the same response or from the workspace query the shell already holds.
The builder picks one source; the screen never assumes a default.

### Definitions (the band, the tables and the API use the same ones)

- **Records**: every record in the batch. Every group below sums to this total (property **H1**).
- **Before**: the original address as it stands, checked against the pack. **Fail** = at least one
  finding of severity `reject` or `strip`; **Pass** = none (warnings may remain). A record the
  before check has not reached yet counts as **Not checked yet** (shown only when non-zero).
- **After**: the current proposal (including any edit a person approved), checked against the same
  pack. **Fail** and **Pass** as above. Records in state `pending` or `proposed` count as **Still
  structuring**.
- **Review**: the record's state, grouped as **Auto-approvable** (`auto_approvable`), **Needs
  review** (`needs_review`), **Already valid** (`already_valid`), **Reviewed** (`approved | edited |
  unknown`) and **Pending** (`pending | proposed`). Still structuring and Pending are the same
  records.
- Severity `strip` counts as a fail on this screen and wears the `fail` badge with its own label
  ("Fail: stripped"). This is narrower than the README status table, which maps a single `strip`
  finding to `warning`; in a record-level pass/fail count, a stripped value is a failure.
- Confidence and auto-approvable are **not accuracy**. No percentage and no confidence score
  appear on this screen, and the word "accuracy" appears nowhere on it. Accuracy lives on the
  accuracy page, per country with n.

### Layout

Top to bottom, inside the app shell (breadcrumb "Batches / Batch {{hash}}"):

1. **Header** (`header` of `main`)
   - `h1` `healthReport.header.title`, focused on arrival (`tabindex="-1"`).
   - File name as data (`dir="auto"`, wraps, never cut with an ellipsis), then
     `healthReport.header.batch` (hash = first 12 characters of the SHA-256 in mono; local upload
     time, time zone on hover).
   - Scope line, exactly `healthReport.header.scopeThin`: "Checked against {{pack}} · {{form}}
     form". `pack` = `<id>@<version>` in mono (for example `cbpr-plus-generic@1.1.0`); `form` =
     `healthReport.header.formHybrid` or `formStructured`.
   - **Source block**, always visible (no tooltip, no popover), a definition list on one line at
     1440 and one item per line at 375:
     - `healthReport.pack.source`: the pack's first source **title** as a link (`target="_blank"`,
       `rel="noopener noreferrer"`, an external-link icon `aria-hidden`, and the visually hidden
       text `healthReport.pack.opensNewTab` inside the link).
     - `healthReport.pack.retrieved` with that source's retrieved date (local date format).
     - `healthReport.pack.effectiveFrom` with the pack's `effective_from` date, or
       `healthReport.pack.effectiveNotSet` when it is `not_set`.
     - When the pack lists more than one source, a native `details` with summary
       `healthReport.pack.moreSources` lists each further source as a title link plus
       `healthReport.pack.retrieved`. (The API's `checkedAgainst` carries the first source; it adds
       a `sources[]` list so this disclosure has data.)
     - A `core-minimal` batch has no source: `healthReport.pack.coreMinimalNote` replaces the source
       and retrieved items; effective from still shows.
   - Never shown: any Swift date, any pack `stated_dates`, a countdown, or words that promise what a
     bank does.
2. **Before → after band** (`BeforeAfterBand`, below), the page's headline.
3. **By country** table.
4. **Top failing rules** table.
5. **Span labeller** panel (LLM opt-in).
6. **Next step** panel.
7. **Export** section, from [`export.md`](export.md#thin-slice-m1-07) (`id="export"`) until the
   export ticket replaces it, with two changes so it never contradicts the header (ui-reviewer
   round 1): its scope line and findings line name the batch's pack (not `core-minimal@0.1.0`), and
   its intro is `healthReport.exportIntro` instead of `export.thin.intro` (whose "review is not
   available" claim no longer holds next to "Start review").

#### 375

- Single column, 16px side padding. Header lines wrap; the source block puts each item on its own
  line; the source title wraps.
- Band: the two sentences first, then three stacked groups (Before, After, Review). The arrow
  between Before and After points down. Each count is a full-width row (label left, number right)
  whose link target is the whole row, at least 44px high.
- **By country: a horizontally scrollable, labelled region, not a card list.** The table keeps
  one sort model and one keyboard path at every width, and the Playwright keyboard test runs
  against the same markup. The wrapper is `role="region"`, `aria-labelledby` the caption,
  `tabindex="0"` (so a keyboard user can scroll it). The Country column is sticky on the left
  with a hairline on its right edge. `healthReport.country.scrollHint` shows above the table in
  muted text when the region overflows. Sort buttons are at least 44px high.
- Top failing rules: the same scroll-region pattern; the rule id wraps under the rule name.
- Span labeller panel full width; the switch row is at least 44px high.
- Next step: "Start review" is a full-width primary link.

#### 768

- Single 720px column.
- Band: Before and After side by side (each 5/12, the arrow in the 2/12 between, pointing right);
  Review full width beneath, its five counts in one row that wraps to 3 + 2.
- Both tables at full width in their scroll regions. All seven country columns usually fit; headers
  may wrap to two lines. The scroll hint shows only if the region overflows
  (`scrollWidth > clientWidth`).

#### 1440

- Content max width 1280px.
- Header across the width: `h1` and the file and batch line, then the scope line and source block
  on the line below.
- Band across the width in three columns: Before (3/12), arrow, After (4/12), a vertical hairline,
  Review (4/12). The sentences sit above the three columns.
- Body in two columns: By country (7/12); the right column (5/12) holds Top failing rules, then the
  Span labeller panel. Neither column scrolls on its own.
- Next step panel full width under the body (not sticky), then Export.

### Components

#### `BeforeAfterBand` (new, shared; M2-21 pre-flight reuses it)

`apps/web/src/components/health/BeforeAfterBand.tsx`. Takes data and labels as props so pre-flight
can pass its own copy (or reuse these keys where the text fits). It contains:

- **Sentences** (`p`, directly after the header so a screen reader reaches them second):
  - Before: `healthReport.band.beforeSentence` (or `beforeNone` when Before fail is 0). The
    `{{fail}}` number renders in `--text-2xl`, `--weight-semibold`, tabular, inside the sentence.
  - After: `healthReport.band.afterSentence` (or `afterNone` when After fail is 0 and nothing is
    pending), followed, while records are pending, by `healthReport.band.afterPending`.
- **Groups**, each a `section` with an `h3` and a caption line in muted text, then a `dl`:
  - Before (`healthReport.band.beforeTitle`, caption `beforeCaption`): Pass (`status.pass.label`,
    `pass` badge), Fail (`status.fail.label`, `fail` badge), Not checked yet
    (`healthReport.band.notChecked`, `running` badge, only when non-zero), and the group total
    `healthReport.band.total`.
  - After (`afterTitle`, caption `afterCaption`): Pass, Fail, Still structuring
    (`healthReport.band.stillStructuring`, `running` badge; shows 0 when finished), total.
  - Review (`reviewTitle`, caption `reviewCaption`): Auto-approvable, Needs review
    (`status.review.label` with the `review` badge, the one that asks for action), Already valid,
    Reviewed, Pending, total. Apart from Needs review these are plain text labels with no status
    colour: they are review states, not pack outcomes, and colour is kept for status.
- **Stacked bar** per Before and After group: 8px high, full group width, segments for pass, fail
  and running in the status `border` colours with 2px gaps. It is decoration
  (`aria-hidden="true"`); the numbers beside it are the data. No bar for Review.
- **Arrow** between Before and After: a 16px inline SVG, `aria-hidden`.
- **Notes** under the groups, muted `--text-sm`: `healthReport.band.failDefinition` and
  `healthReport.band.reviewNote` (always visible), then a native `details` with summary
  `healthReport.band.definitions` holding `defAutoApprovable`, `defNeedsReview`, `defAlreadyValid`,
  `defReviewed`, `defPending`.
- **So-far mode** (`inProgress` prop): a `running` StatusBadge labelled `healthReport.band.soFar`
  next to the `h2` (`healthReport.band.title`), and `healthReport.progress.countsChanging` under
  the sentences. Numbers update in place on each poll, with no animation and no live announcement
  (the ProgressPanel announces).
- **Count links**: every non-zero count links to the review queue with the filter applied (below).
  A zero is plain text (nothing to open). Accessible name from `healthReport.band.countLink`
  ("Before, Fail: 412 records. Show them in the review queue."). Group totals are plain text.

#### Existing components used

StatusBadge (counts and severities), Table (sortable headers, captions, `scope="col"`),
ProgressPanel, EmptyState, ErrorState (problem+json), Skeleton, Button, native `details`, and a
switch (Radix Switch or a `button role="switch"`, styled with tokens: track `--color-border-strong`
when off and `--color-primary` when on, thumb `--color-surface`, the 2px focus ring, and the state
also written as text beside it).

### By country table

- `h2` `healthReport.country.title`; a `table` with caption `healthReport.country.captionFull`.
- Columns, in order:

  | Header key | Cell | Link filter |
  |---|---|---|
  | `healthReport.country.country` | `healthReport.country.nameWithCode` (name from `Intl.DisplayNames` in the UI language, code in mono); no flags | none |
  | `healthReport.country.records` | n | `?country=<code>` |
  | `healthReport.country.beforeFail` | count | `?country=<code>&status=before_fail` |
  | `healthReport.country.afterFail` | count | `?country=<code>&status=after_fail` |
  | `healthReport.country.autoApprovable` | count | `?country=<code>&status=auto_approvable` |
  | `healthReport.country.review` | count | `?country=<code>&status=needs_review` |
  | `healthReport.country.alreadyValid` | count | `?country=<code>&status=already_valid` |

- The country is the **proposed** country (`Ctry` of the current proposal). Records without one
  group under `healthReport.country.none` (`?country=none`), which is **always the last body row**
  whatever the sort.
- A `tfoot` row `healthReport.country.total` holds the batch totals (the same numbers as the band;
  H1 makes them equal). It does not sort.
- **Sorting**: every header holds a `button` (the column label plus a 16px sort icon,
  `aria-hidden`). The sorted `th` carries `aria-sort="ascending|descending"`; the other headers
  have no `aria-sort`. Enter or Space on the button sorts. The first press on a numeric column sorts
  highest first; on Country, A to Z; the next press reverses. Default: Before fail, highest first,
  ties by country name A to Z. The sort is kept in the URL (`?sort=beforeFail&dir=desc`), so Back
  and a shared link restore it. A polite live region announces `sortedHighFirst`, `sortedLowFirst`,
  `sortedAToZ` or `sortedZToA` with the column label. Focus stays on the button pressed.
- Numbers right aligned, tabular. Count link accessible name: `healthReport.country.countLink`
  ("Fail before for Japan (JP): 38 records. Show them in the review queue."). Zero is plain text.

### Top failing rules table

- `h2` `healthReport.topRules.title`; a `table` with caption `healthReport.topRules.caption`.
- Rows: rules of severity `reject` or `strip` in the pack that at least one record fails, before
  or after. Fixed order (not sortable): Records before, highest first; then Records after, highest
  first; then rule id. The first 10 rows show; when there are more, a `ghost` Button
  `healthReport.topRules.showAll` / `showFewer` toggles the rest (`aria-expanded`; focus stays on
  the button).
- Under the table, muted: `healthReport.topRules.warnNote`. When no rule has a failing record, the
  line `healthReport.topRules.none` (after a `pass` badge) replaces the table.
- Columns:

  | Header key | Cell |
  |---|---|
  | `healthReport.rule.rule` | Plain name (mapping below), then the rule id in mono and muted on the next line |
  | `healthReport.rule.severity` | StatusBadge `fail` labelled `healthReport.topRules.severityReject`, or `fail` labelled `severityStrip` with `severityStripDescription` as its description |
  | `healthReport.topRules.before` | count, link `?ruleId=<id>&status=before_fail`, name `healthReport.topRules.beforeLink` |
  | `healthReport.topRules.after` | count, link `?ruleId=<id>&status=after_fail`, name `healthReport.topRules.afterLink` |
  | `healthReport.rule.viewRecords` (visually hidden in the `th`) | `ghost` link `healthReport.rule.viewRecords` to `?ruleId=<id>`, accessible name `healthReport.topRules.viewRecordsNamed` |

- **Plain rule names.** The API returns each rule's message key `rules.check.<check>`. Those keys
  already exist in en.json as **finding sentences** with placeholders (for example
  `rules.check.max_length`: "{{element}} is {{length}} characters; …"), so they cannot also be short
  names, and the copy-table parser rejects `_` in key segments. The plain names therefore live under
  `healthReport.ruleName.<check in lowerCamelCase>`, mapped from the check id:

  | Check (message key `rules.check.…`) | Name key |
  |---|---|
  | `required_elements` | `healthReport.ruleName.requiredElements` |
  | `forbidden_elements` | `healthReport.ruleName.forbiddenElements` |
  | `max_adrline` | `healthReport.ruleName.maxAdrline` |
  | `min_adrline` | `healthReport.ruleName.minAdrline` |
  | `adrline_length` | `healthReport.ruleName.adrlineLength` |
  | `no_duplication` | `healthReport.ruleName.noDuplication` |
  | `max_length` | `healthReport.ruleName.maxLength` |
  | `charset` | `healthReport.ruleName.charset` |
  | `placeholder_value` | `healthReport.ruleName.placeholderValue` |
  | `country_in_town` | `healthReport.ruleName.countryInTown` |
  | `town_is_postcode` | `healthReport.ruleName.townIsPostcode` |
  | `address_in_name` | `healthReport.ruleName.addressInName` |
  | `country_code_valid` | `healthReport.ruleName.countryCodeValid` |
  | `address_required_when` | `healthReport.ruleName.addressRequiredWhen` |
  | `building_number_in_street` | `healthReport.ruleName.buildingNumberInStreet` |
  | `core-minimal` rule `ctry.missing` | `healthReport.rule.ctryMissing` (existing) |
  | `core-minimal` rule `twnnm.missing` | `healthReport.rule.twnnmMissing` (existing) |
  | anything else | `healthReport.ruleName.other` (the rule id beside it still says which) |

  These 15 checks are all of `CHECK_IDS` in `packages/core/src/rules/vocabulary`. Two rules that
  share a check (for example `structured-town-country` and `hybrid-town-country`, both
  `required-elements`) share a name; the mono rule id tells them apart. The M1-07 hints
  `healthReport.rule.ctryMissingHint` and `twnnmMissingHint` are **not** shown: their claims (towns
  not proposed, two-letter codes only) are no longer true.

### Span labeller panel (LLM opt-in)

A `section` with `h2` `healthReport.llm.title`, then `healthReport.llm.intro` in muted text, then:

- **Owner**:
  - A switch: `role="switch"`, `aria-checked`, labelled by the visible `healthReport.llm.switchLabel`
    and described by the disclosure. Space or Enter toggles it.
  - The state as text beside it: `upload.llm.on` or `upload.llm.off` (reused, so the upload summary
    and this panel say the same thing).
  - The disclosure, always visible under the switch: `healthReport.llm.disclosure`, then
    `healthReport.llm.futureOnly`, then the link `healthReport.llm.privacyLink` to `/privacy#ai`.
  - Toggling sends `PATCH /api/v1/workspaces/{id}/settings` `{ llmOptIn }` with an
    `Idempotency-Key`. **No optimistic flip**: while the request runs, the switch keeps its old
    position and gets `aria-busy="true"` and `aria-disabled="true"`, and the state text reads
    `healthReport.llm.saving`. On 200, the switch moves and the new state text (`upload.llm.on` or
    `upload.llm.off`) is announced once in a polite live region.
  - **Error**: the switch stays where it was. A compact inline ErrorState (`role="alert"`) appears
    under the disclosure: `healthReport.llm.saveFailed` with the problem+json `title` (fallback
    `components.errorState.title`), the `detail` when present, the trace id with copy, and
    `components.errorState.retry`, which re-sends the same change. A 403 shows
    `components.errorState.forbidden`. Focus moves to the retry button.
- **Reviewer** (any non-owner): no switch is rendered (absent, not disabled). The panel shows the
  state as text (`upload.llm.on` or `upload.llm.off`), the disclosure and futureOnly lines, the
  privacy link, then `healthReport.llm.ownerOnly`.

### Next step panel

`h2` `healthReport.next.title`. The body is `healthReport.next.body` with `count` = Auto-approvable +
Needs review, and the primary link `healthReport.next.startReview` goes to
`/w/:workspaceId/batches/:batchId/review?sort=risk` (a plain link until M2-18 builds the queue;
M2-18 confirms the path). When Auto-approvable + Needs review is 0 and nothing is pending, the body
is `healthReport.next.nothingToReview` and the action is the `secondary` link
`healthReport.next.export` to `#export`. While the batch is in progress, the panel shows the link
and the body uses the counts so far.

### Review queue links (published for M2-18)

Base `/w/:workspaceId/batches/:batchId/review`. Query parameters, combinable:

| Param | Values |
|---|---|
| `status` | `before_pass`, `before_fail`, `after_pass`, `after_fail`, `pending`, `auto_approvable`, `needs_review`, `already_valid`, `reviewed` |
| `country` | ISO 3166-1 alpha-2, upper case (`DE`), or `none` for records with no proposed country |
| `ruleId` | a rule id from the pack, as printed in mono (`hybrid-town-country`, `ctry.missing`) |
| `sort` | `risk` (from "Start review") |

Band links: Before Pass `status=before_pass`; Before Fail `status=before_fail`; Not checked yet,
Still structuring and Pending `status=pending`; After Pass `status=after_pass`; After Fail
`status=after_fail`; each review group by its own value.

### States

| State | When | What renders |
|---|---|---|
| **Loading** | First request in flight | `h1` at once. Skeleton blocks for the file line, scope line and source block; the band as three groups of Skeleton lines (Skeleton badge + number); each table as a caption-height block and five Skeleton rows; a Skeleton switch row. One visible caption `healthReport.loading.report` (the Skeleton's text label). After 10 s, `batchStatus.loading.slow` under it. No spinner. |
| **In progress** | Batch `uploaded`, `parsing`, `parsed` or `structuring` | ProgressPanel between the header and the band: label `batchStatus.progress.label`; step via `components.progressPanel.step` with step names `batchStatus.step.queued` (`uploaded`), `batchStatus.step.parsing` (`parsing`), `healthReport.progress.stepStructuring` (`parsed`, `structuring`); counter `healthReport.progress.counter` ("{{done}} of {{total}} records structured", `done` = records no longer `pending` or `proposed`); `components.progressPanel.updated`; stalled after 30 s per the component. Until rows are counted (`uploaded`, `parsing`), the panel is indeterminate and the band and tables show Skeletons with `batchStatus.records.notCounted`. From `parsed` on, the band renders in so-far mode and the tables render with counts so far. Polls every 2 s; on a failed poll, `batchStatus.poll.offline` and the same back-off as batch status. Polling stops in any other state. On reaching `ready_for_review`, the ProgressPanel collapses to `components.progressPanel.completed` and the two band sentences are announced once (polite). |
| **Success** | Batch `ready_for_review`, `reviewed` or `exported` | As Layout. The two band sentences are announced once on arrival (polite). |
| **Empty** | Finished batch with 0 records | Header and source block stay. EmptyState `healthReport.empty.title`; body `healthReport.empty.body` for pain.001 and MT101 files or `healthReport.empty.bodyCsv` for CSV and XLSX; action `healthReport.empty.action` (to upload). No band, no tables. The span labeller panel and the export section stay. |
| **Error** | The health request fails | The `h1` stays. ErrorState replaces everything below it: problem+json `title` (fallback `components.errorState.title`), `detail` (fallback `components.errorState.fallbackDetail`), `components.errorState.status`, the trace id (`instance`) in mono with copy, and the action `components.errorState.retry` (refetches). 404: `batchStatus.notFound.title` with the link `batchStatus.notFound.back`. 401 goes to sign-in. If a poll fails after data has loaded, the last data stays and only the offline line shows. |
| **Failed batch** | Batch `failed` | The header stays. ErrorState titled `healthReport.thin.failedTitle`; body: the stored reason through the `batchStatus.reason.*` map in [`batch-status.md`](batch-status.md#error) (unknown codes use `batchStatus.reason.unknown`), then `batchStatus.failed.unchanged`. Links `healthReport.thin.viewStatus` (to batch status) and `batchStatus.failed.uploadAnother`. No band, no tables, no retry button (re-running a batch is not this screen's job). |
| **Purged** | Batch `purged` | EmptyState titled `healthReport.purged.title`, action `batchStatus.failed.uploadAnother`. |
| **Partial** | Some counts final, others pending | Covered by In progress (so-far mode). Rows that could not be read at upload are out of scope here (batch status lists them). |

All-pass edges: Before fail 0 uses `beforeNone`; After fail 0 with nothing pending uses `afterNone`;
`topRules.none` replaces the rules table.

### Retired from this screen

`healthReport.thin.townNote`, `healthReport.thin.countryNote` and `healthReport.thin.noReview` are
not rendered from M2-16 on (BL-01 7280987002), and nothing reworded from them is added. The same
goes for `healthReport.rule.ctryMissingHint`, `healthReport.rule.twnnmMissingHint`,
`healthReport.headline.failing`, `healthReport.headline.allPass`, and the status strip and
distribution bar of the M1-06 design. The keys stay in the Copy tables above as history until the
M3-10 i18n pass prunes unused keys.

### Interactions

- Every non-zero count opens the review queue, filtered as listed above, in the same tab.
- Any country table header sorts the table (button, Enter or Space; the URL keeps the sort).
- "Show all failing rules" expands the rules table in place.
- The source title opens the source in a new tab; "more sources" expands in place.
- The owner's switch changes the workspace setting once the server confirms.
- "Start review" opens the queue sorted by risk.
- No single-key shortcuts on this screen. The M1-06 `r` and `p` are dropped: no popover remains,
  and the queue's shortcut dialog (M2-18) owns single keys.

### Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Order: skip link, top bar, breadcrumb, source link, "more sources" summary, band count links (Before, After, Review, in reading order), "What the review groups mean" summary, country table region, country sort buttons left to right, country count links row by row, rule links row by row, "Show all" button, span labeller switch (owners) and privacy link, "Start review", export controls | Page |
| `Enter` | Follow the focused link | Links |
| `Enter` / `Space` | Sort by the focused column header; again reverses | Country table headers |
| `Enter` / `Space` | Open or close the focused `details` | Summaries |
| `Enter` / `Space` | Show all or fewer rules | Rules toggle |
| `Space` / `Enter` | Turn the span labeller on or off | Switch (owners) |
| Arrow keys | Scroll the focused region sideways | Table regions at 375 and 768 |

Every control shows the 2px `--color-focus` ring on `:focus-visible`, including the scroll regions
and the summaries. Focus is never trapped, and a poll never moves focus.

### Accessibility

- Landmarks: one `main`; the header, band, tables and panels are `section`s with `aria-labelledby`
  set to their headings. Heading order: `h1` page; `h2` band, By country, Top failing rules, Span
  labeller, Next step, Export; `h3` band groups.
- The before sentence is the first `p` after the header; the big number is inside the sentence.
- No information exists only in colour or only in the bars: the bars are `aria-hidden`, and every
  count is text beside a StatusBadge (icon + label) or a plain label.
- Tables: `caption`, `scope="col"` headers, `scope="row"` on the country cell, `aria-sort` only on
  the sorted header, numbers right aligned with tabular numerals; the "No country proposed" row and
  the `tfoot` totals are read in order.
- Count links carry full accessible names (the `countLink` keys), so a list of links out of context
  still says which group, which country or rule, and how many.
- Live regions: the ProgressPanel's (polite, throttled to one every 10 s and on step change); one
  polite region for sort and switch announcements; `role="alert"` only for the switch error and for
  an ErrorState that replaces content after a user action. Polled number changes are not announced.
- Switch: `role="switch"`, `aria-checked`, a visible label, `aria-describedby` the disclosure; the
  state is also written as text. Reviewers get no switch (absent, not disabled).
- Targets: 44px at 375 and 768 (count rows, sort buttons, switch, links), 24px minimum at 1440.
- Contrast comes from tokens only, in both themes; reduced motion stops the running icon and every
  transition.
- File names, country names and original text use `dir="auto"`; nothing is clipped at 320px or 400%
  zoom (the scroll regions keep the tables usable, everything else wraps).

### `data-testid`s (published for M2-26)

Put each id on the element whose text content is the number (the link, or the span when a zero
count is not a link), so `textContent` parses as an integer.

| Test id | Element |
|---|---|
| `health-scope` | The scope line |
| `health-source-link` | The first source link |
| `health-effective-from` | The effective-from value |
| `health-total` | Record total (the Before group total) |
| `health-before-pass`, `health-before-fail`, `health-before-pending` | Before counts (`pending` = Not checked yet; present only when non-zero) |
| `health-after-pass`, `health-after-fail`, `health-after-pending` | After counts |
| `health-review-auto_approvable`, `health-review-needs_review`, `health-review-already_valid`, `health-review-reviewed`, `health-review-pending` | Review counts |
| `health-before-sentence`, `health-after-sentence` | The two sentences |
| `health-so-far` | The So far badge (present only in progress) |
| `health-country-<CODE>`, `health-country-none`, `health-country-total` | Country `tr` (`CODE` = upper-case alpha-2) |
| `health-country-<CODE or none or total>-<col>` | Country cell, `col` one of `records`, `before_fail`, `after_fail`, `auto_approvable`, `needs_review`, `already_valid` |
| `health-rule-<ruleId>` | Rule `tr` (rule id as printed) |
| `health-rule-<ruleId>-before`, `health-rule-<ruleId>-after` | Rule counts |
| `health-rules-toggle` | Show all / fewer button |
| `health-llm-toggle` | The switch (owners only) |
| `health-llm-state` | The state text (both roles) |
| `health-llm-error` | The switch's ErrorState |
| `health-progress` | The ProgressPanel |
| `health-start-review` | The Start review link |
| `health-state-loading`, `health-state-empty`, `health-state-error`, `health-state-failed`, `health-state-purged` | The state containers |

<a id="copy-m2-16"></a>

### Copy (M2-16)

The new keys are in [Added for the full report (M2-16)](#added-for-the-full-report-m2-16) under
`## Copy` (the copy-sync parser reads only the `## Copy` tables). Reused keys, unchanged:

- This spec: `healthReport.header.title`, `header.scopeThin`, `header.batch`, `header.formHybrid`,
  `header.formStructured`, `pack.source`, `pack.retrieved`, `pack.effectiveFrom`,
  `pack.effectiveNotSet`, `pack.coreMinimalNote`, `country.title`, `country.country`,
  `country.records`, `country.review`, `country.nameWithCode`, `country.none`, `rule.rule`,
  `rule.severity`, `rule.viewRecords`, `rule.ctryMissing`, `rule.twnnmMissing`, `next.body`,
  `next.startReview`, `next.export`, `empty.title`, `empty.body`, `empty.bodyCsv`, `empty.action`,
  `loading.report`, `thin.failedTitle`, `thin.viewStatus`.
- Batch status: `batchStatus.progress.label`, `batchStatus.step.queued`, `batchStatus.step.parsing`,
  `batchStatus.records.notCounted`, `batchStatus.loading.slow`, `batchStatus.poll.offline`,
  `batchStatus.reason.*`, `batchStatus.failed.unchanged`, `batchStatus.failed.uploadAnother`,
  `batchStatus.notFound.title`, `batchStatus.notFound.back`.
- Upload: `upload.llm.on`, `upload.llm.off`.
- Components and status: `status.pass.label`, `status.fail.label`, `status.review.label`,
  `components.progressPanel.*`, `components.errorState.*`, `components.skeleton.loading`.

Copy checks for the builder and the reviewer: no "will accept" or "will reject" anywhere; no Swift
date; no percentage; no "accuracy" (`healthReport.band.reviewNote` says what auto-approvable means
without the word).
