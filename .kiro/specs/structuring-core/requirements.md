# Requirements Document

## Introduction

Ticket M2-10 (ADR 0007, ADR 0008, ADR 0018) replaces the country-only stage of M1-07 with the first real structuring pipeline: NFC, country detection, chromium-i18n country formats, a parser registry, a dataset port, an LLM port, transliteration where the pack charset requires it, and the Proposal constructor. It also upgrades the closed transform table to `transform-table@2` and commits a chromium-i18n snapshot. The pipeline never invents a value (R6) and never truncates one; Unicode input is kept and the pack charset is met only through the closed table (R7).

Out of scope (ticket): country parsers (M2-12, M2-13), dataset lookups (M2-11), the LLM step (M2-14) and confidence (M2-15). Romanising Japanese, Chinese, Devanagari or Arabic text is out of scope: no deterministic transform exists, so those fields stay for review.

The spec's properties P-STR-1 to P-STR-6 are named in `design.md`; each requirement below that states an invariant says which one.

## Glossary

- **Structuring_Spec**: the Kiro spec `.kiro/specs/structuring-core/` (`requirements.md`, `design.md`, `tasks.md`).
- **Usage_Log**: `docs/kiro-usage.md`.
- **Transform_Table**: the closed, versioned table of named pure transforms in `packages/core/src/transforms/table.ts`, version string `transform-table@2`. `packages/core/src/transforms.ts` re-exports it.
- **Transform_Entry**: one entry of the Transform_Table, identified by `id` and `version`. Entries are `nfc`, `whitespace.collapse`, `case.upper`, `iso9-cyrillic`, `latin-ascii`, `country-alias` and one `postcode-format.<cc>` per supported country, each at version 1.
- **Transform_Chain**: an ordered list of Transform_Entries applied one after another, recorded in `transform` provenance by a chain id: members written `id@version` joined by `>` (for example `iso9-cyrillic@1>latin-ascii@1`), with version 2 (the Transform_Table version).
- **Chain_Resolver**: the functions `getTransform` (resolves an id and version, including a chain id, to the composed transform) and `transformChain` (returns the ordered members of a chain id).
- **ISO9_Transform**: the Transform_Entry `iso9-cyrillic`: ISO 9:1995 transliteration of the Cyrillic letters of Russian, Ukrainian, Belarusian, Bulgarian, Serbian and Macedonian plus the historic letters ѣ, ѫ, ѳ and ѵ, output in NFC; other characters are unchanged.
- **ISO9_Decoder**: the inverse function of the ISO9_Transform used to test reversibility.
- **Latin_ASCII_Transform**: the Transform_Entry `latin-ascii`: ICU-style folding that decomposes text, drops combining marks on Latin letters, maps letters without a decomposition through a closed table (for example ß to ss, Æ to AE, Ø to O, Đ to D, Ł to L, Þ to TH) and folds typographic punctuation; anything else is unchanged.
- **Postcode_Format_Transform**: a Transform_Entry `postcode-format.<cc>` with one rule per country: strip a CEPT prefix such as `D-` when the rest matches the chromium `zip` pattern; Brazil CEP NNNNNNNN to NNNNN-NNN; NL 1234AB to 1234 AB; GB a space before the inward code.
- **Country_Alias_Transform**: the Transform_Entry `country-alias`: maps an ISO 3166 alpha-2 code (any case), an alpha-3 code, the chromium-i18n `name` of every country, or an alias from a closed committed list (for example `UK`, `U.K.`, `P.R. CHINA`, `HONGKONG`, `UAE`, and country names in other languages) to the alpha-2 code; any other text maps to itself.
- **Alias_Table**: the closed committed list of aliases used by the Country_Alias_Transform, versioned with the Transform_Table.
- **Chromium_Snapshot**: `packages/core/data/chromium-i18n/countries.json`, the committed copy of the chromium-i18n address data with its retrieval date and source URL.
- **Snapshot_Fetcher**: `scripts/fetch-chromium-i18n.ts`.
- **Snapshot_Fields**: `key`, `name`, `fmt`, `lfmt`, `require`, `upper`, `zip`, `zipex`, `sub_keys`, `sub_names`, `sub_lnames`, `sub_isoids`.
- **Country_Detector**: the pure function in `packages/core/src/structuring/country.ts`.
- **Mapped_Country_Field**: a country value the input format already labels as a country: a CSV country column, a pain.001 `Ctry` element, or the code of an MT101 option F `3/CC/` line.
- **Explicit_Signal**: a Mapped_Country_Field, or an ISO code or alias found as a whole line or as the last token of one of the last two non-empty lines.
- **Postcode_Shape_Signal**: a postcode token on one of the last two non-empty lines whose shape matches the chromium `zip` pattern of exactly one country.
- **Structuring_Pipeline**: the pure function in `packages/core/src/structuring/pipeline.ts`.
- **Parser_Registry**: `packages/core/src/structuring/parsers/registry.ts`, with the parser interface in `parsers/types.ts`. It imports the group indexes `parsers/asia-mideast-brazil/index.ts` and `parsers/europe-us/index.ts`, each an empty list in this ticket.
- **Dataset_Port**: the no-op interface called after the parsers; it receives the country, the candidates and the NFC lines.
- **LLM_Port**: the no-op interface called after the Dataset_Port, only for records the deterministic stages left incomplete.
- **Transliteration_Stage**: the pipeline stage that applies Transform_Chains to span or transform candidates when the pack `charset` requires it.
- **Pack_Charset**: the `charset` id of the chosen rule pack (`cbpr-plus`, `sepa-latin` or `swift-x`).
- **Proposal_Builder**: `buildProposal` in `packages/core/src/proposal.ts`, the only way to make a Proposal. It gains an optional findings argument.
- **Pipeline_Findings**: `country.conflict`, `country.unknown` and `charset.no_deterministic_transform`.
- **Structuring_Job**: the pg-boss job kind `structuring.country`, in `apps/server/src/modules/structuring/`, keyed (batch, pack, step, chunk).
- **Record_Location**: the stored location of a record (CSV cell location with column headers, pain.001 `lineElements`, MT101 option F).
- **Country_Fixtures**: `fixtures/structuring/country/*.jsonl`, with fictional parties only.
- **Check_Mode**: `node scripts/fetch-chromium-i18n.ts --check`.
- **Property_Suite**: the fast-check tests for P-STR-1 to P-STR-6 over generated multi-script 4 x 35 inputs.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a reviewer, I want the Kiro spec written before the code and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Structuring_Spec SHALL contain `requirements.md` in EARS form, `design.md` naming the properties P-STR-1, P-STR-2, P-STR-3, P-STR-4, P-STR-5 and P-STR-6, and `tasks.md`.
2. THE Usage_Log SHALL contain one entry for the creation of the Structuring_Spec with the date, ticket M2-10, surface, what ran, Kiro version and credits used.

### Requirement 2: Transform table v2 and chains

**User Story:** As a treasury analyst, I want every transform to come from a closed, versioned table, so that each value is provable from the input.

#### Acceptance Criteria

1. THE Transform_Table SHALL have the version string `transform-table@2` and contain exactly the Transform_Entries `nfc`, `whitespace.collapse`, `case.upper`, `iso9-cyrillic`, `latin-ascii`, `country-alias` and one `postcode-format.<cc>` entry for each country with a postcode rule, each at version 1.
2. THE Transform_Table SHALL keep the entries `nfc@1`, `whitespace.collapse@1` and `case.upper@1` with the behaviour they have in transform-table v1.
3. THE Core_Package SHALL re-export the Transform_Table from `packages/core/src/transforms.ts` and leave `packages/core/src/provenance.ts` unedited except for registering a new entry id if the constructor needs it.
4. WHEN a candidate carries `transform` provenance with a chain id, THE Chain_Resolver SHALL resolve the id to the composition of its members in order, so that the Proposal_Builder replays the whole chain on the source span.
5. WHEN `transformChain` receives a chain id, THE Chain_Resolver SHALL return its members in application order.
6. IF a chain id names a member that is not in the Transform_Table, or has a version other than 2, THEN THE Chain_Resolver SHALL resolve nothing, and THE Proposal_Builder SHALL reject the candidate with reason `transform.unknown`.
7. THE Transform_Table SHALL be pure: each Transform_Entry SHALL return the same output for the same input and perform no I/O.

### Requirement 3: ISO 9 Cyrillic transliteration

**User Story:** As an AP clerk, I want Cyrillic addresses transliterated by a published standard, so that the Latin value is provable and reversible.

#### Acceptance Criteria

1. WHEN the ISO9_Transform receives text, THE ISO9_Transform SHALL replace each Cyrillic letter of Russian, Ukrainian, Belarusian, Bulgarian, Serbian and Macedonian and the historic letters ѣ, ѫ, ѳ and ѵ with its ISO 9:1995 Latin equivalent, return the result in NFC and leave every other character unchanged.
2. FOR ALL strings of those Cyrillic letters, THE ISO9_Decoder applied to the ISO9_Transform output SHALL return the original string (P-STR-4, at least 500 runs).

### Requirement 4: Latin-ASCII folding

**User Story:** As a payroll specialist, I want accented Latin text folded to the ASCII the pack charset allows, so that deterministic values replace letters the bank cannot take.

#### Acceptance Criteria

1. WHEN the Latin_ASCII_Transform receives text, THE Latin_ASCII_Transform SHALL decompose the text, drop the combining marks on Latin letters, map letters without a decomposition through its closed table (including ß to ss, Æ to AE, Ø to O, Đ to D, Ł to L, Þ to TH) and fold typographic punctuation, and leave every other character unchanged.
2. FOR ALL ASCII strings, THE Latin_ASCII_Transform SHALL return the input unchanged (P-STR-6, at least 500 runs).

### Requirement 5: Postcode format transforms

**User Story:** As an AP clerk, I want postcodes written in each country's usual shape through a closed rule, so that the format change is explainable.

#### Acceptance Criteria

1. WHEN a Postcode_Format_Transform receives a postcode with a CEPT prefix such as `D-` and the remainder matches the chromium `zip` pattern of that country, THE Postcode_Format_Transform SHALL return the remainder.
2. WHEN `postcode-format.BR` receives eight digits, THE Postcode_Format_Transform SHALL return them in the form NNNNN-NNN.
3. WHEN `postcode-format.NL` receives four digits followed by two letters, THE Postcode_Format_Transform SHALL return the four digits, one space and the two letters.
4. WHEN `postcode-format.GB` receives a postcode without the space before the inward code, THE Postcode_Format_Transform SHALL insert one space before the inward code.
5. IF a Postcode_Format_Transform receives text that does not match its rule, THEN THE Postcode_Format_Transform SHALL return the text unchanged.

### Requirement 6: Country alias transform

**User Story:** As an AP clerk, I want country names and aliases mapped to an ISO code through a closed list, so that no country is guessed.

#### Acceptance Criteria

1. WHEN the Country_Alias_Transform receives an ISO 3166 alpha-2 code in any case, an alpha-3 code, the chromium-i18n `name` of a country, or an entry of the Alias_Table, THE Country_Alias_Transform SHALL return the alpha-2 code of that country.
2. THE Alias_Table SHALL include `UK`, `U.K.`, `P.R. CHINA`, `HONGKONG` and `UAE` and country names in languages other than English, and SHALL be versioned with the Transform_Table.
3. IF the Country_Alias_Transform receives text that is not a code, a chromium-i18n `name` or an Alias_Table entry, THEN THE Country_Alias_Transform SHALL return the text unchanged, so that a non-alias never equals a proposed value.
4. FOR EACH entry of the Alias_Table, a unit test SHALL assert the alpha-2 code it maps to (ADR 0008).
5. THE Country_Alias_Transform SHALL have provenance kind `transform` when used, so that it is auto-approvable when validators agree.

### Requirement 7: chromium-i18n snapshot

**User Story:** As a developer, I want a committed, checkable copy of the chromium-i18n address data, so that country formats work offline and the source is attributed.

#### Acceptance Criteria

1. WHEN the Snapshot_Fetcher runs, THE Snapshot_Fetcher SHALL read the country index at `https://chromium-i18n.appspot.com/ssl-address/data`, download every country and the defaults record `ZZ`, keep the Snapshot_Fields and write the Chromium_Snapshot with the retrieval date and source URL.
2. WHEN Check_Mode runs, THE Snapshot_Fetcher SHALL parse the committed Chromium_Snapshot without network access and confirm a `zip` pattern for JP, IN, CN, SG, BR, DE, GB, US, FR, NL, ES and IT.
3. WHEN Check_Mode runs, THE Snapshot_Fetcher SHALL record that HK and AE have no `zip` pattern.
4. IF the committed Chromium_Snapshot cannot be parsed or lacks a required `zip` pattern, THEN THE Snapshot_Fetcher SHALL exit with a non-zero status and name the failing country.
5. THE NOTICE file SHALL name chromium-i18n and its licence CC-BY 4.0.

### Requirement 8: Country detection

**User Story:** As an AP clerk, I want the country found from the input only, so that no country is invented.

#### Acceptance Criteria

1. WHEN a Mapped_Country_Field is present, THE Country_Detector SHALL use it as an Explicit_Signal with provenance `span` when the text is already the alpha-2 code, else `transform` through `country-alias` or `case.upper`.
2. WHEN an ISO code or alias appears as a whole line or as the last token of one of the last two non-empty lines, THE Country_Detector SHALL use it as an Explicit_Signal with provenance `span` or `transform` through `country-alias`.
3. IF an upper-case two-letter last token follows a comma and is a subdivision key of a country whose format writes the subdivision after the town (for example the US state code CA), THEN THE Country_Detector SHALL not treat that token as a country signal.
4. WHERE no Explicit_Signal is found and a Postcode_Shape_Signal matches exactly one country, THE Country_Detector SHALL propose `Ctry` with provenance `inferred` and rule id `country.postcode-shape`.
5. WHEN a CEPT prefix such as `D-` precedes the postcode token, THE Country_Detector SHALL narrow the Postcode_Shape_Signal to the country of that prefix.
6. WHEN a subdivision key precedes the postcode token, THE Country_Detector SHALL narrow the Postcode_Shape_Signal to the countries that have that subdivision key.
7. IF Explicit_Signals name two different countries, THEN THE Country_Detector SHALL propose no `Ctry` and report the finding `country.conflict`.
8. IF no signal is found, THEN THE Country_Detector SHALL propose no `Ctry` and report the finding `country.unknown`.
9. IF a postcode shape matches the `zip` patterns of two or more countries and no narrowing applies, THEN THE Country_Detector SHALL propose no `Ctry`.
10. WHEN the input is `P.R. CHINA` as a country line, THE Country_Detector SHALL propose `Ctry` `CN` with provenance `transform` and entry `country-alias`.
11. WHEN the only signal is a German postcode shape such as `D-10115`, THE Country_Detector SHALL propose `Ctry` `DE` with provenance `inferred`.
12. WHEN the last line is `DE` and an earlier line among the last two is `FRANCE`, THE Country_Detector SHALL propose no `Ctry` and report `country.conflict`.
13. THE Country_Detector SHALL perform no I/O.

### Requirement 9: Pipeline skeleton

**User Story:** As a developer, I want a staged pipeline with ports, so that M2-11 to M2-15 plug in without changing it.

#### Acceptance Criteria

1. THE Structuring_Pipeline SHALL run these stages in order: NFC, country detection, country format, Parser_Registry, Dataset_Port, LLM_Port, Transliteration_Stage, Proposal_Builder.
2. WHEN the country is known, THE Structuring_Pipeline SHALL read the chromium `fmt` and `require` of that country from the Chromium_Snapshot; WHEN the country is unknown, THE Structuring_Pipeline SHALL read the `ZZ` defaults record.
3. THE Parser_Registry SHALL import the two group indexes `parsers/asia-mideast-brazil/index.ts` and `parsers/europe-us/index.ts`, each an empty list in this ticket, so that M2-12 and M2-13 add parsers without editing the registry or the pipeline.
4. THE Dataset_Port SHALL be a no-op that receives the country, the candidates and the NFC lines.
5. THE LLM_Port SHALL be a no-op that is called only for records the deterministic stages left incomplete.
6. THE Structuring_Pipeline SHALL pass every candidate through the Proposal_Builder as the last stage.
7. THE Structuring_Pipeline SHALL never propose a candidate whose value is empty or whitespace-only.
8. THE Proposal_Builder SHALL accept an optional findings argument and include those findings in the Proposal.
9. THE Structuring_Pipeline SHALL report only the Pipeline_Findings it names: `country.conflict`, `country.unknown` and `charset.no_deterministic_transform`.
10. FOR ALL generated records, every candidate value SHALL be a substring of the NFC input or the declared Transform_Chain applied to one (P-STR-1, at least 1,000 runs).
11. FOR ALL generated records, every proposed value SHALL equal the full value its provenance yields, with no characters removed to meet a length limit; an over-length value SHALL produce a finding (P-STR-2, at least 1,000 runs).
12. FOR ALL generated records, THE Structuring_Pipeline SHALL return identical candidates for the same input, pack version and transform-table version (P-STR-3, at least 500 runs).

### Requirement 10: Transliteration for the pack charset

**User Story:** As a payroll specialist, I want values brought into the pack charset only by deterministic transforms, so that nothing is guessed.

#### Acceptance Criteria

1. WHILE the Pack_Charset requires a value to be inside its set, THE Transliteration_Stage SHALL apply Transform_Chains only to span or transform candidates.
2. WHEN a Cyrillic value is outside the Pack_Charset, THE Transliteration_Stage SHALL apply the chain `iso9-cyrillic@1>latin-ascii@1` and record both entry ids in the provenance.
3. WHEN a Latin value is outside the Pack_Charset, THE Transliteration_Stage SHALL apply `latin-ascii@1`.
4. IF a value is still outside the Pack_Charset after the chain, such as a kanji town, THEN THE Transliteration_Stage SHALL leave the field empty and report the finding `charset.no_deterministic_transform`.
5. FOR ALL generated values, the output of the Transliteration_Stage SHALL be inside the Pack_Charset or the field SHALL be empty with the finding `charset.no_deterministic_transform` (P-STR-5, at least 500 runs).
6. THE Transliteration_Stage SHALL use no transliteration outside the Transform_Table (ADR 0018).

### Requirement 11: Property tests

**User Story:** As a reviewer, I want each invariant proved by a property test that can fail, so that the tests are worth trusting.

#### Acceptance Criteria

1. THE Property_Suite SHALL contain one fast-check test per property P-STR-1 to P-STR-6, with the property ID in the test name.
2. THE Property_Suite SHALL generate 4 x 35 inputs with domain arbitraries containing Latin, accented Latin, Cyrillic, CJK, Devanagari and Arabic text, whitespace runs, tabs, non-breaking spaces, and NFC and NFD forms, with line lengths around 15, 16, 17, 34, 35, 36, 69, 70 and 71.
3. THE Property_Suite SHALL run at least 1,000 runs for P-STR-1 and P-STR-2 and at least 500 runs for P-STR-3, P-STR-4, P-STR-5 and P-STR-6.
4. FOR EACH property, THE Structuring_Spec SHALL record one planted bug that the property fails on, with its counterexample and seed.

### Requirement 12: Fixtures

**User Story:** As a developer, I want synthetic fixtures of every country signal, so that detection is tested on all of them.

#### Acceptance Criteria

1. THE Country_Fixtures SHALL contain fictional parties only, covering a country by code, by name in several languages, by alias, by postcode shape only, conflicting signals and no signal.
2. THE Country_Fixtures SHALL contain Cyrillic, accented Latin, CJK, Devanagari and Arabic text.
3. WHEN the Country_Detector runs on each fixture, THE Country_Detector SHALL return the expected `Ctry` and provenance kind recorded in that fixture.

### Requirement 13: Structuring job

**User Story:** As an AP clerk, I want uploaded records run through the pipeline, so that proposals carry their provenance.

#### Acceptance Criteria

1. WHEN the Structuring_Job runs a chunk, THE Structuring_Job SHALL run the Structuring_Pipeline for each pending record instead of the country-only stage, keep the job kind `structuring.country`, and keep the job key (batch, pack, step, chunk).
2. THE Structuring_Job SHALL derive the Mapped_Country_Field from the Record_Location: the CSV column header `country`, the pain.001 `lineElements` entry `Ctry`, or the MT101 option F country code.
3. THE Structuring_Job SHALL live in `apps/server/src/modules/structuring/`.
4. WHEN the integration test runs the Structuring_Job on an uploaded CSV fixture, THE Structuring_Job SHALL store Proposals whose every field passes the Proposal_Builder.
5. WHEN the Structuring_Job runs the same chunk again, THE Structuring_Job SHALL write no duplicate rows.
