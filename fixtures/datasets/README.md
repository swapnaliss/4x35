# Dataset fixtures

Two kinds of file live here.

## Real extracts (M2-11)

The dataset tests seed from these two files, never from the network
(`node packages/db/seed/datasets/cli.ts --from-fixtures`, or `make seed-datasets SEED_ARGS=--from-fixtures`).
The rows are copied byte for byte from the files pinned in `data/sources.json` (retrieved 2026-11-24).

| File | Source | Rows | Licence and attribution |
|---|---|---|---|
| `geonames-sample.tsv` | GeoNames `allCountries.zip` (sha256 `2192f2f6…71fc61`), `allCountries.txt` layout (tab-separated, 12 columns) | 220: DE 54, FR 38, IN 33, GB 31, JP 31, US 31, AE 1, HK 1 | Postal code data from GeoNames (https://www.geonames.org), licensed [CC-BY 4.0](https://download.geonames.org/export/zip/readme.txt). Provided by GeoNames "as is". |
| `jp-post-sample.csv` | Japan Post `KEN_ALL_ROME.zip` (sha256 `21bcdd05…2fc9a7`), `KEN_ALL_ROME.CSV` layout, decoded from Shift_JIS to UTF-8 with Node's `TextDecoder("shift_jis")` (the same decoder the seed uses) | 32 | Postal code data from Japan Post (日本郵便株式会社). Japan Post claims no copyright on postcode data and permits free redistribution ([readme_ro.html](https://www.post.japanpost.jp/service/search/zipcode/download/readme_ro.html)). |

How the rows were chosen:
- **GeoNames:** the first rows of each country in file order (DE 40; FR, US, GB, IN, JP 30; AE, HK 1), plus every row of
  these postcodes: DE `10115` (Berlin), `80331` (München), `60311` (Frankfurt am Main), `04651` (two places: Eulatal
  and Bad Lausick, AC 6), `01945` (nine places); FR `75001` (Paris and Paris 01), `40210` (an exact duplicate row);
  US `10001`; GB `EC1A` (outward code only); IN `143002` (an exact duplicate row); JP `112-0001`. AE and HK are
  there to prove the seed excludes them.
- **Japan Post:** postcodes `1120000`–`1120015` (文京区, including `1120001` 白山（２～５丁目）, AC 5),
  `2310000`–`2310010` (横浜市　中区, a two-part city), `0600000`–`0600005` and `0600042` (including the placeholder
  town `以下に掲載がない場合` and a `（１～１９丁目）` range), and `0660004`–`0660006` (`0660005` is one town split over
  three rows, which the seed merges).

The places are real public places. The tests pair them with synthetic party names and street lines only.

## Synthetic excerpts (M0-08)

`geonames-excerpt.tsv`, `japanpost-roman-excerpt.sjis.csv` (Shift_JIS) and `japanpost-kana-excerpt.csv` are
50-line synthetic excerpts in the publishers' layouts with fictional places. They test the loader prototype in
`packages/db/src/seed/datasets.ts` (`packages/db/test/datasets.test.ts`).
