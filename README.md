# Pi Bridge

<img src="assets/icon-256.png" width="76" height="76" alt="Pi Bridge">

在 VS Code 侧边栏里使用 [`pi`](https://github.com/earendil-works/pi) coding agent 的扩展。

> 一句话：**把终端里那个能读代码、能改文件、能跑命令的 pi，搬进你的编辑器，并且不隐瞒它在做什么。**

---

## 愿景

`pi` 是一个强力的本地 coding agent，但它只活在终端里。终端适合敲命令，不适合**看着它改你的代码**：diff 是滚动的文本，工具调用混在日志里，改错了只能 `git checkout`。

Pi Bridge 想做的是三件事：

1. **看得见。** 每一次读文件、跑命令、改代码，都变成编辑器里可读的卡片；改代码之前先给你看真实基线的 diff。
2. **可中断。** 它跑得再快，你也随时能停、能插入引导（steer）、能排队后续指令（follow-up）。
3. **不撒谎。** 能力边界就是 pi 的 RPC 协议边界。协议做不到的事，我们不做，也不假装做——不模拟 pi 的终端界面，不伪造它没有的状态。

我们刻意不做"又一个 AI 聊天窗口"。这个扩展的价值在于**把 agent 的执行过程变成可审计的界面**：谁在读什么、谁在改哪一行、花了多少钱、上下文还剩多少。

---

## 能做什么

### 对话与执行

- 侧边栏单一对话流，文本、思考、代码块逐字流式渲染
- 工具调用内联成卡片：`read` / `edit` / `write` / `bash` / `grep` / `find` / `ls` / MCP 工具，未知工具有兜底卡片
- 中止、清空队列、跑中插入引导（`steer`）、追加后续指令（`follow_up`）
- 直通 shell（输入框 `!` 前缀），输出进入模型上下文

### 上下文注入

- `@` 引用文件 / 目录（内容交给 pi 展开，不重复实现它的解析规则）
- `/` 斜杠命令：`get_commands` 返回的 prompt 模板、skill、扩展命令全部透传
- **编辑器选区引用**：选中一段代码，一键变成带 `path=` / `lines=` 的代码块
- **截图粘贴**：`⌘/Ctrl+V` 直接把剪贴板图片作为附件发给模型

### 写入审批与撤销

- 默认"先审后写"：`edit` / `write` 在用户点 **Apply** 之前不会落盘
- 编辑器区并排 diff：真实基线、多文件切换、行内讨论（回复会作为驳回原因传给模型）
- 破坏性命令（`rm -rf /`、`git reset --hard`、写 `.env` / `.ssh`）硬拦截
- 撤销走 git（`git restore`），非 git 仓库会明确告诉你不能撤销

### 会话

- 历史列表、分支树（`get_tree`）、从任意用户消息 fork、clone、重命名
- 上下文压缩（手动 + 自动）可视化，`150k → 32k` 直接标在流里
- 导出为 HTML 或 JSONL

### 扩展交互（pi 扩展的 UI 通道）

- pi 扩展发起的 9 种交互全部支持：`select` `confirm` `input` `editor` + `notify` `setStatus` `setWidget` `setTitle` `set_editor_text`
- **不是全都弹窗**：短交互用内联卡，长列表用可拖拽抽屉，多行编辑进编辑器面板
- 队列串行、超时可见、侧边栏隐藏也不丢请求

### 可观测

- 输入区动作行：模型与 thinking 等级（唯一出现位置）
- 头部与状态行：上下文占用、费用、运行/压缩/重试状态
- 状态行与状态抽屉：token 明细、成本、工具调用统计、进程状态、能力探测结果
- 25 项可观测状态各归其位，同一数字只有一个权威来源（[`docs/status-surfaces.md`](./docs/status-surfaces.md)）

### 配置与外观

- 设置面板覆盖 pi 的 RPC 相关全部设置，并标注每项如何生效（运行时 / 客户端 / 需重启 / 只改配置文件）
- 中英双语，完全跟随 VS Code 主题（亮/暗）

---

## 不做什么

| 不做 | 原因 |
| --- | --- |
| 复刻 pi 的终端内置命令（`/login`、`/mcp`、`/share`、`/settings`） | 这些命令由 pi 的 TUI 处理，RPC 通道里拿不到 |
| 浏览器自动化 / playground | pi 没有这个工具 |
| provider / API Key 管理界面 | 认证交给 pi（`pi auth`），我们不碰凭据 |
| 快照式时间线回滚 | v1 只做 git 撤销 |
| 远程开发（SSH / devcontainer / Codespaces）、多根工作区 | v1 只支持本地单根工作区 |

---

## 界面预览

| 界面 | 深色 | 浅色 |
| --- | --- | --- |
| 主聊天面板 | [chat-main.dark.svg](./docs/prototypes/chat-main.dark.svg) | [chat-main.light.svg](./docs/prototypes/chat-main.light.svg) |
| 扩展交互层 | [extension-ui.dark.svg](./docs/prototypes/extension-ui.dark.svg) | [extension-ui.light.svg](./docs/prototypes/extension-ui.light.svg) |
| Diff 审批视图 | [diff-review.dark.svg](./docs/prototypes/diff-review.dark.svg) | [diff-review.light.svg](./docs/prototypes/diff-review.light.svg) |
| 历史与会话树 | [history-fork.dark.svg](./docs/prototypes/history-fork.dark.svg) | [history-fork.light.svg](./docs/prototypes/history-fork.light.svg) |
| 设置面板 | [settings.dark.svg](./docs/prototypes/settings.dark.svg) | [settings.light.svg](./docs/prototypes/settings.light.svg) |

原型是**位置契约**，不是像素复刻目标：它约束"哪个组件在哪个区域、谁在谁左边、占多宽、什么层级"。细节见 [`docs/prototypes/README.md`](./docs/prototypes/README.md)。

---

## 技术栈

TypeScript · React · Vite（webview）· esbuild（extension host）· Zustand · Vitest · `@vscode-elements/elements`（仅基础控件）· SVG 生成式原型（Python 脚本）· 严格 JSONL 子进程协议（`pi --mode rpc`）。

架构、组件化设计与扩展点见 [`docs/architecture.md`](./docs/architecture.md)；技术选型的取舍见 [`docs/ui-and-state.md §0`](./docs/ui-and-state.md)。

---

## 安装

Marketplace（当前为 **pre-release**）：

1. VS Code → 扩展 → 搜索 **Pi Bridge**
2. 在版本下拉里选择 **Install Pre-Release Version**
3. 或者命令行：

```bash
code --install-extension khChen.pi-bridge --pre-release
```

安装前先确认 `pi` 已安装并完成认证（`pi auth login`）；扩展不打包 pi，也不会托管模型凭据。

## 本地开发

### 前置

| 需要 | 说明 |
| --- | --- |
| Node.js ≥ 20 | 与 VS Code 扩展宿主一致 |
| `pi` ≥ 1.7.0 | `pi --version` 能跑通；扩展不打包 pi，用的是你机器上的那份 |
| VS Code ≥ 1.9x | 用于 F5 调试 |
| （可选）`vsce` | 只在打包/发布时需要 |

如果还没装 pi，先按 pi 官方文档安装并完成一次模型认证（`pi auth login`），否则扩展启动后只能看到引导页。

### 跑起来

```bash
git clone <仓库地址> pi-bridge-code
cd pi-bridge-code
npm install
npm run build          # extension + webview + pi-guard 三份产物
```

然后用 VS Code 打开这个目录，任选一种方式启动"扩展开发宿主"：

```bash
npm run dev:host        # 推荐：独立 profile（在仓库外）、只加载本扩展，不经过 VS Code 调试器
```

或在"运行和调试"里选 **Run Pi Bridge（无调试器，推荐）**。F5 的 extensionHost 调试启动在本机这份 VS Code 上会让扩展宿主在 ~1.3s 时退出（exit code 6，与本扩展无关），所以默认配置改成了 `noDebug` + `--disable-extensions`。需要同时加载你自己的扩展时，选第三项配置。

F5 的两个 `extensionHost` 配置都带 `--disable-extensions`：本机验证过，加载全部用户扩展时（Copilot Chat 等）扩展宿主会被拖到被系统/VS Code 终止（`main.log` 里是 `killed`/SIGTERM）。需要和全部扩展共存时，先跑 `npm run dev:host` 再把扩展装回去并二分排查。

**断点调试（推荐）**：在"运行和调试"里选 **Attach to Dev Host (9229)** 按 F5 即可。这一条配置的 preLaunchTask 会自动：

1. `build:debug`（带 sourcemap 构建）
2. 起一个隔离的开发宿主，并开启 9229 inspector（默认非暂停式）
3. inspector 可连接后退出任务，attach 直接接上，后续断点命中 `src/`

需要在**激活阶段**就停下来（例如调 `activate()` 里的代码）时，手动启动并加 `--break`：

```bash
npm run build:debug
npm run dev:host -- --inspect --break   # 扩展宿主停在启动处
```

然后同样选 **Attach to Dev Host (9229)** 按 F5，attach 后自动继续。

改完代码后在开发宿主里 `Developer: Reload Window`，再按一次该配置的 F5 会**复用**现有的 inspector，不会重复开窗口。

诊断日志默认关闭，只在调试时启用：扩展侧由 `ExtensionMode.Development`（或 `PI_BRIDGE_DIAGNOSTICS=1`）触发，启动器日志与 VS Code trace 需要 `npm run dev:host -- --trace`（或 launch.json 的「隔离 + 详细日志」配置）。

然后：

1. 在新窗口里打开任意一个**工作区文件夹**（扩展作用于单根工作区）
2. 左侧活动栏点击 Pi Bridge 图标
3. 首次打开会做握手：探测 pi 可执行文件 → 拉取模型列表 → 读取会话状态
4. 在输入框里发一句话，看文本流式出现、工具卡片出现

### 常用脚本

| 命令 | 作用 |
| --- | --- |
| `npm run watch` | 开发模式（esbuild watch + Vite build watch，不走 dev server，避免 CSP 冲突） |
| `npm run typecheck` | 四份 tsconfig 全量类型检查（含测试） |
| `npm run lint` | ESLint（含分层依赖规则） |
| `npm run test` / `test:watch` | Vitest 单测（含 webview 渲染与激活路径） |
| `npm run smoke:vscode` | 用本机 VS Code 跑真实冒烟：视图容器、6 条命令、`activate()`（会短暂打开一个临时 profile 窗口） |
| `npm run build` | 生产构建（extension / webview / pi-guard） |
| `npm run package` | 打包 `.vsix`（需要 `@vscode/vsce`） |
| `npm run check:package` | 校验 vsix 文件白名单（不含截图/源码/测试） |
| `npm run bench` | 协议/归约/diff/体积基准 |
| `npm run bench:render` | 2000 条长列表渲染/补丁基准（手动） |
| `npm run smoke:vscode` | 真实 VS Code 冒烟（扩展注册/命令/activate） |

资源生成（产物都是生成物，别手改）：

```bash
python3 docs/prototypes/generate.py   # 5 个界面 × 明暗两套 SVG 原型
sh scripts/render-icons.sh            # 从 assets/icon.svg 派生 PNG 图标
```

### 调试小技巧

- **看协议流量**：OutputChannel `Pi Bridge (pi)` 里是 pi 的 stderr，`Pi Bridge` 里是扩展的诊断日志（含 spawn 参数与未识别事件）。
- **不启动真 pi 也能测**：`test/fixtures/rpc/*.jsonl` 是录制好的事件流（`npm run record:fixture -- "<prompt>"` 重新录制），回放后断言 VM；需要真实链路时跑 `PI_BRIDGE_LIVE=1 npx vitest run test/live-session.test.ts`。
- **手测扩展交互**：把 `piBridge.extraArgs` 设为 `["-e", "<仓库>/test/fixtures/pi-extensions/ui-probe.ts"]` 并重启 pi，然后发 `/ui-probe all`，逐项触发 9 种 `extension_ui_request`（清单见该目录 README）。
- **审批链路**：`piBridge.editApproval` 切到 `auto` 可以跳过审批，专注调试其他部分。
- **性能**：`npm run bench` 从 M3 起提供流式与滚动基准；现在只用 `npm run check:size` 卡体积预算，数字对照 [`docs/performance.md`](./docs/performance.md)。

### 贡献流程

1. 先读 [`AGENTS.md`](./AGENTS.md)（索引层，5 分钟）与你要改的那 1–2 篇 `docs/`。
2. **需求先过契约**：改需求先在 `AGENTS.md` 落字；涉及 UI 的同时改原型。
3. 从 `develop` 切 `feature/<短名>`，提交信息用中文（`feat(rpc): ……`）。
4. 一个功能或一次大改完成就 commit；不需要每次 commit 都合并。
5. 功能完成后 squash 进 `develop`；`develop` 验证 + 评审后再合 `main` 并发版。

分支模型、发布与上架流程见 [`docs/git-workflow.md`](./docs/git-workflow.md)。

---

## 文档地图

| 想了解 | 看 |
| --- | --- |
| 协作红线、决策索引、目录与命令 | [`AGENTS.md`](./AGENTS.md) |
| 进程模型、数据流、审批机制、组件化扩展点 | [`docs/architecture.md`](./docs/architecture.md) |
| RPC 命令/事件覆盖、交互层协议、协议铁律 | [`docs/rpc-adapter.md`](./docs/rpc-adapter.md) |
| UI 库选型、组件树、状态模型、交互细则 | [`docs/ui-and-state.md`](./docs/ui-and-state.md) |
| 25 项状态 → 呈现位置 | [`docs/status-surfaces.md`](./docs/status-surfaces.md) |
| 性能与资源预算 | [`docs/performance.md`](./docs/performance.md) |
| 设置项四层映射 | [`docs/settings-mapping.md`](./docs/settings-mapping.md) |
| 注释/测试/构建/安全/常见坑 | [`docs/engineering.md`](./docs/engineering.md) |
| 分支、中文提交、合并时机、发版、上架 | [`docs/git-workflow.md`](./docs/git-workflow.md) |
| 里程碑与验收标准 | [`docs/roadmap.md`](./docs/roadmap.md) |
| 图标规范与派生 | [`assets/README.md`](./assets/README.md) |
| 原型与图例 | [`docs/prototypes/README.md`](./docs/prototypes/README.md) |

---

## 常见问题

**打开侧边栏只看到引导页？**
说明没找到 `pi`。在设置里填 `piBridge.executablePath`，或把 `pi` 放进 `PATH`。

**模型下拉是空的？**
pi 还没认证，或者 auth 过期。终端跑一次 `pi auth login`。

**为什么没有 `/login`、`/mcp` 这些命令？**
它们由 pi 的终端界面处理，不走 RPC 通道，通过 `get_commands` 也拿不到。这是协议边界，不是漏做。

**点"撤销"没反应？**
撤销基于 git（`git restore`）。当前工作区不是 git 仓库时会禁用并给出说明。

**扩展在市场里叫什么？**
`Pi Bridge`（`displayName`，任何语言下都不翻译）。当前发布 publisher 为 `khChen`，扩展 ID 为 `khChen.pi-bridge`；仓库目录名 `pi-bridge-code` 只是代码仓库，不是扩展名。

**支持远程开发或多根工作区吗？**
v1 不支持。远程开发会让"pi 在哪台机器上跑、文件改在哪"变得含糊，我们不想用半成品体验换功能表上的一个勾。

**把我的代码发到哪里？**
发给你自己配置的模型提供商（由 pi 决定）。扩展本身不发送任何遥测，不代理、不存储你的 API Key。

---

## 许可证

[MIT](./LICENSE)。与 [pi](https://github.com/earendil-works/pi) 项目一致。

本扩展**只依赖 pi 的 RPC 协议**，不包含 pi 的任何代码，也不把它作为运行时依赖——所以 pi 升级不需要等我们发版。

## 致谢

交互与产品形态参考了 [Cline](https://github.com/cline/cline) 与 GitHub Copilot Chat；没有它们验证过的交互模式，这个扩展的很多设计会走更多弯路。协议与 agent 能力来自 pi 项目。
