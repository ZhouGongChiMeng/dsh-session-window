# 交互式会话 · dsh-session-window

> 版本：**1.0.0**（MIT 开源发布版；GitHub 仓库 `ZhouGongChiMeng/dsh-session-window`；npm 包 `dsh-session-window@1.0.0` 已发布）。
> 当前能力、限制与测试的权威清单见 [docs/STATUS.md](docs/STATUS.md)；完整历史变更（v0.1 → v0.86）见 [docs/CHANGELOG.md](docs/CHANGELOG.md)；1.0.0 发布说明与升级/回退见 [docs/RELEASE.md](docs/RELEASE.md)。

一个 DeepSeek Harness 全局插件：让 AI 把表格、图表、看板、可作答题目，以及 Word/PPT 文档内容放进**可拖出的独立原生窗口**（或 DSH 右侧栏）展示与交互，聊天里只留下一张短卡片。

> 原「会话视窗」自 v0.35.0 起对外改名为**交互式会话**。内部包名 `dsh-session-window`、配置 entryId、状态目录 `%DSH_HOME%/session-window` 与工具名 `session_view` 保持不变，避免破坏已有数据与配置。

## 定位

- **通用层只做「展示 + 交互通道」**：展示块、题目渲染、提交与判分、媒体播放、导出/导入、视图文件与媒体缓存管理。
- **业务规则不下沉**：场景定义与切换、题库、组卷、错题本、SM-2 复习、学习看板都在 `preset-scene` 的 `study_view`；本插件不定义场景。
- 两个展示面：独立 Electron 窗口（`/window` 页面）与 DSH 右侧栏内嵌同一页面；设置页可切换「弹窗优先（默认）/ 右侧栏优先」。

## 安装

在 DSH Desktop 的 **插件 → 添加插件** 里选择本插件目录（本地目录安装）；或在已授权会话里用 `plugin_manager install_bundle` 安装本目录：

```text
<本插件目录>    # 把仓库克隆或下载到任意目录后选择该目录
```

- 从 GitHub 获取：`git clone https://github.com/ZhouGongChiMeng/dsh-session-window.git`。
- 从 npm 获取：`npm install dsh-session-window@1.0.0`（或 DSH 插件管理器按包名安装）。
- 兼容性：`engines.dsh: ^0.3.0-rc.2 || ^0.4.0-rc.1`（当前运行环境 DSH 0.4.0-rc.1 已验证）。
- Office 导入依赖 DSH 自带 Python（python-docx / python-pptx）与 LibreOffice officeKit（仅旧 `.doc/.ppt` 预转换）；视频/字幕/图片/音频不依赖外部服务。
- 安装后在任意会话里让 AI 使用 `session_view` 工具，例如：

> 用「渠道营收」做一个会话视窗，把这张表画成表格和柱状图。

## 能力速览（45 项）

- **动作（11）**：`show`、`update`、`ask`、`open`、`close`、`list`、`answers`、`history`、`table-query`、`export`、`import`。
- **展示块（30）**：文本（`heading` `text` `markdown` `note` `quote` `code` `divider` `links`）、指标与进度（`stats` `progress` `checklist`）、数据与图表（`table` `bar` `line` `area` `pie`）、图示（`steps` `timeline` `matrix` `tree`）、布局（`slides` `accordion` `tabs` `gallery` `cards` `drawer`）、媒体与公式（`image` `audio` `video` `formula`）。
- **交互题型（4）**：`choice`、`input`、`judge`、`match`；支持判分、解析、题目图片、限时自动交卷/锁定、不回答、自评/待人工复核、输入区答卷（`ask` 默认 handoff 不阻塞，`wait:true` 才阻塞）。
- **表格/图表交互**：表格排序、筛选、`table-query`、导出筛选后 CSV；柱/折线/面积图例显隐与悬停提示、饼图突出；窗口内打印、导出 HTML/JSON。
- **视频学习**：
  - `video` 块支持多语言 WebVTT 字幕 `tracks`（`.vtt`/`.srt`/内联 WEBVTT，自动转 data URL）与可点击章节 `chapters`（`time`/`title`/`note`/`children`）；≤8 且无子级显示时间轴，更多或嵌套自动收进「章节」抽屉（带起止时间与 note）。
  - 大本地视频（>80MB）走无状态 `/localfile/<base64url>` 流式引用（支持 Range 拖动），重载/重启后仍可播放。
  - 窗口 URL 支持一次性 `?focus=<章节标题>&seek=<秒>`：自动跳秒、高亮章节；章节在抽屉里时自动展开并滚动定位、note 可见。
- **错题回视频**：配套的可选插件 `preset-scene`（不在本仓库，另行分发）的错题本里，匹配到视频章节的错题会显示「看视频讲解 · mm:ss」按钮；点击经本插件 `/session-window-api` 的 `video-chapters-list` / `video-open` 打开对应视频视图并定位到该题章节。
- **Word/PPT 导入**：`.doc`/`.docx`/`.ppt`/`.pptx` → 原生块/原生幻灯片（标题、段落、嵌套列表、表格、图片、原生图表、公式 OMML→MathML、SmartArt→steps/tree、脚注/批注、页眉页脚、演讲者备注、PPT 内嵌音视频、复杂对象原版快照兜底）。
- **导出**：CSV（当前排序/筛选结果）、JSON（整视图或表格查询快照）、自包含 HTML（内嵌图片/音视频、清洗后 MathML；超限/缺失回退文字占位）。
- **视图文件**：`show/ask` 自动保存到 `<工作区>/views/<category>/*.dshview.json`；`update`/交卷/复核/自评写回同一文件；默认 7 天 / 200 份清理（pinned/active 除外）；支持自定义视图目录；设置页「通用窗口文件」可打开/固定/删除，会话顶部「视图」标签页可一键重开。
- **媒体缓存**：`%DSH_HOME%/session-window/media/<sha256>.<ext>`；删除视图时清理仅被该视图引用的媒体；设置页显示统计并支持清理孤立缓存。
- **跨插件接口**：
  - `globalThis[Symbol.for('dsh.interactive-session.view-service')]`（v3：`show/update/open/close/get/list/getSubmission/onSubmitted/onClosed/onReview/queryTable/exportView`）供同进程插件弹窗、读提交、查表与导出；
  - `globalThis[Symbol.for('dsh.interactive-session.platform')]` 交互式策略平台（作用域绑定、策略库、导入导出）；
  - `/session-window-api` 浏览器同源 HTTP：视图列表/打开/文件操作、媒体缓存统计清理、`video-chapters-list` / `video-open` 等。

## 视频学习与「错题回视频」

- 题库、组卷、错题本与看板由配套的可选插件 `preset-scene`（不在本仓库，另行分发）提供；本插件负责视频视图渲染与定位通道。
- 错题本里每条匹配到视频章节的错题有「看视频讲解 · mm:ss」按钮：点击后打开已保存的视频视图，`focus/seek` 定位到该题章节；章节在抽屉里时自动展开、滚动到该题并高亮，`note` 讲解要点直接可见。
- 演示：只要 `video` 块带上 `chapters`（每项含 `time` 秒、`title`、可选 `note`），就会渲染成时间轴（≤8 且无子级）或「章节」抽屉（>8 或有子级）；`?focus=<章节标题>&seek=<秒>` 由外部调用方传入即可定位。

## 测试与回归

需要 Node 22+（本机使用 DSH 自带 Node）；Office 测试需要 DSH 自带 Python 或设置 `DSH_PYTHON`。

```bash
npm run check        # 语法/版本门禁：24 个 JS、8 个 Python、package / readyMarker / STATUS 版本一致
npm test             # 11 个默认测试文件（含 video-chapters；Office 导入测试在缺少 Python 库时会跳过相关断言）
npm run e2e          # 无头 Edge 静态块渲染冒烟（无 Edge 自动 SKIP）
npm run e2e:quiz     # choice/input/judge/match 渲染 + 提交 + answers 回读
npm run e2e:video    # ffmpeg 生成真实 MP4 + 中英文 WebVTT；真实点击跳秒/字幕切换/video-open 定位（7 项断言）
npm run test:real    # 可选真实导入回归（--ci 跳过 WPS/ffmpeg）
```

- **1.0.0 交付前实测（2026-12-30，本机 Edge + ffmpeg）**：`check` 通过；默认测试 11/11；e2e 1/1；e2e:quiz 3/3；e2e:video 7/7。
- CI：`.github/workflows/ci.yml`（ubuntu）跑语法/版本门禁、11 个默认测试、真实回归（`--ci`）、e2e 冒烟/quiz/video（无 Edge/ffmpeg 自动跳过）。
- 覆盖率参考：约行 82% / 分支 69% / 函数 81%（`npm run coverage`）。

## 已知限制（速览）

- 不保留 Office 原版字体/配色/复杂排版；动画/切换/宏不保留；Word 内嵌音视频不提取；图表仅 bar/line/area/pie；公式为常见 OMML 子集；SmartArt 充分验证「基本流程/层次结构」，其余版式可能退化或走原版快照。
- HTML 导出为静态页（视频章节/字幕为静态列表，无跳秒交互）；音视频导出仅 mp3/mp4 真实验证；无 PDF 导出。
- 无全文搜索/目录；无自动全局媒体 GC（仅手动清理与删除视图触发）。
- 视频交互回归覆盖 Chromium/Edge（目标运行环境）；Firefox/Safari 未测。
- 完整清单与逐项说明见 [docs/STATUS.md](docs/STATUS.md)。

## 文档索引

- [docs/STATUS.md](docs/STATUS.md) — 当前能力 / 限制 / 测试的权威清单
- [docs/RELEASE.md](docs/RELEASE.md) — 1.0.0 发布说明、兼容性、发布检查清单、升级与回退
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — v0.1 → v0.86 全部历史变更（原 README 版本小节）
- [docs/DETAIL.md](docs/DETAIL.md) — 架构、数据流与实现细节
- [docs/PLATFORM_DESIGN.md](docs/PLATFORM_DESIGN.md) — 交互式策略平台设计
- [docs/SCENARIOS.md](docs/SCENARIOS.md) — 场景与通用层的边界

## 仓库与许可

- Git 仓库：`https://github.com/ZhouGongChiMeng/dsh-session-window`（`main`；1.0.0 对应 tag `v1.0.0`）。
- 许可证：MIT（见 `LICENSE`）。
- 开源发布：源码与文档按 MIT 许可开源；npm 上已发布 `dsh-session-window@1.0.0`（https://www.npmjs.com/package/dsh-session-window）。
