# Design Document

## Overview

Ticket M2-13 (ADR 0007) adds seven per-country line parsers — DE, GB, US, FR, NL, ES, IT — to the structuring pipeline. This spec is a child of `structuring-core` (M2-10): it reuses that spec's `Parser` interface (`packages/core/src/structuring/parsers/types.ts`), `Parser_Registry`, pipeline and `buildProposal` unchanged. The only new code lives under `packages/core/src/structuring/parsers/europe-us/`, registered in that folder's own `index.ts`; no other file under `packages/core/src/structuring/` changes (R2.4).

Every parser is pure and total: given a `ParserInput` it returns `Candidate[]`, never throwing, never performing I/O. Every candidate is `span` (an exact NFC slice of `input.text`) or `transform` (`postcode-format.<cc>@1` replayed over a source span). Parsers never emit `Ctry` — country is `structuring-core`'s concern. An element the parser cannot settle to exactly one value is left out of the result, not guessed (R5, P-PAR-6).

Out of scope: JP, IN, CN, SG, HK, AE, BR (M2-12); dataset lookups (M2-11); the LLM fallback (M2-14); expanding abbreviations or correcting spelling.

## Architecture

```mermaid
flowchart TB
    subgraph "packages/core/src/structuring/parsers/europe-us"
        common["common.ts\n(line views, option-F stripping, segment/token spans,\nexcluded-line rules, trailing-country strip,\ncandidate builder, settle-or-nothing collector)"]
        de["de.ts"]
        gb["gb.ts"]
        us["us.ts"]
        fr["fr.ts"]
        nl["nl.ts"]
        es["es.ts"]
        it["it.ts"]
        index["index.ts\n(EUROPE_US_PARSERS = [de, gb, us, fr, nl, es, it])"]
    end
    types["parsers/types.ts\n(Parser, ParserInput — unedited)"]
    registry["parsers/registry.ts\n(unedited, imports index.ts)"]
    postcodeFmt["transforms/postcode-format.ts\n(postcodeFormatter(cc) — unedited)"]
    proposal["proposal.ts\n(Candidate, buildProposal — unedited)"]

    de --> common
    gb --> common
    us --> common
    fr --> common
    nl --> common
    es --> common
    it --> common
    index --> de
    index --> gb
    index --> us
    index --> fr
    index --> nl
    index --> es
    index --> it
    common --> types
    common --> postcodeFmt
    common --> proposal
    registry --> index
```

### Module layout

```
packages/core/
  src/structuring/parsers/europe-us/
    common.ts
    de.ts
    gb.ts
    us.ts
    fr.ts
    nl.ts
    es.ts
    it.ts
    index.ts                        # EUROPE_US_PARSERS, order DE, GB, US, FR, NL, ES, IT
    fixtures.test.ts                # reads Country_Fixtures, writes the Fixture_Report
    parsers.property.test.ts        # P-PAR-1..6, one fast-check test per property per parser
    examples.test.ts                # named AC examples (R7-R13 WHEN/IF cases)
fixtures/structuring/parsers/
  de.jsonl
  gb.jsonl
  us.jsonl
  fr.jsonl
  nl.jsonl
  es.jsonl
  it.jsonl
```

No file outside this list and `docs/kiro-usage.md` changes for this ticket.

## Components and Interfaces

### `common.ts`

```typescript
export interface LineView {
  readonly index: number;
  readonly text: string;       // NFC, untrimmed
  readonly start: number;      // offset into input.text
  readonly excluded: boolean;  // Excluded_Line (R4.1)
}

export function lineViews(input: ParserInput): readonly LineView[];
// Builds one LineView per input.lines entry. Marks excluded: input.countryLine; a whole line that
// resolves (trim, case-insensitive) through `country-alias` to input.country or any alpha-2/alpha-3/
// alias; a line starting with "/"; a line matching /^\s*c\/o\b/i; and, when input.mtOptionF, a line
// starting with "1/" or a digit 4-8 followed by "/".

export function optionFContent(line: LineView): string | null;
// For input.mtOptionF: a "2/" line returns the text after "2/"; a "3/CC/" line returns the text
// after the second "/". Returns null for a line that is not a 2/ or 3/ option-F line. The returned
// text's offset is derived from line.start plus the stripped prefix's length, so spans built from it
// still index input.text directly.

export interface Segment {
  readonly text: string;   // trimmed, comma and surrounding whitespace excluded
  readonly start: number;  // offset into input.text of segment.text[0]
}

export function segments(line: LineView, textOverride?: { text: string; start: number }): readonly Segment[];
// Splits line.text (or textOverride, for option-F content) on "," into Segments with leading/
// trailing whitespace trimmed out of the span.

export function tokenSpan(text: string, start: number, matchStart: number, matchEnd: number):
  { value: string; start: number; end: number };
// A token's span never includes the whitespace or comma used to find it; start/end are offsets into
// input.text.

export function stripTrailingCountry(segmentText: string, start: number, country: string):
  { text: string; start: number };
// When segmentText ends with a token (or two-token phrase, e.g. "P.R. CHINA" style) that
// `country-alias` maps to `country`, returns the segment with that token's span removed and
// trailing whitespace trimmed; otherwise returns segmentText/start unchanged (R4.4).

export interface RawCandidate {
  readonly element: Element;
  readonly value: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;        // the span [sourceStart, sourceEnd) in input.text
  readonly transform?: { id: string; version: 1 };  // postcode-format.<cc>@1, source = [sourceStart, sourceEnd)
}

export function toCandidate(input: ParserInput, raw: RawCandidate): Candidate;
// Builds a `span` Candidate (provenance.kind "span", source = raw span, value = that exact slice)
// when raw.transform is absent, asserting input.text.slice(sourceStart, sourceEnd) === raw.value.
// Builds a `transform` Candidate (provenance.kind "transform", transform = raw.transform, source =
// raw span) when present, asserting postcodeFormatter(cc)(input.text.slice(sourceStart, sourceEnd))
// === raw.value. Never constructs any other provenance kind.

export function postcodeCandidate(input: ParserInput, cc: string, sourceStart: number, sourceEnd: number):
  RawCandidate | null;
// Reads the written text at [sourceStart, sourceEnd). If it already satisfies the chromium zip
// pattern for cc (via zipPattern(cc)), returns a span RawCandidate with that text. Otherwise runs
// postcodeFormatter(cc); if the result differs and satisfies zipPattern(cc), returns a transform
// RawCandidate whose value is the formatted text. Otherwise returns null (R3.2-R3.4).

export function settleOrNothing<T extends { element: Element }>(candidates: readonly T[]): readonly T[];
// Groups by element. An element with exactly one distinct {value, sourceStart, sourceEnd} across the
// group keeps that one candidate; an element with zero or 2+ distinct candidates is dropped entirely
// (R5.4, R5.5, P-PAR-6).

export function noOverlap(raws: readonly RawCandidate[]): readonly RawCandidate[];
// Drops any RawCandidate whose [sourceStart, sourceEnd) intersects another's, keeping neither of the
// colliding pair (R6.3, P-PAR-5). Applied after settleOrNothing so an element that already settled to
// one value is only removed by a genuine cross-element collision.
```

`common.ts` imports only `../types.js`, `../../../transforms/postcode-format.js`, `../../../structuring/chromium.js` (`zipPattern`), `../../../proposal.js` (`Candidate` type) and `../../../elements.js` (`Element` type) — no I/O, no framework (R2.5).

### Parser shape

Each of `de.ts`, `gb.ts`, `us.ts`, `fr.ts`, `nl.ts`, `es.ts`, `it.ts` exports one `Parser`:

```typescript
export const deParser: Parser = {
  id: "parser.de",
  version: 1,
  countries: ["DE"],
  parse(input: ParserInput): readonly Candidate[] {
    const lines = lineViews(input).filter((l) => !l.excluded);
    // 1. find Anchor candidates (PstCd + TwnNm [+ CtrySubDvsn]) per eligible line/segment
    // 2. settleOrNothing on the Anchor elements; if not exactly one Settled_Anchor, return [] for
    //    PstCd/TwnNm/CtrySubDvsn and also skip street/number (R5.1, R5.2)
    // 3. find street + number candidates only on the Settled_Anchor's own line (before the anchor)
    //    or the nearest eligible line above it
    // 4. find PstBx / Room / Flr / BldgNm candidates per that country's rules
    // 5. settleOrNothing across all collected RawCandidates, then noOverlap, then map to Candidate[]
    return raws.map((r) => toCandidate(input, r));
  },
};
```

`index.ts`:

```typescript
import { deParser } from "./de.js";
import { gbParser } from "./gb.js";
import { usParser } from "./us.js";
import { frParser } from "./fr.js";
import { nlParser } from "./nl.js";
import { esParser } from "./es.js";
import { itParser } from "./it.js";
import type { Parser } from "../types.js";

export const EUROPE_US_PARSERS: readonly Parser[] = Object.freeze([
  deParser, gbParser, usParser, frParser, nlParser, esParser, itParser,
]);
```

## Per-Country Element Mapping

Sources: UPU "Postal addressing systems in member countries" country guides; chromium-i18n `fmt`/`zip`/`sub_keys` per country (from `packages/core/data/chromium-i18n/countries.json`).

### DE — Germany (`fmt` `%A%n%O%n%A%n%Z %C`, `require` `ACZ`, `zip` `\d{5}`)

| Element | Rule | Example | Source |
|---|---|---|---|
| PstCd | 5 digits before the town in a `%Z %C` segment; span if written as 5 digits; `postcode-format.de@1` strips a `D-` CEPT prefix | `10115 Berlin` → `10115`; `D-10115 Berlin` → `10115` (transform) | chromium `zip` `\d{5}`; UPU DE guide |
| TwnNm | rest of the `%Z %C` segment after the postcode | `10115 Berlin` → `Berlin` | chromium `fmt` `%Z %C` |
| StrtNm | text before a trailing building number on a street line | `Wacholderweg 52a` → `Wacholderweg`; `Hauptstr. 5` → `Hauptstr.` | UPU DE guide (`%A` = Straße Hausnummer) |
| BldgNb | trailing number with letter suffix, range, or spaced letter | `52a`, `3-5`, `12 a` | UPU DE guide |
| PstBx | identifier after `Postfach` | `Postfach 12 34 56` → `12 34 56` | UPU DE guide |

`Packstation`, `Postfiliale`, `Postlagernd` lines contribute no `StrtNm`/`BldgNb` (left for review); the postcode/town anchor is unaffected if present elsewhere.

### GB — United Kingdom (`fmt` `%A%n%O%n%A%n%C%n%Z`, `require` `ACZ`, `upper` `CZ`, `zip` per chromium incl. `GIR ?0AA` and `BFPO ?\d{1,4}`)

| Element | Rule | Example | Source |
|---|---|---|---|
| PstCd | postcode at end of a line or alone on a line, any of the 6 shapes, `GIR 0AA`, or `BFPO n`; span if upper case with the written space; `postcode-format.gb@1` otherwise | `SW1A 1AA`, `sw1a1aa` → `SW1A 1AA` (transform) | chromium `zip` |
| TwnNm | post town: text before the postcode on the same line, else the nearest eligible line above, excluding a county line/segment | `London` in `London` / `SW1A 1AA` | chromium `fmt` `%C%n%Z`; UPU GB guide |
| CtrySubDvsn | a line/segment matching the closed county list below | `Kent` | UPU GB guide (postal county, optional) |
| StrtNm, BldgNb | number before street | `10 Downing Street` → `BldgNb` `10`, `StrtNm` `Downing Street` | UPU GB guide |
| StrtNm (no number) | line's last word is a closed street-type word and no leading number | `The Strand` → `StrtNm` `The Strand` | UPU GB guide |
| Room | `Flat <n>` | `Flat 3` → `3` | UPU GB guide |
| BldgNm | number-less line/segment ending in a closed building word | `Rose Cottage` → `BldgNm` `Rose Cottage` | UPU GB guide |

Closed county list (`COUNTY_WORDS`, case-insensitive exact line/segment match): `Kent`, `Surrey`, `Essex`, `Devon`, `Hampshire`, `Yorkshire`, `Lancashire`, `Cheshire`, `Norfolk`, `Suffolk`, `Berkshire`, `Buckinghamshire`, `Cambridgeshire`, `Cornwall`, `Cumbria`, `Derbyshire`, `Dorset`, `Durham`, `Gloucestershire`, `Hertfordshire`, `Leicestershire`, `Lincolnshire`, `Northamptonshire`, `Northumberland`, `Nottinghamshire`, `Oxfordshire`, `Shropshire`, `Somerset`, `Staffordshire`, `Warwickshire`, `Wiltshire`, `Worcestershire`.

Closed street-type list (`STREET_TYPE_WORDS`, last word, case-insensitive): `Street`, `Road`, `Avenue`, `Lane`, `Close`, `Drive`, `Way`, `Place`, `Gardens`, `Grove`, `Crescent`, `Court`, `Terrace`, `Square`, `Walk`, `Mews`, `Hill`, `Row`, `Rise`.

Closed building-word list (`BUILDING_WORDS`, last word, case-insensitive): `House`, `Court`, `Cottage`, `Building`, `Mansions`, `Lodge`, `Tower`, `Chambers`, `Hall`, `Farm`, `Mill`.

### US — United States (`fmt` `%A%n%O%n%A%n%C, %S %Z`, `require` `ACSZ`, `upper` `CS`, `zip` `(\d{5})(?:[ \-](\d{4}))?`, `sub_keys` states incl. `AA/AE/AP`)

| Element | Rule | Example | Source |
|---|---|---|---|
| TwnNm | text before the comma in `City, ST 12345` (or before the state token in `City ST 12345`) | `City` | chromium `fmt` `%C, %S %Z` |
| CtrySubDvsn | 2-letter token matching a chromium US `sub_keys` entry, upper case as written | `ST` | chromium `sub_keys` |
| PstCd | `\d{5}` or `\d{5}-\d{4}`/`\d{5} \d{4}`, span; alone on the following line also accepted | `12345`, `12345-6789` | chromium `zip` |
| StrtNm, BldgNb | number before street | `123 Main St` → `123` / `Main St` | UPU US guide |
| Room | unit after the street (`Suite`, `Ste`, `Apt`, `Unit`, `#`) | `Suite 200` → `200` | UPU US guide |
| PstBx | identifier after `PO Box`/`P.O. Box` | `PO Box 123` → `123` | UPU US guide |

A state token not in `sub_keys` (upper case) yields no `CtrySubDvsn` and no Anchor from that line (R9.2).

### FR — France (`fmt` `%O%n%N%n%A%n%Z %C`, `require` `ACZ`, `upper` `CX`, `zip` `\d{2} ?\d{3}`)

| Element | Rule | Example | Source |
|---|---|---|---|
| PstCd | 5 digits (together or as two groups `75 008`) before the town; `postcode-format.fr@1` strips `F-` | `75008 Paris` → `75008`; `F-75008` → `75008` (transform) | chromium `zip` |
| TwnNm | whole distribution line as written, including a `CEDEX` code | `PARIS CEDEX 08` → `PARIS CEDEX 08` | UPU FR guide (CEDEX is part of the distribution office) |
| StrtNm, BldgNb | number (optionally `bis`/`ter`, or comma before `rue`) then street | `12 rue de la Paix`, `12 bis rue de la Paix`, `12, rue de la Paix` | UPU FR guide |
| PstBx | identifier after `BP`/`B.P.` | `BP 123` → `123` | UPU FR guide |

### NL — Netherlands (`fmt` `%O%n%N%n%A%n%Z %C`, `require` `ACZ`, `zip` `[1-9]\d{3} ?(?:[A-RT-Z][A-Z]|S[BCE-RT-Z])`)

| Element | Rule | Example | Source |
|---|---|---|---|
| PstCd | `1234 AB` as written (span); `1234AB`/`1234 ab`/`NL-1012 AB` via `postcode-format.nl@1` | `1012 AB` → span; `1012AB` → `1012 AB` (transform) | chromium `zip` |
| TwnNm | text after the postcode on the `%Z %C` line | `Amsterdam` | chromium `fmt` |
| StrtNm, BldgNb | street then number, suffixes `-A`, ` hs`, `A`, `-II` | `Keizersgracht 123`, `123-A`, `123 hs` | UPU NL guide |
| PstBx | identifier after `Postbus` | `Postbus 1234` → `1234` | UPU NL guide |

### ES — Spain (`fmt` `%N%n%O%n%A%n%Z %C %S`, `require` `ACSZ`, `upper` `CS`, `zip` `\d{5}`)

| Element | Rule | Example | Source |
|---|---|---|---|
| PstCd | 5 digits before the town; `postcode-format.es@1` strips `E-` | `28013 Madrid` → `28013`; `E-28013` → `28013` (transform) | chromium `zip` |
| TwnNm | text between the postcode and an optional parenthesised province | `28013 Madrid (Madrid)` → `Madrid` | chromium `fmt` `%Z %C %S` |
| CtrySubDvsn | text inside the parentheses, parentheses excluded; absent when there are none | `(Madrid)` → `Madrid` | UPU ES guide |
| StrtNm, BldgNb, Flr, Room | `Calle Mayor, 5, 3º B` → street, number, floor, door; `C/ Mayor 5` keeps `C/ Mayor`; `s/n` gives no BldgNb | `Calle Mayor` / `5` / `3º` / `B` | UPU ES guide |
| PstBx | identifier after `Apartado`, `Apartado de Correos`, `Apdo.` | `Apartado 123` → `123` | UPU ES guide |

### IT — Italy (`fmt` `%N%n%O%n%A%n%Z %C %S`, `require` `ACSZ`, `upper` `CS`, `zip` `\d{5}`, `sub_keys` provinces)

| Element | Rule | Example | Source |
|---|---|---|---|
| PstCd | 5 digits before the town; `postcode-format.it@1` strips `I-` | `00184 ROMA RM` → `00184`; `I-00184` → `00184` (transform) | chromium `zip` |
| TwnNm | text between the postcode and the province token | `ROMA` | chromium `fmt` `%Z %C %S` |
| CtrySubDvsn | 2-letter token (bare or in parentheses) matching a chromium IT province `sub_keys` entry | `RM`, `(RM)` → `RM` | chromium `sub_keys` |
| StrtNm, BldgNb | street (`Via`, `Piazza`, …) then number, including `/A` suffix | `Via del Corso 12`, `Piazza Garibaldi 3/A` | UPU IT guide |
| PstBx | identifier after `Casella Postale`/`C.P.` | `Casella Postale 123` → `123` | UPU IT guide |

## Data Models

No database tables, no `Candidate`/`Proposal`/`Parser` type changes. `RawCandidate` and `LineView`/`Segment` (above) are internal to `common.ts` and not exported from the package's public surface — only `EUROPE_US_PARSERS` (an array of `Parser`) is exported from `index.ts`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system.*

### Property 1: Never invents (P-PAR-1)

FOR ALL records and any of the seven Europe_US_Parsers, THE Europe_US_Parsers SHALL satisfy that every candidate's value is either an exact slice of the NFC input at its provenance's source span (`span`), or equals `postcode-format.<cc>@1` applied to that source span (`transform`) — and no candidate has any other provenance kind.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 2: Never truncates (P-PAR-2)

FOR ALL records, including a generated street or town value longer than its element's maximum length in `iso20022-addresses.md`, THE Europe_US_Parsers SHALL satisfy that every emitted value is the full matched text — no characters removed — and every span starts and ends on a token boundary of its source line.

**Validates: Requirements 6.1, 6.2**

### Property 3: Determinism (P-PAR-3)

FOR ALL records, THE Europe_US_Parsers SHALL satisfy that calling `parse` twice on the same `ParserInput`, and once more on a structurally cloned copy of it, produces candidate arrays that serialise to identical JSON (any internal ordering normalised by element then source start before comparison).

**Validates: Requirements 5.4, 5.5, 15.1**

### Property 4: Robustness (P-PAR-4)

FOR ALL 4-by-35 inputs built from arbitrary Unicode text, whitespace runs, NBSP, tabs and both NFC and NFD forms, THE Europe_US_Parsers SHALL satisfy that `parse` returns an array without throwing, within 50 ms.

**Validates: Requirements 16.1**

### Property 5: No input character assigned to two elements (P-PAR-5)

FOR ALL records, THE Europe_US_Parsers SHALL satisfy that the source spans of any two distinct candidates in the returned array never overlap.

**Validates: Requirements 6.3**

### Property 6: Unsettled elements are not emitted (P-PAR-6)

FOR ALL records, THE Europe_US_Parsers SHALL satisfy that the returned array contains at most one candidate per element, and that an input constructed to contain two distinct postcode-plus-town anchors yields no `PstCd`, `TwnNm` or `CtrySubDvsn` candidate, and that removing the only postcode token from an otherwise-settled input yields no `PstCd` candidate.

**Validates: Requirements 5.1, 5.2, 5.4, 5.5**

### Reflection on property coverage

The six properties above are the ticket's own P-PAR-1 through P-PAR-6, applied uniformly to all seven parsers (R15.1). The per-country mapping rules (R7-R13) are concrete input/output examples rather than universal properties over generated values, and are covered by the Example_Suite and the Fixture_Test instead, as recorded in the Testing Strategy below. The excluded-line and segment rules (R4) and the anchor/settle rules (R5.3) are deterministic case selection inside `common.ts`, covered by unit tests on `common.ts`'s exported helpers plus the properties' use of them.

## Error Handling

- **A parser never throws.** `parse` is pure and total: any `ParserInput`, including empty lines, lines with no recognisable content, or malformed option-F text, returns `[]` or a partial candidate array, never an exception (P-PAR-4).
- **An ambiguous element is dropped, not guessed.** `settleOrNothing` removes an element with zero or multiple distinct candidates instead of picking one (R5.4, R5.5, P-PAR-6); this is a normal return path, not an error.
- **An overlapping pair is dropped, not merged.** `noOverlap` removes both colliding `RawCandidate`s (P-PAR-5); this can only be reached after a parser bug, since a correct parser never proposes two candidates over the same characters, but the guard is unconditional.
- **A postcode that satisfies no rule produces no `PstCd`.** `postcodeCandidate` returns `null` rather than emitting an unverified value (R3.4); the caller treats `null` as "no candidate from this line," not a failure.
- **Over-length values are never trimmed inside a parser.** `toCandidate` passes the full matched text to the `Candidate`; `buildProposal` (unedited, `structuring-core`) raises `length.exceeded` (R6.1).
- **A `Zod` or type-level contract violation in `ParserInput`** (e.g. non-array `lines`) is not a runtime check this ticket adds, matching the Parser_Interface's existing contract from `structuring-core`.

## Testing Strategy

### Unit and example tests

- `common.ts` helpers get direct unit tests (co-located or in `examples.test.ts`): `lineViews` excluded-line classification (country line, resolved-country line, account line, `C/O` line, option-F `1/`/`4/`-`8/` lines); `optionFContent` on `2/` and `3/CC/` lines; `segments` comma-splitting and trim boundaries; `stripTrailingCountry`; `postcodeCandidate`'s three branches (as-written, transformed, neither); `settleOrNothing` and `noOverlap`.
- `examples.test.ts`: one test per named WHEN/IF example in R7-R13 (the ticket's AC 4 and AC 5 examples: `WACHOLDERWEG 52A / D-10115 BERLIN`, `DE-10115` left empty, `HAUPTSTR. 5` keeping the abbreviation, a GB `GIR 0AA` fixture, a GB BFPO fixture, and one example per other country's rules table row), each asserting the exact candidate set.
- `fixtures.test.ts`: reads `fixtures/structuring/parsers/<cc>.jsonl` for each country (≥ 15 fixtures, ≥ 3 left-empty per country, R14.1-R14.3), asserts each fixture's exact expected fields (R14.4), and writes the Fixture_Report to `path.join(os.tmpdir(), "parsers-europe-us.json")` with `{ [cc]: { n, passed, leftEmpty } }` (R14.5).

### Property tests

Library: **fast-check** (pinned at 4.10.2), run under **vitest**, in `parsers.property.test.ts`. Each property is run once per parser (7 parsers × 6 properties = 42 test cases), each test name containing both the parser's country code and the property id, e.g. `"DE P-PAR-1 never invents"`.

| Property | numRuns (per parser) | Test name contains |
|---|---|---|
| P-PAR-1 | ≥ 1,000 | `P-PAR-1` |
| P-PAR-2 | ≥ 1,000 | `P-PAR-2` |
| P-PAR-3 | ≥ 300 | `P-PAR-3` |
| P-PAR-4 | ≥ 300 | `P-PAR-4` |
| P-PAR-5 | ≥ 300 | `P-PAR-5` |
| P-PAR-6 | ≥ 300 | `P-PAR-6` |

#### Domain arbitraries (per steering, extending `packages/core/test/arbitraries.ts`)

- **`streetName(cc)`**: closed per-country vocabularies of street-type words and sample names (`Wacholderweg`, `Hauptstr.`, `Downing Street`, `Main St`, `rue de la Paix`, `Keizersgracht`, `Calle Mayor`, `Via del Corso`, …), composed with the country's number/suffix grammar (`buildingNumber(cc)`: `52a`, `3-5`, `12 a`, `12 bis`, `123-A`, `3/A`, `5, 3º B`).
- **`townName(cc)`**: closed per-country sample town lists plus generated Latin-with-diacritics variants, lengths concentrated at 34/35/36.
- **`postcode(cc)`**: generated directly from the country's chromium `zip` pattern (digit/letter classes per position), in both the accepted-as-written and the CEPT-prefixed/misformatted form that `postcode-format.<cc>` normalises.
- **`poBox(cc)`**, **`unit(cc)`**: keyword plus a generated identifier (digits, letters, `#`).
- **`partyLine`**: a fictional person or company name, used to build account/`C/O`/excluded lines.
- **`countryLine(cc)`**: the country's own name, alpha-2, alpha-3, or a closed alias, in upper/lower/mixed case.
- **`optionFLines`**: MT101 option F `1/`, `2/`, `3/CC/`, `4/`-`8/` lines wrapping generated content.
- **`whitespaceRun`**: 1, 2 and 3-or-more runs mixing space, tab and NBSP, per steering.
- **`fourLineRecord(cc)`**: composes the above into the four MT free-text lines (`originalLines`), in both NFC and NFD, covering lengths 34/35/36 and 69/70/71 for street/town values.
- **`anyUnicodeLine`** (P-PAR-4 only): `fc.string({ unit: "binary" })`-based arbitrary spanning arbitrary Unicode, the one permitted bare-`fc.string()` use, per R15.2.
- **`twoAnchorRecord(cc)`** (P-PAR-6): a `fourLineRecord(cc)` variant with two distinct postcode-plus-town pairs inserted on different lines, and a variant with the only postcode token deleted.

#### Planted bugs

Per steering, each property keeps a permanent test named `<property id> catches planted bug: <bug>`, asserting `fc.check` against a deliberately wrong implementation fails, with the actual counterexample and seed recorded once the task runs.

| Property | Planted bug (as built) | Runs to failure | Seed | Counterexample |
|---|---|---|---|---|
| P-PAR-1 | every candidate's value runs two characters past its span (`input.text.slice(start, end + 2)`) | 1 (all seven parsers) | 2101 | the first messy record: a candidate value no longer equals its span (`span.mismatch`) |
| P-PAR-2 | a `StrtNm` span longer than 35 characters is cut to 35 (value and span end) | 2 (all seven) | 2102 | the first generated street of 36+ characters is emitted as its first 35 |
| P-PAR-3 | the candidate array is reversed on every other call | 1 (all seven) | 2103 | any record with two or more candidates |
| P-PAR-4 | the parser throws on a four-line input | 9 (DE GB US FR NL ES), 6 (IT) | 2104 | the first generated four-line input |
| P-PAR-5 | the `TwnNm` candidate is also emitted as `AdrLine` over the same span | 1 (all seven) | 2105 | any record with a settled town |
| P-PAR-6 | a second `TwnNm` (the first non-empty line) is kept beside the settled one | 1 (DE US FR NL ES IT), 3 (GB) | 2106 | any record with a non-empty line |

Each row is a permanent test named `P-PAR-<n> catches planted bug: <bug> (<CC>)` in `parsers.property.test.ts`, run for each of the seven parsers with `fc.check` (1,000 runs, fixed seed) and asserting `failed`; the runs and seed are printed (`planted <CC> P-PAR-<n> {...}`). Kiro's planned bugs (span concatenated with the next word, `Object.keys` ordering, an unbounded backtracking regex, a street span swallowing an adjacent postcode, `settleOrNothing` keeping the first) were replaced by these wrappers, which plant the same class of fault without editing the parser modules.

### Running the suite

`npm run test -w packages/core` runs `fixtures.test.ts`, `examples.test.ts` and `parsers.property.test.ts` under vitest. The ticket's Validation Gate additionally checks `$TMPDIR/parsers-europe-us.json` is non-empty, runs `tsc -b`, `biome check` over `parsers/europe-us` and the fixtures folder, diffs `packages/core/src/structuring` against `origin/main` to confirm only `parsers/europe-us/` changed, and runs `./scripts/landing-checks.sh --fast`.

## As-built notes (M2-13)

Review edits by Claude Code after implementation; the requirements (R1-R16) are unchanged.

- **Helpers as built.** `common.ts` exposes `addressLines` (the Excluded_Line rules and option F content, one
  `AddressLine` with comma segments per kept line), `splitSegments`, `tokens`, `withoutTrailingCountry`,
  `namesCountry` (a two- or three-letter code counts only in capitals, so `de`/`it`/`es` stay words), `spanOf`,
  `postcodeOf`, `findPoBoxes`, `townSeg`, `parserInputFor` (the pipeline's `ParserInput` for a record, used by tests
  and the fixture report) and a `Collector` that does `settleOrNothing` and `noOverlap` in one `emit()`. The candidate
  is built directly as a `Candidate` (no `RawCandidate` step). `postcode-first.ts` holds the shared anchor engine
  for the `%Z %C` countries (DE, FR, NL, ES, IT) and `streetThenNumber`; GB and US have their own anchor code.
  The parser constants are `DE_PARSER` … `IT_PARSER`, re-exported from `index.ts`.
- **Postcode rule order (R3.2-R3.4).** `postcodeOf` tries `postcode-format.<cc>@1` first and keeps it when it changes
  the text into a form the case-sensitive chromium `zip` accepts; otherwise the span as written when the pattern
  accepts it; otherwise nothing. So `1012AB` → `1012 AB` (transform, R11.2) although the NL pattern also accepts
  `1012AB`, and `DE-10115` gives no `PstCd` (R7.3).
- **US state (R9.2).** A state is an anchor only when written in capitals as a chromium `sub_key`; `Burlington, vt
  05401` settles nothing (fixture `us-11`). US `Fl 12` / `Floor 12` on the street line or its own line → `Flr`
  (USPS Pub. 28 secondary unit designator), next to the `Room` units the ticket names.
- **GB lists as built.** Counties: the former postal counties of England, Wales and Scotland plus the six Northern
  Irish counties (`County …` and `Co …`), 78 entries in `GB_COUNTIES`; a county at the end of the town text
  (`READING BERKSHIRE RG1 2AB`) is split off as well as one on its own line. Street types: `STREET ST ST. ROAD RD
  RD. LANE LN AVENUE AVE DRIVE DR CLOSE WAY GARDENS PLACE CRESCENT TERRACE SQUARE GROVE ROW WALK MEWS HILL PARADE
  GREEN VIEW RISE` (`COURT` is a building word only). The street is searched within two lines above the post
  town; flat and building-name lines are read at most one line above the street, so a party name further up is
  never a building.
- **IT province.** A trailing two-capital token that is not an IT `sub_key` (`24121 BERGAMO XX`) leaves both
  `TwnNm` and `CtrySubDvsn` empty (unsettled) rather than folding the token into the town.
- **ES floor and door.** `3º B`, `2º Izda`, `4º 2ª`, `BAJO`; a floor and door written together without a separator
  (`3ºB`) is not split and both stay empty (fixture `es-14`), so no span ever ends inside a token (P-PAR-2).
- **Tests as built.** `examples.test.ts` (AC 4, AC 5, registry and `runPipeline` wiring, three `common.ts` helper
  tests), `fixtures.test.ts` (114 fixtures, report), `parsers.property.test.ts` (6 properties + 6 planted-bug tests
  per parser = 84 tests). The arbitraries live in the property file: a per-country well-formed generator (street
  lengths 4/8/12/20/34/35/36/69/70/71, towns up to 33, letters without K/F/V plus diacritics so no county or
  country name is spelt by accident) and a messy variant (account, `C/O`, country lines labelled or not, option F
  codes, free `addressLine` lines from `packages/core/test/arbitraries.ts`, whitespace runs with tabs and NBSP,
  upper case, NFD). P-PAR-1 also asserts coverage: over 1,000 messy DE records it saw `StrtNm` 913, `TwnNm` 1,000,
  `PstCd` 508 span + 492 transform.
