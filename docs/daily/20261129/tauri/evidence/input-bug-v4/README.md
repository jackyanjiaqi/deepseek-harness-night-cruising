# Tauri v4 输入框焦点丢失 bug：复现证据（lead 诊断）

- 报障：用户「tauri 手机端点击输入框弹出输入法，结果又缩回去了，无法测试」。
- 环境：emulator-5554（arm64-v8a/API36）、Tauri debug APK（v4 同 web 资源）、CDP 真实 touch。
- 结论：**通知审批页（approvals）周期轮询用 `box.innerHTML` 重建表单区，销毁聚焦输入框 → IME 关闭**；其他页面（settings/mesh/vault）无此问题。

## 复现（bug）
- `repro-output.json`：
  ```json
  { "page": "approvals", "selector": "#approval-url",
    "activeNow": "approval-url", "imeNow": "mInputShown=true",
    "activeLater": "", "imeLater": "mInputShown=false" }
  ```
- 截图：`bug-focused.png`（键盘弹出、地址输入框聚焦）→ `bug-after-4s.png`（4s 后键盘消失、焦点丢失）。
- 脚本：`repro-evidence.mjs`（CDP touch 聚焦 → 等 3.5s 跨轮询 → 读 activeElement/IME）。

## 对照（正常）
- `control-settings-output.json`：settings 页 `#set-base-url` 3.5s 后仍 `activeNow=set-base-url`、`imeLater=mInputShown=true`。
- 脚本：`control-settings.mjs`。

## 修复方向
- `apps/tauri/web/approvals.js`：`render()` 检测 `box.contains(document.activeElement)` 且为 INPUT/TEXTAREA 时跳过重建，`focusout` 后补渲染；新增自动化回归 `apps/tauri/scripts/input-focus-e2e.mjs`（任务 task-29）。
