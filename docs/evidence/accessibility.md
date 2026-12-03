# Accessibility and i18n evidence (M3-10)

What was checked over the whole web app after M2, how, and with what result. Spec:
`.kiro/specs/accessibility-i18n/`. Every record, name and address in these runs is synthetic. Raw
outputs (screenshots, axe JSON, logs) sit in `.review/M3-10/` (gitignored, local review evidence).
Run on 2026-12-03 against the local stack (commit on branch `feat/m3-10-i18n-wcag-03-12-2026`),
Google Chrome 158, `@axe-core/playwright` 4.14.1 (axe-core 4.14.1; verified as the current release on
the npm registry the same day).

This file states what was measured; it makes no conformance claim beyond these checks.

## Automated checks

| Check | How | Result |
|---|---|---|
| WCAG 2.2 A/AA rules (axe) | `apps/web/e2e/a11y.spec.ts`: 19 screens (every route in `src/router.tsx`, record detail twice: Arabic and Japanese, link review twice: idle and linked) × the states each defines (populated; loading and error by holding or failing the screen's own API read; empty with real data or an empty page) = 44 route-states, each at 375 / 768 / 1440 px in light and dark: **264 axe runs**, tags `wcag2a, wcag2aa, wcag21aa, wcag22aa` | **0 violations** of any impact in 264 runs (`.review/M3-10/*.axe.json`) |
| Target size (2.5.8) | axe `target-size` (part of `wcag22aa`), every run above | passes in 264 of 264 runs |
| Contrast (1.4.3, 1.4.11 text) | axe `color-contrast`, every run above, both themes | passes in 264 of 264 runs |
| Address reading order (R7, AC 4) | same spec: an Arabic (SA) and a Japanese (JP) record; each original line has `dir="auto"`, `lang` (`ar` / `ja`), computed `direction` rtl / ltr, its text equals the source line, no ellipsis; screenshot assertion (`a11y.spec.ts-snapshots/record-{ar,ja}-original-lines-*.png`); the review grid shows the same lines whole | PASS |
| P-I18N-1 | `apps/web/scripts/check-i18n.ts` (TypeScript compiler API) in `npm run lint -w apps/web`: every `t("…")` key exists in `en.json`; no JSX text or `aria-label`/`title`/`placeholder`/`alt` (and the other visible attributes) is a literal | holds on `apps/web/src`; a planted `<p>Hard coded text</p>` makes it exit 1 |
| Pseudo-locale (`?lng=en-XA`) | `apps/web/scripts/pseudo-locale.mjs` → `src/i18n/en-XA.json` (every letter accented, ≥ 135 % length, placeholders kept; vitest: up to date, every key, property P2) | the storyboard (`e2e/storyboard.spec.ts`, `PLAYWRIGHT_LNG=en-XA`) passes on the local stack: 500 records, review cleared, link, pre-flight, export; **17 address values** on the seeded JP / IN / DE records compared with their source strings, all equal (`.review/M3-10/storyboard-en-XA-*.json`) |

## Manual checks

The checks a rule engine cannot make. Each was driven from the keyboard only (no pointer event).

| # | Check | Evidence | Result |
|---|---|---|---|
| 1 | Full storyboard by keyboard only | The en-XA storyboard run above signs in, reviews (bulk approve with `Shift+A` / `Shift+Enter`, then `a` / `u` / `j` per row until 500 are settled), links (`1` / `n`) and confirms dialogs by keyboard; the keyboard walk in `a11y.spec.ts` (last test) visits every signed-in screen plus sign-in with Tab only. Pointer clicks remain in the storyboard for the file chooser and the pack / mode pickers; each of those controls is reached and operated by keyboard in its own screen spec (`column-mapping.spec.ts` AC 5 keyboard-only upload → confirm, `preflight.spec.ts`, `export.spec.ts`) | PASS |
| 2 | Visible focus everywhere (2.4.7) | keyboard walk: at every Tab stop of 11 screens at 1440 and 375, the focused element has an outline or ring (`.review/M3-10/keyboard-walk.json`) | PASS (see "Keyboard walk" below) |
| 3 | Focus not obscured by sticky headers, the sandbox banner or toasts (2.4.11) | same walk: the element at the centre of each focused element is that element (or inside it) after the browser scrolls it into view | PASS (see below) |
| 4 | Target size ≥ 24 px (2.5.8) | axe `target-size` in all 264 runs (size or spacing exception) | PASS |
| 5 | No drag-only action (2.5.7) | the source has no drag handler (`onDrag*`, `draggable`, `onDrop`: none in `apps/web/src`); uploads use a file button | PASS |
| 6 | Login allows paste and password managers (3.3.8) | keyboard walk: a password pasted with Ctrl+V lands in the field; Email carries `autocomplete="username"`, Password `autocomplete="current-password"`, the invite form `new-password`; no `onPaste` handler anywhere | PASS |
| 7 | Screen reader pass: review grid and record detail | Orca 50.3 (AT-SPI 2.60.4) with Chrome 158 (`--force-renderer-accessibility`) in an isolated Xvfb / D-Bus session; keys sent through the X server so Orca hears them; speech taken from Orca's debug log (transcript below) | PASS |

### Keyboard walk

`a11y.spec.ts` "keyboard-only walk": sign-in plus the 10 signed-in screens (workspace, batch status,
mapping, health, review, record detail, links, pre-flight, export, API tokens), Tab from the top until
focus cycles, at 1440 and 375.

- First run: 451 focus stops, **4 obscured**: on record detail at 375, the "Concerns Postcode" link
  and the footer's Privacy / Attributions / Accuracy links scrolled into view under the action bar
  that is pinned to the bottom of the viewport below `md` (2.4.11 failure).
- Fix: `scroll-padding-bottom: 6rem` on the document and `padding-bottom: 6rem` on the body while
  that fixed bar is present (`styles/app.css`, `data-fixed-actions` on the bar), so a focused element
  scrolls clear of it and the page ends below it.
- After the fix: 461 focus stops, 0 without a visible indicator, 0 obscured. Final run (after the
  ui-review fixes, with an API token listed): **473 focus stops, 0 without a visible indicator, 0
  obscured**.

### Screen reader transcript (Orca 50.3)

Review grid (`/w/…/batches/…/review`, four synthetic records), keys `j j k Enter Tab Tab Escape j ?`:

```
Review · heading 1
j     → Records to review, 4 rows. table with 5 rows 9 columns
        Row 2 of 4. Needs review. مؤسسة المثال للتجارة, Saudi Arabia (SA). Findings: None. Confidence: Low. Not selected.
        Focus mode
k     → Row 2 of 4. Needs review. مؤسسة المثال للتجارة, Saudi Arabia (SA). …
Enter → (row expands) Tab → List with 1 item. From input: Copied exactly from the original lines: "SA". collapsed button. opens dialog.
Tab   → Approve button. A.
Esc   → Row 2 of 4. …
j     → Row 3 of 4. Needs review. ООО Пример, Russia (RU). Findings: None. Confidence: Low. Not selected.
?     → Keyboard shortcuts. Shortcuts work while a row or the toolbar has focus, never while you type in a field. … heading 2
```

Record detail (the Japanese record), Tab from the top:

```
main content · header · 架空商事株式会社 (spoken with the Japanese voice: lang=ja) · heading 1
navigation · Records in this filter · Previous record, button grayed. No previous record in this filter.
Next record, button.
Original lines, scrollable. · Original lines, 4 lines of up to 35 characters. List with 4 items
"東京都", used for Region (CtrySubDvsn), button      (Japanese voice)
"千代田区", used for District (DstrctNm), button
"丸の内", used for Town location (TwnLctnNm), button
"100-0005", used for Postcode (PstCd), button
leaving list. List with 2 items · Concerns Postcode, link. · Concerns Town, link. · table with 15 rows 5 columns
```

Rows, buttons, dialogs and the ruler's spans are announced with their names, roles and state; the
record's name and lines switch Orca to the Japanese voice (`lang="ja"`), and the Arabic and Cyrillic
names are read in place within the row label. Notes from the runs: Orca's "say all on page load"
never ends in a session without an audio device and makes it skip focus changes, so Orca was started
after the page had loaded; keys sent through the DevTools protocol bypass Orca, so the final run sends
them through the X server (xdotool).

## Fixes made in this ticket

| Where | What |
|---|---|
| `features/preflight/Preflight.tsx` | The 1440 grid cut the EndToEndId and the party name with an ellipsis (`truncate`): both now wrap (`overflow-wrap:anywhere`), never cut; the party name gets `lang` from its script |
| `components/review/model.ts` `langOf` | `lang` follows the script actually present (Arabic → `ar`, Devanagari → `hi`, Cyrillic → `ru` / `uk` / `bg`, CJK → `ja` / `ko` / `zh`); a romanised Japanese or Indian address is no longer marked `ja` / `hi` |
| `src/i18n/index.ts`, `main.tsx` | `?lng=en-XA` loads the pseudo-locale (lazy chunk) before the first render and sets `<html lang>` |
| record detail at 375 (2.4.11) | focus scrolled under the fixed action bar: scroll padding and a bottom pad while the bar is shown (see "Keyboard walk") |
| record detail below 1440 (ui-review) | the stacked Findings list dropped the mandatory-empty Fail that the 1440 layout shows, and read "No findings … meets every rule" next to a Fail: both layouts now list it |
| review grid (ui-review) | a mandatory element left empty with no stored finding (the Fail record detail shows) is now the row's top finding and counted, instead of "None"; the expanded proposal lists it as left empty |
| pre-flight loading (ui-review) | every skeleton carries a visible caption ("Loading pre-flight runs" while the screen loads, "Checking transactions" during a run) |
| batches home (ui-review) | the scope line and empty state said only the country is proposed; they now say each address field is proposed from the file's own text, with its source (`appShell.home.scope`, `appShell.empty.bodyCsv`; app-shell.md copy table updated) |
| review grid (BL-01 7345195808) | the confirm line shows the key as `<kbd>a</kbd>` and the kind in lower case; the "nothing to review" state uses the pass icon; the bulk-approve progress bar is styled like the other progress bars |

The axe sweep found no violation to fix: the per-screen reviews of M1 and M2 had already brought each
screen to zero, and the sweep confirms it across every screen, state, width and theme at once. The
one failure found was the focus-obscured case above, which axe cannot see.

## Gaps found (on BL-01)

- Core findings without a `messageKey` (`charset.*`, `dataset.*`) render the server's English
  message, so they stay English under `en-XA` (the pseudo-locale shows them). Logged on BL-01; not a
  WCAG issue.
