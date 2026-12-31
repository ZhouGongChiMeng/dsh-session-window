/**
 * Orphan-media cleanup helpers. A shared /media/<sha256>.<ext> cache file may only
 * be deleted when the view file that referenced it was removed AND no remaining
 * persisted view/state still references the same name.
 */
import fs from 'node:fs'
import path from 'node:path'
import { MEDIA_REF_RE, MEDIA_NAME_RE } from './media-types.js'

/** Collect bare media file names referenced by a JSON/text payload. */
export function extractMediaRefs(text) {
  const refs = new Set()
  if (typeof text !== 'string' || text === '') return refs
  MEDIA_REF_RE.lastIndex = 0
  let match
  while ((match = MEDIA_REF_RE.exec(text)) !== null) refs.add(match[1].toLowerCase())
  return refs
}

/** Collect references from every .dshview.json under the given library roots. */
export function collectMediaRefsFromRoots(roots = []) {
  const refs = new Set()
  const seen = new Set()
  function walk(dir) {
    let real
    try { real = fs.realpathSync(dir) } catch { return }
    if (seen.has(real)) return
    seen.add(real)
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name.endsWith('.dshview.json')) {
        try {
          for (const name of extractMediaRefs(fs.readFileSync(full, 'utf8'))) refs.add(name)
        } catch {}
      }
    }
  }
  for (const root of Array.isArray(roots) ? roots : []) {
    if (typeof root === 'string' && root.trim()) walk(root)
  }
  return refs
}

/** All media names referenced by remaining view files plus extra persisted payloads (state snapshot). */
export function collectReferencedMedia({ roots = [], extraTexts = [] } = {}) {
  const refs = collectMediaRefsFromRoots(roots)
  for (const text of extraTexts) {
    for (const name of extractMediaRefs(typeof text === 'string' ? text : JSON.stringify(text ?? ''))) refs.add(name)
  }
  return refs
}

/**
 * Delete candidate media files that are not in referenced and live inside mediaDir.
 * Candidates/referenced are bare file names; invalid names are ignored (no path traversal).
 */
export function pruneMediaFiles({ mediaDir, candidates, referenced }) {
  const removed = []
  const failed = []
  let freedBytes = 0
  let kept = 0
  let missing = 0
  const refs = referenced instanceof Set ? referenced : new Set(referenced || [])
  const dir = typeof mediaDir === 'string' ? mediaDir : ''
  if (!dir) return { removed, freedBytes, kept, missing, failed }
  for (const raw of new Set(candidates || [])) {
    const name = String(raw || '').toLowerCase()
    if (!MEDIA_NAME_RE.test(name)) continue
    if (refs.has(name)) { kept += 1; continue }
    const file = path.join(dir, name)
    let stat
    try { stat = fs.statSync(file) } catch { missing += 1; continue }
    if (!stat.isFile()) continue
    try {
      fs.rmSync(file, { force: true })
      removed.push(name)
      freedBytes += stat.size
    } catch (error) {
      failed.push({ name, error: error?.message ?? String(error) })
    }
  }
  return { removed, freedBytes, kept, missing, failed }
}
