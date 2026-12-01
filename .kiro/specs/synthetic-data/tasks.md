# Implementation Plan: synthetic-data

## Overview

This spec builds the seeded generator of ticket M2-24 in the new private workspace `packages/synth` and commits its output to `data/demo/`. Tasks follow this order: the workspace, the Rng, the IBAN module, the lists, the extract tool, the template type and the four template groups, the Generator, the Renderer, the Writers (one task per output group), the CLI and the XSD validator, the committed demo set, the four property tasks, the output tests, the usage-log row and a final task that runs the ticket's Validation Gate.

Hot files: `package-lock.json` changes once, in task 1 (LOCK, exclusive). No other hot file is edited: not `packages/db/src/schema/*`, `drizzle/`, `packages/core/src/provenance.ts`, `packages/rulepacks/schema.ts`, `render.yaml` or `.github/workflows/*`. `NOTICE` is edited in task 5 only.

Authoring rules that apply to every task:
- Do not open or import any file under `packages/core/src/structuring/parsers/`. The templates in tasks 7 to 10 are a separate author pass (ADR 0020).
- No `Date.now`, `Math.random`, `toLocale*`, `Intl` or `localeCompare` in `packages/synth/src/` or `packages/synth/templates/`. Sort with code-point comparison. Write JSON keys in a fixed order.
- Every record is synthetic. No real person's data. Names come from `lists/`.
- Open point for task 7 to 10: no country of the 30 has Cyrillic as its main script, so the authors decide which countries list `ru` in their template `scripts` (and add a Cyrillic street list in `lists/streets-cyrillic.ts`). Record the choice in the template header and in `README.md` generation.

Every property task states these shared rules:
- The test uses fast-check with the domain arbitraries from `design.md` (`seedArb`, `goldRowArb`, `opSetArb`), never a bare `fc.string()`. The arbitraries generate address lines with whitespace runs (including 3 or more), tabs and no-break spaces, Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, NFC and NFD forms, and lengths around 15, 16, 17; 34, 35, 36; 69, 70, 71.
- `numRuns` is at least 200 and each run generates a 50-row set. The test name contains the P-number and the S-number.
- The task records one deliberately wrong implementation the property fails on, kept as a permanent test named `<P-number> catches planted bug: <bug>`. The counterexample and seed from the fast-check output replace `_TBD_` in the planted-bug table of `design.md` before the real code is restored. A property that never failed proves nothing.

## Tasks

- [x] 1. Set up the workspace and the dependencies (M2-24)
  - Complete `packages/synth/package.json` (private, `type: module`, scripts `synth`, `validate:xsd`, `extract`, `test`, `typecheck`), add `xmllint-wasm` 5.3.0 and confirm `@4x35/formats`, `iconv-lite` 0.7.3, `xlsx` (SheetJS tarball) and `fast-check` 4.10.2 are listed; add `packages/synth` to the root `workspaces`; run `npm install` so `package-lock.json` is updated once.
  - Create the directories `src/`, `templates/`, `lists/` and `test/` with their tsconfig files, and confirm the `Dockerfile` copies none of `packages/synth` into the runtime image (add a `.dockerignore` line only if the Dockerfile would copy it).
  - Files: `packages/synth/package.json`, `packages/synth/tsconfig.json`, `packages/synth/test/tsconfig.json`, `package.json`, `package-lock.json`, `.dockerignore`.
  - _Requirements: R2.1, R2.2, R2.3, R2.4, R2.6_

- [x] 2. Implement the Rng (M2-24)
  - Create `packages/synth/src/rng.ts` with `createRng(seed)`: splitmix32 expands the seed to four words, sfc32 draws `next`, with `int` (rejection-sampled), `pick`, `chance`, `shuffle` and `fork`. Reject a seed that is not an integer from 0 to 4294967295.
  - Add tests in `examples.test.ts`: fixed first values for seeds 0, 1 and 4035, `int` range, `shuffle` permutation, and different streams from two `fork` labels.
  - Files: `packages/synth/src/rng.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R3.1, R3.2_

- [x] 3. Implement the IBAN module (M2-24)
  - Create `packages/synth/src/iban.ts` with `IBAN_LAYOUT` for DE, GB, FR, NL, ES, IT, SE, DK, NO, FI, CH, BE, AT, PL, IE, AE and BR, `makeIban`, `isValidIban` (mod-97-10 in chunks, no bigint) and `accountNumber` for the other 13 countries.
  - Add tests: a published example IBAN per country passes, a one-digit change fails, and generated IBANs have the layout length.
  - Files: `packages/synth/src/iban.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R11.1, R11.2_

- [x] 4. Write the Synthetic_Lists (M2-24)
  - Create `packages/synth/lists/names.ts` (synthetic given and family names), `companies.ts` (stems and legal forms), `streets.ts` (street names per country with street types and abbreviation pairs), `streets-devanagari.ts`, `streets-arabic.ts`, `streets-cyrillic.ts` and `towns-hk-tw.ts` (hand lists of Hong Kong and Taiwan towns). Invent no real person's name; use made-up tokens.
  - Add tests: lists are non-empty, hold no duplicates after case folding, and the Devanagari and Arabic lists contain only letters of their script.
  - Files: `packages/synth/lists/*.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R7.1, R7.2, R7.3_

- [x] 5. Implement the Extract_Tool and commit the Dataset_Extracts (M2-24)
  - Create `packages/synth/src/extract.ts`: check the sha256 of `data/raw/geonames-allCountries.zip` and `data/raw/japanpost-KEN_ALL_ROME.zip` against `data/sources.json` (exit 1 with no output on a mismatch), read the archives with a `node:zlib` zip reader, keep at most 200 evenly spaced `(postcode, town, admin1)` rows per country in code-point order, drop and count rows the Chromium_Pattern rejects, decode Shift_JIS with `iconv-lite`, and write `lists/geonames-postal.json` and `lists/japanpost-roman.json` with fixed key order.
  - Run the tool once and commit both extracts. Add the GeoNames CC-BY 4.0 attribution line from `data/sources.json` to `NOTICE` if it is missing.
  - Add tests: a hash mismatch on a small fixture archive exits non-zero and writes nothing; the zip reader reads a fixture archive built in the test.
  - Files: `packages/synth/src/extract.ts`, `packages/synth/lists/geonames-postal.json`, `packages/synth/lists/japanpost-roman.json`, `NOTICE`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R6.1, R6.2, R6.3, R6.4, R6.9, R6.11_

- [x] 6. Define the Country_Template type and registry (M2-24)
  - Create `packages/synth/templates/index.ts` with `CountryTemplate`, `LayoutInput` and `templateFor(cc)`, which throws for a country without a template. Include a header comment that the templates were written without reading parser code.
  - Add a test that `templateFor` has an entry for each of the 30 countries (it fails until tasks 7 to 10 are done).
  - Files: `packages/synth/templates/index.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R2.5, R8.12_

- [x] 7. Write the asia-pacific templates (M2-24)
  - Create `packages/synth/templates/asia-pacific.ts` with the Country_Templates for JP, IN, CN, SG, HK, KR, PH, TW, MY and AU: layout order, street-type abbreviation pairs, country texts (English, local, ISO code) and the `scripts` each supports (`ja` for JP, `hi` for IN). HK and AE rows have no postcode slot; TW gets one.
  - Files: `packages/synth/templates/asia-pacific.ts`.
  - _Requirements: R6.5, R6.6, R8.4, R8.10, R8.12_

- [x] 8. Write the Middle East and Latin America templates (M2-24)
  - Create `packages/synth/templates/mideast-latam.ts` with the Country_Templates for AE, BR and MX (AE with `ar`; no postcode for AE).
  - Files: `packages/synth/templates/mideast-latam.ts`.
  - _Requirements: R6.5, R8.4, R8.10, R8.12_

- [x] 9. Write the Europe templates (M2-24)
  - Create `packages/synth/templates/europe.ts` with the Country_Templates for DE, FR, NL, ES, IT, SE, DK, NO, FI, CH, BE, AT, PL, IE and GB, including the PO-box wording and the abbreviation pairs of each country, and the countries chosen for `ru` (see the open point in the Overview).
  - Files: `packages/synth/templates/europe.ts`.
  - _Requirements: R8.3, R8.4, R8.7, R8.10, R8.12_

- [x] 10. Write the North America templates (M2-24)
  - Create `packages/synth/templates/north-america.ts` with the Country_Templates for US and CA (state or province slot, ZIP and postal-code layout).
  - Files: `packages/synth/templates/north-america.ts`.
  - _Requirements: R8.3, R8.4, R8.12_

- [x] 11. Implement the Generator (M2-24)
  - Create `packages/synth/src/generate.ts` with the types of `design.md`, `GENERATOR_VERSION`, `COUNTRY_ORDER`, the pass-based country sequence, the per-row draw (town and postcode pair, synthetic completion of truncated GB, CA, NL and IE codes, TW postcode from the Chromium_Pattern, none for AE and HK, `sources`, `name`, `account`), the Render_Op draw, the `omit` eligibility rule, Ctry only with a `country` op, and the link-case pass (ambiguous pairs with whitespace-and-case name variants, `none` parties, scaled counts, `endToEndId`).
  - Add tests: a 500-row set has 20 rows for the ten countries and 15 for the other twenty; 6 ambiguous pairs and 6 `none`; unique ids; `sources` entries only for present elements; every PstCd accepted by the Chromium_Pattern; TW, GB, CA, NL and IE completed codes marked `synthetic`; HK and TW towns marked `list`; a 50-row set covers at least 30 countries.
  - Files: `packages/synth/src/generate.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R5.1, R5.2, R5.3, R5.4, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R7.1, R7.2, R9.1, R9.2, R11.1, R11.2, R12.1, R12.2, R12.3, R12.4, R12.5, R12.6_

- [x] 12. Implement the Renderer and `surfaceForm` (M2-24)
  - Create `packages/synth/src/render.ts` and export `surfaceForm`: apply the ops in the order of `design.md`, record them in `renderOps`, retry with the forked Rng when a rendering has more than 4 lines or a line over 35 code points, up to 32 attempts, and throw `RenderError(id)` after that. Never truncate.
  - Add one example per Render_Op (`upper`, `abbrev` with `from` and `to`, `country`, `omit` with the element missing from gold, `care-of`, `po-box`, `name-in-lines`, `account-in-lines`, each `script`, both town and postcode layouts), a row with no `country` op that has no Ctry and no country text, and a `RenderError` test with a template forced to overflow.
  - Files: `packages/synth/src/render.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R8.10, R8.11, R9.1, R9.2, R9.3, R10.1, R10.2, R10.3_

- [x] 13. Implement the CSV and XLSX writers (M2-24)
  - Create `packages/synth/src/writers.ts` with `writeDemoSet` (file name to bytes, fixed key order) and the writers for `contractors.csv` (UTF-8 BOM, `;`, CRLF), `contractors-win1252.csv` (rows that round-trip through windows-1252 only; no transliteration) and `contractors.xlsx` (SheetJS, one sheet, fixed workbook properties).
  - Add tests: BOM, delimiter and CRLF; the win1252 cells decode back unchanged; two XLSX runs are byte-equal.
  - Files: `packages/synth/src/writers.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R3.2, R3.3, R3.4, R13.1, R13.2, R13.3, R13.4, R13.5_

- [x] 14. Implement the pain.001 writers (M2-24)
  - Extend `writers.ts` with `payroll.pain.001.001.09.xml` and `payroll.pain.001.001.03.xml`: one `PmtInf`, a synthetic debtor, one `CdtTrfTxInf` per row, creditor `PstlAdr` with `AdrLine` only, escaped XML, no DOCTYPE, fixed message id, timestamp, date and currency.
  - Add tests: only `AdrLine` children under `PstlAdr`; the `EndToEndId` values equal the gold `link.endToEndId`; XML special characters are escaped.
  - Files: `packages/synth/src/writers.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R12.6, R14.1, R14.2, R14.3_

- [x] 15. Implement the MT101 writer (M2-24)
  - Extend `writers.ts` with `payroll.mt101.txt` and `fitsField59`: include a transaction only when every code point is in the SWIFT X set and the name plus lines fit at most four lines of 35 characters after the optional account line; skip others without truncating or transliterating.
  - Add tests: a row with a tab or no-break space is skipped; a fitting row is written whole.
  - Files: `packages/synth/src/writers.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R15.1, R15.2, R15.3_

- [x] 16. Implement the gold.jsonl and README writers (M2-24)
  - Extend `writers.ts` with `gold.jsonl` (one Gold_Row per line, keys in the order of R4.2, LF) and `README.md` (seed, generator version, n per country, MT101 transaction count, win1252 row count, licence notes with the GeoNames and Japan Post attributions from `data/sources.json`, the sentence "every record is synthetic", no machine path or date).
  - Add tests: line count equals the row count; the README lists n for each of the 30 countries.
  - Files: `packages/synth/src/writers.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R6.10, R15.4, R16.1, R16.2, R16.3, R16.4_

- [x] 17. Implement the Synth_CLI (M2-24)
  - Create `packages/synth/src/cli.ts` with `parseArgs(argv, env)` and the file output: `--seed`, `--rows`, `--out`, a relative `--out` resolved from `INIT_CWD`, status 2 and a stderr message with no file written for a missing or invalid argument.
  - Add tests: relative path resolution; the three invalid-argument cases write nothing and exit non-zero.
  - Files: `packages/synth/src/cli.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R17.1, R17.2, R17.4_

- [x] 18. Implement the XSD_Validator (M2-24)
  - Create `packages/synth/src/validate-xsd.ts`: pick the XSD in `schemas/xsd/` from the file's namespace, validate with `xmllint-wasm`, print `ok` or the errors per file, exit 1 on any failure or a version with no XSD, make no network request.
  - Add tests: a valid file passes; an invalid file (a missing mandatory element) fails with non-zero status.
  - Files: `packages/synth/src/validate-xsd.ts`, `packages/synth/test/examples.test.ts`.
  - _Requirements: R18.1, R18.2, R18.3_

- [x] 19. Generate and commit `data/demo/` (M2-24)
  - Run `npm run synth -w packages/synth -- --seed 4035 --rows 500 --out data/demo` and commit the eight files. If the Privacy_Scan or gitleaks reports a hit, fix the lists or the draw and regenerate; do not edit a generated file by hand.
  - Files: `data/demo/contractors.csv`, `data/demo/contractors-win1252.csv`, `data/demo/contractors.xlsx`, `data/demo/payroll.pain.001.001.09.xml`, `data/demo/payroll.pain.001.001.03.xml`, `data/demo/payroll.mt101.txt`, `data/demo/gold.jsonl`, `data/demo/README.md`.
  - _Requirements: R5.2, R5.4, R12.2, R12.3, R16.4, R17.3_

- [x] 20. Property task: P1 same seed, same bytes (S1) (M2-24)
  - Create `packages/synth/test/synth.property.test.ts` with the P1 test: for each seed from `seedArb`, `writeDemoSet(generate(seed, 50))` twice, with an unrelated `generate(otherSeed, 10)` between, gives equal bytes for every file, at ≥ 200 runs.
  - Record the planted bug (a module-level counter in the `EndToEndId` suffix of the pain.001 writer), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/synth/test/synth.property.test.ts`, `.kiro/specs/synthetic-data/design.md`.
  - _Requirements: R3.5, R21.1, R21.2, R21.3, R21.4_
  - **Validates: P1**

- [x] 21. Property task: P2 gold never asks for an invented value (S2) (M2-24)
  - Extend the Property_Suite with the P2 test: for every gold `(element, value)`, `surfaceForm` occurs inside one line; `Ctry` exists exactly when a `country` op exists; plus a render-level test over `goldRowArb` and `opSetArb`; at ≥ 200 runs.
  - Record the planted bug (`po-box` drops the street from the lines but keeps StrtNm and BldgNb in the gold), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/synth/test/synth.property.test.ts`, `.kiro/specs/synthetic-data/design.md`.
  - _Requirements: R9.1, R9.2, R9.3, R21.1, R21.2, R21.3, R21.4_
  - **Validates: P2**

- [x] 22. Property task: P3 lines fit the MT block (S3) (M2-24)
  - Extend the Property_Suite with the P3 test: every row has at most 4 lines and every line at most 35 code points (counted with `Array.from`); plus a render-level test over `goldRowArb` with street and town lengths around 34, 35 and 36 that asserts either the limits hold or `RenderError` is thrown; at ≥ 200 runs.
  - Record the planted bug (`name-in-lines` adds its line without the 4-line check), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/synth/test/synth.property.test.ts`, `.kiro/specs/synthetic-data/design.md`.
  - _Requirements: R10.1, R10.2, R10.3, R21.1, R21.2, R21.3, R21.4_
  - **Validates: P3**

- [x] 23. Property task: P4 valid IBANs, listed names (S4) (M2-24)
  - Extend the Property_Suite with the P4 test: every IBAN in the Master_List and the payments passes `isValidIban` (an independent mod-97 in the test, not the module under test), and every name, after NFC, case folding and whitespace collapsing, has tokens that all occur in the Synthetic_Lists, at ≥ 200 runs.
  - Record the planted bug (`makeIban` computes `97 - mod97(...)`), capture the counterexample and seed, update `design.md`, then restore the correct implementation.
  - Files: `packages/synth/test/synth.property.test.ts`, `.kiro/specs/synthetic-data/design.md`.
  - _Requirements: R7.4, R11.3, R21.1, R21.2, R21.3, R21.4_
  - **Validates: P4**

- [x] 24. Write the output and independence tests (M2-24)
  - Create `packages/synth/test/outputs.test.ts`: `data/demo/` has all eight files; `gold.jsonl` has 500 rows over 30 countries with n ≥ 10, at least 5 `ambiguous` and 5 `none`; `inspectCsv`/`parseCsv` load both CSV files and `parseXlsx` loads the XLSX with the CSV's rows; both pain.001 files pass the XSD validator; the Privacy_Scan finds nothing; the coverage test shows every Render_Op kind and script appears over the property seeds; an independence scan finds no import of `@4x35/core` or `structuring/parsers` under `packages/synth`.
  - Files: `packages/synth/test/outputs.test.ts`.
  - _Requirements: R2.4, R2.5, R14.4, R16.4, R19.1, R19.2, R20.1_

- [x] 25. Log the spec creation in the Usage_Log (M2-24)
  - Add a row to `docs/kiro-usage.md` for this spec's creation: date, ticket M2-24, surface, what ran, Kiro version, and credits used (from `/usage` before and after).
  - Files: `docs/kiro-usage.md`.
  - _Requirements: R1.4_

- [x] 26. Run the ticket's Validation Gate (M2-24)
  - Run `npx vitest run packages/synth`; run `npm run synth -w packages/synth -- --seed 4035 --rows 500 --out "$TMPDIR/synth"` and `diff -r "$TMPDIR/synth" data/demo --exclude=README.md`; check `wc -l < data/demo/gold.jsonl` prints 500; run `npm run validate:xsd -w packages/synth -- data/demo/payroll.pain.001.001.09.xml data/demo/payroll.pain.001.001.03.xml`; run `npx gitleaks detect --no-git --source data/demo`; run `npx tsc -b`, `npx biome check packages/synth` and `./scripts/landing-checks.sh --fast`.
  - Files: none (verification only).
  - _Requirements: R1.1, R14.4, R17.3, R18.1, R20.2, R21.1_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "4", "5", "18"] },
    { "id": 2, "tasks": ["6"] },
    { "id": 3, "tasks": ["7", "8", "9", "10"] },
    { "id": 4, "tasks": ["11"] },
    { "id": 5, "tasks": ["12"] },
    { "id": 6, "tasks": ["13"] },
    { "id": 7, "tasks": ["14"] },
    { "id": 8, "tasks": ["15"] },
    { "id": 9, "tasks": ["16"] },
    { "id": 10, "tasks": ["17"] },
    { "id": 11, "tasks": ["19"] },
    { "id": 12, "tasks": ["20", "21", "22", "23", "24"] },
    { "id": 13, "tasks": ["25"] },
    { "id": 14, "tasks": ["26"] }
  ]
}
```
