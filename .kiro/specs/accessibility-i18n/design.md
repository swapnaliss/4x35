# Design Document

## Overview

Accessibility and i18n completeness (M3-10, ADR 0012, ADR 0018) adds four things to `apps/web` and fixes what they find in the screens' own components:

1. `apps/web/scripts/check-i18n.ts`, a static check named **P-I18N-1**, run by the `lint` script after biome.
2. The pseudo-locale `en-XA`, generated from `en.json` and selected with `?lng=en-XA`.
3. `dir="auto"` and `lang` on address values, with no truncation.
4. `apps/web/e2e/a11y.spec.ts`, an axe run over every route, state, width and theme, plus the storyboard run under `en-XA` and a manual-check evidence file.

It makes no design changes. A gap in `docs/design/` goes to BL-01 for `ux-designer`. It adds no real translation. No new architectural decision is taken, so no ADR is needed.

## Architecture

```mermaid
flowchart TD
    EN[en.json] --> GEN[scripts/pseudo-locale.mjs]
    GEN --> XA[i18n/en-XA.json committed]
    EN --> IDX[i18n/index.ts]
    XA --> IDX
    URL["?lng=en-XA, read once at start-up"] --> IDX
    IDX --> HTML["html lang"]
    SRC[apps/web/src ts/tsx] --> CHK[scripts/check-i18n.ts]
    EN --> CHK
    CHK -->|file:line:col, exit 1| LINT[npm run lint -w apps/web]
    BIOME[biome check .] --> LINT
    LINT --> CHK
    A11Y[e2e/a11y.spec.ts] --> AXE[".review/M3-10/*.json"]
    A11Y --> SHOTS[".review/M3-10/*.png"]
    SB[e2e/storyboard.spec.ts PLAYWRIGHT_LNG] --> LOCAL[local stack]
    MAN[manual checks] --> EVD[docs/evidence/accessibility.md]
```

## Components and Interfaces

### I18n_Checker (`apps/web/scripts/check-i18n.ts`)

- Run as `tsx apps/web/scripts/check-i18n.ts [--root <dir>]`. The default root is `apps/web/src`. It loads `en.json` from `<root>/i18n/en.json`, so a temporary copy of the workspace checks its own catalogue.
- Pure core: `checkSource(fileName: string, text: string, catalogue: Catalogue): Finding[]`, where `Finding = { file: string; line: number; col: number; reason: string }`. The CLI shell lists files, reads them, calls the core and prints `file:line:col reason`, one per Finding, then exits 1 when any exist and 0 otherwise.
- The core calls `ts.createSourceFile` (TSX script kind for `.tsx`) and walks the tree:
  - `JsxText`: a Finding unless the trimmed text is empty or Non_Language_Text.
  - `JsxAttribute` named `aria-label`, `title`, `placeholder` or `alt` with a string-literal initializer, or an expression container holding a string literal or a no-substitution template: a Finding unless Non_Language_Text.
  - `JsxExpression` child that is a string literal in text position (for example `{"Save"}`): a Finding unless Non_Language_Text.
  - `CallExpression` whose callee is the identifier `t` and whose first argument is a string literal: a Finding unless the dotted path resolves to a string leaf of the catalogue. A non-literal first argument is not checked, because the `MessageKey` type already constrains it.
- Non_Language_Text: a string with no Unicode letter or number (`/^[^\p{L}\p{N}]*$/u`). This allows whitespace, "·", "→" and "/", and nothing containing a letter.
- File selection: `.ts` and `.tsx` under the root, skipping `*.test.ts`, `*.test.tsx`, a `test/` directory, and any `dev/` directory.
- `apps/web/package.json` `lint` becomes `biome check . && tsx scripts/check-i18n.ts`. `tsx` is used as the validation gate does; if it is not yet a root dev dependency, the task that wires it records the version verified on the npm registry. This change touches `package-lock.json`, a hot file, so it is a single step in one task.

### Pseudo_Generator (`apps/web/scripts/pseudo-locale.mjs`)

- Exports `pseudo(message: string): string` and `pseudoCatalogue(en: Catalogue): Catalogue`, and writes `src/i18n/en-XA.json` when run as a script.
- `pseudo` splits the message into protected tokens (`{{...}}` and `<...>`) and plain runs. In plain runs each ASCII letter maps to a fixed accented letter (for example a to á, E to É). Protected tokens are copied unchanged. The result is padded with the bracketed filler `[… ]` repeated until its length is at least `ceil(1.35 * original length)`.
- `pseudoCatalogue` maps every string leaf and keeps the key structure.
- Output is deterministic: sorted as in `en.json`, two-space indent, trailing newline.

### i18n/index.ts

- Reads `new URLSearchParams(location.search).get("lng")` once at module start-up. When it equals `en-XA`, it adds the `en-XA` resources, sets `lng: "en-XA"` with `fallbackLng: "en"`, and sets `document.documentElement.lang = "en-XA"`. Otherwise `lng` stays `en` and `<html lang>` stays `en`.
- `supportedLngs` becomes `["en", "en-XA"]`. The `MessageKey` type stays derived from `en.json`.

### Address value rendering

- One shared component or helper, `AddressText`, in `apps/web/src/components`, renders every Address_Value with `dir="auto"`, an optional `lang`, the classes `break-words [overflow-wrap:anywhere]` and no `truncate`, `text-ellipsis` or `line-clamp`. A new shared component follows `design.md` rules (README row, gallery states in both themes).
- `langForCountry(country: string | undefined, script?: string): string | undefined` implements the Script_Language_Map: JP to `ja`, CN to `zh`, KR to `ko`, SA, AE and EG to `ar`, IN with Devanagari to `hi`, RU to `ru`, UA to `uk`, and `undefined` otherwise. The Devanagari test is a script test on the value (`/\p{Script=Devanagari}/u`), because the map is keyed by script for IN.
- Existing screens that render input lines, proposed or decided values or party names (review grid, record detail, links, preflight) switch to `AddressText`. Each switch is a component fix recorded in the Evidence_File.

### A11y_Spec (`apps/web/e2e/a11y.spec.ts`)

- Added to the `testMatch` of the Playwright project `app` in `apps/web/playwright.config.ts`. It signs in as the seeded local owner and uses the local stack only. It skips when `E2E_BASE_URL` is set.
- Table-driven over `routes x states`. For each pair it loads the page once, then for each width (375, 768, 1440) calls `page.setViewportSize` and for each theme sets the theme in place (the app's theme switch or `data-theme`, as `tokens.css` defines), runs `new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze()`, writes the result to `.review/M3-10/axe-<route>-<state>-<width>-<theme>.json`, saves a screenshot beside it, and asserts `violations` is empty (any impact).
- States: populated uses real local data from the seed. Empty, loading and error use `page.route` on that screen's own API read: empty returns an empty collection, loading holds the response until released after the scan, error returns an RFC 9457 problem+json with status 500.
- Routes without an API read (sign-in, invite, not-found) have only the states that exist. Skipped combinations are listed in the spec header with the reason.
- Arabic and Japanese records: two synthetic records are seeded with Arabic and Japanese lines. The spec opens each in record detail and asserts `dir="auto"` on every address-line element, then `toHaveScreenshot` against a committed baseline.

### Storyboard under en-XA

- `e2e/storyboard.spec.ts` reads `process.env.PLAYWRIGHT_LNG`. A helper `withLng(url)` appends `lng=<value>` (using `?` or `&`) to each `page.goto` and each in-app link target it builds. Where `PLAYWRIGHT_LNG` is unset, URLs are unchanged.
- With `en-XA`, after each screen that renders Address_Values it asserts each rendered value's `textContent` equals the source string from the synthetic data.
- Because the storyboard targets production, this ticket's run is local: `PLAYWRIGHT_LNG=en-XA npx playwright test -c e2e/playwright.config.ts e2e/storyboard.spec.ts` with `APP_BASE_URL` pointing at the local stack.

### Evidence_File

`docs/evidence/accessibility.md` has one table row per Manual_Check (check, WCAG criterion, result PASS or FAIL, evidence), a section "Fixes" with one entry per fix (component, violation, change), and a section "Design gaps" naming BL-01 entries.

## Data Models

```ts
interface Finding { file: string; line: number; col: number; reason: string }
type Catalogue = { [key: string]: string | Catalogue };
```

Axe_Output file name: `axe-<route>-<state>-<width>-<theme>.json`, where `route` is the route name from the Route_Set in kebab-case.

## Correctness Properties

Each property maps to exactly one fast-check test whose name contains the property ID. Domain arbitraries are used, not bare `fc.string()`: address lines with whitespace runs of 3 or more, tabs and non-breaking spaces; letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics; NFC and NFD forms; lengths around 15/16/17, 34/35/36 and 69/70/71. Every test uses `numRuns: 100` at least.

### Property 1: P1 P-I18N-1 no literal text, every key exists

**Validates: Requirements 1.2, 1.3, 1.4, 1.5, 1.6**

FOR ALL generated TSX sources made of components whose text nodes and Visible_Attributes are each either a `t("<key>")` call with a key drawn from, or deliberately absent from, a generated catalogue, a language literal, or Non_Language_Text, THE I18n_Checker SHALL report a Finding for exactly the language literals and the absent keys, at the `line:col` of each, and SHALL report none for the present keys and the Non_Language_Text.

Test: `check-i18n.p1.test.ts`, name contains `P-I18N-1`. A second example test runs the CLI on a temporary copy containing `<p>Hard coded text</p>` and expects exit code 1, and runs it on `apps/web/src` and expects exit code 0 (R1.12, R1.10).

### Property 2: P2 pseudo-locale keeps structure and grows length

**Validates: Requirements 2.2, 2.3, 2.4**

FOR ALL messages built from domain letters, `{{placeholder}}` tokens and `<tag>` tokens, THE Pseudo_Generator SHALL satisfy: the placeholder and tag tokens are present in the same order and unchanged; no ASCII letter remains outside a protected token or the filler; and the length is at least 135% of the original length.

Test: `pseudo-locale.p2.test.ts`, name contains `P2`. Example tests: `pseudoCatalogue(en)` has every key of `en.json` and equals the committed `en-XA.json` (R2.1, R2.7).

Axe, screenshot and storyboard assertions are example-based Playwright tests against the local stack, not fast-check properties: their behaviour does not vary with generated input and each iteration is costly.

## Not implemented (as built)

Property 3 was not built (M3-10). As built, address values reuse the existing `dir="auto"` spans and an extended `langOf` (`apps/web/src/components/review/model.ts`) instead of a new `AddressText` component, and `langOf` has example tests only (`apps/web/test/lang-of.test.ts`). Recorded in `docs/kiro-writeup.md`.

### Not implemented: Property 3: P3 address values keep script, direction and text

**Validates: Requirements 3.1, 3.2, 3.3, 3.5**

FOR ALL country codes and address values from the domain arbitraries, THE Web_App SHALL render an `AddressText` element whose text content equals the value exactly, whose `dir` is `auto`, whose `lang` equals `langForCountry(country, script)` when that is defined and is absent otherwise, and whose class list holds no truncation class.

Test: `address-text.p3.test.tsx`, name contains `P3`, rendering with Testing Library under jsdom.

## Planted bugs

Each task that adds a property also records one deliberately wrong implementation it fails on (counterexample and seed) before the real code is restored:

- P1: the checker ignores `placeholder` attributes, or accepts any `t("...")` key.
- P2: padding to 120%, or the generator accents the `name` inside `{{name}}`.
- P3: `dir` omitted for RTL-looking values, or `lang` set to `ja` for every record.

## Error Handling

- The I18n_Checker prints a Finding for a file it cannot parse and exits 1. A missing `en.json` under the root exits 1 with a message naming the path.
- The A11y_Spec failure message names the route, state, width, theme and the axe rule ids with their selectors.
- A failed intercept (the screen made no matching request) fails the combination with the intercepted URL pattern, so a state is never silently skipped.

## Testing Strategy

- vitest with fast-check for P1 to P3 and example unit tests for `langForCountry` and the CLI.
- Playwright for the A11y_Spec and the storyboard under `en-XA`.
- Manual checks are recorded, not automated (R6).
- The validation gate in the ticket (lint, planted literal, a11y run, storyboard under `en-XA`, `scripts/landing-checks.sh`) runs at the end.
