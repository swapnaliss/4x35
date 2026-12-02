# Record detail

Serves first: **AP clerk** fixing one hard record; **treasury analyst** and **small-bank ops**
checking why a value is what it is; the **judge**, who sees a Japanese, an Indian and a German
address expanded with a reason per field and one field left empty rather than guessed. Route:
`/w/:workspaceId/batches/:batchId/records/:recordId` (file
`apps/web/src/routes/batches/$batchId/records/$recordId.tsx`). The review grid's filter is carried
as search params (`status`, `country`, `ruleId`, `sort`) so previous / next and "Back to review"
follow it.

## Purpose

Show, for one record, every proposed ISO 20022 field with its value, its provenance and the reason
for it, side by side with the original four lines it came from. An empty field says why it is
empty. The person approves, edits, leaves fields empty or marks the record unknown here, and sees
the record's full decision history.

## M2-19 scope

Ticket M2-19 (issue #41) builds against the M2-17 API (`GET …/records/{recordId}`: record, latest
proposal with fields, provenance, findings and pack; decisions; `POST …/records/{recordId}/decisions`:
`approve | edit | unknown | reopen` with `proposalVersion`).

**Builds now**

- The route above as a page. The page body is one component taking the record id, so the grid can
  later host it in a side panel.
- Header with back link, previous / next in the current grid filter, StatusBadge, scope line.
- Original lines ruler with the focused field's source span highlighted (pure `highlight.ts`,
  property D1: the highlighted range is exactly the field's source offsets).
- Fields table: one row per element the target form and the batch's message version allow, with
  value, ProvenanceChip, reason per kind (see [Reasons by provenance](#reasons-by-provenance)) and
  length.
- Findings with severity and "Checked against `{{pack}}`".
- Whole-record edit mode with live validation (length, pack charset, element availability per
  message version), saved as one `edit` decision.
- Approve (record), Mark unknown, Reopen, decision history.
- States: loading, still structuring, no proposal, load error with retry, not found (404) and gone
  (410), save error, conflict (409, both versions), action not possible in the current state (409),
  four-eyes (403), batch closed (409).
- Keyboard map below, focus return to the grid row.

**Later (not in M2-19)**

- Per-value "Approve this value" and per-row "Leave empty" outside edit mode (no per-value API; in
  M2-19 approving the record approves every value after a confirm that lists the ones not from the
  input, and leaving a field empty is done in edit mode).
- Pack version and proposal version on each history row (decisions do not carry them yet).
- The "Not used: …" line under the ruler.
- XML preview and its `v` shortcut.
- The payment-file link panel (M2-20 owns linking; see `link-review.md`).
- Live structuring progress (ProgressPanel) and live updates when someone else decides.
- Real names in place of "you" / "a reviewer" / "an API token" (the API exposes ids only).
- The grid's side-panel host.

## Layout

1. **Header**: back link "Back to review" (returns to the same row, same filter), `h1` = the party
   name (`dir="auto"`), country, party role, StatusBadge, and the scope line "Checked against
   `{{pack}}` · {{form}} form". Previous / next record buttons on the right; at either end of the
   filter the button is `aria-disabled` with the tooltip "No previous record in this filter" / "No
   next record in this filter".
2. **Original lines** (the 35-column ruler): the four MT lines in `--font-mono` on a faint
   35-character grid, each line numbered 1 to 4 with its length at the right ("31 / 35"). Spans
   used by fields are underlined; the span of the focused or hovered field is highlighted
   (`--color-highlight-span` plus a 2px underline). Unused text stays plain. Lines are immutable:
   there is no edit control on them.
3. **Fields table**: one row per element the target form and message version allow, in ISO order.
   Columns:
   - **Field**: plain label (`reviewQueue.element.*`, for example "Town") and the ISO element in
     mono (`TwnNm`)
   - **Value**: the proposed value (`dir="auto"`), or the `empty` badge "Left empty"
   - **Provenance**: ProvenanceChip (one of the six kinds, labels `provenance.*.label`); an
     LLM-labelled span adds the text "LLM-labelled" next to the chip; blank for an empty field
   - **Reason**: one sentence, per [Reasons by provenance](#reasons-by-provenance). For an empty
     field: why it is empty.
   - **Length**: "{{used}} / {{max}}", turning into a `fail` finding when over; never cut
   - **Action** (edit mode only): "Leave empty" clears that input
4. **Findings**: a line "Checked against `{{pack}}`", then the pack findings for the current
   proposal: StatusBadge for severity (`reject` = `fail` "Fail", `strip` = `fail` "Fail: stripped",
   `warn` = `warning` "Warning"; icon + label + colour), the finding message, the rule id in mono,
   the element it concerns (links to the row). Never "the bank will accept / reject".
5. **History**: append-only decisions: who (actor wording below), what (approve, edit with the
   elements changed, unknown, reopen), when. The current proposal's line "Proposal {{version}}
   built at {{time}} with `{{pack}}`" closes the list.
6. **Action bar**: view mode: Approve (primary), Edit, Mark unknown; Reopen instead of Approve and
   Edit for decided records (`approved`, `edited`, `unknown`). Edit mode: Save (primary), Cancel.

### Reasons by provenance

| Kind | Chip label (shared) | Reason (Value row) | Popover evidence |
|---|---|---|---|
| `span` | `provenance.span.label` | `recordDetail.reason.span`; the substring is highlighted in the ruler. With `origin: "llm"`: `recordDetail.reason.spanLlm` | line and offsets |
| `transform` | `provenance.transform.label` | `recordDetail.reason.transform` with the transform's display name and version, e.g. "ISO 9 Cyrillic, v1" (`recordDetail.transformName.*`; unknown ids show the raw id in mono) | transform id and version, source offsets |
| `dataset` | `provenance.dataset.label` | `recordDetail.reason.dataset`: dataset name (`recordDetail.datasetName.*`), record key, licence: GeoNames and chromium-i18n "CC BY 4.0" (`attributions.licence.ccBy4`), Japan Post `recordDetail.licence.japanPost` | dataset, record key, licence, link to `/attributions` |
| `inferred` | `provenance.inferred.label` | `recordDetail.reason.inferred` with the rule id in mono | rule id, evidence span or field |
| `human` | `provenance.human.label` | `recordDetail.reason.human` / `humanNew`: actor + time of the edit decision that wrote it | actor, time |
| `external` | `provenance.external.label` | `recordDetail.reason.external`: "an API token" + time | actor, time |
| empty | `recordDetail.fields.leftEmpty` badge | one of `recordDetail.reason.empty*` (default `emptyNotFound`: "Not found in the input; not guessed.") | none |

The dataset name and licence come from the dataset id via the core attribution source list (id
and aliases); the time for `human` / `external` comes from the latest `edit` decision whose fields
include that element.

### Actor wording

The API exposes actor ids only (`actorKind` `session | token`, `actorId`). Every place that names
an actor (history rows, `human` / `external` reasons, the conflict line) fills `{{name}}` with:

| Actor | Key | en |
|---|---|---|
| The signed-in user (`session`, id = me) | `recordDetail.actor.you` | you |
| Another person (`session`) | `recordDetail.actor.reviewer` | a reviewer |
| An API token (`token`) | `recordDetail.actor.token` | an API token |

Strings are written so the actor never starts a sentence ("Approved by you at …", "This record was
changed by a reviewer at …"), so no capitalised variant is needed. Times are absolute, formatted
with the user's locale (date and time).

### 375

Single column. Header wraps; previous / next become two 44px buttons at the bottom of the header.
The ruler keeps 35 columns and scrolls horizontally inside its own box if the screen is narrower
(the only horizontal scroll on the page; announced as "Original lines, scrollable"). The fields
table becomes one card per field: label and element on top, value, then chip and reason, then
length (and in edit mode the Input, counter, messages and "Leave empty"). The action bar is sticky
at the bottom above the safe area: in view mode Approve full width and a "More" menu for Edit, Mark
unknown, Reopen; in edit mode Save full width and Cancel. The page has matching bottom padding.

### 768

Single column at 720px. Fields table keeps Field, Value, Provenance and Length; Reason moves to a
second line under each row (always visible, not hidden behind a tooltip). In edit mode the Input
spans Value and Provenance; the counter sits in Length.

### 1440

Two columns: left (5/12, sticky) the header block, ruler, findings and history; right (7/12) the
fields table with every column and the action bar at the end of the table. The ruler stays in view
while the person works down the fields, so the highlight link is visible.

## Components

StatusBadge, ProvenanceChip (with popover listing full evidence: span offsets, transform id and
version, dataset name, record key and licence attribution, inference rule, actor and time), the
35-column ruler, Table, Input (with counter and over-limit message), Button, Dialog (approve
confirm, mark unknown confirm, reopen confirm, discard edit confirm), Toast, Tooltip, EmptyState,
ErrorState, Skeleton, live region (polite).

For `dataset` values the reason and the popover cite the source with its licence (for example
"GeoNames postal codes, CC BY 4.0"), as ADR 0021 requires.

## Edit mode

Whole-record: `e` or the Edit button turns every editable field into an Input at once, in table
order; focus moves to the first Input and the live region says `recordDetail.live.editOn`. A strip
above the table shows `recordDetail.edit.title` and `recordDetail.edit.hint`.

- **Which inputs**: one per element the batch's message version and target form allow (core
  element map). Elements the version lacks are not offered (for example `Flr`, `BldgNm`, `PstBx`,
  `Room`, `TwnLctnNm`, `DstrctNm` on pain.001.001.03). A note under the table lists them:
  `recordDetail.edit.absentOverflow` when the pack allows AdrLine for that version and form (hybrid:
  up to 2 address lines, which are offered as inputs), otherwise `recordDetail.edit.absentNoOverflow`.
- **Counter** per Input: `recordDetail.fields.lengthValue` ("{{used}} / {{max}}", max from the
  pack), with the screen-reader text `recordDetail.edit.counterLabel`.
- **Over the max**: the counter turns `fail` (icon + label + colour) and the Input shows the
  `length.exceeded` finding text `recordDetail.findings.overLength` plus
  `recordDetail.edit.overLengthNote`. The value **can be saved; the finding stays**. Nothing is cut,
  in the Input, on save or after reload (a 71-character `StrtNm` saves and shows in full).
- **Charset**: characters outside the pack's character set show `recordDetail.edit.charset` while
  typing, listing the characters; never replaced silently. The value can still be saved.
- **Mandatory empty**: an empty `TwnNm` or `Ctry` (hybrid) shows `recordDetail.findings.mandatoryEmpty`;
  saving is still allowed (it stays a finding).
- **Leave empty** = clear the Input (the row's "Leave empty" button, accessible name
  `recordDetail.edit.leaveEmptyLabel`, or delete the text). An empty Input is omitted from the edit.
- **Save**: `Ctrl+Enter` (`Cmd+Enter` on macOS) or Save posts one `edit` decision with the full
  field list after the edit and `proposalVersion` = the record's version. Plain `Enter` in an Input
  does nothing (it never saves). With no change, Save says `recordDetail.edit.unchanged` in the live
  region and sends nothing. While saving, Save shows `recordDetail.edit.saving` and inputs are
  read only. On success: edit mode ends, the changed rows become `human` with
  `recordDetail.reason.human`, the history gains a row, Toast and live region say
  `recordDetail.edit.saved`, focus returns to the Edit button.
- **Cancel**: `Esc` or Cancel ends edit mode and restores every value; live region
  `recordDetail.live.editCancelled`; focus returns to the Edit button.
- **Leaving with unsaved changes** (`[`, `]`, `b`, back link, previous / next): Dialog
  `recordDetail.discardDialog.*`; Cancel keeps the person in edit mode.
- **Decided records** (`approved`, `edited`, `unknown`): Edit is `aria-disabled` with the tooltip
  and visible note `recordDetail.edit.decidedNote`; `e` says it in the live region. Reopen first.

## States

### Empty

The record has a proposal with no fields (nothing in the input could be placed without guessing):
every field shows "Left empty" with the reason `recordDetail.reason.emptyNothing`, the StatusBadge
is `review`, and an inline EmptyState above the table says `recordDetail.empty.title` /
`recordDetail.empty.body` with actions Edit and Mark unknown.

### Loading

Header from the review grid's cache renders at once; the ruler and fields table show Skeleton rows
captioned `recordDetail.loading.proposal`. If the record has no proposal yet (status `pending` or
`proposed` without fields), an inline panel says `recordDetail.loading.structuring` /
`recordDetail.loading.structuringBody` with a "Check again" button that refetches (live progress is
Later).

### Error

- **Load fails** (5xx, network): ErrorState `recordDetail.error.loadTitle`, the problem detail (or
  `components.errorState.fallbackDetail`), trace id, and `components.errorState.retry`; "Back to
  review" stays.
- **Not found (404)**: `recordDetail.error.notFoundTitle` / `recordDetail.error.notFoundBody`, with
  "Back to review" and "Back to batches". **Gone (410)**: `recordDetail.error.gone`, same links.
- **Save fails** (5xx, network, 400): edit mode stays, every Input keeps its typed value, an error
  strip above the Save button says `recordDetail.edit.saveError` with the problem detail and
  `components.errorState.retry` (sends the same edit again). Offline: `components.errorState.offline`.
- **Conflict (409 `version_conflict`)**: the page refetches the record and shows a `warning` panel
  in place of the edit strip, focused on its heading:
  - heading `recordDetail.conflict.title`; line `recordDetail.error.conflict` (actor and time of
    the latest decision; if the change was not a decision, only `recordDetail.conflict.now`) and
    `recordDetail.conflict.now`;
  - a table (caption `recordDetail.conflict.caption`) with one row per field the person changed:
    Field, **Your edit** (`recordDetail.conflict.yours`), **Latest version**
    (`recordDetail.conflict.latest`); an empty side shows "Left empty";
  - `recordDetail.error.loadLatest` (secondary): discards the edit, shows the latest version in view
    mode; `recordDetail.error.keepEdit` (primary): re-applies the changed fields on the latest
    version and stays in edit mode, so the person reviews and saves again
    (`recordDetail.conflict.keepNote`). If the latest version is decided, "Keep my edit" is not
    offered (Reopen first, `recordDetail.edit.decidedNote`).
- **Not possible in the current state (409 `illegal_transition`)**, for any action (for example
  someone decided it meanwhile): `warning` panel `recordDetail.conflict.stateTitle` /
  `recordDetail.conflict.stateBody` with `recordDetail.error.loadLatest`.
- **Batch closed (409 `batch_not_in_review`)**: error Toast `reviewQueue.error.batchClosed`.
- **Four-eyes (403 `four_eyes`)**: error Toast `reviewQueue.actions.fourEyes`; Approve becomes
  `aria-disabled` with that sentence as its tooltip for this batch in this session.

### Partial

- Some fields have values and some are empty: the normal case. Empty mandatory fields (`TwnNm`,
  `Ctry` in hybrid) carry a `fail` finding; empty optional fields are `empty` with a reason and no
  finding.
- Some values need individual approval (`dataset`, `inferred`, `external`): those rows show their
  dashed chip with `components.provenanceChip.needsApproval`. Approve opens
  `recordDetail.approveDialog.*`, listing each such value (field, value, provenance label); the
  person confirms that approving the record approves them.

### Success

After Approve: StatusBadge becomes `approved`, the history gains a row (`recordDetail.history.approved`),
a Toast `recordDetail.success.approved` with "Next record" (focus moves to the button), and the
action bar shows Reopen. After Mark unknown: `recordDetail.success.markedUnknown`. After Reopen:
`recordDetail.success.reopened`, Edit and Approve return. After an edit: see Edit mode.

## Interactions

- Focus or hover a field row: its source span lights up in the ruler; focus a span in the ruler
  (each used span is a focusable button): its field row is highlighted and scrolled into view.
- Edit: see [Edit mode](#edit-mode).
- Approve: one record-level `approve`; with values that need individual approval, the confirm
  dialog first.
- Mark unknown (`u` or the button): Dialog `recordDetail.unknownDialog.*`. Confirm / Cancel.
- Reopen: Dialog `recordDetail.reopenDialog.*`, then the record returns to review; history records
  the reopen.
- Previous / next (`[` / `]` or the buttons) walk the grid's list for the same `status`, `country`,
  `ruleId` and `sort` (read from the search params, paged by cursor) and keep those params in the
  URL.
- Back to review (`b` or the link) goes to `/w/:workspaceId/batches/:batchId/review` with the same
  params and focuses the same row; if the row has left the filter (for example now approved), focus
  goes to the row now at its position.

## Keyboard map

Single-key shortcuts never fire inside an Input or dialog.

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Move through header, ruler spans, field rows, actions; in edit mode through the inputs | Page |
| `j` / `k` | Next / previous field row | Fields table, view mode |
| `[` / `]` | Previous / next record in the current grid filter | Page, not in inputs |
| `e` | Edit the whole record (every editable field becomes an Input) | Page, not in inputs |
| `Ctrl+Enter` (`Cmd+Enter`) | Save the edit (one decision for the whole record) | Edit mode, including inputs |
| `Enter` (in an Input) | Nothing; never saves | Field Input |
| `Esc` | Cancel edit mode and restore the values | Edit mode |
| `a` | Approve the record (opens the confirm when values need individual approval) | Page, not in inputs |
| `u` | Mark the record unknown (opens the confirm dialog) | Page, not in inputs |
| `b` | Back to review, focus on the same row | Page, not in inputs |
| `Enter` | Open the provenance popover of the focused chip | ProvenanceChip |
| `Esc` | Close popover or dialog | Popover, dialog |
| `?` | Show all shortcuts | Global |

## Copy

Shared keys used here and not repeated: `reviewQueue.element.*` (field labels), `provenance.*.label`
and `.description`, `components.provenanceChip.*`, `status.fail.label`, `status.warning.label`,
`healthReport.topRules.severityStrip`, `attributions.licence.ccBy4`, `components.errorState.*`,
`reviewQueue.error.batchClosed`, `reviewQueue.actions.fourEyes`.

| Key | en |
|---|---|
| `recordDetail.header.back` | Back to review |
| `recordDetail.header.scope` | Checked against {{pack}} · {{form}} form |
| `recordDetail.header.partyRole` | Party role: {{role}} |
| `recordDetail.header.previous` | Previous record |
| `recordDetail.header.next` | Next record |
| `recordDetail.header.noPrevious` | No previous record in this filter |
| `recordDetail.header.noNext` | No next record in this filter |
| `recordDetail.header.recordNav` | Records in this filter |
| `recordDetail.header.unnamed` | Party without a name |
| `recordDetail.ruler.title` | Original lines |
| `recordDetail.ruler.label` | Original lines, 4 lines of up to 35 characters |
| `recordDetail.ruler.scrollable` | Original lines, scrollable |
| `recordDetail.ruler.line` | Line {{n}} |
| `recordDetail.ruler.length` | {{used}} / 35 |
| `recordDetail.ruler.spanButton` | "{{span}}", used for {{field}} |
| `recordDetail.ruler.notUsed` | Not used: {{text}} |
| `recordDetail.ruler.allUsed` | Every part of the input is used. |
| `recordDetail.fields.title` | Proposed fields |
| `recordDetail.fields.caption` | Fields for {{form}} form in {{version}}, with provenance and reason |
| `recordDetail.fields.captionNoVersion` | Fields for {{form}} form, with provenance and reason |
| `recordDetail.fields.field` | Field |
| `recordDetail.fields.value` | Value |
| `recordDetail.fields.provenance` | Provenance |
| `recordDetail.fields.reason` | Reason |
| `recordDetail.fields.length` | Length |
| `recordDetail.fields.action` | Action |
| `recordDetail.fields.leftEmpty` | Left empty |
| `recordDetail.fields.lengthValue` | {{used}} / {{max}} |
| `recordDetail.actor.you` | you |
| `recordDetail.actor.reviewer` | a reviewer |
| `recordDetail.actor.token` | an API token |
| `recordDetail.reason.span` | Copied from line {{line}}, characters {{start}} to {{end}}. |
| `recordDetail.reason.spanLlm` | Labelled by the LLM, located in your input: line {{line}}, characters {{start}} to {{end}}. |
| `recordDetail.reason.transform` | {{transform}}, v{{version}}, applied to "{{span}}". |
| `recordDetail.reason.dataset` | Only match for "{{span}}" in {{dataset}}, record {{recordKey}} ({{licence}}). Needs your approval. |
| `recordDetail.reason.inferred` | Inferred from {{evidence}} by {{rule}}. Needs your approval. |
| `recordDetail.reason.human` | Entered by {{name}} at {{time}}; was "{{before}}". |
| `recordDetail.reason.humanNew` | Entered by {{name}} at {{time}}. |
| `recordDetail.reason.external` | Sent by {{name}} at {{time}}. Needs a reviewer's approval. |
| `recordDetail.reason.approvedBy` | Approved by {{name}}. |
| `recordDetail.reason.emptyNotFound` | Not found in the input; not guessed. |
| `recordDetail.reason.emptyNoSpan` | No part of the input is a {{fieldLabel}}, so nothing was guessed. |
| `recordDetail.reason.emptyAmbiguous` | "{{span}}" could be a {{first}} or a {{second}}, so it was not placed. |
| `recordDetail.reason.emptyDatasetNotUnique` | {{dataset}} has {{count}} matches for "{{span}}", so none was used. |
| `recordDetail.reason.emptyNoTransform` | No listed transform turns "{{span}}" into the pack's character set, so it was left for you. |
| `recordDetail.reason.emptyNoElement` | {{version}} has no element for this. Where the pack allows, it goes to an address line. |
| `recordDetail.reason.emptyByPerson` | Left empty by {{name}}. |
| `recordDetail.reason.emptyNothing` | Nothing in the input could be placed in this field. |
| `recordDetail.transformName.nfc` | Unicode NFC normalisation |
| `recordDetail.transformName.whitespaceCollapse` | Whitespace collapse |
| `recordDetail.transformName.caseUpper` | Upper case |
| `recordDetail.transformName.countryAlias` | Country name to ISO code |
| `recordDetail.transformName.iso9Cyrillic` | ISO 9 Cyrillic |
| `recordDetail.transformName.latinAscii` | Latin to ASCII |
| `recordDetail.transformName.postcodeFormat` | {{country}} postcode format |
| `recordDetail.datasetName.geonamesPostal` | GeoNames postal codes |
| `recordDetail.datasetName.chromiumI18n` | chromium-i18n address data |
| `recordDetail.datasetName.japanPostRoman` | Japan Post postcodes, romanised |
| `recordDetail.datasetName.japanPostKana` | Japan Post postcodes |
| `recordDetail.licence.japanPost` | Japan Post terms |
| `recordDetail.provenance.evidence` | Evidence |
| `recordDetail.provenance.offsets` | Line {{line}}, characters {{start}} to {{end}} |
| `recordDetail.provenance.transformId` | Transform {{transform}} version {{version}} |
| `recordDetail.provenance.datasetSource` | {{dataset}}, {{licence}} |
| `recordDetail.provenance.recordKey` | Record {{recordKey}} |
| `recordDetail.provenance.rule` | Rule {{rule}} |
| `recordDetail.provenance.actorTime` | By {{name}} at {{time}} |
| `recordDetail.provenance.llm` | LLM-labelled |
| `recordDetail.provenance.attributionsLink` | Sources and licences |
| `recordDetail.findings.title` | Findings |
| `recordDetail.findings.checkedAgainst` | Checked against {{pack}} |
| `recordDetail.findings.none` | No findings. This record meets every rule in {{pack}}. |
| `recordDetail.findings.rule` | Rule {{ruleId}} |
| `recordDetail.findings.element` | Concerns {{element}} |
| `recordDetail.findings.toPass` | To pass: {{fix}} |
| `recordDetail.findings.overLength` | {{used}} characters; {{element}} allows {{max}}. Nothing was cut. |
| `recordDetail.findings.charset` | "{{char}}" is not in the pack's character set; the transform {{transform}} would write "{{replacement}}". |
| `recordDetail.findings.mandatoryEmpty` | {{element}} is required in {{form}} form. |
| `recordDetail.xml.title` | XML preview |
| `recordDetail.xml.show` | Show XML preview |
| `recordDetail.xml.hide` | Hide XML preview |
| `recordDetail.xml.before` | Before |
| `recordDetail.xml.after` | After |
| `recordDetail.history.title` | History |
| `recordDetail.history.none` | No decisions yet. |
| `recordDetail.history.approved` | Approved by {{name}} at {{time}} |
| `recordDetail.history.edited` | Edited by {{name}} at {{time}}: {{elements}} |
| `recordDetail.history.unknown` | Marked unknown by {{name}} at {{time}} |
| `recordDetail.history.reopened` | Reopened by {{name}} at {{time}} |
| `recordDetail.history.linked` | Linked to payment-file party {{party}} by {{method}} |
| `recordDetail.history.proposed` | Proposal {{version}} built at {{time}} with {{pack}} |
| `recordDetail.actions.approve` | Approve |
| `recordDetail.actions.approveBlocked` | Approve record ({{count}} values need your approval first) |
| `recordDetail.actions.approveValue` | Approve this value |
| `recordDetail.actions.edit` | Edit |
| `recordDetail.actions.save` | Save |
| `recordDetail.actions.cancel` | Cancel |
| `recordDetail.actions.leaveEmpty` | Leave empty |
| `recordDetail.actions.markUnknown` | Mark unknown |
| `recordDetail.actions.reopen` | Reopen |
| `recordDetail.actions.more` | More actions |
| `recordDetail.edit.title` | Editing this record |
| `recordDetail.edit.hint` | Change any field, then save once. Ctrl+Enter saves. Esc cancels and restores the values. |
| `recordDetail.edit.counterLabel` | {{used}} of {{max}} characters |
| `recordDetail.edit.overLengthNote` | You can save it in full; the finding stays. |
| `recordDetail.edit.charset` | Not in the character set of {{pack}}: {{chars}}. You can save it; the finding stays. |
| `recordDetail.edit.leaveEmptyLabel` | Leave empty: {{field}} |
| `recordDetail.edit.absentOverflow` | {{version}} has no {{elements}}. Put such text in an address line: {{pack}} allows it in the {{form}} form. |
| `recordDetail.edit.absentNoOverflow` | {{version}} has no {{elements}}, and {{pack}} allows no address lines in the {{form}} form, so they are not offered. |
| `recordDetail.edit.unchanged` | Nothing changed, so nothing was saved. |
| `recordDetail.edit.saving` | Saving |
| `recordDetail.edit.saved` | Saved. The record is now {{status}}. |
| `recordDetail.edit.saveError` | Could not save: {{detail}} Your values are kept. |
| `recordDetail.edit.decidedNote` | This record is decided ({{status}}). Reopen it to edit. |
| `recordDetail.live.editOn` | Editing {{count}} fields. Ctrl+Enter saves, Escape cancels. |
| `recordDetail.live.editCancelled` | Edit cancelled. Values restored. |
| `recordDetail.discardDialog.title` | Discard your edit? |
| `recordDetail.discardDialog.body` | The values you typed are not saved. |
| `recordDetail.discardDialog.confirm` | Discard edit |
| `recordDetail.conflict.title` | This record changed since you opened it |
| `recordDetail.conflict.now` | It is now {{status}}, version {{version}}. |
| `recordDetail.conflict.caption` | Your edit and the latest version, for each field you changed |
| `recordDetail.conflict.yours` | Your edit |
| `recordDetail.conflict.latest` | Latest version |
| `recordDetail.conflict.keepNote` | Keep my edit puts your changed fields on the latest version. Review them, then save again. |
| `recordDetail.conflict.stateTitle` | This is not possible now |
| `recordDetail.conflict.stateBody` | The record is {{status}} now, so nothing was changed. Load the latest version to see it. |
| `recordDetail.approveDialog.title` | Approve this record? |
| `recordDetail.approveDialog.body` | {{count}} values are not copied from the input. Approving the record approves them too. |
| `recordDetail.approveDialog.item` | {{field}}: {{value}} ({{kind}}) |
| `recordDetail.approveDialog.confirm` | Approve record |
| `recordDetail.unknownDialog.title` | Mark this record unknown? |
| `recordDetail.unknownDialog.body` | Its original address is kept in exports and listed in the audit report. |
| `recordDetail.unknownDialog.confirm` | Mark unknown |
| `recordDetail.reopenDialog.title` | Reopen this record? |
| `recordDetail.reopenDialog.body` | It goes back to review. The earlier decision stays in the history. |
| `recordDetail.reopenDialog.confirm` | Reopen |
| `recordDetail.link.title` | This party matches {{count}} records in the list |
| `recordDetail.link.candidate` | {{name}} · account ending {{suffix}} · {{country}} |
| `recordDetail.link.choose` | Link this record |
| `recordDetail.link.none` | None of these |
| `recordDetail.empty.title` | No proposal for this record |
| `recordDetail.empty.body` | 4x35 found nothing it could place without guessing. Edit the fields from the original lines, or mark the record unknown. |
| `recordDetail.loading.proposal` | Loading proposal and evidence |
| `recordDetail.loading.structuring` | Structuring this record |
| `recordDetail.loading.structuringBody` | Its proposal is not ready yet. This page does not update by itself yet. |
| `recordDetail.loading.checkAgain` | Check again |
| `recordDetail.error.loadTitle` | Could not load this record |
| `recordDetail.error.notFoundTitle` | Record not found |
| `recordDetail.error.notFoundBody` | There is no such record in this workspace. Check the link, or go back to the review. |
| `recordDetail.error.gone` | This record is no longer available. Uploads are deleted after 30 days. |
| `recordDetail.error.backToBatches` | Back to batches |
| `recordDetail.error.conflict` | This record was changed by {{name}} at {{time}}. |
| `recordDetail.error.loadLatest` | Load the latest version |
| `recordDetail.error.keepEdit` | Keep my edit |
| `recordDetail.success.approved` | Approved. Next record? |
| `recordDetail.success.nextRecord` | Next record |
| `recordDetail.success.markedUnknown` | Marked unknown. The original address is kept. |
| `recordDetail.success.reopened` | Reopened. The record is back in review. |

## Accessibility

- Reading order: header, original lines, fields, findings, history, actions. At 1440 the sticky
  left column comes first in the DOM, matching the visual order.
- The fields table has a caption, `scope` headers and one row per element; the Reason column is
  real text, never only a tooltip, so a screen reader hears value, provenance and reason in one row.
  A row's accessible summary: "Town, TwnNm: Shibuya-ku. Dataset match: only match for postcode
  150-0001 in Japan Post postcodes. Needs individual approval."
- An empty field reads "Left empty" plus its reason; it is never silent and never a blank cell.
- Span highlight is mirrored: field to span and span to field, by focus as well as hover; the
  highlight is fill plus underline, and the span button's name says which field uses it.
- Values, inputs and original lines carry `dir="auto"`; `lang` is set when the script is known (for
  example `ja` for Japanese lines) so screen readers choose the right voice.
- Edit mode: each Input is labelled by its field label and element; `aria-describedby` points at
  the counter text and any finding under it; over-length and charset messages are announced once
  when they first appear (polite), not on every keystroke; `aria-invalid` is set while a finding
  shows, but the Input is never blocked. The hint states `Ctrl+Enter` and `Esc` in visible text.
- Conflict and state panels take focus on their heading (`tabindex="-1"`); the conflict table has a
  caption and `scope` headers.
- `[` and `]` need AltGr on some layouts; the previous / next buttons are always the alternative.
- On close or back, focus returns to the same grid row (or the row now at its position).
- The ruler's horizontal scroll at 375 is a focusable region with `role="region"` and a label;
  everything else reflows at 320px.
- Dialogs trap focus and return it to the trigger; Toast actions are reachable by keyboard.
- Targets: 44px at 375 and 768; 24px minimum at 1440, including span buttons (padded hit area).
