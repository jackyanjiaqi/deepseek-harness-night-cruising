#!/bin/sh
# 把暂存的 phone-approval 插件应用到父工程（需要父工程写权限的会话执行）。
# 用法：在任意目录执行 `sh docs/daily/20261129/v2/p3-patch/apply.sh`
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)          # .../v2/p3-patch
ROOT=$(CDPATH= cd -- "$HERE/../../../../.." && pwd -P)        # night-cruising-apps
PARENT="$ROOT/../deepseek-harness-night-cruising"
STAGE="$HERE/plugin/phone-approval"
DST="$PARENT/plugins/phone-approval"
EV="$HERE/evidence"
STAMP=$(date +%Y%m%dT%H%M%S)
mkdir -p "$EV"

echo "== 应用前基线 =="
{
  echo "# apply baseline $STAMP"
  echo '$ git status --short'; git -C "$PARENT" status --short
  echo '$ git diff --stat';    git -C "$PARENT" diff --stat
  echo '$ git log --oneline -1'; git -C "$PARENT" log --oneline -1
} | tee "$EV/apply-$STAMP-baseline.txt"

rm -rf "$DST"
cp -R "$STAGE" "$DST"

echo "== 应用后状态 =="
{
  echo "# apply after $STAMP"
  echo '$ git status --short'; git -C "$PARENT" status --short
  echo '$ git diff --stat';    git -C "$PARENT" diff --stat
  echo '$ find plugins/phone-approval'; find "$DST" -type f | sed "s#$PARENT/##" | sort
} | tee "$EV/apply-$STAMP-after.txt"

echo "== 插件自测 =="
(cd "$DST" && npm run check && npm test) | tee "$EV/apply-$STAMP-selftest.log"
echo "== 完成：$DST =="
