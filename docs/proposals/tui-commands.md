# TUI 内置命令的宿主实现方案（第 1、2 类）

> 范围：只做 `docs/proposals/` 上一轮评估里的**第 1 类（纯 RPC 可实现）**与**第 2 类（RPC + 本地文件/重启）**。
> 第 3 类（`scoped-models`、`trust`、`login/logout`、`share`、`reload`、`debug`、`bug`、`changelog`、`hotkeys`、彩蛋）明确不做，理由见 §7。
>
> 基线：pi 1.7.0；`get_commands` 只返回 extension / prompt / skill，TUI 内置命令不在其中。
> 原则（与 D6/D8/D16/R4 一致）：**能力上限严格等于 RPC + 本地文件系统**，不模拟 TUI，不伪造能力；
> 命令由宿主注册与执行，**绝不把 `/xxx` 原样发给 pi**。

---

## 1. 命令面设计

### 1.1 注册表：每条命令一个模块

新增 `src/extension/commands/`：

```
commands/
├─ types.ts        # HostCommand / CommandContext / CommandParseResult
├─ index.ts        # HOST_COMMANDS 汇总 + availableHostCommands(remote)
├─ model.ts        # /model
├─ thinking.ts     # /thinking
├─ fork.ts         # /fork
├─ clone.ts        # /clone
├─ name.ts         # /name
├─ copy.ts         # /copy
├─ session.ts      # /session
├─ resume.ts       # /resume
├─ export.ts       # /export
├─ tree.ts         # /tree
├─ import.ts       # /import
├─ settings.ts     # /settings
└─ shell.ts        # `!` / `!!`（已有 `!`，补 `!!`）
```

```ts
interface HostCommand {
  name: string;                  // 不含 `/`
  description: { en: string; "zh-CN": string };
  /** 冲突时是否让位给 pi（默认 true；`new` 等 Pi Bridge 本地命令不参与冲突） */
  yieldToPi?: boolean;
  /** 解析参数；纯函数，便于单测 */
  parse(args: string): { ok: true; value: unknown } | { ok: false; message: string };
  /** 需要会话空闲才能执行（fork / clone / resume / import） */
  requiresIdle?: boolean;
  run(ctx: CommandContext, value: unknown): Promise<CommandOutcome>;
}
```

### 1.2 与 `get_commands` 的关系（冲突策略）

- `/` 补全 = `get_commands` 结果 + 宿主命令（`source: "local"`）；
- `mergeCommands` 现有规则**pi 优先**：若 `get_commands` 里已有同名（用户模板 / 扩展命令 / skill），
  不注册宿主命令，补全只显示 pi 的那条；
- 宿主拦截发生在发往 pi 之前（`applyPrompt` 里、`runLocalCommand` 之前），
  这样不会出现"命令被 pi 当普通消息"的歧义；
- 每次握手/`get_commands` 刷新后重新计算可用集合（支持 `/reload` 后 pi 新增命令）。

### 1.3 交互形态

| 需求 | 形态 | 理由 |
| --- | --- | --- |
| 选模型 / thinking / 会话 / fork 消息 / 确认 | **VS Code QuickPick / InputBox / 确认框** | 命令是低频动作；不再往 webview 增加第二套对话框协议（现有 `ChatState.dialogs` 专属于 pi 扩展 UI，混用会破坏归属与超时语义） |
| 树、会话详情 | **编辑器区只读面板**（沿用 history/diff 面板模式） | 数据量大、需要滚动/复制，不适合 400px 侧边栏卡片 |
| 结果反馈 | 消息流系统提示（`vm.flash`）；需要用户注意的失败走 `report`（VS Code 原生通知） | 与 `ui-and-state §6.3` 一致（D33） |

> 代价：命令的交互不在侧边栏内。可接受：它们不是每轮都要用的东西；换来的是不新增协议、不引入对话框串台。
> 若以后要把 picker 搬进侧边栏，再单独立项（新增 `host-dialog` 通道 + 归属/超时测试）。

### 1.4 通用执行约束

- `requiresIdle` 的命令在 `run === "running" | "waiting-user"` 时直接拒绝，提示"等这一轮结束"（`aborted` 是一轮已结束，不拦）；
- 所有 RPC 调用包一层超时（10s）与错误映射：`CommandRejected` / `ProtocolError` → 消息流系统提示 + OutputChannel；
- 会话替换类命令（`fork` / `clone` / `switch_session` / `new_session`）执行后必须：
  1. 停掉当前 goal（`pause`）与子代理（取消）；
  2. `get_state` + `get_messages` 重建 VM（走现有 `replayMessages`）；
  3. 更新会话 key / `sessionFile` / 历史面板；
  4. 清理待决对话框与 diff/editor 面板。
- 命令执行中禁用重复触发（同一命令单飞），避免连点造成两次 fork。

---

## 2. 第 1 类：纯 RPC 命令规格

| 命令 | 行为 | RPC / 数据源 | 交互 | 失败与降级 | 测试 |
| --- | --- | --- | --- | --- | --- |
| `/model` | `/model` 打开模型 QuickPick；`/model <provider/id>` 直接切换 | `get_available_models`、`set_model`（`cycle_model` 仅保留快捷键） | QuickPick（VM.models 已有，不重复拉） | 无模型→提示；`set_model` 失败→系统提示；成功后同步 VM 头部/状态行 | 解析、无模型、成功、失败、与 pi 同名命令冲突 |
| `/thinking` | `/thinking <level>` 直接设；无参数 QuickPick | `get_available_thinking_levels`、`set_thinking_level` | QuickPick | 不支持推理→禁用并提示；非法等级→提示合法集合 | 同上 |
| `/compact [说明]` | **已有**（`LOCAL_COMMANDS`），补"自定义说明"文档与用例 | `compact { customInstructions }` | 无 | 已有 | 已有 |
| `/new` | **已有**（换进程） | — | 无 | 已有 | 已有 |
| `/fork` | 选一条用户消息 → 在新分支继续 | `get_fork_messages` + `fork { entryId }`（默认 position=before） | QuickPick（消息首行 + 时间）；确认 | 未保存会话 / 非用户消息 / 空闲检查失败→提示；成功后按 §1.4 重建 | 解析、取消、失败、成功重建 |
| `/clone` | 从当前 leaf 克隆一个新会话 | `clone` | 确认框 | 无 leaf → pi 返回错误→系统提示 | 成功/失败 |
| `/name [名字]` | 无参数显示当前名；有参数设置 | `get_state.sessionName`、`set_session_name` | InputBox（无参数时显示当前值） | 空名→提示；失败→系统提示 | 解析/成功 |
| `/copy` | 复制最后一条助手文本 | `get_last_assistant_text` | 无 | 空文本→提示；剪贴板失败→系统提示 | 成功/空 |
| `/session` | 会话详情面板：名称/文件/id/消息数/token/费用/上下文/工具数；按模型拆分由 `get_entries` 计算 | `get_state`、`get_session_stats`、`get_entries` | 只读编辑器面板 | RPC 失败→面板显示 `—` 并系统提示 | 面板 HTML、统计计算 |
| `!` / `!!` | `!` 已有；`!!` = `excludeFromContext:true` | `bash { command, excludeFromContext }`、`abort_bash` | 无（结果进流/卡片） | 危险命令仍走现有审批 | `!!` 解析、excludeFromContext 传参 |
| `/quit`（可选） | 停止当前 pi 进程（不自动重启），显示引导/状态 | 进程控制（`session.dispose`） | 确认框 | 运行中→先确认/中止 | 进程状态 |

> `/quit` 与现有"重启"语义不同，建议放 P3 或不做；若做，必须在 docs 明确"会话进程停止，不删除会话文件"。

## 3. 第 2 类：RPC + 本地文件/重启

| 命令 | 行为 | 实现方式 | 缺口/风险 | 测试 |
| --- | --- | --- | --- | --- |
| `/resume` | 列出当前目录/全部会话 → 切换 | 复用 `session-index` 扫描 `sessionDir`（已在用）；`switch_session { sessionPath }`；成功后 §1.4 重建 | 会话列表不是 RPC；cwd 不匹配的会话要提示 | 扫描排序、切换、失败、cwd 不匹配 |
| `/export [path]` | 导出 HTML；`.jsonl` 导出 | `.html` → `export_html { outputPath }`；`.jsonl` → 复制 `get_state.sessionFile`（pi 会话文件本身是 JSONL） | 覆盖确认；远程工作区写盘失败→系统提示；导出路径需在允许范围内（保存对话框自然满足） | HTML/JSONL 两条路径、取消、失败 |
| `/tree` | 查看会话树；从某个 entry **fork 新分支** | `get_tree` 读树；面板渲染缩进树；动作 "从此处 fork" 调 `fork { entryId, position: "at" }` | **不能在同一会话内跳转 leaf**（`navigateTree` 不是 RPC）；用 fork 是显式的新会话，文案必须写清 | 树渲染、fork、空树、失败 |
| `/import <path>` | 导入 JSONL 并切换 | 复制/校验 JSONL → 放到 `sessionDir` → `switch_session` | 没有 `importFromJsonl` RPC；cwd 元数据缺失时可能打不开；需确认覆盖当前会话 | 复制、非法 JSONL、cwd 缺失提示、切换 |
| `/settings` | 打开 Pi Bridge 设置面板 | 调现有 `piBridge.openSettingsPanel` 命令（无 RPC） | 与 TUI 的 pi settings 不是同一套；文案要说明"这是 Pi Bridge 设置"（pi 自己的 `/settings` 写 `settings.json`，仍不做） | 命令映射、面板打开 |

> `/export` 的 JSONL 直接复制会话文件与 TUI `exportToJsonl` 的差异：TUI 会做一次规范化导出；直接复制可能包含 `custom`/`usage` 条目。计划在 P3 校验：若文件是 pi 原生 JSONL 则复制；否则提示"仅支持原生会话文件"。

---

## 4. 会话替换后的重建（最容易出错的部分）

`fork` / `clone` / `switch_session` / `new_session` 会**在同一个 pi 进程内换掉 runtime 与 sessionManager**，不是换进程。

必须按顺序做：

1. `pauseGoal` + 取消子代理；
2. `cancelAll` 待决对话框；关闭 diff/editor 面板；
3. `get_state`（新 sessionId/sessionFile/name/model）；
4. `get_messages` → `vm.seedMessages`（空数组也要 reset）；
5. `get_session_stats` + `get_entries`（面板/状态行）；
6. 更新宿主 `SessionEntry.key`（如以 sessionFile 为 key，需迁移池中条目）；
7. `get_commands` 重新拉取（`/reload`/扩展变化）。

验收：fork/clone/resume 后，消息树、会话名、统计、撤销账本（新会话应为空或独立）、goal/子代理状态都正确；旧对话框不会串到新会话。

---

## 5. 分期与工作量

| 阶段 | 内容 | 预估 |
| --- | --- | --- |
| **P0** | `commands/` 注册表 + 冲突策略 + 拦截/单飞/超时 + §4 重建流程（先接 `/clone` 打通） | 2d |
| **P1** | `/model` `/thinking` `/name` `/copy` `/session` `/export(html)` `!!` | 2–3d |
| **P2** | `/fork` `/clone` `/resume`（QuickPick）+ 取消/失败路径 | 2d |
| **P3** | `/tree` 只读面板 + fork-from-entry；`/session` 面板；`/export` JSONL；`/import`；`/settings` 映射 | 3–4d |
| 收尾 | i18n、文档（ui-and-state §4.1、rpc-adapter 命令表）、R13 subagent 审查、回归 | 1–1.5d |

总计约 **10–12 人日**；P0/P1 可先合入，P2/P3 各自独立 PR。

## 6. 测试矩阵

- **纯函数**：每个命令的 `parse`（含空参数、非法参数、引号路径）；
- **宿主集成（fake pi）**：拦截后**不发 prompt**、调用正确 RPC、成功后 VM 更新、失败系统提示；
- **会话替换**：fork/clone/resume 后消息树/统计/名称重建；旧对话框不串；goal/子代理停止；
- **面板**：tree/session 面板 HTML（转义、空态、深树缩进）；
- **文件操作**：export 覆盖确认、JSONL 识别、import 非法文件；
- **live pi**：fork/clone/switch/export 各一条真实链路（`PI_BRIDGE_LIVE=1`）；
- **回归**：与 pi 命令同名时让位、`/` 补全不重复、命令不在流里留下痕迹。

## 7. 明确不做（第 3 类）

| 命令 | 原因 | 替代 |
| --- | --- | --- |
| `/scoped-models` | `session.setScopedModels` 无 RPC | 启动 `--models`，或改设置后重启 |
| `/trust` | 信任由 TUI/VS Code 管理，无 RPC | VS Code 工作区信任；启动 `-a` |
| `/login` `/logout` | 认证走 CLI/OAuth，无 RPC | `pi auth login/logout` 子进程 |
| `/share` | 分享服务是 TUI 内置函数 | 导出 HTML 手动分享 |
| `/reload` | `ctx.reload()` 是扩展上下文，不是 RPC | 重启 pi 进程 |
| `/debug` `/bug` | TUI 浮层/报告生成 | 客户端用日志 + `get_state`/`get_entries` 近似 |
| `/changelog` `/hotkeys` | 静态/本地 keybinding | 客户端内置 |
| `/arminsayshi` `/dementedelves` | 彩蛋 | 忽略 |

> 例外说明：`ctx.navigateTree` 与 `ctx.reload` 在扩展上下文里可用。我们已经有 `-e` shim，
> 理论上可以让 shim 注册 `/pi-tree-jump`、`/pi-reload` 命令并调用它们，但那是**扩展能力**，
> 不属于本方案（RPC + 文件）的范围；需要单独评估（D27 的"只读 shim"边界会被打破）。
