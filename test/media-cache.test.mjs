import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { extractMediaRefs, collectMediaRefsFromRoots, collectReferencedMedia, pruneMediaFiles } from '../host/media-cache.js'
import { MEDIA_FILE_PATTERN, MEDIA_PLAYABLE_PATTERN, MEDIA_ANY_PATTERN, MEDIA_MIME } from '../host/media-types.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-media-cache-test-'))
try {
  assert.ok(MEDIA_FILE_PATTERN.test('a'.repeat(64) + '.png'))
  assert.ok(MEDIA_PLAYABLE_PATTERN.test('b'.repeat(64) + '.mp3'))
  assert.ok(MEDIA_ANY_PATTERN.test('c'.repeat(64) + '.webm') && MEDIA_ANY_PATTERN.test('d'.repeat(64) + '.webp'))
  assert.equal(MEDIA_MIME.wav, 'audio/wav')
  assert.equal(MEDIA_MIME.mp4, 'video/mp4')
  assert.equal(MEDIA_MIME.png, 'image/png')
  const mediaDir = path.join(tmp, 'media')
  fs.mkdirSync(mediaDir, { recursive: true })
  const A = 'a'.repeat(64) + '.png'
  const B = 'b'.repeat(64) + '.jpg'
  const C = 'c'.repeat(64) + '.webp'
  const D = 'd'.repeat(64) + '.gif'
  fs.writeFileSync(path.join(mediaDir, A), Buffer.from('orphan-image-bytes'))
  fs.writeFileSync(path.join(mediaDir, B), Buffer.from('kept-by-view-file'))
  fs.writeFileSync(path.join(mediaDir, C), Buffer.from('kept-by-state'))

  const roots = [path.join(tmp, 'views')]
  const nested = path.join(roots[0], 'reports')
  fs.mkdirSync(nested, { recursive: true })
  const viewText = JSON.stringify({ blocks: [{ type: 'image', src: `/media/${B}` }, { type: 'gallery', items: [{ src: `/media/${B}?x=1` }] }] })
  fs.writeFileSync(path.join(nested, 'keep.dshview.json'), viewText, 'utf8')
  fs.writeFileSync(path.join(nested, 'not-a-view.json'), JSON.stringify({ src: `/media/${A}` }), 'utf8')

  const oldText = JSON.stringify({ blocks: [{ type: 'image', src: `/media/${A}` }, { type: 'text', text: `/media/${B}` }] })
  const fromOld = extractMediaRefs(oldText)
  assert.deepEqual([...fromOld].sort(), [A, B].sort(), 'extractMediaRefs reads /media refs and ignores other JSON')
  assert.deepEqual([...collectMediaRefsFromRoots(roots)], [B], 'only .dshview.json files under roots are scanned')
  assert.deepEqual([...collectReferencedMedia({ roots, extraTexts: [JSON.stringify({ src: `/media/${C}` })] })].sort(), [B, C].sort())
  assert.equal(extractMediaRefs('').size, 0)
  assert.equal(extractMediaRefs(123).size, 0)
  assert.deepEqual([...extractMediaRefs(`/media/${'e'.repeat(64)}.wav /media/${'f'.repeat(64)}.mp4`)].sort(), ['e'.repeat(64) + '.wav', 'f'.repeat(64) + '.mp4'].sort())

  const result = pruneMediaFiles({
    mediaDir,
    candidates: [A, A, B, C, D, 'fake.png'],
    referenced: new Set([B, C]),
  })
  assert.deepEqual(result.removed, [A])
  assert.equal(result.freedBytes, Buffer.byteLength('orphan-image-bytes'))
  assert.equal(result.kept, 2)
  assert.equal(result.missing, 1)
  assert.deepEqual(result.failed, [])
  assert.equal(fs.existsSync(path.join(mediaDir, A)), false)
  assert.equal(fs.existsSync(path.join(mediaDir, B)), true)
  assert.equal(fs.existsSync(path.join(mediaDir, C)), true)

  // No path traversal: crafted candidates are ignored, even if a file with that basename exists.
  const outside = path.join(tmp, 'outside.png')
  fs.writeFileSync(outside, 'secret')
  const noop = pruneMediaFiles({ mediaDir, candidates: ['../outside.png', outside, '/media/../outside.png'], referenced: new Set() })
  assert.deepEqual(noop.removed, [])
  assert.equal(fs.existsSync(outside), true)
  assert.deepEqual(pruneMediaFiles({ mediaDir: '', candidates: [A], referenced: new Set() }).removed, [])
  console.log('media-cache tests passed')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
