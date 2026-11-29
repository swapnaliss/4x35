# Batch status

Serves first: **AP clerk** and **payroll specialist** waiting for a check to finish, then the
**hackathon judge** watching the file move from upload to report (the "live, not refresh" moment).
Route: `/w/:workspaceId/batches/:batchId`. Written for M1-07 (issue #20); M2 widens the steps when
town, street and postcode structuring arrive.

## Purpose

Show what is happening to one uploaded file, as it happens: which step it is on, how many records
are done, whether any job is waiting, retrying or stopped, and, when it ends, either the way to the
health report or the reason it stopped. The person can leave and come back; nothing depends on
keeping the page open.

## Layout

Top to bottom, inside the app shell (breadcrumb "Batches / Batch {{hash}}", see
[`app-shell.md`](app-shell.md#thin-slice-m1-07)):

1. **Header**: `h1` "Batch status"; a meta line: uploaded time (local, time zone on hover), SHA-256
   first 12 characters in mono with a copy button (copies all 64), target form ("Hybrid form"), and
   the pack line "Checked against `core-minimal@0.1.0`: structural checks only; no bank rules."
2. **ProgressPanel** (the one live element): label "Reading and checking the file", the current
   step, done / total when known, last-updated time, the batch StatusBadge.
3. **Records** table: one row per record status that has at least one record (plain label and
   count, tabular numerals). Hidden until the parse step has counted rows.
4. **Jobs** line: "Jobs: 2 waiting, 1 running, 0 retrying, 0 stopped" in muted text, always
   visible while the batch is active; notes for retrying or stopped jobs below it.
5. **Next step**: when ready, the primary link "Open the health report"; when failed, the reason
   and the link "Upload another file".

Batch state to step and badge (the same mapping the batches table uses):

| Batch state | Step shown | StatusBadge | done / total |
|---|---|---|---|
| `uploaded` | Step 1 of 2: Waiting to start reading | `running` | indeterminate |
| `parsing` | Step 1 of 2: Reading rows | `running` | indeterminate (rows not counted yet) |
| `parsed` | Step 2 of 2: Proposing countries and checking records | `running` | 0 of records |
| `structuring` | Step 2 of 2: Proposing countries and checking records | `running` | records no longer `pending` of all records |
| `ready_for_review` | Done | `review` (label "Needs review", fixed vocabulary) | all of all |
| `failed` | The step it stopped at | `fail` | as last known |

### 375

Single column, 16px gutters. The meta line wraps into a short list (time, hash, form, pack), each
on its own line; the hash copy button is 44 x 44. The ProgressPanel fills the width. The Records
table stays a two-column table (label, count), which fits at 320px. "Open the health report" is a
full-width primary button-styled link, 48px high, directly under the panel.

### 768

Single column at 720px. Meta line on two lines. Records table and Jobs line side by side under the
panel (Records 60%, Jobs 40%).

### 1440

Content max width 960px (this page is short; a full-width panel reads as empty). The meta line on
one line. Records table and Jobs line side by side under the panel. The next-step link sits at the
right end of the panel's last row.

## Components

ProgressPanel (running, stalled, failed, completed), StatusBadge (`running`, `review`, `fail`),
Table (plain `table`, captioned), Button (secondary, copy hash), a link styled as a primary Button,
ErrorState, Skeleton, Toast (hash copied is a polite live-region message, not a toast).

## States

### Empty

Not reachable as an empty page: a batch always exists once its route opens. Before the parse step
has counted rows, the Records table is replaced by the muted line "Rows are counted when reading
finishes."

### Loading

First load: the header renders the `h1` at once; the panel area shows two Skeleton lines with the
caption "Loading batch status". After 10 s without an answer the caption becomes "Still loading.
The server is slow to answer." Then polling: `GET /api/v1/workspaces/{id}/batches/{batchId}/status`
every 2 s while the batch is `uploaded`, `parsing`, `parsed` or `structuring`; polling pauses while
the tab is hidden and resumes (with an immediate request) when it is visible again. It stops for
good on `ready_for_review` or `failed`.

### Error

- **The batch failed** (`failed`): the ProgressPanel shows its failed state, "Stopped at step
  {{current}}: {{reason}}", with the StatusBadge `fail`. The reason comes from the stored reason
  code (`failureReason` in the status response), mapped by the table below; the raw code
  is never shown as the message. Under it: "Nothing was changed. The uploaded file
  is kept as it was." and the link "Upload another file" (to the upload form on the workspace home).
  The case the M1-07 acceptance test uses, a CSV without address columns, reads: "Stopped at step 1:
  The file has no address columns. 4x35 looks for columns named address1 to address4 in the header
  row, and found none. Rename the columns and upload the file again."

  | Stored `failureReason` | Copy | Step |
  |---|---|---|
  | `csv.no_address_columns` | `batchStatus.reason.noAddressColumns` | 1 |
  | `csv.not_utf8` | `batchStatus.reason.notUtf8` | 1 |
  | anything else, or null | `batchStatus.reason.unknown` (`batchId` in mono) | last known |

  A new code needs a new `batchStatus.reason.*` key in this table before it ships.
- **The batch is not found** (404, or a batch id from another workspace): ErrorState in place of
  the page, "This batch does not exist in this workspace.", with the link "Back to batches". No
  detail reveals whether it exists elsewhere.
- **A poll fails** (network or 5xx) after the page has data: the last values stay on screen, the
  panel's updated time stops, and a muted line under it says "Could not reach the server. Trying
  again in {{seconds}} seconds." Polling continues every 2 s; after 5 failures in a row it backs
  off to 10 s and the line says so. A 401 ends the session as the shell describes.

### Partial

- **Jobs retrying** (`jobs.failed > 0`, batch still active): a note under the Jobs line with the
  `warning` icon and text: "{{count}} jobs failed once and will be retried automatically." The
  panel keeps running.
- **Jobs stopped** (`jobs.dead > 0`, batch not yet `failed`): a note with the `fail` icon: "{{count}}
  jobs stopped after their last retry, so this batch cannot finish on its own. Ask your workspace
  owner to look at batch {{batchId}}." The batch id is in mono and selectable.
- **Stalled** (no change in any count for 30 s while active): the ProgressPanel's stalled state,
  "No update for {{seconds}} seconds. The job is still queued; you can leave this page."

### Success

`ready_for_review`: the ProgressPanel shows its completed state (StatusBadge `review`, "Done in
{{duration}}" when the server gives start and end times; otherwise the duration line is left out,
never guessed). A polite announcement, once: "Checking finished. The health report is ready." The
primary link "Open the health report" appears under the panel. The page does not navigate by
itself and does not move focus: the person decides when to go.

## Interactions

- Upload success lands here (from the workspace home) with the Toast `upload.success.toast`.
- Copy hash copies the full 64-character SHA-256 and announces "SHA-256 copied" politely.
- Records table rows are text only in M1 (no review queue to link to; links arrive with M2-18).
- "Upload another file" goes to `/w/:workspaceId#upload` and focuses the first control of the
  upload form.
- Leaving and returning re-reads the status at once; nothing is cached across visits.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Breadcrumb, copy hash, next-step link | Page |
| `Enter` | Follow the focused link | Links |
| `Enter` / `Space` | Copy the hash | Copy button |

Focus order: skip link, top bar, breadcrumb, `h1` (focused on arrival, `tabindex="-1"`), copy hash,
then the next-step link once it exists. The ProgressPanel and the tables have no focusable parts.

## Copy

| Key | en |
|---|---|
| `batchStatus.page.title` | Batch status |
| `batchStatus.meta.uploaded` | Uploaded {{time}} |
| `batchStatus.meta.sha256` | SHA-256 {{hash}} |
| `batchStatus.meta.copyHash` | Copy full SHA-256 |
| `batchStatus.meta.hashCopied` | SHA-256 copied |
| `batchStatus.meta.hashLabel` | SHA-256 starting {{hash}} |
| `batchStatus.meta.formHybrid` | Hybrid form |
| `batchStatus.meta.formStructured` | Structured form |
| `batchStatus.meta.pack` | Checked against {{pack}}: structural checks only; no bank rules. |
| `batchStatus.progress.label` | Reading and checking the file |
| `batchStatus.step.queued` | Waiting to start reading |
| `batchStatus.step.parsing` | Reading rows |
| `batchStatus.step.structuring` | Proposing countries and checking records |
| `batchStatus.step.done` | Done |
| `batchStatus.loading.status` | Loading batch status |
| `batchStatus.loading.slow` | Still loading. The server is slow to answer. |
| `batchStatus.records.title` | Records |
| `batchStatus.records.caption` | Records in this batch by status |
| `batchStatus.records.status` | Status |
| `batchStatus.records.count` | Records |
| `batchStatus.records.notCounted` | Rows are counted when reading finishes. |
| `batchStatus.records.pending` | Waiting to be checked |
| `batchStatus.records.proposed` | Proposal made |
| `batchStatus.records.autoApprovable` | Proposal taken only from your file's text |
| `batchStatus.records.needsReview` | Needs review |
| `batchStatus.records.alreadyValid` | Already structured |
| `batchStatus.records.approved` | Approved |
| `batchStatus.records.edited` | Edited and approved |
| `batchStatus.records.unknown` | Marked unknown |
| `batchStatus.jobs.summary` | Jobs: {{queued}} waiting, {{active}} running, {{failed}} retrying, {{dead}} stopped |
| `batchStatus.jobs.retrying` | {{count}} jobs failed once and will be retried automatically. |
| `batchStatus.jobs.dead` | {{count}} jobs stopped after their last retry, so this batch cannot finish on its own. Ask your workspace owner to look at batch {{batchId}}. |
| `batchStatus.poll.offline` | Could not reach the server. Trying again in {{seconds}} seconds. |
| `batchStatus.done.announce` | Checking finished. The health report is ready. |
| `batchStatus.done.openReport` | Open the health report |
| `batchStatus.failed.unchanged` | Nothing was changed. The uploaded file is kept as it was. |
| `batchStatus.failed.uploadAnother` | Upload another file |
| `batchStatus.reason.noAddressColumns` | The file has no address columns. 4x35 looks for columns named address1 to address4 in the header row, and found none. Rename the columns and upload the file again. |
| `batchStatus.reason.notUtf8` | The file is not UTF-8 text. Save it as CSV UTF-8 and upload it again. |
| `batchStatus.reason.unknown` | The server did not record why. Upload the file again; if it stops again, ask your workspace owner to look at batch {{batchId}}. |
| `batchStatus.notFound.title` | This batch does not exist in this workspace. |
| `batchStatus.notFound.back` | Back to batches |

## Accessibility

- One `h1` ("Batch status"); `document.title` is "Batch status · {{hash}} · 4x35".
- The ProgressPanel is the only live region on the page (`role="status"`, polite). Announcements are
  throttled to one per 10 s and on a step change; the 2 s polls update the text silently in
  between. The end (ready or failed) is announced once.
- The failed state is announced once, assertively (`role="alert"` on the reason line), because it
  needs action.
- Every status carries icon + label + colour (StatusBadge); the jobs notes carry their icon and
  full text, never colour alone.
- The hash is mono with `aria-label` `batchStatus.meta.hashLabel`; the batch id in the stopped-jobs
  note is selectable text.
- Record and job counts use tabular numerals and the locale's thousands separator.
- Targets: 44px at 375 and 768, 24px minimum at 1440. No horizontal scroll at 320px or 400% zoom;
  the hash wraps.
- Motion: the running icon stops rotating under `prefers-reduced-motion: reduce`.
