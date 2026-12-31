import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-window-office-import-'))
process.env.DSH_HOME = tmp
const python = process.env.DSH_PYTHON || path.join(os.homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe')
const pythonProbe = spawnSync(python, ['--version'], { encoding: 'utf8' })
assert.equal(pythonProbe.status, 0, 'Python required for this test: ' + python + ' — ' + (pythonProbe.stderr || pythonProbe.stdout || '').trim())
process.env.DSH_PYTHON = python

let handler = null
let tool = null
let officeKit = null
const cleanups = []
const ctx = {
  get(name) { return name === 'officeKit' ? officeKit : undefined },
  effect(fn) { const dispose = fn(); if (typeof dispose === 'function') cleanups.push(dispose) },
  inject(names, callback) {
    if (names.includes('webServer')) callback({ webServer: { register(config) { handler = config.handler; return () => {} } } })
  },
  systemPrompt: { section() {} },
  tools: { register(def) { tool = def } },
}
async function http(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')])
  req.method = 'POST'; req.url = '/session-window-api'; req.headers = { host: '127.0.0.1:1', 'content-type': 'application/json' }
  let status = 0; let payload = ''
  const res = { writeHead(code) { status = code }, end(text) { payload += text } }
  await handler(req, res)
  return { status, body: payload ? JSON.parse(payload) : {} }
}

try {
  // Generate small real Office files with the bundled Python libraries.
  const gen = [
    'import sys, os',
    'from PIL import Image, ImageDraw',
    'from docx import Document',
    'from docx.shared import Inches',
    'from docx.oxml import OxmlElement, parse_xml',
    'from docx.oxml.ns import qn, nsdecls',
    'from docx.opc.constants import RELATIONSHIP_TYPE as RT',
    'from pptx import Presentation',
    'from pptx.util import Inches as PInches',
    'from pptx.chart.data import CategoryChartData',
    'from pptx.enum.chart import XL_CHART_TYPE',
    'out = sys.argv[1]',
    "img = Image.new('RGB', (320, 160), (76, 123, 230))",
    "ImageDraw.Draw(img).rectangle((20, 20, 300, 140), outline=(255, 255, 255), width=4)",
    "pic = os.path.join(out, 'pic.png'); img.save(pic)",
    "doc = Document(); doc.core_properties.title = '导入测试文档'",
    "doc.add_heading('Word 导入测试', level=1)",
    "p = doc.add_paragraph('这是'); r = p.add_run('加粗'); r.bold = True; p.add_run('和'); r = p.add_run('斜体'); r.italic = True; p.add_run('文字。')",
    "doc.add_heading('列表与表格', level=2)",
    "for t in ['第一点内容', '第二点内容']: doc.add_paragraph(t, style='List Bullet')",
    "doc.add_paragraph('子级要点', style='List Bullet 2')",
    "for t in ['第一步', '第二步']: doc.add_paragraph(t, style='List Number')",
    "doc.add_paragraph('这是引用文字', style='Intense Quote')",
    "lp = doc.add_paragraph('链接：'); rid = lp.part.relate_to('https://example.com/lesson', RT.HYPERLINK, is_external=True); link = OxmlElement('w:hyperlink'); link.set(qn('r:id'), rid); lr = OxmlElement('w:r'); lt = OxmlElement('w:t'); lt.text = '示例链接'; lr.append(lt); link.append(lr); lp._p.append(link)",
    "bp = doc.add_paragraph('带文本框的段落'); bp._p.append(parse_xml('<w:r %s><w:txbxContent><w:p><w:r><w:t>文本框里的补充说明</w:t></w:r></w:p></w:txbxContent></w:r>' % nsdecls('w')))",
    "doc.add_picture(pic, width=Inches(3))",
    "table = doc.add_table(rows=1, cols=3); hdr = table.rows[0].cells; hdr[0].text = '姓名'; hdr[1].text = '分数'; hdr[2].text = '备注'",
    "for row in [('张三', '95', '优秀'), ('李四', '82', '良好')]:",
    "    cells = table.add_row().cells; cells[0].text = row[0]; cells[1].text = row[1]; cells[2].text = row[2]",
    "doc.add_picture(pic, width=Inches(1.2))",
    "doc.add_picture(pic, width=Inches(1.0))",
    "sec = doc.sections[0]; sec.header.paragraphs[0].text = '页眉测试文字'; sec.footer.paragraphs[0].text = '页脚测试文字'",
    "doc.save(os.path.join(out, 'sample.docx'))",
    "import zipfile, shutil",
    "src = os.path.join(out, 'sample.docx'); tmpdoc = src + '.tmp'",
    "with zipfile.ZipFile(src) as zin, zipfile.ZipFile(tmpdoc, 'w', zipfile.ZIP_DEFLATED) as zout:",
    "    for item in zin.infolist():",
    "        data = zin.read(item.filename)",
    "        if item.filename == 'word/document.xml':",
    "            xml = data.decode('utf-8')",
    "            extra = '<w:p xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:r><w:t>带脚注和批注的段落</w:t><w:footnoteReference w:id=\"1\"/><w:commentReference w:id=\"0\"/></w:r><m:oMath xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"><m:r><m:t>E=mc^2</m:t></m:r></m:oMath><dgm:relIds xmlns:dgm=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\"/></w:p>'",
    "            xml = xml.replace('</w:body>', extra + '</w:body>')",
    "            data = xml.encode('utf-8')",
    "        zout.writestr(item, data)",
    "    wns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'",
    "    zout.writestr('word/footnotes.xml', '<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:footnotes xmlns:w=\"' + wns + '\"><w:footnote w:id=\"1\"><w:p><w:r><w:t>这是脚注内容</w:t></w:r></w:p></w:footnote></w:footnotes>')",
    "    zout.writestr('word/comments.xml', '<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><w:comments xmlns:w=\"' + wns + '\"><w:comment w:id=\"0\" w:author=\"测试老师\"><w:p><w:r><w:t>这是批注内容</w:t></w:r></w:p></w:comment></w:comments>')",
    "shutil.move(tmpdoc, src)",
    "prs = Presentation(); prs.core_properties.title = '演示导入测试'",
    "s = prs.slides.add_slide(prs.slide_layouts[0]); s.shapes.title.text = '季度汇报'; s.placeholders[1].text = '副标题：原生幻灯片导入'",
    "rt = s.shapes.add_textbox(PInches(0.6), PInches(4.8), PInches(8), PInches(0.8)); tp = rt.text_frame.paragraphs[0]; rb = tp.add_run(); rb.text = 'PPT粗体'; rb.font.bold = True; tp.add_run().text = '与'; ri = tp.add_run(); ri.text = 'PPT斜体'; ri.font.italic = True; rl = tp.add_run(); rl.text = 'PPT链接'; rl.hyperlink.address = 'https://example.com/ppt'",
    "s = prs.slides.add_slide(prs.slide_layouts[1]); s.shapes.title.text = '核心要点'; body = s.placeholders[1].text_frame; body.text = '第一项要点'; body.add_paragraph().text = '第二项要点'; body.add_paragraph().text = '第三项要点'",
    "s.notes_slide.notes_text_frame.text = '演讲者备注：强调第二项。'",
    "s = prs.slides.add_slide(prs.slide_layouts[6]); s.shapes.add_textbox(PInches(0.6), PInches(0.4), PInches(8), PInches(0.8)).text_frame.text = '图表与数据'",
    "cd = CategoryChartData(); cd.categories = ['一月', '二月', '三月']; cd.add_series('线上', (20, 26, 32)); cd.add_series('线下', (12, 14, 16)); s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, PInches(0.6), PInches(1.4), PInches(6), PInches(3.5), cd)",
    "s.shapes.add_picture(pic, PInches(6.8), PInches(1.4), width=PInches(2))",
    "tbl = s.shapes.add_table(3, 3, PInches(0.6), PInches(4.6), PInches(8), PInches(1.4)).table",
    "data = [['项目', '数量', '占比'], ['新客', '120', '40%'], ['复购', '86', '30%']]",
    "for ri in range(3):",
    "    for ci in range(3): tbl.cell(ri, ci).text = data[ri][ci]",
    "prs.save(os.path.join(out, 'sample.pptx'))",
    "gprs = Presentation(); gprs.core_properties.title = 'PowerPoint 演示文稿'; gs = gprs.slides.add_slide(gprs.slide_layouts[6]); gs.shapes.add_textbox(PInches(0.6), PInches(0.4), PInches(8), PInches(0.8)).text_frame.text = '真实首页标题'; gprs.save(os.path.join(out, 'generic-title.pptx'))",
    "pptx = os.path.join(out, 'sample.pptx'); tmpp = pptx + '.tmp'",
    "with zipfile.ZipFile(pptx) as zin, zipfile.ZipFile(tmpp, 'w', zipfile.ZIP_DEFLATED) as zout:",
    "    for item in zin.infolist():",
    "        data = zin.read(item.filename)",
    "        if item.filename == 'ppt/slides/slide3.xml':",
    "            xml = data.decode('utf-8')",
    "            xml = xml.replace('</p:sld>', '<m:oMath xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"><m:r><m:t>x+y=z</m:t></m:r></m:oMath><dgm:relIds xmlns:dgm=\"http://schemas.openxmlformats.org/drawingml/2006/diagram\"/><p:transition spd=\"slow\"><p:fade/></p:transition><p:timing/></p:sld>')",
    "            data = xml.encode('utf-8')",
    "        zout.writestr(item, data)",
    "shutil.move(tmpp, pptx)",
  ].join('\n')
  const genPath = path.join(tmp, 'gen_office.py')
  fs.writeFileSync(genPath, gen, 'utf8')
  const generated = spawnSync(python, ['-X', 'utf8', genPath, tmp], { encoding: 'utf8', timeout: 60000 })
  assert.equal(generated.status, 0, generated.stderr || generated.stdout)
  assert.ok(fs.existsSync(path.join(tmp, 'sample.docx')) && fs.existsSync(path.join(tmp, 'sample.pptx')))
  const smartartFixture = fileURLToPath(new URL('./fixtures/make_smartart.py', import.meta.url))
  const smartGenerated = spawnSync(python, ['-X', 'utf8', smartartFixture, tmp], { encoding: 'utf8', timeout: 60000 })
  assert.equal(smartGenerated.status, 0, smartGenerated.stderr || smartGenerated.stdout)
  assert.ok(fs.existsSync(path.join(tmp, 'smartart.pptx')) && fs.existsSync(path.join(tmp, 'smartart-flat.pptx')) && fs.existsSync(path.join(tmp, 'smartart.docx')))
  const formulaFixture = fileURLToPath(new URL('./fixtures/make_formula_edges.py', import.meta.url))
  const formulaGenerated = spawnSync(python, ['-X', 'utf8', formulaFixture, tmp], { encoding: 'utf8', timeout: 60000 })
  assert.equal(formulaGenerated.status, 0, formulaGenerated.stderr || formulaGenerated.stdout)
  assert.ok(fs.existsSync(path.join(tmp, 'formula-edges.docx')))
  const mediaFixture = fileURLToPath(new URL('./fixtures/make_media.py', import.meta.url))
  const mediaGenerated = spawnSync(python, ['-X', 'utf8', mediaFixture, tmp], { encoding: 'utf8', timeout: 60000 })
  assert.equal(mediaGenerated.status, 0, mediaGenerated.stderr || mediaGenerated.stdout)
  assert.ok(fs.existsSync(path.join(tmp, 'media-av.pptx')))

  const mod = await import('../host.js')
  mod.apply(ctx)
  assert.ok(tool && handler)
  const setSidebar = await http({ action: 'window-prefs-set', prefs: { surface: 'sidebar' } })
  assert.equal(setSidebar.status, 200)
  const exec = { agent: { session: { id: 's-office', cwd: tmp } } }
  const renderCalls = []
  const fakeRenderImages = async (request, signal) => {
    renderCalls.push(request)
    const read = await request.source.read(signal, 64 * 1024 * 1024)
    assert.ok(read.bytes.length > 0)
    const png = new Uint8Array(fs.readFileSync(path.join(tmp, 'pic.png')))
    const pages = Array.isArray(request.pages) ? request.pages : [1]
    return {
      images: pages.map(page => ({ png, width: 320, height: 160, page })),
      pageCount: pages.length, dpi: request.dpi, missingFonts: [], renderer: 'libreoffice',
    }
  }
  officeKit = { renderImages: fakeRenderImages }

  // Word import: relative path, native blocks, file result.
  const docView = await tool.execute({ action: 'import', path: 'sample.docx' }, exec)
  assert.equal(docView.ok, true)
  assert.equal(docView.action, 'import')
  assert.equal(docView.kind, 'docx')
  assert.equal(docView.name, 'sample')
  assert.equal(docView.title, '导入测试文档')
  assert.ok(docView.filePath && fs.existsSync(docView.filePath))
  assert.ok(docView.filePath.startsWith(path.join(tmp, 'views') + path.sep))
  const docViewSaved = JSON.parse(fs.readFileSync(docView.filePath, 'utf8'))
  const types = docViewSaved.blocks.map(one => one.type)
  assert.ok(types.includes('heading') && types.includes('markdown') && types.includes('quote') && types.includes('image') && types.includes('gallery') && types.includes('table') && types.includes('note'))
  const docGallery = docViewSaved.blocks.find(one => one.type === 'gallery')
  assert.equal(docGallery.items.length, 2)
  assert.ok(docGallery.items.every(item => item.src.startsWith('/media/')))
  assert.equal(docGallery.items[0].src, docGallery.items[1].src, 'the same embedded picture is cached and reused')
  const docTable = docViewSaved.blocks.find(one => one.type === 'table')
  assert.deepEqual(docTable.columns.map(one => one.label), ['姓名', '分数', '备注'])
  assert.equal(docTable.columns[1].type, 'number')
  assert.deepEqual(docTable.rows.map(one => one.c1), [95, 82])
  const mdTexts = docViewSaved.blocks.filter(one => one.type === 'markdown').map(one => one.text).join('\n')
  assert.ok(mdTexts.includes('**加粗**') && mdTexts.includes('*斜体*') && mdTexts.includes('- 第一点内容') && mdTexts.includes('1. 第一步'))
  assert.ok(mdTexts.includes('  - 子级要点'), 'nested Word list indentation is preserved')
  assert.ok(mdTexts.includes('[示例链接](https://example.com/lesson)'), 'Word hyperlink is preserved as Markdown')
  const notesText = docViewSaved.blocks.filter(one => one.type === 'note').map(one => one.text).join('\n')
  assert.ok(notesText.includes('文本框里的补充说明'))
  assert.ok(notesText.includes('脚注：这是脚注内容'))
  assert.ok(notesText.includes('批注（测试老师）：这是批注内容'))
  assert.ok(notesText.includes('页眉：页眉测试文字'))
  assert.ok(notesText.includes('页脚：页脚测试文字'))
  const wordFormula = docViewSaved.blocks.find(one => one.type === 'formula')
  assert.ok(wordFormula, 'OMML formula becomes a native formula block')
  assert.equal(wordFormula.text, 'E=mc^2')
  assert.ok(wordFormula.mathml.startsWith('<math ') && wordFormula.mathml.includes('<mtext>E=mc^2</mtext>'))
  assert.ok(docView.warnings.some(one => one.includes('SmartArt')))
  assert.ok(docView.fallbackPages.includes(1))
  const wordFallbackDeck = docViewSaved.blocks[docViewSaved.blocks.length - 1]
  assert.equal(wordFallbackDeck.type, 'slides')
  assert.ok(wordFallbackDeck.title.includes('原版页面快照（SmartArt/图示 兜底）'))
  assert.equal(wordFallbackDeck.slides[0].blocks[0].type, 'image')
  assert.ok(wordFallbackDeck.slides[0].blocks[0].src.startsWith('/media/'))
  assert.ok(docViewSaved.blocks.find(one => one.type === 'image').src.startsWith('/media/'))

  // Table query works on the imported native table (top-level).
  const tableIndex = docViewSaved.blocks.findIndex(one => one.type === 'table')
  const queried = await tool.execute({ action: 'table-query', name: 'sample', block: tableIndex, sort: { key: 'c1', dir: 'desc' }, filters: [{ key: 'c1', op: 'gt', value: 90 }] }, exec)
  assert.deepEqual(queried.rows.map(one => one.c0), ['张三'])

  // PPT import: native slides deck, nested charts/images/tables, speaker notes.
  const pptView = await tool.execute({ action: 'import', name: '导入PPT', path: 'sample.pptx', width: 1000, height: 720 }, exec)
  assert.equal(pptView.ok, true)
  assert.equal(pptView.kind, 'pptx')
  assert.equal(pptView.name, '导入PPT')
  assert.equal(pptView.title, '演示导入测试')
  assert.ok(fs.existsSync(pptView.filePath))
  const pptSaved = JSON.parse(fs.readFileSync(pptView.filePath, 'utf8'))
  assert.equal(pptSaved.blocks.length, 1)
  const deck = pptSaved.blocks[0]
  assert.equal(deck.type, 'slides')
  assert.equal(deck.slides.length, 3)
  assert.equal(deck.slides[0].title, '季度汇报')
  assert.equal(deck.slides[0].subtitle, '副标题：原生幻灯片导入')
  const richBlock = deck.slides[0].blocks.find(one => one.type === 'markdown' && one.text.includes('PPT粗体'))
  assert.ok(richBlock, 'formatted PPT text becomes markdown')
  assert.ok(richBlock.text.includes('**PPT粗体**') && richBlock.text.includes('*PPT斜体*'))
  assert.ok(richBlock.text.includes('[PPT链接](https://example.com/ppt)'))
  assert.equal(deck.slides[1].title, '核心要点')
  assert.equal(deck.slides[1].blocks[0].type, 'markdown')
  assert.ok(deck.slides[1].blocks[0].text.includes('第一项要点') && deck.slides[1].blocks[0].text.includes('第三项要点'))
  assert.equal(deck.slides[1].notes, '演讲者备注：强调第二项。')
  const slide3Types = deck.slides[2].blocks.map(one => one.type)
  assert.ok(slide3Types.includes('bar') && slide3Types.includes('image') && slide3Types.includes('table') && slide3Types.includes('formula'))
  const slideFormula = deck.slides[2].blocks.find(one => one.type === 'formula')
  assert.equal(slideFormula.text, 'x+y=z')
  assert.ok(slideFormula.mathml.includes('<mtext>x+y=z</mtext>'))
  const bar = deck.slides[2].blocks.find(one => one.type === 'bar')
  assert.deepEqual(bar.labels, ['一月', '二月', '三月'])
  assert.deepEqual(bar.series.map(one => one.name), ['线上', '线下'])
  assert.deepEqual(bar.series[0].values, [20, 26, 32])
  const pptTable = deck.slides[2].blocks.find(one => one.type === 'table')
  assert.deepEqual(pptTable.columns.map(one => one.label), ['项目', '数量', '占比'])
  assert.equal(pptTable.columns[1].type, 'number')
  assert.equal(deck.slides[2].blocks.find(one => one.type === 'image').src.startsWith('/media/'), true)
  assert.ok(pptView.warnings.some(one => one.includes('SmartArt')))
  assert.ok(pptView.warnings.some(one => one.includes('切换效果')), 'transition is reported as not preserved')
  assert.ok(pptView.warnings.some(one => one.includes('动画/媒体计时')), 'timing/animation is reported as not preserved')
  assert.ok(pptView.fallbackPages.includes(3))
  const pptFallbackImage = deck.slides[2].blocks[deck.slides[2].blocks.length - 1]
  assert.equal(pptFallbackImage.type, 'image')
  assert.ok(pptFallbackImage.alt.includes('原版页面快照 · 第 3 页'))
  assert.ok(pptFallbackImage.caption.includes('原版快照兜底'))
  assert.equal(pptFallbackImage.src.startsWith('/media/'), true)
  const genericPpt = await tool.execute({ action: 'import', name: '通用标题-PPT', path: 'generic-title.pptx' }, exec)
  assert.equal(genericPpt.ok, true)
  assert.equal(genericPpt.title, '真实首页标题', 'template-default PPT core title falls back to first meaningful slide text')
  const smartartPpt = await tool.execute({ action: 'import', name: 'SmartArt-测试', path: 'smartart.pptx' }, exec)
  assert.equal(smartartPpt.ok, true)
  assert.equal(smartartPpt.title, 'SmartArt 原生测试')
  assert.equal(smartartPpt.kinds, 'slides×1')
  assert.equal(smartartPpt.fallbackPages.length, 0)
  assert.equal(smartartPpt.warnings.some(one => one.includes('SmartArt')), false, 'parsed SmartArt should not trigger fallback warning')
  const smartartSaved = JSON.parse(fs.readFileSync(smartartPpt.filePath, 'utf8'))
  const smartSlides = smartartSaved.blocks[0].slides
  const chain = smartSlides[0].blocks.find(one => one.type === 'steps')
  assert.ok(chain, 'linear SmartArt becomes native steps')
  assert.deepEqual(chain.items.map(one => one.title), ['识别问题', '辨证分析', '施治用药'])
  const branch = smartSlides[1].blocks.find(one => one.type === 'tree')
  assert.ok(branch, 'branched SmartArt becomes native tree')
  assert.equal(branch.root.label, '辨证总纲')
  assert.deepEqual(branch.root.children.map(one => one.label), ['寒证', '热证'])
  assert.deepEqual(branch.root.children[0].children.map(one => one.label), ['温中散寒'])
  assert.deepEqual(branch.root.children[1].children.map(one => one.label), ['清热泻火'])
  // Real Office/WPS basic-process shape: sibling nodes linked to an empty doc point with omitted cxn type + srcOrd.
  const flatPpt = await tool.execute({ action: 'import', name: 'SmartArt-flat-测试', path: 'smartart-flat.pptx' }, exec)
  assert.equal(flatPpt.ok, true)
  assert.equal(flatPpt.title, '第一步', 'template default 空白演示 falls back to the first SmartArt step')
  assert.equal(flatPpt.kinds, 'slides×1')
  assert.equal(flatPpt.fallbackPages.length, 0)
  assert.equal(flatPpt.warnings.some(one => one.includes('SmartArt')), false)
  const flatSaved = JSON.parse(fs.readFileSync(flatPpt.filePath, 'utf8'))
  const flatSteps = flatSaved.blocks[0].slides[0].blocks.find(one => one.type === 'steps')
  assert.ok(flatSteps, 'flat sibling SmartArt becomes native steps, not a synthetic tree')
  assert.deepEqual(flatSteps.items.map(one => one.title), ['第一步', '第二步', '第三步'])
  const smartartDoc = await tool.execute({ action: 'import', name: 'SmartArt-Word-测试', path: 'smartart.docx' }, exec)
  assert.equal(smartartDoc.ok, true)
  assert.equal(smartartDoc.title, 'SmartArt Word 原生测试')
  assert.equal(smartartDoc.fallbackPages.length, 0, 'parsed Word SmartArt should not trigger whole-document page snapshots')
  assert.equal(smartartDoc.warnings.some(one => one.includes('SmartArt')), false)
  const smartartDocSaved = JSON.parse(fs.readFileSync(smartartDoc.filePath, 'utf8'))
  const wordTree = smartartDocSaved.blocks.find(one => one.type === 'tree')
  assert.ok(wordTree, 'branched Word SmartArt becomes native tree')
  assert.equal(wordTree.root.label, 'Word 总纲')
  assert.deepEqual(wordTree.root.children.map(one => one.label), ['分支一', '分支二'])
  assert.deepEqual(wordTree.root.children[0].children.map(one => one.label), ['子项一'])
  assert.ok(smartartDocSaved.blocks.some(one => one.type === 'text' && one.text.includes('含 SmartArt 的段落')))
  const edgesDoc = await tool.execute({ action: 'import', name: '公式边角-测试', path: 'formula-edges.docx' }, exec)
  assert.equal(edgesDoc.ok, true)
  assert.equal(edgesDoc.title, '公式边角测试')
  assert.equal(edgesDoc.fallbackPages.length, 0, 'all edge OMML constructs convert to native formula without fallback')
  assert.equal(edgesDoc.warnings.some(one => one.includes('公式')), false)
  assert.ok(edgesDoc.kinds.includes('formula×1'))
  const edgesSaved = JSON.parse(fs.readFileSync(edgesDoc.filePath, 'utf8'))
  const edgeFormula = edgesSaved.blocks.find(one => one.type === 'formula')
  assert.ok(edgeFormula && edgeFormula.mathml.includes('<mmultiscripts>') && edgeFormula.mathml.includes('<mprescripts/>'))
  assert.ok(edgeFormula.mathml.includes('<menclose notation="box">'))
  assert.ok(edgeFormula.mathml.includes('<mphantom>'))
  assert.ok(edgeFormula.mathml.includes('<mover>') && edgeFormula.mathml.includes('⏞'))
  const mediaPpt = await tool.execute({ action: 'import', name: '音视频-测试', path: 'media-av.pptx' }, exec)
  assert.equal(mediaPpt.ok, true)
  assert.equal(mediaPpt.title, '音视频导入测试')
  assert.equal(mediaPpt.kinds, 'slides×1')
  assert.equal(mediaPpt.fallbackPages.length, 0)
  assert.equal(mediaPpt.warnings.some(one => one.includes('跳过') || one.includes('不支持')), false)
  assert.ok(mediaPpt.warnings.some(one => one.includes('动画/媒体计时')), 'media timing is reported as not preserved')
  const mediaSaved = JSON.parse(fs.readFileSync(mediaPpt.filePath, 'utf8'))
  const mediaBlocks = mediaSaved.blocks[0].slides[0].blocks
  const audioBlock = mediaBlocks.find(one => one.type === 'audio')
  const videoBlock = mediaBlocks.find(one => one.type === 'video')
  assert.ok(audioBlock && audioBlock.src.startsWith('/media/') && audioBlock.src.endsWith('.wav'))
  assert.equal(audioBlock.title, 'tone.wav')
  assert.ok(videoBlock && videoBlock.src.startsWith('/media/') && videoBlock.src.endsWith('.mp4'))
  assert.equal(videoBlock.title, 'clip.mp4')
  assert.ok(fs.existsSync(path.join(tmp, 'session-window', 'media', audioBlock.src.slice('/media/'.length))))
  assert.ok(fs.existsSync(path.join(tmp, 'session-window', 'media', videoBlock.src.slice('/media/'.length))))

  // Legacy .doc/.ppt: host asks the DSH officeKit service to pre-convert, then imports the modern file.
  fs.writeFileSync(path.join(tmp, 'legacy.doc'), 'legacy placeholder bytes')
  fs.writeFileSync(path.join(tmp, 'legacy.ppt'), 'legacy placeholder bytes')
  const convertedDir = path.join(tmp, 'officekit-out')
  fs.mkdirSync(convertedDir, { recursive: true })
  const convertCalls = []
  officeKit = {
    async convertTo(request, signal) {
      convertCalls.push(request)
      const isDoc = request.extension === 'doc'
      assert.equal(request.format, isDoc ? 'docx' : 'pptx')
      assert.equal(request.output.owner, 's-office')
      assert.equal(request.output.name, isDoc ? 'legacy.docx' : 'legacy.pptx')
      const read = await request.source.read(signal, 1024 * 1024)
      assert.ok(read.bytes.length > 0)
      assert.equal(read.version, request.source.version)
      const target = path.join(convertedDir, request.output.name)
      fs.copyFileSync(path.join(tmp, isDoc ? 'sample.docx' : 'sample.pptx'), target)
      return { path: target, bytes: fs.statSync(target).size, missingFonts: [] }
    },
    renderImages: fakeRenderImages,
  }
  const legacyDoc = await tool.execute({ action: 'import', name: '旧格式-Word', path: 'legacy.doc' }, exec)
  assert.equal(legacyDoc.ok, true)
  assert.equal(legacyDoc.kind, 'docx')
  assert.equal(legacyDoc.sourceFormat, 'doc')
  assert.equal(legacyDoc.converted, true)
  assert.equal(legacyDoc.title, '导入测试文档')
  assert.ok(legacyDoc.filePath && fs.existsSync(legacyDoc.filePath))
  const legacyPpt = await tool.execute({ action: 'import', name: '旧格式-PPT', path: 'legacy.ppt' }, exec)
  assert.equal(legacyPpt.ok, true)
  assert.equal(legacyPpt.kind, 'pptx')
  assert.equal(legacyPpt.sourceFormat, 'ppt')
  assert.equal(legacyPpt.converted, true)
  assert.equal(legacyPpt.title, '演示导入测试')
  assert.equal(convertCalls.length, 2)
  assert.equal(convertCalls[0].extension, 'doc')
  assert.equal(convertCalls[0].source.key.includes('legacy.doc'), true)
  assert.equal(convertCalls[1].extension, 'ppt')
  assert.ok(renderCalls.some(one => one.extension === 'pptx' && Array.isArray(one.pages) && one.pages[0] === 3))
  assert.ok(renderCalls.some(one => one.extension === 'doc'))

  // Rejections: missing path, legacy without officeKit, unsupported extension.
  officeKit = null
  fs.writeFileSync(path.join(tmp, 'notes.txt'), 'not an office file')
  await assert.rejects(() => tool.execute({ action: 'import', path: 'nope.docx' }, exec), /找不到/)
  await assert.rejects(() => tool.execute({ action: 'import', path: 'legacy.doc' }, exec), /officeKit|预转换/)
  await assert.rejects(() => tool.execute({ action: 'import', path: 'notes.txt' }, exec), /只支持|不支持/)
  await assert.rejects(() => tool.execute({ action: 'import' }, exec), /需要 path/)
  console.log('host office import tests passed')
} finally {
  for (const dispose of cleanups.reverse()) { try { dispose() } catch {} }
  await new Promise(resolve => setTimeout(resolve, 150))
  fs.rmSync(tmp, { recursive: true, force: true })
}
