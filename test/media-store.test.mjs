import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMediaStore } from '../host/media-store.js'
import { BlockError } from '../host/blocks.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-media-store-'))
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(16)])
const mp4 = Buffer.alloc(20)
mp4.write('ftyp', 4, 'ascii')
mp4.write('isom', 8, 'ascii')

try {
  const store = createMediaStore({ mediaDir: path.join(tmp, 'media'), log: () => {}, maxImageBytes: 1024 * 1024, maxPlayableBytes: 1024 * 1024 })

  // image data URL -> /media/<sha256>.png on disk
  const img = store.materializeMediaValue({ type: 'image', src: 'data:image/png;base64,' + PNG_B64 })
  assert.match(img.src, /^\/media\/[a-f0-9]{64}\.png$/)
  assert.ok(fs.existsSync(path.join(tmp, 'media', img.src.slice('/media/'.length))))

  // /media passthrough + external link / svg rejection
  assert.equal(store.materializeMediaValue({ type: 'image', src: img.src }).src, img.src)
  assert.throws(() => store.materializeMediaValue({ type: 'image', src: 'https://x/a.png' }), BlockError)
  assert.throws(() => store.materializeMediaValue({ type: 'image', src: 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64') }), BlockError)
  assert.throws(() => store.materializeMediaValue({ type: 'image', src: '' }), BlockError)

  // local file image
  const localPng = path.join(tmp, 'pic.png')
  fs.writeFileSync(localPng, Buffer.from(PNG_B64, 'base64'))
  const localImg = store.materializeMediaValue({ type: 'image', src: localPng })
  assert.match(localImg.src, /^\/media\/[a-f0-9]{64}\.png$/)

  // small local video file is copied into the cache
  const localMp4 = path.join(tmp, 'clip.mp4')
  fs.writeFileSync(localMp4, mp4)
  const localVideo = store.materializeMediaValue({ type: 'video', src: localMp4 })
  assert.match(localVideo.src, /^\/media\/[a-f0-9]{64}\.mp4$/)

  // large local video file is referenced (streamed) instead of copied
  const refStore = createMediaStore({ mediaDir: path.join(tmp, 'ref'), log: () => {}, maxImageBytes: 8, maxPlayableBytes: 10, onLocalFile: (p) => '/localfile/REF_' + path.basename(p) })
  const bigMp4 = path.join(tmp, 'big.mp4')
  fs.writeFileSync(bigMp4, Buffer.alloc(32))
  const refVideo = refStore.materializeMediaValue({ type: 'video', src: bigMp4 })
  assert.equal(refVideo.src, '/localfile/REF_big.mp4')

  // per-file size cap
  const small = createMediaStore({ mediaDir: path.join(tmp, 'small'), log: () => {}, maxImageBytes: 8, maxPlayableBytes: 8 })
  assert.throws(() => small.materializeMediaValue({ type: 'image', src: 'data:image/png;base64,' + PNG_B64 }), BlockError)

  // playable audio data URL
  const audio = store.materializeMediaValue({ type: 'audio', src: 'data:audio/wav;base64,' + wav.toString('base64') })
  assert.match(audio.src, /^\/media\/[a-f0-9]{64}\.wav$/)

  // video + poster (poster goes through the image pipeline)
  const video = store.materializeMediaValue({ type: 'video', src: 'data:video/mp4;base64,' + mp4.toString('base64'), poster: 'data:image/png;base64,' + PNG_B64 })
  assert.match(video.src, /^\/media\/[a-f0-9]{64}\.mp4$/)
  assert.match(video.poster, /^\/media\/[a-f0-9]{64}\.png$/)
  assert.ok(fs.existsSync(path.join(tmp, 'media', video.poster.slice('/media/'.length))))

  // audio/video kind mismatch
  assert.throws(() => store.materializeMediaValue({ type: 'video', src: 'data:audio/wav;base64,' + wav.toString('base64') }), BlockError)

  // video tracks: local .vtt / .srt / inline WEBVTT -> data:text/vtt;base64
  const vttFile = path.join(tmp, 'sub.vtt')
  fs.writeFileSync(vttFile, 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好\n')
  const srtFile = path.join(tmp, 'sub.srt')
  fs.writeFileSync(srtFile, '1\n00:00:01,000 --> 00:00:02,000\n你好\n')
  const withTracks = store.materializeMediaValue({
    type: 'video', src: 'data:video/mp4;base64,' + mp4.toString('base64'),
    tracks: [{ src: vttFile }, { src: srtFile }, { src: 'WEBVTT\n\n' }],
    chapters: [{ time: 5, title: '开头' }],
  })
  assert.ok(withTracks.tracks[0].src.startsWith('data:text/vtt;base64,'))
  assert.ok(withTracks.tracks[1].src.startsWith('data:text/vtt;base64,'))
  assert.ok(withTracks.tracks[2].src.startsWith('data:text/vtt;base64,'))
  assert.equal(withTracks.chapters[0].title, '开头')
  assert.throws(() => store.materializeMediaValue({ type: 'video', src: 'data:video/mp4;base64,' + mp4.toString('base64'), tracks: [{ src: 'https://x/a.vtt' }] }), BlockError)

  // nested arrays recurse with per-item where labels
  const nested = store.materializeMediaValue([{ type: 'image', src: 'data:image/png;base64,' + PNG_B64 }, 'plain'])
  assert.match(nested[0].src, /^\/media\/[a-f0-9]{64}\.png$/)
  assert.equal(nested[1], 'plain')

  console.log('media-store tests passed')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
