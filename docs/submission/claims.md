# Claims ledger: Devpost text

Every number in the prose of `docs/submission/devpost.md` and the file that measures or states it. Same format
and checker as `docs/evidence/claims.md`:

```bash
node scripts/check-claims.mjs docs/submission/devpost.md docs/submission/claims.md
```

Rules that apply to every row: no production speed or load figure (owner decision on the load test, M3-08),
accuracy only per country with n, and precision on the hand-labelled set never as a headline.

## Claims

| ID | README text | Value | Source | Source text |
|---|---|---|---|---|
| D-01 | the four 35-character address lines | 35 | .kiro/steering/product.md | four 35-character |
| D-02 | an IFS Community thread, May-Jul 2026 | 2026 | docs/evidence/sources.json | IFS Community (user forum thread, May-Jul 2026) |
| D-03 | Swift postponed the removal of unstructured addresses on 27 Aug 2026 | 27 Aug 2026 | docs/evidence/README.md | Swift deferred the removal of unstructured addresses on 27 Aug 2026 |
| D-04 | (2026-12-03, the figures | 2026-12-03 | docs/evidence/storyboard-run-2026-12-03.json | "startedAt": "2026-12-03 |
| D-05 | 500-record synthetic list | 500 | docs/evidence/sandboxes.md | (500 records, mapped with |
| D-06 | before review 0 pass / 500 fail | 0 | docs/evidence/storyboard-run-2026-12-03.json | "pass": 0 |
| D-07 | before review 0 pass / 500 fail | 500 | docs/evidence/storyboard-run-2026-12-03.json | "fail": 500 |
| D-08 | after review 171 pass / 329 fail | 171 | docs/evidence/storyboard-run-2026-12-03.json | "pass": 171 |
| D-09 | after review 171 pass / 329 fail | 329 | docs/evidence/storyboard-run-2026-12-03.json | "fail": 329 |
| D-10 | 81 auto-approvable, bulk-approved | 81 | docs/evidence/storyboard-run-2026-12-03.json | "bulkApproved": 81 |
| D-11 | 378 approved and 41 marked unknown | 378 | docs/evidence/storyboard-run-2026-12-03.json | "approvedByKeyboard": 378 |
| D-12 | 378 approved and 41 marked unknown | 41 | docs/evidence/storyboard-run-2026-12-03.json | "unknownByKeyboard": 41 |
| D-13 | 482 matched, 6 ambiguous, 7 none | 482 | docs/evidence/storyboard-run-2026-12-03.json | "matched": 482 |
| D-14 | 482 matched, 6 ambiguous, 7 none | 6 | docs/evidence/storyboard-run-2026-12-03.json | "ambiguous": 6 |
| D-15 | 482 matched, 6 ambiguous, 7 none | 7 | docs/evidence/storyboard-run-2026-12-03.json | "none": 7 |
| D-16 | 494 transactions; before: 494 red | 494 | docs/evidence/storyboard-run-2026-12-03.json | "transactions": 494 |
| D-17 | 494 transactions; before: 494 red | 494 | docs/evidence/storyboard-run-2026-12-03.json | "red": 494 |
| D-18 | after: 337 red, 10 amber, 147 green | 337 | docs/evidence/storyboard-run-2026-12-03.json | "red": 337 |
| D-19 | after: 337 red, 10 amber, 147 green | 10 | docs/evidence/storyboard-run-2026-12-03.json | "amber": 10 |
| D-20 | after: 337 red, 10 amber, 147 green | 147 | docs/evidence/storyboard-run-2026-12-03.json | "green": 147 |
| D-21 | valid against the XSD with 0 findings | 0 | docs/evidence/storyboard-run-2026-12-03.json | "findings": 0 |
| D-22 | hand-labelled set of 211 addresses in 20 countries | 211 | evals/reports/accuracy.md | drafted the 211 labels (20 countries) |
| D-23 | hand-labelled set of 211 addresses in 20 countries | 20 | evals/reports/accuracy.md | drafted the 211 labels (20 countries) |
| D-24 | field exact match 42.1% (495/1177) | 42.1% | evals/reports/accuracy.md | 42.1% (495/1177) |
| D-25 | all mandatory fields correct 32.7% (69/211) | 32.7% | evals/reports/accuracy.md | 32.7% (69/211) |
| D-26 | DE 54.5% (n = 13) | 54.5% | evals/reports/accuracy.md | 54.5% (36/66) |
| D-27 | DE 54.5% (n = 13) | 13 | evals/reports/accuracy.md | \| DE \| 13 \| 54.5% (36/66) |
| D-28 | JP 53.5% (n = 10) | 53.5% | evals/reports/accuracy.md | 53.5% (38/71) |
| D-29 | JP 53.5% (n = 10) | 10 | evals/reports/accuracy.md | \| JP \| 10 \| 53.5% (38/71) |
| D-30 | GB 13.4% (n = 13 | 13.4% | evals/reports/accuracy.md | 13.4% (9/67) |
| D-31 | GB 13.4% (n = 13 | 13 | evals/reports/accuracy.md | \| GB \| 13 \| 13.4% (9/67) |
| D-32 | Countries with n below 10 are marked | 10 | evals/reports/accuracy.md | Countries with n < 10 are marked |
| D-33 | On a synthetic set (500 rows | 500 | evals/reports/accuracy.md | The M2-24 synthetic set: 500 rows |
| D-34 | field exact match is 42.4% (1093/2580) | 42.4% | evals/reports/accuracy.md | 42.4% (1093/2580) |
| D-35 | run live once on 2026-12-03 (`claude-haiku-5-5`) with 0 invented values | 2026-12-03 | evals/reports/llm-live.json | "date": "2026-12-03" |
| D-36 | run live once on 2026-12-03 (`claude-haiku-5-5`) with 0 invented values | 0 | evals/reports/llm-live.json | "invented": 0 |
| D-37 | 39 specs with 554 requirements and 1270 tasks | 39 | docs/evidence/kiro-stats.json | "specs": 39 |
| D-38 | 39 specs with 554 requirements and 1270 tasks | 554 | docs/evidence/kiro-stats.json | "requirements": 554 |
| D-39 | 39 specs with 554 requirements and 1270 tasks | 1270 | docs/evidence/kiro-stats.json | "tasks": 1270 |
| D-40 | 8 files in | 8 | docs/evidence/kiro-stats.json | "steering_files": 8 |
| D-41 | 3 hooks: | 3 | docs/evidence/kiro-stats.json | "hooks": 3 |
| D-42 | 1 agent, | 1 | docs/evidence/kiro-stats.json | "custom_agents": 1 |
| D-43 | owner reviewed a 20-record sample | 20 | evals/reports/accuracy.md | a 20-record sample |
| D-44 | reset nightly at 03:00 UTC | 03:00 | docs/evidence/sandboxes.md | Reset nightly at **03:00 UTC** |
| D-45 | kept until 2027-01-30 | 2027-01-30 | docs/evidence/sandboxes.md | skips sandboxes until 2027-01-30 |
| D-46 | Uploads are deleted after 30 days | 30 | docs/adr/0023-retention.md | 30 days after upload |
| D-47 | a list of 500 synthetic records | 500 | docs/evidence/sandboxes.md | (500 records, mapped with |
| D-48 | invented values 0 | 0 | evals/reports/accuracy.md | It must be 0 |
| D-49 | 42.4% (1093/2580), invented 0 | 0 | evals/reports/accuracy.md | It must be 0 |
| D-50 | drafted the 211 labels | 211 | evals/reports/accuracy.md | drafted the 211 labels |

## Identifiers

Names that contain digits but state no measurement.

| Identifier | Why |
|---|---|
| ISO 20022 | the standard's name |
| Kiroween 2026 | the hackathon's name |
| Opus 5.5 | a model's name |
| Node.js 24 | a stack version |
| Postgres 17 | the database version |
