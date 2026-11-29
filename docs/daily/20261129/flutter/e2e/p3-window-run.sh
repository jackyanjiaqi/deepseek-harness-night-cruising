#!/usr/bin/env bash
# P3 手机端（phone-approval）模拟器窗口 E2E 执行器 —— flutter-p1 / task-24
#
# 用法（在仓库根目录，窗口开始后）：
#   source docs/daily/20261129/flutter/e2e/p3-window-run.sh
#   p3_prepare                 # force-stop tauri/flutter + 安装 P3 APK + 通知权限 allow + 清 logcat
#   p3_launch                  # 启动 App（首次启动系统通知权限弹窗交给 UI 阶段截图）
#   p3_bridge_pairing_code     # 从真实 dsh owner bridge 取 6 位配对码
#   p3_pair_ui                 # 通过 UI 填 phone channel 地址 + 配对码并配对（uiautomator 驱动）
#   p3_inject                  # owner 注入 synthetic pending（真实插件验收通道）
#   p3_notify_state            # dumpsys notification 检查通知是否出现（标题/正文）
#   p3_page_dump               # dump 审批页语义树（找按钮坐标/断言）
#   p3_decide_allow            # 点「允许一次（allowed-once）」→ 确认
#   p3_result                  # owner 查 acceptance/result（outcome/decidedBy/audit）
#   p3_ack_check               # dumpsys 确认通知已撤销
#   p3_deny_phase2             # 权限拒绝阶段二：appops ignore + 重启 → 通知不出现但审批页可作答
#   p3_shot name               # 截图
#   p3_release                 # force-stop 自身 + 清 logcat（释放窗口前）
set -uo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
cd "$APP_DIR" || exit 1
# shellcheck source=/dev/null
source "$APP_DIR/.toolchain/env.sh"

PKG="com.nightcruising.flutter"
APK="$APP_DIR/apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v3.apk"
SHOT_DIR="$APP_DIR/docs/daily/20261129/flutter/screenshots"
EVID_DIR="$APP_DIR/docs/daily/20261129/flutter/evidence"
LOG_DIR="$APP_DIR/docs/daily/20261129/flutter/logs"
INSTANCE_ENV="$APP_DIR/.toolchain/v2-dsh-acceptance/instance.env"
mkdir -p "$SHOT_DIR" "$EVID_DIR" "$LOG_DIR"
P3_RELAY_ID=""
P3_OWNER_COOKIE=""
P3_ORIGIN=""

p3_shot() {
  adb exec-out screencap -p > "$SHOT_DIR/$1.png" || return 1
  echo "shot: $SHOT_DIR/$1.png"
}

p3_prepare() {
  adb shell am force-stop com.nightcruising.tauri
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb install -r "$APK" || return 1
  # 阶段一：系统通知权限 allow（用于 heads-up 通知证据；API 33+ 用 pm grant 最可靠）
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || true
  adb shell svc power stayon true || true
  adb shell settings put system accelerometer_rotation 1 || true
  adb logcat -c || true
  adb shell dumpsys package "$PKG" | grep -A2 "POST_NOTIFICATIONS" | head -4 || true
}

p3_launch() {
  adb shell am start -n "$PKG/.MainActivity" || return 1
  sleep 6
  adb logcat -d -s flutter | grep -E "\[pa|\[native" | tail -10
}

p3_owner_cookie() {
  local url
  url="$(grep '^URL=' "$INSTANCE_ENV" | head -1 | cut -d= -f2-)"
  if [ -z "$url" ]; then echo "!! instance.env 无 URL=" >&2; return 1; fi
  P3_ORIGIN="$(printf '%s' "$url" | sed -E 's#(https?://[^/]+).*#\1#')"
  P3_OWNER_COOKIE="$(curl -s -i --max-time 5 "$url" | grep -i '^set-cookie:' | sed -E 's/^[Ss]et-[Cc]ookie: *//; s/;.*//' | tr -d '\r' | head -1)"
  if [ -z "$P3_OWNER_COOKIE" ]; then echo "!! 无法从 launch token 换 owner cookie" >&2; return 1; fi
}

p3_bridge() {
  local path="$1"
  p3_owner_cookie >/dev/null || return 1
  curl -s --max-time 5 -H "cookie: $P3_OWNER_COOKIE" "$P3_ORIGIN$path"
}

p3_bridge_pairing_code() {
  p3_bridge "/phone-approval/api/state" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print(json.dumps({'code': d.get('pairing',{}).get('code'), 'phone': d.get('phone',{}).get('listen'), 'version': d.get('version'), 'acceptance': d.get('acceptance',{})}, ensure_ascii=False))
print(d.get('pairing',{}).get('code',''))" | tail -1
}

p3_inject() {
  local relay
  p3_owner_cookie >/dev/null || return 1
  relay="$(curl -s --max-time 5 -X POST -H "cookie: $P3_OWNER_COOKIE" -H 'content-type: application/json' \
    -d "{\"tool\":\"bash\",\"call\":\"p3-flutter-e2e-$(date +%s)\",\"reason\":\"P3 Flutter 模拟器 E2E 审批注入\"}" \
    "$P3_ORIGIN/phone-approval/api/acceptance/approval" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print(d.get('relayId',''))")"
  P3_RELAY_ID="$relay"
  echo "$relay"
  p3_bridge "/phone-approval/api/state" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('pending=', [(p.get('relayId'), p.get('toolName'), p.get('synthetic')) for p in d.get('pending',[])])" || true
  adb logcat -c || true
}

p3_result() {
  p3_bridge "/phone-approval/api/acceptance/result/$P3_RELAY_ID" | tee "$EVID_DIR/p3-last-acceptance-result.json" | python3 -m json.tool 2>/dev/null | head -40
}

p3_notify_state() {
  adb shell dumpsys notification --noredact 2>/dev/null | grep -E "pkg=$PKG|android.title|android.text" | head -20
}

# uiautomator 辅助
p3_dump() { adb shell uiautomator dump "/sdcard/p3_$1.xml" >/dev/null 2>&1 || true; adb pull "/sdcard/p3_$1.xml" "$EVID_DIR/p3-ui-$1.xml" >/dev/null 2>&1 || true; echo "$EVID_DIR/p3-ui-$1.xml"; }
p3_tap_text() {
  local target="$1"
  local file
  file="$(p3_dump tap)"
  local xy
  xy="$(python3 - "$file" "$target" <<'PY'
import re, sys, xml.etree.ElementTree as ET
path, target = sys.argv[1], sys.argv[2]
try: tree = ET.parse(path)
except Exception: sys.exit(1)
best=None
for node in tree.iter('node'):
    text = node.get('text') or ''
    desc = node.get('content-desc') or ''
    if target == text or target in text or target in desc:
        m = re.match(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds',''))
        if not m: continue
        x1,y1,x2,y2 = map(int,m.groups()); area=(x2-x1)*(y2-y1)
        if best is None or area<best[0]: best=(area,(x1+x2)//2,(y1+y2)//2)
print(best[1], best[2]) if best else sys.exit(1)
PY
)" || { echo "!! 未找到可点文本：$target"; return 1; }
  echo "tap '$target' -> $xy"
  adb shell input tap $xy
  sleep 1.2
}

# 通过 UI 配对：点地址输入框 → 输入地址 → 保存 → 点配对码输入框 → 输入码 → 配对
p3_pair_ui() {
  local code base
  code="$(p3_bridge_pairing_code)"
  base="$(p3_bridge "/phone-approval/api/state" | python3 -c "
import json,sys
d=json.load(sys.stdin); listen=d.get('phone',{}).get('listen',{})
print('http://%s:%s' % (listen.get('host'), listen.get('port')))")"
  echo "pair code=$code base=$base"
  p3_tap_text "通知审批" || return 1
  sleep 1
  # 地址输入框（label 文案以实际 dump 为准；兼容两种文案）
  p3_tap_text "phone channel 地址" || p3_tap_text "http://host:47920" || true
  adb shell input keyevent 123 || true # END
  adb shell input keyevent 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 67 || true
  adb shell input text "$base"
  adb shell input keyevent 111 || true # ESC
  p3_tap_text "保存地址" || true
  sleep 1
  p3_tap_text "6 位配对码" || true
  adb shell input text "$code"
  adb shell input keyevent 111 || true
  p3_tap_text "配对" || true
  sleep 3
  adb logcat -d -s flutter | grep -E "\[pa" | tail -8
  p3_shot "p3-02-approval-paired"
}

p3_page_dump() {
  p3_dump page >/dev/null
  python3 - "$EVID_DIR/p3-ui-page.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
tree = ET.parse(sys.argv[1])
for node in tree.iter('node'):
    text = node.get('text') or ''
    desc = node.get('content-desc') or ''
    if text or desc:
        print(f"{desc or text}"[:130])
PY
}

p3_decide_allow() {
  p3_tap_text "允许一次" || return 1
  sleep 1
  p3_tap_text "允许一次" || true
  p3_tap_text "允许一次（allowed-once）" || true
  sleep 2
  adb logcat -d -s flutter | grep -E "\[pa" | tail -8
  p3_shot "p3-04-decided"
}

p3_ack_check() {
  echo "== notification after ack（应无审批通知）=="
  p3_notify_state
}

p3_deny_phase2() {
  adb shell pm revoke "$PKG" android.permission.POST_NOTIFICATIONS || true
  adb shell am force-stop "$PKG"
  adb logcat -c
  adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1
  sleep 6
  adb shell dumpsys package "$PKG" | grep -A2 "POST_NOTIFICATIONS" | head -4 || true
  adb logcat -d -s flutter | tail -12
}

p3_release() {
  adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || true
  adb shell am force-stop "$PKG" 2>/dev/null || true
  adb logcat -c 2>/dev/null || true
  echo "released: Flutter force-stopped + notification appop restored"
}
