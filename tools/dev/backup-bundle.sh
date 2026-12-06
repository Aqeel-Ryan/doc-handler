#!/usr/bin/env bash
# Writes a git bundle of ALL branches, verifies it by exit code, keeps the newest 10.
# Destination: $SPOT_BACKUP_DIR, else iCloud Drive/MARSA-backups, else ~/Documents/spot-backups.
set -euo pipefail
ICLOUD="$HOME/Library/Mobile Documents/com~apple~CloudDocs"
if [ -n "${SPOT_BACKUP_DIR:-}" ]; then DIR="$SPOT_BACKUP_DIR"
elif [ -d "$ICLOUD" ]; then DIR="$ICLOUD/MARSA-backups"
else DIR="$HOME/Documents/spot-backups"; fi
cd "$(git rev-parse --show-toplevel)"
mkdir -p "$DIR"
OUT="$DIR/marsa-spot-$(date +%Y-%m-%d)-$(git rev-parse --short HEAD).bundle"
git bundle create "$OUT" --all >/dev/null 2>&1
set +e
git bundle verify "$OUT" >/dev/null 2>&1
VERIFY=$?
set -e
echo "verify exit: $VERIFY"
[ "$VERIFY" -eq 0 ] || { echo "BACKUP NOT VERIFIED: $OUT" >&2; exit 1; }
echo "verified: $OUT ($(du -h "$OUT" | cut -f1))"
ls -1t "$DIR"/marsa-spot-*.bundle | tail -n +11 | while read -r f; do rm -f "$f"; done
