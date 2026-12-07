#!/usr/bin/env bash
# Fake host commands exercise orchestration; never contact staging or Docker.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin"
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$MOCK_DIR/commands"
case "$1 $2" in
  'compose -f')
    [[ "$DOCKER_CONFIG" == "$MOCK_DIR/normal-config" ]]
    if [[ "$4 $5" == 'ps -q' ]]; then
      printf '%s\n' "$OLD_CONTAINER"
    elif [[ "$4" == -f && "$6 $7 $8 $9 ${10}" == 'up -d --no-build --pull never' && "${11} ${12}" == '--no-deps app' ]]; then
      case "$5" in
        */deploy.yml) grep -qF "$MOCK_IMAGE" "$5"; echo new > "$MOCK_DIR/state" ;;
        */rollback.yml) grep -qF 'buckets-staging:registry-rollback-latest' "$5"; echo old > "$MOCK_DIR/state" ;;
        *) exit 88 ;;
      esac
    else exit 87; fi ;;
  'inspect --format')
    case $(cat "$MOCK_DIR/state") in
      new) echo "$NEW_ID" ;;
      old) echo "$OLD_ID" ;;
    esac ;;
  'info --format')
    if [[ "$MOCK_MODE" == daemon_mismatch && "$DOCKER_CONFIG" != "$MOCK_DIR/normal-config" ]]; then
      echo other-engine
    else
      echo staging-engine
    fi ;;
  'login ghcr.io') [[ "$DOCKER_CONFIG" == */docker && "$DOCKER_CONFIG" != "$MOCK_DIR/normal-config" ]]; cat >/dev/null ;;
  "pull $MOCK_IMAGE") [[ "$DOCKER_CONFIG" == */docker && "$DOCKER_CONFIG" != "$MOCK_DIR/normal-config" ]] ;;
  'image inspect')
    case "$4" in
      *revision*) echo "$MOCK_REVISION" ;;
      *Architecture*) echo linux/amd64 ;;
      *Id*) echo "$NEW_ID" ;;
      *) exit 86 ;;
    esac ;;
  'image tag') [[ "$3 $4" == "$OLD_ID buckets-staging:registry-rollback-latest" ]] ;;
  'run --rm')
    [[ "$*" == *'migrate status --schema=/app/prisma/schema.prisma' ]]
    [[ "$MOCK_MODE" != pending ]] ;;
  *) exit 85 ;;
esac
MOCK
cat > "$work/bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *api.github.com*)
    cat >/dev/null
    if [[ "$MOCK_MODE" == stale ]]; then
      printf '{"object":{"sha":"%040d"}}\n' 1
    else
      printf '{"object":{"sha":"%s"}}\n' "$MOCK_REVISION"
    fi ;;
  *localhost:3000*)
    [[ "$MOCK_MODE" != unhealthy || $(cat "$MOCK_DIR/state") != new ]] ;;
  *) exit 89 ;;
esac
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$work/bin/sleep"
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"
export MOCK_DIR="$work"
export MOCK_REVISION=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export MOCK_IMAGE=ghcr.io/nachol24/bucketsv2-staging-canary-1262412117@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export OLD_CONTAINER=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
export OLD_ID=sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd
export NEW_ID=sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee
export GITHUB_REPOSITORY=NachoL24/bucketsv2 GITHUB_REF=refs/heads/staging GITHUB_API_URL=https://api.github.com
export GITHUB_ACTOR=synthetic REGISTRY_TOKEN=synthetic
export GITHUB_STEP_SUMMARY="$work/summary" DOCKER_CONFIG="$work/normal-config"

attempt() {
  export MOCK_MODE=$1
  echo old > "$work/state"
  : > "$work/commands"
  : > "$work/summary"
  bash "$root/scripts/deploy-staging-registry.sh" "$MOCK_IMAGE" "$MOCK_REVISION" > "$work/result" 2>&1
}
if ! attempt success; then cat "$work/result"; exit 1; fi
[[ $(cat "$work/state") == new ]]
grep -q 'Replacement and health' "$work/summary"
if attempt unhealthy; then echo 'Unhealthy image was accepted'; exit 1; fi
[[ $(cat "$work/state") == old ]]
grep -q 'Previous staging image restored and healthy.' "$work/result"
if attempt pending; then echo 'Pending migration was accepted'; exit 1; fi
[[ $(cat "$work/state") == old ]]
! grep -q 'up -d' "$work/commands"
if attempt stale; then echo 'Stale revision was accepted'; exit 1; fi
[[ ! -s "$work/commands" ]]
if attempt daemon_mismatch; then echo 'Different Docker daemon was accepted'; exit 1; fi
[[ $(cat "$work/state") == old ]]
! grep -q 'up -d\|pull ghcr.io' "$work/commands"
echo 'Registry staging pilot: replacement, rollback, schema, stale revision, auth isolation and daemon guard pass.'
