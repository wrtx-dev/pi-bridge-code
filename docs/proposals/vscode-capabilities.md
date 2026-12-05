# VS Code 能力接入评估（附 Copilot Chat 集成落地）

> 范围：pi 还缺哪些"只有 VS Code 知道"的能力，应该以什么形态接进来。
> 基线：VS Code API `^1.95`（`package.json` 的 `engines.vscode`）、pi 1.7.0、pi-bridge 0.0.16。
> 状态：§1–§4 是评估结论；§5 是本批次的落地设计（`feature/copilot-integration`，T106–T109）。
> **契约已并入**（R1）：`AGENTS.md §3.1` 目标、§3.2 非目标、D27（四个只读入口）与
> D30（宿主能力外露）均已写入；并入明细保留在 §5.6（全部 ✅），作为下一轮回归对照。

---

## 1. 评估口径

一个 VS Code 能力值得接，必须同时满足：

| 条件 | 说明 |
| --- | --- |
| **磁盘上拿不到** | 否则 pi 的 `read` / `grep` / `find` / `bash` 已经覆盖，接了只会多一份会漂移的真相（D16） |
| **能变成"工具"或"上下文"给模型** | 只给人类看的属于 UI 打磨，不在本文范围内 |
| **失败可降级** | LSP 未就绪 / 无 shell integration / 远端受限时，必须明说"拿不到"，不能返回空数组冒充"没问题" |
| **在 R9 预算内** | 每次往返算一次 RPC；payload 与并发都要设上限 |

由此归纳出**只有三类**值得新开通道：

1. **语义层**（LSP）：定义/引用/符号/诊断/重命名/格式化。
2. **编辑器与窗口状态**：焦点文件、选区、可见编辑器、**脏缓冲区**（未保存内容）。
3. **宿主执行环境**：集成终端（含 shell integration）、任务、调试会话、工作区信任。

明确排除：文件列举、搜索、git、shell、http、本地读写——pi 自己的工具已经够用。

---

## 2. 已接入基线

| 能力 | VS Code API | 现状入口 |
| --- | --- | --- |
| 选区 / 光标行 + 相交诊断 | `window.activeTextEditor`、`languages.getDiagnostics(uri)` | 仅 `src/extension/editor-actions.ts` 的 Add / Fix（≤10 条、一次性发送） |
| 快速修复菜单 | `languages.registerCodeActionsProvider` | D25 / T33 |
| 剪贴板**写** | `env.clipboard.writeText` | `/copy` |
| 通知 / 状态栏 / 输出通道 | `window.show*Message`、`createStatusBarItem`、`createOutputChannel` | 状态面与错误出口 |
| 编辑器区面板 | `window.createWebviewPanel` | diff / 历史 / 设置 / 会话 |
| 工作区文件事件 | `workspace.onDidCreate/Rename/DeleteFiles` | 文件索引 |
| 远程与信任 | `env.remoteName`、`workspace.isTrusted` | D9 / 状态抽屉 |

**尚未接入**：`workspace.textDocuments` / `isDirty`、全量诊断、`visibleTextEditors`、
`terminal*`、`tasks`、`debug`、`comments`、`lm`、`chat`。

---

## 3. 候选清单

### 3.1 Tier A —— 建议下一批做

| # | 能力 | API | pi 拿不到的原因 | 建议形态 | 成本 / 风险 |
| --- | --- | --- | --- | --- | --- |
| A1 | 诊断（Problems） | `languages.getDiagnostics()` + `onDidChangeDiagnostics` | LSP 状态在编辑器内存里；pi 只能自己跑 tsc/eslint，慢且口径不同 | 工具 `problems`（+ 每轮一句摘要） | 低。LSP 未就绪不能报"0 问题"。**Copilot 侧 `#piProblems` 与 pi 侧 C1（`vscode_diagnostics`）均已落地（§5 / §6）** |
| A2 | 编辑器上下文 | `activeTextEditor`、`visibleTextEditors`、`tabGroups` | "用户在看哪一行"是纯内存状态 | 工具 `read_selection`（+ 抽屉一行状态） | 低。禁止每轮全量注入（token 爆）。**Copilot 侧 `#piSelection` 与 pi 侧 C1（`vscode_editor`）均已落地** |
| A3 | **脏缓冲区保护** | `workspace.textDocuments[].isDirty`、`onDidChangeTextDocument` | pi 读的是磁盘；用户未保存的修改看不见，写盘还会互相覆盖 | `read` 前提示版本不一致；guard 对脏文件弹审批 | 低-中。**唯一会让用户丢数据的缺口**，优先级最高 |
| A4 | 编辑器配置 | `getConfiguration("editor")`（缩进 / EOL / trim） | 磁盘上没有"这个项目要多宽" | 写进 guard config，落盘前规范化 | 极低。可消掉整文件重排 diff |

### 3.2 Tier B —— 先做可行性验证

| # | 能力 | API | 判断 |
| --- | --- | --- | --- |
| B1 | LSP 语义导航 | `commands.executeCommand("vscode.executeDefinitionProvider"/…ReferenceProvider/…DocumentSymbolProvider/…WorkspaceSymbolProvider")` | 价值高（省 token、跨文件准），但这些 command id **无官方文档承诺**，必须先跑语言矩阵并保留 `grep` 降级 |
| B2 | 跨文件改名 / 格式化 / 批量编辑 | `executeDocumentRenameProvider`、`executeFormatDocumentProvider`、`workspace.applyEdit` | 语义正确 + 一次 undo；但必须接回 proposal → diff → Apply，不能绕过 D3/D4 |
| B3 | 集成终端执行 | `terminal.shellIntegration.executeCommand`、`onDidEndTerminalShellExecution` | 用户可见可中断、复用 venv/nvm；**终端输出可能含密钥**，只能显式请求 |
| B4 | 任务系统 | `tasks.fetchTasks`、`executeTask`、`onDidEndTaskProcess` | 与 B3 重叠，可拿到 problem matcher 解析结果 |
| B5 | 调试会话自省 | `debug.activeDebugSession` + `customRequest("stackTrace"/"variables"/"evaluate")` | 唯一能回答"运行时为什么崩"；`evaluate` 等于在目标进程执行代码，必须按危险操作审批 |

### 3.3 不建议接

| 能力 | 理由 |
| --- | --- |
| 用 MCP server 暴露宿主机能力 | `pi mcp add` 会写 `~/.pi/agent/mcp.json` 或 `.pi/mcp.json`，违反 D26「零写入」 |
| 测试结果（Test Explorer） | 公共 API 只暴露自己注册的 `TestController`，读不到别人的结果 |
| SCM / git 扩展 API | `bash git` 已够用，且 `core/git.ts` 已承担撤销；再接一份就是两处真相 |
| 剪贴板**读** | 隐私成本远高于收益 |
| Notebook / 单元格 | 新品类，与单根工作区 + 文件工具模型冲突 |
| 本地历史 / Timeline | 无公开 API，与 git 撤销重复 |
| `lm.selectChatModels` 让 pi 用 VS Code 的模型 | provider/模型管理是明确非目标（`AGENTS.md §3.2`），且分裂模型真相 |

---

## 4. 通道方案

| 方案 | 机制 | 适用 | 代价 |
| --- | --- | --- | --- |
| **C1 工具往返** | `-e` shim 注册工具；`ctx.ui.input` 里带 `pi-bridge:host:<id>` 前缀，宿主解码执行后回 `{value}` | 按需查询（A1/A2/B1/B5） | 需解决对话框 FIFO、大 payload、取消、降级（见下） |
| **C2 上下文注入** | shim 在 `before_agent_start` 追加一段 `<workspace_state>` | 便宜、无往返 | 禁止放 `context` 钩子（每次 LLM 调用都会重发） |
| **C3 宿主斜杠命令** | D28 模式：`/problems`、`/focus` 由宿主拦截拼进 prompt | 用户显式触发 | 每条命令要登记 + i18n |
| **C4 反向暴露**（VS Code → pi 能力） | `languageModelTools` + `chatParticipants` | 让 Copilot 用上 pi 的能力 | 见 §5 |

C1 的五条硬约束（不解决不要上）：

1. **对话框 FIFO**：`dialog-bridge` 单队列串行、无 timeout 会一直等；宿主工具必须在入队前分流。
2. **大 payload 走 spool**：标题只放 `id` + 工具名，参数/结果走会话级 spool 文件，回包仍走 `value`。
3. **取消与退出**：`signal.aborted` 与进程退出都要回 `{cancelled:true}`，否则该工具调用永久挂起（铁律 9）。
4. **降级可读**：拿不到就返回结构化错误，让模型退回 `grep`/`read`。
5. **远程与信任**：全部在 workspace 侧（D9 不受影响）；`isTrusted === false` 时终端/任务/调试一律拒绝。

MCP 走不通（要写 pi 的配置文件，D26）。

---

## 5. 本批次落地：Copilot Chat 集成（逆向通道）

### 5.1 为什么先做这个

C1/C2 要新增一条"宿主能力"传输层（分流、spool、取消、降级），成本不低；而**反向**把 pi 已有
能力暴露给 Copilot Chat，用的是 VS Code 自己的进程内 API，**零协议改动、零启动成本**，
却能立刻让 pi 在"用户已经在用的入口"里可用。

### 5.1b harness 边界（用户实测 + 上游文档）

> 来源：VS Code 官方文档《Migrate customizations to the Copilot harness》（`code.visualstudio.com/docs/agent-customization/migrate-customizations`，本地读取于 2026-12-04）；用户在本机 1.149 实测：默认会话走 `agent-host-copilotcli`，`@pi` 不出现。

VS Code 当前版本把新会话默认路由到 **Copilot harness**，官方迁移文档明确写：**chat participants
（含扩展提供的 `@participant`）已弃用，且在该 harness 里不受支持**；Chat Participant API 只为
**Local harness** 保留，而 Local 计划 **2027-02** 移除。因此：

- `@pi` 只在 **Session Target = Local** 出现（纯产品策略，与工作区信任/扩展安装无关）；
- 三个 `languageModelTools` 属"extension tools"：按上游设计两种 harness 都可用（**待 M09② 真机确认**；
  Copilot harness 里若未列出，在 Tools 相关命令里勾选，命令名以宿主为准）；
- 长期路线：若要进 Copilot harness，只能换成 **agent plugin（skills + MCP server）** 或纯 extension tools，
  不能靠 `chatParticipants`。这条已登记为 T113。

### 5.2 边界：只读

Copilot Chat 里没有审批通道：`guard` 的阻塞审批只能在侧边栏呈现（D3/D11）。因此：

- 三个工具**全部只读**（读选区、读诊断、只读子代理）。
- 参与者跑一次性只读进程（`read,grep,find,ls`，`--no-session --no-extensions --no-mcp`）。
- 需要写盘时，给一个按钮把同一句话送回侧边栏，那里才有 diff + Apply + git 撤销（D4）。

**只读 ≠ 不出网**：工具与参与者的输出会进入 Copilot 的对话上下文，也就是把文件内容交给
你自己的 Copilot 模型服务商。侧边栏里的 `pi_subagent` 只进本地卡片、`/pi-agent` 走你为 pi
配置的 provider，两条路径的外发对象不同。敏感仓库里请用侧边栏，不要用 `@pi` / `#piSelection`。

### 5.3 三个工具（`contributes.languageModelTools` + `lm.registerTool`）

| 工具 `name` | `toolReferenceName` | 输入 | 返回 | 失败 |
| --- | --- | --- | --- | --- |
| `pi-bridge_readSelection` | `piSelection` | `{}` | 当前选区（空选中取光标行）的路径 + 行号 + 围栏代码块 + 范围内诊断 | 无编辑器 → 明确文案 |
| `pi-bridge_problems` | `piProblems` | `{severity?, path?, limit?}` | 工作区内诊断，按严重级/路径/行排序，超限标注 | 零条时说明"LSP 可能尚未就绪" |
| `pi-bridge_subagent` | `piSubagent` | `{task, role?}` | 只读子代理报告（≤32k 字符，超出标注） | 开关关闭 / 忙 / 无 pi → 明确原因 |

约束：
- 工具名 `^[\w-]+$`（VS Code 1.95 的贡献点校验）；`toolReferenceName` 让用户能 `#piProblems`。
- `modelDescription` 用英文内联（模型面向），`displayName` / `userDescription` 走 `package.nls*.json`。
- 子代理工具的 `role` 是**自由字符串**（不用 `enum`）：内置 `explore`/`review`/`test`，
  还可以是 `piBridge.subagentRoles` 里的自定义 id；未知 id 回退默认角色。用 `enum` 会把用户自定义角色挡在 Chat 之外。
- 子代理工具带 `when: "config.piBridge.subagentEnabled"`，并复用 D27 的开关与角色（`piBridge.subagentRoles`）。
- 单个工具调用不得抛错：任何异常都转成可读文本，避免污染 Copilot 的工具调用界面。

### 5.4 `@pi` 参与者（`contributes.chatParticipants`）

```
用户输入 → 重组 prompt（引用 → @path / 围栏代码块）→ 一次性只读 pi（RPC 模式流式）
        → 文本增量写入 ChatResponseStream.markdown → 结束附「在 Pi Bridge 中继续」按钮
```

- `id: piBridge.pi`、`name: pi`、`fullName: Pi Bridge`、`isSticky: true`；
  **不写 `locations`**：它从 1.95 起就受提案 `chatParticipantAdditions` 控制（1.95 的贡献点 schema 里甚至没有
  这个字段），声明它会让整个贡献点被拒（1.149 实测日志：`CANNOT use API proposal: chatParticipantAdditions`，
  紧接着 `chatParticipant must be declared in package.json`）。不写时的缺省位置按 1.95 源码是 `panel`；
  1.149 实测只验证到「不声明即被接受、注册不再报错」（日志零命中），没有逐项读回解析后的 location 值。
- 流式：复用 `SubagentRun` 的 JSONL 解析，新增 `text_delta` → `stream.markdown`（无增量时回退最终文本）。
- `request.references` → 文件引用转 `@相对路径`（D5：让 pi 自己展开），选区引用转围栏代码块（D7）。
- 取消：`ChatRequest` 的 token → `run.cancel()`；超时复用 `piBridge.subagentTimeoutMs`。
- 单飞：同一时间只跑一个参与者进程，避免用户连点开出一堆 pi。
- **不注册** `followupProvider` / 遥测：不额外发数据。

### 5.5 激活、成本与版本口径

VS Code 1.95 会为这两类贡献点**自动派生**激活事件（`onLanguageModelTool:<name>`、`onChatParticipant:<id>`，
见 `extensionsRegistry` 的 `activationEventsGenerator`），因此：

- 不需要新增 `activationEvents`，也不需要 `onStartupFinished`（不会拖慢所有窗口的启动）；
- 代价是**首次调用工具/参与者会激活整个扩展**（含侧边栏宿主）：当前实现里 `initialize()` 会同步启动 pi 会话。
  这是一次用户主动操作换来的开销，量级与"打开侧边栏"相同；空闲进程仍由 `maxIdleProcesses` / `idleTimeoutMs` 回收。
- 已知取舍：`read_selection` 这类纯编辑器读取本不需要 pi 进程。后续如需彻底消除，应把 `PiBridgeHost.start()`
  改成由侧边栏/命令触发（懒启动），属于独立改动，本批次不做。

**版本口径**：仓库里装的是 `@types/vscode@1.146`（`^1.95` 解析到最新），所以 typecheck 通过
**不能**证明 API 在 1.95 存在。本次对 1.95 的确认方式是直接读 `microsoft/vscode` 的 `1.95.0` 源码：
`docs/extensions.md` 对应实现的 `languageModelToolsContribution.ts`（必填字段 `name`/`displayName`/`modelDescription`、
`name` 匹配 `^[\w-]+$`、可选 `toolReferenceName`/`inputSchema`/`when`/`canBeReferencedInPrompt`）、
`chatParticipantContribTypes.ts`（`IRawChatParticipantContribution` 的字段集合）、
`languageModelToolsService.ts`（`activateByEvent("onLanguageModelTool:<id>")`），
以及 `@types/vscode@1.95.0` 里的 `lm.registerTool` / `chat.createChatParticipant`。

**贡献点字段的版本陷阱**：`chatParticipants[].locations` 受提案 `chatParticipantAdditions` 控制（1.95 的
`chatParticipantContributions.ts` 已有 `isProposedApiEnabled` 检查，且 1.95 的 schema 不含该字段——1.149 实测声明即被拒）；
`isDefault`/`modes` 属提案 `defaultChatParticipant`（来源：1.95/1.149 源码，**未**在宿主里逐项实测）。
本仓库只用两边都接受的字段：`id`/`name`/`fullName`/`description`/`isSticky`/`disambiguation`。
回归守卫：`test/copilot-contributions.test.ts`（白名单 + 嵌套字段 + `when` 配置键交叉校验）。

**`lm.tools` 的行为**（1.149 实测）：它列出**已注册**的工具，**不按 `when` 过滤**——`pi-bridge_subagent`
的 `when` 指向默认关的 `piBridge.subagentEnabled`，冒烟里依然能在 `lm.tools` 中看到它。因此冒烟对三个工具
做全量存在性断言；`when` 的真正效果（在 Chat 里是否被提供给模型）没有公开 API 可查，留给人工验收（M09）。
发布前应在真实 1.95 宿主里手点一次（Todo 已登记）。

### 5.6 契约并入记录（R1）

| 位置 | 内容 | 状态 |
| --- | --- | --- |
| `AGENTS.md §3.1` | 目标新增一项："Copilot Chat 集成：`lm.registerTool` 只读工具 + `@pi` 参与者" | ✅ 已并入 |
| `AGENTS.md §3.2` | 非目标补一行："不在 Copilot Chat 内提供写盘/审批（写盘仍只在侧边栏）" | ✅ 已并入 |
| `AGENTS.md §4` | 拟 **D30**：`VS Code → pi` 的逆向通道只暴露只读能力，写操作一律回到侧边栏审批；宿主能力外露另立 D30 正文 | ✅ 已并入（D30 讲宿主桥；Copilot 只读约束落在 §3.2 非目标，两者不混写） |
| `AGENTS.md §4` D27 | 只读一次性进程的入口已从两条变为四条（`/pi-agent`、`pi_subagent`、`#piSubagent`、`@pi`）；`@pi` 不设子代理开关 | ✅ 已并入 |
| `docs/rpc-adapter.md §3.6` | 已补一句：`#piSubagent` 与 `@pi` 是同一套只读进程的另外两个入口 | ✅ 本次已写 |
| `docs/ui-and-state.md §4.11` | 已补 Copilot 入口的行为与规则 | ✅ 本次已写 |
| `docs/settings-mapping.md` | 无新增设置（复用 `subagentEnabled` / `subagentTimeoutMs` / `subagentRoles`） | ✅ 无需改动 |
| `docs/status-surfaces.md` | 无新增状态面（工具调用与流式结果都在 Copilot 自己的界面） | ✅ 无需改动 |

### 5.7 本批不做

- 写盘工具、`workspace.applyEdit`、终端/调试暴露（要接回审批链，属 B2/B3/B5）。
- 把侧边栏会话接进 Copilot（需要把 RPC 单一 run 状态机拆给两个消费者，属于架构级改动）。
- `followupProvider`、参与者遥测、`#` 变量的完整上下文提供者。

---

## 6. 下一批落地：宿主桥（D30，Tier A + B1 + B3）

已定决策（用户 2026-12-04）：

| 问题 | 决定 |
| --- | --- |
| 投递形态 | **工具 + 每轮摘要**：按需工具 + idle 输入前注入一段 6 行现场摘要（诊断计数 / 焦点 / 脏文件 / 缩进·EOL·trim） |
| 开关 | `piBridge.vscodeToolsEnabled` 默认 **true**；`piBridge.terminalToolEnabled` 默认 **false** |
| 终端审批 | **不弹审批**，只保证"在 Pi Bridge 自己的可见终端里跑、用户可 Ctrl-C"；仍保留**不可逆命令硬拒绝**（不是审批：直接返回错误） |
| LSP 范围 | 只读导航 + **rename/format**（写类必须回 proposal → diff → Apply） |

### 6.1 线上形态（零协议扩展）

```
pi 进程                                扩展宿主
vscode_diagnostics(params)
  └ ctx.ui.input("pi-bridge:host:<json>") ──extension_ui_request──► dialog-bridge 入队前分流
                                                                    ├ 超时/容量/取消
                                                                    └ 执行（languages.* / commands.executeCommand）
  ◄──extension_ui_response {value: JSON}─────────────┘
```

- 前缀固定 `pi-bridge:host:`；payload 就是 `{v, tool, params, timeoutMs}` 的 JSON（请求 id 用 RPC 自己的 `extension_ui_request.id`）（与 ask 表单同一套"标题即载荷"的成熟做法）。
- **必须在入队前分流**：否则每次工具调用都会在 UI 里闪一次"等待用户"，还会与真审批互相阻塞（`docs/rpc-adapter.md §5.4` 的 FIFO）。
- 回包三选一：`{value}` 成功、`{cancelled:true}` 取消/超时、执行失败也走 `{value}` 但载荷是 `{error}`（模型读得懂，不污染 UI）。
- 容量：单次结果文本 ≤ 64k **字符**（超出截断并标注；按字符而非字节，CJK 下字节更多），扫描对象上限见各工具。
- 失败即降级：宿主不可用/LSP 未就绪一律返回结构化 `{error}`，让模型退回 `read`/`grep`。

### 6.2 四个工具

| 工具 | 输入 | 返回 | 失败/降级 |
| --- | --- | --- | --- |
| `vscode_diagnostics` | `{severity?, path?, limit?}`（与 `#piProblems` 同口径） | 与 Copilot 工具同一份格式化结果 | 零条时说明 LSP 可能未就绪；无工作区文件夹时明说 |
| `vscode_editor` | `{what: "active"\|"visible"\|"selection"}` | 焦点文件 + 行号 + 语言 + 选区文本（有上限）；visible 返回可见编辑器列表 | 无编辑器 → 结构化错误 |
| `vscode_lsp` | `{action: "definition"\|"references"\|"documentSymbol"\|"workspaceSymbol"\|"hover"\|"rename"\|"format", path?, line?, column?, newName?, query?}` | 导航类：位置列表（path:line:col + 一行摘要）；写类：**不直接改盘**，返回 `{proposalId, files}` 并在侧边栏走审批 | command id 不存在/语言服务未注册 → 明确告知"该语言不支持"，建议退回 grep |
| `vscode_terminal` | `{command, cwd?, waitMs?}` | 退出码 + 输出尾部（有上限） | shell integration 不可用 → 明确报错；危险模式命中 `bashDenyPatterns`（不可逆）→ **直接拒绝** |

只读的两个工具（`vscode_diagnostics` / `vscode_editor`）会过 `tool_call` 钩子，但它们不写盘：
宿主按能力表把它们的名字随 guard 配置下发（`readOnlyTools`），guard 在 `otherApproval=confirm`
下也跳过它们。不用“`vscode_` 前缀全放行”：`vscode_terminal`（执行）与 `vscode_lsp` 的 rename/format（写）
必须留在审批路径上。

### 6.3 Tier A 的三件"不是工具"的事

- **A3 脏缓冲区保护**：宿主把「打开且有未保存修改的文件」写进 guard 配置；guard 在 `tool_call` 命中这些路径时**不静默写**（`edit/write` 一律弹审批卡，卡片文案含"该文件有未保存修改"）。读侧：`vscode_editor` 与摘要里标出脏文件数。
- **A4 编辑器配置**：宿主读 `editor` 配置（tabSize/insertSpaces/endOfLine/trimTrailingWhitespace），注入摘要行（实际形态：`indent=2 spaces · eol=lf · trim=on`），让模型落盘时对齐。
- **A2 摘要**：每轮 idle 输入前注入一个 6 行块 `<vscode_context>`（诊断计数、`active:` 焦点文件与行号、脏文件、编辑器缩进/EOL/trim），**只在 idle**；steer/followUp、斜杠命令、`[[pi-goal]]` 脚手架都不注入。路径口径与工具/命令共用（`copilot/workspace-uri.ts`）：工作区内相对路径、工作区外 `[external] <文件名>`、`untitled` 标 `[untitled] <名>`；脏文件只计工作区文件与 untitled 草稿（虚拟文档、工作区外不计）。摘要在 transcript 里被剥掉（不进消息流与目标证据）；`/export` 由 pi 侧生成，会带这段块（与 `[[pi-goal]]` 同一取舍）。

### 6.4 分批

1. **C1**：共享协议 + shim + 宿主分流 + `vscode_diagnostics` + `vscode_editor`（A2）+ 摘要（含 A4 配置行）。
2. **C2**：A3 脏缓冲区接进 guard。
3. **C3**：`vscode_lsp` 只读导航。
4. **C4**：`vscode_lsp` 的 rename/format → proposal/diff/Apply + ledger。
5. **C5**：`vscode_terminal`（默认关、可见终端、不可逆命令硬拒绝）。

## 7. 后续建议顺序

> **已否定的想法（留个记录，避免重复论证）**：曾考虑用
> `terminal.shellIntegration.environmentVariableCollection` 把 `PI_BRIDGE_*` 传给"用户手动跑的 pi"。
> 两点都不成立：(1) 该成员**不在稳定 API 里**（1.95 与 1.149 的 `TerminalShellIntegration` 只有 `cwd` /
> `executeCommand`，扩展宿主只暴露 `context.environmentVariableCollection`），稳定通道只作用于
> **VS Code 集成终端**的 shell 环境，碰不到 iTerm / Terminal.app / 外部 SSH；而且 `getScoped` 的只是
> 工作区粒度，不是"任意终端"。 (2) 我们的 `PI_BRIDGE_*` 全由 `-e` 注入的 shim 读取，手跑的 `pi` 不带
> `-e` 时这些变量没人消费；即使带上，guard 的 spool 目录是**会话级**的，串到用户自己的 `pi` 反而会写错地方。

1. **A3**：脏缓冲区保护（唯一会让用户丢数据的缺口，成本最低；A4 编辑器配置摘要已随 C1 交付）。
2. ~~A1 + A2~~ ✅ 已随 C1 交付（`vscode_diagnostics` / `vscode_editor` + 每轮摘要）。
3. **B1**：LSP 导航可行性验证，通过再进契约。
4. **B2 / B3**：写类能力，必须接回 proposal 审批与 git 撤销。
