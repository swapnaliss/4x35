# Design Document

## Overview

M2-20 is journey step 6 (pillars P4/P5, ADR 0022): approved master-list addresses reach the payment
file being pre-flighted. A `PaymentFileLink` matches each payment-file party to a master-list record
by **account key** (IBAN, validated by checksum, or another account id as given) plus **normalised
name**. Exactly one match → `matched`; several → `ambiguous` (a person picks); none, or a party
missing either part of the key → `none`. Only a master record in `approved | edited` is ever applied
— a `matched` party whose record is not yet approved stays linked but is flagged not applied. There
is no fuzzy matching beyond the fixed normalisation (case fold, NFC, punctuation, whitespace, a
closed legal-form list).

Decisions already taken and stated, not reopened (requirements.md "Decisions taken before this
spec"; code already on disk):

- `packages/core/src/linking/{legal-forms.ts,normalise-name.ts,match.ts}` are **built**. This design
  documents them as built, not as re-specified, the same way `ingest-pain001/design.md` and
  `review/design.md` treat already-drafted core code.
- Ingest stores every linkable party's account at `location.account`, so linking never re-parses a
  file; `packages/core/src/entities/record.ts` already carries the schema for it (comments marked
  M2-20).
- Migration `0011_*` adds `link_runs` and extends `payment_file_links`.
- The job kind is `linking.link`. The API is workspace-scoped, zod-openapi, problem+json on error.

Out of scope: applying addresses to the file and pre-flight (M2-21); writing the corrected file
(M2-22); fuzzy name matching beyond the normalisation in this design.

## Architecture

```mermaid
flowchart LR
    subgraph core["packages/core/src/linking (pure, built)"]
        legal["legal-forms.ts\nLEGAL_FORMS, isLegalForm"]
        norm["normalise-name.ts\nnormaliseName (L3)"]
        match["match.ts\naccountKey, matchKey,\nlinkParties (L1, L4),\nisApplicable (L2), linkScope,\nmaskAccount"]
        norm --> match
        legal --> norm
    end
    subgraph server["apps/server/src/modules/linking (new)"]
        routes["routes.ts\nStart / List / Resolve"]
        job["job.ts\nlinking.link"]
        repo["repository.ts\n-> packages/db workspace.ts"]
        routes --> repo
        job --> repo
        job --> match
        routes --> match
    end
    db[("link_runs, payment_file_links\n(migration 0011)")]
    repo --> db
    job --> audit["Audit_Writer\npayment_file.linked, links.requested, link.resolved"]
    screen["apps/web .../links.tsx"] --> routes
```

`accountKey`, `matchKey`, `normaliseName`, `isApplicable`, `linkScope` and `linkParties` are pure
functions of their arguments, imported by both the job (to compute links) and the routes (to compute
`applied` and masked accounts for display). No framework, SDK or DB import reaches `packages/core`.

## Components and Interfaces

### Core (built; documented as-is)

#### `legal-forms.ts`

`LEGAL_FORMS_VERSION = "1"`; `LEGAL_FORMS: readonly string[]` (already-normalised tokens: `gmbh`,
`ag`, `kg`, `ltd`, `limited`, `plc`, `llc`, `inc`, `corp`, `pvt`, `pte`, `pty`, `kk`, `sa`, `sarl`,
`bv`, `nv`, `ab`, `oy`, `asa`, `spa`, `srl`, `ooo`, and more — see the file); `isLegalForm(token)`.

#### `normalise-name.ts`: `normaliseName(name)`

NFC → full case fold (`toUpperCase().toLowerCase()`, final sigma `ς → σ`) → NFC → remove `\p{P}` →
collapse whitespace to one space and trim → repeat (`fold`, bounded at 4 passes) until stable → split
on space → drop whole tokens in `LEGAL_FORMS`, unless that would drop every token (then keep the
pre-removal, folded tokens). Returns `null` for `null`/`undefined`/blank input, else a non-empty
string. This is **L3**.

#### `match.ts`

- `isValidIban(value)`: ISO 13616, mod-97 over the rearranged string.
- `accountKey({iban, other})`: tries each of `iban`, `other` (spaces removed, upper-cased) against
  `isValidIban`; the first that passes → `IBAN:<compact>`. Else `other` if non-blank → `ID:<other>`;
  else `iban` if non-blank → `ID:<iban>`; else `null`. A valid IBAN found in the `other` field is
  still reported `IBAN:...` (R3.4 — a master CSV's one `account` column holds both forms).
- `matchKey(p)`: `` `${accountKey(p.account)}\u0000${normaliseName(p.name)}` ``, or `null` if either
  part is `null`.
- `linkParties(parties, masters)`: builds a `Map<matchKey, masterId[]>` over `masters` (skipping
  `null` keys), de-duplicates and sorts each bucket, then maps every party to `{partyId, status,
  masterRecordId, candidateIds, key}` by bucket size (1 → `matched`; ≥2 → `ambiguous`; 0 or
  `key === null` → `none`). This is **L1** and, because it is a pure function of its two array
  arguments with internal sorting, also **L4**: it does not depend on `parties`/`masters` order and
  produces the same result on any permutation or repeat call.
- `APPLICABLE_STATES = ["approved", "edited"]`; `isApplicable(status)`: membership test. This is
  **L2**'s pure half.
- `LINKABLE_ROLES = ["debtor", "creditor", "ultimate_debtor", "ultimate_creditor"]`; `linkScope(
  packParties)`: empty input → all four roles; else `LINKABLE_ROLES` filtered to `packParties`.
- `maskAccount(account)`: `•••• ` plus the last 4 characters of `iban ?? other` with whitespace
  removed; `null` when neither is present or both are blank after trimming.

### Server: `apps/server/src/modules/linking/` (new)

Mirrors `modules/review/{routes.ts,repository.ts,service.ts}` and `modules/structuring/structure.job.ts`
in shape; mirrors `modules/retention/repository.ts` for the audit-writing pattern.

#### `repository.ts`

New methods added to the existing workspace-scoped factory (`packages/db/src/repo/workspace.ts`
`forWorkspace(...)`, same pattern as Review_Repository and `paymentFileLinks` already there):

- `linkRuns.insert(tx, {paymentBatchId, masterBatchId, packRef, chunks, createdBy})`: inserts one
  `link_runs` row with `status: "queued"`, `doneChunks: []`. Relies on the unique
  `(payment_batch_id, master_batch_id)` constraint; a concurrent duplicate insert is caught by the
  route (see Start_Endpoint) rather than retried blindly.
- `linkRuns.getByPair(paymentBatchId, masterBatchId)`.
- `linkRuns.get(runId)`.
<br>- `linkRuns.markChunkDone(tx, runId, chunk)`: `UPDATE link_runs SET done_chunks = array_append(
  done_chunks, $chunk) WHERE id = $runId AND NOT ($chunk = ANY(done_chunks))`, returning whether a row
  changed (idempotent re-run of the same chunk changes nothing, R8.7).
- `linkRuns.markDone(tx, runId)`: `UPDATE link_runs SET status = 'done', finished_at = now() WHERE id
  = $runId AND status = 'queued'`, returning whether a row changed (guards R8.5/R8.6 against a
  second completion write).
- `links.insertMany(tx, rows)`: `INSERT INTO payment_file_links (...) VALUES ... ON CONFLICT (run_id,
  party_record_id) DO NOTHING` (R8.3).
- `links.listByRun(runId, {status?})`, `links.get(linkId)`, `links.resolve(tx, linkId, {resolution,
  masterRecordId, actorId, actorKind})` (compare-and-set on `resolution IS NULL`, mirroring
  Review_Repository's compare-and-set on `version`).
- `links.counts(runId)`: one grouped query returning `{matched, ambiguous, none, notApplied}` —
  `notApplied` is `count(*) where status = 'matched' and masterRecordId's record status not in
  (approved, edited)` (a join to `records`, computed in SQL using `isApplicable`'s same two values,
  kept in sync by a shared constant re-exported from `@4x35/core`).

All queries go through `forWorkspace(...)`, never a bare table read (structure.md).

#### `job.ts`: the `linking.link` job (pg-boss, `defineJob`)

```ts
export const LINK_JOB = "linking.link";
export const LINK_STEP = "link";
export const LinkChunk = z.object({
  workspaceId: z.uuid(),
  runId: z.uuid(),
  partyRecordIds: z.array(z.uuid()).min(1).max(200),
});
```

Keyed `(paymentBatchId, packRef, "link", chunk)` via the existing `JobKey`/`fanOut` (`apps/server/src
/jobs/enqueue.ts`, the same helper `structure.job.ts` and the parse job use) — `fanOut`'s chunk size
is `CHUNK_SIZE = 200` from `packages/core/src/jobs/chunk.ts`, satisfying R8.1 without a new constant.

Handler (`structureChunk`-shaped):

1. Lock the `link_runs` row (`SELECT ... FOR UPDATE`), return early if its status is not `queued` (a
   second worker picking up a already-`done` run's stray message).
2. Load the parties (`records` rows by id, `location.account`/`name`) and the master-list records of
   `masterBatchId` (all of them — the master list is the right-hand side of every chunk's match).
3. Call `linkParties(parties, masters)` (pure, imported from `@4x35/core`).
4. For each result, compute `matchKey` and hash it: `sha256(matchKey)` is stored as `match_key`;
   neither the account key nor the normalised name is stored (R8.4 — "neither value" means the
   plaintext inputs to the hash, not the hash itself).
5. `links.insertMany(tx, rows)` with `ON CONFLICT (run_id, party_record_id) DO NOTHING` (R8.3).
6. `linkRuns.markChunkDone(tx, runId, key.chunk)`.
7. If every chunk (`doneChunks.length === chunks` after the update) is now done: `linkRuns.markDone`,
   then compute final counts (`links.counts`) and write `payment_file.linked` with `{runId,
   masterBatchId, matched, ambiguous, none}` in the **same transaction** (R8.5/R8.6 — the audit
   write and the status flip commit together, outbox-style, same pattern as `recordAudit` inside
   `retentionRepository`). `markDone`'s compare-and-set (`status = 'queued'`) means a second, late
   chunk-completion race writes no second audit event (R8.7): only the transaction that flips
   `queued → done` runs this block.

No `PaymentFileLinked` event bus is threaded by any other reader in this codebase (grep found no
`DomainEvent`/outbox table beyond the audit log and Drizzle's own transaction). This design treats
"emit the `PaymentFileLinked` event" (R8.6) as satisfied by the `payment_file.linked` audit row
written in the same transaction as the completion — the audit log is this system's event log (as
`docs/architecture.md` §8 and the Review design's `BatchReviewed` comment-only usage confirm: no
ticket in this codebase has built a separate event-bus table). **This mapping is called out under Open
points below** since M2-21/M2-22 (the declared consumers) have not landed and the requirement's
exact wire shape for "the `PaymentFileLinked` event" is not otherwise pinned down by any existing
code.

#### `routes.ts`

Three zod-openapi routes, each an `AUTHZ_MATRIX` row (`apps/server/src/authz/matrix.ts`), Problem_Response
on every error path, CSRF on the session path, workspace-scoped 404 on cross-workspace ids (never a
403 that would leak existence, matching Review_Routes' pattern).

**`POST /api/v1/workspaces/{id}/batches/{batchId}/links`** — body `{masterBatchId}`.

1. 404 if `batchId` or `masterBatchId` is not in this workspace.
2. 422 if `batchId`'s batch is not `kind: "payment_file"` or `masterBatchId`'s is not
   `kind: "master_list"`.
3. 409 if the payment batch's status has not reached `parsed` (or later — any `BATCH_ACTIVE_STATES`
   member at or after `parsed`; the design treats "parsed yet" as `status !== "uploaded" &&
   status !== "parsing"`, since structuring/review proceed independently of linking).
4. If `linkRuns.getByPair` already finds a run: return 200 with it, enqueue nothing (R9.2).
5. Else, in one transaction: `linkRuns.insert`, `fanOut` the party record ids of `linkScope(pack
   parties)` roles into `linking.link` jobs, write `links.requested` audit event, return 202 with the
   new run.
6. CSRF required on the session path (existing `authorize` middleware); `Idempotency-Key` handled by
   the existing `Idempotency_Middleware` (already wraps every POST by default, no opt-out listed).

**`GET /api/v1/workspaces/{id}/batches/{batchId}/links?status=`**

404 on cross-workspace `batchId`. Returns `{run: LinkRunSummary | null, counts: {matched, ambiguous,
none, notApplied}, items: LinkItem[]}`. `status` (`matched|ambiguous|none`) filters `items`. Every
account in the response (party and candidate) is passed through `maskAccount` before serialisation —
never the raw value, matching the screen spec's "no full account number... anywhere... in the DOM."

**`POST /api/v1/workspaces/{id}/links/{linkId}/resolve`** — body `{masterRecordId: string | null}`.

1. 404 on cross-workspace `linkId`.
2. 409 if the link's status is `matched` (nothing to resolve).
3. If already resolved: same choice → 200, no new audit event (R11.5, business-level idempotency,
   distinct from the `Idempotency-Key` header mechanism which also applies); different choice → 409,
   stored resolution unchanged.
4. If not resolved: 422 if `masterRecordId` is non-null and not one of `candidateIds`; else store
   `{resolution: masterRecordId === null ? "keep_original" : "master_record", masterRecordId,
   resolvedBy: actor.id, resolvedActorKind: actor.kind, resolvedAt: now()}`, write `link.resolved`
   (subject `link:<id>`) with actor and time, return 200.
5. CSRF on session path; `Idempotency-Key` as above, with the middleware itself (not this route's own
   logic) preventing a second audit event for a replayed key (R11.8).

### Authz_Matrix additions

```ts
"POST /api/v1/workspaces/{id}/batches/{batchId}/links":
  { access: "reviewer", workspace: true, token: "records:edit" },
"GET /api/v1/workspaces/{id}/batches/{batchId}/links":
  { access: "reviewer", workspace: true, token: "records:read" },
"POST /api/v1/workspaces/{id}/links/{linkId}/resolve":
  { access: "reviewer", workspace: true, token: null },
```

Matches R12.1–R12.3 exactly: Resolve is session-only (no token scope grants it, same shape as
bulk-approve's `token: null` row in the review design).

### Links_Screen (`apps/web/src/routes/batches/$batchId/links.tsx`)

Built to `docs/design/screens/link-review.md` (already authored; this design does not restate its
layout, states or copy table, only the data it needs). Route reads `GET .../links`; the Start panel
calls `POST .../links`; each keyboard/pointer pick calls `POST /links/{linkId}/resolve` with a fresh
`Idempotency-Key`. Copy keys come only from the screen spec's `## Copy` table, synced into
`apps/web/src/i18n/en.json` by `apps/web/scripts/sync-copy.mjs` (design.md steering §5, §1). Keyboard
map, five states (empty/loading/error/partial/success) and the component list are exactly as the
screen spec defines them — see that file for the authoritative detail.

`apps/web/e2e/links.spec.ts` (new, alongside the existing `thin-slice*.spec.ts`/`column-mapping.spec.ts`
patterns): a keyboard-only path (`j`/`k`/`1`–`9`/`n`) through at least one ambiguous and one no-match
party, loading/empty/error states, and an axe scan (reusing the `gallery-a11y.spec.ts` axe harness)
asserting zero WCAG 2.2 AA violations.

## Data Models

### Migration `0011_*` (new; `packages/db/src/schema/linking.ts`, hot file — coordinate)

```ts
export const LINK_RUN_STATUSES = ["queued", "done"] as const;
export const RESOLUTIONS = ["master_record", "keep_original"] as const;
export const ACTOR_KINDS = ["session", "token"] as const; // resolvedActorKind only

export const linkRuns = pgTable(
  "link_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    paymentBatchId: uuid("payment_batch_id").notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    masterBatchId: uuid("master_batch_id").notNull()
      .references(() => batches.id, { onDelete: "cascade" }),
    packRef: text("pack_ref").notNull(),
    status: text("status").notNull(), // CHECK queued | done
    chunks: integer("chunks").notNull(), // CHECK >= 0
    doneChunks: integer("done_chunks").array().notNull().default([]),
    createdBy: uuid("created_by"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    uniqueIndex("link_runs_pair_idx").on(t.paymentBatchId, t.masterBatchId),
    enumCheck("link_runs", t.status, "status", LINK_RUN_STATUSES),
    check("link_runs_chunks_check", sql`${t.chunks} >= 0`),
  ],
);
```

`payment_file_links` (existing table, extended — the current columns `id`, `paymentBatchId`,
`partyLocation`, `masterRecordId`, `matchKey`, `status`, `createdAt` stay; new columns):

```ts
runId: uuid("run_id").references(() => linkRuns.id, { onDelete: "cascade" }),
partyRecordId: uuid("party_record_id").references(() => records.id, { onDelete: "cascade" }),
candidateIds: uuid("candidate_ids").array().notNull().default([]),
resolution: text("resolution"), // CHECK master_record | keep_original, nullable
resolvedBy: uuid("resolved_by"),
resolvedActorKind: text("resolved_actor_kind"), // CHECK session | token, nullable
resolvedAt: timestamptz("resolved_at"),
```

New unique index `payment_file_links_run_party_idx` on `(run_id, party_record_id)` (R7.4, backs the
job's `ON CONFLICT`). Grants (R7.5): `GRANT SELECT, INSERT, UPDATE, DELETE ON link_runs TO
fourx35_app` with no `TRUNCATE`, following the pattern already set in `0006_purge_tombstone_app_role.sql`
for the restricted app role — `link_runs` and `payment_file_links` are ordinary mutable tables (not
append-only like `decisions`/`audit_events`), so no immutability trigger is added.

**Purge (R7.6)**: `packages/db/src/repo/retention.ts`'s `deletePaymentFileLinks` already deletes
`payment_file_links` rows whose `paymentBatchId` matches, or whose `masterRecordId` belongs to the
purged batch's records; this design extends it (same function) to also match rows via `run_id →
link_runs.payment_batch_id`/`master_batch_id`, and adds `deleteLinkRuns(batchId)` deleting `link_runs`
where `paymentBatchId = batchId OR masterBatchId = batchId`, called before `deletePaymentFileLinks`
in `purge-job.ts`'s existing per-batch sequence. `packages/core/src/retention/cascade.ts`'s
`PurgeCounts` gains a `linkRuns: number` field alongside the existing `paymentFileLinks: number`.

### Core entity changes

None beyond what is already on disk: `RecordLocationSchema`'s `cell`/`xml`/`mt` variants already
carry the `account` fields the M2-20 comments describe (`packages/core/src/entities/record.ts`).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The prework above classifies most acceptance criteria as EXAMPLE or INTEGRATION (endpoint branches,
schema facts, DB constraints, screen behavior) because they describe one concrete scenario or an I/O
boundary. Four criteria groups are genuine universal properties over the pure linking functions, and
the ticket names them **L1–L4** verbatim; this design keeps those ids next to P1–P4.

### Property 1: L1 a party is matched only when exactly one master shares its key

FOR ALL finite lists of parties and master records (including parties and masters with blank,
malformed, or valid-IBAN accounts in either field, and with null, blank, or non-empty names, in any
order), THE Match_Function SHALL satisfy: `linkParties(parties, masters)` reports a party as
`matched` with `masterRecordId = m.id` if and only if a brute-force oracle — scanning `masters` for
every `m` whose `matchKey(m) !== null` and `matchKey(m) === matchKey(party)` — finds exactly one such
`m`, and reports `ambiguous` with `candidateIds` equal to the oracle's sorted, de-duplicated id set if
and only if the oracle finds two or more, and reports `none` if and only if the oracle finds zero or
`matchKey(party) === null`.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 14.1**

### Property 2: L2 only an approved or edited master record is ever applicable

FOR ALL record status strings drawn from `RECORD_STATES` (and, independently, from arbitrary
non-`RecordStatus` strings), THE Applicable_Function SHALL satisfy: `isApplicable(status) === true`
if and only if `status === "approved"` or `status === "edited"`; and FOR ALL `PartyLink` results
produced by `linkParties` together with a master-record status for each candidate, THE system SHALL
satisfy: a `matched` link's reported `Applied_Flag` is `true` if and only if `isApplicable` accepts
the status of the one `masterRecordId` it names, and every `ambiguous` or `none` link's `Applied_Flag`
is always `false`.

**Validates: Requirements 5.1, 5.2, 5.3, 14.2**

### Property 3: L3 name normalisation is idempotent and insensitive to case, NFC form, and whitespace

FOR ALL non-blank strings built from Latin (with diacritics), CJK, Devanagari, Arabic and Cyrillic
code points, with whitespace runs of 3 or more, tabs, non-breaking spaces, in both NFC and NFD form,
and optionally with one or more `LEGAL_FORMS` tokens inserted as whole words, THE Normalise_Function
SHALL satisfy: `normaliseName(normaliseName(s)) === normaliseName(s)` (idempotence), and
`normaliseName(s1) === normaliseName(s2)` whenever `s1` and `s2` differ only in letter case, in NFC
vs. NFD normalisation form, or in the length of a whitespace run between two tokens; and for every
string consisting only of `LEGAL_FORMS` tokens, `normaliseName(s)` is non-null and non-empty.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 14.3**

### Property 4: L4 linking is deterministic and independent of input order

FOR ALL finite lists of parties and master records, THE Match_Function SHALL satisfy: running
`linkParties(parties, masters)` twice on the same two lists returns, for every `partyId`, the same
`{status, masterRecordId, candidateIds}`; and running it again after independently shuffling the
order of `parties` and of `masters` returns, for every `partyId`, the same `{status, masterRecordId,
candidateIds}` as the unshuffled run.

**Validates: Requirements 4.6, 14.4**

#### Property reflection

- L1 and L2 could be read as overlapping (both touch `matched`), but they test different functions:
  L1 is about which master record `linkParties` names; L2 is about whether that named record's
  *status* makes the link applicable. Keeping them separate avoids one property asserting two
  unrelated invariants and keeps each test's failure message specific.
- A fifth property for `accountKey`/`maskAccount` in isolation was considered (prework 3.1–3.2,
  10.4) and folded into L1's generator and into direct unit tests instead, since the ticket fixes the
  named set at L1–L4 and `accountKey` is already fully exercised as the first half of `matchKey`,
  which L1's oracle recomputes independently.
- `linkScope` (prework 5.4–5.5) is a small, finite-domain filter with no interesting randomised
  input space beyond "role present or absent"; it is covered by example tests, not a property.

## Property Test Plan

File: `packages/core/test/linking/match.property.test.ts` (L1, L2, L4) and
`packages/core/test/linking/normalise-name.property.test.ts` (L3), both under
`packages/core/test/linking/*.property.test.ts` per `specs.md`. Library: fast-check, already a
dependency. Each property is **one** fast-check test whose name contains its id (`L1`, `L2`, `L3`,
`L4`), tagged `**Feature: payment-file-link, Property <n> (L<n>): <text>**` above the test, with
`numRuns: NUM_RUNS` where `NUM_RUNS = Math.max(1000, Number(process.env.FC_NUM_RUNS ?? 0) || 0)`
(reusing `packages/core/test/arbitraries.ts`'s existing export, satisfying the ticket's "≥ 1,000").

### Domain arbitraries (new, `packages/core/test/linking/arbitraries.ts`, extending `../arbitraries.ts`)

- `scriptText`: `fc.oneof` over code-point ranges for CJK, Devanagari, Arabic, Cyrillic and Latin
  with diacritics, each piece optionally run through `normalForm` (existing helper: random NFC/NFD).
- `whitespaceRun`: reuses `../arbitraries.ts`'s `whitespace`/`addressLine` generator, extended to
  guarantee runs of 3 or more spaces, a tab, and a non-breaking spaces (`\u00A0`) as explicit cases
  (`fc.constantFrom` mixed into the whitespace alphabet) alongside the existing generated whitespace.
- `legalFormToken`: `fc.constantFrom(...LEGAL_FORMS)` (imported from `@4x35/core`), used both as a
  standalone name (all-legal-form edge case) and spliced into a longer generated name as an extra
  token, for L3.
- `nameAroundLegalForms`: composes `scriptText`/`whitespaceRun`/`legalFormToken` into a full name,
  yielding both "ordinary name" and "name entirely made of legal-form tokens" shapes.
- `ibanLike`: generates a syntactically valid IBAN (two letters, two digits, 11–30 alphanumerics) and
  then computes its correct check digits so `isValidIban` accepts it, alongside an arbitrary that
  mutates one digit to produce an invalid-but-IBAN-shaped string — covers R3.1/R3.4's "valid IBAN in
  either field" and the "invalid IBAN falls back to ID" branch inside L1's generator.
- `accountInput`: `fc.record({iban: fc.option(fc.oneof(ibanLike.valid, fc.string())), other:
  fc.option(fc.string())})`, each field independently blank, arbitrary text, or a valid/invalid IBAN
  — so L1's generated parties and masters exercise every `accountKey` branch (R3.1–R3.4) without a
  separate property.
- `linkPartyArb` / `linkMasterArb`: `fc.record({id: fc.uuid(), account: fc.option(accountInput),
  name: fc.option(nameAroundLegalForms)})`, used by L1 and L4 to build `parties`/`masters` arrays of
  0–12 entries each, including duplicate accounts/names across different ids (to produce genuine
  `ambiguous` cases) and entries with a `null` account or name (to produce `none` cases, R4.4).
- Lengths: not directly relevant to `normaliseName` (it has no length limit of its own), but the
  party-name generator includes lengths around the ISO element limits per steering (15/16/17, 34/35/
  36, 69/70/71 code points) so names near `TwnNm`/`StrtNm`-length boundaries are exercised the same
  way the review and ingest-pain001 suites already do, even though linking itself enforces no limit.

### Planted bugs (recorded now; counterexample and seed filled in by the task that adds each test, per `specs.md`: "a property that never failed proves nothing")

| Property | Planted bug | Expected failure shape |
|---|---|---|
| L1 | `linkParties` matches on `accountKey` alone, ignoring the name half of the key (bucket by `accountKey(p.account)` instead of `matchKey(p)`) | Two masters with the same account but different names collapse into one bucket; a party that should be `matched` to the name-matching one is reported `ambiguous` (or matched to the wrong id) once fast-check generates two masters sharing an account with distinct names — shrinks to the minimal two-master, one-party case. |
| L1 (second planted bug, "first hit when several") | `linkParties` returns the first element of a multi-hit bucket as `matched` instead of `ambiguous` (`hits.length >= 1 ? matched : none`, dropping the `> 1` branch) | Any generated case with two masters sharing one key now reports `matched` with an arbitrarily-ordered id instead of `ambiguous`; shrinks to the minimal two-identical-master case, and is also order-dependent (fails L4 simultaneously), which the test's failure message calls out. |
| L2 | `isApplicable` treats `needs_review` (or any pending status) as applicable — e.g. membership test loosened to `status !== "unknown"` | A master record with status `needs_review` (or `auto_approvable`, `pending`, `proposed`) makes a `matched` link's `Applied_Flag` wrongly `true`; shrinks to the minimal single non-`approved`/`edited` status. |
| L3 | `normaliseName` skips the second NFC pass and/or uses only `toLowerCase()` without the full fold (drops `toUpperCase().toLowerCase()` and the final-sigma mapping) | An NFD-form input, or one containing a Greek final sigma `ς`, normalises to a different string than its NFC/non-final-sigma counterpart; fast-check shrinks to the minimal single-character NFD vs. NFC pair (or a one-word name ending `ς` vs. `σ`). |
| L4 | `linkParties` iterates `masters` in a way that makes bucket order (and so which candidate id sorts "first" before the final `.sort()`) depend on insertion order — e.g. `candidateIds` built without the `.sort()` call | Shuffling the `masters` array changes `candidateIds`' order for an `ambiguous` party (string array inequality even though the id set is the same); shrinks to the minimal two-master ambiguous case under a two-element shuffle. |

Each planted bug is introduced, the test is run to capture fast-check's actual counterexample and
seed, both are pasted into the test file as a header comment, and then the real implementation is
restored — exactly as `ingest-pain001/design.md` and `review/design.md` describe for their own
properties.

## Error Handling

- Every route refusal is `application/problem+json` (`{type: "about:blank", title, status, detail}`),
  matching `Review_Routes`' and the app-wide `defaultHook` convention — no raw zod message ever
  reaches the client.
- Cross-workspace ids (`batchId`, `masterBatchId`, `linkId`) are 404, never 403: the workspace-scoped
  repository returns `undefined`/empty for an out-of-scope id, and the route turns that into 404
  before any business logic runs (same pattern as Review_Routes, avoiding an existence leak).
- `422` is used for input-shape/validation refusals (wrong batch kind, `masterRecordId` not a
  candidate); `409` for state conflicts (a run already exists is **not** an error — it's 200 — but a
  payment batch that is not parsed yet, or a link that is `matched` or resolved differently, is).
- The job handler never throws for a normal "chunk already done" re-run — it detects the no-op via
  `markChunkDone`'s compare-and-set returning no change and returns early, leaving pg-boss's
  retry/dead-letter machinery (`RETRY_LIMIT = 3`, jittered backoff, `apps/server/src/jobs/registry.ts`)
  for genuine failures (a DB error, a malformed payload caught by `LinkChunk.parse`).
- A `link_runs` unique-constraint violation on insert (two concurrent Start requests racing before
  either commits) is caught by the route: on a unique-violation error it re-reads
  `linkRuns.getByPair` and returns 200 with the row the other request created, rather than
  propagating a 500 — the same "insert, or read the existing row" idiom the ticket's R9.2 describes
  for the ordinary (non-racing) case.
- Every outbound call (DB, pg-boss) already goes through the project's existing timeout/retry
  conventions (engineering-standards.md); this ticket adds no new outbound call type.

## Testing Strategy

### Unit tests

- `packages/core/test/linking/match.test.ts`: `isValidIban` and `accountKey` tables (valid/invalid
  IBAN in each field, blank fields, R3.1–R3.4); `linkScope` table (empty pack parties → all four
  roles; a pack naming a subset; a pack naming unknown roles mixed with known ones, R5.4/R5.5);
  `maskAccount` table (short accounts, accounts with internal whitespace, both fields blank).
- `packages/core/test/linking/normalise-name.test.ts`: null/blank input → `null` (R2.5); a Greek
  final-sigma example; an all-legal-form-tokens example kept non-empty (R2.4).
- `packages/db/test/schema/linking.test.ts` (or the existing migration-snapshot test harness): the
  `link_runs` unique pair constraint and `payment_file_links`'s `(run_id, party_record_id)` unique
  index each rejected by a duplicate insert (R7.2, R7.4); grants assert no `TRUNCATE` on `link_runs`
  for `fourx35_app` (R7.5).

### Property tests

L1–L4 exactly as specified above, one fast-check test per property, `numRuns ≥ 1000`, each with its
planted-bug record. See Property Test Plan.

### Integration tests (`apps/server/test/integration/linking.test.ts`)

| AC | Test |
|---|---|
| R9.1–R9.5 | Start_Endpoint: happy path (202, run created, job enqueued, audit `links.requested`); existing-pair replay (200, nothing enqueued); cross-workspace batch/master (404); wrong batch kind (422); payment batch not yet parsed (409) |
| R9.6–R9.7 | CSRF required on session POST; `Idempotency-Key` replay returns the stored response, enqueues nothing twice |
| R10.1–R10.7 | List_Endpoint: no-run shape; done-run shape with counts and masked items/candidates; `status` filter; `notApplied` count against a `needs_review` fixture; cross-workspace 404 |
| R11.1–R11.9 | Resolve_Endpoint: ambiguous → stored + audited; `none` → `keep_original`; `matched` → 409; invalid candidate → 422; same choice replay → 200/no new audit; different choice → 409 unchanged; CSRF; `Idempotency-Key`; cross-workspace 404 |
| R8.1–R8.7 | Job: chunking at the 200-id boundary (201 ids → 2 chunks); `ON CONFLICT DO NOTHING` re-run changes no row; all-chunks-done → run `done` + exactly one `payment_file.linked` audit row with correct counts; re-running a done chunk writes no second audit event |
| R7.6 | Purge: a payment batch's `link_runs` and `payment_file_links` rows are gone after purge; a master batch referenced by a run is handled the same way |
| Ticket AC 2, R15.1 | Full-pipeline: the synthetic demo pain.001 linked to the synthetic demo master list reports exactly 482 matched, 6 ambiguous, 6 none for creditors, and `none` for the debtor (fixtures: `fixtures/ingest/pain001/` demo file plus a synthetic master-list CSV committed under `fixtures/linking/` by this ticket if M2-24 has not landed by the time this task runs — see Open points) |
| Ticket AC 3, R15.2 | A party matched to a `needs_review` master record is reported `matched` with `applied: false` |
| Ticket AC 5 | Authz_Matrix rows for all three endpoints (reviewer/owner session, `records:read`/`records:edit`/no-token cells, non-member 404) |

### End-to-end (`apps/web/e2e/links.spec.ts`)

Keyboard-only path through the Links_Screen (start a run, wait for completion, navigate with `j`/`k`,
resolve an ambiguous party with a digit key, resolve a no-match party with `n`); loading, empty and
error states per the screen spec; an axe scan asserting zero WCAG 2.2 AA violations (ticket AC 6).
Screenshot review at 375/768/1440, light and dark, all states, is the `ui-reviewer` agent's PASS gate
(ticket AC 7), run outside this test file.

## Open points

Gaps between `requirements.md`/this design and `docs/design/screens/link-review.md` that the screen
spec states more richly than the API/requirements fix, recorded here rather than decided:

- **Run statuses.** `requirements.md` R7.1 and this design's `link_runs.status` are only `queued |
  done`. The screen spec's Progress and Error states describe `queued`, `running`, `failed` and
  `done`, and a "Try again" action that retries a failed run. Neither `requirements.md` nor the
  ticket's Scope/AC mentions a `running` or `failed` status, and no retry/failure path is specified
  for the job. Whether `link_runs` needs a third (`running`) or fourth (`failed`) status, and how a
  failed run is retried without violating the `(payment_batch_id, master_batch_id)` uniqueness, is
  left open.
- **Extra response fields the screen needs.** The screen spec's List response implies per-item
  `proposedLines` for each candidate (R10.3 already includes this) but also a role-labelled,
  risk-sorted, "most-recent-decision-first" ordering of `items` (its Party list section 6), a party's
  `partyRole` display label (debtor/creditor only — ultimate parties are not mentioned in the screen
  spec though they are `Linkable_Roles`), and per-candidate `recordStatus` secondary text ("Ready for
  bulk approve" for `auto_approvable`, "Still being structured" for `running`/pre-proposal states).
  `requirements.md` R10.2–R10.3 fix the response shape at a coarser grain. Whether the ordering and
  these extra display fields belong in the API response or are computed client-side from the fields
  R10 already specifies is left open.
- **Master-list picker.** The screen spec's Start panel (section "Interactions") specifies a `Select`
  listing the workspace's master-list batches with a secondary line (`{{records}} records · uploaded
  {{date}} · reviewed {{reviewed}} of {{records}}`) and an empty state when no master list exists in
  the workspace. `requirements.md` and the ticket say nothing about a master-list-listing endpoint;
  this design's Start_Endpoint takes a `masterBatchId` the caller already has. Whether an existing
  batches-listing endpoint already supplies the Select's data, or a new one is needed, is left open.
- **Demo fixture ownership.** R15.1/ticket AC 2 require the 482/6/6 creditor counts and `none` debtor
  count against "the synthetic demo pain.001 and master list (M2-24's fixtures, or equivalent...  if
  M2-24 has not landed)." Whether M2-24 lands before this ticket's integration test is written, and
  therefore whether this ticket commits its own fixtures under `fixtures/linking/` or reuses M2-24's,
  is left open — tracked the same way the ticket itself frames it, not decided here.

## Open points resolved and as-built notes (M2-20)

Decided by the implementing session (Claude Code) from the ticket, the screen spec and the code;
recorded here so the spec matches what shipped.

- **Run statuses.** `link_runs.status` stays `queued | done`. A chunk job that fails is retried by
  pg-boss (3 retries, then the dead-letter queue the owner sees under admin dead letters); the
  screen shows `queued` with the stalled line after 30 s. No `failed` status and no retry button
  (the screen spec's "Run failed" state is not built). `link_runs.chunks` and `done_chunks` give the
  progress (`chunksDone` of `chunks` in the API).
- **Response fields.** The list endpoint returns the order the screen needs (open ambiguous, open
  none, resolved, matched; file order within each) and `counts.open`; matched links carry their one
  candidate; the role label, the record-state secondary text and "most recent decision first" for
  resolved rows are computed in the web app. The API returns `actorId` only; the screen says "you" or
  "a workspace member".
- **Master-list picker.** The existing `GET /api/v1/workspaces/{id}/batches` supplies it (CSV/XLSX
  batches that are parsed). There is no reviewed count in that list, so the option line is
  "{{records}} records · uploaded {{date}}" (`links.start.optionDetail`, spec copy updated).
- **Demo fixture.** M2-24 landed: the integration test uses `data/demo/contractors.csv` and
  `data/demo/payroll.pain.001.001.09.xml` and checks every creditor against `gold.jsonl` by
  EndToEndId: 482 / 6 / 6, and the debtor (the paying company, in every pack's scope) is `none`.
  The list counts are therefore 482 / 6 / 7.
- **Account on master records.** CSV/XLSX extraction now copies the `iban` / `account` cells (the
  confirmed map's roles, or the headers `iban` / `account` in auto detection) to
  `location.account {iban, other}`; MT101 ingest stores `location.account` (first line without the
  slash, null otherwise). A batch uploaded before this change has no account key and links as `none`.
- **Purge.** `deletePaymentFileLinks` also deletes the link runs where the purged batch is the
  payment file or the master list (their links go by cascade); no new purge step.
- **Resolve on a matched link** answers 409 (`not_open`); a master record outside the candidates 422
  (`not_a_candidate`); the same choice again 200 with no event; another choice 409
  (`already_resolved`). Only a signed-in person resolves (token cell null).
- **Proposed lines** (display only) group the latest proposal's fields: AdrLine…, BldgNm Flr Room,
  StrtNm BldgNb, PstBx, DstrctNm TwnLctnNm, PstCd TwnNm, CtrySubDvsn, Ctry.
- **Not built on this screen:** "Open the record" (record detail is M2-19), the reopen of a decision
  (no API), `lang` attributes per country.
