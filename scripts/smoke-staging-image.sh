#!/usr/bin/env bash
set -euo pipefail

image=${1:?Usage: smoke-staging-image.sh IMAGE EXPECTED_REVISION}
revision=${2:?Missing expected commit}
[[ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" == linux/amd64 ]]
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" == "$revision" ]]

prefix="buckets-canary-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-$$"
network="$prefix"
db="$prefix-db"
app="$prefix-app"
migrate="$prefix-migrate"
cleanup() {
  docker rm -fv "$app" "$migrate" "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# Never join the deployment network, use a staging env file, or bind a host port.
docker network create --internal "$network" >/dev/null
docker run --detach --name "$db" --network "$network" --network-alias db \
  --env POSTGRES_USER=canary --env POSTGRES_PASSWORD=canary --env POSTGRES_DB=canary postgres:17 >/dev/null

for i in $(seq 1 45); do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U canary -d canary >/dev/null 2>&1; then
    break
  fi
  if [[ "$i" -eq 45 ]]; then
    docker logs --tail 30 "$db"
    exit 1
  fi
  sleep 1
done

connection=postgresql://canary:canary@db:5432/canary
start=$SECONDS
docker run --rm --pull never --name "$migrate" --network "$network" \
  --env "DATABASE_URL=$connection" --env "DATABASE_DIRECT_URL=$connection" \
  "$image" node /opt/buckets-migrate/node_modules/prisma/build/index.js migrate deploy --schema=/app/prisma/schema.prisma
docker exec --env PGPASSWORD=canary "$db" psql -XAtq -v ON_ERROR_STOP=1 -h 127.0.0.1 -U canary -d canary \
  -c 'SELECT count(*) > 0 FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;' | grep -qx t
printf 'Canary migrations: %s seconds\n' "$(( SECONDS - start ))" >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"

docker run --detach --pull never --name "$app" --network "$network" \
  --env HOSTNAME=0.0.0.0 --env NEXTAUTH_URL=http://localhost:3000 \
  --env AUTH_SECRET=dedicated-ci-placeholder-not-a-secret \
  --env "DATABASE_URL=$connection" --env "DATABASE_DIRECT_URL=$connection" "$image" >/dev/null
for i in $(seq 1 15); do
  if docker exec "$app" node -e 'fetch("http://127.0.0.1:3000/api/health", {signal: AbortSignal.timeout(1500)}).then(async r => { if (!r.ok || (await r.json()).ok !== true) process.exit(1); }).catch(() => process.exit(1));' 2>/dev/null; then
    echo "Canary responded to /api/health"
    exit 0
  fi
  sleep 2
done
docker logs --tail 50 "$app"
exit 1
