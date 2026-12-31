/**
 * Session window · Host half.
 *
 * `session_view` lets the model turn a long answer into a named view — a
 * declarative set of blocks rendered by an actual operating-system window.
 * This Host file owns the durable named-view store, the model tool, the tiny
 * loopback server the window page talks to, and the Electron window host.
 */
import { dirname, join, resolve, isAbsolute, relative, basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import fs from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { createStore, cleanViewName, cleanOptionalText, cleanDimension } from './host/store.js'
import { normalizeBlocks, interactiveOf, gradeAnswers, BlockError, describeView, INTERACTIVE_TYPES } from './host/blocks.js'
import { createWindowLauncher } from './host/windows.js'
import { createLocalServer, RequestError } from './host/server.js'
import { createPlatform } from './host/platform.js'
import { createViewService } from './host/view-service.js'
import {
  createViewFileSync, validateViewDocument, readViewDocument, scanOwnViewFiles, pruneOwnViewFiles,
} from './host/view-files.js'
import { buildExport, writeExportArtifact, queryViewTable } from './host/view-export.js'
import { importOfficeDocument } from './host/office-import.js'
import { extractMediaRefs, collectMediaRefsFromRoots, collectReferencedMedia, pruneMediaFiles } from './host/media-cache.js'
import { MEDIA_FILE_PATTERN, MEDIA_PLAYABLE_PATTERN, MEDIA_ANY_PATTERN } from './host/media-types.js'
import { ACTIONS, BLOCK_GUIDE, TOOL_DESCRIPTION, BLOCKS_SCHEMA, PARAMETERS, OUTPUT_SCHEMA } from './host/tool-schema.js'
import { createMediaStore } from './host/media-store.js'

export const name = 'session-window'
export const inject = ['tools', 'systemPrompt']

const HERE = dirname(fileURLToPath(import.meta.url))
const TOOL_NAME = 'session_view'
const ROUTE = '/session-window-api'

const KEY_SEP = '\u0000'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function cleanWindowName(raw) {
  if (raw === undefined || raw === null) return 'main'
  if (typeof raw !== 'string') throw new Error('window 标签必须是字符串')
  const name = raw.trim() || 'main'
  if (name.length > 32) throw new Error('window 标签最多 32 个字符')
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('window 标签不能包含控制字符')
  return name
}

export function apply(ctx) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const dataDir = join(home, 'session-window')
  const mediaDir = join(dataDir, 'media')
  const MAX_IMAGE_BYTES = 20 * 1024 * 1024
  const MAX_PLAYABLE_BYTES = 80 * 1024 * 1024
  const log = (...args) => { try { console.error('session-window:', ...args) } catch {} }
  const readySymbol = Symbol.for('dsh.session-window.installed')
  const readyMarker = { package: 'dsh-session-window', displayName: '交互式会话', version: '1.0.0', tools: [TOOL_NAME], api: ROUTE }
  globalThis[readySymbol] = readyMarker
  ctx.effect(() => () => { if (globalThis[readySymbol] === readyMarker) delete globalThis[readySymbol] }, 'session-window: interactive-session readiness marker')
  const platform = createPlatform({ dataDir, log })
  const platformSymbol = Symbol.for('dsh.interactive-session.platform')
  globalThis[platformSymbol] = platform.api
  ctx.effect(() => () => { if (globalThis[platformSymbol] === platform.api) delete globalThis[platformSymbol] }, 'session-window: platform API')
  let refreshPresetRoster = async () => {}
  ctx.inject(['agentPresets', 'agents'], (presetCtx) => {
    const presets = presetCtx.agentPresets
    const agents = presetCtx.agents
    if (!presets || typeof presets.list !== 'function' || !agents || typeof agents.get !== 'function') return
    let roster = []
    let disposed = false
    let disposeProvider = null
    const refresh = async () => {
      try {
        const rows = await presets.list()
        if (disposed) return
        roster = (Array.isArray(rows) ? rows : []).filter(row => row && typeof row.id === 'string' && row.id).map(row => ({
          id: row.id,
          name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : row.id,
          description: typeof row.description === 'string' ? row.description : '',
        }))
      } catch (error) { log('could not list Agent presets:', error?.message ?? error) }
    }
    refreshPresetRoster = refresh
    try {
      disposeProvider = platform.api.registerScopeProvider({
        kind: 'preset', id: 'agent-presets',
        list() { return roster },
        activeFor(sessionId) {
          if (typeof sessionId !== 'string' || !sessionId) return null
          try {
            const agent = agents.get(sessionId)
            if (!agent) return null
            const recorded = typeof presets.presetForSession === 'function' ? presets.presetForSession(agent.session) : null
            if (typeof recorded === 'string' && recorded) return recorded
            const composed = typeof presets.composedPreset === 'function' ? presets.composedPreset(agent.ctx) : null
            return typeof composed === 'string' && composed ? composed : null
          } catch { return null }
        },
      })
    } catch (error) { log('could not register Agent preset scope provider:', error?.message ?? error) }
    presetCtx.effect(() => () => {
      disposed = true
      refreshPresetRoster = async () => {}
      try { disposeProvider?.() } catch {}
    }, 'session-window: Agent preset scope provider')
    void refresh()
  })

  const localFileIds = new Map()
  const localFileRegistry = new Map()
  const registerLocalFile = (absPath) => {
    let id = localFileIds.get(absPath)
    if (!id) { id = randomBytes(12).toString('hex'); localFileIds.set(absPath, id); localFileRegistry.set(id, absPath) }
    // Stateless URL: encode the absolute path so it keeps working after a plugin reload / DSH restart.
    return `/localfile/${Buffer.from(absPath, 'utf8').toString('base64url')}`
  }
  const mediaStore = createMediaStore({ mediaDir, log, maxImageBytes: MAX_IMAGE_BYTES, maxPlayableBytes: MAX_PLAYABLE_BYTES, onLocalFile: registerLocalFile })
  const viewFileSync = createViewFileSync({ log })
  const store = createStore({
    dataDir, log,
    onViewSaved: view => {
      try { viewFileSync.saveView(view) } catch (error) { log('could not save view file:', error?.message ?? error) }
    },
    onViewRead: view => {
      try { viewFileSync.refreshView(view) } catch (error) { log('could not refresh view file:', error?.message ?? error) }
    },
  })
  const launcher = createWindowLauncher({ dataDir, pluginDir: HERE, log })
  /** @type {Map<string, Set<{resolve:(value:unknown)=>void, reject:(error:Error)=>void}>>} */
  const pendingAsks = new Map()
  /** Open requests for the in-main-window right sidebar (surface=sidebar). */
  const surfaceRequests = new Map()
  let serverPromise = null
  let disposed = false

  const keyOf = (sessionId, viewName) => sessionId + KEY_SEP + viewName

  function awaitingKey(key) {
    return (pendingAsks.get(key)?.size ?? 0) > 0
  }

  function isAwaiting(sessionId, viewName) {
    return awaitingKey(keyOf(sessionId, viewName))
  }

  function cleanupEntry(key, set, entry) {
    set.delete(entry)
    if (set.size === 0 && pendingAsks.get(key) === set) pendingAsks.delete(key)
  }

  /** Wait for one submission on one view; cleared by submit / close / abort / dispose. */
  function registerPending(sessionId, viewName, signal) {
    const key = keyOf(sessionId, viewName)
    let set = pendingAsks.get(key)
    if (!set) { set = new Set(); pendingAsks.set(key, set) }
    let settled = false
    let resolvePromise
    let rejectPromise
    const promise = new Promise((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject })
    const entry = {}
    let removeAbort = () => {}

    const finish = (kind, value) => {
      if (settled) return
      settled = true
      removeAbort()
      cleanupEntry(key, set, entry)
      if (kind === 'resolve') resolvePromise(value)
      else rejectPromise(value)
    }
    entry.resolve = (value) => finish('resolve', value)
    entry.reject = (error) => finish('reject', error)
    set.add(entry)

    if (signal) {
      if (signal.aborted) {
        entry.reject(new Error('用户没有提交（工具调用已取消）。'))
      } else {
        const onAbort = () => entry.reject(new Error('用户没有提交（工具调用已取消）。'))
        signal.addEventListener('abort', onAbort, { once: true })
        removeAbort = () => signal.removeEventListener('abort', onAbort)
      }
    }
    return { promise, resolve: entry.resolve, reject: entry.reject }
  }

  /** Resolve every `ask` waiting on this view. Returns how many were waiting. */
  function resolvePending(sessionId, viewName, payload) {
    const key = keyOf(sessionId, viewName)
    const set = pendingAsks.get(key)
    if (!set || set.size === 0) return 0
    const entries = [...set]
    for (const entry of entries) entry.resolve(payload)
    return entries.length
  }

  function rejectAllPending(message) {
    for (const set of [...pendingAsks.values()]) {
      for (const entry of [...set]) entry.reject(new Error(message))
    }
  }

  function ensureServer() {
    if (!serverPromise) {
      serverPromise = localServer.start().then(() => {
        log('local window server listening on', localServer.origin)
        return localServer
      }).catch((error) => {
        serverPromise = null
        throw error
      })
    }
    return serverPromise
  }

  const localServer = createLocalServer({
    pluginDir: HERE,
    mediaDir,
    log,
    getTheme: () => store.theme(),
    getViewState(sessionId, viewName) {
      const view = store.getView(sessionId, viewName)
      if (!view) return null
      return { view, awaiting: isAwaiting(sessionId, viewName) }
    },
    exportView(sessionId, viewName, body) {
      const view = store.getView(sessionId, viewName)
      if (!view) throw new RequestError(404, 'view not found')
      return buildExport(view, { ...(body ?? {}), mediaDir })
    },
    submitAnswers,
    saveDraft,
    rateReview,
    resolvePending: resolvePendingReview,
    windowClosed,
    resolveLocalFile: (id) => localFileRegistry.get(id) ?? null,
  })

  function publicPrefs() {
    const prefs = store.prefs()
    return {
      surface: prefs.surface === 'sidebar' ? 'sidebar' : 'popup-first',
      viewRoot: typeof prefs.viewRoot === 'string' ? prefs.viewRoot : '',
    }
  }

  function windowUrlFor(sessionId, view, windowName, focus = null) {
    const url = new URL('/window', localServer.origin)
    url.searchParams.set('token', localServer.token)
    url.searchParams.set('session', sessionId)
    url.searchParams.set('view', view.name)
    url.searchParams.set('win', windowName)
    url.searchParams.set('scheme', store.theme()?.colorScheme === 'dark' ? 'dark' : 'light')
    url.searchParams.set('w', String(view.width ?? 720))
    url.searchParams.set('h', String(view.height ?? 600))
    // Optional one-shot focus hint: open the view at a video chapter (used by
    // the scene errorbook's "看视频讲解" jump). The page consumes it once.
    if (focus && typeof focus.title === 'string' && focus.title.trim()) url.searchParams.set('focus', focus.title.trim())
    if (focus && typeof focus.seek === 'number' && Number.isFinite(focus.seek) && focus.seek >= 0) {
      url.searchParams.set('seek', String(Math.round(focus.seek * 1000) / 1000))
    }
    return url.toString()
  }

  function queueSurfaceRequest(sessionId, view, windowName, url) {
    const perSession = surfaceRequests.get(sessionId) ?? new Map()
    perSession.set(view.name, {
      sessionId, name: view.name, title: view.title || view.name, window: windowName, url, at: Date.now(),
    })
    surfaceRequests.set(sessionId, perSession)
  }

  async function openWindowFor(sessionId, view, windowName = 'main', focus = null) {
    await ensureServer()
    const url = windowUrlFor(sessionId, view, windowName, focus)
    if (store.prefs().surface === 'sidebar') {
      queueSurfaceRequest(sessionId, view, windowName, url)
      return { surface: 'sidebar' }
    }
    try {
      await launcher.launch(url)
      return { surface: 'native' }
    } catch (error) {
      try {
        fs.appendFileSync(join(dataDir, 'open-error.log'), new Date().toISOString() + ' ' + (error?.stack ?? error) + '\n')
      } catch {}
      // Popup-first mode falls back to the in-main-window right sidebar when
      // the native window cannot be launched.
      log('native window launch failed; falling back to right sidebar:', error?.message ?? error)
      queueSurfaceRequest(sessionId, view, windowName, url)
      return { surface: 'sidebar', fallback: true }
    }
  }

  function normalizeOrThrow(raw) {
    try {
      const normalized = normalizeBlocks(raw)
      normalized.blocks = mediaStore.materializeMediaValue(normalized.blocks)
      return normalized
    } catch (error) {
      if (error instanceof BlockError) throw new Error(`blocks 无效：${error.message}`)
      throw error
    }
  }

  function fileFields(view) {
    if (!view?.file || typeof view.file.absPath !== 'string') return {}
    return {
      file: view.file.relPath || view.file.absPath,
      filePath: view.file.absPath,
    }
  }

  function agentCwd(agent) {
    const session = agent?.session
    const candidates = [session?.cwd, session?.header?.cwd, session?.session?.cwd, session?.session?.header?.cwd, agent?.cwd]
    for (const value of candidates) {
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return null
  }

  function ensureViewFile(sessionId, view, cwdHint) {
    if (!view || view.file?.absPath || view.owner !== 'session-window') return
    try {
      viewFileSync.assignViewFile(view, { cwd: cwdHint || store.getSessionCwd(sessionId), prefs: store.prefs() })
    } catch (error) { log('could not assign view file:', error?.message ?? error) }
  }

  function libraryRootForSession(sessionId) {
    const prefs = store.prefs()
    if (typeof prefs.viewRoot === 'string' && prefs.viewRoot.trim() && isAbsolute(prefs.viewRoot.trim())) return prefs.viewRoot.trim()
    const cwd = (sessionId && store.getSessionCwd(sessionId)) || null
    return cwd ? join(cwd, 'views') : null
  }

  /** View-file manager runs from the global settings page (no sessionId), so collect every root this plugin has seen. */
  function ownLibraryRoots(sessionId) {
    const roots = new Set()
    const prefs = store.prefs()
    if (typeof prefs.viewRoot === 'string' && prefs.viewRoot.trim() && isAbsolute(prefs.viewRoot.trim())) roots.add(prefs.viewRoot.trim())
    const cwds = new Set()
    if (sessionId) { const own = store.getSessionCwd(sessionId); if (own) cwds.add(own) }
    for (const cwd of Object.values(prefs.sessionCwds ?? {})) if (typeof cwd === 'string' && cwd.trim()) cwds.add(cwd.trim())
    for (const cwd of cwds) roots.add(join(cwd, 'views'))
    return [...roots]
  }

  function activeViewFilePaths() {
    const paths = []
    try {
      for (const session of Object.values(store.snapshot().sessions ?? {})) {
        for (const view of Object.values(session?.views ?? {})) {
          if (view?.file?.absPath) paths.push(view.file.absPath)
        }
      }
    } catch {}
    return paths
  }

  function cleanupOwnViews(libraryRoot) {
    if (!libraryRoot) return { removed: [], remaining: 0 }
    return pruneOwnViewFiles(libraryRoot, { maxAgeDays: 7, maxFiles: 200, activePaths: activeViewFilePaths() })
  }

  /** Delete only media files referenced by removed view files and no longer referenced anywhere known. */
  function pruneMediaForDeletedViews(sessionId, candidates) {
    if (!candidates || candidates.size === 0) return { removed: [], freedBytes: 0, kept: 0, missing: 0, failed: [] }
    let stateText = ''
    try { stateText = JSON.stringify(store.snapshot()) } catch {}
    const referenced = collectReferencedMedia({ roots: ownLibraryRoots(sessionId), extraTexts: [stateText] })
    const result = pruneMediaFiles({ mediaDir, candidates, referenced })
    if (result.removed.length) log('pruned orphan media:', result.removed.length, 'files, freed bytes:', result.freedBytes)
    if (result.failed.length) log('could not prune some orphan media:', result.failed.length)
    return result
  }

  function collectMediaCacheState(sessionId) {
    let stateText = ''
    try { stateText = JSON.stringify(store.snapshot()) } catch {}
    const referenced = collectReferencedMedia({ roots: ownLibraryRoots(sessionId), extraTexts: [stateText] })
    const files = []
    let entries = []
    try { entries = fs.readdirSync(mediaDir, { withFileTypes: true }) } catch {}
    for (const entry of entries) {
      if (!entry.isFile() || !MEDIA_ANY_PATTERN.test(entry.name)) continue
      try {
        const stat = fs.statSync(join(mediaDir, entry.name))
        files.push({ name: entry.name, size: stat.size, mtimeMs: stat.mtimeMs, referenced: referenced.has(entry.name) })
      } catch {}
    }
    const totals = { totalFiles: files.length, totalBytes: 0, referencedFiles: 0, referencedBytes: 0, orphanFiles: 0, orphanBytes: 0 }
    for (const file of files) {
      totals.totalBytes += file.size
      if (file.referenced) { totals.referencedFiles += 1; totals.referencedBytes += file.size }
      else { totals.orphanFiles += 1; totals.orphanBytes += file.size }
    }
    return { files, referenced, ...totals }
  }

  function viewSummary(view) {
    return {
      name: view.name,
      title: view.title,
      revision: view.revision,
      updatedAt: new Date(view.updatedAt).toISOString(),
      blocks: view.blocks.length,
      kinds: describeView(view),
      interactive: interactiveOf(view.blocks).map(one => ({ id: one.id, type: one.type, required: one.required })),
      submitted: Boolean(view.submission),
      ...fileFields(view),
    }
  }

  function storedViewOrThrow(sessionId, rawName) {
    const name = cleanViewName(rawName)
    const view = store.getView(sessionId, name)
    if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
    return view
  }

  function queryTableView(sessionId, name, options = {}) {
    return queryViewTable(storedViewOrThrow(sessionId, name), options)
  }

  function exportViewArtifact(sessionId, name, options = {}) {
    return buildExport(storedViewOrThrow(sessionId, name), { ...options, mediaDir })
  }

  function buildChangedView(sessionId, args, action) {
    if (typeof args.name !== 'string' || args.name.trim() === '') {
      throw new Error(`action “${action}” 需要 name（视图名称/标签）`)
    }
    const name = cleanViewName(args.name)
    const cwdHint = (typeof args.cwd === 'string' && args.cwd.trim()) ? args.cwd.trim()
      : (typeof args.__cwd === 'string' && args.__cwd.trim() ? args.__cwd.trim() : null)
    if (cwdHint) store.setSessionCwd(sessionId, cwdHint)
    const existing = store.getView(sessionId, name)
    if (action === 'update' && !existing) {
      const names = store.listViews(sessionId).map(one => one.name)
      throw new Error(`本会话没有名为「${name}」的视图，无法 update。${names.length ? '现有视图：' + names.join('、') : '可先用 show 创建。'}`)
    }

    const hasBlocksArg = args.blocks !== undefined
    if (!hasBlocksArg && (action === 'show' || action === 'ask')) {
      throw new Error(`${action} 需要 blocks（视图内容）`)
    }
    if (action === 'update' && !hasBlocksArg && args.title === undefined && args.subtitle === undefined
      && args.width === undefined && args.height === undefined) {
      throw new Error('update 至少需要 title、subtitle、width、height 或 blocks 之一；用 open 只是重开窗口')
    }

    let blocks = existing?.blocks ?? []
    let interactive = interactiveOf(blocks)
    if (hasBlocksArg) {
      const normalized = normalizeOrThrow(args.blocks)
      if (action === 'update' && args.mode === 'append') {
        if (!existing) throw new Error('append 只能用于已有视图')
        if (existing.blocks.length + normalized.blocks.length > 200) throw new Error('视图最多 200 个块')
        const merged = normalizeOrThrow([...existing.blocks, ...normalized.blocks])
        blocks = merged.blocks
        interactive = merged.interactive
      } else {
        blocks = normalized.blocks
        interactive = normalized.interactive
      }
    }
    if (action === 'ask' && interactive.length === 0) {
      throw new Error('ask 需要至少一个交互块（choice / input / judge / match）；如果只是展示数据，请用 show')
    }

    const now = Date.now()
    const startsFresh = action === 'show' || action === 'ask'
    const requestedOwner = (typeof args.__owner === 'string' && args.__owner.trim()) ? args.__owner.trim()
      : (typeof args.owner === 'string' && args.owner.trim() ? args.owner.trim() : null)
    const existingOwner = typeof existing?.owner === 'string' && existing.owner.trim() ? existing.owner.trim() : null
    const owner = action === 'update' && existingOwner ? existingOwner : (requestedOwner || 'external')
    const view = {
      name,
      owner,
      pinned: action === 'update' ? (existing?.pinned === true) : false,
      title: args.title !== undefined
        ? cleanOptionalText(args.title, 'title', 200).trim() || name
        : (existing?.title ?? name),
      subtitle: args.subtitle !== undefined
        ? cleanOptionalText(args.subtitle, 'subtitle', 600)
        : (existing?.subtitle ?? ''),
      blocks,
      width: cleanDimension(args.width, 'width', existing?.width ?? 720, 420, 1600),
      height: cleanDimension(args.height, 'height', existing?.height ?? 600, 320, 1200),
      revision: (existing?.revision ?? 0) + 1,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      submission: startsFresh ? null : (existing?.submission ?? null),
      records: existing?.records ?? null,
      draft: startsFresh ? null : (existing?.draft ?? null),
      reopenable: action === 'update' ? (existing?.reopenable === true) : false,
      handoffEnabled: action === 'update' ? (existing?.handoffEnabled === true) : false,
      handoff: action === 'update' ? (existing?.handoff ?? null) : null,
      assessment: action === 'update' ? (existing?.assessment ?? null) : null,
    }
    if (existing?.file && typeof existing.file.absPath === 'string') view.file = existing.file
    if (owner === 'session-window') {
      viewFileSync.assignViewFile(view, { cwd: cwdHint || store.getSessionCwd(sessionId), prefs: store.prefs() })
    }
    store.putView(sessionId, view)
    if (owner === 'session-window' && view.file?.libraryRoot) {
      try { cleanupOwnViews(view.file.libraryRoot) } catch (error) { log('could not clean own view files:', error?.message ?? error) }
    }
    return view
  }

  function parseViewFileAddress(address) {
    const prefix = 'dsh-resource://file/'
    if (typeof address !== 'string' || !address.startsWith(prefix)) return null
    let rest = address.slice(prefix.length)
    const cut = rest.search(/[?#]/)
    if (cut >= 0) rest = rest.slice(0, cut)
    const parts = rest.split('/')
    const scope = parts.shift()
    const decode = (value) => { try { return decodeURIComponent(value) } catch { return value } }
    if (scope === 'absolute') {
      const unc = parts[0] === '' && parts.length > 1
      if (unc) parts.shift()
      return { scope: 'absolute', absPath: (unc ? '//' : '') + parts.map(decode).join('/') }
    }
    if (scope === 'session') {
      if (parts.length < 2) return null
      const sessionId = decode(parts.shift())
      return { scope: 'session', sessionId, relPath: parts.map(decode).join('/') }
    }
    return null
  }

  function resolveViewFileAddress(address, sessionId) {
    const parsed = parseViewFileAddress(address)
    if (!parsed) throw new Error('无法识别的本地文件地址')
    if (parsed.scope === 'absolute') return parsed.absPath
    const owner = parsed.sessionId || sessionId
    const cwd = store.getSessionCwd(owner) || store.getSessionCwd(sessionId)
    if (!cwd) throw new Error('当前会话没有工作目录，无法把这个文件地址解析成路径')
    return resolve(cwd, parsed.relPath)
  }

  function bindViewFromDocument(sessionId, absPath, doc, mtimeMs) {
    const cwd = store.getSessionCwd(sessionId)
    let baseName = String(doc.name || doc.title || '视图').trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 60) || '视图'
    let name = cleanViewName(baseName)
    let existing = store.getView(sessionId, name)
    if (existing && existing.file?.absPath && resolve(existing.file.absPath) !== resolve(absPath)) {
      for (let i = 2; i < 100; i += 1) {
        const candidate = cleanViewName(baseName.slice(0, 54) + ' ' + i)
        const other = store.getView(sessionId, candidate)
        if (!other) { name = candidate; existing = undefined; break }
        if (other.file?.absPath && resolve(other.file.absPath) === resolve(absPath)) { name = candidate; existing = other; break }
      }
    }
    if (existing && existing.file?.absPath && resolve(existing.file.absPath) === resolve(absPath)) {
      if (existing.file.savedAt !== mtimeMs) {
        existing.file.savedAt = 0
        store.getView(sessionId, existing.name)
      }
      return existing
    }
    if (existing) {
      for (let i = 2; i < 100 && existing; i += 1) {
        name = cleanViewName(baseName.slice(0, 54) + ' ' + i)
        existing = store.getView(sessionId, name)
      }
    }
    const now = Date.now()
    let relPath = null
    if (cwd) {
      const rel = pathRelativeSafe(cwd, absPath)
      if (rel) relPath = rel
    }
    const file = {
      id: typeof doc.id === 'string' && doc.id ? doc.id : Math.random().toString(16).slice(2, 14),
      category: typeof doc.category === 'string' ? doc.category : 'others',
      libraryRoot: cwd ? join(cwd, 'views') : dirname(absPath),
      absPath,
      relPath,
      createdAt: now,
      savedAt: mtimeMs,
    }
    const view = {
      name,
      owner: typeof doc.owner === 'string' && doc.owner ? doc.owner : (doc.assessment?.ext?.owner === 'scene-study' ? 'scene-study' : 'session-window'),
      pinned: doc.pinned === true,
      title: typeof doc.title === 'string' && doc.title ? doc.title : name,
      subtitle: typeof doc.subtitle === 'string' ? doc.subtitle : '',
      blocks: doc.blocks,
      width: Number.isFinite(doc.width) ? Math.max(420, Math.min(1600, Math.round(doc.width))) : 900,
      height: Number.isFinite(doc.height) ? Math.max(320, Math.min(1200, Math.round(doc.height))) : 720,
      revision: Number.isFinite(doc.revision) ? doc.revision : 1,
      createdAt: Number.isFinite(doc.createdAt) ? doc.createdAt : now,
      updatedAt: Number.isFinite(doc.updatedAt) ? doc.updatedAt : now,
      submission: doc.submission ?? null,
      records: doc.records ?? null,
      assessment: doc.assessment ?? null,
      draft: null,
      reopenable: false,
      handoffEnabled: false,
      handoff: null,
      file,
    }
    store.putView(sessionId, view)
    return view
  }

  function pathRelativeSafe(from, to) {
    try {
      const rel = relative(from, to)
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
      return rel.split('\\').join('/')
    } catch { return null }
  }

  async function openViewFileByPath(sessionId, absPath) {
    let doc, mtimeMs
    try {
      const parsed = readViewDocument(absPath)
      doc = parsed.doc
      mtimeMs = parsed.mtimeMs
    } catch (error) {
      throw new Error('无法读取视图文件：' + (error?.message ?? error))
    }
    const view = bindViewFromDocument(sessionId, absPath, doc, mtimeMs)
    await ensureServer()
    const url = windowUrlFor(sessionId, view, 'main')
    if (store.prefs().surface === 'sidebar') {
      return { ok: true, surface: 'sidebar', name: view.name, title: view.title, url, ...fileFields(view) }
    }
    try {
      await launcher.launch(url)
      return { ok: true, surface: 'native', name: view.name, title: view.title, ...fileFields(view) }
    } catch (error) {
      log('native window launch failed for view file; falling back to right sidebar:', error?.message ?? error)
      return { ok: true, surface: 'sidebar', name: view.name, title: view.title, url, fallback: true, ...fileFields(view) }
    }
  }

  async function openViewFileResource(sessionId, address) {
    const absPath = resolveViewFileAddress(address, sessionId)
    return openViewFileByPath(sessionId, absPath)
  }

  /** Flatten the chapters of every video block in a saved view document. */
  function flattenVideoChapters(blocks) {
    const chapters = []
    const walk = (list) => {
      for (const node of Array.isArray(list) ? list : []) {
        if (!node || typeof node !== 'object') continue
        if (typeof node.title !== 'string' || typeof node.time !== 'number' || !Number.isFinite(node.time)) continue
        chapters.push({
          title: node.title.trim(),
          time: Math.max(0, node.time),
          ...(typeof node.note === 'string' && node.note ? { note: node.note } : {}),
        })
        if (Array.isArray(node.children)) walk(node.children)
      }
    }
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!block || block.type !== 'video') continue
      walk(block.chapters)
    }
    return chapters
  }

  /** Saved own view files that contain a video with at least one chapter. */
  function scanVideoViews(sessionId) {
    const roots = ownLibraryRoots(sessionId)
    const seen = new Set()
    const videos = []
    for (const root of roots) {
      for (const entry of scanOwnViewFiles(root)) {
        const key = resolve(entry.absPath).toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        let parsed
        try { parsed = readViewDocument(entry.absPath) } catch { continue }
        const doc = parsed.doc
        const chapters = flattenVideoChapters(doc.blocks)
        if (chapters.length === 0) continue
        videos.push({
          absPath: entry.absPath,
          file: entry.relPath,
          name: typeof doc.name === 'string' && doc.name ? doc.name : entry.name,
          title: typeof doc.title === 'string' && doc.title ? doc.title : entry.title,
          updatedAt: Number.isFinite(doc.updatedAt) ? doc.updatedAt : entry.mtimeMs,
          mtimeMs: entry.mtimeMs,
          chapters,
        })
      }
    }
    return videos.sort((a, b) => (b.updatedAt - a.updatedAt) || (b.mtimeMs - a.mtimeMs))
  }

  /** Open the saved video view containing `chapter` and seek to its time. */
  async function openVideoChapter(sessionId, chapter, preferredAbsPath = '') {
    const videos = scanVideoViews(sessionId)
    const wantedPath = preferredAbsPath ? resolve(preferredAbsPath).toLowerCase() : ''
    const ordered = wantedPath
      ? [
        ...videos.filter(video => resolve(video.absPath).toLowerCase() === wantedPath),
        ...videos.filter(video => resolve(video.absPath).toLowerCase() !== wantedPath),
      ]
      : videos
    let hit = null
    for (const video of ordered) {
      const match = video.chapters.find(one => one.title === chapter)
      if (match) { hit = { video, chapter: match }; break }
    }
    if (!hit) throw new Error(`没有找到包含「${chapter}」章节的视频视图；请确认视频视图已保存且章节标题一致。`)
    const parsed = readViewDocument(hit.video.absPath)
    const view = bindViewFromDocument(sessionId, hit.video.absPath, parsed.doc, parsed.mtimeMs)
    const opened = await openWindowFor(sessionId, view, 'main', { title: hit.chapter.title, seek: hit.chapter.time })
    return {
      ok: true, action: 'video-open', chapter: hit.chapter.title, time: hit.chapter.time,
      name: view.name, title: view.title, surface: opened?.surface || 'native', ...fileFields(view),
    }
  }

  const viewService = createViewService({
  store, buildChangedView, openWindowFor, cleanViewName, cleanWindowName, viewSummary, resolvePending, log,
    queryTable: queryTableView, exportView: exportViewArtifact,
  })
  const viewServiceSymbol = Symbol.for('dsh.interactive-session.view-service')
  globalThis[viewServiceSymbol] = viewService.api
  ctx.effect(() => () => { if (globalThis[viewServiceSymbol] === viewService.api) delete globalThis[viewServiceSymbol] }, 'session-window: internal view service')


  const tool = {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    host: 'independent',
    async execute(args, exec) {
    if (disposed) throw new Error('交互式会话插件已经停止。')
      if (typeof args !== 'object' || args === null) throw new Error('session_view 需要对象参数')
      const action = args.action
      if (!ACTIONS.includes(action)) throw new Error(`未知 action：${JSON.stringify(action)}；可用：${ACTIONS.join(' / ')}`)
      const windowName = cleanWindowName(args.window)

      const agent = exec.agent
      const sessionId = agent?.session?.id ?? agent?.id
      if (!sessionId) throw new Error('session_view 需要在会话内调用')
      const cwdHint = agentCwd(agent)
      if (cwdHint) store.setSessionCwd(sessionId, cwdHint)

      if (action === 'list') {
        return { ok: true, action, views: store.listViews(sessionId).map(one => {
          const full = store.getView(sessionId, one.name)
          return {
            name: one.name, title: one.title, revision: one.revision,
            blocks: full.blocks.length, kinds: describeView(full), submitted: Boolean(full.submission),
            attempts: full.records?.attempts?.length ?? 0,
            ...fileFields(full),
          }
        }) }
      }

      if (action === 'history') {
        const name = cleanViewName(args.name)
        const view = store.getView(sessionId, name)
        if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
        const records = view.records ?? { attempts: [], wrong: {} }
        const wrong = Object.entries(records.wrong ?? {}).map(([id, info]) => {
          const block = view.blocks.find(one => one.id === id && INTERACTIVE_TYPES.has(one.type))
          if (!block) return null
          return {
            id, label: block.label, type: block.type, wrongCount: info.count ?? 0,
            lastAt: info.lastAt ? new Date(info.lastAt).toISOString() : null,
            answer: block.answer, ...(block.explanation !== undefined ? { explanation: block.explanation } : {}),
            ...(block.chapter !== undefined ? { chapter: block.chapter } : {}),
          }
        }).filter(Boolean)
        return {
          ok: true, action, name, ...fileFields(view),
          attempts: (records.attempts ?? []).map(one => ({
            ...one, at: one.at ? new Date(one.at).toISOString() : null,
          })),
          wrong,
        }
      }

      if (action === 'answers') {
        const name = cleanViewName(args.name)
        const view = store.getView(sessionId, name)
        if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
        if (!view.submission) {
          return {
            ok: true, action, name, title: view.title, submitted: false,
            ...(view.draft ? { draft: view.draft } : {}),
            ...fileFields(view),
            awaiting: isAwaiting(sessionId, name), message: '用户尚未提交这个视图。',
          }
        }
        const result = {
          ok: true, action, name, title: view.title, submitted: true,
          ...fileFields(view),
          submittedAt: new Date(view.submission.at).toISOString(),
          answers: view.submission.answers,
          ...(view.submission.note ? { note: view.submission.note } : {}),
          ...(view.submission.grading ? { grading: view.submission.grading } : {}),
          awaiting: isAwaiting(sessionId, name),
        }
        if (view.handoff) store.setHandoff(sessionId, name, null)
        return result
      }

      if (action === 'open') {
        const name = cleanViewName(args.name)
        const view = store.getView(sessionId, name)
        if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
        ensureViewFile(sessionId, view, cwdHint)
        await openWindowFor(sessionId, view, windowName)
        return { ok: true, action, name, title: view.title, ...fileFields(view), message: `已打开视图「${name}」的窗口。` }
      }

      if (action === 'close') {
        const name = cleanViewName(args.name)
        const view = store.getView(sessionId, name)
        if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
        resolvePending(sessionId, name, {
          ok: true, action: 'ask', name, submitted: false, reason: 'view_closed',
          message: '视图已关闭，未收到提交。',
        })
        store.removeView(sessionId, name)
        return { ok: true, action, name, message: `已关闭视图「${name}」并移除它的窗口。` }
      }

      if (action === 'import') {
        const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
        if (!rawPath) throw new Error('import 需要 path（.docx 或 .pptx 文件路径）')
        const baseCwd = cwdHint || store.getSessionCwd(sessionId) || null
        const absPath = isAbsolute(rawPath) ? rawPath : (baseCwd ? resolve(baseCwd, rawPath) : resolve(rawPath))
        const fileExt = extname(absPath).toLowerCase()
        if (!['.doc', '.docx', '.ppt', '.pptx'].includes(fileExt)) throw new Error('import 支持 .doc/.docx/.ppt/.pptx；其他格式暂不支持')
        const parsed = await importOfficeDocument({ filePath: absPath, home, log, officeKit: ctx.get?.('officeKit'), sessionId })
        try {
        const defaultName = basename(absPath, fileExt).slice(0, 60)
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : defaultName
        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : (typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : defaultName)
        const view = buildChangedView(sessionId, {
          ...args, name, title, blocks: parsed.blocks,
          ...(args.subtitle !== undefined ? { subtitle: args.subtitle } : parsed.subtitle ? { subtitle: parsed.subtitle } : {}),
          width: args.width !== undefined ? args.width : (parsed.kind === 'pptx' ? 1060 : 900),
          height: args.height !== undefined ? args.height : (parsed.kind === 'pptx' ? 760 : 800),
          ...(baseCwd ? { __cwd: baseCwd } : {}),
          __owner: 'session-window',
        }, 'show')
        try {
          await openWindowFor(sessionId, view, windowName)
        } catch (error) {
          throw new Error(`视图「${view.name}」已保存，但窗口打开失败：${error?.message ?? error}`)
        }
        return {
          ok: true, action: 'import', name: view.name, title: view.title, revision: view.revision, created: true,
          blocks: view.blocks.length, kinds: describeView(view), window: windowName, ...fileFields(view),
          sourcePath: absPath, kind: parsed.kind, sourceFormat: fileExt.slice(1), converted: Boolean(parsed.convertedFrom),
          fallbackPages: Array.isArray(parsed.fallbackPages) ? parsed.fallbackPages : [],
          warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
          message: `已把 ${basename(absPath)} 导入为视图「${view.name}」。`,
        }
        } finally {
          if (parsed.imageDir) { try { fs.rmSync(parsed.imageDir, { recursive: true, force: true }) } catch {} }
        }
      }

      if (action === 'table-query') {
        const name = cleanViewName(args.name)
        const view = storedViewOrThrow(sessionId, name)
        const result = queryViewTable(view, args)
        return {
          ok: true, action, name, title: view.title, ...fileFields(view),
          blockIndex: result.blockIndex, table: result.table, tableCount: result.tableCount,
          caption: view.blocks[result.blockIndex]?.caption ?? '',
          columns: result.columns, rows: result.rows,
          totalRows: result.totalRows, matchedRows: result.matchedRows, returned: result.returned,
          offset: result.offset, limit: result.limit, sort: result.sort, filters: result.filters,
        }
      }

      if (action === 'export') {
        const name = cleanViewName(args.name)
        const view = storedViewOrThrow(sessionId, name)
        const artifact = buildExport(view, { ...args, mediaDir })
        const written = writeExportArtifact(artifact, { pathArg: args.path, cwd: cwdHint || store.getSessionCwd(sessionId) })
        return {
          ok: true, action, name, title: view.title, format: artifact.format, filename: artifact.filename, mime: artifact.mime, ...written,
          ...(artifact.rows !== undefined ? {
            rows: artifact.rows, matchedRows: artifact.matchedRows, totalRows: artifact.totalRows,
            blockIndex: artifact.blockIndex, table: artifact.table, sort: artifact.sort, filters: artifact.filters,
          } : {}),
        }
      }

      // show / update / ask
      const view = buildChangedView(sessionId, { ...args, ...(cwdHint ? { __cwd: cwdHint } : {}), __owner: 'session-window' }, action)
      const interactive = interactiveOf(view.blocks)

      if (action === 'ask') {
        if (args.wait !== true) {
          view.handoffEnabled = true
          store.putView(sessionId, view)
          try {
            await openWindowFor(sessionId, view, windowName)
          } catch (error) {
            throw new Error(`视图「${view.name}」已保存，但窗口打开失败：${error?.message ?? error}`)
          }
          return {
            ok: true, action, name: view.name, title: view.title, revision: view.revision,
            handoff: true, window: windowName, interactive: interactive.map(one => ({ id: one.id, type: one.type, required: one.required, ...(one.graded ? { graded: true, points: one.points } : {}) })),
            ...fileFields(view),
            message: `已打开「${view.name}」。这不是提交：用户在窗口里作答并点「完成答题」后，答卷会挂在会话输入区下方（可反复点开重看、修改）；用户把答卷引用进输入框并发送消息时，才用 action:"answers" 读取答案、成绩和说明。`,
          }
        }
        const pending = registerPending(sessionId, view.name, exec.signal)
        try {
          await openWindowFor(sessionId, view, windowName)
        } catch (error) {
          pending.reject(new Error(`视图已保存，但窗口打开失败：${error?.message ?? error}`))
        }
        return await pending.promise
      }

      try {
        await openWindowFor(sessionId, view, windowName)
      } catch (error) {
        throw new Error(`视图「${view.name}」已保存，但窗口打开失败：${error?.message ?? error}`)
      }
      return {
        ok: true,
        action,
        name: view.name,
        title: view.title,
        revision: view.revision,
        created: view.revision === 1,
        blocks: view.blocks.length,
        kinds: describeView(view),
        window: windowName,
        ...fileFields(view),
        interactive: interactive.map(one => ({ id: one.id, type: one.type, required: one.required, ...(one.graded ? { graded: true, points: one.points } : {}) })),
        message: action === 'show'
          ? `已打开视图「${view.name}」。后续用 name 引用它。`
          : `已更新视图「${view.name}」。`,
      }
    },
  }

  // Interactive strategies are ordinary prompt sections: the platform never
  // modifies model output, tool-call decisions or message history. If the
  // resolved strategy is empty/disabled, this section contributes no text.
  ctx.systemPrompt.section({
    // Runs after preset-scene's scene section (650) so a scene scope provider
    // can see that the current session belongs to a scene preset.
    name: 'session-window:interactive-strategy', order: 660, interpolate: false,
    text: context => {
      try {
        const sessionId = typeof context?.session?.id === 'string' ? context.session.id : ''
        const resolved = platform.resolveStrategy({ sessionId })
        return resolved.strategy && typeof resolved.strategy.prompt === 'string' ? resolved.strategy.prompt : ''
      } catch (error) { log('could not resolve interactive strategy:', error?.message ?? error); return '' }
    },
  })

  ctx.tools.register(tool)

  // ---- same-origin control used by the in-chat tool card and theme sync ----
  ctx.inject(['webServer'], (httpCtx) => {
    ctx.effect(() => {
      let dispose = null
      try {
        dispose = httpCtx.webServer.register({
          kind: 'exact',
          path: ROUTE,
          auth: 'required',
          handler: async (req, res) => {
            const json = (status, payload) => {
              const body = JSON.stringify(payload)
              res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
              res.end(body)
            }
            try {
              const url = new URL(req.url ?? ROUTE, 'http://localhost')
              if (req.method !== 'POST') return json(405, { ok: false, error: 'method not allowed' })
              const origin = req.headers.origin
              if (origin !== undefined && origin !== '' && new URL(origin).host !== String(req.headers.host ?? '')) {
                return json(403, { ok: false, error: 'forbidden' })
              }
              const body = await readJson(req, 1024 * 1024)
              if (typeof body.action === 'string' && (body.action.startsWith('platform-') || body.action === 'strategy-export' || body.action === 'strategy-import')) await refreshPresetRoster()
              const platformSnapshot = () => ({ ok: true, platform: platform.describe({ sessionId: typeof body.sessionId === 'string' ? body.sessionId : '' }), prefs: publicPrefs() })
              if (body.action === 'platform-get') return json(200, platformSnapshot())
              if (body.action === 'platform-settings') {
                platform.updateSettings(body.settings)
                return json(200, platformSnapshot())
              }
              if (body.action === 'strategy-create') {
                const created = platform.createUserStrategy(body.strategy)
                return json(200, { ...platformSnapshot(), created: { id: created.id } })
              }
              if (body.action === 'strategy-update') {
                if (typeof body.id !== 'string') return json(400, { ok: false, error: '缺少策略 id' })
                platform.updateUserStrategy(body.id, body.patch)
                return json(200, platformSnapshot())
              }
              if (body.action === 'strategy-delete') {
                if (typeof body.id !== 'string') return json(400, { ok: false, error: '缺少策略 id' })
                const result = platform.deleteUserStrategy(body.id)
                return json(200, { ...platformSnapshot(), cleared: result.cleared === true })
              }
              if (body.action === 'strategy-enable') {
                if (typeof body.id !== 'string') return json(400, { ok: false, error: '缺少策略 id' })
                platform.setStrategyEnabled(body.id, body.enabled)
                return json(200, platformSnapshot())
              }
              if (body.action === 'strategy-export') {
                return json(200, { ok: true, export: platform.api.exportUserStrategies(Array.isArray(body.ids) ? body.ids : undefined) })
              }
              if (body.action === 'strategy-import') {
                const result = platform.api.importUserStrategies(body.payload)
                return json(200, { ...platformSnapshot(), imported: result })
              }
              if (body.action === 'platform-bind') {
                platform.api.bindStrategy(body.target, body.strategyId)
                return json(200, platformSnapshot())
              }
              if (body.action === 'platform-unbind') {
                platform.api.clearBinding(body.target)
                return json(200, platformSnapshot())
              }
              if (body.action === 'window-prefs-get') {
                return json(200, { ok: true, prefs: publicPrefs() })
              }
              if (body.action === 'window-prefs-set') {
                const raw = body.prefs
                if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return json(400, { ok: false, error: 'prefs 必须是对象' })
                const patch = {}
                if (raw.surface !== undefined) {
                  if (raw.surface !== 'popup-first' && raw.surface !== 'sidebar') return json(400, { ok: false, error: 'surface 只能是 popup-first 或 sidebar' })
                  patch.surface = raw.surface
                }
                if (raw.viewRoot !== undefined) {
                  if (typeof raw.viewRoot !== 'string') return json(400, { ok: false, error: 'viewRoot 必须是字符串' })
                  const trimmed = raw.viewRoot.trim()
                  if (trimmed && !isAbsolute(trimmed)) return json(400, { ok: false, error: '视图目录必须是绝对路径（或留空恢复默认）' })
                  patch.viewRoot = trimmed
                }
                if (Object.keys(patch).length === 0) return json(400, { ok: false, error: '没有可保存的窗口设置' })
                store.setPrefs(patch)
                return json(200, { ok: true, prefs: publicPrefs() })
              }
              if (body.action === 'views-files-list') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const roots = ownLibraryRoots(sessionId)
                const active = new Set(activeViewFilePaths().map(p => resolve(p).toLowerCase()))
                const files = roots.flatMap(root => scanOwnViewFiles(root).map(entry => ({
                  ...entry,
                  root,
                  active: active.has(resolve(entry.absPath).toLowerCase()),
                }))).sort((a, b) => a.mtimeMs - b.mtimeMs)
                return json(200, { ok: true, files, roots, root: roots.join('；'), policy: { maxAgeDays: 7, maxFiles: 200 } })
              }
              if (body.action === 'session-views-list') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const views = sessionId ? store.listViews(sessionId).map(one => {
                  const full = store.getView(sessionId, one.name)
                  return {
                    name: one.name, title: one.title || one.name, kinds: describeView(full),
                    blocks: full.blocks.length, submitted: Boolean(full.submission), attempts: full.records?.attempts?.length ?? 0,
                    ...fileFields(full),
                  }
                }) : []
                return json(200, { ok: true, views })
              }
              if (body.action === 'video-chapters-list') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const videos = scanVideoViews(sessionId).map(video => ({
                  absPath: video.absPath, file: video.file, name: video.name, title: video.title,
                  updatedAt: video.updatedAt, chapters: video.chapters,
                }))
                return json(200, { ok: true, videos })
              }
              if (body.action === 'video-open') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                if (!sessionId) return json(400, { ok: false, error: 'sessionId is required' })
                const chapter = typeof body.chapter === 'string' ? body.chapter.trim() : ''
                if (!chapter) return json(400, { ok: false, error: 'chapter is required' })
                try {
                  const result = await openVideoChapter(sessionId, chapter, typeof body.absPath === 'string' ? body.absPath : '')
                  return json(200, result)
                } catch (error) {
                  return json(404, { ok: false, error: String(error?.message ?? error) })
                }
              }
              if (body.action === 'views-media-stats') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const stats = collectMediaCacheState(sessionId)
                const { files, referenced, ...totals } = stats
                return json(200, { ok: true, dir: mediaDir, ...totals })
              }
              if (body.action === 'views-media-cleanup') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const before = collectMediaCacheState(sessionId)
                const candidates = before.files.filter(file => !file.referenced).map(file => file.name)
                const result = pruneMediaFiles({ mediaDir, candidates, referenced: before.referenced })
                const after = collectMediaCacheState(sessionId)
                const { files, referenced, ...totals } = after
                if (result.removed.length) log('pruned orphan media via settings:', result.removed.length, 'files, freed bytes:', result.freedBytes)
                return json(200, { ok: true, dir: mediaDir, removed: result.removed.length, freedBytes: result.freedBytes, ...totals })
              }
              if (body.action === 'views-cleanup') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const roots = ownLibraryRoots(sessionId)
                if (roots.length === 0) return json(400, { ok: false, error: '没有可用的视图目录' })
                const candidateMedia = collectMediaRefsFromRoots(roots)
                const removed = []
                let remaining = 0
                for (const root of roots) {
                  const result = cleanupOwnViews(root)
                  removed.push(...result.removed)
                  remaining += result.remaining
                }
                const media = pruneMediaForDeletedViews(sessionId, candidateMedia)
                return json(200, { ok: true, removed, remaining, roots, mediaRemoved: media.removed.length, mediaFreedBytes: media.freedBytes })
              }
              if (body.action === 'view-file-pin' || body.action === 'view-file-delete') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const roots = ownLibraryRoots(sessionId)
                if (roots.length === 0) return json(400, { ok: false, error: '没有可用的视图目录' })
                const target = typeof body.absPath === 'string' ? resolve(body.absPath).toLowerCase() : ''
                let entry = null
                for (const root of roots) {
                  const found = scanOwnViewFiles(root).find(file => resolve(file.absPath).toLowerCase() === target)
                  if (found) { entry = found; break }
                }
                if (!entry) return json(404, { ok: false, error: '只能管理交互式会话插件自己的视图文件' })
                if (body.action === 'view-file-delete') {
                  if (activeViewFilePaths().some(path => resolve(path).toLowerCase() === target)) {
                    return json(409, { ok: false, error: '这个视图正在会话中使用，请先关闭视图再删除文件。' })
                  }
                  let candidateMedia = new Set()
                  try { candidateMedia = extractMediaRefs(fs.readFileSync(entry.absPath, 'utf8')) } catch {}
                  fs.rmSync(entry.absPath, { force: true })
                  const media = pruneMediaForDeletedViews(sessionId, candidateMedia)
                  return json(200, { ok: true, deleted: entry.relPath, mediaRemoved: media.removed.length, mediaFreedBytes: media.freedBytes })
                }
                const doc = validateViewDocument(JSON.parse(fs.readFileSync(entry.absPath, 'utf8')))
                doc.pinned = body.pinned === true
                const temp = entry.absPath + '.tmp-' + process.pid + '-' + Date.now()
                fs.writeFileSync(temp, JSON.stringify(doc, null, 2), 'utf8')
                fs.renameSync(temp, entry.absPath)
                for (const session of Object.values(store.snapshot().sessions ?? {})) {
                  for (const view of Object.values(session?.views ?? {})) {
                    if (view?.file?.absPath && resolve(view.file.absPath).toLowerCase() === target) {
                      view.pinned = doc.pinned
                      try { view.file.savedAt = fs.statSync(entry.absPath).mtimeMs } catch {}
                    }
                  }
                }
                return json(200, { ok: true, absPath: entry.absPath, pinned: doc.pinned })
              }
              if (body.action === 'open-file') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                if (!sessionId) return json(400, { ok: false, error: 'sessionId is required' })
                const result = await openViewFileResource(sessionId, body.address)
                return json(200, result)
              }
              if (body.action === 'view-file-open') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const roots = ownLibraryRoots(sessionId)
                if (roots.length === 0) return json(400, { ok: false, error: '没有可用的视图目录' })
                const target = typeof body.absPath === 'string' ? resolve(body.absPath).toLowerCase() : ''
                let entry = null
                for (const root of roots) {
                  const found = scanOwnViewFiles(root).find(file => resolve(file.absPath).toLowerCase() === target)
                  if (found) { entry = found; break }
                }
                if (!entry) return json(404, { ok: false, error: '只能打开交互式会话插件自己的视图文件' })
                try {
                  const result = await openViewFileByPath(sessionId, entry.absPath)
                  return json(200, { ...result, sessionId })
                } catch (error) {
                  return json(500, { ok: false, error: String(error?.message ?? error) })
                }
              }
              if (body.action === 'sidebar-closed') {
                windowClosed({ session: typeof body.sessionId === 'string' ? body.sessionId : '', view: typeof body.name === 'string' ? body.name : '' })
                return json(200, { ok: true })
              }
              if (body.action === 'theme') {
                store.setTheme(body.theme)
                return json(200, { ok: true })
              }
              if (body.action === 'media') {
                const name = String(body.name ?? body.src ?? '').replace(/^\/media\//, '')
                if (!MEDIA_FILE_PATTERN.test(name)) return json(400, { ok: false, error: '无效的媒体文件名' })
                let content
                try { content = fs.readFileSync(join(mediaDir, name)) } catch { return json(404, { ok: false, error: '图片缓存文件不存在' }) }
                const ext = name.slice(name.lastIndexOf('.') + 1)
                const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : ext === 'bmp' ? 'image/bmp' : 'image/jpeg'
                return json(200, { ok: true, src: `data:${mime};base64,${content.toString('base64')}` })
              }
              if (body.action === 'handoff-auto-filled') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const name = typeof body.name === 'string' ? body.name : ''
                const view = store.getView(sessionId, name)
                if (!view || !view.handoff) return json(404, { ok: false, error: '没有待处理的答卷' })
                if (body.at !== undefined && view.handoff.at !== body.at) return json(409, { ok: false, error: '答卷已更新，忽略旧的自动填充确认' })
                if (view.handoff.autoFilled !== true) {
                  store.setHandoff(sessionId, name, { ...view.handoff, autoFilled: true })
                }
                return json(200, { ok: true })
              }
              if (body.action === 'pending') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                if (!sessionId) return json(400, { ok: false, error: 'sessionId is required' })
                const prefix = sessionId + KEY_SEP
                const items = []
                for (const key of pendingAsks.keys()) {
                  if (!key.startsWith(prefix)) continue
                  const viewName = key.slice(prefix.length)
                  const view = store.getView(sessionId, viewName)
                  if (view) items.push({ name: viewName, title: view.title || view.name, state: 'working' })
                }
                const seen = new Set(items.map(item => item.name))
                for (const summary of store.listViews(sessionId)) {
                  if (seen.has(summary.name)) continue
                  const view = store.getView(sessionId, summary.name)
                  if (!view) continue
                  if (view.submission && view.handoff) {
                    const item = {
                      name: view.name, title: view.title || view.name, state: 'handoff',
                      at: view.handoff.at, autoFilled: view.handoff.autoFilled === true,
                    }
                    if (typeof view.submission.grading?.score === 'number') {
                      item.score = view.submission.grading.score
                      item.maxScore = view.submission.grading.maxScore
                    }
                    items.push(item)
                    // Persist the one-shot auto-fill claim on the host before
                    // answering this poll. The client receiving autoFilled:false
                    // inserts the citation once; any remount/switch gets true and
                    // never re-adds text the user cleared in the meantime.
                    if (item.autoFilled !== true) {
                      store.setHandoff(sessionId, view.name, { ...view.handoff, autoFilled: true })
                    }
                  } else if (!view.submission && (view.reopenable || view.handoffEnabled)) {
                    items.push({ name: view.name, title: view.title || view.name, state: 'open' })
                  }
                }
                const requests = [...(surfaceRequests.get(sessionId)?.values() ?? [])]
                if (requests.length > 0) surfaceRequests.delete(sessionId)
                return json(200, { ok: true, items, surfaceRequests: requests, prefs: publicPrefs() })
              }
              if (body.action === 'dismiss-pending') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const name = cleanViewName(body.name)
                if (!store.dismissPending(sessionId, name)) return json(404, { ok: false, error: '这个待办已经不存在了。' })
                return json(200, { ok: true, name })
              }
              if (body.action === 'open') {
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                const name = cleanViewName(body.name)
                const view = store.getView(sessionId, name)
                if (!view) return json(404, { ok: false, error: '这个视图已经不存在了。' })
                await openWindowFor(sessionId, view, cleanWindowName(body.window))
                return json(200, { ok: true })
              }
              return json(400, { ok: false, error: 'unknown action' })
            } catch (error) {
              json(400, { ok: false, error: String(error?.message ?? error) })
            }
          },
        })
      } catch (error) {
        log('could not register the browser route:', error?.message ?? error)
      }
      return () => {
        try { dispose?.() } catch (error) { log('browser route disposal failed:', error?.message ?? error) }
      }
    })
  })

  ctx.effect(() => () => {
    disposed = true
    rejectAllPending('交互式会话插件已经停止。')
    try { launcher.shutdown() } catch {}
    try { serverPromise?.then((server) => server.stop()).catch(() => {}) } catch {}
  })

  // ---- loopback server callbacks ----

  async function submitAnswers(body) {
    if (typeof body !== 'object' || body === null) throw new RequestError(400, '提交内容无效')
    const sessionId = typeof body.session === 'string' ? body.session : ''
    const name = typeof body.view === 'string' ? body.view : ''
    const view = store.getView(sessionId, name)
    if (!view) throw new RequestError(404, '视图不存在或已关闭')
    const now = Date.now()
    const assessment = view.assessment ?? null
    const deadlineAt = typeof assessment?.deadlineAt === 'number' ? assessment.deadlineAt : null
    const deadlinePassed = Boolean(deadlineAt && now > deadlineAt + 2000)
    if (deadlinePassed && view.submission) {
      // A timed-out auto-submit retry after the first request actually landed
      // is idempotent: never grade or record another attempt.
      return {
        at: view.submission.at, delivered: false, awaiting: isAwaiting(sessionId, name), alreadySubmitted: true,
        ...(view.handoffEnabled ? { handoff: true } : {}),
        ...(view.submission.note ? { note: view.submission.note } : {}),
        ...(view.submission.grading ? { grading: view.submission.grading } : {}),
      }
    }
    const allowIncomplete = body.force === true || deadlinePassed
    if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') {
      throw new RequestError(400, 'note 必须是字符串')
    }
    const note = typeof body.note === 'string' ? body.note.trim() : ''
    if (note.length > 1000) throw new RequestError(400, '补充说明最多 1000 字')
    let answers = body.answers
    if (deadlinePassed && body.auto !== true && view.draft?.answers && typeof view.draft.answers === 'object' && !Array.isArray(view.draft.answers)) {
      // Manual late requests settle only the last server-saved draft; the
      // client is locked at the deadline and automatic retries send that same
      // frozen answer set explicitly.
      answers = view.draft.answers
    }
    if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) {
      throw new RequestError(400, 'answers 必须是对象')
    }
    const clean = {}
    for (const block of view.blocks) {
      if (!INTERACTIVE_TYPES.has(block.type)) continue
      // `null` is the explicit "不回答" (abstain) sentinel: it satisfies a
      // required question without providing an answer. Grading treats it as
      // unanswered (zero points), while surveys can record it as skipped.
      if (answers[block.id] === null) {
        clean[block.id] = null
        continue
      }
      if (block.type === 'choice') {
        const raw = answers[block.id]
        if (raw !== undefined && !Array.isArray(raw)) throw new RequestError(400, `「${block.label}」的答案格式不正确`)
        const arr = raw === undefined ? [] : [...new Set(raw.map(String))]
        const allowed = new Set(block.options.map(option => option.value))
        if (arr.some(value => !allowed.has(value))) throw new RequestError(400, `「${block.label}」里选了不存在的选项`)
        if (!block.multiple && arr.length > 1) throw new RequestError(400, `「${block.label}」是单选题，只能选一个`)
        if (block.required && arr.length === 0 && !allowIncomplete) throw new RequestError(400, `必答项未作答：${block.label}`)
        clean[block.id] = arr
      } else if (block.type === 'input') {
        const raw = answers[block.id]
        if (raw !== undefined && typeof raw !== 'string') throw new RequestError(400, `「${block.label}」的答案格式不正确`)
        const text = raw ?? ''
        if (block.maxLength !== undefined && text.length > block.maxLength) {
          throw new RequestError(400, `「${block.label}」超过了 ${block.maxLength} 个字符`)
        }
        if (block.required && text.trim() === '' && !allowIncomplete) throw new RequestError(400, `必答项未作答：${block.label}`)
        clean[block.id] = text
      } else if (block.type === 'judge') {
        const raw = answers[block.id]
        if (raw !== undefined && raw !== null && typeof raw !== 'boolean') {
          throw new RequestError(400, `「${block.label}」的答案格式不正确：judge 需要 true 或 false`)
        }
        if (block.required && typeof raw !== 'boolean' && !allowIncomplete) {
          throw new RequestError(400, `必答项未作答：${block.label}`)
        }
        clean[block.id] = typeof raw === 'boolean' ? raw : null
      } else if (block.type === 'match') {
        const raw = answers[block.id]
        if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
          throw new RequestError(400, `「${block.label}」的答案格式不正确：match 需要对象`)
        }
        const given = raw && typeof raw === 'object' ? raw : {}
        const leftValues = new Set(block.left.map(one => one.value))
        const rightValues = new Set(block.right.map(one => one.value))
        const cleaned = {}
        for (const [leftValue, rightValue] of Object.entries(given)) {
          if (!leftValues.has(leftValue)) throw new RequestError(400, `「${block.label}」里出现了不存在的左侧项`)
          if (typeof rightValue !== 'string' || !rightValues.has(rightValue)) {
            throw new RequestError(400, `「${block.label}」里选了不存在的匹配项`)
          }
          cleaned[leftValue] = rightValue
        }
        const complete = block.left.every(one => typeof cleaned[one.value] === 'string')
        if (block.required && !complete && !allowIncomplete) {
          throw new RequestError(400, `必答项未完成：${block.label}`)
        }
        clean[block.id] = cleaned
      }
    }

    const at = Date.now()
    const grading = gradeAnswers(view.blocks, clean)
    if (grading) {
      const byChapter = new Map()
      for (const item of grading.items) {
        if (item.correct !== true && item.correct !== false) continue
        const chapter = item.chapter ?? '未分章'
        const entry = byChapter.get(chapter) ?? { chapter, score: 0, maxScore: 0, correctCount: 0, totalCount: 0 }
        entry.score += item.correct ? item.points : 0
        entry.maxScore += item.points
        entry.correctCount += item.correct ? 1 : 0
        entry.totalCount += 1
        byChapter.set(chapter, entry)
      }
      grading.chapters = [...byChapter.values()]
    }
    const submission = { at, answers: clean, ...(note ? { note } : {}), ...(grading ? { grading } : {}) }
    store.setSubmission(sessionId, name, submission)
    store.setDraft(sessionId, name, null)
    store.setReopenable(sessionId, name, false)
    if (grading) {
      const previous = view.records ?? { attempts: [], wrong: {} }
      const attempts = [
        ...(previous.attempts ?? []),
        { at, score: grading.score, maxScore: grading.maxScore, correctCount: grading.correctCount, totalCount: grading.totalCount },
      ].slice(-50)
      const wrong = { ...(previous.wrong ?? {}) }
      const interactiveIds = new Set(view.blocks.filter(block => INTERACTIVE_TYPES.has(block.type)).map(block => block.id))
      for (const id of Object.keys(wrong)) if (!interactiveIds.has(id)) delete wrong[id]
      for (const item of grading.items) {
        if (item.correct !== true && item.correct !== false) continue
        if (item.correct) delete wrong[item.id]
        else wrong[item.id] = { count: (wrong[item.id]?.count ?? 0) + 1, lastAt: at }
      }
      store.setRecords(sessionId, name, { attempts, wrong, updatedAt: at })
    }
    viewService.emitSubmitted({
      sessionId, viewName: name, viewTitle: view.title, at, answers: clean,
      ...(note ? { note } : {}), ...(grading ? { grading } : {}), blocks: view.blocks,
      ...(assessment ? { assessment } : {}),
    })
    const pending = pendingAsks.get(keyOf(sessionId, name))
    const delivered = pending !== undefined && pending.size > 0
    const handoff = view.handoffEnabled === true && !delivered
    if (handoff) {
      store.setHandoff(sessionId, name, {
        at,
        autoFilled: false,
        ...(grading ? { score: grading.score, maxScore: grading.maxScore } : {}),
      })
    }
    if (delivered) {
      resolvePending(sessionId, name, {
        ok: true, action: 'ask', name, title: view.title,
        submitted: true, submittedAt: new Date(at).toISOString(), answers: clean,
        ...(note ? { note } : {}),
        ...(grading ? { grading } : {}),
      })
    }
    return { at, delivered, awaiting: isAwaiting(sessionId, name), ...(handoff ? { handoff: true } : {}), ...(note ? { note } : {}), ...(grading ? { grading } : {}) }
  }

  function saveDraft(body) {
    if (typeof body !== 'object' || body === null) throw new RequestError(400, '草稿内容无效')
    const sessionId = typeof body.session === 'string' ? body.session : ''
    const name = typeof body.view === 'string' ? body.view : ''
    const view = store.getView(sessionId, name)
    if (!view) throw new RequestError(404, '视图不存在或已关闭')
    if (view.submission) return { saved: false, reason: 'already_submitted' }
    if (typeof body.answers !== 'object' || body.answers === null || Array.isArray(body.answers)) {
      throw new RequestError(400, '草稿 answers 必须是对象')
    }
    if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') {
      throw new RequestError(400, '草稿 note 必须是字符串')
    }
    const answers = {}
    for (const block of view.blocks) {
      if (!INTERACTIVE_TYPES.has(block.type)) continue
      if (Object.hasOwn(body.answers, block.id)) answers[block.id] = body.answers[block.id]
    }
    const note = typeof body.note === 'string' ? body.note.slice(0, 1000) : ''
    if (view.draft && view.draft.note === note && JSON.stringify(view.draft.answers) === JSON.stringify(answers)) {
      return { saved: false, reason: 'unchanged' }
    }
    store.setDraft(sessionId, name, { answers, note, at: Date.now() })
    return { saved: true, at: Date.now() }
  }

  function resolvePendingReview(body) {
    if (typeof body !== 'object' || body === null) throw new RequestError(400, '复核内容无效')
    const sessionId = typeof body.session === 'string' ? body.session : ''
    const name = typeof body.view === 'string' ? body.view : ''
    const view = store.getView(sessionId, name)
    if (!view) throw new RequestError(404, '视图不存在或已关闭')
    const grading = view.submission?.grading
    if (!grading || !Array.isArray(grading.items)) throw new RequestError(400, '请先提交答卷，再复核模糊题')
    const id = typeof body.id === 'string' ? body.id : ''
    const item = grading.items.find(one => one.id === id)
    if (!item) throw new RequestError(400, '找不到要复核的题目')
    if (item.pendingReview !== true || item.correct !== null) throw new RequestError(400, '这道题已经复核过了')
    if (body.decision !== 'correct' && body.decision !== 'wrong') throw new RequestError(400, 'decision 必须是 correct 或 wrong')
    const at = Date.now()
    const points = item.points ?? 1
    item.correct = body.decision === 'correct'
    item.pendingReview = false
    item.reviewedBy = 'self'
    item.reviewedAt = at
    const autoItems = grading.items.filter(one => one.correct === true || one.correct === false)
    const pendingItems = grading.items.filter(one => one.correct === null || one.pendingReview === true)
    grading.score = autoItems.filter(one => one.correct === true).reduce((sum, one) => sum + (one.points ?? 1), 0)
    grading.maxScore = autoItems.reduce((sum, one) => sum + (one.points ?? 1), 0)
    grading.correctCount = autoItems.filter(one => one.correct === true).length
    grading.totalCount = autoItems.length
    grading.pendingCount = pendingItems.length
    grading.pendingMaxScore = pendingItems.reduce((sum, one) => sum + (one.points ?? 1), 0)
    const chapterName = item.chapter ?? '未分章'
    const chapterRows = Array.isArray(grading.chapters) ? grading.chapters : []
    let chapterRow = chapterRows.find(one => one.chapter === chapterName)
    if (!chapterRow) {
      chapterRow = { chapter: chapterName, score: 0, maxScore: 0, correctCount: 0, totalCount: 0 }
      chapterRows.push(chapterRow)
    }
    chapterRow.score += item.correct ? points : 0
    chapterRow.maxScore += points
    chapterRow.correctCount += item.correct ? 1 : 0
    chapterRow.totalCount += 1
    grading.chapters = chapterRows
    const submission = { ...view.submission, grading, reviewedAt: at }
    store.setSubmission(sessionId, name, submission)
    const block = view.blocks.find(one => one.id === id)
    if (block) {
      const previous = view.records ?? { attempts: [], wrong: {} }
      const wrong = { ...(previous.wrong ?? {}) }
      if (item.correct) delete wrong[id]
      else wrong[id] = { count: (wrong[id]?.count ?? 0) + 1, lastAt: at }
      store.setRecords(sessionId, name, { ...previous, wrong, updatedAt: at })
    }
    return { id, correct: item.correct, reviewedAt: at, grading }
  }

  function rateReview(body) {
    if (typeof body !== 'object' || body === null) throw new RequestError(400, '自评内容无效')
    const sessionId = typeof body.session === 'string' ? body.session : ''
    const name = typeof body.view === 'string' ? body.view : ''
    const view = store.getView(sessionId, name)
    if (!view) throw new RequestError(404, '视图不存在或已关闭')
    if (!view.assessment?.selfReview) throw new RequestError(400, '当前视图没有开启自评，无法提交自评')
    if (!view.submission?.grading) throw new RequestError(400, '请先提交答卷，再给题目自评')
    const id = typeof body.id === 'string' ? body.id : ''
    const item = view.submission.grading.items.find(one => one.id === id)
    if (!item) throw new RequestError(400, '找不到要自评的题目')
    const quality = body.quality
    if (!Number.isInteger(quality) || quality < 1 || quality > 5) throw new RequestError(400, 'quality 必须是 1 到 5 的整数')
    if (item.correct !== true && quality >= 3) throw new RequestError(400, '答错的题按「现在重来」处理，不能自评成记得')
    const at = Date.now()
    const next = viewService.requestReview({ sessionId, viewName: name, id, quality, at, correct: item.correct === true })
    if (!next) throw new RequestError(404, '当前没有上层插件认领这份视图的自评，无法更新结果')
    item.review = next
    view.submission.reviewedAt = at
    // Persist the per-question review plan immediately; waiting for an
    // unrelated later write would lose it if DSH exits first.
    store.setSubmission(sessionId, name, view.submission)
    return { id, quality, review: next, reviewedAt: at }
  }

  function windowClosed(body) {
    if (typeof body !== 'object' || body === null) return
    const sessionId = typeof body.session === 'string' ? body.session : ''
    const name = typeof body.view === 'string' ? body.view : ''
    if (!sessionId || !name) return
    // Closing the native window is not a submission and must not leave the AI
    // waiting forever: resolve the ask as "not submitted, can resume later".
    // The saved draft and the `reopenable` flag keep a composer shortcut alive
    // until the user reopens the window and actually submits.
    const view = store.getView(sessionId, name)
    if (!view) return
    const waiting = isAwaiting(sessionId, name)
    if (waiting) store.setReopenable(sessionId, name, true)
    resolvePending(sessionId, name, {
      ok: true, action: 'ask', name, title: view.title,
      submitted: false, reason: 'window_closed', resumable: true,
      draftSaved: Boolean(view.draft),
      message: '用户关闭了窗口，没有提交。已填答案和补充说明的草稿已保存；可以在输入框下方点「继续作答」重新打开这个视图，改完再提交。',
    })
  }

  // Start the server eagerly (cheap); the Electron runtime copy stays lazy.
  ensureServer().catch((error) => log('could not start the local window server:', error?.message ?? error))
}

function readJson(req, limit) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    let done = false
    const finish = (value) => { if (!done) { done = true; resolve(value) } }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { req.destroy(); finish({}); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim()
        finish(text === '' ? {} : JSON.parse(text))
      } catch { finish({}) }
    })
    req.on('error', () => finish({}))
  })
}
