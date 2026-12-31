import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-host-files-'))
process.env.DSH_HOME = tmp
let handler = null
let tool = null
const section = []
const cleanups = []
const ctx = {
  effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },
  inject(names, callback) {
    if (names.includes('webServer')) callback({ webServer: { register(config) { handler = config.handler; return () => {} } } })
    // agentPresets/agents are optional for these tests.
  },
  systemPrompt: { section(def) { section.push(def) } },
  tools: { register(def) { tool = def } },
}

async function http(body) {
  assert.ok(handler, 'webServer handler registered')
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
  req.method = 'POST'
  req.url = '/session-window-api'
  req.headers = { host: '127.0.0.1:1', 'content-type': 'application/json' }
  let status = 0
  let payload = ''
  const res = {
    writeHead(code) { status = code },
    end(text) { payload += text },
  }
  await handler(req, res)
  return { status, body: payload ? JSON.parse(payload) : {} }
}

try {
  const mod = await import('../host.js')
  mod.apply(ctx)
  assert.ok(tool && tool.name === 'session_view')
  assert.ok(handler)

  const setSidebar = await http({ action: 'window-prefs-set', prefs: { surface: 'sidebar' } })
  assert.equal(setSidebar.status, 200)
  assert.equal(setSidebar.body.prefs.surface, 'sidebar')

  const exec = { agent: { session: { id: 's1', cwd: tmp } } }
  const shown = await tool.execute({
    action: 'show', name: '阶段小测',
    blocks: [
      { type: 'heading', text: '阶段小测' },
      { type: 'choice', id: 'q1', label: '1+1=?', options: ['1', '2'], answer: ['2'] },
    ],
  }, exec)
  assert.equal(shown.ok, true)
  assert.equal(shown.file, ['views', 'quizzes', path.basename(shown.filePath)].join('/'))
  assert.ok(shown.filePath.startsWith(path.join(tmp, 'views', 'quizzes') + path.sep))
  assert.ok(fs.existsSync(shown.filePath))
  let doc = JSON.parse(fs.readFileSync(shown.filePath, 'utf8'))
  assert.equal(doc.format, 'dsh.session-view')
  assert.equal(doc.blocks.length, 2)
  assert.equal(doc.blocks[1].id, 'q1')
  assert.equal(doc.revision, 1)

  // update mode:"append" keeps existing blocks and appends, bumping the revision.
  const appended = await tool.execute({ action: 'update', name: '阶段小测', mode: 'append', blocks: [{ type: 'text', text: '追加段落' }] }, exec)
  assert.equal(appended.ok, true)
  doc = JSON.parse(fs.readFileSync(shown.filePath, 'utf8'))
  assert.equal(doc.blocks.length, 3)
  assert.equal(doc.blocks[0].type, 'heading')
  assert.equal(doc.blocks[2].text, '追加段落')
  assert.equal(doc.revision, 2)

  // sidebar surface: no Electron window; the open request is delivered via pending poll.
  const pending = await http({ action: 'pending', sessionId: 's1' })
  assert.equal(pending.status, 200)
  assert.equal(pending.body.surfaceRequests.length, 1)
  assert.equal(pending.body.prefs.surface, 'sidebar')
  const request = pending.body.surfaceRequests[0]
  assert.equal(request.name, '阶段小测')
  assert.equal(request.sessionId, 's1')
  const requestUrl = new URL(request.url)
  assert.equal(requestUrl.pathname, '/window')
  assert.ok(requestUrl.searchParams.get('token'))
  // The HTML response header CSP must allow data: media/tracks (local WebVTT
  // subtitles are materialized as data:text/vtt URLs). A stricter header CSP
  // overrides the <meta> CSP and silently blocks subtitle tracks.
  const pageResponse = await fetch(requestUrl)
  assert.equal(pageResponse.status, 200)
  const pageCsp = pageResponse.headers.get('content-security-policy') || ''
  assert.match(pageCsp, /media-src 'self' data:/)
  assert.match(pageCsp, /img-src 'self' data:/)
  // Second poll: no duplicate open request.
  const pending2 = await http({ action: 'pending', sessionId: 's1' })
  assert.equal(pending2.body.surfaceRequests.length, 0)

  // Submit through the same loopback endpoint the window page uses.
  const submitUrl = new URL('/api/submit', requestUrl.origin)
  submitUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  const submitted = await fetch(submitUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's1', view: '阶段小测', answers: { q1: ['2'] } }),
  })
  assert.equal(submitted.status, 200)
  const submittedBody = await submitted.json()
  assert.equal(submittedBody.ok, true)
  assert.equal(submittedBody.grading.score, 1)

  // The file is updated on submit (same file, submission embedded).
  doc = JSON.parse(fs.readFileSync(shown.filePath, 'utf8'))
  assert.equal(doc.submission.answers.q1[0], '2')
  assert.equal(doc.submission.grading.score, 1)
  assert.ok(Array.isArray(doc.records.attempts))

  // answers tool still works against the same view and returns the file path fields.
  const answers = await tool.execute({ action: 'answers', name: '阶段小测' }, exec)
  assert.equal(answers.submitted, true)
  assert.equal(answers.filePath, shown.filePath)

  // Own-file manager API: lists only own files, pins survive cleanup, active files cannot be deleted.
  const ownList = await http({ action: 'views-files-list', sessionId: 's1' })
  assert.equal(ownList.status, 200)
  assert.equal(ownList.body.files.length, 1)
  assert.equal(ownList.body.files[0].absPath, shown.filePath)
  assert.equal(ownList.body.files[0].active, true)
  const pinnedRes = await http({ action: 'view-file-pin', sessionId: 's1', absPath: shown.filePath, pinned: true })
  assert.equal(pinnedRes.status, 200)
  assert.equal(JSON.parse(fs.readFileSync(shown.filePath, 'utf8')).pinned, true)
  const deleteActive = await http({ action: 'view-file-delete', sessionId: 's1', absPath: shown.filePath })
  assert.equal(deleteActive.status, 409)
  // An old orphaned session-window document is cleaned; plugin-owned docs are never touched.
  const oldDocPath = path.join(tmp, 'views', 'reports', 'old-orphan.dshview.json')
  fs.mkdirSync(path.dirname(oldDocPath), { recursive: true })
  const orphanMediaName = 'e'.repeat(64) + '.png'
  const keepMediaName = 'f'.repeat(64) + '.png'
  const mediaCacheDir = path.join(tmp, 'session-window', 'media')
  fs.mkdirSync(mediaCacheDir, { recursive: true })
  fs.writeFileSync(path.join(mediaCacheDir, orphanMediaName), Buffer.from('orphan-media-bytes'))
  fs.writeFileSync(path.join(mediaCacheDir, keepMediaName), Buffer.from('keep-media-bytes'))
  const oldDoc = { ...JSON.parse(fs.readFileSync(shown.filePath, 'utf8')), id: 'old', name: '旧窗口', title: '旧窗口', owner: 'session-window', pinned: false, blocks: [{ type: 'text', text: `old /media/${orphanMediaName} /media/${keepMediaName}` }], submission: null, records: null }
  fs.writeFileSync(oldDocPath, JSON.stringify(oldDoc), 'utf8')
  const keepViewPath = path.join(tmp, 'views', 'reports', 'keep-media.dshview.json')
  fs.writeFileSync(keepViewPath, JSON.stringify({ ...oldDoc, id: 'keep', name: '保留窗口', title: '保留窗口', blocks: [{ type: 'text', text: `/media/${keepMediaName}` }] }), 'utf8')
  const oldTime = Date.now() - 9 * 86400000
  fs.utimesSync(oldDocPath, oldTime / 1000, oldTime / 1000)
  const foreignDocPath = path.join(tmp, 'views', 'reports', 'foreign-orphan.dshview.json')
  fs.writeFileSync(foreignDocPath, JSON.stringify({ ...oldDoc, id: 'foreign', name: '业务窗口', owner: 'scene-study', blocks: [{ type: 'text', text: 'foreign' }] }), 'utf8')
  fs.utimesSync(foreignDocPath, oldTime / 1000, oldTime / 1000)
  const cleaned = await http({ action: 'views-cleanup', sessionId: 's1' })
  assert.equal(cleaned.status, 200)
  assert.ok(cleaned.body.removed.some(one => one.relPath === 'reports/old-orphan.dshview.json'))
  assert.equal(fs.existsSync(oldDocPath), false)
  assert.equal(fs.existsSync(foreignDocPath), true)
  assert.equal(fs.existsSync(shown.filePath), true)
  assert.equal(cleaned.body.mediaRemoved, 1, 'media referenced only by the removed view file is pruned')
  assert.equal(cleaned.body.mediaFreedBytes, Buffer.byteLength('orphan-media-bytes'))
  assert.equal(fs.existsSync(path.join(mediaCacheDir, orphanMediaName)), false)
  assert.equal(fs.existsSync(path.join(mediaCacheDir, keepMediaName)), true, 'media still referenced by another view file is kept')
  // Settings media-cache stats + manual cleanup only remove unreferenced cache files.
  const globalOrphanName = '9'.repeat(64) + '.png'
  const globalOrphanBytes = Buffer.from('global-orphan-media-bytes')
  fs.writeFileSync(path.join(mediaCacheDir, globalOrphanName), globalOrphanBytes)
  const mediaStatsBefore = await http({ action: 'views-media-stats', sessionId: 's1' })
  assert.equal(mediaStatsBefore.status, 200)
  assert.equal(mediaStatsBefore.body.orphanFiles, 1)
  assert.equal(mediaStatsBefore.body.orphanBytes, globalOrphanBytes.length)
  assert.ok(mediaStatsBefore.body.referencedFiles >= 1 && mediaStatsBefore.body.referencedBytes >= Buffer.byteLength('keep-media-bytes'))
  assert.equal(mediaStatsBefore.body.totalFiles, mediaStatsBefore.body.referencedFiles + 1)
  const mediaClean = await http({ action: 'views-media-cleanup', sessionId: 's1' })
  assert.equal(mediaClean.status, 200)
  assert.equal(mediaClean.body.removed, 1)
  assert.equal(mediaClean.body.freedBytes, globalOrphanBytes.length)
  assert.equal(mediaClean.body.orphanFiles, 0)
  assert.equal(fs.existsSync(path.join(mediaCacheDir, globalOrphanName)), false)
  assert.equal(fs.existsSync(path.join(mediaCacheDir, keepMediaName)), true)
  const mediaStatsAfter = await http({ action: 'views-media-stats', sessionId: 's1' })
  assert.equal(mediaStatsAfter.status, 200)
  assert.equal(mediaStatsAfter.body.orphanFiles, 0)
  assert.equal(mediaStatsAfter.body.orphanBytes, 0)
  assert.ok(mediaStatsAfter.body.referencedFiles >= 1)

  // External editing the file is reflected in a later answers call.
  doc = JSON.parse(fs.readFileSync(shown.filePath, 'utf8'))
  doc.title = '外部标题'
  doc.submission.answers.q1 = ['1']
  fs.writeFileSync(shown.filePath, JSON.stringify(doc), 'utf8')
  const future = Date.now() + 3000
  fs.utimesSync(shown.filePath, future / 1000, future / 1000)
  const reread = await tool.execute({ action: 'answers', name: '阶段小测' }, exec)
  assert.deepEqual(reread.answers.q1, ['1'])

  // A custom view root applies to newly created views, with manual category directories.
  const custom = path.join(tmp, 'custom-library')
  const setRoot = await http({ action: 'window-prefs-set', prefs: { viewRoot: custom } })
  assert.equal(setRoot.body.prefs.viewRoot, custom)
  const report = await tool.execute({ action: 'show', name: '月度报告', blocks: [{ type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] }] }, exec)
  assert.ok(report.filePath.startsWith(path.join(custom, 'reports') + path.sep))
  assert.ok(fs.existsSync(report.filePath))
  // Relative view root is rejected.
  const badRoot = await http({ action: 'window-prefs-set', prefs: { viewRoot: 'relative/path' } })
  assert.equal(badRoot.status, 400)
  // Clear the custom root back to default.
  const cleared = await http({ action: 'window-prefs-set', prefs: { viewRoot: '' } })
  assert.equal(cleared.body.prefs.viewRoot, '')

  // The .dshview.json resource address resolves to the existing view and
  // decides the surface like other opens (sidebar mode -> URL, no launcher).
  // Build a relative session address the same shape DSH's fileAddressFor uses.
  const rel = shown.filePath.slice(tmp.length + 1).split(path.sep).join('/')
  const address = 'dsh-resource://file/session/' + encodeURIComponent('s1') + '/' + rel.split('/').map(encodeURIComponent).join('/')
  const opened = await http({ action: 'open-file', sessionId: 's1', address })
  assert.equal(opened.status, 200, JSON.stringify(opened.body))
  assert.equal(opened.body.surface, 'sidebar')
  assert.equal(opened.body.name, '阶段小测')
  assert.ok(opened.body.url.includes('/window?'))
  // Opening by file must not duplicate the session view binding.
  const listed = await tool.execute({ action: 'list' }, exec)
  const sameName = listed.views.filter(one => one.name === '阶段小测')
  assert.equal(sameName.length, 1)
  assert.equal(sameName[0].filePath, shown.filePath)

  // A plugin-owned view through the internal view service is NOT given a file
  // by session-window: its lifecycle belongs to the calling plugin.
  const viewService = globalThis[Symbol.for('dsh.interactive-session.view-service')]
  const external = await viewService.show('s9', { name: '业务视图', blocks: [{ type: 'text', text: 'owned by another plugin' }], owner: 'scene-study' })
  assert.equal(external.ok, true)
  const externalView = viewService.get('s9', '业务视图')
  assert.equal(externalView.owner, 'scene-study')
  assert.equal(externalView.file, undefined)
  assert.equal(typeof external.filePath, 'undefined')
  const listedExternal = await tool.execute({ action: 'list' }, { agent: { session: { id: 's9', cwd: tmp } } })
  assert.equal(listedExternal.views.some(one => one.name === '业务视图' && one.filePath), false)

  // Table query + export API: same semantics as the window controls; CSV is UTF-8 BOM.
  const dataView = await tool.execute({
    action: 'show', name: '销售数据',
    blocks: [{ type: 'table', caption: '分区销售', columns: [{ key: 'region', label: '区域' }, { key: 'amount', label: '金额', type: 'number' }], rows: [
      { region: '华东', amount: 30 }, { region: '华南', amount: 20 }, { region: '华北', amount: 10 }, { region: '华东', amount: 5 },
    ] }],
  }, exec)
  const q = await tool.execute({ action: 'table-query', name: '销售数据', table: 1, sort: { key: 'amount', dir: 'desc' }, filters: [{ key: 'region', op: 'contains', value: '华' }, { key: 'amount', op: 'gt', value: '5' }], limit: 2 }, exec)
  assert.equal(q.ok, true)
  assert.equal(q.totalRows, 4)
  assert.equal(q.matchedRows, 3)
  assert.equal(q.returned, 2)
  assert.deepEqual(q.rows.map(one => one.amount), [30, 20])
  assert.equal(q.sort.key, 'amount')
  assert.equal(q.filters.length, 2)
  const csv = await tool.execute({ action: 'export', name: '销售数据', format: 'csv', sort: { key: 'amount', dir: 'desc' }, filters: [{ key: 'region', op: 'contains', value: '华' }, { key: 'amount', op: 'gt', value: '5' }], limit: 2 }, exec)
  assert.equal(csv.format, 'csv')
  assert.ok(csv.file.startsWith('exports/session-window/'))
  assert.ok(csv.filePath.startsWith(path.join(tmp, 'exports', 'session-window') + path.sep))
  const csvText = fs.readFileSync(csv.filePath, 'utf8')
  assert.equal(csvText.charCodeAt(0), 0xFEFF)
  assert.ok(csvText.includes('区域,金额'))
  assert.ok(csvText.includes('华东,30') && csvText.includes('华南,20'))
  assert.equal(csvText.includes('华北,10'), false)
  const htmlExport = await tool.execute({ action: 'export', name: '销售数据', format: 'html', path: path.join(tmp, 'out', 'sales.html') }, exec)
  const htmlText = fs.readFileSync(htmlExport.filePath, 'utf8')
  assert.ok(htmlText.includes('<table>') && htmlText.includes('华东') && htmlText.includes('分区销售'))
  const jsonExport = await tool.execute({ action: 'export', name: '销售数据', format: 'json' }, exec)
  assert.equal(JSON.parse(fs.readFileSync(jsonExport.filePath, 'utf8')).format, 'dsh.session-view-export')
  const queryExport = await tool.execute({ action: 'export', name: '销售数据', format: 'json', table: 1, filters: [{ key: 'region', op: 'eq', value: '华东' }] }, exec)
  assert.deepEqual(JSON.parse(fs.readFileSync(queryExport.filePath, 'utf8')).rows.map(one => one.amount), [30, 5])
  assert.equal(typeof viewService.queryTable, 'function')
  assert.equal(viewService.version, 3)
  assert.equal(viewService.queryTable('s1', '销售数据', { table: 1, filters: [{ key: 'region', op: 'eq', value: '华东' }] }).matchedRows, 2)
  assert.ok(viewService.exportView('s1', '销售数据', { format: 'csv', table: 1 }).content.includes('华东,30'))
  const exportUrl = new URL('/api/export', requestUrl.origin)
  exportUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  exportUrl.searchParams.set('session', 's1'); exportUrl.searchParams.set('view', '销售数据')
  const exportResponse = await fetch(exportUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'csv', table: 1, sort: { key: 'amount', dir: 'asc' } }) })
  assert.equal(exportResponse.status, 200)
  const exportData = await exportResponse.json()
  assert.ok(exportData.ok && exportData.content.includes('华东,5') && exportData.filename.endsWith('.csv'))
  assert.equal(dataView.ok, true)
  // Deleting a closed view file prunes its own /media assets when nothing else references them.
  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+2mF9WQAAAABJRU5ErkJggg==', 'base64')
  const tinyPngPath = path.join(tmp, 'tiny.png')
  fs.writeFileSync(tinyPngPath, tinyPng)
  const mediaView = await tool.execute({ action: 'show', name: '媒体清理测试', blocks: [{ type: 'image', src: tinyPngPath, alt: 'tiny' }] }, exec)
  const mediaDoc = JSON.parse(fs.readFileSync(mediaView.filePath, 'utf8'))
  const tinyMediaName = mediaDoc.blocks[0].src.replace('/media/', '')
  const tinyMediaPath = path.join(mediaCacheDir, tinyMediaName)
  assert.ok(fs.existsSync(tinyMediaPath))
  await tool.execute({ action: 'close', name: '媒体清理测试' }, exec)
  const deleteMedia = await http({ action: 'view-file-delete', sessionId: 's1', absPath: mediaView.filePath })
  assert.equal(deleteMedia.status, 200)
  assert.equal(deleteMedia.body.mediaRemoved, 1)
  assert.equal(deleteMedia.body.mediaFreedBytes, tinyPng.length)
  assert.equal(fs.existsSync(tinyMediaPath), false)
  assert.equal(fs.existsSync(path.join(mediaCacheDir, keepMediaName)), true)
  // Native audio blocks: local WAV materialized to /media, served with byte-range support for seeking.
  const wavBytes = Buffer.alloc(44 + 800)
  wavBytes.write('RIFF', 0); wavBytes.writeUInt32LE(36 + 800, 4); wavBytes.write('WAVE', 8)
  wavBytes.write('fmt ', 12); wavBytes.writeUInt32LE(16, 16); wavBytes.writeUInt16LE(1, 20); wavBytes.writeUInt16LE(1, 22)
  wavBytes.writeUInt32LE(8000, 24); wavBytes.writeUInt32LE(16000, 28); wavBytes.writeUInt16LE(2, 32); wavBytes.writeUInt16LE(16, 34)
  wavBytes.write('data', 36); wavBytes.writeUInt32LE(800, 40)
  const wavPath = path.join(tmp, 'tone.wav')
  fs.writeFileSync(wavPath, wavBytes)
  const audioView = await tool.execute({ action: 'show', name: '音频测试', blocks: [{ type: 'audio', src: wavPath, title: '测试音频', caption: '说明' }] }, exec)
  assert.equal(audioView.ok, true)
  const audioDoc = JSON.parse(fs.readFileSync(audioView.filePath, 'utf8'))
  const audioSrc = audioDoc.blocks[0].src
  assert.ok(audioSrc.startsWith('/media/') && audioSrc.endsWith('.wav'))
  const audioUrl = new URL(audioSrc, requestUrl.origin)
  audioUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  const fullAudio = await fetch(audioUrl)
  assert.equal(fullAudio.status, 200)
  assert.equal(fullAudio.headers.get('content-type'), 'audio/wav')
  assert.equal(fullAudio.headers.get('accept-ranges'), 'bytes')
  assert.equal(Buffer.compare(Buffer.from(await fullAudio.arrayBuffer()), wavBytes), 0)
  const rangeAudio = await fetch(audioUrl, { headers: { Range: 'bytes=0-15' } })
  assert.equal(rangeAudio.status, 206)
  assert.equal(rangeAudio.headers.get('content-range'), `bytes 0-15/${wavBytes.length}`)
  assert.equal((await rangeAudio.arrayBuffer()).byteLength, 16)
  const badRange = await fetch(audioUrl, { headers: { Range: 'bytes=999999-' } })
  assert.equal(badRange.status, 416)
  // Large local video files are referenced (streamed via /localfile with Range) instead of copied.
  const bigSize = 81 * 1024 * 1024
  const bigMp4 = path.join(tmp, 'big-course.mp4')
  fs.writeFileSync(bigMp4, Buffer.alloc(64))
  fs.truncateSync(bigMp4, bigSize)
  const bigView = await tool.execute({ action: 'show', name: '本地视频', blocks: [{ type: 'video', title: '大视频', src: bigMp4 }] }, exec)
  assert.equal(bigView.ok, true)
  const bigDoc = JSON.parse(fs.readFileSync(bigView.filePath, 'utf8'))
  const bigSrc = bigDoc.blocks[0].src
  assert.ok(bigSrc.startsWith('/localfile/'), bigSrc)
  const localUrl = new URL(bigSrc, requestUrl.origin)
  localUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  const localRange = await fetch(localUrl, { headers: { Range: 'bytes=0-99' } })
  assert.equal(localRange.status, 206)
  assert.equal(localRange.headers.get('content-type'), 'video/mp4')
  assert.equal(localRange.headers.get('content-range'), `bytes 0-99/${bigSize}`)
  assert.equal((await localRange.arrayBuffer()).byteLength, 100)
  // The shared MathML allowlist module is served to the sandboxed window page.
  const assetUrl = new URL('/assets/mathml-allowlist.js', requestUrl.origin)
  assetUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  const assetRes = await fetch(assetUrl)
  assert.equal(assetRes.status, 200)
  const assetText = await assetRes.text()
  assert.ok(assetText.includes('MATHML_TAGS') && assetText.includes("'notation'"))

  // Settings "通用窗口文件" list: view-file-open reopens an own saved view file by absPath.
  const reopened = await http({ action: 'view-file-open', sessionId: 's1', absPath: shown.filePath })
  assert.equal(reopened.status, 200)
  assert.equal(reopened.body.ok, true)
  assert.equal(reopened.body.surface, 'sidebar')
  assert.ok(typeof reopened.body.url === 'string' && reopened.body.url.includes('/window?'))
  const foreignOpen = await http({ action: 'view-file-open', sessionId: 's1', absPath: path.join(tmp, 'not-a-view.json') })
  assert.equal(foreignOpen.status, 404)
  const liveList = await http({ action: 'session-views-list', sessionId: 's1' })
  assert.equal(liveList.status, 200)
  assert.equal(liveList.body.ok, true)
  assert.ok(liveList.body.views.some(one => one.name === '阶段小测' && one.kinds && one.blocks >= 3))

  console.log('host view-files integration tests passed')
} finally {
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
  await new Promise(resolve => setTimeout(resolve, 100))
  fs.rmSync(tmp, { recursive: true, force: true })
}
