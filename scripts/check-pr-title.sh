#!/usr/bin/env bash
# Check that a PR title is a Conventional Commit subject release-please can parse:
#   <type>[(<scope>)][!]: <description>
# Allowed types are the `changelog-sections` types in release-please-config.json.
# Usage: scripts/check-pr-title.sh "<title>" [path/to/release-please-config.json]
set -euo pipefail

title="${1:?usage: check-pr-title.sh <title> [config]}"
config="${2:-$(dirname "$0")/../release-please-config.json}"

types="$(jq -r '[."changelog-sections"[].type] | join("|")' "$config")"
if [ -z "$types" ]; then
  echo "::error::no changelog-sections types found in $config"
  exit 2
fi

pattern="^(${types})(\([a-z0-9._/-]+\))?!?: [^ ].*$"
if [[ "$title" =~ $pattern ]]; then
  echo "PR title OK: $title"
  exit 0
fi

echo "::error::PR title is not a Conventional Commit subject: \"$title\""
echo "Expected <type>[(<scope>)][!]: <description>, with <type> one of: ${types//|/, }"
echo "Examples: \"feat(web): open a machine from its fleet card\", \"fix!: drop the KENNY_* fallback\""
exit 1
