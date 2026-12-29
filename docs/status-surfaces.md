# 状态信息与呈现位置

pi 的 RPC 模式能用的事件与命令，暴露的状态是**有上限**的。本文件是这些状态的**唯一清单**：每一个可得数据，都在这里指定它出现在界面的哪个位置、刷新策略、以及拿不到时显示什么。

> 规则（决策 D16）：**同一份数据只有一个权威呈现位置**。其他地方只能引用或派生，不得各自计算。看到某个数字在两处不一致，就是 bug。

## 1. 三层呈现

| 层 | 位置 | 特征 | 例子 |
| --- | --- | --- | --- |
| **常驻** | 输入区动作行、状态行 | 一直在，字号小，不抢注意力 | 模型、thinking、上下文占用、费用 |
| **触发式** | 消息流内的分隔条 / 队列条 / 横幅 | 只在对应事件存在时出现 | 压缩条、重试条、扩展错误横幅 |
| **按需** | 状态抽屉（侧边栏底部抽屉）、编辑器区面板 | 用户主动展开才看到 | token 明细、进程状态、会话元信息 |

侧边栏只有 400px 宽，**常驻层最多两行**：第一行是输入区动作行的模型与 thinking，第二行是状态行的上下文与费用。再多就挪进抽屉。

## 2. 数据总表

| # | 数据 | 来源 | 刷新时机 | 呈现位置 | 缺失 / 降级 |
| --- | --- | --- | --- | --- | --- |
| 1 | 会话名 | `get_state.sessionName`、`session_info_changed` | 事件驱动 | 状态抽屉（按需）；侧边栏首行不再占用 | 未命名显示 `未命名会话` |
| 2 | 会话 id / 文件 | `get_state.sessionId` / `sessionFile` | 握手、切换、fork | 状态抽屉 | 不显示 |
| 3 | 模型（`id` `name` `provider` `contextWindow` `maxTokens` `cost` `reasoning` `input`） | `get_state.model`、`get_available_models` | 握手、`set_model`、`cycle_model` | 输入区动作行的模型下拉（D20）；完整信息进 tooltip 与状态抽屉 | 无模型时下拉显示「未选择模型」；无可用模型时禁用 |
| 4 | thinking 等级 | `get_state.thinkingLevel`、`thinking_level_changed`、`get_available_thinking_levels` | 事件驱动 | 输入区动作行的 thinking 下拉（D20） | 只支持 `off` 时下拉禁用并提示「该模型不支持推理等级」 |
| 5 | 运行态（工作中 / 等待输入） | `run` 状态（`agent_start` / `agent_settled` / 对话框队列） | 事件驱动 | **输入框上方 working 行**（spinner/静态圆点 + 两态文案，权威位置，T30）+ 输入框下方状态行的状态点 + 发送按钮变「停止」 | 不展示阶段/工具名/时长；连接未就绪时不渲染；无定时器 |
| 6 | 队列（steering / followUp） | `queue_update`、`get_state.pendingMessageCount` | 事件驱动 | 队列条：**逐条列出全部排队消息**（steering 在前、followUp 在后，每行带标签，超过 5 行在列表内滚动），头部是分组计数 + 清空；运行结束后消失 | 为空时不渲染队列条 |
| 7 | 消息数 / 待处理数 | `get_state.messageCount` / `pendingMessageCount` | 握手、`agent_settled` | 状态抽屉；历史列表行 | 显示 `—` |
| 8 | token 汇总（`input` `output` `cacheRead` `cacheWrite` `total`） | `get_session_stats.tokens` | `agent_settled` + 2s 节流 | 状态行 tooltip、状态抽屉明细 | 未产生用量时不显示 |
| 9 | 费用 | `get_session_stats.cost` | 同上 | 状态行（`$0.07`，两位小数） | `—` |
| 10 | 上下文占用（`tokens` `contextWindow` `percent`） | `get_session_stats.contextUsage` | 同上 | **输入框下方状态行**：环形图标 + `used/window`（`205k/1M`）；≥70% 警告、≥90% 危险色，tooltip 显示百分比 | 压缩后可能为 `null` → `—/1M`，不得显示 0% |
| 11 | 单条消息用量 | `message_end.message.usage` | 消息落定 | 助手消息脚注（悬停显示 input/output/cache） | 不显示 |
| 12 | 工具耗时 | `tool_execution_end.durationMs` | 工具结束 | 工具卡片右侧（`1.8s`） | 未执行时显示 `—` |
| 13 | 工具调用 / 结果数 | `get_session_stats.toolCalls` / `toolResults` | `agent_settled` | 状态抽屉 | `—` |
| 14 | 压缩结果（`reason` `tokensBefore` `estimatedTokensAfter`） | `compaction_start/end` | 事件驱动 | 流内分隔条（`150k → 32k`）+ 抽屉「上次压缩」 | 失败时红条显示 `errorMessage` |
| 15 | 自动重试（`attempt` `maxAttempts` `delayMs` `errorMessage`） | `auto_retry_start/end` | 事件驱动 | 重试条（含倒计时）+ 头部状态点转黄 | 重试失败时红条 + `finalError`；**重试一跑起来或本轮结束立即消失**（`agent_start` / `auto_retry_end` / `agent_settled` / `message_start` 任一到达即清，T42） |
| 16 | 中止标记 | `agent_settled.aborted`、`message.stopReason:"aborted"` | 事件驱动 | 消息块标记「已中止」+ 分隔条 | — |
| 17 | 扩展错误 | `extension_error` | 事件驱动 | **流内错误块**（属于这一轮对话的记录，按 §6.3 允许出现在流里）+ OutputChannel 详情 | 每次一条，不合并（错误内容不同，合并会丢信息） |
| 18 | 可用命令 | `get_commands` | 握手、`/reload` 后 | `/` 补全弹层；抽屉「已加载资源」 | 空数组或查询无结果 → 不弹层、不提示（T244 决策 B） |
| 19 | 能力探测（模型/thinking/命令/guard） | 握手时并发拉取 | 握手、进程重启 | 设置面板对应控件的可用性；状态抽屉「能力」 | 缺失即禁用控件，不弹错误 |
| 20 | 待审批提案数 | 审批服务 | 事件驱动 | VS Code 视图标题栏 badge（`view.badge`）+ 状态栏 | 0 时不显示徽标 |
| 21 | 扩展对话框队列长度 | 扩展 UI 队列 | 事件驱动 | 内联卡片「还有 N 个待处理」+ 视图标题栏 badge | 1 个时不显示 |
| 22 | 进程状态（pid、重启次数、空闲回收倒计时） | supervisor | 状态变化 | 状态栏 tooltip + 状态抽屉「进程」 | 未启动时显示「未启动」 |
| 23 | pi 版本 / 模式 | 握手时 `--version` 探测、stderr 首行 | 握手 | 状态抽屉「关于」 | 探测失败显示「未知」 |
| 24 | 工作区信任 | `workspace.isTrusted` | 变化时 | 顶部黄条 + 只读模式提示 | — |
| 25 | 设置生效层（L1/C/L2/L3） | 配置读取 | 变更时 | 设置面板标签 | — |
| 27 | 运行环境（本地 / `SSH: host` / devcontainer） | `vscode.env.remoteName` | 会话创建、切换 | 状态抽屉「环境」行 | 本地时显示 `本地` |
| 28 | 目标（`/pi-goal` objective、`rounds/maxRounds`、状态、`reason`、`stalls`） | 宿主状态机（`goal.ts` + `session.ts`）+ 评审进程 | 设置 / 续跑 / 评审判定 / 暂停 / 达成时 | **消息流上方的目标横幅**（权威位置：objective、状态、轮次、暂停/继续/清除；`reason` 在 tooltip）；kickoff/续跑消息折叠成一行 | 仅在 `piBridge.goalEnabled` 开启时有目标可渲染；暂停/完成时状态与 `reason` 由评审或预算写入；宿主重启只暂停不自动续跑 |
| 29 | 子代理任务（任务、角色、状态、耗时、输出、执行过程） | 宿主 `/pi-agent` 或 pi 内 `pi_subagent` 工具 spawn 的 `pi --mode rpc` 子进程（事件流） | 启动 / 工具步骤（运行中约 250ms 节流刷新）/ 结束 / 取消时 | **消息流里的子代理卡片**（权威位置，保留在流里）；`/pi-agent` 与 `pi_subagent` 卡片都可展开"执行过程" | 无任务不渲染；失败有独立「失败原因」行；超时/取消有明确状态 |
| 26 | 审批模式（写盘 / shell / 其它） | 配置读取（`piBridge.editApproval` / `bashApproval` / `otherApproval`） | 变更时 | **输入框上方的快捷条**（权威可写位置，T26）+ 状态抽屉「审批」区（只读汇总） | 快捷条与设置页读写同一组枚举；`autoApprove` 档高亮；卡片侧由「自动应用」chip 体现已生效 |
| 30 | 当前会话的系统提示词（replay 后的完整文本 + 分段：preamble/tools/rules/docs/project_context/skills/cwd…） | RPC `get_messages` 的**当前上下文** + 宿主 replay（D31；不读文件、不新增 RPC） | 打开面板时拉一次；面板上的「刷新」显式重拉 | **编辑器区的系统提示词面板**（权威位置，只读；视图标题栏 `navigation@4` / 命令面板进入；**换会话/切分支即关闭**，数据是打开或刷新那一刻的快照） | 无会话 / 无消息 / 无 system 消息 / 拉取失败各自给可操作文案；不猜造内容 |

## 3. 刷新与节流

| 数据 | 策略 |
| --- | --- |
| 事件驱动的状态（5、6、14、15、16、17、20、21）与配置型状态（26） | 收到事件/配置变更立即更新，不轮询 |
| `get_session_stats`（8、9、10、13） | `agent_settled` 后刷新一次；运行中每 2s 最多一次；不得在 `message_update` 上触发 |
| `get_state`（1–7） | 握手、会话切换、`agent_settled`、`thinking_level_changed` 时刷新；不做定时轮询 |
| 进程状态（22） | supervisor 主动推送，UI 只订阅 |
| 能力探测（19） | 每个进程生命周期内只探测一次，缓存到进程销毁 |

**禁止**：任何 UI 组件自己发起 RPC 读取。所有读取经过 `SessionViewModel`，组件只消费 VM。

## 4. 数字与文案格式

| 类型 | 规则 | 示例 |
| --- | --- | --- |
| token | ≥ 1000 用 `k`，≥ 1e6 用 `M`，保留一位小数 | `3.1k`、`1.2M` |
| 费用 | 两位小数；< 0.01 但非零显示 `<0.01` | `$0.07`、`<0.01` |
| 百分比 | 整数；`<70` 常规色，`70–89` 警告色，`≥90` 危险色 | `32%`、`86%` |
| 耗时 | < 1s 显示毫秒；否则一位小数秒 | `840ms`、`1.8s` |
| 时间 | 相对时间（`2 分钟前`），> 7 天显示日期 | `2 分钟前`、`2025-03-04` |
| 空值 | 统一 `—`，不显示 `0` 冒充数据 | `context —` |

数字一律 `font-variant-numeric: tabular-nums`，避免刷新时宽度跳动。

## 5. 刻意不呈现的东西

| 数据 | 为什么不显示 |
| --- | --- |
| 原始 JSONL 记录流 | 只进 OutputChannel，界面展示会淹没信息 |
| `thinkingSignature` / `thoughtSignature` | 不透明字段，展示无意义且可能含 provider 内部数据 |
| 每个工具调用的完整参数 JSON | 默认折叠，仅在「原始参数」里按需展开 |
| 内部重试的每一次失败堆栈 | 只保留最后一次 `finalError` |
| token 的 `cacheWrite1h` 子集 | 太细，需要时在抽屉明细里看 |

## 6. 与原型图的对应

| 呈现位置 | 原型 |
| --- | --- |
| 视图标题栏（会话名/菜单）、输入区动作行（模型/thinking）、输入框下方状态行（上下文图标 + used/window） | `chat-main.*.svg` ①⑥⑧ |
| 队列条、压缩条、重试条 | `chat-main.*.svg` ⑤（队列）、折叠分隔条 |
| 状态抽屉、扩展对话框队列、widget 行、消息流系统提示行 | `extension-ui.*.svg` |
| VS Code 原生通知（`notify` / `report` / 完成通知；非错误自动消失） | 宿主 UI，不在侧边栏原型内 |
| 待审批徽标、审批状态 | `chat-main.*.svg` ③、`diff-review.*.svg` ② |
| 会话统计、上下文条 | `history-fork.*.svg` ⑥ |
| 能力与设置的生效层 | `settings.*.svg` ②③④⑥ |
