#!/usr/bin/env bash
set -Eeuo pipefail

# Docker's default builder cache is shared by projects on this VPS.
# This removes only unused build-cache records older than 7 days.
# It does not remove images, containers, networks, or volumes.
install -d -m 0755 /run/lock
exec 9>/run/lock/docker-builder-cache-cleanup.lock
if command -v flock >/dev/null 2>&1; then
  flock -n 9 || exit 0
fi

docker builder prune --force --filter until=168h
