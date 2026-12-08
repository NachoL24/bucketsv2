#!/usr/bin/env bash
# Run on the homeserver, after an approved GitHub release. No tests or builds.
set -Eeuo pipefail
image=${1:?Pass the exact GHCR image digest from the successful staging release}
revision=${2:?Pass the commit SHA for the release}
[[ "$image" =~ ^ghcr\.io/nachol24/bucketsv2-staging@sha256:[0-9a-f]{64}$ ]]
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
project=${COMPOSE_PROJECT_NAME:?Set the current staging Compose project name}
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]]
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
local_tag=buckets-staging:latest
rollback=buckets-staging:hosted-rollback
compose=(docker compose --project-name "$project" -f "$root/docker-compose.staging.yml")

# Require the regular Compose deployment and serialize invocations.
unset BUCKETS_STAGING_IMAGE
exec 9> /opt/buckets/.hosted-deploy.lock
flock -n 9 || { echo "Another staging rollout is active." >&2; exit 1; }

healthy() {
  local expected=$1 current
  for _ in {1..10}; do
    current=$("${compose[@]}" ps -q app) || current=
    if [[ -n "$current" && "$(docker inspect --format '{{.Image}}' "$current")" == "$expected" ]] &&
      curl --max-time 4 -fsS http://localhost:3000/api/health >/dev/null; then
      return 0
    fi
    sleep 3
  done
  return 1
}

old_container=$("${compose[@]}" ps -q app)
[[ "$old_container" =~ ^[0-9a-f]{64}$ ]] || { echo "Expected one running staging app." >&2; exit 1; }
old_id=$(docker inspect --format '{{.Image}}' "$old_container")
[[ "$old_id" =~ ^sha256:[0-9a-f]{64}$ ]]
docker pull "$image"
[[ "$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")" == "$revision" ]]
[[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == linux/amd64 ]]
new_id=$(docker image inspect --format '{{.Id}}' "$image")
[[ "$new_id" =~ ^sha256:[0-9a-f]{64}$ ]]
if [[ "$new_id" == "$old_id" ]]; then
  healthy "$old_id"
  echo "The approved image is already running and healthy."
  exit 0
fi

# This is the real deploy migration, not a test. It uses only the host's DB settings.
docker run --rm --network athlium_default --env-file /opt/buckets/staging.env "$image" \
  node /opt/buckets-migrate/node_modules/prisma/build/index.js migrate deploy --schema=/app/prisma/schema.prisma
[[ "$("${compose[@]}" ps -q app)" == "$old_container" ]] || { echo "Staging changed during deployment." >&2; exit 1; }

docker image tag "$old_id" "$rollback"
rollback_on_error() {
  local status=$?
  trap - EXIT
  trap '' INT TERM
  if (( status != 0 )); then
    echo "Staging replacement failed; restoring previous app image." >&2
    if docker image tag "$rollback" "$local_tag" &&
      "${compose[@]}" up -d --no-build --pull never --no-deps app && healthy "$old_id"; then
      echo "Previous app restored. Database migrations are not reversible here." >&2
    else
      echo "Could not verify rollback; previous image retained as $rollback." >&2
    fi
  fi
  exit "$status"
}
trap rollback_on_error EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
docker image tag "$image" "$local_tag"
"${compose[@]}" up -d --no-build --pull never --no-deps app
healthy "$new_id"
trap - EXIT INT TERM
echo "Staging healthy on the approved digest. Previous app image: $rollback."
