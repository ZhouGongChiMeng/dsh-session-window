/**
 * Durable, plugin-owned state for named session views.
 *
 * Views are stored per Session id, so reopening or resuming a session keeps
 * its named windows.  All writes are synchronous and land through a temp file
 * plus rename: the file stays parseable if DSH dies mid-write.
 */
import fs from 'node:fs'
import path from 'node:path'

const VERSION = 1

function emptyState() {
  return { version: VERSION, theme: null, sessions: {}, prefs: { surface: 'popup-first' } }
}

export function cleanViewName(raw) {
  if (typeof raw !== 'string') throw new Error('name 必须是非空字符串（视图的名称/标签）')
  const name = raw.trim()
  if (name === '') throw new Error('name 不能为空')
  if (name.length > 60) throw new Error('name 最多 60 个字符')
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('name 不能包含控制字符')
  return name
}

function cleanOptionalText(raw, what, max) {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string') throw new Error(`${what} 必须是字符串`)
  if (raw.length > max) throw new Error(`${what} 最多 ${max} 个字符`)
  return raw
}

function cleanDimension(raw, what, fallback, lo, hi) {
  if (raw === undefined) return fallback
  if (!Number.isFinite(raw)) throw new Error(`${what} 必须是数字`)
  return Math.max(lo, Math.min(hi, Math.round(raw)))
}

export function createStore({
  dataDir, log = console.error,
  onViewSaved = () => {}, onViewRead = () => {},
}) {
  const file = path.join(dataDir, 'state.json')
  fs.mkdirSync(dataDir, { recursive: true })

  let state = emptyState()
  // Older versions kept question banks and scene definitions in this file.
  // Those domains now belong to preset-scene; keep the legacy top-level keys
  // verbatim on disk so upgrading never discards user data, but do not
  // interpret or update them here.
  const preservedLegacy = {}
  try {
    const text = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && parsed.version === VERSION && typeof parsed.sessions === 'object') {
      state = {
        version: VERSION,
        theme: parsed.theme ?? null,
        sessions: parsed.sessions ?? {},
        prefs: parsed.prefs && typeof parsed.prefs === 'object' && !Array.isArray(parsed.prefs)
          ? { surface: 'popup-first', ...parsed.prefs }
          : { surface: 'popup-first' },
      }
      for (const key of ['sharedBanks', 'scenes']) {
        if (parsed[key] !== undefined) preservedLegacy[key] = parsed[key]
      }
    } else {
      const keep = file + '.unreadable-' + Date.now()
      try { fs.renameSync(file, keep) } catch {}
      log('session-window: state.json has an unexpected shape; backed up to', keep)
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') log('session-window: could not read state.json:', error?.message ?? error)
  }

  let dirty = false
  function saveNow() {
    if (!dirty) return
    dirty = false
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      const temp = file + '.tmp-' + process.pid
      fs.writeFileSync(temp, JSON.stringify({ ...state, ...preservedLegacy }), 'utf8')
      fs.renameSync(temp, file)
    } catch (error) {
      dirty = true
      log('session-window: could not write state.json:', error?.message ?? error)
      throw error
    }
  }

  function markDirty() {
    dirty = true
    saveNow()
  }

  return {
    file,
    snapshot: () => state,
    theme: () => state.theme,

    setTheme(theme) {
      if (theme === null) { state.theme = null; markDirty(); return }
      if (typeof theme !== 'object' || theme === null) return
      const tokens = {}
      if (theme.tokens && typeof theme.tokens === 'object') {
        for (const [key, value] of Object.entries(theme.tokens)) {
          if (typeof key === 'string' && key.startsWith('--') && typeof value === 'string' && value.length <= 2000) {
            tokens[key] = value
          }
        }
      }
      state.theme = {
        colorScheme: theme.colorScheme === 'dark' ? 'dark' : 'light',
        tokens,
        ...(typeof theme.fontFamily === 'string' ? { fontFamily: theme.fontFamily.slice(0, 500) } : {}),
        ...(typeof theme.fontSize === 'string' ? { fontSize: theme.fontSize.slice(0, 40) } : {}),
        updatedAt: Date.now(),
      }
      markDirty()
    },

    getView(sessionId, name) {
      const view = state.sessions[sessionId]?.views?.[name]
      if (!view) return undefined
      // v0.41 renamed the former learning-flavoured runtime fields to generic
      // names. Views written by older versions are migrated lazily in memory;
      // the next save persists the new names.
      if (view.quiz !== undefined) {
        if (view.assessment === undefined) view.assessment = view.quiz
        delete view.quiz
      }
      if (view.study !== undefined) {
        if (view.records === undefined) view.records = view.study
        delete view.study
      }
      try { onViewRead(view, sessionId) } catch (error) { log('session-window: could not refresh view from file:', error?.message ?? error) }
      return view
    },

    listViews(sessionId) {
      const views = state.sessions[sessionId]?.views ?? {}
      return Object.values(views).map(view => ({
        name: view.name,
        title: view.title,
        revision: view.revision,
        updatedAt: view.updatedAt,
        hasSubmission: Boolean(view.submission),
      })).sort((a, b) => a.updatedAt - b.updatedAt)
    },

    /** Insert or replace one view object prepared by the host. */
    putView(sessionId, view) {
      const session = state.sessions[sessionId] ?? (state.sessions[sessionId] = { views: {}, updatedAt: 0 })
      session.views[view.name] = view
      session.updatedAt = Date.now()
      try { onViewSaved(view, sessionId) } catch (error) { log('session-window: could not save view file:', error?.message ?? error) }
      markDirty()
    },

    removeView(sessionId, name) {
      const session = state.sessions[sessionId]
      if (!session || !session.views[name]) return false
      delete session.views[name]
      session.updatedAt = Date.now()
      markDirty()
      return true
    },

    // Hide a bottom-bar card without deleting the view or any submitted data.
    // Submitted answers keep their grading/history; an unfinished view keeps
    // its blocks and draft but stops advertising itself in the composer dock.
    dismissPending(sessionId, name) {
      const session = state.sessions[sessionId]
      const view = session?.views?.[name]
      if (!view) return false
      if (view.handoff) delete view.handoff
      if (!view.submission) {
        delete view.handoffEnabled
        delete view.reopenable
        delete view.reopenableAt
      }
      session.updatedAt = Date.now()
      markDirty()
      return true
    },

    setSubmission(sessionId, name, submission) {
      const view = state.sessions[sessionId]?.views?.[name]
      if (!view) return undefined
      view.submission = submission
      state.sessions[sessionId].updatedAt = Date.now()
      try { onViewSaved(view, sessionId) } catch (error) { log('session-window: could not save view file:', error?.message ?? error) }
      markDirty()
      return view
    },

    setRecords(sessionId, name, records) {
      const view = state.sessions[sessionId]?.views?.[name]
      if (!view) return undefined
      view.records = records
      state.sessions[sessionId].updatedAt = Date.now()
      try { onViewSaved(view, sessionId) } catch (error) { log('session-window: could not save view file:', error?.message ?? error) }
      markDirty()
      return view
    },

    setDraft(sessionId, name, draft) {
      const view = state.sessions[sessionId]?.views?.[name]
      if (!view) return undefined
      if (draft === null || draft === undefined) delete view.draft
      else view.draft = draft
      state.sessions[sessionId].updatedAt = Date.now()
      markDirty()
      return view
    },

    setReopenable(sessionId, name, reopenable) {
      const view = state.sessions[sessionId]?.views?.[name]
      if (!view) return undefined
      if (reopenable) { view.reopenable = true; view.reopenableAt = Date.now() }
      else { delete view.reopenable; delete view.reopenableAt }
      state.sessions[sessionId].updatedAt = Date.now()
      markDirty()
      return view
    },

    setHandoff(sessionId, name, handoff) {
      const view = state.sessions[sessionId]?.views?.[name]
      if (!view) return undefined
      if (handoff === null || handoff === undefined) delete view.handoff
      else view.handoff = handoff
      state.sessions[sessionId].updatedAt = Date.now()
      markDirty()
      return view
    },

    prefs() {
      return { ...state.prefs }
    },

    setPrefs(patch) {
      state.prefs = { ...state.prefs, ...patch }
      markDirty()
      return { ...state.prefs }
    },

    getSessionCwd(sessionId) {
      return typeof state.prefs?.sessionCwds?.[sessionId] === 'string' ? state.prefs.sessionCwds[sessionId] : null
    },

    setSessionCwd(sessionId, cwd) {
      if (typeof sessionId !== 'string' || !sessionId || typeof cwd !== 'string' || !cwd.trim()) return
      if (state.prefs.sessionCwds?.[sessionId] === cwd) return
      state.prefs.sessionCwds = { ...(state.prefs.sessionCwds ?? {}), [sessionId]: cwd }
      markDirty()
    },

  }
}

export { cleanOptionalText, cleanDimension }
