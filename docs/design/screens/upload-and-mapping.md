# Upload and mapping

Serves first: **AP clerk** and **payroll specialist** (CSV/XLSX lists), then the **treasury analyst**
(pain.001, MT101). The judge sees it for about 20 seconds in the storyboard (0:35 to 0:55). Route:
`/upload`, then `/batches/:id/mapping`.

## Purpose

Take one file, say what 4x35 found in it (format, encoding, rows, columns), let the person confirm
the column mapping, choose the bank pack and the target form, and start the check. Nothing is
changed in the file: the original bytes are kept as uploaded.

## Layout

Two steps on one route, shown as a short vertical sequence, not a wizard with hidden pages:

1. **File**: a drop zone with a "Choose a file" button. Accepted: CSV, XLSX, pain.001 (.001.03,
   .001.09, .001.12), MT101. After upload, a detection summary replaces the drop zone: file name,
   size, sha256 (first 12 characters, mono, copy button), detected format and version, encoding,
   delimiter, line ending, rows (or transactions) found.
2. **Mapping and pack** (opens below once detection finishes):
   - **Columns** (CSV/XLSX only): a table, one row per 4x35 input (Name, Address line 1 to 4,
     Postcode, Town, Country, IBAN or account, Party role), with the detected source column in a
     Select, its detection confidence band (High / Medium / Low, as text), and three sample values
     from the file in mono with `dir="auto"`. Unmapped optional inputs say "Not mapped". For XML and
     MT101 the mapping is fixed by the format and the table shows the element paths read-only.
   - **Pack**: a Select of packs; each option shows `<pack>@<version>`, the source name, retrieved
     date and "Effective from: {{date}}" or "Effective from: not set".
   - **Target form**: radio group, Structured or Hybrid, each with one line explaining it. Hybrid
     notes "Town and country are required; at most 2 address lines; nothing repeated."
   - **Message version** (payment files only): shown read-only from the file, with the note for
     .001.03 that building name, floor, post box, room, town location and district are not in this
     version and go to address lines where the pack allows.
   - Primary action "Check {{count}} records against {{pack}}"; secondary "Choose another file".

### 375

Single column. The drop zone becomes a large "Choose a file" button (no drag on touch). The mapping
table becomes one card per input: input name, Select (full width, 48px), sample values below.
Pack and form controls stack full width. The primary action is full width at the end of the form
(not sticky, so it never covers content).

### 768

Single column at 720px. Mapping table with columns Input, Source column, Confidence; sample values
in a second line under each row.

### 1440

Two columns: left (8/12) the mapping table with all columns (Input, Source column, Confidence,
Samples); right (4/12), sticky, the summary panel: file detection, pack Select, target form, LLM
labeller status line, and the primary action. The person sees the decision and its consequences
side by side.

## Components

Drop zone (a `label` wrapping a file `input`, plus drag and drop), Button, Select, radio group,
Table, StatusBadge (detection confidence uses text bands, not status colours; mapping problems use
`warning` or `fail`), ProgressPanel (upload and detection), EmptyState, ErrorState, Toast, Tooltip
(pack source and retrieved date).

LLM labeller status line in the summary: "Span labeller: off for this workspace" or "Span
labeller: on (labels and substrings only; values always come from your file)". It is a fact, not
a toggle here; owners change it in workspace settings.

## States

### Empty

The drop zone with its heading "Upload a file", the accepted formats, the size limit, and the line
"The original file is kept unchanged. Uploads are deleted after 30 days." In a judge sandbox an extra
line offers "Or use a sample file" with two synthetic samples (a supplier CSV and a pain.001.001.09).

### Loading

During upload: ProgressPanel "Uploading {{file}}", bytes done / total, then "Reading the file: detecting
format and encoding" (indeterminate, still named). Detection then fills the summary row by row; the
mapping table shows Skeleton rows with the caption "Matching columns".

### Error

- Unsupported file type: inline message on the drop zone, `fail` badge, "This file type is not
  supported. Upload CSV, XLSX, pain.001 (.001.03, .001.09, .001.12) or MT101."
- Too large (413): "This file is {{size}}. The limit is {{limit}}."
- XML with a DOCTYPE: "This XML file declares a DOCTYPE, which 4x35 does not read for safety. Export
  the file again without it."
- Unreadable encoding: "4x35 could not tell how this file's text is encoded. Save it as UTF-8 and
  upload again."
- Missing mandatory mapping (no Country and no address lines): the Columns table marks the row `fail`
  and the primary action explains "Map at least the address lines or the country to continue."
- Server problem: ErrorState with trace id and "Try again"; the chosen file stays selected.

### Partial

- Some rows could not be parsed (for example a row with more cells than the header): a `warning`
  line "{{count}} rows could not be read and are listed in the health report. The other rows can be
  checked." with a link to the list. Checking can continue.
- Low-confidence column guesses: the row shows "Low" and a `review` badge "Check this mapping"; the
  primary action stays enabled.
- Duplicate upload (same file, pack and form as an existing batch): "You uploaded this file with the
  same pack and form on {{date}}." with "Open that batch" (primary) and "Choose another file".

### Success

After "Check …": the page moves to the health report route, which shows the structuring
ProgressPanel ("Structuring addresses: 120 of 500, step 2 of 4: splitting lines"). A Toast says
"Upload saved. Checking against {{pack}}."

## Interactions

- Drop or choose a file starts the upload at once; there is no separate "Upload" button.
- Changing the pack or form re-labels the primary action and recomputes nothing until it is pressed.
- Mapping Selects list every source column with a sample; choosing a column already used by another
  input swaps them and says so in a polite live region ("Town and Postcode swapped").
- The pack option tooltip shows source URL, retrieved date, `effective_from` and message versions;
  the link opens the source in a new tab with the external-link icon and the words "opens in a new
  tab".
- The sha256 copy button copies the full hash.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Move through drop zone button, mapping Selects, pack, form, actions | Page |
| `Enter` / `Space` | Open the file chooser from the drop zone button | Drop zone |
| `Space` / `Enter` / `Arrow Down` | Open a Select | Select |
| `Arrow Up` / `Arrow Down`, type to search | Move through options | Open Select |
| `Arrow Left` / `Arrow Right` | Change target form | Radio group |
| `Ctrl+Enter` (`Cmd+Enter` on macOS) | Start the check (same as the primary action) | Page, when the form is valid |
| `Esc` | Close an open Select or tooltip | Select, tooltip |

## Copy

| Key | en |
|---|---|
| `upload.page.title` | Upload a file |
| `upload.dropZone.heading` | Upload a file |
| `upload.dropZone.choose` | Choose a file |
| `upload.dropZone.dragHint` | or drop it here |
| `upload.dropZone.formats` | CSV, XLSX, pain.001 (.001.03, .001.09, .001.12) or MT101 |
| `upload.dropZone.limit` | Up to {{limit}} |
| `upload.dropZone.keptUnchanged` | The original file is kept unchanged. Uploads are deleted after 30 days. |
| `upload.dropZone.sample` | Or use a sample file |
| `upload.dropZone.sampleList` | Synthetic supplier list (CSV) |
| `upload.dropZone.samplePayment` | Synthetic payment file (pain.001.001.09) |
| `upload.detect.title` | What we found |
| `upload.detect.file` | File |
| `upload.detect.size` | Size |
| `upload.detect.sha256` | SHA-256 |
| `upload.detect.copyHash` | Copy full SHA-256 |
| `upload.detect.format` | Format |
| `upload.detect.encoding` | Encoding |
| `upload.detect.delimiter` | Delimiter |
| `upload.detect.lineEnding` | Line ending |
| `upload.detect.rows` | Rows |
| `upload.detect.transactions` | Transactions |
| `upload.progress.uploading` | Uploading {{file}} |
| `upload.progress.reading` | Reading the file: detecting format and encoding |
| `upload.progress.matchingColumns` | Matching columns |
| `upload.mapping.title` | Columns |
| `upload.mapping.input` | 4x35 input |
| `upload.mapping.source` | Column in your file |
| `upload.mapping.confidence` | Match |
| `upload.mapping.samples` | Sample values |
| `upload.mapping.notMapped` | Not mapped |
| `upload.mapping.high` | High |
| `upload.mapping.medium` | Medium |
| `upload.mapping.low` | Low |
| `upload.mapping.checkThis` | Check this mapping |
| `upload.mapping.swapped` | {{first}} and {{second}} swapped |
| `upload.mapping.fixedByFormat` | The format fixes these fields. They are shown for reference. |
| `upload.mapping.name` | Name |
| `upload.mapping.addressLine` | Address line {{n}} |
| `upload.mapping.postcode` | Postcode |
| `upload.mapping.town` | Town |
| `upload.mapping.country` | Country |
| `upload.mapping.account` | IBAN or account |
| `upload.mapping.partyRole` | Party role |
| `upload.pack.label` | Bank pack |
| `upload.pack.option` | {{pack}} · {{source}} · retrieved {{date}} |
| `upload.pack.effectiveFrom` | Effective from: {{date}} |
| `upload.pack.effectiveNotSet` | Effective from: not set |
| `upload.pack.sourceLink` | Open the source (opens in a new tab) |
| `upload.form.label` | Target form |
| `upload.form.structured` | Structured |
| `upload.form.structuredHint` | Each part of the address in its own ISO 20022 element. |
| `upload.form.hybrid` | Hybrid |
| `upload.form.hybridHint` | Town and country are required; at most 2 address lines; nothing repeated. |
| `upload.version.label` | Message version |
| `upload.version.pain03Note` | pain.001.001.03 has no elements for building name, floor, post box, room, town location or district. Where the pack allows, those go to address lines; otherwise they become findings. |
| `upload.llm.off` | Span labeller: off for this workspace |
| `upload.llm.on` | Span labeller: on (labels and substrings only; values always come from your file) |
| `upload.actions.check` | Check {{count}} records against {{pack}} |
| `upload.actions.chooseAnother` | Choose another file |
| `upload.actions.mapRequired` | Map at least the address lines or the country to continue. |
| `upload.error.unsupported` | This file type is not supported. Upload CSV, XLSX, pain.001 (.001.03, .001.09, .001.12) or MT101. |
| `upload.error.tooLarge` | This file is {{size}}. The limit is {{limit}}. |
| `upload.error.doctype` | This XML file declares a DOCTYPE, which 4x35 does not read for safety. Export the file again without it. |
| `upload.error.encoding` | 4x35 could not tell how this file's text is encoded. Save it as UTF-8 and upload again. |
| `upload.partial.unreadableRows` | {{count}} rows could not be read and are listed in the health report. The other rows can be checked. |
| `upload.partial.viewRows` | View unreadable rows |
| `upload.partial.duplicate` | You uploaded this file with the same pack and form on {{date}}. |
| `upload.partial.openExisting` | Open that batch |
| `upload.success.toast` | Upload saved. Checking against {{pack}}. |

### Added for the thin slice (M1-07)

| Key | en |
|---|---|
| `upload.dropZone.formatsCsv` | CSV in UTF-8, with a header row |
| `upload.columns.hint` | 4x35 reads the columns named name, address1 to address4 and country. At least one address column is needed. Other columns stay in your file and are not read. |
| `upload.pack.fixed` | Checked against {{pack}}: structural checks only; no bank rules. |
| `upload.selected.label` | Chosen file |
| `upload.selected.summary` | {{file}} · {{size}} |
| `upload.actions.uploadAndCheck` | Upload and check |
| `upload.actions.uploading` | Uploading |
| `upload.error.noFile` | Choose a file first. |
| `upload.error.notCsv` | This version reads CSV files only. Save the list as CSV UTF-8 and upload it again. |
| `upload.error.notUtf8` | This file is not UTF-8 text. Save it as CSV UTF-8 and upload it again. |

### Added for column mapping (M2-05)

| Key | en |
|---|---|
| `upload.columns.review` | For a CSV or XLSX list, the next step shows which column holds what; you confirm it and choose the pack and the target form there. |
| `upload.pack.paymentFiles` | Payment files (pain.001, MT101) are read by their format and checked against {{pack}}. |
| `mapping.page.title` | Map columns |
| `mapping.page.lead` | Check what each column holds, then choose the pack and the target form. Your file is not changed. |
| `mapping.summary.title` | What we found |
| `mapping.summary.file` | File |
| `mapping.summary.format` | Format |
| `mapping.summary.rows` | Rows |
| `mapping.summary.formatCsv` | CSV |
| `mapping.summary.formatXlsx` | Excel workbook (.xlsx) |
| `mapping.summary.formatPain001` | pain.001 payment file |
| `mapping.summary.formatMt101` | MT101 payment file |
| `mapping.sheet.label` | Sheet |
| `mapping.sheet.hint` | 4x35 reads one sheet. The first sheet with a header row is chosen for you. |
| `mapping.table.caption` | The columns of your file and the 4x35 input each one fills |
| `mapping.table.column` | Column in your file |
| `mapping.table.samples` | Sample values |
| `mapping.table.role` | 4x35 input |
| `mapping.table.match` | Match |
| `mapping.column.unnamed` | Column {{n}} (no name) |
| `mapping.column.roleLabel` | 4x35 input for {{column}} |
| `mapping.column.noSamples` | No values in the first rows |
| `mapping.role.name` | Name |
| `mapping.role.addressLine1` | Address line 1 |
| `mapping.role.addressLine2` | Address line 2 |
| `mapping.role.addressLine3` | Address line 3 |
| `mapping.role.addressLine4` | Address line 4 |
| `mapping.role.street` | Street |
| `mapping.role.buildingNumber` | Building number |
| `mapping.role.postcode` | Postcode |
| `mapping.role.town` | Town |
| `mapping.role.region` | Region or state |
| `mapping.role.country` | Country |
| `mapping.role.iban` | IBAN |
| `mapping.role.account` | Account number |
| `mapping.role.ignore` | Not read |
| `mapping.reason.header` | The column name matches. |
| `mapping.reason.ibanChecksum` | The values are IBANs with a valid checksum. |
| `mapping.reason.countryCodes` | The values are two-letter country codes. |
| `mapping.reason.position` | The column has no name, so 4x35 guessed from its position. |
| `mapping.reason.noMatch` | 4x35 found no match for this column. |
| `mapping.reason.taken` | Another column already fills this input. |
| `mapping.reason.chosen` | You chose this input. |
| `mapping.swapped` | {{first}} and {{second}} swapped inputs. |
| `mapping.empty.title` | No columns found |
| `mapping.empty.body` | 4x35 found no header row in this file. Put the column names in the first row and upload the file again. |
| `mapping.pack.option` | {{title}} · {{effective}} |
| `mapping.pack.hint` | Results say what was checked against {{pack}}. They are not a bank's decision. |
| `mapping.form.notAllowed` | Not allowed by this pack |
| `mapping.actions.shortcut` | Shortcut: Ctrl+Enter (⌘+Enter on macOS). |
| `mapping.actions.checking` | Starting the check |
| `mapping.error.addressOrder` | Number the address lines from 1 without a gap. |
| `mapping.error.form` | This pack does not allow the chosen target form. Choose the other form or another pack. |
| `mapping.error.pack` | This pack is no longer available. Choose another pack. |
| `mapping.error.sheet` | This sheet has no header row 4x35 can read. Choose another sheet. |
| `mapping.error.unreadable` | 4x35 could not read this file for a preview. Upload it again. |
| `mapping.error.notAwaiting` | This batch is no longer waiting for its columns. Open its status to see where it is. |
| `mapping.duplicate` | This file was already checked against the same pack and target form. |
| `mapping.readOnly.confirmed` | These columns were confirmed. The batch is being checked with them. |
| `mapping.readOnly.status` | Open the batch status |
| `mapping.page.titleFixed` | How this file is read |
| `mapping.page.leadFixed` | A payment file has no columns to map: 4x35 reads the debtor and creditor addresses from the elements its format defines. |
| `mapping.page.leadConfirmed` | The columns 4x35 reads from your file, as they were confirmed. |
| `mapping.readOnly.fixed` | Nothing to confirm here. The file is checked against {{pack}}. |
| `appShell.table.nextMapping` | Map the columns |
| `batchStatus.mapping.pending` | This file is waiting for you to confirm its columns, pack and target form. |

## Accessibility

- The drop zone is a real file `input` with a visible `label` button; drag and drop is an
  enhancement, never the only path (WCAG 2.5.7: no dragging required).
- Sample values render with `dir="auto"` and in `--font-mono` so mixed scripts (for example
  Japanese, Hindi, Arabic samples) display in their own direction and font fallbacks.
- Confidence is a text band, not a colour; low-confidence rows add a `review` badge with a label.
- Each mapping Select has an accessible name that includes the input ("Column in your file for
  Town").
- The sticky summary panel at 1440 follows the table in DOM order, so reading order is mapping then
  decision; it never overlaps content at 200% zoom (it unsticks below 1024px).
- Progress uses ProgressPanel (`role="status"`, polite, throttled); detection results are announced
  once as a summary ("Found 500 rows, UTF-8, comma-separated").
- Targets: 44px at 375 and 768; 24px minimum at 1440.

## Thin slice (M1-07)

What ticket M1-07 (issue #20) builds of this spec. Where this section and the sections above
differ, this section wins until the deferred work lands.

### Built now

An **upload panel** on the workspace home `/w/:workspaceId` (`section` with `id="upload"`, `h2`
"Upload a file" from `upload.dropZone.heading`), not a separate `/upload` route. Reviewers and
owners both see it. In order:

1. `upload.dropZone.formatsCsv` and `upload.dropZone.limit` (`limit` = "10 MB", formatted by the
   locale), then the column rule `upload.columns.hint` with the header names in mono.
2. The pack line `upload.pack.fixed` (`pack` = `core-minimal@0.1.0`, mono). There is no pack
   Select: the pack is fixed in M1.
3. **Target form**: `fieldset` with legend `upload.form.label`, radios Structured and Hybrid with
   their hints (`upload.form.structured`, `upload.form.structuredHint`, `upload.form.hybrid`,
   `upload.form.hybridHint`). **Hybrid is checked by default.**
4. **File**: a visible "Choose a file" button (`upload.dropZone.choose`) that is the `label` of a
   file `input` (`accept=".csv,text/csv"`). Once chosen, the line `upload.selected.label`:
   `upload.selected.summary` (file name with `dir="auto"`, size from the locale) appears under
   the button, and the button's text becomes `upload.actions.chooseAnother`.
5. `upload.dropZone.keptUnchanged`.
6. Primary Button **"Upload and check"** (`upload.actions.uploadAndCheck`). Choosing a file does
   not upload by itself in M1: with no detection or mapping step to confirm, this button is the
   moment the person commits the form choice and the file together.

`POST /api/v1/workspaces/{id}/batches` (multipart: file, `form` = `hybrid` or `structured`; pack
`core-minimal@0.1.0`). Columns are detected on the server from the header names; there is no
mapping table. A file without address columns is accepted and then fails in the parse step; its
reason shows on the batch status screen (`batchStatus.reason.noAddressColumns`), not here.

### Deferred

- Detection summary (format, encoding, delimiter, line ending, rows) and other encodings: M2-01.
- XLSX: M2-02. pain.001: M2-03. MT101: M2-04.
- Column mapping table, confidence bands and swaps, `Ctrl+Enter`: M2-05.
- Pack Select, source and effective-from tooltip: M2-06 and the pack tickets (M2-07 to M2-09).
- Span labeller status line: M2-14.
- Drag and drop onto the panel, and the judge-sandbox sample files: M2-24 (the file button is the
  only path in M1, which also satisfies WCAG 2.5.7).
- Upload size and rate limits enforced with their own messages, content sniffing: M1-08 (until
  then the client checks 10 MB and the server's 413 maps to `upload.error.tooLarge`).

### States (thin)

- **Empty**: Hybrid checked, no file chosen, primary button enabled.
- **Loading**: the primary button shows "Uploading" (`upload.actions.uploading`) in its loading
  state; the radios and file button are disabled; a polite status line under the button reads
  `upload.progress.uploading` with the file name. If the builder uses `XMLHttpRequest` upload
  progress, a determinate ProgressPanel may replace the line; the named line is the minimum.
- **Error** (inline under the panel title, `role="alert"`, the file stays chosen unless it is the
  cause):
  - No file: `upload.error.noFile`, focus to the file button.
  - Not `.csv` (checked on choose, before upload): `upload.error.notCsv`.
  - Over 10 MB (checked on choose; also the server's 413): `upload.error.tooLarge` with both sizes.
  - Not UTF-8: in M1-07 the server accepts the upload and the parse step fails the batch with
    `csv.not_utf8` (shown on batch status). If the upload itself is refused for that reason (M1-08
    sniffing), show `upload.error.notUtf8`.
  - 403: `components.errorState.forbidden`. Other problem+json: ErrorState with trace id and
    "Try again".
- **Partial: duplicate** (the server answers 200 with an existing batch instead of 201): no
  navigation. A `review`-icon note in the panel: `upload.partial.duplicate` (`date` = that batch's
  upload time), the primary link `upload.partial.openExisting` (to that batch's next step: status
  if still running, the report if ready) and `upload.actions.chooseAnother`. Focus moves to the
  note.
- **Success** (201): navigate to `/w/:workspaceId/batches/:batchId` (batch status) with the Toast
  `upload.success.toast` (`pack` = `core-minimal@0.1.0`); focus on that page's `h1`. The batches
  list on the home shows the new row on return.

### Keyboard path

From "Upload a file" (top of the home) or the empty-state action, focus lands on the checked radio
(Hybrid). `Arrow Up` / `Arrow Down` (or Left / Right) change the form; `Tab` to "Choose a file";
`Enter` or `Space` opens the system file chooser; `Tab` to "Upload and check"; `Enter` submits.

### Mobile and widths

- **375**: the panel is full width after the batches list; "Choose a file" and "Upload and check"
  are full-width 48px buttons; each radio option is a 44px-high row with its hint below; the chosen
  file name wraps.
- **768**: the panel in the 720px column; buttons at natural width, left aligned.
- **1440**: the panel heads the right column (4/12) of the workspace home, above the invite panel;
  the radios stack; buttons full width of the column.

## Column mapping (M2-05)

What ticket M2-05 (issue #27) builds of the "Mapping and pack" step. Where this section and the
sections above differ, this section wins until the deferred work lands.

### Flow

The upload panel on the workspace home stays (Thin slice above) and now takes CSV, XLSX, pain.001
and MT101 files. A CSV or XLSX upload goes to `/w/:workspaceId/batches/:batchId/mapping`; a payment
file goes straight to batch status (its format fixes the mapping). The upload panel's column hint
becomes `upload.columns.review` and its pack line `upload.pack.paymentFiles`.

### Layout

One table row per **source column** (the ticket's model: each column of the file gets a 4x35
input), not one row per 4x35 input. `h1` `mapping.page.title`, lead `mapping.page.lead`.

- **Columns** (`mapping.table.caption`): Column in your file (the header, or
  `mapping.column.unnamed`), Sample values (up to three, mono, `dir="auto"`, one per line, or
  `mapping.column.noSamples`), 4x35 input (Select, accessible name `mapping.column.roleLabel`,
  `data-testid="mapping-role-<column index>"`), Match (the confidence band `upload.mapping.high` /
  `medium` / `low` as text plus the reason sentence `mapping.reason.*`; a low band adds the `review`
  badge `upload.mapping.checkThis`; `Not read` rows show the reason only).
- **Summary panel**: `mapping.summary.title` with file name, format and rows; the Sheet Select
  (XLSX only, `mapping.sheet.hint`); the Pack Select (`data-testid="mapping-pack"`; option label
  `<pack>@<version>` in mono, description `mapping.pack.option` with `upload.pack.effectiveFrom` /
  `upload.pack.effectiveNotSet`; hint `mapping.pack.hint`); Target form radios
  (`data-testid="mapping-form"` on the fieldset; a form the pack does not allow is disabled with
  `mapping.form.notAllowed`); the primary button `upload.actions.check`
  (`data-testid="mapping-confirm"`) and `mapping.actions.shortcut` under it.
- **375**: one card per source column (header, samples, Select full width 48px, match line); the
  summary panel follows the cards; the primary button is full width at the end (not sticky).
- **768**: the table in the 720px column, samples in their own column; summary panel below.
- **1440**: two columns: table 8/12, summary panel 4/12 on the right, sticky from 1024px up; DOM
  order is table then panel.

### Interactions

- Choosing an input another column already fills gives that column this column's previous input
  (a swap) and says `mapping.swapped` in a polite live region.
- Changing the sheet reloads the columns and suggestions for that sheet.
- `Ctrl+Enter` / `Cmd+Enter` anywhere on the page starts the check (same as the primary button).
- Before sending, the page checks the map: no address part and no country gives
  `upload.actions.mapRequired`; address lines with a gap give `mapping.error.addressOrder`; the
  message is `role="alert"` under the button and focus moves to it.
- Success (200): the batch status page with the Toast `upload.success.toast` (`pack` = the chosen
  `<pack>@<version>`).

### States

- **Loading**: the table region `aria-busy`, four Skeleton rows and the caption
  `upload.progress.matchingColumns`; the summary panel shows Skeleton lines.
- **Empty** (no columns): EmptyState `mapping.empty.title` / `mapping.empty.body` with the action
  `upload.actions.chooseAnother` (back to the workspace home's upload panel).
- **Error** (GET fails): ErrorState with trace id and "Try again"; a 422 says
  `mapping.error.sheet` (XLSX sheet without a header row; the Sheet Select stays usable) or
  `mapping.error.unreadable`.
- **Confirm errors**: 409 duplicate: `mapping.duplicate` with the link `upload.partial.openExisting`
  to that batch; 409 otherwise: `mapping.error.notAwaiting` with `mapping.readOnly.status`; 422:
  `mapping.error.form`, `mapping.error.pack` or `mapping.error.sheet`; other problems: ErrorState.
- **Read-only** (the batch is past `uploaded`): the table shows the confirmed inputs as text,
  `mapping.readOnly.confirmed`, and the link `mapping.readOnly.status`, under the lead
  `mapping.page.leadConfirmed`. A payment file has no columns: `h1` `mapping.page.titleFixed`, lead
  `mapping.page.leadFixed`, the notice `mapping.readOnly.fixed` (neutral info icon) and the link
  `mapping.readOnly.status`; its summary panel shows the file and `upload.pack.fixed`.
- **Batch status** of a batch still waiting for its map: `batchStatus.mapping.pending` and the link
  `appShell.table.nextMapping`; the batches table's next step is the same link.

### Deferred

- Detection summary details (encoding, delimiter, line ending, sha256 copy): M2-24 / later polish.
- Span labeller status line: M2-14. Pack source tooltip with links: M2-06 follow-up.
- Saved mapping templates: not planned (backlog).
