# Privacy and attributions

Serves first: **hackathon judge** (checks in under a minute that the entry respects data licences
and personal data), then **future users** deciding whether to upload anything, and the **developer**
answering a data request. Routes: `/privacy` and `/attributions`, both public: they render without
a session and never read one. Ticket M3-12 (issue #61).

Written by the `ux-designer` agent. The `frontend-design` skill was not installed in this session;
the rules in [`../README.md`](../README.md) apply on their own.

## Purpose

- **`/privacy`** says, in plain English, what the hosted 4x35 service does with data: who runs it,
  what it processes and why, how long it keeps it, where it is stored, what the optional AI step
  sends and to whom, which cookie it sets, and how to ask about your data. It is explicitly not
  legal advice. The retention facts come from the server (`GET /api/v1/legal`), which reads the
  same constants the purge job uses (`RETENTION_DAYS`, `SANDBOX_PROTECTED_UNTIL`), so the page
  cannot drift from what the code does.
- **`/attributions`** credits every dataset and software package 4x35 uses, with its licence, its
  source and how it is distributed, and states the rules about bank names and bank guides. The
  data-source list is rendered from the registry the server returns
  (`packages/core/src/attribution/sources.ts`); the software list is a JSON file generated at build
  time and bundled with the app.

Both pages are documents, not tools: one column of readable text, headings a screen reader can
jump between, no status colour except the one "synthetic data only" note.

## Frame (both pages)

A **public frame**, shared by `/privacy` and `/attributions`. It has no session, no top bar
controls, no account menu, no sandbox banner and no breadcrumb.

Regions, in DOM, reading and tab order:

1. **Skip link** "Skip to main content" (`appShell.skipLink.main`), visible on focus, targets
   `main#main`.
2. **`header`** (48px, `--color-surface`, bottom hairline `--color-border`): the product name
   "4x35" (`app.name`, `--weight-semibold`) as a link to `/sign-in`, accessible name
   `publicPage.header.home` ("4x35, go to sign in"; it starts with the visible text, WCAG 2.5.3).
   Nothing else in the header.
3. **`main`** (`id="main"`, `tabindex="-1"`): one `h1` (the page title), then the page content.
4. **`footer`** (muted, `--text-xs`, top hairline): a `nav` with `aria-label`
   `publicPage.footer.label` holding two links, Privacy (`appShell.footer.privacy`, to `/privacy`)
   and Attributions (`appShell.footer.attributions`, to `/attributions`). The link for the current
   page has `aria-current="page"` and is shown in `--color-text` with `--weight-medium` and an
   underline (not colour alone); the other is a normal link in `--color-primary`. After the nav,
   the version line `appShell.footer.version` from build constants (no request).

The same two-link `nav` (same component, same keys) is added:
- to the **signed-in app footer** ([`app-shell.md`](app-shell.md)), after the retention line;
- to **`/sign-in`** and **`/invite`**, below the existing muted lines under the panel
  ("Accounts are by invite only." and the retention line), centred in the 400px column. Neither
  link is current there, so neither has `aria-current`.

`document.title` uses `app.documentTitle` with `page` = the `h1` text: "Privacy · 4x35",
"Attributions · 4x35". On arrival by client-side navigation, focus moves to the `h1`
(`tabindex="-1"`), as on every route.

The frame never calls `/api/v1/me`. A signed-in person who opens `/privacy` sees the same public
page; the "4x35" link takes them to `/sign-in`, which sends a signed-in person on as it already
does.

**External links** open in the **same tab** (no `target="_blank"`), so Back returns to the page and
no new window surprises a screen-reader or keyboard user. Every external link's visible text names
where it goes ("on GitHub", "on anthropic.com", "the source site", "its site"), so no icon is
needed and none is added. URLs are data or code constants, never copy.

## Layout

Reading column: max width 720px (about 70 characters at `--text-base`), `--leading-normal`,
body text `--text-base` in `--color-text`. `h1` at `--text-xl` `--weight-semibold`; section `h2`
at `--text-lg` `--weight-semibold` with `--space-6` above; `h3` (source names) at `--text-base`
`--weight-semibold`. Paragraphs `--space-3` apart. Lists are plain bulleted `ul`. Links in
`--color-primary`, always underlined in body text.

Each page opens with: `h1`, one muted line (Last updated on Privacy; nothing on Attributions), the
intro paragraph, then an **"On this page"** `nav` (`aria-label` `publicPage.onThisPage`, a visible
label of the same text in `--text-sm` muted) listing the page's `h2` sections as in-page links.

### 375

- Gutters 16px. The header is "4x35" left, 48px high; the link's hit area is at least 44 x 44.
- "On this page" is a vertical list of links, each a 44px-high row (`--target-min`), under the
  intro.
- Sections stack. Data-source cards are full width. The software list uses the card pattern
  (below). Nothing scrolls horizontally at 320px or at 400% zoom; long words (package names,
  URLs are never shown as text) wrap with `overflow-wrap: anywhere`.
- Footer links are 44px-high targets with `--space-4` between them, on one line if they fit,
  wrapping otherwise.

### 768

- Gutters 24px; the reading column is 720px, centred.
- "On this page" is still a vertical list above the content, rows 44px.
- Data-source cards: the description list inside each card switches to two columns (term 160px,
  description the rest).
- Software list: still cards below 640px only, so at 768 the full table shows (three columns fit).

### 1440

- Content max width 1280px, left gutter 24px, matching the app shell. Two columns: a 240px left
  column holding "On this page", `position: sticky` 24px below the header, links 32px high
  (above the 24px desktop minimum); and the 720px reading column. DOM order: "On this page" nav
  first, then the sections, so the order is the same at every width.
- Data-source cards stay one per row in the reading column (no card grid), so each card reads top
  to bottom like the text around it.

## Privacy page content (`/privacy`)

`h1` "Privacy" (`privacy.page.title`). Muted line under it: `privacy.page.lastUpdated` with
`date` = a constant bundled with the page text (`PRIVACY_LAST_UPDATED`, ISO date in code,
formatted as a local date in a `time` element). The date belongs to the text, so it does not wait
for the server. Then `privacy.page.intro`.

Then the **synthetic-data note**, before "On this page" so nobody misses it: a panel in
`--status-warning-bg` with a 1px `--status-warning-border`, the 16px warning triangle icon in
`--status-warning-fg` (`aria-hidden`) and a bold title `privacy.synthetic.title` followed by
`privacy.synthetic.body` in `--color-text`. `role="note"`. Not dismissable. This mirrors the
sandbox banner in the app shell; icon and title carry the meaning, not the colour.

Sections, each a `section` with an `h2` and an `id` for the "On this page" links:

| Order | `id` | `h2` | Content |
|---|---|---|---|
| 1 | `operator` | `privacy.operator.title` | `privacy.operator.body` |
| 2 | `processed` | `privacy.processed.title` | `privacy.processed.intro`, then a list: `privacy.processed.uploads`, `privacy.processed.accounts` |
| 3 | `purpose` | `privacy.purpose.title` | `privacy.purpose.body`, `privacy.purpose.not` |
| 4 | `retention` | `privacy.retention.title` | Fetched facts and static facts, see below |
| 5 | `hosting` | `privacy.hosting.title` | `privacy.hosting.body`, `privacy.hosting.backups` |
| 6 | `ai` | `privacy.ai.title` | `privacy.ai.off`, `privacy.ai.sent`, `privacy.ai.returns`, `privacy.ai.region`, `privacy.ai.retention`, then the link `privacy.ai.policyLink` (URL: Anthropic's published retention policy, a code constant) |
| 7 | `cookies` | `privacy.cookies.title` | `privacy.cookies.session` (`cookie` = `SESSION_COOKIE`, rendered in `--font-mono` inside a `code` element), `privacy.cookies.none` |
| 8 | `rights` | `privacy.rights.title` | `privacy.rights.ask`, `privacy.rights.uploads` |
| 9 | `contact` | `privacy.contact.title` | `privacy.contact.body`, then the link `privacy.contact.link` (URL: the repository's new-issue page on GitHub, a code constant) |

**Retention section, in order:**

1. `privacy.retention.uploads` (needs `days`): **fetched**.
2. `privacy.retention.locked`: static.
3. `privacy.retention.kept`: static.
4. The sandbox sentence (needs `date`): **fetched**. `privacy.retention.sandbox` while the
   protection date is in the future; `privacy.retention.sandboxEnded` once it has passed. `date` is
   the **last protected day** in UTC, formatted as a local date. `SANDBOX_PROTECTED_UNTIL` is the
   exclusive instant `2027-01-30T00:00Z`, so the page shows 29 Jan 2027: the server returns the
   last protected day, or the client subtracts one millisecond before formatting. A test pins it.

Only sentences 1 and 4 wait for `GET /api/v1/legal`; everything else on the page renders at once.

## Attributions page content (`/attributions`)

`h1` "Attributions" (`attributions.page.title`), then `attributions.page.intro`, then "On this
page" with three links.

### Section `sources`: Data sources

`h2` `attributions.sources.title`, `attributions.sources.intro`, then an ordered-by-name `ul` of
**source cards**, one `li` per registry entry. **Fetched** from `GET /api/v1/legal`.

Each card: `--color-surface` panel, 1px `--color-border`, `--radius-lg`, padding `--space-5`.
Inside:

- `h3`: the source name (data, rendered with `dir="auto"`).
- A `dl` with these rows (term in `--text-sm` `--color-text-muted`, description in `--text-base`):

| Term (key) | Description |
|---|---|
| `attributions.source.publisher` | Publisher name (data) |
| `attributions.source.licence` | The licence id mapped to copy: `CC-BY-4.0` → `attributions.licence.ccBy4`; `japan-post-terms` → `attributions.licence.japanPost`; `iso20022-unstated` → `attributions.licence.iso20022Unstated`. Any other id → `attributions.licence.unknown` with the id in mono |
| `attributions.source.distribution` | `committed` → `attributions.distribution.committed`; `fetched-at-seed` → `attributions.distribution.fetchedAtSeed`; `fetched-at-build` → `attributions.distribution.fetchedAtBuild`; other → `attributions.distribution.unknown` with the id in mono |
| `attributions.source.retrieved` | The retrieved date (data, ISO in the response), local date in a `time` element with the ISO value in `datetime` |
| `attributions.source.usedFor` | A `ul` of the feature ids mapped to copy: `countryDetection`, `postcodeLookup`, `japanAddresses`, `schemaValidation`, `rulePacks` → `attributions.usedFor.<id>`; other → `attributions.usedFor.unknown` with the id in mono |

- Under the `dl`, a row of up to two links, `--space-4` apart, each a 44px-high target at 375 and
  768:
  - `attributions.source.sourceLink` (visible), accessible name
    `attributions.source.sourceLinkName` with `name` = the source name, to the source URL.
  - `attributions.source.licenceLink` (visible), accessible name
    `attributions.source.licenceLinkName`, to the licence URL. Omitted when the entry has no
    licence URL (expected for `iso20022-unstated`); the licence text already says why.

The two visible link texts repeat on every card; the accessible names differ by source, so a
screen reader's links list is unambiguous (WCAG 2.4.4).

### Section `packs`: Bank rule packs

`h2` `attributions.packs.title`, then three short paragraphs, all static: `attributions.packs.text`,
`attributions.packs.encoded`, `attributions.packs.results`, `attributions.packs.swift`. No pack
list here (the packs, with their sources and retrieved dates, appear where they are used in the
app) and no logos anywhere.

### Section `software`: Open-source software

Bundled data: `apps/web/src/generated/licences.json` (name, version, licence per production
dependency, about 150 entries). No request, so no loading or error state.

1. `h2` `attributions.software.title`.
2. `attributions.software.intro` with `count` = the number of entries (tabular numerals).
3. **Licence summary table**, always visible: a plain `table` (not a grid) with caption
   `attributions.software.summaryCaption` and two columns, `attributions.software.licenceColumn`
   and `attributions.software.countColumn` (right aligned, tabular). One row per distinct licence
   string as written in the JSON (SPDX ids and expressions are data, shown as is), sorted by count
   descending, then by licence. Two columns fit at 320px.
4. A native **`details` disclosure**, closed by default, whose `summary` is
   `attributions.software.showAll` (`count` interpolated). The `summary` is a full-width 44px-high
   row at 375 and 768, with the default disclosure triangle. Inside:
   - **768 and wider**: a plain `table`, caption `attributions.software.tableCaption`, columns
     `attributions.software.package` (mono, wraps anywhere), `attributions.software.version`
     (mono, tabular) and `attributions.software.licenceColumn`. `th scope="col"` headers; the
     package cell is `th scope="row"`. Sorted by package name. Row height `--row-height`. No
     sorting controls, no filter: the browser's find-in-page works on the open list, and Chromium
     opens a closed `details` when find matches inside it.
   - **Below 640px** (the app's table-to-card pattern): a `ul` with an accessible name from the same
     caption key (visible text above the list). Each `li`: line 1 the package name (mono, wraps
     anywhere), line 2 `attributions.software.cardVersion` and the licence, separated by
     `--space-3` (two `span`s, no punctuation joining them in code). No horizontal scroll.
5. `attributions.software.generated` in muted `--text-sm`.

The summary table shows the shape of the licences at a glance; the full list is one keypress away
and does not bury the data sources and pack rules under 150 rows.

## Components

All from [`../README.md`](../README.md); nothing new.

- Skip link, public `header`, `footer` with the two-link `nav` (shared with the app shell and
  sign-in).
- "On this page" `nav` with in-page links.
- Note panel (synthetic data) built from status tokens and the `warning` icon, like the sandbox
  banner.
- **Skeleton** (text line): retention sentences 1 and 4; source cards.
- **ErrorState** (problem+json, trace id, "Try again"): in the retention section and the sources
  section, inline, never full page.
- **Table** (plain `table`, not `role="grid"`): licence summary, package list at 640px and wider.
- Native `details`/`summary` for the package list.
- Links. No buttons on these pages except ErrorState's "Try again" and "Copy trace id".

## Data

`GET /api/v1/legal`: public, no session, no CSRF, cacheable for a short time. The implementer
fixes the exact field names in the API schema; the page needs:

- `retentionDays` (integer, from `RETENTION_DAYS`)
- `sandboxProtectedUntil` (the protection instant or the last protected day, from
  `SANDBOX_PROTECTED_UNTIL`; see the Retention section for the off-by-one)
- `sources[]`: `id`, `name`, `publisher`, `licence` (`CC-BY-4.0` | `japan-post-terms` |
  `iso20022-unstated`), `sourceUrl`, `licenceUrl` (optional), `distribution` (`committed` |
  `fetched-at-seed` | `fetched-at-build`), `retrievedAt` (ISO date), `usedFor[]` (feature ids)

Both pages use one TanStack Query key for this request, so moving from Privacy to Attributions
reuses the answer instead of loading again.

## States

### Empty

- **Privacy**: none; the page is static text plus two fetched facts.
- **Attributions, sources**: the response has zero sources. This is a fault (P-ATTR-1 says every
  dataset has an entry), so it is said plainly: `attributions.sources.empty` in place of the list,
  no ErrorState chrome.
- **Attributions, software**: `licences.json` cannot be empty (the build fails); no empty state.

### Loading

- The frame, the `h1`, the intro, "On this page" and every static section render at once from the
  bundle. Nothing on either page waits for the server except:
  - **Retention sentences 1 and 4**: each replaced by two Skeleton text lines sized to the
    sentence, under one visible caption `privacy.retention.loading` in muted `--text-sm`. The
    section has `aria-busy="true"` while loading. Sentences 2 and 3 show between them as normal.
  - **Source cards**: three Skeleton cards (an `h3`-sized line and four short lines each) under the
    visible caption `attributions.sources.loading`; the list has `aria-busy="true"`.
- Skeleton heights match the content, so nothing below shifts when the data arrives (a link from
  "On this page" to a later section lands in the right place). No shimmer under reduced motion.
- After 10 s without an answer, each caption becomes `publicPage.loading.slow`.

### Error

The request fails (network, 5xx, timeout after 15 s, or offline):

- **Privacy**: sentences 1 and 4 are replaced by one inline ErrorState inside the retention
  section: title `privacy.retention.errorTitle`, lead text `privacy.retention.errorBody`, then the
  problem+json detail (or `components.errorState.fallbackDetail`), "Error {{status}}", the trace id
  with its copy button, and "Try again". Sentences 2 and 3 stay. The page **never** falls back to a
  hard-coded number of days or date: if the server cannot say, the page says so.
- **Attributions**: the sources list is replaced by one inline ErrorState: title
  `attributions.sources.errorTitle`, the problem detail or the fallback, status, trace id, "Try
  again". The packs and software sections are unaffected.
- **Offline**: the ErrorState uses `components.errorState.offlineTitle` and
  `components.errorState.offline`, and retries by itself once the browser reports it is online.
- The ErrorState is not `role="alert"` (it did not follow a user action); it is reachable by its
  heading. After "Try again", the button enters its loading state; on success, focus moves to the
  section's `h2` (`tabindex="-1"`) so it is not lost on a removed button.

### Partial

- **Privacy**: the sandbox date is missing or null in an otherwise valid response: sentence 1
  shows; sentence 4 is omitted (nothing is guessed). The protection date has passed: sentence 4
  uses `privacy.retention.sandboxEnded`.
- **Attributions**: a source carries a licence, distribution or feature id this build does not
  know (a newer server): that row shows the `unknown` copy with the raw id in mono; the rest of the
  card renders. A source with no `licenceUrl` omits that link. A source with no `retrievedAt`
  omits the Retrieved row rather than showing a blank.

### Success

- **Privacy**: every section with the numbers filled in, for example "...deleted by a daily
  clean-up 30 days after upload." and the sandbox sentence with its date.
- **Attributions**: one card per registry entry, the packs text, the licence summary and the
  closed package list.

## Interactions

- **"On this page" links** go to `#<id>`, update the URL hash and move focus to the section's
  `h2` (`tabindex="-1"`). No smooth scrolling under `prefers-reduced-motion: reduce`. Opening a URL
  with a hash (for example `/privacy#ai`, which the README and Devpost may link) scrolls to that
  section on load; the fetched sections reserve their height, so the target does not move.
- **Footer links** are ordinary route links. The current page's link stays a link (it is
  `aria-current="page"`, not removed) so the footer is the same on both pages.
- **External links** navigate in the same tab; Back returns to the same section.
- **The package list** opens and closes with the native `details` behaviour; its open state is not
  stored.
- No polling: the data changes only on deploy.

## Keyboard map

| Key | Action | Scope |
|---|---|---|
| `Tab` / `Shift+Tab` | Skip link, "4x35", "On this page" links, links in the text, card links, `summary`, footer links | Page |
| `Enter` | Follow the focused link; activate "Try again" | Page |
| `Enter` / `Space` | Open or close the package list | `summary` |

There are no single-key shortcuts on public routes, so typing and find-in-page are never
intercepted. Tab order follows reading order at every width (at 1440 the sticky "On this page"
column comes first in the DOM and first in the tab order).

## Copy

Strings reused from other specs (not repeated below): `app.name`, `app.documentTitle`,
`appShell.skipLink.main`, `appShell.footer.privacy`, `appShell.footer.attributions`,
`appShell.footer.version`, and the ErrorState and Skeleton keys under `components.*`.

Values that are data, not copy: source names, publishers, URLs, retrieved dates, licence strings in
the software list, package names and versions, the cookie name, the repository and Anthropic URLs,
and `PRIVACY_LAST_UPDATED`.

| Key | en |
|---|---|
| `publicPage.header.home` | 4x35, go to sign in |
| `publicPage.footer.label` | About this service |
| `publicPage.onThisPage` | On this page |
| `publicPage.loading.slow` | Still loading. The server is slow to answer. |
| `privacy.page.title` | Privacy |
| `privacy.page.lastUpdated` | Last updated {{date}} |
| `privacy.page.intro` | This page explains in plain English what the hosted 4x35 service does with data. It is not legal advice and it is not a contract. |
| `privacy.synthetic.title` | Synthetic data only |
| `privacy.synthetic.body` | The hosted demo holds synthetic data only: made-up suppliers, employees and payments. Do not upload real personal data to it. |
| `privacy.operator.title` | Who runs this service |
| `privacy.operator.body` | 4x35 is an entry in the Kiroween 2026 hackathon. The developer of 4x35 runs this hosted service and decides how its data is used. |
| `privacy.processed.title` | What 4x35 processes |
| `privacy.processed.intro` | 4x35 processes two kinds of data: |
| `privacy.processed.uploads` | Files you upload: supplier and employee lists and payment files. They contain names and addresses, which are personal data under the EU GDPR and India's Digital Personal Data Protection (DPDP) Act. |
| `privacy.processed.accounts` | Accounts: your email address, a hash of your password (never the password itself) and your sign-in sessions. These are kept while the account exists. |
| `privacy.purpose.title` | Why 4x35 uses it |
| `privacy.purpose.body` | 4x35 uses this data only to structure addresses into ISO 20022 fields, check them against published rule packs, and let you review and export the result. |
| `privacy.purpose.not` | It does not sell data, use it for advertising or build profiles of people. |
| `privacy.retention.title` | How long data is kept |
| `privacy.retention.uploads` | Uploads, and everything 4x35 derives from them (records, proposed fields, review decisions, pre-flight results and exports), are deleted by a daily clean-up {{days}} days after upload. |
| `privacy.retention.locked` | A locked batch is kept until it is unlocked. The next daily clean-up then deletes it. |
| `privacy.retention.kept` | After deletion, 4x35 keeps only a fingerprint (a SHA-256 hash) of each uploaded file and counts of what was deleted. The audit log holds these fingerprints and counts, never names or address text. |
| `privacy.retention.sandbox` | Judge sandbox workspaces, which hold synthetic data only, are left out of the clean-up until the end of {{date}} (UTC). After that they are cleaned up like any other workspace. |
| `privacy.retention.sandboxEnded` | Judge sandbox workspaces were left out of the clean-up until the end of {{date}} (UTC). They are now cleaned up like any other workspace. |
| `privacy.retention.loading` | Loading the retention settings |
| `privacy.retention.errorTitle` | The retention settings could not be loaded |
| `privacy.retention.errorBody` | The number of days and the sandbox date come from the server, which did not answer. The rest of this page does not depend on it. Try again. |
| `privacy.hosting.title` | Where data is stored |
| `privacy.hosting.body` | Render hosts the app and its database in Frankfurt, Germany, in the EU. |
| `privacy.hosting.backups` | Render keeps database backups for point-in-time recovery over the past 3 days on the current plan. Deleted data can stay in these backups for up to 3 days after it is deleted. |
| `privacy.ai.title` | The AI step (optional) |
| `privacy.ai.off` | The AI step is off by default. A workspace owner can switch it on for their workspace. |
| `privacy.ai.sent` | When it is on, address text from that workspace, which can include names, is sent to Anthropic through the Anthropic API (Claude models). Anthropic acts as a sub-processor. |
| `privacy.ai.returns` | Anthropic returns labels and positions in that text only. 4x35 never takes a value from the reply: every proposed field still comes from your own text, and a person reviews it. |
| `privacy.ai.region` | Anthropic may process the text in any region it uses, not only in the EU. |
| `privacy.ai.retention` | Anthropic deletes API inputs and outputs within 30 days of receipt, under its published policy. |
| `privacy.ai.policyLink` | Read Anthropic's data retention article on privacy.claude.com |
| `privacy.cookies.title` | Cookies |
| `privacy.cookies.session` | 4x35 sets one cookie, {{cookie}}, when you sign in. It keeps you signed in, so it is strictly necessary. It expires after 12 hours without use, and after 7 days at most. |
| `privacy.cookies.none` | There are no analytics, tracking or advertising cookies, so there is no cookie banner. |
| `privacy.rights.title` | Your rights |
| `privacy.rights.ask` | You can ask for a copy of your personal data, or ask for it to be corrected or deleted. Use the contact below and say which account or workspace it concerns. |
| `privacy.rights.uploads` | Uploads are also deleted automatically by the daily clean-up described above. The app has no control to delete an upload sooner. |
| `privacy.contact.title` | Contact |
| `privacy.contact.body` | For any privacy question or request, open an issue on the 4x35 repository on GitHub. Issues are public, so do not put personal data in them. |
| `privacy.contact.link` | Open an issue on GitHub |
| `attributions.page.title` | Attributions |
| `attributions.page.intro` | 4x35 is open source under the Apache License 2.0. It uses the data and software below under their licences. |
| `attributions.sources.title` | Data sources |
| `attributions.sources.intro` | Datasets and schemas 4x35 reads to detect countries, look up postcodes and towns, validate files and check rule packs. |
| `attributions.sources.loading` | Loading the data sources |
| `attributions.sources.errorTitle` | The data sources could not be loaded |
| `attributions.sources.empty` | The server listed no data sources. That is a fault: every dataset 4x35 uses should appear here. Please report it using the contact on the Privacy page. |
| `attributions.source.publisher` | Publisher |
| `attributions.source.licence` | Licence |
| `attributions.source.distribution` | Distribution |
| `attributions.source.retrieved` | Retrieved |
| `attributions.source.usedFor` | Used for |
| `attributions.source.sourceLink` | Open the source site |
| `attributions.source.sourceLinkName` | Open the source site for {{name}} |
| `attributions.source.licenceLink` | Read the licence on its site |
| `attributions.source.licenceLinkName` | Read the licence on its site, for {{name}} |
| `attributions.licence.ccBy4` | CC BY 4.0 |
| `attributions.licence.japanPost` | Japan Post terms: no copyright is claimed on the postcode data, and it may be redistributed freely. |
| `attributions.licence.iso20022Unstated` | Licence not stated where retrieved. The files are downloaded at build time and not redistributed. |
| `attributions.licence.unknown` | {{id}} (see the licence link) |
| `attributions.distribution.committed` | Snapshot included in the repository, unmodified |
| `attributions.distribution.fetchedAtSeed` | Downloaded when the database is seeded; not redistributed |
| `attributions.distribution.fetchedAtBuild` | Downloaded at build time; not redistributed |
| `attributions.distribution.unknown` | Not described here ({{id}}) |
| `attributions.usedFor.countryDetection` | Country detection and address formats |
| `attributions.usedFor.postcodeLookup` | Postcode and town lookup |
| `attributions.usedFor.japanAddresses` | Japanese address romanisation and lookup |
| `attributions.usedFor.schemaValidation` | pain.001 schema validation |
| `attributions.usedFor.rulePacks` | Rule pack checks |
| `attributions.usedFor.unknown` | Other ({{id}}) |
| `attributions.packs.title` | Bank rule packs |
| `attributions.packs.text` | Bank and scheme names appear as text only. 4x35 shows no bank logos. |
| `attributions.packs.encoded` | Rules are encoded from public usage guides; no guide text is copied. Each pack names its source and the date it was retrieved. |
| `attributions.packs.results` | Every result names the pack and version it was checked against, in the form "checked against pack@version". 4x35 does not say what a bank will do with a file, and it does not certify compliance. |
| `attributions.packs.swift` | Swift has not set a new date for ending unstructured addresses, so 4x35 shows no cutover date. |
| `attributions.software.title` | Open-source software |
| `attributions.software.intro` | The production build of 4x35 includes {{count}} open-source packages. Each is used under its own licence. |
| `attributions.software.summaryCaption` | Packages by licence |
| `attributions.software.licenceColumn` | Licence |
| `attributions.software.countColumn` | Packages |
| `attributions.software.showAll` | Show all {{count}} packages |
| `attributions.software.tableCaption` | Production packages, with version and licence |
| `attributions.software.package` | Package |
| `attributions.software.version` | Version |
| `attributions.software.cardVersion` | Version {{version}} |
| `attributions.software.generated` | This list is generated from the installed packages when the app is built. |

Copy checks for the reviewer: no sentence says a bank will accept or reject anything; no Swift date
appears; the privacy page says it is not legal advice; the synthetic-data note is the first thing
after the intro. The facts in `privacy.hosting.backups` (3 days), `privacy.cookies.session`
(12 hours, 7 days) and `privacy.ai.retention` (30 days) are static copy tied to the Render plan,
`apps/server/src/identity/sessions.ts` and Anthropic's policy: whoever changes one of those changes
the copy in the same PR.

## Accessibility

- Landmarks: `header`, `nav` "On this page", `main#main`, `footer` with `nav` "About this service".
  Two `nav`s, each with a distinct `aria-label`. One `h1` per page; `h2` per section; `h3` per
  source card. No heading levels skipped.
- Static text renders from the bundle without waiting for the server; the fetched parts say what
  they are waiting for in visible text, never a bare spinner.
- `aria-busy="true"` on the retention section and the sources list while loading; removed on
  success or error. No live-region announcement on load (the user did not ask for it); after
  "Try again" succeeds, focus moves to the section `h2`, which is enough.
- Links: underlined in text; distinct accessible names per card (`sourceLinkName`,
  `licenceLinkName`) that start with the visible text (WCAG 2.5.3). The current footer link has
  `aria-current="page"` plus underline and weight, not colour alone.
- The synthetic-data note: `role="note"`, icon `aria-hidden`, title and body in text; contrast of
  `--color-text` and `--status-warning-fg` on `--status-warning-bg` is covered by the token test.
- Tables: `caption`, `th scope="col"`, row header `th scope="row"` for the package name; numbers
  right aligned with tabular numerals. Below 640px the package table becomes a list, so nothing
  scrolls horizontally at 320px or 400% zoom.
- `details`/`summary`: native semantics; the `summary` text includes the count.
- Targets: 44 x 44 at 375 and 768 (header link, "On this page" rows, card links, `summary`, footer
  links); at least 24 x 24 at 1440.
- Focus ring on every link, `summary` and button: `--focus-ring-width` in `--color-focus` with
  `--focus-ring-offset`. Focus is never hidden under the sticky "On this page" column or the
  header (scroll margin on headings equals the header height plus `--space-4`, WCAG 2.4.11).
- Dates in `time` elements with ISO `datetime`; local formatting. Source names and publishers get
  `dir="auto"` so any script renders in its direction.
- The page sets `lang` from the active locale; the cookie name, package names, versions and
  unknown ids are in `code` with `translate="no"`.
- Axe with no WCAG 2.2 AA violations on both routes, signed out, in both themes (ticket acceptance
  4); M3-10 adds both routes to `a11y.spec.ts` if it lands later.
