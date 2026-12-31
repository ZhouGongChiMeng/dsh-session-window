#!/usr/bin/env node
/**
 * Real interactive video e2e for session-window.
 *
 * Boots the real host in a temp DSH_HOME, generates a small real H.264/AAC MP4
 * with ffmpeg, creates two views (timeline chapters <= 8 and a drawer-chapter
 * list > 8) with two WebVTT subtitle tracks, then drives headless Edge through
 * the DevTools protocol and verifies:
 *   - clicking a timeline marker actually seeks video.currentTime;
 *   - the active marker + "当前：…" label update after seeking;
 *   - clicking a chapter in the >8 drawer seeks the video and highlights it;
 *   - both subtitle tracks are present, cues load, and switching zh/en
 *     produces the expected active cues while playing.
 *
 * Requires Windows Edge (or DSH_EDGE) and ffmpeg (or DSH_FFMPEG / PATH).
 * When either is missing the script reports SKIP and exits 0 (CI-safe).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { Readable } from 'node:stream'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-e2e-video-'))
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

function findEdge() {
  for (const candidate of [
    process.env.DSH_EDGE,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  return null
}

function findFfmpeg() {
  for (const candidate of [process.env.DSH_FFMPEG, 'C:\\ffmpeg\\bin\\ffmpeg.exe']) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', windowsHide: true })
  return probe.status === 0 ? 'ffmpeg' : null
}

function makeVideo(ffmpeg, outFile) {
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', outFile,
  ]
  const r = spawnSync(ffmpeg, args, { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0 || !fs.existsSync(outFile) || fs.statSync(outFile).size < 1024) {
    throw new Error('ffmpeg failed: ' + String(r.stderr || '').slice(-400))
  }
  return fs.statSync(outFile).size
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
  })
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.nextId = 1
    this.pending = new Map()
    ws.addEventListener('message', (event) => {
      let msg
      try { msg = JSON.parse(String(event.data)) } catch { return }
      if (msg.id === undefined) return
      const pending = this.pending.get(msg.id)
      if (!pending) return
      this.pending.delete(msg.id)
      if (msg.error) pending.reject(new Error(msg.error.message || JSON.stringify(msg.error)))
      else pending.resolve(msg.result)
    })
    ws.addEventListener('close', () => {
      for (const [, p] of this.pending) p.reject(new Error('CDP websocket closed'))
      this.pending.clear()
    })
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', () => reject(new Error('CDP websocket connection failed')), { once: true })
    })
    return new Cdp(ws)
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error('CDP timeout: ' + method))
        }
      }, 15000).unref?.()
    })
  }

  close() { try { this.ws.close() } catch {} }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function evalValue(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (res.exceptionDetails) {
    throw new Error('page evaluate failed: ' + String(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)).slice(0, 500))
  }
  return res.result?.value
}

async function waitFor(fn, label, timeoutMs = 15000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await fn()
      if (last) return last
    } catch (error) { last = String(error?.message || error) }
    await sleep(intervalMs)
  }
  throw new Error('timeout waiting for ' + label + ': ' + JSON.stringify(last))
}

async function openEdge(edge, url, profile) {
  const port = await freePort()
  const child = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--no-proxy-server', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d) => { stderr += String(d) })

  const target = await waitFor(async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`)
    if (!res.ok) return null
    const list = await res.json()
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null
  }, 'Edge DevTools target (port ' + port + ')' + (stderr ? ' stderr=' + stderr.slice(-200) : ''), 20000, 200)
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Page.navigate', { url })
  await waitFor(() => evalValue(cdp, `document.readyState === 'complete' && !!document.querySelector('video')`), 'view page + video element')
  return { child, cdp }
}

async function main() {
  const edge = findEdge()
  const ffmpeg = findFfmpeg()
  if (!edge || !ffmpeg) {
    console.log('SKIP video interactive e2e (Edge=' + (edge ? 'yes' : 'no') + ', ffmpeg=' + (ffmpeg ? 'yes' : 'no') + ')')
    console.log('E2E_SUMMARY: pass=0 fail=0 skip=1')
    return
  }

  const mod = await import('../host.js')
  mod.apply(ctx)
  assert.ok(tool && tool.name === 'session_view')
  assert.ok(handler)
  await http({ action: 'window-prefs-set', prefs: { surface: 'sidebar' } })
  const exec = { agent: { session: { id: 's1', cwd: tmp } } }

  const mp4 = path.join(tmp, 'clip.mp4')
  const mp4Bytes = makeVideo(ffmpeg, mp4)
  console.log('fixture mp4 bytes=' + mp4Bytes)

  const zhVtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\n第一章 总论\n\n00:00:03.000 --> 00:00:06.000\n第二章 藏象\n\n00:00:06.000 --> 00:00:10.000\n第三章 经络\n'
  const enVtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nChapter 1 Overview\n\n00:00:03.000 --> 00:00:06.000\nChapter 2 Viscera\n\n00:00:06.000 --> 00:00:10.000\nChapter 3 Meridians\n'
  const zhFile = path.join(tmp, 'zh.vtt')
  const enFile = path.join(tmp, 'en.vtt')
  fs.writeFileSync(zhFile, zhVtt, 'utf8')
  fs.writeFileSync(enFile, enVtt, 'utf8')

  const tracks = [
    { src: zhFile, srclang: 'zh', label: '中文', default: true },
    { src: enFile, srclang: 'en', label: 'English' },
  ]
  const shownA = await tool.execute({
    action: 'show', name: 'e2e-视频时间轴', title: 'e2e 视频时间轴',
    blocks: [{
      type: 'video', title: '时间轴测试视频', src: mp4, tracks,
      chapters: [
        { time: 1, title: '第一章 总论', note: '笔记一：阴阳' },
        { time: 4, title: '第二章 藏象', note: '笔记二：五脏' },
        { time: 7, title: '第三章 经络', note: '笔记三：经络' },
      ],
    }],
  }, exec)
  assert.equal(shownA.ok, true)
  const pendingA = await http({ action: 'pending', sessionId: 's1' })
  const reqA = pendingA.body.surfaceRequests?.find((r) => r.name === 'e2e-视频时间轴')
  assert.ok(reqA && reqA.url, 'timeline view URL present')

  const tenChapters = Array.from({ length: 10 }, (_, i) => ({
    time: i, title: `第${i + 1}题`, note: `题目笔记 ${i + 1}：要点与答案摘要`,
  }))
  const shownB = await tool.execute({
    action: 'show', name: 'e2e-视频抽屉', title: 'e2e 视频抽屉',
    blocks: [{ type: 'video', title: '抽屉章节测试视频', src: mp4, tracks, chapters: tenChapters }],
  }, exec)
  assert.equal(shownB.ok, true)
  const pendingB = await http({ action: 'pending', sessionId: 's1' })
  const reqB = pendingB.body.surfaceRequests?.find((r) => r.name === 'e2e-视频抽屉')
  assert.ok(reqB && reqB.url, 'drawer view URL present')

  const profile = path.join(tmp, 'edge-profile')
  let edgeRun = null
  let pass = 0
  try {
    edgeRun = await openEdge(edge, reqA.url, profile)
    const cdp = edgeRun.cdp

    const meta = await waitFor(async () => {
      const m = await evalValue(cdp, `(() => { const v = document.querySelector('video'); return v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0 ? { readyState: v.readyState, duration: v.duration } : null })()`)
      return m
    }, 'video metadata')
    console.log('metadata duration=' + meta.duration.toFixed(2))

    const markers = await evalValue(cdp, `[...document.querySelectorAll('.video-timeline-marker')].map(b => ({ title: b.title, aria: b.getAttribute('aria-label'), left: b.style.left }))`)
    assert.equal(markers.length, 3, 'timeline has 3 markers')
    assert.match(markers[0].aria, /第一章 总论/)
    pass += 1
    console.log('PASS timeline markers rendered with times/titles')

    // Click the second marker (time=4) and verify the real video element seeks.
    const seek1 = await evalValue(cdp, `(async () => {
      const v = document.querySelector('video');
      const markers = [...document.querySelectorAll('.video-timeline-marker')];
      markers[1].click();
      await new Promise(resolve => {
        const done = () => resolve();
        if (Math.abs(v.currentTime - 4) < 0.25) return resolve();
        v.addEventListener('seeked', done, { once: true });
        setTimeout(done, 3000);
      });
      await new Promise(r => setTimeout(r, 250));
      return {
        currentTime: v.currentTime,
        active: markers.map(b => b.classList.contains('is-active')),
        label: document.querySelector('.video-timeline-label')?.textContent || '',
      };
    })()`)
    assert.ok(Math.abs(seek1.currentTime - 4) < 0.3, 'timeline marker click must seek currentTime to ~4s, got ' + seek1.currentTime)
    assert.deepEqual(seek1.active, [false, true, false], 'second marker active after seek, got ' + JSON.stringify(seek1.active))
    assert.match(seek1.label, /当前：第二章 藏象 · 0:04/, 'label reflects active chapter: ' + seek1.label)
    pass += 1
    console.log('PASS timeline marker click seeks real video + active marker/label update (currentTime=' + seek1.currentTime.toFixed(2) + ')')

    // Subtitles: both tracks present with metadata, cues load, default zh shows.
    const tracksInfo = await waitFor(async () => {
      const info = await evalValue(cdp, `(() => {
        const v = document.querySelector('video');
        return [...v.textTracks].map(t => ({
          kind: t.kind, label: t.label, language: t.language, mode: t.mode,
          cues: t.cues ? [...t.cues].map(c => ({ start: c.startTime, end: c.endTime, text: c.text })) : null,
        }));
      })()`)
      return info && info.length === 2 && Array.isArray(info[0].cues) && info[0].cues.length === 3 ? info : null
    }, 'default subtitle track loaded with 3 cues')
    assert.equal(tracksInfo[0].language, 'zh')
    assert.equal(tracksInfo[0].label, '中文')
    assert.equal(tracksInfo[0].mode, 'showing', 'default zh track should be showing, got ' + tracksInfo[0].mode)
    assert.equal(tracksInfo[1].language, 'en')
    assert.equal(tracksInfo[1].label, 'English')
    assert.match(tracksInfo[0].cues[0].text, /第一章 总论/)
    pass += 1
    console.log('PASS 2 subtitle tracks (zh default showing, en disabled) + zh 3 cues loaded')

    // Play a moment in Chinese and read activeCues, then switch to English and
    // verify its cue becomes active at the same timestamp region.
    const subCheck = await evalValue(cdp, `(async () => {
      const v = document.querySelector('video');
      v.muted = true;
      const wait = (ms) => new Promise(r => setTimeout(r, ms));
      const seekTo = async (t) => {
        await new Promise(resolve => {
          const done = () => resolve();
          if (Math.abs(v.currentTime - t) < 0.15) return resolve();
          v.addEventListener('seeked', done, { once: true });
          v.currentTime = t;
          setTimeout(done, 2000);
        });
      };
      const tracks = [...v.textTracks];
      const pick = (lang) => tracks.find(t => t.language === lang);
      const zh = pick('zh'); const en = pick('en');
      zh.mode = 'showing'; en.mode = 'disabled';
      for (let i = 0; i < 40 && !(zh.cues && zh.cues.length >= 3); i += 1) await wait(100);
      await seekTo(1.2); await v.play().catch(() => {}); await wait(450); v.pause();
      const zhActive = zh.activeCues ? [...zh.activeCues].map(c => c.text) : [];
      zh.mode = 'disabled'; en.mode = 'showing';
      for (let i = 0; i < 40 && !(en.cues && en.cues.length >= 3); i += 1) await wait(100);
      await seekTo(4.2); await v.play().catch(() => {}); await wait(450); v.pause();
      const enActive = en.activeCues ? [...en.activeCues].map(c => c.text) : [];
      return { zhActive, enActive, zhMode: zh.mode, enMode: en.mode, enCues: en.cues ? en.cues.length : null };
    })()`)
    assert.ok(subCheck.zhActive.some((t) => /第一章 总论/.test(t)), 'zh active cue at ~1.2s expected 第一章 总论, got ' + JSON.stringify(subCheck.zhActive))
    assert.ok(subCheck.enActive.some((t) => /Chapter 2 Viscera/.test(t)), 'en active cue at ~4.2s expected Chapter 2 Viscera, got ' + JSON.stringify(subCheck.enActive))
    pass += 1
    console.log('PASS multilingual subtitle switching yields expected active cues (zh@1.2s, en@4.2s)')
    cdp.close()
    edgeRun.child.kill()
    edgeRun = null

    // View B: >8 chapters -> drawer trigger; click item 7 and verify real seek + active/highlight/notes.
    edgeRun = await openEdge(edge, reqB.url, profile + '-b')
    const cdpB = edgeRun.cdp
    await waitFor(async () => {
      const m = await evalValue(cdpB, `(() => { const v = document.querySelector('video'); return v && v.readyState >= 1 && Number.isFinite(v.duration) && v.duration > 0 ? { duration: v.duration } : null })()`)
      return m
    }, 'drawer view video metadata')
    const trigger = await evalValue(cdpB, `(() => { const b = document.querySelector('.video-chapters-trigger'); return b ? b.textContent : null })()`)
    assert.match(String(trigger), /章节 · 10/, 'drawer trigger should say 章节 · 10')
    const drawerSeek = await evalValue(cdpB, `(async () => {
      const v = document.querySelector('video');
      document.querySelector('.video-chapters-trigger').click();
      await new Promise(r => setTimeout(r, 150));
      const items = [...document.querySelectorAll('.chapter-drawer-item')];
      const notes = items.map(b => b.querySelector('.chapter-drawer-note')?.textContent || '');
      const ranges = items.map(b => b.querySelector('.chapter-drawer-range')?.textContent || '');
      items[6].click();
      await new Promise(resolve => {
        const done = () => resolve();
        if (Math.abs(v.currentTime - 6) < 0.25) return resolve();
        v.addEventListener('seeked', done, { once: true });
        setTimeout(done, 3000);
      });
      await new Promise(r => setTimeout(r, 250));
      return {
        count: items.length,
        notes, ranges,
        currentTime: v.currentTime,
        active: items.map(b => b.classList.contains('is-active')),
        current: document.querySelector('.video-chapters-current')?.textContent || '',
      };
    })()`)
    assert.equal(drawerSeek.count, 10, 'drawer lists 10 chapters')
    assert.match(drawerSeek.notes[6], /题目笔记 7/)
    assert.match(drawerSeek.ranges[0], /0:00/)
    assert.ok(Math.abs(drawerSeek.currentTime - 6) < 0.3, 'drawer chapter click must seek currentTime to ~6s, got ' + drawerSeek.currentTime)
    assert.equal(drawerSeek.active[6], true, 'clicked drawer item highlighted')
    assert.match(drawerSeek.current, /当前：第7题 · 0:06/, 'current chapter text after drawer seek: ' + drawerSeek.current)
    pass += 1
    console.log('PASS >8 chapter drawer: 10 rows with notes/ranges; clicking item 7 seeks video and highlights it (currentTime=' + drawerSeek.currentTime.toFixed(2) + ')')
    cdpB.close()
    edgeRun.child.kill()
    edgeRun = null

    // Jump-from-errorbook path: the host opens the saved video view with a
    // one-shot ?focus=<chapter>&seek=<seconds> hint and the page consumes it.
    // A) timeline view: focus 第二章 藏象 (4s).
    const openFocusTimeline = await http({ action: 'video-open', sessionId: 's1', chapter: '第二章 藏象' })
    assert.equal(openFocusTimeline.status, 200, 'video-open timeline ok: ' + JSON.stringify(openFocusTimeline.body))
    assert.equal(openFocusTimeline.body.time, 4)
    const pendingFocusA = await http({ action: 'pending', sessionId: 's1' })
    const focusReqA = pendingFocusA.body.surfaceRequests?.find((r) => r.name === 'e2e-视频时间轴')
    assert.ok(focusReqA && focusReqA.url, 'timeline focus URL present')
    assert.equal(new URL(focusReqA.url).searchParams.get('focus'), '第二章 藏象')
    assert.equal(new URL(focusReqA.url).searchParams.get('seek'), '4')
    edgeRun = await openEdge(edge, focusReqA.url, profile + '-focus-a')
    const cdpFA = edgeRun.cdp
    const focusA = await waitFor(async () => {
      const state = await evalValue(cdpFA, `(() => {
        const v = document.querySelector('video');
        const markers = [...document.querySelectorAll('.video-timeline-marker')];
        return {
          ready: !!(v && v.readyState >= 1), currentTime: v ? v.currentTime : null,
          active: markers.map(b => b.classList.contains('is-active')),
          focus: markers.map(b => b.classList.contains('is-focus')),
          label: document.querySelector('.video-timeline-label')?.textContent || '',
        };
      })()`)
      return state && state.ready && Math.abs(state.currentTime - 4) < 0.35 && state.label.includes('当前：第二章 藏象') ? state : null
    }, 'focus timeline seek to 4s')
    assert.deepEqual(focusA.active, [false, true, false])
    assert.deepEqual(focusA.focus, [false, true, false])
    assert.match(focusA.label, /当前：第二章 藏象 · 0:04/)
    pass += 1
    console.log('PASS video-open focus (timeline): opens view at 第二章 藏象, currentTime=' + focusA.currentTime.toFixed(2) + ', label/highlight updated')
    cdpFA.close()
    edgeRun.child.kill()
    edgeRun = null

    // B) drawer view: focus 第7题 (6s) -> drawer auto-opens, row 7 focused/highlighted, note visible.
    const openFocusDrawer = await http({ action: 'video-open', sessionId: 's1', chapter: '第7题' })
    assert.equal(openFocusDrawer.status, 200, 'video-open drawer ok: ' + JSON.stringify(openFocusDrawer.body))
    assert.equal(openFocusDrawer.body.time, 6)
    const pendingFocusB = await http({ action: 'pending', sessionId: 's1' })
    const focusReqB = pendingFocusB.body.surfaceRequests?.find((r) => r.name === 'e2e-视频抽屉')
    assert.ok(focusReqB && focusReqB.url, 'drawer focus URL present')
    edgeRun = await openEdge(edge, focusReqB.url, profile + '-focus-b')
    const cdpFB = edgeRun.cdp
    const focusB = await waitFor(async () => {
      const state = await evalValue(cdpFB, `(() => {
        const v = document.querySelector('video');
        const items = [...document.querySelectorAll('.chapter-drawer-item')];
        return {
          ready: !!(v && v.readyState >= 1), currentTime: v ? v.currentTime : null,
          count: items.length,
          active: items.map(b => b.classList.contains('is-active')),
          focus: items.map(b => b.classList.contains('is-focus')),
          note7: items[6]?.querySelector('.chapter-drawer-note')?.textContent || '',
          current: document.querySelector('.video-chapters-current')?.textContent || '',
          drawerOpen: !!document.querySelector('.drawer-layer'),
        };
      })()`)
      return state && state.count === 10 && Math.abs(state.currentTime - 6) < 0.35 && state.current.includes('当前：第7题') ? state : null
    }, 'focus drawer seek to 6s + auto-open drawer')
    assert.equal(focusB.count, 10)
    assert.equal(focusB.drawerOpen, true, 'drawer auto-opened for the focused chapter')
    assert.equal(focusB.active[6], true, 'focused row active after seek')
    assert.equal(focusB.focus[6], true, 'focused row marked is-focus')
    assert.match(focusB.note7, /题目笔记 7/)
    assert.match(focusB.current, /当前：第7题 · 0:06/)
    pass += 1
    console.log('PASS video-open focus (drawer): auto-opens drawer, 第7题 row active/focused with note, currentTime=' + focusB.currentTime.toFixed(2))
    cdpFB.close()
    edgeRun.child.kill()
    edgeRun = null

    console.log('E2E_SUMMARY: pass=' + pass + ' fail=0 skip=0')
  } finally {
    if (edgeRun) { try { edgeRun.cdp.close() } catch {} try { edgeRun.child.kill() } catch {} }
  }
}

try {
  await main()
} catch (error) {
  console.error('FAIL e2e-video:', error.message)
  console.error('E2E_SUMMARY: pass=0 fail=1 skip=0')
  process.exitCode = 1
} finally {
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}
