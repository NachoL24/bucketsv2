#!/usr/bin/env bash
set -euo pipefail
: "${GITHUB_SHA:?Expected an Actions commit SHA}"
# The home server mounts /tmp as a quota-limited tmpfs. Keep dependency
# extraction on the runner's disk when Actions provides a scratch directory.
scratch=$(mktemp -d -- "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/buckets-ci.XXXXXXXX")
db=
install_job=
test_job=
cleanup() {
  for container in "$test_job" "$install_job" "$db"; do
    if [[ -n "$container" ]]; then docker rm -f -v "$container" >/dev/null 2>&1 || true; fi
  done
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$scratch/project" "$scratch/home"
# Export only tracked files; do not pass runner files, tokens, .git, or staging configuration.
git archive --format=tar "$GITHUB_SHA" | tar -xf - -C "$scratch/project"
version=$(jq -er '.packages["node_modules/@playwright/test"].version | select(test("^[0-9]+\\.[0-9]+\\.[0-9]+$"))' "$scratch/project/package-lock.json")
playwright_image="mcr.microsoft.com/playwright:v$version-noble"
image="buckets-ci-playwright:v$version-noble-jq1"
# The Playwright base does not include jq. Install it in a cached test image,
# not on the host or in the production image. This build has an empty context.
mkdir "$scratch/test-image"
cat <<'DOCKERFILE' | docker build --build-arg "PLAYWRIGHT_IMAGE=$playwright_image" \
  --tag "$image" --file - "$scratch/test-image"
ARG PLAYWRIGHT_IMAGE
FROM ${PLAYWRIGHT_IMAGE}
RUN apt-get update \
    && apt-get install -y --no-install-recommends jq \
    && rm -rf /var/lib/apt/lists/*
DOCKERFILE
run_id="${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-${scratch##*.}"
common=(--user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges
  --memory 2304m --memory-swap 3072m --cpus 2 --pids-limit 512 --shm-size 256m
  --mount "type=bind,source=$scratch/project,target=/project"
  --mount "type=bind,source=$scratch/home,target=/test-home" --workdir /project
  -e HOME=/test-home -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright -e CI=true
  -e NODE_OPTIONS=--max-old-space-size=1600 -e NEXT_TELEMETRY_DISABLED=1)
# Prisma parses the config during generate even though it never connects.
# Use the same synthetic loopback URLs throughout; no real database credentials.
test_db_url='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public'
# Only npm's integrity-checked package cache persists. The workspace, HOME,
# npm logs and node_modules are per run; tests and builds cannot mount this cache.
cache_args=()
prune_npm_cache() {
  local used
  used=$(du -sk -- "$npm_cache" | cut -f1)
  if (( used > 1048576 )); then
    printf 'Resetting disposable npm download cache (%s KiB; retention limit 1 GiB).\n' "$used"
    rm -rf -- "$npm_cache"
    (umask 077; mkdir -p -- "$npm_cache")
  fi
}
if [[ "${BUCKETS_REUSE_NPM_CACHE:-0}" == 1 ]] && command -v flock >/dev/null; then
  cache_root="$(cd "$HOME" && pwd -P)/.cache/buckets-ci/npm-v1"
  npm_cache="$cache_root/_cacache"
  # Skip a redirected path; only the dedicated CI cache may be pruned.
  if [[ "$(realpath -m -- "$npm_cache")" == "$npm_cache" && ! -L "$cache_root/install.lock" ]]; then
    (umask 077; mkdir -p -- "$npm_cache" "$scratch/home/.npm/_cacache")
    exec 9>>"$cache_root/install.lock"
    if flock -n 9; then
      prune_npm_cache
      cache_args+=(--mount "type=bind,source=$npm_cache,target=/test-home/.npm/_cacache")
    else
      exec 9>&-
    fi
  fi
fi
install_job="buckets-ci-deps-$run_id"
docker run --name "$install_job" "${common[@]}" "${cache_args[@]}" \
  -e "DATABASE_URL=$test_db_url" -e "DATABASE_DIRECT_URL=$test_db_url" \
  -e NPM_CONFIG_CACHE=/test-home/.npm "$image" bash -ec '
    start=$SECONDS
    npm ci --prefer-offline --no-audit --no-fund
    printf "npm ci: %ss\n" "$(( SECONDS - start ))"
    start=$SECONDS
    npx --no-install prisma generate
    printf "Prisma generate: %ss\n" "$(( SECONDS - start ))"
  '
docker rm -v "$install_job" >/dev/null
install_job=
if (( ${#cache_args[@]} )); then
  prune_npm_cache
  exec 9>&-
fi
if [[ "${BUCKETS_TEST_POSTGRES:-0}" == 1 ]]; then
  # Start an isolated PostgreSQL with no host port or external network. The tests
  # share its private loopback, so the fixed Vitest DB/Playwright URLs stay valid.
  db="buckets-ci-db-$run_id"
  docker run --name "$db" -d --network none --memory 384m --cpus 1 \
    -e POSTGRES_USER=buckets -e POSTGRES_PASSWORD=buckets -e POSTGRES_DB=buckets_test postgres:17 \
    -c listen_addresses=127.0.0.1 >/dev/null
  ready=false
  for _ in {1..40}; do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U buckets -d buckets_test >/dev/null; then ready=true; break; fi
    sleep 1
  done
  if [[ "$ready" != true ]]; then echo 'Disposable PostgreSQL did not become ready.' >&2; exit 1; fi
  test_job="buckets-ci-suite-$run_id"
  docker run --name "$test_job" "${common[@]}" --network "container:$db" \
    -e "DATABASE_URL=$test_db_url" -e "DATABASE_DIRECT_URL=$test_db_url" \
    -e AUTH_SECRET=isolated-test-only-auth-secret-not-for-deployment -e NEXTAUTH_URL=http://localhost:3000 \
    "$image" bash -euo pipefail -c '
      npx --no-install prisma migrate deploy
      npm run test:run
      OAUTH_BROWSER_TESTS=1 npm run test:run -- src/app/oauth/oauth-browser.test.tsx
      npm run test:e2e -- e2e/login.spec.ts --workers=1
    '

  exit 0
fi

# Default CI path: no PostgreSQL, no network and no deployment environment.
test_job="buckets-ci-suite-$run_id"
docker run --name "$test_job" "${common[@]}" --network none \
  -e "DATABASE_URL=$test_db_url" -e "DATABASE_DIRECT_URL=$test_db_url" \
  "$image" bash -euo pipefail -c '
    command -v jq >/dev/null
    bash scripts/test-deploy-staging-registry.sh
    bash scripts/test-staging-pr-validation.sh
    run_timed() {
      local start=$SECONDS label=$1
      shift
      "$@"
      printf "%s: %ss\n" "$label" "$(( SECONDS - start ))"
    }
    run_timed "Typecheck" npm run typecheck
    run_timed "Lint" npm run lint
    run_timed "Unit tests" npm run test:unit
    node scripts/verify-staging-workflow.mjs
    npm run test:deploy-metrics
  '
