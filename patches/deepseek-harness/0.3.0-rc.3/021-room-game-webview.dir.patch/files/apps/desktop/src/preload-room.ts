/** Fixed, sandboxed guest adapter. No Electron/Node objects are exported to the game. */
import { ipcRenderer } from 'electron'

if (location.origin === 'https://nc-game.invalid' && process.isMainFrame) {
  let controls: MessagePort | undefined
  const dispatch = (kind: string, value: unknown): void => {
    ipcRenderer.sendToHost('nc-game', kind, value, navigator.userActivation.isActive)
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window) return
    if (event.data?.type === 'nc-controls' && !controls && event.ports[0]) {
      controls = event.ports[0]
      controls.onmessage = e => dispatch('control', e.data)
      dispatch('attach', null)
    }
    if (event.data?.type === 'room-ready' || event.data?.type === 'owner-play') dispatch('page', event.data)
  })
  window.addEventListener('keydown', event => {
    if (event.isTrusted && event.key === 'Escape') dispatch('exit', null)
  }, true)
  ipcRenderer.on('nc-game', (_event, kind: string, value: unknown) => {
    if (kind === 'control') controls?.postMessage(value)
    if (kind === 'page') window.postMessage(value, '*')
  })
}
