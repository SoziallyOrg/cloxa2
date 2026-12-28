#!/usr/bin/env bash
# One-time setup for a fresh Ubuntu/Debian VPS that will run Cloxa.
#
# Idempotent: safe to re-run. Run as root (or with sudo) over SSH.
#
#   scp deploy/scripts/bootstrap-vps.sh root@VPS-IP:
#   ssh root@VPS-IP "bash bootstrap-vps.sh"
#
# WARNING: this disables SSH password login and locks the firewall to
# 22/80/443. It stops before that when no SSH key is installed yet. Keep your current SSH session open until you've confirmed you
# can log in again in a *second* session — if something is wrong, you still
# have the first session to fix it.
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-cloxa}"

# True when the file holds at least one usable public key.
has_ssh_key() {
  [ -s "$1" ] && ssh-keygen -l -f "$1" >/dev/null 2>&1
}

echo "==> Updating packages"
apt-get update -y
apt-get upgrade -y

echo "==> Installing base tools"
apt-get install -y ca-certificates curl gnupg ufw fail2ban unattended-upgrades age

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
  echo "Created ${DEPLOY_USER}. Set VPS_USER=${DEPLOY_USER} in the secrets of the deploy workflow."
else
  echo "${DEPLOY_USER} already exists, skipping"
fi
# Also on a second run: root's key may have been added in between.
deploy_keys="/home/${DEPLOY_USER}/.ssh/authorized_keys"
mkdir -p "/home/${DEPLOY_USER}/.ssh"
if ! has_ssh_key "${deploy_keys}" && has_ssh_key /root/.ssh/authorized_keys; then
  cat /root/.ssh/authorized_keys >> "${deploy_keys}"
fi
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh"
chmod 700 "/home/${DEPLOY_USER}/.ssh"
chmod 600 "${deploy_keys}" 2>/dev/null || true

echo "==> Encrypted database dumps: a private folder, cleaned after 7 days"
# Empty until the owner turns dumps on (docs/runbooks/backup-copy.md). The daily
# systemd-tmpfiles-clean.timer removes files older than 7 days, also when no
# deploy ever runs again.
echo "d /var/backups/cloxa 0700 ${DEPLOY_USER} ${DEPLOY_USER} 7d" > /etc/tmpfiles.d/cloxa-backups.conf
systemd-tmpfiles --create /etc/tmpfiles.d/cloxa-backups.conf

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

# Without a key nobody could log in any more once passwords are off.
if ! has_ssh_key /root/.ssh/authorized_keys \
  && ! has_ssh_key "${deploy_keys}"; then
  echo "STOP: no SSH key is installed for root or ${DEPLOY_USER}." >&2
  echo "Password login stays ON, or you would lock yourself out. Everything above is done." >&2
  echo "Add your public key (docs/deploy.md section 1) and run this script again." >&2
  exit 1
fi
if ! has_ssh_key "${deploy_keys}"; then
  echo "WARNING: ${DEPLOY_USER} has no SSH key yet, only root does. Deploys need one." >&2
fi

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
