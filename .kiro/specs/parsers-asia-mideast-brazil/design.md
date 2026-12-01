# Design Document

## Overview

M2-12 (ADR 0007, ADR 0008) adds the first seven per-country line parsers — Japan, India, China,
Singapore, Hong Kong, the United Arab Emirates and Brazil — to the structuring pipeline M2-10
built. Each parser is a pure function from a record's NFC lines to `Candidate`s whose provenance
is a `span` of the input or, for the Brazilian CEP dash only, the closed-table `transform`
`postcode-format.br@1`. A shared pre-processor strips what is never address text (the labelled
country line, account lines, `C/O` lines, MT101 option F `1/` name lines and a trailing country
token); shared recognisers find PO boxes, floors, rooms, buildings and streets the same way in
every country; a `Builder` enforces that a character range is claimed at most once (P-PAR-5) and
an element is emitted at most once per parser run, so nothing is invented (P-PAR-1) or truncated
(P-PAR-2). A field no rule settles — an ambiguous or missing postcode, a landmark line, text
outside every rule's vocabulary — stays unclaimed and unemitted (P-PAR-6); it goes to review, never
to a guess.

`packages/core/src/structuring/parsers/types.ts`, `parsers/registry.ts` and `pipeline.ts` are
unedited (R2.4); only files under `parsers/asia-mideast-brazil/` and the fixture folder change,
exactly as `structuring-core`'s own module layout reserved for this ticket. `index.ts` is the only
file in this folder that M2-10 created (with an empty registration list); M2-12 edits it to
register `ASIA_MIDEAST_BRAZIL_PARSERS`. M2-12 creates `common.ts` and the seven parser files
(`jp.ts`, `in.ts`, `cn.ts`, `sg.ts`, `hk.ts`, `ae.ts`, `br.ts`). `common.ts` defines `GroupParser`,
`ParseResult`, `CandidateFlag`, `Builder`, `defineParser`, `prepare` and the shared recognisers
`poBox`, `room`, `floor`, `building` and `street` used below, together with the chromium
`zip`-based `uniqueToken` postcode helper. The seven country rule files use it, and `hk.ts`
carries the HK placeholder-postcode finding.

Out of scope, per the ticket and `requirements.md`: Europe and the US (M2-13), dataset lookups
including Japan Post romanisation (M2-11), the LLM fallback (M2-14), element placement per message
version (M2-06), confidence (M2-15) and accuracy claims (M3-07). The pipeline does not yet carry
parser findings or flags to the Proposal (`analyse`'s extra return fields are for M2-15's
validators and are exercised only by this spec's own tests); that gap is a backlog item.

## Architecture

```mermaid
flowchart TB
    subgraph "parsers/asia-mideast-brazil/"
        common["common.ts\n(GroupParser, Builder, prepare,\nshared recognisers — created by M2-12)"]
        jp["jp.ts"]
        inp["in.ts"]
        cn["cn.ts"]
        sg["sg.ts"]
        hk["hk.ts"]
        ae["ae.ts"]
        br["br.ts"]
        index["index.ts\n(ASIA_MIDEAST_BRAZIL_PARSERS)"]
    end
    chromium["structuring/chromium.ts\n(countryFormat, zipPattern — unedited)"]
    alias["transforms/country-alias.ts\n(resolveCountry — unedited)"]
    table["transforms/table.ts\n(postcode-format.br@1 — unedited)"]
    types["parsers/types.ts\n(Parser, ParserInput — unedited)"]
    registry["parsers/registry.ts\n(PARSERS — unedited)"]
    pipeline["pipeline.ts\n(runPipeline — unedited)"]
    proposal["proposal.ts\n(buildProposal — unedited)"]

    jp --> common
    inp --> common
    cn --> common
    sg --> common
    hk --> common
    ae --> common
    br --> common
    common --> chromium
    common --> alias
    index --> jp
    index --> inp
    index --> cn
    index --> sg
    index --> hk
    index --> ae
    index --> br
    registry --> index
    jp -.->|"postcode-format.br@1 only (br.ts)"| table
    pipeline --> registry
    pipeline --> proposal
```

Per-record flow (unchanged pipeline stage order; only step 3 gains behaviour):

```mermaid
sequenceDiagram
    participant Pipe as Structuring_Pipeline
    participant Prep as Pre_Processor
    participant Rules as Country rules (jp.ts etc.)
    participant Rec as Shared_Recognisers
    participant Bld as Builder
    participant Build as Proposal_Builder

    Pipe->>Rules: analyse(ParserInput) via Group_Index
    Rules->>Prep: prepare(input) -> PreparedLine[] with Segments
    Rules->>Bld: new Builder(input, format)
    Rules->>Rules: postcode rule (uniqueToken over zip-shaped tokens)
    Rules->>Rules: country-specific element rules, in a fixed order per country
    Rules->>Rec: poBox / room / floor / building / street over free runs
    Rec->>Bld: span(element, start, end, rule) — rejected if range already claimed
    Rules->>Bld: result() -> {candidates, findings, flags}
    Pipe->>Build: buildProposal(record, pack, candidates, findings)
    Build-->>Pipe: Proposal (rejects anything without span/transform provenance anyway)
```

## Components and Interfaces

### Module layout

```
packages/core/src/structuring/parsers/asia-mideast-brazil/
  common.ts     # new (M2-12): GroupParser, ParseResult, CandidateFlag, Builder, prepare,
                #   defineParser, allSegments, foldKey, nameSet, poBox, room, floor, building,
                #   street, uniqueToken, lastWordRun, group, matches, words, trimRange, sub
  jp.ts         # JP_Parser
  in.ts         # IN_Parser
  cn.ts         # CN_Parser
  sg.ts         # SG_Parser
  hk.ts         # HK_Parser
  ae.ts         # AE_Parser
  br.ts         # BR_Parser
  index.ts      # ASIA_MIDEAST_BRAZIL_PARSERS = [JP_Parser, IN_Parser, CN_Parser, SG_Parser,
                #   HK_Parser, AE_Parser, BR_Parser] (M2-10 file with an empty list; M2-12 edits it)

packages/core/test/structuring/parsers/asia-mideast-brazil/
  jp.property.test.ts, in.property.test.ts, cn.property.test.ts, sg.property.test.ts,
  hk.property.test.ts, ae.property.test.ts, br.property.test.ts   # P-PAR-1..6 per parser
  fixtures.test.ts    # Fixture_Test over all seven Fixture_Sets, writes the Fixture_Report
  arbitraries.ts      # domain arbitraries shared by the seven property files

fixtures/structuring/parsers/
  jp.jsonl, in.jsonl, cn.jsonl, sg.jsonl, hk.jsonl, ae.jsonl, br.jsonl
```

No other file under `packages/core/src/structuring/` changes (R2.4).

### `GroupParser`, `analyse`, findings and flags (`common.ts`, existing)

```typescript
export interface CandidateFlag {
  readonly element: Element;
  readonly rule: string;              // e.g. "jp.postcode", "parser.hk.placeholder_postcode"
  readonly zipMatch?: boolean;        // PstCd only: value tested against format.zip
}

export interface ParseResult {
  readonly candidates: readonly Candidate[];
  readonly findings: readonly Finding[];
  readonly flags: readonly CandidateFlag[];
}

export interface GroupParser extends Parser {
  readonly analyse: (input: ParserInput) => ParseResult;
}
```

Each Country_Parser is built with `defineParser(countryCode, rules)`, which returns a `GroupParser`
whose `id` is `parser.<cc>` (lower case), `version` is `1`, `countries` is `[countryCode]`, whose
`analyse` runs `rules(builder, preparedLines)` only when `input.country === countryCode` (R2.3,
R2.6), and whose `parse` is `(input) => analyse(input).candidates` (R2.6). `rules` is a plain
function `(b: Builder, lines: readonly PreparedLine[]) => void` that calls `b.span`, `b.transform`,
`b.claim` and the shared recognisers; it never touches I/O, a framework or a database module
(R2.7).

### Claim set (`Builder`, existing in `common.ts`)

`Builder.claimed: Array<[start, end]>` holds every range a rule has placed. `b.free(s, e)` is true
only when no claimed range overlaps `[s, e)`; `b.span(element, s, e, rule)` and `b.transform(...)`
both call `b.claim`, which appends the range only if it is free and `s < e`, and both refuse to
emit when `b.has(element)` is already true (R2.8, R3.8). This is exactly the Claim_Set of
`requirements.md`'s glossary. `b.freeRuns(piece)` returns the unclaimed, trimmed sub-pieces of a
piece, so a later rule (e.g. `street`) only ever sees text an earlier rule (e.g. `building`,
`room`) has not already claimed — this is how the shared recognisers and the country rules compose
without re-reading claimed text.

### Shared pre-processing (`prepare`, existing in `common.ts`, R4)

`prepare(input: ParserInput): PreparedLine[]`:
1. Skips the line at `input.countryLine` (R4.2).
2. Under `mtOptionF`, skips lines starting `1/CC/` (name), strips the `2/` and `3/CC/` prefixes
   from lines that carry them and reads the remaining text (R4.5); a line with no recognised
   option-F code when `mtOptionF` is true is read as is.
3. Skips a line matching `ACCOUNT_LINE` (`/^\s*(?:\/|(?:A\/C|ACCT|ACCOUNT)\b)/iu`) or
   `CARE_OF_LINE` (`/^\s*C\s?\/\s?O\b/iu`) (R4.3, R4.4) — no Country_Parser ever assigns a care-of
   line to an address element, because `prepare` never emits a `PreparedLine` for it.
4. Drops a trailing token that `resolveCountry` maps to `input.country`, up to the last three
   whitespace-separated tokens of the line, so `TOKYO, JAPAN` and `… P.R. CHINA` both lose only the
   country name (R4.6).
5. Splits what remains on `,` and `;` into `Segment`s, each with its absolute offset in
   `input.text` (R4.7, R4.8), trimmed of whitespace, commas and semicolons at both ends.

### Shared recognisers (`common.ts`, existing, R5)

- `poBox(b, segs, rule)`: `P.O. Box`, `PO BOX`, `P O Box`, `POB`, `Post Box (No.)` + a number ->
  `PstBx` with the number only (R5.1).
- `floor(b, segs, rule)`: `12/F`, `12F`, `G/F`, `Floor 12`, `12th Floor` -> `Flr` with the
  designator, keyword excluded (R5.2).
- `room(b, segs, rule)`: `Flat`, `Room`, `Rm`, `Unit`, `Office`, `Suite` + a designator -> `Room`
  with the designator only (R5.3).
- `building(b, segs, rule)`: a free run containing Building, Bldg, Tower(s), Centre, Center,
  Plaza, House, Mansion(s), Court, Complex, Apartments, Heights, Residency, Chambers, Arcade,
  Edifício/Edificio/Ed. -> `BldgNm` with the whole run (R5.4).
- `street(b, segs, rule)`: `<number> <name> <suffix>` (suffix list `STREET_SUFFIX`: Road, Rd,
  Street, St, Avenue, Ave, Lane, Drive, Way, Marg, Lu, Jie, and others already in `common.ts`) ->
  `BldgNb` with the number and `StrtNm` with the name and suffix, in either number-first or
  number-last order, or a bare suffixed name with no number (R5.5).
- Every recogniser proposes through `b.span`, so every value is a `span` of `input.text` (R5.6).

### Postcode rule shape shared by every country (`uniqueToken`, existing in `common.ts`)

Every country's single-postcode-token rule (R6.1–6.2, R7.1–7.2, R8.1–8.4 subset, R12.3) is built the
same way: collect every free token matching the country's digit shape with `matches(b, segs, re,
group)`, then call `uniqueToken(b, found)`, which returns the one match when every match's digits
are textually identical, and `null` when the record holds more than one distinct postcode-shaped
token (R6.2, R8.2, R9.2 — "the source does not settle which"). This directly implements "IF the
record has more than one such token THEN SHALL propose no `PstCd`" for JP (6.2), IN (7.2), CN
(8.2) and SG (9.4), and the BR analogue (12.5) built on the 5+3 digit shape instead.

### Per-country element tables

Each table's **Rule id** is the value `analyse` records in the candidate's `CandidateFlag.rule`.
**Source** cites the UPU guide (hand-coded per-country knowledge already in `requirements.md`'s
Acceptance Criteria) and/or the chromium-i18n field read from
`packages/core/data/chromium-i18n/countries.json` (retrieved 2026-11-30, CC-BY 4.0): `fmt`, `lfmt`,
`require`, `zip`, `sub_keys`, `sub_lnames`.

#### Japan (`jp.ts`)

chromium JP: `fmt="〒%Z%n%S%n%A%n%O%n%N"`, `require="ASZ"`, `zip="\d{3}-?\d{4}"`,
`sub_lnames` = Hokkaido … Okinawa (47 prefectures), `sub_keys` = 北海道 … 沖縄県 (kanji).

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `jp.postcode` | one token matching `\d{3}-?\d{4}`, optional leading `〒` | `PstCd` | span | UPU JP guide; chromium `zip` |
| `jp.ward` | Latin word ending `-ku` | `DstrctNm` | span | UPU JP guide (ward/ku) |
| `jp.city` | Latin token ending `-shi`, or followed by `City` | `TwnNm` | span | UPU JP guide |
| `jp.prefecture` | token equal to a `sub_lnames` entry, with/without `-ken`/`-fu`/`-to`/`Prefecture`, macron-folded for comparison | `CtrySubDvsn` | span | chromium `sub_lnames` |
| `jp.prefecture_as_town` | prefecture-named token directly after a ward token, no other city present | `TwnNm` (no `CtrySubDvsn`) | span | requirements R6.6 |
| `jp.town_location` | Latin words directly before the ward token's Segment, or the previous Segment once its leading block number is removed | `TwnLctnNm` | span | requirements R6.8 |
| `jp.postcode_kanji` | same digit rule, kanji-script record | `PstCd` | span | UPU JP guide; chromium `zip` |
| `jp.prefecture_kanji` | run matching a `sub_keys` entry | `CtrySubDvsn` | span | chromium `sub_keys` |
| `jp.city_kanji` | Han run ending `市` | `TwnNm` | span | UPU JP guide |
| `jp.ward_kanji` | Han run ending `区` | `DstrctNm` | span | UPU JP guide |
| `jp.town_location_kanji` | Han run after city/ward up to the first digit or `丁目` | `TwnLctnNm` | span | UPU JP guide |
| (shared) `building`, `floor` | building/floor keyword | `BldgNm`, `Flr` | span | R6.10, Shared_Recognisers |

Latin rules and kanji rules are mutually exclusive per record: when the record's address lines
contain no Latin letters, only the `_kanji` rules run and the Latin rules never match (there is no
Latin text to match); R6.13 is enforced by this absence of Latin romanisation logic, not by a
separate guard — the parser contains no code path that derives a Latin value from kanji input.
Chōme-ban-gō block numbers (`4-3-2`) are never claimed by any rule and so are never emitted and
never become `BldgNb` (R6.9).

Worked example (R6.7, matches `requirements.md` and the ticket verbatim): input
`4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001` ->
`TwnNm` `TOKYO` (span), `DstrctNm` `Bunkyo-ku` (span), `PstCd` `112-0001` (span),
`TwnLctnNm` `Hakusan` (span); `4-3-2` unclaimed.

#### India (`in.ts`)

chromium IN: `fmt="%N%n%O%n%A%n%T%n%F%n%L%n%C %Z%n%S"`, `require="ACSZ"`, `zip="\d{6}"`,
`sub_keys`/`sub_names` = the 36 states and union territories (Andaman and Nicobar Islands …
West Bengal).

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `in.postcode` | one token of six digits bounded by non-digits | `PstCd` | span | UPU IN guide; chromium `zip` |
| `in.merged_postcode` | `MUMBAI 400001` / `Mumbai-400001`: word run directly before the PIN, separated by space or `-` | `TwnNm` + `PstCd` | span | UPU IN guide (merged city+PIN) |
| `in.state` | that word run equals a `sub_keys`/`sub_names` entry | `CtrySubDvsn` (not `TwnNm`) | span | chromium `sub_keys`, `sub_names` |
| `in.town_before_state` | a further piece stands before a state-named piece | `TwnNm` | span | requirements R7.5 |
| `in.landmark_exclusion` | Segment starts `Near`/`Nr.`/`Opp.`/`Opposite`/`Behind`/`Beside`/`Next to` | none (no `StrtNm`) | — | UPU IN guide |
| (shared) `street`, `room` (Flat), `building`, `poBox` | — | `StrtNm`/`BldgNb`, `Room`, `BldgNm`, `PstBx` | span | Shared_Recognisers |

A Landmark_Segment is removed from the pool of Segments street/building rules draw from — it never
reaches `street` or `building` — so it contributes no element (R7.7). When a state-named piece is
the only piece before the PIN, `TwnNm` stays empty, never backfilled from the state name (R7.6).

#### China (`cn.ts`)

chromium CN: `fmt="%Z%n%S%C%D%n%A%n%O%n%N"`, `require="ACSZ"`, `zip="\d{6}"`,
`sub_lnames` = Anhui Sheng … Zhejiang Sheng (33 incl. Hong Kong, Macau, Taiwan),
`sub_keys` = 安徽省 … 浙江省 (kanji).

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `cn.postcode` | one token of six digits bounded by non-digits | `PstCd` | span | UPU CN guide; chromium `zip` |
| `cn.district` | Latin Segment ending `District` or `Qu` | `DstrctNm` | span | UPU CN guide |
| `cn.province` | Latin token equal to a `sub_lnames` entry, with/without `Sheng`/`Province` | `CtrySubDvsn` | span | chromium `sub_lnames` |
| `cn.municipality_bare` | Beijing/Shanghai/Tianjin/Chongqing written bare | `TwnNm` (not `CtrySubDvsn`) | span | UPU CN guide |
| `cn.town` | place-name piece before postcode or after district, unclaimed | `TwnNm` | span | UPU CN guide |
| `cn.postcode_hanzi` / `cn.province_hanzi` / `cn.city_hanzi` / `cn.district_hanzi` | Chinese-script run: `sub_keys` entry, run ending `市`, run ending `区`, digit rule | `CtrySubDvsn` / `TwnNm` / `DstrctNm` / `PstCd` | span | chromium `sub_keys`; UPU CN guide |
| `cn.municipality_hanzi_bare` | run is 北京市/上海市/天津市/重庆市 | `TwnNm` (not `CtrySubDvsn`) | span | UPU CN guide |
| (shared) `street` incl. `No. 88 X Road` / `88 X Road` | — | `BldgNb` + `StrtNm` | span | Shared_Recognisers |

As with JP, Chinese-script input produces only the `_hanzi` rules' candidates; the parser holds no
pinyin transform and so never emits a Latin value for a Chinese-script record (R8.10).

#### Singapore (`sg.ts`)

chromium SG: `fmt="%N%n%O%n%A%nSINGAPORE %Z"`, `require="AZ"`, `zip="\d{6}"`.

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `sg.town_postcode` | `SINGAPORE` followed by a six-digit token | `TwnNm` `SINGAPORE` + `PstCd` | span | chromium `fmt` |
| `sg.postcode_parenthesised` | `S123456` or `S(123456)` | `PstCd` (digits only) | span | UPU SG guide |
| `sg.postcode` | one free six-digit token bounded by non-digits | `PstCd` | span | chromium `zip` |
| `sg.block` | Segment starts `Blk`/`Block` + block number (`123A`) | `BldgNb` + `StrtNm` (rest of Segment) | span | UPU SG guide |
| `sg.unit` | token `#05-12` | `Flr` `05` + `Room` `12` | span | UPU SG guide (HDB unit notation) |
| (shared) `building` | building keyword | `BldgNm` | span | Shared_Recognisers |

`SINGAPORE` with no following postcode leaves `TwnNm` empty (R9.8): `sg.town_postcode` only fires
on the paired pattern, and no other rule proposes `TwnNm` for SG.

#### Hong Kong (`hk.ts`)

chromium HK: `fmt="%S%n%C%n%A%n%O%n%N"`, `require="AS"` (no `Z`: no postcode element required or
possible), `sub_keys` = Kowloon, Hong Kong Island, New Territories.

Closed locality list (18 districts plus the named localities, R10.4):
Central and Western, Wan Chai, Eastern, Southern, Yau Tsim Mong, Sham Shui Po, Kowloon City,
Wong Tai Sin, Kwun Tong, Kwai Tsing, Tsuen Wan, Tuen Mun, Yuen Long, North, Sha Tin, Sai Kung,
Islands, Central, Sheung Wan, Causeway Bay, Tsim Sha Tsui, Mong Kok, Kowloon Bay, Hung Hom,
Quarry Bay, North Point.

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `hk.no_postcode` | any input | — (`PstCd` never proposed) | — | chromium `require` has no `Z` |
| `parser.hk.placeholder_postcode` | record contains `999077` | Finding only, severity `warn`, target `null` | — | UPU HK guide (placeholder postcode) |
| `hk.area` | whole Segment `Kowloon`/`Hong Kong Island`/`New Territories` | `CtrySubDvsn` | span | chromium `sub_keys` |
| `hk.district` | whole Segment equals a closed-list name above | `TwnNm` | span | UPU HK guide |
| (shared) `room`, `floor`, `building`, `street` | — | `Room`, `Flr`, `BldgNm`, `StrtNm` | span | Shared_Recognisers |

#### United Arab Emirates (`ae.ts`)

chromium AE: `fmt="%N%n%O%n%A%n%S"`, `require="AS"` (no `Z`), `sub_lnames` = Abu Dhabi, Sharjah,
Fujairah, Umm Al Quwain, Dubai, Ras al Khaimah, Ajman.

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `ae.no_postcode` | any input | — (`PstCd` never proposed) | — | chromium `require` has no `Z` |
| (shared) `poBox` | `P.O. Box`/`PO Box` + number | `PstBx` | span | Shared_Recognisers |
| `ae.emirate` | whole piece equals a `sub_lnames` entry, or `Emirate of <name>` | `CtrySubDvsn` | span | chromium `sub_lnames` |
| (shared) `room` (office), `floor`, `building`, `street` | — | `Room`, `Flr`, `BldgNm`, `StrtNm` | span | Shared_Recognisers |

`TwnNm` is never proposed for AE: chromium `fmt` has no locality token (`%C`), so no rule exists
for it (R11.5). Worked example (R11.3): `PO BOX 12345 DUBAI` -> `PstBx` `12345` (span), no `PstCd`;
`DUBAI` resolves through `ae.emirate` to `CtrySubDvsn`.

#### Brazil (`br.ts`)

chromium BR: `fmt="%O%n%N%n%A%n%D%n%C-%S%n%Z"`, `require="ASCZ"`, `zip="\d{5}-?\d{3}"`,
`sub_keys` = AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO.

| Rule id | Input pattern | Element | Provenance | Source |
|---|---|---|---|---|
| `br.cep_dashed` | one token matching `\d{5}-\d{3}` | `PstCd` | span | chromium `zip` |
| `br.cep_undashed` | one token matching `\d{8}` (no dash), no dotted form | `PstCd` | **transform** `postcode-format.br@1` | chromium `zip`; transform table |
| `br.cep_dotted_excluded` | token written `01.310-100` (with a dot) | none | — | UPU BR guide |
| `br.city_state` | line `CIDADE - UF` / `CIDADE/UF` / `CIDADE UF`, UF ∈ `sub_keys` | `TwnNm` + `CtrySubDvsn` | span | chromium `fmt` (`%C-%S`), `sub_keys` |
| `br.street` | Segment starts `Rua`/`R.`/`Avenida`/`Av.`/`Alameda`/`Travessa`/`Praça`/`Estrada`/`Rodovia`/`Largo`, ends `, 123` | `StrtNm` (incl. type word) + `BldgNb` | span | UPU BR guide |
| `br.street_no_number` | number is `s/n` | `StrtNm` only (no `BldgNb`) | span | UPU BR guide |
| `br.bairro` | `- Bela Vista` after street number, `Bairro X`, or single-Segment line directly before the city line | `DstrctNm` | span | UPU BR guide |
| `br.room` | Segment has `Apto`/`Sala`/`Conj.` + designator | `Room` | span | UPU BR guide |
| `br.floor` | Segment has `5º andar` | `Flr` | span | UPU BR guide |

Worked examples: CEP transform (R12.3) — `01310100` has no dash, matches `\d{8}`, not dotted ->
`br.cep_undashed` proposes `PstCd` with provenance `transform`, `transform: {id:
"postcode-format.br", version: 1}`, `source` the 8-digit span, and `value` the dash-inserted result
`01310-100` from `postcodeFormatter("BR")` in `transforms/postcode-format.ts` (already in the
table, unedited); `01.310-100` (dotted) matches neither the dashed nor the undashed shape and is
left for review (R12.4).

## Data Models

No database tables, schemas or persisted shapes change. `Candidate`, `Finding`, `Provenance`
(`packages/core/src/proposal.ts`, `provenance.ts`) are unedited. `common.ts`'s `CandidateFlag` and
`ParseResult` (above) are the only new in-memory shapes this ticket adds, and both are transient:
produced by `analyse` for this spec's own tests (fixtures, property tests) and not yet persisted or
carried into the `Proposal` (that wiring is the backlog item `requirements.md`'s introduction
names as out of scope). `Fixture_Record` (`fixtures/structuring/parsers/*.jsonl`, one JSON object
per line) is the one new on-disk shape:

```typescript
interface FixtureRecord {
  readonly id: string;
  readonly note: string;
  readonly country: string;                 // ISO alpha-2: JP, IN, CN, SG, HK, AE or BR
  readonly originalLines: readonly string[];
  readonly mtOptionF?: boolean;
  readonly countryLine?: number;
  readonly expect: Readonly<Record<string, string | { value: string; kind: "transform"; transform: { id: string; version: number } }>>;
  readonly empty: readonly string[];         // element names expected to carry no candidate
  readonly findings?: readonly { ruleId: string; severity: string; target: unknown }[];
}
```

The Fixture_Report (`$TMPDIR/parsers-asia-mideast-brazil.json`) is the one new generated artefact:

```typescript
interface FixtureReport {
  readonly [country: string]: {
    readonly n: number;
    readonly fields: Readonly<Record<string, { readonly matched: number; readonly total: number }>>;
  };
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property below is run once per Country_Parser (seven runs per property, 42 property tests in
total). Domain arbitraries, numRuns, test file layout, tagging and the property-reflection notes
that justify not introducing further properties are in the Testing Strategy section's Property
tests subsection.

### Property 1: Never invent (P-PAR-1)

For all generated `ParserInput`s and each Country_Parser, every candidate that `analyse` returns,
replayed by `buildProposal` against the record, SHALL produce `rejected = []` for that candidate
and a provenance kind in `{span, transform}`.

**Validates: Requirements 3.9**

### Property 2: Never truncate (P-PAR-2)

For all generated `ParserInput`s and each Country_Parser, every candidate's value SHALL equal the
full source slice its provenance names (the exact `text.slice` for `span`, the exact transform
output for `transform`), with no candidate span starting or ending inside a word in a
space-delimited script, and a town/district/street piece up to 4×35 characters SHALL be returned
whole whenever a candidate is emitted for it.

**Validates: Requirements 13.1, 13.2, 13.3**

### Property 3: Determinism (P-PAR-3)

For all generated `ParserInput`s and each Country_Parser, calling `analyse` on the input and on a
structurally cloned copy of it SHALL return identical candidates, findings and flags.

**Validates: Requirements 14.1**

### Property 4: Robustness (P-PAR-4)

For all string arrays of up to 4 lines of 35 characters in any script, including full Unicode,
each Country_Parser's `analyse` SHALL return without throwing, within 50 ms.

**Validates: Requirements 14.2**

### Property 5: Disjoint source ranges (P-PAR-5)

For all generated `ParserInput`s and each Country_Parser, the source ranges (`span`, or
`transform`'s `source`) of the returned candidates SHALL be pairwise disjoint.

**Validates: Requirements 14.3**

### Property 6: Emit nothing unsettled (P-PAR-6)

For all generated `ParserInput`s and each Country_Parser: every emitted candidate's element SHALL
be one of the elements named for that country in Requirements 6-12; the HK and AE parsers SHALL
never emit `PstCd`; a record built entirely from words outside every rule's vocabulary SHALL yield
no candidate; and for a record with a postcode token, removing that token from the input SHALL
remove the `PstCd` candidate.

**Validates: Requirements 14.4, 14.5, 14.6, 14.8**

### Reflection on property coverage

The prework found R2.6, R3.1-R3.3 (provenance kind and value-construction rules) fully subsumed by
the never-invent replay check above (P-PAR-1) — a candidate whose value is not a true slice or
transform output fails the `buildProposal` replay exactly as one with an invalid provenance kind,
so no separate "provenance kind" property is needed. R13.2's word-boundary clause and R13.1's
whole-value clause are one property (P-PAR-2, never truncate), not two, because a value that
starts or ends mid-word is also a value shorter than the matching rule's true token — the same
"never truncate" failure mode. R14.4 ("only the named elements"), R14.5 (HK/AE never `PstCd`,
itself a case of R14.4) and R14.6 ("vocabulary-free input emits nothing") are one property, P-PAR-6
(emit nothing unsettled), with sub-clauses, because all three check the same thing from different
generator shapes: the set of emitted elements is never larger than what the country's rules can
settle. R14.7 (JP kanji records emit no Latin value) is covered by P-PAR-6's first clause applied
to the JP parser together with its own country element table — a Latin element value for a
kanji-only record is, by construction, not one of the elements the JP table lists any `_kanji`
rule as emitting, so no eighth property is introduced. R14.8 is its own clause because it tests a
metamorphic relationship (removing an input token removes an output candidate) that P-PAR-6's
other clauses do not cover.

## Error Handling

- **Over-length values are emitted whole, never truncated** (R3.5, R3.6, R13.1): no rule in any
  `.ts` file ever slices a value to fit `ELEMENT_MAX_LENGTH`; `b.span`/`b.transform` always use the
  full matched/claimed range, and `buildProposal` is the sole place a `length.exceeded` finding is
  raised against a candidate that is too long.
- **Ambiguous tokens are not emitted.** Two or more distinct postcode-shaped tokens (`uniqueToken`
  returning `null`), a state-named piece with nothing before it (IN), a dotted BR CEP, an
  unresolvable chōme-ban-gō block — all leave the target element unclaimed; `Builder.has(element)`
  stays false and no candidate reaches `analyse`'s return (R3.7, R6.2, R7.2, R7.6, R8.2, R9.4,
  R12.4, R12.5).
- **A second candidate for an already-claimed range is rejected at the source**, not by
  `buildProposal`: `Builder.span`/`claim` return `false` and emit nothing when `free()` is false
  (R3.8). This is stronger than relying on `buildProposal`'s `field.conflict` path — it keeps
  parser output already disjoint, which P-PAR-5 then verifies end to end.
- **No I/O, no throw from a malformed record.** `prepare` and every rule operate only on
  `ParserInput`'s already-validated shape (`text`, `lines`, `format`); a record with no Latin and
  no kanji matches to a country's rules (e.g. JP) simply produces no candidates for that record,
  which is a normal, not an error, outcome (R14.2, 50 ms budget, P-PAR-4).
- **A parser never emits a value with provenance `dataset`, `inferred`, `external` or `human`**
  (R3.4): `Builder.span`/`transform` are the only emission paths in `common.ts` and only construct
  `span` and `transform` provenance literals; no rule file calls anything else.
- **The HK placeholder finding is additive, not a rejection.** `999077` still fails to produce a
  `PstCd` candidate (HK never proposes one for any input); the finding `parser.hk.placeholder_postcode`
  (severity `warn`, target `null`) is pushed once per record via `Builder.finding`, which already
  de-duplicates by rule id (R10.2).

## Testing Strategy

### Unit and example tests

- **Fixture_Test** (`fixtures.test.ts`): loads each `fixtures/structuring/parsers/{cc}.jsonl`,
  runs every Fixture_Record's `originalLines` (plus `mtOptionF`/`countryLine` when present) through
  that country's `GroupParser.analyse`, and asserts the produced fields equal `expect` exactly
  (value and, for a `transform` candidate, `{value, kind: "transform", transform}`), that no
  candidate exists for each element in `empty`, and that `findings` equal the Fixture_Record's
  `findings` when given (R16.7). Writes `$TMPDIR/parsers-asia-mideast-brazil.json` with per-field
  exact-match counts and `n` per country and prints it (R16.12); the report makes no accuracy claim
  beyond those counts (R16.13, product steering).
- Dedicated example assertions inside `fixtures.test.ts` for the three named worked cases: the JP
  `4-3-2, Hakusan Bunkyo-ku, TOKYO 112-0001` fixture (R16.8), an HK `999077` fixture (R16.10), an AE
  `PO BOX 12345 DUBAI` fixture (R16.11), and a kanji-only JP fixture with no Latin value (R16.9).
- Fixture files: 15+ Fixture_Records per country, fictional parties only, independent of the M2-24
  generator templates, at least 3 per country with a non-empty `empty` list, and messy MT-style
  records covering all-caps text, a name/account mixed into the lines, `C/O` lines, wrong line
  breaks and a missing country (R16.1–16.4).

### Property tests

Library: **fast-check**, pinned at 4.10.2, run under **vitest**. One fast-check test per property
per country (42 tests total: 6 properties × 7 parsers), named with the property id and the country
code, e.g. `P-PAR-1 JP`. Each test is tagged with a comment:
**Feature: parsers-asia-mideast-brazil, Property N: `<property text>`**.

| Property | numRuns (per parser) | Test file |
|---|---|---|
| P-PAR-1 | ≥ 1,000 | `<cc>.property.test.ts` |
| P-PAR-2 | ≥ 1,000 | `<cc>.property.test.ts` |
| P-PAR-3 | ≥ 300 | `<cc>.property.test.ts` |
| P-PAR-4 | ≥ 300 | `<cc>.property.test.ts` |
| P-PAR-5 | ≥ 300 | `<cc>.property.test.ts` |
| P-PAR-6 | ≥ 300 | `<cc>.property.test.ts` |

#### Domain arbitraries (`arbitraries.ts`, shared across the seven property files)

No bare `fc.string()`. Built on `multiScriptLine`-style generators already introduced in
`structuring-core`'s `packages/core/test/arbitraries.ts` (extended here with this ticket's
country-specific vocabulary), every arbitrary mixes:

- Whitespace runs of 1, 2 and 3-or-more characters, mixing U+0020, tab (`\t`) and NBSP (`\u00A0`).
- Unicode letters from the scripts in scope: CJK (`\u4E00-\u9FFF`, for JP/CN), Devanagari
  (`\u0900-\u097F`, for IN place names in non-English fixtures), Arabic (`\u0600-\u06FF`, for AE
  emirate names), Cyrillic (`\u0400-\u04FF`, for cross-script robustness per P-PAR-4) and Latin with
  diacritics (Brazilian Portuguese: ã, ç, í, ô, …).
- Both NFC and NFD forms of the same generated text.
- Line lengths concentrated at 15/16/17, 34/35/36 and 69/70/71 characters, straddling
  `ELEMENT_MAX_LENGTH` boundaries (16 for `PstCd`/`BldgNb`/`PstBx`, 35 for `TwnNm`/`DstrctNm`/
  `CtrySubDvsn`/`BldgNm`/`TwnLctnNm`, 70 for `StrtNm`/`Flr`/`Room`).
- Per-country vocabulary injected at known positions: the country's real `sub_lnames`/`sub_keys`
  entries from `countryFormat(cc)`, its `zip`-shaped tokens (valid, and deliberately 2+ per record
  for the "no `PstCd`" branch of P-PAR-6), its street-suffix and building-keyword vocabulary, and —
  for HK/AE — the placeholder `999077` and `PO Box` forms.
- `parserInput(cc)`: composes up to four generated lines into a `ParserInput` (`text`, `lines`,
  `country: cc`, `format: countryFormat(cc)`, random `countryLine`/`mtOptionF`), mirroring the MT
  4×35 free-text shape `Parser_Input` describes.
- `vocabFreeRecord(cc)` (for P-PAR-6's "emit nothing" branch): records built only from words
  outside every rule's vocabulary for that country (no digits, no keyword, no `sub_*` entry).

#### Properties, mapped to acceptance criteria

The six properties (P-PAR-1 through P-PAR-6), their full statement, and the requirements each
validates are defined once, in the Correctness Properties section above. The table and
arbitraries below are this section's addition: how each property is run as a fast-check test.

#### Reflection on property coverage

See "Reflection on property coverage" under Correctness Properties above; it is not repeated
here.

#### Planted-bug record (one per property, recorded at implementation time; R15.4)

Each property test's implementing task records here, before the real rule is restored: the
property id, the deliberately wrong one-line change, the counterexample fast-check reports, and
the seed. Representative planted bugs for the implementing tasks to use:

- **P-PAR-1**: change `Builder.span` to push `value: text.slice(start, end) + " "` (an invented
  trailing space) — the replay rejects it as `value.empty`-adjacent or a non-span mismatch, and
  fast-check reports the shortest failing record and its seed.
- **P-PAR-2**: change `br.cep_undashed`'s transform call to slice only the first 7 of the 8 digits
  — P-PAR-2 catches the shortened value immediately.
- **P-PAR-3**: give `Builder.claimed` a `Math.random()`-ordered sort before `freeRuns` reads it —
  P-PAR-3 catches the resulting candidate-order or claim-boundary difference between two runs on
  cloned input.
- **P-PAR-4**: change a shared-recogniser regex's quantifier from bounded (`{0,6}`) to unbounded
  (`*`) in a backtracking-prone alternation — P-PAR-4 catches the timeout on an adversarial
  generated record.
- **P-PAR-5**: change `Builder.claim` to skip the `free(start, end)` check — P-PAR-5 catches the
  resulting overlap between two rules' spans.
- **P-PAR-6**: comment out the `input.country === countryCode` guard in `defineParser` — P-PAR-6's
  clause (a) catches a parser emitting candidates on a record whose country does not match it
  (surfacing as elements outside that country's table when the registry still filters by country
  upstream, so the test calls `analyse` directly to see it) — or, for clause (c), remove the
  vocabulary check from one shared recogniser so it fires on an out-of-vocabulary record.

Each implementing task runs its property test against the planted bug first, confirms the failure
(recording the counterexample and seed in the task's PR description per `specs.md`), then restores
the real code and confirms the test passes, before being marked complete.

## As-built notes (M2-12)

Review edits by Claude Code after the gate passed. Kiro wrote this spec from the ticket and the
implementation decisions in the prompt; Claude Code drafted `common.ts` and the parsers from the same
decisions while the spec run was in progress, so Kiro read some of those files mid-write (it says
so above as "existing"). Differences between the spec text and the code as built:

- **Rule ids.** The ids recorded in `CandidateFlag.rule` use dots and hyphens (`jp.ward-city`,
  `jp.town-area`, `jp.kanji-prefecture`, `in.pin`, `in.city`, `in.house-no`, `cn.han-city`,
  `cn.after-district`, `sg.postcode-s`, `sg.block-street`, `hk.district`, `ae.emirate`,
  `br.cep-format`, `br.bairro-dash`, `br.bairro-position`, ...), not the underscore forms in the
  tables. The mapping is the same.
- **JP.** A bare prefecture name counts only as a whole piece (`OSAKA SAMPLE TRADING` is a name),
  so a name line never yields CtrySubDvsn. "Directly after a ward" ignores text outside every
  prepared segment (an MT101 `3/JP/` code, a skipped line). Kanji town-area stops at a digit, a
  kanji numeral followed by 丁目/番, 丁目 itself or a non-CJK character. Kanji and Latin lines of
  one record are each handled by their own rules (a mixed record is not refused).
- **IN.** Added `House No 21` / `H.No. 21` / `Door No 21` -> BldgNb (Indian house numbers; without it
  `House` would read as a building keyword). A state name is not split off a city written with a
  qualifier (`New Delhi`, `South Goa`). A landmark claims from its keyword to the end of its segment.
  The city before a PIN is at most three letter-only words; a piece partly claimed (a landmark) gives
  no city.
- **CN.** A district keyword takes at most three letter words before it, stopping at digits and
  street-type words; `Haidian-qu` is also a district. Macau, Taiwan and Hong Kong are excluded from
  the province lists (they are other countries here).
- **HK.** The locality list writes the generic one-word districts with `District` (`Eastern
  District`, `Southern District`, `North District`, `Islands District`) and adds `Admiralty`,
  `Kwai Chung`, `Tsing Yi`, `Tseung Kwan O`, `Aberdeen`, `Chai Wan`, `Lai Chi Kok`,
  `Cheung Sha Wan`, `San Po Kong`, `Fo Tan`, `Tung Chung` and `Shatin`. An area or a multi-word
  locality also matches at the end of a piece (`TSIM SHA TSUI KOWLOON`, `18 Sample Road North Point`);
  a one-word locality only matches a whole piece, so `Queen's Road Central` stays a street.
  `N.T.` is accepted as the New Territories area.
- **AE.** Emirate spelling variants `Umm Al Qaiwain`, `Umm al-Quwain`, `Ras Al-Khaimah`, `Fujeirah`
  are accepted; an emirate also matches at the end of a piece (`PO BOX 12345 DUBAI`).
- **BR.** `CIDADE, UF` over two comma pieces is accepted; the bairro-by-position rule also takes a
  single piece between the street and the city on one comma-separated line.
- **Shared.** `building` takes the text from the start of a free run to its last building keyword
  (or the whole run when the keyword starts it, `Edifício X`), and skips a keyword followed by a
  street type (`Tower Road`), so a street after a building name stays free for the street rule.
  `parserInput(country, lines, opts)` in `common.ts` builds a `ParserInput` the way the pipeline does
  (tests and evals call parsers directly with it).
- **Tests.** One property file, `parsers.property.test.ts`, runs the six properties for each of the
  seven parsers (42 tests named `P-PAR-<n> <CC>`) instead of seven files plus `arbitraries.ts`; the
  generators live in that file and reuse `word` from `packages/core/test/arbitraries.ts`. P-PAR-4
  warms every rule path before timing (V8 compiles each regex on first use, about 30 ms for a
  parser's first call) and re-measures a call once when it exceeds 50 ms, so a GC pause on a loaded
  machine does not fail it; a rule that is slow is slow on both measurements. Steady-state cost
  measured at 0.02-1.3 ms per record on 2026-12-01.
- **Found by the properties.** A first gate run failed P-PAR-2 once on a random seed; a hunt at
  30,000 runs (P-PAR-1/2) and 10,000 (P-PAR-3..6) per parser found three word-cutting rules, all
  fixed: token boundaries now also exclude combining marks (`\p{M}`), so a value never ends before a
  mark of its own letter (`Room 1203-0J́`); the room keyword must be followed by a separator or a
  digit (`RMA` is not `Room A`), and `Level`/`Floor G` needs a space; the BR `nº` marker needs `º`,
  `°`, `O`, `.` or a space after `N`, and the number needs a space or comma before it (`Rua Augusta
  МN0`). The same hunt then passed all 48 properties.
- **Planted bugs.** Run as wrappers around a real parser in the same file (the code is never edited),
  `fc.check` with 1,000 runs:

  | Property | Parser | Planted bug | Failed after (runs) | Seed |
  |---|---|---|---|---|
  | P-PAR-1 | IN | every value gets an invented trailing `X` | 4 | 1201 |
  | P-PAR-2 | BR | every span shortened by one character | 3 | 1202 |
  | P-PAR-3 | CN | candidate order reversed on every other call | 1 | 1203 |
  | P-PAR-4 | SG | throws on a character outside the BMP | 1 | 1204 |
  | P-PAR-5 | HK | the first candidate's range also given to TwnLctnNm | 1 | 1205 |
  | P-PAR-6 | AE | a five-digit number proposed as PstCd | 1 | 1206 |

- **Outside this folder.** `packages/core/src/structuring/pipeline.test.ts` asserted that both
  group indexes are empty "until M2-12 and M2-13". By the owner's decision (issues #34 and #35) it
  is the single allowed exception to AC 7 for M2-12 and M2-13: both tickets carry the same
  replacement (M2-13 commit a742890), which asserts `PARSERS` equals `ASIA_MIDEAST_BRAZIL_PARSERS`
  followed by `EUROPE_US_PARSERS` and that all three are frozen. No other file outside
  `parsers/asia-mideast-brazil/` changes under `packages/core/src/structuring/`.
- **Not wired yet.** `runPipeline` reads `parse` only, so `analyse`'s findings
  (`parser.hk.placeholder_postcode`) and flags do not reach the Proposal; BL-01 has the entry.
