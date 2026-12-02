# Link review (payment file to master list)

Serves first: **AP clerk** and **payroll specialist** connecting this month's payment file to the
supplier or employee list they already reviewed; **treasury analyst** checking which parties will
get a corrected address at pre-flight; **small-bank ops** showing a client which parties could not
be linked and why; the **judge**, who sees in a few seconds that a party matching two list records
is not guessed but handed to a person. Route: `/w/:workspaceId/batches/:batchId/links` (TanStack
file `apps/web/src/routes/batches/$batchId/links.tsx`), where `batchId` is a payment-file batch
(pain.001 or MT101). Ticket M2-20 (issue #42); linking rules from
[ADR 0022](../../adr/0022-payment-file-link.md).

## Purpose

Journey step 6: get approved master-list addresses into the payment file being pre-flighted. Each
party of the payment file (role debtor or creditor) is linked to a master-list record by its
account key (IBAN, or another account id as given) plus its normalised name. The match is exact:
same account key and the same name after normalising case, spaces, punctuation and a fixed list of
legal forms (GmbH, Ltd, KK, Pvt and so on). There is no fuzzy or "close enough" matching.

- Exactly one record matches: the party is **matched**.
- Several records match: the party is **ambiguous** and a person picks one, or keeps the original
  address.
- No record matches: the party has **no match** and a person confirms that the original address is
  kept.

Only a master record a person has approved (`approved` or `edited`) is applied later, at pre-flight
(M2-21). A matched party whose record is still `needs_review`, `auto_approvable` or `unknown` is
linked but flagged "Not applied until the list record is approved". This screen never changes an
address itself and never fills a value that has no source: it records which record a party is linked
to, who decided, and when.

## Layout

Regions inside `main`, in reading and tab order:

1. **Header**: breadcrumb (Batches / Batch `{{hash}}` / Link to master list), `h1` "Link to master
   list", then the scope line. Before a run: "Links each debtor and creditor in this payment file to
   a record in a supplier or employee list." After a run: "Linked to {{masterBatchName}} · exact
   account and name match, no fuzzy matching" with the master list name as a link to its review
   queue. A one-line explanation of the rule sits under it in `--color-text-muted`
   (`links.header.rule`), always visible, not in a tooltip.
2. **Start panel** (only while there is no run): the "Link to master list" form (see Interactions).
3. **Progress** (only while the run is `queued` or `running`, or `failed`): a ProgressPanel.
4. **Counts strip** (after a run is `done`): four count items in one row, each an icon + label +
   tabular number, each a link that sets the filter:
   - Matched: {{matched}} (link-status icon "two joined rings")
   - Several matches: {{ambiguous}} (icon "one line forking into two")
   - No match: {{none}} (icon "ring with a diagonal stroke")
   - Matched, not applied until approved: {{notApplied}} (the `review` flag icon); links to the
     Matched filter. It is a subset of Matched, and the copy says so ("of the matched").
   A second line under the strip: "Waiting for a decision: {{open}}" (open ambiguous plus open
   no-match parties), the one headline number of the screen (`--text-2xl`).
5. **Filter** (segmented control as a `tablist`): All, Several matches, No match, Matched, each with
   its count. Reflected in the URL as `?status=` (`all` is the default and is omitted; `ambiguous`,
   `none`, `matched`). Changing the filter keeps the selected party if it is still in the list,
   else selects the first row.
6. **Party list** (left at 1440): one row per party, in this order: open ambiguous, open no-match,
   resolved ambiguous and no-match (most recent decision first), then matched (file order). Ties
   keep file order. Each row:
   - Role: "Debtor" or "Creditor" (text, `--text-xs`, muted)
   - Party name as written in the file (`dir="auto"`, wraps to two lines, never cut in the data)
   - Masked account in `--font-mono`: `•••• 4931` (only the last 4 characters; never the full
     number, anywhere on the screen, in the DOM, in titles or in announcements)
   - Link status tag: Matched, Several matches ({{count}}), or No match. A neutral tag
     (`--color-surface-raised` fill, `--color-border-strong` outline, icon + label), since the
     fixed status vocabulary has no "matched" status
   - Resolution state:
     - open ambiguous or no-match: StatusBadge `review` ("Needs review") and the word "Open"
     - resolved to a record: person icon + "Linked to {{recordName}} by {{actor}}, {{time}}"
     - kept the original address: person icon + "Original address kept by {{actor}}, {{time}}"
     - matched: "Exact match" plus either "Ready to apply at pre-flight" or the StatusBadge
       `review` with "Not applied until the list record is approved"
   - A 3px left-edge marker in `--status-review-border` for open rows only (redundant with the
     badge)
   The selected row has the `--color-row-selected` fill; the focused row has the focus ring.
7. **Decision pane** (right at 1440): for the selected party.
   - Heading: party name (`dir="auto"`), role, masked account, link status tag.
   - The rule line for this party: "Records in {{masterBatchName}} with account ending {{suffix}}
     and the same name: {{count}}." (ambiguous), "No record in {{masterBatchName}} has account ending
     {{suffix}} and the same name." (no match), "One record in {{masterBatchName}} has account ending
     {{suffix}} and the same name." (matched).
   - **Candidates** (ambiguous: up to 9; matched: the one record, read-only). Each candidate is an
     option card with:
     - the number key in a keycap ("1" to "9"), so the shortcut is visible where it is used
     - the record's name (`dir="auto"`) and masked account (`•••• 4931`)
     - the record's decision state as a StatusBadge: `approved` ("Approved", with "edited" in its
       secondary text when the record was edited), `review` ("Needs review", for `needs_review` and
       `auto_approvable`; the secondary text says "Ready for bulk approve" for `auto_approvable`),
       `empty` ("Left empty", for `unknown`: its original address is kept), `running` (the record is
       still being structured)
     - "Proposed address" as lines, one per line, `--font-sans` `--text-sm`, `dir="auto"`; or "No
       proposed address yet" when the record has none. Lines are shown in full; none is cut.
     - for a record not `approved` or `edited`: "Not applied until this record is approved" and a
       link "Open the record" to its record detail in the master list's batch
     - when the party is resolved to this candidate: the selected mark (a filled check in a circle
       plus the text "Chosen by {{actor}}, {{time}}")
   - **Keep the original address**: always the last option, keycap `n`. For a no-match party it is
     the only option, with the text "No record in the list has this account and name. Keep the
     address from the payment file as it is."
   - More than 9 candidates: the first 9 in list order and the line "More matching records not shown:
     {{hidden}}. Only 9 are shown. If none of these is right, keep the original address and fix the list."
8. **Shortcut help line**: one muted line at the bottom of the decision pane (and above the list at
   375): "j / k: move between parties · 1 to 9: pick a record · n: keep the original address · ?:
   all shortcuts".
9. **Live region** (visually hidden, `role="status"`, `aria-live="polite"`) for resolutions.

### 375

- Single column. Header wraps; the breadcrumb shows only "Batch {{hash}}" with a back chevron.
- Counts strip becomes a 2 x 2 grid of count links (each 44px+ tall); "Waiting for a decision"
  above it.
- The filter becomes a horizontally laid out segmented control of four 44px buttons with short
  labels ("All", "Several", "None", "Matched") and the full label plus count in each accessible
  name; it wraps to two rows rather than scrolling.
- The party list is a list of cards (min 88px): line 1 role and link status tag, line 2 party name,
  line 3 masked account and resolution state. The whole card is one 44px+ target.
- Tapping a card (or `Enter`) opens the decision pane as its own view (list then detail): a "Back to
  parties" button at the top, then the pane. The URL gains `?party=<linkId>` so the browser Back
  returns to the list at the same scroll position. Candidate option cards are full width, 44px+
  tall, with the keycap on the left.
- After a pick the view moves to the next open party's decision pane (see Interactions); when none
  is left, it returns to the list with the "Every party has a decision" banner.
- The Start panel's Select and button are full width; the button sits below the Select.

### 768

- Single column at 720px: header, counts strip in one row (labels wrap), filter tabs with full
  labels, then the party list, then the decision pane stacked under it.
- The party list is its own scroll region (max height 45vh, `role="region"` with a label) so the
  decision pane stays near the list; selecting a row with a pointer scrolls the decision pane into
  view (`block: "nearest"`), keyboard selection does not move the page.
- Party rows: role, name, masked account and link status on line 1; resolution state on line 2.
  Targets 44px.

### 1440

- Content max width 1280px. Header and counts strip full width; filter tabs under them.
- Two columns: party list (5/12) and decision pane (7/12, sticky under the filter, its own scroll if
  taller than the viewport). DOM order: list, then pane.
- Rows are 44px (`--row-height`), growing for two-line names or tall scripts.

### Themes

Light and dark use the tokens only; no ad-hoc colours. The neutral link status tag, keycaps and
masked account bullets use `--color-text-muted` on `--color-surface-raised` (4.5:1 in both themes by
the token contrast test); digits of the account suffix use `--color-text`. StatusBadges keep their
`--status-*` tokens.

## Components

Breadcrumb, StatusBadge (`review`, `approved`, `empty`, `running`), neutral link status tag (icon +
label), Select (master list, options with a secondary line), Button (primary "Link parties";
loading state), ProgressPanel (indeterminate, stalled, failed, completed), count links, segmented
control (`tablist`), party list (`role="grid"`, one column, roving `tabindex`), candidate options
(`role="listbox"`, single select, selection does not follow focus), keycap, Toast (error, success),
ErrorState, EmptyState, Skeleton, keyboard shortcuts Dialog, a visually hidden live region.

## States

### Empty

- **No link run yet** (`run` is `null`): EmptyState in place of the counts and list, title "No link
  run yet", body "Pick the supplier or employee list to match against. 4x35 links a party only when
  exactly one record has the same account and name. Anything else comes to you." Under it, the
  Start panel: Select "Master list" and the primary button "Link parties".
- **No master list in the workspace**: the Start panel shows the EmptyState "No supplier or employee
  list in this workspace", body "Upload a list and review it first. Linking needs a list to match
  against." with the action "Upload a list" (to the workspace home upload form). The Select is not
  rendered; there is nothing to choose.
- **No parties need a decision** (no open ambiguous or no-match parties): a banner above the list
  (EmptyState, left-aligned, `approved` icon): title "No parties need a decision", body
  "Matched exactly: {{matched}}. Decided by a person: {{resolved}}. Pre-flight applies
  only addresses from approved list records." with the action "Pre-flight the payment file". In
  the Several matches and No match tabs the same title replaces the list.
- **Filter matches nothing** (for example Matched with 0): inline EmptyState "No parties in this
  view" with "Show all parties".
- **The payment file has no parties to link** (run done, all counts 0): EmptyState "No parties to
  link", body "This payment file has no debtor or creditor with an account to match."
- **Not a payment file** (`batchId` is a master list): EmptyState "Linking is for payment files",
  body "This batch is a supplier or employee list. Open a pain.001 or MT101 batch to link it to this
  list." with the link "Back to batches".

### Loading

- First load: header renders from the route; the counts strip shows four Skeleton count items and
  the list 8 Skeleton rows, captioned "Loading parties". The decision pane says "Select a party to
  see its candidates."
- The master-list Select loads its options: the Select shows "Loading lists" and is `aria-busy`.
- **Run queued or running**: ProgressPanel in place of the counts and list. Label "Linking parties
  to {{masterBatchName}}"; step "Queued" (queued) or "Matching by account and name" (running);
  indeterminate (the API reports no totals), with "Updated {{time}}". The page polls every 3 s while
  the tab is visible. After 30 s without a change, the stalled line: "No update for {{seconds}}
  seconds. The job is still queued; you can leave this page." When the run moves to `done` the
  counts and list replace the panel and the live region says "Linking finished. Waiting for a
  decision: {{open}}."
- A resolve in flight: the row and the chosen option show a 16px running icon with "Saving"; the row
  stays focusable; repeat picks on that party are blocked until it settles.

### Error

- **Links request fails**: ErrorState in place of the counts and list with the problem+json title and
  detail, "Error {{status}}", the trace id with copy, and "Try again". Header and breadcrumb stay.
- **404 or 410 on the batch** (wrong workspace or purged): "This batch is no longer available.
  Uploads are deleted after 30 days." with "Back to batches".
- **Start fails**: the problem detail shows under the Select (`aria-invalid` on the Select when the
  problem concerns it); 404 on `masterBatchId` reads "That list is no longer available in this
  workspace. Pick another." 403 uses the shared forbidden copy. The button returns from loading.
- **Run failed**: ProgressPanel `failed`: "Stopped: {{reason}}" plus "Try again", which starts the
  same pair again (the job is idempotent, so a retry adds no duplicate links).
- **Resolve fails** (network or 5xx): the row returns to Open, an error Toast (`role="alert"`) says
  "Could not save your choice for {{party}}: {{detail}}" with "Try again" (same `Idempotency-Key`,
  so a retry never records twice). Focus is not pulled back; the Toast action is keyboard reachable.
- **Resolve conflict (409)**, the party was already resolved differently: the row shows the
  conflict line "Resolved by someone else. Reload to see their choice." with the button "Reload",
  which refetches the list and keeps the selection on this party. An error Toast repeats the line.
  Nothing the other person chose is overwritten.
- **Refresh fails while results are on screen** (polling): the list stays, and a muted line under
  the filter says "Could not refresh. Showing results from {{time}}." with "Try again". Polling
  backs off to 30 s until a request succeeds.
- Offline: the shell banner; picks are blocked with the Toast "You are offline. Nothing was saved.
  Reconnect and try again."

### Partial

- Some parties decided, some open: the normal case. Open rows lead; the headline "Waiting for a
  decision" counts down as people decide.
- A matched party whose list record is not approved yet: shown in Matched with the `review` badge
  and "Not applied until the list record is approved", plus "Open the record" in the decision pane.
  When the record is approved in its own review, the next poll flips the row to "Ready to apply at
  pre-flight" in place (no reordering, no announcement unless it is the focused row).
- A party resolved to a record that is not approved yet: "Linked to {{recordName}}" plus "Not applied
  until the list record is approved".
- A run that failed after linking some parties (counts present, run `failed`): the ProgressPanel
  `failed` sits above the counts and list; the parties already linked can be decided; "Try again"
  finishes the rest.

### Success

- A pick is saved: the row's resolution state changes in place ("Linked to {{recordName}} by you,
  {{time}}" or "Original address kept by you, {{time}}"), the `review` badge leaves the row, the
  headline and the counts update, focus moves to the next open party, and the live region says
  "Linked {{party}} to {{recordName}}. Left to decide: {{left}}." or "Kept the original
  address for {{party}}. Left to decide: {{left}}."
- The last open party is decided: the "No parties need a decision" banner appears, focus moves to its
  title (`tabindex="-1"`), and the live region says "Every party has a decision."

## Interactions

- **Start a link run**: the Start panel holds a Select "Master list" listing the workspace's
  master-list batches, newest first. Each option: the file name (or "Batch {{hash}}" when it has
  none), and a secondary line "{{records}} records · uploaded {{date}}" (M2-20 as built: the batches list has no
  reviewed count, so the line names the size and date only). A hint under the Select: "Only records a person has approved are applied at
  pre-flight. You can link now and approve later." "Link parties" (primary) sends the request with
  the CSRF token; while it is in flight the button shows "Starting" in its loading state. On 202
  the ProgressPanel replaces the panel and focus moves to its label.
- **Select a party**: click or tap a row, or move with `j`/`k` (Arrow Down/Up). The decision pane
  follows the selected row without taking focus. At 375 a tap opens the pane view.
- **Pick a candidate**: `1` to `9` (with focus anywhere in the list or the pane), or `Enter` /
  `Space` on a focused option, or a click on an option card. The pick is sent at once (`POST
  .../links/{linkId}/resolve` with `masterRecordId` and a fresh `Idempotency-Key` per party and
  choice). There is no confirm dialog; the choice is recorded with your name and the time, and it is
  shown on the row straight away (optimistic) with "Saving" until the server answers.
- **Keep the original address**: `n`, or the last option. Sends `masterRecordId: null`. For an
  ambiguous party this means "none of these"; for a no-match party it is the only choice.
- **Keys that do not apply** give a one-line hint in the decision pane (polite, not a Toast): a
  number with no such candidate ("There is no record {{n}} for this party."), a number on a no-match
  party ("No record matches. Press n to keep the original address."), any pick on a matched party
  ("Matched exactly. Nothing to decide."), any pick on a resolved party ("Already decided by
  {{actor}}, {{time}}.").
- **Changing a decision**: not offered on this screen. Decisions are append-only and M2-20 has no
  reopen action; a resolved row is read-only. Picking the same choice again is a no-op.
- **Focus after a pick**: focus moves to the next open party after the current one in list order,
  wrapping to the first open party above it; resolved and matched rows are skipped. With no open
  party left, focus goes to the "No parties need a decision" title.
- **Open the record**: the link on a candidate opens its record detail in the master list's batch
  (new route, same tab); Back returns here with the same party selected (`?party=`).
- **Filter**: Arrow Left/Right move between tabs and activate them (automatic activation); the URL
  `?status=` updates with `replace` so Back does not step through filters.
- **Live updates**: after the run is done, the page polls every 5 s while the tab is visible for
  decisions by others and for list records that became approved. Changes apply in place without
  reordering under the person; a party someone else resolved shows their name and time. Only
  changes to the focused party are announced ("Decided by {{actor}}, {{time}}").

## Keyboard map

Single-key shortcuts are active while focus is in the party list or the decision pane and not in
the Select or any text field; they can be turned off in the shortcuts dialog (WCAG 2.1.4).

| Key | Action | Scope |
|---|---|---|
| `j` / `Arrow Down` | Next party | Party list, decision pane |
| `k` / `Arrow Up` | Previous party (in the candidate listbox, Arrow keys move between options instead) | Party list, decision pane |
| `Home` / `End` | First / last party | Party list |
| `1` to `9` | Pick candidate 1 to 9 for the selected party (saves at once) | Party list, decision pane |
| `n` | Keep the original address for the selected party (saves at once) | Party list, decision pane |
| `Enter` / `Space` | Pick the focused option | Candidate listbox |
| `Enter` | Open the decision pane view (375) | Party list |
| `Tab` / `Shift+Tab` | Move between the filter, the party list and the candidate listbox | Page |
| `Arrow Left` / `Arrow Right` | Previous / next filter | Filter tabs |
| `Esc` | Back to the party list (375 pane view); close dialog or Toast focus | Pane view, dialogs |
| `?` | Show all shortcuts | Global |

## Copy

| Key | en |
|---|---|
| `links.page.title` | Link to master list |
| `links.page.documentTitle` | Link to master list · Batch {{hash}} |
| `links.breadcrumb.current` | Link to master list |
| `links.header.scopeBefore` | Links each debtor and creditor in this payment file to a record in a supplier or employee list. |
| `links.header.scopeAfter` | Linked to {{masterBatchName}} · exact account and name match, no fuzzy matching |
| `links.header.rule` | A party is linked only when exactly one record has the same account and the same name, ignoring case, spaces, punctuation and legal forms such as GmbH or Ltd. Several matches or none come to you. |
| `links.start.title` | Link to master list |
| `links.start.select` | Master list |
| `links.start.selectLoading` | Loading lists |
| `links.start.optionUnnamed` | Batch {{hash}} |
| `links.start.optionDetail` | {{records}} records · uploaded {{date}} |
| `links.start.hint` | Only records a person has approved are applied at pre-flight. You can link now and approve later. |
| `links.start.submit` | Link parties |
| `links.start.submitting` | Starting |
| `links.start.masterGone` | That list is no longer available in this workspace. Pick another. |
| `links.progress.label` | Linking parties to {{masterBatchName}} |
| `links.progress.queued` | Queued |
| `links.progress.running` | Matching by account and name |
| `links.progress.failed` | Stopped: {{reason}} |
| `links.progress.done` | Linking finished. Waiting for a decision: {{open}}. |
| `links.counts.label` | Link results |
| `links.counts.matched` | Matched: {{count}} |
| `links.counts.ambiguous` | Several matches: {{count}} |
| `links.counts.none` | No match: {{count}} |
| `links.counts.notApplied` | Of the matched, not applied until approved: {{count}} |
| `links.counts.open` | Waiting for a decision: {{count}} |
| `links.filter.label` | Show parties |
| `links.filter.all` | All |
| `links.filter.ambiguous` | Several matches |
| `links.filter.none` | No match |
| `links.filter.matched` | Matched |
| `links.filter.ambiguousShort` | Several |
| `links.filter.noneShort` | None |
| `links.filter.withCount` | {{label}} ({{count}}) |
| `links.list.label` | Payment-file parties, {{total}} rows |
| `links.list.scrollRegion` | Payment-file parties, scrollable |
| `links.list.roleDebtor` | Debtor |
| `links.list.roleCreditor` | Creditor |
| `links.list.roleUltimateDebtor` | Ultimate debtor |
| `links.list.roleUltimateCreditor` | Ultimate creditor |
| `links.list.maskedAccount` | •••• {{suffix}} |
| `links.list.accountLabel` | Account ending {{suffix}} |
| `links.list.statusMatched` | Matched |
| `links.list.statusAmbiguous` | Several matches ({{count}}) |
| `links.list.statusNone` | No match |
| `links.list.open` | Open |
| `links.list.resolvedRecord` | Linked to {{recordName}} by {{actor}}, {{time}} |
| `links.list.resolvedKeep` | Original address kept by {{actor}}, {{time}} |
| `links.list.actorYou` | you |
| `links.list.actorMember` | a workspace member |
| `links.list.exactMatch` | Exact match |
| `links.list.readyToApply` | Ready to apply at pre-flight |
| `links.list.notApplied` | Not applied until the list record is approved |
| `links.list.saving` | Saving |
| `links.list.rowPosition` | Row {{index}} of {{total}}. |
| `links.list.rowPosition` | Row {{index}} of {{total}}. |
| `links.pane.none` | Select a party to see its candidates. |
| `links.pane.title` | Candidates for {{party}} |
| `links.pane.ruleAmbiguous` | Records in {{masterBatchName}} with account ending {{suffix}} and the same name: {{count}}. |
| `links.pane.ruleNone` | No record in {{masterBatchName}} has account ending {{suffix}} and the same name. |
| `links.pane.ruleMatched` | One record in {{masterBatchName}} has account ending {{suffix}} and the same name. |
| `links.pane.candidatesLabel` | Pick the record for {{party}} |
| `links.pane.proposedAddress` | Proposed address |
| `links.pane.noProposal` | No proposed address yet |
| `links.pane.recordNotApproved` | Not applied until this record is approved |
| `links.pane.recordEdited` | Edited and approved |
| `links.pane.recordAutoApprovable` | Ready for bulk approve |
| `links.pane.recordUnknown` | Marked unknown: its original address is kept |
| `links.pane.recordStructuring` | Still being structured |
| `links.pane.openRecord` | Open the record |
| `links.pane.openList` | Open the list |
| `links.pane.chosenBy` | Chosen by {{actor}}, {{time}} |
| `links.pane.keepOriginal` | Keep the original address |
| `links.pane.keepOriginalNone` | No record in the list has this account and name. Keep the address from the payment file as it is. |
| `links.pane.keepOriginalAmbiguous` | None of these. Keep the address from the payment file as it is. |
| `links.pane.moreHidden` | More matching records not shown: {{hidden}}. Only 9 are shown. If none of these is right, keep the original address and fix the list. |
| `links.pane.keycap` | Key {{key}} |
| `links.pane.back` | Back to parties |
| `links.hint.noCandidate` | There is no record {{n}} for this party. |
| `links.hint.noneOnly` | No record matches. Press n to keep the original address. |
| `links.hint.matched` | Matched exactly. Nothing to decide. |
| `links.hint.alreadyDecided` | Already decided by {{actor}}, {{time}}. |
| `links.help.line` | j / k: move between parties · 1 to 9: pick a record · n: keep the original address · ?: all shortcuts |
| `links.shortcuts.title` | Keyboard shortcuts |
| `links.shortcuts.open` | Keyboard shortcuts |
| `links.shortcuts.toggle` | Single-key shortcuts on |
| `links.shortcuts.toggleHint` | Turn off if single keys get in the way of your screen reader or voice control. Tab, Enter and the pointer still work. |
| `links.shortcuts.next` | Next party |
| `links.shortcuts.previous` | Previous party |
| `links.shortcuts.pick` | Pick candidate 1 to 9 (saves at once) |
| `links.shortcuts.keep` | Keep the original address (saves at once) |
| `links.shortcuts.back` | Back to the party list |
| `links.empty.noRunTitle` | No link run yet |
| `links.empty.noRunBody` | Pick the supplier or employee list to match against. 4x35 links a party only when exactly one record has the same account and name. Anything else comes to you. |
| `links.empty.noMasterTitle` | No supplier or employee list in this workspace |
| `links.empty.noMasterBody` | Upload a list and review it first. Linking needs a list to match against. |
| `links.empty.uploadList` | Upload a list |
| `links.empty.noDecisionTitle` | No parties need a decision |
| `links.empty.noDecisionBody` | Matched exactly: {{matched}}. Decided by a person: {{resolved}}. Pre-flight applies only addresses from approved list records. |
| `links.empty.preflight` | Pre-flight the payment file |
| `links.empty.backToBatch` | Back to the batch |
| `links.empty.noMatchTitle` | No parties in this view |
| `links.empty.showAll` | Show all parties |
| `links.empty.noPartiesTitle` | No parties to link |
| `links.empty.noPartiesBody` | This payment file has no debtor or creditor with an account to match. |
| `links.empty.notPaymentTitle` | Linking is for payment files |
| `links.empty.notPaymentBody` | This batch is a supplier or employee list. Open a pain.001 or MT101 batch to link it to this list. |
| `links.empty.backToBatches` | Back to batches |
| `links.loading.parties` | Loading parties |
| `links.error.gone` | This batch is no longer available. Uploads are deleted after 30 days. |
| `links.error.resolve` | Could not save your choice for {{party}}: {{detail}} |
| `links.error.conflict` | Resolved by someone else. Reload to see their choice. |
| `links.error.reload` | Reload |
| `links.error.stale` | Could not refresh. Showing results from {{time}}. |
| `links.success.linked` | Linked {{party}} to {{recordName}}. Left to decide: {{left}}. |
| `links.success.kept` | Kept the original address for {{party}}. Left to decide: {{left}}. |
| `links.success.allDone` | Every party has a decision. |
| `links.success.changedByOther` | Decided by {{actor}}, {{time}} |

Shared keys used here and not repeated: `status.review.label`, `status.approved.label`,
`status.empty.label`, `status.running.label`, `appShell.breadcrumb.*`,
`components.errorState.*`, `components.progressPanel.*` (stalled, updated).

## Accessibility

- **Landmarks and headings**: one `h1` ("Link to master list"); the counts strip is a `section` with
  `aria-label` `links.counts.label`; the party list and the decision pane are `section`s with `h2`
  headings. On arrival focus goes to the `h1` and `document.title` is set from
  `links.page.documentTitle`.
- **Party list**: `role="grid"` with one column, `aria-label` from `links.list.label`,
  `aria-rowcount` = total parties in the current filter, roving `tabindex`, `aria-selected` on the
  selected row. Each row's accessible name comes from its visible content in reading order, with a
  visually hidden `links.list.rowPosition` in front, for example: "Row 2 of 14. Creditor. Kestrel
  Lantern Works GmbH, account ending 4931. Several matches (2). Needs review. Open." No
  `aria-label` overrides the visible text (axe label-content-name-mismatch, WCAG 2.5.3). A link inside a row (record name) is reached with Arrow Right, as in the review queue.
- **Candidates**: `role="listbox"` with `aria-label` `links.pane.candidatesLabel`, single select,
  `aria-activedescendant` for focus; selection does not follow focus (Arrow keys only move), so a
  decision is never recorded by browsing. Options carry `aria-selected="true"` only for the
  recorded choice and `aria-disabled="true"` when the party is matched or already resolved. Each
  option's accessible name comes from its visible content, with the keycap's visually hidden
  `links.pane.keycap` in front ("Key 1. Kestrel Lantern Works GmbH, account ending 4931. Approved.
  Laternengasse 12, 99999 Beispielstadt, Germany."). "Keep the original
  address" is the last option. "Open the record" links sit outside the options (after the listbox
  entry they belong to, via `aria-describedby` reference) so the listbox holds no nested controls.
- **Masked accounts**: the bullets are `aria-hidden`; the accessible text is "Account ending
  {{suffix}}". No full account number is present in the DOM, titles, tooltips, the URL or
  announcements.
- **Live region**: a polite `role="status"` region separate from the list announces each saved
  pick (`links.success.linked` / `links.success.kept`), run completion and "Every party has a
  decision". Errors and conflicts go through the error Toast (`role="alert"`). Polling changes are
  silent unless they touch the focused party.
- **Focus management**: after a pick, focus moves to the next open party row (or the completion
  title); the moved-to row is scrolled into view (`block: "nearest"`). At 375 the pane view's
  heading receives focus when it opens and the originating card receives it on Back.
- **Focus visible**: 2px `--color-focus` ring on rows, tabs, options and buttons; the selected row
  (fill) and the focused row (ring) are visibly different; the chosen option has the check mark and
  text, not only a fill.
- **Not colour alone**: link status tags have distinct icon shapes and labels; StatusBadges carry
  icon + label; the open-row edge marker is redundant with the badge.
- **Scripts**: party names, record names and address lines use `dir="auto"` and `lang` where the
  country implies the script; rows grow rather than clip tall glyphs.
- **Targets**: 44 x 44 at 375 and 768 (cards, tabs, option cards, Back); 24 x 24 minimum at 1440.
- **Shortcuts**: listed in the shortcuts dialog and in the visible help line; off while typing; a
  switch turns single-key shortcuts off (2.1.4). Every shortcut has a pointer and Tab path.
- **Reduced motion**: status changes swap instantly; the running icon does not rotate.
- **Zoom**: at 200% the 768 stacked layout applies; at 400% and 320px width the 375 layout applies
  with no horizontal scroll.

## As built (M2-20)

Agreed by the designer with the `ui-reviewer` for ticket M2-20. Where this section and the sections
above differ, this section wins until the named ticket lands.

1. **"Open the record" becomes "Open the list".** Record detail (M2-19) and the review queue (M2-18)
   have no route yet. Each candidate whose record is not `approved` or `edited` gets the link "Open
   the list" (`links.pane.openList`) to the master list's batch page `/w/:workspaceId/batches/:masterBatchId`,
   placed after its option and outside the listbox (same position and `aria-describedby` reference
   as specified for "Open the record"). When M2-19 lands, it switches to "Open the record"
   (`links.pane.openRecord`) and the record detail route; Back keeps `?party=`.
2. **No pre-flight action on the all-decided banner.** Pre-flight is M2-21. The "No parties need a
   decision" banner shows the secondary link "Back to the batch" (`links.empty.backToBatch`, to
   `/w/:workspaceId/batches/:batchId`) instead of "Pre-flight the payment file". M2-21 adds the
   pre-flight action as the banner's primary action (BL-01 7340218808). The banner body still says
   that pre-flight applies only approved addresses; that is a fact about the next step, not a
   promise that it is available here.
3. **No failed run state.** The run API reports only `queued` and `done`: a failed chunk job retries
   3 times and then goes to the workspace owner's dead-letter list, which this screen cannot see.
   So the screen has no `failed` ProgressPanel, no "Stopped" line and no "Try again" for the run, and
   the "run failed after linking some parties" partial state does not occur. After 30 s without a
   change the ProgressPanel shows the stalled line (`components.progressPanel.stalled`: the job is
   still queued; you can leave this page). `links.progress.running` and `links.progress.failed` stay
   in the table for when the API reports them. A failed *request* (the links GET or the start POST)
   still shows its ErrorState as specified.
4. **Counts without plural grammar** (copy rule until M3-10): `links.empty.noDecisionBody`,
   `links.success.linked`, `links.success.kept`, `links.progress.done`, `links.pane.ruleAmbiguous`
   and `links.pane.moreHidden` use the "Label: {{count}}" form. Keys unchanged; the text is updated
   in the Copy table above.
5. **Actor names.** The API returns only the actor id, so rows, the chosen mark and hints say "you"
   (`links.list.actorYou`) for the signed-in user and "a workspace member"
   (`links.list.actorMember`) for anyone else. The time is still shown. Real names come when the
   API returns them; the copy keys do not change (`{{actor}}` takes the name).
6. **Accessible names from visible text.** Rows and options take their accessible names from
   their visible content (axe label-content-name-mismatch): a visually hidden
   `links.list.rowPosition` before each row's content and the keycap's visually hidden
   `links.pane.keycap` before each option's content. The former composite keys `links.list.rowLabel`
   and `links.pane.optionLabel` are removed from the Copy table.
7. **One "Open the list" per pane** (ui-reviewer round 4, polish 7). Every candidate of a party
   belongs to the same master list, so all of their links would go to the same batch page. The pane
   shows one "Open the list" link after the listbox, and only when at least one shown candidate is
   not `approved` or `edited`. The link goes per candidate when it becomes "Open the record" (M2-19).
8. **Breadcrumb on the "no longer available" state** (polish 8). When the batch is gone (404/410),
   its hash is unknown, so the middle crumb reads "Batch status" (`batchStatus.page.title`) and links
   to the batch route, which shows its own not-found state. This is accepted until the shell has a
   generic "Batch" crumb.
