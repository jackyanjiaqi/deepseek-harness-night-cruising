# 子账号网络插件

源码验收时，先在子账号后端运行 `npm run local`，再在本插件目录运行 `npm ci` 和 `npm run local`。启动器使用插件内的独立 DSH 配置，默认端口为 8790；浏览器打开终端显示的 DSH 本机启动链接即可取得本地管理会话。全新配置可在同一浏览器直接进入 [本机子账号插件](http://127.0.0.1:8790/phone-subaccount-mesh/)，也可从 DSH 设置里的「子账号网络」打开 `/phone-subaccount-mesh/`。插件管理多个独立的子账号设备会话。对方在自己的页面接受邀请后，可选在线设备、发消息、尝试 WebRTC 直连，或使用端到端加密中继。

在插件目录执行以下命令，本地打包并安装到所选 DSH 配置。无需主账号网络插件或 Tailscale。

```sh
npm ci
npm pack
dsh plugin --profile web add file:"$PWD/dsh-phone-subaccount-mesh-0.1.0-20261204.2.tgz"
```

将部署信息填入本插件的配置行，用 `dsh web --patch <配置文件>` 启动。公钥为平台提供的 Ed25519 SPKI DER，以无填充 base64url 表示。在本地验收后端目录运行 `npm run local` 后，可用以下命令取得该实例的公钥。

```sh
node -e "console.log(require('node:crypto').createPublicKey(require('node:fs').readFileSync('.local-dev/issuer.pem')).export({format:'der',type:'spki'}).toString('base64url'))"
```

```yaml
- id: phone-subaccount-mesh
  config:
    platformOrigin: http://127.0.0.1:8787
    registrationPublicKey: <平台公钥>
```

远端平台地址使用 HTTPS，反向代理须支持 `/mesh/v1` 的 WebSocket Upgrade。可通过 `iceServers` 配置 WebRTC ICE 服务器。无法直连时仍可通过平台交换端到端密文。平台能看到已认证设备、目标和时间。开发实例允许回环 HTTP。设备键和域状态按平台地址和签名公钥分别存放在本插件的 `$DSH_HOME/phone-subaccount-mesh/`，插件的私钥文件使用口令加密，操作系统密钥链尚待接入。

## 两种 DSH 宿主与可选插件

原生 DSH 和夜间巡航社区版使用同一个安装包。两者都可在设置里的「子账号网络」直接登录并管理设备，也可在当前窗口打开独立管理页。这两个入口沿用当前 DSH 的本地管理会话。源码启动器接受 `DSH_BIN` 指定宿主可执行文件。

同时启用 `dsh-account-mesh` 时，宿主已注册的主账号网络面板会出现在子账号设置页的导航中。选择这个入口仅切换 DSH 面板。两套网络各自处理登录、联系人、设备密钥和消息。主账号插件的安装顺序和有无 Tailscale 均不参与子账号授权。

`node-datachannel` 是可选依赖。任一端声明仅支持中继时，页面提供加密中继收发。早期设备未声明传输能力时，仍可手动尝试直连。直连尚未建立时，发送消息使用中继。

`npm test` 验证域、设备和传输回退。在后端目录运行以下命令可复验两种宿主。测试在指定 PostgreSQL 中创建和清理独立 schema，从打包产物安装插件，用实际进程发送消息。启用 `CHROME_BIN` 还会实际操作宿主设置和登录页。

```sh
DSH_STOCK_BIN=/path/to/stock/dsh \
DSH_COMMUNITY_BIN=/path/to/community/dsh \
CHROME_BIN='/path/to/Google Chrome' \
NC_TEST_DATABASE_URL='postgresql://user:password@localhost/test' \
node scripts/check-stock-mesh.mjs
```

有显式签发资格的房主可在插件中给指定子账号签署零元预验邀请。订单在平台结算，房主在线插件为玩家发出一次性绑定挑战；玩家的普通联系人列表和房间票权分别授权。[房主与玩家操作步骤](../../../deepseek-harness-nc-subaccount-backend/README.md)
