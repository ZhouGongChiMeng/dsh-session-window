# 会话视窗

> 说明（v0.41.0）：本文档保留历史实现记录；其中 `bank / quiz / dashboard / wrongbook` 等学习动作与 `view.quiz / view.study` 字段名已迁出，当前通用运行时字段见 [PLATFORM_DESIGN.md](PLATFORM_DESIGN.md) 第 13 节与 README 的 v0.41.0 说明。

给每个会话配一扇有名字的可视化系统窗口。AI 调用 `session_view` 把结构化内容放进独立窗口，聊天里只留下一个紧凑的标签卡片；同一份视图可用名字重新打开、更新或追问，不必把大段表格和题目铺在回复里。

## 它能显示什么

| 类别 | 块 type | 用途 |
| --- | --- | --- |
| 文字 | `heading` `text` `markdown` `note` `quote` `code` `divider` | 标题、正文、安全 Markdown（标题/列表/粗体/行内代码/链接）、提示、引用、代码 |
| 参考/链接 | `links` | 带说明的链接卡片，点击用系统浏览器打开 http/https/mailto |
| 指标与进度 | `stats` `progress` `checklist` | 指标卡、进度条、勾选清单 |
| 数据 | `table` | 可点击表头排序（升/降/取消）、按列筛选、导出 CSV 的表格 |
| 图表 | `bar` `line` `area` `pie` | 柱状图、折线图、面积图、饼图／环形图；图例显示/隐藏系列、悬停数值提示、饼图点击突出显示 |
| 图示 | `steps` `timeline` `matrix` `tree` | 流程步骤、时间线、四象限矩阵、层级树 |
| 演示与折叠 | `slides` `accordion` | 原生幻灯片分页（缩略图、翻页、演讲者备注、全屏放映，每页可组合静态展示块）；可点击展开/收起的折叠面板（文字或静态展示块） |
| 作答 | `choice` `input` `judge` `match` | 单选、多选、文本输入、判断题、连线（配对）题，必答校验，可带答案与解析自动判分 |

窗口里的内容全部是结构化的块；渲染器从不执行 AI 写的 HTML 或脚本，Markdown 也只实现一小份固定语法。窗口会继承 DSH 的明暗主题、文字颜色、品牌色和字体，并用与主窗口一致的标题栏和窗口控件。

## AI 怎么用

- `session_view action:"show"`：创建或整体替换一个命名视图并打开窗口。
- `action:"update"`：按名字更新标题、副标题或 blocks；`mode:"append"` 追加块，否则替换。update 保留上次提交和成绩记录。
- `action:"ask"`：写入视图、打开窗口。**默认是输入区答卷流程**（`wait` 省略或为 `false`）：立即返回 `handoff:true`，不阻塞、不直接返回答案。窗口按钮是「放入输入区／更新答卷」，点完只把答案保存为 `submission`（按答案判分并更新错题/复习计划），并让会话输入区下方出现一张答卷卡，同时把 `【答卷】…` 引用**自动追加到输入框**（已有草稿保留，可继续写补充说明）。卡片上有「看答卷」（重开窗口，可继续查看、修改；改完再点更新）和「引用到输入框」（清掉引用后用它补回，不发送消息）。**只有用户按会话发送后**，AI 才从用户消息知道要看答卷，并调用 `answers`/`history` 读取；`answers` 读取后会清掉 `handoff` 标记，卡片消失。窗口底部「补充说明」随提交作为 `note` 一起被读取。设置 `wait:true` 才保留旧的阻塞等待：提交直接返回 `answers`/`note`/`grading`；关窗返回 `submitted:false`、`reason:"window_closed"`、`resumable:true`，并在输入区留「继续作答」入口。
- `action:"open"`：重新打开已有窗口（关闭窗口后，聊天里的卡片也能打开）。
- `action:"close"`：删除视图并让对应窗口自动关闭。
- `action:"list"`：列出本会话的命名视图。
- `action:"answers"`：读取某个视图最近一次提交；不阻塞。
- `action:"history"`：读取自动判分的成绩记录与错题本（见下）。
- `action:"bank"`：用 blocks 保存／替换一个共享题库（只能是带 `answer` 的 choice/input，可带 `chapter`；所有会话可用）。
- `action:"quiz"`：从题库按预设组卷，建立一张新试卷并打开；默认走输入区答卷流程（`wait:false`，立即返回 `handoff:true`）；`wait:true` 才阻塞等提交。
- `action:"dashboard"`：生成／刷新学习看板（默认视图名「学习看板」；可带 `bank` 只统计一个题库）。
- `window:"对照窗"`：窗口实例标签，默认 `main`。同一个视图可以开多扇窗口：同一个 `window` 再开只会聚焦原窗口，换一个标签就再开一扇（会错开一点位置）。所有窗口共享同一份视图状态，任何一扇提交后其余窗口会跟着刷新到相同的已判分画面。

每个交互块有唯一 `id`。`choice` 的答案是所选 `value` 的数组（单选也是数组），`input` 是字符串。省略 id 时宿主会按出现顺序分配 `field1`、`field2`… 并在结果里回报。

## 自动判分、成绩与错题

给交互块带上这些可选字段就会开启自动判分：

```json
{
  "type": "choice", "id": "q1", "label": "1. 中医学理论体系的基本特点是？",
  "options": ["整体观念和辨证论治", "阴阳五行", "望闻问切", "气血津液"],
  "answer": ["整体观念和辨证论治"], "points": 5, "chapter": "绪论",
  "explanation": "整体观念和辨证论治是中医学理论体系的两个基本特点。"
}
```

- `answer`：`choice` 的正确 `value` 数组；`input` 的可接受答案字符串或数组（大小写、首尾和连续空白会忽略）。
- `judge`（判断题）：`{ type:"judge", id, label, answer:true|false, explanation?, points?, chapter? }`。`answer` 也接受 `"对"`/`"错"`、`"正确"`/`"错误"`；窗口显示「✓ 正确」「✗ 错误」两个选项，提交值是布尔值。
- `match`（连线题）：`{ type:"match", id, label, left:[...], right:[...], answer:{左侧value:右侧value}, explanation?, points?, chapter? }`。左右各 2–20 项，可用字符串或 `{value,label}`；`answer` 覆盖全部左侧项且右侧不能重复（右侧可多放干扰项）。窗口里每个左侧项配一个下拉框选对应项（不是拖拽连线）；提交值是 `{左侧value:右侧value}` 对象。
- `explanation`、`points`、`chapter` 都可选。
- 提交时自动判分，窗口顶部显示得分、正确率，每题下方显示 ✓/✗、你的答案、正确答案和解析；改答案可再提交。
- 每次自动判分的提交都会记入该视图的 `study.attempts`（最近 50 次）；答错的题记入 `study.wrong`（答对后移出），`action:"history"` 可读取完整记录。`ask` 的工具结果也直接含 `grading`。
- 一个视图的 `show` / `ask` 会开始新内容并清空「上次提交」，但 `study` 的历史成绩和错题记录会保留；`update` 也保留。

## 题库与预设学习场景

- `action:"bank"`：`name` 是题库名，`blocks` 是题目数组。题库只收 `choice` / `input` / `judge` / `match`，每道题必须有 `answer`；同名再次保存会整体替换题目（保留仍存在的题目的复习记录）。题库是**共享的**（存在 `state.json` 的 `sharedBanks`），同一 DSH 的所有会话都能用它组卷。`action:"list"` 会返回 `banks`：题量、章节、到期题数。
- `action:"quiz"`：`name` 是新试卷的视图名，`bank` 是来源题库名。常用参数：
  - `preset:"exam"`（默认）：限时 20 分钟，打乱题目与选项；
  - `preset:"practice"`：不限时、不打乱；每道题多一个「检查这一题」按钮，自己先看对错，不记成绩；点「提交」后才正式判分、记成绩和错题；
  - `preset:"review"`：只抽已经到期或从没练过的题；
  - `chapters:[...]` 只从这些章节抽题；`count` 是抽题数（指定 count 时一定随机抽，即使最终题目保持题库顺序）；
  - `timeLimitSec`、`shuffleOptions`、`shuffleQuestions` 可覆盖预设；`timeLimitSec:0` 表示不限时。`shuffleOptions` 对 `choice` 打乱 options、对 `match` 打乱 right 顺序；`judge` 的「正确/错误」保持固定顺序。
- **限时**：窗口标题栏显示倒计时；到 0 时页面自动提交当前答案（未答的按错处理），服务端会拒绝截止后的新提交。
- **间隔复习（SM-2，按自评质量分级）**：每次判分后写回题库的复习表 `{ reps, ease, intervalDays, dueAt, lastAt, lastQuality, lastResult, correctCount, wrongCount }`。默认答对按质量 4 排期（第 1 次隔 1 天，第 2 次隔 6 天，之后按上次间隔 × 上次 ease）；答错按质量 1 处理：复习次数清零、立刻到期（当天可重来）。ease 按 SM-2 公式 `ease + 0.1 - (5-q)*(0.08+(5-q)*0.02)` 更新，最低 1.3。
- **逐题自评与下次复习日**：判分后，每道来自题库的题下面显示「下次复习：明天 / M 月 D 日（N 天后）/ 现在可以重来」。答对的题还显示四个自评按钮「忘了(1) / 有点难(3) / 记得(4) / 很熟(5)」；点选会调整复习间隔与 ease（例如「很熟」ease +0.1），但**不改本次成绩和对错统计**。答错的题直接回到“现在可以重来”，不能自评成记得。不会自动提醒，需要你或 AI 主动用 `preset:"review"` 开一张复习卷。
- 一次 quiz 的结果 `grading` 除总分和逐题明细外，还有 `chapters` 章节小计。成绩仍记在该试卷视图的 `history` 里；题库的复习表在 `state.json`。

## 学习看板

`action:"dashboard"` 把学习状态做成一个普通视图（不是题目，不用提交），内容全部用已有的块渲染：

- 指标卡：题目总数、今日到期、已排期、未练新题；
- **未来 7 天到期**柱状图：只统计已练过并已有复习排期的题（未练新题不在图里）；
- **按章节看进度**：每个题库、每个章节一条进度条，已练过题数 / 该章总题数，并注明现在到期、未练数；
- **今天到期的复习题**表：题库、章节、题目、上次结果，最多显示 20 条；
- **最近作答**表：本会话内各视图的成绩记录，按时间倒序，最多 10 条（带 `bank` 过滤时只看该题库的试卷）。

统计口径：`今日到期` = 有复习记录且 `dueAt <= 现在`；`已排期` = 有复习记录但还没到期；`未练新题` = 还没有复习记录。看板是生成时的快照，再执行一次 `dashboard` 就会按最新复习表刷新。`bank` 参数可只统计某个题库；也可以自定义 `name`/`title`、窗口宽高。

## 场景怎么放

**核心能力放插件数据层，场景选择放预设，写作指导放按需加载的提示词。**

- 插件核心只做通用的事：块渲染、窗口、提交、答案判定、成绩与错题存储。它不知道「考试」「背单词」是什么。
- 「考试模式 / 练习模式 / 错题复习」之类是一个个**场景预设**：决定限时、是否打乱、是否立刻显示答案、是否累积错题、题量/分值策略；预设本身是数据，不写死代码路径。
- 「怎么出好题、干扰项怎么写、按什么认知层级分配」放在**场景提示词/Skill** 里，需要时载入，不常驻在工具 schema 里（否则每一轮对话都要为它付 token）。
- 题库、尝试记录、错题、间隔复习时间应是插件里的结构化数据，不依赖模型记忆。

限时、打乱、共享的按章节题库、随机抽题、间隔复习调度现在都已实现；取舍与结构说明见 [SCENARIOS.md](SCENARIOS.md)。

## 窗口与数据

- **独立系统窗口**：窗口由单独的 Electron 进程创建，可以拖出 DSH 主窗口、移到自己想要的显示位置、最小化、最大化；关闭窗口不影响会话，点击聊天卡片或让 AI `open` 就能再开。
- **多窗口**：不同命名视图可以同时打开；同一视图可用 `window` 标签同时开多个。新窗口相对上一扇错开一点，避免完全重叠。
- **同主题手感**：窗口页通过客户端插件上报的 DSH 主题 token、字体和字号着色；深色／浅色跟随 DSH 的设置。标题栏使用 Electron 的隐藏标题栏 + 窗口控件浮层，与主窗口同一套窗口控件。
- **命名引用**：视图按名称存在当前会话下。卡片一直在会话里，随时重开。
- **窗口：Windows 桌面端**。独立窗口通过 DSH 自带的 Electron 运行时启动；第一次打开时会把 DSH 安装目录中的 Electron 文件复制到 `%DSH_HOME%\session-window\runtime\`（约 350 MB，不修改 DSH 安装，不读取 DSH 的 app.asar）。首次打开可能多等几秒。DSH 版本或插件自己的窗口宿主代码变化时会重新复制一份；旧副本不会自动删除。
- 视图内容存在 `%DSH_HOME%\session-window\state.json`。它不是会话日志的一部分：会话分叉不会复制视图；删除该插件数据目录会清掉所有已存视图。当前运行中的 `ask` 等待不会跨 DSH 重启保留。
- 作答草稿只保存在本机 `state.json` 的视图 `draft` 里，窗口「放入输入区／更新答卷」提交后清除；`show` / `ask` 重建视图也会清草稿。窗口底部的「补充说明（可选）」随提交存入 `submission.note`（最多 1000 字），`answers` 和 `history` 都能读到；答卷卡出现时，引用会自动追加进输入框，不发送消息，用户可继续补充说明，最后按会话发送。若用户删掉引用，可再点卡片上的「引用到输入框」补回。
- 每个交互题（choice/input/judge/match，含 required）右上角有「不回答」按钮：选择后该题在 `draft` 和提交答案里是 `null`，输入控件禁用、显示「✓ 不回答（已空着）」，可正常交卷；再次点击可取消。有 `answer` 的题按未作答判错（0 分、进错题），`grading.items` 带 `abstained:true`；无 `answer` 的问卷题即记录为跳过/空着。

## 已知边界

- 独立窗口只在 **Windows 桌面版**实现；DSH Web 浏览器版里卡片可以显示，但窗口打不开。
- 窗口宿主使用 `--no-sandbox`：DSH 插件 Host 是 Electron 可执行文件以 Node 模式派生的子进程，在这个启动上下文里 Chromium 的沙箱初始化会直接失败，只能关闭沙箱后才能起窗。作为补偿：窗口页无 Node/Preload 文件系统权限、强制同源 CSP、没有任意代码执行，数据服务只绑定 `127.0.0.1` 的随机端口并校验随机 token。这不是强安全边界，不要用它加载不受信任的网页。
- 一个视图最多 200 个块、表格最多 500 行、图最多 80 个标签与 8 条系列；数据内联在工具调用参数里。
- 图表交互目前是本地显示层：柱状图/折线图/面积图支持点击图例显示/隐藏系列、悬停时显示十字线和数值 tooltip；饼图/环图支持点击扇区或图例突出显示。不把隐藏系列/选中项回写为视图状态，也不支持从图表反向筛选表格。排序/筛选是窗口本地状态（重新加载视图会重置）；需要供其他插件或 AI 复用的稳定查询请调用 `session_view action:"table-query"` 或 view-service `queryTable`（返回排序筛选后的数据，不改视图）。导出/打印：工具栏「打印 / 导出 HTML / 导出 JSON」+ 表格「导出 CSV」；API `action:"export"` 落盘默认在 `<工作区>/exports/session-window/`；HTML 导出是可打印的静态版式，图表在其中以数据表呈现。
- 学习预设已实现：跨会话共享题库、按章节抽题、随机抽题、打乱题目/选项、限时自动提交、自动判分、成绩记录、错题本、按自评质量分级的 SM-2 间隔复习（判分后逐题显示下次复习日，可自评忘了/有点难/记得/很熟；答错当天重来）、练习模式逐题自查、学习看板（复习计划/章节进度/最近作答统计）。不做自动提醒。
- `links` 的点击会在系统浏览器打开（只允许 http/https/mailto）。
- 在 DSH 的「紧凑」对话视图里，工具卡片位于折叠起来的本轮「过程」中；展开本轮过程就能看到它。窗口本身在 `show` / `ask` 时就会自动弹出，不依赖卡片是否展开。
- 窗口快捷键：`Ctrl+Enter` 提交，`Ctrl+W` 关闭窗口。
- **场景基础版（v0.11）**：`session-window` state 的 `scenes` 独立保存场景定义，`sessions[sessionId].sceneId` 保存会话级选择（缺省 `study`）。内置 `study` 默认学习场景，不能删除但可编辑；自定义场景由设置「场景」页创建/编辑/删除，字段为 `name/description/instructions/steps/materialScopes`，其中 `materialScopes` 只是对知识库分类（`index.json` 中的 category）的可选引用，空数组=不限定资料；删除场景会清掉会话里指向它的选择并保留知识库/记忆数据。composer dock 的 `SceneDock` 提供会话级切换；`session_view list` 返回 `scene` 摘要。暂未实现：场景指令自动注入模型、插件注册场景协议、资料未入库→已入库整理/AI 联网入库流水线。
- **自动引用只插一次（v0.11.1）**：`handoff.autoFilled` 由 host 持久化在 `state.json`。第一次把 `state:'handoff'` 的卡片发给 composer dock 时 host 返回 `autoFilled:false` 并立即落盘为 `true`，客户端据此插入一次引用；之后切换场景/会话、重载插件、重新挂载 dock 都会看到 `autoFilled:true`，只显示答卷卡，不会把用户删掉的引用重新写回输入框。用户仍可点卡片「引用到输入框」手动补回；重新提交（更新答卷）会产生新的 `handoff.at` 并重置 `autoFilled:false`。
- **场景动态提示词（v0.12）**：`session-window` 注册全局 system-prompt section `session-window:scene`（order 650，`interpolate:false`），每次装配用 `context.session.id` 读取该会话的 `sceneId`，注入场景名称、说明、instructions、流程步骤、可选资料范围以及“场景不拥有资料、未入库资料不作可靠依据”的约束；未知会话（如未进入 state 的外部 agent）不注入。切换场景后下一次模型装配按新场景重新求值。
- **场景插件协议（v0.13）**：`globalThis[Symbol.for('dsh.session-window.scenes')]` 提供 `{ version:1, register(def), list(), get(id) }`。`register` 接受 `{ id, name, plugin, description?, instructions?, steps?, materialScopes? }`，返回释放函数；`id` 需 2–49 位字母数字/下划线/短横线且不与已有场景冲突。插件场景仅存内存（`store.putTransientScene`），可被会话选择并参与提示词注入/资料范围提示；释放时自动 `removeTransientScene` 并清除指向它的会话选择。设置页将插件场景标为「插件 · plugin」且不提供编辑/删除按钮；`scene-save`/`scene-delete` 路由拒绝修改插件场景。自定义手动场景仍持久化在 `state.json`，二者互不影响。
- 独立窗口进程是 DSH 的子进程。正常停止 DSH 或重载插件时会被清理；若 DSH 被强杀，窗口进程可能残留，关闭窗口即可。当前重载插件后旧窗口可能残留到手动关闭；完整重启即可清掉。
- **场景后端拆分（v0.16）**：场景数据、场景 API（`/scene-mode-api`）、系统提示词段（`scene-mode:scene`）与第三方场景注册表迁入 `@local/dsh-preset-scene` 的 root plugin（`preset-scene/host.js`），只在 `scene` 预设 composition 中挂载；该插件直接 `inject = ['systemPrompt']` 以保持预设作用域，并通过可选 `ctx.inject(['webServer'])` 注册路由。状态存 `%DSH_HOME%/scene-mode/state.json`（首次运行从旧 `session-window/state.json` 迁移场景与会话选择）。`session-window` 仍全局提供通用窗口/答卷/交接摘要按钮，但不再注册场景提示词；客户端场景组件仍随全局包加载并按当前会话 preset 门控。由于 DSH 会在会话开始时固定预设 revision，**拆分前启动的旧场景会话不会获得新场景插件，需新建场景会话验证**。
- **旧场景代码清理（v0.16.1）**：从全局 `session-window/host.js` 删除旧的场景提示词辅助函数、场景插件注册表以及 `/session-window-api` 的 scene-state/scene-set/scene-save/scene-delete 分支；场景能力现在只有 `@local/dsh-preset-scene/preset-scene/host.js` 一份实现。客户端场景组件仍由 `session-window/client.js` 承载，但非 scene 会话不渲染且不请求 `/scene-mode-api`。
- **全局错题本与学习记录（v0.17）**：`host/learning-store.js` 维护独立状态 `%DSH_HOME%/learning-record/state.json`。首次加载时若该文件不存在，从旧 store snapshot 的各会话各视图 `study.attempts/wrong` 迁移（题目快照、章节、来源视图、错误次数；旧数据不删）。`submitAnswers` 判分后用 `learningStore.recordGrading` 写入作答并更新错题：答错 `wrongCount+1` 且 `resolved:false`，之后答对 `resolved:true` 保留条目；`session_view` 新增 `action:"wrongbook"`（可选 mastery: unresolved/resolved/all）供 AI 读取。设置页注册 `session-window-errorbook`（「错题本」）读取 `/session-window-api` 新动作 `wrongbook-list`/`wrongbook-set-resolved`/`wrongbook-remove`。测试 `test/learning-store.test.mjs` 覆盖迁移、累计、订正、手动改状态、删除。
- **一键错题复习卷（v0.18）**：错题本 UI 在筛选栏渲染「用当前筛选错题生成复习卷」按钮，读取当前可见错题 keys（由搜索词、掌握状态、章节、来源共同决定）与主视图活动 sessionId，调用 `/session-window-api` 的 `wrongbook-quiz`。宿主按 keys 过滤 `learningStore.listWrong()`、随机抽题/复制题目快照、重映射唯一 `wb-*` id，用 `buildChangedView(...,'ask')` 创建 `错题复习-<date>-<id>` 视图并设置 `quiz={source:'wrongbook', bank:null, ...}`，`openWindowFor` 打开原生窗口，视图保存在当前会话。实测筛选「藏象」得到 4 题并生成 `错题复习 · 2026/12/16 23:12:21` 窗口（状态文件中 5 blocks=标题+4 题，questionIds 已重映射）。未做：设置页选择抽题数量/题型/打乱选项（目前按全部当前筛选题、不限时、不打乱）。
- **底栏卡片可收起（v0.18.1）**：`PendingDock` 每个卡片旁加 `×`，`dismiss(item)` 调用 `/session-window-api action:"dismiss-pending"` → `store.dismissPending(sessionId,name)`。已交卷视图只删除 `handoff`（保留 submission/grading/study）；未交卷视图删除 `handoffEnabled/reopenable`（保留 blocks/draft/view）。UI 立即从列表移除卡片。已实测当前会话旧答卷卡与测试复习卷卡收起后底栏清空；状态检查旧 `中医基础·混合题型单元测试（三测）` handoff 已 false，测试复习卷不再有 handoffEnabled/reopenable。
- **答卷交接去重（v0.19）**：`PendingDock` 在 `draftText` 已包含 `（name: <view>）` 时不渲染「引用到输入框」按钮（清掉输入后重新出现）。`web/window.js` 在 `renderView` 中按 `view.handoffEnabled === true` 隐藏 `#note-input`；`serializeDraft`/`submit` 在此模式下忽略该字段，避免隐藏旧备注进入提交。`wait:true` 阻塞模式仍显示补充说明。窗口成功提示改为说明可写在会话输入框。主输入框因此成为唯一补充说明入口。
- **错题本清理与订正闭环（v0.20）**：`LearningStore.clearAll()` 清空 `wrong`/`attempts` 并写 `clearedAt`，保留 `migratedAt`；`recordGrading` 对首答正确且尚无错题记录的题直接跳过，不再产生 `wrongCount:0` 的空条目；`summary()` 只统计 `wrongCount>0` 的错题。一键复习卷将 `wrongKeysByQuestionId` 写入 `view.quiz`；`submitAnswers` 调用 `recordGrading` 传入该 map，使重映射后的 `wb-*` 题答对/答错更新原始错题而非新建条目。设置页错题本新增「清空错题本」按钮调用 `/session-window-api action:"wrongbook-clear"`。实测与清理见 README v0.20。
- **复习卷可配置选项（v0.21）**：`ErrorBookSection` 新增 `quizCount/quizMinutes/quizShuffleQuestions/quizShuffleOptions` 状态与「复习卷设置」行；`makeQuiz` 校验题量正整数、限时 0–1440 分钟，并向 `wrongbook-quiz` 发送 `count/timeLimitSec/shuffleQuestions/shuffleOptions`。宿主的 `wrongbook-quiz` 相应抽题、打乱（choice.options、match.right）、设置 `deadlineAt` 与副标题，返回配置；`quiz` 元数据保存这些字段。实测见 README v0.21。
- **错题自定义标签（v0.22）**：`LearningStore.setTags(key,tags)` 去重校验并保存；`recordGrading` 不再覆盖已有条目的 `tags`，避免用户标签被后续作答清掉。宿主 `/session-window-api wrongbook-set-tags` 更新标签并返回统计。`ErrorBookSection` 增加 `wrongTagFilter`、`allWrongTags`、按错题标签下拉筛选、卡片标签芯片与「编辑标签」prompt。README v0.22 说明测试覆盖与未做 UI 点击验收。

- **错题批注、历史与分析看板（v0.23）**：`state.version=2`；`snapshotWrong` 补 `note`/`history` 并转 ISO；`recordGrading` 初始化并追加 `history`（最多50），不覆盖 note/tags；`setNote` 校验≤2000字；`summary` 增 repeatedWrong/totalMistakeCount。宿主新增 `wrongbook-set-note`。`ErrorBookSection` 增 `repeatOnly/viewMode/noteEditingKey/noteDraft/historyOpen` 与 `saveNote`，统计 `chapterStats/sourceStats/trendDays`，渲染 `analyticsEl` 与批注编辑区、历史时间线。实测数据见 README v0.23；测试数据已清空。

- **错题本备份（v0.24）**：`LearningStore.exportData()` 返回 `{kind:'dsh-wrongbook-backup',version:1,exportedAt,wrong,attempts}`；`importData(raw)` 校验后按 key/id 安全合并，保留本地已有错题不覆盖，尝试保留最新500条。宿主新增 `wrongbook-export`/`wrongbook-import`；`ErrorBookSection` 增加 `exportBook`（Blob 下载）、`importBook`（隐藏 file input）与两个按钮。实测见 README v0.24。

- **错题本顶部视图门控（v0.25）**：`apply(ctx)` 内定义 `SceneErrorBookGate`（注册于 `conversation.input.left` id `session-window-scene-errorbook-gate`），通过 `props.useSessions` 取 `agentPreset`，`scene-state`/`dsw-scene-change` 取场景，仅 scene+study 时用 `ctx.slots.register` 动态注册 `conversation.view` id `scene-errorbook`（order60，label 错题本）及设置入口，cleanup注销。`SceneDock.choose` 成功后派发 CustomEvent `dsw-scene-change`。实测真实场景学习会话出现tab并可打开，创造模式会话无tab/无设置入口。

- **场景能力门控（v0.26）**：`SceneErrorBookGate` 状态由 sceneId 改为 capabilities[]，事件 detail 带 capabilities；eligible 判断 `capabilities.includes('errorbook')`。`sceneHasCapability(sessionId,'errorbook')` 守卫 session_view wrongbook、wrongbook-quiz、submitAnswers 的 recordGrading。SceneSettingsSection 移除 libraries/materialScopes 字段，卡片显示能力状态。需重启 DSH 后生效；preset-scene v1.2.0 提供能力 API。

- **模糊/主观题判分（v0.27）**：`blocks.js` input 分支校验 `grading.mode` (exact/variants/manual/self_assess) 与 rubric；非 input 使用 grading 报错；`interactiveOf` 输出 gradingMode；`gradeAnswers` pending 项 correct:null/pendingReview:true 并单独统计 pendingCount/pendingMaxScore，自动统计只计布尔 correct。`host/learning-store.js recordGrading` 跳过非布尔 correct。`host.js` 新增 `resolvePendingReview`、本地 `/api/resolve-pending` 路由（`host/server.js`），submitAnswers 的 local study wrong、chapter 统计、bank SM-2、global recordGrading 均跳过 pending；resolve 后重算并可选写 errorbook。`web/window.js` 渲染 pending 反馈与自评/复核按钮；`window.css` .is-pending。工具说明增补 grading 字段；题库保存允许 manual/self_assess 无 answer 但有 rubric。已临时数据实测见 README v0.27。

- **手动复习卷映射（v0.28）**：PARAMETERS 增 `wrongKeysByQuestionId`；buildChangedView 保存前验证并写入 `view.quiz.wrongKeysByQuestionId`，不改变既有 recordGrading 映射路径。工具说明补充优先一键复习卷与手动传映射要求。用户真实三条错题已按其已提交的复习卷 3/3 对结果对账为 resolved（备份 deliverables/backups/learning-record-before-reconcile-20261217.json）。

- **题型分区组内打乱（v0.29）**：新增 `QUIZ_KIND_ORDER/LABELS`、`quizQuestionKind`、`sectionedQuestions`；`quiz` 与 `wrongbook-quiz` 都按题型分组，在组前插 heading；`shuffleQuestions` 只作用于组内。`quiz` 返回 `sections` 并修复 `questionIds` 仅题目；`client.js` 复习卷设置文案改为「组内打乱题序」，toast/subtitle 明示按题型分区。已用临时卷验证顺序，验后关闭。

- **连线题真实连线（v0.30）**：`web/window.js` match 分支用 `.match-board` + `.match-column` 左右按钮 + absolute SVG `.match-lines` 替换旧 select 行；新增 `drawLines`（端口坐标计算、贝塞尔路径、ResizeObserver/RAF）、`connect`（一对一改连）、Pointer Events 拖拽（pointerdown/move/up/cancel、setPointerCapture、elementFromPoint 命中）、键盘/点击选择、清除按钮。`window.css` 新增 `.match-node/.match-port/.match-line/.match-actions` 样式，旧 `.match-*` 行样式保留未用。CUA 实际点击/拖拽/改连/清空/提交均实测见 README v0.30。

- **连线拖拽反馈（v0.31）**：`web/window.js` match 分支新增 `hoverRight`、`leftLabels/rightLabels`、`statusEl`；`drawLines` 切换 `board.is-dragging`、右侧 `is-drop-target`、吸附目标 port 并设置实时提示；pointermove 用 elementFromPoint 检测右侧目标，pointerup/cancel/connect/clear 清理 hover。`window.css` 将 `.match-lines` z-index 提到3并增强 temp 线，增加 candidates 端口脉冲、drop-target 高亮/上浮、hint 主题色。实测中途截屏见 README v0.31，测试视图已关闭。

- **题目图片（v0.32.0）**：`host/blocks.js` 新增 normalizeImage/optionalImageList/attachQuestionImages，BLOCK_TYPES 加 image；choice options 支持 image/images、四类交互题支持 images/explanationImages、独立 image 块。`host.js` 新增 mediaDir/MAX_IMAGE_BYTES/detectImageKind/storeImageBuffer/materializeImageSrc/materializeMediaValue，normalizeOrThrow 物化图片为 /media/<sha256>.<ext>，createLocalServer 传 mediaDir；`host/server.js` 新增 GET /media 受 token 保护的文件响应。`web/window.js` 新增 imageSrc/openImageLightbox/closeImageLightbox/renderImageFigure/renderImageList，题干/选项/解析/独立块渲染与错误降级，renderView 关闭遗留灯箱；`web/window.css` 新增图片、图注、降级、灯箱样式（关闭按钮top52）。`test/blocks.test.mjs` 增加图片 schema/判分不受影响/非法图片用例，2个测试文件通过。实测见 README v0.32。

- **v0.33.0 UX第一批**：`client.js` 修 onOpen detail；新增 SnapshotImage/SnapshotQuestionDetails/snapshotAnswerText/snapshotOptionLabel/snapshotSearchText/REVIEW_PREFS_KEY/loadReviewPrefs/saveReviewPrefs；ErrorBookSection 加载/保存复习偏好、增强空状态、卡片渲染选项/图片/可读答案、搜索覆盖选项与图注。`host.js` `/session-window-api` 增加 media action读缓存为dataURL。真实UI验证错题图片题夹具（两图+两选项）与空状态/偏好重载保留；验后恢复学习记录与媒体、prefs恢复默认。测试2文件通过。

- **v0.34.0 第二批**：`web/window.js` 新增 refreshAnswerCard/buildAnswerCard 与 answer-card DOM、markedQuestions/markedViewKey；renderQuestion 引入 locked/deadlinePassed 全面禁用控件与拖拽；submit(force,auto) 支持 deadlinePassed 锁与失败2秒重试；tickDeadline 到点锁定并自动重试；refreshFooter 过期分支；host submitAnswers 晚交幂等与草稿/冻结答案结算；`web/window.css` 增答题卡/锁定/高亮样式；`client.js SceneSettingsSection` 新增能力复选/materialScopes 提交与新说明。`preset-scene/host.js scene-save` 用户场景能力白名单 library/errorbook + materialScopes。真实UI验证答题卡、15秒限时自动交卷只读；自定义场景表单与后端隔离单测通过，真实运行时需重启新场景会话生效。


## v0.35.0 架构整理：对外更名「交互式会话」，场景 UI 迁回 preset-scene（2026-12-19）
- **定位与改名**：本包对外显示名由「会话视窗」改为「交互式会话」（`locale/zh.json` title/description、`locale/en.json`、package description、README、工具描述同步）；它仍是全局安装的 Host 插件，任何预设会话都可调用 `session_view`。内部包名 `dsh-session-window`、entryId `include:session-window`、数据目录 `%DSH_HOME%/session-window`、API `/session-window-api`、工具名 `session_view`、客户端模块 id 全部保留，不迁移旧数据。新增全局 readiness 标记 `Symbol.for('dsh.session-window.installed')`（含 version/tools/api），供 preset-scene 做依赖检测；插件停止时清理。
- **迁出代码**：`client.js` 不再包含/注册 `SceneDock`（输入框场景下拉）、`SceneSettingsSection`（设置→场景管理）、`HandoffButton`（普通会话的交接摘要按钮）。三段代码迁至 `preset-scene/client.js`（模块 id `@local/dsh-preset-scene`），注册槽位改为 `preset-scene-dock` / `preset-scene-handoff` / `preset-scene-settings`。`session-window/client.js` 保留通用工具调用卡片、PendingDock、通用答卷交接与答题/错题本相关；`SceneErrorBookGate` 仍作为交互式会话的可选学习能力门控薄层保留（读取 scene capabilities 决定是否显示错题本和写入错题记录），不定义场景规则。
- **通用能力不变**：`session_view` 全局可用（真实普通会话中加载/调用验证过），弹窗/答题/判分/答题卡/限时自动交卷/错题本等仍由本包提供。
- **v0.35.0 真实 UI 验证**：重载后普通会话底部出现由 preset-scene client 提供的「交接摘要」按钮；在临时空白会话选择「场景模式」后，设置侧栏出现「知识库 / 场景 / 错题本」，迁出的设置页能取到场景列表并显示内置「学习」卡与能力表单，输入框出现迁出的「场景：学习」下拉。验证后切回原会话；未发消息，场景状态未改。

- **v0.36.0 可视化呈现策略**：`host/auto-present.js` 新增纯函数 extractMarkdownTables/autoPresentTransform/bindAutoViewName/makeAutoViewSpec/autoViewName/inspectAssistantChunks/rewriteTextChunks；`host.js` 注入 llm/systemPrompt，持久化 settings.json，注册 presentation-guide section 与 llm/stream waterfall 缓冲改写，自动创建表格视图并在失败时保留原文/回滚视图；新增 API get-settings/set-settings；`client.js` 新增 PresentationSettingsSection 注册到 settings.section id session-window-settings order55。`test/auto-present.test.mjs` 覆盖截图样式表格、代码块排除、列行限制、转义/对齐/多表、规范化 view、chunk 重写与 replayState 清理。真实标准会话 E2E：无工具调用时自动弹窗4列×3行、正文移除原表只留提示+结论；提示词开关即时注入规则；验后恢复默认并清理。

- **2026-12-19 回滚**：按用户决定撤回 v0.36.0 自动呈现功能，恢复 v0.35.0 纯工具行为；client/host/locale/package 已还原，auto-present 模块/测试删除，运行时设置文件删除。v0.36 源码归档于 `deliverables/backups/session-window-v0.36-presentation-feature/`。上方 v0.36.0 章节仅保留为历史设计记录，不代表当前生效版本。

- **v0.37.0 平台 Phase 1**：新增 `host/platform.js`（CAPABILITIES 37项：12 action + 21 展示块 + 4 交互题型，三个内置策略、用户/插件策略、策略总开关、绑定、scope provider、resolveStrategy、describe、插件 API、platform.json 持久化/损坏回退）。`host.js` 注入 systemPrompt、注册 `session-window:interactive-strategy` section、全局符号 API、8 个平台 HTTP action。`client.js` 新增 `PlatformSettingsSection` 并注册 settings.section id session-window-settings order55。测试 `test/platform.test.mjs` 通过；真实 UI 验证默认策略注入、复制创建用户策略、切换全局默认、关闭总开关后提示词停用；验后清测试 platform.json、恢复 state 备份，重载后默认三内置策略。Phase2 UI 对接/导入导出待做。

- **v0.38.0 Phase 2**：平台 `listScopes()`/`availableScopes`；session-window strategy section order 660；PlatformSettingsSection 接收 sessionId、`bindingSelect`/`bindTarget` 渲染当前会话+availableScopes 绑定行；preset-scene host 注册 scene scope provider（liveSessions 判定）且在 dispose 清理；preset-scene client SceneSettingsSection 获取 platform-get 并通过 platform-bind/unbind 编辑每场景策略。真实 UI 验证场景学习绑定 conservative→null 持久化及两处 UI 同步；隔离测试 activeFor 顺序隔离；验后清理恢复。

- **v0.39.0 Phase 3**：`platform.js` 新增 STRATEGY_EXPORT_FORMAT/exportUserStrategies/importUserStrategies 并暴露于 API；`host.js` 可选注入 agentPresets/agents 注册 preset scope provider、所有 platform/import/export 请求前刷新 roster、新增 strategy-export/import HTTP；`client.js` 增加 hidden file input、导入文件读取/校验/API、导出 Blob 下载并提示。真实 UI 验证预设作用域列表与导入/导出弹系统对话框及导出 JSON 内容；测试清理恢复。

- **拆分 Stage 1（内部视图服务）**：新增 `host/view-service.js`，host 挂 `Symbol.for('dsh.interactive-session.view-service')`；`submitAnswers` 末尾 `viewService.emitSubmitted({sessionId,viewName,viewTitle,at,answers,note,grading,blocks,quiz})`；新增 `test/view-service.test.mjs` 通过，host 重载 normal。下一步把 bank/quiz/dashboard/wrongbook、SM-2、learningStore、错误本/学习 UI/学习提示词迁到 preset-scene/study。
