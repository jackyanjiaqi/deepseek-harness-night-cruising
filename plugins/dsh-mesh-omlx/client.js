/**
 * Browser half of dsh-mesh-omlx: select a remote peer/service and manage the
 * loopback bridge. All calls go through this Host's /mesh-omlx routes; the
 * bridge token never reaches the browser.
 */
window.__ModuleLoader__.load({
  id: 'dsh-mesh-omlx',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useCallback } = React
    const NS = 'mesh-omlx'
    const API = '/mesh-omlx/api'
    const TEXT = {
      zh: {
        title: '远端 oMLX', loading: '加载中…', refresh: '刷新模型', connect: '连接', select: '选择',
        selected: '当前对端', carrier: '链路', offline: '离线', models: '远端模型',
        carrierDirect: '直连', carrierRelay: '中继', carrierPunching: '打洞中', carrierPeerOnline: '在线',
        start: '启动本地桥', stop: '停止本地桥', bridge: '本地桥', running: '运行中', stopped: '未启动',
        unknown: '元数据未知', noModels: '尚未读取远端模型。', error: '错误', noPeers: '没有在线的对端设备。',
        bridgeHint: '本地桥仅监听 127.0.0.1，仅供本机 Codex 使用；不显示桥 token。',
      },
      en: {
        title: 'Remote oMLX', loading: 'Loading…', refresh: 'Refresh models', connect: 'Connect', select: 'Select',
        selected: 'Selected peer', carrier: 'Carrier', offline: 'offline', models: 'Remote models',
        carrierDirect: 'direct', carrierRelay: 'relay', carrierPunching: 'punching', carrierPeerOnline: 'online',
        start: 'Start bridge', stop: 'Stop bridge', bridge: 'Local bridge', running: 'running', stopped: 'stopped',
        unknown: 'metadata unknown', noModels: 'No remote models loaded yet.', error: 'Error', noPeers: 'No online peers.',
        bridgeHint: 'The bridge listens on 127.0.0.1 only for local Codex use; its token is never shown.',
      },
    }
    return {
      name: 'dsh-mesh-omlx',
      inject: ['slots', 'locale'],
      apply(ctx) {
        for (const [locale, dict] of Object.entries(TEXT)) {
          ctx.effect(() => ctx.locale.register(NS, locale, dict), 'mesh-omlx: ' + locale)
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
              const response = await fetch(API + '/state', { credentials: 'same-origin' })
              const value = await response.json()
              if (!response.ok || value.ok === false) throw Object.assign(Error(value.code ?? 'failed'), { code: value.code })
              setState(value)
              setError('')
            } catch (e) { setError(e.code ?? e.message ?? 'failed') }
            finally { setBusy(false) }
          }, [])
          useEffect(() => { void load() }, [load])
          const act = async (route, body) => {
            setBusy(true)
            try {
              const response = await fetch(API + route, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}),
              })
              const value = await response.json()
              if (!response.ok || value.ok === false) throw Object.assign(Error(value.code ?? 'failed'), { code: value.code })
              setState(value.state ?? value)
              setError('')
            } catch (e) {
              const code = e.code ?? e.message ?? 'failed'
              // The Host clears the selection/bridge/models before failing a
              // reselect; reload so the panel never renders the stale state.
              await load()
              setError(code)
            }
            finally { setBusy(false) }
          }
          const carrierLabel = value => t(value === 'direct' ? 'carrierDirect' : value === 'relay' ? 'carrierRelay' : value === 'punching' ? 'carrierPunching' : value === 'offline' ? 'offline' : 'carrierPeerOnline')
          if (!state) return h('section', { 'data-plugin': 'mesh-omlx' }, h('h2', null, t('title')), h('p', { role: 'status' }, error || t('loading')))
          return h('section', { 'data-plugin': 'mesh-omlx' },
            h('h2', null, t('title')),
            h('p', { role: 'status' }, t('selected') + ': ' + (state.selected ?? '—') + ' · ' + t('carrier') + ': ' + carrierLabel(state.carrier)),
            h('p', null, t('bridge') + ': ' + (state.bridge ? t('running') + ' ' + state.bridge.baseURL : t('stopped'))),
            h('p', null, t('bridgeHint')),
            h('div', null,
              h('button', { type: 'button', disabled: busy, onClick: () => state.selected ? act('/refresh', {}) : load() }, t('refresh')),
              h('button', { type: 'button', disabled: busy || !state.selected, onClick: () => act('/bridge', { action: 'start' }) }, t('start')),
              h('button', { type: 'button', disabled: busy || !state.bridge, onClick: () => act('/bridge', { action: 'stop' }) }, t('stop'))),
            !state.peers?.length && h('p', null, t('noPeers')),
            h('ul', { style: { overflowWrap: 'anywhere' } }, (state.peers ?? []).map(peer => h('li', { key: peer.peerId },
              h('span', null, display(peer.displayName, peer.peerId) + ' · ' + carrierLabel(peer.carrier)),
              h('button', { type: 'button', disabled: busy, onClick: () => act('/connect', { peerId: peer.peerId }) }, t('connect')),
              h('button', { type: 'button', disabled: busy, onClick: () => act('/select', { peerId: peer.peerId }) }, t('select'))))),
            h('h3', null, t('models') + (state.modelCount != null ? ' (' + state.modelCount + ')' : '')),
            (state.models ?? []).length === 0
              ? h('p', null, t('noModels'))
              : h('ul', null, state.models.map(model => h('li', { key: model.id },
                display(model.displayName, model.id) + ' · ' +
                (model.contextWindow != null ? model.contextWindow + ' ctx' : t('unknown')) + ' · ' +
                (model.maxOutputTokens != null ? model.maxOutputTokens + ' out' : t('unknown')) +
                (model.inputModalities?.length ? ' · ' + model.inputModalities.join('/') : '')))),
            (error || state.error) && h('p', { role: 'alert' }, t('error') + ': ' + (error || state.error)),
          )
        }
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'mesh-omlx', order: 42, locale: NS, label: () => t('title'),
        }, Panel)), 'mesh-omlx: settings section')
      },
    }
  },
})
