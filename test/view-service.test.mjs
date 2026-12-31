import assert from 'node:assert/strict'
import { createViewService, VIEW_SERVICE_VERSION } from '../host/view-service.js'

const data = new Map()
const opened = []
const pendingClosed = []
let failOpen = null
const logs = []
const store = {
  getView(sessionId, name) { return data.get(sessionId)?.get(name) ?? null },
  listViews(sessionId) { return [...(data.get(sessionId)?.values() ?? [])].map(view => ({ name: view.name, title: view.title, revision: view.revision })) },
  putView(sessionId, view) { if (!data.has(sessionId)) data.set(sessionId, new Map()); data.get(sessionId).set(view.name, view) },
  removeView(sessionId, name) { data.get(sessionId)?.delete(name) },
}
function buildChangedView(sessionId, args, action) {
  if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('需要 name')
  if (action === 'update' && !store.getView(sessionId, args.name.trim())) throw new Error('视图不存在，无法 update')
  const previous = store.getView(sessionId, args.name.trim())
  const view = {
    name: args.name.trim(), title: args.title ?? previous?.title ?? args.name.trim(),
    blocks: args.blocks ?? previous?.blocks ?? [], revision: (previous?.revision ?? 0) + 1,
    ...(args.submission ? { submission: args.submission } : {}), ...(args.draft ? { draft: args.draft } : {}),
  }
  if (!data.has(sessionId)) data.set(sessionId, new Map())
  data.get(sessionId).set(view.name, view)
  return view
}
const cleanViewName = raw => { if (typeof raw !== 'string' || !raw.trim()) throw new Error('name 必须是非空字符串'); return raw.trim() }
const cleanWindowName = raw => { if (raw === undefined || raw === null) return 'main'; if (typeof raw !== 'string') throw new Error('window 必须是字符串'); return raw.trim() || 'main' }
async function openWindowFor(sessionId, view, windowName) {
  if (failOpen) throw new Error(failOpen)
  opened.push({ sessionId, name: view.name, windowName })
}
function viewSummary(view) {
  return { name: view.name, title: view.title, revision: view.revision, blocks: view.blocks.length }
}
const service = createViewService({
  store, buildChangedView, openWindowFor, cleanViewName, cleanWindowName, viewSummary,
  resolvePending(sessionId, name, payload) { pendingClosed.push({ sessionId, name, payload }) },
  log: (...args) => logs.push(args.join(' ')),
})
const api = service.api
assert.equal(api.version, VIEW_SERVICE_VERSION)
assert.deepEqual(['show', 'update', 'open', 'close', 'get', 'list', 'getSubmission', 'onSubmitted', 'onClosed'].filter(key => typeof api[key] === 'function'), ['show', 'update', 'open', 'close', 'get', 'list', 'getSubmission', 'onSubmitted', 'onClosed'])

await assert.rejects(() => api.show('', { name: 'x' }), /sessionId/)
await assert.rejects(() => api.show('s1', null), /视图配置对象/)
await assert.rejects(() => api.show('s1', { name: '' }), /name/)
const shown = await api.show('s1', { name: '报表', title: '月度报告', blocks: [{ type: 'table' }], window: 'w2' })
assert.equal(shown.ok, true)
assert.equal(shown.revision, 1)
assert.equal(shown.window, 'w2')
assert.deepEqual(opened.at(-1), { sessionId: 's1', name: '报表', windowName: 'w2' })
await assert.rejects(() => api.show('s1', { name: '坏配置', blocks: [], assessment: 'bad' }), /assessment 必须是对象/)
assert.equal(store.getView('s1', '坏配置'), null)
await api.show('s1', { name: '限时卷', blocks: [], assessment: { deadlineAt: 123, timeLimitSec: 60, feedback: 'deferred', selfReview: true } })
assert.equal(api.get('s1', '限时卷').assessment.deadlineAt, 123)
assert.equal(api.get('s1', '限时卷').assessment.selfReview, true)
assert.equal('quiz' in api.get('s1', '限时卷'), false)
await assert.rejects(() => api.show('s1', { name: '坏反馈', blocks: [], assessment: { feedback: 'later' } }), /feedback 只能是/)
await assert.rejects(() => api.show('s1', { name: '坏自评', blocks: [], assessment: { selfReview: 'yes' } }), /selfReview 必须是布尔值/)
await assert.rejects(() => api.show('s1', { name: '坏截止', blocks: [], assessment: { deadlineAt: 'soon' } }), /deadlineAt 必须是/)

const updated = await api.update('s1', { name: '报表', title: '新标题' })
assert.equal(updated.revision, 2)
assert.equal(updated.title, '新标题')
const updateNoOpen = await api.update('s1', { name: '报表', open: false })
assert.equal(updateNoOpen.revision, 3)
assert.equal(opened.length, 3)
await assert.rejects(() => api.update('s1', { name: '不存在' }), /视图不存在/)

// Opening failure: view stays saved and error is surfaced.
failOpen = 'electron exploded'
await assert.rejects(() => api.show('s1', { name: '失败视图' }), error => /失败视图.*已保存.*electron exploded/.test(error.message))
assert.ok(store.getView('s1', '失败视图'))
await assert.rejects(() => api.open('s1', '缺失'), /没有名为/)
failOpen = null
const reopened = await api.open('s1', '报表', 'w3')
assert.equal(reopened.name, '报表')
assert.equal(reopened.window, 'w3')
assert.deepEqual(opened.at(-1), { sessionId: 's1', name: '报表', windowName: 'w3' })

// get/list clone; submission retrieval before and after submit.
const view = store.getView('s1', '报表')
view.submission = { at: 1790000000000, answers: { q1: ['a'] }, note: '补充', grading: { score: 1, maxScore: 1, items: [] } }
const fetched = api.get('s1', '报表')
fetched.blocks.push({ type: 'mutated' })
assert.equal(api.get('s1', '报表').blocks.length, 1)
assert.equal(api.list('s1').length, 3)
const submission = api.getSubmission('s1', '报表')
assert.equal(submission.submitted, true)
assert.deepEqual(submission.answers, { q1: ['a'] })
assert.equal(submission.note, '补充')
assert.equal(submission.grading.score, 1)
submission.answers.q1.push('changed')
assert.deepEqual(api.getSubmission('s1', '报表').answers, { q1: ['a'] })
store.getView('s1', '失败视图').draft = { answers: { q: 'draft' } }
assert.equal(api.getSubmission('s1', '失败视图').submitted, false)
assert.throws(() => api.getSubmission('s1', 'missing'), /没有名为/)

// Submitted events: cloned payload, dispose works, listener failure is logged and isolated.
const events = []
const disposeSubmit = api.onSubmitted(event => { events.push(event); throw new Error('boom') })
await api.show('s1', { name: '事件视图', blocks: [] })
service.emitSubmitted({ sessionId: 's1', viewName: '事件视图', answers: { a: 1 }, grading: { score: 0, items: [] } })
await new Promise(resolve => setTimeout(resolve, 20))
assert.equal(events.length, 1)
assert.equal(events[0].answers.a, 1)
assert.ok(logs.some(line => line.includes('boom')))
events[0].answers.a = 99
disposeSubmit()
service.emitSubmitted({ sessionId: 's1', viewName: '事件视图', answers: { a: 2 } })
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(events.length, 1)
assert.throws(() => api.onSubmitted('nope'), /需要函数/)

// Closed events and pending-ask resolution.
const closed = []
const disposeClosed = api.onClosed(event => closed.push(event))
const closedResult = await api.close('s1', '报表')
assert.equal(closedResult.name, '报表')
assert.equal(store.getView('s1', '报表'), null)
assert.equal(pendingClosed.length, 1)
assert.equal(pendingClosed[0].payload.reason, 'view_closed')
await new Promise(resolve => setTimeout(resolve, 10))
assert.equal(closed.length, 1)
assert.equal(closed[0].name, '报表')
disposeClosed()
await assert.rejects(() => api.close('s1', '报表'), /没有名为/)
console.log('view service tests passed')
