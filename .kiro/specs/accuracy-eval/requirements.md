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

Ticket M3-07 (GitHub issue #56) scores the deterministic structuring pipeline against the Gold_File and the M2-24 synthetic set, writes the accuracy report, fails CI on an invented value, and publishes the report on a public page and in the README. The M3-06 requirements above are unchanged. The numbering continues at R13 because R12 is already used by the M3-06 documentation requirement (added for review: the ticket suggests "R12 onward").

Out of scope (ticket): live LLM accuracy (M3-11), the load measurement itself (M3-08), the M2-25 eval harness `evals/run.ts` (issue #47, still open), a confidence threshold (M2-15) and a hybrid AdrLine assembler.

Decisions taken before this spec (owner decision, issue #56 comment 7317858855; ADR 0020 amendment, issue #55). They are written into the requirements below and are not reopened here: the headline is the deterministic pipeline's accuracy per country with n; LLM-assisted results are a separate, secondary block; there is no blended figure; every hand-labelled figure names its reference "Claude-drafted, owner sample-reviewed". The wording lives in one constant (`HAND_LABELLED_REFERENCE` in `report.ts`) and one i18n key in `apps/web`. Each block names the `labelledBy` subset it was computed over, so a later owner-labelled split is one more block of the same shape. No UI is built for such a split.

### Glossary additions (M3-07)

- **Score_Script**: `evals/accuracy/score.ts`, run by `npm run eval:accuracy`. It exports the pure function `scoreSets()`, the function `gitAt()` and a CLI.
- **Report_Type**: the `AccuracyReport` type in `evals/accuracy/report.ts`. It is the contract for `accuracy.json`.
- **Readme_Snippet_Script**: `evals/accuracy/readme-snippet.ts`, with the `--check` flag.
- **Accuracy_Report**: the pair `evals/reports/accuracy.json` and `evals/reports/accuracy.md`.
- **Report_Json** / **Report_Markdown**: the two files of the Accuracy_Report.
- **Load_Report**: `evals/reports/load.json`, written by M3-08, with the key `timeToClear500Rows`.
- **Synthetic_Set**: the M2-24 generated records in `data/demo/gold.jsonl`, structured form only.
- **Set**: the Hand_Labelled_Set records (Gold_File) or the Synthetic_Set records. A Set is never merged with the other.
- **Pipeline_Run**: core `runPipeline` with `pack: core-minimal@0.1.0`, `charset: null`, the dataset stage off and no LLM port.
- **Reference_Label**: the constant `HAND_LABELLED_REFERENCE = "Claude-drafted, owner sample-reviewed"` in `report.ts` and its one i18n key in `apps/web`.
- **LLM_Assisted_Label**: the constant `LLM_ASSISTED_LABEL = "agreement with a Claude-drafted reference"` in `report.ts`.
- **Deterministic_Block** / **LlmAssisted_Block**: the two blocks per Set (`deterministic` and `llmAssisted`). `llmAssisted.status` is `"not-measured"` in CI.
- **Exact_Match**: the proposed value equals the reference value after NFC. An empty proposal is correct only when the reference is empty.
- **Scored_Field**: a field of a record where the reference or the proposal is non-empty.
- **Mandatory_Fields**: `TwnNm` and `Ctry` (core-minimal@0.1.0).
- **All_Mandatory_Correct**: a record where both Mandatory_Fields are Exact_Match.
- **Auto_Approvable**: a record core `classify` marks `auto_approvable` for the form, against core-minimal at the default threshold, with the record input as evidence (rule id `classify, confidence table v<N>`). Until table v2 (2026-12-02) the rule was `core-minimal-clean`: no core-minimal finding, no proposal finding, no rejected candidate and no LLM-origin field.
- **Fully_Correct**: a record where every Scored_Field is an Exact_Match.
- **Invented_Value**: a proposed field value whose provenance the Provenance_Validator rejects.
- **Provenance_Validator**: the independent re-check in `score.ts` (`inventedFields`) that passes each proposed field and the record input to core `proposeField`.
- **Input_Paths**: the `INPUT_PATHS` list in `score.ts`: `packages/core/src`, `packages/synth/src`, `evals/accuracy`, the Gold_File and the Synthetic_Set file.
- **Small_Sample**: a country with n below 10.
- **Accuracy_Route**: `GET /api/v1/accuracy`, in `apps/server/src/accuracy/route.ts`.
- **Accuracy_Page**: the public web route `/accuracy` in `apps/web`, specified in `docs/design/screens/accuracy.md`.
- **Accuracy_Job**: the `accuracy` job in `.github/workflows/ci.yml`.
- **Reference_Pack**: the label `<pack>@<version>` used in all wording, for example `core-minimal@0.1.0`.

### R13: Spec and properties P-ACC-1 and P-ACC-2

**User Story:** As a reviewer, I want the scoring invariants named and tested, so that the published figures are reproducible and cannot hide an invented value.

#### Acceptance Criteria

1. THE Accuracy_Eval_Spec design SHALL name the property P-ACC-1: scoring is deterministic (the same set, the same code and the same pack versions produce identical Accuracy_Report bytes).
2. THE Accuracy_Eval_Spec design SHALL name the property P-ACC-2: the invented-values count is the number of proposed values with no valid provenance, and the Accuracy_Job fails when it is above 0.
3. THE Accuracy_Eval_Spec design SHALL map each of P-ACC-1 and P-ACC-2 to exactly one fast-check test whose name contains the property id.
4. THE Accuracy_Eval_Spec tasks SHALL record, for each of P-ACC-1 and P-ACC-2, one deliberately wrong implementation the property fails on, with the counterexample and seed.

### R14: Scoring run

**User Story:** As a maintainer, I want one command that scores both sets with the deterministic pipeline, so that CI spends nothing and the result can be reproduced.

#### Acceptance Criteria

1. WHEN `npm run eval:accuracy` runs, THE Score_Script SHALL run a Pipeline_Run over every record of `evals/hand-labelled/v1/gold.jsonl` and every record of the Synthetic_Set, and SHALL write the Report_Json and the Report_Markdown to `evals/reports/`.
2. THE Score_Script SHALL use the Pipeline_Run configuration `pack: core-minimal@0.1.0`, `charset: null`, the dataset stage off and no LLM port, and SHALL make no network call and spend no LLM credits.
3. THE Score_Script SHALL score the Hand_Labelled_Set per target form, structured and hybrid, and SHALL score the Synthetic_Set in structured form only.
4. THE Score_Script SHALL export a pure function `scoreSets()` that takes the records, the commit stamp and an optional pipeline function, and returns the Report_Type content without reading the clock, the file system or git.
5. IF the Score_Script fails to read a set or any other error occurs before the files are written, THEN THE Score_Script SHALL exit with code 2 and SHALL write no Accuracy_Report.
6. THE Score_Script SHALL use the Synthetic_Set reference `surfaceForm(element, value, renderOps)` of M2-24 for every element, and the ISO code for `Ctry`.

### R15: Metric definitions

**User Story:** As a reader of the report, I want each figure defined once, so that I know what "exact match" and "auto-approvable" mean.

#### Acceptance Criteria

1. THE Score_Script SHALL count a field as correct only when the proposed value equals the reference value after NFC, and SHALL count an empty proposal as correct only when the reference is empty.
2. THE Score_Script SHALL score a field of a record only when it is a Scored_Field.
3. THE Score_Script SHALL report the number of Scored_Fields, the number correct and the percentage as the `fieldExact` rate.
4. THE Score_Script SHALL treat `TwnNm` and `Ctry` as the Mandatory_Fields and SHALL report the All_Mandatory_Correct rate over all records of the group as `allMandatoryCorrect`.
5. THE Score_Script SHALL classify a record as Auto_Approvable by core `classify` (the structuring job's rule), and SHALL report `threshold` (the confidence table default) and `autoApprovableRule` naming the confidence table version. (Before table v2: `core-minimal-clean`, `threshold: null`.)
6. THE Score_Script SHALL report the Auto_Approvable share (Auto_Approvable records over all records) as `autoApprovable` and the precision (Fully_Correct Auto_Approvable records over Auto_Approvable records) as `autoApprovablePrecision`.
7. IF a group has no Auto_Approvable record, THEN THE Score_Script SHALL report the precision with `of: 0` and `pct: null`, and THE Report_Markdown SHALL print it as `–`.
8. WHEN the form is hybrid, THE Score_Script SHALL score `PstCd`, `TwnNm`, `CtrySubDvsn` and `Ctry`, and SHALL list `AdrLine` under `notScored`, because the pipeline has no AdrLine assembler yet.
9. THE Score_Script SHALL give every rate as `{ count, of, pct }` with `pct` rounded to one decimal, and `pct: null` when `of` is 0.

### R16: Report content

**User Story:** As a finance lead, I want the accuracy per country with n and the exact commit, so that I can judge the figures.

#### Acceptance Criteria

1. THE Report_Json SHALL have exactly the shape of the Report_Type: `schemaVersion` (1), `commit`, `commitDate`, `checkedAgainst`, `transformTable`, `pipeline`, `autoApprovableRule`, `threshold`, `smallSampleBelow`, `handLabelled` and `synthetic`.
2. THE Report_Json SHALL give each Set the fields `id`, `source`, `version`, `n`, `countries`, `reference`, `invented`, `deterministic` and `llmAssisted`.
3. THE Report_Json SHALL give each Set a `reference` with `kind`, a `labelledBy` count per value and `ownerReviewedSample`.
4. THE Report_Json SHALL give each Deterministic_Block and LlmAssisted_Block the fields `mode`, `status`, `labelledBy` and `forms`, and each form SHALL carry `form`, `elements`, `notScored`, `total` and a `countries` array.
5. THE Deterministic_Block SHALL contain per form and per country the metrics `n`, `smallSample`, `fieldExact`, `allMandatoryCorrect`, `autoApprovable`, `autoApprovablePrecision` and `invented`.
6. THE Report_Json SHALL contain a row for every country that occurs in a Set, sorted by country code, and each row SHALL carry n.
7. THE Report_Json SHALL set `smallSample: true` for every country with n below 10, and THE Report_Markdown SHALL mark that country "small sample".
8. THE Report_Json SHALL state the Reference_Pack versions in `checkedAgainst`.
9. THE Report_Markdown SHALL print the hand-labelled results and the synthetic results in separate tables, hand-labelled first, and SHALL print no figure that blends them.
10. THE Report_Markdown SHALL name the Reference_Label in the caption of every hand-labelled table.
11. THE LlmAssisted_Block SHALL have the value `"not-measured"` in `status` and an empty `forms` array in CI, and WHEN M3-11 measures it THE Report_Json SHALL keep the same shape with no change to the other blocks.
12. WHEN the LlmAssisted_Block is measured, THE Report_Markdown SHALL label it with the LLM_Assisted_Label and SHALL print it after the Deterministic_Block.
13. THE Report_Json SHALL list the country note `partial-postcode` on GB, NL and CA rows of the Hand_Labelled_Set: the gold records have partial postcodes (BL-01 7307012748).

### R17: Determinism and commit stamp (P-ACC-1)

**User Story:** As a reviewer, I want the same inputs to give the same bytes, so that a changed figure always has a cause in the code, the data or a pack version.

#### Acceptance Criteria

1. THE Score_Script SHALL set `commit` to the last commit that changed any of the Input_Paths, and `commitDate` to the date of that commit.
2. WHERE any of the Input_Paths has uncommitted changes, THE Score_Script SHALL suffix `commit` with `-dirty`.
3. IF git cannot name a commit for the Input_Paths, THEN THE Score_Script SHALL set `commit` and `commitDate` to `unknown`.
4. THE Score_Script SHALL not read the wall clock and SHALL not use the HEAD commit, so that a commit which only adds the regenerated report leaves the report bytes unchanged.
5. THE Score_Script SHALL sort records by id and countries by ISO code, and SHALL write the Report_Json keys in a fixed order.
6. THE Report_Markdown SHALL contain no commit hash and no date, and SHALL point to `evals/reports/accuracy.json` and the Accuracy_Page for them, because the README copies the Report_Markdown byte for byte and a squash merge changes the hash.
7. WHEN `npm run eval:accuracy` runs twice with the same inputs, THE Score_Script SHALL write byte-identical Report_Json and Report_Markdown files.
8. FOR ALL record sets, THE Score_Script SHALL satisfy P-ACC-1: two `scoreSets()` calls on the same records, in any input order, with the same commit stamp, return byte-identical Report_Json and Report_Markdown text.
9. FOR ALL commit stamps, THE Report_Markdown SHALL be identical.

### R18: Invented values (P-ACC-2)

**User Story:** As a maintainer, I want a hard failure when any proposed value lacks provenance, so that "never invent" is enforced on every PR.

#### Acceptance Criteria

1. THE Score_Script SHALL re-check the provenance of every proposed field against the record input with the Provenance_Validator, independent of the pipeline's own checks.
2. THE Score_Script SHALL count every field that the Provenance_Validator rejects as an Invented_Value, overall and per country, for each Set.
3. IF the invented count is above 0 in either Set, THEN THE Score_Script SHALL exit with code 1 after writing the Accuracy_Report.
4. THE Score_Script SHALL report an invented count of 0 for both the Hand_Labelled_Set and the Synthetic_Set at the commit that closes M3-07.
5. THE Score_Script SHALL accept the pipeline function as a parameter, so that a test can inject a pipeline that returns one value with no provenance.
6. FOR ALL record sets and all positions of one injected value with no valid provenance, THE Score_Script SHALL satisfy P-ACC-2: the invented count equals the number of injected values, and the CLI exit code is non-zero.

### R19: CI job

**User Story:** As a reviewer, I want every PR to run the eval and show the table, so that a regression is visible before merge.

#### Acceptance Criteria

1. WHEN a pull request runs CI, THE Accuracy_Job SHALL run `npm run eval:accuracy` on a checkout with full git history.
2. IF the invented count is above 0, THEN THE Accuracy_Job SHALL fail.
3. THE Accuracy_Job SHALL append the Report_Markdown to the job summary (`$GITHUB_STEP_SUMMARY`), also when the eval step fails.
4. IF the committed `evals/reports/accuracy.md` differs from the file the code produces, THEN THE Accuracy_Job SHALL fail.
5. IF the README Accuracy section differs from `evals/reports/accuracy.md`, THEN THE Accuracy_Job SHALL fail.
6. THE Accuracy_Job SHALL make no LLM call and use no secret.

### R20: Accuracy route

**User Story:** As a visitor, I want the report available without signing in, so that I can check the figures.

#### Acceptance Criteria

1. THE Accuracy_Route SHALL be public, with an entry in the authorization matrix that says so.
2. WHEN the Accuracy_Route is called, THE server SHALL read `evals/reports/accuracy.json` and `evals/reports/load.json` from disk and return `{ report, timeToClear500Rows }` with status 200.
3. THE Accuracy_Route SHALL send the header `Cache-Control: public, max-age=300`.
4. IF `accuracy.json` is absent, THEN THE server SHALL return `report: null`.
5. IF `accuracy.json` has a `schemaVersion` other than 1, THEN THE server SHALL return `report` as `{ schemaVersion }` only.
6. IF `accuracy.json` has `schemaVersion` 1 and fails the zod schema that mirrors the Report_Type, THEN THE server SHALL answer with status 500 and `application/problem+json`, and SHALL not return the file content.
7. WHEN `load.json` holds `timeToClear500Rows.seconds`, THE server SHALL return `timeToClear500Rows` as `{ seconds }`, and otherwise SHALL return `timeToClear500Rows: null`.
8. THE Docker runtime image SHALL contain `evals/reports/`.

### R21: Accuracy page

**User Story:** As a visitor, I want a readable accuracy page, so that I understand what the figures mean and what they do not.

#### Acceptance Criteria

1. THE Accuracy_Page SHALL be served at `/accuracy` with no login, to the screen spec `docs/design/screens/accuracy.md`.
2. THE Accuracy_Page SHALL read the Accuracy_Route and show, in this order, the hand-labelled results, then the synthetic results in a separate section, each with n per country, the date and the commit.
3. THE Accuracy_Page SHALL show plain-language notes on "exact match", on the Reference_Label, and on the small-sample marker.
4. THE Accuracy_Page SHALL show the deterministic results as the headline, and SHALL show each LlmAssisted_Block as a separate, secondary block labelled with the LLM_Assisted_Label, with no blended figure.
5. WHILE an LlmAssisted_Block has `status` `"not-measured"`, THE Accuracy_Page SHALL show a "not measured" note in place of its tables.
6. WHEN `timeToClear500Rows` is present, THE Accuracy_Page SHALL show the value of "Time to clear 500 rows", and otherwise SHALL show "not yet measured".
7. WHILE the request is loading, THE Accuracy_Page SHALL show a loading state. WHEN `report` is null, it SHALL show the empty state "no report yet". IF the request fails, THEN it SHALL show an error state. IF `report` holds only a `schemaVersion`, THEN it SHALL show an unsupported-format state with no figures.
8. THE Accuracy_Page SHALL take every visible string from an i18n key, and the Reference_Label SHALL come from one key.
9. THE Accuracy_Page SHALL give every table a caption and header cells with scope.
10. THE Accuracy_Page SHALL be fully usable with the keyboard alone.
11. THE Accuracy_Page SHALL have no axe violation of WCAG 2.2 AA in the loading, empty, error and loaded states.
12. THE Accuracy_Page SHALL receive a PASS from the `ui-reviewer` agent.
13. THE web tests SHALL replay the server's real response, built from the committed `evals/reports/accuracy.json`, and SHALL hold no copy of the report.

### R22: README Accuracy section

**User Story:** As a reader of the README, I want the accuracy section to be the report, so that no number is typed by hand.

#### Acceptance Criteria

1. WHEN the Readme_Snippet_Script runs, THE Readme_Snippet_Script SHALL fill the README Accuracy section, between its begin and end markers, from the Report_Markdown.
2. WHEN the Readme_Snippet_Script runs with `--check`, THE Readme_Snippet_Script SHALL diff the README section against the Report_Markdown, SHALL write nothing, and SHALL exit non-zero on any difference.
3. THE README Accuracy section SHALL match the Report_Markdown exactly.
4. THE Readme_Snippet_Script SHALL change only the text between the markers.

### R23: Wording

**User Story:** As a compliance reviewer, I want no claim that a bank accepts a file, so that the product does not promise what it cannot know.

#### Acceptance Criteria

1. THE Report_Json, THE Report_Markdown and THE Accuracy_Page SHALL contain no wording that claims a bank accepts or rejects a file.
2. WHERE a pack is named, THE Report_Markdown and THE Accuracy_Page SHALL write "checked against `<pack>@<version>`" and no other wording about compliance.
3. THE tests SHALL scan the Report_Markdown, the Report_Json strings and the web i18n strings of the Accuracy_Page for banned phrases (for example "accepted by", "will be accepted", "bank-approved", "guarantee") and SHALL fail on a match. _(Added for review: the ticket states the rule but no list of phrases.)_

### R24: Property tests

**User Story:** As a maintainer, I want each scoring invariant proven by a property test that has caught a planted bug, so that the checks are known to work.

#### Acceptance Criteria

1. THE Score_Tests SHALL contain one fast-check test for each of P-ACC-1 and P-ACC-2, and each test name SHALL contain its property id. (Score_Tests: the tests in `evals/accuracy/test/`.)
2. THE Score_Tests SHALL use domain arbitraries for the record inputs, with whitespace runs of 3 or more characters, tabs and non-breaking spaces, Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, and lengths of 15, 16 and 17, of 34, 35 and 36, and of 69, 70 and 71.
3. THE Score_Tests SHALL run each property with a `numRuns` of at least 100 (the ticket states no number; added for review).
4. THE P-ACC-1 test SHALL fail on a planted scorer whose output changes between runs or depends on record order.
5. THE P-ACC-2 test SHALL fail on a planted validator that accepts every field, and SHALL show that the CLI exits non-zero when one injected value has no provenance.
6. THE Score_Tests SHALL include an example test that two runs of `npm run eval:accuracy` write byte-identical files, and an example test that both sets report an invented count of 0.
7. THE Score_Tests SHALL include example tests that the Report_Json has a row per country of either Set with n, that the two Sets are in separate tables, and that a country with n below 10 is marked "small sample".
8. THE Score_Tests SHALL include example tests that the Report_Markdown is the same for two different commit stamps, and that `gitAt` returns the last commit that changed an Input_Path with its date.
