# Live Crew run on production (M3-04 AC 5)

Run on 2026-12-03 under the owner's authorisation on issue #53 (comment 7383341145): one token, one
upload, one audit read. All data is synthetic.

| Item | Value |
|---|---|
| Date | 2026-12-03, message sent 15:50:02Z |
| Kiro Crew | 0.14.1 (official installer, stable channel), gateway run as a service on `localhost:5476`; Kiro CLI 3.8.1 |
| Crew app | [swapnaliss/4x35-crew](https://github.com/swapnaliss/4x35-crew) @ `2e1dc8f`, installed, trusted (`agent.apps_trusted = ["fourx35"]`) and enabled with no change. Crew 0.14.1's own validator accepted the manifest with no errors. It keeps `useCases`, `configuration` and `x-fourx35` as extra fields |
| Channel | The Crew web dashboard chat (built in, needs no third-party account), agent `fourx35`, approval mode Normal. Driven by headless Playwright |
| File | `data/demo/contractors.csv` (M2-24 synthetic set, seed 4035, 500 rows), attached once |
| Token | id `fb57e44d-d581-488c-a780-b5fb4e3d021e`, prefix `4x35_kB3`, scopes `batches:upload` + `batches:read_summary`, 30 days (expires 2027-01-02), synthetic `e2e` workspace `3c17d196-e323-4f3e-825e-5fdb3fd2812a`. The value went straight into the Crew vault (`FOURX35_API_TOKEN`) and was never printed or committed |
| Batch | `76ab955b-0174-4078-b5ea-d40e93f8b6c4` (in the review link in `reply.png`) |
| Reply | 500 records, 81 passing, 419 failing, per-country counts, "Checked against core-minimal@0.1.0 (hybrid form)", the review link. It contains no name, address line or file name, and it does not say "will accept" or "will reject". Crew reported 0.17 credits and 43 s for the turn |

## Upload audit event

The upload path (`apps/server/src/ingest/upload.ts`) writes one `audit_events` row per upload:
`action = batch.uploaded`, `subject = batch:<id>`, `actor_kind` = the caller's kind and `actor_id` = the
token id for a token caller.

What was read through the API (read-only, 2026-12-03):

- `GET /api/v1/workspaces/{id}/tokens` (e2e owner session): token `fb57e44d-…` is `active`,
  `lastUsedAt = 2026-12-03T15:50:22.755Z`. That is the upload, 20 s after the message was sent. The
  token was created at 15:45:58Z and nothing else used it before.
- `GET /api/v1/workspaces/{id}/batches/76ab955b-…/status` with the token: 200.

**Still open:** the published API has no route that reads `audit_events`. The read-only database query was
refused by this session's permission policy. So the row itself (id, `actor_kind`, `at`) has not been read
yet. The owner can read it with this query:

```sql
BEGIN READ ONLY;
SELECT id, actor_kind, actor_id, action, at FROM audit_events
WHERE subject = 'batch:76ab955b-0174-4078-b5ea-d40e93f8b6c4' AND action = 'batch.uploaded';
COMMIT;
```

The expected row is `actor_kind = token`, `actor_id = fb57e44d-d581-488c-a780-b5fb4e3d021e`, with `at` close to
15:50:22Z. Record the row's `id` and `at` here once it has been read.

## Other effects on production

There were two sign-ins of the e2e user: one to issue the token, one to read the token list. Each writes a
session audit event. No other writes.
