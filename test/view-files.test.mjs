import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createViewFileSync, detectCategory, slugifyTitle, documentFromView,
  validateViewDocument, VIEW_FILE_EXT, scanOwnViewFiles, pruneOwnViewFiles,
} from '../host/view-files.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-view-files-'))
try {
  // Category is derived from generic block content only.
  assert.equal(detectCategory({ blocks: [{ type: 'choice', answer: ['A'] }] }), 'quizzes')
  assert.equal(detectCategory({ blocks: [{ type: 'input' }] }), 'surveys')
  assert.equal(detectCategory({ blocks: [{ type: 'stats' }] }), 'dashboards')
  assert.equal(detectCategory({ blocks: [{ type: 'table' }] }), 'reports')
  assert.equal(detectCategory({ blocks: [] }), 'others')
  assert.equal(slugifyTitle('错题/重练: "小卷"?'), '错题-重练-小卷')
  assert.equal(slugifyTitle(''), 'view')
  assert.ok(slugifyTitle('x'.repeat(200)).length <= 40)

  const sync = createViewFileSync({ log: () => {} })
  const baseView = {
    name: '错题重练卷', title: '错题重练卷', subtitle: '练习',
    blocks: [{ type: 'choice', id: 'q1', label: '题目', options: ['A', 'B'], answer: ['A'] }],
    width: 900, height: 720, revision: 1, createdAt: 1700000000000, updatedAt: 1700000000000,
    submission: null, records: null,
  }
  // No cwd and no configured root: no file is invented.
  assert.equal(sync.assignViewFile(baseView, { prefs: {} }), null)

  const file = sync.assignViewFile(baseView, { cwd: tmp, prefs: {} })
  assert.ok(file)
  assert.equal(file.category, 'quizzes')
  assert.ok(file.absPath.startsWith(path.join(tmp, 'views', 'quizzes') + path.sep))
  assert.ok(file.absPath.endsWith(VIEW_FILE_EXT))
  assert.equal(file.relPath, ['views', 'quizzes', path.basename(file.absPath)].join('/'))
  // assigning twice keeps the same file (updates rewrite it).
  assert.equal(sync.assignViewFile(baseView, { cwd: tmp, prefs: {} }), file)

  sync.saveView(baseView)
  assert.ok(fs.existsSync(file.absPath))
  const doc = validateViewDocument(JSON.parse(fs.readFileSync(file.absPath, 'utf8')))
  assert.equal(doc.id, file.id)
  assert.equal(doc.format, 'dsh.session-view')
  assert.equal(doc.revision, 1)
  assert.equal(doc.blocks[0].id, 'q1')
  assert.equal(doc.draft, undefined)
  assert.equal(doc.handoff, undefined)

  // Later mutations rewrite the same file.
  baseView.revision = 2
  baseView.submission = { at: 1700000001000, answers: { q1: ['A'] }, grading: { score: 1, maxScore: 1 } }
  sync.saveView(baseView)
  const doc2 = JSON.parse(fs.readFileSync(file.absPath, 'utf8'))
  assert.equal(doc2.revision, 2)
  assert.equal(doc2.submission.answers.q1[0], 'A')

  // External edit is picked up on next refresh.
  const edited = JSON.parse(fs.readFileSync(file.absPath, 'utf8'))
  edited.title = '外部改过的标题'
  edited.revision = 3
  fs.writeFileSync(file.absPath, JSON.stringify(edited), 'utf8')
  const future = Date.now() + 2000
  fs.utimesSync(file.absPath, future / 1000, future / 1000)
  const applied = sync.refreshView(baseView)
  assert.equal(applied, true)
  assert.equal(baseView.title, '外部改过的标题')
  assert.equal(baseView.revision, 3)
  // draft / handoff stay local to state and are not touched by the document.
  baseView.draft = { answers: { q1: ['B'] } }
  assert.equal(sync.refreshView(baseView), false)
  assert.deepEqual(baseView.draft, { answers: { q1: ['B'] } })

  // Invalid external content is rejected and leaves the last good view intact.
  fs.writeFileSync(file.absPath, '{not json', 'utf8')
  const errs = []
  const sync2 = createViewFileSync({ log: (...args) => errs.push(args.join(' ')) })
  fs.utimesSync(file.absPath, new Date(future + 4000), new Date(future + 4000))
  assert.equal(sync2.refreshView(baseView), false)
  assert.equal(baseView.title, '外部改过的标题')
  assert.ok(errs.length > 0)

  // A configured library root overrides the workspace views/ default.
  const custom = path.join(tmp, 'my-library')
  const second = { ...baseView, name: '报告', title: '报告', blocks: [{ type: 'table' }], file: undefined }
  const f2 = sync.assignViewFile(second, { cwd: tmp, prefs: { viewRoot: custom } })
  assert.ok(f2.absPath.startsWith(path.join(custom, 'reports') + path.sep))
  assert.equal(f2.relPath, ['my-library', 'reports', path.basename(f2.absPath)].join('/'))
  sync.saveView(second)
  assert.ok(fs.existsSync(f2.absPath))
  assert.equal(documentFromView(second).category, 'reports')

  // Owner boundary + retention: only session-window files are scanned/pruned;
  // pinned, active and plugin-owned files survive.
  const lib = path.join(tmp, 'lib')
  const sync3 = createViewFileSync({ log: () => {} })
  function makeView(name, { owner = 'session-window', pinned = false, ageDays = 0 } = {}) {
    const view = { ...baseView, name, title: name, owner, pinned, blocks: [{ type: 'table' }], file: undefined, submission: null, records: null }
    sync3.assignViewFile(view, { cwd: tmp, prefs: { viewRoot: lib } })
    sync3.saveView(view)
    const t = Date.now() - ageDays * 86400000
    fs.utimesSync(view.file.absPath, t / 1000, t / 1000)
    return view
  }
  const old = makeView('old', { ageDays: 10 })
  const fresh = makeView('fresh')
  const pinned = makeView('pinned', { ageDays: 30, pinned: true })
  const active = makeView('active', { ageDays: 10 })
  const plugin = makeView('plugin', { owner: 'scene-study', ageDays: 30 })
  const listed = scanOwnViewFiles(lib).map(one => one.name).sort()
  assert.deepEqual(listed, ['active', 'fresh', 'old', 'pinned'])
  const pruned = pruneOwnViewFiles(lib, { maxAgeDays: 7, maxFiles: 200, activePaths: [active.file.absPath], now: Date.now() })
  assert.equal(fs.existsSync(old.file.absPath), false)
  assert.equal(fs.existsSync(fresh.file.absPath), true)
  assert.equal(fs.existsSync(pinned.file.absPath), true)
  assert.equal(fs.existsSync(active.file.absPath), true)
  assert.equal(fs.existsSync(plugin.file.absPath), true)
  assert.deepEqual(pruned.removed.map(one => one.title), ['old'])

  // Count cap: oldest removable files go first; pinned is skipped.
  const lib2 = path.join(tmp, 'lib2')
  const sync4 = createViewFileSync({ log: () => {} })
  function makeCapped(name, ageHours) {
    const view = { ...baseView, name, title: name, owner: 'session-window', pinned: false, blocks: [{ type: 'table' }], file: undefined, submission: null, records: null }
    sync4.assignViewFile(view, { cwd: tmp, prefs: { viewRoot: lib2 } })
    sync4.saveView(view)
    const t = Date.now() - ageHours * 3600000
    fs.utimesSync(view.file.absPath, t / 1000, t / 1000)
    return view
  }
  const cap1 = makeCapped('cap1', 3)
  const cap2 = makeCapped('cap2', 2)
  const cap3 = makeCapped('cap3', 1)
  pruneOwnViewFiles(lib2, { maxAgeDays: 100, maxFiles: 2, now: Date.now() })
  assert.equal(fs.existsSync(cap1.file.absPath), false)
  assert.equal(fs.existsSync(cap2.file.absPath), true)
  assert.equal(fs.existsSync(cap3.file.absPath), true)
  console.log('view-files tests passed')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
