# Pi Bridge

[![Marketplace](https://vsmarketplacebadges.dev/version-short/khChen.pi-bridge.svg?label=marketplace)](https://marketplace.visualstudio.com/items?itemName=khChen.pi-bridge)
[![Installs](https://vsmarketplacebadges.dev/installs-short/khChen.pi-bridge.svg)](https://marketplace.visualstudio.com/items?itemName=khChen.pi-bridge)
[![License](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

**在 VS Code 侧边栏里使用 [`pi`](https://github.com/earendil-works/pi) coding agent，并且看得见它在做什么。**

本地与远程工作区都支持（SSH、devcontainer、Codespaces）：扩展跑在 workspace 侧，`pi` 操作的就是代码真正所在的那台机器。

每一次工具调用都变成可审计的卡片；每一次写文件，落盘之前先给你看真实基线的 diff。它跑得再快，你也能随时停、能插入引导、能排队下一条指令。


English README → [README.md](./README.md).

---

## 为什么还要一个 AI 面板？

`pi` 是一个很能打的本地 coding agent，但它只活在终端里。终端适合敲命令，不适合**看着 agent 改你的代码**：diff 是滚动的文本，工具调用混在日志里，改错了只能 `git checkout`。

Pi Bridge 想做三件事：

1. **看得见。** 读文件、跑命令、改代码，每一件事都变成可读的卡片；写入前展示的是磁盘上的真实基线，而不是模型自己的说法。
2. **可中断。** 随时停止、插入引导（`steer`）、排队后续指令（`follow-up`），不必等模型想完。
3. **不撒谎。** 能力上限严格等于 pi 的 RPC 协议：不复刻 pi 的终端界面，不编造 pi 报不出来的状态。

这不是"又一个 AI 聊天窗口"，价值在于**把 agent 的执行过程变成可审计的界面**：谁读了什么、在改哪一行、花了多少钱、上下文还剩多少。

---

## 功能

### 可审计的工具调用

- `read` / `edit` / `write` / `bash` / `grep` / `find` / `ls` / MCP 工具都有内联卡片，未知工具有兜底卡片
- 卡片只留关键信息：目标、状态、耗时，以及**输出本身就是结果**的工具（shell、搜索）的输出；不再把原始参数 JSON 倒进面板
- 流式输出、折叠/展开、截断标记；失败时错误文本用错误色标出
- 单条消息与整个会话的 token、费用、耗时

### 先审后写，或者自动批复

- **默认先审后写**：`edit` / `write` 会被 pi 进程里的 guard 扩展拦住，你不点 **Apply** 就一个字节都不会落盘；diff 由磁盘基线计算，不是模型的自述
- **并排 diff 面板**（编辑器区）：文件 rail、hunk 折叠、并排/统一视图切换、行内评论会作为驳回原因回给模型
- **自动批复**（参考 Cline）：写入 / shell / 其它工具三个独立开关。guard 照常生成提案，扩展替你点 Apply——所以 diff、审计与 `git` 撤销全都保留
- **危险 shell 命令不再直接拒绝**：卡片显示命令与命中规则，给你三个选择——运行、编辑后运行、拒绝；不可逆命令要再确认一次。越界写入与 `.git/`、`.env*`、`*.pem`、`.ssh/` 仍然直接拦
- **用 git 撤销**：已应用的文件用 `git restore`（新建文件用 `git clean`）；非 git 仓库会明确告诉你为什么不能撤销

### 中断、引导、排队

- 随时停止；队列里的文本会回到输入框
- 运行中按 Enter 走 `steer`（插入引导），`Alt+Enter` 排队 `follow-up`
- 队列条显示待发的引导与后续指令，可逐条清空

### 诚实的上下文注入

- `@` 文件引用——只发路径，内容由 pi 用它自己的规则展开
- `/` 斜杠命令——透传 pi 的 `get_commands`（prompt 模板、skill、扩展命令），加上侧边栏自己处理的宿主命令（`/model`、`/compact`、`/new`、`/fork`、`/settings` 等）
- **编辑器选区引用**——变成带 `path=` / `lines=` 的围栏代码块
- **系统提示词查看器**——标题栏 `$(file-text)` 动作打开一个只读面板：把当前上下文的 system 消息按 pi 的语义 replay（后来的消息按名改分段），按分段展示并标明 replay 条数；不写盘、不注入对话
- **现场 VS Code 上下文**——`vscode_diagnostics`（语言服务器诊断，不跑构建）与 `vscode_editor`（焦点文件、选区、可见编辑器），外加每轮一小段诊断/焦点/未保存摘要；用 `piBridge.vscodeToolsEnabled` 关掉
- **截图粘贴**：`⌘/Ctrl+V` 直接把剪贴板图片作为附件
- **shell 直通**：`!` 前缀直接执行命令，输出进入模型上下文（`!!` 不进上下文）
- **输入历史**：`↑` 调出上一条消息，`↓` 往回翻，`Esc` 还原草稿

### 会话与分叉

- 空态显示当前目录的最近会话；历史面板里有完整列表
- 可视 fork 树（`get_tree`）、从任意用户消息 fork、clone、重命名
- 上下文压缩在流里可见（`150k → 32k`），手动或自动
- 导出 HTML / JSONL
- 多会话各跑一个 pi 进程，按 LRU 回收，切换会话不串台

### 扩展交互通道，全量实现

pi 扩展通过 `ctx.ui` 与用户交互。Pi Bridge 实现了**全部九种方法**（`select`、`confirm`、`input`、`editor`、`notify`、`setStatus`、`setWidget`、`setTitle`、`set_editor_text`），并按信息量选择形态：

- 短交互 → 消息流里的内联卡
- 长选项列表 → 可拖拽抽屉（30–80% 高度，键盘可用）
- 多行编辑 → 编辑器区面板（关闭面板不会取消请求）
- **多选题渲染成 checkbox**，不用手打 `1,3`——扩展拿到的仍是完全相同的答案字符串

请求按 FIFO 串行，侧边栏隐藏时不丢包，超时会明说而不是静默消失。

### 在 Copilot Chat 里用 pi

装了 GitHub Copilot Chat 的话，Pi Bridge 还会注册一个 `@pi` 参与者与三个只读工具，不切面板也能用同一个 agent：

- `@pi <问题>`：跑一次只读 `pi` 进程，把回答流式写进 Chat
- `#piProblems`：直接读编辑器已知的诊断（不用跑构建）
- `#piSelection`：读你正在看的代码——选区，或光标所在行
- `#piSubagent`：把只读探索委派给 `pi`（需开启 `piBridge.subagentEnabled`）

**先看工具**：`#piProblems` / `#piSelection` / `#piSubagent` 是普通 extension tools，默认的 Copilot harness 也能用；`#` 列表里没看到就在 Tools 选择器里勾上（命令名以你的 VS Code 版本为准）。

`@pi` 另外需要把 Chat 的 **Session Target 切成 `Local`**：会把新会话默认路由到 Copilot harness 的版本（1.149 实测）**不支持** `contributes.chatParticipants`——参与者在上游已弃用，Local harness 计划 2027-02 移除；更早没有这个选择器的版本里 `@pi` 直接在 Chat 视图可用。

Chat 入口**故意只读**：Copilot Chat 里没有审批位置，所以写盘、diff 与 `git` 撤销都留在侧边栏。回答末尾有一个 **在 Pi Bridge 中继续** 按钮，把同一句话放进输入框。

只读不等于本地：这些工具与参与者的返回会进入 Copilot 的对话上下文，等于把文件内容交给你的 Copilot 模型服务商。敏感仓库请改用侧边栏。

### 可观测与设置

- 模型与 thinking 等级在输入区动作行——唯一出现位置
- 上下文占用、费用、运行态、重试态集中在一条状态行；明细在按需展开的抽屉里
- 设置面板覆盖与 RPC 相关的 pi 设置，并标注每项如何生效：运行时立即 / 客户端立即 / 需重启 / 只读并跳转 `settings.json`
- 中英双语、跟随 VS Code 亮暗主题；侧边栏拖到 ~200px 宽仍然可用

---

## 环境要求

| 需要 | 说明 |
| --- | --- |
| VS Code **1.95+** | 侧边栏 webview 与本扩展使用的 API |
| 无需 Node.js | 扩展自带全部依赖 |
| **`pi` CLI 1.7+** | 用 1.7.0 验证。**不打包** pi——Pi Bridge 通过 RPC 协议驱动**你自己的** `pi`；它必须装在**代码所在的那台机器**（远程工作区时就是远端） |
| 已配置的模型 | 终端里跑一次 `pi auth login` |

找不到 `pi` 时面板会显示引导页（安装命令 + 重新检测），不会甩一段红色异常栈。

---

## 安装

1. 打开扩展视图，搜索 **Pi Bridge**
2. 点 **安装**
3. 重载窗口，点击活动栏的 Pi Bridge 图标

或者命令行：

```bash
code --install-extension khChen.pi-bridge
```

### 远程工作区（SSH · devcontainer · Codespaces）

扩展声明了 `extensionKind: ["workspace"]`，所以在远程工作区里它**跑在远端主机**：

1. 打开远程窗口，在扩展视图里选 **在 SSH: <host> 中安装**（devcontainer / Codespaces 同理）
2. 在**那台主机**上安装 `pi` 并执行 `pi auth login`——扩展 spawn 的是远端 `pi`，读远端 `~/.pi`，git / 审批 / 撤销都在远端检出上生效
3. 其余体验一致：diff、审批、会话、状态

唯一有意的差异：导出物（如会话 HTML）落在远端文件系统上，扩展不会把它塞给本地浏览器，而是在资源管理器里定位并让你复制路径。状态抽屉有「环境」行（`本地` / `SSH: host`），一眼能确认 `pi` 跑在哪。

---

## 快速上手

1. `npm i -g @earendil-works/pi-coding-agent`（或你惯用的安装方式），然后 `pi auth login`
2. 打开一个文件夹——本扩展只支持本地单根工作区
3. 点击活动栏的 **Pi Bridge** 图标
4. 随便问一句「列出当前目录的文件」

你会看到文本逐字流式出现、`bash`/`ls` 卡片插入消息流，状态行的上下文占用与费用同步更新。

### 值得马上试的三件事

- 在编辑器里选中十行 → 运行命令 **Pi Bridge: 引用选区** → 选区变成输入框里的 pill
- 让 pi 改一个文件 → diff 面板自动打开；驳回时写一句评论，看模型怎么收到它
- 在设置里打开 **自动批复 · 写入**，让它做一次大重构，然后在状态行点「撤销」

---

## 配置

所有设置都在 `piBridge.*` 下，设置页里有完整说明。最常改的几项：

| 设置 | 默认 | 作用 |
| --- | --- | --- |
| `piBridge.executablePath` | 自动探测 | `pi` 可执行文件路径；留空时探测 `PI_BIN`、`PATH`、`~/.pi/agent/bin/pi` |
| `piBridge.editApproval` | `preview` | `preview` 先看 diff 再写 · `perTool` 逐次确认不看 diff · `auto` 直接写（只读 diff + git 撤销） |
| `piBridge.bashApproval` | `deny-dangerous` | `deny-dangerous` 拦危险命令 · `confirm` 每条都问 · `auto` 全放行 |
| `piBridge.editApproval` | `preview` | 写盘审批：`preview` / `perTool` / `autoApprove`（保留提案并自动应用）/ `auto` |
| `piBridge.bashApproval` | `deny-dangerous` | Shell 审批：`deny-dangerous` / `confirm` / `autoApprove` / `auto` |
| `piBridge.otherApproval` | `off` | MCP / 未知工具是否需要审批；`confirm` 会生成无 diff 的提案（工具名 + 参数摘要） |
| `piBridge.otherApproval` | `off` | 其它工具审批：`off` / `confirm` / `autoApprove` |
| `piBridge.allowUnsafe` | `false` | 关闭全部拦截与审批。危险；UI 会常驻告警 |
| `piBridge.protectedGlobs` | `.git`、`node_modules`、`.env*`、`*.pem`、`*.key`、`.ssh` | 写入时一律硬拦截的路径 |
| `piBridge.bashDenyPatterns` | `rm -rf /`、`sudo`、`git reset --hard` 等 | shell 危险模式（正则片段） |
| `piBridge.sessionDir` | pi 默认 | 会话读写目录 |
| `piBridge.maxIdleProcesses` | `2` | 后台保留的会话进程数（LRU） |
| `piBridge.language` | `auto` | `auto` 跟随 VS Code 显示语言 |
| `piBridge.sendKey` | `enter` | `Enter` 或 `⌘/Ctrl+Enter` 发送 |
| `piBridge.queueModifier` | `alt` | 运行中排队后续用 `⌥/Alt+Enter`（默认）或 `⌘/Ctrl+Enter`；发送键是 `⌘/Ctrl+Enter` 时自动退回 Alt |
| `piBridge.notifyOnComplete` | `unfocused` | 完成通知：从不 / VS Code 失焦时 / 总是 |
| `piBridge.autoOpenDiffPanel` | `true` | 首个提案到达时自动打开 diff 面板 |

模型与 thinking 不是设置项——它们是输入区动作行上的实时控件。

---

## 命令与快捷键

| 命令 | 默认快捷键 |
| --- | --- |
| Pi Bridge: 打开聊天 | — |
| Pi Bridge: 新建会话 | `⌥⌘N` / `Alt+Ctrl+N` |
| Pi Bridge: 打开会话历史 | `⌥⌘H` / `Alt+Ctrl+H` |
| Pi Bridge: 重启 pi | `⌥⌘⇧R` / `Alt+Ctrl+Shift+R` |
| Pi Bridge: 查看系统提示词 | — |
| Pi Bridge: 打开 Pi Bridge 设置 | `⌥⌘G` / `Alt+Ctrl+G` |
| Pi Bridge: 循环切换模型 | `⌥⌘M` / `Alt+Ctrl+M` |
| Pi Bridge: 循环切换推理等级 | `⌥⌘T` / `Alt+Ctrl+T` |
| Pi Bridge: 引用选区 | — |
| Pi Bridge: 添加到 Pi Bridge | 编辑器右键菜单（需选中）/ 快速修复 |
| Pi Bridge: 用 Pi Bridge 修复 | 快速修复（仅当范围有诊断时出现） |
| Pi Bridge: 撤销上一次应用的写入 | — |
| Pi Bridge: 在 Pi Bridge 中继续 | Copilot Chat 按钮（不进命令面板） |
| Pi Bridge: 重新检测 pi · 显示日志 · 打开设置 | — |

快捷键只在 Pi Bridge 视图聚焦时生效；命令都能在命令面板里找到（模型/thinking 循环仅在视图聚焦时出现）。*在 Pi Bridge 中继续* 不是面板命令——它只是 Copilot Chat 回答下的按钮。

两个编辑器入口参考 Cline：**添加到 Pi Bridge** 在编辑器右键菜单（需选中）与快速修复菜单里都有，
把选中代码与附近诊断追加到输入框（**不发送**）；**用 Pi Bridge 修复** 只在范围确实有诊断时出现，
直接把修复请求发出去。

---

## 安全与隐私

- **没有遥测。** 扩展自己不发送任何数据；你输入的内容只会去**你自己**为 `pi` 配置的模型提供商。
- **工作区现场默认外发，可以关。** `piBridge.vscodeToolsEnabled`（默认开）会在每轮注入一小段现场块——诊断计数、焦点文件与行号、未保存文件名、缩进/EOL/trim——并注册两个只读工具 `vscode_diagnostics` 与 `vscode_editor`（后者能把选中代码交出去）。这些内容与你的消息去同一个模型提供商。注入块**故意不进侧边栏消息流与目标证据**（它是宿主现场，不是对话），但 `/export` 由 pi 侧生成，仍会包含这块。不想发就把 `piBridge.vscodeToolsEnabled` 设为 `false`（需重启 pi 才把工具从工具表里拿掉）。`piBridge.terminalToolEnabled` 在终端工具上线前无效果。
- **不碰凭据。** 认证属于 `pi auth`，扩展从不读取或保存 API Key。
- **默认拦住写入。** guard 扩展加载在 `pi` 进程里，在写盘之前就阻塞工具调用，所以"批准"确实意味着"此前什么都没写"。
- **guard 异常一律失败关闭**：它自己出错时是 block，而不是放行。
- **撤销是显式的。** 已应用的写入按会话登记，用 `git restore` / `git clean` 回退。

---

## 已知限制

| 限制 | 原因 |
| --- | --- |
| pi 的终端内置命令（`/login`、`/mcp`、`/share`）与 pi 自己的 `/settings`（写 `settings.json`）不可用 | 它们由 pi 的终端界面处理，不在 RPC 通道里；侧边栏的 `/settings` 打开的是 Pi Bridge 设置面板 |
| 仅支持单个工作区根 | 多根工作区不支持；远程工作区（SSH / devcontainer / Codespaces）已支持——装在远端主机即可 |
| 撤销需要 git 仓库 | 本版本没有影子副本快照 |
| `otherApproval=autoApprove` | MCP / 未知工具会生成提案（工具名 + 参数预览），宿主自动回 Apply |
| 输入历史只回填文本 | 选区与图片 pill 不会跟着回来，需要上下文时重新引用 |
| `0.0.x` | 1.0 之前，界面与设置仍可能调整 |

---

## 常见问题

**面板只显示引导页？**
没找到 `pi`。在设置里填 `piBridge.executablePath`，或把 `pi` 放进 `PATH`，然后运行 *Pi Bridge: 重新检测 pi*。

**模型下拉是空的？**
`pi` 还没认证。终端里跑一次 `pi auth login`，然后重载窗口。

**撤销按钮是灰的？**
当前工作区不是 git 仓库，或者还没有已应用的写入。

**写入一直不落盘、卡片停在待批准？**
guard 在等你的回答，看内联卡或 diff 面板。超过超时时间（默认 120s）会按 block 处理并给出原因。

**为什么没有 `/login`、`/mcp` 这些命令？**
这是协议边界，不是漏做。见「已知限制」。

---

## 反馈与提问

- **Bug / 功能建议：** <https://github.com/wrtx-dev/pi-bridge-code/issues>
- 请附上：扩展版本（扩展视图 → Pi Bridge）、`pi --version`、操作系统、是否远程工作区，以及期望行为与实际行为；
  涉及运行时错误时，请贴 **Pi Bridge** 输出通道里的相关几行（`视图 → 输出 → Pi Bridge`），协议层问题看 `Pi Bridge (pi)`。
- 请脱敏：不要贴 API Key、`.env` 内容或完整会话文件；路径与仓库名可以打码。
- **安全问题**：请用私密的 [security advisory](https://github.com/wrtx-dev/pi-bridge-code/security/advisories/new)，不要开公开 issue。

## 开发

```bash
git clone https://github.com/wrtx-dev/pi-bridge-code.git
cd pi-bridge-code
npm install
npm run build        # extension host + webview + guard
npm run dev:host     # 隔离的开发宿主（独立 profile，只加载本扩展）
```

四道门必须全绿：`npm run typecheck`、`npm run lint`、`npm run test`、`npm run build`。
`npm run bench` 与基线比对；`npm run package` + `npm run check:package` 校验打包内容。

架构、协议覆盖与 UI 规则都在 `docs/` 里（中文）：先读 [`AGENTS.md`](./AGENTS.md)，再看 [`docs/architecture.md`](./docs/architecture.md) 与 [`docs/rpc-adapter.md`](./docs/rpc-adapter.md)。

---

## 文档

| 想了解 | 看 |
| --- | --- |
| 仓库红线、决策索引、命令 | [`AGENTS.md`](./AGENTS.md) |
| 进程模型、数据流、审批机制 | [`docs/architecture.md`](./docs/architecture.md) |
| RPC 覆盖、扩展交互、协议铁律 | [`docs/rpc-adapter.md`](./docs/rpc-adapter.md) |
| UI 与状态模型 | [`docs/ui-and-state.md`](./docs/ui-and-state.md) |
| 每个状态数字显示在哪 | [`docs/status-surfaces.md`](./docs/status-surfaces.md) |
| 性能与资源预算 | [`docs/performance.md`](./docs/performance.md) |
| 设置映射（pi ↔ 扩展） | [`docs/settings-mapping.md`](./docs/settings-mapping.md) |
| 开发进度板 | [`docs/todo.md`](./docs/todo.md) |

---

## 许可证

[MIT](./LICENSE)，与 [pi](https://github.com/earendil-works/pi) 一致。

本扩展只依赖 pi 的 RPC 协议：不打包 pi，也不把它作为运行时依赖——所以 pi 升级不需要等我们发版。

## 致谢

交互形态参考了 [Cline](https://github.com/cline/cline) 与 GitHub Copilot Chat；agent 与协议来自 [pi](https://github.com/earendil-works/pi) 项目。
