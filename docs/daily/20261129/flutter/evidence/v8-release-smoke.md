# v8 release 模拟器快速回归（2026-11-29 07:36:08，emulator-5554）

APK: apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v8.apk（110,892,893 B / sha256 4a33ecce…e9268d）
安装: adb install -r → Success；dumpsys package versionName=0.3.0-20261129v8 / versionCode=26112908
对端: mock dsh（e2e/mock-dsh-login-server.mjs，http://192.168.5.2:19878，token=login-e2e-token）

1) 冷启动：screenshots/v8-release-00-home.png
2) 连接页入口：扫一扫登录 / 从相册选择 / 粘贴·剪贴板 可见 → screenshots/v8-release-01-connection-scan-entry.png
3) 相册识别 mock 登录：QR → host 确认 192.168.5.2:19878 → 登录 → logcat「launch token 交换成功 status=303」→ UI「扫码登录成功…（扫码测试账号）」→ 账号区 昵称 扫码测试账号 / userId user-scan-e2e-1
   截图 screenshots/v8-release-02-scan-login.png；dump evidence/v8-release-ui-login.xml
4) 输入焦点 5s：连接页 staticPeers 输入后 uiautomator focused=true；等 5s（MeshService 周期 notify 持续重建）后仍 focused=true 且文本 '10.0.2.2,7.7.7.7' 保留
   dump evidence/v8-release-ui-focus-before.xml / v8-release-ui-focus-after.xml；截图 screenshots/v8-release-03-focus-after-5s.png

结论：PASS（v8 release 冷启动/入口/相册扫码登录/焦点 5s）
Tailscale/VPN 提示：单测覆盖（LAN 私网 host 网络失败→追加 100.x 建议；100.x/公网/401 不追加），窗口时间紧未做模拟器负向 E2E，已在文档标注。
窗口释放：已 force-stop com.nightcruising.flutter、kill mock server、清 logcat（tauri 可立即使用模拟器）。
