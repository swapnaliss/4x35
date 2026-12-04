# Design Document

## Overview

Storyboard e2e (M2-26, ADR 0016) is one Playwright spec, `e2e/storyboard.spec.ts`, run by `make e2e-prod`, that drives the deployed Render production service through the four storyboard scenes from 0:35 to 2:10 (PROJECT.md §2) with synthetic data, in a dedicated `e2e` workspace, and writes the measurements the README and video may quote to `docs/evidence/storyboard-run-<date>.json`. It changes no product code (BL-01 7312356401 tracks the gold-row rejections the run will surface). The design below covers only the e2e spec, its config, its small pure helpers, and the evidence writer — not the product under test.

Nothing here is invented beyond what the ticket and requirements name. The pre-flight bank pack is resolved by inspecting `packages/rulepacks/packs/` (read-only): `nordea` exists at `1.1.0.json`, extends `cbpr-plus-generic@1.1.0`, and cites a real source (Nordea's Corporate Access Payables MIG for pain.001.001.09, retrieved 2026-11-24). It is a verifiable existing pack and is named as "one bank pack" for Requirement 6. No other named pack (`bnp-paribas`, `danske`, `deutsche-bank`, `handelsbanken`, `ing`, `seb`, `zkb`) was substituted; `nordea` is chosen because its MIG explicitly targets pain.001.001.09, the Payment_File's message version.

## Architecture

```mermaid
flowchart TD
    MK[make e2e-prod] -->|1. fetch-xsd.sh| XSD[XSD cache]
    MK -->|2. playwright test| PW[e2e/storyboard.spec.ts]
    PW -->|APP_BASE_URL| TARGET[E2E_Target: deployed Render service]
    PW -->|sign in E2E_USER_EMAIL/PASSWORD| WS[workspace: e2e]
    PW --> S1[test.step 0:35-0:55]
    PW --> S2[test.step 0:55-1:35]
    PW --> S3[test.step 1:35-1:55]
    PW --> S4[test.step 1:55-2:10]
    S1 --> HEALTH[Health_Report: screen + API]
    S2 --> REVIEW[Review_Queue: r0061, r0002, r0003 + bulk approve]
    S3 --> PREFLIGHT[Preflight_Run vs nordea pack]
    S4 --> EXPORT[Export_Artefact downloads + sha256 + XSD]
    PW --> EV[Evidence writer]
    EV --> FILE[docs/evidence/storyboard-run-date.json]
    PW -.trace/screenshots.-> REVIEWDIR[.review/M2-26/]
```

- `e2e/playwright.config.ts` is the root Playwright project: reads `APP_BASE_URL`, declares one serial project on the Chrome channel, sets `use.trace`/`use.screenshot` output to `.review/M2-26/`.
- `e2e/storyboard.spec.ts` is one `test.describe.serial` block with exactly four `test.step` calls, one per scene, named with the scene's time range (Requirement 8).
- `make e2e-prod` runs `scripts/fetch-xsd.sh` then the Playwright project (Requirement 1.4).
- The spec contains no `page.route` call anywhere (Requirement 2.6); this is enforced by the grep in the ticket's Validation Gate, not by code in the spec.

## Components and Interfaces

### E2E_Config (`e2e/playwright.config.ts`)
- Reads `APP_BASE_URL` for `use.baseURL`.
- `projects: [{ name: "chrome", use: { channel: "chrome" } }]`, `fullyParallel: false`, one worker (serial).
- `use.trace: "on"`, `use.screenshot: "on"`, `outputDir`/trace/screenshot paths under `.review/M2-26/`.

### Env guard (pure helper, used at spec start)
- `validateEnv(env: Record<string, string | undefined>): EnvCheckResult` where `EnvCheckResult = { ok: true } | { ok: false; missing: string }`.
- Checks `APP_BASE_URL`, `E2E_USER_EMAIL`, `E2E_USER_PASSWORD` in that order; returns the first missing name. The spec's first line calls this and fails immediately (`test.beforeAll`) if `ok` is false, before any request (Requirement 1.5).

### Healthz parser (pure helper)
- `parseHealthz(body: unknown): HealthzResult` where `HealthzResult = { healthy: true; sha: string } | { healthy: false }`.
- The spec fetches `/healthz` from `E2E_Target`, passes the JSON body to `parseHealthz`, fails the run if `healthy` is false, and records `sha` for the Evidence_File otherwise (Requirements 2.1, 2.2).

### Run identity helpers (pure)
- `generateRunId(): string` — a short, filesystem- and XML-id-safe token (e.g. lowercase alphanumeric, fixed length).
- `appendRunColumn(rows: CsvRow[], runId: string): CsvRow[]` — returns new rows with a `run` column appended to the header and set to `runId` on every data row; all other columns, values and row order are preserved; the input `rows` array and its row objects are not mutated (Requirements 3.1, 3.2, 3.4).
- `suffixMsgId(xml: string, runId: string): string` — locates the `<MsgId>` element text by byte splice (per the project's XML-edit convention) and returns new XML with `MsgId` replaced by `original + runId`; every other byte of the document is unchanged; the input `xml` string is not mutated (Requirements 3.3, 3.4).
- The spec applies these to in-memory copies of `data/demo/contractors.csv` and `data/demo/payroll.pain.001.001.09.xml` before upload; the files on disk are never written to (Requirement 3.4).

### Keyboard-clear helper (pure)
- `isEveryTenth(index: number): boolean` — used while clearing the Review_Queue by keyboard to decide whether to press `u` (every tenth remaining proposal) instead of `a` (Requirement 5.6). `index` is the 0-based position among remaining proposals; `isEveryTenth(i) === ((i + 1) % 10 === 0)`.

### Evidence writer (pure core + thin I/O shell)
- `buildEvidenceEntry(measurements: PartialMeasurements, runId: string, failingStep?: string): EvidenceEntry` — pure; always returns a well-shaped `EvidenceEntry` (see Data Models) whose fields present in `measurements` are copied through, whose absent fields are omitted or null, and whose `failingStep` is present if and only if the `failingStep` argument is given (Requirements 9.1-9.4).
- `appendEntry(fileContents: EvidenceFile, entry: EvidenceEntry): EvidenceFile` — pure; returns `{ runs: [...fileContents.runs, entry] }`, never mutating `fileContents` (Requirement 9.1).
- The I/O shell reads the existing `docs/evidence/storyboard-run-<date>.json` (or starts with `{ runs: [] }` if absent), calls `appendEntry`, and writes the result back. This read-append-write is a thin wrapper with no branching logic of its own, so it is not separately property-tested; `appendEntry` and `buildEvidenceEntry` carry the invariants.

### sha256 compare helper (pure)
- `hashMatches(buffer: Uint8Array, expectedHex: string): boolean` — returns `sha256(buffer).toHex() === expectedHex.toLowerCase()`. Used once per Export_Artefact against the value stated in its Audit_Report (Requirements 7.3, 7.4).

### Scene-to-step map (fixed, documented in the spec header)

| Scene | Test step name | Requirements |
|---|---|---|
| 0:35-0:55 | `"0:35-0:55 upload, pick the bank, health report"` | R4.1-R4.7 |
| 0:55-1:35 | `"0:55-1:35 review queue and bulk approve"` | R5.1-R5.10 |
| 1:35-1:55 | `"1:35-1:55 link and pre-flight the payment file"` | R6.1-R6.9 |
| 1:55-2:10 | `"1:55-2:10 export and verify"` | R7.1-R7.7 |

## Data Models

```ts
// e2e/storyboard.spec.ts (types local to the spec and its helpers)

interface EnvCheckResult {
  ok: boolean;
  missing?: string; // present iff ok === false
}

interface HealthzResult {
  healthy: boolean;
  sha?: string; // present iff healthy === true
}

interface CsvRow {
  [column: string]: string;
}

interface PerCountryRow {
  country: string; // ISO 3166-1 alpha-2, per iso20022-addresses steering
  before: number;
  after: number;
}

interface HealthTotals {
  before: number;
  after: number;
  reviewBuckets: Record<string, number>;
  perCountry: PerCountryRow[];
  pack: string; // "<pack>@<version>", e.g. "cbpr-plus-generic@1.1.0"
}

interface PreflightCounts {
  redBefore: number;
  greenBefore: number;
  redAfter: number;
  greenAfter: number;
  pack: string; // "nordea@1.1.0"
}

interface StepTiming {
  step: string;
  wallMs: number;
}

interface PartialMeasurements {
  deployedSha?: string;
  health?: HealthTotals;
  stateCounts?: Record<string, number>;
  bulkApprovedCount?: number;
  preflight?: PreflightCounts;
  clear500Seconds?: number;
  clear500TargetMissed?: boolean;
  stepTimings?: StepTiming[];
}

interface EvidenceEntry {
  runId: string;
  deployedSha?: string;
  health?: HealthTotals;
  stateCounts?: Record<string, number>;
  bulkApprovedCount?: number;
  preflight?: PreflightCounts;
  clear500Seconds?: number;
  clear500TargetMissed?: boolean;
  stepTimings: StepTiming[]; // [] if none completed
  failingStep?: string; // present iff a step failed
}

interface EvidenceFile {
  runs: EvidenceEntry[];
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Most of this spec's acceptance criteria describe one-shot interactions with a live, deployed production service and seeded production records (sign-in, uploads, reading a review queue, pre-flight against a named pack, downloading files). Those don't vary meaningfully with generated input inside this ticket's own code — they are integration behavior of the product, already out of scope for this ticket to change or re-test as a general law — so they are covered by example-based Playwright assertions, run once (or twice, for repeatability) against the real target, not by property-based tests. Property-based testing applies only to the handful of small, pure helpers the spec itself owns: env validation, the `/healthz` body parser, run-identity generation and injection, the keyboard-clear selector, the evidence-entry builder, and the sha256 comparison. Each has a genuine "for all inputs" invariant and is cheap to run 100+ times in memory.

No properties are written for Requirements 1.1-1.4, 2.3-2.6, 3.5-3.6, 4.1-4.7, 5.1-5.5, 5.7-5.10, 6.1-6.9, 7.1-7.2, 7.5-7.7, 8.1-8.3, 9.5-9.6 and 10.1-10.3: each is either static/structural (config declarations, the no-`page.route` grep, the fixed scene-to-step names, the wording rule, the CI conditional), or a one-shot behavioral assertion against a live deployed service and specific seeded production records (r0061, r0002, r0003, the named pack, the review queue, pre-flight, downloads, XSD validation, CSV re-import). None of these express a "for all inputs" law over this ticket's own code; they are covered by example-based Playwright steps run once (and, for Requirement 3.6, twice) against production, as detailed in the Testing Strategy.

## Not implemented (as built)

Properties 1 to 8 were designed above but not built (M2-26 as-built note in `tasks.md`): the helpers stayed inline in `e2e/storyboard.spec.ts`, and the owner asked for the minimum the ticket and gates require (the ticket has no property-test AC). The storyboard is checked by its example-based Playwright steps against production. Kept here so the design is not lost; recorded in `docs/kiro-writeup.md`.

### Not implemented: Property 1: Env validation finds the first missing variable

For all subsets of `{APP_BASE_URL, E2E_USER_EMAIL, E2E_USER_PASSWORD}` represented as a partial env map, `validateEnv` reports `ok: true` if and only if all three keys are present with non-empty string values, and otherwise reports `ok: false` with `missing` equal to one of the keys that is absent or empty.

**Validates: Requirements 1.5**

### Not implemented: Property 2: Healthz parsing is total and sha is present only when healthy

For all JSON-shaped bodies (including malformed, partial, and well-formed `{status, commitSha}`-style objects), `parseHealthz` returns exactly one of `{healthy: false}` or `{healthy: true, sha}`, never throws, and `sha` is a non-empty string whenever `healthy` is `true`.

**Validates: Requirements 2.1, 2.2**

### Not implemented: Property 3: Run IDs are distinct and safely shaped

For all samples of N generated run IDs (N ≥ 100), every ID matches the safe-charset/length shape, and no two IDs in the sample are equal.

**Validates: Requirements 3.1**

### Not implemented: Property 4: Appending the run column preserves everything else

For all non-empty lists of CSV rows (with arbitrary column names and Unicode values, including whitespace runs per the project's address-line generator conventions) and all run IDs, `appendRunColumn(rows, runId)` returns a list of the same length and row order, where every original column and value is unchanged, exactly one new column named `run` is added, and every row's `run` value equals `runId`; the original `rows` argument and its row objects are unchanged after the call.

**Validates: Requirements 3.2, 3.4**

### Not implemented: Property 5: Suffixing MsgId changes only MsgId

For all well-formed XML fragments containing exactly one `MsgId` element with arbitrary text content and all run IDs, `suffixMsgId(xml, runId)` returns XML identical to the input byte-for-byte except that the `MsgId` element's text equals `original + runId`; the original `xml` argument is unchanged after the call.

**Validates: Requirements 3.3, 3.4**

### Not implemented: Property 6: Every-tenth selection is periodic

For all non-negative integers `i`, `isEveryTenth(i)` is `true` if and only if `(i + 1) % 10 === 0`, and across any contiguous run of 10 consecutive indices starting at a multiple of 10, exactly one is `true`.

**Validates: Requirements 5.6**

### Not implemented: Property 7: Evidence entries always have a valid, traceable shape

For all `PartialMeasurements` values (including the empty object) and all run IDs, with or without a `failingStep`, `buildEvidenceEntry` returns an `EvidenceEntry` whose `runId` equals the given run ID, whose `stepTimings` is always an array (possibly empty), whose `failingStep` is present if and only if a `failingStep` argument was given, and whose other fields are present if and only if the corresponding `PartialMeasurements` field was present — and `appendEntry(file, entry)` returns a file whose `runs` array equals the original `runs` followed by `entry`, with the original `file.runs` array unchanged after the call.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4**

### Not implemented: Property 8: sha256 comparison agrees with recomputation and is byte-sensitive

For all byte buffers, `hashMatches(buffer, sha256Hex(buffer))` is `true`, and for all buffers and any single-byte mutation of that buffer, `hashMatches(mutatedBuffer, sha256Hex(buffer))` is `false`.

**Validates: Requirements 7.3, 7.4**

## Error Handling

- **Missing env var (R1.5):** `validateEnv` runs in `test.beforeAll`; on `ok: false` the suite fails immediately with a message naming `missing`, before any network call.
- **Unhealthy target (R2.1):** the spec fails the run with the raw `/healthz` body in the failure message; no further steps execute.
- **Screen/API mismatch (R4.5, R6.7):** each comparison point fails its `test.step` and names the differing value/count; later steps do not run (Playwright serial mode stops the suite on a step failure, matching R9.4's "if a step fails" case).
- **sha256 mismatch (R7.4):** fails the export step and names the artefact (payment-file export or master-list export).
- **Clear-500 target missed (R5.8, R5.9):** not an error — the run continues, the Evidence_File entry is written with `clear500TargetMissed: true`, and the spec's final report includes the miss as a finding to be filed on BL-01 (the filing itself is a human/process step, not an automated one).
- **Any step failure:** the evidence writer is still invoked in an `afterAll`/`finally` hook with whatever `PartialMeasurements` were accumulated and the name of the failing step, satisfying R9.4 via Property 7's shape guarantee.
- **Un-filable Crew app / Kiro / recording scenes:** not applicable to this spec; enforced structurally by only ever constructing four `test.step` calls (R7.7, R8.3).

## Testing Strategy

**Unit tests (vitest), example-based, for the e2e helpers and config:**
- `validateEnv` returns the specific missing name for each of the three single-missing-var cases.
- `parseHealthz` on a representative healthy body and a representative unhealthy/malformed body.
- `appendRunColumn` on a small fixed CSV (e.g. the real `contractors.csv` header) and `suffixMsgId` on a small fixed `pain.001.001.09` `MsgId` fragment, as worked examples.
- `isEveryTenth` boundary check at index 8/9/10.
- `buildEvidenceEntry` + `appendEntry` on one fixed `PartialMeasurements` with a `failingStep`, and one complete one.
- `hashMatches` on one known buffer/hash pair and one tampered pair.
- E2E_Config: a smoke check that it parses and exposes `baseURL` from `APP_BASE_URL` when set.

**Property tests (fast-check, ≥ 100 runs each), one test per property, tagged `Feature: storyboard-e2e, Property N: <property text>`:**
- Property 1 (env validation): `fc.record` over three optional string fields, including empty-string and whitespace-only values alongside present/absent.
- Property 2 (healthz parsing): `fc.oneof` of well-formed `{status, commitSha}`-shaped records, partial records, and arbitrary JSON-ish values (objects, arrays, primitives, `null`) to prove totality.
- Property 3 (run ID uniqueness/shape): generate N ≥ 100 IDs per run, assert pairwise distinctness and shape via regex.
- Property 4 (run-column append): domain arbitraries per the specs steering — Unicode letters from CJK, Devanagari, Arabic, Cyrillic and Latin-with-diacritics, NFC and NFD forms, whitespace runs (including 3+ spaces, tabs, non-breaking spaces) in column values, row counts from 1 to a few hundred.
- Property 5 (MsgId suffix): generate `MsgId` text from the same Unicode/length arbitraries (lengths around 15/16/17 and 34/35/36 per `iso20022-addresses.md`, since `MsgId` has no fixed limit here but reusing the project's boundary-length arbitraries exercises splice-boundary bugs) plus a minimal well-formed XML envelope around it.
- Property 6 (every-tenth): `fc.nat()` for the index.
- Property 7 (evidence shape): `fc.record` with optional fields for every `PartialMeasurements` key, `fc.option` for `failingStep`, arbitrary run ID strings.
- Property 8 (sha256 sensitivity): `fc.uint8Array()` for the buffer and `fc.nat()` for the mutation offset (mod buffer length).

Each property test's task records one deliberately wrong implementation it fails on (the counterexample and seed) before the real helper is restored, per the specs steering's "a property that never failed proves nothing" rule — e.g., for Property 4, an implementation that drops the last row; for Property 8, an implementation that lowercases only the expected hex but not the computed one.

**Integration tests (Playwright, against production, example-based, 1 run unless noted):**
- The four `test.step`s of Requirements 4-7, each asserting the specific seeded-record and screen/API values named in the requirements.
- Requirement 3.6 (repeatability): `make e2e-prod` run twice consecutively in the Validation Gate; both must pass.
- Requirement 2.6 (no mocking): enforced by the ticket's grep (`! grep -n "page.route" e2e/storyboard.spec.ts`), not by a Playwright assertion.
- Requirement 10 (CI conditional): verified by reading the workflow YAML and the spec's header comment, not executed in CI without the secrets.

**What is deliberately not covered:** XSD validation correctness (delegated to `xmllint-wasm`, a vendored library), the product's own authorization/workspace-scoping logic (asserted once per run via screen state, not re-verified here), and the `nordea` pack's rule content (covered by `packages/rulepacks`'s own tests, not this spec's).
