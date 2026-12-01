#!/usr/bin/env bash
# Prints which images need rebuilding since a git ref (default: the last deployed commit you pass in, else HEAD~1), as a space-separated list for cloudbuild's _TARGETS.
#   deploy/changed-targets.sh <ref>          e.g. the commit that is running now
# The web image holds only apps/web (it imports no @marsa package), so a change there rebuilds web alone; a change anywhere else (not docs) rebuilds the api, worker and migrate images.
# The lockfile, the root package.json, pnpm-workspace.yaml and the Dockerfile itself rebuild everything.
set -euo pipefail
ref=${1:-HEAD~1}
files=$(git diff --name-only "$ref" HEAD)
all="api worker migrate web"
if grep -Eq '^(pnpm-lock\.yaml|pnpm-workspace\.yaml|package\.json|deploy/Dockerfile|\.dockerignore)$' <<<"$files"; then echo "$all"; exit 0; fi
out=""
grep -Ev '^(apps/web/|docs/|.*\.md$|deploy/(cloudbuild|gen-service-yaml|db-roles|changed-targets))' <<<"$files" | grep -q . && out="api worker migrate"
grep -q '^apps/web/' <<<"$files" && out="$out web"
echo "${out# }"
