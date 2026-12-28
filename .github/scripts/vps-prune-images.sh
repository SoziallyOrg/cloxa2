#!/usr/bin/env bash
# Removes old Cloxa images from the VPS, so the disk does not fill up one
# release at a time. The running release and the one before it always stay,
# however old they are: a rollback must not depend on the registry. Only our
# own images are looked at. Used by deploy.yml, after vps-swap-image.sh.
set -euo pipefail
ssh vps bash -s <<'REMOTE'
set -euo pipefail
cd ~/cloxa
image=ghcr.io/soziallyorg/cloxa-web
if [[ ! -s CURRENT_TAG ]]; then
  echo "no current release on record; nothing removed"
  exit 0
fi
# PREVIOUS_TAG does not exist yet after the very first release.
keep="$(cat CURRENT_TAG PREVIOUS_TAG 2>/dev/null || true)"
docker image ls "$image" --format '{{.Tag}} {{.ID}}' | while read -r tag id; do
  if grep -qxF -- "$tag" <<<"$keep"; then
    echo "kept $tag"
  elif [[ "$tag" == "<none>" ]]; then
    docker image rm "$id" >/dev/null 2>&1 || true
  else
    docker image rm "$image:$tag" >/dev/null 2>&1 && echo "removed $tag" || true
  fi
done
docker image prune -f >/dev/null || true
REMOTE
