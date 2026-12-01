# Implementation Plan: structuring-core

## Overview

Ticket M2-10 replaces the M1-07 country-only stage with the first real structuring pipeline. Tasks follow this order: transform table v2 with chain ids, the four new transform entries, the chromium-i18n snapshot and its check, country detection, parser registry and ports, `buildProposal` findings, the pipeline and transliteration stage, fixtures, the server job move, one property task per property P-STR-1 to P-STR-6, the usage log row and a final validation task that runs the ticket's Validation Gate.

`packages/core/src/provenance.ts` is a hot file and is not edited. Its `transform` branch already resolves any `{id, version}` through `getTransform`, so a chain id needs no change there. `package-lock.json`, `packages/db/src/schema/*` and `drizzle/` are not touched by this ticket.

Every property task states these shared rules:
- The test uses fast-check with domain arbitraries from `packages/core/test/arbitraries.ts` (extended, not replaced), never a bare `fc.string()`. Inputs include whitespace runs of 1, 2 and 3 or more, tabs, NBSP, Latin with diacritics, Cyrillic, CJK, Devanagari and Arabic, NFC and NFD forms, and line lengths around 15/16/17, 34/35/36 and 69/70/71.
- `numRuns` is at least the number stated in the task (the ticket's number), and the test name contains the property ID.
- The task records one deliberately wrong implementation the property fails on: the planted bug is kept as a permanent test named `<property id> catches planted bug: <bug>`. The counterexample and seed from the fast-check output are written into the planted-bug table in `design.md` (replacing `_TBD_`) before the real code is restored. A property with no such failing test is not done.

## Tasks

- [x] 1. Implement Transform_Table v2, chain ids and the re-export (M2-10)
  - Create `packages/core/src/transforms/table.ts` with `TransformDef`, `TRANSFORM_TABLE_VERSION = "transform-table@2"`, the frozen `TRANSFORMS` list, `getTransform(id, version)` and `transformChain(id)`. Move `nfc`, `whitespace.collapse` and `case.upper` into it unchanged at version 1.
  - `getTransform` resolves a plain id and version, and resolves a chain id such as `a@1>b@1` only at version 2, returning a synthetic entry whose `apply` composes the members in order. A member outside the table or a version other than 2 resolves to `undefined`, so the existing `transform.unknown` rejection applies.
  - `transformChain` returns the ordered members of a chain id.
  - Replace the body of `packages/core/src/transforms.ts` with `export * from "./transforms/table.js";`. Do not edit `packages/core/src/provenance.ts`.
  - Add `packages/core/test/transforms/table.test.ts` covering v1 behaviour kept for the three v1 entries, chain resolution and order, rejection of an unknown member and of a wrong version, and purity.
  - Files: `packages/core/src/transforms/table.ts`, `packages/core/src/transforms.ts`, `packages/core/test/transforms/table.test.ts`.
  - _Requirements: R2.2, R2.3, R2.4, R2.5, R2.6, R2.7_

- [x] 2. Implement the `iso9-cyrillic` entry (M2-10)
  - Create `packages/core/src/transforms/iso9-cyrillic.ts` with `isoCyrillic` (ISO 9:1995 for Russian, Ukrainian, Belarusian, Bulgarian, Serbian, Macedonian and ѣ, ѫ, ѳ, ѵ; NFC output; other characters unchanged) and the test-only inverse `decodeIso9`.
  - Register `iso9-cyrillic@1` in `table.ts`.
  - Add unit tests for each letter mapping, NFC output and unchanged non-Cyrillic text.
  - Files: `packages/core/src/transforms/iso9-cyrillic.ts`, `packages/core/src/transforms/table.ts`, `packages/core/test/transforms/iso9-cyrillic.test.ts`.
  - _Requirements: R3.1, R2.7_

- [x] 3. Implement the `latin-ascii` entry (M2-10)
  - Create `packages/core/src/transforms/latin-ascii.ts` with `latinAscii`: the closed map (ß to ss, Æ to AE, Ø to O, Đ to D, Ł to L, Þ to TH, typographic punctuation), then NFD decomposition dropping combining marks on Latin letters; every other character unchanged.
  - Register `latin-ascii@1` in `table.ts`.
  - Add unit tests for each mapped letter, combining marks and unchanged CJK, Devanagari, Arabic and Cyrillic text.
  - Files: `packages/core/src/transforms/latin-ascii.ts`, `packages/core/src/transforms/table.ts`, `packages/core/test/transforms/latin-ascii.test.ts`.
  - _Requirements: R4.1, R2.7_

- [x] 4. Implement the `postcode-format.<cc>` entries (M2-10)
  - Create `packages/core/src/transforms/postcode-format.ts` with `postcodeFormat(cc)` and `POSTCODE_COUNTRIES`, driven by the chromium `zip` patterns in the Chromium_Snapshot (task 6): CEPT prefix strip when the rest matches `zip`, BR `NNNNN-NNN`, NL `1234 AB`, GB space before the inward code. Text that does not match is returned unchanged.
  - Register one `postcode-format.<cc>@1` entry per country with a rule in `table.ts`.
  - Add `packages/core/test/transforms/postcode-format.test.ts` with one test per rule and the unchanged-on-no-match case.
  - Files: `packages/core/src/transforms/postcode-format.ts`, `packages/core/src/transforms/table.ts`, `packages/core/test/transforms/postcode-format.test.ts`.
  - _Requirements: R5.1, R5.2, R5.3, R5.4, R5.5, R2.1_

- [x] 5. Implement the `country-alias` entry and Alias_Table (M2-10)
  - Create `packages/core/src/transforms/country-alias.ts` with `countryAlias` and the committed `ALIAS_TABLE` (including `UK`, `U.K.`, `P.R. CHINA`, `HONGKONG`, `UAE` and country names in languages other than English), versioned with `TRANSFORM_TABLE_VERSION`. It maps alpha-2 (any case), alpha-3, the chromium-i18n `name` of each country and every alias to the alpha-2 code; any other text maps to itself.
  - Register `country-alias@1` in `table.ts`.
  - Add `packages/core/test/transforms/country-alias.test.ts` with one unit test per `ALIAS_TABLE` entry asserting its alpha-2 target, the alpha-2, alpha-3 and chromium-name cases, and the identity case.
  - Files: `packages/core/src/transforms/country-alias.ts`, `packages/core/src/transforms/table.ts`, `packages/core/test/transforms/country-alias.test.ts`.
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.5, R2.1_

- [x] 6. Add the chromium-i18n fetch script, `--check` mode, snapshot and NOTICE entry (M2-10)
  - Create `scripts/fetch-chromium-i18n.ts`. Fetch mode reads the index at `https://chromium-i18n.appspot.com/ssl-address/data`, downloads every country and `ZZ`, keeps the Snapshot_Fields and writes `packages/core/data/chromium-i18n/countries.json` with the retrieval date and source URL. Each outbound call has a timeout and retries with backoff and jitter.
  - `--check` mode parses the committed snapshot with no network, confirms a `zip` pattern for JP, IN, CN, SG, BR, DE, GB, US, FR, NL, ES and IT, records that HK and AE have none, and exits non-zero naming the failing country on a parse failure or a missing pattern.
  - Run fetch mode once and commit `packages/core/data/chromium-i18n/countries.json`.
  - Confirm `NOTICE` names chromium-i18n and CC-BY 4.0; edit it if it does not.
  - Add `scripts/fetch-chromium-i18n.test.ts`: `--check` passes on the committed file and fails naming the country on a throwaway copy with a `zip` removed.
  - Files: `scripts/fetch-chromium-i18n.ts`, `scripts/fetch-chromium-i18n.test.ts`, `packages/core/data/chromium-i18n/countries.json`, `NOTICE`.
  - _Requirements: R7.1, R7.2, R7.3, R7.4, R7.5_

- [x] 7. Finalise the Transform_Table membership test (M2-10)
  - Extend `packages/core/test/transforms/table.test.ts`: the table is exactly `nfc`, `whitespace.collapse`, `case.upper`, `iso9-cyrillic`, `latin-ascii`, `country-alias` and one `postcode-format.<cc>` per country with a rule, all at version 1, with version string `transform-table@2`; a chain `iso9-cyrillic@1>latin-ascii@1` resolves and replays through `proposeField` on a Cyrillic span.
  - Files: `packages/core/test/transforms/table.test.ts`.
  - _Requirements: R2.1, R2.2, R2.4_

- [x] 8. Implement country detection (M2-10)
  - Create `packages/core/src/structuring/country.ts` with `detectCountry(originalLines, mappedCountryField)` (pure, reads the loaded Chromium_Snapshot, no I/O) replacing the M1-07 function: mapped field, ISO code or alias on the last two non-empty lines, subdivision-key exclusion, then postcode shape (`inferred`, rule id `country.postcode-shape`) narrowed by a CEPT prefix or a subdivision key. Report `country.conflict` and `country.unknown` as findings with no `Ctry`.
  - Remove `packages/core/src/structuring/countries.ts` and update its imports if nothing else uses it.
  - Add `packages/core/test/structuring/country.test.ts` with unit tests for each signal, `P.R. CHINA` to `CN` (`transform`, `country-alias`), `D-10115` to `DE` (`inferred`), `DE` plus `FRANCE` to `country.conflict`, the US state code exclusion, and an ambiguous shape with no `Ctry`.
  - Files: `packages/core/src/structuring/country.ts`, `packages/core/src/structuring/countries.ts`, `packages/core/test/structuring/country.test.ts`.
  - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R8.10, R8.11, R8.12, R8.13_

- [x] 9. Add the parser types, registry, empty group lists and the two ports (M2-10)
  - Create `packages/core/src/structuring/parsers/types.ts` (the `Parser` interface), `parsers/registry.ts` (imports both group indexes, fixed iteration order, `runParsers`), `parsers/asia-mideast-brazil/index.ts` and `parsers/europe-us/index.ts` (each exports an empty list).
  - Create the Dataset_Port (`datasetLookup(country, candidates, nfcLines)`) and the LLM_Port (`llmLabel(incompleteRecords)`) as no-op interfaces in `packages/core/src/structuring/ports.ts`.
  - Add unit tests: the registry returns no candidates with the empty lists, and each port returns its input unchanged.
  - Files: `packages/core/src/structuring/parsers/types.ts`, `packages/core/src/structuring/parsers/registry.ts`, `packages/core/src/structuring/parsers/asia-mideast-brazil/index.ts`, `packages/core/src/structuring/parsers/europe-us/index.ts`, `packages/core/src/structuring/ports.ts`, `packages/core/test/structuring/registry.test.ts`.
  - _Requirements: R9.3, R9.4, R9.5_

- [x] 10. Add the optional findings argument to `buildProposal` (M2-10)
  - Change `buildProposal(record, pack, candidates, findings?)` in `packages/core/src/proposal.ts` to include the given findings in the Proposal, sorted with the existing findings and deeply frozen. Do not edit `provenance.ts`.
  - Add unit tests: findings are included, sorted and frozen, and a call without the argument behaves as before.
  - Files: `packages/core/src/proposal.ts`, `packages/core/test/proposal.test.ts`.
  - _Requirements: R9.8_

- [x] 11. Implement the Structuring_Pipeline (M2-10)
  - Create `packages/core/src/structuring/pipeline.ts` with `structureRecord(record, pack, mappedCountryField)`: NFC, `detectCountry`, country format (`fmt` and `require` of the country, or `ZZ` when unknown), `runParsers`, `datasetLookup`, `llmLabel` for incomplete records only, then `buildProposal` as the last stage. Drop candidates whose value is empty or whitespace-only. Report only `country.conflict`, `country.unknown` and `charset.no_deterministic_transform`.
  - Export `structureRecord` from `packages/core/src/index.ts`.
  - Add `packages/core/test/structuring/pipeline.test.ts` with unit tests for stage order, `ZZ` fallback, whitespace-only drop, findings passed to `buildProposal` and every candidate passing through it.
  - Files: `packages/core/src/structuring/pipeline.ts`, `packages/core/src/index.ts`, `packages/core/test/structuring/pipeline.test.ts`.
  - _Requirements: R9.1, R9.2, R9.6, R9.7, R9.9_

- [x] 12. Add the Transliteration_Stage to the pipeline (M2-10)
  - Add `transliterate(candidates, charset)` in `packages/core/src/structuring/pipeline.ts`, run after the LLM_Port and before `buildProposal`. It touches only `span` and `transform` candidates, uses `charactersOutside` from `rules/charsets.ts` (unedited), applies the chain `iso9-cyrillic@1>latin-ascii@1` to a Cyrillic value outside the charset and `latin-ascii@1` to a Latin value outside it, and records the chain id in `transform` provenance. A value still outside the charset (such as a kanji town) is left empty with the finding `charset.no_deterministic_transform`. It calls no transform outside the table.
  - Add unit tests: Cyrillic town under `cbpr-plus` yields a value whose provenance holds both entry ids; accented Latin yields `latin-ascii@1`; a kanji town yields no value and the finding; `dataset`, `inferred`, `human` and `external` candidates pass through untouched.
  - Files: `packages/core/src/structuring/pipeline.ts`, `packages/core/test/structuring/transliteration.test.ts`.
  - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.6_

- [x] 13. Add the country fixtures and the fixture-driven test (M2-10)
  - Create `fixtures/structuring/country/*.jsonl` with fictional parties only: country by code, by name in several languages, by alias, by postcode shape only, conflicting signals and no signal; text in Cyrillic, accented Latin, CJK, Devanagari and Arabic. Each line records the expected `Ctry` and provenance kind.
  - Extend `packages/core/test/structuring/country.test.ts` to read every fixture and assert `detectCountry` returns the recorded `Ctry` and provenance kind.
  - Files: `fixtures/structuring/country/*.jsonl`, `packages/core/test/structuring/country.test.ts`.
  - _Requirements: R12.1, R12.2, R12.3_

- [x] 14. Move the structuring job and add the integration test (M2-10)
  - Move `apps/server/src/structuring/country.job.ts` to `apps/server/src/modules/structuring/country.job.ts` and update imports. Keep job kind `structuring.country` and job key (batch, pack, step, chunk). Call `structureRecord` instead of the country-only stage.
  - Derive `mappedCountryField` from the Record_Location: CSV column header `country`, pain.001 `lineElements` entry `Ctry`, MT101 option F `3/CC/` code.
  - Add `apps/server/test/integration/structuring.test.ts`: run the job on an uploaded CSV fixture and assert every stored Proposal field passes `buildProposal`; run the same chunk again and assert no duplicate rows.
  - Files: `apps/server/src/structuring/country.job.ts`, `apps/server/src/modules/structuring/country.job.ts`, `apps/server/test/integration/structuring.test.ts`.
  - _Requirements: R13.1, R13.2, R13.3, R13.4, R13.5_

- [x] 15. Property test P-STR-4 ISO 9 is reversible (M2-10)
  - **Validates: P-STR-4**
  - Extend `packages/core/test/arbitraries.ts` with `cyrillicWord` (Slavic and historic letters in lower, Title and UPPER case) and the shared multi-script line arbitraries from `design.md`.
  - Create `packages/core/test/transforms/iso9-cyrillic.property.test.ts` with `P-STR-4` in the name and `numRuns: 500` at least: `decodeIso9(isoCyrillic(s)) === s`.
  - Planted bug: `decodeIso9` restores hard and soft sign case by position only. Keep it as the test `P-STR-4 catches planted bug: ...`, record its counterexample and seed in the `design.md` table, then restore the real code.
  - Files: `packages/core/test/arbitraries.ts`, `packages/core/test/transforms/iso9-cyrillic.property.test.ts`, `.kiro/specs/structuring-core/design.md`.
  - _Requirements: R3.2, R11.1, R11.2, R11.3, R11.4_

- [x] 16. Property test P-STR-6 Latin-ASCII is the identity on ASCII (M2-10)
  - **Validates: P-STR-6**
  - Add `asciiString` to `packages/core/test/arbitraries.ts`.
  - Create `packages/core/test/transforms/latin-ascii.property.test.ts` with `P-STR-6` in the name and `numRuns: 500` at least: `latinAscii(s) === s` for ASCII `s`.
  - Planted bug: `latin-ascii` folds the ASCII apostrophe to a typographic quote. Keep it as the test `P-STR-6 catches planted bug: ...`, record its counterexample and seed in the `design.md` table, then restore the real code.
  - Files: `packages/core/test/arbitraries.ts`, `packages/core/test/transforms/latin-ascii.property.test.ts`, `.kiro/specs/structuring-core/design.md`.
  - _Requirements: R4.2, R11.1, R11.2, R11.3, R11.4_

- [x] 17. Property test P-STR-1 never invents (M2-10)
  - **Validates: P-STR-1**
  - Add `multiScript4x35Record` and `packCharset` to `packages/core/test/arbitraries.ts`.
  - Create `packages/core/test/structuring/pipeline.property.test.ts` with `P-STR-1` in the name and `numRuns: 1000` at least: every candidate value is a substring of the NFC input or its declared Transform_Chain applied to one.
  - Planted bug: a candidate value built by concatenating two unrelated spans. Keep it as the test `P-STR-1 catches planted bug: ...`, record its counterexample and seed in the `design.md` table, then restore the real code.
  - Files: `packages/core/test/arbitraries.ts`, `packages/core/test/structuring/pipeline.property.test.ts`, `.kiro/specs/structuring-core/design.md`.
  - _Requirements: R9.10, R11.1, R11.2, R11.3, R11.4_

- [x] 18. Property test P-STR-2 never truncates (M2-10)
  - **Validates: P-STR-2**
  - Add the test to `packages/core/test/structuring/pipeline.property.test.ts` with `P-STR-2` in the name and `numRuns: 1000` at least. Generate lines at each field limit minus one, equal and plus one; assert every proposed value equals the full value its provenance yields and an over-length value produces a `length.exceeded` finding.
  - Planted bug: the value is sliced to the element's maximum length. Keep it as the test `P-STR-2 catches planted bug: ...`, record its counterexample and seed in the `design.md` table, then restore the real code.
  - Files: `packages/core/test/structuring/pipeline.property.test.ts`, `.kiro/specs/structuring-core/design.md`.
  - _Requirements: R9.11, R11.1, R11.2, R11.3, R11.4_

- [x] 19. Property test P-STR-3 determinism (M2-10)
  - **Validates: P-STR-3**
  - Add the test to `packages/core/test/structuring/pipeline.property.test.ts` with `P-STR-3` in the name and `numRuns: 500` at least: two runs of `structureRecord` on the same input, pack version and `transform-table@2` return identical candidates.
  - Planted bug: the registry iteration order is not fixed, so candidates can reorder between runs. Keep it as the test `P-STR-3 catches planted bug: ...`, record its counterexample and seed in the `design.md` table, then restore the real code.
  - Files: `packages/core/test/structuring/pipeline.property.test.ts`, `.kiro/specs/structuring-core/design.md`.
  - _Requirements: R9.12, R11.1, R11.2, R11.3, R11.4_

- [x] 20. Property test P-STR-5 charset or empty (M2-10)
  - **Validates: P-STR-5**
  - Add the test to `packages/core/test/structuring/pipeline.property.test.ts` with `P-STR-5` in the name and `numRuns: 500` at least. Over every pack charset, the Transliteration_Stage output is inside the charset, or the field is empty and the finding `charset.no_deterministic_transform` is recorded.
  - Planted bug: only `latin-ascii` is applied to a Cyrillic value, skipping `iso9-cyrillic`. Keep it as the test `P-STR-5 catches planted bug: ...`, record its counterexample and seed in the `design.md` table, then restore the real code.
  - Files: `packages/core/test/structuring/pipeline.property.test.ts`, `.kiro/specs/structuring-core/design.md`.
  - _Requirements: R10.5, R11.1, R11.2, R11.3, R11.4_

- [x] 21. Add the M2-10 row to `docs/kiro-usage.md` (M2-10)
  - Append a row for the spec creation and the task run with the date, ticket M2-10, surface, what ran, Kiro version and credits used (from `/usage` before and after). This is done outside Kiro after the run, once the credits are known.
  - Files: `docs/kiro-usage.md`.
  - _Requirements: R1.1, R1.2_

- [x] 22. Final validation: run the ticket's Validation Gate (M2-10)
  - From the repo root, run the commands from the Validation Gate of `.github/plan/M2-10-country-detection-transforms.md`:
    - `cd "$(git rev-parse --show-toplevel)"`
    - `make up && make migrate`
    - `node scripts/fetch-chromium-i18n.ts --check`
    - `npx vitest run packages/core/src/transforms packages/core/src/structuring`
    - `npx vitest run apps/server/test/integration/structuring.test.ts`
    - `npx tsc -b`
    - `npx biome check packages/core/src/transforms packages/core/src/structuring apps/server/src/modules/structuring`
    - `./scripts/landing-checks.sh --fast`
  - Also run the `packages/core` tests with the verbose reporter and confirm each of P-STR-1 to P-STR-6 and its planted-bug test appears in the log, and that no `_TBD_` remains in the `design.md` planted-bug table.
  - Fix any failure at its source. Ensure all tests pass, ask the user if questions arise.
  - _Requirements: R7.2, R11.1, R12.3, R13.4_

## Notes

- Every task is required. The steering demands a property test with a planted-bug record for each property, so none are marked optional.
- `provenance.ts` is not edited by any task. `package-lock.json` is not touched.
- Tasks 2 to 5 each register an entry in `table.ts`, and tasks 4 and 5 read the snapshot from task 6, so the waves order them to avoid file conflicts. Task 12 edits `pipeline.ts` after task 11. Tasks 17 to 20 share `pipeline.property.test.ts`, and tasks 15 to 17 share `arbitraries.ts`, so each sits in its own wave.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["6"] },
    { "id": 2, "tasks": ["2"] },
    { "id": 3, "tasks": ["3"] },
    { "id": 4, "tasks": ["4"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8", "9", "10"] },
    { "id": 8, "tasks": ["11"] },
    { "id": 9, "tasks": ["12"] },
    { "id": 10, "tasks": ["13"] },
    { "id": 11, "tasks": ["14"] },
    { "id": 12, "tasks": ["15"] },
    { "id": 13, "tasks": ["16"] },
    { "id": 14, "tasks": ["17"] },
    { "id": 15, "tasks": ["18"] },
    { "id": 16, "tasks": ["19"] },
    { "id": 17, "tasks": ["20"] },
    { "id": 18, "tasks": ["21"] },
    { "id": 19, "tasks": ["22"] }
  ]
}
```
