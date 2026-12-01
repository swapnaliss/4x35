# Requirements Document

## Introduction

Ticket M3-06 (GitHub issue #55, ADR 0020, ADR 0009) builds the hand-labelled gold set of at least 150 messy 4 x 35 address inputs that leads the accuracy eval. A worker drafts candidate inputs from templates kept apart from the M2-24 synthetic generator. The owner labels the expected element values in a spreadsheet. A worker then imports the labels, checks them and records each resolved flag. The synthetic set is reported apart because accuracy measured on data from the parser's own templates is circular (ADR 0020).

This spec covers the dataset part only. Scoring and the accuracy report belong to M3-07 and are reserved in the last section.

Out of scope (ticket): scoring, the accuracy report and per-field match rates (M3-07). The owner's labels are not written by the worker. No `gold.jsonl` is committed until the owner has labelled.

The property P-GOLD-1 is named by the ticket. Properties P2 and P3 cover drafting and import. All three are named in `design.md`.

## Glossary

- **Accuracy_Eval_Spec**: the Kiro spec `.kiro/specs/accuracy-eval/` (`requirements.md`, `design.md`, `tasks.md`, `.config.kiro`). It covers M3-06 now and M3-07 later.
- **Hand_Labelled_Set**: the folder `evals/hand-labelled/` and its files.
- **Gold_Schema**: `evals/hand-labelled/schema.ts`, the zod schemas `CandidateRow` and `GoldRecord` and the flag identifiers.
- **Candidate_Drafter**: `evals/hand-labelled/scripts/draft-candidates.ts`.
- **Candidates_File**: `evals/hand-labelled/v1/candidates.csv`.
- **Template_Set**: `evals/hand-labelled/scripts/templates.ts`, pattern strings with placeholders, each with an id, a country and its PMPG error types.
- **Synth_Templates**: the files `packages/synth/templates/*.ts` of the M2-24 generator.
- **Fictional_Names**: `evals/hand-labelled/scripts/fictional-names.ts`, the coined word list and legal-form suffixes from which every party name is built.
- **Place_Table**: `evals/hand-labelled/scripts/places.ts`, curated real place rows: GeoNames postal rows verbatim, Japan Post kanji and romaji rows for JP, and chromium-i18n area names for HK and AE.
- **Parser_Countries**: the 14 countries JP, IN, CN, SG, HK, AE, BR, DE, GB, US, FR, NL, ES and IT.
- **Other_Countries**: countries in the set that are not Parser_Countries.
- **Sheet_Exporter**: `evals/hand-labelled/scripts/export-sheet.ts`.
- **Labelling_Sheet**: `labelling-sheet.xlsx` in `$TMPDIR`, outside git.
- **Label_Importer**: `evals/hand-labelled/scripts/import-labels.ts`.
- **Gold_File**: `evals/hand-labelled/v1/gold.jsonl`, one Gold_Record per line.
- **Gold_Record**: one validated labelled input: the four input lines, the country, the expected element values for structured and hybrid form, the `must_stay_empty` list and the `dataset_elements` list.
- **Structured_Elements**: the 12 elements StrtNm, BldgNb, BldgNm, Flr, PstBx, Room, PstCd, TwnNm, TwnLctnNm, DstrctNm, CtrySubDvsn and Ctry.
- **Must_Stay_Empty**: the list of elements the labeller asserts must stay empty because any value would be invented.
- **Dataset_Elements**: the list of elements the labeller marks `dataset`, meaning the value comes from a reference dataset and not from the input.
- **Gold_Checker**: `evals/hand-labelled/scripts/check-gold.ts`.
- **Flag**: a finding of the Gold_Checker with the stable id `<recordId>:<code>[:<element>]`. The codes are `length.exceeded`, `v03.unavailable`, `hybrid.twnnm_missing`, `hybrid.ctry_missing`, `hybrid.adrline_limit`, `hybrid.adrline_duplicates`, `trace.untraceable`, `input.duplicate` and `empty.conflict`.
- **Open_Flag**: a Flag with no resolved row in the Review_Log.
- **Review_Log**: `evals/hand-labelled/v1/review-log.md`, a table of Flag ids and the owner's resolutions.
- **Trace_Check**: the traceability test for one value, in this order: `span`, then `transform`, then `dataset`, otherwise untraceable.
- **Transform_Table**: the closed table `transform-table@2` of `packages/core/src/transforms/table.ts`: nfc, whitespace.collapse, case.upper, country-alias, iso9-cyrillic, latin-ascii and postcode-format.<cc>.
- **Element_Map**: the per-message-version element map of ADR 0009 (`packages/core/src/rules/element-map.ts`).
- **Hand_Labelled_Readme**: `evals/hand-labelled/README.md`.
- **Gold_Tests**: the tests in `evals/hand-labelled/test/`, using synthetic TEST labels in `test/fixtures/` marked as test data.
- **Owner**: the human who labels the set.
- **Worker**: the agent that drafts, imports and checks.

## Requirements

### R1: Spec and property P-GOLD-1

**User Story:** As a reviewer, I want the Kiro spec to name the gold-label invariant, so that the labelled set is held to a written rule.

#### Acceptance Criteria

1. THE Accuracy_Eval_Spec SHALL contain `requirements.md`, `design.md`, `tasks.md` and `.config.kiro` at `.kiro/specs/accuracy-eval/`.
2. THE Accuracy_Eval_Spec design SHALL name the property P-GOLD-1: FOR ALL Gold_Records, every expected value is empty, or a value a human could read off the input lines (a `span`, a Transform_Table output, or a value the labeller marks `dataset`), and fits its element limit for the target message version.
3. THE Accuracy_Eval_Spec design SHALL name the property P2 (drafting is deterministic and every candidate line is at most 35 characters) and the property P3 (import round-trip).
4. THE Accuracy_Eval_Spec design SHALL map each of P-GOLD-1, P2 and P3 to exactly one fast-check test whose name contains the property id.
5. THE Accuracy_Eval_Spec tasks SHALL record, for each of P-GOLD-1, P2 and P3, one deliberately wrong implementation the property fails on, with the counterexample and seed.

### R2: Candidate drafting

**User Story:** As the Owner, I want at least 200 messy candidate inputs drafted for me, so that I can label real-looking cases without writing them.

#### Acceptance Criteria

1. WHEN the Candidate_Drafter runs, THE Candidate_Drafter SHALL write at least 200 candidate 4 x 35 inputs to the Candidates_File.
2. THE Candidate_Drafter SHALL build every candidate from the Template_Set.
3. THE Template_Set SHALL model each of these PMPG error types in at least one template: town in the street line, postcode glued to town, country name instead of code, district versus town in Japan, building names in India, mixed scripts, abbreviations and missing country.
4. THE Candidates_File SHALL contain at least 6 candidates for each Parser_Country and candidates for at least 5 Other_Countries.
5. THE Candidate_Drafter SHALL take every town and postcode pair from a real place in the Place_Table.
6. THE Candidate_Drafter SHALL build every party name from Fictional_Names and use fictional street numbers.
7. WHEN the Candidate_Drafter runs twice with the same seed, THE Candidate_Drafter SHALL produce byte-identical Candidates_Files.
8. THE Candidate_Drafter SHALL produce candidates in which every line has at most 35 characters and no two candidates have the same input.
9. THE Gold_Schema SHALL validate each row of the Candidates_File as a `CandidateRow`.

### R3: Template separation from the synthetic generator

**User Story:** As a reviewer, I want the gold inputs kept apart from the parser's own generator, so that the accuracy figure is not circular.

#### Acceptance Criteria

1. THE Template_Set SHALL live in a file separate from the Synth_Templates.
2. THE Candidate_Drafter SHALL import nothing from `packages/synth`.
3. THE Gold_Tests SHALL assert that no template string of the Template_Set appears in the Synth_Templates.
4. THE Gold_Tests SHALL assert that the Candidate_Drafter source does not import `packages/synth`.

### R4: Fictional data only

**User Story:** As a data steward, I want no personal or payment data in the set, so that the set is safe to publish.

#### Acceptance Criteria

1. THE Candidate_Drafter SHALL take every party name only from Fictional_Names.
2. THE Gold_Tests SHALL assert that every party name in the Candidates_File and the Gold_File is composed from Fictional_Names.
3. THE Gold_Tests SHALL assert that no record in the Candidates_File or the Gold_File contains an email address, a phone number or an IBAN-shaped string.

### R5: Labelling sheet export

**User Story:** As the Owner, I want the candidates in a spreadsheet, so that I can label them in a tool I already use.

#### Acceptance Criteria

1. WHEN the Sheet_Exporter runs, THE Sheet_Exporter SHALL write the Labelling_Sheet from the Candidates_File to a path outside git.
2. THE Labelling_Sheet SHALL provide columns for the expected value of each Structured_Element in structured form and in hybrid form, the hybrid AdrLine values, the Must_Stay_Empty list, the Dataset_Elements list and a dataset or span note.
3. THE Sheet_Exporter SHALL add freeze panes and data validation to the Labelling_Sheet through the zip container bundled with SheetJS 0.20.3, without a new npm dependency.
4. THE Hand_Labelled_Readme SHALL state that the Labelling_Sheet is not committed.

### R6: Label import and Gold_File

**User Story:** As the Owner, I want my filled sheet turned into a validated gold file, so that the eval reads one reliable source.

#### Acceptance Criteria

1. WHEN the Label_Importer runs on a filled Labelling_Sheet, THE Label_Importer SHALL write the Gold_File with one Gold_Record per labelled row.
2. THE Gold_Schema SHALL validate every Gold_Record, and THE Label_Importer SHALL reject a row that fails validation with the row number and the reason.
3. THE Label_Importer SHALL treat a blank cell as an expected empty value.
4. THE Gold_Schema SHALL define the expected values against the pain.001.001.09 `PostalAddress24` element lengths, with the structured form using the Structured_Elements and the hybrid form using the same elements plus at most 2 `AdrLine` of 70 characters.
5. THE Label_Importer SHALL skip candidates the Owner has dropped.
6. FOR ALL sets of valid Gold_Records, building a Labelling_Sheet from the records and importing it SHALL produce the same records (round-trip property P3).

### R7: Gold_Checker flags

**User Story:** As the Owner, I want every doubtful label flagged, so that I resolve each one before the set is used.

#### Acceptance Criteria

1. WHEN a Gold_Record holds a value longer than the limit of its element for pain.001.001.09, THE Gold_Checker SHALL raise the Flag `length.exceeded` for that element.
2. WHEN a Gold_Record holds a value for an element that the Element_Map of pain.001.001.03 lacks, THE Gold_Checker SHALL raise one Flag `v03.unavailable` per record and form, listing those elements.
3. WHEN a hybrid form has no `TwnNm`, THE Gold_Checker SHALL raise the Flag `hybrid.twnnm_missing`.
4. WHEN a hybrid form has no `Ctry`, THE Gold_Checker SHALL raise the Flag `hybrid.ctry_missing`.
5. WHEN a hybrid form has more than 2 `AdrLine`, THE Gold_Checker SHALL raise the Flag `hybrid.adrline_limit`.
6. WHEN an `AdrLine` repeats a structured value under the `containsValue` rule of `packages/core/src/rules/text.ts`, THE Gold_Checker SHALL raise the Flag `hybrid.adrline_duplicates`.
7. WHEN an expected value fails the Trace_Check, THE Gold_Checker SHALL raise the Flag `trace.untraceable` for that element.
8. WHEN two Gold_Records have the same input, THE Gold_Checker SHALL raise the Flag `input.duplicate`.
9. WHEN an element listed in Must_Stay_Empty has a value, THE Gold_Checker SHALL raise the Flag `empty.conflict` for that element.
10. THE Gold_Checker SHALL give every Flag the stable id `<recordId>:<code>[:<element>]`.
11. THE Gold_Checker SHALL never truncate or alter a labelled value.

### R8: Traceability check (P-GOLD-1)

**User Story:** As a reviewer, I want every gold value traced to the input, so that the gold set never rewards an invented value.

#### Acceptance Criteria

1. WHEN a value, after NFC and whitespace collapse, is a substring of an input line or of the input lines joined by one space, THE Trace_Check SHALL classify the value as `span`.
2. WHEN a value is not a `span` and some contiguous token run of the input maps to the value through one Transform_Table entry, optionally after `whitespace.collapse`, THE Trace_Check SHALL classify the value as `transform`.
3. WHEN a value is neither a `span` nor a `transform` and the labeller listed its element in Dataset_Elements, THE Trace_Check SHALL classify the value as `dataset`.
4. IF a value is none of `span`, `transform` and `dataset`, THEN THE Trace_Check SHALL classify the value as untraceable.
5. THE Trace_Check SHALL not check a `dataset` value for a span, and THE Gold_Checker SHALL still check that value against its element limit.
6. FOR ALL Gold_Records in the Gold_File, THE Gold_Checker SHALL satisfy P-GOLD-1: every expected value is empty or classified `span`, `transform` or `dataset`, and fits its element limit for pain.001.001.09 (property P-GOLD-1).
7. IF a Gold_Record holds an invented town that appears in neither the input nor Dataset_Elements, THEN THE Gold_Checker SHALL raise `trace.untraceable` for `TwnNm`.

### R9: Review log and open flags

**User Story:** As the Owner, I want a log of every flag and my answer to it, so that the set's review is auditable.

#### Acceptance Criteria

1. THE Review_Log SHALL list every Flag with its id and the Owner's resolution.
2. WHEN a Flag id has a Review_Log table row, or is covered by a `*` glob in a row id, and the row has a non-empty resolution, THE Gold_Checker SHALL treat the Flag as resolved.
3. WHEN the Gold_Checker runs with `--write-log`, THE Gold_Checker SHALL append each new unresolved Flag as a row with an empty resolution.
4. THE Gold_Checker SHALL leave every resolution to the Owner and write none itself.
5. WHEN the Gold_Checker runs with `--stats`, THE Gold_Checker SHALL print the per-country n table, the coverage verdict and the line `open flags: <n>`.
6. THE Gold_Checker SHALL report coverage as met only when the Gold_File has at least 150 records, at least 6 records for each Parser_Country and records for at least 5 Other_Countries.
7. IF the number of Open_Flags is above 0 or the coverage is not met, THEN THE Gold_Checker SHALL exit with a non-zero code.

### R10: Acceptance of the labelled set

**User Story:** As the project lead, I want clear acceptance conditions for the finished set, so that M3-07 starts from a set I can trust.

#### Acceptance Criteria

1. THE Gold_File SHALL contain at least 150 Gold_Records that validate against the Gold_Schema.
2. THE Gold_File SHALL contain at least 6 Gold_Records for each Parser_Country and records for at least 5 Other_Countries, as printed by `check-gold.ts --stats`.
3. THE Gold_Checker SHALL report zero Open_Flags for the Gold_File, and THE Review_Log SHALL list every Flag with its resolution.
4. WHEN `v1/gold.jsonl` exists, THE Gold_Tests SHALL run a fast-check property over the Gold_File and a direct check, and both SHALL pass for every Gold_Record (P-GOLD-1).
5. THE Gold_Tests SHALL prove the scripts with synthetic TEST labels in `test/fixtures/` that are marked as test data.
6. THE Hand_Labelled_Set SHALL carry the Owner's comment on issue #55 confirming that the Owner labelled the set. _(Amended 2026-12-01, see the note below. The original text is kept for the record.)_

> **Amendment 2026-12-01 (issue #55, comment 7315889692).** The Owner decided that Claude drafts the labels instead of the Owner labelling by hand. The Gold_Records carry `labelledBy: claude-draft`, never `owner`. R10.6 now reads: THE Hand_Labelled_Set SHALL carry the Owner's comment on issue #55 confirming that the Owner reviewed the Claude draft, all rows or a stated sample. Rows the Owner reviewed may be re-imported as `labelledBy: claude-draft+owner-reviewed`, and the re-import is recorded in the Review_Log. The same decision changes every other place that says only the Owner writes labels or resolutions: Claude writes the draft labels and the Review_Log resolutions, and the Owner reviews them. The independence rule is in the design amendment of the same date.

### R11: Property tests

**User Story:** As a maintainer, I want each invariant proven by a property test that has caught a planted bug, so that the checks are known to work.

#### Acceptance Criteria

1. THE Gold_Tests SHALL contain one fast-check test for each of P-GOLD-1, P2 and P3, and each test name SHALL contain its property id.
2. THE Gold_Tests SHALL use domain arbitraries for address lines, with whitespace runs of 3 or more characters, tabs and non-breaking spaces, Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, and lengths of 15, 16 and 17, of 34, 35 and 36, and of 69, 70 and 71.
3. THE Gold_Tests SHALL run each property with a `numRuns` of at least the number the ticket states.
4. THE P-GOLD-1 test SHALL fail on a planted checker that accepts any value as a span, and SHALL show that an invented town is flagged.

### R12: Documentation and licence

**User Story:** As a reader of the repo, I want to know how the set was made and under which licence, so that I can judge and reuse it.

#### Acceptance Criteria

1. THE Hand_Labelled_Readme SHALL describe how the set was made and who labelled it.
2. THE Hand_Labelled_Readme SHALL describe the template separation from the Synth_Templates.
3. THE Hand_Labelled_Readme SHALL contain a table of n per country, taken from the output of `check-gold.ts --stats`.
4. THE Hand_Labelled_Readme SHALL state that the labels are licensed under Apache-2.0 and SHALL credit GeoNames under CC-BY 4.0, and the other place sources it uses (chromium-i18n CC-BY 4.0, Japan Post).

## Scoring and report (M3-07)

Reserved for M3-07. This section holds no requirements yet. M3-07 adds the scoring and report requirements here, with the properties P-ACC-1 and P-ACC-2.
