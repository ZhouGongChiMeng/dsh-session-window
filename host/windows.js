/**
 * Launches the independent desktop window.
 *
 * DSH Desktop itself is Electron, but its plugin API has no "create an OS
 * window" entry.  The Host plugin therefore keeps a small Electron app
 * (window-host/) of its own and runs it with a private copy of the Electron
 * runtime files already installed beside DSH.  The copy lives beside the
 * plugin data, never touches the DSH installation, and contains no DSH app:
 * resources/app.asar is packed from the tiny window-host app.
 *
 * The copy is expensive (~350 MB) once per DSH build.  It is built lazily on
 * the first window request, from hard links when source and cache share a
 * volume and from copies otherwise.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { packAsar } from './asar.js'

function copyOrLink(src, dest) {
  try {
    fs.linkSync(src, dest)
    return 'link'
  } catch {
    fs.copyFileSync(src, dest)
    return 'copy'
  }
}

function fileExists(file) {
  try { return fs.statSync(file).isFile() } catch { return false }
}

function appStamp(appDir) {
  const hash = createHash('sha1')
  for (const name of fs.readdirSync(appDir).filter(name => fileExists(path.join(appDir, name))).sort()) {
    hash.update(name)
    hash.update(fs.readFileSync(path.join(appDir, name)))
  }
  return hash.digest('hex').slice(0, 10)
}

export function createWindowLauncher({ dataDir, pluginDir, log = console.error }) {
  const cacheRoot = path.join(dataDir, 'runtime')
  const userDataDir = path.join(dataDir, 'electron-userdata')
  const pidFile = path.join(dataDir, 'window-host.pid')
  const logFile = path.join(dataDir, 'window-host.log')
  const appDir = path.join(pluginDir, 'window-host')
  let runtimePromise = null
  let runtimePath = null
  let primaryChild = null

  const note = (message) => {
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`)
    } catch { /* diagnostics must not change the feature's outcome */ }
  }

  function sourceExecutable() {
    const candidates = [process.env.DSH_NODE_EXECUTABLE, process.execPath].filter(Boolean)
    for (const candidate of candidates) {
      if (path.basename(candidate).toLowerCase().endsWith('.exe') && fileExists(candidate)) return candidate
    }
    throw new Error('找不到 DSH 的 Electron 可执行文件（DSH_NODE_EXECUTABLE / process.execPath）')
  }

  function sourceFiles(srcDir, exeName) {
    const names = []
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      // Everything in the top level except the uninstaller and documentation
      // is Electron runtime data.  Deliberately leave the DSH app.asar and
      // the DSH runtime directories behind.
      if (/^uninstall/i.test(entry.name)) continue
      if (/^licenses\.chromium\.html$/i.test(entry.name)) continue
      if (/^7zip-installer/i.test(entry.name)) continue
      if (entry.name === exeName || /\.(dll|pak|bin|dat|json|txt)$/i.test(entry.name) || entry.name === 'version' || entry.name === 'LICENSE.electron.txt') {
        names.push(entry.name)
      }
    }
    return names
  }

  async function buildRuntime() {
    if (process.platform !== 'win32') {
      throw new Error('会话视窗的独立窗口目前只支持 Windows 桌面端')
    }
    const srcExe = sourceExecutable()
    const srcDir = path.dirname(srcExe)
    const exeName = path.basename(srcExe)
    const stat = fs.statSync(srcExe)
    const stamp = `${stat.size}-${Math.round(stat.mtimeMs)}`
    const dest = path.join(cacheRoot, `electron-${stamp}-${appStamp(appDir)}`)
    const marker = path.join(dest, '.sw-ready')
    const destExe = path.join(dest, exeName)

    if (fileExists(destExe) && fileExists(marker)) return dest
    fs.mkdirSync(cacheRoot, { recursive: true })
    const building = path.join(cacheRoot, `.building-${stamp}-${process.pid}-${Date.now()}`)
    fs.mkdirSync(path.join(building, 'resources'), { recursive: true })
    try {
      let linked = 0
      let copied = 0
      for (const name of sourceFiles(srcDir, exeName)) {
        const how = copyOrLink(path.join(srcDir, name), path.join(building, name))
        if (how === 'link') linked += 1; else copied += 1
      }
      const srcLocales = path.join(srcDir, 'locales')
      if (fs.existsSync(srcLocales)) {
        fs.mkdirSync(path.join(building, 'locales'), { recursive: true })
        for (const name of fs.readdirSync(srcLocales)) {
          const from = path.join(srcLocales, name)
          if (!fileExists(from)) continue
          const how = copyOrLink(from, path.join(building, 'locales', name))
          if (how === 'link') linked += 1; else copied += 1
        }
      }
      // resources/app.asar is our own tiny window host, never the DSH app.
      // (default_app.asar is an asar archive too; Electron's asar-aware fs
      // reports it as a directory, so it cannot be fs.copyFileSync'd.)
      // Electron's asar-aware fs validates any existing `.asar` path it
      // writes; write to a neutral temp name first, then rename the finished
      // archive into place.
      const packedTemp = path.join(building, 'resources', 'app.pack.tmp')
      packAsar(appDir, packedTemp)
      fs.renameSync(packedTemp, path.join(building, 'resources', 'app.asar'))
      fs.writeFileSync(path.join(building, '.sw-ready'), JSON.stringify({ source: srcExe, createdAt: new Date().toISOString() }), 'utf8')
      try {
        fs.renameSync(building, dest)
      } catch (error) {
        if (!fileExists(destExe)) throw error
        // Another DSH process finished the same build first.
        try { fs.rmSync(building, { recursive: true, force: true }) } catch {}
      }
      note(`runtime ready: ${dest} (linked=${linked}, copied=${copied})`)
      return dest
    } catch (error) {
      try { fs.rmSync(building, { recursive: true, force: true }) } catch {}
      throw error
    }
  }

  function ensureRuntime() {
    if (!runtimePromise) {
      runtimePromise = buildRuntime().then((dir) => {
        runtimePath = dir
        fs.mkdirSync(userDataDir, { recursive: true })
        return dir
      }).catch((error) => {
        runtimePromise = null
        throw error
      })
    }
    return runtimePromise
  }

  async function launch(url) {
    const runtime = await ensureRuntime()
    const exe = path.join(runtime, path.basename(sourceExecutable()))
    const env = { ...process.env }
    // The DSH host half itself is Electron's executable running as Node.
    // The window must start as Electron, not inherit that mode.
    delete env.ELECTRON_RUN_AS_NODE
    delete env.DSH_SHELL
    const encoded = Buffer.from(url, 'utf8').toString('base64url')
    const child = spawn(exe, [
      '--no-sandbox',
      '--user-data-dir=' + userDataDir,
      '--sw-open=' + encoded,
    ], {
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: false,
    })
    let stderrTail = ''
    child.stderr?.on('data', (chunk) => {
      const text = String(chunk)
      stderrTail = (stderrTail + text).slice(-4000)
      try { fs.appendFileSync(logFile, text) } catch {}
    })
    child.on('error', (error) => note('window host spawn error: ' + (error?.message ?? error)))
    child.on('exit', (code, signal) => {
      note(`window host pid=${child.pid} exited code=${code} signal=${signal}${stderrTail ? ' stderr=' + stderrTail : ''}`)
      if (primaryChild === child) {
        primaryChild = null
        try { fs.rmSync(pidFile, { force: true }) } catch {}
      }
    })
    child.unref()
    if (primaryChild === null) {
      primaryChild = child
      try { fs.writeFileSync(pidFile, String(child.pid), 'utf8') } catch {}
    }
    note(`launched window host pid=${child.pid} (${primaryChild === child ? 'primary' : 'forwarded open'})`)
    return { pid: child.pid }
  }

  function shutdown() {
    runtimePromise = null
    runtimePath = null
    const child = primaryChild
    primaryChild = null
    if (child && child.pid && child.exitCode === null) {
      if (process.platform === 'win32') {
        try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 }) } catch {}
      } else {
        try { child.kill() } catch {}
      }
    }
    try { fs.rmSync(pidFile, { force: true }) } catch {}
  }

  return { ensureRuntime, launch, shutdown, appDir, logFile, dataDir, get runtimePath() { return runtimePath } }
}
