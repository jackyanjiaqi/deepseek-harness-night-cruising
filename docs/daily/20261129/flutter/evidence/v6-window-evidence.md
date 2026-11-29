# 扫码登录 + v5 焦点冒烟 窗口证据（2026-11-29 06:16:16，emulator-5554）

## 扫码登录 E2E（中间包 v5-scan-dev）
1. mock dsh（e2e/mock-dsh-login-server.mjs, 19878）：相册识别 -> host 确认 192.168.5.2:19878 -> 登录
   logcat: [dsh-account] launch token 交换成功：origin=http://192.168.5.2:19878 status=303
   UI：扫码登录成功：owner 会话已保存…（扫码测试账号）；账号区 已连接 + 昵称 扫码测试账号 + userId user-scan-e2e-1
   截图: screenshots/v6-04-scan-confirm-local.png / v6-05-scan-login-success.png

2. 真实 dsh rc.19 验收实例（http://192.168.5.2:64700，token 来自 instance.env → QR PNG）
   相册识别 -> host 确认 192.168.5.2:64700 -> 登录
   logcat: launch token 交换成功：origin=http://192.168.5.2:64700 status=303（owner Cookie 建立成功）
   随后 account/getProfile 404（fake-account 桩无 Account Remote 路由）-> UI 显示「登录失败：RPC account/getProfile 失败（HTTP 404）」
   [A] owner session 建立 ✅；account.getProfile 资料 [H]（fake 桩限制，与 P0 §5.3 一致）
   截图: v6-06-scan-real-confirm.png / v6-07-scan-real-login.png

3. 负向：不可达 host QR（192.0.2.1:64700）-> 确认后 10s 连接超时 -> 中文「无法连接 dsh（网络不可达）…」
   截图: v6-03-unreachable-error.png

4. 相机入口：扫一扫登录页相机预览 + 手电筒/相册/剪贴板入口渲染（模拟器虚拟相机）
   截图: v6-08-camera-preview.png；真机相机扫码 [H]

## v5 输入框焦点冒烟（ValueKey 加固后）
1. 连接页 staticPeers：tap 聚焦 -> 输入 ',192.168.5.9' -> uiautomator: focused=true, text 保留
   等 5s（MeshService 周期 notify 持续 setState 重建）-> focused=true, text 仍含新增内容
   dumps: evidence/v6-ui-focus-before.xml / v6-ui-focus-after.xml
2. 通知审批页配对码：输入 123456 -> focused=true text='123456'；等 5s -> focused=true text='123456'
   dumps: evidence/v6-ui-approval-focus-before.xml / v6-ui-approval-focus-after.xml

## 判定
PASS：扫码登录闭环（mock dsh 全量 / 真实 rc.19 owner session 建立 / 负向网络错误 / 相机入口渲染）、v5 焦点冒烟两处 5s 保持
限：真实 rc.19 account.getProfile 404（fake-account 桩）→ 账号资料回显 [H]；真机相机扫码 [H]
