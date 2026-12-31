/**
 * Interactive session platform: declarative prompt strategies, bindings and
 * plugin-facing registration API. This module never intercepts model output,
 * never calls an LLM and never executes strategy text. Strategies are prompts
 * injected through the standard systemPrompt.section mechanism.
 */
import fs from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const PLATFORM_API_VERSION = 1
export const DEFAULT_STRATEGY_ID = 'session-window/default'
export const STRATEGY_EXPORT_FORMAT = 'dsh-interactive-session-strategies'

export const CAPABILITIES = [
  { id: 'show', kind: 'action', description: '创建或整体替换并打开一个只读/交互视图' },
  { id: 'update', kind: 'action', description: '按名称更新已有视图或追加内容块' },
  { id: 'ask', kind: 'action', description: '打开视图并向用户收集结构化回答，可等待提交' },
  { id: 'open', kind: 'action', description: '重新打开已有视图窗口' },
  { id: 'close', kind: 'action', description: '删除视图并关闭窗口' },
  { id: 'list', kind: 'action', description: '列出当前会话的视图与共享题库' },
  { id: 'answers', kind: 'action', description: '读取最近一次提交的答案与成绩' },
  { id: 'history', kind: 'action', description: '读取自动判分记录与错题历史' },
  { id: 'table-query', kind: 'action', description: '按列排序/筛选/分页读取表格数据（与窗口交互同一套语义）' },
  { id: 'export', kind: 'action', description: '导出视图或表格为 CSV/JSON/可打印 HTML 文件' },
  { id: 'import', kind: 'action', description: '把 .doc/.docx/.ppt/.pptx 文档转成原生块（表格/图表/图片/幻灯片等）并打开视图；老格式经 officeKit 预转换' },
  { id: 'heading', kind: 'block', description: '标题块' },
  { id: 'text', kind: 'block', description: '普通文字块' },
  { id: 'markdown', kind: 'block', description: 'Markdown 文本块' },
  { id: 'note', kind: 'block', description: '提示/说明块' },
  { id: 'divider', kind: 'block', description: '分隔线' },
  { id: 'quote', kind: 'block', description: '引用块（可带来源）' },
  { id: 'code', kind: 'block', description: '代码块（可带语言标记）' },
  { id: 'stats', kind: 'block', description: '指标卡' },
  { id: 'progress', kind: 'block', description: '进度条组' },
  { id: 'checklist', kind: 'block', description: '清单' },
  { id: 'table', kind: 'block', description: '二维数据表格：表头点击排序、列内筛选、导出 CSV' },
  { id: 'bar', kind: 'block', description: '柱状图：图例显示/隐藏系列、悬停数值提示、导出/打印' },
  { id: 'line', kind: 'block', description: '折线图：图例显示/隐藏系列、悬停数值提示、导出/打印' },
  { id: 'area', kind: 'block', description: '面积图：图例显示/隐藏系列、悬停数值提示、导出/打印' },
  { id: 'pie', kind: 'block', description: '饼图/环图：点击扇区或图例突出显示、导出/打印' },
  { id: 'slides', kind: 'block', description: '原生幻灯片分页：缩略图、左右翻页、演讲者备注、全屏放映；每页可组合静态展示块' },
  { id: 'accordion', kind: 'block', description: '可折叠面板：点击标题展开/收起文字与嵌套静态展示块，适合渐进披露' },
  { id: 'formula', kind: 'block', description: '原生数学公式块：MathML（Chromium 原生渲染）或 text 回退；支持 OMML 自动转换' },
  { id: 'tabs', kind: 'block', description: '标签页切换面板：1–20 个标签，每个可放文字与嵌套静态展示块，支持键盘左右切换' },
  { id: 'gallery', kind: 'block', description: '图片画廊：1–24 张图片自适应网格，可固定 1–6 列，点击图片打开大图' },
  { id: 'cards', kind: 'block', description: '卡片网格：1–12 张卡片（标题/文字/数值/标签/色条/图片），可固定 1–4 列' },
  { id: 'drawer', kind: 'block', description: '通用抽屉：触发按钮打开侧滑面板，里面放任意静态展示块（列表/说明/表格等）' },
  { id: 'audio', kind: 'block', description: '原生音频播放器：HTML5 audio controls，支持 WAV/MP3/M4A/OGG/WebM 等' },
  { id: 'video', kind: 'block', description: '原生视频播放器：HTML5 video controls，支持 MP4/WebM/MOV 等，可带 poster、字幕 tracks 与章节 chapters（少则时间轴、多则章节抽屉）' },
  { id: 'steps', kind: 'block', description: '步骤列表' },
  { id: 'timeline', kind: 'block', description: '时间线' },
  { id: 'matrix', kind: 'block', description: '四象限矩阵' },
  { id: 'tree', kind: 'block', description: '树形结构' },
  { id: 'links', kind: 'block', description: '链接列表' },
  { id: 'image', kind: 'block', description: '图片块（本地绝对路径或 data URL，复制入缓存）' },
  { id: 'choice', kind: 'interaction', description: '单选/多选题，可自动判分' },
  { id: 'input', kind: 'interaction', description: '单行/多行文本输入题' },
  { id: 'judge', kind: 'interaction', description: '判断题' },
  { id: 'match', kind: 'interaction', description: '连线匹配题' },
].map(one => ({ ...one, version: 1, available: true }))

const CAPABILITY_IDS = new Set(CAPABILITIES.map(one => one.id))
const MAX_STRATEGY_PROMPT = 8000
const MAX_STRATEGY_NAME = 60
const MAX_STRATEGY_DESCRIPTION = 300

const BUILTIN_DEFINITIONS = [
  {
    id: DEFAULT_STRATEGY_ID,
    name: '默认交互策略',
    description: '内容适合以交互方式查看或作答时优先调用交互式会话；正文围绕窗口写结论与解读，不重复窗口内容。',
    prompt: [
      '【交互式会话 · 默认策略】',
      '当回复需要展示结构化对照表、数据报告、看板、多维比较、流程图或需要用户进行结构化反馈的内容时，优先调用 session_view：数据表用 action:"show" 与 type:"table" 块，图表/指标卡/时间线/流程/树形等用对应块；需要用户选择、填写或作答时用 action:"ask"（默认输入区答卷流程）或带 wait:true 的阻塞提问。不要只用 Markdown 表格替代可视化视图。',
      '调用 session_view 后，聊天正文只写结论、关键发现、差异原因、建议与待确认点，围绕弹窗内容解释；不要重复粘贴弹窗中的完整表格或明细，也不要用“如上表/下表”指向已经移到窗口中的内容。',
      '简单的一两句问答、闲聊、纯观点解释、用户明确要求纯文本或内容很短时，不必强行调用工具。多个独立交付物用不同的 name 分别调用。',
    ].join('\n'),
  },
  {
    id: 'session-window/report-first',
    name: '数据报告优先开窗',
    description: '偏数据/报告场景：只要出现多维数据、表格、指标或趋势，就优先用交互式窗口呈现，正文只保留结论与建议。',
    prompt: [
      '【交互式会话 · 数据报告优先策略】',
      '当回复涉及数据表、指标对比、趋势、经营/实验报告、统计结果、排行榜或多维清单时，优先调用 session_view 展示完整内容：表格使用 type:"table"，趋势用 line/area，对比用 bar，占比用 pie，关键数字用 stats，并可在同一视图组合标题、说明与图表块。',
      '正文不要复述完整表格或逐项数字，只写最有价值的结论、异常、原因分析和建议；需要用户对报告做选择、补充信息或确认时，调用 session_view action:"ask"，可用 wait:true 在得到用户回答后继续下一步。',
      '如果只是简单概念解释、短问答或用户明确要求纯文本，不必调用工具。',
    ].join('\n'),
  },
  {
    id: 'session-window/conservative',
    name: '克制使用（仅明确交互时）',
    description: '减少打扰：只有用户明确要求弹窗/可视化/出题，或任务本身必须收集结构化回答时才调用交互式工具。',
    prompt: [
      '【交互式会话 · 克制策略】',
      '默认直接用清晰简洁的文字回答；只有满足以下情况之一时才调用 session_view：①用户明确要求使用窗口、弹窗、可视化、表格视图或出题/答题；②任务必须收集结构化的用户选择、填空、判断或连线才能继续，或任务明确是学习测验/看板。',
      '即使调用工具，聊天正文也只写简短的引导、结论与解读，不重复窗口中的完整内容。用户没有要求复杂展示时，不要为了展示而调用工具。',
    ].join('\n'),
  },
]

const DEFAULT_SETTINGS = { strategyEnabled: true, defaultStrategyId: DEFAULT_STRATEGY_ID }

function clone(value) { return JSON.parse(JSON.stringify(value)) }
function isPlainObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value) }
function normalizeString(value, what, max, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw new Error(`${what} 必须是字符串`)
  const text = value.trim()
  if (!allowEmpty && !text) throw new Error(`${what} 不能为空`)
  if (text.length > max) throw new Error(`${what} 最多 ${max} 个字符`)
  return text
}
function normalizeRequires(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('requires 必须是字符串数组')
  return [...new Set(value.filter(one => typeof one === 'string' && one.trim()).map(one => one.trim().slice(0, 60)))].slice(0, 30)
}
function normalizeTags(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('tags 必须是字符串数组')
  return [...new Set(value.filter(one => typeof one === 'string' && one.trim()).map(one => one.trim().slice(0, 40)))].slice(0, 20)
}
function strategyFromInput(raw, { source, owner = 'user', readonly = false, id, createdAt, updatedAt, version = 1 }) {
  if (!isPlainObject(raw)) throw new Error('策略必须是对象')
  const now = Date.now()
  const name = normalizeString(raw.name, '策略名称', MAX_STRATEGY_NAME)
  const description = raw.description === undefined ? '' : normalizeString(raw.description, '策略说明', MAX_STRATEGY_DESCRIPTION, { allowEmpty: true })
  const prompt = normalizeString(raw.prompt, '提示词', MAX_STRATEGY_PROMPT)
  const requires = normalizeRequires(raw.requires)
  const tags = normalizeTags(raw.tags)
  return {
    id: id ?? `user/strategy-${now.toString(36)}-${randomUUID().slice(0, 6)}`,
    name, description, prompt, requires, tags,
    source, owner, readonly,
    version,
    enabled: raw.enabled !== false,
    createdAt: createdAt ?? now,
    updatedAt: updatedAt ?? now,
  }
}
function normalizeBindings(raw) {
  const result = {}
  if (!isPlainObject(raw)) return result
  for (const [kind, map] of Object.entries(raw)) {
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(kind) || !isPlainObject(map)) continue
    const cleaned = {}
    for (const [id, strategyId] of Object.entries(map)) {
      if (typeof strategyId === 'string' || strategyId === null) cleaned[id] = strategyId
    }
    result[kind] = cleaned
  }
  return result
}

export function createPlatform({ dataDir, log = () => {} }) {
  const file = join(dataDir, 'platform.json')
  const builtinMap = new Map(BUILTIN_DEFINITIONS.map(def => [def.id, { ...def, source: 'builtin', owner: 'session-window', readonly: true, version: 1, enabled: true, requires: [], tags: [] }]))
  const userStrategies = new Map()
  const pluginStrategies = new Map()
  const scopeProviders = new Map()
  const listeners = new Set()
  let loadNotice = ''
  let state = { schemaVersion: 1, settings: { ...DEFAULT_SETTINGS }, builtinEnabled: {}, userStrategies: [], bindings: {} }

  function publicBuiltin(def) {
    return { ...def, enabled: state.builtinEnabled[def.id] !== false, readonly: true, source: 'builtin' }
  }
  function hydrate(raw) {
    const next = { schemaVersion: 1, settings: { ...DEFAULT_SETTINGS }, builtinEnabled: {}, userStrategies: [], bindings: {} }
    if (!isPlainObject(raw)) throw new Error('平台数据不是对象')
    if (isPlainObject(raw.settings)) {
      if (typeof raw.settings.strategyEnabled === 'boolean') next.settings.strategyEnabled = raw.settings.strategyEnabled
      if (raw.settings.defaultStrategyId === null || typeof raw.settings.defaultStrategyId === 'string') next.settings.defaultStrategyId = raw.settings.defaultStrategyId
    }
    if (isPlainObject(raw.builtinEnabled)) for (const [key, value] of Object.entries(raw.builtinEnabled)) if (builtinMap.has(key) && typeof value === 'boolean') next.builtinEnabled[key] = value
    next.bindings = normalizeBindings(raw.bindings)
    if (Array.isArray(raw.userStrategies)) {
      for (const entry of raw.userStrategies) {
        try {
          if (!isPlainObject(entry) || typeof entry.id !== 'string' || !/^user\/[A-Za-z0-9._-]+$/.test(entry.id)) continue
          if (next.userStrategies.some(one => one.id === entry.id)) continue
          const strategy = strategyFromInput(entry, { source: 'user', owner: 'user', readonly: false, id: entry.id, createdAt: entry.createdAt, updatedAt: entry.updatedAt, version: 1 })
          strategy.enabled = entry.enabled !== false
          next.userStrategies.push(strategy)
        } catch (error) { log('skip invalid saved strategy:', error?.message ?? error) }
      }
    }
    return next
  }
  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
      state = hydrate(raw)
      for (const entry of state.userStrategies) userStrategies.set(entry.id, entry)
    } catch (error) {
      if (error && error.code !== 'ENOENT') { loadNotice = `平台配置读取失败，已使用默认设置：${error.message ?? error}`; log(loadNotice) }
      state = hydrate({})
    }
  }
  function save() {
    fs.mkdirSync(dataDir, { recursive: true })
    const temp = file + '.tmp-' + process.pid
    const data = { schemaVersion: 1, settings: state.settings, builtinEnabled: state.builtinEnabled, userStrategies: [...userStrategies.values()], bindings: state.bindings }
    fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(temp, file)
  }
  function notify() { for (const listener of listeners) { try { listener(getApi()) } catch (error) { log('platform listener failed:', error?.message ?? error) } } }
  function allStrategyMap() {
    const map = new Map()
    for (const [id, def] of builtinMap) map.set(id, publicBuiltin(def))
    for (const [id, def] of userStrategies) map.set(id, { ...def })
    for (const [id, def] of pluginStrategies) map.set(id, { ...def })
    return map
  }
  function listStrategies() { return [...allStrategyMap().values()].map(one => clone(one)) }
  function getStrategy(id) { const one = allStrategyMap().get(id); return one ? clone(one) : null }
  function getSettings() { return clone(state.settings) }
  function getCapabilities() { return clone(CAPABILITIES) }

  function updateSettings(patch) {
    if (!isPlainObject(patch)) throw new Error('settings 必须是对象')
    const next = { ...state.settings }
    if (patch.strategyEnabled !== undefined) {
      if (typeof patch.strategyEnabled !== 'boolean') throw new Error('strategyEnabled 必须是布尔值')
      next.strategyEnabled = patch.strategyEnabled
    }
    if (patch.defaultStrategyId !== undefined) {
      if (patch.defaultStrategyId !== null) {
        if (typeof patch.defaultStrategyId !== 'string' || !allStrategyMap().has(patch.defaultStrategyId)) throw new Error('默认策略不存在')
      }
      next.defaultStrategyId = patch.defaultStrategyId
    }
    state.settings = next
    save(); notify()
    return clone(state.settings)
  }
  function createUserStrategy(input) {
    const strategy = strategyFromInput(input, { source: 'user', owner: 'user', readonly: false })
    userStrategies.set(strategy.id, strategy)
    save(); notify()
    return clone(strategy)
  }
  function updateUserStrategy(id, patch) {
    const current = userStrategies.get(id)
    if (!current) throw new Error('只能修改用户创建的策略')
    if (!isPlainObject(patch)) throw new Error('修改内容必须是对象')
    const merged = { ...current }
    if (patch.name !== undefined) merged.name = patch.name
    if (patch.description !== undefined) merged.description = patch.description
    if (patch.prompt !== undefined) merged.prompt = patch.prompt
    if (patch.requires !== undefined) merged.requires = patch.requires
    if (patch.tags !== undefined) merged.tags = patch.tags
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') throw new Error('enabled 必须是布尔值')
      merged.enabled = patch.enabled
    }
    const normalized = strategyFromInput(merged, { source: 'user', owner: 'user', readonly: false, id: current.id, createdAt: current.createdAt, updatedAt: Date.now() })
    normalized.enabled = merged.enabled !== false
    userStrategies.set(id, normalized)
    save(); notify()
    return clone(normalized)
  }
  function deleteUserStrategy(id) {
    if (!userStrategies.has(id)) throw new Error('只能删除用户创建的策略')
    userStrategies.delete(id)
    let changed = false
    if (state.settings.defaultStrategyId === id) { state.settings.defaultStrategyId = null; changed = true }
    for (const map of Object.values(state.bindings)) {
      for (const [key, value] of Object.entries(map)) if (value === id) { map[key] = null; changed = true }
    }
    save(); notify()
    return { ok: true, id, cleared: changed }
  }
  function exportUserStrategies(ids) {
    const wanted = Array.isArray(ids) ? new Set(ids) : null
    return {
      format: STRATEGY_EXPORT_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      strategies: [...userStrategies.values()]
        .filter(one => wanted === null || wanted.has(one.id))
        .map(one => ({ name: one.name, description: one.description, prompt: one.prompt, requires: [...one.requires], tags: [...one.tags], enabled: one.enabled !== false })),
    }
  }
  function importUserStrategies(payload) {
    let data = payload
    if (typeof data === 'string') {
      try { data = JSON.parse(data) } catch { throw new Error('导入文件不是有效的 JSON') }
    }
    if (!isPlainObject(data)) throw new Error('导入内容必须是策略导出对象')
    if (data.format !== STRATEGY_EXPORT_FORMAT) throw new Error('不是交互式策略导出文件')
    if (data.version !== 1) throw new Error('不支持的策略导出版本')
    if (!Array.isArray(data.strategies)) throw new Error('导入文件缺少 strategies 数组')
    if (data.strategies.length === 0) throw new Error('导入文件中没有策略')
    if (data.strategies.length > 100) throw new Error('一次最多导入 100 条策略')
    const normalized = []
    for (let i = 0; i < data.strategies.length; i += 1) {
      const raw = data.strategies[i]
      try {
        if (!isPlainObject(raw)) throw new Error('策略必须是对象')
        const strategy = strategyFromInput(raw, { source: 'user', owner: 'user', readonly: false })
        strategy.enabled = raw.enabled !== false
        normalized.push(strategy)
      } catch (error) { throw new Error(`第 ${i + 1} 条策略无效：${error?.message ?? error}`) }
    }
    for (const strategy of normalized) userStrategies.set(strategy.id, strategy)
    save(); notify()
    return { count: normalized.length, ids: normalized.map(one => one.id) }
  }
  function setStrategyEnabled(id, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('enabled 必须是布尔值')
    if (builtinMap.has(id)) {
      if (enabled) delete state.builtinEnabled[id]; else state.builtinEnabled[id] = false
      save(); notify()
      return getStrategy(id)
    }
    if (userStrategies.has(id)) return updateUserStrategy(id, { enabled })
    if (pluginStrategies.has(id)) throw new Error('插件策略的启用状态由所属插件管理')
    throw new Error('策略不存在')
  }
  function registerStrategy(def) {
    if (!isPlainObject(def)) throw new Error('策略必须是对象')
    if (typeof def.id !== 'string' || !/^[a-z][a-z0-9-]*\/[A-Za-z0-9._-]+$/.test(def.id)) throw new Error('插件策略 id 必须带命名空间，例如 plugin-id/strategy-name')
    if (allStrategyMap().has(def.id)) throw new Error(`策略 id 已存在：${def.id}`)
    const owner = typeof def.owner === 'string' && def.owner.trim() ? def.owner.trim().slice(0, 80) : def.id.split('/')[0]
    if (def.id.split('/')[0] !== owner) throw new Error('插件策略 id 的命名空间必须与 owner 一致')
    const strategy = strategyFromInput(def, { source: 'plugin', owner, readonly: true, id: def.id })
    strategy.requires = strategy.requires.filter(id => CAPABILITY_IDS.has(id))
    pluginStrategies.set(def.id, strategy)
    notify()
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      if (pluginStrategies.get(def.id) === strategy) { pluginStrategies.delete(def.id); notify() }
    }
  }
  function registerScopeProvider(def) {
    if (!isPlainObject(def) || typeof def.activeFor !== 'function') throw new Error('scope provider 需要 activeFor(sessionId)')
    if (typeof def.kind !== 'string' || !/^[a-z][a-z0-9-]{0,30}$/.test(def.kind) || def.kind === 'global' || def.kind === 'session') throw new Error('scope provider 的 kind 不能是 global/session')
    const key = typeof def.id === 'string' && def.id.trim() ? def.id.trim() : def.kind
    if (scopeProviders.has(key)) throw new Error(`scope provider 已存在：${key}`)
    scopeProviders.set(key, def)
    let disposed = false
    return () => { if (disposed) return; disposed = true; if (scopeProviders.get(key) === def) scopeProviders.delete(key) }
  }
  function activeScopes(sessionId) {
    const seen = new Set()
    const list = []
    for (const provider of scopeProviders.values()) {
      try {
        const raw = provider.activeFor(sessionId)
        const values = Array.isArray(raw) ? raw : [raw]
        for (const value of values) {
          if (typeof value !== 'string' || !value || seen.has(provider.kind + ':' + value)) continue
          seen.add(provider.kind + ':' + value)
          list.push({ kind: provider.kind, id: value })
        }
      } catch (error) { log('scope provider failed:', error?.message ?? error) }
    }
    const rank = kind => kind === 'scene' ? 0 : kind === 'preset' ? 1 : 2
    return list.sort((a, b) => rank(a.kind) - rank(b.kind))
  }
  function listScopes() {
    const out = []
    for (const [providerId, provider] of scopeProviders) {
      if (typeof provider.list !== 'function') continue
      try {
        const items = provider.list()
        if (!Array.isArray(items)) continue
        for (const item of items) {
          if (typeof item === 'string' && item.trim()) out.push({ kind: provider.kind, providerId, id: item.trim(), name: item.trim() })
          else if (isPlainObject(item) && typeof item.id === 'string' && item.id.trim()) out.push({ kind: provider.kind, providerId, id: item.id.trim(), name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.id.trim(), ...(typeof item.description === 'string' ? { description: item.description } : {}) })
        }
      } catch (error) { log('scope provider list failed:', error?.message ?? error) }
    }
    return out
  }
  function resolveStrategy({ sessionId = '', scopes } = {}) {
    if (!state.settings.strategyEnabled) return { strategy: null, source: 'disabled', reason: '策略总开关已关闭' }
    const map = allStrategyMap()
    const notes = []
    const pick = (strategyId, source) => {
      if (strategyId === null) return { strategy: null, source, reason: '显式设为不使用交互式策略', blocked: true }
      if (typeof strategyId !== 'string') return undefined
      const strategy = map.get(strategyId)
      if (!strategy) { notes.push(`${source} 绑定的策略 ${strategyId} 已不存在`); return undefined }
      if (!strategy.enabled) { notes.push(`${source} 绑定的策略 ${strategyId} 已停用`); return undefined }
      return { strategy: clone(strategy), source, reason: notes.join('；') || '命中该作用域绑定' }
    }
    const sessionBindings = state.bindings.session || {}
    if (sessionId && Object.hasOwn(sessionBindings, sessionId)) {
      const picked = pick(sessionBindings[sessionId], 'session:' + sessionId)
      if (picked) return picked
    }
    const rankKind = kind => kind === 'scene' ? 0 : kind === 'preset' ? 1 : 2
    const active = [...(scopes !== undefined ? scopes : activeScopes(sessionId))].sort((a, b) => rankKind(a.kind) - rankKind(b.kind))
    for (const scope of active || []) {
      const mapForKind = state.bindings[scope.kind] || {}
      if (!Object.hasOwn(mapForKind, scope.id)) continue
      const picked = pick(mapForKind[scope.id], `${scope.kind}:${scope.id}`)
      if (picked) return picked
    }
    const globalPick = pick(state.settings.defaultStrategyId, 'global')
    if (globalPick) return globalPick
    return { strategy: null, source: 'none', reason: notes.join('；') || '没有可用的交互式策略' }
  }
  function bindStrategy(target, strategyId) {
    if (!isPlainObject(target) || typeof target.kind !== 'string') throw new Error('bind target 需要 kind')
    if (strategyId !== null && (typeof strategyId !== 'string' || !allStrategyMap().has(strategyId))) throw new Error('策略不存在')
    if (target.kind === 'global') {
      state.settings.defaultStrategyId = strategyId
      save(); notify()
      return { ok: true }
    }
    const id = typeof target.id === 'string' ? target.id.trim() : ''
    if (!id) throw new Error('bind target 需要非空 id')
    if (!state.bindings[target.kind]) state.bindings[target.kind] = {}
    state.bindings[target.kind][id] = strategyId
    save(); notify()
    return { ok: true }
  }
  function clearBinding(target) {
    if (!isPlainObject(target) || typeof target.kind !== 'string') throw new Error('unbind target 需要 kind')
    if (target.kind === 'global') { state.settings.defaultStrategyId = null; save(); notify(); return { ok: true } }
    const id = typeof target.id === 'string' ? target.id.trim() : ''
    if (state.bindings[target.kind] && Object.hasOwn(state.bindings[target.kind], id)) delete state.bindings[target.kind][id]
    save(); notify()
    return { ok: true }
  }
  function describe({ sessionId = '' } = {}) {
    const strategies = listStrategies()
    return {
      apiVersion: PLATFORM_API_VERSION,
      settings: getSettings(),
      strategies,
      capabilities: getCapabilities(),
      bindings: clone(state.bindings),
      scopes: sessionId ? activeScopes(sessionId) : [],
      availableScopes: listScopes(),
      effectiveGlobal: resolveStrategy({ sessionId: '', scopes: [] }),
      ...(sessionId ? { effective: resolveStrategy({ sessionId }) } : {}),
      loadNotice,
    }
  }
  function getApi() {
    return {
      version: PLATFORM_API_VERSION,
      getCapabilities, listStrategies, getStrategy, getSettings, updateSettings,
      createUserStrategy, updateUserStrategy, deleteUserStrategy, setStrategyEnabled,
      exportUserStrategies, importUserStrategies,
      registerStrategy, registerScopeProvider,
      bindStrategy, clearBinding, resolveStrategy, activeScopes, listScopes,
      onChange(listener) { if (typeof listener !== 'function') return () => {}; listeners.add(listener); return () => listeners.delete(listener) },
    }
  }
  load()
  return {
    api: getApi(),
    describe, resolveStrategy, listStrategies, getSettings, getCapabilities,
    updateSettings, createUserStrategy, updateUserStrategy, deleteUserStrategy, setStrategyEnabled,
    exportUserStrategies, importUserStrategies,
  }
}
