# Requirements Document

## Introduction

This spec covers ticket M2-06 (pillar P3, versioned rule packs, ADR 0009). It defines the rule pack schema, the check vocabulary, the per-message-version element map, the evaluator, the pack loader and the wording guard. A Rule_Pack is JSON data. The rule logic lives once in core, in the Vocabulary. Results say "checked against `<pack>@<version>`" and never state that a bank will accept or reject a file. Over-length values are findings and are never truncated. Real packs (M2-07, M2-08, M2-09), running packs over a payment file (M2-21) and the Kiro save hook (M3-05) are out of scope.

## Glossary

- **Rule_Pack**: A versioned JSON document that names its sources, effective date, message versions, allowed forms, charset and rules. Stored at `packages/rulepacks/packs/<id>/<version>.json`.
- **Pack_Schema**: The zod schema in `packages/rulepacks/schema.ts` that validates a Rule_Pack.
- **Pack_Loader**: The module in `packages/rulepacks/src/index.ts` that reads, validates and resolves Rule_Packs, and the `packs:check` command that runs it over every pack.
- **Vocabulary**: The fixed set of Checks implemented once in `packages/core/src/rules/vocabulary/`, one file per Check.
- **Check**: One named entry of the Vocabulary. Each Check has a message i18n key and params. Charsets are data with a source: `cbpr-plus`, `sepa-latin`, `swift-x`.
- **Rule**: An entry of a Rule_Pack that references one Check by name and supplies `id`, `params`, `parties`, an optional `when`, `severity`, `sourceRef` and `note`.
- **Severity**: One of `reject`, `strip` or `warn`.
- **Element_Map**: The per-message-version table in `packages/core/src/rules/element-map.ts` of allowed address elements and their maximum lengths for pain.001.001.03 (PostalAddress6), pain.001.001.09 (PostalAddress24) and pain.001.001.12 (PostalAddress27).
- **Placer**: The function `place(fields, version, form, pack)` that puts address values into elements and returns `{elements, findings}`.
- **Evaluator**: The function `evaluate(pack, version, party, address, context)` that returns Findings, together with `checkedAgainst(pack)`.
- **Finding**: A record `{ruleId, check, severity, messageKey, params, element?}`.
- **Context**: The evaluation input that carries service level, debtor country, creditor country, party role and currency.
- **Wording_Guard**: The test `packages/rulepacks/test/wording-guard.test.ts` that scans Rule_Pack and web i18n text for forbidden promise wording.
- **Hybrid_Form**: An address with `TwnNm` and `Ctry` mandatory, at most 2 `AdrLine`, and no content duplicated between `AdrLine` and the structured elements.
- **Test_Pack**: The Rule_Pack at `packages/rulepacks/packs/_test/0.0.1.json`, used only by tests.
- **CBPR_Generic_Pack**: The Rule_Pack `cbpr-plus-generic@1.0.0` at `packages/rulepacks/packs/cbpr-plus-generic/1.0.0.json`, built from public sources only. Bank packs extend it.
- **Pack_Fixture**: A synthetic address in `packages/rulepacks/packs/cbpr-plus-generic/fixtures/*.json` with fictional parties and the Findings expected for it.
- **Copied_Text_Guard**: The test `packages/rulepacks/test/no-copied-text.test.ts` that compares Rule notes with the evidence captures in `docs/evidence/*.txt`.
- **Party**: One of `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor`.

## Requirements

### Requirement 1: Rule pack schema

**User Story:** As a rule pack author, I want a schema that validates every pack, so that a pack with missing or malformed fields is rejected before it is used.

#### Acceptance Criteria

1. THE Pack_Schema SHALL require each Rule_Pack to carry `id`, `version` (semver), `title`, `sources`, `effective_from`, `messageVersions`, `charset` and `rules`.
2. THE Pack_Schema SHALL accept an optional `extends` field in the form `<id>@<version>`.
3. THE Pack_Schema SHALL require each entry of `sources` to carry `url`, `title`, `docVersion`, `retrieved` and `evidence`, where `evidence` points into `docs/evidence/`.
4. THE Pack_Schema SHALL accept `effective_from` only as an ISO date or the literal `not_set`.
5. THE Pack_Schema SHALL require each entry of `stated_dates` to carry `date`, `scope`, `sourceRef` and `status`, where `status` is `confirmed` or `predates_deferral`.
6. THE Pack_Schema SHALL define `messageVersions` with the keys `pain.001.001.03`, `pain.001.001.09` and `pain.001.001.12`, each carrying `forms` and `adrLineOverflow`.
7. THE Pack_Schema SHALL require each Rule to carry `id`, `check`, `params`, `parties`, `severity`, `sourceRef` and `note`, and SHALL accept an optional `when`.
8. THE Pack_Schema SHALL restrict `severity` to `reject`, `strip` or `warn`.
9. THE Pack_Schema SHALL restrict `charset` to an id defined in the Vocabulary.
10. THE Pack_Schema SHALL treat `note` as a one-line paraphrase written for this project, without copied guide text.

### Requirement 2: Check vocabulary

**User Story:** As a rule pack author, I want a fixed vocabulary of checks implemented once, so that banks differ in data and the rule logic is not duplicated.

#### Acceptance Criteria

1. THE Vocabulary SHALL implement the Checks `required-elements`, `forbidden-elements`, `max-adrline`, `min-adrline`, `adrline-length`, `no-duplication`, `max-length`, `charset`, `placeholder-value`, `country-in-town`, `town-is-postcode`, `address-in-name`, `country-code-valid` and `address-required-when`.
2. THE Vocabulary SHALL implement each Check as a pure function in its own file under `packages/core/src/rules/vocabulary/`.
3. THE Vocabulary SHALL give each Check a message i18n key and params.
4. THE Vocabulary SHALL provide an English message for each Check key in `apps/web/src/i18n/en.json` (the single catalogue M1-07 keeps; keys under `rules.*`).
5. THE Vocabulary SHALL define the charsets `cbpr-plus`, `sepa-latin` and `swift-x` as data, each with a source.
6. THE Vocabulary SHALL support `when` conditions on service level, cross-border (debtor country differs from creditor country), party role and currency.
7. WHEN a Check is given an address that satisfies it, THE Vocabulary SHALL return no Finding for that Check.
8. WHEN a Check is given an address that violates it, THE Vocabulary SHALL return a Finding for that Check.

### Requirement 3: Element map

**User Story:** As a pack author, I want a per-message-version element map, so that the system knows which element can hold a value in each pain.001 version.

#### Acceptance Criteria

1. THE Element_Map SHALL define, for pain.001.001.03, the elements of PostalAddress6 with these maximum lengths: `StrtNm` 70, `BldgNb` 16, `PstCd` 16, `TwnNm` 35, `CtrySubDvsn` 35, `Ctry` 2 and `AdrLine` 70 with up to 7 occurrences.
2. THE Element_Map SHALL omit `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` and `DstrctNm` for pain.001.001.03.
3. THE Element_Map SHALL define, for pain.001.001.09, the elements and maximum lengths of PostalAddress24 as listed in `.kiro/steering/iso20022-addresses.md`.
4. THE Element_Map SHALL define, for pain.001.001.12, the elements of PostalAddress27 including `CareOf` and `UnitNb`, with `CareOf` 140, `UnitNb` 16 and `StrtNm`, `BldgNm`, `TwnNm`, `TwnLctnNm` and `DstrctNm` 140, taken from `schemas/xsd/pain.001.001.12.xsd` (PostalAddress27).
5. THE Element_Map SHALL take every maximum length from the pinned XSDs in `schemas/xsd/` (pain.001.001.03, pain.001.001.09 and pain.001.001.12; complexTypes PostalAddress6, PostalAddress24 and PostalAddress27) and, for pain.001.001.09, from the table in `.kiro/steering/iso20022-addresses.md`.

### Requirement 4: Placement of values

**User Story:** As an AP clerk, I want each address value placed in an element that exists in the target version, so that no value is invented, moved silently or cut.

#### Acceptance Criteria

1. WHEN the Placer receives a value for an element that exists in the target message version and the value fits the element maximum, THE Placer SHALL output that value in that element unchanged.
2. WHEN the Placer receives a value for an element that the target message version lacks, the form is hybrid, the Rule_Pack sets `adrLineOverflow` for that version and the AdrLine limit holds, THE Placer SHALL place the value in an `AdrLine`.
3. IF the Placer receives a value for an element that the target message version lacks and the Rule_Pack does not allow overflow, THEN THE Placer SHALL return the Finding `element.unavailable_in_version` and SHALL leave the value out of the output.
4. IF the Placer receives a value for an element that the target message version lacks and the form is structured, THEN THE Placer SHALL return the Finding `element.unavailable_in_version`.
5. IF a value is longer than the maximum length of its element, THEN THE Placer SHALL return the Finding `length.exceeded` and SHALL output the value unshortened or not at all.
6. IF a value is not allowed in the requested form of the Rule_Pack, THEN THE Placer SHALL return the Finding `element.unavailable_in_form`.
7. IF placing a value would produce more than 2 `AdrLine` in Hybrid_Form, THEN THE Placer SHALL return the Finding `adrline.limit_exceeded`.
8. IF an `AdrLine` would repeat the value of a structured element in Hybrid_Form, THEN THE Placer SHALL return the Finding `adrline.duplicates_structured`.
9. THE Placer SHALL keep `TwnNm` and `Ctry` in the structured elements of Hybrid_Form.
10. FOR ALL values and Rule_Packs, THE Placer SHALL output no value longer than the maximum length of its element and SHALL output no value shorter than its input (P-RULE-3).
11. FOR ALL addresses placed for pain.001.001.03, THE Placer SHALL output none of `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` and `DstrctNm` (P-RULE-4).
12. FOR ALL addresses placed in Hybrid_Form, THE Placer SHALL output at most 2 `AdrLine` and SHALL repeat no structured value in an `AdrLine` (P-RULE-5).

### Requirement 5: Evaluation and findings

**User Story:** As a reviewer, I want findings that name the rule and check behind them, so that every result is traceable and repeatable.

#### Acceptance Criteria

1. WHEN the Evaluator receives a Rule_Pack, a message version, a party, an address and a Context, THE Evaluator SHALL return the Findings of every Rule that applies to that party and whose `when` holds.
2. THE Evaluator SHALL return each Finding with `ruleId`, `check`, `severity`, `messageKey` and `params`, and with `element` where the Finding concerns one element.
3. FOR ALL Rule_Packs, message versions, parties, addresses and Contexts, THE Evaluator SHALL return the same Findings in the same order on every call (P-RULE-1).
4. FOR ALL Findings returned by the Evaluator, THE Finding SHALL name a Rule present in the Rule_Pack or in an inherited Rule_Pack, and a Check in the Vocabulary (P-RULE-2).
5. WHEN a Rule_Pack has `extends`, THE Evaluator SHALL apply the Rules of the inherited Rule_Pack together with the Rules of the extending Rule_Pack.
6. WHEN a Rule using the `max-length` Check meets a value longer than the element maximum for the message version, THE Evaluator SHALL return a Finding for that Rule and SHALL leave the value unshortened.
7. WHEN `checkedAgainst(pack)` is called, THE Evaluator SHALL return `{key: "rules.checked_against", params: {pack, version}}`.

### Requirement 6: Pack loading and validation

**User Story:** As a maintainer, I want the loader to reject malformed packs with distinct errors, so that a faulty pack never reaches evaluation.

#### Acceptance Criteria

1. WHEN the Pack_Loader loads a Rule_Pack, THE Pack_Loader SHALL read `packages/rulepacks/packs/<id>/<version>.json`, validate it with the Pack_Schema and resolve `extends`.
2. IF the file for a requested pack id and version does not exist, THEN THE Pack_Loader SHALL fail with the error code `pack.not_found`.
3. IF a Rule_Pack fails Pack_Schema validation, THEN THE Pack_Loader SHALL fail with the error code `pack.schema_invalid`.
4. IF a Rule names a check that is not in the Vocabulary, THEN THE Pack_Loader SHALL fail with the error code `pack.unknown_check`.
5. IF a Rule has `params` that its Check does not accept, THEN THE Pack_Loader SHALL fail with the error code `pack.params_invalid`.
6. IF a Rule_Pack has no `sources`, THEN THE Pack_Loader SHALL fail with the error code `pack.sources_missing`.
7. IF a Rule has no `sourceRef`, THEN THE Pack_Loader SHALL fail with the error code `pack.rule_source_missing`.
8. IF the `sourceRef` of a Rule does not resolve to an entry of `sources`, THEN THE Pack_Loader SHALL fail with the error code `pack.rule_source_unresolved`.
9. IF `effective_from` is neither an ISO date nor `not_set`, THEN THE Pack_Loader SHALL fail with the error code `pack.effective_from_invalid`.
10. IF an entry of `stated_dates` has no `status`, THEN THE Pack_Loader SHALL fail with the error code `pack.stated_date_status_missing`.
11. IF the `extends` chain of a Rule_Pack forms a cycle, THEN THE Pack_Loader SHALL fail with the error code `pack.extends_cycle`.
12. THE Pack_Loader SHALL use a distinct error code for each failure in criteria 2 to 11.
13. WHEN `npm run packs:check -w packages/rulepacks` runs, THE Pack_Loader SHALL validate every Rule_Pack under `packages/rulepacks/packs/` and SHALL exit with code 0 when all of them are valid.
14. IF any Rule_Pack under `packages/rulepacks/packs/` is invalid, THEN THE Pack_Loader SHALL exit `packs:check` with a non-zero code and report the error code.
15. THE Test_Pack SHALL exist at `packages/rulepacks/packs/_test/0.0.1.json` and SHALL be valid under the Pack_Schema.

### Requirement 7: Wording guard

**User Story:** As the product owner, I want a guard against wording that promises a bank outcome, so that no pack or UI text says a bank will accept or reject a file.

#### Acceptance Criteria

1. WHEN the Wording_Guard runs, THE Wording_Guard SHALL scan `packages/rulepacks/packs/**` and `apps/web/src/i18n/**` for the phrases "will be accepted", "will accept", "will reject", "will be rejected" and "guaranteed".
2. IF any scanned file contains one of the phrases, THEN THE Wording_Guard SHALL fail and name the file and the phrase.
3. WHEN the Wording_Guard runs over scanned files that contain none of the phrases, THE Wording_Guard SHALL pass.
4. WHEN a fixture string "the bank will accept" is added to a scanned file, THE Wording_Guard SHALL fail.

### Requirement 8: Property and unit test coverage

**User Story:** As a maintainer, I want the invariants of the rule packs proven by property tests, so that regressions are caught.

#### Acceptance Criteria

1. THE Rule_Packs test suite SHALL test P-RULE-1 to P-RULE-5 as fast-check properties over generated addresses, Contexts and the Test_Pack, each with at least 500 runs.
2. THE Rule_Packs test suite SHALL have, for each Check of the Vocabulary, a unit test with a passing case and a failing case.
3. THE Rule_Packs test suite SHALL have a unit test that places a `DstrctNm` value for pain.001.001.03 in Hybrid_Form with overflow allowed and expects the value in an `AdrLine`.
4. THE Rule_Packs test suite SHALL have a unit test that places a `DstrctNm` value for pain.001.001.03 with overflow not allowed, and a unit test that places it in structured form, and expects `element.unavailable_in_version` in both.
5. THE Rule_Packs test suite SHALL have one loader test for each error code in R6.2 to R6.11.

### Requirement 9: Spec records

**User Story:** As a reviewer, I want the spec and its log entry in place, so that the ticket is traceable to Kiro work.

#### Acceptance Criteria

1. THE Rule_Packs spec SHALL exist at `.kiro/specs/rule-packs/` with `requirements.md`, `design.md` and `tasks.md`.
2. THE Rule_Packs `design.md` SHALL name the properties P-RULE-1 to P-RULE-5.
3. THE Rule_Packs spec SHALL have an entry in `docs/kiro-usage.md`.

## CBPR+ generic pack

### Requirement 10: CBPR+ generic pack (cbpr-plus-generic@1.0.0)

**User Story:** As a rule pack author, I want a base pack built from public sources, so that every bank pack can extend it and every finding traces to a named source.

#### Acceptance Criteria

1. THE CBPR_Generic_Pack SHALL carry the sources `pmpg-hybrid-grace-period-guide` (Dec 2025), `epc153-22-v2-1-addresses` (v2.1), `betaalvereniging-structured-address`, `finance-finland-payments-guide-2025` (2025), `geonames-postal-codes`, `clearstream-cbpr-camt052-usage-guideline` and `bofa-camt052-reference-guide`, each with `url`, `docVersion`, `retrieved` and its entry in `docs/evidence/sources.json`.
2. THE CBPR_Generic_Pack SHALL define `messageVersions` for `pain.001.001.03`, `pain.001.001.09` and `pain.001.001.12`, each with the forms `structured` and `hybrid`.
3. THE CBPR_Generic_Pack SHALL apply each Rule to the Parties `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor`.
4. WHEN the form is structured, THE CBPR_Generic_Pack SHALL apply the Rule `structured-town-country` (check `required-elements`, params `[TwnNm, Ctry]`, severity `reject`) and the Finding SHALL cite `epc153-22-v2-1-addresses#4`. [epc153-22-v2-1-addresses#4]
5. WHEN the form is structured, THE CBPR_Generic_Pack SHALL apply the Rule `structured-no-adrline` (check `forbidden-elements`, params `[AdrLine]`, severity `reject`). [epc153-22-v2-1-addresses#4]
6. WHEN the form is hybrid, THE CBPR_Generic_Pack SHALL apply the Rule `hybrid-town-country` (check `required-elements`, params `[TwnNm, Ctry]`, severity `reject`). [pmpg-hybrid-grace-period-guide#2]
7. WHEN the form is hybrid, THE CBPR_Generic_Pack SHALL apply the Rule `hybrid-max-two-lines` (check `max-adrline`, params `2`, severity `reject`). [pmpg-hybrid-grace-period-guide#2]
8. WHEN the form is hybrid, THE CBPR_Generic_Pack SHALL apply the Rule `hybrid-line-length` (check `adrline-length`, params `70`, severity `reject`). [pmpg-hybrid-grace-period-guide#2]
9. WHEN the form is hybrid, THE CBPR_Generic_Pack SHALL apply the Rule `no-duplication` (check `no-duplication`, severity `reject`) so that no structured value is repeated in an `AdrLine`. [epc153-22-v2-1-addresses#5]
10. WHEN the form is unstructured, THE CBPR_Generic_Pack SHALL apply the Rule `unstructured-max-three-lines` (check `max-adrline`, params `3`, severity `warn`). [pmpg-hybrid-grace-period-guide#3]
11. WHEN the form is unstructured, THE CBPR_Generic_Pack SHALL apply the Rule `unstructured-line-length` (check `adrline-length`, params `35`, severity `warn`). [pmpg-hybrid-grace-period-guide#3]
12. THE CBPR_Generic_Pack SHALL apply to any form the Rule `placeholder-value` (check `placeholder-value`, params `[N/A, NA, NOTPROVIDED, UNKNOWN, -, ., 999077]`, severity `warn`). [pmpg-hybrid-grace-period-guide#2]
13. THE CBPR_Generic_Pack SHALL treat `999077` as a placeholder value inside the Rule `placeholder-value` (R10.12), because the GeoNames record for Hong Kong holds `999077` although Hong Kong has no postcodes (`docs/evidence/datasets.md` section 5); the Rule's `note` names that source. [geonames-postal-codes] (As built: merged into `placeholder-value`, see design.md.)
14. THE CBPR_Generic_Pack SHALL apply to any form the Rule `country-in-town` (check `country-in-town`, params with English country names, severity `warn`). [pmpg-hybrid-grace-period-guide#2]
15. THE CBPR_Generic_Pack SHALL apply to any form the Rule `town-is-postcode` (check `town-is-postcode`, params `compareWith [PstCd, StrtNm]`, severity `warn`). [pmpg-hybrid-grace-period-guide#3]
16. THE CBPR_Generic_Pack SHALL apply to any form the Rule `address-in-name` (check `address-in-name`, params `elements [StrtNm, PstCd]`, severity `warn`). [pmpg-hybrid-grace-period-guide#3]
17. THE CBPR_Generic_Pack SHALL apply to any form the Rule `country-code-valid` (check `country-code-valid`, severity `reject`). [betaalvereniging-structured-address]
18. THE CBPR_Generic_Pack SHALL apply to any form the Rule `charset` (check `charset`, params `cbpr-plus`, severity `reject`). [clearstream-cbpr-camt052-usage-guideline]
19. THE CBPR_Generic_Pack SHALL set the severity of each Rule from the wording of its source, with `reject` for a requirement the source states as mandatory or not allowed and `warn` for a "do not" practice recommendation, and SHALL state the reason in the `note` of the Rule.
20. THE CBPR_Generic_Pack SHALL set `effective_from` to `not_set`.
21. THE CBPR_Generic_Pack SHALL present no date as the Swift cutover, because Swift deferred the removal of unstructured addresses on 27 Aug 2026 and has not set a new date.
22. THE CBPR_Generic_Pack SHALL write each `note` as a paraphrase of one line, with no sentence copied from a source.
23. THE CBPR_Generic_Pack SHALL provide, for each Rule and each message version and form where the Rule applies, one Pack_Fixture that passes and one Pack_Fixture that fails, with fictional parties.
24. FOR ALL Rules of the CBPR_Generic_Pack, evaluating the pack over its Pack_Fixtures SHALL return exactly the expected Findings, with no missing and no extra Finding, and the Rule SHALL have at least one passing and one failing Pack_Fixture (P-PACK-1).
25. WHEN a Rule_Pack extends the CBPR_Generic_Pack, THE Evaluator SHALL return the Findings of the CBPR_Generic_Pack, minus the Rules the extending Rule_Pack overrides, plus the Findings of the Rules of the extending Rule_Pack (P-PACK-2).
26. WHEN the Copied_Text_Guard runs, THE Copied_Text_Guard SHALL read the evidence captures `docs/evidence/*.txt` and SHALL pass only when no `note` of 12 or more words matches text in them.
27. IF a `note` of 12 or more words matches text in a capture of `docs/evidence/*.txt`, THEN THE Copied_Text_Guard SHALL fail and name the Rule and the capture file.
28. THE Copied_Text_Guard SHALL read the captures from the local checkout and SHALL leave them uncommitted.
29. WHEN the Evaluator returns Findings for the CBPR_Generic_Pack, THE Evaluator SHALL label them "checked against cbpr-plus-generic@1.0.0".
