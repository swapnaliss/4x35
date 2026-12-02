# Design Document

## Overview

M2-21 is journey step 7 (pillar P5, storyboard 1:35–1:55): a pain.001 file is checked against one
bank pack, transaction by transaction, first "before" (as uploaded) and then "after" (with the
master-list addresses that linking (M2-20, ADR 0022) matched and a reviewer approved or edited,
applied). Every result says "checked against `<pack>@<version>`"; nothing here says a bank will
accept or reject the file.

`packages/core/src/preflight/{apply.ts,run.ts}` already exist on disk (pure, no I/O), together with
`packages/core/test/preflight/preflight.property.test.ts`. This design documents that code as built
— the same way `payment-file-link/design.md` documents `packages/core/src/linking/*` — and designs
the parts that do not exist yet: migration `0012_*`, `apps/server/src/modules/preflight/*`, the
`apps/web/src/routes/batches/$batchId/preflight.tsx` screen, and the tests around all of it.

Out of scope (ticket): writing/downloading the corrected file (M2-22); new rules or packs (M2-07 to
M2-09).

## Architecture

```mermaid
flowchart LR
    subgraph core["packages/core/src/preflight (pure, built)"]
        apply["apply.ts\nbuildAfter, fieldsToAddress,\nplacedToAddress"]
        run["run.ts\nrunPreflight, afterAddresses,\nsummarise, partiesOf, statusOf"]
        apply --> run
    end
    subgraph elementmap["packages/core/src/rules (built, M2-06/M2-07)"]
        place["place() (ADR 0009)"]
        evaluate["evaluate() (pack rules)"]
    end
    apply --> place
    run --> evaluate
    subgraph server["apps/server/src/modules/preflight (new)"]
        routes["routes.ts\nStart / Runs / Run"]
        job["job.ts\npreflight.run"]
        repo["repository.ts\n-> packages/db workspace.ts"]
        routes --> repo
        job --> repo
        job --> run
        job --> writer["packages/formats\nrenderPostalAddress, splice, validateXsd"]
    end
    db[("preflight_jobs, preflight_runs\n(migration 0012)")]
    repo --> db
    job --> audit["Audit_Writer: preflight.completed\n(ids and counts only)"]
    screen["apps/web .../preflight.tsx"] --> routes
    linkdata[("payment_file_links, link_runs\n(M2-20, read-only here)")] --> job
```

`buildAfter` and `runPreflight` are pure functions of their arguments; the job is the only place
that reads the database (through the workspace-scoped repository layer) and calls the Writer and
`validateXsd`. No framework, SDK or DB import reaches `packages/core`.

## Components and Interfaces

### Core (built; documented as-is)

#### `apply.ts`: `buildAfter(link, version, pack, name?)` → `AfterAddress`

For a `PreflightLink` (`partyId`, `masterRecordId`, `masterStatus`, `fields`, `form`, `status`,
`resolution`):

1. No `masterRecordId` → `{applied: false, reason: "no_record"}`.
2. `masterStatus` not `approved`/`edited` (core `isApplicable`, L2) → `{applied: false, reason:
   "not_approved"}`.
3. No fields, or every field blank → `{applied: false, reason: "no_proposal"}`.
4. Otherwise `fieldsToAddress(fields, name)` is passed to `place(address, version, form, pack)`
   (ADR 0009 element map). Any `reject`-severity placement finding (over-length, element the
   version lacks, too many `AdrLine`, …) → `{applied: false, reason: "placement", findings}`: the
   party keeps its original address and nothing is truncated or guessed (R2.3, F2).
5. `form === "hybrid"` and the placed elements lack `TwnNm` or `Ctry` → `{applied: false, reason:
   "hybrid_town_country", findings: [...placement.findings, townCountryFinding]}` — a hybrid rule
   the element map itself does not encode, checked here so a non-viable hybrid address is never
   applied.
6. Otherwise `{applied: true, masterRecordId, address, placed, form, findings}` (warn-only
   placement findings, e.g. none at present, are kept and surfaced).

The party's own `Nm` from the file is always kept; `buildAfter` never changes the name (R2.4).

#### `run.ts`: `runPreflight(input, only?)` → `PreflightTxResult[]`

`PreflightInput = {pack, version, transactions, parties, links}`. For every `PreflightTransaction`
(one `CdtTrfTxInf`): its parties are `partiesOf(tx, parties)` — its own creditor, creditor agent,
ultimate creditor plus its `PmtInf`'s debtor, debtor agent, ultimate debtor, sorted by file order
(`order`, then `id`); the initiating party is never in this list and is never evaluated (R3.2).
For each side (`before`/`after`):

- `before` uses `party.address` (the file) for every party.
- `after` uses `sideAddress(party, "after", afterAddresses(input))`: the linked party's
  `AfterAddress.address` when `applied`, else the file's own address — so only linked, applicable
  parties change (F1).
- Each party is evaluated once per side with `evaluate(pack, version, role, address, context)`;
  `context` carries `serviceLevel`, `currency`, `debtorCountry`, `creditorCountry`, `partyBic`
  (agents only) and `debtorAgentCountry` (BIC characters 5–6, else the debtor IBAN's country); no
  `form` (R3.6, R3.7). Placement findings of an `after`-applied party are concatenated into its
  `after` findings (R3.4).
- `beforeStatus`/`status` are `statusOf(findings)`: `red` on any `reject`, `amber` on `strip`/`warn`
  only, `green` on none (R3.5).
- `only` (a `Set<txId>`) restricts the run to one chunk's transactions; omitted, it runs the whole
  file. `runPreflight` is deterministic: same inputs, same output, any permutation of `transactions`
  / `parties` / `links` (F3, R3.9).
- An unsupported/undeclared message version makes `evaluate` throw a `TypeError` naming the pack
  and version (R3.8); the job (not core) turns this into a stored run finding — see Error Handling.

`PreflightPartyResult.link` is one of `applied | not_approved | not_applied | ambiguous | none |
kept_original | unlinked` (`linkState`, `run.ts`): `applied` when `AfterAddress.applied`;
`not_approved` when linked but the record is not approved/edited yet; `not_applied` for any other
non-applied, linked case (placement/hybrid failure); `ambiguous`/`none` from the stored link status
when unresolved; `kept_original` when a person resolved an open link to "keep the original";
`unlinked` when the party has no `PreflightLink` at all (no Link_Run, or a role outside the pack's
link scope — R7.8).

`summarise(results)` → `PreflightSummary = {transactions, before, after, fixed, remaining,
appliedParties}` where `before`/`after` are `{red, amber, green}` counts, `fixed` = count of
`beforeStatus red, status !== red`, `remaining` = count of `status red` (R9.2, R9.3).

### Server: `apps/server/src/modules/preflight/` (new)

Mirrors `modules/linking/{repository.ts,job.ts,routes.ts}` in shape (M2-20 is the closest sibling:
chunked job writing an immutable summary row, same workspace-scoped repository pattern).

#### `repository.ts`

New `WorkspaceRepositories.preflightJobs` and the existing `preflightRuns` (already in
`packages/db/src/repo/workspace.ts`, `insert`/`get`/`listByBatch`), both reached only through
`forWorkspace`. `preflightRepository(workspaceId, tx)` binds them to one transaction and adds:

- `activeMasterBatch(paymentBatchId)`: the `masterBatchId` of the **newest `done` `link_runs` row**
  for the payment batch (`repos.linkRuns.latestByBatch`, which the linking module already restricts
  to one row per `(paymentBatchId, masterBatchId)` pair — see Open point 4). Returns `null` with no
  done run.
- `linksFor(paymentBatchId, masterBatchId)`: `payment_file_links` of the latest run of that pair,
  joined to the master record's current `status` and its latest `proposals` row's `fields`
  (`repos.proposals.latestByRecords`), shaped as `PreflightLink[]` for `buildAfter`/`runPreflight`.
- `offeredPacksFor(messageVersion)`: `offeredPacks()` (existing `apps/server/src/modules/ingest/
  mapping/packs.ts`) filtered to packs that declare the file's message version (R10.4) — core-
  minimal is excluded because it declares no message version and so can never pre-flight a
  pain.001 (R6.5 requires a 422 `pack_unknown`/`version_not_in_pack`, see Error Handling).
- `audit`/`completed`: the `preflight.completed` system audit event (ids and counts only, R7.5).

#### `job.ts`: the `preflight.run` job (pg-boss, chunked at 200 transactions)

```ts
export const PreflightChunk = z.object({
  workspaceId: z.uuid(),
  jobId: z.uuid(),
  batchId: z.uuid(),
  packId: z.string(),
  packVersion: z.string(),
  chunk: z.number().int().min(0),
  txIds: z.array(z.string()).min(1).max(200),
});
```

Job key (ADR 0006): `(batchId, <packId>@<packVersion>, preflight.<jobId>, chunk)` — the ticket's
`preflight.<jobId>` step string keeps chunks of two different runs of the same batch+pack from
colliding, since `preflight_jobs` rows (not `preflight_runs`) are the per-run idempotency unit.

Each chunk:

1. Loads the batch (pain.001 parties + transactions, read-only through `readPain001` cached on the
   job's first chunk — or, since the parsed file is already stored as `records`, the chunk reads
   the already-persisted `records`/`location` rows, never re-parsing the uploaded bytes), the
   resolved pack (`loadPack`/`batchPack`), and `linksFor(batchId, masterBatchId)` (R7.7). When
   `activeMasterBatch` is `null` (no Link_Run), `linksFor` returns `[]`: `runPreflight` then has no
   `PreflightLink` for any party, so every party is `unlinked` and `after === before` for every
   transaction (R7.8).
2. Calls `runPreflight({pack, version, transactions, parties, links}, new Set(chunkTxIds))`.
3. Writes the chunk's `PreflightTxResult[]` into `preflight_jobs.chunk_results[chunk]` and appends
   `chunk` to `done_chunks` (`markChunkDone`, same idempotent-array-append shape as `link_runs`).
   Replaying an already-done chunk overwrites `chunk_results[chunk]` with the identical value and
   touches no other row (R7.3, F3 guarantees the value is unchanged).
4. If this chunk completes the job (`done_chunks` covers every chunk), in the **same transaction**:
   a. Concatenate every chunk's `PreflightTxResult[]`, sort by `(pmtInfIndex, txIndex)`, and
      `summarise(...)`.
   b. **XSD step** (R8, see below) — only for `.03`/`.09`; builds run findings, sets `Xsd_Status`.
   c. Insert the `preflight_runs` row (`batchId, packId, packVersion, results, summary, at`), where
      `summary` embeds `Run_Summary` plus the link counts (R9.5) and `Xsd_Status`.
   d. `UPDATE preflight_jobs SET status = 'done', run_id = ..., finished_at = now()`.
   e. Write the audit event `preflight.completed` (ids/counts only) and emit `PreflightCompleted`
      (architecture §2 event order: `... PaymentFileLinked → PreflightCompleted → ExportCreated`).
5. On a handler throw after retries exhausted, the job registry's existing retry/dead-letter
   machinery (ADR 0006, `RETRY_LIMIT = 3`) applies; the **chunk-completion step** additionally
   catches a thrown `TypeError` from `evaluate`/`runPreflight` (R3.8: pack does not declare the
   version) and, instead of leaving the job to dead-letter silently, sets
   `preflight_jobs.status = 'failed'` with `failure_reason` naming the `Pack_Ref` and version
   (R7.6) — this can only happen if the pack was changed on disk between Start_Endpoint's
   validation and the job running, since the route already checks `version_not_in_pack`.

```ts
export const preflightJob = defineJob({
  kind: "preflight.run",
  schema: PreflightChunk,
  handler: ({ tx, payload }) => runPreflightChunk(tx, payload),
});
```

**XSD step (R8, ADR 0010).** Only for `pain.001.001.03`/`.09` (`WRITABLE_VERSIONS` in
`packages/formats/src/pain001/render.ts`):

1. For every `applied` party, `renderPostalAddress(placed, version, party.layout)` (the layout the
   reader captured at `location.layout`) produces the replacement `PstlAdr` XML text.
2. `splice(originalBytes, edits)` (M2-03, ADR 0010) replaces only those byte ranges, in memory —
   the After_File. A `RenderError` (over-length, invalid character, …) cannot occur here because
   `buildAfter` already rejected any placement with a `reject` finding before marking a party
   `applied`; if one is thrown regardless, it is treated as an internal error and the job fails
   (R7.6), since R2.3/F2 guarantee it should never happen.
3. `validateXsd(afterFile, version, xsdTextFor(version))` (`xmllint-wasm`, `--nonet`, the build-time
   cached XSD from `schemas/xsd/`, loaded once per process). `xsdTextFor` throwing/missing (R8.3) —
   stores the run finding `xsd.unavailable` (not party-scoped; attached to the run, see Data
   Models), sets `Xsd_Status: "unavailable"`, and the run still completes.
4. Validator errors (R8.2) become run findings (one per `xmllint` message) and `Xsd_Status:
   "invalid"`; no transaction is shown as pass "because of" a schema failure the screen already
   knows this (R15.6) by showing the Xsd_Status alongside, not by forcing every `status` to red.
5. No error → `Xsd_Status: "valid"` (R8.7).
6. `pain.001.001.12` (`version.read_only` in `render.ts`) → `Xsd_Status: "not_run"`, no After_File
   built, no splice/validate call made (R8.4; Open point 6).
7. The After_File bytes are never persisted (R8.6, R16.6's "no address, name or account value" bar
   for the audit event extends here too, though R8.6 only requires the DB not store it).

#### `routes.ts`

```
POST /api/v1/workspaces/{id}/batches/{batchId}/preflight        Start_Endpoint
GET  /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs   Runs_Endpoint
GET  /api/v1/workspaces/{id}/preflight-runs/{runId}             Run_Endpoint
```

(R6/R10/R11 and the ticket's "Decisions taken before this spec" both already fix these three paths
under the workspace-scoped `/api/v1/workspaces/{id}/...` form, as M2-20 does — Open point 2.)

**Start_Endpoint** `{packId, packVersion}`:

1. 404 if the batch is missing or belongs to another workspace (R6.3).
2. 422 `preflight/wrong_kind` if not a `payment_file` batch, **or** if it is an MT101 batch (the
   ticket's pre-flight is pain.001-only; MT101 has no XSD and no `PstlAdr` byte ranges to splice —
   R6.4). The batch's `format` column (`BATCH_FORMATS`) already distinguishes `pain001` from `mt101`
   within `kind: "payment_file"`.
3. 409 `preflight/not_parsed` if the batch's status is not in the parsed set (same list as linking's
   `PARSED`: `parsed | structuring | ready_for_review | reviewed | exported`) (R6.7).
4. 422 `preflight/pack_unknown` if `loadPack` throws `PackError` for the id (R6.5).
5. 422 `preflight/version_not_in_pack` if the pack has no such version, or that version is not one
   of the pack's declared `messageVersions` matching the batch's message version (R6.6).
6. A queued `preflight_jobs` row already exists for `(batchId, packId, packVersion)` → return 200
   with that job, enqueue nothing (R6.2).
7. Otherwise: insert `preflight_jobs` (`status: "queued"`, `chunks = chunk(txIds).length`), fan out
   one `preflight.run` job per chunk, all inside one transaction (R6.1, R6.8 — no work in the
   request). No `*.requested` audit event is written (Open point 10: only `preflight.completed` is
   required by the ticket, and linking's `links.requested` exists because a person chose the
   master batch; starting pre-flight has no comparable choice to record beyond the job row itself).
8. CSRF required for a session POST (R12.4); an API token needs scope `records:edit` (R12.2).
9. `Idempotency-Key` is honoured through the existing `idempotency` middleware, the same opt-in all
   other mutating routes use — **not** opted out (Open point 9): two identical POSTs with the same
   key return the same 202/200 without a second insert attempt, which is strictly additional safety
   on top of the natural `(batchId, packId, packVersion)` dedup in step 6.

**Runs_Endpoint**: the active `preflight_jobs` row (if any) with `chunks`/`done_chunks.length`/
`transactions` and `failure_reason` (R10.1, R10.6), `preflight_runs` summaries newest first, the
`Offered_Packs` for the file's message version (R10.2, R10.4), and file facts `fileName`,
`messageVersion`, `signed`, `transactions` (R10.3). 404 for a missing/foreign batch (R10.5).

**Run_Endpoint**: one `preflight_runs` row in full — results, summary, run findings, `Pack_Ref` plus
the pack's source/retrieved date (R11.1, R11.3). 404 for missing/foreign (R11.2). Every account
number in the response is masked to its last 4 characters (`maskAccount`, R11.4) — results never
carry a raw account because `PreflightTxResult` never stores one, but the response layer still
masks defensively on any linked-record account echoed alongside a finding.

Every error from all three routes is a `problem+json` response (R12.7).

### Authz_Matrix additions

| Route | access | workspace | token |
|---|---|---|---|
| `POST /api/v1/workspaces/{id}/batches/{batchId}/preflight` | reviewer | true | `records:edit` |
| `GET /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs` | reviewer | true | `records:read` |
| `GET /api/v1/workspaces/{id}/preflight-runs/{runId}` | reviewer | true | `records:read` |

This copies the `payment-file-link` spec's role/CSRF/token rule verbatim (Open point 8: `reviewer`
covers both `reviewer` and `owner` per the matrix's role hierarchy, matching R12.1–R12.3).

### Preflight_Screen (`apps/web/src/routes/batches/$batchId/preflight.tsx`)

Route: `/w/:workspaceId/batches/:batchId/preflight` under the router's existing workspace layout
(Open point 1 — same shape as `links.tsx` at `/w/$workspaceId/batches/$batchId/links`, confirmed
against `apps/web/src/router.tsx`'s existing `links` route). Builds to `docs/design/screens/
preflight.md` exactly (component breakdown, states, keyboard map, copy below); `ui-reviewer` passes
before merge (design.md steering §1).

**Components**: `BeforeAfterBand` (shared with the health report, M2-16) for the before/after
summary; `StatusBadge` for Before/After/Link cells and the fourth "Needs review" badge;
`ProgressPanel` for the polling state; `Table` (grid mode, virtualised) for the Transactions grid;
`Dialog` (non-modal side variant at 1440, modal sheet at 375/768) for the transaction drawer;
`Tooltip` for the pack source popover and `aria-disabled` reasons; `EmptyState`/`ErrorState`/
`Skeleton` for their states; `Toast` for "Run pre-flight again" confirmation. All imported from
`apps/web/src/components` (steering §7); no new shared component is introduced.

**Data flow**: `useQuery` polling `GET .../preflight-runs` every 2s while a job is queued
(R15.1), stopping once `done`/`failed` (R15.2); `POST .../preflight` fired once on mount only when
R6's "new approvals since the last run" condition holds (Open point 12, resolved below); the pack
picker lists `Offered_Packs` from the same response (R14.2).

**Needs review derivation (Open point 5).** The fourth badge, shown only in the After column and
only for a transaction's *parties*, not the transaction's own `status`: a party is "Needs review"
when its stored `PreflightPartyResult.link` is `ambiguous`, `none`, or `not_approved` — i.e. every
`link` value except `applied`, `not_applied`, `kept_original`, and `unlinked` (a party with no Link
Run at all is not "pending a decision", it was never in scope for linking). A **transaction** counts
toward the Needs review filter/count when at least one of its parties is in that state, independent
of its `status` (red/amber/green); the Link panel's own matched/ambiguous/none counts come straight
from `Run_Summary`'s link counts (R9.5), not re-derived in the browser.

**Go to export (Open point 7).** Decision: **disabled with a reason**, not hidden. The button stays
in its spec position (steering/screen-spec requires discoverability of the eventual action and a
disabled, explained control is more honest about scope than removing it) with `aria-disabled="true"`
and a `Tooltip` reading "Export is not built yet (M2-22)." This also directly satisfies R14.11
(pain.001.001.12 never offers it) by reusing the same disabled path with a different reason string
("Pre-flight only; export is not offered for pain.001.001.12.").

**Auto-start (Open point 12).** Decision: **yes, auto-start once**, matching the Screen_Spec's
"Running starts automatically when the person arrives with new approvals since the last run." The
screen compares the newest `preflight_runs.at` against the newest `payment_file_links` resolution
or `decisions.at` for the batch's linked master records (available from the Runs_Endpoint response:
add a `staleSince: string | null` field — the latest of those timestamps when it is after the
latest run's `at`, else `null`) and POSTs once, automatically, only when `staleSince !== null` and
no job is already queued. Otherwise it shows the last run with "Run pre-flight again" exactly as
the Screen_Spec's Interactions section describes. This is additive to R6/R7/R10 (no AC requires or
forbids it) and is called out explicitly as a design decision, not a requirement, in Open points.

**pain.001.001.12 wording (Open point 6).** The scope line keeps "Checked against `<pack>@
<version>`"; beneath it, when `Xsd_Status === "not_run"`, the screen shows `preflight.xsd.notRun`:
"This message version (pain.001.001.12) is not schema-checked here." — stating the limitation
plainly rather than silently omitting the XSD row, per the design copy rules ("an empty field says
why it is empty").

**States**: Empty (no payment file linked to the batch / no transaction has an address — from the
Screen_Spec, mapped to R15.4), Loading (ProgressPanel + skeleton rows, R15.1/R15.3), Error (job
failed, pack gone, or a request fails — stored reason + trace id + "Run pre-flight again", R15.5),
Partial (some red remain, or links are ambiguous/unmatched/unapproved — Screen_Spec "Partial"),
Success (all green, "Go to export" focused-next though disabled per above). Status conveyed by icon
+ text, never colour alone (R15.7); keyboard map and `aria-rowcount`/`aria-rowindex` grid semantics
exactly as the Screen_Spec; axe WCAG 2.2 AA zero violations across loading/empty/in-progress/error/
success (R15.9); `ui-reviewer` PASS at 375/768/1440, light/dark, every state (R15.10).

**i18n**: every visible string is a `preflight.*` key already present in `apps/web/src/i18n/en.json`
(confirmed: `preflight.header.*`, `summary.*`, `link.*`, `grid.*`, `filter.*`, `drawer.*`,
`actions.*`, `progress.*`, `empty.*`, `error.*`, `success.*` all exist, synced from the Screen_Spec's
Copy table by `apps/web/scripts/sync-copy.mjs`). Two additions this design needs and that are not
yet in the table: `preflight.xsd.notRun` (Open point 6 wording above) and
`preflight.actions.exportDisabled` (the Go to export tooltip reason, Open point 7). Both are added
to the Screen_Spec's Copy table and then synced, not hand-edited into `en.json` directly, per
design.md steering §5.

## Data Models

### Migration `0012_*` (new; `packages/db/src/schema/preflight.ts`, hot file — coordinate)

```sql
CREATE TABLE preflight_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  pack_id text NOT NULL,
  pack_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'done', 'failed')),
  chunks integer NOT NULL CHECK (chunks >= 0),
  done_chunks integer[] NOT NULL DEFAULT '{}',
  chunk_results jsonb NOT NULL DEFAULT '{}',
  transactions integer NOT NULL,
  run_id uuid REFERENCES preflight_runs(id),
  failure_reason text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX preflight_jobs_batch_idx ON preflight_jobs (batch_id, created_at);

CREATE TRIGGER preflight_runs_no_update BEFORE UPDATE ON preflight_runs
  FOR EACH STATEMENT EXECUTE FUNCTION immutable_statement();

-- fourx35_app: insert/update/delete preflight_jobs (chunk progress, completion); insert-only on
-- preflight_runs (no UPDATE, no TRUNCATE); delete rights are needed for the M2-23 purge cascade.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON preflight_jobs TO fourx35_app;
    REVOKE TRUNCATE ON preflight_jobs FROM fourx35_app;
    REVOKE UPDATE, TRUNCATE ON preflight_runs FROM fourx35_app;
  END IF;
END;
$$;
```

`immutable_statement()` is the function `0002_immutability.sql` already defines (raises SQLSTATE
P0001, message `immutable: <OP> on <table> is not allowed`); `preflight_runs_no_update` reuses it
exactly as the ticket's decision states, the same pattern `0006_purge_tombstone_app_role.sql` and
`0011_link_runs.sql` use for `link_runs`'s own narrower grant (R5.2, R5.3, R5.4). `preflight_runs`
itself already exists (`packages/db/src/schema/preflight.ts`, since an earlier migration) with
`batchId, packId, packVersion, results jsonb, summary jsonb, at`; this migration adds no column to
it, only the trigger and the REVOKE (the base `fourx35_app` grant from `0006_*` already included
`UPDATE` on every table, so this migration's `REVOKE UPDATE` is the operative change, backed by the
trigger as defence in depth — matching `0011_link_runs.sql`'s own comment on why both exist).

`preflight_jobs.chunk_results` shape: `Record<string, PreflightTxResult[]>` keyed by chunk index as
a string (jsonb object keys are always strings); `done_chunks` is the integer-array-append pattern
`link_runs` already uses (`markChunkDone`).

### `preflight_runs.results` (per-transaction, stored)

```ts
interface StoredTxResult extends PreflightTxResult {} // run.ts's own shape, stored as-is (R9.4)
```

`PreflightTxResult` (see Components) already carries `txId, endToEndId, before, after, status,
beforeStatus` and, per party, `role` and `link` (the link status snapshot — Open point 3, resolved:
**store the snapshot**, not a live read). Storing it is required because `preflight_runs` is
immutable (R5) while `payment_file_links` resolutions continue after a run is taken: a later
approval or resolution must not silently change what an old, immutable run says it found.

### `preflight_runs.summary` (stored)

```ts
interface StoredRunSummary extends PreflightSummary {
  readonly packRef: string; // "<packId>@<packVersion>"
  readonly xsdStatus: "valid" | "invalid" | "unavailable" | "not_run";
  readonly links: { readonly matched: number; readonly ambiguous: number; readonly none: number };
  readonly findings: readonly RunFinding[]; // run-level findings: XSD errors, xsd.unavailable
}
```

(R9.1, R9.5, R9.6 — `pain.001.001.12` runs set `exportOffered: false` alongside `xsdStatus:
"not_run"` so the Run_Endpoint can tell the screen directly rather than the screen re-deriving it
from the message version.)

### Run findings shape (Open point 11)

Run-level (not party-scoped) finding codes, distinct from `rules.check.*` and `rules.placement.*`
(both already used inside `before`/`after` per-party findings):

| Code | i18n key | Meaning |
|---|---|---|
| `xsd.unavailable` | `rules.run.xsd_unavailable` | The version's pinned XSD is missing at build time (R8.3). |
| `xsd.error` | `rules.run.xsd_error` | One `xmllint` message; `params.detail` carries its text verbatim. |

Both live under `rules.run.*` (not `preflight.*`, matching the existing `rules.check.*`/
`rules.placement.*` convention of keeping rule-engine vocabulary under `rules.*` and screen-only
copy under `<screen>.*`), each `{code, severity: "reject", messageKey, params}` shaped exactly like
`RuleFinding`/`PlacementFinding` so the drawer can render all three kinds with one component.

### `Tx_Result` and `Run_Summary` publication (R17, for M2-22/M2-26)

- Entry points: `buildAfter` (`packages/core/src/preflight/apply.ts`) and `runPreflight`/
  `summarise` (`packages/core/src/preflight/run.ts`), both exported from `@4x35/core`.
- `PreflightTxResult` (`run.ts`) is the exact per-transaction shape stored in `preflight_runs.
  results[]`; `PreflightSummary` (`run.ts`) plus `packRef`/`xsdStatus`/`links`/`findings` above is
  the exact `preflight_runs.summary` shape. M2-22 exports from a `runId`: `GET .../preflight-runs/
  {runId}` returns both verbatim.
- Selectors for M2-26's red→green assertion: `result.beforeStatus === "red" && result.status ===
  "green"` per transaction (the same expression `summarise` uses for `fixed`), and, at the DOM
  level, the Transactions grid's `[data-testid="tx-row"][data-status-before="fail"]
  [data-status-after="pass"]` attribute pair (added to the grid row markup specifically for this
  handoff, mirroring how `StatusBadge` already exposes `data-status` for Playwright in the health
  report).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The ticket names three properties verbatim, **F1–F3**; this design keeps those ids next to P1–P3,
per `specs.md`. The acceptance-criteria prework below covers every criterion of R1–R17; most are
EXAMPLE or INTEGRATION (endpoint branches, schema facts, DB constraints, screen states) because they
describe one concrete scenario or an I/O boundary, matching the shape `payment-file-link/design.md`
already used for L1–L4. Three groups of criteria are genuine universal properties over the pure
`buildAfter`/`runPreflight` functions, and they are exactly F1–F3 (R4.1–R4.3).

### Acceptance criteria prework (abbreviated to the groups that change classification)

- R2.1–R2.6 (`buildAfter` placement/length/name/import rules): the length/element-map behaviour is
  F2's subject; "keeps the party name" and "no framework import" are EXAMPLE/static-analysis facts,
  not independently property-worthy (would duplicate F2's generator for no new signal).
  Testable: yes - property (F2) for 2.2/2.3/2.5; example for 2.4; not testable as PBT for 2.6
  (an import-boundary check, covered by `purity.test.ts`'s existing static scan, not fast-check).
- R3.1–R3.5, R3.9 (`runPreflight` shape, before/after, status derivation, determinism): F1 covers
  "after differs from before only for applied parties"; F3 covers determinism/order-independence;
  the per-call context fields (R3.6/R3.7) are EXAMPLE (fixed arithmetic on BIC/IBAN slices, already
  unit-tested in `run.ts`'s own test file via `contextFor`).
  Testable: yes - property (F1, F3) for 3.1/3.3/3.4/3.9; example for 3.2/3.6/3.7/3.8/3.10.
- R4.1–R4.5 (the ticket's F1–F3 plus their generator and numRuns requirements): directly testable -
  property, by definition; R4.4/R4.5 are requirements *on the test*, not on the system, verified by
  reading the test file's arbitraries and `numRuns`, not by an additional property.
- R5–R13 (schema, routes, job, XSD, authz, retention): INTEGRATION or EXAMPLE — DB constraints,
  HTTP status branches, idempotent chunk replay, audit event shape. None varies continuously with
  input in a way 100 iterations would explore better than 2–3 concrete fixtures (a chunk replay is
  a single boolean "does it insert twice", not a space of inputs).
  Testable: no (as PBT) for all of R5–R13; covered by `apps/server/test/integration/preflight.
  test.ts` and the authz matrix test instead.
- R14–R15 (screen content, states, keyboard, accessibility): EXAMPLE / not testable as PBT — UI
  content and rendering, covered by Playwright + axe + `ui-reviewer`, per the workflow's own
  guidance that UI rendering is not a PBT target.
- R16 (performance/integration measurements), R17 (handoff documentation): INTEGRATION / not
  testable as PBT — a timing measurement and a documentation requirement respectively.

### Reflection on redundancy across properties

A fourth property, "placement findings on a non-applied party exactly equal `place()`'s own
findings", was considered and folded into F2's generator instead of split out: F2 already asserts
every *applied* address's shape, and a non-applied party's findings are, by `buildAfter`'s own
control flow, literally `placement.findings` passed through unchanged — asserting that again would
test `place()` a second time rather than anything `buildAfter` adds. F1 and F3 were kept separate
from each other even though both are "whole-run" properties, because F1 is about *which bytes may
differ* (a content invariant) and F3 is about *order/replay independence* (a determinism invariant):
collapsing them would produce one property with two unrelated failure modes and a harder-to-read
counterexample, the same reasoning `payment-file-link/design.md` gives for keeping its L1/L2 apart.

### Property 1: F1 after differs from before only for linked, applied parties

FOR ALL message versions, packs, transactions, parties and links (including links in every status —
`matched`/`ambiguous`/`none`, every resolution, master records in every `RECORD_STATES` value, and
Proposal fields with over-length values, elements the version lacks and more than the allowed
`AdrLine` count), THE Run_Function SHALL satisfy that for every party of every transaction, its
`after` address differs from its `before` address only if that party has a `PreflightLink` whose
`masterRecordId` is non-null and whose `masterStatus` is accepted by the Applicable_Function
(`isApplicable`), and SHALL satisfy that no address outside the parties of a transaction (the
initiating party, or a party with no link at all) is ever altered.

**Validates: Requirements 2.1, 2.2, 3.3, 4.1, 17.1**

### Property 2: F2 every applied address fits the element map and the XSD lengths

FOR ALL message versions, packs and `PreflightLink`s whose master record is approved or edited
(including fields with values at and around every element's length limit — 15/16/17, 34/35/36,
69/70/71 — and with Unicode letters from the countries in scope, in NFC and NFD form), THE
Build_After_Function SHALL satisfy that whenever it reports a party `applied`, the placed elements
contain no element the Element_Map lacks for that version, a hybrid-form address has at most 2
`AdrLine` and has non-blank `TwnNm` and `Ctry`, and every placed value's code-point length is at
most that element's XSD maximum length in the Element_Map.

**Validates: Requirements 2.3, 2.5, 4.2, 17.1**

### Property 3: F3 the same file, links and pack version give the same results

FOR ALL message versions, packs, transactions, parties and links, THE Run_Function SHALL satisfy
that running it twice on the same inputs returns identical `PreflightTxResult[]`, and SHALL satisfy
that running it again after independently shuffling the order of `transactions`, `parties` and
`links` returns, for every transaction id, an identical result to the unshuffled run.

**Validates: Requirements 3.9, 4.3, 17.2**

### Fast-check test plan (as built)

File: `packages/core/test/preflight/preflight.property.test.ts`. Library: fast-check (existing
dependency). Each property is **one** fast-check test whose name contains its id — `"F1: after
differs from before only in the PstlAdr of linked, applied parties (1,000 runs)"`, `"F2: every
applied address fits the element map and the XSD lengths (1,000 runs)"`, `"F3: the same file, links
and pack version give the same results (1,000 runs)"` — each run with `numRuns: RUNS` where
`RUNS = 1000` (meeting R4.5's "at least 1,000"; the file hard-codes `1000` rather than reading
`FC_NUM_RUNS`, unlike `linking`'s arbitraries file — a discrepancy worth normalising, noted in Open
points).

**Domain arbitraries** (inline in the test file, not yet factored into `packages/core/test/
arbitraries.ts`): the shared `input` generator builds, per run, one of the three `MESSAGE_VERSIONS`,
1–2 `PmtInf` with 1–4 transactions each, parties in every `PartyRole` (agents with and without a
BIC), file addresses that are lines-only, hybrid or structured, and `PreflightLink`s in every
`status`/`resolution`/`RECORD_STATES` combination with Proposal fields that include over-length
values, elements `.03` lacks, and more than the allowed `AdrLine` count — satisfying the steering's
requirement for whitespace runs (3+), tabs, NBSP, the five scripts in scope, NFC/NFD, and lengths
around 15/16/17, 34/35/36, 69/70/71 (confirmed present via the shared `addressLine`/`word`/
`lengthAroundLimit`/`valueOfLength` helpers in `packages/core/test/arbitraries.ts`, which the
preflight test's own generator composes with for address-line text).

### Planted bugs (recorded; from the test file's own comments and `fc.check` calls)

| Property | Planted bug | Expected failure shape |
|---|---|---|
| F1 | `afterAddresses` applies a link whatever the master record's status (`buggy` maps every link to `masterStatus: "approved"` before calling the real builder) | A party linked to a master record in any non-`approved`/`edited` state now shows an `after` address different from `before` even though `isApplicable` rejects it; `fc.check` with `numRuns: 1000, seed: 20261202` reports `failed: true`. |
| F2 | The Proposal's fields are applied directly as placed elements, skipping `place()`'s own length/element-map/overflow checks (`buggy` rebuilds `placed` straight from `fieldsToAddress`, bypassing `place`) | An over-length value, or a value for an element the version lacks, now appears in `placed` for an `applied` party; `fc.check` with `numRuns: 1000, seed: 20261202` reports `failed: true`. |
| F3 | Results are returned in input order instead of sorted file order (`(pmtInfIndex, txIndex)`) | Shuffling `transactions` before a second `runPreflight` call changes the result array's order (and so its `JSON.stringify` equality against the unshuffled run); `fc.check` with `numRuns: 1000, seed: 20261202` reports `failed: true`. |

Per `specs.md` ("a property that never failed proves nothing"), each planted bug above was run
against the real property, its `fc.check(...).failed === true` result confirmed with seed
`20261202`, and the buggy code then reverted — the three `it("F<n> catches a planted bug: ...")`
tests in the file keep the buggy implementation **inline as the test's own local function**, so the
regression check runs on every CI run, not just once during authoring.

## Error Handling

| Condition | Response |
|---|---|
| Batch missing / foreign workspace (Start, Runs, Run) | 404 `problem+json`, generic "No such batch"/"No such run" detail (never leaks existence across workspaces). |
| Batch not `payment_file`, or is MT101 | 422 `<Problem_Base>/preflight/wrong_kind`. |
| Batch not parsed yet | 409 `<Problem_Base>/preflight/not_parsed`. |
| Pack id unknown | 422 `<Problem_Base>/preflight/pack_unknown`. |
| Pack has no such version / version not declared for the file's message version | 422 `<Problem_Base>/preflight/version_not_in_pack`. |
| `evaluate` throws `TypeError` (pack stopped declaring the version mid-run) | `preflight_jobs.status = "failed"`, `failure_reason` names the `Pack_Ref` and version (R3.8, R7.6); surfaced to the screen as the Error state. |
| XSD text missing for the version | Run finding `xsd.unavailable`, `Xsd_Status: "unavailable"`, run still completes (R8.3). |
| `xmllint` reports errors | One run finding per message, `Xsd_Status: "invalid"` (R8.2). |
| `pain.001.001.12` | `Xsd_Status: "not_run"`, no After_File built (R8.4). |
| `RenderError` during the (should-be-impossible) splice step | Treated as an internal error: job `failed`, generic `failure_reason` (never echoes address/value content into the stored reason, per the audit event's own ids-and-counts-only rule). |
| `UPDATE`/`TRUNCATE` on `preflight_runs` | Rejected at the database (SQLSTATE P0001 from `immutable_statement()` for UPDATE; a `TRUNCATE` is additionally blocked by the `REVOKE`). |
| Session POST without a valid CSRF token | 403 (existing CSRF middleware). |
| API token without the required scope | 403 (existing token-scope middleware). |

Every error above is returned as an `application/problem+json` `Problem_Response` with a `type`
URI, `title`, `status`, `detail` and the request's trace id, matching every other module's existing
`problem()` helper (`apps/server/src/middleware/problem.ts`) — no new problem-formatting code.

## Testing Strategy

### Unit tests (`packages/core/test/preflight/`, example-based, alongside the property file)

- `buildAfter`: each `NotAppliedReason` branch on a concrete fixture (no record, not approved, no
  proposal, placement reject, hybrid missing town/country), and the "applied" happy path for `.03`
  and `.09`.
- `runPreflight`/`partiesOf`/`statusOf`: role scoping (initiating party excluded), status derivation
  boundary cases (one `warn` → amber; one `reject` among many `warn` → red), `only` chunk filtering.
- `summarise`: `fixed`/`remaining` arithmetic on a small fixed result set.

### Property tests (`packages/core/test/preflight/preflight.property.test.ts`, as built — see above)

F1, F2, F3, each with its planted-bug regression test, `numRuns: 1000`.

### Integration tests (`apps/server/test/integration/preflight.test.ts`, real Postgres + pg-boss)

- **Demo run** (AC 2, R3.1/R3.3/R3.5/R9.1/R9.2/R16.2/R16.7): ingest `data/demo/
  payroll.pain.001.001.09.xml` and `data/demo/contractors.csv` as a workspace's payment and master
  batches, run the M2-20 link job to completion (482 matched / 12 ambiguous / 6 none, per `data/
  demo/README.md`), approve the matched master records, then run `preflight.run` against **every
  launch bank pack that declares `.09`** (`cbpr-plus-generic`, `nordea`, `seb`, `handelsbanken`,
  `ing`, `zkb`; `danske`, `deutsche-bank`, `bnp-paribas` declare only `.03` and are run against
  `payroll.pain.001.001.03.xml` instead — resolving "each launch bank pack" as *each pack the file's
  own message version supports*, since a pack cannot pre-flight a version it does not declare, R6.6).
  For every transaction whose creditor party has an applied link (`link === "applied"`), assert
  `beforeStatus === "red"` was possible to produce (the fixture's creditor addresses are `AdrLine`-
  only, which every pack's rules reject before structuring) and `status` is `"green"` or `"amber"`
  after, and that the run's `fixed`/`remaining` counts match a per-pack expected-counts table
  computed once from `gold.jsonl` and committed alongside the test (mirroring `link-support.ts`'s
  `MASTER_ROWS`/`PARTY_ROWS` pattern).
- **XSD** (AC 3, R2.3/R8.1/R8.2/R16.3/R16.4): the `.03` and `.09` After_Files validate with
  `Xsd_Status: "valid"` and no run finding; a fixture record edited to carry a value one character
  over its element's XSD maximum produces a stored `length.exceeded` finding on that party (not an
  XSD error, since `buildAfter` already excludes it before splicing) and the After_File (asserted
  by re-deriving it from the stored `placed` elements) contains no truncated value.
- **Performance** (AC 4, R7.1/R16.1): seed 500 transactions, `console.log`/test-reporter print the
  wall-clock time of the job's full chunk sequence, assert `<= 10_000`ms.
- **Immutability** (AC 5, R5.2–R5.5, R16.5, R16.6): `UPDATE preflight_runs SET summary = ...` through
  `repos.preflightRuns`'s own connection (there is no `update` method to call — the test issues raw
  SQL through the same pooled connection the repository uses) expects the driver to reject with
  SQLSTATE `P0001`; starting a second run for the same `(batchId, packId, packVersion)` after the
  first completes inserts a second `preflight_runs` row, leaving the first row's `results`/`summary`
  byte-identical to before.
- **Authz matrix** (R12.6): the three new routes added to `apps/server/test/integration/authz-
  matrix.test.ts`'s existing table-driven coverage (reviewer/owner session, `records:edit`/
  `records:read` tokens, 403 for the wrong scope, 404 cross-workspace).
- **Wording gate** (AC 6, R16.8): `! grep -rniE "will (accept|reject)" apps/web/src apps/server/src`
  (already in the ticket's Validation Gate; this spec adds no new occurrence).

### End-to-end (`apps/web/e2e/preflight.spec.ts`, Playwright + axe, local stack only)

Mirrors `apps/web/e2e/links.spec.ts`'s structure (serial, synthetic per-run data, screenshots and
axe JSON to `.review/M2-21/`, skipped when `E2E_BASE_URL` is set since it needs the real job):

- Loading → in-progress (polling, skeleton rows) → success (all green, "Go to export" disabled with
  its tooltip) path, keyboard-only: `j`/`k` row navigation, `Enter` into the drawer, `Esc` out,
  `1`–`4` filters, `r` to re-run, `?` for the shortcut sheet (R15.8).
  "Status is distinguishable without colour" assertion (AC 6, R15.7): read each `StatusBadge`'s
  accessible name via `getByRole`, not its computed colour.
- Empty state (no payment file linked to the batch batch; no transaction has an address) (R15.4).
  Error state (pack gone mid-run; a failed job) with the stored reason, trace id, and "Run pre-
  flight again" retry (R15.5).
- Partial state: some red remain, an ambiguous/unmatched/unapproved party shows "Needs review" and
  "Resolve in review" linking into the review queue filtered to that party.
- axe (`@axe-core/playwright`, `wcag2a/wcag2aa/wcag21a/wcag21aa/wcag22aa` tags) with zero violations
  on loading, empty, in-progress, error and success, at 375/768/1440 in light and dark (R15.9,
  R15.10 — screenshots feed the `ui-reviewer` PASS check for AC 8).

## Open points

Resolved in this design (stated above, not reopened again here): route and API paths (1, 2);
link-status snapshot stored per party (3); Master_Batch picked as the latest **done** link run for
the pair (4); "Needs review" derivation rule (5); `.12` XSD wording (6); "Go to export" disabled
with a reason, not hidden (7); roles/CSRF copied from `payment-file-link` (8); Idempotency-Key
middleware used, not opted out (9); no `*.requested` audit event (10); run finding codes under
`rules.run.*` (11); auto-start on new approvals since the last run (12).

Items that are genuine disagreements or unknowns, not decisions this design is confident enough to
treat as settled:

1. **MT101 exclusion (R6.4).** The requirements state "the batch is not a Payment_Batch, or is an
   MT101 batch" → 422 `wrong_kind`, but the ticket's own Context section and screen spec both say
   pre-flight checks "a payment file (pain.001 .03, .09, .12 or MT101)". This design follows R6.4
   literally (pain.001 only, since MT101 has no `PstlAdr` byte range or XSD to splice/validate and
   nothing else in R1–R17 defines an MT101 code path), but the screen spec's wording should be
   corrected or the scope decision should be revisited by a human before this ships — it is a real
   conflict between two cited sources, not a gap this design can safely paper over.
2. **500-transaction performance fixture provenance.** R16.1 requires the integration test to
   "seed" 500 transactions but does not say whether that must be `data/demo/`'s own 500-master-
   record file (494 payment transactions, not 500 exactly — one ambiguous pair shares one payment
   per the README) or a separately generated fixture. This design assumes a separately generated
   500-transaction fixture (synthetic, reusing `packages/synth` generators) is acceptable so the
   count is exactly 500; a human should confirm this is an acceptable use of `packages/synth`
   outside its M2-24 ticket, or that reusing the demo set's 494 with a documented rounding is fine.
3. **`chunk_results` JSON size.** 200 transactions' full `PreflightTxResult[]` (before/after findings
   per party, placed elements) could be large for files with many findings; no requirement bounds
   `preflight_jobs.chunk_results`'s row size, and this design does not add one. Worth a human's
   judgment on whether a size cap or a move to per-chunk rows is needed before a very large file is
   tested in production, though nothing in R1–R17 requires it for this ticket.
4. **Property test `numRuns` source.** The already-written property test hard-codes `RUNS = 1000`
   rather than reading `FC_NUM_RUNS` the way `packages/core/test/arbitraries.ts`'s `NUM_RUNS` export
   (used by the `linking` properties) does. This design documents the file as built rather than
   changing it, since R4.5 only requires "at least 1,000" and 1000 satisfies that; a human should
   decide whether to normalise it to the shared `NUM_RUNS` constant for consistency across specs.
