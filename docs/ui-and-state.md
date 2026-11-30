# UI 与状态

> 视觉真源：`docs/prototypes/*.svg`（由 `generate.py` 生成）。本文件描述结构与行为，像素以原型为准。

## 1. 布局（D2：单一聊天流）

```
┌─ VS Code 侧边栏（默认 400px 宽，可拖拽）──────────────┐
│ ① 头部：会话名 · 模型 · thinking · 上下文占用 · ⚙ ⟳ ＋ │
├──────────────────────────────────────────────────────┤
│ ② 消息流（唯一的滚动容器）                            │
│    · 用户消息（左对齐，带上下文 pill）                │
│    · 助手消息（文本 / 思考折叠 / 代码块）             │
│    · 工具卡片（内联，可展开）                          │
│    · 分隔条（压缩 / 中止 / 重试）                     │
├──────────────────────────────────────────────────────┤
│ ③ 队列条（有排队时出现）                              │
├──────────────────────────────────────────────────────┤
│ ④ 状态行：context 32% · $0.07 · 3.1k tok              │
├──────────────────────────────────────────────────────┤
│ ⑤ 输入区：上下文 pill 行 + 文本域 + 动作行            │
└──────────────────────────────────────────────────────┘
```

**diff 详情、会话历史、设置**不放在侧边栏，而是作为**编辑器区 WebviewPanel** 打开（`piBridge.diff` / `piBridge.history` / `piBridge.settings`）。理由：侧边栏 ≤ 500px，diff 与设置需要宽度；且用户常需要边看代码边审批。

## 2. 组件树

```
<App>
├─ <Header>                 会话名/模型选择/thinking/上下文环/动作图标
├─ <Transcript>             role="log" aria-live="polite"
│   ├─ <UserMessage>        文本 + ContextPill[]
│   ├─ <AssistantMessage>    blocks[]
│   │   ├─ <MarkdownBlock>  代码块带复制/插入/询问
│   │   ├─ <ThinkingBlock>  默认折叠
│   │   └─ <CodeBlock>
│   ├─ <ToolCard>           按 toolName 分派
│   │   ├─ ReadCard / EditCard / WriteCard / BashCard
│   │   ├─ SearchCard (grep/find/ls) / McpCard / UnknownCard
│   ├─ <Divider>            compaction / aborted / retry / branch-summary
│   └─ <ErrorBlock>
├─ <DialogLayer>            FIFO 队首的 extension_ui_request（select/confirm/input）
├─ <WidgetLayer>            setWidget 的纯文本行区（aboveEditor / belowEditor）
├─ <QueueBar>               steer / followUp 队列
├─ <StatusLine>
├─ <Composer>
│   ├─ <ContextPills>       @file / 选区 / 图片 / 目录
│   ├─ <TextArea>           自动增高，最多 8 行
│   ├─ <CompletionPopup>    `@` 文件 | `/` 命令（带 tab 切换）
│   └─ <ActionRow>          模型/thinking/停止/发送
└─ （DialogLayer 在输入区上方，见上）
```

编辑器区面板：

```
<DiffPanel>      文件列表 rail + 并排/统一 diff + 行内讨论 + 审批动作
<HistoryPanel>   会话列表 + fork 树 + 统计 + 导出
<SettingsPanel>  分组设置（三层映射，见 settings-mapping.md）
```

## 3. 状态模型

状态**全部**在 extension host 的 `SessionViewModel` 里，webview 只持有渲染副本。

```ts
interface SessionViewModel {
  identity: { sessionId: string; sessionFile: string; name?: string };
  model: Model | null;
  thinking: { current: Level; available: Level[] };
  run: "idle" | "running" | "waiting-user" | "aborted" | "retry-wait";
  messages: MessageNode[];          // 见 3.1
  queue: { steering: string[]; followUp: string[] };
  stats: { tokens: Stats; cost: number; contextPercent: number | null };
  capabilities: Capabilities;        // rpc-adapter.md §8
  pendingProposals: Map<string, EditProposal>;
  // 扩展 UI（见 rpc-adapter.md §5）：全部存在 extension host，webview 只是渲染层
  dialogs: DialogRequest[];                          // FIFO，只渲染队首
  statusChips: Map<string, string>;                  // setStatus 的 statusKey → 文本
  widgets: Map<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>;
  notices: { message: string; level: "info" | "warn" | "error"; ts: number }[];
}
```

### 3.1 MessageNode

```ts
type MessageNode =
  | { kind: "user"; id; text; images; pills: Pill[]; ts }
  | { kind: "assistant"; id; blocks: Block[]; streaming: boolean; usage?; stopReason? }
  | { kind: "tool"; id; toolCallId; toolName; args; status: "pending"|"running"|"ok"|"error"|"blocked";
      output?; isError?; durationMs?; approval?: "applied"|"rejected"|"auto" }
  | { kind: "divider"; id; variant: "compaction"|"aborted"|"retry"|"branch"; detail? }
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

### 4.1 输入

| 输入 | 行为 |
| --- | --- |
| `Enter` | 发送（`Shift+Enter` 换行）。可在设置里切换为 `⌘/Ctrl+Enter` 发送 |
| 运行时 `Enter` | 默认 `steer`（插入引导）；`⌥Enter` = `follow_up`；下拉可切换默认 |
| `Esc` | 有运行 → `clear_queue` + `abort`，把队列文本回填输入框；无运行 → 收起补全/清空输入 |
| `@` | 打开文件补全（tab 切到「命令」） |
| `/`（行首或空白后） | 打开命令补全 |
| `!`（行首） | 变成 shell 直通（`bash` 命令），UI 显示 `bash` 前缀标签 |
| `⌘/Ctrl+V` | 剪贴板有图片 → 存为附件 pill；否则普通粘贴 |
| `⌥⌘M` / `⌥⌘T` | 循环模型 / 循环 thinking |
| `⌘/Ctrl+Shift+V` 粘贴代码 | 若来自编辑器复制且长度 > 3 行 → 询问“作为代码块引用还是纯文本” |

### 4.2 补全弹层

- 数据：`@` 走本地文件索引（`findFiles`，遵守 `files.exclude`），`/` 走 `get_commands`。
- 展示：`@` 显示图标 + 相对路径 + 命中片段；`/` 显示命令名 + 描述 + 来源标签（`prompt` / `skill` / `extension`）。
- 键盘：`↑↓` 选择，`Tab` 补全，`Enter` 插入，`Esc` 关闭。
- 选中 `/` 命令后：若命令需要参数（如 `/compact <instructions>`），插入 `"/compact "` 并保持输入框焦点；扩展命令直接发送 `prompt{message:"/name args"}`。
- **不发 `@` 的内容，只发路径**（D5）。

### 4.3 上下文 pill

| pill 类型 | 图标 | 生成方式 | 移除 |
| --- | --- | --- | --- |
| 文件引用 | `@` | 补全选择 / 拖拽文件 | 点击 × |
| 选区 | `⧉` | 命令「引用选区」「引用当前文件」/ 右键菜单 | 点击 × |
| 图片 | `🖼` | 粘贴 / 拖拽 | 点击 × |
| 目录 | `▸` | 拖拽文件夹 | 点击 × |

选区 pill 悬停显示 `src/auth.ts:12-28`，点击在编辑器中高亮该范围。发送后 pill 固化为用户消息下方的只读标签。

### 4.4 工具卡片

每种卡片都必须回答三个问题：**做了什么、改了哪、成不成**。

- `edit` / `write`：文件路径 + `+N −M` + 状态徽标（待批准/已应用/已拒绝/自动应用）。展开 → 内联 diff（前 20 行，可“在编辑器中打开”）。
- `bash`：命令（等宽）+ 状态 + 时长 + 输出（8 行折叠）+ `[中止]`（运行中）。
- `read` / `grep` / `find` / `ls`：单行摘要（命中数/行数）+ 可展开输出。
- MCP 工具：`mcp__<server>__<tool>` 折叠原始参数。
- 未知工具：灰色卡片 + 原始 JSON。

### 4.5 审批（diff 视图）

- 侧边栏卡片点“审阅” → 打开 `DiffPanel`（编辑器区），侧边栏卡片进入 `waiting-user`。
- `DiffPanel` 顶部：`N 个文件 · 待批准` + `[全部应用] [全部驳回]`；左 rail 是文件列表（带 `+N −M`）。
- 行内可留评论（“这里为什么用 0 判断？”），点击「回复给 pi」→ 驳回并附带评论作为 reason。
- 键盘：`⌘/Ctrl+Enter` 应用当前文件，`⌘/Ctrl+Backspace` 驳回。
- 审批结束后 `DiffPanel` 不自动关闭，转为“本轮变更”只读视图，直到下一轮。

### 4.6 扩展 UI 对话框（`extension_ui_request`）

完整协议见 `docs/rpc-adapter.md §5`。前端只负责渲染与回传，**队列与超时判定在 extension host**。

| 方法 | 呈现 | 关键交互 |
| --- | --- | --- |
| `select` | 消息流底部的选项卡片（`role="dialog"`） | `↑↓` 选择，`Enter` 确认，`Esc` 取消；选项超过 8 条时内部滚动 |
| `confirm` | 确认条（标题 + 正文 + 主/次按钮） | `Enter` = 主按钮，`Esc` = 取消 |
| `input` | 单行输入行（带 placeholder） | `Enter` 提交，`Esc` 取消；提交空串时给一次「确认留空」提示 |
| `editor` | 编辑器区 WebviewPanel（等宽、prefill） | `⌘/Ctrl+Enter` 提交，`Esc` 取消并保留草稿到关闭 |

规则：

- **同一时刻只显示一个**。第二个请求排在队首之后，UI 上显示「还有 N 个待处理」角标。
- 对话框出现时不抢焦点、不打断正在输入的文本，但会用一次 `aria-live="assertive"` 播报。
- 侧边栏被隐藏时队列保留，重新打开后继续渲染队首；**不能因此丢包**（否则 pi 永久阻塞）。
- 超时前 500ms 显示倒计时条；超时后卡片变为「已超时并自动取消」灰态，1.5s 后收起。
- 对话框卡片与审批卡共用视觉语言（同一容器、同一按钮尺寸），避免出现两套弹窗风格。

### 4.7 队列条

- steering（橙）与 followUp（蓝）分组显示，各显示首条摘要 + `+N`。
- 每条可删除（`clear_queue` 后按文本重发剩余项，或等待 pi 的 `queue_update`）。
- 运行时点发送按钮 → 提示“将插入引导（steer）”。

## 5. 渲染与性能

- 流式文本：`requestAnimationFrame` 合并，最多 16ms 一次；单 block 内容以 `textContent` 增量写入而非重排整棵树。
- 长会话：消息列表虚拟化（`react-window` 或自研窗口），仅渲染可视区 ±20 条。
- 大工具输出：> 200KB 截断为前 500 行，全文落临时文件并提供“打开完整输出”。
- Markdown 渲染器必须**白名单化**：不允许内联 HTML、不允许远程图片（离线环境会挂）。
- 代码高亮按需加载语言，未识别语言降级为纯文本。

## 6. 可访问性与 i18n

- 所有图标按钮 `aria-label` + `title`（悬停显示快捷键）。
- 消息流 `aria-live="polite"`；运行状态变化用 `aria-live="assertive"` 的隐藏区域播报。
- 焦点顺序：头部 → 消息流 → 输入框，`F6` 在面板间切换（VS Code 惯例）。
- i18n：`package.nls.json`（en）/ `package.nls.zh-cn.json`（zh-CN）覆盖扩展命令与配置描述；webview 用 `src/webview/i18n/{en,zh-CN}.ts`。新增语言 = 加一个资源文件 + 在 `settings-mapping.md` 的语言枚举里加一项，不改代码逻辑。

## 7. 空态与边界态

| 场景 | 呈现 |
| --- | --- |
| pi 未安装 | 引导页：检测结果、安装命令（`npm i -g @earendil-works/pi-coding-agent` 或官方方式）、[重新检测]、[打开设置] |
| 未认证 / 无可用模型 | 提示“先在终端运行 `pi auth login`”，提供复制按钮 |
| 新会话空态 | 三条建议 prompt + 「@ 引用文件」「/ 查看命令」提示 |
| 工作区未信任 | 顶部黄条 + 只读模式说明 + [信任并继续] |
| 会话文件损坏 | 红条 + 提供“新建会话”而不是无限重试 |
| 审批不可用（guard 未加载） | 黄条 + 自动降级为 auto 模式并在卡片上标注“写入未拦截” |
| 待处理对话框 > 3 个 | 队首卡片显示「还有 N 个待处理」，并在状态栏提示，避免用户以为卡住 |

## 8. 与原型图的对应关系

| 原型 | 覆盖内容 |
| --- | --- |
| `chat-main.*.svg` | 头部 / 消息流 / 工具卡片 / 审批入口 / 队列 / 输入区 / `@`·`/` 补全 |
| `diff-review.*.svg` | 多文件审批 / 并排 diff / 行内评论 / 全部应用与驳回 |
| `history-fork.*.svg` | 会话列表 / fork 树 / 统计 / 导出与压缩 |
| `settings.*.svg` | 三层设置映射 / 审批策略 / 资源与语言 |

图例（编号含义）见 `docs/prototypes/README.md`。
