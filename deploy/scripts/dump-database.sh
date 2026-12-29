#!/usr/bin/env bash
# Encrypted dump of the whole database, made and kept on the VPS.
#
# Runs on the VPS as the deploy user, never on a GitHub runner: the data goes
# from Supabase to the server and nowhere else. The dump is encrypted with a
# public key while it is written; the private key is not on the server, so
# whoever gets in there cannot read it. See docs/runbooks/backup-copy.md.
#
# Environment:
#   PGHOST, PGUSER, PGPASSWORD   the session pooler of the Supabase project
#   AGE_RECIPIENT                public key (age1...) of the owner
#   DUMP_NAME                    start of the file name, e.g. before-v1.2.3
set -euo pipefail
umask 077

: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}" "${AGE_RECIPIENT:?}" "${DUMP_NAME:?}"
dir=/var/backups/cloxa
image=postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325

# The clean-up rule is part of the promise that a copy lives 7 days, so no
# rule means no dump.
if [[ ! -w "$dir" || ! -f /etc/tmpfiles.d/cloxa-backups.conf ]] || ! command -v age >/dev/null; then
  echo "This server is not ready for dumps. Run deploy/scripts/bootstrap-vps.sh again." >&2
  exit 1
fi

file="$dir/$DUMP_NAME-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
trap 'rm -f "$file.part"' EXIT

export PGPORT=5432 PGDATABASE=postgres PGSSLMODE=require
# Names only after -e: the password is not in the process list. stdin is
# closed because this script itself may arrive over stdin.
docker run --rm --network host \
  -e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGDATABASE -e PGSSLMODE \
  "$image" pg_dump --format=custom \
  --schema=public --schema=private --schema=auth --schema=supabase_migrations \
  </dev/null | age --encrypt --recipient "$AGE_RECIPIENT" --output "$file.part"

mv "$file.part" "$file"
echo "dump_ok: $(basename "$file"), $(stat -c %s "$file") bytes"
