# Crew app evidence (M3-04)

The Crew app lives in its own public repo: **[swapnaliss/4x35-crew](https://github.com/swapnaliss/4x35-crew)**
(Apache-2.0, `.kiro/` tracked). It is a thin client of the published API (`GET /api/v1/openapi.json`) and
holds a token with exactly `batches:upload` and `batches:read_summary`.

## What is proven, and how

| Claim | Evidence |
|---|---|
| A CSV or pain.001 dropped in a channel gets a counts-only health summary | `test/replay.test.ts` in the Crew repo. It replays API responses recorded from a real server run of this repo (main @ a53ed90, Postgres 17, real scoped tokens): 50 CSV records (23 passing, 27 failing) and 12 pain.001 records (3 passing, 9 failing), checked against `core-minimal@0.1.0` |
| Unsupported type, 401, 403, 404, 413, 415, 422, 429, duplicate upload, failed batch, poll timeout | The same file, one test per recorded answer |
| P-CREW-1: no name, address line or field value in a reply | `test/p-crew-1.property.test.ts`, 200 runs. Random names and address lines go into the file and into every free-text field of the recorded answers. The planted bug was caught (seed -822889278) |
| P-CREW-2: exactly two scopes; a `records:edit` token is refused at start-up | `test/p-crew-2.test.ts`. The manifest, `token-request.json`, a 200-run property, and the real `src/server.ts` process exiting with code 2 |
| No token in either repo | `gitleaks detect` is clean on both. The recording replaces token values with `<TOKEN>` |
| Wording | No reply contains "will accept" or "will reject". CI greps `src` and P-CREW-3 checks every reply |

The recorder is `scripts/recon/m3-04-record-crew-api.mjs`. It writes only to a local database and
refuses any other `DATABASE_URL`.

## Live run on production (AC 5): done, except the audit row read

Run on 2026-12-03 under the owner's authorisation (issue #53, comment 7383341145). Crew 0.14.1 web
dashboard chat, agent `fourx35`, one upload of `data/demo/contractors.csv` to production.

- `reply.png`: the reply in the channel. The review link shows batch `76ab955b-0174-4078-b5ea-d40e93f8b6c4`
- `notes.md`: the channel, the file, the batch id, the token id and prefix, and the Crew version

The token's `lastUsedAt` matches the upload. The `audit_events` row with `actor_kind = token` is not yet
read: the API has no audit route, and this session could not query the database. `notes.md` gives the
read-only query for the owner.

The demo video (M4-03) re-records this scene from the same channel and file.
