Thin slice (M1-07). Extended by M2 (M2-06 pack schema, M2-16 full report screen).

# Design Document

## Overview

M1-07 (ADR 0003, 0006, 0008, 0013) adds the health report: two structural checks under the pack `core-minimal@0.1.0` ("structural checks only; no bank rules"), a report endpoint and a report screen. Decisions below are fixed and not reopened.

## Architecture

```mermaid
flowchart LR
    web["Web health-report screen"] --> route["GET /batches/{batchId}/report"]
    route --> build["report/build.ts"]
    build --> repo["workspace-scoped repository: records + latest proposals"]
    build --> pack["core/rules/core-minimal.ts (pure)"]
```

The batch reaches `ready_for_review` in the `ingest` spec (Structuring_Job). The status endpoint and the UI polling belong to the `ingest` spec.

## Components and Interfaces

### Core_Minimal_Pack (`packages/core/src/rules/core-minimal.ts`, pure)
```ts
const CORE_MINIMAL: {id: "core-minimal"; version: "0.1.0"; description: "structural checks only; no bank rules"};
function checkRecord(fields: readonly {element: string}[], form: "structured" | "hybrid"): readonly CheckId[];
type CheckId = "ctry.missing" | "twnnm.missing";
```
`TwnNm` and `Ctry` are required in hybrid and in structured form. A record fails `ctry.missing` when its latest proposal has no `Ctry` field, and `twnnm.missing` when it has no `TwnNm` field. M1-07 proposes only `Ctry`, so every record fails `twnnm.missing`. That is the honest result, not a defect. M2-06 moves this pack under the schema-validated format.

### Report_Service (`apps/server/src/report/{routes,build}.ts`)
`GET /api/v1/workspaces/{id}/batches/{batchId}/report`, through the workspace-scoped repository layer. `build.ts` reads the records and latest proposals of the batch, applies `checkRecord` and returns:
```ts
{
  header: "checked against core-minimal@0.1.0",
  total: number, pass: number, fail: number,
  byCountry: {country: string /* proposed Ctry, or "none" */, pass: number, fail: number}[],
  byCheck: {check: CheckId, failed: number}[]
}
```
An unknown batch or a foreign workspace gives a 404 problem+json. The report is computed on request and stored nowhere. A record passes when `checkRecord` returns no check id.

### Report_Screen (`apps/web/src/routes/health-report.tsx`)
Built with the M1-06 components. It shows the header, totals, the by-country table and the by-check table. Empty, loading and error states, i18n keys in `en.json`, keyboard paths.

### Wording
The header is "checked against `<pack>@<version>`". No text says a bank will accept or reject a file.

### AuthZ
The Report_Route is added to `apps/server/src/authz/matrix.ts` (session member, workspace-scoped).

## Data Models

No new table. Reads `records` and `proposals` from the `persistence` spec.

## Correctness Properties

No property is assigned to this spec. Ticket M1-07 names none for `health-report`; the index lists H1 only for M2-16. The criteria are tested as examples.

## Error Handling

- Unknown batch or foreign workspace: 404 problem+json.
- Report request failure in the UI: error state with a readable reason.
- Batch with no records: empty state.

## Testing Strategy

Examples in `packages/core/test/core-minimal.test.ts`: each check fails and passes, both forms, `Ctry` present and absent. Examples in `apps/server/test/slice.int.test.ts` on the fixture `apps/server/test/fixtures/m1-slice-50.csv`: 50 records, per-country counts, header text, 404, and the authZ matrix test. Playwright `apps/web/e2e/thin-slice.spec.ts` asserts the 50 records and the header text, and axe at 375/768/1440 reports no serious or critical violation.

---

# M2-16 full report

Ticket M2-16 (journey step 4, storyboard 0:35–0:55; blocked by M2-05, M2-07, M2-15). Replaces the
M1-07 `Report_Route`/`Report_Screen` with the `Health_Route`/`Health_Screen`. Nothing above this line
changes: `core-minimal@0.1.0` stays valid as a Batch_Pack, and the M1-07 route and screen are removed
from the routing table in the same PR that ships this section (the ticket says "replaces", not
"adds alongside"). This section covers Requirements 6–16.

## Overview

The Health_Route answers one question per batch: what did the pack find before structuring, and what
does it find now, broken down by country and by rule, so the AP clerk knows where to look first. It
is a read model over data two other specs already produce — the rule-packs spec's `evaluate`,
`EvaluablePack` and `checkedAgainst` (`.kiro/specs/rule-packs/design.md`), and the confidence spec's
persisted `classification`/`risk`/`fields[].confidence` (`.kiro/specs/confidence/design.md`). The
Health_Service adds no new evaluation logic of its own for the "after" side; it reads what
`Structuring_Job` already persisted. For the "before" side, it runs the same `evaluate` function the
job used, over the record's original (pre-structuring) lines, reconstructed into a `RuleAddress`.

Per engineering standards, the route does no slow or background work inside the request: both before-
and after-computation here are pure, in-memory functions over rows already fetched by one query; no
pack evaluation touches the network or a file.

## Architecture

```mermaid
flowchart LR
    subgraph web ["apps/web"]
        Screen["health.tsx + components/health/*"]
    end
    subgraph server ["apps/server"]
        Route["GET .../health (zod-openapi)"]
        Service["report/health-service.ts"]
        Summary["report/health-summary.ts (pure)"]
        Settings["PATCH .../settings"]
    end
    subgraph core ["packages/core"]
        Evaluate["rules/evaluate.ts: evaluate()"]
        ElementMap["rules/element-map.ts: RuleAddress"]
    end
    subgraph db ["packages/db (workspace-scoped repo)"]
        Records[(records)]
        Proposals[(proposals: findings, classification, risk)]
        Batches[(batches)]
    end

    Screen -->|poll while incomplete| Route
    Screen --> Settings
    Route --> Service
    Service --> Records
    Service --> Proposals
    Service --> Batches
    Service -->|original lines -> RuleAddress| ElementMap
    Service -->|Before_Result| Evaluate
    Service --> Summary
    Summary -->|totals, byCountry, topRules| Route
```

- **Dependency direction**: `apps/server → packages/core`, same as rule-packs and confidence. The
  Health_Service never re-implements `evaluate`, `place`, `classify` or the confidence table; it reads
  their stored or recomputed-on-the-fly outputs.
- **No DB write.** The Health_Route is read-only. The one write path this section adds is the
  Settings_Route's LLM opt-in toggle, already specified by M2-14 and only extended here by its audit
  requirement (R12.6) and its `canChange` surfacing in the Health_Response (R12.7).
- **Query shape**: one query joins `records` to each record's latest `proposal` (confidence spec
  schema, `packages/db/src/schema/review.ts`) and the owning `batch`, scoped to the workspace by the
  workspace-scoped repository layer (structure steering: "every query on workspace data goes through
  the workspace-scoped repository layer"). The Before_Result is computed in the service from each
  record's persisted original lines (already stored by the `ingest` spec), not from a second query per
  record.

## Components and Interfaces

### `apps/server/src/modules/preflight/health-route.ts` — Health_Route

Declared with `@hono/zod-openapi`, consistent with the rest of `apps/server`:

```ts
const HealthResponseSchema = z.object({
  batch: z.object({
    id: z.string(), status: BatchStatusSchema, form: FormSchema, format: FormatSchema,
    fileName: z.string(), sha256: z.string(), createdAt: z.string().datetime(),
    failureReason: z.string().nullable(),
  }),
  progress: z.object({ total: z.number().int(), structured: z.number().int(), pending: z.number().int() }),
  checkedAgainst: z.object({
    packId: z.string(), version: z.string(), ref: z.string(),
    title: z.string(), sourceTitle: z.string(), sourceUrl: z.string().url(),
    retrievedDate: z.string(), effectiveFrom: z.string().nullable(),
    messageVersion: MessageVersionSchema.nullable(), ruleCount: z.number().int(),
  }),
  complete: z.boolean(),
  totals: HealthTotalsSchema,
  byCountry: z.array(HealthCountryRowSchema),
  topRules: z.array(HealthTopRuleSchema).max(10),
  llm: z.object({ optIn: z.boolean(), canChange: z.boolean() }),
});
```

`HealthTotalsSchema` and `HealthCountryRowSchema` share one shape (Requirement 8.1/8.2):

```ts
const HealthTotalsSchema = z.object({
  records: z.number().int(),
  before: z.object({ pass: z.number().int(), fail: z.number().int() }),
  after: z.object({ pass: z.number().int(), fail: z.number().int(), pending: z.number().int() }),
  review: z.object({
    auto_approvable: z.number().int(), needs_review: z.number().int(),
    already_valid: z.number().int(), reviewed: z.number().int(), pending: z.number().int(),
  }),
});
const HealthCountryRowSchema = HealthTotalsSchema.extend({ country: z.string().nullable() });
const HealthTopRuleSchema = z.object({
  ruleId: z.string(), check: CheckIdSchema.nullable(), severity: SeveritySchema,
  messageKey: z.string(),
  before: z.number().int(), after: z.number().int(),
});
```

`check` is nullable because `core-minimal`'s two checks (`ctry.missing`, `twnnm.missing`) are not
members of `CHECK_IDS` (rule-packs vocabulary) — a Top_Rule computed for a `core-minimal` batch
reports `check: null` and its own `ruleId`.

- **Request**: path params `{ id: workspaceId, batchId }`. Auth: session cookie (reviewer role in the
  workspace) or API token with scope `batches:read_summary` (R6.1, R6.6).
- **Response**: 200 `HealthResponseSchema`; 404 `Problem_Response` when the batch is absent or
  belongs to a different workspace than `id` (R6.7); 403 `Problem_Response` when the caller has
  neither the reviewer role nor the `batches:read_summary` token scope (R6.8).
- **AuthZ_Matrix** (`apps/server/src/authz/matrix.ts`): add one row —

  | Route | Session role | Token scope | Workspace-scoped |
  |---|---|---|---|
  | `GET /api/v1/workspaces/{id}/batches/{batchId}/health` | reviewer | `batches:read_summary` | yes |

  (R6.9). The existing `AuthZ_Matrix` test (`apps/server/test/authz-matrix.test.ts`) iterates every
  row and asserts the route 403s for a session below the listed role and for a token without the
  listed scope, and 200s for a session at or above it and a token with it — this is the same test the
  M1-07 Report_Route already passed under, extended with the new row (R6.10). This is table-driven
  example coverage, not a new property: the matrix is a fixed, enumerable list of routes, and each
  row's assertion is a concrete 403/200 check.

### `apps/server/src/report/health-service.ts` — Health_Service

```ts
export async function getHealth(
  repo: WorkspaceScopedRepo, workspaceId: string, batchId: string,
): Promise<HealthResult>; // throws NotFoundError, mapped to 404 by the route

export interface HealthResult {
  batch: BatchSummary;
  progress: { total: number; structured: number; pending: number };
  checkedAgainst: CheckedAgainstView;
  complete: boolean;
  summary: HealthSummary; // totals + byCountry + topRules, from health-summary.ts
  llm: { optIn: boolean; canChange: boolean };
}
```

`getHealth`:

1. Loads the batch (workspace-scoped); throws `NotFoundError` if absent or workspace mismatches
   (R6.7) — the route maps this to a 404 `Problem_Response`, not the Health_Service itself, keeping the
   service free of HTTP concerns.
2. Loads the batch's chosen `Batch_Pack` via `loadPack(packId, version)` (rule-packs `Pack_Loader`).
3. Loads every record of the batch with its latest `proposal` (one query, workspace-scoped), and the
   record's persisted original lines (already stored by `ingest`).
4. For each record, builds one `Health_Row` (see Data Models) by:
   - **Before_Result** (R7.1–7.3): reconstructs a `RuleAddress` from the record's persisted original
     lines. For a pain.001-sourced record, the original address's `lineElements` (the structured
     elements the XSD byte-splice already identified, per the `ingest`/M2-03 pipeline) populate
     `RuleAddress.fields`, and every other original line becomes an `adrLine` entry. For a CSV/XLSX-
     sourced record (no `lineElements`), every original address line is an `adrLine` entry and
     `fields` is empty, since a flat list/mapped-column source has no pre-existing XML element tags —
     only pain.001 carries `lineElements`; this is the one fact the ticket and Requirement 7.2 state
     about the mapping, so no other source format is read as partially structured. As built: the form passed to
     `evaluate` is the batch's target form (R7.3 as amended), not the form derived with the rule-packs `formOf` helper (`.kiro/specs/rule-packs/design.md`,
     CBPR+ generic pack §Decision 1) over that reconstructed `RuleAddress` (R7.3) — reused rather than
     redefined, so "derive the form" has one implementation across the codebase.
     `evaluate(pack, version, party, address, context)` is then called exactly as `Structuring_Job`
     calls it (R7.1); `Before_Result` is `fail` when the returned findings include at least one
     `severity: "reject"` or `"strip"` finding, else `pass` (R7.6).
   - **After_Result** (R7.4, R7.5, R7.7, R7.8): read from the record's latest `proposal.findings`
     (persisted by `Structuring_Job`, confidence spec). `fail` when `findings` includes at least one
     `reject` or `strip` finding (same predicate as Before, R7.6); `pass` when a `proposal` exists and
     has no such finding (R7.7); `pending` when the record has no `proposal` yet (R7.8). When the
     Batch_Pack is `core-minimal`, the After_Result also includes the two `core-minimal` checks
     (`ctry.missing`, `twnnm.missing`) exactly as M1-07 computed them (R7.5) — `core-minimal` findings
     are read the same way (as persisted findings on the proposal), since Requirement 9.5 has
     `Structuring_Job` store them there too; the Health_Service makes no `core-minimal`-specific branch
     of its own.
   - **Review_Bucket** (R7.9): from `records.status` — `approved`, `edited`, `unknown` → `reviewed`;
     `pending`, `proposed` → `pending`; and the proposal's stored `classification.state`
     (`auto_approvable`, `needs_review`, `already_valid`) otherwise. This is a fixed lookup table, not
     a computed rule — the Health_Service does not call `classify` itself, since the record's status
     already encodes which case applies and the proposal already carries `classification.state` for the
     remaining case.
   - **country** (R7.10): the latest `proposal`'s `Ctry` field value, or `null` when the proposal has
     no `Ctry` (no proposal at all also gives `null`).
5. Aggregates the `Health_Row[]` with the pure `summariseHealth` (Property H1, below) into `totals`,
   `byCountry` and `topRules`.
6. Computes `topRules` (R8.3, R8.4): collects, per distinct `ruleId` across all records' before- and
   after-findings, the count of records with that rule before and after; keeps the top 10 sorted by
   `before` descending, then `after` descending, then `ruleId` ascending (a fixed three-key comparator,
   covered by example tests with before-ties, after-ties and full ties — see Testing Strategy; adding a
   property for a stable three-key sort over a list already capped at 10 would test the sort
   function in isolation from the data it sorts, which the ticket does not ask for and the specs
   steering ("do not add properties the ticket does not state") advises against).
7. `complete` (R7.12, R7.13): `false` while `batch.status` is `parsing` or `structuring`; else `true`
   once `progress.pending === 0`.
8. `checkedAgainst`: built from `checkedAgainst(pack)` (rule-packs `evaluate.ts`) plus the pack's
   `sources[0]` title/url/retrieved date and `effective_from`, and the message version the batch
   targets (`null` when the batch has no single target version, e.g. before upload completes).
9. `llm`: `{ optIn, canChange }` from `workspaces.settings.llmOptIn` (M2-14) and `canChange = isOwner`
   (R12.7).

**Determinism and no I/O during the request beyond the one query**: `getHealth` performs exactly one
read of records+proposals+batch, one `loadPack` (cached by the rule-packs loader within a request —
no network, file read only), and otherwise calls only pure functions (`evaluate`, `formOf`,
`summariseHealth`). This satisfies R7.11 ("no structuring in the request") and the engineering
standard against slow work inside a request.

### `apps/server/src/report/health-summary.ts` — Health_Summary (pure)

```ts
export type ReviewBucket = "auto_approvable" | "needs_review" | "already_valid" | "reviewed" | "pending";
export type ResultBefore = "pass" | "fail";
export type ResultAfter = "pass" | "fail" | "pending";

export interface HealthRow {
  readonly country: string | null;
  readonly before: ResultBefore;
  readonly after: ResultAfter;
  readonly review: ReviewBucket;
}

export interface HealthTotals {
  readonly records: number;
  readonly before: { readonly pass: number; readonly fail: number };
  readonly after: { readonly pass: number; readonly fail: number; readonly pending: number };
  readonly review: Readonly<Record<ReviewBucket, number>>;
}

export interface HealthCountryRow extends HealthTotals {
  readonly country: string | null;
}

export interface HealthSummary {
  readonly totals: HealthTotals;
  readonly byCountry: readonly HealthCountryRow[];
}

export function summariseHealth(rows: readonly HealthRow[]): HealthSummary;
```

`summariseHealth` has no I/O, no DB, no framework import — it is a candidate for `packages/core`, but
stays in `apps/server/src/report/` because it is specific to this route's read model (`ReviewBucket`,
`ResultBefore/After`) and is not reused by another module (unlike `evaluate`/`classify`, which are
core because two or more modules depend on them). It groups `rows` by `country` (including the `null`
group) and, for each group and for the whole list, counts `before`, `after` and `review` by value.

### `apps/web/src/routes/batches/$batchId/health.tsx` — Health_Screen

Route-level responsibilities only (data fetching via `@tanstack/react-query`, polling, state
selection); all rendering lives in `apps/web/src/components/health/`:

- `HealthBand.tsx`: before → after totals (R10.1).
- `CheckedAgainst.tsx`: "checked against `<pack>@<version>`" with source and retrieved date (R10.2),
  built from `Checked_Against`, never typed by hand (same convention as the rule-packs
  `checkedAgainst` helper).
- `CountryTable.tsx`: sortable per-country table with `n` (R10.3, R10.4), each row's count linking to
  the Review_Queue with `?country=` (R10.6).
- `TopRules.tsx`: top rules with counts and `messageKey` text, each linking to the Review_Queue with
  `?ruleId=` (R10.5, R10.6).
- `ReviewBucketLinks.tsx`: one link per non-empty Review_Bucket to the Review_Queue with `?status=`
  (R10.7).
- `OptInPanel.tsx`: the LLM opt-in panel (see below).
- `HealthStates.tsx`: `Skeleton`, `Empty`, `ErrorState` (with retry), `InProgress` (polling counts),
  `Failed` (R11.1–11.6).

The screen never shows a Swift cutover date (R10.8) and labels Review_Buckets as confidence, not
accuracy (R10.9) — `auto_approvable`/`needs_review`/`already_valid` render under a "confidence"
heading using the Copy_Keys' own wording, never the word "accuracy" (product steering: accuracy is
measured and published separately, M3-07, never claimed here).

**Polling** (R11.4, R11.5): while `complete === false`, the route re-fetches the Health_Route every 2
seconds via `refetchInterval` on the query; once a response has `complete === true`, polling stops
(React Query's `refetchInterval` callback returns `false` once the latest data shows `complete`).

### LLM opt-in panel and Settings_Route

`OptInPanel.tsx` reads `llm.optIn`/`llm.canChange` from the Health_Response (R12.1, R12.7):

- `canChange === true` (workspace owner): shows a toggle calling
  `PATCH /api/v1/workspaces/{id}/settings` (M2-14's existing route, extended here only by its
  authorization and audit behavior) with the one-line disclosure "address lines, not names, go to
  Anthropic when this is on" (R12.3) — the literal wording lives in a Copy_Key, this is its substance.
- `canChange === false` (reviewer, not owner): shows the on/off state as text only, no control (R12.4).
- The Settings_Route, called by a non-owner reviewer to change `llmOptIn`, returns a 403
  `Problem_Response` (R12.5) — enforced server-side (engineering standard: authorization never only in
  the UI), independent of the panel hiding the control.
- An owner's change writes an audit entry (R12.6) in the same transaction as the settings update
  (engineering standard: state change and its event/audit write in one transaction).

### i18n and wording

Every visible string in `health.tsx` and `apps/web/src/components/health/*` is a Copy_Key in
`apps/web/src/i18n/en.json`, synced from `docs/design/screens/health-report.md`'s Copy table by
`apps/web/scripts/sync-copy.mjs` (R13.1, R13.2, R13.4). If that Screen_Spec is missing or does not
cover the five states, the `ux-designer` agent writes or extends it first (R13.5) — this is a process
gate on the ticket, not a code behavior, and is not modeled as a test.

No copy string contains "will accept" or "will reject" (R13.3; enforced by the grep test in Testing
Strategy, R15.7) and no route file under `apps/web/src/components/health/` or
`apps/web/src/routes/batches/$batchId/health.tsx` contains a hard-coded user-facing string (R13.4).

## Data Models

```mermaid
classDiagram
    class HealthRow {
        +country: string|null
        +before: "pass"|"fail"
        +after: "pass"|"fail"|"pending"
        +review: ReviewBucket
    }
    class HealthTotals {
        +records: number
        +before: object
        +after: object
        +review: object
    }
    class HealthCountryRow {
        +country: string|null
    }
    class HealthTopRule {
        +ruleId: string
        +check: CheckId|null
        +severity: Severity
        +messageKey: string
        +before: number
        +after: number
    }
    class HealthResult {
        +batch: BatchSummary
        +progress: object
        +checkedAgainst: CheckedAgainstView
        +complete: boolean
        +summary: HealthSummary
        +llm: object
    }
    HealthCountryRow --|> HealthTotals
    HealthResult *-- HealthTotals
    HealthResult *-- HealthCountryRow
    HealthResult *-- HealthTopRule
    HealthRow --> HealthTotals : summariseHealth()
```

No new table. `Health_Row` is derived in-memory per request from `records`, the latest `proposals`
row per record (confidence spec schema, `packages/db/src/schema/review.ts`: `findings`,
`classification`, `risk`), and the owning `batch`, all read through the workspace-scoped repository
layer. `Checked_Against` is derived from the loaded `EvaluablePack` (rule-packs) and is not stored.

## Structuring with the Batch_Pack (Requirement 9)

Per BL-01 7309124368, `Structuring_Job` (confidence spec, `apps/server/src/modules/structuring/structure.job.ts`)
is extended, not re-designed, so that the "before" and "after" sides of the Health_Route are measured
against the same rules:

- **Charset** (R9.1): the job's `runPipeline` call takes its charset from `Batch_Pack.charset` (rule-
  packs `EvaluablePack.charset`), not a hardcoded value — this was already a parameter the confidence
  spec's job accepted per-run; this requirement fixes that the value must come from the pack the batch
  chose, which `Structuring_Job` already has in scope (it already calls `evaluate(pack, ...)` for the
  "add findings" step per the confidence design's Architecture diagram).
- **Findings with the target form** (R9.2): the job calls `evaluate(pack, version, party, address,
  context)` with `form` (for rules carrying `when.form`, rule-packs' Decision 1) set to the batch's
  chosen target form, and stores the result (R9.3) — the same call Requirement 7.1 has the
  Health_Service make independently over the *original* address; here it is made over the *proposed*
  address and persisted with the Proposal, which is what Requirement 7.4 reads back as After_Result.
- **Classification with the pack's required elements** (R9.4): `classify(proposal, pack, form,
  threshold, evidence)` is called with `pack.mandatory(form)` resolved from the Batch_Pack, not a
  fixed list — already `classify`'s designed signature (confidence spec); this requirement states that
  the job must pass the *batch's* pack, not always `core-minimal`.
- **`core-minimal` unchanged** (R9.5): for a batch whose Batch_Pack is `core-minimal`, every one of the
  above resolves to exactly what M1-07/confidence already did (charset: `core-minimal` declares none
  beyond the identity charset already used; findings: the two `core-minimal` checks; mandatory
  elements: `Ctry`, `TwnNm`) — no special-casing is added to the job; "unchanged" falls out of
  `core-minimal` being an ordinary `EvaluablePack`-shaped pack rather than a hardcoded path.

This is a wiring change to an existing job (parameters now sourced from the batch's pack instead of
constants), not new domain logic — `evaluate`, `classify` and the confidence table are already property-
tested in their own specs (rule-packs P-RULE-1..5, confidence C1..C5). It is verified here by
integration tests with two representative packs (`core-minimal`, `cbpr-plus-generic`), per the PBT
decision guide: wiring correctness does not vary meaningfully enough with input, nor is it testing
*this* module's own novel logic, to justify a new property.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The prework for Requirements 6–16 found exactly one criterion suited to property-based testing: the
internal consistency of `summariseHealth`'s aggregation (Requirements 8.5–8.7, restated with its test
requirements in 16.1–16.4). Every other acceptance criterion is a fixed scenario (a specific 404/403
case, a specific state render, a specific sort tie-break, a specific wiring check) best proven by an
example-based, integration or Playwright test — see the per-requirement notes above and the Testing
Strategy below. This matches the ticket, which names only H1 as a property for this spec.

### P1 H1: totals are consistent with the per-country breakdown

FOR ALL lists of Health_Rows, THE Health_Summary SHALL satisfy: for `totals` and for every entry of
`byCountry`, each group (`before.pass`/`before.fail`, `after.pass`/`after.fail`/`after.pending`,
`review.auto_approvable`/`needs_review`/`already_valid`/`reviewed`/`pending`) sums to that row's
`records`; `totals.records` equals the number of rows in the input list; and for every field of
`totals` (`records`, each `before`/`after`/`review` count), its value equals the sum of that same
field across all `byCountry` entries.

**Validates: Requirements 8.5, 8.6, 8.7, 16.1, 16.2, 16.3**

Implemented as exactly one fast-check test in `apps/server/test/health-summary.property.test.ts`,
`numRuns: 500` (the ticket's and Requirement 16.2's stated minimum), named so the test contains `H1`
(e.g. `test("P1 H1: totals are consistent with the per-country breakdown", ...)`), tagged
`**Feature: health-report, Property 1: H1 totals are consistent with the per-country breakdown**`.

Domain arbitraries (`apps/server/test/arbitraries/health.ts`, never bare `fc.string()`):

- `arbCountry()`: `fc.option(fc.constantFrom(...ISO alpha-2 codes of the countries in scope: covering
  CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics address data — e.g. "JP", "CN", "IN",
  "SA", "RU", "DE", "FR"), { nil: null })`, so `null` (no `Ctry` on the proposal) is generated with
  real probability, not only as an edge case appended separately.
- `arbResultBefore()`, `arbResultAfter()`, `arbReviewBucket()`: `fc.constantFrom(...)` over the fixed
  value lists above.
- `arbHealthRow()`: `fc.record({ country: arbCountry(), before: arbResultBefore(), after:
  arbResultAfter(), review: arbReviewBucket() })`.
- `arbHealthRows()`: `fc.array(arbHealthRow(), { minLength: 0, maxLength: 500 })` — includes the empty
  list, so the property also covers the zero-record case (Requirement 11.2's empty state is a UI
  concern, but H1 must hold vacuously too: `totals.records === 0` and `byCountry` is `[]` or every
  group is zero).

**Planned planted bug** (to be run and recorded by the task that implements this property, per specs
steering — "a property that never failed proves nothing"): a deliberately wrong `summariseHealth` that
either (a) drops rows with `country === null` from `byCountry` while still counting them in `totals`
(breaking the "each total equals the sum over `byCountry`" clause), or (b) counts `after: "pending"`
rows into `after.fail` instead of `after.pending` (breaking the "each group sums to records" clause
for the `after` group). The implementing task records which variant was run, its counterexample and
its seed.

## Error Handling

- **Unknown or cross-workspace batch** (R6.7): the Health_Service throws `NotFoundError`; the route
  maps it to a 404 `Problem_Response`, same convention as the M1-07 Report_Route.
- **Missing role/scope** (R6.8): rejected by the route's auth middleware before `getHealth` runs; 403
  `Problem_Response`. Enforced server-side per engineering standards; the UI hiding the opt-in control
  (R12.4) is a courtesy, not the enforcement point.
- **Pack load failure**: if the batch's recorded `packId@version` fails to load (a `PackError` from
  the rule-packs loader — for example the pack file was removed after the batch was created), the
  Health_Service lets the `PackError` propagate; the route maps any uncaught error to a 500
  `Problem_Response` (existing server-wide error-mapping convention). This is an operational condition
  the ticket does not otherwise specify handling for, and is flagged as a design choice: a corrupted or
  deleted pack reference is treated as a server error, not a 404, since the batch itself exists.
- **Health_Route request failure in the UI** (R11.3): the screen renders the `Problem_Response` as a
  readable reason with a retry control, reusing the M1-07 error-state pattern.
- **Batch with zero records** (R11.2): empty state; `summariseHealth([])` still satisfies H1
  vacuously (see arbitrary notes above), so the empty state is not a special case in the aggregation
  logic, only in the screen's rendering choice.
- **Failed batch** (R11.6): `batch.status === "failed"` renders the failed state with
  `batch.failureReason` (R6.2, R7.14); the Health_Route still returns 200 (the batch exists; failure is
  data, not an HTTP error).
- **Settings_Route misuse** (R12.5): a non-owner reviewer's attempt to change `llmOptIn` returns 403;
  no partial write occurs (the authorization check runs before any update, consistent with the
  engineering standard that authorization is enforced server-side before a state change).

## Testing Strategy

**Property test** (Requirement 16): P1 H1, exactly one fast-check test as specified above.

**Unit tests** (`apps/server/test/health-summary.test.ts`, `apps/server/test/health-service.test.ts`,
example-based, kept small since H1 already covers the aggregation's general correctness):

- `summariseHealth`: one example per `ReviewBucket` value, the `country: null` group, and the
  zero-rows case (concrete expected output, complementing the property's general invariant).
- Before/after predicate (R7.6): no finding → pass; one `reject` → fail; one `strip` → fail; one `warn`
  only → pass; both severities together → fail (still one outcome, not double-counted).
- pain.001 `lineElements` mapping (R7.2) vs. CSV/XLSX with no `lineElements`: one example each.
- `complete` derivation (R7.12, R7.13): `parsing`, `structuring`, `ready_for_review` with
  `progress.pending > 0`, and `ready_for_review` with `progress.pending === 0`.
- `topRules` sort (R8.4): a before-tie, an after-tie and a full tie, asserting `ruleId` ascending
  breaks every tie.
- Review_Bucket table (R7.9): one example per `records.status` value.

**Integration tests** (`apps/server/test/integration/health-report.test.ts`), against a Seeded_Batch
of 500 synthetic records (Requirement 15.2):

- Full `HealthResponse` shape and content on the Seeded_Batch, asserting H1 holds on the real
  (non-synthetic-row) response as an end-to-end check, not just the unit-level property.
- Authorization cases: reviewer session 200, below-reviewer session 403, token with
  `batches:read_summary` 200, token without it 403, cross-workspace batch 404, absent batch 404 (R6.6–6.8).
- LLM opt-in cases: owner `canChange: true`, reviewer `canChange: false`, non-owner `PATCH .../settings`
  403, owner's change produces an audit row (R12.2, R12.4–12.7).
- **Performance** (R15.1): 50 local requests against the Health_Route for the Seeded_Batch; the test
  measures and prints the p95 response time; asserts p95 ≤ 300 ms.

**Playwright tests** (`apps/web/e2e/health-report.spec.ts`, Requirement 15.3–15.6):

- Seeded_Batch content: before/after totals, per-country table with `n`, top failing rules, "checked
  against `<pack>@<version>`" wording with source and retrieved date (R10.1–10.6, R15.3).
- Loading, empty, error, in-progress and failed states, each via `page.route` stubbing the Health_Route
  response **in the test only**; the product path calls the real API (R11.1–11.6, R15.4).
- Keyboard-only pass: Tab order, Enter/Space activating sort and the opt-in toggle, visible focus on
  every control (R14.1–14.3, R15.5).
- axe check on all five states: zero WCAG 2.2 AA violations (R14.4, R15.6).

**Static scan** (R13.3, R15.7): a grep test over `apps/web/src` asserting no match for `will (accept|
reject)`, matching the ticket's validation-gate command (`! grep -rniE "will (accept|reject)"
apps/web/src`).

**Visual review** (R14.5): the `ui-reviewer` agent reviews screenshots at 375/768/1440 px, light and
dark themes, across all five states, and must return PASS — not a test in the vitest/Playwright sense,
but a required gate per the ticket's deliverables.

**Why PBT applies only to H1**: `summariseHealth` is the one pure function in this spec's scope with a
large input space (any combination of country/before/after/review across up to hundreds of rows) and a
natural universal invariant (the parts sum to the whole, twice over — within a row's group and across
countries). Everything else in this ticket is either UI rendering (Playwright/axe per the PBT
applicability guidance), a fixed authorization/404/403 scenario, a wiring change already backed by
properties in the rule-packs and confidence specs, or a static text scan — none of which gain
meaningful bug-finding power from 100+ randomized iterations over and above representative examples.
