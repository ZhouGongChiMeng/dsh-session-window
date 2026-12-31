/** Static schema/description for the `session_view` tool, shared in one place. */
export const ACTIONS = ['show', 'update', 'ask', 'open', 'close', 'list', 'answers', 'history', 'table-query', 'export', 'import']

export const BLOCK_GUIDE = [
  'blocks 是块数组，每块必须有 type。可用块：',
  '- heading{text, level?:1|2|3}；text{text}；markdown{text}（标题/列表/粗体/行内代码/链接）；note{text, tone?}；quote{text, source?}；code{text, lang?}；divider{}；image{src, alt?, caption?}（单独图片块）',
  '- stats{items:[{label, value, hint?}]}；progress{items:[{label,value,max?,unit?,note?}]}；checklist{items:[{text,done?,note?}]}',
  '- table{columns:[{key,label,align?:left|center|right,type?:text|number}], rows:[{key:value}]或数组行, caption?}',
  '- bar|line|area{labels:[...], series:[{name, values:[number,...]}], unit?}',
  '- pie{items:[{label,value}], donut?, unit?}',
  '- slides{title?, subtitle?, slides:[{title?, subtitle?, blocks?:[静态展示块], notes?}]}：演示文稿式分页（1–80 页）；窗口内显示缩略图列表、上一页/下一页、进度与可选演讲者备注，支持全屏放映（桌面窗口内按 ←/→/Home/End 翻页，全屏时 Esc 退出）。每页 blocks 可放除 slides/accordion/tabs 之外的静态展示块（heading/text/markdown/note/quote/code/stats/table/bar/line/area/pie/steps/timeline/matrix/tree/progress/checklist/image/gallery/links/formula 等），不能放 choice/input/judge/match 交互题。',
  '- accordion{items:[{title, text?, blocks?, open?:boolean}]}：可点击展开/收起的折叠面板（1–20 项），适合渐进披露、问答与分层说明；每项 text 与 blocks 至少给一个，blocks 只放静态展示块（同 slides 的限制）。',
  '- tabs{tabs:[{title, text?, blocks?, active?:boolean}]}：标签页切换面板（1–20 个）；每项 text/blocks 至少给一个，blocks 同样只放静态展示块；active:true 指定默认选中的标签（默认第一个）。',
  '- gallery{items:[图片...], columns?:1–6, caption?}：图片画廊（1–24 张，图片可为路径字符串或 {src,alt?,caption?}）；自适应网格，点击图片仍可放大查看；columns 可固定列数；可放在顶层或 slides/accordion/tabs 的静态子块中。',
  '- cards{items:[{title, text?, tag?, value?, tone?, image?}], columns?:1–4, caption?}：卡片网格（1–12 张）；title 必填；value 可数字或字符串；tone 可选 info/good/warn/bad（左侧色条）；image 可为图片路径或 {src,alt?,caption?}（点击可看大图）；columns 固定 1–4 列，否则自适应；caption 可选。',
  '- drawer{title, button?, side?:"right"|"left"|"bottom", open?, blocks:[静态展示块]}：通用抽屉——页面上的按钮点开侧滑面板，里面放任意静态展示块（列表/说明/表格/卡片等，1–60 个）；适合放“章节列表”“补充资料”这类内容，不挤占主画面。',
  '- audio{src, title?, caption?} / video{src, title?, caption?, poster?, tracks?, chapters?}：原生音视频播放器块（HTML5 controls）。src 可传本地音视频文件绝对路径、file URL、data:audio|video/... base64 或已缓存的 /media/...（支持 WAV/MP3/M4A/OGG/MP4/WebM/MOV）；≤80MB 的本地文件会复制进媒体缓存，更大的本地视频走本地流式引用（不复制、支持 Range 拖动）。video 的 poster 可传图片路径/{src,alt?,caption?}。video 可带 tracks:[{src,srclang?,label?,kind?:"subtitles"|"captions",default?}]（WebVTT 字幕；src 可为本地 .vtt/.srt 路径、WebVTT 文本或 data:text/vtt 数据，最多 8 条）与 chapters:[{time:秒,title,note?,children?}]（章节；≤8 个且无子级时渲染为时间轴刻度，章节多或带 children 子节点时自动改用「章节」抽屉按钮，抽屉里列标题+起止时间，点击跳到对应秒；最多 300 个节点、嵌套 ≤3 层）。PPT 导入时内嵌音频/视频会自动提取为这些块。',
  '- formula{mathml?, text?, caption?}：原生公式块；有 mathml 时由 Chromium 原生 MathML 渲染，否则显示 text 回退（两者至少给一个；text 也用作无障碍标签）。导入 Word/PPT 的 OMML 公式会自动转成此块（常见分式、上下标、根式、括号、求和/积分、上下极限、矩阵、方程数组等；极端复杂公式可能退化或失败）。',
  '- steps{items:[{title,description?,state?:todo|doing|done|blocked}]}；timeline{items:[{time,title,description?,state?}]}',
  '- matrix{quadrants:[{title,description?,items?}]（必须 4 项）, xLabel?, yLabel?}；tree{root:{label,note?,children?:[同形]}}；links{items:[{label,url,description?}]}',
  '- choice{id,label,options:[string|{value,label,description?,image?|images?}],multiple?,required?,answer?,explanation?,explanationImages?,points?,chapter?,images?}',
    '- input{id,label,placeholder?,multiline?,required?,maxLength?,answer?,grading?:{mode:"exact"|"variants"|"manual"|"self_assess",rubric?},explanation?,explanationImages?,points?,chapter?,images?}',
  '- judge{id,label,required?,answer?:true|false,explanation?,explanationImages?,points?,chapter?,images?}：判断题，answer true=对、false=错（也接受 "对"/"错"、"正确"/"错误"）；窗口显示「正确 / 错误」两个选项。',
  '- match{id,label,left:[string|{value,label}],right:[string|{value,label}],required?,answer?:{左侧value:右侧value},explanation?,explanationImages?,points?,chapter?,images?}：连线题，左右各 2–20 项且 value 不重复；answer 是左侧一一对应到右侧的映射（可给右侧加多余干扰项）。',
    'choice/input/judge/match 是交互块；id 在视图内唯一（省略自动分配）。answers 以 id 为键：choice 是所选 value 数组，input 是字符串，judge 是布尔值，match 是 {左侧value:右侧value} 对象。给 answer 后会自动判分并记录作答与成绩；explanation 是解析，points 是分值（默认 1），chapter 是章节标签。input 题可用 grading 声明判分方式：exact=严格匹配唯一答案；variants=answer 数组任一可接受写法；manual=待人工复核；self_assess=提交后自评；后两种需至少给 answer（参考答案）或 rubric（评分要点），提交后 correct:null、pendingReview:true、不计入自动分数且不自动判错/不自动进错题本，用户在答卷窗口自行确认答对/答错；不写 grading 时单答案默认 exact，多答案默认 variants。',
  '每个交互题右上角都有「不回答」按钮（所有题型，包括 required 题）：点击后该题以 null 提交，表示空着/弃答，可以照常交卷；有 answer 的题按未作答判错（0 分），问卷/咨询题则记录为跳过。再次点击可取消不回答。',
  '题目图片：交互题可带 images:[{src, alt?, caption?}] 作为题干图（最多8张），choice 的每个选项可用 image 或 images:[{src, alt?, caption?}]（最多4张），题目还可用 explanationImages:[...] 作为交卷/练习自查后显示的解析图。src 传本地图片的绝对路径（例如 knowledge_base get_doc 返回的 assets[].absolutePath）或 data:image/... URL，不支持 http 外链；单张≤10MB，仅支持 PNG/JPEG/WebP/GIF/BMP，创建视图时自动按内容哈希复制进弹窗缓存（/media/...），之后重新打开视图仍可用。alt 是给看不到图的人的文字替代，caption 是图上说明，由 AI 根据实际看到/已知的内容填写，不确定别编造；图片不是判分依据，判分仍看 answer/options value。',
].join('\n')

export const TOOL_DESCRIPTION = [
  '题库、组卷、学习看板、错题本由场景模式插件提供的 study_view 工具负责；本工具只提供通用窗口、展示块、表单/题目与提交读取。',
  '全局「交互式会话」工具：在独立的原生系统窗口里显示一份命名视图：表格、图表、指标卡，或可作答的单选/多选/输入题。任何预设的会话都可以调用；聊天里只留下一个简短卡片，不把大段表格和题目铺进回复。视图以 name 为标签，可重新打开、按名字更新。',
  '使用时机：用户要“看”数据报告、数据表、图表、看板或题目时，优先用 session_view 展示；如果同时还生成 Excel/文档文件，两者并存——文件交付/文档预览不会自动弹会话窗。每个交付物单独调用一次，用不同的 name；同一会话里多个不同 name、不同 window 标签会各自开窗，不会只保留最后一个。',
  'Actions: show=创建或整体替换并打开；update=按名字更新已存在视图（mode:"append" 可追加 blocks；省略 blocks 则只改标题等）；ask=写入视图、打开窗口，默认走「输入区答卷」流程并立即返回 handoff:true（不等提交、不直接返回答案）：用户在窗口点「放入输入区/更新答卷」后，输入区下方出现答卷卡（可点开重看/修改），引用会自动写入输入框（保留已有草稿），用户按会话发送消息后，再用 action:"answers" 读取答案、成绩和补充说明；只有显式 wait:true 才阻塞等待（直接返回 answers/note/grading；用户关窗则立即返回 submitted:false、reason:"window_closed"、resumable:true，草稿保留、输入区有「继续作答」入口）；open=打开已有窗口；close=删除视图并关窗（会取消未完成的等待）；list=列出视图；answers=读取最近一次提交；history=读取该视图自动判分的作答历史与错题记录。',
  'name 必填（除 list、import 外）。show 需要 blocks；update 可只带要改的字段。show 和 ask 会开始一份新内容并清空上一次提交，update 保留提交和成绩记录。window 参数是窗口实例标签：同一视图同一 window 再次 open 会聚焦原窗口；换一个 window 值即可再开一扇（如 "对照窗"）；默认 main。不要为了展示图表而在普通回复里再粘贴同一份数据。',
  '表格/图表交互接口：① action:"table-query" 读取表格的排序/筛选结果（不改视图），name 必填；用 table（第几个表格，从 1 开始，默认 1）或 block（blocks 的 0 基索引）指定表格；sort:{key,dir:"asc"|"desc"}；filters:[{key,op,value}]，op 支持 contains/eq/neq/gt/gte/lt/lte/in/empty/not_empty（多条 AND）；offset/limit 分页。返回 columns、rows、totalRows、matchedRows、returned 等。② action:"export" 把视图导出成文件：format:"csv"（按 sort/filters/offset/limit 导出筛选排序后的表格行）、"json"（整个视图；若指定 table/block 则为该表格查询结果）、"html"（整视图的打印就绪版式；/media 缓存中的图片/image/gallery 会以 data URL 内嵌成可独立打开的 HTML，单张≤10MB、总计≤32MB，超出或找不到则保留文字占位；formula 块有合法 mathml 时按清洗后的原生 MathML 排版导出，否则回退 text；audio/video 的 /media 音视频会以 data URL 内嵌（单文件≤20MB、总计≤64MB，超出/缺失保留文字占位））。path 可选：默认写 <工作区>/exports/session-window/<标题>-<时间>.<ext>；也可给文件/目录路径。返回 file、filePath、bytes。窗口 UI 的排序/筛选/导出/打印与这些接口使用同一套表格语义；view-service 也提供 queryTable(sessionId,name,options) 和 exportView(sessionId,name,options)。',
  '导入 Word/PPT：action:"import"，path 必填（.doc/.docx/.ppt/.pptx 本地文件路径；相对路径相对会话工作区），name 可省略（默认文件名），title 可省略（默认文档标题/首个标题），window/width/height 可传。Word 的标题、段落（粗体/斜体/链接保留为 Markdown）、项目/编号列表、引用、表格、图片与原生图表转成原生块；PPT 变成 slides 块（每页标题/副标题/要点/图片/表格/图表，演讲者备注进 notes；PPT 内嵌音频/视频提取为 audio/video 原生块并进媒体缓存）。老式 .doc/.ppt 会先经 DSH 自带的 LibreOffice（officeKit）预转换成 .docx/.pptx 再导入，不需要 WPS。SmartArt 尽量映射为原生 steps/tree，未能解析的 SmartArt 与公式，PPT 会对相关页、Word 会对整份文档（最多 20 页）用 officeKit 生成原版页面快照图片兜底（标注“原版快照兜底”，fallbackPages 返回页面号）；失败只在 warnings 说明。返回 file/filePath、blocks、kinds、warnings、converted、fallbackPages；文档无内容或转换失败会报错。',
  '视图文件：每次创建时本工具会自动把视图保存为工作区 views/<分类>/ 下的 .dshview.json 文件（分类：quizzes/surveys/dashboards/reports/others；可在设置里指定自定义视图目录），update、交卷、复核、自评都会写回同一文件。返回结果里的 file 是相对路径（若在工作区内），filePath 是绝对路径。想让用户点开或引用时，在正文里用 [标题](filePath) 形式的本地文件链接（或让用户 @ 该文件路径）；点击文件链接会按当前显示设置打开。close 只关闭会话里的视图与窗口，磁盘上的 .dshview.json 文件会保留。',
].join('\n')

export const BLOCKS_SCHEMA = {
  type: 'array',
  description: BLOCK_GUIDE,
  items: { type: 'object', additionalProperties: true, properties: { type: { type: 'string' } }, required: ['type'] },
}

export const PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: {
      type: 'string',
      enum: ACTIONS,
        description: 'show / update / ask / open / close / list / answers / history / table-query / export / import。题库、组卷、学习看板、错题本由场景模式插件的 study_view 提供。',
    },
    name: {
      type: 'string',
      description: '视图名称，也是在会话里引用和复用它的标签，例如「渠道营收」。每个会话内唯一。除 list、import 外必填。',
    },
    title: { type: 'string', description: '窗口与大标题显示的标题；默认用 name。' },
    subtitle: { type: 'string', description: '标题下的一句说明，可选。' },
    blocks: BLOCKS_SCHEMA,
    mode: {
      type: 'string',
      enum: ['replace', 'append'],
      description: '仅 update 使用：替换 blocks（默认）或在末尾追加 blocks。append 时交互块的 id 不能与已有 id 重复。',
    },
    width: { type: 'number', description: '窗口初始宽度（像素，420–1600）；只在创建窗口时生效，默认 720。' },
    height: { type: 'number', description: '窗口初始高度（像素，320–1200）；默认 600。' },
    window: {
      type: 'string',
      description: '窗口实例标签（1–32 字符，默认 main）。同一视图同一个 window 再次打开会聚焦已有窗口；换一个 window 标签即可再开一扇窗口。',
    },
    wait: { type: 'boolean', description: 'ask 默认 false（输入区答卷流程：立即返回 handoff:true，不直接返回答案；用户之后发送引用答卷的消息时用 answers 读取）。只有 wait:true 才阻塞等提交并直接返回 answers/grading。' },
    table: { type: 'number', description: '仅 table-query/export：视图里第几个表格（从 1 开始，默认 1）。与 block 二选一。' },
    block: { type: 'number', description: '仅 table-query/export：表格块的 blocks 索引（0 开始）。与 table 二选一。' },
    sort: { type: 'object', additionalProperties: false, properties: { key: { type: 'string' }, dir: { type: 'string', enum: ['asc', 'desc'] } }, required: ['key'], description: '按列排序：{key,dir}。' },
    filters: {
      type: 'array', description: '表格筛选（AND）：[{key,op,value}]。',
      items: {
        type: 'object', additionalProperties: false, required: ['key', 'op'],
        properties: {
          key: { type: 'string' },
          op: { type: 'string', enum: ['contains', 'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'empty', 'not_empty'] },
          value: { description: '字符串/数字；in 时可传数组或逗号分隔字符串；empty/not_empty 不需要。' },
        },
      },
    },
    offset: { type: 'number', description: 'table-query/export csv：跳过多少行（非负整数，默认 0）。' },
    limit: { type: 'number', description: 'table-query/export csv：最多返回/导出多少行（正整数）。' },
    format: { type: 'string', enum: ['csv', 'json', 'html'], description: '仅 export：csv 表格数据、json 视图/查询快照、html 打印就绪的整视图版本（/media 图片与音视频会内嵌为 data URL：图片单张≤10MB/总≤32MB，音视频单文件≤20MB/总≤64MB）。' },
    path: { type: 'string', description: 'export：可选保存位置（默认 <工作区>/exports/session-window/；可传绝对或相对文件或目录路径）；import：必填，要导入的 .doc/.docx/.ppt/.pptx 文件路径（相对路径相对会话工作区）。' },
  },
}

export const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  required: ['ok'],
  properties: {
    ok: { type: 'boolean' },
    action: { type: 'string' },
    name: { type: 'string' },
    message: { type: 'string' },
    submitted: { type: 'boolean' },
  },
}
