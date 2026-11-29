#!/usr/bin/env bash
# 扫码登录（task-31）模拟器 E2E 执行器 + v5 输入框焦点冒烟
#
# 前置（Mac 侧）：mock dsh 已启动
#   node docs/daily/20261129/flutter/e2e/mock-dsh-login-server.mjs --port 19878 &
# 用法（窗口内，仓库根）：
#   source docs/daily/20261129/flutter/e2e/v6-scan-e2e.sh
#   v6_prepare               # force-stop tauri/flutter + 安装中间 APK + CAMERA/通知授权 + push QR 到相册
#   v6_mock_start            # 启动 mock dsh（19878）
#   v6_launch                # 启动 App
#   v6_scan_gallery          # 连接页 →「从相册选择」→ 系统相册选第一张 → 识别 → 确认 host → 登录
#   v6_scan_unreachable      # 负向：不可达 host QR → 识别+确认 → 中文网络错误
#   v6_focus_smoke           # v5 输入框焦点冒烟（staticPeers / 审批页配对码 5s）
#   v6_collect && v6_release
set -uo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
cd "$APP_DIR" || exit 1
# shellcheck source=/dev/null
source "$APP_DIR/.toolchain/env.sh"

PKG="com.nightcruising.flutter"
APK="${V6_APK:-$APP_DIR/apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v5-scan-dev.apk}"
SHOT_DIR="$APP_DIR/docs/daily/20261129/flutter/screenshots"
EVID_DIR="$APP_DIR/docs/daily/20261129/flutter/evidence"
E2E_DIR="$APP_DIR/docs/daily/20261129/flutter/e2e"
mkdir -p "$SHOT_DIR" "$EVID_DIR"

v6_shot() { adb exec-out screencap -p > "$SHOT_DIR/$1.png"; echo "shot: $SHOT_DIR/$1.png"; }
v6_dump() {
  adb shell uiautomator dump "/sdcard/v6_$1.xml" >/dev/null 2>&1 || true
  adb pull "/sdcard/v6_$1.xml" "$EVID_DIR/v6-ui-$1.xml" >/dev/null 2>&1 || true
  echo "$EVID_DIR/v6-ui-$1.xml"
}
v6_nodes() {
  local file="$1" pattern="${2:-}"
  python3 - "$file" "$pattern" <<'PY'
import sys, xml.etree.ElementTree as ET
tree = ET.parse(sys.argv[1]); pattern = sys.argv[2] if len(sys.argv) > 2 else ''
for node in tree.iter('node'):
    text = node.get('text') or ''; desc = node.get('content-desc') or ''
    if pattern and pattern not in text and pattern not in desc: continue
    if text or desc: print(f"text={text!r} desc={desc[:110]!r} bounds={node.get('bounds')}")
PY
}
v6_tap_text() {
  local target="$1" file xy
  file="$(v6_dump tap)"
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
  adb shell input tap $xy; sleep 1.2
}
v6_open_drawer() { adb shell input tap 116 265; sleep 1.2; }

# 找不到时先上滑一屏再找一次（连接页/设置页内容较长）
v6_tap_text_scroll() {
  v6_tap_text "$1" && return 0
  adb shell input swipe 540 1900 540 900 300; sleep 1
  v6_tap_text "$1" && return 0
  adb shell input swipe 540 1900 540 900 300; sleep 1
  v6_tap_text "$1"
}

v6_mock_start() {
  pkill -f "mock-dsh-login-server.mjs" 2>/dev/null || true
  (node "$E2E_DIR/mock-dsh-login-server.mjs" --port 19878 > /tmp/mock-dsh-login.log 2>&1 &)
  sleep 1.2
  curl -s --max-time 3 http://127.0.0.1:19878/health && echo
}

v6_prepare() {
  adb shell am force-stop com.nightcruising.tauri
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb install -r "$APK" || return 1
  adb shell pm grant "$PKG" android.permission.CAMERA || true
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || true
  adb shell svc power stayon true || true
  # 把 QR PNG push 到相册并触发媒体扫描（系统相册/照片选择器可见）
  adb push "$E2E_DIR/qr-login-local.png" /sdcard/Pictures/qr-login-local.png >/dev/null
  adb push "$E2E_DIR/qr-login-unreachable.png" /sdcard/Pictures/qr-login-unreachable.png >/dev/null
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/qr-login-local.png >/dev/null 2>&1 || true
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/qr-login-unreachable.png >/dev/null 2>&1 || true
  adb shell "ls -la /sdcard/Pictures" | tail -4
  adb logcat -c || true
}

v6_launch() {
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1
  sleep 6
  adb logcat -d -s flutter | grep -E "\[native|\[mesh|\[dsh-account" | tail -8
}

# 系统照片选择器：点第一个缩略图（不同镜像 UI 略有差异，按 dump 适配）
v6_pick_first_photo() {
  local file
  file="$(v6_dump picker)"
  local xy
  xy="$(python3 - "$file" <<'PY'
import re, sys, xml.etree.ElementTree as ET
tree = ET.parse(sys.argv[1]); best=None
for node in tree.iter('node'):
    cls = node.get('class') or ''; desc = node.get('content-desc') or ''; text=node.get('text') or ''
    if 'ImageView' in cls or 'image' in cls.lower() or '照片' in desc or 'Photo' in desc or '图片' in desc:
        m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds',''))
        if not m: continue
        x1,y1,x2,y2 = map(int,m.groups()); area=(x2-x1)*(y2-y1)
        if area < 200*200: continue  # 跳过小图标
        if best is None or area<best[0]: best=(area,(x1+x2)//2,(y1+y2)//2)
print(best[1], best[2]) if best else sys.exit(1)
PY
)" || { echo "!! 未找到照片缩略图（dump: $file）"; v6_nodes "$file" "qr" | head; return 1; }
  echo "tap photo -> $xy"
  adb shell input tap $xy
  sleep 2.5
}

# 从连接页「从相册选择」开始：相册识别 → 确认 host → 登录
v6_scan_gallery() {
  v6_open_drawer
  v6_tap_text "连接（账号/设备身份）" || return 1
  sleep 2
  v6_tap_text_scroll "从相册选择" || return 1
  sleep 2
  v6_pick_first_photo || return 1
  sleep 2
  v6_shot "v6-01-scan-confirm"
  echo "== 确认弹窗 =="; v6_nodes "$(v6_dump confirm)" "192.168"
  v6_tap_text "确认登录" || return 1
  sleep 4
  v6_shot "v6-02-login-result"
  adb logcat -d -s flutter | grep -E "\[dsh-account|\[qr-login" | tail -8
  echo "== 账号区 =="; v6_nodes "$(v6_dump account)" "扫码测试账号"
}

v6_scan_unreachable() {
  v6_open_drawer
  v6_tap_text "连接（账号/设备身份）" || return 1
  sleep 2
  v6_tap_text_scroll "从相册选择" || return 1
  sleep 2
  # 相册里第二张（unreachable）
  local file xy
  file="$(v6_dump picker2)"
  xy="$(python3 - "$file" <<'PY'
import re, sys, xml.etree.ElementTree as ET
tree = ET.parse(sys.argv[1]); items=[]
for node in tree.iter('node'):
    cls = node.get('class') or ''
    if 'ImageView' in cls:
        m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds',''))
        if not m: continue
        x1,y1,x2,y2 = map(int,m.groups()); area=(x2-x1)*(y2-y1)
        if area < 200*200: continue
        items.append((x1,y1,x2,y2,area))
items.sort(key=lambda i:(i[1],i[0]))
if not items: sys.exit(1)
x1,y1,x2,y2,area = items[1] if len(items)>1 else items[0]
print((x1+x2)//2,(y1+y2)//2)
PY
)" || { echo "!! 未找到第二张缩略图"; return 1; }
  adb shell input tap $xy; sleep 2.5
  v6_tap_text "确认登录" || return 1
  sleep 4
  v6_shot "v6-03-login-unreachable"
  adb logcat -d -s flutter | grep -E "\[dsh-account|\[qr-login" | tail -6
  v6_dump unreachable >/dev/null
  v6_nodes "$EVID_DIR/v6-ui-unreachable.xml" "无法连接" | head -3
}

# v5 输入焦点冒烟：staticPeers 输入后 5s（周期 notify）焦点/文本保持；审批页配对码同理
v6_focus_smoke() {
  adb shell am force-stop "$PKG"; sleep 1
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1; sleep 5
  v6_open_drawer
  v6_tap_text "连接（账号/设备身份）" || return 1
  sleep 2
  v6_tap_text_scroll "staticPeers" || true
  adb shell input text "10.0.2.2,192.168.1.10:47833"
  sleep 1
  v6_shot "v6-04-focus-before-5s"
  v6_dump focus-before >/dev/null
  echo "== before =="; v6_nodes "$EVID_DIR/v6-ui-focus-before.xml" "10.0.2.2"
  sleep 5
  v6_shot "v6-05-focus-after-5s"
  v6_dump focus-after >/dev/null
  echo "== after 5s =="; v6_nodes "$EVID_DIR/v6-ui-focus-after.xml" "10.0.2.2"
  adb shell input keyevent 4; sleep 1
}

v6_collect() {
  adb logcat -d > "$EVID_DIR/v6-window-logcat.txt" 2>&1 || true
  adb logcat -d -s flutter > "$EVID_DIR/v6-window-flutter.txt" 2>&1 || true
  echo "logcat: $EVID_DIR/v6-window-flutter.txt ($(wc -l < "$EVID_DIR/v6-window-flutter.txt") lines)"
}
v6_release() {
  pkill -f "mock-dsh-login-server.mjs" 2>/dev/null || true
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb logcat -c 2>/dev/null || true
  echo "released: Flutter force-stopped, mock dsh killed"
}
