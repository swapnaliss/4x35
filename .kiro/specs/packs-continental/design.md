# Design Document

This spec is a child of the `rule-packs` spec (`.kiro/specs/rule-packs/`). It reuses that spec's
Pack_Schema, Vocabulary, Evaluator, Pack_Loader, and the properties **P-PACK-1** (named `P6` in the
parent design, "fixture exactness and coverage") and **P-PACK-2** (named `P7`, "exact inheritance").
This document does not redefine those properties; it states how the four Continental_Packs are
checked against them, and the small core/schema additions ticket M2-09 needed that the parent spec
did not anticipate.

## Overview

Ticket M2-09 adds four bank packs — Deutsche Bank, BNP Paribas, ING and ZKB — each
`extends: "cbpr-plus-generic@1.0.0"` and holding only the rules its public material states beyond the
generic pack. The Vocabulary could not express three of the ticket's rules, so this ticket adds one
Check (`building-number-in-street`), two Context fields (`partyBic`, `debtorAgentCountry`) and four
`when` conditions (`partyBic`, `creditorCountry`, `creditorEea`, `debtorAgentEea`) to core and to the
pack schema. Everything else — pack resolution, fixture format, the Wording_Guard, the
Copied_Text_Guard, the date test — is unchanged from the parent spec.

Results are always labelled "checked against `<pack>@<version>`", built from `checkedAgainst(pack)`,
never typed by hand. No wording in any pack or test says that a bank will accept or reject a file.
Swift deferred the removal of unstructured addresses on 27 Aug 2026 and has not set a new date; no
guide date is ever presented as that cutover.

## Architecture

```mermaid
flowchart LR
  subgraph core["packages/core/src/rules"]
    V[Vocabulary] --> BN[building-number-in-street.ts]
    E[evaluate.ts] --> COND[RuleCondition: partyBic, creditorCountry, creditorEea, debtorAgentEea]
    EC[EvaluationContext: partyBic, debtorAgentCountry]
    CC[country-codes.ts: EEA_COUNTRIES]
  end
  subgraph schema["packages/rulepacks/schema.ts"]
    CS[conditionSchema: + partyBic, creditorCountry, creditorEea, debtorAgentEea]
  end
  subgraph packs["packages/rulepacks/packs/<id>/1.0.0.json"]
    DB[deutsche-bank] -->|extends| GEN[cbpr-plus-generic@1.0.0]
    BNP[bnp-paribas] -->|extends| GEN
    ING[ing] -->|extends| GEN
    ZKB[zkb] -->|extends| GEN
  end
  subgraph test["packages/rulepacks/test"]
    BPS[helpers/bank-pack.ts: describeBankPack] --> PF[helpers/pack-fixtures.ts: P-PACK-1]
    BPS --> IH[helpers/inheritance.ts: P-PACK-2]
    DBT[deutsche-bank.test.ts] --> BPS
    BNPT[bnp-paribas.test.ts] --> BPS
    INGT[ing.test.ts] --> BPS
    ZKBT[zkb.test.ts] --> BPS
  end
  core --> schema --> packs --> test
```

No I/O, framework or SDK import appears in `packages/core`. The pack files are data; the Vocabulary
addition is a pure function of the shape every Check already follows (`defineCheck`).

## Components and Interfaces

This ticket touches five existing components from the parent spec and adds no new runtime module.

- **`packages/core/src/rules/vocabulary/building-number-in-street.ts`** (new file): exports
  `holdsBuildingNumber(value, postcode)` and the Check `buildingNumberInStreet`, built with the same
  `defineCheck` factory every other Check in the Vocabulary uses. Registered in
  `packages/core/src/rules/vocabulary/index.ts`'s `CHECK_IDS`.
- **`packages/core/src/rules/evaluate.ts`**: `RuleCondition` gains `partyBic`, `creditorCountry`,
  `creditorEea`, `debtorAgentEea`; `EvaluationContext` gains `partyBic`, `debtorAgentCountry`;
  `applies()` gains the four matching branches; a private `inEea()` helper backs the two EEA
  conditions. No exported function signature changes shape — all additions are optional fields.
- **`packages/core/src/rules/country-codes.ts`**: gains the `EEA_COUNTRIES` constant, re-exported
  from `packages/core/src/rules/index.ts` alongside the existing `ISO_3166_ALPHA2`.
- **`packages/rulepacks/schema.ts`**: `conditionSchema` gains the four matching optional keys.
  `ruleSchema`, `packSchema` and the loader are otherwise unchanged; a Continental_Pack is loaded and
  resolved through the same `loadPack`/`resolvePack` path as every other pack.
- **`packages/rulepacks/packs/{deutsche-bank,bnp-paribas,ing,zkb}/1.0.0.json`** (new data files): each
  conforms to the existing `packSchema` and `ruleSchema`; no schema change was needed beyond Decision
  A.3 to express any of the four packs' rules.
- **`packages/rulepacks/test/helpers/bank-pack.ts`** (new file): exports `describeBankPack(ref)` (M2-08) and `describeBankPackSeverities(ref,
  severities)`, `labelOf(pack)`, `rawPack(ref)` and `datesOnlyAsStated(ref, guideDates)`. It is the
  single place that wires a Continental_Pack to P-PACK-1 (`checkPackFixtures`) and P-PACK-2
  (`checkInheritance`) from the parent spec's helpers, so each per-pack test file only adds its own
  named examples and planted bug.
- **`packages/rulepacks/test/helpers/pack-fixtures.ts`**: `fixtureCaseSchema.context` and
  `caseContext()` gain `partyBic` and `debtorAgentCountry`, passed through unchanged to `evaluate()`.
- **`packages/rulepacks/test/arbitraries.ts`**: the `context` arbitrary gains generators for
  `partyBic` and `debtorAgentCountry`, used by P-PACK-2's `checkInheritance`.

No component outside `packages/core` and `packages/rulepacks` is touched by this ticket, other than
the collateral listed under Fixtures and tests (the MCP golden and the server mapping test, which
read the pack directory and need no code change beyond the new pack files existing).

## Data Models

The pack JSON shape (`FixtureFile`, `ResolvedRule`, `EvaluablePack`) is defined in the parent spec and
is unchanged by this ticket. The models this ticket adds are the three narrow extensions below; all
other fields keep the parent spec's types verbatim.

```ts
// packages/core/src/rules/evaluate.ts — additions only, both optional
interface RuleCondition {
  // ...existing keys: form, serviceLevel, crossBorder, party, currency
  readonly partyBic?: boolean | undefined;
  readonly creditorCountry?: readonly string[] | undefined; // ISO 3166-1 alpha-2
  readonly creditorEea?: boolean | undefined;
  readonly debtorAgentEea?: boolean | undefined;
}

interface EvaluationContext {
  // ...existing keys: form, serviceLevel, debtorCountry, creditorCountry, currency
  readonly partyBic?: boolean | undefined;
  readonly debtorAgentCountry?: string | undefined; // ISO 3166-1 alpha-2
}

// packages/core/src/rules/vocabulary/building-number-in-street.ts
interface BuildingNumberInStreetParams {
  readonly elements?: readonly ("StrtNm" | "AdrLine")[]; // default ["StrtNm", "AdrLine"]
}

// packages/core/src/rules/country-codes.ts
const EEA_COUNTRIES: ReadonlySet<string>; // 27 EU member states + IS, LI, NO
```

The four Continental_Pack JSON files are plain data conforming to the parent spec's `packSchema`;
their Rule tables below are the data model for this ticket's substance. `conditionSchema` in
`packages/rulepacks/schema.ts` gains the same four optional `RuleCondition` keys shown above, each
with the same type and the same "no other new key" (`z.strictObject`) constraint the parent spec's
schema already enforces.

## Decisions

### Decision A: core additions

1. **`building-number-in-street`** (`packages/core/src/rules/vocabulary/building-number-in-street.ts`):
   a Check added to `CHECK_IDS`. It accepts `{ elements?: ("StrtNm" | "AdrLine")[] }`, default
   `["StrtNm", "AdrLine"]`. When `BldgNb` is blank, it scans the listed elements for a
   House_Number_Token — a whitespace- or comma-separated token matching 1 to 4 digits, optionally
   followed by one letter, or by `-`/`/` and 1 to 4 more digits with an optional letter (`52a`,
   `12-14`, `7/2`) — that is not also a token of `PstCd`. A match on `StrtNm` yields one Finding for
   `StrtNm`; a match on an `AdrLine` entry yields one Finding per entry, with `params.line` set to the
   entry's index. A non-blank `BldgNb` or an element with no such token yields no Finding. The
   message key is `rules.check.building_number_in_street`, with its English string added to
   `apps/web/src/i18n/en.json`. An element other than `StrtNm` or `AdrLine` in a Rule's params fails
   pack loading with `pack.params_invalid`, the same code every other Check's param schema uses.

2. **`EvaluationContext` additions** (`packages/core/src/rules/evaluate.ts`): `partyBic?: boolean` —
   whether the Agent_Party being evaluated is identified by a BIC — and `debtorAgentCountry?: string`
   — the ISO 3166-1 alpha-2 country of the debtor's bank. Both are optional and additive; existing
   callers that omit them are unaffected.

3. **`RuleCondition` additions** and the matching **`conditionSchema`** keys
   (`packages/rulepacks/schema.ts`): `partyBic?: boolean`, `creditorCountry?: string[]` (ISO alpha-2,
   min length 1), `creditorEea?: boolean`, `debtorAgentEea?: boolean`. `conditionSchema` is a
   `z.strictObject`, so these four are the only new keys it accepts; any other key still fails
   validation as before.

4. **`EEA_COUNTRIES`** (`packages/core/src/rules/country-codes.ts`), exported from
   `packages/core/src/rules/index.ts`: a `ReadonlySet<string>` of the 27 EU member states plus
   Iceland (`IS`), Liechtenstein (`LI`) and Norway (`NO`) — the definition the BNP Paribas guide
   gives. It is plain data with no I/O.

5. **Unknown-context semantics**: each new condition follows the rule the existing `crossBorder`
   condition already set. `applies()` in `evaluate.ts` treats an unknown Context value as "the
   condition cannot be shown to hold", so the rule does not apply — never a silent default to true or
   false. Concretely: `partyBic` compares directly (`ctx.partyBic !== w.partyBic` fails the
   condition, including when `ctx.partyBic` is `undefined`); `creditorCountry` fails when
   `ctx.creditorCountry` is absent; `creditorEea`/`debtorAgentEea` resolve through `inEea()`, which
   treats a country absent from `ISO_3166_ALPHA2` (including an absent Context field) as neither in
   nor out of the EEA, so both `creditorEea: true` and `creditorEea: false` fail to apply.

### Decision B: pack conventions

Every Continental_Pack:
- Sets `extends` to `"cbpr-plus-generic@1.0.0"`, `charset` to `"cbpr-plus"`, `effective_from` to
  `"not_set"`.
- Contains only Rules it adds or overrides; every inherited CBPR_Generic_Pack Rule it does not
  mention stays in force unchanged (P-PACK-2).
- Writes the `note` of every Rule as one line in our own words: no sentence copied from the source,
  no date, and the Rule's severity word (`reject` or `warn`) together with the reason for it. The
  severity itself follows the source's wording class: `reject` for a requirement the source states as
  mandatory or as not processed; `warn` where the source states that a payment is not rejected on that
  basis, gives a recommendation, says only that rejection is possible, or says the bank fills the data
  itself.
- Cites every Rule's source as `sourceRef: "<source id>#<locator>"`, naming the section of the
  source that states the Rule, resolved by `packs:check` against `sources.json` and an existing
  `docs/evidence/` file.
- Presents no date as the Swift cutover. A date a guide states is recorded only as a `stated_dates`
  entry (`date`, `scope`, `sourceRef`, `status: "predates_deferral"`); `datesOnlyAsStated()`
  (`packages/rulepacks/test/helpers/bank-pack.ts`) asserts both that the date appears nowhere else in
  the pack JSON and that no written-out form of the same day appears outside `stated_dates`.

## Rule tables

Severity is `reject` or `warn`; `sourceRef` locators are given without the `<source id>#` prefix,
which is the pack's single source unless stated. "Own rule" means the pack adds or overrides it;
everything else in the pack is inherited unchanged from `cbpr-plus-generic@1.0.0`.

### Deutsche Bank (`deutsche-bank@1.0.0`)

Source: `deutsche-bank-address-requirements` ("Payment address data requirements" web page, retrieved
2026-11-24). `messageVersions`: `pain.001.001.03`, `pain.001.001.09`, both forms `structured` and
`hybrid`, `adrLineOverflow: true`. `stated_dates`: none — the page's only dates are month-only and
past, so there is nothing to record.

| id | check | params | parties | when | form | severity | sourceRef locator |
|---|---|---|---|---|---|---|---|
| `hybrid-town-country` (override) | `required-elements` | `{elements:[TwnNm,Ctry]}` | debtor, creditor, ultimate_debtor, ultimate_creditor | `form:[hybrid]` | hybrid | reject | `#address-options` |
| `hybrid-max-two-lines` (override) | `max-adrline` | `{max:2}` | same four | `form:[hybrid]` | hybrid | reject | `#address-options` |
| `building-number-element` (add) | `building-number-in-street` | `{}` | same four | — | any | warn | `#address-options` |
| `ultimate-structured-or-hybrid` (add) | `required-elements` | `{elements:[TwnNm,Ctry]}` | ultimate_debtor, ultimate_creditor | `form:[unstructured]` | unstructured | warn | `#requirements` |
| `agent-town-country-without-bic` (add) | `required-elements` | `{elements:[TwnNm,Ctry]}` | debtor_agent, creditor_agent | `partyBic:false` | any | reject | `#data-processing` |

`no-duplication` is left inherited from the CBPR_Generic_Pack (town and country are not repeated in
an `AdrLine`); the pack adds no rule with that id. `#support` is cited in the requirements as the
locator stating that no address validation runs when an Agent_Party carries a BIC — the behaviour
`agent-town-country-without-bic`'s `partyBic:false` condition encodes — and is the sourceRef used by
AC 5/R5.10's narrative, not a separate Rule row.

### BNP Paribas (`bnp-paribas@1.0.0`)

Sources: `bnp-paribas-structured-address` (July 2026 PDF, retrieved 2026-11-24) and
`bnp-paribas-beneficiary-address-countries` (February 2026, 74-country list, retrieved 2026-12-01).
`messageVersions`: `pain.001.001.03`, `pain.001.001.09`, both forms, `adrLineOverflow: true`.

| id | check | params | parties | when | form | severity | sourceRef locator |
|---|---|---|---|---|---|---|---|
| `unstructured-town-country` (add) | `required-elements` | `{elements:[TwnNm,Ctry]}` | debtor, creditor, ultimate_debtor, ultimate_creditor | `form:[unstructured]` | unstructured | reject | `bnp-paribas-structured-address#3` |
| `debtor-address-non-eea-creditor` (add) | `address-required-when` | `{}` | debtor | `creditorEea:false` | any | warn | `bnp-paribas-structured-address#1` |
| `sdd-debtor-address-non-eea-bank` (add) | `address-required-when` | `{}` | debtor | `debtorAgentEea:false` | any | reject | `bnp-paribas-structured-address#1` |
| `beneficiary-address-country` (add) | `address-required-when` | `{}` | creditor | `creditorCountry:` 74 codes | any | reject | `bnp-paribas-beneficiary-address-countries` |

The minimum `TwnNm` + `Ctry` in structured and hybrid form is left inherited from the
CBPR_Generic_Pack. `beneficiary-address-country`'s `note` states that the source list writes Angola
as `AN`, and the pack uses `AO`, the ISO 3166-1 assignment, in `when.creditorCountry`.

`stated_dates`: one entry, `date: "2026-11-15"`, `scope: "Unstructured addresses no longer processed;
structured or semi-structured required (international, RTGS, SCT, SCT Inst, SDD)"`, `sourceRef:
"bnp-paribas-structured-address#3"`, `status: "predates_deferral"` — the July 2026 PDF predates the
27 Aug 2026 Swift deferral.

### ING (`ing@1.0.0`)

Source: `ing-sct-inst-pain001-09` (SEPA Inst pain.001.001.09 format description, August 2025,
retrieved 2026-11-24). `messageVersions`: `pain.001.001.09` only, forms `structured` and `hybrid`,
`adrLineOverflow: true`. `stated_dates`: none — the guideline's only date is month-only.

| id | check | params | parties | when | form | severity | sourceRef locator |
|---|---|---|---|---|---|---|---|
| `max-adrline` (add) | `max-adrline` | `{max:2}` | debtor, creditor, creditor_agent | — | any | reject | `ing-sct-inst-pain001-09#5.58.16` |

### ZKB (`zkb@1.0.0`)

Source: `zkb-structured-addresses-factsheet` (fact sheet 04/25, retrieved 2026-11-24).
`messageVersions`: `pain.001.001.03`, `pain.001.001.09`, `pain.001.001.12`, all three with both
forms, `adrLineOverflow: true` — the fact sheet names no pain.001 version, so all three current ones
are declared.

| id | check | params | parties | when | form | severity | sourceRef locator |
|---|---|---|---|---|---|---|---|
| `unstructured-address` (add) | `required-elements` | `{elements:[TwnNm,Ctry]}` | creditor, ultimate_creditor, ultimate_debtor | `form:[unstructured]` | unstructured | warn | `zkb-structured-addresses-factsheet#1` |

`stated_dates`: one entry, `date: "2026-11-21"`, `scope: "pain.001: unstructured addresses
discontinued; payments with an execution date after 20 Nov 2026 rejected"`, `sourceRef:
"zkb-structured-addresses-factsheet#1.1"`, `status: "predates_deferral"`.

### Recorded source conflicts and trade-offs

These were raised in requirements review and resolved as follows; the resolution is restated here so
a reviewer does not need to re-derive it:

- **ZKB severity.** The fact sheet says an unstructured address "may lead to rejection", not that it
  is always rejected, so `unstructured-address` is `warn`, not `reject`, even though the pack's
  `stated_dates` entry describes a hard discontinuation date. The Rule's severity reflects the
  wording of `#1`; the date is a separate, recorded fact about the source, not a severity driver.
- **BNP SDD.** The direct-debit row of the "when is an address required" table states the debtor
  address is mandatory when the debtor's bank is outside the EEA; this is `sdd-debtor-address-non-eea-bank`,
  `reject`. The general non-EEA-creditor case in the same table is a case where BNP Paribas fills
  the address itself, so it is `warn` (`debtor-address-non-eea-creditor`) — same table, two
  rows, two severities.
- **BNP non-EEA creditor.** `debtor-address-non-eea-creditor` depends on `creditorEea`, a derived
  flag, not on the raw `creditorCountry` list; `beneficiary-address-country` depends on the explicit
  74-country list. The two rules can both fire for the same payment and are independent Findings.
- **Message versions.** Deutsche Bank and BNP Paribas both declare `.03` and `.09`; ING declares only
  `.09` (its guideline is `.09`-specific); ZKB declares `.03`, `.09` and `.12` because its fact sheet
  names no version. No pack declares a version its source does not support or name.
- **DB no-BIC.** Deutsche Bank's `#support` locator states that no address validation runs on an
  Agent_Party once a BIC is present. This is encoded as a condition (`partyBic:false`) on
  `agent-town-country-without-bic`, not as a separate "skip" Rule — an Agent_Party with a BIC simply
  never satisfies the condition, so the Rule does not fire for it, matching AC 5/R5.10 directly.

## Payment context fields for M2-21

`design.md` per R3.8: M2-21 (pre-flight) is the first caller to fill `partyBic` and
`debtorAgentCountry` from a real payment file. It fills them as follows:

| Context field | Source in a pain.001 message |
|---|---|
| `partyBic` | `true` when the Agent_Party's `FinInstnId` carries a `BICFI` (pain.001.001.09/.12) or `BIC` (pain.001.001.03) element; `false` when `FinInstnId` is present without one; left unset when the party itself is absent from the message. |
| `debtorAgentCountry` | Characters 5 and 6 of the debtor agent's BIC (the ISO 3166-1 country code embedded in every BIC), when a BIC is present; otherwise the country implied by the first two characters of the debtor's IBAN. Left unset when neither is available. |
| `creditorCountry` | The country of the account credited — the same account M2-21 resolves to place the payment — because BNP Paribas's beneficiary-address list counts the country of the credited account, not the creditor's postal address. |
| `creditorEea` | Derived: `EEA_COUNTRIES.has(creditorCountry)`, left unset when `creditorCountry` is unset. |
| `debtorAgentEea` | Derived: `EEA_COUNTRIES.has(debtorAgentCountry)`, left unset when `debtorAgentCountry` is unset. |

An unset derived field leaves the corresponding `when` condition unsatisfied in either direction (see
Decision A.5), so a payment M2-21 cannot classify never falsely passes or falsely fails a conditional
Rule — it simply does not trigger it, the same behaviour `crossBorder` already has.

## Fixtures and tests

### Layout

`packages/rulepacks/packs/<id>/fixtures/rules.json`, one file per pack (`FixtureFile` shape from the
parent spec, unchanged). Each pack's fixtures carry a passing and a failing case for every Rule it
adds or overrides (`formsFor`), on every form that Rule applies to:

| Pack | fixtures file | cases |
|---|---|---|
| `deutsche-bank` | `packs/deutsche-bank/fixtures/rules.json` | 18 |
| `bnp-paribas` | `packs/bnp-paribas/fixtures/rules.json` | 18 |
| `ing` | `packs/ing/fixtures/rules.json` | 7 |
| `zkb` | `packs/zkb/fixtures/rules.json` | 5 |

### Helper context extension

`packages/rulepacks/test/helpers/pack-fixtures.ts`'s `fixtureCaseSchema.context` and
`caseContext()` accept `partyBic?: boolean` and `debtorAgentCountry?: string` alongside the existing
context fields, passed through to the Evaluator unchanged. `packages/rulepacks/test/arbitraries.ts`'s
`context` arbitrary generates both fields (absent, or a boolean / an ISO-alpha-2-shaped string), so
P-PACK-2's inheritance property exercises the new conditions.

### Severity table

Each pack test (`packages/rulepacks/test/{deutsche-bank,bnp-paribas,ing,zkb}.test.ts`) calls
`describeBankPack(ref) + describeBankPackSeverities(ref, severities)` (`packages/rulepacks/test/helpers/bank-pack.ts`) with the severity
map of its own rules (from the tables above). `describeBankPackSeverities` asserts the map against
`ownRules(ref)` and that each Rule's `note` contains its severity word.

### Named AC examples

| AC | Test | File |
|---|---|---|
| AC 4 | `StrtNm` "Wacholderweg 52a" with no `BldgNb` yields `building-number-element`; the same agent with a BIC and no town yields no town Finding | `deutsche-bank.test.ts`, describe block `AC 4: named examples` |
| AC 5 | A named party with 3 `AdrLine` yields `max-adrline`; an unnamed party or 2 lines does not | `ing.test.ts`, `AC 5: three AdrLine on a named party...` |
| AC 6 | `effective_from: "not_set"`; the guide's date appears only in `stated_dates` with `status: "predates_deferral"` | `bnp-paribas.test.ts` and `zkb.test.ts`, `AC 6: effective_from not_set; ... only as a stated date...`, via `datesOnlyAsStated()` |

### Loader pin

`packages/rulepacks/test/loader.test.ts` lists all four Continental_Packs (`bnp-paribas@1.0.0`,
`deutsche-bank@1.0.0`, `ing@1.0.0`, `zkb@1.0.0`) in its pack enumeration test, alongside
`cbpr-plus-generic@1.0.0`.

### Collateral

- `apps/mcp/test/golden/tools-list.json` and `apps/mcp/test/contract.test.ts`'s `list_packs` golden
  include the four Continental_Packs in the bundled-pack list `list_packs` returns.
- `apps/server/test/integration/mapping.test.ts` (the server mapping integration test that lists
  every pack) includes the four Continental_Packs.

## Table: pack → P-PACK-1 test name, P-PACK-2 test name

Both names are produced once by the shared helper `describeBankPack` (M2-08, `packages/rulepacks/test/helpers/bank-pack.ts`)
and apply verbatim to all four packs, since each pack's `describe` block is titled with its own
`checked against <pack>@<version>` label; the `it` names below are identical across packs.

| Pack | P-PACK-1 test name | P-PACK-2 test name |
|---|---|---|
| `deutsche-bank@1.0.0` | `checked against deutsche-bank@1.0.0: shared bank-pack checks > P1 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered` | `checked against deutsche-bank@1.0.0: shared bank-pack checks > P2 (P-PACK-2): exact inheritance from cbpr-plus-generic@1.0.0, 500 runs` |
| `bnp-paribas@1.0.0` | `checked against bnp-paribas@1.0.0: shared bank-pack checks > P1 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered` | `checked against bnp-paribas@1.0.0: shared bank-pack checks > P2 (P-PACK-2): exact inheritance from cbpr-plus-generic@1.0.0, 500 runs` |
| `ing@1.0.0` | `checked against ing@1.0.0: shared bank-pack checks > P1 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered` | `checked against ing@1.0.0: shared bank-pack checks > P2 (P-PACK-2): exact inheritance from cbpr-plus-generic@1.0.0, 500 runs` |
| `zkb@1.0.0` | `checked against zkb@1.0.0: shared bank-pack checks > P1 (P-PACK-1): every fixture yields exactly its expected findings, and every own rule is covered` | `checked against zkb@1.0.0: shared bank-pack checks > P2 (P-PACK-2): exact inheritance from cbpr-plus-generic@1.0.0, 500 runs` |

Each pack also runs a second, fixture-driven P-PACK-1 fast-check pass —
`P1 (P-PACK-1): expectations do not rest on the service level or currency a fixture leaves open` (from `describeBankPackSeverities`, added by M2-09) —
with `numRuns: NUM_RUNS` (`NUM_RUNS = max(500, FC_NUM_RUNS)`, so at least 500, above the ticket's
300-run minimum), and each pack test additionally plants its own bug directly against
`checkPackFixtures` (see Planted bugs below), named `P1 (P-PACK-1) catches a planted bug: ...`.

## Correctness properties

P-PACK-1 and P-PACK-2 are defined once, in the parent `rule-packs` design (as `P6` and `P7`); this
spec does not restate their universal quantification. What this spec adds is: (a) the two new
Context fields the inheritance arbitrary must generate, and (b) per-pack planted bugs proving each
property still catches a real mistake in a Continental_Pack, not only in the generic pack or the
`_test`/`_test-child` fixtures the parent spec uses.

No new property is defined for this ticket: R3.4–R3.7 (the new `when` conditions) and R2.3–R2.6 (the
Building_Number_Check) are exercised through P-PACK-1 (fixtures covering every form/version
combination for every pack, including the new conditions) and through the unit tests of Decision A
below, not through a standalone property — they are deterministic, finite-shaped checks on a fixed
Vocabulary entry and a fixed condition table, not universal properties over an unbounded input space
distinct from what P-PACK-1 already covers.

## Planted bugs

Recorded as built (M2-09). Each row is a passing test that asserts the plant is caught.

| Property | Pack | Planted bug | Result as built |
|---|---|---|---|
| P-PACK-1 | `deutsche-bank@1.0.0` | Drop `building-number-element` from the resolved pack | Mismatch on `building-number-element.fail.structured.wacholderweg` (and the other cases that expect it); deterministic |
| P-PACK-1 | `bnp-paribas@1.0.0` | Remove `SG` from the `beneficiary-address-country` list | Mismatch on `beneficiary-address-country.fail.hybrid.singapore`; deterministic |
| P-PACK-1 | `ing@1.0.0` | Change `max-adrline`'s `params.max` from `2` to `3` | Mismatch on `max-adrline.fail.hybrid.creditor-three-lines`; deterministic |
| P-PACK-1 | `zkb@1.0.0` | Narrow `unstructured-address` to the creditor only | Mismatch on `unstructured-address.fail.unstructured.ultimate-debtor`; deterministic |
| P-PACK-2 | all four | M2-08's shared `appendingResolver` (parent rules plus own rules appended) and `droppingResolver` (loses `charset`), seed 808 | The appending plant fails for `deutsche-bank` ("Property failed after 5 tests": it overrides two rules) and correctly holds for BNP, ING and ZKB, which override nothing. The dropping plant fails for all four (after 1 to 4 tests) |

## Error Handling

- A Rule naming `building-number-in-street` with an `elements` entry other than `StrtNm` or
  `AdrLine` fails pack loading with `pack.params_invalid` (Decision A.1), the same code the loader
  already raises for every other Check's param schema violation — no new error code.
- A `when` block naming a key `conditionSchema` does not list (including a typo of one of the four
  new keys) fails pack loading the same way `when` validation already fails today, because
  `conditionSchema` is a `z.strictObject`.
- A fixture `context` field outside `{serviceLevel, debtorCountry, creditorCountry, currency,
  partyBic, debtorAgentCountry}` fails fixture loading with the existing "invalid fixture" error from
  `fixtureCaseSchema`, unchanged from the parent spec.
- A `sourceRef` that does not resolve to a listed source and locator, or an `evidence` path that does
  not exist, fails `packs:check` with the codes the parent spec already defines; no Continental_Pack
  introduces a new failure mode here.
- A missing evidence capture skips only the Copied_Text_Guard and charset re-check for a pack, with an
  explicit message, exactly as the parent spec specifies; it does not skip a pack's own fixture or
  inheritance tests.

## Testing Strategy

- **Property tests**: P-PACK-1 and P-PACK-2, one fast-check test each per pack (`numRuns: NUM_RUNS`,
  at least 500, above the ticket's 300-run minimum), run through the shared `describeBankPack` helper (M2-08).
  Each test name carries its property id, per the table above. Each test tag follows
  `**Feature: packs-continental, Property P-PACK-1 (P6): ...**` / `**Feature: packs-continental,
  Property P-PACK-2 (P7): ...**` in the per-pack test file headers.
- **Unit tests**: the severity table per pack; the AC 4/AC 5/AC 6 named examples; the
  `agent-town-country-without-bic` "BIC present → no finding" case; the `beneficiary-address-country`
  country-list shape (74 distinct ISO codes, none in the EEA, `AO` not `AN`); `datesOnlyAsStated` for
  BNP Paribas and ZKB; "no stated date" for Deutsche Bank and ING; the Building_Number_Check's own
  unit tests (one passing, one failing case, and one case per House_Number_Token shape: plain digits,
  digit+letter, hyphen range, slash range); Evaluator unit tests for each new `when` condition with
  one Context value that holds and one that does not (including the unknown-value case, which does
  not hold either way); the loader pin listing all four packs; the `list_packs` golden and server
  mapping integration test.
- **Guards**: the Wording_Guard and Copied_Text_Guard run against all four Continental_Packs, reusing
  the parent spec's `no-copied-text.test.ts` and `wording-guard.test.ts` without modification.
- **Gate**: `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/rulepacks`,
  `npx tsc -b`, `npx biome check packages/rulepacks`, and the Landing_Checks (`./scripts/landing-checks.sh --fast`).

## Demo pack note (M2-24/M2-26)

Measured as built (M2-09) on the 500 rows of `data/demo/gold.jsonl`, each evaluated on
`pain.001.001.09` as a creditor with `creditorCountry` = the row's country: once as the input (its
`lines` as address lines, no structured element) and once as the gold structured address.

| Pack | Input rows with a `reject` finding | Input rows with any finding | Gold rows with a `reject` finding |
|---|---|---|---|
| `cbpr-plus-generic@1.0.0` | 132 | 294 | 229 |
| `deutsche-bank@1.0.0` | 132 | 488 | 229 |
| `bnp-paribas@1.0.0` | 500 | 500 | 229 |
| `ing@1.0.0` | 458 | 458 | 229 |
| `zkb@1.0.0` | 132 | 500 | 229 |

The best fit for a "N would fail" health report is `bnp-paribas@1.0.0`: its
`unstructured-town-country` rule flags every address that is lines only, with a cited source, so
every input row of the demo set is flagged before structuring. `ing@1.0.0` flags the 458 rows with
more than two lines. The 229 gold rows with a `reject` finding are the same under every pack, so they
come from inherited generic rules (not broken down here); M2-24/M2-26 should look at them before the
storyboard quotes an "after" number.

These figures were measured on the `1.0.0` packs. `1.1.0` (BL-01 7301083196) drops the generic
`unstructured-max-three-lines` rule and splits `placeholder-value`. Every pack moves to `1.1.0`, extending
`cbpr-plus-generic@1.1.0`. The "any finding" column can change under `1.1.0`, so re-measure it before
quoting it.

## As-built notes (M2-09)

Claude Code built the code from the decisions in the prompt, in parallel with Kiro writing this spec.
Where the two differ, the code is as below.

- **Evidence.** The BNP Paribas country list is a separate PDF linked from BNP's ISO 20022 page. Its
  site sends the wrong intermediate certificate, so it was fetched with TLS verified against the
  issuer's AIA certificate. The `sources.json` entry has its sha256. The PDF has no text layer, so the
  74 rows were read from the rendered pages. The copied-text guard has nothing to compare for it, and
  the pack copies only ISO codes.
- **`partyBic`** is a property of the party being evaluated. M2-21 sets it per agent call: `true` with
  a `BICFI`/`BIC`, `false` without one. An unknown country is either absent or not an ISO 3166-1
  code. `creditorEea` and `debtorAgentEea` are evaluated in core (`inEea`), not passed in by the
  caller.
- **`building-number-in-street`** ignores tokens that are part of the `PstCd` value (`1012` of
  `1012 AB`). It never flags a 5-digit token, so a German postcode in a line is not a building number.
- **Fixture helper.** The fixture `context` takes `partyBic` and `debtorAgentCountry`. The P-PACK-2
  context arbitrary (`test/arbitraries.ts`) generates `partyBic`, `debtorAgentCountry` (including an
  invalid `uk`) and creditor countries `CA`, `SG`, `NO` and `CH`, so the property exercises every new
  condition both ways.
- **Shared suite.** After M2-08 (#117) landed, the packs use its `describeBankPack` (P1/P2, AC 2, AC 6,
  and the planted resolvers). M2-09 adds `describeBankPackSeverities` and `datesOnlyAsStated` to the same
  file. M2-08's `when.creditorCountry` (with the same semantics) is reused; M2-09 adds only `partyBic`,
  `creditorEea` and `debtorAgentEea`. Since `stated_dates` accepts `YYYY-MM` (M2-08), ING records its
  month-only date (`2026-11`, `predates_deferral`). Deutsche Bank's "since November 2025" is a past
  fact, not a coming date, so it is not recorded. The open-context fast-check pass varies only
  `serviceLevel` and `currency`, because these packs' expectations do depend on countries and BIC
  presence, and each fixture states those.
- **Not modelled, and accepted.** BNP's "currency outside the EEA" trigger for the debtor address on
  international payments, and its SDD trigger "creditor's bank outside the EEA". The SDD rule sits in
  a pain.001 pack. It fires only when M2-21 passes a debtor bank country outside the EEA, which never
  happens for a debtor account held at BNP Paribas.
- **Collateral.** `apps/mcp/test/contract.test.ts` and `apps/server/test/integration/mapping.test.ts`
  now derive the expected pack list from `listPacks()`, so M2-08 needs no edit there. The
  `apps/mcp` goldens `list_packs.json` and `tools-list.json` were refreshed (`UPDATE_GOLDEN=1`):
  `tools-list` changed because the `explain_rule` output schema includes the four new condition keys.
  `apps/web/e2e/column-mapping.spec.ts` moves with Arrow Down until the generic pack is focused,
  because bank packs now sort before it.
