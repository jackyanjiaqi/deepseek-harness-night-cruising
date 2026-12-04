window.__ModuleLoader__.load({
  id: 'dsh-phone-subaccount-mesh',
  factory(require) {
    const {createElement: h, useEffect, useRef, useSyncExternalStore} = require('react')
    const namespace = 'phoneSubaccountMesh'
    const panelId = 'account-mesh'
    const page = '/phone-subaccount-mesh/'

    return {
      name: 'dsh-phone-subaccount-mesh',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, 'zh', {
          title: '子账号网络', primary: '打开主账号网络面板', site: '站点与证书'
        }))
        ctx.effect(() => ctx.locale.register(namespace, 'en', {
          title: 'Subaccount network', primary: 'Open primary account network', site: 'Site and certificates'
        }))
        const t = ctx.locale.bind(namespace)

        // Only observe the host's active panel registration. Navigation carries no account data.
        const subscribe = listener => ctx.slots.subscribe?.('main', listener) ?? (() => {})
        const layout = () => ctx.get?.('layout')
        const hasPrimaryPanel = () => typeof layout()?.selectPanel === 'function' &&
          !!ctx.slots.entriesOfSlot?.('main').some(entry => entry.options.key === panelId)

        function SitePage() {
          const ref = useRef(null)
          useEffect(() => {
            const frame = ref.current
            let sizeObserver
            // CSS variables stop at the iframe boundary. Use the shell's resolved palette.
            function syncTheme() {
              const root = frame.contentDocument?.documentElement
              if (!root) return
              const theme = getComputedStyle(frame)
              const tokens = ['bg-base','bg-layer-1','bg-layer-2','label-primary','label-secondary',
                'label-primary-foreground','border-l2','brand-primary','state-success-primary','state-error-primary','link']
              for (const token of tokens) {
                const name = '--dsw-alias-'+token
                root.style.setProperty(name, theme.getPropertyValue(name))
              }
              root.style.setProperty('--host-font', theme.fontFamily)
              root.style.setProperty('--dsh-code-font-family', theme.getPropertyValue('--dsh-code-font-family'))
              root.style.colorScheme = document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light'
            }
            function fitPage() {
              sizeObserver?.disconnect()
              const doc = frame.contentDocument
              const main = doc?.querySelector('main')
              if (!main) return
              doc.documentElement.classList.add('embedded')
              syncTheme()
              const fit = () => { frame.style.height = Math.ceil(main.getBoundingClientRect().height)+'px' }
              sizeObserver = new ResizeObserver(fit)
              sizeObserver.observe(main)
              fit()
            }
            const themeObserver = new MutationObserver(syncTheme)
            themeObserver.observe(document.body, {attributes:true})
            themeObserver.observe(document.documentElement, {attributes:true})
            frame.addEventListener('load', fitPage)
            fitPage()
            return () => {
              frame.removeEventListener('load', fitPage)
              sizeObserver?.disconnect()
              themeObserver.disconnect()
            }
          }, [])
          return h('iframe', {
            ref, src: page+'?view=settings', title: t('site'),
            style: {display:'block', width:'100%', height:'340px', border:0}
          })
        }
        function Settings({close}) {
          const primary = useSyncExternalStore(subscribe, hasPrimaryPanel, () => false)
          return h('section', null, h(SitePage),
            primary && h('button', {type: 'button', style: {
              font: 'inherit', fontSize: '12px', lineHeight: '20px', cursor: 'pointer',
              color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)',
              border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '7px', padding: '3px 10px'
            }, onClick() {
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
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config', key: 'dsh-phone-subaccount-mesh'
        }, SitePage))
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config', key: 'dsh-phone-subaccount-mesh#phone-subaccount-mesh'
        }, ({view}) => view === 'summary' ? t('site') : h(SitePage)))
      }
    }
  }
})
