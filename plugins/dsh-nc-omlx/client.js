/**
 * Browser half of dsh-nc-omlx: owner-plane sharing panel. It only talks to this
 * Host's /nc-omlx/api/state route; no omlx key or peer data is handled here.
 */
window.__ModuleLoader__.load({
  id: 'dsh-nc-omlx',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useCallback } = React
    const NS = 'nc-omlx'
    const API = '/nc-omlx/api/state'
    const TEXT = {
      zh: {
        title: 'oMLX 共享',
        loading: '加载中…',
        status: '共享状态',
        on: '已开启',
        off: '已关闭（需要本机主人显式开启）',
        omlx: '本机 omlx',
        ready: '就绪',
        loadingState: '加载中',
        unavailable: '不可用',
        models: '模型数',
        privacy: '共享只经子账号 P2P 加密链路；omlx 管理接口不会暴露；模型 API key 不离开本机。',
        enable: '开启共享',
        disable: '关闭共享',
        refresh: '刷新',
        allow: '允许此设备',
        disallow: '移除允许',
        loadError: '策略文件读取失败',
        persistError: '策略保存失败',
        direct: '直连', relay: '中继', punching: '打洞中', offline: '离线', online: '在线',
        saved: '上次保存的设置', devices: '允许的设备', accounts: '允许的子账号', denied: '已拒绝的设备',
        noPeers: '当前没有在线的对端设备。',
      },
      en: {
        title: 'oMLX sharing',
        loading: 'Loading…',
        status: 'Sharing',
        on: 'Enabled',
        off: 'Disabled (a local owner must enable it)',
        omlx: 'Local omlx',
        ready: 'ready',
        loadingState: 'loading',
        unavailable: 'unavailable',
        models: 'models',
        privacy: 'Sharing uses only the subaccount P2P encrypted link. omlx management APIs are not exposed and the omlx API key never leaves this machine.',
        enable: 'Enable sharing',
        disable: 'Disable sharing',
        refresh: 'Refresh',
        allow: 'Allow device',
        disallow: 'Remove permission',
        loadError: 'Policy file load failed',
        persistError: 'Policy save failed',
        direct: 'direct', relay: 'relay', punching: 'punching', offline: 'offline', online: 'online',
        saved: 'Last saved settings', devices: 'Allowed devices', accounts: 'Allowed subaccounts', denied: 'Denied devices',
        noPeers: 'No online peer devices are currently known.',
      },
    }
    return {
      name: 'dsh-nc-omlx',
      inject: ['slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(TEXT)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict), 'nc-omlx: ' + locale)
        }
        const t = ctx.locale.bind(NS)
        const display = (name, id) => name && name !== id ? name + ' · ' + id : id
        function Panel() {
          const [state, setState] = useState(null)
          const [error, setError] = useState('')
          const [busy, setBusy] = useState(false)
          const load = useCallback(async () => {
            setBusy(true)
            try {
              const response = await fetch(API, { credentials: 'same-origin' })
              const value = await response.json()
              if (!response.ok || value.ok === false) throw Object.assign(Error(value.code ?? 'failed'), { code: value.code })
              setState(value)
              setError('')
            } catch (e) { setError(e.code ?? e.message ?? 'failed') }
            finally { setBusy(false) }
          }, [])
          useEffect(() => { void load() }, [load])
          const change = async body => {
            setBusy(true)
            try {
              const response = await fetch(API, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
              })
              const value = await response.json()
              if (!response.ok || value.ok === false) throw Object.assign(Error(value.code ?? 'failed'), { code: value.code })
              setState(value)
              setError('')
            } catch (e) {
              // Revocation takes effect even if persisting it failed.
              await load()
              setError(e.code ?? e.message ?? 'failed')
            } finally { setBusy(false) }
          }
          if (!state) return h('section', { 'data-plugin': 'nc-omlx' }, h('h2', null, t('title')), h('p', { role: 'status' }, error || t('loading')))
          const allowed = new Set(state.allowedPeers)
          const accounts = new Set(state.allowedSubIds)
          const denied = new Set(state.deniedPeers)
          const saved = state.lastState
          const hasGrant = peer => !denied.has(peer.peerId) && (allowed.has(peer.peerId) || accounts.has(peer.subId))
          const health = state.omlx?.health
          const healthText = health?.ok ? t('ready') : health?.loading ? t('loadingState') : t('unavailable')
          return h('section', { 'data-plugin': 'nc-omlx' },
            h('h2', null, t('title')),
            h('p', { role: 'status' }, t('status') + ': ' + (state.enabled ? t('on') : t('off'))),
            h('p', null, t('omlx') + ': ' + healthText + (state.omlx?.modelCount != null ? ' · ' + t('models') + ' ' + state.omlx.modelCount : '')),
            saved && h('p', null, t('saved') + ': ' + (saved.enabled ? t('on') : t('off')) +
              ' · ' + t('devices') + ' ' + saved.allowedPeers.length + ' · ' + t('accounts') + ' ' + saved.allowedSubIds.length),
            denied.size > 0 && h('p', { style: { overflowWrap: 'anywhere' } }, t('denied') + ': ' + [...denied].join(', ')),
            h('p', null, t('privacy')),
            h('div', null,
              h('button', { type: 'button', disabled: busy, onClick: () => change({ share: !state.enabled }) }, state.enabled ? t('disable') : t('enable')),
              h('button', { type: 'button', disabled: busy, onClick: () => load() }, t('refresh'))),
            !state.peers?.length && h('p', null, t('noPeers')),
            h('ul', { style: { overflowWrap: 'anywhere' } }, (state.peers ?? []).map(peer => h('li', { key: peer.peerId },
              h('span', null, display(peer.displayName, peer.peerId) + ' · ' + t(['direct', 'relay', 'punching', 'offline'].includes(peer.carrier) ? peer.carrier : 'online')),
              h('button', {
                type: 'button', disabled: busy,
                onClick: () => change(hasGrant(peer) ? { disallowPeer: peer.peerId } : { allowPeer: peer.peerId }),
              }, hasGrant(peer) ? t('disallow') : t('allow'))))),
            state.loadError && h('p', { role: 'status' }, t('loadError') + ': ' + state.loadError),
            state.persistError && h('p', { role: 'status' }, t('persistError') + ': ' + state.persistError),
            error && h('p', { role: 'alert' }, error),
          )
        }
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'nc-omlx', order: 41, locale: NS, label: () => t('title'),
        }, Panel)), 'nc-omlx: settings section')
      },
    }
  },
})
