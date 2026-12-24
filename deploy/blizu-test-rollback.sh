#!/usr/bin/env bash
set -Eeuo pipefail

APP=/opt/blizu-test
GHCR_ENV=/etc/blizu-test/ghcr.env
STATE_DIR=/var/lib/blizu-test
COMPOSE=(docker compose -p blizu-test --env-file .env.test)

cd "$APP"
test -f .env.test
test -r "$GHCR_ENV"
test -s "$STATE_DIR/previous-version"
# shellcheck disable=SC1090
source "$GHCR_ENV"
: "${GHCR_USERNAME:?Set GHCR_USERNAME in $GHCR_ENV}"
: "${GHCR_TOKEN:?Set GHCR_TOKEN in $GHCR_ENV}"

PREVIOUS_VERSION=$(cat "$STATE_DIR/previous-version")
CURRENT_VERSION=$(cat "$STATE_DIR/current-version" 2>/dev/null || true)
[[ "$PREVIOUS_VERSION" =~ ^[0-9a-f]{40}$ ]]

export BLIZU_IMAGE_PREFIX=ghcr.io/6er6avi-spec/blizu
export BLIZU_VERSION="$PREVIOUS_VERSION"
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USERNAME" --password-stdin
unset GHCR_TOKEN

"${COMPOSE[@]}" config -q
"${COMPOSE[@]}" pull api web
"${COMPOSE[@]}" up -d --no-build api web

healthy=false
for _ in $(seq 1 60); do
  id=$("${COMPOSE[@]}" ps -q api || true)
  state=""
  if [ -n "$id" ]; then
    state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || true)
  fi
  if [ "$state" = "healthy" ]; then
    healthy=true
    break
  fi
  if [ "$state" = "unhealthy" ]; then
    break
  fi
  sleep 2
done

if [ "$healthy" != true ]; then
  docker logout ghcr.io >/dev/null 2>&1 || true
  echo "ERROR: rollback image did not become healthy; inspect Blizu Test."
  exit 1
fi

printf '%s\n' "$PREVIOUS_VERSION" > "$STATE_DIR/current-version.tmp"
mv "$STATE_DIR/current-version.tmp" "$STATE_DIR/current-version"
if [ -n "$CURRENT_VERSION" ]; then
  printf '%s\n' "$CURRENT_VERSION" > "$STATE_DIR/previous-version.tmp"
  mv "$STATE_DIR/previous-version.tmp" "$STATE_DIR/previous-version"
fi

docker logout ghcr.io >/dev/null 2>&1 || true
echo "Rollback successful: $PREVIOUS_VERSION"
"${COMPOSE[@]}" ps
