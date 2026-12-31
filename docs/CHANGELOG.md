# 历史变更记录（session-window）

> 本文件保存原 README 中的全部版本小节（v0.1 → v0.86，按原文顺序保留）。当前能力与限制以 [STATUS.md](STATUS.md) 为准；安装、用法与 1.0.0 发布说明见 [RELEASE.md](RELEASE.md) 与根目录 README。

---

## 覆盖率与 10 项默认测试（v0.76.0，2026-12-28）
- `npm run coverage`：Node 内置 `--experimental-test-coverage`，当前约 **行 82% / 分支 69% / 函数 81%**（低分段：windows.js 26%、asar.js 24%、host.js 64%、server.js 70%——多为 Electron 窗口宿主与 loopback 分支）。
- 默认测试 9→**10 个文件**：新增 `test/media-store.test.mjs`（图片/音视频 data URL、本地文件、/media 透传、外链/SVG 拒绝、超限、音视频类型错配、video poster、嵌套数组递归）。
- 新增 `update mode:"append"` 集成断言，并**发现并修复一个真实缺陷**：`buildChangedView` 重建视图时丢掉了 `view.file`，导致 `update`（以及同名 `show` 替换）每次都生成新 .dshview.json 文件、旧文件成孤儿。修复为「已有视图复用原 file，仅新视图才 assignViewFile」；view-service 的外部业务视图（owner 非 session-window）仍保持无 file。
- 详见 `docs/STATUS.md` 测试清单与 `deliverables/HANDOFF-20261228-session-window-v0.76.0.md`。

## GitHub CI 上线（v0.77.0，2026-12-28）
- 私有仓库 `ZhouGongChiMeng/dsh-session-window` 建仓并推送 main；`.github/workflows/ci.yml` 在 GitHub Actions（ubuntu）**全绿**：语法/版本门禁、10 个默认测试、真实回归（`--ci`）、两级 DOM e2e。
- 过程中修掉两个“只在 Linux 暴露”的问题（都是把 `fs.existsSync(python)` 改成 `--version` 探活，因为 `python3` 是 PATH 上的命令不是文件路径）：`scripts/check-syntax.mjs`、`test/host-office-import.test.mjs`。这正是“推上干净环境真跑一次”的价值。

## 视频学习组件 · 阶段 A：video 块字幕 + 可点击章节（v0.78.0，2026-12-28）
- **通用层扩展（纯增量、向后兼容，业务规则不下沉）**，给 `video` 块新增两个字段：
  - `tracks: [{ src, srclang?, label?, kind?: 'subtitles'|'captions', default? }]`（最多 8 条）：WebVTT 字幕轨道。`src` 可传本地 `.vtt`/`.srt` 路径、WebVTT 原文（含换行）或 `data:text/vtt;base64,...`；宿主会把本地 `.vtt`/`.srt` 读入并转成 data URL（`.srt` 自动转 `.vtt`，≤512KB）。
  - `chapters: [{ time: 秒, title, note? }]`（最多 200 个，按时间升序）：渲染成视频下方一条可点击时间轴标记，点击把 `video.currentTime` 跳到对应秒。
- 渲染/导出：窗口页 `renderPlayable` 追加 `<track>` 子元素与 `.video-chapters` 按钮条；HTML 导出内嵌 `<track>` + 静态章节列表。CSP 增加 `media-src 'self' data:`（字幕 data URL 需要）。
- 测试：`blocks.test`（tracks/chapters 校验与非法值）、`media-store.test`（本地 .vtt/.srt/内联 WEBVTT → data URL、外链拒绝）、`data-ops.test`（导出含 `<track>` 与章节）、`e2e-smoke`（无头 Edge 断言章节标题/时间/`<track>` 出现）。10 个默认测试 + e2e 全过。
- 说明：**渲染**已自动验证；「点击 marker 后真实跳秒」「多语言字幕显示」尚未用真实可播放视频 + 交互点击逐一点验（seek 是单行赋值，等阶段 B 用真实视频/题库实测）。

## 大视频本地流式引用（v0.79.0，2026-12-29）
- 背景：课程视频常 >80MB，不能复制进媒体缓存。现在 video/audio 的 `src` 若为**本地文件且超过 80MB**，不再复制，而是注册为 `/localfile/<24位hex>` 由 loopback 服务器**流式返回（支持 Range 拖动）**。
- 改动：`host/media-store.js` 的 `materializePlayableSrc` 对大本地文件改调 `onLocalFile(absPath)`；`host.js` 建 `localFileRegistry`（id↔绝对路径）并注入；`host/server.js` 抽 `serveFile()` 并新增 `/localfile/<id>` 路由（Range/206/416，MIME 按扩展名）；`web/window.js` 的 `imageSrc` 对 `/localfile/` 同样加 token。≤80MB 仍走原“复制进缓存”逻辑，向后兼容。
- 测试：`media-store.test`（大文件走引用、小文件仍复制）、`host-view-files`（81MB 稀疏文件 → `/localfile` → Range 206 + content-range + content-type）。10 默认测试全过。
- 首个真实用例：`session_view show` 打开「中医75题视频跳转」视图——274MB、3h06m 的《2012 中医基础知识试卷》逐题讲解视频 + 75 个可点击章节标记（第1题=28:10 … 第75题=152:52），视频流式播放、点章节跳秒。媒体缓存无拷贝（仍 5 文件/1.2MB）。

![会话视窗预览](docs/preview.png)

## 安装

在 DSH Desktop 的 **插件 → 添加插件** 里选择这个目录（本地目录安装）；或者在已开启完全访问的会话中让 DSH 以 `plugin_manager install_bundle` 安装：

```text
<本插件目录>
```

安装后在任意会话里让 AI 使用 `session_view` 工具即可。也可以用触发短语：

> 用「渠道营收」做一个会话视窗，把这张表画成表格和柱状图。

## 功能（v0.46.0 当前形态）

- 平台定位：本插件是全局会话层的通用交互平台，由三层组成——工具能力层、交互式策略层、挂载与接口层；题库、组卷、学习看板、错题本、SM-2 等学习业务全部在 `preset-scene` 的 `study_view`，不在本插件。
- 命名视图：`session_view` 只保留 8 个通用 action：`show` 创建／替换，`update` 更新，`ask` 写入并打开（至少一个交互块），`open` 重开，`close` 关闭，`list` 列出，`answers` 读取提交，`history` 读取该视图自动判分的作答历史与错题记录。
- 多窗口：`window` 标签可让同一视图同时开多扇窗口；不同视图也可以同时存在。新窗口会相对上一扇错开。同标签再打开只聚焦原窗口。
- 内置展示块（21 种）：文字（`heading` `text` `markdown` `note` `quote` `code` `divider` `links`）、指标与进度（`stats` `progress` `checklist`）、数据与图表（`table` `bar` `line` `area` `pie`）、图示（`steps` `timeline` `matrix` `tree`）、交互题型（`choice` `input` `judge` `match`）。
- 通用表单能力：交互块可带 `answer` / `explanation` / `points` / `chapter` / `images`；提交自动判分并显示得分与解析；`history` 读取该视图的作答历史与当前错题记录。判分、提交与作答记录是通用表单运行能力，不依赖任何学习模块。
- 通用评估元数据：内部视图服务接受 `spec.assessment`（`startedAt` 计时起点、`deadlineAt` 截止时间戳、`feedback: 'immediate' | 'deferred'` 是否允许交卷前逐题自查、`selfReview: true` 是否开启提交后自评）。到达截止时间窗口自动交卷并锁定；自评经 `onReview` 回调交给上层插件处理，结果只写回窗口自己的提交记录。其余字段本插件原样透传，不解释。
- 输入区答卷流程：`ask` 默认立即返回 `handoff:true`，不阻塞；用户在窗口点「放入输入区／更新答卷」后，答卷引用自动追加到输入框（保留已有草稿），按会话发送后由 AI 用 `answers` 读取。自动引用对同一次答卷只插一次；草稿自动保存。只有 `wait:true` 才阻塞提交。
- 不回答（空题）：每个交互题右上角都有「不回答」按钮；以 `null` 提交、计入已处理并可正常交卷，有 `answer` 的题按未作答判分。
- 独立窗口：可拖出主窗口的 Electron 窗口，使用 DSH 自己的 Electron 运行时，继承 DSH 主题、字体和明暗模式。
- 聊天里的紧凑卡片：显示视图名、状态和「打开窗口」按钮。
- 交互式策略：设置 → 交互式会话 中管理总开关、全局默认、作用域绑定、策略库与导入导出；优先级为会话 > 场景 > Agent 预设 > 全局默认，任一层可设为 `null` 显式阻断。策略只是系统提示软规则，不是强制注入，不影响工具与场景模式。
- 内部接口：`globalThis[Symbol.for('dsh.interactive-session.view-service')]`（v2：show/update/open/close/get/list/getSubmission/onSubmitted/onClosed/onReview）供同进程插件直接弹窗与收提交；`globalThis[Symbol.for('dsh.interactive-session.platform')]` 提供策略平台 API。
- 视图文件：每次 `show/ask` 创建视图时自动存为工作区 `views/<类别>/<日期>-<标题>-<id>.dshview.json`（类别：quizzes / surveys / dashboards / reports / others；可在设置里填写自定义视图目录，留空用工作区 views/）。`update`、交卷、复核、自评会原子写回同一文件；工具返回 `file`/`filePath`，方便正文链接与 `@` 引用。设置里可切换「窗口显示位置」：弹窗优先（默认，弹不了才落右侧栏）／右侧栏优先（DSH 右侧栏标签 + 内嵌同一视图页）。点 `.dshview.json` 文件链接或右侧栏文件树里的文件会按当前显示模式打开对应视图。
- 表格与图表交互：表格可点表头排序（升序→降序→取消）、每列有筛选框（文本列按包含，数字列可输 `>80`/`<=10`/`!=3` 等，其他按包含），顶部显示「显示 X / Y 行（已筛选）」并可导出筛选排序后的 CSV；柱状图/折线图/面积图可点图例显示/隐藏系列、悬停看十字线和数值提示；饼图/环图可点扇区或图例突出显示。每个视图上方有「打印 / 导出 HTML / 导出 JSON」按钮，表格卡片有「导出 CSV」。同样的能力也开给接口：`session_view action:"table-query" / "export"`，以及内部 view-service v3 的 `queryTable(sessionId, name, options)` / `exportView(sessionId, name, options)`。
- Word/PPT 导入：`session_view action:"import"` 把 `.doc`/`.docx`/`.ppt`/`.pptx` 拆成上面的原生块/原生幻灯片——不复制 Office 外观，而是保留内容、结构与逻辑。Word：标题层级、段落（粗体/斜体/链接以 Markdown 呈现）、项目/编号列表、引用、表格（可排序/筛选/导 CSV）、内嵌图片、原生图表；PPT：原生 `slides` 分页（标题/副标题/要点/图片/表格/图表/演讲者备注）。依赖 DSH 自带 Python（python-docx/python-pptx）与 LibreOffice officeKit（仅老式 `.doc/.ppt` 预转换用），不依赖 WPS。
- 不在本插件：场景定义与切换、题库、组卷、学习看板、错题本、SM-2 复习调度均在 `preset-scene`；场景设置页与会话内场景/错题本视图也由它与通用层协作完成。
## 场景怎么放

核心能力放插件数据层，场景策略放**预设**，写作指导放**按需加载的提示词/Skill**。细节见 [docs/SCENARIOS.md](docs/SCENARIOS.md)。

## 环境与限制

- 仅 Windows 桌面版；当前按 DSH `0.3.0-rc.2` 验证。
- 首次打开窗口会在 `%DSH_HOME%\session-window\runtime\` 准备一份 DSH 自带 Electron 运行时的副本（约 350 MB）。不修改 DSH 安装目录。
- 因为插件 Host 是 Electron 以 Node 模式派生的子进程，窗口宿主必须以 `--no-sandbox` 启动。窗口页没有 Node 权限、使用同源 CSP 和 localhost 随机 token。
- 视图存在 `%DSH_HOME%\session-window\state.json`，不随会话分叉复制。
- 详细的使用说明、块格式和边界见 [docs/DETAIL.md](docs/DETAIL.md)。

## 场景模式预设（v0.14，门控阶段）

- 工作区新增 `preset-scene` 包（`@local/dsh-preset-scene`），以标准预设为底本声明 Agent preset `id:"scene"`、名称「场景模式」；新建会话的模式下拉列表里会多出「场景模式」。
- 场景后端已迁到 preset-scoped 插件 `@local/dsh-preset-scene`（`preset-scene/host.js`，只挂在「场景模式」预设的 plugins 列表里）：场景数据、`/scene-mode-api` 路由、`scene-mode:scene` 系统提示词段、第三方场景注册表 `globalThis[Symbol.for('dsh.session-window.scenes')]` 都由该插件提供。场景状态改存 `%DSH_HOME%/scene-mode/state.json`，首次启动从旧的 `session-window/state.json` 迁移场景与会话选择。
- 旧的全局 `session-window` 插件不再注册场景提示词，也不再提供场景设置接口；其工具与答卷流程继续常驻。客户端场景组件仍随 `session-window` 包加载（DSH 客户端模块是全局的），但在非 `scene` 会话里完全不渲染、不请求。
- `SceneDock` 从底栏移到 `conversation.input.left` 原生输入控件行（与权限/电脑控制/记忆开关同排），按宿主 chip 尺寸显示「场景：学习」；客户端用 `useSessions` 读取当前会话的 `projectionValues.agentPreset`，不是 `scene` 就不渲染、不轮询场景接口。
- 设置里的「场景」页作为**场景管理配置页**在所有预设下常驻可见（v0.16.2 根据反馈修正）；它只是编辑场景定义，不会让普通会话激活场景选择器或注入场景规则。
- 已验证：重新加载插件后，用**新建的**场景模式会话测试，模型回复收到「当前会话场景：学习」；拆分前创建的旧场景会话使用旧预设 revision，不会自动获得新插件（DSH 预设版本按会话固定，新能力需新会话验收）。
- **交接摘要入口（v0.15）**：非场景模式的已开始会话的输入区原生控件行提供「交接摘要」按钮；点击只把一段结构化交接摘要请求**写入输入框**（保留已有草稿、不自动发送）。请求包含：任务目标与背景、已确认结论/决定、关键依据/来源、文件路径或知识库 id、约束与偏好、未完成待办；要求区分已确认与待验证、不携带敏感凭据，并尽量保存为知识库文档、在回复中给可复制版。用户可修改后发送，再把结果带入新开的「场景模式」会话。场景模式会话不显示该按钮。
- 交接按钮的提示会在输入框里不再包含该请求时自动消失，避免清空后提示与实际状态不一致。
- **独立全局错题本（v0.17）**：`host/learning-store.js` 把作答记录与错题保存到 `%DSH_HOME%/learning-record/state.json`（独立于知识库和单个视图）。每次自动判分提交写入作答记录；错题保存题目快照、题型、章节、来源视图、错误次数、最近作答、解析；之后答对会把该错题标为已订正。首次启动自动从旧 `session-window/state.json` 中各视图的 `study.wrong/attempts` 迁移（保留旧数据，不删视图记录）。
- 设置页新增「错题本」分区：显示待复习/已订正/错题条目/作答记录统计，支持题目/解析/章节搜索、待复习/已订正/全部筛选、章节与来源视图筛选，可标记已掌握、重新标为待复习、移除。AI 也可用 `session_view action:"wrongbook"` 读取全局错题本并据此重新组卷复习。
- **一键错题复习卷（v0.18）**：错题本筛选栏新增「用当前筛选错题生成复习卷」按钮。点击后按当前筛选结果（搜索词/掌握状态/章节/来源）从错题本取题目快照，重新编号为唯一 `wb-*` id 并组成一份不限时复习卷，在独立的会话视窗中直接打开；不调用 AI 重新出题。交卷判分后仍走 `submitAnswers`，新错题累计、答对标记已订正。复习卷视图的 `quiz.source="wrongbook"`，保存在当前会话视图中，底部输入区会出现「继续作答」入口。设置页 API 新增 `wrongbook-quiz`，宿主路由使用 `buildChangedView` + `openWindowFor` 创建并打开窗口。
- **底栏卡片可收起（v0.18.1）**：输入区下方的「答卷 / 待完成」卡片每个都带 `×` 按钮：点击只移除/隐藏该底栏卡片（已交卷的清除 handoff；未交卷的关闭 reopenable/handoffEnabled），不会删除视图、草稿、答卷、成绩或错题记录。宿主新增 `/session-window-api` 的 `dismiss-pending` 与 store 的 `dismissPending`；已实测清掉旧答卷卡片和测试复习卷卡片后，底栏只剩性能状态。
- **交接去重（v0.19）**：输入区答卷流程中，引用会自动写入会话输入框，因此 (1) 底栏「看答卷」卡片只在输入框里**没有**该答卷的 `（name: …）` 引用时才显示「引用到输入框」按钮；引用存在时不重复显示，用户删掉引用后会重新出现作为兜底。(2) 原生答卷窗口在 `handoffEnabled`（放入输入区/更新答卷）模式下隐藏「补充说明」输入框，补充内容统一写在会话输入框里随消息发送；`wait:true` 阻塞提交的视图仍保留该输入框。隐藏时草稿保存/提交都不再读取该字段，避免旧备注被带入。
- **错题本清理与订正闭环（v0.20）**：错题本页面新增「清空错题本」按钮（需确认），一次清空 `wrong` 与 `attempts`，保留 `migratedAt` 防止旧视图记录重新迁入；设置页 API 新增 `wrongbook-clear`。修正首答正确的题目会生成 0 错次“空错题”的问题：只有答错或已有错题记录时才写入错题本。修正一键复习卷的订正关联：`wrongbook-quiz` 为每道重编号题保存 `quiz.wrongKeysByQuestionId[新id]=原错题key`，`submitAnswers` 判分时把映射传给 `learningStore.recordGrading`，答对会标记原错题已订正、答错累加原错题次数，不会生成重复条目。已用临时错题走通：原始题答错得 0/1 → 错题本 1 条待复习 → 一键生成 1 题复习卷 → 答对得 1/1 → 原错题 `resolved:true`、无新增条目；验证后已清空临时错题并删除测试视图。
- **复习卷可配置选项（v0.21）**：错题本「复习卷设置」支持题量（留空=当前筛选的全部）、限时分钟数（0=不限时）、打乱题序（默认开）、打乱选项（默认关）。`wrongbook-quiz` 按 count 随机抽题（若 count=全部且不打乱则保持原序）、按 shuffleQuestions 打乱题目、按 shuffleOptions 打乱 choice 选项与 match 右侧、设 `timeLimitSec/deadlineAt` 并返回配置；`view.quiz` 同步保存。实测：2 条临时错题设置 1 题/1 分钟/打乱题序+选项 → 生成 1 题视图，`timeLimitSec:60`、`deadlineAt` 存在、两项 shuffle=true、仅选中 1 道且 `wrongKeysByQuestionId` 指向正确原题；验证后已清空错题、关闭视图并清空测试引用。
- **错题自定义标签（v0.22）**：错题本每张卡片显示标签芯片，操作栏「编辑标签」可弹窗输入逗号分隔标签（留空清除）；筛选栏新增按错题标签筛选。`learningStore.setTags(key,tags)` 校验字符串数组去重/最多20个/单个≤40字；`recordGrading` 对已有错题不再用题目自带 tags 覆盖用户标签（仅新建条目继承）。设置页 API 新增 `wrongbook-set-tags`。`learning-store.test.mjs` 新增标签设置去重及后续答对后标签保持的断言；UI 重载成功但本轮未重新做点击交互验证。


## 错题批注、作答历史与分析看板（v0.23）

- **错题批注**：每道错题新增 `note`（最多 2000 字，保存时去首尾空白）。卡片显示「我的批注」或「暂无批注」；「写批注/编辑批注」打开内联 textarea，可保存或取消；空内容保存即清除批注。批注不会被后续判分、标签编辑或答对订正覆盖。关键词搜索同时匹配批注。新增 `/session-window-api action:"wrongbook-set-note"`；`session_view action:"wrongbook"` 返回的 wrong 条目包含 `note` 与 `history`。
- **多次作答历史**：每个 wrong 条目新增 `history` 数组，最多保留最近 50 次判分事件：`{at, answer, correct, wrongCountAfter?}`。新建错题写入首次错误；已有错题每次判分（含复习卷 mapped key）追加记录；答错累计、答对订正。旧迁移条目没有历史明细的不会伪造；UI 显示「含迁移前累计 N 次，无逐次明细」。卡片「查看作答历史（N 次）」展开倒序时间线，显示本地时间、对/错、当时答案、错误后累计次数。
- **错题分析看板**：错题本顶部切换「错题列表 / 分析看板」。看板含：待复习、已订正、累计错误次数、重复错题（≥2 次）、掌握率（已订正/有错题条目）；章节薄弱排行（待复习、累计错、已订正，按累计错误排序并条形显示）；来源视图分布；近 14 天作答趋势（作答次数柱状 + 当日正确率列表）。口径来自 `wrong` 与 `attempts`，旧迁移数据无逐次明细不补造。列表新增「只看重复错题（≥2次）」筛选与「反复错」徽章。
- **实测（临时数据）**：生成 2 题临时卷，第一次全错、第二次一错一对 → 错题本显示待复习 1 / 已订正 1 / 错题条目 2 / 作答记录 2；对重复错误题在 UI 写批注并保存成功；展开历史看到两次答错、答案 ["3"]/["1"] 与累计 2/1 次；分析看板显示累计错误 3、重复错题 1、掌握率 50%、章节排行 验收章A 累计错2 / 验收章B 累计错1、来源视图与近14天趋势（今日作答2次、正确率25%）均正确。验后 UI 清空错题本：wrong=0、attempts=0，并关闭临时视图、清空输入引用。
- 测试：`learning-store.test.mjs` 新增旧条目 note/history 默认、每次判分追加历史、答错计数、答对订正仍保留 note/tags、summary 的 repeatedWrong/totalMistakeCount 断言；session-window 两测试文件通过。


## 错题本导出/导入备份（v0.24）

- 错题本操作栏新增「导出备份」「导入备份」。导出调用 `/session-window-api action:"wrongbook-export"`，下载 `dsh-wrongbook-backup-YYYYMMDD-HHmm.json`，内容含格式标识 `kind:"dsh-wrongbook-backup"/version:1`、导出时间、全部错题（题目快照、次数、批注、标签、作答历史等）与全局作答记录。
- 导入选 JSON（≤5 MB）后调用 `wrongbook-import`；`learningStore.importData(backup)` 校验 kind/version/wrong/attempts；合并策略：**错题按 key 去重，已有条目一律跳过，不覆盖本机批注/标签/历史；新 key 导入并清洗 note/tags/history；attempts 按 id 去重追加，保留最新 500 条**。结果返回新增/跳过条数，UI 显示并刷新。
- 实测边界：后端导出/导入/重复导入跳过/无效格式拒绝由 `learning-store.test.mjs` 覆盖通过；设置错题本已重载并确认两按钮显示。本轮未在界面实际点击导出/导入（下载与文件选择对话框未测）。


## 错题本顶部视图（仅场景模式学习场景，v0.25）

- 在 `conversation.view` 槽动态注册「错题本」视图（id `scene-errorbook`, order 60），与对话/轨迹/上下文/编队/统计同排，直接打开完整错题本（列表、分析看板、批注、历史、备份等），无需进设置。
- 注册由 `conversation.input.left` 的 `SceneErrorBookGate` 控制：读取当前会话 `projectionValues.agentPreset`，仅当 `agentPreset === 'scene'` 且 `/scene-mode-api scene-state` 返回 `activeSceneId === 'study'` 时注册；不满足时注销。每 3s 轻量刷新并监听 `dsw-scene-change` 事件（`SceneDock` 切换场景成功后立即派发），切换场景即时出现/消失。设置内的「错题本」入口也仅在满足条件时注册；非场景/非学习场景不可见。
- 实测：切到真实场景模式会话（标题「生成测试学习场景试卷」、底部「场景：学习」）顶部出现「资料库」「错题本」，点击「错题本」可直接在对话区打开错题本；切回原标题「场景模式」但预设为「创造模式」的会话，顶部只有原 tabs、没有资料库/错题本，打开设置也不见知识库/错题本入口。测试结束已回到原会话。


## 场景能力门控（v0.26，需重启 DSH）
- 错题本标签/设置入口不再写死 sceneId==='study'；改为检查 activeScene.capabilities 是否含 `errorbook`（由 preset-scene v1.2.0 的只读能力接口提供）。`SceneDock.choose` 派发 `dsw-scene-change` 时带 capabilities，gate 立即响应。
- 宿主 `session_view action:"wrongbook"`、一键复习卷 `wrongbook-quiz` 与判分自动 `recordGrading` 均要求当前场景能力含 `errorbook`；普通预设/普通自定义场景不显示入口也不写入/读取学习错题本。
- 设置「场景」页简化：新建场景表单只剩名称（必填）、说明、指令、步骤；移除资料范围勾选项。场景卡片显示能力状态（内置学习：资料库启用/错题本启用；普通新场景：资料库未启用/错题本未启用）。新场景由服务端强制 `capabilities: []`；插件场景可显式声明 capabilities；编辑已有场景不传 materialScopes 时保留原值。
- 验证边界：host 能力 API/新场景默认/插件场景注册/设置保存逻辑已用隔离临时 DSH_HOME 脚本验证并语法检查；本包与 preset-scene 属未托管/预设级改动，plugin_manager 返回 restart-required，写文档时运行时尚未重启，真实 UI 新能力效果待重启后新建场景会话验收。


## 模糊/主观题的题目级判分（v0.27）
- 判分标记只属于题目，不属于资料库或错题本。input 题新增可选 `grading: { mode, rubric? }`：`exact`（严格，单一答案）、`variants`（answer 数组任一可接受写法）、`manual`（提交后待人工复核）、`self_assess`（提交后自评）。不写 grading 时单答案默认 exact、多答案默认 variants，兼容旧题。
- `manual`/`self_assess` 必须有参考答案 answer 或评分要点 rubric（rubric≤1000字）；目前仅 input 支持 grading，其他客观题型传入会报错。
- `gradeAnswers` 对 manual/self_assess 返回 `correct:null, pendingReview:true, gradingMode` 及 answer/rubric/explanation，计入 `pendingCount/pendingMaxScore`，不计入自动 `score/maxScore/correctCount/totalCount`；pending 不自动进错题本、不算错、不会进入题库 SM-2 复习/章节自动统计。全局 learningStore 也跳过 correct:null。
- 答卷窗口：待复核/待自评题显示黄色提示、你的答案、参考答案、评分要点、解析和「我答对了 / 我答错了」按钮。点击调用本地 `/api/resolve-pending` → `resolvePendingReview`：记录 self 复核、重算自动成绩/章节统计、更新 submission.reviewedAt 并重绘；只有场景具备 errorbook 能力且复核为答对/答错时才写全局错题本（答对可订正原题），pending 阶段不写。
- 实测（临时数据，已清理）：创建4题（exact/variants/manual/self_assess），经窗口本地 `/api/submit` 提交：score 5/max 5（自动题2/2），pendingCount 2、pendingMaxScore 9，m1/s1 均 correct:null、pendingReview:true；随后调用 `/api/resolve-pending`：m1 记错→score5/max10/total3/pending1；s1 记对→score9/max14/total4/pending0/正确3。测试会话当时不具 errorbook 能力，用户真实的3条错题/1条作答记录未被改动；临时视图已关闭、输入框临时引用已清空。
- 测试：`blocks.test.mjs` 新增四种模式、严格多答案拒绝、仅 input 限制、pending 统计；`learning-store.test.mjs` 新增 pending 不建错题；两个测试文件通过。另运行 `web/window.js`、`host/blocks.js`、`host.js`、`server.js` 语法检查通过。说明：本轮自评/复核按钮的点击路径通过本地 API 验证，未在原生窗口中逐按钮点击验收。


## AI 手动错题复习卷的原错题映射（v0.28）
- `session_view` 新增可选参数 `wrongKeysByQuestionId: {新交互题id: 原错题key}`（用于 ask/show/update）。`buildChangedView` 在保存前校验：必须是对象、题号必须是当前视图交互题、每个值必须非空字符串；校验通过后把映射写入 `view.quiz.wrongKeysByQuestionId`，`source` 缺省记 `wrongbook-manual`。交卷/自评后沿用现有 `recordGrading` 映射，答对订正原错题、答错累加原错题。
- 工具描述更新：从 `session_view action:"wrongbook"` 读取错题后手动 rebuild 复习卷时，必须传 `wrongKeysByQuestionId`；否则新生成的 r1/r2/r3 与旧错题无关联，答对不会订正原错题。首选错题本 UI 一键复习卷（自动映射）。
- 实测：临时 ask 带映射创建 `映射验收临时题`，状态文件确认 `quiz.source='wrongbook-manual'`、`wrongKeysByQuestionId:{t1:"临时验收不存在::fake"}`；未提交并关闭，未触碰错题本。映射校验失败回滚逻辑为「先校验再 putView」设计。
- 数据订正记录（用户确认后执行）：用户手动复习卷「中医基础错题复习」3/3 对（30/30）但原视图无映射，原三条错题未消项。已按题面对应 r1→中医基础十题自测::q6、r2→q7、r3→q9 将三条原错题标为 resolved，`resolvedAt` 取该次交卷时间，追加一条答对历史并更新 lastAnswer；原错误计数/首次错误时间保留。修改前备份在 `deliverables/backups/learning-record-before-reconcile-20261217.json`；当前 3 条全部已订正、待复习 0、作答记录 2。已重载 session-window 使运行时状态同步。


## 题型分区 + 组内打乱（v0.29）
- `quiz`（从题库组卷）与错题本一键复习卷现在始终按题型分区，顺序为：单项选择题 → 多项选择题 → 判断题 → 填空题 → 连线题；每个分区前插入 heading 标题（如「一、单项选择题（2 题）」）。`shuffleQuestions:true` 只在各题型分区内部随机打乱题序，不再跨题型混排；`false` 时保持组内原顺序。抽题不足时仍先随机抽样，再分区。`shuffleOptions` 仍控制选项/连线右侧打乱。
- 题型判定：`choice` 且 `multiple:true` 为多项选择题，否则单项选择题；其余按 `judge/input/match` 对应。`view.quiz.questionIds` 只含题目 id（不含分区标题）；`quiz`/`wrongbook-quiz` 响应新增 `sections:[{type,label,count}]` 便于核对。错误本「组内打乱题序」文案与摘要说明同步更新。
- 防背选项：工具说明告知 AI，需要再次测试时可基于已入库资料改写题干、换情境、换干扰项生成新题/新题库，不只重排原题。
- 实测：用共享题库「中医基础·入门八题」生成临时卷（测试后已关闭，不提交不改题库）：输出5个分区依次为 单选2 / 多选2 / 判断2 / 填空1 / 连线1；分区内题目顺序与原题库相比发生变化（如单选首题 q4 在 q1 前），分区顺序正确。状态与标题正常。session-window 2 个测试文件通过。


## 连线题真实连线界面（v0.30）
- 答卷窗口中连线题不再使用下拉框，改为左右两列节点 + 覆盖全板的 SVG 贝塞尔连线。支持两种操作：① 点左侧一项（高亮选中），再点右侧对应项即可连上；② 直接从左侧节点按住拖到右侧节点松开连线。右侧多于左侧的干扰项也保留为可点击节点。
- 同一右侧只能连一个左侧：选中的左侧连接到已占用的右侧时，会移除原左侧到该右侧的旧连线；选另一个右侧可改连；左侧已连续项可重新选中后改连。点击「清除本题连线」清空本题全部映射。`draft[block.id]` 仍是 `{左侧value:右侧value}`，判分、答题状态、handoff 完全沿用原结构。作答后自动判分正确仍显示原连线（5/5 满分截图实测）。
- 可用键盘：左侧节点 Enter/Space 选中（click detail=0 或普通 click 均可），再 Tab 到右侧按钮 Enter 选择；右侧点击也接受 click-only 操作。指针拖动使用 Pointer Events 与 pointer capture，拖到节点外松开只保留选中不连线。SVG 按 DOM 实际位置与端口中心绘制，用 ResizeObserver 重绘；主题色沿用 --sw-accent/--sw-border。
- 实测（临时题「连线交互验收临时题」，验后已关闭并清空输入框引用）：CUA 在会话视窗子进程真实点击左侧 肺→高亮选中，再点右侧 主气→出现一条真实曲线；依次点击连线其余3项→显示4条曲线，页脚「已答 1/1」；再选肺点主统血→原肺线条改连主统血、脾自动断开、其余保持，验证一对一；从左侧脾拖到右侧主气→出现交叉曲线；点「清除本题连线」→曲线全部消失、答案0；重新连好4项后点「放入输入区」→窗口摘要显示 5/5、自动题答对1/1、正确率100%，并保留4条正确连线。没有写入正式错题本/题库内容，原有3条错题仍为已订正。


## 连线拖拽预览与目标反馈（v0.31）
- 拖动时的虚线预览（`.match-lines`）层提升到选项节点之上（z-index:3，pointer-events:none），不再被右侧选项遮挡；预览线带主题色柔光阴影，连接吸附到右侧端口时端点与高亮一致。
- 拖动超过 4px 进入拖拽态后：右侧所有候选目标端口变成主题色并做轻微脉冲呼吸（`sw-match-target-pulse`）提示可投放；指针悬停的具体目标获得高亮背景、加深边框、外圈光晕与轻微上浮/放大（`.is-drop-target`），端口实心并放大；预览虚线吸附到该目标端口中心（磁吸感）。
- 提示文字随状态动态变化（放在「清除本题连线」旁的 `aria-live=polite` 区域）：默认操作提示；选中左侧后显示「已选中『…』，请点击右侧对应项，或按住拖到右侧。」；拖拽中显示「拖到右侧对应项上松开（高亮的是可连接目标）」；悬停到具体项时显示蓝色加粗「松手连接到『主统血』」。松开后恢复。
- 交互保持：点击配对、拖到目标松开连接、一对一改连、点清除、键盘可选；自动判分与保存逻辑不变。
- 实测（临时题「连线反馈验收临时题」，验后已关闭）：用 CUA `mouseMove` + `toggleMouse down/up` 真实按住从「肺」拖到「主统血」并在拖拽中途截图：虚线清楚地绘制在选项之上，端点吸附到「主统血」蓝色端口；目标项高亮背景/外圈/上浮；提示显示「松手连接到『主统血』」；松开后正确生成实心曲线、提示恢复默认。没有提交答卷，不写题库/错题本；测试视图已关闭。


## 题目图片：题干图 / 选项图 / 解析图 / 独立图片块（v0.32）
- **可用 schema**：交互题 `choice/input/judge/match` 新增可选 `images:[{src,alt?,caption?}]`（题干图，最多8张）；`choice` 每个选项可用 `image`（单张）或 `images`（最多4张）；所有交互题新增 `explanationImages:[...]`（解析图，最多8张；交卷后展示，练习自查也显示；主观题待复核反馈同样显示）。另新增独立 `image{src,alt?,caption?}` 展示块。`src` 可传本地绝对路径（例如 knowledge_base `get_doc` 返回的 `assets[].absolutePath`）、`file://` URL 或 `data:image/...`；不接受 http 外链（避免失效/SSRF）。alt/caption 为可选文字说明，alt 是图片拿不到时的替代文本，caption 是图下注释。
- **媒体入库**：`host/blocks.js` 校验并标准化图片字段；`host.js normalizeOrThrow` 在创建/更新视图、保存题库、组卷/错题复习时统一调用 `materializeMediaValue`，按 magic bytes 检测真实格式（PNG/JPEG/WebP/GIF/BMP；拒绝 SVG/未知/伪造扩展），单张≤20MB（v0.54 起；原 10MB），SHA-256 内容寻址复制到 `%DSH_HOME%/session-window/media/<hash>.<ext>`，块中 src 改写为 `/media/<hash>.<ext>`；已缓存引用直接复用。`serve` 路由 `GET /media/<hash>.<ext>?token=...` 校验仅当前窗口 token，返回 `image/*` 与 `nosniff`、`default-src 'none'` 的 CSP；页面 CSP 已允许同源/data 图片。题库/错题快照/复习卷持有同一 `/media/...` 引用，因此后续仍显示。显式删除视图不自动 GC 媒体（内容寻址缓存保留，避免共享题库引用被误删）。
- **弹窗渲染**：`web/window.js` 新增 `renderImageFigure/renderImageList`：题干图在题目说明下方 `.q-figures-stem` 自适应最大高度380px；选项图在选项文字/描述后以缩略图（最大高度170px）显示并随单选/多选框点击切换选中样式；解析图在判分/练习自查反馈中显示；独立 image 块 `image-block` 最大高度520px；图注在图片下方。每张图外包可聚焦按钮，点击打开 `.image-lightbox` 全屏查看大图（点击遮罩/关闭按钮 ×/Esc 关闭，关闭恢复焦点；关闭按钮位于标题栏下方 top:52px 避免被原生窗口操作遮挡），带 alt/caption。图片加载失败时显示“图片无法加载：alt/caption”降级提示，不空白。
- **实测**（CUA 真实弹窗，临时视图「题目图片验收临时题」，验后已关闭并清理）：使用4张临时PNG：题干图、A红色圆/B绿色圆选项图、解析图；另用同图作为独立 `image` 块。创建后索引把4个不同文件写入 `session-window/media/`（4个hash.png，字节数与源文件一致），块src全部改写 `/media/...`。真实窗口显示题干图+图注，滚动后显示A/B两个选项图和各自说明；点击选项图片打开大图弹窗，按 Esc 关闭；选择错误选项B提交后显示判分反馈与“解析图片：正确答案为 A（红色圆）”解析图；独立 image 块也显示。修正关闭按钮位置后重新创建图片窗口并点击右上角×，确认大图层已关闭、焦点回原页。提交的临时答卷自动引用已从主输入框清空；临时视图、临时源图、测试media文件已清理（`media` 目录删除）。knowledge-library 仍3篇4文件夹、learning-record 真实记录未动（attempts 5均为用户真实会话记录）。
- 边界：图片不参与判分，判分仍看 options value/answer；目前 alt/caption需出题方填写，AI 看图写图注由 knowledge-library 的 `set_asset_caption` 配套完成；暂不支持外链图片/ SVG/ 音视频；题库若需 A/B 图保持随机打乱后对应关系正确（选项对象整体移动，value/label/images一起移动）；已保存旧题库/旧视图无图片字段不受影响。


## UX 第一批：打开窗口误报修复、错题本完整卡片、复习偏好记忆（v0.33.0）
- **打开窗口误报修复**：`client.js SessionViewRow.onOpen` 在请求成功后不再引用未定义的 `sceneId`；`dsw-scene-change` 的 detail 改为 `{sessionId, ...(有 scene.capabilities 时携带)}`。之前窗口实际已打开却因 ReferenceError 在卡片显示红色“打开失败”。修复为源码核对；本轮未能在不打断当前回复的情况下完成一次真实卡片点击复验（客户端单测未覆盖 CustomEvent）。
- **错题本完整题目卡片**：`ErrorBookSection` 卡片不再只显示题干和原始答案。新增 `SnapshotQuestionDetails` 渲染题干说明、题干图、choice 全部选项 label/description/选项图、match 左右项、explanationImages；`snapshotAnswerText` 把最近作答/参考答案/作答历史里的 value 转成可读 label（choice、match 左右映射、judge 正确/错误、input 多答案）；搜索扩展到选项 value/label/description、连线左右项、题干/选项/解析图的 alt/caption。新增 `SnapshotImage` 组件通过 `/session-window-api action:"media"` 把 `/media/<hash>` 读成 data URL 显示并缓存于组件内存；图片不可用时显示“图片无法加载：alt”。host 新增受 auth 保护的同源 `action:"media"`（校验 MEDIA_FILE_PATTERN，仅读取 mediaDir 内已缓存文件）。
- **错题本空状态**：待复习为0但存在已订正时，提示“当前没有待复习错题；已有 N 条已订正，可切换查看。”并提供「查看已订正（N）」快捷按钮；筛选无结果时给「清除筛选」。真实 UI 验证：既有3条已订正错题下默认待复习0显示该提示与按钮，点击后显示3条卡片。
- **复习卷偏好持久化**：`quizCount/quizMinutes/quizShuffleQuestions/quizShuffleOptions` 从 `localStorage['dsh-session-window-review-prefs-v1']` 初始化并在变化时保存；标签补充“题量（留空=全部）”“限时（0=不限时）”。真实 UI 设置题量2、限时15 后重载 session-window 插件，值仍为2/15，验证持久化；验后将字段恢复默认（空/0/打乱题序开/打乱选项关）。
- **真实 UI 验证（错题本图片题夹具）**：备份 learning-record 后暂停插件，加入唯一临时错题 `UX图片错题临时验收::img1`（未订正，choice，两选项带本地PNG、解析带图）与2个 hash 媒体文件，重载插件。真实错题本待复习列表显示完整题干、说明、A/B选项文字与两张图片（A红圆、B蓝圆）、最近作答“A. 红色圆”、参考答案“B. 蓝色圆”、解析图。另验证既有 match/input/judge 卡片显示左右项与可读答案。验后恢复备份、删除2个临时媒体/临时目录/临时截图；真实记录恢复 wrong3(全部 resolved)/attempts5，无临时媒体目录。
- 边界：错题本图片只在卡片可见时按需加载；图片来源仍为创建题目时物化的 `/media/<hash>`；现有历史题目的选项快照若当时未保存则无法补造；本轮未对错题复习卷的 SM-2 排期做改动。


## UX 第二批：答题卡、限时自动交卷/只读锁定、自定义场景能力开关（v0.34.0）
- **答题卡/导航**：`web/window.js` 新增 `answer-card`（≥2道交互题时出现；≤12题默认展开，长卷默认折叠，sticky 置顶、展开限高48vh可滚动）。每题有题号按钮和「⚑」待回看标记按钮；题号按已答/不答/未答着色，点击平滑滚动定位并高亮该题1.5秒；summary 实时显示已答题数/不回答数/待回看数；标记集合按 view.name + quiz.startedAt/view.createdAt 分视图保存。`refreshFooter` 每次刷新同步答题卡状态。CSS新增 `.answer-card*`、`.question.is-jump-highlight`。**真实弹窗验证**（临时3题：choice/input/judge）：答题卡显示0/3；点第1题⚑变待回看1；选对第1题后显示已答1/3、待回看1、题号变绿；点题号3平滑滚到第3题并显示焦点高亮环；验后关闭删除，无提交残留。
- **限时卷可靠自动交卷 + 只读**：`host.js submitAnswers` 截止后：若已提交则幂等返回已有提交，不重复判分/记次；若未提交则允许迟交结算（manual late 用服务端草稿，`auto:true` 用客户端冻结答案），`allowIncomplete=true`。`web/window.js` 新增 `ui.timeExpired`/`expiredRetryAt`；到点 tick 重绘为锁定态并 `submit(true,true)`；请求失败时清 expiredHandled 并2秒后自动重试直到成功或窗口关闭；所有题型控件/不回答/练习自查/补充说明在截止后禁用，match 不再绑定拖拽/点击；标题栏计时归零不隐藏但显示已截止；footer 显示“已截止 · 已答 x/N · 已结算/正在结算…”且按钮为禁用的“已截止”（提交后）或“重试交卷”（未成功时）；成功提示“已按截止前最后保存的答案自动交卷，当前为只读回顾”。`refreshFooter` 过期分支不再显示“Ctrl+Enter 提交”。已提前提交的卷在到点时也转锁定。**真实弹窗验证**（临时共享题库2题、practice、timeLimitSec=15）：选中第1题正确答案后等到时间到，窗口自动显示“已自动判分 2/3”、footer“已截止 · 已答 1/2 · 已结算”、提示只读、按钮“已截止”、选项淡化不可改，答题卡第1题绿/第2题未答。验后关闭视图、恢复验证前 `state.json` 备份移除临时题库/视图，恢复主输入框空；真实题库列表未动。自动重试请求失败路径仅源码核对，未模拟断网。
- **自定义场景能力 UI**：`SceneSettingsSection` 保存时从表单读 `capabilities`=勾选的 `library`/`errorbook` 与 `materialScopes`（逗号/中文逗号/换行分隔）；新建/编辑用户场景表单显示「启用的学习能力（共用全局资料库/错题本，不复制数据）」两个复选项和「资料范围（可选，逗号分隔文件夹；留空=全部）」；说明文字更新为自定义场景可按需启用。**真实 UI 检查**：重载后的 session-window 设置→场景可见新表单并可勾选（当前 DSH 进程的 preset-scene 是旧预设修订，故本次保存仅 materialScopes 生效、capabilities 仍为空；这是已记录的预设级热重载限制，不是表单不生效）。**新 preset-scene 宿主后端在隔离临时 DSH_HOME 下测试通过**：新场景 capabilities `['library','errorbook','evil']` 只保留 `['library','errorbook']`，materialScopes 去重trim；编辑为 `['errorbook']` 生效；scene-delete 后只剩 study。真实临时场景已通过设置页删除，scene-mode/state.json 与备份完全一致。
- **重要生效说明**：preset-scene 为预设级/未托管插件；`plugin_manager` 改它返回 `restart-required`。本进程现有场景会话锁定旧预设修订，因此真实 DS​​H 界面保存自定义场景后 capability 暂无变化。需要**重启 DSH 后新建一个场景模式会话**，新会话才会加载新 preset-scene 和这两个能力开关；已有旧场景会话不会自动获得新能力清单。preset-scene README 已同步更新。


## 可视化呈现策略（v0.36.0，2026-12-19）
- **设置 → 交互式会话**新增两项独立开关，持久化于 `%DSH_HOME%/session-window/settings.json`（不存在时默认 `autoPresent:false, promptGuide:false`，即保持原行为）：
  - **自动识别可视化格式并弹窗（基础）**：代码判断，不依赖模型主动选择工具。开启后，对普通最终文字回答（没有工具调用、正常 stop）检测 GFM Markdown 表格：至少 2 列、至少 2 个数据行，跳过 ``` / ~~~ 代码块、引用块和缩进代码块；单表超过 30 列或 500 行时宁可不处理也不截断。找到后宿主自动创建只读表格视图并打开原生窗口，从最终回答中移除原表格，换成一行“已自动整理为交互式表格视图「自动整理 · HH:MM:SS」（N 列 × M 行）…”提示；表格前的标题/结论和表格后的文字解读保留。视图包含全部列和数据行，标题取最近的 Markdown 标题或“表格对比”。当前只自动处理 Markdown 表格；图表/看板等语义判断仍由提示词引导。
  - **条件式规则引导（可选提示词）**：开启后往全局 systemPrompt 注册 `session-window:presentation-guide`（order 640），要求 AI 遇到结构化表格、数据报告、看板、多指标对比时优先调用 `session_view`，聊天正文只写结论、差异原因、建议，不重复表格。软约束，不保证命中。
  - **关闭基础开关只停止代码自动接管，不注销 `session_view` 工具，不影响场景模式/答题/判分/错题本等依赖插件**；模型仍可按用户要求或自主判断调用工具。两项都关保持原来的行为。
- **实现**：新增纯模块 `host/auto-present.js`（Markdown 表格解析/转 table block/notice 占位/视图规格/chunk 检查与文本块重写）；`host.js` 在 `inject` 增加 `llm`、`systemPrompt`，通过 `ctx.on('llm/stream', ...)` 包装 agent-loop 模型调用（`options.sessionId` 存在且开关开启时才包装），一次完整缓冲后只在“干净最终文字回答且包含合格表格”时自动创建视图并重写 chunks；带工具调用/错误/中止/max-tokens 的流原样透传；改写时丢弃旧的 provider replayState，避免历史正文与原始响应重放不一致；若打开窗口失败，继续保留正文原有 Markdown 表格并回滚新视图。API `/session-window-api` 新增 `get-settings` / `set-settings`（同源鉴权）。
- **真实端到端验证**（2026-12-19 17:50）：在标准模式新建临时会话，让 AI 仅输出 Markdown 表格不调用工具；回复后 UI 显示“📊 已自动整理为交互式表格视图「自动整理 · 17:50:37」（4 列 × 3 行）…”以及一句结论，正文原 Markdown 表格已消失；原生窗口自动打开，标题「自动整理：表格对比」，完整显示 4 列 × 3 行（绿茶/红茶/乌龙茶 × 发酵程度/咖啡因含量/适合人群），无截断。会话日志核查：本轮 `tool/call` 为 0；`assistant/message` 文本包含自动提示和结论，不含原 `| 表头 |`；`session-window/state.json` 记录 `自动整理 · 17:50:37`，1 个 table 块、3 行。开启第二个提示词开关后，宿主立即注入「交互式会话呈现规则」并出现在当前会话系统上下文中；随后关闭两项恢复默认，删除测试设置文件/测试会话视图/测试 runtime 目录，验收临时会话已归档。
- **已知边界**：自动模式下为保证原子改写，agent-loop 的那次模型流会在宿主侧缓冲到结束后再交给 Agent，因此最终文字不是逐 token 流式显示（工具调用/推理流在该开关开启时同样会延迟到该次尝试结束）；关闭自动开关不受影响。只处理干净 stop 的纯文字最终回答；带工具调用的中间步骤不会改写。没有把自动视图伪装成 tool-call 卡片，关窗后可按提示中的视图名让 AI `session_view open` 或 `list` 重开。条件式引导只是软规则，仍可能漏调。


## 版本回退说明（2026-12-19）：回到 v0.35.0 纯全局工具
- 用户决定先撤回 v0.36.0 的自动呈现/提示词引导实验，恢复为「交互式会话作为全局纯工具」的行为：仅由模型显式调用 `session_view`；如果弹窗，则窗口内容来自模型自己的工具调用，正文来自模型围绕该调用生成的文字，不再由插件在生成后抽取表格或改写正文，避免文章被事后拆割。设置→交互式会话入口、两项呈现开关、`get-settings`/`set-settings`、`session-window:presentation-guide`、`llm/stream` 包装、`host/auto-present.js` 及对应测试均已移除；`inject` 恢复为 `['tools']`，版本恢复 0.35.0。原始 v0.36.0 呈现功能源码已归档到 `deliverables/backups/session-window-v0.36-presentation-feature/`，需要时可作为实验分支重新评估。运行时 settings.json 已删除，当前无自动视图/自动窗口残留。


## 交互式会话平台 Phase 1（v0.37.0，2026-12-19）
- 新增 `host/platform.js`：只做声明式策略/绑定/接口，不拦截输出、不调用模型、不改写正文。内置三套只读策略：`session-window/default`（默认交互策略，默认启用并作为全局默认）、`session-window/report-first`（数据报告优先）、`session-window/conservative`（克制使用）；用户可复制为本地策略后编辑/删除/启停，也可新建、恢复内置默认。持久化到 `%DSH_HOME%/session-window/platform.json`（schemaVersion 1）；损坏时回退内置并报告 loadNotice。
- 宿主集成：`inject=['tools','systemPrompt']`；注册 `session-window:interactive-strategy` prompt section（order 640），仅当策略总开关开启且解析到非空策略时注入当前策略 prompt；工具层独立不变。设置页 `/session-window-api` 新增 `platform-get`、`platform-settings`、`strategy-create/update/delete/enable`、`platform-bind/unbind`。
- 插件 API：`globalThis[Symbol.for('dsh.interactive-session.platform')]`（version 1）提供 `getCapabilities/listStrategies/getStrategy/getSettings/updateSettings/createUserStrategy/updateUserStrategy/deleteUserStrategy/setStrategyEnabled/registerStrategy/registerScopeProvider/bindStrategy/clearBinding/resolveStrategy/activeScopes/onChange`。策略解析优先级：会话 > 场景 > Agent 预设 > 全局默认；任一层 `null` 显式阻断低层默认；绑定到已删除/停用/不可用策略时回退低层并记录 reason。第三方策略必须命名空间=owner、只读、卸载自动注销；scope provider 可动态提供当前会话的场景/预设值。
- 设置→交互式会话：总开关；全局默认策略下拉（含“不使用策略/仅纯工具”）；当前全局生效策略与 reason/字符数预览、可展开实际注入提示词；策略库显示来源/ID/启停/复制/编辑/删除/查看提示词；编辑器含名称、说明、最多 8000 字提示词、可选能力要求；工具包能力列表（37 项只读：12 个 action、21 个展示块、4 个交互题型）；恢复内置默认。
- **真实 UI 验证**：重载后默认策略 prompt 自动出现在当前会话系统上下文（证明 section 生效）；设置页显示总开关 ON、全局默认 `默认交互策略`、当前全局生效预览、3 套内置策略与能力列表；点“复制为我的策略”并创建成功，`platform.json` 保存用户策略 `user/strategy-...`；切换全局默认到用户副本后预览与下拉同步更新；关闭总开关后系统提示明确“交互式策略不再适用”，页面显示“当前全局不注入交互式策略…session_view 工具仍可使用”。验后删除测试 `platform.json`、恢复 `state.json` 备份并重新启用插件，回到默认三内置策略、无用户测试策略状态。
- 自动化测试：新增 `test/platform.test.mjs`，覆盖内置/用户策略 CRUD 校验、总开关、启停、默认策略缺失/停用回退、会话>场景>预设优先级、`null` 阻断、scope provider 动态解析与注销、插件策略命名空间/只读/重复保护/卸载回退、删除清理引用、持久化重载与损坏回退。当前 session-window 测试 3 个文件（blocks、learning-store、platform）全部通过。
- **尚未完成 / 下一阶段**：设置页针对会话/预设/场景的绑定表与生效策略选择 UI；preset-scene 注册 scene scope provider 并在场景设置中选策略的 UI 对接；策略导入/导出、变更通知 UI、第三方插件策略管理展示；工具包新增能力（视频/更多图表等）。核心绑定/解析与插件注册 API 已先行实现并有单测，设置页目前只用全局默认。


## 交互式会话平台 Phase 2：作用域绑定与场景模式协作（v0.38.0 / preset-scene v1.5.0）
- **宿主**：`session-window:interactive-strategy` prompt section 顺序从 640 调整为 660（排在 preset-scene 场景 section 650 之后），让场景 scope provider 在当前轮提示词组装时已登记会话；无场景模式或普通会话仍只按全局/会话绑定解析。平台 API 新增 `listScopes()`，`describe()` 返回 `availableScopes` 供设置页列出场景等作用域。
- **preset-scene**：`host.js` 在平台 API 存在时注册 `registerScopeProvider({kind:'scene', id:'preset-scene', list(), activeFor(sessionId)})`；`activeFor` 只有已进入场景模式提示词组装的会话（liveSessions）才返回当前 sceneId，普通标准会话返回 null，避免场景绑定污染全局。未启用平台时自动跳过，不影响纯工具使用；插件卸载时注销 provider。`client.js` 场景管理卡片新增「交互式策略」下拉：继承较低优先级/全局默认、不使用交互式策略（仅工具）、或指定任意内置/用户/插件策略；通过 `/session-window-api` 的 platform-bind/unbind 写入，失败提示不破坏场景操作。
- **session-window 设置页**：新增「作用域绑定（覆盖全局默认）」卡片，列出当前会话（若设置页带 sessionId）、由 scope provider 注册的场景（如学习）及其下拉；总开关关闭时绑定保留但禁用显示。说明优先级与显式“不使用”阻断语义。全局默认+策略库+作用域绑定共同构成完整 Phase 2 UI。
- **真实 UI 验证**：Phase 1 已测；Phase 2 重载后设置→交互式会话显示「场景 · 学习」绑定行，选择「克制使用（仅明确交互时）· 内置」后 UI 与 `platform.json` 持久化为 `bindings.scene.study="session-window/conservative"`；切换至场景设置页，学习卡片同步显示该绑定；在场景页下拉改为「不使用交互式策略（仅工具）」后 `platform.json` 变为 `bindings.scene.study=null`，场景操作正常。验收后删除测试 `platform.json`、恢复 state 备份、重载回默认内置策略与无测试绑定状态。
- **隔离宿主测试**：preset-scene provider 列出的 scene=study；普通会话 activeFor 始终 null；场景会话在场景提示词 section 执行前 activeFor=null，执行后返回 study；证明顺序 660>650 与作用域隔离有效（同时验证了缺少 session-window/knowledge 标记时的依赖警告日志）。
- **仍待 Phase 3**：策略导入/导出、第三方插件策略注册的管理 UI 展示、Agent 预设级枚举/绑定 UI、更多工具包能力扩展。


## 交互式会话平台 Phase 3：预设作用域、导入导出与生态接口完善（v0.39.0 / preset-scene v1.5.0）
- **Agent 预设作用域**：host 通过可选 `ctx.inject(['agentPresets','agents'])` 注册 `kind:'preset', id:'agent-presets'` scope provider：`list()` 异步刷新并缓存 `agentPresets.list()` 的名称/说明；`activeFor(sessionId)` 同步读取 live agent 的 `presetForSession(agent.session) ?? composedPreset(agent.ctx)`；无 live agent 返回 null。所有 `platform-*`/导入导出请求前 await 刷新 roster；`availableScopes` 现在同时包含预设与场景，设置页「作用域绑定」自动显示标准/聊天/PTC/极简/创造/场景模式等预设行。
- **用户策略导入/导出**：平台新增 `exportUserStrategies(ids?)`（格式 `format:'dsh-interactive-session-strategies', version:1, exportedAt, strategies:[{name,description,prompt,requires,tags,enabled}]`，只导出用户策略，不带内部 id）和 `importUserStrategies(payload)`（严格校验 format/version、最多100条、逐条验证名称/提示词/字段；全部通过才一次性写入用户策略，任何一条失败不部分导入；保留 enabled、requires、tags）。HTTP 新增 `strategy-export` / `strategy-import`。设置页策略库头部新增「导入策略」（选择 `.json` 文件）和「导出我的策略」（无用户策略时禁用；Blob 下载并弹系统保存对话框）。
- **第三方插件策略展示**：策略库已把 `source:'plugin'` 策略展示为「插件 · owner」只读卡片，可查看提示词、复制为我的策略；插件策略启用状态由插件管理，界面不可直接改；`registerStrategy` 命名空间/owner 校验、重复保护、卸载注销由平台测试覆盖。
- **真实 UI 验证（Phase 3）**：重载后设置→交互式会话的作用域绑定列表真实显示预设 `standard/chat/ptc/minimal/cordis/场景模式` 等行及策略库头部的导入/导出按钮；通过系统文件选择框导入临时策略 JSON，页面提示“已导入 1 条策略作为我的策略”，`platform.json` 写入用户策略且策略库出现「导入验收策略 · 我的策略」；点击“导出我的策略”弹出系统保存对话框，保存到临时路径后校验导出 JSON：format/version 正确、仅1条用户策略、名称与提示词完整。验证后删除测试 `platform.json` 与临时导入/导出文件，恢复 state 备份并重载，回到默认内置策略、无测试绑定状态。
- **自动化测试**：`test/platform.test.mjs` 增加导出格式/仅用户策略检查、批量导入保留 enabled、格式/单条无效时的原子失败（无部分导入）、非法 JSON/格式拒绝。当前 session-window 3 个测试文件、knowledge-library 5 个测试文件全部通过。


## 拆分重构 Stage 1（进行中）：内部视图服务
- 新增 `host/view-service.js`（`VIEW_SERVICE_VERSION=1`），由 `host.js` 通过 `globalThis[Symbol.for('dsh.interactive-session.view-service')]` 暴露给同进程兄弟插件，仅作内部接口，不是公开第三方 SDK：`show(sessionId,spec)`、`update(sessionId,spec)`、`open(sessionId,name,window)`、`close(sessionId,name)`、`get/list/getSubmission`、`onSubmitted(listener)`、`onClosed(listener)`。它复用 `buildChangedView` + `openWindowFor` + 同 store，不经过 AI；展示/打开失败沿用已保存视图并抛出错误；close 会 resolve 挂起 ask 并通知 closed 监听；submitAnswers 在保存提交/判分后发出 `emitSubmitted` 事件，供未来学习模块接管判分/错题/复习记录。
- 新增 `test/view-service.test.mjs`：覆盖 show/update/open/close、失败保留视图、get/list 克隆、提交读取、onSubmitted/onClosed 回调与注销、监听异常隔离、close 取消 pending ask。测试通过；host 已重载生效。学习模块迁移、旧学习动作移除与 UI 迁移为后续步骤。


## 拆分重构（v0.40.0）：通用交互平台 / 学习模块分离
- `session_view` 仅保留通用窗口与表单能力：show/update/ask/open/close/list/answers/history；已删除 bank/quiz/dashboard/wrongbook 动作、学习专属参数、learning-store 与旧 learning-store 测试。`getCapabilities()` 33 项。通用判分、提交、作答/错题视图基础（view.study）保留为表单运行能力。
- 内部视图服务 `Symbol.for('dsh.interactive-session.view-service')`：show/update/open/close/get/list/getSubmission/onSubmitted/onClosed/onReview；show/update 支持通用 `assessment` 元数据与 `handoff`。自评复习经 `onReview` 回调给上层学习模块，session-window 不再访问题库/错题存储。
- 学习模块归属 `preset-scene`：`host/study-store.js` 数据迁至 `scene-mode/study-record/state.json`；`host/study-engine.js` 负责题库（scene-mode/study-banks.json）、组卷（exam/practice/review、章节/题量/限时/打乱）、学习看板、错题本、错题复习卷、提交后错题/作答记录与 SM-2 复习更新；`host.js` 注册 `study_view` 工具与 `onSubmitted`/`onReview` 钩子；错题本 UI/场景错题本视图与 `/scene-mode-api` wrongbook 动作迁到 preset-scene client/host。
- 迁移清理：旧 `%DSH_HOME%/learning-record` 活动目录已备份到 `deliverables/backups/learning-record-before-split-migration-20261220` 并移除；新学习数据将在首次判分提交时写入 `scene-mode/study-record`。旧会话视图不再兼容学习动作。
- 自动化：session-window blocks/platform/view-service 3 文件通过；preset-scene study-store/study-engine 通过；隔离宿主脚本验证 study_view 注册及 bank→quiz→viewService.show 链路。真实场景会话 UI 验收与最终文档验收仍待补。


## 平台化收尾与运行时字段通用化（v0.41.0，2026-12-22）
- **阶段 1 收尾**：删除 `host.js` 中约 270 行旧学习死代码（组卷分区/题库摘要/复习调度/看板构建）与未使用的 `QUIZ_PRESETS`、`sceneHasCapability`；删除学习专属参数 `wrongKeysByQuestionId` 与工具说明里已失效的 `bank / quiz / dashboard` 描述；`host/store.js` 删除旧题库与场景存取方法，旧版写在 `state.json` 顶层的 `sharedBanks`、`scenes` 字段原样保留但不再解释（升级即自动保留，`getView` 读取时惰性迁移旧字段）。locale、package description 同步改为通用平台定位。
- **阶段 2 分层**：运行时字段去学情化——`view.quiz` → `view.assessment`，`view.study` → `view.records`；`view-service` API 版本升至 **2**。`assessment` 的通用字段为 `startedAt`、`deadlineAt`、`feedback: 'immediate' | 'deferred'`、`selfReview: boolean`，其余字段原样透传属上层插件（`preset-scene` 把学习字段收进 `assessment.ext`，`owner: 'scene-study'`）。`onSubmitted` 事件改为携带 `assessment`；`rateReview` 只按 `assessment.selfReview` 门控，`onReview` 返回结果写回提交记录，不再出现「题库/复习计划」等学习专属判断。窗口脚本 `web/window.js` 改读 `assessment.deadlineAt/startedAt/feedback/selfReview`；旧视图由 `store.getView` 惰性迁移兼容。
- **preset-scene 适配**：`study-engine` 生成的 assessment 传入 `feedback`（practice→immediate，其余 deferred）、`selfReview`（题库卷 true，错题卷 false）与 `ext`（bank/preset/shuffleOptions/shuffleQuestions/错题映射等）；提交事件与自评回调从 `assessment.ext` 读取业务字段，`study-store.migrateLegacy` 兼容 `view.records ?? view.study`。
- **自动化**：`session-window` 4 个测试文件（新增 `test/store.test.mjs` 验证旧字段迁移与 legacy 顶层键保留）全部通过；`preset-scene` 4 个测试文件全部通过。
- **运行时**：重载 `session-window` 后通过真实 `session_view show` 打开探针视图，`%DSH_HOME%/session-window/state.json` 中探针视图字段为 `assessment / records`（无 `quiz / study`），证明新版 host 已生效。`preset-scene` 的新代码需在重载后的新场景会话里验收（旧场景会话锁定旧 revision）。

## 自评两个缺口修复（v0.41.1，2026-12-22）
- `host.js rateReview`：写入 `item.review` / `submission.reviewedAt` 后立即调用 `store.setSubmission` 落盘，不再依赖后续其它写入，避免退出后复习计划显示字段丢失（SM-2 排期原本已由上层写盘）。
- `web/window.js`：结果页在 `assessment.selfReview === true` 且本题答对时**首次提交后即显示自评按钮**（无历史 review 时只显示「这次记得怎么样？」与四个选项；选定并收到返回后再渲染「复习计划 / 下次复习」）。同时把 `review.reps` 改为 `review.streak`，修复「连续记住 N 次」不显示的问题。
- 自动化：session-window 4 个测试文件、preset-scene 4 个测试文件保持通过；运行时验收见交接文档。

## 视图文件化 + 右侧栏预览（v0.42.0，2026-12-23）
- **视图文件**：新增 `host/view-files.js`。新建视图在会话工作区 `views/<quizzes|surveys|dashboards|reports|others>/` 下生成 `<日期>-<标题>-<shortId>.dshview.json`；也可在设置中填「自定义视图目录」（绝对路径）存到 `<自定义目录>/<分类>/`。`show/ask/update` 以及交卷、复核、自评会以临时文件 + rename 原子写回同一文件。`dsh.session-view` 文档含 `format/version/id/name/title/blocks/assessment/submission/records/revision/时间戳/尺寸`；draft/handoff/pending 等临时态留在 state.json。
- **state 与文件**：`store` 增加 `onViewSaved/onViewRead` 钩子与 `prefs`（`surface`、`viewRoot`、`sessionCwds`）。文件是持久内容；`store.getView` 会在文件 mtime 变化时重新读入外部编辑（坏文件忽略并记日志，内存保留上一份有效视图）。没有文件绑定的旧视图在下次经工具 update/open 时补建文件（惰性迁移，无批量迁移）。
- **引用**：工具结果（show/update/ask/list/answers/history 以及 view-service 返回摘要）带 `file`（工作区相对路径，若有）与 `filePath`（绝对路径）；TOOL_DESCRIPTION 说明用 `[标题](filePath)` 链接或 `@` 引用。关闭视图（`close`）只移除会话里的视图与窗口，**不删除磁盘上的 `.dshview.json`**。
- **显示位置**：`prefs.surface` 两种值——`popup-first`（默认：能弹窗走原生窗口；原生启动失败时自动把打开请求转右侧栏兜底）与 `sidebar`（宿主不启动 Electron，记 `surfaceRequests`；客户端 `pending` 1.5s 轮询拿到后 `ctx.sidebarRight.openContent('session-window-view', { sessionId, name, url }, { key })` 在 DSH 主窗口右侧栏标签打开）。客户端在 `sidebar.right.pane.tab`（key `dsh-session-window/view`）渲染 `SessionViewSidebarBody`：内嵌同一份 `/window` 页面 iframe，复用全部块/判分/草稿/倒计时逻辑。`.dshview.json` 资源地址由 `sidebarRightTabs.register` 的通配 `*.dshview.json` 认领；标签体调宿主 `open-file`：sidebar 模式内嵌显示，popup-first 模式启动原生窗口并在标签里留「已在独立窗口中打开 / 再次打开窗口」占位；原生启动失败同样回右侧栏。标签 `signal` 因关闭中止时调 `sidebar-closed`，语义同关原生窗口（resolve pending ask、保留草稿/重开）。
- **设置 UI**：设置 → 交互式会话新增「窗口显示位置」单选（弹窗优先（默认）/ 右侧栏优先）、说明「只影响之后打开或重新打开的窗口，已开的窗口不关闭不挪位」、以及「自定义视图目录」输入+保存目录。HTTP 新增 `window-prefs-get` / `window-prefs-set`；`platform-get`/platform 响应同时带 `prefs`。`window-prefs-set` 校验 surface 枚举、viewRoot 必须绝对路径或空。
- **cwd 传递**：`session_view` 工具与 `study_view` 工具从 `exec.agent.session.cwd/header.cwd` 取 cwd，经 `__cwd`/`spec.cwd` 传入 `buildChangedView`；无 cwd 时回退到 `prefs.sessionCwds`（会话上次 cwd）或 `prefs.viewRoot`。`preset-scene` 的 quiz/dashboard/wrongbook-quiz 已传 `context.cwd`（wrongbook-quiz 的 HTTP 入口用本进程 `cwdBySession` 记忆）。
- **自动化测试**：新增 `test/view-files.test.mjs`（分类、文件名、schema、外部编辑刷新、坏文件保护、自定义目录）与 `test/host-view-files.test.mjs`（宿主级：sidebar 模式 show 生成文件、pending 下发 surfaceRequests、loopback `/api/submit` 写回文件、外部编辑经 answers 反映、自定义目录、相对路径拒绝、`open-file` 返回 sidebar URL 且不重复绑定）。session-window 6 个测试文件、preset-scene 4 个测试文件全部通过。
- **真实 DSH 界面验收**（2026-12-23 00:04–00:10，热重载 session-window + preset-scene 后 F5）：设置页出现新控件并可切换；弹窗优先下 `session_view show` 生成 `views/reports/....dshview.json` 并打开原生窗口；切到侧栏优先后 `show` 自动在 DSH 右侧栏打开 iframe、不弹原生窗口；在 iframe 里点选项 B 并点「提交」→ 得 1/1 并写回 `.dshview.json`；右侧栏文件树点击 `views/quizzes/....dshview.json` 命中自定义标签并显示已提交结果；切回弹窗优先后再从文件树点另一个 `.dshview.json` → 原生窗口进程 37836 打开且标签显示「已在独立窗口中打开视图」；已开着的侧栏标签在切换后没有被关闭或移动。测试视图/文件/右侧栏标签均已清理。
- **已知限制**：侧栏自动打开依赖客户端 1.5s 轮询，最多约 1.5s 延迟；侧栏标签里内嵌的是整页 `/window`（不是重写的一份界面），所以视觉上沿用窗口页的头部；`close` 后已开的侧栏标签不会自动关闭（会显示视图已关闭），需手动关闭或重新打开；只认领 `.dshview.json` 视图文件，其他文件仍是 DSH 自带预览；只约束本插件窗口。若热重载，必须同时重载 `include:session-window` 与 `include:preset-scene`（或完整重启 DSH），否则 preset-scene 仍持有旧视图服务、旧场景会话不会绑定新插件。

## 文件归属与清理（v0.43.0，2026-12-23）
- **只管理自己的文件**：通用工具 `session_view` 创建的视图 `owner='session-window'`；通过内部视图服务创建的视图必须由调用方传 `spec.owner`（如 `scene-study`），缺省记为 `external`。**只有 owner=session-window 的视图**才会被自动分配文件、写入和清理；其他 owner 由生成它的插件自己创建/更新/清理文件，session-window 不参与。
- **文档字段**：`.dshview.json` 增加 `owner`、`pinned`。旧的缺失 owner 文档读取时按 `assessment.ext.owner` 推断，否则视为 session-window（兼容用）。
- **自己的文件与清理**：`session-window` 自己的通用视图仍放 `<工作区>/views/<quizzes|surveys|dashboards|reports|others>/`（或自定义 `viewRoot` 下的分类目录）。默认保留最近 **7 天**、每个库根最多 **200 个**：新建自己的视图后自动按规则清理；已固定（pinned）、正在会话中使用的文件跳过；文件删除只删自己 owner 的文件。`pruneOwnViewFiles` 只扫描五个分类目录下 owner=session-window 的文档，不递归插件目录，不碰 `views/plugins/...`。
- **管理入口**：设置 → 交互式会话 增加「通用窗口文件」卡片（仅 session-window 自己的文件）：列表显示标题/分类/大小/时间/是否使用中或已固定；可固定/取消固定、删除（活动视图禁止删）、按规则清理。全局设置页拿不到 sessionId 时汇总 `prefs.sessionCwds` 中所有已知工作区的 `views/` 根 + 自定义 `viewRoot`。
- **HTTP 动作**：`views-files-list`（按 body.sessionId 或全部已知根聚合；返回 root/roots/files/policy）、`views-cleanup`（每根执行 prune）、`view-file-pin`（改 doc.pinned；同步内存视图）、`view-file-delete`（仅未使用且 owner=session-window）。`view-file-*` 会在允许的根目录经 `scanOwnViewFiles` 定位，不能删非本插件文件。
- **不碰业务插件文件**：`preset-scene` 的 view-service `show` 传 `owner:'scene-study'`；其文件由 preset-scene 的 `host/study-view-files.js` 管理，存 `<工作区>/views/plugins/scene-study/<category>/`，保留 30 天 / 每根最多 50 份，新增 `study_view` quiz/dashboard/wrongbook-quiz 返回 file/filePath，交卷与自评由 study-engine 写回，设置→场景增加「学习视图文件」摘要与清理按钮/HTTP `study-view-files-summary`/`study-view-files-clean`。session-window 的扫描/清理不会触及该目录。
- **自动化**：`session-window` 6 个测试文件通过（`view-files.test.mjs` 增加 owner/固定/活跃/超龄/超量/插件文件保护；`host-view-files.test.mjs` 增加 own manager API、活跃禁删、孤儿清理、owner=scene-study 经 view-service 不生成文件）；`preset-scene` 5 个测试文件通过（新增 `study-view-files.test.mjs`：quiz 文件 owner、交卷/自评回写、dashboard 文件、清理摘要、50 份上限；原有 4 个仍过）。
- **运行时验收（v0.43.0）**：重载 session-window + preset-scene、F5 后，`session_view show` 生成 `views/reports/20261223-v0.43-归属探针-309283.dshview.json`（doc.owner=session-window、state.owner=session-window）；打开「设置→交互式会话」可见新「通用窗口文件」卡片并列出该文件（显示“使用中”），点「固定」后按钮变为「取消固定」、文件 doc.pinned 更新。测试后已关闭视图并删除测试文件与空 views 目录。`scene-study` 的文件写入/隔离由自动化（模拟 viewService）覆盖，未再新建真实场景会话点验。

## 表格/图表交互 + 导出打印 + 接口（v0.44.0，2026-12-23）
- **共享数据层 `web/data-ops.js`**（无 DOM/Node 依赖，窗口页与宿主共用）：`queryTable(block,{sort:{key,dir},filters:[{key,op,value}],offset,limit})` 返回 `{columns,rows,totalRows,matchedRows,returned,offset,limit,sort,filters}`；`filters` 多条 AND，op 支持 `contains/eq/neq/gt/gte/lt/lte/in/empty/not_empty`；数值列比较按数字；排序稳定；`parseTableFilterInput(col, raw)` 给 UI 紧凑筛选框用（文本包含；数字列 `= != > >= < <=` 加数字，否则按文本包含）；`toCSV(block, rows)` 输出带 UTF-8 BOM、CRLF、双引号转义。窗口脚本改为 ES module（`window.html` `<script type="module">`，本地 server 增发 `/assets/data-ops.js`）。
- **表格 UI**：表头点击循环 升序→降序→取消；每列第二行筛选框（输入时不整页重绘、不丢焦点）；工具条状态「共 N 行」/「显示 X / Y 行（已筛选）」+「导出 CSV」按钮（导出当前筛选/排序后的行）；空结果提示；排序状态由窗口本地 `tableState` 保存（reload 重置）。
- **图表交互**：`bar/line/area` 图例改成可点击按钮（`aria-pressed`），可隐藏/显示系列，y 轴按可见系列重算；悬停显示跟随焦点的 tooltip（标签 + 各可见系列值/单位）与十字虚线；`pie` 扇区与图例行可点击突出显示（其余变淡、`aria-pressed`），再点取消。均为本地显示状态（不写回视图）。
- **导出/打印 UI**：每个视图头部工具栏：`打印`（`window.print()` + `@media print` 样式：隐藏标题栏/底栏/工具栏/筛选框/答题卡，表格展开、避免行内断页）、`导出 HTML`、`导出 JSON`；表格卡片 `导出 CSV`。窗口通过 `POST /api/export?token=&session=&view=`（本地 server，token 校验）取 `{format,filename,mime,content,...}`，Blob 下载并 toast 提示；失败 toast 显示原因。
- **工具接口**（`ACTIONS` 增 `table-query`、`export`；`TOOL_DESCRIPTION`/`PARAMETERS` 同步）：
  - `session_view action:"table-query"`：`name` 必填；`table`（1 基表格序号，默认 1）或 `block`（0 基 blocks 索引）；`sort`、`filters`、`offset`、`limit` 同共享查询；返回 `columns, rows, totalRows, matchedRows, returned, offset, limit, sort, filters, blockIndex, table, tableCount, caption, file/filePath`。只读不改视图。
  - `session_view action:"export"`：`name`、`format:"csv"|"json"|"html"` 必填。`csv` 必须选定一个表格（`table`/`block`），按传入的 `sort/filters/offset/limit` 导出筛选排序后的行；`json` 默认导出整视图快照（`format:"dsh.session-view-export"`），若带 `table`/`block` 则为该表格查询结果（`dsh.session-table-query`）；`html` 为整视图打印就绪页面（标题/副标题/全部块；表格/图表转成静态数据表）。`path` 可选：绝对/相对工作区的文件或目录（以分隔符结尾或已存在目录）；默认 `<工作区>/exports/session-window/<标题>-<YYYYMMDD-HHmmss>.<ext>`；返回 `file/filePath/bytes` 与表格导出的 rows/matchedRows/totalRows。
- **内部 view-service v3**：新增 `queryTable(sessionId, name, options)`（同工具表格查询结果）与 `exportView(sessionId, name, options)`（返回 `{ok,format,filename,mime,content,bytes,...}` artifact，不落盘；落盘由调用方决定）；`VIEW_SERVICE_VERSION=3`；宿主在创建 view-service 时注入查询/导出函数。
- **平台 CAPABILITIES**：新增 action `table-query`、`export`；`table`/`bar`/`line`/`area`/`pie` 描述更新；总数 33→35（`platform.test.mjs` 已更新）。
- **导出模块 `host/view-export.js`**：`selectTable/queryViewTable/buildExport/renderViewHtml/writeExportArtifact`；HTML 转义防注入；`writeExportArtifact` 创建目录写 UTF-8 文件并返回 `file`（工作区内相对）/`filePath`/`bytes`。
- **测试**：session-window 7 个测试文件通过（新增 `test/data-ops.test.mjs` 覆盖排序、10 种筛选、分页、输入解析、CSV 引号/BOM、三种导出与路径；`host-view-files.test.mjs` 追加真实工具 `table-query`/`export`、两格式 JSON、默认/显式导出路径、view-service v3 查询/导出、本地 `/api/export`；`platform.test.mjs` 33→35；`view-service.test.mjs` 仍通过）。
- **真实 DSH 窗口验收（v0.44.0）**：重载 session-window + preset-scene、F5 后 `session_view show` 打开原生探针窗口（标题「v0.44 表格与图表交互探针 · 会话视窗」，pid 1612，宽 962 高 921 截图）；可见工具栏「打印 / 导出 HTML / 导出 JSON」、表格工具条「共 4 行 / 导出 CSV」、三列筛选框、柱状图图例按钮、饼图图例按钮。用 UI Automation 实测：点「金额（万元）」表头 → 行按 5,10,20,30 升序；再点 → 30,20,10,5 降序；筛选框 `setValue('>10')` → 状态变「显示 2 / 4 行（已筛选）」，只剩 华东30、华南20；点图例「线上」→ 其 `aria-pressed` true→false、提示改为「显示系列：线上」；点饼图「华东 35 万元 · 54%」→ `aria-pressed` true、提示「取消突出显示」。工具栏图标由 emoji 改为内联 SVG 后 F5 再验按钮仍为「打印 / 导出 HTML / 导出 JSON / 导出 CSV」。测试后关闭探针视图并删除我们生成的 `views/dashboards/...` 探针文件（保留了另一个会话的「插件更新体检」视图文件）。
- **未实测**：没有在真实窗口点「导出 CSV/HTML/JSON」触发系统下载保存对话框，也没有打开打印对话框或检查打印预览；这两条由 `/api/export` 集成测试 + UI 按钮存在性覆盖。图表 tooltip 悬停未用自动化实测（仅图例/饼图点击测过）。`window.print()` 在右边栏 iframe 中的系统打印布局未点验。

## v0.44.1：弹窗优先时点视图文件不在右侧栏留提示（2026-12-23）
- 现象：弹窗优先模式下点 `.dshview.json` 文件链接/文件树，DSH 会先为资源打开一个右侧栏 tab；旧实现由这个 tab 调宿主弹原生窗口后，在右侧栏留下「已在独立窗口中打开视图…」+「再次打开窗口」的占位提示，用户觉得没必要、影响体验。
- 修复：`pending` 响应增带 `prefs`（surface/viewRoot）；客户端 `PendingDock` 轮询时缓存 `surfaceBridge.prefs`，设置页 `readPlatform` 也会即时更新缓存。`SessionViewSidebarBody` 处理资源文件（非 content URL）时先判断显示模式（缓存没有就调 `window-prefs-get`）：
  - **popup-first**：立即在后台调用宿主 `open-file`（弹原生窗口），同时调用 `tab.actions.close()` 关闭这个临时资源 tab；不再渲染占位提示（等待态返回 null，避免闪烁文字）。若原生启动失败，宿主返回 `surface:'sidebar'` + url，客户端再用 `surfaceBridge.open` 重新开成带 iframe 的内容 tab 兜底（不丢兜底路径）。
  - **sidebar**：保持原行为，`open-file` 返回 url 后渲染 iframe；失败仍显示错误。
  - 只有 `tab.actions.close()` 不可用时才回落旧的原生占位提示。
- 测试/验收：`host-view-files.test.mjs` 断言 `pending.body.prefs.surface === 'sidebar'`；session-window 7 个测试文件通过。真实窗口：在弹窗优先下从右侧栏「文件」树点击 `v0.44-文件直开探针` 的 `.dshview.json`，约 3 秒后检查右侧栏只剩「文件」tab，没有「已在独立窗口中打开视图 / 再次打开窗口 / 正在打开视图」文字，也没有新增资源 tab；原生窗口 `v0.44 文件直开探针 · 会话视窗`（pid 22988）正常打开。关闭「文件」tab 后右侧栏自动收起；探针视图/文件已清理，其他会话的视图文件未动。说明：DSH 的公开接口没有「打开前拦截」，所以文件点击时仍会由 DSH 先创建这个资源 tab 一瞬间，随后由插件关闭；无法从公开 API 完全阻止它创建。

## 原生幻灯片与折叠面板（v0.45.0，2026-12-24）
- **方向调整**：按用户要求，交互式窗口不追求复刻 Office/WPS 原始外观，而是把 Word/PPT 的表达能力做成 DSH 原生块——内容/结构/逻辑优先，渲染与交互适配 DSH；WPS COM 路线不再作为默认方案。
- **新块 `slides`**：`slides{title?, subtitle?, slides:[{title?, subtitle?, blocks?:[静态展示块], notes?}]}`，1–80 页（v0.54 起；原 40 页）。窗口内渲染原生幻灯片：左侧缩略图列表、顶部页码/上一页下一页/全屏按钮；`←/→/Home/End` 翻页（全屏时全局生效），`Esc` 退出全屏；`notes` 以「演讲者备注」折叠区显示；页面内可放 heading/text/markdown/note/quote/code/stats/table/bar/line/area/pie/steps/timeline/matrix/tree/progress/checklist/image 等静态块。**不能**嵌 `choice/input/judge/match` 交互题或嵌套 `slides/accordion`，也不能用交互块 id 判分（交互题仍需放顶层）。
- **新块 `accordion`**：`accordion{items:[{title,text?,blocks?,open?}]}`，1–20 项；原生 `<details>` 折叠，可含静态展示块；`open:true` 默认展开。
- **嵌套规则**：`blocks` 在 host `normalizeNestedDisplayBlocks` 中先拦截交互题与递归容器，再递归归一化；图片仍走 `materializeMediaValue` 自动缓存；嵌套图表/表格可交互（排序、筛选、图例开关），但表格的 CSV 导出按钮只在顶层显示（API `export` 仍只选顶层表格）。
- **导出/打印**：`view-export.js` 的 HTML 导出把 slides 逐页输出为 `<section class="slide">`（打印分页）、accordion 输出 `<details>`；JSON 原样包含嵌套 blocks；打印样式隐藏幻灯片导航/缩略图/备注，仅输出当前页的 slide-canvas。文本子集由 web/data-ops 共享。
- **能力表**：platform `CAPABILITIES` 新增 `slides`、`accordion`（35→37）；`blocks.test.mjs` 增删改校验覆盖；`data-ops.test.mjs` 增 slides/accordion HTML 输出断言；全部 7 个 session-window 测试文件通过。
- **真实验收（v0.45.0）**：重载后 `session_view show` 创建探针（slides×1 三页 + accordion×2 项）→ 原生窗口截图确认：第 1 页显示步骤、左侧 3 个缩略图、页码 1/3；点击下一页 → 2/3，第 2 页显示 stats + 嵌套柱状图（图例交互保留）+ 嵌套表格；点击缩略图第 3 页 → 3/3，显示 checklist 与「演讲者备注」折叠；点击全屏按钮 → deck 铺满窗口；按 Esc 退出全屏；点击折叠项「展开看嵌套步骤」→ 箭头变展开状态（内容在下方可滚动）。测试后关闭视图，删除本会话探针文件；其他会话视图文件保留。
- **尚未做（下一阶段）**：`.docx/.pptx` → 原生块的导入器（文字/标题/列表/表格/图片/图表/SmartArt→原生结构、旧 .doc/.ppt 经 LibreOffice 先转格式）、公式/复杂图形等更细映射、以及动画/音视频/宏等“活对象”。目前只完成了原生表达层的 `slides`/`accordion` 两块。

## Word/PPT 导入成原生块（v0.46.0，2026-12-24）
- **入口**：`session_view action:"import"`；`path` 必填（`.docx`/`.pptx`；相对路径相对会话工作区），`name` 可省略（默认文件名）、`title` 可省略（默认核心属性 title / 首个标题 / 幻灯片首页标题）、`subtitle`/`window`/`width`/`height` 可传。返回 `{ok,action:"import",name,title,revision,blocks,kinds,window,file,filePath,sourcePath,kind,warnings}`。
- **实现**：`host/office-import.js` 定位 DSH 自带 Python（`DSH_PYTHON` 或 `<DSH_HOME>/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe`；回退 `python/python3`）并调用 `host/office_import.py`；Python 用 python-docx / python-pptx 只读提取；嵌入图片写入私有临时目录，交给 `normalizeOrThrow` 的 `materializeMediaValue` 复制进插件媒体缓存后，`host.js` 在 finally 删除临时目录。源文档不修改。
- **Word 映射**：Title/Heading 1–3 → `heading` level 1–3；正文段落 → `text`，有粗体/斜体/超链接时 → `markdown`（转义后保留 `**`/`*`/链接）；List Bullet/List Number 或带 numPr → `markdown` 列表；Quote 样式 → `quote`；Word 表格 → 原生 `table`（首行表头、列数上限 30、行数上限 500、全数字列标为 number，可排序/筛选/导出）；内嵌图片（PNG/JPEG/WebP/GIF/BMP，单张≤20MB、总计≤160MB；v0.54 起，原 9/32MB）→ `image`；嵌入图表（bar/line/area/pie OOXML chart parts，按段落位置插入）→ 原生图表；暂不支持的图表类型转数据表；相邻 `text` 段落合并（5000 字以内）；总块数超过 200 时报错并提示拆分。
- **PPT 映射**：每份演示 → 一个或多个 `slides` 块（每块最多 80 页，超出自动分块并加「（续）」；v0.54 起，原 40 页）；每页标题占位符 → slide.title，真正的 SUBTITLE 占位符 → slide.subtitle；正文占位符/文本框 → `markdown` 项目列表（检测到项目符号/多段落）或 `text`；形状分组递归；图片 → `image`；表格 → `table`；图表 → 原生 bar/line/area/pie（按图表类型；不支持类型 → 数据表；最多 8 系列、80 分类、饼图 24 项）；`has_notes_slide` → slide.notes（窗口里「演讲者备注」折叠）；忽略母版/版式装饰、页码/日期/页脚占位符与 SmartArt/动画/切换/嵌入音视频。
- **限制**：仅 `.docx`/`.pptx`（老式 `.doc/.ppt` 返回明确错误，未接 officeKit 转换）；不保留字体、颜色、页眉页脚、脚注、批注、修订、分栏、复杂版式/公式/SmartArt；Word 图表按段落关系插入（无关系时追加到末尾），图表 XML 解析器已用 PPTX 生成的 bar chart XML 单测，未用真实 Word 图表文件点验；图片超过限制或格式不支持时跳过并写入 warnings。
- **测试**：新增 `test/host-office-import.test.mjs`（自动生成含标题/粗斜体/项目与编号列表/引用/图片/表格的 docx 与含标题/副标题/要点/备注/柱状图/图片/表格的 pptx，走 `session_view action:"import"` 端到端；验证写入原生块、图片进 `/media/`、导入表格可被 `table-query` 排序筛选、PPT 生成 slides 且嵌套内容正确、缺文件/老式 `.doc`/缺 path 报错）。session-window 8 个测试文件全部通过。
- **真实 DSH 验收（v0.46.0）**：重载后 `session_view action:"import"` 导入临时 sample.docx → 返回 `kinds:"heading×3，markdown×3，quote×1，image×1，table×1"`；窗口截图确认粗斜体、项目/编号列表、引用、图片、表格渲染。导入 sample.pptx → `kinds:"slides×1"`；窗口截图确认第 1 页封面标题+副标题、点下一页到第 2 页显示「核心要点」+3 条要点+「演讲者备注」折叠、到第 3 页显示标题 + 原生柱状图（线上/线下两系列）+ 图片 + 表格。测试窗口已关闭，两个探针视图文件已删除，临时样例已清理，其他会话视图文件未动。

## 老式 .doc/.ppt 导入：经 DSH 自带 officeKit 预转换（v0.47.0，2026-12-24）
- `session_view action:"import"` 现在接受 `.doc/.docx/.ppt/.pptx`。对 `.doc`/`.ppt`，`host/office-import.js` 调用宿主 Cordis 服务 `ctx.get('officeKit')` 的 `convertTo({extension:'doc'|'ppt', format:'docx'|'pptx', source, output:{owner:sessionId,name}})` 先转换为现代格式；输出保存在 officeKit 的私有输出存储（其自身保留/清理），再用 python-docx/python-pptx 读取转换后的文件。不依赖 WPS。
  - `source`：`{key:'session-window-import:'+小写路径+':'+mtime+'-'+size, version, bytes, read(signal,maxBytes)=>{bytes:Uint8Array,version}}`；超过 maxBytes 抛错。`output.owner=sessionId`，`output.name=basename+'.docx'|'.pptx'`。
  - 若 officeKit 不可用/转换失败，报错「老式 .doc/.ppt 需要 DSH 自带的 LibreOffice（officeKit）…」或「无法…预转换」；不会退回 WPS。源文件不修改。
- 返回新增 `sourceFormat`（原扩展名 `doc/docx/ppt/pptx`）与 `converted`（布尔）；`kind` 是解析后的实际类型（`docx`/`pptx`）。`name` 默认仍取源文件名。
- `host.js` 的 `.doc/.ppt` 检查改为允许四种扩展；TOOL_DESCRIPTION/path 描述更新；platform action `import` 描述更新，能力数仍 38（仅改描述）。
- **测试**：`host-office-import.test.mjs` 新增 fake officeKit 路径——断言 `.doc`→请求 `extension:'doc',format:'docx',output.name:'legacy.docx'`、`.ppt`→`extension:'ppt',format:'pptx',output.name:'legacy.pptx'`、`source.read()` 返回版本/字节、`output.owner` 为会话 id；转换后的文件导入成功，返回 `sourceFormat/converted` 及正确内容。无 officeKit 时 `.doc` 报错、`.txt` 被拒。8 个 session-window 测试文件全部通过。
- **真实 DSH 验收（v0.47.0）**：重载后（热重载即可，无需 F5）用 WPS COM 只作为夹具生成器生成了临时 `legacy.doc` 与 `legacy.ppt`（源样例仅用于测试，已删除）→ `session_view action:"import"` 导入：
  - `.doc`：`kind:"docx", sourceFormat:"doc", converted:true, blocks:1, kinds:"text×1"`；视图内容 `旧版 Word 文档测试 / 这是 .doc 格式内容。` 完整保留。
  - `.ppt`：`kind:"pptx", sourceFormat:"ppt", converted:true, blocks:1, kinds:"slides×1"`；唯一一页含 text 块 `旧版 PPT 文档测试`（该测试 PPT 是空白版式+一个文本框，转出的 core title 为「空白演示」，views/title 显示为空白演示但内容存在）。
  - 两个探针已关闭/删除；临时夹具已删；WPS 自动化进程无遗留（仅有用户原有 WPS 后台/窗口进程）。测试不依赖 WPS；WPS 只用于这次人工生成旧格式夹具。

## 导入映射深化：嵌套列表、链接、文本框、脚注/批注与缺口警告（v0.48.0，2026-12-24）
- **Word 超链接**：`paragraph_markdown` 改为遍历 `w:p` 的 XML 子元素（不再依赖 python-docx 不存在的 `Run.hyperlink`）；`w:hyperlink` 的 r:id 通过文档关系解析外部地址 → `[文本](url)`；普通/列表段落都保留粗体、斜体、链接。
- **嵌套列表**：Word 列表层级由 `numPr.ilvl` 或样式名末尾数字（List Bullet 2 等）得到，输出缩进 `'  '×level + '- '|'1. '` Markdown；`web/window.js` 的 `renderMarkdown` 升级为递归 `parseList`，按缩进生成嵌套 `<ul>/<ol>`（支持项目与编号混合嵌套），CSS 增加子列表间距与二级圆点。原平级列表行为不变。
- **Word 文本框/形状文字**：`w:txbxContent` 内各 `w:p` 的文字拼接为 `note`（tone info）块，位于对应段落其后；同一文本去重（避免 Choice/Fallback 双份）；段落中的图片/图表扫描也覆盖文本框内 blip/chart。
- **Word 脚注/批注**：`import_docx` 直接读 docx zip 的 `word/footnotes.xml` 与 `word/comments.xml`，在引用所在段落（`w:footnoteReference` / `w:commentReference`）后追加 `note` 块：`脚注：…` / `批注（作者）：…`；重复引用去重。读取失败仅警告。
- **PPT 缺口警告**：每页扫描 `m:oMath`（公式）与 `dgm:relIds`（SmartArt/图示），发现时写 warnings「第 N 页：…暂未原生提取」；PPT 形状递归/图表/表格/图片/备注逻辑不变。
- **测试**：`host-office-import.test.mjs` 生成 fixture 增加：真实超链接段落、`List Bullet 2` 子项、注入的 `w:txbxContent` 文本框、zip 注入的 footnotes.xml（脚注内容）与 comments.xml（作者 测试老师 / 批注内容）及正文引用；断言 markdown 含 `[示例链接](https://example.com/lesson)`、`  - 子级要点`、note 含文本框/脚注/批注文字。全部 8 个 session-window 测试通过。
- **真实文档**：`session_view action:"import"` 导入一份真实 Word 文档（`.docx`）→ 33 块（`markdown×21，text×12`），粗体标题/自序以 Markdown 保留，无 warnings；探针视图/文件已清理。该文档未含嵌套列表/脚注，所以这些细节由自动化 fixture 覆盖。
- **仍未做**：公式与 SmartArt 目前只警告、未原生提取或图片兜底；脚注/批注以普通 note 文本呈现，不保留编号/气泡样式；Word 修订、分栏、页眉页脚、颜色/字体样式仍忽略（样式保真按用户决定交给上层插件）。

## 复杂对象兜底：公式/SmartArt 的原版页面快照（v0.49.0，2026-12-24）
- **触发**：`office_import.py` 继续检测 Word 的 `m:oMath`/`dgm:relIds` 与 PPT 每页的同样标记；不再只给 warning，还返回 `fallback` 元数据（Word：`{wordPages:true,reasons:[…]}`；PPT：`{slides:[{number,reasons:[…]}]}`）。
- **图片渲染**：`host/office-import.js` 新增 `renderFallbackPngs`，通过 `ctx.get('officeKit').renderImages({extension: 原扩展名, source, pages?, dpi:144, maxImages, maxPixels:8388608, maxDimension:4096, maxBytes:32MiB})` 渲染原版页面/幻灯片 PNG，写入本次导入的临时图片目录，再由 `materializeMediaValue` 复制到 `/media/` 缓存（临时目录导入后清理）。`officeKitSource` 重构为 converter 与 renderer 共用。
- **PPT**：对 `fallback.slides` 中最多前 20 页请求原版快照，把对应图片块**追加到对应 slide.blocks 末尾**：`{type:'image', src, alt:'原版页面快照 · 第 N 页（公式/SmartArt）', caption:'原版快照兜底（… 暂未原生提取）'}`。原有原生文字/图表/表格保留；快照只兜底缺失的视觉部分。`fallbackPages` 返回成功页面号。
- **Word**：检测到公式/SmartArt 时尝试用 officeKit 把整份文档渲染为原版页面 PNG（最多 20 页；超过会由 officeKit 拒绝并只 warning）；成功则追加一个顶层 `slides` 块「原版页面快照（公式/SmartArt 兜底）」——每页一张图片（独立缩略图/翻页）。正文的原生块仍保留在前面。注意：Word 是整份文档页快照，不是按对象局部裁剪。
- **失败**：officeKit 不可用/渲染失败/页数超限时，在 `warnings` 明确说明，导入本身仍成功（原生文字/表格等仍可用）。`fallbackPages` 为空。老格式 `.doc/.ppt` 的 fallback 使用原文件与原始扩展名渲染。
- **工具返回**：import 结果新增 `fallbackPages`（数组）；warnings 保留原始「暂未原生提取」提示。
- **测试**：`host-office-import.test.mjs` 生成的 docx/pptx 夹具通过 zip 注入 OMML `m:oMath`；fake officeKit 增 `renderImages` 断言（extension/pages/source.read），验证：Word 导入自动追加 slides 快照块、PPT slide3 末尾追加原版快照图片、图片 src 进 `/media/`、fallbackPages 含页面号、warnings 含「公式」；legacy `.doc/.ppt` 的 fake conversion+fallback 组合也通过。8 个测试文件全部通过。
- **真实 DSH 验收（v0.49.0）**：构造公式标记 docx/pptx（仅作触发夹具）→ 真实 officeKit renderImages 成功：
  - Word：`kinds:"heading×1，text×1，slides×1"`, `fallbackPages:[1]`；生成的视图含「原版页面快照（公式 兜底）」页及 `/media/…png`。
  - PPT：`kinds:"slides×1"`, `fallbackPages:[1]`；slide.blocks = [text, image]，image alt「原版页面快照 · 第 1 页（公式）」、caption「原版快照兜底（公式 暂未原生提取）」；原生窗口截图确认文字下方显示整页原版快照图片。
  - 探针已关闭/删除、临时夹具清理。
- **说明**：夹具里的 oMath 是最小合成 XML 标记（用于触发路径），LibreOffice 快照未真正显示公式本体；真实公式/SmartArt 的原版快照保真度未单独点验。SmartArt/公式仍然不是原生可交互对象，只是静态图片兜底；Word fallback 目前上限 20 页，超过仅 warning。

## 原生公式块 + OMML→MathML（v0.50.0，2026-12-24）
- **新块 `formula`**：`formula{mathml?, text?, caption?}`；至少给 mathml 或 text 之一（mathml ≤30000 字符、text ≤4000）。窗口用 Chromium 原生 MathML 渲染：`renderFormula` 用 `DOMParser` 解析 XML，但只复制白名单内 MathML 标签（`math/mrow/mi/mn/mo/mtext/ms/mfrac/msqrt/mroot/msup/msub/msubsup/munder/mover/munderover/mmultiscripts/mtable/mtr/mtd/...`）与白名单属性（`display/mathvariant/fence/...`；不含 href/事件属性），节点用 `createElementNS('http://www.w3.org/1998/Math/MathML')` 重建，HTML/脚本注入不会进入 DOM；解析/渲染失败回退显示 text；caption 作为说明；`aria-label` 用 text。CSS `.formula-block` 给出卡片式居中排版，`<math>` 使用 Cambria Math/Times 字体。块可放在 slides/accordion 的静态子块里。
- **OMML→MathML 转换器**（`host/office_import.py`）：`omml_to_mathml` 尽力保持结构——`m:r`→`mtext`、`m:f`→`mfrac`、`m:sSup/sSub/sSubSup`→`msup/msub/msubsup`、`m:rad`→`msqrt/mroot`、`m:d`→括号 `mrow/mo`、`m:nary`（∑/∫ 等，上下标）→`munderover`、`m:func`、`m:limLow/limUpp`→`munder/mover`、`m:bar`、`m:acc`、`m:groupChr`、`m:box/borderBox/phant` 解包、`m:eqArr`/`m:m`→`mtable`；未知包装尽量递归保留子内容。`formula_block_from_omml` 输出 `<math display="block"><mrow>…</mrow></math>` + `text`（`m:t` 拼接的回退/无障碍文本）。复杂公式可能退化。
- **导入集成**：Word 每个段落收集 `m:oMath`（含文本框内）追加 `formula` 块；PPT 每页在形状处理后把 slide XML 的 `m:oMath` 转成 `formula` 块追加在页内。转换成功不再触发公式快照兜底；转换失败仍计入 fallback reasons「公式」；SmartArt 仍走 v0.49 的 officeKit 原版快照兜底（Word 整页 slides、PPT 页内 image）。
- **导出/HTML**：`view-export.js` 的公式块输出 `<div class="formula">text</div>`（HTML 转义；导出不使用 mathml，避免不可信 XML 进入导出；打印/导出保留可读文本与 caption）。`BLOCK_GUIDE`、platform CAPABILITIES（38→39，含 formula）已更新。
- **测试**：`test/blocks.test.mjs` 增 formula 校验（slides 内嵌套、仅 text、空值拒绝）；`data-ops.test.mjs` 增 formula HTML 转义断言；`host-office-import.test.mjs` 夹具注入真实结构 OMML（Word `E=mc^2`、PPT `x+y=z`）→ 断言导入为 formula 块、text/mathml 正确；另注入 `dgm:relIds` 触发 SmartArt 兜底（fake officeKit.renderImages），断言 Word slides 快照块/PPT 页尾快照仍生效；legacy 组合仍通过。全部 8 个测试文件通过。
- **真实 DSH 验收（v0.50.0）**：构造 Word 夹具含真实 OMML 分式/上标/求和（`(a+b)/c + x^2 = ∑_{i=1}^{n} i`）→ `session_view action:"import"` 得到 `kinds:"heading×1，text×1，formula×1"`, `warnings:[]`, `fallbackPages:[]`；原生窗口截图确认公式按行排版渲染（分式上下结构、上标、求和上下限），不是图片/纯文本回退。初版 MathML 未包 `<mrow>` 导致 Chromium 把分式撑满一行、后续项换行；修正为 `<math><mrow>…</mrow></math>` 后重导入截图正常。探针视图/夹具已删除。
- **说明**：Python 侧公式转换已用分式/上标/根式/求和 XML 单测；PPT 内嵌真实公式只做了最小 `m:oMath` 夹具转换测试（`x+y=z`），未拿真实带复杂公式的 PPT/Word 点验排版；MathML 渲染依赖 Chromium 内建 MathML Core（当前 Electron 已实测）；HTML 导出不嵌 MathML，仅文本回退；SmartArt 仍只是快照兜底，未解析为原生树/步骤。

## 新增原生表达块：标签页 `tabs` 与图片画廊 `gallery`（v0.51.0，2026-12-24）
- **`tabs{tabs:[{title, text?, blocks?, active?:boolean}], }`**：1–20 个标签页；每项 `title` 必填，`text` 与 `blocks` 至少给一个；`blocks` 只能放静态展示块（不能放交互题，也不能嵌套 slides/accordion/tabs）。`active:true` 指定默认标签（默认第一个）。窗口 `renderTabs`：role=tablist/tab/tabpanel、选中态按钮、点击切换、键盘 ArrowLeft/ArrowRight/Home/End 切换并聚焦；每窗口状态 `tabSelected` Map，viewKey 切换/重渲染时重置默认；嵌套静态块用独立 key 渲染。CSS `.tabs/.tabs-nav/.tab-btn/.tab-panel`。
- **`gallery{items:[图片...], columns?:1–6, caption?}`**：1–24 张图（每项沿用 `normalizeImage`：路径字符串或 `{src,alt?,caption?}`），`columns` 可固定 1–6 列，默认自适应网格；`renderGallery` 复用现有 `renderImageFigure`，因此点击图片会打开现有 image lightbox（Esc/点遮罩关闭），保留 alt/失败占位/说明；CSS `.gallery/.gallery-grid/.gallery-item/.gallery-caption`，小屏 120px 最小列宽，打印样式。
- **嵌套限制**：`normalizeNestedDisplayBlocks` 现在同时禁止 slides/accordion/tabs 互相嵌套；gallery/formula 等静态块可放入它们的 blocks。BLOCK_GUIDE 补充两条说明；platform CAPABILITIES 39→41（新增 tabs/gallery，均 available）。
- **HTML 导出**：`tabs` 展开为 `.tabs-export` 下每个标签的标题+文字+嵌套块（打印保留全部内容）；`gallery` 导出为 `.gallery-export` 图片说明占位（沿用现有 image 导出不嵌入二进制图片策略）+ caption，全部转义。
- **测试**：`blocks.test.mjs` 覆盖 tabs 嵌套 formula/gallery、默认 active、空 tabs/空标签/active 非布尔/嵌套 tabs 拒绝、gallery 空/列数越界/单图；`data-ops.test.mjs` 断言 tabs/gallery 导出 HTML 转义与占位说明；platform.test 计数 41 且 tabs/gallery 可用；全部 8 个测试文件通过。
- **真实 DSH 验收（v0.51.0）**：重载 session-window + F5 后 `session_view action:"show"` 创建探针视图（tabs：概览文字 / 公式与图集含 formula+2 图 gallery columns:2）；cua 截图确认标签栏、默认选中「公式与图集」的图片网格与说明；点击「概览」切到文字页，再点回并点击第一张图，截图确认图片放大 lightbox（蓝色图 + 说明「图一：蓝色」）。探针视图/临时图片已清理。
- **说明**：本版未做 SmartArt 原生解析（仍沿用 v0.49 原版快照兜底）；导入器暂未自动把连续图片合成 gallery（可作为后续改进）。gallery 的 HTML 导出与 image 一样为文字占位、不内嵌图片。

## 导入器：连续图片自动合并为画廊（v0.52.0，2026-12-24）
- `host/office_import.py` 新增 `group_images_as_galleries(blocks)`：把**相邻的 2 张及以上 image 块**合成一个 `gallery{items:[{src,alt?,caption?}],}`（保持原顺序；单张 image 保持原样；不加虚假 caption/columns，交给窗口自适应网格）。`normalizeImage` 会把 items 的 src 一并 materialize 到 `/media/`。
- Word：在合并相邻纯文本段之后、200 块上限检查之前应用；因此在 Word 中连续插入的多张图片（哪怕分布在不同段落）会合成一个画廊。PPT：每页在形状提取 + 公式转换之后应用（在 60 块/页截断检查之前），同页连续图片会合成画廊；单独图片不变。
- 注意：fallback 图片是在导入后由 host 追加到页尾/Word 顶层 slides 块，不参与 gallery 合并；公式块会切断图片的相邻关系（图片-公式-图片仍各自为 image）。
- **测试**：`host-office-import.test.mjs` 的 Word 夹具在表格之后连续加两张图片；断言导入后的 view 含 `gallery` 块（2 items）、每个 item.src 进 `/media/`，原有单图仍是 `image`；PPT/旧格式/公式/快照断言不变。全部 8 个测试文件通过。
- **真实 DSH 验收（v0.52.0）**：重载 session-window 后生成一个临时 Word（标题、说明文字、连续两张图片、后续文字）→ `session_view action:"import"` → `blocks:4`, `kinds:"heading×1，text×2，gallery×1"`, `warnings:[]`, `fallbackPages:[]`；探针已关闭/删除、临时夹具清理。
- **限制**：只合并直接相邻的 image 块；图片之间夹文字/表格不会被拆分重排；不识别原文档的列数/排版；gallery 的 HTML 导出仍为文字占位（同 image 策略）。

## HTML 导出自包含图片（v0.53.0，2026-12-24）
- **内嵌图片**：`host/view-export.js` 的 `renderViewHtml(view, options)` 新增 `options.mediaDir`（默认不提供=旧行为文字占位）。当提供 `mediaDir` 且 `embedImages !== false` 时，`image` 块与 `gallery` 项（包括嵌套在 slides/accordion/tabs 里的）只要 `src` 是 `/media/<64位sha256>.<png|jpg|jpeg|webp|gif|bmp>`，就从 mediaDir 读取并转成 `data:image/...;base64,...` 写入 `<img class="export-image">`；alt/caption 照常 HTML 转义；图片缓存按文件去重读取（同一图多次出现复用同一 data URL 字符串），不嵌入任意本地路径/远程 URL，文件名严格白名单避免目录穿越。
- **上限与回退**：单张原始字节 ≤10MB、整份导出累计 ≤32MB（`options.maxImageBytes/maxTotalBytes` 可覆盖，或 `embedImages:false` 强制占位）；超过/文件不存在/名称不合法时输出 `[图片：alt]（请在窗口中查看）` 文字占位，不影响其它块导出。base64 字符串会比原始字节约 +33%；超限会明确回退而不是产出半截 data URL。
- **所有导出入口接入 mediaDir**：`host.js` 的 tool `export`、窗口下载按钮走 localServer `/api/export`（`exportView`）、`view-service.exportView`（`exportViewArtifact`）都把宿主 `mediaDir` 传给 buildExport（调用方不能覆盖成别的目录）；`buildExport(view, options)` 将 options 传给 `renderViewHtml`。导出的 CSS 增加 `.figure`、`.gallery-export` 图片/图注样式，打印分页与现有版式语义不变。
- **测试**：`test/data-ops.test.mjs` 在临时目录写 fake `/media/<hash>.png` → `renderViewHtml(view,{mediaDir})` 与 `buildExport(...,{format:'html',mediaDir})` 断言 data URL/alt 转义/figcaption；缺失缓存回退文字占位；不传 mediaDir、`embedImages:false`、`maxImageBytes:4`、`/media/../../secret.png` 均不产生 data URL；全部 8 个测试文件通过。
- **真实 DSH 验收（v0.53.0）**：重载 session-window 后对已保存的《抗癌方剂》视图执行 `session_view action:"export" format:"html" path:"…\\抗癌方剂.html"` → 成功，`bytes:1693239`；读取产物核对：`data:image/` 5 处、`<img class="export-image">` 5 个、`请在窗口中查看` 占位 0 处、`<script` 0 处；第一张解码为合法 PNG（字节 480720，签名 89 50 4E 47 0D 0A 1A 0A）。临时导出文件已删除。
- **说明/限制**：仅内嵌 `/media` 缓存图片；Formula 仍以 text 回退；HTML 仍不嵌入外部 URL、不支持嵌入 audio/video（本来也没这些块）；单图/总量超限或缓存缺失只回退占位；导出文件较大时是正常现象（示例 5 图约 1.69MB）。

## 大型图片 PPT 导入优化 + 真实大文件回归（v0.54.0，2026-12-24）
- **提升图片限额**：导入器 `office_import.py` 单张≤9MB→**20MB**、文档图片总量≤32MB→**160MB**；宿主 `host.js MAX_IMAGE_BYTES` 单张≤10MB→**20MB**（`normalizeOrThrow/materializeMediaValue` 同步）。窗口 HTML 内嵌导出仍保持独立的单张≤10MB/总计≤32MB 策略（v0.53 不变）。
- **同图去重**：`office_import.py` 新增 `IMAGE_CACHE`（sha256→临时文件路径）；同一媒体在 PPT/Word 中多次引用时只写一份临时文件、只计一次 budget，返回同一路径；宿主 `storeImageBuffer` 再按 sha256 内容寻址去重（不重复落盘）。`host-office-import.test.mjs` 断言两张相同测试图合并的 gallery 两项有相同 `/media/...` src。
- **单份幻灯片块上限 40→80 页**：`host/blocks.js` slides 数组 1–80；导入器 chunk_size=80（超出才拆分并加「（续）」）；BLOCK_GUIDE/README 同步；`blocks.test.mjs` 新增 80 页允许/81 页拒绝。64 页真实 PPT 现在导入为 1 个 slides 块（窗口页码 1 / 64），不再分成 1/40 + 1/24 两个块。
- **PPT 默认标题识别**：`import_pptx` 增加 `GENERIC_PPT_TITLES`（PowerPoint 模板默认标题如「PowerPoint 演示文稿」「演示文稿」「Presentation」等）；core title 是模板默认时改用 `first_slide_heading_or_text(slides_out)`——按页顺序取第一个标题；若首页无标题则取首页第一个 text/markdown 等文字块首行（去掉列表/粗体标记），再退回文件名。`host-office-import.test.mjs` 新增 `generic-title.pptx` 夹具断言 title 为「真实首页标题」。真实大文件标题由「PowerPoint 演示文稿」修正为「沐阳易灸」。
- **真实大文件回归：《第一天沐阳易灸.pptx》**（197,668,069 bytes ≈188.5 MiB）：
  - 结构扫描：64 页、64 notes 部件（实际导入无 notes 文本）、68 个媒体文件（39 png/28 jpeg/1 无扩展名）、媒体总原始大小 117.64MB、最大 3 张 >9MB（13.46/12.27/12.21MB）且 >10MB；77 个图片形状；0 图表/0 表格/0 diagrams/0 嵌入音视频。
  - 最终导入：`title:"沐阳易灸"`, `blocks:1`, `kinds:"slides×1"`, `warnings:[]`, `fallbackPages:[]`；64 页、77 张图片全部转成原生块（`gallery×18` 共 61 张 + `image×16`）、`text×57`、`markdown×26`；唯一媒体 65 个（源媒体去重/未使用媒体），媒体缓存新增 65 文件 93.2MB。无图片跳过/超限警告。
  - cua 截图：窗口标题「沐阳易灸」，副标题「64 页幻灯片」，页码「1 / 64」，首页显示「沐阳易灸 / 讲师：（归一师父）」与图片。
  - 回归过程发现两个问题并已修：①默认 core title 导致视图标题显示「PowerPoint 演示文稿」→ 已用首页文字「沐阳易灸」替换；②64 页被拆成 40+24 两个 deck，页码只显示 1/40 → 已将上限提高到 80 页、现为单个 1/64 deck。
  - 清理：探针视图已关闭并删除；本次新增的 65 个未引用媒体缓存文件已删除，媒体缓存恢复为 12 文件/1.3MB；无窗口 host 残留。
- **测试**：新增 title/80 页/同图复用断言，全部 8 个测试文件通过。
- **说明**：媒体缓存仍随宿主现有缓存策略保留（本次探针已清理）；大文件导入会短暂把图片复制进临时目录→media；Word 200 块上限/公式与 SmartArt 兜底等其它限制不变。

## PPT SmartArt 图示原生映射：线性 → steps，分支 → tree（v0.55.0，2026-12-24）
- **数据来源**：`host/office_import.py` 新增 `read_pptx_diagram_blocks(file_path)`：读取 pptx zip 中 `ppt/slides/_rels/slideN.xml.rels` 里 `Type` 以 `/diagramData` 结尾的关系，解析 Target（相对 `../diagrams/dataN.xml` 或绝对 `/ppt/...`）指向的 `ppt/diagrams/data*.xml`，为对应幻灯片追加原生块。`import_pptx` 在形状提取后追加这些块。
- **图示解析** `smartart_blocks_from_data(blob)`：遍历 `dgm:pt`（跳过 `parTrans`/`sibTrans`），从 `dgm:t/a:p/a:r/a:t` 提取每个节点的段落文本（多段以 ` / ` 连接，≤300 字）；遍历 `dgm:cxn[@type='parOf']` 建立 `srcId → destId` 父子关系（去重、防自环）。无文字/解析失败返回空，继续走 v0.49 的原版快照兜底。
  - **线性流程**：单一根且每个节点 ≤1 个子节点、节点数 2–30 且链覆盖全部节点 → `steps{items:[{title}]}`；
  - **分支/超长/多根**：→ `tree{root:{label,children}}`，按 tree schema 上限裁剪（深度≤5、节点≤120、每层子节点≤60，环保护）；多根时创建合成根「SmartArt 图示（N 项）」；单节点/无关系时输出 `tree` 单节点或空。
- **与兜底的关系**：若某页有 `dgm:relIds` 但未成功解析出原生块（数据缺失/解析失败/无文字），仍把 `SmartArt/图示` 加入 fallback reasons，由 officeKit.renderImages 生成该页原版快照（v0.49）；成功解析的页不再触发 SmartArt 快照、不加 warning。公式仍按 v0.50 原生转换/失败兜底。
- **测试**：新增 `test/fixtures/make_smartart.py`（合成的 2 页 SmartArt PPTX：`[Content_Types].xml` 增 diagramData override、slide rels 加 rId9001/9002 关系、slide XML 加 `dgm:relIds`、写入 data1/data2.xml）。`host-office-import.test.mjs` 断言：导入后 `title='SmartArt 原生测试'`、`kinds='slides×1'`、warnings 不含 SmartArt、fallbackPages 为空；slide1 含 `steps`（识别问题→辨证分析→施治用药）；slide2 含 `tree`（辨证总纲：寒证→温中散寒、热证→清热泻火）。Python 解析器单测；8 个测试文件全部通过。
- **真实 DSH 验收（v0.55.0）**：重载 session-window 后 import 该合成 PPTX → `title:"SmartArt 原生测试"`, `blocks:1`, `kinds:"slides×1"`, `warnings:[]`, `fallbackPages:[]`；cua 截图：第 1 页显示标题「SmartArt 流程图」+ 原生三步步骤条（识别问题/辨证分析/施治用药）；点下一页第 2 页显示标题「SmartArt 分支图」+ 原生树（辨证总纲→寒证→温中散寒；热证→清热泻火）。探针视图/临时夹具已清理。
- **限制/说明**：真实 PowerPoint SmartArt 未点验（手头两份真实 PPT 均无 diagrams；合成夹具按 DrawingML diagram data model 的 `ptLst/cxnLst/parOf` 结构构造，仅验证了 Zip 关系→数据解析→原生块→窗口渲染全链路）；目前只解析 PPT，Word SmartArt 仍为整页原版快照兜底；只保留节点文字与父子/线性关系，不保留布局、配色、图形样式/动画（样式保真归其它插件）；复杂图示（矩阵/循环/列表型、非 parOf 关系如 sibTrans/presOf）可能退化为 tree/叶子关系不全或触发快照；文本仅取 `a:t`，图片/图标型图示无文字会走快照。

## Word SmartArt 图示原生映射（v0.56.0，2026-12-24）
- **数据来源**：`host/office_import.py` 新增 `read_docx_diagram_blocks(file_path)`：读 `word/_rels/document.xml.rels` 中 Type 以 `/diagramData` 结尾的关系（Id→Target，Target 为 `diagrams/dataN.xml` 相对 `word/` 或绝对路径），解析 word/document.xml 中所有 `dgm:relIds` 的 `r:dm` 关系 id，命中则调用共享的 `smartart_blocks_from_data()` 解析对应 data part，返回 `{rId: [blocks]}`。
- **import_docx 集成**：循环前加载 `docx_diagram_blocks`；每个段落处理完文字/公式后遍历 `p._p.iter(dgm:relIds)`：取 `r:dm`（无则 `r:id`），若命中解析结果则 `blocks.extend(...)`（放在所在段落之后），否则 `smartart_count += 1`（沿用 v0.49：整份 Word 原版页面快照兜底 + warning）。成功解析的 Word SmartArt 不再触发整页快照、不加 warning。线性/分支映射规则与 v0.55 PPT 完全一致（单一链→`steps`，分支/多根→`tree`；见上一节）。
- **测试**：`test/fixtures/make_smartart.py` 现在同时生成 `smartart.docx`：python-docx 标题/正文；zip 注入 `[Content_Types].xml` override `/word/diagrams/data1.xml`、`word/_rels/document.xml.rels` 加 rId9101→`diagrams/data1.xml`、`word/document.xml` 末尾加段落「含 SmartArt 的段落」+ `<dgm:relIds r:dm="rId9101" .../>`、写入 data1（Word 总纲→分支一→子项一；→分支二）。`host-office-import.test.mjs` 断言导入 title='SmartArt Word 原生测试'、fallbackPages=[]、warnings 不含 SmartArt、blocks 含 tree（root=Word 总纲，children=[分支一,分支二]，分支一 child=子项一）与「含 SmartArt 的段落」文本；原 PPT SmartArt、Word/PPT 公式、兜底等断言保留。全部 8 个测试文件通过。
- **真实 DSH 验收（v0.56.0）**：重载 session-window 后 import 临时合成 `smartart.docx` → `title:"SmartArt Word 原生测试"`, `blocks:3`, `kinds:"heading×1，text×1，tree×1"`, `warnings:[]`, `fallbackPages:[]`；探针视图/临时夹具已清理；无窗口残留。
- **限制**：真实 Word SmartArt 仍未点验（合成夹具按 DrawingML diagram data model 的 `ptLst/cxnLst/parOf` 结构构造；v0.55/v0.56 只验证解析链路）；只解析 word/document.xml 主体段落中的 dgm:relIds（页眉页脚/表格内/批注等位置的图示不覆盖，仍由整页快照兜底（若有 dgm:relIds 处于未遍历位置则无 native 块，但 smartart_count 可能不计——具体：仅在遍历到的段落里统计，未遍历位置不触发 fallback）；只保留文字与父子/线性关系，不保留布局/配色/图形样式；tree/steps 上限同 v0.55。

## 删除视图文件时清理孤立 /media 缓存（v0.57.0，2026-12-24）
- **背景**：大文件导入会把图片复制进 `%DSH_HOME%/session-window/media`；视图关闭后 `.dshview.json` 仍在磁盘，删除这些视图文件（设置页手动删除或自动清理）后对应媒体原先会永久残留。
- **新模块 `host/media-cache.js`**：
  - `extractMediaRefs(text)`：正则只取 `/media/<64位hex>.(png|jpg|jpeg|webp|gif|bmp)` 的裸文件名（不解析其它内容）；
  - `collectMediaRefsFromRoots(roots)`：递归扫描各视图根目录下的 `*.dshview.json`（真实路径去重防循环软链，忽略非法/不可读）；
  - `collectReferencedMedia({roots, extraTexts})`：视图文件 refs + 额外持久化 JSON 文本（宿主传 `store.snapshot()`，覆盖其它会话/题库等所有持久化视图引用）；
  - `pruneMediaFiles({mediaDir, candidates, referenced})`：只删除「候选集合 − 仍被引用」且文件名严格符合 sha256 白名单的文件；任意路径/`../`/非法名称直接忽略；返回 `removed/freedBytes/kept/missing/failed`。
- **宿主接线 `host.js`**：
  - 新增 `pruneMediaForDeletedViews(sessionId, candidates)`：用 `ownLibraryRoots(sessionId)` + `store.snapshot()` 构造引用集合，只清理候选中的孤立文件，日志记录清理数量/字节；不触碰 `preset-scene` 的外部视图目录。
  - `views-cleanup`（自动清理 7天/200份/设置页按钮）：清理前 `collectMediaRefsFromRoots(roots)` 记录所有候选；`cleanupOwnViews` 删除文件后对候选做孤立清理；返回新增 `mediaRemoved`、`mediaFreedBytes`。
  - `view-file-delete`：删除前读取该视图文件提取 refs；删除文件后清理这些媒体中不再被任何剩余视图/state 引用的项；返回新增 `mediaRemoved`、`mediaFreedBytes`。仍拒绝删除活动文件（409）。
  - 保护：同名媒体仍被任一剩余 `.dshview.json`（含 pinned/active/外部 owner 文件）或 `store.snapshot()` 引用时保留；候选只来自被删文件，不做全盘无差别清理；视图根来自插件自己的 `ownLibraryRoots`（prefs.viewRoot / sessionCwds 对应 views）。
- **测试**：
  - 新增 `test/media-cache.test.mjs`（第 9 个测试文件）：extract/collect/nonnested filter、重复候选、缺失文件、保活 B/C、清理 A、字节统计、路径穿越（`../outside.png`、绝对路径）不删除、空 mediaDir 无操作。
  - `test/host-view-files.test.mjs` 扩展：`views-cleanup` 删除 old-orphan 视图后：orphan 媒体被删、被另一剩余 view 文件引用的 keep 媒体保留，响应 mediaRemoved=1/mediaFreedBytes 正确、被外部 owner 文件引用也保活；`view-file-delete`：用 tiny PNG 创建视图→close→删除视图文件：对应媒体被清理 freedBytes=PNG 原始字节，其它媒体不受影响。测试运行通过。
- **限制/说明**：这是「删文件时清理」而非全局 GC；已经从 state 消失且没有视图文件引用的历史孤立媒体不会自动扫描全盘删除；若还有其它插件/其它未知目录额外保存 `/media` 引用，本插件只认自己已知视图根 + state 快照（可能漏保）。窗口/设置页 UI 未加新按钮/数字展示，清理随现有删除/清理动作自动发生，HTTP 响应返回清理统计供上层读取。

## HTML 导出原生显示公式：服务端清洗后的 MathML（v0.58.0，2026-12-24）
- **背景**：v0.53 HTML 导出可内嵌图片，但 `formula` 块仍只输出 `text` 回退（如 `(a+b)/c + x^2`）。本轮在导出阶段按白名单清洗 MathML 并原生输出，使单文件 HTML 在支持 MathML 的浏览器中（现代 Chromium/Firefox/Safari）直接排版公式；无需 MathJax/KaTeX/JS。
- **`host/view-export.js` 新增 `sanitizeMathMLForHtml(mathml)`**：
  - 与窗口 `renderFormula` 相同的 MathML 标签白名单（`math/mrow/mi/mn/mo/mtext/ms/mfrac/msqrt/mroot/msup/msub/msubsup/munder/mover/munderover/mmultiscripts/mprescripts/none/mtable/mtr/mtd/menclose/...`）与属性白名单（display/mathvariant/fence/... 无 href、无事件属性、无 style）。
  - 严格逐 token 解析：完整覆盖、必须单一 `<math>` 根、标签必须闭合且栈顺序正确、非允许标签或属性即整段返回 null（整块回退 text，不会产半截 HTML）；`xmlns` 仅根允许且必须等于 MathML 命名空间；自闭合仅允许（math/mrow/mfrac 等禁止）；限制 6000 标签 / 深度 64；实体解码后再 `escapeHtml`，文本安全；属性值禁止 `<>&`。任何异常/非法都安全回退到 `<div class="formula">escaped text</div>`。
  - `htmlBlock` 的 `formula` 分支：有合法 mathml → `<div class="formula formula-math" aria-label="text（已转义）"><math …>…</math></div>` + caption；否则 `<div class="formula">text</div>` + caption（旧行为）。HTML 导出 CSS 增加 `.formula-math`（overflow-x:auto）与 `math` 字体/居中样式。
  - tool export 描述同步说明：formula 有合法 mathml 时按清洗后的原生 MathML 导出，否则 text 回退。
- **测试**：`data-ops.test.mjs` 更新/新增断言：带 xmlns/display 的合法公式输出 `formula-math` + `<math display="block"><msup>...` + aria-label（text 中 `<能量>` 已转义）+ caption；仅 text 公式输出纯 `.formula` 文本回退；实体 `&lt;/&amp;` 正确保留为安全实体；含 `<script>` 的 mathml 整块回退 text，导出不含 `<script`/`alert`；含 `onclick` 属性的 mathml 回退且不含 onclick；不平衡标签回退；全部通过。
- **真实 DSH 验收（v0.58.0）**：重载 session-window 后 `session_view show` 创建含两个 formula 的探针（合法分式+上标 MathML；恶意 mathml 含 `<script>alert(1)</script>` + text `回退公式 <安全>`），`session_view action:"export" format:"html"` → 产物 5224 字节：1 个 `<math` 标签、`<mfrac>`/`<msup>` 正常输出、`<div class="formula formula-math" aria-label="(a+b)/c + x^2">`、`<script` 0 处、`alert(` 0 处、合法回退 `回退公式 &lt;安全&gt;` 存在。探针视图/临时 HTML 已清理。
- **限制**：服务端 sanitizer 与客户端 `renderFormula` 白名单需手工保持一致（本版同步）；未知/不常用 MathML 标签或属性会导致整块回退为 text；导出文件不含 JS，依赖浏览器原生 MathML Core；Word/PPT 导入生成的 MathML 通常可通过；无 LaTeX 源输出。

## 新增原生表达块：卡片网格 `cards`（v0.59.0，2026-12-24）
- **schema** `cards{items:[{title, text?, tag?, value?, tone?, image?}], columns?:1–4, caption?}`：
  - `items` 1–12 个对象；`title` 必填（≤160 字）；`text` 可选（≤4000）；`tag` 可选（≤60）；`value` 可选（数字或字符串，数字自动 String，≤80 字）；`tone` 可选 `info/good/warn/bad`；`image` 可选，沿用 `normalizeImage`（路径或 `{src,alt?,caption?}`，会 materialize 到 `/media` 并在导出时按 v0.53 规则内嵌）。
  - `columns` 可选 1–4 整数（固定列数）；否则自适应网格；`caption` 可选。作为静态展示块可放入 slides/accordion/tabs 的子 blocks。
- **窗口渲染** `renderCards(block)`：`figure.cards > .cards-grid`；每个 `article.card` 可带 `is-info/is-good/is-warn/is-bad` 左侧色条；依次渲染图片（复用 `renderImageFigure`，可点开大图/加载失败占位）、`tag` 胶囊、`value` 大数字、`title`、`text`；caption 在网格下方。CSS `.cards/.cards-grid/.card(.is-*) /.card-media/.card-tag/.card-value/.card-title/.card-text/.cards-caption`，小屏 140px 最小列宽，打印防截断/白底。
- **HTML 导出**：`case 'cards'` 输出 `.cards-export` 网格（`card-export is-<tone>`），图片走 `exportImage(item.image, ctx)`（有 mediaDir 时 data URL 内嵌，否则占位），title/text/tag/value 全部 HTML 转义；导出 CSS 适配。
- **能力目录/文档**：BLOCK_GUIDE 新增 cards 行；platform CAPABILITIES 41→42（新增 cards block available）；platform.test 计数 42 且包含 cards。
- **测试**：`blocks.test.mjs` 覆盖 cards：title/value 数字转字符串/tag/tone/image/columns/caption；空 items、缺 title、非法 tone、columns=5、NaN value 均抛 BlockError。`data-ops.test.mjs` 覆盖 cards HTML 导出：`.cards-export`、`card-export is-warn`、标题/正文转义（`<b>`/`<script>`）、value 42、图片占位文字、无裸 script。相关测试全部通过。
- **真实 DSH 验收（v0.59.0）**：重载 session-window + F5 后 `session_view action:"show"` 创建「卡片网格-探针」（3 列：本周练习 12 题/进度/good；正确率 86%/自测/warn；图形卡片/info/临时绿色 PNG 图片）；cua 截图确认三列卡片、橙/绿/蓝色条、tag、value、title、text、图片与图片说明全部正常显示。探针已 close 并删除视图文件、临时 PNG；新建的未引用媒体缓存文件一并删除；views 7 / media 12 恢复原状。
- **限制**：cards 是只读展示块，不支持点击卡片跳转/交互；没有导入器自动映射（Word/PPT 不会自动产出 cards）；tone 只有四种；HTML 导出无 mediaDir 时图片占位；文案较长自动换行不截断。

## 真实 WPS SmartArt 回归与解析修正（v0.60.0，2026-12-24）
- **真实样例来源**：用本机 WPS Presentation COM（仅用于生成测试夹具，不是插件依赖）创建了两个真实 SmartArt：布局 94「基本流程」3 个文本节点（识别问题/辨证分析/施治用药），布局 50「层次结构」6 个文本节点（中医辨证/八纲辨证/脏腑辨证/六经辨证/卫气营血/三焦辨证）。真实文件保存在临时目录，验证后已删。
- **真实数据发现（与合成夹具差异）**：
  - 真实 WPS/Office 的 `dgm:cxn` 中大量连接 `type` **缺省**（规范默认 parOf）；来自无文字 `doc`/占位父节点的连接才是顶层顺序来源，`srcOrd` 决定同级顺序；
  - `基本流程` 的 3 个内容节点是同一 `doc` 下的**并列兄弟**（没有内容节点之间的 parOf 链），原先只认显式 `parOf` → 会错误生成一个合成根 tree「SmartArt 图示（3 项）」；
  - 内容节点 `type` 可为缺省/`node`；`pres`/`presParOf`/`presOf` 是表现层形状，不应作为内容关系；`parTrans`/`sibTrans` 仍跳过。
- **`smartart_blocks_from_data` 修正**：
  - 节点记录 XML index；
  - 连接类型 `(type or 'parOf')`；仅处理 parOf；`srcId` 在内容节点集合内 → 父子关系，按 `(srcOrd, dest XML index)` 排序子节点；`srcId` 不在内容节点（doc/占位父）→ 记录 `root_order[dest]=min(srcOrd)`；
  - roots 按 `(root_order, XML index)` 排序；
  - 原有「单根单链覆盖全部节点 → steps」保留；新增「所有内容节点都是根且无子节点、2–30 个 → 按 roots 顺序生成 `steps`」（基本流程/列表型并列节点）；
  - 单根有分支/多根有子节点 → 原 tree 逻辑（根/子顺序已按 srcOrd 排序）。
- **默认标题补充**：`GENERIC_PPT_TITLES` 增 `空白演示`、`空白演示文稿`（WPS 新建演示默认 core title）；`first_slide_heading_or_text` 在没有 title/text 时也会查看 `steps` 第一项标题或 `tree` 根标签（跳过合成的「SmartArt 图示（…）」）。
- **测试夹具**：`test/fixtures/make_smartart.py` 新增 `smartart-flat.pptx`：`doc` point→3 个 node，连接省略 type，带 srcOrd 0/1/2；core title='空白演示'、无文本框/标题。`host-office-import.test.mjs` 断言：导入 title='第一步'（默认 core title 回退到首步骤）、kinds slides×1、fallbackPages=[]、warnings 不含 SmartArt、结果为 `steps` 三项顺序正确（不是合成 tree）。原合成 chain/branch/Word 夹具与断言保留。全部测试通过。
- **真实 DSH 验收（v0.60.0）**：
  - 重载后 `session_view action:"import" path:"…\\real-smartart-hier.pptx"`（WPS 层次结构真实文件）：ok，`title:"中医辨证"`, `blocks:1`, `kinds:"slides×1"`, `warnings:[]`, `fallbackPages:[]`；保存视图为 `tree`：中医辨证 → [八纲辨证 → 脏腑辨证、六经辨证；卫气营血 → 三焦辨证]；cua 截图确认窗口内以原生树渲染（标题「中医辨证」，1 页幻灯片，层级折叠线/圆点清晰）。
  - Python 侧直接验证 WPS 真实「基本流程」文件：title=`识别问题`，`steps` items 顺序 `识别问题→辨证分析→施治用药`，warnings=[]、fallback={}。
  - 探针视图/临时文件已清理；无 window host、无 wpp/WPS 自动化进程残留；views 7。
- **说明/限制**：真实 WPS SmartArt 已实测基本流程（steps）与层次结构（tree）；其它版式（循环矩阵、图片重点、维恩图等）可能仍只按 parOf 结构退化/截断或走原版快照；只保留 `a:t` 文字与 parOf 父子/同级顺序，不保留布局/配色/图形/动画；`pres`/`presParOf` 等表现层关系被忽略；Word 真实 SmartArt 仍未点验（Word 夹具仍为合成）。WPS COM 只用于生成验证用真实文件，插件运行时不需要 WPS。

## 真实 Word SmartArt 点验 + OMML 边角收口（v0.61.0，2026-12-24）
### 一、真实 Word SmartArt 验证（无需改代码即通过）
- 用 WPS Writer COM（`KWPS.Application`，仅生成测试夹具，不是插件依赖）创建两个真实 `.docx`：
  - `real-word-smartart.docx`：layout 94「基本流程」3 nodes，文本 识别问题/辨证分析/施治用药；
  - `real-word-smartart-hier.docx`：layout 50「层次结构」6 nodes（中医辨证/八纲辨证/脏腑辨证/六经辨证/卫气营血/三焦辨证）+ 前后正文；zip 中 `word/_rels/document.xml.rels` rId4 Type diagramData Target `diagrams/data1.xml`，document.xml 中 `dgm:relIds` r:dm=rId4、lo/qs/cs=rId5/6/7。
- Python 解析：基本流程 → `steps` 3 项顺序正确；层次结构 → `tree`（中医辨证→八纲辨证→[脏腑辨证,六经辨证]；卫气营血→三焦辨证）；`warnings:[]`、`fallback:{}`。
- 真实 DSH 导入 `real-word-smartart-hier.docx`：`title:"real-word-smartart-hier"`, `blocks:3`, `kinds:"text×2，tree×1"`, `warnings:[]`, `fallbackPages:[]`；保存视图顺序 text（前言）→ tree → text（后记）；cua 截图确认真实 Word SmartArt 在窗口内渲染为原生树，前后说明文字完整。探针/临时文件已清理。
- 结论：v0.55–v0.60 的 PPT 真实 SmartArt 修正（默认 parOf、srcOrd 排序、并列→steps、默认标题回退）对 Word 同样适用；Word 真实 SmartArt 不再是“仅合成夹具验证”。

### 二、OMML 转换边角
- `host/office_import.py` `omml_to_mathml` 新增/修正：
  - `m:sPre`（前置上下标）→ `<mmultiscripts><mrow>base</mrow><mprescripts/>sub sup</mmultiscripts>`（缺少 sub/sup 用 `<none/>`）；
  - `m:borderBox` → `<menclose notation="box"><mrow>…</mrow></menclose>`；
  - `m:phant` → `<mphantom><mrow>…</mrow></mphantom>`；
  - `m:groupChr` 依据 `groupChrPr/pos`（top/bot，默认 bot）→ `<mover>` 或 `<munder>`（上括号/下括号）；
  - `m:box`/`none` 仅解包；移除了旧混乱元组分支。
- 白名单同步：`web/window.js` 与 `host/view-export.js` 的 MATHML_ATTRS 增 `notation`（配合 menclose）；Client 需 F5 生效。其余标签 mmultiscripts/mprescripts/none/menclose/mphantom 原本已在两处白名单。
- **真实 DSH 验收**：`test/fixtures/make_formula_edges.py` 生成的 `formula-edges.docx`（真实结构 OMML：sPre X 预置 n/2 + borderBox a+b + phant hidden + groupChr ⏞ top a+b）→ `session_view action:"import"` 返回 `title:"公式边角测试"`, `blocks:3`, `kinds:"heading×1，text×1，formula×1"`, `warnings:[]`, `fallbackPages:[]`。cua 截图：前置上下标（n 在左下、2 在左上）与 X 正常；phantom 隐藏（只剩空隙）；上括号 ⏞ 正确覆盖 a+b。**menclose notation="box" 在当前 Chromium MathML 渲染中未画出可见边框**（内容 a+b 仍在，属浏览器 MathML Core 对 menclose 支持有限；结构/导出 HTML 中保留该标签）。
- **真实 WPS 公式**：WPS Writer COM `OMaths.Add` 生成 `real-formula.docx`（真实 OMML 但为占位公式「在此处键入公式。」，COM 不便写入具体线性公式）；真实 DSH import → `title:"real-formula"`, `blocks:3`, `kinds:"text×2，formula×1"`, `warnings:[]`, `fallbackPages:[]`，说明真实 WPS 生成的 m:oMath（位于 w:sdt 内）能被识别为原生 formula；复杂真实公式仍由合成 OMML 覆盖。
- **测试**：新增 `test/fixtures/make_formula_edges.py`；`host-office-import.test.mjs` 断言该夹具导入不触发兜底、无公式 warning、formula.mathml 含 `<mmultiscripts>`/`<mprescripts/>`/`<menclose notation="box">`/`<mphantom>`/`<mover>`+⏞；`data-ops.test.mjs` 断言 HTML 导出 sanitizer 接受 mmultiscripts/mprescripts/menclose notation/mphantom 并原样输出（自闭合规范化为 `<mprescripts />`）。9 个测试文件全部通过。

## 媒体缓存管理界面与接口（v0.62.0，2026-12-25）
- **背景**：v0.57 只在删除视图文件时自动清理孤立媒体，历史遗留或其它原因失联的缓存没有入口；设置页「通用窗口文件」卡片也没有媒体缓存统计。
- **宿主 `host.js`**：
  - 新增 `collectMediaCacheState(sessionId)`：扫描 `%DSH_HOME%/session-window/media` 下符合 `MEDIA_FILE_PATTERN` 的文件并 stat；用 `collectReferencedMedia({roots: ownLibraryRoots(sessionId), extraTexts:[JSON.stringify(store.snapshot())]})` 得引用集合；汇总 `totalFiles/totalBytes/referencedFiles/referencedBytes/orphanFiles/orphanBytes` 与每文件引用状态。
  - 新 HTTP 动作 `views-media-stats`：`{ok, dir, totalFiles, totalBytes, referencedFiles, referencedBytes, orphanFiles, orphanBytes}`（只读）。
  - 新 HTTP 动作 `views-media-cleanup`：先算 before，仅把 `!referenced` 的文件名作为候选交给 `pruneMediaFiles({mediaDir,candidates,referenced})`（沿用 v0.57 的 sha256 白名单/防路径穿越/保留引用文件），清理后再统计 after；返回 `{ok, dir, removed, freedBytes, ...after totals}`；日志记录清理数量/字节。仍是手动显式操作，不做后台全局自动 GC。
- **设置页 UI `client.js` `PlatformSettingsSection`**：
  - 新增 state：`mediaStats/mediaNotice/mediaBusy`；`loadMediaStats()` 调 `views-media-stats`；`useEffect` 挂载时与 `loadViewFiles` 一起读取；`viewFileAction`（pin/delete/views-cleanup）完成后同时刷新媒体统计。
  - `cleanupOrphanMedia()`：显示 `window.confirm`（将删除 N 个孤立文件、约 X MB，仍被引用会保留）；调用 `views-media-cleanup`；显示“已清理 N 个，释放 X”；刷新统计；错误显示在卡片内。
  - 在「通用窗口文件」卡片下新增「通用媒体缓存（图片 / 画廊 / 兜底图）」卡片：右上「清理孤立缓存」按钮（无孤立/加载中禁用），描述按内容哈希缓存、被引用保留、删视图文件自动清理；显示 `共 N 个文件（大小）；被引用 N 个（大小）；孤立缓存 N 个（大小）` 以及媒体目录路径；`fmtBytes` 自适配 B/KB/MB。
  - 客户端改动需刷新 DSH 主界面（F5）加载。
- **测试 `test/host-view-files.test.mjs`**：在 views-cleanup 断言后新建全局孤立 `9*64.png`（25B）→ `views-media-stats` 断言 orphanFiles=1/orphanBytes=25、referencedFiles≥1（keep 媒体保留）、total=referenced+1；`views-media-cleanup` 返回 removed=1/freedBytes=25、orphanFiles=0、全局孤立文件消失、keep 媒体仍在；再次 stats orphanFiles=0/orphanBytes=0；原有自动清理/删除保活断言保留。全部测试通过。
- **运行时**：重载 session-window（plugin_manager false→true applied）+ F5，主窗口重新加载客户端；`client.js`/`host.js` node --check 通过。宿主 HTTP 动作经真实 handler(req,res)+文件系统集成测试验证；设置页新卡片本轮未进行可视化点击（只完成语法检查与客户端加载）。
- **限制**：引用保护范围仍是 `ownLibraryRoots(sessionId)`（prefs.viewRoot+sessionCwds 对应 views）下所有 `.dshview.json` + `store.snapshot()`；若未来其它插件/未知目录单独保存 `/media` 引用，可能被误判为孤立——使用前应确认；手动清理仅处理插件 media 目录中合法 sha256 文件；没有年龄阈值/自动后台 GC；按钮触发浏览器原生 confirm，无撤销。

## 原生音视频块 + PPT 音视频提取（v0.63.0，2026-12-25）
- **新原生块**：
  - `audio{src, title?, caption?}`、`video{src, title?, caption?, poster?}`（`poster` 沿用 `normalizeImage`）。
  - 窗口 `renderPlayable`：HTML5 `<audio controls preload="metadata">` / `<video controls preload="metadata" playsinline poster?>`；`src` 通过 `imageSrc()` 自动给 `/media/...` 加访问 token；title/caption 展示；打印隐藏播放器并以「（音视频请在窗口中播放）」占位；CSS `.media-block/.media-player/.media-title/.media-caption`。
  - `view-export.js`：audio/video 导出为文字占位 `[音频：title]（请在窗口中播放）` / `[视频：title]…` + caption（不内嵌二进制）。
  - platform CAPABILITIES 42→44（audio/video block）；BLOCK_GUIDE 增说明。
- **宿主媒体入库（`host.js`）**：
  - `MEDIA_PLAYABLE_PATTERN = /^[a-f0-9]{64}\.(mp3|wav|m4a|ogg|mp4|webm|mov)$/`；`MAX_PLAYABLE_BYTES = 80MB`；`detectPlayableKind(buffer)` 按 magic：RIFF/WAVE→wav audio/wav、OggS→ogg audio/ogg、ID3/MP3 sync→mp3 audio/mpeg、ftyp M4A/M4B→m4a audio/mp4、ftyp qt  →mov video/quicktime、其它 ftyp→mp4 video/mp4、EBML→webm video/webm。
  - `storePlayableBuffer(buffer, where, expectedKind)`：空/>80MB/未知格式/audio↔video 不匹配（webm/ogg 容器兼容例外）抛 BlockError；sha256 内容寻址写 `media/<hash>.<ext>`；返回 `/media/...`。
  - `materializePlayableSrc`：接受 `/media/<hash>.<playableExt>`、本地绝对路径/file URL、data:audio|video/... base64；拒绝 http(s) 外链；本地文件读入后 store。`materializeMediaValue` 根据对象 `type === 'audio'|'video'` 把 `src` 走可播放媒体入库、video 的 `poster` 走图片入库；其余保持原 image 流程。
  - `collectMediaCacheState` 统计媒体缓存时同时接受 image 与 playable 文件名；`media-cache.js` 的 `MEDIA_REF_RE/MEDIA_NAME_RE` 扩展 wav/mp3/m4a/ogg/mp4/webm/mov，因此删除视图/手动清理孤立缓存会保护/清理音视频媒体。
- **本地媒体服务（`server.js`）**：`/media/<name>` 路由接受图片与 playable 扩展，正确 MIME；改为 `fs.createReadStream` 流式返回；支持 `Range: bytes=a-b`/开放区间/后缀区间 → 206 + `Content-Range`/`Content-Length`/`Accept-Ranges: bytes`；非法/越界 Range → 416；无 Range → 200 + Content-Length。沿用 token 授权、nosniff、CSP default-src none、长缓存头。
- **PPT 导入（`office_import.py`）**：
  - 新增 `PLAYABLE_TYPES` 内容类型映射、`_sniff_playable(blob)` magic 兜底、`MAX_MEDIA_BYTES=80MB`、`TOTAL_MEDIA_BYTES=240MB`、`MEDIA_BUDGET/MEDIA_CACHE/playable_ref(blob, content_type)`；支持 audio/wav,x-wav,wave,vnd.wave,mpeg,mp3,x-mp3,mp4,x-m4a,m4a,ogg,webm / video/mp4,x-m4v,webm,quicktime,ogg；同 blob sha256 缓存复用；超过 80MB 单文件/240MB 总量/不支持的 MIME 写 warning 并跳过。
  - `process_ppt_shape`：`shape_type` 以 `MEDIA` 开头时，遍历 `_element` 的 `a:videoFile` / `a:audioFile` 的 `r:link|r:embed|r:id`；通过 `shape.part.rels[rid].target_part` 取 blob/content_type → `playable_ref`；按实际 MIME/magic 输出 `audio` 或 `video` 块；shape name 非通用占位名时作为 `title`（如 tone.wav / clip.mp4）。Word 内嵌音视频暂未提取；PPT 里非 MEDIA 形状（图片/图表/表格/SmartArt 等）原逻辑不变。
- **测试夹具与断言**：
  - 新增 `test/fixtures/make_media.py`：生成 0.1s 8000Hz WAV `tone.wav` + 最小 `ftypisom` MP4 头 `clip.mp4`；python-pptx `shapes.add_movie` 生成 `media-av.pptx`。
  - `host-office-import.test.mjs`：导入 media-av.pptx → title 音视频导入测试、kinds slides×1、fallbackPages=[]、warnings 无音视频/跳过；slide blocks 含 audio(tone.wav, src `/media/...wav`) 与 video(clip.mp4, src `/media/...mp4`)；对应媒体文件已物化到临时 DSH_HOME media 目录。
  - `host-view-files.test.mjs`：创建本地 WAV 字节数组，`session_view show` audio 块 → materialize `/media/<hash>.wav`；真实 HTTP 本地服务 fetch：完整 GET 200/`audio/wav`/`Accept-Ranges: bytes`/字节一致；Range 0-15 → 206 + `Content-Range: bytes 0-15/844` + 16 字节；越界 Range → 416。
  - `blocks.test.mjs`：audio/video 规范化（title/caption/video poster）；缺 src/空 src/title 超 200 抛错。`data-ops.test.mjs`：HTML 导出占位文案与转义。`media-cache.test.mjs`：.wav/.mp4 引用可被提取。`platform.test.mjs`：能力数 44，audio/video available。9 文件全部通过。
- **真实 DSH 验收（v0.63.0）**：重载 session-window + F5 → import `media-av.pptx`：ok，`title:"音视频导入测试"`, `blocks:1`, `kinds:"slides×1"`, `warnings:[]`, `fallbackPages:[]`；cua 截图：窗口「音视频导入测试 / 1 页幻灯片」内显示「音视频页」、标题 `tone.wav` + HTML5 音频播放器控件、标题 `clip.mp4` + HTML5 视频播放器（黑色视频区域/控制条）。探针/视图/临时夹具/WAV+MP4 缓存均已清理，media 12 / views 7 恢复。
- **限制/说明**：音频 WAV 夹具仅 0.1s，播放器时长显示 0:00；视频夹具是用于 magic/提取测试的最小 ftyp 头，**不是真实可播放视频**，所以窗口里视频区域黑屏/0:00 属预期；真实视频解码播放未点验（需要真实 mp4/webm 文件）。Word 内嵌音视频未提取；PPT 仅提取 MEDIA 形状的 a:videoFile/a:audioFile，不支持 WMA/WMV/AVI 等（或会写 warning 跳过）；HTML 导出为文字占位不内嵌音视频；无字幕/自动播放/播放列表/速度记忆；音视频单文件 80MB、文档总量 240MB；素材存 `%DSH_HOME%/session-window/media`，手动清理按钮/删除视图自动清理均已扩展涵盖。

## 真实音视频回归 + 动画/切换缺失提示（v0.64.0，2026-12-25）
- **真实 MP3/MP4 验证（ffmpeg 仅生成夹具，不是运行时依赖）**：
  - `ffmpeg` 生成 `tone-2s.mp3`（8,377B，440Hz 2s）与 `clip-2s.mp4`（23,351B，testsrc 160×90@10fps 2s + 660Hz AAC）；用 python-pptx `add_movie` 生成 `real-media.pptx`（63,072B，core title 真实音视频测试）。
  - 真实 DSH import：`title:"真实音视频测试"`, `blocks:1`, `kinds:"slides×1"`, `fallbackPages:[]`，warnings 仅含 timing 提示；slide blocks = text（真实音视频页）+ audio（title tone-2s.mp3，src `/media/...mp3`）+ video（title clip-2s.mp4，src `/media/...mp4`）。
  - cua 截图：窗口「真实音视频测试 / 1 页幻灯片 / 1/1」；音频 `tone-2s.mp3` 显示时长 0:02；视频 `clip-2s.mp4` 直接渲染出真实彩条测试画面（非黑屏）。点击音频播放键后截图显示按钮变为暂停图标、进度条前进（证明 Chromium 实际解码播放，非只显示控件）。
  - 探针视图/临时 mp3/mp4/pptx/新增媒体缓存已清理，views 7 / media 12。说明：上一版音视频夹具为最小 ftyp 头只测提取；本轮真实 MP4 已验证解码首帧渲染，真实 MP3 已验证播放中状态（听感未人工确认）。
- **动画/切换提示**：`import_pptx` 统计每页 slide XML 中 `p:transition`（切换）与 `p:timing`（动画/媒体计时）页数，导入后写 warnings：
  - `PPT 中有 N 页包含切换效果（transition），导入后为静态内容，不保留切换动画`
  - `PPT 中有 N 页包含动画/媒体计时（timing），动画与自动播放时序不保留（音视频改由原生播放器按需播放）`
  - 不对动画/切换做任何伪原生模拟；音视频改为静态播放器，不自动播放。
  - 测试夹具 sample.pptx 的 slide3 注入 `<p:transition spd="slow"><p:fade/></p:transition><p:timing/>`；`host-office-import.test.mjs` 断言 warnings 含「切换效果」与「动画/媒体计时」；原有 fallback/公式断言保留；9 文件通过。
- **版本/文档**：package/readyMarker → **0.64.0**；README 追加 v0.64.0。
- **限制**：timing 提示也会命中仅用于媒体播放时序的 p:timing（真实媒体 pptx 即如此），措辞已说明音视频由原生播放器按需播放；动画/切换仍不保留；真实视频实际播放按钮未点击验证（已验证真实首帧渲染与音频播放中状态）；无字幕/播放列表/倍速；HTML 导出仍为音视频占位。

## HTML 导出自包含音视频（v0.65.0，2026-12-25）
- **`view-export.js` 扩展**：新增 `PLAYABLE_MIME`（mp3 audio/mpeg、wav audio/wav、m4a audio/mp4、ogg audio/ogg、mp4 video/mp4、webm video/webm、mov video/quicktime）、`EMBEDDED_PLAYABLE_NAME = /^[a-f0-9]{64}\.(mp3|wav|m4a|ogg|mp4|webm|mov)$/i`、默认上限 `DEFAULT_MAX_MEDIA_BYTES=20MB`/`DEFAULT_MAX_TOTAL_MEDIA_BYTES=64MB`。
- `embedMediaPlayable(src, ctx)`：仅 `/media/<sha256>.<playableExt>`；mediaDir 提供且 embedMedia !== false；stat/readFileSync 后转 `data:<mime>;base64,...`；按文件缓存（mediaCache）、累计 mediaTotalBytes、embeddedMedia；单文件/总量超限或缺失返回 null。目录固定由宿主 mediaDir 提供，不接受其它路径。
- `exportPlayable(block, kind, ctx)`：成功时输出 `<audio class="export-media" controls preload="metadata" src="data:...">` 或 `<video class="export-media" controls preload="metadata" playsinline [poster="data:image/..."] src="data:...">`；视频 poster 走原 `embedMediaImage`（有 data 才写）；失败输出 `.media-placeholder` 文字占位 `[音频/视频：title]（请在窗口中播放）`。
- `htmlBlock` audio/video 分支改为 `.media-export.media-audio|video` 容器：title（`.media-title`）+ exportPlayable + caption（`.caption`，全部转义）；导出 CSS 增 `.media-export/.export-media`（width 100%、video max-height 460、黑底）、`.media-title`、`.media-placeholder`。
- `renderViewHtml(view, options)` ctx 重构：`mediaDir` 不再由 embedImages 直接置 null；新增 `embedImages`（默认 true，embedMediaImage 检查）、`embedMedia`（默认 true）、`maxMediaBytes/maxTotalMediaBytes/mediaTotalBytes/mediaCache/embeddedMedia`。不传 options 时仍只输出占位（旧行为）；`embedImages:false` 只关图片内嵌，`embedMedia:false` 关音视频内嵌；`maxMediaBytes` 可覆盖单文件上限。
- 工具描述更新：html 导出的 /media 图片与音视频都会内嵌 data URL（图片 10MB/32MB；音视频 20MB/64MB）。
- **测试 `data-ops.test.mjs`**：临时 mediaDir 写 c*64.wav（fake-wav-bytes）与 d*64.mp4（fake-mp4-bytes）；内嵌视图含 audio(title 听力<音频>/caption)、video(title 演示视频/poster 指向已有 png)、缺失 e*64.mp3；断言 `<audio class="export-media" controls preload="metadata" src="data:audio/wav;base64,...">` 完整；video data:video/mp4 + poster="data:image/png;base64,..."；缺失音频保留占位；无 mediaDir 仍占位；embedMedia:false / maxMediaBytes:4 不产 data:audio；buildExport(...,{format:'html',mediaDir}) 同样内嵌。全部通过。
- **真实 DSH 验收（v0.65.0）**：ffmpeg 生成真实 1.5s MP3（6,392B）/MP4 彩条（18,541B）→ `session_view show` 音频+视频块（本地路径，经宿主入库 /media）→ `session_view action:"export" format:"html"`：bytes 39,938；产物核对：`data:audio/mpeg;base64,` 1 处、`data:video/mp4;base64,` 1 处、`<audio class="export-media"` 1 个、`<video class="export-media"` 1 个、无 `<script`；解码 data URL：audio 6,392B 签名 `49 44 33…`（ID3/MP3）、video 18,541B 签名 `00 00 00 20 66 74 79 70 69 73 6F 6D`（ftyp/isom）。CSS 中 `.media-placeholder` 定义不算实际占位（实际 div 占位 0 个）。探针/视图/临时媒体/新增 mp3+mp4 缓存均清理，views 7 / media 12。
- **限制**：只内嵌 `/media/<sha256>.<ext>` 缓存；外部 URL/任意本地路径不内嵌；base64 约 +33% 体积；音视频 20MB/64MB 上限，超限/缺失回退文字占位；浏览器是否支持各容器/编码取决于浏览器；无字幕/自动播放/列表；Word/PPT importer 的限制不变。

## Word 页眉页脚 + PPT 富文本/链接保留（v0.66.0，2026-12-25）
### Word 页眉/页脚 → note
- `import_docx` 在正文/表格/公式等处理完、合并文本之前遍历 `document.sections` 的 `section.header`/`section.footer`：读取 `paragraphs[].text`（非空行）+ `tables` 行（单元格 ` | ` 拼接）；按 `(label,value)` 去重（同类内容只保留一次，避免多节重复）；追加 `{type:'note',tone:'info',text:...}`。
- 前缀规则：若文本已以 `页眉：`/`页眉:`（页脚同理）开头则不再加前缀；否则加 `页眉：`/`页脚：`。读取异常仅 warning。
- 测试夹具 sample.docx 增加 `sec.header.paragraphs[0].text='页眉测试文字'`、footer `页脚测试文字`；`host-office-import.test.mjs` 断言 notesText 含 `页眉：页眉测试文字`、`页脚：页脚测试文字`。
- 真实 DSH verify：临时 docx（header `页眉：学习资料`、footer `页脚：内部学习`）import → `blocks:4`, `kinds:"heading×1，text×1，note×2"`, warnings/fallback 空；保存视图 notes 为 `页眉：学习资料`、`页脚：内部学习`（发现初版双前缀后已修正，并重导入确认单前缀）；探针清理。
- 限制：只提取页眉/页脚的文字与表格文本；图片/页码域/复杂图形不提取；内容追加在正文末尾的 note 区（不按原始每页位置插入）；多节中相同 label+text 只保留一份；无页眉时不产 note。

### PPT 文本 run 级富文本/超链接
- 新增 `ppt_paragraph_markdown(paragraph)`：逐 run 取 `run.text`，`escape_md` 后按 `run.hyperlink.address` 包成 `[text](url)`；按 `run.font.bold/italic` 包裹 `**`/`*`/`***`（与 Word markdown 规则一致）。
- 新增 `ppt_runs_formatted(paragraphs)` 判断是否存在 bold/italic/hyperlink；`process_ppt_shape`：
  - bulletish / 多段落 placeholder → markdown 列表项改为 `ppt_paragraph_markdown(p)`（保留每项内的粗体/斜体/链接）；
  - 普通文本形状：有格式/链接 → `{type:'markdown',text:各段 md 以 \n 连接}`；没有格式 → 原 `{type:'text',...}` 不变；空/异常回退 `escape_md(p.text)`。
- 测试夹具 sample.pptx slide1 增加富文本 textbox：run `PPT粗体`(bold)、`与`、`PPT斜体`(italic)、`PPT链接`(hyperlink https://example.com/ppt)；`host-office-import.test.mjs` 断言 slide1 出现 markdown 块，含 `**PPT粗体**`、`*PPT斜体*`、`[PPT链接](https://example.com/ppt)`；原幻灯片/图表/媒体/公式断言保留。
- 真实 DSH verify：临时 rich-text.pptx（标题 PPT富文本测试 + 富文本框）import → `title:"PPT富文本测试"`, `kinds:"slides×1"`，保存视图块 `markdown: **PPT粗体**与*PPT斜体*以及[PPT链接](https://example.com/ppt)`；cua 截图确认窗口内粗体、斜体与蓝色可点击链接渲染正常（未实际点击外链）；探针清理。
- 限制：只保留粗体/斜体/外链超链接；下划线、字体颜色/字体/字号、上下标、项目符号字符等样式不保留（样式保真归其他插件）；内部跳转/动作链接可能无 address 而不保留；富文本 plain textbox 整块变 markdown 块；markdown 列表嵌套规则沿用 v0.48。

### 版本/文档/测试
- package.json/readyMarker → **0.66.0**；README 追加 v0.66.0；全量 9 文件通过（最终见下）。

## 真实回归脚本化 + 设置页媒体卡片端到端验收（v0.67.0，2026-12-25）
### 可选真实回归脚本（`scripts/real-regression.mjs` + `scripts/regression_validate.py`）
- 新增 `scripts/` 目录（package.json `scripts.test:real = "node scripts/real-regression.mjs"`）；手动运行：
  `node scripts/real-regression.mjs [--skip-wps] [--skip-ffmpeg] [--keep]`
- 流程：
  1. 检查 bundled Python（`DSH_PYTHON` 或 `%USERPROFILE%/.dsh/dsh-runtimes/.../python.exe`）；生成合成夹具（`make_smartart.py`：smartart.pptx / smartart-flat.pptx / smartart.docx；`make_formula_edges.py`：formula-edges.docx；`make_media.py`：media-av.pptx）。
  2. 未 `--skip-wps` 时写 UTF-16LE PowerShell 脚本（32-bit Windows PowerShell）调用 WPS COM：`KWPP.Application` 生成真实 `real-smartart-flow.pptx`（layout94基本流程）、`real-smartart-hier.pptx`（layout50层次结构）；`KWPS.Application` 生成 `real-word-smartart-hier.docx`（层次结构+前后文字）；脚本输出 `WPS_PPT_OK`/`WPS_WORD_OK`，try/finally Quit；失败报错。
  3. 未 `--skip-ffmpeg` 且找到 ffmpeg 时用 lavfi 生成真实 `tone-2s.mp3`（libmp3lame 440Hz 1.5s）与 `clip-2s.mp4`（testsrc 160x90@10 + H.264/AAC），再调用 python-pptx 组装 `real-media.pptx`。
  4. 调 `scripts/regression_validate.py`（使用生产 `host/office_import.py`，每组夹具 fresh import module）断言：
     - 合成：smartart chain→steps / branch→tree；smartart-flat（并列默认 parOf+srcOrd）→steps 且 title 由默认「空白演示」回退首步；smartart.docx→tree；formula-edges 含 mmultiscripts/mprescripts/menclose notation/mphantom/mover+⏞ 且无回退/公式 warning；media-av→audio(tone.wav/.wav)+video(clip.mp4/.mp4) 且无跳过/不支持 warning。
     - 真实 WPS：flow→steps 三项；hier→tree 根中医辨证、子节点八纲辨证/卫气营血；real-word-smartart-hier→tree + 前后正文 text；均 fallback/warnings 空。
     - 真实媒体：real-media.pptx→audio tone-2s.mp3(.mp3)+video clip-2s.mp4(.mp4)，无跳过/不支持 warning、无 fallback。
  5. 输出 `PASS/FAIL/SKIP` 行；全通过打印步骤数并清理临时目录；失败保留临时目录并退出码 1。缺 WPS/ffmpeg 记 SKIP 不失败。
- **实际运行（v0.67.0）**：`PASS python available`、`PASS generate synthetic fixtures`、`WPS_PPT_OK`/`WPS_WORD_OK`→`PASS generate real WPS SmartArt/Word fixtures`、`PASS generate real ffmpeg MP3/MP4 + real-media.pptx`、`PASS validate fixtures with production importer — 3 checks`（OK synthetic / OK real-wps 3 files / OK real-media）；`Real regression passed: 5 steps.` 临时目录已清理；无 wpp 进程残留。
### 设置页媒体缓存卡片端到端验收
- 真实 DSH：主窗口 F5 后点击左下头像→设置→交互式会话，滚动到「通用媒体缓存」卡片；截图确认显示：`共 12 个文件（1.26 MB）；被引用 5 个（1.20 MB）；孤立缓存 7 个（61.8 KB）` 与媒体目录路径；「清理孤立缓存」按钮可用。
- 点击「清理孤立缓存」→ 系统确认框：`清理媒体缓存？将删除 7 个未被任何现有视图/题库引用的孤立图片（约 0.06 MB）；仍被引用的文件会保留。`→ 点确认；1.6s 后卡片更新提示 `已清理 7 个孤立媒体文件，释放 61.8 KB。`，统计变为 `共 5 个文件（1.20 MB）；被引用 5 个（1.20 MB）；孤立缓存 0 个（0 B）。`，按钮禁用。ESCAPE 关闭设置回到主界面。
- 真实清理后 media 文件 12→5（均为被引用）；views 8（7 个原有/复盘看板）；未触碰任何视图文件。顺手修正卡片文案为「通用媒体缓存（图片 / 音视频 / 画廊 / 兜底图）」（client.js），已重载插件 + F5。
- 说明：本次真实清理清掉了 7 个之前各版本探针测试留下、未被任何视图/state 引用的孤立媒体（61.8 KB），属于 v0.57 自动清理未覆盖的历史孤立缓存；被引用的 5 个文件全部保留。
### 版本/文档/测试
- package/readyMarker → **0.67.0**；README 追加 v0.67.0；9 个自动化测试文件仍全通过（真实回归脚本为可选手动脚本，不计入 9 个默认测试）。

## 工程收口：共享常量与权威状态文档（v0.68.0，2026-12-28）
- **共享媒体常量 `host/media-types.js`**：抽出并统一此前分散在 `host.js` / `server.js` / `media-cache.js` 的媒体文件名正则与 MIME：
  - `MEDIA_FILE_PATTERN`（图片）、`MEDIA_PLAYABLE_PATTERN`（音视频）、`MEDIA_ANY_PATTERN`（两者）、`MEDIA_REF_RE` / `MEDIA_NAME_RE`（引用提取/清理）、`MEDIA_MIME`（png/jpg/webp/gif/bmp/mp3/wav/m4a/ogg/mp4/webm/mov → MIME）。
  - `host.js`（materialize/统计）、`server.js`（/media 路由 MIME+文件名校验）、`media-cache.js`（引用/清理）改为 import 同一来源，消除三处手写重复。
- **共享 MathML 白名单 `web/mathml-allowlist.js`**：导出 `MATHML_NS` / `MATHML_TAGS` / `MATHML_ATTRS`；客户端 `web/window.js`（renderFormula）与服务端 `host/view-export.js`（sanitizeMathMLForHtml）都改为 import，白名单只维护一份；两个 sanitizer 的“标签/属性口径”不再靠人工同步。
  - 新增安全网关：`host/server.js` 的静态资源白名单补 `/assets/mathml-allowlist.js`（否则窗口页 ESM import 会 404 卡在加载态——本轮在冒烟时发现并修复）。
- **权威状态文档 `docs/STATUS.md`**：单一事实源，列出能力目录（44 项：11 动作 / 29 展示块 / 4 交互题型）、导入规模与格式限制、导出自包含规则、运维安全、已知限制、测试与回归、版本；README 顶部加指针，历史细节仍在各版本小节。
- **测试补强**：`media-cache.test.mjs` 断言 media-types 的图片/音视频/any 正则与 MIME；`data-ops.test.mjs` 断言共享白名单含 mmultiscripts/mprescripts/menclose/mphantom/notation/display、不含 onclick/href；`host-view-files.test.mjs` 断言本地服务器能返回 `/assets/mathml-allowlist.js` 且内容含 `MATHML_TAGS` 与 `notation`。9 个默认测试全通过。
- **运行验证**：重载 session-window（plugin_manager false→true）+ F5；`session_view show` 打开公式冒烟视图（原生窗口宿主正常创建并关闭，视图文件已清理）。本轮模型无法读取窗口截图（CUA 截图因模型未声明图片输入被拒），所以窗口像素级渲染未复验，但本地 HTTP 服务对 mathml-allowlist.js 的返回已由集成测试证明，window.js 的 import 解析与语法检查通过。
- **说明**：本轮为纯重构+文档，不改导入/导出/块行为；能力数量、接口、媒体路由 MIME 均不变；新增文件对宿主逻辑无副作用（media-types 仅被 import，mathml-allowlist 由 window 页与 view-export 共用）。

## 维护门禁脚本（v0.69.0，2026-12-28）
- **`scripts/check-syntax.mjs`**（`npm run check`）：一次性做三道门禁——
  1. `node --check` 全部 JavaScript（client.js / host.js / host/*.js / web/*.js / scripts/*.mjs，共 19 个）；
  2. `python -m py_compile` 生产 importer、回归校验脚本与 test/fixtures 的 Python（5 个）；
  3. 校验版本一致性：`package.json.version` == `host.js` readyMarker version == `docs/STATUS.md` 的「版本：v…」与「当前：**v…**」。
  任一步失败打印 FAIL 并退出码 1；全部通过打印 PASS 汇总。这样新增/改动代码或升级版本时，语法与版本漂移能被一条命令拦住。
- **`package.json` scripts 补齐**：`test`（9 个默认自动化测试显式列出）、`check`、`test:real`（真实回归脚本，见 v0.67.0）。
- **本次验证**：`npm run check` → `PASS node --check 19 / PASS py_compile 5 / PASS version consistent 0.69.0`；`node --test …` 9 文件全通过。
- **说明**：本轮为工程化/文档门禁，不改导入/导出/块行为；版本 0.69.0；后续可在提交前跑 `npm run check && npm test`，真实环境可另跑 `npm run test:real`。

## 拆分 Office 导入器（v0.70.0，2026-12-28）
- `host/office_import.py` 从 1300+ 行单文件拆为包内四个文件，行为不变：
  - `host/office_shared.py`：共享状态与纯函数——命名空间常量、`warn/WARNINGS`、`image_ref`、`_sniff_playable`/`playable_ref`、图表 OOXML→bar/line/area/pie、OMML→MathML 与 `formula_block_from_omml`、`w`/`escape_md`、`table_block_from_grid`、`image_block_from_rel`、`group_images_as_galleries`、`GENERIC_PPT_TITLES`/`first_slide_heading_or_text`、SmartArt/图示解析与 `read_docx/pptx_diagram_blocks`、以及 `reset_state(image_dir)`。
  - `host/office_word.py`：Word 专属 `runs_markdown`/`paragraph_markdown`/标题层级/列表判定/`import_docx`。
  - `host/office_pptx.py`：PPT 专属 `first_text_shape_text`/`ppt_paragraph_markdown`/`ppt_runs_formatted`/`process_ppt_shape`/`ppt_chart_blocks`/`import_pptx`。
  - `host/office_import.py`：只剩薄入口（约 60 行）——`sys.path` 挂接、`from office_shared import *` 向后兼容再导出、`import_docx`/`import_pptx`、`main()`（其中调 `shared.reset_state(image_dir)`）。
- **进程内复用状态隔离**：拆分后 `office_shared` 模块会跨 importlib 复用，新增 `reset_state(image_dir)` 重置 `WARNINGS`、图片/媒体预算计数、缓存与 `IMAGE_DIR`；`scripts/regression_validate.py` 每次 `importer()` 都调用，保证多夹具串行校验互不污染。宿主照旧每次 `spawn` 独立进程。
- **验证**：`py_compile` 覆盖 8 个 Python（office_import/office_shared/office_word/office_pptx/regression_validate + 3 夹具）；`npm run check` 3 门禁通过；9 默认测试全通过；`node scripts/real-regression.mjs` 5 步全 PASS（合成夹具 + WPS 真实 SmartArt + ffmpeg 真实音视频 + 生产 importer 校验）。无 wpp/临时目录残留。
- **说明**：纯重构，不改导入结果、接口、能力数量、媒体 MIME 或导出行为；`package.json` 的 `files` 含 `host/`，新模块随包一起发布。后续如需再拆可把图表/OMML/SmartArt 各自独立，但当前已把最肥的 Word/PPT/共享三层分开。

## 拆分 host.js 的 schema 与媒体入库（v0.71.0，2026-12-28）
- 继续收口 P1：`host.js`（约 1611 行）抽出两块纯/低耦合代码，降到约 1388 行，行为不变：
  - `host/tool-schema.js`：`ACTIONS`、`BLOCK_GUIDE`、`TOOL_DESCRIPTION`、`BLOCKS_SCHEMA`、`PARAMETERS`、`OUTPUT_SCHEMA`——`session_view` 的静态描述与参数 schema 集中一处；`host.js` 改为 import。
  - `host/media-store.js`：`createMediaStore({mediaDir, log, maxImageBytes, maxPlayableBytes})` 返回 `{ materializeMediaValue }`，内部含图片/音视频魔数识别、哈希落盘、`materializeImageSrc/materializePlayableSrc` 及 video poster 分流；`host.js` 建实例并调用 `mediaStore.materializeMediaValue(normalized.blocks)`。依赖 `host/blocks.js`（BlockError）与 `host/media-types.js`（文件名白名单）。
- **验证**：`npm run check` → `node --check 21 个 JS`（新增 2）、`py_compile 8`、版本一致；9 默认测试全通过。`node scripts/real-regression.mjs` 未在本轮重跑（office 层未动），上一轮 5 步 PASS 仍成立；如需要可再跑一次。
- **说明**：纯重构；工具描述文案、参数枚举、图片/音视频大小上限与媒体 MIME 均不变；`package.json` 的 `files` 含 `host/`，新模块随包发布。剩余最大单文件仍是 `host.js`（主要是 `apply()` 闭包里的 tool 执行与 loopback 回调，耦合较深，拆需更小心）；可按需继续。

## 真实回归接入 CI（v0.72.0，2026-12-28）
- `scripts/real-regression.mjs` 增加 `--ci` 模式与跨平台 Python 探测：
  - `findPython()`：按 `DSH_PYTHON` → Windows 自带 `…/python.exe` → `python3` → `python` 顺序探测（`--version` 探活），替换原来只认 Windows 路径的逻辑；`python available` 步骤也改为探活而非 `existsSync`。
  - `--ci` 下 WPS COM 默认 SKIP（除非 `DSH_RUN_WPS=1`）；ffmpeg 未安装仍 SKIP；合成夹具 + 生产 importer 校验始终执行，只有这些核心步骤失败才非零退出。
  - 结束打印机器可读 `CI_SUMMARY: pass=N fail=N skip=N`。
- 新增 GitHub Actions `.github/workflows/ci.yml`（插件仓库根即 repo root）：ubuntu-latest + Node 22 + Python 3.11，`pip install python-docx python-pptx`，设 `DSH_PYTHON=python3`，依次跑 `node scripts/check-syntax.mjs`、9 个默认测试、`node scripts/real-regression.mjs --ci`。
- **本地验证**：`node scripts/real-regression.mjs --ci` → `PASS python available`、`PASS generate synthetic fixtures`、`SKIP WPS（CI 无 DSH_RUN_WPS=1）`、`PASS ffmpeg real media`、`OK synthetic / SKIP real-wps / OK real-media`、`PASS validate（2 checks）`、`CI_SUMMARY: pass=4 fail=0 skip=1`。`npm run check` 3 门禁通过；9 默认测试全通过。
- **说明**：本机/仓库里 WPS、ffmpeg 仍是可选手动回归（非 CI 默认）；CI 只保证“语法+版本门禁、9 个默认测试、Office 合成夹具+生产 importer 校验”。CI 未覆盖：真实 DSH 窗口/UI（需桌面）、真实 officeKit 渲染（需 DSH 宿主）、真实 WPS COM（需 Windows+WPS）。

## DOM 级端到端冒烟（v0.73.0，2026-12-28）
- 新增 `scripts/e2e-smoke.mjs`（`npm run e2e`），不依赖截图/GUI，用无头 Edge 真实渲染窗口页并做 DOM 断言：
  - 以临时 DSH_HOME 启动真实插件 host（`host.js` 的 `apply` + webServer handler）；用 `window-prefs-set surface=sidebar` 走“无 Electron 窗口”通道；`session_view show` 写入一个含标题/正文/表格/公式/Markdown 链接+粗体的视图；从 `pending` 拿窗口 URL。
  - 无头 Edge `--headless=new --dump-dom --timeout=8000`（隔离 `--user-data-dir`、`--no-proxy-server`）渲染该 URL；注意必须用异步 `spawn` 而非 `spawnSync`（否则阻塞同一进程里的 loopback 服务器事件循环，页面会加载超时）。
  - 断言 DOM 包含：视图标题、表格单元格 A2/B2、公式 caption、`<math`、`href="https://example.com/"`、`<strong>粗体</strong>`（Markdown 链接渲染会补 `/` 与 `target="_blank"`）。
  - 找不到 `msedge.exe` 时 SKIP 并退出 0（Linux CI 不受影响）；打印 `E2E_SUMMARY: pass/fail/skip`。
- CI 工作流增加最后一步 `node scripts/e2e-smoke.mjs`；`package.json` scripts 增加 `e2e`。
- **本地验证**：`npm run e2e` → `PASS headless Edge render: heading/table/formula/markdown all present` + `E2E_SUMMARY: pass=1 fail=0 skip=0`，退出码 0；`npm run check` → `node --check 22`（新增 e2e-smoke.js）；9 默认测试全通过。
- **说明**：这是 DOM 级（断言型）e2e，覆盖“窗口页真的把块渲染进 DOM”，但仍是本机 Windows（有 Edge）才实际跑；Linux CI 上自动 SKIP。真实 DSH Electron 窗口、officeKit 渲染、WPS COM 仍需本机手工验收。

## 交互题型端到端冒烟（v0.74.0，2026-12-28）
- 新增 `scripts/e2e-quiz.mjs`（`npm run e2e:quiz`），补上 v0.73 只覆盖静态块的缺口，验证交互题型「渲染 + 提交 + 回读评分」整条链路：
  - 临时 DSH_HOME 启动真实 host，`session_view show` 一份含 choice（单选/多选）、input、judge、match 的 8 分题目视图（中医示例题干，纯通用层、无业务逻辑）。
  - 无头 Edge `--dump-dom` 断言 5 种题型的关键文案都进了 DOM（选项文本、题干、判断题文案、连线左右项）。
  - 用 `/api/submit`（带 token）POST 满分答案 `{q1:['少阳'], q2:['气虚','气滞血瘀'], q3:'火', q4:true, q5:{阴:静,阳:动}}` → 断言返回 `ok:true`、`grading.score===8`；再用 `session_view answers` 回读，断言 `submitted:true` 且 `score===8`。
  - 无 `msedge.exe` 时跳过渲染部分但**仍执行提交/回读**（该部分不依赖 Edge）；结束打印 `E2E_SUMMARY`。
- 配套：`package.json` 加 `e2e:quiz`；CI 工作流追加 `node scripts/e2e-quiz.mjs`；`docs/STATUS.md` 测试清单更新。
- **本地验证**：`npm run e2e:quiz` → `PASS headless Edge render: 5 question types present in DOM` + `PASS submit + answers read-back: score 8/8` + `E2E_SUMMARY: pass=2 fail=0 skip=0`，退出码 0；`npm run check` → `node --check 23`（新增 e2e-quiz.js）；9 默认测试全通过。
- **说明**：本脚本覆盖到“题目控件渲染 + 自动判分 + 提交落盘 + answers 回读”，但仍是 HTTP 直连提交（非真实鼠标点击提交按钮）；真实 Electron 窗口内点击提交、以及错题本/计时等 preset-scene 业务仍不在本插件范围。

## 判分负例断言（v0.75.0，2026-12-28）
- `scripts/e2e-quiz.mjs` 在满分路径之外新增“全错→判负”负例：
  - 第二个视图 `e2e-题目-错`（同题），提交全错答案 `{q1:['太阳'], q2:[], q3:'水', q4:false, q5:{阴:动,阳:静}}` → `/api/submit` 返回 `grading.score===0`；`answers` 回读 `submitted:true`、`score===0`。
  - 覆盖判分链路双向：满分 8/8 与全错 0/8 都被断言；choice 多选为精确匹配（无部分分），judge/match/input 语义按 blocks.js 规则。
- `npm run e2e:quiz` 现为 3 项断言：渲染、满分提交回读、错题提交回读；`E2E_SUMMARY: pass=3 fail=0 skip=…`。
- 版本 0.75.0；`npm run check` 3 门禁与 9 默认测试仍全通过。

## 视频章节改为真正的时间轴（v0.80.0，2026-12-29）
- 反馈：v0.78/0.79 把 `chapters` 渲染成 75 个并排按钮（网格），不是用户预期的"时间轴"。
- 改动：`web/window.js` `renderPlayable` 把章节渲染成视频下方的**时间轴条**：按 `time / duration` 把每个章节定位成刻度标记（`left: %`），点击标记 `currentTime = time` 跳转；点时间轴任意位置按比例跳转；播放/拖动时高亮当前章节并显示「当前：第N题 · 时间」；刻度 `title`/`aria-label` 含时间+标题+note。`web/window.css` 对应样式（`.video-timeline*`）。
- e2e-smoke 仍通过（章节标题/时间在 DOM 断言中）。

## 抽屉系统 + 章节按数量自适应（v0.81.0，2026-12-29）
- **通用层新增抽屉 `drawer` 块**（能力目录 44→45）：`{type:"drawer", title, button?, side?:"right"|"left"|"bottom", open?, blocks:[静态展示块]}`。页面上的按钮点开侧滑面板（带遮罩、× 关闭、Esc 关闭），面板内可放任意静态展示块（列表/说明/表格/卡片等，1–60 个）。抽屉是通用能力，不限于视频。
- **视频章节按数量/层级自适应**：
  - `chapters` 支持 `children` 子节点（嵌套 ≤3 层，总节点 ≤300）。
  - **≤8 个且无子级 → 时间轴刻度**（稀疏时舒服）；
  - **章节多（>8）或带子级 → 「章节」按钮 + 抽屉列表**：抽屉里每条显示「起–止时间 + 标题 + 可选的 note 摘要」，点击跳到对应秒；播放/拖动时高亮当前章节并显示「当前：第N题 · 时间」。不再把 75 个点挤成一条线。
- 改动：`host/blocks.js`（drawer 块校验、chapters 递归 children）、`host/platform.js`（+drawer 能力）、`host/tool-schema.js`、`web/window.js`（通用 openDrawer/closeDrawer + renderDrawerBlock + renderChapterDrawerTrigger）、`web/window.css`（抽屉/章节列表样式）。
- 测试：blocks.test（drawer 正反例、嵌套 chapters）、platform.test（45 项）、e2e-smoke（抽屉自动打开后 DOM 断言 drawer-panel/内部内容；稀疏章节仍为时间轴）。10 默认测试全过。

## 设置页「通用窗口文件」增加「打开」入口（v0.82.0，2026-12-29）
- 问题：弹窗关掉/过夜后，聊天里的工具卡片不在了，用户找不到手动重开已保存视图的入口。
- 改动：`client.js` 设置页「通用窗口文件」列表每行在「固定 / 删除」前新增「**打开**」按钮；点击调用新 host action `view-file-open`（`{sessionId, absPath}`）。
- `host.js`：抽出 `openViewFileByPath(sessionId, absPath)`（读文件 → bindViewFromDocument → ensureServer → 按 surface 选择原生弹窗或右侧边栏），`openViewFileResource` 复用它；新增 `view-file-open` handler（校验 absPath 必须落在 `ownLibraryRoots(sessionId)` 的扫描结果里，否则 404）。
- 测试：`host-view-files.test.mjs` 断言 `view-file-open` 返回 200/surface/url，外部路径 404。10 默认测试全过。

## 会话顶部标签栏新增「视图」入口（v0.83.0，2026-12-29）
- 用户反馈：设置页里的「打开」太深，不如把入口放到会话顶部标签栏（对话 / 轨迹 / 上下文 / 编队 / 统计 / ModelGo …）。
- `client.js` 通过插槽 `conversation.view` 注册「**视图**」标签（id `session-window-views`, order 36）：页面里分两块——
  - 「本会话的视图」：读新 host action `session-views-list`（当前 session store 里的视图：标题/类型/文件），点「打开」调 `open` 重开窗口；
  - 「已保存的视图文件」：读 `views-files-list`，点「打开」调 `view-file-open`（弹出窗口；侧边栏模式走 `surfaceBridge.open`）。
  - 带「刷新」按钮；空态提示重启后可从已保存文件里打开。
- 测试：`host-view-files.test.mjs` 断言 `session-views-list` 返回会话视图；10 默认测试全过、`npm run check` 通过。

## 修复：本地大视频重启/重载后黑屏（v0.84.0，2026-12-29）
- 问题：`/localfile/<24位hex>` 映射只存在内存里；插件重载或 DSH 重启后映射丢失，历史视图里保存的 `/localfile/...` 变 404，视频黑屏/0:00。
- 修复：`registerLocalFile` 改为**无状态 URL**——把绝对路径 base64url 编码进 `/localfile/<base64url>`；`server.js` 的 `/localfile/` 路由解码校验「绝对路径 + 是文件 + 是音频/视频扩展名（MEDIA_MIME）」后流式返回（Range 照常）；旧的 24 位 hex 映射仍保留做进程内兼容回退。
- 重建「中医75题视频跳转」视图（同一文件更新）后 src 变为无状态 URL，重启/重载后仍可播放。10 默认测试全过。

## 视频真实交互回归 + 字幕 CSP 修复（v0.85.0，2026-12-30）
- **真实交互回归**：新增 `scripts/e2e-video.mjs`（`npm run e2e:video`）。脚本在临时 DSH_HOME 启动真实宿主，用 ffmpeg 生成 10 秒 H.264/AAC MP4 与 zh/en 两条 WebVTT 字幕，创建两个视图并通过无头 Edge 的 DevTools Protocol 实际驱动页面：
  - 时间轴视图（3 章节，≤8 无子级）：断言 `.video-timeline-marker` 3 个；点击第 2 个 marker 后 `video.currentTime ≈ 4s`、对应 marker 高亮、`当前：第二章 藏象 · 0:04` 文本更新；
  - 抽屉视图（10 章节，>8 自动收进抽屉）：断言触发按钮「章节 · 10」；打开抽屉后 10 行、包含范围与 note；点击第 7 项后 `video.currentTime ≈ 6s`、该项高亮、`当前：第7题 · 0:06` 更新；
  - 字幕：两条轨道（zh 默认 showing / en）元数据正确；默认中文轨加载 3 条 cues；切到 English 后加载 3 条 cues，并在 1.2s / 4.2s 读取到预期 `activeCues`（`第一章 总论` / `Chapter 2 Viscera`）。
  - 无 Edge 或 ffmpeg 时打印 SKIP（**CI 安全**）；本机已实测 `E2E_SUMMARY: pass=5 fail=0 skip=0`。CI workflow 增加 `e2e:video` 步骤。
- **抓到的真 bug**：`host/server.js` 响应头 CSP 只有 `img-src 'self' data:`，没有 `media-src 'self' data:`；HTML meta 虽有但响应头更严格，导致 `<track src="data:text/vtt;base64,…">` 实际加载失败（track `readyState=3`、`textTracks[0].cues.length=0`）。DOM 冒烟只查 `<track>` 是否出现，测不出这个问题。已在响应头 CSP 补 `media-src 'self' data:`，字幕轨真实加载/切换通过。
- 版本 0.85.0：package / readyMarker / STATUS 三处一致；`npm run check` 通过；10 个默认测试保持全过；`npm run e2e:video` 5/5 通过。

## 错题回视频：按章节打开视图并定位（v0.86.0，2026-12-30）
- 给上层场景插件（`preset-scene` 错题本的「看视频讲解」按钮）提供通用层能力：
  - `/session-window-api` 新增两个动作：
    - `video-chapters-list { sessionId }`：扫描本会话视图库根目录下**自己的**已保存视图文件（`scanOwnViewFiles`，别的插件的文件不会混入），把所有含 `video` 块的视图列出来：`absPath / file / name / title / updatedAt / chapters`；章节扁平展开（含 `children` 子节点），每项 `title / time / note`。
    - `video-open { sessionId, chapter, absPath? }`：按章节标题（先看 `absPath` 指定的那个视频视图，找不到再查其它自己的视频视图）定位，把视图绑定到当前会话并通过 `openWindowFor` 打开（popup 模式弹原生窗口，sidebar 模式排队由右侧栏打开）。
  - 窗口 URL 新增一次性参数 `focus=<章节标题>&seek=<秒>`（由 `openWindowFor` / `windowUrlFor` 的第 4 个参数传入）：
    - 打开后自动把视频 `currentTime` 设到该章节秒数（`loadedmetadata` 前会等元数据），时间轴 marker / 抽屉条目高亮（`.is-focus`）；
    - 章节在抽屉里（>8 章节或有子级）时自动展开抽屉并滚动到目标条目，时间点 `note` 立即可见；
    - 该提示只消费一次（`focusConsumed`），后续轮询/重渲染/用户手动拖动都不会再被拉回。
- 真正用上它的流程：`preset-scene` 错题本每条错题若匹配到视频章节，会多一个「看视频讲解 · 28:10」按钮；点它 → 调用 `video-open` → 打开「中医75题视频跳转」视图 → 抽屉自动展开并选中那道题的章节（带讲解要点 note）、视频跳到讲解时间。
- 测试：新增 `test/video-chapters.test.mjs`（索引只含自己的视频视图、子章节扁平可寻址、`video-open` 排队的 URL 带 `focus/seek`、未知章节 404、错误 `absPath` 回退、新会话经已知 cwd 仍能找到视频视图、参数校验）；`scripts/e2e-video.mjs` 增加两条真实交互用例（`video-open` 定位时间轴「第二章 藏象」→ 4.00s 且 marker 高亮/label 更新；定位抽屉「第7题」→ 6.00s、抽屉自动展开、第 7 行 active+focus、note 可见）。本机实测 `E2E_SUMMARY: pass=7 fail=0 skip=0`。
- 版本 0.86.0：package / readyMarker / STATUS 一致；11 个默认测试全过；CI 默认测试列表同步加入 `video-chapters.test.mjs`。
