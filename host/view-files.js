/**
 * File-backed view documents.
 *
 * A view created through session_view / the internal view service is saved as
 * a standalone `.dshview.json` document under the selected view library
 * (default: `<session cwd>/views/<category>/`). The document is the durable,
 * user-editable record; the session-window state file keeps the session
 * binding plus ephemeral UI state (draft / handoff / reopenable).
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

export const VIEW_FORMAT = 'dsh.session-view'
export const VIEW_VERSION = 1
export const VIEW_FILE_EXT = '.dshview.json'
export const VIEW_CATEGORIES = ['quizzes', 'surveys', 'dashboards', 'reports', 'others']

const INTERACTIVE = new Set(['choice', 'input', 'judge', 'match'])
const CHART_BLOCKS = new Set(['stats', 'progress', 'bar', 'line', 'area', 'pie'])

function hasAnswer(block) {
  if (!block || typeof block !== 'object') return false
  if (block.answer !== undefined) return true
  return block.grading && typeof block.grading === 'object'
}

/** Pick the storage category from the view's own generic block content. */
export function detectCategory(view) {
  const blocks = Array.isArray(view?.blocks) ? view.blocks : []
  const interactive = blocks.filter(block => block && INTERACTIVE.has(block.type))
  if (interactive.length > 0) {
    if (interactive.some(hasAnswer) || (view?.assessment && typeof view.assessment === 'object')) return 'quizzes'
    return 'surveys'
  }
  if (blocks.some(block => block && CHART_BLOCKS.has(block.type))) return 'dashboards'
  if (blocks.length > 0) return 'reports'
  return 'others'
}

/** A Windows-safe, length-limited filename fragment that still keeps CJK text. */
export function slugifyTitle(text, max = 40) {
  const cleaned = String(text ?? '')
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.\s]+|[-.\s]+$/g, '')
    .slice(0, max)
    .replace(/^[-.\s]+|[-.\s]+$/g, '')
  return cleaned || 'view'
}

function localDateStamp(ms) {
  const d = new Date(ms)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
}

function newViewId() {
  return randomBytes(6).toString('hex')
}

/** Build the durable document. Ephemeral fields (draft/handoff/window) are not included. */
export function documentFromView(view) {
  const owner = typeof view.owner === 'string' && view.owner.trim() ? view.owner.trim() : 'session-window'
  const doc = {
    format: VIEW_FORMAT,
    version: VIEW_VERSION,
    id: view.file?.id || '',
    owner,
    pinned: view.pinned === true,
    name: view.name,
    title: view.title,
    subtitle: view.subtitle ?? '',
    category: view.file?.category || detectCategory(view),
    revision: view.revision ?? 1,
    createdAt: view.createdAt ?? null,
    updatedAt: view.updatedAt ?? null,
    width: view.width,
    height: view.height,
    blocks: view.blocks ?? [],
    assessment: view.assessment ?? null,
    submission: view.submission ?? null,
    records: view.records ?? null,
  }
  return doc
}

export function validateViewDocument(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('视图文件内容不是对象')
  if (doc.format !== VIEW_FORMAT) throw new Error('不是 DSH 视图文件（format 不匹配）')
  if (doc.version !== VIEW_VERSION) throw new Error(`不支持的视图文件版本：${doc.version}`)
  if (!Array.isArray(doc.blocks)) throw new Error('视图文件缺少 blocks 数组')
  return doc
}

export function createViewFileSync({ log = () => {} } = {}) {
  function absoluteRoot(root) {
    if (typeof root !== 'string' || root.trim() === '') return null
    const resolved = path.resolve(root.trim())
    if (!path.isAbsolute(resolved)) return null
    return resolved
  }

  /**
   * Attach file metadata to a newly-created (or legacy) view. The actual
   * first write is done by saveView() from the store's onViewSaved hook.
   */
  function assignViewFile(view, { cwd, prefs } = {}) {
    if (view.file && typeof view.file.absPath === 'string') return view.file
    const configured = absoluteRoot(prefs?.viewRoot)
    const workspace = typeof cwd === 'string' && cwd.trim() ? path.resolve(cwd.trim()) : null
    const libraryRoot = configured || (workspace ? path.join(workspace, 'views') : null)
    if (!libraryRoot) return null
    const category = detectCategory(view)
    const id = newViewId()
    const fileName = `${localDateStamp(view.createdAt ?? view.updatedAt ?? Date.now())}-${slugifyTitle(view.title ?? view.name)}-${id.slice(0, 6)}${VIEW_FILE_EXT}`
    const absPath = path.join(libraryRoot, category, fileName)
    let relPath = null
    if (workspace) {
      const rel = path.relative(workspace, absPath)
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) relPath = rel.split(path.sep).join('/')
    }
    view.file = {
      id,
      category,
      libraryRoot,
      absPath,
      relPath,
      createdAt: Date.now(),
      savedAt: 0,
    }
    return view.file
  }

  function saveView(view) {
    const file = view?.file
    if (!file || typeof file.absPath !== 'string') return false
    if (!file.id) file.id = newViewId()
    const doc = documentFromView(view)
    fs.mkdirSync(path.dirname(file.absPath), { recursive: true })
    const temp = `${file.absPath}.tmp-${process.pid}-${Date.now()}`
    try {
      fs.writeFileSync(temp, JSON.stringify(doc, null, 2), 'utf8')
      fs.renameSync(temp, file.absPath)
    } catch (error) {
      try { fs.rmSync(temp, { force: true }) } catch {}
      throw error
    }
    try {
      const st = fs.statSync(file.absPath)
      file.savedAt = st.mtimeMs
      file.size = st.size
    } catch {}
    return true
  }

  /**
   * If the user edited the document in another editor, apply its contents to
   * the in-memory view on the next read. Invalid files are ignored (the last
   * valid in-memory view stays usable) and reported through log().
   */
  function refreshView(view) {
    const file = view?.file
    if (!file || typeof file.absPath !== 'string') return false
    let st
    try { st = fs.statSync(file.absPath) } catch { return false }
    if (file.savedAt && st.mtimeMs === file.savedAt) return false
    let doc
    try {
      doc = validateViewDocument(JSON.parse(fs.readFileSync(file.absPath, 'utf8')))
    } catch (error) {
      log('could not reload view file:', file.absPath, error?.message ?? error)
      return false
    }
    if (typeof doc.title === 'string') view.title = doc.title
    if (typeof doc.subtitle === 'string') view.subtitle = doc.subtitle
    if (Number.isFinite(doc.width)) view.width = Math.max(420, Math.min(1600, Math.round(doc.width)))
    if (Number.isFinite(doc.height)) view.height = Math.max(320, Math.min(1200, Math.round(doc.height)))
    view.blocks = doc.blocks
    if (doc.assessment !== undefined) view.assessment = doc.assessment
    if (doc.submission !== undefined) view.submission = doc.submission
    if (doc.records !== undefined) view.records = doc.records
    if (Number.isFinite(doc.revision)) view.revision = doc.revision
    if (Number.isFinite(doc.createdAt)) view.createdAt = doc.createdAt
    if (Number.isFinite(doc.updatedAt)) view.updatedAt = doc.updatedAt
    if (typeof doc.owner === 'string' && doc.owner) view.owner = doc.owner
    if (typeof doc.pinned === 'boolean') view.pinned = doc.pinned
    file.savedAt = st.mtimeMs
    file.size = st.size
    return true
  }

  return { assignViewFile, saveView, refreshView }
}

/** Read a view document from an arbitrary path (used by file-link opening). */
export function readViewDocument(absPath) {
  const doc = validateViewDocument(JSON.parse(fs.readFileSync(absPath, 'utf8')))
  return { doc, mtimeMs: fs.statSync(absPath).mtimeMs }
}

/** Who owns a document's lifecycle. Legacy files fall back to the upper plugin's assessment.ext.owner, then session-window. */
export function documentOwner(doc) {
  if (doc && typeof doc.owner === 'string' && doc.owner.trim()) return doc.owner.trim()
  const extOwner = doc && doc.assessment && doc.assessment.ext && doc.assessment.ext.owner
  if (typeof extOwner === 'string' && extOwner.trim()) return extOwner.trim()
  return 'session-window'
}

/**
 * List only session-window's own generic view files under one view library.
 * Plugin-owned files (under views/plugins/ or another owner) are never listed.
 */
export function scanOwnViewFiles(libraryRoot) {
  if (typeof libraryRoot !== 'string' || !libraryRoot) return []
  const root = path.resolve(libraryRoot)
  const entries = []
  for (const category of VIEW_CATEGORIES) {
    const dir = path.join(root, category)
    let names
    try { names = fs.readdirSync(dir) } catch { continue }
    for (const name of names) {
      if (!name.toLowerCase().endsWith(VIEW_FILE_EXT)) continue
      const absPath = path.join(dir, name)
      let st
      try { st = fs.statSync(absPath) } catch { continue }
      if (!st.isFile()) continue
      let doc
      try { doc = validateViewDocument(JSON.parse(fs.readFileSync(absPath, 'utf8'))) } catch { continue }
      if (documentOwner(doc) !== 'session-window') continue
      entries.push({
        absPath,
        relPath: path.relative(root, absPath).split(path.sep).join('/'),
        category,
        id: doc.id || '',
        name: typeof doc.name === 'string' ? doc.name : '',
        title: typeof doc.title === 'string' ? doc.title : (doc.name || name),
        pinned: doc.pinned === true,
        size: st.size,
        mtimeMs: st.mtimeMs,
      })
    }
  }
  return entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
}

/**
 * Delete only session-window's own expired/excess view files. Pinned files and
 * files currently bound to a live session view are never touched; plugin-owned
 * files are not even scanned.
 */
export function pruneOwnViewFiles(libraryRoot, { maxAgeDays = 7, maxFiles = 200, activePaths = [], now = Date.now() } = {}) {
  const active = new Set((activePaths || []).filter(Boolean).map(p => path.resolve(p).toLowerCase()))
  const canRemove = entry => !entry.pinned && !active.has(path.resolve(entry.absPath).toLowerCase())
  const removed = []
  const remove = (entry) => {
    try { fs.rmSync(entry.absPath, { force: true }); removed.push(entry) } catch { /* keep list intact on failure */ }
  }
  const cutoff = now - Math.max(0, Number(maxAgeDays) || 0) * 86400000
  for (const entry of scanOwnViewFiles(libraryRoot)) {
    if (entry.mtimeMs < cutoff && canRemove(entry)) remove(entry)
  }
  const remaining = scanOwnViewFiles(libraryRoot)
  let excess = remaining.length - Math.max(0, Number(maxFiles) || 0)
  for (const entry of remaining) {
    if (excess <= 0) break
    if (!canRemove(entry)) continue
    remove(entry)
    excess -= 1
  }
  return {
    removed: removed.map(entry => ({ relPath: entry.relPath, title: entry.title, size: entry.size, mtimeMs: entry.mtimeMs })),
    remaining: scanOwnViewFiles(libraryRoot).length,
  }
}
