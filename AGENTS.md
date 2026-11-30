# AGENTS.md — Pi Bridge

本文件是本仓库**唯一的协作契约**。任何 agent（Claude Code、Copilot、Codex、pi、Cursor 等）与人类贡献者在改动本仓库前，必须先完整读一遍本文件。

- **任何需求的增加、修改、删除，都必须先修订本文件，再开始开发。** 契约与代码冲突时，先改本文件。
- `CLAUDE.md` 只包含对本文件的引用，不承载任何规则；需要改规则时只改本文件。
- 所有协议事实以 `pi --help` 与 pi 官方 `docs/` 为权威；本文件记录的锚点是 **pi 1.7.0**，升级 pi 后必须复核 `docs/rpc-adapter.md` 中的字段表。
- 本文件与 `docs/` 不得出现任何个人或本机信息（账号、邮箱、主机名、家目录路径），详见 §12.6。

---

## 1. 项目是什么

`Pi Bridge` 是一个 VS Code 扩展（`pi-bridge.pi-bridge`）。它在**侧边栏**提供一个与 `pi` coding agent 对话的聊天面板，驱动方式是把 `pi` 作为长驻子进程运行：

```bash
pi --mode rpc [--session <path>] [--provider <p>] [--model <m>] [--thinking <level>]
```

进程间用**严格 JSONL** 通信：stdin 写命令（command），stdout 读响应（response）与事件（session event），并处理 pi 反向发起的扩展 UI 请求（`extension_ui_request`）。

交互形态参考两个产品，但只借鉴交互而不借鉴其架构：

| 参考 | 借鉴的部分 |
| --- | --- |
| Cline | 工具调用卡片、写入前 diff 审批（Apply / Reject）、任务级撤销、fork 会话 |
| GitHub Copilot Chat | 侧边栏单一对话流、`@` 文件引用、`/` 斜杠命令补全、编辑器选区引用、模型与推理等级切换 |

**一句话边界：pi RPC 协议能做的事就是本扩展能力的上限。** 不做 RPC 之外的“魔法”，也不模拟 pi TUI。

---

## 2. 目标与非目标

### 2.1 v1 目标（必须做到）

1. **对话闭环**：启动/停止 pi 进程、发送 prompt、流式渲染文本/思考/工具调用、中止运行、清空队列。
2. **完整事件呈现**：`message_update`（delta 流）、`tool_execution_*`、`bash_execution_update`、`compaction_*`、`auto_retry_*`、`queue_update`、`thinking_level_changed`、`extension_error` 全部有对应 UI。
3. **扩展 UI 全量支持**：9 种 `extension_ui_request` 方法全部实现——`select` / `confirm` / `input` / `editor` 四个阻塞对话框（必须回包、FIFO 串行、可超时），`notify` / `setStatus` / `setWidget` / `setTitle` / `set_editor_text` 五个单向方法。缺任何一个都会让依赖它的 pi 扩展卡死或静默失效。
4. **输入增强**：`@` 文件引用、`/` 斜杠命令（来自 `get_commands`）、编辑器选区引用、剪贴板截图（走 `images` 字段）。
5. **写入审批**：`edit` / `write` / 高危 `bash` 在用户批准前不落盘（默认行为，可配置为自动）。
6. **会话管理**：新建、切换、fork、clone、重命名，会话树可视化，`export_html` 导出。
7. **设置面板**：覆盖 RPC 相关的全部设置子集（详见 `docs/settings-mapping.md`），并明确指引其余项去 `settings.json`。
8. **模型控制**：切换模型、切换 thinking level、队列模式（steering / follow-up）、自动压缩、自动重试开关。
9. **错误与降级**：pi 未安装、进程崩溃、协议解析失败、命令超时、pi 版本不匹配——每种都有明确的可见反馈与恢复路径。
10. **图标与品牌资源**：提供扩展图标 SVG（全彩 + 单色 activity bar 两版），其余尺寸/格式由它派生（见 D12）。

### 2.2 v1 非目标（明确不做，不要顺手加）

| 不做 | 原因 |
| --- | --- |
| 在侧边栏复刻 pi TUI 的内置命令（`/login`、`/mcp`、`/share`、`/settings`、`/hotkeys`、`/reload`…） | 这些命令由 TUI 处理，不走 `prompt`；通过 `get_commands` 也拿不到 |
| 内置 playground / 浏览器自动化（Cline 的 browser tool） | pi 无此工具；不自己造 |
| 自定义 provider / API key 管理 UI | 属于 pi 的 `auth.json` / `models.json`，引导用户用 `pi auth` 或 `/login` |
| 基于快照的 checkpoint / 时间线回滚 | v1 只做 git 撤销（见 D4） |
| 远程开发（remote-SSH / devcontainer / Codespaces）与多根工作区 | v1 仅本地单根（见 D9） |
| 独立 SDK 内嵌模式（`@earendil-works/pi-coding-agent` in-process） | 本扩展的存活理由是进程隔离与版本解耦 |
| 复刻 pi 在 RPC 模式下自己被降级为 no-op 的 UI 能力（`custom()`、`onTerminalInput()`、主题切换、`getEditorText()` 等） | pi 侧已明确不支持，客户端无法凭空实现；在 `docs/rpc-adapter.md` 中列为限制并保证**不崩** |

---

## 3. 关键决策（ADR 摘要）

**除非有新的 ADR 明确推翻，否则不得改变以下决策。** 每条决策的完整论证见 `docs/architecture.md`。

| ID | 决策 | 一句话理由 |
| --- | --- | --- |
| D1 | **每个会话一个 `pi` 子进程**：切换会话必然换进程（`--session`）；fork/clone 由 pi 在进程内完成，随后用 `get_state` 重新同步身份 | 崩溃隔离、状态干净；session 树的变更交给 pi 才不会与它的持久化逻辑打架 |
| D2 | **侧边栏只有一条聊天流**，工具调用内联成可展开卡片；diff 详情按需在编辑器区打开 | 侧边栏空间有限，避免 Cline 那种多 tab 的认知负担 |
| D3 | **写盘默认走“预览 + 批准”**：内置 `pi-bridge-guard` 扩展在 `tool_call` 阶段阻塞 `edit`/`write`，等用户在 webview 里点 Apply 才放行 | 唯一能在 RPC 下真正“先审后写”的机制（见 `docs/rpc-adapter.md#4`） |
| D4 | **撤销只用 git**（`git checkout -- <path>` / `git restore`），v1 不做文件快照 | 成本收益比最优；非 git 仓库显式告知无法撤销 |
| D5 | `@` 引用**原样交给 pi 展开**（`prompt.message` 里写 `@src/a.ts`） | 避免扩展侧复制 pi 的文件解析/截断/图片规则 |
| D6 | 斜杠命令**只透传 `get_commands`** 返回的 extension / prompt / skill 命令 | 其余内置命令不走 RPC，硬造会与 pi 行为分叉 |
| D7 | 选区 → **fenced code block + `path:line-line` 标题** 拼进 message；图片 → `prompt.images`（base64） | 模型能看到、用户能审计、无需新协议 |
| D8 | pi 侧设置分三层：**L1 RPC 运行时命令 / L2 CLI 启动参数 / L3 `settings.json` 文件**；扩展自身行为另记 **C**，不进 pi | RPC 无法推送任意配置，必须承认边界；把 C 混进来会让人误以为改审批策略就改了模型行为 |
| D9 | 仅支持**本地单根工作区** | 远程与多根会把进程管理复杂度放大数倍，v1 不做 |
| D10 | TypeScript + React + Vite（webview）+ esbuild（extension host）+ Zustand + Vitest | 流式列表与 diff 渲染的复杂度需要组件化 |
| D11 | **扩展 UI 协议全量实现**：4 个阻塞对话框 + 5 个单向方法；对话框 FIFO 串行、必须回包、支持超时 | 这是 pi 扩展在 RPC 下唯一的交互通道，漏一个就会让某个扩展永久挂起 |
| D12 | **`assets/icon.svg` 是图标唯一真源**，其他尺寸与格式（PNG、activity bar 单色、商店图）全部由它派生 | 多份图标必然漂移；改一次颜色要改五个文件是灾难 |

---

## 4. 技术栈与工具链

| 层 | 选型 | 备注 |
| --- | --- | --- |
| 语言 | TypeScript 5.x，`strict: true` | 不允许 `any` 逃逸；协议类型集中在 `src/shared/protocol.ts` |
| Extension Host | Node 20+ / VS Code API `^1.9x` | 只用 CommonJS 打包产物 |
| 打包 | esbuild（extension）、Vite（webview） | extension 产物必须单文件 `dist/extension.js` |
| UI | React 18 + Zustand | 不做 SSR，不做路由；单一根组件 |
| 样式 | CSS Modules + VS Code CSS 变量 | 必须跟随主题，禁止硬编码颜色（除 diff 语义色） |
| 测试 | Vitest（单测）+ `@vscode/test-electron`（集成，M3 起） | 协议层必须有单测，见 §10 |
| i18n | `vscode.l10n` + `package.nls.*.json` + webview 侧 `src/webview/i18n/` | 默认 `zh-CN` 与 `en`，新增语言只加资源文件 |

**依赖红线**：不引入任何 pi 的 npm 包（`@earendil-works/pi-*`）作为运行时依赖。我们只依赖 **JSONL 协议本身**，这样 pi 升级不需要我们发版。类型可以手写镜像，但必须标注来源版本。

---

## 5. 目录结构（目标形态）

```
pi-bridge-code/
├─ AGENTS.md                     # 本文件（唯一契约）
├─ CLAUDE.md                     # 仅引用 AGENTS.md
├─ assets/                       # 图标真源 icon.svg + 派生资源（见 assets/README.md）
├─ scripts/                      # 构建/发布辅助脚本（图标渲染、打包）
├─ package.json                  # 扩展清单 + 脚本
├─ package.nls.json              # 扩展文案（en）
├─ package.nls.zh-cn.json        # 扩展文案（zh-CN）
├─ tsconfig.json                 # 基础配置
├─ vite.config.ts                # webview 构建
├─ esbuild.config.mjs            # extension + guard 扩展构建
├─ src/
│  ├─ extension/                 # 跑在 extension host（Node）
│  │  ├─ activate.ts             # 入口：注册命令/视图/状态栏
│  │  ├─ rpc/
│  │  │  ├─ framing.ts           # JSONL 解码：只按 LF 切分（铁律，见 §6）
│  │  │  ├─ client.ts            # 命令/响应关联、事件分发、超时
│  │  │  ├─ supervisor.ts        # 进程生命周期、重启退避、崩溃上报
│  │  │  └─ records.ts           # 手写的协议类型镜像（标注 pi 版本）
│  │  ├─ session/
│  │  │  ├─ manager.ts           # 会话→进程映射、LRU 回收
│  │  │  └─ transcript.ts        # 事件 → 消息树 的纯函数 reducer
│  │  ├─ approvals/
│  │  │  ├─ proposals.ts         # 读取 guard 写出的提案（spool）
│  │  │  ├─ diff.ts              # 统一/并排 diff 计算
│  │  │  └─ revert.ts            # 基于 git 的撤销
│  │  ├─ context/
│  │  │  ├─ mentions.ts          # @ 引用补全（文件/文件夹/符号）
│  │  │  ├─ selection.ts         # 选区 → 代码块
│  │  │  └─ images.ts            # 剪贴板/拖拽图片 → base64
│  │  ├─ commands/
│  │  │  ├─ builtin.ts           # 扩展自身命令（新会话/停止/切换模型…）
│  │  │  └─ slash.ts             # / 命令路由到 prompt 或本地 RPC 命令
│  │  ├─ views/
│  │  │  ├─ sidebar.ts           # WebviewViewProvider（聊天）
│  │  │  ├─ diffPanel.ts         # 编辑器区 diff WebviewPanel
│  │  │  └─ historyPanel.ts      # 会话 / fork 树
│  │  └─ config/
│  │     ├─ settings.ts          # 读取 piBridge.* 配置
│  │     └─ mapping.ts           # 三层设置映射表（见 docs/settings-mapping.md）
│  ├─ webview/
│  │  ├─ main.tsx / App.tsx
│  │  ├─ bridge.ts               # postMessage 类型安全封装
│  │  ├─ state/                  # store、选择器、流式缓冲
│  │  ├─ components/             # ChatStream / ToolCard / DiffView / Composer …
│  │  └─ i18n/                   # 中英文案
│  ├─ shared/                    # extension 与 webview 共用
│  │  ├─ protocol.ts             # 双向消息类型（唯一真源）
│  │  └─ types.ts                # 视图模型（VM）
│  └─ pi-guard/
│     └─ extension.ts            # 注入给 pi 的审批/守护扩展
├─ test/                         # Vitest
└─ docs/
   ├─ architecture.md            # 架构、进程模型、数据流
   ├─ rpc-adapter.md             # 协议适配层：命令表、事件表、状态机、审批机制
   ├─ ui-and-state.md            # webview 状态模型、组件、交互细则
   ├─ settings-mapping.md        # 设置项三层映射与不适用项
   ├─ roadmap.md                 # 里程碑与验收标准
   └─ prototypes/                # SVG 原型 + 索引
```

**职责红线**：webview 不得直接接触协议记录；extension host 不得直接操作 DOM。所有跨进程通信走 `src/shared/protocol.ts` 定义的 discriminated union。

---

## 6. 协议层铁律

以下规则来自 pi 官方 RPC 文档中明确写出的坑。**违反任何一条都算 bug，不是风格问题。**

1. **只按 `\n` 切分记录。** 禁止 `readline`、`str.splitlines()`、`String.prototype.split(/\r?\n/)` 之外的任何“智能”行分割——`U+2028` / `U+2029` 是合法 JSON 字符串内容，会被错误拆帧。
2. **必须持续读取 stdout。** 读取端停止消费会把 pi 阻塞到死。解析要放进有背压的流式管线，不要「先 collect 再解析」。
3. **写 stdin 要处理背压**（`write()` 返回 false 时等 `drain`）。永远以一次 `JSON.stringify(obj) + "\n"` 的方式写出整条记录。
4. **每条命令都要带唯一 `id`**（格式 `req-<单调递增>`），并按 `id` 关联 `response`，不依赖顺序。会话事件一般**没有** `id`。
5. **`prompt` 成功 ≠ 完成。** 只看 `data.disposition` 三种值（`started` / `queued` / `handled`）；`handled` 时不等待 `agent_settled`。
6. **判断“空闲”用 `agent_settled`，不要用 `agent_end`。** `agent_end` 之后仍可能有重试、溢出恢复、压缩、steering、follow-up。
7. **先订阅事件再发 prompt**，否则会漏掉极快的完成。
8. **流式重建**：`message_update.assistantMessageEvent` 只带 delta。按 `contentIndex` 累积；收到 `text_end` / `thinking_end` / `toolcall_end` 用权威内容覆盖，收到 `message_end.message` 整条替换。
9. **`extension_ui_request` 必须回 `extension_ui_response`**（同 `id`）。`select` / `confirm` / `input` / `editor` 是阻塞式，不回会让 pi 卡住；带 `timeout` 时 pi 会自动解析，但客户端仍要在超时前主动回包以免脏状态。`notify` / `setStatus` / `setWidget` / `setTitle` / `set_editor_text` 不需要回。多个对话框同时到达时**按到达顺序串行展示**，不得并行弹窗。
10. **不要解析 stderr 当协议**。stderr 只做诊断展示（限长、可折叠）。
11. **RPC 拒绝 `@file` 命令行参数**。文件引用只能出现在 `prompt.message` 文本里，或由 pi 的 `read` 工具读取。
12. **关停顺序**：先 `stdin.end()` → 等待退出（建议 5s）→ 仍存活再 `SIGTERM` → 再等 2s → `SIGKILL`。不要一上来就 kill。
13. **stdout 是协议专用**。我们作为父进程不向 pi 的 stdout 写任何东西；宿主侧的日志一律走 OutputChannel。
14. **对话框状态不能只活在 webview 里**。侧边栏可能被隐藏/重建，`extension_ui_request` 的待决队列必须存在 extension host，webview 重新挂载后重新渲染；对话框永远不能因视图不可见而丢包（否则 pi 永久阻塞）。

---

## 7. UI 层约定

- **单一数据流**：`pi stdout → RpcClient → transcript reducer → VM → postMessage → webview store`。webview 只发送**意图**（`sendPrompt`、`applyProposal`、`abort`…），不发送状态。
- **流式渲染不得整表重绘**：文本按 block 增量 append，最长 16ms 合并一次（`requestAnimationFrame` 节流）。
- **工具卡片**是一等公民，每种工具一个组件：`read` / `edit` / `write` / `bash` / `grep` / `find` / `ls` / MCP 工具 / 未知工具（灰色兜底 + 原始 JSON 折叠）。
- **未知角色与未知事件必须兼容**：pi 的 `AgentMessage` 是可扩展 union，收到不认识的值时渲染成“原始记录”卡片，不允许抛异常导致整条流中断。
- **颜色只用 VS Code 主题变量**（`--vscode-*`）；diff 的增/删色用 VS Code 官方 diff 语义色。
- **一切长文本可折叠**：工具输出默认 8 行，超出折叠并显示“查看全部（N 行）”。
- **可访问性**：所有图标按钮必须有 `aria-label` 与快捷键提示；消息流是 `role="log"` + `aria-live="polite"`。

---

## 8. 安全

- **默认保守**：工作区未受信任时，`edit` / `write` / `bash` 全部需要显式批准；pi 的破坏性命令（`rm -rf`、`git reset --hard`、`curl | sh` 等）在 guard 层硬拦截，用户可在设置里放开。
- **保护路径**：`.git/`、`node_modules/`、`.env*`、`**/*.pem`、`**/.ssh/**` 默认拒绝写入（可配置 glob）。
- **凭据**：扩展不读取、不存储、不代理 API key。所有认证交给 pi（`pi auth` / `~/.pi/agent/auth.json`）。
- **进程**：使用 `spawn` 而非 `exec`；`cwd` 必须是工作区根目录；不拼接 shell 字符串。
- **导出/分享**：`export_html` 只在用户显式点击时执行，并在执行前提示会话可能包含敏感内容。
- **遥测**：本扩展不发送任何遥测。

---

## 9. 编码规范

- 命名：文件 `kebab-case.ts`；类型/组件 `PascalCase`；函数/变量 `camelCase`；协议字段**保持 pi 的 `snake_case` 原样**，不得重命名。
- 禁止用 `any`；与外部 JSON 交互的边界用 `unknown` + 手写 type guard。
- 每个 RPC 命令封装成一个方法（`client.setModel(provider, modelId)`），不暴露裸 `send()` 给上层业务代码。
- 纯函数优先：`transcript.ts`、`diff.ts`、`framing.ts` 必须是可直接单测的纯函数，不允许在其中引用 `vscode` 模块。
- 错误处理：所有 `await client.*` 都可能 reject（`success: false` 或超时），必须区分「命令被拒绝」与「传输层失败」并给不同 UI。
- `dispose()` 必须可重入；所有监听器/定时器/子进程都要注册在 `context.subscriptions` 或显式清理列表里。
- 注释写“为什么”，不写“做了什么”。协议相关的注释必须标注 pi 版本。

---

## 10. 构建 / 测试 / 校验

```bash
npm run build          # extension + webview + guard 三份产物
npm run watch          # 开发模式（Vite dev server + esbuild watch）
npm run typecheck      # tsc --noEmit（三个 tsconfig 全跑）
npm run lint           # eslint
npm run test           # vitest run
npm run test:watch
npm run package        # vsce package → .vsix
```

CI 必须全绿的四道门：`typecheck` → `lint` → `test` → `build`。

**协议层必须有单测的部分**（M1 起强制）：`framing.ts` 的 LF 切分与 `U+2028` 用例、`client.ts` 的 id 关联与超时、`transcript.ts` 的流式重建（`text_delta` 序列 → 最终文本，且被 `message_end` 覆盖）、`diff.ts` 的上下文折叠。

---

## 11. 文档维护

- **需求先过契约**：任何需求的增/改/删，先在 `AGENTS.md` 里落字，再改 `docs/`，最后才写代码。顺序颠倒的 PR 直接打回。
- 规则变更 → 改本文件；机制/数据流变更 → 改 `docs/architecture.md`；协议字段/命令覆盖变更 → 改 `docs/rpc-adapter.md`；新增设置项 → 同步 `docs/settings-mapping.md`；里程碑状态 → 改 `docs/roadmap.md`。
- **SVG 原型是设计真源**：`docs/prototypes/*.svg` 由 `docs/prototypes/generate.py` 生成。要改视觉，改脚本并重新生成，不要手改 SVG。
- **图标真源是 `assets/icon.svg`**：所有图标产物（PNG 尺寸、activity bar 单色版、商店图）都由它派生（见 `assets/README.md`），不手画第二份。
- 任何 PR 只要改了 UI，就必须同步更新相关 SVG，并在 `docs/prototypes/README.md` 的图例里更新标注。
- 升级 pi 版本时：跑 `pi --help` 与 `docs/rpc-commands.md` 对照，更新 `records.ts` 里的版本注释与 `docs/rpc-adapter.md` 的字段表。

---

## 12. 协作流程：分支、提交、发布

### 12.1 分支模型

| 分支 | 用途 | 生命周期 |
| --- | --- | --- |
| `main` | 只存放已发布 / 待发布版本；进入 `main` 的提交必须已经过 `develop` 验证与评审 | 永久 |
| `develop` | 集成分支，功能合入的默认目标 | 永久 |
| `feature/<short-name>` | 单功能开发，**从 `develop` 切出**，完成后合回 `develop` | 用完即删 |
| `release/v<X.Y.Z>` | 版本发布线，**在 `main` 打 tag 后创建**，用于该版本的后续修复 | 长期保留 |
| `hotfix/<short-name>` | 修复已发布版本（从 `release/v<X.Y.Z>` 切出） | 用完即删 |

流程：

1. **功能**：`develop` → `feature/x` → 合回 `develop` → 验证 + 评审 → 合入 `main`。
2. **发布**：在 `main` 打 `v<X.Y.Z>` tag，并**同时**从 `main` 创建 `release/v<X.Y.Z>` 分支。
3. **热修**：`release/v<X.Y.Z>` → `hotfix/x` → 依次合入 `release/v<X.Y.Z>`、`develop`、`main`；在 `main` 打新的 patch tag，并让 `release/v<X.Y.Z>` 跟进该提交（**不**为 patch 另建 release 分支）。
4. 禁止直接向 `main` / `develop` 推送；禁止 feature 分支直接合 `main`。
5. 合并方式：feature → `develop` 用 squash，保证 `develop` 历史线性；`develop` → `main`、`hotfix` → `release` 用 merge commit，保留可追溯的合并点。

### 12.2 提交信息

- 格式：`<type>(<scope>): <summary>`，type ∈ `feat|fix|refactor|docs|test|chore|build`，scope ∈ `rpc|session|webview|approval|context|config|assets|docs`。
- 一个 PR 只做一件事；协议层改动必须附单测；UI 改动必须附截图或更新后的 SVG。
- 提交前自查 §6 的 14 条铁律是否被违反。

### 12.3 PR 与评审

- PR 目标分支只允许 `develop`、`release/v<X.Y.Z>`（仅 hotfix）或 `main`（仅来自 `develop` / `release`）。
- 必须填：改了什么、为什么、如何验证、影响面（协议层 / 设置项 / UI）。
- 涉及 `extension_ui_request`、审批链路、进程生命周期的改动，必须附上手工验证步骤或录制回放 fixture。

### 12.4 版本与发布

- 首个版本 **v0.0.1**；tag 形如 `v0.0.1`（带 `v`），与 `package.json` 的 `version`（不带 `v`）保持一致。
- 语义化版本：M1–M3 走 `0.0.x`，M4 起进入 `0.x.0`，对外 MVP 稳定后升 `1.0.0`。
- 发布产物（`.vsix`）只从 `main` 的 tag 构建，不从 feature 或 develop 构建。
- 每次发布必须更新 `CHANGELOG.md`（M1 起建立）并在 tag 注释里写明变更摘要。
- 打 tag 的同时建 `release/v<X.Y.Z>`，两者指向同一个提交；后续 hotfix 的 tag 只打在 `main`，release 分支跟进同一提交。

### 12.5 需求变更流程

**任何需求的增加、修改、删除，都必须先修订本文件，再行开发。**

顺序固定为：`AGENTS.md`（契约）→ `docs/*`（设计）→ 代码 → 测试。

- 改需求时，在本文件中同时更新：目标（§2.1）、非目标（§2.2）、决策（§3）、目录（§5）、铁律（§6）、里程碑指针（§13）。
- 新增能力若影响协议字段或命令覆盖，还必须同步 `docs/rpc-adapter.md`。
- 删需求时不要只删条目，要在 §2.2 或决策表里留下“为什么不做了”，防止下一个人重新发明。

### 12.6 身份与机器信息

- 本文件、`docs/`、代码注释、提交信息中**不得**出现开发者账号、邮箱、主机名、家目录绝对路径或任何本机特例。
- 示例路径统一用占位：`<agent-dir>`、`<workspace>`、`/Users/x/...`、`C:\\Users\\x\\...`。
- Git 身份只存在于仓库本地 `.git/config`（`git config user.name` / `user.email`），**不写入任何受版本控制的文件**。

---

## 13. 里程碑指针

详见 `docs/roadmap.md`。当前约定：

| 里程碑 | 主题 | 完成判据（摘要） |
| --- | --- | --- |
| M1 | 最小对话闭环 | 能启动 pi、发 prompt、流式渲染、看工具卡片、中止 |
| M2 | 上下文与命令 | `@` / `/` / 选区 / 截图 四类输入全通，队列可见可控，扩展 UI 9 种方法全通 |
| M3 | 写入审批与撤销 | guard 生效、diff 可 Apply/Reject、git 撤销可用 |
| M4 | 会话与设置 | 历史/fork 树、设置面板、压缩/重试/导出 |
| M5 | 打磨与发布 | i18n 完整、集成测试、`v0.0.1` tag + `release/v0.0.1` 分支 |

---

## 14. 常见坑（踩过就别再踩）

1. 用 `readline` 解析 stdout → 遇到 `U+2028` 拆帧崩溃。
2. 以为 `agent_end` 就是结束 → UI 提前解锁，用户下一条 prompt 撞上 "already streaming"。
3. 流式结束时用累积文本 + `delta` 叠加 → 内容重复。**权威内容永远覆盖**。
4. 忘记给命令带 `id` → 并发请求下响应错配（例如模型选择串台）。
5. `abort` 前不先 `clear_queue` → 队列里的消息被继续执行，用户以为“停了”。
6. 在 `tool_call` 里同步返回审批结果 → guard 扩展拿不到用户决策，只能一律放行。
7. 把 `extension_ui_request` 当普通事件忽略 → pi 一直等，表现为“卡死无输出”。
8. 会话切换时复用旧进程 → 消息历史串台。切换必须换进程（D1）。
9. 在 webview 里存业务状态 → 侧边栏被隐藏/重建后丢状态。状态只在 extension host。
10. 硬编码颜色 → 亮色主题下白字白底。
11. 并行弹多个 `extension_ui_request` → 用户回答 A 时 B 已超时，pi 侧状态错乱。必须 FIFO 串行。
12. 只实现 `confirm` 就以为“对话框支持完了” → 用 `select`/`editor` 的扩展直接卡死。

---

## 15. 参考资料

- pi 官方文档（以安装目录为准）：`<pi 包>/docs/rpc.md`、`rpc-commands.md`、`json.md`、`rpc-extension-ui.md`、`message-types.md`、`settings.md`、`cli.md`、`extensions.md`
- 本仓库设计文档：`docs/architecture.md`、`docs/rpc-adapter.md`、`docs/ui-and-state.md`、`docs/settings-mapping.md`、`docs/roadmap.md`
- 原型：`docs/prototypes/README.md`
- 图标：`assets/README.md`
