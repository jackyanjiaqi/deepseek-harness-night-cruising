# 官网下载链接补 v 前缀与站点地图发布（2026-12-01）

## 现象

点击官网首页「平台下载位」与下载页的动态下载按钮，全部落到 GitHub 404。

## 原因

GitHub Release 的标签是 `v0.2.2-rc.5-20261129`（带 `v`），而站点里的下载地址按版本号拼成 `releases/download/0.2.2-rc.5-20261129/<文件>`。GitHub 按标签名解析附件路径，缺 `v` 即 404。下载页 JSON-LD 的 `sameAs` 同样指向 `releases/tag/0.2.2-rc.5-20261129`，也是 404。

## 修改

| 文件 | 变更 |
| --- | --- |
| `site/index.html` | 6 个平台下载位改为 `releases/download/v0.2.2-rc.5-20261129/<文件>` |
| `site/downloads.html` | 6 条 JSON-LD `downloadUrl` 指向 GitHub 附件；6 条 `sameAs` 改为 `releases/tag/v0.2.2-rc.5-20261129` |
| `scripts/site-release.mjs` | 新增 `releaseTag()`：从 GitHub Release API 返回的 `browser_download_url` 取真实标签名，远端查不到时回退为 `v` + 版本号；桌面文件与 APK 的 `url` 统一用该标签 |
| `scripts/site-release.test.mjs` | 期望值改为带 `v` 的标签，新增「标签保留 v 前缀」用例 |
| `docs/七牛静态站点部署手册.md` | 发布标签必须带 `v` 前缀，并说明脚本取标签的方式 |

## 发布

`npm run site:test` 8/8 通过，`npm run site:deploy` 发布网站版本 `0.2.2-rc.5-20261129-20261201-v8`。线上 `data/releases.json`、首页、下载页、`sitemap.xml`、`robots.txt`、`plugin-index.json` 与静态资源均返回 200。

站点地图内容不变（首页、下载页、插件页三条目），随本次部署重新上传：

```xml
https://deepseek-harness.partyplay.top/
https://deepseek-harness.partyplay.top/downloads.html
https://deepseek-harness.partyplay.top/plugins.html
```

## 链接检查结果

- GitHub 附件（新版本 6 个 + 历史 `v0.2.2-rc.5` 5 个）：HEAD 302 跳转到 `release-assets.githubusercontent.com`，range GET 返回 206 并取到前 1 KiB，全部通畅。
- 七牛备用下载与校验文件：新版本仅 macOS DMG 有备份副本（200）；Windows EXE、Linux DEB、AppImage 与两个 APK 的备份地址为 404，因为这些产物由其他构建机上传，未放进本机 `dist/`。历史 `v0.2.2-rc.5` 除 Windows EXE 外均有备份。
- 站点页面与元数据文件全部 200。

## 后续

若希望 Windows / Linux / Android 也具备七牛备用下载，需把对应安装包及其 `.sha256` 放进发布机 `dist/` 后再执行 `npm run site:deploy`。
