#!/usr/bin/env bash
# Apply the v2 dsh-side account-mesh patch to the Night Cruising checkout.
#
# One command for the reviewer:
#   bash docs/daily/20261129/v2/dsh-patch/apply.sh
#
# It records the parent repository baseline first, back up every file the patch
# touches, applies the unified diff, then runs node --check and the new
# self-tests. Nothing is committed to git; the parent stays a working tree.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PARENT=${PARENT_REPO:-/Users/tennisprince/workspace/game-upscale-8k-engine/deepseek-harness-night-cruising}
PLUGIN="$PARENT/plugins/account-mesh"
PATCH="$HERE/patch/account-mesh-v2.patch"
EVIDENCE="$HERE/evidence"
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="$EVIDENCE/backup-$STAMP"

if [ ! -f "$PATCH" ]; then
  echo "missing patch: $PATCH" >&2
  exit 1
fi
mkdir -p "$BACKUP" "$EVIDENCE"

echo "== 1. parent baseline =="
git -C "$PARENT" status --short | tee "$EVIDENCE/baseline-status-$STAMP.txt"
git -C "$PARENT" diff --stat | tee "$EVIDENCE/baseline-diffstat-$STAMP.txt"
git -C "$PARENT" log --oneline -1 | tee "$EVIDENCE/baseline-head-$STAMP.txt"

echo "== 2. dry-run the patch =="
git -C "$PARENT" apply --check "$PATCH"
echo "   patch applies cleanly"

echo "== 3. back up touched files =="
for file in README.md README.zh.md client.js cordis.patch.yml docs/DETAIL.md package.json \
            spike/p0-client.mjs src/discovery.js src/mesh.js src/permissions.js \
            src/routes.js src/signaling.js src/trust.js; do
  mkdir -p "$BACKUP/$(dirname "$file")"
  cp "$PLUGIN/$file" "$BACKUP/$file"
done
# Files the patch creates: record their absence so rollback can delete them.
for file in spike/p0-v2.mjs src/enroll.js src/ticket.js; do
  if [ -f "$PLUGIN/$file" ]; then cp "$PLUGIN/$file" "$BACKUP/$file.created"; fi
done

echo "== 4. apply =="
# The three files below are created by this patch. Remove stale copies from an
# interrupted earlier apply so `git apply` sees the same state it was checked
# against (their content is already in $BACKUP).
rm -f "$PLUGIN/src/ticket.js" "$PLUGIN/src/enroll.js" "$PLUGIN/spike/p0-v2.mjs"
git -C "$PARENT" apply "$PATCH"
echo "$STAMP" > "$HERE/.last-backup"
git -C "$PARENT" diff --stat -- plugins/account-mesh | tee "$EVIDENCE/applied-diffstat-$STAMP.txt"

echo "== 5. node --check =="
( cd "$PLUGIN" && npm run check ) 2>&1 | tee "$EVIDENCE/check-$STAMP.log"

echo "== 6. self-tests =="
( cd "$PLUGIN" && node spike/p0-v2.mjs ) 2>&1 | tee "$EVIDENCE/selftest-v2-$STAMP.log"
( cd "$PLUGIN" && node spike/p0-client.mjs ) 2>&1 | tee "$EVIDENCE/selftest-client-$STAMP.log"
( cd "$PLUGIN" && node spike/p0-apply.mjs ) 2>&1 | tee "$EVIDENCE/selftest-apply-$STAMP.log"
( cd "$PLUGIN" && node spike/p0-security.mjs ) 2>&1 | tee "$EVIDENCE/selftest-security-$STAMP.log"

echo "== 7. summary =="
echo "stamp:        $STAMP"
echo "backup:       $BACKUP"
echo "new files:    src/ticket.js src/enroll.js spike/p0-v2.mjs"
echo "version:      $(node -p "require('$PLUGIN/package.json').version")"
echo "rollback:     bash $HERE/rollback.sh"
