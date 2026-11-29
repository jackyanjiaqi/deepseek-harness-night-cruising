#!/usr/bin/env bash
# P1 模拟器窗口执行器（由 flutter-p1 在独占窗口内使用）
#
# 用法：
#   source docs/daily/20261129/flutter/e2e/window-run.sh
#   nc_prepare                      # force-stop tauri/flutter + install APK + 授权 appops
#   nc_launch                       # 启动 App，等 JLC 自检日志
#   nc_tap_text "远端工作区"        # uiautomator dump 后按文本 tap（Flutter semantics）
#   nc_shot p1-home                 # 截图到 docs/daily/20261129/flutter/screenshots/
#   nc_logcat                       # 抓 logcat 到 evidence/
#
# 约定：只在 lead 分配的窗口内运行；结束调用 nc_release。
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"   # night-cruising-apps
cd "$APP_DIR" || exit 1
# shellcheck source=/dev/null
source "$APP_DIR/.toolchain/env.sh"

PKG="com.nightcruising.flutter"
APK="$APP_DIR/apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v2-p1.apk"
SHOT_DIR="$APP_DIR/docs/daily/20261129/flutter/screenshots"
EVID_DIR="$APP_DIR/docs/daily/20261129/flutter/evidence"
LOG_DIR="$APP_DIR/docs/daily/20261129/flutter/logs"
mkdir -p "$SHOT_DIR" "$EVID_DIR" "$LOG_DIR"

nc_shot() {
  local name="$1"
  adb exec-out screencap -p > "$SHOT_DIR/${name}.png" || return 1
  echo "shot: $SHOT_DIR/${name}.png ($(wc -c < "$SHOT_DIR/${name}.png") bytes)"
}

nc_shell() { adb shell "$@"; }

nc_prepare() {
  adb shell am force-stop com.nightcruising.tauri
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb install -r "$APK" || return 1
  # research 03 §C.4 方案 1：侧载包用 MANAGE_EXTERNAL_STORAGE 直写公共 Documents。
  adb shell appops set "$PKG" MANAGE_EXTERNAL_STORAGE allow || true
  adb shell settings put global window_animation_scale 0.0 || true
  adb shell settings put global transition_animation_scale 0.0 || true
  adb shell settings put global animator_duration_scale 0.0 || true
  adb logcat -c || true
  echo "== appops =="; adb shell appops get "$PKG" MANAGE_EXTERNAL_STORAGE || true
  echo "== wm size =="; adb shell wm size; adb shell wm density
}

nc_launch() {
  adb shell am start -n "$PKG/.MainActivity" || return 1
  sleep 6
  adb logcat -d -s flutter | grep -E "\[native\]|\[vault\]|\[mesh\]" | tail -20
}

# 用 uiautomator dump 按文本找节点并点击（Flutter 无原生 view，但 semantics 暴露文本）。
nc_tap_text() {
  local target="$1"
  adb shell uiautomator dump /sdcard/nc_ui.xml >/dev/null 2>&1 || return 1
  adb pull /sdcard/nc_ui.xml "$EVID_DIR/_ui.xml" >/dev/null 2>&1 || return 1
  local xy
  xy="$(python3 - "$EVID_DIR/_ui.xml" "$target" <<'PY'
import re, sys, xml.etree.ElementTree as ET
path, target = sys.argv[1], sys.argv[2]
try:
    tree = ET.parse(path)
except Exception:
    sys.exit(1)
best = None
for node in tree.iter('node'):
    text = node.get('text') or ''
    desc = node.get('content-desc') or ''
    if target == text or target in text or target in desc:
        m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if not m:
            continue
        x1, y1, x2, y2 = map(int, m.groups())
        area = (x2 - x1) * (y2 - y1)
        if best is None or area < best[0]:
            best = (area, (x1 + x2) // 2, (y1 + y2) // 2)
if best:
    print(best[1], best[2])
PY
)"
  if [ -z "${xy:-}" ]; then
    echo "!! 未找到文本：$target（dump: $EVID_DIR/_ui.xml）"
    return 1
  fi
  echo "tap '$target' -> $xy"
  adb shell input tap ${xy}
  sleep 1.2
}

nc_back() { adb shell input keyevent 4; sleep 0.8; }

nc_dump() {
  adb shell uiautomator dump "/sdcard/nc_ui_$1.xml" >/dev/null 2>&1 || true
  adb pull "/sdcard/nc_ui_$1.xml" "$EVID_DIR/ui-$1.xml" >/dev/null 2>&1 || true
  echo "dump: $EVID_DIR/ui-$1.xml"
}

nc_logcat() {
  adb logcat -d > "$EVID_DIR/p1-window-logcat.txt" 2>&1 || true
  adb logcat -d -s flutter > "$EVID_DIR/p1-window-flutter.txt" 2>&1 || true
  echo "logcat: $EVID_DIR/p1-window-logcat.txt ($(wc -l < "$EVID_DIR/p1-window-logcat.txt") lines)"
}

nc_vault_ls() {
  adb shell "ls -laR /storage/emulated/0/Documents/NightCruising/vault" 2>&1 | tee "$EVID_DIR/p1-vault-ls.txt"
}

# 保险柜容器头 hexdump（验证「文件管理器可见大小/日期、内容不可读」）
nc_vault_hex() {
  adb shell "find /storage/emulated/0/Documents/NightCruising/vault -name '*.ncv2' | head -1" > /tmp/nc_container_path.txt
  local p
  p="$(tr -d '\r' < /tmp/nc_container_path.txt)"
  if [ -z "$p" ]; then echo "!! 没有 .ncv2 容器"; return 1; fi
  echo "container: $p"
  {
    echo "== file: $p =="
    adb shell "stat -c '%n size=%s mtime=%y' '$p'" 2>/dev/null || adb shell "ls -la '$p'"
    echo "== 2048B 头区 hexdump（应只有 NCV2 JSON 头 + 0 填充，无明文标题/内容）=="
    adb shell "head -c 512 '$p' | od -A x -t x1z" 2>/dev/null
    echo "== NCV2D 数据区标记（offset 2048 起）=="
    adb shell "dd if='$p' bs=1 skip=2048 count=16 2>/dev/null | od -A d -t x1z"
    echo "== strings 抽查（不应出现会话标题/assistant/seq 明文）=="
    adb shell "strings '$p' | head -20" 2>/dev/null || true
  } | tee "$EVID_DIR/p1-vault-container-hex.txt"
}

nc_release() {
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb logcat -c 2>/dev/null || true
  echo "released: flutter force-stopped; adb 不再占用模拟器"
}
