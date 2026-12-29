# ROADMAP 与验收标准

> 原则：**每个里程碑结束都必须是一个可安装、可演示、不会让用户丢失数据的扩展**。
> 验收标准写成可勾选的、能被第三方复现的步骤；「看起来能用」不算通过。
>
> 勾选口径：逐项状态与可复现证据以 `docs/todo.md` 为准（R11）；`- [x]` 只标已有自动化/可复现证据的项，
> 未勾项中含人工验收项（`docs/todo.md` M01–M04、M09、M10、M12、M13），不代表功能未实现。

---

## M1 · 最小对话闭环

**目标**：从零到“能跟 pi 聊起来并且看得见工具在干什么”。

### 交付物

> 状态：代码已落地。标 ✅ 的项由 `npm run typecheck && npm run lint && npm run test && npm run build` 覆盖；
> 真实链路由两组冒烟验证：`PI_BRIDGE_LIVE=1 npx vitest run test/live-session.test.ts`（prompt→工具卡片，
> 以及 confirm/select/input/editor/notify 往返）与 `npm run smoke:vscode`（视图容器/命令/激活）。
> 验收清单里的视觉与键盘操作仍需人工过一遍；`test/fixtures/pi-extensions/ui-probe.ts` 提供逐项触发入口。

- ✅ 扩展骨架：`package.json`（`name: pi-bridge`、`displayName: Pi Bridge`、view container + webview view + 命令）、esbuild + Vite 构建、tsconfig 三份。
- ✅ `rpc/framing.ts`、`rpc/records.ts`、`rpc/client.ts`、`rpc/supervisor.ts`。
- ✅ 侧边栏 webview：头部（会话名/上下文）、输入区动作行（模型/thinking/停止/发送）、消息流（用户/助手/思考折叠/代码块）、工具卡片（只读）、状态行。
- ✅ `transcript.ts` 归约器 + 宿主侧 16ms 合并补丁（webview 逐帧渲染）。
- ✅ `extension_ui`：9 种方法全部可用。M1 统一用内联卡形态（`select` 列表、`editor` 文本域），抽屉与编辑器面板形态在 M2 升级。
- ✅ 状态栏指示器 + 两个 OutputChannel + 引导页（pi 未安装 / 握手失败 / 启动失败 / 无工作区）。
- ✅ 真实 pi 输出 fixture：`test/fixtures/rpc/pi-1.7.0-bash-ls.jsonl`（已净化家目录与用户名，可重复录制）。

### 验收标准

- [x] `npm run typecheck && npm run lint && npm run test && npm run build` 全绿。
- [x] `package.json` 命名符合 `AGENTS.md §1.1`：`name` = `pi-bridge`、`displayName` = `Pi Bridge`、命令与配置全部 `piBridge.` 前缀、视图容器 id 为 `piBridge`。
- [ ] 在干净环境（无 pi）打开侧边栏 → 显示引导页与安装命令，不出现红色异常栈。
- [ ] 安装 pi 后点击「重新检测」→ 进入可用状态，输入区动作行显示真实模型名。
- [ ] 发送 “列出当前目录的文件” → 文本逐字流式出现，`bash`/`ls` 工具卡片在对应位置出现并显示输出。
- [ ] 运行中点击 ■ → 被中止的消息标记“已中止”，输入框恢复可用，不出现卡死。
- [ ] 关闭并重开侧边栏 → 历史消息仍在（从 extension host 的 VM 重放，不重跑模型）。
- [ ] 启动预算达标：`activate` ≤ 80ms，打开侧边栏到可输入 ≤ 1.2s（三次冷启动中位数）。
- [x] 体积预算达标：`dist/extension.js` ≤ 1.5MB，webview gzip ≤ 400KB（`npm run build` 内 `check:size` 强制）。
- [x] `framing` 单测包含 `U+2028` 用例并通过。
- [x] 录制真实 pi 输出的 fixture 回放后，VM 快照与实时运行一致（`test/transcript.test.ts`；实时链路另由 `PI_BRIDGE_LIVE=1` 冒烟验证）。
- [ ] 用一个最小测试扩展触发 `confirm` → 侧边栏弹出确认条，选「是」后扩展日志收到 `true`，选「否」收到 `false`。
- [ ] 该扩展触发 `notify` → info/warning 以原生自动消失消息呈现（不常驻通知中心），error 常驻；同一文案 10s 内不重复弹（D33）。

**不含**：`@` / `/` / 审批 / diff / 历史 / 设置面板；交互层的抽屉、编辑器面板与 `set_editor_text` 的"先确认再覆盖"细化在 M2。

---

## M2 · 上下文与命令

**目标**：把“怎么把上下文喂给模型”和“怎么调用命令”做完。

### 交付物

> 状态：输入、上下文与能力控制已落地（✅，含单测与真实 pi 冒烟）；交互层三形态与状态面仍在进行。

- ✅ 上下文：`core/completions.ts`（`@` 文件补全的排序/截断）、`views/file-index.ts`（`findFiles` 索引）、
  `core/prompt-builder.ts`（选区代码块 + 图片上限）与 webview `Composer`（粘贴/拖拽图片）。
- ✅ `Composer`：上下文 pill、自动增高、`/` 与 `@` 补全弹层（同一弹层按触发切换，键盘 ↑↓ / Tab / Esc）。
- ✅ `core/slash.ts`：`get_commands` 透传；本地命令 `/new` `/stop` `/compact`（导出留到 M4）。
- ✅ 队列：`queue_update` 渲染、运行中 Enter = steer / Alt+Enter = follow-up、Esc = `clear_queue` + `abort` 并回填文本；
  队列条支持一键清空并回填（不清除运行状态）。
- ✅ `set_editor_text`：空输入框直接写入；有草稿时弹「覆盖 / 追加 / 取消」确认，写入后标记「来自扩展」。
- ✅ 消息面：用户消息显示图片张数（base64 不进 VM）；压缩结束后强制刷新一次统计，头部上下文百分比即时更新。
- ✅ `!` shell 直通：带 `id` 调 `bash`，`bash_execution_update` 流式追加到 bash 卡片，输出进入 pi 上下文；
  空命令与"带 pill 的 shell"给出明确提示。
- ✅ 模型与 thinking 下拉（L1 即时生效），`⌥⌘M` / `⌥⌘T` 循环快捷键（`focusedView == piBridge.chat`）。
- ✅ `get_commands` / `get_available_models` / `get_available_thinking_levels` 的能力探测与禁用逻辑。
- ✅ 交互层三形态落地：短 `select` / `confirm` / `input` 用内联卡；长 `select` 按 §5.2 自动升格为
  可拖拽抽屉（30–80%、底部固定动作、键盘）；`editor` 进编辑器区 WebviewPanel（关闭面板不取消请求，草稿保留）。
- ✅ 状态面：输入区动作行（模型/thinking）、头部状态点、状态行、按需展开的状态抽屉（会话/模型/tokens/进程/能力/已加载命令）、队列条、压缩分隔条。
  ✅ 重试条（M4 交付）与待审批计数（视图标题栏 `view.badge` + 状态栏，`views/sidebar.ts`）均已落地。

### 验收标准

- [ ] 输入 `@` 弹出文件列表，`Tab` 补全为 `@src/a.ts`，发送后**文本里是 `@src/a.ts`**（未被扩展内联成全文）。
- [ ] 在编辑器选中 10 行 → 命令「引用选区」→ 输入框出现选区 pill → 发送后模型消息里出现带 `path=` / `lines=` 的代码块。
- [ ] 截图后 `⌘V` → 出现图片 pill → 发送后 `prompt` 记录含 `images` 数组（用假 pi 断言）。
- [ ] 输入 `/` 列出 `get_commands` 返回的命令，按 `source` 分组标注；选中后按 `prompt{message:"/name"}` 发出。
- [ ] 运行中 Enter → 走 `steer` 且 `queue_update` 立刻反映；`⌥Enter` → `follow_up`。
- [ ] 运行中按 Esc → 队列文本回到输入框，运行被中止。
- [ ] 模型下拉显示 `get_available_models` 的全部模型，切换后 `get_state.model` 与输入区下拉一致。
- [ ] 选中不支持 thinking 的模型 → thinking 控件禁用且提示原因，不弹红条。
- [ ] 一条消息含 5 张图片 → 第 5 张被拒绝并明确提示上限。
- [ ] 用 pi 官方示例扩展（`examples/extensions/rpc-demo.ts`）逐项跑完 `rpc-adapter.md §5.8` 的 14 条清单，全部通过。
- [ ] 3 个短选项走内联卡、8 个带描述的选项自动升格为抽屉；两者连续到达时不重叠、`id` 不串台。
- [ ] 侧边栏隐藏时到达的交互，重开后仍可回答，pi 未因超时退出。
- [ ] 杀掉 pi 进程 → 所有 pending 交互变「已取消」，UI 可新建会话。
- [ ] `status-surfaces.md §2` 表中 27 项状态，除标注"不显示"的外全部在对应用户在场景里可查；`contextUsage` 为 `null` 时显示 `—` 而不是 `0%`。
- [ ] 状态刷新符合 §3 节流：运行中 `get_session_stats` 每 2s 最多一次，`message_update` 不触发任何 RPC 读取。
- [ ] 流式渲染 ≥ 50fps（单条 5000 字符），RPC 调用计数埋点显示 `get_session_stats` ≤ 0.5 次/秒。

---

## M3 · 写入审批与撤销

**目标**：安全地让 agent 改代码。

> 状态：进行中。已落地：
> - `pi-guard` 扩展（`dist/pi-guard.js`）：路径越界 / 受保护 glob 硬拦；危险 shell 改为审批（运行 / 编辑后运行 / 拒绝）；
>   `preview` / `perTool` / `auto` 与 `bash` 三档；Apply all 会话 allowlist；120s 未响应 block；异常一律 fail-safe block
> - 提案落盘（`<globalStorage>/spool/<sessionId>/<toolCallId>.json`）+ 宿主侧读取与窄化；
>   `pi-bridge:proposal:` 路由到审批卡，显示文件、`+N −M`、命令
> - 审批策略热更新（`<globalStorage>/guard-config.json`，guard 每次 tool_call 重读）
> - `!` 直通与模型 bash 共用同一套策略：`rm -rf /…` 在 `deny-dangerous` 下拦截（含 `/tmp`），
>   根目录 `rm -rf /` 任何策略下都拦（`allowUnsafe` 除外），`confirm` 走宿主 modal
> - 编辑器区 `DiffPanel`：文件 rail、unified hunk（上下文折叠）、`+N −M`、Apply/Reject/Apply all、
>   `⌘/Ctrl+Enter` 应用、Esc 关闭不取消；行内评论随驳回回传给模型；提案到达可自动打开
> - `git restore` 撤销：Apply / Apply all 后记录文件（新建文件用 `git clean -f`），状态行出现「撤销 N」；
>   非 git 仓库禁用并提示原因
>
> 已全部落地（M3 功能面完成）：`editApproval` 与工具卡片联动（`session-view-model.ts markToolApproval`）、
> 审批面板并排视图（`DiffPanel` ≥720px split）、auto 模式撤销记录（`host.ts` 工具结束回调）、
> 工作区信任黄条（`surfaces/Banner.tsx`）。剩余验证项见 `docs/todo.md §1`。

### 交付物

- `pi-guard/extension.ts`：`tool_call` 阻塞、提案落盘、`ctx.ui.select` 请求决策、危险命令分级审批、fail-safe。
- `approvals/proposals.ts`（读 spool）、`approvals/diff.ts`（统一/并排 diff + 上下文折叠）、`approvals/revert.ts`（git restore）。
- `DiffPanel`（编辑器区）：文件 rail、并排 diff、行内评论、全部应用/驳回、快捷键。
- 工具卡片与审批状态联动；`editApproval` 三种模式 + `bashApproval` 三档。
- 工作区信任黄条 + 只读模式。

### 验收标准

- [ ] `editApproval=preview`：让 pi 改一个文件 → **文件未被修改**，diff 面板自动打开并显示真实基线 diff；点 Apply 后文件才变化；点 Reject 后文件不变且模型收到包含拒绝原因的 error tool result。
- [ ] 关闭审批面板（不回复）→ pi 不会挂死：guard 在本地超时后 `block` 并给出“用户未响应”，UI 显示对应提示。
- [ ] `editApproval=auto`：直接写入；卡片显示只读 diff；`git restore` 撤销可用。
- [ ] `bash` 执行 `rm -rf /tmp/x` 类命令按策略弹审批（可编辑后运行）；`rm -rf /` 类命令**无论策略**都要二次确认（除 `allowUnsafe`）。
- [ ] 写入 `../outside.ts`、`.env`、`.git/config` → 硬拦截并给出命中规则名。
- [ ] 非 git 仓库 → 撤销按钮禁用并提示“当前工作区不是 git 仓库，无法撤销”。
- [x] guard 内部抛异常 → 工具被 block（fail-safe），OutputChannel 记录堆栈。
- [x] guard handler 单测覆盖 allow / block / 异常 / 会话 allowlist 四类（`test/guard-core.test.ts`）。

---

## M4 · 会话与设置

**目标**：能管理多个会话并从面板完成所有常用配置。

### 交付物

> 状态：进行中。已落地：
> - 自动重试条（`auto_retry_*` → 次数/倒计时/原因/停止重试）
> - 历史面板（编辑器区）：当前会话信息、重命名、从任意用户消息 fork、clone、导出 HTML、压缩上下文；
>   fork/clone 后重新握手并重放消息
> - 设置面板（编辑器区）：C 层即时生效（审批/交互/输入限制）、L2 启动参数可编辑并提示重启、
>   L1 指向输入区动作行、L3 提供「打开 pi settings.json」；Schema 校验 + 只允许 C/L2 写入
> - 会话列表（扫描 `~/.pi/agent/sessions`：名称/模型/时间/token/当前标记）+ 一键切换
>   （换进程 + `--session`，符合 D1）；新增 `piBridge.sessionDir`（L2）
> - 可视 fork 树（`get_tree`）：按分支缩进、当前 leaf 路径高亮、200 行上限截断，可直接 fork
> - i18n：设置面板的分组与选项文案跟随 `piBridge.language` 切换（zh-CN/en）
> - 多会话进程池：`Map<sessionFile, {session, vm}>`，切换只换活跃 VM；后台阻塞交互自动取消；
>   后台最多 `maxIdleProcesses`（默认 2），超出按 LRU 回收，`idleTimeoutMs` 空闲回收（运行中跳过）
> - 设置面板补齐 L1 队列模式（steering / follow-up，即时生效）
>
> - guard 的拦截/拒绝原因跟随 `locale`（zh-CN / en），语言切换后下一次 tool_call 生效
>
> - 设置面板补齐剩余 C 项：发送快捷键（Enter / ⌘Ctrl+Enter）、完成通知策略、扩展交互形态策略、抽屉默认高度
> - L1 组补齐自动压缩 / 自动重试开关；完成通知按 `notifyOnComplete` 在 `agent_settled` 时发出
>
> - 输入区按 D21 重做（Copilot 式单容器 + 📎 附件 + @ /），空态显示当前目录最近会话与新建入口
>
> M4 功能面完成。剩余：少数纯技术标签（setting key、文件名）保持英文，属有意为之。

- `HistoryPanel`：会话列表（名称/模型/时间/token）、fork 树（`get_tree`）、`get_fork_messages`、fork/clone/resume、`set_session_name`、`export_html`、`compact`。
- `SettingsPanel`：三层映射（`settings-mapping.md`），含 L3 项的 `↗ settings.json` 跳转。
- 会话进程 LRU 回收 + 空闲超时 + 「立即重启」提示流。
- 上下文占用条 + `get_session_stats` 轮询；重试条与 `abort_retry`；压缩分隔条。
- 崩溃恢复：退避重启、3 次上限、手工重启。
- i18n 完整（zh-CN / en）。

### 验收标准

- [ ] 新建 3 个会话并切换 → 每个会话消息不串台；后台进程数不超过 `maxIdleProcesses`，超出按 LRU 回收（OutputChannel 有记录）。
- [ ] fork 树正确反映分支：曾被放弃的分支以暗色节点显示，点击可 fork 出新会话，新会话 `get_state.sessionId` 变化。
- [ ] 重命名会话 → 头部与历史列表同步（`session_info_changed`）。
- [ ] 手动触发压缩 → 流里出现 `150k → 32k` 分隔条，`get_session_stats` 的 `contextUsage.percent` 立刻刷新（首次可能为 `null`，UI 需容忍）。
- [ ] 断网触发重试 → 重试条显示第 N/M 次与倒计时，点「停止重试」后 `auto_retry_end` 停止。
- [ ] 打开设置面板 → 所有项按 `settings-mapping.md` 分组齐全；切换 L1 项立即生效；改 L2 项 → 出现“需重启”提示，点立即重启后生效。
- [ ] `piBridge.language` 切到 `en` → 全部 UI 文案切换，无残留中文（截图对比）。
- [ ] `export_html` → 生成文件并在浏览器打开。

---

## M5 · 打磨与发布

**目标**：可上架。

> 状态：进行中。已完成：`.vscodeignore` + `npm run package`（当前 vsix 19 文件 / 266.27KB，见 `docs/todo.md` T258 证据；`check:package` 上限 40 文件）、
> `npm run bench`（framing / 回放 / diff / 体积）、`CHANGELOG.md`（已定稿至 0.0.23）、
> package.json 发布元数据（repository/homepage/bugs）。
> - 假 pi 集成测试（`test/fixtures/fake-pi.mjs` + `test/fake-pi.test.ts`）：不装 pi、不花 token，
>   覆盖 spawn → 握手 → 能力探测 → prompt → fixture 回放 → 空闲
> - GitHub Actions（`typecheck → lint → test → build → bench → package`，上传 vsix）
> 已发布：Marketplace pre-release `0.0.1`、`0.0.4`、`0.0.13`–`0.0.17` 与 stable `0.0.1`、`0.0.21`、`0.0.22`、`0.0.23`（`khChen.pi-bridge`，`0.0.23` 于 2026-12-30 发布）；
> 打过 tag 的 stable：`0.0.1`、`0.0.2`、`0.0.4`、`0.0.5`、`0.0.7`、`0.0.19`、`0.0.20`、`0.0.21`、`0.0.22`、`0.0.23`；`0.0.12` 是未发布的历史流程 tag（T89 已取消该预发布并改走 T105 流程）；`0.0.6` 是 hotfix 演练 tag，未上架。
> `0.0.13`–`0.0.15` 为早期 pre-release（当时尚未采用 `pre-release/v` 分支流程）；`0.0.16`–`0.0.17` 来自 `pre-release/v0.0.16`、`pre-release/v0.0.17` 分支（不打 tag，分支已清理，见 T254）；`0.0.18` 未发出预发布（`pre-release/v0.0.18` 分支已清理，见 T254）。
> 本批以 **`0.0.23` 正式版** 收口（承接 0.0.22 全部改动 + 系统提示进时间线/自动过期与原生通知自动消失 T257，口径见 `docs/git-workflow.md §6`）。
> 待做：人工验收项（`docs/todo.md` M01–M04 / M09 / M10 / M12 / M13）；`0.0.23` 已通过 GitHub Actions 发布（run 52635936049）；市场页 stable 标记与 README 核对统一在 M11 跟踪（0.0.21/0.0.22/0.0.23）；hotfix 演练已完成（`docs/todo.md` T49）。

### M5 收口计划（执行中）

**能力外露（D30）落点**：C1–C5（诊断/编辑器/脏缓冲区保护 / LSP 只读导航 / LSP 写类审批 / 可见终端）已全部交付并随 0.0.19/0.0.20 发布（`docs/todo.md` T114–T127、T186–T189）。真机验收在 `docs/todo.md` M10。

| 阶段 | 内容 | 验收 | 状态 |
| --- | --- | --- | --- |
| A1 | 单会话消息窗口：超过 2000 条按批丢弃最旧并提示 | 归约器单测；补丁退化为 reset 后能继续增量 | ✅ 完成 |
| A2 | 长列表渲染：全量 + memo + 2000 窗口；必要时再自研 ±20 虚拟列表 | 2000 条滚动实测记录；不出现空白/跳位 | ✅ 视觉通过（回退 content-visibility 后无空白/抖动；FPS 参考前次 59fps） |
| A3 | 性能基准：启动计时、2000 条渲染/滚动、补进 `bench` 或独立脚本 | 数据写进 PR/`performance.md` | ✅ 完成（T06：`performance.md §1.5` 已入库数字与运行命令） |
| B | 可访问性巡检：键盘全路径、aria、亮暗对比度 | 不用鼠标完成一次对话；截图与清单 | 进行中（代码侧已补；键盘/对比度需人工，见 `todo.md` M02） |
| C | 并排 diff：实现 split + 窄窗口降级 unified，或统一改口径 | README/原型/实现一致 | ✅ 完成（默认 ≥720px split，按钮可切换） |
| D | 集成与 CI：宿主完整链路、`smoke:vscode`、Windows job | 审批→撤销→切换会话端到端；CI 可重复 | ✅ 完成（假 pi 启动→prompt→工具、双会话切换、真实临时 git 仓库的审批→撤销；`smoke:vscode` 进 `publish.yml`；Windows job 与 bench 的长期红已修，`main` CI 全绿） |
| E | 发布收口：CHANGELOG/roadmap 校正、tag/release 分支、pre-release、hotfix 演练 | 流程清单全绿 | 进行中（stable `0.0.1`/`0.0.2`/`0.0.4`/`0.0.5`/`0.0.7` 已打 tag（`0.0.3` 未发布即撤回；`0.0.12` 为未发布的历史流程 tag，见 `docs/todo.md` T89）；`0.0.13`–`0.0.17` 已作为 pre-release 发布，`0.0.18` 未发布，`0.0.19` 已建 tag/`release/v0.0.19`，`0.0.20` 正式版已建 tag/`release/v0.0.20`，`0.0.21` 正式版已建 tag/`release/v0.0.21` 并通过 Actions 发布（run 52459240293，市场页核对待人工），`0.0.22` 正式版已建 tag/`release/v0.0.22` 并通过 Actions 发布（run 52525446930，市场页核对待人工，见 `docs/todo.md` T256/M11），`0.0.23` 正式版已建 tag/`release/v0.0.23` 并通过 Actions 发布（run 52635936049，市场页核对待人工，见 `docs/todo.md` T258/M11）；release 分支齐备；hotfix 演练已完成（`docs/todo.md` T49）） |
| F | Marketplace：publisher 注册、OIDC trusted publishing、干净环境安装 | 市场页可安装、激活无错误 | 进行中（已上架且能安装；干净环境无 pi 的引导页验证见 `todo.md` M01/M03） |


### 交付物

- 集成测试（`@vscode/test-electron` + 假 pi 回放 fixture）。
- 性能优化：虚拟列表、流式节流实测、2000 条消息下的内存基线。
- 可访问性巡检（键盘可达、aria、对比度）。
- 文档齐备：README、CHANGELOG、`docs/*` 与原型同步。
- 打包：`.vsix`、图标（`assets/` 派生）、`activationEvents` 最小化、发布说明。
- 发布流程落地：`v0.0.1` tag + `release/v0.0.1` 分支 + `CHANGELOG.md`（流程见 `docs/git-workflow.md §6`）。
- Marketplace 上架：publisher 注册、`package.json` 清单补全（`icon` / `categories` / `license` / `repository`）、`vsce ls` 产物审计、README 三节齐备（安装 / 首次配置 / 已知限制），流程见 `docs/git-workflow.md §7`。

### 验收标准

- [x] 集成测试覆盖：启动 → prompt → 工具 → 审批 → 撤销 → 切换会话 的完整链路（`test/fake-pi.test.ts` / `test/host.integration.test.ts`）。
- [ ] 2000 条消息、单条 5 万字符：滚动帧率 ≥ 50fps（Performance 面板实测记录进 PR）。
- [x] `npm run bench` 纳入 CI；性能回归 > 20% 阻断合并；bundle 超预算 CI 失败（`.github/workflows/ci.yml` 跑 `bench`，`npm run build` 含 `check:size`）。
- [ ] 冷启动到可输入 ≤ 1.2s（p50）/ 2.0s（p95），与 `docs/performance.md §1.1` 一致。
- [ ] 键盘全程可操作（不用鼠标完成一次对话）；无障碍树无缺失名。
- [ ] 亮/暗主题下所有界面无对比度问题（原型与实机截图各一份）。
- [ ] D30 C1 真机验收（`docs/todo.md` M10）：旧会话恢复后诊断/编辑器工具可调用；`otherApproval=confirm` 下读诊断/选区不弹审批且 spool 无提案；Output/webview/git diff 焦点下的无编辑器语义；untitled 路径；关开关后的错误文案。
- [ ] T255/T257 真机确认（`docs/todo.md` M13）：无自研 toast 浮层；系统提示行按创建锚点插入消息流时间线，info/warn 8s 自动过期、error 常驻；扩展 `notify` 的 info/warn 仅状态栏自动消失（约 6s）、error 原生常驻。
- [x] `vsce package` 产物 ≤ 15MB（不含 node_modules 冗余）——实测 266.27KB（0.0.23，`docs/todo.md` T258），`npm run check:package` 强制白名单与 40 文件上限（15MB 上限人工核对）。
- [x] 图标四件套齐备且同源：`assets/icon.svg`（真源）、`icon-128.png`（市场）、`icon-activity.svg`（活动栏）、`icon-256.png`（文档与宣传素材），均由 `scripts/render-icons.sh` 从真源生成（T50）。
- [x] 首个发布按流程完成：`main` 打 `v0.0.1` tag，同时创建 `release/v0.0.1` 分支，`CHANGELOG.md` 有对应条目，`.vsix` 由该 tag 构建（T07）。
- [ ] Marketplace 上架成功：市场页图标 / README / LICENSE 渲染正常，干净环境安装后无激活错误（待 `todo.md` M03）；`vsce ls` 产物 ≤ 15MB。
- [x] 从 `pre-release/v<X.Y.Z>` 分支通过 GitHub Actions 发布一次 pre-release，并在 README 标注早期功能限制（pre-release 已发布：`0.0.1`、`0.0.4`、`0.0.13`–`0.0.17`；`0.0.6`、`0.0.12` 为未上架的历史流程 tag）。
- [x] 演练一次 hotfix：从 `release/v0.0.5` 切 `hotfix/x`，合入 release → develop → main，`main` 打 `v0.0.6`，release 分支跟进同一提交（T49）。

---

## 依赖关系

```
M1 ──► M2 ──► M3 ──► M4 ──► M5
        │      │
        │      └── 依赖 M1 的工具卡片与事件归约
        └── 依赖 M1 的 client（能力探测）
```

M3 的 guard 依赖 M1 的 client 能正确处理 `extension_ui_request`（M1 就要实现 dialog 透传骨架，哪怕只有 `confirm`）。

## 技术债与回访点

| 项 | 触发条件 | 动作 |
| --- | --- | --- |
| 每会话一进程的冷启动成本 | M4 实测 > 800ms | 评估改回 `switch_session` 复用进程 |
| 审批依赖 guard 的 `tool_call` 可阻塞 | pi 升级导致行为变化 | 降级为 auto + 只读 diff + git 撤销，并在 UI 明示 |
| 撤销仅 git | 用户反馈强烈且非 git 工作区占比高 | 引入影子副本（shadow copy）快照 |
| 单一聊天流的信息密度 | 用户抱怨长任务难追踪 | 评估「任务分组」而非多 tab |
| `host.ts` 仍含设置/命令/视图编排（review P2-5 的剩余部分） | 设置写入或命令分派出现回归 | 已拆出 `SessionPool` / `ApprovalLedger` 并补假 pi / 临时 git 集成测试；剩余 `SettingsWriter` 按需再做 |

## 明确不做（v1 与 M1–M5 均不含）

见 `AGENTS.md §3.2`。任何“顺手加上”的提案必须先写 ADR 并更新那一节。
