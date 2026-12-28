#!/usr/bin/env bash
# Logs the VPS in to GHCR. Used by deploy.yml and rollback.yml.
#
# The VPS pulls with the job's own GITHUB_TOKEN (packages: read). It expires
# when the job ends, so no long-lived registry token ever lives on the server.
# It travels over stdin, never in argv or logs.
# Needs GHCR_TOKEN, GHCR_USER and GHCR_FALLBACK_USER in the environment.
set -euo pipefail
# The name is re-parsed by the remote shell: plain logins only.
user="$GHCR_USER"
if [[ ! "$user" =~ ^[A-Za-z0-9-]+$ ]]; then
  user="$GHCR_FALLBACK_USER"
fi
printf '%s' "$GHCR_TOKEN" \
  | ssh vps docker login ghcr.io --username "$user" --password-stdin >/dev/null
echo "Logged in to ghcr.io on the VPS."
