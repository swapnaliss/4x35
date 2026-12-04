# Claims ledger

Every number in the prose of `README.md` and the file that measures or states it. `scripts/check-claims.mjs`
reads this file and fails when a row's README text is missing from the README, when its source text is
missing from its source, or when a number in the README's prose is in no row.

How to read a row: **README text** is the phrase as the README says it; **Value** is the number in it;
**Source** is a tracked file; **Source text** is the phrase in that file that states the value. A README
phrase that carries several numbers has one row per number.

Not covered here, on purpose: the generated block between `<!-- accuracy:begin -->` and
`<!-- accuracy:end -->`. It is copied unchanged from `evals/reports/accuracy.md` and checked by
`npx tsx evals/accuracy/readme-snippet.ts --check README.md`. Code blocks, inline code and link targets
are not prose either.

Rules that apply to every row: no production speed or load figure (owner decision on the load test,
M3-08), accuracy only per country with n, and precision on the hand-labelled set never as a headline.

## Claims

| ID | README text | Value | Source | Source text |
|---|---|---|---|---|
| C-01 | the four 35-character free-text address lines | 35 | .kiro/steering/product.md | the four 35-character free-text address lines |
| C-02 | a contractor list of 500 synthetic records | 500 | docs/evidence/sandboxes.md | (500 records, mapped with |
| C-03 | reset nightly at 03:00 UTC | 03:00 | docs/evidence/sandboxes.md | Reset nightly at **03:00 UTC** |
| C-04 | deleted after 30 days | 30 | docs/adr/0023-retention.md | 30 days after upload |
| C-05 | judge sandboxes are kept until 2027-01-30 | 2027-01-30 | docs/evidence/sandboxes.md | skips sandboxes until 2027-01-30 |
| C-06 | (a user forum, May-Jul 2026) | 2026 | docs/evidence/sources.json | IFS Community (user forum thread, May-Jul 2026) |
| C-07 | 2026-12-03). The figures are in | 2026-12-03 | docs/evidence/storyboard-run-2026-12-03.json | "startedAt": "2026-12-03 |
| C-08 | before review: 0 pass / 500 fail | 0 | docs/evidence/storyboard-run-2026-12-03.json | "pass": 0 |
| C-09 | before review: 0 pass / 500 fail | 500 | docs/evidence/storyboard-run-2026-12-03.json | "fail": 500 |
| C-10 | after review: 171 pass / 329 fail | 171 | docs/evidence/storyboard-run-2026-12-03.json | "pass": 171 |
| C-11 | after review: 171 pass / 329 fail | 329 | docs/evidence/storyboard-run-2026-12-03.json | "fail": 329 |
| C-12 | 81 auto-approvable, bulk-approved | 81 | docs/evidence/storyboard-run-2026-12-03.json | "bulkApproved": 81 |
| C-13 | 378 approved and 41 marked unknown | 378 | docs/evidence/storyboard-run-2026-12-03.json | "approvedByKeyboard": 378 |
| C-14 | 378 approved and 41 marked unknown | 41 | docs/evidence/storyboard-run-2026-12-03.json | "unknownByKeyboard": 41 |
| C-15 | 482 matched, 6 ambiguous, 7 none | 482 | docs/evidence/storyboard-run-2026-12-03.json | "matched": 482 |
| C-16 | 482 matched, 6 ambiguous, 7 none | 6 | docs/evidence/storyboard-run-2026-12-03.json | "ambiguous": 6 |
| C-17 | 482 matched, 6 ambiguous, 7 none | 7 | docs/evidence/storyboard-run-2026-12-03.json | "none": 7 |
| C-18 | 494 transactions; before: 494 red | 494 | docs/evidence/storyboard-run-2026-12-03.json | "transactions": 494 |
| C-19 | 494 transactions; before: 494 red | 494 | docs/evidence/storyboard-run-2026-12-03.json | "red": 494 |
| C-20 | after: 337 red, 10 amber, 147 green | 337 | docs/evidence/storyboard-run-2026-12-03.json | "red": 337 |
| C-21 | after: 337 red, 10 amber, 147 green | 10 | docs/evidence/storyboard-run-2026-12-03.json | "amber": 10 |
| C-22 | after: 337 red, 10 amber, 147 green | 147 | docs/evidence/storyboard-run-2026-12-03.json | "green": 147 |
| C-23 | valid against the XSD with 0 findings | 0 | docs/evidence/storyboard-run-2026-12-03.json | "findings": 0 |
| C-24 | Swift postponed the removal of unstructured addresses on 27 Aug 2026 | 27 Aug 2026 | docs/evidence/README.md | Swift deferred the removal of unstructured addresses on 27 Aug 2026 |
| C-25 | Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026, Malaysia Feb 2027 | 5 Oct 2026 | docs/evidence/README.md | Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026, Malaysia Feb 2027 |
| C-26 | Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026, Malaysia Feb 2027 | 14 Nov 2026 | docs/evidence/README.md | Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026, Malaysia Feb 2027 |
| C-27 | Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026, Malaysia Feb 2027 | Feb 2027 | docs/evidence/README.md | Taiwan 5 Oct 2026, Korea and Philippines 14 Nov 2026, Malaysia Feb 2027 |
| C-28 | Several bank guides still state 14/15 Nov 2026 | 14/15 Nov 2026 | docs/evidence/README.md | some bank guides still state 14/15 Nov 2026 |
| C-29 | run live on 2026-12-03 | 2026-12-03 | evals/reports/llm-live.json | "date": "2026-12-03" |
| C-30 | with 0 invented values | 0 | evals/reports/llm-live.json | "invented": 0 |
| C-31 | drafted the 211 labels | 211 | evals/reports/accuracy.md | drafted the 211 labels (20 countries) |
| C-32 | a 20-record sample | 20 | evals/reports/accuracy.md | a 20-record sample |

## Identifiers

Names that contain digits but state no measurement.

| Identifier | Why |
|---|---|
| ISO 20022 | the standard's name |
| Kiroween 2026 | the hackathon's name |
| Opus 5.5 | a model's name |
| Haiku 5.5 | a model's name |
| Node.js 24 | a prerequisite version |
| npm 11 | a prerequisite version |
| Docker 29 | a prerequisite version |
| Postgres 17 | the database version |
