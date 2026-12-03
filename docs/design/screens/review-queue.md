# Review queue (hero)

Serves first: **AP clerk** and **payroll specialist** clearing hundreds of records against a
deadline; **small-bank ops** working a client file; the **judge** sees it for 40 seconds in the
storyboard (0:55 to 1:35: a Japanese, an Indian and a German address expanded, reasons per field, a
field left empty rather than guessed, bulk-approve the auto-approvable rest). Route:
`/w/:workspaceId/batches/:batchId/review` (file `apps/web/src/routes/batches/$batchId/review.tsx`).

> **Read [M2-18 scope](#m2-18-scope) first.** It says what the M2-18 build contains and how it
> differs from the original design. Where the ticket (`.github/plan/M2-18-review-grid.md`) and an
> older line of this spec differ, the ticket wins, and the sections below have been changed to
> match it. Features with no API yet are kept under [Later (not in M2-18)](#later-not-in-m2-18),
> not deleted.

## M2-18 scope

Built in M2-18, on the M2-17 review API only (no API changes; gaps go to BL-01):

1. **Grid** at 768 and 1440, **cards** at 375. Virtualised (TanStack Virtual), sorted by risk (the
   only order the API has), cursor pages through TanStack Query.
2. **Each row** shows: the original lines, the proposed elements in compact form with a provenance
   badge per field, the record's status, its top finding and its confidence band.
3. **Inline expansion** replaces the evidence pane. `Enter` (or the row's chevron) opens the row in
   place: original lines with lengths, every proposed field with its provenance and the findings that
   target it, the record's findings and reason codes, then the row actions Approve, Mark unknown and
   Open full record. There is no right pane, no 768 bottom sheet and no splitter.
4. **No editing in the queue.** Editing a value is record detail (M2-19): `e` and "Open full
   record" go to `/w/:workspaceId/batches/:batchId/records/:recordId`. The inline Input edit flow,
   "Save and approve" and the per-field "Leave empty" button move to M2-19.
5. **Keyboard map** exactly as the ticket: `j`/`k` (and Arrow Down/Up) move, `Enter` expands, `a`
   approves, `u` marks unknown, `e` opens the full record, `x` selects, `Shift+A` selects every
   auto-approvable record in the current filter, `Shift+Enter` bulk-approves the selection, `?` opens
   the shortcut help. `Home`, `End`, `Page Up`, `Page Down` and `Esc` stay. No single-key shortcut
   fires inside a text field.
6. **Single approve is optimistic** and is rolled back on a 409, a 403 or any error. Mark unknown
   and bulk approve are not optimistic.
7. **Bulk approve**: a confirmation dialog with the count, the excluded rows and "Checked against
   `{{pack}}`"; requests in chunks of at most 1,000; per-item results in the same dialog; conflicts
   listed by name with "Refresh these records".
8. **Filters from the URL** (`status`, `country`, `ruleId`, `sort=risk`, sent by the health report
   links of M2-16), shown as removable chips with "Clear filters". Filters the queue cannot apply
   are shown as such, never silently dropped.
9. **States**: loading, nothing to review, filters match nothing, error with retry, still
   structuring, all decided.
10. **Help dialog** listing the keyboard map, opened by `?` and by a visible "Keyboard shortcuts"
    button.
11. **One polite live region** for results, selection counts and bulk results.

Not in M2-18 (no API, or out of the ticket's scope): the filter rail with counts, search, the sort
Select, the density toggle, polling and live updates, Undo, the structuring ProgressPanel strip,
range selection, the evidence pane, inline editing, and the "turn shortcuts off" option. See
[Later (not in M2-18)](#later-not-in-m2-18).

### Data the screen reads

| Need | Source (M2-17 / M2-16 API) |
|---|---|
| Rows: id, status, version, name, party role, original lines, country, confidence, reason codes, rule ids | `GET /api/v1/workspaces/{id}/batches/{batchId}/records?status&country&ruleId&sort=risk&cursor&limit` (pages of up to 200; ask for 200) |
| A row's proposed fields (element, index, value, provenance kind), findings (rule id, severity, target, message) and pack | `GET /api/v1/workspaces/{id}/records/{recordId}` |
| Progress line, empty and all-decided states, the pack ref for "Checked against" | `GET …/batches/{batchId}/health` (`totals.records`, `totals.review`, `batch.status`, `checkedAgainst.ref`) |
| Approve, mark unknown | `POST …/records/{recordId}/decisions` with `proposalVersion` = the row's `version` |
| Bulk approve | `POST …/batches/{batchId}/bulk-approve` with `{ items: [{ id, proposalVersion }] }`, at most 1,000 items per request |

**Gap (builder logs to BL-01):** the list items carry no fields and no findings, only `ruleIds`.
The compact proposal and the per-field badges therefore come from the record read. The client
reads `GET …/records/{recordId}` for the rows in the rendered window (about 30), at most 6 requests
in flight, focused row first, cached by `(recordId, version)`. Until a row's read arrives, its
proposal cell shows one Skeleton line (no text change, no layout jump: the cell has a fixed minimum
height) and its top finding shows the first rule id from `ruleIds`. If the list API later carries
fields and findings, the per-row read goes away and the design does not change.

**Finding text:** a stored finding's `message` is a sentence the server wrote (English), not a copy
key. The queue shows it as data, like a problem+json `detail` (`dir="auto"`), next to the rule id in
mono and, where the health report's mapping knows the rule, the plain rule name from
`ruleNameKey()` in `apps/web/src/components/health/TopRules.tsx` (reuse it, do not copy it). If a
`message` is itself a copy key (starts with `rules.`), render it through `t()`. The builder logs the
English-only finding text to BL-01 for the M3-10 i18n pass.

## Purpose

Let one person clear a batch quickly without giving up control: the riskiest records first, every
proposed field with its provenance and the reason it needs review, honest "mark unknown", and a
bulk approve that only ever covers records the server marked auto-approvable. Nothing changes in
the data until a person approves it; every decision is recorded with the person, the time and the
pack version. Editing a value is one key away (`e`, record detail).

## Layout

Three regions inside `main`, which opts out of the 1280px max width:

1. **Toolbar** (sticky, `--color-surface-raised`, 48px at 1440, wraps at narrower widths):
   - left: the progress line `reviewQueue.toolbar.progress` · `reviewQueue.toolbar.readyForBulk`
     (from the health counts: reviewed = `totals.review.reviewed`; total = `totals.records`; ready =
     `totals.review.auto_approvable`), then the static label `reviewQueue.toolbar.sortedByRisk` with
     a Tooltip `reviewQueue.toolbar.riskRules`;
   - right: the selection count `reviewQueue.toolbar.selected` (shown only when the selection is not
     empty) with a `ghost` Button `reviewQueue.toolbar.clearSelection`; a `secondary` Button
     `reviewQueue.toolbar.selectAuto` (same as `Shift+A`); the **Bulk approve** Button
     (`secondary` until a selection exists, then `primary`; `aria-disabled` with the tooltip
     `reviewQueue.toolbar.bulkNeedsSelection` while nothing is selected); a `ghost` Button
     `reviewQueue.toolbar.shortcuts` that opens the help dialog. Buttons carry `aria-keyshortcuts`
     (`Shift+A`, `Shift+Enter`, `?`).
2. **Filter chips** (only when the URL has a filter): one line under the toolbar, see
   [Filters](#filters).
3. **Grid** (virtualised, `role="grid"`): one row per record, risk first. Columns, left to right:
   - Select checkbox (24px box; 44px hit area at 768)
   - Expand chevron (a 24px `ghost` icon button, `aria-expanded`, accessible name
     `reviewQueue.expand.toggleOpen` / `toggleClose` with the record name)
   - Status (StatusBadge, mapping in [Status in the queue](#status-in-the-queue))
   - Name (`dir="auto"`, wraps to 2 lines) with the party role muted below
     (`reviewQueue.grid.partyRole`)
   - Country (`reviewQueue.grid.countryValue`: name + ISO code; `null` shows
     `reviewQueue.grid.noCountry`)
   - Original lines: every non-empty line, stacked, mono, `dir="auto"`, one line each; a line longer
     than 35 characters wraps and is never cut (its length shows when expanded)
   - Proposal: the compact form, below
   - Top finding: below
   - Confidence: the band word, below
   Each row has a 3px left-edge marker in its status border colour (redundant with the badge).

**Compact proposal.** The proposed fields in ISO order as tokens on one or two lines: the element
in mono and muted (`TwnNm`), the value (`dir="auto"`, mono), then the field's provenance badge.
- `span` and `transform` tokens use a compact ProvenanceChip: the 16px kind icon in a solid-border
  chip, the label visually hidden but in the chip's accessible name. The icon shapes differ, so the
  kind is never colour alone; the full label is in the expanded row and in the legend of the help
  dialog.
- `dataset`, `inferred` and `external` tokens use the full ProvenanceChip (icon + label, dashed
  border), because those values need individual approval and must stand out.
- `human` tokens (edited earlier in record detail) use the full chip.
- A mandatory element with no value shows `reviewQueue.grid.mandatoryEmpty` with the `empty` status
  icon: an empty field is shown, never hidden.
- The row's height grows to fit (rows are measured); nothing is clipped with an ellipsis.

**Top finding.** The most severe finding (`reject`, then `strip`, then `warn`; ties by rule id):
StatusBadge `fail` (reject) or `warning` (strip, warn), the plain rule name or the rule id in mono,
and `reviewQueue.grid.moreFindings` when there are more. No finding: `reviewQueue.grid.noFindings`.
Before the row's record read arrives: the first entry of `ruleIds` in mono, no badge.

**Confidence band.** The proposal's confidence is an ordinal score, not a measured accuracy. It is
shown only as a word: High (score ≥ 0.8, the confidence table's default auto-approve threshold),
Medium (0.5 to < 0.8), Low (< 0.5), Not scored (`null`). Never a number, never a percentage. The
column header has a Tooltip `reviewQueue.grid.confidenceHint`. The cut points live in one constant
in the web app and only group the score for scanning.

**Risk order** is the server's `risk` (M2-15): records with a failing (`reject`) rule first, then
records with a mandatory element left empty, then lower confidence first. Ties keep the server's
order. The toolbar's "Sorted by risk" tooltip says this in plain words, so the order is explainable.

**Bulk approve eligibility** is the record status `auto_approvable`, which the server sets (M2-15:
every value is `span` or `transform`, the checks agree, no rule needs review, no mandatory element
is empty, confidence at or above the workspace threshold). The client does not recompute it. Rows
of any status can be selected; the dialog lists the ones that are not auto-approvable as excluded,
and the server refuses them (`not_auto_approvable`) if they are sent.

### Status in the queue

The StatusBadge uses the fixed vocabulary with a queue label (StatusBadge `label` prop):

| Record status | Badge | Label key |
|---|---|---|
| `pending`, `proposed` | `running` | `reviewQueue.status.pending` |
| `auto_approvable` | `review` | `reviewQueue.status.autoApprovable` (description `reviewQueue.status.autoApprovableDescription`) |
| `needs_review` | `review` | `reviewQueue.status.needsReview` |
| `already_valid` | `pass` | `reviewQueue.status.alreadyValid` |
| `approved` | `approved` | `reviewQueue.status.approved` |
| `edited` | `approved` | `reviewQueue.status.edited` |
| `unknown` | `empty` | `reviewQueue.status.unknown` |

A row "still needs review" when its status is `auto_approvable` or `needs_review`. A row is
"decided" when it is `approved`, `edited` or `unknown`.

### Expanded row

The expanded region belongs to its row (same `role="row"`, see Accessibility). It opens under the
row's cells, indented to the Status column, on `--color-surface` with a 1px top border. Three blocks,
side by side at 1440 (3 / 6 / 3 of the region's width), stacked at 768 and 375:

1. **Original lines** (`reviewQueue.expand.original`): each line as "Line n", the text in mono
   (`dir="auto"`, `lang` when the country implies a script), and its length
   `reviewQueue.evidence.lineLength` ("31 / 35") in tabular figures. A line over 35 shows its length
   with the `fail` icon and `reviewQueue.expand.lineOver` (both numbers, nothing cut). The full
   35-column ruler with span highlights is record detail (M2-19).
2. **Proposed fields** (`reviewQueue.evidence.fields`), a list in ISO order, one item per field:
   - the plain element label (`reviewQueue.element.*`) and the ISO element in mono;
   - the value (mono, `dir="auto"`) and its length `reviewQueue.expand.fieldLength` against the
     element's maximum (from `ELEMENT_MAX_LENGTH`); over the maximum shows the `fail` icon and
     `reviewQueue.expand.fieldOver` (nothing is cut);
   - the ProvenanceChip (full: icon + label; a button that opens its popover with the reason, per
     the component spec). Kinds that need individual approval add the line
     `reviewQueue.expand.needsIndividual`;
   - under the field, every finding whose `target` is this element and index: severity StatusBadge,
     the rule name or rule id in mono, the finding text.
   - Mandatory elements with no value are listed too: label, element, the `empty` StatusBadge and
     `reviewQueue.expand.leftEmpty`.
   - A proposal with no fields shows `reviewQueue.expand.noFields`.
3. **Why it needs review** (`reviewQueue.expand.why`):
   - the record's reason codes, one line each, rendered through
     [Reason codes](#reason-codes); none (auto-approvable, already valid) shows
     `reviewQueue.expand.noReasons`;
   - findings with no target (record level), as in the fields list;
   - the confidence band word with `reviewQueue.grid.confidenceHint` as muted text;
   - the scope line `reviewQueue.expand.scope` ("Checked against `cbpr-plus-generic@1.1.0`").
4. **Row actions** (a row along the bottom of the region, left aligned): `primary` Button
   `reviewQueue.actions.approve` (`aria-keyshortcuts="a"`), `secondary` Button
   `reviewQueue.actions.markUnknown` (`u`), `ghost` link `reviewQueue.actions.openRecord` (`e`) to
   record detail. A decided or already-valid row shows its status line
   (`reviewQueue.expand.decided` or `reviewQueue.expand.alreadyValid`) instead of Approve and Mark
   unknown, and keeps Open full record.

While the record read is in flight, the region shows Skeleton lines with the caption
`reviewQueue.expand.loading`. If it fails, the region shows an inline ErrorState (problem+json
title and detail, trace id, "Try again") and the row's original lines from the list item; the row
actions stay (they do not need the read, except the second-`a` rule, which waits for it).

### 375

- No grid columns: a list of record cards (min 88px). Each card: checkbox (44 x 44), StatusBadge,
  name, country, the original lines (mono, stacked), the compact proposal, the top finding and the
  confidence band. Tapping the card body (or `Enter` on a focused card) expands it in place with the
  same three blocks, stacked, and the row actions full width (44px). There is no navigation on tap;
  "Open full record" goes to record detail.
- The toolbar becomes two rows: the progress line; then "Select auto-approvable", "Keyboard
  shortcuts" and the chips line under them. A selection bar appears only when something is selected
  (`reviewQueue.toolbar.selected` · Bulk approve · Clear), pinned to the bottom of the viewport above
  the safe area, never covering the last card (the list gets matching bottom padding).
- Keyboard shortcuts work with a hardware keyboard.

### 768

- Grid with columns Select, Expand, Status, Name (Country moves under the name), Original lines,
  Proposal; Top finding and Confidence move under the proposal as one muted line. Expansion is inline
  (blocks stacked). Targets 44px.

### 1440

- Toolbar, chips line, grid at full width with all columns; expansion inline with the three blocks
  side by side. Targets 24px minimum.

## Filters

The health report links (M2-16, "Review queue links") open this screen with URL search parameters.
The URL is the only filter state: reload restores the same view, Back goes to the previous filter.

| Param | Value | How the queue applies it |
|---|---|---|
| `status` | `pending` | Browser: status `pending` or `proposed` |
| | `auto_approvable`, `needs_review`, `already_valid` | API `status` |
| | `reviewed` | Browser: status `approved`, `edited` or `unknown` |
| | `approved`, `edited`, `unknown`, `proposed` | API `status` (accepted although the health report does not send them) |
| | `before_pass`, `before_fail`, `after_pass`, `after_fail` | **Not applied**: the API has no before/after filter. Chip and note below |
| | anything else | Not applied: chip and note below |
| `country` | alpha-2, upper case (`JP`) | API `country` |
| | `none` | Browser: rows whose `country` is `null` |
| | anything else | Not applied: chip and note below |
| `ruleId` | a rule id | API `ruleId` |
| `sort` | `risk` | Accepted; no chip (risk is the only order). Other values are ignored |

**Browser filters.** When a browser filter is active (`status=pending`, `status=reviewed`,
`country=none`), the client calls the list without that parameter (keeping the others), reads pages
until `nextCursor` is null (a batch is at most a few thousand records), and filters in the browser.
The server's risk order is kept. Until the last page arrives the grid shows the rows found so far
and the caption `reviewQueue.loading.moreRows`; the "No records match" state waits for the last
page.

**Chips line.** A `ul` labelled `reviewQueue.filters.active`, one chip per parameter:
`reviewQueue.filters.chipStatus`, `chipCountry` (or `chipCountryNone`), `chipRule` (rule id in mono).
Each chip ends with a 24px remove button (44px at 375 and 768) named `reviewQueue.filters.remove`
with the chip text. A `ghost` Button `reviewQueue.filters.clear` ends the line. Removing a chip
changes the URL (a new history entry) and moves focus to the next chip, else to "Clear filters",
else to the grid. A filter that is not applied renders as a muted chip with the `warning` icon,
the text `reviewQueue.filters.chipNotApplied`, and its remove button; under the line, a `warning`
note: `reviewQueue.filters.notAvailable` when it is the only filter, or
`reviewQueue.filters.notAvailableOthers` when other filters still apply. Status values use the
labels `reviewQueue.filters.statusValue.*`.

## Components

Table in grid mode (virtualised, `role="grid"`, measured row heights), StatusBadge, ProvenanceChip
(compact and full), Button (approve, mark unknown, bulk approve, select auto-approvable; loading
states), Dialog (bulk approve; keyboard shortcuts), Toast, Tooltip, chips with remove buttons,
EmptyState, ErrorState, Skeleton, a polite live region (visually hidden), `kbd` styling for keys in
the help dialog.

## States

| State | When | What renders |
|---|---|---|
| **Loading** | First list page (and the health counts) in flight | The `h1` and toolbar at once; the progress line as a Skeleton line; 12 Skeleton rows captioned `reviewQueue.loading.records`. No spinner. Each row's proposal cell has its own Skeleton until its record read arrives. After 10 s, `reviewQueue.loading.slow` under the caption. |
| **Still structuring** | `batch.status` is `uploaded`, `parsing`, `parsed` or `structuring` | Toolbar without the bulk controls. EmptyState `reviewQueue.empty.notReadyTitle`, body `reviewQueue.empty.notReadyBody`, link `reviewQueue.empty.backToHealth` to `/w/:workspaceId/batches/:batchId/health`. The server refuses decisions until the batch is ready, so no row actions render. (Live structuring progress in the queue is Later.) |
| **Nothing to review** | `totals.review`: auto-approvable + needs review + pending = 0 and reviewed = 0 (every record already meets the pack, or the batch has no records) | EmptyState `reviewQueue.empty.nothingTitle`; body `reviewQueue.empty.nothingBody` (or `reviewQueue.empty.noRecordsBody` when `totals.records` is 0); `secondary` link `reviewQueue.empty.backToHealth` to `/w/:workspaceId/batches/:batchId/health`. |
| **Filters match nothing** | The filtered list (after the last page) is empty | Toolbar and chips stay. Inline EmptyState in the grid area `reviewQueue.empty.noMatchTitle`, body `reviewQueue.empty.noMatchBody`, action `reviewQueue.filters.clear`. |
| **Error** | The list or health request fails | Toolbar stays (without counts). ErrorState in the grid area: problem+json title (fallback `components.errorState.title`), detail, `components.errorState.status`, trace id with copy, action `components.errorState.retry` (refetches). 404: `batchStatus.notFound.title` with `batchStatus.notFound.back`. 401 goes to sign-in. A failed later page shows one error row `reviewQueue.grid.rowsFailed` with "Try again"; the loaded rows stay usable. |
| **Ready** | Rows loaded | As Layout. |
| **All decided** | `batch.status` is `reviewed`, or the health counts reach auto-approvable + needs review + pending = 0 with reviewed > 0 | A success panel above the grid (the grid stays below, read only in effect: every row is decided): StatusBadge `approved`, `h2` `reviewQueue.done.title`, body `reviewQueue.done.body`, links: `primary` `reviewQueue.done.preflight` to `/w/:workspaceId/batches/:batchId/preflight` **only when that route is registered** (M2-21 adds it; until then it is not rendered), and `secondary` `reviewQueue.done.export` to `/w/:workspaceId/batches/:batchId/health#export` (exists today). Linking (M2-20) starts from the payment file's own screen, not from here, so the queue does not link to it. On arrival, the live region says `reviewQueue.live.allDone` once and focus moves to the panel's `h2` (`tabindex="-1"`). |

Row-level states:

- **Action in flight**: the row's action button shows its loading state (`reviewQueue.actions.approving`
  or `reviewQueue.actions.markingUnknown`); the row stays focusable; a second `a` or `u` on that row
  is ignored until the answer.
- **Approved (optimistic)**: the badge turns to `approved` at once, in place (no reordering), focus
  advances. On success the row takes the server's `record` (status, version). On failure it rolls
  back (below).
- **Conflict (409)**: see Interactions, single-row conflict.
- **Bulk partial**: see Bulk approve.

## Interactions

- **Focus model**: one row has focus at a time (roving `tabindex` on the rows). `j`/`k` and Arrow
  Down/Up move it; Home/End go to the first/last loaded row (End loads the remaining pages first,
  with `reviewQueue.loading.moreRows`); Page Down/Up move by the number of fully visible rows. Moving
  focus scrolls the row into view (`block: "nearest"`). `Tab` from the grid goes to the next control
  after it; `Shift+Tab` back to the toolbar. In an expanded focused row, `Tab` first moves through
  the region's controls (ProvenanceChips, Approve, Mark unknown, Open full record), then out of the
  grid; `Esc` from inside the region returns focus to the row.
- **Expand** (`Enter`, the chevron, or a tap at 375): toggles the focused row's region. Several rows
  may be open at once; moving focus does not close them. Expanding fetches the record read if it is
  not cached.
- **Approve** (`a` or the Approve button): sends `approve` with the row's `version`. Optimistic: the
  row shows `approved` at once, focus advances to the **next row below that still needs review**
  (wrapping to the first such row above; if none, focus stays and the all-decided check runs), and
  the live region says `reviewQueue.success.approvedOne`. The progress line updates from a refetch
  of the health counts after the answer.
  - **Values that need individual approval**: if the record holds a `dataset`, `inferred` or
    `external` value (known from the record read; `a` waits for the read if needed, the button
    showing its loading state), the first `a` expands the row if it is closed, marks those fields
    (2px `--color-focus` outline on the field item plus `reviewQueue.expand.needsIndividual`), and
    says `reviewQueue.actions.confirmIndividual` in the live region and as a line above the row
    actions. A second `a` on the same row approves. Moving focus off the row or `Esc` cancels the
    pending confirmation. The Approve button follows the same rule: the first click shows the line
    and relabels the button `reviewQueue.actions.confirmApprove`; the second click approves.
  - **Already decided** (`approved`, `edited`, `unknown`): nothing is sent; the live region says
    `reviewQueue.live.alreadyDecided`. Already valid: `reviewQueue.live.alreadyValid`. Pending or
    proposed: `reviewQueue.live.notReady`. Focus does not move.
- **Mark unknown** (`u` or the button): sends `unknown`; not optimistic (the button shows
  `reviewQueue.actions.markingUnknown`). On success: status `unknown`, focus advances as for
  approve, the live region says `reviewQueue.success.markedUnknown`. The record's address stays as
  the original in exports. The same "already decided" rules apply.
- **Open full record** (`e` or the link): goes to record detail
  `/w/:workspaceId/batches/:batchId/records/:recordId` with the current filters in the URL's state,
  so Back returns to the same row, filters, selection and scroll position (the selection is kept in
  session memory for the batch). Rendered only when the M2-19 route is registered; until then `e`
  says `reviewQueue.live.detailNotYet`.
- **Select** (`x` or the checkbox): toggles the focused row in the selection. The selection holds
  `{ id, version }` as seen when selected. Live region: `reviewQueue.live.selected` or
  `reviewQueue.live.unselected`.
- **Select auto-approvable** (`Shift+A` or the toolbar button): if pages remain, reads them first
  (the button shows its loading state with `reviewQueue.loading.moreRows`), then adds every loaded
  row in the **current filter** whose status is `auto_approvable` to the selection. Live region:
  `reviewQueue.live.selectedAuto`, or `reviewQueue.live.selectedAutoNone` when there are none.
- **Bulk approve** (`Shift+Enter` or the Bulk approve button): with an empty selection, nothing
  opens and the live region says `reviewQueue.live.nothingSelected`. Otherwise the dialog opens; see
  Bulk approve below.
- **Clear selection** (`Esc` when no region or dialog has focus, or the toolbar button):
  `reviewQueue.live.selectionCleared`.

### Single-row errors

All roll back the optimistic approve (the row returns to its previous status and version) and keep
focus on that row (focus moves back to it if it had advanced).

- **409 `version_conflict` or `illegal_transition`** (body: `currentVersion`, `currentStatus`;
  nothing about who changed it): the row shows an inline `warning` strip inside its own row region
  (opening the region if it is closed) with `reviewQueue.error.conflict` (status label from
  `reviewQueue.status.*`, version number) and a `secondary` Button `reviewQueue.error.loadLatest`.
  The live region says `reviewQueue.live.conflict`. "Load the latest version" refetches the record
  read and the row's list item, replaces the row in place (no reordering), clears the strip and
  keeps focus on the row; the person then decides again.
- **409 `batch_not_in_review`**: error Toast `reviewQueue.error.batchClosed`; the screen refetches
  the health counts (the batch may have moved on).
- **403 `four_eyes`**: error Toast `reviewQueue.actions.fourEyes`. From then on, for this batch in
  this session, Approve and Bulk approve are `aria-disabled` with that sentence as their tooltip,
  and `a` and `Shift+Enter` say it in the live region without sending. Mark unknown and Open full
  record stay available. The client cannot know in advance who uploaded the batch, so nothing is
  disabled before the first 403.
- **Any other error** (network, 5xx, other 4xx): error Toast `reviewQueue.error.decision` with the
  problem+json detail (fallback `components.errorState.fallbackDetail`) and "Try again", which
  repeats the same request with the same `Idempotency-Key`.

### Bulk approve

**Confirm view.** Dialog title `reviewQueue.bulk.title` with count = selected rows whose status is
`auto_approvable`. Body, in order:
1. `reviewQueue.bulk.eligible`;
2. when some selected rows are not auto-approvable: `reviewQueue.bulk.excludedList`, then a list
   (max height 8 items, scrolls, focusable region) of those rows: StatusBadge + name
   (`dir="auto"`). They are not sent;
3. the scope line `reviewQueue.bulk.scope` with `{{pack}}` = `checkedAgainst.ref`
   (`cbpr-plus-generic@1.1.0`) in mono;
4. buttons: `primary` `reviewQueue.bulk.confirm`, `secondary` `reviewQueue.actions.cancel`.
When none of the selection is auto-approvable: title `reviewQueue.bulk.nothingTitle` (M2-18 review), body `reviewQueue.bulk.nothingEligible` and the
excluded list, and only a `primary` `components.dialog.close`. Focus opens on the title.

**Sending.** The eligible items go in chunks of at most 1,000, one request at a time, each with its
own `Idempotency-Key`. The dialog shows a native `progress` with `reviewQueue.bulk.progress`; the
primary button is in its loading state with `reviewQueue.bulk.approving`; Esc and Cancel are
disabled while a request is in flight (Dialog rule). If a chunk request fails as a whole (network,
5xx, 4xx other than per-item results), sending stops: the results so far show, plus
`reviewQueue.bulk.chunkFailed` with the problem detail and a `secondary` Button
`reviewQueue.bulk.retryRest` that resends the unsent and failed chunks (same keys for the failed
chunk).

**Results view** (same dialog, title `reviewQueue.bulk.resultsTitle`, announced when it appears):
- `reviewQueue.bulk.resultApproved` (`ok`);
- `reviewQueue.bulk.resultConflict` (`conflict`), followed by the list of those records by name
  and a `secondary` Button `reviewQueue.bulk.refresh` that refetches those rows (record reads and
  their list pages), replaces them in place and removes them from the selection; the button then
  reads `reviewQueue.bulk.refreshed`;
- `reviewQueue.bulk.resultForbidden` (`forbidden`: not a record of this batch, or four-eyes). If any
  item is `forbidden`, also show `reviewQueue.actions.fourEyes` as a muted note, because four-eyes is
  the usual cause;
- `reviewQueue.bulk.resultNotAuto` (`not_auto_approvable`: left unchanged).
Lines with a count of 0 are not shown. Approved rows turn to `approved` in place and leave the
selection; rows with other results stay selected except refreshed conflicts. The counts are the
API's per-item results, never computed from the selection. Footer: `primary`
`components.dialog.close`. Closing returns focus to the grid's focused row (or the next row that
still needs review if that row was approved). The live region says `reviewQueue.live.bulkDone`
once the dialog closes. The health counts are refetched.

## Keyboard map

Single-key shortcuts work only while focus is on a grid row, inside an expanded row region or on a
toolbar control, and never while focus is in a text field (`input`, `textarea`, `select`,
`contenteditable`) or a dialog (the dialogs have their own keys). That scoping satisfies WCAG 2.1.4
(a shortcut is active only when its component has focus), so M2-18 does not build a "turn
shortcuts off" option; it stays under Later.

| Key | Action | Scope |
|---|---|---|
| `j` / `Arrow Down` | Next row | Grid |
| `k` / `Arrow Up` | Previous row | Grid |
| `Home` / `End` | First / last row | Grid |
| `Page Down` / `Page Up` | Move one screen of rows | Grid |
| `Enter` | Expand or collapse the focused row | Grid |
| `a` | Approve the focused record (asks for a second `a` if it holds a dataset, inferred or external value) | Grid, expanded row |
| `u` | Mark the focused record unknown (its original address is kept) | Grid, expanded row |
| `e` | Open the full record to edit it (record detail) | Grid, expanded row |
| `x` | Select or unselect the focused row | Grid |
| `Shift+A` | Select every auto-approvable record in the current filter | Grid, toolbar |
| `Shift+Enter` | Bulk approve the selection (opens the confirm dialog) | Grid, toolbar |
| `Esc` | Inside an expanded row: back to the row; else cancel a pending second `a`; else clear the selection | Grid, expanded row |
| `?` | Open the keyboard shortcuts dialog | Grid, toolbar |
| `Tab` / `Shift+Tab` | Into and through an expanded row's controls, then out of the grid | Grid |

Help dialog: title `reviewQueue.help.title`, intro `reviewQueue.help.intro`, a table (caption
`reviewQueue.help.caption`, headers `reviewQueue.help.key` and `reviewQueue.help.action`) with one
row per line above, keys in `kbd`, actions from the `reviewQueue.help.*` keys; then a provenance
legend (`reviewQueue.help.legend`) listing the six chips with their labels; footer
`components.dialog.close`. Esc closes it; focus returns to the trigger (the button or the row that
had focus when `?` was pressed).

## Later (not in M2-18)

Kept from the original design for a later ticket. None of this is built in M2-18; the copy keys
stay in the Copy table so they are not lost.

- **Evidence pane** (right, resizable 360 to 640px, keyboard splitter; bottom sheet at 768) with
  the 35-column ruler. Replaced by inline expansion; the ruler lives in record detail (M2-19).
- **Inline edit** (`e` into the pane's first flagged field, `Tab` between fields, `Enter` saves as a
  `human` value and approves, per-field "Leave empty"). Moved to record detail (M2-19).
- **Filter rail** (240px, collapsible, `f`) with Status, Country, Rule, Provenance kind and
  Confidence groups and counts: needs a counts API.
- **Search** (`/`) by name, original text or IBAN suffix: needs an API parameter.
- **Sort Select** (`s`; Risk, Country, Name, File order): the API sorts by risk only.
- **Density toggle** (Comfortable 44px / Compact 36px rows).
- **Live updates**: polling every 5 s for decisions by others and newly structured rows, "New
  rows: {{count}}", announcing a change to the focused row; and the structuring ProgressPanel strip
  under the toolbar.
- **Undo** for bulk approve (a reopen decision per record, 10 s Toast).
- **Range selection** (`Shift+j` / `Shift+k`, `Shift+Click`) and `Arrow Left` / `Arrow Right`
  between cells.
- **Turning shortcuts off** in the help dialog.
- **Excluded-reason breakdown** in the bulk dialog (failing rule, needs individual approval,
  changed since selected): the client only knows each record's status, so M2-18 lists excluded rows
  by status instead.
- **Payment-file link ambiguities** as queue rows ("Matches {{count}} records in the list by
  account and name"): M2-20.

## Reason codes

The API returns reason codes as `classify.reason.<code>` strings (M2-15). The queue renders them
generically: strip the `classify.reason.` prefix, turn the `snake_case` suffix into lowerCamelCase
(the copy keys cannot contain `_`), and look up `reviewQueue.reason.<suffix>` with `{{pack}}` as a
parameter. A code with no key (a new code the web app does not know yet, or a string without the
prefix) renders `reviewQueue.reason.fallback` with `{{code}}` = the raw string in mono, so nothing
is hidden.

| Code | Key |
|---|---|
| `classify.reason.mandatory_missing` | `reviewQueue.reason.mandatoryMissing` |
| `classify.reason.provenance_not_auto` | `reviewQueue.reason.provenanceNotAuto` |
| `classify.reason.below_threshold` | `reviewQueue.reason.belowThreshold` |
| `classify.reason.reject_finding` | `reviewQueue.reason.rejectFinding` |
| `classify.reason.review_finding` | `reviewQueue.reason.reviewFinding` |
| `classify.reason.source_finding` | `reviewQueue.reason.sourceFinding` |
| `classify.reason.validators_disagree` | `reviewQueue.reason.validatorsDisagree` |
| `classify.reason.rejected_candidate` | `reviewQueue.reason.rejectedCandidate` |
| `classify.reason.llm_unverified` | `reviewQueue.reason.llmUnverified` |
| `classify.reason.unconsumed_input` (may arrive) | `reviewQueue.reason.unconsumedInput` |
| anything else | `reviewQueue.reason.fallback` |

## `data-testid`s (published for M2-26)

| Test id | Element |
|---|---|
| `review-grid` | The `role="grid"` element |
| `review-row-<recordId>` | A row (`role="row"`); carries `data-status` = the record status |
| `review-row-<recordId>-expanded` | The expanded region |
| `review-row-<recordId>-select` | The row checkbox |
| `review-approve`, `review-unknown`, `review-open` | Row action buttons inside an expanded region |
| `review-progress` | The progress line (its first number is the reviewed count) |
| `review-selected-count` | The selection count |
| `review-select-auto`, `review-bulk-approve`, `review-shortcuts` | Toolbar buttons |
| `review-bulk-dialog`, `review-bulk-confirm` | The bulk dialog and its confirm button |
| `review-bulk-result-ok`, `review-bulk-result-conflict`, `review-bulk-result-forbidden`, `review-bulk-result-not-auto` | Result counts (text content is the integer) |
| `review-bulk-refresh` | Refresh these records |
| `review-conflict-<recordId>`, `review-load-latest-<recordId>` | Single-row conflict strip and its button |
| `review-filter-chips`, `review-filter-clear`, `review-filter-not-applied` | Chips line, Clear filters, the not-applied note |
| `review-live` | The polite live region |
| `review-state-loading`, `review-state-empty`, `review-state-no-match`, `review-state-error`, `review-state-not-ready`, `review-state-done` | State containers |
| `review-help-dialog` | Keyboard shortcuts dialog |

## Copy

Every user-visible string on this screen is a key below (`apps/web/scripts/sync-copy.mjs` copies the
table into `en.json`). The first table is the original design's keys (texts of
`toolbar.riskRules`, `grid.rowLabel`, `bulk.eligible` and `error.conflict` changed for M2-18); keys
that only [Later](#later-not-in-m2-18) features use (search, sort, density, filter rail, evidence
pane, edit, Undo, the excluded-reason breakdown, `empty.done*`, `partial.*`) stay but are not
rendered in M2-18. New keys are under "Added for M2-18". Reused from elsewhere: `components.dialog.close`,
`components.errorState.*`, `components.skeleton.loading`, `batchStatus.notFound.title`,
`batchStatus.notFound.back`, `provenance.<kind>.label|description`, and the health report's rule
names through `ruleNameKey()`.

| Key | en |
|---|---|
| `reviewQueue.page.title` | Review |
| `reviewQueue.toolbar.progress` | Reviewed {{reviewed}} of {{total}} |
| `reviewQueue.toolbar.readyForBulk` | {{count}} ready for bulk approve |
| `reviewQueue.toolbar.search` | Search names, original text or IBAN |
| `reviewQueue.toolbar.sort` | Sort |
| `reviewQueue.toolbar.sortRisk` | Risk |
| `reviewQueue.toolbar.sortCountry` | Country |
| `reviewQueue.toolbar.sortName` | Name |
| `reviewQueue.toolbar.sortFileOrder` | File order |
| `reviewQueue.toolbar.sortedByRisk` | Sorted by risk: failures first |
| `reviewQueue.toolbar.riskRules` | Records where a rule fails come first, then records with a mandatory element left empty, then lower confidence first. |
| `reviewQueue.toolbar.filters` | Filters |
| `reviewQueue.toolbar.filtersActive` | Filters ({{count}}) |
| `reviewQueue.toolbar.density` | Row density |
| `reviewQueue.toolbar.comfortable` | Comfortable |
| `reviewQueue.toolbar.compact` | Compact |
| `reviewQueue.toolbar.selected` | Selected: {{count}} |
| `reviewQueue.toolbar.bulkApprove` | Bulk approve |
| `reviewQueue.toolbar.newRows` | New rows: {{count}} |
| `reviewQueue.grid.label` | Records to review, {{total}} rows |
| `reviewQueue.grid.select` | Select |
| `reviewQueue.grid.status` | Status |
| `reviewQueue.grid.name` | Name |
| `reviewQueue.grid.country` | Country |
| `reviewQueue.grid.original` | Original line 1 |
| `reviewQueue.grid.proposal` | Proposal |
| `reviewQueue.grid.findings` | Findings |
| `reviewQueue.grid.attention` | Needs attention |
| `reviewQueue.grid.confidence` | Confidence |
| `reviewQueue.grid.confidenceHigh` | High |
| `reviewQueue.grid.confidenceMedium` | Medium |
| `reviewQueue.grid.confidenceLow` | Low |
| `reviewQueue.grid.findingsCount` | {{count}} · {{top}} |
| `reviewQueue.grid.noFindings` | None |
| `reviewQueue.grid.rowLabel` | Row {{index}} of {{total}}. {{status}}. {{name}}, {{country}}. Findings: {{findings}}. Confidence: {{confidence}}. {{attention}} {{selected}} |
| `reviewQueue.grid.rowSelected` | Selected. |
| `reviewQueue.grid.rowNotSelected` | Not selected. |
| `reviewQueue.grid.rowAttention` | Holds a value that needs individual approval. |
| `reviewQueue.grid.mandatoryEmpty` | {{element}} left empty |
| `reviewQueue.grid.rowsFailed` | These {{count}} rows did not load |
| `reviewQueue.filters.title` | Filters |
| `reviewQueue.filters.status` | Status |
| `reviewQueue.filters.country` | Country |
| `reviewQueue.filters.rule` | Rule |
| `reviewQueue.filters.provenance` | Provenance |
| `reviewQueue.filters.confidence` | Confidence |
| `reviewQueue.filters.optionCount` | {{label}} ({{count}}) |
| `reviewQueue.filters.clear` | Clear filters |
| `reviewQueue.evidence.title` | Evidence for {{name}} |
| `reviewQueue.evidence.none` | Select a record to see its evidence. |
| `reviewQueue.evidence.original` | Original lines |
| `reviewQueue.evidence.ruler` | Original lines, 4 lines of up to 35 characters |
| `reviewQueue.evidence.lineLength` | {{used}} / 35 |
| `reviewQueue.evidence.fields` | Proposed fields |
| `reviewQueue.evidence.findings` | Findings in {{pack}} |
| `reviewQueue.evidence.resize` | Resize evidence pane |
| `reviewQueue.actions.approve` | Approve |
| `reviewQueue.actions.approving` | Approving |
| `reviewQueue.actions.edit` | Edit |
| `reviewQueue.actions.save` | Save and approve |
| `reviewQueue.actions.cancel` | Cancel |
| `reviewQueue.actions.leaveEmpty` | Leave empty |
| `reviewQueue.actions.markUnknown` | Mark unknown |
| `reviewQueue.actions.openRecord` | Open full record |
| `reviewQueue.actions.confirmIndividual` | Press {{key}} again to approve, including the {{kind}} value for {{element}}. |
| `reviewQueue.actions.fourEyes` | This workspace needs a second person: you uploaded this batch, so someone else approves it. |
| `reviewQueue.actions.unknownReason` | Marked unknown by {{name}} |
| `reviewQueue.bulk.title` | Approve {{count}} records? |
| `reviewQueue.bulk.eligible` | Auto-approvable: {{count}}. Every value comes from the input or a listed transform, the checks agree, and no rule needs review. |
| `reviewQueue.bulk.excludedFailing` | {{count}} excluded: a rule fails. |
| `reviewQueue.bulk.excludedIndividual` | {{count}} excluded: they hold a dataset, inferred or external value that needs individual approval. |
| `reviewQueue.bulk.excludedChanged` | {{count}} excluded: changed since you selected them. |
| `reviewQueue.bulk.scope` | Checked against {{pack}}. Each decision is recorded with your name. |
| `reviewQueue.bulk.confirm` | Approve {{count}} |
| `reviewQueue.bulk.nothingEligible` | None of the selected records can be approved together. Review them one by one. |
| `reviewQueue.empty.nothingTitle` | Nothing to review |
| `reviewQueue.empty.nothingBody` | All {{total}} records meet the rules in {{pack}} as they are. Nothing was changed. |
| `reviewQueue.empty.noMatchTitle` | No records match these filters |
| `reviewQueue.empty.doneTitle` | Review complete |
| `reviewQueue.empty.doneBody` | {{approved}} approved, {{edited}} edited, {{unknown}} left empty. Each decision is in the audit report. |
| `reviewQueue.empty.preflight` | Pre-flight the payment file |
| `reviewQueue.empty.export` | Export |
| `reviewQueue.loading.records` | Loading records, risk first |
| `reviewQueue.loading.structuring` | Structuring addresses |
| `reviewQueue.error.decision` | Could not approve {{name}}: {{detail}} |
| `reviewQueue.error.conflict` | This record changed since you loaded it. It is now {{status}}, version {{version}}. |
| `reviewQueue.error.loadLatest` | Load the latest version |
| `reviewQueue.partial.bulk` | Approved {{approved}} records. {{skipped}} changed since you selected them and were not approved. |
| `reviewQueue.partial.showSkipped` | Show them |
| `reviewQueue.partial.linkAmbiguous` | Matches {{count}} records in the list by account and name |
| `reviewQueue.success.approvedOne` | Approved {{name}}. {{left}} left to review. |
| `reviewQueue.success.approvedBulk` | Approved {{count}} records. Each decision is recorded with your name and {{pack}}. |
| `reviewQueue.success.markedUnknown` | Marked {{name}} unknown. Its original address is kept. |
| `reviewQueue.success.undone` | Undone. {{count}} records are back in review. |

### Added for M2-18

| Key | en |
|---|---|
| `reviewQueue.toolbar.clearSelection` | Clear selection |
| `reviewQueue.toolbar.selectAuto` | Select auto-approvable |
| `reviewQueue.toolbar.bulkNeedsSelection` | Select records first: x selects one, Shift+A selects every auto-approvable record in this view. |
| `reviewQueue.toolbar.shortcuts` | Keyboard shortcuts |
| `reviewQueue.grid.expand` | Details |
| `reviewQueue.grid.originalLines` | Original lines |
| `reviewQueue.grid.topFinding` | Top finding |
| `reviewQueue.grid.partyRole` | Party role: {{role}} |
| `reviewQueue.grid.countryValue` | {{name}} ({{code}}) |
| `reviewQueue.grid.noCountry` | No country proposed |
| `reviewQueue.grid.moreFindings` | +{{count}} more |
| `reviewQueue.grid.confidenceNone` | Not scored |
| `reviewQueue.grid.confidenceHint` | An ordinal score that orders the queue. It is not an accuracy figure. |
| `reviewQueue.grid.provenanceToken` | {{element}}: {{value}}. {{kind}} |
| `reviewQueue.status.pending` | Structuring |
| `reviewQueue.status.autoApprovable` | Auto-approvable |
| `reviewQueue.status.autoApprovableDescription` | Every value comes from the input or a listed transform and no rule needs review. A person still approves it. |
| `reviewQueue.status.needsReview` | Needs review |
| `reviewQueue.status.alreadyValid` | Already valid |
| `reviewQueue.status.approved` | Approved |
| `reviewQueue.status.edited` | Edited |
| `reviewQueue.status.unknown` | Marked unknown |
| `reviewQueue.expand.toggleOpen` | Show details for {{name}} |
| `reviewQueue.expand.toggleClose` | Hide details for {{name}} |
| `reviewQueue.expand.region` | Details for {{name}} |
| `reviewQueue.expand.original` | Original lines |
| `reviewQueue.expand.line` | Line {{n}} |
| `reviewQueue.expand.lineOver` | {{used}} characters; an MT line allows 35. Nothing was cut. |
| `reviewQueue.expand.fieldLength` | {{used}} / {{max}} |
| `reviewQueue.expand.fieldOver` | {{used}} characters; {{element}} allows {{max}}. Nothing was cut. |
| `reviewQueue.expand.needsIndividual` | Needs individual approval |
| `reviewQueue.expand.leftEmpty` | Left empty: no value with a source, so nothing was guessed. |
| `reviewQueue.expand.noFields` | No field could be proposed from these lines. Nothing was guessed. |
| `reviewQueue.expand.why` | Why it needs review |
| `reviewQueue.expand.noReasons` | Nothing flagged. |
| `reviewQueue.expand.findingsRecord` | Findings for the whole address |
| `reviewQueue.expand.confidence` | Confidence: {{band}} |
| `reviewQueue.expand.scope` | Checked against {{pack}} |
| `reviewQueue.expand.loading` | Loading the proposed fields |
| `reviewQueue.expand.decided` | {{status}}. Open the full record to change it. |
| `reviewQueue.expand.alreadyValid` | Already meets the rules in {{pack}}. There is nothing to approve. |
| `reviewQueue.element.strtNm` | Street |
| `reviewQueue.element.bldgNb` | Building number |
| `reviewQueue.element.bldgNm` | Building name |
| `reviewQueue.element.flr` | Floor |
| `reviewQueue.element.pstBx` | Post box |
| `reviewQueue.element.room` | Room |
| `reviewQueue.element.pstCd` | Postcode |
| `reviewQueue.element.twnNm` | Town |
| `reviewQueue.element.twnLctnNm` | Town location |
| `reviewQueue.element.dstrctNm` | District |
| `reviewQueue.element.ctrySubDvsn` | Region |
| `reviewQueue.element.ctry` | Country |
| `reviewQueue.element.adrLine` | Address line {{n}} |
| `reviewQueue.actions.markingUnknown` | Marking unknown |
| `reviewQueue.actions.confirmApprove` | Confirm approve |
| `reviewQueue.actions.confirmIndividualGeneric` | Press {{key}} again to approve, including the value that needs individual approval. |
| `reviewQueue.reason.mandatoryMissing` | A mandatory element is empty: nothing in the input could fill it, so nothing was guessed. |
| `reviewQueue.reason.provenanceNotAuto` | Holds a dataset, inferred or external value, which a person approves individually. |
| `reviewQueue.reason.belowThreshold` | Its confidence score is below this workspace's auto-approve threshold. |
| `reviewQueue.reason.rejectFinding` | A rule in {{pack}} fails. |
| `reviewQueue.reason.reviewFinding` | A rule in {{pack}} raises a warning that needs a person. |
| `reviewQueue.reason.sourceFinding` | The original lines themselves have a problem (for example, a character that could not be read). |
| `reviewQueue.reason.validatorsDisagree` | The deterministic checks disagree about a value. |
| `reviewQueue.reason.rejectedCandidate` | A candidate value was rejected while structuring, so a person should check the result. |
| `reviewQueue.reason.llmUnverified` | A field labelled by the optional language model was not confirmed by a deterministic check. |
| `reviewQueue.reason.unconsumedInput` | Part of the original lines is not used by any field. |
| `reviewQueue.reason.fallback` | Needs review ({{code}}) |
| `reviewQueue.bulk.nothingTitle` | No records can be approved together |
| `reviewQueue.bulk.excludedList` | Not auto-approvable, not sent: {{count}}. Review these one by one: |
| `reviewQueue.bulk.progress` | Approving: {{done}} of {{count}} |
| `reviewQueue.bulk.approving` | Approving |
| `reviewQueue.bulk.chunkFailed` | Records not sent: {{count}}. {{detail}} |
| `reviewQueue.bulk.retryRest` | Try the remaining records again |
| `reviewQueue.bulk.resultsTitle` | Bulk approve results |
| `reviewQueue.bulk.resultApproved` | Approved: {{count}} |
| `reviewQueue.bulk.resultConflict` | Changed since you selected them, not approved: {{count}} |
| `reviewQueue.bulk.resultForbidden` | Not allowed, not approved (not in this batch, or four-eyes review): {{count}} |
| `reviewQueue.bulk.resultNotAuto` | Not auto-approvable, left unchanged: {{count}} |
| `reviewQueue.bulk.refresh` | Refresh these records |
| `reviewQueue.bulk.refreshed` | Refreshed. Decide on the current versions. |
| `reviewQueue.filters.active` | Active filters |
| `reviewQueue.filters.chipStatus` | Status: {{value}} |
| `reviewQueue.filters.chipCountry` | Country: {{name}} ({{code}}) |
| `reviewQueue.filters.chipCountryNone` | Country: none proposed |
| `reviewQueue.filters.chipRule` | Rule: {{ruleId}} |
| `reviewQueue.filters.chipNotApplied` | {{label}} (not applied) |
| `reviewQueue.filters.remove` | Remove filter {{label}} |
| `reviewQueue.filters.notAvailable` | This filter is not available in the review queue; showing all records. |
| `reviewQueue.filters.notAvailableOthers` | This filter is not available in the review queue; showing records that match the other filters. |
| `reviewQueue.filters.statusValue.beforePass` | Before: pass |
| `reviewQueue.filters.statusValue.beforeFail` | Before: fail |
| `reviewQueue.filters.statusValue.afterPass` | After: pass |
| `reviewQueue.filters.statusValue.afterFail` | After: fail |
| `reviewQueue.filters.statusValue.pending` | Pending |
| `reviewQueue.filters.statusValue.proposed` | Proposed |
| `reviewQueue.filters.statusValue.autoApprovable` | Auto-approvable |
| `reviewQueue.filters.statusValue.needsReview` | Needs review |
| `reviewQueue.filters.statusValue.alreadyValid` | Already valid |
| `reviewQueue.filters.statusValue.reviewed` | Reviewed |
| `reviewQueue.filters.statusValue.approved` | Approved |
| `reviewQueue.filters.statusValue.edited` | Edited |
| `reviewQueue.filters.statusValue.unknown` | Marked unknown |
| `reviewQueue.filters.statusValue.unrecognised` | {{value}} |
| `reviewQueue.empty.notReadyTitle` | Still structuring |
| `reviewQueue.empty.notReadyBody` | Review opens when every record in this batch has a proposal. |
| `reviewQueue.empty.noRecordsBody` | This batch has no records with an address. Nothing was changed. |
| `reviewQueue.empty.noMatchBody` | Remove a filter or clear them all to see more records. |
| `reviewQueue.empty.backToHealth` | Back to the health report |
| `reviewQueue.done.title` | Review complete |
| `reviewQueue.done.body` | Every record in this batch has a decision or already meets the rules in {{pack}}. Each decision is recorded with the person and the pack version. |
| `reviewQueue.done.preflight` | Pre-flight the payment file |
| `reviewQueue.done.export` | Go to export |
| `reviewQueue.loading.slow` | Still loading. Large batches take longer. |
| `reviewQueue.loading.moreRows` | Loading the rest of this view. Loaded so far: {{loaded}} |
| `reviewQueue.error.batchClosed` | The batch is not open for review any more, so nothing was changed. |
| `reviewQueue.live.selected` | Selected {{name}}. Selected: {{count}}. |
| `reviewQueue.live.unselected` | Unselected {{name}}. Selected: {{count}}. |
| `reviewQueue.live.selectedAuto` | Auto-approvable records added: {{added}}. Selected: {{count}}. |
| `reviewQueue.live.selectedAutoNone` | No auto-approvable records in this view. |
| `reviewQueue.live.selectionCleared` | Selection cleared. |
| `reviewQueue.live.nothingSelected` | Nothing is selected. Press x to select a record, or Shift+A to select every auto-approvable record. |
| `reviewQueue.live.alreadyDecided` | {{name}} is already decided: {{status}}. Nothing was changed. Open the full record to change it. |
| `reviewQueue.live.alreadyValid` | {{name}} already meets the rules in {{pack}}. There is nothing to approve. |
| `reviewQueue.live.notReady` | {{name}} is still being structured. There is nothing to decide yet. |
| `reviewQueue.live.conflict` | Not approved: {{name}} changed since you loaded it. |
| `reviewQueue.live.bulkDone` | Bulk approve finished. Approved: {{approved}}. Changed since selected: {{conflict}}. Not allowed: {{forbidden}}. Not auto-approvable: {{notAuto}}. |
| `reviewQueue.live.allDone` | Review complete. Every record in this batch has a decision. |
| `reviewQueue.live.detailNotYet` | The full record view is not available yet. |
| `reviewQueue.help.title` | Keyboard shortcuts |
| `reviewQueue.help.intro` | Shortcuts work while a row or the toolbar has focus, never while you type in a field. |
| `reviewQueue.help.caption` | Review queue shortcuts |
| `reviewQueue.help.key` | Key |
| `reviewQueue.help.action` | Action |
| `reviewQueue.help.move` | Next or previous row |
| `reviewQueue.help.jump` | First or last row; one screen down or up |
| `reviewQueue.help.expand` | Show or hide the row's details |
| `reviewQueue.help.approve` | Approve the record (press again to confirm a dataset, inferred or external value) |
| `reviewQueue.help.unknown` | Mark the record unknown; its original address is kept |
| `reviewQueue.help.open` | Open the full record to edit it |
| `reviewQueue.help.select` | Select or unselect the row |
| `reviewQueue.help.selectAuto` | Select every auto-approvable record in this view |
| `reviewQueue.help.bulk` | Bulk approve the selection |
| `reviewQueue.help.escape` | Back to the row, cancel a confirmation, or clear the selection |
| `reviewQueue.help.help` | Show these shortcuts |
| `reviewQueue.help.tab` | Move through the controls of an open row, then leave the grid |
| `reviewQueue.help.legend` | Provenance: where each value comes from |
| `reviewQueue.keys.j` | j |
| `reviewQueue.keys.k` | k |
| `reviewQueue.keys.down` | Arrow Down |
| `reviewQueue.keys.up` | Arrow Up |
| `reviewQueue.keys.home` | Home |
| `reviewQueue.keys.end` | End |
| `reviewQueue.keys.pageDown` | Page Down |
| `reviewQueue.keys.pageUp` | Page Up |
| `reviewQueue.keys.enter` | Enter |
| `reviewQueue.keys.a` | a |
| `reviewQueue.keys.u` | u |
| `reviewQueue.keys.e` | e |
| `reviewQueue.keys.x` | x |
| `reviewQueue.keys.shift` | Shift |
| `reviewQueue.keys.upperA` | A |
| `reviewQueue.keys.esc` | Esc |
| `reviewQueue.keys.question` | ? |
| `reviewQueue.keys.tab` | Tab |

Copy checks for the builder and the reviewer: no "will accept" or "will reject"; the bank is never
named as the judge of a file; "Checked against {{pack}}" always carries the pack ref with its
version; confidence appears only as High, Medium, Low or Not scored, never as a number or
percentage; no Swift date.

## Accessibility

- **Grid semantics**: `role="grid"` with `aria-label` from `reviewQueue.grid.label`,
  `aria-multiselectable="true"`, `aria-colcount`, and `aria-rowcount` = the number of rows in the
  current view once the last page is loaded (header row included), or `-1` while pages remain. Each
  rendered row has `aria-rowindex` (1-based, header row is 1), `aria-selected` for the bulk
  selection and `aria-expanded` for the inline region. The header row stays in the DOM while
  scrolling.
- **Expanded region is part of its row**: it renders inside the same `role="row"` element as one
  extra `role="gridcell"` with `aria-colspan` = the column count, laid out on a second line of the
  row, labelled `reviewQueue.expand.region`. The chevron button has `aria-expanded` and
  `aria-controls` pointing to that cell. Inside it, the blocks use `h3` headings (the page has `h1`
  "Review"; the all-decided panel uses `h2`) and lists (`ul`/`dl`), not nested grids. Controls inside
  are reachable with `Tab` only while the row is expanded and focused (`tabindex="-1"` otherwise).
- **Virtualisation**: about 30 rows are rendered (viewport plus overscan); row heights are measured
  so expanded rows push the rest down. Focus is held by row index, not DOM node; the focused row and
  any row with focus inside its region are kept mounted when scrolled away. Keyboard movement
  scrolls the row into view (`block: "nearest"`).
- **What the screen reader announces**: on moving to a row, its accessible name
  (`reviewQueue.grid.rowLabel`), for example: "Row 12 of 500. Needs review. Kestrel Lantern Works
  KK, Japan (JP). Findings: 2, Town left empty. Confidence: Low. Holds a value that needs individual
  approval. Not selected." plus "collapsed" or "expanded" from `aria-expanded`. Each compact
  provenance token has the name `reviewQueue.grid.provenanceToken`. On an action, one polite live
  region (`role="status"`, visually hidden, separate from the grid) says the result
  (`reviewQueue.success.approvedOne`, `reviewQueue.live.*`). Selection: `reviewQueue.live.selected`.
  The bulk dialog's title and body are read when it opens, and the results title when the results
  appear. Error Toasts use `role="alert"`. Only one message is queued at a time: a newer
  announcement replaces an unread older one.
- **Focus visible**: the focused row has the 2px `--color-focus` ring inset on the row (including
  its expanded region); `--color-row-selected` fill plus a checked box only if selected. Focus and
  selection are visibly different (ring vs fill and checkbox). Controls inside the region show their
  own focus ring.
- **Shortcuts (2.1.4)**: single-key shortcuts are scoped to grid and toolbar focus and are never
  active in text fields or dialogs. The help dialog lists them; the buttons expose them with
  `aria-keyshortcuts`.
- **Not colour alone**: status badges (icon + label), provenance chips (distinct icons; dashed
  border for kinds that need individual approval; visible labels on those), confidence as words,
  row-edge marker redundant, not-applied filter chips carry the `warning` icon and "(not applied)".
- **Scripts**: name, original-line and value text use `dir="auto"` and `lang` when the country
  implies a script (JP `ja`, IN with Devanagari `hi`, etc.); CJK and Devanagari render from system
  fonts; rows grow rather than clipping tall glyphs; ISO element names stay in mono and untranslated.
- **Targets**: 24 x 24 minimum for checkboxes, chevrons, chips and chip remove buttons at 1440;
  44 x 44 at 375 and 768.
- **Reduced motion**: no expand animation and no row slide; the status change is an instant swap.
- **Zoom**: at 200% the 768 layout applies (blocks stacked); at 400% the card layout (375) applies
  with no horizontal scroll.
