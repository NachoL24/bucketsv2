#!/usr/bin/env bash
set -euo pipefail
image=$1
revision=$2
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$revision" ]]
[[ "$image" == ghcr.io/nachol24/bucketsv2-staging ]]
tag="$image:sha-$revision"
# The target includes the lockfile-managed Prisma CLI for host-only migrations.
docker buildx build --platform linux/amd64 --target registry-canary --load \
  --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
  --label "org.opencontainers.image.revision=$revision" \
  --tag "$tag" .
docker run --rm --network none "$tag" \
  node /opt/buckets-migrate/node_modules/prisma/build/index.js migrate deploy --help >/dev/null
# Registry credentials are needed only for the trusted push, not the build.
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
printf '%s' "${REGISTRY_TOKEN:?}" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
unset REGISTRY_TOKEN
push_log=$(docker push "$tag")
printf '%s\n' "$push_log"
digest=$(sed -nE 's/.*digest: (sha256:[0-9a-f]{64}) size:.*/\1/p' <<< "$push_log")
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
printf '%s@%s %s\n' "$image" "$digest" "$revision" > "$RUNNER_TEMP/staging-release.txt"
printf 'Staging image: %s@%s\n\nRevision: %s\n' "$image" "$digest" "$revision" >> "$GITHUB_STEP_SUMMARY"
