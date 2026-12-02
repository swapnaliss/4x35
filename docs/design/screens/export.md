# Export

Serves first: **AP clerk** and **payroll specialist** (the corrected list in its original layout),
**treasury analyst** (the corrected payment file), **small-bank ops** and the **finance or treasury
lead** (the audit report); the **judge** sees it for 15 seconds in the storyboard (1:55 to 2:10).
Route: `/batches/:id/export`.

## Purpose

Hand back what was done, in the formats people already use: the corrected payment file (only the
`PstlAdr` ranges changed), the corrected list in its original layout (same columns, encoding,
delimiter and line endings), and an audit report (record, before, after, approver, pack version).
Say exactly what is in each file and what is not, before the person downloads it.

## Layout

1. **Header**: `h1` "Export", file name, scope line "Checked against `{{pack}}` · last pre-flight
   {{time}}".
2. **What is included** summary: "{{approved}} approved · {{edited}} edited · {{unknown}} left as
   the original · {{pending}} not reviewed yet (kept as the original)". Each count links to the
   filtered review queue.
3. **Artefacts**: one row (or card) per artefact, with:
   - name and format ("Corrected payment file · pain.001.001.09 XML"; "Corrected list · CSV, UTF-8,
     comma, CRLF, same columns as uploaded"; "Audit report · CSV and JSON")
   - what changed ("Address blocks changed: 371 of 500. Everything else kept byte for byte.")
   - StatusBadge for readiness (`pass` Ready, `running` Building, `warning` Ready with notes, `fail`
     Not available, with the reason)
   - Download button, size, and SHA-256 (first 12 characters in mono, copy full)
4. **Previous exports**: table of earlier exports (time, person, artefact, SHA-256, pack version);
   exports are new rows, never overwritten.
5. **Note**: "Downloads are deleted with the batch after 30 days. The audit hashes are kept."

### 375

Single column; artefacts as cards with a full-width Download button (48px). The summary line wraps
into a list. Previous exports become cards (time, person, artefact) with the hash on its own line.

### 768

Single column at 720px; artefacts as rows with the Download button at the right; previous exports
table shows Time, Artefact, Person; hash in a second line.

### 1440

Content width 1280px. Summary and artefacts in the left 8/12; right 4/12 a panel "Before you
download" with the scope line, the pre-flight summary (badges Before and After), and the
four-eyes note where it applies.

## Components

StatusBadge, Button (primary for the first ready artefact, secondary for others; loading while
building), Table, Tooltip, copy-hash button, ProgressPanel (building artefacts), Toast,
EmptyState, ErrorState, Skeleton.

## States

### Empty

Nothing reviewed yet: EmptyState "Nothing to export yet", body "Approve or edit at least one record.
Records you do not review are exported as they were uploaded.", action "Go to review". The audit
report artefact is still available (it lists the batch and the pack version, with no decisions).

### Loading

Artefacts build on request; each building artefact shows a ProgressPanel inside its row: "Building
corrected payment file", "Step 2 of 3: splicing address blocks", "{{done}} of {{total}}
transactions". Other artefacts stay downloadable. First load of the page shows Skeleton rows with
the caption "Loading export options".

### Error

- An artefact fails to build: its row shows `fail` "Not available" with the reason and trace id
  and "Try again"; the other artefacts are unaffected.
- The corrected payment file would not match its XSD after the splice: "The corrected file did not
  pass the pain.001.001.{{version}} schema check, so it was not offered. {{detail}}" and a link to
  the transactions concerned. Nothing broken is ever offered for download.
- The batch was purged (410): "This batch was deleted after 30 days. Its audit hashes are kept." with
  "Back to batches".

### Partial

Some records are not reviewed or are marked unknown: the summary says how many, every artefact
notes "{{count}} records kept as the original", and the payment-file artefact shows `warning`
"Ready with notes: {{count}} transactions still fail in {{pack}}" with a link to pre-flight. The
person can still download; the notes are also written into the audit report.

### Success

Artefacts are ready: each shows `pass` "Ready", size and SHA-256. After a download a Toast "Saved
{{file}}. SHA-256 {{hash}}." and a new row in Previous exports with the person and time.

## Interactions

- Download triggers the browser's save; the button shows its loading state until the response
  starts.
- Copy hash copies the full SHA-256 and confirms in a polite live region.
- Each count in the summary opens the review queue filtered to those records.
- Four-eyes workspaces: if records were approved by the uploader's second person, the panel names
  both; if four-eyes is on and some approvals are pending, the summary says so.
- Export never changes a record's state; it only creates a new export row and an audit event.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Move through summary links, artefact actions, previous exports | Page |
| `Enter` / `Space` | Download or copy the focused artefact's hash | Buttons |
| `1` / `2` / `3` | Download the payment file / the list / the audit report | Page, not in inputs |
| `b` | Back to pre-flight | Page, not in inputs |
| `?` | Show all shortcuts | Global |

## Copy

| Key | en |
|---|---|
| `export.header.title` | Export |
| `export.header.scope` | Checked against {{pack}} · last pre-flight {{time}} |
| `export.summary.title` | What is included |
| `export.summary.approved` | {{count}} approved |
| `export.summary.edited` | {{count}} edited |
| `export.summary.unknown` | {{count}} left as the original |
| `export.summary.pending` | {{count}} not reviewed yet (kept as the original) |
| `export.artefact.paymentFile` | Corrected payment file |
| `export.artefact.paymentFormat` | {{version}} XML |
| `export.artefact.paymentChanged` | Address blocks changed: {{changed}} of {{total}}. Everything else kept byte for byte. |
| `export.artefact.list` | Corrected list |
| `export.artefact.listFormat` | {{format}}, {{encoding}}, {{delimiter}}, {{lineEnding}}, same columns as uploaded |
| `export.artefact.listChanged` | Rows changed: {{changed}} of {{total}}. Other cells unchanged. |
| `export.artefact.audit` | Audit report |
| `export.artefact.auditFormat` | CSV and JSON |
| `export.artefact.auditContents` | For each record: before, after, provenance, approver, time and pack version. |
| `export.artefact.ready` | Ready |
| `export.artefact.readyWithNotes` | Ready with notes: {{count}} transactions still fail in {{pack}} |
| `export.artefact.building` | Building |
| `export.artefact.notAvailable` | Not available |
| `export.artefact.keptOriginal` | {{count}} records kept as the original |
| `export.artefact.download` | Download {{name}} |
| `export.artefact.size` | {{size}} |
| `export.artefact.sha256` | SHA-256 |
| `export.artefact.copyHash` | Copy full SHA-256 |
| `export.artefact.hashCopied` | SHA-256 copied |
| `export.history.title` | Previous exports |
| `export.history.caption` | Earlier exports of this batch, newest first |
| `export.history.time` | Time |
| `export.history.person` | Person |
| `export.history.artefact` | Artefact |
| `export.history.pack` | Pack version |
| `export.note.retention` | Downloads are deleted with the batch after 30 days. The audit hashes are kept. |
| `export.panel.title` | Before you download |
| `export.panel.fourEyes` | Approved by {{approver}}; uploaded by {{uploader}}. |
| `export.panel.fourEyesPending` | {{count}} approvals are waiting for a second person. |
| `export.progress.building` | Building {{name}} |
| `export.progress.loading` | Loading export options |
| `export.empty.title` | Nothing to export yet |
| `export.empty.body` | Approve or edit at least one record. Records you do not review are exported as they were uploaded. |
| `export.empty.review` | Go to review |
| `export.error.schema` | The corrected file did not pass the pain.001.001.{{version}} schema check, so it was not offered. {{detail}} |
| `export.error.purged` | This batch was deleted after 30 days. Its audit hashes are kept. |
| `export.error.backToBatches` | Back to batches |
| `export.actions.backToPreflight` | Back to pre-flight |
| `export.success.saved` | Saved {{file}}. SHA-256 {{hash}}. |

### Added for the thin slice (M1-07)

| Key | en |
|---|---|
| `export.thin.intro` | Nothing in this batch has been approved, because review is not available in this version yet. The export gives you the file exactly as you uploaded it, and a findings CSV to work from. |
| `export.thin.create` | Create export files |
| `export.thin.creating` | Creating export files |
| `export.thin.created` | Export files created. Download each one below. |
| `export.thin.createAgain` | Create new export files |
| `export.thin.newEachTime` | Each export makes new files. Earlier exports are kept, never overwritten. |
| `export.thin.retention` | Downloads are deleted with the batch after 30 days. |
| `export.thin.gone` | This export file is no longer available. Create the export files again. |
| `export.artefact.original` | Original file |
| `export.artefact.originalFormat` | CSV, exactly as uploaded |
| `export.artefact.originalContents` | The bytes you uploaded, unchanged, because no change has been approved yet. |
| `export.artefact.hashMatches` | Same SHA-256 as the upload |
| `export.artefact.hashDiffers` | The SHA-256 differs from the upload. Do not use this file. Ask your workspace owner to look at batch {{batchId}}. |
| `export.artefact.findings` | Findings CSV |
| `export.artefact.findingsFormat` | CSV, UTF-8 |
| `export.artefact.findingsContents` | One row per record: where it is in your file, its findings against {{pack}}, and the proposed country in the column headed "proposed (not approved)". Nothing else is added. |
| `export.artefact.downloadOriginal` | Download original file |
| `export.artefact.downloadFindings` | Download findings CSV |
| `export.artefact.downloading` | Downloading |
| `export.artefact.hashLabel` | SHA-256 starting {{hash}} |

### Added for M2-22

| Key | en |
|---|---|
| `export.m2.intro` | Download what was done: the corrected file in its original layout and an audit report. Your upload is kept unchanged. |
| `export.m2.create` | Create export |
| `export.m2.creating` | Creating export |
| `export.m2.queued` | Building the export in the background. This page updates when it is ready. |
| `export.m2.created` | Export created. Download each file below. |
| `export.m2.createAgain` | Create a new export |
| `export.m2.newEachTime` | Each export makes new files. Earlier exports are kept, never overwritten. |
| `export.m2.latest` | Latest export |
| `export.m2.noExportYet` | No export has been created for this batch yet. |
| `export.m2.undecided` | {{count}} records are not reviewed yet. You can export now: they are kept as the original. |
| `export.m2.signatureTitle` | This payment file is signed |
| `export.m2.signatureBody` | Correcting its addresses invalidates the XML signature. Sign the corrected file again before you send it. |
| `export.m2.signatureConfirm` | I understand that the signature will no longer be valid |
| `export.m2.newMsgId` | Give the corrected file a new MsgId (recorded in the audit report) |
| `export.m2.signatureNeeded` | Confirm the signature warning to create the export. |
| `export.m2.readOnly` | pain.001.001.12 files are read-only here, so no corrected file is offered. The audit report is still available. |
| `export.m2.noPreflight` | Run a pre-flight first: the corrected payment file is built from the latest pre-flight. |
| `export.m2.notReady` | The batch is still being checked. Export opens when the report is ready. |
| `export.m2.goPreflight` | Go to pre-flight |
| `export.m2.backToReview` | Back to review |
| `export.m2.downloadPayment` | Download corrected payment file |
| `export.m2.downloadList` | Download corrected list |
| `export.m2.downloadAuditCsv` | Download audit report (CSV) |
| `export.m2.downloadAuditJson` | Download audit report (JSON) |
| `export.m2.originalContents` | The bytes you uploaded, unchanged. |
| `export.m2.auditRecords` | {{count}} decided records, checked against {{pack}} |
| `export.m2.notOffered` | Not offered: {{reason}} |
| `export.m2.mt101Format` | MT101, address fields only |
| `export.m2.listColumns` | New columns: {{columns}} |
| `export.m2.actorYou` | You |
| `export.m2.actorReviewer` | A reviewer |
| `export.m2.actorToken` | An API token |
| `export.m2.files` | Files |
| `export.m2.historyEmpty` | No earlier exports. |
| `export.m2.panelPreflight` | Last pre-flight, checked against {{pack}} |
| `export.m2.before` | Before |
| `export.m2.after` | After |
| `export.m2.shortcutsTitle` | Keyboard shortcuts |
| `export.m2.shortcutsToggle` | Single-key shortcuts |
| `export.m2.shortcutsShow` | Show keyboard shortcuts |
| `export.m2.keyPayment` | Download the corrected payment file |
| `export.m2.keyList` | Download the corrected list |
| `export.m2.keyAudit` | Download the audit report (CSV) |
| `export.m2.keyBack` | Back to pre-flight or review |
| `export.m2.keyHelp` | Show all shortcuts |
| `export.m2.close` | Close |

## Accessibility

- Each artefact is a list item with a heading (`h2`) naming it; its readiness badge, description
  and actions follow in that order.
- Download buttons have unique accessible names ("Download corrected payment file"), not "Download"
  three times.
- Hashes are in mono with `aria-label` reading "SHA-256 starting {{first12}}"; the copy result is
  announced politely.
- Per-artefact ProgressPanels are polite and throttled; completion is announced once per artefact.
- Number-key shortcuts are inactive in inputs and can be turned off (WCAG 2.1.4).
- Targets: 48px download buttons at 375, 44px at 768, 24px minimum at 1440.
- Reflows at 320px with no horizontal scroll; the hash wraps rather than overflowing.

## Thin slice (M1-07)

What ticket M1-07 (issue #20) builds of this spec. Where this section and the sections above
differ, this section wins until M2-22 builds corrected artefacts.

Place: a **section on the health report page**, `h2` "Export" (`export.header.title`),
`id="export"`, at `/w/:workspaceId/batches/:batchId/report#export` (replaces
`/batches/:id/export`). It renders only when the batch is `ready_for_review`. Reviewers and owners
can export.

### Built now

1. The intro `export.thin.intro`, then the scope line `healthReport.header.scopeThin` repeated
   (`pack` = `core-minimal@0.1.0`; the section must make sense when reached from `#export`).
2. One primary Button **"Create export files"** (`export.thin.create`):
   `POST /api/v1/workspaces/{id}/batches/{batchId}/exports` creates both artefacts at once.
3. After it returns, an ordered list of two artefacts, each a list item with an `h3`:
   - **Original file** (`export.artefact.original`): format `export.artefact.originalFormat`,
     contents `export.artefact.originalContents`, then the hash check: when the artefact's SHA-256
     equals the batch's upload SHA-256 (compared in full in the browser), a StatusBadge-style `pass`
     icon with `export.artefact.hashMatches`; otherwise the `fail` icon with
     `export.artefact.hashDiffers` and the Download button is not shown. This makes
     `P-original-bytes-unchanged` visible as evidence, not a claim.
   - **Findings CSV** (`export.artefact.findings`): format `export.artefact.findingsFormat`,
     contents `export.artefact.findingsContents` (`pack` = `core-minimal@0.1.0`).
   - Each shows: readiness StatusBadge `pass` with `export.artefact.ready`; size
     (`export.artefact.size`, locale-formatted bytes); `export.artefact.sha256` with the first 12
     characters in mono (`aria-label` `export.artefact.hashLabel`) and a copy button
     (`export.artefact.copyHash`, copies all 64; polite `export.artefact.hashCopied`); and its
     Download button with a unique name (`export.artefact.downloadOriginal`,
     `export.artefact.downloadFindings`). Original is the primary button, Findings secondary.
4. The primary action becomes the secondary Button `export.thin.createAgain` with the line
   `export.thin.newEachTime`.
5. The note `export.thin.retention`.

Download: `GET .../exports/{exportId}` fetched as a blob (so an error can be shown in the page, not
on a raw browser error page), then saved with the server's `Content-Disposition` file name. The
button shows `export.artefact.downloading` in its loading state until the blob has arrived.

### Deferred

- Corrected list, corrected payment file and audit report artefacts, the "What is included"
  summary, readiness `warning` / `running` per artefact, the "Before you download" panel and
  four-eyes notes: M2-22.
- Previous exports table: M2-22. In M1 the section shows only the artefacts created during this
  visit; reloading the page shows the "Create export files" button again (earlier exports stay
  stored on the server).
- Number-key shortcuts `1` / `2` / `3` and `b`: M2-22.
- Audit events on export: M1-08.

### States (thin)

- **Empty** (no export created in this visit): intro, scope line and "Create export files". There
  is no "Nothing to export yet" state in M1: the original file can always be exported.
- **Loading**: the button is in its loading state ("Creating export files"), `aria-busy="true"` on
  the section, and a polite status line repeats `export.thin.creating`. No artefact rows until
  both exist (they are created in one request).
- **Error**: create fails: ErrorState inside the section (title, detail, trace id, "Try again");
  the button stays. A download fails: inline under that artefact, 404 or 410 shows
  `export.thin.gone`, others an ErrorState with trace id; the other artefact is unaffected. 403
  shows `components.errorState.forbidden`.
- **Success**: both artefacts listed with `pass` "Ready"; Toast `export.thin.created`; focus moves to
  the first artefact's `h3` (`tabindex="-1"`).

### Keyboard path

`Tab` from the report's `h1` reaches "Create export files". After creation focus is on "Original
file"; then `Tab`: Copy full SHA-256, Download original file, Copy full SHA-256 (findings), Download
findings CSV, Create new export files. `Enter` or `Space` activates each button. No single-key
shortcuts.

### Mobile and widths

- **375**: artefacts as stacked cards; the hash line wraps; Copy (44 x 44) beside the hash;
  Download full width, 48px. "Create export files" full width.
- **768**: artefacts as rows in the 720px column, Download at the right of each row, hash on a
  second line under the description.
- **1440**: the section spans the report's content width; the two artefacts sit side by side (6/12
  each) with the Download button at the bottom of each card, aligned.
