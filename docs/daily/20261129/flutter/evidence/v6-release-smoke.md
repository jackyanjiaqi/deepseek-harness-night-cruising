# v6 release 模拟器冒烟（2026-11-29 06:19:39）

APK: apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v6.apk（110,892,893 B / sha256 beb33bbb…）
安装: adb install -r → Success；versionName=0.3.0-20261129v6 / versionCode=26112906（dumpsys package 复核）

1) 冷启动：首页截图 v6-release-00-home.png；连接页入口截图 v6-release-01-connection-scan-entry.png（「扫一扫登录 / 从相册选择 / 粘贴·剪贴板」可见）
2) fake-account 降级文案（新）：启动加载已保存 owner 会话 → logcat「owner 会话已建立，但该 dsh 未提供 account/getProfile（fake-account/旧版）→ 账号资料降级显示，mesh/扫码登录仍可用」→ phase=ready 不丢会话
3) 扫码登录（相册识别 + mock dsh）：选 QR → host 确认 192.168.5.2:19878 → 登录 → logcat「launch token 交换成功 status=303」→ UI「扫码登录成功…（扫码测试账号）」+ 账号区 昵称「扫码测试账号」/userId user-scan-e2e-1（截图 v6-release-02-scan-login.png、dump v6-release-ui-login.xml）
4) 输入框焦点 5s：连接页 staticPeers 输入后 uiautomator focused=true，5s 后仍 focused=true 且文本保留（v6-release-ui-focus-before/after.xml、v6-release-03-focus-after-5s.png）

结论：PASS（v6 release 冷启动/扫码登录/入口/焦点/降级文案）
