import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStore } from '../host/store.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-store-test-'))
try {
  const file = path.join(dir, 'state.json')
  const legacy = {
    version: 1,
    theme: null,
    sessions: {
      s1: {
        updatedAt: 1,
        views: {
          旧视图: {
            name: '旧视图', title: '旧视图', revision: 2, blocks: [], updatedAt: 5,
            quiz: { deadlineAt: 999, feedback: 'immediate', selfReview: true },
            study: { attempts: [{ at: 5, score: 1, maxScore: 2 }], wrong: { q1: { count: 1, lastAt: 5 } }, updatedAt: 5 },
          },
        },
      },
    },
    sharedBanks: { 旧题库: { name: '旧题库', questions: [] } },
    scenes: { study: { id: 'study', name: '学习' } },
  }
  const original = JSON.stringify(legacy)
  fs.writeFileSync(file, original, 'utf8')

  const store = createStore({ dataDir: dir, log: () => {} })
  // Loading must not rewrite the file (the old store created a built-in scene on load).
  assert.equal(fs.readFileSync(file, 'utf8'), original)

  const view = store.getView('s1', '旧视图')
  assert.equal(view.assessment.deadlineAt, 999)
  assert.equal(view.assessment.feedback, 'immediate')
  assert.equal('quiz' in view, false)
  assert.equal(view.records.attempts.length, 1)
  assert.equal('study' in view, false)
  assert.equal(typeof store.getBank, 'undefined')
  assert.equal(typeof store.putSharedBank, 'undefined')
  assert.equal(typeof store.listScenes, 'undefined')

  store.setRecords('s1', '旧视图', { attempts: [], wrong: {}, updatedAt: 7 })
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  const saved = raw.sessions.s1.views['旧视图']
  assert.equal(saved.records.updatedAt, 7)
  assert.equal('study' in saved, false)
  assert.equal(saved.assessment.deadlineAt, 999)
  assert.equal('quiz' in saved, false)
  // Legacy top-level data is preserved verbatim but no longer interpreted.
  assert.deepEqual(raw.sharedBanks, legacy.sharedBanks)
  assert.deepEqual(raw.scenes, legacy.scenes)
  assert.equal(raw.theme, null)

  store.setTheme({ colorScheme: 'dark' })
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).theme.colorScheme, 'dark')
  console.log('store tests passed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
