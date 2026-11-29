#!/bin/sh
# 回滚 phone-approval 插件（纯新增目录，回滚 = 删除该目录；不触碰其它改动）。
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
ROOT=$(CDPATH= cd -- "$HERE/../../../../.." && pwd -P)
PARENT="$ROOT/../deepseek-harness-night-cruising"
DST="$PARENT/plugins/phone-approval"
rm -rf "$DST"
{
  echo "# rollback $(date +%Y%m%dT%H%M%S)"
  git -C "$PARENT" status --short
  git -C "$PARENT" diff --stat
} | tee "$HERE/evidence/rollback-$(date +%Y%m%dT%H%M%S).txt"
echo "已回滚：$DST"
