# Hand-labelled accuracy set (v1)

The ground truth the accuracy page scores against (M3-07), led by the hand-labelled set as PROJECT.md §2
asks. Built by ticket M3-06; spec `.kiro/specs/accuracy-eval/` (property **P-GOLD-1**).

**Status:** the candidates and the tooling are done. The labels are not: `v1/gold.jsonl` exists only once
the owner has labelled at least 150 candidates. No accuracy number may be quoted from this set until then.

## How the set is made

1. **Candidates (worker).** `scripts/draft-candidates.ts` writes `v1/candidates.csv`: 218 messy 4 × 35
   inputs, deterministic (seed `20261201`; the committed file is exactly what the script prints, and a
   test checks it). Each input fills one template from `scripts/templates.ts` with a real place from
   `scripts/places.ts` and fictional names and numbers from `scripts/fictional-names.ts`. Every line is at
   most 35 characters; no two inputs are the same. No LLM is used.
2. **Labelling sheet (worker → owner).** `scripts/export-sheet.ts` writes `labelling-sheet.xlsx` to
   `$TMPDIR` (or to `evals/hand-labelled/labelling-sheet.xlsx`, which git ignores). **The sheet is never
   committed**: the exporter refuses a path git would track. One row per input; the four input lines are
   frozen on the left; columns for the structured (`S_`) and hybrid (`H_`, plus two `H_AdrLine`) values
   of each element, `must_stay_empty`, `dataset_elements` (the dataset/span note), `drop` and
   `owner_note`; data validation on `drop`/`hybrid_same_as_structured` (Y) and on every element's
   length; an Instructions sheet and a Columns sheet.
3. **Labels (owner).** The owner writes the expected values, copying them exactly from the input.
4. **Import.** `scripts/import-labels.ts <sheet> --labelled-by owner` writes `v1/gold.jsonl`, validated by
   the zod schema in `schema.ts`. A blank cell means "expected empty"; values are never trimmed or
   rewritten; any error stops the import.
5. **Review.** `scripts/check-gold.ts v1/gold.jsonl --stats --write-log` flags over-length values
   (pain.001.001.09 limits), elements pain.001.001.03 lacks (ADR 0009 element map), hybrid violations
   (TwnNm and Ctry mandatory, at most 2 AdrLine, no AdrLine repeating a structured value), values not
   traceable to the input (P-GOLD-1), duplicate inputs and must-stay-empty conflicts. Each flag goes to
   `v1/review-log.md`; the owner resolves every one. The set is done at `open flags: 0`.

**Who labels it:** the project owner, alone (recorded per record in `labelledBy`, and confirmed by the
owner on issue #55). The worker drafted the inputs and wrote the checks; the worker wrote no label.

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

From `v1/candidates.csv` (218 candidates). The gold n per country is printed by `check-gold.ts --stats`
and is added here when the owner has labelled the set.

| Country | Candidates | Set |
|---|---|---|
| JP, IN, CN, SG, HK, AE, BR, DE, GB, US, FR, NL, ES, IT | 13 each (182) | parser countries |
| AU, CA, CH, AT, BE, PL | 6 each (36) | other countries |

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
test the scripts. They are not the owner's labels and never go into `gold.jsonl`.

## Versioning

This is `v1`. A relabelling is a new directory `v2`, never an in-place edit of `v1/gold.jsonl`.

## Licence

Our labels, candidates and scripts: Apache-2.0 (the repository licence). Place data: postal code data
from GeoNames (https://www.geonames.org), CC-BY 4.0; address metadata from Google's chromium-i18n
libaddressinput project, CC-BY 4.0; postcode data from Japan Post (no copyright claimed, free
redistribution). See `NOTICE`.
