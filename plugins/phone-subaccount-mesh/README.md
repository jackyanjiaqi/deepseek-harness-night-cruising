# 子账号互联插件

发布后可在 DSH 的 **Plugins → Add plugin** 里填入 `dsh-phone-subaccount-mesh@0.2.3-alpha.4-20261210.1` 安装，或用 `plugin_manager` 的 `install_bundle`，target 同上。请写**精确版本号**：不带版本号或写 `@latest` 会装到旧版，`^0.1.0` 这类范围也不会匹配 prerelease 版本。下面的源码验收流程用于在本地把改动装进指定配置。

源码验收时，先在子账号后端运行 `npm run local`，再在本插件目录运行 `npm ci` 和 `npm run local`。启动器使用插件内的独立 DSH 配置，默认端口为 8790；浏览器打开终端显示的 DSH 本机启动链接即可取得本地管理会话。全新配置可在同一浏览器直接进入 [本机子账号插件](http://127.0.0.1:8790/phone-subaccount-mesh/)，也可从 DSH 设置里的「子账号互联」打开 `/phone-subaccount-mesh/`。插件管理多个独立的子账号设备会话。对方在自己的页面接受邀请后，可选在线设备、发消息、尝试 WebRTC 直连，或使用端到端加密中继。

在插件目录执行以下命令，本地打包并安装到所选 DSH 配置。无需主账号互联插件或 Tailscale。

```sh
npm ci
archive=$(npm pack --silent)
dsh plugin --profile web add "file:$PWD/$archive"
```

## 记住账号与手动重连

登录时后台返回 access token、refresh token 和各自的截止时间。DSH 按站点保存 refresh token 与加密的设备签名材料，重启后自动向同一平台兑换新 access token。后台确认后显示已登录账号，组网显示「离线 · 等待手动重连」。后台拒绝会移除该账号；网络暂不可用时显示「登录待验证」，可点击「重新验证」。旧版本仅保存过 access token 的账号，升级后需重新登录一次。

退出此账号会撤销后台会话，并清除本机记忆。登录有效期由后台返回；手动连接设备网络不会延长它。

## 配置站点和证书

打开 DSH **设置 → 子账号互联**，或在 **插件 → dsh-phone-subaccount-mesh** 的详情页填写「站点与证书」。首次安装时表单为空。填写注册时用的站点地址，点击「保存站点与证书」。插件从站点自动取得并保存验证设备身份的公钥。旧版站点可展开「平台签名公钥」手动导入。自建 HTTPS 站点可另外导入其 CA 或自签的公开 TLS 证书（PEM 或 DER），公开 CA 签发的站点可留空。

首个后台保存即生效。选择「＋ 新增后台」可分别保存名称、地址、签名公钥和 TLS 证书。选择已保存的后台后点击「设为生效后台」切换，旧后台的本机子账号会退出，新后台需单独登录。切回时仍沿用原后台的设备身份。可移除备用后台。重启后沿用上次生效的后台，旧版单站点配置自动作为当前后台读取。配置保存在本插件的 `$DSH_HOME/phone-subaccount-mesh/site.json`。从未在界面保存过的部署可以继续使用启动配置中的 `platformOrigin`、`registrationPublicKey` 和可选的 `tlsCertificate`。

按「设备管理」可进入同一 DSH 面板内的登录和设备管理视图。按「返回站点与证书」或 Esc 回到配置表单。直接访问 `/phone-subaccount-mesh/` 时，页顶的「返回 DSH」可回到宿主。

远端平台地址使用 HTTPS，反向代理须支持 `/mesh/v1` 的 WebSocket Upgrade。可通过 `iceServers` 配置 WebRTC ICE 服务器。无法直连时仍可通过平台交换端到端密文。平台能看到已认证设备、目标和时间。开发实例允许回环 HTTP。设备键和域状态按平台地址和签名公钥分别存放在本插件的 `$DSH_HOME/phone-subaccount-mesh/`，插件的私钥文件使用口令加密，操作系统密钥链尚待接入。

## 两种 DSH 宿主与可选插件

原生 DSH 和夜间巡航社区版使用同一个安装包。管理页沿用当前 DSH 的本地管理会话。源码启动器接受 `DSH_BIN` 指定宿主可执行文件。

同时启用 `dsh-account-mesh` 时，宿主已注册的主账号互联面板会出现在子账号设置页的导航中。选择这个入口仅切换 DSH 面板。两套网络各自处理登录、联系人、设备密钥和消息。主账号插件的安装顺序和有无 Tailscale 均不参与子账号授权。

`node-datachannel` 是可选依赖。任一端声明仅支持中继时，页面提供加密中继收发。早期设备未声明传输能力时，仍可手动尝试直连。直连尚未建立时，发送消息使用中继。

`npm test` 验证域、设备和传输回退。在后端目录运行以下命令可复验两种宿主。测试在指定 PostgreSQL 中创建和清理独立 schema，从打包产物安装插件，用实际进程发送消息。启用 `CHROME_BIN` 还会实际操作宿主设置和登录页。

```sh
DSH_STOCK_BIN=/path/to/stock/dsh \
DSH_COMMUNITY_BIN=/path/to/community/dsh \
CHROME_BIN='/path/to/Google Chrome' \
NC_TEST_DATABASE_URL='postgresql://user:password@localhost/test' \
node scripts/check-stock-mesh.mjs
```

从 DSH 侧栏打开「子账号签票」，或在子账号设置中点击「去签票」。选择签发身份，发布房间后使用本场证书和摘要，可发布到免费门票布告板、生成不公开的领取码，或给指定子账号签发定向邀请。后台迁移 017 为已有和新注册子账号默认开通门票签发权。玩家可以离线收邀请，稍后登录账号中心领取。绑定设备时，房主签发邀请的 DSH 须在线。[房主与玩家操作步骤](../../../deepseek-harness-nc-subaccount-backend/README.md)

同一后台、同一子账号的设备登录后自动发现并尝试直连。在「同账号设备」可单方面取消或恢复对指定设备的信任。其他设备的连接、账号登录和门票权限独立于这项选择。跨账号联系人继续使用邀请与接受流程。
