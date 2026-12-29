# RPC 适配层

> 权威来源：pi 1.7.0 的 `docs/rpc.md` / `docs/rpc-commands.md` / `docs/json.md` / `docs/rpc-extension-ui.md` / `docs/message-types.md`。
> 本文件只描述**我们怎么用它**，不重复粘贴上游全部字段。字段级差异以上游为准，升级 pi 时对照更新。

## 1. 分层

```
src/extension/rpc/
├─ framing.ts    纯函数：Uint8Array 流 → 记录对象。只按 LF 切分。
├─ records.ts    手写协议类型镜像（每条标注 pi 版本）
├─ client.ts     命令/响应关联、超时、事件分发、扩展 UI 编解码
└─ supervisor.ts 进程 spawn/退出/重启退避/stderr 采集
```

`client.ts` 对上层只暴露两样东西：

1. **有类型的方法**：每个 RPC 命令一个（`client.prompt()`, `client.setModel()`, …）。
2. **事件总线**：`client.on(event => ...)`，事件是 `records.ts` 里的 session event / extension ui request。

上层（`transcript.ts` / `approvals/` / `views/`）**不得**直接 `JSON.parse` 或直接 `stdin.write`。

## 2. 帧解析（`framing.ts`）

```ts
// 正确做法：字节流累积 + 只按 0x0A 切，行尾可选 \r
export function createDecoder(onRecord: (rec: unknown) => void) {
  let buf = "";
  const dec = new TextDecoder("utf-8");
  return {
    push(chunk: Uint8Array) {
      buf += dec.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) !== -1) {
        let line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (!line) continue;
        onRecord(JSON.parse(line)); // 失败 → 交给 §8 的 parse 错误处理
      }
    },
  };
}
```

**禁止**：`readline`（会按 `U+2028`/`U+2029` 拆分，这两个字符是合法 JSON 字符串内容）。

单条记录大小上限 64MB（防 OOM）；超限即判定协议失步并重启进程。

## 3. 命令覆盖表

33 条命令全部有归属。**没有“暂不支持”的空白**——不支持也必须显式禁用并给理由。

### 3.1 对话

| 命令 | 用途 | UI 入口 | 备注 |
| --- | --- | --- | --- |
| `prompt` | 发消息 | 输入框 Enter / 发送按钮 | 运行中必须带 `streamingBehavior`，否则 `success:false` |
| `steer` | 运行中插入修正 | 发送键（Enter 或 ⌘/Ctrl+Enter）默认动作；`streamingDefault=followUp` 时两者互换。发送键此时变停止键 ■ | 不接 extension 命令（那些必须走 `prompt`） |
| `follow_up` | 追加到本轮之后 | 另一个修饰键 + Enter（相反动作） | 同上 |
| `abort` | 中止当前运行 | ■ 停止按钮 / Esc（补全弹层或历史浏览时只关闭，不中止） | 先 `clear_queue` 再 `abort`，把队列文本还给输入框 |
| `clear_queue` | 清空队列 | 队列条「清空」（**不**中止运行） | 返回值要回填输入框 |
| `bash` | 直接跑 shell 并进上下文 | 输入框 `!` 前缀 | 可选 `excludeFromContext`；带 `id` 才能关联流式输出 |
| `abort_bash` | 中止 shell | bash 卡片上的停止按钮 | |

### 3.2 模型与推理

| 命令 | 用途 | UI 入口 |
| --- | --- | --- |
| `get_available_models` | 模型列表 | 模型下拉首次展开（缓存 5 分钟） |
| `set_model` | 精确切换 | 模型下拉选择 |
| `cycle_model` | 循环切换 | 快捷键 `⌥⌘M` |
| `get_available_thinking_levels` | 支持的等级 | thinking 下拉（模型切换后刷新） |
| `set_thinking_level` | 设等级 | thinking 下拉 |
| `cycle_thinking_level` | 循环等级 | 快捷键 `⌥⌘T` |

`xhigh` / `max` 只在模型声明支持时出现；`get_available_thinking_levels` 返回 `["off"]` 时整个控件禁用。

### 3.3 队列模式 / 压缩 / 重试

| 命令 | 用途 | UI 入口 |
| --- | --- | --- |
| `set_steering_mode` | `all` / `one-at-a-time` | 设置面板「交互」 |
| `set_follow_up_mode` | 同上 | 设置面板「交互」 |
| `compact` | 手动压缩 | `/compact` 命令（带可选 instructions）、上下文占用条点击 |
| `set_auto_compaction` | 自动压缩开关 | 设置面板（写入时同步 `settings.json` 的 `compaction.enabled`） |
| `set_auto_retry` | 自动重试开关 | 设置面板 + 重试条上的“不再自动重试” |
| `abort_retry` | 停止重试 | 重试条上的停止按钮 |

### 3.4 状态与统计

| 命令 | 用途 | UI 入口 |
| --- | --- | --- |
| `get_state` | 探活 + 会话身份 + 运行态 | 启动握手、会话切换后、每次 `agent_settled` |
| `get_messages` | **当前上下文**的消息（已按当前分支与压缩边界重建，含 `role:"system"`；形状异常时抛错，不静默返回空数组） | 恢复会话、webview 重建、系统提示词面板（D31：replay 其中的 system 消息） |
| `get_session_stats` | token/费用/上下文 | 底部状态行（节流 2s） |
| `get_last_assistant_text` | 最后一条助手文本 | 「复制回答」按钮 |
| `get_commands` | 可用斜杠命令 | `/` 弹层、启动时缓存（**宿主命令另走 D28 清单**，与这里的 `get_commands` 合并展示） |
| `entry_appended` 之外的 entry 读取见 3.6 | | |

### 3.5 会话

| 命令 | 用途 | UI 入口 | 备注 |
| --- | --- | --- | --- |
| `new_session` | 开新会话 | ＋ 按钮 / `/new` | 正常路径是**重启进程**（D1）；此命令作为进程内新建的降级路径 |
| `switch_session` | 切到已有会话 | 历史列表 | 同上，正常路径是重启 + `--session` |
| `fork` | 从某条用户消息分叉 | fork 树节点按钮 | 进程内完成，成功后重新 `get_state`；失败降级 `--fork` |
| `clone` | 克隆当前分支 | 历史面板 | 同上（等价于在当前叶 fork） |
| `get_fork_messages` | 可 fork 的用户消息 | fork 树构建 | |
| `get_tree` | 完整会话树 | fork 树 | |
| `get_entries` | 增量 entries（`since` 游标） | 长会话按需拉取 | 游标失效（`success:false`）时回退到 `get_messages` |
| `set_session_name` | 重命名 | 标题双击 / `/name` | 成功后等 `session_info_changed` 回填 |
| `export_html` | 导出 | 菜单 + `/export` | 默认输出到 `.pi-bridge/exports/<sessionId>.html` |

### 3.6 命令注入：`-e` 命令 shim（D26）

`get_commands` 的命令只来自三类：扩展注册 / prompt 模板 / skills。Pi Bridge 需要
`/pi-goal`（以及后续 `/pi-agent`）出现在 pi 的 `get_commands` 里，但**不允许**安装扩展、
也不允许写 pi 的安装目录、扩展目录或配置目录。

做法：启动时用**第二个 `-e`** 加载 `dist/pi-bridge-agent.js`：
- 注册 `/pi-goal`、`/pi-agent` 命令（只有声明，状态机在宿主）；
- agent 开启时额外 `registerTool("pi_subagent")`：工具会 spawn 一个**只读**子进程
  （`--tools read,grep,find,ls`、`--no-extensions` 防递归、`--no-session` 不落盘）。
  这是 shim 唯一会执行动作的地方，仍不写 pi 的安装/扩展/配置目录。`-e` 是"每进程加载一次"，不是安装：
进程退出即消失，`~/.pi/agent` 不会发生任何文件变化（探针实测 0 新增/0 变更）。
- **同名工具让位（pi ≥1.8）**：pi 1.8 把“两个扩展注册同名工具”当**致命错误**（直接退出，
  客户端只会看到一直“正在连接”）。所以工具**不在 load 阶段注册**：`session_start` 时才注册，
  且先用 `getAllTools().sourceInfo.path` 判断 `pi_subagent` 是否已由**别的扩展**提供；
  是则跳过（对方工具照常可用）并写一行 stderr。

| 项 | 约定 |
| --- | --- |
| 命令来源 | `get_commands` 返回 `source: "extension"` |
| 执行 | **宿主拦截**：`/pi-goal …` 在发往 pi 之前被 `parseSlashIntent` 截获，走宿主状态机 |
| 其它客户端 | pi TUI / 别的 RPC 客户端执行时只收到一条 `notify`（"请在 Pi Bridge 面板使用"），无副作用 |
| 顺序 | `--mode rpc` → 模型/thinking → 资源目录 → `-e guard` → `-e agent` → 用户额外参数 |
| 缺失降级 | `dist/pi-bridge-agent.js` 不存在时只是命令不进补全；guard 不受影响 |
| 审批超时 | guard 的 `select` 带 `timeout`（与 guard 自身一致）；宿主在超时前 500ms 主动取消，避免 `waiting-user` 卡死 |
| spool 清理 | 激活时清一次：超过 24h 或单会话超过 20MB 的提案删除（performance.md §1.3） |

**评审请求（`/pi-goal` 的完成判定）**：RPC 没有"同会话、不变更历史、禁用工具"的生成接口，
因此用**一次性子进程**代替：

```
pi --print --no-session --no-tools --no-extensions --no-mcp --no-skills \
   --no-context-files --no-prompt-templates [--agent-dir <dir>] [--provider p --model m] <评审提示词>
```

输入是"objective + 证据摘要"（`buildEvidenceDigest`：用户/助手文本 + 工具名/参数/输出，按总预算从最早丢弃），
输出一行 JSON verdict（`done`/`continue`/`blocked`/`paused`）。解析失败重试一次，仍失败按"无法判定"暂停。
代价：每轮多一次带摘要的请求（约 3s）；收益：完成判定不依赖模型自证。

**命令开关**：宿主用环境变量 `PI_BRIDGE_COMMANDS`（如 `goal,agent`）告诉 shim 只注册已启用的实验项；
两个开关都为 false 时根本不注入 `-e`。手工加载（无该变量）时两个都注册。

**`/pi-agent` 子进程**（一次性只读子代理，D27）：

```
pi --mode rpc --no-session --no-extensions --no-mcp --no-skills \
   --no-context-files --no-prompt-templates --tools read,grep,find,ls \
   [--agent-dir <dir>] [--provider p --model m]
# 任务经 stdin: {"id":"pi-agent-prompt","type":"prompt","message":"<prompt>"}
```

- 用 RPC 而不是 `--print`：读取 `tool_execution_start/end`、`message_end`、`agent_settled`，
  生成「执行过程」（工具 + 参数 + 结果 + 中间文字）并**在运行中节流推送**（约 250ms）到卡片；
  只取 `role:"assistant"` 的 `message_end` 作为结论（`toolResult` 的文件内容不算输出）；结束主动关子进程；
- 失败原因：prompt 响应 `success:false`、提前退出（含退出码）、超时、取消，都有明确文案，
  不会只剩一个空输出；
- 单飞：同一时间只有一个；`/pi-agent cancel` 或卡片按钮取消（SIGTERM → 3s → SIGKILL 进程组）；
- 超时：`piBridge.subagentTimeoutMs`（默认 120s，**`0` = 不超时**），超时保留已产生的输出；
- 结果：本地卡片进消息流（`status`/耗时/输出），**不进主会话上下文**；卡片上「发给 pi」才作为用户消息回注。
- **主 agent 工具**：agent 开启时 shim 额外 `registerTool("pi_subagent")`（普通 JSON Schema 参数 `{task, role?}`），
  让模型主动调用同一套只读子代理；输出作为工具结果回到当前轮。配置走 `PI_BRIDGE_SUBAGENT`
  （executable/cwd/agentDir/provider/model/timeoutMs/roles），缺失则不注册工具。
  工具结果的 `details` 里带 `trace`（压缩到 60 步）与 `error`；失败时返回 `isError: true` 的结果而不是抛错，
  这样 details 不会被 pi 丢掉。宿主从 `tool_execution_end.result.details` 取出写进卡片（历史重放也转发），
  因此工具调用同样能展开执行过程、失败原因也能显示；details 超过 64KB 或字段超长会被截断/忽略。
- **角色**：`explore`（默认）/`review`/`test` + `piBridge.subagentRoles` 覆盖；角色只能收窄只读工具集，
  不能引入 bash/edit/write（`clampTools` 强制）。
- **回给模型的文本上限**：32k 字符（超出截断并标注）；`/pi-agent` 的卡片仍保留完整输出（上限 200k）。
- **另一个入口**：Copilot Chat 的 `#piSubagent` 工具与 `@pi` 参与者走同一套只读进程与文本上限
  （`docs/ui-and-state.md §4.11`）；区别只是它们由 VS Code 的 `lm.registerTool` / `chat.createChatParticipant` 调用，不经过 RPC。

**不做**：不写 `settings.json`、不往 prompts 目录放模板、不跑 `pi install`、不注册写盘/命令类工具。
手风琴式的"模板文件"方案已被否决：它会在用户其它 pi 会话里出现，且属于写用户配置。

### 3.7 扩展 UI（反向请求，摘要）

完整协议、字段、串行化与验收清单见 **§5**。这里只列与命令表并列的一行摘要：

| method | 客户端行为 |
| --- | --- |
| `select` | 渲染为 webview 内的选项列表；**优先识别 `pi-bridge:proposal:<id>` 标题 → 走审批视图**，其余渲染通用单选 |
| `confirm` | 渲染确认条（含 title + message），返回 `{ confirmed }` |
| `input` | 渲染单行输入，返回 `{ value }` |
| `editor` | 打开编辑器区文本面板（prefill），返回 `{ value }` |
| `notify` | VS Code 通知（info/warn/error） |
| `setStatus` | 侧边栏头部右侧的临时状态 chip（按 `statusKey` 覆盖） |
| `setWidget` | 输入框上方的 widget 行（`widgetLines` 渲染为纯文本行，`widgetPlacement` 决定上下） |
| `setTitle` | 无视（VS Code 标题由我们控制），但记录日志 |
| `set_editor_text` | 写入输入框（用于“把这段塞进编辑器”） |

`input` 的 `timeout` / `signal` 由 pi 侧实现（RPC 模式下超时自动结算为 `undefined`）；宿主桥依赖这一点给调用加上界，迟到回包会被丢弃。

**所有 dialog 类请求必须回包**，`extension_ui_response` 复用请求的 `id`。

`method === "input"` 且标题以 `pi-bridge:host:` 开头、载荷能解码时，宿主**在入队之前**处理这类请求：

- 不进对话框 FIFO、不占"等待用户"状态、不改 `run` 状态（前台/后台会话一视同仁）；
- 仍然必须回包（成功/错误/超时都是回包），进程退出时随既有取消逻辑处理；
- 载荷解不出来时直接回 `{cancelled:true}` 并记日志，不把巨型 JSON 渲染成输入框。

除此之外的九种方法行为完全不变（FIFO 串行的前提仍然成立）。

## 4. 审批协议（guard 扩展 ↔ 客户端）

### 4.1 交互时序

```
pi                        guard                       extension host              webview
 │  tool_call(edit) ───────►│                              │                        │
 │                          │ 写提案 JSON 到 spool          │                        │
 │                          │ ctx.ui.select(                │                        │
 │                          │   title:"pi-bridge:proposal:<toolCallId>",             │
 │                          │   options:["Apply","Reject","Apply all"])              │
 │                          │ ──extension_ui_request────────►│                        │
 │                          │                              │ 读提案 + 算 diff ──────►│
 │                          │                              │                        │ 用户点 Reject
 │                          │◄──extension_ui_response───────│◄─────intent────────────│
 │                          │ {value:"Reject"}              │                        │
 │                          │ return {block:true,reason:...}│                        │
 │  tool_execution_end ────►│ (isError=true，模型看到拒绝原因)│                       │
```

### 4.2 提案文件

路径：`<globalStorage>/spool/<sessionId>/<toolCallId>.json`（旧版平铺 `<spool>/<toolCallId>.json` 仅作只读兼容、优先尝试但必须严格匹配 `toolCallId`，新写入只用会话目录）

guard 的配置通过环境变量传入（pi 进程继承 env）：`PI_BRIDGE_GUARD_CONFIG_FILE` 指向
`<globalStorage>/guard-config.json`（优先，guard 每次调用重新读取，改策略不需要重启 pi），
`PI_BRIDGE_GUARD_CONFIG` 提供启动时的 JSON 快照作为回退。字段为 `editApproval` / `bashApproval` /
`allowUnsafe` / `protectedGlobs` / `bashDenyPatterns` / `readOnlyTools` / `spoolDir` / `timeoutMs` / `maxBeforeBytes` /
`locale`（拒因文案语言，zh-CN/en）。`readOnlyTools` 由宿主按**当前能力表**派生并随配置下发（当前为
`vscode_diagnostics` / `vscode_editor`）：只读工具在 `otherApproval=confirm` 下也不进审批链——
它们不写盘，进审批只会“多写一份提案 + 等 120s 超时”，与 D30 的只读口径相反。
不用无条件前缀放行：`vscode_terminal`（执行类）以及 `vscode_lsp` rename/format（写类）
必须留在审批/硬拒绝路径上，所以白名单只能显式下发。`vscode_lsp` 的 `path` 与 `WorkspaceEdit.entries()`
在审批前校验必须落在工作区内（含 realpath，T212）；`WorkspaceEdit` 的 create/rename/delete 文件操作不在
`entries()` 中，不在该校验覆盖范围（当前 rename/format 仅返回文本编辑）。
guard 由宿主以 `-e <extensionPath>/dist/pi-guard.js` 显式加载，
不受 `--no-extensions` 影响。guard 在 `timeoutMs`（默认 120s）内没收到回包就 `block`，
reason 为“用户未响应”，避免客户端崩溃时把 pi 挂死。

```jsonc
{
  "version": 1,
  "toolCallId": "call_abc123",
  "toolName": "edit",                  // edit | write | bash
  "cwd": "/Users/x/project/app",
  "createdAt": 1733234401000,
  "files": [
    {
      "path": "src/auth.ts",           // 相对 cwd
      "existed": true,
      "before": "…文件当前内容（≤ 512KB，超出则 before 为 null 且 truncated:true）…",
      "after": "…按 args 计算出的预期内容（write 超限时仍给出完整 after；edit 超限无法计算时为 null）…",
      "edits": 3                        // edit 工具的替换块数量
    }
  ],
  "command": null                     // bash 时为原始命令字符串
}
```

- `before` 由 guard **在工具执行前**读取，因此 diff 是真实基线。
- `after` 由 guard 应用 `edit` 的 `oldText/newText` 替换或 `write` 的 `content` 计算得出；计算失败时置 `null`，客户端降级为“仅展示将要写入的片段”。**超限处理（T139）**：`write` 仍写出降级提案（`before:null`、`after` 为完整待写入内容、`truncated:true`，面板展示新增并提示删除行不可见）；`edit` 超限时无法计算 `after` 也无法校验替换命中，保留 fail-safe `block`。
- spool 文件在会话结束后 24h 清理；`Apply all` 记录到会话级 allowlist（仅对该会话生效）：按 sessionId 隔离，进程内切换会话不共享；切回旧会话时其集合保留（懒存入，上限 32 个会话按最久未使用淘汰）；拿不到 sessionId 时按上下文对象隔离，绝不回落到共享常量。
- **读取侧（T149）**：带 `sessionId` 时只认 `<spool>/<sessionId>/<toolCallId>.json`（非法 sessionId 直接失败，不回退）；无 `sessionId` 时先查平铺路径，再受限扫描会话目录，只接受 `toolCallId` 严格匹配且全池唯一的提案（多个同名返回 null，不张冠李戴）；缺 `toolCallId` 的旧提案不再盲信。

### 4.3 客户端决策映射

| 用户动作 | 回包 | guard 返回 | 结果 |
| --- | --- | --- | --- |
| Apply | `{ value: "Apply" }` | `undefined` | 工具正常执行 |
| Apply all | `{ value: "Apply all" }` | `undefined` + 会话 allowlist | 本会话后续同类工具不再询问 |
| Reject | `{ value: "Reject" }` | `{ block: true, reason: "用户拒绝了写入 src/auth.ts" }` | 模型收到 error tool result，可改写方案 |
| Reject + 行内评论 | `{ value: "Reject: <comment>" }` | `{ block: true, reason: "用户拒绝了写入 src/auth.ts：<comment>" }` | diff 面板的评论随拒绝原因回到模型 |
| 关闭/超时 | `{ cancelled: true }` | `{ block: true, reason: "用户取消了写入" }` | 同上 |
| guard 内部异常 | — | `{ block: true, reason: "pi-bridge-guard: <err>" }` | fail-safe，绝不静默放行 |

### 4.4 拦截分级：写入硬拦，危险命令改为审批（T25）

**写入（`edit` / `write`）仍硬拦**——这类没有“命令”可改，越界就是越界：

- 写入 `cwd` 之外的路径（`..` 逃逸、绝对路径越界）
- `.git/`、`node_modules/`、`.env*`、`**/*.pem`、`**/*.key`、`**/.ssh/**`

**危险 shell 命令不再直接拒绝**：命中后生成提案（带命中规则）并弹审批卡，由用户决定。

| 命中 | 级别 | 选项 | 说明 |
| --- | --- | --- | --- |
| `rm -rf /` 这类不可逆命令（`ALWAYS_DENY_PATTERNS` + `matchDangerousRm` 语义化判定：剥引号、展开 `~`/`$HOME`、按段内 `cd` 后的 cwd 解析；目标是根目录、家目录（含祖先）、当前 cwd 或以 `..` 越出 cwd 的相对路径） | `always` | 仍然运行 / 编辑后运行 / 拒绝 | 选「仍然运行」后**再确认一次**，第二次取消则 block；工作区外普通绝对路径（如 `rm -rf /tmp/x`）仍归 `pattern` 那档；命令替换（`$(echo ~)`）与词内转义命令名（`r\m`）不识别（前导 `\rm` 可识别，已知限制） |
| `bashDenyPatterns`（`sudo`、`git reset --hard`、`git clean -fdx`、`chmod -R 777`、`curl piped into sh` 等） | `pattern` | 运行 / 编辑后运行 / 拒绝 | 一次确认即可 |
| shell 写入受保护路径（`>` / `>>` / `tee` / `sed -i` / `cp` / `mv` / `install` / `perl -pi` / `dd of=` / `truncate` / `rm` / `rmdir` / `unlink` / `shred` 命中 `protectedGlobs`） | `protected` | 运行 / 编辑后运行 / 拒绝 | 读（`cat .env`）不拦；写命令的参数里出现保护路径（含源路径）也会提示。`env -S`/`--split-string` 不展开，属于已知限制 |

- **编辑后运行**：guard 立即 `block` 原调用（模型收到的理由是「用户选择改写命令，原命令未执行」），
  宿主拿修改后的命令**先按同一套策略复检**（仍然危险就再问一次，最多回环 3 次），通过后走 `bash` RPC
  执行——输出进入上下文，并插一张 bash 卡片。没有复检的话，"改一版再跑"就成了绕过策略的后门。
  这样“改一版再跑”不会多一轮模型往返，也不会让修改版悄悄绕过审批。
- 审批卡显示**命中规则**（提案里的 `reason`），用户能看到“为什么被拦”而不是一句“危险”。
- 选项值是稳定的线上字符串（`Run` / `Run anyway` / `Edit & run` / `Reject`），界面负责本地化。
- 回包到卡片标记：`Apply`/`Apply all` → 已应用（写入）；`Run`/`Run anyway` → **已批准**（shell，提案 `files` 为空）；
  `Reject…` → 已拒绝。不能把所有非 `Apply` 的回答都当拒绝（曾因此出现"允许运行却显示已拒绝"）。

边界：

- `bashApproval=auto` 仍然放行普通命令，但受保护路径写入仍会审批，**不可逆命令照样要审批**（`always` 级别不受档位影响）。
- `allowUnsafe=true` 是唯一跳过所有拦截的开关；UI 必须常驻红色告警。
- 相对路径删除（`rm -rf ./dist`）不误伤。
- RPC 的 `bash` 命令**不触发** `tool_call`，所以输入框 `!` 直通由宿主调用同一套 `decideShellCommand`，
  用宿主侧 modal 走同样三选项（仍然运行 / 编辑后运行 / 取消），不可逆命令同样二次确认。
- 任一检查项可通过 `piBridge.protectedGlobs` / `piBridge.bashDenyPatterns` 调整，但**只能放宽不能完全关闭**
  （关闭需显式设置 `piBridge.allowUnsafe = true`）。

### 4.6 MCP / 未知工具进审批链（F03）

`piBridge.otherApproval` 决定 `mcp__*` 与未知工具是否也要经过审批（默认 `off`，行为与之前完全一致）：

| 取值 | 行为 |
| --- | --- |
| `off`（默认） | 直接放行，与历史行为一致；不生成提案、不打扰用户 |
| `confirm` | 生成**没有文件 diff** 的提案（`files: []`），卡片展示工具名 + 参数摘要（`argsPreview`，截断到 400 字符），选项 Apply / Reject；拒绝时模型收到「用户拒绝了 <tool> 的调用」 |

- 与 `otherApproval=autoApprove` 的关系：`confirm`/`autoApprove` 产生的提案没有命中规则（`reason` 为空），所以可以被自动应用；
  **带命中规则的危险命令提案永不自动批复**（§4.5）。
- `allowUnsafe` 仍然优先：它一开，连 `confirm` 也不再询问。
- 会话级「Apply all」对同一工具名生效（与写入类一致）。
- 只读工具永不进审批链：`read`/`grep`/`find`/`ls` 等静态白名单，加上宿主桥按能力表下发的
  `readOnlyTools`（当前 `vscode_diagnostics` / `vscode_editor`，见 §4.2）。它们是只读调用，
  拉进审批只会多写一份提案、把只读动作伪装成危险操作，并在用户不点时超时阻断。

### 4.5 自动批复（D23）

参考 Cline 的 auto-approve，但**不另开一条写盘路径**：guard 照常阻塞、照常落提案，宿主在提案附着后
按策略立即回 `{value:"Apply"}`。效果等价于"用户点了 Apply"，因此 diff、`git` 撤销、卡片审计全部保留。

| 项 | 规则 |
| --- | --- |
| 作用对象 | 只对 `method === "select"` 且带 `proposal` 的请求；普通扩展对话框（`confirm`/`input`/`editor`、无提案的 `select`）**永不**自动批复；**后台会话（非活跃）不自动批复**（用户看不见 diff，提案留在队列） |
| 接受值 | 只认白名单 `Apply`（从请求自己的 options 里取）；取不到就不调策略、不记 `auto` 账，改为等待用户并记日志（T147） |
| 分类 | `edit`/`write` → `write` 档；`bash` → `bash` 档；其它工具名 → `other` 档（`otherApproval=off` 时不产生提案） |
| 配置 | `piBridge.editApproval` / `bashApproval` / `otherApproval` 的 `autoApprove` 档；改完立即生效（每次提案到达重读） |
| 次数上限 | **不设**（用户决策）。要加需先改本节与 `settings-mapping.md §3` |
| 与 `auto` 档的关系 | `editApproval=auto` / `bashApproval=auto` 是"不生成提案、直接放行"的快路径；自动批复只接管"会弹确认"的档位。两者不叠加、不互相降级 |
| 优先级 | `allowUnsafe` 在 guard 里最先执行；**带命中规则的危险命令提案不进自动批复**（它的选项是「运行 / 编辑后运行 / 拒绝」，选项里没有白名单的 `Apply`，因此连策略回调都不会被调用），必须由真人按下；后台会话（非活跃）不自动批复也不弹 diff 面板 |
| 审计 | 自动批复的 toolCall 在账本里标记 `auto`，工具卡片显示「自动应用」；状态抽屉显示当前策略 |

**永不做的事**：自动回 `Reject`、自动回复扩展自定义询问、自动批复 `!` 直通（那条由宿主自己按
`decideShellCommand` 决策，不经过 dialog 队列）。

## 5. 扩展 UI 协议（全量）

pi 的扩展通过 `ctx.ui.*` 请求交互。在 RPC 模式下，这些调用变成 stdout 上的 `extension_ui_request` 记录；阻塞类必须回 `extension_ui_response`。**这是 pi 扩展在 RPC 下唯一的交互通道**——漏一种，依赖它的扩展就永久挂起或静默失效，因此全量实现（决策 D11）。呈现形态见 §5.2 与决策 D13：**不是所有交互都做弹窗**。

### 5.1 记录形态

请求（`type` 为 `extension_ui_request`，带唯一 `id` 与 `method`）：

```json
{"type":"extension_ui_request","id":"uuid-1","method":"select","title":"选择目标环境","options":["dev","staging","prod"],"timeout":10000}
```

响应三选一，`id` 必须原样回传：

```json
{"type":"extension_ui_response","id":"uuid-1","value":"dev"}
{"type":"extension_ui_response","id":"uuid-1","confirmed":true}
{"type":"extension_ui_response","id":"uuid-1","cancelled":true}
```

- `extension_ui_response` 不会产生普通的 `response` 记录，不要等它。
- 请求可能在任何时刻出现（运行中、空闲、`prompt` 尚未 settle 时），客户端必须随时可处理。
- 请求与命令响应共用同一条 stdout 流：解析器按 `type` 分流，不得假设顺序或配对关系。

### 5.2 呈现形态：内联 / 抽屉 / 面板（D13）

侧边栏只有 400px 宽。把一切都做成模态弹窗会挡住消息流、打断阅读，并且和"聊天流是唯一主界面"的决策冲突（D2）。因此按**信息量与打断成本**分三档：

| 形态 | 位置 | 适用 | 打断程度 |
| --- | --- | --- | --- |
| **内联卡（inline）** | 消息流下方固定槽位（常驻可见，不随消息流滚动） | 短确认、单行输入、≤5 个短选项、标题不超长 | 低：不遮挡历史，仍可滚动阅读 |
| **抽屉（drawer）** | 侧边栏底部抽屉，从输入区上方滑出，可拖拽高度（默认 45%，最高 80%） | 选项多 / 带描述 / 长标题 / 需要滚动 / 需要看上下文再决定 | 中：遮住输入区，消息流仍可见上半部分 |
| **编辑器面板（panel）** | 编辑器区 `WebviewPanel` | 多行编辑（`editor`）、diff 审批、设置、历史 | 高：切走焦点，但空间大且可并排 |

形态选择**由客户端决定，不由扩展决定**（扩展只知道自己是 `select`）：

| 条件 | 形态 |
| --- | --- |
| `select` 且 `options.length ≤ 5`、每个选项 < 24 字符、且标题 ≤3 行且 ≤160 字符 | 内联卡 |
| `select` 其余情况（长列表、带描述、长标题、需要滚动） | 抽屉 |
| `confirm` | 内联卡（标题 + 正文；长标题按 D32 折叠，正文限高滚动） |
| `input` | 内联卡（单行，带 placeholder 与字符计数）；标题超长按 D32 折叠；识别为多选降级时升级成 checkbox 表单（§5.9） |
| `editor` | 编辑器面板（多行 + `prefill`） |
| `notify` | VS Code 原生通知（不弹界面内 toast） |
| `setStatus` | 头部状态 chip（不打断） |
| `setWidget` | 输入框上/下方的纯文本行区（不打断） |
| `setTitle` / `set_editor_text` | 不打断，静默生效 |

同一条队列里形态可以混用：内联卡完成后，下一个请求若是长列表就升格为抽屉。**任何时刻只有一个交互处于"等待用户"状态**（§5.4）。

**有界与折叠（D32）**：无论哪种形态，扩展内容都不能把交互挤出视口——内联卡卡片体最高 55vh 且 `.dialogBody` 内部滚动，头部与动作行固定；抽屉头部限高可滚，选项区独立滚动。标题保留原始换行；超过 3 行或 160 字符时折叠为首行 +「展开完整内容」（展开区限高 180px、可滚动、可选中复制）。长标题 `select` 在 `auto` 下升格抽屉；用户强制 `extensionUiLayout=inline` 时仍受内联卡边界约束。

### 5.3 九个方法

| method | 类型 | 关键字段 | 呈现 | 响应 |
| --- | --- | --- | --- | --- |
| `select` | 阻塞 | `title` `options[]` `timeout?` | 内联卡或抽屉：`↑↓` 选择、`Enter` 确认、`Esc` 取消；抽屉底部固定 [取消] 与选项计数 | `{value}` / `{cancelled:true}` |
| `confirm` | 阻塞 | `title` `message` `timeout?` | 内联卡：标题 + 正文 + 主/次按钮；`Enter` = 主按钮 | `{confirmed}` / `{cancelled:true}` |
| `input` | 阻塞 | `title` `placeholder` `timeout?` `signal?` | 内联卡：单行输入，`Enter` 提交；提交空串时给一次"确认留空" | `{value}` / `{cancelled:true}` |
| `editor` | 阻塞 | `title` `prefill` | 编辑器面板：等宽、`⌘/Ctrl+Enter` 提交，关闭保留草稿 | `{value}` / `{cancelled:true}` |
| `notify` | 单向 | `message` `notifyType` | VS Code 原生通知：info/warning 用状态栏消息自动消失（6s），error 原生错误通知常驻；同文 10s 去重；不写消息流（§6.3） | 不回 |
| `setStatus` | 单向 | `statusKey` `statusText?` | 头部状态 chip，按 `statusKey` 覆盖；`statusText` 缺失即清除 | 不回 |
| `setWidget` | 单向 | `widgetKey` `widgetLines?` `widgetPlacement` | 输入框上/下的纯文本行区，多 key 纵向排列 | 不回 |
| `setTitle` | 单向 | `title` | 不劫持窗口标题；写 OutputChannel，作为侧边栏 tooltip 附加信息 | 不回 |
| `set_editor_text` | 单向 | `text` | 覆盖输入框；用户正在输入时先确认，覆盖后显示「来自扩展」标记 | 不回 |

`notifyType` 缺省 `info`；`widgetPlacement` 缺省 `aboveEditor`，另一个取值 `belowEditor`。RPC 下 `setWidget` 只接受字符串数组，组件工厂被忽略——不要指望收到组件。

### 5.4 串行化、超时与取消

交互**按到达顺序 FIFO 串行**：同一时刻只有一个"等待用户"。并行会让用户回答 A 时 B 已超时，pi 侧状态错乱。

**唯一的例外**是宿主桥（D30）的 `pi-bridge:host:` 调用，见 §5.4.1。

### 5.4.1 例外：宿主桥预分流（D30）

`method === "input"` 且标题以 `pi-bridge:host:` 开头、载荷能解码时，宿主**在入队之前**处理：

- 不进对话框 FIFO、不占"等待用户"状态、不改 `run` 状态（前台/后台会话一视同仁）；
- 仍然必须回包（成功 / 错误 / 超时都是回包），进程退出时随既有取消逻辑处理；
- 载荷解不出来时直接回 `{cancelled:true}` 并记日志，不把巨型 JSON 渲染成输入框。
- `-e` shim 的工具**不在 load 阶段注册**（pi 加载阶段的同名工具冲突是致命错），改到 `session_start`；
  注册前先让位同名工具（§3.6），否则用户自己装的同名扩展会让 pi 启动即退出。

预算与上限（数字是契约，改它们要同步 `src/shared/host-call.ts` 与本表）：

| 项目 | 值 | 超了怎么办 | 常量 / 文件 |
| --- | --- | --- | --- |
| 单次结果文本 | ≤ 64,000 字符 | 截断 + 末尾标注省略了多少字，并提示模型窄化请求 | `MAX_HOST_CALL_RESULT_CHARS`（`shared/host-call.ts`） |
| 单次超时 | 默认 10s，请求可上调，夹到 30s | 回 `timed out after …; fall back to reading files` | `HOST_CALL_TIMEOUT_MS` / `resolveHostCallTimeout`（`shared/host-call.ts`） |
| shim 侧看门狗 | 预算 + 2s | 直接结算为“宿主未回答” | `callHost`（`pi-bridge-vscode/extension.ts`） |
| 每轮摘要预算 | 1.2s | fail-open：不注入摘要，原样发送用户消息 | `SUMMARY_TIMEOUT_MS`（`pi-bridge-vscode/extension.ts`） |
| 诊断条数 | 默认 50、最多 200 | 截断并标注 | `core/copilot.ts` |
| 摘要脏文件 | 只列 5 个 | 只报数量（`+N more`） | `SUMMARY_DIRTY_LIMIT`（`vscode-bridge/capabilities.ts`） |

除此之外的九种方法行为完全不变，§5.4 的 FIFO 前提仍然成立。

待决队列存在 extension host（`SessionViewModel.dialogs`），webview 只是渲染层。侧边栏隐藏、重建、切换会话都不能丢包——重建后重新渲染队首。队列长度 > 1 时，卡片/抽屉头部显示「还有 N 个待处理」，状态栏同步提示。

**请求到达不在消息流里留痕**：待决状态只由三处表达——卡片/抽屉本体、头部「还有 N 个」、视图标题栏 badge（`status-surfaces.md` #20/#21）。每来一个请求就往流里写一行"收到扩展请求"会让长会话里堆满无信息量的行，且回包后也无法回收。

| 场景 | 行为 |
| --- | --- |
| 请求带 `timeout` | 以它为准；客户端在 `timeout - 500ms` 主动回 `{cancelled:true}`，UI 标注「已超时并自动取消」 |
| 请求不带 `timeout` | 使用 `piBridge.dialogTimeoutMs`（默认 `0` = 不超时，等人）；后台会话的写盘提案强制 120s 兜底 |
| 用户取消 / `Esc` | 立即回 `{cancelled:true}` |
| 运行被 abort / pi 进程异常退出 | 存在待决请求时：清空队列，全部回 `{cancelled:true}`，并追加一条系统提示「请求已取消」（D33 `NoticeRow`） |
| 手动重启 / 关闭 / teardown | 清空队列并全部回 `{cancelled:true}`，不额外写消息流提示 |
| webview 不可见 | **不回包**，保留队列，等视图恢复后让用户回答；超过 `dialogTimeoutMs` 才按上一条处理 |

### 5.5 特殊路由：写盘审批

`title` 以 `pi-bridge:proposal:` 开头时，不走通用 `select`，转给审批流程（§4）：RPC 的 `select` 没有结构化载荷，只能靠 `title` 传 `toolCallId`。其余 `title` 一律作为用户可见文案原样展示，不改写。

### 5.6 上报给 pi 的结果语义

| 用户动作 | 回包 | 扩展侧拿到 |
| --- | --- | --- |
| 选中某项 | `{value:"<选项原文>"}` | 该字符串 |
| 确认 | `{confirmed:true}` | `true` |
| 否认 | `{confirmed:false}` | `false` |
| 输入并提交 | `{value:"<文本>"}` | 该字符串 |
| 取消 / 超时 / 进程退出 | `{cancelled:true}` | `undefined`（confirm 为 `false`） |

**不得**用空字符串代替 `cancelled`，也不得用 `confirmed:false` 表示「取消」——扩展会把它当成用户明确否认。

### 5.7 pi 在 RPC 模式下自己声明为不可用的能力

以下 `ExtensionUIContext` 方法在 RPC 模式下由 pi 侧降级，**不会产生请求**，客户端无需实现；用到它们的扩展在 RPC 下功能会残缺，这是 pi 的限制，不是我们的 bug。

`custom()` 返回 `undefined`；`onTerminalInput()` 返回空订阅；`setWorkingMessage()`、`setWorkingVisible()`、`setWorkingIndicator()`、`setHiddenThinkingLabel()`、`setFooter()`、`setHeader()`、`addAutocompleteProvider()`、`setEditorComponent()`、`setToolsExpanded()` 均为 no-op；`getEditorText()` 返回 `""`；`getToolsExpanded()` 返回 `false`；`getAllThemes()` 返回 `[]`；`getTheme()` 返回 `undefined`；`setTheme()` 返回失败。`ctx.mode === "rpc"` 且 `ctx.hasUI === true`。

不要为这些能力留空壳控件，也不要提示「即将支持」。

### 5.8 验收清单（M2 必须逐条通过）

用 pi 官方示例扩展（`examples/extensions/rpc-demo.ts` 与 `examples/rpc-extension-ui.ts`）逐项触发：

- [ ] 3 个短选项的 `select` → 走内联卡，选中返回原文，`Esc` 返回 `undefined`
- [ ] 8 个带描述的 `select` → 自动升格为抽屉，可滚动，底部固定动作
- [ ] `confirm` 是/否 → 扩展分别收到 `true` / `false`
- [ ] `input` 提交与取消分别返回文本 / `undefined`；空串提交有二次确认
- [ ] `editor` 的 `prefill` 正确预填，编辑后全文回传
- [ ] 两个请求连续到达 → 形态各自正确、不重叠，第二个在第一个结束后出现
- [ ] 侧边栏隐藏期间到达的请求，重新打开后仍可回答，pi 未因超时退出
- [ ] 带 `timeout` 的请求超时后 UI 无残留，扩展收到 `undefined`
- [ ] kill pi 进程 → 所有 pending 变「已取消」，UI 可新建会话
- [ ] `notify` 同文去重；`warning` / `error` 样式不同
- [ ] 两个 `statusKey` 并存互不覆盖，清除单个不影响其他
- [ ] 两个 `widgetKey` 纵向叠加，`belowEditor` 落在输入框下方，清除后布局回收
- [ ] `set_editor_text` 在用户已输入时先确认，确认后覆盖并标记来源
- [ ] 抽屉高度可拖拽，折叠后消息流恢复全高，滚动位置不跳

---
## 5.9 客户端形态升级：多选选项表 → checkbox 表单

pi 的 RPC 没有多选方法：`select` 只回一个字符串，`input` 是自由文本。`ask_user_question` 这类扩展
因此在 RPC 下把多选题降级成一段 `input`：

```json
{
  "type": "extension_ui_request",
  "id": "uuid-9",
  "method": "input",
  "title": "[Scope] 哪些平台需要发布？\n\n1. macOS — 桌面端\n2. Windows — 桌面端\n3. Linux — 服务器\n\n<操作说明>",
  "placeholder": "1,3; custom answer"
}
```

让用户手打 `1,3` 体验很差，所以客户端在**识别到这一固定形态**时渲染 checkbox 表单：

| 识别条件（全部满足才升级） | 说明 |
| --- | --- |
| `method === "input"` | 只处理自由文本请求 |
| `placeholder` 完全等于 `1,3; custom answer` | 扩展写死的常量，不随语言变化，是主要锚点 |
| 标题里存在**编号从 1 连续递增**且不少于两行的选项段 | 允许选项之间夹空行；跳号视为正文，不升级 |

| 降级后的行为 | 规则 |
| --- | --- |
| 渲染 | 每行一个 checkbox（label + `—` 后的说明），下方一个「自定义答案」输入框，底部「提交 / 取消」 |
| 回包 | 仍走 `extension_ui_response` 的 `value`：勾选序号升序拼接，例如 `"1,3"`；同时填了自定义答案则 `"1,3; 补充"`；只填自定义答案则原样返回；都没给则空串（扩展视为有意的空提交） |
| 扩展侧 | **零改动**：它拿到的仍是自己解析得出的字符串 |
| 取消 | `{cancelled: true}`，扩展按"用户取消整个问卷"处理 |
| 不升级时 | 原样渲染普通输入框；`confirm` / `editor` 不受影响 |

> 这是**客户端侧**的渲染升级，不是协议扩展：线上永远只有 `select` / `input`。新增类似降级（例如带描述的
> 单选）沿用同一思路——先能识别，再只改渲染，回包格式不动。回归见 `test/multi-select.test.ts`。


## 5.10 问卷（`ask_questions`）

Pi 没有多问题表单的 RPC 方法。Pi Bridge 以 `-e dist/pi-bridge-ask.js` 加载自己的问卷扩展，
注册 `ask_questions` 工具；扩展调用一次 `ctx.ui.input`，把问题列表编码成
`pi-bridge:ask:<JSON>` 标题。

> 注册时机同 §3.6：**不在 load 阶段注册**（pi 加载阶段的同名工具冲突是致命错），
> 改到 `session_start` 并先让位同名工具；guideline 也只在确认工具已在工具表后才追加。

- 客户端 `decodeAskForm` 识别前缀，升级成内部的 `askForm` 卡片（1–4 题、单/多选、可选自由输入）；
- 1–2 题单页展示；3 题以上切换成「上一题 / 下一题 / 确认答案」向导，保留已填答案；
- 提交回包仍是 `{ value }`，内容是答案 JSON（`{ [id]: string | string[] }`）；
- 扩展把答案 JSON 作为工具结果返回给模型；
- 工具描述与 `before_agent_start` 的 `promptGuidelines` 都要求模型**优先**使用
  `ask_questions`，而不是 TUI 的 `ask_user_question` 或纯文本提问。
- 同一个 shim 还注入文件工具纪律：读取/修改文件内容只用 `read`/`edit`/`write`，
  不用 bash 的 `cat`/`sed`/`rg`/heredoc/重定向；配合主会话 `--tools +grep,+find,+ls`，
  避免 pi 生成 “Use bash for file operations” 规则。

编码与校验在 `src/shared/ask-form.ts`，UI 在 `DialogLayer` 的 `AskForm`。

## 6. 运行状态机

```
        ┌──────── idle ────────┐
        │  preprompt           │  (用户正在输入，无运行)
abort   │                      │ prompt(disposition=started)
clear   ▼                      ▼
    ┌──────── aborted      running ◄──── retry_wait ◄── auto_retry_start
    │            ▲              │  ▲            │
    │            │              │  │            │ auto_retry_end(success=false)
    │  agent_settled(aborted)   │  │            └──────────────────────┐
    │            │         compaction(threshold|manual|overflow)      │
    │            │              ▼                                     │
    └────────► idle ◄──── compactions ──────────────────────────────┘
                              ▲
                              │ agent_settled(aborted=false)
                              ▼
                           stopped
```

UI 必须区分的四个状态：`running`（可中止）、`waiting-user`（审批/对话框阻塞中）、`idle`、`aborted`（一轮已结束但还没发新消息）。`queued` 是队列数据（`queue` 非空），不是 `run` 态。**`waiting-user` 不能显示成“运行中”**，否则用户不知道 pi 在等自己。“忙/不忙”只看 `running`/`waiting-user`（`blocksIdleCommand`）。

## 7. 事件 → UI 映射

| 事件 | UI 反应 |
| --- | --- |
| `agent_start` | 状态栏 “运行中”，启动耗时计时 |
| `turn_start` / `turn_end` | turn 分隔；`turn_end` 后渲染该轮的工具结果汇总 |
| `message_start` | 新建消息块（assistant 的 `stopReason:"pending"` 标记为流式） |
| `message_update` (`text_delta`/`thinking_delta`/`toolcall_delta`) | 按 `contentIndex` 追加；thinking 折叠但可展开；toolcall 参数先显示“准备中…” |
| `message_update` (`text_end`/`thinking_end`/`toolcall_end`) | **权威覆盖**该 block 内容 |
| `message_end` | 用 `message` 整条替换流式占位；落定 usage/cost |
| `tool_execution_start` | 创建工具卡片（pending），显示 `args` 摘要 |
| `tool_execution_update` | 卡片内追加 `partialResult`（bash 之外的工具少见） |
| `tool_execution_end` | 卡片终态（`isError` 红色 + `durationMs`） |
| `bash_execution_update` | 直接追加到对应 bash 卡片的输出区（按 `id` 关联） |
| `queue_update` | 渲染队列条（先 steering 再 followUp，逐条一条一行） |
| `thinking_level_changed` | 静默同步头部控件 |
| `session_info_changed` | 更新标题 |
| `compaction_start` | 显示“正在压缩…（reason）” |
| `compaction_end` | 成功 → 折叠分隔条 `tokensBefore → estimatedTokensAfter`；失败 → 红条 + `errorMessage` |
| `auto_retry_start` / `auto_retry_end` | 重试条：第 N/M 次，倒计时，[停止重试] |
| `summarization_retry_*` | 归入压缩条的子状态 |
| `entry_appended` | 若 `entry` 类型可渲染则插入（扩展自定义 entry） |
| `extension_error` | 黄条：`<extensionPath> 在 <event> 出错: <error>` |
| `extension_ui_request` | 见 §5（全量协议）与 §3.7（摘要） |

未知 `type` → 渲染“未知记录”折叠卡片（含原始 JSON），**不抛错**。

## 8. 错误分类与处理

| 类别 | 识别方式 | UI | 恢复 |
| --- | --- | --- | --- |
| 命令被拒绝 | `response.success === false` + `error` | 内联红条（附命令名） | 按命令给建议（如 model 不存在 → 打开模型选择） |
| 解析失败 | `type=response, command="parse"`（无 `id`） | 红条“协议解析失败” | 记录原始行到 OutputChannel，连续 3 次重启进程 |
| 传输失败 | stdin 写入错误 / 进程退出 | 红条 + 重启按钮 | supervisor 退避重启 |
| 命令超时 | 本地计时器（默认 30s，`prompt` 除外） | 红条“命令超时” | 使命令失败；**不自动重发**（除幂等读命令） |
| 运行中失败 | `message_end` 的 `stopReason:"error"` + `errorMessage` | 消息块内错误样式 | 显示 pi 的原始错误文本 |
| 中止 | `agent_settled.aborted` | 消息块标记“已中止” | — |
| 扩展错误 | `extension_error` | 黄条 | 不阻断 |
| pi 缺失/版本不符 | spawn ENOENT / 握手超时 | 引导页 | 提供安装命令与重试 |
| 启动阶段异常 | 配置/guard 写入/探测抛错（握手前） | 引导页（启动失败） | 完整错误进输出通道，页面不展示原始堆栈；可重试 |

**超时表**：读命令 10s；写命令（`set_*`、`compact`、`fork`…）30s；`prompt` 不设超时（由事件流判断）；`abort` 60s（pi 会等空闲）。

## 9. 能力探测

启动时并发拉 `get_state`、`get_available_models`、`get_available_thinking_levels`、`get_commands`。任一失败即标记对应能力缺失：

```ts
interface Capabilities {
  models: Model[];              // 空数组 → 模型下拉禁用，提示先 `pi auth login`
  thinkingLevels: Level[];      // ["off"] → thinking 控件禁用
  commands: SlashCommand[];     // 空 → `/` 只提示“无可用命令”
  supportsGuard: boolean;       // guard 是否成功加载（通过一次 no-op confirm 探测或握手记录）
}
```

**原则：能力缺失禁用 UI，不弹错误。** 用户不该为“你的模型不支持 thinking”这类事实看红条。

## 10. 测试策略

| 目标 | 方式 |
| --- | --- |
| `framing.ts` | 单测：跨 chunk 切分、`\r\n`、空行、`U+2028` 不拆分、超大行保护 |
| `client.ts` | 单测：用假 stdin/stdout（内存流）验证 id 关联、并发、超时、`success:false` 映射、dialog 回包 |
| `transcript.ts` | 单测：录制 `*.jsonl` fixture（真实 pi 输出）→ 断言 VM 快照 |
| guard 扩展 | 单测：直接调用 handler，桩 `ctx.ui`，覆盖 block/allow/异常/fail-safe |
| 端到端 | M3 起用 `@vscode/test-electron` + 假 pi（Node 脚本回放 fixture） |

**所有 fixture 都放 `test/fixtures/rpc/*.jsonl`，并在文件名里标注 pi 版本**（如 `pi-1.7.0-stream-text.jsonl`）。

## 11. 协议铁律（必读）

这些规则来自 pi 官方 RPC 文档里明确写出的坑，以及我们在设计阶段踩过的判断错误。**违反任何一条都算 bug，不是风格问题。** 违反时先改本节，再改代码。

1. **只按 `\n` 切分记录。** 禁止 `readline`、`str.splitlines()` 或任何"智能"行分割——`U+2028` / `U+2029` 是合法 JSON 字符串内容，会被错误拆帧。
2. **必须持续读取 stdout。** 读取端停止消费会把 pi 阻塞到死。解析要放进有背压的流式管线，不要"先 collect 再解析"。
3. **写 stdin 要处理背压**（`write()` 返回 false 时等 `drain`）。永远以一次 `JSON.stringify(obj) + "\n"` 写出整条记录。
4. **每条命令都要带唯一 `id`**（`req-<单调递增>`），按 `id` 关联 `response`，不依赖顺序。会话事件一般**没有** `id`。
5. **`prompt` 成功 ≠ 完成。** 只看 `data.disposition`（`started` / `queued` / `handled`）；`handled` 时不等待 `agent_settled`。
6. **判断"空闲"用 `agent_settled`，不要用 `agent_end`。** 之后仍可能有重试、溢出恢复、压缩、steering、follow-up。
7. **先订阅事件再发 prompt**，否则会漏掉极快的完成。
8. **流式重建**：`message_update.assistantMessageEvent` 只带 delta。按 `contentIndex` 累积；收到 `text_end` / `thinking_end` / `toolcall_end` 用权威内容覆盖，收到 `message_end.message` 整条替换。
9. **所有阻塞式扩展交互都必须回包**（`select` / `confirm` / `input` / `editor`），`id` 原样回传；单向方法（`notify` / `setStatus` / `setWidget` / `setTitle` / `set_editor_text`）不回。多个请求按 FIFO 串行，不得并行（§5.4）。
10. **不要解析 stderr 当协议**。stderr 只做诊断展示（限长、可折叠）。
11. **RPC 拒绝 `@file` 命令行参数**。文件引用只能出现在 `prompt.message` 文本里，或由 pi 的 `read` 工具读取。
12. **关停顺序**：`stdin.end()` → 等退出（5s）→ `SIGTERM` → 等 2s → `SIGKILL`。不要一上来就 kill。
13. **stdout 是协议专用**。我们不向 pi 的 stdout 写任何东西；宿主侧日志一律走 OutputChannel。
14. **交互队列与运行状态不能只活在 webview 里。** 侧边栏可能隐藏/重建，队列与 VM 必须存在 extension host；webview 重新挂载后重放（否则 pi 永久阻塞）。
15. **状态数字只有一处权威计算**（见 `docs/status-surfaces.md`）。组件不得自行调用 RPC 读取状态。
