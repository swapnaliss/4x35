# Design Document

## Overview

M2-10 (ADR 0007, ADR 0008, ADR 0018) replaces M1-07's country-only stage with the first real
structuring pipeline: Transform_Table v2 with chains, country detection by name, code, alias and
postcode shape, a committed chromium-i18n snapshot, a pipeline skeleton with ports for the dataset
and LLM stages still to come, and transliteration into the pack charset through the closed table
only. Nothing here invents a value (R6) or truncates one (R9.11); Unicode input is kept, and the
pack charset is met only through Transform_Chains (R10). Country parsers (M2-12, M2-13), dataset
lookups (M2-11), the LLM step (M2-14) and confidence (M2-15) are out of scope; Japanese, Chinese,
Devanagari and Arabic romanisation stay for review because no deterministic transform exists for
them.

`packages/core/src/provenance.ts` and `packages/core/src/proposal.ts` are not edited beyond what
R2.3 and R9.8 require: `provenance.ts`'s `transform` branch already resolves any `{id, version}`
through `getTransform`, so a chain id needs no change there; `buildProposal` gains the optional
findings parameter R9.8 names.

## Architecture

```mermaid
flowchart TB
    subgraph "packages/core/src/transforms"
        table["table.ts\n(TRANSFORMS, transform-table@2)"]
        iso9["iso9-cyrillic.ts"]
        latinAscii["latin-ascii.ts"]
        postcode["postcode-format.ts"]
        countryAlias["country-alias.ts"]
    end
    transformsReexport["transforms.ts\n(re-export of table.ts)"]
    provenance["provenance.ts\n(proposeField, unedited transform branch)"]

    table --> iso9
    table --> latinAscii
    table --> postcode
    table --> countryAlias
    transformsReexport --> table
    provenance --> transformsReexport

    subgraph "packages/core/src/structuring"
        country["country.ts\n(detectCountry, pure)"]
        pipeline["pipeline.ts\n(structureRecord, pure)"]
        parserTypes["parsers/types.ts"]
        registry["parsers/registry.ts"]
        amb["parsers/asia-mideast-brazil/index.ts (empty)"]
        eu["parsers/europe-us/index.ts (empty)"]
    end
    snapshot["data/chromium-i18n/countries.json"]
    fetcher["scripts/fetch-chromium-i18n.ts"]

    pipeline --> country
    pipeline --> registry
    registry --> parserTypes
    registry --> amb
    registry --> eu
    country --> snapshot
    pipeline --> snapshot
    fetcher --> snapshot
    pipeline --> transformsReexport
    pipeline --> provenance
    pipeline -->|"buildProposal(record, pack, candidates, findings)"| proposalMod["proposal.ts"]

    subgraph "apps/server/src/modules/structuring"
        job["country.job.ts\n(structuring.country)"]
    end
    job --> pipeline
```

Pipeline stage order and findings (R9.1, R9.9):

```mermaid
sequenceDiagram
    participant Job as Structuring_Job
    participant Pipe as Structuring_Pipeline
    participant Country as Country_Detector
    participant Snap as Chromium_Snapshot
    participant Reg as Parser_Registry
    participant Data as Dataset_Port
    participant LLM as LLM_Port
    participant Trans as Transliteration_Stage
    participant Build as Proposal_Builder

    Job->>Pipe: structureRecord(record, pack, mappedCountryField)
    Pipe->>Pipe: NFC the record input
    Pipe->>Country: detectCountry(nfcInput, mappedCountryField)
    Country-->>Pipe: {country, candidate, finding: country.conflict | country.unknown | none}
    Pipe->>Snap: read fmt/require for country, else ZZ defaults
    Pipe->>Reg: run matching parsers for the country group (empty in this ticket)
    Reg-->>Pipe: candidates (none yet)
    Pipe->>Data: datasetLookup(country, candidates, nfcLines) [no-op]
    Pipe->>LLM: llmLabel(incompleteRecords) [no-op, only incomplete records]
    Pipe->>Trans: transliterate(candidates, pack.charset)
    Trans-->>Pipe: candidates in charset, or dropped with charset.no_deterministic_transform
    Pipe->>Pipe: drop any candidate whose value is empty or whitespace-only
    Pipe->>Build: buildProposal(record, pack, candidates, findings)
    Build-->>Job: deeply frozen Proposal
```

## Components and Interfaces

### Module layout

```
packages/core/
  src/
    transforms.ts                       # re-export of transforms/table.ts (unchanged import path)
    transforms/
      table.ts                          # TRANSFORMS (transform-table@2), getTransform, transformChain
      iso9-cyrillic.ts                   # isoCyrillic, decodeIso9 (test-only reverse)
      latin-ascii.ts                     # latinAscii
      postcode-format.ts                 # postcodeFormat(cc), POSTCODE_COUNTRIES
      country-alias.ts                   # countryAlias, ALIAS_TABLE
    structuring/
      country.ts                         # detectCountry (replaces M1-07's detectCountry)
      countries.ts                       # superseded by the chromium-i18n snapshot (kept only if
                                          # still imported elsewhere; otherwise removed in this ticket)
      pipeline.ts                        # structureRecord
      parsers/
        types.ts                         # Parser interface
        registry.ts                      # PARSERS, runParsers
        asia-mideast-brazil/index.ts      # [] (M2-12 adds entries)
        europe-us/index.ts                # [] (M2-13 adds entries)
    data/
      chromium-i18n/countries.json       # committed snapshot, CC-BY 4.0
  test/
    transforms/
      table.test.ts                      # entry membership, versions, chain resolution unit tests
      iso9-cyrillic.property.test.ts      # P-STR-4 + planted bug
      latin-ascii.property.test.ts        # P-STR-6 + planted bug
      postcode-format.test.ts             # per-country unit tests (R5)
      country-alias.test.ts               # one unit test per Alias_Table entry (R6.4)
    structuring/
      country.test.ts                     # fixture-driven unit tests (R12)
      pipeline.property.test.ts           # P-STR-1, P-STR-2, P-STR-3, P-STR-5 + planted bugs
scripts/
  fetch-chromium-i18n.ts                  # fetch + --check
apps/server/src/modules/structuring/
  country.job.ts                          # moved from apps/server/src/structuring/country.job.ts
apps/server/test/integration/
  structuring.test.ts
fixtures/structuring/country/*.jsonl
```

### Transform table v2 (`transforms/table.ts`, R2)

```typescript
export interface TransformDef {
  readonly id: string;
  readonly version: number;
  readonly description: string;
  readonly apply: (text: string) => string;
}

export const TRANSFORM_TABLE_VERSION = "transform-table@2";

export const TRANSFORMS: readonly TransformDef[]; // nfc@1, whitespace.collapse@1, case.upper@1
  // (kept byte-for-byte from v1, R2.2), iso9-cyrillic@1, latin-ascii@1, country-alias@1,
  // and one postcode-format.<cc>@1 per country with a rule (R2.1)

export function getTransform(id: string, version: number): TransformDef | undefined;
// Resolves a plain id, OR a chain id "a@1>b@1" when version === 2 (the table version, R2.4, R2.6):
// returns a synthetic TransformDef whose apply() composes the members in order and whose id is the
// chain string itself, so proposeField's existing `entry.apply(...)` replay needs no change.

export function transformChain(id: string): readonly { id: string; version: number }[];
// Parses a chain id into its ordered members (R2.5). Throws nothing; returns [] for a non-chain id
// that is not itself a known entry id, so callers can branch on length.
```

`packages/core/src/transforms.ts` becomes:

```typescript
export * from "./transforms/table.js";
```

so `provenance.ts`'s `import { getTransform } from "./transforms.js"` (provenance.ts:14) keeps
working unchanged, and the `transform` branch of `checkProvenance` (provenance.ts:209-225) already
does exactly what a chain needs: it calls `getTransform(t.id, t.version)` and `entry.apply(slice)`.
A chain id is just a `t.id` whose resolved entry's `apply` happens to be a composition (R2.3).

#### New entries

- **`iso9-cyrillic`** (`transforms/iso9-cyrillic.ts`): `isoCyrillic(text)` replaces each Slavic
  Cyrillic letter (Russian, Ukrainian, Belarusian, Bulgarian, Serbian, Macedonian) and the historic
  ѣ, ѫ, ѳ, ѵ with its ISO 9:1995 Latin equivalent (with diacritics, five of them a base letter plus
  a combining mark), returns the result in NFC, and leaves every other character — including
  non-Slavic Cyrillic — unchanged (R3.1). `decodeIso9` is the test-only inverse used by P-STR-4; it
  restores the case of ISO 9's ʺ/ʹ hard/soft-sign targets from neighbouring letters.
- **`latin-ascii`** (`transforms/latin-ascii.ts`): `latinAscii(text)` applies a closed map for
  letters and punctuation without a canonical decomposition (ß→ss, Æ→AE, Ø→O, Đ→D, Ł→L, Þ→TH,
  typographic quotes and dashes), then NFD-decomposes and drops combining marks sitting on an ASCII
  base letter, leaving every other character (kanji, Devanagari, Arabic, non-Slavic Cyrillic)
  unchanged (R4.1). ASCII input is returned unchanged (R4.2, P-STR-6).
- **`postcode-format.<cc>`** (`transforms/postcode-format.ts`): one entry per country with a rule,
  built from the chromium `zip` pattern read from the snapshot. Rules: strip a CEPT prefix (e.g.
  `D-`) when the remainder matches the country's `zip` pattern (R5.1); `postcode-format.BR` turns
  8 digits into `NNNNN-NNN` (R5.2); `postcode-format.NL` turns `1234AB` into `1234 AB` (R5.3);
  `postcode-format.GB` inserts the space before the inward code (R5.4). Text that does not match a
  rule is returned unchanged (R5.5) — never an error, since a transform is "pure and total" (R2.7).
- **`country-alias`** (`transforms/country-alias.ts`): `countryAlias(text)` maps an ISO 3166 alpha-2
  code (any case), an alpha-3 code, the chromium-i18n `name` of any country, or an `ALIAS_TABLE`
  entry (R6.1) to its alpha-2 code; anything else maps to itself, so a non-alias input can never
  equal a proposed value and be mistaken for provenance (R6.3). `ALIAS_TABLE` is the closed,
  committed list including `UK`, `U.K.`, `P.R. CHINA`, `HONGKONG`, `UAE` and country names in
  languages other than English (R6.2), versioned with `TRANSFORM_TABLE_VERSION`. One unit test
  asserts the alpha-2 target of every `ALIAS_TABLE` entry (R6.4). Its provenance kind is `transform`
  (R6.5), so M2-15 may later treat it as auto-approvable when validators agree.

### chromium-i18n snapshot (`scripts/fetch-chromium-i18n.ts`, R7)

```typescript
// fetch mode (default): GET https://chromium-i18n.appspot.com/ssl-address/data (the country index),
// then GET .../data/{CC} for every country plus the defaults record ZZ; keep only key, name, fmt,
// lfmt, require, upper, zip, zipex, sub_keys, sub_names, sub_lnames, sub_isoids; write
// packages/core/data/chromium-i18n/countries.json with { retrievedAt, sourceUrl, countries: {...} }.

// --check mode: parse the committed file with no network access, confirm a zip pattern exists for
// JP, IN, CN, SG, BR, DE, GB, US, FR, NL, ES, IT (R7.2), record that HK and AE have none (R7.3), and
// exit non-zero naming the failing country if the file does not parse or a required zip is missing
// (R7.4).
```

`NOTICE` already names chromium-i18n (M0-05); this ticket confirms the CC-BY 4.0 line is present
and accurate for the new snapshot fields (R7.5).

### Country detection (`structuring/country.ts`, R8)

```typescript
export type ExplicitSignalKind = "mapped" | "last-lines";
export type CountrySignalKind = "explicit" | "postcode-shape";

export interface CountrySignal {
  readonly kind: CountrySignalKind;
  readonly alpha2: string;
  readonly candidate: Candidate; // Ctry, provenance span | transform | inferred
}

export interface CountryDetection {
  readonly signals: readonly CountrySignal[];
  readonly outcome: "proposed" | "none" | "conflict";
  readonly candidate: Candidate | null;
  readonly finding: Finding | null; // country.conflict | country.unknown | null
}

export function detectCountry(
  originalLines: readonly string[],
  mappedCountryField: string | null, // CSV country column | pain.001 Ctry | MT101 option F code
): CountryDetection;
```

Signal order (R8.1-R8.9, matching ADR 0007's stated order: country detection before parsers):

1. **Mapped field** (`mapped`): when `mappedCountryField` is given, it is an Explicit_Signal with
   provenance `span` if it is already the alpha-2 code, else `transform` via `country-alias` (or
   `case.upper` when the text is already an alpha-2 spelled in another case) (R8.1).
2. **Last two non-empty lines** (`last-lines`): an ISO code or alias as a whole line, or as the
   last token of one of those lines, is an Explicit_Signal with provenance `span` or `transform`
   via `country-alias` (R8.2). An upper-case two-letter last token that follows a comma and is also
   a subdivision key of a country whose `fmt` writes the subdivision after the town (e.g. US state
   codes such as `CA`) is excluded from this signal (R8.3) — it is checked against the snapshot's
   `sub_keys` for exactly the countries whose format places the subdivision after `%N` (the town
   token), read once from the snapshot at module load.
3. **Postcode shape**, only when steps 1 and 2 found nothing (R8.4): a postcode token on one of the
   last two non-empty lines whose shape matches exactly one country's `zip` pattern proposes `Ctry`
   with provenance `inferred`, rule id `country.postcode-shape`. A CEPT prefix (e.g. `D-`) narrows
   the match to that prefix's country (R8.5); a subdivision key immediately before the postcode
   narrows the match to the countries holding that `sub_keys` entry (R8.6). A shape matching two or
   more countries' `zip` patterns with no narrowing proposes no `Ctry` (R8.9).

Two different alpha-2 values among the Explicit_Signals of steps 1-2 is `outcome: "conflict"`,
`candidate: null`, `finding: country.conflict` (R8.7, R8.12 example: last line `DE`, an earlier of
the last two lines `FRANCE`). No signal at all is `outcome: "none"`, `finding: country.unknown`
(R8.8). `P.R. CHINA` as a whole country line resolves through `country-alias` to `CN` with
provenance `transform` (R8.10, a `last-lines` example). A German postcode shape alone (`D-10115`)
resolves to `DE` with provenance `inferred` (R8.11, a `postcode-shape` example, narrowed by the
`D-` prefix per R8.5). `detectCountry` performs no I/O: the snapshot it reads is the already-loaded
module-level `Chromium_Snapshot` object, not a file read per call (R8.13).

### Pipeline skeleton (`structuring/pipeline.ts`, R9)

```typescript
export interface MappedCountryField {
  readonly value: string | null; // null when the input format carries no country column/element
}

export function structureRecord(
  record: ProposalRecordInput,
  pack: PackRef,
  mappedCountryField: MappedCountryField,
): Proposal;
```

Stage order, fixed (R9.1): NFC → country detection → country format lookup → Parser_Registry →
Dataset_Port → LLM_Port → Transliteration_Stage → Proposal_Builder.

- **Country format lookup**: once the country is known (or not), the pipeline reads that country's
  `fmt` and `require` from the Chromium_Snapshot, or the `ZZ` defaults record when the country is
  unknown (R9.2).
- **Parser_Registry** (`parsers/types.ts`, `parsers/registry.ts`): the `Parser` interface takes the
  country, the NFC lines and the format/require data and returns `Candidate[]`. `registry.ts`
  imports `parsers/asia-mideast-brazil/index.ts` and `parsers/europe-us/index.ts`, each exporting
  `[]` in this ticket (R9.3), so M2-12 and M2-13 add parsers to their own group file without
  touching the registry or the pipeline.
- **Dataset_Port**: `datasetLookup(country, candidates, nfcLines): Candidate[]`, a no-op that
  returns `candidates` unchanged until M2-11 implements it (R9.4).
- **LLM_Port**: `llmLabel(incompleteRecords): Candidate[]`, a no-op called only for records the
  deterministic stages left incomplete, until M2-14 implements it (R9.5).
- **Transliteration_Stage** (R10, below) runs last before `buildProposal`.
- Every candidate, from every stage, passes through `buildProposal` as the final step (R9.6);
  `buildProposal` gains the optional findings parameter this ticket adds (R9.8):
  `buildProposal(record, pack, candidates, findings?)`.
- A candidate whose value is empty or whitespace-only (per `\s` with the `u` flag, matching
  `whitespace.collapse`'s definition) is dropped before reaching `buildProposal`, at whichever
  stage produced it (R9.7).
- The pipeline reports only the three named Pipeline_Findings: `country.conflict`,
  `country.unknown`, `charset.no_deterministic_transform` (R9.9). It collects them from
  `detectCountry` and the Transliteration_Stage and passes them to `buildProposal`.

### Transliteration (part of `pipeline.ts`, driven by `transforms/{iso9-cyrillic,latin-ascii}.ts`, R10)

```typescript
function transliterate(
  candidates: readonly Candidate[],
  charset: CharsetId,
): { candidates: readonly Candidate[]; findings: readonly Finding[] };
```

- Applies only to `span` or `transform` candidates (R10.1); a `dataset`, `inferred`, `human` or
  `external` candidate passes through untouched (those kinds are never auto-approvable regardless
  of charset, and ADR 0018 restricts transliteration to deterministic, replayable transforms).
- `charactersOutside(value, charset)` (`rules/charsets.ts`, unedited) decides whether a candidate's
  value is already inside the pack charset. If so, it passes through unchanged.
- A Cyrillic value outside the charset gets the chain `iso9-cyrillic@1>latin-ascii@1`, recording
  both entry ids in the `transform` provenance's chain id (R10.2). A Latin value outside the
  charset (accented Latin letters, typographic punctuation) gets `latin-ascii@1` alone (R10.3). The
  provenance's `source` span is the candidate's own span (for a `span` candidate) or its existing
  `transform.source` (for a `transform` candidate being re-chained); the new chain's `apply` is
  replayed by `proposeField` against that same source exactly as any other `transform` candidate.
- If the chain's output is still outside the charset (e.g. a kanji town, R10.4 example), the field
  is dropped (left empty, not proposed) and the finding `charset.no_deterministic_transform` is
  recorded, targeting that element occurrence.
- No transliteration happens outside `transforms/table.ts`'s entries (R10.6, ADR 0018): the stage
  calls only `getTransform`/the two named entries, never an ad hoc fold.

### Structuring job (`apps/server/src/modules/structuring/country.job.ts`, R13)

Moves from `apps/server/src/structuring/country.job.ts` to
`apps/server/src/modules/structuring/country.job.ts` (R13.3, aligning with the `modules/` layout
steering already uses elsewhere). Keeps job kind `structuring.country` and job key
`(batch, pack, step, chunk)` unchanged (R13.1). `structureChunk` calls `structureRecord` (this
ticket's pipeline) in place of M1-07's `proposeCountry`, deriving `mappedCountryField` from the
record's stored `location` (R13.2):

| Format | Mapped field source |
|---|---|
| CSV | the column header `country` |
| pain.001 | the `lineElements` entry `Ctry` |
| MT101 | the option F `3/CC/` line's code |

The rest of `structureChunk`'s shape (lock batch, lock pending records, insert proposal row,
transition record, transition batch to `ready_for_review` when no `pending` record remains) is
unchanged from M1-07; replaying a chunk still writes no duplicate rows because records are only
read while `pending` and the insert path is unchanged (R13.5). The integration test
`apps/server/test/integration/structuring.test.ts` runs the job against an uploaded CSV fixture and
asserts every stored Proposal's fields all passed `buildProposal` (R13.4).

### Fixtures (`fixtures/structuring/country/*.jsonl`, R12)

Fictional parties only. One file (or a small set) covering: country by code, by name in several
languages, by alias, by postcode shape only, conflicting signals, no signal — each with the
expected `Ctry` and provenance kind recorded alongside the input, so `country.test.ts` can assert
`detectCountry`'s result against the fixture's expectation directly (R12.1, R12.3). Fixtures
include Cyrillic, accented Latin, CJK, Devanagari and Arabic text so parser and transliteration
behaviour on non-Latin scripts is exercised even though this ticket ships no parsers (R12.2).

## Data Models

No database tables change. `Candidate`, `Provenance`, `Proposal` (`packages/core/src/proposal.ts`,
`provenance.ts`) are unchanged in shape; `buildProposal`'s signature gains one optional parameter
(`findings?: readonly Finding[]`). The Chromium_Snapshot is a committed JSON file, not a table;
`packages/core/data/chromium-i18n/countries.json` replaces `structuring/countries.ts`'s bundled
30-country list as the source `country.ts` and `pipeline.ts` read from.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Never invents (P-STR-1)

FOR ALL records and pack references, THE Structuring_Pipeline SHALL satisfy that every candidate
value it produces is a substring of the NFC-normalised input, or equals the candidate's declared
Transform_Chain applied to such a substring — never any other value.

**Validates: Requirements 9.10**

### Property 2: Never truncates (P-STR-2)

FOR ALL records and pack references, THE Structuring_Pipeline SHALL satisfy that every proposed
value equals the full value its provenance yields, with no characters removed to meet a length
limit; a value exceeding its element's maximum length produces a `length.exceeded` Finding instead
of being shortened.

**Validates: Requirements 9.11**

### Property 3: Determinism (P-STR-3)

FOR ALL records, pack versions and Transform_Table versions, THE Structuring_Pipeline SHALL
satisfy that running `structureRecord` twice on the same input, pack version and transform-table
version produces identical candidates.

**Validates: Requirements 9.12**

### Property 4: ISO 9 is reversible (P-STR-4)

FOR ALL strings composed of Slavic Cyrillic letters and the historic letters ѣ, ѫ, ѳ and ѵ, THE
ISO9_Decoder SHALL satisfy that applying it to the ISO9_Transform's output returns the original
string.

**Validates: Requirements 3.2**

### Property 5: Charset or empty (P-STR-5)

FOR ALL generated candidate values and pack charsets, THE Transliteration_Stage SHALL satisfy that
its output is either entirely inside the Pack_Charset, or the field is left empty and the finding
`charset.no_deterministic_transform` is recorded for that occurrence.

**Validates: Requirements 10.5**

### Property 6: Latin-ASCII identity on ASCII (P-STR-6)

FOR ALL ASCII strings, THE Latin_ASCII_Transform SHALL satisfy that it returns the input unchanged.

**Validates: Requirements 4.2**

### Reflection on property coverage

The prework identified several requirement clauses whose universal content is fully subsumed by
one of the six properties above, matching the ticket's and `requirements.md`'s six named
properties exactly (`P-STR-1` through `P-STR-6`). No seventh property is introduced. Per-entry
Transform_Table membership and version pinning (R2.1, R2.2), chain resolution and rejection on an
unknown member (R2.4-R2.6), the fixed postcode and alias rules (R5, R6), the chromium-i18n fetch
and check behaviour (R7), the country-detection signal-order examples (R8.1-R8.3, R8.5-R8.12, which
are concrete scenarios rather than universal properties), the pipeline's stage wiring and port
no-ops (R9.1-R9.9), the charset-transliteration branch rules (R10.1-R10.3, R10.6, which are
deterministic case selection rather than a property over generated values), fixtures (R12) and the
structuring job's persistence behaviour (R13) are covered by unit, integration and fixture-driven
example tests instead, as recorded in the Testing Strategy below.

## Error Handling

- **A transform never throws.** Every entry in `transforms/table.ts`, including the chain
  composition `getTransform` returns for a chain id, is pure and total (R2.7): given any string it
  returns a string, never an error. `postcode-format.<cc>` and `country-alias` return the input
  unchanged when it does not match their rule (R5.5, R6.3) instead of signalling failure.
- **An unresolvable chain member rejects the candidate, it does not throw.** When a chain id names
  a member absent from the table, or at a version other than 2, `getTransform` resolves nothing and
  `buildProposal`'s existing `transform.unknown` rejection path handles it exactly as an unknown
  plain transform id (R2.6) — no new rejection reason is introduced.
- **`detectCountry` never throws and performs no I/O** (R8.13); a malformed `originalLines` input
  (not an array of strings) is a type-level contract, not a runtime check this ticket adds, matching
  M1-07's existing `country.ts`.
- **`charset.no_deterministic_transform` is a Finding, not an error.** A value the Transliteration_
  Stage cannot bring inside the charset is dropped from `fields[]` and reported as a finding with
  severity `reject`, targeting the occurrence (R10.4); nothing throws.
- **`country.conflict` and `country.unknown` are Findings**, carried through `structureRecord`'s
  findings argument to `buildProposal`, never thrown (R8.7, R8.8).
- **The Snapshot_Fetcher's `--check` mode exits non-zero** and names the failing country when the
  committed snapshot cannot be parsed or lacks a required `zip` pattern (R7.4); this is a process
  exit code, not a thrown JS error inside `packages/core`.
- **Zod parse failures** on `StructureChunk` and any entity remain `ZodError`, unwrapped, consistent
  with `domain-core`'s design.

## Testing Strategy

### Unit and example tests

- `transforms/table.test.ts`: exact membership of `TRANSFORMS` against R2.1's list, each at version
  1; `nfc@1`, `whitespace.collapse@1`, `case.upper@1` byte-identical to v1 behaviour (R2.2);
  `transformChain` returns ordered members for a chain id and `[]` for a non-chain, non-entry id
  (R2.5); `getTransform` resolves a chain id only at version 2 and returns `undefined` for a member
  outside the table or at the wrong version (R2.6).
- `transforms/postcode-format.test.ts`: one unit test per rule in R5 (CEPT-prefix strip, BR, NL,
  GB) plus the unchanged-on-no-match case (R5.5).
- `transforms/country-alias.test.ts`: one unit test per `ALIAS_TABLE` entry asserting its alpha-2
  target (R6.4), plus alpha-2/alpha-3/chromium-name cases and the identity case for non-alias text
  (R6.1, R6.3).
- `structuring/country.test.ts`: fixture-driven (`fixtures/structuring/country/*.jsonl`), asserting
  the expected `Ctry` and provenance kind per fixture (R12.3), including the mapped-field,
  last-lines, postcode-shape, subdivision-exclusion (R8.3), conflict (R8.7, R8.12) and no-signal
  (R8.8) cases, and the two named examples `P.R. CHINA → CN` (R8.10) and a bare German postcode
  shape `→ DE` (R8.11).
- `scripts/fetch-chromium-i18n.test.ts` (or a `--check` invocation inside CI): confirms `--check`
  passes against the committed snapshot and fails with a non-zero exit naming the country when a
  required `zip` pattern is removed in a throwaway copy (R7.2-R7.4).
- `apps/server/test/integration/structuring.test.ts`: runs the moved job against an uploaded CSV
  fixture, asserts every stored Proposal's fields pass `buildProposal`, and that re-running the same
  chunk inserts no duplicate rows (R13.4, R13.5).

### Property tests

Library: **fast-check** (pinned at 4.10.2), run under **vitest**. Each of the six properties maps
to exactly one fast-check test, named with its property id. Each test is tagged with a comment:
**Feature: structuring-core, Property N: <property text>**.

| Property | Test file | numRuns | Test name contains |
|---|---|---|---|
| P-STR-1 | `structuring/pipeline.property.test.ts` | ≥ 1,000 | `P-STR-1` |
| P-STR-2 | `structuring/pipeline.property.test.ts` | ≥ 1,000 | `P-STR-2` |
| P-STR-3 | `structuring/pipeline.property.test.ts` | ≥ 500 | `P-STR-3` |
| P-STR-4 | `transforms/iso9-cyrillic.property.test.ts` | ≥ 500 | `P-STR-4` |
| P-STR-5 | `structuring/pipeline.property.test.ts` | ≥ 500 | `P-STR-5` |
| P-STR-6 | `transforms/latin-ascii.property.test.ts` | ≥ 500 | `P-STR-6` |

#### Domain arbitraries

No property test uses a bare `fc.string()`. Shared arbitraries live alongside the existing
`packages/core/test/arbitraries.ts` (extended, not replaced):

- **`multiScriptLine`**: strings mixing Latin, accented Latin (`\u00C0-\u00FF`, `\u0100-\u017F`),
  Cyrillic (`\u0400-\u04FF`, including the ISO 9 target alphabets), CJK (`\u4E00-\u9FFF`),
  Devanagari (`\u0900-\u097F`) and Arabic (`\u0600-\u06FF`) characters; whitespace runs of 1, 2 and
  3-or-more mixing space, tab and NBSP; both NFC and NFD forms of the same generated text; lengths
  concentrated at 15/16/17, 34/35/36 and 69/70/71 to straddle `ELEMENT_MAX_LENGTH` boundaries.
- **`multiScript4x35Record`**: four `multiScriptLine` values (the MT free-text address lines),
  composed into `ProposalRecordInput.originalLines`, used by P-STR-1, P-STR-2, P-STR-3 and P-STR-5.
- **`cyrillicWord`** (for P-STR-4): words of the Slavic Cyrillic alphabets and the four historic
  letters in lower, Title and UPPER case, restricted to the reversible cases R3.2 and the
  `iso9-cyrillic.ts` module comment describe (signs not first, not doubled, not the final two
  letters of a two-letter word).
- **`asciiString`** (for P-STR-6): `fc.string({ unit: "binary" })` filtered to the ASCII range, or
  an equivalent printable-ASCII arbitrary.
- **`packCharset`**: drawn from `CHARSET_IDS` (`cbpr-plus`, `sepa-latin`, `swift-x`).
- **`transformTableVersionPair`** (for P-STR-3): the fixed pair `transform-table@2` compared against
  itself (determinism within one version); a second, differing synthetic version is out of scope
  since only `transform-table@2` exists.

#### Planted bugs

Per the steering rule, each property has exactly one planted bug kept as a permanent test named
`<property id> catches planted bug: <bug>`. The test runs the property with `fc.check` against a
deliberately wrong implementation and asserts the property FAILS, printing
`<id>: planted bug caught after N runs; seed=S; counterexample=...`. Counterexample and seed are
filled in when the corresponding task runs the test against the planted bug and records the
library's actual output.

| Property | Planted bug (test name suffix) | Runs to failure | Seed | Counterexample |
|---|---|---|---|---|
| P-STR-1 | candidate value built by concatenating two unrelated spans instead of slicing one | _TBD_ | _TBD_ | _TBD_ |
| P-STR-2 | candidate value sliced to its element's max length instead of flagged | _TBD_ | _TBD_ | _TBD_ |
| P-STR-3 | parser registry iteration order not fixed, so chunked candidates can reorder between runs | _TBD_ | _TBD_ | _TBD_ |
| P-STR-4 | `decodeIso9` restores hard/soft-sign case by position only, ignoring neighbouring letters | _TBD_ | _TBD_ | _TBD_ |
| P-STR-5 | Transliteration_Stage applies only `latin-ascii` to a Cyrillic value, skipping `iso9-cyrillic` first | _TBD_ | _TBD_ | _TBD_ |
| P-STR-6 | `latin-ascii` folds the ASCII apostrophe (`'`) to a typographic quote unconditionally | _TBD_ | _TBD_ | _TBD_ |

The `_TBD_` cells are placeholders: the task that implements each property test records the actual
counterexample and seed from the fast-check run against the planted bug, then restores the correct
implementation, per the steering rule that a property must be shown to catch a bug before it is
trusted.

### Running the suite

`npm run test -w packages/core` and `npm run test -w apps/server` run unit and property tests under
vitest. The validation gate additionally runs `node scripts/fetch-chromium-i18n.ts --check` and
greps the verbose test log for each of the six property ids, matching this design's test-name
convention.

## As-built notes (M2-10)

Review edits by Claude Code after implementing the tasks; where this section and the text above differ, this
section describes the code.

- **Entry point.** The pipeline is `runPipeline(record, ctx)` in `structuring/pipeline.ts`, not `structureRecord`. It
  is `async` because the dataset and LLM ports are (`DatasetPort.lookup`, `LlmPort.label` return promises; M2-11 and
  M2-14 implement them over I/O). It stays pure: the ports are injected, and the defaults are `NO_DATASET` / no LLM.
  `ctx = {pack, charset: CharsetId | null, parsers?, dataset?, llm?}`; the result is
  `{proposal, country, format, transformTable: "transform-table@2", llmCalled}`. The record is
  `{id, originalLines, countryLine?, mtOptionF?}` (`countryLine` is the mapped country field; there is no separate
  `mappedCountryField`).
- **Job file.** `apps/server/src/modules/structuring/structure.job.ts` (exports `structureChunk`, `structureJob`,
  `structuringInput`, `STRUCTURE_COUNTRY_JOB = "structuring.country"`, `STRUCTURE_STEP`).
- **Outcomes** are `proposed | conflict | unknown` (not `none`).
- **Finding severity.** `country.conflict`, `country.unknown` and `charset.no_deterministic_transform` are all `warn`:
  the field is empty and review decides; none of them rejects the file. Messages never carry a value.
- **Line signals as built.** Last two non-empty lines (the mapped line excluded): a whole line in any case; the text
  after the last comma (codes in upper case only); the last whitespace token of the last line (upper case only, and
  not when it directly follows a comma). After a comma, a token that is a `sub_keys`/`sub_names` entry of a country
  whose `fmt` contains `%C, %S` (US, MX, CO, …) is not a signal, so `Los Angeles, CA` and `Atlanta, Georgia` give no
  country (BL-01 7254082292).
- **Postcode shape as built.** Every chromium `zip` pattern (case-sensitive) plus the CEPT forms of
  `postcode-format.ts`; a hit must hold a digit (letter-only patterns such as IE's would match words). Hits many
  countries share are ignored; a subdivision code just before a hit narrows it to countries that have that code; a
  hit unique to one country is dropped when the text it adds around a shorter hit is a subdivision code of that hit's
  countries (Somalia's `AA 12345` over `CA 90001`); a unique hit inside a longer unique hit is part of it (`SW1A` in
  `SW1A 2AA`); the remaining unique hits must all name one country. A bare `10115` therefore gives no country (five
  digits match about 50 countries): the AC 3 "German postcode shape alone" is the CEPT form `D-10115`.
- **Chains** are as designed: `iso9-cyrillic@1>latin-ascii@1` at version 2; `transformRef(members)` builds the
  reference (a single member keeps its own id and version).
- **Arbitraries** live in the property test files (`structuring/pipeline.property.test.ts`,
  `transforms/transliteration.property.test.ts`) and reuse `addressLine` from `packages/core/test/arbitraries.ts`.
  A probe dataset port offers span, single-transform and chain candidates over random substrings, plus corrupted
  ones, so every stage runs. The upload fixture for the integration test is `fixtures/structuring/structuring-upload.csv`.
- **Purity guard.** `packages/core/test/purity.test.ts` skips `src/**/*.test.ts` (not built or shipped), so the
  fixture-driven tests under `src/` may read `fixtures/` from disk.
- **Blank values.** The pipeline relies on the Proposal constructor; see the backlog pass of M2-10 for BL-01
  7183591795.

### Planted bugs as built

Each runs `fc.check` against the planted variant with a fixed seed and asserts the property fails.

| Property | Planted bug | Runs to failure | Seed |
|---|---|---|---|
| P-STR-1 | the first field's value concatenated with the second field's value | 2 | 2010 |
| P-STR-2 | every value cut to its element's maximum length and the `length.exceeded` findings dropped | 9 | 2020 |
| P-STR-3 | a dataset port with hidden state (answers on odd calls only); the planned "registry order" bug cannot change the output because `buildProposal` sorts | 1 | 2030 |
| P-STR-4 | sign case restored by position only (always lower case) | 2 | 2040 |
| P-STR-5 | Latin-ASCII only, without `iso9-cyrillic` and without the charset check | 2 | 2050 |
| P-STR-6 | the ASCII apostrophe folded to U+2019 | 27 | 2060 |

P-STR-1 also records coverage over its 1,000 runs (fields by provenance kind, chains, inferred country, rejections,
charset findings, `length.exceeded`), and asserts each is reached.
