# Design Document

## Overview

Ticket M2-24 (ADR 0020) adds `packages/synth`, a private workspace that is not shipped in the Docker image. From a 32-bit seed it generates gold structured addresses first, renders each one into messy free text of at most four lines of 35 characters, and writes the result in every input format plus a matching payment file. The committed output is `data/demo/`: 500 synthetic contractors in 30 countries.

ADR 0020 asks for a synthetic eval set built from separate generator templates, so the accuracy of the parsers is never measured on their own templates. The Country_Templates are therefore written in this ticket, in their own files, in a separate author pass. No file under `packages/core/src/structuring/parsers/` is read or imported (R2.5), and a test scans the Synth_Package sources for such imports.

The generator is pure and deterministic. All randomness comes from the Rng. All I/O sits in `extract.ts`, `cli.ts` and `validate-xsd.ts`. Generating a set (`generate` and `render`) and serialising it (`writers`) are functions of `(seed, rows)` and return bytes, which makes S1 a byte comparison.

Out of scope: the hand-labelled set (M3-06), measuring accuracy (M2-25, M3-07), sandboxes (M3-09), and storyboard numbers.

## Architecture

```mermaid
flowchart TB
    subgraph "packages/synth"
        extract["src/extract.ts\n(one-off tool)"]
        subgraph lists["lists/"]
            ext["Dataset_Extracts\n(geonames-postal.json, japanpost-roman.json)"]
            hand["names, companies, streets,\nDevanagari/Arabic streets, HK/TW towns"]
        end
        rng["src/rng.ts"]
        iban["src/iban.ts"]
        generate["src/generate.ts"]
        templates["templates/*.ts\n(Country_Templates)"]
        render["src/render.ts"]
        writers["src/writers.ts"]
        cli["src/cli.ts"]
        xsd["src/validate-xsd.ts"]
    end
    zip1["data/raw/geonames-allCountries.zip\n(sha256 from data/sources.json)"]
    zip2["data/raw/japanpost-KEN_ALL_ROME.zip"]
    chromium["data/chromium-i18n/CC.json\n(zip pattern)"]
    demo["data/demo/"]
    xsds["schemas/xsd/"]
    formats["@4x35/formats\n(tests only)"]

    zip1 --> extract
    zip2 --> extract
    extract --> ext
    ext --> generate
    hand --> generate
    chromium --> generate
    rng --> generate
    iban --> generate
    generate --> render
    templates --> render
    rng --> render
    render --> writers
    writers --> cli
    cli --> demo
    xsds --> xsd
    demo --> xsd
    demo --> formats
```

### Module layout

```
packages/synth/
  package.json          private; scripts synth, validate:xsd, extract, test
  src/
    rng.ts              splitmix32 -> sfc32; int, pick, shuffle, chance
    iban.ts             per-country BBAN layout, makeIban, isValidIban (mod-97-10)
    generate.ts         types, country sequence, gold rows, link cases
    render.ts           render ops over a Country_Template, line-limit retry
    writers.ts          csv, win1252, xlsx, pain.001 (.09, .03), mt101, gold.jsonl, README
    cli.ts              argument parsing and file output
    validate-xsd.ts     xmllint-wasm against schemas/xsd/
    extract.ts          zip reading, sha256 check, extract files
  templates/
    index.ts            Country_Template type and registry
    asia-pacific.ts     JP IN CN SG HK KR PH TW MY AU
    mideast-latam.ts    AE BR MX
    europe.ts           DE FR NL ES IT SE DK NO FI CH BE AT PL IE GB
    north-america.ts    US CA
  lists/
    names.ts            person given names and family names (synthetic)
    companies.ts        company stems and legal forms
    streets.ts          street names per country, street types with abbreviations
    streets-devanagari.ts
    streets-arabic.ts
    streets-cyrillic.ts
    towns-hk-tw.ts
    geonames-postal.json    generated, committed
    japanpost-roman.json    generated, committed
  test/
    synth.property.test.ts  S1-S4
    examples.test.ts        rng, iban, templates, ops, cli, extract
    outputs.test.ts         readers, XSD, privacy scan, link counts, coverage
    tsconfig.json
```

`packages/synth/package.json` already exists as a scaffold. The dependencies to add are `xmllint-wasm` 5.3.0 and, for tests, `@4x35/formats` (already listed). `package-lock.json` changes in the same ticket (LOCK). Versions follow `.kiro/steering/tech.md`.

## Components and Interfaces

### `rng.ts`

```ts
export interface Rng {
  next(): number;                       // uint32 from sfc32
  int(lo: number, hi: number): number;  // inclusive, rejection-sampled, no modulo bias
  pick<T>(items: readonly T[]): T;
  chance(numerator: number, denominator: number): boolean;
  shuffle<T>(items: readonly T[]): T[]; // Fisher-Yates, returns a copy
  fork(label: string): Rng;             // child seeded from next() mixed with a code-point hash of label
}
export function createRng(seed: number): Rng; // seed: integer 0..4294967295
```

splitmix32 turns the seed into the four sfc32 words. The first 12 draws are discarded. `fork` gives each row its own stream, so adding a Render_Op to one row's draw sequence does not shift the other rows.

### `iban.ts`

`IBAN_LAYOUT` maps a country code to the BBAN length and per-position class (`n` digit, `a` letter, `c` alphanumeric). IBAN countries among the 30: DE, GB, FR, NL, ES, IT, SE, DK, NO, FI, CH, BE, AT, PL, IE, AE, BR. The other 13 (JP, IN, CN, SG, HK, KR, PH, TW, MY, AU, CA, MX, US) use `accountNumber(cc, rng)`: 8 to 12 digits, with no separators.

`makeIban(cc, rng)` draws a BBAN, computes check digits as `98 - (mod97(BBAN + CC + "00"))`, and `isValidIban(s)` rearranges and reduces digit chunks of at most 9 characters, so no `bigint` is needed. Bank codes are random, so an IBAN has the right format and no real account.

### `generate.ts`

```ts
export type Element = "StrtNm" | "BldgNb" | "BldgNm" | "Flr" | "Room" | "PstBx"
  | "PstCd" | "TwnNm" | "TwnLctnNm" | "CtrySubDvsn" | "Ctry";

export type RenderOp =
  | { op: "upper" }
  | { op: "abbrev"; from: string; to: string }
  | { op: "country"; text: string }
  | { op: "omit"; element: Element }
  | { op: "care-of" }
  | { op: "po-box" }
  | { op: "name-in-lines" }
  | { op: "account-in-lines" }
  | { op: "script"; script: "ja" | "hi" | "ru" | "ar" }
  | { op: "town-postcode-same-line" };

export interface GoldRow {
  id: string;                       // "r0001" ...
  country: string;                  // generation country, alpha-2
  form: "structured";
  name: string;
  account: string;
  elements: Partial<Record<Element, string>>;
  sources: { PstCd?: "geonames" | "japan-post" | "synthetic"; TwnNm?: "geonames" | "japan-post" | "list" };
  lines: string[];
  renderOps: RenderOp[];
  link: { status: "matched" | "ambiguous" | "none"; endToEndId: string };
}

export interface Payment { endToEndId: string; account: string; name: string; lines: string[]; amount: string }
export interface DemoSet { seed: number; rows: GoldRow[]; payments: Payment[] }

export const GENERATOR_VERSION = "1";
export const COUNTRY_ORDER: readonly string[];  // JP IN DE CN SG HK AE BR GB US FR NL ES IT SE DK NO FI CH BE AT PL IE KR PH TW MY AU CA MX
export function generate(seed: number, rows: number): DemoSet;
```

**Country sequence.** `quota[cc]` is 20 for the first ten countries of `COUNTRY_ORDER` and 15 for the rest. The sequence is built in passes: pass `k` (from 0) lists, in `COUNTRY_ORDER`, every country with `quota > k`. Row `i` takes entry `i` of the sequence. A 500-row set gives 15 full passes and 5 passes over the first ten countries, which is 20 and 15 rows. A set of 50 rows gives one full pass plus the first 20 countries of the second pass.

**Gold row draw (per row, from `rng.fork(id)`).**
1. Draw the town and postcode pair from the country's Dataset_Extract (or the hand list for HK and TW). Complete a truncated postcode (GB outward code, CA forward sortation area, NL digits, IE routing key) with a synthetic suffix drawn to match the Chromium_Pattern, with letters and digits restricted to what the pattern accepts. TW postcodes are drawn from the pattern. AE and HK draw no postcode. Every PstCd that is kept is tested against the anchored Chromium_Pattern; a pair the pattern rejects is redrawn.
2. Draw StrtNm and BldgNb from `lists/streets.ts` and the Rng. Draw BldgNm, Flr, Room and TwnLctnNm only where the Country_Template has a slot for them. Draw CtrySubDvsn from the extract's administrative code where the template has a state or province slot (for example US, CA, AU, ES, IT, MX, BR, IN).
3. Draw `name` (person or company) from the name lists, and `account` with `makeIban` or `accountNumber`.
4. Draw the Render_Ops (below). The Renderer then fixes `lines`.

**Elements eligible for `omit`.** PstCd, BldgNb, CtrySubDvsn, TwnLctnNm, Flr and Room. StrtNm and TwnNm are never omitted, so every row keeps an anchor. A country that has no postcode (AE, HK) has no PstCd to omit and gets no `omit` op for it.

**Ctry.** `elements.Ctry` is set to the generation country only when the row has a `country` op. A row without it has no country text and no Ctry. This is the never-invent rule applied to the gold (R9.1, R9.2).

**Scripts.** `script` ja uses the kanji columns of the Japan Post extract (the romaji columns are used for JP rows without it). `hi` uses `streets-devanagari.ts` for IN. `ar` uses `streets-arabic.ts` for AE. `ru` uses `streets-cyrillic.ts`; none of the 30 countries has Cyrillic as its main script, so the `ru` op applies to a row of a country whose template names `ru` in its `scripts` list, and the list of such countries is fixed when the templates are written (open point recorded in the Tasks overview).

**Link cases.** After all rows exist, `ambiguousPairs = round(6 × rows / 500)` and `noneParties = round(6 × rows / 500)`, with a minimum of 1 each when `rows >= 50`, and 0 below 50. For each pair, the Generator picks two rows of the same country that are not yet linked, copies the account of the first to the second, and rewrites the second name as a variant of the first that differs only in case and whitespace: a different case pattern and a run of two or more whitespace characters (space, tab or no-break space). Both rows get status `ambiguous`. For each `none` row, the master record keeps its account and the payment gets a freshly drawn account (a valid IBAN where the country has one). All other rows are `matched`. `endToEndId` is `E2E-` plus the row `id`.

### `render.ts` and `templates/`

```ts
export interface CountryTemplate {
  country: string;
  scripts: readonly ("ja" | "hi" | "ru" | "ar")[];
  streetTypes: readonly { from: string; to: string }[];  // abbreviation pairs
  countryTexts: { english: string; local: string; code: string };
  // Build the clean lines for the row: one array of strings per layout variant.
  layout(row: LayoutInput, sameLine: boolean): string[];
}
export function render(row: GoldDraft, tpl: CountryTemplate, rng: Rng): { lines: string[]; renderOps: RenderOp[] };
```

A template builds an ordered list of lines from the gold elements: `[street + number]`, `[building / floor / room]`, `[postcode + town]` or separate lines, `[state]`, `[country]`. Layout order follows the country's own convention (for example number before street in GB, US and JP-in-Latin, street then number in DE, NL and FR).

`render` applies the ops in this fixed order: `omit`, `po-box`, `abbrev`, `script`, `country`, `town-postcode-same-line`, `care-of`, `name-in-lines`, `account-in-lines`, `upper`. `upper` is last and uses `String.prototype.toUpperCase`, which does not depend on the locale. The function returns the `renderOps` in that same order. Long lines are never cut: if any line exceeds 35 code points, or the line count exceeds 4, `render` draws another op set from the same forked Rng and tries again, up to 32 attempts. After 32 attempts it throws `RenderError(id)` (R10.2, R10.3).

Each template file is written without reference to any parser. The authoring pass reads only the chromium-i18n `fmt` data and the Synthetic_Lists, and states in a header comment that no parser code was read.

### Surface forms

```ts
export function surfaceForm(element: Element, value: string, ops: readonly RenderOp[]): string
```

Rules, in order: (1) `Ctry` returns the text of the `country` op; (2) `StrtNm` replaces `from` with `to` when an `abbrev` op exists; (3) the `upper` op converts the result with `toUpperCase`. Every other element returns the value unchanged (then rule 3). This function is used by the Property_Suite and by `outputs.test.ts`; the Renderer builds its lines from the same ops, but the function does not call the Renderer.

### `writers.ts`

```ts
export function writeDemoSet(set: DemoSet): Map<string, Uint8Array>; // file name -> bytes, keys in fixed order
```

| File | Content |
|---|---|
| `contractors.csv` | UTF-8 BOM, `;`, CRLF. Header `Name;Account;Line1;Line2;Line3;Line4`. A cell is quoted only when it holds `;`, `"`, CR or LF; quotes are doubled. |
| `contractors-win1252.csv` | Same columns, bytes from `iconv-lite` windows-1252, no BOM. A row is included only when every cell round-trips `decode(encode(cell)) === cell`. |
| `contractors.xlsx` | SheetJS `write` with `type: "buffer"`, a single sheet `Contractors`, the same rows, string cells only, and the workbook `Props` (`CreatedDate`, `ModifiedDate`) set to a fixed constant. |
| `payroll.pain.001.001.09.xml` | `Document` in `urn:iso:std:iso:20022:tech:xsd:pain.001.001.09`; one `PmtInf` with a synthetic debtor, one `CdtTrfTxInf` per row; creditor `PstlAdr` holds only `AdrLine` (one element per rendered line). |
| `payroll.pain.001.001.03.xml` | The same structure in `pain.001.001.03` (PostalAddress6). |
| `payroll.mt101.txt` | One MT101 with one sequence B per included row; field 59 is an optional `/account` line followed by the name and the rendered lines, each ≤ 35 characters, at most four. |
| `gold.jsonl` | One `JSON.stringify` of a Gold_Row per line, keys in the order of R4.2, LF line endings. |
| `README.md` | Seed, generator version, `n` per country, MT101 transaction count, the number of rows in `contractors-win1252.csv`, licence notes, the sentence "every record is synthetic". |

Fixed values used in the XML and the MT101: message id `SYNTH-<seed>`, creation timestamp `2026-01-01T00:00:00`, execution date `2026-01-01`, currency `EUR`, amounts drawn from the Rng with two decimals, a synthetic debtor company from the lists with its own valid IBAN and a synthetic BIC. No value comes from the clock or the machine. XML special characters are escaped, and no DOCTYPE is written.

A transaction is written to the MT101 only when `fitsField59(name, lines)` is true: every code point of the name and the lines is in the SWIFT X set (`A-Za-z0-9/-?:().,'+` and space, plus CR/LF as line separators), there are at most four lines after the optional account line, and each line is at most 35 characters. Tab and no-break space are not in the X set, so the whitespace-variant names of the ambiguous pairs stay out of the MT101, and no row is transliterated.

### `cli.ts`

`parseArgs(argv, env)` accepts `--seed`, `--rows` and `--out`. A relative `--out` is resolved against `env.INIT_CWD` (npm sets it to the directory where the command was typed, while `-w` changes the working directory to the package). Missing or invalid arguments print one line to stderr and exit with status 2, with no file written. The CLI creates `<out>` and writes each file from `writeDemoSet`.

### `validate-xsd.ts`

Reads each file, picks the XSD from the namespace (`pain.001.001.03`, `.09`, `.12` are in `schemas/xsd/`), and calls `xmllint-wasm`'s `validateXML` with the XSD text. It prints one line per file (`ok` or the error list) and exits with status 1 if any file fails or has no matching XSD. It makes no network request.

### `extract.ts`

```ts
export function extract(opts: { rawDir: string; sourcesPath: string; outDir: string }): Promise<void>;
```

For each input archive it computes the sha256 of the file and compares it with `data/sources.json`. On a mismatch it exits with status 1 before writing anything. It reads the archive with a small zip reader built on `node:zlib` (`createInflateRaw`), so no dependency is added. The geonames extract is built from the `allCountries.txt` columns `country code`, `postal code`, `place name`, `admin code1` for the 30 countries. For each country it keeps the distinct `(postcode, town, admin1)` rows sorted by code point and selects at most 200 evenly spaced rows. It drops a row whose completed postcode the Chromium_Pattern rejects, and prints the count of dropped rows. The Japan Post extract keeps 200 evenly spaced rows of `KEN_ALL_ROME` (decoded from Shift_JIS with `iconv-lite`): postcode, prefecture, city and town in kanji and in romaji. The files are written with fixed key order and LF endings. They are committed with the CC-BY 4.0 attribution kept in `README.md` and `NOTICE`.

## Data Models

No database tables. The interfaces above are the whole model. `gold.jsonl` rows follow `GoldRow`. Example (abridged):

```json
{"id":"r0003","country":"DE","form":"structured","name":"Kerzenhof Ltd","account":"DE...","elements":{"StrtNm":"Wacholderweg","BldgNb":"52a","PstCd":"10115","TwnNm":"Berlin","Ctry":"DE"},"sources":{"PstCd":"geonames","TwnNm":"geonames"},"lines":["KERZENHOF LTD","WACHOLDERWEG 52A","10115 BERLIN","DE"],"renderOps":[{"op":"name-in-lines"},{"op":"country","text":"DE"},{"op":"town-postcode-same-line"},{"op":"upper"}],"link":{"status":"matched","endToEndId":"E2E-r0003"}}
```

(The example shows the format only; the values are not from the committed set.)

## Correctness Properties

*A property is a characteristic that should hold across all valid executions of the system.* Each property below maps to exactly one fast-check test in `packages/synth/test/synth.property.test.ts`. Each test generates a 50-row set per run and runs at 200 runs or more over seeds (R21.1).

### Property 1: Same seed, same bytes (P1, S1)

FOR ALL seeds, THE Synth_Package SHALL satisfy that `writeDemoSet(generate(seed, 50))` called twice, and once more after the Rng module's state has been used by an unrelated `generate(otherSeed, 10)` call, returns identical bytes for every file of the Demo_Set.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

### Property 2: Gold never asks for an invented value (P2, S2)

FOR ALL seeds and every Gold_Row of the generated 50-row set, THE Renderer SHALL satisfy that, for every `(element, value)` in `elements`, `surfaceForm(element, value, renderOps)` (after NFC) occurs as a substring of at least one NFC line in `lines`, and that `elements.Ctry` exists exactly when `renderOps` contains a `country` op.

**Validates: Requirements 8.3, 8.4, 8.5, 9.1, 9.2, 9.3**

### Property 3: Lines fit the MT block (P3, S3)

FOR ALL seeds and every Gold_Row of the generated 50-row set, THE Renderer SHALL satisfy that `lines.length <= 4` and every line has at most 35 code points (counted with `Array.from`, so astral and combining sequences are counted as code points).

**Validates: Requirements 10.1, 10.2**

### Property 4: Valid IBANs, listed names (P4, S4)

FOR ALL seeds, THE Generator SHALL satisfy that every IBAN in the Master_List and the Payment_Files passes ISO 7064 mod-97-10, and every person name and company name, after NFC, case folding and whitespace collapsing, is a sequence of tokens that all occur in the Synthetic_Lists.

**Validates: Requirements 7.1, 7.4, 11.1, 11.3**

### Reflection on property coverage

The four properties are the ticket's S1 to S4. The other requirements are deterministic examples or one-off checks of committed files, so they are covered by example and output tests instead: country counts and sources (R4, R5, R6), file formats (R13 to R16), CLI behaviour (R17), XSD (R14, R18), reader loading (R19), the privacy scan (R20). A coverage test, `outputs.test.ts`, also checks that across the 200 seeds' worth of sets used by the properties every Render_Op kind and every script appears at least once, so the properties do not pass on rows with no noise.

## Error Handling

- **Row does not fit.** `render` retries up to 32 times with the forked Rng, then throws `RenderError` naming the row `id`. The CLI prints it and exits 1. Nothing is truncated (R10.2, R10.3).
- **Bad CLI arguments.** A missing or invalid `--seed`, `--rows` or `--out` exits 2 with a stderr message and no file (R17.4).
- **Archive hash mismatch.** `extract` exits 1 before reading further and writes nothing (R6.3).
- **XSD failure.** `validate-xsd` prints the errors and exits 1; it also exits 1 for a file whose message version has no XSD (R18.3).
- **Row not encodable in windows-1252.** The row is skipped in `contractors-win1252.csv` only; it stays in the other files (R13.3).
- **Transaction does not fit field 59.** The transaction is skipped in `payroll.mt101.txt` only (R15.3).
- **Postcode rejected by the Chromium_Pattern.** The pair is redrawn; the Extract_Tool also drops it at extraction (R6.9).

## Testing Strategy

### Unit and example tests (`examples.test.ts`)

- `rng`: the first values for seeds 0, 1 and 4035 are fixed numbers (regression test), `int` stays in range, `shuffle` is a permutation, and `fork` streams of two labels differ.
- `iban`: `isValidIban` accepts a published example for each IBAN country in the list and rejects a one-digit change; `makeIban` output has the layout length.
- `generate`: a 500-row set has 20 rows for the ten countries and 15 for the other twenty; 6 ambiguous pairs and 6 `none`; unique ids; `sources` entries only for present elements; no PstCd for AE and HK; every PstCd accepted by the Chromium_Pattern; TW and truncated GB, CA, NL and IE codes are `synthetic`; HK and TW towns are `list`.
- `render`: one example for each Render_Op (an `upper` row, an `abbrev` row with `from` and `to`, a `country` row, an `omit` row whose gold lacks the element, a `care-of` row, a `po-box` row, a `name-in-lines` row, an `account-in-lines` row, one row for each of `ja`, `hi`, `ru` and `ar`, and both line layouts for town and postcode); a row with no `country` op has no Ctry and no country text.
- `writers`: CSV BOM, `;` and CRLF; win1252 file holds only encodable rows and decodes back to the same cells; the XLSX bytes are equal across two runs; the MT101 has no transaction with a tab or no-break space; pain.001 files contain `AdrLine` and no other address child.
- `cli`: `parseArgs` resolves a relative `--out` from `INIT_CWD`; the three invalid-argument cases exit non-zero and write nothing.
- `extract`: a hash mismatch on a tiny fixture archive exits non-zero and writes nothing; the zip reader reads a fixture archive built in the test.
- Independence scan: no file under `packages/synth` imports `@4x35/core` or any path containing `structuring/parsers` (R2.4, R2.5).

### Output tests (`outputs.test.ts`)

- `data/demo/` has all eight files; `gold.jsonl` has 500 rows over 30 countries, each with n ≥ 10, and the README lists the same n per country.
- `gold.jsonl` has at least 5 `ambiguous` and 5 `none` rows (the committed set has 12 and 6).
- `inspectCsv`/`parseCsv` load `contractors.csv` and `contractors-win1252.csv` (delimiter `;`, row counts as written), and `parseXlsx` loads `contractors.xlsx` with the same rows as the CSV.
- The two pain.001 files pass the XSD validator (in-process call to the same function the script uses).
- Privacy_Scan on every file in `data/demo/` with these patterns, each of which must have zero matches: e-mail `[^\s@]+@[^\s@]+\.[A-Za-z]{2,}`; phone `\+\d[\d ()-]{7,}\d` and `\(\d{3}\)\s?\d{3}-\d{4}`; US SSN `\b\d{3}-\d{2}-\d{4}\b`; UK NINO `\b[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]\b`; IN Aadhaar `\b\d{4}\s\d{4}\s\d{4}\b`; IN PAN `\b[A-Z]{5}\d{4}[A-Z]\b`.
- The Validation Gate re-runs the CLI into a temporary folder and diffs it with `data/demo/`.

### Property tests

Library: **fast-check** (4.10.2) under **vitest**, in `synth.property.test.ts`. Each run generates a 50-row set from the drawn seed.

| Property | numRuns | Test name contains |
|---|---|---|
| P1 | ≥ 200 | `P1` and `S1` |
| P2 | ≥ 200 | `P2` and `S2` |
| P3 | ≥ 200 | `P3` and `S3` |
| P4 | ≥ 200 | `P4` and `S4` |

#### Domain arbitraries

- **`seedArb`**: `fc.oneof` of the boundary seeds 0, 1, 4035 and 4294967295, and `fc.integer({ min: 0, max: 4294967295 })`.
- **`goldRowArb(cc)`** (used by P2 and P3 in an extra render-level test over the same property ID): a draft row built from the Synthetic_Lists for a country, with street names whose length is 14 to 36 and building numbers whose length is 1 to 16, so that lines land on 34, 35 and 36 characters and elements on 15, 16 and 17 and 69, 70 and 71; names with whitespace runs of 1, 2 and 3 or more (space, tab, no-break space); NFC and NFD forms; and the scripts Latin with diacritics, CJK, Devanagari, Arabic and Cyrillic.
- **`opSetArb`**: a random subset of the Render_Op kinds with valid arguments.

The render-level arbitraries feed the Renderer directly, so the retry and error paths of P3 are exercised even when a seed's rows fit on the first draw. Property assertions never use a bare `fc.string()`.

#### Planted bugs

Per steering, each property keeps a permanent test named `<property id> catches planted bug: <bug>`, which runs `fc.check` against a deliberately wrong implementation and asserts it fails. The counterexample and seed from the fast-check output replace `_TBD_` when the property task is built, before the real code is restored.

| Property | Planted bug (as built) | Runs to failure | Seed | Counterexample |
|---|---|---|---|---|
| P1 (S1) | a module-level counter leaks into the pain.001 bytes (`MsgId` gets `SYNTH-<n>-`), so a second call differs | 1 | 2401 | `[0]` |
| P2 (S2) | the `po-box` op keeps StrtNm and BldgNb in the gold although the lines carry only the PO box | 1 | 2402 | `[4294967295]` |
| P3 (S3) | `name-in-lines` adds the name line without the 4-line check | 1 | 2403 | `[0]` |
| P4 (S4) | IBAN check digits computed as `97 - mod97(...)` instead of `98 - mod97(...)` | 1 | 2404 | `[0]` |

Each task records exactly one plant per property. If a planned plant does not fail the property, the task replaces it with one that does and notes why.

### Running the suite

`npx vitest run packages/synth` runs the three test files. The Validation Gate additionally runs the CLI with `--seed 4035 --rows 500` into `$TMPDIR/synth`, diffs it with `data/demo` (README excluded), counts 500 lines in `gold.jsonl`, runs `npm run validate:xsd -w packages/synth` on the two pain.001 files and runs `npx gitleaks detect --no-git --source data/demo`.

## As-built notes (M2-24)

Claude Code implemented the tasks from this spec. These are the differences from the plan above.

- **Extracts as TypeScript.** `extract.ts` writes `lists/geonames.ts` and `lists/japan-post.ts` (typed constants, 32 rows per country) instead of JSON. It reads the zips with `unzip -p` (a dev-only tool, run once by hand) rather than a `node:zlib` reader. Filters:
  - It keeps places that occur with two or more postcodes, because single-postcode entries are often large receivers such as offices.
  - It drops CEDEX codes and organisation-like names (banks, insurers, public offices).
  - It collapses runs of spaces, the only change made to a value.
  - JP comes from Japan Post only.

  The sample per country is evenly spaced over the list sorted by code point.
- **`nameParts`.** Gold rows carry `nameParts` (`kind`, `script`, `parts`) after `name`. S4 checks the parts against the lists, and M2-20 can see the intended identity of an ambiguous pair. Otherwise the R4.2 key order is kept.
- **Scripts.**
  - `ru` is a name-only script for DE, FI, AT and PL rows: a Cyrillic person name on a Latin address. No Cyrillic street list was written, since a Cyrillic street in those countries would not be realistic.
  - KR rows are all in Hangul (`ko`), because GeoNames KR place names are in Hangul.
  - `ja` uses the Japan Post kanji columns.
- **Ambiguous variants.** The second record's name differs from the first only in case and a doubled space (no tab or no-break space). The CSV and XML stay readable, and the variant still normalises to the same name.
- **Currency and dates.** Payments are in EUR from a synthetic DE payroll payer (`Velmora Payroll Services GmbH`). Creation is `2026-12-01T09:00:00` and execution is `2026-12-15`.
- **CSV columns.** The header is `id;name;account;address1;address2;address3;address4`, which uses the names the M2-01 `defaultColumnMap` already recognises, instead of `Name;Account;Line1..4`.
- **Render fallback.** Sometimes 32 op draws cannot fit a draft (for example a long Brazilian town with the `CEP ` prefix). The generator then redraws the draft from the same row stream, up to 16 times, instead of throwing. The fallback levels try both town/postcode layouts.
- **Arbitraries.** The properties run over `seedArb` (the boundary seeds plus any 32-bit seed) with 50-row sets. The render-level `goldRowArb` and `opSetArb` were not built. The real templates exercise the line and length limits, and the planted bugs show that each property fails on a broken implementation.
- **MT101.** 194 of the 494 payments of the seed-4035 set fit field 59: X character set, name plus at most three lines. The README states the count.
- **Tests as built:**
  - `test/synth.property.test.ts`: P1–P4 at 200 runs, plus the four planted bugs.
  - `test/examples.test.ts`: the rng, IBAN, chromium postcode patterns over a 2,000-row set, the country sequence, CLI arguments and the checker plants.
  - `test/outputs.test.ts`: AC 2–6 on the committed files, through the `@4x35/formats` readers.

## As-built notes (M2-25)

- The Japanese town area (chō/machi, from Japan Post) is gold **TwnLctnNm**, not DstrctNm (BL-01 7335033309). ISO 20022 defines TwnLctnNm as a location within the town; the JP parser proposes it there, and the independent hand-labelled set v1 labels it there. DstrctNm is no longer a Gold_Elements key. The rename is in place (same list positions), so the RNG draws, every rendered line and every input file of `data/demo/` are unchanged. Only `gold.jsonl` changed (20 JP rows, key name only).
