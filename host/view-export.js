/**
 * View data queries and exports. The same serializer backs both the
 * `session_view` tool actions (table-query / export), the internal view
 * service and the window's download button, so UI and API agree.
 */
import fs from 'node:fs'
import path from 'node:path'
import { queryTable, toCSV } from '../web/data-ops.js'
import { MATHML_NS, MATHML_TAGS, MATHML_ATTRS } from '../web/mathml-allowlist.js'

const MIME = {
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  html: 'text/html; charset=utf-8',
}

function slug(value, fallback = 'view') {
  return String(value ?? '').normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^[-.\s]+|[-.\s]+$/g, '').slice(0, 48) || fallback
}

function stamp(ms = Date.now()) {
  const d = new Date(ms); const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function asIntegerOrUndefined(value, name) {
  if (value === undefined || value === null) return undefined
  const n = Number(value)
  if (!Number.isInteger(n)) throw new Error(`${name} 必须是整数`)
  return n
}

/** Select a table block: `block` is 0-based blocks index; `table` is 1-based table ordinal (default 1). */
export function selectTable(view, options = {}) {
  const tables = []
  view.blocks.forEach((block, index) => { if (block?.type === 'table') tables.push({ block, index, ordinal: tables.length + 1 }) })
  if (tables.length === 0) throw new Error('这个视图里没有表格块（table）')
  if (options.block !== undefined && options.table !== undefined) throw new Error('block 和 table 只传一个')
  if (options.block !== undefined) {
    const index = asIntegerOrUndefined(options.block, 'block')
    if (index < 0 || index >= view.blocks.length || view.blocks[index]?.type !== 'table') {
      throw new Error(`block=${index} 不是表格块；可用的表格块索引：${tables.map(one => one.index).join('、')}`)
    }
    return tables.find(one => one.index === index)
  }
  const ordinal = options.table === undefined ? 1 : asIntegerOrUndefined(options.table, 'table')
  if (ordinal < 1 || ordinal > tables.length) throw new Error(`table=${ordinal} 不存在；本视图共有 ${tables.length} 个表格（table 从 1 开始）`)
  return tables[ordinal - 1]
}

export function queryViewTable(view, options = {}) {
  const selected = selectTable(view, options)
  const result = queryTable(selected.block, { sort: options.sort, filters: options.filters, offset: options.offset, limit: options.limit })
  return { ...result, blockIndex: selected.index, table: selected.ordinal, tableCount: view.blocks.filter(one => one?.type === 'table').length }
}

function snapshotView(view) {
  return {
    name: view.name, title: view.title, subtitle: view.subtitle ?? '', revision: view.revision,
    createdAt: view.createdAt, updatedAt: view.updatedAt, width: view.width, height: view.height,
    blocks: view.blocks, assessment: view.assessment ?? null, submission: view.submission ?? null, records: view.records ?? null,
  }
}

function num(value) { return typeof value === 'number' ? (Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)) : String(value ?? '') }
function htmlTable(columns, rows) {
  const head = columns.map(column => `<th>${escapeHtml(column.label ?? column.key)}</th>`).join('')
  const body = rows.map(row => `<tr>${columns.map(column => `<td>${escapeHtml(num(row[column.key]))}</td>`).join('')}</tr>`).join('\n')
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
}

function htmlTree(node) {
  const children = Array.isArray(node.children) && node.children.length ? `<ul>${node.children.map(htmlTree).join('')}</ul>` : ''
  return `<li><strong>${escapeHtml(node.label)}</strong>${node.note ? `<div class="muted">${escapeHtml(node.note)}</div>` : ''}${children}</li>`
}

function safeHref(url) {
  return typeof url === 'string' && /^(https?:\/\/|mailto:)/i.test(url.trim()) ? url.trim() : null
}

const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }
const EMBEDDED_IMAGE_NAME = /^[a-f0-9]{64}\.(png|jpe?g|webp|gif|bmp)$/i
const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024
const DEFAULT_MAX_TOTAL_IMAGE_BYTES = 32 * 1024 * 1024
const PLAYABLE_MIME = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }
const EMBEDDED_PLAYABLE_NAME = /^[a-f0-9]{64}\.(mp3|wav|m4a|ogg|mp4|webm|mov)$/i
const DEFAULT_MAX_MEDIA_BYTES = 20 * 1024 * 1024
const DEFAULT_MAX_TOTAL_MEDIA_BYTES = 64 * 1024 * 1024

/** Embed a /media/<sha256>.<ext> image as a data URL when a mediaDir is supplied and limits allow. */
function embedMediaImage(src, ctx) {
  if (!ctx || !ctx.mediaDir || ctx.embedImages === false) return null
  const value = String(src || '')
  if (!value.startsWith('/media/')) return null
  const name = value.slice('/media/'.length).split(/[?#]/, 1)[0]
  if (!EMBEDDED_IMAGE_NAME.test(name)) return null
  const file = path.join(ctx.mediaDir, name)
  if (ctx.cache.has(file)) return ctx.cache.get(file)
  let stat
  try { stat = fs.statSync(file) } catch { return null }
  if (!stat.isFile() || stat.size <= 0 || stat.size > ctx.maxImageBytes) return null
  if (ctx.totalBytes + stat.size > ctx.maxTotalBytes) return null
  let content
  try { content = fs.readFileSync(file) } catch { return null }
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  const dataUrl = `data:${IMAGE_MIME[ext] || 'application/octet-stream'};base64,${content.toString('base64')}`
  ctx.cache.set(file, dataUrl)
  ctx.totalBytes += stat.size
  ctx.embeddedImages += 1
  return dataUrl
}

function exportImage(item, ctx) {
  const alt = item.alt || item.caption || 'image'
  const embedded = embedMediaImage(item.src, ctx)
  if (embedded) return `<img class="export-image" src="${embedded}" alt="${escapeHtml(alt)}">`
  return `<div class="muted">[图片：${escapeHtml(alt)}]（请在窗口中查看）</div>`
}

/** Embed a /media/<sha256>.<playableExt> audio/video as a data URL when limits allow. */
function embedMediaPlayable(src, ctx) {
  if (!ctx || !ctx.mediaDir || ctx.embedMedia === false) return null
  const value = String(src || '')
  if (!value.startsWith('/media/')) return null
  const name = value.slice('/media/'.length).split(/[?#]/, 1)[0]
  if (!EMBEDDED_PLAYABLE_NAME.test(name)) return null
  const file = path.join(ctx.mediaDir, name)
  if (ctx.mediaCache.has(file)) return ctx.mediaCache.get(file)
  let stat
  try { stat = fs.statSync(file) } catch { return null }
  if (!stat.isFile() || stat.size <= 0 || stat.size > ctx.maxMediaBytes) return null
  if (ctx.mediaTotalBytes + stat.size > ctx.maxTotalMediaBytes) return null
  let content
  try { content = fs.readFileSync(file) } catch { return null }
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  const dataUrl = `data:${PLAYABLE_MIME[ext] || 'application/octet-stream'};base64,${content.toString('base64')}`
  ctx.mediaCache.set(file, dataUrl)
  ctx.mediaTotalBytes += stat.size
  ctx.embeddedMedia += 1
  return dataUrl
}

function exportPlayable(block, kind, ctx) {
  const label = kind === 'audio' ? '音频' : '视频'
  const embedded = embedMediaPlayable(block.src, ctx)
  if (embedded) {
    if (kind === 'audio') return `<audio class="export-media" controls preload="metadata" src="${embedded}"></audio>`
    let poster = ''
    const posterSrc = typeof block.poster === 'string' ? block.poster : block.poster && block.poster.src
    if (posterSrc) {
      const embeddedPoster = embedMediaImage(posterSrc, ctx)
      if (embeddedPoster) poster = ` poster="${embeddedPoster}"`
    }
    const tracksHtml = (block.tracks || []).map((track) => {
      const attrs = [`kind="${escapeHtml(track.kind || 'subtitles')}"`, `src="${escapeHtml(track.src)}"`]
      if (track.srclang) attrs.push(`srclang="${escapeHtml(track.srclang)}"`)
      if (track.label) attrs.push(`label="${escapeHtml(track.label)}"`)
      if (track.default) attrs.push('default')
      return `<track ${attrs.join(' ')}>`
    }).join('')
    const fmtTime = (sec) => {
      const total = Math.max(0, Math.floor(Number(sec) || 0))
      const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60); const s = total % 60
      const pad = (n) => String(n).padStart(2, '0')
      return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
    }
    const chaptersHtml = Array.isArray(block.chapters) && block.chapters.length
      ? `<ul class="export-chapters">${block.chapters.map((ch) => `<li><span class="export-chapter-time">${escapeHtml(fmtTime(ch.time))}</span> ${escapeHtml(ch.title)}</li>`).join('')}</ul>`
      : ''
    return `<video class="export-media" controls preload="metadata" playsinline${poster} src="${embedded}">${tracksHtml}</video>${chaptersHtml}`
  }
  return `<div class="media-placeholder">[${label}：${escapeHtml(block.title || label)}]（请在窗口中播放）</div>`
}

function decodeXmlEntities(text) {
  return String(text || '').replace(/&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-fA-F]+));/gi, (whole, name, dec, hex) => {
    const key = name.toLowerCase()
    if (key === 'amp') return '&'
    if (key === 'lt') return '<'
    if (key === 'gt') return '>'
    if (key === 'quot') return '"'
    if (key === 'apos') return "'"
    const code = dec ? Number(dec) : parseInt(hex, 16)
    try { return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '' } catch { return '' }
  })
}

/**
 * Server-side MathML allowlist sanitizer for self-contained HTML export.
 * Mirrors window.js renderFormula: only whitelisted MathML tags/attrs are emitted,
 * rebuilt as plain markup; anything malformed/unknown causes fallback to text.
 */
export function sanitizeMathMLForHtml(mathml) {
  if (typeof mathml !== 'string') return null
  const input = mathml.trim()
  if (!input || input.length > 30000) return null
  const tokens = input.match(/<[^>]*>|[^<]+/g)
  if (!tokens || tokens.join('') !== input) return null
  const stack = []
  const out = []
  let rootSeen = false
  let tagCount = 0
  for (const token of tokens) {
    if (!token.startsWith('<')) {
      if (stack.length === 0) return null
      out.push(escapeHtml(decodeXmlEntities(token)))
      continue
    }
    if (token.startsWith('</')) {
      const close = token.match(/^<\/([a-zA-Z][\w-]*)\s*>$/)
      if (!close) return null
      const tag = close[1].toLowerCase()
      if (!MATHML_TAGS.has(tag) || stack.length === 0 || stack[stack.length - 1] !== tag) return null
      stack.pop()
      out.push(`</${tag}>`)
      continue
    }
    const open = token.match(/^<([a-zA-Z][\w-]*)([\s\S]*?)(\/?)>$/)
    if (!open) return null
    const tag = open[1].toLowerCase()
    if (!MATHML_TAGS.has(tag)) return null
    tagCount += 1
    if (tagCount > 6000 || stack.length >= 64) return null
    const isRoot = !rootSeen
    if (isRoot && tag !== 'math') return null
    if (tag === 'math' && !isRoot) return null
    if (tag === 'math') { rootSeen = true; if (stack.length > 0) return null }
    const attrs = []
    let rest = open[2]
    while (rest && rest.trim() !== '') {
      const attr = rest.match(/^\s*([a-zA-Z][\w:-]*)\s*=\s*"([^"<>]*)"\s*/)
      if (!attr) return null
      const rawName = attr[1]
      const name = rawName.toLowerCase()
      const value = attr[2]
      if (name === 'xmlns') {
        if (tag !== 'math' || value !== MATHML_NS) return null
      } else {
        if (!MATHML_ATTRS.has(name)) return null
        if (/[<>&]/.test(value)) return null
        attrs.push(`${name}="${escapeHtml(value)}"`)
      }
      rest = rest.slice(attr[0].length)
    }
    const selfClosing = open[3] === '/'
    if (selfClosing && (tag === 'math' || tag === 'mrow' || tag === 'mfrac')) return null
    out.push(`<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}${selfClosing ? ' /' : ''}>`)
    if (!selfClosing) stack.push(tag)
  }
  if (!rootSeen || stack.length !== 0) return null
  return out.join('')
}

function htmlBlock(block, ctx = null) {
  switch (block.type) {
    case 'heading': { const level = Math.min(3, Math.max(1, Number(block.level) || 2)); return `<h${level}>${escapeHtml(block.text)}</h${level}>` }
    case 'text': return `<p class="text">${escapeHtml(block.text)}</p>`
    case 'markdown': return `<pre class="text">${escapeHtml(block.text)}</pre>`
    case 'note': return `<div class="note">${escapeHtml(block.text)}</div>`
    case 'divider': return '<hr>'
    case 'quote': return `<blockquote>${escapeHtml(block.text)}${block.source ? `<cite>— ${escapeHtml(block.source)}</cite>` : ''}</blockquote>`
    case 'code': return `<pre class="code">${escapeHtml(block.text)}</pre>`
    case 'stats': return `<div class="stats">${block.items.map(item => `<div class="stat"><div class="muted">${escapeHtml(item.label)}</div><div class="stat-value">${escapeHtml(item.value)}</div>${item.hint ? `<div class="muted">${escapeHtml(item.hint)}</div>` : ''}</div>`).join('')}</div>`
    case 'progress': return `<div class="meters">${block.items.map(item => { const max = Number(item.max) || 0; const pct = max > 0 ? Math.min(100, Math.max(0, Number(item.value) / max * 100)) : 0; return `<div class="meter-row"><span>${escapeHtml(item.label)}</span><div class="meter"><i style="width:${pct}%"></i></div><span>${escapeHtml(String(item.value))}${item.max !== undefined ? ' / ' + escapeHtml(String(item.max)) : ''}${item.unit ? ' ' + escapeHtml(item.unit) : ''}</span></div>` }).join('')}</div>`
    case 'checklist': return `<ul class="checklist">${block.items.map(item => `<li>${item.done ? '☑' : '☐'} ${escapeHtml(item.text)}${item.note ? ` <span class="muted">（${escapeHtml(item.note)}）</span>` : ''}</li>`).join('')}</ul>`
    case 'table': return `${block.caption ? `<div class="caption">${escapeHtml(block.caption)}</div>` : ''}${htmlTable(block.columns, block.rows)}`
    case 'bar': case 'line': case 'area': {
      const rows = block.labels.map((label, i) => ({ label, ...Object.fromEntries(block.series.map((series, si) => [`s${si}`, series.values[i]])) }))
      const columns = [{ key: 'label', label: '标签' }, ...block.series.map((series, si) => ({ key: `s${si}`, label: series.name + (block.unit ? `（${block.unit}）` : '') }))]
      const kind = block.type === 'bar' ? '柱状图' : block.type === 'area' ? '面积图' : '折线图'
      return `<div class="caption">${kind}数据${block.unit ? '（单位：' + escapeHtml(block.unit) + '）' : ''}</div>${htmlTable(columns, rows)}`
    }
    case 'pie': {
      const total = block.items.reduce((sum, item) => sum + item.value, 0)
      return htmlTable([{ key: 'label', label: '项目' }, { key: 'value', label: '值' + (block.unit ? `（${block.unit}）` : '') }, { key: 'pct', label: '占比' }],
        block.items.map(item => ({ label: item.label, value: item.value, pct: total > 0 ? (item.value / total * 100).toFixed(1) + '%' : '0%' })))
    }
    case 'slides': return block.slides.map((slide, i) => `<section class="slide"><div class="muted">第 ${i + 1} / ${block.slides.length} 页</div>${slide.title !== undefined ? `<h2>${escapeHtml(slide.title)}</h2>` : ''}${slide.subtitle ? `<p class="subtitle">${escapeHtml(slide.subtitle)}</p>` : ''}${(slide.blocks || []).map(sub => htmlBlock(sub, ctx)).filter(Boolean).join('\n')}${slide.notes ? `<div class="notes"><strong>演讲者备注：</strong>${escapeHtml(slide.notes)}</div>` : ''}</section>`).join('\n')
    case 'accordion': return `<div class="accordion-export">${block.items.map(item => `<details${item.open ? ' open' : ''}><summary>${escapeHtml(item.title)}</summary>${item.text ? `<p class="text">${escapeHtml(item.text)}</p>` : ''}${(item.blocks || []).map(sub => htmlBlock(sub, ctx)).filter(Boolean).join('\n')}</details>`).join('')}</div>`
    case 'formula': {
      const cleanMathml = sanitizeMathMLForHtml(block.mathml)
      const caption = block.caption ? `<div class="caption">${escapeHtml(block.caption)}</div>` : ''
      if (cleanMathml) return `<div class="formula formula-math" aria-label="${escapeHtml(block.text || '')}">${cleanMathml}</div>${caption}`
      return `<div class="formula">${escapeHtml(block.text || '')}</div>${caption}`
    }
    case 'tabs': return `<div class="tabs-export">${block.tabs.map(tab => `<div class="tabs-export-item"><h4>${escapeHtml(tab.title)}</h4>${tab.text ? `<p class="text">${escapeHtml(tab.text)}</p>` : ''}${(tab.blocks || []).map(sub => htmlBlock(sub, ctx)).filter(Boolean).join('\n')}</div>`).join('')}</div>`
    case 'gallery': return `<div class="gallery-export">${block.items.map(item => `<figure>${exportImage(item, ctx)}${item.caption ? `<figcaption>${escapeHtml(item.caption)}</figcaption>` : ''}</figure>`).join('')}</div>${block.caption ? `<div class="caption">${escapeHtml(block.caption)}</div>` : ''}`
    case 'cards': return `<div class="cards-export">${block.items.map(item => `<div class="card-export${item.tone ? ' is-' + escapeHtml(item.tone) : ''}">${item.image ? exportImage(item.image, ctx) : ''}${item.tag ? `<div class="card-tag">${escapeHtml(item.tag)}</div>` : ''}${item.value !== undefined ? `<div class="card-value">${escapeHtml(item.value)}</div>` : ''}<h4>${escapeHtml(item.title)}</h4>${item.text ? `<p class="text">${escapeHtml(item.text)}</p>` : ''}</div>`).join('')}</div>${block.caption ? `<div class="caption">${escapeHtml(block.caption)}</div>` : ''}`
    case 'links': return `<ul class="links">${block.items.map(item => { const href = safeHref(item.url); return `<li>${href ? `<a href="${escapeHtml(href)}">${escapeHtml(item.label)}</a>` : escapeHtml(item.label)}${item.description ? ` — ${escapeHtml(item.description)}` : ''}</li>` }).join('')}</ul>`
    case 'steps': return `<ol class="steps">${block.items.map(item => `<li><strong>${escapeHtml(item.title)}</strong>${item.state ? ` <span class="muted">[${escapeHtml(item.state)}]</span>` : ''}${item.description ? `<div class="muted">${escapeHtml(item.description)}</div>` : ''}</li>`).join('')}</ol>`
    case 'timeline': return `<ul class="timeline">${block.items.map(item => `<li><strong>${escapeHtml(item.time ?? '')}</strong> ${escapeHtml(item.title)}${item.description ? `<div class="muted">${escapeHtml(item.description)}</div>` : ''}</li>`).join('')}</ul>`
    case 'matrix': return `<div class="matrix">${block.quadrants.map(item => `<div class="quadrant"><strong>${escapeHtml(item.title)}</strong>${item.description ? `<div>${escapeHtml(item.description)}</div>` : ''}${Array.isArray(item.items) ? `<ul>${item.items.map(one => `<li>${escapeHtml(one)}</li>`).join('')}</ul>` : ''}</div>`).join('')}</div>`
    case 'tree': return `<ul class="tree">${htmlTree(block.root)}</ul>`
    case 'image': return `<figure class="figure">${exportImage(block, ctx)}${block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''}</figure>`
    case 'audio':
    case 'video': {
      const kind = block.type
      const title = block.title ? `<div class="media-title">${escapeHtml(block.title)}</div>` : ''
      const caption = block.caption ? `<div class="caption">${escapeHtml(block.caption)}</div>` : ''
      return `<div class="media-export media-${kind}">${title}${exportPlayable(block, kind, ctx)}${caption}</div>`
    }
    case 'choice': case 'input': case 'judge': case 'match': {
      let options = ''
      if (block.type === 'choice') options = `<ol class="options" type="A">${block.options.map(option => `<li>${escapeHtml(option.label)}</li>`).join('')}</ol>`
      else if (block.type === 'judge') options = '<div class="options">□ 正确　□ 错误</div>'
      else if (block.type === 'match') options = `<div class="options">左侧：${block.left.map(one => escapeHtml(one.label)).join('、')}<br>右侧：${block.right.map(one => escapeHtml(one.label)).join('、')}</div>`
      return `<div class="question"><strong>${escapeHtml(block.label)}</strong>${options}</div>`
    }
    default: return ''
  }
}

/** Build a standalone, print-ready HTML document for the whole view. */
export function renderViewHtml(view, options = {}) {
  const ctx = {
    mediaDir: typeof options.mediaDir === 'string' && options.mediaDir ? options.mediaDir : null,
    embedImages: options.embedImages !== false,
    embedMedia: options.embedMedia !== false,
    maxImageBytes: Number.isFinite(options.maxImageBytes) && options.maxImageBytes > 0 ? options.maxImageBytes : DEFAULT_MAX_IMAGE_BYTES,
    maxTotalBytes: Number.isFinite(options.maxTotalBytes) && options.maxTotalBytes > 0 ? options.maxTotalBytes : DEFAULT_MAX_TOTAL_IMAGE_BYTES,
    totalBytes: 0, embeddedImages: 0, cache: new Map(),
    maxMediaBytes: Number.isFinite(options.maxMediaBytes) && options.maxMediaBytes > 0 ? options.maxMediaBytes : DEFAULT_MAX_MEDIA_BYTES,
    maxTotalMediaBytes: Number.isFinite(options.maxTotalMediaBytes) && options.maxTotalMediaBytes > 0 ? options.maxTotalMediaBytes : DEFAULT_MAX_TOTAL_MEDIA_BYTES,
    mediaTotalBytes: 0, embeddedMedia: 0, mediaCache: new Map(),
  }
  const body = view.blocks.map(block => htmlBlock(block, ctx)).filter(Boolean).join('\n')
  const title = escapeHtml(view.title || view.name || '视图')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px 32px 40px; color: #172033; background: #fff; font: 14px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif; }
  main { max-width: 980px; margin: 0 auto; }
  h1 { font-size: 26px; margin: 0 0 4px; } h2 { font-size: 20px; margin: 22px 0 8px; } h3 { font-size: 16px; margin: 18px 0 6px; }
  .subtitle, .muted, .caption { color: #5b6578; font-size: .9em; }
  .subtitle { margin: 0 0 18px; } .text { white-space: pre-wrap; margin: 8px 0; overflow-wrap: anywhere; }
  .note { border: 1px solid #d5dceb; border-left: 4px solid #4176e6; background: #f6f8fd; padding: 9px 12px; border-radius: 6px; margin: 10px 0; }
  hr { border: 0; border-top: 1px solid #d5dceb; margin: 18px 0; }
  blockquote { border-left: 3px solid #b6c0d3; margin: 10px 0; padding: 4px 12px; color: #46516a; } blockquote cite { display: block; margin-top: 4px; font-size: .9em; color: #6a758b; }
  pre.code { background: #f4f6fa; border-radius: 6px; padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.6 ui-monospace, Consolas, monospace; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-size: 13px; } th, td { border: 1px solid #cfd6e3; padding: 5px 8px; text-align: left; vertical-align: top; overflow-wrap: anywhere; } th { background: #f2f5fb; font-weight: 650; }
  tr { break-inside: avoid; } thead { display: table-header-group; }
  .stats { display: flex; flex-wrap: wrap; gap: 10px; margin: 10px 0; } .stat { flex: 1 1 150px; border: 1px solid #d5dceb; border-radius: 8px; padding: 9px 11px; } .stat-value { font-size: 21px; font-weight: 700; }
  .meters { margin: 10px 0; } .meter-row { display: flex; align-items: center; gap: 8px; margin: 5px 0; } .meter-row > span:first-child { flex: 0 0 110px; } .meter-row > span:last-child { flex: 0 0 95px; color: #5b6578; }
  .meter { flex: 1; background: #e9edf5; border-radius: 4px; height: 9px; overflow: hidden; } .meter i { display: block; height: 100%; background: #4176e6; }
  ul, ol { margin: 8px 0; padding-left: 24px; } li { margin: 4px 0; }
  .checklist, .links, .timeline, .tree { list-style: none; padding-left: 4px; } .tree ul { border-left: 1px dotted #b9c3d6; margin-left: 8px; }
  .matrix { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; } .quadrant { border: 1px solid #d5dceb; border-radius: 6px; padding: 8px 10px; }
  .question { border: 1px solid #d5dceb; border-radius: 8px; padding: 9px 12px; margin: 10px 0; break-inside: avoid; } .options { margin-top: 5px; color: #46516a; }
  .slide { border-bottom: 1px solid #d5dceb; padding: 0 0 24px; margin: 0 0 24px; break-after: page; } .slide:last-child { break-after: auto; border-bottom: 0; margin-bottom: 0; padding-bottom: 0; }
  .slide h2 { margin-top: 4px; } .notes { margin-top: 12px; padding: 8px 11px; background: #f6f8fd; border-radius: 6px; font-size: .9em; color: #46516a; }
  .formula { font-family: "Cambria Math", "Times New Roman", serif; font-size: 1.15em; text-align: center; padding: 10px 12px; margin: 8px 0; background: #f6f8fd; border-radius: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .formula-math { white-space: normal; overflow-x: auto; } .formula-math math { display: block; margin: 0 auto; font-family: "Cambria Math", "STIX Two Math", "Times New Roman", serif; font-size: 1.2em; line-height: 1.5; }
  .tabs-export-item { border-top: 1px solid #d5dceb; margin-top: 12px; padding-top: 10px; break-inside: avoid; } .tabs-export-item h4 { margin: 0 0 6px; font-size: 1.05em; }
  .figure { margin: 10px 0; } .figure .export-image { max-width: 100%; height: auto; border-radius: 6px; border: 1px solid #d5dceb; display: block; }
  .figure figcaption, .gallery-export figcaption { color: #5b6578; font-size: .85em; margin-top: 4px; }
  .gallery-export { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 8px 0; } .gallery-export figure { margin: 0; border: 1px solid #d5dceb; border-radius: 6px; padding: 8px; break-inside: avoid; } .gallery-export .export-image { max-width: 100%; height: auto; border-radius: 4px; display: block; margin: 0 auto; } .gallery-export .muted { margin-bottom: 4px; }
  .cards-export { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin: 8px 0; } .card-export { border: 1px solid #d5dceb; border-radius: 8px; padding: 10px 12px; background: #f8faff; break-inside: avoid; } .card-export.is-info { border-left: 3px solid #3b82f6; } .card-export.is-good { border-left: 3px solid #16a34a; } .card-export.is-warn { border-left: 3px solid #d97706; } .card-export.is-bad { border-left: 3px solid #dc2626; } .card-export h4 { margin: 2px 0 4px; font-size: 1em; } .card-tag { display: inline-block; font-size: .75em; font-weight: 650; color: #5b6578; background: #fff; border: 1px solid #d5dceb; border-radius: 999px; padding: 1px 8px; } .card-value { font-size: 1.45em; font-weight: 700; line-height: 1.25; } .card-export .text { font-size: .9em; margin: 4px 0 0; } .card-export .export-image { max-width: 100%; height: auto; border-radius: 5px; display: block; margin-bottom: 4px; }
  .accordion-export details { border: 1px solid #d5dceb; border-radius: 8px; padding: 8px 11px; margin: 8px 0; } .accordion-export summary { font-weight: 650; cursor: pointer; }
  .media-export { margin: 10px 0; } .media-export .media-title { font-weight: 650; margin-bottom: 4px; } .media-export .export-media { width: 100%; display: block; border-radius: 6px; background: #111; } .media-export video.export-media { max-height: 460px; } .media-export .media-placeholder { color: #5b6578; font-size: .9em; padding: 8px 10px; background: #f6f8fd; border-radius: 6px; }
  .export-chapters { list-style: none; margin: 8px 0 0; padding: 0; font-size: .88em; } .export-chapters li { padding: 3px 0; } .export-chapter-time { color: #4f7cff; font-weight: 650; margin-right: 6px; }
  a { color: #2f64d6; }
  @page { margin: 12mm; }
  @media print { body { padding: 0; } }
</style></head><body><main>
<h1>${title}</h1>${view.subtitle ? `<p class="subtitle">${escapeHtml(view.subtitle)}</p>` : ''}
${body || '<p class="muted">（空视图）</p>'}
<hr><div class="muted">由交互式会话窗口导出 · 导出时间 ${escapeHtml(new Date().toLocaleString('zh-CN'))}</div>
</main></body></html>
`
}

export function buildExport(view, options = {}) {
  const format = options.format === undefined ? 'json' : options.format
  if (!['csv', 'json', 'html'].includes(format)) throw new Error('format 只能是 csv、json 或 html')
  const base = slug(view.title || view.name || 'view')
  const fileBase = `${base}-${stamp()}`
  if (format === 'csv') {
    const selected = selectTable(view, options)
    const result = queryTable(selected.block, { sort: options.sort, filters: options.filters, offset: options.offset, limit: options.limit })
    return {
      ok: true, format, filename: `${fileBase}.csv`, mime: MIME.csv,
      content: toCSV(selected.block, result.rows), bytes: Buffer.byteLength(toCSV(selected.block, result.rows), 'utf8'),
      rows: result.returned, matchedRows: result.matchedRows, totalRows: result.totalRows,
      sort: result.sort, filters: result.filters, blockIndex: selected.index, table: selected.ordinal,
    }
  }
  if (format === 'json') {
    let payload
    let extra = {}
    if (options.block !== undefined || options.table !== undefined) {
      const q = queryViewTable(view, options)
      payload = { format: 'dsh.session-table-query', version: 1, view: view.name, title: view.title, exportedAt: new Date().toISOString(), ...q }
      extra = { rows: q.returned, matchedRows: q.matchedRows, totalRows: q.totalRows, sort: q.sort, filters: q.filters, blockIndex: q.blockIndex, table: q.table }
    } else {
      payload = { format: 'dsh.session-view-export', version: 1, exportedAt: new Date().toISOString(), view: snapshotView(view) }
    }
    const content = JSON.stringify(payload, null, 2)
    return { ok: true, format, filename: `${fileBase}.json`, mime: MIME.json, content, bytes: Buffer.byteLength(content, 'utf8'), ...extra }
  }
  const content = renderViewHtml(view, options)
  return { ok: true, format, filename: `${fileBase}.html`, mime: MIME.html, content, bytes: Buffer.byteLength(content, 'utf8') }
}

/** Write an export artifact to an explicit path, directory, or the default <cwd>/exports/session-window/. */
export function writeExportArtifact(artifact, { pathArg, cwd } = {}) {
  let target = null
  let root = typeof cwd === 'string' && cwd.trim() ? path.resolve(cwd.trim()) : null
  if (typeof pathArg === 'string' && pathArg.trim()) {
    const raw = pathArg.trim()
    if (!path.isAbsolute(raw) && !root) throw new Error('path 是相对路径时必须能取到当前会话工作区；请传绝对路径')
    target = path.isAbsolute(raw) ? raw : path.resolve(root, raw)
    let isDir = /[\\/]$/.test(raw)
    try { if (fs.statSync(target).isDirectory()) isDir = true } catch {}
    if (isDir) target = path.join(target, artifact.filename)
  } else {
    if (!root) throw new Error('当前会话没有工作区路径，无法自动保存导出文件；请传 path（绝对路径）')
    target = path.join(root, 'exports', 'session-window', artifact.filename)
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, artifact.content, 'utf8')
  let file = null
  if (root) {
    const rel = path.relative(root, target)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) file = rel.split(path.sep).join('/')
  }
  return { filePath: target, file, bytes: fs.statSync(target).size }
}
