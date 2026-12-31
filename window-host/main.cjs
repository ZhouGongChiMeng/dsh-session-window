/**
 * Electron main process for the standalone Session Window.
 *
 * The DSH Host plugin launches this app with Electron's bundled runtime.  The
 * first invocation takes the single-instance lock; later invocations pass an
 * encoded window URL over the second-instance event.  Every URL names one
 * session + view; reopening the same pair focuses the existing window.
 *
 * No Node access is exposed to the page.  The page is served over loopback by
 * the DSH Host plugin and receives a per-process random token in its URL.
 */
const { app, BrowserWindow, ipcMain, shell, screen } = require('electron')
const path = require('node:path')

const windows = new Map()
let quitting = false

function argAfter(prefix, argv) {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.startsWith(prefix)) return arg.slice(prefix.length)
  }
  return undefined
}

function decodeOpen(value) {
  if (!value) return ''
  try { return Buffer.from(value, 'base64url').toString('utf8') } catch { return '' }
}

function pairKey(url) {
  const u = new URL(url)
  return `${u.searchParams.get('session') ?? ''}\u0000${u.searchParams.get('view') ?? ''}\u0000${u.searchParams.get('win') ?? 'main'}`
}

function schemeColors(url) {
  const u = new URL(url)
  const dark = u.searchParams.get('scheme') === 'dark'
  return dark
    ? { background: '#1b1b1c', symbol: '#f9fafb' }
    : { background: '#f9fafb', symbol: '#0f1115' }
}

function clampInt(value, fallback, lo, hi) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(lo, Math.min(hi, Math.round(n)))
}

function notifyClosed(url) {
  try {
    const u = new URL(url)
    const token = u.searchParams.get('token') ?? ''
    const body = JSON.stringify({
      session: u.searchParams.get('session') ?? '',
      view: u.searchParams.get('view') ?? '',
    })
    const endpoint = `${u.origin}/api/window-closed?token=${encodeURIComponent(token)}`
    fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(() => {})
  } catch { /* the host may be gone; closing a window must still work */ }
}

function focusWindow(win) {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function openWindow(url) {
  let key
  try { key = pairKey(url) } catch { return }
  const existing = windows.get(key)
  if (existing && !existing.isDestroyed()) {
    focusWindow(existing)
    return existing
  }

  let parsed
  try { parsed = new URL(url) } catch { return }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') return

  const colors = schemeColors(url)
  const width = clampInt(parsed.searchParams.get('w'), 700, 420, 1600)
  const height = clampInt(parsed.searchParams.get('h'), 600, 320, 1200)
  let cascade = {}
  const prior = [...windows.values()].filter(open => !open.isDestroyed()).at(-1)
  if (prior) {
    const [px, py] = prior.getPosition()
    try {
      const area = screen.getDisplayMatching(prior.getBounds()).workArea
      cascade = {
        x: Math.max(area.x, Math.min(area.x + area.width - width, px + 28)),
        y: Math.max(area.y, Math.min(area.y + area.height - height, py + 28)),
      }
    } catch {
      cascade = { x: px + 28, y: py + 28 }
    }
  }
  const win = new BrowserWindow({
    ...cascade,
    width,
    height,
    minWidth: 420,
    minHeight: 320,
    show: false,
    title: '会话视窗',
    backgroundColor: colors.background,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { height: 40, color: colors.background, symbolColor: colors.symbol },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: true,
    },
  })
  win.setMenu(null)
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show() })
  win.on('closed', () => {
    windows.delete(key)
    notifyClosed(url)
    if (!quitting && windows.size === 0) app.quit()
  })
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    try {
      if (['http:', 'https:', 'mailto:'].includes(new URL(target).protocol)) shell.openExternal(target)
    } catch { /* malformed link: refuse quietly */ }
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, next) => {
    if (next !== url) event.preventDefault()
  })
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.control && !input.shift && !input.alt && String(input.key).toLowerCase() === 'w') {
      event.preventDefault()
      if (!win.isDestroyed()) win.close()
    }
  })
  win.loadURL(url).catch((error) => {
    console.error('session-window: load failed', error)
    if (!win.isDestroyed()) win.destroy()
  })
  windows.set(key, win)
  return win
}

ipcMain.on('session-window:set-chrome', (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed() || !payload || typeof payload !== 'object') return
  const { background, symbol } = payload
  if (typeof background !== 'string' || typeof symbol !== 'string') return
  if (background.length > 80 || symbol.length > 80) return
  try { win.setTitleBarOverlay({ color: background, symbolColor: symbol }) } catch {}
  try { win.setBackgroundColor(background) } catch {}
})

ipcMain.on('session-window:close', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win && !win.isDestroyed()) win.close()
})

const isPrimary = app.requestSingleInstanceLock()

if (!isPrimary) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const encoded = argAfter('--sw-open=', argv)
    const url = decodeOpen(encoded)
    if (url) { openWindow(url); return }
    const first = windows.values().next().value
    if (first) focusWindow(first)
  })

  app.whenReady().then(() => {
    const encoded = argAfter('--sw-open=', process.argv)
    const url = decodeOpen(encoded)
    if (url) openWindow(url)
    else app.quit()
  })

  app.on('before-quit', () => { quitting = true })
  app.on('window-all-closed', () => { app.quit() })
}
