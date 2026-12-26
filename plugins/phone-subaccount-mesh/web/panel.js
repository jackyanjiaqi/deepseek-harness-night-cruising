export const el = id=>document.getElementById(id)
export const fields = form=>Object.fromEntries(new FormData(form))
export function feedback(id,text,error=false) {
  const output=el(id)
  output.textContent=text
  output.toggleAttribute('data-error',error)
}
export async function request(route,body,activeRevision){
  const res=await fetch('./api/'+route,{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},body:body&&JSON.stringify(route==='config'?body:{...body,activeRevision})})
  const data=await res.json()
  if(!res.ok){
    let text=messages[data.code] || data.code
    if(data.code==='enrollment-in-progress' && data.retryAt){
      const until=new Date(data.retryAt)
      if(!Number.isNaN(until.getTime()))text+='（授权到期后可重试：'+until.toLocaleString()+'）'
    }
    throw Object.assign(Error(text),{code:data.code,status:res.status})
  }
  return data
}
export const messages = {
  'manifest-exists':'项目已有脚本清单。可重新检测并导入，原文件已保留。',
  'manifest-arguments':'项目清单仅接受相对入口目录的文件参数。',
  'manifest-changed':'关联的脚本清单已变化，请重新检测。',
  'invalid-script-manifest':'脚本清单格式不符合 v1。',
  'unsupported-live-transport':'游戏使用了独立网络连接或 Worker，请改用游戏动作接口。',
  'bundle-imports-first':'检测到模块加载或样式导入，请先将依赖打包到清单文件。',
  'external-resources':'检测到外部资源，请改为本机相对路径。',
  'paste-arguments':'请选择 npm 任务，仅填写要传给应用的参数，每行一项。',
  'preview-conflict':'请先停止与游戏目录重叠的普通脚本或文档服务。',
  'local-owner-required':'请从本机 DSH 打开发布面板。',
  'select-entry':'请填写工作区的绝对路径和入口文件。',
  'engine-manifest-missing':'nc-room.cjs 同目录缺少 nc-room.json。请在游戏项目中补齐引擎清单，或点击「填入独立引擎示例」体验灯塔接力。',
  'engine-runtime-missing':'启动器缺少 vendor/engine.cjs 或 vendor/host.cjs。请用 SDK 安装器的 --engine 选项补齐运行库。',
  'engine-executable-missing':'未找到 nc-room.json 的 engine.executable 指定的程序。请检查程序是否放在项目内，路径须相对清单目录。',
  'engine-not-executable':'引擎程序没有执行权限。请检查 nc-room.json 中的 engine.executable 和文件权限。',
  'engine-asset-missing':'未找到 nc-room.json 中的游戏首页或玩家资源，请核对 page 和 resources。',
  'engine-source-missing':'未找到 nc-room.json 中的构建依赖，请核对 sources。',
  'invalid-engine-entry':'请检查 nc-room.json 中的引擎程序、参数、席位数和资源清单。服务端程序不能作为玩家资源。',
  'invalid-package':'无法解析 package.json 的 scripts。',
  'entry-not-found':'找不到入口或指定的依赖文件。',
  'entry-outside-root':'文件越界或包含符号链接。',
  'script-only':'该任务仅支持独立脚本启动，请改选可配置的服务。',
  'check-forwarding':'请核对 npm 命令并设置参数分隔符数量。',
  'port-busy':'本机端口已占用，请先停止预览服务。',
  'mapping-conflict':'固定参数与映射有冲突，请检查参数名。',
  'source-changed':'构建或配置有变化，请核对来源后重新预览。',
  'invalid-resource':'请检查游戏首页、资源清单及文件类型。',
  'resource-not-listed':'页面引用了清单以外的资源，请补充后再试。',
  'listener-unverified':'未在指定回环端口发现本次进程，或存在额外监听。已停止本次启动。',
  'unprotected-origin':'本机游戏未拒绝无凭据访问，已停止服务。',
  'process-exited':'游戏进程提前退出，请核对脚本及参数。',
  'game-path-failed':'未能读取游戏首页、资源或就绪路径。',
  'invalid-game-response':'游戏服务响应不符合启动指南中的协议。',
  'game-tls-failed':'本机服务协议或证书不匹配。',
  'room-reconnected':'房间已重连，请刷新并核对本场。',
  'room-already-registered':'房间 ID 已有活动，请恢复原活动，或为独立活动填写新的房间 ID。',
  'room-activity-review':'原活动记录有歧义，请先由平台核对。',
  'room-device-in-use':'原房主设备仍在发布或仍有有效票。请先恢复原设备，待旧活动结束后再换设备。',
  'gateway-path-required':'请为房主网关指定可执行文件的绝对路径。',
  'gateway-unavailable':'房主网关启动失败，请核对程序版本、控制面与本机网络。',
  'gateway-state-missing':'房主网关的本机身份状态缺失，无法恢复原固定地址，请恢复原网关状态目录。',
  'enrollment-in-progress':'首次入网授权已提交但尚未确认，暂不能启动网关；请等待短期授权到期后重试。',
  'room-address-changed':'房间固定地址不匹配，请恢复原网关状态，避免重新分配地址。',
  'tailnet-offline':'房间网络节点离线，请检查网关和固定地址。',
  'headscale-unavailable':'房间网络服务暂时不可用，请稍后再试。',
  'issuer-blocked':'当前账号已被平台暂停新签票，请查看信用处置记录或联系平台。',
  'invitation-rejected':'审核未通过，该邀请不能继续领取或下单，请重新发起邀请。',
  'invitation-ended':'原审核部署已失效，请重新发起邀请。',
  'invitation-reviewed':'该邀请已有审核结论，请重新发起邀请。',
  'room-state-unavailable':'缺少可验证的原牌局，需平台核对。',
  'EADDRINUSE':'登记端口正在使用，请恢复原端口或申请故障换线。',
  'room-recheck-failed':'候选线路复检失败，原登记保持有效。',
  'issuer-required':'后台已关闭这个子账号的门票签发权。',
  'own-ticket':'不能邀请当前签发账号领取自己的门票，请填写另一个子账号 ID。',
  'holder-not-found':'未找到可领票的玩家，请核对同一后台的玩家子账号 ID。',
  'expired':'场次已经结束，请调整结束时间。',
  'invalid-room-origin':'请填写完整的 HTTPS 源（含端口，不含路径），与账号后台使用不同主机名。地址须在房间证书的 SAN 中。',
  'invalid-room-certificate':'房间证书需为有效的 P-256 证书，并覆盖整段票期。',
  'room-publisher-update-required':'请重载子账号插件后重新开房。',
  'room-deployment-mismatch':'摘要与已部署房间不一致，请点击「用本场证书和摘要签票」。',
  'room-already-open':'请先关闭当前房间。',
  'invalid-grant':'请核对房间 ID、两项摘要和场次时间，结束时间须在房主账号有效期内。',
  'server-refresh-required':'后台不支持设备签名恢复登录，请更新后台。',
  'server-expiry-required':'后台未返回登录会话截止时间，请更新子账号后台。',
  'invalid-session-response':'后台返回的登录凭据无效。',
  'remembered-session-expired':'登录已失效，请重新输入账号和口令。',
  'reconnect-in-progress':'正在重连，请稍候。',
  'mesh-offline':'设备已离线，请点击重连。',
  'device-limit':'该站点使用旧版设备数量规则，请更新子账号后端。',
  'invalid-platform-origin':'请输入完整的 HTTPS 站点地址，可填写站点根地址或 /account-center/ 地址。本机回环地址也支持 HTTP。',
  'platform-key-unavailable':'站点未提供签名公钥。请确认站点地址，或展开「平台签名公钥」导入该站点提供的公钥。',
  'platform-key-changed':'该站点公布的公钥与已保存的公钥不同。请核实站点更换密钥后，手动导入新公钥。',
  'invalid-platform-key':'平台签名公钥无效。请选择 Ed25519 公钥文件或粘贴其公开内容。',
  'invalid-tls-certificate':'TLS 证书无效。可导入 PEM 或 DER 公开证书，也可粘贴 PEM 文本。',
  'tls-requires-https':'使用 TLS 证书时，站点地址须为 HTTPS。',
  'site-in-use':'请等待正在进行的登录完成。修改当前后台的地址或证书前，请先退出已登录的子账号。',
  'duplicate-profile':'这个地址和签名公钥已保存，请选择对应的后台。',
  'unknown-profile':'后台已被移除，请刷新列表。',
  'active-profile':'请先启用另一个后台，再移除此项。',
  'settings-changed':'站点配置已被其他窗口更改，请刷新后确认站点并重试。',
  'platform-tls-failed':'站点 TLS 证书校验失败，请核对地址和受信任的 TLS 证书。',
  'platform-signature-invalid':'平台签名校验失败，请核对该站点的 Ed25519 公钥。',
  'platform-unreachable':'无法连接子账号平台，请检查站点地址和网络。'
}

export function bindAction(id,event,work,refresh,currentOwner){
  el(id).addEventListener(event,async e=>{
    e.preventDefault()
    const owner=currentOwner()
    try{const result=await work();if(owner===currentOwner())feedback('result',result||'');await refresh()}
    catch(err){if(owner===currentOwner())feedback('result',err.message,true)}
  })
}

export function pollPanel(refresh){
  let polling=false
  async function poll(){
    if(polling)return
    polling=true
    try{await refresh()}catch(err){feedback('result',err.message,true)}
    finally{polling=false}
  }
  poll()
  setInterval(poll,3000)
}
