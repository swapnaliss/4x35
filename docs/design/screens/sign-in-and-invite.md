# Sign in and accept invite

Serves first: **hackathon judge** (credentials from Devpost's private field), then every invited
user. Routes: `/sign-in`, `/invite/:token`, `/reset/:token` (admin-issued one-time reset link;
ADR 0013). There is no public sign-up and no email-based reset.

## Purpose

Get an invited person into their workspace quickly and safely. Accounts exist by invite only; a
password reset is a one-time link an owner issues. The screen also tells a first-time visitor what
4x35 is, in one line, before they type anything.

## Layout

A single centred column (max 400px) on `--color-bg`: product name "4x35", the one-line statement,
then a `--color-surface` panel with the form. Below the panel, in muted text: "Accounts are by invite
only." and the data notice "Uploads are deleted after 30 days." No illustration, no hero image.

Forms:
- **Sign in**: Email, Password (with a show/hide toggle), primary "Sign in". Under the button: "Forgot
  your password? Ask a workspace owner for a reset link."
- **Accept invite** (`/invite/:token`): a summary line "{{inviter}} invited you to {{workspace}} as
  {{role}}." Email is shown read-only from the invite. Fields: Your name, Password, Confirm password,
  with the password rule shown before typing. Primary "Create account and sign in".
- **Reset** (`/reset/:token`): New password, Confirm password, primary "Set password".

### 375

Column fills the width with 16px gutters. Inputs and buttons are full width, 48px high (≥ 44px
target), text at `--text-base` (16px, avoids iOS zoom). The statement sits above the panel and wraps.
The show-password toggle is a 44 x 44 button inside the input's right edge.

### 768

Same column, centred, 400px wide, top offset 15vh.

### 1440

Same column, centred, 400px wide, top offset 20vh. The statement may sit on one line. Nothing else
appears on the page: the judge's eye goes to the form.

## Components

Input (default, invalid, disabled), Button (primary, loading), password visibility toggle (ghost
icon Button with text alternative), inline ErrorState banner inside the panel (problem+json),
Toast (success after password set).

## States

### Empty

The default form: empty fields, no errors, the primary button enabled (validation runs on submit and
on blur after the first submit). An invite link without a token or with a malformed token shows
"This invite link is incomplete. Open the full link from your invite, or ask the workspace owner for
a new one." with no form.

### Loading

On submit the primary button enters its loading state ("Signing in", "Creating account"), fields are
read-only, and the panel has `aria-busy="true"`. Opening an invite link first validates the token:
the panel shows two Skeleton lines with the caption "Checking your invite".

### Error

- Wrong email or password (401): one message above the form, never saying which was wrong: "That
  email and password do not match an account." Focus moves to the message; the password field is
  cleared.
- Rate limited (429): "Too many attempts. Try again in {{seconds}} seconds." The button stays
  disabled with a live countdown, announced once.
- Invite expired or used (410 or 409): "This invite has expired or was already used. Ask {{inviter}}
  for a new one." No form.
- Field validation: invalid email, password shorter than the rule, confirmation mismatch: each
  field shows the invalid Input state with its message; a summary above the form lists the errors as
  links to the fields.
- Any other problem+json: inline ErrorState with title, detail, trace id and "Try again".

### Partial

The invite is valid but the account already exists for that email (the person was invited to a
second workspace): the form shows only Password and the line "You already have an account. Sign in
to join {{workspace}}." After sign-in the person lands in the new workspace.

### Success

Sign in: redirect to the URL the person came from, or to the batches home. Accept invite and reset:
a success Toast "Password set. You are signed in." and redirect to the batches home of that
workspace, with focus on its `h1`.

## Interactions

- `Enter` in any field submits. The button is never disabled just because fields are empty; errors
  explain instead.
- Show/hide password toggles `type` and its own label ("Show password" / "Hide password"); it does
  not move focus.
- Email is trimmed and compared case-insensitively; the field uses `type="email"`,
  `autocomplete="username"`; password `autocomplete="current-password"` (sign in) or
  `"new-password"` (invite, reset). Paste is always allowed (WCAG 3.3.8, accessible
  authentication: no cognitive test, password managers work).
- After a session ends elsewhere, the sign-in page shows the reason "Your session ended. Sign in
  again." above the form.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Move between fields, toggle, button, links | Form |
| `Enter` | Submit the form | Any field |
| `Space` | Toggle password visibility | Toggle button |

There are no single-key shortcuts on these routes, so typing is never intercepted.

## Copy

| Key | en |
|---|---|
| `signIn.page.title` | Sign in to 4x35 |
| `signIn.page.statement` | Turn free-text payment addresses into ISO 20022 structured addresses, with a reason for every field. |
| `signIn.page.inviteOnly` | Accounts are by invite only. |
| `signIn.page.retention` | Uploads are deleted after 30 days. |
| `signIn.form.email` | Email |
| `signIn.form.password` | Password |
| `signIn.form.showPassword` | Show password |
| `signIn.form.hidePassword` | Hide password |
| `signIn.form.submit` | Sign in |
| `signIn.form.submitting` | Signing in |
| `signIn.form.forgot` | Forgot your password? Ask a workspace owner for a reset link. |
| `signIn.form.errorSummary` | Check these fields: |
| `signIn.error.mismatch` | That email and password do not match an account. |
| `signIn.error.rateLimited` | Too many attempts. Try again in {{seconds}} seconds. |
| `signIn.error.emailInvalid` | Enter an email address like name@example.com. |
| `signIn.error.emailRequired` | Enter your email. |
| `signIn.error.passwordRequired` | Enter your password. |
| `signIn.error.sessionEnded` | Your session ended. Sign in again. |
| `signIn.invite.title` | Join {{workspace}} |
| `signIn.invite.summary` | {{inviter}} invited you to {{workspace}} as {{role}}. |
| `signIn.invite.checking` | Checking your invite |
| `signIn.invite.name` | Your name |
| `signIn.invite.password` | Password |
| `signIn.invite.confirmPassword` | Confirm password |
| `signIn.invite.passwordRule` | At least {{min}} characters. A passphrase of several words works well. |
| `signIn.invite.submit` | Create account and sign in |
| `signIn.invite.submitting` | Creating account |
| `signIn.invite.existingAccount` | You already have an account. Sign in to join {{workspace}}. |
| `signIn.invite.expired` | This invite has expired or was already used. Ask {{inviter}} for a new one. |
| `signIn.invite.incomplete` | This invite link is incomplete. Open the full link from your invite, or ask the workspace owner for a new one. |
| `signIn.invite.roleOwner` | owner |
| `signIn.invite.roleReviewer` | reviewer |
| `signIn.reset.title` | Set a new password |
| `signIn.reset.newPassword` | New password |
| `signIn.reset.confirmPassword` | Confirm password |
| `signIn.reset.submit` | Set password |
| `signIn.reset.expired` | This reset link has expired or was already used. Ask a workspace owner for a new one. |
| `signIn.error.passwordShort` | Use at least {{min}} characters. |
| `signIn.error.passwordMismatch` | The passwords do not match. |
| `signIn.error.nameRequired` | Enter your name. |
| `signIn.success.passwordSet` | Password set. You are signed in. |

### Added for the thin slice (M1-07)

| Key | en |
|---|---|
| `signIn.form.forgotThin` | Forgot your password? Contact your workspace owner. Resetting it from this page is not available yet. |
| `signIn.invite.titleThin` | Accept your invite |
| `signIn.invite.bodyThin` | Choose a password for your new 4x35 account. If you already have an account with the email this invite was sent to, enter your current password instead. |
| `signIn.invite.passwordRuleEmail` | It cannot be your email address. |
| `signIn.invite.submitThin` | Accept invite |
| `signIn.invite.accepting` | Accepting invite |
| `signIn.invite.expiredThin` | This invite link was already used or has expired. Invite links work once and last 72 hours. Ask the workspace owner for a new one. |
| `signIn.invite.wrongPassword` | An account already exists for the email this invite was sent to, and that password does not match it. Enter your current 4x35 password. |
| `signIn.invite.acceptedSignIn` | Invite accepted. Sign in with your email and the password you just entered. |
| `signIn.error.passwordWeak` | Use at least {{min}} characters, and not your email address. |

## Accessibility

- One `h1` per route ("Sign in to 4x35", "Join {{workspace}}", "Set a new password").
- Labels are visible `label` elements, never placeholders. Errors are linked by
  `aria-describedby`; invalid fields have `aria-invalid="true"`.
- On a failed submit, focus moves to the error summary (`role="alert"`, `tabindex="-1"`); each item
  links to its field.
- No time limit on the form; the rate-limit countdown is announced once, not every second.
- Accessible authentication (WCAG 3.3.8): paste and password managers work; no CAPTCHA, no puzzle.
- Contrast: labels `--color-text`, hints `--color-text-muted` (both ≥ 4.5:1 on `--color-surface`);
  invalid border `--status-fail-border` (≥ 3:1) plus the octagon icon and text.
- Works at 320px and 400% zoom with no horizontal scroll.

## Thin slice (M1-07)

What ticket M1-07 (issue #20) builds of this spec, against the identity API M1-03 shipped. Where
this section and the sections above differ, this section wins until the deferred work lands.

### Built now

- **`/sign-in`**: Email, Password with the show/hide toggle, "Sign in"
  (`POST /api/v1/auth/login`). The page carries the title, statement, "Accounts are by invite only."
  and the retention line exactly as above. The forgot line uses `signIn.form.forgotThin`, because no
  screen issues a reset link yet.
- **`/invite#token=<token>`** (replaces `/invite/:token`): the token is read from
  `location.hash` on load, kept in memory, and the fragment is removed at once with
  `history.replaceState` so it stays out of history, screenshots and bookmarks. There is no invite
  preview endpoint and invites carry no inviter, and users have no name field, so the page cannot
  say who invited whom or to which workspace, and it does not ask for a name. It shows:
  `h1` "Accept your invite" (`signIn.invite.titleThin`), the body `signIn.invite.bodyThin`, one
  Password field (`signIn.invite.password`, `autocomplete="new-password"`, show/hide toggle) with
  the rule lines `signIn.invite.passwordRule` (`min` = 12) and `signIn.invite.passwordRuleEmail`
  shown before typing, and the primary "Accept invite". There is no Confirm password field: an
  existing user types their current password here, and the show/hide toggle covers typos for a new
  one.
- After `POST /api/v1/invites/accept` returns 200 (`{workspaceId, role}`; it does not start a
  session), the page goes to `/sign-in?next=/w/{workspaceId}` with the notice
  `signIn.invite.acceptedSignIn` above the form (`role="status"`), focus on the `h1`.
- After sign-in: a same-origin `next` path if present; otherwise `/`, which opens the last-used
  workspace (stored per browser), else the first membership by name, else the "Create a workspace"
  page ([`workspace-admin.md`](workspace-admin.md)).

### Deferred

- Reset route `/reset/:token` and the owner's "issue reset link" control: not in M1-07 (the API
  exists; no ticket yet names the screen).
- Inviter and workspace name on the invite page, the "Checking your invite" step and the
  "You already have an account" partial: need an invite preview endpoint (no ticket yet).
- The rate-limit countdown: M1-08 adds the limits. If a 429 arrives before then, show
  `signIn.error.rateLimited` with the `Retry-After` seconds, without the live countdown.

### States (thin)

| State | `/sign-in` | `/invite#token=...` |
|---|---|---|
| Empty | Empty form, button enabled | Empty password field, rule lines visible. No token in the fragment, or a token that is not the expected shape: `signIn.invite.incomplete`, no form |
| Loading | Button "Signing in" (`signIn.form.submitting`), fields read-only, panel `aria-busy="true"` | Button "Accepting invite" (`signIn.invite.accepting`), same treatment |
| Error | 401: `signIn.error.mismatch`, password cleared, focus to the message. Empty fields: `signIn.error.emailRequired`, `signIn.error.passwordRequired`, `signIn.error.emailInvalid` with the error summary. Other problem+json: inline ErrorState | 410: `signIn.invite.expiredThin`, form removed. 422: `signIn.error.passwordWeak` on the field (`min` = 12). 401: `signIn.invite.wrongPassword` on the field, password cleared. Client check before sending: `signIn.error.passwordRequired`, `signIn.error.passwordShort`. Other: inline ErrorState |
| Success | Redirect as above, focus on the destination `h1` | Redirect to sign-in with `signIn.invite.acceptedSignIn` |

A session that ended elsewhere shows `signIn.error.sessionEnded` above the sign-in form, as above.

### Keyboard path

Sign-in: skip link, Email, Password, Show password, Sign in. Invite: skip link, Password, Show
password, Accept invite. `Enter` in any field submits. No single-key shortcuts. On an error, focus
goes to the message (sign-in 401 and summary) or to the invalid field (invite).

### Mobile and widths

As in Layout: 375 full-width 48px inputs and buttons, 16px text, the toggle a 44 x 44 button inside
the input; 768 a 400px column at 15vh; 1440 a 400px column at 20vh. The invite body text wraps; the
notice on sign-in sits inside the panel above the fields at every width.
