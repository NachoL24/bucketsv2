#!/usr/bin/env bash
# A real replacement of the existing staging app, with no schema changes.
set -Eeuo pipefail
image=$1
revision=$2
expected_tree=${3:-}
[[ "$image" =~ ^ghcr\.io/nachol24/bucketsv2-staging-canary-1262412117@sha256:[0-9a-f]{64}$ ]]
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
[[ "$GITHUB_REPOSITORY" == NachoL24/bucketsv2 && "$GITHUB_REF" == refs/heads/staging ]]
[[ "$GITHUB_API_URL" == https://api.github.com ]]
umask 077
work=$(mktemp -d)
mkdir "$work/docker"
compose=(docker compose -f docker-compose.staging.yml)
rollback=buckets-staging:registry-rollback-latest
replace_started=0

metric() {
  printf '%s: %s seconds\n' "$1" "$2"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s: %s seconds\n' "$1" "$2" >> "$GITHUB_STEP_SUMMARY"
  fi
}
make_override() {
  printf 'services:\n  app:\n    image: "%s"\n' "$2" > "$1"
}
healthy_image() {
  local expected=$1 container
  for _ in {1..10}; do
    container=$("${compose[@]}" ps -q app) || container=
    if [[ -n "$container" ]] &&
      [[ $(docker inspect --format '{{.Image}}' "$container") == "$expected" ]] &&
      curl --max-time 4 -fsS http://localhost:3000/api/health >/dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}
cleanup() {
  local status=$?
  trap - EXIT
  # A second Ctrl-C should not interrupt restoring the previous image.
  trap '' INT TERM
  set +e
  if (( replace_started )); then
    echo "Replacement did not pass. Restoring the previous staging image."
    if "${compose[@]}" -f "$work/rollback.yml" up -d --no-build --pull never --no-deps app &&
      healthy_image "$old_id"; then
      echo "Previous staging image restored and healthy."
    else
      echo "::error::Staging rollback could not be verified; previous image retained as $rollback."
    fi
    if (( status == 0 )); then status=1; fi
  fi
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

staging_head() {
  # Feed the header on stdin; never include the token in argv or printed output.
  printf 'header = "Authorization: Bearer %s"\n' "$REGISTRY_TOKEN" |
    curl --config - --max-time 15 -fsS \
      "$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/git/ref/heads/staging" |
    jq -er '.object.sha | select(test("^[0-9a-f]{40}$"))'
}
[[ $(staging_head) == "$revision" ]] || { echo "::error::Staging moved; start a new pilot on the latest commit."; exit 1; }
old_container=$("${compose[@]}" ps -q app)
[[ "$old_container" =~ ^[0-9a-f]{64}$ ]] || { echo "::error::Expected exactly one running staging app."; exit 1; }
old_id=$(docker inspect --format '{{.Image}}' "$old_container")
[[ "$old_id" =~ ^sha256:[0-9a-f]{64}$ ]]
curl --max-time 4 -fsS http://localhost:3000/api/health >/dev/null

# Only registry commands use ephemeral auth. Keep the normal config and CLI
# plugin discovery for Compose, and fail closed if config selects another daemon.
daemon=$(docker info --format '{{.ID}}')
pull_daemon=$(DOCKER_CONFIG="$work/docker" docker info --format '{{.ID}}')
[[ -n "$daemon" && "$daemon" == "$pull_daemon" ]] || { echo "::error::Ephemeral registry config selected a different Docker daemon."; exit 1; }
printf '%s' "$REGISTRY_TOKEN" | DOCKER_CONFIG="$work/docker" docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
start=$SECONDS
DOCKER_CONFIG="$work/docker" docker pull "$image"
metric 'Private image pull' "$(( SECONDS - start ))"
if [[ -n "$expected_tree" ]]; then
  [[ "$expected_tree" =~ ^[0-9a-f]{40}$ && $(git rev-parse "$revision^{tree}") == "$expected_tree" ]]
  [[ $(docker image inspect --format '{{ index .Config.Labels "io.buckets.git.tree" }}' "$image") == "$expected_tree" ]]
else
  [[ $(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image") == "$revision" ]]
fi
[[ $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image") == linux/amd64 ]]
new_id=$(docker image inspect --format '{{.Id}}' "$image")
[[ "$new_id" =~ ^sha256:[0-9a-f]{64}$ ]]

start=$SECONDS
# Status is read-only. Pending/diverged history aborts before touching the app.
docker run --rm --network athlium_default --env-file /opt/buckets/staging.env "$image" \
  node /opt/buckets-migrate/node_modules/prisma/build/index.js migrate status --schema=/app/prisma/schema.prisma
metric 'Migration status (read only)' "$(( SECONDS - start ))"
[[ $(staging_head) == "$revision" ]] || { echo "::error::Staging moved during preflight."; exit 1; }
unset REGISTRY_TOKEN
[[ $("${compose[@]}" ps -q app) == "$old_container" ]] || { echo "::error::Staging app changed during preflight."; exit 1; }

docker image tag "$old_id" "$rollback"
make_override "$work/rollback.yml" "$rollback"
make_override "$work/deploy.yml" "$image"
start=$SECONDS
replace_started=1
"${compose[@]}" -f "$work/deploy.yml" up -d --no-build --pull never --no-deps app
healthy_image "$new_id"
replace_started=0
metric 'Replacement and health' "$(( SECONDS - start ))"
echo "Staging healthy on the approved digest; previous image retained as $rollback."
