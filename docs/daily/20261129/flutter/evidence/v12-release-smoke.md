# v12 release 模拟器冒烟（2026-11-29 09:31:29，emulator-5554，清数据后代表真机首启）

APK: apps/flutter/dist/night-cruising-flutter-0.3.0-20261129v12.apk（111,106,301 B / sha256 17cad58f…a4ec）
安装: adb install -r → Success；versionName=0.3.0-20261129v12 / versionCode=26112912（dumpsys 复核）；pm clear 后重授权限 = 首启默认状态

1) 发布默认干净（真机首启语义）：连接页 UI uiautomator 中 '10.0.2.2' 出现 **0 次**；账号区「需要配对」、baseUrl 提示「（未配置：扫码或粘贴登录后自动写入）」、staticPeers 空提示真实地址；网络页 baseUrl「（未配置，扫码/粘贴后写入）」→ 证据 screenshots/v12-release-01-connection-fresh-defaults.png、evidence/v12-ui-connection-fresh.xml
2) 网络页「连接诊断」面板可见：UDP 端口 47831、localIPs 10.0.2.15、staticPeers（空：LAN 广播发现；跨网手填 192.168.x / 100.x:47831）、发现统计（发 announce / 收 announce / 收 query / 回执 / tailnet 探测）、peer/link、最后错误、按钮「重新广播」「探测 staticPeers」；下方「诊断与日志」卡 + 导出按钮 → screenshots/v12-release-02-network-diagnostics-export.png、evidence/v12-ui-network-export.xml
3) 诊断导出成功：点击「导出诊断日志」→ UI 显示 '已导出：/storage/emulated/0/Download/NightCruising-logs/flutter-diagnostics-2026-11-29T09-30-41-402288.json'；adb pull 回读文件 → evidence/v12-diagnostics-export-sample.json（3,275 B）：schema=night-cruising/flutter-diagnostics/1、app=0.3.0-20261129v12/26112912、device(sdk=36, model=sdk_gphone64_arm64)、network(type=cellular, localIPs=[10.0.2.15], udpBoundPort)、identity(deviceId/accountTag)、mesh(staticPeers=[]、channels 收发统计、signalingEvents、peers)、account(needsPairing/baseUrl='')、approval、native(JLC 0.1.0+jlc1+ncv3)、logs(5/800)；全文 grep token=/私钥/dsh-auth=/SUPERSECRET 均不存在（脱敏生效）
4) 设置页底部「诊断与日志」卡可见（6/800 条日志 + 导出按钮）→ screenshots/v12-release-03-settings-diagnostics.png、evidence/v12-ui-settings-diagnostics.xml
5) 回归：连接页扫一扫登录/从相册选择/粘贴·剪贴板入口仍在（同页 dump）；baseUrl 输入后等 5s（MeshService 周期 notify 重建）uiautomator focused=true 且文本 '192.168.1.10:47831' 保留 → evidence/v12-ui-focus-before/after.xml、screenshots/v12-release-04-focus-after-5s.png
6) announce 回执健壮性（真机态验证）：logcat 出现「[discovery] 收到 announce，回执单播 → …（new=true tailnet=false）」→ 新 peer 的 announce 已自动回执

结论：PASS（默认无 10.0.2.2、诊断面板/导出成功且脱敏、设置页诊断卡、扫码入口与焦点不回归、announce 回执生效）；窗口已释放。
真机相机扫码/真实 dsh 真机链路 [H]（用户装 v12 复测，失败则回传导出 JSON 分析）。
