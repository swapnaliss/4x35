# Design Document

## Overview

Ticket M3-06 (issue #55, ADR 0020, ADR 0009) builds the hand-labelled gold set that leads the accuracy eval (PROJECT.md §2 success metric: at least 150 messy addresses, synthetic set reported apart, n per country shown). This design covers the dataset part only: drafting candidates, a labelling sheet, label import, the checker with its flags, and the review log. Scoring and the report belong to M3-07.

The flow is human-in-the-loop by design. A worker drafts candidates from templates kept apart from the M2-24 generator. The Owner labels. A worker imports and checks. The Owner resolves every flag in `review-log.md`. The worker never writes a label and never writes a resolution.

Key decisions:

- **One shared check library.** The importer, the checker and the tests call the same `lib/checks.ts` and `lib/trace.ts`, so a rule has one definition.
- **Reuse core, do not copy it.** Lengths and the `.03` availability come from `ELEMENT_MAP` / `maxLengthIn`. Duplicate detection uses `containsValue`. Length counts use `valueLength` (code points). Transforms come from `getTransform` over `transform-table@2`. The evals import these from `packages/core`; core imports nothing from evals.
- **Shape in the schema, limits in the checker.** The zod schema validates shape. Element limits are checked by the Gold_Checker so that `length.exceeded` and `hybrid.adrline_limit` stay reachable as flags (see Source mismatches, M3).
- **No new npm dependency.** The xlsx is written with SheetJS 0.20.3 (already on main). Freeze panes and data validation are injected into the sheet XML through the zip container bundled with SheetJS.
- **Never truncate, never alter.** No component shortens, trims or rewrites a labelled value or a candidate line. Over-length is a flag (candidates that would exceed 35 are redrawn).

## Source mismatches and open points

The sources named in the brief were read: `packages/core/src/rules/element-map.ts`, `rules/text.ts`, `transforms/table.ts` (plus `elements.ts`, `country-alias.ts`, `postcode-format.ts` for signatures), `.kiro/steering/iso20022-addresses.md`, PROJECT.md §2 and §9.1. Nothing below was silently changed in the requirements. Each item needs an Owner or reviewer decision.

| # | Source | Finding | How this design handles it |
|---|---|---|---|
| M1 | `transforms/table.ts` | The table supports chains (`iso9-cyrillic@1>latin-ascii@1`, `getTransform` resolves them). R8.2 and the decision allow one entry (plus optional `whitespace.collapse`). A Cyrillic label folded to ASCII needs iso9 then latin-ascii, so it is not a one-entry transform. | Follows the requirement: one entry. Such a label becomes `trace.untraceable` and the Owner resolves it in the review log. Allowing chains is a requirement change, not made here. |
| M2 | `rules/text.ts` | `tokens()` splits on whitespace, commas and semicolons. R8.1 span uses a plain substring after NFC and whitespace collapse. `containsValue` is case-insensitive except for a one-token value of at most 2 code points, which is exact. | Span uses substring as written. Transform token runs and the `hybrid.adrline_duplicates` check use `tokens` and `containsValue` unchanged. |
| M3 | `element-map.ts` vs R6.4/R7 | R6.4 says the schema defines values against the `.09` lengths and at most 2 `AdrLine`. R6.2 says the importer rejects rows that fail the schema. R7.1 and R7.5 flag over-length and more than 2 `AdrLine`. If the schema enforced both, those flags could never fire and the importer would reject the rows instead. | The schema carries the limits as exported data (`GOLD_LIMITS`, derived from `ELEMENT_MAP["pain.001.001.09"]` and `HYBRID_MAX_ADRLINE`) and validates shape only. `AdrLine` array is capped at 7, the map's `maxOccurs`. The checker applies the limits and raises the flags. Confirm this reading of R6.4. |
| M4 | R7.2 vs R7.10 | `v03.unavailable` is "one per record and form", but the id format `<recordId>:<code>[:<element>]` has no form slot, so the two ids would collide. | The form goes in the optional third slot: `g-001:v03.unavailable:structured` and `g-001:v03.unavailable:hybrid`. Confirm. |
| M5 | `elements.ts` | The ≤35 limit in R2.8 says "characters". The element map counts code points (`valueLength`), not UTF-16 units. | Candidate lines are counted with `valueLength`. |
| M6 | `element-map.ts`, steering | The map also has `CareOf` and `UnitNb` (`.12` only) and `.12` lengths of 140. The steering says to state no `PostalAddress27` length unless a source gives it. | The Gold_Schema uses only the 12 `.09` elements plus `AdrLine`. No `.12` length appears in this design. |
| M7 | R8.1 | A span is any substring. A 2-letter `Ctry` such as `DE` is a span of any input containing `de` as letters in the same case (for example inside `STRASSE DEMO`). This is weaker than `containsValue`, which matches whole tokens. | Kept as the requirement states. Recorded as a known weakness of the check. The Owner reviews `Ctry` labels directly. Tightening span to token boundaries is a requirement change. |
| M8 | R12.4 vs PROJECT.md §9.1 | R12.4 credits GeoNames (CC-BY 4.0) only. §9.1 also lists chromium-i18n (CC-BY 4.0) and Japan Post data, and the Place_Table uses both (JP rows, HK and AE area names). | The README task lists all three sources as inputs. The licence statement for chromium-i18n (CC-BY 4.0) and the Japan Post terms need a decision. R12.4 is left as written. |
| M9 | `country-alias.ts` | `countryAlias` is total and returns its input unchanged for unknown text. | A transform whose output equals its input token run adds nothing beyond `span`. Trace tries `span` first, so it is classified `span`. No special case is needed. |
| M10 | R10.4 vs steering | R10.4 asks for a fast-check property and a direct check over the Gold_File. The steering allows exactly one fast-check test per property. | One `P-GOLD-1` fast-check test whose domain includes the Gold_File records when `v1/gold.jsonl` exists. The direct check is a plain loop test, not fast-check. |
| M11 | R2.3 | The list names eight error types (town in street line, postcode glued to town, country name instead of code, district versus town in Japan, building names in India, mixed scripts, abbreviations, missing country). | Eight stable error-type ids, one per item. |

## Architecture

### Layout

```
evals/hand-labelled/
  README.md
  schema.ts                       # CandidateRow, GoldRecord, flag ids, GOLD_LIMITS
  scripts/
    fictional-names.ts            # coined words + legal-form suffixes
    places.ts                     # curated real place rows
    templates.ts                  # pattern strings, id, country, error types
    draft-candidates.ts           # seeded, deterministic
    export-sheet.ts               # candidates.csv -> labelling-sheet.xlsx ($TMPDIR)
    import-labels.ts              # filled sheet -> v1/gold.jsonl
    check-gold.ts                 # flags, review log, --stats
    lib/
      csv.ts                      # RFC 4180 reader/writer, LF, UTF-8 no BOM
      trace.ts                    # Trace_Check
      checks.ts                   # per-record flag checks
  v1/
    candidates.csv
    gold.jsonl                    # absent until the Owner has labelled
    review-log.md
  test/
    fixtures/                     # synthetic TEST labels, marked as test data
    *.test.ts
```

### Data flow

```mermaid
flowchart LR
  T[templates.ts] --> D[draft-candidates.ts]
  N[fictional-names.ts] --> D
  P[places.ts] --> D
  D -->|seeded| C[(v1/candidates.csv)]
  C --> X[export-sheet.ts]
  X --> S[(labelling-sheet.xlsx in TMPDIR, not in git)]
  S -->|Owner labels| S2[filled sheet]
  S2 --> I[import-labels.ts]
  I -->|schema validation| G[(v1/gold.jsonl)]
  G --> K[check-gold.ts]
  R[(v1/review-log.md)] --> K
  K -->|--write-log: append unresolved| R
  K -->|--stats| O[n per country, coverage, open flags]
  Owner([Owner]) -->|writes resolutions| R
  CORE[packages/core: ELEMENT_MAP, containsValue, valueLength, getTransform] --> K
```

Responsibilities by actor:

| Step | Actor | Writes |
|---|---|---|
| Draft | Worker | `candidates.csv` |
| Label | Owner | the sheet (outside git) |
| Import | Worker | `gold.jsonl` |
| Check | Worker | `review-log.md` rows with empty resolution |
| Resolve | Owner | resolutions in `review-log.md` |

### Boundaries

- The evals folder is a consumer of `packages/core` (pure functions only). It does no DB access and calls no network. It never imports `packages/synth` (R3.2).
- Place data is curated and committed as data in `places.ts`. The drafter does no dataset lookups at run time.
- `gold.jsonl` is not committed until the Owner has labelled (ticket scope).

## Components and Interfaces

Signatures and pseudocode only.

### `schema.ts`

```ts
export const PARSER_COUNTRIES = ["JP","IN","CN","SG","HK","AE","BR","DE","GB","US","FR","NL","ES","IT"] as const;

export const GOLD_ELEMENTS = ["StrtNm","BldgNb","BldgNm","Flr","PstBx","Room","PstCd",
  "TwnNm","TwnLctnNm","DstrctNm","CtrySubDvsn","Ctry"] as const;     // the 12 Structured_Elements
export type GoldElement = (typeof GOLD_ELEMENTS)[number];

/** Derived from ELEMENT_MAP["pain.001.001.09"] and HYBRID_MAX_ADRLINE; not zod refinements (M3). */
export const GOLD_LIMITS: { readonly max: Record<GoldElement | "AdrLine", number>; readonly hybridAdrLine: 2 };

export const ERROR_TYPES = ["town_in_street_line","postcode_glued_to_town","country_name_for_code",
  "jp_district_vs_town","in_building_names","mixed_scripts","abbreviations","missing_country"] as const;

export const FLAG_CODES = ["length.exceeded","v03.unavailable","hybrid.twnnm_missing","hybrid.ctry_missing",
  "hybrid.adrline_limit","hybrid.adrline_duplicates","trace.untraceable","input.duplicate","empty.conflict"] as const;

export function flagId(recordId: string, code: FlagCode, slot?: string): string; // "<recordId>:<code>[:<slot>]"
```

### `scripts/fictional-names.ts`

Exports `PARTY_ROOTS` (coined words, none an existing company name) and `LEGAL_FORMS` (GmbH, Ltd, Pvt Ltd, S.A., B.V., LLC and similar). `partyName(rng)` is the only source of party names (R4.1).

### `scripts/places.ts`

```ts
export interface PlaceRow {
  country: string;                  // alpha-2
  town: string;                     // as published
  postcode?: string;                // absent for HK and AE
  district?: string; region?: string;
  script?: "latin" | "kanji" | "romaji" | "cjk" | "devanagari" | "arabic" | "cyrillic";
  source: "geonames" | "japan-post" | "chromium-i18n";
}
export const PLACES: readonly PlaceRow[];
```

- GeoNames rows are copied verbatim (postcode and town together, never recombined).
- JP rows carry Japan Post kanji and romaji pairs.
- HK and AE rows carry chromium-i18n area names (HK districts, AE emirates). They have no postcode because those datasets publish none.

### `scripts/templates.ts`

```ts
export interface Template {
  id: string;                          // "tpl-jp-003"
  country: string;
  errorTypes: readonly (typeof ERROR_TYPES)[number][];
  pattern: readonly [string, string, string, string]; // placeholders: {party} {num} {street} {town}
                                                      // {postcode} {district} {region} {countryName} {countryCode}
}
export const TEMPLATES: readonly Template[];
```

Every error type appears in at least one template (R2.3). No pattern string appears in `packages/synth/templates/*.ts` (R3.3). Patterns are written independently, not copied or derived from the Synth_Templates.

### `scripts/draft-candidates.ts`

```ts
export interface DraftOptions { seed: number; minTotal: number; perParserCountry: number }
export function draftCandidates(opts: DraftOptions): CandidateRow[];   // pure, no I/O
export function writeCandidatesCsv(rows: CandidateRow[]): string;      // deterministic bytes
```

Pseudocode:

```
rng = seeded PRNG(seed)        // a local pure function, no Math.random, no Date
for each parser country: quota = perParserCountry (>= 6), plus Other_Countries (>= 5 countries)
until total >= minTotal (200) and all quotas met:
  tpl  = pick template (round-robin by country, rng within country)
  fill = tpl.pattern with {party} from fictional-names, {num} fictional, {town,postcode,...} from ONE PlaceRow
  if any line has valueLength > 35: redraw (bounded attempts); never truncate
  key = normalised lines; skip if key already seen
  emit CandidateRow with id = "c-" + zero-padded counter
rows ordered by id
```

Determinism: the PRNG, template order and place order are all fixed by the seed. The CSV writer uses LF, no BOM and a fixed column order. The default seed is a documented constant in the README.

### `scripts/lib/csv.ts`

```ts
export function writeCsv(header: readonly string[], rows: readonly string[][]): string;
export function readCsv(text: string): string[][];   // RFC 4180, quoted fields, embedded quotes
```

Writes NFC strings as given. Fields are quoted only when they contain a comma, quote, CR or LF.

### `scripts/export-sheet.ts`

```ts
export function buildSheetWorkbook(rows: CandidateRow[]): Buffer;        // SheetJS writes the base xlsx
export function decorateSheetXml(xlsx: Buffer): Buffer;                  // freeze panes + data validation
export function exportSheet(candidatesCsv: string, outPath: string): void;
```

Columns (one row per candidate): `id`, `country`, `line1..line4` (read-only context), then for each form the 12 element columns (`s_StrtNm` … `s_Ctry`, `h_StrtNm` … `h_Ctry`), `h_AdrLine1`, `h_AdrLine2`, `h_AdrLine3..` is not offered, `must_stay_empty`, `dataset_elements`, `note` (dataset or span note), and `drop` (the Owner marks a candidate to skip).

`decorateSheetXml` opens the xlsx through the zip container bundled with SheetJS, rewrites `xl/worksheets/sheet1.xml` and writes the zip back. The community writer emits neither feature, so:

- **Freeze panes.** Insert `<sheetViews><sheetView workbookViewId="0"><pane xSplit="…" ySplit="1" topLeftCell="…" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`. The freeze keeps the header row and the id/country/line columns visible.
- **Data validation.** Insert `<dataValidations>` after `sheetData` and before `pageMargins`, as the worksheet schema requires element order. Rules: `country` is a list of alpha-2 codes; `drop` is a list (`x`); each element column has a `textLength` rule at its `GOLD_LIMITS` limit with `errorStyle="warning"`, so the Owner is warned but not blocked (over-length is a finding, not an entry error).
- The exact calls on the bundled zip module are confirmed in the implementation task before use. If the bundled API differs, the task stops and reports instead of adding a dependency.

The output path is `$TMPDIR/labelling-sheet.xlsx`. The exporter refuses a path inside the git work tree. `.gitignore` is not touched by this spec (R5.1).

### `scripts/import-labels.ts`

```ts
export interface ImportResult { records: GoldRecord[]; errors: { row: number; reason: string }[] }
export function importLabels(xlsx: Buffer, candidates: CandidateRow[]): ImportResult;
export function writeGoldJsonl(records: GoldRecord[]): string;   // one JSON object per line, fixed key order
```

Rules:

- A blank cell, or one with only whitespace, is an expected empty value (R6.3). Non-blank cells keep their text exactly (no trim, no NFC rewrite).
- A row with `drop` set is skipped (R6.5).
- List cells (`must_stay_empty`, `dataset_elements`) are element names separated by `,`. An unknown element name is a row error.
- Each row is parsed with `GoldRecord`. A failure is collected as `{ row, reason }` with the 1-based sheet row number; no `gold.jsonl` is written if any error exists.
- The row's input lines and country come from the candidate matched by `id`, not from the sheet's read-only columns.

### `scripts/lib/trace.ts`

```ts
export type TraceKind = "span" | "transform" | "dataset" | "untraceable";
export interface TraceResult { kind: TraceKind; via?: string /* transform id */ }
export function traceValue(
  value: string,
  lines: readonly string[],
  element: GoldElement | "AdrLine",
  datasetElements: readonly string[],
): TraceResult;
```

Pseudocode, in the order the requirements fix (R8.1 to R8.4):

```
norm(s) = whitespaceCollapse(NFC(s))
v = norm(value)
hay = lines.map(norm) + [lines.map(norm).join(" ")]
1. if hay.some(h => h.includes(v))                          -> span
2. runs = every contiguous run of tokens(line) for each line (and for the joined lines), joined by " "
   for each run, for each transform t in TRANSFORMS (id in the closed table):
     for pre in [identity, whitespace.collapse]:
       if norm(getTransform(t.id, t.version).apply(pre(run))) == v -> transform (via t.id)
3. if element in datasetElements                              -> dataset   (no span check)
4. else                                                       -> untraceable
```

Notes: the transform set is read from `TRANSFORMS` at run time, so `postcode-format.<cc>` entries follow the table (`POSTCODE_FORMAT_COUNTRIES`). Only single entries are tried, never chains (M1). The work is bounded: at most about 4 lines of a few tokens each.

### `scripts/lib/checks.ts`

```ts
export interface Flag { id: string; recordId: string; code: FlagCode; slot?: string; detail: string }
export function checkRecord(r: GoldRecord): Flag[];
export function checkSet(records: readonly GoldRecord[]): Flag[];   // adds input.duplicate; sorted by id
```

Per-record checks (the value is read, never changed, R7.11):

| Code | Rule | Slot |
|---|---|---|
| `length.exceeded` | `valueLength(value) > GOLD_LIMITS.max[element]` in either form, including `AdrLine` (70) | element |
| `v03.unavailable` | the form holds a non-blank value for an element where `maxLengthIn("pain.001.001.03", el) === undefined`; one flag per form, `detail` lists the elements | form |
| `hybrid.twnnm_missing` | hybrid `TwnNm` blank | none |
| `hybrid.ctry_missing` | hybrid `Ctry` blank | none |
| `hybrid.adrline_limit` | more than `HYBRID_MAX_ADRLINE` (2) non-blank `AdrLine` | none |
| `hybrid.adrline_duplicates` | some non-blank `AdrLine` `a` and some hybrid structured value `s` with `containsValue(a, s)` | none |
| `trace.untraceable` | `traceValue(...)` returns `untraceable` for a non-blank value in either form | element |
| `empty.conflict` | element in `must_stay_empty` with a non-blank value in either form | element |
| `input.duplicate` | (set level) a later record has the same normalised input as an earlier one | none; the flag is on the later record |

`input.duplicate` compares `lines.map(norm).join("\n")`. If two forms raise the same code for the same element, the id is the same and the flag is reported once.

### `scripts/check-gold.ts`

```ts
export interface ReviewLog { rows: { idPattern: string; resolution: string }[] }
export function parseReviewLog(md: string): ReviewLog;               // table rows "| id | resolution |"
export function isResolved(flagId: string, log: ReviewLog): boolean; // exact id or "*" glob; non-empty resolution
export function appendUnresolved(md: string, flags: Flag[]): string; // append only, empty resolution
export function stats(records: GoldRecord[]): { perCountry: Record<string, number>; coverage: Coverage };
// CLI: check-gold [--gold path] [--log path] [--stats] [--write-log]
```

- **Resolved** (R9.2): a flag is resolved when a table row has its exact id, or a row id with `*` that matches it (each `*` matches any run of characters; other characters match literally), and the resolution cell is non-empty after trim.
- **`--write-log`** (R9.3, R9.4): appends one row `| <flag id> | |` for each flag that has no row yet. It never edits an existing row and never writes a resolution. Re-running adds nothing new.
- **`--stats`** (R9.5, R9.6): prints the per-country n table, `coverage: met|not met` and `open flags: <n>`. Coverage is met only when total ≥ 150, each of the 14 Parser_Countries has n ≥ 6, and at least 5 Other_Countries each have n ≥ 1.
- **Exit code** (R9.7): 0 only if open flags are 0 and coverage is met; otherwise 1. Usage errors and unreadable files exit 2.

### `README.md`

Written by the final task. It describes how the set was made and who labelled it, the template separation from the Synth_Templates, that the sheet is not committed, the n per country table copied from `--stats`, the Apache-2.0 licence for the labels, and the source credits (see M8).

## Data Models

### `CandidateRow`

```ts
const Alpha2 = z.string().regex(/^[A-Z]{2}$/);
export const CandidateRow = z.object({
  id: z.string().regex(/^c-\d{4}$/),
  country: Alpha2,
  template_id: z.string().min(1),
  error_types: z.array(z.enum(ERROR_TYPES)).min(1),
  lines: z.tuple([Line, Line, Line, Line]),   // Line = z.string(); the 35 rule is checked below
}).superRefine(/* every line valueLength <= 35, not all lines blank */);
```

CSV columns: `id,country,template_id,error_types,line1,line2,line3,line4`; `error_types` is `;`-joined.

### `GoldRecord`

```ts
const Cell = z.string();                           // "" means expected empty
const Fields = z.object(Object.fromEntries(GOLD_ELEMENTS.map(e => [e, Cell.default("")])));
const Element = z.enum([...GOLD_ELEMENTS, "AdrLine"]);

export const GoldRecord = z.object({
  id: z.string().regex(/^c-\d{4}$/),          // same id as the candidate; used in flag ids
  country: Alpha2,
  lines: z.tuple([z.string(), z.string(), z.string(), z.string()]),
  structured: Fields,
  hybrid: z.object({
    fields: Fields,
    adrLine: z.array(Cell).max(7),            // maxOccurs of the element map; the 2 limit is a flag (M3)
  }),
  must_stay_empty: z.array(Element),          // applies to both forms
  dataset_elements: z.array(Element),         // applies to both forms
  note: z.string().default(""),
}).strict();
```

`gold.jsonl` holds one record per line, in `id` order, keys in a fixed order, `\n` line ends, UTF-8, no BOM.

### Review log

```md
| Flag id | Resolution |
|---|---|
| c-0007:trace.untraceable:TwnNm | Owner: town is on the sender's master data, keep as dataset |
| c-0031:* |  |
```

Only the two-column table is parsed. Text outside the table is ignored. The checker appends rows after the last table row.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework result: the testable criteria are R1.2, R2.7, R2.8, R6.6, R8.1 to R8.7 and R11.4. Criteria about file presence, documentation, the sheet's formatting features and the Owner's labelling are SMOKE or EXAMPLE tests. Flag rules R7.1 to R7.9 are EDGE_CASE examples and are also exercised by P1's generator. After reflection, R8.1 to R8.4 and R8.7 merge into P1 (one classifier and one oracle). R2.7 and R2.8 merge into P2. R6.6 is P3.

Shared domain arbitraries (never a bare `fc.string()`), in `test/arbitraries.ts`:

- `scriptWord`: letters drawn from CJK, Devanagari, Arabic, Cyrillic, and Latin with diacritics, each in NFC and NFD form.
- `gap`: a separator of 1 space, a run of 3 or more spaces, a tab, an NBSP (U+00A0), or an ideographic space (U+3000).
- `addressLine`: `scriptWord`s joined by `gap`, not whitespace-only, no newline.
- `lengthAround(limit)`: a value built to have a code-point length of exactly `limit-1`, `limit` or `limit+1`, for limits 16 (15, 16, 17), 35 (34, 35, 36) and 70 (69, 70, 71), plus 2 for `Ctry`.

### Property 1: P1 P-GOLD-1 never invents a value

FOR ALL Gold_Records, THE Gold_Checker SHALL satisfy: every expected value is empty, or is a value a human could read off the input lines (classified `span`, `transform` or a labeller-marked `dataset` element), and fits its element limit for pain.001.001.09. A value that is none of these is flagged `trace.untraceable`, and a value over its limit is flagged `length.exceeded`.

The generator builds each record from a known construction and tags it, so the oracle is independent of the checker:

| Construction | Expected flags |
|---|---|
| value is a random substring of a line, or of lines joined by one space, after NFC and whitespace collapse | none from trace |
| value is one `TRANSFORMS` entry applied to a token run (optionally after `whitespace.collapse`) | none from trace |
| value not in the input but its element is in `dataset_elements` | none from trace |
| value is an invented town: a word not in any line, element not in `dataset_elements` | `trace.untraceable` on that element (R8.7) |
| value built with `lengthAround(limit)` from input text | `length.exceeded` exactly when length > limit |
| blank value | none |

The check also asserts the checker returned the value unchanged (R7.11). When `v1/gold.jsonl` exists, the domain also includes `fc.constantFrom(...goldRecords)`, whose oracle is "no `trace.untraceable` and no `length.exceeded`" (R10.4). A separate non-fast-check test loops over every record in the file as the direct check.

**Validates: Requirements 1.2, 7.1, 7.7, 7.11, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 10.4, 11.4**

*Planted bug:* a `traceValue` that returns `span` for any value (accepts any value as a span). The `invented town` construction then yields no flag and the property fails. The task records the counterexample and seed before the real code is restored. The test also shows that a record with an invented town is flagged (R11.4).

### Property 2: P2 drafting is deterministic and bounded

FOR ALL seeds and options (minTotal, perParserCountry in range), THE Candidate_Drafter SHALL satisfy: two runs with the same seed produce byte-identical Candidates_File text, every line of every candidate has `valueLength` ≤ 35, every candidate validates as a `CandidateRow`, and no two candidates have the same normalised input.

The test parses the CSV back with `readCsv` and checks the lines. Seeds are drawn from `fc.integer`. Generated candidates use the real templates and places, so the arbitraries here are the seed and option ranges. Because templates and places are fixed data, the property uses a second arbitrary for the test only: a `templates` override made of random `scriptWord` and `gap` fragments, to test the redraw-not-truncate rule on long lines.

**Validates: Requirements 2.7, 2.8, 2.9**

*Planted bug:* a drafter that truncates over-length lines at 35 UTF-16 units (or reads `Math.random`). The second run differs, or a line cut in the middle of a surrogate pair is found, and the property fails.

### Property 3: P3 import round-trip

FOR ALL sets of valid Gold_Records (schema-valid, with distinct ids), THE Label_Importer SHALL satisfy: building a Labelling_Sheet from the records and importing it returns the same records, field by field, including values with whitespace runs of 3 or more, tabs, NBSP, NFC and NFD forms, blank cells, and `must_stay_empty` and `dataset_elements` lists.

Records are generated with `addressLine` for input lines and `lengthAround` values for the elements. A non-blank value is never whitespace-only because the importer reads such a cell as blank (R6.3). The test fills a sheet from records using the same column map as the exporter, writes it with SheetJS in memory, imports it, and compares.

**Validates: Requirements 6.1, 6.3, 6.5, 6.6**

*Planted bug:* an importer that trims cell text or reads a blank cell as `undefined`. A record with a value ending in an NBSP or a tab, or with a blank cell, no longer round-trips and the property fails.

### Test configuration

| Property | Test name | `numRuns` | Why this number |
|---|---|---|---|
| P1 | `P1 P-GOLD-1 never invents a value` | 500 | The ticket gives no number. Pure and cheap, and the construction table has seven cases across two forms and 12 elements, so the most runs go here. |
| P2 | `P2 drafting is deterministic and bounded` | 100 | Each run drafts 200 or more candidates twice. 100 is the floor for the steering and keeps the test fast. |
| P3 | `P3 import round-trip (mapping)` and `P3 import round-trip (xlsx file layer)` | 200 and 10 × 20 sets | Split for cost after #110 (see As-built notes, "P3 cost"): 200 generated sets through the mapping and 200 through the real xlsx layer, batched 20 per workbook. |

Each value is at least 100, as the steering requires. If the ticket later states a number, the larger of the two is used.

## Error Handling

| Where | Condition | Behaviour |
|---|---|---|
| `draftCandidates` | a pattern fills to a line over 35 code points | redraw, up to a bounded attempt count; if the bound is hit, throw with the template id (never truncate) |
| `draftCandidates` | quotas or minimum total not reachable | throw naming the missing country or count |
| `exportSheet` | output path inside the git work tree | refuse with a message (R5.1) |
| `decorateSheetXml` | the bundled zip API differs from the plan, or the sheet XML has an unexpected shape | stop with an error. No fallback dependency is added. |
| `importLabels` | row fails `GoldRecord`, unknown element name in a list cell, unknown `id` | collect `{ row, reason }`; write no `gold.jsonl`; exit 1 listing every error |
| `importLabels` | blank cell | expected empty value, not an error |
| `check-gold` | `gold.jsonl` or `review-log.md` unreadable or malformed JSON line | exit 2 with the line number |
| `check-gold` | open flags > 0 or coverage not met | exit 1 after printing the report |
| `check-gold --write-log` | flag already has a row | skip it; never alter an existing row or resolution |
| all | a value in a record | never truncated, trimmed or rewritten by any component |

## Testing Strategy

PBT applies to the pure parts: the trace and checks (P1), the drafter (P2) and the sheet round trip (P3). It does not apply to the xlsx XML injection, the README, file layout or the Owner's labelling. Those use example and smoke tests.

Property tests use `fast-check` 4.10.2 with `vitest` 5.1.0. No property test is written from scratch. Each test name contains its property id and carries the tag `Feature: accuracy-eval, Property <n>: <text>`.

| Test | Type | Covers |
|---|---|---|
| `P1 P-GOLD-1 never invents a value` | property, 500 runs | R1.2, R7.1, R7.7, R7.11, R8.x, R10.4, R11.4 |
| `P2 drafting is deterministic and bounded` | property, 100 runs | R2.7, R2.8, R2.9 |
| `P3 import round-trip` | property, 200 runs | R6.1, R6.3, R6.5, R6.6 |
| gold-file direct check (runs when `v1/gold.jsonl` exists) | example loop | R8.6, R10.1, R10.4 |
| flag rule examples: one per code in `FLAG_CODES`, including `v03.unavailable` per form and `*` glob resolution | example | R7.2 to R7.10, R9.2 |
| `--write-log` appends empty-resolution rows, never edits, is idempotent | example | R9.3, R9.4 |
| `--stats` output and exit codes for coverage met and not met | example | R9.5 to R9.7, R10.2, R10.3 |
| candidates: at least 200, 6 per Parser_Country, 5 Other_Countries, each error type present, town-postcode pairs exist in `PLACES` | example | R2.1 to R2.6 |
| separation: no template string of the Template_Set in `packages/synth/templates/*.ts`; no import of `packages/synth` in the drafter source | example | R3.1 to R3.4 |
| fictional data: party names built from `fictional-names.ts`; no email, phone or IBAN-shaped string in candidates or gold | example | R4.1 to R4.3 |
| sheet: freeze pane and data validation present in the decorated XML; workbook still opens in SheetJS | smoke | R5.2, R5.3 |
| docs: README states the sheet is not committed, licence, n table | smoke | R5.4, R12.1 to R12.4 |
| spec files exist | smoke | R1.1 |

Fixtures: `test/fixtures/` holds synthetic TEST labels, each file named `*.test-data.*` and starting with a header that says it is test data and not the Owner's labels (R10.5). They are never read as `v1/gold.jsonl`.

Planted-bug evidence (steering): each property task records one deliberately wrong implementation, the counterexample and the seed, then restores the real code. The bugs are listed under each property above.

## Requirements Traceability

| Requirement | Design element | Test |
|---|---|---|
| R1.1 | Spec files | spec files smoke |
| R1.2 | Property 1 | P1 |
| R1.3 | Properties 2, 3 | P2, P3 |
| R1.4 | Test configuration table | one test per property id |
| R1.5 | Planted bug per property; recorded in tasks | task evidence |
| R2.1 | `draftCandidates`, `minTotal` ≥ 200 | candidates example |
| R2.2 | `templates.ts`, drafter pseudocode | candidates example |
| R2.3 | `ERROR_TYPES`, templates (M11) | candidates example |
| R2.4 | Quotas in the drafter | candidates example |
| R2.5 | One `PlaceRow` per candidate | candidates example |
| R2.6 | `fictional-names.ts` | fictional-data example |
| R2.7 | Seeded PRNG, `writeCandidatesCsv` | P2 |
| R2.8 | Redraw not truncate, uniqueness key, `valueLength` (M5) | P2 |
| R2.9 | `CandidateRow` | P2 |
| R3.1 to R3.4 | `templates.ts`, boundaries | separation example |
| R4.1 to R4.3 | `fictional-names.ts` | fictional-data example |
| R5.1 | `exportSheet`, path guard | sheet smoke |
| R5.2 | Sheet columns | sheet smoke |
| R5.3 | `decorateSheetXml` | sheet smoke |
| R5.4 | README | docs smoke |
| R6.1 | `importLabels` | P3 |
| R6.2 | `GoldRecord`, error collection (M3) | import example |
| R6.3 | Blank-cell rule | P3 |
| R6.4 | `GOLD_LIMITS`, `GoldRecord` (M3) | flag examples |
| R6.5 | `drop` column | P3 |
| R6.6 | Property 3 | P3 |
| R7.1 to R7.9 | `checkRecord`, `checkSet` | P1, flag examples |
| R7.10 | `flagId` (M4) | flag examples |
| R7.11 | Checks read only | P1 |
| R8.1 to R8.5 | `traceValue` | P1 |
| R8.6 | Property 1 | P1, gold-file direct check |
| R8.7 | Invented-town construction | P1 |
| R9.1 to R9.4 | Review log, `isResolved`, `appendUnresolved` | log examples |
| R9.5 to R9.7 | `stats`, CLI exit codes | stats example |
| R10.1 to R10.3 | `check-gold --stats` on the Gold_File | gold-file direct check |
| R10.4 | P1 domain with Gold_File (M10) | P1, direct check |
| R10.5 | `test/fixtures/` | fixtures marked as test data |
| R10.6 | Owner comment on issue #55 | manual acceptance, not tested |
| R11.1 | Test configuration table | one test per property id |
| R11.2 | Shared arbitraries | P1, P2, P3 |
| R11.3 | `numRuns` column | P1, P2, P3 |
| R11.4 | Planted bug for P1 | P1 |
| R12.1 to R12.4 | `README.md` (M8) | docs smoke |

## As-built notes (M3-06, worker half)

Review edits to Kiro's spec (Claude Code), against the ticket and the code as built:

- **Open points answered.** `AdrLine` is capped at 7 in the schema (XSD `maxOccurs`); more than 2 is the `hybrid.adrline_limit` flag. The `v03.unavailable` id carries the form in its third slot (`c-0001:v03.unavailable:structured`). The README credits GeoNames, chromium-i18n and Japan Post (R12.4 amended). R11.2 is kept: the arbitraries in `test/arbitraries.ts` follow the spec steering.
- **Untrimmed values are an error, not a value.** The design said the importer never trims. As built it never trims *and* rejects a label with leading or trailing whitespace (row number and reason), so a stray space never becomes gold. The schema enforces the same. P3 therefore generates values without edge whitespace; inner whitespace runs, tabs, NBSP and NFD forms still round-trip.
- **Test files as built:** `test/p-gold-1.test.ts` (P1 and the gold-file direct check, skipped until `v1/gold.jsonl` exists), `test/draft.test.ts` (P2, coverage, committed CSV equals the draft), `test/import.test.ts` (P3, importer examples, sheet smoke tests), `test/check-gold.test.ts` (every flag, review log, stats, CLI exit codes), `test/separation.test.ts` (AC 4), `test/synthetic.test.ts` (AC 5). P2 runs over seeds only; the drafter rejects an over-length rendering and redraws (never truncates), and throws after 200 attempts.
- **Wiring:** `evals/` is not an npm workspace (no `package-lock.json` change). `evals/hand-labelled/vitest.config.ts` is listed in the root `vitest.workspace.ts`, and `evals/hand-labelled/tsconfig.json` is referenced from the root `tsconfig.json`, so CI's typecheck and tests cover it. Core is imported by relative path (`packages/core/src/...`), pure modules only.
- **Sheet:** SheetJS 0.20.3 writes the workbook (Label, Instructions, Columns sheets; header comments; every label cell a text cell, format `@`). `decorateSheetXml` adds the frozen pane (row 1, columns A–F) and `dataValidations` to `xl/worksheets/sheet1.xml` through `XLSX.CFB` (`find` needs the leading `/`), inserted before `ignoredErrors`/`legacyDrawing` per the CT_Worksheet sequence. The exporter refuses a path git would track; `evals/hand-labelled/labelling-sheet*.xlsx` is gitignored.
- **Candidates:** 218 (13 per parser country, 6 each for AU CA CH AT BE PL), 117 templates, seed 20261201. `scripts/verify-places.ts` checked the 122 GeoNames-sourced place rows against `data/raw/geonames-allCountries.zip` (0 missing); HK rows (chromium-i18n areas, public district names) are not checked.

Planted bugs, each caught by its property and then removed:

| Property | Planted bug | Result |
|---|---|---|
| P1 P-GOLD-1 | classifier returns `span` for every value | fails; kept as a test (`fc.check`, seed 20261201, counterexample is an `untraceable` construction) |
| P2 | drafter uses `Math.random` instead of the seeded PRNG | fails after 1 run, seed 364437454, counterexample seed `0` |
| P3 | importer collapses whitespace runs in values | fails after 1 run, seed -342275378, counterexample AdrLine `"一\tА"` |
| P3 (after the split) | importer collapses whitespace runs in values | both P3 tests fail: mapping seed 1942072440, file layer seed -924454143 |
| P3 (after the split) | sheet reader collapses whitespace in cell text | the file-layer test fails, seed 211741708 (the mapping test does not read files, by design) |

**P3 cost (fix after #110; main a83601b was red).** As first built, P3 wrote and read one xlsx per run: about 13 ms each (SheetJS write and zip about 7 ms, read about 6 ms), so 200 runs took about 2.6 s alone and timed out (5.8 s over a 5 s limit) in the loaded full landing-checks run. The timeout was not widened and no run count was lowered. P3 is now two properties in `test/import.test.ts`:

- `P3 import round-trip (mapping)`, 200 runs: records → `recordToSheetRow` → `importLabels` → the same records. This is the importer logic: blank cells, element lists, whitespace runs, tabs, NBSP, NFC/NFD, notes. Same generator and run count as before. About 0.2 s.
- `P3 import round-trip (xlsx file layer)`, 10 runs of 20 record sets each: the rows of all 20 sets go through one real `workbookBytes` → `readLabelRows` round trip. The test asserts that every cell's text comes back exactly, and that `importLabels` on the rows read back returns the records. About 0.55 s alone, 1.3 s or less under the full suite.

Why the strength holds: the old test was the composition *file layer ∘ mapping*. The mapping is now checked on 200 generated sets, as before. The file layer is checked on 200 generated sets too (10 × 20), now batched 20 per workbook, and with an exact-cell assertion the old test lacked. Batching sets into one sheet does not weaken the file check: SheetJS writes and reads each cell independently, and the batch only adds rows. The end-to-end composition is still asserted in every file-layer run. A planted bug in either layer still fails (table above).

## Scoring and report (M3-07)

Ticket M3-07 (issue #56). Requirements R13 to R24. The M3-06 sections above are unchanged. This section decides how the deterministic pipeline is scored, how the report is written and served, and how P-ACC-1 and P-ACC-2 are tested.

### Decisions already taken (not reopened)

- **Headline = deterministic pipeline** (owner decision, #56 comment 7317858855). Accuracy is per country with n. LLM-assisted results are a separate, secondary block labelled "agreement with a Claude-drafted reference", placed next to "Claude-drafted, owner sample-reviewed". There is no blended figure. The report has `deterministic` and `llmAssisted` blocks per set. `llmAssisted.status` is `"not-measured"` in CI (spend 0). M3-11 owns live LLM accuracy and fills the block with no restructure.
- **Reference wording** (ADR 0020 amendment, #55). Every hand-labelled figure names its reference "Claude-drafted, owner sample-reviewed". The label is one constant `REFERENCE_LABEL` in `score.ts` and one i18n key in the web app. Each block carries `labelledBy: string[]`, the distinct `labelledBy` values of the records it was computed over (`claude-draft`, `claude-draft+owner-reviewed`). A later owner-labelled subset is a new block, not a new shape.
- **Self-contained scorer.** `evals/run.ts` (M2-25, issue #47) does not exist. `score.ts` stands alone and exports a pure `scoreSets()` that M2-25 can reuse.
- **Pipeline.** Core `runPipeline` with `pack: core-minimal@0.1.0`, `charset: null`, the dataset stage off (it needs Postgres, and the gold's `dataset_elements` is always empty) and no LLM port.
- **Exact match.** Proposed value === reference value after NFC. An empty proposal is correct only when the reference is empty. A field is scored when the reference or the proposal is non-empty. Synthetic reference = M2-24 `surfaceForm(element, value, renderOps)`; for `Ctry`, the ISO code.
- **Mandatory** = `TwnNm` + `Ctry` (core-minimal@0.1.0). A record is all-mandatory-correct when both match.
- **Auto-approvable** = the rule the structuring job applies today: no core-minimal finding, no proposal finding, no rejected candidate, no LLM-origin field. No confidence threshold exists until M2-15, so the report states `threshold: null` and `autoApprovableRule: "core-minimal-clean"`. Precision = fully correct / auto-approvable.
- **Hybrid.** The pipeline has no `AdrLine` assembler yet. Hybrid scores `PstCd`, `TwnNm`, `CtrySubDvsn` and `Ctry`. `AdrLine` is listed as `notScored`. The synthetic set is structured only.
- **Invented (P-ACC-2).** An independent validator re-checks each proposed field's provenance against the record input with core's `proposeField`. Any field it rejects counts as invented. The CLI exits 1 when invented > 0 in either set. The P-ACC-2 test injects a pipeline that returns one value with no provenance and asserts a non-zero exit.
- **Determinism (P-ACC-1).** No wall clock. The date is the HEAD commit's date. Records are sorted by id and countries by code. Keys are written in a fixed order. Percentages are rounded to one decimal.
- **Per-country notes.** GB, NL and CA in the hand-labelled set have partial postcodes (BL-01 7307012748).
- **Server.** `GET /api/v1/accuracy` is public (authz matrix entry). It reads `evals/reports/accuracy.json` and `load.json` from disk and returns `{ report, timeToClear500Rows }`, with `report: null` when no file is present. The Dockerfile copies `evals/reports/`.
- **CI.** One step in the existing `landing-checks` job, or a small new job in `ci.yml`. It runs `npm run eval:accuracy`, the invented check, and `cat accuracy.md >> $GITHUB_STEP_SUMMARY`.

### Layout

```
evals/accuracy/
  score.ts                 # scoreSets() (pure), CLI, REFERENCE_LABEL
  lib/
    metrics.ts             # exact match, mandatory, auto-approvable, rounding
    invented.ts            # Provenance_Validator (core proposeField)
    markdown.ts            # Report_Markdown writer
    git.ts                 # HEAD sha and commit date (CLI only)
    load-sets.ts           # gold.jsonl + data/demo reader (CLI only)
  readme-snippet.ts        # fills / checks the README Accuracy section
  report-schema.ts         # zod schema of accuracy.json, shared with the server
  test/                    # P-ACC-1, P-ACC-2, examples
evals/reports/
  accuracy.json            # committed
  accuracy.md              # committed
  load.json                # M3-08, read when present
apps/server/...            # GET /api/v1/accuracy
apps/web/...               # /accuracy page, i18n keys
```

`scoreSets()` takes `{ sets, runPipeline, meta }` and does no I/O. `meta` is `{ gitSha, date, packs }`. The CLI reads files and git, calls `scoreSets()`, writes the two files and sets the exit code. This keeps P-ACC-1 and P-ACC-2 testable without a file system.

### Data flow

```
gold.jsonl ──┐
             ├─ load-sets ─ sort by id ─ runPipeline (per form) ─┬─ metrics ─────┐
data/demo ───┘                                                   └─ invented ────┤
git HEAD (sha, commit date) ─────────────────────────────── meta ───────────────┤
                                                              scoreSets ─ report object ─┬─ accuracy.json
                                                                                        └─ accuracy.md ─ README snippet / job summary
accuracy.json + load.json ─ GET /api/v1/accuracy ─ /accuracy page
```

### Report shape (`accuracy.json`)

Keys are written in the order shown. `Block` is defined below.

```jsonc
{
  "schemaVersion": 1,
  "generated": { "gitSha": "<40 hex>", "date": "YYYY-MM-DD" },   // HEAD commit date, UTC
  "packs": [ { "id": "core-minimal", "version": "0.1.0" } ],
  "pipeline": { "mode": "deterministic", "llm": "off", "dataset": "off", "charset": null },
  "threshold": null,
  "autoApprovableRule": "core-minimal-clean",
  "smallSampleBelow": 10,
  "referenceLabel": "Claude-drafted, owner sample-reviewed",
  "sets": {
    "handLabelled": {
      "source": "evals/hand-labelled/v1/gold.jsonl",
      "n": 0,
      "forms": {
        "structured": { "deterministic": Block, "llmAssisted": LlmBlock },
        "hybrid": {
          "notScored": ["AdrLine"],
          "deterministic": Block, "llmAssisted": LlmBlock
        }
      }
    },
    "synthetic": {
      "source": "data/demo",
      "n": 0,
      "forms": { "structured": { "deterministic": Block, "llmAssisted": LlmBlock } }
    }
  }
}
```

```jsonc
// Block (status "measured")
{
  "status": "measured",
  "labelledBy": ["claude-draft", "claude-draft+owner-reviewed"],  // hand-labelled sets only, sorted; synthetic: []
  "n": 0,
  "overall": Metrics,
  "byCountry": [ { "country": "DE", "n": 0, "smallSample": false, "notes": [], ...Metrics } ]  // sorted by code
}
// Metrics
{
  "fields": { "<Element>": { "scored": 0, "correct": 0, "exactMatch": 0.0 } },   // elements in the element-map order
  "allMandatoryCorrect": { "correct": 0, "rate": 0.0 },
  "autoApprovable": { "count": 0, "share": 0.0, "fullyCorrect": 0, "precision": 0.0 },   // precision null when count is 0
  "invented": 0
}
// LlmBlock
{ "status": "not-measured", "reason": "LLM off in CI; live accuracy is measured in M3-11", "label": "agreement with a Claude-drafted reference" }
// when measured by M3-11: the same shape as Block plus "label"; no other block changes
```

Percentages are numbers in `[0, 100]` rounded to one decimal with integer arithmetic: `Math.round(1000 * correct / total) / 10`. A rate with total 0 is `null`.

Added for review:

- The synthetic block `labelledBy` is `[]` and it carries no Reference_Label, because its reference is the generator's own `surfaceForm`, not a labeller. The page and the markdown say so in one sentence: it is circular by construction (ADR 0020), so it is a regression check, not an accuracy claim.
- `generated.gitSha` is the SHA the run started from. A committed report names the parent of the commit that contains it. A PR job runs on the merge commit, so its SHA and date differ from the committed file. The job does not diff the committed report against the run. The README check compares the README to the committed `accuracy.md` only.
- `load.json` has no defined shape yet (M3-08). The server reads only the key `timeToClear500Rows` and passes its value through unchanged. If M3-08 gives it a unit or a structure, the schema in `report-schema.ts` and the page change with it.

### Metric definitions

For one form, one set, and a group of records G (all records, or the records of one country):

| Metric | Definition |
|---|---|
| Per-field exact match | over records of G where the field is scored: correct / scored. A field is scored when the reference or the proposal is non-empty. Correct = proposal NFC equals reference NFC. |
| All-mandatory-correct rate | records of G where `TwnNm` and `Ctry` are both correct / n(G). A record where a mandatory field is unscored (both empty) counts as correct for that field. |
| Auto-approvable share | records of G that are Auto_Approvable / n(G) |
| Auto-approvable precision | Auto_Approvable records of G that are Fully_Correct / Auto_Approvable records of G; `null` when there are none |
| Invented | proposed fields of G rejected by the Provenance_Validator |
| Small sample | n(G) < 10, per country only |

Fully_Correct = every scored field of the record is an exact match. Auto_Approvable = `core-minimal-clean`: no core-minimal finding, no proposal finding, no rejected candidate, no LLM-origin field.

Gold record structured values and the hybrid values map to the scored fields as follows. Structured scores all 12 Structured_Elements. Hybrid scores `PstCd`, `TwnNm`, `CtrySubDvsn` and `Ctry`, taken from the record's `hybrid.fields`. The gold `must_stay_empty` list needs no special case: an empty reference with a non-empty proposal is a scored, incorrect field.

Mandatory `Ctry` in a gold record is the 2-letter code. Where the input names the country in words, the proposal is correct only when the pipeline's `country-alias` transform produced the same code.

### Provenance_Validator (P-ACC-2)

For each proposed field of a record, `invented.ts` builds a candidate from the proposed value and its claimed provenance and calls core `proposeField` with the record input lines. `proposeField` throws or returns a rejection for a value with no valid provenance (ADR 0008). The validator counts each rejected field. It does not read the pipeline's own findings, so a pipeline that skips its check is still caught.

Added for review: the exact `proposeField` signature and its rejection form (throw or result) are not read in this spec. Task 14.2 confirms them against `packages/core/src/provenance.ts` before the validator is written. That file is a hot file and is not edited.

A pipeline that returns a field with no provenance object at all is also counted as invented.

### Exit codes

| Code | Condition |
|---|---|
| 0 | both files written, invented is 0 in both sets |
| 1 | both files written, invented > 0 in either set |
| 2 | an input set is unreadable, or a record fails its schema; no report is written |

### Markdown report

`accuracy.md` is the same content as the JSON in tables. Order: title and run line (commit, date, packs), method and notes (exact match, reference label, small sample, partial postcodes for GB, NL and CA), then "Hand-labelled" (structured, then hybrid), then "Synthetic" (structured). Within a table, rows are `All` first and then countries by code. Each row has n, per-field exact match, all-mandatory-correct, auto-approvable share, precision, invented, and the "small sample" marker. Numbers are printed with one decimal and a `%`. Locale formatting is never used. The LLM-assisted block prints one line, "not measured in CI", until M3-11 fills it.

The README section is the Report_Markdown with its title demoted by one level when inserted. Added for review: the exact "exactly" rule needs one definition. The snippet script defines it: the README Accuracy section body (between the `## Accuracy` heading and the next `##` heading) equals the Report_Markdown body after the title line, byte for byte. `--check` prints a unified diff and exits 1.

### Server route

`apps/server` adds `GET /api/v1/accuracy` with a zod-openapi schema from `report-schema.ts`. It reads the two files with a bounded size, parses them, validates `accuracy.json` against the schema and returns `{ report, timeToClear500Rows }`. The route is registered in the authorization matrix as public with a reason. The request does no slow work: two small file reads. The Dockerfile copies `evals/reports/`. Added for review: the Dockerfile and the authz matrix are outside this spec's folder and are changed by the M3-07 implementation. `.github/workflows/*` is a hot file, so the CI step is coordinated with its owner.

### Web page `/accuracy`

TanStack Router route with no auth guard. TanStack Query loads `GET /api/v1/accuracy`.

| State | Render |
|---|---|
| loading | status region "Loading the accuracy report" (live region, `aria-busy`) |
| `report === null` | empty state "no report yet" |
| request or schema error | error state with a retry button |
| report present | intro and notes, then hand-labelled section, then synthetic section, then "Time to clear 500 rows" |

Each set section has a heading, a table per form with a `<caption>`, header cells with `scope`, n per country and the small-sample marker as text (not colour alone). The deterministic table is the headline. The LLM-assisted block renders only as a secondary block: when `not-measured` it shows one sentence, and when measured it shows a table labelled "agreement with a Claude-drafted reference". "Time to clear 500 rows" shows the value of `timeToClear500Rows` when it is not null, and "not yet measured" otherwise. Every string is an i18n key (i18next), including the Reference_Label key. Dates are printed from the ISO string, with no locale reformatting of numbers. Keyboard: tables are not interactive, headings give the landmarks, and the retry button is the only control. Tests: Playwright with axe for the four states, a keyboard-only pass, and the `ui-reviewer` agent.

### CI

```yaml
- name: Accuracy eval
  run: |
    npm run eval:accuracy
    cat evals/reports/accuracy.md >> "$GITHUB_STEP_SUMMARY"
```

The step must append the summary even when the eval exits 1, so the table shows why it failed. Use `if: always()` on the summary line or run the eval with its exit code captured, then fail after the append. Added for review: no secret and no LLM key is set for this step.

### Wording

The report, the page and the i18n strings say "checked against `<pack>@<version>`" where a pack is named and make no claim about a bank accepting or rejecting a file. A test scans all three for banned phrases (R23.3).

## Correctness Properties (M3-07)

Prework: P-ACC-1 and P-ACC-2 are properties. The metric definitions, the exit codes, the route, the page and the README check are example, smoke or accessibility tests. Per-country completeness and the separate tables are example tests over a fixed small set.

Shared arbitraries for the scoring tests, in `evals/accuracy/test/arbitraries.ts` (never a bare `fc.string()`):

- `scriptWord`, `gap` and `addressLine` as in the M3-06 arbitraries (CJK, Devanagari, Arabic, Cyrillic, Latin with diacritics, NFC and NFD; one space, runs of 3 or more spaces, tab, NBSP, ideographic space).
- `lengthAround(limit)` for 16, 35 and 70 (15/16/17, 34/35/36, 69/70/71) and 2 for `Ctry`.
- `scoredRecord`: an `id`, a country from the countries in scope, four `addressLine`s, structured and hybrid reference values built from the input lines or blank, and a `labelledBy` value. Ids are distinct.
- `fakePipeline`: a deterministic pure function of the record that returns proposals with `span` provenance on a random substring of the input, a random subset of fields, and random findings. It is the scorer's input in these tests, so the properties do not depend on the real parsers.

### Property 4: P4 P-ACC-1 scoring is deterministic

FOR ALL sets of scored records and any two orderings of them, THE Score_Script SHALL satisfy: `scoreSets()` called twice with the same records, the same pipeline and the same `meta` returns byte-identical Report_Json text and Report_Markdown text.

The generator builds a record set, shuffles it twice (`fc.shuffledSubarray` or a seeded permutation), and compares the serialised outputs of the two calls. It also runs the call twice on the identical order. The records include countries in unsorted generation order, ids that sort differently as strings and as numbers (`c-9`, `c-10`), and Unicode and whitespace-heavy inputs so a locale-dependent sort or format shows up.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4, 15.9**

*Planted bug:* a `scoreSets()` that writes `Date.now()` into the output, or that builds `byCountry` by iterating a `Map` in insertion order instead of sorting. The two calls (or the two orderings) differ and the property fails. The task records the counterexample and the seed before the real code is restored.

Example tests outside the property: running `npm run eval:accuracy` twice gives byte-identical files (acceptance 1), and the HEAD commit date is the only date source.

### Property 5: P5 P-ACC-2 the invented count is the number of values without valid provenance

FOR ALL sets of scored records and any injected set of fields with no valid provenance (a value with `span` provenance that is not a substring of the input, a value with an unknown provenance kind, a value with no provenance object), THE Score_Script SHALL satisfy: the invented count of the report equals the number of injected fields, in total and per country, and the CLI exit code is non-zero when that number is above 0 and zero when it is 0.

The generator takes `fakePipeline`, picks 0 to 3 fields at random positions across records and replaces each value with one that has no valid provenance. The oracle counts the injected fields independently of the validator. Fields from `fakePipeline` with valid `span` provenance must not be counted (no false positives). The exit code comes from the CLI function with injected I/O, not from a spawned process, so the property stays fast. One example test spawns the real CLI once with an injected pipeline module and asserts the process exit code.

**Validates: Requirements 18.1, 18.2, 18.3, 18.5, 18.6**

*Planted bug:* a validator that accepts every field (returns "valid" without calling `proposeField`), or an exit code that ignores the invented count. The injected field is not counted, or the exit code is 0, and the property fails. The task records the counterexample and the seed.

### Test configuration (M3-07)

| Property | Test name | `numRuns` | Why this number |
|---|---|---|---|
| P-ACC-1 | `P4 P-ACC-1 scoring is deterministic` | 100 | The ticket gives no number. 100 is the steering floor, each run scores a few dozen records twice, so it stays fast. |
| P-ACC-2 | `P5 P-ACC-2 invented count equals values without valid provenance` | 200 | More runs because injection position, field and country vary. Still pure and cheap. |

Each test carries the tag `Feature: accuracy-eval, Property <n>: <text>`. If the ticket later states a number, the larger is used.

### Testing strategy (M3-07)

| Test | Type | Covers |
|---|---|---|
| `P4 P-ACC-1 scoring is deterministic` | property, 100 runs | R17.4, R15.9 |
| `P5 P-ACC-2 invented count equals values without valid provenance` | property, 200 runs | R18.1 to R18.3, R18.5, R18.6 |
| `npm run eval:accuracy` twice, compare bytes | example | R14.1, R17.3 (acceptance 1) |
| invented is 0 on both real sets | example | R18.4 (acceptance 2) |
| CLI with an injected no-provenance pipeline exits non-zero | example | R18.3 (acceptance 2) |
| exit code 2 and no files on an unreadable set | example | R14.5 |
| metric definitions on a hand-built set: exact match after NFC, empty-versus-empty, auto-approvable share, precision, precision `null` | example | R15 |
| hybrid scores four fields and lists `AdrLine` under `notScored` | example | R15.8 |
| one row per country of either set, n present, separate tables, small-sample marker at n 9 and none at n 10 | example | R16.3, R16.4, R16.6 (acceptance 3) |
| `labelledBy` and reference label present on hand-labelled blocks; `llmAssisted.status` is `not-measured` | example | R16.7, R16.8 |
| README section equals `accuracy.md`; `--check` exits 1 on a changed README and writes nothing | example | R22 (acceptance 4) |
| route: report present, `report: null`, `timeToClear500Rows` present and absent, invalid file gives an error | example (Hono test client) | R20 |
| authz matrix lists the route as public | example | R20.1 |
| page states: loading, empty, error, loaded; "not yet measured" and a measured value | component test | R21.5, R21.6 |
| page i18n: every visible string is a key; no hard-coded text | example | R21.7 |
| page accessibility: axe WCAG 2.2 AA in four states, keyboard-only pass, captions and header cells | Playwright | R21.8 to R21.10 (acceptance 5) |
| banned phrases absent from markdown, JSON strings and i18n | example | R23 (acceptance 6) |
| `ui-reviewer` PASS | manual gate | R21.11 |

## Requirements Traceability (M3-07)

| Requirement | Design element | Test |
|---|---|---|
| R13.1 to R13.4 | Property 4, Property 5, test configuration | one test per property id, task evidence |
| R14.1, R14.2 | `score.ts` CLI, Pipeline_Run | double-run example |
| R14.3, R15.8 | form handling, `notScored` | hybrid example |
| R14.4 | pure `scoreSets()` | P4, P5 |
| R14.5 | exit code 2 | unreadable-set example |
| R14.6, R15.1, R15.2 | metric definitions | metric example |
| R15.3 to R15.7, R15.9 | metric definitions, rounding | metric example, P4 |
| R16.1 to R16.10 | report shape, markdown | report examples |
| R17.1 to R17.4 | determinism rules | P4, double-run example |
| R18.1 to R18.6 | Provenance_Validator, exit codes | P5, CLI examples |
| R19.1 to R19.4 | CI step | CI run on the PR |
| R20.1 to R20.6 | server route | route examples |
| R21.1 to R21.11 | web page | component, Playwright, `ui-reviewer` |
| R22.1 to R22.4 | `readme-snippet.ts` | README examples |
| R23.1 to R23.3 | wording | banned-phrase example |
| R24.1 to R24.7 | test configuration | all of the above |

## Open points (M3-07, added for review)

| # | Finding | How this design handles it |
|---|---|---|
| S1 | The ticket suggests R12 onward, but R12 is the M3-06 documentation requirement. | The M3-07 requirements start at R13. The M3-06 requirements are not renumbered. |
| S2 | The existing properties are numbered P1 to P3 and the ticket names P-ACC-1 and P-ACC-2. | Numbered P4 and P5 with the ticket id kept verbatim, as the steering requires. |
| S3 | `proposeField`'s signature and rejection form are not read here. | Task 14.2 reads `packages/core/src/provenance.ts` first. If the function cannot serve as an independent validator, stop and report. |
| S4 | The shape of the M2-24 set in `data/demo/` and of `surfaceForm`'s inputs is not read here. | Task 14.3 reads it first. If `data/demo/` is absent (M2-24 not merged), the CLI exits 2 (R14.5) and the task stops. No synthetic records are invented. |
| S5 | `load.json` has no defined shape until M3-08. | Pass the value through unchanged, see Report shape. |
| S6 | The committed report's SHA names the parent commit, and a PR job runs on a merge commit. | No diff between the committed report and the CI run. Documented in Report shape. |
| S7 | The hybrid reference for a gold record that has `AdrLine` values and an empty `TwnNm` (flagged `hybrid.twnnm_missing`, resolved by the owner). | `TwnNm` is scored as any field. The record is not excluded. |
| S8 | Edits outside this folder are needed (`package.json` script, root vitest workspace and tsconfig reference as in M3-06, Dockerfile, authz matrix, `apps/server`, `apps/web`, `.github/workflows/ci.yml`, README). | Listed per task. `.github/workflows/*` and `package-lock.json` are hot files: coordinate, and add no dependency. |
| S9 | A dirty working tree gives a SHA that does not describe the code. | Not handled. The CLI reports the HEAD SHA only. CI runs on a clean checkout. |

## Amendment 2026-12-01: Claude-drafted labels

The Owner decided (issue #55, comment 7315889692) that Claude drafts the labels. Gold_Records carry `labelledBy: claude-draft`. The Owner reviews the draft; reviewed rows may be re-imported as `claude-draft+owner-reviewed`, and the re-import is recorded in the Review_Log. The exporter, importer, checker and schema are unchanged except that the importer takes `--labelled-by`.

**Independence rule.** The drafter labels from `v1/candidates.csv` and the written rules only: the sheet's Instructions and Columns sheets, `evals/hand-labelled/README.md`, `schema.ts`, ADR 0008, ADR 0009 and the pain.001.001.09 lengths. It never runs or reads the 4x35 structuring pipeline, its parsers (`packages/core`, the address code in `packages/formats`), its datasets (GeoNames, Japan Post), the MCP `structure_address` tool, or any of their outputs or test goldens. Otherwise the gold set would agree with the parser by construction. `dataset_elements` stays empty. Values are copied as written. The only transforms are country name to alpha-2, upper case, postcode normalisation and Latin-ASCII folding. Where a value would have to be invented, the element goes in `must_stay_empty`. Ambiguous rows are dropped with a note.

**Disclosure.** The README "Who labels it" section states that the set is Claude-drafted (Opus 5.5) from the written rules. Known limit: the M2-14 LLM labeller is also a Claude model, so accuracy for LLM-assisted structuring on this set is agreement with a Claude-drafted reference, not human ground truth. The deterministic pipeline is unaffected.
