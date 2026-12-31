# session-window 1.0.0 发布说明

日期：2026-12-30
版本：**1.0.0**（MIT 开源发布版；Git tag `v1.0.0`；npm 已发布 `dsh-session-window@1.0.0`）
对应提交：见 `git log`（1.0.0 版本提交）

## 1. 这一版是什么

`dsh-session-window`（对外显示名「交互式会话」）是 DeepSeek Harness 的全局插件：AI 通过 `session_view` 把表格、图表、看板、可作答题目、Word/PPT 文档内容放进独立原生窗口或 DSH 右侧栏；本插件只做通用展示与交互通道，题库/错题本/复习/场景在 `preset-scene`。

1.0.0 不是单一功能上线，而是把 v0.86 主干收口为可交付版本：

- 能力：45 项（11 个动作 + 30 种展示块 + 4 种交互题型），详见 `docs/STATUS.md`。
- 视频：多语言 WebVTT 字幕、可点击章节（时间轴/抽屉自适应）、大本地视频无状态流式引用、`focus/seek` 章节定位；真实交互回归 7 项断言通过。
- 错题回视频：`video-chapters-list` / `video-open` 接口 + 配套可选插件 `preset-scene`（不在本仓库）错题本「看视频讲解」按钮。
- 文档收口：README 精简为当前说明（约 6 KB）；v0.1 → v0.86 历史全部移入 `docs/CHANGELOG.md`；`docs/STATUS.md` 作为唯一权威清单；新增本发布说明。
- 打包元数据：`package.json` 增加 `repository` / `homepage` / `bugs` 字段（指向 GitHub 仓库）。

## 2. 交付前验收（2026-12-30，Windows + DSH 0.4.0-rc.1）

| 项目 | 命令 | 结果 |
| --- | --- | --- |
| 语法/版本门禁 | `npm run check` | 通过（24 JS、8 Python、版本一致） |
| 默认自动化测试 | `npm test` | 11/11 文件通过（blocks、platform、view-service、store、view-files、host-view-files、video-chapters、data-ops、host-office-import、media-cache、media-store） |
| 静态块 DOM 冒烟 | `npm run e2e` | pass=1 fail=0 |
| 判分 e2e | `npm run e2e:quiz` | pass=3 fail=0 |
| 视频真实交互 e2e | `npm run e2e:video` | pass=7 fail=0 |
| 场景插件测试（配套 preset-scene 1.10.0，不在本仓库） | `npm test`（preset-scene） | 9/9 文件通过 |

`e2e:video` 覆盖：时间轴 3 章节与抽屉 10 章节渲染、点击时间轴 marker 真实跳秒/高亮/更新当前章节、点击抽屉条目跳秒/高亮/note、中英文两条 WebVTT 加载与切换后 `activeCues`、`video-open` 定位时间轴章节（4.00s + 高亮 + label）、`video-open` 定位抽屉章节（6.00s + 抽屉自动展开 + 目标条目 active/focus + note 可见）。

## 3. 兼容性

- DSH：`engines.dsh: ^0.3.0-rc.2 || ^0.4.0-rc.1`；当前 0.4.0-rc.1 实测通过。
- `preset-scene`：peer `dsh-session-window >=0.35.0`（1.0.0 满足）；错题回视频按钮需要 preset-scene ≥ 1.9.0 与 session-window ≥ 0.86.0。
- 可选：`dsh-knowledge-library`（仅 `preset-scene` 资料库能力需要）。
- Node：测试与脚本需 Node 22+（CI 用 Node 22）。
- 浏览器面：Chromium/Edge（DSH 桌面端）；Firefox/Safari 未测试。

## 4. 安装 / 升级

1. DSH Desktop → 插件 → 添加插件 → 选择本插件目录；或在已授权会话里 `plugin_manager install_bundle` 安装本目录；也可从 GitHub 克隆后选择目录。从 npm 安装可选（需先发布 `dsh-session-window`）。
2. 开发时可在 profile 中以 `link:` 方式挂载本目录；更新代码后重启 DSH 即可加载（配套 `preset-scene` 的改动也需要重启；旧会话里已打开的窗口建议关闭重开）。
3. 首次运行会自动创建 `%DSH_HOME%/session-window/`（`state.json`、`media/` 等）；视图文件存工作区 `views/<category>/*.dshview.json`。

## 5. 数据与回退

- 状态：`%DSH_HOME%/session-window/state.json`（会话视图、偏好、平台策略）；媒体：`%DSH_HOME%/session-window/media/`；视图文件：`<工作区>/views/`。升级不改数据结构；新增 `video-chapters-list` / `video-open` 为只读扫描 + 已有打开通道，不迁移旧数据。
- 回退到上一版：`git checkout v0.86.0`（或上一提交）并重启 DSH；同一 `state.json` 向下兼容（0.86 只新增了读取接口与窗口 URL 参数，未改变存储结构）。
- 错题回视频对旧数据的兼容：仅在错题本 UI 增加按钮；不改错题记录、题库与作答数据。
- 回退前建议备份 `%DSH_HOME%/session-window/state.json`。

## 6. 已知限制（完整见 docs/STATUS.md）

- Office 导入不保留原版样式；动画/切换/宏不保留；Word 内嵌音视频不提取；图表仅 bar/line/area/pie；公式/ SmartArt 为常见子集或走原版快照。
- 导出 HTML 为静态页；无 PDF 导出；无全文搜索/目录；无自动全局媒体 GC。
- 错题回视频：同一章节标题出现在多个视频时按视频 `updatedAt` 取最新；按题号匹配必须通过「标题相关」或「note 关键词重合」旁证；没有活动会话时按钮提示先打开会话页；右侧栏模式下经排队在 1.5s 轮询内打开。
- 视频交互回归仅覆盖 Chromium/Edge。

## 7. 后续如何发布新版本（维护者清单）

1. 改代码与文档；同步更新 `package.json` 版本、`host.js` 的 `readyMarker.version`、`docs/STATUS.md` 版本（`npm run check` 会校验三者一致）；在 `docs/CHANGELOG.md` 顶部按版本追加小节（或说明）。
2. `npm run check`、`npm test`、`npm run e2e`、`npm run e2e:quiz`、`npm run e2e:video`（无 Edge/ffmpeg 的机器会 SKIP，CI 有同等兜底）。
3. 提交并推送 `main`；`git tag -a vX.Y.Z -m "…" && git push origin vX.Y.Z`。
4. 发行到 npm（可选）：`package.json` 已就绪（`private: false`，`files` 白名单为 `host.js`、`host/*.js`、`host/*.py`、`client.js`、`window-host`、`web`、`locale/*.json`、`docs`、`icon.svg`、`README.md`、`cordis.patch.yml`、`LICENSE`，并有 `.npmignore` 排除 `__pycache__` / `*.pyc`；55 个文件、约 1.1 MB）。首次发布（2026-12-31）使用启用 Bypass 2FA 的细粒度访问令牌执行 `npm publish --access public`；后续发布请开启账号 2FA（安全密钥/Windows Hello/手机通行密钥）后执行 `npm publish --access public` 并按提示完成验证。`dsh-session-window@1.0.0` 已发布到 npm。
5. GitHub 开源：公开仓库为 `https://github.com/ZhouGongChiMeng/dsh-session-window`（Public），1.0.0 以干净的单提交历史发布并打 `v1.0.0` 标签；后续公开展示版本用干净的发布提交推送，不携带内部开发历史与本机路径。

## 8. 开源清单（1.0.0）

- [x] `LICENSE`：MIT（`dsh-session-window contributors`）。
- [x] `README.md` / `docs/STATUS.md` / `docs/RELEASE.md` 不含本机绝对路径与个人示例文件名；`docs/CHANGELOG.md` 已去除个人文档路径。
- [x] `package.json`：`private: false`，补齐 `repository` / `homepage` / `bugs` / `license` / `engines` / `files` / `keywords`。
- [x] 无密钥、无 token、无本机私有数据文件；测试夹具为合成数据；`test/*.asar` 产物已从版本控制移除并忽略。
- [x] npm 打包排除本地生成的 Python 字节码缓存（`host/*.js` + `host/*.py` 白名单与 `.npmignore`；`npm pack --dry-run` 55 个文件、约 1.1 MB）。
- [x] 测试/门禁：`npm run check`、11 个默认测试、e2e 冒烟/判分/视频（7 项）通过。
- [x] GitHub 公开仓库：`https://github.com/ZhouGongChiMeng/dsh-session-window`（Public），推送干净单提交历史与 `v1.0.0` 标签。
- [x] npm 已发布：`dsh-session-window@1.0.0`（2026-12-31，55 个文件、约 1.1 MB，https://www.npmjs.com/package/dsh-session-window）。
