window.__ModuleLoader__.load({
  id: 'dsh-phone-subaccount-mesh',
  factory(require) {
    const {createElement: h, useState, useSyncExternalStore} = require('react')
    const namespace = 'phoneSubaccountMesh'
    const panelId = 'account-mesh'
    const page = '/phone-subaccount-mesh/'

    return {
      name: 'dsh-phone-subaccount-mesh',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, 'zh', {
          title: '子账号网络', open: '打开子账号网络管理页', primary: '打开主账号网络面板',
          standalone: '在当前窗口打开独立管理页'
        }))
        ctx.effect(() => ctx.locale.register(namespace, 'en', {
          title: 'Subaccount network', open: 'Open subaccount network', primary: 'Open primary account network',
          standalone: 'Open standalone page in this window'
        }))
        const t = ctx.locale.bind(namespace)

        // Only observe the host's active panel registration. Navigation carries no account data.
        const subscribe = listener => ctx.slots.subscribe?.('main', listener) ?? (() => {})
        const layout = () => ctx.get?.('layout')
        const hasPrimaryPanel = () => typeof layout()?.selectPanel === 'function' &&
          !!ctx.slots.entriesOfSlot?.('main').some(entry => entry.options.key === panelId)

        function Settings({close}) {
          const [expanded, setExpanded] = useState(false)
          const primary = useSyncExternalStore(subscribe, hasPrimaryPanel, () => false)
          return h('section', null,
            expanded ? h('iframe', {
              src: page, title: t('title'), style: {width: '100%', height: '62vh', border: 0}
            }) : h('button', {type: 'button', onClick: () => setExpanded(true)}, t('open')),
            h('p', null, h('a', {href: page}, t('standalone'))),
            primary && h('button', {type: 'button', onClick() {
              if (hasPrimaryPanel()) {
                layout().selectPanel(panelId)
                close?.()
              }
            }}, t('primary')))
        }

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'phone-subaccount-mesh', order: 19,
          locale: namespace, label: () => t('title')
        }, Settings))
      }
    }
  }
})
