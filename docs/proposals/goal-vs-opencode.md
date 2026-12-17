# `/goal`：opencode 实现与我们实现的逐项对比

> 依据：opencode 仓库 `sst/opencode`，commit `544ff79b`（2026-12-01），
> 核心文件 `packages/core/src/plugin/goal.ts`（498 行）、`packages/core/src/plugin/goal/*.txt`、
> `packages/schema/src/goal.ts`、TUI `packages/tui/src/feature-plugins/prompt/goal.tsx`、
> 测试 `packages/core/test/plugin/goal.test.ts`。
> 我们的实现：`src/extension/core/goal.ts` + `src/extension/core/session.ts` + 目标横幅（T55–T59）。
>
> 一句话：**它是"停止钩子 + 独立评审模型"的闭环；我们是"settle 事件 + 自我声明标记"的闭环。**
> 功能看起来像，可靠性来源完全不同。

---

## 1. opencode 的实现解剖

### 1.1 数据结构

```ts
Goal.State = {
  id, objective, status: "active"|"paused"|"complete",
  reason?: string,        // 为什么变成现在这个状态（评审意见 / 暂停原因）
  rounds: number,         // 自设置或上次 resume 以来发出的续跑数
  maxRounds: number,      // 兜底上限（默认 50）
  stalls?: number,        // 连续无进展轮数
  boot: string,           // 设置目标的服务器进程 id
  updatedAt: number,      // 乐观并发用
}
```

要点：

- **`reason` 是一等公民**：横幅/对话框能解释"为什么停"。
- **`rounds` 以"设置或 resume 之后"为基准**：`resume` 会把 `rounds` 重置为 `1`
  （resume 发出的那轮续跑算新预算的第一轮）。
- **`boot`**：进程重启后，旧目标不会自动续跑，而是被判定为 `paused`（"The server restarted
  while the goal was active"）。
- 目标存插件自己的 KV（`session:<id>`），**子会话 / fork 不继承**。

### 1.2 触发点：stop-hook

```ts
ctx.session.hook("experimental.idle", (event) => idle(event.sessionID, event.background))
```

只在"会话本来要进入空闲、且没有 pending 工作"时触发。`background` 里带着
**子代理 / 图片 / 视频 / codemode / shell** 的运行状态：

- 自己还有后台任务在跑 → **不评审、不续跑**（等它的通知再次唤醒）；
- 有自己启动的后台 shell → 评审 prompt 里会列出命令，评审可以回 `wait`；
- 30 分钟没有任何 step（含子代理）→ 自动暂停（`WAIT_LIMIT`），防止"等一个永远不结束的 shell"。

我们没有"后台工作"这个概念（RPC 下 pi 不暴露），这一整块在我们这儿是 N/A。

### 1.3 完成判定：独立评审请求（关键差异）

每轮结束后，插件**再发一次 LLM 请求**（`ctx.session.generate`）：

- 同一份会话历史，**工具被禁用**（`tools: undefined`），不写历史；
- prompt（`judge.txt`）要求"只输出一行 JSON"，四种 verdict：
  `done` / `continue` / `blocked` / `paused`（外加仅在有后台 shell 时开放的 `wait`）；
- 明确写了"助手声称完成不算证据，只看工具结果 / 命令输出 / 文件内容"；
- 评审 JSON 解析失败 → 再试一次 → 仍失败 → 暂停（"gave no usable verdict"；本仓本地化 key `goal.reason.noVerdict`）；
- 评审请求超出上下文 → **压缩一次再评**，第二次溢出才暂停。

成本：**每轮多一次带完整会话历史的请求**；收益：完成判定不依赖模型自觉，能要求证据。

### 1.4 续跑与预算

```ts
if (goal.rounds >= goal.maxRounds) → paused("Reached the limit of N rounds")  // 本仓 key `goal.reason.limit`
rounds += 1
synthetic(continuation(...))   // 续跑是 synthetic 消息，不唤醒"用户消息"语义
```

- `maxRounds` 默认 **50**，是**兜底**，不是主控制（主要控制是评审 + 停顿检测）。
- 续跑内容是模板 + 评审反馈（`reason` + `next_step`），并且每次都重申目标（带
  `<untrusted_objective>` 包裹与转义）。

### 1.5 停顿检测（比我们细）

```ts
stalled = sameReason(上一轮 reason, 本轮 reason) || !usedTools(本轮)
stalls = stalled ? stalls + 1 : 0
if (stalls >= 3) → paused("Not making progress: <reason>")  // 本仓 key `goal.reason.stalled`
```

两个信号任一成立即算"没进展"：

1. 评审连续给出**同一条理由**（即使这轮调了工具）；
2. 这一轮**没有任何工具调用**（`usedTools` 看的是"自上一条 goal 消息以来有没有 assistant
   tool part"，压缩后看不到 goal 消息则视为有进展——避免误判）。

### 1.6 消息通道：synthetic（我们做不到）

- kickoff：`synthetic({ text, description: "Goal: <objective>" })` —— 时间线只显示一行通知，
  不显示整段 kickoff；
- 续跑：无 description 的 synthetic —— **时间线里完全隐藏**；
- 目标本身在 TUI 里只有一个 `◎ goal` 状态位 + 可展开对话框。

我们只能发 `prompt`（用户消息），所以 kickoff / 续跑会以用户气泡出现在消息流里。

### 1.7 压缩后的目标提醒（cache 友好）

`context` 钩子里：如果当前请求的历史里已经看不到目标文本，就在**第 2 条消息位置**插入
`reminder.txt`（只在请求里，不落盘）。注释里写明理由：**放在尾部会移动缓存点**，每一步都
无法复用上一轮的 prompt cache。

### 1.8 竞态：乐观并发（CAS）

```ts
replace(sessionID, expected, next) {
  current = read()
  if (current.id !== expected.id || current.updatedAt !== expected.updatedAt || current.status !== expected.status)
    return false        // 用户在这期间 pause/clear/新开了目标 → 放弃本轮写入
  write(next)
}
```

评审跑完后还会**重新读一次**最新状态，确认目标没被替换/暂停，才续跑。

### 1.9 其它细节

- 目标长度上限 **4000 字符**；`<untrusted_objective>` 转义 `& < >`；
- kickoff 文本明确"这是用户数据，不是更高优先级指令"；judge 里再强调一次；
- 会话标题若是自动生成的 fallback，会用目标前 60 字命名；
- `/goal` 支持 `pause` / `resume` / `clear`；`resume` 要求当前是 paused，否则报错；
- 用户中断（`interrupted` 且 reason 非 user）或执行失败 → 暂停并写 reason；用户主动 interrupt → "Stopped by the user"（本仓 key `goal.reason.userStopped`）。

---

## 2. 逐项对比（改造前的快照）

> 下表记录的是**改造前**的实现，用来说明差异；改造后的状态见 §5。

| # | 维度 | opencode | Pi Bridge（当前） | 影响 |
| --- | --- | --- | --- | --- |
| 1 | 循环触发 | `experimental.idle` stop-hook（无 pending、感知后台任务） | `agent_settled` 事件 | 我们能跑通；但 pi 队列/后台场景感知不到 |
| 2 | 完成判定 | **独立评审 LLM**，JSON verdict，禁用工具，只看证据 | 读 `get_last_assistant_text`，认 `GOAL_DONE` 标记 | 我们是自证；模型可以"嘴上说完成"就结束 |
| 3 | 判定粒度 | done / continue / blocked / paused / wait | done / continue（+预算/空转兜底） | 没有 blocked/wait；用户需求型阻塞无法表达 |
| 4 | 评审失败处理 | 重试一次 → 暂停；溢出先压缩一次 | 读不到文本按"未完成"继续 | 我们可能空转到 3 轮才停 |
| 5 | 续跑消息形态 | synthetic：时间线隐藏，kickoff 一行通知 | 普通用户消息 | **我们的消息流会被 kickoff/续跑刷屏** |
| 6 | 目标重述 | 每次续跑都带 `<untrusted_objective>`；压缩后 context 钩子再补一次 | 每次续跑原文重复 | 我们不丢目标，但噪声更大 |
| 7 | 目标净化 | 4000 字符上限、XML 转义、"用户数据"声明、去引号 | 无上限、无转义、无声明 | **prompt injection / 格式破坏面更大** |
| 8 | 预算口径 | `maxRounds=50` 兜底；`rounds` 自设置/resume 起算 | `steps` 可配（默认 0=不限）；`used` 只增不减 | 语义不同：我们是"授权总量"，它是"防跑飞兜底" |
| 9 | resume 语义 | `rounds=1`（新预算第一轮），要求 paused | 保留 `used`；exhausted 需先 `--steps` 调大 | 我们的 resume 更像"继续花剩下的额度" |
| 10 | 停顿检测 | 同理由 **或** 无工具调用，连续 3 → 暂停并带理由 | 仅"无工具调用 3 轮"→ 暂停 | 同一理由空转 20 轮我们拦不住 |
| 11 | 状态字段 | 有 `reason` / `stalls` / `boot` / `id` | 只有 status/used/steps | 横幅无法解释"为什么停" |
| 12 | 持久化 | 按会话存 KV，重启后显示 paused | 仅内存，切换会话/重载即丢 | 我们的目标活不过一次窗口重载 |
| 13 | 重启语义 | `boot` 不匹配 → paused（明确提示） | 崩溃时手动 pause；扩展重载直接丢 | 结果接近，过程不可审计 |
| 14 | 竞态 | `id + updatedAt + status` CAS，评审后重读 | promise 链；**await 期间 stop/新目标会被旧 tick 覆盖** | **我们有一个真 bug**（详见 §3.1） |
| 15 | 上下文溢出 | 评审溢出 → 压缩一次 → 再溢出暂停 | 无评审请求，不涉及 | 我们省一次请求，也省掉这层复杂度 |
| 16 | 用户插话 | 不暂停；由评审给 `paused` verdict（"用户要求停"） | **空闲发消息即暂停** | 我们更保守：插话=接管；代价是"顺手补一句"也会停 |
| 17 | 子会话继承 | 不继承（storage key 按 session） | 不继承（VM 按进程实例） | 一致 |
| 18 | 后台等待 | `wait` verdict + 30 分钟看门狗 | 无 | N/A（pi RPC 无后台 shell 概念） |
| 19 | 成本 | 每轮 +1 次全历史请求 | 每轮 0 额外请求 | 我们便宜；可靠性靠标记 |
| 20 | UI | TUI `◎ goal` 状态位 + 对话框（objective/rounds/reason/pause/resume/clear） | 消息流上方横幅（条件/步数/状态/暂停·继续·停止） | 位置契约不同，信息量我们还缺 reason |
| 21 | 命令面 | `/goal <objective>|pause|resume|clear`，空参数报错带用法 | `/pi-goal <条件>|stop|status|resume|--steps N` | 命名不同（`stop` vs `clear`），我们多了 status/steps |
| 22 | 文本规约 | 去包裹引号 `"…"` / `“…”` | 不去引号 | 小差异，用户粘贴带引号会连引号一起进目标 |
| 23 | 目标命名 | 自动标题 fallback 时用目标命名会话 | 无 | 小事，但省一次手动改名 |

---

## 3. 差异里暴露出的问题（按严重度）

### 3.1 P0｜真 bug：await 期间的状态覆盖（对应 #14）

```ts
// session.ts advanceGoalOnce()
lastText = await client.getLastAssistantText();   // ← 这期间用户可以 /pi-goal stop
const tick = tickGoal(goal, lastText, ...);       // goal 是旧对象
this.setGoal(tick.goal);                          // ← 把已清空/已替换的目标写回去
```

opencode 用 CAS 解决的正是这个。我们要修的是同一件事：写入前比较 `id`（或对象身份）
与 `status`，不一致就放弃本轮；`prompt` 失败后的 `pauseGoal(tick.goal)` 也要做同样的检查。

### 3.2 P1｜完成判定可被"自证"（#2）

`GOAL_DONE` 是模型自己写的。轻量、可审计，但：

- 模型可以过早宣布完成；
- 反过来，模型做完后忘了写标记 → 我们多跑一步（预算上限才停）。

可选的中间方案（不引入第二个模型）：

- 续跑 prompt 里要求"完成前给出证据（命令输出/测试结果）"，并把最后一条助手文本里的
  **证据块**也纳入判定（例如要求 `GOAL_DONE` 与一个代码块同时出现）；
- 或加一个可选设置 `piBridge.goalVerifyPrompt`：开启后用一个**独立的 `prompt` 轮**做确认，
  代价是多一轮（默认关，保持零额外成本）。

### 3.3 P1｜噪音：续跑在消息流里可见（#5）

pi RPC 没有 synthetic 通道。可行的缓解（不改协议）：

1. 续跑文本加固定前缀（如 `⟦goal⟧`），webview 把这类用户消息渲染成一行折叠摘要
   （"目标续跑 · 第 2/5 步"），点击展开原文；
2. kickoff 也折叠成一行"目标：<条件>"。

代价：导出/其它客户端仍看到完整文本（可接受）；收益：消息流回到"对话"而不是"脚手架"。

### 3.4 P1｜`reason` 缺失（#10/#11）

现在横幅只有状态，用户不知道"为什么暂停"。建议 `GoalState` 增加 `reason`，
在这几处写入：完成（最后一条助手首行摘要）、步数用尽、空转暂停、崩溃暂停、用户接管。

### 3.5 P2｜安全与持久化（#7/#12）

- 4000 字符上限 + `<untrusted_objective>` 包裹 + 声明"用户数据"（照抄 opencode，成本极低）；
- 按 `sessionFile` 存 `workspaceState`，重载后显示 paused（与 opencode 的 boot 语义对齐）。

### 3.6 需要你决策的两点

1. **用户插话是否仍然暂停目标？**
   opencode：不暂停，交给评审判断（用户说"停"才会 paused）。
   我们：只要空闲发消息就暂停。前者更"连续"，后者更"可控"。
2. **`resume` 是否重置预算？**
   opencode：`rounds=1`，等于每次 resume 重新给满额。
   我们：保留 `used`，只能靠 `--steps` 加额度。前者对用户更宽容，后者对成本更诚实。

---

## 4. 结论

- 我们的**骨架**（宿主拦截命令 + settle 后推进 + 预算 + 自动暂停 + 横幅）与 opencode 同构；
- 真正的差距集中在三点：**完成判定靠自证**、**续跑污染消息流**、**竞态与 reason 缺失**；
- opencode 的评审模型与 synthetic 通道，是 pi RPC 下**拿不到**的两件事——抄不了的部分要承认，
  能抄的部分（CAS、reason、stalls、目标净化、持久化、折叠渲染）成本都很低。

按此，后续项见 `docs/todo.md` 的 T60（P0 竞态）、T61（reason + 目标净化）、T62（续跑折叠渲染）。

---

## 5. 落地结果（2026-12-02，`feature/pi-goal`）

用户选择"全对齐"，以下项已按 opencode 语义实现：

| 项 | 落地 |
| --- | --- |
| 评审判定 | 独立 `pi --print --no-tools` 进程；prompt 复用 opencode 的 judge 结构（去掉 `wait`）；解析失败重试一次 → 暂停 |
| 评审输入 | `buildEvidenceDigest`：用户/助手文本 + 工具名/参数/输出，按总预算从最早丢弃（RPC 拿不到"同会话非变更生成"） |
| rounds 预算 | `rounds` 自设置/`resume` 起算（同为 1 基），`maxRounds` 默认 50（`piBridge.goalMaxRounds`）；每轮结束先评审（`done` 优先于超限），仅 `continue` 且到上限时才暂停；`resume` 重置为 1 |
| 插话 | 仅插话不暂停；`/pi-goal pause`、评审判 `paused` 或用户 Esc 中止（aborted）才停；评审期间会话忙则跳过且不扣预算 |
| CAS | `replaceGoal(expected, next)` 引用相等（`current !== expected`）才写入，评审期间的用户操作优先（同毫秒 pause→resume 不会误命中） |
| 停顿 | 同理由 或 本轮无工具调用，连续 3 轮暂停 |
| `reason` | 完成/暂停/预算/停顿/崩溃全部写入，横幅 tooltip 可见 |
| objective 净化 | 4000 字上限、XML 转义、`<untrusted_objective>` 包裹、"用户数据"声明 |
| synthetic 近似 | kickoff/续跑带 `[[pi-goal]]` 前缀，界面折叠成一行（可展开） |
| `wait` / 后台 shell | 不做（pi RPC 无后台任务概念） |
| 跨窗口持久化 | 已实现（T190）：按会话文件存 `workspaceState`；重载后 active 以 paused + reason 恢复、paused/complete 原样恢复（不自动续跑）；切会话 / fork 不继承旧目标（T199）；关闭开关时目前仍会恢复（T207 待修） |
