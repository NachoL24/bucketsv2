#!/usr/bin/env bash
set -euo pipefail
script="$(cd "$(dirname "$0")" && pwd)/find-staging-pr-validation.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GITHUB_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export GITHUB_REPOSITORY=owner/project
export GITHUB_OUTPUT="$tmp/output"
export PATH="$tmp:$PATH"
export TREE=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export HEAD_SHA=cccccccccccccccccccccccccccccccccccccccc
cat >"$tmp/git" <<'MOCK'
#!/usr/bin/env bash
[[ "$*" = "rev-parse $GITHUB_SHA^{tree}" ]] || exit 1
printf '%s\n' "$TREE"
MOCK
cat >"$tmp/gh" <<'MOCK'
#!/usr/bin/env bash
case "$2" in
  */commits/*/pulls)
    [[ "$CASE" != api-failure ]] || exit 1
    if [[ "$CASE" = no-pr ]]; then echo '[]'; exit 0; fi
    merged_sha=$GITHUB_SHA
    [[ "$CASE" != foreign-merge ]] || merged_sha=$HEAD_SHA
    owner=$GITHUB_REPOSITORY
    [[ "$CASE" != fork ]] || owner=another/project
    jq -n --arg sha "$merged_sha" --arg head "$HEAD_SHA" --arg owner "$owner" --arg repo "$GITHUB_REPOSITORY" \
      '[{merged_at:"now",merge_commit_sha:$sha,base:{ref:"staging",repo:{full_name:$repo}},head:{sha:$head,repo:{full_name:$owner}}}]'
    ;;
  */actions/workflows/deploy-staging.yml/runs*)
    conclusion=success
    [[ "$CASE" != failed-suite ]] || conclusion=failure
    jq -n --arg head "$HEAD_SHA" --arg conclusion "$conclusion" \
      '{workflow_runs:[{id:101,run_attempt:2,event:"pull_request",head_sha:$head,status:"completed",conclusion:$conclusion}]}'
    ;;
  */actions/runs/101/artifacts*)
    tree=$TREE; attempt=2; expired=false
    [[ "$CASE" != different-tree ]] || tree=$GITHUB_SHA
    [[ "$CASE" != old-attempt ]] || attempt=1
    [[ "$CASE" != expired ]] || expired=true
    jq -n --arg name "staging-tested-$attempt-$tree" --argjson expired "$expired" \
      '{artifacts:[{name:$name,expired:$expired}]}'
    ;;
  *) exit 1 ;;
esac
MOCK
chmod +x "$tmp/git" "$tmp/gh"
export CASE
for CASE in match no-pr api-failure foreign-merge fork failed-suite different-tree old-attempt expired; do
  : >"$GITHUB_OUTPUT"
  bash "$script"
  if [[ "$CASE" = match ]]; then
    grep -qx reusable=true "$GITHUB_OUTPUT"
  else
    [[ ! -s "$GITHUB_OUTPUT" ]] || { echo "Unexpected reuse for $CASE" >&2; exit 1; }
  fi
done
