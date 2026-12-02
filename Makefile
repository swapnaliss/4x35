# Local stack: one command up, one command down (ADR 0016). Works without a .env.
#
#   make up        Postgres 17 healthy, then migrate, then seed
#   make down      stop the stack, keep the data
#   make reset     drop the stack and its volume, then `make up` (the clean-state recipe for gates)
#   make migrate   apply pending migrations (a no-op when none are pending)
#   make seed      run the idempotent seed
#   make seed-datasets  load GeoNames postal codes and Japan Post (M2-11), idempotent per version;
#                  SEED_ARGS=--from-fixtures loads the committed extracts, --fresh re-downloads
#   make psql      psql inside the container
#   make logs      the last Postgres log lines
#   make project   the compose project name this checkout and PORT_OFFSET address
#
# PORT_OFFSET (default 0) moves the host port to 5432 + PORT_OFFSET, so parallel worktrees never
# collide. No target prints an environment value: DATABASE_URL is exported, never echoed.
#
# The compose project is the checkout directory's name at offset 0 (compose's own default, so the
# main checkout stays `4x35`) and `<dir>-<offset>` otherwise: `make down PORT_OFFSET=<n>` acts on
# the stack started with that same offset from this directory, never on another one
# (BL-01 7302784709). `make project` prints the name.

SHELL := /bin/bash
.DEFAULT_GOAL := up

PORT_OFFSET ?= 0
ifeq ($(shell [[ "$(PORT_OFFSET)" =~ ^[0-9]+$$ ]] && echo ok),)
$(error PORT_OFFSET must be a non-negative integer)
endif
PG_PORT := $(shell echo $$((5432 + $(PORT_OFFSET))))
export PG_PORT

# Normalised as compose normalises a directory name: lower case, only [a-z0-9_-]. Set here, not
# taken from the environment, so an exported COMPOSE_PROJECT_NAME cannot point at another stack.
CHECKOUT_NAME := $(shell basename "$(CURDIR)" | tr 'A-Z' 'a-z' | tr -cd 'a-z0-9_-')
ifeq ($(PORT_OFFSET),0)
COMPOSE_PROJECT_NAME := $(CHECKOUT_NAME)
else
COMPOSE_PROJECT_NAME := $(CHECKOUT_NAME)-$(PORT_OFFSET)
endif
export COMPOSE_PROJECT_NAME

# A local DATABASE_URL only when none is set (local-only default credentials, see docker-compose.yml).
ifeq ($(strip $(DATABASE_URL)),)
DATABASE_URL := postgres://postgres:postgres@127.0.0.1:$(PG_PORT)/postgres
endif
export DATABASE_URL

COMPOSE := docker compose

.PHONY: up down reset migrate seed seed-datasets psql logs db-guard project

# migrate and seed write to DATABASE_URL: refuse a non-local one (an exported Render URL) unless
# ALLOW_REMOTE_DATABASE=1. The value is matched in the shell and never printed (BL-01 7130276627).
db-guard:
	@case "$$DATABASE_URL" in \
	  *://127.0.0.1[:/]*|*://localhost[:/]*|*@127.0.0.1[:/]*|*@localhost[:/]*) ;; \
	  *) [ "$${ALLOW_REMOTE_DATABASE:-}" = 1 ] || { \
	       echo "make: DATABASE_URL points at a non-local database; unset it to use the local stack, or set ALLOW_REMOTE_DATABASE=1" >&2; \
	       exit 1; } ;; \
	esac

up: db-guard
	$(COMPOSE) up --detach --wait postgres
	@$(MAKE) --no-print-directory migrate
	@$(MAKE) --no-print-directory seed

down:
	$(COMPOSE) down

reset: db-guard
	$(COMPOSE) down --volumes --remove-orphans
	@$(MAKE) --no-print-directory up

migrate: db-guard
	npm run --silent db:migrate

seed: db-guard
	npm run --silent db:seed

seed-datasets: db-guard
	npx tsc -b packages/db
	node packages/db/seed/datasets/cli.ts $(SEED_ARGS)

psql:
	$(COMPOSE) exec postgres psql -U postgres -d postgres

logs:
	$(COMPOSE) logs --tail=200 postgres

project:
	@echo "$(COMPOSE_PROJECT_NAME)"

# Storyboard e2e on production (M2-26): fetches the pinned XSDs, then runs e2e/storyboard.spec.ts
# against APP_BASE_URL as the dedicated e2e user (E2E_USER_EMAIL / E2E_USER_PASSWORD). The .env is
# sourced into the command's environment, never printed; from a git worktree the main checkout's
# .env is used. Evidence: docs/evidence/storyboard-run-<date>.json; trace and screenshots:
# .review/M2-26/. Writes only to the e2e user's dedicated `e2e` workspace.
.PHONY: e2e-prod
e2e-prod:
	@./scripts/fetch-xsd.sh >/dev/null
	@env_file=.env; \
	[ -f "$$env_file" ] || env_file="$$(dirname "$$(git rev-parse --path-format=absolute --git-common-dir)")/.env"; \
	if [ -f "$$env_file" ]; then set -a; . "$$env_file"; set +a; fi; \
	npx playwright test -c e2e/playwright.config.ts
