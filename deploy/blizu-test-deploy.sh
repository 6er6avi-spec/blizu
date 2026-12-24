#!/usr/bin/env bash
set -Eeuo pipefail

APP=/opt/blizu-test
GHCR_ENV=/etc/blizu-test/ghcr.env
STATE_DIR=/var/lib/blizu-test
EXPECTED_REMOTE="git@github.com:6er6avi-spec/blizu.git"
COMPOSE=(docker compose -p blizu-test --env-file .env.test)

cd "$APP"

test "$(git branch --show-current)" = "Test"
test "$(git remote get-url origin)" = "$EXPECTED_REMOTE"
test -f .env.test
test -r "$GHCR_ENV"

unexpected=$(git status --porcelain --untracked-files=all | grep -v '^?? docker-compose.yml.before-proxy$' || true)
if [ -n "$unexpected" ]; then
  echo "ERROR: unexpected local changes; refusing deployment"
  printf '%s\n' "$unexpected"
  exit 1
fi

# Credentials stay on the VPS and are never passed to Docker build or image layers.
# /etc/blizu-test/ghcr.env must be root-owned and mode 0600.
# shellcheck disable=SC1090
source "$GHCR_ENV"
: "${GHCR_USERNAME:?Set GHCR_USERNAME in $GHCR_ENV}"
: "${GHCR_TOKEN:?Set GHCR_TOKEN in $GHCR_ENV}"

export BLIZU_IMAGE_PREFIX=ghcr.io/6er6avi-spec/blizu

echo "Fetching approved Test branch..."
git fetch origin refs/heads/Test
git merge --ff-only FETCH_HEAD
VERSION=$(git rev-parse HEAD)
[[ "$VERSION" =~ ^[0-9a-f]{40}$ ]]

mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"

echo "Validating immutable image configuration..."
export BLIZU_VERSION="$VERSION"
"${COMPOSE[@]}" config -q
"${COMPOSE[@]}" config --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
assert config.get("name") == "blizu-test", config.get("name")
assert set(config.get("services", {})) == {"api", "web"}, config.get("services", {}).keys()
volumes = config.get("volumes", {})
assert any(v.get("name") == "blizu_test_data" for v in volumes.values()), volumes
for name in ("api", "web"):
    image = config["services"][name]["image"]
    assert image.endswith(":" + __import__("os").environ["BLIZU_VERSION"]), image
    assert "build" not in config["services"][name], name
print("Compose project, services, immutable tags, and isolated test volume: OK")
'

PREVIOUS_VERSION=""
PREVIOUS_IMAGE_PREFIX=""
OLD_API_ID=$("${COMPOSE[@]}" ps -q api || true)
OLD_WEB_ID=$("${COMPOSE[@]}" ps -q web || true)
if [ -n "$OLD_API_ID" ] && [ -n "$OLD_WEB_ID" ]; then
  OLD_API_IMAGE=$(docker inspect --format '{{.Config.Image}}' "$OLD_API_ID" 2>/dev/null || true)
  OLD_WEB_IMAGE=$(docker inspect --format '{{.Config.Image}}' "$OLD_WEB_ID" 2>/dev/null || true)
  OLD_API_TAG="${OLD_API_IMAGE##*:}"
  OLD_WEB_TAG="${OLD_WEB_IMAGE##*:}"
  OLD_API_PREFIX="${OLD_API_IMAGE%-api:*}"
  OLD_WEB_PREFIX="${OLD_WEB_IMAGE%-web:*}"
  if [ -n "$OLD_API_TAG" ] && [ "$OLD_API_TAG" = "$OLD_WEB_TAG" ] \
    && [ -n "$OLD_API_PREFIX" ] && [ "$OLD_API_PREFIX" = "$OLD_WEB_PREFIX" ]; then
    PREVIOUS_VERSION="$OLD_API_TAG"
    PREVIOUS_IMAGE_PREFIX="$OLD_API_PREFIX"
  fi
fi

echo "Authenticating to GHCR and pulling prebuilt images..."
printf '%s' "$GHCR_TOKEN" | docker login ghcr.io --username "$GHCR_USERNAME" --password-stdin
unset GHCR_TOKEN

rollback() {
  local version="$1"
  local image_prefix="$2"
  [ -n "$version" ] && [ -n "$image_prefix" ] || return 1
  echo "Attempting rollback to $image_prefix:$version..."
  export BLIZU_VERSION="$version"
  export BLIZU_IMAGE_PREFIX="$image_prefix"
  if [ "$image_prefix" = "ghcr.io/6er6avi-spec/blizu" ]; then
    "${COMPOSE[@]}" pull api web
  fi
  "${COMPOSE[@]}" up -d --no-build --pull never api web
  wait_for_api
}

wait_for_api() {
  local id state
  for _ in $(seq 1 60); do
    id=$("${COMPOSE[@]}" ps -q api || true)
    state=""
    if [ -n "$id" ]; then
      state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || true)
    fi
    if [ "$state" = "healthy" ]; then
      return 0
    fi
    if [ "$state" = "unhealthy" ]; then
      return 1
    fi
    sleep 2
  done
  return 1
}

if ! "${COMPOSE[@]}" pull api web; then
  docker logout ghcr.io >/dev/null 2>&1 || true
  echo "ERROR: unable to pull the requested images; running containers were not changed."
  exit 1
fi

echo "Starting Blizu Test from prebuilt images..."
if ! "${COMPOSE[@]}" up -d --no-build --pull never api web || ! wait_for_api; then
  echo "ERROR: new API did not become healthy."
  if [ -n "$PREVIOUS_VERSION" ]; then
    if rollback "$PREVIOUS_VERSION" "$PREVIOUS_IMAGE_PREFIX"; then
      echo "Rollback to $PREVIOUS_VERSION succeeded."
    else
      echo "CRITICAL: automatic rollback failed; inspect Blizu Test containers."
    fi
  else
    echo "No previously tagged SHA image is available for automatic rollback."
  fi
  docker logout ghcr.io >/dev/null 2>&1 || true
  exit 1
fi

printf '%s\n' "$VERSION" > "$STATE_DIR/current-version.tmp"
mv "$STATE_DIR/current-version.tmp" "$STATE_DIR/current-version"
printf '%s\n' "ghcr.io/6er6avi-spec/blizu" > "$STATE_DIR/current-image-prefix.tmp"
mv "$STATE_DIR/current-image-prefix.tmp" "$STATE_DIR/current-image-prefix"
if [ -n "$PREVIOUS_VERSION" ] && [ -n "$PREVIOUS_IMAGE_PREFIX" ]; then
  printf '%s\n' "$PREVIOUS_VERSION" > "$STATE_DIR/previous-version.tmp"
  mv "$STATE_DIR/previous-version.tmp" "$STATE_DIR/previous-version"
  printf '%s\n' "$PREVIOUS_IMAGE_PREFIX" > "$STATE_DIR/previous-image-prefix.tmp"
  mv "$STATE_DIR/previous-image-prefix.tmp" "$STATE_DIR/previous-image-prefix"
fi

# Remove only older Blizu Test image tags; keep the running and one-step rollback versions.
while IFS= read -r image; do
  [ -n "$image" ] || continue
  tag="${image##*:}"
  if [ "$tag" != "$VERSION" ] && [ "$tag" != "$PREVIOUS_VERSION" ]; then
    docker image rm "$image" >/dev/null 2>&1 || true
  fi
done < <(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E '^ghcr\.io/6er6avi-spec/blizu-(api|web):[0-9a-f]{40}$' || true)

docker logout ghcr.io >/dev/null 2>&1 || true

echo "===== DEPLOY RESULT ====="
git log -1 --oneline
"${COMPOSE[@]}" ps
echo "Deployed image version: $VERSION"
if [ -n "$PREVIOUS_VERSION" ]; then
  echo "Previous image kept for rollback: $PREVIOUS_IMAGE_PREFIX:$PREVIOUS_VERSION"
fi
