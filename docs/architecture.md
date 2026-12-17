# 架构设计

> 配套阅读：`AGENTS.md`（契约） · `rpc-adapter.md`（协议层） · `ui-and-state.md`（前端） · `settings-mapping.md`（设置） · `roadmap.md`（里程碑）

## 1. 总体形态

```
┌──────────────────────────── VS Code ────────────────────────────┐
│                                                                 │
│  ┌──────────── Extension Host (Node 20) ─────────────────────┐   │
│  │                                                           │   │
│  │  activate.ts                                              │   │
│  │    ├── SidebarViewProvider ──── Webview(React) ──────┐    │   │
│  │    ├── DiffPanel (WebviewPanel)                      │    │   │
│  │    ├── HistoryPanel / SettingsPanel (WebviewPanel)   │    │   │
│  │    ├── SystemPromptPanel (WebviewPanel)              │    │   │
│  │    ├── Commands / StatusBar / OutputChannel          │    │   │
│  │    │                                                 │    │   │
│  │    ├── SessionManager ──┬── PiProcess #1 ──┐         │    │   │
│  │    │                    ├── PiProcess #2   │         │    │   │
│  │    │                    └── PiProcess #N   │         │    │   │
│  │    │                                      │         │    │   │
│  │    ├── ApprovalService ── ProposalStore ───┼──┐      │    │   │
│  │    └── GitRevertService                    │  │      │    │   │
│  │                                            │  │      │    │   │
│  └────────────────────────────────────────────┼──┼──────┼────┘   │
│                                               │  │      │        │
│                              stdin/stdout(JSONL)  │   postMessage│
│                                               │  │      │        │
│                        ┌──────────────────────▼┐ │      │        │
│                        │  pi --mode rpc         │ │      │        │
│                        │  + pi-bridge-guard     │ │      │        │
│                        └───────────┬────────────┘ │      │        │
│                                    │              │      │        │
│                        ┌───────────▼────────────┐ │      │        │
│                        │  工作区文件 / git       │◄┼──────┘        │
│                        └────────────────────────┘ │  (git revert)  │
│                                                   │                │
│                        ┌──────────────────────────▼─────────────┐  │
│                        │ spool 目录：待审批提案（JSON）           │  │
│                        └────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

四个运行单元：

| 单元 | 进程 | 职责 |
| --- | --- | --- |
| Extension Host | VS Code Node | 进程管理、协议编解码、状态归约、审批编排、webview 宿主 |
| Webview | Chromium（沙箱） | 纯渲染 + 意图发送，无业务状态持久化 |
| pi RPC 进程 | 独立 Node 进程 | 模型调用、工具执行、会话持久化 |
| guard 扩展 | 跑在 pi 进程内 | 在 `tool_call` 阶段阻塞写类工具，向客户端请求决策 |

## 2. 为什么是 `pi --mode rpc` 而不是 SDK

| 维度 | RPC 子进程 | 进程内 SDK |
| --- | --- | --- |
| 隔离性 | pi 崩溃/OOM 不影响 IDE | 一起崩 |
| 版本耦合 | 只依赖 JSONL，用户可自选 pi 版本 | 需与 SDK 包版本严格对齐 |
| 发布体积 | 小（无 pi 依赖） | 需打包整棵依赖树 |
| 能力上限 | 受协议约束（这正是本项目的边界） | 可拿到完整 API |
| 调试 | `stderr` 独立、可录制回放 | 混在一起 |

结论：选 RPC。**代价是必须承认“协议没有的能力就是没有”**，这也是 `AGENTS.md §3.2` 的那份非目标清单的由来。

## 3. 进程模型（D1）

### 3.1 映射关系

```
WorkspaceFolder (单根)
  └── SessionManager
        ├── activeSessionId ──► PiProcess（必存在）
        └── idleSessions: Map<sessionId, PiProcess>（LRU，上限 piBridge.maxIdleProcesses，默认 2）
```

- **每个会话一个独立进程 + 独立 Webview 视图模型**。宿主持有 `Map<sessionFile, {session, vm, lastUsed}>`；
  切换会话只交换活跃的 VM/订阅，不重建进程（进程被 LRU 回收或崩溃后才重新 spawn）。
  后台会话的**阻塞式扩展交互会被自动取消**（没有可见界面，回包 `cancelled` 防止 pi 挂死）；
  例外是写盘/命令提案：保留在队列，由 guard 的审批超时兜底，避免模型把“后台无界面”误读成用户拒绝写入。
- 后台进程数受 `maxIdleProcesses`（默认 2）约束，超出按 `lastUsed` LRU 回收；非活跃会话在
  `idleTimeoutMs`（默认 10 分钟）后回收，正在运行的会话会跳过本轮空闲回收。
- **每个会话一个独立进程**。会话身份 = pi 的 `sessionId`（从 `get_state` 读取）/ `sessionFile`。
- **指向另一个已有会话**（历史列表 / 新建）→ **销毁旧进程 + 拉起新进程**，参数按目标会话构造（见 3.2）。绝不复用进程承载不同会话。
- **fork / clone** 是同一个进程内的身份迁移：调用 `fork` / `clone` 命令，pi 会切到新的 session 文件，随后重新 `get_state` 刷新 `sessionId` / `sessionFile`；失败时降级为「重启进程 + `--fork <path|id>`」。
- 空闲进程超过 `piBridge.idleTimeoutMs`（默认 10 分钟）自动回收；回收只关闭进程，会话数据在 pi 的 JSONL 里，随时可 `--session` 恢复。

> 为什么不用 `switch_session` 命令省一次进程启动？因为它会把 `cwd`、加载的扩展、模型作用域等状态带到新会话上，长期运行还容易累积扩展副作用。进程隔离换来的是可预测性。这个决策在 `docs/roadmap.md` M4 有回访点：如果冷启动实测 > 800ms，再评估。

### 3.2 启动参数构造

| 场景 | 参数 |
| --- | --- |
| 新会话 | `--mode rpc` `[--provider]` `[--model]` `[--thinking]` `[--models]` `--tools +grep,+find,+ls` `[-e <guard>]` `[-e <agent>]` `[-e <ask>]` |
| 恢复会话 | 上面 + `--session <sessionFile>` |
| Fork 既有会话（降级路径） | `--fork <sessionFile>`（pi 会创建新会话文件） |
| 不落盘（临时会话） | `--no-session` |
| 指定 agent 目录 | `--agent-dir <dir>` |
| 指定会话目录 | `--session-dir <dir>` |

`cwd` 固定为工作区根目录。`env` 继承当前环境，不额外注入。

**guard 扩展注入**：始终使用 `-e <extensionPath>/dist/pi-guard.js`（显式路径，不受 `--no-extensions` 影响），并且**不**加 `-ne`，以保证用户自己的扩展/skills/prompts 仍被发现——那些正是 `get_commands` 要列出来的东西。guard 的行为配置走环境变量 `PI_BRIDGE_GUARD_CONFIG`（见 `rpc-adapter.md §4.2`），不改 argv。

### 3.4 远程工作区（SSH / devcontainer / Codespaces）

扩展声明 `extensionKind: ["workspace"]`：在远程工作区里**装在远端、跑在远端扩展宿主**。
不需要第二套架构——所有路径本来就是“相对当前扩展宿主”的：

| 能力 | 远程时的落点 |
| --- | --- |
| `spawn pi` | 远端 `cwd`，用远端的 `pi`（必须在远端安装并 `pi auth login`） |
| `homedir()`（`~/.pi/agent/sessions`、guard 配置） | 远端 HOME |
| `globalStorage`（guard spool、guard-config、诊断日志） | 远端存储 |
| git 撤销、RSS 采样（`ps` / `tasklist`）、`!` shell 直通 | 远端执行 |
| 侧边栏 webview、diff / 历史 / 设置 / 系统提示词面板 | 面板在客户端渲染，数据来自远端 |

**唯一的差异是“把文件交给客户端应用打开”**：远端路径客户端访问不到，所以导出 HTML 后不再
`openExternal(file:)`，改为在资源管理器里定位并提示路径可复制（由 `core/remote.ts` 决定这个分支）。
外部 http(s) 链接仍然直接交给系统浏览器（`env.openExternal` 在远程也成立）。

状态抽屉新增「环境」行（`本地` / `SSH: host` 等），一眼能确认 `pi` 到底跑在哪儿。

**手动验收清单**（没有自动化覆盖的部分，发版前在 devcontainer 里走一遍）：

1. 在容器里 `pi --version` 可用，扩展显示连接成功（不是引导页）
2. 发一条消息 → 流式输出 + 工具卡片正常
3. 让 pi 改一个文件 → 审批卡与 diff 面板正常，Apply 后远端文件真的变了
4. 状态行「撤销 N」可用（远端仓库 `git restore` 生效）
5. 导出 HTML → 资源管理器定位到文件、路径可复制；点外部 http 链接 → 本地浏览器打开
6. 侧边栏拖窄到 ~250px 不塌

### 3.3 生命周期与崩溃恢复

```
spawn → 等待第一帧（get_state 探活，超时 10s）
      → ready
      → [运行中] ──stdout EOF / 非零退出──► crashed
      → 若用户可见会话仍在：自动重启一次（退避 500ms → 2s → 5s），并提示“上次运行被中断”
      → 超过 3 次：停止自动重启，显示手工“重启 pi”按钮
```

- **握手探活**：spawn 后立刻发 `get_state`，拿到 `success: true` 才算 ready，并把 `model` / `thinkingLevel` / `sessionFile` 写入 UI 头部。
- **stderr**：单独管道，写入 OutputChannel `Pi Bridge (pi)`，并保留最近 200 行用于崩溃报告。
- **不可恢复的错误**（如 pi 未安装、版本不支持 `--mode rpc`）→ 显示引导页（安装命令 + 重新检测按钮）。

## 4. 数据流

```
pi stdout ──► Framing(LF) ──► RpcClient
                               ├─ type=response ──► 按 id resolve/reject 挂起的 Promise
                               ├─ type=extension_ui_request ──► UiBridge（阻塞式对话框）
                               └─ 其余 session event ──► TranscriptReducer（纯函数）
                                                            │
                                              VM（消息树 + 运行状态 + 队列）
                                                            │
                                                    postMessage（增量 patch）
                                                            │
                                                     Webview Store ──► React
```

**关键点**：webview 拿到的是**增量 patch**而不是全量快照。patch 类型定义在 `src/shared/protocol.ts`，例如：

```ts
type HostToWebview =
  | { kind: "transcript/patch"; ops: TranscriptOp[]; rev: number }
  | { kind: "state/sync"; state: ChatState }
  | { kind: "proposal/offer"; proposal: EditProposal }
  | { kind: "ui/dialog"; request: DialogRequest }
  | { kind: "notice"; level: "info" | "warn" | "error"; text: string };
```

`transcript.ts` 的输出必须是**确定性**的：同样的记录序列 → 同样的消息树。这让“录制真实 pi 输出 → 回放 → 断言 VM”成为可行的测试策略（M1 起就建立这个 fixture 管道）。

## 5. 审批机制（D3 的核心）

RPC 协议**没有**“拦截工具执行”的命令，但 pi 的扩展系统有 `tool_call` 事件，可返回 `{ block: true, reason }`，且允许 `async` + `ctx.ui.*`。因此审批必须由**跑在 pi 进程内的 guard 扩展**发起，客户端负责渲染与决策：

```
pi: 模型请求调用 edit(src/auth.ts, oldText, newText)
  │
  ├─ guard.on("tool_call") 命中 edit/write/bash(高危)
  │    1. 写提案文件：<spool>/<sessionId>/<toolCallId>.json
  │       { toolName, args, cwd, baseline: 目标文件当前内容, ts }
  │    2. await ctx.ui.select("pi-bridge:proposal:<toolCallId>", ["Apply","Reject","Apply all"])
  │         └── 变成 stdout 上的 extension_ui_request（阻塞）
  │
  ├─ 客户端：收到请求 → 读提案 → 计算 diff → webview 渲染
  │            ├─ Apply       → 回 { value: "Apply" }        → guard 返回 undefined（放行）→ 工具真正执行
  │            ├─ Reject      → 回 { value: "Reject" }       → guard 返回 { block: true, reason }
  │            └─ 超时/取消    → 回 { cancelled: true }       → guard 返回 { block: true, reason: "用户取消" }
  │
  └─ 工具执行完毕 → tool_execution_end → 卡片状态更新（已应用 / 已拒绝）
```

设计要点：

1. **阻塞发生在工具执行之前**，所以“先审后写”是真实的，不是事后回滚。
2. **提案内容由 guard 落盘**（而不是塞进 `extension_ui_request`），因为该记录只有 `title` / `options` / `timeout` 字段，放不下 diff；`select` 的 `title` 里只带 `toolCallId`，客户端据此取提案。
3. **撤销靠 git**（D4）：被放行的写入已经在盘上，撤销 = `git restore -- <path>`。非 git 仓库时禁用撤销按钮并提示原因。
4. **auto 模式**：`piBridge.editApproval = "auto"` 时 guard 直接放行，但仍写**只读提案**（不询问），用于卡片 diff 回看与撤销时的 existed 判断；撤销仍走 git。
5. **perTool 模式**：每个工具一次确认（沿用提案与文件摘要，`ctx.ui.select` 的 Apply/Reject），不再按文件逐个问。
6. **fail-safe**：guard 内部异常一律 `block`，绝不“出错了就放行”。

细节协议见 `rpc-adapter.md §4`。

## 6. 上下文注入（D5 / D7）

### 6.1 消息组装

```
[选区代码块]   ← 从编辑器获取，最多 piBridge.maxSelectionLines（默认 400）
[附加文件块]   ← 仅为“用户显式 pin 的片段”，不含 @ 引用的完整文件
用户输入文本   ← 保留 @path 原文，交给 pi 展开
```

发出去的 `prompt.message` 形如：

````text
```ts path=src/auth.ts lines=12-28
export function decodeToken(t: string) { ... }
```

这里 exp 校验漏了，帮我修一下，顺便看下 @src/auth.test.ts 为什么挂。
````

规则：

- 选区用 **fenced code block + `path=` / `lines=` 元信息**，不用 `@`（避免 pi 又把整文件读一遍，浪费 token 且与用户意图不符）。
- `@` 引用**原样保留**在文本里。pi 会自己展开（含图片、目录、截断规则），我们不复刻这套逻辑。
- 图片单独走 `prompt.images: [{ type: "image", data, mimeType }]`，与文本分开；webview 里显示缩略图 pill。
- 一次 prompt 的图片上限 4 张、单张 ≤ 5MB，超出时提示并拒绝（而不是静默丢弃）。

### 6.2 `@` 补全数据来源

- 文件/目录：`vscode.workspace.findFiles` + `workspace.fs` 索引，遵守 `files.exclude` / `.gitignore`，上限 5000 项。
- 最近编辑：`workspace.textDocuments` 与最近打开列表加权排序。
- 补全只做“插入 `@相对路径`”，不做内容内联（内容内联是 pi 的职责）。

## 7. 会话与分支

- **`get_tree` / `get_entries`** 用于渲染 fork 树：节点 = 用户消息（可 fork 的锚点），边 = `parentId`。
- **fork** 走 RPC `fork {entryId}`：pi 在当前进程内切到新会话，客户端收到响应后重新 `get_state` 刷新身份并重放 `get_messages`。降级路径是重启进程 + `--fork`。
- **clone** 同理走 `clone` 命令，语义等价于“在当前叶 fork 出一个新会话”。
- **`get_fork_messages`** 用于历史面板里的“从此消息分叉”列表（只列用户消息）。
- **压缩**（`compact` / `compaction_*` 事件）在流里渲染成一条可折叠的“上下文已压缩 150k → 32k”分隔条。
- **`export_html`**：菜单命令 → 生成到工作区 `.pi-bridge/exports/` → `vscode.env.openExternal` 打开。

## 8. 通知与状态

| 位置 | 内容 |
| --- | --- |
| 状态栏 | `$(hubot) Pi Bridge: 就绪 / 运行中… / 等待批准 / 错误`，点击唤出侧边栏 |
| 侧边栏头部 | 会话名 · 上下文占用百分比（模型与 thinking 在输入区动作行，D20） |
| 底部状态行 | `context 32% · $0.07 · 3.1k tok`（来自 `get_session_stats`，每 2s 或每次 `agent_settled` 刷新） |
| 完成通知 | `piBridge.notifyOnComplete`（默认仅当 VS Code 失焦时） |
| 错误 | 红条 + OutputChannel 链接，禁止只用 toast（会丢） |

## 9. 非功能要求

性能、内存、RPC 频率、体积、磁盘占用的**全部数字与测量方法**见 `docs/performance.md`。本节不再重复数字，只保留一条原则：

> 预算是约束而非目标。任何一项超预算都按 bug 处理；降级只能按 `performance.md §3` 的阶梯走，不允许靠"跳过审批/丢事件"换性能。

## 10. 已识别的风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| guard 扩展依赖 `tool_call` 可 async 阻塞 | 若 pi 未来改动，审批失效 | 把 guard 与协议层解耦；M3 加“审批不可用时降级为只读明细 + git 撤销”的开关 |
| `extension_ui_request` 超时语义 | 用户离开时策略不确定 | 默认不设 timeout 由我们控制；若 pi 传了 timeout，改用本地超时 + 明确提示 |
| 每会话一进程 | 内存随会话增长 | LRU 回收 + `maxIdleProcesses` |
| 会话文件被外部修改 | 状态漂移 | 恢复/切换时总是重新 `get_state` + `get_messages`，不信任缓存 |
| pi 版本差异 | 命令缺失 | 启动时读 `get_commands` 与 `get_available_models` 做能力探测；缺口在 UI 上禁用而非报错 |

## 11. 组件化与扩展点（D18）

目标：把**会变的部分**关到注册表后面，让"新增一个工具卡片 / 一个命令 / 一种上下文来源"不需要改核心；同时坚持单仓、单进程、单 webview 的简单模型，不引入动态加载与微前端。

### 11.1 分层：依赖只能向下

```
视图层        Webview（React 组件） / 宿主侧 Views、Panels、StatusBar
   ↓
呈现层        Surfaces：header · transcript · composer · queue · drawer · widget · toast
   ↓
注册表层      ToolRendererRegistry · SlashCommandRegistry · ContextProviderRegistry
              SurfaceRegistry · StatusContributor · SettingsSchema
   ↓
核心服务      SessionManager · SessionPool · TranscriptStore · ApprovalLedger · ContextBuilder · CommandRouter
   ↓
端口（接口）  RpcTransport · FsPort · GitPort · ClockPort · VscodePort
```

- 上层只依赖下层的**接口**，实现由 `createContainer()` 在 activate 时注入。
- **核心服务不得 import 视图层**，视图层不得 import RPC 记录类型（只消费 VM）。用 ESLint `no-restricted-imports` 强制。
- `SessionPool`（多会话/LRU/空闲回收）、`ApprovalLedger`（Applied/Created 集合 + 撤销编排）与 `settings-values`（C/L2 配置归一化）从 `host.ts` 拆出；前两者端口注入，可用假会话与临时 git 仓库集成测试。
- 端口的价值：单测里可以注入内存实现的 `RpcTransport`（回放 fixture）与假 `ClockPort`（跳过超时等待）。

### 11.2 六个注册表

| 注册表 | 注册什么 | 内置实现 | 未知项行为 |
| --- | --- | --- | --- |
| `ToolRendererRegistry` | `toolName → 卡片组件` | `read` `edit` `write` `bash` `grep` `find` `ls` `mcp__*` | `UnknownToolCard`（原始 JSON 折叠，永不抛错） |
| `SlashCommandRegistry` | `命令名 → handler` | `get_commands` 透传 + 本地命令（`/new` `/compact` `/export`…） | 列出但禁用，提示"该命令由 pi 侧处理" |
| `ContextProviderRegistry` | `trigger(@ / # / pill) → provider` | 文件、选区、图片、诊断 | 静默忽略 |
| `SurfaceRegistry` | `surfaceId → 渲染器` | header / transcript / composer / queue / drawer / widget / toast | 不渲染并记日志（不阻塞其余界面） |
| `StatusContributor` | `状态数据 → chips` | 见 `docs/status-surfaces.md` | 值为空时显示 `—` |
| `SettingsSchema` | `设置键 → 元数据（层/类型/默认值/描述）` | 见 `docs/settings-mapping.md` | 不在面板暴露，只允许 `settings.json` 直改 |

注册表统一形态：

```ts
interface Registry<T> {
  /** 注册一项；id 冲突时后者覆盖并告警，不抛错（一个坏项不该毁掉整屏） */
  register(id: string, impl: T): vscode.Disposable;
  get(id: string): T | undefined;
  list(): ReadonlyArray<{ id: string; impl: T }>;
}
```

`register()` 必须返回 `Disposable`，并被容器的 dispose 链接管。

### 11.3 数据管道按段可替换

```
stdout 字节流 → Framing → Normalizer → Reducer → Projector → patch → webview
```

| 段 | 职责 | 可替换的理由 |
| --- | --- | --- |
| `Framing` | LF 切分、UTF-8 解码 | 协议不变，但需要独立单测 |
| `Normalizer` | 版本差异适配（字段改名、字段缺失） | **pi 升级只改这里**，其余不动 |
| `Reducer` | 事件 → `SessionViewModel`（纯函数） | 可回放 fixture 断言快照 |
| `Projector` | VM → 增量 patch（纯函数） | 可换渲染策略而不动归约 |

每段都是纯函数或接口，可单独 mock、单独回归。

### 11.4 界面面的组合方式

- 侧边栏是一个 `SurfaceHost`，按 `SurfaceRegistry` 的顺序槽位渲染：`header → banner → transcript → inline → widget(above) → queue → drawer → composer → widget(below) → statusline`。
- 新增一块界面 = 注册一个新 surface + 在 `docs/prototypes/` 加原型，不改 `App.tsx` 的渲染逻辑。
- 工具卡片、slash 命令、上下文来源同理：只注册，不改容器。

### 11.5 明确不做

| 不做 | 原因 |
| --- | --- |
| 运行时动态加载第三方 JS / 第三方扩展 | 安全边界（extension host 有全部权限）与兼容成本都不划算 |
| 引入 DI 框架（Inversify / tsyringe） | 手写 60 行容器足够，还少一个依赖与一份装饰器配置 |
| 微前端 / 多 webview 编排 | 单 webview + surface 槽位已覆盖需求，多实例只增加状态同步成本 |
| 拆分多包 monorepo | 单人可维护的规模，拆包只增加构建复杂度；等真的需要再拆 |

### 11.6 约束（写代码时自查）

1. 新增工具渲染器：只往 `ToolRendererRegistry` 注册，**不准**改 `transcript.tsx`。
2. 新增 slash 命令：只往 `SlashCommandRegistry` 注册，**不准**改 composer 的按键处理。
3. 新增状态展示：先在 `docs/status-surfaces.md` 登记来源与位置，再写 `StatusContributor`。
4. 新增设置项：先在 `docs/settings-mapping.md` 登记层（L1/C/L2/L3），再写 `SettingsSchema`。
5. 核心服务出现 `import ... from "../webview/..."` → 视为架构违规，CI 拦截。
6. 任何一个 Registry 的实现里出现 `if (toolName === "...")` 长分支 → 说明该拆成注册项。
