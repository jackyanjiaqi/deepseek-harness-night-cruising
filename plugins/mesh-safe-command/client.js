/**
 * Browser half of dsh-mesh-safe-command.
 *
 * Owner-plane UI only: a settings section (tab pages + wrapping card layout)
 * and slash-menu discoverability for functional commands. All reads/writes go
 * through this Host's own `/mesh-safe-command/api/*` routes (owner principal
 * re-checked host-side); the client never opens a peer connection and never
 * sees agent-plane tools.
 *
 * UI system (one set of rules for every surface in this plugin):
 *  - `--dsw-alias-*` theme tokens only, so light/dark follow the shell;
 *  - one CSS block (`CSS`) owns every visual rule; inline styles stay layout-only;
 *  - tab pages via the shell's `SegmentedTabs` primitive (global + one closable
 *    tab per bound session);
 *  - cards are a wrapping flex grid (`msc-grid`) so rows reflow on narrow panes;
 *  - buttons/inputs/checkboxes share `msc-button` / `msc-input` / `msc-check`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mesh-safe-command',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      SegmentedTabs, Tag, Modal,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const NS = 'mesh-safe-command'
    const API = '/mesh-safe-command/api'
    let CTX = null
    let pendingSessionTab = null

    // ---------------------------------------------------------------- copy
    const TEXT = {
      zh: {
        title: '本地指令库',
        tabGlobal: '全局',
        tabSessions: '设置分区',
        enable: '全局启用（对外）',
        enableHint: '开=远端可调用选中指令；关=远端一律 not allowed。本机下拉/斜线不受影响。',
        confirmTitle: '启用远端指令调用',
        confirmBody: '启用后，已信任的远端设备可以合法调用下列指令，把指令文本送入本机会话并发送。请只登记你愿意让远端触发的文本。',
        confirmOk: '我已知晓，启用',
        confirmCancel: '取消',
        closeTab: '关闭 tab',
        cardEnable: '远端开关',
        cardOpenSet: '远端开放集（全局选中）',
        cardLibrary: '全局指令',
        cardDrafts: '全局草稿区',
        cardBindings: '会话绑定',
        cardPolicy: '安全策略',
        cardAudit: '调用案底',
        cardSession: '会话级编辑',
        enabled: '已启用',
        disabled: '不启用',
        selectedCount: '选中',
        empty: '（空）',
        noBinding: '（未绑定）',
        openTab: '打开 tab',
        edit: '编辑',
        collapse: '收起编辑',
        save: '保存',
        cancel: '取消',
        add: '添加',
        addCommand: '新增指令',
        apply: '应用',
        delete: '删除',
        unbind: '解绑（内容迁入草稿区）',
        saveDraft: '保存为草稿',
        create: '确定创建',
        saveChanges: '确定保存',
        addQuickReply: '新增快捷回复',
        reasonTitleEmpty: '标题不能为空',
        reasonTitleTooLong: '标题最多 60 字',
        reasonTextEmpty: '内容不能为空',
        reasonTextTooLong: '内容最多 2000 字',
        reasonTextControl: '内容不能含控制字符',
        draftsTitle2: '草稿区',
        unbindHint: '解绑后，本会话的可编辑卡片会作为完整副本进入全局草稿区。',
        cmdType: '指令类型',
        keyLabel: '键',
        typeResponse: '快捷回复 · 文本输出',
        typeOff: '禁用指令 · 功能',
        typeUntrust: '不信任指令 · 功能',
        usageOff: '用法：远端调用时携带目标会话 sessionid，锁死该会话的对外调用能力（默认最长 3 天），到期自动恢复。',
        usageUntrust: '用法：远端携带 accountid 与 deviceid 调用，本机持久断开该设备信任链；发起端仍保留对本机的信任。',
        cardFunctionalDocs: '功能指令说明',
        fromDraft: '从草稿区创建',
        more: '更多 >>',
        restoreEdit: '恢复编辑',
        draftGlobal: '全局草稿',
        draftSession: '本会话草稿',
        draftFrom: '来自会话',
        autoSaved: '编辑中已自动保存草稿',
        sessionEnabled: '会话启用',
        sessionEnableHint: '会话开关独立：全局启用关闭不影响本会话；只门控远端调用，本机下拉/斜线不受影响。',
        sessionOpenSet: '开放集（本会话选中）',
        sessionSelectCard: '会话开放集（本会话选中）',
        sessionSelectCommands: '全局指令',
        sessionSelectQuickReplies: '本会话快捷回复',
        sessionQuickReplies: '快捷回复',
        cardLibraryEditor: '全局指令编辑区',
        sessionQuickReplyEditor: '快捷回复编辑区',
        sessionDrafts: '本会话草稿',
        titlePlaceholder: '标题',
        contentPlaceholder: '文本',
        policyPerPeerDailyCap: '每设备每日上限',
        policyPerCommandPerPeerCap: '每指令×设备每日上限',
        policyOffCommandCapCount: '禁用指令每设备次数',
        policyOffCommandCapWindowMs: '禁用指令窗口(ms)',
        policyMessageIdTtlMs: 'messageid TTL(ms)',
        policyAllowDevices: '设备白名单(逗号)',
        auditTime: '时间',
        auditOutcome: '结果',
        auditCode: '码',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: '全部',
        dockTitle: '快捷回复',
        dockBind: '绑定/编辑本会话指令',
        error: '错误',
      },
      en: {
        title: 'Local command library',
        tabGlobal: 'Global',
        tabSessions: 'Settings sections',
        enable: 'Globally enabled (external)',
        enableHint: 'On = remote may invoke selected commands; Off = remote gets not allowed. Local dropdown/slash unaffected.',
        confirmTitle: 'Enable remote command invocation',
        confirmBody: 'Once enabled, trusted remote devices may legally invoke the commands below, feeding their text into this session and sending it. Register only text you are willing to let a remote trigger.',
        confirmOk: 'I understand, enable',
        confirmCancel: 'Cancel',
        closeTab: 'Close tab',
        cardEnable: 'Remote switch',
        cardOpenSet: 'Remote open set (global selection)',
        cardLibrary: 'Global commands',
        cardDrafts: 'Global draft area',
        cardBindings: 'Session bindings',
        cardPolicy: 'Security policy',
        cardAudit: 'Invocation audit',
        cardSession: 'Session-level editing',
        enabled: 'Enabled',
        disabled: 'Disabled',
        selectedCount: 'selected',
        empty: '(empty)',
        noBinding: '(not bound)',
        openTab: 'Open tab',
        edit: 'Edit',
        collapse: 'Collapse',
        save: 'Save',
        cancel: 'Cancel',
        add: 'Add',
        addCommand: 'New command',
        apply: 'Apply',
        delete: 'Delete',
        unbind: 'Unbind (content moves to drafts)',
        saveDraft: 'Save as draft',
        create: 'Create',
        saveChanges: 'Save changes',
        addQuickReply: 'New quick reply',
        reasonTitleEmpty: 'Title is required',
        reasonTitleTooLong: 'Title must be at most 60 characters',
        reasonTextEmpty: 'Content is required',
        reasonTextTooLong: 'Content must be at most 2000 characters',
        reasonTextControl: 'Content must not contain control characters',
        draftsTitle2: 'Drafts',
        unbindHint: 'Unbinding moves this session\'s editable cards into the global draft area as full copies.',
        cmdType: 'Type',
        keyLabel: 'Key',
        typeResponse: 'Quick reply · text output',
        typeOff: 'Off-command · functional',
        typeUntrust: 'Untrust · functional',
        usageOff: 'Usage: a remote call carries the target session id and locks that session\'s outbound invocation for a bounded time (3 days by default), restoring automatically.',
        usageUntrust: 'Usage: a remote call carries accountid + deviceid; this host permanently revokes that device\'s trust while the caller keeps trusting this host.',
        cardFunctionalDocs: 'Functional commands',
        fromDraft: 'Create from draft',
        more: 'More >>',
        restoreEdit: 'Restore edit',
        draftGlobal: 'Global draft',
        draftSession: 'Session draft',
        draftFrom: 'From session',
        autoSaved: 'Draft auto-saved while editing',
        sessionEnabled: 'Session enabled',
        sessionEnableHint: 'Independent of the global switch: turning global off does not affect this session. It gates remote invocation only; the local dropdown/slash stay available.',
        sessionOpenSet: 'Open set (selected in this session)',
        sessionSelectCard: 'Session open set (selected in this session)',
        sessionSelectCommands: 'Global commands',
        sessionSelectQuickReplies: 'Session quick replies',
        sessionQuickReplies: 'Quick replies',
        cardLibraryEditor: 'Global command editing area',
        sessionQuickReplyEditor: 'Quick reply editing area',
        sessionDrafts: 'Session drafts',
        titlePlaceholder: 'Title',
        contentPlaceholder: 'Text',
        policyPerPeerDailyCap: 'Per-device daily cap',
        policyPerCommandPerPeerCap: 'Per command × device daily cap',
        policyOffCommandCapCount: 'Off-command per-device count',
        policyOffCommandCapWindowMs: 'Off-command window (ms)',
        policyMessageIdTtlMs: 'messageid TTL (ms)',
        policyAllowDevices: 'Device allowlist (comma)',
        auditTime: 'Time',
        auditOutcome: 'Outcome',
        auditCode: 'Code',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'all',
        dockTitle: 'Quick replies',
        dockBind: 'Bind / edit this session’s commands',
        error: 'Error',
      },
      ja: {
        title: 'ローカルコマンドライブラリ',
        tabGlobal: 'グローバル',
        tabSessions: '設定セクション',
        enable: 'グローバル有効（外部）',
        enableHint: 'オン=リモートが選択コマンドを呼び出し可；オフ=リモートは not allowed。ローカル下拉/スラッシュは影響なし。',
        confirmTitle: 'リモートコマンド呼び出しを有効化',
        confirmBody: '有効化すると、信頼済みリモート端末が下記コマンドを正当に呼び出し、テキストを本セッションへ送って送信できます。リモートに実行させてよいテキストのみ登録してください。',
        confirmOk: '理解しました、有効化',
        confirmCancel: 'キャンセル',
        closeTab: 'タブを閉じる',
        cardEnable: 'リモートスイッチ',
        cardOpenSet: 'リモート公開セット（グローバル選択）',
        cardLibrary: 'グローバルコマンド',
        cardDrafts: 'グローバル草稿エリア',
        cardBindings: 'セッション紐付け',
        cardPolicy: 'セキュリティポリシー',
        cardAudit: '呼び出し監査',
        cardSession: 'セッション単位の編集',
        enabled: '有効',
        disabled: '無効',
        selectedCount: '選択',
        empty: '（空）',
        noBinding: '（未紐付け）',
        openTab: 'タブを開く',
        edit: '編集',
        collapse: '折りたたむ',
        save: '保存',
        cancel: 'キャンセル',
        add: '追加',
        addCommand: 'コマンド追加',
        apply: '適用',
        delete: '削除',
        unbind: '紐付け解除（内容は草稿へ）',
        saveDraft: '下書きとして保存',
        create: '作成する',
        saveChanges: '保存する',
        addQuickReply: 'クイック返信を追加',
        reasonTitleEmpty: 'タイトルは必須です',
        reasonTitleTooLong: 'タイトルは60文字以内です',
        reasonTextEmpty: '内容は必須です',
        reasonTextTooLong: '内容は2000文字以内です',
        reasonTextControl: '内容に制御文字は使えません',
        draftsTitle2: '草稿エリア',
        unbindHint: '紐付けを解除すると、このセッションの編集可能カードは完全なコピーとしてグローバル草稿エリアへ移ります。',
        cmdType: '種類',
        keyLabel: 'キー',
        typeResponse: 'クイック返信 · テキスト出力',
        typeOff: '無効化指令 · 機能',
        typeUntrust: '不信任指令 · 機能',
        usageOff: '用法：リモート呼び出しに対象セッションIDを伴い、そのセッションの对外呼び出しを一定期間（既定3日）ロックします。期限で自動復帰します。',
        usageUntrust: '用法：リモートが accountid と deviceid を伴って呼び出すと、本機はその端末の信頼を恒久的に切断します。呼び出し側は本機を信頼したままです。',
        cardFunctionalDocs: '機能コマンドの説明',
        fromDraft: '草稿から作成',
        more: 'もっと >>',
        restoreEdit: '編集を復元',
        draftGlobal: 'グローバル草稿',
        draftSession: '本セッションの草稿',
        draftFrom: 'セッション由来',
        autoSaved: '編集中は草稿を自動保存',
        sessionEnabled: 'セッション有効',
        sessionEnableHint: 'セッションスイッチは独立：グローバルをオフにしても本セッションは影響を受けません。リモート呼び出しのみを制御し、ローカルの下拉/スラッシュは利用可能です。',
        sessionOpenSet: '公開セット（本セッションの選択）',
        sessionSelectCard: 'セッション公開セット（本セッションの選択）',
        sessionSelectCommands: 'グローバルコマンド',
        sessionSelectQuickReplies: '本セッションのクイック返信',
        sessionQuickReplies: 'クイック返信',
        cardLibraryEditor: 'グローバルコマンド編集エリア',
        sessionQuickReplyEditor: 'クイック返信編集エリア',
        sessionDrafts: '本セッションの草稿',
        titlePlaceholder: 'タイトル',
        contentPlaceholder: 'テキスト',
        policyPerPeerDailyCap: '端末ごとの日次上限',
        policyPerCommandPerPeerCap: 'コマンド×端末の日次上限',
        policyOffCommandCapCount: '無効化コマンドの端末ごと回数',
        policyOffCommandCapWindowMs: '無効化コマンドの窓(ms)',
        policyMessageIdTtlMs: 'messageid TTL(ms)',
        policyAllowDevices: '端末許可リスト(カンマ)',
        auditTime: '時刻',
        auditOutcome: '結果',
        auditCode: 'コード',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'すべて',
        dockTitle: 'クイック返信',
        dockBind: '本セッションのコマンドを紐付け/編集',
        error: 'エラー',
      },
      es: {
        title: 'Biblioteca de comandos local',
        tabGlobal: 'Global',
        tabSessions: 'Secciones de ajustes',
        enable: 'Globalmente activado (externo)',
        enableHint: 'Activado = el remoto puede invocar comandos seleccionados; Desactivado = el remoto recibe not allowed. El desplegable/slash local no se ve afectado.',
        confirmTitle: 'Activar la invocación remota de comandos',
        confirmBody: 'Una vez activado, los dispositivos remotos de confianza podrán invocar legalmente los comandos siguientes, enviando su texto a esta sesión y enviándolo. Registra solo texto que aceptes que un remoto dispare.',
        confirmOk: 'Lo entiendo, activar',
        confirmCancel: 'Cancelar',
        closeTab: 'Cerrar pestaña',
        cardEnable: 'Interruptor remoto',
        cardOpenSet: 'Conjunto abierto remoto (selección global)',
        cardLibrary: 'Comandos globales',
        cardDrafts: 'Área de borradores global',
        cardBindings: 'Vinculaciones de sesión',
        cardPolicy: 'Política de seguridad',
        cardAudit: 'Auditoría de invocaciones',
        cardSession: 'Edición a nivel de sesión',
        enabled: 'Activado',
        disabled: 'Desactivado',
        selectedCount: 'seleccionados',
        empty: '(vacío)',
        noBinding: '(sin vincular)',
        openTab: 'Abrir pestaña',
        edit: 'Editar',
        collapse: 'Contraer',
        save: 'Guardar',
        cancel: 'Cancelar',
        add: 'Añadir',
        addCommand: 'Nuevo comando',
        apply: 'Aplicar',
        delete: 'Eliminar',
        unbind: 'Desvincular (el contenido pasa a borradores)',
        saveDraft: 'Guardar como borrador',
        create: 'Crear',
        saveChanges: 'Guardar cambios',
        addQuickReply: 'Nueva respuesta rápida',
        reasonTitleEmpty: 'El título es obligatorio',
        reasonTitleTooLong: 'El título debe tener como máximo 60 caracteres',
        reasonTextEmpty: 'El contenido es obligatorio',
        reasonTextTooLong: 'El contenido debe tener como máximo 2000 caracteres',
        reasonTextControl: 'El contenido no puede incluir caracteres de control',
        draftsTitle2: 'Borradores',
        unbindHint: 'Al desvincular, las tarjetas editables de esta sesión pasan al área de borradores global como copias completas.',
        cmdType: 'Tipo',
        keyLabel: 'Clave',
        typeResponse: 'Respuesta rápida · texto',
        typeOff: 'Comando off · funcional',
        typeUntrust: 'Desconfianza · funcional',
        usageOff: 'Uso: la llamada remota incluye el id de la sesión destino y bloquea su invocación externa durante un tiempo limitado (3 días por defecto), restaurándose sola.',
        usageUntrust: 'Uso: la llamada remota incluye accountid y deviceid; este host revoca de forma permanente la confianza de ese dispositivo, mientras el emisor sigue confiando en este host.',
        cardFunctionalDocs: 'Comandos funcionales',
        fromDraft: 'Crear desde borrador',
        more: 'Más >>',
        restoreEdit: 'Restaurar edición',
        draftGlobal: 'Borrador global',
        draftSession: 'Borrador de sesión',
        draftFrom: 'Desde sesión',
        autoSaved: 'Borrador guardado mientras editas',
        sessionEnabled: 'Sesión activada',
        sessionEnableHint: 'Interruptor independiente: desactivar el global no afecta a esta sesión. Solo controla la invocación remota; el desplegable/slash local sigue disponible.',
        sessionOpenSet: 'Conjunto abierto (seleccionado en esta sesión)',
        sessionSelectCard: 'Conjunto abierto de la sesión (seleccionado aquí)',
        sessionSelectCommands: 'Comandos globales',
        sessionSelectQuickReplies: 'Respuestas rápidas de la sesión',
        sessionQuickReplies: 'Respuestas rápidas',
        cardLibraryEditor: 'Área de edición de comandos globales',
        sessionQuickReplyEditor: 'Área de edición de respuestas rápidas',
        sessionDrafts: 'Borradores de la sesión',
        titlePlaceholder: 'Título',
        contentPlaceholder: 'Texto',
        policyPerPeerDailyCap: 'Límite diario por dispositivo',
        policyPerCommandPerPeerCap: 'Límite diario por comando × dispositivo',
        policyOffCommandCapCount: 'Recuento por dispositivo del comando off',
        policyOffCommandCapWindowMs: 'Ventana del comando off (ms)',
        policyMessageIdTtlMs: 'TTL de messageid (ms)',
        policyAllowDevices: 'Lista de dispositivos (coma)',
        auditTime: 'Hora',
        auditOutcome: 'Resultado',
        auditCode: 'Código',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'todo',
        dockTitle: 'Respuestas rápidas',
        dockBind: 'Vincular / editar comandos de esta sesión',
        error: 'Error',
      },
      fr: {
        title: 'Bibliothèque de commandes locale',
        tabGlobal: 'Global',
        tabSessions: 'Sections de réglages',
        enable: 'Activé globalement (externe)',
        enableHint: 'Activé = le distant peut invoquer les commandes sélectionnées ; Désactivé = le distant reçoit not allowed. Le menu/slash local non affecté.',
        confirmTitle: 'Activer l’invocation distante des commandes',
        confirmBody: 'Une fois activé, les appareils distants de confiance peuvent invoquer légalement les commandes ci-dessous, en injectant leur texte dans cette session puis en l’envoyant. N’enregistrez que le texte que vous acceptez de laisser déclencher à distance.',
        confirmOk: 'J’ai compris, activer',
        confirmCancel: 'Annuler',
        closeTab: 'Fermer l’onglet',
        cardEnable: 'Interrupteur distant',
        cardOpenSet: 'Ensemble ouvert distant (sélection globale)',
        cardLibrary: 'Commandes globales',
        cardDrafts: 'Zone de brouillons globale',
        cardBindings: 'Liaisons de session',
        cardPolicy: 'Politique de sécurité',
        cardAudit: 'Audit des invocations',
        cardSession: 'Édition au niveau de la session',
        enabled: 'Activé',
        disabled: 'Désactivé',
        selectedCount: 'sélectionnées',
        empty: '(vide)',
        noBinding: '(non liée)',
        openTab: 'Ouvrir l’onglet',
        edit: 'Modifier',
        collapse: 'Réduire',
        save: 'Enregistrer',
        cancel: 'Annuler',
        add: 'Ajouter',
        addCommand: 'Nouvelle commande',
        apply: 'Appliquer',
        delete: 'Supprimer',
        unbind: 'Dissocier (contenu vers les brouillons)',
        saveDraft: 'Enregistrer comme brouillon',
        create: 'Créer',
        saveChanges: 'Enregistrer',
        addQuickReply: 'Nouvelle réponse rapide',
        reasonTitleEmpty: 'Le titre est obligatoire',
        reasonTitleTooLong: 'Le titre doit faire au plus 60 caractères',
        reasonTextEmpty: 'Le contenu est obligatoire',
        reasonTextTooLong: 'Le contenu doit faire au plus 2000 caractères',
        reasonTextControl: 'Le contenu ne doit pas contenir de caractères de contrôle',
        draftsTitle2: 'Brouillons',
        unbindHint: 'La dissociation déplace les cartes modifiables de cette session vers la zone de brouillons globale, en copie complète.',
        cmdType: 'Type',
        keyLabel: 'Clé',
        typeResponse: 'Réponse rapide · texte',
        typeOff: 'Commande off · fonction',
        typeUntrust: 'Non-confiance · fonction',
        usageOff: 'Usage : l’appel distant porte l’id de session cible et verrouille ses appels sortants pendant une durée bornée (3 jours par défaut), puis se rétablit seul.',
        usageUntrust: 'Usage : l’appel distant porte accountid + deviceid ; cet hôte révoque durablement la confiance de cet appareil, l’appelant continuant de faire confiance à cet hôte.',
        cardFunctionalDocs: 'Commandes fonctionnelles',
        fromDraft: 'Créer depuis un brouillon',
        more: 'Plus >>',
        restoreEdit: 'Restaurer l’édition',
        draftGlobal: 'Brouillon global',
        draftSession: 'Brouillon de session',
        draftFrom: 'Depuis la session',
        autoSaved: 'Brouillon enregistré pendant l’édition',
        sessionEnabled: 'Session activée',
        sessionEnableHint: 'Interrupteur indépendant : désactiver le global n’affecte pas cette session. Il ne contrôle que l’invocation distante ; le menu/slash local reste disponible.',
        sessionOpenSet: 'Ensemble ouvert (sélectionnée dans cette session)',
        sessionSelectCard: 'Ensemble ouvert de la session (sélectionnée ici)',
        sessionSelectCommands: 'Commandes globales',
        sessionSelectQuickReplies: 'Réponses rapides de la session',
        sessionQuickReplies: 'Réponses rapides',
        cardLibraryEditor: 'Zone d’édition des commandes globales',
        sessionQuickReplyEditor: 'Zone d’édition des réponses rapides',
        sessionDrafts: 'Brouillons de la session',
        titlePlaceholder: 'Titre',
        contentPlaceholder: 'Texte',
        policyPerPeerDailyCap: 'Plafond quotidien par appareil',
        policyPerCommandPerPeerCap: 'Plafond quotidien par commande × appareil',
        policyOffCommandCapCount: 'Compte par appareil de la commande off',
        policyOffCommandCapWindowMs: 'Fenêtre de la commande off (ms)',
        policyMessageIdTtlMs: 'TTL de messageid (ms)',
        policyAllowDevices: 'Liste d’appareils (virgule)',
        auditTime: 'Heure',
        auditOutcome: 'Résultat',
        auditCode: 'Code',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'tout',
        dockTitle: 'Réponses rapides',
        dockBind: 'Lier / modifier les commandes de cette session',
        error: 'Erreur',
      },
      de: {
        title: 'Lokale Befehlsbibliothek',
        tabGlobal: 'Global',
        tabSessions: 'Einstellungsbereiche',
        enable: 'Global aktiviert (extern)',
        enableHint: 'Ein = Remote darf ausgewählte Befehle aufrufen; Aus = Remote erhält not allowed. Lokales Menü/Slash nicht betroffen.',
        confirmTitle: 'Remote-Befehlsaufruf aktivieren',
        confirmBody: 'Nach dem Aktivieren dürfen vertrauenswürdige Remote-Geräte die unten stehenden Befehle rechtmäßig aufrufen, ihren Text in diese Sitzung einspeisen und senden. Registriere nur Text, dessen Auslösung durch ein Remote du akzeptierst.',
        confirmOk: 'Verstanden, aktivieren',
        confirmCancel: 'Abbrechen',
        closeTab: 'Tab schließen',
        cardEnable: 'Remote-Schalter',
        cardOpenSet: 'Remote-Freigabemenge (globale Auswahl)',
        cardLibrary: 'Globale Befehle',
        cardDrafts: 'Globaler Entwurfsbereich',
        cardBindings: 'Sitzungsbindungen',
        cardPolicy: 'Sicherheitsrichtlinie',
        cardAudit: 'Aufruf-Audit',
        cardSession: 'Bearbeitung auf Sitzungsebene',
        enabled: 'Aktiviert',
        disabled: 'Deaktiviert',
        selectedCount: 'ausgewählt',
        empty: '(leer)',
        noBinding: '(nicht gebunden)',
        openTab: 'Tab öffnen',
        edit: 'Bearbeiten',
        collapse: 'Einklappen',
        save: 'Speichern',
        cancel: 'Abbrechen',
        add: 'Hinzufügen',
        addCommand: 'Neuer Befehl',
        apply: 'Anwenden',
        delete: 'Löschen',
        unbind: 'Entbinden (Inhalt in Entwürfe)',
        saveDraft: 'Als Entwurf speichern',
        create: 'Erstellen',
        saveChanges: 'Änderungen speichern',
        addQuickReply: 'Neue Schnellantwort',
        reasonTitleEmpty: 'Titel ist erforderlich',
        reasonTitleTooLong: 'Titel darf höchstens 60 Zeichen haben',
        reasonTextEmpty: 'Inhalt ist erforderlich',
        reasonTextTooLong: 'Inhalt darf höchstens 2000 Zeichen haben',
        reasonTextControl: 'Inhalt darf keine Steuerzeichen enthalten',
        draftsTitle2: 'Entwürfe',
        unbindHint: 'Beim Entbinden wandern die bearbeitbaren Karten dieser Sitzung als vollständige Kopien in den globalen Entwurfsbereich.',
        cmdType: 'Typ',
        keyLabel: 'Schlüssel',
        typeResponse: 'Schnellantwort · Text',
        typeOff: 'Off-Befehl · funktional',
        typeUntrust: 'Misstrauen · funktional',
        usageOff: 'Verwendung: der Remote-Aufruf trägt die Ziel-Sitzungs-ID und sperrt deren ausgehende Aufrufe für eine begrenzte Zeit (standardmäßig 3 Tage), danach automatisch frei.',
        usageUntrust: 'Verwendung: der Remote-Aufruf trägt accountid + deviceid; dieser Host entzieht dem Gerät dauerhaft das Vertrauen, der Aufrufer vertraut diesem Host weiter.',
        cardFunctionalDocs: 'Funktionale Befehle',
        fromDraft: 'Aus Entwurf erstellen',
        more: 'Mehr >>',
        restoreEdit: 'Bearbeitung fortsetzen',
        draftGlobal: 'Globaler Entwurf',
        draftSession: 'Sitzungsentwurf',
        draftFrom: 'Aus Sitzung',
        autoSaved: 'Entwurf beim Bearbeiten automatisch gespeichert',
        sessionEnabled: 'Sitzung aktiviert',
        sessionEnableHint: 'Unabhängiger Schalter: das globale Ausschalten betrifft diese Sitzung nicht. Er steuert nur den Remote-Aufruf; lokales Menü/Slash bleibt verfügbar.',
        sessionOpenSet: 'Freigabemenge (in dieser Sitzung ausgewählt)',
        sessionSelectCard: 'Freigabemenge der Sitzung (hier ausgewählt)',
        sessionSelectCommands: 'Globale Befehle',
        sessionSelectQuickReplies: 'Schnellantworten der Sitzung',
        sessionQuickReplies: 'Schnellantworten',
        cardLibraryEditor: 'Bearbeitungsbereich globaler Befehle',
        sessionQuickReplyEditor: 'Bearbeitungsbereich Schnellantworten',
        sessionDrafts: 'Entwürfe der Sitzung',
        titlePlaceholder: 'Titel',
        contentPlaceholder: 'Text',
        policyPerPeerDailyCap: 'Tageslimit pro Gerät',
        policyPerCommandPerPeerCap: 'Tageslimit pro Befehl × Gerät',
        policyOffCommandCapCount: 'Anzahl pro Gerät für den Off-Befehl',
        policyOffCommandCapWindowMs: 'Fenster des Off-Befehls (ms)',
        policyMessageIdTtlMs: 'messageid TTL (ms)',
        policyAllowDevices: 'Geräteliste (Komma)',
        auditTime: 'Zeit',
        auditOutcome: 'Ergebnis',
        auditCode: 'Code',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'alle',
        dockTitle: 'Schnellantworten',
        dockBind: 'Befehle dieser Sitzung binden / bearbeiten',
        error: 'Fehler',
      },
      ru: {
        title: 'Локальная библиотека команд',
        tabGlobal: 'Глобально',
        tabSessions: 'Разделы настроек',
        enable: 'Глобально включено (внешнее)',
        enableHint: 'Вкл = удалённый может вызывать выбранные команды; Выкл = удалённый получает not allowed. Локальное меню/слэш не затронуты.',
        confirmTitle: 'Включить удалённый вызов команд',
        confirmBody: 'После включения доверенные удалённые устройства смогут законно вызывать команды ниже, передавая их текст в эту сессию и отправляя его. Регистрируйте только текст, который готовы позволить удалённо запускать.',
        confirmOk: 'Понятно, включить',
        confirmCancel: 'Отмена',
        closeTab: 'Закрыть вкладку',
        cardEnable: 'Удалённый переключатель',
        cardOpenSet: 'Удалённо открытый набор (глобальный выбор)',
        cardLibrary: 'Глобальные команды',
        cardDrafts: 'Глобальная область черновиков',
        cardBindings: 'Привязки сессий',
        cardPolicy: 'Политика безопасности',
        cardAudit: 'Аудит вызовов',
        cardSession: 'Редактирование на уровне сессии',
        enabled: 'Включено',
        disabled: 'Выключено',
        selectedCount: 'выбрано',
        empty: '(пусто)',
        noBinding: '(не привязана)',
        openTab: 'Открыть вкладку',
        edit: 'Изменить',
        collapse: 'Свернуть',
        save: 'Сохранить',
        cancel: 'Отмена',
        add: 'Добавить',
        addCommand: 'Новая команда',
        apply: 'Применить',
        delete: 'Удалить',
        unbind: 'Отвязать (содержимое в черновики)',
        saveDraft: 'Сохранить как черновик',
        create: 'Создать',
        saveChanges: 'Сохранить',
        addQuickReply: 'Новый быстрый ответ',
        reasonTitleEmpty: 'Заголовок обязателен',
        reasonTitleTooLong: 'Заголовок не длиннее 60 символов',
        reasonTextEmpty: 'Содержимое обязательно',
        reasonTextTooLong: 'Содержимое не длиннее 2000 символов',
        reasonTextControl: 'Содержимое не должно содержать управляющих символов',
        draftsTitle2: 'Черновики',
        unbindHint: 'При отвязке редактируемые карточки сессии переходят в глобальную область черновиков полными копиями.',
        cmdType: 'Тип',
        keyLabel: 'Ключ',
        typeResponse: 'Быстрый ответ · текст',
        typeOff: 'Off-команда · функция',
        typeUntrust: 'Недоверие · функция',
        usageOff: 'Использование: удалённый вызов передаёт id целевой сессии и блокирует её исходящие вызовы на ограниченное время (по умолчанию 3 дня), затем снимается автоматически.',
        usageUntrust: 'Использование: удалённый вызов передаёт accountid и deviceid; этот хост навсегда отзывает доверие к устройству, вызывающая сторона продолжает доверять этому хосту.',
        cardFunctionalDocs: 'Функциональные команды',
        fromDraft: 'Создать из черновика',
        more: 'Ещё >>',
        restoreEdit: 'Продолжить правку',
        draftGlobal: 'Глобальный черновик',
        draftSession: 'Черновик сессии',
        draftFrom: 'Из сессии',
        autoSaved: 'Черновик сохраняется автоматически',
        sessionEnabled: 'Сессия включена',
        sessionEnableHint: 'Независимый переключатель: отключение глобального не влияет на эту сессию. Он управляет только удалённым вызовом; локальное меню/слэш остаются доступны.',
        sessionOpenSet: 'Открытый набор (выбрано в этой сессии)',
        sessionSelectCard: 'Открытый набор сессии (выбрано здесь)',
        sessionSelectCommands: 'Глобальные команды',
        sessionSelectQuickReplies: 'Быстрые ответы сессии',
        sessionQuickReplies: 'Быстрые ответы',
        cardLibraryEditor: 'Область редактирования глобальных команд',
        sessionQuickReplyEditor: 'Область редактирования быстрых ответов',
        sessionDrafts: 'Черновики сессии',
        titlePlaceholder: 'Заголовок',
        contentPlaceholder: 'Текст',
        policyPerPeerDailyCap: 'Дневной лимит на устройство',
        policyPerCommandPerPeerCap: 'Дневной лимит на команду × устройство',
        policyOffCommandCapCount: 'Счётчик off-команды на устройство',
        policyOffCommandCapWindowMs: 'Окно off-команды (ms)',
        policyMessageIdTtlMs: 'TTL messageid (ms)',
        policyAllowDevices: 'Список устройств (через запятую)',
        auditTime: 'Время',
        auditOutcome: 'Результат',
        auditCode: 'Код',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'все',
        dockTitle: 'Быстрые ответы',
        dockBind: 'Привязать / изменить команды этой сессии',
        error: 'Ошибка',
      },
      pt: {
        title: 'Biblioteca de comandos local',
        tabGlobal: 'Global',
        tabSessions: 'Seções de ajustes',
        enable: 'Globalmente ativado (externo)',
        enableHint: 'Ativado = o remoto pode invocar comandos selecionados; Desativado = o remoto recebe not allowed. O menu/slash local não é afetado.',
        confirmTitle: 'Ativar a invocação remota de comandos',
        confirmBody: 'Uma vez ativado, dispositivos remotos confiáveis podem invocar legalmente os comandos abaixo, injetando seu texto nesta sessão e enviando-o. Registre apenas texto que aceite deixar um remoto disparar.',
        confirmOk: 'Entendi, ativar',
        confirmCancel: 'Cancelar',
        closeTab: 'Fechar aba',
        cardEnable: 'Interruptor remoto',
        cardOpenSet: 'Conjunto aberto remoto (seleção global)',
        cardLibrary: 'Comandos globais',
        cardDrafts: 'Área de rascunhos global',
        cardBindings: 'Vínculos de sessão',
        cardPolicy: 'Política de segurança',
        cardAudit: 'Auditoria de invocações',
        cardSession: 'Edição no nível da sessão',
        enabled: 'Ativado',
        disabled: 'Desativado',
        selectedCount: 'selecionados',
        empty: '(vazio)',
        noBinding: '(sem vínculo)',
        openTab: 'Abrir aba',
        edit: 'Editar',
        collapse: 'Recolher',
        save: 'Salvar',
        cancel: 'Cancelar',
        add: 'Adicionar',
        addCommand: 'Novo comando',
        apply: 'Aplicar',
        delete: 'Excluir',
        unbind: 'Desvincular (conteúdo vai para rascunhos)',
        saveDraft: 'Salvar como rascunho',
        create: 'Criar',
        saveChanges: 'Salvar alterações',
        addQuickReply: 'Nova resposta rápida',
        reasonTitleEmpty: 'O título é obrigatório',
        reasonTitleTooLong: 'O título deve ter no máximo 60 caracteres',
        reasonTextEmpty: 'O conteúdo é obrigatório',
        reasonTextTooLong: 'O conteúdo deve ter no máximo 2000 caracteres',
        reasonTextControl: 'O conteúdo não pode conter caracteres de controle',
        draftsTitle2: 'Rascunhos',
        unbindHint: 'Desvincular move os cartões editáveis desta sessão para a área de rascunhos global como cópias completas.',
        cmdType: 'Tipo',
        keyLabel: 'Chave',
        typeResponse: 'Resposta rápida · texto',
        typeOff: 'Comando off · funcional',
        typeUntrust: 'Desconfiança · funcional',
        usageOff: 'Uso: a chamada remota traz o id da sessão alvo e bloqueia a invocação externa dela por um tempo limitado (3 dias por padrão), restaurando sozinho.',
        usageUntrust: 'Uso: a chamada remota traz accountid e deviceid; este host revoga permanentemente a confiança desse dispositivo, enquanto o chamador continua confiando neste host.',
        cardFunctionalDocs: 'Comandos funcionais',
        fromDraft: 'Criar a partir de rascunho',
        more: 'Mais >>',
        restoreEdit: 'Restaurar edição',
        draftGlobal: 'Rascunho global',
        draftSession: 'Rascunho da sessão',
        draftFrom: 'Da sessão',
        autoSaved: 'Rascunho salvo enquanto edita',
        sessionEnabled: 'Sessão ativada',
        sessionEnableHint: 'Interruptor independente: desativar o global não afeta esta sessão. Ele controla apenas a invocação remota; o menu/slash local continua disponível.',
        sessionOpenSet: 'Conjunto aberto (selecionado nesta sessão)',
        sessionSelectCard: 'Conjunto aberto da sessão (selecionado aqui)',
        sessionSelectCommands: 'Comandos globais',
        sessionSelectQuickReplies: 'Respostas rápidas da sessão',
        sessionQuickReplies: 'Respostas rápidas',
        cardLibraryEditor: 'Área de edição de comandos globais',
        sessionQuickReplyEditor: 'Área de edição de respostas rápidas',
        sessionDrafts: 'Rascunhos da sessão',
        titlePlaceholder: 'Título',
        contentPlaceholder: 'Texto',
        policyPerPeerDailyCap: 'Limite diário por dispositivo',
        policyPerCommandPerPeerCap: 'Limite diário por comando × dispositivo',
        policyOffCommandCapCount: 'Contagem por dispositivo do comando off',
        policyOffCommandCapWindowMs: 'Janela do comando off (ms)',
        policyMessageIdTtlMs: 'TTL de messageid (ms)',
        policyAllowDevices: 'Lista de dispositivos (vírgula)',
        auditTime: 'Hora',
        auditOutcome: 'Resultado',
        auditCode: 'Código',
        auditGate: 'gate',
        auditOp: 'op',
        filterAll: 'tudo',
        dockTitle: 'Respostas rápidas',
        dockBind: 'Vincular / editar comandos desta sessão',
        error: 'Erro',
      },
    }

    // ---------------------------------------------------------------- css
    const CSS = `
      .msc-page { padding: 4px 2px 24px; max-width: 900px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.55; }
      .msc-title { margin: 0 0 4px; font-size: 16px; font-weight: 600; display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
      .msc-title-version { margin-left: 10px; font-size: 11px; font-weight: 400; vertical-align: 2px; font-family: var(--dsh-code-font-family, ui-monospace, SFMono-Regular, Menlo, monospace); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; padding: 1px 8px; background: var(--dsw-alias-bg-layer-2); }
      .msc-desc { margin: 0 0 14px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .msc-tabs { margin-bottom: 14px; }
      /* The tab title stays on ONE line and marquees on hover when it overflows:
         the travel distance and duration are measured in JS and passed as the
         --msc-marquee-* custom properties, so short titles never animate. */
      .msc-tab-label { display: inline-flex; gap: 4px; align-items: center; min-width: 0; max-width: 100%; }
      .msc-tab-text { display: block; max-width: 168px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      .msc-marquee { display: block; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      .msc-marquee[data-overflow] { text-overflow: clip; }
      .msc-marquee[data-overflow]:hover,
      .msc-marquee[data-overflow]:focus {
        animation: msc-marquee-run var(--msc-marquee-duration, 3s) linear infinite alternate;
      }
      @keyframes msc-marquee-run {
        from { transform: translateX(0); }
        to { transform: translateX(calc(-1 * var(--msc-marquee-travel, 0px))); }
      }
      .msc-tab-close { font: inherit; font-size: 12px; line-height: 1; cursor: pointer; color: var(--dsw-alias-label-secondary); background: transparent; border: 0; border-radius: 4px; padding: 1px 4px; }
      .msc-tab-close:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      /* Wrapping card layout: cards reflow instead of forcing a fixed column. */
      .msc-grid { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-start; }
      /* Outer sections fill the page width; the entry grid inside them is what
         splits into columns. */
      /* Sections are plain blocks (no card chrome); the cards live inside them. */
      .msc-section { flex: 1 1 100%; min-width: 0; max-width: 100%; display: flex; flex-direction: column; gap: 8px; }
      .msc-section-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
      .msc-section-title { font-weight: 600; font-size: 13px; }
      /* Entry cards mirror the Agent-preset settings panel: a fixed-width grid
         (268px columns, 3 per row inside the 900px page) of fixed-height cards
         split into a title band, a presentation body and a bottom action row. */
      .msc-cards { list-style: none; margin: 6px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(268px, 1fr)); gap: 12px; }
      /* The card is a flex column like the preset card: the body takes the free
         height, the foot is its own band. No fixed card height, so the body
         below can keep its own fixed 3-line height. */
      .msc-entry { display: flex; flex-direction: column; border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-xl, 10px); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); overflow: hidden; }
      .msc-entry-body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 12px; }
      .msc-entry-head { display: flex; flex-direction: column; align-items: stretch; gap: 4px; min-width: 0; }
      .msc-entry-title-row { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
      .msc-entry-name { flex: 1; min-width: 0; font-size: 15px; font-weight: 600; line-height: 1.4; }
      .msc-entry-id { flex: none; max-width: 40%; font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px; line-height: 18px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msc-entry-tags { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      /* Presentation body: exactly 3 lines tall whatever the text length, so a
         short entry still occupies its 3 lines and every card in a row lines up.
         Longer text is clamped at 3 lines; the full text stays on hover. */
      .msc-entry-desc { margin: 0; height: calc(3 * 1.55 * 13px); min-height: calc(3 * 1.55 * 13px); font-size: 13px; line-height: 1.55; color: var(--dsw-alias-label-secondary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
      .msc-entry-foot { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 6px; padding: 6px 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
      .msc-entry-foot .msc-button { font-size: 12px; padding: 2px 8px; }
      /* Type badge in the card head: which command class this entry is. */
      .msc-entry-type { flex: none; font-size: 11px; line-height: 18px; padding: 0 7px; border-radius: 999px; border: 0.5px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); white-space: nowrap; }
      /* Add row + "create from draft" picker, directly under the section title. */
      .msc-editor-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 4px 0 2px; }
      .msc-pick { position: relative; }
      .msc-pick-menu { position: absolute; top: 110%; left: 0; z-index: 12; min-width: 200px; max-width: 320px; max-height: 260px; overflow: auto; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 4px; box-shadow: var(--dsw-elevation-prominent, 0 4px 18px #0002); }
      .msc-pick-item { padding: 4px 8px; border-radius: 6px; font-size: 12px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msc-pick-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
      /* Edit state keeps the card shape: title band becomes an input, the body a
         3-line textarea, and validation reasons sit in red under them. */
      .msc-entry-editing { outline: 1px solid var(--dsw-alias-brand-primary); }
      .msc-entry-editing .msc-input { width: 100%; min-width: 0; }
      .msc-textarea { height: calc(3 * 1.55 * 13px); min-height: calc(3 * 1.55 * 13px); font-size: 13px; line-height: 1.55; padding: 6px 10px; resize: vertical; }
      .msc-errors { color: var(--dsw-alias-state-error-primary, #d64545); font-size: 11.5px; line-height: 1.5; }
      /* Draft area: two columns of cards, no outer card around them. */
      .msc-cards-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      @media (max-width: 620px) { .msc-cards-2 { grid-template-columns: minmax(0, 1fr); } }
      /* One card split into two selection groups by a title and a hairline rule. */
      .msc-subhead { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); margin-top: 4px; }
      .msc-rule { border-top: 0.5px solid var(--dsw-alias-border-l2); margin: 8px 0 4px; }
      /* Independent selection strip: checkboxes leave the card and join the open set. */
      .msc-select-strip { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; margin-top: 8px; padding: 8px 10px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); }
      .msc-section-purpose { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
      .msc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .msc-row + .msc-row { margin-top: 6px; }
      .msc-label { color: var(--dsw-alias-label-secondary); font-size: 11.5px; min-width: 68px; flex: none; }
      .msc-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msc-mono { font-family: var(--dsh-code-font-family, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11.5px; }
      .msc-hint { color: var(--dsw-alias-label-secondary); font-size: 11.5px; margin: 6px 0 0; }
      .msc-error { color: var(--dsw-alias-state-error-primary, #d64545); font-size: 12px; margin: 6px 0 0; }
      .msc-button { font: inherit; font-size: 12px; line-height: 20px; cursor: pointer; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; padding: 2px 10px; white-space: nowrap; }
      .msc-button:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .msc-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .msc-button:disabled { opacity: .55; cursor: not-allowed; }
      .msc-button-primary { color: var(--dsw-alias-label-primary-foreground, #fff); background: var(--dsw-alias-brand-primary); border-color: transparent; }
      .msc-button-primary:hover { filter: brightness(1.08); background: var(--dsw-alias-brand-primary); }
      .msc-button-danger:hover { color: var(--dsw-alias-state-error-primary, #d64545); border-color: var(--dsw-alias-state-error-primary, #d64545); }
      .msc-input { font: inherit; font-size: 12px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; padding: 3px 10px; min-width: 160px; }
      .msc-input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .msc-check { display: flex; align-items: center; gap: 6px; font-size: 12px; padding: 2px 0; cursor: pointer; }
      .msc-check input { margin: 0; }
      /* Selection rows flow horizontally and wrap: every checkbox sits beside its
         neighbour instead of stacking in one column. */
      .msc-list { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: center; margin-top: 6px; }
      .msc-list .msc-check { padding: 2px 0; white-space: nowrap; }
      .msc-item { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 4px 6px; border-radius: 6px; }
      /* Chip rows: each entry sits beside its neighbour and wraps; the editor
         opened from a binding chip takes the whole row below it. */
      .msc-list-wrap { align-items: flex-start; }
      .msc-item-chip { flex: 0 1 auto; max-width: 100%; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); }
      .msc-item-chip:has(.msc-grid) { flex-basis: 100%; }
      .msc-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
      .msc-item-title { font-size: 12.5px; font-weight: 500; }
      .msc-item-text { color: var(--dsw-alias-label-secondary); font-size: 11.5px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 180px; }
      .msc-empty { color: var(--dsw-alias-label-secondary); font-size: 12px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px; padding: 16px; text-align: center; }
      .msc-audit { font-size: 11px; border-collapse: collapse; width: 100%; }
      .msc-audit th { text-align: left; border-bottom: 1px solid var(--dsw-alias-border-l2); padding: 2px 6px; color: var(--dsw-alias-label-secondary); font-weight: 500; }
      .msc-audit td { padding: 2px 6px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
      .msc-dock { position: relative; }
      .msc-dock-menu { position: absolute; bottom: 110%; right: 0; min-width: 180px; max-width: 320px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 4px; box-shadow: var(--dsw-elevation-prominent, 0 4px 18px #0002); z-index: 10; }
      .msc-dock-item { display: flex; align-items: center; min-width: 0; padding: 4px 8px; cursor: pointer; border-radius: 6px; font-size: 12px; white-space: nowrap; }
      .msc-dock-item .msc-marquee { flex: 1; }
      .msc-dock-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
      /* Second level: opens beside the "更多 >>" row on hover, same material. */
      .msc-dock-more { display: flex; align-items: center; justify-content: space-between; color: var(--dsw-alias-label-secondary); }
      .msc-dock-submenu { position: absolute; right: calc(100% + 6px); bottom: 0; min-width: 200px; max-width: 320px; max-height: 320px; overflow: auto; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 4px; box-shadow: var(--dsw-elevation-prominent, 0 4px 18px #0002); z-index: 11; }
      .msc-dock-sep { border-top: 1px solid var(--dsw-alias-border-l2); margin: 4px 0; }
      .msc-dock-title { padding: 2px 8px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .msc-modal-body { font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
    `

    function StyleTag() {
      return h('style', { 'data-dsh-mesh-safe-command': 'true' }, CSS)
    }

    // ---------------------------------------------------------------- helpers
    const t = key => {
      const dict = CTX?.locale?.getSnapshot?.()?.locale
      const table = TEXT[dict] ?? TEXT.zh
      return table[key] ?? TEXT.zh[key] ?? key
    }

    async function api(route, body) {
      const res = await fetch(API + route, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      return res.json()
    }

    function btn(label, onClick, extra = {}) {
      return h('button', { type: 'button', className: 'msc-button', onClick, ...extra }, label)
    }

    function btnPrimary(label, onClick, extra = {}) {
      return h('button', { type: 'button', className: 'msc-button msc-button-primary', onClick, ...extra }, label)
    }

    /**
     * One entry card in the Agent-preset shape: fixed-size card with a title
     * band, a presentation body (name / id / description) and a bottom action
     * row. Selection never lives here — it goes to the open-set strip.
     */
    function entryCard({ key, name, id, desc, type, actions = [] }) {
      return h('li', { key, className: 'msc-entry' },
        h('div', { className: 'msc-entry-body' },
          // Two rows: the title owns the first line, the type/key labels the second,
          // so a long name is never squeezed out by its own metadata.
          h('div', { className: 'msc-entry-head' },
            h('div', { className: 'msc-entry-title-row' },
              h(Marquee, { text: name, className: 'msc-entry-name' }),
              id ? h('code', { className: 'msc-entry-id', title: id }, id) : null),
            type ? h('div', { className: 'msc-entry-tags' }, h('span', { className: 'msc-entry-type' }, type)) : null),
          desc ? h('p', { className: 'msc-entry-desc', title: desc }, desc) : null),
        actions.length > 0 ? h('div', { className: 'msc-entry-foot' }, ...actions) : null)
    }

    /** Type badge of one library record. */
    function typeLabel(record) {
      if (record.command === 'off-command-for-a-while') return t('typeOff')
      if (record.command === 'mesh-grant-no-credit') return t('typeUntrust')
      return t('typeResponse')
    }

    /** Presentation text: usage documentation for functional commands. */
    function descOf(record) {
      if (record.command === 'off-command-for-a-while') return t('usageOff')
      if (record.command === 'mesh-grant-no-credit') return t('usageUntrust')
      return record.text ?? ''
    }

    function entryList(entries, className) {
      return entries.length === 0
        ? h('div', { className: 'msc-empty' }, t('empty'))
        : h('ul', { className: className ? 'msc-cards ' + className : 'msc-cards' }, entries)
    }

    /** Client mirror of the host's 03 §2 validation; returns reason message keys. */
    function validateEntry({ title, text }) {
      const reasons = []
      const tt = (title ?? '').trim()
      const xx = (text ?? '').trim()
      if (tt === '') reasons.push('reasonTitleEmpty')
      else if (tt.length > 60) reasons.push('reasonTitleTooLong')
      if (xx === '') reasons.push('reasonTextEmpty')
      else if (xx.length > 2000) reasons.push('reasonTextTooLong')
      // eslint-disable-next-line no-control-regex -- control characters are what we refuse.
      if (/[\u0000-\u001f\u007f]/.test(xx)) reasons.push('reasonTextControl')
      return reasons
    }

    /**
     * An entry card in EDIT state: the same card shape, with the title band
     * replaced by a title input and the presentation body by a 3-line content
     * editor. Validation reasons render in red under the fields, inside the card.
     */
    function editableCard({ key, value, onChange, reasons, onCancel, onDraft, onCommit, commitLabel }) {
      return h('li', { key, className: 'msc-entry msc-entry-editing' },
        h('div', { className: 'msc-entry-body' },
          h('input', {
            className: 'msc-input', value: value.title ?? '', placeholder: t('titlePlaceholder'),
            onChange: e => onChange({ ...value, title: e.target.value }),
          }),
          h('textarea', {
            className: 'msc-input msc-textarea', value: value.text ?? '', placeholder: t('contentPlaceholder'),
            onChange: e => onChange({ ...value, text: e.target.value }),
          }),
          reasons.length > 0
            ? h('div', { className: 'msc-errors', role: 'alert' }, reasons.map(k => h('div', { key: k }, t(k))))
            : null),
        h('div', { className: 'msc-entry-foot' },
          btn(t('cancel'), onCancel, { key: 'cancel' }),
          btn(t('saveDraft'), onDraft, { key: 'draft' }),
          btnPrimary(commitLabel, onCommit, { key: 'commit' })))
    }

    /**
     * A labelled block of the page. It is deliberately NOT a card: cards are the
     * entries (commands / quick replies) inside it, so nothing nests a card in a
     * card. The heading row sits above the block's own content.
     */
    function section(title, purpose, children) {
      return h('section', { className: 'msc-section' },
        h('div', { className: 'msc-section-head' },
          h('span', { key: 'title', className: 'msc-section-title' }, title),
          purpose ? h('span', { key: 'purpose', className: 'msc-section-purpose' }, purpose) : null),
        children)
    }

    function row(label, children) {
      return h('div', { className: 'msc-row' },
        label ? h('span', { key: 'label', className: 'msc-label' }, label) : null,
        ...children)
    }

    function check(label, checked, onChange) {
      return h('label', { className: 'msc-check' },
        h('input', { key: 'control', type: 'checkbox', checked, onChange: e => onChange(e.target.checked) }),
        h('span', { key: 'label' }, label))
    }

    function textInput(value, onChange, placeholder) {
      return h('input', { className: 'msc-input', type: 'text', value, placeholder, onChange: e => onChange(e.target.value) })
    }

    /**
     * Single-line tab title. On hover it scrolls the overflow like a marquee;
     * the travel distance is measured so a title that fits never moves.
     */
    /**
     * One-line text that marquees when it does not fit. The travel distance is
     * measured on hover/focus, so a title that fits never moves. Used by the
     * session tab, the entry cards (editor + drafts) and the composer menu.
     */
    function Marquee({ text, className }) {
      const ref = React.useRef(null)
      const measure = () => {
        const el = ref.current
        if (!el) return
        const overflow = el.scrollWidth - el.clientWidth
        if (overflow > 1) {
          el.setAttribute('data-overflow', '')
          el.style.setProperty('--msc-marquee-travel', `${overflow}px`)
          el.style.setProperty('--msc-marquee-duration', `${Math.max(1.6, overflow / 30).toFixed(2)}s`)
        } else {
          el.removeAttribute('data-overflow')
        }
      }
      const reset = () => { ref.current?.removeAttribute('data-overflow') }
      return h('span', {
        ref,
        className: className ? 'msc-marquee ' + className : 'msc-marquee',
        title: text,
        tabIndex: -1,
        onMouseEnter: measure,
        onFocus: measure,
        onMouseLeave: reset,
        onBlur: reset,
      }, text)
    }
    const TabTitle = ({ text }) => h(Marquee, { text, className: 'msc-tab-text' })

    function qrNorm(raw, i) {
      return raw && typeof raw === 'object'
        ? { id: raw.id ?? ('qr_' + String(raw.title ?? i).slice(0, 6)), title: raw.title ?? '', content: raw.content ?? '' }
        : { id: 'qr_' + String(raw).slice(0, 6), title: String(raw).slice(0, 20), content: String(raw) }
    }

    // ---------------------------------------------------------------- confirm modal
    function EnableConfirm({ open, onCancel, onConfirm }) {
      return h(Modal, {
        open,
        tone: 'warning',
        title: t('confirmTitle'),
        closeLabel: t('confirmCancel'),
        onClose: onCancel,
        footer: h(React.Fragment, null,
          btn(t('confirmCancel'), onCancel),
          btnPrimary(t('confirmOk'), onConfirm)),
      }, h('p', { className: 'msc-modal-body' }, t('confirmBody')))
    }

    // ---------------------------------------------------------------- session editor
    function SessionEditor({ sessionId, sessionTitle, library: libraryProp, onDone, onUnbind }) {
      const [lib, setLib] = React.useState(libraryProp ?? null)
      const [binding, setBinding] = React.useState(null)
      const [sessionDrafts, setSessionDrafts] = React.useState([])
      const [qrEdit, setQrEdit] = React.useState(null)
      const [qrReasons, setQrReasons] = React.useState([])
      const [pickDraft, setPickDraft] = React.useState(false)
      const restored = React.useRef(false)
      // Snapshot of the values the edit started from: a draft is written only
      // when the current values actually differ from it.
      const qrBase = React.useRef({ title: '', text: '' })
      const qrDirty = React.useRef(false)
      const reload = React.useCallback(async () => {
        const [b, d] = await Promise.all([api('/binding', { sessionId }), api('/drafts/session', { sessionId })])
        setBinding(b ?? null)
        setSessionDrafts(d ?? [])
      }, [sessionId])
      React.useEffect(() => { reload() }, [reload])
      React.useEffect(() => { if (!lib) api('/library').then(setLib).catch(() => {}) }, [lib])
      const cmds = (lib ?? []).filter(r => r.hasTextOutput && !r.deleted && r.command === 'response')
      const quickReplies = [...(binding?.quickReplies ?? []).map(qrNorm)].reverse()
      // Enable state used by the default-selection follow: an untouched binding
      // follows the global switch.
      const enabledEff = binding ? (binding.sessionEnabledEffective ?? binding.sessionEnabled === true) : false
      const universe = [...new Set([...cmds.map(r => r.id), ...quickReplies.map(q => q.id)])]
      const selected = new Set((binding?.sessionSelected ?? []).filter(id => universe.includes(id)))
      const qrKey = qrEdit ? (qrEdit.id ? 'qr:' + qrEdit.id : 'new:qr:' + sessionId) : null
      // Switching tabs (or closing this one) unmounts the editor: an open edit is
      // resolved immediately as a draft, never left half-rendered in the background.
      const editRef = React.useRef(null)
      editRef.current = { edit: qrEdit, base: qrBase.current, key: qrKey }
      React.useEffect(() => () => {
        const snap = editRef.current
        if (!snap?.edit || !snap.key) return
        const changed = (snap.edit.title ?? '') !== snap.base.title || (snap.edit.text ?? '') !== snap.base.text
        if (!changed) return
        // Resolved on the way out: settled, so the card renders as a card again.
        void api('/draft/save', {
          key: snap.key, kind: 'quick-reply', sourceId: snap.edit.id ?? null, sourceSessionId: sessionId,
          boundSessionId: sessionId, settled: true, title: snap.edit.title ?? '', text: snap.edit.text ?? '',
        }).catch(() => {})
      }, [])
      const drafts = (sessionDrafts ?? []).filter(d => !d.deleted && (String(d.title ?? '').trim() !== '' || String(d.text ?? '').trim() !== ''))

      /** Enter the edit state, remembering the values the diff is measured against. */
      const beginQr = value => {
        qrBase.current = { title: value.title ?? '', text: value.text ?? '' }
        qrDirty.current = false
        setQrReasons([])
        setQrEdit(value)
      }

      /** Restore the edit state of a quick reply from its draft, once. */
      React.useEffect(() => {
        if (restored.current) return
        const qrDrafts = drafts.filter(d => d.kind === 'quick-reply')
        const open = qrDrafts.filter(d => d.settled === false)
        const draft = open.find(d => d.sourceId && (binding?.quickReplies ?? []).map(qrNorm).some(q => q.id === d.sourceId))
          ?? open.find(d => !d.sourceId)
        if (!draft) return
        restored.current = true
        beginQr({ id: draft.sourceId ?? null, title: draft.title ?? '', text: draft.text ?? '' })
      }, [drafts])

      /** Every edit overwrites the SAME draft: drafts are an edit-state backup. */
      React.useEffect(() => {
        if (!qrEdit || !qrKey) return
        const base = qrBase.current
        const changed = (qrEdit.title ?? '') !== base.title || (qrEdit.text ?? '') !== base.text
        if (!changed) {
          // Back to the initial state: no draft is kept for an unchanged edit.
          if (qrDirty.current) { qrDirty.current = false; void api('/draft/delete-key', { key: qrKey }) }
          return
        }
        const timer = setTimeout(() => {
          qrDirty.current = true
          void api('/draft/save', {
            key: qrKey, kind: 'quick-reply', sourceId: qrEdit.id ?? null, sourceSessionId: sessionId,
            boundSessionId: sessionId, settled: false, title: qrEdit.title ?? '', text: qrEdit.text ?? '',
          }).then(() => reload()).catch(() => {})
        }, 400)
        return () => clearTimeout(timer)
      }, [qrEdit, qrKey])

      if (!binding) {
        return h('div', null, h(StyleTag, null), h('p', { className: 'msc-hint' }, t('noBinding')))
      }

      const commitSelection = async (selIds, extra = {}) => {
        const next = [...new Set(selIds)].filter(id => universe.includes(id))
        const patch = { sessionId, sessionSelected: next, ...extra }
        if (next.length === 0) patch.sessionEnabled = false
        else if (universe.length > 0 && next.length === universe.length) patch.sessionEnabled = true
        await api('/binding/save', patch)
        reload(); onDone?.()
      }
      const toggleSession = (id, checked) => {
        const next = new Set(selected)
        if (checked) next.add(id); else next.delete(id)
        return commitSelection([...next])
      }
      const toggleSessionSwitch = async () => {
        const want = !enabledEff
        if (want && selected.size === 0) return commitSelection(universe, { sessionEnabled: true })
        if (!want && universe.length > 0 && selected.size === universe.length) return commitSelection([], { sessionEnabled: false })
        await api('/binding/save', { sessionId, sessionEnabled: want })
        reload(); onDone?.()
      }

      const saveQuickReplies = async (nextQR, { addedId } = {}) => {
        const ids = nextQR.map(q => q.id)
        const nextSel = [...selected].filter(id => ids.includes(id))
        // A new entry follows the switch: enabled -> selected on creation.
        if (addedId && enabledEff) nextSel.push(addedId)
        const allIds = [...new Set([...cmds.map(r => r.id), ...ids])]
        const patch = { sessionId, quickReplies: nextQR, sessionSelected: nextSel }
        if (nextSel.length === 0) patch.sessionEnabled = false
        else if (allIds.length > 0 && nextSel.length === allIds.length) patch.sessionEnabled = true
        await api('/binding/save', patch)
        reload(); onDone?.()
      }

      const clearDraft = async key => { if (key) await api('/draft/delete-key', { key }) }
      // Same filter as the global editor: drafts whose title is not already a card
      // in this editor, so picking one cannot duplicate an existing entry.
      const qrTitles = new Set(quickReplies.map(q => q.title))
      const pickableQr = drafts.filter(d => d.kind === 'quick-reply' && !qrTitles.has(d.title))
      const pickQrFromDraft = async draft => {
        setPickDraft(false)
        await api('/draft/delete-key', { key: draft.key })
        beginQr({ id: draft.sourceId ?? null, title: draft.title ?? '', text: draft.text ?? '' })
        reload()
      }
      const commitQr = async () => {
        const reasons = validateEntry({ title: qrEdit.title, text: qrEdit.text })
        if (reasons.length > 0) { setQrReasons(reasons); return }
        setQrReasons([])
        const editingExisting = qrEdit.id != null
        const nextQR = editingExisting
          ? quickReplies.map(q => q.id === qrEdit.id ? { id: q.id, title: qrEdit.title.trim(), content: qrEdit.text.trim() } : q)
          : [...quickReplies, { id: 'qr_' + Math.random().toString(36).slice(2, 8), title: qrEdit.title.trim(), content: qrEdit.text.trim() }]
        const addedId = editingExisting ? undefined : nextQR[nextQR.length - 1].id
        await clearDraft(qrKey)
        setQrEdit(null)
        await saveQuickReplies(nextQR, { addedId })
      }
      const draftQr = async () => {
        if (!qrEdit) return
        await api('/draft/save', {
          key: qrKey, kind: 'quick-reply', sourceId: qrEdit.id ?? null, sourceSessionId: sessionId,
          boundSessionId: sessionId, settled: true, title: qrEdit.title ?? '', text: qrEdit.text ?? '',
        })
        setQrReasons([]); setQrEdit(null); reload(); onDone?.()
      }
      /** Cancelling drops the edit-state backup as well as the edit. */
      const cancelQr = async () => {
        await clearDraft(qrKey)
        setQrReasons([]); setQrEdit(null); reload(); onDone?.()
      }
      const removeQr = async id => { await saveQuickReplies(quickReplies.filter(q => q.id !== id)) }

      const heading = sessionTitle || sessionId
      return h(React.Fragment, null,
        h(StyleTag, null),
        h('div', { className: 'msc-grid' },
          section(t('cardEnable'), heading, h(React.Fragment, null,
            h('div', { className: 'msc-row' },
              h('button', {
                type: 'button', className: 'msc-button', onClick: () => { void toggleSessionSwitch() },
              }, enabledEff ? t('disabled') : t('sessionEnabled')),
              h(Tag, { key: 'tag', tone: enabledEff ? 'success' : 'outline' },
                enabledEff ? t('enabled') : t('disabled'))),
            h('p', { className: 'msc-hint' }, t('sessionEnableHint')))),
          section(t('sessionSelectCard'), `${selected.size}/${universe.length} ${t('selectedCount')}`, h(React.Fragment, null,
            h('div', { className: 'msc-subhead' }, t('sessionSelectCommands')),
            cmds.length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : h('div', { className: 'msc-list' },
                  cmds.map(r => h('span', { key: r.id }, check(r.title, selected.has(r.id), checked => { void toggleSession(r.id, checked) })))),
            h('div', { className: 'msc-rule' }),
            h('div', { className: 'msc-subhead' }, t('sessionSelectQuickReplies')),
            quickReplies.length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : h('div', { className: 'msc-list' },
                  quickReplies.map(q => h('span', { key: q.id }, check(q.title, selected.has(q.id), checked => { void toggleSession(q.id, checked) })))))),
          section(t('sessionQuickReplyEditor'), `${quickReplies.length}`, h(React.Fragment, null,
            h('div', { className: 'msc-editor-bar' },
              btn(t('addQuickReply'), () => beginQr({ id: null, title: '', text: '' }), { key: 'add-qr' }),
              h('div', { className: 'msc-pick' },
                btn(t('fromDraft'), () => setPickDraft(v => !v), { key: 'pick-qr-draft' }),
                pickDraft && h('div', { className: 'msc-pick-menu', role: 'menu' },
                  pickableQr.length === 0
                    ? h('div', { className: 'msc-pick-item' }, t('empty'))
                    : pickableQr.map(d => h('div', {
                        key: d.id, className: 'msc-pick-item', role: 'menuitem',
                        title: d.text, onClick: () => { void pickQrFromDraft(d) },
                      }, d.title || t('empty')))))),
            entryList([
              // Edit state always sits first; display cards are newest-first.
              qrEdit && (qrEdit.id == null || !quickReplies.some(q => q.id === qrEdit.id))
                ? editableCard({
                    key: 'new-qr', value: qrEdit, reasons: qrReasons,
                    onChange: setQrEdit, onCancel: () => { void cancelQr() },
                    onDraft: () => { void draftQr() }, onCommit: () => { void commitQr() },
                    commitLabel: t('create'),
                  })
                : null,
              ...quickReplies.map(q => qrEdit && qrEdit.id === q.id
                ? editableCard({
                    key: q.id, value: qrEdit, reasons: qrReasons,
                    onChange: setQrEdit, onCancel: () => { void cancelQr() },
                    onDraft: () => { void draftQr() }, onCommit: () => { void commitQr() },
                    commitLabel: t('saveChanges'),
                  })
                : entryCard({
                    key: q.id, name: q.title, id: q.id, desc: q.content, type: t('typeResponse'),
                    actions: [
                      btn(t('delete'), () => { void removeQr(q.id) }, { className: 'msc-button msc-button-danger' }),
                      btn(t('edit'), () => beginQr({ id: q.id, title: q.title, text: q.content })),
                    ],
                  })),
            ].filter(Boolean)))),
          section(t('draftsTitle2'), `${drafts.length}`, drafts.length === 0
            ? h('div', { className: 'msc-empty' }, t('empty'))
            : entryList(drafts.map(d => {
                const valid = validateEntry({ title: d.title, text: d.text }).length === 0
                return entryCard({
                  key: d.id, name: d.title || t('empty'), id: d.id, desc: d.text, type: t('draftSession'),
                  actions: [
                    btn(t('delete'), () => { void api('/draft/delete', { id: d.id }).then(() => { reload(); onDone?.() }) }, { className: 'msc-button msc-button-danger' }),
                    valid
                      ? btnPrimary(t('apply'), () => { void api('/draft/apply', { draftId: d.id }).then(() => { reload(); onDone?.() }) })
                      : btn(t('restoreEdit'), () => beginQr({ id: d.sourceId ?? null, title: d.title ?? '', text: d.text ?? '' })),
                  ],
                })
              }), 'msc-cards-2')),
          section(t('cardSession'), null, h(React.Fragment, null,
            btn(t('unbind'), () => { void api('/binding/delete', { sessionId }).then(() => { onUnbind?.() }) }, { className: 'msc-button msc-button-danger' }),
            h('p', { className: 'msc-hint' }, t('unbindHint'))))))
    }

    // ---------------------------------------------------------------- global panel
    function Panel({ onOpenTab, titleOf }) {
      const [snap, setSnap] = React.useState({ state: null, library: [], drafts: [], audit: [], bindings: [] })
      const [auditFilter, setAuditFilter] = React.useState('all')
      const [cmdEdit, setCmdEdit] = React.useState(null)
      const [cmdReasons, setCmdReasons] = React.useState([])
      const [confirming, setConfirming] = React.useState(false)
      const [pickDraft, setPickDraft] = React.useState(false)
      const restored = React.useRef(false)
      // Values the edit started from: an unchanged edit never writes a draft.
      const cmdBase = React.useRef({ title: '', text: '' })
      const cmdDirty = React.useRef(false)
      const refresh = React.useCallback(async () => {
        const [state, library, drafts, audit, bindings] = await Promise.allSettled([
          api('/state'), api('/library'), api('/drafts'), api('/audit'), api('/bindings'),
        ])
        const val = (r, fallback) => (r.status === 'fulfilled' ? r.value : fallback)
        const stateRes = val(state, null)
        setSnap(prev => ({
          state: stateRes ? (stateRes.state ?? stateRes) : prev.state,
          library: val(library, prev.library) ?? [],
          drafts: val(drafts, prev.drafts) ?? [],
          audit: val(audit, prev.audit) ?? [],
          bindings: val(bindings, prev.bindings) ?? [],
        }))
      }, [])
      React.useEffect(() => { refresh() }, [refresh])
      const state = snap.state ?? {}
      const enabled = state.enabled === true
      const libraryList = snap.library ?? []
      const textCommands = libraryList.filter(r => r.hasTextOutput && !r.deleted && r.command === 'response')
      const liveIds = new Set(textCommands.map(r => r.id))
      const selected = new Set((state.remoteSelected ?? []).filter(id => liveIds.has(id)))
      const drafts = (snap.drafts ?? []).filter(d => !d.deleted && (String(d.title ?? '').trim() !== '' || String(d.text ?? '').trim() !== ''))
      const cmdKey = cmdEdit ? (cmdEdit.id ? 'cmd:' + cmdEdit.id : 'new:command') : null
      // Tab switches unmount this panel: an open edit resolves as a draft at once
      // instead of staying in edit state off-screen.
      const editRef = React.useRef(null)
      editRef.current = { edit: cmdEdit, base: cmdBase.current, key: cmdKey }
      React.useEffect(() => () => {
        const snap = editRef.current
        if (!snap?.edit || !snap.key) return
        const changed = (snap.edit.title ?? '') !== snap.base.title || (snap.edit.text ?? '') !== snap.base.text
        if (!changed) return
        // Resolved on the way out: settled, so the card renders as a card again.
        void api('/draft/save', {
          key: snap.key, kind: 'command', sourceId: snap.edit.id ?? null, settled: true,
          title: snap.edit.title ?? '', text: snap.edit.text ?? '',
        }).catch(() => {})
      }, [])

      /** Enter the edit state, remembering the values the diff is measured against. */
      const beginCmd = value => {
        cmdBase.current = { title: value.title ?? '', text: value.text ?? '' }
        cmdDirty.current = false
        setCmdReasons([])
        setCmdEdit(value)
      }

      // An edit that was left unconfirmed comes back as an edit state.
      React.useEffect(() => {
        if (restored.current) return
        const cmdDrafts = drafts.filter(d => d.kind === 'command')
        // Prefer a draft that backs up a card we still have; otherwise the
        // unconfirmed new card.
        const open = cmdDrafts.filter(d => d.settled === false)
        const draft = open.find(d => d.sourceId && libraryList.some(r => r.id === d.sourceId))
          ?? open.find(d => !d.sourceId)
        if (!draft) return
        restored.current = true
        beginCmd({ id: draft.sourceId ?? null, title: draft.title ?? '', text: draft.text ?? '' })
      }, [drafts])

      // Every edit overwrites the same draft: the draft IS the edit state.
      React.useEffect(() => {
        if (!cmdEdit || !cmdKey) return
        const base = cmdBase.current
        const changed = (cmdEdit.title ?? '') !== base.title || (cmdEdit.text ?? '') !== base.text
        if (!changed) {
          if (cmdDirty.current) { cmdDirty.current = false; void api('/draft/delete-key', { key: cmdKey }) }
          return
        }
        const timer = setTimeout(() => {
          cmdDirty.current = true
          void api('/draft/save', {
            key: cmdKey, kind: 'command', sourceId: cmdEdit.id ?? null, settled: false,
            title: cmdEdit.title ?? '', text: cmdEdit.text ?? '',
          }).then(() => refresh()).catch(() => {})
        }, 400)
        return () => clearTimeout(timer)
      }, [cmdEdit, cmdKey])

      const auditFilters = ['all', 'ok', 'denied', 'error']
      const setEnabled = async want => {
        setSnap(prev => ({ ...prev, state: { ...(prev.state ?? {}), enabled: want } }))
        try { await api('/enable', { enabled: want }) } catch { /* converge via refresh */ }
        refresh()
      }
      const toggleCommand = async (id, checked) => {
        const next = new Set(selected)
        if (checked) next.add(id); else next.delete(id)
        const ids = [...next]
        setSnap(prev => ({ ...prev, state: { ...(prev.state ?? {}), remoteSelected: ids } }))
        try { await api('/remote-selected', { ids }) } catch { /* converge via refresh */ }
        refresh()
      }
      const clearDraft = async key => { if (key) await api('/draft/delete-key', { key }) }
      const commitCommand = async () => {
        const reasons = validateEntry({ title: cmdEdit.title, text: cmdEdit.text })
        if (reasons.length > 0) { setCmdReasons(reasons); return }
        setCmdReasons([])
        const res = await api('/library/save', cmdEdit.id
          ? { id: cmdEdit.id, title: cmdEdit.title.trim(), text: cmdEdit.text.trim() }
          : { title: cmdEdit.title.trim(), text: cmdEdit.text.trim(), command: 'response', hasTextOutput: true })
        if (res?.error) {
          setCmdReasons((res.reasons ?? []).length > 0 ? res.reasons.map(r => 'reason' + r[0].toUpperCase() + r.slice(1).replace(/-(\w)/g, (_, c) => c.toUpperCase())) : ['reasonTitleEmpty'])
          return
        }
        await clearDraft(cmdKey)
        setCmdEdit(null); refresh()
      }
      const draftCommand = async () => {
        if (!cmdEdit) return
        await api('/draft/save', { key: cmdKey, kind: 'command', sourceId: cmdEdit.id ?? null, settled: true, title: cmdEdit.title ?? '', text: cmdEdit.text ?? '' })
        setCmdReasons([]); setCmdEdit(null); refresh()
      }
      /** Cancelling drops the draft too, unlike confirming which keeps the card. */
      const cancelCommand = async () => {
        await clearDraft(cmdKey)
        setCmdReasons([]); setCmdEdit(null); refresh()
      }
      const pickFromDraft = async draft => {
        setPickDraft(false)
        await api('/draft/delete-key', { key: draft.key })
        beginCmd({ id: draft.sourceId ?? null, title: draft.title ?? '', text: draft.text ?? '' })
        refresh()
      }
      const draftTitles = new Set(libraryList.map(r => r.title))
      const pickable = drafts.filter(d => d.kind === 'command' && !draftTitles.has(d.title))
      // The editing area only holds editable text commands; functional commands
      // (off-command / untrust) are fixed labels and get their own doc area.
      const editableCards = libraryList.filter(r => r.command === 'response')
      const functionalCards = libraryList.filter(r => r.command !== 'response')
      const visibleCards = [...editableCards].reverse()

      return h(React.Fragment, null,
        h(StyleTag, null),
        h('div', { className: 'msc-page' },
          h('div', { className: 'msc-grid' },
            section(t('cardEnable'), null, h(React.Fragment, null,
              h('div', { className: 'msc-row' },
                h('button', {
                  type: 'button', className: 'msc-button',
                  onClick: () => { if (enabled) void setEnabled(false); else setConfirming(true) },
                }, enabled ? t('disabled') : t('enable')),
                h(Tag, { key: 'tag', tone: enabled ? 'success' : 'outline' }, enabled ? t('enabled') : t('disabled'))),
              h('p', { className: 'msc-hint' }, t('enableHint')))),
            section(t('cardOpenSet'), `${selected.size}/${textCommands.length} ${t('selectedCount')}`,
              textCommands.length === 0
                ? h('div', { className: 'msc-empty' }, t('empty'))
                : h('div', { className: 'msc-list' },
                    textCommands.map(r => h('span', { key: r.id }, check(r.title, selected.has(r.id), checked => { void toggleCommand(r.id, checked) }))))),
            section(t('cardLibraryEditor'), `${editableCards.length}`, h(React.Fragment, null,
              // The add row sits directly under the section title.
              h('div', { className: 'msc-editor-bar' },
                btn(t('addCommand'), () => beginCmd({ id: null, title: '', text: '' }), { key: 'add-cmd' }),
                h('div', { className: 'msc-pick' },
                  btn(t('fromDraft'), () => setPickDraft(v => !v), { key: 'pick-draft' }),
                  pickDraft && h('div', { className: 'msc-pick-menu', role: 'menu' },
                    pickable.length === 0
                      ? h('div', { className: 'msc-pick-item' }, t('empty'))
                      : pickable.map(d => h('div', {
                          key: d.id, className: 'msc-pick-item', role: 'menuitem',
                          title: d.text, onClick: () => { void pickFromDraft(d) },
                        }, d.title || t('empty')))))),
              entryList([
                cmdEdit && (cmdEdit.id == null || !libraryList.some(r => r.id === cmdEdit.id))
                  ? editableCard({
                      key: 'new-cmd', value: cmdEdit, reasons: cmdReasons,
                      onChange: setCmdEdit, onCancel: () => { void cancelCommand() },
                      onDraft: () => { void draftCommand() }, onCommit: () => { void commitCommand() },
                      commitLabel: t('create'),
                    })
                  : null,
                ...visibleCards.map(r => {
                  const functional = r.command !== 'response'
                  if (cmdEdit && cmdEdit.id === r.id) {
                    return editableCard({
                      key: r.id, value: cmdEdit, reasons: cmdReasons,
                      onChange: setCmdEdit, onCancel: () => { void cancelCommand() },
                      onDraft: () => { void draftCommand() }, onCommit: () => { void commitCommand() },
                      commitLabel: t('saveChanges'),
                    })
                  }
                  return entryCard({
                    key: r.id, name: r.title, id: r.id, desc: descOf(r), type: typeLabel(r),
                    // Functional commands are documentation only: no edit, no draft.
                    actions: functional
                      ? []
                      : [
                          r.seed || r.locked
                            ? null
                            : btn(t('delete'), () => { void api('/library/delete', { id: r.id }).then(refresh) }, { className: 'msc-button msc-button-danger' }),
                          btn(t('edit'), () => beginCmd({ id: r.id, title: r.title, text: r.text })),
                        ].filter(Boolean),
                  })
                }),
              ].filter(Boolean)))),
            section(t('cardFunctionalDocs'), `${functionalCards.length}`, functionalCards.length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : entryList(functionalCards.map(r => entryCard({
                  key: r.id, name: r.title, id: r.id, desc: descOf(r), type: typeLabel(r),
                  // Fixed documentation labels: no edit, no delete, no draft.
                  actions: [],
                })))),
            section(t('draftsTitle2'), `${drafts.length}`, drafts.length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : entryList(drafts.map(d => {
                  const valid = validateEntry({ title: d.title, text: d.text }).length === 0
                  // A quick-reply draft only applies into a bound session; a command
                  // draft applies to the library.
                  const applicable = valid && (d.kind === 'command' || d.boundSessionId != null)
                  const source = d.boundSessionId ? t('draftSession') : (d.sourceSessionId ? t('draftFrom') : t('draftGlobal'))
                  return entryCard({
                    key: d.id, name: d.title || t('empty'), id: d.id, desc: d.text, type: source,
                    actions: [
                      btn(t('delete'), () => { void api('/draft/delete', { id: d.id }).then(refresh) }, { className: 'msc-button msc-button-danger' }),
                      applicable
                        ? btnPrimary(t('apply'), () => { void api('/draft/apply', { draftId: d.id }).then(refresh) })
                        : btn(t('restoreEdit'), () => {
                            if (d.kind === 'command') beginCmd({ id: d.sourceId ?? null, title: d.title ?? '', text: d.text ?? '' })
                            else if (d.boundSessionId && onOpenTab) onOpenTab(d.boundSessionId)
                          }),
                    ],
                  })
                }), 'msc-cards-2')),
            section(t('cardBindings'), `${(snap.bindings ?? []).length}`, (snap.bindings ?? []).length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : h('div', { className: 'msc-list msc-list-wrap' },
                  (snap.bindings ?? []).map(b => h('div', { key: b.sessionId, className: 'msc-item msc-item-chip' },
                    h('span', { key: 'title', className: 'msc-item-title' }, titleOf ? titleOf(b.sessionId) : b.sessionId),
                    h(Tag, { key: 'tag', tone: b.sessionEnabled === true ? 'success' : 'outline' }, b.sessionEnabled === true ? t('enabled') : t('disabled')),
                    h('span', { key: 'open-set', className: 'msc-item-text', title: b.sessionId }, `${t('sessionOpenSet')}: ${(b.sessionSelected ?? []).length}`),
                    onOpenTab ? btn(t('openTab'), () => onOpenTab(b.sessionId)) : null)))),
            section(t('cardPolicy'), null, h(React.Fragment, null,
              ...[
                ['perPeerDailyCap', 'policyPerPeerDailyCap'],
                ['perCommandPerPeerCap', 'policyPerCommandPerPeerCap'],
                ['offCommandCapCount', 'policyOffCommandCapCount'],
                ['offCommandCapWindowMs', 'policyOffCommandCapWindowMs'],
                ['messageIdTtlMs', 'policyMessageIdTtlMs'],
              ].map(([key, label]) => row(label, [
                h('input', {
                  key, className: 'msc-input', type: 'number',
                  defaultValue: (state.policy ?? {})[key],
                  onBlur: async e => { await api('/policy/save', { [key]: Number(e.target.value) }); refresh() },
                }),
              ])),
              row('policyAllowDevices', [
                h('input', {
                  key: 'allowDevices', className: 'msc-input', type: 'text',
                  defaultValue: (state.policy ?? {}).allowDevices == null ? '' : (state.policy.allowDevices).join(','),
                  onBlur: async e => {
                    const v = e.target.value.trim()
                    await api('/policy/save', { allowDevices: v ? v.split(',').map(s => s.trim()) : null }); refresh()
                  },
                }),
              ]))),
            section(t('cardAudit'), `${(snap.audit ?? []).length}`, h(React.Fragment, null,
              row(null, auditFilters.map(f => h('button', {
                key: f, type: 'button', className: 'msc-button', onClick: () => setAuditFilter(f),
                style: { fontWeight: auditFilter === f ? 700 : 400 },
              }, f === 'all' ? t('filterAll') : f))),
              h('table', { className: 'msc-audit' },
                h('thead', null, h('tr', null,
                  ...[t('auditTime'), t('auditOutcome'), t('auditCode'), t('auditGate'), t('auditOp')].map(x => h('th', { key: x }, x)))),
                h('tbody', null, (snap.audit ?? []).slice(-20)
                  .filter(r => auditFilter === 'all' || r.outcome === auditFilter)
                  .map((r, i) => h('tr', { key: i },
                    h('td', null, String(r.at ?? '').slice(11, 19)),
                    h('td', null, r.outcome ?? ''),
                    h('td', null, r.code ?? ''),
                    h('td', null, r.gate ?? ''),
                    h('td', null, r.op ?? ''))))))))),
        h(EnableConfirm, {
          open: confirming,
          onCancel: () => { setConfirming(false); refresh() },
          onConfirm: () => { setConfirming(false); void setEnabled(true) },
        }))
    }

    // ---------------------------------------------------------------- settings tabs
    const shortId = sid => (sid.length > 14 ? sid.slice(0, 8) + '…' : sid)
    function SettingsTabs(props) {
      const [tabs, setTabs] = React.useState([])
      const [active, setActive] = React.useState('global')
      const [version, setVersion] = React.useState(null)
      // Session titles come from the shell's session list (standard slot prop).
      const useSessions = props?.useSessions
      const byId = typeof useSessions === 'function' ? useSessions(s => s.byId) : undefined
      const titleOf = sid => byId?.[sid]?.displayTitle || shortId(sid)
      React.useEffect(() => {
        if (pendingSessionTab) {
          setTabs(t => (t.includes(pendingSessionTab) ? t : [...t, pendingSessionTab]))
          setActive(pendingSessionTab)
          pendingSessionTab = null
        }
        let cancelled = false
        api('/bindings').then(list => {
          if (cancelled) return
          setTabs(prev => {
            const merged = [...prev]
            for (const b of (list ?? [])) if (!merged.includes(b.sessionId)) merged.push(b.sessionId)
            return merged
          })
        }).catch(() => {})
        return () => { cancelled = true }
      }, [])
      React.useEffect(() => {
        let alive = true
        const load = () => api('/state').then(res => {
          const v = typeof res?.version === 'string' ? res.version : (typeof res?.state?.version === 'string' ? res.state.version : null)
          if (alive && v) setVersion(v)
        }).catch(() => {})
        void load()
        return () => { alive = false }
      }, [])
      const openTab = sid => { setTabs(t => (t.includes(sid) ? t : [...t, sid])); setActive(sid) }
      const closeTab = sid => { setTabs(t => t.filter(x => x !== sid)); setActive(a => (a === sid ? 'global' : a)) }
      const items = [{ value: 'global', label: t('tabGlobal'), id: 'msc-tab-global', panelId: 'msc-panel-global' }]
        .concat(tabs.map(sid => ({
          value: sid,
          // The tab label is itself a button (SegmentedTabs Pill), so the close
          // affordance is a role=button span: a nested <button> is invalid HTML.
          label: h('span', { className: 'msc-tab-label', title: sid },
            h(TabTitle, { text: titleOf(sid) }),
            h('span', {
              role: 'button', tabIndex: 0, className: 'msc-tab-close', title: t('closeTab'),
              onClick: e => { e.stopPropagation(); closeTab(sid) },
              onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); closeTab(sid) } },
            }, '×')),
          id: 'msc-tab-' + sid,
          panelId: 'msc-panel-' + sid,
        })))
      return h(React.Fragment, null,
        h(StyleTag, null),
        h('div', { className: 'msc-page' },
          h('h2', { className: 'msc-title' },
            t('title'),
            version ? h('span', { className: 'msc-title-version', title: version }, `v${version}`) : null),
          h('div', { className: 'msc-tabs' },
            h(SegmentedTabs, { items, value: active, onChange: v => setActive(v), label: t('tabSessions') })),
          active === 'global'
            ? h('div', { id: 'msc-panel-global', role: 'tabpanel' }, h(Panel, { onOpenTab: openTab, titleOf }))
            : h('div', { id: 'msc-panel-' + active, role: 'tabpanel' },
                h(SessionEditor, {
                  sessionId: active,
                  sessionTitle: titleOf(active),
                  onDone: () => {},
                  onUnbind: () => closeTab(active),
                }))))
    }

    // ---------------------------------------------------------------- composer dock
    function QuickRepliesDock(props) {
      // Guarded: any missing API renders nothing rather than breaking the composer.
      try {
        const sessionId = props?.sessionId ?? props?.session?.id ?? props?.binding?.sessionId ?? null
        const [open, setOpen] = React.useState(false)
        const [subOpen, setSubOpen] = React.useState(false)
        const [items, setItems] = React.useState([])
        // Second level opens once the first level hits this many rows.
        const MENU_LIMIT = 8
        const ref = React.useRef(null)
        // Reload on EVERY open: an edited command must take effect immediately,
        // not after the composer remounts. `open` is a dependency for that reason.
        React.useEffect(() => {
          if (!sessionId || !open) return
          let cancelled = false
          Promise.all([api('/library'), api('/binding', { sessionId }).catch(() => null)])
            .then(([lib, binding]) => {
              if (cancelled) return
              // Session-private quick replies come FIRST, then global text
              // commands (functional labels are not quick replies).
              const qrs = (binding?.quickReplies ?? []).map(qrNorm)
                .map((q, i) => ({ id: 'qr' + i, scope: 'session', text: q.content, title: q.title }))
              const cmds = (lib ?? [])
                .filter(r => r.hasTextOutput && !r.deleted && r.command === 'response')
                .map(r => ({ id: r.id, scope: 'global', text: r.text, title: r.title }))
              setItems([...qrs, ...cmds])
            })
            .catch(() => {})
          return () => { cancelled = true }
        }, [sessionId, open])
        // Acceptance: clicking blank area / Escape must dismiss the popup menu.
        React.useEffect(() => {
          if (!open) return
          // One outside click closes the first level AND its second level.
          const onDown = e => { if (ref.current && !ref.current.contains(e.target)) { setOpen(false); setSubOpen(false) } }
          const onKey = e => { if (e.key === 'Escape') { setOpen(false); setSubOpen(false) } }
          document.addEventListener('mousedown', onDown)
          document.addEventListener('keydown', onKey)
          return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
        }, [open])
        if (!sessionId) return null
        const fill = async text => {
          // Local select = fill only, never auto-send (rev5).
          const actions = props?.inputActions
          try {
            if (actions?.insertText && actions.insertText(text, actions.captureInsertion?.())) return
            if (actions?.setDraft) { actions.setDraft(text); return }
          } catch { /* fall through */ }
          try {
            const binding = props?.binding ?? props?.session ?? (CTX?.sessions?.binding?.(props?.sessionId))
            const source = CTX?.uiSession?.adapter?.bindingSource?.(binding)
            const alt = source?.getSnapshot?.()?.props?.inputActions
            if (alt?.setDraft) { alt.setDraft(text); return }
          } catch { /* fall through */ }
          try { await navigator.clipboard?.writeText(text) } catch { /* ignore */ }
        }
        // Session-bind entry: ensures a binding for THIS session so a closable
        // session tab appears in Settings (bindings are created from the
        // session, never typed manually — 01 §会话级编辑).
        const openBind = async () => {
          try { await api('/binding/ensure', { sessionId }) } catch { /* ignore */ }
          pendingSessionTab = sessionId
          setOpen(false)
        }
        // First level is capped; the overflow moves into a hover-opened submenu.
        const capped = items.length > MENU_LIMIT
        const visible = capped ? items.slice(0, MENU_LIMIT - 1) : items
        const overflow = capped ? items.slice(MENU_LIMIT - 1) : []
        const row = it => h('div', {
          key: it.id,
          className: 'msc-dock-item',
          role: 'menuitem',
          title: `[${it.scope === 'session' ? t('draftSession') : t('draftGlobal')}] ${it.text ?? it.title}`,
          onClick: () => { fill(it.text ?? it.title); setOpen(false); setSubOpen(false) },
        }, h(Marquee, { text: it.title ?? '' }))
        return h(React.Fragment, null,
          h(StyleTag, null),
          h('div', { ref, className: 'msc-dock' },
            btn('⚡', () => { setOpen(o => !o); setSubOpen(false) }, { title: t('dockTitle') }),
            open && h('div', { className: 'msc-dock-menu', role: 'menu' },
              items.length === 0
                ? h('div', { className: 'msc-dock-item' }, t('empty'))
                : visible.map(row),
              overflow.length > 0
                ? h('div', {
                    className: 'msc-dock-item msc-dock-more',
                    role: 'menuitem',
                    'aria-haspopup': 'menu',
                    'aria-expanded': subOpen,
                    onMouseEnter: () => setSubOpen(true),
                    onClick: () => setSubOpen(v => !v),
                  }, t('more'))
                : null,
              subOpen && overflow.length > 0
                ? h('div', { className: 'msc-dock-submenu', role: 'menu' }, overflow.map(row))
                : null,
              h('div', { className: 'msc-dock-sep' }),
              h('div', { className: 'msc-dock-item', role: 'menuitem', onClick: openBind }, '⚙ ' + t('dockBind')))))
      } catch { return null }
    }

    return {
      name: 'dsh-mesh-safe-command',
      inject: ['slots', 'commandUi', 'locale'],
      apply(ctx) {
        CTX = ctx
        for (const [locale, dict] of Object.entries(TEXT)) {
          ctx.effect(() => ctx.locale?.register?.(NS, locale, dict), `mesh-safe-command: ${locale} dictionary`)
        }
        ctx.inject(['slots'], scope => {
          scope.effect(() => scope.slots.inject('settings.section', () => scope.slots.register({
            name: 'settings.section',
            id: 'mesh-safe-command',
            order: 30,
            locale: NS,
            label: () => t('title'),
          }, SettingsTabs)), 'mesh-safe-command: settings section')
          scope.effect(() => scope.slots.inject('conversation.composer.dock', () => scope.slots.register({
            name: 'conversation.composer.dock',
            id: 'mesh-safe-command-quick-replies',
            order: 50,
            locale: NS,
            label: () => t('dockTitle'),
          }, QuickRepliesDock)), 'mesh-safe-command: composer quick replies')
        })
        // Slash discoverability for functional commands (A3/rev19): the row
        // surfaces intent; actual param-bearing execution goes through the
        // agent tool, so the slash action is a no-op hint for functional kinds.
        ctx.inject(['commandUi'], scope => {
          scope.effect(() => {
            for (const [name, label] of [['msc-off', '禁用本会话远端调用'], ['msc-untrust', '断开设备信任链']]) {
              scope.commandUi.register({
                name, label: () => label, description: () => '功能性指令：由 agent 带参调用（mesh_safe_command_*）',
                available: () => true,
                ui: { kind: 'action', run: () => {} },
              })
            }
          }, 'mesh-safe-command: slash discoverability')
        })
      },
    }
  },
})
