# UI 与状态

> 视觉真源：`docs/prototypes/*.svg`（由 `generate.py` 生成）。本文件描述结构与行为，像素以原型为准。

## 0. UI 库选型（D14）

选型目标：侧边栏只有 400px、消息流是虚拟列长列表、需要 diff 视图、颜色必须完全跟随 VS Code 主题、体积要能接受（webview gzip ≤ 400KB）。

| 方案 | 增量体积 (gzip) | 外观一致性 | 定制成本 | 维护方 | 结论 |
| --- | --- | --- | --- | --- | --- |
| A 纯自研（CSS Modules + `--vscode-*`） | 0 | 中（自己对齐） | 中 | 我们 | **基线**，所有复杂组件都走这条 |
| B `@vscode-elements/elements`（+ React 包装） | ~40–60KB | 高（web components，原生观感） | 低（表单控件） | 社区项目，**非微软官方** | **采用，仅限基础控件** |
| C `@vscode/webview-ui-toolkit` | — | 高 | 低 | 微软，已弃用并归档 | 不采用（停止维护） |
| D Fluent UI React v9 | 120–180KB | 中（需桥接 VS Code token） | 中 | 微软 | 不采用（视觉差异 + 体积） |
| E Radix Primitives / React Aria | 30–50KB（按需） | 无样式，需自研外观 | 高 | 活跃 | 暂不引入；M2 若浮层 a11y 问题多再评估 |
| F shadcn/ui + Tailwind | 中 | 需引入整套 Tailwind 体系 | 高 | 模板项目 | 不采用（与 webview CSP 和主题变量冲突） |

**采用范围（B 只做六类控件）**：Button、Input、Textarea、Checkbox、Select、Badge。且必须能被 `--vscode-*` 变量完全驱动。

**自研范围**：消息流与虚拟列表、工具卡片、diff 视图与行内评论、抽屉、补全弹层、状态 chips、widget 行、审批卡。

**约束与退出条款**：

- 依赖白名单：上述六类控件之外，新增运行时依赖必须先写进 `AGENTS.md §5` 再安装。
- 体积预算：引入 B 之后 webview gzip 增量 ≤ 60KB；超出即回退。
- M1 必须做半天 spike：在真实 webview 里渲染 Button / Input / Select，验证 CSP nonce、主题切换、焦点环、RTL、bundle 增量为真实数字（记录进 PR）。
- 若出现 > 2 处无法用 CSS `::part()` 或变量覆盖的样式冲突，或该项目 6 个月无提交，**立即回退到 A**（控件层自研约 1.5 人日，成本可控）。

> 结论一句话：**不引入完整设计系统，只在基础控件层借用成熟组件，其余自研**。理由是这个产品的难点在差异化的消息流与 diff 视图，不在按钮上；但按钮也没必要自己造。

---

## 1. 布局（D2：单一聊天流）

```
┌─ VS Code 侧边栏（默认 400px 宽，可拖拽）──────────────┐
│ ① VS Code 视图标题栏（chrome）：容器标题 Pi Bridge + 历史/新建/重启/系统提示词/设置图标；会话名在状态抽屉 │
├──────────────────────────────────────────────────────┤
│ ② 消息流（唯一的滚动容器）                            │
│    · 用户消息（左对齐，带上下文 pill）                │
│    · 助手消息（文本 / 思考折叠 / 代码块）             │
│    · 工具卡片（内联，可展开）                          │
│    · 分隔条（压缩 / 中止 / 分支 / 折叠）                           │
├──────────────────────────────────────────────────────┤
│ ③ 队列条（有排队时出现）                              │
├──────────────────────────────────────────────────────┤
│ ④ 输入区下端的状态行：◔ 205k/1M · $0.07 · 3.1k tok              │
├──────────────────────────────────────────────────────┤
│ ⑤ 输入区：单个圆角容器 —— 左上角 + 附件、上下文 pill + 文本域 + 工具条（模型 / thinking / 发送）            │
└──────────────────────────────────────────────────────┘
```

### 1.1 宽度档位（窄侧边栏）

原型与本文所有坐标以 **400px** 为设计基准；VS Code 允许把侧边栏拖到 ~200px，所以实现里有两档降级。
**降级只改变换行与让位，不改信息归属**（同一数据仍然只有一个权威位置，D16）。

| 宽度 | 规则 |
| --- | --- |
| ≥360px（基准） | 正常布局：工具卡头部一行四段（名称 / 摘要 / 徽标 / 状态·耗时） |
| ≤360px | 工具卡头部拆成两行（名称 + 徽标 + 状态 / 摘要独占一行）；状态行、队列条、对话框头部与底部按钮、横幅允许换行；`.statusValue`、文件路径、chip 用 `anywhere` 折行或省略号，禁止横向溢出；输入区下拉收窄、发送按钮永不换行挤出 |
| ≤280px | 隐藏装饰性信息：最近会话行的「打开」标签、输入提示行（`Enter 发送…`）、抽屉/对话框按钮的内边距收紧，图标按钮缩到 26px；模型/thinking 下拉各占半行 |

**不做**：为窄宽度另做一套组件或折叠整个输入区——那会让同一状态在两套布局里漂移，且用户拖回来时
还要重新学习；也不做水平滚动条（侧边栏里横向滚动比折行更难用）。

> 原型只画 400px 基准（位置契约），窄宽行为以本节为准。

**diff 详情、会话历史、设置**不放在侧边栏，而是作为**编辑器区 WebviewPanel** 打开（`piBridge.diff` / `piBridge.history` / `piBridge.settings`）。理由：侧边栏 ≤ 500px，diff 与设置需要宽度；且用户常需要边看代码边审批。

## 2. 组件树

```
<App>
├─ <StatusAnnouncer>        运行态 assertive（sr-only）
├─ <NoticeAnnouncer>        最新系统提示 polite（sr-only）
├─ <Transcript>             role="log" aria-live="off"（T184：容器不 live，避免流式每帧重读）
│   ├─ <EmptyState>         新会话空态：最近会话 + 新建会话（按当前工作目录过滤）
│   ├─ <UserMessage>        文本 + ContextPill[]
│   ├─ <AssistantMessage>    blocks[]
│   │   ├─ <MarkdownBlock>  代码块带复制/插入/询问
│   │   ├─ <ThinkingBlock>  默认折叠
│   │   └─ <CodeBlock>
│   ├─ <ToolCard>           按 toolName 分派
│   │   ├─ ReadCard / EditCard / WriteCard / BashCard
│   │   ├─ SearchCard (grep/find/ls) / McpCard / UnknownCard
│   ├─ <Divider>            compaction / aborted / branch / trimmed
│   ├─ <NoticeRow>          addNotice/flash 的系统提示按创建锚点插入消息流时间线（info/warn 8s 过期，error 常驻）
│   └─ <ErrorBlock>
├─ <InlineCard>             extension_ui_request 的内联形态（confirm / input / 短 select）
├─ <Drawer>                 同一队列的抽屉形态（长列表 select），从输入区上方滑出
├─ <WidgetLayer>            setWidget 的纯文本行区（aboveEditor / belowEditor）
├─ <QueueBar>               steer / followUp 队列
├─ <StatusLine>
├─ <Composer>
│   ├─ <ContextPills>       @file / 选区 / 图片 / 目录
│   ├─ <TextArea>           自动增高，最多 8 行
│   ├─ <CompletionPopup>    `@` 文件 | `/` 命令（带 tab 切换）
│   └─ <ActionRow>          模型 / thinking 下拉、停止 / 发送（唯一出现位置，D20）
└─ （DialogLayer 在输入区上方，见上）
```

编辑器区面板：

```
<DiffPanel>      文件列表 rail + 并排/统一 diff + 行内讨论 + 审批动作
<HistoryPanel>   会话信息 + 可 fork 消息列表 + 重命名/克隆/导出/压缩（跨会话列表与可视树待补）
<SettingsPanel>  分组设置（C/L2 可编辑，L1 指向输入区，L3 打开 settings.json）
```

## 3. 状态模型

状态**全部**在 extension host 的 `SessionViewModel` 里，webview 只持有渲染副本。

```ts
interface SessionViewModel {
  identity: { sessionId: string; sessionFile: string; name?: string };
  model: Model | null;
  thinking: { current: Level; available: Level[] };
  run: "idle" | "running" | "waiting-user" | "aborted";   // 与 `shared/protocol.ts` 的 `RunState` 一致；“忙”只看 running/waiting-user（`blocksIdleCommand`）
  messages: MessageNode[];          // 见 3.1
  queue: { steering: string[]; followUp: string[] };
  stats: { tokens: Stats; cost: number; contextPercent: number | null };
  capabilities: Capabilities;        // rpc-adapter.md §8
  pendingProposals: Map<string, EditProposal>;
  // 扩展 UI（见 rpc-adapter.md §5）：全部存在 extension host，webview 只是渲染层
  dialogs: DialogRequest[];                          // FIFO，只渲染队首
  statusChips: Map<string, string>;                  // setStatus 的 statusKey → 文本
  widgets: Map<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>;
  notices: Notice[];                                 // { id, level: "info"|"warn"|"error", text, ts, ttlMs?, afterId? }，最近 20 条
}
```

### 3.1 MessageNode

```ts
type MessageNode =
  | { kind: "user"; id; text; images; pills: Pill[]; ts }
  | { kind: "assistant"; id; blocks: Block[]; streaming: boolean; usage?; stopReason? }
  | { kind: "tool"; id; toolCallId; toolName; args; status: "pending"|"running"|"ok"|"error"|"blocked";
      output?; isError?; durationMs?; approval?: "applied"|"rejected"|"auto" }
  | { kind: "divider"; id; variant: "compaction"|"aborted"|"branch"|"trimmed"; detail? }
  | { kind: "error"; id; text };

type Block =
  | { kind: "text"; text: string; done: boolean }
  | { kind: "thinking"; text: string; done: boolean; redacted?: boolean }
  | { kind: "toolcall"; toolCallId: string; name: string; argsJson: string; done: boolean };
```

**归约规则**（`transcript.ts`，纯函数）：

| 输入 | 操作 |
| --- | --- |
| `message_start(user)` | push `user` |
| `message_start(assistant, stopReason:"pending")` | push `assistant{streaming:true, blocks:[]}`，记 `activeAssistantId` |
| `message_update(text_delta)` | 在 `activeAssistantId` 的 `blocks[contentIndex]` 追加 |
| `message_update(text_end)` | 用 `content` 覆盖该 block，`done=true` |
| `message_update(toolcall_end)` | 用 `toolCall` 覆盖该 block |
| `message_end(assistant)` | 用 `message` 重建 blocks，`streaming=false` |
| `tool_execution_start` | push `tool{status:"running"}`（或更新已有的 toolcall block 关联） |
| `tool_execution_end` | 更新 tool 节点终态 |
| `bash_execution_update` | 追加到 `id` 对应的 tool 节点输出 |
| `queue_update` | 覆盖 `queue` |
| `compaction_start/end` | push/更新 `divider{compaction}` |
| `agent_settled` | `run = aborted ? "aborted" : "idle"`；清 `activeAssistantId` |

**幂等性要求**：同一条记录重放两次结果一致（`message_start` 重复时按 id 去重）。这是"webview 重建后重放"能力的基础。

## 4. 交互细则

### 4.0.1 目标横幅（`/pi-goal`）

> **实验性，默认关闭**：`piBridge.goalEnabled` 打开并重启 pi 后，`/pi-goal` 才存在（命令 shim 才注入）；
> 关闭时命令、横幅、评审进程都不生效，只提示怎么开。

`/pi-goal <objective>` 启动后，消息流上方出现一条**目标横幅**（槽位 `goal`，在 `banner` 之后、`transcript` 之前）：

- 左：`目标` 标签 + objective（单行省略，`title` 给完整 objective 与 `reason`）；
- 中：状态与轮次（`进行中 · 2/50 轮`）；
- 右：`暂停`/`继续`（按状态二选一）+ `清除`。

语义与 opencode 的 goal 插件对齐（`docs/proposals/goal-vs-opencode.md`）：

- **完成判定由独立评审进程做**：每轮结束跑一次 `pi --print --no-tools`，输入是"objective + 证据摘要"，
  输出一行 JSON（`done` / `continue` / `blocked` / `paused`）；干活的模型自称完成不算数。
- **预算按轮次**：`rounds` 自设置或上次 `resume` 起算（均从 1 开始：设置时的 kickoff 与 resume 发出的续跑各算新预算第 1 轮），默认兜底 `maxRounds=50`；每轮结束先评审（`done` 优先于超限），只有仍需继续时才在到上限时暂停并写 `reason`。
  `resume` 把 `rounds` 重置为 1（新预算），要求当前是 paused。
- **停顿检测**：评审连续给同一理由，或本轮没有工具调用，都算没进展；连续 3 轮 → 暂停并写 `reason`。
- **用户插话不暂停**：目标进行中发消息只是补充；要停用 `/pi-goal pause`（或让评审判定 `paused`）。
- **用户中止（`aborted`）暂停目标**：Esc 中止或会话处于 aborted 态时不自动续跑，写 reason（`goal.reason.userStopped`，zh-CN「用户中止」）。
- **评审期间会话正忙**：本轮不续跑也不计预算（不扣 `rounds`/`stalls`），等该轮结束的 `agent_settled` 再重新评审。
- **崩溃 / 宿主重启**：目标暂停并写 `reason`，不会在重连后静默自动续跑。目标按会话文件持久化到 `workspaceState`（T190）：重载后 active 以 paused + reason 恢复、paused/complete 原样恢复，不自动续跑；切会话 / fork 不继承旧目标（T199）；`goalEnabled` 关闭时不恢复（T207）；会话删除清理尚无入口（T243）。
- **消息折叠**：pi RPC 没有 synthetic 通道，kickoff / 续跑以用户消息发送并带 `[[pi-goal]]` 前缀，
  界面折叠成一行（`目标已设置` / `目标 · 第 N 轮`），展开仍见完整提示词；导出与其它客户端保持原文。
- **objective 当数据看**：长度上限 4000 字符，提示词里转义并包进 `<untrusted_objective>`。
- **完成通知**：目标 active 期间不发通用的“pi 已完成”通知（避免每轮弹一次）；目标达成/暂停时按 `piBridge.notifyOnComplete` 发目标通知（T201/T202）。

### 4.0.2 子代理卡片（`/pi-agent`）

> **实验性，默认关闭**：开启 `piBridge.subagentEnabled` 并重启 pi 后，`/pi-agent` 才存在。

两条入口共用一张卡片形态（`pi_subagent` 工具走普通工具卡片，`/pi-agent` 走本地卡片）：

- 主 agent 调 `pi_subagent`：输出作为工具结果回到当前轮（超过 32k 字符截断并标注）；卡片**保留在消息流**里，
  并同样能展开「执行过程」（工具调用 + 参数 + 输出 + 文字）与失败原因（`details.trace` / `details.error`
  随 `tool_execution_end` 回传；失败用 `isError` 结果返回，因此 details 不会被丢掉；历史重放同样保留）；
- 用户发 `/pi-agent [--role id] <任务>`：宿主 spawn 一次性 `pi --mode rpc`（只读工具），结果进本地卡片，**不占用主会话上下文**。

- 头部：`pi-agent` + 任务首行 + 状态（运行中/失败/耗时）；
- 正文：子代理最终输出（默认折叠，点击展开；受 200KB 输出/32k 回注截断）；
- **失败原因**：红色一行，直接给出 stderr / 退出码 / 超时说明（来自结构化 `agentError`，不是截取输出）；
- **执行过程**：默认折叠（运行中也不主动展开，约 250ms 刷新）；用「执行过程（N 步）/ 隐藏执行过程」按钮切换。
  内容里的**工具调用复用普通工具卡片**（`read`/`grep`… 的摘要、参数与输出折叠一致），**文字按 Markdown 渲染**；
  只取助手文本作为结论，`toolResult` 的文件内容不会被当成子代理输出；
- 操作：运行中显示「取消」；结束后显示「发给 pi」——点了才把输出作为用户消息发进主会话。

约束：

- **单飞**：已有子代理在跑时再发 `/pi-agent` 只提示，不排队；
- 输出不自动回注：回注会烧主会话上下文，必须由用户决定（对应 §6.3 的"用户动作"原则）；
- 卡片是本地节点（`upsertLocalNode`），随会话快照恢复；子代理进程在会话切换/宿主停用时终止。

### 4.1 输入

| 输入 | 行为 |
| --- | --- |
| `Enter` | 发送（`Shift+Enter` 换行）。可在设置里切换为 `⌘/Ctrl+Enter` 发送 |
| 运行时 `Enter` | 默认 `steer`（插入引导）；另一个修饰键 + `Enter` = 相反动作（默认 `follow_up`，`streamingDefault` 设为 `followUp` 时反之）。修饰键由 `piBridge.queueModifier` 决定：`alt`（默认，`⌥/Alt+Enter`）或 `mod`（`⌘/Ctrl+Enter`）；发送键本身是 `mod+enter` 时固定用 Alt。下拉可切换默认动作 |
| `Esc` | 有运行 → `clear_queue` + `abort`，把队列文本回填输入框；无运行 → 收起补全/清空输入 |
| `@` | 打开文件补全（tab 切到「命令」） |
| `/`（行首或空白后） | 打开命令补全 |
| `!`（行首） | 变成 shell 直通（`bash` 命令），UI 显示 `bash` 前缀标签 |
| `⌘/Ctrl+V` | 剪贴板有图片 → 存为附件 pill；否则普通粘贴 |
| `↑`（光标在开头、无选中、补全未打开） | 调出上一条已发送消息；继续 `↑` 往更早翻，`↓` 往回翻，翻回最新一条再按 `↓` 恢复当前草稿 |
| `Esc`（历史浏览中） | 退出历史浏览并恢复进入前的草稿（不触发中止、不清空输入） |
| `⌥⌘M` / `⌥⌘T` | 循环模型 / 循环 thinking |
| `⌘/Ctrl+Shift+V` 粘贴代码 | 若来自编辑器复制且长度 > 3 行 → 询问“作为代码块引用还是纯文本” |

### 4.1.1 TUI 内置命令的宿主补齐（D28）

`get_commands` 只返回 extension / prompt / skill；TUI 的内置命令（`/model`、`/tree`……）不在其中。
Pi Bridge 用**宿主命令**补齐其中"RPC 能实现"的两类（详见 `docs/proposals/tui-commands.md`）：

- 纯 RPC：`/model` `/thinking` `/compact` `/new` `/fork` `/clone` `/name` `/copy` `/session` `!` `!!`；
- RPC + 本地文件：`/resume` `/export` `/tree`（只读 + fork-from-entry）`/import` `/settings`（打开 Pi Bridge 设置面板；pi 自己的 `/settings` 不做）；
- **冲突**：`get_commands` 已有同名命令时以 pi 为准，宿主命令不注册；
- 交互：选择/输入用 VS Code QuickPick / InputBox，树与会话详情用编辑器只读面板；不新增第二套 webview 对话框协议；
- 不做：`scoped-models`、`trust`、`login/logout`、`share`、`reload`、`debug`、`bug`、`changelog`、`hotkeys`。

### 4.2 补全弹层

- 数据：`@` 走本地文件索引（`findFiles`，遵守 `files.exclude`），`/` 走 `get_commands`。
- 展示：`@` 显示图标 + 相对路径 + 命中片段；`/` 显示命令名 + 描述 + 来源标签（`prompt` / `skill` / `extension`）。
- 键盘：`↑↓` 选择，`Tab` 补全，`Enter` 插入，`Esc` 关闭。
- 查询无结果/可用命令为空时不弹补全层，也不弹提示（T244 决策 B）；保留已输入文本。
- 选中 `/` 命令后：若命令需要参数（如 `/compact <instructions>`），插入 `"/compact "` 并保持输入框焦点；扩展命令直接发送 `prompt{message:"/name args"}`。
- **不发 `@` 的内容，只发路径**（D5）。

### 4.3 上下文 pill

| pill 类型 | 图标 | 生成方式 | 移除 |
| --- | --- | --- | --- |
| 文件引用 | `@` | 补全选择 / 拖拽文件 | 点击 × |
| 选区 | `⧉` | 命令「引用选区」（`piBridge.referenceSelection`） | 点击 × |
| 图片 | `🖼` | 粘贴 / 拖拽 | 点击 × |
| 目录 | `▸` | 拖拽文件夹 | 点击 × |

选区 pill 悬停显示 `src/auth.ts:12-28`（工作区外文件是 `[external] <名>`）、发送后 pill 固化为用户消息下方的只读标签。点击只用来移除（×）；**跳转高亮不做**：需要 webview → 宿主的 reveal 通道，实际回跳用编辑器里的 diff/撤销入口就够了。

### 4.4 工具卡片

每张卡片只回答三个问题：**做了什么、改哪、成不成**。其余一律不放进卡片（位置有限，噪声会淹没消息流）。

结构（三段，上→下）：

| 段 | 内容 |
| --- | --- |
| 头部 | 工具名（等宽、强调色）+ 摘要（路径/命令，等宽、可选中复制、超长省略并带 tooltip）+ 审批 chip（待批准/已应用/已拒绝/自动应用）+ 状态与耗时 |
| 输出区 | 只在"输出就是结果"的工具出现；运行中/失败/完成都默认隐藏，点击后显示全文 |
| 脚注 | 「展开 N 行 / 收起」、截断提示（前 200KB） |

**输出区按工具分档**（注册表里的 `output` 字段，`architecture.md §11.2`）：

| 工具 | 输出 | 理由 |
| --- | --- | --- |
| `bash` `grep` `find` `ls` MCP 未知工具 | 显示（默认折叠，点击展开） | 输出本身就是结果 |
| `vscode_diagnostics` `vscode_editor` | 显示（默认折叠） | 未注册专属 renderer，走兜底（`output` 缺省 `true`）；工具结果上限 64k 字符（宿主桥） |
| `read` `write` `edit` | 不自动显示；失败时仍可展开输出 | `read` 的摘要是路径、内容是给模型看的；`write`/`edit` 的细节在 diff 面板，铺在卡片里等于把 diff 抄两遍 |
| 任何工具 `status === "error"` | 默认折叠，点击展开；头部状态 chip 标红 | 失败原因需要时展开查看 |

**不再展示原始参数**（`tool.raw` 已删）：摘要已覆盖目标；`edit` / `write` 的参数含整段文件内容，展开就是几百行 JSON；
未知工具的兵底摘要本身就是一行 JSON。需要细节时看 diff 面板或 OutputChannel。

其他规则：

- 运行中也不主动铺输出；展开后才显示已有输出，结束后确实为空才显示「无输出」。
- 展开按钮带 `aria-expanded`，文案是「展开 N 行 / 收起」，不用裸 `+N`。
- **审批后回看**（F01）：`edit`/`write` 卡片在结束（`ok`/`error`）后出现「查看 diff ↗」，
  点击按 `toolCallId` 读 spool，在编辑器区用**只读**面板打开同一份提案；提案已过期（24h）时提示而不是打开空面板。
- 失败时输出区用错误色左边框，与状态文字颜色一致。

**不做**（留理由）：卡片内联 diff（属于编辑器区 `DiffPanel`，侧边栏 400px 放不下——按需重开面板见
`docs/todo.md F01`）、卡片上的 `[中止]`（停止走输入区■，bash 单独中止需要 `abort_bash` 的独立入口，留到有需求再做）。

### 4.4.1 MCP / 扩展工具的卡片

工具卡片对**所有工具**同一路径：内置工具、`-e` shim 注册的工具（如 `pi_subagent`、`vscode_diagnostics`）、MCP 的
`mcp__<server>__<tool>` 都走 `tool_execution_start/end`。

- 未知工具（含 `vscode_*`）：头部显示工具名 + 参数 JSON 摘要，输出默认折叠；
- MCP：名字已含 server/tool，摘要再附第一个字符串参数；`result.content` 取文本，
  只有 `structuredContent` 时退化成紧凑 JSON，不让卡片空白；
- 历史重放：`toolResult` 消息的 `toolCallId/toolName/isError/details` 都会转发，卡片可重建。

### 4.5 审批（diff 视图）

- 侧边栏卡片点“审阅” → 打开 `DiffPanel`（编辑器区），侧边栏卡片进入 `waiting-user`。
- `DiffPanel` 顶部：`N 个文件 · 待批准` + `[全部应用] [全部驳回]`；左 rail 是文件列表（带 `+N −M`）。
- 行内可留评论（“这里为什么用 0 判断？”），点击「回复给 pi」→ 驳回并附带评论作为 reason。
- 键盘：`⌘/Ctrl+Enter` 应用当前文件，`⌘/Ctrl+Backspace` 驳回。
- 审批结束后 `DiffPanel` 不自动关闭，转为“本轮变更”只读视图，直到下一轮。
- 回看历史提案走同一个面板的 `readOnly` 模式：隐藏动作行、行内评论与 `⌘/Ctrl+Enter`，只留「关闭」+ Esc。
- 实现状态：提案到达时按 `piBridge.autoOpenDiffPanel` 自动打开面板；侧边栏审批卡的「审阅 diff」可重复打开；
  面板里填写的评论会作为拒绝原因回给 pi（`Reject: <comment>`）；关闭面板不取消请求。
- Apply / Apply all 后，状态行出现「撤销 N」：跟踪文件用 `git restore`，新建文件用 `git clean -f`；
  非 git 仓库时按钮禁用并提示原因。
- **危险命令**（T25）：命中危险模式或写入受保护路径时，审批卡显示命令 + 命中规则，选项是「运行 / 编辑后运行 / 拒绝」；
  不可逆命令第一次是「仍然运行」，选后还要再确认一次。「编辑后运行」由宿主打开输入框，改完直接执行修改版
  （原调用按 block 结算，模型看到的是“用户改写了命令”）。
- **自动批复快捷开关**（T26）：输入框上方一行「自动批复 · 写入 / shell / 其它」，点一下只翻转对应档位，
  立即生效（与设置面板同一份配置）；打开时用强调色实心，一眼看出哪类会被自动批准。
- **MCP / 未知工具审批**（F03）：`otherApproval=confirm` 时，卡片显示工具名与参数摘要（无文件 diff），
  选项 Apply / Reject；这类提案没有命中规则，因此可以被自动批复接管。
- **自动批复**（D23）：设置里开启后，`edit`/`write`/shell 的提案由宿主直接回 Apply，卡片 chip 显示「自动应用」；
  提案与 diff 仍然生成，撤销与审计不受影响。非提案类扩展对话框（`confirm`/`input`/`editor`）永不被自动批复。

### 4.6 交互层：内联卡 / 抽屉 / 面板（`extension_ui_request`）

协议细节与形态选择规则见 `docs/rpc-adapter.md §5`。**不是所有交互都做成弹窗**（D13）：一切都模态会挡住消息流、打断阅读。

| 形态 | 容器 | 默认尺寸 | 打断程度 |
| --- | --- | --- | --- |
| 内联卡 | 消息流下方固定槽位（常驻可见，不随消息流滚动），与工具卡同宽同圆角 | 随内容，最高 55vh；卡体内部滚动，头部/动作行固定 | 低：不遮挡历史，可继续滚动 |
| 抽屉 | 侧边栏底部滑出，带拖拽手柄 | 45% 高度，可拖到 80%；头部限高可滚、选项区独立滚动 | 中：遮住输入区，消息流上半仍可见 |
| 编辑器面板 | `WebviewPanel` | 用户决定 | 高：切走焦点，但空间大、可并排 |

渲染细则：

- **长标题/长正文（D32）**：标题与正文保留原换行（`white-space: pre-wrap`）；标题超过 3 行或 160 字符时折叠为**首行 + 「展开完整内容」**，展开区限高 180px 可滚动、可选中复制（适用于 `select` / `confirm` / `input` / `multiSelect` / `askForm` 与抽屉头部）。首行预览最多 160 字符并以 2 行截断，避免单行巨型标题再次撑爆卡片。
- **内联卡**：位于消息流下方固定槽位（常驻可见，不随消息流滚动），左右与消息流对齐；卡片是 flex 列，`flex: 0 0 auto`（不被同列 transcript 挤压）、`max-height: 55vh`；头部与动作行固定，中间 `.dialogBody` 独立 `overflow-y: auto`（`min-height: 0`）。选项区不再被长标题顶出视口，鼠标在卡片内滚动即可到达选项与输入框。
- **抽屉**：用顶部 1px 强调线 + 阴影表示层级，**不用全屏遮罩**——遮罩会让用户失去对消息流的参照。头部限高可滚（长标题折叠同上），`.drawerBody` 为唯一选项滚动区，底部动作固定。`Esc` 关闭等同于取消（回 `cancelled`），拖拽手柄支持键盘上下调整（`↑↓` 8px / `⇧↑↓` 32px），键盘松开按键或失焦时落盘高度（T244 决策 B）。
- **排版**：标题 12px / 600 / 行高 1.5；展开正文回退 UI 字体（不用等宽，等宽只给代码/pre），行高 1.5、左侧 2px 边线；选项与说明行高 1.45；动作行顶部加分隔线并与 body 固定。
- **面板**：`editor` / diff / 设置 / 历史都进编辑器区；关闭面板**不取消请求**，队列保留，侧边栏显示「有 1 个待处理请求」。
- **队列计数**：卡片或抽屉头部显示「还有 N 个待处理」，状态栏同步。

键盘与可访问性：

| 形态 | 键位 |
| --- | --- |
| 内联卡 | `Tab` 在按钮间移动，`Enter` 主操作，`Esc` 取消 |
| 抽屉 | `↑↓` 选项 / `Enter` 确认 / `Esc` 取消 / `Tab` 进入底部动作 |
| 面板 | `⌘/Ctrl+Enter` 提交，`Esc` 关闭并保留草稿 |

多选（`ask_user_question` 的降级形态）也用内联卡：每行一个 checkbox（选项名 + `—` 后的说明），
下方「自定义答案」输入框，底部「提交 / 取消」；勾选结果拼回 `"1,3"` 交给扩展，
细节见 `rpc-adapter.md §5.9`。键盘：Tab 在选项间移动、Space 勾选、Enter 在输入框里提交、Esc 取消。

- 三种形态都要 `role="dialog"` + `aria-modal="false"`（内联与抽屉不阻塞页面其余部分），`aria-labelledby` 指向标题。
- 出现时用 `aria-live="assertive"` 播报一次，**不抢焦点**（用户可能正在读消息）；仅当用户按下 `Tab` 或点击时才把焦点移入。
- 侧边栏被隐藏时队列保留，重新打开继续渲染队首；不得因视图不可见而丢包（`docs/rpc-adapter.md §11` 铁律 14）。

### 4.7 队列条

- 头部：`插话 N · 后续 M` + 「清空」（某一组为 0 时不显示）；下面是**每一条**排队消息（不折叠成"首条 + 计数"）。
- 顺序固定：先 steering，再 followUp；每行左侧是自己那组的小标签，右侧是原文（单行省略，悬停看全文）。
- 超过 5 行时列表内部滚动（`max-height: 96px`），不挤压消息流。
- 数据只来自 `queue_update`，不做乐观更新；发送键在运行时变停止键（■），键位与两个模式见 §4.1。

### 4.9 输入区（D21）

参考 GitHub Copilot Chat 的单容器结构：

- 外层一个圆角容器，**边框只画在容器上**，文本域自身无边框
- 顶部是上下文 pill 行（选区/图片/@ 引用），中间文本域，底部工具条
- 左上角：`+` 添加文件（打开 VS Code 文件选择器，工作区内插入 `@相对路径`；工作区外保留**绝对路径**——pi 要靠它去读，属于用户亲手选的文件）
- 底部工具条左侧：模型 / thinking 下拉（模型名允许更宽）；右侧：停止 / 发送（发送按钮在容器内右下角）
- 不再有独立的 `@` / `/` 按钮
- 输入框上方依次是：队列条 → 自动批复快捷开关 → 提示文案 → 单容器输入区；
  快捷开关只占一行（高约 20px），窄侧边栏时自动换行而不是横向挤压
- 提示行左侧只显示两态：工作中（spinner）/ 等待输入（静态圆点）；阶段与时长不再展示，右侧仍是键位提示；
  阶段细节不再进入输入区；空闲时显示“等待输入”。
- 提示文案（Enter/⌘Enter、运行中 steer、`waiting-user` 下「等待你回答：…」）放在容器下方一行，不挤进容器；浏览历史时这一行变成
  「历史 2/12 · Esc 退出」，让用户知道当前看的是历史而不是新草稿
- 输入历史（D24）：`↑↓` 浏览**本会话**已发送的用户消息（文本去重、最多 100 条），不落盘；
  历史里的消息只回填文本，原来的 pill（选区/图片）不会跟着回来——需要上下文时重新 `@` 或引用选区
- 空会话时在消息流位置显示 EmptyState（最近会话 + 新建会话），输入区保持同样结构

### 4.10 编辑器快捷入口（Add to / Fix with，D25）

参考 Cline：让用户在**写代码的地方**把上下文送进对话，不用先切侧边栏复制粘贴。

| 入口 | 出现位置 | 行为 |
| --- | --- | --- |
| **Add to Pi Bridge** | 编辑器右键菜单（需要选中，`editorHasSelection`）+ 快速修复子菜单（`Ctrl/Cmd+.`，始终有） | 把 `@<相对路径>` + 代码围栏 + 光标附近的诊断追加到输入框，**不自动发送**；随后聚焦 Pi Bridge 视图 |
| **Fix with Pi Bridge** | 只在快速修复子菜单，且当前范围有诊断时出现（`isPreferred`，排在前面） | 生成“修这段代码里的问题”的请求（围栏 + Problems 列表）并**直接发送**；连接未就绪时退化为追加到输入框并提示 |

规则：

- **路径与“哪些编辑器算编辑器”只有一份口径**（`copilot/workspace-uri.ts` 的 `isFileEditor` / `displayDocumentPath`）：工作区内是相对路径，工作区外是 `[external] <文件名>`，`untitled:` 是 `[untitled] <文件名>`。后两种**不加 `@`**（pi 展不开，只会白跑一轮），但代码块照传。焦点在 Output / webview / git diff 上时两个入口都当“没有编辑器”处理。同样的口径也用在「引用选区」 pill、`#piSelection` 与 `vscode_editor` 上。
- 快速修复的文档选择器从 `FILE_DOCUMENT_SCHEMES` 派生（`file` / `vscode-remote` / `vscode-vfs` / `untitled`）：草稿与远端窗口同样能用（D9）。

- 两个命令都**不携带参数**：VS Code 会把带参数的 CodeAction 命令塞进 CommandsConverter 缓存，
  动作列表销毁后执行会报 “Actual command not found”。处理器自己从激活编辑器重建范围与诊断。
- 选中为空时展开到光标所在行（右键菜单本身要求有选中，快速修复则常有空选中）。
- 围栏长度按片段里最长的反引号串 +1 计算，内含 ``` 也破坏不了格式。
- 诊断只取与范围相交的，格式 `- L<行>:<列> <severity>: <message> (<source>)`，最多 10 条。
- 不改协议：Add 走新的宿主→webview `composer/append`，Fix 复用 `applyPrompt` 的同一条发送路径。
- 追加走 `SidebarViewProvider.appendComposer`：侧边栏未打开或 webview 未 ready 时先缓存，就绪后补发；直接 `post` 会静默丢掉用户那句话。

### 4.11 Copilot Chat 入口（逆向通道：VS Code → pi）

Pi Bridge 也把 pi 的能力暴露给 Copilot Chat（`docs/proposals/vscode-capabilities.md §5`）：

| 入口 | 形态 | 行为 |
| --- | --- | --- |
| `@pi <问题>` | `contributes.chatParticipants` + `chat.createChatParticipant` | 一次性只读 `pi` 进程（`read`/`grep`/`find`/`ls`），正文增量流式写入 Chat；结束附「在 Pi Bridge 中继续」按钮（`piBridge.continueInChat`），把**重组后的请求**（正文 + `@路径` + 围栏选区，单段 ≤ 20k、总预算 32k（含正文））追加到侧边栏输入框、**不自动发送** |
| `#piSelection` | `contributes.languageModelTools` + `lm.registerTool` | 读当前选区（空选中取光标行）+ 范围内诊断 |
| `#piProblems` | 同上 | 读工作区全量诊断（可按严重级/路径过滤、有上限），零条时说明「LSP 可能未就绪」 |
| `#piSubagent` | 同上（`when: config.piBridge.subagentEnabled`） | 只读子代理，与 `pi_subagent` 共用角色与 32k 文本上限 |

规则：

- **只读**：Chat 里没有审批位置（D3/D11），写盘、diff 与 git 撤销只能回侧边栏；
- **harness 边界**：`@pi` 只在 Chat 的 **Session Target = Local** 下出现；默认的 Copilot harness 不支持 `contributes.chatParticipants`（上游已弃用，Local 计划 2027-02 移除）。三个工具是 extension tools，两种 harness 都可用；
- **引用只收工作区内的文件/选区**：工作区外、`untitled:`、不支持的引用形态一律丢弃，并在回答开头用一行说明「已忽略 N 个」；**这只管 `@` 引用**——Add/Fix、`#piSelection` 与「引用选区」会带上 `untitled` 草稿的代码（路径标 `[untitled]`，不带 `@`）。
- **行号与 `#piSelection` 同口径**：选中整行时结束在下一行行首，不多报一行（`selectionEndLine`）；
- 单飞：同一时刻只允许一个 Copilot 发起的只读进程；
- **超时**：`subagentTimeoutMs` 在 Copilot 入口被夹到 300s（`0` 也视为 300s）——Chat 里没有停止入口，否则单飞锁可能被永久占住；侧边栏与 `pi_subagent` 仍保留用户的 `0`；
- 不新增协议、不新增设置（复用 `subagentEnabled`/`subagentTimeoutMs`/`subagentRoles`）；
- 不抛错：工具异常一律折成可读文本；宿主没有 `lm`/`chat` 时静默跳过。

### 4.12 状态信息的落位

每一个可展示的状态（模型、thinking、上下文占用、token、费用、队列、压缩、重试、进程、审批计数、能力探测）的来源、刷新时机与呈现位置，**统一以 `docs/status-surfaces.md` 为准**。组件不得自行调用 RPC 读取状态，只消费 `SessionViewModel`。

### 4.13 系统提示词面板（D31）

视图标题栏新增动作（`navigation@4`，历史/新建/重启/**系统提示词**/设置 共 5 个）`$(file-text)`（命令 `piBridge.showSystemPrompt`）在编辑器区打开**只读**面板，展示当前会话实际生效的系统提示词。

| 项 | 规则 |
| --- | --- |
| 数据源 | RPC `get_messages` 返回的**当前上下文**（pi 已按当前分支与压缩边界重建，含 `role:"system"` 的消息）；不读会话文件、不备份、不写盘 |
| 内容 | 按 pi 的语义 **replay** 所有 system 消息：`content` 按出现顺序追加（多段间 `\n\n`），`sections` 按名字覆盖（`null` 删除，覆盖保留原位置），`toolsAdded`/`toolsRemoved` 按名字增删工具；渲染顺序与 pi 的 `getSystemMessageText` 一致（content 在前，分段按插入序） |
| 动作 | 「复制全文」（replay 后的完整文本）、「复制 JSON」（replay 结果的原始数据）、「刷新」（重新拉 `get_messages`）——全部走宿主↔webview 消息，不引入新协议；复制用面板当前那份数据，不重拉 |
| 降级 | 无会话 / 当前上下文为空 / 没有 system 消息 / 拉取失败 四种文案分开；纯工具补丁（无正文）也归入“没有 system 消息”，不渲染空白正文 |
| 安全 | 面板只读（无编辑、无 Apply）；内容不进消息流、不进会话上下文；单段超 40,000 字符时**只在展示上折叠**并标注，「复制全文」仍是完整文本 |
| 位置契约 | 编辑器区（与历史/设置面板同级），不占侧边栏 400px；不在 webview 的 Tab 顺序内。**新建 / 切会话 / fork / clone / 导入后自动关闭**；重启（同会话）保留面板，但数据是打开或刷新那一刻的快照，需点「刷新」才重拉 |

## 5. 渲染与性能

- 流式文本：`requestAnimationFrame` 合并，最多 16ms 一次；单 block 内容以 `textContent` 增量写入而非重排整棵树。
- 长会话：消息列表虚拟化（`react-window` 或自研窗口），仅渲染可视区 ±20 条。
- 大工具输出：单条 ≤ 200KB，超出截断并在卡片上标注「输出过长，已截断」（不落临时文件，见 `performance.md §3`）。
- Markdown 渲染器**白名单化**（自研 `markdown-parser.ts` + React 元素，不用 `dangerouslySetInnerHTML`）：
  支持标题/段落/列表/引用/分隔线/围栏代码块/**GFM 表格**（表头 + 分隔行对齐 + 单元格行内格式）
  与行内粗体、斜体、删除线、行内代码、http(s) 链接；
  **不解析内联 HTML、不渲染远程图片**。流式期间未闭合围栏按代码块渲染，收尾不跳变。
- 代码高亮按需加载语言，未识别语言降级为纯文本。

## 6. 可访问性与 i18n

- 所有图标按钮 `aria-label` + `title`（悬停显示快捷键）。
- 消息流 `aria-live="off"`（T184：避免流式每帧重读整段）；运行态变化由 `StatusAnnouncer`（带 `aria-live="assertive"` 的隐藏区域）播报，最新一条系统提示由 `NoticeAnnouncer`（`aria-live="polite"`）播报；消息流与控件均有 i18n 无障碍名。
- 焦点顺序：banner → 消息流 → 交互层 → 队列/抽屉 → 输入框；`F6` 在面板间切换（VS Code 惯例）。
- 视图标题栏动作由 VS Code 渲染，不在 webview 的 Tab 顺序内；聊天视图聚焦时提供快捷键：
  `Alt+Ctrl/Cmd+H` 历史、`Alt+Ctrl/Cmd+N` 新建、`Alt+Ctrl/Cmd+Shift+R` 重启、
  `Alt+Ctrl/Cmd+G` 设置。命令面板始终可用（系统提示词面板不占快捷键，避免与命令面板冲突）。
- i18n：`package.nls.json`（en）/ `package.nls.zh-cn.json`（zh-CN）覆盖扩展命令与配置描述；webview 用 `src/webview/i18n/{en,zh-CN}.ts`。新增语言 = 加一个资源文件 + 在 `settings-mapping.md` 的语言枚举里加一项，不改代码逻辑。

### 6.1 可访问性巡检（M5）

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 图标按钮有无障碍名 | ✅ | 附件/发送/停止/详情/关闭等均走 i18n aria-label |
| 消息流播报 | ✅ | 容器 `aria-live="off"`（T184）；运行态由 `StatusAnnouncer` assertive、最新系统提示由 `NoticeAnnouncer` polite 播报 |
| 对话框键盘 | ✅ | Esc/Enter/方向键；input Esc 不冒泡；抽屉选项 Enter 不重复 |
| 补全键盘 | ✅ | ↑↓ / Tab / Enter / Esc |
| 抽屉拖拽键盘 | ✅ | 手柄 ↑↓ 8px、Shift ↑↓ 32px |
| 不用鼠标完成一次对话 | ⏳ | 需在真实 VS Code 走 Tab 顺序并记录 |
| 亮/暗对比度 | ⏳ | 需人工截图检查（主题变量已统一） |

### 6.2 文字可选性与指针样式

两条规则，写在 CSS 里一次、全仓生效（`base.css` + `app.module.css` 末尾「选择与指针」段）。

**可选中（`user-select: text` + `cursor: text`）**：用户会想复制的东西。

| 区域 | 例子 |
| --- | --- |
| 消息正文 | 用户消息、助手 Markdown（标题/列表/引用/链接） |
| 代码与输出 | 围栏代码块、行内代码、工具输出、原始参数、diff 行 |
| 可复制信息 | 错误块、系统提示、提案文件路径、状态抽屉的值（sessionId/pid/tokens）、引导页安装命令（仅 pi 未安装时展示） |
| 对话框正文 | `dialogMessage`、`dialogTitleBody`（长标题展开区）与 `input`/`editor` 的输入框 |

**不可选中（`user-select: none`）**：一选中就显脏、且复制出去没意义的 chrome。

| 区域 | 例子 |
| --- | --- |
| 按钮与选项 | 标题栏动作、发送/停止、Apply/Reject、补全项、抽屉选项、链接型按钮 |
| 标签与计数 | 会话名、chip、pill、时间戳与模型名、工具卡头部与状态、行列计数、上下文占用、状态行、队列条、分隔条标签 |
| 操作区 | 对话框/抽屉标题摘要（标题行）与折叠按钮、代码块头部（语言与复制按钮）、引导页按钮、会话列表行 |

**指针样式**：

| 元素 | 指针 |
| --- | --- |
| 可点（按钮/链接/可展开项/会话行/补全项） | `pointer` |
| 禁用中的按钮 | `not-allowed`（不是 `default`，否则看不出为什么点不动） |
| 可复制文本（上表第一块） | `text` |
| 抽屉手柄 | `ns-resize` |
| 输入框 / 文本域 | `text` |
| 其余空白与容器 | `default`（不用全局 `pointer`，否则整屏看起来都可点） |

> 为什么正文要显式 `user-select: text`：宿主（VS Code webview）或用户主题可能在 `body` 上关掉选择，
> 继承下来就变成"整块文字都选不中"；显式声明不依赖宿主默认值。

### 6.3 通知出口（不再使用自研 toast）

D33：webview 不再维护自研 toast；按是否需要跨出侧边栏可见分三出口：

| 出口 | 放什么 | 生命周期 |
| --- | --- | --- |
| **消息流系统提示（`NoticeRow` / `.systemNotice`）** | `SessionViewModel.addNotice/flash`：一次性确认（切换会话、分叉、撤销成功、设置保存、斜杠命令反馈…）、等待/错误提示（单条失败、图片超限、shell 取消、对话框超时/取消、重启提示） | 按创建锚点（`afterId`）插入消息流时间线随消息滚动；保留最近 20 条；**info/warn 8s 自动过期**（`ttlMs=8000`），**error 常驻**；无关闭按钮 |
| **VS Code 原生通知** | 扩展 `notify`（info/warning/error，同文 10s 去重）、`report` 重要事件（进程崩溃/重启耗尽、协议失步、自动重试最终失败、撤销失败、设置写入失败、`allowUnsafe` 开启）、完成/目标通知（`notifyOnComplete`） | info/warn 用 `setStatusBarMessage` 自动消失（约 6s）；error 用 `showErrorMessage` 常驻；完成/目标通知走原生通知；`report` 同时写 OutputChannel 永久留痕 |
| **OutputChannel（`Pi Bridge` / `Pi Bridge (pi)`）** | 诊断细节：未识别事件、spawn 参数、pi 的 stderr、扩展 UI 的无效请求，以及 `report` 的镜像 | 只记录，不打扰 |

判断顺序：**需要跨出侧边栏/不操作也得注意 → VS Code 原生通知；只是当前对话的反馈 → 消息流系统提示；只是排障素材 → OutputChannel。**

实现：

- `SessionViewModel.addNotice/flash` 只写 `ChatState.notices`（保留最近 20 条）：id 用模块级全局单调计数（webview 不随会话重建，id 必须跨 VM 唯一），info/warn 写入相对 `ttlMs = 8000`，error 不设过期；创建时记录 `afterId`（消息流最后一条消息的 id，无消息则缺省=最前）作为插入锚点（锚点已被裁剪/重置时同样归入流最前）。webview 内部以 `id:ts` 作为提示键（防跨会话 id 复用）。`Transcript` 将可见提示按锚点插到对应消息之后渲染为 `NoticeRow`（`.systemNotice`，warning/error 左侧色边，时间线内随消息滚动；同锚点保持创建顺序）；`App` 的 `NoticeAnnouncer` 只播报新出现的可见提示，过期消失不回退重播旧提示。过期后 webview 用本地时钟按 `ttlMs` 定时隐藏（避免远程工作区宿主/webview 时钟偏移；定时器可能提前触发，会按剩余时间重排），宿主 `getState` 按自己的时钟剪掉过期项。
- `DialogBridge.handleNotify` 只调用宿主的 `notify`（VS Code 原生通知 + 10s 去重）；不再追加 notice。
- 宿主 `notify`：info/warn 用 `window.setStatusBarMessage`（自动消失，不占通知中心）；error 用 `showErrorMessage`（常驻）；`report(level, text)` = OutputChannel + 同策略原生通知，按语义分层：error 用于安全/失败类事件（协议失步/监听器异常、崩溃或重启耗尽、自动重试最终失败、撤销失败、设置/guard 写入失败、`allowUnsafe` 开启）常驻原生错误通知；warn 仅用于提示类事件（如作用域覆盖、设置钳制、非 git 撤销）走状态栏 6s + OutputChannel 留痕。
- `extensionUiNotices` 设置项与 `Toasts` 浮层已删除。

## 7. 空态与边界态

| 场景 | 呈现 |
| --- | --- |
| pi 未安装 | 引导页：检测结果、安装命令（`npm i -g @earendil-works/pi-coding-agent` 或官方方式）、[重新检测]、[打开设置]、[显示日志] |
| 握手失败 | 引导页（pi 没有响应）：展示握手错误详情，提供 [重新检测]、[打开设置]、[显示日志] |
| pi 启动异常 | 引导页（启动失败）：不展示原始错误（详情看输出面板），提供 [重新检测]、[打开设置]、[显示日志] |
| 无工作区 | 引导页（请先打开一个文件夹）：不展示安装命令，提供 [重新检测]、[打开设置]、[显示日志] |
| 未认证 / 无可用模型 | 提示“先在终端运行 `pi auth login`”，提供复制按钮 |
| 新会话空态 | 标题「开始新对话」+ **当前工作目录的最近会话列表**（名称/模型/时间，点击直接打开）+「＋ 新建会话」按钮 + 输入提示；不再只给三条建议 |
| 工作区未信任 | 顶部黄条 + 只读模式说明 + [信任并继续] |
| 会话文件损坏 | 红条 + 提供“新建会话”而不是无限重试 |
| 审批不可用（guard 未加载） | 黄条 + 自动降级为 auto 模式并在卡片上标注“写入未拦截” |
| 待处理对话框 > 3 个 | 队首卡片显示「还有 N 个待处理」，并在状态栏提示，避免用户以为卡住 |

## 8. 与原型图的对应关系

原型是**位置与约束契约**，不是像素级复刻目标（D15）：实现时对齐的是「哪个元素在哪个区域、谁在谁左边、占多宽、什么层级」，不追字体粗细、间距像素或图标细节。若实现与原型在**结构或层级**上不一致，必须先改原型再写代码；若只是视觉微调，按 VS Code 主题变量落地即可。

| 原型 | 覆盖内容 |
| --- | --- |
| `chat-main.*.svg` | 头部 / 消息流 / 工具卡片 / 审批入口 / 队列 / 输入区 / `@`·`/` 补全 |
| `extension-ui.*.svg` | 交互层三形态（内联卡 / 抽屉 / 面板入口）、widget 行、系统提示行、状态 chips |
| `diff-review.*.svg` | 多文件审批 / 并排 diff / 行内评论 / 全部应用与驳回 |
| `history-fork.*.svg` | 会话列表 / fork 树 / 统计 / 导出与压缩 |
| `settings.*.svg` | 三层设置映射 / 审批策略 / 资源与语言 |

图例（编号含义）见 `docs/prototypes/README.md`。
