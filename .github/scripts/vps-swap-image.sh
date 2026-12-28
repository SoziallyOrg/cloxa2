#!/usr/bin/env bash
# Runs another release on the VPS: swaps the image, waits until it is healthy
# and goes back to the running one when it is not. Never touches the database.
# Used by deploy.yml and rollback.yml, after vps-ssh.sh.
#
# Environment:
#   NEW_TAG         the release to run; empty (rollback only) means the one
#                   that ran before the current one
#   ROLLBACK        1 for a rollback: an image still on the server is used as
#                   it is, so going back also works while the registry is down
#   CADDY_CHANGED   1 to recreate Caddy as well
#   SITE_URL        public address, for the health check
set -euo pipefail

ROLLBACK="${ROLLBACK:-0}"
health_url="${SITE_URL:-https://cloxa.app}"
health_url="${health_url%/}/healthz"

# Tags are passed to a remote shell below: accept only a release name.
release_name() {
  [[ "$1" =~ ^v[0-9A-Za-z._-]+$ ]]
}

read_tag() {
  local tag
  tag="$(ssh vps "cat ~/cloxa/$1 2>/dev/null || true")"
  if release_name "$tag"; then printf '%s' "$tag"; fi
}

echo "== recording currently deployed tag for possible rollback"
prev_tag="$(read_tag CURRENT_TAG)"
echo "running now: ${prev_tag:-unknown}"

if [[ -z "$NEW_TAG" && "$ROLLBACK" == 1 ]]; then
  NEW_TAG="$(read_tag PREVIOUS_TAG)"
  if [[ -z "$NEW_TAG" ]]; then
    echo "::error::The server does not know a previous release. Run this again with the tag to go back to." >&2
    exit 1
  fi
fi
if ! release_name "$NEW_TAG"; then
  echo "::error::'$NEW_TAG' is not a release tag like v1.2.3." >&2
  exit 1
fi

# $1 tag, $2 recreate Caddy, $3 use an image that is already on the server
deploy() {
  ssh vps bash -s -- "$1" "$2" "$3" <<'REMOTE'
set -euo pipefail
cd ~/cloxa
# An explicit TAG wins over deploy/.env, which keeps naming the last
# healthy tag until the health check below passes.
export TAG="$1"
if [[ "$3" == 1 ]] && docker image inspect "ghcr.io/soziallyorg/cloxa-web:$TAG" >/dev/null 2>&1; then
  echo "image $TAG is still on the server"
else
  docker compose -f deploy/docker-compose.yml pull
fi
docker compose -f deploy/docker-compose.yml up -d --remove-orphans
if [[ "$2" == 1 ]]; then
  # The Caddyfile changed: recreate Caddy so it loads the new one.
  docker compose -f deploy/docker-compose.yml up -d --no-deps --force-recreate caddy
fi
REMOTE
}

# CURRENT_TAG feeds the next rollback, PREVIOUS_TAG a rollback by hand; the
# images of both stay on the server (vps-prune-images.sh). TAG in deploy/.env
# (read by compose itself) makes a manual `docker compose up -d` on the server
# use the same image.
record_tag() {
  ssh vps bash -s -- "$1" <<'REMOTE'
set -euo pipefail
cd ~/cloxa
if [[ -s CURRENT_TAG && "$(cat CURRENT_TAG)" != "$1" ]]; then
  cp CURRENT_TAG PREVIOUS_TAG
fi
printf '%s\n' "$1" > CURRENT_TAG
tmp="$(mktemp deploy/.env.XXXXXX)"
if [[ -f deploy/.env ]]; then
  grep -v '^TAG=' deploy/.env > "$tmp" || true
fi
printf 'TAG=%s\n' "$1" >> "$tmp"
mv "$tmp" deploy/.env
REMOTE
}

healthy() {
  for _ in $(seq 1 12); do
    if curl -fsS --max-time 5 "$health_url" | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep "${HEALTH_PAUSE:-5}"
  done
  return 1
}

echo "== starting $NEW_TAG, then health check"
ok=""
if deploy "$NEW_TAG" "${CADDY_CHANGED:-0}" "$ROLLBACK" && healthy; then
  ok=1
fi

if [[ -z "$ok" ]]; then
  echo "Start or health check failed for $NEW_TAG." >&2
  if [[ -n "$prev_tag" ]]; then
    echo "Going back to $prev_tag" >&2
    deploy "$prev_tag" 0 1
    record_tag "$prev_tag"
    if healthy; then
      echo "$prev_tag runs again, healthy." >&2
    else
      echo "::error::$prev_tag is not healthy either. Check the server now." >&2
    fi
  else
    echo "No previous tag on record; not going back automatically." >&2
  fi
  exit 1
fi

# Recorded only once healthy, so a failed deploy never becomes the
# "previous" tag of the next run.
record_tag "$NEW_TAG"
echo "$NEW_TAG runs now, healthy."
