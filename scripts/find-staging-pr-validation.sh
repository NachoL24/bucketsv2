#!/usr/bin/env bash
# Only reuse a successful check of the exact tree produced by a same-repo PR.
# Any unproven case (direct push, outdated base, API failure) runs the suite.
set -euo pipefail
tree=$(git rev-parse "$GITHUB_SHA^{tree}")
[[ "$tree" =~ ^[0-9a-f]{40}$ ]]
repo="repos/$GITHUB_REPOSITORY"
api() {
  if command -v gh >/dev/null; then
    gh api "$1"
  else
    curl --fail --silent --show-error --max-time 15 \
      --config <(printf 'header = "Authorization: Bearer %s"\n' "${GH_TOKEN:?Missing API token}") \
      "${GITHUB_API_URL:-https://api.github.com}/$1"
  fi
}
prs=$(api "$repo/commits/$GITHUB_SHA/pulls") || exit 0
heads=$(jq -r --arg repo "$GITHUB_REPOSITORY" --arg sha "$GITHUB_SHA" '
  .[] | select(.merged_at != null and .merge_commit_sha == $sha and
    .base.ref == "staging" and .base.repo.full_name == $repo and .head.repo.full_name == $repo)
  | .head.sha | select(test("^[0-9a-f]{40}$"))
' <<< "$prs") || exit 0
while IFS= read -r head; do
  [[ -n "$head" ]] || continue
  runs=$(api "$repo/actions/workflows/deploy-staging.yml/runs?event=pull_request&head_sha=$head&status=success&per_page=25") || continue
  candidates=$(jq -r --arg head "$head" '
    .workflow_runs[] | select(.event == "pull_request" and .head_sha == $head and
      .status == "completed" and .conclusion == "success")
    | [.id, .run_attempt] | @tsv
  ' <<< "$runs") || continue
  while IFS=$'\t' read -r run attempt; do
    [[ "$run" =~ ^[0-9]+$ && "$attempt" =~ ^[0-9]+$ ]] || continue
    name="staging-tested-$attempt-$tree"
    artifacts=$(api "$repo/actions/runs/$run/artifacts?name=$name") || continue
    if jq -e --arg name "$name" 'any(.artifacts[]; .name == $name and .expired == false)' <<< "$artifacts" >/dev/null; then
      prefix="staging-image-$attempt-$tree-"
      image_proofs=$(api "$repo/actions/runs/$run/artifacts?per_page=100") || image_proofs='{"artifacts":[]}'
      digest=$(jq -er --arg prefix "$prefix" '
        [.artifacts[] | select(.expired == false and (.name | startswith($prefix)))
          | .name | ltrimstr($prefix) | select(test("^[0-9a-f]{64}$"))]
        | select(length == 1) | .[0]
      ' <<< "$image_proofs") || digest=
      if [[ -n "$digest" ]]; then
        printf 'image=ghcr.io/nachol24/bucketsv2-staging-canary-1262412117@sha256:%s\n' "$digest" >> "$GITHUB_OUTPUT"
      elif [[ "${REQUIRE_STAGING_IMAGE:-false}" == true ]]; then
        continue
      fi
      printf 'reusable=true\n' >> "$GITHUB_OUTPUT"
      printf 'Exact staging tree validated in PR workflow run %s (attempt %s).\n' "$run" "$attempt"
      exit 0
    fi
  done <<< "$candidates"
done <<< "$heads"
echo "No proof for this staging tree; running full validation."
