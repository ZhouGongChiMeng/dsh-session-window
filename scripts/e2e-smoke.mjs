#!/usr/bin/env node
/**
 * DOM-level end-to-end smoke test: boot the real host, create a view, then
 * render the window page in headless Edge (`--dump-dom`) and assert that the
 * client JS actually rendered the blocks. No screenshots, no GUI.
 *
 * Edge is Windows/Chromium-only: when it is missing the script reports SKIP
 * and exits 0 (so CI on Linux is unaffected).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-e2e-'))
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
  const res = {
    writeHead(code) { status = code },
    end(text) { payload += text },
  }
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

function runEdge(edgeExe, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(edgeExe, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += d })
    child.stderr.on('data', (d) => { stderr += d })
    const timer = setTimeout(() => { child.kill('SIGTERM') }, 30000)
    child.on('error', reject)
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }) })
  })
}

async function main() {
  const mod = await import('../host.js')
  mod.apply(ctx)
  assert.ok(tool && tool.name === 'session_view')
  assert.ok(handler)

  await http({ action: 'window-prefs-set', prefs: { surface: 'sidebar' } })
  const exec = { agent: { session: { id: 's1', cwd: tmp } } }
  const mp4 = Buffer.alloc(20)
  mp4.write('ftyp', 4, 'ascii')
  mp4.write('isom', 8, 'ascii')
  const shown = await tool.execute({
    action: 'show', name: 'e2e-冒烟',
    blocks: [
      { type: 'heading', text: 'e2e 冒烟标题' },
      { type: 'text', text: '这是正文段落。' },
      { type: 'table', columns: [{ key: 'a', label: '甲' }, { key: 'b', label: '乙' }], rows: [{ a: 'A1', b: 'B1' }, { a: 'A2', b: 'B2' }] },
      { type: 'formula', mathml: '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mrow><mfrac><mtext>a</mtext><mtext>b</mtext></mfrac><mtext>+</mtext><mtext>c</mtext></mrow></math>', text: 'a/b + c', caption: '公式：a/b + c' },
      { type: 'markdown', text: '链接 [示例](https://example.com) 与 **粗体**' },
      { type: 'video', title: '章节视频', src: 'data:video/mp4;base64,' + mp4.toString('base64'), tracks: [{ src: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n你好\n', srclang: 'zh', label: '中文', default: true }], chapters: [{ time: 5, title: '章节一' }, { time: 30, title: '章节二', note: '备注' }] },
      { type: 'drawer', title: '补充资料', button: '打开补充资料', open: true, blocks: [{ type: 'heading', text: '抽屉标题' }, { type: 'text', text: '抽屉内部内容' }] },
    ],
  }, exec)
  assert.equal(shown.ok, true)

  const pending = await http({ action: 'pending', sessionId: 's1' })
  assert.equal(pending.status, 200)
  const request = pending.body.surfaceRequests?.[0]
  assert.ok(request && request.url, 'surface request URL present')
  const url = request.url

  const edge = findEdge()
  if (!edge) {
    console.log('SKIP headless Edge render (msedge.exe not found)')
    console.log('E2E_SUMMARY: pass=0 fail=0 skip=1')
    return
  }

  const profile = path.join(tmp, 'edge-profile')
  const result = await runEdge(edge, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--no-proxy-server', `--user-data-dir=${profile}`, '--timeout=8000', '--dump-dom', url,
  ])
  if (result.code !== 0) {
    throw new Error('Edge dump-dom exited code=' + result.code + ' stdout=' + result.stdout.length + ': ' + result.stderr.slice(-600))
  }
  const dom = result.stdout || ''
  const checks = ['e2e 冒烟标题', 'A2', 'B2', '公式：a/b + c', '<math', 'href="https://example.com/"', '粗体', '章节视频', '章节一', '章节二', '<track', '0:05', '0:30', 'drawer-panel', '抽屉内部内容']
  for (const token of checks) {
    if (!dom.includes(token)) {
      const at = dom.indexOf('示例')
      console.error('DOM length:', dom.length, 'link snippet:', at >= 0 ? dom.slice(Math.max(0, at - 200), at + 200) : '(no 示例)')
      throw new Error('DOM missing token: ' + token)
    }
  }
  console.log('PASS headless Edge render: heading/table/formula/markdown all present')
  console.log('E2E_SUMMARY: pass=1 fail=0 skip=0')
}

try {
  await main()
} catch (error) {
  console.error('FAIL e2e-smoke:', error.message)
  console.error('E2E_SUMMARY: pass=0 fail=1 skip=0')
  process.exitCode = 1
} finally {
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}
