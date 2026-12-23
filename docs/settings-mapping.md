# 设置项映射

> 决策 D8：设置分三层。**RPC 协议本身不提供“推送任意配置”的命令**，所以“支持所有设置项”必须诚实地拆成三种生效方式，而不是假装都能在面板里实时生效。另有一类 `C` 不属于这三层：它根本不发给 pi。

| 层 | 生效方式 | 存储 | 例子 |
| --- | --- | --- | --- |
| **L1 运行时** | RPC 命令，立即生效 | `workspaceState`（按会话） | `set_model`、`set_thinking_level`、`set_steering_mode` |
| **L2 启动参数** | 重建 pi 进程时作为 CLI 参数 | `settings.json`（VS Code） | `--model`、`--tools`、`--session-dir`、`--agent-dir` |
| **L3 配置文件** | 只有 pi 自己读，本扩展只读展示 + 跳转 | pi 的 `~/.pi/agent/settings.json` / `.pi/settings.json` | `compaction.reserveTokens`、`retry.maxRetries`、`packages` |
| **C 客户端** | 立即生效，与 pi 无关 | `settings.json`（VS Code） | 审批策略、快捷键、保护路径、语言 |

L2 修改后必须提示「需要重启 pi 进程生效」，并提供「立即重启」按钮；不允许静默重启（会打断正在跑的任务）。
`piBridge.goalEnabled` / `piBridge.subagentEnabled` 属于 L2（它们决定是否注入 `-e` 命令 shim）。

---

## 1. L1 运行时设置（RPC 命令，面板内切换即刻生效）

| 面板项 | 默认 | RPC 命令 | 说明 |
| --- | --- | --- | --- |
| 模型 | 跟随 pi | `set_model {provider, modelId}` | 列表来自 `get_available_models`；空列表时禁用并提示认证 |
| 推理等级 | 跟随 pi | `set_thinking_level {level}` | 选项来自 `get_available_thinking_levels`；`["off"]` 时禁用 |
| Steering 模式 | `one-at-a-time` | `set_steering_mode {mode}` | `all` / `one-at-a-time` |
| Follow-up 模式 | `one-at-a-time` | `set_follow_up_mode {mode}` | 同上 |
| 自动压缩 | `true` | `set_auto_compaction {enabled}` | 与 pi 的 `compaction.enabled` 语义一致；面板切换只影响当前会话，长期默认需写 L3 |
| 自动重试 | `true` | `set_auto_retry {enabled}` | 与 `retry.enabled` 对应；L1 只影响当前会话 |

这 6 项在会话内切换不重启进程。会话切换后从新进程的 `get_state` 重新同步（不保留旧值，避免“面板显示 A、实际 B”）。

> 设置面板里这 6 项标记为 **L1**。其中“模型”与“thinking”在输入区动作行（D20）；
> steering / follow-up 模式在设置面板的「队列模式」组里直接切换，其余 4 项按需在动作行或命令中操作。

---

## 2. L2 启动参数设置（VS Code `settings.json`，改后需重启进程）

### 2.1 运行

| 键 | 类型 / 默认 | 映射 | 说明 |
| --- | --- | --- | --- |
| `piBridge.executablePath` | `string` / `""` | spawn 路径 | 留空 → 依次探测 `PI_BIN` 环境变量、`PATH` 中的 `pi`、`~/.pi/agent/bin/pi`；全部失败显示引导页 |
| `piBridge.extraArgs` | `string[]` / `[]` | 追加到 argv | 逃生舱，例如 `["--no-mcp"]`；面板里标注“高级” |
| `piBridge.agentDir` | `string` / `""` | `--agent-dir` | 隔离 profile 用；空则依次回退 `PI_CODING_AGENT_DIR`、`~/.pi/agent`；`~` 展开到主目录，相对路径按工作区根解析 |
| `piBridge.maxIdleProcesses` | `number` / `2` | supervisor | 后台会话进程上限（LRU） |
| `piBridge.idleTimeoutMs` | `number` / `600000` | supervisor | 空闲进程回收阈值 |
| `piBridge.sessionPersistence` | `boolean` / `true` | `false` → `--no-session` | 关闭后不落盘，面板顶部显示“临时会话” |

### 2.2 模型启动默认值

| 键 | 类型 / 默认 | 映射 |
| --- | --- | --- |
| `piBridge.provider` | `string` / `""` | `--provider`（与 model 同时给才有效） |
| `piBridge.model` | `string` / `""` | `--model`（支持 `provider/id` 与 `:thinking` 后缀） |
| `piBridge.thinkingLevel` | `enum` / `""` | `--thinking`（`off|minimal|low|medium|high|xhigh|max`） |
| `piBridge.enabledModels` | `string[]` / `[]` | `--models`（逗号拼接；空则用 pi 默认） |

### 2.3 工具

| 键 | 类型 / 默认 | 映射 | 说明 |
| --- | --- | --- | --- |
| 工具集（内置，不暴露配置） | 主会话固定追加 `--tools +grep,+find,+ls` | `--tools` | 保留默认 `read/bash/edit/write` 与扩展工具；启用真实搜索工具后 pi 不再注入 “Use bash for file operations” 规则 |

### 2.4 会话存储

| 键 | 类型 / 默认 | 映射 |
| --- | --- | --- |
| `piBridge.sessionDir` | `string` / `""` | `--session-dir`（空则依次用 `PI_CODING_AGENT_SESSION_DIR`、`<agentDir>/settings.json` 的 `sessionDir`，否则 `<agentDir>/sessions`；`agentDir` 自身回退 `PI_CODING_AGENT_DIR` → `~/.pi/agent`，所以默认结果是 `~/.pi/agent/sessions`；相对路径按工作区根解析，历史面板按同一目录扫描） |

---

## 3. C 客户端设置（与 pi 无关，立即生效）

这些项不进 RPC、不进启动参数，改完立刻作用于扩展自己的行为。面板里标记为 **C**。
审批相关的项（`editApproval` / `bashApproval` / `otherApproval` / `protectedGlobs` / `bashDenyPatterns` / `allowUnsafe`）由宿主写入
`<globalStorage>/guard-config.json`，guard 在每次 `tool_call` 重新读取，因此改完**不需要重启 pi**。

**作用域（T135）**：安全与启动类设置（上述六项 + `executablePath` / `extraArgs` / `agentDir` / `sessionDir` / `vscodeToolsEnabled` / `terminalToolEnabled` / `subagentEnabled` / `goalEnabled` / `subagentRoles`）在 `package.json` 里声明 `"scope": "application"`，宿主读取时还用 `WorkspaceConfiguration.inspect` 忽略 workspace / workspaceFolder 覆盖——仓库里的 `.vscode/settings.json` 不能改写审批档、`allowUnsafe`、保护规则、能力开关或可执行文件/附加参数（也不能借此污染共享的 `guard-config.json`）。被 workspace 覆盖时以 global 值或默认值为准。

| 键 | 类型 / 默认 | 说明 |
| --- | --- | --- |
| `piBridge.editApproval` | `"preview" \| "auto" \| "perTool" \| "autoApprove"` / `"preview"` | 写入审批策略；`preview` = guard 阻塞 + diff 审批；`autoApprove` = 保留提案并自动应用；`auto` = 直接写 + 只读 diff + git 撤销；`perTool` = 逐次 confirm 不看 diff |
| `piBridge.bashApproval` | `"deny-dangerous" \| "confirm" \| "auto" \| "autoApprove"` / `"deny-dangerous"` | `deny-dangerous`：危险命令弹审批（运行 / 编辑后运行 / 拒绝，T25）· `confirm`：每条都确认 · `autoApprove`：确认后自动应用 · `auto`：普通命令全放行（不可逆命令与受保护路径写入仍要审批） |
| `piBridge.protectedGlobs` | `string[]` / 见下 | 默认 `[".git/**","**/.git/**","node_modules/**","**/node_modules/**",".env*","**/.env*","**/*.pem","**/*.key","**/.ssh/**"]` |
| `piBridge.bashDenyPatterns` | `string[]` / 见下 | 正则片段，默认 `["\\brm\\s+(?:-\\S+\\s+)*/","sudo\\s","git reset --hard","git clean -fdx","curl[^|]*\\|\\s*sh","chmod -R 777"]`；`deny-dangerous` 下**任意 flag 顺序**（`-rf`/`-rvf`/`-r -f`）且目标是绝对路径的 `rm` 都拦（含 `/tmp/x`），根目录 `rm … /` 在任何策略下都拦（`allowUnsafe` 除外），相对路径（`rm -rf ./dist`）不拦 |
| `piBridge.allowUnsafe` | `boolean` / `false` | 关闭全部拦截与审批（写入路径、危险命令）；开启时 UI 常驻红色告警 |
| `piBridge.showThinking` | `boolean` / `true` | 是否展示思考块（对应 pi 的 `hideThinkingBlock` 的**客户端**等价物，不写 pi 配置） |
| `piBridge.maxSelectionLines` | `number` / `400` | 选区引用行数上限，超出截断并提示 |
| `piBridge.streamingDefault` | `"steer" \| "followUp"` / `"steer"` | 运行中按 Enter 的默认行为 |
| `piBridge.sendKey` | `"enter" \| "mod+enter"` / `"enter"` | 发送快捷键 |
| `piBridge.queueModifier` | `"alt" \| "mod"` / `"alt"` | 运行中「排队后续」的修饰键；`mod` = ⌘（mac）/ Ctrl（Win/Linux）。发送键本身是 `mod+enter` 时强制退回 `alt`，避免冲突 |
| `piBridge.language` | `"auto" \| "zh-CN" \| "en"` / `"auto"` | `auto` 跟随 VS Code 语言 |
| `piBridge.notifyOnComplete` | `"never" \| "unfocused" \| "always"` / `"unfocused"` | 完成通知策略（`/pi-goal` 目标 active 时不发通用完成通知，由目标达成/暂停通知接管：达成 T201，暂停 T202） |
| `piBridge.otherApproval` | `"off" \| "confirm" \| "autoApprove"` / `"off"` | MCP / 未知工具是否进审批链（F03）：`confirm`/`autoApprove` 生成无 diff 的提案；`autoApprove` 保留提案并自动应用；默认 `off` 直接放行 |
| `piBridge.autoOpenDiffPanel` | `boolean` / `true` | 首个待审批提案到达时自动打开 diff 面板 |
| `piBridge.maxPromptImages` | `number` / `4` | 单条消息图片上限 |
| `piBridge.dialogTimeoutMs` | `number` / `0` | 扩展对话框（`select`/`confirm`/`input`/`editor`）的客户端超时；`0` = 等人。请求自带 `timeout` 时以请求为准（见 `rpc-adapter.md §5.3`） |
| `piBridge.extensionUiNotices` | `boolean` / `true` | `notify` 是否在 VS Code 通知之外再弹界面内 toast（关闭后只弹 VS Code 通知；消息流不承载通知，见 `ui-and-state.md §6.3`） |
| `piBridge.extensionUiLayout` | `"auto" \| "inline" \| "drawer"` / `"auto"` | 扩展交互的形态策略；`auto` 按 `docs/rpc-adapter.md §5.2` 的规则自动选择，强制 `inline` 会让长列表变成滚动内联卡 |
| `piBridge.drawerHeight` | `number` / `45` | 抽屉默认高度（百分比 30–80），可拖拽覆盖 |
| `piBridge.goalEnabled` | `boolean` / `false` | **实验性。** 开启后才注入 `/pi-goal` 的命令 shim（`-e`）并在消息流显示目标横幅；关闭时 pi 侧完全看不到这个命令。改完需重启 pi（启动参数） |
| `piBridge.subagentEnabled` | `boolean` / `false` | **实验性。** 开启后才注入 `/pi-agent` 的命令声明并允许宿主跑只读子代理；关闭时命令不存在。改完需重启 pi |
| `piBridge.vscodeToolsEnabled` | `boolean` / `true` | 是否注入 VS Code 能力 shim（`-e dist/pi-bridge-vscode.js`）与每轮摘要。关闭时 pi 侧完全看不到 `vscode_*` 工具。改完需重启 pi（启动参数） |
| `piBridge.terminalToolEnabled` | `boolean` / `false` | **实验性，C5 上线前无效。** 预留给 `vscode_terminal`（可见终端执行、不弹审批、不可逆命令拒绝）。它在 `contributes.configuration` 里已存在（会出现在 VS Code 设置 UI），但 C5 前不进口能力表、也不进设置面板；需同时开启 `vscodeToolsEnabled` |
| `piBridge.subagentTimeoutMs` | `number` / `120000` | 单次子代理（`/pi-agent` 与 `pi_subagent`）超时（毫秒）。**`0` = 不超时**；超时停止子进程并保留已产生的输出。Copilot 入口（`#piSubagent` / `@pi`）会把该值夹到 300s（`0` 也视为 300s），因为 Chat 里没有停止入口 |
| `piBridge.subagentRoles` | `object` / `{}` | 角色覆盖：`{ "<id>": { "title", "instructions", "tools" } }`；`tools` 会被收窄到只读集（`read`/`grep`/`find`/`ls`）。内置 `explore`/`review`/`test` |
| `piBridge.goalMaxRounds` | `number` / `50` | `/pi-goal` 的**兜底轮数**：自目标设置或上次 `resume` 起算，最多续跑多少轮（每轮含一次评审请求）。读取时 `0`/非数回退默认 50，其余钳制到 1–500（T206）。`resume` 会把计数重置为 1（对齐 opencode）。只在创建目标时读取，改设置不影响已在跑的目标；只在 `settings.json` 配置（面板不展示） |

> 审批模式另有更快的入口：输入框上方的快捷条（T26），它与设置页读写同一组 `editApproval` / `bashApproval` / `otherApproval` 枚举，
> 与这里写的是同一份配置。`autoApprove` 只作用于 pi 工具提案；输入框的 `!` 直通命令没有提案，仍会弹确认。
>
> 面板展示：审批（`editApproval`/`bashApproval`/`otherApproval`/`allowUnsafe`/`autoOpenDiffPanel`）、交互（`streamingDefault`/`queueModifier`/`language`/`showThinking`/`maxSelectionLines`/`maxPromptImages`/`dialogTimeoutMs`/`extensionUiNotices`）、启动（`executablePath`/`provider`/`model`/`thinkingLevel`/`enabledModels`/`agentDir`/`sessionPersistence`/`extraArgs`/`subagentTimeoutMs`/`goalEnabled`/`subagentEnabled`/`vscodeToolsEnabled`）与运行态 L1（队列模式/自动压缩/自动重试）。其余设置只在 `settings.json` 中配置：`bashDenyPatterns`、`protectedGlobs`、`sendKey`、`idleTimeoutMs`、`maxIdleProcesses`、`notifyOnComplete`、`extensionUiLayout`、`drawerHeight`、`sessionDir`、`terminalToolEnabled`、`subagentRoles`、`goalMaxRounds`（面板不重复搬一遍）。

> 子代理相关设置有两条读取时机：`/pi-agent` 命令在**每次调用时**读取（`agentTimeoutMs`、`agentRoles` 立即生效）；
> `pi_subagent` 工具的参数在 **spawn pi 时**注入环境变量，改动后需要重启 pi 才生效（`agentEnabled` 本身也必须重启）。

---

## 4. pi `settings.json` 项的暴露策略

pi 的 settings 分三类处理。**下表就是“支持所有设置项”的完整答案**：能映射的映射，不能映射的给出明确理由，避免用户以为扩展漏了。

### 4.1 由本扩展映射（L1 / L2，见上）

`defaultProvider` → `piBridge.provider`、`defaultModel` → `piBridge.model`、`defaultThinkingLevel` → `piBridge.thinkingLevel`、`enabledModels` → `piBridge.enabledModels`、`sessionDir` → `piBridge.sessionDir`、`steeringMode` / `followUpMode` → L1 运行时、`compaction.enabled` → L1 自动压缩开关、`retry.enabled` → L1 自动重试开关、`hideThinkingBlock` → `piBridge.showThinking`（客户端等价）。

### 4.2 只读展示 + 跳转 settings.json（L3）

| pi 设置项 | 为什么不接管 |
| --- | --- |
| `compaction.reserveTokens` / `keepRecentTokens` / `modelOverrides` | 只影响 pi 自动压缩阈值，改动风险高，需要用户理解 token 语义 |
| `branchSummary.*` | 同上 |
| `retry.maxRetries` / `baseDelayMs` / `maxAgentDelayMs` / `retry.provider.*` | 参数化重试策略属于调优，不做 GUI |
| `cacheWarming`、`notices.*` | 主要是费用提示，改由扩展自己的状态行+提示呈现 |
| `transport`、`httpProxy`、`httpIdleTimeoutMs`、`websocketConnectTimeoutMs` | 网络层，且 `httpProxy` 只能在 agent 目录设置 |
| `shellPath`、`shellCommandPrefix` | 影响 pi 侧 shell；覆盖会破坏用户环境预期 |
| `packages` / `extensions` / `skills` / `prompts` / `themes` | 资源发现；面板里**列出当前已加载项**（来自 `get_commands`），并提供「打开 settings.json」 |
| `enableSkillCommands` | 影响 `get_commands` 是否含 `skill:*`；面板只读展示 |
| `modelThinkingLevels`、`thinkingBudgets` | 逐模型微调，属高级配置 |
| `codemode.mode` / `codemode.inlineBudget` | 高级，且与工具声明相关 |
| `sessionShareDestination` | `/share` 是 TUI 命令，RPC 不可用（见 4.3） |
| `defaultProjectTrust` | 安全策略，只能在 agent 目录设置，且应由用户显式决定 |
| `images.autoResize` / `images.blockImages` | 图片处理在 pi 侧；面板只提示“由 pi 处理” |

面板里每一项都带一个 `↗ settings.json` 链接，点击打开**对应的文件与行**（`vscode.window.showTextDocument` + `Selection`）。

### 4.3 明确不适用（RPC/TUI 专属，永远不暴露）

| 设置项 | 原因 |
| --- | --- |
| `theme`、`tuiMode`、`fullscreen*`、`editorPaddingX`、`outputPad`、`autocompleteMaxVisible`、`showHardwareCursor` | 终端渲染专属，RPC 下 pi 不渲染任何东西 |
| `terminal.*`（`showImages`、`imageWidthCells`、`clearOnShrink`、`showTerminalProgress`、`hyperlinks`、`images`、`trueColor`） | 同上 |
| `markdown.*` | 渲染由 webview 负责，pi 的 markdown 设置无意义 |
| `externalEditor`、`doubleEscapeAction`、`treeFilterMode` | 终端编辑器/导航行为，VS Code 有自己的机制 |
| `quietStartup`、`collapseChangelog`、`enableAnalytics`、`warnings.*` | 启动与公告相关，无对应 UI |
| `npmCommand`、`selfUpdateCommand` | pi 自更新相关 |

面板底部固定文案：

> 5 项实时生效（L1） · 7 项客户端即时（C） · 12 项需重启 pi（L2，面板内 12 项；`terminalToolEnabled` 只写 settings.json / VS Code 设置 UI，C5 后进面板） · 3 项只读（L3）。其余 pi 设置项与终端界面相关，在 RPC 模式下不适用。全部原始配置见 `settings.json`。
>
> `terminalToolEnabled` 已在 `package.json` 的 `contributes.configuration` 里（会出现在 VS Code 设置 UI），
> 但 C5 之前能力表里没有 `vscode_terminal`，所以打开它也不会生效——描述里已明写这一点，避免看起来像假开关。

---

## 5. 面板分组（对应 `settings.*.svg`）

| 分组 | 内容 |
| --- | --- |
| 运行 | 可执行文件（含探测结果徽标，L2）、附加参数（L2）、agent 目录（L2）、会话持久化（L2） |
| 模型 | 默认模型（L2）、推理等级（L1）、模型范围（L2） |
| 交互 | 发送快捷键（C）、运行中默认行为（C）、steering / follow-up 模式（L1）、语言（C） |
| 工具与审批 | 自动批复（C：写入 / shell / 其它，默认全关）、写入审批（C）、shell 审批（C）、保护路径（C）、`allowUnsafe` 开关（C，红） |
| 会话与上下文 | 会话目录（L2）、自动压缩（L1）、自动重试（L1）、保留 token（L3 只读） |
| 资源 | 已加载命令数（L3，按 `prompt` / `skill` / `extension` 分组）、enableSkillCommands（L3 只读） |

## 6. 校验与迁移

- 所有 `string[]` 设置允许为空；空值时用默认值并在 hint 里注明。
- `enum` 设置使用 VS Code 的 `enumDescriptions` 提供中文说明（`package.nls.zh-cn.json`）。
- 破坏性设置（`allowUnsafe`）与安全/启动类设置（审批档、保护规则、可执行文件、额外参数、`agentDir`/`sessionDir`）必须 `"scope": "application"`，读取时忽略 workspace 覆盖，且带 `markdownDescription` 警告。
- 设置键一旦发布不得重命名；如需改名保留旧键做弃用映射，并在 `package.json` 的 `deprecationMessage` 中提示。
- L2 值变化时通过 `onDidChangeConfiguration` 监听，**不自动重启**，而是显示状态栏提示「设置已更新，重启 pi 后生效 [立即重启]」。
