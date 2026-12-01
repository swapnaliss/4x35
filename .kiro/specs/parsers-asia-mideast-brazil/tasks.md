# Implementation Plan: Parsers for Asia, Middle East and Brazil (M2-12)

## Overview

Ticket M2-12 adds seven per-country line parsers (JP, IN, CN, SG, HK, AE, BR) to the structuring pipeline built by M2-10. The plan builds the shared `common.ts` first, then one parser per country, then registers them in `index.ts`. It then writes the hand-written synthetic fixtures and the Fixture_Test, and adds one property task per P-PAR property. The last task logs the work in `docs/kiro-usage.md`.

All source files live under `packages/core/src/structuring/parsers/asia-mideast-brazil/`. Tests live under `packages/core/test/structuring/parsers/asia-mideast-brazil/`. Fixtures live under `fixtures/structuring/parsers/`. No other file under `packages/core/src/structuring/` changes (R2.4). The language is TypeScript, as in the design.

## Tasks

- [x] 1. Create `common.ts` with the claim set, pre-processor and shared recognisers (M2-12)
  - Create `common.ts` with `GroupParser`, `ParseResult`, `CandidateFlag`, `defineParser`, `Builder`, `prepare`, `allSegments`, `foldKey`, `nameSet`, `uniqueToken`, `lastWordRun`, `group`, `matches`, `words`, `trimRange` and `sub`.
  - `Builder` holds the Claim_Set: `free`, `claim`, `has`, `freeRuns`, `span`, `transform`, `finding` and `result`. A second candidate that overlaps a claimed range is rejected, and an element is emitted at most once.
  - `defineParser(cc, rules)` returns a `GroupParser` with `id` `parser.<cc>`, `version` 1, `countries` `[cc]`, `analyse` and `parse` (`parse` returns the candidates of `analyse`). It runs the rules only when `input.country` equals `cc`.
  - `analyse` returns one Candidate_Flag per candidate. For `PstCd` it sets `zipMatch` against the chromium `zip` pattern.
  - `prepare` skips the `countryLine`, lines starting `/`, and `C/O` or `c/o` lines. Under `mtOptionF` it skips `1/` lines and reads `2/` and `3/CC/` after the code. It drops a trailing country-alias token for the parser's country, splits on commas into Segments and keeps NFC offsets.
  - Shared recognisers `poBox`, `floor`, `room`, `building` and `street` propose only `span` candidates and emit values whole.
  - Emit only `span` and `transform` provenance. No I/O, framework, SDK or database import.
  - _Requirements: R2.5, R2.6, R2.7, R2.8, R2.9, R3.1, R3.2, R3.3, R3.4, R3.5, R3.6, R3.7, R3.8, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6, R4.7, R4.8, R5.1, R5.2, R5.3, R5.4, R5.5, R5.6_

- [x] 2. Implement JP_Parser in `jp.ts` (M2-12)
  - Latin rules: `PstCd` from exactly one `\d{3}-?\d{4}` token (optional `〒`), `DstrctNm` for `-ku`, `TwnNm` for `-shi` or `City`, `CtrySubDvsn` for a prefecture from chromium `sub_lnames` (macrons folded for comparison only), the prefecture-as-town rule after a ward token, and `TwnLctnNm`.
  - Leave the chōme-ban-gō block number such as `4-3-2` unassigned. Apply the shared building and floor recognisers.
  - Kanji and kana rules: prefecture from `sub_keys`, `TwnNm` for a run ending `市`, `DstrctNm` for a run ending `区`, `TwnLctnNm` for the Han run up to the first digit or `丁目`, and `PstCd`. Emit no Latin value for kanji input.
  - Worked example: `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001` gives `TwnNm` `TOKYO`, `DstrctNm` `Bunkyo-ku`, `PstCd` `112-0001` and `TwnLctnNm` `Hakusan`, all `span`.
  - Build the parser with `defineParser("JP", ...)`, `id` `parser.jp`.
  - _Requirements: R2.3, R6.1, R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R6.10, R6.11, R6.12, R6.13_

- [x] 3. Implement IN_Parser in `in.ts` (M2-12)
  - `PstCd` from exactly one six-digit token bounded by non-digits, and none when there is more than one.
  - Merged_Postcode: `TwnNm` from the word run before the PIN, or `CtrySubDvsn` when that run is a state from chromium `sub_keys` or `sub_names`. A piece before a state name becomes `TwnNm`. A state-only piece leaves `TwnNm` empty.
  - Exclude Landmark_Segments (`Near`, `Nr.`, `Opp.`, `Opposite`, `Behind`, `Beside`, `Next to`) from every rule so they give no `StrtNm` and no other element.
  - Apply the shared street, flat, building and PO box recognisers.
  - Build the parser with `defineParser("IN", ...)`, `id` `parser.in`.
  - _Requirements: R2.3, R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R7.7, R7.8_

- [x] 4. Implement CN_Parser in `cn.ts` (M2-12)
  - `PstCd` from exactly one six-digit token, and none when there is more than one.
  - Latin rules: `DstrctNm` for `District` or `Qu`, `CtrySubDvsn` for a province from chromium `sub_lnames` (with or without `Sheng` or `Province`), bare Beijing, Shanghai, Tianjin and Chongqing as `TwnNm` and not `CtrySubDvsn`, and `TwnNm` for an unclaimed place-name piece before the postcode or after the district.
  - Apply the shared street recogniser, including `No. 88 X Road` and `88 X Road`.
  - Chinese-script rules: `CtrySubDvsn` from `sub_keys`, `TwnNm` for a run ending `市`, `DstrctNm` for a run ending `区`, `PstCd`, and 北京市, 上海市, 天津市 and 重庆市 as `TwnNm`. Emit no Latin value for Chinese-script input.
  - Build the parser with `defineParser("CN", ...)`, `id` `parser.cn`.
  - _Requirements: R2.3, R8.1, R8.2, R8.3, R8.4, R8.5, R8.6, R8.7, R8.8, R8.9, R8.10_

- [x] 5. Implement SG_Parser in `sg.ts` (M2-12)
  - `SINGAPORE` followed by a six-digit token gives `TwnNm` `SINGAPORE` and `PstCd`. `S123456` and `S(123456)` give the digits only. A single six-digit token gives `PstCd`, and more than one gives none.
  - `Blk` or `Block` plus a block number gives `BldgNb` and `StrtNm` with the rest of the Segment.
  - `#05-12` gives `Flr` `05` and `Room` `12`. Apply the shared building recogniser.
  - `SINGAPORE` without a postcode leaves `TwnNm` empty.
  - Build the parser with `defineParser("SG", ...)`, `id` `parser.sg`.
  - _Requirements: R2.3, R9.1, R9.2, R9.3, R9.4, R9.5, R9.6, R9.7, R9.8_

- [x] 6. Implement HK_Parser in `hk.ts` (M2-12)
  - Never propose `PstCd`. When the record contains `999077`, return the Parser_Finding `parser.hk.placeholder_postcode` with severity `warn` and a null target.
  - `CtrySubDvsn` for a whole Segment `Kowloon`, `Hong Kong Island` or `New Territories`. `TwnNm` for a whole Segment in the closed list of the 18 districts and the named localities in `design.md`.
  - `Room` for `Flat`, `Room` or `Unit`, `Flr` for `12/F`, and the shared building and street recognisers.
  - Build the parser with `defineParser("HK", ...)`, `id` `parser.hk`.
  - _Requirements: R2.3, R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7, R10.8_

- [x] 7. Implement AE_Parser in `ae.ts` (M2-12)
  - Never propose `PstCd`, and never propose `TwnNm`.
  - `PstBx` from `P.O. Box` or `PO Box` plus a number, number only. `CtrySubDvsn` for a whole piece equal to a chromium `sub_lnames` emirate or `Emirate of <name>`.
  - Apply the shared room (office), floor, building and street recognisers.
  - Worked example: `PO BOX 12345 DUBAI` gives `PstBx` `12345` and no `PstCd`.
  - Build the parser with `defineParser("AE", ...)`, `id` `parser.ae`.
  - _Requirements: R2.3, R11.1, R11.2, R11.3, R11.4, R11.5, R11.6_

- [x] 8. Implement BR_Parser in `br.ts` (M2-12)
  - `PstCd` from exactly one `\d{5}-?\d{3}` token. A dashed CEP is a `span`. An undashed CEP is a `transform` with `postcode-format.br@1`, which is the only place the dash is inserted. A dotted CEP such as `01.310-100` leaves `PstCd` empty, and so does more than one CEP token.
  - `CIDADE - UF`, `CIDADE/UF` and `CIDADE UF` give `TwnNm` and `CtrySubDvsn` when the UF is in chromium `sub_keys`.
  - Street types `Rua`, `R.`, `Avenida`, `Av.`, `Alameda`, `Travessa`, `Praça`, `Estrada`, `Rodovia` and `Largo` give `StrtNm` with the type word and `BldgNb`. `s/n` gives no `BldgNb`.
  - `DstrctNm` for the bairro forms, `Room` for `Apto`, `Sala` and `Conj.`, and `Flr` for `5º andar`.
  - Build the parser with `defineParser("BR", ...)`, `id` `parser.br`.
  - _Requirements: R2.3, R3.3, R12.1, R12.2, R12.3, R12.4, R12.5, R12.6, R12.7, R12.8, R12.9, R12.10, R12.11_

- [x] 9. Register the parsers in `asia-mideast-brazil/index.ts` (M2-12)
  - Edit `index.ts` to export `ASIA_MIDEAST_BRAZIL_PARSERS` with exactly JP_Parser, IN_Parser, CN_Parser, SG_Parser, HK_Parser, AE_Parser and BR_Parser.
  - Confirm that no other file under `packages/core/src/structuring/` changed: run `git diff --name-only -- packages/core/src/structuring/` and check that every path is under `parsers/asia-mideast-brazil/`. `parsers/types.ts`, `parsers/registry.ts` and `pipeline.ts` must be unchanged.
  - _Requirements: R2.1, R2.2, R2.4_

- [x] 10. Write the JP fixtures `fixtures/structuring/parsers/jp.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Include `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001` expecting `TwnNm` `TOKYO`, `DstrctNm` `Bunkyo-ku` and `PstCd` `112-0001`, all `span`.
  - Include a kanji-only record whose expected result has no Latin value.
  - Each record has `id`, `note`, `country`, `originalLines`, `expect` and `empty`, and may have `mtOptionF`, `countryLine` and `findings`.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6, R16.8, R16.9_

- [x] 11. Write the IN fixtures `fixtures/structuring/parsers/in.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Cover a Merged_Postcode such as `MUMBAI 400001`, a state before the PIN, a Landmark_Segment and a record with two PINs.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6_

- [x] 12. Write the CN fixtures `fixtures/structuring/parsers/cn.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Cover Latin and Chinese-script records, a bare municipality, a province with `Sheng`, and a Chinese-script record with no Latin value.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6_

- [x] 13. Write the SG fixtures `fixtures/structuring/parsers/sg.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Cover `SINGAPORE 123456`, `S(123456)`, `Blk 123A`, `#05-12` and `SINGAPORE` without a postcode.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6_

- [x] 14. Write the HK fixtures `fixtures/structuring/parsers/hk.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Include a record with `999077` that expects no `PstCd` and the finding `parser.hk.placeholder_postcode`.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6, R16.10_

- [x] 15. Write the AE fixtures `fixtures/structuring/parsers/ae.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Include `PO BOX 12345 DUBAI` expecting `PstBx` `12345` and no `PstCd`.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6, R16.11_

- [x] 16. Write the BR fixtures `fixtures/structuring/parsers/br.jsonl` (M2-12)
  - At least 15 hand-written Fixture_Records with fictional parties only, independent of the M2-24 generator templates.
  - At least 3 records with a non-empty `empty` list.
  - Messy MT-style records: all-caps text, a name and an account in the lines, `C/O` lines, wrong line breaks and a missing country.
  - Cover a dashed CEP (`span`), an undashed CEP (`transform` with `postcode-format.br@1`), a dotted CEP left empty, `CIDADE - UF`, `s/n`, a bairro, `Apto` and `5º andar`.
  - Use `{value, kind: "transform", transform}` in `expect` for the transform case.
  - _Requirements: R16.1, R16.2, R16.3, R16.4, R16.5, R16.6_

- [x] 17. Write the Fixture_Test and Fixture_Report in `fixtures.test.ts` (M2-12)
  - Load each of the seven `.jsonl` files and run every Fixture_Record through its Country_Parser `analyse`, passing `mtOptionF` and `countryLine` when present.
  - Require the produced fields to equal `expect` exactly, no candidate for each element in `empty`, and the Parser_Findings to equal `findings` when present.
  - Add example assertions for the JP `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001` record, the kanji-only JP record, the HK `999077` record and the AE `PO BOX 12345 DUBAI` record.
  - Write the Fixture_Report to `$TMPDIR/parsers-asia-mideast-brazil.json` with per-field exact-match counts and n per country, and print it. State no accuracy claim beyond the counts and n.
  - Check that each file has at least 15 records and at least 3 records with a non-empty `empty` list.
  - _Requirements: R16.1, R16.3, R16.7, R16.8, R16.9, R16.10, R16.11, R16.12, R16.13_

- [x] 18. Write the P-PAR-1 never-invent property tests (M2-12)
  - Create `arbitraries.ts` with the domain arbitraries from `design.md`: whitespace runs of 3 or more, tabs, non-breaking spaces, NFC and NFD forms, CJK, Devanagari, Arabic, Cyrillic and Latin with diacritics, line lengths around 15, 16, 17, 34, 35, 36, 69, 70 and 71, per-country vocabulary, `parserInput(cc)` and `vocabFreeRecord(cc)`. No bare `fc.string()`.
  - Create the seven `<cc>.property.test.ts` files. Add one test per parser named `P-PAR-1 <CC>` that replays every candidate through `buildProposal` and requires `rejected = []` and kind in {`span`, `transform`}. Use `numRuns` of at least 1,000.
  - Planted bug: make `Builder.span` push `value: text.slice(start, end) + " "`. Run the test, confirm it fails, and record the counterexample and seed in the "Planted-bug record" section of `design.md`. Then restore the real code and confirm the test passes.
  - **Validates: P-PAR-1**
  - _Requirements: R3.9, R15.1, R15.2, R15.3, R15.4_

- [x] 19. Write the P-PAR-2 never-truncate property tests (M2-12)
  - Add one test per parser named `P-PAR-2 <CC>` to each `<cc>.property.test.ts`. Require every candidate value to equal the full source slice of its span (or the exact transform output), no span to start or end inside a word in a space-delimited script, and a town, district or street piece of up to 4 x 35 characters to come back whole. Use `numRuns` of at least 1,000.
  - Planted bug: make the `br.cep_undashed` transform call use only the first 7 of the 8 digits. Run the test, confirm it fails, and record the counterexample and seed in `design.md`. Then restore the real code and confirm the test passes.
  - **Validates: P-PAR-2**
  - _Requirements: R13.1, R13.2, R13.3, R15.1, R15.2, R15.3, R15.4_

- [x] 20. Write the P-PAR-3 determinism property tests (M2-12)
  - Add one test per parser named `P-PAR-3 <CC>` to each `<cc>.property.test.ts`. Require identical candidates, findings and flags for an input and its structured clone. Use `numRuns` of at least 300.
  - Planted bug: sort `Builder.claimed` with `Math.random()` before `freeRuns` reads it. Run the test, confirm it fails, and record the counterexample and seed in `design.md`. Then restore the real code and confirm the test passes.
  - **Validates: P-PAR-3**
  - _Requirements: R14.1, R15.1, R15.2, R15.3, R15.4_

- [x] 21. Write the P-PAR-4 robustness property tests (M2-12)
  - Add one test per parser named `P-PAR-4 <CC>` to each `<cc>.property.test.ts`. Use string arrays of up to 4 lines of 35 characters in any script, including full Unicode. Require `analyse` to return without throwing within 50 ms. Use `numRuns` of at least 300.
  - Planted bug: change a bounded quantifier (`{0,6}`) in a shared-recogniser regex to an unbounded one (`*`) in a backtracking-prone alternation. Run the test, confirm it fails, and record the counterexample and seed in `design.md`. Then restore the real code and confirm the test passes.
  - **Validates: P-PAR-4**
  - _Requirements: R14.2, R15.1, R15.2, R15.3, R15.4_

- [x] 22. Write the P-PAR-5 disjoint-ranges property tests (M2-12)
  - Add one test per parser named `P-PAR-5 <CC>` to each `<cc>.property.test.ts`. Require the source ranges (the `span`, or the `source` of a `transform`) of the returned candidates to be pairwise disjoint. Use `numRuns` of at least 300.
  - Planted bug: remove the `free(start, end)` check from `Builder.claim`. Run the test, confirm it fails, and record the counterexample and seed in `design.md`. Then restore the real code and confirm the test passes.
  - **Validates: P-PAR-5**
  - _Requirements: R14.3, R15.1, R15.2, R15.3, R15.4_

- [x] 23. Write the P-PAR-6 emit-nothing-unsettled property tests (M2-12)
  - Add one test per parser named `P-PAR-6 <CC>` to each `<cc>.property.test.ts`. Require only the elements named for the country in R6 to R12. HK and AE never emit `PstCd`. A `vocabFreeRecord` yields no candidate. JP kanji-only records emit no Latin value. Removing the postcode token removes `PstCd`. Use `numRuns` of at least 300.
  - Planted bug: remove the `input.country === countryCode` guard in `defineParser` and call `analyse` directly, or remove the vocabulary check from one shared recogniser. Run the test, confirm it fails, and record the counterexample and seed in `design.md`. Then restore the real code and confirm the test passes.
  - **Validates: P-PAR-6**
  - _Requirements: R14.4, R14.5, R14.6, R14.7, R14.8, R15.1, R15.2, R15.3, R15.4_

- [x] 24. Add the `docs/kiro-usage.md` entry for the spec (M2-12)
  - This entry is done by Claude Code, not by this spec's author. Mark it so in the row.
  - Append one row to `docs/kiro-usage.md` for the creation of the Parsers_Spec with the date, ticket M2-12, surface, what ran, Kiro version and credits used. Take the credits from `/usage` before and after. Do not estimate or invent a figure.
  - _Requirements: R1.4_

## Notes

- Every task is required. Test work sits inside the task it validates, so no sub-task is marked optional.
- Tasks 2 to 8 each write one parser file and follow task 1. Task 9 registers them.
- Fixture tasks 10 to 16 are independent hand-written data files.
- Each property task plants one deliberate bug, records the counterexample and seed in `design.md`, then restores the real code before the task is marked done.
- Planted-bug edits to `common.ts` are temporary, so the property tasks run one at a time.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3", "4", "5", "6", "7", "8", "10", "11", "12", "13", "14", "15", "16"] },
    { "id": 2, "tasks": ["9"] },
    { "id": 3, "tasks": ["17"] },
    { "id": 4, "tasks": ["18"] },
    { "id": 5, "tasks": ["19"] },
    { "id": 6, "tasks": ["20"] },
    { "id": 7, "tasks": ["21"] },
    { "id": 8, "tasks": ["22"] },
    { "id": 9, "tasks": ["23"] },
    { "id": 10, "tasks": ["24"] }
  ]
}
```
