# Requirements Document

This spec is a child of the `rule-packs` spec (`.kiro/specs/rule-packs/`, tickets M2-06 and M2-07). It reuses that spec's Pack_Schema, Vocabulary, Evaluator, Pack_Loader, P-PACK-1 (P6, fixture exactness and coverage) and P-PACK-2 (P7, exact inheritance).

## Introduction

This spec covers ticket M2-09 (pillar P3, versioned rule packs, ADR 0009): four bank packs, Deutsche Bank, BNP Paribas, ING and ZKB. Each pack extends `cbpr-plus-generic@1.0.0` and holds only the differences that the bank's public material states. Rules are written in our own words, each cites the section of its source, and no guide text is copied. Results say "checked against `<pack>@<version>`" and never state that a bank will accept or reject a file. Swift deferred the removal of unstructured addresses on 27 Aug 2026 and has not set a new date. A date that a guide states is recorded only as a `stated_dates` entry with `status: predates_deferral`. Every pack has `effective_from: "not_set"`.

The Vocabulary cannot express three of the ticket's rules, so the spec adds one Check, two Context fields and four `when` conditions to core and to the pack schema. These Context fields are the payment context that M2-21 (pre-flight) fills. ZKB's MT101 and QR-bill rules, the Nordic banks (M2-08) and any claim that a file will be accepted are out of scope.

## Ticket scope and acceptance criteria (verbatim)

The text below is copied unchanged from `.github/plan/M2-09-packs-continental.md`. It is binding. Requirements R1 to R12 trace to it: Scope 1 to R1, R9 and R12.4; Scope 2 to R4 to R8 (and R2, R3 for the Vocabulary support they need); Scope 3 to R9; Scope 4 to R10; Acceptance Criteria 1 to 7 to R11; Out of scope to the Introduction; Handoff to R3.8 and R12.4.

### Scope

```text
1. Write the Kiro spec first: `.kiro/specs/packs-continental/{requirements.md (EARS), design.md,
   tasks.md}` in Kiro (one EARS requirement per bank rule, citing its source section), and log it in
   `docs/kiro-usage.md`. `design.md` names **P-PACK-1** and **P-PACK-2**
   (exact inheritance), both from M2-07's spec, for each pack.
2. Packs, each `extends: "cbpr-plus-generic@1.0.0"` and containing only the differences:
   - `packages/rulepacks/packs/deutsche-bank/1.0.0.json`: .03 and .09; hybrid ≤ 2 `AdrLine`, town and
     country not repeated; building number in `BldgNb` (a `warn` when a number is left inside
     `StrtNm` or `AdrLine`); ultimate parties need town and country; no town/country check on agents
     with a BIC.
   - `packages/rulepacks/packs/bnp-paribas/1.0.0.json`: minimum `TwnNm` + `Ctry`; address mandatory
     for international, SCT/SCT Inst and SDD with a non-EEA debtor bank; the beneficiary-address
     country list. The July 2026 PDF predates the deferral: its dates are `predates_deferral`.
   - `packages/rulepacks/packs/ing/1.0.0.json`: SEPA Inst pain.001.001.09 format description (Aug 2025);
     `AdrLine` limited to 2 for the parties the guide names.
   - `packages/rulepacks/packs/zkb/1.0.0.json`: pain.001 hybrid accepted; the stated rejection date for
     unstructured addresses recorded with `status: predates_deferral`; `effective_from: "not_set"`.
   - Every pack: `effective_from: "not_set"` unless the bank's current page confirms a date.
3. Fixtures per pack in `packages/rulepacks/packs/<id>/fixtures/*.json` (synthetic, fictional
   parties): a passing and a failing case for every rule the pack adds or overrides.
4. Tests `packages/rulepacks/test/{deutsche-bank,bnp-paribas,ing,zkb}.test.ts` reusing M2-07's
   `test/helpers/pack-fixtures.ts`, `test/helpers/inheritance.ts` and the copied-text test.
```

### Out of scope

```text
- ZKB's MT101 and QR-bill rules (packs target pain.001; log MT101 pack rules to `/backlog`).
- Nordic banks (M2-08). Any claim that a file will be accepted.
```

### Acceptance Criteria

```text
1. The Kiro spec exists at `.kiro/specs/packs-continental/` with P-PACK-1 and P-PACK-2 named, and
   `docs/kiro-usage.md` has an entry.
2. `npm run packs:check -w packages/rulepacks` passes; every `sourceRef` resolves to a source with
   URL, document version, retrieval date and an existing `docs/evidence/` file.
3. P-PACK-1 passes for all four packs; P-PACK-2 passes as a fast-check property test (at least 300
   runs per pack).
4. A Deutsche Bank fixture with `StrtNm` "Wacholderweg 52a" and no `BldgNb` yields the building-number
   `warn`; an agent with a BIC and no town yields no town finding.
5. An ING fixture with 3 `AdrLine` on a named party yields `max-adrline`.
6. The ZKB and BNP Paribas packs have `effective_from: "not_set"`, and their guide dates appear only
   as `stated_dates` with `status: predates_deferral` (test).
7. The wording guard and the copied-text test pass for all four packs.
```

### Handoff

```text
- **M2-21** pre-flights against these packs; the payment context fields used in `when` conditions
  (BIC presence on agents, debtor-bank EEA flag) are listed in `design.md`.
- **M2-24 / M2-26**: the storyboard's chosen bank pack (health report "412 would fail") is picked from
  M2-08 or this ticket; record which one fits the demo set best in the PR handoff.
```

## Glossary

- **Continental_Packs**: The four Rule_Packs `deutsche-bank@1.0.0`, `bnp-paribas@1.0.0`, `ing@1.0.0` and `zkb@1.0.0`, at `packages/rulepacks/packs/<id>/1.0.0.json`.
- **Deutsche_Bank_Pack**: The Rule_Pack `deutsche-bank@1.0.0`, built from the source `deutsche-bank-address-requirements`.
- **BNP_Paribas_Pack**: The Rule_Pack `bnp-paribas@1.0.0`, built from the sources `bnp-paribas-structured-address` (July 2026 PDF) and `bnp-paribas-beneficiary-address-countries` (February 2026 list).
- **ING_Pack**: The Rule_Pack `ing@1.0.0`, built from the source `ing-sct-inst-pain001-09`.
- **ZKB_Pack**: The Rule_Pack `zkb@1.0.0`, built from the source `zkb-structured-addresses-factsheet` (fact sheet 04/25).
- **CBPR_Generic_Pack**: The Rule_Pack `cbpr-plus-generic@1.0.0`, which every Continental_Pack extends.
- **Rule_Pack, Pack_Schema, Pack_Loader, Vocabulary, Check, Rule, Severity, Evaluator, Finding, Context, Pack_Fixture, Copied_Text_Guard, Wording_Guard, Party**: As defined in the `rule-packs` spec.
- **Condition_Schema**: The `conditionSchema` in `packages/rulepacks/schema.ts` that validates the `when` of a Rule.
- **Building_Number_Check**: The new Check `building-number-in-street` in `packages/core/src/rules/vocabulary/`.
- **House_Number_Token**: A token of a value, separated by whitespace or a comma, that matches 1 to 4 digits, optionally followed by one letter, or by `-` or `/` and 1 to 4 more digits with an optional letter (for example `52a`, `12-14`, `7/2`).
- **EEA_Countries**: The constant `EEA_COUNTRIES` in core: the 27 EU member states plus Iceland, Liechtenstein and Norway, the definition that the BNP Paribas guide gives.
- **Agent_Party**: A Party that is a financial institution, either `debtor_agent` or `creditor_agent`.
- **Pack_Test**: One of `packages/rulepacks/test/{deutsche-bank,bnp-paribas,ing,zkb}.test.ts`.
- **Pack_Fixture_Helper**: `checkPackFixtures` in `packages/rulepacks/test/helpers/pack-fixtures.ts`.
- **Inheritance_Helper**: `checkInheritance` in `packages/rulepacks/test/helpers/inheritance.ts`.
- **Landing_Checks**: The command `./scripts/landing-checks.sh --fast`.
- **Kiro_Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a reviewer, I want the spec and its log entry in place, so that the ticket is traceable to Kiro work.

#### Acceptance Criteria

1. THE Continental_Packs spec SHALL exist at `.kiro/specs/packs-continental/` with `requirements.md`, `design.md` and `tasks.md`.
2. THE Continental_Packs `design.md` SHALL name P-PACK-1 and P-PACK-2 for each of the four Continental_Packs, with the name of the test that proves each.
3. THE Continental_Packs spec SHALL have an entry in the Kiro_Usage_Log.
4. THE Continental_Packs `requirements.md` SHALL state one requirement per bank Rule, and each such requirement SHALL cite its source id and section.

### Requirement 2: Building-number Check

**User Story:** As a rule pack author, I want a Check that finds a house number left inside a street or address line, so that the Deutsche Bank pack can warn when the building number is not in its own element.

#### Acceptance Criteria

1. THE Vocabulary SHALL implement the Check `building-number-in-street` as a pure function in its own file under `packages/core/src/rules/vocabulary/`, and SHALL add it to `CHECK_IDS`.
2. THE Building_Number_Check SHALL accept the params `{ elements?: ("StrtNm" | "AdrLine")[] }`, with the default `["StrtNm", "AdrLine"]`.
3. WHEN `BldgNb` is blank and `StrtNm` holds a House_Number_Token that is not a token of the `PstCd` value, THE Building_Number_Check SHALL return one Finding for `StrtNm`.
4. WHEN `BldgNb` is blank and an `AdrLine` entry holds a House_Number_Token that is not a token of the `PstCd` value, THE Building_Number_Check SHALL return one Finding for that entry, with the param `line` set to the index of the entry.
5. WHEN `BldgNb` holds a non-blank value, THE Building_Number_Check SHALL return no Finding.
6. WHEN a listed element holds no House_Number_Token, THE Building_Number_Check SHALL return no Finding for that element.
7. THE Building_Number_Check SHALL return the message key `rules.check.building_number_in_street`.
8. THE Vocabulary SHALL provide an English message for `rules.check.building_number_in_street` in `apps/web/src/i18n/en.json`.
9. IF a Rule gives the Building_Number_Check an element other than `StrtNm` or `AdrLine`, THEN THE Pack_Loader SHALL fail with the error code `pack.params_invalid`.

### Requirement 3: Payment context and conditions

**User Story:** As a rule pack author, I want conditions on agent identification, creditor country and EEA membership, so that a bank rule that depends on the payment can be expressed as data.

#### Acceptance Criteria

1. THE Evaluator Context SHALL accept the optional fields `partyBic` (boolean, the evaluated Agent_Party is identified by a BIC) and `debtorAgentCountry` (ISO 3166-1 alpha-2).
2. THE Condition_Schema SHALL accept the optional keys `partyBic` (boolean), `creditorCountry` (array of ISO 3166-1 alpha-2 codes), `creditorEea` (boolean) and `debtorAgentEea` (boolean), and SHALL accept no other new key.
3. THE `packages/core/src/rules` module SHALL export the constant EEA_Countries, holding the 27 EU member states plus IS, LI and NO.
4. WHEN a Rule has `when.partyBic` and the Context has `partyBic` equal to it, THE Evaluator SHALL treat that condition as holding.
5. WHEN a Rule has `when.creditorCountry` and the Context `creditorCountry` is a member of it, THE Evaluator SHALL treat that condition as holding.
6. WHEN a Rule has `when.creditorEea` and the Context `creditorCountry` is a member of EEA_Countries exactly when `when.creditorEea` is true, THE Evaluator SHALL treat that condition as holding.
7. WHEN a Rule has `when.debtorAgentEea` and the Context `debtorAgentCountry` is a member of EEA_Countries exactly when `when.debtorAgentEea` is true, THE Evaluator SHALL treat that condition as holding.
8. THE Continental_Packs `design.md` SHALL list the Context fields that M2-21 fills: agent BIC presence from `FinInstnId/BICFI/BIC`, the debtor agent country from characters 5 and 6 of the debtor agent BIC or from the debtor IBAN, and, for the BNP Paribas list, the creditor country as the country of the account credited.

### Requirement 4: Properties shared by every Continental_Pack

**User Story:** As a rule pack author, I want each bank pack to hold only differences and to carry its sources and dates correctly, so that a pack is small, traceable and honest about dates.

#### Acceptance Criteria

1. THE Continental_Packs SHALL each set `extends` to `cbpr-plus-generic@1.0.0`, `charset` to `cbpr-plus` and `effective_from` to `not_set`.
2. THE Continental_Packs SHALL each contain only Rules that the pack adds or overrides.
3. THE Continental_Packs SHALL each give every source `url`, `docVersion`, `retrieved`, an `evidence` path under `docs/evidence/` that exists, and its entry in `docs/evidence/sources.json`.
4. THE Continental_Packs SHALL each give every Rule a `sourceRef` of the form `<source id>#<locator>` that resolves to a source of the pack and names the section that states the Rule.
5. THE Continental_Packs SHALL each write the `note` of every Rule as one line in our own words, with no sentence copied from a source, no date, and the Rule's severity word (`reject` or `warn`) with the reason for it.
6. THE Continental_Packs SHALL each set the severity of a Rule to `reject` for a requirement that the source states as mandatory or as not processed, and to `warn` where the source states that a payment is not rejected on that basis, gives a recommendation, says only that rejection is possible, or says that the bank supplies the data itself.
7. THE Continental_Packs SHALL present no date as the Swift cutover.
8. WHEN a guide states a date, THE Continental_Packs SHALL record it only as a `stated_dates` entry with `date`, `scope`, `sourceRef` and `status: predates_deferral`.
9. WHEN the Evaluator returns Findings for a Continental_Pack, THE Evaluator SHALL label them "checked against `<pack>@<version>`", built from `checkedAgainst(pack)`.
10. THE Continental_Packs SHALL contain no wording that says a bank will accept or reject a file.

### Requirement 5: Deutsche Bank pack

**User Story:** As an AP clerk who pays through Deutsche Bank, I want my payment file checked against Deutsche Bank's published address rules, so that I see address problems before submission.

#### Acceptance Criteria

1. THE Deutsche_Bank_Pack SHALL define `messageVersions` for `pain.001.001.03` and `pain.001.001.09` only, each with the forms `structured` and `hybrid` and `adrLineOverflow` set to true.
2. THE Deutsche_Bank_Pack SHALL have no `stated_dates`, because the only dates on the cited page are month-only and past.
3. THE Deutsche_Bank_Pack SHALL cite the source `deutsche-bank-address-requirements` with the locators `#address-options`, `#requirements`, `#support` and `#data-processing`.
4. THE Deutsche_Bank_Pack SHALL override the Rule `hybrid-town-country` (check `required-elements`, params `{ "elements": ["TwnNm", "Ctry"] }`, Parties `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor`, `when.form` `[hybrid]`, severity `reject`, sourceRef `deutsche-bank-address-requirements#address-options`).
5. THE Deutsche_Bank_Pack SHALL override the Rule `hybrid-max-two-lines` (check `max-adrline`, params `{ "max": 2 }`, the same four Parties, `when.form` `[hybrid]`, severity `reject`, sourceRef `deutsche-bank-address-requirements#address-options`).
6. THE Deutsche_Bank_Pack SHALL leave the Rule `no-duplication` inherited from the CBPR_Generic_Pack, so that town and country are not repeated in an `AdrLine`.
7. THE Deutsche_Bank_Pack SHALL add the Rule `building-number-element` (check `building-number-in-street`, the same four Parties, no `when.form`, severity `warn`, sourceRef `deutsche-bank-address-requirements#address-options`), because the source asks for the building number in its own element to avoid future rejections.
8. THE Deutsche_Bank_Pack SHALL add the Rule `ultimate-structured-or-hybrid` (check `required-elements`, params `{ "elements": ["TwnNm", "Ctry"] }`, Parties `ultimate_debtor` and `ultimate_creditor`, `when.form` `[unstructured]`, severity `warn`, sourceRef `deutsche-bank-address-requirements#requirements`), because the source says in `#support` that payments are not rejected on this basis.
9. THE Deutsche_Bank_Pack SHALL add the Rule `agent-town-country-without-bic` (check `required-elements`, params `{ "elements": ["TwnNm", "Ctry"] }`, Parties `debtor_agent` and `creditor_agent`, `when.partyBic` false, severity `reject`, sourceRef `deutsche-bank-address-requirements#data-processing`).
10. WHEN an Agent_Party is identified by a BIC and has no `TwnNm`, THE Deutsche_Bank_Pack SHALL return no town or country Finding for that Agent_Party, because the source states that no address validation is done when a BIC is present (`#support`).

### Requirement 6: BNP Paribas pack

**User Story:** As an AP clerk who pays through BNP Paribas, I want my file checked against BNP Paribas's published address rules, so that I see where an address is mandatory.

#### Acceptance Criteria

1. THE BNP_Paribas_Pack SHALL define `messageVersions` for `pain.001.001.03` and `pain.001.001.09`, each with the forms `structured` and `hybrid`.
2. THE BNP_Paribas_Pack SHALL cite the source `bnp-paribas-structured-address` with the locators `#1` (table "when is an address required") and `#3` (structure and change), and the source `bnp-paribas-beneficiary-address-countries`.
3. THE BNP_Paribas_Pack SHALL record the stated date `2026-11-15` with scope "unstructured addresses no longer processed; structured or semi-structured required", sourceRef `bnp-paribas-structured-address#3` and `status: predates_deferral`, because the July 2026 PDF predates the deferral.
4. THE BNP_Paribas_Pack SHALL leave the minimum `TwnNm` and `Ctry` in structured and hybrid form inherited from the CBPR_Generic_Pack.
5. THE BNP_Paribas_Pack SHALL add the Rule `unstructured-town-country` (check `required-elements`, params `{ "elements": ["TwnNm", "Ctry"] }`, Parties `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor`, `when.form` `[unstructured]`, severity `reject`, sourceRef `bnp-paribas-structured-address#3`).
6. THE BNP_Paribas_Pack SHALL add the Rule `debtor-address-non-eea-creditor` (check `address-required-when`, no params, Party `debtor`, `when.creditorEea` false, severity `warn`, sourceRef `bnp-paribas-structured-address#1`), because BNP Paribas fills the debtor address from its own records.
7. THE BNP_Paribas_Pack SHALL add the Rule `sdd-debtor-address-non-eea-bank` (check `address-required-when`, no params, Party `debtor`, `when.debtorAgentEea` false, severity `reject`, sourceRef `bnp-paribas-structured-address#1`), from the direct-debit row of the table: the debtor address is mandatory when the debtor's bank is outside the EEA.
8. THE BNP_Paribas_Pack SHALL add the Rule `beneficiary-address-country` (check `address-required-when`, no params, Party `creditor`, `when.creditorCountry` set to the 74 country codes of the list, severity `reject`, sourceRef `bnp-paribas-beneficiary-address-countries`).
9. THE BNP_Paribas_Pack SHALL use the code `AO` for Angola in `when.creditorCountry`, because the list gives `AN` and ISO 3166-1 assigns `AO`, and the `note` of the Rule SHALL say so.

### Requirement 7: ING pack

**User Story:** As an AP clerk who pays through ING, I want SEPA Instant files checked against ING's published format description, so that I see address line limits before submission.

#### Acceptance Criteria

1. THE ING_Pack SHALL define `messageVersions` for `pain.001.001.09` only, with the forms `structured` and `hybrid`.
2. THE ING_Pack SHALL have no `stated_dates`, because its only date is month-only.
3. THE ING_Pack SHALL cite the source `ing-sct-inst-pain001-09` (SEPA Inst pain.001.001.09 format description, August 2025) with the locator `#5.58.16` (AddressLine).
4. THE ING_Pack SHALL add the Rule `max-adrline` (check `max-adrline`, params `{ "max": 2 }`, Parties `debtor`, `creditor` and `creditor_agent`, no `when.form`, severity `reject`, sourceRef `ing-sct-inst-pain001-09#5.58.16`).
5. WHEN a named Party has 3 `AdrLine`, THE ING_Pack SHALL return a Finding for the Rule `max-adrline`.

### Requirement 8: ZKB pack

**User Story:** As an AP clerk who pays through ZKB, I want pain.001 files checked against ZKB's published fact sheet, so that I see unstructured addresses before submission.

#### Acceptance Criteria

1. THE ZKB_Pack SHALL define `messageVersions` for `pain.001.001.03`, `pain.001.001.09` and `pain.001.001.12`, each with the forms `structured` and `hybrid`, because the fact sheet names no pain.001 version.
2. THE ZKB_Pack SHALL cite the source `zkb-structured-addresses-factsheet` (fact sheet 04/25) with the locators `#1` (pain.001 section) and `#1.1` (overview).
3. THE ZKB_Pack SHALL record the stated date `2026-11-21` with scope "pain.001 unstructured addresses discontinued (execution dates after 20 Nov 2026)", sourceRef `zkb-structured-addresses-factsheet#1.1` and `status: predates_deferral`.
4. THE ZKB_Pack SHALL accept the hybrid form for pain.001, as the fact sheet states.
5. THE ZKB_Pack SHALL add the Rule `unstructured-address` (check `required-elements`, params `{ "elements": ["TwnNm", "Ctry"] }`, Parties `creditor`, `ultimate_creditor` and `ultimate_debtor`, `when.form` `[unstructured]`, severity `warn`, sourceRef `zkb-structured-addresses-factsheet#1`), because the fact sheet says such data cannot be forwarded and may lead to rejection.

### Requirement 9: Fixtures

**User Story:** As a rule pack author, I want fixtures for every added or overridden rule, so that each rule is proven to pass and to fail.

#### Acceptance Criteria

1. THE Continental_Packs SHALL each have Pack_Fixtures in `packages/rulepacks/packs/<id>/fixtures/*.json`, with synthetic and fictional parties.
2. THE Pack_Fixtures SHALL contain a passing case and a failing case for every Rule that the pack adds or overrides, for every message version that the pack declares and every form that the Rule applies to (`formsFor`).
3. THE Pack_Fixtures SHALL list in `expect` each inherited CBPR_Generic_Pack Rule that the case triggers, or be clean for the inherited Rules.
4. WHERE a Rule uses `when.partyBic`, `when.creditorEea`, `when.debtorAgentEea` or `when.creditorCountry`, THE Pack_Fixtures SHALL set the matching Context fields in the case.
5. THE Pack_Fixtures for the BNP_Paribas_Pack SHALL include a case for Angola with the code `AO` and a case for a country that is not on the list.
6. THE Pack_Fixture_Helper SHALL accept `partyBic` and `debtorAgentCountry` in a fixture `context` and pass them to the Evaluator, because the ticket's Acceptance Criterion 4 needs an agent with a BIC.

### Requirement 10: Pack tests and properties

**User Story:** As a maintainer, I want each pack tested against P-PACK-1 and P-PACK-2, so that fixtures are exact and inheritance is exact.

#### Acceptance Criteria

1. THE Pack_Test for each Continental_Pack SHALL run the Pack_Fixture_Helper and assert no mismatch and no coverage gap (P-PACK-1).
2. THE Pack_Test for each Continental_Pack SHALL run the Inheritance_Helper as a fast-check property with `numRuns` of at least 500, which is above the ticket's minimum of 300 (P-PACK-2).
3. THE P-PACK-2 context arbitrary in `packages/rulepacks/test/arbitraries.ts` SHALL generate `partyBic` and `debtorAgentCountry`.
4. THE Pack_Test for each Continental_Pack SHALL have a severity table test that asserts the severity of every Rule the pack adds or overrides.
5. THE Pack_Test for each Continental_Pack SHALL assert that `effective_from` is `not_set` and that every date of the guide appears only in `stated_dates` with `status: predates_deferral`.
6. THE Building_Number_Check SHALL have a unit test with a passing case and a failing case, and a unit test for each shape of House_Number_Token.
7. THE Evaluator SHALL have unit tests for each new `when` condition with a context value that holds and one that does not hold.
8. THE `packages/rulepacks/test/loader.test.ts` SHALL list the four Continental_Packs in its pack list.
9. THE Wording_Guard and the Copied_Text_Guard SHALL pass for the four Continental_Packs.
10. THE planted-bug record SHALL show, for P-PACK-1, that dropping `building-number-element` from the resolved Deutsche_Bank_Pack gives a mismatch and that changing the ING_Pack maximum to 3 gives a mismatch.
11. THE planted-bug record SHALL show, for P-PACK-2, that a resolver which appends an override instead of replacing the parent's Rule fails on the Deutsche_Bank_Pack, which overrides two Rules.
12. THE planted-bug record SHALL state the counterexample and seed of each failure, before the real code is restored.

### Requirement 11: Ticket acceptance criteria

**User Story:** As a reviewer, I want the ticket's acceptance criteria stated as requirements, so that the ticket can be checked against this spec.

#### Acceptance Criteria

1. THE Continental_Packs spec SHALL exist at `.kiro/specs/packs-continental/` with P-PACK-1 and P-PACK-2 named, and THE Kiro_Usage_Log SHALL have an entry.
2. WHEN `npm run packs:check -w packages/rulepacks` runs, THE Pack_Loader SHALL pass, and every `sourceRef` SHALL resolve to a source with URL, document version, retrieval date and an existing `docs/evidence/` file.
3. THE P-PACK-1 test SHALL pass for all four Continental_Packs, and THE P-PACK-2 fast-check property test SHALL pass with at least 300 runs per pack.
4. WHEN a Deutsche_Bank_Pack fixture has `StrtNm` "Wacholderweg 52a" and no `BldgNb`, THE Deutsche_Bank_Pack SHALL return the building-number `warn`.
5. WHEN a Deutsche_Bank_Pack fixture holds an agent with a BIC and no town, THE Deutsche_Bank_Pack SHALL return no town finding.
6. WHEN an ING_Pack fixture has 3 `AdrLine` on a named Party, THE ING_Pack SHALL return `max-adrline`.
7. THE ZKB_Pack and the BNP_Paribas_Pack SHALL have `effective_from: "not_set"`, and their guide dates SHALL appear only as `stated_dates` with `status: predates_deferral`.
8. THE Wording_Guard and the Copied_Text_Guard SHALL pass for all four Continental_Packs.

### Requirement 12: Collateral and validation gate

**User Story:** As a maintainer, I want the tests that list every pack refreshed, so that adding the packs does not break other suites.

#### Acceptance Criteria

1. THE `apps/mcp` `list_packs` golden SHALL list the four Continental_Packs.
2. THE server mapping integration test that lists every pack SHALL list the four Continental_Packs.
3. WHEN the validation gate runs, THE gate SHALL pass these commands: `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/rulepacks`, `npx tsc -b`, `npx biome check packages/rulepacks` and the Landing_Checks.
4. THE Continental_Packs `design.md` SHALL include a "Demo pack" note for M2-24 and M2-26 that records which pack fits the demo set best, to be filled as built.
