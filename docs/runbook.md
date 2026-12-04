# Runbook

Production is one Render web service `4x35` (Docker, `MODE=all`, plan Standard: 1 CPU / 2 GB) and
one Render Postgres `4x35-db` (PostgreSQL 17, Basic-256mb), both in **Frankfurt** (ADR 0016,
ADR 0017). The Blueprint is `render.yaml` on `main`. Service, database and Blueprint IDs and the
public URL are in `.dev-refs.md` (gitignored), written by `scripts/setup.sh`.

| Resource | Render name | ID |
|---|---|---|
| Blueprint | `4x35` | `exs-dc59cmec6qcc7387tt5g` |
| Web service | `4x35-7k5q` | `srv-dc59d1s9v7es739n2qfg` |
| Postgres | `4x35-db-7k5q` | `dpg-dc59cms9v7es739n1i0g-a` |
| Public URL | | https://fourx35-7k5q.onrender.com |

The Blueprint sync appends a 4-character suffix to the names in `render.yaml`, and the subdomain
spells the leading digit (`fourx35-…`). Created 28 Nov 2026 from `main` 0d416f1 (M0-07).
Dashboard paths below say "service `4x35`" for `4x35-7k5q`.

The Render workspace also holds unrelated services. Every command below names a 4x35 resource by
ID (`srv-…`, `dpg-…`, `exs-…` from `.dev-refs.md`); never run a workspace-wide change.

Who may do what (CLAUDE.md standing approvals): deploying the `main` commit and resetting judge
sandboxes are approved. **Rollback, plan changes and any other production write need the owner's
yes on the issue first.**

## Local stacks and `PORT_OFFSET`

`make up` / `make down` act on one compose project: the checkout directory's name at
`PORT_OFFSET=0` (the main checkout's stack stays `4x35`) and `<dir>-<offset>` otherwise, with
Postgres on `5432 + PORT_OFFSET`. Each stack is addressed by the directory **and** the offset it
was started with, so `make down PORT_OFFSET=<n>` never stops another worktree's or another
offset's database (BL-01 7302784709). `make project PORT_OFFSET=<n>` prints the name;
`docker compose ls` lists every stack.

- Run `make` from the worktree that owns the stack, with the offset it was started with.
- A stack started before 1 Dec 2026 at a non-zero offset still runs under the plain `<dir>` name:
  stop it once with `docker compose -p <dir> down` (add `-v` only to drop its data).

## Deploy

- **Normal path: merge to `main`.** The service has `autoDeployTrigger: commit`, so every push to
  `main` builds the Dockerfile and deploys. The Blueprint has auto-sync on, so a `render.yaml`
  change on `main` is applied too.
- Each deploy runs `preDeployCommand: node packages/db/dist/migrate.js` before the new instance
  takes traffic. It applies pending `drizzle/` migrations and logs migration names only. If it
  fails, the deploy fails and the previous deploy keeps serving.
- Render then waits for `GET /readyz` to answer 200 (Postgres `select 1` within 2 s and pg-boss
  started) before it switches traffic.
- **First setup or re-sync:** `scripts/setup.sh` (idempotent). It checks `render whoami` and
  `gh auth status`, validates `render.yaml` (`render blueprints validate`), and requires
  `render.yaml` on `main`. The first run creates the Blueprint from `main`
  (`render ea blueprints create`) and approves its first sync. Later runs plan a sync
  (`render ea blueprints plan`) and approve only real changes. Then it prints the IDs and the URL.
  On a missing GitHub connection or payment method it exits non-zero and names the owner step.
- **Manual redeploy of main** (for example, after the owner sets an env value):
  `render deploys create <srv-id> --wait --confirm`.
- **State without changing anything:** `scripts/setup.sh --status` prints one JSON object:
  `url`, `region`, `plan`, `postgres_version`, `postgres_region`, `last_deploy {id,status,commit}`.
- **Owner-set values** (`sync: false` in `render.yaml`, P-22): `APP_BASE_URL`,
  `BOOTSTRAP_ADMIN_EMAIL`, `ANTHROPIC_API_KEY`, `LLM_PROVIDER`, `LLM_MODEL`,
  `LLM_DAILY_SPEND_CAP_USD`, `LLM_BATCH_TOKEN_CAP`. Set them in Render dashboard → service `4x35` →
  Environment → Edit → Save. Saving triggers a deploy. Until they are set they are empty, and the
  server treats an empty value as unset: it boots without them, and the LLM stays off (opt-in).
  Never copy a value from a local `.env`.
  **Edit only these `sync: false` keys, one at a time.** Never replace or bulk-edit the whole
  environment list (dashboard "edit as file", or an API call that PUTs the full list): a save that
  drops a Blueprint-managed key (`MODE`, `NODE_ENV`, `LOG_LEVEL`, `DATABASE_URL` `fromDatabase`,
  the `generateValue` secrets) removes it from the service. Without `DATABASE_URL` the next
  pre-deploy migration fails (the previous deploy keeps serving). Seen once in M0-07 (#9,
  2026-11-29: an env edit removed `DATABASE_URL`). If it happens, run a
  Blueprint manual sync (dashboard → Blueprint → **Manual Sync**, or `scripts/setup.sh`) to restore
  the managed keys, then redeploy main.
- **Create the first owner (once, after P-22 sets `BOOTSTRAP_ADMIN_EMAIL` and `APP_BASE_URL`):**
  open a shell on the running instance, either dashboard → service `4x35` → **Shell** or
  `render ssh srv-dc59d1s9v7es739n2qfg`, then run, from `/app`:
  `node apps/server/scripts/bootstrap-admin.ts`. It prints the one-time owner invite URL (72 h) to
  that terminal only. A re-run prints that the invite is pending and creates nothing. The npm
  script `bootstrap:admin` (`tsc -b && …`) is for a source checkout; the image has no sources to
  build, so call `node` directly.
- `SESSION_SECRET` and `CSRF_SECRET` are generated by Render (`generateValue: true`, a base64
  256-bit value) on first sync and are kept on later syncs.

## Seed the reference datasets on Render (GeoNames, Japan Post)

Needs the owner's yes for the target service. The image ships `packages/db/seed/` and
`data/sources.json`, so the seed runs inside the web service against its own database:

```
render ssh <web srv id>
# then, from /app:
node packages/db/seed/datasets/cli.ts            # both datasets; --only geonames|jp-post for one
```

It uses the container's own `DATABASE_URL` (nothing to paste), downloads the publisher files into
`data/raw/` and loads them (about 2.5 min locally: 1,657,777 GeoNames and 124,519 Japan Post rows
on 2 Dec 2026). It is idempotent per dataset version: a re-run on an unchanged file prints
`unchanged` and writes nothing. `--from-fixtures` is not available in the image (fixtures are not
shipped).

## Roll back to the previous deploy

Needs the owner's yes (not covered by standing approval 2).

1. Find the previous live deploy: `render deploys list <srv-id> -o json` (or dashboard → service
   `4x35` → Deploys).
2. Dashboard → service `4x35` → Deploys → that deploy → **Rollback** → **Rollback to this deploy**.
   Render redeploys that deploy's build artifact; no rebuild. The Hobby workspace keeps the last 5
   builds.
3. **A dashboard rollback turns auto-deploy off** for the service. Pushes to `main` stop
   deploying until it is turned back on: dashboard → service `4x35` → Settings → Auto-Deploy →
   On Commit. (The REST "roll back deploy" endpoint does not change auto-deploy.)
4. Check `curl -fsS <url>/healthz` (200, `status: "ok"`, `commit` = the rolled-back commit) and
   `<url>/readyz` (200).
5. Restore main: turn auto-deploy back on, then `render deploys create <srv-id> --wait --confirm`
   (deploys `main`'s HEAD). Check that `/healthz` reports `main`'s commit.

A rollback does not undo migrations. Migrations are forward-only, so a migration that breaks an
older build is fixed forward with a new migration on `main`.

## Restore from backup (RPO 24 h, RTO 4 h, R4)

Backups on the chosen plan (Render docs, read 28 Nov 2026, https://render.com/docs/postgresql-backups):

- **Point-in-time recovery (PITR):** paid Postgres instances are backed up continuously. The
  recovery window is the **past 3 days** on a Hobby workspace (7 days on Pro or higher). This
  beats the 24 h RPO.
- **Logical exports:** dashboard → database `4x35-db` → Recovery → **Create export** (one at a
  time). Render keeps each export 7 days. Download it as `.dir.tar.gz` and restore with
  `pg_restore`.

PITR steps:

1. Dashboard → database `4x35-db` → **Recovery** → Point-in-Time Recovery → **Restore database**.
2. Name the new instance (for example `4x35-db-restore-<date>`), pick the time (not within 10
   minutes of now), choose Copy Existing Settings = Yes, then **Start Recovery**. Render creates a
   **new** database instance: Recovery In Progress → Creating → Available.
3. Check it (Info → PSQL Command, from an allowed IP; `4x35-db` is private-network only,
   `ipAllowList: []`, so connect from the service shell `render ssh <srv-id>` instead).
4. Point the service at it: set `fromDatabase.name` in `render.yaml` to the new instance and merge
   (owner approval: this is a production write), or set `DATABASE_URL` in the dashboard. The
   resulting deploy runs the migrations, which are a no-op on restored data.
5. Once the service is healthy on the restored database, suspend the old instance. Delete it only
   with the owner's OK. Record the restore on the issue that caused it.

## Rotate `SESSION_SECRET` (and `CSRF_SECRET`)

Rotating `SESSION_SECRET` signs everyone out, because stored session hashes are keyed by it.
Rotating `CSRF_SECRET` invalidates in-flight forms.

1. Generate a value locally without printing it to a shared log: `openssl rand -base64 32`.
2. Dashboard → service `4x35` → Environment → `SESSION_SECRET` → Edit → paste → Save changes
   (triggers a deploy). Both keys must be at least 32 characters and must differ.
3. Check `/readyz` is 200 after the deploy, then sign in again.

The Blueprint never overwrites an existing `generateValue` key, so a later sync keeps the
rotated value.

## Health checks and logs

- `GET /healthz`: liveness, no database. 200 `{"status":"ok","version","commit"}`. `commit` is
  the deployed git SHA (Render's `RENDER_GIT_COMMIT` when the image has none baked in). The
  Dockerfile `HEALTHCHECK` and the CI smoke use it.
- `GET /readyz`: readiness, and Render's `healthCheckPath`. 200 when Postgres answers
  `select 1` within 2 s and pg-boss is started, 503 otherwise (M1-05).
- **Logs:** pino JSON lines on stdout. Allow-listed fields only, never content or env values.
  Dashboard → service `4x35` → Logs, or the CLI:
  `render logs --resources <srv-id> --tail -o text` (`--level error`, `--text <s>`,
  `--start/--end` to filter). The Hobby workspace keeps logs 7 days.
- Pre-deploy (migration) output appears in the deploy's log: dashboard → Deploys → the deploy.

## Billing watch (P-20, P-21)

- **Billing runs on credits, with no card on file** (owner, 28 Nov 2026, issue #9 comment
  7235225875). The workspace has a $50 "Hackathon Participant" credit, valid until 2027-10-01.
  The provisioned plans cost $32/month (about $1.05/day). The credit runs out around
  **13 Jan 2027**, about 16 days before judging ends on 29 Jan 2027.
- **Alerts:** no Render spend or budget alert was found. The Render pricing and docs pages
  describe none (BL-01 7038919253). Plans are pinned in `render.yaml`, so the cost is fixed.
- **Weekly check (owner, every Monday):** dashboard → Billing (`dashboard.render.com/billing`).
  Check that the credit balance falls by about $7.35 a week and that only `4x35` and `4x35-db`
  bill for this project. Note the balance in the owner's budget sheet (Actuals).
- **Reminder, 5 Jan 2027:** add a card or upgrade (dashboard → Billing → payment method) before
  the credit runs out around 13 Jan 2027. The app must stay up until 29 Jan 2027 (P-07). Never
  downgrade a plan to stretch the credit.
