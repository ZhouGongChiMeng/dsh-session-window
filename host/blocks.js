/**
 * Validate and normalize the small declarative block language used by a
 * session view.  The renderer never executes model-supplied HTML or code.
 */

export class BlockError extends Error {}

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message) {
  throw new BlockError(message)
}

function text(value, where, allowEmpty = false) {
  if (typeof value !== 'string') fail(`${where} 必须是字符串`)
  if (!allowEmpty && value.trim() === '') fail(`${where} 不能为空`)
  return value
}

function optionalText(value, where) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') fail(`${where} 必须是字符串`)
  return value
}

function normalizeImage(raw, where) {
  if (typeof raw === 'string') {
    const src = text(raw, where).trim()
    if (src.length > 1200) fail(`${where} 的图片路径太长（最多 1200 字符）`)
    return { src }
  }
  if (!isObj(raw)) fail(`${where} 必须是图片路径字符串或 {src, alt?, caption?} 对象`)
  const rawSrc = raw.src !== undefined ? raw.src : raw.path !== undefined ? raw.path : raw.url
  if (typeof rawSrc !== 'string') fail(`${where}.src 必须是本地图片路径、file URL、data URL 或已缓存的 /media/... 路径`)
  const src = rawSrc.trim()
  if (src === '' || src.length > 1200) fail(`${where}.src 不能为空且最多 1200 字符`)
  const out = { src }
  const alt = optionalText(raw.alt, `${where}.alt`)
  if (alt !== undefined) out.alt = alt
  const caption = optionalText(raw.caption, `${where}.caption`)
  if (caption !== undefined) out.caption = caption
  return out
}

function optionalImageList(value, where, max = 8) {
  if (value === undefined || value === null) return undefined
  return arrayOf(value, where, 1, max).map((item, index) => normalizeImage(item, `${where}[${index}]`))
}

function attachQuestionImages(out, raw, where) {
  const images = optionalImageList(raw.images, `${where}.images`, 8)
  if (images !== undefined) out.images = images
  const explanationImages = optionalImageList(raw.explanationImages, `${where}.explanationImages`, 8)
  if (explanationImages !== undefined) out.explanationImages = explanationImages
  return out
}

function finiteNumber(value, where) {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${where} 必须是有限数字`)
  return value
}

function judgeAnswer(value, where) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const key = value.normalize('NFKC').trim().toLowerCase()
    if (JUDGE_TRUE.has(key)) return true
    if (JUDGE_FALSE.has(key)) return false
  }
  fail(`${where} 必须是布尔值（true=对，false=错），或 "对"/"错"、"正确"/"错误"`)
}

function normalizeMatchSide(value, where, min, max) {
  const items = arrayOf(value, where, min, max).map((item, index) => {
    if (typeof item === 'string') {
      const label = text(item, `${where}[${index}]`)
      return { value: label, label }
    }
    if (!isObj(item)) fail(`${where}[${index}] 必须是字符串或 {value,label}`)
    const value = text(item.value === undefined ? item.label : item.value, `${where}[${index}].value`).trim()
    return { value, label: item.label === undefined ? value : text(item.label, `${where}[${index}].label`) }
  })
  const seen = new Set()
  for (const item of items) {
    if (seen.has(item.value)) fail(`${where} 的 value 重复：${JSON.stringify(item.value)}`)
    seen.add(item.value)
  }
  return items
}

function arrayOf(value, where, min, max) {
  if (!Array.isArray(value)) fail(`${where} 必须是数组`)
  if (value.length < min) fail(`${where} 至少需要 ${min} 项`)
  if (value.length > max) fail(`${where} 最多 ${max} 项`)
  return value
}

function primitiveCell(value, where) {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  fail(`${where} 只能是字符串、数字、布尔值或 null`)
}

function normalizeTreeNode(raw, where, depth, counter) {
  if (!isObj(raw)) fail(`${where} 必须是对象`)
  if (depth > 5) fail(`${where} 的层级太深（最多 5 层）`)
  counter.count += 1
  if (counter.count > 120) fail('tree 的节点总数最多 120 个')
  const out = { label: text(raw.label, `${where}.label`) }
  const note = optionalText(raw.note, `${where}.note`)
  if (note !== undefined) out.note = note
  if (raw.children !== undefined) {
    const children = arrayOf(raw.children, `${where}.children`, 0, 60)
      .map((child, i) => normalizeTreeNode(child, `${where}.children[${i}]`, depth + 1, counter))
    if (children.length > 0) out.children = children
  }
  return out
}

export const BLOCK_TYPES = [
  'heading', 'text', 'note', 'divider', 'stats', 'table', 'slides', 'accordion', 'tabs', 'gallery', 'cards', 'drawer',
  'bar', 'line', 'area', 'pie', 'choice', 'input', 'judge', 'match',
  'markdown', 'quote', 'code', 'links', 'steps', 'timeline',
  'matrix', 'tree', 'progress', 'checklist', 'image', 'audio', 'video', 'formula',
]

const NOTE_TONES = new Set(['info', 'success', 'warn', 'error'])
const CHART_TYPES = new Set(['bar', 'line', 'area'])
const STEP_STATES = new Set(['todo', 'doing', 'done', 'blocked'])
export const INTERACTIVE_TYPES = new Set(['choice', 'input', 'judge', 'match'])
const JUDGE_TRUE = new Set(['true', '对', '正确', '√', 'yes', 't'])
const JUDGE_FALSE = new Set(['false', '错', '错误', '×', 'no', 'f'])

/** Static display blocks usable inside slides/accordion; interactive and recursive containers stay top-level. */
function normalizeNestedDisplayBlocks(raw, where) {
  if (!Array.isArray(raw)) fail(`${where} 必须是数组`)
  if (raw.length === 0) return undefined
  if (raw.length > 60) fail(`${where} 最多 60 个块`)
  raw.forEach((sub, i) => {
    if (!isObj(sub)) fail(`${where}[${i}] 必须是对象`)
    if (sub.type === 'slides' || sub.type === 'accordion' || sub.type === 'tabs' || sub.type === 'drawer') fail(`${where}[${i}].type ${sub.type} 不能再嵌在 slides/accordion/tabs/drawer 里`)
    if (INTERACTIVE_TYPES.has(sub.type)) fail(`${where}[${i}].type ${sub.type} 是交互题型，不能嵌在 slides/accordion/tabs 里；请放在顶层`)
  })
  return normalizeBlocks(raw).blocks
}

function normalizeChapterList(rawList, where, depth = 1) {
  if (!Array.isArray(rawList)) fail(`${where} 必须是数组`)
  if (depth > 3) fail(`${where} 最多嵌套 3 层`)
  return rawList.map((ch, i) => {
    if (typeof ch !== 'object' || ch === null) fail(`${where}[${i}] 必须是对象`)
    const cw = `${where}[${i}]`
    const time = ch.time
    if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) fail(`${cw}.time 必须是非负数（秒）`)
    const title = text(ch.title, `${cw}.title`).trim()
    if (title === '') fail(`${cw}.title 不能为空`)
    if (title.length > 200) fail(`${cw}.title 最多 200 个字符`)
    const one = { time, title }
    const note = optionalText(ch.note, `${cw}.note`)
    if (note !== undefined) { if (note.length > 4000) fail(`${cw}.note 最多 4000 个字符`); one.note = note }
    if (ch.children !== undefined) {
      const children = normalizeChapterList(ch.children, `${cw}.children`, depth + 1)
      if (children.length) one.children = children.sort((a, b) => a.time - b.time)
    }
    return one
  }).sort((a, b) => a.time - b.time)
}

function countChapterNodes(list) {
  let count = 0
  for (const one of list) {
    count += 1
    if (Array.isArray(one.children)) count += countChapterNodes(one.children)
  }
  return count
}

/**
 * @param {unknown} input raw `blocks` argument.
 * @returns {{blocks: object[], interactive: {id:string,type:string,label:string,required:boolean}[]}}
 */
export function normalizeBlocks(input) {
  arrayOf(input, 'blocks', 1, 200)
  const usedIds = new Set()
  let autoId = 0

  const nextId = (rawId, where) => {
    autoId += 1
    let id
    if (rawId === undefined || rawId === null) id = `field${autoId}`
    else {
      id = text(rawId, `${where}.id`).trim()
      if (id.length > 64) fail(`${where}.id 最多 64 个字符`)
    }
    if (usedIds.has(id)) fail(`${where}.id 重复了：${JSON.stringify(id)}；每个交互块要有唯一的 id`)
    usedIds.add(id)
    return id
  }

  const blocks = input.map((raw, index) => {
    const where = `blocks[${index}]`
    if (!isObj(raw)) fail(`${where} 必须是对象`)
    const type = raw.type
    if (!BLOCK_TYPES.includes(type)) {
      fail(`${where}.type 不支持 ${JSON.stringify(type)}；可用：${BLOCK_TYPES.join(', ')}`)
    }
    if (raw.grading !== undefined && type !== 'input') fail(`${where}.grading 目前只支持 input 题（选择/判断/连线题使用固定判分）`)

    switch (type) {
      case 'heading': {
        const level = raw.level === undefined ? 2 : raw.level
        if (![1, 2, 3].includes(level)) fail(`${where}.level 只能是 1、2 或 3`)
        return { type, text: text(raw.text, `${where}.text`), level }
      }
      case 'text':
        return { type, text: text(raw.text, `${where}.text`) }
      case 'note': {
        const tone = raw.tone === undefined ? 'info' : raw.tone
        if (!NOTE_TONES.has(tone)) fail(`${where}.tone 只能是 info、success、warn 或 error`)
        return { type, text: text(raw.text, `${where}.text`), tone }
      }
      case 'divider':
        return { type }
      case 'stats': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 12).map((item, i) => {
          if (!isObj(item)) fail(`${where}.items[${i}] 必须是对象`)
          const value = item.value
          if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
            fail(`${where}.items[${i}].value 必须是字符串或有限数字`)
          }
          const out = { label: text(item.label, `${where}.items[${i}].label`), value: String(value) }
          const hint = optionalText(item.hint, `${where}.items[${i}].hint`)
          if (hint !== undefined) out.hint = hint
          return out
        })
        return { type, items }
      }
      case 'table': {
        const columns = arrayOf(raw.columns, `${where}.columns`, 1, 30).map((col, ci) => {
          if (!isObj(col)) fail(`${where}.columns[${ci}] 必须是对象`)
          const key = text(col.key, `${where}.columns[${ci}].key`)
          const label = col.label === undefined ? key : text(col.label, `${where}.columns[${ci}].label`)
          const out = { key, label }
          if (col.align !== undefined) {
            if (!['left', 'center', 'right'].includes(col.align)) fail(`${where}.columns[${ci}].align 只能是 left、center 或 right`)
            out.align = col.align
          } else {
            out.align = col.type === 'number' ? 'right' : 'left'
          }
          if (col.type !== undefined) {
            if (!['text', 'number'].includes(col.type)) fail(`${where}.columns[${ci}].type 只能是 text 或 number`)
            out.type = col.type
          }
          return out
        })
        const seen = new Set()
        for (const col of columns) {
          if (seen.has(col.key)) fail(`${where}.columns 中的 key 重复了：${col.key}`)
          seen.add(col.key)
        }
        const rawRows = arrayOf(raw.rows, `${where}.rows`, 0, 500)
        const rows = rawRows.map((row, ri) => {
          if (Array.isArray(row)) {
            if (row.length > columns.length) fail(`${where}.rows[${ri}] 的列数超过了 columns`)
            const out = {}
            columns.forEach((col, ci) => { out[col.key] = primitiveCell(row[ci], `${where}.rows[${ri}][${ci}]`) })
            return out
          }
          if (!isObj(row)) fail(`${where}.rows[${ri}] 必须是对象或数组`)
          const out = {}
          for (const col of columns) out[col.key] = primitiveCell(row[col.key], `${where}.rows[${ri}].${col.key}`)
          return out
        })
        const out = { type, columns, rows }
        const caption = optionalText(raw.caption, `${where}.caption`)
        if (caption !== undefined) out.caption = caption
        return out
      }
      case 'bar':
      case 'line':
      case 'area': {
        if (!CHART_TYPES.has(type)) fail(`unknown chart type`)
        const labels = arrayOf(raw.labels, `${where}.labels`, 1, 80).map((label, i) => {
          if (typeof label !== 'string' && typeof label !== 'number') fail(`${where}.labels[${i}] 必须是字符串或数字`)
          return String(label)
        })
        const series = arrayOf(raw.series, `${where}.series`, 1, 8).map((one, si) => {
          if (!isObj(one)) fail(`${where}.series[${si}] 必须是对象`)
          const name = one.name === undefined || one.name === '' ? `系列 ${si + 1}` : text(one.name, `${where}.series[${si}].name`)
          const values = arrayOf(one.values, `${where}.series[${si}].values`, labels.length, labels.length)
          return { name, values: values.map((v, vi) => finiteNumber(v, `${where}.series[${si}].values[${vi}]`)) }
        })
        const out = { type, labels, series }
        const unit = optionalText(raw.unit, `${where}.unit`)
        if (unit !== undefined) out.unit = unit
        return out
      }
      case 'pie': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 24).map((item, i) => {
          if (!isObj(item)) fail(`${where}.items[${i}] 必须是对象`)
          const value = finiteNumber(item.value, `${where}.items[${i}].value`)
          if (value < 0) fail(`${where}.items[${i}].value 不能是负数`)
          return { label: text(item.label, `${where}.items[${i}].label`), value }
        })
        if (!items.some(item => item.value > 0)) fail(`${where}.items 的 value 之和必须大于 0`)
        const out = { type, items }
        if (raw.donut === true) out.donut = true
        const unit = optionalText(raw.unit, `${where}.unit`)
        if (unit !== undefined) out.unit = unit
        return out
      }
      case 'slides': {
      const rawSlides = arrayOf(raw.slides, `${where}.slides`, 1, 80)
        const slides = rawSlides.map((one, si) => {
          const sw = `${where}.slides[${si}]`
          if (!isObj(one)) fail(`${sw} 必须是对象`)
          const out = {}
          if (one.title !== undefined) out.title = text(one.title, `${sw}.title`)
          if (one.subtitle !== undefined) out.subtitle = text(one.subtitle, `${sw}.subtitle`, true)
          if (one.blocks !== undefined) {
            const nested = normalizeNestedDisplayBlocks(one.blocks, `${sw}.blocks`)
            if (nested !== undefined) out.blocks = nested
          }
          if (one.notes !== undefined) out.notes = text(one.notes, `${sw}.notes`, true)
          if (out.title === undefined && out.subtitle === undefined && out.blocks === undefined && out.notes === undefined) {
            fail(`${sw} 至少需要 title、blocks 或 notes`)
          }
          return out
        })
        const out = { type, slides }
        if (raw.title !== undefined) out.title = text(raw.title, `${where}.title`)
        if (raw.subtitle !== undefined) out.subtitle = text(raw.subtitle, `${where}.subtitle`, true)
        return out
      }
      case 'accordion': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 20).map((one, i) => {
          const iw = `${where}.items[${i}]`
          if (!isObj(one)) fail(`${iw} 必须是对象`)
          const out = { title: text(one.title, `${iw}.title`) }
          if (one.open !== undefined) {
            if (typeof one.open !== 'boolean') fail(`${iw}.open 必须是布尔值`)
            if (one.open) out.open = true
          }
          if (one.text !== undefined) out.text = text(one.text, `${iw}.text`, true)
          if (one.blocks !== undefined) {
            const nested = normalizeNestedDisplayBlocks(one.blocks, `${iw}.blocks`)
            if (nested !== undefined) out.blocks = nested
          }
          if (out.text === undefined && out.blocks === undefined) fail(`${iw} 至少需要 text 或 blocks`)
          return out
        })
        return { type, items }
      }
      case 'tabs': {
        const tabs = arrayOf(raw.tabs, `${where}.tabs`, 1, 20).map((one, i) => {
          const tw = `${where}.tabs[${i}]`
          if (!isObj(one)) fail(`${tw} 必须是对象`)
          const out = { title: text(one.title, `${tw}.title`) }
          if (one.active !== undefined) {
            if (typeof one.active !== 'boolean') fail(`${tw}.active 必须是布尔值`)
            if (one.active) out.active = true
          }
          if (one.text !== undefined) out.text = text(one.text, `${tw}.text`, true)
          if (one.blocks !== undefined) {
            const nested = normalizeNestedDisplayBlocks(one.blocks, `${tw}.blocks`)
            if (nested !== undefined) out.blocks = nested
          }
          if (out.text === undefined && out.blocks === undefined) fail(`${tw} 至少需要 text 或 blocks`)
          return out
        })
        return { type, tabs }
      }
      case 'gallery': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 24).map((one, i) => normalizeImage(one, `${where}.items[${i}]`))
        const out = { type, items }
        if (raw.columns !== undefined) {
          if (!Number.isInteger(raw.columns) || raw.columns < 1 || raw.columns > 6) fail(`${where}.columns 必须是 1–6 的整数`)
          out.columns = raw.columns
        }
        if (raw.caption !== undefined) out.caption = text(raw.caption, `${where}.caption`, true)
        return out
      }
      case 'cards': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 12).map((one, i) => {
          const cw = `${where}.items[${i}]`
          if (!isObj(one)) fail(`${cw} 必须是对象`)
          const out = { title: text(one.title, `${cw}.title`) }
          if (out.title.length > 160) fail(`${cw}.title 最多 160 个字符`)
          const textValue = optionalText(one.text, `${cw}.text`)
          if (textValue !== undefined) { if (textValue.length > 4000) fail(`${cw}.text 最多 4000 个字符`); out.text = textValue }
          const tag = optionalText(one.tag, `${cw}.tag`)
          if (tag !== undefined) { if (tag.length > 60) fail(`${cw}.tag 最多 60 个字符`); out.tag = tag }
          if (one.value !== undefined) {
            const value = typeof one.value === 'number' && Number.isFinite(one.value) ? String(one.value) : text(one.value, `${cw}.value`)
            if (value.length > 80) fail(`${cw}.value 最多 80 个字符`)
            out.value = value
          }
          if (one.tone !== undefined) {
            if (!['info', 'good', 'warn', 'bad'].includes(one.tone)) fail(`${cw}.tone 只能是 info、good、warn 或 bad`)
            out.tone = one.tone
          }
          if (one.image !== undefined) out.image = normalizeImage(one.image, `${cw}.image`)
          return out
        })
        const out = { type, items }
        if (raw.columns !== undefined) {
          if (!Number.isInteger(raw.columns) || raw.columns < 1 || raw.columns > 4) fail(`${where}.columns 必须是 1–4 的整数`)
          out.columns = raw.columns
        }
        if (raw.caption !== undefined) out.caption = text(raw.caption, `${where}.caption`, true)
        return out
      }
      case 'choice': {
        const id = nextId(raw.id, where)
        const multiple = raw.multiple === true
        const required = raw.required === true
        if (raw.multiple !== undefined && typeof raw.multiple !== 'boolean') fail(`${where}.multiple 必须是布尔值`)
        if (raw.required !== undefined && typeof raw.required !== 'boolean') fail(`${where}.required 必须是布尔值`)
        const options = arrayOf(raw.options, `${where}.options`, 2, 30).map((option, oi) => {
          if (typeof option === 'string') {
            const label = text(option, `${where}.options[${oi}]`)
            return { value: label, label }
          }
          if (!isObj(option)) fail(`${where}.options[${oi}] 必须是字符串或对象`)
          const value = text(option.value === undefined ? option.label : option.value, `${where}.options[${oi}].value`).trim()
          const label = option.label === undefined ? value : text(option.label, `${where}.options[${oi}].label`)
          const out = { value, label }
          const description = optionalText(option.description, `${where}.options[${oi}].description`)
          if (description !== undefined) out.description = description
          const optionImages = option.images !== undefined
            ? optionalImageList(option.images, `${where}.options[${oi}].images`, 4)
            : option.image !== undefined ? [normalizeImage(option.image, `${where}.options[${oi}].image`)] : undefined
          if (optionImages !== undefined && optionImages.length > 0) out.images = optionImages
          return out
        })
        const values = new Set()
        for (const option of options) {
          if (values.has(option.value)) fail(`${where}.options 中 value 重复：${JSON.stringify(option.value)}`)
          values.add(option.value)
        }
        let answer
        if (raw.answer !== undefined) {
          const list = Array.isArray(raw.answer) ? raw.answer : [raw.answer]
          if (list.length === 0) fail(`${where}.answer 不能是空数组`)
          answer = [...new Set(list.map((one, ai) => text(one, `${where}.answer[${ai}]`).trim()))]
          if (!multiple && answer.length !== 1) fail(`${where} 是单选题，answer 只能给一个正确 value`)
          for (const one of answer) {
            if (!values.has(one)) fail(`${where}.answer 的 ${JSON.stringify(one)} 不在 options 的 value 里；有效 value：${[...values].join('、')}`)
          }
        }
        const out = { type, id, label: text(raw.label, `${where}.label`), options, multiple, required }
        const description = optionalText(raw.description, `${where}.description`)
        if (description !== undefined) out.description = description
        if (answer !== undefined) out.answer = answer
        const explanation = optionalText(raw.explanation, `${where}.explanation`)
        if (explanation !== undefined) out.explanation = explanation
        if (raw.points !== undefined) {
          if (typeof raw.points !== 'number' || !Number.isFinite(raw.points) || raw.points <= 0 || raw.points > 1000) {
            fail(`${where}.points 必须是 0 到 1000 之间的正数`)
          }
          out.points = raw.points
        }
        const chapter = optionalText(raw.chapter, `${where}.chapter`)
        if (chapter !== undefined) out.chapter = chapter
        return attachQuestionImages(out, raw, where)
      }
      case 'judge': {
        const id = nextId(raw.id, where)
        if (raw.required !== undefined && typeof raw.required !== 'boolean') fail(`${where}.required 必须是布尔值`)
        const out = {
          type, id,
          label: text(raw.label, `${where}.label`),
          required: raw.required === true,
        }
        const description = optionalText(raw.description, `${where}.description`)
        if (description !== undefined) out.description = description
        if (raw.answer !== undefined) out.answer = judgeAnswer(raw.answer, `${where}.answer`)
        const explanation = optionalText(raw.explanation, `${where}.explanation`)
        if (explanation !== undefined) out.explanation = explanation
        if (raw.points !== undefined) {
          if (typeof raw.points !== 'number' || !Number.isFinite(raw.points) || raw.points <= 0 || raw.points > 1000) {
            fail(`${where}.points 必须是 0 到 1000 之间的正数`)
          }
          out.points = raw.points
        }
        const chapter = optionalText(raw.chapter, `${where}.chapter`)
        if (chapter !== undefined) out.chapter = chapter
        return attachQuestionImages(out, raw, where)
      }
      case 'match': {
        const id = nextId(raw.id, where)
        if (raw.required !== undefined && typeof raw.required !== 'boolean') fail(`${where}.required 必须是布尔值`)
        const left = normalizeMatchSide(raw.left, `${where}.left`, 2, 20)
        const right = normalizeMatchSide(raw.right, `${where}.right`, 2, 20)
        let answer
        if (raw.answer !== undefined) {
          if (!isObj(raw.answer)) fail(`${where}.answer 必须是对象，形如 {"左侧value":"右侧value"}`)
          const leftValues = new Set(left.map(one => one.value))
          const rightValues = new Set(right.map(one => one.value))
          for (const key of Object.keys(raw.answer)) {
            if (!leftValues.has(key)) fail(`${where}.answer 中的 ${JSON.stringify(key)} 不是 left 的 value`)
          }
          const usedRight = new Set()
          const outAnswer = {}
          for (const item of left) {
            if (!Object.hasOwn(raw.answer, item.value)) fail(`${where}.answer 缺少左侧 ${JSON.stringify(item.value)} 的匹配`)
            const picked = raw.answer[item.value]
            if (typeof picked !== 'string' || !rightValues.has(picked)) {
              fail(`${where}.answer[${JSON.stringify(item.value)}] 必须是 right 里的 value：${[...rightValues].join('、')}`)
            }
            if (usedRight.has(picked)) fail(`${where}.answer 中右侧 ${JSON.stringify(picked)} 被匹配了多次；连线题应一一对应`)
            usedRight.add(picked)
            outAnswer[item.value] = picked
          }
          answer = outAnswer
        }
        const out = { type, id, label: text(raw.label, `${where}.label`), left, right, required: raw.required === true }
        const description = optionalText(raw.description, `${where}.description`)
        if (description !== undefined) out.description = description
        if (answer !== undefined) out.answer = answer
        const explanation = optionalText(raw.explanation, `${where}.explanation`)
        if (explanation !== undefined) out.explanation = explanation
        if (raw.points !== undefined) {
          if (typeof raw.points !== 'number' || !Number.isFinite(raw.points) || raw.points <= 0 || raw.points > 1000) {
            fail(`${where}.points 必须是 0 到 1000 之间的正数`)
          }
          out.points = raw.points
        }
        const chapter = optionalText(raw.chapter, `${where}.chapter`)
        if (chapter !== undefined) out.chapter = chapter
        return attachQuestionImages(out, raw, where)
      }
      case 'input': {
        const id = nextId(raw.id, where)
        if (raw.required !== undefined && typeof raw.required !== 'boolean') fail(`${where}.required 必须是布尔值`)
        if (raw.multiline !== undefined && typeof raw.multiline !== 'boolean') fail(`${where}.multiline 必须是布尔值`)
        const out = {
          type, id,
          label: text(raw.label, `${where}.label`),
          multiline: raw.multiline === true,
          required: raw.required === true,
        }
        const description = optionalText(raw.description, `${where}.description`)
        if (description !== undefined) out.description = description
        const placeholder = optionalText(raw.placeholder, `${where}.placeholder`)
        if (placeholder !== undefined) out.placeholder = placeholder
        if (raw.maxLength !== undefined) {
          if (!Number.isInteger(raw.maxLength) || raw.maxLength < 1 || raw.maxLength > 20000) {
            fail(`${where}.maxLength 必须是 1 到 20000 的整数`)
          }
          out.maxLength = raw.maxLength
        }
        if (raw.answer !== undefined) {
          const list = Array.isArray(raw.answer) ? raw.answer : [raw.answer]
          if (list.length === 0) fail(`${where}.answer 不能是空数组`)
          out.answer = list.map((one, ai) => text(one, `${where}.answer[${ai}]`).trim())
        }
        // Grading policy belongs to the question, not the source library or
        // the error book. Only input questions can opt into fuzzy/manual modes.
        if (raw.grading !== undefined) {
          if (!isObj(raw.grading)) fail(`${where}.grading 必须是对象`)
          const mode = text(raw.grading.mode, `${where}.grading.mode`).trim()
          if (!['exact', 'variants', 'manual', 'self_assess'].includes(mode)) fail(`${where}.grading.mode 只能是 exact / variants / manual / self_assess`)
          const rubric = optionalText(raw.grading.rubric, `${where}.grading.rubric`)
          if (rubric !== undefined && rubric.length > 1000) fail(`${where}.grading.rubric 最多 1000 字`)
          if ((mode === 'exact' || mode === 'variants') && out.answer === undefined) fail(`${where}.grading.mode=${mode} 需要 answer`)
          if (mode === 'exact' && out.answer.length !== 1) fail(`${where} 严格判分只能有一个答案；多个可接受写法请用 mode:"variants"`)
          if ((mode === 'manual' || mode === 'self_assess') && out.answer === undefined && rubric === undefined) fail(`${where}.grading mode=${mode} 至少需要 answer（参考答案）或 rubric（评分要点）`)
          out.grading = { mode, ...(rubric !== undefined ? { rubric } : {}) }
        } else if (out.answer !== undefined) {
          out.grading = { mode: out.answer.length > 1 ? 'variants' : 'exact' }
        }
        const explanation = optionalText(raw.explanation, `${where}.explanation`)
        if (explanation !== undefined) out.explanation = explanation
        if (raw.points !== undefined) {
          if (typeof raw.points !== 'number' || !Number.isFinite(raw.points) || raw.points <= 0 || raw.points > 1000) {
            fail(`${where}.points 必须是 0 到 1000 之间的正数`)
          }
          out.points = raw.points
        }
        const chapter = optionalText(raw.chapter, `${where}.chapter`)
        if (chapter !== undefined) out.chapter = chapter
        return attachQuestionImages(out, raw, where)
      }
      case 'markdown':
        return { type, text: text(raw.text, `${where}.text`) }
      case 'quote': {
        const out = { type, text: text(raw.text, `${where}.text`) }
        const source = optionalText(raw.source, `${where}.source`)
        if (source !== undefined) out.source = source
        return out
      }
      case 'code': {
        const out = { type, text: text(raw.text, `${where}.text`, true) }
        const lang = optionalText(raw.lang, `${where}.lang`)
        if (lang !== undefined) out.lang = lang.slice(0, 30)
        return out
      }
      case 'links': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 20).map((item, i) => {
          if (!isObj(item)) fail(`${where}.items[${i}] 必须是对象`)
          const url = text(item.url, `${where}.items[${i}].url`).trim()
          let parsed
          try { parsed = new URL(url) } catch { fail(`${where}.items[${i}].url 不是合法网址`) }
          if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) fail(`${where}.items[${i}].url 只能用 http、https 或 mailto`)
          const out = { label: text(item.label, `${where}.items[${i}].label`), url }
          const description = optionalText(item.description, `${where}.items[${i}].description`)
          if (description !== undefined) out.description = description
          return out
        })
        return { type, items }
      }
      case 'steps':
      case 'timeline': {
        const isTimeline = type === 'timeline'
        const items = arrayOf(raw.items, `${where}.items`, 1, 30).map((item, i) => {
          if (!isObj(item)) fail(`${where}.items[${i}] 必须是对象`)
          const title = text(item.title === undefined ? item.label : item.title, `${where}.items[${i}].title`)
          const out = { title }
          if (isTimeline) out.time = text(item.time, `${where}.items[${i}].time`)
          const description = optionalText(item.description, `${where}.items[${i}].description`)
          if (description !== undefined) out.description = description
          const state = item.state === undefined ? 'todo' : item.state
          if (!STEP_STATES.has(state)) fail(`${where}.items[${i}].state 只能是 todo、doing、done 或 blocked`)
          out.state = state
          return out
        })
        return { type, items }
      }
      case 'matrix': {
        const quadrants = arrayOf(raw.quadrants, `${where}.quadrants`, 4, 4).map((item, i) => {
          if (!isObj(item)) fail(`${where}.quadrants[${i}] 必须是对象`)
          const out = { title: text(item.title, `${where}.quadrants[${i}].title`) }
          const description = optionalText(item.description, `${where}.quadrants[${i}].description`)
          if (description !== undefined) out.description = description
          if (item.items !== undefined) {
            out.items = arrayOf(item.items, `${where}.quadrants[${i}].items`, 1, 12).map((line, li) =>
              text(line, `${where}.quadrants[${i}].items[${li}]`))
          }
          return out
        })
        const out = { type, quadrants }
        const xLabel = optionalText(raw.xLabel, `${where}.xLabel`)
        if (xLabel !== undefined) out.xLabel = xLabel
        const yLabel = optionalText(raw.yLabel, `${where}.yLabel`)
        if (yLabel !== undefined) out.yLabel = yLabel
        return out
      }
      case 'tree': {
        const counter = { count: 0 }
        return { type, root: normalizeTreeNode(raw.root, `${where}.root`, 1, counter) }
      }
      case 'progress': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 30).map((item, i) => {
          if (!isObj(item)) fail(`${where}.items[${i}] 必须是对象`)
          const value = finiteNumber(item.value, `${where}.items[${i}].value`)
          if (value < 0) fail(`${where}.items[${i}].value 不能是负数`)
          const out = { label: text(item.label, `${where}.items[${i}].label`), value, max: 100 }
          if (item.max !== undefined) {
            const max = finiteNumber(item.max, `${where}.items[${i}].max`)
            if (max <= 0) fail(`${where}.items[${i}].max 必须大于 0`)
            out.max = max
          }
          const unit = optionalText(item.unit, `${where}.items[${i}].unit`)
          if (unit !== undefined) out.unit = unit
          const note = optionalText(item.note, `${where}.items[${i}].note`)
          if (note !== undefined) out.note = note
          return out
        })
        return { type, items }
      }
      case 'checklist': {
        const items = arrayOf(raw.items, `${where}.items`, 1, 50).map((item, i) => {
          if (!isObj(item)) fail(`${where}.items[${i}] 必须是对象`)
          if (item.done !== undefined && typeof item.done !== 'boolean') fail(`${where}.items[${i}].done 必须是布尔值`)
          const out = { text: text(item.text, `${where}.items[${i}].text`), done: item.done === true }
          const note = optionalText(item.note, `${where}.items[${i}].note`)
          if (note !== undefined) out.note = note
          return out
        })
        return { type, items }
      }
      case 'image': {
        const image = normalizeImage(raw, where)
        return { type, ...image }
      }
      case 'audio':
      case 'video': {
        const src = text(raw.src, `${where}.src`).trim()
        if (src.length > 1200) fail(`${where}.src 最多 1200 个字符`)
        const out = { type, src }
        const title = optionalText(raw.title, `${where}.title`)
        if (title !== undefined) { if (title.length > 200) fail(`${where}.title 最多 200 个字符`); out.title = title }
        const caption = optionalText(raw.caption, `${where}.caption`)
        if (caption !== undefined) { if (caption.length > 4000) fail(`${where}.caption 最多 4000 个字符`); out.caption = caption }
        if (type === 'video' && raw.poster !== undefined) out.poster = normalizeImage(raw.poster, `${where}.poster`)
        if (type === 'video' && raw.tracks !== undefined) {
          if (!Array.isArray(raw.tracks)) fail(`${where}.tracks 必须是数组`)
          if (raw.tracks.length > 8) fail(`${where}.tracks 最多 8 条字幕轨道`)
          out.tracks = raw.tracks.map((track, i) => {
            if (typeof track !== 'object' || track === null) fail(`${where}.tracks[${i}] 必须是对象`)
            const src = text(track.src, `${where}.tracks[${i}].src`).trim()
            if (src === '') fail(`${where}.tracks[${i}].src 不能为空`)
            if (src.length > 4000) fail(`${where}.tracks[${i}].src 最多 4000 个字符`)
            const one = { src }
            const srclang = optionalText(track.srclang, `${where}.tracks[${i}].srclang`)
            if (srclang !== undefined) { if (srclang.length > 12) fail(`${where}.tracks[${i}].srclang 最多 12 个字符`); one.srclang = srclang }
            const label = optionalText(track.label, `${where}.tracks[${i}].label`)
            if (label !== undefined) { if (label.length > 200) fail(`${where}.tracks[${i}].label 最多 200 个字符`); one.label = label }
            if (track.kind !== undefined) {
              if (track.kind !== 'subtitles' && track.kind !== 'captions') fail(`${where}.tracks[${i}].kind 只能是 subtitles 或 captions`)
              one.kind = track.kind
            }
            if (track.default !== undefined) {
              if (typeof track.default !== 'boolean') fail(`${where}.tracks[${i}].default 必须是布尔值`)
              if (track.default) one.default = true
            }
            return one
          })
        }
        if (type === 'video' && raw.chapters !== undefined) {
          out.chapters = normalizeChapterList(raw.chapters, `${where}.chapters`)
          if (countChapterNodes(out.chapters) > 300) fail(`${where}.chapters 总共最多 300 个章节（含子节点）`)
        }
        return out
      }
      case 'drawer': {
        const title = text(raw.title, `${where}.title`).trim()
        if (title.length > 200) fail(`${where}.title 最多 200 个字符`)
        const out = { type, title }
        const button = optionalText(raw.button, `${where}.button`)
        if (button !== undefined) { if (button.trim() === '' || button.length > 80) fail(`${where}.button 不能为空且最多 80 个字符`); out.button = button }
        if (raw.side !== undefined) {
          if (!['right', 'left', 'bottom'].includes(raw.side)) fail(`${where}.side 只能是 right、left 或 bottom`)
          out.side = raw.side
        }
        if (raw.open !== undefined) { if (typeof raw.open !== 'boolean') fail(`${where}.open 必须是布尔值`); if (raw.open) out.open = true }
        const nested = normalizeNestedDisplayBlocks(raw.blocks, `${where}.blocks`)
        if (nested === undefined) fail(`${where}.blocks 至少需要 1 个静态展示块`)
        out.blocks = nested
        return out
      }
      case 'formula': {
        const out = { type }
        if (raw.mathml !== undefined) {
          out.mathml = text(raw.mathml, `${where}.mathml`, true)
          if (out.mathml.length > 30000) fail(`${where}.mathml 最多 30000 个字符`)
          if (out.mathml.trim() === '') delete out.mathml
        }
        if (raw.text !== undefined) {
          out.text = text(raw.text, `${where}.text`, true)
          if (out.text.length > 4000) fail(`${where}.text 最多 4000 个字符`)
        }
        if (raw.caption !== undefined) out.caption = text(raw.caption, `${where}.caption`, true)
        if (!out.mathml && !out.text) fail(`${where} 至少需要 mathml 或 text 之一`)
        return out
      }
      default:
        return fail(`${where}.type 不支持 ${JSON.stringify(type)}`)
    }
  })

  return { blocks, interactive: interactiveOf(blocks) }
}

export function interactiveOf(blocks) {
  return blocks
    .filter(block => INTERACTIVE_TYPES.has(block.type))
    .map(block => {
      const mode = block.grading?.mode ?? (block.answer !== undefined ? 'exact' : undefined)
      const scored = block.answer !== undefined || mode === 'manual' || mode === 'self_assess'
      return {
        id: block.id,
        type: block.type,
        label: block.label,
        required: block.required === true,
        ...(scored ? { graded: true, points: block.points ?? 1 } : {}),
        ...(mode ? { gradingMode: mode } : {}),
        ...(block.chapter !== undefined ? { chapter: block.chapter } : {}),
      }
    })
}

function comparableText(value) {
  return String(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Grade the objective questions that carry an `answer` key.
 * Questions without an answer key are simply not part of the returned grading.
 *
 * @param {object[]} blocks normalized blocks
 * @param {Record<string, unknown>} answers submitted answers
 */
export function gradeAnswers(blocks, answers) {
  const items = []
  let score = 0
  let maxScore = 0
  let pendingCount = 0
  let pendingMaxScore = 0
  for (const block of blocks) {
    if (!INTERACTIVE_TYPES.has(block.type)) continue
    const mode = block.grading?.mode ?? (block.answer !== undefined ? 'exact' : undefined)
    if (block.type === 'input' && (mode === 'manual' || mode === 'self_assess')) {
      const points = block.points ?? 1
      const given = answers?.[block.id]
      const givenCopy = typeof given === 'string' ? given : (given ?? '')
      pendingCount += 1
      pendingMaxScore += points
      items.push({
        id: block.id, type: block.type, label: block.label, points,
        correct: null, pendingReview: true, gradingMode: mode,
        given: givenCopy,
        ...(block.answer !== undefined ? { answer: block.answer } : {}),
        ...(block.grading?.rubric !== undefined ? { rubric: block.grading.rubric } : {}),
        ...(given === null ? { abstained: true } : {}),
        ...(block.explanation !== undefined ? { explanation: block.explanation } : {}),
        ...(block.chapter !== undefined ? { chapter: block.chapter } : {}),
      })
      continue
    }
    if (block.answer === undefined) continue
    const points = block.points ?? 1
    maxScore += points
    const given = answers?.[block.id]
    let correct = false
    if (block.type === 'choice') {
      const got = Array.isArray(given) ? [...new Set(given.map(String))] : []
      correct = got.length === block.answer.length && block.answer.every(value => got.includes(value))
    } else if (block.type === 'judge') {
      correct = typeof given === 'boolean' && given === block.answer
    } else if (block.type === 'match') {
      const got = isObj(given) ? given : {}
      correct = block.left.every(one => typeof got[one.value] === 'string' && got[one.value] === block.answer[one.value])
    } else {
      const got = typeof given === 'string' ? given : ''
      const accepted = mode === 'exact' ? block.answer.slice(0, 1) : block.answer
      correct = got.trim() !== '' && accepted.some(value => comparableText(value) === comparableText(got))
    }
    if (correct) score += points
    let givenCopy
    if (block.type === 'choice') givenCopy = Array.isArray(given) ? [...given] : []
    else if (block.type === 'judge') givenCopy = typeof given === 'boolean' ? given : null
    else if (block.type === 'match') givenCopy = isObj(given) ? { ...given } : {}
    else givenCopy = given ?? ''
    items.push({
      id: block.id,
      type: block.type,
      label: block.label,
      points,
      correct,
      given: givenCopy,
      answer: block.answer,
      gradingMode: mode,
      ...(given === null ? { abstained: true } : {}),
      ...(block.explanation !== undefined ? { explanation: block.explanation } : {}),
      ...(block.chapter !== undefined ? { chapter: block.chapter } : {}),
    })
  }
  if (items.length === 0) return null
  const autoItems = items.filter(item => item.correct === true || item.correct === false)
  return {
    score,
    maxScore,
    correctCount: autoItems.filter(item => item.correct === true).length,
    totalCount: autoItems.length,
    pendingCount,
    pendingMaxScore,
    items,
  }
}

/** A compact one-line description for tool results and `list`. */
export function describeView(view) {
  const counts = {}
  for (const block of view.blocks ?? []) counts[block.type] = (counts[block.type] ?? 0) + 1
  const kinds = Object.entries(counts).map(([type, n]) => `${type}×${n}`).join('，')
  return kinds
}
