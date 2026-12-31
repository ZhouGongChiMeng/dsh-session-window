/**
 * Pure table operations shared by the window renderer and the host API.
 * No DOM, Node or framework dependency: both sides must interpret a table the
 * same way (sort, filter, page, export).
 */

export const TABLE_FILTER_OPS = ['contains', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'empty', 'not_empty']

function asText(value) { return value === null || value === undefined ? '' : String(value) }
function asNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (typeof value === 'string' && value.trim() !== '') { const n = Number(value); return Number.isFinite(n) ? n : NaN }
  return NaN
}
function columnFor(block, key) {
  const column = (block.columns || []).find(one => one.key === key)
  if (!column) {
    throw new Error(`表格没有列 ${JSON.stringify(key)}；可用列：${(block.columns || []).map(one => one.key).join('、')}`)
  }
  return column
}

export function normalizeTableSort(block, sort) {
  if (sort === undefined || sort === null) return null
  if (typeof sort !== 'object' || Array.isArray(sort)) throw new Error('sort 必须是 {key, dir} 对象')
  const key = asText(sort.key).trim()
  if (!key) throw new Error('sort.key 必填')
  columnFor(block, key)
  const dir = sort.dir === undefined ? 'asc' : sort.dir
  if (dir !== 'asc' && dir !== 'desc') throw new Error('sort.dir 只能是 asc 或 desc')
  return { key, dir }
}

export function normalizeTableFilters(block, filters) {
  if (filters === undefined || filters === null) return []
  if (!Array.isArray(filters)) throw new Error('filters 必须是数组：[{key, op, value?}]')
  return filters.map((filter, index) => {
    if (!filter || typeof filter !== 'object' || Array.isArray(filter)) throw new Error(`filters[${index}] 必须是对象`)
    const key = asText(filter.key).trim()
    const column = columnFor(block, key)
    const op = filter.op === undefined ? 'contains' : filter.op
    if (!TABLE_FILTER_OPS.includes(op)) throw new Error(`filters[${index}].op 不支持 ${JSON.stringify(op)}；可用：${TABLE_FILTER_OPS.join(', ')}`)
    if (op === 'empty' || op === 'not_empty') return { key, op }
    if (op === 'in') {
      const values = Array.isArray(filter.value) ? filter.value.map(asText) : asText(filter.value).split(/[,，]/).map(one => one.trim()).filter(Boolean)
      return { key, op, value: values }
    }
    const value = asText(filter.value)
    if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
      if (column.type !== 'number' && !Number.isFinite(Number(value))) throw new Error(`filters[${index}].value 用于数值比较时必须是数字`)
    }
    return { key, op, value }
  })
}

/** Convert one compact filter-box value into a filter. Text: substring; number: = != > >= < <=, otherwise substring. */
export function parseTableFilterInput(column, raw) {
  const text = asText(raw).trim()
  if (text === '') return null
  if (column && column.type === 'number') {
    const match = text.match(/^(>=|<=|!=|>|<|=)?\s*(-?(?:\d+\.?\d*|\.\d+))$/)
    if (match) {
      const op = { '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte', '!=': 'neq', '=': 'eq' }[match[1] || '='] || 'eq'
      return { key: column.key, op, value: match[2] }
    }
  }
  return { key: column.key, op: 'contains', value: text }
}

function compareText(a, b) {
  return asText(a).localeCompare(asText(b), 'zh-CN', { numeric: true, sensitivity: 'base' })
}

function rowMatches(row, column, filter) {
  const raw = row[filter.key]
  const op = filter.op
  if (op === 'empty') return raw === null || raw === undefined || asText(raw).trim() === ''
  if (op === 'not_empty') return !(raw === null || raw === undefined || asText(raw).trim() === '')
  if (op === 'contains') return asText(raw).toLowerCase().includes(asText(filter.value).toLowerCase())
  if (op === 'in') {
    const values = Array.isArray(filter.value) ? filter.value : []
    if (column.type === 'number') return values.some(one => { const n = asNumber(one); return Number.isFinite(n) && asNumber(raw) === n })
    return values.some(one => asText(one).toLowerCase() === asText(raw).trim().toLowerCase())
  }
  if (op === 'eq' || op === 'neq') {
    let equal
    if (column.type === 'number') equal = asNumber(raw) === asNumber(filter.value)
    else equal = asText(raw).trim().toLowerCase() === asText(filter.value).trim().toLowerCase()
    return op === 'eq' ? equal : !equal
  }
  // gt / gte / lt / lte
  if (column.type === 'number') {
    const left = asNumber(raw), right = asNumber(filter.value)
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false
    return op === 'gt' ? left > right : op === 'gte' ? left >= right : op === 'lt' ? left < right : left <= right
  }
  const cmp = compareText(raw, filter.value)
  return op === 'gt' ? cmp > 0 : op === 'gte' ? cmp >= 0 : op === 'lt' ? cmp < 0 : cmp <= 0
}

/** Sort/filter/page a table block without changing it. Returns original row objects. */
export function queryTable(block, options = {}) {
  if (!block || block.type !== 'table' || !Array.isArray(block.columns) || !Array.isArray(block.rows)) throw new Error('这个块不是表格（table）')
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new Error('表格查询参数必须是对象')
  const sort = normalizeTableSort(block, options.sort)
  const filters = normalizeTableFilters(block, options.filters)
  const indexed = block.rows.map((row, index) => ({ row, index })).filter(entry =>
    filters.every(filter => rowMatches(entry.row, columnFor(block, filter.key), filter)))
  if (sort) {
    const column = columnFor(block, sort.key)
    const dir = sort.dir === 'desc' ? -1 : 1
    indexed.sort((a, b) => {
      const left = a.row[sort.key], right = b.row[sort.key]
      let cmp
      if (column.type === 'number') {
        const ln = asNumber(left), rn = asNumber(right)
        cmp = Number.isFinite(ln) && Number.isFinite(rn) ? ln - rn : compareText(left, right)
      } else cmp = compareText(left, right)
      return cmp === 0 ? a.index - b.index : cmp * dir
    })
  }
  const totalRows = block.rows.length
  const matchedRows = indexed.length
  let offset = options.offset === undefined || options.offset === null ? 0 : Number(options.offset)
  if (!Number.isInteger(offset) || offset < 0) throw new Error('offset 必须是非负整数')
  let limit = null
  if (options.limit !== undefined && options.limit !== null) {
    limit = Number(options.limit)
    if (!Number.isInteger(limit) || limit < 1) throw new Error('limit 必须是正整数')
  }
  const page = indexed.slice(offset, limit === null ? undefined : offset + limit).map(entry => entry.row)
  return {
    columns: block.columns.map(column => ({ ...column })),
    rows: page,
    totalRows,
    matchedRows,
    returned: page.length,
    offset,
    limit: limit ?? matchedRows,
    sort,
    filters,
  }
}

function csvCell(value) {
  const text = asText(value)
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

/** RFC-4180 style CSV with a UTF-8 BOM so Excel opens Chinese correctly. */
export function toCSV(block, rows) {
  const list = Array.isArray(rows) ? rows : block.rows
  const lines = [block.columns.map(column => csvCell(column.label)).join(',')]
  for (const row of list) lines.push(block.columns.map(column => csvCell(row[column.key])).join(','))
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

export function tableToTextRows(block, rows) {
  return (rows ?? block.rows).map(row => Object.fromEntries(block.columns.map(column => [column.key, row[column.key]])))
}
