# Implementation Plan: parsers-europe-us

## Overview

This spec is a child of `structuring-core` (M2-10). It adds the seven Europe_US_Parsers (DE, GB, US, FR, NL, ES, IT) under `packages/core/src/structuring/parsers/europe-us/`, registered only in that folder's `index.ts`. No file outside `parsers/europe-us/` and the fixtures folder changes under `packages/core/src/structuring/`. Tasks follow this order: shared helpers (`common.ts`), the seven parsers, the group index, fixtures, examples, one property task per property per parser group, the fixture report, the usage log row and a final validation task running the ticket's Validation Gate.

`packages/core/src/structuring/parsers/types.ts`, `parsers/registry.ts`, `parsers/asia-mideast-brazil/`, `structuring/pipeline.ts`, `structuring/country.ts`, `transforms/postcode-format.ts` and `proposal.ts` are hot files owned by `structuring-core` and M2-12; none is edited by this spec. `package-lock.json`, `packages/db/src/schema/*` and `drizzle/` are not touched.

Every property task states these shared rules:
- The test uses fast-check with domain arbitraries built for this spec (street names, numbers with suffixes, towns, postcodes from each country's `zip` shape, PO boxes, units, fictional names, account lines, `C/O` lines, country lines, MT option F codes, upper/lower case, whitespace runs of 1/2/3-or-more mixing space/tab/NBSP, lengths 34/35/36 and 69/70/71, NFC and NFD, and the scripts named in `.kiro/steering/specs.md`), never a bare `fc.string()` except for P-PAR-4's robustness test.
- `numRuns` is at least the number stated for that property in `design.md`, and the test name contains both the parser's country code and the property id.
- The task records one deliberately wrong implementation the property fails on: the planted bug is kept as a permanent test named `<property id> catches planted bug: <bug>`. The counterexample and seed from the fast-check output are written into the planted-bug table in `design.md` (replacing `_TBD_`) before the real code is restored. A property with no such failing test is not done.

## Tasks

- [ ] 1. Implement `common.ts` shared parser helpers (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/common.ts` with `LineView`, `lineViews`, `optionFContent`, `Segment`, `segments`, `tokenSpan`, `stripTrailingCountry`, `RawCandidate`, `toCandidate`, `postcodeCandidate`, `settleOrNothing` and `noOverlap`, exactly as specified in `design.md`'s Components and Interfaces section. Import only `../types.js`, `../../../transforms/postcode-format.js`, `../../../structuring/chromium.js`, `../../../proposal.js` and `../../../elements.js`.
  - Add unit tests for `lineViews` (country line, resolved-country line, account line, `C/O` line, option-F `1/` and `4/`-`8/` exclusion), `optionFContent` (`2/` and `3/CC/`), `segments` trim boundaries, `stripTrailingCountry`, `postcodeCandidate`'s three branches, `settleOrNothing` and `noOverlap`.
  - Files: `packages/core/src/structuring/parsers/europe-us/common.ts`, `packages/core/src/structuring/parsers/europe-us/common.test.ts`.
  - _Requirements: R2.3, R2.5, R4.1, R4.2, R4.3, R4.4, R3.2, R3.3, R3.4, R5.4, R5.5, R6.3_

- [ ] 2. Implement the DE parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/de.ts` exporting `deParser` (`id: "parser.de"`, `version: 1`, `countries: ["DE"]`) per the DE mapping table in `design.md`: PstCd/TwnNm from the `%Z %C` segment, the `D-` CEPT prefix via `postcode-format.de@1` (not `DE-`), StrtNm/BldgNb with letter suffix/range/spaced-letter, abbreviation street names kept as written, PstBx after `Postfach`, and no StrtNm/BldgNb from `Packstation`/`Postfiliale`/`Postlagernd` lines.
  - Files: `packages/core/src/structuring/parsers/europe-us/de.ts`.
  - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8_

- [ ] 3. Implement the GB parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/gb.ts` exporting `gbParser` per the GB mapping table: all six postcode shapes plus `GIR 0AA` and `BFPO n`, span vs. `postcode-format.gb@1` transform by case/spacing, post town before the postcode or on the nearest eligible line above, the closed `COUNTY_WORDS` list for `CtrySubDvsn`, number-before-street, the closed `STREET_TYPE_WORDS` list for a number-less street line, `Flat <n>` to `Room`, and the closed `BUILDING_WORDS` list for `BldgNm`.
  - Files: `packages/core/src/structuring/parsers/europe-us/gb.ts`.
  - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R8.10_

- [ ] 4. Implement the US parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/us.ts` exporting `usParser` per the US mapping table: `City, ST 12345` and `City ST 12345-6789` to TwnNm/CtrySubDvsn/PstCd, the chromium US `sub_keys` check for the state token, a ZIP alone on the next line, number-before-street, unit words (`Suite`, `Ste`, `Apt`, `Unit`, `#`) to Room, and `PO Box`/`P.O. Box` to PstBx.
  - Files: `packages/core/src/structuring/parsers/europe-us/us.ts`.
  - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5, R9.6_

- [ ] 5. Implement the FR parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/fr.ts` exporting `frParser` per the FR mapping table: the 5-digit code (joined or `75 008`) before the town, `F-` CEPT prefix via `postcode-format.fr@1`, the whole CEDEX distribution line kept as TwnNm, number (`bis`/`ter`/comma) then street, and `BP`/`B.P.` to PstBx.
  - Files: `packages/core/src/structuring/parsers/europe-us/fr.ts`.
  - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5_

- [ ] 6. Implement the NL parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/nl.ts` exporting `nlParser` per the NL mapping table: `1234 AB` as written, `1234AB`/`1234 ab`/`NL-1012 AB` via `postcode-format.nl@1`, street-then-number with suffixes (`-A`, ` hs`, `A`, `-II`), and `Postbus` to PstBx.
  - Files: `packages/core/src/structuring/parsers/europe-us/nl.ts`.
  - _Requirements: R11.1, R11.2, R11.3, R11.4, R11.5_

- [ ] 7. Implement the ES parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/es.ts` exporting `esParser` per the ES mapping table: 5-digit code before the town, the parenthesised province as CtrySubDvsn (excluded when absent), `E-` CEPT prefix via `postcode-format.es@1`, `Calle Mayor, 5, 3º B` to StrtNm/BldgNb/Flr/Room, `C/ Mayor` kept as written, `s/n` giving no BldgNb, and `Apartado`/`Apartado de Correos`/`Apdo.` to PstBx.
  - Files: `packages/core/src/structuring/parsers/europe-us/es.ts`.
  - _Requirements: R12.1, R12.2, R12.3, R12.4, R12.5, R12.6, R12.7_

- [ ] 8. Implement the IT parser (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/it.ts` exporting `itParser` per the IT mapping table: 5-digit code before the town, the chromium IT province `sub_keys` check (bare or parenthesised) for CtrySubDvsn, `I-` CEPT prefix via `postcode-format.it@1`, street (`Via`/`Piazza`/…) then number including `/A` suffix, and `Casella Postale`/`C.P.` to PstBx.
  - Files: `packages/core/src/structuring/parsers/europe-us/it.ts`.
  - _Requirements: R13.1, R13.2, R13.3, R13.4_

- [ ] 9. Wire the anchor and settle rules shared by every parser (M2-13)
  - In each of `de.ts`, `gb.ts`, `us.ts`, `fr.ts`, `nl.ts`, `es.ts`, `it.ts`, use `settleOrNothing` on the PstCd/TwnNm/CtrySubDvsn group before computing street/number, so a record with zero or two-or-more distinct anchors emits none of PstCd, TwnNm, CtrySubDvsn, StrtNm or BldgNb, and a street/number candidate is only built from the Settled_Anchor's own line or the nearest eligible line above it. Finish with `settleOrNothing` across all collected RawCandidates, then `noOverlap`, then `toCandidate`.
  - Add `examples.test.ts` cases for a two-anchor input and a removed-postcode input per country (at least one country beyond the two named in AC 4/5), asserting the empty result.
  - Files: `packages/core/src/structuring/parsers/europe-us/{de,gb,us,fr,nl,es,it}.ts`, `packages/core/src/structuring/parsers/europe-us/examples.test.ts`.
  - _Requirements: R5.1, R5.2, R5.3_

- [ ] 10. Implement `index.ts` and confirm the change scope (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/index.ts` exporting `EUROPE_US_PARSERS` as the frozen array `[deParser, gbParser, usParser, frParser, nlParser, esParser, itParser]`.
  - Run `git diff --name-only origin/main -- packages/core/src/structuring` and confirm every changed path is under `parsers/europe-us/`.
  - Files: `packages/core/src/structuring/parsers/europe-us/index.ts`.
  - _Requirements: R2.1, R2.2, R2.4_

- [ ] 11. Write the named acceptance-criteria examples (M2-13)
  - Add to `examples.test.ts`: `WACHOLDERWEG 52A / D-10115 BERLIN` (two-line and one-line layouts) yielding StrtNm `WACHOLDERWEG`, BldgNb `52A`, TwnNm `BERLIN` (span) and PstCd `10115` (transform, `postcode-format.de@1`); `DE-10115` left empty for PstCd; `HAUPTSTR. 5` keeping `HAUPTSTR.`; a GB fixture with `GIR 0AA`; a GB fixture with a BFPO number; and one worked example per remaining mapping-table row in `design.md` for FR, NL, ES, IT and US.
  - Files: `packages/core/src/structuring/parsers/europe-us/examples.test.ts`.
  - _Requirements: R7.9, R7.10, R8.3, R8.4, R10.1, R10.2, R10.3, R10.4, R11.1, R11.2, R11.3, R12.1, R12.3, R12.4, R13.1, R13.2, R9.1, R9.3, R9.6_

- [ ] 12. Write the hand-written fixtures for all seven countries (M2-13)
  - Create `fixtures/structuring/parsers/{de,gb,us,fr,nl,es,it}.jsonl`, at least 15 fictional-party fixtures per country, including MT-style mess (all caps, name and account in the lines, `C/O`, wrong line breaks, the country missing) and at least 3 per country whose expected result is one or more fields left empty. Write these independently of the M2-24 generator templates.
  - Files: `fixtures/structuring/parsers/{de,gb,us,fr,nl,es,it}.jsonl`.
  - _Requirements: R14.1, R14.2, R14.3_

- [ ] 13. Implement the fixture test and the per-country report (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/fixtures.test.ts`: reads every fixture file from task 12, asserts each produces exactly its expected fields (including the left-empty cases), and writes `{ [cc]: { n, passed, leftEmpty } }` to `path.join(os.tmpdir(), "parsers-europe-us.json")`.
  - Files: `packages/core/src/structuring/parsers/europe-us/fixtures.test.ts`.
  - _Requirements: R14.4, R14.5_

- [ ] 14. Property task: P-PAR-1 never invents, all seven parsers (M2-13)
  - Create `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts` with the P-PAR-1 fast-check test run once per parser (test name contains the country code and `P-PAR-1`), asserting every candidate's value is an exact `input.text` slice at its source span (`span`) or `postcode-format.<cc>@1` applied to that span (`transform`), with no other provenance kind, at ≥ 1,000 runs per parser.
  - Record the planted bug (value built by concatenating the matched span with the next line's first word), capture the actual counterexample and seed, update `design.md`'s planted-bug table, then restore the correct implementation.
  - Files: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, `.kiro/specs/parsers-europe-us/design.md`.
  - _Requirements: R15.1, R15.2, R15.3, R15.4_
  - **Validates: P-PAR-1**

- [ ] 15. Property task: P-PAR-2 never truncates, all seven parsers (M2-13)
  - Extend `parsers.property.test.ts` with the P-PAR-2 test per parser: a generated street or town value longer than its element's maximum length is emitted whole, and every span starts and ends on a token boundary, at ≥ 1,000 runs per parser.
  - Record the planted bug (StrtNm/TwnNm sliced to 35 characters), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, `.kiro/specs/parsers-europe-us/design.md`.
  - _Requirements: R15.1, R15.2, R15.3, R15.4_
  - **Validates: P-PAR-2**

- [ ] 16. Property task: P-PAR-3 determinism, all seven parsers (M2-13)
  - Extend `parsers.property.test.ts` with the P-PAR-3 test per parser: `parse` called twice on the same input, and once on a structurally cloned input, produce candidate arrays that serialise to identical JSON after normalising order by element then source start, at ≥ 300 runs per parser.
  - Record the planted bug (segment order taken from unsorted `Object.keys` iteration), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, `.kiro/specs/parsers-europe-us/design.md`.
  - _Requirements: R15.1, R15.2, R15.3, R15.4_
  - **Validates: P-PAR-3**

- [ ] 17. Property task: P-PAR-4 robustness, all seven parsers (M2-13)
  - Extend `parsers.property.test.ts` with the P-PAR-4 test per parser using the one permitted bare `fc.string()`-based arbitrary (arbitrary Unicode, whitespace runs, NBSP, tabs, NFC and NFD): `parse` returns an array without throwing within 50 ms, at ≥ 300 runs per parser.
  - Record the planted bug (unbounded backtracking regex in the street/number split), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, `.kiro/specs/parsers-europe-us/design.md`.
  - _Requirements: R15.1, R15.2, R15.3, R15.4, R16.1_
  - **Validates: P-PAR-4**

- [ ] 18. Property task: P-PAR-5 no input character assigned to two elements, all seven parsers (M2-13)
  - Extend `parsers.property.test.ts` with the P-PAR-5 test per parser: the source spans of any two distinct candidates in the returned array never overlap, at ≥ 300 runs per parser.
  - Record the planted bug (street span extended to include the postcode's leading characters when adjacent with no separator), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, `.kiro/specs/parsers-europe-us/design.md`.
  - _Requirements: R15.1, R15.2, R15.3, R15.4, R6.3_
  - **Validates: P-PAR-5**

- [ ] 19. Property task: P-PAR-6 unsettled elements are not emitted, all seven parsers (M2-13)
  - Extend `parsers.property.test.ts` with the P-PAR-6 test per parser: at most one candidate per element; a generated two-anchor input yields no PstCd/TwnNm/CtrySubDvsn; a generated input with its only postcode token removed yields no PstCd, at ≥ 300 runs per parser.
  - Record the planted bug (`settleOrNothing` keeps the first candidate of a multi-candidate element instead of dropping it), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, `.kiro/specs/parsers-europe-us/design.md`.
  - _Requirements: R15.1, R15.2, R15.3, R15.4, R5.1, R5.2, R5.4, R5.5_
  - **Validates: P-PAR-6**

- [ ] 20. Log the spec creation in the Usage_Log (M2-13)
  - Add a row to `docs/kiro-usage.md` for this spec's creation: date, ticket M2-13, surface, what ran, Kiro version, and credits used (from `/usage` before and after).
  - Files: `docs/kiro-usage.md`.
  - _Requirements: R1.4_

- [ ] 21. Run the ticket's Validation Gate (M2-13)
  - Run `npx vitest run packages/core/src/structuring/parsers/europe-us`; confirm `$TMPDIR/parsers-europe-us.json` is non-empty and print it; confirm `git diff --name-only origin/main -- packages/core/src/structuring` shows only paths under `parsers/europe-us/`; run `npx tsc -b`; run `npx biome check packages/core/src/structuring/parsers/europe-us fixtures/structuring/parsers`; run `./scripts/landing-checks.sh --fast`.
  - Files: none (verification only).
  - _Requirements: R1.1, R1.2, R1.3, R2.4_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "4", "5", "6", "7", "8"] },
    { "id": 2, "tasks": ["9"] },
    { "id": 3, "tasks": ["10"] },
    { "id": 4, "tasks": ["11", "12"] },
    { "id": 5, "tasks": ["13"] },
    { "id": 6, "tasks": ["14", "15", "16", "17", "18", "19"] },
    { "id": 7, "tasks": ["20"] },
    { "id": 8, "tasks": ["21"] }
  ]
}
```
