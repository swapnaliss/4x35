#!/usr/bin/env bash
# The landing checks: ONE chain shared by /start Phase 6 and /start-milestone § 3d, so a manager's
# merge and a worker's merge are held to the same bar. The first failure stops the rest, and the
# secret scan runs first so a leak blocks landing exactly like a failed test.
# Edit per project (add its own checks at the bottom), never per run.
#
# Two levels:
#   ./scripts/landing-checks.sh          full: every workspace plus the slow project checks.
#                                        Standalone /start, the /start-milestone batch gate, CI.
#   ./scripts/landing-checks.sh --fast   only the npm workspaces this branch changed against
#                                        origin/main. /start-milestone workers, and re-runs after a
#                                        rebase or backlog fix. A root config change runs everything.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
FAST=0
[ "${1:-}" = "--fast" ] && FAST=1

# Private-from-day-one paths (research, outreach, recon notes, review screenshots, local state) are
# gitignored by /kickoff and must never be tracked. Workflow files are untracked later, by M<n>-CLEANUP.
if git ls-files | grep -E '^(docs/(research|outreach|recon)/|\.review/|\.prp/|\.dev-refs\.md$|\.kickoff-state\.md$)'; then
  echo "landing-checks: the private paths above are tracked; run 'git rm -r --cached' on them" >&2
  exit 1
fi

./scripts/check-no-secrets.sh

# Prints "ALL", or the changed workspace locations separated by spaces (empty when none changed).
changed_workspaces() {
  local base
  base=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main 2>/dev/null) || { echo ALL; return; }
  CHANGED="$(git diff --name-only "$base"; git ls-files --others --exclude-standard)" node -e '
    // Workspaces from package.json, not `npm query` (which needs node_modules). Supports literal
    // paths and one trailing `/*`, the shapes npm workspaces use in practice.
    const fs = require("fs");
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const globs = Array.isArray(pkg.workspaces) ? pkg.workspaces : (pkg.workspaces?.packages ?? []);
    const ws = globs.flatMap((g) => {
      if (!g.endsWith("/*")) return fs.existsSync(`${g}/package.json`) ? [g] : [];
      const dir = g.slice(0, -2);
      return fs.existsSync(dir)
        ? fs.readdirSync(dir).map((d) => `${dir}/${d}`).filter((p) => fs.existsSync(`${p}/package.json`))
        : [];
    });
    // Vitest projects under evals/ that are not npm workspaces (BL-01 7307670933): each directory
    // with a vitest.config.ts is a unit of its own, so a change there runs its typecheck and tests.
    if (fs.existsSync("evals")) {
      for (const d of fs.readdirSync("evals")) {
        if (fs.existsSync(`evals/${d}/vitest.config.ts`)) ws.push(`evals/${d}`);
      }
    }
    if (ws.length === 0) { console.log("ALL"); process.exit(0); }
    const hit = new Set();
    for (const f of process.env.CHANGED.split("\n").filter(Boolean)) {
      const w = ws.find((l) => f === l || f.startsWith(l + "/"));
      if (w) hit.add(w);
      else if (/^(package(-lock)?\.json|tsconfig[^/]*\.json|eslint\.config\.[cm]?js|\.eslintrc[^/]*)$/.test(f)) {
        console.log("ALL"); process.exit(0);
      }
    }
    console.log([...hit].join(" "));
  ' 2>/dev/null || echo ALL
}

if [ -f package.json ]; then
  scope=ALL
  [ "$FAST" = 1 ] && scope=$(changed_workspaces)
  if [ "$scope" = ALL ]; then
    npm run typecheck
    npm run lint
    # Unit projects; the Postgres `integration` project runs in the slow block below.
    npm run test -- --project '!integration'
  else
    # Biome runs once from the root at every level (BL-01 7236058445): most workspaces define no
    # `lint` script, so a per-workspace `npm run lint -w … --if-present` silently skipped it, and
    # root-level files (scripts/, biome.json) belong to no workspace. `biome check .` is fast.
    npm run lint
    if [ -z "$scope" ]; then
      echo "landing-checks --fast: no workspace changed; typecheck and tests skipped"
    fi
    for w in $scope; do
      echo "landing-checks --fast: $w"
      case "$w" in
        evals/*)
          # Not an npm workspace: its own tsconfig (noEmit) and vitest project.
          npx tsc -p "$w"
          npx vitest run "$w"
          ;;
        *)
          npm run typecheck -w "$w" --if-present
          npm run test -w "$w" --if-present
          ;;
      esac
    done
  fi
else
  echo "landing-checks: no package.json yet (before the repo-bootstrap ticket): npm checks not applicable"
fi

# Project-specific checks below. Guard a check that a later ticket creates with `if [ -x … ]; then …; fi` (never `[ … ] && …`: a false test as the last command fails the script) and say so.
# Put slow checks (emulators, e2e, full-stack runs) inside `if [ "$FAST" = 0 ]; then … fi`.

# 4x35: Kiro rule. /.kiro must exist at the root, be tracked, and never be gitignored.
if [ ! -d .kiro ] || git check-ignore -q .kiro; then
  echo "landing-checks: /.kiro is missing or gitignored (hackathon disqualifier)" >&2; exit 1
fi
# 4x35 (M0-10): steering guard. The seven steering files exist with front matter, and the PostalAddress24
# lengths in iso20022-addresses.md match ELEMENT_MAX_LENGTH in packages/core/src/elements.ts (M4-CLEANUP: was PROJECT.md §1).
for f in product tech structure iso20022-addresses never-invent engineering-standards specs; do
  [ "$(head -1 ".kiro/steering/$f.md" 2>/dev/null)" = "---" ] || {
    echo "landing-checks: .kiro/steering/$f.md is missing or has no front matter" >&2; exit 1; }
done
for el in StrtNm BldgNb BldgNm Flr PstBx Room PstCd TwnNm TwnLctnNm DstrctNm CtrySubDvsn Ctry AdrLine; do
  want=$(grep -oE "^  $el: [0-9]+," packages/core/src/elements.ts | head -1 | grep -oE '[0-9]+' || true)
  got=$(grep -E "^\| *\`?$el\`? *\|" .kiro/steering/iso20022-addresses.md | head -1 | grep -oE '[0-9]+' | head -1 || true)
  if [ -z "$want" ] || [ "$want" != "$got" ]; then
    echo "landing-checks: $el length is '${got}' in iso20022-addresses.md but '${want}' in packages/core/src/elements.ts" >&2; exit 1
  fi
done
# 4x35: licence and attribution must exist (OSI licence + CC-BY data notice).
for f in LICENSE NOTICE; do [ -f "$f" ] || { echo "landing-checks: $f missing" >&2; exit 1; }; done
# 4x35 (M3-12): production dependency licences are all permissive and the generated list is current.
if [ -f scripts/licences.mjs ]; then
  node scripts/licences.mjs --check
fi
# 4x35: rule packs validate against their schema (created by M2-06).
if [ -f packages/rulepacks/package.json ]; then
  npm run validate -w packages/rulepacks --if-present
fi
# 4x35 (M3-05): Kiro hooks. The hook files match the recorded v1 format, and the hook scripts' tests pass.
# scripts/kiro is not an npm workspace, so --fast runs its tests only when the hooks, their scripts or the
# packages they run against (core, rulepacks) changed.
node scripts/kiro/validate-hooks.mjs .kiro/hooks
kiro_tests=1
if [ "$FAST" = 1 ]; then
  kiro_base=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main 2>/dev/null || true)
  if [ -n "$kiro_base" ]; then
    kiro_changed="$(git diff --name-only "$kiro_base"; git ls-files --others --exclude-standard)"
    if ! printf '%s\n' "$kiro_changed" | grep -qE '^(scripts/kiro/|\.kiro/hooks/|packages/(core|rulepacks)/)'; then
      kiro_tests=0
    fi
  fi
fi
if [ "$kiro_tests" = 1 ]; then
  node --test scripts/kiro/test/
else
  echo "landing-checks --fast: scripts/kiro, .kiro/hooks, core and rulepacks unchanged; kiro hook tests skipped"
fi
# 4x35: the load runner's pure functions (M3-08, `.kiro/specs/performance/` task 11).
node --test scripts/load/lib.test.mjs
# 4x35: slow checks: integration tests on Postgres and the accuracy eval (created by M1-02 / M2-25).
if [ "$FAST" = 0 ]; then
  if [ -f package.json ]; then
    # Integration tests need a Postgres (`make up`, M0-06). Presence check only; never print it.
    # CI runs them in its own `integration` job with a Postgres service.
    if [ -n "${DATABASE_URL:-}" ]; then
      npm run test:integration --if-present
    else
      echo "landing-checks: DATABASE_URL unset; integration tests skipped (make up, then export it; CI runs them)"
    fi
    npm run eval --if-present
  fi
fi
