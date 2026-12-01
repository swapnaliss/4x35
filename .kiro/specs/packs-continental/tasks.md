# Implementation Plan: packs-continental

## Overview

This spec is a child of the `rule-packs` spec (`.kiro/specs/rule-packs/`). It implements ticket M2-09: the four bank packs `deutsche-bank@1.0.0`, `bnp-paribas@1.0.0`, `ing@1.0.0` and `zkb@1.0.0`, each extending `cbpr-plus-generic@1.0.0`. It reuses the parent's properties P-PACK-1 (P6, fixture exactness and coverage) and P-PACK-2 (P7, exact inheritance) and does not redefine them.

The order is: core additions first (one Check, two Context fields, four `when` conditions, `EEA_COUNTRIES`, helper and arbitrary extensions, core tests), then one group per pack (pack JSON, fixtures, test file, planted-bug record), then collateral, the usage log, the validation gate and the handoff note.

The language is TypeScript (design uses TypeScript, strict, ESM, no `any`). All tasks default to not started, because no code for this ticket exists yet. `requirements.md` and `design.md` already exist and are not tasks.

## Tasks

- [x] 1. Core additions (M2-09)
  - [x] 1.1 Add the `building-number-in-street` Check and its message key (M2-09)
    - Create `packages/core/src/rules/vocabulary/building-number-in-street.ts` exporting `holdsBuildingNumber(value, postcode)` and `buildingNumberInStreet`, built with `defineCheck`
    - Params `{ elements?: ("StrtNm" | "AdrLine")[] }`, default `["StrtNm", "AdrLine"]`; any other element fails pack loading with `pack.params_invalid`
    - Blank `BldgNb` plus a House_Number_Token not in `PstCd`: one Finding for `StrtNm`, or one per `AdrLine` entry with `params.line` set to the index; non-blank `BldgNb` or no token gives no Finding
    - Register it in `CHECK_IDS` in `packages/core/src/rules/vocabulary/index.ts`
    - Add `rules.check.building_number_in_street` to `apps/web/src/i18n/en.json`
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9_

  - [x] 1.2 Add `EvaluationContext` fields and `RuleCondition` conditions to the Evaluator (M2-09)
    - In `packages/core/src/rules/evaluate.ts`, add optional `partyBic` and `debtorAgentCountry` to `EvaluationContext`
    - Add optional `partyBic`, `creditorCountry`, `creditorEea`, `debtorAgentEea` to `RuleCondition`, the four matching branches in `applies()`, and a private `inEea()` helper
    - Unknown Context values mean the condition does not hold, in either direction (Decision A.5)
    - _Requirements: R3.1, R3.4, R3.5, R3.6, R3.7_

  - [x] 1.3 Add `EEA_COUNTRIES` (M2-09)
    - Add the `ReadonlySet<string>` of the 27 EU member states plus `IS`, `LI`, `NO` to `packages/core/src/rules/country-codes.ts`
    - Export it from `packages/core/src/rules/index.ts` next to `ISO_3166_ALPHA2`
    - _Requirements: R3.3_

  - [x] 1.4 Extend `conditionSchema` in the pack schema (M2-09)
    - In `packages/rulepacks/schema.ts` add optional `partyBic` (boolean), `creditorCountry` (ISO alpha-2 array, min length 1), `creditorEea` (boolean), `debtorAgentEea` (boolean)
    - Keep `conditionSchema` a `z.strictObject` so no other new key is accepted
    - `packages/rulepacks/schema.ts` is a hot file: no other ticket edits it at the same time
    - _Requirements: R3.2_

  - [x] 1.5 Extend the fixture helper context and the inheritance arbitrary (M2-09)
    - In `packages/rulepacks/test/helpers/pack-fixtures.ts` add `partyBic` and `debtorAgentCountry` to `fixtureCaseSchema.context` and `caseContext()`, passed through to `evaluate()` unchanged
    - In `packages/rulepacks/test/arbitraries.ts` make the `context` arbitrary generate both fields (absent, or a boolean / an ISO-alpha-2-shaped string) so `checkInheritance` exercises the new conditions
    - **Validates: P-PACK-2**
    - _Requirements: R9.6, R10.3_

  - [x] 1.6 Write unit tests for the Building_Number_Check (M2-09)
    - Add the test beside the other Vocabulary tests in `packages/core`
    - One passing and one failing case, and one case per House_Number_Token shape: plain digits, digit plus letter (`52a`), hyphen range (`12-14`), slash range (`7/2`)
    - Cover the `PstCd` exclusion, a non-blank `BldgNb`, an `AdrLine` entry with `params.line`, and a bad `elements` value giving `pack.params_invalid`
    - _Requirements: R2.3, R2.4, R2.5, R2.6, R2.9, R10.6_

  - [x] 1.7 Write unit tests for the new `when` conditions and schema keys (M2-09)
    - Evaluator: for `partyBic`, `creditorCountry`, `creditorEea`, `debtorAgentEea`, one Context value that holds and one that does not, plus the unknown-value case (neither `true` nor `false` holds)
    - Schema: the four keys parse; a typo of one of them is rejected by `conditionSchema`; `EEA_COUNTRIES` has 30 members including `IS`, `LI`, `NO`
    - _Requirements: R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R10.7_

- [x] 2. Checkpoint - core additions
  - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Shared bank-pack test helper (M2-09)
  - Create `packages/rulepacks/test/helpers/bank-pack.ts` exporting `describeBankPack(ref, severities)`, `labelOf(pack)`, `rawPack(ref)` and `datesOnlyAsStated(ref, guideDates)`
  - `describeBankPack` + `describeBankPackSeverities` runs `checkPackFixtures` (P-PACK-1 test `P6 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered`, plus the fixture-driven pass `P6 (P-PACK-1): expectations do not rest on the service level or currency a fixture leaves open`) and `checkInheritance` (P-PACK-2 test `P7 (P-PACK-2): exact inheritance over generated input (500 runs)`)
  - Use `NUM_RUNS = max(500, FC_NUM_RUNS)` for every fast-check run, at least 500, above the ticket's 300
  - Assert the severity map against `ownRules(ref)` and that each Rule's `note` contains its severity word; wrap the suite in a `describe` titled `checked against <pack>@<version>: shared bank-pack checks`
  - `datesOnlyAsStated` asserts that a guide date appears only in `stated_dates` with `status: predates_deferral`, in no other place in the pack JSON, and in no written-out form
  - Use domain arbitraries, never bare `fc.string()`
  - **Validates: P-PACK-1, P-PACK-2**
  - _Requirements: R4.5, R4.8, R4.9, R10.1, R10.2, R10.4, R10.5_

- [x] 4. Deutsche Bank pack (M2-09)
  - [x] 4.1 Write `packages/rulepacks/packs/deutsche-bank/1.0.0.json` (M2-09)
    - `extends: "cbpr-plus-generic@1.0.0"`, `charset: "cbpr-plus"`, `effective_from: "not_set"`, no `stated_dates`
    - `messageVersions`: `pain.001.001.03` and `pain.001.001.09`, forms `structured` and `hybrid`, `adrLineOverflow: true`
    - Override `hybrid-town-country` and `hybrid-max-two-lines` (reject); add `building-number-element` (warn), `ultimate-structured-or-hybrid` (warn), `agent-town-country-without-bic` (reject, `when.partyBic: false`); leave `no-duplication` inherited
    - Source `deutsche-bank-address-requirements` with locators `#address-options`, `#requirements`, `#support`, `#data-processing`, in `docs/evidence/sources.json` with an existing evidence file
    - Each `note` is one line in our own words with the severity word and reason, no date and no copied sentence
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.10, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R5.8, R5.9, R5.10_

  - [x] 4.2 Write `packages/rulepacks/packs/deutsche-bank/fixtures/rules.json` (M2-09)
    - 18 synthetic, fictional cases: a passing and a failing case for every own Rule on every declared version and applicable form (`formsFor`)
    - Include `StrtNm` "Wacholderweg 52a" with no `BldgNb` (yields `building-number-element`) and an agent with `partyBic: true` and no town (no town finding)
    - Set `partyBic` in the case context wherever a Rule uses `when.partyBic`; list inherited Rules a case triggers in `expect`
    - _Requirements: R9.1, R9.2, R9.3, R9.4_

  - [x] 4.3 Write `packages/rulepacks/test/deutsche-bank.test.ts` (M2-09)
    - Call `describeBankPack("deutsche-bank@1.0.0", severities)` for P-PACK-1 and P-PACK-2 (`checkPackFixtures`, `checkInheritance` with `numRuns` at least 500) and the severity table
    - `AC 4: named examples`: "Wacholderweg 52a" without `BldgNb` yields `building-number-element`; an agent with a BIC and no town yields no town Finding
    - Assert `effective_from` is `not_set` and that the pack has no `stated_dates`
    - Header tags `**Feature: packs-continental, Property P-PACK-1 (P6): ...**` and `**Feature: packs-continental, Property P-PACK-2 (P7): ...**`
    - **Validates: P-PACK-1, P-PACK-2**
    - _Requirements: R5.7, R5.9, R5.10, R10.1, R10.2, R10.4, R10.5, R11.3, R11.4, R11.5_

  - [x] 4.4 Record the P-PACK-1 planted bugs for Deutsche Bank (M2-09)
    - Plant: drop `building-number-element` from the resolved pack; add a test named `P6 (P-PACK-1) catches a planted bug: ...` asserting the coverage gap from `checkPackFixtures`
    - Record the counterexample and the fast-check seed from the failing run, then restore the real code and confirm the suite passes
    - Write the counterexample and seed into the "Planted bugs" table in `.kiro/specs/packs-continental/design.md` (the "to record when run" cell)
    - **Validates: P-PACK-1**
    - _Requirements: R10.10, R10.12_

  - [x] 4.5 Record the P-PACK-2 planted bug (M2-09)
    - Plant: a resolver that appends an overriding Rule instead of replacing the parent's Rule of the same id; Deutsche Bank overrides two Rules, so findings are duplicated
    - Add a test asserting `checkInheritance` fails; record the counterexample and seed, then restore the real resolver and confirm it passes
    - Write the counterexample and seed into the "Planted bugs" table in `design.md`
    - **Validates: P-PACK-2**
    - _Requirements: R10.11, R10.12_

- [x] 5. BNP Paribas pack (M2-09)
  - [x] 5.1 Write `packages/rulepacks/packs/bnp-paribas/1.0.0.json` (M2-09)
    - `extends: "cbpr-plus-generic@1.0.0"`, `charset: "cbpr-plus"`, `effective_from: "not_set"`; `messageVersions` `pain.001.001.03` and `.09`, forms `structured` and `hybrid`
    - Add `unstructured-town-country` (reject), `debtor-address-non-eea-creditor` (warn, `when.creditorEea: false`), `sdd-debtor-address-non-eea-bank` (reject, `when.debtorAgentEea: false`), `beneficiary-address-country` (reject, `when.creditorCountry` the 74 codes, none in the EEA, `AO` not `AN`, with the note saying so)
    - Sources `bnp-paribas-structured-address` (`#1`, `#3`) and `bnp-paribas-beneficiary-address-countries` in `sources.json` with existing evidence files
    - One `stated_dates` entry: `2026-11-15`, `sourceRef: "bnp-paribas-structured-address#3"`, `status: "predates_deferral"`; the minimum `TwnNm` + `Ctry` stays inherited
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.10, R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9_

  - [x] 5.2 Write `packages/rulepacks/packs/bnp-paribas/fixtures/rules.json` (M2-09)
    - 18 synthetic, fictional cases, a passing and a failing case for every own Rule on every declared version and applicable form
    - Set `creditorCountry`, `debtorAgentCountry` in the context for the conditional Rules; include an Angola case with `AO` and a case for a country not on the list
    - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5_

  - [x] 5.3 Write `packages/rulepacks/test/bnp-paribas.test.ts` (M2-09)
    - Call `describeBankPack("bnp-paribas@1.0.0", severities)` for P-PACK-1, P-PACK-2 (`numRuns` at least 500) and the severity table
    - Country-list shape test: 74 distinct ISO codes, none in `EEA_COUNTRIES`, `AO` present and `AN` absent
    - `AC 6: effective_from not_set; ... only as a stated date...` using `datesOnlyAsStated` for `2026-11-15`
    - **Validates: P-PACK-1, P-PACK-2**
    - _Requirements: R6.3, R6.8, R6.9, R10.1, R10.2, R10.4, R10.5, R11.3, R11.7_

- [x] 6. ING pack (M2-09)
  - [x] 6.1 Write `packages/rulepacks/packs/ing/1.0.0.json` (M2-09)
    - `extends: "cbpr-plus-generic@1.0.0"`, `charset: "cbpr-plus"`, `effective_from: "not_set"`, no `stated_dates`; `messageVersions` `pain.001.001.09` only, forms `structured` and `hybrid`, `adrLineOverflow: true`
    - Add `max-adrline` (check `max-adrline`, `{ "max": 2 }`, parties `debtor`, `creditor`, `creditor_agent`, reject, `sourceRef: "ing-sct-inst-pain001-09#5.58.16"`)
    - Source `ing-sct-inst-pain001-09` in `sources.json` with an existing evidence file
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.10, R7.1, R7.2, R7.3, R7.4_

  - [x] 6.2 Write `packages/rulepacks/packs/ing/fixtures/rules.json` (M2-09)
    - 7 synthetic, fictional cases, including `max-adrline.fail.hybrid.creditor-three-lines` (3 `AdrLine` on a named party) and a passing case with 2 lines
    - _Requirements: R9.1, R9.2, R9.3, R7.5_

  - [x] 6.3 Write `packages/rulepacks/test/ing.test.ts` (M2-09)
    - Call `describeBankPack("ing@1.0.0", severities)` for P-PACK-1, P-PACK-2 (`numRuns` at least 500) and the severity table
    - `AC 5: three AdrLine on a named party...`: 3 lines yield `max-adrline`; an unnamed party or 2 lines do not
    - Assert `effective_from` is `not_set` and no `stated_dates`
    - **Validates: P-PACK-1, P-PACK-2**
    - _Requirements: R7.2, R7.4, R7.5, R10.1, R10.2, R10.4, R10.5, R11.3, R11.6_

  - [x] 6.4 Record the P-PACK-1 planted bug for ING (M2-09)
    - Plant: change `max-adrline` `params.max` from 2 to 3; add a test named `P6 (P-PACK-1) catches a planted bug: ...` asserting a mismatch on `max-adrline.fail.hybrid.creditor-three-lines`
    - Record the counterexample and seed, restore the real value, confirm the suite passes, and write both into the "Planted bugs" table in `design.md`
    - **Validates: P-PACK-1**
    - _Requirements: R10.10, R10.12_

- [x] 7. ZKB pack (M2-09)
  - [x] 7.1 Write `packages/rulepacks/packs/zkb/1.0.0.json` (M2-09)
    - `extends: "cbpr-plus-generic@1.0.0"`, `charset: "cbpr-plus"`, `effective_from: "not_set"`; `messageVersions` `pain.001.001.03`, `.09`, `.12`, forms `structured` and `hybrid`, `adrLineOverflow: true`
    - Add `unstructured-address` (check `required-elements`, `{ "elements": ["TwnNm", "Ctry"] }`, parties `creditor`, `ultimate_creditor`, `ultimate_debtor`, `when.form: [unstructured]`, warn, `sourceRef: "zkb-structured-addresses-factsheet#1"`)
    - One `stated_dates` entry: `2026-11-21`, `sourceRef: "zkb-structured-addresses-factsheet#1.1"`, `status: "predates_deferral"`
    - Source `zkb-structured-addresses-factsheet` in `sources.json` with an existing evidence file; no MT101 or QR-bill rules
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.10, R8.1, R8.2, R8.3, R8.4, R8.5_

  - [x] 7.2 Write `packages/rulepacks/packs/zkb/fixtures/rules.json` (M2-09)
    - 5 synthetic, fictional cases: a passing and a failing case for `unstructured-address` on every declared version and applicable form
    - _Requirements: R9.1, R9.2, R9.3_

  - [x] 7.3 Write `packages/rulepacks/test/zkb.test.ts` (M2-09)
    - Call `describeBankPack("zkb@1.0.0", severities)` for P-PACK-1, P-PACK-2 (`numRuns` at least 500) and the severity table
    - `AC 6: effective_from not_set; ... only as a stated date...` using `datesOnlyAsStated` for `2026-11-21`; assert hybrid is declared for all three versions
    - **Validates: P-PACK-1, P-PACK-2**
    - _Requirements: R8.3, R8.4, R10.1, R10.2, R10.4, R10.5, R11.3, R11.7_

- [x] 8. Checkpoint - four packs
  - Run `npx vitest run packages/rulepacks`, including the Wording_Guard and Copied_Text_Guard for all four packs, and `npm run packs:check -w packages/rulepacks`.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Collateral (M2-09)
  - [x] 9.1 Pin the four packs in `packages/rulepacks/test/loader.test.ts` (M2-09)
    - List `bnp-paribas@1.0.0`, `deutsche-bank@1.0.0`, `ing@1.0.0`, `zkb@1.0.0` beside `cbpr-plus-generic@1.0.0` in the pack enumeration test
    - _Requirements: R10.8, R10.9_

  - [x] 9.2 Refresh the `apps/mcp` `list_packs` golden (M2-09)
    - Update `apps/mcp/test/golden/tools-list.json` and the `list_packs` golden in `apps/mcp/test/contract.test.ts` to include the four packs; no code change beyond the new pack files existing
    - _Requirements: R12.1_

  - [x] 9.3 Update the server mapping integration test (M2-09)
    - Include the four packs in the pack list in `apps/server/test/integration/mapping.test.ts`
    - _Requirements: R12.2_

- [x] 10. Log the spec in `docs/kiro-usage.md` (M2-09)
  - Add one row: date, ticket M2-09, surface, what ran (create spec, refine, run tasks), Kiro version, credits used from `/usage` before and after
  - _Requirements: R1.3, R11.1_

- [x] 11. Validation gate (M2-09)
  - Run from the repo root: `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/rulepacks`, `npx tsc -b`, `npx biome check packages/rulepacks`, `./scripts/landing-checks.sh --fast`
  - Fix any failure at its source; do not edit a test to pass. Confirm every `sourceRef` resolves to a source with URL, document version, retrieval date and an existing `docs/evidence/` file
  - **Validates: P-PACK-1, P-PACK-2**
  - _Requirements: R11.2, R11.3, R11.8, R12.3_

- [x] 12. Handoff note for M2-24 / M2-26 demo pack (M2-09)
  - Fill the "Demo pack note" section of `.kiro/specs/packs-continental/design.md` as built, and put the same note in the PR handoff: which pack fits the demo set best (this ticket's four or M2-08's Nordic packs) and why
  - If M2-24's synthetic generator is not built yet, state that the choice is open instead of choosing
  - Record the M2-21 Context fields (`partyBic`, `debtorAgentCountry`, `creditorCountry`, `creditorEea`, `debtorAgentEea`) as already listed in `design.md`
  - Log ZKB MT101 pack rules to `/backlog`
  - _Requirements: R3.8, R12.4_

## Notes

- Tasks marked with `*` are optional; none are marked here because the ticket requires every test.
- Each task references specific requirements for traceability.
- Checkpoints ensure incremental validation.
- P-PACK-1 and P-PACK-2 are defined in the parent `rule-packs` design (as P6 and P7). Each is one fast-check test per pack, run through `describeBankPack` + `describeBankPackSeverities`, with `numRuns` of at least 500.
- Every property must have a recorded planted bug (tasks 4.4, 4.5, 6.4) with counterexample and seed before the real code is restored.
- Use synthetic, fictional parties only. Never write wording that says a bank will accept or reject a file, and never present a guide date as the Swift cutover.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3", "1.4"] },
    { "id": 1, "tasks": ["1.2", "1.6"] },
    { "id": 2, "tasks": ["1.5", "1.7"] },
    { "id": 3, "tasks": ["2"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1", "5.1", "6.1", "7.1"] },
    { "id": 6, "tasks": ["4.2", "5.2", "6.2", "7.2"] },
    { "id": 7, "tasks": ["4.3", "5.3", "6.3", "7.3"] },
    { "id": 8, "tasks": ["4.4", "6.4"] },
    { "id": 9, "tasks": ["4.5"] },
    { "id": 10, "tasks": ["8"] },
    { "id": 11, "tasks": ["9.1", "9.2", "9.3", "10"] },
    { "id": 12, "tasks": ["11"] },
    { "id": 13, "tasks": ["12"] }
  ]
}
```
