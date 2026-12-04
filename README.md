<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img src="docs/brand/logo.svg" alt="4x35 logo: four address lines shown as structured fields, one left empty" width="360">
  </picture>
</p>

# 4x35

**SWIFT's MT messages died. Their addresses didn't.**

4x35 turns the four 35-character free-text address lines in your supplier and employee records into
ISO 20022 structured or hybrid addresses. Every field comes with its reason, nothing is invented, you
approve every change, and your payment file is checked against your bank's published rules before it
goes to the bank.

> Built for Kiroween 2026 (category: Resurrection). All supplier, employee and payment data in the app,
> the demo and the judge sandboxes is synthetic.

## Judge quick start

1. Open the app at <https://fourx35-7k5q.onrender.com> and sign in. Your judge credentials are in the
   Devpost private field. Each judge has a sandbox workspace of their own, with the LLM step switched off.
2. Use the seeded files or upload your own synthetic file. The sandbox holds a contractor list of 500
   synthetic records (`contractors.csv`) and a payroll file (`payroll.pain.001.001.09.xml`), both ready
   for review.
3. Read the **health report**: what passes and what fails, by country, checked against the pack the
   list was mapped with.
4. Open the **review queue**. Bulk-approve the auto-approvable proposals, then step through the rest
   with the keyboard. Each field shows where its value came from and why.
5. **Link** the approved addresses into the payment file, then **pre-flight** it against a bank pack.
6. **Export** the corrected payment file, the corrected list in its original layout, and the audit report.
7. What resets: every sandbox is reset nightly at 03:00 UTC (its batches are removed and the seed is
   written again). Uploads elsewhere are deleted after 30 days; judge sandboxes are kept until 2027-01-30.

## Problem

Banks are moving payment files from free-text addresses to structured ones. A bank notice quoted in an
[IFS Community thread](https://community.ifs.com/finance-financials-42/structured-payment-requirement-creditor-tag-employee-payments-67460)
(a user forum, May-Jul 2026) says the unstructured address field "will be ignored"
by the bank's system and that other fields "will become mandatory". The people who feel it first:

- **AP and payroll clerks**, whose payment files carry addresses the bank now ignores or refuses.
- **ERP admins**, who "haven't managed to get this format correct" (same thread).
- **Treasury teams**, whose creditor master data "often had only the country field populated"
  ([Kyriba case study](https://www.kyriba.com/blog/iso-20022-address-mandate-enterprise-lessons/)).
- **Anyone paying into Asia**, where district and town are split differently by country.

Tools exist for banks and large treasury systems (Volante, Trace, Kyriba, NTT DATA's Addresstune).
Small and mid-size payers have little. Every source, with its URL and retrieval date, is listed in
[docs/evidence/sources.json](docs/evidence/sources.json). No cost-per-repair figure is claimed.

## Solution

The core journey, in eight steps:

1. **Sign in** to a workspace.
2. **Upload** a CSV or XLSX list, a pain.001 file (`pain.001.001.03`, `.09` or `.12`) or an MT101 file.
3. **Map** the columns (auto-detected), pick a bank pack and the target form (structured or hybrid).
4. **Health report**: what passes, what fails and why, by country.
5. **Review queue**: sorted by risk, bulk approve, inline fixes, unknowns marked, provenance per field.
6. **Link** approved addresses to the payment file by IBAN or account number plus normalised name.
   Ambiguous matches go to review.
7. **Pre-flight** the payment file against the pack, red to green per transaction.
8. **Export** the corrected payment file, the corrected list in its original layout, and an audit report
   (record, before, after, approver, pack version).

![Sign-in page of 4x35](docs/screenshots/01-sign-in.png)
![Upload page with a contractor list being uploaded](docs/screenshots/02-upload.png)
![Column mapping with the pack and the structured form selected](docs/screenshots/03-map.png)
![Health report showing pass and fail counts by country](docs/screenshots/04-health.png)
![Review queue with provenance shown for each field](docs/screenshots/05-review.png)
![Link review matching approved addresses to payment transactions](docs/screenshots/06-link.png)
![Pre-flight of the payment file: pass, warning and fail counts before and after, checked against the pack](docs/screenshots/07-preflight.png)
![Export page: the corrected list ready to download, with its SHA-256](docs/screenshots/08-export.png)

Three principles hold throughout:

- **Never invent.** Every value carries its provenance: `span`, `transform`, `dataset`, `inferred`,
  `human` or `external`. A value without provenance leaves the field empty and sends it to review.
- **Never truncate.** A value that is too long is a finding, not a cut.
- **A human approves every change.** The optional LLM step is opt-in per workspace and returns labels
  and substrings of the input only, never values.

### Measured end to end on production

One scripted run of the demo storyboard on production, on the synthetic demo set (main `dfe8fbf`, run
`sbmx7icfdj`, 2026-12-03). The figures are in
[docs/evidence/storyboard-run-2026-12-03.json](docs/evidence/storyboard-run-2026-12-03.json).

| Step | Result |
|---|---|
| Health of the list, checked against `cbpr-plus-generic@1.1.0`, structured | before review: 0 pass / 500 fail; after review: 171 pass / 329 fail |
| Review | 81 auto-approvable, bulk-approved; then by keyboard 378 approved and 41 marked unknown |
| Link | 482 matched, 6 ambiguous, 7 none |
| Pre-flight of the payment file, checked against `nordea@1.1.0` | 494 transactions; before: 494 red; after: 337 red, 10 amber, 147 green |
| Export | corrected pain.001 valid against the XSD with 0 findings; corrected list re-imports with its original headers unchanged; the audit report lists both file hashes |

The records still failing come from rows whose text has no country and from a charset rule. They are
shown as findings, not hidden. Since this run, main carries `nordea@1.2.0` and
`cbpr-plus-generic@1.2.0`; the run has not been repeated on them.

## Why now

- Swift postponed the removal of unstructured addresses on 27 Aug 2026, and no new date is set
  ([The Paypers](https://thepaypers.com/payments/news/swift-extends-iso-20022-structured-address-deadline)).
- Some market infrastructures keep their own dates: Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026,
  Malaysia Feb 2027 (as listed in Danske Bank's
  [postal address notice](https://danskeci.com/ci/transaction-banking/instructions/integration-services/postal-address)).
- Several bank guides still state 14/15 Nov 2026, and banks enforce parts of this already: Danske Bank
  makes town name and country mandatory, and the bank notice in Problem ignores the free-text field.
- The PMPG hybrid-address guidance sets the minimum for a hybrid address: town name and country
  mandatory, at most two address lines, and no duplicated content.

## Architecture

A modular monolith in npm workspaces, hosted on Render in Frankfurt. Four diagrams, from the outside in.

**System context:** who talks to what; dotted lines are optional or read-only.

```mermaid
flowchart LR
  user(["Finance user or judge"])
  crew(["Kiro Crew app (own repo)"])
  kiro(["Kiro IDE on your machine"])
  llm(["Anthropic API, opt-in per workspace"])

  subgraph render ["Render, Frankfurt: one container"]
    web["Web app (React SPA)"]
    api["API server (Hono)"]
    jobs["Workers (pg-boss jobs)"]
  end

  subgraph pg ["Render Postgres"]
    db[("Workspace data, jobs, audit")]
    ref[("Read-only reference data: GeoNames, Japan Post, chromium-i18n")]
  end

  subgraph local ["Local only, no network"]
    power["Kiro power (bundled rule packs)"]
    mcp["MCP server (stdio)"]
  end

  user -- "HTTPS, session + CSRF" --> web
  web --> api
  crew -- "HTTPS, scoped API token" --> api
  api -- "enqueue in same transaction" --> jobs
  api --> db
  jobs --> db
  jobs -.-> ref
  jobs -. "labels and substrings only" .-> llm
  kiro --> power
  kiro --> mcp

  classDef ext fill:#fde68a,stroke:#b45309,color:#1f2937
  classDef app fill:#bfdbfe,stroke:#1d4ed8,color:#1f2937
  classDef store fill:#bbf7d0,stroke:#15803d,color:#1f2937
  class user,crew,kiro,llm ext
  class web,api,jobs,power,mcp app
  class db,ref store
```

**The address pipeline:** every value carries its provenance, and a person approves every change.

```mermaid
flowchart TD
  up["Upload: original bytes kept unchanged"] --> parse["Parse: CSV, XLSX, pain.001, MT101"]
  parse --> struct["Structure: deterministic core parsers and dataset lookups"]
  llm["Optional LLM step: opt-in, labels and substrings only"] -.-> struct
  struct --> prov{"Provenance per field: span, transform, dataset, inferred, human, external"}
  prov -- "no provenance" --> empty["Field left empty, sent to review"]
  prov --> health["Health check against pack@version"]
  empty --> health
  health --> auto["Auto-approvable: a person approves in bulk"]
  health --> review["Needs review: edit, approve or mark unknown"]
  auto --> link["Link to payment file"]
  review --> link
  link --> pre["Pre-flight the payment file against pack@version"]
  pre --> exp["Export"]
  exp --> x1["pain.001, byte-spliced PstlAdr only"]
  exp --> x2["Corrected CSV or XLSX, original layout"]
  exp --> x3["Audit report with both file hashes"]

  classDef step fill:#bfdbfe,stroke:#1d4ed8,color:#1f2937
  classDef opt fill:#fde68a,stroke:#b45309,color:#1f2937
  classDef person fill:#fecaca,stroke:#b91c1c,color:#1f2937
  classDef out fill:#bbf7d0,stroke:#15803d,color:#1f2937
  class up,parse,struct,prov,health,link,pre,exp step
  class llm opt
  class empty,auto,review person
  class x1,x2,x3 out
```

**Package dependencies:** every arrow points toward `packages/core`, which is pure and does no I/O.

```mermaid
flowchart BT
  core["packages/core: pure, no I/O"]
  formats["packages/formats"]
  rulepacks["packages/rulepacks"]
  db["packages/db"]
  llm["packages/llm"]
  synth["packages/synth"]
  server["apps/server: API and workers"]
  mcp["apps/mcp"]
  web["apps/web"]
  power["integrations/kiro-power"]

  formats --> core
  rulepacks --> core
  db --> core
  llm --> core
  synth --> formats
  server --> core
  server --> formats
  server --> rulepacks
  server --> db
  server --> llm
  mcp --> core
  mcp --> formats
  mcp --> rulepacks
  power -. "bundles at build time" .-> mcp
  web -. "HTTP only" .-> server

  classDef pure fill:#e9d5ff,stroke:#7e22ce,color:#1f2937
  classDef pkg fill:#bfdbfe,stroke:#1d4ed8,color:#1f2937
  classDef app fill:#bbf7d0,stroke:#15803d,color:#1f2937
  class core pure
  class formats,rulepacks,db,llm,synth pkg
  class server,mcp,web,power app
```

**Batch lifecycle:** the states and moves in `packages/core/src/state/batch.ts`.

```mermaid
stateDiagram-v2
  [*] --> uploaded
  uploaded --> parsing
  parsing --> parsed
  parsed --> structuring
  structuring --> ready_for_review
  ready_for_review --> reviewed
  reviewed --> ready_for_review: reopen
  reviewed --> exported
  exported --> exported: new export
  uploaded --> failed
  parsing --> failed
  parsed --> failed
  structuring --> failed
  ready_for_review --> failed
  reviewed --> failed
  exported --> purged: purge eligible
  failed --> purged: purge eligible
  purged --> [*]
  note right of purged
    Any state may move here when eligible.
    A tombstone keeps only the hash.
  end note
```

**Key guarantees**
- **Never invent.** A value without provenance stays empty and goes to review. `dataset`, `inferred`
  and `external` values are never auto-approvable. The LLM returns labels and substrings, never values.
- **Never truncate.** An over-length value is a finding, not a cut.
- **Workspace isolation.** Every query on workspace data goes through a workspace-scoped repository;
  the reference datasets use a separate read-only repository.
- **Append-only audit.** Decisions and audit events are never updated or deleted.
- **Restricted DB role.** The app connects as `fourx35_app`, which has no UPDATE or DELETE grant on
  `decisions` or `audit_events`.
- **Retention.** Uploads are deleted after 30 days unless locked; a tombstone keeps the hash.
- **Checked, not promised.** Results say "checked against `<pack>@<version>`". Packs are versioned data
  with a source URL, a retrieval date and `effective_from`; the guides' text is never copied. Packs:
  `cbpr-plus-generic`, `nordea`, `danske`, `handelsbanken`, `seb`, `deutsche-bank`, `bnp-paribas`,
  `ing` and `zkb`.

Full design: [docs/architecture.md](docs/architecture.md). Decisions: the [ADRs](docs/adr/), for example
[provenance](docs/adr/0008-provenance.md), [rule packs](docs/adr/0009-rule-packs.md),
[XML byte splice](docs/adr/0010-xml-byte-splice.md), [the LLM span labeller](docs/adr/0014-llm-span-labeller.md)
and [retention](docs/adr/0023-retention.md).

## Accuracy

Accuracy is reported per country with n. The block below is generated by the eval and kept exactly as
generated. Precision on the hand-labelled set is in-sample and is not a headline figure.

<!-- accuracy:begin -->
<!-- Generated by `npm run eval:accuracy` (evals/accuracy/score.ts). Do not edit by hand. -->

Checked against `core-minimal@0.1.0`. Deterministic pipeline: LLM off, dataset lookup off, transforms `transform-table@2`. Countries with n < 10 are marked "small sample". The commit and date of this measurement are in `evals/reports/accuracy.json` and on the app's `/accuracy` page.

### Headline: deterministic pipeline on the hand-labelled set v1

Reference: Claude-drafted, owner sample-reviewed. Claude (Opus 5.5) drafted the 211 labels (20 countries) from the written rules, without running or reading the pipeline; the owner reviewed a 20-record sample, one per country, and made no corrections. The deterministic pipeline uses no LLM, so these figures are not affected by the LLM caveat below.

**Structured address: hand-labelled v1 (Claude-drafted, owner sample-reviewed), n = 211**

| Country | n | Field exact match | All mandatory correct | Auto-approvable | Precision | Invented | Note |
|---|--:|--:|--:|--:|--:|--:|---|
| **All** | 211 | 42.1% (495/1177) | 32.7% (69/211) | 17.1% (36/211) | 100.0% (36/36) | 0 |  |
| AE | 13 | 35.1% (26/74) | 0.0% (0/13) | 0.0% (0/13) | – | 0 |  |
| AT | 6 | 13.3% (4/30) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| AU | 6 | 11.1% (4/36) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| BE | 6 | 13.3% (4/30) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| BR | 13 | 67.5% (52/77) | 53.8% (7/13) | 30.8% (4/13) | 100.0% (4/4) | 0 |  |
| CA | 6 | 11.1% (4/36) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample; postcodes in this set are partial |
| CH | 6 | 13.8% (4/29) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| CN | 13 | 60.8% (48/79) | 38.5% (5/13) | 15.4% (2/13) | 100.0% (2/2) | 0 |  |
| DE | 13 | 54.5% (36/66) | 53.8% (7/13) | 38.5% (5/13) | 100.0% (5/5) | 0 |  |
| ES | 13 | 63.2% (43/68) | 53.8% (7/13) | 46.2% (6/13) | 100.0% (6/6) | 0 |  |
| FR | 11 | 56.9% (29/51) | 45.5% (5/11) | 45.5% (5/11) | 100.0% (5/5) | 0 |  |
| GB | 13 | 13.4% (9/67) | 0.0% (0/13) | 0.0% (0/13) | – | 0 | postcodes in this set are partial |
| HK | 13 | 54.4% (43/79) | 69.2% (9/13) | 30.8% (4/13) | 100.0% (4/4) | 0 |  |
| IN | 11 | 41.4% (29/70) | 45.5% (5/11) | 0.0% (0/11) | – | 0 |  |
| IT | 13 | 52.7% (39/74) | 53.8% (7/13) | 46.2% (6/13) | 100.0% (6/6) | 0 |  |
| JP | 10 | 53.5% (38/71) | 70.0% (7/10) | 0.0% (0/10) | – | 0 |  |
| NL | 13 | 21.0% (13/62) | 0.0% (0/13) | 0.0% (0/13) | – | 0 | postcodes in this set are partial |
| PL | 6 | 12.5% (4/32) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| SG | 13 | 29.9% (20/67) | 46.2% (6/13) | 15.4% (2/13) | 100.0% (2/2) | 0 |  |
| US | 13 | 58.2% (46/79) | 30.8% (4/13) | 15.4% (2/13) | 100.0% (2/2) | 0 |  |

**Hybrid address (structured part: PstCd, TwnNm, CtrySubDvsn, Ctry; AdrLine not scored): hand-labelled v1 (Claude-drafted, owner sample-reviewed), n = 211**

| Country | n | Field exact match | All mandatory correct | Auto-approvable | Precision | Invented | Note |
|---|--:|--:|--:|--:|--:|--:|---|
| **All** | 211 | 49.2% (316/642) | 32.7% (69/211) | 19.0% (40/211) | 100.0% (40/40) | 0 |  |
| AE | 13 | 31.4% (11/35) | 0.0% (0/13) | 0.0% (0/13) | – | 0 |  |
| AT | 6 | 25.0% (4/16) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| AU | 6 | 16.7% (4/24) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| BE | 6 | 25.0% (4/16) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| BR | 13 | 67.3% (33/49) | 53.8% (7/13) | 30.8% (4/13) | 100.0% (4/4) | 0 |  |
| CA | 6 | 18.2% (4/22) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample; postcodes in this set are partial |
| CH | 6 | 21.1% (4/19) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| CN | 13 | 65.1% (28/43) | 38.5% (5/13) | 15.4% (2/13) | 100.0% (2/2) | 0 |  |
| DE | 13 | 62.2% (23/37) | 53.8% (7/13) | 38.5% (5/13) | 100.0% (5/5) | 0 |  |
| ES | 13 | 69.2% (27/39) | 53.8% (7/13) | 46.2% (6/13) | 100.0% (6/6) | 0 |  |
| FR | 11 | 67.7% (21/31) | 45.5% (5/11) | 45.5% (5/11) | 100.0% (5/5) | 0 |  |
| GB | 13 | 18.9% (7/37) | 0.0% (0/13) | 0.0% (0/13) | – | 0 | postcodes in this set are partial |
| HK | 13 | 69.0% (20/29) | 69.2% (9/13) | 30.8% (4/13) | 100.0% (4/4) | 0 |  |
| IN | 11 | 61.3% (19/31) | 45.5% (5/11) | 18.2% (2/11) | 100.0% (2/2) | 0 |  |
| IT | 13 | 56.3% (27/48) | 53.8% (7/13) | 46.2% (6/13) | 100.0% (6/6) | 0 |  |
| JP | 10 | 71.9% (23/32) | 70.0% (7/10) | 0.0% (0/10) | – | 0 |  |
| NL | 13 | 29.7% (11/37) | 0.0% (0/13) | 0.0% (0/13) | – | 0 | postcodes in this set are partial |
| PL | 6 | 22.2% (4/18) | 0.0% (0/6) | 0.0% (0/6) | – | 0 | small sample |
| SG | 13 | 42.9% (12/28) | 46.2% (6/13) | 30.8% (4/13) | 100.0% (4/4) | 0 |  |
| US | 13 | 58.8% (30/51) | 30.8% (4/13) | 15.4% (2/13) | 100.0% (2/2) | 0 |  |

In-sample: precision on this set. The auto-approval rules of `classify, confidence table v2` were tuned on the hand-labelled set's failures, so the precision figures above measure them on the data they were built from. On the synthetic set, which was not used for tuning, the precision of auto-approved structured records is 100.0% (81/81) (generator's gold, see below).

### LLM-assisted on the hand-labelled set v1: agreement with a Claude-drafted reference

Not measured here: this eval runs with the LLM off and spends nothing. LLM-assisted results are measured separately and are never blended with the figures above. The optional LLM labeller is also a Claude model, so on this set its accuracy is agreement with a Claude-drafted reference, not accuracy against human ground truth.

### Synthetic set (reported separately)

The M2-24 synthetic set: 500 rows, 30 countries, generator seed 4035. Its reference is the generator's own gold, so it measures the parsers against the generator's templates, not against independent labels.

**Structured address: synthetic set, deterministic, n = 500**

| Country | n | Field exact match | All mandatory correct | Auto-approvable | Precision | Invented | Note |
|---|--:|--:|--:|--:|--:|--:|---|
| **All** | 500 | 42.4% (1093/2580) | 25.4% (127/500) | 16.2% (81/500) | 100.0% (81/81) | 0 |  |
| AE | 20 | 53.2% (50/94) | 0.0% (0/20) | 0.0% (0/20) | – | 0 |  |
| AT | 15 | 16.2% (11/68) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| AU | 15 | 13.5% (12/89) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| BE | 15 | 15.9% (11/69) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| BR | 20 | 60.2% (68/113) | 0.0% (0/20) | 0.0% (0/20) | – | 0 |  |
| CA | 15 | 12.0% (11/92) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| CH | 15 | 15.7% (11/70) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| CN | 20 | 76.7% (89/116) | 5.0% (1/20) | 0.0% (0/20) | – | 0 |  |
| DE | 20 | 64.0% (57/89) | 55.0% (11/20) | 50.0% (10/20) | 100.0% (10/10) | 0 |  |
| DK | 15 | 14.9% (10/67) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| ES | 15 | 84.5% (60/71) | 80.0% (12/15) | 80.0% (12/15) | 100.0% (12/12) | 0 |  |
| FI | 15 | 20.0% (14/70) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| FR | 15 | 77.5% (55/71) | 73.3% (11/15) | 73.3% (11/15) | 100.0% (11/11) | 0 |  |
| GB | 20 | 89.9% (89/99) | 80.0% (16/20) | 75.0% (15/20) | 100.0% (15/15) | 0 |  |
| HK | 20 | 50.7% (71/140) | 45.0% (9/20) | 0.0% (0/20) | – | 0 |  |
| IE | 15 | 14.1% (10/71) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| IN | 20 | 52.8% (56/106) | 55.0% (11/20) | 15.0% (3/20) | 100.0% (3/3) | 0 |  |
| IT | 15 | 71.0% (49/69) | 66.7% (10/15) | 60.0% (9/15) | 100.0% (9/9) | 0 |  |
| JP | 20 | 55.8% (63/113) | 65.0% (13/20) | 0.0% (0/20) | – | 0 |  |
| KR | 15 | 13.6% (12/88) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| MX | 15 | 6.5% (5/77) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| MY | 15 | 14.1% (12/85) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| NL | 15 | 88.6% (62/70) | 73.3% (11/15) | 73.3% (11/15) | 100.0% (11/11) | 0 |  |
| NO | 15 | 15.9% (11/69) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| PH | 15 | 7.8% (6/77) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| PL | 15 | 13.0% (9/69) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| SE | 15 | 16.2% (11/68) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| SG | 20 | 59.6% (68/114) | 45.0% (9/20) | 15.0% (3/20) | 100.0% (3/3) | 0 |  |
| TW | 15 | 17.6% (12/68) | 0.0% (0/15) | 0.0% (0/15) | – | 0 |  |
| US | 20 | 74.6% (88/118) | 65.0% (13/20) | 35.0% (7/20) | 100.0% (7/7) | 0 |  |

### What the columns mean

- **Field exact match**: of the fields where the reference or the pipeline has a value, the share where the proposed value equals the reference value exactly after Unicode NFC normalisation. An empty field is correct only when the reference is empty too.
- **All mandatory correct**: records whose TwnNm and Ctry (the mandatory elements of `core-minimal@0.1.0`) both match the reference.
- **Auto-approvable**: records the structuring job's rule marks auto-approvable for that form: core's `classify` (classify, confidence table v2) against `core-minimal@0.1.0` at threshold 0.8. It needs no blocking finding, no rejected value, provenance that may be auto-approved, agreeing validators and no LLM-labelled field without independent agreement; no address text in the input left out of every field; and, for a structured address, no street, number, floor or room split the parser could only guess. They still need a person to approve them, in bulk. The confidence values behind it are ordinal scores, not accuracy.
- **Precision**: of the auto-approvable records, the share whose every scored field matches the reference.
- **Invented**: proposed values with no valid provenance. It must be 0; the CI job fails otherwise.
<!-- accuracy:end -->

The optional LLM labeller was also run live on 2026-12-03 (`claude-haiku-5-5`) with 0 invented values.
That run measures agreement with earlier recorded responses and the cost, not accuracy, and it is never
blended with the figures above: [evals/reports/llm-live.md](evals/reports/llm-live.md). The app shows
the same report at [/accuracy](https://fourx35-7k5q.onrender.com/accuracy).

## Demo

- App: <https://fourx35-7k5q.onrender.com> (serves `main`; `GET /healthz` reports the deployed commit).
  Judge credentials are in the Devpost private field.
- Video: [Demo video on YouTube](https://youtu.be/Z2qwm9yttLw)

## How Kiro built it

The full account, with evidence and counts, is [docs/kiro-writeup.md](docs/kiro-writeup.md). In short:

- **Specs.** One spec per capability in [.kiro/specs/](.kiro/specs/): EARS requirements, a design with
  named properties, and tasks. Work on a capability started from its tasks.
- **Steering.** [.kiro/steering/](.kiro/steering/) holds the ISO 20022 address rules and the
  never-invent rule, loaded when Kiro touches `packages/core` or `packages/rulepacks`.
- **Hooks and a custom agent.** [.kiro/hooks/](.kiro/hooks/) re-run the pack tests and the property
  tests on save and log finished spec tasks; the `rulepack-author` agent in [.kiro/agents/](.kiro/agents/)
  drafts rule packs and checks its own output for copied guide text.
- **MCP, power and Crew.** The project's own MCP server is wired in
  [.kiro/settings/mcp.json](.kiro/settings/mcp.json); the `4x35` Kiro power and the Crew app are the
  developer and chat surfaces (see Links).
- **Property-based tests.** The named properties (never invent, exact spans, no truncation, never
  auto-approve dataset values) are fast-check tests, each with a planted bug it must catch.

Every Kiro session and its credit use is logged in [docs/kiro-usage.md](docs/kiro-usage.md).

## Built with, and AI tools disclosure

- **Kiro** (AWS): specs, steering, hooks, the custom agent, MCP, the power and the Crew app, as above.
- **Claude Code** (Anthropic): ticket execution (branches, implementation, tests, pull requests) and
  independent review, including the UI review of every frontend change. In the recorded spec sessions
  Kiro wrote the specs and Claude Code wrote and ran the code around them.
- **Claude (Opus 5.5)** drafted the 211 labels of the hand-labelled accuracy reference from the written
  rules, without running or reading the pipeline; the owner reviewed a 20-record sample (see Accuracy).
- **Claude Haiku 5.5** (`claude-haiku-5-5`) is the optional LLM labeller in the product. It is opt-in per
  workspace, switched off in the judge sandboxes and off in the deterministic accuracy figures.
- **Asset tools:** none used in this repository. Any tool used for the video is listed with the video.
- The ticket and review workflow templates are standard development resources. **No code from any
  earlier project** is used: only standard libraries, frameworks and templates.
- Third-party data within its licence: chromium-i18n address metadata, GeoNames postal codes and Japan
  Post romanised data. See [NOTICE](NOTICE) and the app's
  [/attributions](https://fourx35-7k5q.onrender.com/attributions) page. Swift's address model is not used.

## What this does not do

- It does not send payments or connect to banks.
- It does not certify compliance. A result says "checked against `<pack>@<version>`", with the pack's
  source and retrieval date.
- It does not translate MT to MX messages beyond addresses.
- It does not replace the ERP or TMS; it round-trips to their formats.
- It does not silently auto-fix anything: a human approves every change.
- Accuracy for scripts and countries with little open data is measured and published per country, not
  claimed.

### Known limitations

These are the entries accepted as limitations on the project backlog:

- **Postal-code data.** GeoNames has no usable postcodes for AE, HK and TW and only partial codes for
  GB, NL, CA, IE, CN and BR. The app never looks those up and reports partial coverage instead
  ([docs/evidence/datasets.md](docs/evidence/datasets.md)).
- **Hand-labelled set postcodes.** The GB, NL and CA rows of the hand-labelled set carry partial
  postcodes, so their accuracy rows measure partial postcodes only (marked in the table).
- **Demo postcodes.** Some postcodes in the synthetic demo set are not in the dataset extracts used by
  the tests; production shows dataset values for them.
- **Remaining failures in the demo run.** Rows whose text has no country, and a charset rule, keep some
  records failing and some transactions red (see the measured run above).
- **BNP Paribas pack.** It leaves out two debtor-address triggers in the guide (a currency outside the
  EEA, and a creditor bank outside the EEA for direct debits); BNP Paribas fills the debtor address from
  its own records. Its country list writes Angola as `AN`, a withdrawn code; the pack uses `AO`.
- **Large files in Kiro.** Kiro shows only the start of a long tool result, so on a large payment file
  the Kiro power reads the summary and the first transactions; the summary counts are complete.
- **Old batches.** Lists uploaded before account linking existed must be uploaded again to be linked.
- **Line breaks in XLSX cells.** The spreadsheet reader folds a CR LF inside a cell to LF.

## Data and privacy

All supplier, employee and payment data in tests, the demo and the sandboxes is synthetic. Uploads are
deleted after 30 days; judge sandboxes are kept until 2027-01-30. The app's
[/privacy](https://fourx35-7k5q.onrender.com/privacy) page states what is stored and for how long.

## Future vision

Continuous checks on the supplier master at entry time; more packs (every major bank, Fedwire, SEPA,
CHAPS); the same review-plus-rules engine for other ISO 20022 data gaps (purpose codes, LEIs,
remittance information); distribution through payroll bureaus and small banks.

## How to run

**Prerequisites:** Node.js 24 with npm 11 or later, Docker 29 or later with Compose v2, GNU make and git.

```bash
git clone https://github.com/swapnaliss/4x35.git && cd 4x35
npm ci
cp .env.example .env     # the owner fills it; the local stack below needs none of it
make up                  # Postgres 17 healthy, then migrations, then the seed
npm test                 # unit tests in every workspace
```

| Command | What it does |
|---|---|
| `make up` | Starts Postgres 17 (`127.0.0.1:5432`), waits until it is healthy, applies migrations, runs the seed |
| `make down` | Stops the stack and keeps the data |
| `make reset` | Deletes the stack and its volume, then `make up`: the clean state every gate starts from |
| `make migrate` / `make seed` | Applies pending migrations (a no-op when none are pending) / runs the idempotent seed |
| `make psql` / `make logs` | psql inside the container / the last Postgres log lines |

Integration tests run against the local stack. The Makefile uses a local-only connection string
when `DATABASE_URL` is unset (and refuses a non-local one unless `ALLOW_REMOTE_DATABASE=1`);
export the same one for the tests:

```bash
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres
npm run test:integration
```

Several checkouts (git worktrees) can run at once: each directory gets its own containers and
volume, and `PORT_OFFSET=10 make up` moves Postgres to port `5442`.

## Links

- Crew app: [swapnaliss/4x35-crew](https://github.com/swapnaliss/4x35-crew) (Apache-2.0)
- Kiro power: [integrations/kiro-power](integrations/kiro-power/README.md); in the Kiro IDE:
  [kiro-ide-power.png](docs/evidence/kiro-power/kiro-ide-power.png)
- MCP server: [apps/mcp/README.md](apps/mcp/README.md)
- In the app: [/accuracy](https://fourx35-7k5q.onrender.com/accuracy),
  [/privacy](https://fourx35-7k5q.onrender.com/privacy),
  [/attributions](https://fourx35-7k5q.onrender.com/attributions)
- Licence: [Apache-2.0](LICENSE). Third-party data attribution: [NOTICE](NOTICE).
