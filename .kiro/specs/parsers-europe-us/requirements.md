# Requirements Document

## Introduction

Ticket M2-13 (ADR 0007) adds the per-country line parsers for Germany, the United Kingdom, the United States, France, the Netherlands, Spain and Italy to the structuring pipeline. This spec is a child of `structuring-core` (M2-10): it uses that spec's `Parser` interface, Parser_Registry, pipeline and Proposal_Builder unchanged, and it adds parsers only in the `parsers/europe-us/` folder that M2-10 created empty.

Every value a parser proposes is a `span` of the NFC input, or a `transform` through `postcode-format.<cc>@1` from the closed table (ADR 0008). Nothing is invented, expanded, corrected or truncated: `Str.` stays `Str.`. An element the parser cannot settle is left empty and goes to review.

Out of scope (ticket): JP, IN, CN, SG, HK, AE and BR (M2-12), dataset lookups (M2-11), the LLM fallback (M2-14), expanding abbreviations and correcting spelling.

The spec's properties P-PAR-1 to P-PAR-6 are named in `design.md`. Each requirement below lists the ticket acceptance criteria (AC 1 to 7) it traces to.

## Glossary

- **Europe_US_Parsers**: the seven parsers `parser.de`, `parser.gb`, `parser.us`, `parser.fr`, `parser.nl`, `parser.es` and `parser.it`, each `{id, version: 1, countries: ["<CC>"], parse}`, in `packages/core/src/structuring/parsers/europe-us/`.
- **Parsers_Index**: `packages/core/src/structuring/parsers/europe-us/index.ts`, exporting `EUROPE_US_PARSERS` in the order DE, GB, US, FR, NL, ES, IT.
- **Parser_Common**: `packages/core/src/structuring/parsers/europe-us/common.ts`, the helpers shared by the Europe_US_Parsers.
- **Parser_Interface**: the `Parser` and `ParserInput` types in `packages/core/src/structuring/parsers/types.ts` (M2-10).
- **Parser_Input**: the `ParserInput` a parser receives: NFC `text`, `lines`, `country`, `format`, `countryLine` and `mtOptionF`.
- **Parsers_Spec**: the Kiro spec `.kiro/specs/parsers-europe-us/` (`requirements.md`, `design.md`, `tasks.md`).
- **Structuring_Spec**: the parent spec `.kiro/specs/structuring-core/`.
- **Usage_Log**: `docs/kiro-usage.md`.
- **Candidate**: the `Candidate` of `packages/core/src/proposal.ts`: element, value and provenance.
- **Proposal_Builder**: `buildProposal`, the only way to make a Proposal; it raises `length.exceeded` for an over-length value.
- **Span_Candidate**: a Candidate with `span` provenance whose value is an exact slice of the Parser_Input `text`.
- **Transform_Candidate**: a Candidate with `transform` provenance `postcode-format.<cc>@1` over a source span of the Parser_Input `text`.
- **Postcode_Format_Transform**: the table entry `postcode-format.<cc>@1` (M2-10). It changes a postcode only into a form the chromium `zip` pattern accepts. For DE it strips only the CEPT prefix `D-`.
- **Chromium_Snapshot**: `packages/core/data/chromium-i18n/countries.json` (M2-10): `fmt`, `require`, `upper`, `zip` and `sub_keys` per country.
- **Anchor**: the postcode plus town of a record, found by a parser on one line or across two adjacent lines.
- **Settled_Anchor**: exactly one distinct Anchor in the record.
- **Unsettled_Element**: an element for which a parser has zero or two or more distinct candidate values.
- **Excluded_Line**: a line a parser never parses: the `countryLine`, a whole line that resolves to a country, an account line (starts with `/`), a `C/O` or `c/o` line, and MT option F lines `1/` and `4/` to `8/`.
- **Option_F_Content**: for MT101 option F, the text after `2/` on a `2/` line and after `3/CC/` on a `3/` line.
- **Country_Fixture**: one line of `fixtures/structuring/parsers/<cc>.jsonl`: a hand-written synthetic input and its expected fields, or an expected empty result.
- **Fixture_Test**: `packages/core/src/structuring/parsers/europe-us/fixtures.test.ts`.
- **Fixture_Report**: `$TMPDIR/parsers-europe-us.json`, written by the Fixture_Test to `os.tmpdir()`, with `n`, `passed` and `leftEmpty` per country.
- **Property_Suite**: `packages/core/src/structuring/parsers/europe-us/parsers.property.test.ts`, the fast-check tests for P-PAR-1 to P-PAR-6.
- **Example_Suite**: `packages/core/src/structuring/parsers/europe-us/examples.test.ts`, the named acceptance-criteria examples.

## Requirements

### R1: Spec and usage log (AC 1)

**User Story:** As a reviewer, I want the Kiro spec and its log entry in the repo, so that the parsers are built from a written mapping.

#### Acceptance Criteria

1. THE Parsers_Spec SHALL contain `requirements.md`, `design.md`, `tasks.md` and `.config.kiro` at `.kiro/specs/parsers-europe-us/`.
2. THE Parsers_Spec design SHALL give, for each of DE, GB, US, FR, NL, ES and IT, the element mapping with its source (the UPU country guide and the chromium-i18n `fmt` or `zip` pattern).
3. THE Parsers_Spec design SHALL name the properties P-PAR-1, P-PAR-2, P-PAR-3, P-PAR-4, P-PAR-5 and P-PAR-6, each as a property for all seven Europe_US_Parsers.
4. THE Usage_Log SHALL contain a row for the creation of the Parsers_Spec with the date, ticket M2-13, surface, what ran, Kiro version and credits used.

### R2: Registration and change scope (AC 7)

**User Story:** As a maintainer, I want the parsers registered in one folder, so that M2-10's registry and pipeline stay untouched.

#### Acceptance Criteria

1. THE Parsers_Index SHALL export `EUROPE_US_PARSERS` containing the Europe_US_Parsers in the order DE, GB, US, FR, NL, ES, IT.
2. THE Europe_US_Parsers SHALL each declare `id` `parser.<cc>` in lower case, `version` 1 and `countries` containing the one upper-case alpha-2 code.
3. THE Europe_US_Parsers SHALL implement the Parser_Interface without changing it.
4. WHEN the change is diffed against `origin/main`, THE change SHALL modify no file under `packages/core/src/structuring/` outside `parsers/europe-us/`.
5. THE Europe_US_Parsers SHALL import no I/O, framework, SDK or database module.

### R3: Provenance of every value (AC 2)

**User Story:** As a reviewer, I want every proposed value traceable to the input, so that nothing is invented (P-PAR-1).

#### Acceptance Criteria

1. THE Europe_US_Parsers SHALL emit only Span_Candidates and Transform_Candidates.
2. THE Europe_US_Parsers SHALL emit a Transform_Candidate only with the transform `postcode-format.<cc>@1` for the parser's own country, over the source span of a postcode, and only when the Postcode_Format_Transform changes the text into a form the chromium `zip` pattern accepts.
3. WHEN a postcode as written is accepted by the chromium `zip` pattern and the Postcode_Format_Transform leaves the text unchanged, THE Europe_US_Parsers SHALL emit a Span_Candidate with the postcode as written.
4. IF a postcode is accepted neither as written nor after the Postcode_Format_Transform, THEN THE Europe_US_Parsers SHALL emit no `PstCd`.
5. THE Europe_US_Parsers SHALL emit no `Ctry` candidate.
6. THE Europe_US_Parsers SHALL change no case, spelling or abbreviation of a value, except through the Postcode_Format_Transform.
7. THE Europe_US_Parsers SHALL keep a trailing `.` that belongs to an abbreviation as part of the value (`HAUPTSTR.`, `ST.`).
8. THE Europe_US_Parsers SHALL emit the value of `PstBx`, `Room` and `Flr` as the identifier as written, without the keyword (`Postfach`, `PO Box`, `BP`, `Postbus`, `Apartado`, `Casella Postale`, `Apt`, `Suite`, `#`, `Flat`).

### R4: Lines, segments and excluded content (AC 2, AC 3)

**User Story:** As an AP clerk, I want names, accounts and country lines left out of the address, so that only address text is proposed.

#### Acceptance Criteria

1. WHEN a line is an Excluded_Line, THE Europe_US_Parsers SHALL propose no candidate from that line.
2. WHEN `mtOptionF` is true, THE Europe_US_Parsers SHALL parse the Option_F_Content of the `2/` and `3/` lines and no other part of an option F line.
3. THE Europe_US_Parsers SHALL split each line into comma-separated segments and SHALL exclude leading and trailing whitespace and the separating comma from every value.
4. WHEN a town line ends with country text that resolves, through `country-alias`, to the settled country, THE Europe_US_Parsers SHALL exclude that country text from the town value.
5. WHEN a record has the postcode at the end of one line and the town on the next line, or the street, postcode and town on one line, THE Europe_US_Parsers SHALL handle both layouts for the country that allows them (DE, FR, NL, ES, IT, US, GB as stated in R7 to R13).

### R5: Anchor and settled elements (AC 2, AC 3)

**User Story:** As a reviewer, I want ambiguous records left for review, so that the parsers never guess between two readings (P-PAR-6).

#### Acceptance Criteria

1. IF a record has no Anchor, THEN THE Europe_US_Parsers SHALL emit no `PstCd`, `TwnNm`, `CtrySubDvsn`, street or number.
2. IF a record has two or more distinct Anchors, THEN THE Europe_US_Parsers SHALL emit no `PstCd`, `TwnNm`, `CtrySubDvsn`, street or number.
3. WHEN a record has a Settled_Anchor, THE Europe_US_Parsers SHALL emit a street and its number only from the same line before the Anchor or from the nearest eligible line above it.
4. IF a parser would produce two different candidates for one element, THEN THE Europe_US_Parsers SHALL emit neither.
5. THE Europe_US_Parsers SHALL emit each element at most once per record.

### R6: Never truncate, never double-assign (AC 2)

**User Story:** As a reviewer, I want full values and no shared characters, so that every field can be checked against its source (P-PAR-2, P-PAR-5).

#### Acceptance Criteria

1. THE Europe_US_Parsers SHALL emit every value in full, including a value longer than the maximum length of its element in `iso20022-addresses.md`, and SHALL leave the `length.exceeded` finding to the Proposal_Builder.
2. THE Europe_US_Parsers SHALL start and end every span on a token boundary of its source line.
3. THE Europe_US_Parsers SHALL assign no input character to two Candidates.

### R7: Germany (AC 3, AC 4, AC 5)

**User Story:** As an AP clerk, I want German addresses split into street, number, postcode and town, so that they pass the structured form.

#### Acceptance Criteria

1. WHEN a segment holds a 5-digit postcode before a town, THE DE_Parser SHALL emit `PstCd` as a Span_Candidate of the 5 digits and `TwnNm` as a Span_Candidate of the rest of the segment.
2. WHEN a postcode is written `D-10115`, THE DE_Parser SHALL emit `PstCd` `10115` as a Transform_Candidate with `postcode-format.de@1` over the span `D-10115`.
3. IF a postcode is written `DE-10115`, THEN THE DE_Parser SHALL emit no `PstCd`, because the Postcode_Format_Transform strips only `D-`.
4. WHEN a line is a street with a trailing number, THE DE_Parser SHALL emit `StrtNm` as the text before the number and `BldgNb` as the number, including a letter suffix (`52a`), a range (`3-5`) or a number with a spaced letter (`12 a`).
5. WHEN a street ends in an abbreviation such as `Hauptstr.` followed by a number, THE DE_Parser SHALL keep `Hauptstr.` as the `StrtNm` value.
6. IF a street line has no trailing number, THEN THE DE_Parser SHALL emit no `StrtNm` for that line.
7. WHEN a line starts with `Postfach`, THE DE_Parser SHALL emit `PstBx` as the identifier as written (`12 34 56`).
8. WHEN a line starts with `Packstation`, `Postfiliale` or `Postlagernd`, THE DE_Parser SHALL emit no `StrtNm` and no `BldgNb` from that line and SHALL still parse the postcode and town.
9. WHEN `WACHOLDERWEG 52A / D-10115 BERLIN` is parsed (two lines or one), THE DE_Parser SHALL emit `StrtNm` `WACHOLDERWEG` and `BldgNb` `52A` as Span_Candidates, `TwnNm` `BERLIN` as a Span_Candidate, and `PstCd` `10115` as a Transform_Candidate with `postcode-format.de@1`.
10. WHEN the postcode is at the end of the street line and the town is on the next line (`WACHOLDERWEG 52A 10115` then `BERLIN`), THE DE_Parser SHALL emit the same elements as for a normal layout.

### R8: United Kingdom (AC 3, AC 5)

**User Story:** As an AP clerk, I want UK postcodes and post towns found in any layout, so that GB payees structure correctly.

#### Acceptance Criteria

1. WHEN a postcode of any form `AN NAA`, `ANN NAA`, `AAN NAA`, `AANN NAA`, `ANA NAA`, `AANA NAA`, `GIR 0AA` or `BFPO n` is at the end of a line or alone on a line, THE GB_Parser SHALL emit `PstCd`.
2. WHEN the postcode is upper case with its space as written, THE GB_Parser SHALL emit a Span_Candidate; WHEN it is lower case or lacks the space, THE GB_Parser SHALL emit a Transform_Candidate with `postcode-format.gb@1`.
3. WHEN the postcode is `GIR 0AA`, THE GB_Parser SHALL emit `PstCd` `GIR 0AA` as a Span_Candidate.
4. WHEN the postcode is a BFPO number such as `BFPO 57`, THE GB_Parser SHALL emit `PstCd` `BFPO 57` as a Span_Candidate.
5. THE GB_Parser SHALL take the post town from the text before the postcode on the same line, otherwise from the previous eligible line.
6. WHEN a line or segment is a county from the closed county list in `design.md`, THE GB_Parser SHALL emit `CtrySubDvsn` as a Span_Candidate and SHALL skip that line when finding the post town.
7. WHEN a line starts with a number and continues with a street (`10 Downing Street`), THE GB_Parser SHALL emit `BldgNb` `10` and `StrtNm` `Downing Street`.
8. WHEN a line has no number and its last word is a street type from the closed list in `design.md`, THE GB_Parser SHALL emit `StrtNm` only.
9. WHEN a line is `Flat 3`, THE GB_Parser SHALL emit `Room` `3`.
10. WHEN a number-less line or segment ends in a word from the closed building-word list in `design.md`, THE GB_Parser SHALL emit `BldgNm` as a Span_Candidate of that text.

### R9: United States (AC 3)

**User Story:** As an AP clerk, I want US city, state and ZIP separated, so that the address carries `TwnNm`, `CtrySubDvsn` and `PstCd`.

#### Acceptance Criteria

1. WHEN a line is `City, ST 12345` or `City ST 12345-6789`, THE US_Parser SHALL emit `TwnNm`, `CtrySubDvsn` and `PstCd` as Span_Candidates.
2. WHERE a state token is not a chromium US `sub_keys` entry as written in upper case, THE US_Parser SHALL emit no `CtrySubDvsn` and no Anchor from that line.
3. WHEN a ZIP is alone on the line after `City, ST`, THE US_Parser SHALL emit the same elements as for a one-line city, state and ZIP.
4. WHEN a line is `123 Main St`, THE US_Parser SHALL emit `BldgNb` `123` and `StrtNm` `Main St`.
5. WHEN a unit `Suite 200`, `Ste 200`, `Apt 4B`, `Unit 5` or `#5` follows the street after a comma or space, or is on its own line, THE US_Parser SHALL emit `Room` with the identifier as written.
6. WHEN a line is `PO Box 123` or `P.O. Box 123`, THE US_Parser SHALL emit `PstBx` `123`.

### R10: France (AC 3)

**User Story:** As an AP clerk, I want French postcodes, towns, CEDEX text and streets separated correctly, so that CEDEX distribution text is not lost or duplicated.

#### Acceptance Criteria

1. WHEN a 5-digit code, written together or as `75 008` at the start of a segment, is before the town, THE FR_Parser SHALL emit `PstCd` as a Span_Candidate.
2. WHEN a postcode is written `F-75008`, THE FR_Parser SHALL emit `PstCd` `75008` as a Transform_Candidate with `postcode-format.fr@1`.
3. WHEN the town line contains `CEDEX`, THE FR_Parser SHALL emit `TwnNm` as the whole distribution line as written, including the `CEDEX` code.
4. WHEN a line is `12 rue de la Paix`, `12 bis rue de la Paix` or `12, rue de la Paix`, THE FR_Parser SHALL emit `BldgNb` (`12`, `12 bis` or `12 ter`, as written) and `StrtNm` `rue de la Paix`.
5. WHEN a line is `BP 123` or `B.P. 123`, THE FR_Parser SHALL emit `PstBx` `123`.

### R11: Netherlands (AC 3)

**User Story:** As an AP clerk, I want Dutch postcodes normalised only in spacing and case, and street-then-number addresses split, so that NL addresses structure correctly.

#### Acceptance Criteria

1. WHEN a line is `1012 AB Amsterdam`, THE NL_Parser SHALL emit `PstCd` `1012 AB` and `TwnNm` `Amsterdam` as Span_Candidates.
2. WHEN a postcode is written `1012AB` or `1012 ab`, THE NL_Parser SHALL emit `PstCd` `1012 AB` as a Transform_Candidate with `postcode-format.nl@1`.
3. WHEN a postcode is written `NL-1012 AB`, THE NL_Parser SHALL emit `PstCd` `1012 AB` as a Transform_Candidate with `postcode-format.nl@1`.
4. WHEN a line is `Keizersgracht 123`, `123-A`, `123 hs`, `123A` or `12-II` in street-then-number order, THE NL_Parser SHALL emit `StrtNm` and `BldgNb` with the suffix as written.
5. WHEN a line is `Postbus 1234`, THE NL_Parser SHALL emit `PstBx` `1234`.

### R12: Spain (AC 3)

**User Story:** As an AP clerk, I want Spanish postcode, town, province, street, floor and door separated, so that ES addresses structure correctly.

#### Acceptance Criteria

1. WHEN a line is `28013 Madrid (Madrid)`, THE ES_Parser SHALL emit `PstCd`, `TwnNm` and `CtrySubDvsn` as Span_Candidates, with `CtrySubDvsn` the text inside the parentheses and the parentheses excluded.
2. WHEN a line has no parentheses after the town, THE ES_Parser SHALL emit the whole remainder as `TwnNm` and SHALL emit no `CtrySubDvsn`.
3. WHEN a postcode is written `E-28013`, THE ES_Parser SHALL emit `PstCd` `28013` as a Transform_Candidate with `postcode-format.es@1`.
4. WHEN a line is `Calle Mayor, 5, 3º B`, THE ES_Parser SHALL emit `StrtNm` `Calle Mayor`, `BldgNb` `5`, `Flr` `3º` and `Room` `B`.
5. WHEN a line is `C/ Mayor 5`, THE ES_Parser SHALL keep `C/ Mayor` as the `StrtNm` value.
6. IF a line holds `s/n` where a number is expected, THEN THE ES_Parser SHALL emit no `BldgNb`.
7. WHEN a line is `Apartado 123`, `Apartado de Correos 123` or `Apdo. 123`, THE ES_Parser SHALL emit `PstBx` `123`.

### R13: Italy (AC 3)

**User Story:** As an AP clerk, I want Italian postcode, town, province and street separated, so that IT addresses structure correctly.

#### Acceptance Criteria

1. WHEN a line is `00184 ROMA RM` or `00184 Roma (RM)`, THE IT_Parser SHALL emit `PstCd` and `TwnNm` as Span_Candidates, and `CtrySubDvsn` as a Span_Candidate only when the two-letter text is a chromium IT province `sub_keys` entry.
2. WHEN a postcode is written `I-00184`, THE IT_Parser SHALL emit `PstCd` `00184` as a Transform_Candidate with `postcode-format.it@1`.
3. WHEN a line is `Via del Corso 12`, `Via Roma, 12` or `Piazza Garibaldi 3/A`, THE IT_Parser SHALL emit `StrtNm` and `BldgNb` as written.
4. WHEN a line is `Casella Postale 123` or `C.P. 123`, THE IT_Parser SHALL emit `PstBx` `123`.

### R14: Fixtures and report (AC 3, AC 6)

**User Story:** As a reviewer, I want hand-written fixtures and a per-country report, so that the parsers are checked against known-good and known-empty cases.

#### Acceptance Criteria

1. THE Fixture_Test SHALL read at least 15 Country_Fixtures per country from `fixtures/structuring/parsers/<cc>.jsonl`, for each of DE, GB, US, FR, NL, ES and IT.
2. THE Fixture_Test SHALL read, within each country's fixtures, at least 3 Country_Fixtures whose expected result is that one or more named fields are left empty.
3. THE Country_Fixtures SHALL use only fictional parties and SHALL be written independently of the M2-24 synthetic-data generator templates.
4. WHEN the Fixture_Test runs, THE Fixture_Test SHALL assert that every Country_Fixture produces exactly its expected fields, including the empty-result fixtures.
5. WHEN the Fixture_Test runs, THE Fixture_Test SHALL write the Fixture_Report to `$TMPDIR/parsers-europe-us.json` with `n`, `passed` and `leftEmpty` per country.

### R15: Properties (AC 2)

**User Story:** As a reviewer, I want the six invariants proven as properties across all seven parsers, so that no parser can invent, truncate, double-assign or hang.

#### Acceptance Criteria

1. THE Property_Suite SHALL test P-PAR-1, P-PAR-2, P-PAR-3, P-PAR-4, P-PAR-5 and P-PAR-6 for each of the seven Europe_US_Parsers.
2. THE Property_Suite SHALL use domain arbitraries and SHALL use a bare `fc.string()` only for the P-PAR-4 robustness test.
3. THE Property_Suite SHALL run each property with at least the number of runs stated for it in `design.md`.
4. THE Property_Suite SHALL record, for each property, one deliberately wrong implementation the property fails on, with its counterexample and seed.

### R16: Performance (AC 2)

**User Story:** As a reviewer, I want every parser to return promptly on any input, so that the pipeline never stalls on malformed address text.

#### Acceptance Criteria

1. THE Europe_US_Parsers SHALL return an array of Candidates without throwing, for any input, within 50 ms.
