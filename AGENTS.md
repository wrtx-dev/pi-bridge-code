# AGENTS.md — Pi Bridge

> **这是索引，不是手册。** 本文件只放：不可协商的红线、决策索引、目录与命令、文档地图。
> 细节按需展开到 `docs/` 下的具体文件（渐进式披露）。开工前读本文件 + 任务涉及的那 1–2 篇 docs，不要一次读完所有文档。
>
> **任何需求的增加、修改、删除，都必须先修订本文件；若涉及 UI 变更，同时修订原型图（`docs/prototypes/`），然后再写代码。**

---

## 1. 60 秒了解这个项目

`Pi Bridge` 是一个 VS Code 扩展。它在**侧边栏**提供与 `pi` coding agent 的聊天面板，驱动方式是把 `pi` 作为长驻子进程：

```bash
pi --mode rpc [--session <path>] [--provider <p>] [--model <m>] [--thinking <level>]
```

双方用**严格 JSONL** 通信：stdin 写命令，stdout 读响应与事件，并处理 pi 反向发起的扩展 UI 请求（`extension_ui_request`）。

交互参考 Cline（工具卡片、写入前 diff 审批、会话分叉）与 GitHub Copilot Chat（侧边栏对话、`@` 引用、`/` 命令、选区引用）。**能力上限严格等于 pi RPC 协议**：协议做不到的事不做，也不模拟 pi 的 TUI。

技术栈：TypeScript + React + Vite（webview）+ esbuild（extension host）+ Zustand + Vitest。
当前阶段：**v0.0.1 已上架，M5 收口中**。进度见 `docs/todo.md`（开发项进度唯一真源），完成口径见 `docs/roadmap.md`。

### 1.1 命名（唯一真源）

产品的名字就是 **Pi Bridge**，没有别名、不做翻译、不改大小写。

| 用途 | 值 | 说明 |
| --- | --- | --- |
| 产品名 / `displayName` | `Pi Bridge` | 任何语言下都是这个写法；不要 `PiBridge`、`Pi-Bridge`、`pi bridge` |
| 扩展 `name`（`package.json`） | `pi-bridge` | 小写连字符；扩展 ID = `<publisher>.pi-bridge` |
| 命令 / 配置前缀 | `piBridge.` | 如 `piBridge.openChat`、`piBridge.executablePath` |
| 视图容器 / 视图 id | `piBridge` / `piBridge.chat` | 供 `viewsContainers`、`views` 引用 |
| 注入 pi 的守卫扩展 | `pi-bridge-guard` | 产物 `dist/pi-guard.js`，进程内不可见 |
| 输出通道 | `Pi Bridge`、`Pi Bridge (pi)` | 后者承接 pi 的 stderr |
| 仓库 / 根目录 | `pi-bridge-code` | **只是仓库名，不是扩展名**；`package.json` 的 `name` 不能写它 |
| 原型与文档里的品牌字标 | `Pi Bridge` | 侧边栏头部、README、市场页一致 |

> 提交信息、文案、注释里提到产品一律写 `Pi Bridge`。看到 `PI BRIDGE`、`pi-bridge` 作为**产品名**使用，即为错误（作为 `name` 字段、目录名、npm 包名时除外）。

---

## 2. 红线（不可协商，违反即打回）

| # | 红线 | 展开 |
| --- | --- | --- |
| R1 | **需求先过契约**：增/删/改需求先改本文件，涉及 UI 的同步改原型，然后才写代码 | §7，`docs/git-workflow.md §9` |
| R2 | **顺序固定**：`AGENTS.md` → `docs/` + 原型 → 代码 → 测试。颠倒顺序的 PR 直接打回 | §7 |
| R3 | **UI 变更必须同步原型**；原型是**位置契约**，不是像素级复刻目标 | `docs/ui-and-state.md §8` |
| R4 | **协议铁律 15 条**不得违反（尤其：只按 LF 拆帧、必须回包、`agent_settled` 才算空闲） | `docs/rpc-adapter.md §11` |
| R5 | **受版本控制的文件里不得出现个人信息**：账号、邮箱、主机名、家目录绝对路径、PAT；**公开仓库链接除外**（发布所需的 `repository` / `homepage` / `bugs`，以及 README / CHANGELOG 中指向公开上游或参考项目的链接与规则文档自身说明发布配置的仓库标识，细则见 `docs/git-workflow.md §8`） | `docs/git-workflow.md §8` |
| R6 | **提交信息用中文**；一个功能或一次大改完成必须 commit，但不要求每次 commit 都合并 | `docs/git-workflow.md §3–5` |
| R7 | **注释强制执行**：每个函数有函数级注释，复杂逻辑有行内注释（写"为什么"） | `docs/engineering.md §3` |
| R8 | **新增运行时依赖先登记**：写在 §5 的依赖白名单里再安装 | `docs/ui-and-state.md §0` |
| R9 | **性能与资源不得超预算**：启动、CPU、内存、RPC 频率、体积、磁盘都有硬指标，超标按 bug 处理 | `docs/performance.md` |
| R10 | **图标合规**：图标必须满足 VS Code 平台规范（活动栏 icon 为 24×24 纯单色 mask、市场 icon 为 ≥128 PNG 且有安全区），不得依赖颜色语义 | `assets/README.md §3` |
| R11 | **进度只认 TODO 板**：开发项先登记到 `docs/todo.md` 再动手；一项做完立刻改状态、填证据（命令 / 文件 / 提交）；批次收尾回写 roadmap。没登记的活不算计划内工作 | `docs/todo.md §0` |
| R12 | **提交即推送**：每个 commit 完成后立即 `git push` 到 origin 对应分支（`develop`、`main`、`release/*`、`pre-release/*`），不留本地堆积；推送失败（冲突/无权限）必须当次说明原因，不得默默攒着 | `docs/git-workflow.md §4.2` |
| R13 | **每次 commit 前必须用 subagent 做一次干净 review**：四道门全绿后，用**只读** subagent（`/pi-agent --role review` 或 `pi_subagent`）审查**本次 diff + 受影响的契约文档**（`AGENTS.md`/`docs/**`）。P0/P1/P2 **当轮修完，不得登记成欠账**；修完重跑四道门并重跑 review，直到某一轮没有未解决的 P0/P1/P2（复审重复命中原项按阻断计），且 P3 已修或登记才可 commit。证据按 `docs/engineering.md §4.1` 模板写进提交说明，并在 `docs/todo.md` 留详情（收尾提交的顺延见 §4.1）。subagent 在 Pi Bridge 中默认关闭（D27），未启用必须先启用；仅宿主完全不支持 subagent 时可写明"未跑 subagent review：<命令与报错>"；本规则自其落地的 commit 起生效，不追溯此前提交 | `docs/engineering.md §4.1` |
| R14 | **禁止用 bash 替代文件读写编辑**：查看文件用 `read`，修改用 `edit`/`write`；`bash` 只用于测试、构建、git、进程/网络探测等真正的命令操作。不得用 `cat`/`sed`/`python3 - <<` 等 shell 手段替代文件读写编辑（无论批量还是单个文件） | `docs/engineering.md §3.1` |

---

## 3. 范围

### 3.1 目标（v1 必须做到）

对话闭环（启动/发送/流式/中止；本地与远程工作区） · 全部 RPC 事件有 UI · **扩展 UI 9 种方法全量**（内联卡/抽屉/面板三形态） · `@` `/` 选区 截图四类输入 · 写入审批与 git 撤销 · 会话/fork/历史 · 设置面板（L1/C/L2/L3） · 模型与 thinking 控制 · **可观测状态全量呈现**（`docs/status-surfaces.md`） · 图标与品牌资源 · **VS Code 能力外露**（诊断 / 编辑器上下文 / 脏缓冲区保护 / 编辑器配置 / LSP 导航 / 集成终端，见 D30；进度见 `docs/todo.md` T186–T189） · **Copilot Chat 集成**（`lm.registerTool` 只读工具 + `@pi` 参与者，见 D27）。

### 3.2 非目标（不要顺手加）

复刻 pi TUI 内置命令（`/login` `/mcp` `/share`、pi 自己的 `/settings` 等；宿主已补的那部分见 D28） · 浏览器自动化 · provider/API key 管理 UI · 快照式 checkpoint 回滚 · 多根工作区 · 进程内 SDK 模式 · 复刻 pi 在 RPC 下已降级为 no-op 的 UI 能力 · 在 Copilot Chat 内提供写盘/审批（Chat 里只给只读工具，写盘、diff 与 git 撤销仍只在侧边栏）。

> 完整的理由表与"为什么不做"见 `docs/roadmap.md § 明确不做`。删需求时不要只删条目，留下理由。

---

## 4. 决策索引（ADR）

完整论证见被链接的文档章节；一行摘要用于快速判断"能不能这么干"。

| ID | 决策 | 理由（一句话） | 详情 |
| --- | --- | --- | --- |
| D1 | 每个会话一个 `pi` 子进程；切换会话必然换进程，fork/clone 由 pi 在进程内完成 | 崩溃隔离 + 不与 pi 的 session 持久化打架 | `docs/architecture.md §3` |
| D2 | 侧边栏只有一条聊天流，工具调用内联成卡片，diff 在编辑器区 | 侧边栏 400px，多 tab 反而增加认知负担 | `docs/ui-and-state.md §1` |
| D3 | 写盘默认"预览 + 批准"：guard 在 `tool_call` 阻塞，用户点 Apply 才放行；**危险 shell 命令不再直接拒绝**——命中危险模式或写入受保护路径时弹审批卡，可「运行 / 编辑后运行 / 拒绝」，`rm -rf /` 类不可逆命令需二次确认（T25） | RPC 下唯一能做到先审后写的机制；直接拒绝会逼用户去终端绕过同一套规则 | `docs/rpc-adapter.md §4.4` |
| D4 | 撤销只用 git，v1 不做文件快照 | 成本收益比最优；非 git 仓库显式告知 | `docs/architecture.md §5` |
| D5 | `@` 引用原样交给 pi 展开 | 不复制 pi 的文件解析规则 | `docs/architecture.md §6` |
| D6 | 斜杠命令以 `get_commands` 为准；TUI 内置命令只由宿主补 RPC / 本地文件能实现的那部分（D28），其余内置命令不做 | 硬造会分叉；能补的那部分不补就逼用户去终端 | `docs/proposals/tui-commands.md`、`docs/ui-and-state.md §4.1.1` |
| D7 | 选区 → fenced code block；图片 → `prompt.images` | 模型看得到、用户可审计、无需新协议 | `docs/architecture.md §6` |
| D8 | pi 设置分 L1/L2/L3 三层，扩展自身设置另记 C | RPC 不能推送任意配置，必须承认边界 | `docs/settings-mapping.md` |
| D9 | **单根工作区**；远程工作区（SSH / devcontainer / Codespaces）在 **workspace 侧**运行（`extensionKind: workspace`），`pi` 装在远端 | 多根会放大进程管理复杂度；远程只是“同一套逻辑换个 HOME 跑”，不需要第二套架构 | `docs/architecture.md §3.4` |
| D10 | TS + React + Vite + esbuild + Zustand + Vitest | 流式列表与 diff 需要组件化 | `docs/engineering.md §5` |
| D11 | 扩展 UI 协议全量实现，9 种方法一个不少 | 它是 pi 扩展在 RPC 下唯一的交互通道 | `docs/rpc-adapter.md §5` |
| D12 | `assets/icon.svg` 是图标唯一真源，其余格式派生；产物必须满足 VS Code 平台规范（活动栏 mask、市场 PNG） | 多份图标必然漂移；不合规的图标在活动栏会变成一块黑或不可见 | `assets/README.md §3` |
| D13 | **交互按信息量分三形态：内联卡 / 抽屉 / 编辑器面板**，不做统一模态弹窗 | 一切都模态会挡住消息流、打断阅读 | `docs/rpc-adapter.md §5.2` |
| D14 | **UI 库只借基础控件层**（`@vscode-elements/elements` 的 6 类输入控件），复杂组件自研；带体积预算与退出条款 | 难点在消息流与 diff，不在按钮；完整设计系统性价比低 | `docs/ui-and-state.md §0` |
| D15 | **原型 = 位置与约束契约**，不要求像素级复刻；结构变更必须先改原型 | 复刻像素会让实现被无意义的视觉细节绑架 | `docs/ui-and-state.md §8` |
| D16 | **状态信息清单化**：同一数据只有一个权威呈现位置 | 两处各算一遍必然不同步 | `docs/status-surfaces.md` |
| D17 | 许可证 **MIT**（与 pi 一致） | 与上游生态一致，降低采用门槛 | `LICENSE` |
| D18 | **架构按注册表 + 端口分层组件化**：工具渲染器/命令/上下文/界面面/状态/设置全部经注册表接入，核心服务只依赖端口接口 | 新增能力不改核心；pi 升级只动 Normalizer；单测可替换实现 | `docs/architecture.md §11` |
| D22 | **视图容器标题固定为 `Pi Bridge`（辅助栏 tab 与视图标题栏共用），视图名为空，动作走 `view/title` + codicon；webview 不再有会话名行**，会话名按需在状态抽屉里看 | VS Code 的辅助栏 tab 与标题栏读同一个容器标题字段；视图名留空可避免「容器名: 视图名」的前导冒号，侧边栏空间留给消息流 | `docs/ui-and-state.md §1`、`docs/status-surfaces.md #1` |
| D19 | **产品名固定为 `Pi Bridge`**（不翻译、不改大小写），扩展 `name` 为 `pi-bridge`，扩展 ID 为 `<publisher>.pi-bridge` | 名字是最便宜的接口；一旦在市场、文档、代码里出现三种写法就再也收不回来 | 本文 §1.1 |
| D21 | **输入区采用 Copilot 式单一圆角容器**：上下文 pill、文本域、附件按钮、模型/thinking、发送按钮都在同一个容器内；空会话显示当前目录的最近会话与「新建会话」 | 一个容器减少边框与层级，工具栏就在输入处；空态直接给出"继续哪个会话/新建"的选择，不用先点 ＋ | `docs/ui-and-state.md §1 §4.9`、`docs/prototypes/chat-empty.*.svg` |
| D20 | **模型与 thinking 控件放在输入区动作行**，头部只保留会话名、上下文占用与动作入口 | 这两项是"发消息前的选择"，和输入框一起用才顺手；头部 400px 宽度留给会话身份与状态，避免同一控件两处出现（D16） | `docs/ui-and-state.md §1`、`docs/status-surfaces.md #3 #4` |
| D25 | **编辑器入口只做“把上下文送进对话”**：`Add to Pi Bridge` 追加到输入框、不自动发送；`Fix with Pi Bridge` 带上诊断直接发送（未就绪时退回追加）。命令不携带参数（CodeAction 的 commands 缓存会失效），上下文由处理器自己在激活编辑器里重建 | 发送与否是最重要的控制权，不能由菜单代劳；带参数的命令在快速修复里会执行失败（Cline 踩过的坑） | `docs/ui-and-state.md §4.10` |
| D24 | **输入历史从 transcript 派生**：`↑↓` 浏览本会话已发送的用户消息，不建第二份历史存储、不落盘 | 消息本身已经在 VM/transcript 里，另建一份会出现"历史里的和流里的不一致"；跨会话历史需要 pi 侧数据或额外持久化，属于另一个需求 | `docs/ui-and-state.md §4.1` |
| D26 | **`/pi-goal` 是实验性可选功能（`piBridge.goalEnabled`，默认关），开启后用 `-e` 每进程加载命令 shim**（只 `registerCommand`，不装扩展、不写 pi 的安装/扩展/配置目录），执行在宿主状态机；完成判定由**一次性 `pi --print --no-tools` 评审进程**做（对齐 opencode）；`/pi-agent` 同通道、独立分支 | 零写入满足"不侵入"，同时让 `get_commands` 能返回命令；评审进程补上 RPC 缺失的"非变更生成"，避免模型自证完成；shim 只做声明；目标按会话文件持久化到 `workspaceState`（T190），重载以 paused 恢复，切会话/fork 不继承（T199） | `docs/proposals/loop-goal-subagents.md §3`、`docs/rpc-adapter.md §3.6`、`docs/proposals/goal-vs-opencode.md` |
| D27 | **子代理是实验性只读能力（`piBridge.subagentEnabled`，默认关）**：`/pi-agent [--role id] <任务>`、主 agent 的 `pi_subagent` 工具、Copilot 的 `#piSubagent` 工具共用一套角色定义与同一个开关；三者都 spawn 一次性只读进程（`--mode rpc` + `--no-session/--no-extensions/--no-mcp/--no-skills/--no-context-files/--no-prompt-templates`，工具收窄到 `read,grep,find,ls`）。`@pi` 是 Chat 的第一类入口（**不单独设开关**，默认可用），走同一条只读进程但不带角色、不产生侧边栏卡片，收尾按钮是「在 Pi Bridge 中继续」。用户入口的结果进本地卡片、**不进主会话上下文**（手动「发给 pi」）；工具入口的结果作为工具结果回到当前轮 | 写盘子代理需要审批路由，RPC 下做不到；只读探索是最小可用面。命令同样经 `-e` shim 声明（按 `PI_BRIDGE_COMMANDS` 只注册已启用项） | 角色可扩展（`piBridge.subagentRoles`：title/instructions/tools，工具收窄到只读集）；单飞、120s 超时、可取消 | `docs/proposals/loop-goal-subagents.md §5`、`docs/rpc-adapter.md §3.6`、`docs/ui-and-state.md §4.0.2` |
| D28 | **TUI 内置命令用宿主命令补齐（只做 RPC 可实现的两类）**：纯 RPC（`model`/`thinking`/`compact`/`new`/`fork`/`clone`/`name`/`copy`/`session`/`!`/`!!`）与 RPC+本地文件（`resume`/`export`/`tree`/`import`/`settings`）；`get_commands` 同名时让位给 pi；`scoped-models`/`trust`/`login`/`share`/`reload` 等不做 | 能力上限严格等于 RPC + 文件系统，不模拟 TUI；命令由宿主拦截执行，不把斜杠命令当消息发给 pi | `docs/proposals/tui-commands.md`、`docs/ui-and-state.md §4.1.1` |
| D30 | **VS Code 能力只经「宿主桥」给 pi**：`-e dist/pi-bridge-vscode.js` 注册 `vscode_diagnostics` / `vscode_editor` / `vscode_lsp` / `vscode_terminal`，每次调用用 `ctx.ui.input` 带 `pi-bridge:host:` 前缀往返宿主；宿主在**入队前**分流（不进对话框 FIFO），按工具返回 JSON，带超时/取消/容量上限；另在每轮 idle 输入前注入一个 6 行摘要块（诊断计数、焦点文件、脏文件、编辑器缩进/EOL/trim）。本批（C1）已交付 `vscode_diagnostics` + `vscode_editor` + 摘要；`vscode_lsp` 见 T117–T118、`vscode_terminal` 见 T119。主开关 `piBridge.vscodeToolsEnabled` 默认开；终端执行单独 `piBridge.terminalToolEnabled` 默认**关**，且只在 Pi Bridge 自己的可见终端里跑（不劫持用户终端）；LSP 的 rename/format 属写类，必须回 proposal 审批后才 `workspace.applyEdit`。**只读的 `vscode_*` 不进审批链**：宿主按能力表派生 `readOnlyTools` 随 guard 配置下发（不用前缀无条件放行，`vscode_terminal`/rename 必须留在审批路径）；**恢复旧会话后工具表由 transcript 重建**，所以 shim 在 `session_start` 重注册、并在 `before_agent_start` 把确认激活的工具补进 `selectedTools`（否则 `<rules>` 会教模型调用不存在的工具） | 这些状态磁盘上没有（LSP 内存态、编辑器焦点、脏缓冲区），只能从宿主拿；但又不能把 pi 变成第二个编辑器客户端，所以只做只读查询 + 受审批的写 | `docs/proposals/vscode-capabilities.md §6`、`docs/rpc-adapter.md §4.2 §4.6 §5.4.1`、`src/extension/vscode-bridge/capabilities.ts`、`src/pi-bridge-vscode/extension.ts` |
| D29 | **问卷用 `-e` 扩展补齐**：加载 `dist/pi-bridge-ask.js` 注册 `ask_questions`（多问题/选项/多选/自由输入），通过 `ctx.ui.input` 把问题编码进标题，Pi Bridge 识别后渲染表单（1–2 题单页，3 题以上引导式向导，可回退）；工具描述与系统提示要求模型优先用它而不是 `ask_user_question` | RPC 没有多问题表单方法，TUI 的 ask 在侧边栏里形态受限；扩展通道零写入，UI 由客户端掌控 | `docs/rpc-adapter.md §5.9`、`src/shared/ask-form.ts`、`src/pi-bridge-ask/extension.ts` |
| D23 | **自动批复只作用于"会弹确认"的档**（`editApproval=preview/perTool`、`bashApproval=confirm`），`auto` 档保持"无提案直写"；报文走同一条 `respondDialog` 路径，因此保留提案、`git` 撤销与卡片审计 | 两套"不问就写"会互相覆盖：`auto` 是无提案的快路径，自动批复是"先留证据再放行"；合并会丢掉 diff 与撤销。默认全关，不设次数上限（用户决定）| `docs/rpc-adapter.md §4.5`、`docs/settings-mapping.md §3` |
| D31 | **系统提示词只读面板**：视图标题栏新增动作（`navigation@4`，标题栏共五个）`piBridge.showSystemPrompt`（`$(file-text)`）在编辑器区打开**当前会话**的系统提示词。数据源是 RPC `get_messages` 返回的**当前上下文**（已按当前分支与压缩边界重建），再按 pi 的语义 replay 所有 system 消息（`content` 追加、`sections` 按名打补丁/`null` 删除、`toolsAdded`/`toolsRemoved` 增删工具），只读、可复制、可刷新；不新增 RPC、不写盘、不注入对话 | RPC 没有 `get_system_prompt`，但系统提示词不是单个字段，而是 system 消息的 replay 结果（pi 自己的 `getCurrentSystemPrompt` 同语义）。读会话文件需要自己重写分支/压缩/补丁逻辑，迟早与 pi 分叉；`get_messages` 已经把“当前上下文”算好了 | `docs/ui-and-state.md §4.13`、`docs/status-surfaces.md #30` |
| D32 | **扩展交互内容有界可滚动、长文案折叠**：内联卡卡片体最高 55vh，头部与动作行固定、body 内部滚动；抽屉头部限高可滚、选项区独立滚动。标题与正文保留原换行（`pre-wrap`）；标题超过 3 行或 160 字符时折叠为首行 +「展开完整内容」（展开区限高 180px、可滚动、可选中复制）。`select` 标题超长时自动升格为抽屉；强制 `inline` 时仍受上述边界约束 | 扩展常把整段草案/问题/选项塞进 `select`/`input` 的 `title`；整段铺开会让选项、输入框与按钮被 `.app` 裁掉，滚轮也无法滚动卡片；折叠 + 固定动作行让长内容可读且所有交互始终可达 | `docs/ui-and-state.md §4.6`、`docs/rpc-adapter.md §5.2`、`docs/prototypes/extension-ui.*.svg`、`src/webview/surfaces/DialogLayer.tsx` |
| D33 | **不使用自研 toast；系统提示进消息流时间线并按级别过期**：删除 webview 浮层 toast 与 `piBridge.extensionUiNotices` 设置；扩展 `notify` 只走 VS Code 原生通知（保留 10s 同文去重；info/warn 用 `setStatusBarMessage` 自动消失，error 用原生错误通知常驻）；`SessionViewModel.addNotice/flash`（本地确认、错误、对话框超时/取消等）渲染为消息流 `NoticeRow`，按创建时锚点（`afterId`=消息流最后一条消息 id，无消息=最前）插入时间线随消息滚动（保留最近 20 条；info/warn 用相对 `ttlMs=8000` 自动过期、webview 以本地时钟计算到期点避免远程时钟偏移，error 常驻）；`report` 仍为 OutputChannel + VS Code 通知（错误常驻、警告自动消失）；完成/目标通知按 `notifyOnComplete` 发原生通知 | 自研 toast 与 VS Code 通知重复且需要维护浮层/计时；一次性提示不应永远固定在消息流末尾，也不应常驻通知中心；错误和用户主动配置的完成通知是需要保留的例外 | `docs/ui-and-state.md §6.3`、`docs/rpc-adapter.md §5.3`、`docs/settings-mapping.md`、`src/webview/surfaces/Transcript.tsx` |

---

## 5. 技术栈与依赖白名单

| 层 | 选型 |
| --- | --- |
| 语言 | TypeScript 5.x，`strict` + `noUncheckedIndexedAccess` |
| Extension Host | Node 20+ / VS Code API `^1.9x`，产物单文件 CommonJS |
| UI | React 18 + Zustand（无 SSR、无路由、单一根组件） |
| 样式 | CSS Modules + `--vscode-*` 变量（除 diff 语义色外禁止硬编码颜色） |
| 测试 | Vitest + `npm run smoke:vscode`（真实 VS Code 激活路径；**本地手动跑，不进 CI**） |
| 性能 | 预算与测量见 `docs/performance.md`；`npm run bench`（带基线对比）+ `npm run bench:render`（长列表渲染） |
| 启动诊断 | **仅调试时启用**（Development / `PI_BRIDGE_DIAGNOSTICS=1` / `--trace`），生产不写盘；见 `docs/engineering.md §7.2` |
| i18n | `vscode.l10n` + `package.nls.*.json` + webview 侧资源文件 |

**依赖白名单**（新增运行时依赖必须先在此登记，写明用途与体积）：

| 依赖 | 用途 | 约束 |
| --- | --- | --- |
| `react` / `react-dom` | UI 运行时 | 跟随 VS Code 支持的版本 |
| `zustand` | webview 状态容器 | 不引入 redux 系中间件 |
| `@vscode-elements/elements`（+ react 包装） | Button / Input / Textarea / Checkbox / Select / Badge 六类控件 | webview gzip 增量 ≤ 60KB；样式冲突 > 2 处即回退自研（D14） |
| `diff` | 文本 diff 计算 | 只用于 Node 侧 |

**硬性禁止**：任何 `@earendil-works/pi-*` 包作为运行时依赖。我们只依赖 JSONL 协议本身，pi 升级不需要我们发版。

---

## 6. 目录结构（目标形态）

```
pi-bridge-code/
├─ AGENTS.md                  # 本文件（索引层）
├─ CLAUDE.md                  # 仅引用 AGENTS.md
├─ LICENSE                    # MIT
├─ assets/                    # 图标真源 + 派生资源
├─ scripts/                   # 图标渲染、打包辅助
├─ src/
│  ├─ extension/              # Node 端
│  │  ├─ core/                # 核心服务：SessionManager / TranscriptStore / ApprovalService …
│  │  ├─ ports/              # 接口：RpcTransport / FsPort / GitPort / ClockPort / VscodePort
│  │  ├─ registries/         # 六个注册表（工具渲染器 / 命令 / 上下文 / 界面面 / 状态 / 设置）
│  │  ├─ rpc/                # framing / records / client / supervisor
│  │  └─ views/              # 宿主侧 Views、Panels、StatusBar
│  ├─ webview/                # React：surfaces / components / state / i18n / bridge
│  ├─ shared/                 # 双向协议与视图模型（唯一真源）
│  └─ pi-guard/               # 注入 pi 的审批扩展
├─ test/                      # Vitest + fixtures/rpc/*.jsonl
└─ docs/
   ├─ architecture.md         # 形态、进程模型、数据流、风险
   ├─ rpc-adapter.md          # 命令/事件覆盖、审批协议、交互层、协议铁律
   ├─ ui-and-state.md         # UI 库选型、组件树、状态模型、交互细则
   ├─ status-surfaces.md      # 状态信息 → 呈现位置（唯一清单）
   ├─ performance.md          # 性能与资源预算、测量、降级与明确不做
   ├─ settings-mapping.md     # L1/C/L2/L3 设置映射
   ├─ engineering.md          # 编码、注释、测试、构建、安全、性能、常见坑
   ├─ git-workflow.md         # 分支、提交、合并、发布、市场、信息卫生
   ├─ roadmap.md              # 里程碑与验收标准
   ├─ todo.md                 # TODO 板：开发项进度唯一真源
   └─ prototypes/             # SVG 原型（位置契约）+ generate.py
```

职责边界：webview 不接触协议记录，extension host 不碰 DOM，跨进程只走 `src/shared/protocol.ts` 的 discriminated union。

---

## 7. 命令

```bash
npm run build          # extension + webview + guard 三份产物
npm run watch
npm run typecheck
npm run lint
npm run test
npm run bench          # 性能基准：framing / 回放 / diff / 体积（带基线对比）
npm run bench:render   # 长列表渲染基准（2000 条，手动跑）
npm run check:package  # vsix 白名单校验（package 之后跑）
npm run package        # vsce package

python3 docs/prototypes/generate.py    # 重新生成 5 个界面 × 明暗两套 SVG
sh scripts/render-icons.sh             # 从 assets/icon.svg 派生 PNG
```

CI 四道门：`typecheck` → `lint` → `test` → `build`，全绿才可合并。

**每次 commit 前**都加一道门：用只读 subagent 审查本次 diff + 受影响契约文档，直到没有未解决的 P0/P1/P2、P3 已修/登记（复审重复命中原项按阻断计，R13，`docs/engineering.md §4.1`）；任何文件改动后先 `git add -A`，以暂存树重跑四道门与 review。合并/发布前再确认一次本批次最终状态。

**CI 触发范围**：GitHub Actions 只跑 `main`、`release/**` 与 `pre-release/**`（push 与 PR 都限定在这三类分支）；
`develop` / `feature/*` 靠本地四道门把关，不占额度（`.github/workflows/ci.yml`）。
`publish.yml` 手动触发，**发布前自动跑一次 `smoke:vscode`**（真实 VS Code：视图容器 + 6 条命令 + activate；
入参 `run_smoke=false` 可跳过）。平时开发用 `npm run smoke:vscode` 本地跑。

---

## 8. 文档地图（按需展开）

| 什么时候读 | 读什么 |
| --- | --- |
| 第一次接触项目 | 本文件 §1–§4 |
| 动协议层 / RPC 客户端 / 事件归约 | `docs/rpc-adapter.md`（**§11 铁律必读**） |
| 动 UI、组件、交互、状态展示 | `docs/ui-and-state.md` + `docs/status-surfaces.md` + 对应原型 |
| 加工具卡片 / 命令 / 上下文来源 / 界面面 | `docs/architecture.md §11`（注册表与端口） |
| 关心启动、CPU、内存、体积、RPC 频率 | `docs/performance.md` |
| 加/改设置项 | `docs/settings-mapping.md` |
| 写代码（注释、测试、构建、安全） | `docs/engineering.md` |
| 排查开发宿主启动/扩展激活失败 | `docs/engineering.md §7.2` |
| 提交、分支、发版、上架市场 | `docs/git-workflow.md` |
| 完成口径 / 里程碑验收标准 | `docs/roadmap.md` |
| **开工前 / 收尾时**：要做什么、做到哪了 | `docs/todo.md`（唯一进度真源，R11） |
| 查最近一轮代码审查与测试结论、已知问题分级 | `docs/review-0.0.18.md`（最新全量评审）、`docs/review-0.0.17.md`（历史） |
| 改图标 | `assets/README.md` |
| 改原型 | `docs/prototypes/README.md` |
| 理解进程模型与审批机制 | `docs/architecture.md` |

---

## 9. 里程碑指针

| 里程碑 | 主题 | 完成判据（摘要） |
| --- | --- | --- |
| M1 | 最小对话闭环 | 启动 pi、prompt 流式、工具卡片、中止；交互层骨架；启动 ≤ 1.2s、bundle 达标 |
| M2 | 上下文与命令 | `@` `/` 选区 截图全通；**交互层三形态 + 9 种方法全通**；状态面齐备 |
| M3 | 写入审批与撤销 | guard 生效、diff 可 Apply/Reject、git 撤销可用 |
| M4 | 会话与设置 | 历史/fork 树、设置面板、压缩/重试/导出 |
| M5 | 打磨与发布 | i18n、集成测试、`npm run bench` 进 CI、`v0.0.1` tag + `release/v0.0.1`、Marketplace 上架 |

逐条验收标准见 `docs/roadmap.md`。

---

## 10. 这个文件怎么维护

- 本文件是**索引**：新增内容若超过 3 行细节，写进对应的 `docs/*.md` 并在 §8 加一行指针。
- 新增/推翻决策：在 §4 加一行，论证写进被链接的文档章节。
- 改红线：同步更新 `docs/` 中所有引用该红线的地方，避免规则两处表述不一致。
- 开工与收尾都过一遍 `docs/todo.md`：动手前把项登记进去，收尾把状态与证据填掉；不做要写理由。
- 每次修订后在提交信息里写清"契约变更"，并与原型/设计文档的改动放在同一个 feature 分支里。
