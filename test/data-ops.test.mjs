import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { queryTable, parseTableFilterInput, normalizeTableFilters, toCSV } from '../web/data-ops.js'
import { buildExport, renderViewHtml, writeExportArtifact } from '../host/view-export.js'
import { MATHML_NS, MATHML_TAGS, MATHML_ATTRS } from '../web/mathml-allowlist.js'

const table = {
  type: 'table', caption: '销售 <明细>',
  columns: [{ key: 'region', label: '区域', type: 'text', align: 'left' }, { key: 'amount', label: '金额,元', type: 'number', align: 'right' }, { key: 'note', label: '备注', type: 'text', align: 'left' }],
  rows: [
    { region: '华东', amount: 30, note: 'alpha' },
    { region: '华南', amount: 20, note: '' },
    { region: '华北', amount: 10, note: '含"引号",逗号' },
    { region: '华东', amount: 5, note: null },
  ],
}

assert.equal(MATHML_NS, 'http://www.w3.org/1998/Math/MathML')
assert.ok(MATHML_TAGS.has('mmultiscripts') && MATHML_TAGS.has('mprescripts') && MATHML_TAGS.has('menclose') && MATHML_TAGS.has('mphantom'))
assert.ok(MATHML_ATTRS.has('notation') && MATHML_ATTRS.has('display') && !MATHML_ATTRS.has('onclick') && !MATHML_ATTRS.has('href'))

// Sorting: numeric asc/desc and text; stable on ties; originals untouched.
assert.deepEqual(queryTable(table, { sort: { key: 'amount', dir: 'asc' } }).rows.map(one => one.amount), [5, 10, 20, 30])
assert.deepEqual(queryTable(table, { sort: { key: 'amount', dir: 'desc' } }).rows.map(one => one.amount), [30, 20, 10, 5])
assert.deepEqual(queryTable(table, { sort: { key: 'region', dir: 'asc' } }).rows.map(one => one.region), [...queryTable(table, { sort: { key: 'region', dir: 'asc' } }).rows.map(one => one.region)].sort((a, b) => a.localeCompare(b, 'zh-CN')))
assert.deepEqual(queryTable(table, { sort: { key: 'region', dir: 'asc' } }).rows.filter(one => one.region === '华东').map(one => one.amount), [30, 5])
assert.equal(table.rows[0].amount, 30)

// Filter operators.
const amounts = (filters) => queryTable(table, { filters }).rows.map(one => one.amount)
assert.deepEqual(amounts([{ key: 'region', op: 'contains', value: '华' }]), [30, 20, 10, 5])
assert.deepEqual(amounts([{ key: 'region', op: 'eq', value: '华东' }]), [30, 5])
assert.deepEqual(amounts([{ key: 'region', op: 'neq', value: '华东' }]), [20, 10])
assert.deepEqual(amounts([{ key: 'amount', op: 'gt', value: 10 }]), [30, 20])
assert.deepEqual(amounts([{ key: 'amount', op: 'gte', value: 10 }]), [30, 20, 10])
assert.deepEqual(amounts([{ key: 'amount', op: 'lt', value: 20 }]), [10, 5])
assert.deepEqual(amounts([{ key: 'amount', op: 'lte', value: 20 }]), [20, 10, 5])
assert.deepEqual(amounts([{ key: 'region', op: 'in', value: '华南,华北' }]), [20, 10])
assert.deepEqual(amounts([{ key: 'region', op: 'in', value: ['华东'] }]), [30, 5])
assert.deepEqual(amounts([{ key: 'note', op: 'empty' }]), [20, 5])
assert.deepEqual(amounts([{ key: 'note', op: 'not_empty' }]), [30, 10])
assert.deepEqual(amounts([{ key: 'region', op: 'contains', value: '华' }, { key: 'amount', op: 'gt', value: '5' }]), [30, 20, 10])

// Paging and metadata.
const page = queryTable(table, { sort: { key: 'amount', dir: 'desc' }, offset: 1, limit: 2 })
assert.deepEqual(page.rows.map(one => one.amount), [20, 10])
assert.equal(page.totalRows, 4); assert.equal(page.matchedRows, 4); assert.equal(page.returned, 2)
assert.throws(() => queryTable(table, { sort: { key: 'nope' } }), /没有列/)
assert.throws(() => queryTable(table, { sort: { key: 'amount', dir: 'sideways' } }), /asc 或 desc/)
assert.throws(() => queryTable(table, { filters: [{ key: 'region', op: 'between', value: 1 }] }), /不支持/)
assert.throws(() => queryTable(table, { limit: 0 }), /正整数/)
assert.throws(() => normalizeTableFilters(table, 'x'), /必须是数组/)

// Compact filter box parser used by the window UI.
assert.deepEqual(parseTableFilterInput(table.columns[0], ' 华北 '), { key: 'region', op: 'contains', value: '华北' })
assert.deepEqual(parseTableFilterInput(table.columns[0], ''), null)
assert.deepEqual(parseTableFilterInput(table.columns[1], '>80'), { key: 'amount', op: 'gt', value: '80' })
assert.deepEqual(parseTableFilterInput(table.columns[1], '<= 12.5'), { key: 'amount', op: 'lte', value: '12.5' })
assert.deepEqual(parseTableFilterInput(table.columns[1], '!=7'), { key: 'amount', op: 'neq', value: '7' })
assert.deepEqual(parseTableFilterInput(table.columns[1], '= 9'), { key: 'amount', op: 'eq', value: '9' })
assert.deepEqual(parseTableFilterInput(table.columns[1], '7'), { key: 'amount', op: 'eq', value: '7' })
assert.deepEqual(parseTableFilterInput(table.columns[1], 'abc'), { key: 'amount', op: 'contains', value: 'abc' })

// CSV: BOM, header labels, quoting, CRLF; filtered rows.
const csv = toCSV(table, queryTable(table, { filters: [{ key: 'region', op: 'eq', value: '华北' }] }).rows)
assert.equal(csv.charCodeAt(0), 0xFEFF)
assert.ok(csv.includes('区域,"金额,元",备注'))
assert.ok(csv.includes('华北,10,"含""引号"",逗号"'))
assert.equal(csv.split('\r\n').length, 3)

// Export artifact builders and file placement.
const view = { name: '月报', title: '月报 <草稿>', subtitle: '测试', revision: 2, createdAt: 1, updatedAt: 2, width: 720, height: 600, blocks: [table], assessment: null, submission: null, records: null }
const csvArtifact = buildExport(view, { format: 'csv', table: 1, filters: [{ key: 'region', op: 'eq', value: '华东' }], sort: { key: 'amount', dir: 'asc' } })
assert.equal(csvArtifact.format, 'csv'); assert.deepEqual(csvArtifact.rows, 2)
assert.ok(csvArtifact.content.includes('华东,5') && csvArtifact.content.includes('华东,30'))
const jsonArtifact = buildExport(view, { format: 'json' })
assert.equal(JSON.parse(jsonArtifact.content).format, 'dsh.session-view-export')
assert.equal(JSON.parse(jsonArtifact.content).view.blocks[0].caption, '销售 <明细>')
const queryArtifact = buildExport(view, { format: 'json', table: 1, filters: [{ key: 'amount', op: 'lt', value: 20 }] })
assert.equal(JSON.parse(queryArtifact.content).matchedRows, 2)
const htmlArtifact = buildExport(view, { format: 'html' })
const html = htmlArtifact.content || renderViewHtml(view)
assert.ok(html.includes('月报 &lt;草稿&gt;') && html.includes('<table>') && html.includes('销售 &lt;明细&gt;'))
assert.equal(html.includes('<草稿>'), false)
const deckHtml = renderViewHtml({ ...view, title: '幻灯片导出', blocks: [
  { type: 'slides', title: '课程', slides: [{ title: '第一页 & <封面>', blocks: [table] }, { title: '第二页', blocks: [{ type: 'text', text: '内容 B' }], notes: '备注 C' }] },
  { type: 'accordion', items: [{ title: '问答', text: '答案 A' }, { title: '展开', open: true, blocks: [{ type: 'text', text: '折叠内容' }] }] },
] })
assert.ok(deckHtml.includes('第一页 &amp; &lt;封面&gt;') && deckHtml.includes('第二页') && deckHtml.includes('备注 C'))
assert.ok(deckHtml.includes('<details><summary>问答</summary>') && deckHtml.includes('<details open><summary>展开</summary>'))
assert.ok(deckHtml.includes('class="slide"'))
const formulaHtml = renderViewHtml({ ...view, title: '公式导出', blocks: [{ type: 'formula', mathml: '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><msup><mi>E</mi><mn>2</mn></msup></math>', text: 'E = mc^2 <能量>', caption: '质能方程' }] })
assert.ok(formulaHtml.includes('<div class="formula formula-math" aria-label="E = mc^2 &lt;能量&gt;">'))
assert.ok(formulaHtml.includes('<math display="block"><msup><mi>E</mi><mn>2</mn></msup></math>') && formulaHtml.includes('质能方程'))
assert.equal(formulaHtml.includes('<script>'), false)
const textFormulaHtml = renderViewHtml({ ...view, title: '文本公式', blocks: [{ type: 'formula', text: 'x^2' }] })
assert.ok(textFormulaHtml.includes('<div class="formula">x^2</div>') && !textFormulaHtml.includes('class="formula formula-math"'))
const entityFormulaHtml = renderViewHtml({ ...view, title: '实体公式', blocks: [{ type: 'formula', mathml: '<math display="block"><mtext>a &lt; b &amp; c</mtext></math>', text: 'a < b & c' }] })
assert.ok(entityFormulaHtml.includes('<mtext>a &lt; b &amp; c</mtext>'))
const advancedFormulaHtml = renderViewHtml({ ...view, title: '进阶公式', blocks: [{ type: 'formula', mathml: '<math display="block"><mrow><mmultiscripts><mrow><mi>X</mi></mrow><mprescripts/><mrow><mi>n</mi></mrow><mrow><mn>2</mn></mrow></mmultiscripts><menclose notation="box"><mrow><mi>a</mi></mrow></menclose><mphantom><mrow><mi>h</mi></mrow></mphantom></mrow></math>', text: 'n2 X + a + hidden' }] })
assert.ok(advancedFormulaHtml.includes('class="formula formula-math"') && advancedFormulaHtml.includes('<mmultiscripts>') && advancedFormulaHtml.includes('<mprescripts />'))
assert.ok(advancedFormulaHtml.includes('<menclose notation="box">') && advancedFormulaHtml.includes('<mphantom>'))
const unsafeFormulaHtml = renderViewHtml({ ...view, title: '危险公式', blocks: [{ type: 'formula', mathml: '<math><mtext>ok</mtext><script>alert(1)</script></math>', text: '回退公式 <x>', caption: '注' }] })
assert.ok(unsafeFormulaHtml.includes('<div class="formula">回退公式 &lt;x&gt;</div>') && unsafeFormulaHtml.includes('注'))
assert.equal(unsafeFormulaHtml.includes('<script'), false)
assert.equal(unsafeFormulaHtml.includes('alert'), false)
const attrFormulaHtml = renderViewHtml({ ...view, title: '属性公式', blocks: [{ type: 'formula', mathml: '<math><mi onclick="x">y</mi></math>', text: '回退2' }] })
assert.ok(attrFormulaHtml.includes('<div class="formula">回退2</div>') && !attrFormulaHtml.includes('onclick'))
const malformedEquationHtml = renderViewHtml({ ...view, title: '不平衡公式', blocks: [{ type: 'formula', mathml: '<math><mfrac><mi>x</mi></math>', text: '不平衡回退' }] })
assert.ok(malformedEquationHtml.includes('<div class="formula">不平衡回退</div>'))
const tabsHtml = renderViewHtml({ ...view, title: '标签导出', blocks: [{ type: 'tabs', tabs: [
  { title: '概览', text: '正文<script>' },
  { title: '明细', blocks: [{ type: 'gallery', items: [{ src: '/media/x.png', alt: '图A', caption: '说明' }], caption: '图集' }] },
] }] })
assert.ok(tabsHtml.includes('tabs-export') && tabsHtml.includes('概览') && tabsHtml.includes('明细'))
assert.ok(tabsHtml.includes('正文&lt;script&gt;') && tabsHtml.includes('[图片：图A]') && tabsHtml.includes('图集'))
assert.equal(tabsHtml.includes('<script>'), false)
const cardsHtml = renderViewHtml({ ...view, title: '卡片导出', blocks: [{ type: 'cards', columns: 2, caption: '卡片集', items: [
  { title: '标题<b>', value: 42, tag: '标签', tone: 'warn', text: '内容<script>', image: { src: '/media/x.png', alt: '图A' } },
  { title: '第二张', text: '说明' },
] }] })
assert.ok(cardsHtml.includes('cards-export') && cardsHtml.includes('卡片集') && cardsHtml.includes('card-export is-warn'))
assert.ok(cardsHtml.includes('标题&lt;b&gt;') && cardsHtml.includes('内容&lt;script&gt;') && cardsHtml.includes('card-value">42'))
assert.ok(cardsHtml.includes('[图片：图A]（请在窗口中查看）'))
assert.equal(cardsHtml.includes('<script>'), false)
const avHtml = renderViewHtml({ ...view, title: '音视频导出', blocks: [
  { type: 'audio', src: '/media/' + 'a'.repeat(64) + '.wav', title: '听力<音频>', caption: '说明 A' },
  { type: 'video', src: '/media/' + 'b'.repeat(64) + '.mp4', title: '演示<视频>', caption: '说明 V' },
] })
assert.ok(avHtml.includes('[音频：听力&lt;音频&gt;]（请在窗口中播放）') && avHtml.includes('说明 A'))
assert.ok(avHtml.includes('[视频：演示&lt;视频&gt;]（请在窗口中播放）') && avHtml.includes('说明 V'))
assert.equal(avHtml.includes('<script>'), false)
assert.throws(() => buildExport(view, { format: 'pdf' }), /csv、json 或 html/)
const noTable = { ...view, blocks: [{ type: 'text', text: 'no table' }] }
assert.throws(() => buildExport(noTable, { format: 'csv' }), /没有表格/)

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-export-test-'))
try {
  const a = writeExportArtifact(csvArtifact, { cwd: tmp })
  assert.ok(a.filePath.startsWith(path.join(tmp, 'exports', 'session-window') + path.sep))
  assert.equal(a.file, ['exports', 'session-window', csvArtifact.filename].join('/'))
  assert.equal(fs.readFileSync(a.filePath, 'utf8'), csvArtifact.content)
  const b = writeExportArtifact(jsonArtifact, { cwd: tmp, pathArg: 'custom/out.json' })
  assert.equal(b.filePath, path.join(tmp, 'custom', 'out.json'))
  assert.equal(b.file, 'custom/out.json')
  const c = writeExportArtifact(htmlArtifact, { pathArg: path.join(tmp, 'print') + path.sep })
  assert.equal(path.basename(c.filePath), htmlArtifact.filename)
  assert.ok(c.filePath.startsWith(path.join(tmp, 'print') + path.sep) && c.filePath.endsWith('.html'))
  fs.mkdirSync(path.join(tmp, 'dir-target'), { recursive: true })
  const d = writeExportArtifact(csvArtifact, { cwd: tmp, pathArg: path.join(tmp, 'dir-target') })
  assert.equal(d.filePath, path.join(tmp, 'dir-target', csvArtifact.filename))
  assert.throws(() => writeExportArtifact(csvArtifact, {}), /没有工作区路径/)
  // Self-contained HTML export: images in /media/<sha256>.<ext> are embedded as data URLs when mediaDir is supplied.
  const mediaDir = path.join(tmp, 'media')
  fs.mkdirSync(mediaDir, { recursive: true })
  const mediaName = 'a'.repeat(64) + '.png'
  const missingName = 'b'.repeat(64) + '.jpg'
  fs.writeFileSync(path.join(mediaDir, mediaName), Buffer.from('fake-png-bytes'))
  const embedView = { ...view, title: '内嵌图片导出', blocks: [
    { type: 'image', src: `/media/${mediaName}`, alt: '图一字<图>', caption: '图注一' },
    { type: 'tabs', tabs: [{ title: '图集', blocks: [{ type: 'gallery', items: [{ src: `/media/${mediaName}`, alt: '画廊图', caption: '说明' }, { src: `/media/${missingName}`, alt: '缺失图' }] }] }] },
  ] }
  const embedHtml = renderViewHtml(embedView, { mediaDir })
  const dataUrl = 'data:image/png;base64,' + Buffer.from('fake-png-bytes').toString('base64')
  assert.ok(embedHtml.includes(dataUrl) && embedHtml.includes('alt="图一字&lt;图&gt;"'))
  assert.ok(embedHtml.includes('[图片：缺失图]（请在窗口中查看）'))
  assert.ok(embedHtml.includes('<figcaption>图注一</figcaption>'))
  const noEmbed = renderViewHtml(embedView)
  assert.ok(noEmbed.includes('[图片：图一字&lt;图&gt;]') && !noEmbed.includes('data:image'))
  assert.equal(renderViewHtml(embedView, { mediaDir, embedImages: false }).includes('data:image'), false)
  assert.equal(renderViewHtml(embedView, { mediaDir, maxImageBytes: 4 }).includes('data:image'), false)
  assert.equal(renderViewHtml({ ...view, title: 'bad', blocks: [{ type: 'image', src: '/media/../../secret.png', alt: 'bad' }] }, { mediaDir }).includes('data:image'), false)
  assert.ok(buildExport(embedView, { format: 'html', mediaDir }).content.includes(dataUrl))
  // Self-contained HTML export also embeds audio/video (with independent limits).
  const wavName = 'c'.repeat(64) + '.wav'
  const mp4Name = 'd'.repeat(64) + '.mp4'
  const missingAudioName = 'e'.repeat(64) + '.mp3'
  const wavRaw = Buffer.from('fake-wav-bytes')
  fs.writeFileSync(path.join(mediaDir, wavName), wavRaw)
  fs.writeFileSync(path.join(mediaDir, mp4Name), Buffer.from('fake-mp4-bytes'))
  const avEmbedView = { ...view, title: '内嵌音视频导出', blocks: [
    { type: 'audio', src: `/media/${wavName}`, title: '听力<音频>', caption: '音频说明' },
    { type: 'video', src: `/media/${mp4Name}`, title: '演示视频', caption: '视频说明', poster: { src: `/media/${mediaName}`, alt: '封面' },
      tracks: [{ src: 'data:text/vtt;base64,V0VCVlRUCg', srclang: 'zh', label: '中文', default: true }],
      chapters: [{ time: 5, title: '开头<章节>' }, { time: 12.5, title: '辨证' }],
    },
    { type: 'audio', src: `/media/${missingAudioName}`, title: '缺失音频' },
  ] }
  const avEmbedHtml = renderViewHtml(avEmbedView, { mediaDir })
  assert.ok(avEmbedHtml.includes(`<audio class="export-media" controls preload="metadata" src="data:audio/wav;base64,${wavRaw.toString('base64')}"></audio>`))
  assert.ok(avEmbedHtml.includes('data:video/mp4;base64,' + Buffer.from('fake-mp4-bytes').toString('base64')))
  assert.ok(avEmbedHtml.includes(`poster="${dataUrl}"`) && avEmbedHtml.includes('演示视频'))
  assert.ok(avEmbedHtml.includes('<track kind="subtitles" src="data:text/vtt;base64,V0VCVlRUCg" srclang="zh" label="中文" default>'))
  assert.ok(avEmbedHtml.includes('<span class="export-chapter-time">0:05</span> 开头&lt;章节&gt;'))
  assert.ok(avEmbedHtml.includes('<span class="export-chapter-time">0:12</span> 辨证'))
  assert.ok(avEmbedHtml.includes('[音频：缺失音频]（请在窗口中播放）'))
  assert.equal(avEmbedHtml.includes('media-placeholder">[音频：听力'), false)
  assert.ok(renderViewHtml(avEmbedView).includes('<div class="media-placeholder">[音频：听力&lt;音频&gt;]（请在窗口中播放）</div>'))
  assert.equal(renderViewHtml(avEmbedView, { mediaDir, embedMedia: false }).includes('data:audio/'), false)
  assert.equal(renderViewHtml(avEmbedView, { mediaDir, maxMediaBytes: 4 }).includes('data:audio/'), false)
  assert.ok(buildExport(avEmbedView, { format: 'html', mediaDir }).content.includes('data:audio/wav;base64,'))
  console.log('data-ops/export tests passed')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
