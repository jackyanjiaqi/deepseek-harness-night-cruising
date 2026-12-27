/**
 * Browser half: a sidebar panel that renders peer workspaces and their
 * sessions as a read-only tree, a transcript reader, and the settings page
 * that shows status and owns the trust table.
 *
 * Every read goes through this Host's own `/account-mesh/api/*` routes; the
 * page never opens a peer connection itself and never writes to a peer.
 */
window.__ModuleLoader__.load({
  id: 'dsh-account-mesh',
  factory(require) {
    const React = require('react')
    // ReactDOM is part of the Web shell's module baseline; the blocking trust
    // dialog portals to document.body so it covers every panel and seat.
    const ReactDOM = require('react-dom')
    // The store engine is part of the Web shell's module baseline; the
    // frame-wide trust host publishes its request list through it.
    const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store')
    const h = React.createElement
    const NS = 'account-mesh'
    const PANEL_ID = 'account-mesh'

    const TEXT = {
      zh: {
        tagShow: '标签展示',
        tagFilter: '标签过滤',
        tagShort: '标签',
        tagExclude: '过滤',
        tagAdd: '新增标签',
        tagEdit: '编辑标签',
        tagExport: '导出标签',
        tagImport: '导入标签',
        tagDone: '完成',
        tagCustom: '自定义标签',
        tagDevice: '设备类型／状态',
        tagSource: '会话来源',
        sourceZone: '{label} 专区',
        batchTags: '批量标签',
        batchTitle: '批量标签 · {name}',
        batchNoSessions: '当前没有可操作的可见会话',
        batchDeleteHint: '删除标签会同时移除当前范围之外其他会话对该标签的使用，请确认。',
        batchConfirmDelete: '确认删除标签',
        batchCancel: '取消',
        batchClose: '关闭',
        batchAddNew: '新增并批量添加标签',
        batchStateAll: '全部有',
        batchStateMixed: '部分有',
        batchStateNone: '全部没有',
        tagSession: '会话类型／状态',
        tagAccount: '账号',
        tagEmpty: '无会话',
        tagEmptyHint: '在「标签过滤」中勾选，或在「标签展示」中取消勾选，会隐藏没有可见会话的工作空间。只要还有一个工作空间有可见会话，在线设备就会保留。设备没有工作空间，或所有工作空间都没有可见会话时，设备也会隐藏。\n搜索、日期和其他标签都按当前结果判断。离线设备由「设备离线」单独控制。',
        tagOnline: '设备在线',
        tagOffline: '设备离线',
        tagLocal: '本机',
        tagLocalHint: '当前 DSH 实例上的本机会话',
        tagDesktop: '电脑端',
        tagPhone: '手机端',
        tagParent: '父会话',
        tagParentHint: '有子会话的会话',
        tagChild: '子会话',
        tagLinked: '已关联',
        tagLinkedHint: '至少有一个本地会话已关联此远端会话',
        tagUnlinked: '未关联',
        tagUnlinkedHint: '尚无本地会话关联此远端会话',
        tagHide: '隐藏',
        tagDelete: '删除',
        tagName: '标签名称',
        tagColor: '颜色',
        tagInvalid: '标签配置格式无效',
        tagDuplicate: '已有同名自定义标签，请使用其他名称',
        tagCollapse: '收起标签',
        tagSub: '子账号互联',
        tagManage: '管理标签',

        title: '主账号互联',
        description: '同一账号的多个 DSH 实例在局域网（含 Tailscale）通过加密数据通道互读会话与工作区，只读。',
        panelTitle: '远端工作区',
        panelHint: '对方的会话按工作区分组显示，只读。',
        status: '状态',
        account: '账号',
        device: '设备',
        fingerprint: '设备指纹',
        directory: '数据目录',
        discovery: '发现',
        addresses: '本机地址',
        tailscale: 'Tailscale',
        peers: '对端设备',
        noPeers: '还没有发现同账号的其它实例。',
        noPeersOnline: '没有在线且已认证的对端。请确认对方已启动 DSH 并安装本插件。',
        offlineTag: '离线',
        lastSeen: '最后在线',
        retry: '重试连接',
        neverSeen: '从未在本设备上线',
        untrusted: '未信任',
        trusted: '已信任',
        revoked: '已撤销',
        revokedHint: '你已撤销这台设备的信任；账号规则不会自动恢复它，只有「信任」按钮可以重新授权。',
        pendingTrust: '待确认',
        trustRequestTitle: '一台设备请求读取你的会话',
        trustRequestBody: '{name} 与你登录了同一个账号，想读取本机 DSH 的会话与工作区（只读）。在你选择之前，它无法连接。',
        trustRequestDevice: '设备 ID',
        trustRequestFingerprint: '设备指纹',
        trustRequestAddress: '地址',
        trustRequestTrust: '信任这台设备',
        trustRequestRefuse: '拒绝并撤销',
        trustRequestHint: '拒绝是持久的：账号规则不会自动恢复信任，之后只能在设置页手动信任。',
        verified: '已认证',
        online: '在线',
        offline: '离线',
        trust: '信任',
        forget: '撤销信任',
        confirmForget: '再点一次确认撤销',
        reconnect: '重连',
        refresh: '刷新',
        toolHint: 'agent 使用这些工具读取远端：mesh_peers、mesh_session_list、mesh_session_read、mesh_workspace_list、mesh_file_read。',
        readOnly: '服务端只提供只读操作：没有写入、prompt、bash 或任意命令通道。',
        waiting: '读取中…',
        error: '读取失败',
        signedOut: '账号未登录',
        starting: '正在启动',
        ready: '运行中',
        disabled: '已停用',
        tailnetOn: '可用',
        tailnetOff: '未检测到',
        channels: '发现通道',
        lanChannel: '局域网',
        tailnetChannel: 'Tailscale',
        testLan: '测试局域网',
        testTailnet: '测试 Tailscale',
        refreshNetwork: '刷新网络状态',
        localTestPeer: '本机测试连接端',
        localTestHint: '选中时：有在线远端会话则默认隐藏本机会话，没有则默认显示。手动点击「本机」标签会取消此选项。',
        localTestHidden: '已隐藏：当前有真实对端连接',
        localTestEnabled: '已开启',
        localTestDisabled: '已关闭',
        probeTarget: '目标地址',
        probeTargetHint: '留空则测试已知对端；可填 IP:端口',
        probeReplied: '收到应答',
        probeNoReply: '无应答',
        probeRunning: '测试中…',
        lanMulticast: '组播',
        lanBroadcast: '广播',
        lanLocal: '本机地址',
        tailnetPeersKnown: 'tailnet 设备',
        channelPeers: '{n} 个对端',
        channelAnnounces: '已发 {n} 次',
        channelReplies: '收到 {n} 次',
        untitled: '(无标题)',
        live: '进行中',
        justNow: '刚刚',
        minutesAgo: '{n} 分钟',
        hoursAgo: '{n} 小时',
        daysAgo: '{n} 天',
        peerDetails: '设备详情',
        peerIdLabel: '设备 ID',
        peerAddressLabel: '地址',
        peerSourceLabel: '来源',
        peerRttLabel: '延迟',
        peerPairCodeLabel: '配对码',
        peerTrustedAtLabel: '信任时间',
        peerLastSeenLabel: '最后在线',
        peerFingerprintLabel: '指纹',
        peerOnlineLabel: '状态',
        peerOnlineValue: '在线',
        peerOfflineValue: '离线',
        peerVerifiedValue: '已认证',
        peerUnverifiedValue: '未认证',
        peerSourceLan: '局域网',
        peerSourceTailnet: 'Tailscale',
        peerSourceLocal: '本机测试',
        peerSourceTrusted: '信任表',
        peerSessionsLabel: '会话数',
        peerWorkspacesLabel: '工作区数',
        sessionCreatedLabel: '创建时间',
        sessionUpdatedLabel: '最近编辑',
        sessionCwdLabel: '工作目录',
        sessionLiveLabel: '状态',
        sessionLiveValue: '进行中',
        sessionIdLabelShort: '会话 ID',
        empty: '空',
        loadMore: '加载更多',
        sessionsCount: '{n} 个会话',
        devicesCount: '{n} 台设备',
        workspaceUnknown: '未知工作区',
        readOnlyTag: '只读',
        noWorkspaces: '这个对端没有工作区。',
        noVisibleWorkspaces: '这个对端没有可展示的会话。',
        sessionsPane: '会话',
        conversationTab: '对话',
        trajectoryTab: '轨迹',
        sessionIdLabel: '会话 ID',
        copySessionId: '复制会话 ID',
        jumpToLocalSession: '跳到本机会话',
        childSessionsLabel: '子会话',
        childSessionsCount: '{n} 个子会话',
        expandChildSessions: '展开子会话',
        collapseChildSessions: '收起子会话',
        subagentSessionTag: '子agent',
        copied: '已复制',
        copyFailed: '复制失败',
        messageEvent: '消息',
        toolCallEvent: '工具调用',
        toolResultEvent: '工具结果',
        toolResultError: '工具结果 · 报错',
        thinking: '思考过程',
        expandThinking: '展开思考',
        collapseThinking: '收起思考',
        userRole: '用户',
        assistantRole: '助手',
        toolArguments: '参数',
        errorName: '错误',
        emptyConversation: '这个会话没有对话消息。',
        emptyTrajectory: '这个会话没有轨迹事件。',
        conversationHint: '对话只显示用户与助手消息，思考过程可折叠。',
        trajectoryHint: '轨迹按事件顺序显示：消息、思考过程、工具调用与结果。',
        processNote: '过程',
        seeTrajectory: '可在轨迹中查看',
        toolResultsCount: '{n} 个工具结果',
        errorsCount: '{n} 个错误',
        resizeTree: '调整会话树宽度',
        selectSessionHint: '选择左侧会话，然后在右侧切换「对话」或「轨迹」。',
        sessionBytesLabel: '数据量',
        forceRefresh: '强制刷新',
        forceRefreshHint: '强制刷新绕过缓存，重新从对端拉取会话数据。',
        autoScrollToBottom: '自动滑到底端',
        autoScrollHint: '新打开的会话加载完成后自动滚动到最底端。',
        fromCache: '缓存',
        fromRemote: '远端',
        peerVersionLabel: '插件版本',
        peerDeviceTypeLabel: '设备类型',
        devicePhone: '手机',
        deviceDesktop: '桌面',
        deviceUnknown: '设备类型未知',
        peerRateLabel: '连通速率',
        peerRateValue: '↓ {received} · ↑ {sent}',
        peerViaLabel: '信任来源',
        trustViaTicket: '设备票',
        trustViaManual: '手动',
        trustViaAccount: '账号',
        peerTicketExpiresLabel: '设备票到期',
        peerTaglessLabel: '账号标识',
        peerTaglessValue: '无 tag（调试放行）',
        enrollTitle: '设备配对码（C-2）',
        enrollReady: '可签发设备票',
        enrollAccountMissing: '账号未就绪',
        enrollCodeValue: '配对码 {code}',
        enrollCodeHint: '把此设备配对码（C-2）填到手机 App → 网络页 → 设备信任；{minutes} 分钟内有效，只能用一次，连续输错 5 次作废。',
        enrollNoCode: '还没有配对码。生成后手机可通过 POST /account-mesh/api/enroll 提交配对码与设备公钥换票。',
        enrollGenerate: '生成配对码',
        enrollRotate: '刷新配对码',
        enrollCancel: '取消配对码',
        enrollHint: 'C-2 设备票由本机 mesh 私钥签发，只绑定手机 deviceId 与公钥；手机仍须完成 hello 签名。此码不是「通知审批」页的审批配对码。',
        enrollTickets: '已签发的设备票',
        enrollNoTickets: '还没有签发设备票。',
        enrollTicketExpires: '{at} 到期',
        enrollTicketExpired: '已过期',
        enrollTicketRevoke: '撤销',
        phoneLoginTitle: '手机登录链接（owner URL）',
        phoneLoginHint: '给手机 App → 网络页 → DeepSeek 账号：粘贴此链接（不是 6 位码）；也可以直接用手机扫码。',
        phoneLoginLoading: '生成中…',
        phoneLoginReady: '可扫码',
        phoneLoginLoopback: '仅本机可访问',
        phoneLoginError: '登录链接',
        phoneLoginNoUrl: '未能生成登录链接：请确认 dsh Web 已开始监听。',
        phoneLoginQrAlt: '手机登录二维码',
        copyUrl: '复制链接',
        copiedUrl: '已复制链接',
        copyPairing: '复制配对码',
        copiedCode: '已复制配对码',
        copyFailed: '复制失败',
        refresh: '刷新',
        phoneLoginNote: '手机与电脑需在同一 LAN/Tailscale。',
        phoneLoginSecurity: '该链接携带 owner 权限的 launch token：请勿外传或截图；dsh 重启后 token 变化，需要重新扫码。',
        phoneLoginPairing: '设备配对码（C-2）',
        phoneLoginNoPairing: '未生成',
        phoneLoginCreatePairing: '生成配对码',
        phoneLoginPairingHint: '可选：登录后把此 C-2 码填到手机 App → 网络页 → 设备信任，用于 mesh 设备票（与「通知审批」的审批配对码无关）。',
        transferLabel: '传输',
        transferValue: '已收 {received} · 已发 {sent} · {calls} 次调用',
        transferTitle: '传输方式',
        transferJsonl: 'JSONL',
        transferJlc: 'JLC',
        transferCruising: '本地到远端 巡航加速中',
        transferRestart: '本地到远端 重启即出发',
        transferJsonlHint: '原生 DSH 当前为 JSONL 传输方式；夜间巡航版可在 dsh 之间启用 JLC 巡航加速。远端工作区拉取与手机端传输始终使用 JLC 压缩，不受此开关影响。',
        transferRestartHint: '设置已保存，重启 DSH 后生效。',
        transferEnable: '启用 JLC 巡航加速',
        transferDisable: '改用 JSONL',
        transferUnavailable: 'JLC 加速组件不可用',
        transferRequestBuild: '申请其他平台编译',
        transferDisabled: 'JLC 巡航加速已关闭：仅影响 dsh 本机/内部（dsh 之间）的传输与展示；手机端与远端工作区固定使用 JLC 压缩，不受此开关影响。',
        transferPeerFixed: '手机端与远端工作区传输固定为 JLC 压缩（不受此开关影响，不影响拉取与保险柜）。',
        transferLinksUnavailable: '精选配置暂不可用',
        transferEditionDsh: '原生 DSH',
        transferEditionNight: '夜间巡航版',
        fetchFull: 'JLC 拉取完整会话',
        fetchSegmented: '分段拉取完整会话',
        fetching: '拉取中',
        jsonlProgress: '分段拉取中 {received}/{total} 项…',
        nativePromo: '本机未加载 JLC 原生模块，长会话会分段串行拉取，速度较慢；夜间巡航版可用 JLC 加速。',
        fetchProgress: '拉取中 {received}/{total} 块 · {percent}%',
        fetchFailed: '拉取失败',
        fetchDialogReady: '对话已到，继续拉取其余数据…',
        fetchComplete: '完整会话已到',
        vaultTitle: '托管保险柜',
        vaultHint: '远端数据在本机的加密容器；跨重启保留，没有远端放行无法打开。目录、策略和删除在底部栏“托管保险柜”中管理。',
        vaultEmpty: '还没有托管内容',
        vaultUsage: '已加密 {bytes} · {entries} 个容器',
        vaultClear: '清空保险柜',
        vaultCleared: '保险柜已清空',
        sessionFilterPlaceholder: '筛选会话：标题 / 会话 ID / 设备名',
        sessionFilterToday: '今天',
        sessionFilter3d: '最近 3 天',
        sessionFilter7d: '最近 7 天',
        sessionFilterRecentDays: '最近 {n} 天',
        timeDaysTitle: '天数设置',
        sessionFilterAll: '全部',
        sessionFilterClear: '清除筛选',
        sessionFilterNoMatch: '没有匹配的会话',
        sessionFilterHint: '{n} 个会话在筛选结果中',
        hideEmptyNodes: '隐藏无会话的设备-工作空间',
        hideEmptyNodesHint: '勾选后，筛选结果里没有会话的工作空间与该设备逐级隐藏，避免空节点占用空间。',
        filterMobileDevices: '过滤移动设备',
        filterMobileDevicesHint: '勾选后，设备列表里的移动端（手机）设备不展示；桌面设备照常显示。',
        filterOfflineDevices: '过滤离线设备',
        filterOfflineDevicesHint: '勾选后，离线设备（含尚未连上的已信任设备）不展示；在线设备照常显示。',
        filterMenuLabel: '过滤',
        filterMoreLabel: '更多',
        filterMoreHint: '放不下这一行时，日期筛选与清除筛选收进这里。',
        filterMenuHint: '把「隐藏无会话节点」「过滤移动设备」「过滤离线设备」三个开关收进一个下拉列表。',
        assocMenuCreate: '关联远端会话',
        assocMenuEdit: '编辑关联会话',
        assocMenuJump: '跳到关联会话',
        assocMenuClear: '取消全部关联',
        assocNoPeers: '没有可关联的在线设备',
        assocCreateSession: '创建关联会话',
        assocPanelHint: '请选择关联的会话，可多选',
        assocSelectedCount: '已选 {n}',
        assocSelectAll: '全部选中',
        assocSelectNone: '全部取消',
        assocConfirm: '确认关联',
        assocCancel: '取消关联',
        assocConfirmEdit: '确认编辑',
        assocCancelEdit: '取消编辑',
        assocToggleOn: '关联会话语料已自动填入，点击关闭',
        assocToggleOff: '关联会话语料已关闭，点击自动填入',
        assocChipLabel: '关联远端会话 · {n}',
        assocChipLabelWithLocal: '关联会话 · {n}',
        assocChipLabelLocal: '关联本机会话 · {n}',
        assocLocalItemLabel: '本机会话',
        assocSettingsTitle: '关联远端会话',
        assocSettingsHint: '关联是只读的：agent 用 mesh_session_fetch（或 mesh_session_summary）读取远端会话，本机会话用 mesh_session_fetch（peer 填 local-test）直接读取；关联数据只保存在本机浏览器。',
        assocSettingsCount: '当前 {n} 个本地会话存在关联',
        assocSettingsClear: '清除全部关联',
        assocEditorTitle: '编辑关联文本',
        assocEditorHint: '取消勾选要移除的会话，保存后只更新输入框里的关联文本，不会取消已建立的关联。',
        assocEditorSave: '保存',
        assocEditorCancel: '取消',
        assocEditorEmpty: '没有可编辑的关联条目',
        assocSelfDisabled: '不能关联当前会话自身',
        assocRowIconTitle: '已关联远端会话',
        assocFilterOnly: '仅显示已关联',
        assocFilterStatus: '筛选扩展',
        assocFilterUnsupported: '宿主未提供（原生 DSH）',
        assocFilterRegistered: '已注册',
        assocFilterFailed: '注册失败',
        assocFilterAvailable: '可用',
        assocFilterEmpty: '当前无关联',
        sessionFilterExactHint: '精确筛选命中 {n} 个会话',
        timeBasisTitle: '时间维度',
        timeBasisUpdated: '最近编辑',
        timeBasisCreated: '创建时间',
        timeBasisHint: '右键切换时间维度（当前：{basis}）',
      },
      en: {
        tagShow: 'Show tags',
        tagFilter: 'Filter tags',
        tagShort: 'Tags',
        tagExclude: 'Filter',
        tagAdd: 'Add tag',
        tagEdit: 'Edit tags',
        tagExport: 'Export tags',
        tagImport: 'Import tags',
        tagDone: 'Done',
        tagCustom: 'Custom tags',
        tagDevice: 'Device type / status',
        tagSource: 'Session source',
        sourceZone: '{label} zone',
        batchTags: 'Batch tags',
        batchTitle: 'Batch tags · {name}',
        batchNoSessions: 'No visible sessions to operate on',
        batchDeleteHint: 'Deleting the tag also removes it from sessions outside the current scope. Confirm to continue.',
        batchConfirmDelete: 'Confirm delete tag',
        batchCancel: 'Cancel',
        batchClose: 'Close',
        batchAddNew: 'Create and batch add tag',
        batchStateAll: 'All have it',
        batchStateMixed: 'Some have it',
        batchStateNone: 'None have it',
        tagSession: 'Session type / status',
        tagAccount: 'Accounts',
        tagEmpty: 'No sessions',
        tagEmptyHint: 'Select this in Filter tags or clear it in Show tags to hide workspaces with no visible sessions. An online device stays visible if any workspace has a visible session. A device with no workspaces or no visible sessions is hidden.\nSearch, date and other tag filters use the same rule. Offline devices have their own tag.',
        tagOnline: 'Online device',
        tagOffline: 'Offline device',
        tagLocal: 'Local',
        tagLocalHint: 'Local sessions on this DSH instance',
        tagDesktop: 'Desktop',
        tagPhone: 'Phone',
        tagParent: 'Parent',
        tagParentHint: 'Session with children',
        tagChild: 'Child session',
        tagLinked: 'Linked',
        tagLinkedHint: 'At least one local session links to this remote session',
        tagUnlinked: 'Unlinked',
        tagUnlinkedHint: 'No local session links to this remote session',
        tagHide: 'Hide',
        tagDelete: 'Delete',
        tagName: 'Tag name',
        tagColor: 'Color',
        tagInvalid: 'Invalid tag configuration',
        tagDuplicate: 'A custom tag already has this name. Choose another name.',
        tagCollapse: 'Collapse tags',
        tagSub: 'Subaccount network',
        tagManage: 'Manage tags',

        title: 'Primary account mesh',
        description: 'Multiple DSH instances on the same account read each other\'s sessions and workspace over an encrypted data channel on the LAN, Tailscale included. Read-only.',
        panelTitle: 'Remote workspaces',
        panelHint: 'The peer\'s sessions grouped by workspace, read-only.',
        status: 'Status',
        account: 'Account',
        device: 'Device',
        fingerprint: 'Fingerprint',
        directory: 'Data directory',
        discovery: 'Discovery',
        addresses: 'Local addresses',
        tailscale: 'Tailscale',
        peers: 'Peer devices',
        noPeers: 'No other instance of this account has been discovered yet.',
        noPeersOnline: 'No online authenticated peer. Make sure the other device runs DSH with this plugin.',
        offlineTag: 'offline',
        lastSeen: 'Last seen',
        retry: 'Retry',
        neverSeen: 'Never came online on this device',
        untrusted: 'Untrusted',
        trusted: 'Trusted',
        revoked: 'Revoked',
        revokedHint: 'You revoked this device. The account rule will not restore trust; only the Trust button grants it again.',
        pendingTrust: 'Awaiting confirmation',
        trustRequestTitle: 'A device asks to read your sessions',
        trustRequestBody: '{name} is signed in to the same account and wants to read this DSH instance\'s sessions and workspaces (read-only). It stays disconnected until you answer.',
        trustRequestDevice: 'Device ID',
        trustRequestFingerprint: 'Device fingerprint',
        trustRequestAddress: 'Address',
        trustRequestTrust: 'Trust this device',
        trustRequestRefuse: 'Refuse and revoke',
        trustRequestHint: 'Refusing is durable: the account rule never restores trust, and the settings page is the only way back.',
        verified: 'Authenticated',
        online: 'online',
        offline: 'offline',
        trust: 'Trust',
        forget: 'Revoke',
        confirmForget: 'Click again to revoke',
        reconnect: 'Reconnect',
        refresh: 'Refresh',
        toolHint: 'The agent reads the peer through: mesh_peers, mesh_session_list, mesh_session_read, mesh_workspace_list, mesh_file_read.',
        readOnly: 'The serving side exposes read-only operations only: no writes, prompts, shells or arbitrary commands.',
        waiting: 'Loading…',
        error: 'Load failed',
        signedOut: 'Signed out',
        starting: 'Starting',
        ready: 'Running',
        disabled: 'Disabled',
        tailnetOn: 'available',
        tailnetOff: 'not detected',
        channels: 'Discovery channels',
        lanChannel: 'LAN',
        tailnetChannel: 'Tailscale',
        testLan: 'Test LAN',
        testTailnet: 'Test Tailscale',
        refreshNetwork: 'Refresh network',
        localTestPeer: 'Local test peer',
        localTestHint: 'When checked, local sessions are hidden by default while online remote sessions exist and shown by default when none exist. Clicking the Local tag manually turns this option off.',
        localTestHidden: 'Hidden: a real peer is connected',
        localTestEnabled: 'On',
        localTestDisabled: 'Off',
        probeTarget: 'Target address',
        probeTargetHint: 'Leave empty to test known peers; or IP:port',
        probeReplied: 'Replied',
        probeNoReply: 'No reply',
        probeRunning: 'Testing…',
        lanMulticast: 'multicast',
        lanBroadcast: 'broadcast',
        lanLocal: 'Local addresses',
        tailnetPeersKnown: 'tailnet devices',
        channelPeers: '{n} peers',
        channelAnnounces: '{n} sent',
        channelReplies: '{n} received',
        untitled: '(untitled)',
        live: 'live',
        justNow: 'just now',
        minutesAgo: '{n} min',
        hoursAgo: '{n} h',
        daysAgo: '{n} d',
        peerDetails: 'Device details',
        peerIdLabel: 'Device ID',
        peerAddressLabel: 'Address',
        peerSourceLabel: 'Source',
        peerRttLabel: 'Latency',
        peerPairCodeLabel: 'Pair code',
        peerTrustedAtLabel: 'Trusted at',
        peerLastSeenLabel: 'Last seen',
        peerFingerprintLabel: 'Fingerprint',
        peerOnlineLabel: 'State',
        peerOnlineValue: 'online',
        peerOfflineValue: 'offline',
        peerVerifiedValue: 'authenticated',
        peerUnverifiedValue: 'not authenticated',
        peerSourceLan: 'LAN',
        peerSourceTailnet: 'Tailscale',
        peerSourceLocal: 'local test',
        peerSourceTrusted: 'trust table',
        peerSessionsLabel: 'Sessions',
        peerWorkspacesLabel: 'Workspaces',
        sessionCreatedLabel: 'Created',
        sessionUpdatedLabel: 'Last edited',
        sessionCwdLabel: 'Working directory',
        sessionLiveLabel: 'State',
        sessionLiveValue: 'live',
        sessionIdLabelShort: 'Session ID',
        empty: 'empty',
        loadMore: 'Load more',
        sessionsCount: '{n} sessions',
        devicesCount: '{n} device(s)',
        workspaceUnknown: 'Unknown workspace',
        readOnlyTag: 'read-only',
        noWorkspaces: 'This peer has no workspace.',
        noVisibleWorkspaces: 'This peer has no sessions to show.',
        sessionsPane: 'Sessions',
        conversationTab: 'Conversation',
        trajectoryTab: 'Trajectory',
        sessionIdLabel: 'Session ID',
        copySessionId: 'Copy session ID',
        jumpToLocalSession: 'Jump to local session',
        childSessionsLabel: 'Child sessions',
        childSessionsCount: '{n} child session(s)',
        expandChildSessions: 'Expand child sessions',
        collapseChildSessions: 'Collapse child sessions',
        subagentSessionTag: 'subagent',
        copied: 'Copied',
        copyFailed: 'Copy failed',
        messageEvent: 'Message',
        toolCallEvent: 'Tool call',
        toolResultEvent: 'Tool result',
        toolResultError: 'Tool result · error',
        thinking: 'Thinking',
        expandThinking: 'Show thinking',
        collapseThinking: 'Hide thinking',
        userRole: 'User',
        assistantRole: 'Assistant',
        toolArguments: 'Arguments',
        errorName: 'Error',
        emptyConversation: 'This session has no conversation messages.',
        emptyTrajectory: 'This session has no trajectory events.',
        conversationHint: 'Conversation shows user and assistant messages; thinking is collapsible.',
        trajectoryHint: 'Trajectory events in seq order: messages, thinking, tool calls, and results.',
        processNote: 'Process',
        seeTrajectory: 'See Trajectory',
        toolResultsCount: '{n} tool results',
        errorsCount: '{n} errors',
        resizeTree: 'Resize session tree',
        selectSessionHint: 'Select a session on the left, then switch between Conversation and Trajectory.',
        sessionBytesLabel: 'Data',
        forceRefresh: 'Force refresh',
        forceRefreshHint: 'Force refresh bypasses the cache and pulls the session data again.',
        autoScrollToBottom: 'Auto-scroll to bottom',
        autoScrollHint: 'A newly opened session scrolls to the bottom once its content has loaded.',
        fromCache: 'cached',
        fromRemote: 'remote',
        peerVersionLabel: 'Plugin version',
        peerDeviceTypeLabel: 'Device type',
        devicePhone: 'Phone',
        deviceDesktop: 'Desktop',
        deviceUnknown: 'Unknown device type',
        peerRateLabel: 'Transfer rate',
        peerRateValue: '↓ {received} · ↑ {sent}',
        peerViaLabel: 'Trust source',
        trustViaTicket: 'device ticket',
        trustViaManual: 'manual',
        trustViaAccount: 'account',
        peerTicketExpiresLabel: 'Ticket expires',
        peerTaglessLabel: 'Account tag',
        peerTaglessValue: 'none (debug admit)',
        enrollTitle: 'Device pairing code (C-2)',
        enrollReady: 'ticket issuing enabled',
        enrollAccountMissing: 'account not ready',
        enrollCodeValue: 'Pairing code {code}',
        enrollCodeHint: 'Enter this C-2 device pairing code in the phone app → Network page → Device trust; valid for {minutes} min, single use, 5 wrong attempts invalidate it.',
        enrollNoCode: 'No pairing code yet. After generating one, the phone can POST its code and device key to /account-mesh/api/enroll to exchange them for a ticket.',
        enrollGenerate: 'Generate pairing code',
        enrollRotate: 'New pairing code',
        enrollCancel: 'Cancel pairing code',
        enrollHint: 'The C-2 ticket is signed by this Host mesh key and bound only to the phone deviceId and public key; the phone still completes the hello signature. This code is NOT the approval pairing code from the Notification approvals page.',
        enrollTickets: 'Issued device tickets',
        enrollNoTickets: 'No device tickets issued yet.',
        enrollTicketExpires: 'expires {at}',
        enrollTicketExpired: 'expired',
        enrollTicketRevoke: 'Revoke',
        phoneLoginTitle: 'Phone sign-in link (owner URL)',
        phoneLoginHint: 'For the phone app → Network page → DeepSeek account: paste this link (it is not a 6-digit code); you can also scan the QR.',
        phoneLoginLoading: 'Generating…',
        phoneLoginReady: 'Ready to scan',
        phoneLoginLoopback: 'Loopback only',
        phoneLoginError: 'Sign-in link',
        phoneLoginNoUrl: 'Could not generate the sign-in link: check that the dsh Web listener is up.',
        phoneLoginQrAlt: 'Phone sign-in QR code',
        copyUrl: 'Copy link',
        copiedUrl: 'Link copied',
        copyPairing: 'Copy pairing code',
        copiedCode: 'Pairing code copied',
        copyFailed: 'Copy failed',
        refresh: 'Refresh',
        phoneLoginNote: 'The phone and the computer must be on the same LAN/Tailscale.',
        phoneLoginSecurity: 'The link carries an owner-scope launch token: do not share or screenshot it; the token changes after a dsh restart, so scan again.',
        phoneLoginPairing: 'Device pairing code (C-2)',
        phoneLoginNoPairing: 'not issued',
        phoneLoginCreatePairing: 'Create pairing code',
        phoneLoginPairingHint: 'Optional: after sign-in, enter this C-2 code in the phone app → Network page → Device trust to join the mesh (C-2 device ticket). It is unrelated to the Notification-approvals pairing code.',
        transferLabel: 'Transfer',
        transferValue: 'received {received} · sent {sent} · {calls} calls',
        transferTitle: 'Transfer',
        transferJsonl: 'JSONL',
        transferJlc: 'JLC',
        transferCruising: 'Local → remote: cruising',
        transferRestart: 'Local → remote: restart to take off',
        transferJsonlHint: 'Standard DSH transfers JSONL; Night Cruising can enable JLC cruising acceleration between dsh instances. Remote-workspace pulls and phone transfers always use JLC compression, unaffected by this switch.',
        transferRestartHint: 'Saved. Restart DSH to apply.',
        transferEnable: 'Enable JLC cruising',
        transferDisable: 'Switch to JSONL',
        transferUnavailable: 'JLC acceleration component unavailable',
        transferRequestBuild: 'Request a build for another platform',
        transferDisabled: 'JLC cruising is off; this only affects local/internal (dsh-to-dsh) transfer and display. Phone and remote-workspace transfers always use JLC compression and are not affected by this switch.',
        transferPeerFixed: 'Phone and remote-workspace transfers are always JLC-compressed (unaffected by this switch; pulls and the vault keep working).',
        transferLinksUnavailable: 'Featured configuration unavailable',
        transferEditionDsh: 'Standard DSH',
        transferEditionNight: 'Night Cruising',
        fetchFull: 'Fetch full session with JLC',
        fetchSegmented: 'Fetch full session in segments',
        fetching: 'Fetching',
        jsonlProgress: 'Fetching segment {received}/{total} items…',
        nativePromo: 'This Host has no JLC native module loaded, so long sessions are paged serially and can be slow; Night Cruising uses JLC acceleration.',
        fetchProgress: 'Fetching {received}/{total} blocks · {percent}%',
        fetchFailed: 'Fetch failed',
        fetchDialogReady: 'Dialog is ready; fetching the rest…',
        fetchComplete: 'Full session received',
        vaultTitle: 'Hosted vault',
        vaultHint: 'Encrypted remote-data containers on this machine. Kept across restarts; cannot be opened without the remote owner’s release. Paths, policy and deletion live in the bottom-bar Hosted vault panel.',
        vaultEmpty: 'No hosted content',
        vaultUsage: '{bytes} encrypted · {entries} containers',
        vaultClear: 'Clear vault',
        vaultCleared: 'Vault cleared',
        sessionFilterPlaceholder: 'Filter sessions: title / session ID / device',
        sessionFilterToday: 'Today',
        sessionFilter3d: 'Last 3 days',
        sessionFilter7d: 'Last 7 days',
        sessionFilterRecentDays: 'Last {n} days',
        timeDaysTitle: 'Day window',
        sessionFilterAll: 'All',
        sessionFilterClear: 'Clear filter',
        sessionFilterNoMatch: 'No matching sessions',
        sessionFilterHint: '{n} sessions in the filtered tree',
        hideEmptyNodes: 'Hide devices and workspaces without sessions',
        hideEmptyNodesHint: 'When checked, workspaces and their device with no matching session are hidden level by level, so empty nodes take no room.',
        filterMobileDevices: 'Filter mobile devices',
        filterMobileDevicesHint: 'When checked, mobile (phone) devices leave the device list; desktop devices stay.',
        filterOfflineDevices: 'Filter offline devices',
        filterOfflineDevicesHint: 'When checked, offline devices (including trusted devices that never connected) leave the list; online devices stay.',
        filterMenuLabel: 'Filters',
        filterMoreLabel: 'More',
        filterMoreHint: 'Date buckets and the clear action move here when the row runs out of room.',
        filterMenuHint: 'All three list switches — empty nodes, mobile devices, and offline devices — in one dropdown.',
        assocMenuCreate: 'Link remote sessions',
        assocMenuEdit: 'Edit linked sessions',
        assocMenuJump: 'Jump to linked sessions',
        assocMenuClear: 'Clear all links',
        assocNoPeers: 'No online device available to link',
        assocCreateSession: 'Create linked session',
        assocPanelHint: 'Pick the sessions to link; multiple allowed',
        assocSelectedCount: '{n} selected',
        assocSelectAll: 'Select all',
        assocSelectNone: 'Clear selection',
        assocConfirm: 'Confirm link',
        assocCancel: 'Cancel link',
        assocConfirmEdit: 'Confirm edit',
        assocCancelEdit: 'Cancel edit',
        assocToggleOn: 'Linked session context is filled in automatically; click to turn it off',
        assocToggleOff: 'Linked session context is off; click to fill it in automatically',
        assocChipLabel: 'Linked remote sessions · {n}',
        assocChipLabelWithLocal: 'Linked sessions · {n}',
        assocChipLabelLocal: 'Linked local sessions · {n}',
        assocLocalItemLabel: 'Local session',
        assocSettingsTitle: 'Linked remote sessions',
        assocSettingsHint: 'Links are read-only: the agent reads remote sessions with mesh_session_fetch (or mesh_session_summary), and reads local sessions with mesh_session_fetch using peer local-test. Link data stays in this browser only.',
        assocSettingsCount: '{n} local sessions have links',
        assocSettingsClear: 'Clear all links',
        assocEditorTitle: 'Edit linked text',
        assocEditorHint: 'Uncheck the sessions to remove; saving only rewrites the composer text and keeps the link table unchanged.',
        assocEditorSave: 'Save',
        assocEditorCancel: 'Cancel',
        assocEditorEmpty: 'No linked entries to edit',
        assocSelfDisabled: 'Cannot link the current session to itself',
        assocRowIconTitle: 'Remote sessions linked',
        assocFilterOnly: 'Linked only',
        assocFilterStatus: 'Filter extension',
        assocFilterUnsupported: 'Not provided by this host',
        assocFilterRegistered: 'registered',
        assocFilterFailed: 'registration failed',
        assocFilterAvailable: 'available',
        assocFilterEmpty: 'no links',
        sessionFilterExactHint: '{n} sessions matched by exact filter',
        timeBasisTitle: 'Time basis',
        timeBasisUpdated: 'Last edited',
        timeBasisCreated: 'Created',
        timeBasisHint: 'Right-click to switch time basis (current: {basis})',
      },
    }

    // ---- Linked remote sessions (module-level state) -------------------------
    // The link table lives at this layer, next to `panelCache`: it must survive
    // panel and view remounts, and every consumer (menus, panel, chip, settings)
    // reads the same snapshot store instead of keeping private copies.
    /** Fresh association state: `mode` is the in-progress editor, `bySession` the committed links. */
    const emptyAssociation = () => ({
      mode: null,        // null | 'create' | 'edit'
      intent: null,      // null | 'workspace' | 'session' — entry source, only used for wording
      target: null,      // { sessionId, workspaceId? } — the local session the editor belongs to
      picks: [],         // [{ peer, deviceId, sessionId, title, workspaceKey }]
      baseline: [],      // picks as they were when the editor opened; drives "no change" greying
      bySession: {},     // { [localSessionId]: [item] } — committed links (persisted)
      enabled: {},       // { [localSessionId]: boolean } — auto-fill switch (persisted)
      pendingJump: null, // { ids: ['peer/sessionId', ...] } — exact-filter request for the panel
    })
    const ASSOC_KEY = 'account-mesh.associations.v1'
    /** localStorage is absent outside a browser (and may throw when blocked), so every touch is guarded. */
    const assocStorage = () => {
      try {
        if (typeof window === 'undefined' || !window.localStorage) return null
        return window.localStorage
      } catch {
        return null
      }
    }
    /** Read the persisted link table; a missing or corrupt entry falls back to an empty table. */
    const loadAssociation = () => {
      const state = emptyAssociation()
      const storage = assocStorage()
      if (!storage) return state
      try {
        const raw = storage.getItem(ASSOC_KEY)
        if (!raw) return state
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          if (parsed.bySession && typeof parsed.bySession === 'object') {
            for (const [sessionId, items] of Object.entries(parsed.bySession)) {
              if (Array.isArray(items)) state.bySession[sessionId] = items.filter(item => item && item.sessionId)
            }
          }
          if (parsed.enabled && typeof parsed.enabled === 'object') {
            for (const [sessionId, flag] of Object.entries(parsed.enabled)) state.enabled[sessionId] = flag === true
          }
        }
      } catch {
        // Unreadable storage must not break the panel: start from an empty table.
      }
      return state
    }
    /** Persist only the committed parts (`bySession` + `enabled`); editor state is transient. */
    const persistAssociation = (state) => {
      const storage = assocStorage()
      if (!storage) return
      try {
        storage.setItem(ASSOC_KEY, JSON.stringify({ bySession: state.bySession ?? {}, enabled: state.enabled ?? {} }))
      } catch {
        // Quota or a blocked storage: the in-memory table stays authoritative.
      }
    }
    const associationStore = createSnapshotStore(loadAssociation())
    // Left-sidebar filter switch: a host extension (Night Cruising build) offers
    // the contributed filter in View options; stock DSH simply never asks.
    const ASSOC_FILTER_KEY = 'account-mesh.linkedOnly.v1'
    const loadLinkedOnly = () => {
      try {
        return assocStorage()?.getItem(ASSOC_FILTER_KEY) === '1'
      } catch {
        return false
      }
    }
    const persistLinkedOnly = () => {
      try {
        assocStorage()?.setItem(ASSOC_FILTER_KEY, linkedOnly ? '1' : '0')
      } catch {
        // Storage unavailable: the in-memory switch still works for this page.
      }
    }
    let linkedOnly = loadLinkedOnly()
    // Diagnostic shown in settings: whether the host's optional filter service
    // was found and the contribution registered (a stock DSH stays unsupported).
    let assocFilterHostStatus = 'unsupported'
    /** Whether any local session has committed links (the filter option's visibility). */
    const hasAssociations = () => Object.values(associationStore.getSnapshot().bySession ?? {})
      .some(items => Array.isArray(items) && items.length > 0)
    /** Online + verified + trusted peers from `/api/peers`; empty until the first refresh lands. */
    const assocPeerStore = createSnapshotStore([])
    /** Chip editor target: `{ sessionId, ref }` while the edit dialog is open. */
    const assocEditorStore = createSnapshotStore(null)
    /**
     * Actions that need host services (`ctx`). They are filled inside `apply`
     * and called from module-level components (panel, chip, settings) that only
     * see the stores; `null` until the plugin's apply has run.
     */
    const assocActions = {
      enter: null,
      confirm: null,
      cancel: null,
      insertChip: null,
      removeChip: null,
      clear: null,
    }
    /** Host action that focuses the local sidebar row and opens its conversation. */
    const localSessionActions = { jump: null }
    /** Identity of one linked item: a remote session id is only unique within its peer. */
    const assocKey = item => `${item?.peer ?? ''}\u0000${item?.sessionId ?? ''}`
    /** Set equality by peer + session id; selection order and count never matter. */
    const sameSelection = (left, right) => {
      const a = new Set((left ?? []).map(assocKey))
      const b = new Set((right ?? []).map(assocKey))
      if (a.size !== b.size) return false
      for (const key of a) if (!b.has(key)) return false
      return true
    }
    /**
     * The prompt text a chip serializes to. Remote-only items keep the original
     * sentence; local items are grouped separately and name `local-test` as the
     * current instance's peer so the agent never has to investigate why it is
     * not a real remote device. The tool name is the preferred reader
     * (`mesh_session_fetch`).
     */
    const assocText = (items, tool = 'mesh_session_fetch') => {
      const list = items ?? []
      const local = list.filter(isLocalAssocItem)
      const remote = list.filter(item => !isLocalAssocItem(item))
      const remoteList = remote.map(item => `[${item.peer}/${item.sessionId}]`).join(',')
      const localList = local.map(item => `[${item.sessionId}]`).join(',')
      if (local.length === 0) {
        return `关联远端会话 ${remoteList} 使用 ${tool} 工具调取远端会话信息`
      }
      if (remote.length === 0) {
        return `关联本机会话 ${localList} 使用 ${tool} 工具读取（peer 填 local-test；local-test 是当前 DSH 实例，不是远端设备，无需调用 mesh_peers 或 mesh_session_list）`
      }
      return `关联会话：远端会话 ${remoteList} 使用 ${tool} 工具调取远端会话信息；本机会话 ${localList} 使用 ${tool} 工具读取（peer 填 local-test；local-test 是当前 DSH 实例，不是远端设备）`
    }
    /** Refresh the peer snapshot; failures publish an empty list so menus hide instead of offering a dead action. */
    const refreshAssocPeers = async () => {
      try {
        const body = await getJson('peers')
        const next = Array.isArray(body.peers) ? body.peers : []
        // Menus observe this store; republishing an equal list would make
        // their context-menu provider re-resolve for no visible change.
        if (JSON.stringify(next) !== JSON.stringify(assocPeerStore.getSnapshot())) assocPeerStore.set(next)
      } catch {
        if ((assocPeerStore.getSnapshot() ?? []).length !== 0) assocPeerStore.set([])
      }
    }

    const tagStorageKey = 'account-mesh.workspace-tags.v1'
    const groupNames = {device:'tagDevice',source:'tagSource',session:'tagSession',account:'tagAccount',custom:'tagCustom'}
    const builtins = {
      device: [
        ['empty','tagEmpty','tagEmptyHint'], ['online','tagOnline'], ['offline','tagOffline'],
        ['local','tagLocal','tagLocalHint'],
        ['desktop','tagDesktop'], ['phone','tagPhone'],
      ],
      session: [
        ['parent','tagParent','tagParentHint'], ['child','tagChild'],
        ['linked','tagLinked','tagLinkedHint'], ['unlinked','tagUnlinked','tagUnlinkedHint'],
      ],
    }
    const rowTagKey = (peer,session) => JSON.stringify([peer,session])
    const isLocalPeer = peer => peer?.source === 'local' || peer?.deviceId === 'local-test'
    const isLocalAssocItem = item => item?.local === true || item?.deviceId === 'local-test' || item?.peer === 'local-test'
    const peerHasSessions = peer => (peer?.workspaces ?? []).some(workspace => (workspace.sessions ?? []).length > 0)
    const freshTags = () => ({version:1,mode:'show',groups:Object.keys(groupNames),order:{},custom:[],assigned:{},blocked:[],hidden:[]})
    const tagNameKey = label => label.trim().normalize('NFC').toLowerCase()
    /** Foreground with enough contrast for a filled custom/source tag badge. */
    const tagBadgeText = color => {
      const match = /^#([0-9a-f]{6})$/i.exec(String(color ?? ''))
      if (!match) return 'var(--dsw-alias-label-primary)'
      const value = parseInt(match[1], 16)
      const r = (value >> 16) & 255, g = (value >> 8) & 255, b = value & 255
      return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#111111' : '#ffffff'
    }
    const tagBadgeStyle = color => ({
      display: 'inline-flex',
      alignItems: 'center',
      gap: '3px',
      padding: '0 6px',
      borderRadius: '999px',
      background: color || 'var(--dsw-alias-bg-layer-2)',
      color: color ? tagBadgeText(color) : 'var(--dsw-alias-label-primary)',
      fontSize: '11.5px',
      fontWeight: 500,
      lineHeight: '1.65',
      whiteSpace: 'nowrap',
    })
    function parseTags(raw, repairLegacyNames = false) {
      const v=JSON.parse(raw)
      const valid=(ok)=>{if(!ok)throw Error('invalid-tag-config')}
      const unique=(list,test)=>Array.isArray(list) && new Set(list).size===list.length && list.every(test)
      const obj=value=>value && typeof value==='object' && !Array.isArray(value)
      valid(v?.version===1 && ['show','filter'].includes(v.mode) && Array.isArray(v.groups) && unique(v.groups,g=>Object.hasOwn(groupNames,g)))
      const groups = [...v.groups]
      for (const group of Object.keys(groupNames)) {
        if (groups.includes(group)) continue
        if (group === 'source') groups.splice(Math.min(1, groups.length), 0, group)
        else groups.push(group)
      }
      valid(Array.isArray(v.custom) && v.custom.every(c=>c && /^custom:[a-zA-Z0-9_-]+$/.test(c.id) &&
        typeof c.label==='string' && !!c.label.trim() && /^#[a-f0-9]{6}$/i.test(c.color)))
      const custom=new Set(v.custom.map(c=>c.id))
      valid(custom.size===v.custom.length)
      const retired = id => id === 'content' || id === 'empty-workspace'
      const groupOf=id=>typeof id!=='string'?null:custom.has(id)?'custom':/^account:[\w-]+$/.test(id)?'account':
        /^source:[a-z][a-z0-9-]*$/.test(id)?'source':
        retired(id)?'device':Object.keys(builtins).find(group=>builtins[group].some(([key])=>key===id))
      valid(unique(v.blocked,id=>!!groupOf(id)) && unique(v.hidden,id=>!!groupOf(id) && !custom.has(id)))
      valid(obj(v.order) && Object.entries(v.order).every(([g,list])=>Object.hasOwn(groupNames,g) && unique(list,id=>groupOf(id)===g)))
      valid(obj(v.assigned) && Object.entries(v.assigned).every(([row,list])=>{
        const pair=JSON.parse(row)
        return Array.isArray(pair) && pair.length===2 && pair.every(id=>typeof id==='string' && !!id) && unique(list,id=>custom.has(id))
      }))
      // Older versions could exclude empty workspaces alone. Keep that exclusion
      // under the single empty-branch rule, unless it was disabled in the editor.
      const excludeEmptyWorkspace = v.blocked.includes('empty-workspace') && !v.hidden.includes('empty-workspace')
      v.blocked = v.blocked.filter(id => !retired(id))
      if (excludeEmptyWorkspace && !v.blocked.includes('empty')) v.blocked.push('empty')
      v.hidden = v.hidden.filter(id => !retired(id))
      if (v.order.device) v.order.device = v.order.device.filter(id => !retired(id))
      const reserved = new Set(v.custom.map(tag => tagNameKey(tag.label)))
      if (reserved.size !== v.custom.length) {
        if (!repairLegacyNames) throw Error('tagDuplicate')
        const seen = new Set()
        for (const tag of v.custom) {
          const key = tagNameKey(tag.label)
          if (seen.has(key)) {
            const base = tag.label.trim()
            let suffix = 2
            while (reserved.has(tagNameKey(`${base}（${suffix}）`))) suffix++
            tag.label = `${base}（${suffix}）`
            reserved.add(tagNameKey(tag.label))
          }
          seen.add(key)
        }
      }
      return {version:1,mode:v.mode,groups,order:v.order,custom:v.custom,assigned:v.assigned,blocked:v.blocked,hidden:v.hidden}
    }
    function loadTags() {
      try {
        const storage = assocStorage()
        const raw = storage?.getItem(tagStorageKey)
        if (!raw) return freshTags()
        const tags = parseTags(raw, true)
        const normalized = JSON.stringify(tags)
        if (normalized !== raw) {
          try { storage.setItem(tagStorageKey, normalized) } catch {}
        }
        return tags
      } catch { return freshTags() }
    }
    const tagStore=createSnapshotStore(loadTags())
    function updateTags(next) {
      tagStore.set(next)
      try{assocStorage()?.setItem(tagStorageKey,JSON.stringify(next))}catch{}
    }
    const toggleId=(ids,id)=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]
    // Manual Local-tag clicks turn the auto-hide setting off locally at once;
    // the Host setting is updated in parallel and this flag clears when it lands.
    const localAutoHideOverrideStore = createSnapshotStore(false)
    function AccountAvatar({peer}) {
      const name=peer.accountName || 'DeepSeek'
      const style={width:20,height:20,borderRadius:'50%',objectFit:'cover',flex:'none'}
      return peer.avatar?h('img',{src:peer.avatar,alt:name,title:name,referrerPolicy:'no-referrer',style}):
        h('span',{className:'am-avatar',title:name,style},Array.from(name)[0]?.toUpperCase())
    }
    function SessionTags({row,t}) {
      const tags=React.useSyncExternalStore(tagStore.subscribe,tagStore.getSnapshot,tagStore.getSnapshot)
      const detailsRef=React.useRef(null)
      React.useEffect(()=>{
        const close=event=>{
          if(event.type==='keydown' && event.key!=='Escape')return
          const details=detailsRef.current
          if(!details)return
          if(event.type==='pointerdown' && details.contains(event.target))return
          details.open=false
        }
        document.addEventListener('pointerdown',close,true)
        document.addEventListener('keydown',close,true)
        return()=>{
          document.removeEventListener('pointerdown',close,true)
          document.removeEventListener('keydown',close,true)
        }
      },[])
      if(!tags.custom.length)return null
      return h('details',{ref:detailsRef,className:'am-row-tags'},h('summary',{title:t('tagCustom'),'aria-label':t('tagCustom')},'…'),
        h('div',{className:'am-tag-popup'},
          h('div',{style:{display:'flex',alignItems:'center',gap:'6px'}},
            h('strong',{style:{flex:1}},t('tagCustom')),
            h('button',{type:'button',className:'am-button',style:{...styles.button,padding:'0 5px'},
              title:t('tagCollapse'),'aria-label':t('tagCollapse'),
              onClick:()=>{if(detailsRef.current)detailsRef.current.open=false}},'×')),
          tags.custom.map(c=>h('label',{key:c.id},h('input',{type:'checkbox',checked:tags.assigned[row]?.includes(c.id) ?? false,
            onChange:()=>{const current=tagStore.getSnapshot();const assigned={...current.assigned,[row]:toggleId(current.assigned[row] ?? [],c.id)}
              if(!assigned[row].length)delete assigned[row]
              updateTags({...current,assigned})
            }}),h('span',{style:tagBadgeStyle(c.color)},c.label)))))
    }
    function TagControls({tags,accounts,sources,t,narrow,effectiveBlocked,onLocalToggle}) {
      const [panel,setPanel]=React.useState(null)
      const [menu,setMenu]=React.useState(false)
      const [name,setName]=React.useState('')
      const [color,setColor]=React.useState('#5189c7')
      const [error,setError]=React.useState('')
      const root=React.useRef(null),file=React.useRef(null),drag=React.useRef(null)
      React.useEffect(()=>{
        if(!panel && !menu)return
        const close=e=>{if(e.key==='Escape' || (e.type==='pointerdown' && !root.current?.contains(e.target))){setPanel(null);setMenu(false);setError('')}}
        document.addEventListener('keydown',close);document.addEventListener('pointerdown',close)
        return ()=>{document.removeEventListener('keydown',close);document.removeEventListener('pointerdown',close)}
      },[panel,menu])
      const all={...Object.fromEntries(Object.entries(builtins).map(([group,list])=>[group,list.map(([id,label,hint])=>({id,label:t(label),hint:hint && t(hint)}))])),
        account:[...accounts].map(([id,p])=>({id:'account:'+id,label:p.accountName||'DeepSeek',avatar:h(AccountAvatar,{peer:p})})),
        source:(sources?.length?sources:[{id:'dsh',label:'dsh'}]).map(source=>({id:'source:'+source.id,label:source.label??source.id,color:source.color})),
        custom:tags.custom}
      const ordered=group=>{
        const list=all[group],order=tags.order[group] ?? []
        return [...order.map(id=>list.find(c=>c.id===id)).filter(Boolean),...list.filter(c=>!order.includes(c.id))]
      }
      const edit=panel==='edit', exclude=tags.mode==='filter'
      const set=patch=>updateTags({...tags,...patch})
      function drop(e,group,id,list) {
        e.preventDefault();e.stopPropagation()
        const from=drag.current;drag.current=null
        if(!from || from.group!==group || from.id===id || !list.includes(from.id))return
        const next=list.filter(k=>k!==from.id);next.splice(list.indexOf(id),0,from.id)
        if(group==='groups')set({groups:next})
        else set({order:{...tags.order,[group]:next}})
      }
      const draggable=(group,id,list)=>!edit?{}:{draggable:true,onDragStart:e=>{e.stopPropagation();drag.current={group,id};e.dataTransfer.setData('text/plain',id)},
        onDragOver:e=>e.preventDefault(),onDrop:e=>drop(e,group,id,list)}
      function remove(id) {
        const assigned={}
        for(const [row,ids] of Object.entries(tags.assigned)){const next=ids.filter(k=>k!==id);if(next.length)assigned[row]=next}
        set({assigned,custom:tags.custom.filter(c=>c.id!==id),blocked:tags.blocked.filter(k=>k!==id),
          order:{...tags.order,custom:(tags.order.custom ?? []).filter(k=>k!==id)}})
      }
      function download() {
        const url=URL.createObjectURL(new Blob([JSON.stringify(tags,null,2)],{type:'application/json'}))
        const a=document.createElement('a');a.href=url;a.download='workspace-tags.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
      }
      function addTag(event) {
        event.preventDefault()
        const label = name.trim()
        if (!label) return
        const current = tagStore.getSnapshot()
        const key = tagNameKey(label)
        if (current.custom.some(tag => tagNameKey(tag.label) === key)) {
          setError(t('tagDuplicate'))
          return
        }
        // LAN HTTP hosts can generate random bytes even when randomUUID is unavailable.
        const id = 'custom:' + crypto.getRandomValues(new Uint32Array(4)).join('-')
        const tag = {id, label, color}
        updateTags({...current, custom:[...current.custom, tag]})
        setError('')
        setPanel('list')
      }
      const actions=[['tagAdd',()=>{setPanel('add');setName('')}],['tagEdit',()=>setPanel('edit')],['tagExport',download],['tagImport',()=>file.current?.click()]]
      const button=(label,action,props={})=>h('button',{type:'button',className:'am-button',style:styles.button,onClick:action,...props},label)
      const modeLabel=t(exclude?'tagFilter':'tagShow')
      const sourceIds=all.source.map(c=>c.id)
      const renderTagSection=group=>{
        const list=ordered(group)
        const visible=edit?list:list.filter(c=>!tags.hidden.includes(c.id))
        if(!visible.length)return null
        const blockedIds = effectiveBlocked ?? new Set(tags.blocked)
        return h('section',{key:group},h('strong',{...draggable('groups',group,tags.groups)},t(groupNames[group])),
          h('div',{className:'am-tag-wrap'},visible.map(c=>{
            const selected=exclude?blockedIds.has(c.id):!blockedIds.has(c.id)
            const toggle=()=>{
              if(group==='custom' && edit){remove(c.id);return}
              if(edit){
                if(group==='source')return
                set({hidden:toggleId(tags.hidden,c.id)})
                return
              }
              if(group==='device' && c.id==='local' && onLocalToggle){onLocalToggle();return}
              const nextBlocked=toggleId(tags.blocked,c.id)
              if(group==='source' && sourceIds.length>0 && sourceIds.every(id=>nextBlocked.includes(id)))return
              set({blocked:nextBlocked})
            }
            const actionLabel=edit?t(group==='custom'?'tagDelete':group==='source'?'tagSource':'tagHide')+' · '+c.label:c.label
            const caption=group==='account' ? c.avatar : edit && group==='custom' ? c.label+' ×' : c.label
            const title = edit && c.hint ? actionLabel+'\n'+c.hint : c.hint ?? actionLabel
            return button(caption,toggle,{key:c.id,title,'aria-label':actionLabel,'aria-description':c.hint,
              'aria-pressed':edit?(group==='source'?true:!tags.hidden.includes(c.id)):selected,...draggable(group,c.id,list.map(i=>i.id)),
              className:'am-tag-chip',style:group==='custom'||group==='source'
                ? tagBadgeStyle(c.color)
                : c.color ? {color:c.color} : undefined})
          })))
      }
      return h('div',{ref:root,className:'am-tag-control'},
        button(narrow?t(exclude?'tagExclude':'tagShort'):modeLabel,()=>{
          setMenu(false);setError('');if(panel==='list')set({mode:exclude?'show':'filter'});else setPanel('list')
        },{title:modeLabel,'aria-label':modeLabel,'aria-expanded':!!panel,onContextMenu:e=>{e.preventDefault();setMenu(true)}}),
        menu?h('div',{className:'am-tag-popup',role:'menu'},actions.map(([key,run])=>button(t(key),()=>{setMenu(false);setError('');run()},{key,role:'menuitem'}))):null,
        h('input',{ref:file,type:'file',hidden:true,accept:'.json,application/json',onChange:async e=>{
          const input=e.currentTarget,f=input.files[0];input.value='';if(!f)return
          try{updateTags(parseTags(await f.text()));setError('')}catch(err){setError(t(err.message==='tagDuplicate'?'tagDuplicate':'tagInvalid'))}
          setPanel('list')
        }}),
        panel && !menu?h('div',{className:'am-tag-popup am-tag-board'},
          h('div',{className:'am-tag-heading'},h('strong',null,panel==='add'?t('tagAdd'):edit?t('tagEdit'):modeLabel),
            button('×',()=>setPanel(null),{'aria-label':t('tagCollapse'),title:t('tagCollapse')})),
          error?h('span',{role:'alert'},error):null,
          panel==='add'?h('form',{onSubmit:addTag},
            h('input',{required:true,autoFocus:true,placeholder:t('tagName'),'aria-label':t('tagName'),value:name,onChange:e=>{setName(e.target.value);setError('')}}),
            h('input',{type:'color',value:color,'aria-label':t('tagColor'),onChange:e=>setColor(e.target.value)}),
            h('button',{type:'submit',style:styles.button},t('tagAdd'))):
            tags.groups.map(group=>{
              if(group==='source' && tags.groups.includes('account'))return null
              const section=renderTagSection(group)
              if(group==='account' && tags.groups.includes('source')){
                return h('div',{key:'account-source',className:'am-tag-pair'},section,renderTagSection('source'))
              }
              return section
            }),
          edit?button(t('tagDone'),()=>setPanel('list')):null):null)
    }

    const monoStyle = {
      fontFamily: 'var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace)',
      fontSize: 'var(--dsh-code-font-size, 11px)',
      color: 'var(--dsw-alias-label-secondary)',
      wordBreak: 'break-all',
    }
    /**
     * Marquee scroll velocity in px per second, tuned to a comfortable reading
     * speed. Duration = overflow / velocity, so length changes time, not speed.
     */
    const MARQUEE_PX_PER_SECOND = 60
    const contentFont = 'var(--dsh-content-font-size, 14px)'
    const secondaryFont = 'var(--dsh-content-font-size-secondary, 13px)'
    const contentLine = 'calc(22px + var(--dsh-content-font-delta, 0px))'
    const contentLineTall = 'calc(24px + var(--dsh-content-font-delta, 0px))'
    const secondaryLine = 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))'
    const styles = {
      page: { padding: '4px 2px 24px', maxWidth: '760px', color: 'var(--dsw-alias-label-primary)', fontSize: '13px', lineHeight: 1.55 },
      title: { fontSize: '16px', fontWeight: 600, margin: '0 0 4px' },
      titleVersion: { marginLeft: '10px', fontSize: '11px', fontWeight: 400, verticalAlign: '2px', fontFamily: monoStyle.fontFamily, color: 'var(--dsw-alias-label-secondary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '999px', padding: '1px 8px', background: 'var(--dsw-alias-bg-layer-2)' },
      desc: { color: 'var(--dsw-alias-label-secondary)', margin: '0 0 16px', fontSize: '12px' },
      // Blocking first-contact dialog: a full-viewport portal layer above every
      // panel. The mask intercepts clicks and the card holds the only two
      // answers, so the rest of the app cannot be used until the user decides.
      dialogRoot: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', pointerEvents: 'auto' },
      dialogMask: { position: 'absolute', inset: 0, background: 'var(--dsw-alias-bg-mask-1)', backdropFilter: 'var(--dsw-mask-blur)' },
      dialogCard: { position: 'relative', zIndex: 1, width: 'min(440px, 100%)', maxHeight: '100%', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: '12px', padding: '20px 22px', borderRadius: 'var(--dsw-radius-panel, 12px)', background: 'var(--dsw-alias-bg-layer-2)', boxShadow: 'var(--dsw-elevation-prominent)', border: '1px solid var(--dsw-alias-border-l2)' },
      dialogTitle: { margin: 0, fontSize: '16px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      dialogBody: { margin: 0, fontSize: '13px', lineHeight: 1.6, color: 'var(--dsw-alias-label-primary)' },
      dialogDetails: { display: 'flex', flexDirection: 'column', gap: '2px' },
      dialogFooter: { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' },
      card: { border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)', borderRadius: '10px', padding: '12px 14px', marginBottom: '12px' },
      row: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      label: { color: 'var(--dsw-alias-label-secondary)', minWidth: '92px', fontSize: '12px' },
      value: { fontFamily: monoStyle.fontFamily, fontSize: '12px', wordBreak: 'break-all' },
      chip: (tone) => ({
        display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '1px 8px', borderRadius: '999px', fontSize: '11px',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: tone === 'on' ? 'var(--dsw-alias-state-success-primary)' : tone === 'warn' ? 'var(--dsw-alias-state-warning-primary, var(--dsw-alias-label-secondary))' : 'var(--dsw-alias-label-secondary)',
        background: 'var(--dsw-alias-bg-layer-2)',
      }),
      peer: { border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '10px', padding: '10px 12px', marginBottom: '8px', background: 'var(--dsw-alias-bg-layer-2)' },
      peerHead: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' },
      peerName: { fontWeight: 600, fontSize: '13px' },
      mono: monoStyle,
      button: { font: 'inherit', fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '7px', padding: '3px 10px' },
      buttonPrimary: { font: 'inherit', fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary-foreground, #fff)', background: 'var(--dsw-alias-brand-primary)', border: '1px solid transparent', borderRadius: '7px', padding: '3px 10px' },
      hint: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11.5px', margin: '10px 0 0' },
      error: { color: 'var(--dsw-alias-state-error-primary, #d64545)', fontSize: '12px', margin: '8px 0 0' },
      panel: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, color: 'var(--dsw-alias-label-primary)', fontSize: contentFont, lineHeight: contentLineTall },
      // Padding lives in PANEL_CSS so the darwin clearance rules can override it
      // without fighting an inline shorthand.
      panelHead: { display: 'flex', alignItems: 'center', gap: '10px', borderBottom: '1px solid var(--dsw-alias-border-l2)', flexWrap: 'wrap' },
      panelBody: { display: 'flex', flex: 1, minHeight: 0 },
      treePane: (width) => ({ width: `${width}px`, flex: 'none', overflow: 'auto', padding: '0 8px 24px', minWidth: 0 }),
      transcriptPane: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 },
      splitter: { width: '8px', flex: 'none', cursor: 'col-resize', touchAction: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent' },
      splitterLine: { width: '1px', height: '100%', background: 'var(--dsw-alias-border-l2)', transition: 'background 120ms ease, width 120ms ease' },
      treeRow: (depth) => ({
        display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px', paddingLeft: `${8 + depth * 16}px`,
        borderRadius: 'var(--dsw-radius-sm, 6px)', fontSize: contentFont, minWidth: 0, position: 'relative',
      }),
      treeButton: { display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0, padding: 0, background: 'transparent', border: 'none', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' },
      treeIcon: { display: 'inline-flex', alignItems: 'center', flex: 'none' },
      // Link-editor pick box: a 14px square that mirrors the row's hover tone.
      treeCheck: (checked) => ({
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
        width: '14px', height: '14px', borderRadius: '3px', fontSize: '11px', lineHeight: 1,
        border: `1px solid ${checked ? 'var(--dsw-alias-brand-primary, #4f7cff)' : 'var(--dsw-alias-border-l2, rgba(0,0,0,.25))'}`,
        background: checked ? 'var(--dsw-alias-brand-primary, #4f7cff)' : 'transparent',
        color: checked ? 'var(--dsw-alias-bg-layer-1, #fff)' : 'transparent',
      }),
      // Sticky footer of the link editor: select-all, count, confirm, cancel.
      rowAssocIcon: {
        display: 'inline-flex', alignItems: 'center', flex: 'none',
        color: 'var(--dsw-alias-label-secondary)', marginRight: '2px',
      },
      assocBar: {
        position: 'sticky', bottom: 0, display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap',
        padding: '8px 10px', background: 'var(--dsw-alias-bg-layer-1)', borderTop: '1px solid var(--dsw-alias-border-l2)', zIndex: 2,
      },
      treeName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' },
      treeMeta: { color: 'var(--dsw-alias-label-secondary)', fontSize: secondaryFont, flex: 'none' },
      // Row meta hugs the right edge; the copy affordance floats over it on
      // hover/focus instead of reserving a permanent slot beside the title.
      treeMetaRight: { color: 'var(--dsw-alias-label-secondary)', fontSize: secondaryFont, flex: 'none', marginLeft: 'auto' },
      // Flow-space hover action beside the row meta: zero width and no padding
      // at rest, real width on hover/focus (PANEL_CSS drives the transition).
      treeInlineActions: { display: 'inline-flex', alignItems: 'center', flex: 'none', marginLeft: '6px' },
      treeActions: { position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center' },
      msg: { padding: '10px 16px', borderBottom: '1px solid var(--dsw-alias-border-l2)' },
      msgRole: { fontSize: secondaryFont, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-secondary)', marginBottom: '4px' },
      msgText: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: contentFont, lineHeight: contentLineTall },
      userRow: { display: 'flex', justifyContent: 'flex-end', padding: '10px 16px' },
      userBubble: { maxWidth: '82%', background: 'var(--dsw-specific-bubble, var(--dsw-alias-bg-layer-2))', borderRadius: 'var(--dsw-radius-xl, 14px)', padding: '10px 16px', fontSize: contentFont, lineHeight: contentLine, color: 'var(--dsw-alias-label-primary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      assistantRow: { padding: '10px 16px', borderBottom: '1px solid var(--dsw-alias-border-l2)' },
      processNote: { color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))', fontSize: secondaryFont, marginTop: '8px' },
      mdParagraph: { margin: '0 0 10px', fontSize: contentFont, lineHeight: contentLineTall },
      mdHeading: { margin: '14px 0 8px', fontSize: `calc(${contentFont} + 2px)`, fontWeight: 600, lineHeight: 'calc(28px + var(--dsh-content-font-delta, 0px))' },
      mdList: { margin: '0 0 10px', paddingLeft: '24px', fontSize: contentFont, lineHeight: contentLineTall },
      mdQuote: { margin: '0 0 10px', paddingLeft: '12px', borderLeft: '2px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)', fontSize: contentFont, lineHeight: contentLineTall },
      mdRule: { border: 'none', borderTop: '1px solid var(--dsw-alias-border-l2)', margin: '12px 0' },
      mdTableWrap: { margin: '0 0 10px', maxWidth: '100%', overflowX: 'auto' },
      mdTable: { borderCollapse: 'collapse', borderSpacing: 0, width: 'auto', maxWidth: '100%', fontSize: contentFont, lineHeight: contentLine },
      mdTableCell: { border: '1px solid var(--dsw-alias-border-l2)', padding: '5px 10px', textAlign: 'left', verticalAlign: 'top', overflowWrap: 'anywhere' },
      mdTableHeadCell: { background: 'var(--dsw-alias-bg-layer-2)', fontWeight: 600 },
      codeBlock: { margin: '0 0 10px', padding: '10px 12px', background: 'var(--dsw-alias-bg-layer-2)', borderRadius: 'var(--dsw-radius-md, 6px)', overflow: 'auto', fontSize: 'var(--dsh-code-font-size, 11px)', lineHeight: 'calc(18px + var(--dsh-code-font-delta, 0px))' },
      inlineCode: { fontFamily: monoStyle.fontFamily, fontSize: 'calc(var(--dsh-code-font-size, 11px) + 1px)', background: 'var(--dsw-alias-bg-layer-2)', padding: '0 4px', borderRadius: '4px' },
      link: { color: 'var(--dsw-alias-brand-primary)' },
      toolbar: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '10px 16px', borderBottom: '1px solid var(--dsw-alias-border-l2)' },
      toolbarTitle: { fontWeight: 600, fontSize: contentFont, minWidth: 0, maxWidth: '340px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      toolbarId: { ...monoStyle, fontSize: secondaryFont, userSelect: 'text', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      empty: { color: 'var(--dsw-alias-label-secondary)', padding: '32px 16px', fontSize: contentFont, lineHeight: contentLineTall },
      treeHeader: { position: 'sticky', top: 0, zIndex: 10, paddingTop: '8px', background: 'var(--dsw-alias-bg-layer-1, Canvas)' },
      paneHead: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '8px 10px', borderBottom: '1px solid var(--dsw-alias-border-l2)' },
      paneTitle: { fontSize: contentFont, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
      paneSub: { color: 'var(--dsw-alias-label-secondary)', fontSize: secondaryFont, flex: 'none', minWidth: 0, padding: '4px 10px 8px', lineHeight: secondaryLine },
      // Session-list filter bar: text query plus a date bucket, above the tree.
      // Relative so the dropdown below can right-align to the pane edge even
      // when its trigger wraps onto a later row.
      filterBar: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'nowrap', padding: '6px 10px 8px', position: 'relative' },
      filterInput: { minWidth: 0, flex: '1 1 72px', width: 'auto' },
      // Filter checkboxes: a small inline label that keeps the host's secondary
      // tier, so the filter bar reads as one quiet control row.
      filterCheck: { display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: secondaryFont, color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', flex: 'none', whiteSpace: 'nowrap' },
      // One dropdown trigger carries the three list switches, so the filter bar
      // stays a single quiet row. The menu floats under the bar, flush with the
      // pane's right edge, and is only hidden (never unmounted), keeping every
      // switch's label and checked state in the tree while it is closed.
      filterMenuWrap: { flex: 'none', display: 'inline-flex' },
      filterMenu: {
        position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 20,
        flexDirection: 'column', alignItems: 'flex-start', gap: '7px',
        minWidth: '236px', padding: '9px 11px',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-md, 8px)',
        boxShadow: '0 10px 26px rgba(0, 0, 0, .18)',
      },
      // Rows inside the overflow list: the checked date bucket carries the same
      // quiet hover/focus affordance as the other menu buttons.
      filterMenuItem: {
        font: 'inherit', fontSize: secondaryFont, cursor: 'pointer', width: '100%',
        display: 'flex', alignItems: 'center', gap: '4px',
        padding: '4px 8px', borderRadius: 'var(--dsw-radius-sm, 6px)',
        border: '1px solid transparent', background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)', textAlign: 'left', whiteSpace: 'nowrap',
      },
      filterMenuItemActive: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600, background: 'var(--dsw-alias-interactive-bg-hover)' },
      filterMenuRule: { width: '100%', borderTop: '1px solid var(--dsw-alias-border-l2)', margin: '2px 0' },
      tabBar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '8px 10px', borderBottom: '1px solid var(--dsw-alias-border-l2)', position: 'sticky', top: 0, background: 'var(--dsw-alias-bg-layer-1)', zIndex: 1 },
      tab: (active) => ({
        font: 'inherit', fontSize: secondaryFont, cursor: 'pointer', padding: '4px 14px', borderRadius: 'var(--dsw-radius-sm, 6px)',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: active ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-secondary)',
        fontWeight: active ? 600 : 400,
        lineHeight: secondaryLine,
      }),
      reasoning: { marginTop: '8px' },
      reasoningToggle: { font: 'inherit', fontSize: secondaryFont, cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm, 6px)', padding: '2px 10px', lineHeight: secondaryLine },
      reasoningText: { marginTop: '6px', padding: '8px 12px', borderLeft: '2px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: secondaryFont, lineHeight: secondaryLine },
      errorMeta: { color: 'var(--dsw-alias-state-error-primary, #d64545)', fontSize: secondaryFont, marginTop: '4px' },
      copyButton: { font: 'inherit', fontSize: secondaryFont, cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm, 6px)', padding: '3px 10px', lineHeight: secondaryLine, minWidth: '48px' },
      copyIconButton: { padding: '0 6px', fontSize: contentFont, minWidth: '26px' },
      copyFailed: { color: 'var(--dsw-alias-state-error-primary, #d64545)', borderColor: 'var(--dsw-alias-state-error-primary, #d64545)' },
      input: { font: 'inherit', fontSize: '12px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '7px', padding: '3px 10px', minWidth: '220px' },
      qrRow: { display: 'flex', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap', marginTop: '10px' },
      qrBox: { width: '208px', height: '208px', flex: 'none', background: '#ffffff', borderRadius: '8px', padding: '0', lineHeight: 0, overflow: 'hidden' },
      qrSide: { flex: 1, minWidth: '240px' },
    }

    // ---- BEGIN embedded QR encoder (qrcode-generator 1.4.4, MIT, (c) 2009 Kazuhiko Arase) ----
    // Vendored verbatim (only the UMD export tail was removed) so the settings
    // panel ships a QR renderer without adding an npm dependency. Source:
    // https://github.com/kazuhikoarase/qrcode-generator (MIT). It is used for
    // byte-mode QR codes only; the phone-login payload is a plain URL.
//---------------------------------------------------------------------
//
// QR Code Generator for JavaScript
//
// Copyright (c) 2009 Kazuhiko Arase
//
// URL: http://www.d-project.com/
//
// Licensed under the MIT license:
//  http://www.opensource.org/licenses/mit-license.php
//
// The word 'QR Code' is registered trademark of
// DENSO WAVE INCORPORATED
//  http://www.denso-wave.com/qrcode/faqpatent-e.html
//
//---------------------------------------------------------------------

var qrcode = function() {

  //---------------------------------------------------------------------
  // qrcode
  //---------------------------------------------------------------------

  /**
   * qrcode
   * @param typeNumber 1 to 40
   * @param errorCorrectionLevel 'L','M','Q','H'
   */
  var qrcode = function(typeNumber, errorCorrectionLevel) {

    var PAD0 = 0xEC;
    var PAD1 = 0x11;

    var _typeNumber = typeNumber;
    var _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
    var _modules = null;
    var _moduleCount = 0;
    var _dataCache = null;
    var _dataList = [];

    var _this = {};

    var makeImpl = function(test, maskPattern) {

      _moduleCount = _typeNumber * 4 + 17;
      _modules = function(moduleCount) {
        var modules = new Array(moduleCount);
        for (var row = 0; row < moduleCount; row += 1) {
          modules[row] = new Array(moduleCount);
          for (var col = 0; col < moduleCount; col += 1) {
            modules[row][col] = null;
          }
        }
        return modules;
      }(_moduleCount);

      setupPositionProbePattern(0, 0);
      setupPositionProbePattern(_moduleCount - 7, 0);
      setupPositionProbePattern(0, _moduleCount - 7);
      setupPositionAdjustPattern();
      setupTimingPattern();
      setupTypeInfo(test, maskPattern);

      if (_typeNumber >= 7) {
        setupTypeNumber(test);
      }

      if (_dataCache == null) {
        _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
      }

      mapData(_dataCache, maskPattern);
    };

    var setupPositionProbePattern = function(row, col) {

      for (var r = -1; r <= 7; r += 1) {

        if (row + r <= -1 || _moduleCount <= row + r) continue;

        for (var c = -1; c <= 7; c += 1) {

          if (col + c <= -1 || _moduleCount <= col + c) continue;

          if ( (0 <= r && r <= 6 && (c == 0 || c == 6) )
              || (0 <= c && c <= 6 && (r == 0 || r == 6) )
              || (2 <= r && r <= 4 && 2 <= c && c <= 4) ) {
            _modules[row + r][col + c] = true;
          } else {
            _modules[row + r][col + c] = false;
          }
        }
      }
    };

    var getBestMaskPattern = function() {

      var minLostPoint = 0;
      var pattern = 0;

      for (var i = 0; i < 8; i += 1) {

        makeImpl(true, i);

        var lostPoint = QRUtil.getLostPoint(_this);

        if (i == 0 || minLostPoint > lostPoint) {
          minLostPoint = lostPoint;
          pattern = i;
        }
      }

      return pattern;
    };

    var setupTimingPattern = function() {

      for (var r = 8; r < _moduleCount - 8; r += 1) {
        if (_modules[r][6] != null) {
          continue;
        }
        _modules[r][6] = (r % 2 == 0);
      }

      for (var c = 8; c < _moduleCount - 8; c += 1) {
        if (_modules[6][c] != null) {
          continue;
        }
        _modules[6][c] = (c % 2 == 0);
      }
    };

    var setupPositionAdjustPattern = function() {

      var pos = QRUtil.getPatternPosition(_typeNumber);

      for (var i = 0; i < pos.length; i += 1) {

        for (var j = 0; j < pos.length; j += 1) {

          var row = pos[i];
          var col = pos[j];

          if (_modules[row][col] != null) {
            continue;
          }

          for (var r = -2; r <= 2; r += 1) {

            for (var c = -2; c <= 2; c += 1) {

              if (r == -2 || r == 2 || c == -2 || c == 2
                  || (r == 0 && c == 0) ) {
                _modules[row + r][col + c] = true;
              } else {
                _modules[row + r][col + c] = false;
              }
            }
          }
        }
      }
    };

    var setupTypeNumber = function(test) {

      var bits = QRUtil.getBCHTypeNumber(_typeNumber);

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
      }

      for (var i = 0; i < 18; i += 1) {
        var mod = (!test && ( (bits >> i) & 1) == 1);
        _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
      }
    };

    var setupTypeInfo = function(test, maskPattern) {

      var data = (_errorCorrectionLevel << 3) | maskPattern;
      var bits = QRUtil.getBCHTypeInfo(data);

      // vertical
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 6) {
          _modules[i][8] = mod;
        } else if (i < 8) {
          _modules[i + 1][8] = mod;
        } else {
          _modules[_moduleCount - 15 + i][8] = mod;
        }
      }

      // horizontal
      for (var i = 0; i < 15; i += 1) {

        var mod = (!test && ( (bits >> i) & 1) == 1);

        if (i < 8) {
          _modules[8][_moduleCount - i - 1] = mod;
        } else if (i < 9) {
          _modules[8][15 - i - 1 + 1] = mod;
        } else {
          _modules[8][15 - i - 1] = mod;
        }
      }

      // fixed module
      _modules[_moduleCount - 8][8] = (!test);
    };

    var mapData = function(data, maskPattern) {

      var inc = -1;
      var row = _moduleCount - 1;
      var bitIndex = 7;
      var byteIndex = 0;
      var maskFunc = QRUtil.getMaskFunction(maskPattern);

      for (var col = _moduleCount - 1; col > 0; col -= 2) {

        if (col == 6) col -= 1;

        while (true) {

          for (var c = 0; c < 2; c += 1) {

            if (_modules[row][col - c] == null) {

              var dark = false;

              if (byteIndex < data.length) {
                dark = ( ( (data[byteIndex] >>> bitIndex) & 1) == 1);
              }

              var mask = maskFunc(row, col - c);

              if (mask) {
                dark = !dark;
              }

              _modules[row][col - c] = dark;
              bitIndex -= 1;

              if (bitIndex == -1) {
                byteIndex += 1;
                bitIndex = 7;
              }
            }
          }

          row += inc;

          if (row < 0 || _moduleCount <= row) {
            row -= inc;
            inc = -inc;
            break;
          }
        }
      }
    };

    var createBytes = function(buffer, rsBlocks) {

      var offset = 0;

      var maxDcCount = 0;
      var maxEcCount = 0;

      var dcdata = new Array(rsBlocks.length);
      var ecdata = new Array(rsBlocks.length);

      for (var r = 0; r < rsBlocks.length; r += 1) {

        var dcCount = rsBlocks[r].dataCount;
        var ecCount = rsBlocks[r].totalCount - dcCount;

        maxDcCount = Math.max(maxDcCount, dcCount);
        maxEcCount = Math.max(maxEcCount, ecCount);

        dcdata[r] = new Array(dcCount);

        for (var i = 0; i < dcdata[r].length; i += 1) {
          dcdata[r][i] = 0xff & buffer.getBuffer()[i + offset];
        }
        offset += dcCount;

        var rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
        var rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);

        var modPoly = rawPoly.mod(rsPoly);
        ecdata[r] = new Array(rsPoly.getLength() - 1);
        for (var i = 0; i < ecdata[r].length; i += 1) {
          var modIndex = i + modPoly.getLength() - ecdata[r].length;
          ecdata[r][i] = (modIndex >= 0)? modPoly.getAt(modIndex) : 0;
        }
      }

      var totalCodeCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalCodeCount += rsBlocks[i].totalCount;
      }

      var data = new Array(totalCodeCount);
      var index = 0;

      for (var i = 0; i < maxDcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < dcdata[r].length) {
            data[index] = dcdata[r][i];
            index += 1;
          }
        }
      }

      for (var i = 0; i < maxEcCount; i += 1) {
        for (var r = 0; r < rsBlocks.length; r += 1) {
          if (i < ecdata[r].length) {
            data[index] = ecdata[r][i];
            index += 1;
          }
        }
      }

      return data;
    };

    var createData = function(typeNumber, errorCorrectionLevel, dataList) {

      var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, errorCorrectionLevel);

      var buffer = qrBitBuffer();

      for (var i = 0; i < dataList.length; i += 1) {
        var data = dataList[i];
        buffer.put(data.getMode(), 4);
        buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
        data.write(buffer);
      }

      // calc num max data.
      var totalDataCount = 0;
      for (var i = 0; i < rsBlocks.length; i += 1) {
        totalDataCount += rsBlocks[i].dataCount;
      }

      if (buffer.getLengthInBits() > totalDataCount * 8) {
        throw 'code length overflow. ('
          + buffer.getLengthInBits()
          + '>'
          + totalDataCount * 8
          + ')';
      }

      // end code
      if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
        buffer.put(0, 4);
      }

      // padding
      while (buffer.getLengthInBits() % 8 != 0) {
        buffer.putBit(false);
      }

      // padding
      while (true) {

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD0, 8);

        if (buffer.getLengthInBits() >= totalDataCount * 8) {
          break;
        }
        buffer.put(PAD1, 8);
      }

      return createBytes(buffer, rsBlocks);
    };

    _this.addData = function(data, mode) {

      mode = mode || 'Byte';

      var newData = null;

      switch(mode) {
      case 'Numeric' :
        newData = qrNumber(data);
        break;
      case 'Alphanumeric' :
        newData = qrAlphaNum(data);
        break;
      case 'Byte' :
        newData = qr8BitByte(data);
        break;
      case 'Kanji' :
        newData = qrKanji(data);
        break;
      default :
        throw 'mode:' + mode;
      }

      _dataList.push(newData);
      _dataCache = null;
    };

    _this.isDark = function(row, col) {
      if (row < 0 || _moduleCount <= row || col < 0 || _moduleCount <= col) {
        throw row + ',' + col;
      }
      return _modules[row][col];
    };

    _this.getModuleCount = function() {
      return _moduleCount;
    };

    _this.make = function() {
      if (_typeNumber < 1) {
        var typeNumber = 1;

        for (; typeNumber < 40; typeNumber++) {
          var rsBlocks = QRRSBlock.getRSBlocks(typeNumber, _errorCorrectionLevel);
          var buffer = qrBitBuffer();

          for (var i = 0; i < _dataList.length; i++) {
            var data = _dataList[i];
            buffer.put(data.getMode(), 4);
            buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber) );
            data.write(buffer);
          }

          var totalDataCount = 0;
          for (var i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
          }

          if (buffer.getLengthInBits() <= totalDataCount * 8) {
            break;
          }
        }

        _typeNumber = typeNumber;
      }

      makeImpl(false, getBestMaskPattern() );
    };

    _this.createTableTag = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var qrHtml = '';

      qrHtml += '<table style="';
      qrHtml += ' border-width: 0px; border-style: none;';
      qrHtml += ' border-collapse: collapse;';
      qrHtml += ' padding: 0px; margin: ' + margin + 'px;';
      qrHtml += '">';
      qrHtml += '<tbody>';

      for (var r = 0; r < _this.getModuleCount(); r += 1) {

        qrHtml += '<tr>';

        for (var c = 0; c < _this.getModuleCount(); c += 1) {
          qrHtml += '<td style="';
          qrHtml += ' border-width: 0px; border-style: none;';
          qrHtml += ' border-collapse: collapse;';
          qrHtml += ' padding: 0px; margin: 0px;';
          qrHtml += ' width: ' + cellSize + 'px;';
          qrHtml += ' height: ' + cellSize + 'px;';
          qrHtml += ' background-color: ';
          qrHtml += _this.isDark(r, c)? '#000000' : '#ffffff';
          qrHtml += ';';
          qrHtml += '"/>';
        }

        qrHtml += '</tr>';
      }

      qrHtml += '</tbody>';
      qrHtml += '</table>';

      return qrHtml;
    };

    _this.createSvgTag = function(cellSize, margin, alt, title) {

      var opts = {};
      if (typeof arguments[0] == 'object') {
        // Called by options.
        opts = arguments[0];
        // overwrite cellSize and margin.
        cellSize = opts.cellSize;
        margin = opts.margin;
        alt = opts.alt;
        title = opts.title;
      }

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      // Compose alt property surrogate
      alt = (typeof alt === 'string') ? {text: alt} : alt || {};
      alt.text = alt.text || null;
      alt.id = (alt.text) ? alt.id || 'qrcode-description' : null;

      // Compose title property surrogate
      title = (typeof title === 'string') ? {text: title} : title || {};
      title.text = title.text || null;
      title.id = (title.text) ? title.id || 'qrcode-title' : null;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var c, mc, r, mr, qrSvg='', rect;

      rect = 'l' + cellSize + ',0 0,' + cellSize +
        ' -' + cellSize + ',0 0,-' + cellSize + 'z ';

      qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
      qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : '';
      qrSvg += ' viewBox="0 0 ' + size + ' ' + size + '" ';
      qrSvg += ' preserveAspectRatio="xMinYMin meet"';
      qrSvg += (title.text || alt.text) ? ' role="img" aria-labelledby="' +
          escapeXml([title.id, alt.id].join(' ').trim() ) + '"' : '';
      qrSvg += '>';
      qrSvg += (title.text) ? '<title id="' + escapeXml(title.id) + '">' +
          escapeXml(title.text) + '</title>' : '';
      qrSvg += (alt.text) ? '<description id="' + escapeXml(alt.id) + '">' +
          escapeXml(alt.text) + '</description>' : '';
      qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
      qrSvg += '<path d="';

      for (r = 0; r < _this.getModuleCount(); r += 1) {
        mr = r * cellSize + margin;
        for (c = 0; c < _this.getModuleCount(); c += 1) {
          if (_this.isDark(r, c) ) {
            mc = c*cellSize+margin;
            qrSvg += 'M' + mc + ',' + mr + rect;
          }
        }
      }

      qrSvg += '" stroke="transparent" fill="black"/>';
      qrSvg += '</svg>';

      return qrSvg;
    };

    _this.createDataURL = function(cellSize, margin) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      return createDataURL(size, size, function(x, y) {
        if (min <= x && x < max && min <= y && y < max) {
          var c = Math.floor( (x - min) / cellSize);
          var r = Math.floor( (y - min) / cellSize);
          return _this.isDark(r, c)? 0 : 1;
        } else {
          return 1;
        }
      } );
    };

    _this.createImgTag = function(cellSize, margin, alt) {

      cellSize = cellSize || 2;
      margin = (typeof margin == 'undefined')? cellSize * 4 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;

      var img = '';
      img += '<img';
      img += '\u0020src="';
      img += _this.createDataURL(cellSize, margin);
      img += '"';
      img += '\u0020width="';
      img += size;
      img += '"';
      img += '\u0020height="';
      img += size;
      img += '"';
      if (alt) {
        img += '\u0020alt="';
        img += escapeXml(alt);
        img += '"';
      }
      img += '/>';

      return img;
    };

    var escapeXml = function(s) {
      var escaped = '';
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charAt(i);
        switch(c) {
        case '<': escaped += '&lt;'; break;
        case '>': escaped += '&gt;'; break;
        case '&': escaped += '&amp;'; break;
        case '"': escaped += '&quot;'; break;
        default : escaped += c; break;
        }
      }
      return escaped;
    };

    var _createHalfASCII = function(margin) {
      var cellSize = 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r1, r2, p;

      var blocks = {
        '██': '█',
        '█ ': '▀',
        ' █': '▄',
        '  ': ' '
      };

      var blocksLastLineNoMargin = {
        '██': '▀',
        '█ ': '▀',
        ' █': ' ',
        '  ': ' '
      };

      var ascii = '';
      for (y = 0; y < size; y += 2) {
        r1 = Math.floor((y - min) / cellSize);
        r2 = Math.floor((y + 1 - min) / cellSize);
        for (x = 0; x < size; x += 1) {
          p = '█';

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
            p = ' ';
          }

          if (min <= x && x < max && min <= y+1 && y+1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
            p += ' ';
          }
          else {
            p += '█';
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          ascii += (margin < 1 && y+1 >= max) ? blocksLastLineNoMargin[p] : blocks[p];
        }

        ascii += '\n';
      }

      if (size % 2 && margin > 0) {
        return ascii.substring(0, ascii.length - size - 1) + Array(size+1).join('▀');
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.createASCII = function(cellSize, margin) {
      cellSize = cellSize || 1;

      if (cellSize < 2) {
        return _createHalfASCII(margin);
      }

      cellSize -= 1;
      margin = (typeof margin == 'undefined')? cellSize * 2 : margin;

      var size = _this.getModuleCount() * cellSize + margin * 2;
      var min = margin;
      var max = size - margin;

      var y, x, r, p;

      var white = Array(cellSize+1).join('██');
      var black = Array(cellSize+1).join('  ');

      var ascii = '';
      var line = '';
      for (y = 0; y < size; y += 1) {
        r = Math.floor( (y - min) / cellSize);
        line = '';
        for (x = 0; x < size; x += 1) {
          p = 1;

          if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
            p = 0;
          }

          // Output 2 characters per pixel, to create full square. 1 character per pixels gives only half width of square.
          line += p ? white : black;
        }

        for (r = 0; r < cellSize; r += 1) {
          ascii += line + '\n';
        }
      }

      return ascii.substring(0, ascii.length-1);
    };

    _this.renderTo2dContext = function(context, cellSize) {
      cellSize = cellSize || 2;
      var length = _this.getModuleCount();
      for (var row = 0; row < length; row++) {
        for (var col = 0; col < length; col++) {
          context.fillStyle = _this.isDark(row, col) ? 'black' : 'white';
          context.fillRect(row * cellSize, col * cellSize, cellSize, cellSize);
        }
      }
    }

    return _this;
  };

  //---------------------------------------------------------------------
  // qrcode.stringToBytes
  //---------------------------------------------------------------------

  qrcode.stringToBytesFuncs = {
    'default' : function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        bytes.push(c & 0xff);
      }
      return bytes;
    }
  };

  qrcode.stringToBytes = qrcode.stringToBytesFuncs['default'];

  //---------------------------------------------------------------------
  // qrcode.createStringToBytes
  //---------------------------------------------------------------------

  /**
   * @param unicodeData base64 string of byte array.
   * [16bit Unicode],[16bit Bytes], ...
   * @param numChars
   */
  qrcode.createStringToBytes = function(unicodeData, numChars) {

    // create conversion map.

    var unicodeMap = function() {

      var bin = base64DecodeInputStream(unicodeData);
      var read = function() {
        var b = bin.read();
        if (b == -1) throw 'eof';
        return b;
      };

      var count = 0;
      var unicodeMap = {};
      while (true) {
        var b0 = bin.read();
        if (b0 == -1) break;
        var b1 = read();
        var b2 = read();
        var b3 = read();
        var k = String.fromCharCode( (b0 << 8) | b1);
        var v = (b2 << 8) | b3;
        unicodeMap[k] = v;
        count += 1;
      }
      if (count != numChars) {
        throw count + ' != ' + numChars;
      }

      return unicodeMap;
    }();

    var unknownChar = '?'.charCodeAt(0);

    return function(s) {
      var bytes = [];
      for (var i = 0; i < s.length; i += 1) {
        var c = s.charCodeAt(i);
        if (c < 128) {
          bytes.push(c);
        } else {
          var b = unicodeMap[s.charAt(i)];
          if (typeof b == 'number') {
            if ( (b & 0xff) == b) {
              // 1byte
              bytes.push(b);
            } else {
              // 2bytes
              bytes.push(b >>> 8);
              bytes.push(b & 0xff);
            }
          } else {
            bytes.push(unknownChar);
          }
        }
      }
      return bytes;
    };
  };

  //---------------------------------------------------------------------
  // QRMode
  //---------------------------------------------------------------------

  var QRMode = {
    MODE_NUMBER :    1 << 0,
    MODE_ALPHA_NUM : 1 << 1,
    MODE_8BIT_BYTE : 1 << 2,
    MODE_KANJI :     1 << 3
  };

  //---------------------------------------------------------------------
  // QRErrorCorrectionLevel
  //---------------------------------------------------------------------

  var QRErrorCorrectionLevel = {
    L : 1,
    M : 0,
    Q : 3,
    H : 2
  };

  //---------------------------------------------------------------------
  // QRMaskPattern
  //---------------------------------------------------------------------

  var QRMaskPattern = {
    PATTERN000 : 0,
    PATTERN001 : 1,
    PATTERN010 : 2,
    PATTERN011 : 3,
    PATTERN100 : 4,
    PATTERN101 : 5,
    PATTERN110 : 6,
    PATTERN111 : 7
  };

  //---------------------------------------------------------------------
  // QRUtil
  //---------------------------------------------------------------------

  var QRUtil = function() {

    var PATTERN_POSITION_TABLE = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66],
      [6, 26, 48, 70],
      [6, 26, 50, 74],
      [6, 30, 54, 78],
      [6, 30, 56, 82],
      [6, 30, 58, 86],
      [6, 34, 62, 90],
      [6, 28, 50, 72, 94],
      [6, 26, 50, 74, 98],
      [6, 30, 54, 78, 102],
      [6, 28, 54, 80, 106],
      [6, 32, 58, 84, 110],
      [6, 30, 58, 86, 114],
      [6, 34, 62, 90, 118],
      [6, 26, 50, 74, 98, 122],
      [6, 30, 54, 78, 102, 126],
      [6, 26, 52, 78, 104, 130],
      [6, 30, 56, 82, 108, 134],
      [6, 34, 60, 86, 112, 138],
      [6, 30, 58, 86, 114, 142],
      [6, 34, 62, 90, 118, 146],
      [6, 30, 54, 78, 102, 126, 150],
      [6, 24, 50, 76, 102, 128, 154],
      [6, 28, 54, 80, 106, 132, 158],
      [6, 32, 58, 84, 110, 136, 162],
      [6, 26, 54, 82, 110, 138, 166],
      [6, 30, 58, 86, 114, 142, 170]
    ];
    var G15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | (1 << 0);
    var G18 = (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | (1 << 0);
    var G15_MASK = (1 << 14) | (1 << 12) | (1 << 10) | (1 << 4) | (1 << 1);

    var _this = {};

    var getBCHDigit = function(data) {
      var digit = 0;
      while (data != 0) {
        digit += 1;
        data >>>= 1;
      }
      return digit;
    };

    _this.getBCHTypeInfo = function(data) {
      var d = data << 10;
      while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
        d ^= (G15 << (getBCHDigit(d) - getBCHDigit(G15) ) );
      }
      return ( (data << 10) | d) ^ G15_MASK;
    };

    _this.getBCHTypeNumber = function(data) {
      var d = data << 12;
      while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
        d ^= (G18 << (getBCHDigit(d) - getBCHDigit(G18) ) );
      }
      return (data << 12) | d;
    };

    _this.getPatternPosition = function(typeNumber) {
      return PATTERN_POSITION_TABLE[typeNumber - 1];
    };

    _this.getMaskFunction = function(maskPattern) {

      switch (maskPattern) {

      case QRMaskPattern.PATTERN000 :
        return function(i, j) { return (i + j) % 2 == 0; };
      case QRMaskPattern.PATTERN001 :
        return function(i, j) { return i % 2 == 0; };
      case QRMaskPattern.PATTERN010 :
        return function(i, j) { return j % 3 == 0; };
      case QRMaskPattern.PATTERN011 :
        return function(i, j) { return (i + j) % 3 == 0; };
      case QRMaskPattern.PATTERN100 :
        return function(i, j) { return (Math.floor(i / 2) + Math.floor(j / 3) ) % 2 == 0; };
      case QRMaskPattern.PATTERN101 :
        return function(i, j) { return (i * j) % 2 + (i * j) % 3 == 0; };
      case QRMaskPattern.PATTERN110 :
        return function(i, j) { return ( (i * j) % 2 + (i * j) % 3) % 2 == 0; };
      case QRMaskPattern.PATTERN111 :
        return function(i, j) { return ( (i * j) % 3 + (i + j) % 2) % 2 == 0; };

      default :
        throw 'bad maskPattern:' + maskPattern;
      }
    };

    _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
      var a = qrPolynomial([1], 0);
      for (var i = 0; i < errorCorrectLength; i += 1) {
        a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0) );
      }
      return a;
    };

    _this.getLengthInBits = function(mode, type) {

      if (1 <= type && type < 10) {

        // 1 - 9

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 10;
        case QRMode.MODE_ALPHA_NUM : return 9;
        case QRMode.MODE_8BIT_BYTE : return 8;
        case QRMode.MODE_KANJI     : return 8;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 27) {

        // 10 - 26

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 12;
        case QRMode.MODE_ALPHA_NUM : return 11;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 10;
        default :
          throw 'mode:' + mode;
        }

      } else if (type < 41) {

        // 27 - 40

        switch(mode) {
        case QRMode.MODE_NUMBER    : return 14;
        case QRMode.MODE_ALPHA_NUM : return 13;
        case QRMode.MODE_8BIT_BYTE : return 16;
        case QRMode.MODE_KANJI     : return 12;
        default :
          throw 'mode:' + mode;
        }

      } else {
        throw 'type:' + type;
      }
    };

    _this.getLostPoint = function(qrcode) {

      var moduleCount = qrcode.getModuleCount();

      var lostPoint = 0;

      // LEVEL1

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount; col += 1) {

          var sameCount = 0;
          var dark = qrcode.isDark(row, col);

          for (var r = -1; r <= 1; r += 1) {

            if (row + r < 0 || moduleCount <= row + r) {
              continue;
            }

            for (var c = -1; c <= 1; c += 1) {

              if (col + c < 0 || moduleCount <= col + c) {
                continue;
              }

              if (r == 0 && c == 0) {
                continue;
              }

              if (dark == qrcode.isDark(row + r, col + c) ) {
                sameCount += 1;
              }
            }
          }

          if (sameCount > 5) {
            lostPoint += (3 + sameCount - 5);
          }
        }
      };

      // LEVEL2

      for (var row = 0; row < moduleCount - 1; row += 1) {
        for (var col = 0; col < moduleCount - 1; col += 1) {
          var count = 0;
          if (qrcode.isDark(row, col) ) count += 1;
          if (qrcode.isDark(row + 1, col) ) count += 1;
          if (qrcode.isDark(row, col + 1) ) count += 1;
          if (qrcode.isDark(row + 1, col + 1) ) count += 1;
          if (count == 0 || count == 4) {
            lostPoint += 3;
          }
        }
      }

      // LEVEL3

      for (var row = 0; row < moduleCount; row += 1) {
        for (var col = 0; col < moduleCount - 6; col += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row, col + 1)
              &&  qrcode.isDark(row, col + 2)
              &&  qrcode.isDark(row, col + 3)
              &&  qrcode.isDark(row, col + 4)
              && !qrcode.isDark(row, col + 5)
              &&  qrcode.isDark(row, col + 6) ) {
            lostPoint += 40;
          }
        }
      }

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount - 6; row += 1) {
          if (qrcode.isDark(row, col)
              && !qrcode.isDark(row + 1, col)
              &&  qrcode.isDark(row + 2, col)
              &&  qrcode.isDark(row + 3, col)
              &&  qrcode.isDark(row + 4, col)
              && !qrcode.isDark(row + 5, col)
              &&  qrcode.isDark(row + 6, col) ) {
            lostPoint += 40;
          }
        }
      }

      // LEVEL4

      var darkCount = 0;

      for (var col = 0; col < moduleCount; col += 1) {
        for (var row = 0; row < moduleCount; row += 1) {
          if (qrcode.isDark(row, col) ) {
            darkCount += 1;
          }
        }
      }

      var ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
      lostPoint += ratio * 10;

      return lostPoint;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // QRMath
  //---------------------------------------------------------------------

  var QRMath = function() {

    var EXP_TABLE = new Array(256);
    var LOG_TABLE = new Array(256);

    // initialize tables
    for (var i = 0; i < 8; i += 1) {
      EXP_TABLE[i] = 1 << i;
    }
    for (var i = 8; i < 256; i += 1) {
      EXP_TABLE[i] = EXP_TABLE[i - 4]
        ^ EXP_TABLE[i - 5]
        ^ EXP_TABLE[i - 6]
        ^ EXP_TABLE[i - 8];
    }
    for (var i = 0; i < 255; i += 1) {
      LOG_TABLE[EXP_TABLE[i] ] = i;
    }

    var _this = {};

    _this.glog = function(n) {

      if (n < 1) {
        throw 'glog(' + n + ')';
      }

      return LOG_TABLE[n];
    };

    _this.gexp = function(n) {

      while (n < 0) {
        n += 255;
      }

      while (n >= 256) {
        n -= 255;
      }

      return EXP_TABLE[n];
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrPolynomial
  //---------------------------------------------------------------------

  function qrPolynomial(num, shift) {

    if (typeof num.length == 'undefined') {
      throw num.length + '/' + shift;
    }

    var _num = function() {
      var offset = 0;
      while (offset < num.length && num[offset] == 0) {
        offset += 1;
      }
      var _num = new Array(num.length - offset + shift);
      for (var i = 0; i < num.length - offset; i += 1) {
        _num[i] = num[i + offset];
      }
      return _num;
    }();

    var _this = {};

    _this.getAt = function(index) {
      return _num[index];
    };

    _this.getLength = function() {
      return _num.length;
    };

    _this.multiply = function(e) {

      var num = new Array(_this.getLength() + e.getLength() - 1);

      for (var i = 0; i < _this.getLength(); i += 1) {
        for (var j = 0; j < e.getLength(); j += 1) {
          num[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i) ) + QRMath.glog(e.getAt(j) ) );
        }
      }

      return qrPolynomial(num, 0);
    };

    _this.mod = function(e) {

      if (_this.getLength() - e.getLength() < 0) {
        return _this;
      }

      var ratio = QRMath.glog(_this.getAt(0) ) - QRMath.glog(e.getAt(0) );

      var num = new Array(_this.getLength() );
      for (var i = 0; i < _this.getLength(); i += 1) {
        num[i] = _this.getAt(i);
      }

      for (var i = 0; i < e.getLength(); i += 1) {
        num[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i) ) + ratio);
      }

      // recursive call
      return qrPolynomial(num, 0).mod(e);
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // QRRSBlock
  //---------------------------------------------------------------------

  var QRRSBlock = function() {

    var RS_BLOCK_TABLE = [

      // L
      // M
      // Q
      // H

      // 1
      [1, 26, 19],
      [1, 26, 16],
      [1, 26, 13],
      [1, 26, 9],

      // 2
      [1, 44, 34],
      [1, 44, 28],
      [1, 44, 22],
      [1, 44, 16],

      // 3
      [1, 70, 55],
      [1, 70, 44],
      [2, 35, 17],
      [2, 35, 13],

      // 4
      [1, 100, 80],
      [2, 50, 32],
      [2, 50, 24],
      [4, 25, 9],

      // 5
      [1, 134, 108],
      [2, 67, 43],
      [2, 33, 15, 2, 34, 16],
      [2, 33, 11, 2, 34, 12],

      // 6
      [2, 86, 68],
      [4, 43, 27],
      [4, 43, 19],
      [4, 43, 15],

      // 7
      [2, 98, 78],
      [4, 49, 31],
      [2, 32, 14, 4, 33, 15],
      [4, 39, 13, 1, 40, 14],

      // 8
      [2, 121, 97],
      [2, 60, 38, 2, 61, 39],
      [4, 40, 18, 2, 41, 19],
      [4, 40, 14, 2, 41, 15],

      // 9
      [2, 146, 116],
      [3, 58, 36, 2, 59, 37],
      [4, 36, 16, 4, 37, 17],
      [4, 36, 12, 4, 37, 13],

      // 10
      [2, 86, 68, 2, 87, 69],
      [4, 69, 43, 1, 70, 44],
      [6, 43, 19, 2, 44, 20],
      [6, 43, 15, 2, 44, 16],

      // 11
      [4, 101, 81],
      [1, 80, 50, 4, 81, 51],
      [4, 50, 22, 4, 51, 23],
      [3, 36, 12, 8, 37, 13],

      // 12
      [2, 116, 92, 2, 117, 93],
      [6, 58, 36, 2, 59, 37],
      [4, 46, 20, 6, 47, 21],
      [7, 42, 14, 4, 43, 15],

      // 13
      [4, 133, 107],
      [8, 59, 37, 1, 60, 38],
      [8, 44, 20, 4, 45, 21],
      [12, 33, 11, 4, 34, 12],

      // 14
      [3, 145, 115, 1, 146, 116],
      [4, 64, 40, 5, 65, 41],
      [11, 36, 16, 5, 37, 17],
      [11, 36, 12, 5, 37, 13],

      // 15
      [5, 109, 87, 1, 110, 88],
      [5, 65, 41, 5, 66, 42],
      [5, 54, 24, 7, 55, 25],
      [11, 36, 12, 7, 37, 13],

      // 16
      [5, 122, 98, 1, 123, 99],
      [7, 73, 45, 3, 74, 46],
      [15, 43, 19, 2, 44, 20],
      [3, 45, 15, 13, 46, 16],

      // 17
      [1, 135, 107, 5, 136, 108],
      [10, 74, 46, 1, 75, 47],
      [1, 50, 22, 15, 51, 23],
      [2, 42, 14, 17, 43, 15],

      // 18
      [5, 150, 120, 1, 151, 121],
      [9, 69, 43, 4, 70, 44],
      [17, 50, 22, 1, 51, 23],
      [2, 42, 14, 19, 43, 15],

      // 19
      [3, 141, 113, 4, 142, 114],
      [3, 70, 44, 11, 71, 45],
      [17, 47, 21, 4, 48, 22],
      [9, 39, 13, 16, 40, 14],

      // 20
      [3, 135, 107, 5, 136, 108],
      [3, 67, 41, 13, 68, 42],
      [15, 54, 24, 5, 55, 25],
      [15, 43, 15, 10, 44, 16],

      // 21
      [4, 144, 116, 4, 145, 117],
      [17, 68, 42],
      [17, 50, 22, 6, 51, 23],
      [19, 46, 16, 6, 47, 17],

      // 22
      [2, 139, 111, 7, 140, 112],
      [17, 74, 46],
      [7, 54, 24, 16, 55, 25],
      [34, 37, 13],

      // 23
      [4, 151, 121, 5, 152, 122],
      [4, 75, 47, 14, 76, 48],
      [11, 54, 24, 14, 55, 25],
      [16, 45, 15, 14, 46, 16],

      // 24
      [6, 147, 117, 4, 148, 118],
      [6, 73, 45, 14, 74, 46],
      [11, 54, 24, 16, 55, 25],
      [30, 46, 16, 2, 47, 17],

      // 25
      [8, 132, 106, 4, 133, 107],
      [8, 75, 47, 13, 76, 48],
      [7, 54, 24, 22, 55, 25],
      [22, 45, 15, 13, 46, 16],

      // 26
      [10, 142, 114, 2, 143, 115],
      [19, 74, 46, 4, 75, 47],
      [28, 50, 22, 6, 51, 23],
      [33, 46, 16, 4, 47, 17],

      // 27
      [8, 152, 122, 4, 153, 123],
      [22, 73, 45, 3, 74, 46],
      [8, 53, 23, 26, 54, 24],
      [12, 45, 15, 28, 46, 16],

      // 28
      [3, 147, 117, 10, 148, 118],
      [3, 73, 45, 23, 74, 46],
      [4, 54, 24, 31, 55, 25],
      [11, 45, 15, 31, 46, 16],

      // 29
      [7, 146, 116, 7, 147, 117],
      [21, 73, 45, 7, 74, 46],
      [1, 53, 23, 37, 54, 24],
      [19, 45, 15, 26, 46, 16],

      // 30
      [5, 145, 115, 10, 146, 116],
      [19, 75, 47, 10, 76, 48],
      [15, 54, 24, 25, 55, 25],
      [23, 45, 15, 25, 46, 16],

      // 31
      [13, 145, 115, 3, 146, 116],
      [2, 74, 46, 29, 75, 47],
      [42, 54, 24, 1, 55, 25],
      [23, 45, 15, 28, 46, 16],

      // 32
      [17, 145, 115],
      [10, 74, 46, 23, 75, 47],
      [10, 54, 24, 35, 55, 25],
      [19, 45, 15, 35, 46, 16],

      // 33
      [17, 145, 115, 1, 146, 116],
      [14, 74, 46, 21, 75, 47],
      [29, 54, 24, 19, 55, 25],
      [11, 45, 15, 46, 46, 16],

      // 34
      [13, 145, 115, 6, 146, 116],
      [14, 74, 46, 23, 75, 47],
      [44, 54, 24, 7, 55, 25],
      [59, 46, 16, 1, 47, 17],

      // 35
      [12, 151, 121, 7, 152, 122],
      [12, 75, 47, 26, 76, 48],
      [39, 54, 24, 14, 55, 25],
      [22, 45, 15, 41, 46, 16],

      // 36
      [6, 151, 121, 14, 152, 122],
      [6, 75, 47, 34, 76, 48],
      [46, 54, 24, 10, 55, 25],
      [2, 45, 15, 64, 46, 16],

      // 37
      [17, 152, 122, 4, 153, 123],
      [29, 74, 46, 14, 75, 47],
      [49, 54, 24, 10, 55, 25],
      [24, 45, 15, 46, 46, 16],

      // 38
      [4, 152, 122, 18, 153, 123],
      [13, 74, 46, 32, 75, 47],
      [48, 54, 24, 14, 55, 25],
      [42, 45, 15, 32, 46, 16],

      // 39
      [20, 147, 117, 4, 148, 118],
      [40, 75, 47, 7, 76, 48],
      [43, 54, 24, 22, 55, 25],
      [10, 45, 15, 67, 46, 16],

      // 40
      [19, 148, 118, 6, 149, 119],
      [18, 75, 47, 31, 76, 48],
      [34, 54, 24, 34, 55, 25],
      [20, 45, 15, 61, 46, 16]
    ];

    var qrRSBlock = function(totalCount, dataCount) {
      var _this = {};
      _this.totalCount = totalCount;
      _this.dataCount = dataCount;
      return _this;
    };

    var _this = {};

    var getRsBlockTable = function(typeNumber, errorCorrectionLevel) {

      switch(errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H :
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default :
        return undefined;
      }
    };

    _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {

      var rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);

      if (typeof rsBlock == 'undefined') {
        throw 'bad rs block @ typeNumber:' + typeNumber +
            '/errorCorrectionLevel:' + errorCorrectionLevel;
      }

      var length = rsBlock.length / 3;

      var list = [];

      for (var i = 0; i < length; i += 1) {

        var count = rsBlock[i * 3 + 0];
        var totalCount = rsBlock[i * 3 + 1];
        var dataCount = rsBlock[i * 3 + 2];

        for (var j = 0; j < count; j += 1) {
          list.push(qrRSBlock(totalCount, dataCount) );
        }
      }

      return list;
    };

    return _this;
  }();

  //---------------------------------------------------------------------
  // qrBitBuffer
  //---------------------------------------------------------------------

  var qrBitBuffer = function() {

    var _buffer = [];
    var _length = 0;

    var _this = {};

    _this.getBuffer = function() {
      return _buffer;
    };

    _this.getAt = function(index) {
      var bufIndex = Math.floor(index / 8);
      return ( (_buffer[bufIndex] >>> (7 - index % 8) ) & 1) == 1;
    };

    _this.put = function(num, length) {
      for (var i = 0; i < length; i += 1) {
        _this.putBit( ( (num >>> (length - i - 1) ) & 1) == 1);
      }
    };

    _this.getLengthInBits = function() {
      return _length;
    };

    _this.putBit = function(bit) {

      var bufIndex = Math.floor(_length / 8);
      if (_buffer.length <= bufIndex) {
        _buffer.push(0);
      }

      if (bit) {
        _buffer[bufIndex] |= (0x80 >>> (_length % 8) );
      }

      _length += 1;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrNumber
  //---------------------------------------------------------------------

  var qrNumber = function(data) {

    var _mode = QRMode.MODE_NUMBER;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var data = _data;

      var i = 0;

      while (i + 2 < data.length) {
        buffer.put(strToNum(data.substring(i, i + 3) ), 10);
        i += 3;
      }

      if (i < data.length) {
        if (data.length - i == 1) {
          buffer.put(strToNum(data.substring(i, i + 1) ), 4);
        } else if (data.length - i == 2) {
          buffer.put(strToNum(data.substring(i, i + 2) ), 7);
        }
      }
    };

    var strToNum = function(s) {
      var num = 0;
      for (var i = 0; i < s.length; i += 1) {
        num = num * 10 + chatToNum(s.charAt(i) );
      }
      return num;
    };

    var chatToNum = function(c) {
      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      }
      throw 'illegal char :' + c;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrAlphaNum
  //---------------------------------------------------------------------

  var qrAlphaNum = function(data) {

    var _mode = QRMode.MODE_ALPHA_NUM;
    var _data = data;

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _data.length;
    };

    _this.write = function(buffer) {

      var s = _data;

      var i = 0;

      while (i + 1 < s.length) {
        buffer.put(
          getCode(s.charAt(i) ) * 45 +
          getCode(s.charAt(i + 1) ), 11);
        i += 2;
      }

      if (i < s.length) {
        buffer.put(getCode(s.charAt(i) ), 6);
      }
    };

    var getCode = function(c) {

      if ('0' <= c && c <= '9') {
        return c.charCodeAt(0) - '0'.charCodeAt(0);
      } else if ('A' <= c && c <= 'Z') {
        return c.charCodeAt(0) - 'A'.charCodeAt(0) + 10;
      } else {
        switch (c) {
        case ' ' : return 36;
        case '$' : return 37;
        case '%' : return 38;
        case '*' : return 39;
        case '+' : return 40;
        case '-' : return 41;
        case '.' : return 42;
        case '/' : return 43;
        case ':' : return 44;
        default :
          throw 'illegal char :' + c;
        }
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qr8BitByte
  //---------------------------------------------------------------------

  var qr8BitByte = function(data) {

    var _mode = QRMode.MODE_8BIT_BYTE;
    var _data = data;
    var _bytes = qrcode.stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return _bytes.length;
    };

    _this.write = function(buffer) {
      for (var i = 0; i < _bytes.length; i += 1) {
        buffer.put(_bytes[i], 8);
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // qrKanji
  //---------------------------------------------------------------------

  var qrKanji = function(data) {

    var _mode = QRMode.MODE_KANJI;
    var _data = data;

    var stringToBytes = qrcode.stringToBytesFuncs['SJIS'];
    if (!stringToBytes) {
      throw 'sjis not supported.';
    }
    !function(c, code) {
      // self test for sjis support.
      var test = stringToBytes(c);
      if (test.length != 2 || ( (test[0] << 8) | test[1]) != code) {
        throw 'sjis not supported.';
      }
    }('\u53cb', 0x9746);

    var _bytes = stringToBytes(data);

    var _this = {};

    _this.getMode = function() {
      return _mode;
    };

    _this.getLength = function(buffer) {
      return ~~(_bytes.length / 2);
    };

    _this.write = function(buffer) {

      var data = _bytes;

      var i = 0;

      while (i + 1 < data.length) {

        var c = ( (0xff & data[i]) << 8) | (0xff & data[i + 1]);

        if (0x8140 <= c && c <= 0x9FFC) {
          c -= 0x8140;
        } else if (0xE040 <= c && c <= 0xEBBF) {
          c -= 0xC140;
        } else {
          throw 'illegal char at ' + (i + 1) + '/' + c;
        }

        c = ( (c >>> 8) & 0xff) * 0xC0 + (c & 0xff);

        buffer.put(c, 13);

        i += 2;
      }

      if (i < data.length) {
        throw 'illegal char at ' + (i + 1);
      }
    };

    return _this;
  };

  //=====================================================================
  // GIF Support etc.
  //

  //---------------------------------------------------------------------
  // byteArrayOutputStream
  //---------------------------------------------------------------------

  var byteArrayOutputStream = function() {

    var _bytes = [];

    var _this = {};

    _this.writeByte = function(b) {
      _bytes.push(b & 0xff);
    };

    _this.writeShort = function(i) {
      _this.writeByte(i);
      _this.writeByte(i >>> 8);
    };

    _this.writeBytes = function(b, off, len) {
      off = off || 0;
      len = len || b.length;
      for (var i = 0; i < len; i += 1) {
        _this.writeByte(b[i + off]);
      }
    };

    _this.writeString = function(s) {
      for (var i = 0; i < s.length; i += 1) {
        _this.writeByte(s.charCodeAt(i) );
      }
    };

    _this.toByteArray = function() {
      return _bytes;
    };

    _this.toString = function() {
      var s = '';
      s += '[';
      for (var i = 0; i < _bytes.length; i += 1) {
        if (i > 0) {
          s += ',';
        }
        s += _bytes[i];
      }
      s += ']';
      return s;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64EncodeOutputStream
  //---------------------------------------------------------------------

  var base64EncodeOutputStream = function() {

    var _buffer = 0;
    var _buflen = 0;
    var _length = 0;
    var _base64 = '';

    var _this = {};

    var writeEncoded = function(b) {
      _base64 += String.fromCharCode(encode(b & 0x3f) );
    };

    var encode = function(n) {
      if (n < 0) {
        // error.
      } else if (n < 26) {
        return 0x41 + n;
      } else if (n < 52) {
        return 0x61 + (n - 26);
      } else if (n < 62) {
        return 0x30 + (n - 52);
      } else if (n == 62) {
        return 0x2b;
      } else if (n == 63) {
        return 0x2f;
      }
      throw 'n:' + n;
    };

    _this.writeByte = function(n) {

      _buffer = (_buffer << 8) | (n & 0xff);
      _buflen += 8;
      _length += 1;

      while (_buflen >= 6) {
        writeEncoded(_buffer >>> (_buflen - 6) );
        _buflen -= 6;
      }
    };

    _this.flush = function() {

      if (_buflen > 0) {
        writeEncoded(_buffer << (6 - _buflen) );
        _buffer = 0;
        _buflen = 0;
      }

      if (_length % 3 != 0) {
        // padding
        var padlen = 3 - _length % 3;
        for (var i = 0; i < padlen; i += 1) {
          _base64 += '=';
        }
      }
    };

    _this.toString = function() {
      return _base64;
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // base64DecodeInputStream
  //---------------------------------------------------------------------

  var base64DecodeInputStream = function(str) {

    var _str = str;
    var _pos = 0;
    var _buffer = 0;
    var _buflen = 0;

    var _this = {};

    _this.read = function() {

      while (_buflen < 8) {

        if (_pos >= _str.length) {
          if (_buflen == 0) {
            return -1;
          }
          throw 'unexpected end of file./' + _buflen;
        }

        var c = _str.charAt(_pos);
        _pos += 1;

        if (c == '=') {
          _buflen = 0;
          return -1;
        } else if (c.match(/^\s$/) ) {
          // ignore if whitespace.
          continue;
        }

        _buffer = (_buffer << 6) | decode(c.charCodeAt(0) );
        _buflen += 6;
      }

      var n = (_buffer >>> (_buflen - 8) ) & 0xff;
      _buflen -= 8;
      return n;
    };

    var decode = function(c) {
      if (0x41 <= c && c <= 0x5a) {
        return c - 0x41;
      } else if (0x61 <= c && c <= 0x7a) {
        return c - 0x61 + 26;
      } else if (0x30 <= c && c <= 0x39) {
        return c - 0x30 + 52;
      } else if (c == 0x2b) {
        return 62;
      } else if (c == 0x2f) {
        return 63;
      } else {
        throw 'c:' + c;
      }
    };

    return _this;
  };

  //---------------------------------------------------------------------
  // gifImage (B/W)
  //---------------------------------------------------------------------

  var gifImage = function(width, height) {

    var _width = width;
    var _height = height;
    var _data = new Array(width * height);

    var _this = {};

    _this.setPixel = function(x, y, pixel) {
      _data[y * _width + x] = pixel;
    };

    _this.write = function(out) {

      //---------------------------------
      // GIF Signature

      out.writeString('GIF87a');

      //---------------------------------
      // Screen Descriptor

      out.writeShort(_width);
      out.writeShort(_height);

      out.writeByte(0x80); // 2bit
      out.writeByte(0);
      out.writeByte(0);

      //---------------------------------
      // Global Color Map

      // black
      out.writeByte(0x00);
      out.writeByte(0x00);
      out.writeByte(0x00);

      // white
      out.writeByte(0xff);
      out.writeByte(0xff);
      out.writeByte(0xff);

      //---------------------------------
      // Image Descriptor

      out.writeString(',');
      out.writeShort(0);
      out.writeShort(0);
      out.writeShort(_width);
      out.writeShort(_height);
      out.writeByte(0);

      //---------------------------------
      // Local Color Map

      //---------------------------------
      // Raster Data

      var lzwMinCodeSize = 2;
      var raster = getLZWRaster(lzwMinCodeSize);

      out.writeByte(lzwMinCodeSize);

      var offset = 0;

      while (raster.length - offset > 255) {
        out.writeByte(255);
        out.writeBytes(raster, offset, 255);
        offset += 255;
      }

      out.writeByte(raster.length - offset);
      out.writeBytes(raster, offset, raster.length - offset);
      out.writeByte(0x00);

      //---------------------------------
      // GIF Terminator
      out.writeString(';');
    };

    var bitOutputStream = function(out) {

      var _out = out;
      var _bitLength = 0;
      var _bitBuffer = 0;

      var _this = {};

      _this.write = function(data, length) {

        if ( (data >>> length) != 0) {
          throw 'length over';
        }

        while (_bitLength + length >= 8) {
          _out.writeByte(0xff & ( (data << _bitLength) | _bitBuffer) );
          length -= (8 - _bitLength);
          data >>>= (8 - _bitLength);
          _bitBuffer = 0;
          _bitLength = 0;
        }

        _bitBuffer = (data << _bitLength) | _bitBuffer;
        _bitLength = _bitLength + length;
      };

      _this.flush = function() {
        if (_bitLength > 0) {
          _out.writeByte(_bitBuffer);
        }
      };

      return _this;
    };

    var getLZWRaster = function(lzwMinCodeSize) {

      var clearCode = 1 << lzwMinCodeSize;
      var endCode = (1 << lzwMinCodeSize) + 1;
      var bitLength = lzwMinCodeSize + 1;

      // Setup LZWTable
      var table = lzwTable();

      for (var i = 0; i < clearCode; i += 1) {
        table.add(String.fromCharCode(i) );
      }
      table.add(String.fromCharCode(clearCode) );
      table.add(String.fromCharCode(endCode) );

      var byteOut = byteArrayOutputStream();
      var bitOut = bitOutputStream(byteOut);

      // clear code
      bitOut.write(clearCode, bitLength);

      var dataIndex = 0;

      var s = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;

      while (dataIndex < _data.length) {

        var c = String.fromCharCode(_data[dataIndex]);
        dataIndex += 1;

        if (table.contains(s + c) ) {

          s = s + c;

        } else {

          bitOut.write(table.indexOf(s), bitLength);

          if (table.size() < 0xfff) {

            if (table.size() == (1 << bitLength) ) {
              bitLength += 1;
            }

            table.add(s + c);
          }

          s = c;
        }
      }

      bitOut.write(table.indexOf(s), bitLength);

      // end code
      bitOut.write(endCode, bitLength);

      bitOut.flush();

      return byteOut.toByteArray();
    };

    var lzwTable = function() {

      var _map = {};
      var _size = 0;

      var _this = {};

      _this.add = function(key) {
        if (_this.contains(key) ) {
          throw 'dup key:' + key;
        }
        _map[key] = _size;
        _size += 1;
      };

      _this.size = function() {
        return _size;
      };

      _this.indexOf = function(key) {
        return _map[key];
      };

      _this.contains = function(key) {
        return typeof _map[key] != 'undefined';
      };

      return _this;
    };

    return _this;
  };

  var createDataURL = function(width, height, getPixel) {
    var gif = gifImage(width, height);
    for (var y = 0; y < height; y += 1) {
      for (var x = 0; x < width; x += 1) {
        gif.setPixel(x, y, getPixel(x, y) );
      }
    }

    var b = byteArrayOutputStream();
    gif.write(b);

    var base64 = base64EncodeOutputStream();
    var bytes = b.toByteArray();
    for (var i = 0; i < bytes.length; i += 1) {
      base64.writeByte(bytes[i]);
    }
    base64.flush();

    return 'data:image/gif;base64,' + base64;
  };

  //---------------------------------------------------------------------
  // returns qrcode function.

  return qrcode;
}();

// multibyte support
!function() {

  qrcode.stringToBytesFuncs['UTF-8'] = function(s) {
    // http://stackoverflow.com/questions/18729405/how-to-convert-utf8-string-to-byte-array
    function toUTF8Array(str) {
      var utf8 = [];
      for (var i=0; i < str.length; i++) {
        var charcode = str.charCodeAt(i);
        if (charcode < 0x80) utf8.push(charcode);
        else if (charcode < 0x800) {
          utf8.push(0xc0 | (charcode >> 6),
              0x80 | (charcode & 0x3f));
        }
        else if (charcode < 0xd800 || charcode >= 0xe000) {
          utf8.push(0xe0 | (charcode >> 12),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
        // surrogate pair
        else {
          i++;
          // UTF-16 encodes 0x10000-0x10FFFF by
          // subtracting 0x10000 and splitting the
          // 20 bits of 0x0-0xFFFFF into two halves
          charcode = 0x10000 + (((charcode & 0x3ff)<<10)
            | (str.charCodeAt(i) & 0x3ff));
          utf8.push(0xf0 | (charcode >>18),
              0x80 | ((charcode>>12) & 0x3f),
              0x80 | ((charcode>>6) & 0x3f),
              0x80 | (charcode & 0x3f));
        }
      }
      return utf8;
    }
    return toUTF8Array(s);
  };

}();

    /**
     * Render one byte-mode QR as a standalone inline SVG string. Error
     * correction M + automatic version is enough for a token URL, and a pure
     * URL payload keeps the phone side free to scan with a normal camera.
     */
    function qrSvg(text, pixelSize = 200) {
      const qr = qrcode(0, 'M')
      qr.addData(String(text))
      qr.make()
      const modules = qr.getModuleCount()
      const quiet = 4
      const scale = Math.max(2, Math.floor(pixelSize / (modules + quiet * 2)))
      const dimension = (modules + quiet * 2) * scale
      const parts = []
      for (let row = 0; row < modules; row += 1) {
        for (let column = 0; column < modules; column += 1) {
          if (qr.isDark(row, column)) {
            parts.push(`M${(column + quiet) * scale} ${(row + quiet) * scale}h${scale}v${scale}h-${scale}z`)
          }
        }
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${dimension}" height="${dimension}" viewBox="0 0 ${dimension} ${dimension}" role="img"><rect width="${dimension}" height="${dimension}" fill="#ffffff"/><path d="${parts.join('')}" fill="#000000"/></svg>`
    }
    // ---- END embedded QR encoder ----

    /** Human byte size: B / KB / MB / GB with one decimal above bytes. */
    function formatBytes(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return '0 B'
      const units = ['B', 'KB', 'MB', 'GB', 'TB']
      let index = 0
      let scaled = value
      while (scaled >= 1024 && index < units.length - 1) {
        scaled /= 1024
        index += 1
      }
      return `${index === 0 ? Math.round(scaled) : scaled.toFixed(1)} ${units[index]}`
    }

    /** Transfer rate for the peer row; null when the sample has no traffic. */
    function formatRate(bytesPerSecond) {
      const value = Number(bytesPerSecond)
      if (!Number.isFinite(value) || value <= 0) return null
      return `${formatBytes(value)}/s`
    }

    /** One peer's rate line, or null while no two snapshots have been compared. */
    function rateText(peer, t) {
      if (!peer?.rate) return null
      return fill(t('peerRateValue'), {
        received: formatRate(peer.rate.receivedBps) ?? '0 B/s',
        sent: formatRate(peer.rate.sentBps) ?? '0 B/s',
      })
    }

    /** Fetch one panel route; `force` bypasses the Host transfer cache. */
    async function getJson(path, params = {}, force = false) {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) query.set(key, String(value))
      }
      if (force) query.set('force', '1')
      const suffix = query.toString()
      const response = await fetch(`/account-mesh/api/${path}${suffix ? `?${suffix}` : ''}`, { headers: { accept: 'application/json' } })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
      return body
    }

    /** Hover/focus affordances the inline style objects cannot express. */
    const PANEL_CSS = `
      /* The head's inset matches the tree pane's own headings: the pane adds
         8px of frame padding and its head adds 10px, so this title starts at
         the same x as the "会话" title below it. */
      .am-panel-head { padding: 12px 16px; padding-inline-start: 18px; }
      /* macOS desktop: the main panel can reach the top-left corner while the
         sidebar is collapsed, so the head yields the traffic-light band. The
         clearance adds to the heading inset instead of stacking on the whole
         shorthand, and the rule stays inert on every other platform. */
      html[data-platform="darwin"] .am-panel-head {
        padding-top: var(--dsh-frame-top-clearance, 0px);
        padding-inline-start: calc(var(--dsh-frame-leading-clearance, 0px) + 18px);
      }
      .am-button { background: var(--dsw-alias-bg-layer-1); }
      .am-copy { background: var(--dsw-alias-bg-layer-1); }
      .am-tab { background: var(--dsw-alias-bg-layer-1); }
      .am-tab-active, .am-tree-row-active { background: var(--dsw-alias-interactive-bg-hover); }
      .am-filter-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .am-tree-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .am-tree-row:has(.am-tree-button:focus-visible) { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .am-tree-button:focus-visible { outline: none; }
      .am-button:hover, .am-tab:hover, .am-copy:hover, .am-reasoning-toggle:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .am-button-primary:hover { filter: brightness(1.08); }
      .am-button:focus-visible, .am-tab:focus-visible, .am-copy:focus-visible, .am-reasoning-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .am-splitter:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .am-splitter:hover .am-splitter-line, .am-splitter[data-dragging] .am-splitter-line { background: var(--dsw-alias-brand-primary); width: 2px; }
      .am-splitter:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
      /* The copy button floats over the row's right edge instead of occupying
         flow space, so the title keeps the full width the rest of the time.
         Tab focus still reaches it: focus-within reveals it, and the meta only
         steps aside while the row is hovered or focused. */
      .am-avatar { display:inline-grid;place-items:center;background:var(--dsw-alias-bg-secondary,#71778933);font-size:11px;font-weight:600 }
      .am-tag-control { flex:none }
      .am-tag-popup { position:absolute;right:4px;top:100%;z-index:12;background:var(--dsw-alias-bg-layer-1,Canvas);color:var(--dsw-alias-label-primary,CanvasText);border:1px solid var(--dsw-alias-border-l2,#8885);border-radius:8px;padding:8px;box-shadow:0 4px 18px #0002;display:grid;gap:6px }
      .am-tag-board { left:4px;max-height:50vh;overflow:auto }
      .am-tag-heading,.am-tag-wrap,.am-tag-board form { display:flex;align-items:center;gap:5px;flex-wrap:wrap }
      .am-tag-heading { justify-content:space-between }
      .am-tag-board section>strong { font-size:11px;display:block;margin:5px 0;color:var(--dsw-alias-label-secondary) }
      .am-tag-pair { display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-start }
      .am-tag-pair > section { flex:0 1 auto;min-width:0;max-width:100% }
      .am-tag-pair > section > strong { display:inline-block;margin:0 5px 0 0;vertical-align:middle }
      .am-tag-pair > section .am-tag-wrap { display:inline-flex;vertical-align:middle }
      .am-time-basis-menu { position:fixed;z-index:90;min-width:160px;display:flex;flex-direction:column;gap:2px;padding:6px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent,0 4px 18px #0002) }
      .am-batch-overlay { position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;padding:16px }
      .am-batch-dialog { background:var(--dsw-alias-bg-primary,#fff);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2,#8884);border-radius:8px;padding:12px;min-width:280px;max-width:460px;max-height:75vh;overflow:auto;display:flex;flex-direction:column;gap:6px }
      .am-batch-head { display:flex;align-items:center;justify-content:space-between;gap:8px }
      .am-batch-row { display:flex;align-items:center;gap:6px;flex-wrap:wrap }
      .am-batch-state { opacity:.65;font-size:11px }
      .am-batch-hint { opacity:.75;font-size:12px }
      .am-batch-form { display:flex;align-items:center;gap:5px;flex-wrap:wrap }
      .am-tag-chip { cursor:pointer;display:inline-grid;place-items:center;min-width:26px;min-height:25px;border-radius:6px;background:transparent;color:inherit;border:1px solid transparent }
      .am-tag-chip[aria-pressed=true] { border-color:var(--dsw-alias-border-primary,#8886);background:var(--dsw-alias-bg-secondary,#8882) }
      .am-tag-chip[aria-pressed=false] { opacity:.5 }
      .am-tag-board [draggable=true] { cursor:grab }
      .am-row-tags { position:relative }
      .am-row-tags summary { cursor:pointer;list-style:none }
      .am-row-tags .am-tag-popup { width:max-content;max-width:200px }
      .am-row-tags label { display:flex;gap:5px;align-items:center }
      .am-tree-row:has(.am-row-tags[open]) { z-index:9 }
      .am-tree-row:has(.am-row-tags[open]) .am-tree-actions { opacity:1;pointer-events:auto }
      .am-tree-actions { opacity: 0; pointer-events: none; transition: opacity 120ms ease; }
      .am-tree-row:hover .am-tree-actions, .am-tree-row:focus-within .am-tree-actions { opacity: 1; pointer-events: auto; }
      .am-tree-row:hover .am-tree-meta, .am-tree-row:focus-within .am-tree-meta { padding-right: 30px; }
      /* The child-session fold toggle sits in flow beside the meta instead of
         over the row. At rest it collapses to zero width and zero padding, so
         the row reads exactly like a row without children; on hover or focus it
         expands to the same size as the compact copy button it sits next to.
         Width (not opacity) drives the reveal, so the button never covers the
         title, and the meta shifts left only while the button is shown. */
      .am-tree-inline-actions { max-width: 0; overflow: hidden; margin-left: 0; transition: max-width 120ms ease, margin-left 120ms ease; }
      .am-tree-inline-actions > .am-subtree-toggle { opacity: 0; pointer-events: none; transition: opacity 120ms ease; }
      .am-tree-row:hover .am-tree-inline-actions,
      .am-tree-row:focus-within .am-tree-inline-actions { max-width: 44px; margin-left: 6px; }
      .am-tree-row:hover .am-tree-inline-actions > .am-subtree-toggle,
      .am-tree-row:focus-within .am-tree-inline-actions > .am-subtree-toggle { opacity: 1; pointer-events: auto; }
      /* Child-session subtree: a fold line drawn in the indent gutter keeps the
         parent-child relation readable without extra glyphs in the rows. */
      .am-tree-sub { position: relative; }
      .am-tree-sub::before {
        content: ''; position: absolute; left: 20px; top: 0; bottom: 10px;
        border-left: 1px solid var(--dsw-alias-border-l2);
      }
      /* Only a label wider than its box scrolls: the inner text keeps its full
         width (no ellipsis) and slides left until its end is visible. The
         overflow flag is measured on hover, so short labels never animate.
         The travel distance is written inline per row (--am-marquee-travel, px)
         and the duration is travel / MARQUEE_PX_PER_SECOND, so every label moves
         at the same velocity no matter how long it is. */
      .am-tree-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .am-tree-name > .am-tree-text { display: inline-block; white-space: nowrap; }
      .am-tree-row:hover .am-tree-name[data-overflow] { text-overflow: clip; }
      .am-tree-row:hover .am-tree-name[data-overflow] > .am-tree-text {
        animation: am-marquee-text var(--am-marquee-duration, 6s) linear infinite alternate;
      }
      @keyframes am-marquee-text {
        from { transform: translateX(0); }
        to { transform: translateX(calc(-1 * var(--am-marquee-travel, 0px))); }
      }
      @media (prefers-reduced-motion: reduce) {
        .am-tree-row:hover .am-tree-name[data-overflow],
        .am-tree-row:hover .am-tree-name[data-overflow] > .am-tree-text { animation: none; }
      }
    `

    function useMeshState() {
      const [state, setState] = React.useState({ data: null, error: null })
      // The polling load is also exposed as `refresh`, so a mutation can pull
      // the new state immediately instead of waiting for the next tick.
      const refreshRef = React.useRef(null)
      // Previous snapshot counters: connectivity rate is the difference between
      // two /api/state polls over the elapsed time (protocol unchanged).
      const previousRef = React.useRef(null)
      React.useEffect(() => {
        let alive = true
        let timer
        const fetchState = async () => {
          try {
            const response = await fetch('/account-mesh/api/state', { headers: { accept: 'application/json' } })
            const body = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
            const at = Date.now()
            const previous = previousRef.current
            const nextCounters = new Map()
            const elapsedMs = previous ? at - previous.at : 0
            const peers = (Array.isArray(body.peers) ? body.peers : []).map(peer => {
              const transfer = peer.transfer
              if (!transfer || !peer.deviceId) return peer
              const counters = {
                sent: Number(transfer.sentBytes) || 0,
                received: Number(transfer.receivedBytes) || 0,
              }
              nextCounters.set(peer.deviceId, counters)
              const before = previous?.counters?.get(peer.deviceId)
              const kept = previous?.rates?.get(peer.deviceId) ?? null
              // A quick refresh (mutation → refresh) reuses the last sample
              // instead of reporting a spike over a few milliseconds.
              if (!before || elapsedMs < 500) return kept ? { ...peer, rate: kept } : peer
              const sent = counters.sent - before.sent
              const received = counters.received - before.received
              // A rebuilt link starts its counters at zero; a negative delta is
              // "unknown", never a negative rate.
              if (sent < 0 || received < 0) return peer
              const rate = { sentBps: (sent * 1000) / elapsedMs, receivedBps: (received * 1000) / elapsedMs, at }
              return { ...peer, rate }
            })
            const rates = new Map()
            for (const peer of peers) if (peer.rate) rates.set(peer.deviceId, peer.rate)
            previousRef.current = { at, counters: nextCounters, rates }
            if (alive) setState({ data: { ...body, peers }, error: null })
          } catch (error) {
            if (alive) setState(current => ({ data: current.data, error: error.message }))
          }
        }
        const load = async () => {
          await fetchState()
          if (alive) timer = setTimeout(load, 2500)
        }
        refreshRef.current = fetchState
        load()
        return () => {
          alive = false
          clearTimeout(timer)
        }
      }, [])
      return { data: state.data, error: state.error, refresh: () => refreshRef.current?.() }
    }

    function post(path, body) {
      return fetch(`/account-mesh/api/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then(async response => {
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`)
        return payload
      })
    }

    function Chip({ tone = 'off', children }) {
      return h('span', { style: styles.chip(tone) }, children)
    }

    function Field({ label, children }) {
      return h('div', { style: { ...styles.row, alignItems: 'flex-start', marginTop: '4px' } },
        h('span', { style: styles.label }, label),
        h('span', { style: styles.value }, children))
    }

    function statusLabel(t, status) {
      if (status === 'ready') return t('ready')
      if (status === 'disabled') return t('disabled')
      if (status === 'signed-out') return t('signedOut')
      return t('starting')
    }

    function formatTime(ms) {
      if (!ms) return ''
      try {
        return new Date(ms).toLocaleString()
      } catch {
        return String(ms)
      }
    }

    /** Compact age like DSH: just now / N min / N h / N d. Full date stays in the hover tooltip. */
    function formatRelative(ms, t) {
      if (!ms) return ''
      const seconds = Math.max(0, Math.round((Date.now() - ms) / 1000))
      if (seconds < 60) return t('justNow')
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return fill(t('minutesAgo'), { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return fill(t('hoursAgo'), { n: hours })
      return fill(t('daysAgo'), { n: Math.floor(hours / 24) })
    }

    /** Last path segment for display; the full path stays in the hover tooltip. */
    function lastSegment(pathText) {
      const text = String(pathText ?? '').replace(/[\\/]+$/, '')
      const parts = text.split(/[\\/]/)
      return parts[parts.length - 1] || text
    }

    /** Multi-line hover tooltip: one label/value pair per line. */
    function detailText(pairs) {
      return pairs.filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) => `${label}: ${value}`).join('\n')
    }

    /** Peer hover details, mirroring the settings page peer card. */
    function peerDetail(peer, t) {
      const source = peer.source === 'subaccount' ? t('tagSub') : peer.source === 'tailnet' ? t('peerSourceTailnet') : peer.source === 'local' ? t('peerSourceLocal') : peer.source === 'trusted' ? t('peerSourceTrusted') : t('peerSourceLan')
      return detailText([
        [t('peerDetails'), peer.name || peer.shortId],
        [t('peerIdLabel'), peer.deviceId],
        [t('peerOnlineLabel'), peer.online ? `${t('peerOnlineValue')}${peer.verified ? ` · ${t('peerVerifiedValue')}` : ''}` : t('peerOfflineValue')],
        [t('peerSourceLabel'), source],
        [t('peerAddressLabel'), peer.address],
        [t('peerRttLabel'), peer.rttMs != null ? `${peer.rttMs} ms` : null],
        [t('peerDeviceTypeLabel'), peer.deviceType === 'phone' ? t('devicePhone') : peer.deviceType === 'desktop' ? t('deviceDesktop') : null],
        [t('peerRateLabel'), rateText(peer, t)],
        [t('peerViaLabel'), peer.via === 'ticket' ? t('trustViaTicket') : peer.via === 'manual' ? t('trustViaManual') : peer.via === 'account' ? t('trustViaAccount') : null],
        [t('peerTicketExpiresLabel'), peer.via === 'ticket' && peer.expiresAt ? formatTime(peer.expiresAt) : null],
        [t('peerTaglessLabel'), peer.tagless ? t('peerTaglessValue') : null],
        [t('peerFingerprintLabel'), peer.fingerprint],
        [t('peerPairCodeLabel'), peer.pairCode],
        [t('peerVersionLabel'), peer.version ?? null],
        [t('peerTrustedAtLabel'), peer.trustedAt ? formatTime(peer.trustedAt) : null],
        [t('peerLastSeenLabel'), peer.lastSeenAt ? formatTime(peer.lastSeenAt) : null],
        [t('peerWorkspacesLabel'), (peer.workspaces ?? []).length],
        [t('peerSessionsLabel'), (peer.workspaces ?? []).reduce((sum, workspace) => sum + (workspace.sessions?.length ?? 0), 0)],
        [t('transferLabel'), peer.transfer
          ? fill(t('transferValue'), { received: formatBytes(peer.transfer.receivedBytes), sent: formatBytes(peer.transfer.sentBytes), calls: peer.transfer.calls })
          : null],
      ])
    }

    /** Workspace hover details: full path, session count, summed known data volume. */
    function workspaceDetail(workspace, t) {
      const sessions = workspace.sessions ?? []
      const known = sessions.filter(session => session.totalBytes != null)
      return detailText([
        [t('sessionCwdLabel'), workspace.path ?? workspace.title],
        [t('peerSessionsLabel'), sessions.length],
        [t('sessionBytesLabel'), known.length > 0 ? formatBytes(known.reduce((sum, session) => sum + session.totalBytes, 0)) : null],
      ])
    }

    /**
     * Session hover details: full title, id, cwd, created time, live state,
     * data volume, and the parent/child relation when the session has one.
     */
    function sessionDetail(session, t, totals, relation) {
      const total = totals?.totalBytes ?? session.totalBytes
      return detailText([
        [t('untitled'), session.title || t('untitled')],
        [t('sessionIdLabelShort'), session.id],
        [t('sessionCwdLabel'), session.cwd],
        [t('sessionCreatedLabel'), session.createdAt ? formatTime(session.createdAt) : null],
        [t('sessionUpdatedLabel'), session.updatedAt ? formatTime(session.updatedAt) : null],
        [t('sessionLiveLabel'), session.live ? t('sessionLiveValue') : null],
        [t('sessionBytesLabel'), total != null ? formatBytes(total) : null],
        // detailText drops a pair whose value is empty, so every relation line
        // keeps a fixed label and puts the presence test on the value column:
        // a null label would otherwise print as "null: ...".
        [t('childSessionsLabel'),
          relation?.parentId ? `${t('sessionIdLabelShort')}: ${relation.parentId}${relation.parentTitle ? ` · ${relation.parentTitle}` : ''}` : null],
        [t('sessionIdLabelShort'),
          relation?.parentId ? childSessionLabel(session, t) : null],
        [t('childSessionsLabel'),
          relation?.children?.length ? fill(t('childSessionsCount'), { n: relation.children.length }) : null],
      ])
    }

    /**
     * What a DSH `parentSession` header field means on a session row.
     * Child sessions (subagent runs, including Agent Teams shared-task-board
     * teammates: DSH creates teammates with the subagent tools, so a teammate
     * is an ordinary subagent session with `parentSession` set) point at their
     * direct creator; `origin: 'subagent'` tags those headers. A seeded fork
     * (continue/fork of a session) carries `parentSession` and `isSeeded` but no
     * `origin`, so it is not a subagent child even though it shares the field.
     * `origin` is optional here because older peers' sessions/list may omit it;
     * with the key absent, a row is treated as a child session rather than
     * asserting which kind it is. An explicit `origin: null` means the header
     * had no origin, which is exactly the seeded-fork case, so it is not a child
     * kind at all.
     */
    function childSessionKind(session) {
      if (session.origin === 'subagent') return 'subagent'
      if (Object.hasOwn(session, 'origin')) return null
      return 'child'
    }

    /**
     * One line naming what a child session is: the subagent kind (which is also
     * how Agent Teams teammates are created — a teammate is an ordinary
     * subagent session from its Team Lead), or the neutral child kind when the
     * peer does not report `origin`. A teammate cannot be told apart from a
     * plain subagent from `sessions/list` alone, because Team mode is recorded
     * on the root session, not on the child header.
     */
    function childSessionLabel(session, t) {
      const kind = childSessionKind(session)
      if (kind === 'subagent') return t('subagentSessionTag')
      if (kind === 'child') return t('childSessionsLabel')
      return null
    }

    /** Main session: the tree's top-level row, with no parent session id. */
    function isMainSession(session) {
      const parentId = session.parentSessionId
      return parentId === null || parentId === undefined || parentId === ''
    }

    /**
     * Index a peer's sessions by their direct parent. Every child points at its
     * exact creator, so nesting follows the `parentSessionId` chain as deep as
     * the chain goes. A child whose parent is not in this peer's sessions is
     * left unindexed: it stays a plain top-level session under its own cwd, so
     * a session never disappears from the tree.
     */
    function indexChildSessions(sessions) {
      const present = new Map(sessions.map(session => [session.id, session]))
      const childrenOf = new Map()
      for (const session of sessions) {
        const parentId = session.parentSessionId
        if (isMainSession(session) || !present.has(parentId)) continue
        const siblings = childrenOf.get(parentId) ?? []
        siblings.push(session)
        childrenOf.set(parentId, siblings)
      }
      for (const siblings of childrenOf.values()) siblings.sort(compareSessions)
      return childrenOf
    }

    /**
     * Rows of one peer's workspace tree. Main sessions keep their workspace
     * placement; child sessions leave the workspace's flat list and hang under
     * their parent instead, so a child whose cwd differs from its parent's (and
     * therefore grouped into another workspace) still appears under the parent
     * rather than as a separate top-level row. A workspace keeps a row only when
     * it owns at least one main session; the parent's own row count includes its
     * descendants.
     */
    function buildWorkspaceTree(workspace, workspaces, childrenOf, keep, promoteChildMatches = false, timeBasis = 'updated') {
      // /api/tree carries bare workspace nodes; the panel's entries wrap one as
      // `entry.workspace`. Both shapes resolve to the same id/path pair.
      const pathOf = new Map(workspaces.map(entry => {
        const node = entry.workspace ?? entry
        return [node.id, node.path ?? null]
      }))
      /**
       * Does a search hit sit anywhere below this session? When a query matches a
       * child session, the matched row alone would lose its host: the tree only
       * nests children under a rendered parent, so every ancestor has to come
       * back as a host row and open up to the hit, keeping the normal
       * device → workspace → main session → child session chain.
       */
      const matchesBelow = (session, seen) => {
        if (seen.has(session.id)) return false
        seen.add(session.id)
        return (childrenOf.get(session.id) ?? []).some(child =>
          keep(child) || matchesBelow(child, seen))
      }
      const hostsHit = session => promoteChildMatches && matchesBelow(session, new Set())
      const keepRow = session => keep(session) || hostsHit(session)
      const treeOf = (parentId, depth, seen) => {
        if (seen.has(parentId)) return []
        seen.add(parentId)
        return (childrenOf.get(parentId) ?? [])
          .filter(child => keepRow(child))
          .map(child => ({
            session: child,
            depth,
            path: child.cwd ?? pathOf.get(workspace.id) ?? null,
            // A parent opened only because a descendant matched must show that
            // hit without a manual fold; an explicit collapse still wins there.
            forceOpen: hostsHit(child),
            children: treeOf(child.id, depth + 1, seen),
          }))
      }
      // A main session owns a top-level row. An orphan child (its parent is not
      // in the peer's list) has no host row, so it stays a plain session row in
      // its own workspace instead of vanishing from the tree; a child with a
      // present parent is never listed here, only under that parent.
      const rows = [...(workspace.sessions ?? [])]
        .filter(session => isMainSession(session) || !childrenOf.has(session.parentSessionId))
        .sort((left, right) => compareSessions(left, right, timeBasis))
        .map(session => ({
          session,
          depth: 2,
          path: session.cwd ?? pathOf.get(workspace.id) ?? null,
          forceOpen: hostsHit(session),
          children: isMainSession(session) ? treeOf(session.id, 3, new Set()) : [],
        }))
      // Text and date filters keep only matching rows. A date bucket tests main
      // sessions alone: a parent whose createdAt falls outside the window keeps
      // no row, so its children lose their host and are hidden with it. A text
      // hit on a descendant is the exception (see `hostsHit`).
      return rows.filter(node => keepRow(node.session))
    }

    /** Descendants in a folded subtree, parents before their children. */
    function descendantSessions(treeOf) {
      const rows = []
      const walk = (node) => {
        rows.push(node.session)
        for (const child of node.children) walk(child)
      }
      for (const node of treeOf) walk(node)
      return rows
    }

    function fill(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) => (values[key] === undefined ? match : String(values[key])))
    }

    /** Known byte total for a session: runtime totals win over the tree payload. */
    function sessionBytes(session, totals, peer) {
      const known = totals?.get?.(rowTagKey(peer,session.id))?.totalBytes ?? session.totalBytes
      if (known === null || known === undefined) return null
      return Number(known) || 0
    }

    /**
     * Empty, title-less, zero-byte sessions are pure noise: hide them. A session
     * with content (a known byte total above zero) stays visible even when the
     * peer has not produced a title yet.
     */
    function isVisibleSession(session, totals, t, peer) {
      const title = String(session.title ?? '').trim()
      if (title !== '' && title !== t('untitled')) return true
      const bytes = sessionBytes(session, totals, peer)
      return bytes !== null && bytes > 0
    }

    /** Time used by sorting, relative labels, and the date filter for one basis. */
    function sessionTime(session, timeBasis = 'updated') {
      if (timeBasis === 'created') return Number(session.createdAt) || 0
      return Number(session.updatedAt) || Number(session.createdAt) || 0
    }

    /** Pinned (when the peer reports it) first, then live, then newest. */
    function compareSessions(left, right, timeBasis = 'updated') {
      const pinned = (right.pinned === true ? 1 : 0) - (left.pinned === true ? 1 : 0)
      if (pinned !== 0) return pinned
      const live = (right.live === true ? 1 : 0) - (left.live === true ? 1 : 0)
      if (live !== 0) return live
      return sessionTime(right, timeBasis) - sessionTime(left, timeBasis)
    }

    const SESSION_FILTER_DAYS = [0, 1, 3, 7]
    // The filter dropdown's stable DOM id; the trigger points its
    // `aria-controls` at this one group. The overflow list below the row gets
    // its own id for the same reason.
    const FILTER_MENU_ID = 'am-filter-menu'
    const FILTER_MORE_ID = 'am-filter-more'
    // The filter row never wraps. Below this pane width the date buckets and the
    // clear action move into the "…" overflow list; at or above it they fit on
    // one line beside the query box, the overflow trigger, and the switch menu.
    const FILTER_BAR_INLINE_MIN_WIDTH = 520
    const DAY_MS = 86_400_000

    /**
     * Start of the local calendar day for `ms`; one day is today, larger windows
     * roll back that many 24-hour periods. The date test uses the browser time
     * zone, never a UTC day boundary, and runs only on main sessions.
     */
    function sessionDateFloor(days, now) {
      if (days <= 1) return new Date(now).setHours(0, 0, 0, 0)
      return now - days * DAY_MS
    }

    /**
     * Session-tree filter: text query (title / session id / device name) plus a
     * date bucket (all / today / last 3 days / last 7 days). Date buckets test
     * main sessions only (`parentSessionId` empty); a child rides along with its
     * parent, so it is never date-filtered, and a device-name hit admits every
     * main session under that peer.
     *
     * Exact mode: a query with commas and no spaces is a list of
     * `peer/session-id` (or bare `session-id`) tokens, matched by identity only.
     * "Jump to linked sessions" writes that form, so the jump lands on exactly
     * the linked rows.
     */
    function createSessionFilter({ query, dateBucket, dateDays = dateBucket, now, forceExact = false, timeBasis = 'updated' }) {
      const raw = String(query ?? '').trim()
      // Codex deeplinks carry slashes; extract the thread id so the panel
      // searches by title/id instead of misreading it as an exact peer/id token.
      const codexThread = raw.match(/^codex:\/\/threads\/([0-9a-f-]{36})(?:[/?#].*)?$/i)?.[1] ?? null
      const needle = (codexThread ?? raw).toLowerCase()
      const matchesText = value => String(value ?? '').toLowerCase().includes(needle)
      /** Date bucket test for a main session: local-day floor for today, rolling windows otherwise. */
      const matchesDate = session => sessionDateFloor(dateDays, now) <= sessionTime(session, timeBasis)
      /** Does this peer's own identity (name / shortId / deviceId) match the query? */
      const peerMatches = peer => matchesText(peer.name) || matchesText(peer.shortId) || matchesText(peer.deviceId)
      // A comma list is the documented exact form, and a single `peer/id`
      // token (a one-item jump) carries a slash; both without spaces are
      // identity searches. A plain spaced query stays a substring search so
      // ordinary searches are never misread as exact mode.
      const exact = forceExact || (!codexThread && !/\s/.test(raw) && (raw.includes(',') || raw.includes('/')))
      const tokens = exact ? raw.split(',').map(token => token.trim()).filter(token => token !== '') : []
      /** Does one exact token name this session? `peer/id` also pins the device. */
      const matchesToken = (token, session, peer) => {
        const slash = token.indexOf('/')
        const id = String(session.id ?? '')
        if (slash < 0) return id === token || id.startsWith(token)
        const peerPart = token.slice(0, slash).toLowerCase()
        const idPart = token.slice(slash + 1)
        const peerHit = [peer?.deviceId, peer?.shortId, peer?.name].some(value => String(value ?? '').toLowerCase() === peerPart)
        return peerHit && (id === idPart || id.startsWith(idPart))
      }
      /**
       * Session-row test. The date bucket applies to main sessions only; a child
       * session rides along with its parent and is not date-filtered. Text
       * applies to every row; a device-name hit lets every main session under
       * that peer through. Exact mode ignores the date bucket and never admits a
       * whole device by name.
       */
      const matchesSession = (session, peer, isMainRow) => {
        if (exact) return tokens.some(token => matchesToken(token, session, peer))
        if (isMainRow && dateBucket > 0 && !matchesDate(session)) return false
        if (needle === '') return true
        if (matchesText(session.title) || matchesText(session.id)) return true
        return peerMatches(peer) && isMainRow
      }
      /**
       * Keep test for the shared tree builder (`buildWorkspaceTree`). Main
       * sessions take both filters; child sessions skip the date bucket, and a
       * device-name hit never promotes a child to a top-level row.
       */
      const keepFor = peer => session => matchesSession(session, peer, isMainSession(session))
      /**
       * A text query that matches a child session pulls its ancestors back as
       * host rows, so a hit never arrives without its device → workspace → main
       * session chain. A date bucket alone does not promote: the windowed-out
       * parent stays hidden and its children with it.
       */
      const promoteChildMatches = exact || needle !== ''
      return {
        active: exact ? tokens.length > 0 : needle !== '' || dateBucket > 0,
        exact,
        tokenCount: tokens.length,
        keepFor,
        promoteChildMatches,
      }
    }

    /** Newest session timestamp in a peer's tree; peers without sessions fall back to last seen. */
    function latestSessionAt(peer, timeBasis = 'updated') {
      let latest = 0
      for (const workspace of peer.workspaces ?? []) {
        for (const session of workspace.sessions ?? []) {
          const at = sessionTime(session, timeBasis)
          if (at > latest) latest = at
        }
      }
      return latest || Number(peer.lastSeenAt) || 0
    }

    /** Online peers first by newest session, then offline peers by last seen. */
    function comparePeers(left, right, timeBasis = 'updated') {
      const onlineLeft = left.online === true && !left.error
      const onlineRight = right.online === true && !right.error
      if (onlineLeft !== onlineRight) return onlineLeft ? -1 : 1
      if (onlineLeft) {
        const newest = latestSessionAt(right, timeBasis) - latestSessionAt(left, timeBasis)
        if (newest !== 0) return newest
        return String(left.name ?? left.shortId ?? '').localeCompare(String(right.name ?? right.shortId ?? ''))
      }
      return (Number(right.lastSeenAt) || 0) - (Number(left.lastSeenAt) || 0)
    }

    /** Compact display form for an opaque session id; the copy action keeps the full value. */
    function shortSessionId(id) {
      const text = String(id ?? '')
      return text.length > 18 ? `${text.slice(0, 10)}…${text.slice(-6)}` : text
    }

    /** Inline markdown: bold, italic, inline code and links. */
    function inlineNodes(text) {
      const nodes = []
      const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
      let last = 0
      let match
      while ((match = pattern.exec(text))) {
        if (match.index > last) nodes.push(text.slice(last, match.index))
        const token = match[0]
        if (token.startsWith('**')) nodes.push(h('strong', { key: `b-${match.index}` }, token.slice(2, -2)))
        else if (token.startsWith('*')) nodes.push(h('em', { key: `i-${match.index}` }, token.slice(1, -1)))
        else if (token.startsWith('`')) nodes.push(h('code', { key: `c-${match.index}`, style: styles.inlineCode }, token.slice(1, -1)))
        else {
          const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
          if (link) nodes.push(h('a', { key: `a-${match.index}`, href: link[2], target: '_blank', rel: 'noreferrer', style: styles.link }, link[1]))
          else nodes.push(token)
        }
        last = match.index + token.length
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }

    function isBlockStart(line) {
      return /^\s*```/.test(line) || /^#{1,6}\s+/.test(line) || /^\s*[-*]\s+/.test(line) ||
        /^\s*\d+\.\s+/.test(line) || /^\s*>\s?/.test(line) || /^\s*---+\s*$/.test(line)
    }

    /** Split one markdown table row into cells, honoring escaped pipes and inline code. */
    function splitTableRow(line) {
      const source = String(line ?? '').trim()
      const cells = []
      let current = ''
      let codeRun = 0
      let trailingPipe = false
      let sawPipe = false
      for (let index = 0; index < source.length; index += 1) {
        const char = source[index]
        if (char === '\\' && codeRun === 0 && index + 1 < source.length) {
          const next = source[index + 1]
          if (next === '|') {
            current += '|'
            index += 1
            trailingPipe = false
            continue
          }
          if (next === '\\') {
            current += '\\\\'
            index += 1
            trailingPipe = false
            continue
          }
        }
        if (char === '`') {
          let run = 1
          while (source[index + run] === '`') run += 1
          if (codeRun === 0) codeRun = run
          else if (codeRun === run) codeRun = 0
          current += source.slice(index, index + run)
          index += run - 1
          trailingPipe = false
          continue
        }
        if (char === '|' && codeRun === 0) {
          cells.push(current)
          current = ''
          sawPipe = true
          trailingPipe = true
          continue
        }
        current += char
        trailingPipe = false
      }
      cells.push(current)
      if (cells.length > 1 && cells[0].trim() === '') cells.shift()
      if (trailingPipe && cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop()
      return { cells: cells.map(cell => cell.trim()), sawPipe }
    }

    /** Recognize a GFM table header at `index`; null when the line does not start one. */
    function tableStartAt(lines, index) {
      if (index + 1 >= lines.length) return null
      const header = splitTableRow(lines[index])
      if (!header.sawPipe || header.cells.length === 0) return null
      const delimiter = splitTableRow(lines[index + 1])
      if (!delimiter.sawPipe || delimiter.cells.length !== header.cells.length) return null
      if (!delimiter.cells.every(cell => /^:?-+:?$/.test(cell))) return null
      return {
        header: header.cells,
        aligns: delimiter.cells.map(cell => {
          const left = cell.startsWith(':')
          const right = cell.endsWith(':')
          return left && right ? 'center' : right ? 'right' : left ? 'left' : null
        }),
      }
    }

    /** Render one GFM table: header row, aligned columns, and any body rows. */
    function renderTable(spec, bodyLines, key) {
      const cellStyle = (column, head) => ({
        ...styles.mdTableCell,
        ...(head ? styles.mdTableHeadCell : null),
        ...(spec.aligns[column] ? { textAlign: spec.aligns[column] } : null),
      })
      const rows = [
        h('tr', { key: 'head' }, spec.header.map((cell, column) => h('th', { key: `th-${column}`, style: cellStyle(column, true) }, inlineNodes(cell)))),
      ]
      bodyLines.forEach((line, rowIndex) => {
        const cells = splitTableRow(line).cells
        rows.push(h('tr', { key: `row-${rowIndex}` }, spec.header.map((_, column) => h('td', {
          key: `td-${column}`,
          style: cellStyle(column, false),
        }, inlineNodes(cells[column] ?? '')))))
      })
      return h('div', { key, style: styles.mdTableWrap, className: 'am-md-table-wrap' },
        h('table', { style: styles.mdTable, className: 'am-md-table' },
          h('thead', null, rows[0]),
          rows.length > 1 ? h('tbody', null, rows.slice(1)) : null))
    }

    /** Minimal markdown renderer for assistant text: headings, lists, code, quotes, links, tables. */
    function renderMarkdown(text) {
      const lines = String(text ?? '').split('\n')
      const blocks = []
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (!line.trim()) {
          index += 1
          continue
        }
        if (line.trim().startsWith('```')) {
          const code = []
          index += 1
          while (index < lines.length && !lines[index].trim().startsWith('```')) {
            code.push(lines[index])
            index += 1
          }
          index += 1
          blocks.push(h('pre', { key: `code-${blocks.length}`, style: styles.codeBlock }, h('code', null, code.join('\n'))))
          continue
        }
        const heading = line.match(/^(#{1,6})\s+(.*)$/)
        if (heading) {
          const level = Math.min(6, heading[1].length)
          blocks.push(h(`h${level}`, { key: `h-${blocks.length}`, style: styles.mdHeading }, inlineNodes(heading[2])))
          index += 1
          continue
        }
        if (/^\s*[-*]\s+/.test(line)) {
          const items = []
          while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
            items.push(h('li', { key: `li-${items.length}` }, inlineNodes(lines[index].replace(/^\s*[-*]\s+/, ''))))
            index += 1
          }
          blocks.push(h('ul', { key: `ul-${blocks.length}`, style: styles.mdList }, items))
          continue
        }
        if (/^\s*\d+\.\s+/.test(line)) {
          const items = []
          while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
            items.push(h('li', { key: `li-${items.length}` }, inlineNodes(lines[index].replace(/^\s*\d+\.\s+/, ''))))
            index += 1
          }
          blocks.push(h('ol', { key: `ol-${blocks.length}`, style: styles.mdList }, items))
          continue
        }
        if (/^\s*>\s?/.test(line)) {
          const quote = []
          while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
            quote.push(lines[index].replace(/^\s*>\s?/, ''))
            index += 1
          }
          blocks.push(h('blockquote', { key: `quote-${blocks.length}`, style: styles.mdQuote }, inlineNodes(quote.join('\n'))))
          continue
        }
        if (/^\s*---+\s*$/.test(line)) {
          blocks.push(h('hr', { key: `hr-${blocks.length}`, style: styles.mdRule }))
          index += 1
          continue
        }
        const table = tableStartAt(lines, index)
        if (table) {
          const body = []
          let cursor = index + 2
          while (cursor < lines.length && lines[cursor].trim() && !isBlockStart(lines[cursor])) {
            if (!splitTableRow(lines[cursor]).sawPipe) break
            body.push(lines[cursor])
            cursor += 1
          }
          blocks.push(renderTable(table, body, `table-${blocks.length}`))
          index = cursor
          continue
        }
        const paragraph = []
        while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index]) && !tableStartAt(lines, index)) {
          paragraph.push(lines[index])
          index += 1
        }
        blocks.push(h('p', { key: `p-${blocks.length}`, style: styles.mdParagraph }, inlineNodes(paragraph.join('\n'))))
      }
      return blocks
    }

    /** Clipboard write with a legacy fallback for browsers without the async API. */
    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        let area
        try {
          area = document.createElement('textarea')
          area.value = text
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          return document.execCommand('copy')
        } catch {
          return false
        } finally {
          try {
            if (area) document.body.removeChild(area)
          } catch {
            // the textarea may never have been attached
          }
        }
      }
    }

    /** Small copy affordance; shows a short confirmation or failure after a click. */
    function CopyButton({ text, label, t, compact = false }) {
      const [status, setStatus] = React.useState('idle')
      React.useEffect(() => {
        if (status === 'idle') return
        const timer = setTimeout(() => setStatus('idle'), 1500)
        return () => clearTimeout(timer)
      }, [status])
      const shown = status === 'copied' ? t('copied') : status === 'failed' ? t('copyFailed') : (compact ? '⧉' : label)
      return h('button', {
        style: {
          ...styles.copyButton,
          ...(compact ? styles.copyIconButton : null),
          ...(status === 'failed' ? styles.copyFailed : null),
        },
        className: 'am-copy',
        title: `${label}: ${text}`,
        'aria-label': `${label}: ${text}`,
        'aria-live': 'polite',
        onClick: async event => {
          event.stopPropagation()
          setStatus(await copyText(text) ? 'copied' : 'failed')
        },
      }, shown)
    }

    function PeerCard({ peer, t, onAction, pending }) {
      const [confirming, setConfirming] = React.useState(false)
      React.useEffect(() => {
        if (!confirming) return
        const timer = setTimeout(() => setConfirming(false), 4000)
        return () => clearTimeout(timer)
      }, [confirming])
      const tone = peer.online ? (peer.verified ? 'on' : 'warn') : 'off'
      const rate = rateText(peer, t)
      const ticketChip = peer.trusted && peer.via === 'ticket' ? t('trustViaTicket') : null
      return h('div', { style: styles.peer },
        h('div', { style: styles.peerHead },
          h('span', { style: styles.peerName }, peer.name || peer.shortId),
          h(Chip, { tone }, peer.online ? t('online') : t('offline')),
          peer.verified ? h(Chip, { tone: 'on' }, t('verified')) : null,
          peer.trusted
            ? h(Chip, { tone: 'on' }, t('trusted'))
            : peer.revoked
              ? h(Chip, { tone: 'warn' }, t('revoked'))
              : peer.pendingTrust
                ? h(Chip, { tone: 'warn' }, t('pendingTrust'))
                : h(Chip, { tone: 'warn' }, t('untrusted')),
          peer.source === 'tailnet' ? h(Chip, { tone: 'off' }, 'Tailscale') : null,
          // M2: structured device type from announce `dt`; old peers render as before.
          peer.deviceType === 'phone' ? h(Chip, { tone: 'on' }, t('devicePhone')) : null,
          peer.deviceType === 'desktop' ? h(Chip, { tone: 'off' }, t('deviceDesktop')) : null,
          peer.rttMs !== null && peer.rttMs !== undefined ? h(Chip, { tone: 'off' }, `${peer.rttMs} ms`) : null,
          // M1: connectivity rate from two /api/state snapshots.
          rate ? h(Chip, { tone: 'off' }, rate) : null,
          ticketChip ? h(Chip, { tone: 'on' }, ticketChip) : null,
          peer.tagless ? h(Chip, { tone: 'warn' }, t('peerTaglessValue')) : null,
          peer.version ? h(Chip, { tone: 'off' }, `v${peer.version}`) : null),
        h('div', { style: styles.mono }, peer.deviceId),
        peer.fingerprint ? h('div', { style: styles.mono }, `${t('fingerprint')}: ${peer.fingerprint}`) : null,
        peer.online && peer.address ? h('div', { style: styles.mono }, peer.address) : null,
        peer.revoked ? h('p', { style: styles.hint }, t('revokedHint')) : null,
        peer.transfer
          ? h('div', { style: styles.mono }, fill(t('transferValue'), { received: formatBytes(peer.transfer.receivedBytes), sent: formatBytes(peer.transfer.sentBytes), calls: peer.transfer.calls }))
          : null,
        h('div', { style: { ...styles.row, marginTop: '8px' } },
          !peer.trusted
            ? h('button', { style: styles.buttonPrimary, className: 'am-button am-button-primary', disabled: pending, onClick: () => onAction('pair', peer.deviceId) }, t('trust'))
            : null,
          peer.trusted
            ? h('button', { style: styles.button, className: 'am-button', disabled: pending, onClick: () => onAction('reconnect', peer.deviceId) }, t('reconnect'))
            : null,
          peer.trusted
            ? h('button', {
                style: confirming ? styles.buttonPrimary : styles.button,
                className: confirming ? 'am-button am-button-primary' : 'am-button',
                disabled: pending,
                onClick: () => {
                  if (!confirming) return setConfirming(true)
                  setConfirming(false)
                  onAction('forget', peer.deviceId)
                },
              }, confirming ? t('confirmForget') : t('forget'))
            : null))
    }

    /**
     * Normalize one site-provided transfer link. Only an https URL with a
     * non-empty label is rendered; the label/url/hint always come from the
     * Host state, never from constants in this file.
     */
    function transferLink(entry) {
      if (!entry || typeof entry !== 'object') return null
      const label = typeof entry.label === 'string' ? entry.label.trim() : ''
      const url = typeof entry.url === 'string' ? entry.url.trim() : ''
      if (!label || !/^https:\/\//i.test(url)) return null
      const hint = typeof entry.hint === 'string' && entry.hint.trim() ? entry.hint.trim() : ''
      return { label, url, hint }
    }

    /**
     * "Transfer" card: the edition-specific codec state plus the download /
     * featured link supplied by the site configuration. A Host that predates
     * `transfer` renders nothing, so older panels stay unchanged.
     */
    function TransferCard({ transfer, t, pending, onToggle }) {
      if (!transfer || typeof transfer !== 'object') return null
      const night = transfer.edition === 'night-cruising'
      const links = transfer.links ?? {}
      const editionChip = h(Chip, { tone: 'off' }, night ? t('transferEditionNight') : t('transferEditionDsh'))
      const linkNode = entry => {
        const link = transferLink(entry)
        if (!link) return null
        return h('div', null,
          h('div', { style: styles.row },
            h('a', { href: link.url, target: '_blank', rel: 'noreferrer', style: styles.link }, link.label)),
          link.hint ? h('p', { style: styles.hint }, link.hint) : null)
      }
      const linksUnavailable = transfer.linksStatus === 'error'
        ? h('p', { style: styles.hint }, t('transferLinksUnavailable'))
        : null

      if (!night) {
        return h('div', { style: styles.card },
          h('div', { style: styles.row },
            h('span', { style: styles.label }, t('transferTitle')),
            h(Chip, { tone: 'off' }, t('transferJsonl')),
            editionChip),
          h('p', { style: styles.hint }, t('transferJsonlHint')),
          linkNode(links.download) ?? linksUnavailable)
      }

      const active = transfer.active === true && transfer.mode === 'jlc'
      const pendingRestart = transfer.pendingRestart === true
      const unavailable = !active && !pendingRestart && transfer.available === false
      const tone = active ? 'on' : pendingRestart ? 'warn' : 'off'
      const chipLabel = active || pendingRestart ? t('transferJlc') : t('transferJsonl')
      const statusText = active
        ? t('transferCruising')
        : pendingRestart
          ? t('transferRestart')
          : unavailable
            ? t('transferUnavailable')
            : t('transferDisabled')
      const on = transfer.desired === 'on' || active || pendingRestart
      return h('div', { style: styles.card },
        h('div', { style: styles.row },
          h('span', { style: styles.label }, t('transferTitle')),
          h(Chip, { tone }, chipLabel),
          editionChip,
          h('span', { style: { ...styles.value, fontFamily: 'inherit' } }, statusText),
          unavailable ? h('a', {
            href: 'https://github.com/jackyanjiaqi/deepseek-harness-night-cruising/blob/main/plugins/account-mesh/native/README.md',
            target: '_blank',
            rel: 'noreferrer',
            style: styles.link,
          }, t('transferRequestBuild')) : null),
        h('p', { style: styles.hint }, t('transferPeerFixed')),
        pendingRestart ? h('p', { style: styles.hint }, t('transferRestartHint')) : null,
        h('div', { style: { ...styles.row, marginTop: '10px' } },
          h('button', {
            style: styles.button,
            className: 'am-button',
            disabled: pending === true,
            onClick: () => onToggle(!on),
          }, on ? t('transferDisable') : t('transferEnable'))),
        linkNode(links.featured) ?? linksUnavailable)
    }

    /**
     * Aggregate-only vault card. It never lists entries or exposes a read
     * action; the vault is a process-lifetime encrypted cache, not a file
     * browser. Only size/count and a user-initiated clear are shown.
     */
    function VaultCard({ vault, t, onClear, pending }) {
      if (!vault || typeof vault !== 'object') return null
      const count = vault.containers ?? vault.entries ?? 0
      const empty = count === 0
      return h('div', { style: styles.card },
        h('div', { style: styles.row },
          h('span', { style: styles.label }, t('vaultTitle')),
          h(Chip, { tone: empty ? 'off' : 'on' }, empty ? t('vaultEmpty') : fill(t('vaultUsage'), {
            bytes: formatBytes(vault.bytes ?? 0),
            entries: count,
          }))),
        h('p', { style: styles.hint }, t('vaultHint')),
        empty ? null : h('button', {
          style: styles.button,
          className: 'am-button',
          disabled: pending,
          onClick: onClear,
        }, t('vaultClear')))
    }

    /**
     * C-2 device enrollment: the account owner shows a single-use pairing code
     * or issues a ticket to an already-authenticated phone; issued tickets are
     * listed with their expiry and can be revoked (which revokes trust too).
     */
    function EnrollCard({ enrollment, t, pending, onAction }) {
      if (!enrollment || typeof enrollment !== 'object' || enrollment.enabled === false) return null
      const pairing = enrollment.pairing
      const tickets = Array.isArray(enrollment.tickets) ? enrollment.tickets : []
      const minutes = pairing ? Math.max(1, Math.round((pairing.expiresAt - Date.now()) / 60000)) : 0
      return h('div', { style: styles.card },
        h('div', { style: styles.row },
          h('span', { style: styles.label }, t('enrollTitle')),
          h(Chip, { tone: enrollment.account?.ready ? 'on' : 'warn' },
            enrollment.account?.ready ? t('enrollReady') : t('enrollAccountMissing'))),
        pairing
          ? h('div', null,
              h('div', { style: styles.mono }, fill(t('enrollCodeValue'), { code: pairing.code })),
              h('p', { style: styles.hint }, fill(t('enrollCodeHint'), { minutes })))
          : h('p', { style: styles.hint }, t('enrollNoCode')),
        h('div', { style: styles.row },
          h('button', {
            style: styles.buttonPrimary,
            className: 'am-button am-button-primary',
            disabled: pending,
            onClick: () => onAction('enroll-pairing'),
          }, pairing ? t('enrollRotate') : t('enrollGenerate')),
          pairing
            ? h('button', { style: styles.button, className: 'am-button', disabled: pending, onClick: () => onAction('enroll-cancel') }, t('enrollCancel'))
            : null),
        h('p', { style: styles.hint }, t('enrollHint')),
        h('div', { style: styles.row }, h('span', { style: styles.label }, t('enrollTickets'))),
        tickets.length === 0
          ? h('p', { style: styles.hint }, t('enrollNoTickets'))
          : tickets.map(ticket => h('div', { key: ticket.id, style: styles.row },
              h('span', { style: styles.mono },
                `${ticket.name || ticket.deviceId} · ${ticket.platform || 'unknown'} · ${ticket.expired ? t('enrollTicketExpired') : fill(t('enrollTicketExpires'), { at: formatTime(ticket.expiresAt) })}`),
              h('button', {
                style: styles.button,
                className: 'am-button',
                disabled: pending,
                onClick: () => onAction('enroll-revoke', ticket.id),
              }, t('enrollTicketRevoke')))))
    }

    /**
     * Phone-login handoff (scheme E): the Host returns the advertised Web root
     * plus this process's launch token. Fetched on mount/refresh only, never as
     * part of the 2.5 s state poll, and the card is the only consumer.
     */
    function usePhoneLogin() {
      const [state, setState] = React.useState({ loading: true, data: null, error: null })
      const loadRef = React.useRef(null)
      React.useEffect(() => {
        let alive = true
        const refresh = async () => {
          try {
            const response = await fetch('/account-mesh/api/phone-login', { headers: { accept: 'application/json' }, cache: 'no-store' })
            const body = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
            if (alive) setState({ loading: false, data: body, error: null })
          } catch (error) {
            if (alive) setState({ loading: false, data: null, error: error instanceof Error ? error.message : String(error) })
          }
        }
        loadRef.current = refresh
        void refresh()
        return () => { alive = false }
      }, [])
      return { ...state, refresh: () => loadRef.current?.() }
    }

    /** Copy through the async clipboard; callers show the localized feedback. */
    function copyToClipboard(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(String(text))
      }
      return Promise.reject(new Error('clipboard unavailable'))
    }

    /**
     * Owner phone-login card: QR (SVG) + copyable link + security notes, plus
     * the C-2 pairing code when one exists. The QR payload is the plain URL.
     */
    function PhoneLoginCard({ t, login, enrollment, pending, onEnroll }) {
      const [copied, setCopied] = React.useState('')
      const copy = (kind, text) => {
        copyToClipboard(text).then(() => setCopied(kind)).catch(() => setCopied(`${kind}-failed`))
      }
      const feedback = kind => copied === kind
        ? t(kind === 'url' ? 'copiedUrl' : 'copiedCode')
        : copied === `${kind}-failed`
          ? t('copyFailed')
          : t(kind === 'url' ? 'copyUrl' : 'copyPairing')
      const data = login?.data
      const pairing = enrollment?.pairing ?? null
      const qr = data?.url ? qrSvg(data.url, 208) : null
      return h('div', { style: styles.card },
        h('div', { style: styles.row },
          h('span', { style: styles.label }, t('phoneLoginTitle')),
          data
            ? h(Chip, { tone: data.loopbackOnly ? 'warn' : 'on' }, data.loopbackOnly ? t('phoneLoginLoopback') : t('phoneLoginReady'))
            : null,
          login?.loading ? h(Chip, { tone: 'off' }, t('phoneLoginLoading')) : null),
        login?.error ? h('p', { style: styles.error }, `${t('phoneLoginError')}: ${login.error}`) : null,
        qr
          ? h('div', { style: styles.qrRow },
              h('div', {
                style: styles.qrBox,
                role: 'img',
                'aria-label': t('phoneLoginQrAlt'),
                dangerouslySetInnerHTML: { __html: qr },
              }),
              h('div', { style: styles.qrSide },
                h('p', { style: styles.hint }, t('phoneLoginHint')),
                h('div', { style: styles.value }, data.url),
                h('div', { style: { ...styles.row, marginTop: '8px' } },
                  h('button', {
                    style: styles.buttonPrimary,
                    className: 'am-button am-button-primary',
                    onClick: () => copy('url', data.url),
                  }, feedback('url')),
                  h('button', {
                    style: styles.button,
                    className: 'am-button',
                    onClick: () => login?.refresh?.(),
                  }, t('refresh'))),
                h('p', { style: data.loopbackOnly ? styles.error : styles.hint }, data.note ?? t('phoneLoginNote')),
                h('p', { style: styles.hint }, t('phoneLoginSecurity'))))
          : login?.loading
            ? null
            : h('p', { style: styles.hint }, t('phoneLoginNoUrl')),
        h('div', { style: { ...styles.row, marginTop: '12px' } },
          h('span', { style: styles.label }, t('phoneLoginPairing')),
          pairing
            ? h('span', { style: styles.mono }, pairing.code)
            : h('span', { style: styles.value }, t('phoneLoginNoPairing')),
          pairing
            ? h('button', {
                style: styles.button,
                className: 'am-button',
                onClick: () => copy('code', pairing.code),
              }, feedback('code'))
            : null,
          h('button', {
            style: styles.button,
            className: 'am-button',
            disabled: pending,
            onClick: () => onEnroll('enroll-pairing'),
          }, pairing ? t('enrollRotate') : t('phoneLoginCreatePairing'))),
        h('p', { style: styles.hint }, t('phoneLoginPairingHint')))
    }

    const SettingsPage = props => {
      const t = props.translate
      const { data, error, refresh } = useMeshState()
      const phoneLogin = usePhoneLogin()
      const [pending, setPending] = React.useState(false)
      const [actionError, setActionError] = React.useState(null)
      const [probeTarget, setProbeTarget] = React.useState('')
      const [probeResult, setProbeResult] = React.useState(null)
      const [probing, setProbing] = React.useState(false)

      /** Probe one channel; an empty target means "every known peer on that channel". */
      const runProbe = async channel => {
        setProbing(true)
        setProbeResult(null)
        try {
          const targets = probeTarget.trim()
            ? [probeTarget.trim()]
            : channel === 'lan'
              ? (data?.peers ?? []).filter(peer => peer.online && peer.address).map(peer => `${peer.address}:${peer.port ?? 47831}`)
              : ((data?.channels?.tailnet?.addresses ?? []).map(address => `${address}:47831`))
          if (targets.length === 0) {
            setProbeResult({ channel, target: '—', replied: false, elapsedMs: 0 })
            return
          }
          const results = []
          for (const target of targets) results.push(await post('probe', { target, channel }))
          const replied = results.filter(result => result.replied)
          setProbeResult({
            channel,
            target: targets.join(', '),
            replied: replied.length > 0,
            elapsedMs: Math.max(...results.map(result => result.elapsedMs ?? 0)),
          })
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setProbing(false)
        }
      }

      const refreshNetwork = async () => {
        setProbing(true)
        try {
          await post('refresh-network', {})
          setProbeResult(null)
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setProbing(false)
        }
      }

      /** Toggle the local-session auto-hide setting; manual Local-tag clicks turn it off. */
      const toggleLocalTest = async enabled => {
        setProbing(true)
        try {
          await post('local-test', { enabled })
          refresh()
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setProbing(false)
        }
      }

      const run = async (action, deviceId) => {
        setPending(true)
        setActionError(null)
        try {
          await post(action, { deviceId })
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setPending(false)
        }
      }

      /** Clear the encrypted vault; it only exposes aggregate state, never entries. */
      const clearVault = async () => {
        setPending(true)
        setActionError(null)
        try {
          await post('vault/clear', {})
          refresh()
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setPending(false)
        }
      }

      /** C-2 enrollment actions: create/rotate the pairing code, cancel it, revoke one ticket. */
      const runEnrollment = async (action, ticketId) => {
        setPending(true)
        setActionError(null)
        try {
          if (action === 'enroll-pairing') await post('enroll/pairing', { rotate: true })
          else if (action === 'enroll-cancel') await post('enroll/pairing/cancel', {})
          else if (action === 'enroll-revoke') await post('enroll/ticket/revoke', { ticketId })
          refresh()
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setPending(false)
        }
      }

      /** Persist the codec intent, then pull the fresh state instead of waiting for the poll tick. */
      const toggleCodec = async enabled => {
        setPending(true)
        setActionError(null)
        try {
          await post('codec', { enabled })
          refresh()
        } catch (failure) {
          setActionError(failure.message)
        } finally {
          setPending(false)
        }
      }

      const state = data ?? {}
      const peers = state.peers ?? []
      const discovery = state.discovery ?? null
      const device = state.device ?? {}
      const account = state.account ?? {}

      const channelCard = () => {
        const channels = state.channels
        if (!channels) return null
        const lan = channels.lan ?? {}
        const tailnet = channels.tailnet ?? {}
        const localTest = state.localTest ?? {}
        const localTestOn = localTest.enabled === true
        return h('div', { style: styles.card },
          h('div', { style: styles.row },
            h('span', { style: styles.label }, t('channels')),
            h(Chip, { tone: lan.replies > 0 ? 'on' : 'off' }, `${t('lanChannel')} · ${fill(t('channelReplies'), { n: lan.replies ?? 0 })}`),
            h(Chip, { tone: tailnet.available ? (tailnet.replies > 0 ? 'on' : 'warn') : 'off' },
              `${t('tailnetChannel')} · ${tailnet.available ? fill(t('channelReplies'), { n: tailnet.replies ?? 0 }) : t('tailnetOff')}`)),
          h(Field, { label: t('lanChannel') },
            `${t('lanMulticast')} ${lan.multicastGroup ?? '—'} · ${t('lanBroadcast')} ${lan.broadcast ?? '—'} · ${fill(t('channelAnnounces'), { n: lan.announces ?? 0 })} · ${fill(t('channelPeers'), { n: lan.peers ?? 0 })}`),
          h(Field, { label: t('lanLocal') }, (lan.localAddresses ?? []).join(', ') || '—'),
          h(Field, { label: t('tailnetChannel') },
            `${t('tailnetPeersKnown')} ${tailnet.peersKnown ?? 0} · ${fill(t('channelPeers'), { n: tailnet.peers ?? 0 })} · ${(tailnet.addresses ?? []).join(', ') || '—'}`),
          h('div', { style: { ...styles.row, marginTop: '10px' } },
            h('input', {
              style: styles.input,
              placeholder: t('probeTargetHint'),
              value: probeTarget,
              onChange: event => setProbeTarget(event.target.value),
              'aria-label': t('probeTarget'),
            }),
            h('button', { style: styles.button, className: 'am-button', disabled: probing, onClick: () => runProbe('lan') }, t('testLan')),
            h('button', { style: styles.button, className: 'am-button', disabled: probing, onClick: () => runProbe('tailnet') }, t('testTailnet')),
            h('button', { style: styles.button, className: 'am-button', disabled: probing, onClick: refreshNetwork }, t('refreshNetwork'))),
          probing ? h('p', { style: styles.hint }, t('probeRunning')) : null,
          probeResult
            ? h('p', { style: probeResult.replied ? styles.hint : styles.error },
                `${t('probeReplied')}: ${probeResult.channel} ${probeResult.target} · ${probeResult.elapsedMs} ms${probeResult.replied ? '' : ` · ${t('probeNoReply')}`}`)
            : null,
          h('div', { style: { ...styles.row, marginTop: '12px' } },
            h('span', { style: styles.label }, t('localTestPeer')),
            h('button', {
              style: localTestOn ? styles.buttonPrimary : styles.button,
              className: localTestOn ? 'am-button am-button-primary' : 'am-button',
              disabled: probing,
              onClick: () => toggleLocalTest(!localTestOn),
            }, localTestOn ? t('localTestEnabled') : t('localTestDisabled')),
            localTestOn
              ? h(Chip, { tone: 'on' }, t('localTestEnabled'))
              : null),
          h('p', { style: styles.hint }, t('localTestHint')))
      }

      // Pending first-contact requests are answered by the frame-wide
      // `shell.overlay` host, so this section renders no dialog of its own.
      return h('section', { style: styles.page },
        h('h2', { style: styles.title }, t('title'),
          state.version ? h('span', { style: styles.titleVersion }, `v${state.version}`) : null),
        h('p', { style: styles.desc }, t('description')),
        error ? h('p', { style: styles.error }, `${t('error')}: ${error}`) : null,
        actionError ? h('p', { style: styles.error }, actionError) : null,
        h('div', { style: styles.card },
          h('div', { style: styles.row },
            h('span', { style: styles.label }, t('status')),
            h(Chip, { tone: state.status === 'ready' ? 'on' : state.status === 'disabled' || state.status === 'signed-out' ? 'warn' : 'off' }, statusLabel(t, state.status))),
          h(Field, { label: t('account') }, account.status ?? '—'),
          h(Field, { label: t('device') }, `${device.name ?? '—'} · ${device.id ?? '—'}`),
          device.fingerprint ? h(Field, { label: t('fingerprint') }, device.fingerprint) : null,
          device.directory ? h(Field, { label: t('directory') }, device.directory) : null,
          discovery
            ? h(Field, { label: t('discovery') }, `:${discovery.port} · ${discovery.addresses.map(entry => entry.address).join(', ') || '—'}`)
            : null,
          h(Field, { label: t('tailscale') },
            state.tailscale?.available ? h(Chip, { tone: 'on' }, `${t('tailnetOn')} · ${state.tailscale.peers} peer(s)`) : h(Chip, { tone: 'off' }, t('tailnetOff'))),
          state.lastError ? h('p', { style: styles.error }, state.lastError.message) : null),
        h(PhoneLoginCard, { t, login: phoneLogin, enrollment: state.enrollment, pending, onEnroll: runEnrollment }),
        h(TransferCard, { transfer: state.transfer, t, pending, onToggle: toggleCodec }),
        h(VaultCard, { vault: state.vault, t, pending, onClear: clearVault }),
        h(EnrollCard, { enrollment: state.enrollment, t, pending, onAction: runEnrollment }),
        channelCard(),
        h(AssociationSettingsCard, { t }),
        h('div', { style: { ...styles.row, justifyContent: 'space-between', margin: '14px 0 8px' } },
          h('h3', { style: { ...styles.title, fontSize: '13px', margin: 0 } }, t('peers')),
          h('button', { style: styles.button, className: 'am-button', onClick: () => window.location.reload() }, t('refresh'))),
        peers.length === 0
          ? h('p', { style: styles.hint }, t('noPeers'))
          : peers.map(peer => h(PeerCard, { key: peer.deviceId, peer, t, pending, onAction: run })),
        h('p', { style: styles.hint }, t('toolHint')),
        h('p', { style: styles.hint }, t('readOnly')))
    }

    /** Collapsible reasoning block shared by the conversation and trajectory tabs. */
    function ReasoningBlock({ text, t, defaultOpen = false, locked = false }) {
      const [open, setOpen] = React.useState(defaultOpen && !locked)
      return h('div', { style: styles.reasoning },
        h('button', {
          style: styles.reasoningToggle,
          className: 'am-reasoning-toggle',
          disabled: locked,
          onClick: () => { if (!locked) setOpen(current => !current) },
          'aria-expanded': locked ? false : open,
        }, `${t('thinking')} · ${locked ? t('fetching') : open ? t('collapseThinking') : t('expandThinking')}`),
        !locked && open ? h('div', { style: styles.reasoningText }, text) : null)
    }

    /** System reminders are injected user messages; the chat view hides them. */
    function isSystemReminder(item) {
      if (item.role !== 'user' || typeof item.text !== 'string') return false
      return item.text.includes('<system-reminder>') || item.text.startsWith('Time sampled while preparing')
    }

    /** Collapsed process summary for a run of tool results; details live in the trajectory tab. */
    function ProcessGroup({ items, t }) {
      const errors = items.filter(item => item.isError).length
      return h('div', { style: styles.assistantRow },
        h('div', { style: styles.processNote },
          `${t('processNote')} · ${fill(t('toolResultsCount'), { n: items.length })}${errors ? ` · ${fill(t('errorsCount'), { n: errors })}` : ''} · ${t('seeTrajectory')}`))
    }

    /** Conversation tab: chat-like view with user bubbles, rendered assistant markdown and collapsed process. */
    function ConversationItem({ item, t, locked = false }) {
      if (item.role === 'user') {
        return h('div', { style: styles.userRow },
          h('div', { style: styles.userBubble }, item.text ?? ''))
      }
      return h('div', { style: styles.assistantRow },
        h('div', { style: styles.msgRole }, `${t('assistantRole')} · ${formatTime(item.time)}`),
        item.reasoning ? h(ReasoningBlock, { text: item.reasoning, t, locked }) : null,
        item.text ? h('div', null, renderMarkdown(item.text)) : null,
        item.toolCalls?.length
          ? h('div', { style: styles.processNote },
              `${t('processNote')} · ${item.toolCalls.join(', ')} · ${t('seeTrajectory')}`)
          : null)
    }

    /** Build the conversation list: messages plus one collapsed summary per tool-result run. */
    function conversationNodes(items, t, locked = false) {
      const nodes = []
      let results = []
      const flush = () => {
        if (results.length === 0) return
        nodes.push(h(ProcessGroup, { key: `process-${results[0].seq}`, items: results, t }))
        results = []
      }
      for (const item of items) {
        if (isSystemReminder(item)) continue
        if (item.role === 'tool-result') {
          results.push(item)
          continue
        }
        flush()
        if (item.role === 'user' || item.role === 'assistant') nodes.push(h(ConversationItem, { key: item.seq, item, t, locked }))
      }
      flush()
      return nodes
    }

    /** Trajectory tab: every event in seq order, including thinking, calls and errors. */
    function TrajectoryItem({ item, t, locked = false }) {
      const kind = item.role === 'user' || item.role === 'assistant'
        ? t('messageEvent')
        : item.role === 'tool-call'
          ? t('toolCallEvent')
          : item.isError ? t('toolResultError') : t('toolResultEvent')
      const tone = item.isError ? 'var(--dsw-alias-state-error-primary, #d64545)' : 'var(--dsw-alias-label-secondary)'
      const meta = item.role === 'tool-call' && item.name ? item.name : item.role
      const body = item.text
        ? item.role === 'assistant'
          ? h('div', null, renderMarkdown(item.text))
          : h('div', { style: styles.msgText }, item.role === 'tool-call' ? `${t('toolArguments')}: ${item.text}` : item.text)
        : null
      return h('div', { style: styles.msg },
        h('div', { style: { ...styles.msgRole, color: tone } }, `${kind} · ${meta} · ${formatTime(item.time)}`),
        body,
        item.reasoning ? h(ReasoningBlock, { text: item.reasoning, t, defaultOpen: true, locked }) : null,
        item.isError && (item.errorName || item.errorCode)
          ? h('div', { style: styles.errorMeta }, `${t('errorName')}: ${item.errorName ?? ''}${item.errorCode ? ` (${item.errorCode})` : ''}`)
          : null)
    }

    /** Folder icon: closed and open variants, colored when its workspace is selected. */
    function FolderIcon({ open, selected }) {
      const color = selected ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: color, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        open
          ? h('path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1H6.5a2 2 0 0 0-1.9 1.4L3 18z' })
          : h('path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }))
    }

    function DeviceIcon({ type, selected, label }) {
      const color = selected ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      const phone = type === 'phone'
      return h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: color, strokeWidth: 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', role: label ? 'img' : undefined, 'aria-label': label,
        'aria-hidden': label ? undefined : true, 'data-device-type': type },
        type === 'unknown'
          ? h('g', null, h('path', { d: 'M13 17H3V5h16v3 M8 20h5 M10 17v3' }), h('rect', { x: 15, y: 10, width: 6, height: 11, rx: 1.5 }))
          : h('g', null,
              h('rect', phone ? { x: 6, y: 2, width: 12, height: 20, rx: 3 } : { x: 3, y: 4, width: 18, height: 12, rx: 2 }),
              h('path', { d: phone ? 'M11 18h2' : 'M9 20h6 M12 16v4' })))
    }

    function DeviceBadge({ peer, selected, t }) {
      const type = isLocalPeer(peer) ? 'local' : ['phone','desktop'].includes(peer.deviceType) ? peer.deviceType : 'unknown'
      const label = { phone:'tagPhone', desktop:'tagDesktop', local:'tagLocal', unknown:'deviceUnknown' }[type]
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
        h(AccountAvatar, { peer }),
        h(DeviceIcon, { type, selected, label: t(label) }))
    }

    /**
     * Frame-wide host for pending first-contact trust requests. It reads the
     * Host's `pendingTrust` list on a cadence and renders the blocking dialog
     * for the oldest unanswered request, so the request appears on whatever
     * panel is open instead of only inside the settings section.
     */
    function TrustRequestHost({ useRequests, decide, t }) {
      const requests = useRequests(current => current)
      const [pending, setPending] = React.useState(false)
      const [failure, setFailure] = React.useState(null)
      const request = Array.isArray(requests) && requests.length > 0 ? requests[0] : null
      // No request live: render nothing, but keep the hooks above unconditional.
      if (request === null) return null
      const answer = decision => {
        if (pending) return
        setPending(true)
        setFailure(null)
        void decide(request.deviceId, decision).then(
          () => setPending(false),
          error => {
            setPending(false)
            setFailure(error instanceof Error ? error.message : String(error))
          },
        )
      }
      return h(TrustRequestDialog, {
        key: request.deviceId,
        request,
        t,
        pending,
        failure,
        onDecide: answer,
      })
    }

    /**
     * Blocking first-contact trust dialog. It renders through a body portal over
     * the whole app, traps Tab inside its two answers, and refuses to close on
     * Escape or a mask press: a peer stays disconnected until the user picks
     * Trust or Refuse. Refusing is a durable revocation, not a dismissal.
     */
    function TrustRequestDialog({ request, t, pending, failure, onDecide }) {
      const dialogRef = React.useRef(null)
      const trustRef = React.useRef(null)
      React.useEffect(() => {
        const node = trustRef.current
        if (node && typeof node.focus === 'function') node.focus({ preventScroll: true })
        // Escape and Tab are owned in the capture phase so neither the app's
        // shortcut dispatcher nor a nested dialog can dismiss the request.
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const focusable = [...root.querySelectorAll('button:not([disabled])')]
          if (focusable.length === 0) return
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          if (event.shiftKey && (active === first || !root.contains(active))) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && (active === last || !root.contains(active))) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
      }, [request.deviceId])
      const detail = (label, value) => h('div', { style: { ...styles.row, alignItems: 'flex-start', marginTop: '4px' } },
        h('span', { style: styles.label }, label),
        h('span', { style: styles.value }, value))
      return ReactDOM.createPortal(
        h('div', { style: styles.dialogRoot, role: 'presentation' },
          h('div', { style: styles.dialogMask, 'aria-hidden': true }),
          h('div', {
            ref: dialogRef,
            style: styles.dialogCard,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('trustRequestTitle'),
            // Unnamed modal scope: every application shortcut is blocked while
            // this dialog is the foreground modal.
            'data-shortcut-modal': 'other',
          },
            h('h2', { style: styles.dialogTitle }, t('trustRequestTitle')),
            h('p', { style: styles.dialogBody }, fill(t('trustRequestBody'), { name: request.name || request.deviceId })),
            h('div', { style: styles.dialogDetails },
              detail(t('trustRequestDevice'), request.deviceId),
              request.fingerprint ? detail(t('trustRequestFingerprint'), request.fingerprint) : null,
              request.address ? detail(t('trustRequestAddress'), request.address) : null),
            h('p', { style: styles.hint }, t('trustRequestHint')),
            failure ? h('p', { style: styles.error }, `${t('error')}: ${failure}`) : null,
            h('div', { style: styles.dialogFooter },
              h('button', {
                style: styles.button,
                className: 'am-button',
                disabled: pending,
                onClick: () => onDecide('refuse'),
              }, t('trustRequestRefuse')),
              h('button', {
                ref: trustRef,
                style: styles.buttonPrimary,
                className: 'am-button am-button-primary',
                disabled: pending,
                onClick: () => onDecide('trust'),
              }, t('trustRequestTrust'))))),
        document.body)
    }

    /** One tree row: hover tooltip carries full details, overflowing labels marquee on hover. */
    function TreeRow({ depth, label, labelNode, meta, active, expandable, expanded, onClick, actions, inlineActions, detail, icon, selectable, checked, checkDisabled, onToggleCheck }) {
      const nameRef = React.useRef(null)
      const textRef = React.useRef(null)
      // Measure on hover: only a label wider than its box scrolls, so short
      // titles never animate and never carry an ellipsis into the marquee.
      const onEnter = () => {
        const name = nameRef.current
        const text = textRef.current
        if (!name || !text) return
        const overflow = text.scrollWidth - name.clientWidth
        if (overflow > 1) {
          name.setAttribute('data-overflow', '')
          name.style.setProperty('--am-marquee-view', `${name.clientWidth}px`)
          name.style.setProperty('--am-marquee-travel', `${overflow}px`)
          // Fixed reading speed: velocity stays constant, so a longer label
          // takes proportionally longer to scroll instead of moving faster.
          const seconds = Math.max(1.5, overflow / MARQUEE_PX_PER_SECOND)
          name.style.setProperty('--am-marquee-duration', `${seconds.toFixed(2)}s`)
        } else {
          name.removeAttribute('data-overflow')
          name.style.removeProperty('--am-marquee-view')
          name.style.removeProperty('--am-marquee-travel')
          name.style.removeProperty('--am-marquee-duration')
        }
      }
      // No chevron glyph: the whole row is the expand/collapse control and
      // aria-expanded carries the state, so the icon column stays narrow.
      return h('div', { style: styles.treeRow(depth), className: active ? 'am-tree-row am-tree-row-active' : 'am-tree-row', onMouseEnter: onEnter },
        h('button', {
          style: styles.treeButton,
          className: 'am-tree-button',
          // While the link editor is open a session row is a checkbox: the
          // whole row toggles the pick instead of opening the session.
          onClick: selectable ? (checkDisabled ? undefined : onToggleCheck) : onClick,
          title: detail ?? label,
          'aria-expanded': expandable ? expanded : undefined,
          'aria-disabled': selectable && checkDisabled ? 'true' : undefined,
          // The checked state replaces the current-session marker in link mode.
          'aria-current': !selectable && active ? 'true' : undefined,
        },
          // Pick box sits before the icon so every session row keeps one
          // glyph column and the box never shifts the title.
          selectable
            ? h('span', {
                role: 'checkbox',
                'aria-checked': checked === true,
                'aria-disabled': checkDisabled === true ? 'true' : undefined,
                'aria-label': label,
                className: checked === true ? 'am-tree-check am-tree-check-on' : checkDisabled === true ? 'am-tree-check am-tree-check-disabled' : 'am-tree-check',
                style: { ...styles.treeCheck(checked === true), ...(checkDisabled === true ? { opacity: 0.4, cursor: 'not-allowed' } : null) },
              }, checked === true ? '✓' : null)
            : null,
          icon ? h('span', { style: styles.treeIcon }, icon) : null,
          h('span', { ref: nameRef, style: styles.treeName, className: 'am-tree-name' },
            h('span', { ref: textRef, className: 'am-tree-text' }, labelNode ?? label)),
          // Flow-space hover action: it takes its real width on hover/focus and
          // collapses to zero width otherwise, so the title and meta keep the
          // full row when the row is at rest and never overlap the button.
          inlineActions
            ? h('span', { style: styles.treeInlineActions, className: 'am-tree-inline-actions' }, inlineActions)
            : null,
          meta ? h('span', { style: styles.treeMetaRight, className: 'am-tree-meta' }, meta) : null),
        actions ? h('span', { style: styles.treeActions, className: 'am-tree-actions' }, actions) : null)
    }

    /**
     * Fold state of one child-session subtree. Unlike peers and workspaces
     * (open unless explicitly closed), a subtree is closed until it is
     * explicitly opened, so child sessions stay hidden by default.
     */
    const subtreeKey = sessionId => `sub:${sessionId}`

    /** Toggle one child-session subtree without touching the default-open keys. */
    function toggleSubtree(setExpanded, sessionId, open) {
      const key = subtreeKey(sessionId)
      // The caller passes what the row currently shows: a search hit can force a
      // folded parent open even though no explicit `true` is stored, so flipping
      // the stored value alone would leave the toggle visually dead.
      setExpanded(current => ({ ...current, [key]: !open }))
    }

    /**
     * Session rows of one peer workspace, folded by parent. A parent session's
     * own row keeps its copy button and gains a fold toggle beside it (inside
     * `.am-tree-actions`, so it shows only on hover/focus); its child subtree is
     * rendered as siblings of the row, indented one step deeper, so each child
     * row keeps its own hover actions and can fold its own children in turn.
     * A parent row sits at `depth`; its direct children at `depth + 1`.
     */
    function renderSessionTree({ rows, peerKey, depth = 2, expanded, setExpanded, selection, onSelect, translate, sessionTotals, association, onTogglePick, isLocal, timeBasis = 'updated' }) {
      const t = translate
      const depthOffset = depth - 2
      // Link editor: session rows become checkboxes, and the pick test uses the
      // peer's device id (not the display key) so it matches the stored items.
      const selectable = association?.mode != null
      const picks = association?.picks ?? []
      const pickDisabled = session => isLocal === true && association?.mode != null && association.target?.sessionId === session.id
      const checkedOf = session => picks.some(item => item.deviceId === peerKey && item.sessionId === session.id)
      // Hover relation: a child names its parent, and a parent names its whole
      // folded subtree size (nested children included, like the row meta).
      const relationOf = (session, children) => ({
        parentId: session.parentSessionId ?? null,
        parentTitle: null,
        children: children.length > 0 ? descendantSessions(children) : [],
      })
      const renderRow = (node, rowDepth) => {
        const session = node.session
        const children = node.children
        const currentDepth = rowDepth ?? node.depth + depthOffset
        const foldKey = subtreeKey(rowTagKey(peerKey,session.id))
        // A search hit below this row is force-opened so the match is visible
        // without a manual fold; an explicit collapse still overrides it.
        const open = expanded[foldKey] === true || (node.forceOpen === true && expanded[foldKey] !== false)
        const active = selection?.peer === peerKey && selection?.sessionId === session.id
        const total = sessionTotals.get(rowTagKey(peerKey,session.id))?.totalBytes ?? session.totalBytes
        const meta = [
          session.live ? t('live') : formatRelative(sessionTime(session, timeBasis), t),
          total != null ? formatBytes(total) : null,
          // The parent's count covers its whole folded subtree (nested
          // children included), so the number names everything the toggle hides.
          children.length > 0 ? fill(t('childSessionsCount'), { n: descendantSessions(children).length }) : null,
        ].filter(Boolean).join(' · ')
        return h(React.Fragment, { key: session.id },
          h(TreeRow, {
            depth: currentDepth,
            label: session.title || t('untitled'),
            meta,
            detail: sessionDetail(session, t, sessionTotals.get(rowTagKey(peerKey,session.id)), relationOf(session, children)),
            active,
            onClick: () => onSelect(session),
            selectable,
            checked: !pickDisabled(session) && checkedOf(session),
            checkDisabled: pickDisabled(session),
            onToggleCheck: () => { if (!pickDisabled(session)) onTogglePick?.(session) },
            // The fold toggle lives in the row's flow, not the absolute hover
            // strip: it collapses to zero width at rest and expands to its real
            // width on hover/focus, so it never covers the title or meta. Its
            // styling and glyph follow the compact copy button exactly.
            inlineActions: children.length > 0
              ? h('button', {
                  style: { ...styles.copyButton, ...styles.copyIconButton },
                  className: 'am-copy am-subtree-toggle',
                  title: open ? t('collapseChildSessions') : t('expandChildSessions'),
                  // Same count as the row meta: the whole folded subtree, so
                  // the accessible label and the visible meta agree.
                  'aria-label': fill(t('childSessionsCount'), { n: descendantSessions(children).length }),
                  'aria-expanded': open,
                  'data-subtree-toggle': session.id,
                  'data-subtree-open': open ? 'true' : 'false',
                  onClick: event => { event.stopPropagation(); toggleSubtree(setExpanded, rowTagKey(peerKey,session.id), open) },
                }, open ? '▾' : '▸')
              : null,
            actions: h(React.Fragment,null,isMainSession(session)?h(SessionTags,{row:rowTagKey(peerKey,session.id),t}):null,
              h(CopyButton, { text: session.id, label: t('copySessionId'), t, compact: true }),
              isLocal === true
                ? h('button', {
                    style: { ...styles.copyButton, ...styles.copyIconButton },
                    className: 'am-copy am-jump-local',
                    title: pickDisabled(session) ? t('assocSelfDisabled') : t('jumpToLocalSession'),
                    'aria-label': t('jumpToLocalSession'),
                    'aria-disabled': pickDisabled(session) ? 'true' : undefined,
                    'data-jump-local-session': session.id,
                    onClick: event => { event.stopPropagation(); if (!pickDisabled(session)) localSessionActions.jump?.(session.id) },
                  }, '↗')
                : null),
          }),
          open && children.length > 0
            ? h('div', { className: 'am-tree-sub', 'data-subtree-of': session.id },
                children.map(child => renderRow(child, currentDepth + 1)))
            : null)
      }
      return rows.map(node => renderRow(node))
    }

    /**
     * Panel cache: the remote data and view state of the account-mesh panel.
     *
     * DSH renders one main panel at a time, so switching to another view unmounts
     * this component and drops every `useState` it owns. Without a cache the next
     * visit starts empty and immediately asks the peer for the tree and the
     * transcript again. This module-level record survives the unmount, so the
     * panel repaints the previous list, selection, transcript, filters, folds,
     * splitter width, and scroll position at once; the tree poll then refreshes
     * it in the background. A page reload still starts empty.
     */
    const panelCache = {
      tree: null,
      expanded: {},
      selection: null,
      transcript: null,
      transcriptFor: null,
      view: 'conversation',
      treeWidth: 360,
      sessionTotals: new Map(),
      filterQuery: '',
      filterDate: 0,
      filterExact: false,
      autoScroll: true,
      scrollTop: 0,
    }

    const TIME_BASIS_KEY = 'account-mesh.time-basis.v1'
    const loadTimeBasis = () => {
      try {
        const value = typeof window !== 'undefined' ? window.localStorage?.getItem(TIME_BASIS_KEY) : null
        return value === 'created' ? 'created' : 'updated'
      } catch {
        return 'updated'
      }
    }
    const persistTimeBasis = basis => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(TIME_BASIS_KEY, basis === 'created' ? 'created' : 'updated')
      } catch {
        // Storage unavailable: the in-memory selection still applies.
      }
    }

    const DATE_DAYS_KEY = 'account-mesh.time-days.v1'
    const SESSION_FILTER_DAY_OPTIONS = { 1: [1, 2], 3: [3, 4, 5], 7: [6, 7, 8, 9, 10] }
    const defaultDateDays = () => ({ 1: 1, 3: 3, 7: 7 })
    const loadDateDays = () => {
      try {
        const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(DATE_DAYS_KEY) : null
        const parsed = raw ? JSON.parse(raw) : null
        const result = defaultDateDays()
        for (const [key, options] of Object.entries(SESSION_FILTER_DAY_OPTIONS)) {
          const value = Number(parsed?.[key])
          if (options.includes(value)) result[key] = value
        }
        return result
      } catch {
        return defaultDateDays()
      }
    }
    const persistDateDays = days => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(DATE_DAYS_KEY, JSON.stringify({ 1: days[1], 3: days[3], 7: days[7] }))
        }
      } catch {
        // Storage unavailable: the in-memory selection still applies.
      }
    }

    /** `useState` backed by {@link panelCache}, so the value survives a remount. */
    function useCachedState(key, initial) {
      const [value, setValue] = React.useState(() => (key in panelCache ? panelCache[key] : (typeof initial === 'function' ? initial() : initial)))
      React.useEffect(() => { panelCache[key] = value }, [key, value])
      return [value, setValue]
    }

    const MeshPanel = props => {
      const t = props.translate
      const meshState = useMeshState()
      // Link editor state lives in a module store, so the panel repaints when a
      // menu enters the editor or the chip commits. No extra useState: the
      // test stub fills its state queue by position.
      const association = React.useSyncExternalStore(associationStore.subscribe, associationStore.getSnapshot, associationStore.getSnapshot)
      const [tree, setTree] = useCachedState('tree', null)
      const [error, setError] = React.useState(null)
      const [expanded, setExpanded] = useCachedState('expanded', {})
      const [selection, setSelection] = useCachedState('selection', null)
      const [transcript, setTranscript] = useCachedState('transcript', null)
      const selectionRef=React.useRef(selection)
      selectionRef.current=selection
      const currentRead=target=>selectionRef.current?.peer===target.peer && selectionRef.current?.sessionId===target.sessionId
      const [transcriptError, setTranscriptError] = React.useState(null)
      const [loadingMore, setLoadingMore] = React.useState(false)
      const [view, setView] = useCachedState('view', 'conversation')
      const [treeWidth, setTreeWidth] = useCachedState('treeWidth', 360)
      const [dragging, setDragging] = React.useState(false)
      const [forcing, setForcing] = React.useState(false)
      const [fetching, setFetching] = React.useState(false)
      const [fetchError, setFetchError] = React.useState(null)
      const [staged, setStaged] = React.useState(false)
      // Known per-session data totals (from the remote index or a page total).
      const [sessionTotals, setSessionTotals] = useCachedState('sessionTotals', () => new Map())
      // Session-list filter: text query and a date bucket (0 = all, else days).
      const [filterQuery, setFilterQuery] = useCachedState('filterQuery', '')
      const [filterDate, setFilterDate] = useCachedState('filterDate', 0)
      const [openFilterMenu, setOpenFilterMenu] = React.useState(null)
      // Auto-scroll switch: on by default, so every newly opened session lands
      // on its bottom edge once the transcript arrives.
      const [autoScroll, setAutoScroll] = useCachedState('autoScroll', true)
      const [batchTarget, setBatchTarget] = React.useState(null)
      const [batchConfirm, setBatchConfirm] = React.useState(null)
      const [batchNewName, setBatchNewName] = React.useState('')
      const [batchNewColor, setBatchNewColor] = React.useState('#5189c7')
      const [batchError, setBatchError] = React.useState('')
      const [timeBasis, setTimeBasis] = React.useState(loadTimeBasis)
      const [dateDays, setDateDays] = React.useState(loadDateDays)
      const [timeBasisMenu, setTimeBasisMenu] = React.useState(null)
      const resizeRef = React.useRef(null)
      // The transcript body's own overflow container; scrolling acts on it
      // rather than on the window or the pane.
      const transcriptScrollRef = React.useRef(null)
      // Bounds of both filter dropdowns, so an outside press can tell whether a
      // menu itself was the target.
      const moreMenuRef = React.useRef(null)
      const timeBasisMenuRef = React.useRef(null)

      // The filter dropdowns are light-dismiss: an outside press or Escape
      // closes whichever is open. Both listeners run in the capture phase so a
      // row's own handler cannot swallow the dismissal before it reaches them.
      React.useEffect(() => {
        if (openFilterMenu === null) return undefined
        const contains = (ref, target) => ref.current && typeof ref.current.contains === 'function' && ref.current.contains(target)
        const onPointerDown = event => {
          if (!contains(moreMenuRef, event.target)) setOpenFilterMenu(null)
        }
        const onKeyDown = event => {
          if (event.key === 'Escape') setOpenFilterMenu(null)
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [openFilterMenu])

      React.useEffect(() => {
        if (timeBasisMenu === null) return undefined
        const onPointerDown = event => {
          if (timeBasisMenuRef.current && typeof timeBasisMenuRef.current.contains === 'function' && timeBasisMenuRef.current.contains(event.target)) return
          setTimeBasisMenu(null)
        }
        const onKeyDown = event => {
          if (event.key === 'Escape') setTimeBasisMenu(null)
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [timeBasisMenu])

      React.useEffect(() => {
        if (!batchTarget) return undefined
        const onKeyDown = event => {
          if (event.key === 'Escape') setBatchTarget(null)
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => document.removeEventListener('keydown', onKeyDown, true)
      }, [batchTarget])

      /**
       * Consume a pending jump: the linked-session menu writes the ids of one
       * local session's links into the store and opens this panel. The comma
       * list goes straight into the query (exact mode), the date bucket resets,
       * and empty nodes stay visible so every linked row is reachable. The
       * request is cleared in the same tick, so a repaint never re-applies it.
       */
      React.useEffect(() => {
        const ids = association.pendingJump?.ids
        if (!Array.isArray(ids) || ids.length === 0) return
        setFilterQuery(ids.join(','))
        panelCache.filterExact = true
        setFilterDate(0)
        associationStore.set({ ...associationStore.getSnapshot(), pendingJump: null })
      }, [association.pendingJump])

      const onSplitterDown = event => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        resizeRef.current = { id: event.pointerId, startX: event.clientX, startWidth: treeWidth }
        setDragging(true)
      }
      const onSplitterMove = event => {
        const drag = resizeRef.current
        if (!drag || drag.id !== event.pointerId) return
        setTreeWidth(Math.max(240, Math.min(560, drag.startWidth + event.clientX - drag.startX)))
      }
      const onSplitterUp = event => {
        const drag = resizeRef.current
        if (!drag || drag.id !== event.pointerId) return
        resizeRef.current = null
        setDragging(false)
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }

      const treeRequest=React.useRef(0)
      const loadTree = React.useCallback(async () => {
        const revision=++treeRequest.current
        try {
          const response = await fetch('/account-mesh/api/tree', { headers: { accept: 'application/json' } })
          const body = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
          if(revision!==treeRequest.current)return
          const current=selectionRef.current
          if (current?.peer.startsWith('sub-') && !body.peers?.some(p=>p.deviceId===current.peer && p.readable)) {
            selectionRef.current=null
            panelCache.transcriptFor=null
            setTranscript(null)
            setSelection(null)
          }
          setTree(body)
          setError(null)
        } catch (failure) {
          if(revision===treeRequest.current)setError(failure.message)
        }
      }, [])

      React.useEffect(() => {
        let alive = true
        const tick = () => { if (alive) loadTree() }
        // A first visit has nothing to paint, so fetch at once. A remount with a
        // cached tree repaints it immediately and lets the poll below refresh it,
        // so switching views never round-trips the peer.
        if (panelCache.tree === null) tick()
        const timer = setInterval(tick, 15000)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [loadTree])

      /** Record a session's data total once any response reports one. */
      const noteTotal = React.useCallback((target, body) => {
        if (body?.totalBytes == null && body?.itemCount == null) return
        setSessionTotals(current => {
          const next = new Map(current)
          next.set(rowTagKey(target.peer,target.sessionId), { totalBytes: Number(body.totalBytes) || 0, totalItems: Number(body.itemCount) || 0 })
          return next
        })
      }, [])

      /**
       * Pull the compact session index (seq/role/bytes per item, plus totals).
       * The Host serves it from its transfer cache unless `force` is set, so a
       * plain refresh never re-reads the whole session from the peer.
       *
       * Older peers do not support `sessions/index` and answer bad-request;
       * that is not an error the reader should surface — totals simply stay
       * unknown for them until they upgrade.
       */
      const loadIndex = React.useCallback(async (target, force = false) => {
        try {
          const index = await getJson('sessions/index', { peer: target.peer, sessionId: target.sessionId }, force)
          noteTotal(target, index)
          return index
        } catch {
          return null
        }
      }, [noteTotal])

      const loadTranscript = React.useCallback(async (target, fromSeq = 0, force = false) => {
        try {
          const body = await getJson('transcript', { peer: target.peer, sessionId: target.sessionId, fromSeq, limit: 200 }, force)
          if (!currentRead(target)) return
          if (fromSeq === 0) panelCache.transcriptFor = { peer: target.peer, sessionId: target.sessionId }
          setTranscript(current => {
            if (fromSeq === 0 || !current) return body
            return { ...body, items: [...current.items, ...(body.items ?? [])] }
          })
          setTranscriptError(null)
          noteTotal(target, body)
          // Peers that do not report per-page totals: one compact index read
          // sizes the session. Peers that report totalBytes skip this call.
          if (fromSeq === 0 && body.totalBytes == null) loadIndex(target, false)
        } catch (failure) {
          if (currentRead(target)) setTranscriptError(failure.message)
        }
      }, [noteTotal, loadIndex])

      React.useEffect(() => {
        if (!selection) {
          setTranscript(null)
          return
        }
        // The cache already holds this exact session: repaint it immediately AND
        // re-read the peer in the background (stale-while-revalidate). Painting
        // only from the cache would keep showing the state of an earlier visit
        // even after the remote session gained new turns.
        const cached = panelCache.transcriptFor
        if (!selection.peer.startsWith('sub-') && panelCache.transcript && cached
          && cached.peer === selection.peer && cached.sessionId === selection.sessionId) {
          void loadTranscript(selection, 0, true)
          return
        }
        setTranscript(null)
        setTranscriptError(null)
        loadTranscript(selection, 0, false)
      }, [selection, loadTranscript])

      /**
       * Jump the transcript body to its bottom edge; no window scrolling and no
       * smooth traversal. A smooth scroll from scrollTop 0 would animate through
       * the whole transcript, which reads as scrolling up to the top first, so
       * the jump is instant and lands on the last item at once.
       */
      const scrollTranscriptToBottom = () => {
        const node = transcriptScrollRef.current
        if (!node) return
        node.scrollTop = node.scrollHeight
      }

      /**
       * Auto-scroll after a session's transcript has arrived or been appended.
       * Runs after the DOM is committed so `scrollHeight` already includes the
       * rendered items. Opening a session scrolls once; a "load more" append
       * scrolls again after the appended items are committed, so the reader
       * continues at the new bottom instead of being stranded mid-list.
       * Switching the switch back on scrolls once immediately.
       */
      // Seeded from the cache: a remount keeps the restored scroll position
      // instead of treating the cached transcript as a freshly opened session.
      const lastScrolledAtRef = React.useRef({ sessionId: panelCache.selection?.sessionId ?? null, at: panelCache.transcript?.items?.length ?? -1 })
      React.useEffect(() => {
        const sessionId = selection?.sessionId
        if (!autoScroll || !sessionId || !transcript) return
        const node = transcriptScrollRef.current
        if (!node) return
        // Scroll on a newly opened session or on an appended window; the same
        // transcript body without new items has nothing to scroll.
        const at = transcript.items?.length ?? 0
        const last = lastScrolledAtRef.current
        if (last.sessionId === sessionId && last.at === at) return
        lastScrolledAtRef.current = { sessionId, at }
        scrollTranscriptToBottom()
      }, [selection?.sessionId, transcript, autoScroll])

      // A remount restores the cached scroll offset; the auto-scroll effect
      // above skips because its bookkeeping was seeded from the same cache.
      React.useEffect(() => {
        const node = transcriptScrollRef.current
        if (node && panelCache.scrollTop > 0) node.scrollTop = panelCache.scrollTop
      }, [])

      /** Force refresh: bypass the Host cache and re-pull index and window from the peer. */
      const forceRefresh = async () => {
        if (!selection) return
        setForcing(true)
        setTranscript(null)
        setTranscriptError(null)
        try {
          await loadIndex(selection, true)
          await loadTranscript(selection, 0, true)
        } finally {
          setForcing(false)
        }
      }

      const toggle = key => setExpanded(current => ({ ...current, [key]: current[key] === false }))
      const isOpen = key => expanded[key] !== false

      const livePeers = new Map((meshState.data?.peers ?? []).map(peer => [peer.deviceId, peer]))
      const peers = (tree?.peers ?? []).map(peer => {
        const type = livePeers.get(peer.deviceId)?.deviceType
        return !peer.deviceType && type ? { ...peer, deviceType: type } : peer
      }).sort((left, right) => comparePeers(left, right, timeBasis))
      const tags = React.useSyncExternalStore(tagStore.subscribe,tagStore.getSnapshot,tagStore.getSnapshot)
      const accounts = new Map([...(tree?.accounts ?? []),...peers].map(p=>[p.accountId ?? 'main-local',p]))
      const sessionFilter = createSessionFilter({
        query: filterQuery,
        dateBucket: filterDate,
        dateDays: filterDate ? dateDays[filterDate] : 0,
        now: Date.now(),
        forceExact: panelCache.filterExact === true,
        timeBasis,
      })
      // The Local tag follows physical online remote sessions (before any
      // filter) while auto-hide is on; a manual tag click turns auto-hide off.
      const hasOnlineRemoteSessions = peers.some(peer => !isLocalPeer(peer) && peer.online === true && peerHasSessions(peer))
      const localAutoHideOverride = React.useSyncExternalStore(localAutoHideOverrideStore.subscribe, localAutoHideOverrideStore.getSnapshot, localAutoHideOverrideStore.getSnapshot)
      const autoHideLocal = meshState.data?.localTest?.enabled === true && !localAutoHideOverride
      React.useEffect(() => {
        if (meshState.data?.localTest?.enabled !== true && localAutoHideOverrideStore.getSnapshot()) localAutoHideOverrideStore.set(false)
      }, [meshState.data?.localTest?.enabled])
      const blocked = new Set(tags.blocked.filter(id=>!tags.hidden.includes(id)))
      if (!tags.hidden.includes('local')) {
        if (autoHideLocal) {
          if (hasOnlineRemoteSessions) blocked.add('local')
          else blocked.delete('local')
        }
      }
      const reachablePeers = sessionFilter.exact ? peers : peers.filter(peer=>!blocked.has('account:'+(peer.accountId ?? 'main-local')) &&
        !blocked.has(peer.online === true ? 'online' : 'offline') && !blocked.has(peer.deviceType))
      const offlinePeers = reachablePeers.filter(peer => peer.online !== true)
      const verifiedPeers = reachablePeers.filter(peer => peer.online === true)
      const hasSessionExclusions = !sessionFilter.exact && builtins.session.some(([id]) => blocked.has(id))
      const hideEmptyNodes = blocked.has('empty')
      const customById = new Map(tags.custom.map(tag => [tag.id, tag]))
      const customOrder = new Map((tags.order.custom ?? tags.custom.map(tag => tag.id)).map((id, index) => [id, index]))
      const tagSetFor = (peerKey, session) => {
        const ids = (tags.assigned[rowTagKey(peerKey, session.id)] ?? []).filter(id => customById.has(id))
        return [...new Set(ids)].sort((a, b) => (customOrder.get(a) ?? 0) - (customOrder.get(b) ?? 0) || a.localeCompare(b))
      }
      const tagSetKey = ids => JSON.stringify(ids)
      const tagLabel = ids => ids.map(id => customById.get(id)?.label ?? id).join(' ')
      const tagLabelNode = ids => ids.map((id, index) => {
        const tag = customById.get(id)
        const label = tag?.label ?? id
        const color = tag?.color ?? 'var(--dsw-alias-label-primary)'
        return h('span', {
          key: id,
          style: { ...tagBadgeStyle(color), ...(index < ids.length - 1 ? { marginRight: '4px' } : null) },
        }, label)
      })
      const tagVisible = ids => ids.length === 0 || sessionFilter.exact ? true : tags.mode === 'filter'
        ? !ids.some(id => blocked.has(id))
        : ids.some(id => !blocked.has(id))
      const linked = new Set()
      for (const item of Object.values(association.bySession ?? {}).flat()) {
        let deviceId = item.deviceId
        if (!deviceId) {
          // Older links may store only the peer's ID or its displayed short ID.
          deviceId = peers.find(peer => peer.deviceId === item.peer)?.deviceId
          if (!deviceId) {
            const matches = peers.filter(peer => peer.shortId && peer.shortId === item.peer)
            if (matches.length !== 1) continue
            deviceId = matches[0].deviceId
          }
        }
        linked.add(rowTagKey(deviceId,item.sessionId))
      }
      const visibleByDevice = new Map()
      const sourceOf = session => session.source ?? 'dsh'
      const sourcesOf = peer => {
        const declared = Array.isArray(peer.sources) ? peer.sources : []
        const sources = new Map([['dsh', { id: 'dsh', label: 'dsh', builtin: true }]])
        for (const source of declared) if (source?.id) sources.set(source.id, source)
        for (const workspace of peer.workspaces ?? []) for (const session of workspace.sessions ?? []) {
          const id = sourceOf(session)
          if (!sources.has(id)) sources.set(id, { id, label: id })
        }
        return [...sources.values()]
      }
      const visibleBranches = peer => {
        if (visibleByDevice.has(peer)) return visibleByDevice.get(peer)
        const workspaces = peer.workspaces ?? []
        const branches = []
        for (const source of sourcesOf(peer)) {
          if (!sessionFilter.exact && blocked.has('source:' + source.id)) continue
          const sourceWorkspaces = workspaces
            .map(workspace => ({ ...workspace, sessions: (workspace.sessions ?? []).filter(session => sourceOf(session) === source.id) }))
            .filter(workspace => source.id === 'dsh' || (workspace.sessions ?? []).length > 0)
          // Every session of this source, noise filter only: a child whose parent
          // sits in another workspace must still nest under that parent, and the
          // text/date filters are applied by the builder below.
          const allSessions = sourceWorkspaces.flatMap(workspace => workspace.sessions ?? [])
          const childrenOf = indexChildSessions(allSessions)
          const queryKeep = sessionFilter.keepFor(peer)
          const keep = session => isVisibleSession(session,sessionTotals,t,peer.deviceId) && queryKeep(session)
          const passesTags = session => {
            if (sessionFilter.exact) return true
            const key=rowTagKey(peer.deviceId,session.id)
            return !(blocked.has('parent') && childrenOf.has(session.id)) &&
              !(blocked.has('child') && !isMainSession(session)) && !blocked.has(linked.has(key) ? 'linked' : 'unlinked')
          }
          // Keep matching descendants reachable when a tag hides their parent.
          const prune = nodes => nodes.flatMap(node=>{
            const children=prune(node.children)
            if (!passesTags(node.session)) return children
            // A search-only ancestor disappears when tags exclude its last matching descendant.
            if (node.forceOpen && !children.length && !keep(node.session)) return []
            return [{...node,children}]
          })
          const entries = sourceWorkspaces.map(workspace => {
            const raw = buildWorkspaceTree(workspace,sourceWorkspaces,childrenOf,keep,sessionFilter.promoteChildMatches,timeBasis)
            const customVisibleTree = nodes => nodes.filter(node => {
              if (sessionFilter.exact) return true
              const ids = tagSetFor(peer.deviceId, node.session)
              return ids.length === 0 || tagVisible(ids)
            })
            const tree = customVisibleTree(hasSessionExclusions ? prune(raw) : raw)
            const workspaceKey = source.id === 'dsh' ? `${peer.deviceId}/${workspace.id}` : `${peer.deviceId}/${source.id}/${workspace.id}`
            return {
              workspace,
              workspaceKey,
              // The workspace count names the rows this workspace owns: its main
              // session rows after every filter, not its child descendants.
              sessions: tree.map(node => node.session),
              matched: descendantSessions(tree).length,
              tree,
            }
          })
          const visible = hideEmptyNodes ? entries.filter(entry => entry.tree.length > 0) : entries
          branches.push({ source, workspaces: visible })
        }
        visibleByDevice.set(peer,branches)
        return branches
      }
      const visibleWorkspaces = peer => visibleBranches(peer).flatMap(branch => branch.workspaces)
      const shownPeers = hideEmptyNodes
        ? verifiedPeers.filter(peer => visibleBranches(peer).some(branch => branch.workspaces.length > 0))
        : verifiedPeers
      const totalSessions = shownPeers.reduce(
        (sum, peer) => sum + visibleBranches(peer).reduce(
          (branchSum, branch) => branchSum + branch.workspaces.reduce(
            (count, entry) => count + descendantSessions(entry.tree).length,
            0,
          ),
          0,
        ),
        0,
      )
      const disableLocalAutoHide = () => {
        if (meshState.data?.localTest?.enabled !== true || localAutoHideOverrideStore.getSnapshot()) return
        localAutoHideOverrideStore.set(true)
        try {
          void post('local-test', { enabled: false }).then(() => meshState.refresh?.()).catch(() => {})
        } catch {
          // No fetch in non-browser hosts; the local override still applies.
        }
      }
      const toggleLocalTag = () => {
        const current = tagStore.getSnapshot()
        const baseBlocked = new Set(current.blocked.filter(id => !current.hidden.includes(id)))
        const effectiveHidden = current.hidden.includes('local') ? false
          : autoHideLocal ? hasOnlineRemoteSessions : baseBlocked.has('local')
        const nextBlocked = effectiveHidden
          ? current.blocked.filter(id => id !== 'local')
          : [...new Set([...current.blocked, 'local'])]
        updateTags({ ...current, blocked: nextBlocked })
        if (!sessionFilter.exact) disableLocalAutoHide()
      }
      const moreMenuOpen = openFilterMenu === 'more'
      const showDateTabs = treeWidth >= FILTER_BAR_INLINE_MIN_WIDTH
      const moreItemCount = (showDateTabs ? 0 : SESSION_FILTER_DAYS.length) + (sessionFilter.active ? 1 : 0)
      const moreMenuActive = showDateTabs ? sessionFilter.active : (filterDate !== 0 || sessionFilter.active)
      const retry = async deviceId => {
        try {
          await post('reconnect', { deviceId })
          await loadTree()
        } catch (failure) {
          setError(failure.message)
        }
      }

      /**
       * One picked item for a remote session row, built here because `pickOf`
       * lives inside `apply`. Same shape as the committed table, so a pick made
       * in the panel and one made through the menu are interchangeable.
       */
      const pickItem = (peer, session, workspaceKey) => ({
        peer: peer?.shortId ?? peer?.deviceId ?? '',
        deviceId: peer?.deviceId ?? '',
        sessionId: session?.id ?? '',
        title: session?.title ?? '',
        workspaceKey: workspaceKey ?? '',
        local: isLocalPeer(peer),
      })
      const isSelfPick = (peer, session) => isLocalPeer(peer) && association.target?.sessionId === session?.id
      /** Toggle one session in the editor selection; the store is the single source. */
      const togglePick = (peer, session, workspaceKey) => {
        if (isSelfPick(peer, session)) return
        const state = associationStore.getSnapshot()
        const item = pickItem(peer, session, workspaceKey)
        const key = assocKey(item)
        const picks = (state.picks ?? []).some(entry => assocKey(entry) === key)
          ? (state.picks ?? []).filter(entry => assocKey(entry) !== key)
          : [...(state.picks ?? []), item]
        associationStore.set({ ...state, picks })
      }
      /** Every session row currently visible in the tree, in display order. */
      const visiblePickRows = shownPeers.flatMap(peer => visibleWorkspaces(peer).flatMap(entry =>
        descendantSessions(entry.tree).filter(session => !isSelfPick(peer, session)).map(session => ({
          peer,
          session,
          workspaceKey: entry.workspaceKey,
        }))))
      const visiblePickKeys = new Set(visiblePickRows.map(row => assocKey(pickItem(row.peer, row.session, row.workspaceKey))))
      const pickedKeys = new Set((association.picks ?? []).map(assocKey))
      const allVisibleSelected = visiblePickKeys.size > 0 && [...visiblePickKeys].every(key => pickedKeys.has(key))
      /** Select-all acts on the visible rows only: clear them when every one is picked, else add the missing ones. */
      const toggleSelectAll = () => {
        const state = associationStore.getSnapshot()
        const picks = state.picks ?? []
        const next = allVisibleSelected
          ? picks.filter(entry => !visiblePickKeys.has(assocKey(entry)))
          : [...picks, ...visiblePickRows.filter(row => !pickedKeys.has(assocKey(pickItem(row.peer, row.session, row.workspaceKey))))
              .map(row => pickItem(row.peer, row.session, row.workspaceKey))]
        associationStore.set({ ...state, picks: next })
      }

      const transfer = meshState.data?.transfer ?? null
      const activeTransfer = (meshState.data?.transfers ?? []).find(entry =>
        entry.peerId === selection?.peer && entry.sessionId === selection?.sessionId) ?? null

      const startFetch = async () => {
        if (!selection || fetching) return
        setFetching(true)
        setFetchError(null)
        setStaged(false)
        try {
          const body = await post('fetch', { peer: selection.peer, sessionId: selection.sessionId, priority: 'dialog' })
          if (!currentRead(selection)) return
          panelCache.transcriptFor={peer:selection.peer,sessionId:selection.sessionId}
          setTranscript({
            session: { id: selection.sessionId, cwd: null, createdAt: null },
            fromSeq: 0,
            nextSeq: 0,
            hasMore: false,
            items: body.items ?? [],
            bytes: body.archiveBytes ?? 0,
            cached: false,
          })
        } catch (failure) {
          setFetchError(failure.message)
        } finally {
          setFetching(false)
        }
      }

      // Stage the dialog as soon as all P0 blocks are in memory; the rest of
      // the session continues pulling and the reasoning blocks stay locked
      // until the full archive is decoded.
      React.useEffect(() => {
        if (!fetching || staged || !activeTransfer?.dialogReady || !activeTransfer.transferId) return
        let alive = true
        fetch(`/account-mesh/api/transfer/dialog?transferId=${encodeURIComponent(activeTransfer.transferId)}`)
          .then(response => response.json())
          .then(body => {
            if (!alive || !body?.ready) return
            setTranscript(current => ({
              ...(current ?? { session: { id: selection?.sessionId }, fromSeq: 0, nextSeq: 0 }),
              hasMore: false,
              items: body.items ?? [],
              bytes: 0,
              cached: false,
            }))
            setStaged(true)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [activeTransfer?.transferId, activeTransfer?.dialogReady, fetching, staged, selection?.sessionId])

      const transcriptBody = () => {
        if (!selection) return h('div', { style: styles.empty }, t('selectSessionHint'))
        if (transcriptError) return h('div', { style: styles.empty }, `${t('error')}: ${transcriptError}`)
        if (!transcript) return h('div', { style: styles.empty }, t('waiting'))
        const items = transcript.items ?? []
        const locked = fetching || staged
        const progress = activeTransfer
          ? activeTransfer.mode === 'jsonl'
            ? fill(t('jsonlProgress'), {
                received: activeTransfer.receivedItems ?? 0,
                total: activeTransfer.totalItems ? activeTransfer.totalItems : '?',
              })
            : fill(t('fetchProgress'), {
                received: activeTransfer.receivedBlocks ?? 0,
                total: activeTransfer.totalBlocks ?? 0,
                percent: activeTransfer.totalBlocks
                  ? Math.round((activeTransfer.receivedBlocks ?? 0) / activeTransfer.totalBlocks * 100)
                  : 0,
              })
          : null
        // Peer pulls use JLC whenever the Host has the native module loaded, in
        // either edition; only a Host without it pages JSONL serially.
        const nativeMode = transfer?.peerAvailable !== true
        const nativeDownload = transferLink(transfer?.links?.download)
        const nativePromo = fetching && nativeMode
          ? h('div', { style: { ...styles.hint, padding: '6px 14px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
              h('span', null, t('nativePromo')),
              nativeDownload
                ? h('a', { href: nativeDownload.url, target: '_blank', rel: 'noreferrer', style: styles.link }, nativeDownload.label)
                : null)
          : null
        const content = view === 'conversation'
          ? conversationNodes(items, t, locked)
          : items.map(item => h(TrajectoryItem, { key: item.seq, item, t, locked }))
        return h(React.Fragment, null,
          nativePromo,
          progress ? h('div', { style: { ...styles.hint, padding: '6px 14px' } }, progress) : null,
          staged ? h('div', { style: { ...styles.hint, padding: '0 14px 6px' } }, t('fetchDialogReady')) : null,
          fetchError ? h('div', { style: { ...styles.error, padding: '6px 14px' } }, `${t('fetchFailed')}: ${fetchError}`) : null,
          h('div', {
            ref: transcriptScrollRef,
            style: { flex: 1, overflow: 'auto' },
            // The cache remembers where the reader was, so returning to the
            // panel lands on the same line instead of the top or the bottom.
            onScroll: event => { panelCache.scrollTop = event.currentTarget.scrollTop },
          },
            content.length === 0
              ? h('div', { style: styles.empty }, view === 'conversation' ? t('emptyConversation') : t('emptyTrajectory'))
              : null,
            content),
          transcript.hasMore
            ? h('div', { style: { padding: '8px 14px', borderTop: '1px solid var(--dsw-alias-border-l2)' } },
                h('button', {
                  style: styles.button,
                  className: 'am-button',
                  disabled: loadingMore,
                  onClick: async () => {
                    setLoadingMore(true)
                    await loadTranscript(selection, transcript.nextSeq)
                    setLoadingMore(false)
                  },
                }, t('loadMore')))
            : null)
      }

      const eligibleBatchSessions = target => {
        if (!target) return []
        const peer = shownPeers.find(entry => entry.deviceId === target.peerId)
        if (!peer) return []
        const wanted = Array.isArray(target.sessionIds) ? new Set(target.sessionIds) : null
        const branches = visibleBranches(peer).filter(branch => wanted || !target.sourceId || branch.source.id === target.sourceId)
        const sessions = []
        for (const branch of branches) {
          for (const entry of branch.workspaces) {
            if (!wanted && target.workspaceKey && entry.workspaceKey !== target.workspaceKey) continue
            const nodes = wanted ? entry.tree : target.tagKey
              ? entry.tree.filter(node => tagSetKey(isMainSession(node.session) ? tagSetFor(peer.deviceId, node.session) : []) === target.tagKey)
              : entry.tree
            for (const node of nodes) for (const session of descendantSessions([node])) {
              if (!isMainSession(session)) continue
              if (wanted && !wanted.has(session.id)) continue
              sessions.push(session)
            }
          }
        }
        return [...new Map(sessions.map(session => [session.id, session])).values()]
      }
      const batchSessions = batchTarget ? eligibleBatchSessions(batchTarget) : []
      const batchTagState = tagId => {
        if (!batchTarget || batchSessions.length === 0) return { count: 0, all: false, mixed: false }
        const count = batchSessions.reduce((sum, session) => sum + ((tags.assigned[rowTagKey(batchTarget.peerId, session.id)] ?? []).includes(tagId) ? 1 : 0), 0)
        return { count, all: count === batchSessions.length, mixed: count > 0 && count < batchSessions.length }
      }
      const batchToggleTag = tagId => {
        if (!batchTarget || batchSessions.length === 0) return
        const current = tagStore.getSnapshot()
        const assigned = { ...current.assigned }
        const all = batchSessions.every(session => (assigned[rowTagKey(batchTarget.peerId, session.id)] ?? []).includes(tagId))
        for (const session of batchSessions) {
          const key = rowTagKey(batchTarget.peerId, session.id)
          const ids = assigned[key] ?? []
          const next = all ? ids.filter(id => id !== tagId) : (ids.includes(tagId) ? ids : [...ids, tagId])
          if (next.length) assigned[key] = next
          else delete assigned[key]
        }
        updateTags({ ...current, assigned })
      }
      const batchAddTag = event => {
        event.preventDefault()
        if (!batchTarget) return
        const label = batchNewName.trim()
        if (!label) return
        const current = tagStore.getSnapshot()
        if (current.custom.some(tag => tagNameKey(tag.label) === tagNameKey(label))) { setBatchError(t('tagDuplicate')); return }
        const id = 'custom:' + crypto.getRandomValues(new Uint32Array(4)).join('-')
        const tag = { id, label, color: batchNewColor }
        const assigned = { ...current.assigned }
        for (const session of batchSessions) {
          const key = rowTagKey(batchTarget.peerId, session.id)
          assigned[key] = [...new Set([...(assigned[key] ?? []), id])]
        }
        updateTags({ ...current, custom: [...current.custom, tag], assigned })
        setBatchNewName(''); setBatchError('')
      }
      const removeCustomTag = id => {
        const current = tagStore.getSnapshot()
        const assigned = {}
        for (const [row, ids] of Object.entries(current.assigned)) {
          const next = ids.filter(k => k !== id)
          if (next.length) assigned[row] = next
        }
        updateTags({ ...current, assigned, custom: current.custom.filter(c => c.id !== id), blocked: current.blocked.filter(k => k !== id), order: { ...current.order, custom: (current.order.custom ?? []).filter(k => k !== id) } })
        setBatchConfirm(null)
        setBatchTarget(null)
      }
      const openBatch = target => {
        setBatchTarget(target)
        setBatchConfirm(null)
        setBatchNewName('')
        setBatchError('')
        const current = tagStore.getSnapshot()
        if (target.kind === 'peer' || target.kind === 'source') {
          if (current.mode !== 'filter') updateTags({ ...current, mode: 'filter' })
        } else if (target.kind === 'workspace') {
          if (current.mode !== 'show') updateTags({ ...current, mode: 'show' })
        }
      }
      const batchButton = target => h('button', {
        type: 'button',
        className: 'am-button am-batch-open',
        style: { ...styles.button, padding: '0 5px', minHeight: '20px' },
        title: t('batchTags'),
        'aria-label': t('batchTags'),
        onClick: event => { event.stopPropagation(); openBatch(target) },
      }, '…')
      const timeBasisLabel = timeBasis === 'created' ? t('timeBasisCreated') : t('timeBasisUpdated')
      const filterBucketLabel = bucket => {
        if (bucket === 0) return t('sessionFilterAll')
        const days = dateDays[bucket]
        if (bucket === 1 && days === 1) return t('sessionFilterToday')
        return fill(t('sessionFilterRecentDays'), { n: days })
      }
      const dayOptionLabel = (bucket, days) => bucket === 1 && days === 1
        ? t('sessionFilterToday')
        : fill(t('sessionFilterRecentDays'), { n: days })
      const openTimeBasisMenu = (event, bucket = 0) => {
        event.preventDefault()
        event.stopPropagation()
        setOpenFilterMenu(null)
        const width = 180
        const height = 260
        const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024
        const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768
        setTimeBasisMenu({
          x: Math.max(4, Math.min(Number(event.clientX) || 0, viewportWidth - width)),
          y: Math.max(4, Math.min(Number(event.clientY) || 0, viewportHeight - height)),
          bucket,
        })
      }
      const chooseTimeBasis = basis => {
        setTimeBasis(basis)
        persistTimeBasis(basis)
        setTimeBasisMenu(null)
      }
      const chooseBucketDays = (bucket, days) => {
        const next = { ...dateDays, [bucket]: days }
        setDateDays(next)
        persistDateDays(next)
        setTimeBasisMenu(null)
      }

      return h('section', { style: styles.panel },
        h('style', null, PANEL_CSS),
        h('div', { style: styles.panelHead, className: 'am-panel-head', 'data-window-drag': '' },
          h('span', { style: { ...styles.title, margin: 0 } }, t('panelTitle')),
          h(Chip, { tone: 'off' }, t('readOnlyTag')),
          h('span', { style: styles.treeMeta }, fill(t('devicesCount'), { n: shownPeers.length })),
          h('span', { style: { flex: 1 } }),
          error ? h('span', { style: styles.treeMeta }, `${t('error')}: ${error}`) : null,
          h('button', { style: styles.button, className: 'am-button', onClick: () => loadTree() }, t('refresh'))),
        h('div', { style: styles.panelBody },
          h('div', { style: styles.treePane(treeWidth), className: 'am-tree-pane' },
            h('div', { style: styles.treeHeader, className: 'am-tree-header' },
              h('div', { style: styles.paneHead },
                h('span', { style: styles.paneTitle }, t('sessionsPane')),
                h('span', {
                  style: styles.treeMeta,
                  title: sessionFilter.active ? t('sessionFilterHint') : fill(t('sessionsCount'), { n: totalSessions }),
                }, tree === null ? t('waiting') : String(totalSessions))),
              h('div', { style: styles.paneSub, 'aria-live': 'polite' }, association.mode != null ? t('assocPanelHint') : t('panelHint')),
              // Filter bar: text query over titles/session ids/device names plus a
              // date bucket. It only narrows session rows; peer and workspace nodes
              // stay listed so the tree keeps its shape while filtering.
              h('div', { style: styles.filterBar },
                h('input', {
                  type: 'search',
                  style: { ...styles.input, ...styles.filterInput },
                  className: 'am-input am-filter-input',
                  value: filterQuery,
                  placeholder: t('sessionFilterPlaceholder'),
                  'aria-label': t('sessionFilterPlaceholder'),
                  onChange: event => { panelCache.filterExact = false; setFilterQuery(event.currentTarget.value) },
                  onKeyDown: event => {
                    if (event.key === 'Escape') { panelCache.filterExact = false; setFilterQuery('') }
                  },
                }),
                // Wide panes fit the four date buckets on the row; narrower panes
                // fold them into the "…" list instead of wrapping to a second line.
                showDateTabs
                  ? SESSION_FILTER_DAYS.map(bucket => h('button', {
                      key: bucket,
                      style: { ...styles.tab(filterDate === bucket), flex: 'none', padding: '4px 10px' },
                      className: filterDate === bucket ? 'am-tab am-tab-active' : 'am-tab',
                      onClick: () => setFilterDate(bucket),
                      onContextMenu: event => openTimeBasisMenu(event, bucket),
                      title: fill(t('timeBasisHint'), { basis: timeBasisLabel }),
                      'aria-pressed': filterDate === bucket,
                    }, filterBucketLabel(bucket)))
                  : null,
                // Overflow list: whatever no longer fits on the filter row — the
                // date buckets on a narrow pane, and the clear action whenever a
                // filter is active. The trigger is the "…" affordance itself.
                moreItemCount > 0
                  ? h('div', { ref: moreMenuRef, style: styles.filterMenuWrap, className: 'am-filter-more-wrap' },
                      h('button', {
                        type: 'button',
                        style: { ...styles.tab(moreMenuOpen || moreMenuActive), flex: 'none', padding: '4px 10px' },
                        className: moreMenuOpen ? 'am-tab am-tab-active am-filter-more-button' : 'am-tab am-filter-more-button',
                        'aria-expanded': moreMenuOpen,
                        'aria-controls': FILTER_MORE_ID,
                        title: t('filterMoreHint'),
                        'aria-label': t('filterMoreLabel'),
                        onClick: () => setOpenFilterMenu(open => open === 'more' ? null : 'more'),
                      }, '…'),
                      h('div', {
                        id: FILTER_MORE_ID,
                        role: 'group',
                        'aria-label': t('filterMoreLabel'),
                        className: 'am-filter-more',
                        style: { ...styles.filterMenu, display: moreMenuOpen ? 'flex' : 'none' },
                      },
                        showDateTabs
                          ? null
                          : SESSION_FILTER_DAYS.map(bucket => h('button', {
                              key: bucket,
                              type: 'button',
                              style: { ...styles.filterMenuItem, ...(filterDate === bucket ? styles.filterMenuItemActive : null) },
                              className: filterDate === bucket ? 'am-filter-menu-item am-filter-menu-item-active' : 'am-filter-menu-item',
                              'aria-pressed': filterDate === bucket,
                              onContextMenu: event => openTimeBasisMenu(event, bucket),
                              title: fill(t('timeBasisHint'), { basis: timeBasisLabel }),
                              onClick: () => {
                                setFilterDate(bucket)
                                setOpenFilterMenu(null)
                              },
                            }, `${filterDate === bucket ? '✓' : '\u00a0'} ${filterBucketLabel(bucket)}`)),
                        !showDateTabs && sessionFilter.active ? h('div', { style: styles.filterMenuRule }) : null,
                        sessionFilter.active
                          ? h('button', {
                              type: 'button',
                              style: styles.filterMenuItem,
                              className: 'am-filter-menu-item am-filter-clear',
                              onClick: () => {
                                panelCache.filterExact = false
                                setFilterQuery('')
                                setFilterDate(0)
                                setOpenFilterMenu(null)
                              },
                            }, t('sessionFilterClear'))
                          : null))
                  : null,
                h(TagControls,{tags,accounts,sources:tree?.sources ?? [],t,narrow:treeWidth<FILTER_BAR_INLINE_MIN_WIDTH,effectiveBlocked:blocked,onLocalToggle:toggleLocalTag})),
              sessionFilter.active && tree !== null
                ? h('div', { style: { ...styles.treeMeta, padding: '0 10px 6px' }, className: 'am-filter-hint' },
                    sessionFilter.exact
                      ? fill(t('sessionFilterExactHint'), { n: totalSessions })
                      : fill(t('sessionFilterHint'), { n: totalSessions }))
                : null),
            timeBasisMenu
              ? ReactDOM.createPortal(
                  h('div', {
                    ref: timeBasisMenuRef,
                    className: 'am-time-basis-menu',
                    role: 'menu',
                    'aria-label': t('timeBasisTitle'),
                    style: { left: `${timeBasisMenu.x}px`, top: `${timeBasisMenu.y}px` },
                    onClick: event => event.stopPropagation(),
                  },
                    h('div', { style: { ...styles.treeMeta, padding: '2px 6px' } }, t('timeBasisTitle')),
                    h('button', {
                      type: 'button', role: 'menuitemradio', 'aria-checked': timeBasis === 'updated',
                      style: { ...styles.filterMenuItem, ...(timeBasis === 'updated' ? styles.filterMenuItemActive : null) },
                      onClick: () => chooseTimeBasis('updated'),
                    }, `${timeBasis === 'updated' ? '✓' : '\u00a0'} ${t('timeBasisUpdated')}`),
                    h('button', {
                      type: 'button', role: 'menuitemradio', 'aria-checked': timeBasis === 'created',
                      style: { ...styles.filterMenuItem, ...(timeBasis === 'created' ? styles.filterMenuItemActive : null) },
                      onClick: () => chooseTimeBasis('created'),
                    }, `${timeBasis === 'created' ? '✓' : '\u00a0'} ${t('timeBasisCreated')}`),
                    timeBasisMenu.bucket > 0 ? [
                      h('div', { key: 'days-rule', style: styles.filterMenuRule }),
                      h('div', { key: 'days-title', style: { ...styles.treeMeta, padding: '2px 6px' } }, t('timeDaysTitle')),
                      ...(SESSION_FILTER_DAY_OPTIONS[timeBasisMenu.bucket] ?? []).map(days => {
                        const selected = dateDays[timeBasisMenu.bucket] === days
                        return h('button', {
                          key: 'days:' + days, type: 'button', role: 'menuitemradio', 'aria-checked': selected,
                          style: { ...styles.filterMenuItem, ...(selected ? styles.filterMenuItemActive : null) },
                          onClick: () => chooseBucketDays(timeBasisMenu.bucket, days),
                        }, `${selected ? '✓' : '\u00a0'} ${dayOptionLabel(timeBasisMenu.bucket, days)}`)
                      })
                    ] : null),
                  document.body)
              : null,
            // Every peer hidden by the empty-node rule: name why, so the pane
            // never looks broken when a filter matched nothing anywhere.
            verifiedPeers.length > 0 && shownPeers.length === 0 && tree !== null
              ? h('div', { style: styles.empty }, t('sessionFilterNoMatch'))
              : null,
            shownPeers.length === 0 && verifiedPeers.length === 0 && tree !== null
              ? h('div', { style: styles.empty }, t('noPeersOnline'))
              : null,
            shownPeers.map(peer => {
              const peerKey = peer.deviceId
              const peerOpen = isOpen(peerKey)
              const branches = visibleBranches(peer)
              const mainIdsOf = workspaces => workspaces.flatMap(entry => entry.sessions.filter(isMainSession).map(session => session.id))
              const renderSessionRows = (nodes, workspaceKey, sessionDepth) => renderSessionTree({
                rows: nodes,
                peerKey,
                depth: sessionDepth,
                expanded,
                setExpanded,
                selection,
                onSelect: session => setSelection({ peer: peerKey, sessionId: session.id, title: session.title, workspaceKey }),
                translate: t,
                sessionTotals,
                association,
                onTogglePick: session => togglePick(peer, session, workspaceKey),
                isLocal: isLocalPeer(peer),
                timeBasis,
              })
              const groupsOf = nodes => {
                const groups = new Map()
                for (const node of nodes) {
                  const ids = isMainSession(node.session) ? tagSetFor(peerKey, node.session) : []
                  const key = tagSetKey(ids)
                  if (!groups.has(key)) groups.set(key, { ids, nodes: [] })
                  groups.get(key).nodes.push(node)
                }
                return [...groups.values()]
              }
              const renderTagHeader = (ids, count, key, depth, target) => h(TreeRow, {
                depth,
                label: tagLabel(ids),
                labelNode: tagLabelNode(ids),
                meta: fill(t('sessionsCount'), { n: count }),
                detail: tagLabel(ids),
                icon: h('span', { style: { color: customById.get(ids[0])?.color ?? 'var(--dsw-alias-label-primary)' } }, '●'),
                expandable: true,
                expanded: isOpen(key),
                onClick: () => toggle(key),
                actions: batchButton(target),
              })
              const renderDisplayWorkspace = (entry, workspaceKey, sessionDepth, sourceId) => {
                const groups = groupsOf(entry.tree)
                const tagged = groups.filter(group => group.ids.length > 0 && tagVisible(group.ids))
                  .sort((a, b) => tagLabel(a.ids).localeCompare(tagLabel(b.ids)))
                const untagged = groups.find(group => group.ids.length === 0)
                return h(React.Fragment, null,
                  tagged.map(group => {
                    const key = `tagset:${workspaceKey}:${tagSetKey(group.ids)}`
                    return h('div', { key },
                      renderTagHeader(group.ids, group.nodes.length, key, sessionDepth, {
                        kind: 'tag', peerId: peerKey, sourceId, workspaceKey: entry.workspaceKey,
                        tagKey: tagSetKey(group.ids), label: tagLabel(group.ids),
                        sessionIds: group.nodes.filter(node => isMainSession(node.session)).map(node => node.session.id),
                      }),
                      isOpen(key) ? renderSessionRows(group.nodes, workspaceKey, sessionDepth + 1) : null)
                  }),
                  untagged ? renderSessionRows(untagged.nodes, workspaceKey, sessionDepth) : null)
              }
              const renderWorkspaceRow = (entry, workspaceKey, workspaceDepth, sessionDepth, nodes, displayMode, sourceId, tagKey) => {
                const workspace = entry.workspace
                const workspaceOpen = isOpen(workspaceKey)
                const visibleCount = displayMode
                  ? groupsOf(nodes).reduce((sum, group) => sum + (group.ids.length === 0 || tagVisible(group.ids) ? group.nodes.length : 0), 0)
                  : nodes.length
                if (hideEmptyNodes && visibleCount === 0) return null
                return h('div', { key: workspaceKey },
                  h(TreeRow, {
                    depth: workspaceDepth,
                    label: workspace.name || workspace.title || t('workspaceUnknown'),
                    meta: fill(t('sessionsCount'), { n: visibleCount }),
                    detail: workspaceDetail(workspace, t),
                    icon: h(FolderIcon, { open: workspaceOpen, selected: selection?.workspaceKey === workspaceKey }),
                    expandable: true,
                    expanded: workspaceOpen,
                    onClick: () => toggle(workspaceKey),
                    actions: batchButton({
                      kind: 'workspace', peerId: peerKey, sourceId, workspaceKey: entry.workspaceKey,
                      ...(tagKey ? { tagKey } : {}),
                      label: workspace.name || workspace.title || t('workspaceUnknown'),
                      sessionIds: nodes.filter(node => isMainSession(node.session)).map(node => node.session.id),
                    }),
                  }),
                  workspaceOpen
                    ? (displayMode
                      ? renderDisplayWorkspace({ ...entry, tree: nodes }, workspaceKey, sessionDepth, sourceId)
                      : renderSessionRows(nodes, workspaceKey, sessionDepth))
                    : null)
              }
              const renderBranch = (branch, workspaceDepth, sessionDepth) => {
                if (sessionFilter.exact || tags.mode === 'show') {
                  return branch.workspaces
                    .map(entry => renderWorkspaceRow(entry, entry.workspaceKey, workspaceDepth, sessionDepth, entry.tree, true, branch.source.id))
                    .filter(Boolean)
                }
                const tagGroups = new Map()
                const untagged = []
                for (const entry of branch.workspaces) {
                  const groups = groupsOf(entry.tree)
                  const plain = groups.find(group => group.ids.length === 0)
                  if (plain) untagged.push({ entry, nodes: plain.nodes })
                  for (const group of groups) {
                    if (group.ids.length === 0 || !tagVisible(group.ids)) continue
                    const key = tagSetKey(group.ids)
                    if (!tagGroups.has(key)) tagGroups.set(key, { ids: group.ids, workspaces: new Map() })
                    const scopedKey = `${entry.workspaceKey}/${key}`
                    tagGroups.get(key).workspaces.set(scopedKey, { entry, nodes: group.nodes, workspaceKey: scopedKey })
                  }
                }
                const taggedRows = [...tagGroups.values()]
                  .sort((a, b) => tagLabel(a.ids).localeCompare(tagLabel(b.ids)))
                  .map(group => {
                    const key = `tagset:${peerKey}:${branch.source.id}:${tagSetKey(group.ids)}`
                    const entries = [...group.workspaces.values()]
                    const total = entries.reduce((sum, item) => sum + item.nodes.length, 0)
                    return h('div', { key },
                      renderTagHeader(group.ids, total, key, workspaceDepth, {
                        kind: 'tag', peerId: peerKey, sourceId: branch.source.id,
                        tagKey: tagSetKey(group.ids), label: tagLabel(group.ids),
                        sessionIds: entries.flatMap(item => item.nodes.filter(node => isMainSession(node.session)).map(node => node.session.id)),
                      }),
                      isOpen(key)
                        ? entries.map(item => renderWorkspaceRow(item.entry, item.workspaceKey, workspaceDepth + 1, workspaceDepth + 2, item.nodes, false, branch.source.id, tagSetKey(group.ids))).filter(Boolean)
                        : null)
                  })
                const untaggedRows = untagged
                  .map(item => renderWorkspaceRow(item.entry, item.entry.workspaceKey, workspaceDepth, workspaceDepth + 1, item.nodes, false, branch.source.id))
                  .filter(Boolean)
                return [...taggedRows, ...untaggedRows]
              }
              // /api/tree has no rate (it is derived in the panel from two
              // snapshots); join the live /api/state peer for the hover detail.
              const livePeer = livePeers.get(peerKey)
              const detailPeer = livePeer
                ? { ...peer, rate: livePeer.rate ?? null, via: peer.via ?? livePeer.via ?? null, tagless: livePeer.tagless === true, expiresAt: livePeer.expiresAt ?? null }
                : peer
              return h('div', { key: peerKey },
                h(TreeRow, {
                  depth: 0,
                  label: peer.name || peer.shortId,
                  meta: peer.source === 'subaccount' ? peer.accountName : peer.source === 'tailnet' ? `tailscale · ${peer.rttMs != null ? `${peer.rttMs}ms` : peer.shortId}` : peer.shortId,
                  detail: peerDetail(detailPeer, t),
                  icon: h(DeviceBadge,{peer,selected:selection?.peer===peerKey,t}),
                  expandable: true,
                  expanded: peerOpen,
                  onClick: () => toggle(peerKey),
                  actions: batchButton({
                    kind: 'peer', peerId: peerKey, label: peer.name || peer.shortId,
                    sessionIds: branches.flatMap(branch => mainIdsOf(branch.workspaces)),
                  }),
                }),
                peer.error ? h('div', { style: { ...styles.empty, padding: '4px 20px' } }, peer.error) : null,
                peerOpen
                  ? (() => {
                      const dshBranch = branches.find(branch => branch.source.id === 'dsh')
                      const dshWorkspaces = dshBranch?.workspaces ?? []
                      const otherBranches = branches.filter(branch => branch.source.id !== 'dsh' && (!hideEmptyNodes || branch.workspaces.length > 0))
                      if (dshWorkspaces.length === 0 && otherBranches.length === 0) {
                        return h('div', { style: { ...styles.empty, padding: '4px 20px' } },
                          !peer.workspaces?.length ? t('noWorkspaces') : t('noVisibleWorkspaces'))
                      }
                      return h(React.Fragment, null,
                        dshWorkspaces.length > 0 ? renderBranch(dshBranch, 1, 2) : null,
                        otherBranches.map(branch => {
                          const sourceKey = `${peerKey}/source/${branch.source.id}`
                          const sourceOpen = isOpen(sourceKey)
                          const sourceCount = branch.workspaces.reduce((sum, entry) => sum + descendantSessions(entry.tree).length, 0)
                          return h('div', { key: sourceKey },
                            h(TreeRow, {
                              depth: 1,
                              label: fill(t('sourceZone'), { label: branch.source.label ?? branch.source.id }),
                              labelNode: branch.source.color
                                ? h('span', { style: tagBadgeStyle(branch.source.color) }, fill(t('sourceZone'), { label: branch.source.label ?? branch.source.id }))
                                : undefined,
                              meta: fill(t('sessionsCount'), { n: sourceCount }),
                              detail: branch.source.label ?? branch.source.id,
                              icon: h(DeviceBadge, { peer, t }),
                              expandable: true,
                              expanded: sourceOpen,
                              onClick: () => toggle(sourceKey),
                              actions: batchButton({
                                kind: 'source', peerId: peerKey, sourceId: branch.source.id,
                                label: fill(t('sourceZone'), { label: branch.source.label ?? branch.source.id }),
                                sessionIds: mainIdsOf(branch.workspaces),
                              }),
                            }),
                            sourceOpen
                              ? (branch.workspaces.length === 0
                                ? h('div', { style: { ...styles.empty, padding: '4px 20px' } }, t('noWorkspaces'))
                                : renderBranch(branch, 2, 3))
                              : null)
                        })
                      )
                    })()
                  : null)
            }),
            offlinePeers.map(peer => h('div', { key: `offline:${peer.deviceId}`, style: { ...styles.empty, padding: '6px 10px' } },
              h('div', { style: { ...styles.row, color: 'var(--dsw-alias-label-secondary)' } },
                h(DeviceBadge,{peer,t}),
                h('span', { style: { ...styles.treeName, color: 'var(--dsw-alias-label-secondary)' } }, peer.name || peer.shortId),
                h(Chip, { tone: 'off' }, t('offlineTag'))),
              h('div', { style: { ...styles.treeMeta, paddingLeft: '18px' } },
                peer.lastSeenAt ? `${t('lastSeen')} ${formatRelative(peer.lastSeenAt, t)}` : `${t('neverSeen')} · ${peer.shortId}`),
              h('div', { style: { paddingLeft: '18px', marginTop: '4px' } },
                h('button', { style: styles.button, className: 'am-button', onClick: () => peer.source==='subaccount' ? loadTree() : retry(peer.deviceId) }, t('retry'))))),
            // Link-editor footer: sticks to the bottom of the tree pane while
            // the list scrolls, and only exists while an editor is open.
            association.mode != null
              ? h('div', { style: styles.assocBar, className: 'am-assoc-bar', role: 'group', 'aria-label': t('assocPanelHint') },
                  h('button', {
                    style: styles.button,
                    className: 'am-button',
                    onClick: toggleSelectAll,
                    'aria-pressed': allVisibleSelected,
                  }, t(allVisibleSelected ? 'assocSelectNone' : 'assocSelectAll')),
                  h('span', { style: styles.treeMeta }, fill(t('assocSelectedCount'), { n: (association.picks ?? []).length })),
                  h('span', { style: { flex: 1 } }),
                  h('button', {
                    style: styles.button,
                    className: 'am-button',
                    onClick: () => assocActions.confirm?.(),
                    disabled: sameSelection(association.picks, association.baseline),
                  }, t(association.mode === 'edit' ? 'assocConfirmEdit' : 'assocConfirm')),
                  h('button', {
                    style: styles.button,
                    className: 'am-button',
                    onClick: () => assocActions.cancel?.(),
                  }, t(association.mode === 'edit' ? 'assocCancelEdit' : 'assocCancel')))
              : null,
            batchTarget
              ? ReactDOM.createPortal(
                  h('div', { style: styles.dialogRoot, role: 'presentation' },
                    h('div', { style: styles.dialogMask, 'aria-hidden': true, onClick: () => setBatchTarget(null) }),
                    h('div', {
                      style: styles.dialogCard,
                      role: 'dialog',
                      'aria-modal': 'true',
                      'aria-label': fill(t('batchTitle'), { name: batchTarget.label ?? '' }),
                      'data-shortcut-modal': 'other',
                      onClick: event => event.stopPropagation(),
                    },
                      h('h2', { style: styles.dialogTitle }, fill(t('batchTitle'), { name: batchTarget.label ?? '' })),
                      batchSessions.length === 0 ? h('p', { style: styles.hint }, t('batchNoSessions')) : null,
                      h('div', { style: styles.dialogDetails },
                        tags.custom.map(tag => {
                          const state = batchTagState(tag.id)
                          if (batchConfirm === tag.id) return h('div', { key: tag.id, className: 'am-batch-row' },
                            h('span', { style: { ...styles.dialogBody, flex: 1 } }, t('batchDeleteHint')),
                            h('button', { style: styles.button, className: 'am-button', onClick: () => removeCustomTag(tag.id) }, t('batchConfirmDelete')),
                            h('button', { style: styles.button, className: 'am-button', onClick: () => setBatchConfirm(null) }, t('batchCancel')))
                          return h('div', { key: tag.id, className: 'am-batch-row' },
                            h('input', {
                              type: 'checkbox',
                              checked: state.all,
                              disabled: batchSessions.length === 0,
                              style: { accentColor: 'var(--dsw-alias-brand-primary)' },
                              ref: element => { if (element) element.indeterminate = state.mixed },
                              onChange: () => batchToggleTag(tag.id),
                              'aria-label': tag.label,
                            }),
                            h('span', { style: { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center' } },
                              h('span', { style: tagBadgeStyle(tag.color) }, tag.label)),
                            h('span', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px' } }, state.all ? t('batchStateAll') : state.mixed ? t('batchStateMixed') : t('batchStateNone')),
                            h('button', {
                              type: 'button', className: 'am-button am-batch-delete', style: { ...styles.button, padding: '0 5px' },
                              title: t('tagDelete'), 'aria-label': t('tagDelete') + ' · ' + tag.label,
                              onClick: () => setBatchConfirm(tag.id),
                            }, '×'))
                        })),
                      h('form', { className: 'am-batch-form', onSubmit: batchAddTag },
                        h('input', { style: styles.input, value: batchNewName, placeholder: t('tagName'), 'aria-label': t('tagName'), onChange: event => { setBatchNewName(event.target.value); setBatchError('') } }),
                        h('input', { type: 'color', value: batchNewColor, 'aria-label': t('tagColor'), style: { width: '34px', minWidth: '34px', height: '26px', padding: '0', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '7px', background: 'var(--dsw-alias-bg-layer-1)' }, onChange: event => setBatchNewColor(event.target.value) }),
                        h('button', { type: 'submit', className: 'am-button', style: styles.button, title: t('batchAddNew'), 'aria-label': t('batchAddNew') }, '+')),
                      batchError ? h('p', { role: 'alert', style: styles.error }, batchError) : null,
                      h('div', { style: styles.dialogFooter },
                        h('button', { style: styles.button, className: 'am-button', onClick: () => setBatchTarget(null) }, t('batchClose'))))),
                  document.body)
              : null),
          h('div', {
            style: styles.splitter,
            className: 'am-splitter',
            role: 'separator',
            'aria-orientation': 'vertical',
            'aria-label': t('resizeTree'),
            tabIndex: 0,
            'data-dragging': dragging || undefined,
            onPointerDown: onSplitterDown,
            onPointerMove: onSplitterMove,
            onPointerUp: onSplitterUp,
            onPointerCancel: onSplitterUp,
            onLostPointerCapture: onSplitterUp,
            onKeyDown: event => {
              if (event.key === 'ArrowLeft') setTreeWidth(width => Math.max(240, width - 16))
              if (event.key === 'ArrowRight') setTreeWidth(width => Math.min(560, width + 16))
            },
          },
            h('div', { style: styles.splitterLine, className: 'am-splitter-line' })),
          h('div', { style: styles.transcriptPane },
            h('div', { style: styles.tabBar },
              h('button', {
                style: styles.tab(view === 'conversation'),
                className: view === 'conversation' ? 'am-tab am-tab-active' : 'am-tab',
                onClick: () => setView('conversation'),
                'aria-pressed': view === 'conversation',
              }, t('conversationTab')),
              h('button', {
                style: styles.tab(view === 'trajectory'),
                className: view === 'trajectory' ? 'am-tab am-tab-active' : 'am-tab',
                onClick: () => setView('trajectory'),
                'aria-pressed': view === 'trajectory',
              }, t('trajectoryTab')),
              h(Chip, { tone: 'off' }, t('readOnlyTag')),
              h('span', { style: { flex: 1 } }),
              // Auto-scroll switch: on by default; the tab styling carries the
              // pressed/quiet state, and am-tab supplies hover/focus affordances.
              h('button', {
                style: styles.tab(autoScroll),
                className: autoScroll ? 'am-tab am-tab-active' : 'am-tab',
                onClick: () => setAutoScroll(current => !current),
                title: t('autoScrollHint'),
                'aria-pressed': autoScroll,
                'data-auto-scroll': autoScroll ? 'on' : 'off',
              }, t('autoScrollToBottom'))),
            h('div', { style: styles.paneSub }, view === 'conversation' ? t('conversationHint') : t('trajectoryHint')),
            selection
              ? h('div', { style: styles.toolbar },
                  h('span', { style: styles.toolbarTitle, title: selection.title || t('untitled') },
                    selection.title || t('untitled')),
                  h('span', { style: styles.toolbarId, title: selection.sessionId },
                    `${t('sessionIdLabel')}: ${shortSessionId(selection.sessionId)}`),
                  h(CopyButton, { text: selection.sessionId, label: t('copySessionId'), t }),
                  isLocalPeer(peers.find(peer => peer.deviceId === selection.peer))
                    ? h('button', {
                        style: styles.button,
                        className: 'am-button',
                        title: t('jumpToLocalSession'),
                        'aria-label': t('jumpToLocalSession'),
                        'data-jump-local-session': selection.sessionId,
                        onClick: () => localSessionActions.jump?.(selection.sessionId),
                      }, t('jumpToLocalSession'))
                    : null,
                  h('button', {
                    style: styles.button,
                    className: 'am-button',
                    disabled: fetching,
                    title: transfer?.peerAvailable === true ? t('fetchFull') : t('nativePromo'),
                    onClick: () => { void startFetch() },
                  }, fetching ? t('fetching') : transfer?.peerAvailable === true ? t('fetchFull') : t('fetchSegmented')),
                  sessionTotals.get(rowTagKey(selection.peer,selection.sessionId)) != null
                    ? h(Chip, { tone: 'off' }, `${t('sessionBytesLabel')} ${formatBytes(sessionTotals.get(rowTagKey(selection.peer,selection.sessionId)).totalBytes)}`)
                    : null,
                  transcript ? h(Chip, { tone: transcript.cached ? 'off' : 'on' }, transcript.cached ? t('fromCache') : t('fromRemote')) : null,
                  h('span', { style: { flex: 1 } }),
                  h('button', {
                    style: styles.button,
                    className: 'am-button',
                    disabled: forcing,
                    title: t('forceRefreshHint'),
                    onClick: forceRefresh,
                  }, forcing ? t('waiting') : t('forceRefresh')),
                  h('button', { style: styles.button, className: 'am-button', onClick: () => setSelection(null) }, '×'))
              : null,
            transcriptBody())))
    }

    /**
     * Clear every committed link: the table, the persisted copy and the raw
     * storage key. Module-level so the settings card can call it without ctx;
     * chips already sitting in drafts are left alone (known limitation).
     */
    const clearAllAssociations = () => {
      const state = associationStore.getSnapshot()
      linkedOnly = false
      persistLinkedOnly()
      associationStore.set({ ...state, bySession: {}, enabled: {} })
      persistAssociation(associationStore.getSnapshot())
      try {
        assocStorage()?.removeItem(ASSOC_KEY)
      } catch {
        // A blocked storage keeps the in-memory table authoritative.
      }
    }

    /**
     * Input-box toggle for the linked-session chip (`conversation.input.left`,
     * session scope). It renders nothing without links; otherwise it shows the
     * mesh glyph, toggles the auto-fill switch and re-inserts the chip after a
     * send clears the draft. Host services come through `assocActions`.
     */
    function AssociationToggle(props) {
      const t = props.t ?? props.translate
      const sessionId = props.sessionId
      const association = React.useSyncExternalStore(associationStore.subscribe, associationStore.getSnapshot, associationStore.getSnapshot)
      const items = association.bySession?.[sessionId] ?? []
      const enabled = association.enabled?.[sessionId] !== false
      const readInput = props.useInput ?? (() => null)
      const input = readInput(snapshot => snapshot)
      const readSession = props.useSession ?? (() => false)
      const running = readSession(snapshot => snapshot.running)
      const ours = (input?.occurrences ?? []).some(occurrence => occurrence.source === NS)
      const itemsKey = items.map(item => item.peer + '/' + item.sessionId).join(',')
      // Remember the draft key already handled so a re-render cannot insert
      // twice; insertion is synchronous (no timer, whose cleanup would cancel it).
      const lastHandled = React.useRef(null)
      const firstMount = React.useRef(true)
      React.useEffect(() => {
        if (!enabled || items.length === 0) return
        if (input?.draft !== '' || ours) return
        // Auto-fill on mount and after a send (`running` flips true). A user
        // who cleared the chip by hand keeps it cleared until the next send.
        const isFirst = firstMount.current
        firstMount.current = false
        if (!isFirst && !running) return
        const key = `${input?.draftRev ?? ''}\u0000${input?.draft ?? ''}`
        if (lastHandled.current === key) return
        lastHandled.current = key
        assocActions.insertChip?.(sessionId, items)
      }, [enabled, itemsKey, input?.draft, input?.draftRev, ours, running, sessionId])
      // Hooks above are unconditional; without links there is nothing to toggle.
      if (items.length === 0) return null
      const label = enabled ? t('assocToggleOn') : t('assocToggleOff')
      return h('button', {
        style: { ...styles.copyButton, ...styles.copyIconButton },
        className: 'am-copy am-association-toggle',
        title: label,
        'aria-label': label,
        'aria-pressed': enabled,
        onClick: () => {
          const state = associationStore.getSnapshot()
          const next = !(state.enabled?.[sessionId] !== false)
          const enabledMap = { ...state.enabled }
          enabledMap[sessionId] = next
          associationStore.set({ ...state, enabled: enabledMap })
          persistAssociation(associationStore.getSnapshot())
          if (next) assocActions.insertChip?.(sessionId, items)
          else assocActions.removeChip?.(sessionId)
        },
      }, h(MeshIcon, { size: 14 }))
    }

    /**
     * Chip edit dialog (`shell.overlay`): the linked items of one local session,
     * each checkable. Saving rewrites the committed table and rebuilds the chip.
     */
    function AssociationEditorDialog(props) {
      const t = props.t ?? props.translate
      const editor = React.useSyncExternalStore(assocEditorStore.subscribe, assocEditorStore.getSnapshot, assocEditorStore.getSnapshot)
      const association = React.useSyncExternalStore(associationStore.subscribe, associationStore.getSnapshot, associationStore.getSnapshot)
      const [checked, setChecked] = React.useState(() => new Set())
      React.useEffect(() => {
        if (!editor?.sessionId) return
        const initial = editor.ref?.items ?? association.bySession?.[editor.sessionId] ?? []
        setChecked(new Set(initial.map(assocKey)))
      }, [editor?.sessionId])
      // No editor target: render nothing, but every hook above still ran.
      if (!editor) return null
      const sessionId = editor.sessionId
      // The chip is the source of truth for this dialog: it may already be a
      // trimmed view of the committed table, and saving edits only this chip.
      const items = Array.isArray(editor.ref?.items)
        ? editor.ref.items
        : (association.bySession?.[sessionId] ?? [])
      const toggle = (item) => {
        const key = assocKey(item)
        setChecked(current => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }
      const close = () => assocEditorStore.set(null)
      const save = () => {
        const next = items.filter(item => checked.has(assocKey(item)))
        // Editing the chip only rewrites the prompt text in the composer. The
        // committed link table (`bySession` / `enabled`) is untouched; cancel
        // or clear links through the session menu or the bottom toggle.
        if (next.length > 0) assocActions.insertChip?.(sessionId, next)
        else assocActions.removeChip?.(sessionId)
        assocEditorStore.set(null)
      }
      return h('div', { style: styles.dialogRoot, role: 'presentation' },
        h('div', { style: styles.dialogMask, 'aria-hidden': true }),
        h('div', {
          style: styles.dialogCard,
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('assocEditorTitle'),
          'data-shortcut-modal': 'other',
        },
          h('h2', { style: styles.dialogTitle }, t('assocEditorTitle')),
          h('p', { style: styles.dialogBody }, t('assocEditorHint')),
          items.length === 0
            ? h('p', { style: styles.hint }, t('assocEditorEmpty'))
            : h('div', { style: styles.dialogDetails },
                items.map(item => h('label', {
                  key: assocKey(item),
                  style: { ...styles.row, cursor: 'pointer' },
                },
                  h('input', {
                    type: 'checkbox',
                    checked: checked.has(assocKey(item)),
                    onChange: () => toggle(item),
                  }),
                  h('span', { style: styles.dialogBody }, `${item.title || item.sessionId} · ${isLocalAssocItem(item) ? t('assocLocalItemLabel') : item.peer}/${item.sessionId}`)))),
          h('div', { style: styles.dialogFooter },
            h('button', { style: styles.button, className: 'am-button', onClick: close }, t('assocEditorCancel')),
            h('button', { style: styles.buttonPrimary, className: 'am-button am-button-primary', onClick: save }, t('assocEditorSave')))))
    }

    /** Settings card: link count plus the "clear all links" action. */
    function AssociationSettingsCard(props) {
      const t = props.t ?? props.translate
      const association = React.useSyncExternalStore(associationStore.subscribe, associationStore.getSnapshot, associationStore.getSnapshot)
      const count = Object.keys(association.bySession ?? {}).filter(id => (association.bySession[id] ?? []).length > 0).length
      return h('div', { style: styles.card },
        h('div', { style: styles.row },
          h('span', { style: styles.label }, t('assocSettingsTitle')),
          h('span', { style: styles.value }, fill(t('assocSettingsCount'), { n: count })),
          h('span', { style: { flex: 1 } }),
          h('button', {
            style: styles.button,
            className: 'am-button',
            onClick: () => clearAllAssociations(),
          }, t('assocSettingsClear'))),
        h('p', { style: styles.hint }, t('assocSettingsHint')),
        h('p', { style: styles.hint }, `${t('assocFilterStatus')}：${
          assocFilterHostStatus === 'registered'
            ? `${t('assocFilterRegistered')} · ${hasAssociations() ? t('assocFilterAvailable') : t('assocFilterEmpty')}`
            : assocFilterHostStatus.startsWith('failed:')
              ? `${t('assocFilterFailed')}：${assocFilterHostStatus.slice(7)}`
              : t('assocFilterUnsupported')
        }`))
    }

    /** Unified glyph for every menu row the link feature contributes. */
    function RemoteMenuIcon() {
      return h(MeshIcon, { size: 14 })
    }

    /** Leading glyph on a local session row that already has linked remote sessions. */
    function AssociationRowIcon(props) {
      const t = props.t ?? props.translate
      const association = React.useSyncExternalStore(associationStore.subscribe, associationStore.getSnapshot, associationStore.getSnapshot)
      const items = association.bySession?.[props.sessionId] ?? []
      if (items.length === 0) return null
      return h('span', {
        style: styles.rowAssocIcon,
        className: 'am-row-assoc-icon',
        title: t('assocRowIconTitle'),
        'aria-label': t('assocRowIconTitle'),
      }, h(MeshIcon, { size: 12 }))
    }

    function MeshIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: 6.5, cy: 12, r: 3.2, stroke: 'currentColor', strokeWidth: 1.7 }),
        h('circle', { cx: 17.5, cy: 12, r: 3.2, stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', { d: 'M9.7 12h4.6', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeDasharray: '1.5 2.2' }))
    }

    return {
      name: 'account-mesh',
      inject: ['slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(TEXT)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict), `account-mesh: ${locale} dictionary`)
        }
        const t = ctx.locale.bind(NS)
        const subscribe = ctx.locale.subscribe.bind(ctx.locale)
        const getSnapshot = ctx.locale.getSnapshot.bind(ctx.locale)
        const localized = Component => props => {
          const snapshot = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
          void snapshot.revision
          return h(Component, { ...props, translate: t })
        }
        const Settings = localized(SettingsPage)
        const Panel = localized(MeshPanel)

        // Frame-wide pending trust requests. The Host owns the request list;
        // this store publishes the latest read so the `shell.overlay` host can
        // show the blocking dialog on whatever panel is open, and so the
        // settings section and the host never disagree about what is pending.
        const trustRequests = createSnapshotStore([])
        let trustPollTimer = null
        let trustPollAlive = false
        const readTrustRequests = async () => {
          try {
            const response = await fetch('/account-mesh/api/state', { headers: { accept: 'application/json' } })
            const body = await response.json().catch(() => ({}))
            if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
            const list = Array.isArray(body.pendingTrust) ? body.pendingTrust : []
            // Publish only a changed list: the hook binds to snapshot identity,
            // so an unchanged poll must not republish a new array.
            if (JSON.stringify(trustRequests.getSnapshot()) !== JSON.stringify(list)) trustRequests.set(list)
          } catch {
            // A failed read keeps the previous list: the dialog stays until the
            // user answers, and the next poll retries.
          }
        }
        const pollTrustRequests = async () => {
          await readTrustRequests()
          if (trustPollAlive) trustPollTimer = setTimeout(pollTrustRequests, 2500)
        }
        ctx.effect(() => {
          trustPollAlive = true
          void pollTrustRequests()
          return () => {
            trustPollAlive = false
            if (trustPollTimer !== null) clearTimeout(trustPollTimer)
            trustPollTimer = null
          }
        }, 'account-mesh: pending trust requests')
        /** Answer one pending request and publish the resulting list immediately. */
        const decideTrustRequest = async (deviceId, decision) => {
          const response = await fetch('/account-mesh/api/trust-request', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ deviceId, decision }),
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`)
          await readTrustRequests()
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: PANEL_ID,
          order: 17,
          locale: NS,
          label: () => t('title'),
        }, Settings))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          locale: NS,
          label: () => t('panelTitle'),
        }, MeshIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          label: () => t('panelTitle'),
        }, Panel))

        // ---- Linked remote sessions: actions + context menus ----------------
        // Every host service is fetched lazily through `ctx.get` and guarded:
        // the menus must stay inert (not throw) on a host that lacks
        // `contextMenus`, `sessions`, `conversation`, `layout` or `uiWorkspace`.
        const service = name => {
          try {
            return ctx.get(name) ?? null
          } catch {
            return null
          }
        }
        localSessionActions.jump = sessionId => {
          try {
            const workspace = service('uiWorkspace')
            if (!workspace) return
            if (typeof workspace.revealSession === 'function') workspace.revealSession(sessionId)
            else workspace.openSession?.(sessionId)
          } catch {
            // A host without workspace navigation leaves the panel where it is.
          }
        }
        /** Select the remote-workspace panel so the link editor is on screen. */
        const openAssocPanel = () => {
          try {
            service('layout')?.selectPanel?.(PANEL_ID)
          } catch {
            // A host without layout keeps the current view; the state still moves.
          }
        }
        /** Back to the conversation after a confirm. */
        const leaveAssocPanel = () => {
          try {
            service('layout')?.selectPanel?.(null)
          } catch {
            // Same as above: the state change is what matters.
          }
        }
        /** One picked item for a remote session row; the peer's short id is what the agent passes to mesh_* tools. */
        const pickOf = (peer, session, workspaceKey) => ({
          peer: peer?.shortId ?? peer?.deviceId ?? '',
          deviceId: peer?.deviceId ?? '',
          sessionId: session?.id ?? '',
          title: session?.title ?? '',
          workspaceKey: workspaceKey ?? '',
          local: isLocalPeer(peer),
        })
        /** Enter the link editor: `create` starts empty, `edit` starts from the committed links. */
        const enterAssociation = ({ mode, target }) => {
          const state = associationStore.getSnapshot()
          const items = mode === 'edit' && target?.sessionId ? (state.bySession?.[target.sessionId] ?? []) : []
          const picks = items.map(item => ({ ...item }))
          associationStore.set({
            ...state,
            mode,
            intent: null,
            target: target ?? null,
            picks,
            baseline: picks.map(item => ({ ...item })),
          })
          openAssocPanel()
        }
        /** Leave the editor without touching the committed table. */
        const cancelAssociation = () => {
          associationStore.set({ ...associationStore.getSnapshot(), mode: null, intent: null, target: null, picks: [], baseline: [] })
        }
        /** Build the reference insert for one linked-session chip. */
        const assocReference = items => {
          const localCount = items.filter(isLocalAssocItem).length
          return {
            source: NS,
            ref: { items, tool: 'mesh_session_fetch' },
            label: fill(t(localCount === 0 ? 'assocChipLabel' : localCount === items.length ? 'assocChipLabelLocal' : 'assocChipLabelWithLocal'), { n: items.length }),
            clipboardText: assocText(items, 'mesh_session_fetch'),
          }
        }
        /**
         * Read the semantic draft from the shell. The published InputState
         * carries `draft` (clipboard projection) and `occurrences`; the
         * shell's `draftSnapshot` additionally keeps quotes and the command
         * token. Never read a legacy `clipboardText` field: it does not exist
         * on InputState and treating it as text clears the whole draft.
         */
        const draftSnapshotOf = shell => {
          if (!shell) return null
          try {
            const snapshot = shell.draftSnapshot
            if (snapshot && typeof snapshot.text === 'string' && Array.isArray(snapshot.references)) return snapshot
          } catch {
            // A host without the getter falls back to the published input state.
          }
          const state = shell.snapshot
          if (!state || typeof state.draft !== 'string') return null
          return {
            text: state.draft,
            references: (state.occurrences ?? []).map(occurrence => ({
              source: occurrence.source,
              ref: occurrence.ref,
              offset: occurrence.offset,
              length: occurrence.length,
              label: occurrence.label,
              ...(occurrence.appearance === undefined ? {} : { appearance: occurrence.appearance }),
              clipboardText: occurrence.clipboardText,
              ...(occurrence.invalid === true ? { invalid: true } : {}),
            })),
          }
        }
        /** Write a semantic snapshot back through the shell, preserving other rich-text segments. */
        const writeDraft = (shell, snapshot) => {
          try {
            if (typeof shell?.setDraft === 'function') {
              shell.setDraft(snapshot)
              return true
            }
            if (typeof shell?.actions?.setDraft === 'function') {
              shell.actions.setDraft(snapshot)
              return true
            }
          } catch {
            // A frozen or disposed editor leaves the draft untouched.
          }
          return false
        }
        /** Remove only this plugin's chip spans; keep text, other chips and quotes intact. */
        const withoutOwnChips = snapshot => {
          const ours = snapshot.references.filter(reference => reference.source === NS).sort((a, b) => a.offset - b.offset)
          if (ours.length === 0) return snapshot
          let text = snapshot.text
          for (const reference of [...ours].reverse()) {
            text = text.slice(0, reference.offset) + text.slice(reference.offset + reference.length)
          }
          const shift = offset => {
            let removed = 0
            for (const reference of ours) if (reference.offset + reference.length <= offset) removed += reference.length
            return offset - removed
          }
          const references = snapshot.references
            .filter(reference => reference.source !== NS)
            .map(reference => ({ ...reference, offset: shift(reference.offset) }))
          const quotes = (snapshot.quotes ?? []).map(quote => ({ ...quote, offset: shift(quote.offset) }))
          return { ...snapshot, text, references, ...(quotes.length > 0 ? { quotes } : {}) }
        }
        /** Replace this plugin's chip in place; keep surrounding text and other chips/quotes intact. */
        const replaceOwnChip = (snapshot, reference) => {
          const ours = snapshot.references.filter(item => item.source === NS).sort((a, b) => a.offset - b.offset)
          if (ours.length === 0) return null
          const targetOffset = ours[0].offset
          let text = snapshot.text
          for (const own of [...ours].reverse()) {
            text = text.slice(0, own.offset) + text.slice(own.offset + own.length)
          }
          text = text.slice(0, targetOffset) + reference.clipboardText + text.slice(targetOffset)
          const shift = offset => {
            let removed = 0
            for (const own of ours) if (own.offset + own.length <= offset) removed += own.length
            let next = offset - removed
            if (next >= targetOffset) next += reference.clipboardText.length
            return next
          }
          const references = snapshot.references
            .filter(item => item.source !== NS)
            .map(item => ({ ...item, offset: shift(item.offset) }))
          references.push({ ...reference, offset: targetOffset, length: reference.clipboardText.length })
          references.sort((a, b) => a.offset - b.offset)
          const quotes = (snapshot.quotes ?? []).map(quote => ({ ...quote, offset: shift(quote.offset) }))
          return { ...snapshot, text, references, ...(quotes.length > 0 ? { quotes } : {}) }
        }
        /** Insert or replace the chip: existing chip is rewritten in place, otherwise inserted at the caret. */
        const insertChipInto = (sessionId, items) => {
          if (!sessionId || !items || items.length === 0) return false
          try {
            const sessions = service('sessions')
            const input = service('conversation')?.input
            if (!sessions || !input) return false
            const actx = sessions.scope?.(sessionId)
            const shell = input.shell?.(sessionId)
            if (!actx || !shell) return false
            const snapshot = draftSnapshotOf(shell)
            const existing = snapshot?.references?.find(reference => reference.source === NS)
            if (existing) {
              if (JSON.stringify(existing.ref?.items ?? []) === JSON.stringify(items)) return true
              const next = replaceOwnChip(snapshot, assocReference(items))
              return next !== null && writeDraft(shell, next)
            }
            const span = shell.actions?.captureInsertion?.()
            if (!span) return false
            return actx.bail(actx, 'slash/input-insert-reference', { reference: assocReference(items), span }) === true
          } catch {
            return false
          }
        }
        /**
         * Remove this plugin's chip from the session draft without touching
         * other text, chips or quotes. The shell's semantic snapshot is
         * rewritten rather than the whole plain draft.
         */
        const removeChipFrom = (sessionId) => {
          if (!sessionId) return
          try {
            const shell = service('conversation')?.input?.shell?.(sessionId)
            const snapshot = draftSnapshotOf(shell)
            if (!snapshot) return
            if (!snapshot.references.some(reference => reference.source === NS)) return
            writeDraft(shell, withoutOwnChips(snapshot))
          } catch {
            // A missing shell only means there is nothing to remove here.
          }
        }
        /** Write the editor's picks to the committed table (empty picks remove the entry) and persist. */
        const commitAssociation = (sessionId, picks) => {
          const state = associationStore.getSnapshot()
          const bySession = { ...state.bySession }
          const enabled = { ...state.enabled }
          if (picks.length > 0) {
            bySession[sessionId] = picks.map(item => ({ ...item }))
            enabled[sessionId] = true
          } else {
            delete bySession[sessionId]
            delete enabled[sessionId]
          }
          // Reset the sidebar switch before publishing, so the store
          // notification never sees "active but unavailable".
          if (Object.keys(bySession).length === 0 && linkedOnly) {
            linkedOnly = false
            persistLinkedOnly()
          }
          associationStore.set({ ...state, bySession, enabled })
          persistAssociation(associationStore.getSnapshot())
        }
        /**
         * Confirm the editor: commit first, leave the editor, return to the
         * conversation, then insert the chip once the view has settled (the
         * shell only accepts a span from the mounted draft). One retry covers a
         * draft that changed between the two steps.
         */
        const confirmAssociation = () => {
          const state = associationStore.getSnapshot()
          const sessionId = state.target?.sessionId
          if (!sessionId) return cancelAssociation()
          const picks = state.picks ?? []
          commitAssociation(sessionId, picks)
          associationStore.set({
            ...associationStore.getSnapshot(),
            mode: null,
            intent: null,
            target: null,
            picks: [],
            baseline: [],
          })
          // The link may belong to a session row that is not the current main
          // view; open it so the chip has a mounted composer to land in.
          try {
            service('uiWorkspace')?.openSession?.(sessionId)
          } catch {
            // Keep the previous view; the chip retry below still targets the id.
          }
          leaveAssocPanel()
          const apply = () => {
            if (picks.length === 0) {
              removeChipFrom(sessionId)
              return
            }
            // insertChipInto replaces an existing chip in place, so existing
            // draft text and other rich-text segments are preserved.
            if (insertChipInto(sessionId, picks)) return
            setTimeout(() => { insertChipInto(sessionId, picks) }, 300)
          }
          setTimeout(apply, 60)
        }
        /** "Clear all links": the confirm path with empty picks, without moving the editor UI. */
        const clearAssociation = (sessionId) => {
          if (!sessionId) return
          commitAssociation(sessionId, [])
          removeChipFrom(sessionId)
        }
        // Module-level components (panel, chip toggle, settings card) call
        // through this record; assigning here keeps the menu-only helpers
        // private while still being reachable from the rendered UI.
        Object.assign(assocActions, {
          enter: enterAssociation,
          confirm: confirmAssociation,
          cancel: cancelAssociation,
          insertChip: insertChipInto,
          removeChip: removeChipFrom,
          clear: clearAssociation,
        })

        // Session-row menu: one registration whose items switch on the link
        // table, so a session with links grows "edit / jump / clear" while a
        // bare session only offers "link remote sessions".
        ctx.inject(['contextMenus'], scope => scope.effect(() => scope.contextMenus.register({
          id: 'account-mesh.assoc.session',
          target: 'session',
          order: 400,
          observe: () => [associationStore, assocPeerStore],
          resolve: ({ sessionId }) => {
            const state = associationStore.getSnapshot()
            const items = state.bySession?.[sessionId] ?? []
            const noPeers = (assocPeerStore.getSnapshot() ?? []).length === 0
            const list = [{
              id: 'account-mesh.assoc.create',
              label: t(items.length > 0 ? 'assocMenuEdit' : 'assocMenuCreate'),
              icon: { key: 'account-mesh.remote' },
              // Linking needs a peer to link to; jump/clear only touch local state.
              disabled: noPeers,
              description: noPeers ? t('assocNoPeers') : undefined,
              run: () => enterAssociation({
                mode: items.length > 0 ? 'edit' : 'create',
                target: { sessionId },
              }),
            }]
            if (items.length === 0) return list
            list.push({
              id: 'account-mesh.assoc.jump',
              label: t('assocMenuJump'),
              icon: { key: 'account-mesh.remote' },
              order: 410,
              separatorBefore: true,
              run: () => {
                const ids = items.map(item => isLocalAssocItem(item) ? item.sessionId : `${item.peer}/${item.sessionId}`)
                associationStore.set({ ...associationStore.getSnapshot(), pendingJump: { ids } })
                openAssocPanel()
              },
            })
            list.push({
              id: 'account-mesh.assoc.clear',
              label: t('assocMenuClear'),
              icon: { key: 'account-mesh.remote' },
              order: 420,
              danger: true,
              run: () => clearAssociation(sessionId),
            })
            return list
          },
        }), 'account-mesh: linked-session menu'))

        // Workspace-row menu: create a fresh local session and open the editor
        // on it. The peer snapshot is refreshed first, and with no peer the
        // item is simply absent rather than greyed.
        ctx.inject(['contextMenus'], scope => scope.effect(() => scope.contextMenus.register({
          id: 'account-mesh.assoc.workspace',
          target: 'workspace',
          order: 200,
          observe: () => [assocPeerStore],
          resolve: async ({ workspaceId }) => {
            await refreshAssocPeers()
            if ((assocPeerStore.getSnapshot() ?? []).length === 0) return []
            return [{
              id: 'account-mesh.assoc.create-session',
              label: t('assocCreateSession'),
              icon: { key: 'account-mesh.remote' },
              run: async () => {
                try {
                  const workspace = service('uiWorkspace')
                  if (!workspace?.openWorkspace) return
                  // `beforeOpen` only captures the new id: openWorkspace then
                  // reveals the conversation (`selectPanel(null)`), so entering
                  // the editor there would be undone. Wait for the reveal to
                  // settle, then switch to the panel ourselves.
                  let created = null
                  await workspace.openWorkspace(workspaceId, sessionId => { created = sessionId })
                  if (!created) return
                  enterAssociation({ mode: 'create', target: { sessionId: created, workspaceId } })
                } catch {
                  // Creation failed: do not enter the editor.
                }
              },
            }]
          },
        }), 'account-mesh: create-linked-session menu'))

        // Keep the menu availability fresh: a peer that comes online after the
        // page load must enable "link remote sessions" without a reload. The
        // route is local and tiny, and the panel already polls every 15s.
        ctx.effect(() => {
          void refreshAssocPeers()
          const timer = setInterval(() => { void refreshAssocPeers() }, 15000)
          return () => clearInterval(timer)
        }, 'account-mesh: association peers')

        // Chip trigger source: an empty candidate list keeps the plugin's group
        // out of the `@` menu (chips are inserted programmatically); the codec
        // turns the chip into prompt text and opening the chip edits it.
        ctx.inject(['inputTriggers'], scope => scope.effect(() => scope.inputTriggers.registerSource({
          trigger: '@',
          name: NS,
          order: 20,
          showGroupTitle: false,
          candidates: async () => [],
          onPick: () => undefined,
          codec: { serialize: async ref => assocText(ref?.items ?? [], ref?.tool ?? 'mesh_session_fetch') },
          openReference: (session, reference) => {
            assocEditorStore.set({ sessionId: session?.sessionId, ref: reference?.ref ?? null })
            return true
          },
        }), 'account-mesh: association chip source'))

        // Menu glyph: the same remote icon leads every action this plugin adds.
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: 'account-mesh.remote',
        }, RemoteMenuIcon))

        // Left-sidebar filter contributions. The factory only runs on a host
        // that provides `sessionFilters` (the Night Cruising build); stock DSH
        // leaves the whole feature absent without an error.
        ctx.inject(['sessionFilters'], scope => {
          assocFilterHostStatus = 'available'
          scope.effect(() => {
            try {
              const dispose = scope.sessionFilters.register({
                id: 'account-mesh.linked',
                label: () => t('assocFilterOnly'),
                iconKey: 'account-mesh.remote',
                available: () => hasAssociations(),
                active: () => linkedOnly,
                setActive: value => {
                  linkedOnly = value === true
                  persistLinkedOnly()
                },
                matches: session => (associationStore.getSnapshot().bySession?.[session?.id] ?? []).length > 0,
                subscribe: listener => associationStore.subscribe(listener),
              })
              assocFilterHostStatus = 'registered'
              return dispose
            } catch (error) {
              assocFilterHostStatus = `failed:${error instanceof Error ? error.message : String(error)}`
              console.error('[account-mesh] session filter registration failed:', error)
              throw error
            }
          }, 'account-mesh: linked-session filter')
        })

        // Glyph for the contributed filter row in the same menu.
        ctx.slots.inject('sidebar.workspaces.filterIcon', () => ctx.slots.register({
          name: 'sidebar.workspaces.filterIcon',
          key: 'account-mesh.remote',
        }, RemoteMenuIcon))

        // Local session rows that link remote sessions get a leading glyph,
        // matching the panel's device glyph. The slot is exclusive with the
        // running-status dots, which keep precedence while a turn runs.
        ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register({
          name: 'sidebar.session.row.leading',
          id: 'account-mesh.association-row',
          order: 50,
          locale: NS,
        }, AssociationRowIcon))

        // Bottom icon next to the input box (session-scoped slot).
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'account-mesh.association',
          order: 300,
          locale: NS,
        }, AssociationToggle))

        // Chip edit dialog: a second frame-wide overlay entry next to the
        // trust-request dialog.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'account-mesh.association-editor',
          order: 20,
          locale: NS,
        }, AssociationEditorDialog))

        // The blocking dialog lives in the frame-wide overlay list, so it
        // appears over every panel and seat instead of only inside Settings.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'account-mesh.trust-request',
          locale: NS,
          inject: () => ({
            hooks: { requests: trustRequests },
            decide: decideTrustRequest,
          }),
        }, TrustRequestHost))
      },
    }
  },
})
