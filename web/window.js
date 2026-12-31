/* Session Window page. Everything here runs in a sandboxed renderer: no Node,
   no remote code, no innerHTML. Model output reaches the DOM as text only. */
import { queryTable, parseTableFilterInput } from './data-ops.js'
import { MATHML_NS, MATHML_TAGS, MATHML_ATTRS } from './mathml-allowlist.js'

;(() => {
  'use strict'

  const params = new URLSearchParams(location.search)
  const TOKEN = params.get('token') || ''
  const SESSION = params.get('session') || ''
  const VIEW_NAME = params.get('view') || ''
  // Optional one-shot hint from ?focus=<chapter title>&seek=<seconds>: open
  // the video at that chapter (clicking "看视频讲解" in the errorbook uses it).
  const FOCUS_TITLE = (params.get('focus') || '').trim()
  const FOCUS_SEEK_RAW = params.get('seek')
  const FOCUS_SEEK = FOCUS_SEEK_RAW !== null && String(FOCUS_SEEK_RAW).trim() !== '' && Number.isFinite(Number(FOCUS_SEEK_RAW)) && Number(FOCUS_SEEK_RAW) >= 0
    ? Number(FOCUS_SEEK_RAW)
    : null
  let focusConsumed = false
  const SVG_NS = 'http://www.w3.org/2000/svg'

  const main = document.getElementById('main')
  const viewEl = document.getElementById('view')
  const loadingEl = document.getElementById('loading')
  const loadingText = document.getElementById('loading-text')
  const titlebarText = document.getElementById('titlebar-text')
  const titlebarBadge = document.getElementById('titlebar-badge')
  const footer = document.getElementById('footer')
  const footerProgress = document.getElementById('footer-progress')
  const footerHint = document.getElementById('footer-hint')
  const submitBtn = document.getElementById('submit-btn')
  const noteInput = document.getElementById('note-input')

  const ui = {
    view: null,
    revision: -1,
    theme: null,
    themeKey: '',
    awaiting: false,
    offline: false,
    loaded: false,
    gone: false,
    expiredHandled: false,
    timeExpired: false,
    deadlineAt: 0,
  }
  let draft = {}
  let tableState = new Map()
  let chartHidden = new Map()
  let pieSelected = new Map()
  let deckPos = new Map()
  let deckFullscreen = new Set()
  let tabSelected = new Map()
  let questionNodes = new Map()
  let answerCardEl = null
  let answerCardSummaryEl = null
  let answerCardNodes = new Map()
  let markedQuestions = new Set()
  let markedViewKey = ''
  let transientTimer = null
  let transientHint = null
  let submitting = false
  let expiredRetryAt = 0
  let alive = true
  let pollTimer = null
  let polling = false

  // ---------- tiny DOM builders (model text is never parsed as HTML) ----------

  function append(node, child) {
    if (child === null || child === undefined || child === false) return
    if (Array.isArray(child)) { for (const one of child) append(node, one); return }
    if (child instanceof Node) { node.appendChild(child); return }
    node.appendChild(document.createTextNode(String(child)))
  }

  function h(tag, props, ...children) {
    const node = document.createElement(tag)
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined || value === false) continue
        if (key === 'class') node.className = value
        else if (key === 'text') node.textContent = String(value)
        else if (key === 'style' && typeof value === 'object') {
          for (const [name, val] of Object.entries(value)) {
            if (name.startsWith('--')) node.style.setProperty(name, String(val))
            else node.style[name] = val
          }
        } else if (key.startsWith('on') && typeof value === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), value)
        } else if (key === 'dataset' && typeof value === 'object') {
          Object.assign(node.dataset, value)
        } else if (value === true) {
          node.setAttribute(key, '')
        } else {
          node.setAttribute(key, String(value))
        }
      }
    }
    append(node, children)
    return node
  }

  function s(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag)
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === undefined || value === false) continue
        if (key === 'text') node.textContent = String(value)
        else node.setAttribute(key, String(value))
      }
    }
    append(node, children)
    return node
  }

  // ---------- formatting ----------

  function fmtNum(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return ''
    if (Number.isInteger(n)) return n.toLocaleString('zh-CN')
    return Number(n.toFixed(2)).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  }

  function fmtCompact(n) {
    if (!Number.isFinite(n)) return ''
    const abs = Math.abs(n)
    if (abs >= 1e8) return Number((n / 1e8).toFixed(2)) + '亿'
    if (abs >= 1e4) return Number((n / 1e4).toFixed(2)) + '万'
    if (Number.isInteger(n)) return n.toLocaleString('zh-CN')
    return Number(n.toFixed(2)).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
  }

  function fmtTime(ms) {
    try {
      return new Date(ms).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
    } catch { return '' }
  }

  function withToken(path) {
    return path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(TOKEN)
  }

  function imageSrc(src) {
    const value = String(src || '')
    if (value.startsWith('/media/') || value.startsWith('/localfile/')) return withToken(value)
    return value
  }

  let imageLightbox = null
  let imageLightboxPreviousFocus = null
  function closeImageLightbox() {
    if (!imageLightbox) return
    const node = imageLightbox
    imageLightbox = null
    node.remove()
    document.removeEventListener('keydown', onImageLightboxKey)
    if (imageLightboxPreviousFocus && typeof imageLightboxPreviousFocus.focus === 'function') {
      try { imageLightboxPreviousFocus.focus() } catch {}
    }
    imageLightboxPreviousFocus = null
  }
  function onImageLightboxKey(event) {
    if (event.key === 'Escape') closeImageLightbox()
  }
  function openImageLightbox(image) {
    closeImageLightbox()
    imageLightboxPreviousFocus = document.activeElement
    const alt = image.alt || image.caption || '题目图片'
    const overlay = h('div', { class: 'image-lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': '查看大图：' + alt })
    const closeBtn = h('button', { type: 'button', class: 'image-lightbox-close', 'aria-label': '关闭大图', title: '关闭（Esc）', text: '×' })
    const img = h('img', { class: 'image-lightbox-img', src: imageSrc(image.src), alt })
    overlay.appendChild(closeBtn)
    overlay.appendChild(img)
    if (image.caption) overlay.appendChild(h('div', { class: 'image-lightbox-caption', text: image.caption }))
    overlay.addEventListener('click', event => { if (event.target === overlay) closeImageLightbox() })
    closeBtn.addEventListener('click', closeImageLightbox)
    document.addEventListener('keydown', onImageLightboxKey)
    document.body.appendChild(overlay)
    imageLightbox = overlay
    closeBtn.focus()
  }
  function renderImageFigure(image, extraClass = '') {
    const alt = image.alt || image.caption || '题目图片'
    const figure = h('figure', { class: 'q-figure' + (extraClass ? ' ' + extraClass : '') })
    const open = h('button', { type: 'button', class: 'q-figure-open', 'aria-label': '查看大图：' + alt, title: '点击查看大图' })
    const img = h('img', { class: 'q-image', src: imageSrc(image.src), alt, loading: 'lazy', decoding: 'async' })
    img.addEventListener('error', () => {
      figure.classList.add('is-broken')
      open.disabled = true
      const fallback = h('div', { class: 'q-image-fallback', role: 'status', text: '图片无法加载' + (image.alt || image.caption ? '：' + (image.alt || image.caption) : '') })
      figure.appendChild(fallback)
    })
    open.addEventListener('click', () => { if (!open.disabled) openImageLightbox(image) })
    open.appendChild(img)
    figure.appendChild(open)
    if (image.caption) figure.appendChild(h('figcaption', { class: 'q-figure-caption', text: image.caption }))
    return figure
  }
  function renderImageList(images, extraClass = '') {
    return Array.isArray(images) && images.length > 0 ? images.map((image, index) => renderImageFigure(image, extraClass + (index === 0 ? ' is-first' : ''))) : null
  }

  function isInteractive(block) { return ['choice', 'input', 'judge', 'match'].includes(block.type) }
  function interactiveBlocks() { return (ui.view?.blocks ?? []).filter(isInteractive) }

  function isAnswered(block) {
    const value = draft[block.id]
    if (block.type === 'choice') return Array.isArray(value) && value.length > 0
    if (block.type === 'judge') return typeof value === 'boolean'
    if (block.type === 'match') {
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        && block.left.every(one => typeof value[one.value] === 'string')
    }
    return typeof value === 'string' && value.trim() !== ''
  }
  function isAbstained(block) { return draft[block.id] === null }
  function isSettled(block) { return isAbstained(block) || isAnswered(block) }

  // ---------- theme ----------

  function applyTheme(theme) {
    if (!theme || typeof theme !== 'object') return
    const key = JSON.stringify([theme.colorScheme, theme.fontFamily, theme.fontSize, theme.tokens])
    if (key === ui.themeKey) return
    ui.themeKey = key
    ui.theme = theme
    const scheme = theme.colorScheme === 'dark' ? 'dark' : 'light'
    document.documentElement.dataset.swScheme = scheme
    const rootStyle = document.documentElement.style
    if (theme.tokens && typeof theme.tokens === 'object') {
      for (const [name, value] of Object.entries(theme.tokens)) {
        if (typeof name === 'string' && name.startsWith('--') && typeof value === 'string' && value.length < 2000) {
          rootStyle.setProperty(name, value)
        }
      }
    }
    if (typeof theme.fontFamily === 'string' && theme.fontFamily !== '') rootStyle.setProperty('--sw-font', theme.fontFamily)
    if (typeof theme.fontSize === 'string' && theme.fontSize !== '') rootStyle.setProperty('--sw-font-size', theme.fontSize)
    try {
      window.sessionWindow?.setChrome?.(scheme === 'dark'
        ? { background: '#1b1b1c', symbol: '#f9fafb' }
        : { background: '#f9fafb', symbol: '#0f1115' })
    } catch {}
  }

  // ---------- charts ----------

  function niceStep(range, count) {
    if (!(range > 0)) return 1
    const raw = range / Math.max(1, count)
    const mag = 10 ** Math.floor(Math.log10(raw))
    const norm = raw / mag
    return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag
  }

  function axisTicks(min, max, count = 5) {
    let step = niceStep(max - min, count)
    if (!(step > 0)) step = 1
    const start = Math.floor(min / step) * step
    const end = Math.ceil(max / step) * step
    const ticks = []
    for (let v = start; v <= end + step * 0.25; v += step) ticks.push(Math.round(v * 1e10) / 1e10)
    if (ticks.length < 2) ticks.push(start + step)
    return ticks
  }

  function addAxis(svg, ticks, y, left, right, top, bottom, W, H) {
    for (const tick of ticks) {
      const yy = y(tick)
      svg.appendChild(s('line', {
        x1: left, y1: yy, x2: W - right, y2: yy,
        stroke: tick === 0 ? 'var(--sw-border-strong)' : 'var(--sw-grid)',
        'stroke-width': 1,
      }))
      svg.appendChild(s('text', {
        x: left - 8, y: yy + 4, 'text-anchor': 'end',
        'font-size': 11, fill: 'var(--sw-text-2)',
      }, fmtCompact(tick)))
    }
  }

  function toggleChartSeries(index, si) {
    let set = chartHidden.get(index)
    if (!set) { set = new Set(); chartHidden.set(index, set) }
    if (set.has(si)) set.delete(si)
    else set.add(si)
    if (ui.view) renderView(ui.view, { keepScroll: true })
  }

  function chartLegendTop(block, index, hidden) {
    const top = h('div', { class: 'chart-top' })
    if (block.unit) top.appendChild(h('span', { class: 'chart-unit', text: `单位：${block.unit}` }))
    const wrap = h('div', { class: 'chart-legend', role: 'group', 'aria-label': '图例（点击隐藏或显示系列）' })
    block.series.forEach((series, si) => {
      const isHidden = hidden.has(si)
      const btn = h('button', {
        type: 'button', class: 'legend-item legend-toggle' + (isHidden ? ' is-hidden' : ''),
        'aria-pressed': isHidden ? 'false' : 'true',
        title: isHidden ? `显示系列：${series.name}` : `隐藏系列：${series.name}`,
      }, h('span', { class: 'legend-dot', style: { background: `var(--sw-chart-${(si % 8) + 1})` } }), h('span', { text: series.name }))
      btn.addEventListener('click', () => toggleChartSeries(index, si))
      wrap.appendChild(btn)
    })
    top.appendChild(wrap)
    if (block.series.length > 1) top.appendChild(h('span', { class: 'chart-hint', text: '点击图例显示/隐藏系列' }))
    return top
  }

  function renderBarOrLine(block, index) {
    const hidden = chartHidden.get(index) || new Set()
    const visible = block.series.map((series, si) => ({ ...series, si })).filter(one => !hidden.has(one.si))
    const fig = h('figure', { class: 'chart' }, chartLegendTop(block, index, hidden))
    if (visible.length === 0) {
      fig.appendChild(h('div', { class: 'chart-empty', text: '所有系列都已隐藏，点击上方图例可重新显示。' }))
      return fig
    }
    const W = 720, H = 286, left = 54, right = 16, top = 16, bottom = 44
    const plotW = W - left - right
    const plotH = H - top - bottom
    const all = visible.flatMap(one => one.values)
    let min, max
    if (block.type === 'bar') {
      min = Math.min(0, ...all); max = Math.max(0, ...all)
      if (min === max) max = min + 1
    } else {
      min = Math.min(...all); max = Math.max(...all)
      if (min === max) { min -= Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1; max += Math.abs(max) > 0 ? Math.abs(max) * 0.1 : 1 }
      else { const pad = (max - min) * 0.08; min -= pad; max += pad }
    }
    const ticks = axisTicks(min, max, 5)
    min = ticks[0]; max = ticks[ticks.length - 1]
    const y = (value) => top + (max - value) / (max - min) * plotH
    const n = block.labels.length
    const center = (i) => left + plotW * (i + 0.5) / n
    const color = (one) => `var(--sw-chart-${(one.si % 8) + 1})`
    const kind = block.type === 'bar' ? '柱状图' : block.type === 'area' ? '面积图' : '折线图'
    const svg = s('svg', {
      viewBox: `0 0 ${W} ${H}`, role: 'img',
      'aria-label': `${kind}，${visible.map(one => one.name).join('、')}（悬停查看数值）`,
    })
    addAxis(svg, ticks, y, left, right, top, bottom, W, H)
    const guide = s('line', {
      x1: 0, y1: top, x2: 0, y2: top + plotH, stroke: 'var(--sw-border-strong)', 'stroke-width': 1,
      'stroke-dasharray': '3 3', opacity: 0, 'pointer-events': 'none',
    })
    svg.appendChild(guide)

    if (block.type === 'bar') {
      const groupW = plotW / n
      const seriesN = visible.length
      const usable = groupW * 0.72
      const slot = Math.max(2, usable / seriesN)
      const barW = Math.max(1, slot * 0.82)
      for (let i = 0; i < n; i++) {
        const startX = center(i) - (seriesN * slot) / 2
        for (let vi = 0; vi < seriesN; vi++) {
          const one = visible[vi]
          const value = one.values[i]
          const x = startX + vi * slot + (slot - barW) / 2
          const zero = y(0)
          const valueY = y(value)
          const topY = Math.min(zero, valueY)
          const height = Math.abs(zero - valueY)
          if (height < 0.01) continue
          svg.appendChild(s('rect', {
            x, y: topY, width: barW, height, rx: Math.min(3, barW / 2), fill: color(one),
          }))
        }
      }
    } else {
      for (const one of visible) {
        const stroke = color(one)
        let d = ''
        for (let i = 0; i < n; i++) d += `${i === 0 ? 'M' : 'L'}${center(i).toFixed(2)} ${y(one.values[i]).toFixed(2)} `
        if (block.type === 'area') {
          svg.appendChild(s('path', {
            d: `${d}L${center(n - 1).toFixed(2)} ${(top + plotH).toFixed(2)} L${center(0).toFixed(2)} ${(top + plotH).toFixed(2)} Z`,
            fill: stroke, 'fill-opacity': 0.14, stroke: 'none',
          }))
        }
        svg.appendChild(s('path', {
          d, fill: 'none', stroke, 'stroke-width': 2.4,
          'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        }))
        for (let i = 0; i < n; i++) {
          svg.appendChild(s('circle', {
            cx: center(i), cy: y(one.values[i]), r: n > 24 ? 2.2 : 3.4,
            fill: stroke, stroke: 'var(--sw-surface)', 'stroke-width': 1.2,
          }))
        }
      }
    }

    const labelStep = Math.max(1, Math.ceil(n / 12))
    for (let i = 0; i < n; i += labelStep) {
      const raw = block.labels[i]
      const short = raw.length > 9 ? raw.slice(0, 8) + '…' : raw
      const text = s('text', {
        x: center(i), y: H - 16, 'text-anchor': 'middle',
        'font-size': 11, fill: 'var(--sw-text-2)',
      }, short)
      if (short !== raw) text.appendChild(s('title', {}, raw))
      svg.appendChild(text)
    }

    const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true })
    const hideTip = () => { guide.setAttribute('opacity', '0'); tip.hidden = true }
    svg.addEventListener('pointermove', (event) => {
      const rect = svg.getBoundingClientRect()
      if (!rect.width) return
      const vx = (event.clientX - rect.left) / rect.width * W
      const i = Math.floor((vx - left) / plotW * n)
      if (i < 0 || i >= n) { hideTip(); return }
      guide.setAttribute('x1', center(i)); guide.setAttribute('x2', center(i)); guide.setAttribute('opacity', '1')
      tip.replaceChildren(
        h('div', { class: 'chart-tip-title', text: block.labels[i] }),
        ...visible.map(one => h('div', { class: 'chart-tip-row' },
          h('span', { class: 'legend-dot', style: { background: color(one) } }),
          h('span', { class: 'chart-tip-name', text: one.name }),
          h('span', { class: 'chart-tip-value', text: fmtNum(one.values[i]) + (block.unit ? ' ' + block.unit : '') }))))
      tip.hidden = false
      let tx = event.clientX + 14
      let ty = event.clientY + 14
      if (tx + 240 > window.innerWidth) tx = Math.max(8, event.clientX - 246)
      if (ty + 90 > window.innerHeight) ty = Math.max(8, event.clientY - 94)
      tip.style.left = tx + 'px'
      tip.style.top = ty + 'px'
    })
    svg.addEventListener('pointerleave', hideTip)
    fig.appendChild(h('div', { class: 'chart-scroll' }, svg))
    return fig
  }

  function togglePieItem(index, i) {
    if (pieSelected.get(index) === i) pieSelected.delete(index)
    else pieSelected.set(index, i)
    if (ui.view) renderView(ui.view, { keepScroll: true })
  }

  function renderPie(block, index) {
    const total = block.items.reduce((sum, one) => sum + one.value, 0)
    const selected = pieSelected.has(index) ? pieSelected.get(index) : -1
    const cx = 114, cy = 114, R = 100
    const svg = s('svg', { viewBox: '0 0 228 228', role: 'img', 'aria-label': '饼图（点击扇区或图例突出显示）' })
    let cumulative = 0
    block.items.forEach((item, i) => {
      const fraction = item.value / total
      const color = `var(--sw-chart-${(i % 8) + 1})`
      const dim = selected >= 0 && selected !== i
      const title = `${item.label}: ${fmtNum(item.value)}${block.unit ? ' ' + block.unit : ''}（${(fraction * 100).toFixed(1)}%）`
      let node
      if (block.donut) {
        node = s('circle', {
          cx, cy, r: 78, fill: 'none', stroke: color, 'stroke-width': 43, pathLength: 100,
          'stroke-dasharray': `${Math.max(0, fraction * 100)} ${Math.max(0, 100 - fraction * 100)}`,
          'stroke-dashoffset': -(cumulative * 100), transform: `rotate(-90 ${cx} ${cy})`,
        }, s('title', {}, title))
      } else if (fraction >= 0.999999) {
        node = s('circle', { cx, cy, r: R, fill: color }, s('title', {}, title))
      } else {
        const a0 = -Math.PI / 2 + cumulative * Math.PI * 2
        const a1 = a0 + fraction * Math.PI * 2
        const x0 = cx + R * Math.cos(a0), y0 = cy + R * Math.sin(a0)
        const x1 = cx + R * Math.cos(a1), y1 = cy + R * Math.sin(a1)
        const large = fraction > 0.5 ? 1 : 0
        node = s('path', {
          d: `M ${cx} ${cy} L ${x0.toFixed(3)} ${y0.toFixed(3)} A ${R} ${R} 0 ${large} 1 ${x1.toFixed(3)} ${y1.toFixed(3)} Z`,
          fill: color, stroke: 'var(--sw-surface)', 'stroke-width': 1.5,
        }, s('title', {}, title))
      }
      node.setAttribute('opacity', dim ? '0.22' : '1')
      node.style.cursor = 'pointer'
      node.addEventListener('click', () => togglePieItem(index, i))
      svg.appendChild(node)
      cumulative += fraction
    })

    if (block.donut) {
      const label = s('text', { x: cx, y: cy - 8, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--sw-text-2)' }, '总计')
      const value = s('text', { x: cx, y: cy + 15, 'text-anchor': 'middle', 'font-size': 21, 'font-weight': 650, fill: 'var(--sw-text)' }, fmtCompact(total))
      svg.appendChild(label); svg.appendChild(value)
    }

    const rows = block.items.map((item, i) => {
      const pct = total > 0 ? (item.value / total * 100) : 0
      const dim = selected >= 0 && selected !== i
      const row = h('button', {
        type: 'button', class: 'pie-row pie-row-btn' + (selected === i ? ' is-selected' : '') + (dim ? ' is-dim' : ''),
        'aria-pressed': selected === i ? 'true' : 'false', title: selected === i ? '取消突出显示' : '点击突出显示这一项',
      }, h('span', { class: 'legend-dot', style: { background: `var(--sw-chart-${(i % 8) + 1})` } }),
        h('span', { class: 'pie-label', text: item.label }),
        h('span', { class: 'pie-val', text: `${fmtCompact(item.value)}${block.unit ? ' ' + block.unit : ''} · ${pct.toFixed(pct < 10 ? 1 : 0)}%` }))
      row.addEventListener('click', () => togglePieItem(index, i))
      return row
    })
    const top = h('div', { class: 'chart-top' })
    if (block.unit) top.appendChild(h('span', { class: 'chart-unit', text: `单位：${block.unit}` }))
    if (block.items.length > 1) top.appendChild(h('span', { class: 'chart-hint', text: '点击扇区或图例突出显示' }))
    return h('figure', { class: 'chart' }, top,
      h('div', { class: 'pie-wrap' }, h('div', { class: 'chart-scroll' }, svg), h('div', { class: 'pie-legend' }, rows)))
  }

  // ---------- blocks ----------

  function getTableState(index) {
    let state = tableState.get(index)
    if (!state || typeof state !== 'object') { state = { sort: null, filters: [] }; tableState.set(index, state) }
    if (!Array.isArray(state.filters)) state.filters = []
    return state
  }

  function renderTable(block, index, { nested = false } = {}) {
    const state = getTableState(index)
    const headerButtons = new Map()
    const headCells = block.columns.map(col => {
      const alignClass = col.align === 'right' ? 'is-right' : col.align === 'center' ? 'is-center' : ''
      const arrow = h('span', { class: 'sort-arrow', 'aria-hidden': 'true', text: '↕' })
      const btn = h('button', {
        type: 'button', class: 'th-sort', 'aria-sort': 'none', title: '点击排序',
        onclick: () => {
          const prev = state.sort
          if (!prev || prev.key !== col.key) state.sort = { key: col.key, dir: 'asc' }
          else if (prev.dir === 'asc') state.sort = { key: col.key, dir: 'desc' }
          else state.sort = null
          syncTable()
        },
      }, h('span', { text: col.label }), arrow)
      headerButtons.set(col.key, { btn, arrow })
      return h('th', { scope: 'col', class: alignClass }, btn)
    })

    const filterCells = block.columns.map(col => {
      const alignClass = col.align === 'right' ? 'is-right' : col.align === 'center' ? 'is-center' : ''
      const existing = state.filters.find(one => one.key === col.key)
      const current = existing ? (Array.isArray(existing.value) ? existing.value.join(',') : String(existing.value ?? '')) : ''
      const input = h('input', {
        type: 'search', class: 'table-filter-input',
        placeholder: col.type === 'number' ? '筛选：>80 或文本' : '筛选…',
        'aria-label': `筛选列 ${col.label}`,
        title: col.type === 'number' ? '数字列：可输入 > >= < <= = != 加数字（如 >80）；其他文字按包含匹配' : '按包含匹配列内容（不区分大小写）',
        value: current,
      })
      input.addEventListener('input', () => {
        const parsed = parseTableFilterInput(col, input.value)
        const others = state.filters.filter(one => one.key !== col.key)
        state.filters = parsed ? [...others, parsed] : others
        syncTable()
      })
      return h('th', { scope: 'col', class: ('filter-cell ' + alignClass).trim() }, input)
    })

    const tbody = h('tbody')
    const status = h('span', { class: 'table-status' })
    const head = h('thead', null, h('tr', null, headCells), h('tr', { class: 'filter-row' }, filterCells))
    function syncTable() {
      let result
      try { result = queryTable(block, { sort: state.sort, filters: state.filters }) }
      catch { result = { rows: [], matchedRows: 0, totalRows: block.rows.length } }
      for (const col of block.columns) {
        const info = headerButtons.get(col.key)
        const active = state.sort && state.sort.key === col.key
        info.btn.setAttribute('aria-sort', active ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none')
        info.arrow.textContent = active ? (state.sort.dir === 'asc' ? '▲' : '▼') : '↕'
        info.btn.title = active ? (state.sort.dir === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击取消排序') : '点击升序排序'
      }
      if (result.rows.length === 0) {
        tbody.replaceChildren(h('tr', { class: 'table-empty' }, h('td', { colspan: String(block.columns.length), text: state.filters.length ? '没有符合筛选条件的行' : '（空表格）' })))
      } else {
        tbody.replaceChildren(...result.rows.map(row => h('tr', null, block.columns.map(col => {
          const value = row[col.key]
          const textValue = value === null || value === undefined ? '' : typeof value === 'number' ? fmtNum(value) : String(value)
          const cls = [col.align === 'right' ? 'is-right' : col.align === 'center' ? 'is-center' : '', col.type === 'number' ? 'is-num' : ''].filter(Boolean).join(' ')
          return h('td', { class: cls || null, text: textValue })
        }))))
      }
      status.textContent = state.filters.length > 0 ? `显示 ${result.matchedRows} / ${result.totalRows} 行（已筛选）` : `共 ${result.totalRows} 行`
    }

    const table = h('table', { class: 'data' }, head, tbody)
    const scroller = h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': block.caption ? `数据表格：${block.caption}` : '数据表格' }, table)
    const csvBtn = h('button', {
      type: 'button', class: 'table-export-btn', title: '导出当前筛选和排序后的表格为 CSV',
      onclick: () => { void downloadViewExport({ format: 'csv', block: index, sort: state.sort, filters: state.filters }) },
    }, toolIcon('download'), h('span', { text: '导出 CSV' }))
    const toolbar = h('div', { class: 'table-toolbar' }, status, h('span', { class: 'table-toolbar-spacer' }), nested ? null : csvBtn)
    const card = h('div', { class: 'table-card' }, toolbar, scroller)
    if (block.caption) card.appendChild(h('div', { class: 'table-caption', text: block.caption }))
    syncTable()
    return card
  }

  function gradingItemFor(block) {
    const items = ui.view?.submission?.grading?.items
    if (!Array.isArray(items)) return null
    return items.find(item => item.id === block.id) || null
  }

  function answerDisplay(block, value) {
    if (value === null) return '（未作答 · 不回答）'
    if (block.type === 'choice') {
      const arr = Array.isArray(value) ? value : []
      if (arr.length === 0) return '（未作答）'
      return arr.map(one => {
        const option = block.options.find(candidate => candidate.value === one)
        return option ? option.label : String(one)
      }).join('、')
    }
    if (block.type === 'judge') {
      if (typeof value !== 'boolean') return '（未作答）'
      return value ? '正确' : '错误'
    }
    if (block.type === 'match') {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return '（未作答）'
      const leftLabel = new Map(block.left.map(one => [one.value, one.label]))
      const rightLabel = new Map(block.right.map(one => [one.value, one.label]))
      const parts = block.left
        .filter(one => typeof value[one.value] === 'string' && value[one.value] !== '')
        .map(one => `${leftLabel.get(one.value) ?? one.value} → ${rightLabel.get(value[one.value]) ?? value[one.value]}`)
      return parts.length > 0 ? parts.join('；') : '（未作答）'
    }
    const text = String(value ?? '')
    return text.trim() === '' ? '（未作答）' : text
  }

  function reviewDueText(review) {
    if (!review || typeof review.dueAt !== 'number') return ''
    const left = review.dueAt - Date.now()
    if (left <= 0) return '现在可以重来'
    const days = Math.round(left / 86400000)
    if (days <= 1) return '明天'
    const date = new Date(review.dueAt)
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日（${days} 天后）`
  }

  function renderReviewPlan(box, block, item) {
    box.replaceChildren()
    box.dataset.busy = ''
    const review = item.review
    if (!review && item.correct !== true) return
    if (review) {
      const streak = review.streak > 0 ? ` · 连续记住 ${review.streak} 次` : ''
      box.appendChild(h('div', { class: 'q-review-head' },
        h('span', { class: 'q-review-label', text: '复习计划' }),
        h('span', { class: 'q-review-due', text: `下次复习：${reviewDueText(review)}${streak}` })))
      if (!item.correct) {
        box.appendChild(h('div', { class: 'q-review-hint', text: '这题答错了，已经回到「现在可以重来」。' }))
        return
      }
    }
    const choices = [
      { quality: 1, label: '忘了' },
      { quality: 3, label: '有点难' },
      { quality: 4, label: '记得' },
      { quality: 5, label: '很熟' },
    ]
    const row = h('div', { class: 'q-review-rate' },
      h('span', { class: 'q-review-ask', text: '这次记得怎么样？' }))
    for (const choice of choices) {
      const btn = h('button', { type: 'button', class: 'q-rate-btn', text: choice.label })
      if ((review?.lastQuality ?? 4) === choice.quality) btn.classList.add('is-active')
      btn.addEventListener('click', async () => {
        if (box.dataset.busy === '1') return
        box.dataset.busy = '1'
        for (const one of row.querySelectorAll('button')) one.disabled = true
        try {
          const response = await fetch(withToken('/api/review-rate'), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session: SESSION, view: VIEW_NAME, id: block.id, quality: choice.quality }),
          })
          let data = {}
          try { data = await response.json() } catch {}
          if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
          item.review = data.review
          if (ui.view?.submission && data.reviewedAt) ui.view.submission.reviewedAt = data.reviewedAt
          renderReviewPlan(box, block, item)
          setTransientHint('复习时间已按自评更新。', 'ok', 4000)
        } catch (error) {
          box.dataset.busy = ''
          for (const one of row.querySelectorAll('button')) one.disabled = false
          setTransientHint('自评失败：' + (error?.message ?? error), 'error', 6000)
        }
      })
      row.appendChild(btn)
    }
    box.appendChild(row)
    box.appendChild(h('div', { class: 'q-review-hint', text: review ? '点选只调整下次复习时间，不改本次成绩。' : '自评只调整下次复习时间，不改本次成绩。' }))
  }

  function answerNorm(value) {
    return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  }

  function practiceCorrect(block, given) {
    if (block.type === 'judge') return typeof given === 'boolean' && given === block.answer
    if (block.type === 'match') {
      if (typeof given !== 'object' || given === null || Array.isArray(given)) return false
      return block.left.every(one => typeof given[one.value] === 'string' && given[one.value] === block.answer[one.value])
    }
    if (Array.isArray(block.answer)) {
      if (block.type === 'choice') {
        const selected = Array.isArray(given) ? given.map(String) : []
        const expected = block.answer.map(String)
        return selected.length === expected.length && new Set(selected).size === expected.length && expected.every(one => selected.includes(one))
      }
      return block.answer.some(one => answerNorm(one) === answerNorm(given))
    }
    return answerNorm(block.answer) === answerNorm(given)
  }

  function renderQuestion(block, number) {
    const abstained = draft[block.id] === null
    const deadlinePassed = Boolean(ui.view?.assessment?.deadlineAt && Date.now() >= ui.view.assessment.deadlineAt)
    const locked = abstained || ui.timeExpired || deadlinePassed
    const q = h('section', { class: 'question' + (abstained ? ' is-abstained' : '') + (locked && !abstained ? ' is-time-locked' : ''), dataset: { qid: block.id } })
    const labelId = `qlabel-${number}`
    const head = h('div', { class: 'q-head' },
      h('span', { class: 'q-no', text: block.type === 'choice' ? `Q${number}` : block.type === 'judge' ? '判' : block.type === 'match' ? '连' : '填' }),
      block.chapter ? h('span', { class: 'q-chapter', text: block.chapter }) : null,
      h('span', { class: 'q-label', id: labelId, text: block.label },
        block.required ? h('span', { class: 'q-req', text: '必答' }) : null))
    const abstainBtn = h('button', {
      type: 'button',
      class: 'q-abstain-btn' + (abstained ? ' is-active' : ''),
      'aria-pressed': abstained ? 'true' : 'false',
      disabled: locked,
      title: locked ? '已截止，本题只读' : abstained ? '点击取消「不回答」，恢复作答' : '选择后本题按空题处理：不回答，但仍可完成交卷',
    }, abstained ? '✓ 不回答（已空着）' : '不回答')
    abstainBtn.addEventListener('click', () => {
      if (locked) return
      if (draft[block.id] === null) delete draft[block.id]
      else draft[block.id] = null
      renderView(ui.view, { keepScroll: true })
    })
    head.appendChild(abstainBtn)
    q.appendChild(head)
    if (block.description) q.appendChild(h('div', { class: 'q-desc', text: block.description }))
    if (Array.isArray(block.images) && block.images.length > 0) {
      q.appendChild(h('div', { class: 'q-figures q-figures-stem' }, ...renderImageList(block.images, 'is-stem')))
    }

    if (block.type === 'choice') {
      const selected = Array.isArray(draft[block.id]) ? draft[block.id] : []
      const options = h('div', { class: 'options', role: block.multiple ? 'group' : 'radiogroup', 'aria-labelledby': labelId })
      for (const option of block.options) {
        const input = h('input', {
          type: block.multiple ? 'checkbox' : 'radio',
          name: `sw-${block.id}`,
          value: option.value,
          'aria-labelledby': labelId,
        })
        if (selected.includes(option.value)) input.checked = true
        if (locked) input.disabled = true
        input.addEventListener('change', () => {
          if (locked) return
          if (block.multiple) {
            const cur = new Set(Array.isArray(draft[block.id]) ? draft[block.id] : [])
            if (input.checked) cur.add(option.value); else cur.delete(option.value)
            draft[block.id] = [...cur]
          } else {
            draft[block.id] = [option.value]
          }
          q.classList.remove('is-missing')
          q.querySelector('.q-inline-feedback')?.remove()
          refreshFooter()
        })
        options.appendChild(h('label', { class: 'option' },
          input,
          h('div', { class: 'option-body' },
            h('span', { class: 'option-label', text: option.label }),
            option.description ? h('span', { class: 'option-desc', text: option.description }) : null,
            Array.isArray(option.images) && option.images.length > 0 ? h('div', { class: 'option-figures' }, ...renderImageList(option.images, 'is-option')) : null)))
      }
      q.appendChild(options)
    } else if (block.type === 'judge') {
      const selected = draft[block.id]
      const options = h('div', { class: 'options options-judge', role: 'radiogroup', 'aria-labelledby': labelId })
      for (const entry of [
        { value: true, label: '正确', symbol: '✓' },
        { value: false, label: '错误', symbol: '✗' },
      ]) {
        const input = h('input', {
          type: 'radio',
          name: `sw-${block.id}`,
          value: entry.value ? 'true' : 'false',
          'aria-labelledby': labelId,
        })
        if (selected === entry.value) input.checked = true
        if (locked) input.disabled = true
        input.addEventListener('change', () => {
          if (locked) return
          if (!input.checked) return
          draft[block.id] = entry.value
          q.classList.remove('is-missing')
          q.querySelector('.q-inline-feedback')?.remove()
          refreshFooter()
        })
        options.appendChild(h('label', { class: 'option option-judge' },
          input,
          h('span', { class: 'option-body' },
            h('span', { class: 'option-label', text: `${entry.symbol} ${entry.label}` }))))
      }
      q.appendChild(options)
    } else if (block.type === 'match') {
      const mapping = () => draft[block.id] && typeof draft[block.id] === 'object' && !Array.isArray(draft[block.id]) ? draft[block.id] : {}
      const leftButtons = new Map()
      const rightButtons = new Map()
      let selectedLeft = null
      let drag = null
      let hoverRight = null
      let suppressRightClick = false
      const leftLabels = new Map(block.left.map(item => [item.value, item.label]))
      const rightLabels = new Map(block.right.map(item => [item.value, item.label]))
      const svgNS = 'http://www.w3.org/2000/svg'
      const lineSvg = document.createElementNS(svgNS, 'svg')
      lineSvg.setAttribute('class', 'match-lines')
      lineSvg.setAttribute('aria-hidden', 'true')
      const leftColumn = h('div', { class: 'match-column match-column-left' })
      const rightColumn = h('div', { class: 'match-column match-column-right' })
      const board = h('div', { class: 'match-board' }, lineSvg, leftColumn, rightColumn)
      const clearBtn = h('button', { type: 'button', class: 'match-clear', text: '清除本题连线' })
      if (locked) clearBtn.disabled = true
      const statusEl = h('span', { class: 'match-hint', 'aria-live': 'polite', text: '点左侧再点右侧；或从左侧拖到右侧。已连的项再选一次可改连；同一右侧只能连一项。' })

      function drawLines() {
        const rect = board.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return
        const map = mapping()
        lineSvg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`)
        lineSvg.replaceChildren()
        const dragging = Boolean(drag && drag.moved)
        board.classList.toggle('is-dragging', dragging)
        const connectedRight = new Set(Object.values(map))
        for (const [value, btn] of leftButtons) {
          btn.classList.toggle('is-selected', selectedLeft === value)
          btn.classList.toggle('is-connected', Boolean(map[value]))
          btn.setAttribute('aria-pressed', selectedLeft === value ? 'true' : 'false')
        }
        for (const [value, btn] of rightButtons) {
          btn.classList.toggle('is-connected', connectedRight.has(value))
          btn.classList.toggle('is-drop-target', dragging && hoverRight === value)
        }
        const portCenter = btn => {
          const port = btn.querySelector('.match-port')
          const r = (port || btn).getBoundingClientRect()
          return { x: r.left + r.width / 2 - rect.left, y: r.top + r.height / 2 - rect.top }
        }
        const addCurve = (a, b, cls) => {
          const bend = Math.max(24, Math.abs(b.x - a.x) * 0.42)
          const path = document.createElementNS(svgNS, 'path')
          path.setAttribute('d', `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`)
          path.setAttribute('class', cls)
          lineSvg.appendChild(path)
        }
        for (const leftItem of block.left) {
          const rightValue = map[leftItem.value]
          if (typeof rightValue !== 'string') continue
          const leftBtn = leftButtons.get(leftItem.value)
          const rightBtn = rightButtons.get(rightValue)
          if (leftBtn && rightBtn) addCurve(portCenter(leftBtn), portCenter(rightBtn), 'match-line')
        }
        if (dragging && leftButtons.has(drag.left)) {
          const targetBtn = hoverRight ? rightButtons.get(hoverRight) : null
          const end = targetBtn ? portCenter(targetBtn) : drag.point
          if (end) addCurve(portCenter(leftButtons.get(drag.left)), end, 'match-line match-line-temp')
        }
        let hint = locked ? '已截止，只读回顾。' : '点左侧再点右侧；或从左侧拖到右侧。已连的项再选一次可改连；同一右侧只能连一项。'
        if (locked) {
          // keep the read-only hint
        } else if (dragging) {
          hint = hoverRight && rightLabels.has(hoverRight)
            ? `松手连接到「${rightLabels.get(hoverRight)}」`
            : '拖到右侧对应项上松开（高亮的是可连接目标）'
        } else if (selectedLeft && leftLabels.has(selectedLeft)) {
          hint = `已选中「${leftLabels.get(selectedLeft)}」，请点击右侧对应项，或按住拖到右侧。`
        }
        if (statusEl.textContent !== hint) statusEl.textContent = hint
      }

      function connect(leftValue, rightValue) {
        if (!draft[block.id] || typeof draft[block.id] !== 'object' || Array.isArray(draft[block.id])) draft[block.id] = {}
        const map = draft[block.id]
        for (const key of Object.keys(map)) if (key !== leftValue && map[key] === rightValue) delete map[key]
        map[leftValue] = rightValue
        selectedLeft = null
        drag = null
        hoverRight = null
        q.classList.remove('is-missing')
        q.querySelector('.q-inline-feedback')?.remove()
        refreshFooter()
        drawLines()
      }

      for (const leftItem of block.left) {
        const btn = h('button', {
          type: 'button', class: 'match-node match-node-left', 'data-value': leftItem.value,
          'aria-label': `左侧：${leftItem.label}，点击后选择右侧对应项`, 'aria-pressed': 'false',
          title: '点击选中，再点右侧对应项；也可以直接拖到右侧',
        }, h('span', { class: 'match-node-text', text: leftItem.label }), h('span', { class: 'match-port', 'aria-hidden': 'true' }))
        if (locked) btn.disabled = true
        leftButtons.set(leftItem.value, btn)
        if (!locked) {
          btn.addEventListener('pointerdown', event => {
            if (event.button !== undefined && event.button !== 0) return
            event.preventDefault()
            selectedLeft = leftItem.value
            hoverRight = null
            drag = { left: leftItem.value, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, point: null }
            try { board.setPointerCapture(event.pointerId) } catch {}
            drawLines()
          })
          btn.addEventListener('click', event => {
            // Keyboard activation and click-only automation also select the
            // left item; pointerdown already did this for drag interactions.
            selectedLeft = leftItem.value
            drag = null
            hoverRight = null
            drawLines()
          })
        }
        leftColumn.appendChild(btn)
      }
      for (const rightItem of block.right) {
        const btn = h('button', {
          type: 'button', class: 'match-node match-node-right', 'data-value': rightItem.value,
          'aria-label': `右侧：${rightItem.label}，连接到当前选中的左侧项`,
          title: '点击与左侧选中的一项连线',
        }, h('span', { class: 'match-port', 'aria-hidden': 'true' }), h('span', { class: 'match-node-text', text: rightItem.label }))
        if (locked) btn.disabled = true
        rightButtons.set(rightItem.value, btn)
        btn.addEventListener('click', () => {
          if (suppressRightClick) { suppressRightClick = false; return }
          if (!selectedLeft) {
            setTransientHint('连线题：先点左侧一项，再点右侧对应项；也可以从左侧直接拖到右侧。', 'ok', 4000)
            return
          }
          connect(selectedLeft, rightItem.value)
        })
        rightColumn.appendChild(btn)
      }
      if (!locked) {
        board.addEventListener('pointermove', event => {
          if (!drag || event.pointerId !== drag.pointerId) return
          if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4) drag.moved = true
          if (drag.moved) {
            const rect = board.getBoundingClientRect()
            drag.point = { x: event.clientX - rect.left, y: event.clientY - rect.top }
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.match-node-right')
            hoverRight = target && board.contains(target) && !target.disabled && target.dataset.value ? target.dataset.value : null
            drawLines()
          }
        })
        const endDrag = event => {
          if (!drag || event.pointerId !== drag.pointerId) return
          const current = drag
          drag = null
          hoverRight = null
          try { board.releasePointerCapture(event.pointerId) } catch {}
          if (current.moved) {
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.match-node-right')
            if (target && board.contains(target) && !target.disabled && target.dataset.value) {
              suppressRightClick = true
              setTimeout(() => { suppressRightClick = false }, 0)
              connect(current.left, target.dataset.value)
              return
            }
          }
          selectedLeft = current.left
          drawLines()
        }
        board.addEventListener('pointerup', endDrag)
        board.addEventListener('pointercancel', event => {
          if (!drag || event.pointerId !== drag.pointerId) return
          const current = drag
          drag = null
          hoverRight = null
          try { board.releasePointerCapture(event.pointerId) } catch {}
          selectedLeft = current.left
          drawLines()
        })
        clearBtn.addEventListener('click', () => {
          if (draft[block.id] && typeof draft[block.id] === 'object' && !Array.isArray(draft[block.id])) draft[block.id] = {}
          selectedLeft = null
          drag = null
          hoverRight = null
          refreshFooter()
          drawLines()
        })
      }
      q.appendChild(board)
      q.appendChild(h('div', { class: 'match-actions' }, clearBtn, statusEl))
      if (typeof ResizeObserver === 'function') {
        const observer = new ResizeObserver(() => drawLines())
        observer.observe(board)
      }
      requestAnimationFrame(() => drawLines())
    } else {
      const multiline = block.multiline === true
      const inputEl = multiline
        ? h('textarea', { class: 'text-input', rows: '4', placeholder: block.placeholder || '', maxlength: block.maxLength ? String(block.maxLength) : null, 'aria-labelledby': labelId })
        : h('input', { type: 'text', class: 'text-input', placeholder: block.placeholder || '', maxlength: block.maxLength ? String(block.maxLength) : null, 'aria-labelledby': labelId })
      inputEl.value = typeof draft[block.id] === 'string' ? draft[block.id] : ''
      if (locked) inputEl.disabled = true
      inputEl.addEventListener('input', () => {
        if (locked) return
        draft[block.id] = inputEl.value
        q.classList.remove('is-missing')
        q.querySelector('.q-inline-feedback')?.remove()
        refreshFooter()
      })
      q.appendChild(inputEl)
    }
    const graded = gradingItemFor(block)
    if (graded) {
      const pending = graded.correct === null || graded.pendingReview === true
      const feedback = h('div', { class: 'q-feedback ' + (pending ? 'is-pending' : graded.correct ? 'is-correct' : 'is-wrong') },
        h('div', { class: 'q-feedback-head', text: pending ? (graded.gradingMode === 'self_assess' ? '待自评 · 主观/模糊答案' : '待复核 · 主观/模糊答案') : (graded.correct ? '✓ 正确' : '✗ 错误') }))
      if (pending) {
        feedback.appendChild(h('div', { class: 'q-feedback-line', text: `你的答案：${graded.abstained ? '未回答（空着）' : answerDisplay(block, graded.given)}` }))
        if (graded.answer !== undefined) feedback.appendChild(h('div', { class: 'q-feedback-line', text: `参考答案：${answerDisplay(block, graded.answer)}` }))
        if (graded.rubric) feedback.appendChild(h('div', { class: 'q-feedback-line', text: `评分要点：${graded.rubric}` }))
        if (graded.explanation) feedback.appendChild(h('div', { class: 'q-feedback-explain', text: graded.explanation }))
        if (Array.isArray(block.explanationImages) && block.explanationImages.length > 0) {
          feedback.appendChild(h('div', { class: 'q-figures q-feedback-figures' }, ...renderImageList(block.explanationImages, 'is-explanation')))
        }
        const actions = h('div', { class: 'q-review-rate' },
          h('span', { class: 'q-review-ask', text: '这道题没有自动判错，请自行确认：' }))
        for (const choice of [{ decision: 'correct', label: '我答对了' }, { decision: 'wrong', label: '我答错了' }]) {
          const btn = h('button', { type: 'button', class: 'q-rate-btn', text: choice.label })
          btn.addEventListener('click', async () => {
            if (actions.dataset.busy === '1') return
            actions.dataset.busy = '1'
            for (const one of actions.querySelectorAll('button')) one.disabled = true
            try {
              const response = await fetch(withToken('/api/resolve-pending'), {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ session: SESSION, view: VIEW_NAME, id: block.id, decision: choice.decision }),
              })
              let data = {}
              try { data = await response.json() } catch {}
              if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
              if (ui.view?.submission) {
                ui.view.submission.grading = data.grading
                ui.view.submission.reviewedAt = data.reviewedAt
              }
              renderView(ui.view, { keepScroll: true })
              setTransientHint(choice.decision === 'correct' ? '已记为答对。' : '已记为答错。', 'ok', 5000)
            } catch (error) {
              actions.dataset.busy = ''
              for (const one of actions.querySelectorAll('button')) one.disabled = false
              setTransientHint('复核提交失败：' + (error?.message ?? error), 'error', 6000)
            }
          })
          actions.appendChild(btn)
        }
        feedback.appendChild(actions)
      } else if (!graded.correct) {
        feedback.appendChild(h('div', { class: 'q-feedback-line', text: `你的答案：${graded.abstained ? '未回答（空着）' : answerDisplay(block, graded.given)}` }))
        feedback.appendChild(h('div', { class: 'q-feedback-line', text: `正确答案：${answerDisplay(block, graded.answer)}` }))
      }
      if (!pending && graded.explanation) feedback.appendChild(h('div', { class: 'q-feedback-explain', text: graded.explanation }))
      if (!pending && Array.isArray(block.explanationImages) && block.explanationImages.length > 0) {
        feedback.appendChild(h('div', { class: 'q-figures q-feedback-figures' }, ...renderImageList(block.explanationImages, 'is-explanation')))
      }
      q.appendChild(feedback)
    }
    if (ui.view?.assessment?.selfReview === true && graded && (graded.review || graded.correct === true)) {
      const plan = h('div', { class: 'q-review-plan' })
      q.appendChild(plan)
      renderReviewPlan(plan, block, graded)
    }
    if (ui.view?.assessment?.feedback === 'immediate' && !ui.view?.submission && block.answer !== undefined && !locked) {
      const checkBtn = h('button', { type: 'button', class: 'q-check-btn', text: '检查这一题' })
      const row = h('div', { class: 'q-check-row' }, checkBtn,
        h('span', { class: 'q-check-hint', text: '即时反馈：先自查，再提交记成绩' }))
      q.appendChild(row)
      checkBtn.addEventListener('click', () => {
        const given = draft[block.id]
        const empty = !isAnswered(block)
        if (empty) {
          setTransientHint('先选或填写一个答案，再检查。', 'error', 5000)
          return
        }
        q.querySelector('.q-inline-feedback')?.remove()
        const correct = practiceCorrect(block, given)
        const box = h('div', { class: 'q-inline-feedback ' + (correct ? 'is-correct' : 'is-wrong'), role: 'status' },
          h('div', { class: 'q-feedback-head', text: correct ? '✓ 回答正确' : '✗ 还不对' }))
        if (!correct) {
          box.appendChild(h('div', { class: 'q-feedback-line', text: `正确答案：${answerDisplay(block, block.answer)}` }))
        }
        if (block.explanation) box.appendChild(h('div', { class: 'q-feedback-explain', text: block.explanation }))
        if (Array.isArray(block.explanationImages) && block.explanationImages.length > 0) {
          box.appendChild(h('div', { class: 'q-figures q-feedback-figures' }, ...renderImageList(block.explanationImages, 'is-explanation')))
        }
        box.appendChild(h('div', { class: 'q-inline-note', text: '这只是提交前自查，不记成绩；点右下角「提交」后才记入本次成绩与作答记录。' }))
        q.appendChild(box)
      })
    }
    questionNodes.set(block.id, q)
    return q
  }

  function renderTitleBlock(block, tag, cls) {
    return h(tag, { class: cls, text: block.text })
  }

  // ---------- Word-like text and diagram blocks ----------

  function safeLink(href) {
    try {
      const url = new URL(href, location.origin)
      return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null
    } catch { return null }
  }

  function appendInline(parent, source) {
    const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\)/g
    let last = 0
    for (const match of source.matchAll(pattern)) {
      if (match.index > last) append(parent, source.slice(last, match.index))
      if (match[1] !== undefined) {
        const strong = h('strong')
        appendInline(strong, match[1])
        parent.appendChild(strong)
      } else if (match[2] !== undefined) {
        parent.appendChild(h('code', { class: 'md-code', text: match[2] }))
      } else if (match[3] !== undefined) {
        const em = h('em')
        appendInline(em, match[3])
        parent.appendChild(em)
      } else if (match[4] !== undefined) {
        const href = safeLink(match[5])
        if (href) parent.appendChild(h('a', { class: 'md-link', href, target: '_blank', rel: 'noopener noreferrer' }, match[4]))
        else append(parent, match[0])
      }
      last = match.index + match[0].length
    }
    if (last < source.length) append(parent, source.slice(last))
  }

  function renderMarkdown(text) {
    const root = h('div', { class: 'b-markdown' })
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    const listPattern = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
    const indentOf = textValue => { let width = 0; for (const ch of textValue) width += ch === '\t' ? 2 : 1; return width }
    function parseList(startIndex) {
      const first = lines[startIndex].match(listPattern)
      const baseIndent = indentOf(first[1])
      const ordered = /^\d/.test(first[2])
      const list = h(ordered ? 'ol' : 'ul', { class: 'md-list' + (ordered ? ' md-ol' : '') })
      let index = startIndex
      let lastItem = null
      while (index < lines.length) {
        const match = lines[index].match(listPattern)
        if (!match) break
        const indent = indentOf(match[1])
        if (indent < baseIndent) break
        if (indent > baseIndent && lastItem) {
          const nested = parseList(index)
          lastItem.appendChild(nested.node)
          index = nested.next
          continue
        }
        const isOrdered = /^\d/.test(match[2])
        if (isOrdered !== ordered) break
        lastItem = h('li')
        appendInline(lastItem, match[3])
        list.appendChild(lastItem)
        index += 1
      }
      return { node: list, next: index }
    }
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      if (line.trim() === '') { i += 1; continue }

      const fence = line.match(/^\s*```(.*)$/)
      if (fence) {
        i += 1
        const code = []
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++])
        if (i < lines.length) i += 1
        root.appendChild(h('pre', { class: 'md-pre' }, h('code', { text: code.join('\n') })))
        continue
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/)
      if (heading) {
        const tag = heading[1].length === 1 ? 'h3' : heading[1].length === 2 ? 'h4' : 'h5'
        const node = h(tag, { class: 'md-heading' })
        appendInline(node, heading[2])
        root.appendChild(node)
        i += 1
        continue
      }

      if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
        root.appendChild(h('hr', { class: 'md-hr' }))
        i += 1
        continue
      }

      if (/^\s*>\s?/.test(line)) {
        const quoteLines = []
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) quoteLines.push(lines[i++].replace(/^\s*>\s?/, ''))
        const quote = h('blockquote', { class: 'md-quote' })
        appendInline(quote, quoteLines.join('\n'))
        root.appendChild(quote)
        continue
      }

      if (listPattern.test(line)) {
        const parsed = parseList(i)
        root.appendChild(parsed.node)
        i = parsed.next
        continue
      }

      const paragraph = []
      while (i < lines.length && lines[i].trim() !== ''
        && !/^\s*(?:```|#{1,4}\s|>\s?|[-*+]\s|\d+[.)]\s)/.test(lines[i])) {
        paragraph.push(lines[i++])
      }
      if (paragraph.length > 0) {
        const p = h('p', { class: 'md-p' })
        appendInline(p, paragraph.join('\n'))
        root.appendChild(p)
      } else {
        const p = h('p', { class: 'md-p' })
        appendInline(p, lines[i++])
        root.appendChild(p)
      }
    }
    return root
  }

  function renderSteps(block) {
    const list = h('ol', { class: 'steps' })
    block.items.forEach((item, index) => {
      const state = item.state || 'todo'
      const mark = state === 'done' ? '✓' : state === 'blocked' ? '!' : String(index + 1)
      list.appendChild(h('li', { class: `step is-${state}` },
        h('span', { class: 'step-dot', 'aria-hidden': 'true', text: mark }),
        h('div', { class: 'step-body' },
          h('div', { class: 'step-title', text: item.title }),
          item.description ? h('div', { class: 'step-desc', text: item.description }) : null)))
    })
    return list
  }

  function renderTimeline(block) {
    const list = h('ol', { class: 'timeline' })
    for (const item of block.items) {
      list.appendChild(h('li', { class: `timeline-item is-${item.state || 'todo'}` },
        h('div', { class: 'timeline-time', text: item.time }),
        h('div', { class: 'timeline-marker', 'aria-hidden': 'true' }),
        h('div', { class: 'timeline-body' },
          h('div', { class: 'timeline-title', text: item.title }),
          item.description ? h('div', { class: 'timeline-desc', text: item.description }) : null)))
    }
    return list
  }

  function renderProgress(block) {
    const list = h('div', { class: 'progress-list' })
    for (const item of block.items) {
      const max = item.max ?? 100
      const pct = Math.max(0, Math.min(100, max > 0 ? item.value / max * 100 : 0))
      list.appendChild(h('div', { class: 'progress-item' },
        h('div', { class: 'progress-head' },
          h('span', { class: 'progress-label', text: item.label }),
          h('span', { class: 'progress-value', text: `${fmtNum(item.value)} / ${fmtNum(max)}${item.unit ? ' ' + item.unit : ''}` })),
        h('div', { class: 'progress-track', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(item.value) },
          h('div', { class: 'progress-fill', style: { width: pct.toFixed(1) + '%' } })),
        item.note ? h('div', { class: 'progress-note', text: item.note }) : null))
    }
    return list
  }

  function renderChecklist(block) {
    const list = h('ul', { class: 'checklist' })
    for (const item of block.items) {
      list.appendChild(h('li', { class: 'checklist-item' + (item.done ? ' is-done' : '') },
        h('span', { class: 'check-box', 'aria-hidden': 'true', text: item.done ? '✓' : '' }),
        h('div', { class: 'check-body' },
          h('div', { class: 'check-text', text: item.text }),
          item.note ? h('div', { class: 'check-note', text: item.note }) : null)))
    }
    return list
  }

  function renderMatrix(block) {
    const wrap = h('div', { class: 'matrix' })
    if (block.xLabel || block.yLabel) {
      wrap.appendChild(h('div', { class: 'matrix-axis-note',
        text: [block.yLabel ? `纵向：${block.yLabel}` : '', block.xLabel ? `横向：${block.xLabel}` : ''].filter(Boolean).join(' · ') }))
    }
    wrap.appendChild(h('div', { class: 'matrix-grid' }, block.quadrants.map((cell, index) =>
      h('div', { class: 'matrix-cell' },
        h('div', { class: 'matrix-corner', text: String(index + 1) }),
        h('div', { class: 'matrix-title', text: cell.title }),
        cell.description ? h('div', { class: 'matrix-desc', text: cell.description }) : null,
        cell.items ? h('ul', { class: 'matrix-items' }, cell.items.map(one => h('li', { text: one }))) : null))))
    return wrap
  }

  function renderTree(root) {
    function node(item) {
      const li = h('li', { class: 'tree-item' })
      const head = h('div', { class: 'tree-head' },
        h('span', { class: 'tree-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'tree-label', text: item.label }),
        item.note ? h('span', { class: 'tree-note', text: item.note }) : null)
      li.appendChild(head)
      if (item.children && item.children.length > 0) {
        li.appendChild(h('ul', { class: 'tree-children' }, item.children.map(node)))
      }
      return li
    }
    return h('div', { class: 'tree' }, h('ul', { class: 'tree-root' }, node(root)))
  }

  function renderLinks(block) {
    return h('div', { class: 'links' }, block.items.map(item => {
      const href = safeLink(item.url)
      const body = h('span', { class: 'link-body' },
        h('span', { class: 'link-label', text: item.label }),
        item.description ? h('span', { class: 'link-desc', text: item.description }) : null)
      return href
        ? h('a', { class: 'link-card', href, target: '_blank', rel: 'noopener noreferrer' }, body, h('span', { class: 'link-arrow', text: '↗' }))
        : h('div', { class: 'link-card' }, body)
    }))
  }

  function toolIcon(kind) {
    const svg = s('svg', {
      class: 'tool-icon-svg', viewBox: '0 0 16 16', width: '13', height: '13', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
    })
    if (kind === 'print') {
      svg.appendChild(s('path', { d: 'M4 5V2.5h8V5' }))
      svg.appendChild(s('rect', { x: 2, y: 5, width: 12, height: 6, rx: 1.4 }))
      svg.appendChild(s('path', { d: 'M4 9.5h8V14H4z' }))
    } else if (kind === 'prev') {
      svg.appendChild(s('path', { d: 'M10 3L5 8l5 5' }))
    } else if (kind === 'next') {
      svg.appendChild(s('path', { d: 'M6 3l5 5-5 5' }))
    } else if (kind === 'expand') {
      svg.appendChild(s('path', { d: 'M6 2H2v4M10 2h4v4M6 14H2v-4M10 14h4v-4' }))
    } else if (kind === 'collapse') {
      svg.appendChild(s('path', { d: 'M2 6h4V2M14 6h-4V2M2 10h4v4M14 10h-4v4' }))
    } else {
      svg.appendChild(s('path', { d: 'M8 2v8m0 0L5 7.2M8 10l3-2.8M3 13h10' }))
    }
    return svg
  }

  function showToast(text, tone = '') {
    let el = document.querySelector('.sw-toast')
    if (!el) {
      el = h('div', { class: 'sw-toast', role: 'status', 'aria-live': 'polite' })
      document.body.appendChild(el)
    }
    el.textContent = text
    el.className = 'sw-toast' + (tone ? ' is-' + tone : '')
    el.hidden = false
    if (el._timer) clearTimeout(el._timer)
    el._timer = setTimeout(() => { el.hidden = true }, 3200)
  }

  async function downloadViewExport(payload) {
    try {
      const url = `/api/export?token=${encodeURIComponent(TOKEN)}&session=${encodeURIComponent(SESSION)}&view=${encodeURIComponent(VIEW_NAME)}`
      const response = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload || {}),
      })
      let data = {}
      try { data = await response.json() } catch {}
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
      const blob = new Blob([data.content], { type: data.mime })
      const href = URL.createObjectURL(blob)
      const link = h('a', { href, download: data.filename, style: { display: 'none' } })
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(href), 1500)
      showToast('已导出 ' + data.filename)
    } catch (error) {
      showToast('导出失败：' + String(error && error.message ? error.message : error), 'error')
    }
  }

  function setDeckPosition(index, next) {
    deckPos.set(index, next)
    if (ui.view) renderView(ui.view, { keepScroll: true })
  }

  function toggleDeckFullscreen(index) {
    if (deckFullscreen.has(index)) deckFullscreen.delete(index)
    else deckFullscreen.add(index)
    if (ui.view) renderView(ui.view, { keepScroll: true })
  }

  function renderSlides(block, index) {
    const count = block.slides.length
    let cur = deckPos.has(index) ? Number(deckPos.get(index)) : 0
    if (!Number.isInteger(cur) || cur < 0 || cur >= count) cur = 0
    const slide = block.slides[cur]
    const fullscreen = deckFullscreen.has(index)
    const go = (next) => { if (next >= 0 && next < count) setDeckPosition(index, next) }
    const top = h('div', { class: 'deck-top' },
      h('div', { class: 'deck-heading' },
        h('span', { class: 'deck-title', text: block.title || '演示' }),
        h('span', { class: 'deck-count', text: `${cur + 1} / ${count}` })),
      h('span', { class: 'deck-spacer' }),
      h('button', { type: 'button', class: 'deck-btn', 'aria-label': '上一页', title: '上一页（←）', disabled: cur === 0, onclick: () => go(cur - 1) }, toolIcon('prev')),
      h('button', { type: 'button', class: 'deck-btn', 'aria-label': '下一页', title: '下一页（→）', disabled: cur === count - 1, onclick: () => go(cur + 1) }, toolIcon('next')),
      h('button', { type: 'button', class: 'deck-btn', 'aria-label': fullscreen ? '退出全屏放映' : '全屏放映', title: fullscreen ? '退出全屏放映（Esc）' : '全屏放映', onclick: () => toggleDeckFullscreen(index) }, toolIcon(fullscreen ? 'collapse' : 'expand')),
    )
    const slideChildren = []
    if (slide.title !== undefined) slideChildren.push(h('h3', { class: 'slide-title', text: slide.title }))
    if (slide.subtitle !== undefined && slide.subtitle !== '') slideChildren.push(h('div', { class: 'slide-subtitle', text: slide.subtitle }))
    if (Array.isArray(slide.blocks) && slide.blocks.length > 0) {
      slideChildren.push(h('div', { class: 'slide-blocks' }, slide.blocks.map((sub, j) => renderBlock(sub, `deck:${index}:${cur}:${j}`, 0, { nested: true }))))
    }
    const stage = h('div', { class: 'deck-stage' }, h('article', { class: 'slide-canvas' }, slideChildren))
    const notes = slide.notes ? h('details', { class: 'deck-notes' }, h('summary', null, '演讲者备注'), h('div', { class: 'deck-notes-text', text: slide.notes })) : null
    const main = h('div', { class: 'deck-main' }, stage, notes)
    const thumbs = h('div', { class: 'deck-thumbs', role: 'tablist', 'aria-label': '幻灯片列表' },
      block.slides.map((one, i) => h('button', {
        type: 'button', class: 'deck-thumb' + (i === cur ? ' is-active' : ''), role: 'tab', 'aria-selected': i === cur ? 'true' : 'false',
        title: `第 ${i + 1} 页` + (one.title ? '：' + one.title : ''), onclick: () => setDeckPosition(index, i),
      }, h('span', { class: 'deck-thumb-num', text: String(i + 1) }), h('span', { class: 'deck-thumb-title', text: one.title || `第 ${i + 1} 页` }))))
    const root = h('section', { class: 'deck' + (fullscreen ? ' is-fullscreen' : ''), tabindex: '0', role: 'region', 'aria-label': block.title ? `幻灯片：${block.title}` : '幻灯片' }, top, h('div', { class: 'deck-body' }, thumbs, main))
    root.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') { event.preventDefault(); go(cur - 1) }
      else if (event.key === 'ArrowRight') { event.preventDefault(); go(cur + 1) }
      else if (event.key === 'Home') { event.preventDefault(); go(0) }
      else if (event.key === 'End') { event.preventDefault(); go(count - 1) }
      else if (event.key === 'Escape' && fullscreen) { event.preventDefault(); toggleDeckFullscreen(index) }
    })
    return root
  }

  function renderAccordion(block, index) {
    return h('div', { class: 'accordion' }, block.items.map((item, i) => {
      const children = []
      if (item.text !== undefined && item.text !== '') children.push(h('div', { class: 'accordion-text', text: item.text }))
      if (Array.isArray(item.blocks) && item.blocks.length > 0) {
        children.push(h('div', { class: 'accordion-blocks' }, item.blocks.map((sub, j) => renderBlock(sub, `accordion:${index}:${i}:${j}`, 0, { nested: true }))))
      }
      return h('details', { class: 'accordion-item', open: item.open === true },
        h('summary', { class: 'accordion-summary', text: item.title }),
        h('div', { class: 'accordion-body' }, children))
    }))
  }

  function sanitizeMathmlNode(node) {
    if (node.nodeType === 3) return document.createTextNode(node.nodeValue || '')
    if (node.nodeType !== 1) return null
    const tag = String(node.localName || '').toLowerCase()
    if (!MATHML_TAGS.has(tag)) return null
    const element = document.createElementNS(MATHML_NS, tag)
    for (const attr of Array.from(node.attributes || [])) {
      const name = String(attr.name || '').toLowerCase()
      if (MATHML_ATTRS.has(name)) element.setAttribute(name, attr.value)
    }
    for (const child of Array.from(node.childNodes || [])) {
      const clean = sanitizeMathmlNode(child)
      if (clean) element.appendChild(clean)
    }
    return element
  }
  function renderFormula(block) {
    const wrap = h('div', { class: 'formula-block', role: 'group', 'aria-label': block.caption ? '公式：' + block.caption : '公式' })
    let math = null
    if (typeof block.mathml === 'string' && block.mathml.trim() !== '') {
      try {
        const parsed = new DOMParser().parseFromString(block.mathml, 'application/xml')
        const root = parsed && parsed.documentElement
        if (root && root.localName === 'math') {
          const clean = sanitizeMathmlNode(root)
          if (clean && clean.childNodes.length > 0) {
            clean.setAttribute('display', 'block')
            math = clean
          }
        }
      } catch { math = null }
    }
    if (math) {
      math.setAttribute('aria-label', block.text || '公式')
      wrap.appendChild(math)
    } else {
      wrap.appendChild(h('div', { class: 'formula-text', text: block.text || '（公式无法显示）' }))
    }
    if (block.caption) wrap.appendChild(h('div', { class: 'formula-caption', text: block.caption }))
    return wrap
  }

  function renderTabs(block, index) {
    const count = block.tabs.length
    let cur = tabSelected.has(index) ? Number(tabSelected.get(index)) : block.tabs.findIndex(one => one.active === true)
    if (!Number.isInteger(cur) || cur < 0 || cur >= count) cur = 0
    const current = block.tabs[cur]
    const select = (next) => {
      if (next < 0 || next >= count) return
      tabSelected.set(index, next)
      if (ui.view) renderView(ui.view, { keepScroll: true })
    }
    const nav = h('div', { class: 'tabs-nav', role: 'tablist', 'aria-label': '标签页' },
      block.tabs.map((tab, i) => h('button', {
        type: 'button', class: 'tab-btn' + (i === cur ? ' is-active' : ''), role: 'tab', id: `tab-${index}-${i}`,
        'aria-selected': i === cur ? 'true' : 'false', 'aria-controls': `tabpanel-${index}`, tabindex: i === cur ? '0' : '-1',
        onclick: () => select(i),
      }, tab.title)))
    nav.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const next = event.key === 'ArrowLeft' ? (cur - 1 + count) % count
        : event.key === 'ArrowRight' ? (cur + 1) % count
          : event.key === 'Home' ? 0 : count - 1
      select(next)
      setTimeout(() => { try { document.getElementById(`tab-${index}-${next}`)?.focus() } catch {} }, 0)
    })
    const panelChildren = []
    if (current.text !== undefined && current.text !== '') panelChildren.push(h('div', { class: 'tab-text', text: current.text }))
    if (Array.isArray(current.blocks) && current.blocks.length > 0) {
      panelChildren.push(h('div', { class: 'tab-blocks' }, current.blocks.map((sub, j) => renderBlock(sub, `tabs:${index}:${cur}:${j}`, 0, { nested: true }))))
    }
    const panel = h('div', { class: 'tab-panel', role: 'tabpanel', id: `tabpanel-${index}`, 'aria-labelledby': `tab-${index}-${cur}` },
      panelChildren.length ? panelChildren : h('div', { class: 'tab-empty', text: '（这个标签页暂无内容）' }))
    return h('section', { class: 'tabs' }, nav, panel)
  }

  function renderGallery(block) {
    const style = block.columns ? { gridTemplateColumns: `repeat(${block.columns}, minmax(0, 1fr))` } : undefined
    return h('figure', { class: 'gallery' },
      h('div', { class: 'gallery-grid', style },
        block.items.map((item, i) => h('div', { class: 'gallery-item' }, renderImageFigure(item, 'is-gallery')))),
      block.caption ? h('figcaption', { class: 'gallery-caption', text: block.caption }) : null)
  }

  function renderCards(block) {
    const style = block.columns ? { gridTemplateColumns: `repeat(${block.columns}, minmax(0, 1fr))` } : undefined
    const grid = h('div', { class: 'cards-grid', style }, block.items.map((item, i) => {
      const card = h('article', { class: 'card' + (item.tone ? ' is-' + item.tone : '') })
      if (item.image) card.appendChild(h('div', { class: 'card-media' }, renderImageFigure(item.image, 'is-card-image')))
      if (item.tag) card.appendChild(h('div', { class: 'card-tag', text: item.tag }))
      if (item.value !== undefined) card.appendChild(h('div', { class: 'card-value', text: item.value }))
      card.appendChild(h('div', { class: 'card-title', text: item.title }))
      if (item.text) card.appendChild(h('div', { class: 'card-text', text: item.text }))
      return card
    }))
    return h('figure', { class: 'cards' },
      grid,
      block.caption ? h('figcaption', { class: 'cards-caption', text: block.caption }) : null)
  }

  function formatTimestamp(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    const pad = (n) => String(n).padStart(2, '0')
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
  }

  let activeDrawer = null
  function closeDrawer() {
    if (!activeDrawer) return
    activeDrawer.layer.remove()
    activeDrawer = null
  }
  function openDrawer({ title, side = 'right', content }) {
    closeDrawer()
    const layer = h('div', { class: 'drawer-layer' })
    const backdrop = h('div', { class: 'drawer-backdrop', onclick: closeDrawer })
    const panel = h('div', { class: 'drawer-panel drawer-side-' + side, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '抽屉' })
    const header = h('div', { class: 'drawer-header' })
    header.appendChild(h('div', { class: 'drawer-title', text: title || '' }))
    header.appendChild(h('button', { type: 'button', class: 'drawer-close', 'aria-label': '关闭抽屉', text: '×', onclick: closeDrawer }))
    const body = h('div', { class: 'drawer-body' })
    if (typeof content === 'function') content(body)
    else if (content) body.appendChild(content)
    panel.appendChild(header)
    panel.appendChild(body)
    layer.appendChild(backdrop)
    layer.appendChild(panel)
    document.body.appendChild(layer)
    activeDrawer = { layer, panel, body, side }
    return { body, close: closeDrawer }
  }
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && activeDrawer) closeDrawer() })

  function renderDrawerBlock(block) {
    const wrap = h('div', { class: 'b-drawer' })
    const button = h('button', { type: 'button', class: 'drawer-trigger', text: block.button || `打开「${block.title}」` })
    const open = () => {
      openDrawer({
        title: block.title,
        side: block.side || 'right',
        content: (body) => {
          const inner = h('div', { class: 'drawer-blocks' })
          ;(block.blocks || []).forEach((sub, i) => {
            const node = renderBlock(sub, i, i)
            if (node) inner.appendChild(node)
          })
          body.appendChild(inner)
        },
      })
    }
    button.addEventListener('click', open)
    wrap.appendChild(button)
    if (block.open) open()
    return wrap
  }

  function countChapterNodes(list) {
    let count = 0
    for (const one of list) {
      count += 1
      if (Array.isArray(one.children)) count += countChapterNodes(one.children)
    }
    return count
  }

  function flattenChapterRows(chapters, total) {
    const rows = []
    const walk = (list, depth, parentEnd) => {
      list.forEach((node, index) => {
        const next = index + 1 < list.length ? list[index + 1].time : parentEnd
        const end = next !== undefined && next !== null && Number.isFinite(next) ? next : null
        rows.push({ node, depth, start: node.time, end })
        if (Array.isArray(node.children) && node.children.length) walk(node.children, depth + 1, end)
      })
    }
    walk(chapters, 0, total)
    return rows
  }

  /** Decide whether this video block should consume the ?focus/?seek hint. */
  function takeVideoFocus(chapters) {
    if (focusConsumed) return null
    const rows = flattenChapterRows(Array.isArray(chapters) ? chapters : [], undefined)
    if (FOCUS_TITLE) {
      const hit = rows.find((row) => String(row.node.title || '').trim() === FOCUS_TITLE)
      if (!hit) return null
      focusConsumed = true
      return { title: FOCUS_TITLE, time: hit.start, matched: true }
    }
    if (FOCUS_SEEK !== null) {
      focusConsumed = true
      return { title: '', time: FOCUS_SEEK, matched: false }
    }
    return null
  }

  function applyVideoFocus(media, focus) {
    if (!media || !focus) return
    const seek = () => { try { media.currentTime = focus.time } catch {} }
    if (media.readyState >= 1) seek()
    else media.addEventListener('loadedmetadata', seek, { once: true })
  }

  function renderChapterDrawerTrigger({ chapters, media, totalNodes, focus = null }) {
    const box = h('div', { class: 'video-drawer-bar' })
    const trigger = h('button', { type: 'button', class: 'drawer-trigger video-chapters-trigger' })
    trigger.appendChild(h('span', { class: 'video-chapters-trigger-label', text: `章节 · ${totalNodes}` }))
    const current = h('span', { class: 'video-chapters-current', text: '' })
    box.appendChild(trigger)
    box.appendChild(current)
    let openEntries = []
    const isFocusRow = (row) => Boolean(focus && focus.matched && row && row.node && String(row.node.title || '').trim() === focus.title)
    const rowsNow = () => {
      const total = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : null
      return flattenChapterRows(chapters, total)
    }
    const findActive = (rows) => {
      const t = Number.isFinite(media.currentTime) ? media.currentTime : 0
      let active = null
      for (const row of rows) if (t + 0.001 >= row.start) active = row
      return active
    }
    const updateCurrent = () => {
      const active = findActive(rowsNow())
      current.textContent = active ? `当前：${active.node.title} · ${formatTimestamp(active.start)}` : ''
      if (openEntries.length) openEntries.forEach((entry) => entry.button.classList.toggle('is-active', active && entry.row.start === active.start && entry.row.node.title === active.node.title))
    }
    trigger.addEventListener('click', () => {
      openDrawer({
        title: '章节',
        side: 'right',
        content: (body) => {
          const list = h('div', { class: 'chapter-drawer-list' })
          openEntries = []
          const rows = rowsNow()
          for (const row of rows) {
            const focusHit = isFocusRow(row)
            const button = h('button', { type: 'button', class: 'chapter-drawer-item' + (row.depth > 0 ? ' is-child' : '') + (focusHit ? ' is-focus' : '') })
            button.style.paddingLeft = (10 + row.depth * 16) + 'px'
            const range = formatTimestamp(row.start) + (row.end !== null && row.end > row.start ? '–' + formatTimestamp(row.end) : '')
            button.appendChild(h('span', { class: 'chapter-drawer-range', text: range }))
            const textWrap = h('span', { class: 'chapter-drawer-text' })
            textWrap.appendChild(h('span', { class: 'chapter-drawer-title', text: row.node.title }))
            if (row.node.note) textWrap.appendChild(h('span', { class: 'chapter-drawer-note', text: row.node.note }))
            button.appendChild(textWrap)
            button.addEventListener('click', () => {
              try { media.currentTime = row.start } catch {}
              updateCurrent()
            })
            openEntries.push({ row, button })
            list.appendChild(button)
          }
          body.appendChild(list)
          const active = findActive(rows)
          openEntries.forEach((entry) => entry.button.classList.toggle('is-active', active && entry.row.start === active.start && entry.row.node.title === active.node.title))
          if (focus && focus.matched) {
            const target = openEntries.find((entry) => isFocusRow(entry.row))
            if (target) setTimeout(() => { try { target.button.scrollIntoView({ block: 'center' }) } catch {} }, 0)
          }
        },
      })
    })
    media.addEventListener('timeupdate', updateCurrent)
    media.addEventListener('loadedmetadata', updateCurrent)
    updateCurrent()
    // A focused chapter opens the drawer so its timepoint note is visible right away.
    if (focus && focus.matched) setTimeout(() => { try { trigger.click() } catch {} }, 0)
    return box
  }

  function renderPlayable(block, kind) {
    const isVideo = kind === 'video'
    const wrap = h('figure', { class: 'media-block ' + kind + '-block' })
    if (block.title) wrap.appendChild(h('div', { class: 'media-title', text: block.title }))
    const props = { class: 'media-player', controls: true, preload: 'metadata', src: imageSrc(block.src) }
    if (isVideo) props.playsinline = true
    if (isVideo && block.poster && block.poster.src) props.poster = imageSrc(block.poster.src)
    const media = h(isVideo ? 'video' : 'audio', props)
    if (isVideo) {
      for (const track of block.tracks || []) {
        const trackProps = { kind: track.kind || 'subtitles', src: track.src }
        if (track.srclang) trackProps.srclang = track.srclang
        if (track.label) trackProps.label = track.label
        if (track.default) trackProps.default = true
        media.appendChild(h('track', trackProps))
      }
    }
    wrap.appendChild(media)
    let videoFocus = null
    if (isVideo && !focusConsumed) videoFocus = takeVideoFocus(block.chapters)
    if (isVideo && Array.isArray(block.chapters) && block.chapters.length) {
      const chapters = block.chapters
      const totalNodes = countChapterNodes(chapters)
      const hasChildren = chapters.some((ch) => Array.isArray(ch.children) && ch.children.length)
      if (hasChildren || totalNodes > 8) {
        wrap.appendChild(renderChapterDrawerTrigger({ chapters, media, totalNodes, focus: videoFocus }))
      } else {
      const lastTime = chapters.reduce((max, chapter) => Math.max(max, chapter.time), 0) || 1
      const timeline = h('div', { class: 'video-timeline', role: 'group', 'aria-label': '视频章节时间轴' })
      const track = h('div', { class: 'video-timeline-track' })
      const fill = h('div', { class: 'video-timeline-fill' })
      track.appendChild(fill)
      const markers = []
      for (const chapter of chapters) {
        const marker = h('button', {
          type: 'button',
          class: 'video-timeline-marker' + (videoFocus && videoFocus.matched && String(chapter.title || '').trim() === videoFocus.title ? ' is-focus' : ''),
          title: `${formatTimestamp(chapter.time)} ${chapter.title}` + (chapter.note ? ' — ' + chapter.note : ''),
          'aria-label': `${formatTimestamp(chapter.time)} ${chapter.title}`,
        })
        marker.addEventListener('click', (event) => {
          event.stopPropagation()
          try { media.currentTime = chapter.time } catch {}
        })
        markers.push({ chapter, marker })
        track.appendChild(marker)
      }
      const label = h('div', { class: 'video-timeline-label', text: '' })
      const totalDuration = () => (Number.isFinite(media.duration) && media.duration > 0 ? media.duration : lastTime)
      const layout = () => {
        const total = totalDuration()
        for (const { chapter, marker } of markers) {
          const pct = Math.max(0, Math.min(100, (chapter.time / total) * 100))
          marker.style.left = pct + '%'
        }
      }
      const updateActive = () => {
        const current = Number.isFinite(media.currentTime) ? media.currentTime : 0
        const total = totalDuration()
        let active = -1
        for (let i = 0; i < markers.length; i += 1) if (current + 0.001 >= markers[i].chapter.time) active = i
        markers.forEach((entry, i) => entry.marker.classList.toggle('is-active', i === active))
        fill.style.width = (total > 0 ? Math.max(0, Math.min(100, (current / total) * 100)) : 0) + '%'
        if (active >= 0) {
          const ch = markers[active].chapter
          label.textContent = `当前：${ch.title} · ${formatTimestamp(ch.time)}`
          label.title = ch.note || ''
        } else {
          label.textContent = '章节：共 ' + chapters.length + ' 个（点时间轴刻度可跳转）'
          label.title = ''
        }
      }
      track.addEventListener('click', (event) => {
        const rect = track.getBoundingClientRect()
        if (!rect.width) return
        const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
        try { media.currentTime = ratio * totalDuration() } catch {}
      })
      media.addEventListener('loadedmetadata', layout)
      media.addEventListener('durationchange', layout)
      media.addEventListener('timeupdate', updateActive)
      layout()
      updateActive()
      timeline.appendChild(track)
      timeline.appendChild(label)
      wrap.appendChild(timeline)
      }
      if (videoFocus) applyVideoFocus(media, videoFocus)
    } else if (videoFocus) {
      applyVideoFocus(media, videoFocus)
    }
    if (block.caption) wrap.appendChild(h('div', { class: 'media-caption', text: block.caption }))
    return wrap
  }

  function renderBlock(block, index, number, options = {}) {
    switch (block.type) {
      case 'heading':
        return h(block.level === 1 ? 'h2' : block.level === 2 ? 'h3' : 'h4', { class: 'block-heading', text: block.text })
      case 'text':
        return h('div', { class: 'b-text', text: block.text })
      case 'note':
        return h('div', { class: `b-note is-${block.tone || 'info'}`, text: block.text })
      case 'divider':
        return h('hr', { class: 'b-divider' })
      case 'image':
        return h('div', { class: 'image-block' }, renderImageFigure(block, 'is-block'))
      case 'slides':
        return renderSlides(block, index)
      case 'accordion':
        return renderAccordion(block, index)
      case 'formula':
        return renderFormula(block)
      case 'tabs':
        return renderTabs(block, index)
      case 'gallery':
        return renderGallery(block)
      case 'cards':
        return renderCards(block)
      case 'drawer':
        return renderDrawerBlock(block)
      case 'audio':
        return renderPlayable(block, 'audio')
      case 'video':
        return renderPlayable(block, 'video')
      case 'stats':
        return h('div', { class: 'stats' }, block.items.map(item => h('div', { class: 'stat' },
          h('div', { class: 'stat-label', text: item.label }),
          h('div', { class: 'stat-value', text: String(item.value) }),
          item.hint ? h('div', { class: 'stat-hint', text: item.hint }) : null)))
      case 'table':
        return renderTable(block, index, options)
      case 'bar':
      case 'line':
      case 'area':
        return renderBarOrLine(block, index)
      case 'pie':
        return renderPie(block, index)
      case 'choice':
      case 'input':
      case 'judge':
      case 'match':
        return renderQuestion(block, number)
      case 'markdown':
        return renderMarkdown(block.text)
      case 'quote':
        return h('blockquote', { class: 'b-quote' },
          h('div', { class: 'b-quote-text', text: block.text }),
          block.source ? h('cite', { class: 'b-quote-source', text: block.source }) : null)
      case 'code':
        return h('figure', { class: 'b-code' },
          block.lang ? h('div', { class: 'b-code-lang', text: block.lang }) : null,
          h('pre', { class: 'b-code-pre' }, h('code', { text: block.text })))
      case 'links':
        return renderLinks(block)
      case 'steps':
        return renderSteps(block)
      case 'timeline':
        return renderTimeline(block)
      case 'matrix':
        return renderMatrix(block)
      case 'tree':
        return renderTree(block.root)
      case 'progress':
        return renderProgress(block)
      case 'checklist':
        return renderChecklist(block)
      default:
        return null
    }
  }

  function refreshAnswerCard() {
    if (!answerCardEl || !answerCardSummaryEl) return
    let answered = 0
    let abstained = 0
    for (const entry of answerCardNodes.values()) {
      const { block, btn, flag, number } = entry
      const isAbstain = draft[block.id] === null
      const isDone = !isAbstain && isAnswered(block)
      if (isAbstain) abstained += 1
      else if (isDone) answered += 1
      const flagged = markedQuestions.has(block.id)
      btn.classList.toggle('is-answered', isDone)
      btn.classList.toggle('is-abstained', isAbstain)
      btn.classList.toggle('is-unanswered', !isDone && !isAbstain)
      btn.classList.toggle('is-flagged', flagged)
      if (flag) {
        flag.classList.toggle('is-active', flagged)
        flag.setAttribute('aria-pressed', flagged ? 'true' : 'false')
      }
      const stateLabel = isAbstain ? '不回答' : isDone ? '已答' : '未答'
      const title = `第 ${number} 题：${stateLabel}${flagged ? '，待回看' : ''}`
      btn.title = title
      btn.setAttribute('aria-label', title)
      if (flag) flag.title = (flagged ? '取消待回看' : '标记待回看') + `：第 ${number} 题`
    }
    answerCardSummaryEl.textContent = `答题卡 · 已答 ${answered} / ${answerCardNodes.size}` + (abstained > 0 ? ` · 不回答 ${abstained}` : '') + (markedQuestions.size > 0 ? ` · 待回看 ${markedQuestions.size}` : '')
  }

  function buildAnswerCard(blocks) {
    answerCardEl = null
    answerCardSummaryEl = null
    answerCardNodes = new Map()
    if (blocks.length < 2) return null
    const details = h('details', { class: 'answer-card', open: blocks.length <= 12 })
    const summary = h('summary', { class: 'answer-card-summary' })
    const grid = h('div', { class: 'answer-card-grid' })
    blocks.forEach((block, index) => {
      const number = index + 1
      const btn = h('button', { type: 'button', class: 'answer-card-btn', text: String(number) })
      const flag = h('button', { type: 'button', class: 'answer-card-flag', text: '⚑', 'aria-label': `标记第 ${number} 题待回看`, 'aria-pressed': 'false' })
      btn.addEventListener('click', () => {
        const target = questionNodes.get(block.id)
        if (!target) return
        target.scrollIntoView({ block: 'center', behavior: 'smooth' })
        target.classList.add('is-jump-highlight')
        setTimeout(() => target.classList.remove('is-jump-highlight'), 1500)
      })
      flag.addEventListener('click', () => {
        if (markedQuestions.has(block.id)) markedQuestions.delete(block.id)
        else markedQuestions.add(block.id)
        refreshAnswerCard()
      })
      grid.appendChild(h('div', { class: 'answer-card-item' }, btn, flag))
      answerCardNodes.set(block.id, { block, btn, flag, number })
    })
    details.appendChild(summary)
    details.appendChild(grid)
    answerCardEl = details
    answerCardSummaryEl = summary
    refreshAnswerCard()
    return details
  }

  function renderView(view, { keepScroll = false } = {}) {
    if (!view) return
    closeImageLightbox()
    const priorScroll = keepScroll ? main.scrollTop : 0
    questionNodes = new Map()
    const viewKey = (view.name || '') + '|' + (view.assessment?.startedAt ?? view.createdAt ?? '')
    if (viewKey !== markedViewKey) {
      markedViewKey = viewKey
      markedQuestions = new Set()
      tableState = new Map()
      chartHidden = new Map()
      pieSelected = new Map()
      deckPos = new Map()
      deckFullscreen = new Set()
      tabSelected = new Map()
    }
    const head = h('header', { class: 'view-head' },
      h('h1', { class: 'view-title', text: view.title || view.name }),
      view.subtitle ? h('p', { class: 'view-subtitle', text: view.subtitle }) : null)
    const toolbar = h('div', { class: 'view-toolbar', role: 'toolbar', 'aria-label': '视图操作' },
      h('button', { type: 'button', class: 'tool-btn', title: '打印当前视图', onclick: () => window.print() },
        toolIcon('print'), h('span', { text: '打印' })),
      h('button', { type: 'button', class: 'tool-btn', title: '下载可打印的 HTML 版本', onclick: () => { void downloadViewExport({ format: 'html' }) } },
        toolIcon('download'), h('span', { text: '导出 HTML' })),
      h('button', { type: 'button', class: 'tool-btn', title: '下载整个视图的 JSON 数据', onclick: () => { void downloadViewExport({ format: 'json' }) } },
        toolIcon('download'), h('span', { text: '导出 JSON' })),
    )
    const blocks = h('div', { class: 'blocks' })
    let number = 0
    view.blocks.forEach((block, index) => {
      if (isInteractive(block)) number += 1
      const node = renderBlock(block, index, number)
      if (node) blocks.appendChild(node)
    })
    const grading = view.submission?.grading
    let summary = null
    if (grading) {
      const pct = grading.maxScore > 0 ? Math.round(grading.score / grading.maxScore * 100) : 0
      const pendingCount = grading.pendingCount ?? grading.items.filter(item => item.pendingReview === true || item.correct === null).length
      const pendingMaxScore = grading.pendingMaxScore ?? grading.items.filter(item => item.pendingReview === true || item.correct === null).reduce((sum, item) => sum + (item.points ?? 1), 0)
      const wrongCount = grading.items.filter(item => item.correct === false).length
      summary = h('section', { class: 'grade-summary' },
        h('div', { class: 'grade-score-box' },
          h('span', { class: 'grade-score', text: String(grading.score) }),
          h('span', { class: 'grade-max', text: `/ ${grading.maxScore}` })),
        h('div', { class: 'grade-summary-body' },
          h('div', { class: 'grade-summary-title', text: pendingCount > 0 ? '已自动判分（部分题待复核）' : '已自动判分' }),
          h('div', { class: 'grade-summary-line', text: grading.totalCount > 0 ? `自动题：答对 ${grading.correctCount} / ${grading.totalCount} 题 · 正确率 ${pct}%` : '暂无自动判分题' }),
          pendingCount > 0 ? h('div', { class: 'grade-summary-line is-warn',
            text: `待复核 ${pendingCount} 道（${pendingMaxScore} 分）· 不计入自动分数，请在题目下方确认` }) : null,
          h('div', { class: 'grade-summary-line' + (wrongCount > 0 ? ' is-warn' : ''),
            text: wrongCount > 0 ? `错题 ${wrongCount} 道 · 每题下方有答案与解析` : (pendingCount > 0 ? '' : '全部答对 🎉') })))
    }
    const answerCard = buildAnswerCard(interactiveBlocks())
    viewEl.replaceChildren(head, toolbar, ...(summary ? [summary] : []), ...(answerCard ? [answerCard] : []), blocks)
    loadingEl.hidden = true
    viewEl.hidden = false
    submitBtn.textContent = view.handoffEnabled ? (view.submission ? '更新答卷' : '放入输入区') : '提交'
    // In input-area handoff mode the main conversation composer (with the
    // auto-filled citation) is the single place for optional extra notes.
    // Keep the window note field only for blocking-wait views.
    if (noteInput) {
      const hideNote = view.handoffEnabled === true
      noteInput.hidden = hideNote
      noteInput.style.display = hideNote ? 'none' : ''
      noteInput.disabled = Boolean(ui.timeExpired || (view.assessment?.deadlineAt && Date.now() >= view.assessment.deadlineAt))
    }
    if (keepScroll) main.scrollTop = priorScroll
    refreshFooter()
  }

  // ---------- footer ----------

  function defaultHint(view) {
    if (ui.awaiting) return { text: '提交后 AI 会继续处理。', cls: '' }
    if (view?.submission?.at) return { text: `上次提交于 ${fmtTime(view.submission.at)}`, cls: '' }
    return { text: '', cls: '' }
  }

  function refreshFooter() {
    const view = ui.view
    const blocks = view ? view.blocks.filter(isInteractive) : []
    if (blocks.length === 0) { footer.hidden = true; return }
    footer.hidden = false
    const answered = blocks.filter(isSettled).length
    refreshAnswerCard()
    const deadlineAt = view?.assessment?.deadlineAt
    const expired = Boolean(deadlineAt && (ui.timeExpired || Date.now() >= deadlineAt))
    if (expired) {
      footerProgress.textContent = `已截止 · 已答 ${answered} / ${blocks.length}` + (view?.submission ? ' · 已结算' : ' · 正在结算…')
      let hint = transientHint && Date.now() < transientHint.until ? transientHint : null
      if (!hint) hint = view?.submission
        ? { text: '已按截止前最后保存的答案交卷，当前为只读回顾。', cls: '' }
        : { text: '时间到，正在按最后保存的答案自动结算；网络异常会自动重试。', cls: '' }
      footerHint.textContent = hint.text
      footerHint.className = 'footer-hint' + (hint.cls ? ' is-' + hint.cls : '')
      submitBtn.textContent = view?.submission ? '已截止' : '重试交卷'
      submitBtn.disabled = submitting || Boolean(view?.submission)
      return
    }
    footerProgress.textContent = `已答 ${answered} / ${blocks.length} · Ctrl+Enter 提交`
    let hint = transientHint && Date.now() < transientHint.until ? transientHint : defaultHint(view)
    if (!hint.text) hint = { text: '', cls: '' }
    footerHint.textContent = hint.text
    footerHint.className = 'footer-hint' + (hint.cls ? ' is-' + hint.cls : '')
    submitBtn.textContent = view.handoffEnabled ? (view.submission ? '更新答卷' : '放入输入区') : '提交'
    submitBtn.disabled = submitting
  }

  function setTransientHint(text, cls, ttl = 6000) {
    transientHint = { text, cls, until: Date.now() + ttl }
    if (transientTimer) clearTimeout(transientTimer)
    transientTimer = setTimeout(() => { transientHint = null; refreshFooter() }, ttl + 50)
    refreshFooter()
  }

  function collectAnswers(blocks) {
    const answers = {}
    for (const block of blocks) {
      if (draft[block.id] === null) {
        answers[block.id] = null
      } else if (block.type === 'choice') {
        answers[block.id] = Array.isArray(draft[block.id]) ? [...draft[block.id]] : []
      } else if (block.type === 'judge') {
        answers[block.id] = typeof draft[block.id] === 'boolean' ? draft[block.id] : null
      } else if (block.type === 'match') {
        const current = draft[block.id] && typeof draft[block.id] === 'object' && !Array.isArray(draft[block.id]) ? draft[block.id] : {}
        const picked = {}
        for (const leftItem of block.left) {
          if (typeof current[leftItem.value] === 'string' && current[leftItem.value] !== '') picked[leftItem.value] = current[leftItem.value]
        }
        answers[block.id] = picked
      } else {
        answers[block.id] = String(draft[block.id] ?? '')
      }
    }
    return answers
  }

  // ---------- draft autosave (closing the window only hides it) ----------

  let draftTimer = null
  let draftSaving = false
  let draftPending = false

  function draftPayload() {
    if (!ui.view) return null
    const answers = collectAnswers(interactiveBlocks())
    const note = noteInput && ui.view?.handoffEnabled !== true ? noteInput.value.slice(0, 1000) : ''
    return JSON.stringify({ session: SESSION, view: VIEW_NAME, answers, note })
  }

  async function saveDraftNow(keepalive = false) {
    if (draftTimer) { clearTimeout(draftTimer); draftTimer = null }
    if (!ui.view || ui.view.submission || submitting) return
    if (draftSaving && !keepalive) { draftPending = true; return }
    const payload = draftPayload()
    if (!payload) return
    if (!keepalive) draftSaving = true
    try {
      await fetch(withToken('/api/draft'), {
        method: 'POST', keepalive,
        headers: { 'content-type': 'application/json' },
        body: payload,
      })
    } catch { /* draft is best-effort; a transient failure must not block answering */ }
    finally {
      if (!keepalive) {
        draftSaving = false
        if (draftPending) { draftPending = false; scheduleDraftSave() }
      }
    }
  }

  function scheduleDraftSave() {
    if (!ui.view || ui.view.submission) return
    if (draftTimer) clearTimeout(draftTimer)
    draftTimer = setTimeout(() => { draftTimer = null; saveDraftNow(false) }, 300)
  }

  async function submit(force = false, auto = false) {
    if (submitting || !ui.view) return
    const deadlinePassed = Boolean(ui.view.assessment?.deadlineAt && Date.now() >= ui.view.assessment.deadlineAt)
    if (deadlinePassed) { force = true; auto = true }
    const blocks = interactiveBlocks()
    if (blocks.length === 0) return
    const missing = blocks.filter(block => block.required && !isSettled(block))
    if (!force && missing.length > 0) {
      for (const block of missing) questionNodes.get(block.id)?.classList.add('is-missing')
      const first = questionNodes.get(missing[0].id)
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      setTransientHint(`还有 ${missing.length} 项必答没有完成。`, 'error', 5000)
      return
    }
    const answers = collectAnswers(blocks)
    const note = noteInput && ui.view?.handoffEnabled !== true ? noteInput.value.trim() : ''
    submitting = true
    refreshFooter()
    try {
      const response = await fetch(withToken('/api/submit'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ session: SESSION, view: VIEW_NAME, answers, ...(note ? { note } : {}), ...(force ? { force: true } : {}), ...(auto ? { auto: true } : {}) }),
      })
      let data = {}
      try { data = await response.json() } catch {}
      if (!response.ok || !data.ok) throw new Error(data.error || `提交失败（HTTP ${response.status}）`)
      ui.view = { ...ui.view, submission: { at: data.at, answers, ...(note ? { note } : {}), ...(data.grading ? { grading: data.grading } : {}) } }
      ui.awaiting = data.awaiting === true
      if (deadlinePassed) { ui.timeExpired = true; ui.expiredHandled = true; expiredRetryAt = 0 }
      renderView(ui.view, { keepScroll: true })
      setTransientHint(deadlinePassed ? '已截止，已按截止前最后保存的答案自动交卷，当前为只读回顾。' : data.handoff ? '答卷已放入会话输入区。需要在会话输入框里补充说明的话，发送后 AI 才会看到。' : data.delivered ? '已提交，AI 已收到，正在继续…' : '已提交。AI 下次查看时可见。', 'ok', 8000)
    } catch (error) {
      if (deadlinePassed) {
        ui.timeExpired = true
        ui.expiredHandled = false
        expiredRetryAt = Date.now() + 2000
        setTransientHint('自动交卷未成功，2 秒后自动重试：' + (error?.message ?? error), 'error', 8000)
      } else setTransientHint('提交失败：' + (error?.message ?? error), 'error', 8000)
    } finally {
      submitting = false
      refreshFooter()
    }
  }

  // ---------- data flow ----------

  function ensureDraft(view) {
    const previous = draft
    const saved = (view.draft && view.draft.answers) || (view.submission && view.submission.answers) || {}
    const next = {}
    for (const block of view.blocks) {
      if (!isInteractive(block)) continue
      let value = previous[block.id]
      if (value === undefined) value = saved[block.id]
      if (value === null) { next[block.id] = null; continue }
      if (block.type === 'choice') {
        const allowed = new Set(block.options.map(option => option.value))
        let arr = Array.isArray(value) ? value.filter(one => allowed.has(one)) : []
        arr = [...new Set(arr)]
        next[block.id] = block.multiple ? arr : arr.slice(0, 1)
      } else if (block.type === 'judge') {
        next[block.id] = typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : undefined
      } else if (block.type === 'match') {
        const allowedRight = new Set(block.right.map(option => option.value))
        const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
        const picked = {}
        for (const leftItem of block.left) {
          const rightValue = source[leftItem.value]
          if (typeof rightValue === 'string' && allowedRight.has(rightValue)) picked[leftItem.value] = rightValue
        }
        next[block.id] = picked
      } else {
        next[block.id] = typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
      }
    }
    draft = next
  }

  function onState(data) {
    if (data.theme) applyTheme(data.theme)
    const view = data.view
    if (!view) { gone(); return }
    const first = !ui.view
    const submissionChanged = !first && (
      (view.submission?.at ?? 0) !== (ui.view.submission?.at ?? 0)
      || (view.submission?.reviewedAt ?? 0) !== (ui.view.submission?.reviewedAt ?? 0)
    )
    if (first || view.revision !== ui.revision) {
      ui.view = view
      ui.revision = view.revision
      if ((view.assessment?.deadlineAt ?? 0) !== ui.deadlineAt) {
        ui.deadlineAt = view.assessment?.deadlineAt ?? 0
        ui.expiredHandled = false
        ui.timeExpired = false
        expiredRetryAt = 0
      }
      document.title = `${view.title || view.name} · 会话视窗`
      titlebarText.textContent = view.title || view.name
      if (first && noteInput) noteInput.value = view.draft?.note ?? view.submission?.note ?? ''
      ensureDraft(view)
      renderView(view, { keepScroll: !first })
    } else if (submissionChanged) {
      // Another window (or a direct API caller) submitted this view. Adopt the
      // submitted answers and grading so both windows stay in sync.
      ui.view = view
      if (noteInput) noteInput.value = view.submission?.note ?? view.draft?.note ?? ''
      draft = {}
      ensureDraft(view)
      renderView(view, { keepScroll: true })
    } else {
      ui.view = view
      if (view.submission && !ui.expiredHandled) ui.expiredHandled = true
    }
    const nextAwaiting = data.awaiting === true
    if (nextAwaiting !== ui.awaiting) { ui.awaiting = nextAwaiting; refreshFooter() }
    if (data.theme) refreshBadge()
  }

  function refreshBadge() {
    let text = ''
    let cls = 'titlebar-badge'
    if (ui.offline) { text = '连接中断，正在重试…'; cls += ' is-offline' }
    else if (ui.awaiting) { text = '等待提交'; cls += ' is-waiting' }
    const assessment = ui.view?.assessment
    if (!ui.offline && assessment?.deadlineAt && !ui.view?.submission) {
      const left = Math.max(0, assessment.deadlineAt - Date.now())
      const seconds = Math.ceil(left / 1000)
      const timer = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
      text = (text ? text + ' · ' : '') + '⏱ ' + timer
      if (seconds <= 60) cls += ' is-urgent'
    }
    titlebarBadge.textContent = text
    titlebarBadge.className = cls
  }

  function gone() {
    if (ui.gone) return
    ui.gone = true
    ui.loaded = true
    loadingEl.hidden = false
    loadingEl.className = 'fatal'
    loadingEl.replaceChildren(
      h('strong', { text: '这个视图已关闭' }),
      h('span', { class: 'fatal-detail', text: 'AI 已删除或关闭了这个命名视图，窗口即将关闭。' }),
    )
    loadingEl.hidden = false
    viewEl.hidden = true
    footer.hidden = true
    setTimeout(() => {
      alive = false
      try { window.sessionWindow?.close?.() } catch {}
    }, 400)
  }

  async function loop() {
    if (!alive || polling) return
    if (!TOKEN || !SESSION || !VIEW_NAME) {
      loadingEl.className = 'fatal'
      loadingEl.replaceChildren(
        h('strong', { text: '这个窗口缺少会话参数' }),
        h('span', { class: 'fatal-detail', text: '请回到 DSH 会话，点击视图卡片重新打开。' }))
      return
    }
    polling = true
    let ok = false
    try {
      const response = await fetch(withToken(`/api/state?session=${encodeURIComponent(SESSION)}&view=${encodeURIComponent(VIEW_NAME)}`), { cache: 'no-store' })
      if (response.status === 404) { polling = false; gone(); return }
      const data = await response.json()
      if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`)
      if (!alive) return
      ui.loaded = true
      if (ui.offline) { ui.offline = false }
      onState(data)
      ok = true
    } catch (error) {
      if (!alive) return
      if (ui.loaded) {
        ui.offline = true
      } else {
        loadingText.textContent = '连接会话服务失败，正在重试…'
        loadingText.title = String(error?.message ?? error)
      }
    } finally {
      polling = false
    }
    if (!alive) return
    refreshBadge()
    pollTimer = setTimeout(loop, ok ? 800 : 1500)
  }

  // ---------- start ----------

  function tickDeadline() {
    if (!alive) return
    const assessment = ui.view?.assessment
    if (!assessment?.deadlineAt) return
    refreshBadge()
    if (Date.now() >= assessment.deadlineAt) {
      if (!ui.timeExpired) {
        ui.timeExpired = true
        if (ui.view) renderView(ui.view, { keepScroll: true })
      }
      if (!ui.view?.submission && !ui.expiredHandled && !submitting && Date.now() >= expiredRetryAt) {
        ui.expiredHandled = true
        void submit(true, true)
      }
    }
  }

  const deadlineHandle = setInterval(tickDeadline, 500)
  viewEl.addEventListener('input', scheduleDraftSave)
  viewEl.addEventListener('change', scheduleDraftSave)
  noteInput?.addEventListener('input', scheduleDraftSave)
  submitBtn.addEventListener('click', () => { submit() })
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      submit()
    }
    if (event.key === 'Escape' && deckFullscreen.size > 0 && ui.view) {
      event.preventDefault()
      deckFullscreen.clear()
      renderView(ui.view, { keepScroll: true })
      return
    }
    if (deckFullscreen.size > 0 && ui.view && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target && event.target.tagName)) {
      const index = [...deckFullscreen][0]
      const block = ui.view.blocks[index]
      if (block && block.type === 'slides') {
        const cur = Number.isInteger(deckPos.get(index)) ? deckPos.get(index) : 0
        const count = block.slides.length
        if (event.key === 'ArrowLeft') { event.preventDefault(); setDeckPosition(index, Math.max(0, cur - 1)) }
        else if (event.key === 'ArrowRight') { event.preventDefault(); setDeckPosition(index, Math.min(count - 1, cur + 1)) }
        else if (event.key === 'Home') { event.preventDefault(); setDeckPosition(index, 0) }
        else if (event.key === 'End') { event.preventDefault(); setDeckPosition(index, count - 1) }
      }
    }
  })
  window.addEventListener('pagehide', () => {
    try { if (draftTimer) { clearTimeout(draftTimer); draftTimer = null }; if (ui.view && !ui.view.submission) void saveDraftNow(true) } catch {}
    alive = false; clearInterval(deadlineHandle); if (pollTimer) clearTimeout(pollTimer)
  })
  window.addEventListener('online', () => { ui.offline = false; refreshBadge() })

  loop()
})()
