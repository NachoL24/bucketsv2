#!/usr/bin/env bash
# Verify deployment ordering and fail-closed behavior without a Docker daemon.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bin"
cat > "$work/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "$MOCK_WORK/docker"
case "$*" in
  'compose --project-name bucketsv2 -f '*' ps -q app') printf '%064d\n' 1 ;;
  'inspect --format '*)
    if [[ $(cat "$MOCK_WORK/running") == new ]]; then echo "$NEW"; else echo "$OLD"; fi ;;
  'pull '*) [[ "$MODE" != pull_failure ]] ;;
  'image inspect '*revision*)
    if [[ "$MODE" == wrong_revision ]]; then printf '%040d\n' 0; else echo "$REVISION"; fi ;;
  'image inspect '*Architecture*) echo linux/amd64 ;;
  'image inspect '*Id*) echo "$NEW" ;;
  'run --rm --network '*)
    [[ "$*" == *' migrate deploy --schema=/app/prisma/schema.prisma' ]]
    [[ "$MODE" != migration_failure ]] ;;
  'image tag '*hosted-rollback) ;;
  'image tag '*latest)
    if [[ "$3" == "$IMAGE" ]]; then echo new > "$MOCK_WORK/tag"; else echo old > "$MOCK_WORK/tag"; fi ;;
  'compose --project-name bucketsv2 -f '*' up -d --no-build --pull never --no-deps app') cp "$MOCK_WORK/tag" "$MOCK_WORK/running" ;;
  *) printf 'Unexpected Docker command: %s\n' "$*" >&2; exit 87 ;;
esac
MOCK
# Put the lock on disposable disk even on macOS (and simulate a busy host).
cat > "$work/bin/flock" <<'MOCK'
#!/usr/bin/env bash
[[ "$MODE" != busy ]]
MOCK
cat > "$work/bin/curl" <<'MOCK'
#!/usr/bin/env bash
[[ "$MODE" != unhealthy || $(cat "$MOCK_WORK/running") != new ]]
MOCK
printf '#!/usr/bin/env bash\nexit 0\n' > "$work/bin/sleep"
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" MOCK_WORK="$work"
IMAGE="ghcr.io/nachol24/bucketsv2-staging@sha256:$(printf '%064d' 4)" REVISION="$(printf '%040d' 1)"
OLD="sha256:$(printf '%064d' 2)" NEW="sha256:$(printf '%064d' 3)"
export IMAGE REVISION OLD NEW COMPOSE_PROJECT_NAME=bucketsv2
# Relocate only the lock file for the tests. Runtime paths remain fixed.
sed "s@/opt/buckets/\.hosted-deploy\.lock@$work/lock@" "$root/scripts/deploy-hosted-staging-image.sh" > "$work/deploy.sh"
attempt() {
  export MODE=$1
  : > "$work/docker"
  printf 'old\n' > "$work/tag"
  printf 'old\n' > "$work/running"
  bash "$work/deploy.sh" "${2:-$IMAGE}" "$REVISION" > "$work/result" 2>&1
}
if ! attempt success; then cat "$work/result" >&2; exit 1; fi
[[ $(cat "$work/running") == new ]]
diff -u <(printf '%s\n' pull migrate activate) <(
  awk '/^pull / {print "pull"} / migrate deploy / {print "migrate"} / up -d / {print "activate"}' "$work/docker"
)
for mode in pull_failure wrong_revision migration_failure busy; do
  if attempt "$mode"; then echo "Unexpected success for $mode" >&2; exit 1; fi
  [[ $(cat "$work/running") == old ]]
  if grep -q ' up -d ' "$work/docker"; then cat "$work/docker" >&2; exit 1; fi
done
if attempt unhealthy; then echo "Unhealthy replacement was accepted." >&2; exit 1; fi
[[ $(cat "$work/running") == old ]]
grep -q 'Previous app restored' "$work/result"
if attempt success ghcr.io/nachol24/bucketsv2-staging:latest; then echo "Mutable tag accepted." >&2; exit 1; fi
[[ ! -s "$work/docker" ]]
echo "Hosted deploy: digest, lock, migration ordering, no build, health and rollback verified."
