# 交互式会话平台设计（草案 v0.1）

> 状态（2026-12-19 更新）：**Phase 1 + Phase 2 + Phase 3 平台核心已实现，session-window v0.39.0 / preset-scene v1.5.0**。Phase 3：用户策略 JSON 导入/导出、Agent 预设作用域枚举与绑定 UI、第三方插件策略列表展示/复制为我的策略（只读来源）；后续继续按能力描述符扩展更多工具包块/媒体。Phase 1：工具能力层保持纯 `session_view` 显式调用，新增声明式交互式策略库、全局总开关/默认策略、设置页策略管理与预览。Phase 2：设置页新增当前会话与已注册作用域绑定 UI；preset-scene 注册 scene scope provider，并在场景设置中为每个场景选择交互式策略/不使用/继承。第三方插件策略注册、scope provider 与绑定 API 已可用并有单测。
>
> 目标：把「交互式会话」从一组工具升级成可扩展的平台，同时不改 DSH 核心、不拦截模型输出、不做二次模型复核。

## 1. 目标与非目标

### 目标

1. **工具能力层**：持续扩展可视化与交互能力（表格、图表、表单、答题、看板、未来的媒体/富组件等），任何会话都能显式调用。
2. **交互式策略层**：把“什么时候调用这些工具、正文怎么配合”从工具代码里拆出来，做成可编辑、可复制、可启停、可注册、可挂载的提示词策略。
3. **场景/插件可插拔**：场景模式和其他插件可以选用某套交互式策略、使用自己的策略、或完全不用交互式策略而只调用工具。
4. **安全默认**：默认不改写任何正文、不产生额外模型调用、不强制弹窗；策略只是提示词软约束。
5. **生态复用**：第三方插件只需注册提示词策略或直接调用工具，不需要重做弹窗/表格/表单。

### 非目标（这一阶段明确不做）

- 不监听 `llm/stream`，不缓冲模型输出，不自动抽取 Markdown 表格，不事后改写正文。
- 不增加二次模型调用（草稿→复核）。
- 不修改 DSH 核心 AgentLoop，不新增官方不存在的钩子。
- 不保证 100% 触发；提示词策略始终是软约束。
- 不做“每个原生弹窗窗口不同系统提示词”：DSH 的提示词是按 Agent 会话/轮次组装的。

## 2. 总览

```text
交互式会话插件 (dsh-session-window)
├─ Tool Pack（工具能力层）
│   ├─ session_view 工具入口（保持兼容）
│   ├─ 展示块：table / chart / stats / tree / ...
│   ├─ 交互块：choice / input / judge / match / ...
│   └─ 动作：show / update / ask / quiz / answers / wrongbook / ...
│
├─ Interactive Strategy（交互式策略层）
│   ├─ 内置默认策略（可编辑/可复制/可禁用/可恢复）
│   ├─ 用户本地策略
│   └─ 第三方插件注册的策略
│
└─ Binding & API（挂载与接口层）
    ├─ 策略总开关 / 默认策略
    ├─ 作用域绑定：全局 / Agent 预设(模式) / 场景 / 会话
    ├─ Scope Provider API（供场景模式等声明自己的作用域）
    └─ 设置页、HTTP API、插件 API、预览当前生效策略
```

核心原则：**工具是能力，策略是建议；策略可以完全不出现，工具不能因策略失效。**

## 3. 工具能力层（Tool Pack）

### 3.1 保持现有入口兼容

- 继续使用 `session_view` 一个工具名、现有 action（show/update/ask/close/list/answers/history/bank/quiz/dashboard/wrongbook 等）与 block 类型。
- 不在这一阶段拆成多个新工具，避免破坏现有提示词、题库、历史记录和场景模式。
- 新能力以**新增 block 类型或 action**为主，旧参数保持兼容；新增能力要在工具说明中生效但不能改变旧行为。

### 3.2 能力描述符（Capabilities）

平台内部维护只读能力表，供设置页、策略作者和第三方插件查询：

```js
{
  id: 'table',              // 稳定能力 ID
  kind: 'block',            // action | block | interaction | media
  version: 1,
  available: true,
  description: '二维数据表格，支持列对齐与文本/数字类型'
}
```

用途：

- 设置页显示当前工具包能力清单；
- 策略可以声明 `requires: ['table', 'chart']`；缺失能力时策略仍可保存，但预览提示“当前不可用”；
- 未来扩展视频、更多图表不需要修改策略存储结构。

### 3.3 工具说明与策略的边界

- 工具自身的名称、参数 schema、各字段含义必须留在工具描述里，**不能靠策略替代**，否则模型不知道工具怎么调用。
- 策略只补充：何时优先选用、选哪种视图、正文写什么/不写什么、什么时候不用。
- 工具层不内置“自动执行策略”的代码，也不读取策略文本来改变工具语义。

## 4. 交互式策略层（Interactive Strategy）

### 4.1 策略不是代码，是一段提示词契约

策略只包含可读的文本与元数据，不执行代码、不注册工具、不改变正文、不设置隐藏触发器。建议默认策略核心结构：

```text
什么时候适合调用交互式工具（表格/对比/报告/看板/需要用户结构化反馈...）
哪些情况不调用（短问答/闲聊/纯解释/用户明确要求纯文本...）
调用后正文怎么写（结论、关键差异、建议；不重复窗口内容）
多交付物时如何开多个视图（不同 name/窗口）
```

### 4.2 策略数据模型

```js
{
  id: 'user/report-first',          // 命名空间 + 唯一 ID
  name: '报告优先展示',
  description: '比较型数据与报告优先用交互窗口，正文只写解读',
  source: 'builtin' | 'user' | 'plugin',
  owner: 'session-window' | 'user' | 'plugin-id',
  version: 1,
  prompt: '……提示词正文……',
  requires: ['table', 'chart'],     // 可选的能力要求
  tags: ['report', 'comparison'],
  enabled: true,
  readonly: false,                  // 内置/插件策略在 UI 里只读，复制后可编辑
  createdAt, updatedAt
}
```

规则：

- `id` 不可重复；插件注册的策略必须带插件命名空间。
- 内置策略默认 `readonly:true`；用户要改则“复制为我的策略”，或在绑定层覆盖。避免升级时覆盖用户改动。
- 用户策略可新建、复制、编辑、启用/停用、删除、导入/导出（后续可选）。
- 插件策略由插件注册/更新/注销；插件卸载时自动注销。
- 单条策略设长度上限（如 8000 字符，具体值待定），设置页显示字符数/粗略 token 估算。

### 4.3 默认策略

- 内置一套 `session-window/default`，内容大致为：**内容适合以交互方式查看或作答时优先调用会话视窗；简单问答不必强行弹窗；调用后正文围绕窗口写解读，不重复表格**。
- 默认策略**不是强制启动**：用户可关闭策略总开关、把全局默认设为“无策略”、或让场景/插件声明不使用它。
- 提供“恢复默认策略”功能，恢复只影响内置默认，不覆盖用户自建策略。

## 5. 挂载与作用域（Binding & Scope）

### 5.1 三种概念

- **Agent 预设/模式**：DSH 的 preset，例如标准模式、场景模式。
- **场景**：场景模式预设内部的 scene（默认学习、自定义场景等）。
- **会话**：一个具体 session。

DSH 的系统提示词是按 **会话的 Agent 轮次**注入的，所以作用域只能落到这三类，**不能按每个原生 `session_view` 弹窗分别切换**。

### 5.2 绑定模型

```js
{ targetKind: 'global' | 'preset' | 'scene' | 'session',
  targetId: '*',                 // 非 global 时为具体的 presetId / sceneId / sessionId
  strategyId: 'session-window/default' | 'user/...' | null, // null = 显式不使用策略
  updatedAt
}
```

解析优先级（从高到低）：

1. **会话显式绑定**（用户或当前插件临时指定）；
2. **场景绑定**（若当前会话在某个场景中，由场景或场景模式插件指定）；
3. **Agent 预设/模式绑定**；
4. **全局默认策略**；
5. **无策略（不注入交互式提示词）**。

其中任一层 `strategyId:null` 都是明确的“不使用策略”，会阻断更低优先级默认，便于插件显式退出。

一个会话最终**只注入一套主策略**（或空），避免多份提示词叠加导致冲突和 token 浪费。需要额外自定义规则时，由场景/插件自己的 `systemPrompt.section` 承担，或以后设计显式的“追加型补充策略”。

### 5.3 全局开关

- **策略总开关** `strategyEnabled:false`：所有交互式策略停止注入（不管绑定是什么）；工具仍可用，场景模式仍可调用工具；不报错。
- **全局默认策略**：总开关开启且没有更高优先级绑定命中时使用；可设为某条策略或 `null`（默认不注入）。
- 工具层与策略层独立：关闭策略不是停用插件，更不会让场景模式缺依赖报错；只有停用/卸载交互式会话插件本身，场景模式的 peer 依赖检测才会报错。

## 6. 插件接口（第三部分，重点）

建议同时提供两类入口：

### 6.1 进程内插件 API

通过稳定的全局符号（或 Cordis 服务，具体实现待定）暴露带版本的接口，例如：

```js
const api = globalThis[Symbol.for('dsh.interactive-session.platform')]
// api.version === 1
```

建议方法：

| 方法 | 用途 |
|---|---|
| `getCapabilities()` | 列出工具/block/action 能力描述符 |
| `listStrategies()` / `getStrategy(id)` | 读取内置、用户和插件策略（只读视图） |
| `createUserStrategy(input)` / `updateUserStrategy(id, patch)` / `deleteUserStrategy(id)` | 用户策略 CRUD（设置页也走同一套逻辑） |
| `registerStrategy(def)` | 第三方插件注册自己的策略，返回撤销函数 |
| `getSettings()` / `updateSettings(patch)` | 策略总开关、全局默认等 |
| `bindStrategy(target, strategyId|null)` / `clearBinding(target)` | 给全局 / preset / scene / session 挂载策略或显式退出 |
| `resolveStrategy(context)` | 查询某个会话最终生效的策略及来源（用于预览与排障） |
| `registerScopeProvider(def)` | 插件声明一种作用域（如 scene）及当前会话的 scope 值 |
| `onChange(listener)` | 可选，设置变更通知 |

建议的错误约定：

- 非法 ID、重复 ID、无权限修改插件策略 → 明确返回错误；
- 第三方插件只能修改自己 `source:'plugin'` 且 owner 匹配的策略；
- 插件卸载/reload 时，其注册的策略和 scope provider 自动注销；其绑定若指向该策略，解析时自动回退到下一优先级并记录 reason。

### 6.2 作用域提供者（Scope Provider）

场景模式需要让“每个场景选不同策略”，但交互式会话不应该硬编码依赖 `preset-scene`。做法：

1. 场景模式或其他插件注册自己的 scope provider：
   ```js
   const dispose = api.registerScopeProvider({
     kind: 'scene',
     list() { return [{ id: 'study', name: '学习' }, ...] },
     activeFor(sessionId) { return currentSceneId(sessionId) }, // 或 null
   })
   ```
2. 交互式会话解析提示词时，询问已注册 provider 当前会话命中的 scope，再查绑定表。
3. 具体 UI“为学习场景选择策略”可以放在场景模式的场景设置里，通过 `api.bindStrategy({targetKind:'scene',targetId:sceneId}, strategyId)` 完成；交互式会话设置页只负责通用作用域与策略库。这样职责清晰且不形成双向硬依赖。

如果第三方插件不想用任何交互式策略，只需在自己的插件/预设中不绑定，或通过 API 显式 `bindStrategy(..., null)`；它仍可把 `session_view` 当普通工具调用。

### 6.3 内置 HTTP 接口

设置页和外部本地工具使用同源 `POST /session-window-api`，新增动作（例如 `platform-state`、`strategy-save`、`strategy-delete`、`strategy-bind`、`platform-settings`），继续沿用鉴权、Origin 校验、大小限制与输入白名单。HTTP 接口只供 UI/本机管理，不替代插件进程内 API。

## 7. 设置页 UI（交互式会话）

保留 `设置 → 交互式会话` 分区，但不再是两个简单开关，建议分为：

### 7.1 总览

- 插件状态：已安装/启用；当前工具数、能力清单（只读）
- 策略总开关
- 当前全局默认策略及“设为无策略”
- 当前会话/预设/场景生效策略预览（来源、文本、粗略 token）

### 7.2 策略库

- 列表：内置默认、我的策略、插件贡献策略（带来源标签）
- 操作：查看、复制、编辑、启用/停用、删除（用户策略）、恢复默认（内置）
- 编辑器：名称、说明、提示词正文、字符/token 估算
- 不支持直接修改插件/内置只读策略，需复制

### 7.3 挂载

- 全局默认策略下拉
- 已知 Agent 预设/模式、场景、会话的绑定表（由作用域提供者列出）
- 每项可设为“继承 / 无策略 / 指定策略”，显示最终生效来源
- 场景模式内部更细的场景选择可以放在场景模式的设置页，调用平台 API

### 7.4 工具能力（只读）

- 当前工具包能力列表与版本，供策略作者参考；后续可做“能力 → 相关策略”的提示

## 8. 存储、生命周期与安全

- 平台策略/绑定存储建议独立文件：`%DSH_HOME%/session-window/platform.json`，与现有 `state.json`（视图、题库）分离；带 `schemaVersion`，写入用临时文件+重命名。
- 内置策略在代码中定义，不依赖用户文件；用户文件损坏时回退内置并记录诊断，不阻塞工具可用。
- 所有状态只存提示词与绑定，不写 Cookie/密钥；提示词正文由用户/插件提供，设置页回显时按纯文本处理，不执行 HTML。
- 插件策略来源必须标记；设置页显示“来自某插件，只读，可复制”。卸载插件后清理其注册项与 provider。
- 重启/重载后保留用户策略与绑定；会话级临时绑定可只存在内存并随会话状态清理（生命周期策略待定）。

## 9. 与场景模式、知识库的关系

- `preset-scene` 继续将 `dsh-session-window` 作为必需 peer（工具层依赖），但**不依赖**交互式策略层的默认内容。
- 场景模式可以：
  - 不绑定任何交互式策略，完全靠自己的场景提示词 + 工具；
  - 为某个场景绑定一套交互式策略；
  - 注册 `scene` scope provider，让不同场景使用不同策略；
  - 在场景设置页提供场景级策略下拉。
- 交互式会话不硬编码导入 preset-scene；通过通用 scope provider / API 协作，保持双向解耦。
- 知识库插件可类似地注册策略（例如“资料整理报告优先用表格+摘要窗口”），或只调用工具。
- 工具包新增能力（图表、视频、富交互）自动对场景模式及其他插件可用；场景模式无需修改依赖即可使用新增 block/action，只需其场景提示词或绑定的策略引用新能力。

## 10. 风险与限制

1. **提示词是软约束**：模型可能忽略或误用；平台不承诺确定性触发，不做事后改写补偿。
2. **策略不能按窗口区分**：同一会话共享系统提示，只有会话/预设/场景/插槽级作用域。
3. **插件策略互相冲突**：通过单主策略、优先级、显式 `null` 退出和来源显示控制；不静默叠加。
4. **Token 成本**：策略长度纳入检查和预览；总开关可一键全关。
5. **全局注入需隔离其他插件**：交互式会话只控制自己的策略 section，不替换 `system-prompt/assemble`，不删除其他插件的 prompt section。
6. **能力与策略版本漂移**：策略 `requires` 声明能力；能力缺失时给 UI 警告，不阻止保存，运行时不执行额外强制逻辑。

## 11. 分阶段实施与验收

### Phase 1：策略库与全局默认（MVP）

- 新增平台存储与策略解析模块、内置默认策略（可编辑/复制/禁用/恢复）
- 设置页：策略总开关、全局默认、策略 CRUD/预览
- 注册单一 `systemPrompt.section`：只有解析到非空策略才返回文本；关闭/无策略返回空字符串
- 第三方插件 API 最小版：list/get/registerStrategy（可后置）
- 验收：开关与绑定即时影响下一轮提示词；关闭策略后不注入；工具 `list/show` 正常；无 `llm/stream`。

### Phase 2：作用域与场景模式协作

- 会话/预设绑定；scope provider API；场景模式注册 scene scope 并可在场景设置中选策略
- 设置页显示最终生效策略与来源、绑定表
- 验收：同一会话命中优先级正确；`null` 退出有效；重启/重载后绑定保留；场景模式无策略时仍可调用 `session_view`，卸载交互式会话时才提示依赖缺失。

### Phase 3：生态接口与扩展

- 插件策略注册/注销、作用域 provider、导入导出、变更通知、token 估算
- 文档与示例插件（如记忆整理策略包）；工具包新能力按 descriptor 增量扩展

## 12. 待用户拍板的问题

1. “修改策略”是直接改共享策略，还是推荐“复制为我的策略再改”？建议后者，避免改全局后误伤其他场景。
2. 场景级策略选择的下拉放场景模式设置页还是交互式会话设置页？建议场景模式页放业务侧选择，交互式会话页放全局/平台管理。
3. 策略与场景提示词同时存在时的关系：只选一套主策略，还是允许插件额外附加自己的 `systemPrompt.section`？建议后者保留，但交互式策略层只注一套主策略。
4. 是否需要在设置页提供“一键恢复全部默认/清空用户策略”；建议提供，并带确认。

## 13. 内部视图服务运行时契约（API v2，v0.41.0 实施）

视图服务是通用层与上层插件（学习模块等）之间的进程内契约，仍是内部接口，不是公开 SDK。v2 把运行时字段与学习语义彻底分开：

### 13.1 `spec.assessment`（通用评估元数据）

上层插件通过 `viewService.show/update(sessionId, spec)` 传入 `spec.assessment`；窗口层只读取下列通用字段，其余字段当作不透明数据原样保存并随 `get()`、`onSubmitted` 交还上层：

| 字段 | 类型 | 作用 |
|---|---|---|
| `startedAt` | number（毫秒时间戳） | 计时/视图身份起点，用于窗口重置答题标记 |
| `deadlineAt` | number \| null | 截止时间戳。到点窗口自动交卷、锁定并停止可编辑；`submitAnswers` 以它判断迟到与强制交卷 |
| `feedback` | `'immediate' \| 'deferred'`，默认 deferred | immediate：交卷前每题可「检查这一题」自查；deferred：只在提交后显示判分 |
| `selfReview` | boolean，默认 false | 是否在提交/判分后开放自评。窗口的 `/api/review-rate` 只在此标记为 true 时允许调用 `requestReview` |
| 其余键 | 任意 JSON | 通用层不解释；建议上层插件统一收进自己的命名空间键（`preset-scene` 使用 `assessment.ext`，`owner: 'scene-study'`） |

校验：`assessment` 必须是对象；`feedback` 只允许上述两个值；`selfReview` 必须是布尔值；`deadlineAt` 必须是有限数字或 `null`。

### 13.2 `view.records`（通用表单作答记录）

`{ attempts: [{ at, score, maxScore, correctCount, totalCount }], wrong: { [questionId]: { count, lastAt } }, updatedAt }`。由通用判分/复核维护，仅用于 `session_view action:"history"`、`list` 的计数以及窗口内重开后恢复判分状态。它不承载题库、复习计划或错题本业务；学习业务的持久记录在 `preset-scene` 的 `scene-mode/study-record/state.json` 与 `scene-mode/study-banks.json`。

### 13.3 事件与自评回调

- `onSubmitted(event)`：`event` 含 `sessionId, viewName, viewTitle, at, answers, note?, grading?, blocks, assessment?`。上层按 `assessment.ext` 识别自己的视图，更新题库复习、错题本等；
- `onReview({ sessionId, viewName, id, quality, correct, at })`：仅当 `assessment.selfReview === true` 时由 `/api/review-rate` 经 `requestReview` 触发；返回非空对象时写回 `view.submission.grading.items[].review` 与 `submission.reviewedAt`；无监听者认领则报错。

### 13.4 旧数据迁移

v0.41.0 之前写入的视图用 `quiz` 存元数据、`study` 存作答记录。`store.getView` 在读取时惰性迁移：`quiz → assessment`、`study → records`（已有新字段时不覆盖），下一次保存落盘为新名字。`host/store.js` 不再解释旧顶层 `sharedBanks`、`scenes`，但会原样保留在 `state.json` 中直至用户自行迁移或清理（场景已由 `preset-scene` 自持）。
