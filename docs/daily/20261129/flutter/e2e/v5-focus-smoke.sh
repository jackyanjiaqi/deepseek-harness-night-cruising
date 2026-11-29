#!/usr/bin/env bash
# v5 Flutter 输入框焦点冒烟（对照 Tauri innerHTML 重建失焦 bug）
#
# 用法（窗口内）：
#   source docs/daily/20261129/flutter/e2e/v5-focus-smoke.sh
#   v5_prepare            # force-stop tauri/flutter + 安装 v5 APK + 清 logcat
#   v5_launch             # 启动 App
#   v5_smoke_connection   # 连接页 staticPeers：输入后等 5s（周期 notify）断言焦点/文本保持
#   v5_smoke_approval     # 审批页配对码：输入后等 5s 断言焦点/文本保持
#   v5_home_shot          # 首页版本号截图
#   v5_collect            # logcat/证据收集
#   v5_release            # force-stop 自身 + 清 logcat
set -uo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
cd "$APP_DIR" || exit 1
# shellcheck source=/dev/null
source "$APP_DIR/.toolchain/env.sh"

PKG="com.nightcruising.flutter"
APK="$APP_DIR/apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v5.apk"
SHOT_DIR="$APP_DIR/docs/daily/20261129/flutter/screenshots"
EVID_DIR="$APP_DIR/docs/daily/20261129/flutter/evidence"
mkdir -p "$SHOT_DIR" "$EVID_DIR"

v5_shot() { adb exec-out screencap -p > "$SHOT_DIR/$1.png"; echo "shot: $SHOT_DIR/$1.png"; }

v5_dump() {
  adb shell uiautomator dump "/sdcard/v5_$1.xml" >/dev/null 2>&1 || true
  adb pull "/sdcard/v5_$1.xml" "$EVID_DIR/v5-ui-$1.xml" >/dev/null 2>&1 || true
  echo "$EVID_DIR/v5-ui-$1.xml"
}

# 打印 dump 中包含目标文字/焦点的节点（含 focused 属性），用于断言
v5_nodes() {
  local file="$1" pattern="${2:-}"
  python3 - "$file" "$pattern" <<'PY'
import sys, xml.etree.ElementTree as ET
path, pattern = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else '')
tree = ET.parse(path)
for node in tree.iter('node'):
    text = node.get('text') or ''
    desc = node.get('content-desc') or ''
    cls = node.get('class') or ''
    focused = node.get('focused') or 'false'
    if pattern and pattern not in text and pattern not in desc:
        continue
    if text or desc or cls.endswith('EditText'):
        print(f"class={cls} focused={focused} text={text!r} desc={desc[:100]!r} bounds={node.get('bounds')}")
PY
}

v5_tap_text() {
  local target="$1" file xy
  file="$(v5_dump tap)"
  xy="$(python3 - "$file" "$target" <<'PY'
import re, sys, xml.etree.ElementTree as ET
tree = ET.parse(sys.argv[1]); target = sys.argv[2]
best=None
for node in tree.iter('node'):
    text = node.get('text') or ''; desc = node.get('content-desc') or ''
    if target == text or target in text or target in desc:
        m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds',''))
        if not m: continue
        x1,y1,x2,y2 = map(int,m.groups()); area=(x2-x1)*(y2-y1)
        if best is None or area<best[0]: best=(area,(x1+x2)//2,(y1+y2)//2)
print(best[1], best[2]) if best else sys.exit(1)
PY
)" || { echo "!! 未找到：$target"; return 1; }
  adb shell input tap $xy; sleep 1
}

v5_prepare() {
  adb shell am force-stop com.nightcruising.tauri
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb install -r "$APK" || return 1
  adb shell svc power stayon true || true
  adb logcat -c || true
  echo "installed v5: $(adb shell dumpsys package "$PKG" | grep versionName | head -1)"
}

v5_launch() {
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1
  sleep 6
  adb logcat -d -s flutter | grep -E "\[native|\[pa|\[mesh" | tail -8
}

# 连接页：staticPeers 输入框焦点 5s 保持（期间 MeshService 周期 notify 仍会 setState）
v5_smoke_connection() {
  adb shell input tap 116 265; sleep 1.2        # 打开抽屉
  v5_tap_text "连接（账号/设备身份）" || return 1
  sleep 2
  v5_tap_text "staticPeers" || { echo "!! 未找到 staticPeers 输入框（可能需上滚）"; adb shell input swipe 540 1800 540 900 300; sleep 1; v5_tap_text "staticPeers" || return 1; }
  adb shell input text "10.0.2.2,192.168.1.10:47833"
  sleep 1
  v5_shot "v5-01-connection-typed"
  echo "== 输入后立即 dump =="; v5_nodes "$(v5_dump conn-before)" "staticPeers"
  echo "== 等 5s（周期 notify 持续重建页面）=="; sleep 5
  v5_shot "v5-02-connection-after-5s"
  echo "== 5s 后 dump =="; v5_nodes "$(v5_dump conn-after)" "10.0.2.2"
  adb shell input keyevent 4; sleep 1           # 返回（conn 是 push 路由）
}

# 审批页：配对码输入框焦点 5s 保持（页面每 1.5s 轮询 notify；未配对时无 client 但 UI 重建路径一致）
v5_smoke_approval() {
  adb shell input tap 116 265; sleep 1.2
  v5_tap_text "通知审批" || return 1
  sleep 2
  v5_tap_text "6 位配对码" || return 1
  adb shell input text "123456"
  sleep 1
  v5_shot "v5-03-approval-typed"
  echo "== 输入后立即 dump =="; v5_nodes "$(v5_dump appr-before)" "123456"
  echo "== 等 5s（若已配对则 1.5s 轮询 notify 持续重建）=="; sleep 5
  v5_shot "v5-04-approval-after-5s"
  echo "== 5s 后 dump =="; v5_nodes "$(v5_dump appr-after)" "123456"
}

v5_home_shot() {
  adb shell am force-stop "$PKG"; sleep 1
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1; sleep 5
  v5_shot "v5-05-home-version"
  v5_dump home >/dev/null
  v5_nodes "$EVID_DIR/v5-ui-home.xml" "0.3.0-20261129v5"
}

v5_collect() {
  adb logcat -d > "$EVID_DIR/v5-window-logcat.txt" 2>&1 || true
  adb logcat -d -s flutter > "$EVID_DIR/v5-window-flutter.txt" 2>&1 || true
  echo "logcat: $EVID_DIR/v5-window-flutter.txt ($(wc -l < "$EVID_DIR/v5-window-flutter.txt") lines)"
}

v5_release() {
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb logcat -c 2>/dev/null || true
  echo "released: Flutter force-stopped"
}
