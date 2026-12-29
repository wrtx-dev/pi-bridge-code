# Changelog

## 0.0.23 — 2026-12-30

正式版：系统提示进消息流时间线并分级过期，VS Code 原生 info/warn 通知改为自动消失（T257 / D33 修订）。

### 修复

- **消息流系统提示位置与生命周期**：`addNotice/flash` 按创建时锚点（`afterId`）插入消息时间线，随消息滚动；info/warn 8s 自动过期、error 常驻（相对 `ttlMs`，webview 本地时钟计时；notice id 跨 VM 全局唯一，webview 用 `id:ts` 定位；过期不触发「有新消息」跳转与旧提示重播；锚点被裁剪时归入流最前）。
- **VS Code 原生通知常驻**：`notify`/`report` 的 info/warn 改用状态栏消息 6s 自动消失（不占通知中心），error 保持原生错误通知常驻；协议失步与 `allowUnsafe` 开启提升为 error 级；10s 同文去重与完成/目标通知策略保留。

### 工程

- 契约/原型/测试同步：`AGENTS.md D33`、`docs/ui-and-state.md §3/§6.3`、`docs/rpc-adapter.md §5.3`、`docs/roadmap.md`、`docs/status-surfaces.md`、`docs/prototypes/extension-ui.*.svg`；新增/更新宿主通知、VM 过期/常驻/锚点、webview 时间线/aria-live/跨会话与非法字段回归用例。

## 0.0.22 — 2026-12-29

正式版：删除自研 toast，改用 VS Code 原生通知与消息流系统提示（T255 / D33）。

### 变更

- 删除 webview 自研 toast 浮层（`Toasts`）、toast CSS/文案与 `piBridge.extensionUiNotices` 设置。
- 扩展 `notify` 只弹 VS Code 原生通知（保留同文 10s 去重），不再写进 webview 状态。
- 本地提示（`addNotice/flash`、对话框超时/取消等）直接渲染在消息流内（`NoticeRow` / `.systemNotice`，warning/error 左侧色边，保留最近 20 条、不自动消失）；`App` 增加 polite 读屏播报；裁剪只保留唯一 `trimmed` 分隔条。
- 契约/原型同步：`AGENTS.md D33`、`ui-and-state §6.3`、`rpc-adapter §5.3`、`settings-mapping`、`architecture`、`roadmap`、`proposals/tui-commands`、`extension-ui.*.svg`。

## 0.0.21 — 2026-12-29

正式版：扩展 UI 长标题排版与卡片有界滚动（T252）。

### 修复

- **扩展交互长标题排版**：标题保留原始换行；超过 3 行或 160 个码点折叠为首行摘要 +「展开完整内容」，展开区限高 180px、可滚动、可选中复制；首行预览按码点截断（emoji 不拆代理对）；`aria-labelledby` 只指向首行摘要。
- **扩展交互选项不可见/滚轮无效**：内联卡 `max-height: 55vh`、`flex: 0 0 auto`，头部与动作行固定、body 独立滚动，不再被长 transcript 挤压或被 `.app` 裁掉；长标题 `select` 自动升格抽屉；抽屉头部限高可滚、选项区独立滚动；内联卡增加 `.dialogSlot` 对齐消息流边距。
- **排版一致性**：标题/正文/选项统一行高与间距，动作行加分隔线，展开正文改回 UI 字体并可复制。

### 工程

- 契约 `AGENTS.md D32`、`docs/ui-and-state.md §4.6/§6.2`、`docs/rpc-adapter.md §5.2` 与原型 `extension-ui.*.svg` 同步；新增/更新 webview 回归用例。

## 0.0.20 — 2026-12-23

正式版：修复侧边栏偶发不显示的两条链路（T247/T248/T250）。

### 修复

- **历史会话不显示/似未连上 pi（T247/T250）**：
  - 空态最近会话按当前目录先过滤再截断（其它目录的新会话不再挤掉当前目录历史）；`cwd` 做词法 + realpath 双重归一化（符号链接、尾斜杠、Windows 大小写）。
  - 会话目录解析与传给 pi 的参数同源：`sessionDir` 配置 > `PI_CODING_AGENT_SESSION_DIR` > `<agentDir>/settings.json:sessionDir` > `<agentDir>/sessions`；`agentDir` 回退 `PI_CODING_AGENT_DIR` → `~/.pi/agent`；支持 `~` 展开与相对路径按工作区根解析。
  - 启动中即预取当前目录历史到可见 VM；启动失败/异常回写 `startup-failed` 引导（原始错误只进日志，页面不展示），不再卡在 `starting`。
  - `createSession` 返回 boolean；失败不再污染已有活跃会话、不再误弹「已切换会话」；`newSession`/`restart` 失败有明确提示；指定 `cwd` 时损坏/无 cwd 会话不占 limit。
- **对话新消息不显示但 pi 正常工作（T248/T250）**：
  - webview 消息校验不再因 `divider`/`error` 没有 `ts` 丢弃整条 transcript；改为逐 op/node 清洗与完整字段校验（节点/块/trace/pill/ChatState），单条坏节点只丢该节点、rev 继续推进，避免 resync 死循环。
  - 流式 `contentIndex` 跳号时补齐稠密 blocks；可选字段与 trace 参数安全截断；收尾丢弃空的 text / 非 redacted thinking 占位，其余块统一标 `done`。
  - 补齐 T247/T248/T250 回归与集成测试（cwd/符号链接/损坏会话、启动失败与活跃 VM、流式内容、稀疏 blocks、Guide `startup-failed` 等）。

### 工程

- 正式版发布支持从 `release/v<X.Y.Z>` 触发 `publish.yml`（T246）：要求 tag 存在、为 HEAD 祖先且已合入 `main`。

## 0.0.19 — 2026-12-08

正式版：承接 0.0.18（含 0.0.17 全部改动）与 0.0.18 全量评审修复（`docs/review-0.0.18.md` T196–T244）。

### `/pi-goal` 循环可靠性（T196–T209）

- 预算改为**每轮先评审、done 优先于超限**；`start`/`resume` 同以 `rounds=1` 起算，最后一轮必被评审。
- 评审后会话仍在运行时不抢发续跑、不扣预算；`aborted` 按用户中止暂停；评审期间用户插话丢弃陈旧结果且不重复评审。
- 切会话/fork 前暂停旧目标、切换后静默清旧目标再恢复新会话目标（`goalOwnerFile` 避免竞态写错 key）；取消/失败恢复 active 并重新推进。
- 证据摘要保留工具输出**头尾**（保住测试结论/退出码），按码点截断，带 `isError`/`agentError`/`[output truncated]`。
- 目标 active 时抑制通用“pi 已完成”通知；接通 `onGoalPaused` 系统通知（含崩溃/续跑失败自动暂停）。
- 系统 reason 全部走 i18n；折叠标签显示真实轮次；`goalMaxRounds` 钳制 1–500；持久化目标形状校验、开关关闭不恢复、过期键清理（决策：不新增删除入口）。
- 评审提示词按总长预算自适应收缩 digest（避免 Windows argv 超限）；`parseVerdict` 支持杂音含花括号。

### 安全与稳定性（T210–T241）

- `vscode_terminal` 改用共享 shell 策略硬拒不可逆/危险命令（覆盖 `~`/`$HOME`/`..`/`cd / && rm -rf *`）；支持并校验工作区内 `cwd`（含软链真实路径）。
- `vscode_lsp` 的 `path` 与 `WorkspaceEdit.entries()` 校验工作区包含性（含 realpath）；guard 配置无效时回退内联快照；并发 allowlist 共享 Set、受保护路径按真实路径二次匹配。
- 子代理取消后仍写终态卡片、`exit` 后 `close` 迟到按宽限结算（也覆盖 `timeoutMs=0`）；`/pi-agent` 并发单飞复查；缩略图 realpath 校验与 `..foo.png` 边界修正。
- RPC client dispose 清理、payload 不覆盖 `id/type`、`getMessages` 抛 `ProtocolError`；`supervisor.stop` 在 pi 已退出时仍清进程组；guard allowlist 并发与软链保护；`/export` stat 非 ENOENT 失败中止；后台提案 120s 兜底定时器回到前台撤销。
- 原型链查表族（host-call / vscode shim / agent-roles）改自有属性并过滤保留字键；`session-tree` 显式栈迭代与 O(n) 回溯；VM 状态同步（message_start 清重试条、phase 变化）与 notice id 单调。

### Webview 与交互（T217–T244）

- store 丢弃迟到/重复 rev 补丁并校验下标；宿主消息按 kind 深度校验（节点/block/op/pill/state）。
- Composer 输入历史过滤 `[[pi-goal]]` 脚手架、外部写入清补全范围并同步草稿、`addImages` 不旧批次作废且实时重算名额；仅发送时作废旧批。
- 性能：历史与 `toolCallIds` 按版本派生，不再每 patch 全量扫描。
- 设置面板渲染并转义可写字段 hint；AskForm pending/`aria-labelledby`、对话框 assertive 播报、选项按钮 roving focus 方向键、抽屉键盘高度松键/失焦落盘；Toasts 超出显示 `+N`（不展开）+ 可聚焦关闭按钮；错误页按宿主注入的 `html lang` 走 i18n；`@pi` 引用路径统一 `displayDocumentPath` 且 `[external]` 不加 `@`。

## 0.0.18 — 2026-12-07

预发布更新：0.0.17 已作为 pre-release 发布，本版承接 0.0.17 全部改动（见下一条），版本递增用于下一次预发布发布（`pre-release/v0.0.18`）。

## 0.0.17 — 2026-12-07

### 修复与加固（全量评审 T133–T194）

- 安全：guard 危险 `rm` 语义化判定（`~`/`$HOME`/`..`/`cd / && rm -rf *` 归二次确认）；安全/启动设置改为应用级 `scope` 并忽略 workspace 覆盖；符号链接 realpath 越界硬拦；图片按 base64 实际字节与 MIME 白名单校验；脏缓冲区命中的写盘必须审批并说明。
- 稳定性：session teardown 单飞与重启竞态、goal resume 失败回滚/评审可中止/跨窗口持久化、宿主桥本端兜底超时、rpc 背压未处理拒绝、subagent 定时器/缓冲帧保留、tile 级清理与代际、transcript 合成 id 单调化、会话标题剥离注入块。
- 体验：IME 合成态让路、diff/editor 面板响应绑定请求 id、自动批复只认 `Apply` 且后台不批、补全请求失效、多题单选 radio 分组、drawer 高度持久化、esc 优先级、ErrorBoundary。
- 能力外露（D30）：C2 脏缓冲区保护、C3/C4 `vscode_lsp` 只读导航 + rename/format 走 diff 审批与账本、C5 `vscode_terminal`（默认关、不可逆命令硬拒）。
- 其余全部 P3 硬化项（T162–T185）与硬化/测试补齐（T193–T194）。

### 新增

- **系统提示词面板（D31）**：视图标题栏新增动作（`navigation@4`，标题栏共五个；命令 `piBridge.showSystemPrompt`）在编辑器区打开**当前会话**的系统提示词：按 `get_messages` 的当前上下文 replay 所有 system 消息（`content` 追加、`sections` 按名补丁），分段展示并标明 replay 条数；可复制全文、复制 JSON、刷新。面板只读，不写盘、不注入对话。
- **VS Code 能力宿主桥（D30，C1）**：`-e dist/pi-bridge-vscode.js` 注册两个只读工具，并在每轮 idle 输入前注入一段现场摘要（诊断计数 / 焦点文件 / 脏文件 / 缩进·EOL·trim）。**默认开启**（所以升级即生效），关法是 `piBridge.vscodeToolsEnabled=false`（每次启动读，改完需重启 pi）。
  - `vscode_diagnostics`：直接读语言服务器报的诊断，不用跑构建，可按严重级/路径过滤、限量（默认 50、最多 200）。
  - `vscode_editor`：读焦点文件与选区（或可见编辑器列表）及范围内的诊断。
  - 宿主在**入队前**分流（不占对话框队列、不改 run 状态），结果 ≤ 64k 字符（超出截断标注），单次预算 10s。
  - 代价：摘要在发送路径上同步等宿主，宿主侧预算 1.2s；宿主不响应时两条兜底同时起算（pi `input` 侧给 500ms 余量、shim 看门狗 2s），最坏等 ~3.2s 后 fail-open 原样发送，不会无限等。
  - `piBridge.terminalToolEnabled` 是预置项：已出现在设置 UI，C5（`vscode_terminal`）上线前无效果。
- Copilot Chat 集成（逆向通道）：`@pi` 参与者与三个只读工具。
  - `@pi <问题>`：一次性只读 `pi` 进程（`read`/`grep`/`find`/`ls`），回答流式写入 Chat；结束时附「在 Pi Bridge 中继续」按钮。**需要 Chat 的 Session Target 选 `Local`**（默认的 Copilot harness 不支持 chat participants，上游已弃用）。
  - `#piSelection`：读取当前选区（空选中取光标行）+ 范围内的诊断。
  - `#piProblems`：不跑构建，直接读语言服务器报的工作区诊断，可按严重级/路径过滤。
  - `#piSubagent`：把只读探索委派给 `pi`（受 `piBridge.subagentEnabled` 控制，与 `pi_subagent` 共用角色与 32k 文本上限）。
  - 边界：Chat 里没有审批位置，所以**只读**；写盘、diff 与 `git` 撤销仍只在侧边栏。

### 工程

- 能力接入评估与设计：`docs/proposals/vscode-capabilities.md`。
- 每轮摘要只计诊断条数（不再为每条诊断构造对象）；摘要与工具、Add/Fix、引用选区共用同一份路径口径（工作区内相对 / `[external]` / `[untitled]`）。

### 修复

- VS Code 能力桥（D30）C1 评审 8 项（4 个 P1/P2 + 4 个 P3）：恢复旧会话后 `vscode_*` 工具重新注册并补回 `selectedTools`；只读工具不再进审批链（`otherApproval=confirm` 下不写提案、不弹卡；由本版本写入 guard 配置后生效，升级后需重启 pi 进程）；焦点在 Output/webview 时不再当成“选中的代码”（`vscode_editor` / `#piSelection` / Add-Fix / 「引用选区」共用同一份口径与路径写法）；关掉主开关后工具回“已关闭”而不是“能力不存在”；每轮摘要只数诊断、不再物化全部条目；摘要脏文件不再把绝对路径与虚拟文档塞给模型；文档收敛（`terminalToolEnabled` 未上线前无效、能力桥的预算与路径口径写入契约文档）。
- 子代理 shim 同步修掉一个同款 bug：旧版 pi 上 `getActiveTools()` 不可用时会用空数组覆盖激活集，恢复会话 + 开 `/pi-agent` 后主会话可能只剩 `pi_subagent`。
- 修「一直显示正在连接 pi、历史会话为空」：pi（1.7 与 1.8 同）把“两个扩展注册同名工具”当致命错误（load 阶段 → `exit(1)`），而用户自己装的 `pi-subagents` 扩展也注册 `pi_subagent` → `pi` 启动即退出。现在三个 `-e` shim 都**不在 load 阶段注册工具**（改到 `session_start` / 首轮前），并先用 `getAllTools().sourceInfo.path` 的 basename 判断同名工具是否已由**别的扩展**提供——是则让位（对方的工具照常可用）并写一行 stderr。升级后无需额外操作；装了同名扩展的用户会在 Output「Pi Bridge (pi)」看到一行让位提示。
- `#piSubagent` 的 `role` 改为自由字符串，`piBridge.subagentRoles` 里的自定义角色在 Chat 里也能用。

## 0.0.16 — 2026-12-03

本预发布只列 0.0.16 新增改动；0.0.13–0.0.15 的历史条目保持原样。破坏性变更保留指针，方便升级用户定位。

### 新增

- 问卷扩展 `ask_questions`：多题/选项/多选/自由输入，3 题以上为可回退向导。
- 设置面板去掉逐项保存按钮：修改即写入；需重启的 L2 项仍提示重启后生效。
- 输入框上方状态简化为「工作中 / 等待输入」两态，不再展示阶段、工具名与计时。
- 工具卡片（含输出区与子代理执行过程）默认全部折叠，运行中/失败也不主动展开。
- 主会话默认启用 `grep`/`find`/`ls`，并注入文件工具 guideline，降低模型用 bash 读写文件的倾向。
- 后台会话的写盘提案不再立即取消；shell 写入保护路径扩展到 `sed -i`/`cp`/`mv` 等。

### 修复

- 审批超时 toast 自动消失；运行中提示按实际键位显示；子代理运行中状态显示正在调用的工具。
- 审批设置保存后立即写 guard 配置；工作区覆盖时不再假装保存。

### 工程

- 预发布改为固定从 `pre-release/v<X.Y.Z>` 分支构建与发布；下一次换号稳定版发布后删除该分支。稳定版可从 `main` 或对应 tag 触发，但 tag 必须指向 HEAD。

### 破坏性变更

- 审批设置合并为每个工具一套模式；旧的 `autoApprove*` 布尔项已删除，迁移说明见 0.0.15。
- 删除 `piBridge.maxToolOutputLines`：工具卡片改为严格默认折叠，输出不再自动预览。

## 0.0.15 — 2026-12-03

### 工程

- 交付流程收紧：每次 commit 前必须用只读 subagent 审查最终暂存树，P0/P1/P2 当轮修完并在
  最终暂存树重跑四道门与 review；复审重复命中原项按阻断计；P3 可登记；直到某一轮没有未解决的 P0/P1/P2 才可提交；`subagentEnabled=false` 不是豁免。
- 新增工具使用红线 R14：禁止用 `bash` 替代 `read`/`edit`/`write`，`bash` 只用于测试、构建、git 与进程探测等命令操作。

### 破坏性变更

- 审批设置合并：删除 `piBridge.autoApproveWrite` / `autoApproveBash` / `autoApproveOther`，改用
  `editApproval` / `bashApproval` / `otherApproval` 的 `autoApprove` 档（保留提案并自动应用）。
  旧的 `true` 需改选对应枚举；`auto` 仍表示直接放行、不生成提案。

### 修复

- **恢复会话/改开关后 `pi_subagent` 不出现**：启动参数与 env 现在每次 start/restart 重新组装，
  `restartPi` 不再复用旧 argv；改 `goalEnabled`/`subagentEnabled` 后重启即生效。
- **早期消息被裁剪时没有常驻提示**：消息流顶部显示「已折叠更早的 N 条消息」，避免误以为工具卡片丢失。
- **`ask_user_question` 选「自定义答案」时输入框被整段问题/预览顶出视口**：扩展把问题、选项和
  preview 全部塞进 `input` 的 title；长标题现在只显示首行，其余折叠成「展开完整问题与选项」，
  输入框始终可见、可输入。

## 0.0.14 — 2026-12-02

### 修复

- **恢复已有会话时 `pi_subagent` 工具消失**：pi 会按 transcript 里记录的 system message 还原激活工具表，
  旧会话里没有这个工具，注册后也不会出现在工具表。shim 现在在 `session_start` 补 `setActiveTools`，
  并在 `before_agent_start` 把工具补进 `systemPromptOptions.selectedTools`（同时更新提示词与工具声明）。
  新会话不受影响；0.0.13 及更早的已恢复会话在升级后会恢复该工具。

## 0.0.13 — 2026-12-02

### 新增

- **TUI 内置命令的宿主补齐（D28，只做 RPC 可实现的两类）**：`/model` `/thinking` `/name` `/copy`
  `/session` `/export` `/fork` `/clone` `/resume` `/tree` `/import` `/settings` `/!!`；
  命令由宿主拦截执行，不把斜杠命令当消息发给 pi；`get_commands` 同名时 pi 优先
- `/session` 只读信息面板（名称/文件/模型/用量/上下文/进程）；`/export` 支持 HTML（RPC）与 JSONL（会话文件）；
  `/import` 校验 session 头 + cwd 不匹配确认；`/fork` `/clone` `/resume` `/tree` 复用历史/fork 面板
- `/model` `/thinking` 使用 QuickPick；`/name` InputBox；`!!` 走 `bash excludeFromContext`
- 会话替换（fork/clone/switch/import）统一清理：暂停 goal、取消待决对话框、重置账本/子代理/面板，并重拉命令

### 工程

- `docs/proposals/tui-commands.md` 落定；`/session` 面板 HTML 与 session 文件头校验抽成纯函数并单测
- R13 三轮只读 subagent 审查（19→6 次工具调用后无阻断项）

## 0.0.12 — 2026-12-02

### 新增

- **`/pi-goal`（实验性，默认关闭，需开启 `piBridge.goalEnabled` 并重启 pi）**：设置完成条件后跨轮推进到达成。命令通过 `-e` 每进程加载的命令 shim 注入 pi
  （`get_commands` 返回 `source:"extension"`，不安装、不写 pi 的安装/扩展/配置目录）；执行在宿主状态机
- **完成判定对齐 opencode**：每轮结束跑一次独立 `pi --print --no-tools` 评审进程，只看证据摘要并回
  一行 JSON（`done`/`continue`/`blocked`/`paused`）；干活的模型自称完成不算数
- **轮次预算**：`rounds` 自设置或 `resume` 起算，`piBridge.goalMaxRounds`（默认 50）兜底；
  同理由或无工具调用连续 3 轮判定"没进展"并暂停
- **目标横幅**：objective / 状态 / 轮次 / 暂停·继续·清除；`reason` 在 tooltip；kickoff 与续跑在消息流里折叠成一行

### 修复

- **全量审查（0.0.11）P1/P2 修复**：
  - guard 配置改为原子写；写失败发系统通知（不再静默退回旧安全策略）
  - `editApproval=auto` 也写只读提案：卡片 diff 可回看；撤销按 `existed` 归类，未跟踪旧文件不再被 `git clean` 删除
  - 审批账本与子代理单飞状态改为按会话隔离；切换会话同步 locale/settings/trust/git 并关闭旧面板
  - `webview/resync` 真正重发快照；`auto_retry_*` 触发 UI 更新；纯图片 prompt 可发送；空历史 replay 会清空旧消息树
  - 跨会话提案按 sessionId 读取并校验 toolCallId；关停前先回 `cancelled`；`agent_settled` 收尾流式节点
  - `/pi-goal` 评审使用会话自己的模型；状态行 chips 不再被隐藏
  - git 撤销拒绝 Windows 绝对路径/路径穿越/pathspec magic，并启用 `GIT_LITERAL_PATHSPECS`
  - toast 语义落地：只有 `transient` 自动消失；图片读取失败/旧候选/FileReader 竞态修复
- 工具卡片对 MCP / 扩展工具通用：MCP 只有 `structuredContent` 时退化为 JSON 输出（不再空白），
  摘要附首个字符串参数；历史重放同样保留 `toolCallId/toolName/isError/details`


- 主 agent 调用 `pi_subagent` 时，工具卡片现在保留在消息流里，并能展开「执行过程」
  （工具/参数/输出/文字）与「失败原因」；此前只显示报告正文，没有过程


- Markdown 现在渲染 GFM 表格：表头、分隔行对齐（左/中/右）、单元格行内格式、列数不齐自动补空；
  无分隔行的 `a | b` 文本仍按段落处理


- **开了自动批复后仍弹出带 Apply 的 diff 面板**：自动批复判定提前到打开面板之前，成功即不再开面板
  （写入卡片仍可「审阅 diff ↗」）；未自动批复时不变。OutputChannel 会记录 skip 原因
- **安装/更新扩展后写设置报「没有注册配置」**：设置面板不再抛原始错误，而是提示"窗口注册表还是旧的"
  并给出「重载窗口」按钮（仍失败则完全退出重开 VS Code）
- **危险 shell 选「运行」后卡片误显示「已拒绝」**：`Run` / `Run anyway` 现在映射为「已批准」；
  shell 审批的 `Apply`（无文件提案）也显示「已批准」，写入审批仍显示「已应用」

### 新增（实验性）

- **`/pi-agent`（默认关闭，需开启 `piBridge.subagentEnabled` 并重启 pi）**：一次性只读子代理
  （`--tools read,grep,find,ls`），单飞、120s 超时（`piBridge.subagentTimeoutMs`）、可取消；
  结果以卡片进消息流，**不自动进主会话上下文**，需要时点「发给 pi」手动回注
- **主 agent 的 `pi_subagent` 工具**（同一开关）：模型可主动调用只读子代理，结果作为工具结果回到当前轮
  （回给模型的文本上限 32k 字符，超出截断并标注，避免挤爆上下文）
- **子代理角色**：内置 `explore` / `review` / `test`，可用 `piBridge.subagentRoles` 覆盖
  （title / instructions / tools，工具强制收窄到只读集）；`/pi-agent --role <id> <任务>`

- **子代理可见性**：`/pi-agent` 改为 `pi --mode rpc` 采集执行过程——**运行中直接铺开**「执行中 · 已完成 N 步」
  （约 250ms 刷新），结束后折叠可回看；失败原因改为结构化 `agentError`（stderr / 退出码 / 超时），
  且只把助手文本当结论，`toolResult` 的文件内容不会再冒充输出
- 子代理超时 `piBridge.subagentTimeoutMs` 支持 `0`（不超时）；过程区可「查看/隐藏」，
  工具调用按普通工具卡片渲染，文字按 Markdown 渲染
- 子代理审查修复：trace 超过 120 步后下标错位（可能崩溃并卡住单飞锁）、
  stdin EPIPE、退出后重复 kill、超时错误绕过 32k 上限、自动批复对 shell 回错值、
  审批标记大小写漂移、结束后过程未自动折叠
- 子代理设置统一 `subagent` 前缀：`subagentEnabled` / `subagentTimeoutMs` / `subagentRoles`
  （旧 `agent*` 键不再读取，需在设置里改过来）
- 修：宿主侧的 `Math.max(5000, …)` 把 `0` 改成了 5s（"timed out after 5s"）；
  统一走 `resolveSubagentTimeout`（0 保持 0，负数回退默认）

### 工程

- 新增 `docs/proposals/tui-commands.md`：TUI 内置命令的宿主补齐方案（只做 RPC 可实现的 1/2 类，含逐命令实现、冲突策略、会话替换重建与分期）


- 新增交付流程红线 R13：每次 commit 前用只读 subagent 审查本次 diff，修完回归并复审至无未解决问题（0.0.15 在此基础上收紧为最终暂存树、P0/P1/P2 当轮清零、`subagentEnabled=false` 不是豁免）
  （`docs/engineering.md §4.1`），结论与证据写进 TODO 板

- 命令 shim 与 guard 一样以 `-e` 显式注入，缺失时只降级为"命令不进补全"
- 评审提示词对 objective 做 4000 字上限与 `<untrusted_objective>` 转义（opencode 同款）
- 目标写入用 `id/updatedAt/status` CAS，评审期间的用户 pause/clear 不会被旧结果覆盖

## 0.0.7 — 2026-12-01

（0.0.6 是未发布的 hotfix tag，内容并入本版。）

### 新增

- **图标重做**：去掉桥拱，只留加粗的像素 π。主图标 16px 像素块（横梁/腿 32px 粗、块间 1px 视觉分界、
  每块白→淡蓝渐变），活动栏图标与主图标同构（3px 单元、纯单色 mask）

### 修复

- **消息流不再承载系统通知**：崩溃、协议失步、重试最终失败、撤销失败、设置写入失败、`allowUnsafe`
  提醒都改走 **VS Code 系统通知 + OutputChannel**；一次性确认与非阻塞失败留给 webview toast；
  诊断细节只进 Output。消息流里只剩对话内容（`ui-and-state.md §6.3` 已重写为四个出口）
- **「已丢弃最早的 N 条消息」不再常驻**：改为一次性 toast（裁剪按 200 条一批，不会逐条弹）
- 重试条倒计时归零后显示「正在重试」，不再显示 `0s 后重试`（0.0.6 hotfix 内容）
- `piBridge.extensionUiNotices` 语义澄清：控制是否额外弹界面内 toast（原来写的是"写入会话流"）

### 工程

- dev 工具链一次性升级：Vitest 3→5、Vite 6→7、@vitejs/plugin-react 4→5、@types/node 20→22、
  esbuild 0.24→0.28；`npm audit` 从 6 条（含 2 critical）降到 2 条（仅 vsce 的 minimatch）
- 编辑器快捷入口补 6 条宿主路径用例；新增干净环境安装冒烟 `npm run smoke:installed`
- CI 增加运行时依赖漏洞门（`npm audit --omit=dev`）与 README 命令表守卫；
  失败用例打成 annotation，不必登录也能定位
- 第四轮代码审查：修掉空 diff 面板、只读面板迟到回包、快速修复诊断来源、等待时空转等 4 个问题
- 清掉 16 个未引用的 i18n key；`docs/todo.md` 表格列数修正

## 0.0.6 — 2026-12-01

hotfix（补丁版本）：重试条倒计时归零后仍显示「0s 后重试」，改为「正在重试」。

### 新增（实验性）

- **`/pi-agent`（默认关闭，需开启 `piBridge.subagentEnabled` 并重启 pi）**：一次性只读子代理
  （`--tools read,grep,find,ls`），单飞、120s 超时（`piBridge.subagentTimeoutMs`）、可取消；
  结果以卡片进消息流，**不自动进主会话上下文**，需要时点「发给 pi」手动回注
- **主 agent 的 `pi_subagent` 工具**（同一开关）：模型可主动调用只读子代理，结果作为工具结果回到当前轮
  （回给模型的文本上限 32k 字符，超出截断并标注，避免挤爆上下文）
- **子代理角色**：内置 `explore` / `review` / `test`，可用 `piBridge.subagentRoles` 覆盖
  （title / instructions / tools，工具强制收窄到只读集）；`/pi-agent --role <id> <任务>`

- **子代理可见性**：`/pi-agent` 改为 `pi --mode rpc` 采集执行过程——**运行中直接铺开**「执行中 · 已完成 N 步」
  （约 250ms 刷新），结束后折叠可回看；失败原因改为结构化 `agentError`（stderr / 退出码 / 超时），
  且只把助手文本当结论，`toolResult` 的文件内容不会再冒充输出
- 子代理超时 `piBridge.subagentTimeoutMs` 支持 `0`（不超时）；过程区可「查看/隐藏」，
  工具调用按普通工具卡片渲染，文字按 Markdown 渲染
- 子代理审查修复：trace 超过 120 步后下标错位（可能崩溃并卡住单飞锁）、
  stdin EPIPE、退出后重复 kill、超时错误绕过 32k 上限、自动批复对 shell 回错值、
  审批标记大小写漂移、结束后过程未自动折叠
- 子代理设置统一 `subagent` 前缀：`subagentEnabled` / `subagentTimeoutMs` / `subagentRoles`
  （旧 `agent*` 键不再读取，需在设置里改过来）
- 修：宿主侧的 `Math.max(5000, …)` 把 `0` 改成了 5s（"timed out after 5s"）；
  统一走 `resolveSubagentTimeout`（0 保持 0，负数回退默认）

### 修复

- 自动重试条的倒计时归零后，文案从 `0s 后重试` 改为「正在重试」，避免看起来像卡住
  （补 `retry.attempting` 文案与界面用例）

## 0.0.5 — 2026-12-01

稳定版（0.0.4 是 pre-release）。

### 新增

- **MCP / 未知工具可进审批链**（F03）：新设置 `piBridge.otherApproval`（`off` 默认 / `confirm`）。
  `confirm` 时生成无文件 diff 的提案，卡片显示工具名与参数摘要；配合 `autoApproveOther` 可自动批复
- **审批后回看 diff**（F01）：`edit`/`write` 卡片结束后有「查看 diff ↗」，按 `toolCallId` 读 spool，
  用只读面板打开同一份提案（无 Apply/Reject/评论）；提案过期（24h）时有明确提示
- **队列条列出全部排队消息**：steering 在前、followUp 在后，每行带标签；头部是分组计数 + 清空；
  超过 5 行在列表内滚动

### 新增（实验性）

- **`/pi-agent`（默认关闭，需开启 `piBridge.subagentEnabled` 并重启 pi）**：一次性只读子代理
  （`--tools read,grep,find,ls`），单飞、120s 超时（`piBridge.subagentTimeoutMs`）、可取消；
  结果以卡片进消息流，**不自动进主会话上下文**，需要时点「发给 pi」手动回注
- **主 agent 的 `pi_subagent` 工具**（同一开关）：模型可主动调用只读子代理，结果作为工具结果回到当前轮
  （回给模型的文本上限 32k 字符，超出截断并标注，避免挤爆上下文）
- **子代理角色**：内置 `explore` / `review` / `test`，可用 `piBridge.subagentRoles` 覆盖
  （title / instructions / tools，工具强制收窄到只读集）；`/pi-agent --role <id> <任务>`

- **子代理可见性**：`/pi-agent` 改为 `pi --mode rpc` 采集执行过程——**运行中直接铺开**「执行中 · 已完成 N 步」
  （约 250ms 刷新），结束后折叠可回看；失败原因改为结构化 `agentError`（stderr / 退出码 / 超时），
  且只把助手文本当结论，`toolResult` 的文件内容不会再冒充输出
- 子代理超时 `piBridge.subagentTimeoutMs` 支持 `0`（不超时）；过程区可「查看/隐藏」，
  工具调用按普通工具卡片渲染，文字按 Markdown 渲染
- 子代理审查修复：trace 超过 120 步后下标错位（可能崩溃并卡住单飞锁）、
  stdin EPIPE、退出后重复 kill、超时错误绕过 32k 上限、自动批复对 shell 回错值、
  审批标记大小写漂移、结束后过程未自动折叠
- 子代理设置统一 `subagent` 前缀：`subagentEnabled` / `subagentTimeoutMs` / `subagentRoles`
  （旧 `agent*` 键不再读取，需在设置里改过来）
- 修：宿主侧的 `Math.max(5000, …)` 把 `0` 改成了 5s（"timed out after 5s"）；
  统一走 `resolveSubagentTimeout`（0 保持 0，负数回退默认）

### 修复

- **自动批复快捷开关点了没反应**：宿主消息白名单漏了 `auto-approve/set`（顺带漏了
  `tool/thumbnail/request` 与 `tool/open-diff`，导致缩略图与「查看 diff」也不生效）。
  新增 `test/webview-messages.test.ts`：用映射类型强制每个 `WebviewToHost` 种类都要有样例，
  新增消息忘了放行会编译失败
- **重试条在重试成功后有时不消失**：此前只等 `auto_retry_end`；现在开始/结束都收敛到
  `SessionViewModel`，`agent_start` / `auto_retry_end` / `agent_settled` / `message_start`
  任一到达即清（失败仍保留 `finalError`）
- **重试条的「停止重试」在窄宽度下被挤成竖排**：按钮改用独立样式（不收缩、不换行），重试条允许换行
- **新建文件的 diff 显示成「已截断」**：`before=null` 被误判成读不到内容；审批与回看两条路径统一走
  `diffFileFromProposal`，新建文件按空基线计算

### 工程

- 修复自动 CI 长期红：bench 时间阈值改为 `max(3x, 5ms)`（微基准不再受共享 runner 噪声影响）；
  Windows 测试的路径断言改用 `relative`/`resolve`、临时 git 仓库显式关闭 `core.autocrlf`
- CI 失败时把失败用例写成 annotation，不必登录也能定位

## 0.0.4 — 2026-12-01

以 **pre-release** 发布（紧急修复发布链问题；同一版本号不会再作为稳定版发布，下一个稳定版是 0.0.5）。
0.0.3 的 tag 建了但从未发布成功，已删除，内容并入本版。


### 新增

- 编辑器快捷入口（参考 Cline）：右键 **Add to Pi Bridge** 把选中代码 + 附近诊断追加到输入框（不发送）；
  快速修复（`Ctrl/Cmd+.`）里始终有 Add，范围有诊断时多一条 **Fix with Pi Bridge**（直接发送修复请求）

## 0.0.3 — 2026-12-01

稳定版（0.0.2 是同一批回归的 pre-release）。

### 新增

- **远程工作区正式支持**（SSH / devcontainer / Codespaces）：声明 `extensionKind: ["workspace"]`，
  扩展装在远端、跑在远端扩展宿主，`pi` 装在远端；导出文件改为资源管理器定位；状态抽屉新增「环境」行
- **危险 shell 命令改为审批**：命中危险模式或写入受保护路径时不再直接拒绝，卡片显示命令与命中规则，
  可选「运行 / 编辑后运行 / 拒绝」；不可逆的根目录 `rm` 需要二次确认。编辑后运行会重新过一遍策略
- **自动批复**（参考 Cline）：`autoApproveWrite` / `autoApproveBash` / `autoApproveOther` 三个开关，
  默认全关、不设次数上限；输入框上方有快捷开关，与设置面板写同一份配置
- **working 行**：运行中在输入框上方显示 spinner + 阶段（思考 / 调用工具 / 压缩 / 重试）+ 已运行时长；
  等你回答时变静止点与警示色（TUI 的 working 文案在 RPC 下拿不到，阶段由事件合成）
- **工具卡片缩略**：`read` 前 3 行、`edit` 的 `−old` / `+new`、`write` 的内容前 3 行；目标是图片时显示缩略图
  （按需由宿主读取，仅限工作区内 ≤400KB 的图片）
- **排队快捷键可配**：`piBridge.queueModifier` 选 `alt` 或 `mod`（⌘/Ctrl）；发送键本身是 ⌘/Ctrl+Enter 时自动退回 Alt

### 新增（实验性）

- **`/pi-agent`（默认关闭，需开启 `piBridge.subagentEnabled` 并重启 pi）**：一次性只读子代理
  （`--tools read,grep,find,ls`），单飞、120s 超时（`piBridge.subagentTimeoutMs`）、可取消；
  结果以卡片进消息流，**不自动进主会话上下文**，需要时点「发给 pi」手动回注
- **主 agent 的 `pi_subagent` 工具**（同一开关）：模型可主动调用只读子代理，结果作为工具结果回到当前轮
  （回给模型的文本上限 32k 字符，超出截断并标注，避免挤爆上下文）
- **子代理角色**：内置 `explore` / `review` / `test`，可用 `piBridge.subagentRoles` 覆盖
  （title / instructions / tools，工具强制收窄到只读集）；`/pi-agent --role <id> <任务>`

- **子代理可见性**：`/pi-agent` 改为 `pi --mode rpc` 采集执行过程——**运行中直接铺开**「执行中 · 已完成 N 步」
  （约 250ms 刷新），结束后折叠可回看；失败原因改为结构化 `agentError`（stderr / 退出码 / 超时），
  且只把助手文本当结论，`toolResult` 的文件内容不会再冒充输出
- 子代理超时 `piBridge.subagentTimeoutMs` 支持 `0`（不超时）；过程区可「查看/隐藏」，
  工具调用按普通工具卡片渲染，文字按 Markdown 渲染
- 子代理审查修复：trace 超过 120 步后下标错位（可能崩溃并卡住单飞锁）、
  stdin EPIPE、退出后重复 kill、超时错误绕过 32k 上限、自动批复对 shell 回错值、
  审批标记大小写漂移、结束后过程未自动折叠
- 子代理设置统一 `subagent` 前缀：`subagentEnabled` / `subagentTimeoutMs` / `subagentRoles`
  （旧 `agent*` 键不再读取，需在设置里改过来）
- 修：宿主侧的 `Math.max(5000, …)` 把 `0` 改成了 5s（"timed out after 5s"）；
  统一走 `resolveSubagentTimeout`（0 保持 0，负数回退默认）

### 修复

- 自动批复不再接管危险命令提案：此前会把「运行 / 编辑后运行 / 拒绝」的提案误回 `Apply`，
  导致命令被 block，卡片却标成「自动应用」
- 编辑后运行的命令执行前重新过策略（最多回环 3 次），不再成为绕过策略的后门
- 进程崩溃时收回运行态：working 行不再一直转、发送按钮不再停在「停止」
- 状态行在没有 `stats` 时也显示运行态（此前冷启动第一次运行可能完全看不到状态）

### 工程

- 修发布流水线产物不洁净：冒烟用的 VS Code 被解压到仓库目录（`.vscode-linux/`），
  `vsce publish` 现场重打包时把它们打了进去（市场警告 3227 files / 696 JS）。
  现在解压到 `$RUNNER_TEMP`、发布改用 `--packagePath` 发已审计的 vsix，
  `check:package` 增加 40 个文件的硬上限；pre-release 走 `vsce package --pre-release` 打包（否则发布被拒）

- 取消 nightly 冒烟，改到 `publish.yml`：发布前自动下载 VS Code + xvfb 跑 `smoke:vscode`，
  失败即中止发布（入参 `run_smoke=false` 可跳过）；自动 CI 仍只覆盖 `main` 与 `release/**`
- 修复 `npm run smoke:vscode` 在 macOS 上不可用（CLI 壳路径 + 参数形式 + 轮询结果文件）
- bench 基线随 guard 体积增长（30.5KB → 37.7KB）更新，仍在 256KB 预算内

### 文档

- 市场页 README 重写（英文）+ 中文版：安装、环境要求、配置、命令与快捷键、安全与隐私、已知限制、排障、
  反馈与提 issue；不贴原型图，界面截图只用真实截图
- 原型、状态面、设置映射随功能同步（working 行、缩略、自动批复、危险命令审批、远程工作区）

## 0.0.2 — 2026-12-01

以 **pre-release** 形式发布（同一版本号不会再作为稳定版发布；下一个稳定版是 0.0.3）。


### 文档

- 重写市场页 README（英文），新增中文版 `README.zh-CN.md`：安装、环境要求、配置、命令与快捷键、
  安全与隐私、已知限制、排障；附反馈 / 提 issue 入口（含需要提供的信息与脱敏要求）
- `package.json` 描述改为英文，补充关键词与 gallery banner

### 工程

- 修复 `npm run smoke:vscode` 在 macOS 上不可用：改用 app 包内的 CLI 壳、参数改空格分隔、
  改为轮询结果文件而不是等子进程退出（实测 activate 48ms）

### 新增

- 输入框支持 `↑↓` 浏览历史：光标在开头时 `↑` 调出上一条已发送消息，`↓` 往回翻，翻过最新一条恢复原草稿；
  浏览中 `Esc` 退出并还原草稿（不中止运行）。历史取自本会话 transcript（去重、最多 100 条），不额外落盘

- 扩展交互新增多选 checkbox 形态：`ask_user_question` 在 RPC 下把多选题降级成 `input`（要用户手打 `1,3`），
  客户端识别该形态后渲染 checkbox 行 + 自定义答案框，勾选结果仍拼回 `"1,3"` 回包（扩展零改动）
- 工具调用自动批复（参考 Cline）：`piBridge.autoApproveWrite` / `autoApproveBash` / `autoApproveOther`
  三个开关（默认全关，不设次数上限）。开启后 guard 仍照常生成提案，宿主直接回 `Apply`，
  因此 diff、`git` 撤销与卡片审计全部保留；扩展自己的确认/输入/编辑器请求**永不**自动批复。
  设置面板可即时切换，状态抽屉显示当前策略，卡片显示「自动应用」

### 新增（实验性）

- **`/pi-agent`（默认关闭，需开启 `piBridge.subagentEnabled` 并重启 pi）**：一次性只读子代理
  （`--tools read,grep,find,ls`），单飞、120s 超时（`piBridge.subagentTimeoutMs`）、可取消；
  结果以卡片进消息流，**不自动进主会话上下文**，需要时点「发给 pi」手动回注
- **主 agent 的 `pi_subagent` 工具**（同一开关）：模型可主动调用只读子代理，结果作为工具结果回到当前轮
  （回给模型的文本上限 32k 字符，超出截断并标注，避免挤爆上下文）
- **子代理角色**：内置 `explore` / `review` / `test`，可用 `piBridge.subagentRoles` 覆盖
  （title / instructions / tools，工具强制收窄到只读集）；`/pi-agent --role <id> <任务>`

- **子代理可见性**：`/pi-agent` 改为 `pi --mode rpc` 采集执行过程——**运行中直接铺开**「执行中 · 已完成 N 步」
  （约 250ms 刷新），结束后折叠可回看；失败原因改为结构化 `agentError`（stderr / 退出码 / 超时），
  且只把助手文本当结论，`toolResult` 的文件内容不会再冒充输出
- 子代理超时 `piBridge.subagentTimeoutMs` 支持 `0`（不超时）；过程区可「查看/隐藏」，
  工具调用按普通工具卡片渲染，文字按 Markdown 渲染
- 子代理审查修复：trace 超过 120 步后下标错位（可能崩溃并卡住单飞锁）、
  stdin EPIPE、退出后重复 kill、超时错误绕过 32k 上限、自动批复对 shell 回错值、
  审批标记大小写漂移、结束后过程未自动折叠
- 子代理设置统一 `subagent` 前缀：`subagentEnabled` / `subagentTimeoutMs` / `subagentRoles`
  （旧 `agent*` 键不再读取，需在设置里改过来）
- 修：宿主侧的 `Math.max(5000, …)` 把 `0` 改成了 5s（"timed out after 5s"）；
  统一走 `resolveSubagentTimeout`（0 保持 0，负数回退默认）

### 修复

- 窄侧边栏（拖到 ~200px）不再出现文字错位与组件互挤：工具卡头部改两行、状态行/队列条/对话框按钮
  允许换行、模型与 thinking 下拉收窄让出发送按钮、长路径与状态值折行、280px 以下隐藏提示语与「打开」标签

- 扩展请求到达不再往消息流里追加一行「收到扩展请求」：此前每处理一个请求就永久留一行，
  长会话会积成噪声；待决状态现在只由卡片、头部「还有 N 个」与视图标题栏 badge 表达
- 正文/代码/工具输出等可复制内容显式声明可选，避免宿主样式把整块文字关掉
- 按钮、chip、pill、计数与标题等 chrome 不再被拖蓝；禁用按钮指针改为 `not-allowed`，
  可点元素统一 `pointer`，可复制文本 `text`
- 工具卡片去噪：删掉「原始参数」折叠区；`read`/`write`/`edit` 不再把文件内容或 "ok"
  铺进卡片（失败时才显示错误文本）；折叠控件从裸 `+N` 改成「展开 N 行 / 收起」；
  摘要（路径/命令）可选中复制；失败输出用错误色
- 切换会话、分叉、撤销、设置保存、图片/选区限制、shell 取消、模型能力提示等 17 类
  「动作确认」提示统一改为一次性 toast（8s 自动消失），消息流只保留错误、数据裁剪、
  交互超时/取消、导出路径与安全告警

## 0.0.1 — 2026-12-01

首个可安装版本（M1–M4 完成，M5 收尾中），已上架 Marketplace：
<https://marketplace.visualstudio.com/items?itemName=khChen.pi-bridge>
（同一版本号先以 pre-release 发布，随后发布 stable，两者内容一致。）

首次使用前需要 `pi` 本体：`npm i -g @earendil-works/pi-coding-agent`，并在终端完成 `pi auth login`；
已知限制见 README。

### 对话

- 参考 Cline：容器标题固定为 Pi Bridge（辅助栏 tab 与标题栏共用），视图名为空避免 ":"，
  历史/新建/重启/设置走 view/title；webview 首行直接是消息流
- 运行态与扩展 chips 合并到输入框下方状态行；待处理数量用视图标题栏 badge

- 助手消息渲染 Markdown（标题/列表/引用/分隔线/行内粗斜体与代码/链接），仍为白名单实现
- 输入提示（Enter/⌘Enter）移到输入框上方
- 上下文用量移到输入框下方状态行：环形图标 + `used/window`（如 `205k/1M`），≥70% 警告、≥90% 危险色

- 输入区改为 Copilot 式单容器：上下文 pill、文本域、📎 附件按钮、@、/、模型/thinking、发送按钮同处一框
- 空会话显示当前目录的最近会话（名称/模型/时间）与「＋ 新建会话」

- 侧边栏单一消息流：流式文本、思考折叠、代码块、工具卡片（read/bash/edit/write/search/MCP/未知兜底）
- 发送 / 中止 / 运行中 steer / follow-up / Esc 清队列并中止
- `!` shell 直通：流式输出进 bash 卡片，策略与 guard 共用（`rm -rf /…` 默认拦截）
- `@` 文件补全、`/` 命令透传、选区引用、截图粘贴（单条最多 4 张 / 单张 5MB）
- `set_editor_text` 有草稿时先确认（覆盖 / 追加 / 取消）

### 审批与撤销

- `pi-guard` 注入 pi 进程：路径越界 / 受保护 glob / 危险 shell 硬拦截；异常一律 fail-safe block
- 提案落盘 + 审批卡 + 编辑器区 diff 面板（unified hunk、文件 rail、Apply/Reject/Apply all）
- 行内驳回评论作为模型看到的拒绝原因；关闭面板不取消请求
- `editApproval`（preview/auto/perTool）与 `bashApproval`（deny-dangerous/confirm/auto）热更新
- `git restore` / `git clean` 撤销，非 git 仓库禁用并提示；工具卡片显示审批结果
- 工作区未信任黄条

### 会话与设置

- 历史面板：近会话列表（名称/模型/token/时间）、可视 fork 树、fork/clone、重命名、导出 HTML、压缩
- 切换会话 = 新进程 + `--session`，消息重放
- 设置面板：C 层即时生效、L2 启动参数（提示重启）、L1 指向输入区、L3 打开 pi settings.json
- 自动重试条（次数/倒计时/停止）
- 多会话进程池：切换会话复用进程，后台 LRU（`maxIdleProcesses`）与空闲回收（`idleTimeoutMs`）
- 发送快捷键（Enter / ⌘Ctrl+Enter）、完成通知策略、扩展交互形态与抽屉高度、自动压缩/重试开关

### 模型与状态

- 输入区动作行的模型 / thinking 下拉（L1 即时生效），`⌥⌘M` / `⌥⌘T` 循环
- 头部上下文占用、状态行、按需状态抽屉、队列条、压缩/中止分隔条
- 诊断日志仅调试启用（Development / `PI_BRIDGE_DIAGNOSTICS=1`；启动器 `--trace`）

### 工程

- `npm run typecheck / lint / test / build / bench / smoke:vscode`
- 体积预算：extension ≤ 1.5MB、webview gzip ≤ 400KB、guard ≤ 256KB
