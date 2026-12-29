#!/usr/bin/env bash
# Sets up `ssh vps` on the runner. Used by deploy.yml and rollback.yml.
# Needs VPS_SSH_KEY, VPS_KNOWN_HOSTS, VPS_HOST and VPS_USER in the environment.
set -euo pipefail
umask 077
mkdir -p ~/.ssh
# A secret pasted from Windows can carry CRLF line ends, which ssh refuses.
printf '%s\n' "$VPS_SSH_KEY" | tr -d '\r' > ~/.ssh/id_ed25519
printf '%s\n' "$VPS_KNOWN_HOSTS" | tr -d '\r' > ~/.ssh/known_hosts
{
  echo "Host vps"
  echo "  HostName ${VPS_HOST}"
  echo "  User ${VPS_USER}"
  echo "  IdentityFile ~/.ssh/id_ed25519"
  echo "  IdentitiesOnly yes"
  echo "  UserKnownHostsFile ~/.ssh/known_hosts"
  echo "  StrictHostKeyChecking yes"
  echo "  BatchMode yes"
  echo "  ServerAliveInterval 15"
} > ~/.ssh/config
