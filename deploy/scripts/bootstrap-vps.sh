#!/usr/bin/env bash
# One-time setup for a fresh Ubuntu/Debian VPS that will run Cloxa.
#
# Idempotent: safe to re-run. Run as root (or with sudo) over SSH.
#
#   ssh root@<vps-ip> 'bash -s' < deploy/scripts/bootstrap-vps.sh
#
# WARNING: this disables SSH password login and locks the firewall to
# 22/80/443. Keep your current SSH session open until you've confirmed you
# can log in again in a *second* session — if something is wrong, you still
# have the first session to fix it.
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-cloxa}"

echo "==> Updating packages"
apt-get update -y
apt-get upgrade -y

echo "==> Installing base tools"
apt-get install -y ca-certificates curl gnupg ufw fail2ban unattended-upgrades

echo "==> Installing Docker Engine + Compose plugin"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
else
  echo "Docker already installed, skipping"
fi

echo "==> Docker: bounded container logs (json-file, 10m x 5)"
# Without this, json-file logs grow until the disk is full. Applies to
# containers created after the restart; the compose file sets the same.
daemon_json="/etc/docker/daemon.json"
desired_daemon_json='{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" }
}'
if [ -f "${daemon_json}" ] && [ "$(cat "${daemon_json}")" = "${desired_daemon_json}" ]; then
  echo "daemon.json already set, skipping"
else
  mkdir -p /etc/docker
  if [ -f "${daemon_json}" ]; then
    backup="${daemon_json}.bak.$(date +%Y%m%d%H%M%S)"
    cp "${daemon_json}" "${backup}"
    echo "Existing daemon.json saved as ${backup}; merge any other settings back by hand."
  fi
  printf '%s\n' "${desired_daemon_json}" > "${daemon_json}"
  # Running containers with `restart: unless-stopped` come back on their own.
  systemctl restart docker
fi

echo "==> Clock: NTP time sync"
# The server clock is the authoritative time for every clock event.
# Fails with "NTP not supported" when no NTP service is installed; only then
# add systemd-timesyncd (installing it next to chrony would remove chrony).
if ! timedatectl set-ntp true 2>/dev/null; then
  apt-get install -y systemd-timesyncd
  timedatectl set-ntp true
fi
synced=""
for _ in 1 2 3 4 5 6; do
  if [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = "yes" ]; then
    synced=1
    break
  fi
  sleep 5
done
if [ -n "${synced}" ]; then
  echo "Clock is synchronised"
else
  echo "WARNING: the clock is not synchronised yet. Check later with: timedatectl status" >&2
fi

echo "==> Creating deploy user (${DEPLOY_USER})"
if ! id -u "${DEPLOY_USER}" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "${DEPLOY_USER}"
  usermod -aG docker "${DEPLOY_USER}"
  mkdir -p "/home/${DEPLOY_USER}/.ssh"
  if [ -f /root/.ssh/authorized_keys ]; then
    cp /root/.ssh/authorized_keys "/home/${DEPLOY_USER}/.ssh/authorized_keys"
  fi
  chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh"
  chmod 700 "/home/${DEPLOY_USER}/.ssh"
  chmod 600 "/home/${DEPLOY_USER}/.ssh/authorized_keys" 2>/dev/null || true
  echo "Created ${DEPLOY_USER}. Add its SSH key to authorized_keys before relying on it,"
  echo "and set VPS_USER=${DEPLOY_USER} in the deploy workflow's secrets."
else
  echo "${DEPLOY_USER} already exists, skipping"
fi

echo "==> Firewall (ufw): allow 22, 80, 443 only"
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "==> fail2ban: enable the default sshd jail"
systemctl enable --now fail2ban

echo "==> Unattended security upgrades"
dpkg-reconfigure -f noninteractive unattended-upgrades || true
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

echo "==> Disabling SSH password login (keep this session open!)"
sshd_config="/etc/ssh/sshd_config"
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' "${sshd_config}"
sed -i 's/^#\?KbdInteractiveAuthentication.*/KbdInteractiveAuthentication no/' "${sshd_config}"
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/' "${sshd_config}"
# Ubuntu cloud images ship sshd_config.d/50-cloud-init.conf with
# "PasswordAuthentication yes", and sshd uses the FIRST value it reads. A drop-in
# that sorts first wins over it (and over sshd_config's own later lines).
cat > /etc/ssh/sshd_config.d/00-cloxa-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
sshd -t
# Fail loudly if another file still wins.
sshd -T | grep -qx "passwordauthentication no" || {
  echo "Password login is still enabled; check /etc/ssh/sshd_config.d/." >&2
  exit 1
}
systemctl reload ssh

echo "==> Done. Open a NEW terminal now and confirm you can still log in"
echo "    (as ${DEPLOY_USER}, with your SSH key) before closing this session."
