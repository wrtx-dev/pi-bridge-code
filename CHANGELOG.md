# Changelog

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
