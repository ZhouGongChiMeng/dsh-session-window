/**
 * Internal view service for first-party upper plugins (for example the
 * Scene mode study module). It is a thin programmatic wrapper around the same
 * view store, block validator and native window launcher used by session_view.
 * It does not call a model and does not decide layout: callers pass blocks.
 */
// v3: adds queryTable/exportView so upper plugins share the window's table
// sort/filter/paging and CSV/JSON/HTML export semantics.
export const VIEW_SERVICE_VERSION = 3

function isPlainObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value) }
function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)) }
function requireSessionId(sessionId) {
  if (typeof sessionId !== 'string' || sessionId.trim() === '') throw new Error('视图服务需要 sessionId')
  return sessionId
}
function requireSpec(spec) {
  if (!isPlainObject(spec)) throw new Error('视图服务需要视图配置对象')
  return spec
}

export function createViewService({
  store, buildChangedView, openWindowFor, cleanViewName, cleanWindowName, viewSummary,
  resolvePending = () => {}, queryTable = null, exportView = null, log = () => {},
}) {
  const submittedListeners = new Set()
  const closedListeners = new Set()
  const reviewListeners = new Set()
  function requireName(name) { return cleanViewName(name) }
  function requireWindow(windowName) { return cleanWindowName(windowName) }
  function failOpen(view, error, prefix = '窗口打开失败') {
    // Match session_view semantics: the view is saved before launch, so keep
    // the saved view and surface the launcher error to the caller.
    throw new Error(`视图「${view.name}」已保存，但${prefix}：${error?.message ?? error}`)
  }
  function validateAssessment(spec) {
    if (spec.assessment === undefined) return
    const assessment = spec.assessment
    if (!isPlainObject(assessment)) throw new Error('assessment 必须是对象')
    if (assessment.feedback !== undefined && assessment.feedback !== 'immediate' && assessment.feedback !== 'deferred') {
      throw new Error('assessment.feedback 只能是 immediate 或 deferred')
    }
    if (assessment.selfReview !== undefined && typeof assessment.selfReview !== 'boolean') {
      throw new Error('assessment.selfReview 必须是布尔值')
    }
    if (assessment.deadlineAt !== undefined && assessment.deadlineAt !== null && !Number.isFinite(assessment.deadlineAt)) {
      throw new Error('assessment.deadlineAt 必须是时间戳数字或 null')
    }
  }
  function attachAssessment(view, sid, spec) {
    if (spec.assessment === undefined && spec.handoff !== true) return view
    // Generic timed/graded-form metadata. The window runtime reads only the
    // documented generic fields (startedAt, deadlineAt, feedback, selfReview);
    // any other data is opaque and belongs to the upper plugin, which gets it
    // back through get() and onSubmitted().
    if (spec.assessment !== undefined) view.assessment = clone(spec.assessment)
    if (spec.handoff === true) view.handoffEnabled = true
    store.putView(sid, view)
    return view
  }
  async function show(sessionId, rawSpec) {
    const sid = requireSessionId(sessionId)
    const spec = requireSpec(rawSpec)
    validateAssessment(spec)
    const view = buildChangedView(sid, { ...spec, action: 'show' }, 'show')
    attachAssessment(view, sid, spec)
    const windowName = requireWindow(spec.window)
    try { await openWindowFor(sid, view, windowName) } catch (error) { failOpen(view, error) }
    return { ok: true, ...clone(viewSummary(view)), window: windowName }
  }
  async function update(sessionId, rawSpec) {
    const sid = requireSessionId(sessionId)
    const spec = requireSpec(rawSpec)
    validateAssessment(spec)
    const view = buildChangedView(sid, { ...spec, action: 'update' }, 'update')
    attachAssessment(view, sid, spec)
    const windowName = requireWindow(spec.window)
    if (spec.open !== false) {
      try { await openWindowFor(sid, view, windowName) } catch (error) { failOpen(view, error) }
    }
    return { ok: true, ...clone(viewSummary(view)), window: windowName }
  }
  async function open(sessionId, name, windowName = 'main') {
    const sid = requireSessionId(sessionId)
    const view = store.getView(sid, requireName(name))
    if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
    const win = requireWindow(windowName)
    try { await openWindowFor(sid, view, win) } catch (error) { throw new Error(`窗口打开失败：${error?.message ?? error}`) }
    return { ok: true, name: view.name, title: view.title, revision: view.revision, window: win }
  }
  async function close(sessionId, name) {
    const sid = requireSessionId(sessionId)
    const clean = requireName(name)
    const view = store.getView(sid, clean)
    if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
    try { resolvePending(sid, clean, { ok: true, action: 'ask', name: clean, submitted: false, reason: 'view_closed', message: '视图已关闭，未收到提交。' }) } catch (error) { log('resolve pending on close failed:', error?.message ?? error) }
    store.removeView(sid, clean)
    for (const listener of closedListeners) {
      try { Promise.resolve(listener(clone({ sessionId: sid, name: clean, title: view.title }))).catch(error => log('view closed listener failed:', error?.message ?? error)) } catch (error) { log('view closed listener failed:', error?.message ?? error) }
    }
    return { ok: true, name: clean, title: view.title }
  }
  function get(sessionId, name) {
    const sid = requireSessionId(sessionId)
    const view = store.getView(sid, requireName(name))
    return view ? clone(view) : null
  }
  function list(sessionId) {
    const sid = requireSessionId(sessionId)
    return clone(store.listViews(sid))
  }
  function getSubmission(sessionId, name) {
    const sid = requireSessionId(sessionId)
    const view = store.getView(sid, requireName(name))
    if (!view) throw new Error(`本会话没有名为「${name}」的视图`)
    if (!view.submission) return { submitted: false, ...(view.draft ? { draft: clone(view.draft) } : {}) }
    const submission = view.submission
    return {
      submitted: true,
      at: submission.at,
      submittedAt: new Date(submission.at).toISOString(),
      answers: clone(submission.answers),
      ...(submission.note ? { note: submission.note } : {}),
      ...(submission.grading ? { grading: clone(submission.grading) } : {}),
    }
  }
  function queryTableView(sessionId, name, options = {}) {
    const sid = requireSessionId(sessionId)
    if (typeof queryTable !== 'function') throw new Error('view service: queryTable is not wired')
    return queryTable(sid, requireName(name), options)
  }
  function exportViewData(sessionId, name, options = {}) {
    const sid = requireSessionId(sessionId)
    if (typeof exportView !== 'function') throw new Error('view service: exportView is not wired')
    return exportView(sid, requireName(name), options)
  }
  function onSubmitted(listener) {
    if (typeof listener !== 'function') throw new Error('onSubmitted 需要函数')
    submittedListeners.add(listener)
    return () => submittedListeners.delete(listener)
  }
  function onClosed(listener) {
    if (typeof listener !== 'function') throw new Error('onClosed 需要函数')
    closedListeners.add(listener)
    return () => closedListeners.delete(listener)
  }
  function onReview(listener) {
    if (typeof listener !== 'function') throw new Error('onReview 需要函数')
    reviewListeners.add(listener)
    return () => reviewListeners.delete(listener)
  }
  // Host-internal only: not part of the public api object given to plugins.
  function emitSubmitted(payload) {
    if (!payload || typeof payload.sessionId !== 'string') return
    const event = clone(payload)
    for (const listener of submittedListeners) {
      try { Promise.resolve(listener(event)).catch(error => log('view submitted listener failed:', error?.message ?? error)) } catch (error) { log('view submitted listener failed:', error?.message ?? error) }
    }
  }
  // Host-internal: asks upper plugins to handle a post-submission
  // self-assessment (for example to update a spaced-review schedule). Returns
  // the first non-null result; null means no upper plugin owns this review.
  function requestReview(payload) {
    const event = clone(payload)
    for (const listener of reviewListeners) {
      try { const result = listener(event); if (result) return result } catch (error) { log('view review listener failed:', error?.message ?? error) }
    }
    return null
  }
  const api = {
    version: VIEW_SERVICE_VERSION,
    show, update, open, close, get, list, getSubmission, onSubmitted, onClosed, onReview, queryTable: queryTableView, exportView: exportViewData,
  }
  return { api, emitSubmitted, requestReview }
}
