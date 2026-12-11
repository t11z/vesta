#!/usr/bin/env bash
# Seam test for scripts/check-pr-title.sh against the titles other config produces:
# release-please's release PR (pull-request-title-pattern), the dev channel's skip of that
# PR's squash commit (release-dev.yml), and Dependabot's commit-message prefix.
set -euo pipefail
cd "$(dirname "$0")/.."
check=scripts/check-pr-title.sh
fail=0
pass() { if ! "$check" "$1" >/dev/null; then echo "FAIL: should pass: $1"; fail=1; fi; }
reject() { if "$check" "$1" >/dev/null 2>&1; then echo "FAIL: should be rejected: $1"; fail=1; fi; }

# The release PR title release-please generates must pass the check ...
release_title="$(jq -r '."pull-request-title-pattern"' release-please-config.json)"
release_title="${release_title//\$\{version\}/2.11.0}"
pass "$release_title"
# ... and must start with the prefix release-dev.yml skips, or merging it cuts a dev build.
skip_prefix="$(grep -o "startsWith(github.event.head_commit.message, '[^']*')" .github/workflows/release-dev.yml \
  | sed -E "s/.*, '([^']*)'\)/\1/")"
[ -n "$skip_prefix" ] || { echo "FAIL: no skip prefix found in release-dev.yml"; fail=1; }
case "$release_title" in "$skip_prefix"*) ;; *) echo "FAIL: '$release_title' does not start with '$skip_prefix'"; fail=1 ;; esac

# Every Dependabot ecosystem must produce a passing title.
n_eco="$(grep -c 'package-ecosystem:' .github/dependabot.yml)"
n_prefix="$(grep -c 'prefix: chore' .github/dependabot.yml)"
n_scope="$(grep -c 'include: scope' .github/dependabot.yml)"
if [ "$n_eco" != "$n_prefix" ] || [ "$n_eco" != "$n_scope" ]; then
  echo "FAIL: $n_eco Dependabot ecosystems, $n_prefix with prefix: chore, $n_scope with include: scope"
  fail=1
fi
pass "chore(deps): bump sysinfo from 0.39.6 to 0.40.5 in /vesta-agent"

pass "feat(web): open a machine straight from its fleet card"
pass "fix!: drop the KENNY_* fallback"
pass "refactor(agent/power): split the collector"
reject "Replace the host page's Sections tab with Areas"
reject "web: put the way to add a rule in each Rules tab's panel head"
reject "feat:missing space"
reject "Feat: wrong case"
reject "style: not a changelog type"

[ "$fail" = 0 ] && echo "check-pr-title seam tests passed"
exit "$fail"
