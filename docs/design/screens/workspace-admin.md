# Workspace admin: create a workspace, invite someone

Serves first: the **workspace owner** setting up for a team (an AP lead, a payroll bureau, a
treasury admin), then any signed-in user with no workspace yet. The **hackathon judge** does not
need it (judge sandboxes are seeded), but may see the invite panel on the workspace home as an
owner. Written for M1-07 (issue #20).

Routes:
- `/` with no memberships: the "Create a workspace" form is the whole page.
- `/workspaces/new`: the same form for a user who already has workspaces (linked from the account
  menu).
- The **Invite someone** panel lives on the workspace home `/w/:workspaceId`, for owners only.

APIs: `POST /api/v1/workspaces {name}` (any signed-in user; the creator becomes the owner) and
`POST /api/v1/workspaces/{id}/invites {email, role}` (owner; returns a one-time token valid 72 h, or
409 when the person is already a member). 4x35 sends no email.

## Purpose

Let a person start a workspace of their own, and let an owner bring a colleague in without email
infrastructure: issue a one-time invite link, show it exactly once, and say plainly that the owner
must send it.

## Layout

### Create a workspace

A single column (max 480px) inside the app shell's main area: `h1` "Create a workspace", one
sentence of context, then a `--color-surface` panel with one Input "Workspace name" (hint below it)
and the primary Button "Create workspace". When the user has no membership, the context sentence
names their email and also offers the other way in: "Or ask a workspace owner for an invite link."

### Invite someone (owner panel on the workspace home)

A `--color-surface` panel with `h2` "Invite someone" and the line "4x35 does not send email. You
send the link yourself." Fields:
- **Email** (Input, `type="email"`).
- **Role** (radio group in a `fieldset`, legend "Role"): Reviewer (default, the smaller set of
  rights) and Owner, each with one line saying what it allows.
- Primary Button "Create invite link".

After issuing, the form is replaced in place by the **link panel**:
- the title "Invite link for {{email}}" (`h3`), the role line "Role: {{role}}",
- the link `https://<origin>/invite#token=<token>` in a read-only Input in mono (selectable, wraps),
  with the Button "Copy link" beside it,
- the validity line "Valid for 72 hours, until {{time}}. It works once.",
- a `warning` note (icon + text): "This link is shown only once. Copy it now and send it to
  {{email}} yourself, through a channel you trust. Anyone with the link can join as {{role}}."
- the secondary Button "Done", which clears the link from memory and shows the empty form again.

### 375

Single column, 16px gutters. Inputs and buttons full width, 48px high, text 16px. The role radios
stack, each option a 44px-high row with its hint below. In the link panel the read-only link wraps
(no horizontal scroll) and "Copy link" sits under it, full width.

### 768

Single column at 720px. The invite panel follows the upload panel on the workspace home. "Copy
link" sits to the right of the link input.

### 1440

Create form: 480px column, top offset 10vh. Invite panel: in the workspace home's right column
(4/12), under the upload panel. The link input takes the column width and wraps onto two lines.

## Components

Input (default, invalid, disabled, read-only), radio group (native inputs in a `fieldset`), Button
(primary with loading, secondary), StatusBadge-style `warning` icon in the one-time note, Toast,
ErrorState (inline in the panel), Tooltip (none required).

## States

### Empty

- Create form: an empty name field and the enabled primary button (validation on submit, then on
  blur).
- Invite panel: empty email, Reviewer selected, enabled primary button. Reviewers never see the
  panel; nothing on the page hints at a disabled control.

### Loading

- Create: the button shows "Creating workspace" in its loading state, the field is read-only, the
  panel has `aria-busy="true"`.
- Invite: the button shows "Creating invite link"; fields read-only.
- `/workspaces/new` and `/` wait for the session (`GET /api/v1/me`) like every shell route.

### Error

- Name empty: "Enter a name for the workspace." Name too long (server 400 or 422 with a length
  rule): "Use at most {{max}} characters." The invalid Input state carries the octagon icon and the
  text.
- Email empty or not an email: `signIn.error.emailRequired` / `signIn.error.emailInvalid` (same
  words as sign-in).
- Already a member (409): "{{email}} is already a member of this workspace." on the email field.
- Not an owner (403, for example a role changed in another tab): ErrorState with
  `components.errorState.forbidden`; the panel then disappears on the next `/me` refresh.
- Copy fails (clipboard blocked): "Could not copy. Select the link and copy it with Ctrl+C (Cmd+C
  on macOS)." The link text is selected for the person.
- Any other problem+json: inline ErrorState with title, detail, trace id and "Try again"; typed
  values stay.

### Partial

The invite was issued but the person navigates away before copying: the link is gone (it is never
stored in the browser and never shown again). The owner issues a new one; the old one still
expires after 72 h. The panel says this up front in the one-time note, so nothing is hidden. There
is no list of open invites in M1 (deferred; no ticket yet).

### Success

- Create: redirect to `/w/:newWorkspaceId`, Toast "Workspace created. You are its owner.", focus on
  the home's `h1`. The workspace switcher now lists it.
- Invite: the link panel (above). After "Copy link" the button label changes to "Copied" for 2 s
  and a polite message says "Invite link copied". "Done" returns focus to the email field.

## Interactions

- `Enter` in a field submits its form.
- The invite token exists only in component state while the link panel is open: never in the URL,
  local storage, logs, analytics or a Toast. "Done", a route change or a reload discards it.
- The link uses the fragment form `/invite#token=...` so the token never reaches a server log.
- Email is trimmed; role is sent as `reviewer` or `owner`.
- After creating a workspace, the account menu's "Create a workspace" stays available (any user may
  own several).

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Name field, button (create); email, role radios, button (invite); link, Copy link, Done (link panel) | Forms |
| `Arrow Up` / `Arrow Down` | Change the role | Role radio group |
| `Enter` | Submit the focused form | Fields |
| `Enter` / `Space` | Copy the link, or Done | Buttons |

Focus after issuing an invite moves to the link panel's `h3` (`tabindex="-1"`) so a screen reader
hears the title and the one-time note first; the next `Tab` reaches the link input, then "Copy
link".

## Copy

| Key | en |
|---|---|
| `workspaceAdmin.create.title` | Create a workspace |
| `workspaceAdmin.create.noMembership` | You are signed in as {{email}} and are not a member of any workspace yet. Create one to upload and check files. |
| `workspaceAdmin.create.orInvite` | Or ask a workspace owner for an invite link. |
| `workspaceAdmin.create.intro` | A workspace holds its own batches and members. You become its owner. |
| `workspaceAdmin.create.name` | Workspace name |
| `workspaceAdmin.create.nameHint` | For example the company or client whose payments you check. |
| `workspaceAdmin.create.submit` | Create workspace |
| `workspaceAdmin.create.submitting` | Creating workspace |
| `workspaceAdmin.create.nameRequired` | Enter a name for the workspace. |
| `workspaceAdmin.create.nameTooLong` | Use at most {{max}} characters. |
| `workspaceAdmin.create.success` | Workspace created. You are its owner. |
| `workspaceAdmin.invite.title` | Invite someone |
| `workspaceAdmin.invite.noEmail` | 4x35 does not send email. You send the link yourself. |
| `workspaceAdmin.invite.email` | Email |
| `workspaceAdmin.invite.role` | Role |
| `workspaceAdmin.invite.roleReviewer` | Reviewer |
| `workspaceAdmin.invite.roleReviewerHint` | Can upload files, read health reports and export. Cannot invite people. |
| `workspaceAdmin.invite.roleOwner` | Owner |
| `workspaceAdmin.invite.roleOwnerHint` | Can do everything a reviewer can, and invite people. |
| `workspaceAdmin.invite.submit` | Create invite link |
| `workspaceAdmin.invite.submitting` | Creating invite link |
| `workspaceAdmin.invite.alreadyMember` | {{email}} is already a member of this workspace. |
| `workspaceAdmin.link.title` | Invite link for {{email}} |
| `workspaceAdmin.link.role` | Role: {{role}} |
| `workspaceAdmin.link.label` | Invite link |
| `workspaceAdmin.link.validity` | Valid for 72 hours, until {{time}}. It works once. |
| `workspaceAdmin.link.onceNote` | This link is shown only once. Copy it now and send it to {{email}} yourself, through a channel you trust. Anyone with the link can join as {{role}}. |
| `workspaceAdmin.link.copy` | Copy link |
| `workspaceAdmin.link.copied` | Copied |
| `workspaceAdmin.link.copiedAnnounce` | Invite link copied |
| `workspaceAdmin.link.copyFailed` | Could not copy. Select the link and copy it with Ctrl+C (Cmd+C on macOS). |
| `workspaceAdmin.link.done` | Done |

## Accessibility

- Create page: one `h1`; `document.title` "Create a workspace · 4x35". The invite panel is an
  `h2` region (`section` with `aria-labelledby`) on the workspace home.
- Labels are visible; errors linked by `aria-describedby`, `aria-invalid="true"` on invalid fields;
  on a failed submit focus moves to the first invalid field (single-field forms) or the summary.
- The role radio group is a `fieldset` with a `legend`; each hint is tied to its radio by
  `aria-describedby`.
- The one-time note is text with the `warning` icon, not colour alone, and is read before the link
  (focus lands on the panel title above it).
- The read-only link input has the label "Invite link"; it is focusable and selectable; the copy
  result is announced politely (`role="status"`).
- Accessible authentication is unaffected: nothing here asks for a password.
- Targets 44px at 375 and 768, 24px minimum at 1440; no horizontal scroll at 320px (the link
  wraps, `overflow-wrap: anywhere`).
