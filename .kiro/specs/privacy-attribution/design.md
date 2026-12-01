# Design Document

This is the spec of ticket M3-12, the privacy notice and the attributions page.

## Overview

Addresses are personal data under GDPR and India's DPDP law (PROJECT.md §9.1). The product
already does fixed, code-level things with that data: a 30-day purge (`RETENTION_DAYS`), audit
events that keep hashes only, a judge-sandbox exemption until `SANDBOX_PROTECTED_UNTIL`, and an
opt-in LLM sub-processor (ADR 0014, ADR 0023). This ticket adds two public pages that state those
facts in plain English, and a registry that ties every third-party dataset the product loads to
its licence and source, so `NOTICE`, the registry and the rendered attributions page can never
disagree.

Everything already exists except the two web routes, the licence generator, the registered legal
routes, and the footer/sign-in links:

- `packages/core/src/attribution/sources.ts` — the Source_Registry (`DATA_SOURCES`,
  `findDataSource`). Already written; this design does not change it.
- `packages/core/src/retention/eligible.ts` — `RETENTION_DAYS`, `SANDBOX_PROTECTED_UNTIL`,
  `isPurgeEligible`, `retentionCutoff`. Already written.
- `apps/server/src/legal/routes.ts` — `legalFacts()`, `LegalSchema`, `registerLegalRoutes`.
  Already written, not yet wired into `apps/server/src/app.ts`.
- `apps/server/src/authz/matrix.ts` — `GET /api/v1/legal` already classified `public`,
  `workspace: false`.
- `packages/core/test/attribution.test.ts`, `packages/core/test/retention-constants.test.ts`,
  `apps/server/test/legal.test.ts` — already written (P-ATTR-1's core leg and P-RET-COPY's core
  and server legs).
- `NOTICE` — already carries the five `[id: <id>]` entries.

What this ticket still builds: registering the legal routes in `apps/server/src/app.ts`; the
Licence_Script and the Licences_File; the two web routes (`privacy.tsx`, `attributions.tsx`) with
their Public_Frame, i18n keys, loading/error states; the footer and sign-in links; the Playwright
suite "public pages"; the web leg of P-RET-COPY; and the `docs/design/screens/` copy table these
pages render from (the project's copy-table convention, `apps/web/test/copy-sync.test.ts`).

## Architecture

```mermaid
flowchart TB
    subgraph core["packages/core/src"]
        sources["attribution/sources.ts\nDATA_SOURCES, findDataSource"]
        eligible["retention/eligible.ts\nRETENTION_DAYS, SANDBOX_PROTECTED_UNTIL"]
    end

    subgraph server["apps/server/src"]
        legalRoutes["legal/routes.ts\nlegalFacts(), GET /api/v1/legal"]
        appTs["app.ts\nregisterLegalRoutes(app)"]
        matrix["authz/matrix.ts\n(already) public, workspace: false"]
    end

    subgraph web["apps/web/src"]
        privacyPage["routes/privacy.tsx"]
        attrPage["routes/attributions.tsx"]
        publicFrame["app/PublicFrame.tsx"]
        footer["app/Shell.tsx Footer\n+ sign-in.tsx"]
        licencesJson["generated/licences.json\n(scripts/licences.mjs)"]
    end

    subgraph notice["repo root"]
        NOTICE["NOTICE\n(already written)"]
    end

    sources --> legalRoutes
    eligible --> legalRoutes
    legalRoutes --> appTs
    appTs -- "GET /api/v1/legal" --> privacyPage
    appTs -- "GET /api/v1/legal" --> attrPage
    sources -. "checked against" .-> NOTICE
    privacyPage --> publicFrame
    attrPage --> publicFrame
    attrPage --> licencesJson
    footer --> privacyPage
    footer --> attrPage
```

The pipeline is one-directional and matches `never-invent` steering: the registry and the
retention constants are the single source; the server restates them (`legalFacts()`), never
recomputes or re-literal-izes them; the web pages render only what the endpoint returns, with no
literal retention day count or sandbox date in page source, i18n values, or the attributions
markup. `packages/core` stays pure (no fetch, no DOM); `apps/server` depends on `@4x35/core`;
`apps/web` depends on neither — it fetches `GET /api/v1/legal` like any other API client call
(`apps/web/src/lib/api.ts` pattern).

## Components and Interfaces

### `apps/server/src/app.ts` — route registration

The only change needed on the server side: call the existing `registerLegalRoutes(app)` where the
other public routes are registered (alongside `healthz`/`readyz`/identity routes), so
`GET /api/v1/legal` actually serves `legalFacts()`. No new schema, no new module.

### `apps/web/src/lib/legal.ts` — typed client for the endpoint

A small typed fetch, following the `apps/web/src/lib/api.ts` convention (same-origin fetch,
`ApiError`/`toProblem` on non-200), with no session cookie requirement since the route is public:

```ts
export interface LegalFacts {
  retention: { days: number; sandboxProtectedUntil: string; auditKeepsHashesOnly: true };
  sources: DataSourceDTO[];
}
export async function fetchLegal(): Promise<LegalFacts>;
```

`DataSourceDTO` mirrors the shape `legalFacts()` returns (`id`, `aliases`, `name`, `publisher`,
`url`, `licence`, `licenceUrl`, `distribution`, `retrieved`, `usedBy`) — a plain type, not an
import from `@4x35/core` (the web package has no dependency on core, per the comment already in
`apps/server/src/legal/routes.ts`).

### `apps/web/src/app/PublicFrame.tsx` — layout for pages reachable without a session

A frame distinct from the signed-in `Shell`: skip link, a minimal header (product name, no
workspace switcher, no user menu), a `<main>` region, and a footer with links to both public
pages (Requirement 9.2). Used by both `privacy.tsx` and `attributions.tsx`. It renders regardless
of session state — it does not call `useSession` or redirect to `/sign-in` — satisfying
Requirement 9.1 (no redirect for an unauthenticated visitor).

### `apps/web/src/routes/privacy.tsx`

```ts
export function PrivacyPage(): JSX.Element
```

Uses `useQuery({ queryKey: ["legal"], queryFn: fetchLegal })` (TanStack Query, matching the
`batch-status.tsx` pattern). States:
- loading → `<Skeleton variant="text" />` blocks for each copy section (Requirement 10.1).
- error → `<ErrorState problem={error} onRetry={() => void refetch()} />` (Requirement 10.2);
  `ErrorState` already supports a bare retry action with no `onSignIn`/`onReload` since this page
  has no session concept.
- success → renders the Copy_Table sections (Requirement 5.1–5.11), with `retention.days` and
  `retention.sandboxProtectedUntil` from the fetched `LegalFacts`, not from a literal (Requirement
  6.1).

Rendering the sandbox date (resolves the open point the requirements author flagged): the page
renders the fetched ISO instant `sandboxProtectedUntil` formatted in UTC as a calendar date (e.g.
`new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" }).format(new
Date(sandboxProtectedUntil))` → "30 January 2027"), and the copy is worded "until
`<date>`" (`privacy.llm.sandboxUntil` or similar key, interpolated with that formatted string) —
never "through `<date>`" and never subtracting a day. `SANDBOX_PROTECTED_UNTIL` is defined as the
exclusive end of the window (`sandboxProtected(now)` is `now.getTime() <
SANDBOX_PROTECTED_UNTIL.getTime()`, `packages/core/src/retention/eligible.ts` lines 29-31), so
"protected until 30 January 2027" is the precise, non-invented reading of the instant the page
receives; the page performs no date arithmetic of its own and invents no cutoff beyond formatting
the UTC calendar date of the instant served.

### `apps/web/src/routes/attributions.tsx`

```ts
export function AttributionsPage(): JSX.Element
```

Same `useQuery(["legal"], fetchLegal)` (shared cache key with the privacy page — both pages hit
the same endpoint, so a visitor who opens one then the other does not refetch). States: loading
(Skeleton), error (ErrorState with retry), success renders:
- One row per `sources` entry: name, publisher, licence, a link to `url`, a link to `licenceUrl`,
  `retrieved` (Requirement 7.1). `iso20022-xsd`'s row carries the `docs/evidence/xsd-licence.md`
  finding ("licence not stated") via its existing `licence: "iso20022-unstated"` value mapped to
  copy key `attributions.licence.iso20022-unstated` (Requirement 7.3).
- The "bank names are text only, no logos" and "rules encoded from public guides, no guide text
  copied" statements (Requirement 7.4), static i18n copy (no data dependency).
- The production-dependency licence table, read from the bundled `generated/licences.json`
  (statically imported, not fetched — Requirement 7.5, 8.9) — a `<table>` of `name`, `version`,
  `licence` sorted by name (already the Licences_File's sort order, so no client re-sort needed).

### `scripts/licences.mjs` — Licence_Script

A Node-only script (no new dependency, Requirement 8.4):

1. Read `package-lock.json`'s `packages` map; keep entries that are not `dev: true` and not a
   workspace package (no `link: true`, path not under `packages/`, `apps/`, `integrations/`).
2. For each kept package, read `licence` from the installed `node_modules/<pkg>/package.json`'s
   `license` field; if the package is an optional platform binary not installed (absent from
   `node_modules`), fall back to the lockfile's own `license` field for that entry.
3. Validate the licence string against `Allow_List`. An SPDX expression is accepted only if every
   OR-alternative, or every AND-term, is on the list (parse `(A OR B)` / `A AND B` with a small
   hand-rolled splitter — no SPDX-parsing dependency, Requirement 8.4). Missing licence or a
   disallowed one → `process.exit(1)` after printing the package name and version (Requirement
   8.6).
4. Write `apps/web/src/generated/licences.json` as `{ generatedFrom: "package-lock.json",
   packages: [{ name, version, licence }] }` sorted by `name` (Requirement 8.3, 8.9).
5. `--check`: generate into memory, compare with the committed file via `JSON.stringify` equality;
   mismatch → exit 1 (Requirement 8.7).
6. `apps/web/package.json`'s `build` script becomes `node ../../scripts/licences.mjs --check &&
   tsc -b && vite build` (today: `"build": "tsc -b && vite build"`), satisfying Requirement 8.8 —
   `--check` (not a plain run) so the build fails on drift rather than silently rewriting the
   committed file.

### `apps/web/src/generated/licences.json`

Generated, committed (Requirement 8.9 requires every production dependency listed; a committed
file is how `attributions.tsx` imports it with no network call, Requirement 7.5). The directory
does not yet exist — created by this ticket's first run of the script.

### Footer and sign-in links

`apps/web/src/app/Shell.tsx`'s `Footer()` (today: one `<p>` of retention copy, no links) gains two
`<Link>`s to `/privacy` and `/attributions` using the existing i18n keys already reserved in
`docs/design/screens/app-shell.md`'s copy table: `appShell.footer.attributions` ("Attributions"),
`appShell.footer.privacy` ("Privacy") — Requirement 9.3. `apps/web/src/routes/sign-in.tsx` gains
the same two links in its own footer region, with new keys (`signIn.footer.privacy`,
`signIn.footer.attributions`, since `sign-in-and-invite.md`'s copy table does not yet reserve
them) — Requirement 9.4.

### Router wiring

`apps/web/src/router.tsx` adds two routes, following the existing flat `createRoute` pattern:

```ts
const privacy = createRoute({ getParentRoute: () => root, path: "/privacy", component: PrivacyPage });
const attributions = createRoute({ getParentRoute: () => root, path: "/attributions", component: AttributionsPage });
```

Both are children of `root` directly (not nested under any session-gated layout), so no
sign-in redirect logic ever runs for them — consistent with `PublicFrame` not consulting session
state.

## Data Models

No new persisted data model. The two response-shaping types already exist
(`apps/server/src/legal/routes.ts`: `LegalSchema`, `Legal`). This ticket adds one new file-shaped
type, the Licences_File:

```ts
interface LicencesFile {
  generatedFrom: "package-lock.json";
  packages: ReadonlyArray<{ name: string; version: string; licence: string }>;
}
```

and the web-side mirror of `DataSource` (`apps/web/src/lib/legal.ts`, no core import):

```ts
interface DataSourceDTO {
  id: string;
  aliases: readonly string[];
  name: string;
  publisher: string;
  url: string;
  licence: "CC-BY-4.0" | "japan-post-terms" | "iso20022-unstated";
  licenceUrl: string;
  distribution: "committed" | "fetched-at-seed" | "fetched-at-build";
  retrieved: string;
  usedBy: readonly string[];
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The two properties this ticket names, P-ATTR-1 and P-RET-COPY, are both already implemented at
the core/server layer (`packages/core/test/attribution.test.ts`,
`packages/core/test/retention-constants.test.ts`, `apps/server/test/legal.test.ts`). These are
existence checks over fixed artifacts (the registry array, `NOTICE`'s text, two SQL files, one
constant module) rather than checks over a generated input space, so they are implemented as
plain vitest assertions, not fast-check generators — each test enumerates the actual registry,
the actual `NOTICE` file, the actual migration SQL, and asserts the fixed relationship holds.
This ticket's remaining work — the privacy page's web test, and the Playwright "public pages"
suite — is also over fixed artifacts (one fetched payload, one rendered page), not a generated
input space.

### Property 1: P-ATTR-1 every dataset is registered, noticed and shown

FOR ALL Dataset_Ids found in `data/sources.json`, in `fetch_source <id>` calls of
`scripts/data/*.sh`, and in Pack_Dataset_Sources of the bundled rule packs, THE Attribution_Tests
SHALL satisfy that `findDataSource` resolves the id, that `NOTICE` carries a matching `[id: <id>]`
entry with that Data_Source's licence name and source URL, and that the rendered Attributions_Page
shows that Data_Source's name, licence and source URL.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

- Core leg (already written): `packages/core/test/attribution.test.ts`, describe block
  `"P-ATTR-1: every referenced dataset is registered and in NOTICE"`.
- Rendered-page leg (this ticket): a single Playwright test named with `P-ATTR-1` in
  `apps/web/e2e/public-pages.spec.ts`, suite `"public pages"`, asserting for every entry of
  `DATA_SOURCES` (imported from `@4x35/core` in the Playwright spec, which runs in Node, not the
  browser bundle) that the rendered `/attributions` page's text contains that entry's `name`,
  licence copy, and `url`.
- Supporting test (already written, not itself carrying the property id):
  `apps/server/test/legal.test.ts` — asserts the endpoint the page reads returns the registry
  unchanged (`"answers the whole data-source registry, in registry order"`), which is what makes
  the Playwright leg a true check of the registry rather than of some other hard-coded page
  content.
- Planted-bug task: when the Playwright leg is implemented, the task temporarily removes
  `geonames-postal` from `NOTICE` (same edit the core test's existing `"catches a planted gap"`
  case performs) and confirms the new Playwright test fails against the already-passing core test;
  then restores `NOTICE` and records the counterexample/seed. (The core-side planted bug for this
  property was already proven and is recorded in the core test's own `"catches a planted gap"`
  case; this ticket's task adds the page-rendering leg and must independently demonstrate that leg
  fails on the same gap before restoring the file.)

### Property 2: P-RET-COPY the privacy page's retention facts equal the purge job's constants

FOR ALL of the migration interval in `drizzle/0001_schema.sql` and the trigger interval in
`drizzle/0002_immutability.sql`, the Legal_Payload served by `GET /api/v1/legal`, and the rendered
Privacy_Page, THE Retention_Copy_Tests SHALL satisfy that each equals `RETENTION_DAYS` and
`SANDBOX_PROTECTED_UNTIL` as exported by `packages/core/src/retention/eligible.ts`, with no
independent literal.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6**

- Core leg (already written, carries the property id in its describe block): `packages/core/
  test/retention-constants.test.ts`, describe `"P-RET-COPY: the retention facts on the privacy
  page are the purge's constants"` — checks the two SQL files and `isPurgeEligible`/
  `retentionCutoff` behavior against `RETENTION_DAYS` and `SANDBOX_PROTECTED_UNTIL`. This is the
  one test whose name carries the property id as required by Requirement 12.2; the tests below
  support it but do not themselves re-assert the id in their titles beyond referencing P-RET-COPY
  in a comment, per the existing file header conventions already in the repository.
- Server leg (already written): `apps/server/test/legal.test.ts` — asserts the Legal_Payload
  equals `RETENTION_DAYS`/`SANDBOX_PROTECTED_UNTIL` unrestated.
- Web leg (this ticket): `apps/web/test/privacy.test.tsx`, a component test that mocks
  `fetchLegal` to return `retention.days` and `retention.sandboxProtectedUntil` values that differ
  from the real `RETENTION_DAYS`/`SANDBOX_PROTECTED_UNTIL` (e.g. 45 days, a different date) and
  asserts the rendered page shows the mocked values, not the real constants — proving the page
  has no independent literal (Requirement 6.5 in full: "when those values differ from the real
  constants").
- Planted-bug task: the task that adds the core leg's SQL check already exists; this ticket's new
  web-leg task plants its own bug — changing the mocked/page rendering to read a hypothetical
  hard-coded `30` instead of the fetched value — and confirms `apps/web/test/privacy.test.tsx`
  fails, then restores the fetched-value rendering and records the counterexample/seed. Per the
  ticket note, the migration-interval planted bug (31 days in `drizzle/0001_schema.sql`) is the
  core leg's counterexample, already exercised by `retention-constants.test.ts`'s structure; the
  task recording this ticket's work re-runs that planted bug against the full chain (core, server,
  web) to confirm all three legs fail together, then restores the migration and records the
  counterexample and seed.

## Error Handling

- `GET /api/v1/legal` has no error branch of its own: `legalFacts()` is pure and synchronous, so
  the route can only return 200. A thrown error from Hono's own request handling (malformed
  headers, etc.) is handled by the existing global error middleware (`apps/server/src/app.ts`),
  unchanged by this ticket.
- Web fetch failures (network error, non-200, malformed JSON) surface as `ApiError` from
  `fetchLegal`, following the existing `apps/web/src/lib/api.ts` convention; `useQuery`'s `error`
  is passed straight to `<ErrorState problem={error} onRetry={...} />` with no `onSignIn` (the
  page has no session) and no `onReload` (no conflict semantics for a read-only GET) — Requirement
  10.2.
- `Licence_Script` failure modes exit with code 1 and a message naming the offending package
  (Requirement 8.6) or naming the file as out of date (`--check`, Requirement 8.7); both are
  build-time failures surfaced through CI/the `Web_Build`, not runtime errors.
- A licence string that is an unrecognized SPDX shape (not a single id, not a simple `A OR B` / `A
  AND B`) is treated as disallowed (fails closed) rather than guessed at — consistent with
  never-invent: an ambiguous licence does not get silently approved.

## Testing Strategy

PBT is not used for this ticket's remaining work. P-ATTR-1 and P-RET-COPY are checks over fixed,
small artifacts — one registry array, one `NOTICE` file, two SQL files, one constants module, one
fetched payload, one rendered page — not properties that vary meaningfully over a generated input
space; the existing core/server tests already implement them as direct assertions, and the two
new legs added by this ticket (the Playwright rendering check, the web component mock-divergence
check) follow the same style. Unit and integration/e2e tests carry all remaining acceptance
criteria:

- **`apps/server/src/app.ts`**: unit test asserting `app.request("/api/v1/legal")` returns 200
  (already proven in `apps/server/test/legal.test.ts` once routes are registered — no new test
  file needed, that test currently exercises `createApp` directly and will pass once
  `registerLegalRoutes` is wired in).
- **`scripts/licences.mjs`**: unit tests covering: enumerates production, non-workspace packages
  only; reads `license` from an installed package's `package.json`; falls back to the lockfile
  field for an uninstalled optional platform package; accepts an `A OR B` expression when one
  side is allowed; rejects a package with no licence field (exit 1, package named); `--check`
  exits 1 when the committed file differs from a fresh run. These are example-based (the input
  space — SPDX expression shapes — is small and enumerable, not a candidate for generation).
- **`apps/web/src/routes/privacy.tsx`**, **`attributions.tsx`**: component tests
  (`apps/web/test/privacy.test.tsx`, `apps/web/test/attributions.test.tsx`) for the loading
  Skeleton, the ErrorState-with-retry path (mock `fetchLegal` to reject, click retry, assert
  refetch), and the success path rendering every `DATA_SOURCES` entry's name/licence/url
  (attributions) and every Copy_Table section (privacy) — plus the P-RET-COPY web leg above.
- **`apps/web/test/no-literal-strings.test.ts`**, **`copy-sync.test.ts`**: unchanged test files,
  automatically cover the new routes since both scan `src/routes/` already (per their existing
  `DIRS`/`SRC` globs) — this ticket must add the Copy_Table sections to
  `docs/design/screens/privacy-and-attributions.md` so `copy-sync.test.ts` has something to check
  the new i18n keys against, rather than adding a new test file.
- **`apps/web/e2e/public-pages.spec.ts`**, suite `"public pages"` (Playwright, new file): no
  session cookie set for the whole suite (unlike `thin-slice*.spec.ts`, which calls `signIn`);
  asserts: `/privacy` and `/attributions` return 200 and render without redirecting to
  `/sign-in`; the P-ATTR-1 rendering leg above; axe reports no WCAG 2.2 AA violation at the
  default viewport (`AxeBuilder`, same pattern as `gallery-a11y.spec.ts`); the whole page is
  keyboard-reachable (tab through interactive elements, same `INTERACTIVE` selector pattern as the
  existing e2e helpers); the footer and sign-in page each contain working links to both routes.
- **Wording check** (Requirement 11.3, already partly automatable): a unit test or the existing
  `grep -niE 'will (accept|reject)' apps/web/src/i18n/en.json` step in the ticket's Validation
  Gate — this ticket's task must ensure the new privacy/attributions copy it adds to `en.json`
  does not introduce a match, and should add an example-based test asserting the pattern is absent
  from the full `en.json` (not just rely on the shell grep in CI) if the project does not already
  have one; `apps/web/test/no-literal-strings.test.ts` and `copy-sync.test.ts` do not cover
  wording content, only key/literal structure, so this is a genuinely new, small example-based
  check.
- **`ui-reviewer` PASS** (Requirement 10.6): manual/agent review step per the project's existing
  `ui-reviewer` process, run against both pages' screenshots once built; not a vitest/Playwright
  test.

## As-built notes (M3-12)

Review edits by Claude Code after the spec was written; the code follows these where they differ from the sections above.

- **Sandbox date.** The screen spec (`docs/design/screens/privacy-and-attributions.md`, written after this design) words the sentence "until the end of `{{date}}` (UTC)" and shows the **last protected day**: the client formats `SANDBOX_PROTECTED_UNTIL − 1 ms` (2027-01-30T00:00Z → 29 Jan 2027). Saying "until 30 January 2027" would read as inclusive of that day, which the exclusive bound in `eligible.ts` is not. After the instant has passed, `privacy.retention.sandboxEnded` is used. `sandboxSentence` in `privacy.tsx` is pinned by `privacy.test.tsx`.
- **Files.** One shared module `apps/web/src/app/public.tsx` (frame, footer links, the legal query, "On this page", sections) instead of `PublicFrame.tsx` + `lib/legal.ts`; the client types live in `lib/api.ts`. The licence-script tests are `apps/web/test/attributions-licences.test.ts` (inside a workspace, so the gate's `attributions` filter runs them) instead of `scripts/licences.test.mjs`. The AC 5 wording checks are in `privacy.test.tsx` ("copy of the public pages") instead of a separate `wording.test.ts`.
- **Recorded response.** The web tests replay `apps/web/test/fixtures/legal.json`, recorded from the real endpoint; `apps/server/test/legal.test.ts` fails if it drifts from the live response.
- **Licence list.** 163 production packages (151 installed; 12 optional `@node-rs/argon2-*` binaries for other platforms take the lockfile's licence field, so the file is the same on every platform). `landing-checks.sh` runs `node scripts/licences.mjs --check`; the Dockerfile copies the script into the build stage because the web build runs it.
- **Copy.** `privacy.ai.policyLink` names privacy.claude.com, where Anthropic's retention article is, not anthropic.com. The facts were re-read on 2026-12-01 (`docs/evidence/llm-providers.md`).
