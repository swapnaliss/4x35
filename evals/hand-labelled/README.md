# Hand-labelled accuracy set (v1)

The ground truth the accuracy page scores against (M3-07), led by the hand-labelled set as PROJECT.md §2
asks. Built by ticket M3-06; spec `.kiro/specs/accuracy-eval/` (property **P-GOLD-1**).

**Status:** `v1/gold.jsonl` holds 211 labelled records (7 candidates dropped). `check-gold --stats`
prints `coverage: met` and `open flags: 0`. The labels are a **Claude-drafted reference, not human
ground truth** (see "Who labels it"). The owner reviewed a 20-record sample and made no corrections (#55).

## How the set is made

1. **Candidates (worker).** `scripts/draft-candidates.ts` writes `v1/candidates.csv`: 218 messy 4 × 35
   inputs, deterministic (seed `20261201`; the committed file is exactly what the script prints, and a
   test checks it). Each input fills one template from `scripts/templates.ts` with a real place from
   `scripts/places.ts` and fictional names and numbers from `scripts/fictional-names.ts`. Every line is at
   most 35 characters; no two inputs are the same. No LLM is used.
2. **Labelling sheet (worker → labeller).** `scripts/export-sheet.ts` writes `labelling-sheet.xlsx` to
   `$TMPDIR` (or to `evals/hand-labelled/labelling-sheet.xlsx`, which git ignores). **The sheet is never
   committed**: the exporter refuses a path git would track. One row per input; the four input lines are
   frozen on the left; columns for the structured (`S_`) and hybrid (`H_`, plus two `H_AdrLine`) values
   of each element, `must_stay_empty`, `dataset_elements` (the dataset/span note), `drop` and
   `owner_note`; data validation on `drop`/`hybrid_same_as_structured` (Y) and on every element's
   length; an Instructions sheet and a Columns sheet.
3. **Labels (Claude draft, owner decision on #55).** The labeller writes the expected values, copying them
   exactly from the input (conventions below).
4. **Import.** `scripts/import-labels.ts <sheet> --labelled-by claude-draft` writes `v1/gold.jsonl`, validated by
   the zod schema in `schema.ts`. A blank cell means "expected empty"; values are never trimmed or
   rewritten; any error stops the import.
5. **Review.** `scripts/check-gold.ts v1/gold.jsonl --stats --write-log` flags over-length values
   (pain.001.001.09 limits), elements pain.001.001.03 lacks (ADR 0009 element map), hybrid violations
   (TwnNm and Ctry mandatory, at most 2 AdrLine, no AdrLine repeating a structured value), values not
   traceable to the input (P-GOLD-1), duplicate inputs and must-stay-empty conflicts. Each flag goes to
   `v1/review-log.md` and is resolved there. The set is done at `open flags: 0`.

**Who labels it:** **Claude (Opus 5.5) drafted every label** on 2026-12-01. The owner decided this on
issue #55 (comment 7315889692) instead of labelling by hand. Every record carries
`labelledBy: claude-draft`. A row the owner later reviews is re-imported as
`claude-draft+owner-reviewed`, and the re-import is recorded in `v1/review-log.md`.

**Owner review (2026-12-01, #55 comment 7317487349):** the owner reviewed a seeded 20-record sample,
one record per country, picked with seed 55. The record ids are listed in that comment. The owner made
no corrections. The other 191 records are Claude-drafted and were not individually reviewed. The
review is recorded on #55 instead of by relabelling, so every record keeps `labelledBy: claude-draft`.

- **Independence.** The labeller read only `v1/candidates.csv` and the written rules: the sheet's
  Instructions and Columns sheets, this README, `schema.ts`, ADR 0008, ADR 0009 and the
  pain.001.001.09 lengths. It did not run or read the 4x35 structuring pipeline, its parsers, its
  datasets (GeoNames, Japan Post), the MCP `structure_address` tool, or any of their outputs or test
  goldens. `error_types` and `template_id` were used only as hints about what is messy. Labels were
  hand-written per country. A script only copied those values into the sheet's cells, and copied the
  hybrid town-level values from the same hand-written structured values (convention below).
  `dataset_elements` is empty on every record: no dataset lookups were made.
- **Known limit.** The M2-14 LLM labeller is also a Claude model. Accuracy for LLM-assisted structuring
  on this set is therefore *agreement with a Claude-drafted reference*, not accuracy against human
  ground truth, and must be reported that way. The deterministic pipeline is not affected by this caveat.

### Labelling conventions (v1)

- Values are copied as written: same case, accents and abbreviations (`av. Wendralo`, `C/ Morvelle`,
  `Strathquinstr.`). The only transforms are a written country name or alpha-3 code to alpha-2,
  upper-casing, postcode normalisation and Latin-ASCII folding. Only the country transform was needed: every
  postcode, `D-`/`CH-`/`A-`/`B-`/`S`/`〒`/`CEP` included, is a plain substring of its input line.
- `BldgNb` is the number only (`Blk 16` gives 16, `Villa 14` gives 14). `Flr` and `Room` keep their
  written label word (`7/F`, `5. OG`, `Flat 24C`, `Ste 29B`, `#23-2550`). `PstBx` is the box number
  only. A unit before a building name or street number is `Room` (`8B, Bexmoor Tower`; AU `2D/232`;
  AT/PL `39/4`, `175/23`; ES `19º C` gives Flr `19º`, Room `C`; BE `bte 12`). Dutch house-number
  additions stay in `BldgNb` (`80-22`, `29D`).
- Neighbourhoods, localities and Japanese town areas are `TwnLctnNm`. A Japanese ward (`-ku`, 区)
  inside a city is `DstrctNm`. HK follows the chromium-i18n model: the district is `TwnNm`, and the
  area (Hong Kong Island, Kowloon/九龍, New Territories) is `CtrySubDvsn`.
- Where the town is written twice in two scripts (`上海市 Shanghai`, `Dubai دبي`), the Latin form is
  `TwnNm`, matching the other lines. Landmarks (`Near Glimmerot Plaza`) have no element. They stay only
  in the hybrid AdrLine.
- **Country.** `Ctry` is filled only from a written country. When none is written, `Ctry` is in
  `must_stay_empty`: 62 records. That includes a city-state town (`Singapore 018989`), an HK area
  (`Hong Kong Island`) and `England`, which is a subdivision. When no town is written, `TwnNm` is in
  `must_stay_empty`: 3 SG records.
- **Hybrid.** `PstCd`, `TwnNm`, `CtrySubDvsn` and `Ctry` are structured (the same values as the
  structured form). Everything street-level is in at most 2 `AdrLine`, copied as written from the
  input lines (two lines joined by one space where needed). The elements pain.001.001.03 lacks
  (ADR 0009) therefore always land in AdrLine.
- **Dropped (7).** `c-0001`, `c-0011` and `c-0012` are Tokyo special wards in Latin script (is
  `TwnNm` Tokyo or the ward?). `c-0134` and `c-0141` are French CEDEX town lines. `c-0019` and `c-0026`
  write the country as "Bharat", which `transform-table@2` cannot trace (P-GOLD-1), while an empty
  `Ctry` would misstate the reading. The reason for each drop is in the sheet's `owner_note`. The
  sheet is kept outside git and can be re-created with `export-sheet.ts` plus the labels; the reasons
  are repeated in `v1/review-log.md`.

### P-GOLD-1

Every gold value is either empty or a value a human could read off the input lines: a **span** (a
substring after NFC and whitespace collapse), a **transform** (one entry of the core transform table
`transform-table@2` applied to a token run: country name or alpha-3 to alpha-2, upper case, postcode
format, Latin-ASCII, ISO 9), or a **dataset** value the labeller lists in `dataset_elements`; and it fits
its element's pain.001.001.09 limit. A title-cased copy of an upper-case input is not a span.

## Template separation

Scoring the parser on inputs from its own generator is circular (ADR 0020). The templates here were
written in a separate pass, in their own file, without reading the M2-24 generator
(`packages/synth/templates/`). `test/separation.test.ts` asserts that no pattern of `templates.ts` appears
in `packages/synth/templates/*.ts` (it is skipped while that folder does not exist on main) and that no
script here imports `packages/synth`.

Templates are modelled on the PMPG error types: town in the street line, postcode glued to town, country
name instead of code, district vs town (JP), building names (IN), mixed scripts, abbreviations, missing
country; plus all caps, PO boxes, single-line addresses, regions in the address, postcode prefixes
(`D-`, `CH-`) and landmarks (IN).

## Candidates per country

From `v1/candidates.csv` (218 candidates):

| Country | Candidates | Set |
|---|---|---|
| JP, IN, CN, SG, HK, AE, BR, DE, GB, US, FR, NL, ES, IT | 13 each (182) | parser countries |
| AU, CA, CH, AT, BE, PL | 6 each (36) | other countries |

Gold n per country, copied verbatim from `check-gold.ts v1/gold.jsonl --stats` (2026-12-01, 211 records):

| Country | n | Set |
|---|---|---|
| JP | 10 | parser |
| IN | 11 | parser |
| CN | 13 | parser |
| SG | 13 | parser |
| HK | 13 | parser |
| AE | 13 | parser |
| BR | 13 | parser |
| DE | 13 | parser |
| GB | 13 | parser |
| US | 13 | parser |
| FR | 11 | parser |
| NL | 13 | parser |
| ES | 13 | parser |
| IT | 13 | parser |
| AU | 6 | other |
| CA | 6 | other |
| CH | 6 | other |
| AT | 6 | other |
| BE | 6 | other |
| PL | 6 | other |

`coverage: met (records 211 >= 150; parser countries under 6: none; other countries 6 >= 5)` ·
`flags raised: 171 · resolved: 171` · `open flags: 0`.

## Synthetic data

All party names, street names, building names and numbers are fictional (`fictional-names.ts`; a test
asserts every party name is built from that list). No record holds an email address, a phone number or
an IBAN-shaped string (`test/synthetic.test.ts`). Places are real place data, not personal data:

- GeoNames postal codes, copied verbatim, so GB, NL and CA carry the partial codes GeoNames publishes
  (outward code, 4-digit area, FSA). `scripts/verify-places.ts data/raw/geonames-allCountries.zip` checks
  every GeoNames row (122 found, 0 missing on 2026-12-01).
- JP kanji and romaji place names from the Japan Post postcode files.
- Region names in local script and region codes from chromium-i18n; HK (no postcodes) uses
  chromium-i18n areas and the public District Council district names; AE has no postcodes.

The test fixture `test/fixtures/test-labels.ts` holds **synthetic test labels written by the worker** to
test the scripts. They are not the gold labels and never go into `gold.jsonl`.

## Versioning

This is `v1`. A relabelling is a new directory `v2`, never an in-place edit of `v1/gold.jsonl`.

## Licence

Our labels, candidates and scripts: Apache-2.0 (the repository licence). Place data: postal code data
from GeoNames (https://www.geonames.org), CC-BY 4.0; address metadata from Google's chromium-i18n
libaddressinput project, CC-BY 4.0; postcode data from Japan Post (no copyright claimed, free
redistribution). See `NOTICE`.
