#!/usr/bin/env bash
# Submission checks (M4-05). Prints a PASS / FAIL / PENDING / SKIP table and exits 1 on any FAIL.
#
#   ./scripts/check-submission.sh            checks that can run before the repo is public
#   ./scripts/check-submission.sh --public   adds About licence and an anonymous clone
#
# PENDING means an owner step is not done yet (video URL, blog URL); it is not a failure.
# Never prints a credential: the sandbox user emails are only matched, never echoed.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"

REPO="${SUBMISSION_REPO:-swapnaliss/4x35}"
CREW="${SUBMISSION_CREW_REPO:-swapnaliss/4x35-crew}"
APP="${SUBMISSION_APP_URL:-https://fourx35-7k5q.onrender.com}"
DOC=docs/submission/devpost.md
LIST=docs/submission/checklist.md
public=0
[ "${1:-}" = "--public" ] && public=1

rows=()
fails=0
record() { # status name detail
  rows+=("$1|$2|$3")
  [ "$1" = FAIL ] && fails=$((fails + 1))
  return 0
}
check() { # name detail command...
  local name=$1 detail=$2
  shift 2
  if "$@" >/dev/null 2>&1; then record PASS "$name" "$detail"; else record FAIL "$name" "$detail"; fi
}

# Licence and Kiro
check "licence file" "LICENSE is Apache-2.0" grep -q "Apache License" LICENSE
check ".kiro tracked" "/.kiro has tracked files" bash -c '[ -n "$(git ls-files .kiro | head -1)" ]'
check ".kiro not ignored" "git check-ignore finds nothing" bash -c '! git check-ignore -q .kiro/steering/product.md && ! grep -qE "^/?\.kiro" .gitignore'
check "write-up present" "docs/kiro-writeup.md, numbers match the stats" \
  bash -c 'test -s docs/kiro-writeup.md && node scripts/kiro-stats.mjs --check-doc docs/kiro-writeup.md'

# Text
check "devpost claims" "every number is in docs/submission/claims.md" \
  node scripts/check-claims.mjs "$DOC" docs/submission/claims.md
check "devpost links" "relative links resolve" node scripts/check-links.mjs "$DOC" --offline
check "no credentials in submission docs" "no password, token or sandbox email" bash -c '
  ! grep -niE "will (accept|reject)|password|4x35_[A-Za-z0-9]{8}" docs/submission/*.md
  if [ -f .sandbox-credentials.md ]; then
    grep -oE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}" .sandbox-credentials.md | sort -u > "${TMPDIR:-/tmp}/sbx-emails.txt"
    [ ! -s "${TMPDIR:-/tmp}/sbx-emails.txt" ] || ! grep -qiFf "${TMPDIR:-/tmp}/sbx-emails.txt" docs/submission/*.md
  fi'
check "no secrets" "check-no-secrets.sh" ./scripts/check-no-secrets.sh
if command -v gitleaks >/dev/null 2>&1; then
  check "gitleaks" "no findings" gitleaks detect --source . --no-banner
else
  record SKIP gitleaks "not installed"
fi

# Checklist covers PROJECT.md section 1 (Artefacts and Disqualifiers rows), compared by count
if [ -f PROJECT.md ]; then
  python3 - "$LIST" <<'PY' >/dev/null 2>&1 && record PASS "checklist covers PROJECT.md" "artefact and disqualifier counts match" || record FAIL "checklist covers PROJECT.md" "a requirement has no row"
import re, sys
proj = open("PROJECT.md", encoding="utf8").read()
def items(label):
    m = re.search(r"^\| " + label + r" \| (.+?) \| .*\|$", proj, re.M)
    return len([p for p in m.group(1).split(" · ") if p.strip()]) if m else 0
lst = open(sys.argv[1], encoding="utf8").read()
a = len(re.findall(r"^\| A-\d+ \|", lst, re.M))
x = len(re.findall(r"^\| X-\d+ \|", lst, re.M))
# Bonus rows (A-08..A-10) are extras; every PROJECT.md artefact and disqualifier needs at least one row.
sys.exit(0 if a >= items("Artefacts") and x >= items("Disqualifiers") else 1)
PY
else
  record SKIP "checklist covers PROJECT.md" "PROJECT.md is not tracked here"
fi

# Live app and Crew repo
check "app health" "$APP/healthz" curl -fsS --max-time 30 "$APP/healthz"
check "accuracy page" "$APP/accuracy" curl -fsS --max-time 30 "$APP/accuracy"
if command -v gh >/dev/null 2>&1; then
  check "crew repo public" "$CREW" bash -c "[ \"\$(gh api repos/$CREW --jq .private)\" = false ]"
else
  record SKIP "crew repo public" "gh not installed"
fi

# Owner URLs: video (oEmbed) and blog
video=$(grep -oE 'https://(www\.)?(youtube\.com/watch\?v=|youtu\.be/)[A-Za-z0-9_-]+' "$DOC" | head -1 || true)
if [ -z "$video" ]; then
  record PENDING "video oEmbed" "no YouTube URL in $DOC yet (M4-03)"
else
  check "video oEmbed" "$video" curl -fsS --max-time 30 -G "https://www.youtube.com/oembed" --data-urlencode "url=$video" --data-urlencode "format=json"
fi
if grep -q 'OWNER PLACEHOLDER: blog' "$DOC"; then
  record PENDING "blog URL" "placeholder in $DOC (M4-04)"
else
  record PASS "blog URL" "placeholder replaced"
fi

if [ "$public" = 1 ]; then
  check "About licence" "repo licence is Apache-2.0" bash -c "[ \"\$(gh api repos/$REPO --jq .license.spdx_id)\" = Apache-2.0 ]"
  check "anonymous clone" "git ls-remote without credentials" \
    env GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=true GH_TOKEN= GITHUB_TOKEN= git -c credential.helper= ls-remote "https://github.com/$REPO.git" HEAD
fi

printf '\n%-8s %-36s %s\n' STATUS CHECK DETAIL
for r in "${rows[@]}"; do
  IFS='|' read -r s n d <<<"$r"
  printf '%-8s %-36s %s\n' "$s" "$n" "$d"
done
echo
if [ "$fails" -gt 0 ]; then echo "check-submission: FAIL ($fails)"; exit 1; fi
echo "check-submission: OK (PENDING items are owner steps)"
