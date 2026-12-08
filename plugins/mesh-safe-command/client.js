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
        disabled: '未启用',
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
      .msc-tab-label { display: inline-flex; gap: 4px; align-items: center; }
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
      .msc-entry-head { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
      .msc-entry-name { flex: 1; min-width: 0; font-size: 15px; font-weight: 600; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .msc-entry-id { flex-shrink: 0; max-width: 35%; font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px; line-height: 21px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      /* Presentation body: exactly 3 lines tall whatever the text length, so a
         short entry still occupies its 3 lines and every card in a row lines up.
         Longer text is clamped at 3 lines; the full text stays on hover. */
      .msc-entry-desc { margin: 0; height: calc(3 * 1.55 * 13px); min-height: calc(3 * 1.55 * 13px); font-size: 13px; line-height: 1.55; color: var(--dsw-alias-label-secondary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
      .msc-entry-foot { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 6px; padding: 6px 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
      .msc-entry-foot .msc-button { font-size: 12px; padding: 2px 8px; }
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
      .msc-dock-item { padding: 4px 8px; cursor: pointer; border-radius: 6px; font-size: 12px; }
      .msc-dock-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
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
    function entryCard({ key, name, id, desc, actions }) {
      return h('li', { key, className: 'msc-entry' },
        h('div', { className: 'msc-entry-body' },
          h('div', { className: 'msc-entry-head' },
            h('span', { className: 'msc-entry-name', title: name }, name),
            id ? h('code', { className: 'msc-entry-id', title: id }, id) : null),
          desc ? h('p', { className: 'msc-entry-desc', title: desc }, desc) : null),
        h('div', { className: 'msc-entry-foot' }, actions))
    }

    function entryList(entries) {
      return entries.length === 0
        ? h('div', { className: 'msc-empty' }, t('empty'))
        : h('ul', { className: 'msc-cards' }, entries)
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
    function SessionEditor({ sessionId, library: libraryProp, onDone }) {
      const [lib, setLib] = React.useState(libraryProp ?? null)
      const [binding, setBinding] = React.useState(null)
      const [sessionDrafts, setSessionDrafts] = React.useState([])
      const [qrEdit, setQrEdit] = React.useState(null)
      const [newQrTitle, setNewQrTitle] = React.useState('')
      const [newQrContent, setNewQrContent] = React.useState('')
      const reload = React.useCallback(async () => {
        const [b, d] = await Promise.all([api('/binding', { sessionId }), api('/drafts/session', { sessionId })])
        setBinding(b ?? null)
        setSessionDrafts(d ?? [])
      }, [sessionId])
      React.useEffect(() => { reload() }, [reload])
      React.useEffect(() => { if (!lib) api('/library').then(setLib).catch(() => {}) }, [lib])
      if (!binding) {
        return h('div', null, h(StyleTag, null),
          h('p', { className: 'msc-hint' }, t('noBinding')))
      }
      const selected = new Set(binding.sessionSelected ?? [])
      const cmds = (lib ?? []).filter(r => r.hasTextOutput && !r.deleted)
      const quickReplies = (binding.quickReplies ?? []).map(qrNorm)
      // Session universe = global text commands + this session's quick replies.
      // Both groups live in one card and share the switch's follow rules.
      const universe = [...new Set([...cmds.map(r => r.id), ...quickReplies.map(q => q.id)])]
      const saveSelection = async next => {
        await api('/binding/save', { sessionId, sessionSelected: [...next] }); reload(); onDone?.()
      }
      /**
       * One checkbox change, with the four switch <-> selection follow rules
       * (04 §3.3.1) applied atomically in the same request:
       *  1. the last unselected entry gets selected -> session switch ON;
       *  2. the last selected entry gets cleared     -> session switch OFF;
       *  3. switch ON  while nothing is selected     -> every entry selected;
       *  4. switch OFF while everything is selected  -> every entry cleared.
       * Rules 1/2 fire on each checkbox toggle, 3/4 on the switch itself.
       */
      const toggleSession = async (id, checked) => {
        const next = new Set(selected)
        if (checked) next.add(id); else next.delete(id)
        const total = universe.length
        let sessionEnabled
        if (total > 0 && next.size === total) sessionEnabled = true   // rule 1
        else if (next.size === 0) sessionEnabled = false              // rule 2
        await api('/binding/save', { sessionId, sessionSelected: [...next], sessionEnabled })
        reload(); onDone?.()
      }
      const toggleSessionSwitch = async () => {
        const want = binding.sessionEnabled !== true
        const patch = { sessionEnabled: want }
        if (want && selected.size === 0) patch.sessionSelected = universe      // rule 3
        if (!want && universe.length > 0 && selected.size === universe.length) patch.sessionSelected = []  // rule 4
        await api('/binding/save', { sessionId, ...patch })
        reload(); onDone?.()
      }
      return h(React.Fragment, null,
        h(StyleTag, null),
        h('div', { className: 'msc-grid' },
          section(t('cardEnable'), sessionId, h(React.Fragment, null,
            h('div', { className: 'msc-row' },
              h('button', {
                type: 'button',
                className: 'msc-button',
                onClick: () => { void toggleSessionSwitch() },
              }, binding.sessionEnabled === true ? t('disabled') : t('sessionEnabled')),
              h(Tag, { key: 'tag', tone: binding.sessionEnabled === true ? 'success' : 'outline' },
                binding.sessionEnabled === true ? t('enabled') : t('disabled'))),
            h('p', { className: 'msc-hint' }, t('sessionEnableHint')))),
          /* One card holds both selection groups (commands + quick replies),
             split by a title and a hairline rule. Every checkbox here takes part
             in the session switch's four follow rules below. */
          section(t('sessionSelectCard'), `${selected.size}/${universe.length} ${t('selectedCount')}`, h(React.Fragment, null,
            h('div', { className: 'msc-subhead' }, t('sessionSelectCommands')),
            cmds.length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : h('div', { className: 'msc-list' },
                  cmds.map(r => h('span', { key: r.id }, check(r.title, selected.has(r.id), checked => {
                    void toggleSession(r.id, checked)
                  })))),
            h('div', { className: 'msc-rule' }),
            h('div', { className: 'msc-subhead' }, t('sessionSelectQuickReplies')),
            quickReplies.length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : h('div', { className: 'msc-list' },
                  quickReplies.map(q => h('span', { key: q.id }, check(q.title, selected.has(q.id), checked => {
                    void toggleSession(q.id, checked)
                  }))))),
          section(t('sessionQuickReplyEditor'), null, h(React.Fragment, null,
            entryList(quickReplies.map((q, i) => qrEdit && qrEdit.index === i
              ? entryCard({
                  key: q.id, name: qrEdit.title || q.title, id: q.id, desc: qrEdit.content || q.content,
                  actions: [
                    btn(t('cancel'), () => setQrEdit(null)),
                    btnPrimary(t('save'), async () => {
                      const next = quickReplies.map((x, j) => j === i ? { id: x.id, title: qrEdit.title, content: qrEdit.content } : x)
                      await api('/binding/save', { sessionId, quickReplies: next }); setQrEdit(null); reload(); onDone?.()
                    }),
                  ],
                })
              : entryCard({
                  key: q.id, name: q.title, id: q.id, desc: q.content,
                  actions: [
                    btn(t('delete'), async () => {
                      const next = quickReplies.filter((_, j) => j !== i)
                      await api('/binding/save', { sessionId, quickReplies: next }); reload(); onDone?.()
                    }, { className: 'msc-button msc-button-danger' }),
                    btn(t('edit'), () => setQrEdit({ index: i, title: q.title, content: q.content })),
                  ],
                }))),
            row(null, [
              h('span', { key: 'qr-title' }, textInput(newQrTitle, setNewQrTitle, t('titlePlaceholder'))),
              h('span', { key: 'qr-content' }, textInput(newQrContent, setNewQrContent, t('contentPlaceholder'))),
              btn(t('add'), async () => {
                if (!newQrContent.trim()) return
                const title = newQrTitle.trim() || newQrContent.trim().slice(0, 20)
                const id = 'qr_' + Math.random().toString(36).slice(2, 8)
                await api('/binding/save', { sessionId, quickReplies: [...quickReplies, { id, title, content: newQrContent.trim() }] })
                setNewQrTitle(''); setNewQrContent(''); reload(); onDone?.()
              }),
            ]))),
          section(t('sessionDrafts'), null,
            sessionDrafts.filter(d => !d.deleted).length === 0
              ? h('div', { className: 'msc-empty' }, t('empty'))
              : h('div', { className: 'msc-list msc-list-wrap' },
                  sessionDrafts.filter(d => !d.deleted).map(d => h('div', { key: d.id, className: 'msc-item msc-item-chip' },
                    h('span', { key: 'title', className: 'msc-item-title' }, d.title),
                    btn(t('apply'), async () => { await api('/draft/apply', { draftId: d.id }); reload(); onDone?.() }))))),
          section(t('cardSession'), null,
            btn(t('unbind'), async () => { await api('/binding/delete', { sessionId }); onDone?.() }, { className: 'msc-button msc-button-danger' })))))
    }

    // ---------------------------------------------------------------- global panel
    function Panel({ onOpenTab, version }) {
      const [snap, setSnap] = React.useState({ state: null, library: [], drafts: [], audit: [], bindings: [] })
      const [openEditor, setOpenEditor] = React.useState(null)
      const [auditFilter, setAuditFilter] = React.useState('all')
      const [cmdForm, setCmdForm] = React.useState(null)
      const [confirming, setConfirming] = React.useState(false)
      const refresh = React.useCallback(async () => {
        // allSettled: one failing sub-fetch must not block the re-render.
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
      const selected = new Set(state.remoteSelected ?? [])
      const enabled = state.enabled === true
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
      const textCommands = (snap.library ?? []).filter(r => r.hasTextOutput && !r.deleted)
      const auditFilters = ['all', 'ok', 'denied', 'error']
      return h(React.Fragment, null,
        h(StyleTag, null),
        h('div', { className: 'msc-page' },
          h('div', { className: 'msc-grid' },
            section(t('cardEnable'), null, h(React.Fragment, null,
              h('div', { className: 'msc-row' },
                h('button', {
                  type: 'button',
                  className: 'msc-button',
                  onClick: () => { if (enabled) void setEnabled(false); else setConfirming(true) },
                }, enabled ? t('disabled') : t('enable')),
                h(Tag, { key: 'tag', tone: enabled ? 'success' : 'outline' }, enabled ? t('enabled') : t('disabled'))),
              h('p', { className: 'msc-hint' }, t('enableHint')))),
            section(t('cardOpenSet'), `${selected.size}/${textCommands.length} ${t('selectedCount')}`,
              textCommands.length === 0
                ? h('div', { className: 'msc-empty' }, t('empty'))
                : h('div', { className: 'msc-list' },
                    textCommands.map(r => h('span', { key: r.id }, check(r.title, selected.has(r.id), checked => { void toggleCommand(r.id, checked) }))))),
            section(t('cardLibraryEditor'), null, h(React.Fragment, null,
              entryList((snap.library ?? []).map(r => cmdForm && cmdForm.id === r.id
                ? entryCard({
                    key: r.id, name: cmdForm.title || r.title, id: r.id, desc: cmdForm.text || r.text,
                    actions: [
                      btn(t('cancel'), () => setCmdForm(null)),
                      btnPrimary(t('save'), async () => {
                        await api('/library/save', { id: cmdForm.id, title: cmdForm.title, text: cmdForm.text })
                        setCmdForm(null); refresh()
                      }),
                    ],
                  })
                : entryCard({
                    key: r.id, name: r.title, id: r.id, desc: r.text,
                    actions: [
                      btn(t('delete'), async () => { await api('/library/delete', { id: r.id }); refresh() },
                        { className: 'msc-button msc-button-danger' }),
                      btn(t('edit'), () => setCmdForm({ id: r.id, title: r.title, text: r.text })),
                    ],
                  }))),
              cmdForm && !cmdForm.id
                ? row(null, [
                    h('span', { key: 'cmd-title' }, textInput(cmdForm.title, v => setCmdForm({ ...cmdForm, title: v }), t('titlePlaceholder'))),
                    h('span', { key: 'cmd-text' }, textInput(cmdForm.text, v => setCmdForm({ ...cmdForm, text: v }), t('contentPlaceholder'))),
                    btnPrimary(t('add'), async () => {
                      await api('/library/save', { ...cmdForm, command: 'response', hasTextOutput: true })
                      setCmdForm(null); refresh()
                    }),
                    btn(t('cancel'), () => setCmdForm(null)),
                  ])
                : row(null, [btn(t('addCommand'), () => setCmdForm({ id: null, title: '', text: '' }))]))),
            section(t('cardDrafts'), null,
              (snap.drafts ?? []).filter(d => !d.deleted).length === 0
                ? h('div', { className: 'msc-empty' }, t('empty'))
                : h('div', { className: 'msc-list msc-list-wrap' },
                    (snap.drafts ?? []).filter(d => !d.deleted).map(d => h('div', { key: d.id, className: 'msc-item msc-item-chip' },
                      h('span', { key: 'title', className: 'msc-item-title' }, d.title),
                      h('span', { key: 'bound', className: 'msc-item-text' }, d.boundSessionId ? `→ ${d.boundSessionId}` : t('empty')),
                      btn(t('apply'), async () => { await api('/draft/apply', { draftId: d.id }); refresh() }),
                      btn(t('delete'), async () => { await api('/draft/delete', { id: d.id }); refresh() },
                        { className: 'msc-button msc-button-danger' }))))),
            section(t('cardBindings'), null,
              h(React.Fragment, null,
                (snap.bindings ?? []).length === 0
                  ? h('div', { className: 'msc-empty' }, t('empty'))
                  : h('div', { className: 'msc-list msc-list-wrap' },
                      (snap.bindings ?? []).map(b => h('div', { key: b.sessionId, className: 'msc-item msc-item-chip' },
                        h('span', { key: 'title', className: 'msc-item-title msc-mono' }, b.sessionId),
                        h(Tag, { key: 'tag', tone: b.sessionEnabled === true ? 'success' : 'outline' }, b.sessionEnabled === true ? t('enabled') : t('disabled')),
                        h('span', { key: 'open-set', className: 'msc-item-text' }, `${t('sessionOpenSet')}: ${(b.sessionSelected ?? []).length}`),
                        onOpenTab ? btn(t('openTab'), () => onOpenTab(b.sessionId)) : null,
                        btn(openEditor === b.sessionId ? t('collapse') : t('edit'),
                          () => setOpenEditor(openEditor === b.sessionId ? null : b.sessionId)),
                        openEditor === b.sessionId && h(SessionEditor, { key: 'editor', sessionId: b.sessionId, library: snap.library, onDone: refresh })))),
                h('p', { className: 'msc-hint' }, t('enableHint')))),
            section(t('cardPolicy'), null, h(React.Fragment, null,
              ...[
                ['perPeerDailyCap', 'policyPerPeerDailyCap'],
                ['perCommandPerPeerCap', 'policyPerCommandPerPeerCap'],
                ['offCommandCapCount', 'policyOffCommandCapCount'],
                ['offCommandCapWindowMs', 'policyOffCommandCapWindowMs'],
                ['messageIdTtlMs', 'policyMessageIdTtlMs'],
              ].map(([key, label]) => row(label, [
                h('input', {
                  key,
                  className: 'msc-input',
                  type: 'number',
                  defaultValue: (state.policy ?? {})[key],
                  onBlur: async e => { await api('/policy/save', { [key]: Number(e.target.value) }); refresh() },
                }),
              ])),
              row('policyAllowDevices', [
                h('input', {
                  key: 'allowDevices',
                  className: 'msc-input',
                  type: 'text',
                  defaultValue: (state.policy ?? {}).allowDevices == null ? '' : (state.policy.allowDevices).join(','),
                  onBlur: async e => {
                    const v = e.target.value.trim()
                    await api('/policy/save', { allowDevices: v ? v.split(',').map(s => s.trim()) : null }); refresh()
                  },
                }),
              ]))),
            section(t('cardAudit'), null, h(React.Fragment, null,
              row(null, auditFilters.map(f => h('button', {
                key: f,
                type: 'button',
                className: 'msc-button',
                onClick: () => setAuditFilter(f),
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
    function SettingsTabs() {
      const [tabs, setTabs] = React.useState([])
      const [active, setActive] = React.useState('global')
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
      const openTab = sid => { setTabs(t => (t.includes(sid) ? t : [...t, sid])); setActive(sid) }
      const closeTab = sid => { setTabs(t => t.filter(x => x !== sid)); setActive(a => (a === sid ? 'global' : a)) }
      const items = [{ value: 'global', label: t('tabGlobal'), id: 'msc-tab-global', panelId: 'msc-panel-global' }]
        .concat(tabs.map(sid => ({
          value: sid,
          label: h('span', { className: 'msc-tab-label' },
            sid,
            h('button', {
              type: 'button',
              className: 'msc-tab-close',
              title: t('closeTab'),
              onClick: e => { e.stopPropagation(); closeTab(sid) },
            }, '×')),
          id: 'msc-tab-' + sid,
          panelId: 'msc-panel-' + sid,
        })))
      const [version, setVersion] = React.useState(null)
      React.useEffect(() => {
        api('/state').then(res => {
          const v = res?.version ?? res?.state?.version
          if (typeof v === 'string') setVersion(v)
        }).catch(() => {})
      }, [])
      return h(React.Fragment, null,
        h(StyleTag, null),
        h('div', { className: 'msc-page' },
          h('h2', { className: 'msc-title' },
            t('title'),
            version ? h('span', { className: 'msc-title-version' }, `v${version}`) : null),
          h('div', { className: 'msc-tabs' },
            h(SegmentedTabs, { items, value: active, onChange: v => setActive(v), label: t('tabSessions') })),
          active === 'global'
            ? h('div', { id: 'msc-panel-global', role: 'tabpanel' }, h(Panel, { onOpenTab: openTab, version }))
            : h('div', { id: 'msc-panel-' + active, role: 'tabpanel' }, h(SessionEditor, { sessionId: active, onDone: () => {} }))))
    }

    // ---------------------------------------------------------------- composer dock
    function QuickRepliesDock(props) {
      // Guarded: any missing API renders nothing rather than breaking the composer.
      try {
        const sessionId = props?.sessionId ?? props?.session?.id ?? props?.binding?.sessionId ?? null
        const [open, setOpen] = React.useState(false)
        const [items, setItems] = React.useState([])
        const ref = React.useRef(null)
        React.useEffect(() => {
          if (!sessionId) return
          let cancelled = false
          Promise.all([api('/library'), api('/binding', { sessionId }).catch(() => null)])
            .then(([lib, binding]) => {
              if (cancelled) return
              const cmds = (lib ?? []).filter(r => r.hasTextOutput && !r.deleted).map(r => ({ id: r.id, text: r.text, title: r.title }))
              const qrs = (binding?.quickReplies ?? []).map(qrNorm).map((q, i) => ({ id: 'qr' + i, text: q.content, title: q.title }))
              setItems([...cmds, ...qrs])
            })
            .catch(() => {})
          return () => { cancelled = true }
        }, [sessionId])
        // Acceptance: clicking blank area / Escape must dismiss the popup menu.
        React.useEffect(() => {
          if (!open) return
          const onDown = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
          const onKey = e => { if (e.key === 'Escape') setOpen(false) }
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
        return h(React.Fragment, null,
          h(StyleTag, null),
          h('div', { ref, className: 'msc-dock' },
            btn('⚡', () => setOpen(o => !o), { title: t('dockTitle') }),
            open && h('div', { className: 'msc-dock-menu', role: 'menu' },
              items.length === 0
                ? h('div', { className: 'msc-dock-item' }, t('empty'))
                : items.map(it => h('div', {
                    key: it.id,
                    className: 'msc-dock-item',
                    role: 'menuitem',
                    title: it.text ?? it.title,
                    onClick: () => { fill(it.text ?? it.title); setOpen(false) },
                  }, it.title)),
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
