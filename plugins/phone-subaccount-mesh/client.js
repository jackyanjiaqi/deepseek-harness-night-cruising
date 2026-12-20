window.__ModuleLoader__.load({
  id: 'dsh-phone-subaccount-mesh',
  factory(require) {
    const {createElement: h, useEffect, useRef, useSyncExternalStore} = require('react')
    const namespace = 'phoneSubaccountMesh'
    const primaryPanel = 'account-mesh'
    const panelId = 'phone-subaccount-tickets'
    const settingsId = 'phone-subaccount-mesh'
    const page = '/phone-subaccount-mesh/'

    return {
      name: 'dsh-phone-subaccount-mesh',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, 'zh', {
          title: '子账号互联', primary: '打开主账号互联面板', site: '站点与证书', manage:'设备管理', tickets:'子账号签票'
        }))
        ctx.effect(() => ctx.locale.register(namespace, 'en', {
          title: 'Subaccount mesh', primary: 'Open primary account mesh', site: 'Site and certificates', manage:'Device management', tickets:'Subaccount tickets'
        }))
        const t = ctx.locale.bind(namespace)

        // Only observe the host's active panel registration. Navigation carries no account data.
        const subscribe = listener => ctx.slots.subscribe?.('main', listener) ?? (() => {})
        const layout = () => ctx.get?.('layout')
        const hasPrimaryPanel = () => typeof layout()?.selectPanel === 'function' &&
          !!ctx.slots.entriesOfSlot?.('main').some(entry => entry.options.key === primaryPanel)

        let openDeviceSettings=false
        let previousPanel=null,ticketFrame,pendingEntry
        function deliver(){
          if(ticketFrame?.contentDocument?.readyState!=='complete'||!pendingEntry)return
          ticketFrame.contentWindow.postMessage({type:'nc-select-game',choice:pendingEntry},location.origin)
          pendingEntry=null
        }
        ctx.effect(()=>{
          let disposed=false
          const bridge={
            open(choice){
              if(disposed || !ctx.slots.entriesOfSlot?.('main')?.some(entry=>entry.options.key===panelId))return
              pendingEntry=choice
              layout()?.selectPanel(panelId)
              deliver()
            }
          }
          fetch(page+'api/ticket-state',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(state=>{
            if(!disposed && state?.gameProtocol==='nc-web/v1' && typeof layout()?.selectPanel==='function')window.ncTicketGames=bridge
          }).catch(()=>{})
          return ()=>{
            disposed=true
            if(window.ncTicketGames===bridge)delete window.ncTicketGames
            pendingEntry=null
          }
        })
        ctx.inject?.(['layout'],child=>child.effect(()=>{
          const info=child.layout?.panelInfo
          if(!info?.subscribe)return
          let last=info.getSnapshot().activePanelId
          return info.subscribe(()=>{
            const active=info.getSnapshot().activePanelId
            if(active===panelId && last!==panelId)previousPanel=last
            last=active
          })
        }))
        function SitePage({initialView='settings',close}={}) {
          const ticketPanel=initialView==='tickets'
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
              doc.documentElement.dataset.ticketPanelAvailable=String(!ticketPanel && typeof layout()?.selectPanel==='function' &&
                !!ctx.slots.entriesOfSlot?.('main')?.some(entry=>entry.options.key===panelId))
              doc.documentElement.classList.toggle('ticket-panel', ticketPanel)
              syncTheme()
              if(ticketPanel){ticketFrame=frame;deliver();return}
              const fit = () => { frame.style.height = Math.ceil(main.getBoundingClientRect().height)+'px' }
              sizeObserver = new ResizeObserver(fit)
              sizeObserver.observe(main)
              fit()
            }
            const themeObserver = new MutationObserver(syncTheme)
            themeObserver.observe(document.body, {attributes:true})
            themeObserver.observe(document.documentElement, {attributes:true})
            function navigate(event){
              if(event.source!==frame.contentWindow || event.origin!==location.origin)return
              if(ticketPanel&&event.data?.type==='nc-insert-guide'&&typeof event.data.text==='string'){
                const actions=ctx.get('uiSession')?.adapter?.current?.getSnapshot?.()?.props?.inputActions
                let ok=false
                try{ok=!!actions?.insertText(event.data.text,actions.captureInsertion())}catch{}
                frame.contentWindow.postMessage({type:'nc-insert-result',ok},location.origin)
                if(ok)layout()?.selectPanel(null)
                return
              }
              if(event.data==='subaccount-open-device-settings' && ticketPanel){
                const shell=ctx.slots.entriesOfSlot?.('sidebar.settings')?.[0]
                const section=ctx.slots.entriesOfSlot?.('settings.section')?.some(entry=>entry.options.id===settingsId)
                // Both rc.5 shells expose their mounted Settings instance through this slot.
                const actions=section && shell?.store?.create?.()?.actions
                if(typeof actions?.openSection==='function'){
                  openDeviceSettings=true
                  actions.openSection(settingsId)
                }else{
                  frame.contentWindow.location.assign(page+'?view=manage&from=tickets')
                }
                return
              }
              if(event.data==='subaccount-panel-back' && ticketPanel){
                const available=ctx.slots.entriesOfSlot?.('main')||[]
                layout()?.selectPanel(available.some(e=>e.options.key===previousPanel)?previousPanel:null)
              }
              if(event.data==='subaccount-panel-open' && !ticketPanel && layout()?.selectPanel && ctx.slots.entriesOfSlot?.('main')?.some(e=>e.options.key===panelId)){
                const active=layout().panelInfo?.getSnapshot?.()?.activePanelId
                if(active!==panelId){
                  previousPanel=active??null
                  layout().selectPanel(panelId)
                }
                close?.()
              }
            }
            window.addEventListener('message',navigate)
            frame.addEventListener('load', fitPage)
            fitPage()
            return () => {
              if(ticketFrame===frame)ticketFrame=null
              window.removeEventListener('message',navigate)
              frame.removeEventListener('load', fitPage)
              sizeObserver?.disconnect()
              themeObserver.disconnect()
            }
          }, [])
          return h('iframe', {
            ref, src: page+'?view='+initialView, title: t(initialView==='settings'?'site':initialView),
            style: {display:'block', width:'100%', height:ticketPanel?'100%':'340px', border:0}
          })
        }
        function Settings({close}) {
          const initialView=useRef(openDeviceSettings?'manage':'settings')
          useEffect(()=>{openDeviceSettings=false},[])
          const primary = useSyncExternalStore(subscribe, hasPrimaryPanel, () => false)
          return h('section', null, h(SitePage,{close,initialView:initialView.current}),
            primary && h('button', {type: 'button', style: {
              font: 'inherit', fontSize: '12px', lineHeight: '20px', cursor: 'pointer',
              color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)',
              border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '7px', padding: '3px 10px'
            }, onClick() {
              if (hasPrimaryPanel()) {
                layout().selectPanel(primaryPanel)
                close?.()
              }
            }}, t('primary')))
        }

        ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({
          name:'sidebar.panellist',id:panelId,order:31,locale:namespace,label:()=>t('tickets')
        },({size=16})=>h('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor',strokeWidth:1.6,'aria-hidden':true},
          h('path',{d:'M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4z M15 7v3m0 3v3'}))))
        ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panelId,locale:namespace,label:()=>t('tickets')},
          ()=>h('div',{style:{display:'grid',height:'100%',gridTemplateRows:'auto minmax(0, 1fr)'}},
            h('div',{'aria-hidden':true,'data-window-drag':'',style:{
              height:document.documentElement.dataset.platform==='darwin'?'var(--dsh-frame-top-clearance, 48px)':0
            }}),
            h(SitePage,{initialView:'tickets'}))))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: settingsId, order: 19,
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
