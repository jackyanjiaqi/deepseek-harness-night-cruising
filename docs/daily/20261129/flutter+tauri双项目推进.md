# flutter+tauri双项目推进

1. 解除 night-cruising-apps/scripts/link-agent-config.mjs 内 "import { root, submodulePath } from '../patches/tools/series.mjs' "此语句的依赖，能够通过 package.json."submodule-paths" 映射到目标工程从而正常执行 \[sync/clean/resync\]-agents 命令，并执行一次 `npm run sync-agents`

2. 在 night-cruising-apps/docs/daily 目录下创建软链接 20261128 链接到真实文件夹 deepseek-harness-night-cruising/docs/daily/20261128
并应用文件夹内的结论开启 apps/下两个平台的独立开发，注意两个平台的目标相似，其文档都落在外层 deepseek-harness-night-cruising/docs 内，如果遇到有各自平台差异化的实现可以在各自平台目录内创建 docs/daily/日期目录

3. 补齐其他工程配置 比如 .gitignore

4. 注意当前工程的目标是构建 deepseek-harness-night-cruising 项目在 Agent 下打造的网页产物(电台+小游戏)的消费端app(手机+desktop)，以及类似手机的远程/通知/权限/账号/身份/票据等辅助功能。tauri 的场景主要是 rust+webview;flutter 的场景主要是 dart+webview+自绘小游戏引擎，后者需要在 dsh 一侧工程化支持，且具有游戏上架属性(每一次发布自带游戏 dart 产物，游戏具有原生性) 注意flutter 小游戏的发布流程需要综合研究如何上传产物和打包下发产物。对比 webview 的玩法会更复杂。