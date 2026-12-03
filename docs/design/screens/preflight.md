# Pre-flight

Serves first: **treasury analyst or ERP admin** and **small-bank ops**; the **payroll specialist**
before handing back a payroll file; the **judge** sees it for 20 seconds in the storyboard (1:35 to
1:55: red to green). Route: `/batches/:id/preflight`.

## Purpose

Check a payment file (pain.001 .03, .09, .12 or MT101), transaction by transaction, against one
pack version, link its parties to approved master-list addresses, and show each transaction move
from `fail` to `pass` as approved addresses are applied. Every result says "checked against
`<pack>@<version>`"; nothing here promises a bank outcome.

## Layout

1. **Header**: `h1` "Pre-flight", file name, message version, and the scope line "Checked against
   `{{pack}}` (source retrieved {{date}})" with the source popover.
2. **Before / after summary**: two columns of counts, "Before: as uploaded" and "After: with
   approved addresses", each a row of StatusBadges with counts (Pass, Warning, Fail, Needs review).
   Between them a plain arrow and the change line: "{{fixed}} transactions moved from fail to pass."
3. **Link panel**: how parties were linked to the master list (ADR 0022): "Linked by IBAN or
   account and name: {{matched}} · Ambiguous: {{ambiguous}} · No match: {{none}}", each count a
   link to its filtered rows. Ambiguous and unmatched parties go to review; only approved or edited
   records are applied.
4. **Transactions grid** (virtualised for large files): one row per transaction. Columns: Before
   (StatusBadge), After (StatusBadge), End-to-end id (mono), Party (debtor or creditor, name with
   `dir="auto"`), Country, Amount and currency (tabular, right aligned), Link (Matched, Ambiguous,
   No match, as text with an icon), Findings (count and top finding).
5. **Transaction drawer**: opens for the focused row: the `PstlAdr` before and after in mono (only
   that range changes; the rest of the file's bytes are untouched), each finding with its rule and
   element, the linked master record with a link to its record detail.
6. **Action bar**: "Run pre-flight again" (secondary) and "Go to export" (primary).

### 375

Header wraps; the before / after summary stacks (Before above After) with the change line between.
The grid becomes cards: end-to-end id, party, amount on line 2, then "Fail → Pass" as two badges
with an arrow, then link status. A card opens the drawer as a full screen. The action bar is at the
end of the list, full width.

### 768

Grid with columns Before, After, End-to-end id, Party, Findings; amount, country and link move to a
second line in each row. The drawer is a bottom sheet.

### 1440

Summary and link panel side by side above the grid; the grid takes the full width; the drawer
docks on the right (440px) without covering the Before and After columns.

## Components

StatusBadge (before, after, counts), Table in grid mode (virtualised), drawer (Dialog in
non-modal side variant at 1440, modal sheet at 375 and 768), ProgressPanel, Tooltip, pack source
popover, Button, Toast, EmptyState, ErrorState, Skeleton.

## States

### Empty

- The batch is a master list with no payment file linked: EmptyState "No payment file to
  pre-flight", body "Upload a pain.001 or MT101 file. Its parties are linked to this list by IBAN or
  account and name.", action "Upload a payment file".
- The payment file has no transactions with addresses: EmptyState "No addresses in this payment
  file", body "There is nothing to check. Nothing was changed."

### Loading

ProgressPanel above the grid: "Pre-flighting {{file}} against {{pack}}", "Step 2 of 3: applying
approved addresses", "{{done}} of {{total}} transactions", "Updated 2 seconds ago", polling every
2 s. Rows already checked render immediately with their Before badge and the After badge `running`
until their result arrives. Before the first rows arrive, 10 Skeleton rows with the caption
"Checking transactions". While the screen's own data loads (before any run is known), the same 10
Skeleton rows with the caption "Loading pre-flight runs" (M3-10: a skeleton always has a label).

### Error

- The run fails: ErrorState with the stored reason, trace id, and "Run pre-flight again" (the job is
  idempotent by batch, pack, step and chunk).
- The file cannot be read as the declared message version: "This file does not match the
  pain.001.001.{{version}} schema at line {{line}}: {{detail}}." with the XSD finding; no
  transaction results are shown as pass.
- The pack version is no longer available: "{{pack}} is not available. Choose another pack
  version." with a pack Select.

### Partial

- Some transactions still fail after applying addresses: they stay `fail` in After with the
  finding; the summary line says "{{remaining}} transactions still fail. Each one lists the rule."
  and the grid is sorted failing first.
- Ambiguous or unmatched links: rows show "Ambiguous" or "No match" in the Link column with the
  `review` badge in After and "Resolve in review" linking to the queue filtered to those parties.
- Records not yet approved: their transactions keep the original address; After equals Before with
  the note "Address not approved yet".

### Success

Every transaction meets the pack: the After column is all `pass` (or `warning` with notes), the
summary says "All {{total}} transactions meet the rules in {{pack}}." with the scope line beneath,
and "Go to export" is primary and focused-next in tab order. The red to green change animates per
badge (200ms cross-fade, none under reduced motion) as results arrive, and a polite announcement
summarises once at the end: "{{fixed}} transactions moved from fail to pass. {{remaining}} still
fail."

## Interactions

- Running starts automatically when the person arrives with new approvals since the last run;
  otherwise the last run (immutable, with its time) is shown with "Run pre-flight again".
- Sort: failing After first (default), then by end-to-end id, party, amount.
- Filter chips above the grid: Still failing, Fixed, Needs review, All.
- Row focus opens the drawer content on the side (1440) without moving focus; `Enter` moves focus
  into the drawer.
- Before / after XML in the drawer highlights only changed characters (fill plus underline).
- "Go to export" goes to the export screen with this run selected.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `j` / `Arrow Down` | Next transaction | Grid |
| `k` / `Arrow Up` | Previous transaction | Grid |
| `Enter` | Move focus into the transaction drawer | Grid |
| `Esc` | Close the drawer, focus returns to the row | Drawer |
| `o` | Open the linked master record | Grid, drawer |
| `1` / `2` / `3` / `4` | Filter: Still failing / Fixed / Needs review / All | Grid |
| `Home` / `End` | First / last transaction | Grid |
| `r` | Run pre-flight again | Page, not in inputs |
| `x` | Go to export | Page, not in inputs |
| `?` | Show all shortcuts | Global |

## M2-21 additions

Added for ticket M2-21 (issue #43) from what the built API returns. Where this section and the
sections above disagree, this section wins; the superseded lines are listed in A0. Copy keys are in
the Copy table below (rows after `preflight.success.announce`).

### A0. What this section supersedes

- **Route**: `/w/:workspaceId/batches/:batchId/preflight` (workspace-scoped, same shape as the links
  screen), not `/batches/:id/preflight`.
- **No auto-start.** A run starts only when the person picks a pack and presses "Run pre-flight"
  (POST). The Interactions line "Running starts automatically…" no longer applies. Every run,
  including a re-run with the same pack, is a new immutable run; the screen shows the newest one with
  its time (`preflight.summary.lastRun`).
- **Message versions**: pre-flight covers pain.001.001.03, .09 and .12 only. MT101 is not offered in
  this version (A7). `preflight.empty.noFileBody` is replaced by `preflight.empty.masterListBody`.
- **Loading step line**: "Step 2 of 3: applying approved addresses" is dropped; the job is chunked and
  has no fixed step count (A6).
- **Link column labels**: the three labels Matched / Ambiguous / No match become the seven link
  states in A5 (`preflight.linkState.*`). The link panel counts keep `preflight.link.summary`.
- **Errors**: the reason-coded ErrorStates in A7 replace `preflight.error.schema` and
  `preflight.error.packGone` for failed jobs. `preflight.error.schema` is no longer shown (the API
  reports an unreadable file as `preflight.file_unreadable`, without a line number).

### A1. Status mapping and the amber line

| API value | Badge | Meaning |
|---|---|---|
| `red` | StatusBadge `fail` "Fail" | At least one Reject finding |
| `amber` | StatusBadge `warning` "Warning" | Only Strip or Warning findings |
| `green` | StatusBadge `pass` "Pass" | No findings |

- `beforeStatus` fills the Before column, `status` the After column. Nothing else changes these
  badges.
- **Needs review** is a second, separate StatusBadge `review` in the After cell (and its count in the
  After summary) when at least one party of the transaction is `ambiguous`, `none` or
  `not_approved`. It never replaces the Pass / Warning / Fail badge.
- The amber explanation sits once under the summary band as muted text, and is the Warning badge's
  tooltip `description` on this screen: `preflight.summary.amberHelp` "Warning: only strip or warn
  findings. No finding rejects the transaction."

### A2. Pack picker and "Run pre-flight" (run panel)

**Placement.** A run panel directly under the header `h1` and file facts, above the summary band.
It holds the Select (label `preflight.pack.label`), the chosen pack's source line beneath it, and
the run button.

- 1440: one row; Select 360px wide, button beside it, source line under the Select.
- 768: one row; Select fills the space left of the button.
- 375: stacked; Select full width, source line, then the button full width (44px).

**File facts** (header, muted, one line, wraps at 375): `preflight.file.facts` "{{file}} ·
{{version}} · Transactions: {{count}}". The version is mono.

**Select.** Radix Select; options come from the API only: packs that declare the file's message
version, latest version of each. Each option has two lines:
- line 1: pack title (`preflight.pack.option`);
- line 2, muted: `preflight.pack.optionDetail` "{{packRef}} · {{sourceTitle}}, retrieved {{date}}",
  with `{{packRef}}` (`<id>@<version>`) in mono.
- Placeholder `preflight.pack.placeholder` "Choose a rule pack". With exactly one pack, it is
  preselected; with several, none is (the person picks; there is no default bank).
- Hint under the label: `preflight.pack.hint` "Only packs for {{version}} are listed."
- No pack declares the version: Select disabled, text `preflight.pack.none` "No rule pack covers
  {{version}} yet, so this file cannot be pre-flighted." The run button is `aria-disabled` with the
  same text as its tooltip.

**Source line** (under the Select, for the chosen pack): `preflight.pack.source` "Source:
{{sourceTitle}}, retrieved {{date}}". `{{sourceTitle}}` links to the source URL in a new tab, with
an external-link icon and the visually hidden suffix `preflight.pack.newTab` "(opens in a new tab)".
The date is the local date; the full timestamp and time zone are in its tooltip. This is the pack's
first listed source; the header source popover (existing) lists them all after a run.

**Run button.**
- No run yet: primary, `preflight.actions.run` "Run pre-flight".
- A run exists: secondary, `preflight.actions.runAgain` "Run pre-flight again" (existing); "Go to
  export" stays the primary in the action bar.
- No pack chosen: `aria-disabled="true"`, tooltip `preflight.actions.runNeedsPack` "Choose a rule pack
  first." Pressing it moves focus to the Select.
- While the POST is in flight: loading state, label `preflight.actions.starting` "Starting".
- POST fails: compact ErrorState under the run panel, with trace id. A job already queued for this
  file is not an error: the screen attaches to it, shows the ProgressPanel and the polite note
  `preflight.actions.alreadyRunning` "A pre-flight of this file is already running. Showing its
  progress."

**Scope line** (header, under the file facts):
- Before any run: `preflight.header.scopeIdle` "Pick a rule pack to check this file against. Your
  uploaded file is not changed."
- During a run: `preflight.header.scopeRunning` "Checking against {{packRef}}".
- After a run: the existing `preflight.header.scope` "Checked against {{pack}} (source retrieved
  {{date}})", where `{{pack}}` is the run's `<id>@<version>` in mono, followed by
  `preflight.summary.lastRun`. It names the shown run's pack even if the Select now holds another
  pack; the results only change after a new run.

**Idle state (no run yet).** In place of the summary band and grid: EmptyState (left-aligned, 24px
step icon):
- title `preflight.idle.title` "No pre-flight yet"
- body `preflight.idle.body` "Choose a rule pack and run pre-flight. Each transaction is checked
  twice: as uploaded, and with the approved addresses from your master list."
- no button of its own (the run panel above holds the action; no duplicate primary). The link panel
  (A5) still shows, so a person can link first.

**Keyboard and a11y.** Tab order: Select, source link, run button. The Select's accessible
description is the hint; each option's accessible name is both lines. After the run starts, focus
stays on the button (now loading, then "Run pre-flight again"); the ProgressPanel announces politely.

### A3. Signature notice

Shown when `signed` is true, in every state (idle, running, done), directly under the run panel and
above the summary. An inline notice block, not a Toast and not dismissable: 1px
`--status-warning-border`, `--status-warning-bg`, the warning status icon (decorative,
`aria-hidden`) and text in `--color-text`.

- lead (bold): `preflight.signature.title` "This file is signed"
- body: `preflight.signature.body` "It carries an XML signature. Applying approved addresses changes
  its bytes, so the signature will no longer be valid. Sign the corrected file again before you send
  it."

A plain region (static content, no live role) with `aria-labelledby` on the lead. Full width at
every breakpoint.

### A4. Run-level schema check line and the .12 note

**Placement.** One line at the bottom of the After column of the summary band (375: under the After
counts), so it reads as part of "after". It checks the corrected file built in memory against the
ISO 20022 schema for its version; it is not a pack rule.

| `xsdStatus` | Badge | Copy |
|---|---|---|
| `valid` | `pass` | `preflight.xsd.passed` "Schema check of the corrected file: passed ({{version}})" |
| `invalid` | `fail` | `preflight.xsd.failed` "Schema check of the corrected file: problems: {{count}}" |
| `unavailable` | `empty` | `preflight.xsd.unavailable` "Schema check not run: the schema files are not available on this server." |
| `not_run` (.12) | `empty` | `preflight.xsd.notRun` "Schema check not run: no corrected file is built for pain.001.001.12." |

- **Failed**: below the line, a disclosure (native `details`/`summary`, 44px target at 375 and
  768): `preflight.xsd.show` "Show schema messages" / `preflight.xsd.hide` "Hide schema messages".
  Inside, an ordered list of the xmllint messages verbatim (`rules.run.xsd_error`, `params.detail`),
  mono, `dir="ltr"`, wrapped (no horizontal scroll at 375), at most 50 shown, then
  `preflight.xsd.more` "{{count}} more messages not shown." A failed schema check does not change the
  transaction badges; the two are separate facts.
- **.12 read-only note**, under the scope line, muted, with an info icon: `preflight.v12.note`
  "pain.001.001.12: the After column shows what would change. No corrected file is built, and export
  is not offered for this version." "Go to export" is `aria-disabled` with tooltip
  `preflight.actions.exportNot12` "Export is not offered for pain.001.001.12."
- Until the export screen exists (M2-22), "Go to export" is `aria-disabled` for every version with
  tooltip `preflight.actions.exportUnavailable` "Export of the corrected file is not available yet."

### A5. Link panel actions and link states

**No link run yet.** The link panel keeps its title and shows, instead of the counts:
- `preflight.link.noRunTitle` "Not linked to a master list yet"
- `preflight.link.noRunBody` "Without links, every party keeps its original address, so After
  equals Before. You can still run pre-flight."
- secondary Button (a link styled as a button) `preflight.link.linkAction` "Link to master list" to
  `/w/:workspaceId/batches/:batchId/links`.

**After a link run.** Under `preflight.link.summary`, up to two action links, each shown only when
its count is above zero:
- `preflight.link.resolveLinks` "Resolve links: {{count}}" (parties `ambiguous` or `none`) to the
  links screen of this payment file.
- `preflight.link.reviewRecords` "Review records: {{count}}" (parties `not_approved`) to the review
  queue of the linked master list, `/w/:workspaceId/batches/:masterBatchId/review`.
- then `preflight.link.rerunHint` "After you resolve or approve, run pre-flight again to see the
  change." (runs are immutable; nothing updates by itself).

Each is a real link (`a`), 44px at 375 and 768, with the count in its accessible name.

**Link states.** Column text is short (icon + text, never colour alone); the drawer sentence is per
party and is preceded by the role ("Debtor" / "Creditor", reusing the links screen's role labels).

Copy keys are camelCase (`not_approved` → `preflight.linkState.notApproved`, `not_applied` →
`notApplied`, `kept_original` → `keptOriginal`): the copy tables only take camelCase key segments.

| State | Icon tone | Column (`preflight.linkState.<state>`) | Drawer (`preflight.linkState.<state>Detail`) | Drawer action |
|---|---|---|---|---|
| `applied` | pass | Applied | The approved address from the list was applied. | Open the record |
| `not_approved` | review | Not approved yet | Linked to a list record that is not approved yet. The original address is kept. | Resolve in review (to the review queue) |
| `not_applied` | fail | Not applied | Linked to an approved record, but its address does not fit this file. The original address is kept and nothing was cut. The finding below says why. | Open the record |
| `ambiguous` | review | Several matches | Several list records match this party. The original address is kept until a person picks one. | Resolve links (to the links screen) |
| `none` | review | No match | No list record has this account and name. The original address is kept until a person confirms it. | Resolve links (to the links screen) |
| `kept_original` | empty | Original kept | A person chose to keep the original address. | none |
| `unlinked` | empty | Not linked | This party was not linked to a list, so the original address is kept. | Link to master list (only when the file has no link run) |

- A transaction has a debtor and one or more creditors. The Link cell shows the state that needs
  most attention, in this order: `not_applied`, `ambiguous`, `none`, `not_approved`, `unlinked`,
  `kept_original`, `applied`. When parties differ it adds `preflight.linkState.more` "+{{count}}"
  (muted). The row's accessible name (`{{link}}` in `preflight.grid.rowLabel`) reads every party as
  `preflight.linkState.partyLabel` "{{role}}: {{state}}", joined by ", ".
- Drawer action labels: `preflight.drawer.openRecord` (existing), `preflight.link.resolve`
  (existing, "Resolve in review"), `preflight.linkState.resolveLinks` "Resolve links",
  `preflight.link.linkAction` (above).
- Role words reuse the links screen's labels (`links.list.role*`); the two agent roles a pain.001
  can carry a `PstlAdr` for use `preflight.role.debtorAgent` and `preflight.role.creditorAgent`
  (added by the M2-21 build).
- `preflight.grid.notApprovedYet` stays as the After cell note when After equals Before because a
  record is not approved.

### A6. In progress

ProgressPanel above the grid (existing title `preflight.progress.title`):
- count: `preflight.progress.count` "{{done}} of {{total}} transactions" (native `progress` value
  from `transactionsDone` / `transactions`);
- step line, no step numbers:
  - `transactionsDone` is 0: `preflight.progress.queued` "Queued. Waiting for a worker."
  - otherwise: `preflight.progress.running` "Checking each transaction as uploaded and with approved
    addresses, in chunks"
- last updated: `preflight.progress.updated` "Updated {{time}}" (relative, refreshed every poll);
- stalled (no change for 30 s): `preflight.progress.stalled` "No progress for {{seconds}} seconds.
  Still checking."
- done: the panel gives way to the results; the polite summary is `preflight.success.announce`.

The chunk count is not shown (no "chunk 3 of 7"); only transactions are counted, because that is
what the person cares about.

### A7. Failed runs and files that cannot be pre-flighted

**Failed job.** ErrorState in place of the summary and grid (`role="alert"` only when it replaces
content after the person started the run). Each shows the trace id and the run time. No partial
results from a failed run are shown as Pass.

| Reason | Title | Detail | Primary action |
|---|---|---|---|
| `preflight.file_unreadable` | `preflight.error.unreadableTitle` "This file could not be read" | `preflight.error.unreadableBody` "It could not be read as a pain.001 payment file, so no transaction results are shown. Export it again from the source system and upload it." | `preflight.empty.uploadPayment` "Upload a payment file" (existing); secondary "Run pre-flight again" |
| `preflight.version_not_in_pack` | `preflight.error.versionTitle` "This pack does not cover this file" | `preflight.error.versionBody` "{{packRef}} does not list {{version}}. Choose another rule pack and run pre-flight again." | Focus moves to the pack Select; then "Run pre-flight" |
| any other code | `preflight.error.otherTitle` "Pre-flight stopped" | `preflight.error.otherBody` "Reason: {{reason}}. No results from this run are shown. Run pre-flight again; if it stops again, share the trace id." | "Run pre-flight again" |

**Not a pain.001 payment file** (EmptyState; the run panel is hidden):
- Master list: `preflight.empty.masterListTitle` "This is a master list, not a payment file", body
  `preflight.empty.masterListBody` "Pre-flight checks pain.001 payment files. Upload one, then link
  it to this list by IBAN or account and name.", action `preflight.empty.uploadPayment` (existing).
- MT101: `preflight.empty.mt101Title` "Pre-flight of MT101 is not offered in this version", body
  `preflight.empty.mt101Body` "Pre-flight checks pain.001.001.03, .09 and .12 files. You can still
  link this file's parties to a master list.", action `preflight.link.linkAction` (to the links
  screen).

### A8. Finding rows in the drawer

Under `preflight.drawer.findings` (existing) are two lists, `preflight.drawer.findingsBefore` "As
uploaded" and `preflight.drawer.findingsAfter` "With approved addresses", each a `ul`. An empty list
reads `preflight.drawer.noFindings` "No findings."

Each row:
- severity label with its icon (never colour alone): `preflight.severity.reject` "Reject" (fail
  icon and tokens), `preflight.severity.strip` "Strip" (warning), `preflight.severity.warn`
  "Warning" (warning);
- then the rule id in mono and the element in mono (`TwnNm`), joined with " · ";
- the message from its key (`rules.check.*`, `rules.placement.*`) on the next line.
- Row accessible name: `preflight.finding.label` "{{severity}}, rule {{ruleId}}, element
  {{element}}: {{message}}".
- Placement findings (`rules.placement.*`) get a muted line above the message,
  `preflight.finding.notApplied` "Not applied: the approved address was not used for this party.",
  so the reason the original address stayed sits next to its cause.
- Unknown message key: `preflight.finding.fallback` "Rule {{ruleId}} on {{element}}." (never an
  empty row).
- New rule-engine message (the API emits this key; it lives under `rules.*`, like the other
  placement messages, not under `preflight.*`, and like them it is kept in `en.json` by hand because
  the copy tables only take camelCase keys): `rules.placement.hybrid_town_country_missing` "A
  hybrid address needs TwnNm and Ctry; the approved record lacks one, so it was not applied. Nothing
  was guessed."

### A9. Keyboard additions

| Key | Action | Scope |
|---|---|---|
| `p` | Focus the pack Select | Page, not in inputs |
| `r` | Run pre-flight (or again); focuses the Select when no pack is chosen | Page, not in inputs |
| `l` | Open the links screen (when the link panel shows a links action) | Page, not in inputs |

Single-key shortcuts follow the existing rule: inactive in inputs, and they can be turned off
(WCAG 2.1.4). The `?` dialog lists the keyboard map with `preflight.shortcuts.*` (added by the M2-21
build; the title and the on/off toggle reuse `appShell.shortcuts.title` and `links.shortcuts.toggle*`),
and `preflight.help.line` sits under the grid.

## Copy

| Key | en |
|---|---|
| `preflight.header.title` | Pre-flight |
| `preflight.header.scope` | Checked against {{pack}} (source retrieved {{date}}) |
| `preflight.header.version` | Message version: {{version}} |
| `preflight.summary.before` | Before: as uploaded |
| `preflight.summary.after` | After: with approved addresses |
| `preflight.summary.change` | {{fixed}} transactions moved from fail to pass. |
| `preflight.summary.remaining` | {{remaining}} transactions still fail. Each one lists the rule. |
| `preflight.summary.allPass` | All {{total}} transactions meet the rules in {{pack}}. |
| `preflight.summary.lastRun` | Last run {{time}} |
| `preflight.link.title` | Links to the list |
| `preflight.link.summary` | Linked by IBAN or account and name: {{matched}} · Ambiguous: {{ambiguous}} · No match: {{none}} |
| `preflight.link.matched` | Matched |
| `preflight.link.ambiguous` | Ambiguous |
| `preflight.link.none` | No match |
| `preflight.link.onlyApproved` | Only approved or edited addresses are applied. |
| `preflight.link.resolve` | Resolve in review |
| `preflight.grid.label` | Transactions, {{total}} rows |
| `preflight.grid.before` | Before |
| `preflight.grid.after` | After |
| `preflight.grid.endToEndId` | End-to-end id |
| `preflight.grid.party` | Party |
| `preflight.grid.country` | Country |
| `preflight.grid.amount` | Amount |
| `preflight.grid.link` | Link |
| `preflight.grid.findings` | Findings |
| `preflight.grid.rowLabel` | Transaction {{index}} of {{total}}, {{endToEndId}}. Before: {{before}}. After: {{after}}. {{party}}, {{amount}}. Link: {{link}}. |
| `preflight.grid.notApprovedYet` | Address not approved yet |
| `preflight.filter.label` | Show |
| `preflight.filter.stillFailing` | Still failing |
| `preflight.filter.fixed` | Fixed |
| `preflight.filter.review` | Needs review |
| `preflight.filter.all` | All |
| `preflight.drawer.title` | Transaction {{endToEndId}} |
| `preflight.drawer.before` | Address before |
| `preflight.drawer.after` | Address after |
| `preflight.drawer.onlyRange` | Only this address block changes. The rest of the file is kept byte for byte. |
| `preflight.drawer.findings` | Findings in {{pack}} |
| `preflight.drawer.linkedRecord` | Linked list record |
| `preflight.drawer.openRecord` | Open the record |
| `preflight.drawer.close` | Close |
| `preflight.actions.runAgain` | Run pre-flight again |
| `preflight.actions.export` | Go to export |
| `preflight.progress.title` | Pre-flighting {{file}} against {{pack}} |
| `preflight.progress.checking` | Checking transactions |
| `preflight.progress.loading` | Loading pre-flight runs |
| `preflight.empty.noFileTitle` | No payment file to pre-flight |
| `preflight.empty.noFileBody` | Upload a pain.001 or MT101 file. Its parties are linked to this list by IBAN or account and name. |
| `preflight.empty.uploadPayment` | Upload a payment file |
| `preflight.empty.noAddressesTitle` | No addresses in this payment file |
| `preflight.empty.noAddressesBody` | There is nothing to check. Nothing was changed. |
| `preflight.error.schema` | This file does not match the pain.001.001.{{version}} schema at line {{line}}: {{detail}}. |
| `preflight.error.packGone` | {{pack}} is not available. Choose another pack version. |
| `preflight.success.announce` | {{fixed}} transactions moved from fail to pass. {{remaining}} still fail. |
| `preflight.file.facts` | {{file}} · {{version}} · Transactions: {{count}} |
| `preflight.header.scopeIdle` | Pick a rule pack to check this file against. Your uploaded file is not changed. |
| `preflight.header.scopeRunning` | Checking against {{packRef}} |
| `preflight.pack.label` | Rule pack |
| `preflight.pack.placeholder` | Choose a rule pack |
| `preflight.pack.hint` | Only packs for {{version}} are listed. |
| `preflight.pack.option` | {{title}} |
| `preflight.pack.optionDetail` | {{packRef}} · {{sourceTitle}}, retrieved {{date}} |
| `preflight.pack.source` | Source: {{sourceTitle}}, retrieved {{date}} |
| `preflight.pack.newTab` | (opens in a new tab) |
| `preflight.pack.none` | No rule pack covers {{version}} yet, so this file cannot be pre-flighted. |
| `preflight.actions.run` | Run pre-flight |
| `preflight.actions.runNeedsPack` | Choose a rule pack first. |
| `preflight.actions.starting` | Starting |
| `preflight.actions.alreadyRunning` | A pre-flight of this file is already running. Showing its progress. |
| `preflight.actions.exportUnavailable` | Export of the corrected file is not available yet. |
| `preflight.actions.exportNot12` | Export is not offered for pain.001.001.12. |
| `preflight.idle.title` | No pre-flight yet |
| `preflight.idle.body` | Choose a rule pack and run pre-flight. Each transaction is checked twice: as uploaded, and with the approved addresses from your master list. |
| `preflight.summary.amberHelp` | Warning: only strip or warn findings. No finding rejects the transaction. |
| `preflight.signature.title` | This file is signed |
| `preflight.signature.body` | It carries an XML signature. Applying approved addresses changes its bytes, so the signature will no longer be valid. Sign the corrected file again before you send it. |
| `preflight.xsd.passed` | Schema check of the corrected file: passed ({{version}}) |
| `preflight.xsd.failed` | Schema check of the corrected file: problems: {{count}} |
| `preflight.xsd.unavailable` | Schema check not run: the schema files are not available on this server. |
| `preflight.xsd.notRun` | Schema check not run: no corrected file is built for pain.001.001.12. |
| `preflight.xsd.show` | Show schema messages |
| `preflight.xsd.hide` | Hide schema messages |
| `preflight.xsd.more` | {{count}} more messages not shown. |
| `preflight.v12.note` | pain.001.001.12: the After column shows what would change. No corrected file is built, and export is not offered for this version. |
| `preflight.link.noRunTitle` | Not linked to a master list yet |
| `preflight.link.noRunBody` | Without links, every party keeps its original address, so After equals Before. You can still run pre-flight. |
| `preflight.link.linkAction` | Link to master list |
| `preflight.link.resolveLinks` | Resolve links: {{count}} |
| `preflight.link.reviewRecords` | Review records: {{count}} |
| `preflight.link.rerunHint` | After you resolve or approve, run pre-flight again to see the change. |
| `preflight.linkState.applied` | Applied |
| `preflight.linkState.appliedDetail` | The approved address from the list was applied. |
| `preflight.linkState.notApproved` | Not approved yet |
| `preflight.linkState.notApprovedDetail` | Linked to a list record that is not approved yet. The original address is kept. |
| `preflight.linkState.notApplied` | Not applied |
| `preflight.linkState.notAppliedDetail` | Linked to an approved record, but its address does not fit this file. The original address is kept and nothing was cut. The finding below says why. |
| `preflight.linkState.ambiguous` | Several matches |
| `preflight.linkState.ambiguousDetail` | Several list records match this party. The original address is kept until a person picks one. |
| `preflight.linkState.none` | No match |
| `preflight.linkState.noneDetail` | No list record has this account and name. The original address is kept until a person confirms it. |
| `preflight.linkState.keptOriginal` | Original kept |
| `preflight.linkState.keptOriginalDetail` | A person chose to keep the original address. |
| `preflight.linkState.unlinked` | Not linked |
| `preflight.linkState.unlinkedDetail` | This party was not linked to a list, so the original address is kept. |
| `preflight.linkState.more` | +{{count}} |
| `preflight.linkState.partyLabel` | {{role}}: {{state}} |
| `preflight.linkState.resolveLinks` | Resolve links |
| `preflight.progress.count` | {{done}} of {{total}} transactions |
| `preflight.progress.queued` | Queued. Waiting for a worker. |
| `preflight.progress.running` | Checking each transaction as uploaded and with approved addresses, in chunks |
| `preflight.progress.updated` | Updated {{time}} |
| `preflight.progress.stalled` | No progress for {{seconds}} seconds. Still checking. |
| `preflight.error.unreadableTitle` | This file could not be read |
| `preflight.error.unreadableBody` | It could not be read as a pain.001 payment file, so no transaction results are shown. Export it again from the source system and upload it. |
| `preflight.error.versionTitle` | This pack does not cover this file |
| `preflight.error.versionBody` | {{packRef}} does not list {{version}}. Choose another rule pack and run pre-flight again. |
| `preflight.error.otherTitle` | Pre-flight stopped |
| `preflight.error.otherBody` | Reason: {{reason}}. No results from this run are shown. Run pre-flight again; if it stops again, share the trace id. |
| `preflight.empty.masterListTitle` | This is a master list, not a payment file |
| `preflight.empty.masterListBody` | Pre-flight checks pain.001 payment files. Upload one, then link it to this list by IBAN or account and name. |
| `preflight.empty.mt101Title` | Pre-flight of MT101 is not offered in this version |
| `preflight.empty.mt101Body` | Pre-flight checks pain.001.001.03, .09 and .12 files. You can still link this file's parties to a master list. |
| `preflight.drawer.findingsBefore` | As uploaded |
| `preflight.drawer.findingsAfter` | With approved addresses |
| `preflight.drawer.noFindings` | No findings. |
| `preflight.severity.reject` | Reject |
| `preflight.severity.strip` | Strip |
| `preflight.severity.warn` | Warning |
| `preflight.finding.label` | {{severity}}, rule {{ruleId}}, element {{element}}: {{message}} |
| `preflight.finding.notApplied` | Not applied: the approved address was not used for this party. |
| `preflight.finding.fallback` | Rule {{ruleId}} on {{element}}. |
| `rules.placement.hybrid_town_country_missing` | A hybrid address needs TwnNm and Ctry; the approved record lacks one, so it was not applied. Nothing was guessed. |
| `preflight.role.debtorAgent` | Debtor agent |
| `preflight.role.creditorAgent` | Creditor agent |
| `preflight.shortcuts.open` | Keyboard shortcuts |
| `preflight.shortcuts.next` | Next transaction |
| `preflight.shortcuts.previous` | Previous transaction |
| `preflight.shortcuts.firstLast` | First / last transaction |
| `preflight.shortcuts.enter` | Move focus into the transaction drawer |
| `preflight.shortcuts.close` | Close the drawer, focus returns to the row |
| `preflight.shortcuts.record` | Open the linked master record |
| `preflight.shortcuts.filters` | Filter: Still failing / Fixed / Needs review / All |
| `preflight.shortcuts.run` | Run pre-flight (or again) |
| `preflight.shortcuts.pack` | Focus the pack Select |
| `preflight.shortcuts.links` | Open the links screen |
| `preflight.shortcuts.export` | Go to export |
| `preflight.help.line` | j / k: move between transactions · Enter: open the details · 1 to 4: filter · ?: all shortcuts |

## Accessibility

- Before and After are separate columns with their own headers, each a StatusBadge with icon and
  label; the change is readable without colour ("Fail" then "Pass").
- Grid semantics as in the review queue: `role="grid"`, `aria-rowcount` = total transactions,
  `aria-rowindex` per rendered row, row accessible name from `preflight.grid.rowLabel`.
- Live results: badges update silently while the run progresses; only the ProgressPanel (throttled,
  polite) and the final summary are announced, so a 500-transaction run does not flood the screen
  reader.
- The drawer at 1440 is a complementary region (`aria-label` from its title), not modal; at 375 and
  768 it is a modal Dialog with focus trap and return.
- Amounts use the locale's number format with the ISO currency code as text; tabular numerals.
- Number-key filters are inactive in inputs and can be turned off (WCAG 2.1.4).
- Reduced motion: the red to green cross-fade becomes an instant swap.
- Targets: 44px at 375 and 768, 24px minimum at 1440.
