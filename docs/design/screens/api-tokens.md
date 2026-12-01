# API tokens

Serves first: the **workspace owner** who connects an app or script to 4x35 (a treasury analyst or
ERP admin wiring the ERP export, a payroll bureau's developer, the person setting up the Kiro Crew
app), on a desktop at 1440. Then the **hackathon judge**, who signs in to a sandbox as an owner and
may open this page to see how the Crew app gets in: it must explain itself in one sentence. Written
for M3-01 (issue #50). Reviewers never see it.

Route: `/w/:workspaceId/settings/tokens` (TanStack path `/w/$workspaceId/settings/tokens`, file
`apps/web/src/routes/settings/tokens.tsx`). Linked from the workspace home, for owners only.

APIs:
- `POST /api/v1/workspaces/{id}/tokens {scopes, expiresInDays}` returns 201
  `{id, token, prefix, scopes, expiresAt, createdAt}`. Sent with the CSRF token and an
  `Idempotency-Key` (ADR 0005), one key per submit attempt.
- `GET /api/v1/workspaces/{id}/tokens` returns
  `{tokens: [{id, prefix, scopes, expiresAt, createdAt, lastUsedAt, revokedAt}]}`.
- `DELETE /api/v1/workspaces/{id}/tokens/{tokenId}` returns 204.

Errors are RFC 9457 problem+json, rendered by ErrorState.

## Purpose

Let an owner give an app or script its own key to the API for this workspace. The owner chooses
what the key can do (scopes) and when it stops working (expiry), sees the full value once, and can
revoke it at any time. The page shows every token the workspace has had, including expired and
revoked ones, so the owner can see which keys exist and when each was last used.

## Layout

Inside the app shell. Breadcrumb `nav` ("Batches / API tokens", the current page with
`aria-current="page"`). Then, in DOM and reading order:

1. **Header**: `h1` "API tokens" (`tabindex="-1"`, focus target on arrival), the intro sentence, and
   a link "API description (OpenAPI)" to `/api/v1/openapi.json` (opens in the same tab; it is a
   JSON document, so the link says so in its hint).
2. **Tokens** section (`section`, `aria-labelledby` its `h2` "Tokens"): the tokens table, or its
   empty, loading or error state.
3. **Create a token** section (`section`, `aria-labelledby` its `h2`): a `--color-surface` panel
   with the create form. After a token is created, the form is replaced in place by the
   **new-token panel** (below), the copy-once view.

The page has one primary Button at a time: "Create token" while the form shows, "Copy token" while
the new-token panel shows. Row "Revoke" buttons are `secondary`; only the confirmation dialog uses
`danger`.

### Create form

- **Scopes**: a `fieldset` with `legend` "Scopes" and the hint "Choose only what the app needs."
  under the legend. Four native checkboxes, none checked by default (the owner picks on purpose).
  Each option leads with plain words and shows the scope code in mono beside it, with a one-line
  hint below (tied by `aria-describedby`):

  | Code (mono) | Label | Hint |
  |---|---|---|
  | `batches:upload` | Upload payment files | Start a new batch by sending a file. |
  | `batches:read_summary` | Read batch summaries | Batch lists, status and health reports. |
  | `records:read` | Read records | Original lines, proposed fields and the reason for each. |
  | `records:edit` | Edit record fields | Edits arrive as External values. A reviewer must approve each one in 4x35; they are never approved automatically. |

  The order is fixed (as above). There is no "select all".
- **Expiry**: one Input, `type="text"`, `inputmode="numeric"`, label "Expires after (days)",
  default value `30`. Hint below: "1 to 90 days. This token expires on {{date}}." The date is the
  local date of now + the entered days, recomputed as the value changes (it is part of the hint, so
  it is read when the field is focused; it is not a live region). While the value is not a whole
  number from 1 to 90, the hint drops the date ("1 to 90 days.").
  A text input with `inputmode="numeric"` is chosen over `type="number"` so the value is never
  silently changed by a scroll wheel or arrow key, and over a select so any day count the API
  accepts can be entered; the default covers most cases with no typing.
- **Create token** (primary Button). Loading label "Creating token".

### New-token panel (copy once)

Replaces the create form in the same section, so it sits where the owner's eyes already are:

- `h3` "Your new token" (`tabindex="-1"`; focus moves here after create).
- A `warning` note (StatusBadge `warning` icon + text, `role="note"`): "This token is shown only
  once. Copy it now and store it where your app keeps secrets. 4x35 keeps only a hash of it, so it
  cannot show it again. If you lose it, revoke it and create a new one."
- The token: a read-only `textarea` labelled "Token", `--font-mono`, `--text-base`, 2 rows,
  `resize: none`, `overflow-wrap: anywhere`, `spellcheck="false"`, `autocomplete="off"`,
  `autocorrect="off"`, `autocapitalize="off"`, `translate="no"`. It holds the full
  `4x35_` + 43-character value (48 characters) and wraps rather than scrolling. Focusing it selects
  the whole value.
- "Copy token" (primary Button) beside the textarea at 768 and 1440, under it at 375.
- Facts, muted `--text-sm`: "Scopes: {{scopes}}" (codes in mono, joined with the locale's list
  format) and "Expires on {{date}}." (local date and time; time zone on hover).
- Usage line: "Send it in the Authorization header of each request: Bearer, a space, then the
  token." The header name `Authorization` and the word `Bearer` render in mono.
- "Done" (secondary Button). It clears the token from memory, resets the form to its defaults (no
  scope checked, 30 days) and moves focus to the first scope checkbox.

This is a panel in the page, not a modal Dialog. A modal would close on `Esc` or a scrim click and
lose a value that can never be shown again; the panel only goes away on "Done", a route change or a
reload. It is the same pattern as the invite link in [`workspace-admin.md`](workspace-admin.md),
and it satisfies the ticket's "copy-once dialog".

### Tokens table

Plain `table` (rows are not a keyboard grid). Caption above the scroll area: "Tokens for
{{workspace}}" and, after it in muted text, "Active: {{count}}".

Order: active tokens first, newest created first; then expired and revoked tokens, newest created
first. The list does not page (a workspace has few tokens); if the API later pages, add "Load more"
as on the batches home.

Columns (1440): Token, Scopes, Created, Expires, Last used, Status, and a final Actions column whose
header is visually hidden.

- **Token**: the prefix in mono followed by an ellipsis, `4x35_k7Q…` (the API's `prefix` is the first
  8 characters). The cell is a row header (`th scope="row"`, `tabindex="-1"` so focus can land on
  it after a revoke). Its accessible text is "Token starting 4x35_k7Q"; the visible ellipsis is
  `aria-hidden`.
- **Scopes**: each code in mono on its own line (`batches:upload`). The create form taught the plain
  words; the people who read this column call the API.
- **Created**: local date and time.
- **Expires**: local date and time; for active tokens a second muted line "Days left: {{count}}".
- **Last used**: local date and time, or "Never".
- **Status**: one of three token states, derived at render from the server's timestamps:
  `revokedAt` set = Revoked (wins), else `expiresAt` in the past = Expired, else Active. Revoked
  rows add a second muted line "Revoked on {{date}}".
- **Actions**: "Revoke" (secondary Button, accessible name "Revoke token starting {{prefix}}") on
  active rows only. Expired and revoked rows stay in the table with an empty Actions cell.

Expired and revoked rows render their text in `--color-text-muted` (which keeps 4.5:1); the status
label says why, so the muting is never the only signal.

**Token status is not a batch or record status.** It does not use the seven-status StatusBadge
palette (an active token is not a `pass`). It renders as a neutral icon + label, with no status
colour:

| State | Icon (16px SVG, 1.5px stroke, `currentColor`, `aria-hidden`) | Label | Text colour |
|---|---|---|---|
| Active | A circle outline (r=6.5) with a filled dot (r=2.5) in the centre | Active | `--color-text` |
| Expired | A clock: circle outline (r=6.5), hands from (8,8) to (8,4.5) and (8,8) to (10.5,9.5) | Expired | `--color-text-muted` |
| Revoked | A circle outline (r=6.5) crossed by a diagonal from (3.5,12.5) to (12.5,3.5) | Revoked | `--color-text-muted` |

### Revoke dialog

Radix Dialog (the Dialog component, destructive variant):
- Title: "Revoke token 4x35_k7Q…?" (the prefix in mono).
- Body: "Apps using it stop working on their next request. This cannot be undone."
- Buttons, in order: "Cancel" (secondary), "Revoke token" (danger). Loading label "Revoking";
  while loading, `Esc` and the scrim do nothing and Cancel is `aria-disabled`.
- Errors show inside the dialog (below the body), and the dialog stays open.

### Entry point on the workspace home

For owners only, on `/w/:workspaceId`, after the invite panel: a link "API tokens" with the hint
"Let apps and scripts call the 4x35 API for this workspace." Reviewers see nothing (no disabled
link).

### 375

- Single column, 16px gutters. Sections stack: header, Tokens, Create a token.
- The table becomes a list of cards (`ul`, one `li` per token, each card an `article` labelled by
  its prefix). Line 1: prefix (mono) left, token status right. Line 2: scope codes, wrapped. Line 3:
  "Expires {{date}}" and, for active tokens, "Days left: {{count}}". Line 4: "Last used {{date}}" or
  "Never used". Line 5: "Created {{date}}". Active cards end with a full-width "Revoke" button
  (44px high). Cards are not links.
- Form: checkboxes are 44px-high rows (the whole row, label included, is the target), hint under each
  label; the scope code sits on the label's second line. Expiry input and buttons full width, 48px
  high, 16px text.
- New-token panel: the token textarea wraps to two lines at 343px (48 mono characters); "Copy token"
  full width under it, then the facts, the usage line and "Done" full width.
- The revoke dialog fills the width minus 16px gutters; buttons stack, "Revoke token" last (bottom),
  each 44px.

### 768

- Single column at 720px. Table with columns Token, Scopes, Expires, Last used, Status, Actions;
  Created moves under Token as a second muted line ("Created {{date}}").
- Form: checkboxes in one column with the scope code beside the label; expiry input 160px wide.
  Targets 44px.
- New-token panel: "Copy token" to the right of the textarea.

### 1440

- Content max width 1280px. Under the header, two columns: left (8/12) the Tokens section, right
  (4/12) the Create a token section. DOM order stays Tokens, then Create a token, as on the
  workspace home.
- All seven table columns. Row height `--row-height` (44px); rows grow for the scopes list.
- New-token panel in the 4/12 column: the textarea takes the column width (the 48 characters wrap to
  two lines), "Copy token" under it, then the facts, the usage line and "Done".

## Components

Breadcrumb, Table (plain), Button (primary with loading, secondary, danger with loading), native
checkboxes in a `fieldset`, Input (default, invalid), read-only `textarea` (styled as Input,
read-only), Dialog (destructive), StatusBadge `warning` icon in the one-time note, the three neutral
token-status icons above, EmptyState, ErrorState (inline and in place of the table), Skeleton,
Toast.

## States

### Empty

No tokens in the workspace: in place of the table, an EmptyState (left-aligned):
- title "No tokens yet",
- body "A token lets an app or script call the 4x35 API for this workspace, for example the Kiro
  Crew app sending a payment file. You choose what it can do and when it expires.",
- action "Create a token": a link to `#create-token` that moves focus to the first scope
  checkbox.

The create form shows with no scope checked and 30 days, and "Create token" enabled (validation on
submit).

### Loading

- The page header and the create form render at once from the session; they do not wait for the
  list.
- The table area shows three Skeleton rows under the visible caption "Loading tokens". After 10 s
  without an answer the caption becomes "Still loading tokens. The server is slow to answer."
- Create: the button shows "Creating token" (loading state, `aria-busy="true"`, repeat clicks
  blocked); the checkboxes and the expiry input are read-only; the panel has `aria-busy="true"`.
- Revoke: the dialog's "Revoke token" shows "Revoking".

### Error

- **List fails**: ErrorState in place of the table with the problem+json title and detail, the trace
  id and "Try again". The create form stays usable.
- **Validation (client, on submit, then on change once shown)**:
  - no scope checked: "Choose at least one scope." under the legend, in the Input invalid style
    (octagon icon + text), tied to the `fieldset` by `aria-describedby`;
  - expiry empty, not a whole number, below 1 or above 90: "Enter a whole number of days from 1 to
    90." under the input, `aria-invalid="true"`.
  - With one error, focus moves to that field (the first checkbox for scopes). With both, an error
    summary appears at the top of the panel (`role="alert"`, `tabindex="-1"`, focused): "Fix these
    before creating the token:" with a link to each field's message.
  - A server 400 or 422 with `errors[]` maps to the same two messages on the same fields; anything it
    cannot map shows in the inline ErrorState.
- **Create fails (problem+json)**: inline ErrorState in the panel above the button, with title,
  detail, trace id and "Try again"; the chosen scopes and days stay. 429 uses
  `components.errorState.retryAfter`.
- **Create interrupted** (network error or timeout, no response): the request may have reached the
  server. Inline message: "The request did not finish, so the token may or may not exist. If a
  token you do not recognise appears in the list, revoke it and create a new one." The list
  refetches.
- **Revoke fails**: inside the dialog, `role="alert"`: "Could not revoke the token. It still works.
  Try again." plus the problem+json detail and trace id; "Revoke token" becomes available again.
- **Revoke 404** (revoked or removed in another tab): the dialog closes, the list refetches, and an
  info Toast says "Token 4x35_k7Q… was already revoked or removed. The list is up to date."
- **Copy fails** (clipboard blocked): "Could not copy. Select the token and copy it with Ctrl+C (Cmd+C
  on macOS)." under the textarea; the token text is selected for the person.
- **Not an owner**: owners only, checked twice.
  - Client: if `/me` says the person is a member with role `reviewer`, the page renders the shell's
    ErrorState with `components.errorState.forbidden` (role = Reviewer) and the link "Go to
    batches" (`appShell.notFound.home`). No token request is made.
  - Not a member, or the server answers 404: the shell's `appShell.error.workspaceNotFound` with
    `appShell.error.goToWorkspaces`.
  - The server answers 403 (for example the role changed in another tab): the forbidden ErrorState
    replaces the whole page, including a new-token panel if one was open.
- **401**: the shell's standard handling (sign in again, return to this URL). A new-token panel's
  value is lost; the token still exists and shows in the list after sign-in, where it can be
  revoked.

### Partial

- The list failed but a create succeeds: the new-token panel shows; the list area keeps its
  ErrorState with "Try again".
- The owner leaves (route change, reload, closed tab) before copying: the token is gone from the
  browser and cannot be shown again. The one-time note says this before it happens. The token stays
  in the list as Active and can be revoked.
- Tokens that expire while the page is open turn Expired on the next render (the list refetches on
  window focus); the Revoke button leaves that row then.

### Success

- **Create**: the list refetches and the new token appears at the top of the active group; the form
  is replaced by the new-token panel; focus moves to its `h3`.
- **Copy**: the button label changes to "Copied" for 2 s and a polite status says "Token copied".
- **Done**: the panel is replaced by the reset form; focus moves to the first scope checkbox.
- **Revoke**: the dialog closes; the row moves to the inactive group as Revoked ("Revoked on
  {{date}}"), with no Revoke button; focus moves to that row's Token cell; a success Toast says
  "Token 4x35_k7Q… revoked. Apps using it stop working on their next request."

## Interactions

- `Enter` in the expiry input submits the form. `Space` toggles a checkbox.
- Days are trimmed and parsed as a base-10 integer; scopes are sent in the fixed order above.
- **The token lives only in component state while the new-token panel is open.** Never in the URL
  (no query, no fragment), local or session storage, the TanStack Query cache (the create mutation's
  result is not cached and is reset on "Done"), a Toast, an announcement, analytics, logs or error
  reports. Live-region messages and Toasts carry the prefix only.
- "Done", a route change or a reload discards the token. There is no "are you sure" prompt on leave,
  as with the invite link; the note already says it is shown once, and a lost token is replaced by
  revoking it and creating another.
- Revoke opens the dialog; it never acts on one click.
- The list refetches after create, after revoke, and on window focus. There is no polling.
- "Days left" is the whole number of days until `expiresAt`, rounded down; under one day it shows
  "Days left: 0" and the expiry time beside it says when.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Breadcrumb, the "API description (OpenAPI)" link, each active row's Revoke, then the scope checkboxes, expiry, Create token | Page |
| `Space` | Toggle the focused scope checkbox | Scopes |
| `Enter` | Submit the form from the expiry input; activate the focused button or link | Form, buttons |
| `Tab` / `Shift+Tab` | Panel `h3` (focused on arrival), token textarea, Copy token, Done | New-token panel |
| `Ctrl+C` / `Cmd+C` | Copy the token (focusing the textarea selects it all) | Token textarea |
| `Tab` / `Shift+Tab` | Cancel, Revoke token (focus is trapped) | Revoke dialog |
| `Esc` | Close the revoke dialog, focus returns to its Revoke button (not while revoking) | Revoke dialog |

Create, copy and revoke all work by keyboard alone. Focus after create: the panel `h3`, so a screen
reader hears the title and the one-time note before the token. Focus after Done: the first scope
checkbox. Focus after a successful revoke: the revoked row's Token cell (the Revoke button it came
from no longer exists). On arrival, focus is on the `h1` and `document.title` is
`app.documentTitle` with `page` = "API tokens · {{workspace}}".

## Copy

| Key | en |
|---|---|
| `apiTokens.entry.link` | API tokens |
| `apiTokens.entry.hint` | Let apps and scripts call the 4x35 API for this workspace. |
| `apiTokens.title` | API tokens |
| `apiTokens.documentTitle` | API tokens · {{workspace}} |
| `apiTokens.intro` | A token lets an app or script call the 4x35 API for this workspace without signing in. Each token has its own scopes and expiry date. Only workspace owners can see and manage tokens. |
| `apiTokens.apiDocs` | API description (OpenAPI) |
| `apiTokens.apiDocsHint` | Opens the JSON document that describes every endpoint. |
| `apiTokens.create.title` | Create a token |
| `apiTokens.create.scopes` | Scopes |
| `apiTokens.create.scopesHint` | Choose only what the app needs. |
| `apiTokens.scope.batchesUpload.label` | Upload payment files |
| `apiTokens.scope.batchesUpload.hint` | Start a new batch by sending a file. |
| `apiTokens.scope.batchesReadSummary.label` | Read batch summaries |
| `apiTokens.scope.batchesReadSummary.hint` | Batch lists, status and health reports. |
| `apiTokens.scope.recordsRead.label` | Read records |
| `apiTokens.scope.recordsRead.hint` | Original lines, proposed fields and the reason for each. |
| `apiTokens.scope.recordsEdit.label` | Edit record fields |
| `apiTokens.scope.recordsEdit.hint` | Edits arrive as External values. A reviewer must approve each one in 4x35; they are never approved automatically. |
| `apiTokens.create.expiry` | Expires after (days) |
| `apiTokens.create.expiryHint` | 1 to 90 days. This token expires on {{date}}. |
| `apiTokens.create.expiryHintInvalid` | 1 to 90 days. |
| `apiTokens.create.submit` | Create token |
| `apiTokens.create.submitting` | Creating token |
| `apiTokens.create.interrupted` | The request did not finish, so the token may or may not exist. If a token you do not recognise appears in the list, revoke it and create a new one. |
| `apiTokens.validation.summaryTitle` | Fix these before creating the token: |
| `apiTokens.validation.scopeRequired` | Choose at least one scope. |
| `apiTokens.validation.expiryRange` | Enter a whole number of days from 1 to 90. |
| `apiTokens.created.title` | Your new token |
| `apiTokens.created.onceNote` | This token is shown only once. Copy it now and store it where your app keeps secrets. 4x35 keeps only a hash of it, so it cannot show it again. If you lose it, revoke it and create a new one. |
| `apiTokens.created.label` | Token |
| `apiTokens.created.scopes` | Scopes: {{scopes}} |
| `apiTokens.created.expires` | Expires on {{date}}. |
| `apiTokens.created.usage` | Send it in the Authorization header of each request: Bearer, a space, then the token. |
| `apiTokens.created.copy` | Copy token |
| `apiTokens.created.copied` | Copied |
| `apiTokens.created.copiedAnnounce` | Token copied |
| `apiTokens.created.copyFailed` | Could not copy. Select the token and copy it with Ctrl+C (Cmd+C on macOS). |
| `apiTokens.created.done` | Done |
| `apiTokens.list.title` | Tokens |
| `apiTokens.list.caption` | Tokens for {{workspace}} |
| `apiTokens.list.activeCount` | Active: {{count}} |
| `apiTokens.list.token` | Token |
| `apiTokens.list.scopes` | Scopes |
| `apiTokens.list.created` | Created |
| `apiTokens.list.expires` | Expires |
| `apiTokens.list.lastUsed` | Last used |
| `apiTokens.list.status` | Status |
| `apiTokens.list.actions` | Actions |
| `apiTokens.list.prefix` | {{prefix}}… |
| `apiTokens.list.prefixAccessible` | Token starting {{prefix}} |
| `apiTokens.list.never` | Never |
| `apiTokens.list.daysLeft` | Days left: {{count}} |
| `apiTokens.list.revokedOn` | Revoked on {{date}} |
| `apiTokens.list.revoke` | Revoke |
| `apiTokens.list.revokeNamed` | Revoke token starting {{prefix}} |
| `apiTokens.card.created` | Created {{date}} |
| `apiTokens.card.expires` | Expires {{date}} |
| `apiTokens.card.lastUsed` | Last used {{date}} |
| `apiTokens.card.neverUsed` | Never used |
| `apiTokens.status.active` | Active |
| `apiTokens.status.expired` | Expired |
| `apiTokens.status.revoked` | Revoked |
| `apiTokens.empty.title` | No tokens yet |
| `apiTokens.empty.body` | A token lets an app or script call the 4x35 API for this workspace, for example the Kiro Crew app sending a payment file. You choose what it can do and when it expires. |
| `apiTokens.empty.action` | Create a token |
| `apiTokens.loading.list` | Loading tokens |
| `apiTokens.loading.slow` | Still loading tokens. The server is slow to answer. |
| `apiTokens.revoke.title` | Revoke token {{prefix}}…? |
| `apiTokens.revoke.body` | Apps using it stop working on their next request. This cannot be undone. |
| `apiTokens.revoke.confirm` | Revoke token |
| `apiTokens.revoke.confirming` | Revoking |
| `apiTokens.revoke.failed` | Could not revoke the token. It still works. Try again. |
| `apiTokens.revoke.success` | Token {{prefix}}… revoked. Apps using it stop working on their next request. |
| `apiTokens.revoke.alreadyGone` | Token {{prefix}}… was already revoked or removed. The list is up to date. |

Reused, not redefined: `components.dialog.cancel`, `components.errorState.*` (retry, trace id,
`forbidden`, `retryAfter`), `appShell.breadcrumb.label`, `appShell.breadcrumb.batches`,
`appShell.error.workspaceNotFound`, `appShell.error.goToWorkspaces`, `appShell.notFound.home`,
`app.documentTitle`, `status.warning.label` (the one-time note's icon name is not read; the note's
text carries it).

Where another screen names a token (the `provenance.external.description` reason "Sent by
{{tokenName}} through the API"), `tokenName` is the prefix with its ellipsis, `4x35_k7Q…`, in mono;
tokens have no other name.

## Accessibility

- One `h1` ("API tokens"); `h2` "Tokens" and `h2` "Create a token" label their `section`s; the
  new-token panel title is an `h3`.
- Scopes are a `fieldset` with a `legend`; the legend hint and, when shown, the scope error are tied
  to the `fieldset` by `aria-describedby`; each checkbox's hint is tied to it the same way. The
  scope code is part of the visible label, so the accessible name includes it ("Upload payment
  files batches:upload"); the code carries `translate="no"`.
- Errors: Input invalid style (octagon icon + text, never colour alone), `aria-invalid="true"` on the
  expiry input, messages linked by `aria-describedby`; focus rules as in States.
- The one-time note is text with the `warning` icon and `role="note"`; it sits between the panel
  title and the token, so a screen reader reaches it first after focus lands on the title.
- The token textarea has the visible label "Token", is focusable and read-only, and selects its
  whole value on focus. Copy results are announced politely (`role="status"`); errors with
  `role="alert"`. No announcement or Toast ever contains the token value.
- Token status is icon + label in neutral colours; muted text on inactive rows keeps 4.5:1. The
  status is never colour alone and never borrows the pass/fail palette.
- The prefix's ellipsis is `aria-hidden`; the accessible text is "Token starting {{prefix}}". The
  revoke button's accessible name names the token. The Actions column header is visually hidden but
  present for screen readers.
- Revoke dialog: focus moves to its title, is trapped, and returns to the Revoke button that opened
  it on Cancel or `Esc`; after a successful revoke it goes to the row's Token cell (`tabindex="-1"`)
  because the button is gone. `Esc` does nothing while revoking.
- Route arrival focuses the `h1` and sets `document.title`.
- Targets: 44 x 44 at 375 and 768 (checkbox rows, buttons, card Revoke), 24 x 24 minimum at 1440.
- At 320px width and 400% zoom nothing scrolls horizontally: the table becomes cards below 640px,
  the token wraps (`overflow-wrap: anywhere`), scope codes wrap at the colon if needed.
- Dates are `time` elements with an ISO `datetime`; the visible text is local date and time with
  the time zone named in the `title` and in the accessible description.
- Mono values (prefix, token, scope codes) carry `translate="no"` so browser translation does not
  change them.
