/** Minimal bridge for the Session Window page.  No filesystem or Node API. */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('sessionWindow', {
  setChrome(colors) {
    if (!colors || typeof colors !== 'object') return
    const background = typeof colors.background === 'string' ? colors.background : ''
    const symbol = typeof colors.symbol === 'string' ? colors.symbol : ''
    if (background && symbol) ipcRenderer.send('session-window:set-chrome', { background, symbol })
  },
  close() {
    ipcRenderer.send('session-window:close')
  },
})
