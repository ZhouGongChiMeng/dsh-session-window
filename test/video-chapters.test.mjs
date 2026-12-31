import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-video-chapters-'))
process.env.DSH_HOME = tmp
let handler = null
let tool = null
const cleanups = []
const ctx = {
  effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },
  inject(names, callback) {
    if (names.includes('webServer')) callback({ webServer: { register(config) { handler = config.handler; return () => {} } } })
  },
  systemPrompt: { section() {} },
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
  const res = { writeHead(code) { status = code }, end(text) { payload += text } }
  await handler(req, res)
  return { status, body: payload ? JSON.parse(payload) : {} }
}

try {
  const mod = await import('../host.js')
  mod.apply(ctx)
  assert.ok(tool && tool.name === 'session_view')
  assert.ok(handler)

  // Sidebar surface so open requests are observable through the pending poll.
  const prefs = await http({ action: 'window-prefs-set', prefs: { surface: 'sidebar' } })
  assert.equal(prefs.status, 200)
  assert.equal(prefs.body.prefs.surface, 'sidebar')

  // Any tool call records agent.session.cwd for the session (the view library root).
  const exec = { agent: { session: { id: 's1', cwd: tmp } } }
  await tool.execute({ action: 'list' }, exec)

  const dir = path.join(tmp, 'views', 'reports')
  fs.mkdirSync(dir, { recursive: true })
  const doc = {
    format: 'dsh.session-view', version: 1, id: 'vid000000001', owner: 'session-window', pinned: false,
    name: '中医75题视频跳转', title: '2012中医基础知识试卷·75题逐题讲解', subtitle: '', category: 'reports', revision: 3,
    createdAt: 1, updatedAt: 2, width: 1080, height: 860,
    blocks: [{
      type: 'video', src: '/media/' + 'a'.repeat(64) + '.mp4', title: '75 题',
      chapters: [
        { time: 28, title: '第1题', note: '笔记一' },
        { time: 60, title: '第2题', children: [{ time: 75, title: '第2题·补充', note: '子节点笔记' }] },
        { time: 120, title: '第5题', note: '笔记五' },
      ],
    }],
    assessment: null, submission: null, records: null,
  }
  const ownFile = path.join(dir, '中医75题视频跳转-abc123.dshview.json')
  fs.writeFileSync(ownFile, JSON.stringify(doc, null, 2), 'utf8')
  // A file owned by another plugin must never be indexed.
  fs.writeFileSync(path.join(dir, 'foreign.dshview.json'), JSON.stringify({ ...doc, id: 'foreign', owner: 'other-plugin', name: '别人的视图' }), 'utf8')

  // 1) Index: own saved video views only, nested child chapters flattened.
  const list = await http({ action: 'video-chapters-list', sessionId: 's1' })
  assert.equal(list.status, 200)
  assert.equal(list.body.ok, true)
  assert.equal(list.body.videos.length, 1)
  const video = list.body.videos[0]
  assert.equal(video.name, '中医75题视频跳转')
  assert.equal(video.title, '2012中医基础知识试卷·75题逐题讲解')
  assert.deepEqual(video.chapters.map(c => [c.title, c.time]), [['第1题', 28], ['第2题', 60], ['第2题·补充', 75], ['第5题', 120]])
  assert.equal(video.chapters[3].note, '笔记五')
  assert.equal(video.absPath, ownFile)

  // 2) Open a chapter: sidebar request carries focus + seek for the window page.
  const open = await http({ action: 'video-open', sessionId: 's1', absPath: video.absPath, chapter: '第5题' })
  assert.equal(open.status, 200)
  assert.equal(open.body.ok, true)
  assert.equal(open.body.chapter, '第5题')
  assert.equal(open.body.time, 120)
  assert.equal(open.body.surface, 'sidebar')
  const pending = await http({ action: 'pending', sessionId: 's1' })
  const req = pending.body.surfaceRequests.find(r => r.name === '中医75题视频跳转')
  assert.ok(req, 'video view request queued for the sidebar')
  const url = new URL(req.url)
  assert.equal(url.pathname, '/window')
  assert.equal(url.searchParams.get('focus'), '第5题')
  assert.equal(url.searchParams.get('seek'), '120')
  assert.ok(url.searchParams.get('token'))
  assert.equal(pending.body.surfaceRequests.length, 1)

  // 3) Nested child chapters are addressable too.
  const openChild = await http({ action: 'video-open', sessionId: 's1', chapter: '第2题·补充' })
  assert.equal(openChild.status, 200)
  assert.equal(openChild.body.time, 75)
  const pending2 = await http({ action: 'pending', sessionId: 's1' })
  assert.equal(new URL(pending2.body.surfaceRequests[0].url).searchParams.get('seek'), '75')

  // 4) Unknown chapter -> 404 with a helpful message; a wrong absPath falls back to other own videos.
  const missing = await http({ action: 'video-open', sessionId: 's1', chapter: '第99题' })
  assert.equal(missing.status, 404)
  assert.equal(missing.body.ok, false)
  assert.match(missing.body.error, /第99题/)
  const fallback = await http({ action: 'video-open', sessionId: 's1', absPath: path.join(dir, 'foreign.dshview.json'), chapter: '第1题' })
  assert.equal(fallback.status, 200)
  assert.equal(fallback.body.time, 28)

  // 5) Request validation.
  const noChapter = await http({ action: 'video-open', sessionId: 's1', chapter: '   ' })
  assert.equal(noChapter.status, 400)
  const noSession = await http({ action: 'video-open', chapter: '第1题' })
  assert.equal(noSession.status, 400)

  // 6) A brand-new scene session (not yet in sessionCwds) still sees the
  //    workspace's own video views through the known session cwds.
  const otherSession = await http({ action: 'video-chapters-list', sessionId: 'brand-new-session' })
  assert.equal(otherSession.status, 200)
  assert.equal(otherSession.body.videos.length, 1)

  console.log('video chapters tests passed')
} finally {
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}
