#!/usr/bin/env node
/**
 * DOM + submission end-to-end test for the interactive question blocks:
 * render the quiz view in headless Edge and assert the question controls are in
 * the DOM, then POST the answers to the loopback /api/submit and read the
 * graded result back through the `answers` tool. No screenshots, no GUI.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-e2e-quiz-'))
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

const BLOCKS = [
  { type: 'heading', text: '题目冒烟' },
  { type: 'choice', id: 'q1', label: '单选：寒热往来属', options: ['太阳', '少阳'], answer: ['少阳'], points: 2 },
  { type: 'choice', id: 'q2', label: '多选：气血同病见', multiple: true, options: ['气虚', '血虚', '气滞血瘀'], answer: ['气虚', '气滞血瘀'], points: 2 },
  { type: 'input', id: 'q3', label: '填空：五行中“木”生', answer: '火', points: 1 },
  { type: 'judge', id: 'q4', label: '判断：脾主运化', answer: true, points: 1 },
  { type: 'match', id: 'q5', label: '连线：阴阳属性', left: ['阴', '阳'], right: ['静', '动'], answer: { '阴': '静', '阳': '动' }, points: 2 },
]

async function main() {
  const mod = await import('../host.js')
  mod.apply(ctx)
  assert.ok(tool && tool.name === 'session_view')
  assert.ok(handler)

  await http({ action: 'window-prefs-set', prefs: { surface: 'sidebar' } })
  const exec = { agent: { session: { id: 's1', cwd: tmp } } }
  const shown = await tool.execute({ action: 'show', name: 'e2e-题目', blocks: BLOCKS }, exec)
  assert.equal(shown.ok, true)

  const pending = await http({ action: 'pending', sessionId: 's1' })
  assert.equal(pending.status, 200)
  const request = pending.body.surfaceRequests?.[0]
  assert.ok(request && request.url, 'surface request URL present')
  const url = request.url

  const edge = findEdge()
  if (edge) {
    const profile = path.join(tmp, 'edge-profile')
    const result = await runEdge(edge, [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
      '--no-proxy-server', `--user-data-dir=${profile}`, '--timeout=8000', '--dump-dom', url,
    ])
    if (result.code !== 0) throw new Error('Edge dump-dom exited code=' + result.code + ': ' + result.stderr.slice(-600))
    const dom = result.stdout || ''
    const tokens = ['题目冒烟', '单选：寒热往来属', '太阳', '少阳', '多选：气血同病见', '气滞血瘀', '填空：五行中“木”生', '判断：脾主运化', '连线：阴阳属性', '阴', '静', '阳', '动']
    for (const token of tokens) {
      if (!dom.includes(token)) throw new Error('DOM missing token: ' + token)
    }
    console.log('PASS headless Edge render: 5 question types present in DOM')
  } else {
    console.log('SKIP headless Edge render (msedge.exe not found)')
  }

  const requestUrl = new URL(url)
  const submitUrl = new URL('/api/submit', requestUrl.origin)
  submitUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  const submitted = await fetch(submitUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's1', view: 'e2e-题目', answers: { q1: ['少阳'], q2: ['气虚', '气滞血瘀'], q3: '火', q4: true, q5: { '阴': '静', '阳': '动' } } }),
  })
  assert.equal(submitted.status, 200)
  const submittedBody = await submitted.json()
  assert.equal(submittedBody.ok, true)
  assert.equal(submittedBody.grading.score, 8, 'all questions graded full marks')

  const answers = await tool.execute({ action: 'answers', name: 'e2e-题目' }, exec)
  assert.equal(answers.submitted, true)
  assert.equal(answers.grading.score, 8)
  console.log('PASS submit + answers read-back: score 8/8')

  // Negative path: a second view, fully wrong answers, must grade 0 and persist.
  await tool.execute({ action: 'show', name: 'e2e-题目-错', blocks: BLOCKS }, exec)
  const wrongSubmitUrl = new URL('/api/submit', requestUrl.origin)
  wrongSubmitUrl.searchParams.set('token', requestUrl.searchParams.get('token'))
  const wrongSubmitted = await fetch(wrongSubmitUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 's1', view: 'e2e-题目-错', answers: { q1: ['太阳'], q2: [], q3: '水', q4: false, q5: { '阴': '动', '阳': '静' } } }),
  })
  assert.equal(wrongSubmitted.status, 200)
  const wrongBody = await wrongSubmitted.json()
  assert.equal(wrongBody.ok, true)
  assert.equal(wrongBody.grading.score, 0, 'fully wrong answers grade 0')
  const wrongAnswers = await tool.execute({ action: 'answers', name: 'e2e-题目-错' }, exec)
  assert.equal(wrongAnswers.submitted, true)
  assert.equal(wrongAnswers.grading.score, 0)
  console.log('PASS wrong-answer path: score 0/8 and persisted')
  console.log('E2E_SUMMARY: pass=3 fail=0 skip=' + (edge ? '0' : '1'))
}

try {
  await main()
} catch (error) {
  console.error('FAIL e2e-quiz:', error.message)
  console.error('E2E_SUMMARY: pass=0 fail=1 skip=0')
  process.exitCode = 1
} finally {
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
}
