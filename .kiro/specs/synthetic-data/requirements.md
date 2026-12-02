# Requirements Document

## Introduction

Ticket M2-24 (ADR 0020) builds a seeded generator for the synthetic demo and eval set: 500 contractors in 30 countries. The generator creates gold structured addresses first and then renders each one into messy free text of at most four lines of 35 characters. It writes the text in every input format (CSV, XLSX, pain.001, MT101) together with a matching payment file for linking. The storyboard runs on "a payroll clerk's 500 contractors in 30 countries" (PROJECT.md §2). The data policy (PROJECT.md §9.1) makes every supplier, employee and payment record synthetic.

ADR 0020 requires a synthetic eval set built from separate generator templates, so that accuracy is never measured on the parser's own templates. This spec therefore keeps the rendering templates independent of the M2-12 and M2-13 parsers and reports the set apart from the hand-labelled set.

The generator lives in a new private workspace `packages/synth`, which is not shipped in the Docker image. It produces `data/demo/`, which is committed. The spec's properties S1 to S4 (the ticket's IDs, kept verbatim) are named in `design.md` as P1 to P4.

Out of scope (ticket): the hand-labelled set of at least 150 addresses (M3-06), measuring accuracy (M2-25, M3-07), seeding judge sandboxes (M3-09, which reuses these files), and choosing storyboard numbers. Whatever the set measures is what the demo shows.

## Glossary

- **Synth_Package**: the private npm workspace `packages/synth` (`@4x35/synth`), with `src/`, `templates/`, `lists/` and `test/`. It is not copied into the Docker image.
- **Generator**: the code in `packages/synth/src/generate.ts` that creates Gold_Rows from a seed and a row count.
- **Renderer**: the code in `packages/synth/src/render.ts` that turns a Gold_Row into Rendered_Lines by applying Render_Ops to a Country_Template.
- **Writers**: the code in `packages/synth/src/writers.ts` that serialises the Demo_Set files.
- **Synth_CLI**: `packages/synth/src/cli.ts`, run as `npm run synth -w packages/synth -- --seed <n> --rows <n> --out <dir>`.
- **XSD_Validator**: `packages/synth/src/validate-xsd.ts`, run as `npm run validate:xsd -w packages/synth -- <files>`.
- **Extract_Tool**: `packages/synth/src/extract.ts`, which builds the Dataset_Extracts.
- **Rng**: `packages/synth/src/rng.ts`, the seeded pseudo-random generator: sfc32 state taken from a 32-bit seed through splitmix32.
- **Gold_Row**: one master record: `id`, `country`, `form`, `name`, `account`, `elements`, `sources`, `lines`, `renderOps` and `link`.
- **Gold_Elements**: the `elements` object of a Gold_Row, mapping an ISO 20022 element to its value. The keys are StrtNm, BldgNb, BldgNm, Flr, Room, PstBx, PstCd, TwnNm, TwnLctnNm, CtrySubDvsn and Ctry, written in that order.
- **Rendered_Lines**: the `lines` array of a Gold_Row: the free text as an array of at most four strings.
- **Render_Op**: one entry of a Gold_Row's `renderOps`. The kinds are `upper`, `abbrev`, `country`, `omit`, `care-of`, `po-box`, `name-in-lines`, `account-in-lines`, `script` and `town-postcode-same-line`.
- **Surface_Form**: the text a Gold_Elements value takes in the Rendered_Lines after the row's Render_Ops are applied: the value in upper case when `upper` applies, the street type replaced by its abbreviation when `abbrev` applies, and for Ctry the text of the `country` op.
- **Country_Template**: a per-country rendering template in `packages/synth/templates/`, written independently of the M2-12 and M2-13 parsers.
- **Synthetic_Lists**: the data in `packages/synth/lists/`: synthetic person names, company stems and legal forms, street names, Devanagari and Arabic street lists, and the Hong Kong and Taiwan town lists.
- **Dataset_Extracts**: the committed files in `packages/synth/lists/` built by the Extract_Tool from GeoNames and Japan Post: town and postcode pairs per country.
- **Sources_Manifest**: `data/sources.json`, which pins each dataset's URL, licence, sha256 and attribution.
- **Chromium_Pattern**: the `zip` pattern for a country in `data/chromium-i18n/<CC>.json`.
- **Synthetic_Postcode**: a postcode produced by the Generator and marked `synthetic` in `sources`: a completed truncated GeoNames code, or a Taiwan code built from the Chromium_Pattern.
- **Link_Case**: the `link` object of a Gold_Row: `{status, endToEndId}`, where `status` is `matched`, `ambiguous` or `none`.
- **Demo_Set**: the files in `data/demo/`: `contractors.csv`, `contractors-win1252.csv`, `contractors.xlsx`, `payroll.pain.001.001.09.xml`, `payroll.pain.001.001.03.xml`, `payroll.mt101.txt`, `gold.jsonl` and `README.md`.
- **Master_List**: the contractor records in `contractors.csv`, `contractors-win1252.csv` and `contractors.xlsx`.
- **Payment_File**: any of `payroll.pain.001.001.09.xml`, `payroll.pain.001.001.03.xml` and `payroll.mt101.txt`.
- **Formats_Readers**: `inspectCsv`, `parseCsv` and `parseXlsx` from `@4x35/formats`.
- **Privacy_Scan**: the test that searches the Demo_Set for e-mail, phone and national-ID patterns.
- **Property_Suite**: `packages/synth/test/synth.property.test.ts`, the fast-check tests for S1 to S4.
- **Synthetic_Spec**: the Kiro spec `.kiro/specs/synthetic-data/` (`requirements.md`, `design.md`, `tasks.md`, `.config.kiro`).
- **Usage_Log**: `docs/kiro-usage.md`.

## Requirements

### R1: Spec and usage log (scope 1)

**User Story:** As a reviewer, I want the Kiro spec and its log entry in the repo, so that the generator is built from a written design.

#### Acceptance Criteria

1. THE Synthetic_Spec SHALL contain `requirements.md`, `design.md`, `tasks.md` and `.config.kiro` at `.kiro/specs/synthetic-data/`.
2. THE Synthetic_Spec design SHALL name the properties S1, S2, S3 and S4 verbatim from the ticket, each with a P-number.
3. THE Synthetic_Spec design SHALL contain a planted-bug table with one planted bug for each of S1, S2, S3 and S4.
4. THE Usage_Log SHALL contain a row for the creation of the Synthetic_Spec with the date, ticket M2-24, surface, what ran, Kiro version and credits used.

### R2: Workspace and boundaries (scope 2)

**User Story:** As a maintainer, I want the generator in its own private workspace, so that the product image carries no demo-data code.

#### Acceptance Criteria

1. THE Synth_Package SHALL be a private npm workspace named `@4x35/synth` with the directories `src/`, `templates/`, `lists/` and `test/`.
2. THE Synth_Package SHALL contain the modules `rng`, `iban`, `generate`, `render`, `writers`, `cli`, `validate-xsd` and `extract` in `src/`.
3. THE Dockerfile SHALL leave `packages/synth` out of the runtime image.
4. THE Synth_Package SHALL import only `@4x35/formats`, `iconv-lite`, `xlsx`, `xmllint-wasm`, Node built-in modules and its own files.
5. THE Country_Templates SHALL be written without reading or importing any file under `packages/core/src/structuring/parsers/`.
6. WHEN the Synth_Package is added, THE `package-lock.json` SHALL be updated in the same change, and no other hot file is edited.

### R3: Determinism (S1)

**User Story:** As a reviewer, I want the same seed to give the same bytes, so that the committed demo files can be reproduced and diffed.

#### Acceptance Criteria

1. THE Rng SHALL derive its state from a 32-bit seed through splitmix32 and draw values with sfc32.
2. THE Generator, THE Renderer and THE Writers SHALL use no `Date.now`, no `Math.random`, no locale-dependent API and no environment value in any output.
3. THE Writers SHALL write every JSON object with its keys in a fixed order.
4. THE Writers SHALL write every sort or comparison with code-point order.
5. WHEN the Generator is run twice with the same seed and row count, THE Synth_CLI SHALL write byte-identical files for every file of the Demo_Set (P1).

### R4: Gold row (scope 3, 4)

**User Story:** As an evaluator, I want gold structured addresses created first, so that the free text is rendered from a known-correct answer.

#### Acceptance Criteria

1. THE Generator SHALL create the Gold_Rows before any Rendered_Lines.
2. THE Gold_Row SHALL contain, in this order, the keys `id`, `country`, `form`, `name`, `account`, `elements`, `sources`, `lines`, `renderOps` and `link`.
3. THE Gold_Row SHALL carry `country` as the ISO 3166-1 alpha-2 code of the generation country and `form` with the value `"structured"`.
4. THE Gold_Row `sources` SHALL record, for PstCd, one of `geonames`, `japan-post` or `synthetic`, and for TwnNm, one of `geonames`, `japan-post` or `list`.
5. IF an element is absent from the Gold_Elements, THEN THE Gold_Row `sources` SHALL contain no entry for that element.
6. THE Gold_Row `id` SHALL be unique within one Demo_Set.

### R5: Country coverage and counts (AC 3)

**User Story:** As an evaluator, I want every country to have at least 10 rows, so that per-country accuracy has a stated n.

#### Acceptance Criteria

1. THE Generator SHALL cover exactly the 30 countries JP, IN, DE, CN, SG, HK, AE, BR, GB, US, FR, NL, ES, IT, SE, DK, NO, FI, CH, BE, AT, PL, IE, KR, PH, TW, MY, AU, CA and MX.
2. WHEN the Generator is run with 500 rows, THE Generator SHALL create 20 rows for each of JP, IN, DE, CN, SG, HK, AE, BR, GB and US and 15 rows for each of the other 20 countries.
3. WHEN the Generator is run with fewer rows than 500, THE Generator SHALL assign countries in round-robin order, following the passes of the 500-row assignment.
4. THE Generator SHALL create at least 10 rows for each of the 30 countries WHEN the row count is 500.

### R6: Town and postcode data (scope 3)

**User Story:** As an evaluator, I want town and postcode pairs from open data, so that the gold addresses are plausible without using real people's data.

#### Acceptance Criteria

1. THE Extract_Tool SHALL read the pinned `allCountries.zip` named in the Sources_Manifest and write the GeoNames Dataset_Extracts to `packages/synth/lists/`.
2. THE Extract_Tool SHALL read the pinned `KEN_ALL_ROME.zip` named in the Sources_Manifest and write the Japan Post Dataset_Extract with kanji and romaji for each prefecture, city and town.
3. IF the sha256 of an input archive differs from the value in the Sources_Manifest, THEN THE Extract_Tool SHALL exit with a non-zero status and write no output file.
4. THE Generator SHALL read the Dataset_Extracts from their committed files and use no database.
5. THE Generator SHALL give no postcode to AE and HK rows.
6. THE Generator SHALL build a Taiwan postcode from the Chromium_Pattern and mark it `synthetic`.
7. WHEN a GeoNames postcode for GB, CA, NL or IE is truncated, THE Generator SHALL complete it with a synthetic suffix that matches the Chromium_Pattern and mark PstCd `synthetic`.
8. THE Generator SHALL take TwnNm for HK and TW from the hand lists in the Synthetic_Lists and mark it `list`.
9. THE Generator SHALL accept a PstCd only IF the Chromium_Pattern for the country accepts it.
10. THE Writers SHALL write the GeoNames CC-BY 4.0 attribution and the Japan Post attribution from the Sources_Manifest into `README.md`.
11. THE `NOTICE` file SHALL carry the GeoNames CC-BY 4.0 attribution.

### R7: Synthetic names and lists (S4)

**User Story:** As a privacy reviewer, I want every person and company name to come from synthetic lists, so that no real person's data enters the repo.

#### Acceptance Criteria

1. THE Generator SHALL build every person name and every company name from tokens of the Synthetic_Lists.
2. THE Generator SHALL build street names, building names and building numbers from the Synthetic_Lists or from the Rng, and use no real person's data.
3. THE Synthetic_Lists SHALL contain Devanagari and Arabic street lists and Hong Kong and Taiwan town lists.
4. FOR ALL generated names, after NFC normalisation, case folding and whitespace collapsing, THE Generator SHALL produce only tokens that occur in the Synthetic_Lists (P4).

### R8: Noise and rendering (scope 3)

**User Story:** As an evaluator, I want messy free text, so that the eval set resembles MT-style address lines.

#### Acceptance Criteria

1. THE Renderer SHALL record every noise it applies as a Render_Op in the Gold_Row `renderOps`.
2. WHEN the Renderer applies `upper`, THE Renderer SHALL write all Rendered_Lines in upper case.
3. WHEN the Renderer applies `abbrev`, THE Renderer SHALL replace the street type in the StrtNm text and record `from` and `to`.
4. WHEN the Renderer applies `country`, THE Renderer SHALL write a country text that is the English name, the local name or the ISO code of the country, and record the text used.
5. WHEN the Renderer applies `omit`, THE Renderer SHALL drop the named element from the Rendered_Lines and from the Gold_Elements.
6. WHEN the Renderer applies `care-of`, THE Renderer SHALL add a C/O line.
7. WHEN the Renderer applies `po-box`, THE Renderer SHALL write PstBx in place of the street and building number.
8. WHEN the Renderer applies `name-in-lines`, THE Renderer SHALL write the contractor's name in one of the Rendered_Lines.
9. WHEN the Renderer applies `account-in-lines`, THE Renderer SHALL write the account number in one of the Rendered_Lines.
10. WHEN the Renderer applies `script` with `ja`, `hi`, `ru` or `ar`, THE Renderer SHALL write the street and town in that script from the Synthetic_Lists or the Dataset_Extracts.
11. WHEN the Renderer applies `town-postcode-same-line`, THE Renderer SHALL write town and postcode on one line, and otherwise on separate lines.
12. THE Renderer SHALL render each row through the Country_Template of its generation country.

### R9: Gold never asks for an invented value (S2)

**User Story:** As an evaluator, I want every gold value to be present in the free text, so that the eval set never asks the system to invent.

#### Acceptance Criteria

1. THE Gold_Elements SHALL contain Ctry only IF the row has a `country` Render_Op.
2. IF the row has no `country` Render_Op, THEN THE Generator SHALL write no country text in the Rendered_Lines and no Ctry in the Gold_Elements.
3. FOR ALL Gold_Rows and every element in the Gold_Elements, THE Renderer SHALL write the Surface_Form of the value inside one Rendered_Line (P2).

### R10: Line limits (S3)

**User Story:** As a payments analyst, I want the free text to fit four lines of 35 characters, so that it looks like an MT address block.

#### Acceptance Criteria

1. FOR ALL Gold_Rows, THE Renderer SHALL write at most 4 Rendered_Lines, each of at most 35 characters counted as code points (P3).
2. IF a rendering exceeds 4 lines or 35 characters on any line, THEN THE Renderer SHALL draw another rendering from the Rng and never truncate a value.
3. IF no rendering within the limits is found after 32 attempts, THEN THE Generator SHALL stop with an error that names the row `id`.

### R11: IBAN and accounts (S4)

**User Story:** As a payments analyst, I want valid-looking account numbers, so that the payment files pass format checks.

#### Acceptance Criteria

1. WHERE a country has an IBAN, THE Generator SHALL give each account an IBAN whose check digits satisfy ISO 7064 mod-97-10.
2. WHERE a country has no IBAN, THE Generator SHALL give each account a synthetic account number of digits.
3. FOR ALL generated IBANs, in the Master_List and in the Payment_Files, THE Generator SHALL produce an IBAN that passes mod-97 (P4).

### R12: Link cases (scope 4, AC 5)

**User Story:** As an evaluator, I want the payment files to reference the parties by IBAN or account number with deliberate matched, ambiguous and unmatched cases, so that payment-file linking can be measured.

#### Acceptance Criteria

1. THE Generator SHALL create one payment transaction for each Gold_Row, referencing the party by IBAN, or by account number WHERE the country has no IBAN.
2. WHEN the Generator is run with 500 rows, THE Generator SHALL create 6 ambiguous pairs: two master records with the same account and a name that differs only in case or whitespace, each record with `link.status` `ambiguous`.
3. WHEN the Generator is run with 500 rows, THE Generator SHALL create 6 `none` parties: the payment uses an account that is not in the Master_List, and the master record has `link.status` `none`.
4. THE Generator SHALL give every other Gold_Row `link.status` `matched`.
5. WHEN the Generator is run with fewer rows than 500, THE Generator SHALL scale the ambiguous-pair count and the `none` count in proportion to the row count.
6. THE Gold_Row `link.endToEndId` SHALL equal the EndToEndId of the row's payment transaction in the pain.001 files.

### R13: CSV and XLSX outputs (scope 4)

**User Story:** As a payroll clerk, I want the contractor list in the formats a clerk really uses, so that the demo starts from a normal upload.

#### Acceptance Criteria

1. THE Writers SHALL write `contractors.csv` as UTF-8 with a byte-order mark, the delimiter `;` and CRLF line endings.
2. THE Writers SHALL write `contractors-win1252.csv` in windows-1252 with the delimiter `;` and CRLF line endings.
3. THE Writers SHALL include in `contractors-win1252.csv` only rows whose every cell is encodable in windows-1252.
4. THE Writers SHALL transliterate or alter no cell in `contractors-win1252.csv`.
5. THE Writers SHALL write `contractors.xlsx` with SheetJS, with the same rows as `contractors.csv` and fixed workbook properties, so that the bytes are deterministic.

### R14: pain.001 outputs (scope 4, AC 4)

**User Story:** As a treasury analyst, I want payment files in two pain.001 versions, so that the demo shows hybrid and structured targets.

#### Acceptance Criteria

1. THE Writers SHALL write `payroll.pain.001.001.09.xml` and `payroll.pain.001.001.03.xml`, each with one credit-transfer transaction for each Gold_Row.
2. THE Writers SHALL write each creditor `PstlAdr` with `AdrLine` elements only, holding the same Rendered_Lines as the Master_List.
3. THE Writers SHALL escape every XML special character in names and lines and write no DOCTYPE declaration.
4. WHEN the XSD_Validator is run on the two files, THE XSD_Validator SHALL report both valid against `schemas/xsd/`.

### R15: MT101 output (scope 4)

**User Story:** As a bank operations user, I want an MT101 file in the same demo, so that the SWIFT path is also covered.

#### Acceptance Criteria

1. THE Writers SHALL write `payroll.mt101.txt` with one transaction for each Gold_Row whose name and Rendered_Lines fit field 59.
2. THE Writers SHALL treat a name and Rendered_Lines as fitting field 59 IF every character is in the SWIFT X character set and the lines number at most 4, each of at most 35 characters.
3. IF a transaction does not fit field 59, THEN THE Writers SHALL leave it out of `payroll.mt101.txt` and never truncate or transliterate it.
4. THE Writers SHALL state the number of transactions in `payroll.mt101.txt` in `README.md`.

### R16: gold.jsonl and README (scope 4, 5)

**User Story:** As a reviewer, I want the gold file and a README with the counts, so that every number the demo shows is traceable.

#### Acceptance Criteria

1. THE Writers SHALL write `gold.jsonl` with one Gold_Row for each master record, one JSON object per line.
2. THE Writers SHALL write `README.md` stating the seed, the generator version, the number of rows n for each country, the licence notes, and the sentence "every record is synthetic".
3. THE Writers SHALL write no path, date or host name from the machine that ran the Generator into `README.md`.
4. WHEN the Generator is run with 500 rows, THE Writers SHALL write a `gold.jsonl` that contains 500 rows covering exactly 30 countries, with at least 5 `ambiguous` and at least 5 `none` Link_Cases.

### R17: CLI and reproducibility (scope 6, AC 2)

**User Story:** As a maintainer, I want one command to regenerate the demo set, so that the committed files can be checked byte for byte.

#### Acceptance Criteria

1. WHEN `npm run synth -w packages/synth -- --seed <n> --rows <n> --out <dir>` is run, THE Synth_CLI SHALL write the Demo_Set into `<dir>`.
2. THE Synth_CLI SHALL resolve a relative `--out` path from the `INIT_CWD` directory.
3. WHEN the Synth_CLI is run with `--seed 4035 --rows 500`, THE Synth_CLI SHALL write files byte-identical to the committed `data/demo/`.
4. IF `--seed`, `--rows` or `--out` is missing, or the seed is not an integer from 0 to 4294967295, or the row count is not a positive integer, THEN THE Synth_CLI SHALL exit with a non-zero status, write a message to stderr and write no file.

### R18: XSD validation tool (scope 6, AC 4)

**User Story:** As a maintainer, I want to validate the XML against the build-time schemas without a network, so that the check runs in CI.

#### Acceptance Criteria

1. WHEN `npm run validate:xsd -w packages/synth -- <files>` is run, THE XSD_Validator SHALL validate each file with `xmllint-wasm` against the matching XSD in `schemas/xsd/`.
2. THE XSD_Validator SHALL make no network request.
3. IF a file is invalid or its message version has no XSD in `schemas/xsd/`, THEN THE XSD_Validator SHALL print the errors and exit with a non-zero status.

### R19: Loading through the format readers (AC 4)

**User Story:** As a developer, I want the demo files to load through the product readers, so that the demo does not depend on special-case input.

#### Acceptance Criteria

1. WHEN `contractors.csv` and `contractors-win1252.csv` are read, THE Formats_Readers SHALL load them with the delimiter `;` and the row counts the Writers wrote.
2. WHEN `contractors.xlsx` is read, THE Formats_Readers SHALL load it with the same rows as `contractors.csv`.

### R20: Privacy scan and secrets (AC 6)

**User Story:** As a privacy reviewer, I want proof that the demo set holds no personal identifiers, so that the data policy is met.

#### Acceptance Criteria

1. WHEN the Privacy_Scan is run on `data/demo/`, THE Privacy_Scan SHALL find no e-mail address, no phone number and no national-ID pattern, namely US SSN, UK NINO, IN Aadhaar and IN PAN.
2. WHEN `npx gitleaks detect --no-git --source data/demo` is run, THE gitleaks check SHALL pass.

### R21: Property suite (AC 1)

**User Story:** As a reviewer, I want each invariant proven by a property test, so that the generator cannot drift silently.

#### Acceptance Criteria

1. THE Property_Suite SHALL run S1, S2, S3 and S4 each at 200 runs or more, where each run generates a 50-row set from a seed.
2. THE Property_Suite SHALL draw seeds from a domain arbitrary that includes the seed boundaries 0, 1 and 4294967295.
3. THE Property_Suite SHALL name each test with its P-number and its S-number.
4. THE Property_Suite SHALL contain, for each of S1, S2, S3 and S4, a permanent test that a deliberately wrong implementation fails.
