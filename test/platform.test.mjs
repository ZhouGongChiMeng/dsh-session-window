import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPlatform, DEFAULT_STRATEGY_ID, PLATFORM_API_VERSION } from '../host/platform.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-session-platform-test-'))
try {
  const platform = createPlatform({ dataDir: dir })
  const api = platform.api
  assert.equal(api.version, PLATFORM_API_VERSION)
  assert.equal(api.getCapabilities().length, 45)
  for (const removed of ['bank', 'quiz', 'dashboard', 'wrongbook']) assert.equal(api.getCapabilities().some(one => one.id === removed), false)
  for (const id of ['divider', 'quote', 'code']) assert.equal(api.getCapabilities().some(one => one.id === id), true)
  assert.equal(api.getCapabilities().some(one => one.id === 'table' && one.available), true)
  for (const id of ['table-query', 'export', 'import']) assert.equal(api.getCapabilities().some(one => one.id === id && one.available), true)
  for (const id of ['slides', 'accordion', 'formula', 'tabs', 'gallery', 'cards', 'drawer', 'audio', 'video']) assert.equal(api.getCapabilities().some(one => one.id === id && one.available), true)
  let state = api.listStrategies()
  assert.equal(state.length, 3)
  const def = state.find(one => one.id === DEFAULT_STRATEGY_ID)
  assert.equal(def.source, 'builtin')
  assert.equal(def.readonly, true)
  assert.equal(def.enabled, true)
  assert.equal(api.getSettings().strategyEnabled, true)
  assert.equal(api.getSettings().defaultStrategyId, DEFAULT_STRATEGY_ID)
  let effective = api.resolveStrategy({ sessionId: 's1', scopes: [] })
  assert.equal(effective.strategy.id, DEFAULT_STRATEGY_ID)
  assert.equal(effective.source, 'global')
  assert.ok(effective.strategy.prompt.includes('session_view'))

  // Strategy master switch off: no prompt regardless of bindings.
  api.updateSettings({ strategyEnabled: false })
  effective = api.resolveStrategy({ sessionId: 's1', scopes: [] })
  assert.equal(effective.strategy, null)
  assert.equal(effective.source, 'disabled')
  api.updateSettings({ strategyEnabled: true })

  // User strategy CRUD and validation.
  const mine = api.createUserStrategy({ name: '我的报告规则', description: 'test', prompt: '只在报告时调用 session_view', requires: ['table', 'chart'], tags: ['report'] })
  assert.match(mine.id, /^user\//)
  assert.equal(mine.source, 'user')
  assert.equal(mine.readonly, false)
  assert.deepEqual(mine.requires, ['table', 'chart'])
  assert.equal(api.getStrategy(mine.id).prompt, '只在报告时调用 session_view')
  // Returned copies are detached from internal state.
  mine.prompt = 'mutated local copy'
  assert.equal(api.getStrategy(api.listStrategies().find(one => one.name === '我的报告规则').id).prompt, '只在报告时调用 session_view')
  const updated = api.updateUserStrategy(api.listStrategies().find(one => one.name === '我的报告规则').id, { prompt: '新版规则：报表优先', name: '我的报告规则 2' })
  assert.equal(updated.prompt, '新版规则：报表优先')
  assert.equal(updated.name, '我的报告规则 2')
  assert.throws(() => api.createUserStrategy({ name: '', prompt: 'x' }), /不能为空/)
  assert.throws(() => api.createUserStrategy({ name: 'x', prompt: '' }), /不能为空/)
  assert.throws(() => api.createUserStrategy({ name: 'x'.repeat(61), prompt: 'x' }), /最多 60/)
  assert.throws(() => api.createUserStrategy({ name: 'x', prompt: 'x'.repeat(8001) }), /最多 8000/)
  assert.throws(() => api.updateUserStrategy(DEFAULT_STRATEGY_ID, { prompt: 'hack' }), /用户创建/)
  assert.throws(() => api.setStrategyEnabled(DEFAULT_STRATEGY_ID, 'yes'), /布尔值/)

  // Builtin can be disabled/re-enabled; bound disabled strategy falls back with reason.
  api.bindStrategy({ kind: 'global' }, DEFAULT_STRATEGY_ID)
  api.setStrategyEnabled(DEFAULT_STRATEGY_ID, false)
  effective = api.resolveStrategy({ sessionId: 's1', scopes: [] })
  assert.equal(effective.strategy, null)
  assert.match(effective.reason, /已停用/)
  api.setStrategyEnabled(DEFAULT_STRATEGY_ID, true)
  assert.equal(api.resolveStrategy({ sessionId: 's1', scopes: [] }).strategy.id, DEFAULT_STRATEGY_ID)

  // Precedence: session > scene > preset > global, and null blocks fallback.
  const report = api.listStrategies().find(one => one.name === '我的报告规则 2')
  const conservative = api.listStrategies().find(one => one.id === 'session-window/conservative')
  api.bindStrategy({ kind: 'preset', id: 'scene' }, report.id)
  api.bindStrategy({ kind: 'scene', id: 'study' }, conservative.id)
  assert.equal(api.resolveStrategy({ sessionId: 's2', scopes: [{ kind: 'preset', id: 'scene' }, { kind: 'scene', id: 'study' }] }).strategy.id, conservative.id)
  assert.equal(api.resolveStrategy({ sessionId: 's2', scopes: [{ kind: 'preset', id: 'scene' }] }).strategy.id, report.id)
  api.bindStrategy({ kind: 'session', id: 's2' }, DEFAULT_STRATEGY_ID)
  assert.equal(api.resolveStrategy({ sessionId: 's2', scopes: [{ kind: 'preset', id: 'scene' }, { kind: 'scene', id: 'study' }] }).source, 'session:s2')
  api.bindStrategy({ kind: 'session', id: 's2' }, null)
  effective = api.resolveStrategy({ sessionId: 's2', scopes: [{ kind: 'preset', id: 'scene' }] })
  assert.equal(effective.strategy, null)
  assert.equal(effective.source, 'session:s2')
  assert.equal(effective.blocked, true)
  api.clearBinding({ kind: 'session', id: 's2' })

  // Scope providers are queried dynamically and cleaned up on dispose.
  const disposeScope = api.registerScopeProvider({
    kind: 'scene',
    list() { return [{ id: 'study', name: '学习' }, 'exam'] },
    activeFor(sessionId) { return sessionId === 's3' ? 'study' : null },
  })
  assert.deepEqual(api.listScopes().map(one => one.kind + ':' + one.id + ':' + one.name), ['scene:study:学习', 'scene:exam:exam'])
  assert.deepEqual(api.activeScopes('s3'), [{ kind: 'scene', id: 'study' }])
  assert.equal(api.resolveStrategy({ sessionId: 's3' }).strategy.id, conservative.id)
  assert.equal(api.resolveStrategy({ sessionId: 's4' }).strategy.id, DEFAULT_STRATEGY_ID)
  disposeScope()
  assert.equal(api.resolveStrategy({ sessionId: 's3' }).strategy.id, DEFAULT_STRATEGY_ID)

  // Plugin strategies: namespaced, readonly, duplicate protected, dispose unregisters.
  assert.throws(() => api.registerStrategy({ id: 'bad id', name: 'x', prompt: 'x' }), /命名空间/)
  assert.throws(() => api.registerStrategy({ id: 'other-one/x', owner: 'memory-plugin', name: 'x', prompt: 'x' }), /命名空间必须/)
  const disposePlugin = api.registerStrategy({
    id: 'memory-plugin/visual', owner: 'memory-plugin', name: '记忆可视化', prompt: '用表格展示记忆结构', requires: ['table', 'not-real'],
  })
  const pluginStrategy = api.getStrategy('memory-plugin/visual')
  assert.equal(pluginStrategy.source, 'plugin')
  assert.equal(pluginStrategy.readonly, true)
  assert.deepEqual(pluginStrategy.requires, ['table'])
  assert.throws(() => api.registerStrategy({ id: 'memory-plugin/visual', owner: 'memory-plugin', name: 'dup', prompt: 'x' }), /已存在/)
  assert.throws(() => api.setStrategyEnabled('memory-plugin/visual', false), /由所属插件管理/)
  api.bindStrategy({ kind: 'scene', id: 'memory' }, 'memory-plugin/visual')
  assert.equal(api.resolveStrategy({ sessionId: 's5', scopes: [{ kind: 'scene', id: 'memory' }] }).strategy.id, 'memory-plugin/visual')
  disposePlugin()
  effective = api.resolveStrategy({ sessionId: 's5', scopes: [{ kind: 'scene', id: 'memory' }] })
  assert.equal(effective.strategy.id, DEFAULT_STRATEGY_ID)
  assert.match(effective.reason, /已不存在/)

  // Delete user strategy clears references and sets global to explicit no strategy.
  api.updateSettings({ defaultStrategyId: report.id })
  assert.equal(api.resolveStrategy({ sessionId: 's6', scopes: [] }).strategy.id, report.id)
  const del = api.deleteUserStrategy(report.id)
  assert.equal(del.cleared, true)
  assert.equal(api.getStrategy(report.id), null)
  assert.equal(api.getSettings().defaultStrategyId, null)
  assert.equal(api.resolveStrategy({ sessionId: 's6', scopes: [] }).strategy, null)
  assert.equal(api.resolveStrategy({ sessionId: 's6', scopes: [] }).source, 'global')

  // Import/export: only user strategies are exported, import validates atomically.
  const exported = api.exportUserStrategies()
  assert.equal(exported.format, 'dsh-interactive-session-strategies')
  assert.equal(exported.version, 1)
  assert.equal(exported.strategies.length, 0)
  const draft = api.createUserStrategy({ name: '导出测试策略', description: 'for export', prompt: '报表优先', requires: ['table'], tags: ['report'] })
  const exported2 = api.exportUserStrategies()
  assert.equal(exported2.strategies.length, 1)
  assert.equal(exported2.strategies[0].name, '导出测试策略')
  assert.equal(Object.hasOwn(exported2.strategies[0], 'id'), false)
  const imported = api.importUserStrategies({
    format: 'dsh-interactive-session-strategies', version: 1,
    strategies: [
      { name: '导入策略 A', prompt: '规则 A', requires: ['table'], enabled: true },
      { name: '导入策略 B', prompt: '规则 B', enabled: false },
    ],
  })
  assert.equal(imported.count, 2)
  const importedB = api.getStrategy(imported.ids[1])
  assert.equal(importedB.source, 'user')
  assert.equal(importedB.name, '导入策略 B')
  assert.equal(importedB.enabled, false)
  const beforeBadImport = api.listStrategies().length
  assert.throws(() => api.importUserStrategies({ format: 'dsh-interactive-session-strategies', version: 1, strategies: [{ name: 'ok', prompt: 'ok' }, { name: '', prompt: 'bad' }] }), /第 2 条策略无效/)
  assert.equal(api.listStrategies().length, beforeBadImport, 'failed import must not partially create strategies')
  assert.throws(() => api.importUserStrategies('{bad json'), /不是有效的 JSON/)
  assert.throws(() => api.importUserStrategies({ format: 'other', version: 1, strategies: [] }), /不是交互式策略导出文件/)
  api.deleteUserStrategy(draft.id)
  for (const id of imported.ids) api.deleteUserStrategy(id)

  // Persistence round-trip: user strategies, settings, builtin state and bindings survive.
  api.updateSettings({ defaultStrategyId: 'session-window/report-first', strategyEnabled: true })
  api.setStrategyEnabled('session-window/conservative', false)
  const persistUser = api.createUserStrategy({ name: '持久化用户策略', prompt: '持久化规则正文' })
  api.bindStrategy({ kind: 'preset', id: 'standard' }, persistUser.id)
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'platform.json'), 'utf8'))
  assert.equal(saved.schemaVersion, 1)
  assert.equal(saved.settings.defaultStrategyId, 'session-window/report-first')
  const platform2 = createPlatform({ dataDir: dir })
  assert.equal(platform2.getSettings().defaultStrategyId, 'session-window/report-first')
  assert.equal(platform2.api.listStrategies().find(one => one.id === 'session-window/conservative').enabled, false)
  assert.equal(platform2.api.getStrategy(persistUser.id).prompt, '持久化规则正文')
  assert.equal(platform2.describe().bindings.preset.standard, persistUser.id)
  assert.equal(platform2.describe({ sessionId: 's7' }).settings.strategyEnabled, true)

  // Corrupt file falls back to defaults without throwing and reports a notice.
  fs.writeFileSync(path.join(dir, 'platform.json'), '{broken', 'utf8')
  const platform3 = createPlatform({ dataDir: dir })
  assert.match(platform3.describe().loadNotice, /平台配置读取失败/)
  assert.equal(platform3.getSettings().defaultStrategyId, DEFAULT_STRATEGY_ID)
  assert.equal(platform3.resolveStrategy({ sessionId: 's8', scopes: [] }).strategy.id, DEFAULT_STRATEGY_ID)
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
console.log('platform tests passed')
