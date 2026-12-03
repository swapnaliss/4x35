# Design Document

## Overview

This design implements ticket M2-08: four bank Rule_Packs — `nordea@1.0.0`, `danske@1.0.0`,
`handelsbanken@1.0.0`, `seb@1.0.0` — each `extends: "cbpr-plus-generic@1.0.0"` (M2-07) and holding
only its differences. The packs are data. Four small additions to the fixed vocabulary
(`when.debtorCountry`, `when.creditorCountry`, `when.notServiceLevel`, and `required-elements`'s
`ifAddressPresent` param) and one schema relaxation (`stated_dates[].date` accepts `YYYY-MM`) are the
only code changes, all in `packages/core/src/rules/evaluate.ts` (the `applies` function and
`RuleCondition`/`EvaluationContext` types) and `packages/rulepacks/schema.ts` (both hot files per the
structure steering — one ticket at a time). The vocabulary's `required-elements` Check itself lives
alongside the other Checks in `packages/core/src/rules/vocabulary/`.

Every result is worded "checked against `<pack>@<version>`" (`checkedAgainst`, unchanged from M2-06).
No pack states that a bank will accept or reject a file. Swift deferred the removal of unstructured
addresses on 27 Aug 2026 and has set no new date; every `stated_dates` entry dated before that day
carries `status: "predates_deferral"`, never `effective_from`. No rule `note` copies guide text — each
is a one-line paraphrase citing a Source_Id and section.

## Architecture

```mermaid
flowchart LR
    subgraph core ["packages/core/src/rules (pure) — HOT FILE: evaluate.ts"]
        Evaluate["evaluate.ts: applies() + RuleCondition + EvaluationContext"]
        ReqElements["vocabulary/required-elements.ts: ifAddressPresent"]
    end

    subgraph rulepacks ["packages/rulepacks — HOT FILE: schema.ts"]
        Schema["schema.ts: conditionSchema, statedDateSchema"]
        Loader["src/index.ts (unchanged)"]
        Nordea["packs/nordea/1.0.0.json + fixtures/"]
        Danske["packs/danske/1.0.0.json + fixtures/"]
        Hb["packs/handelsbanken/1.0.0.json + fixtures/"]
        Seb["packs/seb/1.0.0.json + fixtures/"]
    end

    subgraph tests ["packages/rulepacks/test"]
        NordeaTest["nordea.test.ts"]
        DanskeTest["danske.test.ts"]
        HbTest["handelsbanken.test.ts"]
        SebTest["seb.test.ts"]
        Helpers["helpers/pack-fixtures.ts, helpers/inheritance.ts (reused, unchanged)"]
    end

    Schema --> Loader
    Nordea & Danske & Hb & Seb --> Loader
    Loader -->|ResolvedPack| Evaluate
    Evaluate --> ReqElements
    NordeaTest & DanskeTest & HbTest & SebTest --> Helpers
    Helpers --> Loader
```

- **Dependency direction unchanged**: `rulepacks → core`. The four new packs add no new Check; they
  only use `required-elements`, `forbidden-elements`, `max-adrline`, `min-adrline`, `adrline-length`,
  `no-duplication`, `address-required-when` and the new `when` keys, all already in the vocabulary or
  added by Requirement 1.
- **No DB, no network.** Fixtures are synthetic JSON beside each pack, same convention as M2-07.
- **Where each change lives**, mapped to the requirements:
  - `packages/core/src/rules/evaluate.ts`: `RuleCondition.debtorCountry`, `.creditorCountry`,
    `.notServiceLevel`; the `applies()` truth table (R1.1–R1.6).
  - `packages/core/src/rules/vocabulary/required-elements.ts`: `ifAddressPresent` param (R1.7–R1.9).
  - `packages/rulepacks/schema.ts`: `conditionSchema` gains the three keys; `statedDateSchema.date`
    accepts `YYYY-MM` (R1.10–R1.11); `ruleSchema`'s `params` for `required-elements` already is
    `z.record(z.unknown())` at the schema layer, so no schema change is needed there beyond the
    vocabulary's own params schema (validated by the loader via each Check's own zod shape, as in
    M2-06's design).
  - `packages/rulepacks/packs/{nordea,danske,handelsbanken,seb}/1.0.0.json` and their `fixtures/*.json`.
  - `packages/rulepacks/test/{nordea,danske,handelsbanken,seb}.test.ts`, each reusing
    `test/helpers/pack-fixtures.ts` (`checkPackFixtures`) and `test/helpers/inheritance.ts`
    (`checkInheritance`), both unchanged from M2-07.
  - `docs/evidence/sources.json`: the five Source_Ids, each with `url`, `docVersion`, `retrieved`, an
    `evidence` path.

## Components and Interfaces

### Decision A: vocabulary additions

**`when.debtorCountry` / `when.creditorCountry`** (R1.1–R1.3). Same shape and "unknown → does not
apply" semantics as the existing `crossBorder` key, which already treats an unstated country as
disqualifying (see `evaluate.ts`'s `w.crossBorder` branch). These two keys let a pack condition a rule
on one side of the payment without needing both sides known.

```ts
// packages/core/src/rules/evaluate.ts
export interface RuleCondition {
  readonly form?: readonly RuleForm[] | undefined;
  readonly serviceLevel?: readonly string[] | undefined;
  readonly crossBorder?: boolean | undefined;
  readonly party?: readonly PartyRole[] | undefined;
  readonly currency?: readonly string[] | undefined;
  readonly debtorCountry?: readonly string[] | undefined;      // already present (M2-06 as-built)
  readonly creditorCountry?: readonly string[] | undefined;    // already present (M2-06 as-built)
  readonly notServiceLevel?: readonly string[] | undefined;     // NEW (M2-08)
}
```

As-built note: reading `packages/core/src/rules/evaluate.ts`, `debtorCountry`, `creditorCountry` and
`notServiceLevel` are **already implemented** in `RuleCondition`/`applies()` (see the `w.debtorCountry`,
`w.creditorCountry` and `w.notServiceLevel` branches), and `conditionSchema` in `schema.ts` already
declares all three keys plus `form`. Requirement 1 of this ticket is therefore a **confirmation and
pin**, not new code: Requirement 1.12 ("the Evaluator SHALL return the same Findings as before this
ticket for every Rule of `cbpr-plus-generic@1.0.0`, `_test@0.0.1` and `_test-child@0.0.1`") is exactly
the regression guarantee that this is additive. The gap this design closes is in the vocabulary's
`required-elements` Check (`ifAddressPresent`, R1.7–R1.9) and the schema's `stated_dates.date` month
form (R1.10–R1.11), which are not yet present — see below.

**`applies()` truth table** (`party` always required; `when` absent ⇒ applies):

| Condition key | Context unstated | Context stated, in list | Context stated, not in list |
|---|---|---|---|
| `form` | n/a (`ctx.form ?? formOf(address)` always resolves) | applies | does not apply |
| `party` | n/a (`party` arg always given) | applies | does not apply |
| `serviceLevel` | does not apply | applies | does not apply |
| `notServiceLevel` | **applies** | does not apply | applies |
| `currency` | does not apply | applies | does not apply |
| `debtorCountry` | **does not apply** | applies | does not apply |
| `creditorCountry` | **does not apply** | applies | does not apply |
| `crossBorder` | does not apply (either country unstated) | applies when `(debtor≠creditor) === crossBorder` | — |

A rule's `when` applies only when **every** stated key's row evaluates to "applies" for the given
context (conjunction across keys — unchanged from M2-06).

**`required-elements` gains `ifAddressPresent`** (R1.7–R1.9):

```ts
// packages/core/src/rules/vocabulary/required-elements.ts
export const requiredElementsParams = z.strictObject({
  elements: z.array(z.enum(STRUCTURED_ELEMENTS)).min(1),
  ifAddressPresent: z.boolean().default(false),   // NEW
});
```

- `ifAddressPresent: false` or absent: behavior is exactly as before M2-08 (R1.9) — report a violation
  for every listed element absent (blank) from `address.fields`.
- `ifAddressPresent: true`: first test whether the address is present at all — **no non-blank
  structured element and no non-blank `AdrLine` entry** (same "blank" definition as `formOf`: empty
  after trimming whitespace including non-breaking spaces). If the address is entirely absent, the
  Check returns no violation (R1.8) — an empty party address is not this rule's concern; some other
  rule (e.g. `beneficiary-address-required`, `address-required-when`) is responsible for requiring an
  address to exist at all. If the address is present (has at least one non-blank value anywhere), the
  Check behaves as the `false` case: report every listed element still absent.
- This is how Danske, Handelsbanken and SEB each override `structured-town-country` with
  `ifAddressPresent: true` without duplicating the generic rule's "mandatory when present" intent as a
  second rule.

**`stated_dates[].date` accepts `YYYY-MM`** (R1.10–R1.11):

```ts
// packages/rulepacks/schema.ts
export const statedDateSchema = z.strictObject({
  date: z.union([isoDateSchema, z.string().regex(ISO_MONTH)]),  // already present (M2-06 as-built)
  scope: z.string().min(1),
  sourceRef: z.string().min(1),
  status: z.enum(["confirmed", "predates_deferral"]),
});
```

As-built note: this is also already present in `schema.ts` (`ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/`).
Requirement 1.11 constrains *usage*, not schema: the Nordic_Packs use the month form only where the
source itself gives no day (Nordea's and Danske's Malaysia stated date, below) — a day is never
invented to force the `YYYY-MM-DD` shape.

### Common shape of the four packs (Requirement 2)

Every Nordic_Pack JSON has this shared shell:

```jsonc
{
  "id": "nordea",                              // | "danske" | "handelsbanken" | "seb"
  "version": "1.0.0",
  "title": "…",
  "extends": "cbpr-plus-generic@1.0.0",
  "sources": [ /* this pack's own sources only; ancestor sources resolve through extends */ ],
  "effective_from": "not_set",
  "stated_dates": [ /* [] for handelsbanken and seb */ ],
  "messageVersions": {
    /* pain.001.001.09 only for nordea; .03 only for danske; .03 + .09 for handelsbanken and seb */
    "pain.001.001.0X": { "forms": ["structured", "hybrid"], "adrLineOverflow": true }
  },
  "charset": "cbpr-plus",
  "rules": [ /* only differences from cbpr-plus-generic@1.0.0, or overrides of its rules */ ]
}
```

- `parties` on every rule below is `["debtor", "creditor", "ultimate_debtor", "ultimate_creditor"]`
  unless the acceptance criterion names a narrower party list (R2.5) — Nordea's three Rules all name
  `creditor` or `ultimate_debtor`/`ultimate_creditor` explicitly, per Requirements 4–5.
- An Override reuses the generic rule's `id` verbatim (R2.6) so the loader's "same id replaces parent's
  entry in place" resolution (M2-06 design, Evaluator section) applies.
- Each rule's `note` is a one-line paraphrase (R2.8); each `sourceRef` is `<source id>` or
  `<source id>#<locator>` naming a source of the pack itself or of `cbpr-plus-generic@1.0.0` (R2.9,
  R14.2).

### Nordea pack (`packages/rulepacks/packs/nordea/1.0.0.json`)

- **Message version**: `pain.001.001.09` only (R3.1).
- **Sources** (R3.2): `nordea-mig-pain001-09` (MIG pain.001.001.09 v1.4, 2026-09-16) and
  `nordea-mig-pain001-09-version-description` (MIG v1.1), each with `url`/`docVersion`/`retrieved`/
  `evidence`.
- **Stated date** (R3.3): exactly one —

  ```jsonc
  {
    "date": "2026-11",
    "scope": "planned end of fully unstructured addresses for cross-border and SEPA payments",
    "sourceRef": "nordea-mig-pain001-09-version-description#2.3",
    "status": "predates_deferral"
  }
  ```

  `2026-11` precedes the 27 Aug 2026 deferral date only in the sense that the *source* predates the
  deferral announcement (the guide states a planned date that the deferral has since superseded); the
  status is `predates_deferral` per R3.3 and R13.2 regardless of whether the stated month is
  numerically before or after 27 Aug 2026 — the status records that the *source text* predates Swift's
  deferral decision, not a date comparison. (If a future ticket disputes this reading against R13.2's
  literal "before 2026-08-27", the design flags it: R3.3 is explicit about the status value for this
  specific entry, so it is authoritative for Nordea regardless of the general rule in R13.2.)

- **Rules**:

  | id | check | params | parties | when | severity | sourceRef |
  |---|---|---|---|---|---|---|
  | `ultimate-unstructured-cross-border` | `required-elements` | `{elements: ["TwnNm","Ctry"]}` | `ultimate_debtor`, `ultimate_creditor` | `form: ["unstructured"]`, `crossBorder: true` | `reject` | `nordea-mig-pain001-09-version-description#2.3` |
  | `creditor-unstructured-cross-border` | `required-elements` | `{elements: ["TwnNm","Ctry"]}` | `creditor` | `form: ["unstructured"]`, `crossBorder: true` | `reject` | `nordea-mig-pain001-09#Cdtr/PstlAdr` |
  | `creditor-town-cross-border` | `required-elements` | `{elements: ["TwnNm"]}` | `creditor` | `crossBorder: true` | `reject` | `nordea-mig-pain001-09#Cdtr/PstlAdr/TwnNm` |
  | `creditor-country-required` | `required-elements` | `{elements: ["Ctry"]}` | `creditor` | — | `reject` | `nordea-mig-pain001-09#Cdtr/PstlAdr/Ctry` |

  `creditor-town-cross-border`'s `note` paraphrases MIG version-description §3: `TwnNm` is conditional,
  required for international (cross-border) payments (R5.3).

- **Not encoded** (per the ticket and requirements' Introduction): Nordea's SEPA, Request for Transfer
  and Swedish domestic payment conditions. No rule in this pack reads a `serviceLevel` value meaning
  SEPA/RfT/domestic-SE; a future ticket can add them as further Overrides or Rules without touching
  these four.

### Danske pack (`packages/rulepacks/packs/danske/1.0.0.json`)

- **Message version**: `pain.001.001.03` only (R6.1).
- **Source** (R6.2): `danske-postal-address` (page "Payments: changes to postal address
  requirements", last updated 17 November 2026).
- **Stated dates** (R6.3–R6.4), all `status: "confirmed"`, `sourceRef:
  "danske-postal-address#current-status"`, scope "the market ends support for fully unstructured
  addresses":

  | date | scope detail |
  |---|---|
  | `2026-10-05` | Taiwan (FISC) |
  | `2026-11-14` | Korea (BOK-Wire+) |
  | `2026-11-14` | Philippines (PhilPaSSplus) |
  | `2027-02` | Malaysia (RENTAS) — month form; the source gives no day (R1.11) |

- **Non-SEPA rules (Requirement 7)**, severity `reject`, `sourceRef: "danske-postal-address#faq-structured-hybrid"`, each an Override of the matching Generic_Pack rule with `notServiceLevel: ["SEPA"]` added to its existing `form` condition:

  | id (Override of) | check | params (added/changed) | when (added) |
  |---|---|---|---|
  | `structured-town-country` | `required-elements` | `ifAddressPresent: true` | `form: ["structured"]`, `notServiceLevel: ["SEPA"]` |
  | `structured-no-adrline` | `forbidden-elements` | (unchanged: `elements: ["AdrLine"]`) | `form: ["structured"]`, `notServiceLevel: ["SEPA"]` |
  | `hybrid-town-country` | `required-elements` | (unchanged: `elements: ["TwnNm","Ctry"]`) | `form: ["hybrid"]`, `notServiceLevel: ["SEPA"]` |
  | `hybrid-max-two-lines` | `max-adrline` | `max: 2` | `notServiceLevel: ["SEPA"]` |
  | `no-duplication` | `no-duplication` | (unchanged: `{}`) | `form: ["hybrid"]`, `notServiceLevel: ["SEPA"]` |

  Plus one new rule:

  | id | check | params | when | severity | sourceRef |
  |---|---|---|---|---|---|
  | `hybrid-min-adrline` | `min-adrline` | `{min: 1}` | `form: ["hybrid"]`, `notServiceLevel: ["SEPA"]` | `reject` | `danske-postal-address#faq-structured-hybrid` |

- **SEPA twins (Requirement 8)**, severity `strip`, each the SEPA mirror of a Requirement-7 rule, same
  check/params/`form`, condition `serviceLevel: ["SEPA"]` instead of `notServiceLevel: ["SEPA"]`:

  | id | mirrors | sourceRef |
  |---|---|---|
  | `sepa-structured-town-country` (param `ifAddressPresent: true`) | `structured-town-country` | `danske-postal-address#sepa-payments` |
  | `sepa-structured-no-adrline` | `structured-no-adrline` | `danske-postal-address#sepa-payments` |
  | `sepa-hybrid-town-country` | `hybrid-town-country` | `danske-postal-address#sepa-payments` |
  | `sepa-hybrid-max-two-lines` | `hybrid-max-two-lines` | `danske-postal-address#sepa-payments` |
  | `sepa-no-duplication` | `no-duplication` | `danske-postal-address#sepa-payments` |
  | `sepa-hybrid-min-adrline` | `hybrid-min-adrline` | `danske-postal-address#faq-structured-hybrid` (R8.4 exception) |

  Plus:

  | id | check | params | when | severity | sourceRef |
  |---|---|---|---|---|---|
  | `sepa-unstructured` | `required-elements` | `{elements: ["TwnNm","Ctry"]}` | `form: ["unstructured"]`, `serviceLevel: ["SEPA"]` | `strip` | `danske-postal-address#sepa-payments` |

  Because `notServiceLevel: ["SEPA"]` and `serviceLevel: ["SEPA"]` partition every context that states a
  `serviceLevel` of `"SEPA"` from every other stated `serviceLevel` (an **unstated** service level
  satisfies neither — R1.6 makes `notServiceLevel` apply when unstated, but `serviceLevel` never applies
  when unstated — so a context with no service level stated triggers only the Requirement-7 `reject`
  rules, never the SEPA `strip` twins), a given address is never found both `reject` and `strip` under
  the same condition family for a stated `SEPA` context (R8.6).

- **Beneficiary address by country (Requirement 9)**:

  | id | check | parties | when | severity | sourceRef |
  |---|---|---|---|---|---|
  | `beneficiary-address-required` | `address-required-when` | `creditor` | `creditorCountry: ["AE","AU","BH","BW","CA","CN","EG","IN","JO","LB","MK","PH","PK","RS","SA","SB","XK"]` | `reject` | `danske-postal-address#faq-mandatory-countries` |

### Handelsbanken pack (`packages/rulepacks/packs/handelsbanken/1.0.0.json`)

- **Message versions**: `pain.001.001.03` and `pain.001.001.09` (R10.1).
- **Source** (R10.2): `handelsbanken-address-file-payments` (document "Changes to Address Information
  for File-Based Payments", September 2026).
- **No stated date** (R10.3): the document gives every payment type's end date as "to be decided";
  `stated_dates: []`.
- **Rules**:

  | id (Override of) | check | params | parties | when | severity | sourceRef |
  |---|---|---|---|---|---|---|---|
  | `structured-town-country` | `required-elements` | `ifAddressPresent: true` | generic default | `form: ["structured"]` (unchanged) | `reject` | `handelsbanken-address-file-payments#address-requirements` |

  | id (new) | check | params | parties | when | severity | sourceRef |
  |---|---|---|---|---|---|---|---|
  | `unstructured-town-country` | `required-elements` | `{elements: ["TwnNm","Ctry"]}` | generic default | `form: ["unstructured"]` | `warn` | `handelsbanken-address-file-payments#address-formats` |
  | `address-required-cross-border` | `address-required-when` | — | `creditor` | `crossBorder: true`, `notServiceLevel: ["SEPA"]` | `reject` | `handelsbanken-address-file-payments#address-requirements` |
  | `address-required-sepa-se-no-gb` | `address-required-when` | — | `creditor` | `serviceLevel: ["SEPA"]`, `debtorCountry: ["SE","NO","GB"]` | `reject` | `handelsbanken-address-file-payments#address-requirements` |
  | `address-required-us-domestic` | `address-required-when` | — | `creditor` | `crossBorder: false`, `debtorCountry: ["US"]` | `reject` | `handelsbanken-address-file-payments#address-requirements` |

  Each payment type is expressed purely through `serviceLevel`/`notServiceLevel`/`crossBorder`/
  `debtorCountry`/`creditorCountry` (R11.5) — no payment-type field exists in the schema. The optional
  payment types (SEPA from LU or NL, local SE, local NO, BACS, CHAPS) get **no**
  `address-required-when` rule (R11.4): their address stays optional under this pack, falling back to
  whatever `cbpr-plus-generic` already requires. SEPA Direct Debit (pain.008) is out of scope — this
  pack, like all rule packs, covers only pain.001.

### SEB pack (`packages/rulepacks/packs/seb/1.0.0.json`)

- **Message versions**: `pain.001.001.03` and `pain.001.001.09` (R12.1).
- **Source** (R12.2): `seb-discontinuation-unstructured` (page "Discontinuation of unstructured
  addresses").
- **No stated date, no market date stated** (R12.3): `stated_dates: []`.
- **Rules**:

  | id | check | params | when | severity | sourceRef |
  |---|---|---|---|---|---|
  | `structured-town-country` (Override) | `required-elements` | `ifAddressPresent: true` | `form: ["structured"]` (unchanged) | `reject` | `seb-discontinuation-unstructured#faq` |
  | `unstructured-town-country` (new) | `required-elements` | `{elements: ["TwnNm","Ctry"]}` | `form: ["unstructured"]` | `warn` | `seb-discontinuation-unstructured#update-vendor-data` |
  | `unstructured-max-three-lines` (Override) | `max-adrline` | `max: 7` | `form: ["unstructured"]` | `warn` | `seb-discontinuation-unstructured#pain001-address-lines` |

  All other parties default to `debtor`, `creditor`, `ultimate_debtor`, `ultimate_creditor`.

## Data Models

No new types beyond Decision A's additions to `RuleCondition` (already present, per the as-built
note) and `required-elements`'s params (`ifAddressPresent`, new). `ResolvedPack`, `EvaluablePack`,
`ResolvedRule`, `RuleFinding` are unchanged from M2-06/M2-07 (`packages/core/src/rules/evaluate.ts`,
`packages/rulepacks/src/index.ts`).

```mermaid
classDiagram
    class RuleCondition {
        +form?: RuleForm[]
        +serviceLevel?: string[]
        +notServiceLevel?: string[]
        +crossBorder?: boolean
        +party?: PartyRole[]
        +currency?: string[]
        +debtorCountry?: string[]
        +creditorCountry?: string[]
    }
    class RequiredElementsParams {
        +elements: StructuredElement[]
        +ifAddressPresent: boolean
    }
    class ResolvedPack {
        +id: string
        +version: string
        +extends?: string
        +rules: ResolvedRule[]
        +stated_dates: StatedDate[]
    }
    class StatedDate {
        +date: string
        +scope: string
        +sourceRef: string
        +status: "confirmed"|"predates_deferral"
    }
    ResolvedPack "1" *-- "many" StatedDate
    ResolvedPack "1" *-- "many" RuleCondition
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

This spec reuses the two properties named by M2-07's spec (`.kiro/specs/rule-packs/design.md`, section
"CBPR+ generic pack": P6 = **P-PACK-1** fixture exactness and coverage, P7 = **P-PACK-2** exact
inheritance), applied once per Nordic_Pack via the shared helpers `checkPackFixtures` and
`checkInheritance`. Per Requirement 16.2 and 15.5, each pack's test calls `checkPackFixtures(ref, {
cover: "own" })` and `checkInheritance(ref, { numRuns: 500 })` — eight fast-check tests total, one
pair per pack, each one-to-one with a property.

Domain arbitraries reused from `packages/rulepacks/test/arbitraries.ts` (unchanged by this ticket, but
confirmed to already cover the new conditions, per R15.8): `context` draws `debtorCountry` and
`creditorCountry` from `contextCountry = fc.constantFrom("DE","FR","US","JP","SE","NO","GB","LU","CN","RS")`
and `serviceLevel` from `fc.constantFrom("URGP","SEPA","NURG")` — so Danske's `notServiceLevel`/
`serviceLevel: ["SEPA"]` pairing, Handelsbanken's `debtorCountry: ["SE","NO","GB"]`/`["US"]` rules and
Danske's `creditorCountry` list (which includes `CN` and `RS` from the arbitrary's set) are all
exercised by the existing generator with no changes needed. `party`, `ruleAddress`, `messageVersion`
are reused unmodified.

### Property 1: P1 (P-PACK-1) Nordea fixture exactness and coverage

FOR ALL fixture cases of `nordea@1.0.0`, THE Fixture_Helper SHALL satisfy: evaluating the resolved
pack on each case's declared version yields exactly the rule ids in `expect` (no missing, no extra),
and every rule the pack itself defines has at least one passing and one failing case for every message
version and form it applies to, counted with `cover: "own"` so the Generic_Pack's own rules are
covered by its own fixtures, not Nordea's.

**Validates: Requirements 15.2, 15.3, 15.4, 15.5, 15.11**

Test: `packages/rulepacks/test/nordea.test.ts`, `describe("P1 (P-PACK-1): nordea fixture exactness and coverage", …)`, implemented as `checkPackFixtures("nordea@1.0.0", { cover: "own" })` asserted clean (no mismatches, no gaps), plus the fast-check random pass over fixture cases combined with `arbPackContext`-style variation already built into `checkPackFixtures`'s design (M2-07 as-built: the exactness check itself is deterministic over the finite fixture set — a 500-run fast-check wrapper, as in M2-07's P6, draws one fixture case at random per run and re-asserts exactness under context fields the case leaves open).

### Property 2: P2 (P-PACK-2) Nordea exact inheritance

FOR ALL addresses, message versions, parties and Payment_Contexts, THE Evaluator SHALL satisfy: the
multiset of Findings for `nordea@1.0.0` equals the multiset of Findings of `cbpr-plus-generic@1.0.0`'s
rules that `nordea@1.0.0` does not override, plus the Findings of the rules `nordea@1.0.0` itself
defines.

**Validates: Requirements 16.1, 16.2, 16.3**

Test: `packages/rulepacks/test/nordea.test.ts`, `describe("P2 (P-PACK-2): nordea exact inheritance", …)`, implemented as `checkInheritance("nordea@1.0.0", { numRuns: 500 })`.

### Property 3: P1 (P-PACK-1) Danske fixture exactness and coverage

FOR ALL fixture cases of `danske@1.0.0`, THE Fixture_Helper SHALL satisfy the same exactness and
`cover: "own"` coverage condition as Nordea's P1, over Danske's fourteen own rules (five Requirement-7
overrides, `hybrid-min-adrline`, six Requirement-8 SEPA twins, `sepa-unstructured`,
`beneficiary-address-required`).

**Validates: Requirements 15.2, 15.3, 15.4, 15.5, 15.10**

Test: `packages/rulepacks/test/danske.test.ts`, `describe("P1 (P-PACK-1): danske fixture exactness and coverage", …)`, `checkPackFixtures("danske@1.0.0", { cover: "own" })`.

### Property 4: P2 (P-PACK-2) Danske exact inheritance

Same statement as Nordea's P2, for `danske@1.0.0`.

**Validates: Requirements 16.1, 16.2, 16.3**

Test: `packages/rulepacks/test/danske.test.ts`, `describe("P2 (P-PACK-2): danske exact inheritance", …)`, `checkInheritance("danske@1.0.0", { numRuns: 500 })`.

### Property 5: P1 (P-PACK-1) Handelsbanken fixture exactness and coverage

Same statement as Nordea's P1, for `handelsbanken@1.0.0`'s five own rules.

**Validates: Requirements 15.2, 15.3, 15.4, 15.5**

Test: `packages/rulepacks/test/handelsbanken.test.ts`, `describe("P1 (P-PACK-1): handelsbanken fixture exactness and coverage", …)`, `checkPackFixtures("handelsbanken@1.0.0", { cover: "own" })`.

### Property 6: P2 (P-PACK-2) Handelsbanken exact inheritance

Same statement as Nordea's P2, for `handelsbanken@1.0.0`.

**Validates: Requirements 16.1, 16.2, 16.3**

Test: `packages/rulepacks/test/handelsbanken.test.ts`, `describe("P2 (P-PACK-2): handelsbanken exact inheritance", …)`, `checkInheritance("handelsbanken@1.0.0", { numRuns: 500 })`.

### Property 7: P1 (P-PACK-1) SEB fixture exactness and coverage

Same statement as Nordea's P1, for `seb@1.0.0`'s three own rules.

**Validates: Requirements 15.2, 15.3, 15.4, 15.5**

Test: `packages/rulepacks/test/seb.test.ts`, `describe("P1 (P-PACK-1): seb fixture exactness and coverage", …)`, `checkPackFixtures("seb@1.0.0", { cover: "own" })`.

### Property 8: P2 (P-PACK-2) SEB exact inheritance

Same statement as Nordea's P2, for `seb@1.0.0`.

**Validates: Requirements 16.1, 16.2, 16.3**

Test: `packages/rulepacks/test/seb.test.ts`, `describe("P2 (P-PACK-2): seb exact inheritance", …)`, `checkInheritance("seb@1.0.0", { numRuns: 500 })`.

### Redundancy review

The eight properties are four independent pairs, one pair per pack: P1 tests "this pack's fixtures are
exact and complete," P2 tests "this pack's evaluation equals the generic pack's evaluation minus
overrides plus own rules." Neither implies the other — a pack could have perfect fixture coverage
(P1 green) while its loader silently dropped an inherited rule (P2 would catch this; P1's fixtures,
being about the *resolved* pack's output, would not distinguish "rule correctly inherited" from "rule
coincidentally never exercised by a fixture addressing an unrelated id"). The four packs' P1 (resp. P2)
instances are not combinable into one property across packs: each pack has its own rule set, its own
`extends` target evaluation (though all target the same parent here), and a bug in one pack's fixture
file must be attributable to that pack alone, which requires four separate test runs/reports, matching
R16.2's "for each of the four Nordic_Packs" and R15.5's "the test of each Nordic_Pack."

### Planted-bug record

Per Requirement 15.9: an `applies` function that ignores `notServiceLevel` (treats a rule carrying
`when.notServiceLevel` as if that key were absent, so the rule always applies regardless of the
context's service level) is the planted wrong implementation for Danske's P1. Under this bug, a Danske
SEPA fixture case built to show the `strip` twin (e.g. `sepa-structured-town-country`, condition
`serviceLevel: ["SEPA"]`) still also fires the Requirement-7 `reject` rule it mirrors (e.g.
`structured-town-country`, condition `notServiceLevel: ["SEPA"]`), because the buggy `applies` no
longer excludes it on a stated `SEPA` service level. The fixture's `expect` list, which was written to
contain only the `strip` finding's rule id (not both), then mismatches the actual rule ids returned,
and `checkPackFixtures` reports a `FixtureMismatch` for that case — causing P1 (Danske) to fail.

The task that implements this planted-bug test — **not this design document** — MUST run it against the
real `applies` (which must pass) and then against the planted wrong `applies` (which must fail), using
a fixed fast-check seed, and MUST record in `tasks.md` the exact seed and the counterexample fast-check
prints. This design deliberately leaves that seed and counterexample unfilled:

> **Record here when the task runs**: seed = `<fill in>`, counterexample = `<fill in>` (the fixture
> case id and version fast-check reports as the smallest failing input).

The same style of planted bug record applies to the other three packs' P1 instances and to all four
P2 instances (reusing M2-07's P7 planted bug — a resolver that appends an override instead of replacing
it — per the existing `appendingResolver` in `test/inheritance.test.ts`, extended to run against each
of the four Nordic_Pack refs): each task fills in its own seed/counterexample at the point the property
test is actually executed, never fabricated ahead of time.

## Other tests (not fast-check properties)

| Requirement | Test | Why not a property |
|---|---|---|
| R4.2, R4.3 (AC 5) | `nordea.test.ts`: fixed example — cross-border unstructured ultimate creditor (no `TwnNm`/`Ctry`) ⇒ `reject` for `ultimate-unstructured-cross-border`; the same party, same address, domestic context ⇒ no finding for that rule id | Two specific, named scenarios |
| R8.6 (AC 4, first half) | `danske.test.ts`: fixed example — SEPA creditor with a non-compliant address (e.g. `AdrLine` present in structured form) ⇒ a `strip` finding and no `reject` finding from the SEPA/non-SEPA rule pair | Named scenario tied to one severity contrast |
| R7.5 (AC 4, second half) | `danske.test.ts`: fixed example — hybrid address with no `AdrLine` entry, non-SEPA service level ⇒ `hybrid-min-adrline` finding | Named scenario |
| R13.2, R13.3 (AC 6) | `test/no-predated-cutover.test.ts` (new, shared across all packs under `packs/`, extending the M2-07 Decision-8 date test to scan every pack, not just `cbpr-plus-generic`) — every `stated_dates` entry with `date < "2026-08-27"` has `status: "predates_deferral"` | Fixed file/data scan over a finite, enumerable set (every pack under `packs/`), not a property over generated input |
| R13.4 | same test: no `title`, rule `note` or source `title` of any Nordic_Pack states a date as the Swift cutover (reused date-pattern scan from M2-07 Decision 8) | Fixed scan |
| R13.6, R13.7 (AC 7) | `wording-guard.test.ts` and `no-copied-text.test.ts`, both already scan `packages/rulepacks/packs/**` recursively (confirmed by reading `wording-guard.test.ts`'s `files(PACKS_DIR)` walk and `no-copied-text.test.ts`'s pack iteration) — adding the four new pack directories under `packs/` extends their coverage with **no test-file change required** | File scan over existing infrastructure |
| R14.1, R14.2, R14.5 | `loader.test.ts` gains one assertion per Nordic_Pack: `resolvePack` on each of the four refs throws no `PackError`, and a case with an unresolvable `sourceRef` (edited copy) throws `pack.rule_source_unresolved` | Loader is example-based already (one fixture, one fault, per `PackErrorCode`) |
| R14.3, R14.4 | `docs/evidence/sources.json` test (existing `packs:check`-adjacent check) confirms the five Source_Ids (`nordea-mig-pain001-09`, `nordea-mig-pain001-09-version-description`, `danske-postal-address`, `handelsbanken-address-file-payments`, `seb-discontinuation-unstructured`) are each listed with `url`/`docVersion`/`retrieved`/an existing `evidence` file | Fixed data presence check |
| R2.1–R2.9 | covered implicitly by P1/P2 (a pack that violates the common shape fails to load, fails P1's coverage, or fails P2's inheritance comparison) plus one `packs-common-shape.test.ts` that asserts `extends`, `charset`, `effective_from`, `forms`, `adrLineOverflow` for all four packs in one table-driven test | Fixed, enumerable pack metadata |

## Error Handling

- **Loader**: unchanged from M2-06/M2-07. A malformed Nordic_Pack fails with the same `PackErrorCode`
  the general loader already defines (`pack.schema_invalid`, `pack.rule_source_unresolved`,
  `pack.params_invalid` for a bad `ifAddressPresent` value, etc.) — no new error code is introduced by
  this ticket.
- **`required-elements` with `ifAddressPresent`**: never throws; an address with no non-blank value
  anywhere is a valid, common state (an incomplete record awaiting review), and the Check's job is to
  report *which* elements are missing when an address exists, not to flag that none exists at all.
- **`applies()` with the new keys**: an unstated `debtorCountry`/`creditorCountry` context when the
  rule's `when` names that key makes the rule not apply (same fail-closed behavior as `crossBorder`);
  an unstated `serviceLevel` when the rule's `when` names `notServiceLevel` makes the rule apply
  (fail-open, since "not this service level" is true of "no stated service level" under the plainest
  reading, and R1.6 states this explicitly) — this asymmetry between `debtorCountry`/`creditorCountry`
  (fail-closed) and `notServiceLevel` (fail-open) is intentional and specified by the requirements, not
  a design inconsistency.
- **Fixtures**: a fixture file failing shape validation, naming an unknown rule, or repeating a case id
  throws a test failure (via `loadFixtures`), never silently skipped — unchanged from M2-07.
- **Missing evidence captures**: as in M2-07, the copied-text guard and any evidence-dependent
  re-check skip (with an explicit message) when a capture file is absent from the checkout; the pack,
  fixture and loader tests never skip.

## Testing Strategy

**Property tests**: eight fast-check tests (P1 × 4 packs, P2 × 4 packs), each `numRuns: 500` (above
the ticket's "at least 300" floor for P-PACK-2, matching M2-07's established minimum of 500 and R16.2's
"at least 500"), each test name containing its property id and pack name per the steering
(`P1 (P-PACK-1): <pack> fixture exactness and coverage`, `P2 (P-PACK-2): <pack> exact inheritance`).
Tagged in a comment above each test: `**Feature: packs-nordic, Property N: <name>**`.

**Unit tests**:
- One passing and one failing fixture per rule each pack adds or overrides, per version and form
  (R15.2), in `packages/rulepacks/packs/<id>/fixtures/*.json`.
- The four named examples (R4.2/4.3, R8.6, R7.5) as fixed-input assertions in each pack's test file.
- The shared date scan (`stated_dates` before 2026-08-27 ⇒ `predates_deferral`) and the date-wording
  scan, both extended to walk every pack under `packs/`, including these four.
- The wording guard and copied-text guard: no code change, their existing recursive walk of
  `packs/**` already covers the new pack directories once the JSON files exist.
- Loader regression: `resolvePack`/`loadPack` on all four new refs throws no `PackError`.
- Each pack's test prints its `checkedAgainst(pack)` label (R15.7), built from the function, never
  typed by hand.

**Gate**: `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/rulepacks`,
`npx tsc -b`, `npx biome check packages/rulepacks`, `./scripts/landing-checks.sh --fast` (R19.1), all
in the existing `vitest` project — no new vitest config (R19.2).

## Handoff to pre-flight (M2-21)

The Payment_Context fields the Nordic_Packs' `when` conditions read, for M2-21 to populate from the
payment file per transaction:

| Field | Source | Notes |
|---|---|---|
| `form` | derived from the address via `formOf()` when the caller states none; `EvaluationContext.form` overrides when the caller (e.g. an export's target form) states it | Not read from the payment file directly — it is a property of the address being evaluated, or the export target |
| `serviceLevel` | `SvcLvl/Cd` of the payment | Drives `serviceLevel` and `notServiceLevel` conditions (Danske's SEPA/non-SEPA pairing, Handelsbanken's SEPA-from-SE/NO/GB rule) |
| `debtorCountry` | the debtor's country | Drives `crossBorder` (derived as `debtorCountry !== creditorCountry` when both known) and the Handelsbanken `debtorCountry: ["SE","NO","GB"]` / `["US"]` rules |
| `creditorCountry` | the creditor's country | Drives `crossBorder` and Danske's `beneficiary-address-required` 17-country list |
| party role | which party (`debtor`, `creditor`, `ultimate_debtor`, `ultimate_creditor`, …) the address belongs to | Selects which rules' `parties` list includes it |
| `currency` | the payment currency | Read by any rule carrying a `when.currency` condition (none in these four packs, but present in the Evaluator's general shape) |

"Payment type" (e.g. SEPA vs. Fedwire US vs. BACS) has **no dedicated field**: it is expressed entirely
through the combination of `serviceLevel`/`notServiceLevel`, `crossBorder`, `debtorCountry` and
`creditorCountry` already listed above (R17.2) — M2-21 does not need to compute or pass a separate
payment-type enum; it only needs to fill these six fields correctly per transaction.

## Risks

- **Hot file coordination**: `packages/rulepacks/schema.ts` and `packages/core/src/rules/evaluate.ts`
  are both named hot files in the structure steering. This ticket's only schema/evaluator changes are
  the `required-elements` params shape (in the vocabulary file, not `schema.ts` itself) and the
  as-built confirmation that `debtorCountry`/`creditorCountry`/`notServiceLevel` already exist — if
  M2-09 (continental banks) or another concurrent ticket is also touching `evaluate.ts` or
  `schema.ts`, coordinate before merging to avoid a silent re-introduction of a key this ticket already
  relies on being present.
- **`ifAddressPresent` default**: defaulting to `false` keeps every existing rule in
  `cbpr-plus-generic@1.0.0`, `_test@0.0.1` and `_test-child@0.0.1` byte-for-byte unaffected (R1.12) —
  any pack wanting the new behavior must opt in per rule.
- **Nordea's stated-date status read of R3.3 vs. the general rule of R13.2**: flagged above; if a
  reviewer reads R13.2 as a strict date comparison (not "source predates the deferral announcement"),
  the `2026-11` entry would need re-examination once the actual calendar relationship to 27 Aug 2026 is
  reconsidered — this design follows R3.3's explicit instruction for this one entry.
- **Fixture volume**: four packs × (5–14 own rules each) × 2 versions (where declared) × up to 3 forms
  × pass/fail makes for a sizable fixture set; M2-07's established pattern (one `fixtures/*.json` file
  per rule family, e.g. `forms.json`, `practice.json`) is recommended to keep each file reviewable,
  left to the implementing task's judgment.

## As-built notes (M2-08)

Review edits by Claude Code after implementing the tasks. Kiro wrote this spec while the code was being
written, so a few passages describe files mid-change.

- **Decision A and Risks: the conditions are new, not "already implemented".** Kiro read `evaluate.ts`
  after the three branches had been added. This ticket added:
  - `debtorCountry`, `creditorCountry` and `notServiceLevel` in core `RuleCondition` and `applies()`;
  - the same three keys in `conditionSchema` (`packages/rulepacks/schema.ts`);
  - `ifAddressPresent` on `required-elements`;
  - the `YYYY-MM` form of `stated_dates[].date`.

  Nothing else in `schema.ts` changed. Unit tests:
  - `packages/core/src/rules/evaluate.test.ts` ("country and excluded service level conditions");
  - `vocabulary/vocabulary.test.ts` (`ifAddressPresent`);
  - `packages/rulepacks/test/loader.test.ts` (month dates).
- **R15.5 wording fixed.** `cover: "own"` means each bank pack covers only its own rules. The generic
  rules stay covered by the generic pack's fixtures.
- **Tests as built.** The shared checks live in `packages/rulepacks/test/helpers/bank-pack.ts`
  (`describeBankPack(ref)`). Each of `test/{nordea,danske,handelsbanken,seb}.test.ts` calls it. It runs:
  - P1 (P-PACK-1);
  - P2 (P-PACK-2), with `numRuns` = max(300, `NUM_RUNS`) = 500;
  - the AC 2 source check: each own `sourceRef` resolves to a pack source with `url`, `docVersion`,
    `retrieved` and a `docs/evidence/sources.json#<id>` entry that has a sha256. A local capture, when
    present, is hashed again and compared;
  - the AC 6 date check.

  There is no separate `no-predated-cutover.test.ts` or `packs-common-shape.test.ts`. The M2-07 date
  guard in `cbpr-plus-generic.test.ts` already scans every pack. The helper checks the common shape
  (`extends`, `effective_from`).
- **Fixtures as built.** Every `expect` is written by hand. All four packs have 0 mismatches and
  0 coverage gaps.

  | Pack | Cases | Evaluations | Versions |
  |---|---|---|---|
  | nordea | 16 | 16 | .09 |
  | danske | 35 | 35 | .03 |
  | handelsbanken | 19 | 38 | .03, .09 |
  | seb | 7 | 14 | .03, .09 |

  A pass case for a rule on the `unstructured` form states `form: "unstructured"` and has the town and
  the country. An address whose form is derived as unstructured never has them.
- **Downstream tests updated**, because new packs are picked up automatically:
  - `apps/mcp/test/golden/{list_packs,tools-list}.json` were refreshed with `UPDATE_GOLDEN=1`. The tools
    list now has the three new condition keys in `explain_rule`'s schema.
  - The `apps/mcp` startup-line test names five bundled packs.
  - `apps/server/test/integration/mapping.test.ts` offers the four new packs.
- **Planted bugs (real runs).**
  - P1, Danske: a copy of the pack with `notServiceLevel` removed from every rule gives 6 mismatches.
    They include `sepa-structured-town-country.fail.no-town` and `sepa-hybrid-max-two-lines.fail`.
    With `creditorCountry` removed, `beneficiary-address-required.pass.not-listed` mismatches. P1 checks
    a fixed fixture set, so it has no seed.
  - P2, seed 808 for every pack. A resolver that appends overrides fails on danske after 11 runs, on
    handelsbanken after 7 and on seb after 7. Nordea overrides no generic rule, so appending and
    replacing give the same result; its test asserts that the property still holds. A resolver that
    loses the inherited `charset` rule fails on nordea after 4 runs, danske after 4, handelsbanken
    after 1 and seb after 1.
- **Not encoded (outside ticket scope):**
  - Nordea's MIG also requires structured or hybrid addresses for SEPA, Request for Transfer and
    Swedish domestic payments.
  - Nordea's character set includes Scandinavian letters. The packs keep `cbpr-plus`.
  - Both are logged to BL-01.
  - Agents (`debtor_agent`, `creditor_agent`) are not among the parties of these rules. SEB needs no
    agent address when a BIC is given, and `RuleAddress` carries no BIC.
- **Danske page date.** The capture says "last updated 17 November 2026". The ticket gives 9 Oct, an
  earlier version of the page.

## Version 1.1.0 (BL-01 7301083196, 2026-12-02)

All four Nordic packs move to `1.1.0` and extend `cbpr-plus-generic@1.1.0`, which drops
`unstructured-max-three-lines` and splits `placeholder-value` (see `.kiro/specs/rule-packs/design.md`,
"Version 1.1.0"). Because the generic three-line rule is gone, SEB's seven-line limit is no longer an
override. In `seb@1.1.0` it is SEB's own rule, `seb-unstructured-max-seven-lines`, with the same check,
params, severity and source. The `1.0.0` packs and their fixtures stay on disk unchanged.

## Version 1.2.0 of `nordea` (BL-01 7312310331, 2026-12-03)

`nordea@1.2.0` sets `charset: "nordea-latin"`, the section 5 set of the captured MIG v1.4
(`nordea-mig-pain001-09`; see `.kiro/specs/rule-packs/design.md`, "Version 1.2.0"). It also adds its
own `charset` rule citing `nordea-mig-pain001-09#5`, replacing the inherited one that cites the CBPR+
guideline. It still extends `cbpr-plus-generic@1.1.0`, so this version changes only the charset. The
new fixture `charset-1.2.0.json` checks that `Göteborg`, `Århus` and `Ærø` pass, and that `ß` and `&`
fail. `Göteborg` still fails under `cbpr-plus` (`nordea@1.1.0`, `cbpr-plus-generic@1.1.0`). The
pickers keep offering `nordea@1.1.0` (`OFFERED_VERSIONS`) until the owner repoints them.

Danske, Handelsbanken and SEB already override `structured-town-country` with `ifAddressPresent: true`,
so `cbpr-plus-generic@1.2.0` would change nothing for them on that rule. Nordea does not override it.
