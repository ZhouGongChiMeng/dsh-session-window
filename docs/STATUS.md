# session-window 当前状态（权威清单）

> 这是“当前能力 / 当前限制”的单一事实源。历史变更看 [CHANGELOG.md](CHANGELOG.md) 与 `deliverables/`；发布说明与升级/回退见 [RELEASE.md](RELEASE.md)。
> 版本：v1.0.0（本地交付版，2026-12-30）。

## 这是什么

一句话：让 AI 把**表格、图表、看板、题目，以及 Word/PPT 文档内容**放进可拖出的独立原生窗口里展示/作答；聊天里只留一个短卡片。通用层只做「展示 + 交互通道」，不掺业务规则（判分、题库、错题本、排期归 `preset-scene`）。

## 快速上手

1. **安装**：DSH Desktop → 插件 → 添加插件，选本插件目录（本地目录安装）；或在已授权会话里 `plugin_manager install_bundle` 安装本目录。
2. **让 AI 用**：对话里说“用 `session_view` 把这份数据做成表格/图表/题目”，或直接 `session_view show` 一份 `blocks`。
3. **导入文档**：`session_view import path="xxx.docx/pptx"`（相对路径相对会话工作区；旧 `.doc/.ppt` 会自动转）。
4. **导出**：窗口内点导出，或 `session_view export format:"html|json|csv"`；HTML 自包含图片与音视频。

## 已知限制（速览）

详见下方「5. 已知限制 / 未做」。最常被问到的几点：不保留原版字体/配色/排版（样式保真归其它插件）；动画/切换/宏不保留；Word 内嵌音视频不提取；图表仅 bar/line/area/pie；HTML 导出超出大小或缺文件时回退文字占位。

## 1. 能力目录（45 项）

### 动作（11）
`show`、`update`、`ask`、`open`、`close`、`list`、`answers`、`history`、`table-query`、`export`、`import`。

### 展示块（30）
- 文本/结构：`heading`、`text`、`markdown`、`note`、`divider`、`quote`、`code`、`links`。
- 数据：`stats`、`progress`、`checklist`、`table`、`bar`、`line`、`area`、`pie`。
- 布局/导航：`slides`、`accordion`、`tabs`、`gallery`、`cards`、`drawer`（通用抽屉：触发按钮打开侧滑面板，内放任意静态展示块）。
- 媒体/公式：`image`、`audio`、`video`（含多语言字幕 `tracks`、可点击章节 `chapters`：≤8 且无子级 → 时间轴刻度；更多或嵌套 → 「章节」抽屉列表 + 起止时间）、`formula`。
- 结构：`steps`、`timeline`、`matrix`、`tree`。

### 交互题型（4）
`choice`、`input`、`judge`、`match`。

## 2. 导入（`session_view action:"import"`）

- 支持 `.doc` / `.docx` / `.ppt` / `.pptx`（旧格式经 DSH officeKit/LibreOffice 预转换，不依赖 WPS）。
- Word → 标题、段落、粗体/斜体/超链接、项目/编号列表（嵌套缩进）、引用、表格、图片、原生图表、公式（OMML→MathML）、SmartArt（steps/tree）、文本框、脚注/批注（note）、页眉/页脚（note）。
- PPT → `slides` 块；标题/副标题/要点/图片/表格/图表/备注/富文本与超链接/SmartArt（steps/tree）/内嵌音视频；公式转原生 `formula`。
- 复杂对象兜底：PPT 标记页、Word 整份文档（≤20 页）经 officeKit 渲染原版页面快照。

### 导入规模与格式限制
- Word 原生块 ≤200；PPT 每 80 页一个 slides 块。
- 图片：PNG/JPEG/WebP/GIF/BMP；单张 ≤20MB，导入总 ≤160MB。
- 音视频：WAV/MP3/M4A/OGG/MP4/WebM/MOV；≤80MB 复制进媒体缓存（导入总 ≤240MB）；更大的本地视频走 `/localfile` 流式引用（不复制、支持 Range 拖动）。
- 图表：bar/line/area/pie（doughnut 按 pie）；不支持的图表类型转数据表。
- 动画/切换/宏不保留；`p:transition`/`p:timing` 写入 warning。
- 原版字体/配色/复杂排版不保留（按产品决策由其它插件负责）。

## 3. 导出（`action:"export"`）

- 格式：`csv`、`json`、`html`。
- 表格 CSV 支持排序/筛选/分页；JSON 支持整视图或单表查询快照。
- HTML 自包含：`/media` 图片 data URL（单张 ≤10MB / 总 ≤32MB）；音视频 data URL（单文件 ≤20MB / 总 ≤64MB）；公式按白名单清洗后的 MathML 输出。
- 超限/缺失回退文字占位；不输出外部 URL 资源；HTML 转义。

## 4. 运维与安全

- 视图文件：`owner=session-window`，存 `<工作区>/views/<category>/`，7 天 / 200 份自动清理（pinned/active 除外）；设置页可列表/固定/删除。
- 媒体缓存：`%DSH_HOME%/session-window/media/<sha256>.<ext>`；删除视图文件时自动清理独占文件；设置页显示统计并支持手动清理孤立缓存。
- 媒体服务：`/media/<name>` 走 token 授权；`Accept-Ranges: bytes` 支持 Range/206/416。
- 安全：MathML 客户端/导出共用白名单（`web/mathml-allowlist.js`）；媒体名 sha256 白名单（`host/media-types.js`）；CSP default-src 'self'（含 `img-src`/`media-src` 的 `data:` 放行，本地字幕与媒体才可加载）；HTML 转义；路径穿越拒绝。

## 5. 已知限制 / 未做

- Word 内嵌音视频未提取；仅 PPT MEDIA 形状。
- 公式 OMML 为常见结构子集；`menclose` 边框在 Chromium MathML Core 不显示可见框。
- SmartArt 真实验证覆盖「基本流程 / 层次结构」；其它版式可能退化、截断或走原版快照。
- 图表仅 bar/line/area/pie；scatter/radar/组合图不支持。
- Word 修订、分栏、目录、页眉页脚图片/域未提取；页眉页脚文字追加为文末 note。
- 动画/切换/宏不保留；音视频自动播放时序不保留（原生播放器按需播放）。
- HTML 音视频导出仅在 mp3/mp4 上真实验证；webm/mov/m4a/ogg 的 MIME 映射已定义未逐一实测。
- 视频 `chapters` 与 `tracks` 已用真实 H.264/AAC MP4 + 两条 WebVTT 字幕做无头 Edge 交互回归（`npm run e2e:video`）：时间轴 marker 点击真实跳秒并高亮/更新“当前章节”、>8 章节抽屉点击条目真实跳秒并高亮、中文/英文轨道切换后 `activeCues` 正确；`video-open`（错题回视频路径）按章节打开并带 `focus/seek` 定位：时间轴跳到对应秒并高亮，抽屉自动展开、目标条目高亮、note 可见。导出 HTML 仍为静态章节/字幕（不产生导出页内的跳秒交互）。
- 无全文搜索/目录；无 PDF 导出；无自动全局媒体 GC（仅手动 + 删除视图触发）。

## 6. 测试与回归

- 默认自动化测试 11 个文件：`blocks`、`platform`、`view-service`、`store`、`view-files`、`host-view-files`、`video-chapters`、`data-ops`、`host-office-import`、`media-cache`、`media-store`。
- 覆盖率：`npm run coverage`（Node 内置 `--experimental-test-coverage`），当前约 行 82% / 分支 69% / 函数 81%。
- CI：`.github/workflows/ci.yml` 在 GitHub Actions（ubuntu）已跑绿——语法/版本门禁、11 个默认测试、真实回归（`--ci` 跳过 WPS/ffmpeg）、两级 DOM e2e + 视频真实交互 e2e（无 Edge/ffmpeg 自动跳过）。
- 可选真实回归：`npm run test:real`（`node scripts/real-regression.mjs`），生成合成夹具并可选调用 WPS COM / ffmpeg 生成真实 SmartArt / 音视频后由生产 importer 校验；支持 `--skip-wps` / `--skip-ffmpeg` / `--keep`。
- DOM 冒烟：`npm run e2e`（静态块渲染）与 `npm run e2e:quiz`（choice/input/judge/match 渲染 + `/api/submit` 提交 + `answers` 回读评分）；均用无头 Edge `--dump-dom`，无 Edge 时 SKIP。
- 视频真实交互回归：`npm run e2e:video`（`scripts/e2e-video.mjs`）用 ffmpeg 生成真实 MP4、创建时间轴与抽屉两个视图，通过无头 Edge DevTools Protocol 实际点击 marker/抽屉条目并读取 `video.currentTime`、`textTracks`/`activeCues`，并覆盖 `video-open` 的 `focus/seek` 定位路径（时间轴高亮、抽屉自动展开 + note）；无 Edge 或 ffmpeg 时 SKIP。
- 真实运行时验收：设置页媒体缓存卡片（统计/清理/confirm）；真实文件导入（PPT/Word/大文件）；窗口截图；HTTP Range。

## 7. 版本

- 当前：**v1.0.0**（开源发布版，GitHub 公开仓库 `ZhouGongChiMeng/dsh-session-window`；Git tag `v1.0.0`；npm 已发布 `dsh-session-window@1.0.0`）。
- 主线：通用交互式窗口/视图服务；Word/PPT 导入；原生展示块；自包含导出；媒体缓存管理；视频真实交互回归（2026-12-30）；错题回视频：`video-chapters-list` / `video-open` + 窗口 `focus/seek` 定位（2026-12-30）。
