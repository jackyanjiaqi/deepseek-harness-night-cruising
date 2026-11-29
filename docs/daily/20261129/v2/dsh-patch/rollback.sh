#!/usr/bin/env bash
# Roll the v2 dsh-side account-mesh patch back out of the Night Cruising checkout.
#
#   bash docs/daily/20261129/v2/dsh-patch/rollback.sh
#
# Preferred path: reverse the unified diff (`git apply -R`), which restores every
# modified file and deletes the three files the patch created. If the working
# tree drifted since apply (reverse check fails), fall back to the exact file
# backups recorded by apply.sh in evidence/backup-<stamp>/.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PARENT=${PARENT_REPO:-/Users/tennisprince/workspace/game-upscale-8k-engine/deepseek-harness-night-cruising}
PLUGIN="$PARENT/plugins/account-mesh"
PATCH="$HERE/patch/account-mesh-v2.patch"
STAMP=$(cat "$HERE/.last-backup" 2>/dev/null || true)
BACKUP="$HERE/evidence/backup-${STAMP:-none}"

echo "== reverse the patch =="
if git -C "$PARENT" apply --check -R "$PATCH" 2>/dev/null; then
  git -C "$PARENT" apply -R "$PATCH"
  echo "   reversed $PATCH"
else
  echo "   reverse check failed (the working tree changed since apply); restoring backups"
  if [ ! -d "$BACKUP/src" ]; then
    echo "no usable backup at $BACKUP — refusing to guess" >&2
    exit 1
  fi
  for file in README.md README.zh.md client.js cordis.patch.yml docs/DETAIL.md package.json \
              spike/p0-client.mjs src/discovery.js src/mesh.js src/permissions.js \
              src/routes.js src/signaling.js src/trust.js; do
    cp "$BACKUP/$file" "$PLUGIN/$file"
  done
  rm -f "$PLUGIN/src/ticket.js" "$PLUGIN/src/enroll.js" "$PLUGIN/spike/p0-v2.mjs"
fi

# `git apply -R` restores the modified files; the three files created by the
# patch are removed explicitly so a reverse apply can never leave them behind.
rm -f "$PLUGIN/src/ticket.js" "$PLUGIN/src/enroll.js" "$PLUGIN/spike/p0-v2.mjs"

echo "== verify =="
git -C "$PARENT" status --short -- plugins/account-mesh
git -C "$PARENT" diff --stat -- plugins/account-mesh
( cd "$PLUGIN" && npm run check )
echo "rollback complete: version is $(node -p "require('$PLUGIN/package.json').version")"
