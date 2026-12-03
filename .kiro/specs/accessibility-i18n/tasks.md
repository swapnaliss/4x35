# Implementation Plan: Accessibility and i18n (M3-10)

## Overview

Static i18n check, pseudo-locale, `dir="auto"` address values, an axe run over every route, state, width and theme, the storyboard under `en-XA`, and the manual-check evidence. Properties P1 (P-I18N-1) to P3 are fast-check tests with `numRuns: 100`, domain arbitraries and the boundary lengths from `iso20022-addresses.md`. Each property task records one planted bug, its counterexample and its seed, before the real code is restored. Hot files: `package-lock.json` (task 2 only) and `.github/workflows/*` (not touched).

## Tasks

- [ ] 1. Static i18n check core (M3-10)
  - [ ] 1.1 Implement `checkSource` and the CLI in `apps/web/scripts/check-i18n.ts` (M3-10)
    - Walk JSX with `ts.createSourceFile`. Report literal text nodes, literal Visible_Attributes (`aria-label`, `title`, `placeholder`, `alt`) and `t("<key>")` keys that are not string leaves of the catalogue. Allow Non_Language_Text.
    - Support `--root <dir>` (default `apps/web/src`), skip test files, `*.test.tsx` and `dev/`, print `file:line:col reason` and exit 1 on any Finding.
    - Add example tests for the CLI on a temporary copy with `<p>Hard coded text</p>` (exit 1) and on `apps/web/src` (exit 0).
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.12_

  - [ ] 1.2 Property test P1 P-I18N-1 (M3-10)
    - Test name contains `P-I18N-1`, in `apps/web/test/check-i18n.p1.test.ts`. Generated TSX with domain arbitraries, `numRuns: 100`.
    - Plant a bug (for example the checker ignores `placeholder`). Record the counterexample and seed here, then restore the real code.
    - **Validates: P1**
    - _Requirements: R1.2, R1.3, R1.4, R1.5, R1.6_

- [ ] 2. Wire the check into the web lint script and fix its findings (M3-10)
  - Change the `lint` script of `apps/web/package.json` to run the check after `biome check .`. If `tsx` is missing, add it as a dev dependency at the version verified on the npm registry (one lockfile change).
  - Run it on `apps/web/src` and move every literal it finds into `en.json` keys, keeping `copy-sync.test.ts` green. Record each fix in `docs/evidence/accessibility.md` (task 11).
  - _Requirements: R1.11, R1.10_

- [ ] 3. Pseudo-locale (M3-10)
  - [ ] 3.1 Implement the Pseudo_Generator and generate `en-XA.json` (M3-10)
    - Write `apps/web/scripts/pseudo-locale.mjs` with `pseudo` and `pseudoCatalogue`. Commit the generated `apps/web/src/i18n/en-XA.json`.
    - Add example tests: every key of `en.json` is present, and the committed file equals a fresh generation.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.7_

  - [ ] 3.2 Property test P2 (M3-10)
    - Test name contains `P2`, in `apps/web/test/pseudo-locale.p2.test.ts`. `numRuns: 100`.
    - Plant a bug (for example padding to 120%). Record the counterexample and seed, then restore.
    - **Validates: P2**
    - _Requirements: R2.2, R2.3, R2.4_

  - [ ] 3.3 Select `en-XA` with `?lng=en-XA` in `apps/web/src/i18n/index.ts` (M3-10)
    - Read `lng` once at start-up, load `en-XA.json`, set `<html lang>`. Keep `MessageKey` derived from `en.json`.
    - Add a vitest example test for both the default and the `en-XA` start-up.
    - _Requirements: R2.5, R2.6_

- [ ] 4. Address values (M3-10)
  - [ ] 4.1 Add `langForCountry` and `AddressText` in `apps/web/src/components` (M3-10)
    - `dir="auto"`, optional `lang` from the Script_Language_Map, `overflow-wrap:anywhere`, no truncation class. Add a README Components row and the gallery states in both themes.
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5_

  - [ ] 4.2 Property test P3 (M3-10)
    - Test name contains `P3`, in `apps/web/test/address-text.p3.test.tsx`. Domain arbitraries: CJK, Devanagari, Arabic, Cyrillic, diacritics, NFC and NFD, whitespace runs, lengths around 34/35/36 and 69/70/71. `numRuns: 100`.
    - Plant a bug (for example `lang` set to `ja` for every record). Record the counterexample and seed, then restore.
    - **Validates: P3**
    - _Requirements: R3.1, R3.2, R3.3, R3.5_

  - [ ] 4.3 Use `AddressText` on every screen that shows an Address_Value (M3-10)
    - Switch the review grid, record detail, links and preflight screens. Remove any CSS ellipsis on a data value. Follow `docs/design/`; send any design gap to BL-01.
    - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5_

- [ ] 5. Axe spec (M3-10)
  - [ ] 5.1 Write `apps/web/e2e/a11y.spec.ts` and add it to the `app` project `testMatch` (M3-10)
    - Table-driven over the Route_Set and State_Set; one page load per route and state; width and theme change in place; `@axe-core/playwright` with the Axe_Tags; zero violations of any impact; one Axe_Output and one screenshot per combination under `.review/M3-10/`.
    - Create empty, loading and error by intercepting that screen's own API read; fail a combination whose intercept never matched.
    - Skip when `E2E_BASE_URL` is set. Include `/privacy` and `/attributions` once both exist.
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R8.1_

  - [ ] 5.2 Arabic and Japanese record assertions (M3-10)
    - Seed one synthetic Arabic record and one Japanese record. Assert `dir="auto"` on each rendered address line and a `toHaveScreenshot` baseline for each.
    - _Requirements: R5.1, R5.2, R5.3_

- [ ] 6. Fix every violation the axe run reports (M3-10)
  - Fix each violation in the owning screen's own components, re-run the spec until zero violations, and record each fix in `docs/evidence/accessibility.md`.
  - _Requirements: R4.3, R6.3_

- [ ] 7. Storyboard under en-XA (M3-10)
  - Add `withLng` to `e2e/storyboard.spec.ts`: append `lng=<PLAYWRIGHT_LNG>` to each navigation when set. With `en-XA`, assert each rendered Address_Value equals its source string.
  - Run `PLAYWRIGHT_LNG=en-XA npx playwright test -c e2e/playwright.config.ts e2e/storyboard.spec.ts` against the local stack and fix any truncation found.
  - _Requirements: R7.1, R7.2, R7.3, R3.5_

- [ ] 8. Checkpoint - Ensure all tests pass
  - Run `npm run lint -w apps/web`, `npm test -w apps/web`, `npm run typecheck -w apps/web` and the planted-literal gate from the ticket. Ensure all tests pass, ask the user if questions arise.

- [ ] 9. Manual checks (M3-10)
  - Run the full storyboard by keyboard only, then check visible focus, focus not obscured (2.4.11), target size of at least 24 px (2.5.8), no drag-only action (2.5.7), login paste and password managers (3.3.8), and an Orca pass on the review grid and record detail.
  - Fix any failure in the screen's own components and re-run the check. Send design gaps to BL-01.
  - _Requirements: R6.1, R6.2, R6.4_

- [ ] 10. Write `docs/evidence/accessibility.md` (M3-10)
  - One row per Manual_Check with PASS or FAIL and a screenshot or note, a "Fixes" section for tasks 2, 4.3, 6 and 9, and a "Design gaps" section.
  - _Requirements: R6.1, R6.2, R6.3, R6.4_

- [ ] 11. Screenshot review (M3-10)
  - Collect the Review_Screenshots of all screens in `.review/M3-10/` and run `ui-reviewer` on the full set. Fix findings and repeat until it returns PASS.
  - _Requirements: R8.1, R8.2_

- [ ] 12. Run the ticket validation gate (M3-10)
  - Run the commands of the ticket's Validation Gate, ending with `./scripts/landing-checks.sh`.
  - _Requirements: R1.11, R1.12, R4.1, R7.3_

- [ ] 13. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Log Kiro use in `docs/kiro-usage.md` (M3-10, owned by Claude Code, not run by Kiro)
  - Add a row for this spec's creation and any task runs: date, ticket M3-10, surface, what ran, Kiro version, credits from `/usage` before and after.
  - _Requirements: R6.3_

## Notes

- Property IDs match the design: P1 is P-I18N-1, P2 is the pseudo-locale, P3 is address values.
- Task 14 is outside Kiro's run and belongs to Claude Code.
- Tasks 9 and 11 need a human or the `ui-reviewer` agent and cannot be completed by an unattended task run.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3.1", "4.1"] },
    { "id": 1, "tasks": ["1.2", "3.2", "3.3", "4.2", "4.3"] },
    { "id": 2, "tasks": ["2"] },
    { "id": 3, "tasks": ["5.1", "5.2"] },
    { "id": 4, "tasks": ["6", "7"] },
    { "id": 5, "tasks": ["8"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10", "11"] },
    { "id": 8, "tasks": ["12"] },
    { "id": 9, "tasks": ["13"] },
    { "id": 10, "tasks": ["14"] }
  ]
}
```
