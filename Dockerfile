# syntax=docker/dockerfile:1
# Multi-stage image for apps/server (ADR 0016). One image runs MODE=web | worker | all.

# ---- manifests: every workspace package.json, so npm ci layers cache on dependency changes only
FROM node:24-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/core/package.json packages/core/
COPY packages/rulepacks/package.json packages/rulepacks/
COPY packages/db/package.json packages/db/
COPY packages/formats/package.json packages/formats/
COPY packages/llm/package.json packages/llm/
# Dev-only workspace (M2-24 demo-set generator): the manifest keeps `npm ci` in step with the
# lockfile; its build output is never copied into the runtime image.
COPY packages/synth/package.json packages/synth/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
COPY integrations/kiro-power/package.json integrations/kiro-power/

# ---- build: full install, compile every workspace
FROM manifests AS build
RUN npm ci
COPY tsconfig.base.json tsconfig.json ./
# The MCP bundle step (M3-02) copies the licence and data attributions into apps/mcp/dist.
COPY LICENSE NOTICE ./
COPY packages/ packages/
COPY apps/ apps/
COPY integrations/ integrations/
# The web build regenerates the dependency licence list and fails on a non-permissive licence (M3-12).
COPY scripts/licences.mjs scripts/
RUN npm run build

# ---- xsd: the pain.001 schemas, fetched at build time from the pinned URLs and verified by sha256
# (scripts/fetch-xsd.sh, schemas/xsd.lock.json). They are not committed (licence unconfirmed), and the
# pre-flight and export schema checks read them from /app/schemas/xsd (BL-01 7344601245, M2-22).
FROM node:24-slim AS xsd
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY scripts/fetch-xsd.sh scripts/
COPY schemas/xsd.lock.json schemas/
# mktemp leaves the files 0600 (root); the runtime user `node` must read them.
RUN ./scripts/fetch-xsd.sh && chmod 0644 schemas/xsd/*.xsd

# ---- production dependencies only
FROM manifests AS prod-deps
RUN npm ci --omit=dev

# ---- runtime: slim, non-root, production deps + built output only
FROM node:24-slim AS runtime
ARG COMMIT=unknown
ENV NODE_ENV=production \
    MODE=all \
    PORT=8080 \
    COMMIT=${COMMIT}
WORKDIR /app
COPY --from=prod-deps /app/package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/apps/server/package.json apps/server/
COPY --from=build /app/apps/server/dist apps/server/dist
# Operator scripts run with Node's type stripping against dist, e.g. the one-time owner invite on
# Render (Shell or `render ssh`): `node apps/server/scripts/bootstrap-admin.ts` (M0-07).
COPY --from=build /app/apps/server/scripts apps/server/scripts
# Workspace packages the server imports at runtime (node_modules/@4x35/* link to these).
COPY --from=build /app/packages/core/package.json packages/core/
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/db/package.json packages/db/
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/formats/package.json packages/formats/
COPY --from=build /app/packages/formats/dist packages/formats/dist
# The rule packs the mapping screen offers (M2-05): the loader and the pack JSON it reads.
COPY --from=build /app/packages/rulepacks/package.json packages/rulepacks/
COPY --from=build /app/packages/rulepacks/dist packages/rulepacks/dist
COPY --from=build /app/packages/rulepacks/packs packages/rulepacks/packs
# The optional LLM span labeller (M2-14), used only when a workspace opts in.
COPY --from=build /app/packages/llm/package.json packages/llm/
COPY --from=build /app/packages/llm/dist packages/llm/dist
# The built web app, served by the API process on the same origin (M1-07, src/web/static.ts).
COPY --from=build /app/apps/web/dist apps/web/dist
# The pain.001 XSDs for the pre-flight and export schema checks (`schemas/xsd/` at the repo root,
# resolved from `apps/server/dist/modules/preflight/`).
COPY --from=xsd /app/schemas/xsd schemas/xsd
# SQL migrations for the Render pre-deploy step `node packages/db/dist/migrate.js` (M0-07): it
# resolves the repo-root `drizzle/` from `packages/db/dist/`.
COPY drizzle/ drizzle/
# The committed accuracy report (and M3-08's load.json when it exists) that `GET /api/v1/accuracy`
# serves to the public accuracy page (M3-07); it resolves `evals/reports/` from `apps/server/dist/`.
COPY evals/reports/ evals/reports/
# The dataset seed (M2-11), run by the operator inside the service, e.g. via `render ssh`:
# `node packages/db/seed/datasets/cli.ts` (see docs/runbook.md). It resolves `data/sources.json`
# from the repo root, caches downloads in `data/raw/` (writable by `node`; the directory is empty
# in the image) and imports only `@4x35/db` and `@4x35/core` dist plus node: built-ins.
COPY packages/db/seed packages/db/seed
COPY data/sources.json data/
# The judge-sandbox seed (M3-09): the nightly `sandbox.reset-workspace` job and
# `apps/server/scripts/sandbox.ts provision` read these two synthetic demo files (M2-24) from the
# repo-root `data/demo/` (sha256 pinned in `apps/server/src/sandbox/seed.ts`).
COPY data/demo/contractors.csv data/demo/payroll.pain.001.001.09.xml data/demo/
RUN mkdir -p data/raw && chown node:node data/raw
USER node
EXPOSE 8080
# Worker mode has no listener, so it reports healthy without an HTTP probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "if(process.env.MODE==='worker')process.exit(0);fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/server/dist/main.js"]
