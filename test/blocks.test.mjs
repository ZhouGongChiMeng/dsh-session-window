import assert from 'node:assert/strict'
import { normalizeBlocks, interactiveOf, gradeAnswers, BlockError } from '../host/blocks.js'

// A complete sample covering every block type.
const sample = [
  { type: 'heading', text: '渠道营收', level: 1 },
  { type: 'text', text: '第一段\n第二段' },
  { type: 'note', text: '单位：万元', tone: 'warn' },
  { type: 'divider' },
  { type: 'stats', items: [{ label: '总营收', value: 1234.5, hint: '同比 +12%' }] },
  { type: 'table', columns: [{ key: 'name', label: '渠道' }, { key: 'value', label: '金额', type: 'number' }], rows: [{ name: '华东', value: 12 }, ['华北', 9]], caption: '示例' },
  { type: 'bar', labels: ['一月', '二月'], series: [{ name: '线上', values: [3, 5] }], unit: '万元' },
  { type: 'line', labels: ['一月', '二月'], series: [{ name: '线上', values: [3, 5] }, { name: '线下', values: [2, 4] }] },
  { type: 'pie', items: [{ label: 'A', value: 2 }, { label: 'B', value: 3 }], donut: true },
  { type: 'choice', label: '哪一项正确？', options: ['A', { value: 'B', label: '选项 B', description: '说明' }], required: true },
  { type: 'input', label: '你的名字', required: true, multiline: false, maxLength: 20 },
]

const result = normalizeBlocks(sample)
assert.equal(result.blocks.length, sample.length)
assert.equal(result.blocks[0].level, 1)
assert.equal(result.blocks[4].items[0].value, '1234.5')
assert.deepEqual(result.blocks[5].rows[1], { name: '华北', value: 9 })
assert.deepEqual(result.interactive.map(one => one.id), ['field1', 'field2'])
assert.equal(result.blocks[9].multiple, false)
assert.equal(result.blocks[10].maxLength, 20)

// Explicit ids keep the answers stable.
const explicit = normalizeBlocks([{ type: 'choice', id: 'q1', label: 'Q', options: ['a', 'b'], multiple: true }])
assert.equal(explicit.blocks[0].id, 'q1')
assert.equal(explicit.blocks[0].multiple, true)

// Duplicate interactive ids are rejected.
assert.throws(() => normalizeBlocks([
  { type: 'choice', id: 'q', label: 'Q1', options: ['a', 'b'] },
  { type: 'input', id: 'q', label: 'Q2' },
]), BlockError)

// Chart series length mismatch is rejected.
assert.throws(() => normalizeBlocks([{ type: 'bar', labels: ['a'], series: [{ name: 'S', values: [1, 2] }] }]), BlockError)

// An unknown type is a helpful error, not a crash.
assert.throws(() => normalizeBlocks([{ type: 'html', text: 'x' }]), /不支持/)

// Append-mode merge also flows through the same validator.
const merged = normalizeBlocks([...result.blocks, { type: 'text', text: '追加' }])
assert.equal(merged.interactive.length, 2)

assert.equal(interactiveOf(result.blocks).length, 2)

// Word-like blocks: diagrams, markdown, references and trackers.
const wordLike = normalizeBlocks([
  { type: 'markdown', text: '## 标题\n- 一\n- **二**' },
  { type: 'quote', text: '一句话', source: '某人' },
  { type: 'code', text: 'const x = 1', lang: 'js' },
  { type: 'links', items: [{ label: 'DSH', url: 'https://example.com', description: '官网' }] },
  { type: 'steps', items: [{ title: '准备', state: 'done' }, { title: '执行', state: 'doing', description: '下一步' }] },
  { type: 'timeline', items: [{ time: '9:00', title: '开会' }, { time: '10:30', title: '评审', state: 'doing' }] },
  { type: 'matrix', xLabel: '紧急', yLabel: '重要', quadrants: [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] },
  { type: 'tree', root: { label: '目标', children: [{ label: '子项', children: [{ label: '孙项' }] }] } },
  { type: 'progress', items: [{ label: '完成', value: 3, max: 5, unit: '项' }] },
  { type: 'checklist', items: [{ text: '第一', done: true }, { text: '第二' }] },
  { type: 'area', labels: ['a', 'b'], series: [{ name: 'S', values: [1, 2] }] },
])
assert.equal(wordLike.blocks.length, 11)
assert.equal(wordLike.blocks[4].items[1].state, 'doing')
assert.equal(wordLike.blocks[6].quadrants.length, 4)
assert.throws(() => normalizeBlocks([{ type: 'matrix', quadrants: [{ title: 'A' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'links', items: [{ label: 'x', url: 'javascript:alert(1)' }] }]), BlockError)

// Objective grading: choice sets, accepted input variants, points and unanswered optional items.
const graded = normalizeBlocks([
  { type: 'choice', id: 'q1', label: '1', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], answer: ['b'], points: 5, explanation: 'B 的原因' },
  { type: 'choice', id: 'q2', label: '2', options: ['x', 'y', 'z'], multiple: true, answer: ['x', 'z'], points: 10 },
  { type: 'input', id: 'q3', label: '3', answer: ['辨证论治'], points: 5 },
  { type: 'input', id: 'q4', label: '4', answer: '湿' },
  { type: 'input', id: 'q5', label: '5' },
])
const g = gradeAnswers(graded.blocks, { q1: ['a'], q2: ['z', 'x'], q3: ' 辨证论治 ', q4: '干', q5: '随便写' })
assert.equal(g.maxScore, 21)
assert.equal(g.score, 15)
assert.equal(g.correctCount, 2)
assert.equal(g.totalCount, 4)
assert.equal(g.items.find(one => one.id === 'q2').correct, true)
assert.equal(g.items.find(one => one.id === 'q1').correct, false)
assert.equal(g.items.find(one => one.id === 'q1').explanation, 'B 的原因')
assert.equal(interactiveOf(graded.blocks).find(one => one.id === 'q1').graded, true)
assert.equal(gradeAnswers([{ type: 'text', text: 'x' }], {}), null)

// True/false questions accept booleans or common Chinese spellings.
const judgeOnly = normalizeBlocks([
  { type: 'judge', id: 'j1', label: '地球绕太阳转。', answer: true, points: 5, chapter: '常识' },
  { type: 'judge', id: 'j2', label: '1 + 1 = 3。', answer: '错', points: 5 },
])
assert.equal(judgeOnly.blocks[0].answer, true)
assert.equal(judgeOnly.blocks[1].answer, false)
assert.equal(judgeOnly.interactive.length, 2)
assert.equal(judgeOnly.interactive[0].type, 'judge')

// Matching questions: left value -> right value, with optional right-side distractors.
const matchOnly = normalizeBlocks([
  {
    type: 'match', id: 'm1', label: '把脏腑和功能配对', points: 10, chapter: '藏象',
    left: ['肺', '脾'], right: [{ value: 'r1', label: '主气' }, { value: 'r2', label: '统血' }, { value: 'r3', label: '藏血' }],
    answer: { '肺': 'r1', '脾': 'r2' },
  },
])
assert.deepEqual(matchOnly.blocks[0].left, [{ value: '肺', label: '肺' }, { value: '脾', label: '脾' }])
assert.deepEqual(matchOnly.blocks[0].answer, { '肺': 'r1', '脾': 'r2' })

const newGrading = gradeAnswers([...judgeOnly.blocks, ...matchOnly.blocks], {
  j1: true, j2: true, m1: { '肺': 'r1', '脾': 'r2' },
})
assert.equal(newGrading.maxScore, 20)
assert.equal(newGrading.score, 15)
assert.equal(newGrading.correctCount, 2)
assert.equal(newGrading.totalCount, 3)
assert.equal(newGrading.items.find(one => one.id === 'j2').given, true)
assert.equal(newGrading.items.find(one => one.id === 'j2').correct, false)
assert.equal(newGrading.items.find(one => one.id === 'm1').correct, true)

const wrongNew = gradeAnswers([...judgeOnly.blocks, ...matchOnly.blocks], { j1: null, m1: { '肺': 'r3' } })
assert.equal(wrongNew.score, 0)
assert.throws(() => normalizeBlocks([{ type: 'judge', label: 'x', answer: 'maybe' }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'match', label: 'x', left: ['a', 'b'], right: ['1', '2'], answer: { a: '1' } }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'match', label: 'x', left: ['a', 'b'], right: ['1', '2'], answer: { a: '1', b: '1' } }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'match', label: 'x', left: ['a', 'b'], right: ['1'] }]), BlockError)

// Question-level grading modes: exact, variants, manual and self_assess.
const fuzzy = normalizeBlocks([
  { type: 'input', id: 'f1', label: '严格题', answer: '肺主气', points: 2 },
  { type: 'input', id: 'f2', label: '多答案题', answer: ['血压', '动脉血压'], points: 3, grading: { mode: 'variants' } },
  { type: 'input', id: 'f3', label: '主观题', points: 5, grading: { mode: 'manual', rubric: '答出要点 A、B 即可，表述顺序不限' } },
  { type: 'input', id: 'f4', label: '自评题', answer: '参考答案（非严格匹配）', points: 4, grading: { mode: 'self_assess', rubric: '意思接近即可' } },
])
assert.equal(fuzzy.blocks[0].grading.mode, 'exact')
assert.equal(fuzzy.blocks[1].grading.mode, 'variants')
assert.equal(fuzzy.blocks[2].grading.rubric, '答出要点 A、B 即可，表述顺序不限')
assert.equal(fuzzy.interactive.find(one => one.id === 'f3').graded, true)
assert.equal(fuzzy.interactive.find(one => one.id === 'f3').gradingMode, 'manual')
const fg = gradeAnswers(fuzzy.blocks, { f1: '肺主气', f2: '动脉血压', f3: '我的主观回答', f4: '自评答案' })
assert.equal(fg.score, 5)
assert.equal(fg.maxScore, 5)
assert.equal(fg.correctCount, 2)
assert.equal(fg.totalCount, 2)
assert.equal(fg.pendingCount, 2)
assert.equal(fg.pendingMaxScore, 9)
const f3 = fg.items.find(one => one.id === 'f3')
assert.equal(f3.correct, null)
assert.equal(f3.pendingReview, true)
assert.equal(f3.gradingMode, 'manual')
assert.equal(f3.rubric, '答出要点 A、B 即可，表述顺序不限')
assert.equal(fg.items.find(one => one.id === 'f4').pendingReview, true)
assert.throws(() => normalizeBlocks([{ type: 'input', label: 'x', answer: ['a', 'b'], grading: { mode: 'exact' } }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'input', label: 'x', grading: { mode: 'manual' } }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'choice', label: 'x', options: ['a', 'b'], answer: 'a', grading: { mode: 'manual' } }]), BlockError)

// Optional images: standalone image block, question stem, option images and explanation images.
const withImages = normalizeBlocks([
  { type: 'image', src: 'C:/tmp/figure.png', alt: '示意图', caption: '图 1' },
  {
    type: 'choice', id: 'imgq', label: '看图选择正确项', images: ['C:/tmp/stem.png', { path: 'C:/tmp/stem2.jpg', alt: '补充图', caption: '图 2' }],
    options: [
      { value: 'a', label: '图 A', image: { src: 'C:/tmp/a.png', alt: '选项 A 图' } },
      { value: 'b', label: '图 B', images: ['C:/tmp/b.png'] },
    ],
    answer: 'a', explanation: '解析文字', explanationImages: [{ src: 'C:/tmp/explain.png', caption: '解析图' }],
  },
  { type: 'judge', id: 'imgj', label: '判断', images: ['C:/tmp/j.png'], answer: true },
  { type: 'input', id: 'imgi', label: '填空', images: ['C:/tmp/i.png'], answer: 'x' },
  { type: 'match', id: 'imgm', label: '连线', images: ['C:/tmp/m.png'], left: ['L1', 'L2'], right: ['R1', 'R2'], answer: { L1: 'R1', L2: 'R2' } },
])
assert.deepEqual(withImages.blocks[0], { type: 'image', src: 'C:/tmp/figure.png', alt: '示意图', caption: '图 1' })
assert.equal(withImages.blocks[1].images.length, 2)
assert.equal(withImages.blocks[1].images[1].src, 'C:/tmp/stem2.jpg')
assert.equal(withImages.blocks[1].options[0].images[0].alt, '选项 A 图')
assert.equal(withImages.blocks[1].options[1].images[0].src, 'C:/tmp/b.png')
assert.equal(withImages.blocks[1].explanationImages[0].caption, '解析图')
assert.equal(withImages.blocks[2].images[0].src, 'C:/tmp/j.png')
assert.equal(withImages.blocks[3].images[0].src, 'C:/tmp/i.png')
assert.equal(withImages.blocks[4].images[0].src, 'C:/tmp/m.png')
const imageGrading = gradeAnswers(withImages.blocks, { imgq: ['a'], imgj: true, imgi: 'x', imgm: { L1: 'R1', L2: 'R2' } })
assert.equal(imageGrading.score, 4)
assert.equal(imageGrading.correctCount, 4)
assert.throws(() => normalizeBlocks([{ type: 'image', src: '' }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'image', src: 'x.png', alt: 42 }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'choice', id: 'bad', label: 'x', options: ['a', 'b'], images: [] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'choice', id: 'bad2', label: 'x', options: [{ value: 'a', label: 'A', image: 123 }, 'b'] }]), BlockError)

// Presentation primitives: slides and accordion with static nested blocks only.
const deckView = normalizeBlocks([{
  type: 'slides', title: '课件示例', subtitle: '原生幻灯片',
  slides: [
    { title: '封面', subtitle: '第一页副标题' },
    { title: '数据', blocks: [
      { type: 'table', columns: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B', type: 'number' }], rows: [{ a: 'x', b: 2 }] },
      { type: 'bar', labels: ['一月'], series: [{ name: '销量', values: [3] }] },
      { type: 'image', src: 'C:/tmp/slide-pic.png', caption: '图' },
    ] },
    { notes: '只写演讲者备注也可以' },
  ],
}])
assert.equal(deckView.blocks[0].type, 'slides')
assert.equal(deckView.blocks[0].slides.length, 3)
assert.equal(deckView.blocks[0].slides[0].subtitle, '第一页副标题')
assert.deepEqual(deckView.blocks[0].slides[1].blocks.map(one => one.type), ['table', 'bar', 'image'])
assert.equal(deckView.blocks[0].slides[2].notes, '只写演讲者备注也可以')
const bigDeck = normalizeBlocks([{ type: 'slides', slides: Array.from({ length: 80 }, (_, i) => ({ title: `第${i + 1}页` })) }])
assert.equal(bigDeck.blocks[0].slides.length, 80)
assert.throws(() => normalizeBlocks([{ type: 'slides', slides: Array.from({ length: 81 }, (_, i) => ({ title: `第${i + 1}页` })) }]), BlockError)
const accordionView = normalizeBlocks([{ type: 'accordion', items: [
  { title: '答案', text: '解析文字' },
  { title: '展开的数据', open: true, blocks: [{ type: 'table', columns: [{ key: 'x', label: 'X' }], rows: [{ x: 1 }] }, { type: 'steps', items: [{ title: '第一步' }] }] },
] }])
assert.equal(accordionView.blocks[0].items.length, 2)
assert.equal(accordionView.blocks[0].items[1].open, true)
assert.deepEqual(accordionView.blocks[0].items[1].blocks.map(one => one.type), ['table', 'steps'])
assert.throws(() => normalizeBlocks([{ type: 'slides', slides: [{ title: '题', blocks: [{ type: 'choice', id: 'q1', label: '选择', options: ['a', 'b'] }] }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'slides', slides: [{ blocks: [{ type: 'slides', slides: [{ title: '嵌套' }] }] }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'accordion', items: [{ title: '题', blocks: [{ type: 'judge', id: 'j1', label: '判断' }] }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'accordion', items: [{ title: '空' }] }]), BlockError)
assert.equal(normalizeBlocks([{ type: 'slides', slides: [{ title: 'x', blocks: [] }] }]).blocks[0].slides[0].blocks, undefined)
assert.throws(() => normalizeBlocks([{ type: 'accordion', items: [{ title: 'x', open: 'yes', text: 'a' }] }]), BlockError)
const formulaView = normalizeBlocks([{ type: 'slides', slides: [{ title: '公式页', blocks: [{ type: 'formula', mathml: '<math><mfrac><mn>1</mn><mn>2</mn></mfrac></math>', text: '1/2', caption: '二分之一' }] }] }])
assert.equal(formulaView.blocks[0].slides[0].blocks[0].type, 'formula')
assert.equal(formulaView.blocks[0].slides[0].blocks[0].text, '1/2')
assert.equal(formulaView.blocks[0].slides[0].blocks[0].caption, '二分之一')
assert.deepEqual(normalizeBlocks([{ type: 'formula', text: 'x^2' }]).blocks[0], { type: 'formula', text: 'x^2' })
assert.throws(() => normalizeBlocks([{ type: 'formula', mathml: '', text: '' }]), BlockError)
const tabsView = normalizeBlocks([{ type: 'tabs', tabs: [
  { title: '概览', text: '第一页内容' },
  { title: '明细', active: true, blocks: [
    { type: 'formula', text: 'a+b' },
    { type: 'gallery', items: ['C:/tmp/a.png', { src: 'C:/tmp/b.png', caption: '图 B' }], columns: 2, caption: '图集' },
  ] },
] }])
assert.equal(tabsView.blocks[0].type, 'tabs')
assert.equal(tabsView.blocks[0].tabs.length, 2)
assert.equal(tabsView.blocks[0].tabs[1].active, true)
assert.deepEqual(tabsView.blocks[0].tabs[1].blocks.map(one => one.type), ['formula', 'gallery'])
assert.equal(tabsView.blocks[0].tabs[1].blocks[1].items.length, 2)
assert.equal(tabsView.blocks[0].tabs[1].blocks[1].columns, 2)
assert.throws(() => normalizeBlocks([{ type: 'tabs', tabs: [] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'tabs', tabs: [{ title: '空' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'tabs', tabs: [{ title: 'x', text: 'a', active: 'yes' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'slides', slides: [{ title: 'x', blocks: [{ type: 'tabs', tabs: [{ title: 'a', text: 'b' }] }] }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'gallery', items: [] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'gallery', items: ['C:/tmp/a.png'], columns: 7 }]), BlockError)
assert.deepEqual(normalizeBlocks([{ type: 'gallery', items: ['C:/tmp/a.png'], caption: '单图' }]).blocks[0].items.length, 1)
const cardsView = normalizeBlocks([{ type: 'cards', columns: 2, caption: '概览', items: [
  { title: '指标', value: 42, tag: '本周', tone: 'good', text: '说明', image: 'C:/tmp/a.png' },
  { title: '纯文本' },
] }])
assert.equal(cardsView.blocks[0].type, 'cards')
assert.equal(cardsView.blocks[0].items.length, 2)
assert.equal(cardsView.blocks[0].items[0].value, '42')
assert.equal(cardsView.blocks[0].items[0].tone, 'good')
assert.equal(cardsView.blocks[0].items[0].image.src, 'C:/tmp/a.png')
assert.equal(cardsView.blocks[0].columns, 2)
assert.equal(cardsView.blocks[0].caption, '概览')
assert.throws(() => normalizeBlocks([{ type: 'cards', items: [] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'cards', items: [{ text: '无标题' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'cards', items: [{ title: 'x', tone: 'purple' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'cards', columns: 5, items: [{ title: 'x' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'cards', items: [{ title: 'x', value: NaN }] }]), BlockError)
const avView = normalizeBlocks([
  { type: 'audio', src: 'C:/tmp/a.wav', title: '听力材料', caption: '音频说明' },
  { type: 'video', src: '/media/' + 'a'.repeat(64) + '.mp4', poster: 'C:/tmp/poster.png', caption: '视频说明',
    tracks: [{ src: 'WEBVTT\n\n', srclang: 'zh', label: '中文', default: true }, { src: 'data:text/vtt;base64,X', kind: 'captions' }],
    chapters: [{ time: 12.5, title: '辨证', note: '重点' }, { time: 5, title: '开头' }],
  },
])
assert.equal(avView.blocks[0].type, 'audio')
assert.equal(avView.blocks[0].title, '听力材料')
assert.equal(avView.blocks[1].type, 'video')
assert.equal(avView.blocks[1].poster.src, 'C:/tmp/poster.png')
assert.equal(avView.blocks[1].tracks[0].default, true)
assert.equal(avView.blocks[1].tracks[0].srclang, 'zh')
assert.equal(avView.blocks[1].tracks[1].kind, 'captions')
assert.equal(avView.blocks[1].chapters.length, 2)
assert.equal(avView.blocks[1].chapters[0].title, '开头')
assert.equal(avView.blocks[1].chapters[1].time, 12.5)
assert.equal(avView.blocks[1].chapters[1].note, '重点')
assert.throws(() => normalizeBlocks([{ type: 'audio' }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'video', src: '   ' }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'audio', src: 'a.wav', title: 'x'.repeat(201) }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'video', src: 'a.mp4', tracks: [{ label: 'x' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'video', src: 'a.mp4', chapters: [{ time: -1, title: 'x' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'video', src: 'a.mp4', chapters: [{ time: 1 }] }]), BlockError)

// Nested chapters + generic drawer block.
const nested = normalizeBlocks([
  { type: 'video', src: 'a.mp4', chapters: [
    { time: 30, title: '第二部分', children: [{ time: 40, title: '2.1' }, { time: 35, title: '2.0' }] },
    { time: 0, title: '第一部分' },
  ] },
])
assert.equal(nested.blocks[0].chapters[0].title, '第一部分')
assert.equal(nested.blocks[0].chapters[1].children[0].title, '2.0')
assert.equal(nested.blocks[0].chapters[1].children[1].time, 40)
assert.throws(() => normalizeBlocks([{ type: 'video', src: 'a.mp4', chapters: [{ time: 0, title: 'x', children: [{ time: 1, title: 'y', children: [{ time: 2, title: 'z', children: [{ time: 3, title: 'w' }] }] }] }] }]), BlockError)

const drawerView = normalizeBlocks([{ type: 'drawer', title: '章节', button: '打开章节', side: 'right', blocks: [
  { type: 'heading', text: '章节列表' }, { type: 'text', text: '内容' },
] }])
assert.equal(drawerView.blocks[0].type, 'drawer')
assert.equal(drawerView.blocks[0].title, '章节')
assert.equal(drawerView.blocks[0].blocks.length, 2)
assert.throws(() => normalizeBlocks([{ type: 'drawer', title: 'x' }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'drawer', title: 'x', side: 'top', blocks: [{ type: 'text', text: 'y' }] }]), BlockError)
assert.throws(() => normalizeBlocks([{ type: 'drawer', title: 'x', blocks: [{ type: 'drawer', title: 'y', blocks: [{ type: 'text', text: 'z' }] }] }]), BlockError)

console.log('blocks.test: ok')
