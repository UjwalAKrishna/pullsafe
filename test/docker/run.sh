#!/usr/bin/env bash
# Checks pullsafe against real PostgreSQL containers. Needs Docker; used by the CI workflow.
set -euo pipefail
cd "$(dirname "$0")"
pullsafe() { node ../../dist/cli.js "$@"; }
fail() { echo "FAIL: $1" >&2; exit 1; }
cleanup() { docker compose down --volumes --timeout 1 >/dev/null 2>&1 || true; rm -f .pullsafe.json; }
trap cleanup EXIT

wait_ready() {
  for _ in $(seq 60); do
    if docker compose exec -T db pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then return; fi
    sleep 1
  done
  docker compose logs db
  fail "PostgreSQL did not start"
}

echo "== record the running version of PostgreSQL 17"
docker compose up --detach
wait_ready
ids=$(docker compose ps --quiet)
# shellcheck disable=SC2086 # one argument per container
docker inspect $ids > "$RUNNER_TEMP/inspect.json"
pullsafe record --inspect "$RUNNER_TEMP/inspect.json"
if grep -q not-a-real-password .pullsafe.json; then fail "the record holds a password"; fi
docker compose config | pullsafe - || fail "the running setup should pass"

echo "== pullsafe stops the move to 18"
export PG_TAG=18
status=0
report=$(pullsafe --json) || status=$?
[ "$status" -eq 1 ] || fail "expected exit code 1, got $status"
kinds=$(jq --raw-output '[.findings[].kind] | join(" ")' <<< "$report")
[ "$kinds" = "version-jump data-path" ] || fail "unexpected findings: $kinds"

refused() {
  local logs
  docker compose up --detach --force-recreate
  for _ in $(seq 30); do
    logs=$(docker compose logs db 2>&1)
    if grep -q -- "$1" <<< "$logs"; then return; fi
    sleep 1
  done
  echo "$logs"
  fail "$2"
}

echo "== the real 18 image refuses the old mount"
refused "there appears to be PostgreSQL data in" "18 did not refuse the mount at /var/lib/postgresql/data"

echo "== the real 18 server refuses a data directory from 17"
docker compose down --timeout 1
cat > "$RUNNER_TEMP/override.yaml" <<'YAML'
services:
  db:
    environment:
      PGDATA: /var/lib/postgresql/data
YAML
export COMPOSE_FILE="compose.yaml:$RUNNER_TEMP/override.yaml"
refused "incompatible with server" "18 did not refuse the data directory of 17"
unset COMPOSE_FILE

echo "== 17 with the volume one level too high keeps its data in an anonymous volume"
docker compose down --volumes --timeout 1
export PG_TAG=17 PG_MOUNT=/var/lib/postgresql
status=0
report=$(pullsafe --json) || status=$?
[ "$status" -eq 1 ] || fail "expected exit code 1, got $status"
docker compose up --detach
wait_ready
name=$(docker inspect "$(docker compose ps --quiet db)" \
  | jq --raw-output '.[0].Mounts[] | select(.Destination == "/var/lib/postgresql/data") | .Name')
[[ "$name" =~ ^[0-9a-f]{64}$ ]] || fail "expected an anonymous volume, got '$name'"
echo "all container checks passed"
