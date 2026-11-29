# v13 release E2E（真实 dsh discovery + 严格 mock dsh Remote 信封登录，2026-11-29 15:02:00，emulator-5554）

APK: apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v13.apk（111,106,301 B / sha256 bf564635…c89c3）
对端 A（真实 dsh）：Mac 本机 DSH desktop account-mesh UDP 47831（tailnet 100.103.126.56，LAN 192.168.5.2，tag tjbZ-UE8r8uQAW7aIUMwjk），手机侧 tagless 发现
对端 B（登录）：e2e/mock-dsh-login-server.mjs（19878，**严格按真实 dsh gateway 校验信封**：payload 必须恰好 {args:...}，getProfile args.client 元数据，getState args:{}；旧平铺信封返回 gateway/internal 原文错误）

## B) 登录（Remote 信封修复）
1. 连接页粘贴 launch URL http://192.168.5.2:19878/?token=… → 配对登录
   logcat: [dsh-account] launch token 交换成功：origin=http://192.168.5.2:19878 status=303
   logcat: [mesh] accountTag 已同步（来自方案 E 账号）：c7go35LHN0djgphCZXhg_v
   **无** gateway/internal 信封错误；UI: 已连接 / 昵称 扫码测试账号 / userId user-scan-e2e-1
2. 证据: screenshots/v13-03-mock-login-strict-envelope.png、evidence/v13-ui-login-success.xml

## A/B) auto static peer（真实 dsh 发现）
1. 连接页保存 dsh base URL http://192.168.5.2:64701
   logcat: [mesh] auto staticPeers 由账号 baseUrl 派生：192.168.5.2:47831
   logcat: [discovery] 收到 announce，回执单播 → 192.168.5.2:47831（new=true tailnet=false）
   logcat: [mesh] 发现 peer：192.168.5.2 (4852f673-fd20-4ac1-9af2-21c5f462ada6) via lan 192.168.5.2:47831
2. 网络页「连接诊断」: UDP 端口 47831、staticPeers（手填）空、auto static peer 192.168.5.2:47831（含删除按钮）、peer/link「192.168.5.2 未连接/未认证」；重启 App 后自动重新派生+重新发现（logcat 15:00:58）；证据 screenshots/v13-02-network-auto-peer.png / evidence/v13-ui-network-after-discover.xml
3. 删除/手填不覆盖由单测覆盖（auto_static_peer_test 5/5）；真实 dsh 完整建链需账号 tag/信任（本次手机 tagless，peer 显示未连接/未认证）[H]

## 诊断前后对比（同一导出格式）
BEFORE (user v12 真机)：phase=error、error=gateway/internal Remote payload…args field、boundPort=50876、staticPeers=[]、peers=0
AFTER (v13 模拟器)：phase=ready、error=null、boundPort=47831、staticPeers=[192.168.5.2:47831]、autoStaticPeers=[192.168.5.2:47831]、manualStaticPeers=[]、udpPortFallback=false、peers=1(192.168.5.2/lan/idle)、accountTag=c7go35LHN0djgphCZXhg_v、channels lan.announces=11/replies=3、received.announce=3；全文无 token/私钥/cookie
证据: evidence/v13-before-user-diagnostics.json、evidence/v13-diagnostics-after.json

窗口已释放（force-stop 自身 + kill mock + 清 logcat）。
