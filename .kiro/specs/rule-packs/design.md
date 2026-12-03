# Design Document

## Overview

This design implements ticket M2-06: the rule pack schema, the fixed check vocabulary, the
per-message-version element map, the evaluator, the pack loader and the wording guard (pillar P3,
ADR 0009). The rule logic exists once, in `packages/core`, as pure functions. A `Rule_Pack` is JSON
data validated by a zod schema in `packages/rulepacks`; banks differ only in the data they supply, never
in code. No real bank pack is authored here (M2-07/08/09); only the `Test_Pack` used by this spec's
own tests.

The design keeps `packages/core` free of any import from `packages/rulepacks` or any I/O: core
defines the vocabulary, the element map, the evaluator and the placer against a structural
(duck-typed) pack shape. `packages/rulepacks` depends on core, not the other way around, and its
loader produces values assignable to that structural shape after validation and `extends`
resolution.

## Architecture

```mermaid
flowchart LR
    subgraph rulepacks ["packages/rulepacks (I/O, validation)"]
        Schema["schema.ts (zod)"]
        Loader["src/index.ts (Pack_Loader)"]
        Packs["packs/<id>/<version>.json"]
        WordingGuard["test/wording-guard.test.ts"]
    end

    subgraph core ["packages/core/src/rules (pure)"]
        Vocab["vocabulary/*.ts (14 Checks)"]
        ElementMap["element-map.ts"]
        Evaluate["evaluate.ts"]
        Charsets["charsets.ts"]
        CountryCodes["country-codes.ts"]
        Text["text.ts"]
    end

    Packs --> Schema --> Loader
    Loader -->|EvaluablePack| Evaluate
    Evaluate --> Vocab
    ElementMap --> Evaluate
    Vocab --> Charsets
    Vocab --> CountryCodes
    WordingGuard -.scans.-> Packs
```

- **Dependency direction**: `rulepacks → core`. Core never imports `rulepacks`, zod, or any schema
  type. This satisfies the structure steering ("core is pure, no I/O, no framework/SDK imports") and
  keeps the vocabulary testable without a loader.
- **Data flow**: a JSON file is read and validated by `Pack_Loader`, which resolves `extends` into a
  flat, structural `EvaluablePack`. That object is handed to `evaluate` and `place`, both pure
  functions in core.
- **No DB, no network** in this ticket. `evaluate`/`place` take all their input as arguments.

## Components and Interfaces

### `packages/core/src/rules/vocabulary/` — the Check vocabulary

One file per Check, each exporting a pure function of a fixed shape:

```ts
// vocabulary/types.ts
export const CHECK_IDS = [
  "required-elements", "forbidden-elements", "max-adrline", "min-adrline",
  "adrline-length", "no-duplication", "max-length", "charset",
  "placeholder-value", "country-in-town", "town-is-postcode",
  "address-in-name", "country-code-valid", "address-required-when",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export interface CheckInput {
  readonly address: RuleAddress;
  readonly version: MessageVersion;
  readonly context: RuleContext;
  readonly params: Readonly<Record<string, unknown>>;
}

/** A Check returns zero or more violations; it names no rule or severity (the Evaluator adds those). */
export interface CheckViolation {
  readonly messageKey: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly element?: Element;
}

export type CheckFn = (input: CheckInput) => readonly CheckViolation[];
```

```ts
// vocabulary/index.ts
export const VOCABULARY: Readonly<Record<CheckId, CheckFn>>;
export function paramsSchemaFor(check: CheckId): /* zod schema, for the loader to validate params */ unknown;
```

Each Check file (`required-elements.ts`, `forbidden-elements.ts`, ...) exports:
- its `CheckFn`,
- a params shape documented in a TSDoc comment,
- its own tiny zod params schema, re-exported through `paramsSchemaFor` (so the loader's
  `pack.params_invalid` check stays table-driven and does not special-case each Check).

**Per-Check params** (resolving the gap the requirements leave open — the acceptance criteria name
the Checks but not their params; this is the design's own extrapolation, flagged for review):

| Check | Params | Notes |
|---|---|---|
| `required-elements` | `{ elements: Element[] }` | fails per missing element |
| `forbidden-elements` | `{ elements: Element[] }` | fails per present forbidden element |
| `max-adrline` | `{ max: number }` | fails once if `adrLine.length > max` |
| `min-adrline` | `{ min: number }` | fails once if `adrLine.length < min` |
| `adrline-length` | `{ max: number }` | fails per `AdrLine` entry exceeding `max` |
| `no-duplication` | `{}` | fails per `AdrLine` entry equal (after NFC+trim) to a structured value |
| `max-length` | `{ element: Element; max: number }` | fails if that element's value exceeds `max` |
| `charset` | `{ charsetId: CharsetId }` | fails per field with a code point outside the named charset |
| `placeholder-value` | `{ values: string[], exclude?: element[], listedOnly?: boolean }` | fails per field matching (case-insensitive, trimmed) a listed placeholder such as `"N/A"`, or (unless `listedOnly`) a blank or punctuation-only value |
| `country-in-town` | `{}` | fails if `TwnNm` contains a token that is a known country name/alias |
| `town-is-postcode` | `{}` | fails if `TwnNm` matches a postcode-shaped pattern for the address's country |
| `address-in-name` | `{}` | fails if the party `name` contains a token recognized as a street/number/postcode shape |
| `country-code-valid` | `{}` | fails if `Ctry` is not a valid ISO 3166-1 alpha-2 code |
| `address-required-when` | `{ elements: Element[] }` | same shape as `required-elements`; kept distinct per the ticket's vocabulary list so a pack can express "required only when `when` matches" without a separate mechanism — the conditionality comes entirely from the Rule's `when`, not from the Check itself |

**Assumption flagged**: `address-required-when` and `required-elements` are deliberately given the
same params shape and check logic. The ticket lists them as two Check ids; the difference between them
is editorial only (a pack author picks `address-required-when` to signal intent when the Rule also
carries a `when`), not a difference in runtime behavior. If a reviewer wants different behavior, this
is the place to change it.

**Charsets** (`charsets.ts`):

```ts
export const CHARSET_IDS = ["cbpr-plus", "sepa-latin", "swift-x", "nordea-latin"] as const;
export type CharsetId = (typeof CHARSET_IDS)[number];
export interface Charset {
  readonly id: CharsetId;
  readonly source: { readonly title: string; readonly url: string };
  readonly isAllowed: (codePoint: number) => boolean;
}
export const CHARSETS: Readonly<Record<CharsetId, Charset>>;
```

`swift-x` is the SWIFT `x` character set (the classic FIN charset: Latin letters/digits plus a small
punctuation set). `sepa-latin` is the SEPA-restricted Latin character set from the EPC rulebook.
`cbpr-plus` is CBPR+'s stated charset for structured address fields (Latin script, wider than `swift-x`).
Each `Charset.source` carries a title and URL; the real citation (retrieved date, doc version) lives in
the pack's `sources[]`, since the charset's *name* is referenced by the pack but the citation for *why
this bank uses it* is the pack author's, not core's.

### `packages/core/src/rules/element-map.ts` — the Element_Map and `place`

```ts
export const MESSAGE_VERSIONS = ["pain.001.001.03", "pain.001.001.09", "pain.001.001.12"] as const;
export type MessageVersion = (typeof MESSAGE_VERSIONS)[number];

export type StructuredElement = Exclude<Element, "AdrLine"> | "CareOf" | "UnitNb";

export interface VersionElementMap {
  readonly elements: ReadonlySet<StructuredElement>;
  readonly maxLength: Readonly<Record<StructuredElement, number>>;
  readonly adrLineMaxLength: number; // 70 for all three versions
  readonly adrLineMaxOccurs: number; // 7 for all three versions
}

export const ELEMENT_MAP: Readonly<Record<MessageVersion, VersionElementMap>>;

export interface RuleAddress {
  readonly name?: string;
  readonly fields: Readonly<Partial<Record<StructuredElement, string>>>;
  readonly adrLine: readonly string[];
}

export type Form = "structured" | "hybrid";

export interface PlacedElement {
  readonly element: StructuredElement | "AdrLine";
  readonly value: string;
}

export const PLACEMENT_FINDING_CODES = [
  "length.exceeded",
  "element.unavailable_in_version",
  "element.unavailable_in_form",
  "adrline.limit_exceeded",
  "adrline.duplicates_structured",
] as const;
export type PlacementFindingCode = (typeof PLACEMENT_FINDING_CODES)[number];

export interface PlacementFinding {
  readonly code: PlacementFindingCode;
  readonly element: StructuredElement | "AdrLine";
}

export interface PlaceResult {
  readonly elements: readonly PlacedElement[]; // XSD element order, AdrLine entries last
  readonly findings: readonly PlacementFinding[];
}

export function place(
  address: RuleAddress,
  version: MessageVersion,
  form: Form,
  pack: Pick<EvaluablePack, "messageVersions">,
): PlaceResult;
```

**Element map values** (Requirement 3, verified against the sources the requirements name):

- `.03` (PostalAddress6): `StrtNm` 70, `BldgNb` 16, `PstCd` 16, `TwnNm` 35, `CtrySubDvsn` 35, `Ctry` 2,
  `AdrLine` 70 × 7. `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm`, `DstrctNm` are absent — confirmed by
  both the ticket and `.kiro/steering/iso20022-addresses.md`.
- `.09` (PostalAddress24): the full table in `.kiro/steering/iso20022-addresses.md` — `StrtNm` 70,
  `BldgNb` 16, `BldgNm` 35, `Flr` 70, `PstBx` 16, `Room` 70, `PstCd` 16, `TwnNm` 35, `TwnLctnNm` 35,
  `DstrctNm` 35, `CtrySubDvsn` 35, `Ctry` 2, `AdrLine` 70 × 7. This matches `packages/core/src/elements.ts`
  exactly, so `.09`'s map is a direct re-export of the existing `ELEMENTS`/`ELEMENT_MAX_LENGTH` tables.
- `.12` (PostalAddress27): adds `CareOf` and `UnitNb` to the `.09` set.

**`.12` lengths, verified from the pinned XSD**: the `.12` values below are read from
`schemas/xsd/pain.001.001.12.xsd`, `complexType` `PostalAddress27`:

- `CareOf` `Max140Text` (140), `StrtNm` `Max140Text` (140), `BldgNb` `Max16Text` (16),
  `BldgNm` `Max140Text` (140), `UnitNb` `Max16Text` (16), `PstCd` `Max16Text` (16),
  `TwnNm` `Max140Text` (140), `TwnLctnNm` `Max140Text` (140), `DstrctNm` `Max140Text` (140),
  `CtrySubDvsn` `Max35Text` (35), `Ctry` `CountryCode` (2), `AdrLine` `Max70Text` (70) × 7.
- `Dept`, `SubDept`, `Flr` and `Room` are `Max70Text` (70). `PstBx` is `Max16Text` (16).

The `element-map.ts` entry for `.12` records this file and `complexType` as its citation next to the table.

**`place` semantics** (resolves the gaps the ticket leaves implicit):

1. If `version` lacks the element → only eligible for `AdrLine` overflow; eligibility requires all of:
   `form === "hybrid"`, `pack.messageVersions[version].adrLineOverflow === true`, fewer than 2 `AdrLine`
   already placed, the value's length ≤ `adrLineMaxLength` (70), and the value does not duplicate (NFC +
   trim equal) any structured value already placed. If eligible, place in `AdrLine`. If not eligible
   because of overflow/structured-form, finding `element.unavailable_in_version`. (An over-length value
   that would otherwise overflow into `AdrLine` is `length.exceeded`, not `unavailable_in_version` — length
   is checked before version-fit, per §below.)
2. If `version` has the element → check length first: value longer than `maxLength[element]` → finding
   `length.exceeded`, value is **not placed** (over-length is never output, confirming Requirement 4.5's
   "unshortened or not at all" as "not at all" — the stricter, never-truncate-compatible reading, since
   outputting a value longer than its element's XSD maxLength would make the file schema-invalid, which
   contradicts P3/pre-flight's purpose). Otherwise the value is placed unchanged.
3. Input `AdrLine` entries in `form === "structured"` → finding `element.unavailable_in_form` (structured
   form has no `AdrLine` to place free text into); the value is not placed.
4. In `form === "hybrid"`, input `AdrLine` entries placed in excess of 2 → finding `adrline.limit_exceeded`
   for the excess entries, not placed. An `AdrLine` entry equal to a structured value (after NFC+trim) →
   finding `adrline.duplicates_structured`, not placed.
5. `TwnNm` and `Ctry` are always placed from `fields` directly (never go through the overflow path) in
   hybrid form, consistent with Requirement 4.9.
6. Output element order is `ELEMENTS` order (shared with `packages/core/src/elements.ts` for `.09`/`.12`;
   `.03`'s subset in the same relative order) with all `AdrLine` entries last, in input order.

**Resolved: `length.exceeded` vs. "shorten"**. Requirement 4.5 says the Placer "shall output the value
unshortened or not at all" — i.e., never truncate. This design picks "not at all": an over-length value is
withheld and reported as a finding, never partially output. This matches "never truncate" more strongly
than emitting a too-long string into a field with a declared `maxLength`, and matches P-RULE-3's framing
in the ticket body ("never outputs a value longer than its element's maximum ... over-length is a
finding"). Flagged as a design choice, not stated verbatim by the ticket.

### `packages/core/src/rules/evaluate.ts` — the Evaluator

```ts
export interface ResolvedRule {
  readonly id: string;
  readonly check: CheckId;
  readonly params: Readonly<Record<string, unknown>>;
  readonly parties: readonly string[];
  readonly when?: RuleWhen;
  readonly severity: Severity;
  readonly origin: string; // "<id>@<version>" of the pack that defines this rule
}

export type Severity = "reject" | "strip" | "warn";

export interface RuleWhen {
  readonly serviceLevel?: readonly string[];
  readonly crossBorder?: boolean;
  readonly party?: readonly string[];
  readonly currency?: readonly string[];
}

export interface RuleContext {
  readonly serviceLevel?: string;
  readonly debtorCountry?: string;
  readonly creditorCountry?: string;
  readonly party: string;
  readonly currency?: string;
}

export interface EvaluablePack {
  readonly id: string;
  readonly version: string;
  readonly charset: CharsetId;
  readonly messageVersions: Readonly<
    Record<MessageVersion, { readonly forms: readonly Form[]; readonly adrLineOverflow: boolean }>
  >;
  readonly rules: readonly ResolvedRule[]; // already extends-resolved, inherited rules first
}

export interface Finding {
  readonly ruleId: string;
  readonly check: CheckId;
  readonly severity: Severity;
  readonly messageKey: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly element?: Element;
}

export function evaluate(
  pack: EvaluablePack,
  version: MessageVersion,
  party: string,
  address: RuleAddress,
  context: RuleContext,
): readonly Finding[];

export function checkedAgainst(pack: Pick<EvaluablePack, "id" | "version">): {
  readonly key: "rules.checked_against";
  readonly params: { readonly pack: string; readonly version: string };
};
```

**Evaluator semantics**:

- `pack.rules` is already flattened by the loader: for an extending pack, inherited rules come first
  in the inherited pack's own order, and any rule in the child with the same `id` as a parent rule
  *replaces* the parent's rule in place (keeps the parent's position in the list) rather than
  appending a duplicate. This is what Requirement 5.5 means by "apply the Rules of the inherited
  Rule_Pack together with the Rules of the extending Rule_Pack" when read with Requirement 5.3's
  determinism and 5.4's "a Rule present in the Rule_Pack **or an inherited Rule_Pack**" (so a finding's
  `ruleId` can legitimately point at a parent-defined rule, including one not overridden by the
  child). Flagged as a design choice: the ticket does not say what happens on an id collision between
  parent and child; "child replaces parent in place" is the design's answer, chosen because it is the
  only choice consistent with "override a parent rule by redeclaring its id," a pattern the schema
  (R1.2, `extends`) implies but the acceptance criteria do not spell out.
- Throws `TypeError` if `version` is not a key of `pack.messageVersions` (an evaluate-time programmer
  error, not a Finding — the caller is expected to have already validated the version against the pack,
  e.g. via the loader or the UI's pack/version picker).
- `evaluate` iterates `pack.rules` in that fixed order. A rule applies when: `party` (the party *role*,
  e.g. `"debtor"`/`"creditor"`) is a member of `rule.parties`, and every key present in `rule.when` holds
  against `context` (an absent `when` always holds; an absent key within `when` is vacuously true;
  `crossBorder` is computed by the Evaluator, not read from `context`, as
  `context.debtorCountry !== context.creditorCountry` when both are present, else `false`).
- For each applying rule, the Evaluator calls `VOCABULARY[rule.check]({address, version, context,
  params: rule.params})` and, for every returned `CheckViolation`, emits a `Finding` with `rule.id`,
  `rule.check`, `rule.severity`, the violation's `messageKey`/`params`/`element`.
- Findings are returned **in the fixed order of `pack.rules`**, and within a rule, in the Check's own
  (also fixed) violation order (e.g. `required-elements` reports missing elements in `ELEMENTS` order).
  This, plus every helper function being pure and free of `Date.now()`/randomness/`Object` key
  iteration over caller-supplied objects (all lookups are by explicit key list, never `Object.keys`),
  is what makes P-RULE-1 hold even if the caller passes `context` or `address.fields` with keys in a
  different insertion order.
- **Resolved: `strip` severity behavior.** The acceptance criteria name `strip` as a valid `severity`
  value (R1.8) but never describe its effect. This design treats severity as **metadata the Evaluator
  attaches to a Finding and nothing more** — `evaluate` never removes or mutates a field itself. "Strip"
  describes what a *later* stage (the review/export pipeline, out of scope for M2-06) is expected to do
  with a `strip`-severity Finding: drop that field's value before placement rather than reject the whole
  record or merely warn. M2-06 only needs to carry the distinction through to the Finding; it implements
  no stripping behavior. Flagged as an assumption for the reviewer, since a stripping side effect inside
  `evaluate` would violate P-RULE-1 determinism framing (evaluate returns Findings, it does not also
  mutate the address) and would also be a second, undocumented way to drop a value outside `place`'s
  own rules.

### `packages/rulepacks/schema.ts` — Pack_Schema

```ts
export const PackSchema: ZodType<RawPack>; // z.object({...}).strict()
export type RawPack = z.infer<typeof PackSchema>;
```

Structure (zod, matching Requirement 1 and the ticket verbatim): `id`, `version` (semver string),
`title`, `extends?` (string matching `/^[\w-]+@\d+\.\d+\.\d+$/`), `sources` (non-empty array of
`{url, title, docVersion, retrieved, evidence}`), `effective_from` (ISO date string or literal
`"not_set"`), `stated_dates?` (array of `{date, scope, sourceRef, status: "confirmed" |
"predates_deferral"}`), `messageVersions` (object keyed by the three `MessageVersion`s, each
`{forms: Form[], adrLineOverflow: boolean}`), `charset` (one of `CHARSET_IDS`, imported from core),
`rules` (array of `{id, check: CheckId, params, parties: string[], when?, severity: Severity, sourceRef,
note}`).

- `check` and `charset` are validated against `CHECK_IDS`/`CHARSET_IDS` imported from
  `@4x35/core`, so the vocabulary stays the single source of truth the schema defers to (R1.9,
  `packages/rulepacks` depends on `packages/core`, never the reverse).
- `params` is `z.record(z.unknown())` at the schema layer; the *shape* per Check (the table above) is
  validated separately by the loader via `paramsSchemaFor(rule.check)`, because zod's discriminated
  unions would require the schema file to import every Check's params schema and hard-code the
  `check → params` pairing twice (once in core, once in the schema) — instead the loader does this one
  combined pass, producing a single `pack.params_invalid` failure site (Requirement 6.5).
- `note` has no structural validation beyond non-empty string; "no copied guide text" is a review-time,
  not schema-time, concern (R1.10), out of scope for an automated check in this ticket.

### `packages/rulepacks/src/index.ts` — Pack_Loader

```ts
export const PACK_ERROR_CODES = [
  "pack.not_found", "pack.schema_invalid", "pack.unknown_check", "pack.params_invalid",
  "pack.sources_missing", "pack.rule_source_missing", "pack.rule_source_unresolved",
  "pack.effective_from_invalid", "pack.stated_date_status_missing", "pack.extends_cycle",
] as const;
export type PackErrorCode = (typeof PACK_ERROR_CODES)[number];

export class PackError extends Error {
  readonly code: PackErrorCode;
  readonly packRef?: string; // "<id>@<version>", when known
}

export function loadPack(id: string, version: string): EvaluablePack; // throws PackError
export function checkAllPacks(packsDir?: string): { readonly ok: boolean; readonly errors: readonly { packRef: string; code: PackErrorCode }[] };
```

**Loader algorithm and where each error code fires** (Requirement 6, resolving the ticket's open
ordering):

1. Read `packages/rulepacks/packs/<id>/<version>.json`. Missing file → `pack.not_found`.
2. Parse JSON, validate with `PackSchema`. Any zod failure → `pack.schema_invalid` (this single code
   covers every *structural* defect: missing required key, wrong type, bad semver, bad `when` shape,
   etc. — the ticket lists `effective_from`/`stated_dates.status` as their own codes, so those two
   checks are pulled out of the schema and run as explicit post-parse checks, below, rather than
   folded into `schema_invalid`, even though a zod refinement *could* catch them — this keeps each of
   the ticket's eleven codes independently testable with its own fixture).
3. Post-parse, before `extends` resolution, on the raw pack:
   - `sources.length === 0` → `pack.sources_missing`.
   - `effective_from` not `"not_set"` and not a valid ISO date string → `pack.effective_from_invalid`.
   - any `stated_dates[i]` missing `status` → `pack.stated_date_status_missing`.
   - any `rules[i].sourceRef` missing/empty → `pack.rule_source_missing`.
   - any `rules[i].sourceRef` not matching an entry in `sources` (by the `sourceRef` ↔ source identity
     convention: `sourceRef` equals a `sources[j].url`) → `pack.rule_source_unresolved`.
   - any `rules[i].check` not in `CHECK_IDS` → `pack.unknown_check` (defense in depth: the schema
     already restricts `check` to `CHECK_IDS`, so this fires only if the vocabulary and schema version
     ever drift; kept as its own loader-level check per Requirement 6.4 naming it as a *loader*
     responsibility, not only a schema one).
   - any `rules[i].params` failing `paramsSchemaFor(rules[i].check)` → `pack.params_invalid`.
4. Resolve `extends`: follow the `<id>@<version>` chain, loading each ancestor with this same
   algorithm (so a malformed ancestor surfaces its own code, attributed to the ancestor's `packRef`).
   Track visited `<id>@<version>` pairs; revisiting one → `pack.extends_cycle`.
5. Flatten rules: ancestor rules (oldest first) then this pack's own rules, with same-`id` overrides
   replacing the ancestor's entry in place (see Evaluator section). Each `ResolvedRule.origin` records
   the `<id>@<version>` of the pack that *defines* the effective rule (the overriding pack if
   overridden).
6. Return the flattened `EvaluablePack`.

`checkAllPacks` walks `packages/rulepacks/packs/**/*.json`, calls `loadPack` on each, and is what
`packs:check` (an npm script in `packages/rulepacks/package.json`, Requirement 6.13/6.14) runs; it
exits 0 only if every pack (including `_test`) loads without a `PackError`.

**`sourceRef` resolution convention** (gap not stated by the ticket, resolved here): `sourceRef` is
the `url` of the matching `sources[]` entry, since `url` is the only field in a `sources[]` entry
guaranteed unique and stable; `title` can repeat (e.g. two citations of the same guide at different
retrieval dates would need different URLs, e.g. a fragment, to be distinguishable). If a pack needs two
distinct citations to the same URL, it cannot — flagged as a limitation, acceptable for M2-06 since the
real packs (M2-07+) are out of scope here.

### `packages/rulepacks/packs/_test/0.0.1.json` — Test_Pack

A minimal valid pack exercising every Check once (so Requirement 8.2's "a unit test with a passing
and a failing case" per Check can reuse one shared fixture pack rather than fourteen bespoke ones),
all three message versions, `hybrid` and `structured` forms, and one rule with a non-trivial `when`
(e.g. `serviceLevel`). It has no `extends` (a second fixture pack, `_test-child/0.0.1.json`, is added
for the `extends`/override property tests and the `extends_cycle` loader test, which needs at least
two packs referencing each other).

### `packages/rulepacks/test/wording-guard.test.ts` — Wording_Guard

```ts
export const FORBIDDEN_PHRASES = [
  "will be accepted", "will accept", "will reject", "will be rejected", "guaranteed",
] as const;
export function scanForForbiddenWording(
  globs: readonly string[],
): readonly { readonly file: string; readonly phrase: string }[];
```

Scans `packages/rulepacks/packs/**` and `apps/web/src/i18n/**` (text files only, case-insensitive
substring match) and fails the test with the file and phrase named in the assertion message if any
match is found (Requirement 7.1–7.2). A fixture file under the test's own fixtures directory
(not the scanned trees) containing `"the bank will accept"` is used for the test that proves the guard
fails when it should (Requirement 7.4) — added temporarily to a *copy* of the scanned glob's fixture
input within the test, not to the real `packs/` or `i18n/` trees.

## Data Models

```mermaid
classDiagram
    class EvaluablePack {
        +id: string
        +version: string
        +charset: CharsetId
        +messageVersions: Record~MessageVersion, VersionSpec~
        +rules: ResolvedRule[]
    }
    class ResolvedRule {
        +id: string
        +check: CheckId
        +params: object
        +parties: string[]
        +when?: RuleWhen
        +severity: Severity
        +origin: string
    }
    class RuleAddress {
        +name?: string
        +fields: Partial~Record~StructuredElement, string~~
        +adrLine: string[]
    }
    class Finding {
        +ruleId: string
        +check: CheckId
        +severity: Severity
        +messageKey: string
        +params: object
        +element?: Element
    }
    class PlacementFinding {
        +code: PlacementFindingCode
        +element: StructuredElement|"AdrLine"
    }
    EvaluablePack "1" *-- "many" ResolvedRule
    ResolvedRule --> Finding : produces
    RuleAddress --> PlacementFinding : place() produces
```

`RawPack` (the zod-inferred type in `packages/rulepacks/schema.ts`) and `EvaluablePack` (the
structural core type) are deliberately different types: `RawPack` is the on-disk shape before
`extends` resolution (its `rules` are only its own, not flattened); `EvaluablePack` is what `evaluate`
and `place` consume. The loader's final step is the `RawPack → EvaluablePack` conversion. This
separation is what keeps core's types free of any zod/schema dependency while still letting
`packages/rulepacks`' output be assignable to core's input type without a cast — `loadPack`'s return
type is declared as `EvaluablePack` (imported from `@4x35/core`), not re-declared locally.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

All five properties are implemented in `packages/rulepacks/test/rules.property.test.ts` (as built: they
run over the loaded test packs `_test@0.0.1` and `_test-child@0.0.1`), each as exactly
one fast-check test (`numRuns: max(500, FC_NUM_RUNS)`, per Requirement 8.1's "at least 500 runs"), using domain
arbitraries defined alongside the test (never bare `fc.string()`):

- `arbAddressLine()`: produces strings built from Unicode letter blocks across CJK, Devanagari, Arabic,
  Cyrillic and Latin-with-diacritics, interleaved with whitespace runs of 1–4 spaces, tabs (`\t`) and
  non-breaking spaces (`\u00A0`), each string independently normalized to NFC or left as NFD via
  `fc.constantFrom("NFC", "NFD")` composed with `.normalize(...)`, at lengths drawn from
  `fc.constantFrom(13, 14, 15, 16, 17, 18, 19, 33, 34, 35, 36, 37, 68, 69, 70, 71, 72)` biased toward
  15/16/17, 34/35/36 and 69/70/71 (the field-limit boundaries named in the specs steering).
- `arbRuleAddress()`: builds a `RuleAddress` from `arbAddressLine()` for each structured field (each
  field present with some probability) and 0–4 `AdrLine` entries from the same generator.
- `arbMessageVersion()`, `arbForm()`, `arbSeverity()`: `fc.constantFrom(...)` over the fixed id lists.
- `arbEvaluablePack()`: builds a small pack (1–5 rules drawn from `CHECK_IDS`, random `parties`/`when`,
  optionally one level of `extends` with one overriding rule) over the `Test_Pack` shape.
- `arbRuleContext()`: random `serviceLevel`, ISO-alpha-2-shaped `debtorCountry`/`creditorCountry`
  (sometimes equal, sometimes not, to exercise `crossBorder` both ways), `party`, `currency`.

### Property 1: Evaluation is deterministic (P-RULE-1)

FOR ALL Rule_Packs, message versions, parties, addresses and Contexts, THE Evaluator SHALL satisfy:
calling `evaluate` twice with the same (deep-equal) arguments — including a structurally-equal copy of
`context` and `address.fields` with their keys enumerated in a different insertion order — returns
deep-equal `Finding` arrays in the same order.

**Validates: Requirements 5.3**

### Property 2: Every finding names a known rule and check (P-RULE-2)

FOR ALL Rule_Packs (including those with `extends`), message versions, parties, addresses and Contexts,
THE Evaluator SHALL satisfy: every `Finding` it returns has a `ruleId` equal to the `id` of some rule in
`pack.rules` (the flattened, extends-resolved set) and a `check` that is a member of `CHECK_IDS`.

**Validates: Requirements 5.1, 5.4, 5.5**

### Property 3: Placed values are never lengthened, shortened or truncated (P-RULE-3)

FOR ALL `RuleAddress` values, message versions, forms and packs, THE Placer SHALL satisfy: for every
`PlacedElement` in `place(...).elements`, the output value's length (Unicode code points) is less than
or equal to that element's maximum length, and the output value is never a strict prefix or other
truncation of the corresponding input value (it is either the exact input value or absent); and for
every corresponding input value whose length exceeds its element's maximum, `place(...).findings`
contains a `length.exceeded` finding for that element and no `PlacedElement` for it appears in
`elements`.

**Validates: Requirements 4.5, 4.10**

### Property 4: `.03` never outputs the six absent elements (P-RULE-4)

FOR ALL `RuleAddress` values (including ones that set `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` or
`DstrctNm`), forms and packs, THE Placer SHALL satisfy: when `place` is called with
`version = "pain.001.001.03"`, no `PlacedElement` in the result's `elements` has `element` equal to any
of `BldgNm`, `Flr`, `PstBx`, `Room`, `TwnLctnNm` or `DstrctNm`.

**Validates: Requirements 4.11, 3.2**

### Property 5: Hybrid output respects the `AdrLine` limit and never duplicates structured content (P-RULE-5)

FOR ALL `RuleAddress` values and packs, THE Placer SHALL satisfy: when `place` is called with
`form = "hybrid"`, the number of `PlacedElement`s with `element = "AdrLine"` in the result is at most 2,
and no such `AdrLine` value is equal (after NFC normalization and trimming) to the value of any
structured `PlacedElement` in the same result.

**Validates: Requirements 4.7, 4.8, 4.12**

### Redundancy review across properties

- P3 and P4 both constrain `place`'s output but over disjoint concerns (length vs. element presence for
  a specific version) and are not combinable: P3 is a per-element length invariant that holds for every
  version, P4 is a per-version element-exclusion invariant independent of length. Keeping them separate
  keeps each test's planted bug (below) isolated to one mechanism.
- P5's "at most 2 `AdrLine`" and "no duplication" could be split into two properties, but the ticket
  names both halves as one property (P-RULE-5) and they share the same arbitrary and the same call to
  `place`; splitting them would duplicate the test setup for no added detection power, so they stay
  combined, matching the ticket's own framing.
- P1 (determinism) and P2 (traceable findings) are not redundant: P1 says *the same* findings come back
  every time; P2 says *each* finding is individually well-formed. A buggy `evaluate` that returned an
  empty array every time would vacuously satisfy P2 while still being wrong in a way P1's companion unit
  tests (not properties) would catch via a specific non-empty expectation — but as pure properties over
  arbitrary input, P1 and P2 test independent failure modes (nondeterminism vs. dangling references) and
  both are kept.

### Planted-bug record (as built)

Each property is a function of the implementation. The test runs it on the real code and then on one
planted wrong implementation with a fixed seed. It asserts that fast-check fails, and prints the
counterexample.

| Property | Planted bug | Seed | Caught after |
|---|---|---|---|
| P1 (P-RULE-1) | findings re-sorted by the caller's `address.fields` key order | 6101 | 2 runs |
| P2 (P-RULE-2) | `ruleId` replaced by the check id | 6102 | 1 run |
| P3 (P-RULE-3) | over-length values truncated to the element maximum before placing | 6103 | 1 run |
| P4 (P-RULE-4) | `DstrctNm` passed through whatever the version | 6104 | 1 run |
| P5 (P-RULE-5) | every input `AdrLine` kept in hybrid form | 6105 | 1 run |

The real code passed all five at 500 runs, and in six repeat runs at 2,000 runs with random seeds.

### As-built notes (Claude Code review, 2026-11-29)

- Each source carries an `id`. A rule's `sourceRef` (and a stated date's) is `<source id>` or
  `<source id>#<locator>`, and must name a source of the pack or of an ancestor
  (`pack.rule_source_unresolved`). `packs:check` also checks that every `evidence` path exists under
  `docs/evidence/`, and that a `sources.json#<id>` anchor is listed in that file.
- The loader codes are `PACK_ERROR_CODES` in `packages/rulepacks/src/index.ts`. Besides the codes
  above, it has `pack.json_invalid` and `pack.identity_mismatch` (the file's id or version differs
  from its path).
- The cycle test uses an in-memory reader (`resolvePack(ref, reader)`). A real cycle under `packs/`
  would fail `packs:check`.
- The test packs are `_test@0.0.1`, with one rule per check, and `_test-child@0.0.1`, which extends
  it. The child overrides `hybrid-two-lines` in place and appends `street-required-in-eur`.
- Placement findings carry `code`. Their message key is `rules.placement.<code, with the dot as an
  underscore>`. Check messages are `rules.check.<id, with dashes as underscores>`.
- The messages live in the single web catalogue `apps/web/src/i18n/en.json`, under `rules.*`. M1-07
  keeps one catalogue (BL-01 7184280744), so there is no per-namespace `en/rules.json`.
- Charsets: `sepa-latin` is verified against `boi-pain001-09-structure`. `swift-x` and `cbpr-plus`
  are `verified: false`: no public copy is captured (BL-01).

## Error Handling

- **Loader errors** (`PackError`, one of the ten `PACK_ERROR_CODES`): thrown, never silently swallowed.
  `checkAllPacks` catches them per pack and aggregates into its `errors` array so `packs:check` can
  report every bad pack in one run rather than failing on the first.
- **Evaluator misuse**: `evaluate` throws `TypeError` for a `version` absent from `pack.messageVersions`
  — a programmer error (caller passed a version the pack never declared), not a recoverable `Finding`.
  Everything else `evaluate` can be given (an unknown `party`, an empty `rules` array, missing `context`
  fields) degrades to "no rules apply" / "condition does not hold," returning `[]`, never throwing.
- **Placer**: `place` never throws for a well-typed `RuleAddress`; every failure mode becomes a
  `PlacementFinding`. This mirrors the product rule "nothing is invented... stays empty and goes to
  review" — a value that cannot be placed is reported, not dropped silently.
- **Wording guard**: a scan failure is a test failure (CI red), not a thrown error the app handles at
  runtime; this check exists only in the test suite.

## Testing Strategy

**Unit tests** (Requirement 8.2–8.5), one file per concern, example-based:

- `vocabulary/*.test.ts` — one passing and one failing case per Check (14 files/Checks ×2 cases),
  verifying each Check's `messageKey` and that its i18n key exists in `apps/web/src/i18n/en.json`
  (a small test iterates `CHECK_IDS` and asserts a key exists per id, rather than one assertion per
  file, to catch a missing translation even if a Check's own unit test forgets to check for it).
- `element-map.test.ts` — the two placement examples named in Requirement 8.3/8.4 (`.03` hybrid with
  overflow allowed places `DstrctNm` into `AdrLine`; `.03` hybrid with overflow disallowed, and `.03`
  structured, both return `element.unavailable_in_version`), plus one example per other
  `PlacementFindingCode` (length exceeded, form mismatch, adrline limit, adrline duplication).
- `packages/rulepacks/test/loader.test.ts` — one fixture pack and one test per `PackErrorCode`
  (Requirement 8.5: ten error codes × one test each, plus the happy path and the `extends`-resolution
  happy path using `_test` + `_test-child`).
- `packages/rulepacks/test/wording-guard.test.ts` — the pass case (current `packs/`/`i18n/` trees) and
  the Requirement 7.4 fail case (temporary fixture copy with the forbidden phrase injected).
- `packages/rulepacks/test/pack-schema.test.ts` — schema-level examples for each structurally-invalid
  shape that should produce `pack.schema_invalid` (separate from the loader's own-error-code tests,
  which use already-valid-shape packs with a semantic defect).

**Property tests** (Requirement 8.1), exactly one fast-check test per property, in
`packages/rulepacks/test/rules.property.test.ts` (arbitraries in `packages/rulepacks/test/arbitraries.ts`):

- Tagged `**Feature: rule-packs, Property N: <property name>**` in a comment above each test.
- Test names contain the property id, e.g. `test("P-RULE-1: evaluation is deterministic", ...)`.
- `numRuns: 500` passed explicitly in each test's fast-check config (the ticket's minimum).
- Each property's planted-bug counterexample/seed is recorded in `tasks.md` by its implementing task,
  not fabricated here.

**Why PBT applies here**: every property targets a pure function (`evaluate`, `place`) with no I/O,
over a large structured input space (addresses, packs, contexts) where round-trip/invariant-style
properties (never lengthen/shorten, never include an excluded element, never exceed a count) are the
natural specification — this is squarely the "parsers, data transformations, business logic" case PBT
is built for, not IaC, UI rendering or CRUD. The loader and wording guard remain example-based because
they are about specific, named error codes and fixed string scans, not universal input-shape properties.

## CBPR+ generic pack

This section covers Requirement 10 (ticket M2-07). It adds the first real Rule_Pack,
`cbpr-plus-generic@1.0.0`, one small extension to the rule condition, one optional parameter on an
existing Check, two shared test helpers and two guard tests. Nothing above this section changes. The
pack is data only. Every rule is an entry of the existing Vocabulary, and bank packs (M2-08, M2-09) extend
this pack with `extends: "cbpr-plus-generic@1.0.0"` and add only their differences.

### Pack contents

- **Sources** (R10.1): `pmpg-hybrid-grace-period-guide` (Dec 2025), `epc153-22-v2-1-addresses` (v2.1),
  `betaalvereniging-structured-address`, `finance-finland-payments-guide-2025` (2025),
  `geonames-postal-codes`, `clearstream-cbpr-camt052-usage-guideline` and `bofa-camt052-reference-guide`.
  Each has `url`, `docVersion`, `retrieved`, an `evidence` path under `docs/evidence/` and its entry in
  `docs/evidence/sources.json`. A rule's `sourceRef` is `<source id>#<locator>`, as in the as-built notes above.
- **Message versions** (R10.2): `pain.001.001.03`, `.09` and `.12`, each with forms `structured` and
  `hybrid`. `adrLineOverflow` is set per version in the pack file. It does not matter to any rule here.
- **Parties** (R10.3): every rule lists `debtor`, `creditor`, `ultimate_debtor` and `ultimate_creditor`.
- **Dates** (R10.20, R10.21): `effective_from` is `not_set` and the pack has no `stated_dates`. No title,
  note or other text carries a date presented as the Swift cutover. Swift deferred the removal of
  unstructured addresses on 27 Aug 2026 and has not set a new one.

### Decision 1: the `when.form` condition

Three of the rules apply only to one address form (structured, hybrid or unstructured), and the existing
`when` keys (`serviceLevel`, `crossBorder`, `party`, `currency`) cannot express that. The design adds one key.

- `RuleCondition.form?: readonly ("structured" | "hybrid" | "unstructured")[]` in core `evaluate`, and the
  same key in `conditionSchema` in `packages/rulepacks/schema.ts`. Those are the only two edits to
  existing files. A rule without `form` behaves as before, so `_test` and `_test-child` are unchanged.
- `EvaluationContext.form?` lets the caller state the form. It is the form the user chose as target for
  an export, so it takes precedence.
- `formOf(address): "structured" | "hybrid" | "unstructured"` is exported from core and used when the
  caller states no form:
  1. no non-blank `AdrLine` entry: `structured`;
  2. at least one non-blank `AdrLine` entry and at least one non-blank structured value: `hybrid`;
  3. at least one non-blank `AdrLine` entry and no structured value: `unstructured`.
  "Blank" means empty after trimming whitespace, including non-breaking spaces. "Structured value" means
  any entry of `fields`, other than `name`.
- The condition holds when the resolved form is in `when.form`. An absent `form` key is vacuously true,
  like the other keys. `formOf` is pure and deterministic, so P-RULE-1 is unaffected.
- The two forms in `messageVersions[v].forms` stay `structured` and `hybrid`. `unstructured` exists only
  as a rule condition so that the pack can lint a legacy address without declaring it a valid target form.

### Decision 2: `town-is-postcode` gains `compareWith`

The existing Check compares `TwnNm` with the postcode. The PMPG "do not" list also covers a town that
repeats the street, so the Check takes an optional param:

- `compareWith?: ("PstCd" | "StrtNm")[]`, default `["PstCd"]`. Existing packs that pass no param
  evaluate as before.
- When `TwnNm` equals (after NFC, trim and case folding) the value of a listed element, the Check returns
  a violation. The reason param is `equals_postcode` for `PstCd` and `equals_street` for `StrtNm`. If
  both match, the violations follow the order of `compareWith`.
- `paramsSchemaFor("town-is-postcode")` accepts `{}` or `{compareWith: [...]}` and rejects any other
  element name with `pack.params_invalid`.

### Decision 3: charset verification

`cbpr-plus` and `swift-x` were `verified: false` in M2-06 because no public copy was captured. Two public
captures now cover them:

- The Bank of America camt.052 reference guide (`bofa-camt052-reference-guide`) verifies the SWIFT FIN X
  list and the additional characters.
- The Clearstream-hosted CBPR+ camt.052 usage guideline (`clearstream-cbpr-camt052-usage-guideline`)
  verifies the additional characters for `cbpr-plus`.

Both charsets move to `verified: true` in the data of `charsets.ts`, each with its source id and the
evidence path. The `isAllowed` lists are re-checked against the captures by a unit test that reads the
character lists from the captured text. The test is skipped, with a message, when the captures are absent
from the checkout (they are uncommitted, see Decision 7). The `charset` rule of this pack uses `cbpr-plus`
and says in its `note` that the list comes from the two captures.

### Decision 4: severity table

The severity of each rule follows the wording class of its source. A requirement stated as mandatory or
not allowed gives `reject`. A "do not" practice recommendation gives `warn`. The reason is also written in
the rule's `note`, as one paraphrased line. The `Rule` column is the rule `id`.

| Rule | Check | Params | Severity | Wording class | sourceRef |
|---|---|---|---|---|---|
| `structured-town-country` | `required-elements` | `[TwnNm, Ctry]` | reject | mandatory | `epc153-22-v2-1-addresses#4` |
| `structured-no-adrline` | `forbidden-elements` | `[AdrLine]` | reject | not allowed | `epc153-22-v2-1-addresses#4` |
| `hybrid-town-country` | `required-elements` | `[TwnNm, Ctry]` | reject | mandatory | `pmpg-hybrid-grace-period-guide#2` |
| `hybrid-max-two-lines` | `max-adrline` | `2` | reject | mandatory | `pmpg-hybrid-grace-period-guide#2` |
| `hybrid-line-length` | `adrline-length` | `70` | reject | mandatory | `pmpg-hybrid-grace-period-guide#2` |
| `no-duplication` | `no-duplication` | none | reject | not allowed | `epc153-22-v2-1-addresses#5` |
| `unstructured-max-three-lines` | `max-adrline` | `3` | warn | do-not practice | `pmpg-hybrid-grace-period-guide#3` |
| `unstructured-line-length` | `adrline-length` | `35` | warn | do-not practice | `pmpg-hybrid-grace-period-guide#3` |
| `placeholder-value` | `placeholder-value` | `[N/A, NA, NOTPROVIDED, UNKNOWN, -, ., 999077]` | warn | do-not practice | `pmpg-hybrid-grace-period-guide#2` (999077: `geonames-postal-codes`, named in the note) |
| `country-in-town` | `country-in-town` | English country names | warn | do-not practice | `pmpg-hybrid-grace-period-guide#2` |
| `town-is-postcode` | `town-is-postcode` | `compareWith [PstCd, StrtNm]` | warn | do-not practice | `pmpg-hybrid-grace-period-guide#3` |
| `address-in-name` | `address-in-name` | `elements [StrtNm, PstCd]` | warn | do-not practice | `pmpg-hybrid-grace-period-guide#3` |
| `country-code-valid` | `country-code-valid` | none | reject | mandatory | `betaalvereniging-structured-address` |
| `charset` | `charset` | `cbpr-plus` | reject | mandatory | `clearstream-cbpr-camt052-usage-guideline` |

Form conditions: `structured-town-country` and `structured-no-adrline` use `when.form: ["structured"]`.
The four `hybrid-*` and `no-duplication` rules use `when.form: ["hybrid"]`. The two `unstructured-*` rules
use `when.form: ["unstructured"]`. The other seven rules carry no `when.form` and apply to any form.

Notes on individual rows:

- `999077` (as built: part of `placeholder-value`, not a separate rule) is listed because the GeoNames record for Hong Kong holds `999077` as a postcode
  although Hong Kong has no postcodes (`docs/evidence/datasets.md` section 5). A dataset value is never
  auto-approved, so the rule warns on the value in any element.
- `unstructured-*` rules are `warn` because the source treats long unstructured lines as a practice to
  move away from during the grace period. They are not `reject`, and they carry no date.
- `country-in-town` takes English country names as data in `params`. The Check does not guess names that
  are not listed, so a miss is a false negative and never a false finding.

### Decision 5: fixture format

Fixtures are JSON files at `packages/rulepacks/packs/<id>/fixtures/*.json`. They are synthetic, with
fictional parties and addresses, and sit beside the pack that they test.

```ts
interface FixtureFile {
  readonly pack: string;                 // "<id>@<version>", for example "cbpr-plus-generic@1.0.0"
  readonly cases: readonly FixtureCase[];
}

interface FixtureCase {
  readonly id: string;                   // unique in the pack, for example "country-in-town.fail.france"
  readonly rule: string;                 // the rule this case covers, as pass or fail
  readonly versions?: readonly MessageVersion[]; // default: every version the pack declares
  readonly party: Party;
  readonly form?: "structured" | "hybrid" | "unstructured"; // sets context.form when present
  readonly context?: Partial<RuleContext>;
  readonly address: {
    readonly name?: string;
    readonly fields: Readonly<Partial<Record<StructuredElement, string>>>;
    readonly adrLine: readonly string[];
  };
  readonly expect: readonly string[];    // rule ids
}
```

`expect` is the exact multiset of rule ids that the whole resolved pack yields for the case, on every
listed version. A case is a passing case for its `rule` when `expect` does not contain that rule id, and a
failing case when it does. A fixture therefore has to be clean for every other rule, or list the other
rules it triggers. The loader of fixtures validates the file shape with zod in the test helper and fails
on an unknown rule id, a duplicate case id or a `pack` that does not match the loaded pack.

### Decision 6: shared helpers for bank packs

Both helpers live under `packages/rulepacks/test/helpers/` and take the pack reference as an argument, so
M2-08 and M2-09 call them without copying code.

- `pack-fixtures.ts` exports `checkPackFixtures(ref)`. It loads the pack and its fixtures, computes the
  coverage table, evaluates every case and returns `{coverage, mismatches}`. The pack test asserts that
  both are clean. It is run by `packages/rulepacks/test/cbpr-plus-generic.test.ts`, which also prints
  "checked against cbpr-plus-generic@1.0.0", built from `checkedAgainst(pack)` and the English message,
  never typed by hand.
- `inheritance.ts` exports `checkInheritance(parentRef, childRef, options)`, which runs the fast-check
  property P-PACK-2 against a parent and a child pack. It uses the arbitraries of `arbitraries.ts`.
  The helper is checked here against `_test@0.0.1` and a child `_test-child@0.0.1`. `_test-child` already
  exists from M2-06, extends `_test@0.0.1`, overrides `hybrid-two-lines` and adds `street-required-in-eur`,
  which are two rules.

### Decision 7: copied-text guard and evidence captures

`packages/rulepacks/test/no-copied-text.test.ts` protects the rule that guide text is never copied.

- Normalisation: lowercase, then keep only letters and digits as words, with Unicode letters kept and all
  other characters treated as word separators. Words are joined by one space.
- For every rule `note` of every pack, and for every capture file `docs/evidence/*.txt`, the test slides a
  12-word window over the normalised note and fails when any window occurs as a substring of the
  normalised capture. The failure names the pack, the rule id and the capture file. A note with fewer
  than 12 words cannot match and is skipped.
- The captures are produced locally by `scripts/evidence-text.sh`, which writes `docs/evidence/*.txt`.
  These files are gitignored and never committed, because they hold third-party text. When no capture
  exists in the checkout, the test is skipped with an explicit message. It never passes silently as a
  green result without saying so. CI without captures therefore relies on the local run, and the as-built
  record states which captures were present.

### Decision 8: the Swift-cutover date test

A test in `cbpr-plus-generic.test.ts` loads the pack and asserts that `effective_from` is `not_set`, that
`stated_dates` is absent or empty, and that no `title`, rule `note` or source title of the pack file
matches a date pattern (ISO date, or a day, month name and year). Source `retrieved` and `docVersion`
fields are excluded from the scan because they are citations, not cutover claims. For any pack, a stated
date about Swift or CBPR+ must carry `status: "predates_deferral"`. The test applies that rule to every
pack under `packs/`, so bank packs inherit it.

### Correctness Properties for the CBPR+ generic pack

The two properties below follow the same conventions as P-RULE-1 to P-RULE-5: one fast-check test per
property, with the property id in the test name, domain arbitraries and a recorded planted bug. Numbers
continue after P5, and the ticket ids stay verbatim next to them.

Domain arbitraries (added to `packages/rulepacks/test/arbitraries.ts`, never bare `fc.string()`):

- `arbPackAddress()`: structured values and 0 to 4 `AdrLine` entries built from letters of CJK, Devanagari,
  Arabic, Cyrillic and Latin with diacritics, with whitespace runs of 1 to 4 spaces and runs of 3 or more,
  tabs and non-breaking spaces, in NFC and NFD forms. Lengths are drawn around each limit: 15, 16, 17 for
  `PstCd` and `BldgNb`, 34, 35, 36 for `TwnNm` and the unstructured line limit, and 69, 70, 71 for
  `StrtNm` and the `AdrLine` limit.
- `arbPlaceholderish()`: values from the placeholder list of this pack, with case, padding and
  non-breaking space variants, mixed with `999077` and ordinary town names.
- `arbPackContext()`: `form` absent or one of the three forms, ISO alpha-2 shaped country codes (equal and
  different), `serviceLevel`, `currency` and `party`. It reuses `arbRuleContext()` and adds `form`.

#### P6 fixture exactness and coverage (P-PACK-1)

FOR ALL rules of a Rule_Pack, for every message version that the pack declares and every form that the
rule applies to, THE Rule_Pack test helper SHALL satisfy: the pack's fixtures contain at least one passing
and at least one failing case for that rule, version and form; and FOR ALL fixture cases, evaluating the
resolved pack on each listed version yields exactly the rule ids in `expect`, with no missing and no extra
id.

- "The forms a rule applies to" is the list in `when.form` when it has one, and `structured`, `hybrid` and
  `unstructured` otherwise.
- A rule with no passing case, or no failing case, for one of its version and form pairs is a coverage
  gap, and the helper reports the rule, version and form.
- The check is deterministic over a finite set, so it is a property over the fixture set rather than over
  generated input. To still give it random power, the test also runs a fast-check pass of 500 runs.
  Each run draws one fixture case at random, with `arbPackContext()` applied only to fields that the case
  leaves open (`context.serviceLevel`, `context.currency`, party-neutral country codes), and asserts the
  same exactness. This shows that `expect` does not rest on an incidental context value.
- One fast-check test carries the id in its name: `P6 (P-PACK-1): fixture exactness and coverage`,
  with `numRuns: 500`. The coverage half runs inside the same test, once, before the random pass.
- Planted bug: a copy of the pack in which one rule is dropped, and a second copy in which one rule's check
  params are altered (for example `hybrid-line-length` with `70` replaced by `71`, which moves a boundary
  fixture). The helper must report a coverage gap or a mismatch for each. The task that adds the property
  records the counterexample and seed, and restores the real pack.

**Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 10.12, 10.13,
10.14, 10.15, 10.16, 10.17, 10.18, 10.23, 10.24, 10.29**

#### P7 exact inheritance (P-PACK-2)

FOR ALL addresses, message versions, parties and Contexts, and FOR ALL Rule_Packs `child` that extend a
`parent`, THE Evaluator SHALL satisfy: the multiset of Findings for `child` equals the multiset of Findings
of `parent`'s rules that `child` does not override, plus the Findings of the rules defined by `child`
(both new rules and overriding rules).

- A rule is overridden when the child defines a rule with the same `id`. The child's definition replaces it.
  It is not evaluated in addition to it.
- The parent's rules that remain are evaluated under the child's `charset`. The `charset` rule reads the
  pack's charset, so the expected side of the comparison is computed with the child's charset. The
  property states this explicitly so that a difference in charset between parent and child is not read as
  a failure.
- Equality is multiset equality of Findings (`ruleId`, `check`, `severity`, `messageKey`, `params`,
  `element`). Order is covered by P-RULE-1, and the resolved order is parent rules first, with overrides in
  place, as stated in the Evaluator section.
- The expected side is computed independently of the resolver: the test evaluates the parent's rules one
  by one, removes the overridden ids and adds the child's own rules, each as a single-rule pack. It does
  not call the flattening code that it checks.
- One fast-check test: `P7 (P-PACK-2): exact inheritance`, `numRuns: 500`, implemented in
  `packages/rulepacks/test/helpers/inheritance.ts` and run by `packages/rulepacks/test/inheritance.test.ts`
  over `_test-child@0.0.1`, which extends `_test@0.0.1` with two rules.
- Planted bug: a resolver that appends an overriding rule instead of replacing the parent's one, so that
  the overridden rule is evaluated twice. The property must fail on it. The task records the
  counterexample and seed, then restores the real resolver.

**Validates: Requirements 10.25**

### Properties and tests that are not fast-check properties

These criteria are fixed examples or file checks. They get example-based tests, not properties.

| Requirement | Test | Why not a property |
|---|---|---|
| R10.1, R10.2, R10.3, R10.20 | `cbpr-plus-generic.test.ts` pack shape test | One fixed pack file |
| R10.4 to R10.18 | covered by P6 through the fixtures | The fixtures state each rule's behaviour |
| R10.19 | severity table test: the severity of each rule equals the table of Decision 4, and each `note` is non-empty and one line | Fixed data |
| R10.21 | date test of Decision 8 | Fixed file scan |
| R10.22, R10.26, R10.27, R10.28 | `no-copied-text.test.ts`, plus a unit test that a note holding a 12-word window of a fixture capture fails the guard (R10.27) | File scan, with one planted example |
| R10.29 | the label printed by `cbpr-plus-generic.test.ts` | One string |
| Ticket AC 7 | three example tests: `TwnNm` "FRANCE" yields `country-in-town`; a hybrid case with the postcode in `PstCd` and `AdrLine` yields `no-duplication`; a name holding a full address yields `address-in-name` | Named examples |

### Error handling for the CBPR+ generic pack

- A fixture file that fails its shape check, names an unknown rule or pack, or repeats a case id makes the
  helper throw a test failure with the file and case id. It is never skipped.
- `packs:check` validates the new pack with the existing loader. A `sourceRef` that does not resolve, an
  `evidence` path that does not exist and a `sources.json#<id>` anchor that is not listed all fail with
  the codes already defined.
- A missing evidence capture skips only the copied-text guard and the charset re-check, each with a
  message. It does not skip the pack or fixture tests.

### Testing strategy for the CBPR+ generic pack

- Property tests: P6 and P7, one fast-check test each, `numRuns: 500`, in tests named
  `P6 (P-PACK-1): ...` and `P7 (P-PACK-2): ...`. Each carries the comment
  `**Feature: rule-packs, Property N: <name>**`. Each records its planted bug with seed and counterexample
  in `tasks.md`.
- Unit tests: severity table, form derivation (`formOf` on each of the three cases, on blank and
  non-breaking-space lines, and `context.form` taking precedence), `town-is-postcode` with and without
  `compareWith` (default unchanged, `equals_street` reason), the three ticket examples, the charset
  re-check, the date test and the copied-text guard with its planted example.
- Gate: `npm run packs:check -w packages/rulepacks`, `npx vitest run packages/rulepacks`, `npx tsc -b`
  and `npx biome check packages/rulepacks`.
- Bank packs M2-08 and M2-09 reuse `checkPackFixtures`, `checkInheritance` and the copied-text guard.

### As-built notes (M2-07, Claude Code review, 2026-11-30)

Kiro wrote the section above. Claude Code built it, and these are the differences:

- **14 rules, not 15.** `placeholder-postcode-hk` was merged into `placeholder-value`. The
  `placeholder-value` check flags every blank or punctuation-only value whatever its `values` list,
  so a second rule of the same check reported `-` and `.` twice. `999077` is in the one rule's list;
  its note names `geonames-postal-codes`, which stays a source of the pack.
- **Coverage forms (P6).** A rule without `when.form` must be covered in the forms the pack declares
  for each version (`structured`, `hybrid`), not in all three. `unstructured` is not a form a pack
  declares, so only the two `unstructured-*` rules are covered in it. Coverage counts a pass or fail
  only from a fixture whose findings match exactly, and only for the pack's own rules (`cover: "own"`);
  ancestors cover theirs.
- **Fixtures.** `fixtures/forms.json` (19 cases, the form rules) and `fixtures/practice.json` (32 cases,
  the practice rules), generated once and committed. They run on all three versions: 51 cases, 153
  evaluations, 0 mismatches, 0 coverage gaps.
- **P6 random pass.** It reuses the fixtures with fast-check over `serviceLevel`, `currency` and both
  countries (`NUM_RUNS`, at least 500). No new arbitraries were added to `arbitraries.ts`
  (`arbPackAddress`, `arbPlaceholderish` and `arbPackContext` were not needed). P7 uses the existing
  `ruleAddress`, `party` and `context`, plus an optional `form`.
- **Planted bugs.** P6: dropping `country-in-town` makes `country-in-town.fail.structured.france`
  mismatch. Setting `hybrid-line-length` to 69 makes `hybrid-line-length.pass.exactly-70` mismatch on
  all three versions and leaves a `pass` gap. This part is deterministic, with no seed. P7: a resolver
  that appends the child's override fails at seed 7202 after 2 runs.
- **Charset re-check.** `cbpr-plus-generic.test.ts` reads `docs/evidence/bofa-camt052-reference-guide.txt`
  when present. It checks that the extra-character list in the capture, plus the FIN X base, equals
  `CHARSETS["cbpr-plus"]`, and that `swift-x` is the base plus CR and LF. Clearstream's list holds the
  same 22 characters, except that its PDF renders the backtick as U+2019.
- **`town-is-postcode`.** When the town has no letter, the reason is `no_letter`, and the `compareWith`
  list is not consulted. The first equal element in `compareWith` gives the single finding, so it
  returns one finding, not two. The message `rules.check.town_is_postcode` now says "a postcode or a street".
- **`NA` and Namibia (BL-01 7270979391, fixed in the backlog pass).** `NA` in the placeholder list
  also matched `Ctry` `NA`. `placeholder-value` now takes an optional `exclude` (elements not scanned), and
  the pack sets `exclude: ["Ctry"]`, because `country-code-valid` checks `Ctry`. Fixtures
  `placeholder-value.*.namibia*` cover it: 54 cases, 162 evaluations.

### Version 1.1.0 (BL-01 7301083196, pre-gate M2, 2026-12-02)

The M3-05 `rulepack-author` run found two rules in `cbpr-plus-generic@1.0.0` that cite more than their
source states. The owner chose a versioned bump (option A). `1.0.0` stays on disk unchanged, with its own
fixtures, and still loads by name. The eight bank packs that extend it move to `1.1.0` too.

- **`unstructured-max-three-lines` is dropped.** No capture in `data/raw/evidence/` states a three-line
  maximum for a fully unstructured address. PMPG sections 2 and 3 state only the 35-character lines.
- **`placeholder-value` is split into three rules,** each citing what states it:

  | Rule | Values | sourceRef |
  |---|---|---|
  | `placeholder-value` | `N/A`, `NOTPROVIDED` (`listedOnly`) | `pmpg-hybrid-grace-period-guide#2`: the two examples the guide gives |
  | `placeholder-hk-postcode` | `999077` (`listedOnly`) | `geonames-postal-codes` |
  | `placeholder-heuristic` | `NA`, `UNKNOWN`, `-`, `.`, and blank or punctuation-only values | `pmpg-hybrid-grace-period-guide#3`, the closest anchor. Its note says the list is our own heuristic: section 3 mentions "other placeholders" but lists none |

  All three keep `exclude: ["Ctry"]`.
- **`listedOnly` (new optional `placeholder-value` param).** The M2-07 merge above happened because every
  `placeholder-value` rule also flags blank and punctuation-only values, so two rules reported `-` twice.
  With `listedOnly: true`, a rule flags only its listed values. Only `placeholder-heuristic` reports
  blank and punctuation-only values, so each placeholder value gives exactly one finding. The parameter
  is optional and defaults to the old behaviour, so `1.0.0` evaluates as before.
- **SEB.** `seb@1.0.0` overrode `unstructured-max-three-lines` with `max: 7`. In `seb@1.1.0` that limit is
  SEB's own rule, `seb-unstructured-max-seven-lines`, with the same SEB source. No override names a rule
  that the parent no longer has.
- **Fixtures.** Each version keeps its own fixture files. The `pack` field says which version a file is
  written for: `forms.json` is for `1.0.0` and `forms-1.1.0.json` is for `1.1.0`. A version's P-PACK-1
  reads only its own files. `cbpr-plus-generic@1.1.0` has 52 cases and 156 evaluations, with 0
  mismatches and 0 coverage gaps. `test/history.test.ts` keeps every `1.0.0` pack at 0 mismatches and
  0 gaps.
- **Pickers.** The mapping screen and the MCP `list_packs` tool offer only the latest version of each
  pack id (`latestPacks` / `latestOf`). Any version on disk still resolves when it is named:
  `findPack(id, version)` on the server, and `<id>@<version>` in MCP.

### Version 1.2.0 and the `nordea-latin` charset (BL-01 7312310331, 7312311468, 2026-12-03)

- **`cbpr-plus-generic@1.2.0`.** `structured-town-country` gains `ifAddressPresent: true`. In 1.1.0
  an absent address has form `structured`, so the rule gave two `reject`s (TwnNm, Ctry) for any party
  with no `PstlAdr`. No cited source makes the address itself mandatory, so the owner decided it is
  optional. A structured address that is given still needs town and country. New fixture
  `structured-town-country.pass.no-address`. `1.1.0` and its fixtures stay unchanged.
- **`nordea-latin`** (`CHARSETS`, `verified: true`, `evidenceId: "nordea-mig-pain001-09"`): the set
  that Nordea's captured MIG pain.001.001.09 v1.4 states in section 5. It is the Latin letters plus
  å ä ö æ ø (both cases), digits, `/-?:().,'+`, `@` and space. It is narrower than `cbpr-plus` in
  one way: of the CBPR+ extra characters it keeps only `@`, so `&` is a `charset` finding when checked
  against `nordea@1.2.0`. The test pins the set to the section 5 list.
- **Offered versions.** Pickers (mapping, pre-flight, MCP `list_packs`, a bare `<id>` in MCP tools)
  offer `offeredOf`, not just the latest: `OFFERED_VERSIONS` in `@4x35/rulepacks` holds
  `cbpr-plus-generic` and `nordea` at `1.1.0`, because the measured claims, the sandbox seed and the
  storyboard reference 1.1.0. 1.2.0 loads when it is named. Repointing means deleting the entry and
  re-measuring.
- Bank packs still extend `cbpr-plus-generic@1.1.0`. None moves in this change.
