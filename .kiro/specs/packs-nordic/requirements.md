# Requirements Document

## Introduction

This spec covers ticket M2-08: four bank Rule_Packs for Nordea, Danske Bank, Handelsbanken and SEB (ADR 0009). Each pack extends `cbpr-plus-generic@1.0.0` and holds only the differences from it. The packs are data. The rule logic stays in `packages/core`, with four small additions to the vocabulary (Requirement 1).

Results are always worded "checked against `<pack>@<version>`". A pack states what 4x35 checks, not what a bank does with a file. Swift deferred the removal of unstructured addresses on 27 Aug 2026 and has not set a new date, so no pack presents a cutover date as set. Guide text is never copied: every rule `note` is a paraphrase and cites a source id and section.

Not encoded, because the ticket does not scope them: the Nordea MIG conditions for SEPA, Request for Transfer and Swedish domestic payments; SEPA Direct Debit (pain.008); the optional payment types of Handelsbanken (SEPA from LU or NL including salary and instant, local SE, local NO, BACS, CHAPS); Bank of Ireland, Standard Chartered, BNY and Wells Fargo; continental banks (M2-09).

## Glossary

- **Nordic_Packs**: The four Rule_Packs `nordea@1.0.0`, `danske@1.0.0`, `handelsbanken@1.0.0` and `seb@1.0.0`.
- **Nordea_Pack**: The Rule_Pack `nordea@1.0.0`.
- **Danske_Pack**: The Rule_Pack `danske@1.0.0`.
- **Handelsbanken_Pack**: The Rule_Pack `handelsbanken@1.0.0`.
- **SEB_Pack**: The Rule_Pack `seb@1.0.0`.
- **Generic_Pack**: The Rule_Pack `cbpr-plus-generic@1.0.0` that every Nordic_Pack extends.
- **Rule_Pack**: A versioned JSON file in `packages/rulepacks/packs/<id>/<version>.json` that holds sources, dates, message versions, a charset and rules from the fixed vocabulary.
- **Pack_Schema**: The zod schema in `packages/rulepacks/schema.ts` that validates a Rule_Pack.
- **Pack_Loader**: The loader in `packages/rulepacks/src/index.ts` that validates a Rule_Pack, resolves `extends` and returns an evaluable pack.
- **Evaluator**: The pure function `evaluate` in `packages/core/src/rules/evaluate.ts`.
- **Vocabulary**: The fixed set of Checks in `packages/core/src/rules/vocabulary/`.
- **Check**: One entry of the Vocabulary, such as `required-elements`, `min-adrline` or `address-required-when`.
- **Rule**: One entry of a Rule_Pack `rules` array, with an `id`, a Check, params, parties, an optional `when`, a severity, a `sourceRef` and a `note`.
- **Override**: A Rule in an extending pack that reuses the `id` of an inherited Rule and replaces it in place.
- **Condition**: The `when` object of a Rule. The Rule applies only when every key present holds.
- **Payment_Context**: The values the Evaluator reads for one party: address form, service level, debtor country, creditor country, party role and currency.
- **Fixture_Case**: One synthetic case in `packages/rulepacks/packs/<id>/fixtures/*.json`, with fictional parties and addresses and the exact rule ids it is expected to yield.
- **Fixture_Helper**: `checkPackFixtures` in `packages/rulepacks/test/helpers/pack-fixtures.ts`.
- **Inheritance_Helper**: `checkInheritance` in `packages/rulepacks/test/helpers/inheritance.ts`.
- **Wording_Guard**: The test in `packages/rulepacks/test/wording-guard.test.ts` that rejects phrases promising acceptance or rejection by a bank.
- **Copied_Text_Guard**: The test in `packages/rulepacks/test/no-copied-text.test.ts` that rejects a rule `note` sharing a 12-word window with a captured guide.
- **Packs_Check**: The command `npm run packs:check -w packages/rulepacks`.
- **Stated_Date**: An entry of `stated_dates` in a Rule_Pack, with a date, a scope, a `sourceRef` and a status.
- **Deferral_Date**: 2026-08-27, the day Swift deferred the removal of unstructured addresses.
- **Spec_Record**: The row in `docs/kiro-usage.md` that logs this spec.
- **Sources_File**: `docs/evidence/sources.json`, which lists every source and its evidence.
- **Source_Ids**: `nordea-mig-pain001-09` (MIG pain.001.001.09 v1.4, 2026-09-16), `nordea-mig-pain001-09-version-description` (MIG v1.1), `danske-postal-address`, `handelsbanken-address-file-payments` and `seb-discontinuation-unstructured`, all in the Sources_File.

## Requirements

### Requirement 1: Vocabulary additions

**User Story:** As a pack author, I want a few more conditions and one more parameter in the fixed vocabulary, so that the four bank packs can be written as data without new code per bank.

#### Acceptance Criteria

1. THE Pack_Schema SHALL accept `when.debtorCountry` and `when.creditorCountry`, each a non-empty array of ISO 3166-1 alpha-2 codes.
2. WHEN a Rule has `when.debtorCountry` or `when.creditorCountry`, THE Evaluator SHALL apply the Rule only if the Payment_Context states that country and the country is in the list.
3. IF the Payment_Context does not state the country that a Rule's `when.debtorCountry` or `when.creditorCountry` names, THEN THE Evaluator SHALL not apply the Rule.
4. THE Pack_Schema SHALL accept `when.notServiceLevel`, a non-empty array of service level codes.
5. WHEN a Rule has `when.notServiceLevel`, THE Evaluator SHALL apply the Rule unless the Payment_Context service level is in the list.
6. IF the Payment_Context does not state a service level, THEN THE Evaluator SHALL apply a Rule that has `when.notServiceLevel`.
7. THE `required-elements` Check SHALL accept an optional boolean param `ifAddressPresent`, with the default `false`.
8. WHEN `ifAddressPresent` is `true` and the address has no non-blank structured element and no non-blank `AdrLine` entry, THE `required-elements` Check SHALL return no violation.
9. WHEN `ifAddressPresent` is `false` or absent, THE `required-elements` Check SHALL return the same violations as before this ticket.
10. THE Pack_Schema SHALL accept a Stated_Date `date` in the form `YYYY-MM-DD` or `YYYY-MM`.
11. THE Nordic_Packs SHALL use the month form only where the source names a month and no day.
12. THE Evaluator SHALL return the same Findings as before this ticket for every Rule of `cbpr-plus-generic@1.0.0`, `_test@0.0.1` and `_test-child@0.0.1`.

### Requirement 2: Common shape of the Nordic packs

**User Story:** As a payer, I want every bank pack to inherit the generic rules and add only its differences, so that I can see what a bank adds on top of CBPR+.

#### Acceptance Criteria

1. THE Pack_Loader SHALL load each Nordic_Pack with `extends` equal to `cbpr-plus-generic@1.0.0`.
2. THE Nordic_Packs SHALL each declare the charset `cbpr-plus`.
3. THE Nordic_Packs SHALL each declare `effective_from` equal to `not_set`.
4. THE Nordic_Packs SHALL each declare the forms `structured` and `hybrid` with `adrLineOverflow` equal to `true` for every message version they declare.
5. THE Nordic_Packs SHALL list the parties `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor` on a Rule unless the Rule's requirement names a party.
6. WHEN a Nordic_Pack Rule replaces an inherited Rule, THE Rule SHALL reuse the `id` of the inherited Rule.
7. THE Nordic_Packs SHALL contain only Rules that differ from the Generic_Pack, or Overrides of its Rules.
8. THE Nordic_Packs SHALL give each Rule a `note` that is a one-line paraphrase in our own words.
9. THE Nordic_Packs SHALL give each Rule a `sourceRef` of the form `<source id>` or `<source id>#<locator>` that names a source of the pack.

### Requirement 3: Nordea pack message versions and sources

**User Story:** As a payer who sends pain.001.001.09 files to Nordea, I want the pack tied to the published guide and its version description, so that I can see which document each check comes from.

#### Acceptance Criteria

1. THE Nordea_Pack SHALL declare the message version `pain.001.001.09` only.
2. THE Nordea_Pack SHALL list the sources `nordea-mig-pain001-09` (MIG pain.001.001.09 v1.4, dated 2026-09-16) and `nordea-mig-pain001-09-version-description` (MIG v1.1), each with `url`, `docVersion`, `retrieved` and an `evidence` path that exists.
3. THE Nordea_Pack SHALL carry exactly one Stated_Date, with `date` 2026-11, the scope "planned end of fully unstructured addresses for cross-border and SEPA payments", the `sourceRef` `nordea-mig-pain001-09-version-description#2.3` and the status `predates_deferral`.

### Requirement 4: Nordea ultimate parties cross-border

**User Story:** As a payer, I want a finding when an ultimate party has an unstructured address on a cross-border payment, so that I fix it before I send the file.

#### Acceptance Criteria

1. THE Nordea_Pack SHALL contain the Rule `ultimate-unstructured-cross-border` with the Check `required-elements`, the params `elements` equal to `["TwnNm", "Ctry"]`, the parties `ultimate_debtor` and `ultimate_creditor`, the Condition `form` equal to `["unstructured"]` and `crossBorder` equal to `true`, the severity `reject` and the `sourceRef` `nordea-mig-pain001-09-version-description#2.3`.
2. WHEN the Payment_Context is cross-border and the ultimate creditor address is unstructured without town or country, THE Evaluator SHALL return a Finding with severity `reject` for the Rule `ultimate-unstructured-cross-border`.
3. WHEN the Payment_Context is domestic and the ultimate creditor address is the same unstructured address, THE Evaluator SHALL return no Finding for the Rule `ultimate-unstructured-cross-border`.

### Requirement 5: Nordea creditor address

**User Story:** As a payer, I want the creditor address checked for the elements the MIG marks as needed, so that missing town or country shows up in the pre-flight.

#### Acceptance Criteria

1. THE Nordea_Pack SHALL contain the Rule `creditor-unstructured-cross-border` with the Check `required-elements`, the params `elements` equal to `["TwnNm", "Ctry"]`, the party `creditor`, the Condition `form` equal to `["unstructured"]` and `crossBorder` equal to `true`, the severity `reject` and the `sourceRef` `nordea-mig-pain001-09#Cdtr/PstlAdr`.
2. THE Nordea_Pack SHALL contain the Rule `creditor-town-cross-border` with the Check `required-elements`, the params `elements` equal to `["TwnNm"]`, the party `creditor`, the Condition `crossBorder` equal to `true`, the severity `reject` and the `sourceRef` `nordea-mig-pain001-09#Cdtr/PstlAdr/TwnNm`.
3. THE `note` of the Rule `creditor-town-cross-border` SHALL state that `TwnNm` is conditional, required for international payments, as paraphrased from section 3 of `nordea-mig-pain001-09-version-description`.
4. THE Nordea_Pack SHALL contain the Rule `creditor-country-required` with the Check `required-elements`, the params `elements` equal to `["Ctry"]`, the party `creditor`, the severity `reject` and the `sourceRef` `nordea-mig-pain001-09#Cdtr/PstlAdr/Ctry`.

### Requirement 6: Danske pack message versions, dates and sources

**User Story:** As a payer who sends pain.001 files to Danske Bank, I want the pack to record the per-market dates the bank states, so that I see them with their scope and status and not as a cutover date.

#### Acceptance Criteria

1. THE Danske_Pack SHALL declare the message version `pain.001.001.03` only.
2. THE Danske_Pack SHALL list the source `danske-postal-address` (page "Payments: changes to postal address requirements", last updated 17 November 2026) with `url`, `docVersion`, `retrieved` and an `evidence` path that exists.
3. THE Danske_Pack SHALL carry the Stated_Dates 2026-10-05 for Taiwan (FISC), 2026-11-14 for Korea (BOK-Wire+), 2026-11-14 for the Philippines (PhilPaSSplus) and 2027-02 for Malaysia (RENTAS).
4. THE Danske_Pack SHALL give each of those Stated_Dates the status `confirmed`, the `sourceRef` `danske-postal-address#current-status` and a scope that states that the market ends support for fully unstructured addresses.

### Requirement 7: Danske non-SEPA address rules

**User Story:** As a payer, I want the Danske structured and hybrid rules checked on non-SEPA payments, so that I see them with severity `reject`.

#### Acceptance Criteria

1. THE Danske_Pack SHALL contain Overrides of the Generic_Pack Rules `structured-town-country`, `structured-no-adrline`, `hybrid-town-country`, `hybrid-max-two-lines` and `no-duplication`, each with the same Check, params and `form` Condition as the inherited Rule, the added Condition `notServiceLevel` equal to `["SEPA"]`, the severity `reject` and the `sourceRef` `danske-postal-address#faq-structured-hybrid`.
2. THE Override of `structured-town-country` SHALL set the param `ifAddressPresent` to `true`.
3. THE Override of `hybrid-max-two-lines` SHALL set the param `max` to 2.
4. THE Danske_Pack SHALL contain the Rule `hybrid-min-adrline` with the Check `min-adrline`, the param `min` equal to 1, the Condition `form` equal to `["hybrid"]` and `notServiceLevel` equal to `["SEPA"]`, the severity `reject` and the `sourceRef` `danske-postal-address#faq-structured-hybrid`.
5. WHEN a Danske hybrid address has no `AdrLine` entry and the service level is not SEPA, THE Evaluator SHALL return a Finding for the Rule `hybrid-min-adrline`.

### Requirement 8: Danske SEPA address rules

**User Story:** As a payer, I want a SEPA address that the page treats as non-compliant to show as `strip`, so that I can tell it from a `reject`.

#### Acceptance Criteria

1. THE Danske_Pack SHALL contain the Rules `sepa-structured-town-country`, `sepa-structured-no-adrline`, `sepa-hybrid-town-country`, `sepa-hybrid-max-two-lines`, `sepa-no-duplication` and `sepa-hybrid-min-adrline`, each with the same Check, params and `form` Condition as the corresponding non-SEPA Rule of Requirement 7 and the Condition `serviceLevel` equal to `["SEPA"]`.
2. THE Rule `sepa-structured-town-country` SHALL set the param `ifAddressPresent` to `true`.
3. THE Danske_Pack SHALL give each Rule of criterion 1 the severity `strip`.
4. THE Danske_Pack SHALL give each Rule of criterion 1 the `sourceRef` `danske-postal-address#sepa-payments`, except `sepa-hybrid-min-adrline`, which SHALL have the `sourceRef` `danske-postal-address#faq-structured-hybrid`.
5. THE Danske_Pack SHALL contain the Rule `sepa-unstructured` with the Check `required-elements`, the params `elements` equal to `["TwnNm", "Ctry"]`, the Condition `form` equal to `["unstructured"]` and `serviceLevel` equal to `["SEPA"]`, the severity `strip` and the `sourceRef` `danske-postal-address#sepa-payments`.
6. WHEN the service level is SEPA and the creditor address is non-compliant under a Rule of this requirement, THE Evaluator SHALL return a Finding with severity `strip` and no Finding with severity `reject` for that Rule.

### Requirement 9: Danske beneficiary address by country

**User Story:** As a payer, I want a finding when a creditor in a listed country has no address, so that I add it before I send the file.

#### Acceptance Criteria

1. THE Danske_Pack SHALL contain the Rule `beneficiary-address-required` with the Check `address-required-when`, the party `creditor`, the Condition `creditorCountry` equal to `["AE", "AU", "BH", "BW", "CA", "CN", "EG", "IN", "JO", "LB", "MK", "PH", "PK", "RS", "SA", "SB", "XK"]`, the severity `reject` and the `sourceRef` `danske-postal-address#faq-mandatory-countries`.
2. WHEN the creditor country is in that list and the creditor address has no non-blank element, THE Evaluator SHALL return a Finding for the Rule `beneficiary-address-required`.
3. WHEN the creditor country is not in that list, THE Evaluator SHALL return no Finding for the Rule `beneficiary-address-required`.

### Requirement 10: Handelsbanken pack and address formats

**User Story:** As a payer who sends file-based payments to Handelsbanken, I want the address rule per payment type and no invented end date, so that the result matches the document.

#### Acceptance Criteria

1. THE Handelsbanken_Pack SHALL declare the message versions `pain.001.001.03` and `pain.001.001.09`.
2. THE Handelsbanken_Pack SHALL list the source `handelsbanken-address-file-payments` (document "Changes to Address Information for File-Based Payments", September 2026) with `url`, `docVersion`, `retrieved` and an `evidence` path that exists.
3. THE Handelsbanken_Pack SHALL carry no Stated_Date, because the document gives the end date of unstructured addresses as to be decided for every payment type.
4. THE Handelsbanken_Pack SHALL contain an Override of `structured-town-country` with the param `ifAddressPresent` equal to `true`, the severity `reject` and the `sourceRef` `handelsbanken-address-file-payments#address-requirements`.
5. THE Handelsbanken_Pack SHALL contain the Rule `unstructured-town-country` with the Check `required-elements`, the params `elements` equal to `["TwnNm", "Ctry"]`, the Condition `form` equal to `["unstructured"]`, the severity `warn` and the `sourceRef` `handelsbanken-address-file-payments#address-formats`.

### Requirement 11: Handelsbanken address by payment type

**User Story:** As a payer, I want the mandatory-address payment types checked, so that a missing creditor address shows up for the types where the document makes it mandatory.

#### Acceptance Criteria

1. THE Handelsbanken_Pack SHALL contain the Rule `address-required-cross-border` with the Check `address-required-when`, the party `creditor`, the Condition `crossBorder` equal to `true` and `notServiceLevel` equal to `["SEPA"]`, the severity `reject` and the `sourceRef` `handelsbanken-address-file-payments#address-requirements`.
2. THE Handelsbanken_Pack SHALL contain the Rule `address-required-sepa-se-no-gb` with the Check `address-required-when`, the party `creditor`, the Condition `serviceLevel` equal to `["SEPA"]` and `debtorCountry` equal to `["SE", "NO", "GB"]`, the severity `reject` and the `sourceRef` `handelsbanken-address-file-payments#address-requirements`.
3. THE Handelsbanken_Pack SHALL contain the Rule `address-required-us-domestic` with the Check `address-required-when`, the party `creditor`, the Condition `crossBorder` equal to `false` and `debtorCountry` equal to `["US"]`, the severity `reject` and the `sourceRef` `handelsbanken-address-file-payments#address-requirements`.
4. THE Handelsbanken_Pack SHALL contain no `address-required-when` Rule for the optional payment types: SEPA from LU or NL, local SE, local NO, BACS and CHAPS.
5. THE Handelsbanken_Pack SHALL express each payment type only through the Conditions `serviceLevel`, `notServiceLevel`, `crossBorder`, `debtorCountry` and `creditorCountry`, with no separate payment-type field.

### Requirement 12: SEB pack

**User Story:** As a payer who sends files to SEB, I want the minimum address elements checked for every party and the unstructured form kept as a warning, so that the result matches the page.

#### Acceptance Criteria

1. THE SEB_Pack SHALL declare the message versions `pain.001.001.03` and `pain.001.001.09`.
2. THE SEB_Pack SHALL list the source `seb-discontinuation-unstructured` (page "Discontinuation of unstructured addresses") with `url`, `docVersion`, `retrieved` and an `evidence` path that exists.
3. THE SEB_Pack SHALL carry no Stated_Date, and SHALL state no market date.
4. THE SEB_Pack SHALL contain an Override of `structured-town-country` with the param `ifAddressPresent` equal to `true`, the severity `reject` and the `sourceRef` `seb-discontinuation-unstructured#faq`.
5. THE SEB_Pack SHALL contain the Rule `unstructured-town-country` with the Check `required-elements`, the params `elements` equal to `["TwnNm", "Ctry"]`, the Condition `form` equal to `["unstructured"]`, the severity `warn` and the `sourceRef` `seb-discontinuation-unstructured#update-vendor-data`.
6. THE SEB_Pack SHALL contain an Override of `unstructured-max-three-lines` with the param `max` equal to 7, the Condition `form` equal to `["unstructured"]`, the severity `warn` and the `sourceRef` `seb-discontinuation-unstructured#pain001-address-lines`.

### Requirement 13: Dates and wording

**User Story:** As a reviewer, I want no pack to present a cutover date as set, so that the product never claims a date that Swift has not set.

#### Acceptance Criteria

1. THE Nordic_Packs SHALL contain no `effective_from` date.
2. FOR ALL Stated_Dates in any Rule_Pack under `packages/rulepacks/packs/`, a Stated_Date with a date before 2026-08-27 SHALL have the status `predates_deferral`.
3. THE test for criterion 2 SHALL scan every pack under `packs/`, so that later packs inherit it.
4. THE Nordic_Packs SHALL present no `title`, `note` or source title that states a date as the Swift cutover.
5. WHEN the checks of a Nordic_Pack are reported, THE Evaluator label SHALL read "checked against `<pack>@<version>`" and SHALL not state that a bank accepts or rejects a file.
6. THE Wording_Guard SHALL pass for the four Nordic_Packs.
7. THE Copied_Text_Guard SHALL pass for the four Nordic_Packs.

### Requirement 14: Sources and Packs_Check

**User Story:** As a reviewer, I want every rule traced to a dated public source with evidence, so that I can check it.

#### Acceptance Criteria

1. WHEN Packs_Check runs, THE Pack_Loader SHALL load the four Nordic_Packs without a PackError.
2. THE Pack_Loader SHALL resolve every Rule `sourceRef` and every Stated_Date `sourceRef` of the Nordic_Packs to a source of the pack or of the Generic_Pack.
3. THE Nordic_Packs SHALL give every source a `url`, a `docVersion`, a `retrieved` date and an `evidence` path that names an existing file under `docs/evidence/`.
4. THE Sources_File SHALL list every Source_Id that a Nordic_Pack cites.
5. IF a `sourceRef` does not resolve, THEN THE Pack_Loader SHALL fail Packs_Check with the code `pack.rule_source_unresolved`.

### Requirement 15: Fixtures and P-PACK-1

**User Story:** As a pack author, I want a passing and a failing fixture for every rule a pack adds or overrides, so that each rule is shown to do what its note says.

#### Acceptance Criteria

1. THE Nordic_Packs SHALL each have fixtures in `packages/rulepacks/packs/<id>/fixtures/*.json`, with synthetic data and fictional parties.
2. THE fixtures of each Nordic_Pack SHALL contain at least one passing and one failing Fixture_Case for every Rule that the pack adds or overrides, for every message version and form that the Rule applies to.
3. FOR ALL Fixture_Cases of each Nordic_Pack, THE Fixture_Helper SHALL find that evaluating the resolved pack on each listed version yields exactly the rule ids in `expect`, with no missing and no extra id (P-PACK-1).
4. WHEN a Nordic_Pack Rule has no passing or no failing case for a version and form, THE Fixture_Helper SHALL report a coverage gap that names the Rule, the version and the form.
5. THE test of each Nordic_Pack SHALL run the Fixture_Helper with `cover` equal to `own`, so that each Nordic_Pack covers only its own Rules and the Rules of the Generic_Pack stay covered by the Generic_Pack's fixtures.
6. THE tests `packages/rulepacks/test/{nordea,danske,handelsbanken,seb}.test.ts` SHALL reuse `test/helpers/pack-fixtures.ts`, `test/helpers/inheritance.ts` and the Copied_Text_Guard.
7. THE test of each Nordic_Pack SHALL print the label built from `checkedAgainst(pack)`, never typed by hand.
8. THE fixture arbitraries SHALL draw context countries from a set that includes SE, NO, GB, LU, CN and RS.
9. WHEN an `applies` function that ignores `notServiceLevel` replaces the real one, THE Danske SEPA fixtures SHALL fail, and the task that adds P-PACK-1 SHALL record the counterexample and seed.
10. THE Danske fixtures SHALL include a SEPA creditor with a non-compliant address that yields `strip` and no `reject`, and a hybrid address without `AdrLine` on a non-SEPA payment that yields `hybrid-min-adrline`.
11. THE Nordea fixtures SHALL include a cross-border payment with an unstructured ultimate creditor that yields `reject` for `ultimate-unstructured-cross-border`, and the same party on a domestic payment that yields none.

### Requirement 16: P-PACK-2 exact inheritance

**User Story:** As a pack author, I want proof that each bank pack adds and replaces only the rules it declares, so that nothing from the generic pack is lost or doubled.

#### Acceptance Criteria

1. FOR ALL addresses, message versions, parties and Payment_Contexts, and FOR EACH Nordic_Pack, THE Evaluator SHALL return the multiset of Findings of the Generic_Pack Rules that the Nordic_Pack does not override, plus the Findings of the Rules that the Nordic_Pack defines (P-PACK-2).
2. THE Inheritance_Helper SHALL run the property as a fast-check test with `numRuns` of at least 500 for each of the four Nordic_Packs.
3. THE Inheritance_Helper SHALL compute the expected side by evaluating Rules one by one as single-rule packs, without the flattening code that it checks.
4. WHEN a resolver appends an Override and keeps the inherited Rule, THE property SHALL fail, and the task that adds P-PACK-2 SHALL record the counterexample and seed.

### Requirement 17: Handoff to pre-flight

**User Story:** As the author of the pre-flight (M2-21), I want the list of payment context fields that the new Conditions read, so that I can fill them from the payment file.

#### Acceptance Criteria

1. THE `design.md` of this spec SHALL list the Payment_Context fields that the Nordic_Packs read: address form, service level, debtor country, creditor country, party role and currency.
2. THE `design.md` SHALL state that the form is derived from the address when the caller gives none, that the service level comes from `SvcLvl/Cd`, and that the payment type is expressed through these fields and not through a separate field.

### Requirement 18: Spec record

**User Story:** As a maintainer, I want this spec logged, so that the Kiro usage record is complete.

#### Acceptance Criteria

1. THE Spec_Record SHALL contain a row for this spec with the date, the ticket `M2-08`, the surface, what ran, the Kiro version and the credits used.
2. THE `design.md` of this spec SHALL name P-PACK-1 and P-PACK-2 for each Nordic_Pack.
3. THE `requirements.md` SHALL not state a requirement that the ticket M2-08 does not state.

### Requirement 19: Gate

**User Story:** As a reviewer, I want one gate that shows the ticket is done, so that I can merge with confidence.

#### Acceptance Criteria

1. WHEN the validation gate of the ticket runs, THE Packs_Check, `npx vitest run packages/rulepacks`, `npx tsc -b`, `npx biome check packages/rulepacks` and `./scripts/landing-checks.sh --fast` SHALL each pass.
2. THE tests of the Nordic_Packs SHALL run in the existing `vitest` project of `packages/rulepacks`.
