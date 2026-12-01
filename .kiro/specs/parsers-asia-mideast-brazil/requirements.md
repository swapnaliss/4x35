# Requirements Document

## Introduction

Ticket M2-12 (GitHub issue #34, ADR 0007, ADR 0008) adds the first seven per-country line parsers to the structuring pipeline built by M2-10: Japan, India, China, Singapore, Hong Kong, the United Arab Emirates and Brazil. The pain in these countries is concentrated in district versus town, merged postcode and city, placeholder postcodes and missing postcode systems. The parsers read the NFC lines of one record and return candidates. Each candidate is either a `span` of the input or, for the Brazilian CEP dash only, a `transform` from the closed table. Nothing is invented and nothing is truncated (R6). A field the rules do not settle is not emitted and stays for review.

This spec is a child of `structuring-core` (M2-10). It reuses the Parser interface in `parsers/types.ts` and the pipeline unchanged. Only files under `packages/core/src/structuring/parsers/asia-mideast-brazil/` and the fixture folder change (ticket AC 7).

Out of scope (ticket): Europe and the US (M2-13), dataset lookups including Japan Post romanisation (M2-11), the LLM fallback (M2-14), element placement per message version (M2-06), confidence (M2-15) and accuracy claims (M3-07). The pipeline does not yet carry parser findings or flags to the Proposal; that gap is a backlog item and out of scope.

The properties P-PAR-1 to P-PAR-6 are named in `design.md`. The per-country element tables and their sources (UPU guide, chromium-i18n `fmt`, `lfmt`, `require`, `sub_*`) are held in `design.md`; the requirements below state the behaviours.

## Glossary

- **Parsers_Spec**: the Kiro spec `.kiro/specs/parsers-asia-mideast-brazil/` (`requirements.md`, `design.md`, `tasks.md`).
- **Usage_Log**: `docs/kiro-usage.md`.
- **Parser_Group**: the folder `packages/core/src/structuring/parsers/asia-mideast-brazil/` with `jp.ts`, `in.ts`, `cn.ts`, `sg.ts`, `hk.ts`, `ae.ts`, `br.ts`, `common.ts` and `index.ts`.
- **Group_Index**: `parsers/asia-mideast-brazil/index.ts`, exporting `ASIA_MIDEAST_BRAZIL_PARSERS`, the only place the seven parsers are registered.
- **Country_Parser**: one of JP_Parser, IN_Parser, CN_Parser, SG_Parser, HK_Parser, AE_Parser and BR_Parser. Each implements `Parser` with `id` `parser.<cc>` (lower-case), `version` 1, `countries` `["<CC>"]` and `parse(input)`.
- **JP_Parser**, **IN_Parser**, **CN_Parser**, **SG_Parser**, **HK_Parser**, **AE_Parser**, **BR_Parser**: the Country_Parsers for JP, IN, CN, SG, HK, AE and BR.
- **Group_Parser**: the Parser subtype declared in `common.ts` that adds `analyse(input)`, returning `{candidates, findings, flags}`.
- **Parser_Input**: the `ParserInput` of `parsers/types.ts`: the NFC text, `lines` with offsets, `country`, chromium `format`, `countryLine` and `mtOptionF`.
- **Candidate**: the `Candidate` of `proposal.ts`: an element, a value and provenance.
- **Parser_Finding**: a `Finding` returned by `analyse`, with a rule id, severity and target; for example `parser.hk.placeholder_postcode` with severity `warn` and target null.
- **Candidate_Flag**: a per-candidate record `{element, rule, zipMatch?}` returned by `analyse`: the rule id that produced the candidate and, for `PstCd`, whether the value matches the chromium `zip` pattern.
- **Claim_Set**: the structure in `common.ts` that records the input character ranges already claimed by a candidate and rejects a second candidate that overlaps one.
- **Pre_Processor**: the shared routine in `common.ts` that turns `input.lines` into comma-separated Segments with offsets.
- **Segment**: a comma-separated piece of a retained line, with its offset in the NFC text.
- **Shared_Recognisers**: the recognisers in `common.ts` for PO box, floor, room, building and street.
- **Proposal_Builder**: `buildProposal` in `packages/core/src/proposal.ts`.
- **Postcode_Format_BR**: the Transform_Entry `postcode-format.br` at version 1 in the closed transform table, recorded as `postcode-format.br@1`.
- **Chromium_Snapshot**: `packages/core/data/chromium-i18n/countries.json`.
- **Placeholder_Postcode**: the Hong Kong value `999077`.
- **Landmark_Segment**: an Indian Segment that starts with `Near`, `Nr.`, `Opp.`, `Opposite`, `Behind`, `Beside` or `Next to`.
- **Merged_Postcode**: a PIN written together with the city, such as `MUMBAI 400001` or `Mumbai-400001`.
- **Fixture_Set**: `fixtures/structuring/parsers/{jp,in,cn,sg,hk,ae,br}.jsonl`, hand-written, with fictional parties only.
- **Fixture_Record**: one JSON object per line of a Fixture_Set: `{id, note, country, originalLines, mtOptionF?, countryLine?, expect, empty, findings?}`.
- **Fixture_Test**: the vitest test that runs every Fixture_Record through its Country_Parser.
- **Fixture_Report**: the file `$TMPDIR/parsers-asia-mideast-brazil.json` written by the Fixture_Test.
- **Property_Suite**: the fast-check tests for P-PAR-1 to P-PAR-6, run for each of the seven Country_Parsers.

## Requirements

### Requirement 1: Spec and usage log

**User Story:** As a reviewer, I want the Kiro spec written before the code and logged, so that the work is traceable to the ticket.

#### Acceptance Criteria

1. THE Parsers_Spec SHALL contain `requirements.md` in EARS form, `design.md` and `tasks.md`.
2. THE `design.md` of the Parsers_Spec SHALL give, for each of the seven countries, the element mapping with its source (UPU guide, chromium-i18n `fmt`, `lfmt`, `require` or `sub_*`).
3. THE `design.md` of the Parsers_Spec SHALL name the properties P-PAR-1, P-PAR-2, P-PAR-3, P-PAR-4, P-PAR-5 and P-PAR-6 for every Country_Parser.
4. THE Usage_Log SHALL contain one entry for the creation of the Parsers_Spec with the date, ticket M2-12, surface, what ran, Kiro version and credits used.

### Requirement 2: Parser contract and registration

**User Story:** As a developer, I want the seven parsers to plug into the existing registry, so that the pipeline and its interface stay as M2-10 left them.

#### Acceptance Criteria

1. THE Parser_Group SHALL contain `jp.ts`, `in.ts`, `cn.ts`, `sg.ts`, `hk.ts`, `ae.ts`, `br.ts`, `common.ts` and `index.ts`.
2. THE Group_Index SHALL export `ASIA_MIDEAST_BRAZIL_PARSERS` containing exactly the seven Country_Parsers.
3. THE Country_Parser for country `<CC>` SHALL have `id` `parser.<cc>`, `version` 1 and `countries` `["<CC>"]`.
4. THE Parser_Group SHALL leave every file under `packages/core/src/structuring/` outside `parsers/asia-mideast-brazil/` unchanged, including `parsers/types.ts`, `parsers/registry.ts` and `pipeline.ts`.
5. THE Country_Parser SHALL implement `Parser` and the Group_Parser `analyse(input)`, which returns `{candidates, findings, flags}`.
6. THE `parse` function of each Country_Parser SHALL return the `candidates` that `analyse` returns for the same Parser_Input.
7. THE Country_Parser SHALL perform no I/O and import no framework, SDK or database module.
8. THE `analyse` function SHALL return one Candidate_Flag for each candidate, with the element and the id of the rule that produced the candidate.
9. WHEN the candidate element is `PstCd` and the country has a chromium `zip` pattern, THE `analyse` function SHALL set `zipMatch` in the Candidate_Flag to whether the value matches that pattern.

### Requirement 3: Provenance of every candidate

**User Story:** As a treasury analyst, I want every parsed value traceable to the input, so that nothing is invented.

#### Acceptance Criteria

1. THE Country_Parser SHALL emit only candidates with provenance kind `span` or `transform`.
2. WHEN a candidate has provenance kind `span`, THE Country_Parser SHALL set its value equal to the NFC text sliced by that span.
3. WHEN a candidate has provenance kind `transform`, THE Country_Parser SHALL use only the transform `postcode-format.br@1` and only to insert the CEP dash.
4. THE Country_Parser SHALL emit no candidate with provenance kind `dataset`, `inferred`, `external` or `human`.
5. THE Country_Parser SHALL emit each value whole: no trimming inside a token and no shortening.
6. IF a value exceeds the element's length limit, THEN THE Country_Parser SHALL emit the whole value, so that the Proposal_Builder raises `length.exceeded`.
7. THE Country_Parser SHALL emit no candidate for an element that its rules do not settle.
8. WHEN the Claim_Set already holds a character range, THE Country_Parser SHALL reject any later candidate whose span overlaps that range.
9. FOR ALL generated records, every candidate returned by each Country_Parser SHALL pass the Proposal_Builder replay with `rejected = []` and kind in {`span`, `transform`} (P-PAR-1, at least 1,000 runs per parser).

### Requirement 4: Shared pre-processing

**User Story:** As an AP clerk, I want names, accounts, care-of lines and country lines left out of the address, so that only address text is parsed.

#### Acceptance Criteria

1. THE Pre_Processor SHALL work on `input.lines`.
2. THE Pre_Processor SHALL skip the line whose index equals `countryLine`.
3. THE Pre_Processor SHALL skip every line that starts with `/`.
4. THE Pre_Processor SHALL skip every line that starts with `C/O` or `c/o`, and no Country_Parser SHALL assign a care-of line to an address element.
5. WHERE `mtOptionF` is true, THE Pre_Processor SHALL skip the lines that start with `1/` and SHALL read the lines that start with `2/` and `3/CC/` after the code.
6. WHEN a retained line ends with a token that the country-alias resolution maps to the country of the Country_Parser, THE Pre_Processor SHALL drop that trailing token from the line.
7. THE Pre_Processor SHALL split each retained line into comma-separated Segments and record the offset of each Segment in the NFC text.
8. THE Pre_Processor SHALL keep the offsets so that every candidate span indexes the NFC text of the record.

### Requirement 5: Shared recognisers

**User Story:** As an AP clerk, I want PO boxes, floors, rooms, buildings and streets recognised the same way in every country, so that the same text gives the same element.

#### Acceptance Criteria

1. WHEN a Segment contains `P.O. Box`, `PO BOX`, `P O Box`, `POB` or `Post Box (No.)` followed by a number, THE Shared_Recognisers SHALL propose `PstBx` with the number only.
2. WHEN a Segment contains a floor designator written as `12/F`, `12F`, `G/F`, `Floor 12` or `12th Floor`, THE Shared_Recognisers SHALL propose `Flr` with the designator and without the keyword.
3. WHEN a Segment contains a room designator introduced by `Flat`, `Room`, `Rm`, `Unit`, `Office` or `Suite`, THE Shared_Recognisers SHALL propose `Room` with the designator only.
4. WHEN a Segment contains the keyword Building, Bldg, Tower, Centre, Center, Plaza, House, Mansion, Court or Complex, THE Shared_Recognisers SHALL propose `BldgNm` with the building text of that Segment.
5. WHEN a Segment has the form `<number> <name> <suffix>` with a street suffix such as Road, Rd, Street, St, Avenue, Ave, Lane, Drive, Way, Marg, Lu or Jie, THE Shared_Recognisers SHALL propose `BldgNb` with the number and `StrtNm` with the name and suffix.
6. THE Shared_Recognisers SHALL propose each value as a `span` of the NFC text.

### Requirement 6: Japan (JP_Parser)

**User Story:** As an AP clerk, I want Japanese addresses split into postcode, prefecture, city, ward and town area, so that district and town are not confused.

#### Acceptance Criteria

1. WHEN the record has exactly one token that matches `\d{3}-?\d{4}`, optionally after `〒`, THE JP_Parser SHALL propose `PstCd` with that token as a `span`.
2. IF the record has more than one token that matches `\d{3}-?\d{4}`, THEN THE JP_Parser SHALL propose no `PstCd`.
3. WHEN a Segment contains a Latin word ending in `-ku`, THE JP_Parser SHALL propose `DstrctNm` with that ward token.
4. WHEN a Segment contains a Latin token ending in `-shi` or followed by `City`, THE JP_Parser SHALL propose `TwnNm` with that city text.
5. WHEN a token equals a prefecture name from the chromium `sub_lnames` of JP, with or without `-ken`, `-fu`, `-to` or `Prefecture`, and with macrons folded for the comparison only, THE JP_Parser SHALL propose `CtrySubDvsn` with the token as written.
6. WHEN a prefecture-named token directly follows a ward token and no other city is present, THE JP_Parser SHALL propose `TwnNm` with that token and no `CtrySubDvsn`.
7. WHEN the input is `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001`, THE JP_Parser SHALL propose `TwnNm` `TOKYO`, `DstrctNm` `Bunkyo-ku`, `PstCd` `112-0001` and `TwnLctnNm` `Hakusan`, each as a `span`.
8. WHEN Latin words stand directly before the ward token in its Segment, or a previous Segment remains after removing a leading block number, THE JP_Parser SHALL propose `TwnLctnNm` with that text.
9. THE JP_Parser SHALL leave the chōme-ban-gō block number such as `4-3-2` unassigned and SHALL NOT propose it as `BldgNb`.
10. THE JP_Parser SHALL apply the Shared_Recognisers for building and floor.
11. WHEN the input is in kanji or kana, THE JP_Parser SHALL propose `CtrySubDvsn` for a prefecture from the chromium `sub_keys` of JP, `TwnNm` for a run ending in `市`, `DstrctNm` for a run ending in `区`, and `TwnLctnNm` for the Han run after them up to the first digit or `丁目`, each as a `span` of the kanji text.
12. WHEN the input is in kanji or kana, THE JP_Parser SHALL propose `PstCd` under criteria 6.1 and 6.2.
13. IF the input is in kanji or kana, THEN THE JP_Parser SHALL propose no value written in Latin letters, because romanised values come from Japan Post in M2-11.

### Requirement 7: India (IN_Parser)

**User Story:** As an AP clerk, I want the Indian PIN, city and state separated even when written together, so that a merged `MUMBAI 400001` is not rejected.

#### Acceptance Criteria

1. WHEN the record has exactly one token of six digits bounded by non-digit characters, THE IN_Parser SHALL propose `PstCd` with the six digits as a `span`.
2. IF the record has more than one such six-digit token, THEN THE IN_Parser SHALL propose no `PstCd`.
3. WHEN a Merged_Postcode such as `MUMBAI 400001` or `Mumbai-400001` is present, THE IN_Parser SHALL propose `PstCd` with the six digits and `TwnNm` with the word run directly before the PIN, separated from it by a space or `-`.
4. WHEN the word run directly before the PIN is a state name from the chromium `sub_keys` or `sub_names` of IN, THE IN_Parser SHALL propose it as `CtrySubDvsn` and SHALL NOT propose it as `TwnNm`.
5. WHEN a state name stands before the PIN and another piece stands before the state name, THE IN_Parser SHALL propose that piece as `TwnNm`.
6. IF a state-named piece is the only piece before the PIN, THEN THE IN_Parser SHALL leave `TwnNm` empty.
7. WHEN a Landmark_Segment is present, THE IN_Parser SHALL propose no `StrtNm` and no other element from it.
8. THE IN_Parser SHALL apply the Shared_Recognisers for street, flat, building and PO box.

### Requirement 8: China (CN_Parser)

**User Story:** As an AP clerk, I want Chinese addresses in Latin or Chinese script split into province, city, district and postcode, so that the district is not read as the town.

#### Acceptance Criteria

1. WHEN the record has exactly one token of six digits bounded by non-digit characters, THE CN_Parser SHALL propose `PstCd` with the six digits as a `span`.
2. IF the record has more than one such six-digit token, THEN THE CN_Parser SHALL propose no `PstCd`.
3. WHEN a Latin Segment ends in `District` or `Qu`, THE CN_Parser SHALL propose `DstrctNm` with that text.
4. WHEN a Latin token equals a province name from the chromium `sub_lnames` of CN, with or without `Sheng` or `Province`, THE CN_Parser SHALL propose `CtrySubDvsn` with the token as written.
5. WHEN Beijing, Shanghai, Tianjin or Chongqing is written bare, THE CN_Parser SHALL propose it as `TwnNm` and SHALL NOT propose it as `CtrySubDvsn`.
6. WHEN a place-name piece stands before the postcode or after the district, THE CN_Parser SHALL propose it as `TwnNm` unless another rule has claimed it.
7. THE CN_Parser SHALL apply the Shared_Recognisers for street, including `No. 88 X Road` and `88 X Road`.
8. WHEN the input is in Chinese script, THE CN_Parser SHALL propose `CtrySubDvsn` for a province from the chromium `sub_keys` of CN, `TwnNm` for a run ending in `市`, `DstrctNm` for a run ending in `区`, and `PstCd` under criteria 8.1 and 8.2, each as a `span`.
9. WHEN the Chinese-script run is 北京市, 上海市, 天津市 or 重庆市, THE CN_Parser SHALL propose it as `TwnNm` and SHALL NOT propose it as `CtrySubDvsn`.
10. IF the input is in Chinese script, THEN THE CN_Parser SHALL propose no value written in Latin letters, because no pinyin transform exists.

### Requirement 9: Singapore (SG_Parser)

**User Story:** As an AP clerk, I want the Singapore postcode, block and unit number read correctly, so that `#05-12` becomes floor and unit.

#### Acceptance Criteria

1. WHEN the record contains `SINGAPORE` followed by a six-digit token, THE SG_Parser SHALL propose `TwnNm` `SINGAPORE` and `PstCd` with the six digits, each as a `span`.
2. WHEN a token is written `S123456` or `S(123456)`, THE SG_Parser SHALL propose `PstCd` with the six digits only.
3. WHEN the record has exactly one six-digit token bounded by non-digit characters, THE SG_Parser SHALL propose `PstCd` with those digits.
4. IF the record has more than one six-digit token, THEN THE SG_Parser SHALL propose no `PstCd`.
5. WHEN a Segment starts with `Blk` or `Block` followed by a block number such as `123A`, THE SG_Parser SHALL propose `BldgNb` with the block number and `StrtNm` with the rest of that Segment.
6. WHEN a token is written `#05-12`, THE SG_Parser SHALL propose `Flr` `05` and `Room` `12`, each as a `span`.
7. WHEN a Segment carries a building keyword, THE SG_Parser SHALL propose `BldgNm` under criterion 5.4.
8. IF a line is `SINGAPORE` without a postcode, THEN THE SG_Parser SHALL leave `TwnNm` empty.

### Requirement 10: Hong Kong (HK_Parser)

**User Story:** As an AP clerk, I want Hong Kong addresses to carry no postcode and flag the placeholder `999077`, so that no postcode is invented.

#### Acceptance Criteria

1. THE HK_Parser SHALL propose no `PstCd` for any input.
2. WHEN the record contains `999077`, THE HK_Parser SHALL return the Parser_Finding `parser.hk.placeholder_postcode` with severity `warn` and a null target.
3. WHEN a whole Segment is `Kowloon`, `Hong Kong Island` or `New Territories`, THE HK_Parser SHALL propose it as `CtrySubDvsn`.
4. WHEN a whole Segment equals a name from a closed list of the 18 districts and of localities including Central, Sheung Wan, Causeway Bay, Tsim Sha Tsui, Mong Kok, Kowloon Bay, Hung Hom, Quarry Bay and North Point, THE HK_Parser SHALL propose it as `TwnNm`.
5. WHEN a Segment contains `Flat`, `Room` or `Unit` with a designator, THE HK_Parser SHALL propose `Room` with the designator only.
6. WHEN a Segment contains a floor written `12/F`, THE HK_Parser SHALL propose `Flr` with the designator without the keyword.
7. WHEN a Segment carries a building keyword, THE HK_Parser SHALL propose `BldgNm` under criterion 5.4.
8. THE HK_Parser SHALL apply the Shared_Recognisers for street.

### Requirement 11: United Arab Emirates (AE_Parser)

**User Story:** As an AP clerk, I want a PO box read as a PO box and never as a postcode, so that the UAE's lack of postcodes is respected.

#### Acceptance Criteria

1. THE AE_Parser SHALL propose no `PstCd` for any input.
2. WHEN a Segment contains `P.O. Box` or `PO Box` followed by a number, THE AE_Parser SHALL propose `PstBx` with the number only.
3. WHEN the input is `PO BOX 12345 DUBAI`, THE AE_Parser SHALL propose `PstBx` `12345` and no `PstCd`.
4. WHEN a whole piece equals an emirate name from the chromium `sub_lnames` of AE, or `Emirate of <name>`, THE AE_Parser SHALL propose it as `CtrySubDvsn`.
5. THE AE_Parser SHALL leave `TwnNm` empty, because the chromium format of AE has no locality line.
6. THE AE_Parser SHALL apply the Shared_Recognisers for room (office), floor, building and street.

### Requirement 12: Brazil (BR_Parser)

**User Story:** As an AP clerk, I want the CEP, city, state, street and number read from Brazilian lines, so that `CIDADE - UF` gives town and state.

#### Acceptance Criteria

1. WHEN the record has exactly one token that matches `\d{5}-?\d{3}`, THE BR_Parser SHALL propose `PstCd` for it.
2. WHEN the CEP token has a dash, THE BR_Parser SHALL propose `PstCd` with provenance `span`.
3. WHEN the CEP token has no dash, THE BR_Parser SHALL propose `PstCd` with provenance `transform` and transform `postcode-format.br@1`, and SHALL insert the dash only through that transform.
4. IF the CEP token is written with a dot, such as `01.310-100`, THEN THE BR_Parser SHALL leave `PstCd` empty.
5. IF the record has more than one token that matches `\d{5}-?\d{3}`, THEN THE BR_Parser SHALL propose no `PstCd`.
6. WHEN a line is written `CIDADE - UF`, `CIDADE/UF` or `CIDADE UF` and the UF is a subdivision key from the chromium `sub_keys` of BR, THE BR_Parser SHALL propose `TwnNm` with the city and `CtrySubDvsn` with the UF, each as a `span`.
7. WHEN a Segment starts with `Rua`, `R.`, `Avenida`, `Av.`, `Alameda`, `Travessa`, `Praça`, `Estrada`, `Rodovia` or `Largo` and ends with `, 123`, THE BR_Parser SHALL propose `StrtNm` with the street name including its type word and `BldgNb` with the number.
8. WHEN the number is `s/n`, THE BR_Parser SHALL propose no `BldgNb`.
9. WHEN a bairro is written `- Bela Vista` after the street number, as `Bairro X`, or as the single-Segment line directly before the city line, THE BR_Parser SHALL propose `DstrctNm` with the bairro name.
10. WHEN a Segment contains `Apto`, `Sala` or `Conj.` with a designator, THE BR_Parser SHALL propose `Room` with the designator only.
11. WHEN a Segment contains a floor written `5º andar`, THE BR_Parser SHALL propose `Flr` `5º`.

### Requirement 13: Never truncate and word boundaries

**User Story:** As a payroll specialist, I want every value kept whole, so that over-length data is a finding and not a silent cut.

#### Acceptance Criteria

1. FOR ALL generated records, every candidate of each Country_Parser SHALL have a value equal to the full source slice of its span (P-PAR-2, at least 1,000 runs per parser).
2. FOR ALL generated records in a space-delimited script, no candidate span SHALL start or end inside a word (P-PAR-2).
3. FOR ALL generated records with a town, district or street piece of up to 4 x 35 characters, THE Country_Parser SHALL return that piece whole when it emits a candidate for it (P-PAR-2).

### Requirement 14: Determinism, robustness, disjointness and silence

**User Story:** As a reviewer, I want the parsers proved total and deterministic by property tests, so that no input crashes the pipeline or changes the result.

#### Acceptance Criteria

1. FOR ALL generated Parser_Inputs, THE Country_Parser SHALL return identical candidates, findings and flags for the same input and for a structurally cloned copy of it (P-PAR-3, at least 300 runs per parser).
2. FOR ALL string arrays of up to 4 lines of 35 characters in any script, including full Unicode, THE Country_Parser SHALL return without throwing within 50 ms (P-PAR-4, at least 300 runs per parser).
3. FOR ALL generated records, THE Country_Parser SHALL return candidate source ranges that are pairwise disjoint (P-PAR-5, at least 300 runs per parser).
4. FOR ALL generated records, THE Country_Parser SHALL emit only the elements named for its country in Requirements 6 to 12 (P-PAR-6, at least 300 runs per parser).
5. FOR ALL generated records, THE HK_Parser and THE AE_Parser SHALL emit no `PstCd` (P-PAR-6).
6. FOR ALL generated records made of words outside every rule's vocabulary, THE Country_Parser SHALL emit no candidate (P-PAR-6).
7. FOR ALL generated kanji-only JP records, THE JP_Parser SHALL emit no value written in Latin letters (P-PAR-6).
8. FOR ALL generated records with a postcode token, removing that token from the input SHALL remove `PstCd` from the candidates (P-PAR-6).

### Requirement 15: Property tests

**User Story:** As a reviewer, I want each invariant proved by a property test that can fail, so that the tests are worth trusting.

#### Acceptance Criteria

1. THE Property_Suite SHALL contain one fast-check test per property P-PAR-1 to P-PAR-6 for each of the seven Country_Parsers, with the property ID in the test name.
2. THE Property_Suite SHALL generate inputs with domain arbitraries, not bare `fc.string()`, containing whitespace runs of three or more, tabs, non-breaking spaces, NFC and NFD forms, Unicode letters from the countries in scope (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics) and line lengths around 15, 16, 17, 34, 35, 36, 69, 70 and 71.
3. THE Property_Suite SHALL run at least 1,000 runs for P-PAR-1 and P-PAR-2 and at least 300 runs for P-PAR-3, P-PAR-4, P-PAR-5 and P-PAR-6.
4. FOR EACH property, THE Parsers_Spec SHALL record one planted bug that the property fails on, with its counterexample and seed, before the real code is restored.

### Requirement 16: Fixtures and fixture report

**User Story:** As a developer, I want hand-written synthetic fixtures per country with expected fields, including fields left empty, so that behaviour on messy MT-style input is checked and measured.

#### Acceptance Criteria

1. THE Fixture_Set SHALL contain one file per country, `fixtures/structuring/parsers/{jp,in,cn,sg,hk,ae,br}.jsonl`, with at least 15 Fixture_Records each.
2. THE Fixture_Set SHALL contain fictional parties only and SHALL be written independently of the M2-24 generator templates (ADR 0020).
3. THE Fixture_Set SHALL contain, for each country, at least 3 Fixture_Records whose `empty` list is not empty.
4. THE Fixture_Set SHALL contain, for each country, messy MT-style Fixture_Records covering all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
5. EACH Fixture_Record SHALL have the fields `id`, `note`, `country`, `originalLines`, `expect` and `empty`, and MAY have `mtOptionF`, `countryLine` and `findings`.
6. THE `expect` field of a Fixture_Record SHALL map an element name to a span value string, or to `{value, kind: "transform", transform}`.
7. WHEN the Fixture_Test runs a Fixture_Record, THE Fixture_Test SHALL require the produced fields to equal `expect` exactly, SHALL require no produced candidate for each element in `empty`, and SHALL require the Parser_Findings to equal `findings` when present.
8. WHEN the input is `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001`, THE Fixture_Set SHALL record `TwnNm` `TOKYO`, `DstrctNm` `Bunkyo-ku` and `PstCd` `112-0001`, all `span`.
9. THE Fixture_Set SHALL contain a kanji-only JP Fixture_Record whose expected result has no Latin value.
10. THE Fixture_Set SHALL contain an HK Fixture_Record with `999077` that expects no `PstCd` and the finding `parser.hk.placeholder_postcode`.
11. THE Fixture_Set SHALL contain an AE Fixture_Record with `PO BOX 12345 DUBAI` that expects `PstBx` `12345` and no `PstCd`.
12. WHEN the Fixture_Test finishes, THE Fixture_Test SHALL write the Fixture_Report with per-field exact-match counts and n per country, and SHALL print it.
13. THE Fixture_Report SHALL state no accuracy claim beyond the counts and n.
