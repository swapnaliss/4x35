# Implementation Plan: Rule Packs

## Overview

This plan implements ticket M2-06: the rule pack schema, the check vocabulary, the per-version element map, the Placer, the Evaluator, the Pack_Loader and the Wording_Guard. Core stays pure (`packages/core/src/rules`), and `packages/rulepacks` depends on core, never the reverse. Only the Test_Pack is authored here. No real bank pack is in scope (M2-07, M2-08, M2-09).

Notes that apply to every task:
- `packages/rulepacks/schema.ts` is a hot file. Only task 14 edits it. Task 15 reads it. Coordinate with any other open ticket before task 14 starts, and keep one ticket on it at a time.
- `package-lock.json` is a hot file. Task 14 is the only task that changes dependencies, and it does so in one commit.
- Property tests live in `packages/rulepacks/test/rules.property.test.ts`, one fast-check test per property, `numRuns: max(500, FC_NUM_RUNS)`, with the property ID in the test name and domain arbitraries only (no bare `fc.string()`).
- Each property task records one planted bug (the counterexample and the seed) in its own task notes before the real code is restored. Do not fabricate these values. Run the test, then paste what fast-check prints.
- No code is written by this spec document. The tasks below describe what to write.

## Tasks

- [x] 1. Create the core rules module skeleton and shared types (M2-06)
  - Create `packages/core/src/rules/types.ts` with `Severity`, `RuleWhen`, `RuleContext`, `ResolvedRule`, `EvaluablePack`, `Finding`, `RuleAddress`, `Form`, `MessageVersion` and `StructuredElement`, as in `design.md`.
  - Create `packages/core/src/rules/vocabulary/types.ts` with `CHECK_IDS` (the 14 ids), `CheckId`, `CheckInput`, `CheckViolation` and `CheckFn`.
  - Create `packages/core/src/rules/text.ts` with the pure helpers used by the Checks (NFC plus trim comparison, code point length).
  - Create `packages/core/src/rules/country-codes.ts` with the ISO 3166-1 alpha-2 code list and the country-name token list used by `country-code-valid` and `country-in-town`.
  - Create `packages/core/src/rules/index.ts` as the public barrel and re-export it from `packages/core/src/index.ts`.
  - Import nothing from `packages/rulepacks`, zod, or any I/O module.
  - _Requirements: R2.2, R2.3, R5.2_

- [x] 2. Implement charsets as data with sources (M2-06)
  - Create `packages/core/src/rules/charsets.ts` with `CHARSET_IDS` (`cbpr-plus`, `sepa-latin`, `swift-x`), `Charset`, and `CHARSETS`, each entry carrying a source title and URL.
  - Export `CHARSET_IDS` so the Pack_Schema can restrict `charset` to it.
  - _Requirements: R2.5, R1.9_

- [x] 3. Implement the element-presence and length Checks, one file each (M2-06)
  - Create in `packages/core/src/rules/vocabulary/`: `required-elements.ts`, `forbidden-elements.ts`, `max-adrline.ts`, `min-adrline.ts`, `adrline-length.ts`, `no-duplication.ts`, `max-length.ts`, `address-required-when.ts`.
  - Each file exports a pure `CheckFn`, its message key, and a params shape documented in TSDoc. Each also exports its own params schema, for `paramsSchemaFor`.
  - Report violations in a fixed order (`ELEMENTS` order for element lists) so evaluation stays deterministic.
  - Do not truncate any value. Over-length is a violation.
  - _Requirements: R2.1, R2.2, R2.3, R2.7, R2.8, R5.6_

- [x] 4. Implement the content Checks, one file each (M2-06)
  - Create in `packages/core/src/rules/vocabulary/`: `charset.ts`, `placeholder-value.ts`, `country-in-town.ts`, `town-is-postcode.ts`, `address-in-name.ts`, `country-code-valid.ts`.
  - `charset.ts` reads `CHARSETS` from task 2. `country-in-town.ts` and `country-code-valid.ts` read `country-codes.ts` from task 1.
  - Each file exports a pure `CheckFn`, its message key and its params schema, as in task 3.
  - _Requirements: R2.1, R2.2, R2.3, R2.5, R2.7, R2.8_

- [x] 5. Wire the vocabulary registry and the English messages (M2-06)
  - Create `packages/core/src/rules/vocabulary/index.ts` exporting `VOCABULARY` (a record over all 14 `CheckId`) and `paramsSchemaFor(check)`.
  - Add to `apps/web/src/i18n/en.json` (under `rules.*`) an English message for every Check key and for `rules.checked_against`. Write no wording that promises a bank outcome.
  - Re-export `VOCABULARY` and `paramsSchemaFor` from `packages/core/src/rules/index.ts`.
  - _Requirements: R2.1, R2.3, R2.4, R5.7_

- [x] 6. Write per-Check pass/fail unit tests for the presence and length Checks (M2-06)
  - In `packages/core/src/rules/vocabulary/`, add one test file per Check from task 3. Each has a passing case (no violation) and a failing case (a violation with the expected message key and element).
  - Add a `when`-condition test over service level, cross-border, party role and currency, using `address-required-when`.
  - _Requirements: R2.6, R2.7, R2.8, R8.2_

- [x] 7. Write per-Check pass/fail unit tests for the content Checks and the message keys (M2-06)
  - In `packages/core/src/rules/vocabulary/`, add one test file per Check from task 4, each with a passing and a failing case.
  - Add one test that iterates `CHECK_IDS` and asserts each Check's message key exists in `apps/web/src/i18n/en.json`.
  - _Requirements: R2.4, R2.7, R2.8, R8.2_

- [x] 8. Implement the Element_Map (M2-06)
  - Create `packages/core/src/rules/element-map.ts` with `MESSAGE_VERSIONS`, `ELEMENT_MAP`, `adrLineMaxLength` (70) and `adrLineMaxOccurs` (7) for pain.001.001.03, .09 and .12.
  - `.03` has `StrtNm` 70, `BldgNb` 16, `PstCd` 16, `TwnNm` 35, `CtrySubDvsn` 35, `Ctry` 2, `AdrLine`, and omits `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm`, `DstrctNm`.
  - `.09` re-exports the existing `ELEMENTS` and `ELEMENT_MAX_LENGTH` from `packages/core/src/elements.ts`, so it agrees with `.kiro/steering/iso20022-addresses.md`.
  - `.12` adds `CareOf` and `UnitNb` with lengths read from `schemas/xsd/pain.001.001.12.xsd` (PostalAddress27). Record that file and complexType as the citation next to the table.
  - Do not read lengths from memory. Open the pinned XSDs and copy the values.
  - _Requirements: R3.1, R3.2, R3.3, R3.4, R3.5_

- [x] 9. Implement the Placer `place` (M2-06)
  - In `packages/core/src/rules/element-map.ts` (or `place.ts` beside it, re-exported from the barrel), implement `place(fields, version, form, pack)` returning `{elements, findings}`.
  - Place a fitting value unchanged. Withhold an over-length value and return `length.exceeded`. Never truncate.
  - For an element the version lacks: place it in `AdrLine` only for hybrid form with `adrLineOverflow` set, fewer than 2 `AdrLine` placed, within 70 characters and not duplicating a structured value. Otherwise return `element.unavailable_in_version`.
  - Return `element.unavailable_in_form`, `adrline.limit_exceeded` and `adrline.duplicates_structured` as in `design.md`. Keep `TwnNm` and `Ctry` in structured elements in hybrid form.
  - Order output as `ELEMENTS` order, with `AdrLine` entries last.
  - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R4.9_

- [x] 10. Write Placer and Element_Map unit tests (M2-06)
  - Add `packages/core/src/rules/element-map.test.ts`.
  - Test that `DstrctNm` for `.03` in hybrid form with overflow allowed lands in an `AdrLine`.
  - Test that `DstrctNm` for `.03` with overflow not allowed, and for `.03` structured form, both return `element.unavailable_in_version`.
  - Add one example per other finding code: `length.exceeded`, `element.unavailable_in_form`, `adrline.limit_exceeded`, `adrline.duplicates_structured`.
  - Add a test that the `.09` map equals `ELEMENTS` and `ELEMENT_MAX_LENGTH`, and a test of the `.12` `CareOf`/`UnitNb` lengths.
  - _Requirements: R3.1, R3.2, R3.4, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R8.3, R8.4_

- [x] 11. Implement the Evaluator and `checkedAgainst` (M2-06)
  - Create `packages/core/src/rules/evaluate.ts` with `evaluate(pack, version, party, address, context)` and `checkedAgainst(pack)`.
  - Apply a rule when the party is in `rule.parties` and every present `when` key holds. Compute cross-border as debtor country differs from creditor country.
  - Return findings in `pack.rules` order, then the Check's violation order. Throw `TypeError` when `version` is not in `pack.messageVersions`.
  - Treat `severity` as metadata on the finding. `evaluate` never mutates the address.
  - `checkedAgainst` returns `{key: "rules.checked_against", params: {pack, version}}`.
  - Re-export both from the barrel.
  - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R5.6, R5.7, R2.6_

- [x] 12. Write Evaluator unit tests (M2-06)
  - Add `packages/core/src/rules/evaluate.test.ts`.
  - Test party filtering, each `when` key, finding order, `TypeError` for an undeclared version, and `checkedAgainst` output.
  - Test that an extending pack's rules apply together with the inherited rules, and that a child rule with the same `id` replaces the parent rule in place.
  - _Requirements: R5.1, R5.2, R5.5, R5.7, R2.6_

- [x] 13. Checkpoint - core rules module
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npx vitest run packages/core/src/rules`, `npx tsc -b` and `npx biome check packages/core/src/rules`.

- [x] 14. Add the Pack_Schema and wire the rulepacks package (M2-06)
  - Hot file: confirm no other ticket is editing `packages/rulepacks/schema.ts` or `package-lock.json` before starting.
  - Create `packages/rulepacks/schema.ts` with `PackSchema` (strict zod object) for `id`, `version` (semver), `title`, `extends?`, `sources[]`, `effective_from`, `stated_dates?`, `messageVersions`, `charset`, `rules[]` as in `design.md`.
  - Validate `check` against `CHECK_IDS` and `charset` against `CHARSET_IDS`, both imported from `@4x35/core`. Keep `params` as a record, validated per Check by the loader.
  - Update `packages/rulepacks/package.json` and its tsconfig so the package depends on `@4x35/core` and zod, with `"type": "module"`. Add the dependency changes to `package-lock.json` in one commit.
  - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10_

- [x] 15. Write Pack_Schema unit tests (M2-06)
  - Add `packages/rulepacks/test/pack-schema.test.ts`.
  - Cover each structurally invalid shape: a missing required key, a non-semver `version`, a malformed `extends`, a `sources` entry without `evidence`, a `severity` outside the three values, a `charset` outside the vocabulary, a missing `messageVersions` key.
  - Add one accepting case per optional field (`extends`, `stated_dates`, `when`).
  - _Requirements: R1.1, R1.2, R1.3, R1.5, R1.6, R1.7, R1.8, R1.9_

- [x] 16. Author the Test_Pack and a child fixture pack (M2-06)
  - Create `packages/rulepacks/packs/_test/0.0.1.json`, valid under the Pack_Schema, using every Check at least once, all three message versions, both forms, and one rule with a `when`.
  - Create `packages/rulepacks/packs/_test-child/0.0.1.json` with `extends: "_test@0.0.1"` and one overriding rule, for the extends tests.
  - Cite only sources that exist under `docs/evidence/`. Write each `note` as a one-line paraphrase. Use synthetic data only, and no wording that promises a bank outcome.
  - _Requirements: R6.15, R1.10, R5.5_

- [x] 17. Implement the Pack_Loader (M2-06)
  - Create `packages/rulepacks/src/index.ts` with `PACK_ERROR_CODES`, `PackError`, `loadPack(id, version)` and `checkAllPacks(packsDir?)`.
  - Read `packages/rulepacks/packs/<id>/<version>.json`, validate with `PackSchema`, run the post-parse checks, resolve `extends` with visited-set cycle detection, flatten rules with same-`id` overrides replacing in place, and set each rule's `origin`.
  - Use a distinct code for each of `pack.not_found`, `pack.schema_invalid`, `pack.unknown_check`, `pack.params_invalid`, `pack.sources_missing`, `pack.rule_source_missing`, `pack.rule_source_unresolved`, `pack.effective_from_invalid`, `pack.stated_date_status_missing`, `pack.extends_cycle`.
  - Return an `EvaluablePack` typed from `@4x35/core`, with no cast.
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10, R6.11, R6.12, R5.5_

- [x] 18. Add the `packs:check` command (M2-06)
  - Add the script `packs:check` to `packages/rulepacks/package.json` and a small entry file that calls `checkAllPacks`.
  - Exit 0 when every pack under `packages/rulepacks/packs/` loads. Otherwise exit non-zero and print each failing pack reference and error code.
  - _Requirements: R6.13, R6.14_

- [x] 19. Write loader tests, one per error code (M2-06)
  - Add `packages/rulepacks/test/loader.test.ts` with fixture packs kept outside `packs/` (so `packs:check` stays green).
  - One test for each of `pack.not_found`, `pack.schema_invalid`, `pack.unknown_check`, `pack.params_invalid`, `pack.sources_missing`, `pack.rule_source_missing`, `pack.rule_source_unresolved`, `pack.effective_from_invalid`, `pack.stated_date_status_missing`, `pack.extends_cycle`. Assert the exact code in each.
  - Add the happy path for `_test`, the extends-resolution happy path for `_test-child`, and a test that `checkAllPacks` fails on a bad pack directory.
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10, R6.11, R6.12, R6.13, R6.14, R8.5_

- [x] 20. Write the Wording_Guard test (M2-06)
  - Add `packages/rulepacks/test/wording-guard.test.ts` with `FORBIDDEN_PHRASES` ("will be accepted", "will accept", "will reject", "will be rejected", "guaranteed") and `scanForForbiddenWording`.
  - Scan `packages/rulepacks/packs/**` and `apps/web/src/i18n/**`, case-insensitive. On a match, fail and name the file and the phrase.
  - Test the pass case on the real trees, and the fail case on a temporary copy that contains "the bank will accept". Do not write the phrase into the real trees.
  - _Requirements: R7.1, R7.2, R7.3, R7.4_

- [x] 21. Checkpoint - rulepacks package
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npx vitest run packages/rulepacks`, `npm run packs:check -w packages/rulepacks`, `npx tsc -b` and `npx biome check packages/core/src/rules packages/rulepacks`.

- [x] 22. Create the property test file and domain arbitraries (M2-06)
  - Create `packages/rulepacks/test/rules.property.test.ts` with `arbAddressLine`, `arbRuleAddress`, `arbMessageVersion`, `arbForm`, `arbSeverity`, `arbEvaluablePack` and `arbRuleContext`.
  - Address lines include whitespace runs of 1 to 4 characters (and runs of 3 or more), tabs and non-breaking spaces, Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, and lengths 15/16/17, 34/35/36, 69/70/71.
  - Never use bare `fc.string()`. Build packs over the Test_Pack shape.
  - _Requirements: R8.1_

- [x] 23. Write the property test for P1 (P-RULE-1) evaluation is deterministic (M2-06)
  - In `packages/rulepacks/test/rules.property.test.ts`, add one fast-check test whose name contains `P1` and `P-RULE-1`, with `numRuns: max(500, FC_NUM_RUNS)`.
  - Compare two `evaluate` calls on deep-equal inputs, including `context` and `address.fields` rebuilt with a different key insertion order.
  - Record the planted bug: sort findings by `messageKey` before returning. Run the test, record the counterexample and seed in this task's notes, then restore the real code and re-run green.
  - **Validates: P1**
  - _Requirements: R5.3, R8.1_

- [x] 24. Write the property test for P2 (P-RULE-2) every finding names a known rule and check (M2-06)
  - Add one fast-check test whose name contains `P2` and `P-RULE-2`, with `numRuns: max(500, FC_NUM_RUNS)`, over packs with and without `extends`.
  - Assert each finding's `ruleId` is the `id` of a rule in the flattened `pack.rules` and its `check` is in `CHECK_IDS`.
  - Record the planted bug: emit the previous rule's `ruleId` when two rules apply to the same party. Record the counterexample and seed, then restore the real code.
  - **Validates: P2**
  - _Requirements: R5.1, R5.4, R5.5, R8.1_

- [x] 25. Write the property test for P3 (P-RULE-3) placed values are never lengthened or shortened (M2-06)
  - Add one fast-check test whose name contains `P3` and `P-RULE-3`, with `numRuns: max(500, FC_NUM_RUNS)`.
  - Assert every placed value is at most its element maximum and is the exact input value. Assert each over-length input has a `length.exceeded` finding and no placed element.
  - Record the planted bug: truncate an over-length value to `maxLength` instead of withholding it. Record the counterexample and seed, then restore the real code.
  - **Validates: P3**
  - _Requirements: R4.5, R4.10, R5.6, R8.1_

- [x] 26. Write the property test for P4 (P-RULE-4) `.03` never outputs the six absent elements (M2-06)
  - Add one fast-check test whose name contains `P4` and `P-RULE-4`, with `numRuns: max(500, FC_NUM_RUNS)`, over addresses that set `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` and `DstrctNm`.
  - Assert no placed element for `pain.001.001.03` is one of the six.
  - Record the planted bug: drop `TwnLctnNm` from the `.03` exclusion list. Record the counterexample and seed, then restore the real code.
  - **Validates: P4**
  - _Requirements: R4.11, R3.2, R8.1_

- [x] 27. Write the property test for P5 (P-RULE-5) hybrid respects the AdrLine limit and never duplicates (M2-06)
  - Add one fast-check test whose name contains `P5` and `P-RULE-5`, with `numRuns: max(500, FC_NUM_RUNS)`.
  - Assert hybrid output has at most 2 `AdrLine` and no `AdrLine` equals (after NFC and trim) any placed structured value.
  - Record the planted bug: change the `< 2` limit check to `<= 2`. Record the counterexample and seed, then restore the real code.
  - **Validates: P5**
  - _Requirements: R4.7, R4.8, R4.12, R8.1_

- [x] 28. Final checkpoint - full validation gate
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npx vitest run packages/core/src/rules`, `npx vitest run packages/rulepacks`, `npm run packs:check -w packages/rulepacks`, `npx tsc -b`, `npx biome check packages/core/src/rules packages/rulepacks` and `./scripts/landing-checks.sh --fast`.
  - Confirm each of the five property tasks has its counterexample and seed recorded, and that the real code was restored.
  - _Requirements: R8.1, R8.2, R8.5_

- [x] 29. Log the Kiro use in `docs/kiro-usage.md` (M2-06)
  - Add one row per spec action (create, refine, run tasks) to `docs/kiro-usage.md`, with the date, ticket M2-06, surface, what ran, Kiro version, and credits used (from `/usage` before and after).
  - Confirm `.kiro/specs/rule-packs/` holds `requirements.md`, `design.md`, `tasks.md` and `.config.kiro`, and that `design.md` names P-RULE-1 to P-RULE-5.
  - _Requirements: R9.1, R9.2, R9.3_

- [x] 30. Add the CBPR+ generic sources to the evidence index (M2-07)
  - Add one entry to `docs/evidence/sources.json` for each of `pmpg-hybrid-grace-period-guide` (Dec 2025), `epc153-22-v2-1-addresses` (v2.1), `betaalvereniging-structured-address`, `finance-finland-payments-guide-2025` (2025), `geonames-postal-codes`, `clearstream-cbpr-camt052-usage-guideline` and `bofa-camt052-reference-guide`.
  - Each entry carries `url`, `docVersion`, `retrieved` and the path of its capture under `docs/evidence/`. Read these values from the existing captures and the M2-07 ticket. Do not write them from memory.
  - Do not commit any `docs/evidence/*.txt` capture. Those files hold third-party text and stay local.
  - Run `npm run packs:check -w packages/rulepacks` and confirm the existing packs still load.
  - _Requirements: R10.1, R10.28_

- [x] 31. Verify the `cbpr-plus` and `swift-x` charsets (M2-07)
  - In `packages/core/src/rules/charsets.ts`, set `cbpr-plus` and `swift-x` to `verified: true`, each with its source id (`bofa-camt052-reference-guide` for the SWIFT FIN X list, `clearstream-cbpr-camt052-usage-guideline` for the additional characters of `cbpr-plus`) and its evidence path.
  - Add `packages/core/src/rules/charsets.test.ts` (or extend the existing one) with a test that reads the character lists from the captured text and compares them with `isAllowed`. Skip the test with an explicit message when the captures are absent from the checkout.
  - Add one unit test with an allowed and a disallowed code point for each of the two charsets.
  - _Requirements: R10.1, R10.18_

- [x] 32. Add the `when.form` condition and `formOf` (M2-07)
  - Hot file: confirm no other ticket is editing `packages/rulepacks/schema.ts` before starting.
  - In `packages/core/src/rules/evaluate.ts` and `packages/core/src/rules/types.ts`, add `form?: readonly ("structured" | "hybrid" | "unstructured")[]` to the rule condition and `form?` to the evaluation context. A rule without `form` behaves as before.
  - Export `formOf(address)` from core and re-export it from `packages/core/src/rules/index.ts`. Return `structured` when no `AdrLine` entry is non-blank, `hybrid` when one is and a structured value (any `fields` entry other than `name`) is non-blank, and `unstructured` otherwise. Treat blank as empty after trimming, including non-breaking spaces.
  - Use `context.form` when present and `formOf(address)` otherwise. Keep `evaluate` pure and deterministic.
  - In `packages/rulepacks/schema.ts`, add the same `form` key to `conditionSchema`. Do not change any other key. `_test` and `_test-child` must still load unchanged.
  - Add unit tests for `formOf` on each of the three cases, on blank and non-breaking-space lines, and for `context.form` taking precedence. Add an evaluator test for a rule with `when.form` and a schema test that accepts and rejects `form` values.
  - _Requirements: R10.4, R10.5, R10.6, R10.7, R10.8, R10.9, R10.10, R10.11_

- [x] 33. Add `compareWith` to the `town-is-postcode` Check (M2-07)
  - In `packages/core/src/rules/vocabulary/town-is-postcode.ts`, accept the optional param `compareWith?: ("PstCd" | "StrtNm")[]`, default `["PstCd"]`.
  - Return a violation when `TwnNm` equals (after NFC, trim and case folding) the value of a listed element. Use the reason param `equals_postcode` for `PstCd` and `equals_street` for `StrtNm`. When both match, follow the order of `compareWith`.
  - Make `paramsSchemaFor("town-is-postcode")` accept `{}` or `{compareWith: [...]}` and reject any other element name, so the loader returns `pack.params_invalid`.
  - Add the `equals_street` message to `apps/web/src/i18n/en.json` under `rules.*`, with no wording that promises a bank outcome.
  - Extend `town-is-postcode.test.ts`: the default behaviour is unchanged, `StrtNm` yields `equals_street`, both elements follow the list order, and an unknown element name is rejected.
  - _Requirements: R10.15_

- [x] 34. Author the `cbpr-plus-generic@1.0.0` pack (M2-07)
  - Create `packages/rulepacks/packs/cbpr-plus-generic/1.0.0.json`, valid under the Pack_Schema, with the seven sources of task 30, `charset` `cbpr-plus`, `effective_from` `not_set` and no `stated_dates`.
  - Declare `pain.001.001.03`, `.09` and `.12`, each with the forms `structured` and `hybrid`. Set `adrLineOverflow` per version from the evidence.
  - Define the 15 rules of the severity table in `design.md` (Decision 4) with the stated check, params, severity and `sourceRef`. Put `when.form` on the structured, hybrid and unstructured rules as listed there. Apply every rule to `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor`.
  - Write each `note` as one paraphrased line that states why the severity was chosen. Copy no sentence from a source. Put no date in any title, note or source title, and no wording that promises a bank outcome.
  - Run `npm run packs:check -w packages/rulepacks` and the Wording_Guard test.
  - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7, R10.8, R10.9, R10.10, R10.11, R10.12, R10.13, R10.14, R10.15, R10.16, R10.17, R10.18, R10.19, R10.20, R10.21, R10.22_

- [x] 35. Write the Pack_Fixtures for the CBPR+ generic pack (M2-07)
  - Create the files under `packages/rulepacks/packs/cbpr-plus-generic/fixtures/*.json` in the format of `design.md` Decision 5 (`pack`, `cases[]` with `id`, `rule`, `versions?`, `party`, `form?`, `context?`, `address`, `expect`).
  - For each rule, each message version it applies to and each form it applies to, write at least one passing and one failing case. Use fictional parties and synthetic addresses only. Each case lists in `expect` the exact rule ids that the whole resolved pack returns.
  - Include the boundary values 15/16/17, 34/35/36 and 69/70/71 for the length rules, a case with `999077` for `placeholder-value`, and the three examples of the ticket (`TwnNm` "FRANCE" yields `country-in-town`, a postcode in both `PstCd` and `AdrLine` yields `no-duplication`, a name holding a full address yields `address-in-name`).
  - Make sure case ids are unique in the pack and that every `rule` names a rule of the pack.
  - _Requirements: R10.23, R10.24_

- [x] 36. Add the pack-fixtures helper and the P6 property test (M2-07)
  - Create `packages/rulepacks/test/helpers/pack-fixtures.ts` exporting `checkPackFixtures(ref)`. It loads the pack and its fixtures, validates the fixture shape with zod (fail on an unknown rule id, a duplicate case id or a `pack` that does not match), computes the coverage table per rule, version and form, evaluates every case on each listed version and returns `{coverage, mismatches}`.
  - Add `arbPackAddress`, `arbPlaceholderish` and `arbPackContext` to `packages/rulepacks/test/arbitraries.ts`, with whitespace runs of 3 or more, tabs, non-breaking spaces, CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, and lengths 15/16/17, 34/35/36 and 69/70/71. Never use bare `fc.string()`.
  - Create `packages/rulepacks/test/cbpr-plus-generic.test.ts` with the pack shape test (sources, versions, forms, parties, `effective_from`), the severity table test of Decision 4, the three ticket examples, and a test that prints "checked against cbpr-plus-generic@1.0.0" built from `checkedAgainst(pack)` and the English message.
  - In the same file add one fast-check test named `P6 (P-PACK-1): fixture exactness and coverage`, `numRuns: max(500, FC_NUM_RUNS)`. It asserts the coverage table has no gap, then draws fixture cases at random with `arbPackContext()` applied to open context fields only, and asserts the findings equal `expect` exactly.
  - Record the planted bugs in this task's notes: (a) a copy of the pack with one rule dropped, (b) a copy with `hybrid-line-length` params changed from 70 to 71. The helper must report a gap or a mismatch for each. Run the test, paste the counterexample and seed that fast-check prints, then restore the real pack and re-run green. Do not fabricate these values.
  - **Validates: P6**
  - _Requirements: R10.2, R10.3, R10.4, R10.5, R10.6, R10.7, R10.8, R10.9, R10.10, R10.11, R10.12, R10.13, R10.14, R10.15, R10.16, R10.17, R10.18, R10.19, R10.23, R10.24, R10.29_

- [x] 37. Add the inheritance helper and the P7 property test (M2-07)
  - Create `packages/rulepacks/test/helpers/inheritance.ts` exporting `checkInheritance(parentRef, childRef, options)`. It runs the property over the arbitraries of `arbitraries.ts`.
  - Compute the expected side without the flattening code: evaluate each parent rule alone as a single-rule pack under the child's `charset`, remove the overridden ids, and add the findings of the child's own rules. Compare as multisets of `ruleId`, `check`, `severity`, `messageKey`, `params` and `element`.
  - Create `packages/rulepacks/test/inheritance.test.ts` with one fast-check test named `P7 (P-PACK-2): exact inheritance`, `numRuns: max(500, FC_NUM_RUNS)`, run over `_test-child@0.0.1` extending `_test@0.0.1`. Add one test that calls the helper on the CBPR+ generic pack through a small child fixture pack kept outside `packs/`.
  - Record the planted bug in this task's notes: a resolver that appends an overriding rule instead of replacing the parent rule. Run the test, paste the counterexample and seed that fast-check prints, then restore the real resolver and re-run green. Do not fabricate these values.
  - **Validates: P7**
  - _Requirements: R10.25, R5.5_

- [x] 38. Add the copied-text guard and the evidence capture script (M2-07)
  - Create `scripts/evidence-text.sh`, which writes `docs/evidence/*.txt` from the committed evidence files, and add `docs/evidence/*.txt` to `.gitignore` so the captures stay uncommitted.
  - Create `packages/rulepacks/test/no-copied-text.test.ts`. Normalise text to lowercase words (Unicode letters and digits, other characters as separators, joined by one space). For every rule `note` of every pack and every `docs/evidence/*.txt`, slide a 12-word window over the note and fail, naming the pack, the rule id and the capture file, when a window occurs in the capture. Skip notes of fewer than 12 words.
  - Skip the test with an explicit message when no capture exists in the checkout.
  - Add a unit test that a note holding a 12-word window of a small synthetic capture fails the guard, and one that a paraphrased note passes.
  - _Requirements: R10.22, R10.26, R10.27, R10.28_

- [x] 39. Add the Swift-cutover date test (M2-07)
  - In `packages/rulepacks/test/cbpr-plus-generic.test.ts`, add a test that loads the pack and asserts `effective_from` is `not_set`, `stated_dates` is absent or empty, and no `title`, rule `note` or source title matches a date pattern (ISO date, or day, month name and year). Leave `retrieved` and `docVersion` out of the scan.
  - Add a test over every pack under `packs/` that any stated date about Swift or CBPR+ carries `status: "predates_deferral"`.
  - Add one unit test that a planted title containing a date is caught by the scan.
  - _Requirements: R10.20, R10.21_

- [x] 40. Checkpoint - CBPR+ generic pack gate
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/core/src/rules`, `npx vitest run packages/rulepacks`, `npx tsc -b`, `npx biome check packages/core/src/rules packages/rulepacks` and `./scripts/landing-checks.sh --fast`.
  - Confirm that tasks 36 and 37 each have a counterexample and a seed recorded and that the real pack and resolver were restored. Report which evidence captures were present for the guards that skip without them.
  - _Requirements: R10.24, R10.25, R10.26, R10.29_

- [x] 41. Log the M2-07 Kiro use in `docs/kiro-usage.md` (M2-07)
  - Add one row per spec action (refine, run tasks) to `docs/kiro-usage.md`, with the date, ticket M2-07, surface, what ran, Kiro version, and credits used (from `/usage` before and after).
  - Confirm `design.md` names P6 (P-PACK-1) and P7 (P-PACK-2).
  - _Requirements: R9.2, R9.3_

## Notes

- Every task is required. Test work sits inside the task that owns the code or property, so no task carries the `*` optional mark.
- Tasks that write the same file sit in different waves: `packages/core/src/rules/index.ts` (tasks 1, 5, 11), `packages/rulepacks/package.json` (tasks 14, 18), and `properties.test.ts` (tasks 22 to 27).
- A property task is not done until its planted-bug counterexample and seed are recorded and the real code is restored and green.
- Tasks 30 to 41 belong to ticket M2-07 (Requirement 10, the CBPR+ generic pack). They add the first real pack. Bank packs (M2-08, M2-09) stay out of scope and reuse the helpers of tasks 36 to 38.
- Task 32 is the only M2-07 task that edits the hot file `packages/rulepacks/schema.ts`, and it adds only the `form` key. No M2-07 task edits `package-lock.json`, `render.yaml` or `.github/workflows/*`.
- In the M2-07 tasks, `cbpr-plus-generic.test.ts` is written by tasks 36 and 39, `arbitraries.ts` by task 36 only, and `packages/core/src/rules/index.ts` by task 32 only. Each pair is in different waves.
- P6 and P7 follow the conventions of P1 to P5: one fast-check test per property, the property id in the test name, `numRuns: max(500, FC_NUM_RUNS)`, domain arbitraries and a recorded planted bug.
- The copied-text guard and the charset re-check skip with a message when `docs/evidence/*.txt` captures are absent. They never pass silently.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "8"] },
    { "id": 2, "tasks": ["4", "9"] },
    { "id": 3, "tasks": ["5", "6", "10"] },
    { "id": 4, "tasks": ["7", "11"] },
    { "id": 5, "tasks": ["12"] },
    { "id": 6, "tasks": ["13"] },
    { "id": 7, "tasks": ["14"] },
    { "id": 8, "tasks": ["15", "16"] },
    { "id": 9, "tasks": ["17"] },
    { "id": 10, "tasks": ["18", "19", "20"] },
    { "id": 11, "tasks": ["21"] },
    { "id": 12, "tasks": ["22"] },
    { "id": 13, "tasks": ["23"] },
    { "id": 14, "tasks": ["24"] },
    { "id": 15, "tasks": ["25"] },
    { "id": 16, "tasks": ["26"] },
    { "id": 17, "tasks": ["27"] },
    { "id": 18, "tasks": ["28"] },
    { "id": 19, "tasks": ["29"] },
    { "id": 20, "tasks": ["30", "31", "32", "33"] },
    { "id": 21, "tasks": ["34"] },
    { "id": 22, "tasks": ["35"] },
    { "id": 23, "tasks": ["36"] },
    { "id": 24, "tasks": ["37", "38", "39"] },
    { "id": 25, "tasks": ["40"] },
    { "id": 26, "tasks": ["41"] }
  ]
}
```

## Status (2026-11-29, Claude Code)
Tasks 1 to 29 (M2-06) are done. Tasks 30 to 41 (M2-07, the CBPR+ generic pack) are done (2026-11-30); see "As-built notes (M2-07)" in design.md. For tasks 1 to 29: after M1-07 merged (544ed85), the 21 `rules.*` messages went into the single
catalogue `apps/web/src/i18n/en.json`, M1-07's layout. `packages/rulepacks/test/messages.test.ts` reads that file.
