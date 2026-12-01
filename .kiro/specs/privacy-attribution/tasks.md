# Implementation Plan: Privacy notice and attributions (M3-12)

## Overview

This plan builds what design.md lists as not yet built: the legal route registration, the Licence_Script and Licences_File, the web client, the Public_Frame, the two public routes, the footer and sign-in links, the wording check, the Playwright suite "public pages", and the web leg of P-RET-COPY. The registry, the retention constants, `legalFacts()`, the authz matrix entry, `NOTICE` and the core and server tests are listed as already built.

Claude Code is changing the worktree concurrently. Every task starts with a verify step. IF the artifact already exists and satisfies the listed checks, THEN mark the task `[x]` and skip it. Do not rewrite a file that already satisfies the task.

Every item cites ticket M3-12. Tests sit next to the code they cover. Each property task records its planted bug (counterexample and seed) in the "Planted-bug record" section below before the real code is restored.

## Tasks

- [x] 1. Register the legal routes on the server (M3-12)
  - [x] 1.1 Wire `registerLegalRoutes(app)` into `apps/server/src/app.ts` (M3-12)
    - Verify first: `grep registerLegalRoutes apps/server/src/app.ts`. IF it is registered next to the other public routes, skip the edit.
    - Register it with the other public routes. Add no new schema or module.
    - Run `npm run test -w apps/server -- legal`. `apps/server/test/legal.test.ts` must pass (status 200 without a session, payload equals `RETENTION_DAYS`, `SANDBOX_PROTECTED_UNTIL` and `DATA_SOURCES`, OpenAPI entry present).
    - Verify `apps/server/src/authz/matrix.ts` still classifies `GET /api/v1/legal` as `public` with `workspace: false`.
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6_

- [x] 2. Build the Licence_Script and the Licences_File (M3-12)
  - [x] 2.1 Write `scripts/licences.mjs` (M3-12)
    - Verify first: IF the file exists and 2.2 passes against it, skip.
    - Use only Node.js built-ins. Enumerate non-dev, non-workspace packages of `package-lock.json`.
    - Read the licence from the installed `node_modules/<pkg>/package.json`. Use the lockfile field only for an optional platform binary that is not installed.
    - Accept an SPDX expression only if every OR alternative, or every AND term, is on the Allow_List. Treat an unrecognised expression shape as disallowed.
    - Exit 1 and name the package on a missing or disallowed licence.
    - Write `apps/web/src/generated/licences.json` as `{ generatedFrom, packages: [{ name, version, licence }] }` sorted by name.
    - `--check` exits 1 when the committed file differs from a fresh generation.
    - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7_

  - [x] 2.2 Write unit tests next to the script, `scripts/licences.test.mjs` (M3-12)
    - Cases: only production non-workspace packages are listed; licence read from an installed `package.json`; lockfile fallback for an uninstalled optional platform package; `A OR B` accepted when every alternative is allowed; `A OR B` rejected when one alternative is off the list; no licence exits 1 and names the package; output sorted by name; `--check` exits 1 on a stale file.
    - Run them with the project's vitest setup, or with `node --test` if the repo already runs `scripts/*.test.mjs` that way. Check how existing script tests are run and follow that.
    - _Requirements: R8.1, R8.2, R8.3, R8.5, R8.6, R8.7_

  - [x] 2.3 Generate the Licences_File and run the script in the Web_Build (M3-12)
    - Run `node scripts/licences.mjs` and commit `apps/web/src/generated/licences.json`.
    - In `apps/web/package.json`, make `build` run `node ../../scripts/licences.mjs --check` before `vite build`. IF the build script already does so, skip.
    - Verify `node scripts/licences.mjs --check` exits 0 and the file lists every production dependency with a licence.
    - _Requirements: R8.8, R8.9_

- [x] 3. Web client, Public_Frame, copy table and i18n (M3-12)
  - [x] 3.1 Add the typed client `apps/web/src/lib/legal.ts` and its test (M3-12)
    - Verify first: IF `fetchLegal` and `LegalFacts` exist, skip.
    - Export `LegalFacts`, `DataSourceDTO` and `fetchLegal()` using the same-origin fetch and `ApiError` convention of `apps/web/src/lib/api.ts`. Import nothing from `@4x35/core`.
    - Write `apps/web/test/legal.test.ts`: a 200 response parses to `LegalFacts`; a non-200 response throws `ApiError`.
    - _Requirements: R4.2, R6.1, R10.2_

  - [x] 3.2 Add the Copy_Table and i18n keys (M3-12)
    - Verify first: IF `docs/design/screens/privacy-and-attributions.md` has a Copy table and `apps/web/src/i18n/en.json` has every key, skip.
    - Write the Copy table in `docs/design/screens/privacy-and-attributions.md`: one key per statement of R5.1 to R5.11 and R7.2 to R7.4, the loading and error copy, and the footer and sign-in link keys (`appShell.footer.privacy`, `appShell.footer.attributions`, `signIn.footer.privacy`, `signIn.footer.attributions`).
    - Add the same keys to `apps/web/src/i18n/en.json`. The retention days and the sandbox date are interpolation parameters, never literals. Do not write `will accept` or `will reject`. Show no Swift cutover date as set.
    - Run `npm run test -w apps/web -- copy-sync no-literal-strings`.
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10, R5.11, R6.1, R7.2, R7.4, R9.3, R9.4, R10.3, R11.1, R11.2_

  - [x] 3.3 Add `apps/web/src/app/PublicFrame.tsx` and its test (M3-12)
    - Verify first: IF the file exists with a skip link, header, main region and footer links to both pages, skip.
    - Render the frame without `useSession` and without any redirect to sign-in.
    - Write `apps/web/test/public-frame.test.tsx`: skip link, header, `main` landmark, and footer links to `/privacy` and `/attributions` are present.
    - _Requirements: R9.1, R9.2, R10.4_

- [x] 4. Public pages and routes (M3-12)
  - [x] 4.1 Implement `apps/web/src/routes/privacy.tsx` and its component test (M3-12)
    - Verify first: IF the page exists and `apps/web/test/privacy.test.tsx` passes, skip.
    - Use `useQuery({ queryKey: ["legal"], queryFn: fetchLegal })`. Show a Skeleton while loading and an ErrorState with a retry that refetches on failure.
    - Render the Copy_Table sections. Show `retention.days` from the fetched payload. Format `sandboxProtectedUntil` as a UTC calendar date with `Intl.DateTimeFormat` and word it "until `<date>`". Do no date arithmetic and put no retention literal in the page source.
    - Write `apps/web/test/privacy.test.tsx`: loading Skeleton; ErrorState and retry repeats the request; success shows every section of R5.1 to R5.11 from i18n keys.
    - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10, R5.11, R6.1, R10.1, R10.2, R10.3_

  - [x] 4.2 Implement `apps/web/src/routes/attributions.tsx` and its component test (M3-12)
    - Verify first: IF the page exists and `apps/web/test/attributions.test.tsx` passes, skip.
    - Use the same `["legal"]` query key. Show a Skeleton while loading and an ErrorState with retry on failure.
    - For each source show name, publisher, licence, a link to `url`, a link to `licenceUrl` and `retrieved`. Map `iso20022-unstated` to the licence-not-stated copy of `docs/evidence/xsd-licence.md`.
    - Show the "bank names are text only, no logos" and "rules encoded from public guides, no guide text copied" statements.
    - Render the dependency table from a static import of `apps/web/src/generated/licences.json`, with no network request.
    - Write `apps/web/test/attributions.test.tsx`: Skeleton; ErrorState and retry; every source row renders; the dependency table renders from the Licences_File.
    - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R10.1, R10.2, R10.3_

  - [x] 4.3 Add the two routes in `apps/web/src/router.tsx` (M3-12)
    - Verify first: IF `/privacy` and `/attributions` are already routes of `root`, skip.
    - Add both as children of `root`, outside any session-gated layout, each rendered inside `PublicFrame`.
    - Extend the existing router test next to `router.tsx`, if one exists, to assert that both paths resolve without a session. Otherwise cover this in task 7.1.
    - _Requirements: R9.1_

- [x] 5. Footer and sign-in links (M3-12)
  - [x] 5.1 Link both pages from `apps/web/src/app/Shell.tsx` (M3-12)
    - Verify first: IF `Footer()` already links to both routes with the `appShell.footer.*` keys, skip.
    - Add the two links. Update or add the Shell test next to the component to assert both links.
    - _Requirements: R9.3_

  - [x] 5.2 Link both pages from `apps/web/src/routes/sign-in.tsx` (M3-12)
    - Verify first: IF the page already links to both routes, skip.
    - Add the two links with the `signIn.footer.*` keys. Update or add the sign-in test next to the page to assert both links.
    - _Requirements: R9.4_

- [x] 6. Wording check (M3-12)
  - [x] 6.1 Add an example-based wording test `apps/web/test/wording.test.ts` (M3-12)
    - Verify first: IF a test already asserts the pattern is absent from `en.json`, skip.
    - Assert that `apps/web/src/i18n/en.json` has no match for `will (accept|reject)` (case-insensitive) and that no privacy or attributions value presents a Swift cutover date as set.
    - _Requirements: R11.1, R11.2, R11.3_

- [x] 7. Playwright suite "public pages" (M3-12)
  - [x] 7.1 Write `apps/web/e2e/public-pages.spec.ts`, suite named "public pages" (M3-12)
    - Run the suite with no session. Do not call `signIn`.
    - Tests: `/privacy` and `/attributions` render without a redirect to sign-in; both pages pass axe with no WCAG 2.2 AA violation (same `AxeBuilder` pattern as `gallery-a11y.spec.ts`); every interactive element is reachable by keyboard; the app footer and the sign-in page link to both routes.
    - _Requirements: R9.1, R9.2, R9.3, R9.4, R10.4, R10.5_

- [x] 8. Property tests (M3-12)
  - [x] 8.1 P-ATTR-1 core leg: confirm and re-prove the planted bug (M3-12)
    - **Validates: P-ATTR-1**
    - Verify first: `packages/core/test/attribution.test.ts` has a test whose title contains `P-ATTR-1`, covering `data/sources.json`, `fetch_source` ids in `scripts/data/*.sh`, Pack_Dataset_Sources, `NOTICE` entries with licence and URL, and a failure message that names the missing id. IF it does, do not rewrite it.
    - Planted bug: remove the `[id: geonames-postal]` entry from `NOTICE`. Run `npm run test -w packages/core -- attribution`. Confirm the test fails and names `geonames-postal`. Record the counterexample and seed in the Planted-bug record. The test uses fixed artifacts, so the seed is `n/a (deterministic)`. IF any fast-check generator is used, record its seed.
    - Restore `NOTICE` (`git checkout -- NOTICE` or the saved copy) and re-run until green. Confirm `git diff NOTICE` is empty or shows only intended changes.
    - _Requirements: R2.1, R2.2, R2.4, R2.5, R12.1, R12.3, R12.5_

  - [x] 8.2 P-ATTR-1 rendered-page leg in `apps/web/e2e/public-pages.spec.ts` (M3-12)
    - **Validates: P-ATTR-1**
    - Add one test in the suite "public pages" whose title contains `P-ATTR-1`. For every entry of `DATA_SOURCES` (imported in the Node-side spec), assert that the rendered `/attributions` page shows its name, licence copy and source URL.
    - Planted bug: make `attributions.tsx` skip the `geonames-postal` row (a filter on `id`). Run `npx playwright test -c apps/web/playwright.config.ts --grep "public pages"`. Confirm the P-ATTR-1 test fails on `geonames-postal`. Record the counterexample and seed (`n/a (deterministic)`) in the Planted-bug record.
    - Restore the real `attributions.tsx` and re-run until green.
    - _Requirements: R2.3, R2.4, R2.6, R12.1, R12.5_

  - [x] 8.3 P-RET-COPY core leg: confirm and re-prove the planted bug (M3-12)
    - **Validates: P-RET-COPY**
    - Verify first: `packages/core/test/retention-constants.test.ts` has tests whose titles contain `P-RET-COPY`, covering the interval in `drizzle/0001_schema.sql` and `drizzle/0002_immutability.sql`, the `isPurgeEligible` boundary and the sandbox boundary. IF it does, do not rewrite it.
    - Planted bug: change the interval in `drizzle/0001_schema.sql` to 31 days. Run `npm run test -w packages/core -- retention-constants`. Confirm the test fails. Record the counterexample and seed in the Planted-bug record.
    - Restore the migration exactly (`git checkout -- drizzle/0001_schema.sql`) and re-run until green. A migration is a hot file, so confirm `git diff drizzle/` is empty before moving on.
    - _Requirements: R6.2, R6.3, R6.6, R12.2, R12.4, R12.5_

  - [x] 8.4 P-RET-COPY server leg and web leg (M3-12)
    - **Validates: P-RET-COPY**
    - Server: verify `apps/server/test/legal.test.ts` asserts the payload equals `RETENTION_DAYS` and `SANDBOX_PROTECTED_UNTIL`. Add the assertion only if missing.
    - Web: in `apps/web/test/privacy.test.tsx` add a test whose title contains `P-RET-COPY`. Mock `fetchLegal` with values that differ from the real constants (45 days, a different sandbox date) and assert the page shows the mocked values.
    - Planted bug: render a literal `30` in `privacy.tsx` instead of `retention.days`. Confirm the web test fails, run the migration plant of 8.3 and confirm the server and web legs fail on it as well where they read the constants. Record the counterexample and seed in the Planted-bug record.
    - Restore `privacy.tsx` and the migration and re-run until green.
    - _Requirements: R6.1, R6.4, R6.5, R6.6, R12.2, R12.5_

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npm run test -w packages/core`, `npm run test -w apps/server -- legal`, `npm run test -w apps/web`, and `npx biome check`.

- [x] 10. UI review and Kiro usage log (M3-12)
  - [x] 10.1 Run the `ui-reviewer` agent on both pages (M3-12)
    - Capture screenshots of `/privacy` and `/attributions`. Fix every finding and re-run until the agent returns PASS for both pages.
    - _Requirements: R10.6_

  - [x] 10.2 Log the work in `docs/kiro-usage.md` (M3-12)
    - The ticket requires this entry (Scope item 1 and Deliverables). Add a row with the date, ticket M3-12, surface, what ran, Kiro version and credits used from `/usage` before and after.
    - _Requirements: R12.5_

- [x] 11. Final gate (M3-12)
  - [x] 11.1 Run the ticket's Validation Gate verbatim (M3-12)
    - Run from the repository root, unchanged:
      ```bash
      set -euo pipefail
      node scripts/licences.mjs --check
      npm run test -w packages/core -- attribution
      npm run test -w apps/web -- privacy attributions
      npx playwright test -c apps/web/playwright.config.ts --grep "public pages"
      grep -niE 'will (accept|reject)' apps/web/src/i18n/en.json && exit 1 || true
      ./scripts/landing-checks.sh
      ```
    - Every command must exit 0. Fix the cause of any failure. Do not edit the gate.
    - _Requirements: R2.5, R2.6, R6.5, R8.7, R10.5, R11.3_

## Planted-bug record

Fill in when tasks 8.1 to 8.4 run. Each entry has the planted change, the failing test, the counterexample, the seed, and the date the real code was restored.

| Task | Property | Planted change | Counterexample | Seed | Restored |
|---|---|---|---|---|---|
| 8.1 | P-ATTR-1 | `[id: geonames-postal]` removed from `NOTICE` | `attribution.test.ts` "NOTICE names every registry id": missing `geonames-postal` | n/a (deterministic) | 2026-12-01 (`git checkout NOTICE`) |
| 8.2 | P-ATTR-1 | `attributions.tsx` skips the `geonames-postal` card | `attributions.test.tsx` "renders every registry source": no h3 "GeoNames postal codes (allCountries.zip)" | n/a (deterministic) | 2026-12-01 (`git checkout`) |
| 8.3 | P-RET-COPY | `drizzle/0001_schema.sql` default `interval '31 days'` | `retention-constants.test.ts`: expected [ 31 ] to deeply equal [ 30 ] | n/a (deterministic) | 2026-12-01 (`git checkout drizzle/0001_schema.sql`, empty diff) |
| 8.4 | P-RET-COPY | page states days not taken from the response | `privacy.test.tsx` "states the server's retention days": a response with `days: 45` must read "45 days after upload" | n/a (deterministic) | covered by the test as written (it fails on any literal) |

## Notes

- Each task begins with a verify step and is skipped when the artifact already satisfies it. Do not mark a task `[x]` before its tests pass.
- Registry checks and retention checks are fixed-artifact assertions in vitest, as design.md states. Seeds are `n/a (deterministic)` unless a generator is used.
- `drizzle/` is a hot file. Task 8.3 and 8.4 restore it with `git checkout` and confirm an empty diff.
- Out of scope per the ticket: a DPA template, terms of service, a cookie banner.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "3.2"] },
    { "id": 1, "tasks": ["2.2", "3.3", "4.1", "4.2"] },
    { "id": 2, "tasks": ["2.3", "4.3", "5.1", "5.2", "6.1"] },
    { "id": 3, "tasks": ["7.1"] },
    { "id": 4, "tasks": ["8.1", "8.3"] },
    { "id": 5, "tasks": ["8.2", "8.4"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10.1"] },
    { "id": 8, "tasks": ["10.2"] },
    { "id": 9, "tasks": ["11.1"] }
  ]
}
```
