# Submission checklist (M4-05, run by M4-SUBMIT)

Each requirement and disqualifier of the Kiroween 2026 rules, how the repo meets it, and the command that proves
it. `./scripts/check-submission.sh` runs every command that can run before the repo is public;
`./scripts/check-submission.sh --public` adds the ones that need it public. The script also checks that every
artefact and disqualifier of `PROJECT.md` section 1 has a row here (`A-` and `X-` ids).

This file holds no credentials. The judge credentials live in `.sandbox-credentials.md` (never tracked) and go
into the Devpost private field by the owner.

## Artefacts

| ID | Requirement | How it is met | Proof |
|---|---|---|---|
| A-01 | Public GitHub repo | Owner makes `swapnaliss/4x35` public at M4-SUBMIT | `./scripts/check-submission.sh --public` (anonymous clone) |
| A-02 | OSI licence shown in About | `LICENSE` is Apache-2.0 | `./scripts/check-submission.sh` (file); `--public` (About shows `Apache-2.0`) |
| A-03 | `/.kiro` at the root, not gitignored | tracked, never in `.gitignore` | `git ls-files .kiro \| head -1` and `git check-ignore .kiro` finds nothing |
| A-04 | App URL, credentials only if private | the app serves `main`; credentials go in the Devpost private field | `curl -fsS https://fourx35-7k5q.onrender.com/healthz` |
| A-05 | Description | `docs/submission/devpost.md` | `node scripts/check-claims.mjs docs/submission/devpost.md docs/submission/claims.md` |
| A-06 | Public YouTube video under 3 minutes | owner records and uploads (M4-03); URL goes into `devpost.md` | oEmbed: `curl -fsS "https://www.youtube.com/oembed?url=<video url>&format=json"` (the script reports PENDING until the URL is set) |
| A-07 | Kiro usage write-up | `docs/kiro-writeup.md`, numbers from `docs/evidence/kiro-stats.json` | `node scripts/kiro-stats.mjs --check-doc docs/kiro-writeup.md` |
| A-08 | Bonus: Kiro Crew app in a separate public repo | `swapnaliss/4x35-crew` | `gh api repos/swapnaliss/4x35-crew --jq .private` prints `false` |
| A-09 | Bonus: blog post mentioning "Kiroween 2026 hackathon" | owner publishes (M4-04); URL goes into `devpost.md` | the script reports PENDING until the URL is set |
| A-10 | Bonus: social post with #KiroweenHackathon26 | owner posts | manual |
| A-11 | Accuracy shown in the app | `/accuracy` is public | `curl -fsS https://fourx35-7k5q.onrender.com/accuracy` |

## Disqualifiers

| ID | Disqualifier | How it is avoided | Proof |
|---|---|---|---|
| X-01 | Insufficient Kiro use | specs, steering, hooks, agent, MCP, power, Crew, usage log | `docs/kiro-writeup.md`, `docs/kiro-usage.md`; `node scripts/kiro-stats.mjs --check-doc docs/kiro-writeup.md` |
| X-02 | Work before 30 Oct 2026 | the first commit is after that date | `git log --reverse --format=%cs \| head -1` |
| X-03 | Undisclosed pre-existing code | README states no code from any earlier project; AI tools disclosed | `grep -n "No code from any" README.md` |
| X-04 | `.kiro` missing or ignored | see A-03 | see A-03 |
| X-05 | Private repo or no licence | see A-01 and A-02 | see A-01 and A-02 |
| X-06 | Third-party IP outside its licence | `NOTICE`, `/attributions`, licence check | `node scripts/licences.mjs --check` |
| X-07 | Secrets or real personal data published | all data synthetic; secret scan | `./scripts/check-no-secrets.sh` and `gitleaks detect --source . --no-banner` |
| X-08 | Wording that overclaims | claims ledger and forbidden wording check | `node scripts/check-claims.mjs README.md docs/evidence/claims.md` |

## Owner-only steps (not run by the script)

- Paste `docs/submission/devpost.md` into the Devpost form, fill the private field from `.sandbox-credentials.md`.
- Compare the section headings and length limits with the live form (M4-05 scope 4).
- Put the video and blog URLs into `devpost.md`, then make the repo public (M4-SUBMIT).
