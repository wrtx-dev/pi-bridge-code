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
│  │    ├── HistoryPanel (WebviewPanel)                   │    │   │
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

结论：选 RPC。**代价是必须承认“协议没有的能力就是没有”**，这也是 `AGENTS.md §2.2` 里那份非目标清单的由来。

## 3. 进程模型（D1）

### 3.1 映射关系

```
WorkspaceFolder (单根)
  └── SessionManager
        ├── activeSessionId ──► PiProcess（必存在）
        └── idleSessions: Map<sessionId, PiProcess>（LRU，上限 piBridge.maxIdleProcesses，默认 2）
```

- **每个会话一个独立进程**。会话身份 = pi 的 `sessionId`（从 `get_state` 读取）/ `sessionFile`。
- **指向另一个已有会话**（历史列表 / 新建）→ **销毁旧进程 + 拉起新进程**，参数按目标会话构造（见 3.2）。绝不复用进程承载不同会话。
- **fork / clone** 是同一个进程内的身份迁移：调用 `fork` / `clone` 命令，pi 会切到新的 session 文件，随后重新 `get_state` 刷新 `sessionId` / `sessionFile`；失败时降级为「重启进程 + `--fork <path|id>`」。
- 空闲进程超过 `piBridge.idleTimeoutMs`（默认 10 分钟）自动回收；回收只关闭进程，会话数据在 pi 的 JSONL 里，随时可 `--session` 恢复。

> 为什么不用 `switch_session` 命令省一次进程启动？因为它会把 `cwd`、加载的扩展、模型作用域等状态带到新会话上，长期运行还容易累积扩展副作用。进程隔离换来的是可预测性。这个决策在 `docs/roadmap.md` M4 有回访点：如果冷启动实测 > 800ms，再评估。

### 3.2 启动参数构造

| 场景 | 参数 |
| --- | --- |
| 新会话 | `--mode rpc` `[--provider]` `[--model]` `[--thinking]` `[--models]` `[--tools]` `[-e <guard>]` |
| 恢复会话 | 上面 + `--session <sessionFile>` |
| Fork 既有会话（降级路径） | `--fork <sessionFile>`（pi 会创建新会话文件） |
| 不落盘（临时会话） | `--no-session` |
| 指定 agent 目录 | `--agent-dir <dir>` |
| 指定会话目录 | `--session-dir <dir>` |

`cwd` 固定为工作区根目录。`env` 继承当前环境，不额外注入。

**guard 扩展注入**：始终使用 `-e <extensionPath>/pi-guard.js`（显式路径，不受 `--no-extensions` 影响），并且**不**加 `-ne`，以保证用户自己的扩展/skills/prompts 仍被发现——那些正是 `get_commands` 要列出来的东西。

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
  | { kind: "transcript/patch"; ops: TranscriptOp[] }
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
4. **auto 模式**：`piBridge.editApproval = "auto"` 时 guard 直接放行，不写提案，卡片仍显示 diff（只读），撤销仍可用。
5. **perTool 模式**：每个工具一次确认，不看 diff，仅 `ctx.ui.confirm`。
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
| 侧边栏头部 | 会话名 · 模型 · thinking level · 上下文占用百分比 |
| 底部状态行 | `context 32% · $0.07 · 3.1k tok`（来自 `get_session_stats`，每 2s 或每次 `agent_settled` 刷新） |
| 完成通知 | `piBridge.notifyOnComplete`（默认仅当 VS Code 失焦时） |
| 错误 | 红条 + OutputChannel 链接，禁止只用 toast（会丢） |

## 9. 非功能要求

| 项 | 目标 |
| --- | --- |
| 冷启动到可输入 | ≤ 1.5s（pi 握手 ≤ 800ms） |
| 流式渲染 | 60fps，单条消息 > 5000 字符时仍不卡 |
| 内存 | 单会话消息上限 2000 条，超出滚动窗口 + 提示，不做无限增长 |
| 大输出 | 单条工具输出 > 200KB 时截断显示，全文写临时文件并提供打开 |
| 恢复 | webview 被 dispose 后重建，消息流从 extension host 的 VM 重放（不重跑模型） |

## 10. 已识别的风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| guard 扩展依赖 `tool_call` 可 async 阻塞 | 若 pi 未来改动，审批失效 | 把 guard 与协议层解耦；M3 加“审批不可用时降级为只读明细 + git 撤销”的开关 |
| `extension_ui_request` 超时语义 | 用户离开时策略不确定 | 默认不设 timeout 由我们控制；若 pi 传了 timeout，改用本地超时 + 明确提示 |
| 每会话一进程 | 内存随会话增长 | LRU 回收 + `maxIdleProcesses` |
| 会话文件被外部修改 | 状态漂移 | 恢复/切换时总是重新 `get_state` + `get_messages`，不信任缓存 |
| pi 版本差异 | 命令缺失 | 启动时读 `get_commands` 与 `get_available_models` 做能力探测；缺口在 UI 上禁用而非报错 |
