# 提案：Loop / Goal / Subagents（不依赖任何 pi 扩展）

> 状态：**待评审**（未排期、未写代码）。本文只做可行性与方案分析。
> 约束：**不要求用户给 pi 安装任何扩展**；所有新能力落在 Pi Bridge 自己（宿主 + webview）。
> 相关：`docs/todo.md` T54、`AGENTS.md §2`（红线 R1/R2）、`docs/architecture.md §3`（进程模型）。

---

## 0. 结论摘要

| 需求 | 可行性 | 关键依赖 | 主要风险 | 建议优先级 |
| --- | --- | --- | --- | --- |
| `/loop` 定时重复提示 | **高**（纯宿主定时器 + 现有 `prompt`） | 无 | 刷 token、跑中重入 | P1（先做，最小闭环） |
| `/goal` 完成条件 + 跨轮续跑 | **中高**（可见 prompt 契约 + `get_last_assistant_text` + 预算） | 无（不注入系统提示） | 模型不守约、失控烧钱 | P1（与 loop 同批，共享状态机） |
| Subagents | **中**（宿主编排 + 独立 `pi` 进程） | `pi --print` / `--tools` / 进程池 | 写操作审批路由、成本与并发、模型委派不守约 | P2（单独一轮） |

一句话结论：**loop 与 goal 都能"零扩展"做出来，而且不违背"能力上限 = RPC 协议"这条红线；subagents 也能做，但"给模型一个真正的 subagent 工具"做不到，只能做成宿主编排。**

---

## 1. 上游定义（对齐事实，不靠印象）

### 1.1 Claude Code

来自其 CHANGELOG：

- **`/loop`**：把一个 prompt 或 slash command 按**固定间隔**重复执行（例：`/loop 5m check the deploy`）；附带 cron 式调度工具；空闲时的唤醒可被 Esc/Ctrl+C 取消；**定时任务最长 30 天**，结束时会说明。
- **`/goal`**：设置一个**完成条件**，Claude 跨轮持续工作直到条件满足；交互模式、`-p`、Remote Control 都支持；界面上有**overlay 实时显示 elapsed / turns / tokens**；空闲会话对长跑后台任务的 check-in 上限是 **3 次**（用户下一条消息再给 3 次）。
- **Subagents**：`.claude/agents/*.md`，frontmatter 里有 `description` / `tools` / `model` 等；主编通过 Task 工具启动，子代理有**独立上下文窗口**，只把总结回传。

### 1.2 opencode

- 有 **primary agents**（`build` / `plan`）与 **subagents**（`general` / `explore`），子代理跑在**独立子会话**里、默认后台执行，父会话在子代理空闲时收到报告；
- 自定义 agent 放 `~/.config/opencode/agents/*.md` 或 `.opencode/agents/*.md`，frontmatter 支持 `description` / `mode(primary|subagent|all)` / `model` / `permissions` / `steps` / `hidden` / `color`；
- **opencode 没有名为 "goal" 的功能**（官方 README 与 agents 文档都没有）。本文按"Claude Code 的 `/goal`"理解第 1 个需求，opencode 只作为 subagents 的参考。

---

## 2. 能力边界：pi 允许我们做什么

必须先摆清，否则方案会落空。

### 2.1 pi RPC（我们已在用）

可用：

| 能力 | 用途 |
| --- | --- |
| `prompt` / `steer` / `follow_up` / `clear_queue` / `abort` | 发送、插话、排队、清队、中止 |
| `get_last_assistant_text` | **拿到最后一条助手文本**（goal 完成判定不用抠事件流） |
| `get_session_stats` | tokens / cost / contextUsage（goal 预算与 overlay） |
| `get_state` / `get_messages` / `get_tree` | 会话状态与历史 |
| `compact` / `set_auto_compaction` | 长跑时压缩 |
| `set_model` / `set_thinking_level` | 子任务换模型 |

**没有**：

- ❌ 注入/修改系统提示（只有 pi 扩展的 `before_agent_start` 能做）；
- ❌ 在运行中注册新工具（同样只有扩展能做）；
- ❌ 给模型一个"真正的工具调用"通道（除 bash/edit/write 等 pi 内置工具外）。

### 2.2 pi CLI（宿主可以起进程）

- `pi --print "<prompt>"`：**一次性运行，把最终助手文本写到 stdout**；
- `--tools <list>` / `--exclude-tools`：限制子进程能用哪些工具；
- `--no-session`：不落盘；`--agent-dir`：独立 profile；`--model` / `--thinking`；
- 已确认：`--tools` 是"声明的工具集合"，MCP 工具另有 exposure 规则。

### 2.3 结论性取舍

1. **goal / loop 的"指令"只能写进可见 prompt**，不能藏进系统提示。这反而是好事：用户能看到每一轮到底被要求做什么（可审计）。
2. **subagent 不能是"模型调用工具"，只能是"宿主按规则启动另一个 pi 进程"**。要让模型主动发起委派，只能用 prompt 里的**约定块**（见 §5.3），并且必须承认它是"软协议"。
3. 任何方案都**不得**绕过审批：goal/loop 自动续跑 ≠ 自动批准写盘。

---

## 3. 需求一：`/loop` 定时重复

### 3.1 用户可见行为

```text
/loop 5m check the deploy        # 每 5 分钟发一次 "check the deploy"
/loop 30s npm test               # 用 `!` 就成 shell 直通，走既有策略
/loop stop                       # 停止（也可点状态行/抽屉里的按钮）
/loop                            # 不带参数 → 显示当前 loop 与剩余次数
```

- 最小间隔 **30s**（防手滑刷爆）；单次 loop 最长 **24h** 或 **200 次**（两者先到先停），结束给一次 toast + Output 记录（不写流）；
- 间隔 UI：状态行出现 `↻ 3m 后 / 5m` chip，状态抽屉显示「第 N 次 / 剩余时间 / 跳过次数」；
- 到点时若**上一轮还在跑**：默认**跳过**（记一次 skipped），不排队——排队会在长任务里堆积成一串"过期检查"；
- 用户发普通消息不会停止 loop；`Esc`（中止）只停当前轮，loop 继续；要停 loop 需 `/loop stop` 或点按钮；
- 进程崩溃/会话切换：loop 自动暂停（不跨会话、不跨窗口持久化）。

### 3.2 数据与状态机

```ts
interface LoopState {
  id: string;
  prompt: string;          // 原始文本（含 ! / 前缀）
  intervalMs: number;      // ≥30_000
  nextAt: number;          // epoch ms
  runs: number;
  skipped: number;
  maxRuns: number;         // 默认 200
  expiresAt: number;       // 默认 now + 24h
  status: "active" | "stopped" | "expired";
}
```

状态机：`active --tick--> prompt 发送 --settle--> 排下一次 nextAt`；
`active --/loop stop | 预算耗尽 | 进程崩溃 | 会话切换--> stopped/expired`。

实现要点：

- 定时器只在**有 loop 时**存在（空闲零轮询，`performance.md §1.2`）；
- 每 tick 前检查 `run` 状态与连接状态，不满足就 `skipped++` 并安排下一次；
- tick 走**与用户回车完全相同的路径**（`applyPrompt`），因此 `!`、`/`、图片、审批策略全部一致；
- 重复的 loop prompt 在消息流里会变成一串用户消息：给它们加 `[loop #3]` 前缀 chip，并在 VM 里把**连续相同文本**折叠成一条（`loop ×3`），避免刷屏。

### 3.3 验收标准

- [ ] `/loop 30s echo hi` → 30s 后出现一条用户消息与工具卡片，状态行有下次时间；再等 30s 出现第二条；
- [ ] 长任务进行中到点 → 本轮跳过（`skipped` +1），不排队、不打断；
- [ ] `/loop stop` 与状态行按钮都能停；停后 30s 内不再发；
- [ ] 24h/200 次上限触发后自动停止并给出一次性提示；
- [ ] 切换会话 / 杀掉 pi → loop 变 `stopped`，不跨会话乱跑；
- [ ] 空闲时（没有 loop）没有任何 `setInterval`（用现有「空闲零轮询」测试口径验证）。

---

## 4. 需求二：`/goal` 完成条件 + 跨轮续跑

### 4.1 用户可见行为

```text
/goal npm test 全绿，且 git status 干净
/goal stop          # 暂停（保留进度）
/goal               # 查看当前目标、轮数、花费、剩余预算
```

- 启动后顶部出现 **goal 横幅**：目标文本（可展开全文）+ `第 3/20 轮` + `已用 42s` + `tokens 12.4k` + [暂停] [停止]；
- 每轮结束时判定"是否达成"：
  1. **模型标记**：prompt 里约定"达成时整条回复以 `<goal-met>一句话总结</goal-met>` 结尾"；
  2. **验证命令**（可选，`/goal --verify "<cmd>"`）：宿主自己跑一次命令，退出码 0 视为达成——适合"测试全绿"这类客观条件；
  3. **预算兜底**：`maxTurns`（默认 20）/ `maxTokens`（默认 200k 增量）/ `maxDuration`（默认 2h）。
- 未达成 → 自动发**续跑 prompt**（可见，带 `[goal turn N]` 前缀与"上次结论 + 还差什么"）；
- 连续 **3 轮没有任何工具调用、也没有达成** → 视为"空转"，暂停并提示（对齐 Claude 的 idle check-in 上限思路）；
- 任何一轮出现**连接崩溃/审批被拒**不自动重试，暂停并把原因说清楚；
- `Esc` 中止当前轮 = **暂停 goal**（不静默继续烧钱）。

### 4.2 完成判定的可信度（这是本需求的关键）

| 判定方式 | 可信度 | 代价 | 适用 |
| --- | --- | --- | --- |
| 模型标记 `<goal-met>` | 中（模型可能自欺） | 0 | 主观目标（"文档写清楚"） |
| 验证命令退出码 | 高（可复现） | 每轮多跑一条命令 | "测试/构建/lint 通过" |
| 文件指纹变化 | 低（只能说明改过） | 0 | 辅助信号：连续 2 轮无变化 → 提示 |
| 预算耗尽 | — | — | 兜底，不算达成 |

建议：**默认"模型标记"，鼓励用户给 `--verify`**；两者都给时，以 verify 为准（模型标记只用来写总结）。

### 4.3 状态与数据

```ts
interface GoalState {
  id: string;
  text: string;            // 用户写的完成条件
  verifyCommand?: string;
  startedAt: number;
  turns: number;
  idleTurns: number;       // 连续无工具调用的轮数
  tokenBudget: number;     // 本 goal 累计 tokens 上限
  tokensUsed: number;      // 来自 get_session_stats 的增量
  maxTurns: number;
  status: "active" | "paused" | "achieved" | "budget-exhausted" | "aborted";
  lastNote?: string;       // 模型给的阶段结论
}
```

判定流程（每轮 `agent_settled` 后）：

```text
1. 预算/轮数/时长超限? → 停（不算达成）
2. 有 verifyCommand? 跑一次：
      exit 0 → achieved（写总结）
      exit ≠0 → 继续
3. get_last_assistant_text 含 <goal-met>? → achieved
4. 本轮无工具调用? idleTurns++ （=3 → paused）
5. 未达成 → follow_up "继续推进目标：…（第 N 轮，上次结论：…）"
```

### 4.4 安全与成本

- **不自动批准任何写盘**：goal 只是"自动继续对话"，审批策略照旧；这正是它与 Cline 式 auto-approve 的边界；
- 成本可见：横幅与抽屉里显示累计 tokens/cost，超预算自动暂停而不是继续烧；
- 默认预算保守（20 轮 / 200k tokens / 2h），可在设置里调；
- 停止路径必须可靠：`/goal stop`、横幅按钮、`Esc`（当前轮 + 暂停）、连接崩溃（自动暂停）。

### 4.5 验收标准

- [ ] `/goal --verify "npm test" 让测试全绿` → 第 1 轮失败继续，第 N 轮 verify 通过 → 标记达成、横幅转绿并给出总结；
- [ ] 不给 verify 时，模型输出 `<goal-met>…</goal-met>` 才停；没有标记则继续到预算上限；
- [ ] 连续 3 轮无工具调用 → 自动暂停并提示「看起来没有推进」；
- [ ] 运行中点横幅「暂停」→ 不再自动发 prompt；再点「继续」→ 从第 N+1 轮续跑；
- [ ] 预算耗尽 → 停，不标记达成，给出「已用 20 轮 / 200k tokens」；
- [ ] 写盘仍要审批：goal 运行中一次 `edit` 仍然弹审批卡，拒绝后 goal 暂停而不是重试；
- [ ] 全局：goal 停下后无定时器、无 pending RPC。

---

## 5. 需求三：Subagents

### 5.1 与上游的差异（必须先说清）

Claude Code / opencode 的 subagent 是**模型可调用的工具**（Task / subagent 工具）。我们**不能注册工具**，所以只有三条路：

| 方案 | 模型能否主动委派 | 是否给模型真工具 | 复杂度 |
| --- | --- | --- | --- |
| A. 用户显式：`/agent <name> <task>` | ❌（用户发起） | ❌ | 低 |
| B. prompt 约定块（模型写 `delegate` 块，宿主执行） | ✅（软协议） | ❌ | 中 |
| C. 伪装成 pi 扩展（被本需求排除） | ✅ | ✅ | — |

**建议：A 先做（可靠），B 作为可选增强并明确标注"模型可能不守约"。** 不追求 C。

### 5.2 Agent 定义（对齐 Claude Code / opencode 习惯）

```text
.pi-bridge/agents/*.md        # 项目级（提交进仓库）
~/（全局）/.pi-bridge/agents/  # 全局（可选）
```

```markdown
---
name: reviewer
description: 只读代码审查，返回按严重度排序的问题
tools: read,grep,find,ls
model: claude-sonnet-4.5      # 可选
---
你是严格的代码审查者。只读，不改文件；输出 JSON：{ "issues": [{file,line,severity,message}] }
```

- `tools` 缺省 = `read,grep,find,ls`（**只读默认**，见 5.3）；
- `model` 缺省 = 继承父会话；`steps`/`timeout` 可选上限；
- 解析规则与 `pi` 的 `--tools` 一致（逗号分隔，支持 `+/-`）。

### 5.3 执行方式：两种，按是否可写分流

| 类型 | 实现 | 审批 | 进程 |
| --- | --- | --- | --- |
| **只读子代理**（默认） | `pi --print --no-session --tools read,grep,find,ls --model <m> "<system+task>"`，读 stdout | 不需要（无写） | 一次性进程，跑完即退 |
| **可写子代理**（v1 不做） | 受管 RPC 会话（`PiSession` + 独立 VM） | 需要把该子会话的审批卡路由到 UI 并标注 `[subagent]` | 常驻，受进程池约束 |

为什么 v1 只做只读：我们现在的 `isActive` 逻辑会**自动取消非活跃会话的阻塞交互**（防止 pi 挂死），后台子代理因此拿不到审批 → guard fail-safe block。要支持可写子代理，必须先把"审批路由到 UI + 归属标注"做出来（属于独立一轮）。

### 5.4 触发与结果回收

**A. 用户触发**

```text
/agent reviewer 看看 src/auth.ts 的过期判断
```

- 宿主解析 `/agent` → 读定义 → 起一次性进程（只读）→ 过程中在父会话流里插一张 **subagent 卡片**（名称、任务、状态 running/ok/error、耗时、退出码）；
- 完成后卡片可展开看报告；同时把报告以**一条用户消息**（`[subagent reviewer] …`）注入父会话，然后**不自动发 prompt**（用户决定是否继续）。

**B. 模型触发（可选增强，默认关闭）**

在 prompt 里约定：

```text
需要委派时，输出且只输出一个 JSON 代码块：
{ "delegate": { "agent": "reviewer", "task": "…" } }
然后结束本轮，不要继续调用工具。
```

宿主在 `agent_settled` 后用 `get_last_assistant_text` 解析；命中则跑只读子代理，再 `follow_up` 把报告送回父会话并标明"这是子代理报告，请基于它继续"。

- 命中失败（模型没按格式）→ 不重试，按普通回答处理（避免死循环）；
- 子代理失败/超时 → 报告里写失败原因，父会话继续（不阻塞）；
- 每轮最多 1 次委派、整个 goal 最多 5 次（防递归风暴）。

### 5.5 并发、成本与预算

- 并发上限 **2**（与 `maxIdleProcesses` 分开记账；`performance.md §1.4` 需要新增一行"一次性子进程 ≤2"）；
- 每个子代理有 `steps`/`timeout`（默认 5 分钟）/输出上限（如 20KB，超出截断）；
- 卡片上显示 token 与费用（子进程是 `--print`，tokens 从 stdout 拿不到，只能拿父会话增量或让子代理自己输出用量——**v1 诚实做法：只显示耗时与退出码，不显示 token**）；
- 取消：卡片上有「停止」，杀掉子进程（SIGTERM → 3s 后 SIGKILL，与现有 supervisor 一致）。

### 5.6 验收标准

- [ ] `.pi-bridge/agents/reviewer.md` 存在时，`/agent reviewer <task>` 能启动、卡片显示 running→ok、报告可展开；
- [ ] 子代理只能用 `tools` 里声明的工具：让它删文件 → 工具不存在 → 报告里说明（不是静默失败）；
- [ ] 子代理超时/非零退出 → 卡片显示失败原因，父会话不受影响；
- [ ] 两个子代理并发 → 进程数不超过 2 + 现有会话上限；
- [ ] 取消 → 进程在 3s 内退出，卡片标 canceled；
- [ ] 模型委派块（若开启）：合法 JSON 触发一次，非法 JSON 当普通回答；
- [ ] 路径安全：agent 定义只从工作区与全局目录读，`name` 不允许 `..`/`/`（复用 `shared/safe-id`）。

---

## 6. 关键取舍汇总

| 取舍 | 选择 | 理由 |
| --- | --- | --- |
| goal 指令放哪 | **可见 prompt**（`[goal turn N]` 前缀） | 不能注入系统提示；可见才可审计 |
| 达成判定 | 模型标记 + 可选 verify 命令 | 纯模型判定会自欺，纯 verify 只适合客观条件 |
| loop 到点遇忙 | **跳过**而不是排队 | 排队会堆积过期检查、淹没输入框 |
| subagent 能否写 | v1 **只读** | 后台会话的审批会被自动取消（fail-safe），要做可写必须先做审批路由 |
| 模型能否主动委派 | 可选（软协议块），默认关 | 没有真工具通道；软协议必须承认可能不守约 |
| 持久化 | 都不跨窗口/会话持久化 | 避免"重开窗口后 ghost loop 继续烧钱" |
| 是否用 pi 扩展 | **不用** | 需求约束；也避免 pi 版本升级连带 |

---

## 7. 分期与工作量（估算，按天）

| 期 | 内容 | 估算 | 前置 |
| --- | --- | --- | --- |
| P1-a | `/loop`（命令、状态机、状态行 chip、抽屉、停止、预算、测试） | 1.5–2d | 无 |
| P1-b | `/goal`（横幅、判定三档、续跑 prompt、预算、暂停/停止、测试） | 2.5–3d | P1-a 的定时器与状态机可复用 |
| P2-a | `/agent`（定义解析、只读一次性进程、subagent 卡片、取消、并发上限） | 2–3d | 进程/日志/超时的既有设施 |
| P2-b | 模型委派块（可选，默认关） | 1–1.5d | P2-a |
| P3 | 可写子代理（审批路由 + 归属标注） | 3–4d | 需要改 `isActive` 与 dialog 路由 |

建议顺序：**P1-a → P1-b → P2-a →（视反馈）P2-b / P3**。

---

## 8. 明确不做（本期）

- ❌ 用 pi 扩展注册 `task`/`subagent` 工具（违反"不装扩展"的前提）；
- ❌ 伪造系统提示注入（RPC 做不到；写了就是欺骗）；
- ❌ 跨窗口/跨会话持久的 loop/goal（幽灵循环烧钱，且与 D1 会话模型冲突）；
- ❌ goal 自动批准写盘（与审批红线冲突）；
- ❌ 可写子代理（等审批路由做完）；
- ❌ 子代理 token/cost 的"估算值"（拿不到就显示 —，不编数字）。

---

## 9. 需要拍板的问题

1. **goal 的默认预算**：20 轮 / 200k tokens / 2h 是否合适？（Claude 用 idle check-in 3 次，我们用预算+空转双闸）
2. **loop 的默认上限**：200 次 / 24h，最小间隔 30s——是否放宽到 Claude 的 30 天？（我建议不要，桌面扩展里长跑循环风险大于收益）
3. **subagent 定义目录**：`.pi-bridge/agents/` 还是复用 `.claude/agents/`？（复用能白嫖生态，但会把两套语义混在一起）
4. **是否默认开启模型委派块**？（我建议默认关，等只读子代理跑一段时间再评估）
5. **P1 是否与 0.0.8 同版**，还是 P1-a/P1-b 各发一版？

