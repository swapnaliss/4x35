# Implementation Plan: packs-nordic

## Overview

Ticket M2-08 adds four bank Rule_Packs (`nordea@1.0.0`, `danske@1.0.0`, `handelsbanken@1.0.0`, `seb@1.0.0`). Each extends `cbpr-plus-generic@1.0.0` and holds only its differences. The work is TypeScript. It has a small vocabulary change in `packages/core` and `packages/rulepacks/schema.ts`, four pack JSON files with fixtures, four pack test files, and a few shared tests.

The working tree may already hold uncommitted partial work on some of these files. Each task says "implement or verify": read the file first, keep what already satisfies the task, and change only the gap. No task is marked done here. A task is done only when its own tests pass.

Hot-file rule: `packages/rulepacks/schema.ts` and `packages/core/src/rules/evaluate.ts` are hot files. Only this ticket may edit them while it runs.

Property numbering (from `design.md`, verbatim). The design names eight properties, one pair per pack. Each pack's pair is "P1 (P-PACK-1)" and "P2 (P-PACK-2)" in test names, and carries a design property number:

| Design property | Test-name ID | Pack |
|---|---|---|
| Property 1 | P1 (P-PACK-1) | nordea |
| Property 2 | P2 (P-PACK-2) | nordea |
| Property 3 | P1 (P-PACK-1) | danske |
| Property 4 | P2 (P-PACK-2) | danske |
| Property 5 | P1 (P-PACK-1) | handelsbanken |
| Property 6 | P2 (P-PACK-2) | handelsbanken |
| Property 7 | P1 (P-PACK-1) | seb |
| Property 8 | P2 (P-PACK-2) | seb |

Every pack test name contains the ID and the pack name, as in `P1 (P-PACK-1): nordea fixture exactness and coverage`. `numRuns` is at least 500 for every P2 test (R16.2). Results are worded "checked against `<pack>@<version>`", and no task or test text states that a bank accepts or rejects a file.

## Tasks

- [x] 1. Record the spec (M2-08)
  - [x] 1.1 Add the Kiro usage row for this spec (M2-08)
    - Implement or verify: add a row to `docs/kiro-usage.md` with the date, ticket `M2-08`, surface, what ran, Kiro version and credits used (from `/usage` before and after). Do not guess credit figures; leave the cell as recorded by the human running `/usage`.
    - _Requirements: R18.1_

- [x] 2. Vocabulary additions (M2-08)
  - [x] 2.1 Implement or verify the `applies()` conditions in `packages/core/src/rules/evaluate.ts` (M2-08)
    - Check `RuleCondition` and `applies()` for `debtorCountry`, `creditorCountry` and `notServiceLevel`. Keep existing code that matches the truth table in `design.md`. Add only what is missing.
    - An unstated country makes a rule with `when.debtorCountry` or `when.creditorCountry` not apply. An unstated service level makes a rule with `when.notServiceLevel` apply.
    - Hot file: coordinate, one ticket at a time.
    - _Requirements: R1.2, R1.3, R1.5, R1.6, R1.12_
  - [x] 2.2 Implement or verify `ifAddressPresent` in `packages/core/src/rules/vocabulary/required-elements.ts` (M2-08)
    - The param is an optional boolean, default `false`. When `true` and the address has no non-blank structured element and no non-blank `AdrLine` entry, return no violation. When `false` or absent, return the same violations as before this ticket.
    - _Requirements: R1.7, R1.8, R1.9_
  - [x] 2.3 Implement or verify `conditionSchema` and `statedDateSchema` in `packages/rulepacks/schema.ts` (M2-08)
    - `conditionSchema` accepts `debtorCountry` and `creditorCountry` (non-empty arrays of ISO 3166-1 alpha-2 codes) and `notServiceLevel` (non-empty array of service level codes).
    - `statedDateSchema.date` accepts `YYYY-MM-DD` or `YYYY-MM`.
    - Hot file: coordinate, one ticket at a time.
    - _Requirements: R1.1, R1.4, R1.10_
  - [x] 2.4 Write or verify unit tests for the vocabulary additions (M2-08)
    - Cover the `applies()` truth table rows for the three keys, `ifAddressPresent` true, false and absent, the schema accepting and rejecting the new keys and the month date form, and unchanged Findings for `cbpr-plus-generic@1.0.0`, `_test@0.0.1` and `_test-child@0.0.1`.
    - Put the tests beside the existing evaluator, vocabulary and schema tests.
    - _Requirements: R1.1, R1.2, R1.3, R1.4, R1.5, R1.6, R1.7, R1.8, R1.9, R1.10, R1.12_

- [x] 3. Widen the test arbitraries (M2-08)
  - [x] 3.1 Implement or verify `packages/rulepacks/test/arbitraries.ts` (M2-08)
    - Context countries are drawn from a set that includes SE, NO, GB, LU, CN and RS. Service levels include `SEPA`. Keep the domain arbitraries from the steering: address lines with whitespace runs of 3 or more, tabs and non-breaking spaces, CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, and lengths around 15/16/17, 34/35/36 and 69/70/71.
    - Never use bare `fc.string()`.
    - _Requirements: R15.8_

- [x] 4. Sources and evidence (M2-08)
  - [x] 4.1 Implement or verify the five sources in `docs/evidence/sources.json` (M2-08)
    - List `nordea-mig-pain001-09`, `nordea-mig-pain001-09-version-description`, `danske-postal-address`, `handelsbanken-address-file-payments` and `seb-discontinuation-unstructured`, each with `url`, `docVersion`, `retrieved` and an `evidence` path.
    - Confirm each `evidence` file exists under `docs/evidence/` (captured by M0-04). If a capture is missing, report it and leave the entry unfilled. Do not invent a URL, version or date.
    - _Requirements: R14.3, R14.4, R3.2, R6.2, R10.2, R12.2_

- [x] 5. Nordea pack (M2-08)
  - [x] 5.1 Implement or verify `packages/rulepacks/packs/nordea/1.0.0.json` (M2-08)
    - `extends: "cbpr-plus-generic@1.0.0"`, charset `cbpr-plus`, `effective_from: "not_set"`, message version `pain.001.001.09` only with forms `structured` and `hybrid` and `adrLineOverflow: true`, and the two sources.
    - Exactly one Stated_Date: `2026-11`, status `predates_deferral`, `sourceRef` `nordea-mig-pain001-09-version-description#2.3`.
    - Rules: `ultimate-unstructured-cross-border`, `creditor-unstructured-cross-border`, `creditor-town-cross-border`, `creditor-country-required`, as specified. Each `note` is a one-line paraphrase.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.7, R2.8, R2.9, R3.1, R3.2, R3.3, R4.1, R5.1, R5.2, R5.3, R5.4_
  - [x] 5.2 Implement or verify the Nordea fixtures in `packages/rulepacks/packs/nordea/fixtures/*.json` (M2-08)
    - Synthetic data, fictional parties. At least one passing and one failing case for each Nordea rule, for every message version and form it applies to.
    - Include a cross-border payment with an unstructured ultimate creditor (yields `ultimate-unstructured-cross-border`) and the same party on a domestic payment (yields none).
    - _Requirements: R15.1, R15.2, R15.11, R4.2, R4.3_

- [x] 6. Danske pack (M2-08)
  - [x] 6.1 Implement or verify `packages/rulepacks/packs/danske/1.0.0.json` (M2-08)
    - Common shape as for Nordea, message version `pain.001.001.03` only, source `danske-postal-address`.
    - Stated_Dates: 2026-10-05 Taiwan (FISC), 2026-11-14 Korea (BOK-Wire+), 2026-11-14 Philippines (PhilPaSSplus), 2027-02 Malaysia (RENTAS), all `confirmed`, `sourceRef` `danske-postal-address#current-status`.
    - Non-SEPA rules (`reject`, `notServiceLevel: ["SEPA"]`): overrides of `structured-town-country` (`ifAddressPresent: true`), `structured-no-adrline`, `hybrid-town-country`, `hybrid-max-two-lines` (`max: 2`) and `no-duplication`, plus the new `hybrid-min-adrline` (`min: 1`).
    - SEPA rules (`strip`, `serviceLevel: ["SEPA"]`): `sepa-structured-town-country` (`ifAddressPresent: true`), `sepa-structured-no-adrline`, `sepa-hybrid-town-country`, `sepa-hybrid-max-two-lines`, `sepa-no-duplication`, `sepa-hybrid-min-adrline`, `sepa-unstructured`. Source refs as in R8.4.
    - `beneficiary-address-required` with the 17-country `creditorCountry` list, severity `reject`.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R6.1, R6.2, R6.3, R6.4, R7.1, R7.2, R7.3, R7.4, R8.1, R8.2, R8.3, R8.4, R8.5, R9.1_
  - [x] 6.2 Implement or verify the Danske fixtures in `packages/rulepacks/packs/danske/fixtures/*.json` (M2-08)
    - At least one passing and one failing case for every rule the pack adds or overrides.
    - Include a SEPA creditor with a non-compliant address that yields `strip` and no `reject`, a hybrid address without `AdrLine` on a non-SEPA payment that yields `hybrid-min-adrline`, a creditor in a listed country with no address, and a creditor outside the list with none.
    - _Requirements: R15.1, R15.2, R15.10, R7.5, R8.6, R9.2, R9.3_

- [x] 7. Handelsbanken pack (M2-08)
  - [x] 7.1 Implement or verify `packages/rulepacks/packs/handelsbanken/1.0.0.json` (M2-08)
    - Common shape, message versions `pain.001.001.03` and `pain.001.001.09`, source `handelsbanken-address-file-payments`, no Stated_Date, `effective_from: "not_set"`.
    - Rules: override of `structured-town-country` (`ifAddressPresent: true`, `reject`), `unstructured-town-country` (`warn`), `address-required-cross-border`, `address-required-sepa-se-no-gb`, `address-required-us-domestic`, each as specified.
    - No `address-required-when` rule for the optional payment types. Payment types are expressed only through `serviceLevel`, `notServiceLevel`, `crossBorder`, `debtorCountry` and `creditorCountry`.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R10.1, R10.2, R10.3, R10.4, R10.5, R11.1, R11.2, R11.3, R11.4, R11.5_
  - [x] 7.2 Implement or verify the Handelsbanken fixtures in `packages/rulepacks/packs/handelsbanken/fixtures/*.json` (M2-08)
    - At least one passing and one failing case for every rule the pack adds or overrides, for each message version and form. Add a case for an optional payment type (for example local SE) showing no `address-required-when` finding.
    - _Requirements: R15.1, R15.2, R11.4_

- [x] 8. SEB pack (M2-08)
  - [x] 8.1 Implement or verify `packages/rulepacks/packs/seb/1.0.0.json` (M2-08)
    - Common shape, message versions `pain.001.001.03` and `pain.001.001.09`, source `seb-discontinuation-unstructured`, no Stated_Date and no market date.
    - Rules: override of `structured-town-country` (`ifAddressPresent: true`, `reject`), `unstructured-town-country` (`warn`), override of `unstructured-max-three-lines` (`max: 7`, `form: ["unstructured"]`, `warn`).
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R2.6, R2.7, R2.8, R2.9, R12.1, R12.2, R12.3, R12.4, R12.5, R12.6_
  - [x] 8.2 Implement or verify the SEB fixtures in `packages/rulepacks/packs/seb/fixtures/*.json` (M2-08)
    - At least one passing and one failing case for every rule the pack adds or overrides, for each message version and form.
    - _Requirements: R15.1, R15.2_

- [x] 9. Pack tests with properties P-PACK-1 and P-PACK-2 (M2-08)
  - [x] 9.1 Implement or verify `packages/rulepacks/test/nordea.test.ts` (M2-08)
    - Reuse `test/helpers/pack-fixtures.ts` and `test/helpers/inheritance.ts`. Print the label from `checkedAgainst(pack)`.
    - Test `P1 (P-PACK-1): nordea fixture exactness and coverage` runs `checkPackFixtures("nordea@1.0.0", { cover: "own" })`.
    - Test `P2 (P-PACK-2): nordea exact inheritance` runs `checkInheritance("nordea@1.0.0", { numRuns: 500 })` or more.
    - Add the fixed example for AC 5: a cross-border unstructured ultimate creditor yields `reject` for `ultimate-unstructured-cross-border`, and the same party on a domestic payment yields no finding for that rule.
    - **Validates: Property 1 (P1 (P-PACK-1), nordea) and Property 2 (P2 (P-PACK-2), nordea)**
    - _Requirements: R15.3, R15.4, R15.5, R15.6, R15.7, R15.11, R16.1, R16.2, R16.3, R4.2, R4.3_
  - [x] 9.2 Implement or verify `packages/rulepacks/test/danske.test.ts` (M2-08)
    - Test `P1 (P-PACK-1): danske fixture exactness and coverage` runs `checkPackFixtures("danske@1.0.0", { cover: "own" })`.
    - Test `P2 (P-PACK-2): danske exact inheritance` runs `checkInheritance("danske@1.0.0", { numRuns: 500 })` or more.
    - Add the fixed examples for AC 4: a SEPA creditor with a non-compliant address yields a `strip` finding and no `reject` finding, and a hybrid address with no `AdrLine` on a non-SEPA payment yields `hybrid-min-adrline`.
    - **Validates: Property 3 (P1 (P-PACK-1), danske) and Property 4 (P2 (P-PACK-2), danske)**
    - _Requirements: R15.3, R15.4, R15.5, R15.6, R15.7, R15.10, R16.1, R16.2, R16.3, R7.5, R8.6_
  - [x] 9.3 Implement or verify `packages/rulepacks/test/handelsbanken.test.ts` (M2-08)
    - Test `P1 (P-PACK-1): handelsbanken fixture exactness and coverage` runs `checkPackFixtures("handelsbanken@1.0.0", { cover: "own" })`.
    - Test `P2 (P-PACK-2): handelsbanken exact inheritance` runs `checkInheritance("handelsbanken@1.0.0", { numRuns: 500 })` or more.
    - **Validates: Property 5 (P1 (P-PACK-1), handelsbanken) and Property 6 (P2 (P-PACK-2), handelsbanken)**
    - _Requirements: R15.3, R15.4, R15.5, R15.6, R15.7, R16.1, R16.2, R16.3_
  - [x] 9.4 Implement or verify `packages/rulepacks/test/seb.test.ts` (M2-08)
    - Test `P1 (P-PACK-1): seb fixture exactness and coverage` runs `checkPackFixtures("seb@1.0.0", { cover: "own" })`.
    - Test `P2 (P-PACK-2): seb exact inheritance` runs `checkInheritance("seb@1.0.0", { numRuns: 500 })` or more.
    - **Validates: Property 7 (P1 (P-PACK-1), seb) and Property 8 (P2 (P-PACK-2), seb)**
    - _Requirements: R15.3, R15.4, R15.5, R15.6, R15.7, R16.1, R16.2, R16.3_

- [x] 10. Planted-bug evidence (M2-08)
  - [x] 10.1 Plant and record the `notServiceLevel`-ignoring `applies` bug against the Danske SEPA fixtures (M2-08)
    - Temporarily replace `applies` with a version that ignores `when.notServiceLevel`, run `danske.test.ts` with a fixed fast-check seed, and confirm the Danske SEPA fixtures fail (P1 (P-PACK-1), danske).
    - Record the exact seed and the counterexample that the run prints in the "Planted-bug record" below and in the `design.md` placeholder location only if the human author asks for it. `design.md` is not edited by this ticket's spec run. Restore the real `applies` afterwards and re-run the Danske tests green.
    - Never fill in a seed or counterexample that was not printed by a run.
    - **Validates: Property 3 (P1 (P-PACK-1), danske)**
    - _Requirements: R15.9_
  - [x] 10.2 Plant and record the appending-resolver bug for each pack's P2 (M2-08)
    - Extend the `appendingResolver` planted bug (resolver appends an Override and keeps the inherited rule) to run against `nordea@1.0.0`, `danske@1.0.0`, `handelsbanken@1.0.0` and `seb@1.0.0`. Confirm each P2 test fails, record the seed and counterexample per pack in the record below, then restore the real resolver.
    - **Validates: Property 2, Property 4, Property 6 and Property 8 (each P2 (P-PACK-2))**
    - _Requirements: R16.4_

- [x] 11. Shared tests (M2-08)
  - [x] 11.1 Implement or verify `packages/rulepacks/test/no-predated-cutover.test.ts` (M2-08)
    - Scan every pack under `packs/`. Every Stated_Date with a date before 2026-08-27 has status `predates_deferral`. No Nordic_Pack has an `effective_from` date. No `title`, `note` or source title states a date as the Swift cutover.
    - The Nordea `2026-11` entry keeps the status `predates_deferral` because R3.3 says so. Flag any conflict with the literal date comparison in the test comment and in the final report, and do not change the entry.
    - _Requirements: R13.1, R13.2, R13.3, R13.4, R3.3_
  - [x] 11.2 Run and verify the wording guard and copied-text guard over the four packs (M2-08)
    - Confirm `wording-guard.test.ts` and `no-copied-text.test.ts` walk `packs/**` and pass with the four new packs. Change them only if the walk misses the new directories. Skip the copied-text check with an explicit message when a capture is absent from the checkout.
    - _Requirements: R13.5, R13.6, R13.7, R15.6_
  - [x] 11.3 Implement or verify the common-shape test `packages/rulepacks/test/packs-common-shape.test.ts` (M2-08)
    - Table-driven over the four packs: `extends`, `charset`, `effective_from`, forms, `adrLineOverflow`, message versions, and the rule `parties` default.
    - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.5, R3.1, R6.1, R10.1, R12.1_
  - [x] 11.4 Implement or verify the loader pin in `packages/rulepacks/test/loader.test.ts` (M2-08)
    - Loading each of the four refs throws no `PackError`. Every Rule and Stated_Date `sourceRef` resolves to a source of the pack or of the Generic_Pack. An edited copy with an unresolvable `sourceRef` fails with `pack.rule_source_unresolved`.
    - Add a check that every source of the four packs has `url`, `docVersion`, `retrieved` and an `evidence` file that exists under `docs/evidence/`, and is listed in `docs/evidence/sources.json`.
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R14.5_

- [x] 12. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Run the validation gate (M2-08)
  - Run, from the repository root: `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/rulepacks`, `npx tsc -b`, `npx biome check packages/rulepacks` and `./scripts/landing-checks.sh --fast`. Fix failures in the files this ticket owns. Report any failure outside them without editing.
  - Confirm every `sourceRef` resolves to a source with a URL, document version, retrieval date and an existing `docs/evidence/` file, and that the new tests run in the existing `vitest` project of `packages/rulepacks`.
  - _Requirements: R19.1, R19.2, R14.1_

## Planted-bug record

Filled in by tasks 10.1 and 10.2 from real runs only.

| Task | Pack and property | Seed | Counterexample |
|---|---|---|---|
| 10.1 | danske, Property 3 | none (deterministic fixture check) | `notServiceLevel` removed: 6 mismatches, first `sepa-structured-town-country.fail.no-town` (.03); `creditorCountry` removed: `beneficiary-address-required.pass.not-listed` |
| 10.2 | nordea, Property 2 | 808 | dropped inherited `charset`: failed after 4 runs; appending overrides: no override, property holds (asserted) |
| 10.2 | danske, Property 4 | 808 | appending overrides: failed after 11 runs; dropped `charset`: after 4 |
| 10.2 | handelsbanken, Property 6 | 808 | appending overrides: failed after 7 runs; dropped `charset`: after 1 |
| 10.2 | seb, Property 8 | 808 | appending overrides: failed after 7 runs; dropped `charset`: after 1 |

## Notes

- All tasks are required, because the ticket names the tests and gate as acceptance criteria.
- Each task references requirement clauses for traceability. Checkpoints give incremental validation.
- Hot files (`packages/rulepacks/schema.ts`, `packages/core/src/rules/evaluate.ts`) are edited by this ticket only while it runs.
- Fixtures use synthetic, fictional parties only.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2", "2.3", "4.1"] },
    { "id": 1, "tasks": ["2.4", "3.1"] },
    { "id": 2, "tasks": ["5.1", "6.1", "7.1", "8.1"] },
    { "id": 3, "tasks": ["5.2", "6.2", "7.2", "8.2"] },
    { "id": 4, "tasks": ["9.1", "9.2", "9.3", "9.4", "11.1", "11.2", "11.3", "11.4"] },
    { "id": 5, "tasks": ["10.1", "10.2"] },
    { "id": 6, "tasks": ["12"] },
    { "id": 7, "tasks": ["13"] }
  ]
}
```
