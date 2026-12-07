#!/usr/bin/env bash
# Build once on the private runner, smoke-test the local image, then publish that same image.
set -euo pipefail
image=ghcr.io/nachol24/bucketsv2-staging-canary-1262412117
[[ "${GITHUB_REPOSITORY:-}" == NachoL24/bucketsv2 && "${GITHUB_EVENT_NAME:-}" == pull_request ]]
[[ "${GITHUB_SHA:-}" =~ ^[0-9a-f]{40}$ && "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]]
: "${REGISTRY_TOKEN:?Missing GHCR token}"
tree=$(git rev-parse "$GITHUB_SHA^{tree}")
[[ "$tree" =~ ^[0-9a-f]{40}$ ]]
tag="$image:pr-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
work=$(mktemp -d)
cleanup() { docker image rm "$tag" >/dev/null 2>&1 || true; rm -rf -- "$work"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Refuse to send source-derived layers to a package accessible without credentials.
anonymous_status=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' \
  "https://ghcr.io/token?service=ghcr.io&scope=repository:${image#ghcr.io/}:pull")
[[ "$anonymous_status" == 401 ]] || { echo 'Registry package privacy could not be verified.' >&2; exit 1; }

mkdir "$work/source" "$work/docker"
git archive --format=tar "$GITHUB_SHA" | tar -xf - -C "$work/source"
start=$SECONDS
docker buildx build --load --platform linux/amd64 --target registry-canary \
  --build-arg BUCKETS_PR_LINT_ALREADY_PASSED=1 \
  --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
  --label "org.opencontainers.image.revision=$GITHUB_SHA" \
  --label "io.buckets.git.tree=$tree" --tag "$tag" "$work/source"
image_id=$(docker image inspect --format '{{.Id}}' "$tag")
[[ "$image_id" =~ ^sha256:[0-9a-f]{64}$ ]]
image_bytes=$(docker image inspect --format '{{.Size}}' "$image_id")
[[ "$image_bytes" =~ ^[0-9]+$ ]]
printf 'Candidate build and load: %s seconds; uncompressed image: %s bytes\n' "$(( SECONDS - start ))" "$image_bytes" >> "$GITHUB_STEP_SUMMARY"
start=$SECONDS
env -u REGISTRY_TOKEN bash scripts/smoke-staging-image.sh "$image_id" "$GITHUB_SHA"
[[ "$(docker image inspect --format '{{.Id}}' "$tag")" == "$image_id" ]]

printf 'Candidate smoke test: %s seconds\n' "$(( SECONDS - start ))" >> "$GITHUB_STEP_SUMMARY"
start=$SECONDS
daemon=$(docker info --format '{{.ID}}')
auth_daemon=$(DOCKER_CONFIG="$work/docker" docker info --format '{{.ID}}')
[[ -n "$daemon" && "$daemon" == "$auth_daemon" ]]
printf '%s' "$REGISTRY_TOKEN" | DOCKER_CONFIG="$work/docker" docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
unset REGISTRY_TOKEN
DOCKER_CONFIG="$work/docker" docker push "$tag" | tee "$work/push.log"
digest=$(sed -nE 's/.*digest: (sha256:[0-9a-f]{64}) size:.*/\1/p' "$work/push.log")
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image_id" | grep -Fx "$image@$digest" >/dev/null
printf 'tree=%s\ndigest=%s\n' "$tree" "${digest#sha256:}" >> "$GITHUB_OUTPUT"
printf '%s@%s\n' "$image" "$digest" > "$RUNNER_TEMP/staging-tested-image.txt"
printf 'Candidate registry push: %s seconds\n' "$(( SECONDS - start ))" >> "$GITHUB_STEP_SUMMARY"
printf 'Validated image: %s@%s\n' "$image" "$digest" >> "$GITHUB_STEP_SUMMARY"
