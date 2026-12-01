# 提案：`/goal` 与 Subagents（命令注入 pi，不装任何 pi 扩展）

> 状态：**待评审**（未写代码）。本文只做可行性与方案分析。
> 本轮变更：**排除 `/loop`**；`/goal` 的预算改为**参考 opencode 的 `steps` 语义**；
> 新增硬性要求：**两个命令都要注入 pi 进程，Pi Bridge 通过 `get_commands` 获取**。
> 红线：**绝对不为 pi 安装这两个功能对应的任何 extension**（见 §6 逐条核对）。

---

## 0. 结论摘要

| 问题 | 结论 |
| --- | --- |
| 能否把 `/goal`、`/agent` 注入 pi 进程、让 `get_commands` 返回？ | **能，已用真实 pi 1.7.0 探针验证**：把 **prompt 模板（Markdown）** 写进 pi 的 prompts 目录即可（`source: "prompt"`）。 |
| 是否需要装 pi 扩展？ | **不需要，也不做**。注入的是**资源文件（Markdown）**，没有任何 JS 进 pi；`get_commands` 的 `source` 会是 `prompt`，不是 `extension`。 |
| `--prompt-template <path>` 能用吗？ | **不能**：1.7.0 的 RPC 模式下该参数不会出现在 `get_commands`（已探针验证），所以只能走 prompts 目录或 settings 的 `prompts`。 |
| `/goal` 的预算 | 按 opencode 的 `steps` 语义：**只限轮数**，到最后一轮**移除工具并要求文字总结**；不设 token/时间硬闸（token 只做展示）。 |
| Subagents 怎么做 | 宿主起**一次性子进程** `pi --print --tools <只读集合>`，报告回填父会话卡片；v1 只读。 |

**一句话**：这两个功能都能在不装扩展的前提下做到"命令由 pi 提供、界面由 Pi Bridge 渲染和执行"，
代价是**要往 pi 的 prompts 目录写两个 Markdown 文件**，需要开关、冲突处理与清理策略。

### 0.1 为什么要写这个 Markdown？（直接回答）

`get_commands` 的返回**由 pi 自己拼装**，只有三个来源：

```js
// pi 源码：rpc-mode.js 的 get_commands
1. extensionRunner.getRegisteredCommands()  → source: "extension"   ← 需要扩展（红线禁止）
2. resourceLoader.getPrompts()              → source: "prompt"      ← 就是 prompts 目录里的 .md
3. resourceLoader.getSkills()               → source: "skill"       ← 技能，命令名是 /skill:xxx
```

也就是说：**没有扩展的前提下，"pi 自己知道 `/pi-goal` 存在"的唯一办法，就是 pi 的 prompts 目录里有一个
`pi-goal.md`**。文件内容只是 prompt 文本（无代码、无 JS）：

- Pi Bridge 在用户输入时按名字**拦截**，不把它发给 pi → 模板不会被展开，真正执行的是宿主状态机；
- 如果别的客户端（pi TUI / 别的 RPC 客户端）执行了它，展开结果只是一句"请用 Pi Bridge 面板"，
  不会误改文件、不会烧 token；
- 它同时也是"命令清单"的唯一真源：删掉文件 → `get_commands` 里就没有 `/pi-goal` → 我们的补全里也没有。

替代通道都试过并排除（实测，见 §2.2）：`--prompt-template` 在 RPC 下不出现；改 `settings.json` 的
`prompts` 也是改用户配置（侵入性更大）；`source: "extension"` 必须真扩展（红线）。

---

## 1. 上游定义（本轮核对过）

### 1.1 Claude Code `/goal`（本需求的原型）

- 设置一个**完成条件**，跨轮持续工作直到满足；交互模式、`-p`、Remote Control 都支持；
- 界面上有 overlay 实时显示 **elapsed / turns / tokens**；
- 空闲会话对长跑后台任务的 check-in 上限 **3 次**（用户下一条消息再给 3 次）。

### 1.2 opencode 的 `steps`（本需求预算的参考）

- `steps`：**正数，最大模型步数**；到达最后一步时 **opencode 移除工具并要求模型用文字总结**；**新的用户输入会重置额度**；
- 文档没有给默认值，也没有 token/时间预算。

→ 因此 `/pi-goal` 的预算改为：

- **默认不限步数**（`steps = 0` 表示不限）：由用户/模型产生停止信号；
- 可设上限：`/pi-goal --steps 10 …`（单次目标）或设置项 `piBridge.goalMaxSteps`（默认 `0`）；
- 到达上限那一步时（我们无法真的移除工具）用 prompt 明确要求"本轮不调用工具，只输出总结"；
- token/耗时只展示，不阻断。

### 1.3 `/loop`

按你的要求**本期不做**，本文不再展开（原分析见 git 历史）。

---

## 2. 能力边界（含探针结果）

### 2.1 已验证可用

| 能力 | 探针结果 |
| --- | --- |
| `get_commands` 列出 **用户级 prompt 模板** | ✅ 把 `pi-bridge-probe.md` 放进 `~/.pi/agent/prompts/` 后，返回 `{name:"pi-bridge-probe", source:"prompt", sourceInfo.scope:"user"}` |
| `get_commands` 列出 **项目级 prompt 模板** | ✅ 放进 `<cwd>/.pi/prompts/` 且以 `-a`（信任项目）启动时返回，`scope:"project"` |
| `--append-system-prompt` 在 RPC 模式被接受 | ✅ 启动不报错（可用于注入**静态协议约定**） |
| `pi --print --tools ...`（一次性子进程） | ✅ CLI 支持（子代理执行方式） |
| `get_last_assistant_text` | ✅ RPC 有该命令（goal 判定不用抠事件流） |

### 2.2 已验证不可用 / 不存在

| 项 | 结论 |
| --- | --- |
| `--prompt-template <path>` 在 RPC 下 | ❌ 不进入 `get_commands`（1.7.0 实测，1 个文件/目录都试过） |
| 注入/修改**系统提示**（无扩展） | ❌ RPC 无此命令；只有扩展的 `before_agent_start` 能做（不在本需求范围） |
| 运行中注册新工具 | ❌ 同上 |
| 给模型一个真 `subagent` 工具 | ❌ 做不到；只能宿主编排（§5） |

---

## 3. 命令注入方案（本轮核心）

### 3.1 先摆结论：这条需求与"零侵入"互斥

> **2026-12-02 更新**：用户明确"不接受任何侵入方式"（不写 pi 目录、不改 settings.json、不装扩展）。
> 在这个前提下，**"命令注入 pi 进程、由 `get_commands` 返回"无法成立**——已逐条验证：

| 通道 | 是否进 `get_commands` | 侵入性 | 结论 |
| --- | --- | --- | --- |
| 用户级 `<agentDir>/prompts/*.md` | ✅ 实测 | 写用户 pi 配置目录 | ❌ 用户不接受 |
| 项目级 `<repo>/.pi/prompts/*.md`（`-a`） | ✅ 实测 | 改用户仓库 | ❌ 用户不接受 |
| `settings.json` 的 `prompts: string[]` | ✅（需重启） | 改用户 settings.json | ❌ 用户不接受 |
| `--prompt-template <path>` 启动参数 | ❌ **RPC 模式下实测不进 `get_commands`** | 零侵入 | ❌ 通道不存在 |
| pi 扩展注册命令（`source: "extension"`） | ✅ | 装扩展 | ❌ 红线 |
| pi package（含 prompts） | ✅ | `pi install` | ❌ 侵入 |

`get_commands` 的拼装逻辑（pi 源码 `rpc-mode.js`）只有三类来源：**extension runner / prompt 模板 / skills**。
没有扩展、也不写资源文件，pi 进程里就**不存在** `/pi-goal` 这个命令，`get_commands` 自然无从返回。

### 3.2 替代方案：命令由 Pi Bridge 自己声明（零侵入）

| 项 | 做法 |
| --- | --- |
| 命令清单来源 | 宿主自己的命令注册表（与 `get_commands` **合并展示**，各自带来源徽标：`pi` / `Pi Bridge`） |
| 执行 | 用户输入 `/pi-goal` / `/pi-agent` → 宿主直接分派到状态机，不发给 pi |
| 与 `get_commands` 的关系 | 启动/切换会话时仍照旧拉取 `get_commands`；遇到同名命令时**以 pi 的为准**并提示冲突（避免我们盖掉用户已有命令） |
| 对其它客户端的可见性 | ❌ 看不见（pi TUI / 别的 RPC 客户端没有这两个命令） |
| 协议/契约影响 | 需要在 `docs/ui-and-state.md §4.1`（输入）与 `status-surfaces` 里记录：**这两个是 Pi Bridge 本地命令，不是 pi 命令**（诚实优先；RPC 铁律不变） |
| 未来升级 | 若 pi 后续提供"非侵入式命令注册"（或 `--prompt-template` 在 RPC 下生效），再切回真正的 pi 命令，宿主逻辑不变 |

**代价**：命令只在本扩展内可用，不进入 pi 生态（`get_commands`/TUI 都看不到）。**收益**：零侵入、零副作用、卸载即消失。

### 3.3 如果你要"pi 也能看到"，那就必须在下面二者中选一个

1. 放宽"零侵入"：允许写**两个带 marker 的 Markdown** 到 `<agentDir>/prompts/`（可开关、可清理，最容易）；
2. 装一个只注册命令、不做任何拦截的 pi 扩展（与红线冲突，不推荐）。

两样都不接受 → 只能接受"命令在 Pi Bridge 内"。

### 3.2 写入规则（必须写进实现约束）

- 目标目录：`<agentDir>/prompts/`，`agentDir` 取值顺序 = `piBridge.agentDir` → `PI_CODING_AGENT_DIR` → `~/.pi/agent`（与现有启动参数一致）；
- 文件名：`pi-goal.md`、`pi-agent.md`（**命名空间前缀**，避免与用户的 `goal.md` 冲突；如果你坚持要 `/goal`，则需先检测冲突再退让）；
- 文件头写 marker：

  ```markdown
  ---
  description: Pi Bridge: 设置完成条件并自动续跑
  argument-hint: "<完成条件>"
  ---
  <!-- pi-bridge:managed v=0.0.8 — 由 Pi Bridge 生成，改动会被覆盖 -->
  PI_BRIDGE_HOST_COMMAND=goal ${@}
  这条命令由 Pi Bridge 面板执行；在其它客户端里运行时，请回复：
  「/pi-goal 由 Pi Bridge 面板处理」。
  ```

- 写入前比对内容哈希，**相同就不写**（避免每次激活都改文件时间）；内容变化才覆盖；
- `piBridge.injectPiCommands`（C 层，默认 **true**）：关闭时删除本扩展写入的（只删带 marker 的）文件；
- **绝不覆盖**同名但无 marker 的文件：检测到冲突就改用 `pi-goal.md` 并在 Output 记录一条（不弹窗）；
- 生效时机：prompt 模板在**进程启动时**加载，所以注入发生在 spawn 之前；已运行的会话需要**重启会话**后才看到新命令（在 UI 上提示一次）；
- 清理：`deactivate()` 尽力删除（若失败，文档给出 `~/.pi/agent/prompts/pi-*.md` 的手工路径）。

### 3.3 执行路径：pi 只负责"声明"，Pi Bridge 负责"执行"

```text
spawn 前：写模板 → pi 启动 → get_commands 返回 pi-goal / pi-agent（source: prompt）
用户输入 /pi-goal <条件>
  → host 在"本地命令分派"里按名字命中（名字来自 get_commands 缓存，符合"插件通过 get_commands 获取"）
  → 不发给 pi（模板不会被展开）
  → goal 状态机开始（§4）
```

- 零侵入方案下不存在"其它客户端"问题：命令只在本扩展内存在，pi 侧完全不知情（§3.2）。

### 3.4 命名决策（需要你拍板）

| 选项 | 好处 | 代价 |
| --- | --- | --- |
| `/pi-goal`、`/pi-agent`（推荐） | 零冲突、来源一目了然 | 比 `/goal` 长 |
| `/goal`、`/agent` | 与上游一致 | 可能与用户已有模板冲突，需要退让逻辑 |

---

## 4. `/goal` 设计（opencode `steps` 预算）

### 4.1 行为

```text
/pi-goal 让 npm test 全绿
/pi-goal --steps 10 把 README 的安装章节补齐
/pi-goal stop        # 暂停
/pi-goal             # 查看当前目标/轮次/token 增量
```

- 顶部 **goal 横幅**：目标文本 + `第 3/10 步` + 已用时间 + token 增量 + [暂停][停止]；
- 每轮 `agent_settled` 后判定：
  1. 达到 `steps` 上限 → **停止**（不标记达成，保持"未完成"状态），最后一步 prompt 会明确"本轮禁止调用工具，只输出总结与未完成项"；
  2. `get_last_assistant_text` 含 `<goal-met>…</goal-met>` → **达成**，写总结；
  3. 连续 3 步无任何工具调用 → 暂停（对齐 Claude 的 idle check-in 思路，标为可选开关）；
- 未达成 → 发可见续跑 prompt：`[pi-goal 第 N 步] 继续推进：<条件>；上次结论：<note>`；
- user 的普通消息**不打断** goal，但会消耗一步；`Esc` = 暂停当前 goal（不静默续跑）；
- 进程崩溃/切换会话 → 暂停（不跨会话）。

### 4.2 数据模型

```ts
interface GoalState {
  id: string;
  text: string;
  steps: number;      // 上限，0 = 不限（默认）
  used: number;       // 已用步数（含中断后继续）
  startedAt: number;
  tokensAtStart: number;   // 只用于展示增量
  idleSteps: number;       // 连续无工具调用
  status: "active" | "paused" | "achieved" | "step-limit" | "aborted";
  lastNote?: string;
}
```

### 4.3 与审批的关系

- **不自动批准任何写盘**：goal 只自动"继续对话"，`edit`/`write`/危险 shell 仍走现有审批；
- 某一步被用户拒绝 → goal **暂停**并说明原因（不重试，避免"你不批我就换个写法"）；
- goal 横幅与状态抽屉显示累计 token 与费用（只读展示）。

### 4.4 验收标准

- [ ] `/pi-goal 让 npm test 绿`（不设上限）→ 连续多轮直到模型给出 `<goal-met>` 或用户停止，状态不会是 `step-limit`；
- [ ] `/pi-goal --steps 3 …` → 第 3 步停止，状态 `step-limit` 且不标记达成；
- [ ] 模型输出 `<goal-met>…</goal-met>` → 状态 `achieved`、横幅转绿、给出总结；
- [ ] 最后一步 prompt 里明确"禁止调用工具"，且该轮确实没有工具调用（用假 pi 断言 prompt 文本）；
- [ ] 运行中点「暂停」→ 不再自动发 prompt；点「继续」从 `used+1` 续跑；
- [ ] `Esc` = 暂停；进程崩溃/切换会话 = 暂停；
- [ ] goal 运行中一次 `edit` 仍弹审批；拒绝后 goal 暂停而不是重试；
- [ ] 停止后无定时器、无 pending RPC、无残留 prompt 队列。

---

## 5. Subagents 设计（只读子进程）

### 5.1 定义（对齐 Claude Code / opencode 习惯）

```text
.pi-bridge/agents/*.md          # 项目级
~/<agentDir 同级>/.pi-bridge/agents/*.md   # 全局（可选，后续）
```

```markdown
---
name: reviewer
description: 只读代码审查，返回按严重度排序的问题
tools: read,grep,find,ls
model: claude-sonnet-4.5
steps: 8
---
你是严格的代码审查者：只读、不改文件，输出 JSON { issues: [{file,line,severity,message}] }。
```

- `tools` 默认 `read,grep,find,ls`（只读）；`steps` 映射到子进程的轮数（我们无法在 `--print` 里限步，实际用 `--tools` + 超时 + 提示词约束）；
- `model` 缺省继承父会话。

### 5.2 执行

```bash
pi --print --no-session --tools read,grep,find,ls --model <m> "<system prompt>\n\n任务：<task>"
```

- 一次性进程，读 stdout 作为报告；`timeout` 默认 5 分钟；输出上限 20KB（超出截断并标注）；
- **只读**：没有 `edit`/`write`，不需要审批，也就不会撞上"后台会话交互被自动取消"的问题；
- 可写子代理 v1 不做（理由见 §8）。

### 5.3 触发与结果

- 用户：`/pi-agent reviewer 看看 src/auth.ts 的过期判断`；
- 过程中在父会话流里插一张 **subagent 卡片**（名称、任务、running→ok/error、耗时、退出码），可展开看报告；
- 完成后把报告作为一条 `[pi-agent reviewer] …` 的用户消息注入父会话，**不自动发 prompt**（用户决定下一步）；
- 模型主动委派（可选，默认关）：prompt 约定块 `{"delegate":{"agent":"reviewer","task":"…"}}`，`agent_settled` 后解析；非法 JSON 当普通回答，不重试。

### 5.4 并发与预算

- 并发 ≤ 2（与 `maxIdleProcesses` 分开记账，`performance.md §1.4` 增加一行"一次性子进程 ≤2"）；
- 每张卡片可「停止」：先 SIGTERM，3s 后 SIGKILL（复用现有 supervisor 逻辑）；
- token 拿不到（`--print` 只给最终文本）→ 卡片只显示耗时与退出码，**不编造 token**。

### 5.5 验收标准

- [ ] 定义文件存在时 `/pi-agent reviewer <task>` 能启动，卡片 running→ok，报告可展开；
- [ ] 子代理只能用声明的工具：让它删文件 → 工具不存在 → 报告说明（不是静默失败）；
- [ ] 超时/非零退出 → 卡片显示失败原因，父会话不受影响；
- [ ] 并发两个 → 进程数不超过 2 + 现有会话上限；
- [ ] 取消 → 3s 内退出，卡片标 canceled；
- [ ] 定义文件路径安全：只从工作区与全局目录读，`name` 不允许 `..`/`/`（复用 `shared/safe-id`）；
- [ ] 命令来自 `get_commands`：`/pi-agent` 出现在补全里且标记为 prompt 来源；删掉模板文件后补全里消失。

---

## 6. 红线核对：会不会给 pi 装 extension？

| 检查项 | 本方案做了什么 | 是否红线 |
| --- | --- | --- |
| `pi install` / `pi update --extensions` | ❌ 不做 | ✅ 合规 |
| `-e`/`--extension` 加载 JS | ❌ 不新增（只有既有的 `pi-guard` 注入，与本次无关） | ✅ 合规 |
| 往 pi 目录写文件 | ✅ 只写 **Markdown prompt 模板**（带 marker，可开关、可清理） | ⚠️ 需你确认（这是唯一侵入点） |
| 运行 pi 子进程 | ✅ `pi --print`（subagent），与现有会话进程同源 | ✅ 合规（D1 已有进程模型） |
| `settings.json` 修改 | ❌ 不改（方案 A） | ✅ 合规 |

> **结论：可以做到"不为 pi 安装任何 extension"**。唯一副作用是"写两个 Markdown 到 pi 的 prompts 目录"，它不是扩展、不含代码、可被 `piBridge.injectPiCommands=false` 删除。若你连这个也不想接受，那"命令由 `get_commands` 提供"就无法实现（因为 `--prompt-template` 在 RPC 下不生效，已探针验证）——需要你在两者之间选一个。

---

## 7. 分期与工作量

| 期 | 内容 | 估算 |
| --- | --- | --- |
| P1 | 命令注入（写模板 + marker/哈希/冲突/开关/清理 + 启动顺序）+ `/pi-goal` 状态机（横幅、steps、续跑、暂停/停止、验收） | 3–4d |
| P2 | `/pi-agent`（定义解析、`--print` 子进程、卡片、取消、并发上限、验收） | 2–3d |
| P3（可选） | 模型委派块（默认关） | 1–1.5d |
| P4（后续） | 可写子代理（审批路由 + 归属标注） | 3–4d |

---

## 8. 明确不做

- ❌ `/loop`（本轮排除）；
- ❌ 用 pi 扩展注册命令/工具（红线）；
- ❌ 改 `settings.json` 的 `prompts`（方案 C）；
- ❌ 可写子代理（后台审批会被自动取消，需要先做审批路由）；
- ❌ token/时间硬预算（按 opencode 只限 steps；token 仅展示）；
- ❌ 跨窗口/跨会话持久化 goal；
- ❌ 编造子代理的 token/费用。

---

## 9. 待拍板

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | 命令名 | ✅ 已定：**`/pi-goal`、`/pi-agent`** |
| 2 | `/goal` 默认预算 | ✅ 已定：**默认不限**（`steps=0`），可用 `/pi-goal --steps N` 或 `piBridge.goalMaxSteps` 限定 |
| 3 | 写入位置 | ❌ 已否决：用户**不接受任何侵入**（不写 prompts 目录、不改 settings.json） |
| 4 | 命令注入方式 | ⚠️ 待确认：接受"命令由 Pi Bridge 自己声明（不进 pi、`get_commands` 看不到）"，还是放宽零侵入（§3.3） |
| 5 | 发版节奏 | 待定：P1（注入 + goal）与 P2（subagents）各发一版（0.0.8 / 0.0.9）？ |

> 无限步数下的安全网：连续 3 步无工具调用 → 暂停；用户 `/pi-goal stop`、`Esc`、断连、切会话都能停；
> 横幅常驻展示 tokens/费用，随时可见成本。
