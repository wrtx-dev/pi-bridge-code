# TODO 板（唯一进度真源）

> 本文件是**开发项的唯一进度真源**（`AGENTS.md §2 R11`）。
> `docs/roadmap.md` 定义"做到什么算完成"，本文件记录"现在做到哪一步"。
> 两者冲突时：里程碑口径看 roadmap，进度状态看本文件。

## 0. 使用规则

1. **先登记，后动手**：任何新增开发项、缺陷、文档收敛动作，先在本文件加一行（ID / 验收 / 状态），才允许写代码或改其它文档。
2. **状态图例**：`⬜ 未开始` · `🟨 进行中` · `✅ 完成` · `🔵 需人工` · `⛔ 阻塞` · `🚫 不做（留理由）`。
3. **完成即更新**：一项做完立刻把状态改成 ✅、填「证据」（命令输出 / 文件路径 / 提交），并追加一行「变更记录」。不允许"全部做完再补记"。
4. **证据必须可复现**：写命令或路径，不写"已验证""看起来正常"。
5. **不做要留理由**：删项不是删行，状态改 🚫 并写为什么不做（`docs/roadmap.md § 明确不做` 的口径）。
6. **收尾同步**：批次结束时把结论回写到 `docs/roadmap.md` / 最新 `docs/review-*.md` 的对应章节，本文件只保留"哪些还没完"。

---

## 1. 当前批次：v0.0.1 收口

> 背景：0.0.1 已上架 Marketplace（pre-release + stable），功能面 M1–M4 完成。
> 本批次只做「契约一致性」与「发版收口」，不新增功能。

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T01 | VS Code 贡献点 i18n：`package.nls.json`(en) + `package.nls.zh-cn.json`；12 条命令标题、29 条配置描述改为 `%key%` | 契约一致性（`AGENTS.md §5`） | `npx vsce ls` 含两个 nls 文件；`npm test` 里新增 nls 完整性用例（key 集合一致、无空值）；英文环境命令面板显示英文 | `package.nls.json` / `package.nls.zh-cn.json`（68 key，12 命令 + 29 设置 + 枚举说明）；`test/package-nls.test.ts` 4 用例；`npm run check:package` → 14 文件且含两份 nls；枚举/描述占位符机制已用真实扩展（ms-python）核对 | ✅ |
| T02 | 性能文档口径收敛：`performance.md` 里"承诺了但不存在"的项逐条处置（`performance.level` 降级阶梯、首屏只渲染可视区、工具输出全文落盘、日志滚动 3 份） | 文档 ↔ 实现漂移 | 每条要么实现、要么标注 🚫 + 理由；`docs/performance.md` 内不再出现未实现的配置项名 | `performance.md §3「降级与明确不做」`、§1.3 / §1.5 / §1.8 与 `ui-and-state.md §5` 已收敛；`grep -rn "performance.level" docs` 只剩 review 历史记录 | ✅ |
| T03 | `roadmap.md` 口径校正：M2「待审批计数」、M3「待做四项」、M5-D 状态、§5 技术栈"起"标记 | 文档 ↔ 实现漂移 | roadmap 中已实现项标 ✅ 并给证据；未实现项保留 `[ ]` 并链回本文件 | `roadmap.md` M2 / M3 / M5 表已校正；`AGENTS.md §5`「M3 起」改为实际脚本名 | ✅ |
| T04 | `CHANGELOG.md` 0.0.1 定稿：去掉「未发布」，补发布日期与市场链接 | 发布收口 | 顶条为 `## 0.0.1 — 2026-12-01` 且含安装/已知限制指向 | `CHANGELOG.md` 顶条为 `0.0.1 — 2026-12-01`，含市场链接与 pre-release 说明 | ✅ |
| T05 | 审批 → 撤销的 webview UI 回环用例（宿主 `respondDialog` → 审批卡 → 撤销按钮 → 撤销计数） | 覆盖缺口（`review-0.0.1.md §10.6`） | 新增用例走真实 webview 渲染 + 假端口，断言三处状态一致；`npm test` 通过 | `test/approval-ui-loop.test.tsx` 5 用例（提案卡 → Apply/Reject 回包 → 已应用标记 → 撤销计数 → revert 意图 → 非 git 禁用） | ✅ |
| T06 | 渲染基准数字入库：跑 `npm run bench:render` 并把 2000 条补丁耗时写进 `performance.md §1.5` | 覆盖缺口 | `performance.md` 有实测数字 + 运行命令 + 日期 | `npm run bench:render`：初始 121.5ms、upsert 平均 3.28ms；数字与命令写进 `performance.md §1.5` | ✅ |
| T07 | 发版收口：`main` 打 `v0.0.1` tag 并创建 `release/v0.0.1` 分支（同一提交） | 发布收口（`git-workflow.md §6`） | `git tag --points-at <sha>` 与 `git rev-parse release/v0.0.1` 指向同一提交 | `git rev-parse v0.0.1^{commit} release/v0.0.1` 均为 `df1f9ce`（0.0.1 上架提交）；tag 附注含版本摘要 | ✅ |

## 1.1 批次二：交互细节修复（0.0.1 上架后反馈）

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T08 | 扩展请求到达时每次往消息流追加一行「收到扩展请求」，处理完也不消失 → 累积成噪声 | bug（回归） | 连续处理 N 个请求后消息流不多出任何行；`dialog-bridge.test.ts` 有断言（请求入队、回包、超时、取消四种路径都不写 notices） | 删除 `dialog-bridge` 的 `dialog.queueNotice` 播报与对应 i18n key；新增用例「请求到达与处理都不往消息流里写记录」；契约写入 `rpc-adapter.md §5.4`（已实测 268 passed） | ✅ |
| T09 | 文字可选性没有规则：正文/代码/输出应可选中复制，按钮/标签/计数等 chrome 不应被选中 | UI 细节 | `ui-and-state.md §6.2` 列出的两块各自成立；`base.css` 保证正文在宿主默认样式下仍可选 | `ui-and-state.md §6.2` 新增规则表；`base.css` 显式 `user-select: text`；`app.module.css` 末尾「选择与指针」段列可复制内容与 chrome 两组；四个编辑器面板按钮同步 `user-select: none` | ✅ |
| T10 | 鼠标指针样式不统一：可点元素 pointer、禁用 not-allowed、可复制文本 text、抽屉手柄 ns-resize | UI 细节 | 逐个查标题栏动作、发送/停止、补全项、工具卡展开、抽屉手柄、状态行按钮 | `base.css` 统一 `button: pointer`、`:disabled → not-allowed`；模块内补 `.mdLink/.dialogOption/.drawerOption/summary/.toast/.completionItem/.select`；`.iconButton:disabled`、`.button:disabled`、`.select:disabled` 从 `default` 改 `not-allowed` | ✅ |


## 1.2 批次三：会话切换提示、提交即推送、CI 触发范围

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T11 | 切换会话后「已切换会话」永久留在消息流（toast 8s 消失但流内行不回收） | bug（回归） | 切换会话后消息流不多出任何行，只出现一条 8s 后自动消失的 toast；`transient` 通知不进 transcript 有用例 | `protocol.ts Notice.transient` + `SessionViewModel.addNotice(..., {transient})` + `Transcript` 过滤；`host.ts` 切换会话那条改 transient；用例：`webview.test.tsx`「transient 通知只弹 toast」、`view-model.test.ts`「一次性通知」 | ✅ |
| T12 | 提交即推送：`AGENTS.md` 增加 R12，`git-workflow.md §4` 补执行细则 | 契约（R6 扩展） | 两份文件表述一致；红线表述含"commit 后立即 push 对应分支"与例外（冲突/无权限时明确说明） | `AGENTS.md §2 R12` + `docs/git-workflow.md §4.2`（含 tag 单推、rebase 后再推、不强推主干） | ✅ |
| T13 | CI 触发范围收敛：自动 CI 只跑 `main` 与 `release/**` | CI | `ci.yml` 的 `push` / `pull_request` 只含这两类分支；`develop` 本地四道门不变；保留 `workflow_dispatch` | `.github/workflows/ci.yml`：`push/pull_request` → `[main, "release/**"]`，加 `workflow_dispatch`；`AGENTS.md §7` 写明触发范围 | ✅ |


## 1.3 批次四：一次性反馈审计

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T14 | 审计所有 `addNotice` 调用：把"用户刚做的动作"的确认类提示改成 transient（只弹 toast），只保留状态变化/数据损失/异常类为流内记录 | bug 族（同 T11） | `ui-and-state.md §6.3` 有判定表；被改的 key 有列名清单；流内记录只剩错误、数据裁剪、对话框超时/取消、导出路径、安全告警 | `ui-and-state.md §6.3` 判定表；`SessionViewModel.flash()`；改 transient 的 key：`history.switched/forked`、`revert.done`、`settings.saved/restart/restartNotice/openPi`、`link.blocked`、`shell.cancelled`、`composer.bashEmpty/bashPillsIgnored/selectionOnly`、`notice.imageTooMany/imageTooLarge/selectionTooLong/singleModel/noThinking/compacted*`、`session.alreadyRunning`；用例 `view-model.test.ts`「flash() 就是 transient 的简写」 | ✅ |


## 1.4 批次五：工具卡片信息密度

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T15 | 工具卡片去噪：删掉「原始参数」折叠区；`read`/`write`/`edit` 默认不铺输出（失败才显示错误）；折叠控件从裸 `+N` 改成「展开 N 行 / 收起」；摘要可选可复制；错误输出用错误色 | UI 优化 | `ui-and-state.md §4.4` 重写为新结构；卡片高度在 400px 侧边栏里不再被参数 JSON 撑开；`webview.test.tsx` 覆盖"无原始参数 / read 不铺输出 / bash 可展开 / 失败显示错误" | `ui-and-state.md §4.4` 重写（输出分档表 + 明确不做）；`registry.ts` 增加 `output` 策略（read/write/edit 关）；`ToolCard.tsx` 重写；i18n 删 `tool.raw`/`tool.output`，加 `tool.expand/collapse`；CSS 加 `.toolOutputError/.toolExpand/.toolSummarySpacer`，摘要改为可选；用例 4 条（原始参数消失、read 不铺内容、bash 展开收起、运行中不喊无输出）；275 passed | ✅ |


## 1.5 批次六：工具调用自动批复（参考 Cline）

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T16 | 自动批复：`piBridge.autoApprove{write,bash,other}`，对**会弹确认**的提案直接回 `Apply`；`auto` 档保持"无提案直写"；不设次数上限；卡片标「自动应用」；设置面板三开关；状态抽屉显示策略 | 功能（D23） | ① 三开关默认全关，开启后对应提案不再阻塞；② 非提案的扩展对话框（`confirm`/`input`/`editor`）永不被自动批复；③ 自动批复仍生成提案、仍可 `git` 撤销、卡片显示「自动应用」；④ 硬拦截（越界/危险 shell）优先于自动批复；⑤ 关掉开关立刻恢复人工确认（无需重启） | `AGENTS.md D23`；`rpc-adapter.md §4.5`；`settings-mapping.md §3`（三条扁平设置）；`status-surfaces.md #26`；原型 `settings.*.svg` 已更新。代码：`core/auto-approve.ts`（分类 + `planAutoApproval`）、`dialog-bridge` 的 `autoDecide` 端口、`host.autoApproveRequest`（先记 `auto` 账再回包）、`settings-values.readAutoApprove`、设置面板三开关、状态抽屉策略行。用例：`auto-approve.test.ts`（5）、`dialog-bridge.test.ts`（自动回包 / 不越界）、`settings*.test.ts`、`webview.test.tsx`；285 passed | ✅ |


## 1.6 批次七：多选扩展请求用 checkbox

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T17 | `ask_user_question` 的多选在 RPC 下降级成 `input`，用户要手打 `1,3` → 识别该形态并渲染 checkbox 表单 | UI 优化（客户端形态升级） | ① 精确识别（placeholder 常量 + ≥2 行连续编号选项），普通输入框不被误判；② 勾选后回包仍是 `value` 字符串（`"1,3"` / `"1,3; 自定义"`），扩展零改动；③ 取消回 `cancelled`；④ 键盘可用（Tab/Space/Enter/Esc） | `shared/multi-select.ts`（parse/serialize，允许选项间空行、跳号不升级）；`dialog-bridge` 把该 `input` 升级成内部 `multiSelect`（`normalizeDialogResponse` 同步）；`DialogLayer` 渲染 checkbox + 自定义答案；`rpc-adapter.md §5.9`、`ui-and-state.md §4.6`；原型 `extension-ui.*.svg` 重画内联卡。用例：`multi-select.test.ts`（8）、`dialog-bridge`（降级识别）、`webview.test.tsx`（勾选回包 / 自定义答案）；297 passed | ✅ |


## 1.7 批次八：窄侧边栏适配

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T18 | 侧边栏拖窄到 200px 左右时文字错位、组件互挤：工具卡头部四段挤成一行、状态行/队列条不换行、输入区下拉把发送按钮顶出、对话框按钮换行挤压、长路径与 chip 溢出 | UI 适配 | ① 360px 与 280px 两档有明确降级规则（换行 / 让位 / 收窄），400px 基准布局不变；② 工具卡窄宽下变成"名称+徽标+状态 / 摘要"两行；③ 发送按钮在任何宽度都可见；④ 长路径、chip、状态值不会横向溢出（省略或 `anywhere` 折行） | `ui-and-state.md §1.1` 宽度档位表；`app.module.css` 末尾「窄侧边栏适配」段：≤360px 工具卡两行/状态行与队列条换行/对话框按钮换行/下拉 38%+30%/状态值折行/最近会话隐藏「打开」，≤280px 收窄内边距、隐藏提示行、图标 26px。构建与体积达标（gzip 71.4KB）；**像素级效果需在真实 VS Code 拖窄确认**（jsdom 无布局） | ✅ |


## 1.8 批次九：输入历史

| ID | 项 | 功能 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T19 | 输入框 `↑↓` 浏览本会话已发送的消息（shell 式历史） | 输入体验（D24） | ① 光标在开头时 `↑` 调出上一条，连续 `↑` 往前、`↓` 往回；② 翻过最新一条再 `↓` 恢复进入前的草稿；③ 浏览中 `Esc` 退出并恢复草稿，不触发中止/清空；④ 补全弹层打开时 `↑↓` 仍归补全；⑤ 多行文本中光标不在开头时 `↑↓` 正常移动光标；⑥ 历史取自 transcript 的用户消息（去重、最多 100 条），不新增存储 | `AGENTS.md D24`；`ui-and-state.md §4.1`（键盘表 + 历史规则）；`Composer.tsx` 从 `messages` 派生 history（`MAX_HISTORY=100`、连续去重）、`applyHistory` 管理草稿还原与光标、提示行切换成「历史 i/n · Esc 退出」；i18n `composer.history` 与提示文案补 `↑ 历史`；原型 `chat-main` / `chat-empty` 提示行同步。用例：`webview.test.tsx` 3 条（↑↓ 与草稿恢复、Esc 退出不中止、光标不在开头不抢）；四道门绿（300 passed，gzip 71.8KB） | ✅ |


## 1.9 批次十：市场页 README

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T20 | README 面向 VS Code 市场重写：英文 `README.md` + 中文 `README.zh-CN.md`，配由原型派生的截图；`package.json` 描述/关键词/banner 英文化 | 发布物料 | ① 英文版含安装 / 环境要求 / 已知限制三节；② 两版互链且事实一致；③ 截图与原型同源（脚本可重生成）；④ 打包体积不因截图变大 | `README.md`（英文，市场正文）/ `README.zh-CN.md`（中文，互链）；`package.json` description 英文化 + keywords 11 个 + galleryBanner。截图后续在 T27 里移除（不用原型图充数） | ✅ |


## 1.10 批次十一：0.0.2 pre-release

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T21 | 发布前回归 + 版本准备：全套自动化测试、版本号 0.0.2、CHANGELOG 定稿、`develop → main`、tag 与 `release/v0.0.2` | 发布收口 | ① typecheck / lint / test / build / bench / smoke:vscode 全绿；② 真实 pi 冒烟 6/6；③ vsix 白名单通过且体积不超预算；④ main 上 tag 与 release 分支指向同一提交 | 回归：typecheck / lint / **300 passed / 7 skipped** / build（extension 152.0KB、gzip 71.8KB）/ bench（与基线通过）/ `smoke:vscode`（activate **48ms**）/ `PI_BRIDGE_LIVE=1` 真实 pi **6/6**；打包 `pi-bridge-0.0.2.vsix` 15 文件 203KB 且白名单通过；版本 0.0.2、CHANGELOG 定稿；`develop → main`（--no-ff）、`v0.0.2` tag 与 `release/v0.0.2` 均指向同一提交 | ✅ |


## 1.11 批次十二：远程工作区正式支持

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T22 | 远程工作区（SSH / devcontainer / Codespaces）从“非目标”改为正式支持：扩展在 workspace 侧运行，`pi` 装在远端 | 能力（D9 修订） | ① `extensionKind: ["workspace"]`；② 远端不再尝试用客户端打开远端文件（导出改为定位 + 路径可复制）；③ 状态抽屉显示「环境」行；④ 文档（AGENTS D9 / architecture §3.4 / README×2 / 已知限制）口径一致；⑤ 远端手动清单写进 architecture §3.4 | `package.json` `extensionKind:["workspace"]`；`core/remote.ts`（`isRemoteWorkspace` / `exportOpenBehavior` / `remoteLabel`）+ `test/remote.test.ts` 3 条；`host` 导出分支（远端 reveal + `history.exportedRemote`）、每个 VM 注入 `remoteName`；`ChatState.remoteName` + 抽屉「环境」行（status-surfaces #27）；AGENTS D9 / architecture §3.4 / README×2 / CHANGELOG。回归：304 passed、package 15 文件 205KB、`smoke:vscode` activate 48ms。**远端实机仍需按 architecture §3.4 清单手测**（本机无 devcontainer） | ✅ |


## 1.12 批次十三：CI 瘦身

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T23 | 取消 GitHub Actions 的 nightly 冒烟（每天定时跑 `smoke:vscode`） | CI | ① `.github/workflows/nightly.yml` 删除，仓库内不再有定时任务；② `smoke:vscode` 仍可在本地手动跑；③ AGENTS / roadmap 口径同步（不再声称 nightly 覆盖） | `.github/workflows/` 只剩 `ci.yml`（main + release/**）与 `publish.yml`（手动）；`AGENTS.md §5/§7`、`roadmap.md M5-D` 与 §技术债、`CHANGELOG` 已同步；本地 `npm run smoke:vscode` 复跑通过（activate 47ms） | ✅ |


## 1.13 批次十四：冒烟进发布流水线

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T24 | 把 `smoke:vscode` 放到 `publish.yml` 里（发布前跑，失败不发布），替代已取消的 nightly | CI | ① 工作流含 xvfb/Electron 依赖安装 + 下载 VS Code + 跑冒烟三步，均受 `run_smoke` 入参控制（默认 true）；② 冒烟在 publish 之前，失败即中止；③ 文档（AGENTS §7 / git-workflow §7.1 §7.3 / roadmap）同步 | `publish.yml`：新增 `run_smoke` 入参 + 3 个步骤（apt 依赖 / 下载 linux-x64 VS Code / `xvfb-run npm run smoke:vscode`），都在 publish 之前；`AGENTS §7`、`git-workflow §7.1 §7.3`、`roadmap M5-D`、CHANGELOG 同步。**首次真实运行需在 Actions 上观察**（本机无法验证 runner 环境） | ✅ |


## 1.14 批次十五：危险命令改为审批 + 可编辑

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T25 | 危险 shell 命令不再直接拒绝：命中 `bashDenyPatterns` 或写入受保护路径时弹审批卡，可选「运行 / 编辑后运行 / 拒绝」；`rm -rf /` 类不可逆命令仍可执行但需**二次确认**；编辑后由宿主直接执行修改版（输出进上下文） | 功能（D3 修订） | ① 危险匹配 → 审批卡显示命令 + 命中规则，选项含「编辑后运行」；② 编辑后原调用被 block（模型看到理由），修改版走 `bash` RPC 执行并插卡片；③ 不可逆命令需两次确认，取消则 block；④ `bashApproval=auto` / `allowUnsafe` / 相对路径 `rm -rf ./dist` 行为不变；⑤ `edit`/`write` 的路径拦截仍硬拦（没有命令可改）`guard-core.ts`：`ShellDecision` 增 `dangerous{level:alwayspattern | protected}`、`matchProtectedShellTarget`、`decideDangerousShell`（二次确认）与 `DANGER_OPTIONS/DANGER_ALWAYS_OPTIONS`；`host`：`!` 直通的三选项 modal + `editShellCommand` + 审批卡「编辑后运行」→ `runBash`；提案/协议增 `reason`，卡片显示命中规则；i18n 新增 8 个 key。用例：`guard-core.test.ts` 5 条改写/新增，`webview.test.tsx` 1 条；307 passed。文档：rpc-adapter §4.4、settings-mapping、ui-and-state §4.5、README×2、CHANGELOG | ✅ |


## 1.15 批次十六：自动批复快捷开关

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T26 | 输入框上方加自动批复快捷开关（参考 Cline 的 auto-approve bar）：写入 / shell / 其它三档，点击立即生效 | UI（D23 补强） | ① 三档各自独立，点击只翻转对应档；② 与设置面板/状态抽屉读同一份 `state.settings.autoApprove`（D16）；③ 写配置失败有错误提示；④ 引导页（未连上）不显示；⑤ 原型与文档同步 | `AutoApproveBar`（新 surface，注册表加 `autoApprove` 槽位，位于队列条与输入框之间）；协议 `auto-approve/set`，宿主 `setAutoApprove` 写三个 C 层布尔后刷新 VM；i18n 6 个 key；CSS `.autoApproveBar/.autoApproveChip(.on)`；原型 chat-main 加一行并同步下移状态行。用例：`webview.test.tsx`「快捷开关只切换对应档位」；309 passed | ✅ |


## 1.16 批次十七：市场页物料校正

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T27 | README 不再用原型图充截图（改为等真实截图，未拍就空着）；补「反馈 / 提 issue」入口 | 发布物料 | ① 两版 README 无图片引用，`assets/screenshots/` 与生成脚本删除；② 有 Feedback / 反馈与提问 小节（issue 链接、需要附什么、脱敏要求、安全问题走私密通道）；③ 原型工具链回到只出原型 | 两版 README 删除三张图与图注；删除 `assets/screenshots/`、`scripts/render-screenshots.sh`，`generate.py` 去掉 `--panels` 模式（回到只出原型）、`.vscodeignore` 去掉截图规则、`assets/README.md §7` 删除；新增「Feedback and issues」/「反馈与提问」（issue 链接、需附版本与输出通道、脱敏要求、安全问题走私密 advisory） | ✅ |


## 1.17 批次十八：工具卡片缩略预览与图片缩略图

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T28 | `read` / `edit` / `write` 卡片显示缩略内容（3 行，带 −/+ 语义）；目标是图片时显示缩略图 | UI（D2/T15 调整） | ① `read` 显示前 3 行 + 「还有 N 行」；② `edit` 显示前几条 `-old` / `+new`，`write` 显示前 3 行 `+`；③ 图片（png/jpg/gif/webp/bmp/svg）显示 ≤ 240px 高的缩略图，按需由宿主读取；④ 只读工作区内、≤ 400KB 的文件，越界/超大/非图片不请求；⑤ 失败静默（不打扰），卡片结构保持三段式 | `core/thumbnails.ts`（扩展名/MIME、工作区边界、≤400KB、data URL）+ 5 条用例；协议 `tool/thumbnail/request` / `tool/thumbnail`（webview 按需请求、失败回落 null，不进 transcript 补丁）；`registry.preview` 给出 read/edit/write 缩略行；`ToolCard` 渲染缩略与 `<Thumbnail>`；`bridge` 白名单补 `tool/thumbnail`。用例：`thumbnails.test.ts` 5 条、`webview.test.tsx` 2 条；316 passed。文档：ui-and-state §4.4 输出分档表补「3 行缩略 + 图片缩略图」 | ✅ |


## 1.18 批次十九：排队快捷键可配

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T29 | 运行中「排队后续」的快捷键可配：`⌥/Alt+Enter`（默认）或 `⌘/Ctrl+Enter`；`sendKey=mod+enter` 时自动退回 Alt（避免与发送冲突） | 输入体验（C 层设置） | ① 新设置 `piBridge.queueModifier`（`alt` / `mod`）；② 设置面板可改，改完立即生效；③ 提示行按当前设置显示对应修饰键；④ 发送键本身是 ⌘/Ctrl+Enter 时不冲突；⑤ 不改 `streamingDefault` 语义（Enter 仍是默认动作） | `piBridge.queueModifier`（C 层枚举 alt/mod）+ nls 三条；`ClientSettings.queueModifier`；Composer 运行中键位重写：发送键=默认动作、另一个修饰键=相反动作，`sendKey=mod+enter` 时排队固定 Alt；提示行按设置渲染修饰键与默认动作。设置面板「交互与上下文」加一项。用例：`settings-values` 1 条解析、`webview` 2 条（mod 排队 / alt 兜底）；319 passed | ✅ |


## 1.19 批次二十：working 指示

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T30 | 运行中在输入框上方显示 working 行（spinner + 阶段 + 时长），并修状态行"冷启动时不渲染"的问题 | UI（TUI 对齐） | ① 阶段：思考 / 调用 `<tool>` / 压缩上下文 / 重试 N/M / 等你回答；② 时长从 `agent_start` 起算，只在运行中每 1s tick；③ 空闲不渲染、无定时器；④ `waiting-user` 用静止点 + 警示色，不再转圈；⑤ 尊重 `prefers-reduced-motion`；⑥ 状态行在无 `stats` 时也能显示运行态 | `ChatState.runStartedAt/phase`（RunPhase 联合）+ VM 按事件合成（agent_start / tool_execution_* / compaction_* / auto_retry_* / 对话框 → waiting）；`WorkingIndicator` 组件只在运行中 1s tick；Composer 提示行左侧接入；状态行 early-return 修好；CSS spinner + `prefers-reduced-motion`。用例：`view-model` 2 条阶段迁移、`webview` 3 条（阶段+时长 / 等你回答 / 无 stats 也显示）；324 passed | ✅ |


## 1.20 批次二十一：0.0.3 发布

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T31 | 发布前多轮回归中修复的三个问题：自动批复误接管危险命令、编辑后命令未复检、崩溃后运行态未回收 | bug（发布阻断） | `core/auto-approve.ts`：带 `reason` 的提案直接拒绝自动批复（选项没有 Apply）；`host.runCheckedShell`：编辑后的命令再走一遍 `decideShellCommand`（危险则再问，最多 3 轮），`!` 直通与审批卡「编辑后运行」都走它；`session-view-model.clearRunClock` + `setStreaming`，`session.handleClose` 调 `setStreaming(false)`。用例：`auto-approve` 1 条、`view-model` 3 条；328 passed | ✅ |
| T32 | 0.0.3 发布准备：多轮自动化回归、版本号、CHANGELOG、`develop → main`、tag 与 `release/v0.0.3` | 发布收口 | ① 每轮回归全绿（typecheck / lint / test / build / bench / 真实 pi / 冒烟 / 打包）；② main 上 tag 与 release 分支同一提交；③ 市场发布走 `publish.yml`（stable） | 五轮回归全绿：typecheck / lint / test（328 passed）/ build（gzip 74.7KB）/ bench / 真实 pi 6/6 / bench:render（122.9ms、3.27ms）/ package（0.0.3，15 文件 213KB）/ check:package / smoke:vscode（activate 67ms）；版本 0.0.3，CHANGELOG 定稿；`develop → main`（--no-ff）、`v0.0.3` tag 与 `release/v0.0.3` 同提交；市场发布走 publish.yml（stable） | ✅ |


## 1.21 批次二十二：编辑器快捷修复（Add to / Fix with）

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T33 | 参考 Cline 在编辑器里加两个入口：右键「Add to Pi Bridge」（选中代码送进输入框）与快速修复子菜单「Fix with Pi Bridge」（带诊断生成修复请求） | 功能（编辑器集成） | ① `editor/context` 里有 Add（`editorHasSelection`）；② 快速修复（Ctrl+.）里始终有 Add、有诊断时多一条 Fix（`isPreferred`）；③ Add 追加到输入框不自动发送；④ Fix 直接发送（未就绪时退回追加并提示）；⑤ 代码围栏能容纳内含 ``` 的片段；⑥ 诊断带文件行号与严重级别 | `core/editor-actions.ts`（围栏/诊断/Add/Fix 载荷，纯函数）+ `extension/editor-actions.ts`（CodeActionProvider + 两个命令，动作不带参数，上下文由处理器重建）；协议 `composer/append`（追加不发送）；package.json 命令 + `editor/context` 菜单 + nls 双语；README×2 命令表与说明。用例：`editor-actions.test.ts` 6 条、`webview` 追加 1 条、`activate` 的命令清单断言自动覆盖 | ✅ |


## 1.22 批次二十三：发布产物洁净

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T34 | 修发布流水线把冒烟用的 VS Code 打进 vsix（市场警告 3227 files / 696 JS） | CI / 发布阻断 | ① VS Code 解压到 `$RUNNER_TEMP`，不进仓库；② 发布用 `--packagePath` 发已经过 `check:package` 的 vsix；③ `check:package` 增加文件数上限 40；④ `.vscodeignore` 兜底排除 `.vscode-linux/**`；⑤ 本地模拟"仓库里放了 51 个 VS Code 文件"后打包仍是 15 个 | `publish.yml`：VS Code 解压到 `$RUNNER_TEMP/vscode-linux`，发布改用 `vsce publish --packagePath <已审计 vsix>`；`check-package.mjs` 增加 40 文件上限并打印计数；`.vscodeignore` 兜底排除 `.vscode-linux/**` / `.vscode-test/**`；git-workflow §7.1 记两条规则。验证：仓库里放 51 个假 VS Code 文件后 `npm run package` 仍是 15 个文件 | ✅ |


## 1.23 批次二十四：0.0.4 发布

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T35 | 0.0.4 发布收口：删除未发布的 0.0.3 tag/branch、版本号、CHANGELOG、`develop → main`、tag 与 `release/v0.0.4` | 发布收口 | ① 市场无 0.0.3（已确认）；② 本地与远端都已删除 `v0.0.3` / `release/v0.0.3`；③ 四道门 + 冒烟 + 打包全绿；④ `v0.0.4` tag 与 `release/v0.0.4` 同提交（后因 pre-release 打包修复重指到 `cb12b38`） | `git tag -d v0.0.3` + `git push origin :refs/tags/v0.0.3`；`release/v0.0.4` 已推送；0.0.4 最终以 pre-release 上架 | ✅ |


## 1.24 批次二十五：pre-release 打包标记

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T36 | `publish.yml` 发布 pre-release 失败：`--packagePath` 要求 vsix 自带 pre-release 标记，而我们打的是稳定包 | CI / 发布阻断 | ① 按 `inputs.pre_release` 分别打包（`vsce package --pre-release`）；② 发布前断言 vsix 条目数 ≤ 40；③ 本地验证 pre-release vsix 的 manifest 带 `PreRelease=true` | `publish.yml`：`inputs.pre_release` 时用 `npx vsce package --no-dependencies --pre-release`，否则 `npm run package`；发布前断言 vsix 条目 ≤ 40。本地验证：`--pre-release` 打出的 vsix manifest 含 `Microsoft.VisualStudio.Code.PreRelease=true`，17 个条目 | ✅ |


## 1.25 批次二十六：CI 长期红的两个门

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T37 | 自动 CI 在 main/release 上长期失败：linux `bench` 时间门、windows `npm test` 路径断言 | CI（发布阻断） | ① bench 时间阈值改为 `max(3x, 5ms)`，微基准不再受共享 runner 噪声影响；② 平台相关的路径断言改用 `join`/`resolve`（guard-core / proposal-path / thumbnails）；③ push 到 main 后两个 job 全绿 | bench 时间阈值改为 `max(3x, 5ms)`；`guard-core` 的 CWD 与期望值统一用 `resolve`、harness 用 `relative` 取相对路径；`thumbnails` 期望值改 `resolve`；`approval-ledger.integration` 显式 `core.autocrlf false`；`ci.yml` 增加「失败用例打 annotation」步骤。CI main `19b8058` **两个 job 全绿** | ✅ |


## 1.26 批次二十七：F03 落地（MCP / 未知工具进审批链）

| ID | 子任务 | 验收标准 |
| --- | --- | --- |
| T38.1 | 新 C 层设置 `piBridge.otherApproval`（`off` / `confirm`，默认 `off`）+ 设置面板 + nls + README | 默认 `off` 时行为与现在完全一致（MCP 工具不弹任何东西） | `guard-core`：`OtherApproval` 类型 + `argsPreview()`（400 字符截断）+ 其它工具审批分支；`settings-values` / `settings-schema` / package.json + nls（`piBridge.otherApproval`）；协议与 approvals 透传 `argsPreview`；审批卡展示参数摘要。用例：guard-core 5 条（off/confirm/reject/cancel/allowUnsafe/截断）、settings-values 1 条、webview 1 条；文档：rpc-adapter §4.6、settings-mapping、ui-and-state §4.5、README×2 | ✅ |
| T38.2 | guard：`otherApproval=confirm` 时对 `mcp__*` 与未知工具生成提案（无文件 diff）+ 审批 | ① 出现审批卡（工具名 + 参数摘要），选项 Apply / Reject；② Reject 时模型收到含工具名的拒绝原因；③ `allowUnsafe` 仍优先 | `guard-core`：`OtherApproval` 类型 + `argsPreview()`（400 字符截断）+ 其它工具审批分支；`settings-values` / `settings-schema` / package.json + nls（`piBridge.otherApproval`）；协议与 approvals 透传 `argsPreview`；审批卡展示参数摘要。用例：guard-core 5 条（off/confirm/reject/cancel/allowUnsafe/截断）、settings-values 1 条、webview 1 条；文档：rpc-adapter §4.6、settings-mapping、ui-and-state §4.5、README×2 | ✅ |
| T38.3 | 提案带 `argsPreview`（截断的 JSON），审批卡展示；`autoApproveOther` 生效 | ① 卡片能看到参数摘要（≤ 400 字符）；② 打开自动批复后这类提案直接应用、卡片显示「自动应用」；③ 带命中规则的危险命令仍不进自动批复 | `guard-core`：`OtherApproval` 类型 + `argsPreview()`（400 字符截断）+ 其它工具审批分支；`settings-values` / `settings-schema` / package.json + nls（`piBridge.otherApproval`）；协议与 approvals 透传 `argsPreview`；审批卡展示参数摘要。用例：guard-core 5 条（off/confirm/reject/cancel/allowUnsafe/截断）、settings-values 1 条、webview 1 条；文档：rpc-adapter §4.6、settings-mapping、ui-and-state §4.5、README×2 | ✅ |
| T38.4 | 测试与文档 | `guard-core`：off 不问 / confirm 问 / reject 理由 / argsPreview；`settings-values` 与 `schema`；`webview` 卡片渲染；`rpc-adapter §4.6`、`settings-mapping`、`ui-and-state §4.5` | `guard-core`：`OtherApproval` 类型 + `argsPreview()`（400 字符截断）+ 其它工具审批分支；`settings-values` / `settings-schema` / package.json + nls（`piBridge.otherApproval`）；协议与 approvals 透传 `argsPreview`；审批卡展示参数摘要。用例：guard-core 5 条（off/confirm/reject/cancel/allowUnsafe/截断）、settings-values 1 条、webview 1 条；文档：rpc-adapter §4.6、settings-mapping、ui-and-state §4.5、README×2 | ✅ |


## 1.27 批次二十八：F01 落地（审批后回看 diff）

| ID | 子任务 | 验收标准 |
| --- | --- | --- |
| T39.1 | 工具卡片：`edit`/`write` 卡片在结束（`ok`/`error`）后显示「查看 diff ↗」 | 已应用 / 自动应用 / 已拒绝 / 无审批结果的写入卡片都能看到入口；运行中不显示 | `tool/open-diff`（webview→宿主）→ `host.openProposalDiff` 按 toolCallId 读 spool 并用 `readOnly` 打开；`DiffPanel`/`diff-panel-html` 支持只读（无 Apply/Reject/评论，只有关闭 + Esc）；`ToolCard` 在 edit/write 结束后显示「查看 diff ↗」；过期提示 `approval.expired`。用例：`diff-panel-html` 2 条、`webview` 1 条；文档 ui-and-state §4.4/§4.5 | ✅ |
| T39.2 | 新消息 `tool/open-diff`（webview → 宿主）：按 `toolCallId` 读 spool，不依赖待决 dialog | 点击后编辑器区打开**同一份提案**的 diff（文件 rail + hunk）；不改变待决审批路径 | `tool/open-diff`（webview→宿主）→ `host.openProposalDiff` 按 toolCallId 读 spool 并用 `readOnly` 打开；`DiffPanel`/`diff-panel-html` 支持只读（无 Apply/Reject/评论，只有关闭 + Esc）；`ToolCard` 在 edit/write 结束后显示「查看 diff ↗」；过期提示 `approval.expired`。用例：`diff-panel-html` 2 条、`webview` 1 条；文档 ui-and-state §4.4/§4.5 | ✅ |
| T39.3 | `DiffPanel` 只读模式：隐藏动作行、行内评论、快捷键应用；Esc 关闭 | 只读时看不到 Apply/Reject/Apply all，也不能提交评论 | `tool/open-diff`（webview→宿主）→ `host.openProposalDiff` 按 toolCallId 读 spool 并用 `readOnly` 打开；`DiffPanel`/`diff-panel-html` 支持只读（无 Apply/Reject/评论，只有关闭 + Esc）；`ToolCard` 在 edit/write 结束后显示「查看 diff ↗」；过期提示 `approval.expired`。用例：`diff-panel-html` 2 条、`webview` 1 条；文档 ui-and-state §4.4/§4.5 | ✅ |
| T39.4 | 提案过期与测试 | ① spool 里没有该 `toolCallId` 时提示「提案已过期（24 小时后清理）」而不是报错；② 用例覆盖 html 只读渲染 + webview 入口；③ 文档（ui-and-state §4.4/§4.5）同步 | `tool/open-diff`（webview→宿主）→ `host.openProposalDiff` 按 toolCallId 读 spool 并用 `readOnly` 打开；`DiffPanel`/`diff-panel-html` 支持只读（无 Apply/Reject/评论，只有关闭 + Esc）；`ToolCard` 在 edit/write 结束后显示「查看 diff ↗」；过期提示 `approval.expired`。用例：`diff-panel-html` 2 条、`webview` 1 条；文档 ui-and-state §4.4/§4.5 | ✅ |


## 1.28 批次二十九：两个交互 bug（0.0.4 反馈）

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T40.1 | 自动批复快捷开关点了没反应 | ① 宿主白名单放行 `auto-approve/set`；② 新增 `test/webview-messages.test.ts`：用映射类型强制"每个 WebviewToHost 种类都要有样例并能被解析"，新增消息忘了放行会**编译失败**；③ 顺带补上被丢掉的 `tool/thumbnail/request` 与 `tool/open-diff` | `views/sidebar.ts` 白名单补 `auto-approve/set` / `tool/thumbnail/request` / `tool/open-diff`；`parseWebviewMessage` 导出；新增 `test/webview-messages.test.ts`（映射类型强制样例齐全 + 非法形状拒绝），2 条用例；`host.integration` 增加端到端断言（发 `auto-approve/set` → 配置写入 → 状态回包） | ✅ |
| T40.2 | 重试条的「停止重试」被挤成竖排 | ① 按钮独立类名 `.retryStop`：`flex: 0 0 auto` + `nowrap`；② 重试条本身 `flex-wrap: wrap`，窄宽时整块换行而不是压扁按钮 | `RetryBar` 改用 `.retryStop`（`flex:0 0 auto` + `nowrap`），`.retryBar` 改 `flex-wrap: wrap`；窄宽时整条换行，按钮不再竖排 | ✅ |


## 1.29 批次三十：队列条列出全部消息

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T41 | 队列条只显示"首条摘要 + 计数"，看不到后面排了什么 | ① 每条排队消息单独一行，steering 在前、followUp 在后，各带标签；② 头部是分组计数 + 清空；③ 超过 5 行在列表内滚动；④ 空队列不渲染 | `QueueBar` 改为「头部计数 + 逐条列表」：`queueBar` 增加 `queueHead`/`queueList`，列表 `max-height:96px` 内部滚动；每行 `queueTag` + 原文（`title` 悬停看全文）。用例：`webview` 1 条（4 条消息全部渲染 + 分组计数 + 每行标签） | ✅ |


## 1.30 批次三十一：重试条消失时机

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T42 | 重试条在重试成功后会延迟消失（只等 `auto_retry_end`，上游事件顺序不一致时就挂着） | ① 重试的开始与结束都收敛到 `SessionViewModel.applyEvent`；② `agent_start` / `auto_retry_end` / `agent_settled` / `message_start` 任一到达即清；③ 失败时仍保留 `finalError` 通知 | `SessionViewModel.applyEvent`：`auto_retry_start` 写入 `retry`，`agent_start` / `auto_retry_end` / `agent_settled` / `message_start` 清空；`session.ts` 删掉重复的 `setRetry` 调用（只留 `finalError` 通知）。用例：`view-model` 4 条（成功/开始跑/本轮结束或新消息/失败） | ✅ |


## 1.31 批次三十二：0.0.5 发布

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T43 | 0.0.5 stable 收口：发布前多轮回归、版本号、CHANGELOG、`develop → main`、tag 与 `release/v0.0.5` | ① 回归全绿（typecheck / lint / test / build / bench / bench:render / 真实 pi / 冒烟 / 打包）；② main 上 tag 与 release 分支同一提交；③ 市场发布走 `publish.yml`（`pre_release=false`） | 两轮回归全绿：typecheck / lint / test（355 passed）/ build（gzip 75.3KB）/ bench / bench:render（137.4ms、3.57ms）/ 真实 pi 6/6 / package（0.0.5，15 文件 218KB）/ check:package（15 ≤ 40）/ smoke:vscode（14 条命令、activate 55ms）；版本 0.0.5，CHANGELOG 定稿；`develop → main`（--no-ff）、`v0.0.5` tag 与 `release/v0.0.5` 同提交；市场发布走 `publish.yml`（pre_release=false）。**已上架**：市场 latest = 0.0.5，pre-release 标记为无，发布时间 2026-12-01 14:25Z（workflow run 46665517931 / release/v0.0.5 / `af2f94f`） | ✅ |


## 1.32 批次三十三：0.0.5 后自查（M03 / 第四轮审查 / F02 评估）

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T44 | M03 自动化：干净环境安装 0.0.5 冒烟（安装 vsix → 洗掉 PATH 与 pi 变量 → 启动并激活） | ① `npm run smoke:installed` 可重复执行；② 断言视图/命令/activate 正常且 `detectPi` 不抛错；③ 结果写进 review 文档 | `scripts/smoke-installed.mjs`（临时 profile + 空壳 harness 触发测试运行器）、`test/smoke/extension-smoke.cjs` 增 `PI_BRIDGE_EXPECT_MISSING_PI` 分支；实测 0.0.5 → activate 77ms | ✅ |
| T45 | 第四轮代码审查（0.0.2 之后的新模块） | 发现的问题逐条修复并补用例；结论写进 `docs/review-0.0.1.md §11` | R4-1 空 diff 面板、R4-2 只读面板迟到回包、R4-3 快速修复诊断来源、R4-4 等待时空转、R4-5 新建文件 diff；用例 +1（无文件提案不显示审阅入口） | ✅ |
| T46 | F02 评估（工具输出全文落盘） | 给出"做/不做"的结论与理由，写进 todo §3 | 结论：不做。理由：截断提示已表达"输出过长"；落盘引入临时文件生命周期/清理/隐私成本；无用户反馈支撑 | ✅ |


## 1.33 批次三十四：补齐审查留档的覆盖缺口

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T47 | 编辑器快捷入口的宿主路径用例（`collectEditorContext` / CodeActionProvider / 两个命令） | ① 有选区时取选区、空选区时展开到光标行；② 诊断按范围过滤并带行号级别；③ Provider 始终给 Add、仅 `context.diagnostics` 非空时给 Fix；④ 两个命令分别走「追加」与「发送，失败退回追加」 | `test/editor-actions-host.test.ts` 6 条：有选区取选区 / 空选区展开到光标行 / 无编辑器返回 null / 诊断按范围过滤 / Provider 始终给 Add 且诊断非空才给 Fix（`isPreferred`）/ Add 追加不发送、Fix 直接发送且失败退回追加。桩扩展：`__stub.activeTextEditor`、`__stub.diagnostics`、`__stub.codeActionProviders`、`window.activeTextEditor` getter、可注入 `update` | ✅ |
| T48 | 依赖与文档体检：`npm audit`、i18n 未引用 key、README 命令表与 `package.json` 同步 | ① 生产依赖无高危；② 未引用的 i18n key 有清单且能解释；③ README×2 命令条数与清单一致（不一致就修） | 生产依赖 `npm audit --omit=dev` → **0 vulnerabilities**（`dependencies` 为空，运行时全部打包进产物）；dev 链 6 条（vitest/vite/esbuild 传递依赖，含 2 critical）——尝试升级被 peer 冲突挡住（vitest 5 需要更高 @types/node），记录为后续专项 F04，不在本批强行升级；i18n 清掉 16 个未引用 key（`header.*`/`transcript.empty.*`/`notice.shellBlocked` 等），剩余 276 个 key 全部有引用；README×2 命令表与 14 条命令一致（最后一行合并了 3 条只读命令） | ✅ |


## 1.34 批次三十五：hotfix 演练（0.0.5 → 0.0.6）

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T49 | hotfix 演练：`release/v0.0.5` → `hotfix/*` → 回 release → develop → main → `v0.0.6` | ① 分支按 `git-workflow.md §6` 走完整条链路；② 内容是一个真实小修复（不是空提交）；③ 四道门 + 冒烟全绿；④ `main` 打 patch tag，release 分支跟进同一提交 | 走完 `release/v0.0.5` → `hotfix/retry-bar-zero` → 回 release → develop → main → `v0.0.6`；内容为真实小修（重试条 0s 文案 + 1 条界面用例）；四道门 + bench + 两种冒烟 + 真实 pi 6/6 全绿；`v0.0.6` tag 打在 main，release/v0.0.5 已快进到同一提交；CI（main / release）全绿 | ✅ |


## 1.35 批次三十六：图标重做（像素 π）

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T50 | 图标重做：去掉桥拱、放大 π、按像素网格重绘（主图标 + 活动栏图标同构） | ① `icon.svg` 像素块拼成（16px 单元 × 6×6 网格、四周 16px 安全区、每块 `objectBoundingBox` 渐变），无桥拱；② `icon-activity.svg` 24×24、纯 `#000000`、像素块（多个 `<rect>`）形态、3px 单元 6×6 网格、四周 ≥3px 安全区（满足 §3.2 的 ≥2px 下限）；③ PNG 由脚本派生且尺寸/alpha 正确；④ `assets/README.md §3/§4` 同步 | `assets/icon.svg`：16px 单元 × 6×6 网格，横梁 32px 厚、腿 32px 宽、间距 16px，每块 `objectBoundingBox` 渐变（#FFFFFF→#E2ECFF），四周 16px；`assets/icon-activity.svg`：3px 单元、6×6、纯 `#000000`、3px 安全区、与主图标同构；`sh scripts/render-icons.sh` 重新派生 128/256/512；`assets/README.md §3/§4` 同步。验证：lint / test（365 passed）/ build / package（15 文件，含新图标） | ✅ |


## 1.36 批次三十七：消息裁剪提示改为一次性

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T51 | 「已丢弃最早的 N 条消息」常驻消息流，占位置且无法消除 | ① 改为一次性 toast（8s 自动消失，不进流内记录）；② 按 200 条一批裁剪，所以不会每来一条消息就弹一次；③ §6.3 判定表同步把 `transcript.trimmed` 移到 transient | `SessionViewModel.applyEvent` 里 `transcript.trimmed` 从 `addNotice` 改为 `flash`（一次性 toast）；裁剪仍按 `TRIM_BATCH=200` 批量进行，不会逐条弹；`ui-and-state §6.3` 判定表把它移到 transient 组；用例 `view-model.test.ts` 改为断言 `transient === true`；T99 追加常驻 `trimmed` 分隔条作为窗口边界标记，二者分工见 `ui-and-state §6.3` | ✅ |


## 1.37 批次三十八：通知出口收敛（不再常驻）

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T52 | 审查所有 `addNotice` 常驻项：消息流不再渲染通知；需要注意的走 VS Code 系统通知 + OutputChannel；其余走 toast | ① `Transcript` 不渲染任何 notice；② `PiSession` 依赖新增 `report`，宿主实现为 OutputChannel + `showXxxMessage`；③ 崩溃/重启耗尽/协议失步/重试失败/撤销失败/设置写入失败/`allowUnsafe` 走 `report`；④ `ui-and-state §6.3` 重写为四个出口 | `Transcript` 删掉 notices 渲染与相关滚动依赖（`systemNotice` 仅剩助手 toolCall 占位还在用）；`SessionDeps` 新增 `report(level,text)`，宿主实现为 OutputChannel + `showXxxMessage`；改走 `report` 的站点：崩溃、重启耗尽、协议失步、重试最终失败、撤销失败/非 git、设置写入失败、`allowUnsafe`；`ui-and-state §6.3` 重写为「toast / VS Code 通知 / Output / 流」四个出口。用例：`webview` 新增「普通通知也不再进消息流（只弹 toast）」 | ✅ |


## 1.38 批次三十九：0.0.7 发布

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T53 | 0.0.7 收口：回归（含 grep 审计出的 `extensionUiNotices` 语义漂移）、版本号、CHANGELOG、`develop → main`、tag 与 `release/v0.0.7` | ① 回归全绿（typecheck / lint / test / build / bench / bench:render / 真实 pi / 两种冒烟 / 打包）；② 语义漂移已修（设置文案 + `noticesInStream`→`notifyToast` 改名）；③ tag 与 release 分支同提交；④ 市场发布走 `publish.yml`（`pre_release=false`） | 回归三轮：typecheck / lint / test（366 passed）/ build（gzip 74.8KB）/ bench / bench:render / 真实 pi 6/6 / package（0.0.7，15 文件 197KB）/ check:package / smoke:vscode（71ms）/ smoke:installed（50ms）；发现并修 2 处漂移（`extensionUiNotices` 文案与 `notifyToast` 命名、`status-surfaces #17` 扩展错误呈现）；版本 0.0.7，CHANGELOG 定稿；`develop → main`（--no-ff）、`v0.0.7` tag 与 `release/v0.0.7` 同提交 | ✅ |


## 1.39 批次四十：新需求分析（待评审）

| ID | 项 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| T54 | 需求分析：`/goal`（完成条件跨轮续跑）与 subagents；要求两个命令**注入 pi 进程**并由 `get_commands` 提供（不装任何 pi 扩展） | ① 上游定义核对（Claude Code `/goal`、opencode `steps` 语义）；② 用真实 pi 1.7.0 探针验证注入通道；③ 给出能力边界/方案/红线核对/验收/分期 | `docs/proposals/loop-goal-subagents.md`：探针证明「用户级/项目级 prompt 模板会出现在 `get_commands`（source=prompt）」、「`--prompt-template` 在 RPC 下不生效」、「`--append-system-prompt` 可用」；方案=`-e` shim（零写入，非安装）+ 宿主状态机；预算语义取自 opencode `steps`（落地时统一改叫 `rounds`；末步文字收尾已由 T196 取消，改为每轮先评审、done 优先于超限）；红线核对表证明不装扩展。结论已落地：子项 T55–T62、T64、T67–T69 均 ✅；T63 由 T190 交付（③ 删除清理见 T243，🟨） | ✅ |
| T55 | `/pi-goal` P1-1：命令 shim（`-e` 注入，零写入）+ 启动参数 + 构建产物 | ① `dist/pi-bridge-agent.js` 只做 `registerCommand("pi-goal")`，handler 仅提示"用 Pi Bridge"；② 启动参数追加第二个 `-e`，缺失时不影响 guard；③ 真实 pi 1.7.0 `get_commands` 返回 `source:"extension"`；④ 运行前后 `~/.pi/agent` 无任何文件变更（安装/扩展/配置三个目录）；⑤ 单测覆盖参数拼装 | `src/pi-bridge-agent/extension.ts`、`scripts/build-extension.mjs`（新增 agentOptions）、`src/extension/core/launch-args.ts`（`commandScript`）、`host.ts`（存在才注入）；验证：`pi --mode rpc -e dist/pi-bridge-agent.js` → `get_commands` 命中 `pi-goal/extension`；执行 `/pi-goal` 只产生一条 notify；`~/.pi/agent` 前后快照 0 变化；`test/launch-args.test.ts` 4 例全绿；回归：typecheck / lint / vitest 387 passed / build（gzip 75.8KB） | ✅ |
| T56 | `/pi-goal` P1-2：宿主状态机（条件 / 步数预算 / 续跑 / 暂停 / 完成判定） | ① `/pi-goal <条件> [--rounds N]`、`stop/status/resume/--rounds N` 全部生效（历史名 `--steps`，实现为 `rounds` / `piBridge.goalMaxRounds`）；② `steps=0` 不限（注：`0=不限` 已取消，上限统一走 `piBridge.goalMaxRounds`，默认 50；每轮先评审、done 优先于超限由 T196 引入）；③ settle 后读 `get_last_assistant_text`，命中 `GOAL_DONE` 结束；④ 连续 3 轮无工具调用自动暂停；⑤ Esc 中止 = 暂停，命令本身不发给 pi | `src/extension/core/goal.ts`（纯函数）、`session.ts`（`runGoalCommand` / `advanceGoal` / `controlGoal`）、`rpc/client.ts`（`getLastAssistantText`）、`slash.ts`（`pi-goal` 本地意图）；`test/goal.test.ts` 17 例 + `prompt-builder.test.ts` 补充；回归全绿 | ✅ |
| T57 | `/pi-goal` P1-3：目标横幅（UI + 契约 + 原型） | ① `ChatState.goal` + VM `setGoal`；② 横幅槽位在 `banner` 与 `transcript` 之间，显示条件/状态/步数，按钮暂停·继续·停止；③ 设置项 `piBridge.goalMaxSteps`（`0`=不限；注：后改名 `piBridge.goalMaxRounds`、`0=不限` 已取消，见 T60–T62/T196）；④ 文档与原型同步（AGENTS D26、ui-and-state §4.0.1、settings-mapping、原型 chat-main） | `src/webview/surfaces/GoalBar.tsx` + `registry.tsx` + `app.module.css`（`.goalBar`）；`docs/prototypes/generate.py` 重新生成 chat-main 明暗两套；`package.json`/`package.nls*.json` 新增 `goalMaxSteps`（后由 T60–T62 改为 `goalMaxRounds`）；`test/goal-bar.test.tsx` 3 例；回归全绿 | ✅ |
| T58 | `/pi-agent`（P2）：只读子代理 | ① 宿主 spawn 一次性 `pi --print --no-session --no-extensions ... --tools read,grep,find,ls`；② 结果以本地卡片进消息流（不进主会话）；③ 命令经 `-e` shim 按开关声明；④ 单飞 / 120s 超时 / 可取消；⑤ 写盘子代理不做 | 分支 `feature/pi-agent`；实现见 T67/T68；方案 `docs/proposals/loop-goal-subagents.md §5` | ✅ |
| T67 | `/pi-agent` 命令面：实验开关 + shim 按需注册 + 设置 | ① `piBridge.subagentEnabled`（默认关）/`agentTimeoutMs`；② `PI_BRIDGE_COMMANDS=goal,agent` 控制 shim 注册，关闭项不出现在 `get_commands`；③ `/pi-agent <任务>\|cancel` 解析；④ 设置面板 C 组可见 | `pi-bridge-agent/extension.ts`、`host.ts`（flags/env）、`slash.ts`、`package.json`/`package.nls*`/settings-schema；实测 `PI_BRIDGE_COMMANDS=agent` → `get_commands` 只有 `pi-agent`，`goal` 反之 | ✅ |
| T68 | `/pi-agent` 执行与卡片：子进程、单飞、超时、取消、回注 | ① `SubagentRun` 收集 stdout/stderr、SIGTERM→SIGKILL、超时；② 本地卡片 `upsertLocalNode`（运行中/完成/失败/取消）；③ 卡片「取消」「发给 pi」；④ 单飞拒绝并发 | `core/subagent.ts`、`session-view-model.ts`（upsertLocalNode）、`transcript.ts`、`tool-renderers/registry.tsx`、`host.ts`；用例：`subagent.test.ts` 6 例（参数/正常/失败/超时/取消）、webview 卡片按钮、`webview-messages` 白名单 | ✅ |
| T69 | 主 agent 主动调用子代理：`pi_subagent` 工具 + 角色可扩展 | ① 工具经 shim `registerTool` 声明（普通 JSON Schema，`{task, role?}`）；② 主 agent 调用后输出作为工具结果回到当前轮；③ 角色 `explore`/`review`/`test` + `piBridge.subagentRoles` 覆盖，工具强制收窄到只读集；④ `/pi-agent [--role id]` 与工具共用同一份角色解析；⑤ 子进程 `--no-extensions` 防递归、`--no-session` 不落盘；⑥ 真实 pi 冒烟：工具出现在工具列表并能完成一次调用 | `shared/agent-roles.ts`、`pi-bridge-agent/subagent-tool.ts`、`pi-bridge-agent/extension.ts`、`host.ts`（`PI_BRIDGE_SUBAGENT` 环境变量 + `--role`）、`subagent.ts`（`tools` 可配置）；用例：`agent-roles.test.ts` 11 例、`subagent-tool.test.ts` 8 例、`pi-bridge-agent.test.ts` 5 例；真实 pi：`List the exact names of all tools…` → 输出含 `pi_subagent`，并成功调用一次返回 `src/shared` 文件清单；回归：typecheck / lint / vitest 445 passed ×2 / build（gzip 76.8KB）/ bench / package（18 文件 214.1KB）/ check:package / smoke:vscode（75ms）/ smoke:installed（57ms）/ live 7/7（含 shim 按开关注册）；回给模型的文本上限 32k 字符（超出截断标注） | ✅ |
| T70 | 修复：开了自动批复后，写盘仍弹出带 Apply 的 diff 面板（新文件尤其明显） | ① 自动批复判定提前到 `onProposalAttached` 之前；② 自动批复成功直接回包并 return，不再打开 diff 面板（卡片仍可「审阅 diff ↗」）；③ 未自动批复时行为不变；④ 自动批复开启但没有批时在 Output 记录原因（no proposal / reason / policy off） | `dialog-bridge.ts attachProposal` 顺序修正 + `host.ts` 诊断日志；用例：`dialog-bridge.test.ts` 两条（自动批复不触发 attached、未自动批复仍触发）。根因：面板先于自动批复打开，且面板上的 Apply 回包到达时请求已结束，日志里表现为 `忽略已失效的回包`；回归：vitest 444 passed ×3 / build（gzip 76.8KB）/ bench / package（18 文件 213.9KB）/ check:package / 两种冒烟 | ✅ |
| T71 | 分支版本号提升到 0.0.8（`/pi-goal` + `/pi-agent` 两个实验能力） | ① `package.json` / `package-lock.json` 同步；② CHANGELOG 增加 0.0.8 小节；③ 产物名与冒烟脚本按新版本跑通；④ 不在 feature 分支打 tag | `npm version patch --no-git-tag-version` → 0.0.8；CHANGELOG `0.0.8 — 2026-12-02`；回归见 T69/T70 证据 | ✅ |
| T72 | `/pi-agent` 可见性：失败原因 + 执行过程 | ① 子代理改用 `pi --mode rpc`，读取 `tool_execution_*` / `message_end` / `agent_settled` 生成 trace；② 卡片新增「失败原因」行（stderr/退出码/超时/取消）；③ 运行中每 250ms 节流刷新执行过程（直接铺开），结束后折叠可回看（最多 120 步）；④ 只取 assistant 文本作结论，避免 toolResult 文件内容冒充输出/失败原因；⑤ `pi_subagent` 工具路径保持输出即结果（trace 不回注模型） | `core/subagent.ts`（RPC 事件流 + trace）、`host.ts`（写 trace 到卡片）、`protocol.ts`（`AgentTraceStep`）、`registry.tsx` + CSS；用例：subagent 7 例（含 trace）、webview「失败原因 + 执行过程」；文档 ui-and-state §4.0.2、status-surfaces #29、rpc-adapter §3.6；回归：vitest 447 passed ×2 / build（gzip 77.5KB）/ bench / package（18 文件 217.6KB）/ check:package / smoke 38ms·60ms / live 7/7 / 真实 pi 嵌套调用返回 src/shared 报告 | ✅ |
| T73 | `/pi-agent` 打磨：可配置不超时、过程可开关、过程用卡片 + Markdown | ① `piBridge.subagentTimeoutMs` 支持 `0`（不超时），面板/JSON 都可设；② 过程区提供「查看/隐藏」按钮，运行中默认展开、结束后默认折叠；③ 过程里的工具调用复用普通工具卡片，文字用 Markdown 渲染；④ 协议 `AgentTraceStep.args` 保留原始参数 | `subagent.ts`（timeout 0）、`host.ts`、`subagent-tool.ts`、`AgentTrace.tsx`（新）、registry/CSS、i18n；用例：subagent「timeout=0」、webview「运行中展开/隐藏 + Markdown + 工具卡片」；配置与文档同步 | ✅ |
| T74 | 修复：`agentTimeoutMs=0` 仍报 "timed out after 5s"；运行中过程可收起 | ① 宿主侧去掉 `Math.max(5000, …)`，统一 `resolveSubagentTimeout`（0 保持 0，负数回退默认）；② shim 工具配置复用同一函数；③ 运行中过程区按钮可收起/展开（已有，补回归用例）；④ 版本升到 0.0.9，便于区分旧的同版本 vsix | `subagent.ts`、`host.ts`、`subagent-tool.ts`、`test/subagent.test.ts`「resolveSubagentTimeout」；CHANGELOG/版本号 | ✅ |
| T75 | 设置项改名：`agent*` → `subagent*` | ① `subagentEnabled` / `subagentTimeoutMs` / `subagentRoles` 三键同步到 package.json、nls、设置面板、宿主读取、文档；② 旧 `agent*` 键不再读取；③ 版本 0.0.10，便于区分旧构建 | 全局替换 + `settings.test.ts` 断言新键；CHANGELOG 记录不兼容改名 | ✅ |
| T76 | 修复：`smoke:installed` 按字典序选 vsix，0.0.9 会排在 0.0.10 后面 | ① 改为按 mtime 选最新产物；② 重跑冒烟确认测的是 0.0.10 | `scripts/smoke-installed.mjs`；`✓ 安装包冒烟通过（pi-bridge-0.0.10.vsix）` | ✅ |
| T77 | 审查 P1-1：审批 spool 24h/20MB 清理落地 | ① `pruneProposalSpool(spoolDir)`：删超期文件、按会话裁剪到 20MB、清空目录；② activate 时跑一次；③ 单测覆盖超期删除/未超期保留/超量裁剪 | `core/spool.ts` + `host.initialize`；`test/spool.test.ts` 3 例；回归 460 passed | ✅ |
| T78 | 审查 P1-2：`protectedGlobs` / `bashDenyPatterns` 空数组回退默认值 | ① 宿主读取与 guard 解析都回退默认；② 只有 `allowUnsafe` 能完全关拦截 | `settings-values.ts`、`guard-core.ts`；用例：空数组 → 默认规则 | ✅ |
| T79 | 审查 P2-1：guard 的 select 带 timeout | ① `ctx.ui.select(title, options, { timeout })`；② 桥在 timeout-500ms 主动取消，`waiting-user` 不再卡死 | `pi-guard/extension.ts`；`test/guard-extension` 或守卫用例 | ✅ |
| T80 | 审查 P2-2：bash 的 allowlist 下移到危险判定之后 | ① 危险命令永远走二次确认；② 删掉"先放行 allowlist"的排序隐患 | `guard-core.ts` + 用例 | ✅ |
| T81 | 审查 P2-3：消息裁剪提示改用显式 `dropped` 计数 | ① `TranscriptState.dropped` 由 `commit` 累加；② VM 只按该差值提示，去重不再误报 | `transcript.ts`、`session-view-model.ts` + 用例 | ✅ |
| T82 | 审查 P2-4：transcript 补丁带 `rev`，越界/跳号触发 resync | ① 宿主每条补丁自增 rev；② webview 校验 rev 与 index，异常回 `webview/resync`；③ 宿主重发 reset | `protocol.ts`、`sidebar.ts`、`store.ts`、`App.tsx` + 用例 | ✅ |
| T83 | 子代理代码审查（用项目自己的只读 subagent）后的修复 | ① trace 截断后重建 toolIndex，避免下标错位/数组空洞导致崩溃与单飞锁不释放；② stdin EPIPE 兜底、进程已退出不再发信号；③ stdout/buffer 截断标记与上限；④ 超时错误附带的 partial output 也走 32k 上限；⑤ 自动批复按请求自身的接受值（Run/Apply）；⑥ 审批标记大小写归一；⑦ 运行结束自动折叠过程；⑧ shim 契约文档补 `pi_subagent` 工具 | `subagent.ts`、`subagent-tool.ts`、`dialog-bridge.ts`、`approval-ledger.ts`、`AgentTrace.tsx`、`rpc-adapter §3.6`、AGENTS D26；用例：130 步 trace 截断、超时截断、Run 自动批复、大小写归一 | ✅ |
| T84 | 流程契约：开发完必须用 subagent 做一次干净 review（R13，原始登记；已由 T98 收紧） | ① AGENTS 红线 R13；② `docs/engineering.md §4.1` 定义触发、跑法、干净判据、证据与例外；③ `git-workflow §4.1` 每次 commit 前门禁 + `§5` 合并前置条件；④ 后续批次按此执行并留证据 | 见 T98（本项为原始登记） | ✅ |
| T85 | Markdown 增加 GFM 表格渲染 | ① 解析器识别表头 + 分隔行（支持 `:--`/`:-:`/`--:` 对齐、列数不齐补空、转义 `\|`）；② 渲染为 table/thead/tbody，单元格走行内格式；③ 样式含边框、表头底色、横向滚动；④ 无分隔行的竖线文本仍按段落处理 | `markdown-parser.ts`、`Markdown.tsx`、`app.module.css`；用例：`markdown.test.ts` 12 例（含转义/围栏/块边界/流式/截断）+ webview 表格渲染（对齐/加粗）；R13 subagent 审查（10 次工具调用/112s）后修 P2（表格吃掉后续引用/列表行）与 P3（转义竖线、行列上限、CSS、scope、用例缺口） | ✅ |
| T86 | 主 agent 调用的 `pi_subagent` 也保留工具卡片，并展示执行过程/失败原因 | ① `tool_execution_end` 解析 `result.content`（文本）与 `result.details`；② shim 在 details 里回传压缩后的 trace（60 步）与 error；③ transcript 写进卡片（trace/agentError）；④ `pi_subagent` 渲染器复用执行过程组件；⑤ 卡片保留在消息流 | `records.ts`、`transcript.ts`、`subagent-tool.ts`、`registry.tsx`；用例：records 解析、transcript 写入/非法 trace、重放（message_end 窄化）、超体积 details、tool isError 结果、webview 展开与失败原因；按 R13 三轮 subagent 审查（12→10→6 次工具调用，结论 No findings） | ✅ |
| T87 | 排查：工具卡片是否覆盖所有工具与 MCP 调用 | ① 代码审计：卡片只依赖 tool_execution_*/toolResult，无内置工具白名单；② 真实 pi + mock MCP server（stdio，direct）验证：`mcp__mock__echo` 的 start/end 带 args/result、toolResult 带 toolCallId/toolName/isError/details；③ 修 structuredContent-only 结果空白（退化为 JSON）、MCP 摘要附首个字符串参数；④ 补 MCP 事件/卡片/重放/渲染用例 | `records.ts`（toolResultText 回退）、`registry.tsx`（mcp 摘要）、用例：`transcript.test.ts` MCP 4 例（content / structuredContent / 图片占位 / 超限 / 重放）+ webview MCP 与未知工具卡片；mock stdio MCP server 真实 pi 探针：`mcp__mock__echo` start/end 带 args/result、toolResult 带 toolCallId/toolName/details；R13 三轮 subagent 审查（8→6→6 次工具调用，第三轮 No findings） | ✅ |
| T88 | 全量审查（0.0.11）P1/P2 修复批次 | ① guard 配置原子写 + 写失败系统通知；② auto 模式也写只读提案，撤销按 existed 归类、未跟踪旧文件不再被 clean；③ 子代理单飞改为按会话 Map；④ 审批账本按会话隔离、git/trust/settings 切换时同步；⑤ resync 宿主处理；⑥ retry 事件 emit；⑦ 纯图片 prompt；⑧ 空历史 replay 清空；⑨ 跨会话提案按 sessionId 读取；⑩ 关停先回 cancelled、切换关面板；⑪ 非 aborted settle 收尾流式节点；⑫ goal 评审用会话自己的模型；⑬ 状态行 chips 可见；⑭ 抽屉/沙箱类 P3（`..foo`、Windows 绝对路径、transient toast 语义、completer 旧候选、FileReader 失败、guard locale） | 逐项见改动文件；新增 `atomic-write.test.ts`、ledger/auto 用例、VM retry、transcript settle、纯图片 prompt、Windows pathspec 等；R13 三轮 subagent 审查（37→9→6 次工具调用，第三轮验证通过、无阻断项）；回归：typecheck / lint / vitest 499 passed ×2 / build（gzip 79.0KB）/ bench / package（0.0.12，18 文件 223.5KB）/ check:package / smoke 58ms·54ms（0.0.12）/ live 7/7 | ✅ |
| T89 | 0.0.12 pre-release（已取消，由 T105 取代） | ① `feature/pi-agent` squash → `develop`；② `develop` → `main`（--no-ff）；③ `v0.0.12` tag 与 `release/v0.0.12` 同提交；④ 本地 pre-release vsix 与冒烟通过；⑤ 市场发布走 `publish.yml`（`pre_release=true`） | develop/main 合并提交 `375f418` 已存在；原 `v0.0.12` tag / `release/v0.0.12` 为历史流程产物，不再用于新预发布；改走 T105 的 pre-release 流程 | 🚫 |
| T90 | TUI 命令补齐 P0：宿主命令注册表 + 冲突策略 + 会话替换重建 | ① `src/extension/commands/`（HostCommand/parse/run/requiresIdle）；② 补全合并、pi 同名让位、拦截后不发 pi；③ fork/clone/switch/new 后停 goal/子代理、cancel 对话框、重建 VM 与入口；④ 单飞与 10s 超时 | 方案见 `docs/proposals/tui-commands.md §1、§4`；`shared/host-commands` + host 拦截/冲突门禁/会话切换清理；fake pi 集成验证命令不发 prompt、切换暂停 goal | ✅ |
| T91 | TUI 命令补齐 P1：`/model` `/thinking` `/name` `/copy` `/session` `/export(html)` `!!` | 各自 parse + RPC + QuickPick/剪贴板/面板；失败 toast；i18n | `runHostCommand` 已实现；QuickPick/InputBox/剪贴板/面板；host.integration 验证 `/model` `/thinking` `/name` 不发消息；`!!` payload 用例 | ✅ |
| T92 | TUI 命令补齐 P2：`/fork` `/clone` `/resume` | QuickPick/确认 + 会话替换重建（§4）；`/resume` 复用 session-index | `/fork` `/resume` `/tree` 复用历史面板；`/clone` 确认 + `cloneSession`；会话替换清理（goal/dialog/ledger/subagent/面板）已补 | ✅ |
| T93 | TUI 命令补齐 P3：`/tree` 只读面板 + fork-from-entry、`/session` 面板、`/export` JSONL、`/import`、`/settings` | `/tree` 用 `get_tree` 渲染 + 明确"fork 新分支"语义；import 校验 JSONL 后 switch；export JSONL 复制/校验 | `/session` 只读面板（HTML 单测）；`/tree`/`/resume` 复用历史面板；`/export` HTML/JSONL + 路径校验；`/import` 头校验/cwd 确认；`/settings` 复用面板 | ✅ |
| T94 | TUI 命令补齐收尾：文档/i18n/R13 审查/回归 | ui-and-state、rpc-adapter 命令表、proposal 定稿；subagent 审查；四道门 + bench + package + smoke + live | 回归：vitest 512 passed / build / bench / package / smoke / live；R13 三轮审查（19→6→6）后无阻断项；文档/CHANGELOG/版本 0.0.13 同步 | ✅ |
| T95 | 修复：恢复已有会话后 `pi_subagent` 工具不出现 | ① 复现：新会话工具在、`--session` 恢复后工具表缺；② 根因：pi 从 transcript 的 system message 还原 active tools，旧会话没有新工具；③ shim 在 `session_start` 补 `setActiveTools`、在 `before_agent_start` 补 `selectedTools`；④ 单测模拟 resume；⑤ 版本 0.0.14 | `src/pi-bridge-agent/extension.ts`、`test/pi-bridge-agent.test.ts`；debug 探针：恢复后 active 列表从缺少变为包含 `pi_subagent`；新会话/旧会话均验证注册 | ✅ |
| T96 | 修复：`ask_user_question` 自定义答案输入框被长标题顶出视口 | ① 复现：扩展把问题 + 选项 + preview 全塞进 `input.title`，整段铺开后输入框不可见；② `DialogLayer` 对 >3 行的 input 标题只显示首行，其余折叠进 `<details>`；③ 输入框保持可见可提交；④ 单测覆盖长标题折叠 + 自定义答案回包 | `DialogLayer.tsx`、`app.module.css`、i18n；用例：webview「长标题折叠」；0.0.15 | ✅ |
| T97 | 修复：启动参数/环境被冻结，改开关后"重启 pi"仍用旧参数 | ① `PiSession` 增加 `buildLaunch()`，每次 start/restart 现读配置重新组装 argv/env（含 `-e` shim、`PI_BRIDGE_*`）；② `buildSessionLaunch` 现读 goal/subagent 开关、guard 配置、模型/model；③ `subagentEnabled`/`goalEnabled` 归为 L2（面板提示重启）；④ 修 `createSession` 里误用 `this.vm`（应为局部 vm）取模型/对话框；⑤ 诊断日志仅 `PI_BRIDGE_DIAGNOSTICS=1` 时写并限 256KB；⑥ 工具被 allowlist 过滤时输出可检索诊断 | `session.ts`、`host.ts`、`settings-schema.ts`、`pi-bridge-agent/extension.ts`；用例：`fake-pi` restart 重新 buildLaunch、settings L2；真机 diag 验证 active/all 均含 `pi_subagent` | ✅ |
| T98 | 流程收紧：每次 commit 前必须跑 subagent review 直到无未解决 P0/P1/P2 | ① 四道门以 `git add -A` 后的暂存树为准；② P0/P1/P2 当轮修完，P3 可登记并写理由；复审重复命中原项按阻断计；③ 任何文件改动后重跑门禁与 review；④ `subagentEnabled=false` 不是豁免，仅宿主完全不支持时可写明未跑并附命令/报错；规则不追溯生效前提交 | `AGENTS.md R13/§7`、`docs/engineering.md §4.1`、`docs/git-workflow.md §4.1/§4.2/§5`；证据：`npm run typecheck && npm run lint && npm test && npm run build`；审查轮次见 `docs/review-0.0.15.md`，最终结论见提交说明的 `review:` 行 | ✅ |
| T99 | 消息裁剪后保留常驻折叠提示 | ① 裁剪时插入 `trimmed` 分隔条并显示累计条数；多次裁剪只更新同一条，不堆叠；② DividerBlock 本地化；③ 归约器测试断言首节点、累计值与唯一性 | `transcript.ts`、`DividerBlock.tsx`、`protocol.ts`、i18n；用例：`transcript.test.ts` 两次裁剪断言 | ✅ |
| T100 | 工具使用纪律：禁止 bash 替代读写编辑 | ① AGENTS 新增 R14；② `docs/engineering.md §3.1` 说明 read/edit/write 优先、bash 只做命令操作；③ 不再用 cat/sed/python heredoc 改源码或文档 | `AGENTS.md R14`、`docs/engineering.md §3.1` | ✅ |
| T101 | 降低模型用 bash 读写文件的倾向 | ① 主会话 `--tools +grep,+find,+ls`，消除 pi 的 “Use bash for file operations” 规则；② ask shim 注入文件工具 guideline；③ 文档同步启动参数与 prompt | `launch-args.ts`、`host.ts`、`pi-bridge-ask/extension.ts`、`settings-mapping.md`、`architecture.md`、`rpc-adapter.md`；用例：launch-args、ask guideline；门禁：typecheck/lint/vitest/build | ✅ |
| T105 | 增加 `pre-release/v<X.Y.Z>` 分支流程 | ① 从 develop 切预发布分支；② pre-release 固定从该分支发布；③ 下一次换号稳定版发布后删除；④ 文档/CI/发布 workflow 同步 | `docs/git-workflow.md §2/§5/§6/§7.2/§7.4`、`.github/workflows/ci.yml`、`.github/workflows/publish.yml`、`AGENTS.md §7`；验证：publish.yml 分支/tag 断言、ci.yml pre-release 触发、CHANGELOG；Actions 首次实跑待发布时观察 | 🟨 |
| T104 | 所有工具卡片默认折叠，不主动展开 | ① AgentTrace 初始 visible=false；② ToolCard 输出（含运行中/失败）默认隐藏，点击展开；③ 删除 maxToolOutputLines 失效设置；④ 文档/原型同步 | `AgentTrace.tsx`、`ToolCard.tsx`、package/nls/schema/protocol、`ui-and-state.md`、原型；用例：运行中/失败/空白/子代理折叠 | ✅ |
| T103 | 输入区状态简化为“工作中 / 等待输入” | ① 去掉阶段、工具名、计时；② 两态 + spinner/静态圆点；③ 未连接时不渲染；④ 文档同步 | `WorkingIndicator.tsx`、`app.module.css`、i18n、`ui-and-state.md`、`status-surfaces.md`；用例：`webview.test.tsx` 两态断言 | ✅ |
| T102 | 缩小 bash 与 edit/write 的审批/边界差异 | ① 后台会话的写盘提案不再立即 cancelled，保留到 guard 超时；② shell 写文件识别扩展到 `sed -i`/`cp`/`mv`/`perl -pi`/`dd`/`truncate`，命中 `protectedGlobs` 时按危险命令审批；③ 同步架构/protection 文档 | `dialog-bridge.ts`、`guard-core.ts`、`architecture.md`、`rpc-adapter.md`；用例：后台提案超时、sed/cp 保护路径 | ✅ |




















| T59 | `/pi-goal` 打磨：用户接管、崩溃暂停、步数恢复、并发结算 | ① 用户空闲发消息 → 目标暂停（steer/follow-up 不算）；② 进程崩溃/重启 → 暂停并提示；③ `steps` 用尽后改大上限可 `resume`；④ 续跑与 `agent_settled` 交错用 promise 链串行，不丢结算；⑤ 目标达成/用尽按完成通知策略弹系统通知；⑥ 假 pi 集成用例覆盖四条主路径 | `session.ts`（`goalQueue` / `pauseGoalForUserInput` / handleClose 暂停 / `canResume`）、`goal.ts`（`canResume`）、`host.ts`（`notifyGoal`，strategy=notifyOnComplete）、`test/goal-session.test.ts` 4 例；`status-surfaces #28`、`ui-and-state §4.0.1` 同步；回归：vitest 394 passed（连跑 3 次） | ✅ |
| T60 | `/pi-goal` P0：修 await 期间的状态覆盖（对齐 opencode 的 CAS） | ① 续跑推进在评审返回后、写入前比较 `id/updatedAt/status`，`pause`/`clear`/新目标优先；② 续跑发送失败只暂停本轮目标；③ 假 pi 用例：评审等待期间 `pause`，目标不得复活 | `session.ts` 新增 `replaceGoal(expected,next)`，`advanceGoalOnce` 在评审后重读并 CAS；`test/goal-session.test.ts`「评审期间 pause」用例通过 | ✅ |
| T61 | `/pi-goal` P1：`reason` + 停顿 + 目标净化（对齐 opencode） | ① `reason` 在完成/暂停/预算/停顿/崩溃时写入，横幅 tooltip 可见；② 4000 字符上限；③ 提示词转义并包 `<untrusted_objective>`；④ 同理由连续 3 轮计为停顿 | `goal.ts` 的 `tickGoal`/`MAX_STALLS`/`escapeObjective`；`test/goal.test.ts` 22 例覆盖；`docs/ui-and-state §4.0.1` 同步 | ✅ |
| T62 | `/pi-goal` P2：续跑消息在消息流里折叠 | ① kickoff/续跑带 `[[pi-goal]]` 前缀；② webview 折叠成一行（`目标已设置` / `目标 · 第 N 轮`），`<details>` 可展开；③ 导出与其它客户端保持原文 | `shared/constants.ts` GOAL_MARKER、`UserMessage.tsx` GoalMessage、`test/goal-bar.test.tsx` 折叠用例 | ✅ |
| T63 | `/pi-goal`：目标跨窗口持久化（对齐 opencode 的 `boot` 语义） | ① 按会话文件存 `workspaceState`；② 重载后显示 paused + reason；③ 会话删除时清理 | 已由 T190 交付（2026-12-07）：按会话文件 `piBridge.goal:<sessionFile>` 读写 `workspaceState`，重载/切会话以 paused+reason 恢复不自动续跑，切会话/fork 不继承（T199）；① ② 满足，③ 会话删除清理尚无删除入口 → 跟踪项 T243 | 🟨 部分完成（T243） |
| T64 | `/pi-goal` 收为实验性可选功能（`piBridge.goalEnabled`，默认关） | ① 关闭时不注入命令 shim、`/pi-goal` 不执行（只提示开启方式）、无横幅/评审；② 设置面板与 `settings.json` 都有开关，标 `experimental`；③ 切换后提示重启 pi（启动参数）；④ 文档/原型/CHANGELOG 同步 | `package.json` + `package.nls*`、settings-schema（C 组）、`session.ts` 门禁、`host.ts`（按开关注入 + 变更提示重启）；用例：`goal-session.test.ts`「开关关闭」、`settings.test.ts` 默认 false | ✅ |
| T65 | 修复：危险 shell 选「运行」后工具卡片显示「已拒绝」 | ① shell 审批的回包映射：`Run`/`Run anyway` → 已批准，`Apply`（files 为空）→ 已批准，`Reject…` → 已拒绝；② 写入审批仍为已应用；③ 卡片新增「已批准」文案；④ 用例覆盖映射与渲染 | 根因：`respondDialog` 把所有非 `Apply/Apply all` 的 select 回包都标成 rejected，而危险 shell 的允许值是 `Run`/`Run anyway`；修复在 `approval-ledger.ts`（`classifyApprovalAnswer` / `approvalMarkFor`）与 `host.ts`；用例：`approval-ledger.test.ts` 4 例 + `webview.test.tsx`「已批准」渲染 | ✅ |
| T66 | 修复：安装/更新扩展后写设置报「没有注册配置」只有原始错误 | ① 识别 `没有注册配置` / `is not a registered configuration`；② 改为可操作提示：说明窗口注册表还是旧的 + 「重载窗口」按钮；③ 提示里写明仍失败就完全退出重开；④ 单测覆盖中英文错误文本 | `views/settings-schema.ts`（`isUnregisteredSettingError`）、`host.ts`（`applySetting` 捕获分支）、i18n 两条；`test/settings.test.ts` 2 例。根因：扩展安装栏的"重新加载"只重启扩展宿主，窗口的配置注册表仍可能缓存旧贡献点 | ✅ |







## 1.40 批次四十一：Copilot Chat 集成（VS Code 能力外露）

> 背景：用户要求「评估还能接哪些 VS Code 能力」并先落盘，然后实现逆向通道：
> `lm.registerTool` + `contributes.languageModelTools` 三个只读工具，以及 `contributes.chatParticipants` 的 `@pi` 参与者。
> 方案见 `docs/proposals/vscode-capabilities.md §5`；本批当时按用户要求**未改 `AGENTS.md`**（待并入项记在该文件 §5.6），**后续批次已并入 §3.1/§3.2/D27/D30**。

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T106 | VS Code 能力接入评估落盘：口径、已接入基线、候选分档、四条通道与硬约束、本批设计与契约并入记录 | 评估文档 | ① `docs/proposals/vscode-capabilities.md` 覆盖 Tier A/B/不做三档且每条给 API 与理由；② 通道方案含 C1 五条硬约束与 MCP 不可行的理由；③ §5.6 列清 `AGENTS.md` 并入项（本批当时未改，后续批次已逐个并入 D27/D30 与 §3.1/§3.2） | `docs/proposals/vscode-capabilities.md`：§1 口径 / §2 基线 / §3 分档（A1–A4、B1–B5、不做 7 条）/ §4 通道（C1–C4 + 五条硬约束 + MCP 不可行）/ §5 落地设计（含数据外发边界、版本口径、§5.6 待并入表）/ §6 后续顺序 | ✅ |
| T107 | Copilot Chat 只读工具：`problems` / `readSelection` / `subagent` 三个 `languageModelTools` + `lm.registerTool` | 能力（逆向通道） | ① 贡献点字段符合 VS Code 1.95 校验（`name` 匹配 `^[\w-]+$`、必须有 `displayName`/`modelDescription`）；② 诊断按严重级/路径排序并设上限，零条时说明「LSP 可能未就绪」；③ 选区为空选中时取光标行，带路径与行号；④ 子代理复用 `subagentEnabled`/`subagentTimeoutMs`/`subagentRoles` 与 32k 文本上限；⑤ 任何异常都转成可读文本，不向 Copilot 抛错；⑥ `lm` 不存在时整块跳过（不影响侧边栏） | `src/extension/core/copilot.ts`（纯逻辑：筛选/排序/上限/格式化/裁剪）+ `src/extension/copilot/tools.ts`（三个工具，全部 try 包住，工作区归属过滤）+ `src/extension/copilot/index.ts`（容错与可重复 dispose）+ `package.json`/`package.nls*.json`（贡献点与双语）+ `docs/ui-and-state.md §4.11`；用例：`copilot-core.test.ts` 30、`copilot-tools.test.ts` 14、`copilot-index.test.ts` 3、`activate.test.ts`（按 `package.json` 断言三个工具已注册）；真机：`npm run smoke:vscode` 在 `test/smoke/extension-smoke.cjs` 里断言 `vscode.lm.tools` 含三个声明工具（含 `when` 失效默认关的 `pi-bridge_subagent`，实测 1.149 列出已注册工具、不做 `when` 过滤）；1.95 字段口径与 `@types/vscode` 漂移说明见 proposal §5.5 | ✅ |
| T108 | `@pi` Copilot Chat 参与者（只读一次性进程，流式输出 + 回侧边栏按钮） | 能力（逆向通道） | ① `contributes.chatParticipants` 只用跨版本稳定的字段；② 文本增量流式写入 `ChatResponseStream`，无增量时回退最终文本；③ `request.references` 的文件转 `@相对路径`、选区转围栏代码块；④ 取消 token 与超时都能结束子进程；⑤ 单飞：并发请求只有一个进程；⑥ 结束附「在 Pi Bridge 中继续」按钮（命令把重组后的请求送进输入框） | `src/extension/copilot/participant.ts`、`src/extension/core/subagent.ts`（`text_delta` 转发 + settled 守卫）、`src/extension/host.ts`（`runReadOnlyProcess` 单飞/预取消/停用即取消、`continueInChat`）、`src/extension/views/sidebar.ts`（`appendComposer` 缓存与 ready 补发）；用例：`copilot-participant.test.ts` 13、`sidebar-composer.test.ts` 10、`subagent.test.ts` 11（含增量消费者抛错）；**真机回归**：`npm run smoke:vscode` 新增“贡献点被宿主拒绝”日志断言，已用“加回 `locations`”验证会变红、去掉后变绿（见下）；`@pi` 真正的对话需人工在装了 Copilot Chat 的窗口验（见 §2 人工项 M09）；**harness 边界**：只在 Session Target=Local 出现，默认 Copilot harness 不支持 chat participants（上游已弃用） | ✅ |
| T111 | 修复：dev host 报 `Extension 'khChen.pi-bridge' CANNOT use API proposal: chatParticipantAdditions` + `chatParticipant must be declared in package.json: piBridge.pi` | bug（贡献点版本兼容） | ① 根因：`chatParticipants[].locations` 从 1.95 起就受提案 `chatParticipantAdditions` 控制（1.95 的贡献点 schema 里没有该字段），声明即让整个贡献点被丢弃；② 修法：不写 `locations`（缺省位置按 1.95 源码是 panel，1.149 未读回解析值），只用 `id/name/fullName/description/isSticky/disambiguation`；③ 防回归：`test/copilot-contributions.test.ts`（白名单） + 冒烟扫日志断言无“贡献点被拒” | 日志证据：`~/.pi-bridge-dev-profile/logs/20261204T013629/window1/renderer.log` 第 11/16 行两条错误；源码：VS Code 1.149 `chatExtensionPointHandler` 对 `locations` 做 `chatParticipantAdditions` 提案检查（`workbench.desktop.main.js`）；修复后重跑 `smoke:vscode` 通过；临时加回 `locations` → 冒烟以“贡献点被宿主拒绝”失败（两条错误原样复现）。**证据粒度**：`isSticky`/`disambiguation` 在 1.149 被接受（修复后日志零命中）；`isDefault`/`modes` 属 `defaultChatParticipant` 提案来自读源码，未在宿主里逐项实测；1.149 未逐项验证解析后的 location 值 | ✅ |
| T109 | 本批收尾：四道门、R13 只读 subagent 审查、文档/CHANGELOG 同步、提交并推送 | 流程（R12/R13） | ① `typecheck → lint → test → build` 全绿；② review 无未解决 P0/P1/P2；③ `docs/proposals/vscode-capabilities.md`、`docs/todo.md`、`CHANGELOG.md`、README×2 与实现一致；④ 提交说明含 `review:` 行并按 R12 立即 push | 门禁：typecheck / lint / `628 passed / 8 skipped` / build（extension 246KB，webview gzip 81.6KB，体积达标）/ `smoke:vscode` 通过（15 条命令，activate 29–71ms）。R13 共 20 轮（P0/P1/P2 每轮当轮清零；逐轮 P× 明细见提交说明与 §4）：第 1 轮 5×P2 + 11×P3；第 3/4 轮各 1×P2；第 5 轮 1×P2（无文件夹窗口丢弃全部诊断）；第 16 轮 1×P2（Add/Fix 未传 locale 导致中文界面回退英文）；其余轮次均为 No P0/P1/P2 + 5–12×P3；全部 P0/P1/P2 当轮修完，剩余 P3 登记在 T112。| ✅ |
| T110 | 登记本批未覆盖的测试缺口与硬化项（P3） | 覆盖缺口 | ① 宿主级用例：`runReadOnlyProcess` 的单飞（第二次返回 busy）、`dispose()` 取消 `copilotRuns`、token 取消 → `run.cancel()`；② 需要真实 `PiBridgeHost` + 假 pi 进程（`host.integration.test.ts` 的同一套 harness），单独一批做；③ `#piProblems` 的收集阶段仍会对全工作区诊断建对象并全量排序，大工作区（数万条）会占用宿主线程；修正需把计数与收集拆开并加上限；④ 单飞锁对**工具**入口也返回 busy，一轮里并发两个 `#piSubagent` 时第二个直接失败，改成「await 在跑那一个」体验更好 | 未做：①② 都在 `host.ts` 私有方法上，需复用假 pi harness；③④ 属独立改动（性能重构 / 语义调整），且改完同样要跑 R13 | ⬜ 待办 |
| T112 | 冒烟/贡献点守卫的已知硬化项（P3，登记） | 覆盖缺口 | ① 无窗口日志时 5s 空转会拖长冒烟（可降到 1.5–2s）；② 等 500ms 后未重新 `collectWindowLogs`，期间新建的 exthost.log 可能漏读；③ schema 层的属性报错常在续行（不带扩展 id），当前同 line AND 身份会漏；④ 每轮把日志全文重读，应改为按 size/mtime 或只读尾部；⑤ `pi-bridge_subagent` 已改为全量断言（实测 1.149 `lm.tools` 不做 `when` 过滤），但该行为未在 1.95 复核；⑥ 白名单里 `icon`/`categoryName` 仍以注释保留（未用键，启用前需两侧核 schema）；⑦ `pendingOps` 超过 200 条改为「需要整份快照」的分支没有用例（需注入 >200 op 的批量）；⑧ 摘要仍在发送路径上同步 await（宿主卡住时最坏 ~3.2s 才放行），候选优化是「上一轮缓存 + 后台刷新」；⑨ `runHostCall` 的超时不取消能力（无 AbortSignal），C4 写类上线前必须补；⑩ `PiSession.cancelDialogs()` 传 `{hostCalls:false}` 没有 session 级用例（改回默认不会变红）；⑪ 摘要为了计数会全量构造 `ProblemEntry`（每轮一次，大工作区有开销，与 ③ 同类）；⑫ `stripVscodeContext` 只处理"块在开头"，多个 shim 前缀化后块可能落到中间（当前 -e 顺序固定，暂不触发） | 未做：以上只影响冒烟这类**本地手动**校验的精度/耗时，不影响产品行为。已修：身份派生守卫、note 流向对齐（成功只 stdout / 失败才 stderr）、`commands` 嵌套与唯一性、`examples` 非空、`lm.tools` 全量断言（含 subagent）、`when` 配置键交叉校验。仍在：⑤ 的 1.95 复核、⑥ 与续行报错回看 | ⬜ 待办 |
| T113 | 跟着上游走：`chatParticipants` 在 Copilot harness 已弃用（Local 计划 2027-02 移除），评估是否把 `@pi` 迁到 agent plugin（skills + MCP）或纯 extension tools | 架构（上游兼容） | ① 结论要写清迁移成本与收益：agent plugin 需要发布插件包（skills + MCP server），而我们的只读能力已在 extension tools 里；② 若保留 `@pi` 只为 Local harness，README 必须长期标注弃用时间；③ 不引入提案 API（`chatSessionsProvider` 等） | 未做：本轮先在 README/CHANGELOG/ui-and-state/proposal §5.1b 标注 harness 边界；迁移是独立批次，需重新过契约与 R13 | ⬜ 待办 |

---

### 需人工完成（我无法代替）

| ID | 项 | 为什么必须人工 | 状态 |
| --- | --- | --- | --- |
| M01 | M1 验收清单剩余 6 项：干净环境引导页、真实流式、中止、重开侧边栏重放、启动/体积预算、`confirm`/`notify` 手测 | 需要真实 VS Code + 已装 pi 的可视化观察 | 🔵 |
| M02 | 可访问性：不用鼠标完成一次对话（Tab 顺序记录）、亮/暗主题对比度截图 | 需要真实像素与键盘交互（`ui-and-state.md §6.1`） | 🔵 |
| M04 | 远端实机验收：devcontainer 走 `architecture.md §3.4` 的 6 条清单（连接/流式/审批落盘/撤销/导出定位/窄宽） | 需要真实 devcontainer 或 SSH 主机，本机没有 | 🔵 |
| M03 | Marketplace 后台动作：publisher 绑定仓库/`publish.yml`、OIDC 信任、干净环境安装验证 | Marketplace 后台：OIDC 信任已验证（0.0.4 pre-release 发布成功）；剩干净环境安装验证 | 🔵 |
| M09 | Copilot Chat 真机验收（T107/T108）：① Chat 的 Session Target 切 `Local` 后 `@pi <问题>` 能流式回答并出现「在 Pi Bridge 中继续」按钮；② 默认 Copilot harness 里 `#piProblems` / `#piSelection` / `#piSubagent`（开 `subagentEnabled`）在 Tools 里可用并返回正确内容 | 需要 Copilot 登录态与模型配额；本机自动化只能验证“已注册”（`vscode.lm.tools` 含三个工具）。**注意**：默认 Copilot harness 不支持 chat participants（上游已弃用），所以 `@pi` 只在 Local 下可验 | 🔵 |
| M11 | 发 `0.0.23` 正式版：在 GitHub Actions 选 `release/v0.0.23`（或 `main` / tag `v0.0.23`）跑 `publish.yml`（`pre_release=false`，`run_smoke` 建议保持 true）；发布后看市场页 stable 标记与图标/README | Marketplace 发布必须走 Actions + OIDC（本地不 `vsce publish`），且版本是否已发过需人工确认 | 🟨 已发布：Actions run 52635936049 成功（2026-12-30，`release/v0.0.23`，`pre_release=false`，`run_smoke=true`）；市场页 stable 标记与图标/README 待人工核对（含 0.0.21/0.0.22/0.0.23） |
| M12 | T252 扩展 UI 真机手测：长 `select` 标题下选项可见、滚轮可滚动、点击正常回包；长会话下内联卡不被 transcript 压扁且动作行固定 | 需要真实 VS Code 侧边栏渲染观察（jsdom 无布局） | 🔵 |
| M13 | T255/T257 真机确认：无自研 toast 浮层；系统提示行按时间线插入消息流且 info/warn 自动过期、error 常驻；扩展 `notify` 的 info/warn 仅状态栏自动消失、error 原生常驻 | 需要真实 VS Code 侧边栏与桌面通知观察 | 🔵 |
| M10 | D30 C1 真机验收（T114–T115、T120–T127，含 T116①③ 的 `vscode_editor` 三问与摘要脏文件数；C2–C5 专项真机验收 T116②/T117–T119 已随 0.0.19 交付，待另行安排真机验收，不在本行范围）：① 旧会话恢复后 `vscode_diagnostics` / `vscode_editor` 真的可调用（不是只在 `<rules>` 里被提到）；② `otherApproval=confirm` 下读诊断/选区不弹审批卡、spool 无提案；③ 焦点在 Output/webview /git diff 时「引用选区」/`#piSelection`/Add-Fix 都当“没有编辑器”；④ untitled 草稿的 Add/Fix 带 `[untitled] <名>` 且不带 `@`；⑤ 会话中关掉 `vscodeToolsEnabled`（不重启）后调用工具回“被设置关掉了”而非“能力不存在” | 需要真实 VS Code + 真实 pi 进程：自动化只能验证“注册 / 回包 / 降级逻辑”，工具是否真在恢复会话的工具表里、审批卡是否真的不出现只能肉眼确认（`PI_BRIDGE_LIVE=1 npx vitest run test/live-vscode-bridge.test.ts` 只能盖到摘要往返） | 🔵 |

---

## 1.41 批次四十二：VS Code 能力外露（D30，分支 `feature/vscode-capabilities`）

> 决策（用户 2026-12-04）：**工具 + 每轮摘要**；`vscodeToolsEnabled` 默认开、`terminalToolEnabled` 默认关；
> 终端执行**不弹审批**（只保证在自己的可见终端里跑，保留不可逆命令硬拒绝）；LSP 做只读导航 + rename/format。
> 设计与分批见 `docs/proposals/vscode-capabilities.md §6`。

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T114 | C1 基础设施：共享协议 + `-e` shim + 宿主入队前分流 + 超时/取消/容量 | 能力（宿主桥） | ① `pi-bridge:host:` 前缀的 `input` 在 `dialog-bridge` 入队前分流，不进对话框 FIFO、不影响 run 状态；② 宿主必须回包（成功/错误/超时都回），进程退出时随既有逻辑取消；③ 结果文本 ≤64k 字符（超出截断标注）；④ shim 按 `PI_BRIDGE_VSCODE_TOOLS` 只注册已实现工具；⑤ 主开关关闭时不注入 shim | `src/shared/host-call.ts`（前缀/编解码/64k 上限/超时归一）、`src/extension/core/host-call.ts`（超时 + 未知工具 + 抛错都转可读回包）、`src/extension/core/dialog-bridge.ts`（入队前分流，坏载荷直接回 `{cancelled:true}`）、`src/pi-bridge-vscode/extension.ts`（能力短名→工具名、交集注册）、`launch-args.ts` + `host.ts`（`vscodeScript` + `PI_BRIDGE_VSCODE_TOOLS` + `vscodeToolsEnabled`）、`scripts/build-extension.mjs`（新 bundle）、`scripts/check-package.mjs`（白名单 18 文件）；用例：`host-call.test.ts` 8、`pi-bridge-vscode.test.ts` 9、`dialog-bridge.test.ts` +3；门禁：typecheck / lint / 668 passed / build（extension 257KB、`pi-bridge-vscode.js` 4.3KB，新增体积预算）/ smoke / check:package（18 文件）；**真实 pi 端到端**：`PI_BRIDGE_LIVE=1 npx vitest run test/live-vscode-bridge.test.ts` 4 例全绿（摘要请求 + 1.2s 预算 + 摘要进用户消息 + `[[pi-goal]]` 跳过 + 能力关闭/未实现不发请求） | ✅ |
| T115 | C1 能力：`vscode_diagnostics` + 每轮摘要（含 A4 编辑器配置行） | 能力 | ① 与 `#piProblems` 同口径（严重级/路径/双上限、零条说明 LSP 可能就绪中、无工作区文件夹明说）；② idle 输入前注入 6 行 `<vscode_context>`（诊断计数/焦点文件/脏文件数/缩进），steer/followUp 不注入；③ 注入失败不阻塞发送（fail-open） | `src/extension/vscode-bridge/capabilities.ts`（`vscode_diagnostics` 复用 `normalizeProblemQuery`/`selectProblems`/`formatProblemReport`；`context.summary` 组装诊断计数/焦点文件/脏文件/`indent·eol·trim`）、shim 的 `input` 钩子（idle 才注入、失败 fail-open）、`package.json`/`package.nls*`/`settings-schema`（`vscodeToolsEnabled` 默认 true、`terminalToolEnabled` 默认 false）；用例：`pi-bridge-vscode.test.ts`「idle 注入 / steer·斜杠·扩展消息跳过 / 失败 fail-open」 | ✅ |
| T116 | C2：`vscode_editor`（A2，已在 C1 交付）+ A3 脏缓冲区保护 | 能力（正确性） | ① active/visible/selection 三问，带行号与上限；② 打开且有未保存修改的文件写进 guard 配置，`edit/write` 命中时弹审批卡并说明"有未保存修改"；③ 卡片与摘要都能看到脏文件数 | ①③（`vscode_editor` 三问 + 摘要脏文件数）已在 C1 交付（`src/pi-bridge-vscode/extension.ts:57-74`、`src/extension/vscode-bridge/capabilities.ts:77-88,133-136,186-208`）；② guard 侧保护已由 T186 落地（target 为脏文件时跳过 allowlist/auto，提案 reason 标注未保存）；①③ 与 ② 均已交付 | ✅ |
| T117 | C3：`vscode_lsp` 只读导航（definition/references/documentSymbol/workspaceSymbol/hover） | 能力 | ① 只读、失败明确告知"该语言不支持"并建议退回 grep；② 位置列表带 path:line:col + 一行摘要，总量上限；③ 不依赖提案 API | 已由 T187 交付（`capabilities.ts` vscode_lsp + shim 注册） | ✅ |
| T118 | C4：`vscode_lsp` rename/format 接审批 | 能力（写类） | ① 不直接改盘：生成 proposal（每文件 before/after）→ diff 面板 → Apply 后 `workspace.applyEdit`；② 走同一份 ApprovalLedger，可 git 撤销；③ 拒绝/超时不改盘 | 已由 T188 交付（`capabilities.ts` rename/format 走审批 + ledger，T212 补工作区包含校验） | ✅ |
| T119 | C5：`vscode_terminal`（默认关、可见终端、不可逆命令硬拒绝） | 能力（执行） | ① 只在 Pi Bridge 自己的可见终端里跑（`createTerminal` + shell integration），不劫持用户终端；② 命中 `bashDenyPatterns` 的不可逆命令直接返回错误（不审批）；③ shell integration 不可用时明确报错；④ 输出尾部有上限 | 已由 T189 交付（`capabilities.ts` vscode_terminal，T210 改用共享 shell 策略硬拒） | ✅ |

---

## 1.42 批次四十三：C1 静态评审修复 + 0.0.17 预发布收口（D30）

> 背景：C1 交付后按 R13 做只读评审，结论 4 个 P1/P2 + 4 个 P3（P 等级写在本批次「项」列的括号里）；随后文档评审（第二轮）又提了 1 个 P1 + 4 个 P2 + 8 个 P3（README 隐私、CHANGELOG 默认值与代价、M10 范围、计数口径、§4.4 分档等），均已当轮修完。
> 只修评审项，不扩能力面（C3/C5 仍按 T117–T119 排期）；收尾接 0.0.17 预发布（T128）。

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T120 | 恢复旧会话后 `vscode_*` 工具不在工具表，却仍在 `<rules>` 里教模型调用（P1） | bug（正确性） | ① `session_start` 重新 `registerTool` 并在 `getActiveTools()` 缺项时 `setActiveTools` 补回；② `before_agent_start` 把确认激活的工具写进 `selectedTools`；③ 只有确认激活时才 push 点名工具的 guideline，且只点实际激活的工具；④ 拿不到 `getActiveTools` 的旧版 pi 不改激活集 | `src/pi-bridge-vscode/extension.ts`：`registerAll` / `ensureToolsActive`（追加式 `setActiveTools`、空激活集与缺 API 都不改、未确认不写 guideline）/ `session_start` / `before_agent_start`；load 阶段注册包 `try/catch`（单个失败不带走摘要）；`src/pi-bridge-agent/extension.ts` 同步修掉 `?? []` 覆盖激活集的同款 bug。用例：`pi-bridge-vscode.test.ts` 5 条（重注册 + `selectedTools`、表里没有则不声明、只点名激活项、空激活集不改、追加不替换断言 `["read","grep","vscode_diagnostics"]`）、`pi-bridge-agent.test.ts` 1 条（空激活集不调 `setActiveTools`） | ✅ |
| T121 | guard 把只读的 `vscode_*` 当未知/MCP 工具拉进审批链（P1） | bug（正确性） | ① `otherApproval=confirm` 下 `vscode_diagnostics`/`vscode_editor` 不写提案、不弹卡；② 白名单由宿主按**能力表**下发（`readOnlyTools`），不用无条件前缀放行，`vscode_terminal` 留在审批/拒绝路径 | `src/extension/vscode-bridge/capabilities.ts`（`VSCODE_READ_ONLY_TOOLS` / `readOnlyHostTools`）、`src/pi-guard/guard-core.ts`（`isNonApprovalTool` + `readOnlyTools?` 宽容解析）、`src/extension/host.ts`（`readGuardConfig` 合并白名单随 `guard-config.json` 下发）。用例：`guard-core.test.ts` 3（解析、confirm 下不提案、terminal 仍审批）、`vscode-bridge.test.ts` 1、`host.integration.test.ts` 断言落盘字段 `readOnlyTools` | ✅ |
| T122 | Output/webview 面板被当成「用户在看代码」只修了一条入口（P2） | bug（一致性，D16） | ① `isFileEditor` 提到共享模块并被 `vscode_editor` / `#piSelection` / Add-Fix / 「引用选区」四处共用；② `collectEditorContext` 对非文件编辑器返回 `null` | `src/extension/copilot/workspace-uri.ts`（`isFileDocument` / `isFileEditor` / `displayDocumentPath` / `FILE_SCHEMES`：工作区内相对、工作区外 `[external]`、`untitled` 可用但标 `[untitled]`）、`src/extension/editor-actions.ts`（`collectEditorContext` 过滤 + 路径口径 + 快速修复 selector 从 `FILE_DOCUMENT_SCHEMES` 派生）、`src/extension/vscode-bridge/capabilities.ts`、`src/extension/host.ts`（「引用选区」命令）、`src/extension/core/copilot.ts`（`formatSelectionReport(null)` 文案改为“没有文件编辑器被聚焦”）。用例：`editor-actions-host.test.ts` 4（output/webview/git → null；untitled 与工作区外路径；selector scheme 列表）、`copilot-tools.test.ts` 1、`host.integration.test.ts`（引用选区：Output 焦点不发 pill、工作区内相对路径、工作区外 `[external]`；📎 附件：工作区内相对、工作区外保留绝对路径） | ✅ |
| T123 | 中途关主开关后工具回「能力不存在」而不是「被用户关掉了」（P2） | bug（可用性） | ① 命中全量表但不在筛选表 → 回「开关已关闭，重启 pi 或改用 read/grep」；② 两表都没有才回 `unknown VS Code capability`（防伪造不放松） | `src/extension/core/host-call.ts`（`knownCapabilities` 选项 + `switchFor` + `disabledReply`）、`src/extension/host.ts`（`hostCall` 同时传筛选表与全量表）。用例：`host-call.test.ts` 2（关闭 vs 未知、`vscode_terminal` 指 `terminalToolEnabled`） | ✅ |
| T124 | 每轮摘要为 4 个计数物化全部诊断（P3） | 性能（R9） | ① 摘要走 `countProblemEntries()`，只计数不构造条目；② 与 `collectProblemEntries()` 同一份归属/路径过滤；③ `vscode_diagnostics` 仍用物化版本 | `src/extension/copilot/tools.ts`（`includeUri` 共用 + `countProblemEntries`）、`src/extension/vscode-bridge/capabilities.ts`（摘要改用计数版，删掉 `countEntries`）。用例：`vscode-bridge.test.ts` 2（有工作区 / 无工作区文件夹，两个分支都与物化版逐级比较） | ✅ |
| T125 | `#piSubagent` 的 `role` 被 `enum` 钉死，自定义角色用不了（P3） | bug（可用性） | ① 贡献点 schema 改 `type: "string"`（去掉 `enum`），描述里列出内置 `explore`/`review`/`test` 并说明可用 `piBridge.subagentRoles` 的自定义 id；② 未知 id 仍回退默认角色 | `package.json`（`inputSchema.properties.role` 去 `enum`）、`docs/proposals/vscode-capabilities.md`（写清自由字符串的理由）。用例：`copilot-contributions.test.ts` 新增“role 是自由字符串” | ✅ |
| T126 | `dirtyDocuments()` 不过滤 scheme / 归属，可能把绝对路径写进摘要（P3） | bug（信息卫生，R5） | ① 虚拟文档（`git:`/`output:`/`vscode-settings` 等）不计入脏文件；② 工作区外文件**不计**（不能让 `asRelativePath` 把绝对路径写进摘要）；③ `untitled` 报 `[untitled] <显示名>` | `src/extension/vscode-bridge/capabilities.ts`（`dirtyLabel` 走 `isFileDocument` + `displayDocumentPath`，工作区外直接不计）。用例：`vscode-bridge.test.ts` 1（四类文档混在一起：只留工作区文件与 `[untitled]`） | ✅ |
| T127 | 文档说 `terminalToolEnabled` 「C5 前不放进设置面板」，实现里却 `contributes` 了（P3） | 文档 ↔ 实现漂移 | ① `package.nls*` 描述与 `docs/settings-mapping.md` 口径一致（预置项、C5 前无效）；② 不再声称“不放进设置面板” | `docs/settings-mapping.md`（设置表与“读取时机”段改为“已在 `contributes` 里、C5 前无效”，删掉“不放进面板”的说法）；`package.nls*.json` 原文已经是“尚未实现”，无需改 | ✅ |
| T128 | 0.0.17 预发布收口：feature → develop 合并、`pre-release/v0.0.17` 升版、CHANGELOG 定稿、四道门 + R13 审查、push | 发布收口 | ① `develop` 线性（squash 一个提交）；② `pre-release/v0.0.17` 的 `package.json`/`package-lock.json`/`CHANGELOG.md` 三处版本一致；③ 四道门全绿、R13 无未解决 P0/P1/P2；④ 分支已 push，Actions 选该分支 `pre_release=true` 即可发 | 待填 | 🟨 |
| T129 | 会话替换的空闲门禁没盖住历史面板：`/tree`、侧边栏 webview 的 `open-history`、`piBridge.openHistory` 都能在运行中打开面板，而 `handleHistoryAction`（fork / clone / open-session）不查运行态 | bug（正确性） | ① 面板里的 fork / clone / 切会话在 `running`/`waiting-user` 下被拒并提示“等这一轮结束”；② `aborted`（Esc 中止）仍放行（与 `blocksIdleCommand` 同口径）；③ 门禁要两层：给 `tree` 标 `requiresIdle`，**且**在 `openHistoryPanel()` + `handleHistoryAction` 也拦（否则面板已开时仍可绕过）；④ 集成用例走 fake pi：prompt → abort → 等 `run === "aborted"` → `/fork` 不被 `command.busy` 拒；⑤ webview 侧补 `run:"aborted"` 用例（Enter 发 `mode:"send"`、Esc 不发 `abort`） | 待做：现有 `test/host-commands.test.ts` 只盖了 `blocksIdleCommand` 四态，未覆盖面板路径；`session.ts:361/372` 的本地命令门禁仍是旧的 `!== "idle"`（当前从 UI 不可达，有意保留） | ⬜ |
| T130 | `aborted` 被当成「运行中」：命令门禁、「发给 pi」、会话池回收、输入区提示四处口径不一 | bug（正确性） | ① 新增 `blocksIdleCommand(run)`（白名单 + `never` 兜底，未知值 fail-closed）并在四处共用；② `waiting-user` 不再显示「运行中」而是「等待你回答：…」（新增 `composer.waitingHint`）；③ 用例钉住四态与等待态文案 | `src/shared/host-commands.ts`、`src/extension/host.ts`（`requiresIdle` / `resendAgentOutput` / `isBusy`）、`src/webview/surfaces/Composer.tsx`；用例：`host-commands.test.ts`（四态 + `bogus` fail-closed）、`webview.test.tsx`（waiting-user 不说“运行中”）、`session-pool.integration.test.ts`（`isBusy` 接线，注：该用例 `getIdleTimeout:0` 不会真走到 `isBusy`）；文档：`rpc-adapter §3.1 §6`、`ui-and-state §3 §4.0.2 §4.1 §4.7 §4.9` | ✅ |

本轮**已登记、未做**（P3，不影响功能）：

- 选区块头部 `path=<路径>` 未加引号（`prompt-builder.ts` 与 `core/copilot.ts` 两处）：含空格的文件名、`[external] <名>` 会有歧义。改格式要同步 `docs/architecture.md §6.1` 与多份断言，单开一项。
- `docs/ui-and-state.md §4.3` 里“引用当前文件”命令与“点击高亮范围”的描述早于实现（上一批遗留漂移）：本轮已改成实际行为（只有 `piBridge.referenceSelection`；点击 = 移除）。
- `@pi` 参与者与 `#piProblems` 在**无工作区文件夹**时仍会用绝对路径（既有行为，`ui-and-state §4.11` 那句“只收工作区内文件”在无文件夹场景字面上不成立）。
- `docs/todo.md §4 变更记录`整表已不按日期单调（新增行在表尾）；重排一次成本很低，但不影响读内容，登记待做。
- `docs/rpc-adapter.md §6` 的状态机图仍画了 `retry_wait`/`preprompt`/`compactions`/`stopped` 等宿主内部子阶段，与 `RunState` 四态（上面已写明）不一致；`agent_settled` 的方向也标反了。改图要同步 `session-view-model.ts`，单开一项。
- 队列条“运行结束后整条消失”只靠 pi 补发空 `queue_update`（宿主只覆盖式写入，除 abort 外不清空）；`fake-pi` 也没该事件。要么 settle 时本地清，要么把文档改成“等 pi 的 `queue_update`”。
- 输入区 Esc 的优先级（补全弹层/历史浏览先关，不中止）没有 `run:"running"` 下的用例：现有「历史浏览 Esc」用例用 idle 态挂载，`not.toHaveBeenCalledWith({kind:"abort"})` 恒真。补两条：打开 `@` 弹层或 ↑ 进历史 + Esc → 断言关闭/还原草稿且不发 `abort`。
- 系统提示词面板的宿主侧守卫：`onSessionReplaced` / `onDeactivate` / `openSessionFileOnce` / `disposeAllSessions` 四处 `close()` 与剪贴板失败分支目前没有用例（面板单位测试不碰 host，需复用 `host.integration` 的 harness）；用户在「刷新」的 await 期间关掉面板时，返回后仍会重建面板（需一个“用户已关”标记）；守卫拦下陈旧快照时是静默的（无 toast），连续点刷新时两个 in-flight 响应可能按完成序覆盖（都是快照，影响极小）。
- T132 遗留的 P3：`src/shared/tool-owner.ts` 没有自己的用例（`endsWith` 陷阱 / Windows `\` / 空 path / 无 sourceInfo / tools 为 undefined 五条边界）；vscode 与 ask shim 没有“同名让位”用例；vscode 的 `registerAll()` 在“全部被占名/全部抛错”时每轮重跑（可缓存归属）；`pi-bridge-ask` 的工具字面量缩进错位（纯格式）；三个 shim 重复声明 `getAllTools` 签名（可改用 `ToolOwnerEntry`）。

---

## 1.43 批次四十四：系统提示词面板（D31）

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T131 | 视图标题栏新增动作（`navigation@4`）+ `piBridge.showSystemPrompt`：在编辑器区只读展示**当前会话**的系统提示词（数据源 = RPC `get_messages` 的当前上下文，按 pi 语义 replay 所有 system 消息） | 观察能力（D31） | ① view/title 新增动作（`navigation@4`，标题栏共五个）可见且有 codicon，命令面板也能调；无会话/无消息/无 system 消息/拉取失败 四种降级文案分开；② 面板只读：展示全文 + 分段导航，复制全文/复制 JSON/刷新 都走宿主侧，复制用当前数据（不重拉）；③ replay 语义与 pi 一致：`content` 追加（展示为首段 `content`）、`sections` 按名覆盖、`null` 删除、`toolsAdded`/`toolsRemoved`（对象）增删；单段 >40k 字符**仅展示折叠**，复制仍是全文；④ 不新增 RPC、不写盘、不把提示词注入对话，**换会话/切分支即关闭**；⑤ 原型补第七屏 `system-prompt.{dark,light}.svg` 与标题栏新图标 | `src/extension/core/system-prompt.ts`（`replaySystemPrompt` / `displaySections`）、`src/extension/views/system-prompt-panel{,-html}.ts`、`src/extension/core/session.ts`（`fetchRawMessages`）、`src/extension/host.ts`（命令、数据、剪贴板/刷新）、`package.json`（命令 `$(file-text)` + `navigation@4`，设置改到 `@5`）/`package.nls*`/`src/shared/i18n.ts`；用例：`system-prompt.test.ts` 16、`system-prompt-panel.test.ts` 8、`activate.test.ts`（命令已注册）、`readme-commands.test.ts`（README 命令表覆盖）；**真机验证**：`pi --mode rpc --session <file>` + `get_messages` → replay，单条会话 7 段/7,903 字符，5 条 system 消息的会话 replay 出 7 段/14 个工具/22,872 字符；原型：`system-prompt.{dark,light}.svg` 新生成，其余屏标题栏同步第五个图标 | ✅ |
| T132 | 安装 0.0.17 后“一直正在连接 pi”：pi 1.8 把同名工具当致命冲突（用户的 `pi-subagents` 扩展也注册 `pi_subagent`），`-e` shim 在 load 阶段注册 → pi 直接退出 → 客户端握手永远不完成 | bug（兼容性，P1） | ① 三个 shim（agent / vscode / ask）都不在 load 阶段注册工具，改到 `session_start`；② 注册前用 `getAllTools().sourceInfo.path` 的 basename 判断是否已由别的扩展提供，是则让位并写一行 stderr；③ `session_start`/每轮补激活语义不变（T120）；④ 两面真机验证：让位路径能启动，非让位路径工具确实进工具表并声明给模型 | `src/shared/tool-owner.ts`、`src/pi-bridge-agent/extension.ts`、`src/pi-bridge-vscode/extension.ts`、`src/pi-bridge-ask/extension.ts`、`docs/rpc-adapter.md §3.6`；用例：`pi-bridge-agent.test.ts`（load 不注册、session_start 注册、同名让位不写 `selectedTools`）、`pi-bridge-vscode.test.ts` / `pi-bridge-ask.test.ts`（同上改为先会话后注册）；共用的归属判断 `src/shared/tool-owner.ts`（basename 判等，不用 endsWith）；真机：① 带用户的 `pi-subagents` 扩展 → pi 能启动、`get_state` 有回包、stderr 打印让位；② `-ne` 无第三方扩展 + `PI_BRIDGE_AGENT_DIAG=1` → `session_start:after` 的 `all` 含 `pi_subagent`，首轮 `provider` 的 tools 含 `pi_subagent/ask_questions/vscode_diagnostics/vscode_editor` | ✅ |

## 1.44 批次四十五：0.0.17 全量评审修复（功能缺口 + 全量 code review）

> 结论落盘见 `docs/review-0.0.17.md`（功能缺口评审 + 5 分片全量静态 code review）。
> 逐项修复，每项单独提交；代码/缺陷/性能类先补失败用例再修（文档/评估类只要求可复现证据），再以暂存树跑四道门 + 只读 subagent review。

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T133 | 文档漂移修正：`docs/todo.md` T49–T53 行多 2 列、T54 过期状态、F02 未标 🚫、§4 变更记录时间序；`docs/roadmap.md` 与 todo 矛盾（hotfix/A3/体积/C1）与验收清单未勾选；`AGENTS.md §3.1` 与未交付能力（T116②/T117–T119）口径；T116 标注已交付部分 | 文档 | 各表列数一致、状态与代码一致；roadmap 清单只勾已验收项并链回 todo | `docs/todo.md` T49–T53 行与表头对齐（5 列，去掉多余 2 列）且 T50 验收/证据按当前图标（6×6 网格/瓷片渐变、3px 活动栏）重写；T54 改 ✅；F02 标 🚫；T116 改 `🟨 部分完成（T186）`；M10 口径改为不含 T116②/T117–T119；§4 按日期单调重排（12-01→12-07）且 T54 登记日期唯一（12-02）；`docs/roadmap.md` M5 状态块（vsix 18 文件/218KB、HOTFIX 已完成、C1 待 T128 合入、C2–C5 排期 T186–T189、A3 完成）、M5 清单只勾有证据项（含集成测试/CI bench/体积/图标/首发/pre-release/hotfix）、加勾选口径说明；`AGENTS.md §3.1` D30 项接进度指针；`review-0.0.17.md` 处理原则分类口径同步 | ✅ |
| T134 | P1：guard 危险 `rm` 只认 `/` 开头——`~`/`$HOME`/`..`/`cd / && rm -rf *` 全部放行 | bug（安全） | 语义化目标判定（剥引号、展开 `~`/`$HOME`、相对路径按 cwd 解析），`/`/家目录/越出 cwd 的 rm 归 `always`；补 4 条单测 | `src/pi-guard/guard-core.ts`（`matchDangerousRm` + `expandHomeTarget`/`isAncestorPath`/`escapesUp`/`tokenizeShellSegment` 辅助；`decideShellCommand` 先跑正则再跑语义判定，支持 `homeDir` 注入与段内 `cd` 跟踪）；`test/guard-core.test.ts` 新增「危险 rm 语义化」用例（家目录/`$HOME`/上级/通配符/`cd`/保留字/`sudo` 包装，及 `./dist`/`./..cache` 不误伤、`/tmp/x` 仍 pattern/auto allow、`cwd` 未知不误报）；`docs/rpc-adapter.md §4.4` 口径与已知限制同步 | ✅ |
| T135 | P1：安全与启动设置无 `scope`，仓库 `.vscode/settings.json` 可覆盖 `allowUnsafe`/审批档/`protectedGlobs`/`bashDenyPatterns`/`executablePath`/`extraArgs` | bug（安全） | 敏感键声明应用级 scope（或读取用 `inspect` 忽略 workspace 值）；`extraArgs` 形状校验；写 `guard-config.json` 来源校验；补用例与文档 | `package.json` 为 `executablePath`/`extraArgs`/`agentDir`/`sessionDir`/`editApproval`/`bashApproval`/`otherApproval`/`protectedGlobs`/`bashDenyPatterns`/`allowUnsafe` 加 `"scope": "application"`；`settings-values.ts` 新增 `appScopedGet`（`ConfigReader.inspect` 发现 workspace/folder 值就用 global/默认值）并用于审批/guard/启动键，`readStringArray`/`withDefaults` 做形状窄化；`host.ts` 的 `configReader()` 透传 `inspect`；`test/settings-values.test.ts` 新增 2 用例；`docs/settings-mapping.md §3/§6` 口径同步 | ✅ |
| T136 | P1：`teardownProcess()` 无防重入且 `await` 后才清 supervisor；`doStart()` 不清理已有 supervisor/dialogs | bug（竞态/泄漏） | teardown 单飞 + 先取局部变量置空；`doStart` 先 teardown 旧实例、旧 bridge 必 dispose；补用例 | `src/extension/core/session.ts`：`teardownInFlight` 单飞 + `doTeardown` 先取句柄置空再 `await`；`start()` 先等在飞 teardown；`doStart()` 发现旧 supervisor/client/dialogs 先完整关停；`test/fake-pi.test.ts` 新增 2 用例（运行中再 start 旧进程退出、并发 restart 只保留一个可用进程） | ✅ |
| T137 | P1：webview 输入未判 IME 合成态（Composer 补全/发送、DialogLayer input/multiSelect 的 Enter/Esc） | bug（交互） | `isComposing`/keyCode 229 早退；补用例 | 新增 `src/webview/ime.ts`（`isImeComposing`）；`Composer.tsx` 的 `onKeyDown` 首行早退；`DialogLayer.tsx` 的 AskForm 根/卡片/多选/输入/抽屉/拖拽手柄六处 `onKeyDown` 均早退；宿主侧三个 HTML 面板（diff 审批、editor 对话框、history 重命名）的 keydown 也加原生 `isComposing`/229 早退；`test/webview.test.tsx` 新增「输入法合成中的 Enter/Esc 不发送、不提交对话」用例（含普通 Enter 不误伤断言） | ✅ |
| T138 | P1：diff/editor 面板审批响应不带请求 id，面板换页时 A 的 Apply 落到 B | bug（正确性/安全） | 渲染注入请求 id 并入消息体，宿主校验 id 不匹配丢弃；补用例 | 新增 `src/extension/views/panel-message.ts`（`panelMessageMatches` / `scriptJson`）；`diff-panel-html.ts` 注入 `dialogId` 并随 decision/close 回传；`diff-panel.ts` 与 `editor-dialog-panel.ts` 按当前请求 id 校验后分流（不匹配记日志丢弃）；`test/panel-message.test.ts` 6 用例（归属/转义/HTML 含 id/面板实例换页丢弃旧消息/只读忽略/editor 面板 id 不匹配丢弃）；`test/stubs/vscode.ts` 补 `createWebviewPanel` 与 `ViewColumn` 桩；`test/diff-panel-html.test.ts` base 补 `dialogId` | ✅ |
| T139 | P2：guard 对 >512KB 文件所有档位都 block，`truncated` 从未赋值 | bug（契约） | write 超限降级出提案（`truncated:true`、`before:null`、`after` 完整）；edit 超限保留 fail-safe block；面板展示将写入内容并提示；补用例 | `src/pi-guard/guard-core.ts` `buildProposal`：`read.truncated` 时 write 返回降级提案、edit 保留抛错（fail-safe）；`core/diff.ts` 改为 `after===null` 才判截断，`before` 缺失但 `after` 已知时新增 `beforeTruncated` 并展示新增行；`diff-panel-html.ts` 渲染 `beforeTruncated` 提示；`shared/i18n.ts` 新增 `approval.beforeTruncated`；测试：`guard-core.test.ts`（write 降级提案 + edit 仍 block + preview 审批）、`diff.test.ts`（beforeTruncated）；`docs/rpc-adapter.md §4.2` 口径同步 | ✅ |
| T140 | P2：`Apply all` allowlist 进程级，跨会话泄漏（审批绕过） | bug（安全） | 按 sessionId 隔离/切换时清空；补用例 | `src/pi-guard/extension.ts`：allowlist 改为 `Map<sessionId, Set<toolName>>`（懒存入、上限 32 按最近使用淘汰），每次 tool_call 按 `ctx.sessionManager.getSessionId()` 取；拿不到 sessionId 时用 `createSessionIdResolver` 按 ctx 对象 WeakMap 分配隔离桶（绝不共享 `"session"`）；新增 `test/guard-extension.test.ts` 2 用例：会话 A Apply all 不泄到 B、切回 A 仍生效；无 sessionManager 时同 ctx 复用、不同 ctx 重新询问；`docs/rpc-adapter.md §4.2` 补充口径 | ✅ |
| T141 | P2：rpc client pending Promise 在 `await write` 期间 settle → unhandledRejection | bug（稳定性） | 创建后挂守卫或先转 settled promise；补用例 | `src/extension/rpc/client.ts`：创建 pending promise 后 `void promise.catch(() => undefined)`；写入（同步发起，外包 try/catch）与结算并行 `Promise.race([writePromise, promise])`，背压不 drain 时超时/关闭也能立即抛给调用方；写入失败仅对当前 pending 清 timer/delete/reject 内部 promise；`src/extension/rpc/supervisor.ts`：`write()` 补 `stdin close` 拒绝与 cleanup，并在 `createChannel` 挂常驻 stdin error 监听（异步 EPIPE 不成未捕获异常）；测试：`test/rpc-client.test.ts`（背压期间 dispose 无 unhandledRejection 且立即得 TransportError）、`test/supervisor.test.ts` 3 用例（close 拒写、写后监听器清零、无在飞写入 EPIPE 不抛） | ✅ |
| T142 | P2：`tool-owner` 拿不到 `sourceInfo.path` 时继续注册（复现同名冲突致命退出）；自身名硬编码 | bug（兼容性） | path 不可得按占用让位并记日志；自身名由构建/文件名派生；补用例 | `src/shared/tool-owner.ts`：新增 `toolOwnerState`（absent/self/foreign/unknown）与 `toolOwnedByOtherExtension` 第 4 参数 `assumeUnknownIsSelf`——仅「已注册过 + 条目缺路径」按自己，带路径条目仍按 basename 判 foreign；`ownBundleName()` 构建期由 `scripts/build-extension.mjs` esbuild `define: __PI_BRIDGE_SHIM_BUNDLE__` 注入产物名（构建后自检：排除 sourceMappingURL 后产物含自身名且不含另两个 bundle 名），未注入回退 `SHIM_BUNDLES`；三个 shim 改用 `ownBundleName()` + 新语义；vscode shim 用 `registeredNames` 只声明/激活自己注册成功的工具、旧版 pi 只声明本轮注册名；ask `registerTool` 包 try/catch；测试：`test/tool-owner.test.ts` 6 用例，vscode/ask 补同名让位（含第二轮不抢注册、旧版 pi 缺 path 恢复重注册），vscode harness 补 `sourceInfo`/`foreign`/`bare` | ✅ |
| T143 | P2：goal resume 失败不回滚（永久 active）；`controlGoal` 的 resume 丢弃结果且不查 idle | bug（状态机） | resume 失败回滚 pause；controlGoal 等结果并检查 idle；补用例 | `src/extension/core/session.ts`：命令 resume 失败用 `replaceGoal(resumed, pauseGoal({...resumed, rounds: previous.rounds, stalls: previous.stalls}, "The resume could not be sent"))` 回滚（保留原轮数）；start 失败与续跑失败也走 `replaceGoal`；`replaceGoal` CAS 改为引用相等（同步 `advanceGoalOnce` 的陈旧过滤与 `docs/proposals/goal-vs-opencode.md`）；`controlGoal("resume")` 用 `blocksIdleCommand(run)` 检查（aborted 放行，运行中提示 `agent.waitIdle`）；`/pi-goal` 门禁与 compact 门禁同步改用 `blocksIdleCommand`；`test/goal-session.test.ts` 新增 3 用例（无进程时命令/横幅 resume 回滚 paused、运行中横幅 resume 被拒、aborted 态 resume 可续跑）；setup 支持 `start:false` | ✅ |
| T144 | P2：`seedMessages` 把 `agentState` 重置 idle，接管运行中会话时运行态错位 | bug（状态） | replay 不覆盖 streaming 状态，start/switch 后恢复；补用例 | `src/extension/core/session-view-model.ts` `seedMessages` 只替换消息树，不再改 `agentState`/清 run 计时（接管运行中会话时 `get_state.isStreaming` 已在握手/切换时写入）；`resetTranscript` 仍重置；`test/view-model.test.ts` 用例改为验证「重置清运行态、重放不覆盖（running 保持 / idle 保持）」 | ✅ |
| T145 | P2：宿主桥调用无本端超时，宿主 promise 不 settle 时永久挂起 | bug（协议） | bridge 侧按 `resolveHostCallTimeout` 起定时器到点回错误并清理；补用例 | `src/extension/core/dialog-bridge.ts`：`handleHostCall` 按 `resolveHostCallTimeout(request.timeoutMs ?? HOST_CALL_TIMEOUT_MS) + 1000ms` 宽限启动本端兜底定时器（避免抢在宿主侧可操作超时提示之前回包），到点 `finishHostCall` 清定时器/移出在飞集并回 `{ok:false,error:"<tool> host call timed out after Nms; fall back to reading files or grep"}`；成功/失败/取消/切后台（保留）/dispose 均清定时器（`hostCallTimers` Map，`cancelHostCalls` 复用 `finishHostCall`）；`test/dialog-bridge.test.ts` 新增用例（不 settle 时 1000ms 宿侧先到、2000ms 本端兜底回包并断言无定时器泄漏），两处旧用例补 `pending()` 断言 | ✅ |
| T146 | P2：subagent 每次完成后残留 3s SIGKILL timer 且无 exited 判断 | bug（泄漏） | kill timer 回调判 exited、unref、close 清定时器；补用例 | `src/extension/core/subagent.ts`：`finish` 先 `clearTimeoutTimer` 再 `kill()`（不再把刚建的 SIGKILL timer 清掉）；`exit` 与 `close` 事件均置 `exited` 并 `clearTimers()`；`cancel()` 先停超时再 kill（不会在宽限期内被错报 timeout）；SIGKILL 回调开头 `if (this.exited) return` 并 `unref()`，超时定时器也 `unref()`；提取 `clearTimeoutTimer`；`test/subagent.test.ts` 新增用例（轮询等待 close 后无未清理 3s 定时器且断言确实建过兜底定时器） | ✅ |
| T147 | P2：自动批复猜接受值 + 后台会话（`isActive()===false`）仍自动批复 | bug（安全） | 只认白名单接受值（Apply/Run），找不到不自动批复；后台会话不自动批复；补用例 | `src/extension/core/dialog-bridge.ts`：`attachProposal` 先看 `isActive()`：后台不调 `autoDecide` 且不触发 `onProposalAttached`（不弹全局 diff 面板）；先算白名单接受值（只有 `Apply`）再调 `autoDecide`，取不到就不调策略（宿主不会提前记 `auto` 账）并记日志改为等用户；loadProposal 为 null 时也记日志；`test/dialog-bridge.test.ts` 新增/更新 4 用例（普通 shell 确认回 Apply、危险选项 Run 不自动批且不调策略、无 Apply 不猜并记日志、后台不批复也不弹面板）；`docs/rpc-adapter.md §4.5` 同步接受值与后台口径 | ✅ |
| T148 | P2：`contentIndex` 未校验（稀疏数组/OOM）+ 流式文本无上限 | bug（健壮性） | 整数范围校验、非法忽略并记日志；文本上限截断标记；补用例 | `src/extension/rpc/records.ts`：`toStreamUpdate` 对 `contentIndex` 做严格校验（缺省=0；存在则必须为 0..63 安全整数，非法返回 null → `toPiEvent` 归 `unknown` 并由会话层记日志，预览先裁超长字符串字段）；新增导出 `MAX_STREAM_CONTENT_BLOCKS=64`；`src/extension/core/transcript.ts`：`onMessageUpdate` 防御校验，新增 `appendCapped`/`capStreamText`（上限 200k 字符，超出截断并标注 `…（已截断）`）用于 text/thinking/toolcall 的 delta、end 及 `message_end`/字符串内容的权威覆盖；`test/transcript.test.ts` 新增/加强用例（越界与非法类型、records 归 unknown、delta 上限、toolcall_end/message_end 上限） | ✅ |
| T149 | P2：`approvals` 在 `sessionId` 非法/缺失时回退全局扫描，可读别会话提案 | bug（安全/隐私） | sessionId 非法直接返回空；缺失只查平铺并严格匹配 toolCallId；补用例 | `src/extension/core/approvals.ts`：带 sessionId 时只读自身目录、非法直接 null（fail-closed）；无 sessionId 先查平铺，再受限扫描会话目录但只接受 `toolCallId` 严格匹配且全池唯一的提案（多个同名返回 null，兼顾身份未就绪/guard `unknown-*` 桶可用）；抽出 `readProposalFile` 一律严格匹配 toolCallId（缺 id 旧提案不盲信）；`test/approvals.test.ts` 更新+新增用例（唯一匹配可读/多会话同名拒、错位与缺 id 拒、会话目录错位+A错B对唯一命中、非法 sessionId 不回退）；扫描上限 `MAX_PROPOSAL_SCAN_DIRS=64`；`docs/rpc-adapter.md §4.2` 补读取侧与平铺兼容口径。P3 登记（归 T152/T194）：ledger 的 `readProposal` 仍取当下 identity（换会话时序可能漏记账）、host 空串 sessionId 归一 | ✅ |
| T150 | P2：图片大小信任 webview 的 `bytes`，可绕过 `maxImageBytes` | bug（安全） | 按 `data` 实际长度校验 + mime 白名单；超限丢弃并提示；补用例 | 新增 `src/shared/image.ts`（`ALLOWED_IMAGE_MIMES` png/jpeg/gif/webp、`isAllowedImageMime`、`normalizeImageBase64`：去空白/补 `=`/校验形状并算真实字节）；`prompt-builder.ts` 按规范化后字节判上限并写入规范化数据（`imageInvalid` 警告）；`Composer.tsx` 用同一白名单在添加时拦下不支持类型（`composer.imageUnsupported`）；`host.ts` 与 `shared/i18n.ts` 补 `notice.imageInvalid`/`composer.imageUnsupported`；`shared/protocol.ts` 注释更新；`test/prompt-builder.test.ts` 补用例（声明值撒谎、实际值优先、非法 MIME/base64、规范化边界、带填充/无填充放行） | ✅ |
| T151 | P2：会话标题泄出 `<vscode_context>` 注入块；`name` 被任意 entry 类型覆盖 | bug（隐私/正确性） | 复用 `stripVscodeContext`；name 仅取命名条目类型；补用例 | `src/extension/core/transcript.ts` 导出 `isVscodeContextOnly`（与 strip 共用块正则，只认 `source="pi-bridge"` + `diagnostics:`）；`session-index.ts` 的 name 只从 `entry.type === "session_info"` 取且后一条可清空（空串/null）、其它类型 name 不生效；firstUserMessage 对纯注入消息跳过、否则 strip 后按码点截 80；`test/session-index.test.ts` 新增 4 用例（其他 entry name 不覆盖、标题剥注入/跳过纯注入、后一条 session_info 清空 + 外来同名标签保留、数组 content） | ✅ |
| T152 | P2：spool 清理只遍历一级子目录（平铺提案永不清）；删除失败不计入 kept | bug（资源/隐私） | 根目录 `*.json` 也参与 24h 与预算清理；删除失败仍计入 kept/bytes；补用例 | `src/extension/core/spool.ts`：根目录平铺 `*.json` 仅限 `isSafeProposalId` 文件名，按同样 24h/预算（最旧优先）清理并计入 bytes；超期/预算删除失败的文件留在 kept（仍计预算，不触发空目录回收）；会话目录逐条目 stat（单词条失败不影响整个会话，只收 `isFile()` 不计符号链接）；`PruneOptions.remove` 可注入删除实现便测试；`test/spool.test.ts` 新增 4 用例（平铺超期/预算、注入删除失败计入 bytes、非提案 json 不误删） | ✅ |
| T153 | P2：transcript 合成 id 后缀用可变 `messages.length`，裁剪后回退撞 id | bug（数据丢失） | 统一单调计数器生成合成/节点 id；补用例 | `src/extension/core/transcript.ts`：`TranscriptState`/`Draft` 新增单调 `idSeq`，`nextSyntheticSuffix` 生成无时间戳 user / pending assistant 后缀；无时间戳助手最终 id 优先沿用 pending 序号（一条消息占一个序号）；`test/transcript.test.ts` 新增 2 用例（裁剪回同一长度后同内容无时间戳消息 id 不撞且共存、无时间戳助手沿用 pending 序号且不覆盖） | ✅ |
| T154 | P2：多题单选 radio 无 `name`，选第 2 题原生取消第 1 题 | bug（正确性） | 每题独立 name；补用例 | `src/webview/surfaces/DialogLayer.tsx`：单选 radio 加 `name={`ask-${question.id}`}`（checkbox 不设）；`test/webview.test.tsx` 新增用例断言同题同名、不同题不同名且非空 | ✅ |
| T155 | P2：补全回包不校验 query（可插入旧结果）；无触发时不清 debounce | bug（交互） | onChange 无条件清定时器与 pending；回包按唯一 requestId 校验（含挂载前缀）；补用例 | `src/webview/surfaces/Composer.tsx`：`onChange` 每次变更都清 debounce 并把 `pendingRequestRef` 置空；`closeCompletion` 统一清定时器/pending/trigger/items（Esc 清空走 `clearInput`，发送/插入/历史也自然失效）；请求 id 带每次挂载唯一前缀（防 webview 重建后旧回包误认领）；定时器回调置 null、回包认领后作废 pending；`test/webview.test.tsx` 新用例（删除触发词后等过防抖不发请求、旧回包不弹候选；换查询后立即投旧回包也不显示） | ✅ |
| T156 | P2：Composer 订阅整个 `messages`，流式每帧重渲染 | 性能（R9） | 只订阅用户消息文本键（派生选择器/相等函数）+ memo；补/跑渲染用例 | `src/webview/surfaces/Composer.tsx`：导出 `historyFromMessages`；改为只订阅 `JSON.stringify(history)` 键并 `useMemo` 解析（流式 delta 只改助手节点时键不变不重渲染）；`test/webview.test.tsx` 新增提取/去重/上限用例 | ✅ |
| T157 | P2：markdown 内联分词 O(n²) | 性能/健壮性 | 单遍扫描（合并正则或手写），token/行长上限降级；补用例 | `src/webview/messages/markdown-parser.ts`：`tokenizeInline` 改为单遍扫描 + 粘性正则（`y`），仅可能在标记字符位置尝试；新增长度 20k / token 4k 上限，超限整行降级纯文本；`test/markdown.test.ts` 补用例（超长行、过多 token、万级不闭合星号） | ✅ |
| T158 | P2：`store.applyOps` 的 reset/空补丁接受任意 rev，迟到旧快照可倒退 | bug（竞态） | 仅 `rev >= transcriptRev` 接受；补用例 | `src/webview/state/store.ts`：`applyOps` 计算 `stale = rev < prevRev`，迟到旧包直接丢弃（不改状态）；reset 旧快照忽略、不回退 `transcriptRev`；增量补丁仍必须 rev+1；空补丁同样要求顺序（旧 rev 忽略、跳号返回 false 触发 resync）；`test/transcript-store.test.ts` 更新+新增用例（旧 reset 丢弃后增量仍可继续、空补丁跳号/旧 rev） | ✅ |
| T159 | P2：系统提示词面板 `SECTION_LABEL_KEYS[name]` 查原型链可崩 | bug（健壮性） | `Object.hasOwn`/Map + 非字符串回落；补用例 | `src/extension/views/system-prompt-panel-html.ts`：`sectionLabel` 改用 `Object.prototype.hasOwnProperty.call` 并校验 key 为字符串，未知/原型链名回显原名；`test/system-prompt-panel.test.ts` 新增用例（JSON 构造自有 `__proto__` 键 + constructor/toString/custom_section，断言 navItem 标签原名）；reviewer/2轮/No findings | ✅ |
| T160 | P2：editor 面板重开同一请求重写 html，草稿丢 | bug（交互） | 同请求存活面板只 reveal，或回传 draft；补用例 | `src/extension/views/editor-dialog-panel.ts`：同请求且面板存活时只 `reveal()` 不重写 html；webview `input` 事件回传 `{type:"draft", dialogId, value}`，宿主同步 `current.draft`（id 不匹配丢弃）；关闭后重开用最新草稿；新增 `test/editor-dialog-panel.test.ts` 2 用例 | ✅ |
| T161 | P3：framing `onRecord` 抛错卡住缓冲并跳过守卫；64MB 按 UTF-16 长度 | bug（协议/健壮性） | try/catch 上报并续跑；按 UTF-8 字节判定；补用例 | `src/extension/rpc/framing.ts`：`utf8Bytes` 按 UTF-8 字节检单行与未换行缓冲（快路径避免每包全量计数）；消费回调抛错先记住、继续处理本 chunk 剩余行与 buff 守卫，最后再抛出原异常；错误文案改“字节上限”；`test/framing.test.ts` 补 2 用例（CJK 字节超限、消费抛错不卡后续） | ✅ |
| T162 | P3：supervisor stderr 按 chunk 限长；`stop()` 不杀进程组 | bug（资源） | 按行/字节限长保留尾部；detached + 杀进程组（含回退）；补用例 | `src/extension/rpc/supervisor.ts`：stderr 按行切割入环形缓冲（单行限 2000 字符、只留尾部 200 行、未换行 pending 限 4000；`recentStderr` pending 也限长且控总行数）；POSIX 以 `detached` spawn，关停用 `signalProcessTree` 对 `-pid` 发 SIGTERM/SIGKILL 失败回退单进程，直接子进程退出后仍探测并 SIGKILL 残留进程组；`test/supervisor.test.ts` 新增 2 用例（stderr 限长、孙进程随组终止）；reviewer/1轮+P2 已修 | ✅ |
| T163 | P3：`resolveInsideCwd` 不解析符号链接（软链可写出 cwd） | bug（安全） | 增加 realpath 端口，对目标/父目录做包含性检查；补用例 | `src/pi-guard/guard-core.ts`：`GuardHost.realpath?` 端口 + `realPathInsideCwd`（目标不存在时向上找已存在祖先，未注入端口兼容旧行为，无法解析 fail-safe 拒绝），`decide` 在硬拦截处校验；`src/pi-guard/extension.ts` 用 `fs.promises.realpath` 实现（ENOENT 返回 null）；`test/guard-core.test.ts` 新用例（软链目录下新建、目标本身软链、正常路径） | ✅ |
| T164 | P3：`truncateText` 按 UTF-16 单元切劈开代理对 | bug（数据） | 按码点切；补用例 | `src/shared/format.ts`：`truncateText` 按码点（Array.from）截断、limit 负值夹到 0；`test/format-projector.test.ts` 补 emoji/混合串用例 | ✅ |
| T165 | P3：`goalQueue` 在 dispose/挂起后仍跑；评审进程不可取消 | bug（资源） | 链头早退 + 评审可取消；补用例 | `src/extension/core/session.ts`：`goalQueue` 链头与评审后检查 `disposed`；`SessionDeps.runReview` 增加可选 `AbortSignal`，`review` 每次创建 `AbortController`、`abortGoalReview` 在 `setGoal` 非 active / `cancelDialogs` / `dispose` 时中止；`host.runGoalReview` 透传 signal 给 `execFileAsync`；`test/goal-session.test.ts` 新增用例（pause 与 dispose 均中止在飞评审） | ✅ |
| T166 | P3：`dispose()` 顺序在 teardown 前调 `dialogs.dispose()`（不回包） | bug（一致性） | 统一 `cancelAll → dispose → client.dispose` 顺序；补用例 | `src/extension/core/session.ts` `dispose()` 不再提前 `dialogs.dispose()`，统一交给 `teardownProcess`（`cancelAll(false)` 先回 cancelled → `dispose()` → `client.dispose()`）；与类头契约一致 | ✅ |
| T167 | P3：subagent 缓冲超限整段清空会丢完整帧（含 `agent_settled`） | bug（健壮性） | 丢弃未完成行并对齐下一个换行，记 truncated；补用例 | `src/extension/core/subagent.ts`：`consume` 超限时丢弃当前未完成行到下一个换行（保留同 chunk 后续完整帧），跨 chunk 用 `discardingLine` 继续对齐；`test/fixtures/fake-subagent-flood.mjs` + `test/subagent.test.ts` 新用例（390k+20k 尾段+settle 仍能成功）；`eslint.config.mjs` 登记新 fixture | ✅ |
| T168 | P3：goal CAS 令牌只用毫秒 `updatedAt`，同毫秒碰撞 | bug（状态机） | 增加单调 `rev` 作 CAS 令牌；补用例 | 已在 T143 改为引用相等 CAS（`current !== expected`，`advanceGoalOnce` 陈旧过滤同步），同毫秒 pause→resume 不再误命中 | ✅ |
| T169 | P3：`refreshAfterSwitch` 失败留下半切换状态 | bug（状态机） | try/catch 收进函数，失败转 crashed/重新握手；补用例 | `src/extension/core/session.ts`：`refreshAfterSwitch` 全过程 try/catch，失败记日志并置 `crashed` | ✅ |
| T170 | P3：`runCheckedShell` 的 `excludeFromContext` 死参数 | 清理 | 透传实现或删除参数；类型检查 + 用例 | `src/extension/host.ts`：改传 `session.runBash(command, excludeFromContext)` | ✅ |
| T171 | P3：`session-file` 读取无 try/catch、8KB 截断长首行、未剥 BOM | bug（健壮性） | 兜错返回 null、剥 BOM、按行读到上限；补用例 | `src/extension/core/session-file.ts`：打开失败/目录/异常返回 null；分块读到首个换行（上限 1MB）；解析剥 BOM；`test/session-file.test.ts` 补 4 类用例 | ✅ |
| T172 | P3：`compaction/error/aborted` 节点 id 用 `messages.length` 会覆盖旧节点 | bug（数据丢失） | 统一单调 seq 生成节点 id；补用例 | `src/extension/core/transcript.ts`：三处节点 id 改用 `nextSyntheticSuffix(draft)`；`test/transcript.test.ts` 新增用例（同长度两次压缩/错误/中止分隔条均不覆盖） | ✅ |
| T173 | P3：sidebar 订阅累积泄漏、`postMessage` 无 catch、兜底 HTML 无 CSP | bug（资源/合规） | onDidDispose 释放订阅；postMessage catch；兜底 HTML 补 CSP；补用例 | `src/extension/views/sidebar.ts`：`disposeViewSubscriptions` 在重新 resolve/视图 dispose/provider dispose 时释放；`post` 的 `postMessage` rejection 吞掉；产物缺失兜底 HTML 加 CSP meta | ✅ |
| T174 | P3：`output.logPi` 时间戳插在行中间/拼接同行 | bug（可读性） | 宿主侧按行缓冲；补用例 | `src/extension/views/output.ts`：`logPi` 按行缓冲（split 后完整行才 `appendLine(stamp(line))`，未换行 pending ≤ 8k 强制落行）；`test/output.test.ts` 新用例 | ✅ |
| T175 | P3：`file-index` 无 in-flight 去重、失效竞态、拒绝未兜 | bug（性能/正确性） | 缓存 in-flight + 代际丢弃过期结果 + 失败清缓存；补用例 | `src/extension/views/file-index.ts`：`inFlight` 共享扫描、`generation` 失效后不写回缓存、`findFiles` 异常返回空；`test/file-index.test.ts` 2 用例 | ✅ |
| T176 | P3：`session-panel-html` 本地 esc 不转义单引号、缺 lang/CSP | 合规/安全 | 复用共享 `escapeHtml`，补 lang 与 `script-src 'none'`；补用例 | `src/extension/views/session-panel-html.ts`：改用 `diff-panel-html` 的 `escapeHtml`，html 补 `lang` 与 `script-src 'none'` | ✅ |
| T177 | P3：copilot 无工作区文件夹时泄漏绝对路径；`role` 原样拼进 invocationMessage | bug（隐私） | 走 `displayDocumentPath` 口径；role 校验白名单/转义；补用例 | `src/extension/copilot/tools.ts`：无文件夹诊断路径走 `displayDocumentPath`（不泄绝对路径），`prepareInvocation` 的 role 去 markdown 字符并截 64 | ✅ |
| T178 | P3：history panel `depth` 未校验入 style | 健壮性 | clamp 到 0..64 整数；补用例 | `src/extension/views/history-panel-html.ts`：depth 非有限值归 0，否则 `Math.max(0, Math.min(64, floor))` | ✅ |
| T179 | P3：participant `onDelta` 的 `stream.markdown` 未 try/catch | bug（资源） | 回调捕获并触发取消，外层记日志；补用例 | `src/extension/copilot/participant.ts`：`onDelta` try/catch，失败置 `streamBroken` 不再写并记日志 | ✅ |
| T180 | P3：drawer 高度不持久化、不响应设置变化、未 setPointerCapture | bug（交互） | onUp 落盘（防抖）、同步外部设置、pointer capture；补用例 | `src/webview/surfaces/DialogLayer.tsx`：拖拽结束 `dialog/drawer-height` 落盘、同步 `configuredHeight`、`setPointerCapture`；`protocol.ts`/`sidebar.ts`/`host.ts` 新增并处理该消息（写 Global 设置） | ✅ |
| T181 | P3：host 消息无结构校验；webview 无 ErrorBoundary | bug（健壮性） | 按 kind 校验字段；加 ErrorBoundary 降级提示；补用例 | `src/webview/bridge.ts`：`isHostMessage` 按 kind 校验关键字段；`src/webview/main.tsx` 加 `ErrorBoundary` 降级页（含错误与重试） | ✅ |
| T182 | P3：`addImages` 闭包 pills 计数可超限；`setImageError` 无 gen 校验 | bug（交互） | 读实时 count、所有错误提示判 gen；补用例 | `src/webview/surfaces/Composer.tsx`：`remaining` 改读 `useAppStore.getState().pills` 实时值；数量/过大错误提示均先判 gen 未失效 | ✅ |
| T183 | P3：copy 定时器卸载不清理；剪贴板失败静默 | bug（交互） | 定时器 ref + 卸载清理/重入清理；失败提示；补用例 | `src/webview/messages/CodeBlock.tsx` 与 `surfaces/Guide.tsx`：定时器 ref + useEffect 清理 + 重入清理，失败显示「复制失败」（新增 i18n `message.copyFailed`） | ✅ |
| T184 | P3：Transcript 容器 aria-live 流式刷屏；`toolCallIds` 选择器每 patch O(n) | 性能/a11y | 移除容器 aria-live 改一次性播报；toolCallIds 增量维护/自定相等；补用例 | `src/webview/surfaces/Transcript.tsx`：容器改 `aria-live="off"`；去掉额外选择器订阅，`toolCallIds` 用 ref 缓存 Set（仅工具 id 变化才换引用） | ✅ |
| T185 | P3：系统提示词面板宿主守卫用例缺失；「刷新」await 期间关面板仍会重建 | bug（用例/交互） | 补宿主守卫用例 + 「用户已关」标记；补用例 | `src/extension/views/system-prompt-panel.ts` 新增 `epoch`（新建/关闭递增）；`host.handleSystemPromptAction` 刷新前捕获 epoch、回来不一致则丢弃；`test/system-prompt-panel-view.test.ts` 用例 | ✅ |
| T186 | 功能：T116② A3 脏缓冲区保护（guard 识别未保存文件并在写盘时弹审批说明） | 功能（D30） | 脏文件写进 guard 配置、`edit/write` 命中弹审批卡并说明；摘要/卡片可见；文档同步 | `capabilities.ts` 导出 `dirtyFilePaths`；`host` 下发 `dirtyPaths` 并在脏文件集合变化时刷新 `guard-config.json`；`guard-core` 命中脏文件跳过 allowlist/auto、提案 reason 标注未保存（阻塞自动批复）；i18n；guard-core 用例 | ✅ |
| T187 | 功能：T117 `vscode_lsp` 只读导航（definition/references/documentSymbol/workspaceSymbol/hover） | 功能（D30） | 只读、失败明确告知；位置带 path:line:col + 摘要与上限；不依赖提案 API；文档/契约同步 | `capabilities.ts` 新增 `vscode_lsp`（definition/references/documentSymbol/workspaceSymbol/hover，失败回“不支持，退回 grep”）；`pi-bridge-vscode` shim 注册 `vscode_lsp` 工具 | ✅ |
| T188 | 功能：T118 `vscode_lsp` rename/format 接审批 | 功能（D30） | 先补 `host-call` 取消；生成提案 → diff → Apply 后 `workspace.applyEdit`；走 ledger；文档同步 | `capabilities.ts` 新增 `VscodeCapabilityDeps`（approveWrite/onApplied）：rename/format 先把 WorkspaceEdit 读成每文件 before/after；`host.requestLspWrite` 用 DiffPanel 展示并等 Apply/Reject，批准后 `workspace.applyEdit`，`onApplied` 记入 ApprovalLedger（`recordAuto`）；无审批端口时报错不盲改 | ✅ |
| T189 | 功能：T119 `vscode_terminal`（默认关、可见终端、不可逆命令硬拒绝） | 功能（D30） | 只在自家可见终端跑；命中 deny 模式直接拒；shell integration 不可用明确报错；输出限长；文档/契约同步 | `capabilities.ts` `vscode_terminal`：自家可见终端、命中 `DEFAULT_BASH_DENY_PATTERNS` 硬拒、输出尾部 8k、`waitMs` 超时；shell integration 不可用时明确报错不回退 sendText；默认关由 `selectCapabilities` 控制 | ✅ |
| T190 | 功能：T63 `/pi-goal` 目标跨窗口持久化 | 功能 | 按会话存 `workspaceState`、重载显示 paused + reason、会话删除清理；补用例 | （2026-12-07）`session.ts` 新增 `onGoalChanged`/`loadGoal` 端口，启动与切会话后 `restorePersistedGoal()` 以 paused+reason 恢复；`host.ts` 按 `piBridge.goal:<sessionFile>` 读写 `workspaceState`；`test/goal-session.test.ts` 恢复用例（注：会话删除清理尚无对应删除入口 → T243） | 🟨 部分完成（T243） |
| T191 | 功能：T129 会话替换空闲门禁覆盖历史面板（`/tree`、`open-history`、`piBridge.openHistory`、`handleHistoryAction`） | bug（正确性） | 运行态拒绝 fork/clone/切会话并提示，`aborted` 放行；补用例 | `src/extension/host.ts`：`handleHistoryAction` 的 fork/clone/open-session 与 `openSessionFile` 统一用 `blocksIdleCommand(run)` 拒绝并提示 `command.busy`（aborted 放行） | ✅ |
| T192 | 功能：T113 `@pi` 上游迁移评估（`chatParticipants` 弃用） | 评估 | 结论落盘：迁移成本/收益与去向；需用户决策后再排期 | `docs/proposals/participant-migration.md`（现状/三选项 A/B/C 成本收益/建议：短期保持只读 tools + Local 可用，触发或用户要求时选 B/C；写盘审批不迁出侧边栏） | ✅ |
| T193 | 功能：T110 / T112 硬化项（工具入口单飞、`#piProblems` 性能、冒烟守卫） | 硬化 | 按 todo 原验收逐条落地或明确不做理由 | 已做：T110④ 工具（subagent）入口改为排队顺序执行（`acquireCopilotSlot`），参与者仍 busy；T112①②④ 冒烟日志超时 5s→2s、哨兵后 500ms 重新 `collectWindowLogs`、增量按文件 offset 只读新增字节（`readLogDelta`）。未做并留理由：T110①宿主级用例需真 host+假 pi harness（复杂且本批无回归驱动）、T110③ #piProblems 仍需全量排序（诊断工具本身要返回排序列表，分页上限已由 query 控制）；T112③⑤⑥⑨⑪⑫ 属冒烟本地精度/既有观察，不影响产品行为 | 🟨 |
| T194 | 功能：批次 43/44 遗留 P3（`path=` 引号、队列条清空、Esc 优先级用例、`tool-owner` 用例等） | 硬化 | 按 todo 原验收逐条落地或明确不做理由 | 已做：Esc 优先级用例（运行中先退历史不 abort，再次 Esc 才 abort）；`tool-owner` 用例（T142）；todo 变更记录按日期重排（T133）；无文件夹路径口径（T177/T187）；系统提示词面板 epoch 用例（T185）。未做并留理由：`path=` 加引号需同步多份 prompt 断言与 `architecture.md §6.1`，风险大于收益（路径含空格场景已有 fenced header 容错）单开一项；`§6` 状态机图属历史示意图，实现与 `RunState` 四态已由 `host-commands.ts` 注释为准；队列条靠 pi 补发空 `queue_update` 清空，自动清可能在跑下一轮时误清（保持现状）。 | 🟨 |
| T195 | 发版收口：0.0.17（版本号/CHANGELOG/合并/预发布分支） | 发布收口 | 见 T128 验收；本批修完后统一回归并收口 | `feature/system-prompt-viewer` squash 合并到 `develop`（`51e7749`）；合并 `develop` 到 `pre-release/v0.0.17`（`5b2a994`，解 CHANGELOG/roadmap/todo 冲突）；版本 0.0.17（package/lock 一致）、CHANGELOG 定稿（含全量评审修复段）；回归：typecheck / lint / test（808 passed, 12 skipped）/ build / bench（更新基线 `8e0c3dd`）/ `vsce package --pre-release`（20 文件 275KB）/ `smoke:vscode`（16 条命令、activate 55ms）/ `PI_BRIDGE_LIVE=1 live-session` 7/7 全绿；已 push `develop` 与 `pre-release/v0.0.17`；Marketplace 预发布发布仍待手动跑 `publish.yml`（M11） | ✅ |

## 1.45 批次四十六：0.0.18 全量评审修复（`docs/review-0.0.18.md`）

> 来源：5 分片只读 subagent 全量 code review（分片 1 为 `/pi-goal` 端到端专项）。
> 规则：一次只修一个问题；每项独立提交，提交前四道门 + 只读 subagent 只针对本次修复 review；
> 需要人工手操验证的问题不在本轮处理。

| ID | 项 | 类型 | 验收标准 | 证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| T196 | `/pi-goal` P1：预算前置检查导致最后一轮永不评审；`start`/`resume` 的 `rounds` 口径不对称 | bug（状态机） | 最后一轮必被评审（done 优先于超限）；start 与 resume 同为 rounds=1 起算；补用例 | `src/extension/core/session.ts`：删除评审前预算短路、`start` 初始 `rounds=1`；`test/goal-session.test.ts`：更新上限用例 + 新增「预算用尽那一轮仍被评审，done 优先」；`docs/ui-and-state.md §4.0.1`、`docs/proposals/goal-vs-opencode.md §5`、`protocol.ts`/`session.ts` 注释口径同步；`npx vitest run test/goal-session.test.ts` 13 passed × 8 轮 | ✅ |
| T197 | `/pi-goal` P2：评审后 `run !== "idle"` 把 `aborted` 当忙且提前扣 `rounds/stalls` | bug（状态机） | 用 `blocksIdleCommand` 判忙；忙时不写 tick 状态（不白烧预算）；补用例 | `src/extension/core/session.ts`：`blocksIdleCommand(run)` 判忙时先 return（不 `replaceGoal` 故不扣预算），`aborted` 单独按「Stopped by the user」暂停并通知；`docs/ui-and-state.md §4.0.1`、`docs/proposals/goal-vs-opencode.md §5` 语义同步；`test/goal-session.test.ts` 新增 2 用例（运行中不抢发不扣预算 + 下一轮 settle 再推进；评审期间达到 aborted 态则暂停且不续跑）；`npx vitest run test/goal-session.test.ts` 15 passed × 3 轮 | ✅ |
| T198 | `/pi-goal` P2：评审期间插话触发重复评审与轮次/停顿双计 | bug（竞态） | 队列单飞 + 运行中跳过过期推进；陈旧评审结果作废；补用例 | `src/extension/core/session.ts`：`goalAdvancePending` 不追加排队任务；`turnSeq`（`agent_start`）与输入代号（`inputSeq + pendingInputs`，外部输入下发前登记、失败不计）丢弃跨回合/新输入后的陈旧评审；`prompt(..., { internal: true })` 显式标记目标脚手架；队列任务开头用 `blocksIdleCommand` 跳过运行中会话；`test/goal-session.test.ts` 新增 3 用例（插话作废+不重复评审；响应已回但 agent_start 未到的窗口；下发失败不误废）；`test/fixtures/fake-pi.mjs` 支持 `FAKE_PI_EVENT_DELAY_MS` / `FAKE_PI_REJECT_PROMPT_INDEX`；6 路并行压测 3 轮无超时；全量 vitest 815 passed × 2 | ✅ |
| T199 | `/pi-goal` P2：切会话/fork 后旧目标串台，新会话持久化目标读不到 | bug（隔离） | applyState 后清旧目标（不写新 key）再恢复新会话目标；补用例 | `src/extension/core/session.ts`：新增 `clearGoalSilently()`（不触发 `onGoalChanged`），`refreshAfterSwitch` 在 `applyState`/`onSessionFileChanged` 后静默清旧目标再 `restorePersistedGoal()`；新增 `goalOwnerFile` 并给 `onGoalChanged` 加 `sessionFile` 参数（切换时 `refreshState` 可能先改 VM 身份，不能现取）；`test/goal-session.test.ts` 新增换会话隔离用例（新/旧/无目标三段 + 预设 VM 身份为新文件验证仍写回旧 key）；`host.ts` 只用传入文件并吞异步拒绝；新增 `suspendGoalForSwitch()` 在 switch/fork/clone 的 RPC **之前**暂停旧目标（返回 token；RPC 取消/失败时 `restoreGoalAfterCancelledSwitch` 恢复 active 并重新推进）；`reviewEpoch`（`abortGoalReview` 递增）作废迟到的旧评审（含宏任务后拒绝）；`test/host-commands.test.ts` 同步；新增「切换 RPC 被取消则恢复 active 并重新推进」用例（旧评审宏任务延迟拒绍）；全量 vitest 816 passed；6 路并行压测 3 轮无超时 | ✅ |
| T200 | `/pi-goal` P2：证据摘要只截工具输出头部，丢测试结论/退出码 | bug（判定） | 工具输出头+尾保留；补用例 | `src/extension/core/goal.ts` 的 `clip` 与 `clipOutput` 都按码点裁剪（含小 limit 兜底），isError 标 error、带 agentError 与 `[output truncated]`；`test/goal.test.ts` 新增头尾保留/边界 1200-1201/代理对与截断标记/助手段长文本/isError 5 用例；`npx vitest run test/goal.test.ts` 27 passed | ✅ |
| T201 | `/pi-goal` P2：目标活跃时每轮弹"pi 已完成"通知 | bug（通知） | 目标 active 时抑制 `notifyComplete`；补用例/证据 | 新增 `src/extension/core/notify.ts`（`shouldNotify` / `shouldNotifyComplete`：goal active 抑制通用完成通知）；`host.ts` 的 `notifyComplete`/`notifyGoal` 改用它；`test/notify.test.ts` 3 用例；契约同步（`docs/settings-mapping.md`、`docs/ui-and-state.md §4.0.1`、`package.nls*.json`）；host 接线集成用例归 T202 一并补（同一通知链路）；全量 vitest 824 passed | ✅ |
| T202 | `/pi-goal` P2：`onGoalPaused` 未接线，自动暂停/崩溃无系统通知 | bug（通知） | host 接 `onGoalPaused` + i18n；崩溃暂停也触发；补 T201 通知接线集成用例（目标 active 不发通用完成通知、达成/暂停各发一次） | `src/extension/host.ts`：接 `onGoalPaused → notifyGoalPaused`（`notify.goalPaused` i18n，走 `shouldNotify`）；`session.ts` 崩溃/`handleClose` 暂停 active 目标时调 `onGoalPaused`；自动续跑发送失败也 flash 并 `onGoalPaused`；`test/notify-wiring.test.ts`：目标 active 抑制通用通知、达成/暂停各发一次、结束后恢复；`test/goal-session.test.ts` 新增「进程崩溃：目标暂停并回调 onGoalPaused」「自动续跑发送失败：暂停并通知宿主」；`test/host.integration.test.ts` 新增真实 host 通知接线用例（active 不发通用通知，暂停/达成各一次，不弹 pi 已完成）；全量 vitest 828 passed | ✅ |
| T203 | `/pi-goal` P2 文档漂移：持久化口径（ui-and-state §4.0.1 / T63 / T54 / goal-vs-opencode §5 / loop-goal-subagents §8 / T56）+ AGENTS §8 评审指针 + D26 持久化边界 | 文档 ↔ 实现 | 上述口径与 T190/T196 实现一致；AGENTS §8 指向 `docs/review-0.0.18.md`；D26 补持久化边界一句；历史过期表述清理 | `docs/ui-and-state.md §4.0.1` 改为 active→paused / paused/complete 原样恢复 + 切会话/fork 不继承 + 关闭开关仍恢复（T207 待修）+ 删除清理 T243；`docs/todo.md` T63 改 🟨 并新增跟踪项 T243、T54/T56 过期表述修正、§0 指针改最新 review；`docs/proposals/goal-vs-opencode.md §5` 持久化行、`docs/proposals/loop-goal-subagents.md §8` 已实现/不做项收敛；`AGENTS.md §8` 改指 `docs/review-0.0.18.md`、D26 补持久化边界 | ✅ |
| T204 | `/pi-goal` P3：折叠标签显示未替换的 `{rounds}` 且 resume 分支是死代码 | bug（UI） | 折叠标签文案真实替换/区分 kickoff 与续跑；补断言 | `src/extension/core/goal.ts` 续跑/ resume 提示词加 `Round: N/M`；`UserMessage.tsx` 按固定行位置（第 2 行）解析轮次填入 `goal.folded`（防 objective 伪造 Round 行、兼容 CRLF），旧会话回退新增 `goal.foldedContinue`（目标 · 续跑），删除重复 resume 分支；`test/goal-bar.test.tsx` 新增续跑轮次/回退/伪造行用例；`test/goal.test.ts` 断言 Round 行；`test/goal-session.test.ts` 断言发出的续跑 prompt 含 `Round: 2/50`、`Round: 3/50`；`npx vitest run test/goal.test.ts test/goal-bar.test.tsx test/goal-session.test.ts` 54 passed；全量 vitest 829 passed | ✅ |
| T205 | `/pi-goal` P3：系统 reason 硬编码英文；`goal.empty` 死 key；带引号控制词 | bug（i18n/解析） | reason 走 i18n；清死 key；控制词判定放在去引号前；补用例 | `src/shared/i18n.ts` 新增 12 条 `goal.reason.*`（en/zh-CN）并删除 `goal.empty`；`goal.ts`：`tickGoal` 加 locale 参数本地化 noVerdict/limit/stalled，`parseGoalArgs` 先判控制词再去引号并删除 invalid empty；`session.ts` 所有 pause/失败/恢复 reason 改走 i18n；`test/goal.test.ts` 新增带引号控制词与 zh-CN reason 2 用例；`test/goal-session.test.ts` 断言同步为中文；`docs/ui-and-state.md §4.0.1` 与 `docs/proposals/goal-vs-opencode.md` 文案改为引用 `goal.reason.*` key；全量 vitest 831 passed | ✅ |
| T206 | `/pi-goal` P3：`goalMaxRounds` 无上界钳制且与设置面板/文档不一致 | bug（边界） | 读取统一钳制到 1..500；面板或文档口径一致 | `src/extension/core/goal.ts` 新增 `MAX_ROUNDS_LIMIT=500`，`parseGoalArgs` 钳制到 1..500（0/NaN→默认 50）；`docs/settings-mapping.md` 标注钳制范围与 0/非数回退 50、仅 `settings.json` 可配，并按实际面板重写面板项/仅 JSON 项清单；`host.ts` 移除不可达的写入钳制条目（统一由 `goal.ts` 负责）；`package.nls*.json` 描述补钳制/回退口径；`test/goal.test.ts` 新增钳制用例（用常量）；全量 vitest 832 passed | ✅ |
| T207 | `/pi-goal` P3：持久化 update reject 未接、`loadGoal` 未校验、恢复不看开关、残留样式 | bug（健壮性） | 异步失败兜住；形状校验；`goalEnabled` 判定；删 `.goalExhausted` | `goal.ts` 新增 `sanitizeGoalState` 校验持久化形状；`session.ts` `restorePersistedGoal` 先判 `isGoalEnabled` 再经 `sanitizeGoalState` 窄化；host `onGoalChanged` 已吞异步 reject；删除 `app.module.css` 的 `.goalExhausted`；`test/goal.test.ts` 新增 2 条 sanitize 用例、`test/goal-session.test.ts` 新增「goalEnabled 关闭或存档形状非法时不恢复」；契约 `ui-and-state`/`goal-vs-opencode` 改为「关闭时不恢复」；全量 vitest 835 passed | ✅ |
| T208 | `/pi-goal` P3：评审提示词走 argv，Windows 可能超 32k 上限 | bug（平台） | 按总长度预算自适应收缩 digest；补用例 | `goal.ts` 新增 `MAX_JUDGE_PROMPT_CHARS=28000`、`DEFAULT_DIGEST_CHARS=24000`、`judgeDigestBudget(goal)`（摘要预算 = 上限 − 提示词骨架，至少 800）；`session.ts` 用 `judgeDigestBudget(goal)` 调 `buildEvidenceDigest`；`test/goal.test.ts` 新增 2 条预算用例（普通 24k 上限；20k 转义目标压缩预算且总长 ≤ 28k）；`npx vitest run test/goal.test.ts test/goal-session.test.ts` 57 passed；全量 vitest 837 passed | ✅ |
| T209 | `/pi-goal` P3：`parseVerdict` 首尾花括号贪婪切片在杂音含花括号时失败 | bug（解析） | 平衡括号候选解析；补用例 | `goal.ts` 新增 `matchBrace`（字符串内括号/转义不计）与 `toVerdict`，`parseVerdict` 逐个平衡括号候选尝试解析；`test/goal.test.ts` 新增 3 组杂音含花括号/嵌套字符串花括号用例；`npx vitest run test/goal.test.ts` 35 passed；全量 vitest 838 passed | ✅ |
| T210 | P1：`vscode_terminal` 不可逆命令硬拒只认 `/` 绝对路径（`rm -rf ~/..` 放行） | bug（安全） | 复用共享危险命令策略；补 `~`/`..`/`cd / && rm -rf *` 用例 | `capabilities.ts` 的 `vscode_terminal` 改用 `decideShellCommand`（deny-dangerous + 去掉 node_modules 的受保护 glob + homedir + 工作区 cwd 回退 homedir，同步传给 createTerminal），非 allow 一律硬拒；`test/stubs/vscode.ts` 补 createTerminal 桩；`test/vscode-bridge.test.ts` 新增拒绝 7 类命令 + 普通命令/日常 rm 放行 + 无工作区兜底用例；`npx vitest run test/vscode-bridge.test.ts` 22 passed | ✅ |
| T211 | P2：`vscode_terminal` 忽略 schema 声明的 `cwd` | bug（契约） | 按工作区包含校验处理 cwd（或删参数并同步描述）；补用例 | `capabilities.ts`：解析 `params.cwd`（非字符串/空串/无工作区报错，`resolveInsideCwd` + realpath 软链校验越界拒绝），策略用目标 cwd，单一终端复用（每次都显式 `cd -- '<path>' &&` 前缀执行，避免上一条命令的 cd 残留），`checkRealCwd` 区分不存在与越界，新增 `registerDisposable` 在扩展释放时 dispose 终端（host 接入 subscriptions）；`test/stubs/vscode.ts` 记录 terminals/disposals；`test/vscode-bridge.test.ts` 覆盖工作区内 cwd/越界/不存在/空串/非字符串/软链逃逸/终端释放，并在桩提供 shell integration 时断言每次调用带目标 cwd 的 cd 前缀与终端复用；`npx vitest run test/vscode-bridge.test.ts` 23 passed | ✅ |
| T212 | P2：`vscode_lsp` 的 `targetUri` / applyEdit entries 无工作区包含校验 | bug（安全） | 越界拒绝；补用例 | `capabilities.ts`：`targetUri` 对 `path` 类型/工作区/包含校验（非字符串报错、workspaceSymbol 不受 path 影响），`filesOfEdit` 逐个 entry 校验 file scheme + `resolveInsideCwd` + realpath 且错误不泄露绝对路径（返回 error 结果而非抛错）；注释与 `docs/rpc-adapter.md §4.2` 说明 entries 不含文件操作的边界；`test/stubs/vscode.ts` 补 Position 桩；`test/vscode-bridge.test.ts` 覆盖越界/无工作区/非字符串/workspaceSymbol/越界 WorkspaceEdit 用例；`npx vitest run test/vscode-bridge.test.ts` 24 passed | ✅ |
| T213 | P2：guard 配置解析失败静默回退 defaults（spoolDir 丢失 → 写入全 block） | bug（正确性） | 无效配置回退 inline 快照；补用例 | `src/pi-guard/extension.ts`：`parseValidConfig` 将 `spoolDir` 为空视为无效，`loadConfig` 读文件无效/坏 JSON 时回退 `PI_BRIDGE_GUARD_CONFIG` 内联快照，最后才回退 defaults；`test/guard-extension.test.ts` 新增「配置文件为空对象或坏 JSON 时回退内联快照」；`npx vitest run test/guard-extension.test.ts` 3 passed | ✅ |
| T214 | P2：`message_start` 清重试条但 `stateChanged=false`（phase 同源） | bug（状态同步） | 非消息状态变化都置 `stateChanged`；补用例 | `session-view-model.ts` `applyEvent` 快照 `chat` 引用与 `phaseKey(phase)`，`stateChanged = changedByEvent(event) || chat 变化 || phase 键变化`；`test/view-model.test.ts` 新增「message_start 清重试条与工具阶段变化也会置 stateChanged」并断言重复 tool_execution_end 不多报；`npx vitest run test/view-model.test.ts` 17 passed | ✅ |
| T215 | P2：切会话/停用后子代理卡片永久卡运行中 | bug（状态） | 取消后仍写终结卡片；补用例 | `src/extension/host.ts`：onDeactivate / pool dispose / onSessionReplaced 三处改为只 `run.cancel()` 不先 `subagents.delete`，由 `finishSubagent` 写终态卡片后再释放；`src/extension/core/subagent.ts` 新增 `EXIT_CLOSE_GRACE_MS` 宽限定时器（exit 后 close 被孙进程拖住也在 1s 后结算，同时解决 T239）；`test/subagent-card-host.test.ts` 覆盖三条取消分支并断言终态卡片写出；`test/subagent.test.ts` 新增 `__orphan__` 用例（timeoutMs=0 不悬挂）；`npx vitest run test/subagent.test.ts test/subagent-card-host.test.ts` 15 passed | ✅ |
| T216 | P2：`/pi-agent` 单飞检查在 await 前，可并发双进程 | bug（竞态） | await 后复查/占位；补用例 | `src/extension/host.ts`：`runAgentCommand` 先捕获 `ownerVm`，await 后校验仍在活跃会话（否则 flash `agent.switched`）并复查 `subagents.has` 再建卡片/进程，卡片与模型取 `ownerVm`；`test/subagent-card-host.test.ts` 新增并发双调用只产生 1 个子代理卡片、1 条 busy 提示、等待结算后释放用例；`npx vitest run test/subagent-card-host.test.ts` 2 passed | ✅ |
| T217 | P2：设置面板可写字段 `hint` 从不渲染 | bug（UI） | 渲染 hint；补断言 | `settings-panel-html.ts` 行模板新增 `.control-wrap`，可写且带 hint 字段渲染转义后的 `<p class="hint">`（CSS 同步）；`test/settings.test.ts` 新增「可写字段渲染 hint 并转义（T217）」（含无空 hint 断言）；`npx vitest run test/settings.test.ts` 11 passed | ✅ |
| T218 | P2：store stale/重复 rev 补丁触发 resync | bug（状态） | 统一丢弃 stale/重复补丁；补用例 | `store.ts` `applyOps` 开头统一 `rev <= prevRev` 直接 return true（含非空/reset 迟到包；缺 rev 的旧报文跳过顺序校验），空补丁与增量仍需严格 +1，负下标也拒绝；`test/transcript-store.test.ts` 新增非空迟到包/同 rev 重复包/负下标用例；全量 vitest 849 passed | ✅ |
| T219 | P2：Composer 输入历史含 `[[pi-goal]]` 脚手架 | bug（交互） | 过滤脚手架；补用例 | `Composer.tsx` `historyFromMessages` 跳过以 `GOAL_MARKER` 开头的用户消息；`test/webview.test.tsx` 历史用例加入 kickoff/续跑节点并断言不出现；`npx vitest run test/webview.test.tsx` 96 passed | ✅ |
| T220 | P2：外部改 `composerText` 不重置补全 trigger | bug（交互） | 外部更新清补全态；补用例 | `Composer.tsx` 新增 `localValueRef`/`setLocalValue`，effect 发现值非本地写入时 `closeCompletion()` 并退出历史浏览；所有本地改值改走 `setLocalValue`；`test/webview.test.tsx` 新增「外部写入输入框时清掉旧的补全范围与候选（T220）」（含本地继续输入仍可补全、外部追加后 Enter 只发文本）；`npx vitest run test/webview.test.tsx` 97 passed | ✅ |
| T221 | P2：Composer 历史键/Transcript toolIds 每 patch 全量扫描 | 性能 | 版本化/缓存派生；补基准或断言 | `store.ts` applyOps 仅在用户节点/工具节点变化时递增 `historyVersion` / 重建 `toolCallIds`（reset 同样处理）；`Composer.tsx` 改订阅 `historyVersion` + useMemo 派生历史；`Transcript.tsx` 直读 `store.toolCallIds`；`test/transcript-store.test.ts` 新增版本/引用稳定性用例；全量 vitest 851 passed | ✅ |
| T222 | P2：`isHostMessage` 校验过浅 | bug（健壮性） | 按 kind 校验必需字段/ops 形状；补用例 | `bridge.ts` 新增 `isNode`（按 kind 校验渲染必需字段及 ts、assistant streaming、blocks 逐项校验 text/toolcall）/`isTranscriptOp`/`isPill`/`isChatState`：state 校验关键字段、transcript 校验 op 形状（reset nodes 全合法、upsert 整数 index+节点、rev 有限）、pill/completion/thumbnail 字段校验；`test/webview.test.tsx` 新增畸形消息（含缺 blocks/args 的节点）丢弃且后续正常渲染用例；全量 vitest 852 passed | ✅ |
| T223 | P3：原型链查表族（host-call / pi-bridge-vscode / agent-roles） | bug（边界） | `Object.hasOwn`/Map；`__proto__` 过滤；补用例 | `host-call.ts` 能力表/known 表改 `hasOwnProperty`；`pi-bridge-vscode/extension.ts` 别名/工具表改自有属性；`agent-roles.ts` 新增 `own()` 与保留字键过滤（`__proto__/constructor/prototype`）；三个测试文件各补 constructor/__proto__ 用例；`npx vitest run test/agent-roles.test.ts test/host-call.test.ts test/pi-bridge-vscode.test.ts` 44 passed | ✅ |
| T224 | P3：transcript 工具节点 `ts` 差一 | bug（数据） | 用自增后的 seq；补断言 | `transcript.ts` `onToolStart` 与无 start 的 `onToolEnd` 均用 `const seq = (draft.seq += 1)` 写 `ts`；`test/transcript.test.ts` 新增工具节点 ts 用例（start=1、无 start end=2）；`npx vitest run test/transcript.test.ts` 49 passed | ✅ |
| T225 | P3：`addNotice` id 封顶后撞 | bug（数据） | 单调计数器；补用例 | `session-view-model.ts` 新增 `noticeSeq`，notice id 改 `notice-${++noticeSeq}`；`test/view-model.test.ts` 新增 30 条封顶后 id 唯一用例；全量 vitest 857 passed | ✅ |
| T226 | P3：R7 函数级注释缺失/错位/重复 | 规范（R7） | 补齐注释并移正 | `session-pool.ts`（active/size/add/get/all/delete/clearIdle）与 `session.ts`（isRunning/dialogPorts/doTeardown/clearRestartTimer、notify/onComposerText）补齐函数/字段注释；`subagent.ts` clearTimers、`approval-ledger.ts` hasChanges 补注释；`session-view-model.ts` setTrusted 注释移正；删除 `session.ts`/`dialog-bridge.ts` 重复注释；全量 vitest 857 passed | ✅ |
| T227 | P3：`client.dispose` 早退跳过清理；`encodeRecord` 可覆盖 id/type；`getMessages` 抛裸 Error | bug（协议层） | 三处修好并补用例 | `client.ts`：新增 `disposed` 标志使 dispose 在通道先关后仍执行 disposers/decoder.reset；请求/回包 payload 展开在 id/type 之前；`getMessages` 抛 `ProtocolError`；`test/rpc-client.test.ts` 新增 3 用例（params 不能覆盖 id/type、形状异常 ProtocolError、通道先关后 dispose 仍清理）；`npx vitest run test/rpc-client.test.ts` 20 passed | ✅ |
| T228 | P3：`supervisor.stop()` 进程已退出时跳过清进程组 | bug（资源） | 同分支清进程组；补用例 | `supervisor.ts` 已退出分支补 `killRemainingGroup(child.pid)` + `child.stdin.destroy()`；`test/supervisor.test.ts` 新增「pi 先退出时 stop 仍清掉剩余进程组」用例；`npx vitest run test/supervisor.test.ts` 6 passed | ✅ |
| T229 | P3：guard allowlists 并发覆盖；受保护 glob 用词法路径（软链绕过） | bug（安全） | 入口即建 Set；realpath 匹配受保护；补用例 | `pi-guard/extension.ts` 入口即 get-or-create 同一 Set（超 32 会话淘汰最旧）；`guard-core.ts` 受保护 glob 检查后按 `realPathWithSuffix`（目标不存在时向上找已存在祖先 realpath 再拼后缀）再匹配一次；`extension.ts` 超 32 会话淘汰时优先淘汰空条目（不挤掉已有放行记录的会话）；`test/guard-extension.test.ts` 新增软链文件/软链目录新建文件硬拦、并发 Apply all 共享 allowlist、40 个 Reject 会话不挤掉非空条目用例；`npx vitest run test/guard-extension.test.ts` 5 passed | ✅ |
| T230 | P3：pi-bridge-ask 让位时吞掉 `fileToolRule` | bug（提示词） | 规则先 push；补用例 | `pi-bridge-ask/extension.ts` 在 `registered`/工具表门禁之前推入 fileToolRule；`test/pi-bridge-ask.test.ts` 新增让位时仍注入文件纪律用例（保留 T142 两用例）；`npx vitest run test/pi-bridge-ask.test.ts` 4 passed | ✅ |
| T231 | P3：`vscode_terminal` 等待定时器不清、超时后流仍消费 | bug（资源） | finally clearTimeout；超时处理；补证据 | `capabilities.ts`：`Promise.race` 定时器存句柄并在 reader 先完成时 clearTimeout；超时后 `void reader.catch(() => undefined)` 吞后台读错误；全量 vitest 864 passed | ✅ |
| T232 | P3：`/export` stat 非 ENOENT 失败仍继续覆盖写盘 | bug（正确性） | 失败即 return；补用例 | `host.ts` export stat catch：非 ENOENT 报错后 `return` 中止，不再跳过覆盖确认写盘（ENOENT 继续） | ✅ |
| T233 | P3：重启提示清单缺 `vscodeToolsEnabled`/`terminalToolEnabled`/`subagentRoles` | bug（契约） | 补进清单；补证据 | `host.ts` onConfigurationChanged 重启提示清单加入 vscodeToolsEnabled / terminalToolEnabled / subagentRoles，与 buildSessionLaunch 读取项一致 | ✅ |
| T234 | P3：`openHistoryPanel` await 后缺会话守卫 | bug（竞态） | 复用 epoch/身份守卫；补用例 | `host.ts` openHistoryPanel 在 await 前快照 session/sessionId，await 后不一致则丢弃结果 | ✅ |
| T235 | P3：设置面板 `postMessage` 未吞 reject | bug（资源） | 接 rejection；补证据 | `views/settings-panel.ts` syncValues 的 postMessage 接 `.then(undefined, () => undefined)` 吞拒绝 | ✅ |
| T236 | P3：回退空态时状态栏/badge 残留 | bug（状态） | `onNoActive`/`setViewModel` 同步刷新；补证据 | `sidebar.ts` setViewModel 调 `updateViewMeta()` 同步 badge；`host.ts` onNoActive 调 `statusBar.update(fallbackVm.getState())` | ✅ |
| T237 | P3：`@pi` 无工作区时绝对路径进 prompt | bug（隐私） | 统一 `displayDocumentPath`；补用例 | `copilot/participant.ts` 三处路径与日志改用 `displayDocumentPath`；`core/copilot.ts` `buildParticipantPrompt` 不给 `[external]/[untitled]` 加 `@`（含预算溢出分支）；测试补无工作区不泄绝对路径、不加 `@[external]` 断言；`npx vitest run test/copilot-participant.test.ts test/copilot-core.test.ts` 45 passed | ✅ |
| T238 | P3：缩略图路径边界只做词法判断 | bug（安全） | realpath + 按段判断；补用例 | `core/thumbnails.ts` 边界改按段判断（`..foo.png` 合法）、可选 `realpath` 端口校验真实路径；`host.ts` 注入 `fs.realpath`；`test/thumbnails.test.ts` 新增 `..foo.png` 与软链拒绝用例；全量 vitest 867 passed | ✅ |
| T239 | P3：subagent `timeoutMs=0` 时只 exit 不 close 挂死 | bug（资源） | exit 后宽限结算/销毁流；补用例 | 与 T215 同提交解决：`subagent.ts` 的 `EXIT_CLOSE_GRACE_MS=1000` 在 exit 后启动宽限定时器，`close` 不到也按退出结算；`test/subagent.test.ts` `__orphan__` 用例（timeoutMs=0、孙进程继承 stdio）断言 5s 内以 error 结算 | ✅ |
| T240 | P3：`session-tree` 递归无深度上限 | bug（健壮性） | 改成显式栈迭代（无栈溢出）+ 行数上限/截断标记；补用例 | `session-tree.ts` `walk` 改显式栈迭代、`markActivePath` 改显式栈+父指针回溯（不限制合法长链、O(n)）；行数检查仅在产出 user 行时判（尾部 assistant 不误标）；`test/session-tree.test.ts` 新增 5000 层链不爆栈、150 轮线性完整保留/active 标记、恰好 limit 不误标用例；全量 vitest 869 passed | ✅ |
| T241 | P3：后台提案 120s 兜底定时器激活后不撤销 | bug（交互） | 激活时清除/改期；补用例 | `dialog-bridge.ts` 队列项记 `backgroundTimer`，新增 `onSessionActivated()` 撤销后台提案 120s 兜底（wire timeout 保留）；`session.ts` 暴露 `onSessionActivated` 并由 `host.ts` onActivate 调用；`test/dialog-bridge.test.ts` 新增激活后 200s 不超时用例；全量 vitest 870 passed | ✅ |
| T242 | P3：webview 残余 P3 族（GoalBar title、AskForm pending/aria、drawer 键盘落盘、方向键焦点、aria-live、copy 卸载、Toasts +N、错误页 i18n/`lang`、addImages 批次、`/` 空态） | bug（UI/a11y） | 逐条修或分项登记理由 | 已修：GoalBar `title` 拼接 objective + reason；CodeBlock/Guide copy await 后检查 aliveRef 不再对已卸载组件 setState/建 timer；`addImages` 不再递增 gen 作废旧批次（仅发送时作废），addPill 前按实时 store 重算剩余名额；剩余项拆至 T244 跟踪；全量 vitest 870 passed | 🟨 部分完成（T244） |
| T243 | 跟踪项（T63 ③）：会话删除时清理 `workspaceState` 的 `piBridge.goal:<file>` | 硬化 | 决策 A：不新增删除入口，发现会话文件不存在时顺手清理 | 新增 `core/goal-store.ts`（`goalKey`/`pruneMissingGoalKeys`），host `initialize` 清理已删会话残留 goal 键、`loadGoal` 发现会话文件不存在时删键并返回 null；`test/goal-store.test.ts` 2 用例；全量 vitest 872 passed | ✅ |
| T244 | 跟踪项（T242 剩余）：AskForm pending 数/aria-labelledby、drawer 键盘高度落盘、选项按钮上方向键失效、对话框 assertive 播报、Toasts +N/键盘关闭、错误页 i18n 与 `lang`、`/` 补全空结果提示 | bug（UI/a11y） | 按用户决策：错误页 A（宿主注入 lang + i18n）、Toasts B+A（+N 不展开 + 可聚焦关闭按钮）、抽屉 B（松开按键/失焦落盘）、`/` B（无结果不弹层不提示，改文档）；其余 a11y 按 §4.6 契约实现 | 新增 i18n `toast.more`/`dialog.announce`/`error.title`/`error.retry`；`main.tsx` 错误页按 html lang 走 i18n；`sidebar.ts` 按 locale 写 `<html lang>`；Toasts 超出显示 `+N` + 可聚焦关闭按钮；DialogLayer AskForm 传 pending/`aria-labelledby`、assertive 播报、选项按钮上方向键可用、抽屉手柄 `onKeyUp`/`onBlur` 落盘；`docs/status-surfaces.md #18` 与 `docs/ui-and-state.md §4.2/§4.6` 同步；`test/webview.test.tsx` 更新 toast 断言；全量 vitest 873 passed | ✅ |
| T245 | 发版收口：0.0.19 正式版（版本号/CHANGELOG/合并/`v0.0.19` tag/`release/v0.0.19`/推送；Marketplace 发布由 Actions 手动触发） | 发布收口 | ① package/lock/CHANGELOG 版本一致；② 四道门 + bench + package + check:package 全绿；③ `develop` 合并、`main` 合并并 tag `v0.0.19`、`release/v0.0.19` 同提交并推送；④ M11 改为 Actions 发 `0.0.19` 正式版 | 版本 0.0.19（package/lock 一致，CHANGELOG 定稿）；回归：typecheck / lint / test（873 passed, 12 skipped）/ build / bench（与基线对比通过）/ `npm run package`（`pi-bridge-0.0.19.vsix`，20 文件 282.26KB）/ check:package（18 文件白名单通过）/ `smoke:vscode`（16 条命令，activate 61ms）；合并与 tag/`release/v0.0.19` 同提交推送；Marketplace 发布待 Actions 选 `main`/`v0.0.19`/`release/v0.0.19` 跑 `publish.yml`（`pre_release=false`，M11） | ✅ |
| T246 | 支持从 `release/v<X.Y.Z>` 触发正式版发布（用户 0.0.19 首次触发踩到 `stable must be published from main or tag`） | CI（发布契约） | ① `publish.yml` stable 允许 `release/v$version`；② 断言改为 tag 存在、是 HEAD 祖先、已合入 `main`；③ 文档 `git-workflow §6/§7.2/§7.4` 与 M11 同步 | `publish.yml` stable ref 含 `release/v$version`，校验 `refs/tags/v$version` 存在 + `merge-base --is-ancestor` 于 HEAD 与 `origin/main`；`docs/git-workflow.md §6/§7.2/§7.4` 与 `docs/todo.md` M11/T245 同步；全量 vitest 873 passed | ✅ |
| T247 | 偶发：当前目录有历史对话但侧边栏空态不显示，像没连上 pi | bug（启动/会话列表） | ① 最近会话按 cwd 先过滤再截断（不被其它目录挤掉）；② sessionRoot 尊重 `--agent-dir` / `PI_CODING_AGENT_DIR` / pi settings.json；③ 启动失败状态/引导回写可见 VM，且启动中也能看到历史；补回归用例 | `core/session-index.ts` `listSessions` 新增 `cwd` 参数：先读会话头行快速判 cwd、过滤在 limit 之前，`cwd` 用词法 + realpath 双重归一化（符号链接/尾斜杠/win32 大小写）；`host.ts` `agentRoot`/`sessionRoot` 优先级 `sessionDir` > `PI_CODING_AGENT_SESSION_DIR` > `<agentDir>/settings.json:sessionDir` > `agentDir/sessions`（`agentDir` 配置 > `PI_CODING_AGENT_DIR` > 默认），`openSettingsTarget` 复用 `agentRoot`；`createSession` 启动前预取当前目录历史到可见 VM、失败时回写 connection/guide 到 fallbackVm；`createSession` 改返回 boolean（无工作区/pi 缺失/启动失败均为 false），`createSessionSafe` 透传结果并接住异常，`openSessionFileOnce` 失败不再弹「已切换会话」改弹 `history.switchFailed`；`session.start()` 若意外 reject 先按身份移除/回收再重抛；`refreshRecentSessions` 改用 vm locale + 捕获异常；配置/环境路径统一在 `readConfig`/`agentRoot`/`sessionRoot` 走 `userPath`（`~` 展开），保证扫描目录与传给 pi 的 `--agent-dir`/`--session-dir` 同源；用例：`test/session-index.test.ts` cwd 过滤/符号链接用例、`test/host-session-root.test.ts` 优先级含 pi settings/相对路径/坏 JSON/`~`/readConfig 展开用例、`test/host.integration.test.ts` 启动失败引导+历史+切换失败提示用例；`docs/settings-mapping.md §2.1/§2.4` 与 `package.nls*.json` 描述同步；全量 vitest 879 passed / 12 skipped | ✅ |
| T248 | 偶发：对话中用户消息与 LLM 回复都不显示，但 pi 仍在正常工作 | bug（webview） | `divider`/`error` 节点无 `ts` 时不能被消息校验整条丢弃；补 reset/upsert + resync 回归用例 | `webview/bridge.ts` `isNode` 仅对 `user/assistant/tool` 要求有限 `ts`，`divider/error` 按各自字段校验（T222 统一要求 ts 导致含分隔条/错误条的整条 transcript 被静默丢弃，rev 跳号后快照仍被丢，消息流永久冻结）；`test/webview.test.tsx` 新增 reset 含 divider+error + 后续 upsert/无 resync 用例；全量 vitest 879 passed / 12 skipped | ✅ |
| T249 | P3 跟踪（T247/T248 复审）：webview 未知节点 kind 整条丢弃已并入 T250 修复；仅剩 listSessions 启动成功路径双扫描/命中项二次 open | 硬化（性能） | `host.ts` 启动预取与激活后刷新各扫一次 `listSessions`，大历史库可复用预取结果/合并头行与正文读取 | 复审提出：① 未知 kind/variant 整条丢弃已由 T250 改为逐节点过滤；② `host.ts` 启动预取与激活后刷新各扫一次 `listSessions`，大历史库可复用预取结果/合并头行与正文读取（不阻塞本次回归修复，单独做需改性能实现与补用例） | ⬜ 待办 |
| T250 | 复审（T247/T248）：修复审出的 P1/P2/P3（稀疏 blocks 冻结消息流、可选字段校验/逐 op 过滤、相对路径同源、活跃 VM 污染、无 cwd 占 limit、启动失败引导口径、测试与文档口径） | bug/硬化（审核修复） | 逐项修复并用只读 subagent 复审至无问题 | ① P1：`transcript.ts` `onMessageUpdate` 在 contentIndex 跳号时补齐空文本块保持稠密，`bridge.ts` `normalizeBlocks` 跳过 null/undefined 洞；② P2：`bridge.ts` 改 `parseHostMessage` + `normalizeNode`/`normalizeBlock`/`normalizePill`/`isChatState` 完整校验，逐 op/node 过滤并 5s 限频告警，单独坏节点不连坐整包；`transcript.ts` `onToolUpdate` 的 details.trace 复用 `parseAgentTrace` 并拒绝数组 args/非有限 durationMs；③ P2：`host.ts` 新增 `resolvedPath` 按工作区根解析相对路径并统一 `readConfig`/env/pi settings，启动失败不污染活跃 VM，`newSession`/`restart` 失败提示 `session.startFailed`，成功后将 fallback 置为 ready；`reportStartFailure` 新增 `startup-failed` 引导（不把原始错误写进 UI，只进日志）；`session-index.ts` 指定 cwd 时严格要求匹配（无 cwd/损坏头不入 limit）；④ P3：修正 createSession 注释位置，同步 nls/settings-mapping/ui-and-state/rpc-adapter/roadmap；用例：`test/transcript.test.ts` 稀疏块与 update trace、`test/webview.test.tsx` 变体/逐 op/resync/稀疏与可选字段/pill+state 校验、`test/session-index.test.ts` 无 cwd 不占 limit、`test/host-session-root.test.ts` 相对与 workspaceCwd、新增 `test/host-start-failure.test.ts` 异常收口/活跃 VM 不污染/start reject；第二轮复审 P3：`reportStartFailure` 日志改记 stack；`Guide` 对 startup-failed 永不渲染 detail、评论/协议注释同步；修正 host 三处注释错位；删除 ui-and-state 重复原型表；补 restart 失败/活跃 VM 下 createSession 抛错/starting 阶段可见历史用例；第三轮复审 P3：`onToolEnd` 无 start 补卡复用 `argsOf`；trace 体积检查仅在有 trace 时执行；`clipArgs` 键数/嵌套值截断；`settleBlocks` 收尾清理空 text（含 done）与非 redacted 空 thinking 占位，`onAgentSettled` 非中止分支同步清理并加 changed 守卫；`HostToWebview` transcript `rev?` 可选并去掉强转；修正 `report`/`notify` 注释位置；ui-and-state 补齐 4 种引导行与三按钮；sessionDir 回退链文案修正；新增 Guide startup-failed 组件用例；全量 vitest 896 passed / 12 skipped，build 体积达标 | ✅ |
| T251 | 发版收口：0.0.20 正式版（版本号/CHANGELOG/合并/`v0.0.20` tag/`release/v0.0.20`/推送；Marketplace 发布由 Actions 手动触发） | 发布收口 | ① package/lock/CHANGELOG 版本一致；② 四道门 + bench + package + check:package 全绿；③ `develop` 合并、`main` 合并并 tag `v0.0.20`、`release/v0.0.20` 同提交并推送；④ M11 改为 Actions 发 `0.0.20` 正式版 | 版本 0.0.20（package/lock 一致，CHANGELOG/roadmap/M11 同步）；回归：typecheck / lint / test（896 passed, 12 skipped）/ build / bench（与基线对比通过）/ `npm run package`（`pi-bridge-0.0.20.vsix`，20 文件 287.01KB）/ check:package（18 文件白名单通过）/ `smoke:vscode`（16 条命令，activate 67ms）；feature 分支 squash 合并到 `develop`、`develop` → `main`（--no-ff）并 tag `v0.0.20` / `release/v0.0.20` 同提交推送；Marketplace 发布需在 Actions 选 `release/v0.0.20` 跑 `publish.yml`（`pre_release=false`，M11） | ✅ |
| T252 | 扩展 UI 优化：长标题/正文折叠与排版；内联卡/抽屉有界可滚动（选项不再被挤出视口） | bug/UI 优化 | ① 标题保留换行，超过 3 行或 160 码点折叠为首行 +「展开完整内容」（展开区限高可滚、可选中复制）；② 内联卡 `max-height: 55vh`、body 内部滚动、头部/动作行固定且不被 transcript 挤压；抽屉头部限高可滚、选项区可达；③ 长标题 `select` 自动升格抽屉；④ 契约（AGENTS D32 / ui-and-state §4.6 / rpc-adapter §5.2）与原型同步；⑤ 新增回归用例 | `src/webview/surfaces/DialogLayer.tsx`（`isLongTitle` 按码点阈值；`DialogTitle` 保留换行、超长折叠、id 只挂首行摘要；`choosePresentation` 长标题升格抽屉；`.dialogSlot` 包裹内联卡）；`src/webview/styles/app.module.css`（`.dialogSlot`、`.dialogCard` `flex:0 0 auto` + `max-height:55vh`、`.dialogBody` 内滚、`.dialogTitle`/`.dialogTitleBody`/选项行高与可选中复制、`.drawerHeader` 40% 限高）；`src/shared/i18n.ts`（`dialog.title.showFull` 改为「展开完整内容」）；契约 `AGENTS.md D32`、`docs/ui-and-state.md §4.6`、`docs/rpc-adapter.md §5.2`、`docs/prototypes/README.md` + `generate.py` + 两份 `extension-ui.*.svg` 重生成；测试 `test/webview.test.tsx`（长标题阈值/升格、强制内联可点、抽屉可点、单行 emoji 160 码点、askForm 长问题、aria-labelledby）；四道门：typecheck / lint / vitest **902 passed / 12 skipped** / build（webview gzip 88.0KB）；review：round1 1 P1 + 4 P3、round2 1 P2 + 6 P3、round3 3 P3、round4 2 P3 全修；**真机手测项（长 select 标题选项可见、滚轮可滚、点击回包）待用户验收** | ✅ |
| T253 | 发版收口：0.0.21 正式版（版本号/CHANGELOG/合并/`v0.0.21` tag/`release/v0.0.21`/推送；Marketplace 发布由 Actions 触发） | 发布收口 | ① package/lock/CHANGELOG 版本一致；② 四道门 + bench + package + check:package 全绿；③ `develop` 合并、`main` 合并并 tag `v0.0.21`、`release/v0.0.21` 同提交并推送；④ M11 改为 Actions 发 `0.0.21` 正式版 | 完成：版本 0.0.21（package/lock/CHANGELOG/roadmap/M11 同步）；回归：typecheck / lint / test（902 passed, 12 skipped）/ build（webview gzip 88.0KB）/ bench（与基线对比通过：framing 0.08ms、replay 0.04ms、diff 3.33ms、extension 308.4KB）/ `npm run package`（`pi-bridge-0.0.21.vsix`，**19 文件 265.5KB**；首次打包发现根目录 `ext-ui-show-bug@2x.png` 进包，`.vscodeignore` 修正根目录 PNG 通配为 `*.png` / `ScreenShot*.png`（vsce minimatch 不认前导 `/`），并剔除无引用的 `assets/icon-256.png`）/ check:package（17 文件白名单通过）/ `smoke:vscode`（16 条命令，activate 78ms）；同时修正 `scripts/record-fixture.mjs` 硬编码用户名（改为路径段级净化，R5）、`publish.yml` 稳定版源码差异断言与文件数上限口径、`.vscodeignore` 注释与 `check-package` 图标白名单；review：round1–round11 问题全修（无 P0/P1/P2），round12 No findings；`feature/extension-ui-polish` squash 合并 `develop`（aa1fb72）→ `develop` 合并到 `main` 并打 annotated tag `v0.0.21`（tag 对象 4465c46 → 提交 1dcc5e8）/ `release/v0.0.21` 同提交，均已推送；Marketplace 发布需 Actions 选 `release/v0.0.21` 或 `main`/`v0.0.21` 跑 `publish.yml`（`pre_release=false`，M11） | ✅ |
| T254 | 清理遗留分支：`pre-release/v0.0.16`、`pre-release/v0.0.17`、`pre-release/v0.0.18` 与所有已合并 `feature/*`（本地 + origin） | 发布收口（清理） | ① 三条 pre-release 分支与所有已合并 feature 分支（本地+origin）删除；② 删除前逐条确认 tip 已进入 `develop`/`main`（squash/merge 或 patch 等价）；③ 保留 `main`/`develop` 与长期 `release/v0.0.*` | 已完成：删除 `pre-release/v0.0.16`、`v0.0.17`、`v0.0.18`（本地+origin）；删除 `feature/*` 本地 10 条、origin 14 条（含仅远端的 `dev-deps-upgrade`/`editor-quick-fix`/`icon-bold`/`icon-redesign`）；核对依据：`pre-release/v0.0.16–v0.0.18` 均为 `develop` 祖先（`git rev-list --count branch..develop` = 0）；单提交 feature 分支 `git cherry -v develop <branch>` 全为 `-`（10 条）；squash 分支对应 develop 合并提交：`review-0.0.18-fixes`→`0f548b5`、`system-prompt-viewer`→`51e7749`、`tui-commands`→`067e418`、`vscode-capabilities`→`1e99cc1`；现仅留 `main`/`develop` 与 `release/v0.0.*` | ✅ |
| T255 | 删除自研 toast，改用 VS Code 原生通知与消息流系统提示（D33） | UI/交互（契约变更） | ① 删除 `<Toasts>` 浮层、toast CSS/i18n 与 `extensionUiNotices` 设置；② 扩展 `notify` 只弹 VS Code 原生通知（保留 10s 去重），不再写进状态；③ `addNotice/flash` 渲染在消息流内（保留最近 20 条、不自动消失、无关闭按钮），对话框超时/取消/错误等同样进流；④ 契约（AGENTS D33 / ui-and-state §6.3 / rpc-adapter §5.3 / settings-mapping）与原型同步；⑤ 单测/集成回归；⑥ 真机确认无 toast 遮挡 | 代码/契约/原型完成：删除 `Toasts.tsx` 与 registry `toasts` 槽位；`app.module.css` 移除 toast 样式与指针规则；`i18n.ts` 移除 toast key；`Transcript.tsx` 新增 `NoticeRow`（流内 `systemNotice` + warning/error 色边）；`protocol.ts` 移除 `Notice.transient`；`session-view-model.ts` 的 `addNotice/flash` 均写入消息流系统提示（最近 20 条）并移除 trimmed toast；`dialog-bridge.ts` 的 `notify` 只走 VS Code 原生通知、`appendNotice` 不再带 transient；`session.ts`/`host.ts` 移除 `getNotifyToast`/`notifyToast`；`settings-schema.ts`/`package.json`/`package.nls*.json` 删除 `extensionUiNotices`；契约 `AGENTS.md D33`、`ui-and-state §6.3`、`rpc-adapter §5.3`、`settings-mapping`、`architecture`、`roadmap`、`proposals/tui-commands`；原型 `generate.py`/README/两份 `extension-ui.*.svg` 重生成；测试更新 webview/view-model/dialog-bridge/fake-pi/host-commands/live-session/goal-session/session-pool；四道门：typecheck / lint / vitest **900 passed / 12 skipped** / build（webview gzip 87.5KB）；review 多轮见提交说明；真机手测见 M13（待用户验收） | ✅ |
| T256 | 发版收口：0.0.22 正式版（版本号/CHANGELOG/合并/`v0.0.22` tag/`release/v0.0.22`/推送；Marketplace 发布由 Actions 触发） | 发布收口 | ① package/lock/CHANGELOG 版本一致；② 四道门 + bench + package + check:package 全绿；③ `develop` 合并、`main` 合并并 tag `v0.0.22`、`release/v0.0.22` 同提交并推送；④ M11 改为 Actions 发 `0.0.22` 正式版 | 完成：版本 0.0.22（package/lock/CHANGELOG/roadmap/M11 同步）；回归：typecheck / lint / test（900 passed, 12 skipped）/ build（webview gzip 87.5KB）/ bench（与基线对比通过：framing 0.08ms、replay 0.04ms、diff 3.58ms、extension 307.8KB）/ `npm run package`（`pi-bridge-0.0.22.vsix`，**19 文件 265KB**）/ check:package（17 文件白名单通过）/ `smoke:vscode`（16 条命令，activate 69ms）；review 无 P0/P1/P2（见提交说明）；`feature/remove-custom-toast` squash 合并 `develop`（096bb0a）→ `develop` 合并到 `main` 并打 annotated tag `v0.0.22`（tag 对象 3eed3e19 → 提交 6cb2031）/ `release/v0.0.22` 同提交，均已推送；Marketplace Actions run 52525446930 发布成功（`release/v0.0.22`，`pre_release=false`，`run_smoke=true`），市场页核对待人工（M11） | ✅ |
| T257 | 修复系统提示不随消息滚动/不消失，以及 VS Code 原生通知常驻问题（D33 修订） | bug/UI（交互） | ① `Notice` 支持 `ttlMs` 与 `afterId`，info/warn 8s 过期、error 常驻；VM 写入/剪枝；② `Transcript` 按创建锚点把可见提示插入消息流时间线并定时隐藏，过期不触发“有新消息”跳转；`NoticeAnnouncer` 只播报新出现的可见提示；③ 宿主原生 `notify`/`report`：info/warn 用 `setStatusBarMessage` 6s 自动消失，error 用原生错误通知常驻；完成/目标通知沿用设置；④ 契约/原型/测试同步；⑤ 真机确认 | 代码/契约/原型完成：`Notice` 增加 `ttlMs`/`afterId`（protocol + bridge 校验整数 `>=0`/非空串）；`session-view-model.ts` notice id 改模块级全局单调计数（跨 VM 唯一），info/warn 写 `ttlMs=8000`、error 不设过期，创建时锚定消息流最后一条消息，`getState` 按自身时钟剪枝；新增 `src/webview/notices.ts` `noticeKey(id:ts)` + `useVisibleNotices` 以本地时钟按 `ttlMs` 定时隐藏并复用可见数组引用（避免远程时钟偏移、跨会话 id 碰撞与全量时间线重算；定时器提前触发按 `[nextExpiry, now]` 重排，deadline 随状态 key 集合裁剪）；`Transcript.tsx` 按 `afterId` 合并消息/提示时间线（`buildTimeline`，锚点缺失/被裁剪归入流最前），提示新增按 `id:ts` 集合判断而非长度；`App.tsx` `NoticeAnnouncer` 按新出现的 `id:ts` 播报、`seen` 只留可见 key、过期清空不回退重播旧 error；`host.ts` `notify`/`report` info/warn 走 `setStatusBarMessage(6s)`、error `showErrorMessage`（协议失步与 `allowUnsafe` 改 error 常驻），完成/目标通知沿用 `showInformationMessage`；契约 `AGENTS.md D33`、`ui-and-state §3/§6.3`、`rpc-adapter §5.3`、`roadmap§M1/M13`、`status-surfaces`、原型 `generate.py`/README/`extension-ui.*.svg`、M13；测试 `test/host-notify.test.ts`（含 allowUnsafe 与 ProtocolError 实际调用点 error 断言）、`view-model` 过期/常驻/锚点/跨 VM 唯一、`webview` 工具卡间锚点顺序/缺失锚点归最前/到期隐藏/aria-live 不回退/跨会话同 id 新 ts 播报/非法字段拦截；四道门：typecheck / lint / vitest **912 passed / 12 skipped** / build（webview gzip 88.3KB）全绿；review 见提交说明；真机手测见 M13（待用户验收） | ✅ |
| T258 | 发版收口：0.0.23 正式版（版本号/CHANGELOG/合并/`v0.0.23` tag/`release/v0.0.23`/推送；Marketplace 发布由 Actions 触发） | 发布收口 | ① package/lock/CHANGELOG 版本一致；② 四道门 + bench + package + check:package 全绿；③ `develop` 合并、`main` 合并并 tag `v0.0.23`、`release/v0.0.23` 同提交并推送；④ M11 改为 Actions 发 `0.0.23` 正式版 | 完成：版本 0.0.23（package/lock/CHANGELOG/roadmap/M11 同步）；回归：typecheck / lint / test（912 passed, 12 skipped）/ build（webview gzip 88.3KB）/ bench（与基线对比通过：framing 0.08ms、replay 0.04ms、diff 3.57ms、extension 308.1KB、guard 63.7KB、webview 88.3KB）/ `npm run package`（`pi-bridge-0.0.23.vsix`，**19 文件 266.27KB**）/ check:package（17 文件白名单通过）/ `smoke:vscode`（16 条命令，activate 55ms）；发版准备 `8c9fafa` + `develop` 合并到 `main`（--no-ff，`0054d14`）并打 annotated tag `v0.0.23`（tag 对象 `2d473ea5` → 提交 `0054d14`）/ `release/v0.0.23` 同提交，均已推送；Marketplace Actions run 52635936049 发布成功（`release/v0.0.23`，`pre_release=false`，`run_smoke=true`，2026-12-30），市场页核对待人工（M11）；review：发版准备 reviewer/最终轮 No findings，回写复审 P3 已修（见 `0054d14` 与回写提交说明）；真机手测见 M12/M13（待用户验收） | ✅ |

---

## 2. 里程碑剩余（roadmap 视角）

| 里程碑 | 剩余 | 指向 |
| --- | --- | --- |
| M1 | 验收清单人工项 M01 | `roadmap.md §M1` |
| M2 | 无代码项；人工项 M09（见 §1.40 需人工完成表） | — |
| M3 | 无代码项（`editApproval` 卡片联动 / 并排 diff / auto 撤销 / 信任黄条均已落地） | `roadmap.md §M3` |
| M4 | 无代码项；人工项 M04（见 §1.40 需人工完成表） | — |
| M5 | 原代码项 T01–T07 全部完成；剩人工 M02 / M10 / M12 / M13 / M11 与外部 M03；另有 T249（P3 硬化）与 T193/T194/T242 部分项未收口；硬化跟踪 T110/T112/T113/T129/T105 见 §1 各批次表 | `roadmap.md §M5 收口计划` |

## 2.1 后续专项（未排期，等排期后拆子任务）

| ID | 专项 | 现状 / 缺口 | 验收 | 前置 |
| --- | --- | --- | --- | --- |
| ~~F04~~ ✅ | dev 依赖升级（已完成） | vitest 3→5、vite 6→7、plugin-react 4→5、@types/node 20→22、esbuild 0.24→0.28 一次性对齐升级 | 四道门 + bench + 两种冒烟 + 真实 pi 全绿；`npm audit` 从 6 条（含 2 critical）降到 **2 moderate**（仅 `@vscode/vsce` 的 minimatch，dev 工具链，vsce 最新 4.1.1 仍未修） | 无 |

> 这些不是 0.0.1 的欠账，是"值得单独做一轮"的能力。排期时把它们拆成带 ID 的批次，
> 不要混进小修小补里。

| ID | 专项 | 现状 / 缺口 | 范围与验收 | 前置条件 |
| --- | --- | --- | --- | --- |
| ~~F01~~ ✅ | 工具卡片「查看 diff ↗」+ 按 `toolCallId` 重开 `DiffPanel`（已落地，见 T39.1–T39.4） | 现在只有审批**待决**时能打开 diff：入口是 `dialog/open-diff`，靠队列里那条 dialog 的 id 路由；审批结束（`respond` 之后）dialog 出队，`edit`/`write` 卡片上就再没有回头看改动的入口，只能去 git 或编辑器翻 | **验收**：① 已应用/自动应用/已拒绝的 `edit`/`write` 卡片显示「查看 diff ↗」；② 点击后在编辑器区打开同一份提案的 diff（文件 rail + hunk 折叠），`readOnly` 模式不出现 Apply/Reject；③ 提案已被清理（spool 24h）或本来就是 auto 无提案时，入口显示为「提案已过期」的禁用态而不是报错；④ 不改变待决审批的现有路径（回归 `approval-ui-loop.test.tsx`） | ① webview → 宿主新消息 `{kind:"tool/open-diff", toolCallId}`（`shared/protocol.ts`）；② 宿主按 `toolCallId` 读 spool（`readProposalDetail`）拼 `DiffPanel` 数据，不依赖 dialog 队列；③ `DiffPanel` 增加 `readOnly` 模式（只读时隐藏动作行与行内评论，Esc 关闭）；④ `ApprovalLedger` 记录 toolCallId → 文件清单，供提案过期后降级成"仅文件列表 + 为什么看不到 diff" |
| ~~F03~~ ✅ | MCP / 未知工具纳入审批链路（已落地，见 T38.1–T38.4） | guard 目前只拦 `edit`/`write`/`bash`，MCP 与其它工具不产生提案，因此 `autoApprove.other` 暂时没有作用对象 | **验收**：① `mcp__*` 与未知工具按 `otherApproval`（默认 `off` = 保持现在的直接放行）决定是否生成提案；② 开启后卡片与审批卡显示工具名 + 参数摘要（不含全文）；③ 默认值不改变现有行为（回归 `guard-core.test.ts`） | 需要先决定默认姿态（`off` 以免现有用户被打断），再补 guard 的提案分支与 i18n |
| F02 | 🚫 工具输出"打开完整输出"（不做，理由见 §3 与 T46） | 单条工具输出 > 200KB 直接截断，全文丢弃（`performance.md §3` 已按"不做"收敛）；无用户反馈支撑，落盘引入临时文件生命周期与隐私成本 | 不做（T46 结论）；若将来用户明确要求再重开 | — |

---

## 3. 明确不做（v0.0.1，留理由）

| 项 | 理由 | 处置 |
| --- | --- | --- |
| `piBridge.performance.level` 降级阶梯（L1–L6 可调） | 没有实测证据表明需要用户手动降级；L1/L2 会改变信息可见性，属于策略而非开关 | 移除文档承诺，固定 L0，见 T02 |
| 工具输出"全文落临时文件 + 点开" | 引入临时文件生命周期、清理与隐私成本；截断提示已能表达"输出过长" | 文档改为上限截断，见 T02 |
| 日志文件轮转（3 份 × 5MB） | 日志只进 OutputChannel、不落盘（`review-0.0.1.md §9.5`） | 移除该行承诺，见 T02 |
| 首屏只渲染可视区 / 虚拟列表 | 2000 条窗口 + 行级 memo 实测达标（`performance.md §1.5`） | 不再承诺虚拟列表，见 T02 |
| `host.ts` 继续拆 `SettingsWriter` | 无回归驱动；拆分本身不产生用户价值（技术债已记档） | 触发条件写下，见 `roadmap.md § 技术债` |
| 工具卡片内联 diff | 400px 宽度放不下 hunk，且与 `DiffPanel` 职责重复 | 改为按需重开面板，见 `F01` |
| F02 工具输出「全文落临时文件」 | 截断提示已表达"输出过长"；落盘引入临时文件生命周期、清理与隐私成本；无用户反馈支撑 | 不做（T46 结论） |
| 市场页界面截图 | 原型图不是产品截图，贴上去会误导；真实截图需要人开窗口拍，且每改一次 UI 就过期 | 两版 README 不贴图（T27）；将来若要加，按真实截图放，不回退到原型 |

---

## 4. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-01 | 建立本文件；登记 v0.0.1 收口批次 T01–T07 与三条人工项 M01–M03 |
| 2026-12-01 | T01–T06 完成（贡献点双语、性能口径收敛、roadmap/CHANGELOG 校正、审批回环用例、渲染数字入库）；剩 T07 发版分支 |
| 2026-12-01 | T07 完成：`v0.0.1` tag 与 `release/v0.0.1` 均指向 `df1f9ce`；本地完成，待推 origin。剩下只有人工项 M01–M03 |
| 2026-12-01 | 上架后反馈批次：登记 T08（扩展请求累积噪声）、T09（文字可选性）、T10（指针样式） |
| 2026-12-01 | T08–T10 完成；四道门绿（268 passed / 7 skipped，webview gzip 70.0KB）；视觉确认仍需人工看一次真机 |
| 2026-12-01 | 登记批次三：T11（切换会话提示不消失）、T12（提交即推送红线）、T13（CI 只跑 main/release） |
| 2026-12-01 | T11–T13 完成；四道门绿（270 passed），并首次按 R12 推送到 origin |
| 2026-12-01 | 登记 T14：审计同类「动作确认类提示留在流里」的 notice |
| 2026-12-01 | T14 完成：17 个确认类提示改 transient（只弹 toast），四道门绿（271 passed） |
| 2026-12-01 | 登记 T15：工具卡片去噪（原始参数、read 输出、折叠控件文案） |
| 2026-12-01 | T15 完成：卡片改为三段式、删原始参数、输出按工具分档；四道门绿（275 passed） |
| 2026-12-01 | 新增「后续专项」区：F01（卡片重开 diff）、F02（完整输出，待验证需求） |
| 2026-12-01 | 登记批次六 T16（自动批复）与 F03（MCP 纳入审批链路，`autoApprove.other` 生效前提） |
| 2026-12-01 | T16 完成：自动批复（写入/shell/其它开关，不设上限，走 Apply 同一路径）；四道门绿（285 passed） |
| 2026-12-01 | 登记 T17：多选扩展请求渲染成 checkbox（客户端形态升级，协议不变） |
| 2026-12-01 | T17 完成：多选降级识别 + checkbox 表单；四道门绿（297 passed，gzip 71.1KB） |
| 2026-12-01 | 登记 T18：窄侧边栏适配（360 / 280 两档 + 溢出规则） |
| 2026-12-01 | T18 完成：两档媒体查询 + 与宽度无关的防错位规则；待真机拖窄目测 |
| 2026-12-01 | 登记 T19：输入历史（↑↓ 浏览本会话已发送消息） |
| 2026-12-01 | T19 完成：↑↓ 历史浏览 + 草稿还原；四道门绿（300 passed） |
| 2026-12-01 | 登记 T20：市场页 README（英文正文 + 中文版 + 派生截图） |
| 2026-12-01 | T20 完成：README 英文重写 + 中文版 + 3 张原型派生截图；四道门绿，vsix 15 文件 202KB |
| 2026-12-01 | 登记 T21：0.0.2 pre-release 回归与版本准备 |
| 2026-12-01 | T21 完成：全套回归绿，0.0.2 已合入 main 并打 tag；pre-release 由 `publish.yml` 手动触发 |
| 2026-12-01 | 登记 T22：远程工作区正式支持（D9 修订） |
| 2026-12-01 | T22 完成：extensionKind + 远端导出分支 + 环境行 + 文档口径；304 passed，待远端实机手测 |
| 2026-12-01 | 登记 T23：取消 nightly 冒烟 |
| 2026-12-01 | T23 完成：nightly.yml 删除，文档口径同步，本地冒烟复跑通过 |
| 2026-12-01 | 登记 T24：冒烟进 `publish.yml`（发布前自动跑） |
| 2026-12-01 | T24 完成：publish.yml 加 run_smoke 与三步冒烟；待首次 Actions 运行验证 |
| 2026-12-01 | 登记 T25：危险 shell 命令改为审批 + 可编辑（不可逆命令需二次确认） |
| 2026-12-01 | T25 完成：三选项审批 + 编辑后运行 + 二次确认；307 passed |
| 2026-12-01 | 登记 T26：输入区上方的自动批复快捷开关 |
| 2026-12-01 | T26 完成：输入框上方三档快捷开关；309 passed，冒烟通过 |
| 2026-12-01 | 登记 T27：移除原型图截图、补反馈/issue 入口 |
| 2026-12-01 | T27 完成：README 无图、删生成脚本、补反馈入口 |
| 2026-12-01 | 回归一轮：309 passed、真实 pi 6/6、冒烟 activate 70ms；guard 体积因 T25 增长 22%，基线已更新 |
| 2026-12-01 | 登记 T28：工具卡片缩略预览 + 图片缩略图 |
| 2026-12-01 | T28 完成：read/edit/write 缩略 + 图片缩略图（按需读盘）；316 passed |
| 2026-12-01 | 登记 T29：排队快捷键可配（Alt / Cmd-Ctrl） |
| 2026-12-01 | T29 完成：queueModifier 设置 + 键位重写 + 提示行跟随；319 passed |
| 2026-12-01 | 登记 T30：working 指示（阶段 + 时长） |
| 2026-12-01 | T30 完成：working 行 + 状态行冷启动修复；324 passed |
| 2026-12-01 | 发布前回归发现并修复三处：① 自动批复误接管危险命令提案；② 编辑后的命令没复检；③ 崩溃后运行态（working 行/停止按钮）没回收 |
| 2026-12-01 | 登记 T31（三处修复）与 T32（0.0.3 发布） |
| 2026-12-01 | T31 / T32 完成：五轮回归全绿，0.0.3 合入 main 并打 tag |
| 2026-12-01 | 分支 `feature/editor-quick-fix`：登记 T33（编辑器 Add to / Fix with） |
| 2026-12-01 | T33 完成：Add（追加不发送）/ Fix（诊断存在时发送）；335 passed |
| 2026-12-01 | 登记 T34：发布产物洁净（冒烟的 VS Code 被打进 vsix） |
| 2026-12-01 | T34 完成：冒烟解压到 RUNNER_TEMP、发布走 --packagePath、check:package 加文件数上限 |
| 2026-12-01 | 0.0.3 未发布成功（流水线把 VS Code 打进包），按约定改为 0.0.4 重发，登记 T35 |
| 2026-12-01 | T35 完成：0.0.3 tag/branch 已删，0.0.4 就绪；按用户要求以 pre-release 发布（下一稳定版 0.0.5） |
| 2026-12-01 | 首次 pre-release 发布失败（vsix 缺 pre-release 标记），登记 T36 |
| 2026-12-01 | T36 完成：按输入分别打包 + 条目数断言；0.0.4 pre-release 已上架（市场 latest 0.0.4） |
| 2026-12-01 | 登记 T37：CI 在 main/release 上的 bench 与 windows 测试长期红 |
| 2026-12-01 | T37 完成：bench 时间地板 + Windows 路径/换行断言；CI main 全绿；0.0.4 pre-release 已上架 |
| 2026-12-01 | 登记 M04（远端实机验收）；M03 收敛为「干净环境安装验证」 |
| 2026-12-01 | F03 拆成 T38.1–T38.4（MCP/未知工具进审批链） |
| 2026-12-01 | T38.1–T38.4 完成：otherApproval 设置 + 审批分支 + 参数摘要 + 自动批复打通；全部用例绿 |
| 2026-12-01 | F01 拆成 T39.1–T39.4（审批后回看 diff） |
| 2026-12-01 | T39.1–T39.4 完成：卡片入口 + tool/open-diff + 只读面板 + 过期提示 |
| 2026-12-01 | 0.0.4 反馈：自动批复开关失效（消息被白名单丢弃）、重试条按钮竖排；登记 T40.1/T40.2 |
| 2026-12-01 | T40.1/T40.2 完成：白名单补齐 + 消息守卫用例；重试条按钮独立样式 |
| 2026-12-01 | T41 完成：队列条逐条列出全部排队消息 |
| 2026-12-01 | T42 完成：重试条消失时机收敛到 VM |
| 2026-12-01 | 收口前审查又发现：新建文件 diff 被误判成「已截断」，抽成 `diffFileFromProposal` 并补用例 |
| 2026-12-01 | 登记 T43：0.0.5 stable 收口 |
| 2026-12-01 | T43 完成：两轮回归全绿，0.0.5 合入 main 并打 tag；市场已可见 0.0.5（stable） |
| 2026-12-01 | 按用户要求自动执行：M03 自动化（T44）、第四轮审查（T45）、F02 评估（T46） |
| 2026-12-01 | M01/M04 暂缓验收（用户决定）；继续其他任务：登记 T47/T48 |
| 2026-12-01 | T47 完成：编辑器入口宿主路径 6 条用例；T48 完成：生产依赖 0 漏洞、i18n 清 16 个死 key、README 命令表对齐 |
| 2026-12-01 | 登记 F04：dev 依赖升级（vitest 5 / vite 7 / @types/node）——peer 冲突，需专项处理 |
| 2026-12-01 | 登记 T49：hotfix 演练（重试条 0s 文案 → 0.0.6） |
| 2026-12-01 | T49 完成：hotfix 演练走通，`v0.0.6` 已打 tag，CI 全绿（未发布到市场） |
| 2026-12-01 | 分支 `feature/icon-redesign`：登记 T50（像素 π 图标） |
| 2026-12-01 | T50 完成：图标改为像素 π（去桥拱、像素块网格 6×6 带瓷片渐变），PNG 重新派生 |
| 2026-12-01 | 登记 T51：消息裁剪提示改为一次性 toast |
| 2026-12-01 | T51 完成：裁剪提示走 flash，不再占流 |
| 2026-12-01 | 登记 T52：审查其余常驻通知，收敛到 toast / VS Code 通知 / Output |
| 2026-12-01 | T52 完成：流内不再有任何通知；重要项走系统通知 + Output |
| 2026-12-01 | 0.0.7 回归中发现 extensionUiNotices 文案仍写「写入会话流」，改名 notifyToast 并校正文案；登记 T53 |
| 2026-12-01 | 用户提出 loop / goal / subagents 三个需求（不装 pi 扩展）；写提案 `docs/proposals/loop-goal-subagents.md` |
| 2026-12-01 | T53 完成：三轮回归全绿，0.0.7 合入 main 并打 tag |
| 2026-12-02 | 登记 T54：`/goal` 与 subagents 需求分析；探针确认 `-e` 是零写入命令注入通道（`get_commands` 返回 `source:"extension"`，`~/.pi/agent` 零变化） |
| 2026-12-02 | 登记 T55–T57：`/pi-goal` P1（命令 shim + 宿主状态机 + 目标横幅），在 `feature/pi-goal` 开发；`-e` 加载不写 pi 安装/扩展/配置目录 |
| 2026-12-02 | 分支规则：`/pi-goal` 与 `/pi-agent` 各自独立 feature 分支，不合在 develop 上直接开发 |
| 2026-12-02 | 登记 T58（`/pi-agent` P2 计划项）：本轮不实现，先把 `/pi-goal` 打磨到位 |
| 2026-12-02 | 登记并完成 T59：`/pi-goal` 打磨（用户接管、崩溃暂停、步数恢复、结算串行、系统通知、集成用例） |
| 2026-12-02 | 读 opencode `packages/core/src/plugin/goal.ts`（commit 544ff79b）逐项对比，结论落 `docs/proposals/goal-vs-opencode.md`；登记 T60（竞态）/T61（reason+净化）/T62（续跑折叠） |
| 2026-12-02 | 完成 T87：审计 + mock MCP 真实探针确认卡片对内置/扩展/MCP 工具通用；修 structuredContent-only 空白与 MCP 摘要 |
| 2026-12-02 | 完成 T86：`pi_subagent` 工具卡片保留并展示执行过程/失败原因（details 随 tool_execution_end 回传） |
| 2026-12-02 | 完成 T85：Markdown 支持 GFM 表格（对齐、列数补齐、转义竖线、行内格式），补解析与渲染用例 |
| 2026-12-02 | 新增 R13：每次 commit 前用只读 subagent 做干净 review（engineering §4.1）；git-workflow 增加提交前门禁、推送、合并前再确认 |
| 2026-12-02 | 用项目只读 subagent 审查新代码（15 次工具调用，155s），修复其 P1/P2/P3：trace 下标重建、EPIPE、kill 时序、输出截断、自动批复接受值、文档漂移 |
| 2026-12-02 | 登记并完成 T77–T82：v0.0.10 审查的 P1/P2 六项（spool 清理、默认安全规则、select 超时、allowlist 排序、裁剪计数、transcript rev/resync） |
| 2026-12-02 | 登记并完成 T76：安装冒烟按 mtime 选最新 vsix（不再被 0.0.9 的字典序骗到） |
| 2026-12-02 | 登记并完成 T75：子代理设置改名 subagent*（agentEnabled/agentTimeoutMs/agentRoles 不再读取），版本 0.0.10 |
| 2026-12-02 | 登记并完成 T74：修复 timeout=0 被宿主钳成 5s；版本 0.0.9 |
| 2026-12-02 | 登记并完成 T73：子代理超时可设 0（不超时）；过程可开关；过程内工具卡片 + Markdown |
| 2026-12-02 | 登记并完成 T72：`/pi-agent` 改 `--mode rpc` 采集执行过程；卡片显示失败原因并可展开步骤 |
| 2026-12-02 | 登记并完成 T71：`feature/pi-agent` 版本号 0.0.7 → 0.0.8（package/lock/CHANGELOG） |
| 2026-12-02 | 登记并完成 T70：自动批复成功后不再打开 diff 面板（避免"已自动应用却还要点 Apply"）；未自动批复时记录 skip 原因 |
| 2026-12-02 | 完成 T69：主 agent `pi_subagent` 工具 + 角色（explore/review/test + `agentRoles` 覆盖、只读收窄），真实 pi 冒烟通过 |
| 2026-12-02 | 完成 T67/T68：`/pi-agent` v1（只读子进程、单飞、超时/取消、卡片 + 手动回注、实验开关默认关），`PI_BRIDGE_COMMANDS` 控制 shim 注册 |
| 2026-12-02 | 从 `feature/pi-goal` 切 `feature/pi-agent`：同分支用于 `/pi-goal` 测试修复与 `/pi-agent` 开发 |
| 2026-12-02 | 登记并完成 T66：安装/更新后写设置报「没有注册配置」改为可操作提示（重载窗口） |
| 2026-12-02 | 登记并完成 T65：危险 shell 选「运行」后卡片误显示「已拒绝」（Run/Run anyway 未映射为已批准） |
| 2026-12-02 | 登记并完成 T64：`/pi-goal` 收为实验性可选功能（`piBridge.goalEnabled` 默认关，关闭时不注入 shim、不执行、不评审） |
| 2026-12-02 | 用户选择「全对齐 opencode」：完成判定改独立评审进程、rounds 预算（50 兜底、resume 重置）、插话不暂停、CAS、stalls、reason、目标转义、续跑折叠；T60–T62 完成，登记 T63（跨窗口持久化） |
| 2026-12-03 | T95/T96/T97 完成：resume 工具补激活、长标题折叠、启动参数动态重建 |
| 2026-12-03 | T99 完成：消息裁剪顶部常驻折叠提示 |
| 2026-12-03 | 收紧 R13：最终暂存树重跑四道门+review；P0/P1/P2 当轮清零且复审重复命中按阻断；P3 可登记；`subagentEnabled=false` 不是豁免；补 T98 与证据要求 |
| 2026-12-03 | 新增 R14/T100：禁止用 bash 替代文件读写编辑，bash 只用于命令操作 |
| 2026-12-03 | T105：新增 pre-release/v<X.Y.Z> 预发布分支流程 |
| 2026-12-03 | T104：工具卡片默认折叠，运行中也不主动展开 |
| 2026-12-03 | T103：输入区状态简化为工作中/等待输入两态 |
| 2026-12-03 | T101：主会话补 `grep/find/ls` 工具与文件工具 guideline，降低 bash 读写倾向 |
| 2026-12-03 | T102：后台写盘提案保留到 guard 超时；shell 写文件保护路径覆盖 sed/cp/mv/perl/dd/truncate |
| 2026-12-04 | 提交前收尾：T112（冒烟/守卫硬化）、T113（跟进 upstream 弃用 chatParticipants，评估迁 agent plugin）、M09（真机验收项）；T109 证据改为 19 轮 |
| 2026-12-04 | 登记 T106–T111：VS Code 能力接入评估落盘 + Copilot Chat 集成（`@pi` 参与者、`#piProblems`/`#piSelection`/`#piSubagent` 只读工具）；按用户要求本批不改 `AGENTS.md`，待并入项记在 `docs/proposals/vscode-capabilities.md §5.6`；T111 修掉 `chatParticipants[].locations` 触发提案拒绝导致参与者未声明的问题，并把“贡献点被拒”加入冒烟断言 |
| 2026-12-04 | 登记并完成 T120–T127：C1（D30）静态评审的 4 个 P1/P2 + 4 个 P3——恢复会话后工具补注册与 `selectedTools`、只读 `vscode_*` 不进审批链（`readOnlyTools` 下发）、`isFileEditor` 四处共用（含「引用选区」）、开关关闭回包语义、摘要只计数不物化、`role` 去 enum、脏文件路径口径、`terminalToolEnabled` 文档收敛 |
| 2026-12-06 | 登记 M10：D30 C1 真机验收 5 条（恢复会话工具表、只读工具不弹审批、Output 焦点、untitled 路径、关开关回包） |
| 2026-12-06 | 登记 T128：0.0.17 预发布收口（feature → develop squash 合并、`pre-release/v0.0.17` 升版、CHANGELOG 定稿） |
| 2026-12-06 | 文档评审（第二轮）：1 P1 + 4 P2 + 8 P3 当轮修完——README 隐私口径（工作区现场默认外发可关）、CHANGELOG 补默认值与真实最坏耗时（~3.2s）、M10 范围收窄到已交付项、评审计数统一 4+4、`ui-and-state §4.4` 补 `vscode_*` 输出分档与 §4.4.1 顺序、`rpc-adapter §5.4.1` 补预算表（带常量名）、AGENTS D27 四个只读入口与真实 spawn 参数、proposal §5.6 改为已并入、roadmap 版本口径 |
| 2026-12-06 | 登记并完成 T131（D31）：视图标题栏新增动作（`navigation@4`）+ `piBridge.showSystemPrompt`，只读面板展示当前会话的系统提示词（先按“读会话 JSONL 最后一条 system”实现，**复审后改为 `get_messages` + replay**，见 T131 行）；原型补第七屏与标题栏新图标 |
| 2026-12-07 | 全量评审（功能缺口 + 5 分片静态 code review）结论落盘 `docs/review-0.0.17.md`；登记批次四十五 T133–T195（文档漂移 1、P1 代码 5、P2 22、P3 25、功能缺口 9、收口 1） |
| 2026-12-07 | T133 完成：todo 表格列数/过期状态/变更记录时间序、roadmap 口径与清单、AGENTS §3.1 进度指针、M10 口径 |
| 2026-12-07 | T134 完成：guard 危险 rm 语义化判定（`~`/`$HOME`/`..`/`cd / && rm -rf *` 归 `always`） |
| 2026-12-07 | T135 完成：安全/启动设置应用级 scope + 读取忽略 workspace 覆盖 + 启动数组形状窄化 |
| 2026-12-07 | T136 完成：session teardown 单飞与 doStart 旧进程/桥清理 |
| 2026-12-07 | T137 完成：webview 键盘事件补 IME 合成态早退（输入区 + 扩展交互层） |
| 2026-12-07 | T138 完成：diff/editor 面板消息绑定请求 id，宿主校验归属 |
| 2026-12-07 | T139 完成：guard 超限文件降级出提案（truncated）而非一律 block |
| 2026-12-07 | T140 完成：guard Apply all allowlist 按 sessionId 隔离 |
| 2026-12-07 | T141 完成：rpc client 写入背压期间不再产生 unhandledRejection |
| 2026-12-07 | T142 完成：工具归属判定安全侧 + 自身产物名构建期注入 |
| 2026-12-07 | T143 完成：goal resume 失败回滚 paused 且横幅入口检查 idle |
| 2026-12-07 | T144 完成：重放消息不再覆盖运行态（接管运行中会话） |
| 2026-12-07 | T145 完成：宿主桥调用本端超时回包并清理定时器 |
| 2026-12-07 | T146 完成：subagent SIGKILL 宽限定时器不再残留且判 exited |
| 2026-12-07 | T147 完成：自动批复白名单接受值 + 后台会话不自动批复 |
| 2026-12-07 | T148 完成：流式 contentIndex 校验与文本上限截断 |
| 2026-12-07 | T149 完成：提案读取按会话隔离且不再全局扫描 |
| 2026-12-07 | T150 完成：图片按 base64 实际字节与 MIME 白名单校验 |
| 2026-12-07 | T151 完成：会话标题剥离注入块且会话名只取 session_info |
| 2026-12-07 | T152 完成：spool 平铺提案参与清理且删除失败计入 kept |
| 2026-12-07 | T153 完成：transcript 合成 id 改用单调 idSeq 计数器 |
| 2026-12-07 | T154 完成：问卷多道单选题按题独立 radio name |
| 2026-12-07 | T155 完成：补全清 debounce/pending 与旧回包丢弃 |
| 2026-12-07 | T156 完成：Composer 只订阅用户历史键避免流式重渲染 |
| 2026-12-07 | T157 完成：markdown 内联分词改单遍扫描并设上限 |
| 2026-12-07 | T158 完成：store 丢弃迟到旧快照并校验空补丁 rev |
| 2026-12-07 | T159 完成：系统提示词面板分段名不再查原型链 |
| 2026-12-07 | T160 完成：editor 面板草稿回传与同请求不重写 html |
| 2026-12-07 | T161 完成：framing 按 UTF-8 字节限长且消费抛错不卡缓冲 |
| 2026-12-07 | T162 完成：supervisor stderr 按行限长并杀进程组 |
| 2026-12-07 | T163 完成：guard 按 realpath 拦符号链接越界 |
| 2026-12-07 | T164 完成：truncateText 按码点截断 |
| 2026-12-07 | T165 完成：goal 评审可中止且 dispose 后不再推进 |
| 2026-12-07 | T166 完成：dispose 经 teardown 先回 cancelled 再释放桥 |
| 2026-12-07 | T167 完成：subagent 缓冲超限保留后续完整帧 |
| 2026-12-07 | T168 完成（T143 引用 CAS 已覆盖）；T169 换会话刷新失败标 crashed；T170 修复 !! 排除标记丢失；T171 session-file 健壮性 |
| 2026-12-07 | 0.0.17 已作为 pre-release 发布，升版到 **0.0.18**：`develop` 同步 pre-release/v0.0.17 全部提交后切 `pre-release/v0.0.18`；package/lock/CHANGELOG/roadmap 同步，M11 改为发 0.0.18 |
| 2026-12-08 | 全量评审（5 分片只读 subagent，含 `/pi-goal` 端到端专项）结论落盘 `docs/review-0.0.18.md`；登记批次四十六 T196–T242（goal 专项 1 P1 + 7 P2 + 6 P3；其余 1 P1 + 12 P2 + 20 P3） |
| 2026-12-08 | T196 完成：goal 删除评审前预算短路、start 与 resume 同以 rounds=1 起算，最后一轮必评审（done 优先于超限） |
| 2026-12-08 | T197 完成：goal 评审后忙时不扣预算也不抢发续跑（`blocksIdleCommand`），`aborted` 按用户中止暂停 |
| 2026-12-08 | T198 完成：goal 评审期间插话丢弃陈旧结果（`turnSeq` 含 prompt 下发）且不再追加排队任务 |
| 2026-12-08 | T199 完成：换会话前（RPC 之前）暂停旧目标、静默清旧目标（不写新 key）后按新 sessionFile 恢复；持久化改用 `goalOwnerFile` 避免切会话竞态写错 key；同步修正 T198 陈旧判定的输入登记时机（`inputSeq + pendingInputs`、`internal` 标记） |
| 2026-12-08 | T200 完成：goal 证据摘要的工具输出改头+尾保留（保住测试结论/退出码）并带 isError/agentError |
| 2026-12-08 | T201 完成：目标 active 时抑制通用完成通知（`shouldNotifyComplete`，新增 `notify.ts` 与用例） |
| 2026-12-08 | T202 完成：host 接 `onGoalPaused` 系统通知、崩溃/续跑失败也触发；补通知接线用例 |
| 2026-12-08 | T203 完成：goal 持久化口径四处文档 + AGENTS §8 评审指针 + D26 持久化边界同步 |
| 2026-12-08 | T204 完成：goal 续跑提示词带 `Round: N/M`，折叠标签真实显示轮次（旧历史回退「目标 · 续跑」） |
| 2026-12-08 | T205 完成：goal 系统 reason 全部走 i18n、删除死 key、控制词先于去引号判定 |
| 2026-12-08 | T206 完成：`goalMaxRounds` 钳制到 1..500，文档注明仅 settings.json 配置 |
| 2026-12-08 | T207 完成：持久化目标形状校验、`goalEnabled` 关闭不恢复、删 `.goalExhausted` |
| 2026-12-08 | T208 完成：评审摘要预算按提示词总长上限自适应，避免 Windows argv 超限 |
| 2026-12-08 | T209 完成：`parseVerdict` 改平衡花括号候选解析（字符串感知） |
| 2026-12-08 | T210 完成：`vscode_terminal` 改用共享 shell 策略硬拒不可逆/危险命令（含 ~/..） |
| 2026-12-08 | T211 完成：`vscode_terminal` 支持并校验工作区内 `cwd`（越界/非法拒绝、变 cwd 重建终端） |
| 2026-12-08 | T212 完成：`vscode_lsp` 的 path 与 WorkspaceEdit entries 校验工作区包含性 |
| 2026-12-08 | T213 完成：guard 配置无效/缺 spoolDir 时回退内联快照而非静默默认值 |
| 2026-12-08 | T214 完成：VM `applyEvent` 的 chat/phase 变化均置 `stateChanged`（修 message_start 清重试条不刷新） |
| 2026-12-08 | T215 完成：子代理取消后仍由 finishSubagent 写终态卡片，不再永久卡运行中 |
| 2026-12-08 | T216 完成：`/pi-agent` 单飞在 resolvePiExecutable await 后复查，避免并发双进程 |
| 2026-12-08 | T217 完成：设置面板可写字段渲染并转义 hint |
| 2026-12-08 | T218 完成：store 对迟到/重复 rev 补丁一律丢弃，不再触发 resync |
| 2026-12-08 | T219 完成：Composer 输入历史过滤 `[[pi-goal]]` 脚手架消息 |
| 2026-12-08 | T220 完成：外部写入输入框时清掉旧补全范围与候选 |
| 2026-12-08 | T221 完成：store 版本化派生历史与 toolCallIds，Composer/Transcript 不再每 patch 全量扫描 |
| 2026-12-08 | T222 完成：webview 宿主消息按 kind 深度校验（节点/op/pill/state 关键字段） |
| 2026-12-08 | T223 完成：能力表/工具表/角色表改自有属性查找，过滤 `__proto__` 保留字键 |
| 2026-12-08 | T224 完成：transcript 工具节点 ts 使用自增后的序号 |
| 2026-12-08 | T225 完成：notice id 改单调计数避免封顶后碰撞 |
| 2026-12-08 | T226 完成：补齐/移正 R7 函数级注释并删除重复注释 |
| 2026-12-08 | T227 完成：RPC client dispose 清理、payload 不覆盖 id/type、getMessages 抛 ProtocolError |
| 2026-12-08 | T228 完成：supervisor.stop 在 pi 已退出时仍清理剩余进程组 |
| 2026-12-08 | T229 完成：guard 并发 allowlist 共享 Set；受保护路径按真实路径二次匹配 |
| 2026-12-08 | T230 完成：让位外部 ask_questions 时仍注入文件工具纪律 |
| 2026-12-08 | T231 完成：终端等待定时器完成即清，超时后后台 reader 吞错 |
| 2026-12-08 | T232/T233/T234/T235/T236 完成：export stat 失败中止、重启提示清单补全、历史面板会话守卫、设置面板 postMessage 吞拒绝、空态状态栏/badge 同步 |
| 2026-12-08 | T237 完成：`@pi` 引用路径统一 `displayDocumentPath`，`[external]` 不加 `@` |
| 2026-12-08 | T238 完成：缩略图边界按段判断并校验 realpath，放行 `..foo.png` |
| 2026-12-08 | T240 完成：`session-tree` 改显式栈迭代与父指针回溯，合法长链不截断且不爆栈 |
| 2026-12-08 | T241 完成：会话回到前台时撤销后台提案 120s 兜底定时器 |
| 2026-12-08 | T242 部分完成（T244）：GoalBar title、copy 卸载后异步保护、addImages 批次不作废 |
| 2026-12-08 | T243 完成（决策 A）：不新增删除入口，会话文件不存在时顺手清理残留 goal 键 |
| 2026-12-08 | T244 完成：错误页 i18n/lang、Toasts +N/键盘关闭、抽屉键盘高度落盘、`/` 空结果不弹层、对话框 a11y |
| 2026-12-08 | 登记 T245：0.0.19 正式版发布收口（用户选择正式版） |
| 2026-12-08 | T245 完成：0.0.19 正式版回归全绿（873 passed / bench / vsix 20 文件 282.26KB / check:package / smoke 61ms）；版本/CHANGELOG/roadmap/M11 同步，合并 develop → main 并打 `v0.0.19` tag 与 `release/v0.0.19`，推送；Marketplace 发布待 Actions 手动运行 `publish.yml` |
| 2026-12-08 | T246 完成：`publish.yml` 正式版支持 `release/v<version>` 触发（tag 需存在、为 HEAD 祖先且已合入 main） |
| 2026-12-08 | T228/T230 收尾补记 TODO 证据（代码已在之前提交交付并过 review） |
| 2026-12-08 | 登记 T247（历史列表不显示）与 T248（对话新消息不显示）：均为偶发显示链路缺陷，待修复 |
| 2026-12-08 | T247/T248 完成：会话列表按 cwd 先过滤再截断 + sessionRoot 尊重 agentDir + 启动失败回写可见 VM/预取历史；webview 放行无 ts 的 divider/error 节点；四道门绿（877 passed / build 体积达标） |
| 2026-12-08 | T247/T248 复审 P2/P3 修复：cwd 词法+realpath 双归一化（符号链接）；sessionRoot 读 pi `settings.json:sessionDir` 并统一 `openSettingsTarget`/`userPath`；`createSession` 返回 boolean，失败不弹已切换；启动异常与 start reject 回收统一收口；`readConfig` 统一展开路径（扫描与传参同源）；同步 nls/doc；P3 登记 T249 |
| 2026-12-08 | T250 完成（复审多轮：1 P1 + 4 P2 + 6 P3 全修）：稀疏 blocks 稠密化/容洞；bridge 全字段校验+逐 op 过滤；相对路径同源；活跃 VM 不被失败污染；cwd 严格过滤；startup-failed 引导；测试与文档同步；四道门绿（896 passed / 12 skipped；build 体积达标） |
| 2026-12-23 | 登记 T251：0.0.20 正式版发版收口（含 T247/T248/T250 修复）；M11 改为 Actions 发 `0.0.20` |
| 2026-12-23 | T251 完成：0.0.20 正式版回归全绿（896 passed / bench / vsix 20 文件 287.01KB / check:package / smoke 67ms）；版本/CHANGELOG/roadmap/M11 同步，feature 分支 squash 合并 develop，develop → main 并打 `v0.0.20` tag 与 `release/v0.0.20`，推送；Marketplace 发布待 Actions 选 `release/v0.0.20` 跑 `publish.yml` |
| 2026-12-29 | 登记 T252：扩展 UI 优化分支 `feature/extension-ui-polish`（长标题折叠/排版 + 交互卡片有界滚动，D32） |
| 2026-12-29 | T252 完成：扩展 UI 长标题折叠/排版与卡片有界滚动（D32）；契约/原型/用例同步；四道门全绿（902 passed / 12 skipped；webview gzip 88.0KB）；review 多轮 P1/P2/P3 全修 |
| 2026-12-29 | 登记 T253：0.0.21 正式版发版收口（含 T252 扩展 UI 优化）；M11 改为 Actions 发 `0.0.21` |
| 2026-12-29 | T253 完成：0.0.21 正式版回归全绿（902 passed / bench / vsix 19 文件 265.5KB / check:package 17 文件 / smoke 78ms）；`.vscodeignore` 修正根目录 PNG 通配并剔除 icon-256；修复 record-fixture 路径段级脱敏、publish.yml 源码差异断言/文件数上限口径、check-package 图标白名单；版本/CHANGELOG/roadmap/M11 同步，feature 分支 squash 合并 develop，develop → main 并打 `v0.0.21` tag 与 `release/v0.0.21`，推送；review round1–round11 全修（无 P0/P1/P2）、round12 No findings；Marketplace 发布待 Actions 选 `release/v0.0.21`/`main`/`v0.0.21` 跑 `publish.yml` |
| 2026-12-29 | 登记 T254（清理遗留 pre-release/v0.0.16–v0.0.18 分支，本地+origin）；0.0.21 发版后文档回写：roadmap L7 未勾口径加 M12、L199 待清理分支链 T254、L237 vsix 265.5KB（T253）；todo §2 M5 剩余改为 M02/M10/M12/M11 + 外部 M03，M2/M4 补人工项 M09/M04 |
| 2026-12-29 | 0.0.21 文档回写补记：todo M2/M4 指向 §1.40 需人工完成表、§2 M5 补 T254 与 T110/T112/T113/T129/T105 未收口；roadmap M5 验收清单补 D30 C1 真机验收未勾项（指向 M10，含 otherApproval 与 spool 口径） |
| 2026-12-29 | M11 发布执行：0.0.21 正式版经 GitHub Actions `publish.yml` 成功（run 52459240293，`release/v0.0.21`，`pre_release=false`，`run_smoke=true`）；市场页 stable 标记与图标/README 待人工核对 |
| 2026-12-29 | T254 完成：清理 3 条 `pre-release/v0.0.16–v0.0.18` 与全部已合并 `feature/*` 分支（本地 10 / origin 14，含 4 条仅远端）；保留 `main`/`develop` 与长期 `release/v0.0.*` |
| 2026-12-29 | 登记 T255：删除自研 toast，改用 VS Code 原生通知（扩展 `notify`）与消息流系统提示（`addNotice/flash`），删除 `extensionUiNotices` 设置（D33） |
| 2026-12-29 | T255 完成：删除 `Toasts`/toast CSS/i18n 与 `extensionUiNotices`；`notify` 只走 VS Code 原生通知（10s 去重）；`addNotice/flash` 与对话框超时/取消改为消息流系统提示；契约/原型/测试同步；四道门全绿（900 passed / 12 skipped；webview gzip 87.5KB）；真机手测待用户验收 |
| 2026-12-29 | 登记 T256：0.0.22 正式版发版收口（含 T255 删除自研 toast）；M11 改为 Actions 发 `0.0.22` |
| 2026-12-29 | T256 完成：0.0.22 回归/bench/package（19 文件 265KB）/check:package/smoke 69ms 全绿；tag `v0.0.22`（对象 3eed3e19→提交 6cb2031）与 `release/v0.0.22` 同提交推送；Actions run 52525446930 发布成功，市场页核对待人工（M11） |
| 2026-12-29 | 登记 T257：系统提示按消息时间线插入 + info/warn 8s 过期、error 常驻；VS Code 原生 info/warn 通知改状态栏自动消失、error 常驻（D33 修订） |
| 2026-12-29 | T257 完成：Notice 全局唯一 id、相对 TTL 与创建锚点 + Transcript 按锚点插入时间线；宿主原生通知 info/warn 状态栏 6s、error 常驻；契约/原型/测试同步；四道门全绿（912 passed / 12 skipped；webview gzip 88.3KB）；真机手测见 M13 |
| 2026-12-30 | 登记 T258：0.0.23 正式版发版收口（含 T257 系统提示/原生通知修复）；M11 改为 Actions 发 `0.0.23` |
| 2026-12-30 | T258 完成：0.0.23 回归/bench/package（19 文件 266.27KB）/check:package/smoke 55ms 全绿；tag `v0.0.23`（对象 2d473ea5→提交 0054d14）与 `release/v0.0.23` 同提交推送；Actions run 52635936049 发布成功，市场页核对待人工（M11）；review：发版准备 No findings、回写 P3 已修 |
