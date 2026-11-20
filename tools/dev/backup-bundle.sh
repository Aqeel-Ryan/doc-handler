#!/usr/bin/env bash
# Writes a git bundle of ALL branches to iCloud Drive, verifies it, keeps the newest 10. Run after each phase: pnpm backup
# Destination: ~/Library/Mobile Documents/com~apple~CloudDocs/MARSA-backups/newgenos-<date>-<commit>.bundle (override with MARSA_BACKUP_DIR).
set -euo pipefail
ICLOUD="$HOME/Library/Mobile Documents/com~apple~CloudDocs"
DIR="${MARSA_BACKUP_DIR:-$ICLOUD/MARSA-backups}"
if [ -z "${MARSA_BACKUP_DIR:-}" ] && [ ! -d "$ICLOUD" ]; then echo "iCloud Drive is not available on this Mac: no backup written. See docs/END-CHECKLIST.md (Backups)." >&2; exit 2; fi
cd "$(git rev-parse --show-toplevel)"
mkdir -p "$DIR"
OUT="$DIR/newgenos-$(date +%Y-%m-%d)-$(git rev-parse --short HEAD).bundle"
git bundle create "$OUT" --all >/dev/null
git bundle verify "$OUT" >/dev/null 2>&1 && echo "verified: $OUT ($(du -h "$OUT" | cut -f1))"
# keep the newest 10
ls -1t "$DIR"/newgenos-*.bundle | tail -n +11 | while read -r f; do rm -f "$f"; echo "removed old: $f"; done
echo "bundles kept: $(ls -1 "$DIR"/newgenos-*.bundle | wc -l | tr -d ' ')"
