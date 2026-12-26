# dsh-mesh-source-codex-label-sessions

把本机 `CODEX_HOME`（默认 `~/.codex`）下 `sessions/**/rollout-*.jsonl` 的本地活跃 Codex 会话作为只读会话源暴露给 `dsh-account-mesh` 与 `dsh-phone-subaccount-mesh`。

- 会话 ID 使用 `codex:<thread-id>` 命名空间。
- 只读取本地活跃会话，不读取 `archived_sessions`、云端线程或已删除线程。
- 投影为虚拟 DSH v4 事件流，供现有 `sessions/index`、`sessions/events` 与 JLC 导出路径复用。
- 子代理线程通过 `parent_thread_id`/`thread_source: subagent` 归为子会话；fork 会话按独立会话处理。

## 配置

`codexHome` 可覆盖 Codex 用户目录；默认取 `CODEX_HOME` 环境变量或 `~/.codex`。
