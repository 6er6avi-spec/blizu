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
test -s "$STATE_DIR/previous-image-prefix"
# shellcheck disable=SC1090
source "$GHCR_ENV"
: "${GHCR_USERNAME:?Set GHCR_USERNAME in $GHCR_ENV}"

PREVIOUS_VERSION=$(cat "$STATE_DIR/previous-version")
PREVIOUS_PREFIX=$(cat "$STATE_DIR/previous-image-prefix")
CURRENT_VERSION=$(cat "$STATE_DIR/current-version" 2>/dev/null || true)
CURRENT_PREFIX=$(cat "$STATE_DIR/current-image-prefix" 2>/dev/null || true)
[[ "$PREVIOUS_VERSION" =~ ^[A-Za-z0-9._-]+$ ]]
case "$PREVIOUS_PREFIX" in
  blizu|ghcr.io/6er6avi-spec/blizu) ;;
  *) echo "ERROR: refusing unknown previous image prefix: $PREVIOUS_PREFIX"; exit 1 ;;
esac

export BLIZU_IMAGE_PREFIX="$PREVIOUS_PREFIX"
export BLIZU_VERSION="$PREVIOUS_VERSION"

if [ "$PREVIOUS_PREFIX" = "ghcr.io/6er6avi-spec/blizu" ]; then
  : "${GHCR_TOKEN:?Set GHCR_TOKEN in $GHCR_ENV}"
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USERNAME" --password-stdin
  unset GHCR_TOKEN
  "${COMPOSE[@]}" pull api web
fi

"${COMPOSE[@]}" config -q
"${COMPOSE[@]}" up -d --no-build --pull never api web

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
printf '%s\n' "$PREVIOUS_PREFIX" > "$STATE_DIR/current-image-prefix.tmp"
mv "$STATE_DIR/current-image-prefix.tmp" "$STATE_DIR/current-image-prefix"
if [ -n "$CURRENT_VERSION" ] && [ -n "$CURRENT_PREFIX" ]; then
  printf '%s\n' "$CURRENT_VERSION" > "$STATE_DIR/previous-version.tmp"
  mv "$STATE_DIR/previous-version.tmp" "$STATE_DIR/previous-version"
  printf '%s\n' "$CURRENT_PREFIX" > "$STATE_DIR/previous-image-prefix.tmp"
  mv "$STATE_DIR/previous-image-prefix.tmp" "$STATE_DIR/previous-image-prefix"
fi

docker logout ghcr.io >/dev/null 2>&1 || true
echo "Rollback successful: $PREVIOUS_PREFIX:$PREVIOUS_VERSION"
"${COMPOSE[@]}" ps
