# 0.0.18 全量评审记录

范围：全量静态 code review（`src/` 全部代码，按 5 个分片并行审查；分片 1 为 `/pi-goal`
端到端专项，重点是「目标是否能循环续跑到达成」）。审查角色 `reviewer`（只读 subagent）。
评审结论已逐项登记到 `docs/todo.md` §1.45（批次四十六，T196–T242）。

> 处理原则：一次只修一个问题；每个修复独立提交（中文提交信息、提交前四道门 + 只读
> subagent 只针对本次修复 review、提交后立即 push）；需要人工手操验证的问题不在本轮处理。

## 一、`/pi-goal` 专项（是否真的能循环到达成）

结论：主路径能转起来（kickoff → `agent_settled` → 独立评审 → continue → 续跑 → done），
但有 1 个 P1 断链：预算前置检查把最后一轮的产出判成"超限"，即使那一轮已经达成目标也
永远不会被评审（`resume` + `maxRounds=1` 时目标不可能被判定为完成）。

| 级别 | T | file:line | 问题 |
| --- | --- | --- | --- |
| P1 | T196 | `src/extension/core/session.ts:548-553` | 评审**之前**就 `rounds >= maxRounds` 直接暂停，最后一轮永不评审；`start` 的 `rounds=0` 与 `resume` 的 `rounds=1` 口径不对称（`maxRounds=1` 时 start 跑 2 轮、resume 跑 1 轮） |
| P2 | T197 | `src/extension/core/session.ts:579-582` | 评审后 `run !== "idle"` 把 `aborted` 当忙（`blocksIdleCommand` 视其为空闲），目标永久卡 active；且 `replaceGoal` 已提前扣掉 `rounds/stalls`，没发续跑 = 白烧预算 |
| P2 | T198 | `src/extension/core/session.ts:532-541` | `goalQueue` 不去重、不校验运行态：评审期间用户插话 → 同一份证据被二次评审、轮次/停顿双计，甚至用陈旧证据判 done/paused |
| P2 | T199 | `src/extension/core/session.ts:629-630`、`:996-999` | 切会话/fork/clone 只把旧目标暂停、不清除；`restorePersistedGoal()` 因 `this.goal` 非空直接返回 → 旧目标串到新会话，新会话持久化目标永远读不到 |
| P2 | T200 | `src/extension/core/goal.ts:295-296`、`:309-311` | `buildEvidenceDigest` 工具输出只截头部 1200 字符；测试结论/退出码/错误末行都在尾部，评审看不到证据 → 已达成也判 continue |
| P2 | T201 | `src/extension/host.ts:2537` | 目标进行中每次 `agent_settled` 都弹"pi 已完成"通知（50 轮就 50 次），达成时同一次 settle 再弹 `notify.goalDone` |
| P2 | T202 | `src/extension/core/session.ts:125`、`:575`；`src/extension/host.ts:2541-2542` | `onGoalPaused` 宿主根本没接（死回调）；崩溃/自动暂停没有系统通知 |
| P2 | T203 | `docs/ui-and-state.md:189`、`docs/todo.md:386`（T63）、`docs/todo.md:318`（T54）、`docs/proposals/goal-vs-opencode.md:249`、`AGENTS.md` §8/D26 | 契约漂移：仍写"目标不跨窗口持久化"；T63 仍 `⬜ 待办` 而 T190 已实现并标 ✅；AGENTS §8 评审指针仍指 `review-0.0.17.md`；D26 未记持久化边界 |
| P3 | T204 | `src/webview/messages/UserMessage.tsx:26-29`；`src/shared/i18n.ts:412` | `t("goal.folded")` 未传 `vars` → 界面显示未替换的 `{rounds}`；`resume` 分支与默认分支相同（死代码） |
| P3 | T205 | `src/extension/core/session.ts:464,489,647,663,737,969,984,1298`；`goal.ts:66-67` | 暂停/失败 reason 硬编码英文（zh-CN 界面也是英文）；`goal.empty` 是死 key；控制词判定在去引号之后，`"pause"` 等带引号无法当目标 |
| P3 | T206 | `src/extension/views/settings-schema.ts:141-158`；`host.ts:2538`；`goal.ts:80` | `goalMaxRounds` 不在设置面板 schema 且读取无上界钳制（settings.json 写 `1e9` ≈ 无限预算） |
| P3 | T207 | `src/extension/host.ts:2552-2559`；`session.ts:629-635`；`src/webview/styles/app.module.css:303`；`GoalBar.tsx:15-18` | `workspaceState.update()` 的 reject 抓不到；`loadGoal` 不校验形状；`restorePersistedGoal` 不看 `goalEnabled`；残留 `.goalExhausted` 样式 |
| P3 | T208 | `src/extension/host.ts:1092-1097` | 评审提示词整段走 argv：objective 转义后最大约 20k（4000×5，`&` 最坏）+ digest 24k（`goal.ts:276`），超 Windows 32k 命令行上限 |
| P3 | T209 | `src/extension/core/goal.ts:164-170` | `parseVerdict` 用全局首尾花括号切片，周围文本含 `{`/`}` 时解析失败 → 重试 → 暂停 |

## 二、其余分片（core / rpc / guard / host / webview）

### P1

| 级别 | T | file:line | 问题 |
| --- | --- | --- | --- |
| P1 | T210 | `src/extension/vscode-bridge/capabilities.ts:419` | `vscode_terminal` 的不可逆命令硬拒只用 `matchDangerousCommand`（rm 只认 `/` 字面量）：`rm -rf ~` / `$HOME` / `..` / `cd / && rm -rf *` 默认放行且无审批通道 |

### P2

| 级别 | T | file:line | 问题 |
| --- | --- | --- | --- |
| P2 | T211 | `src/pi-bridge-vscode/extension.ts:120`（schema）+ `src/extension/vscode-bridge/capabilities.ts:416-425` | `vscode_terminal` schema 声明了 `cwd` 但实现完全忽略（终端建在默认 cwd） |
| P2 | T212 | `src/extension/vscode-bridge/capabilities.ts:229-233` | `vscode_lsp` 的 `targetUri` 直接 `joinPath(root, path)`，无工作区包含校验（`../` 可逃出）；`applyEdit` 的 `entries()` 也不复校 |
| P2 | T213 | `src/pi-guard/extension.ts:79-88` + `guard-core.ts:179,214` | guard 配置读到但解析失败/缺字段时静默回退 defaults（`spoolDir:""` → 提案永远读不到 → 每次写入都被 block），与"快照作为回退"契约不符 |
| P2 | T214 | `src/extension/core/session-view-model.ts:98-108`、`:178-190` | `message_start` 清掉重试条但 `changedByEvent` 不含它 → `stateChanged:false`，webview 重试条一直挂着（`phase` 同源问题） |
| P2 | T215 | `src/extension/host.ts:667`（连带 `:223,:250,:1539`） | 切会话/停用/替换时先 `subagents.delete(vm)` 再 finish，卡片永久卡"运行中"，取消失效 |
| P2 | T216 | `src/extension/host.ts:604,655` | `/pi-agent` 单飞检查在 `await` 之前，并发会 spawn 两个只读进程并互相覆盖条目 |
| P2 | T217 | `src/extension/views/settings-panel-html.ts:25-53` | 可写字段的 `hint` 从不渲染（`goalEnabled`/`subagentEnabled`/`vscodeToolsEnabled`/`queueModifier` 的提示全是死代码） |
| P2 | T218 | `src/webview/state/store.ts:71-83` | stale rev 只在空补丁/`reset` 分支丢弃；非空迟到补丁/同 rev 重复补丁返回 false → `App` 发 `webview/resync` |
| P2 | T219 | `src/webview/surfaces/Composer.tsx:65-74` | 输入历史把 `[[pi-goal]]` kickoff/续跑脚手架当作用户历史（`↑` 可调出整段提示词并误发） |
| P2 | T220 | `src/webview/surfaces/Composer.tsx:215-230` | 宿主改 `composerText`（Add to Pi Bridge / 扩展写入）时不重置本地 `trigger/items`，候选插入会切坏文本 |
| P2 | T221 | `src/webview/surfaces/Composer.tsx:79-80,127`；`Transcript.tsx:62-73` | 每次 store 更新都对全部消息 `JSON.stringify(historyFromMessages(...))`；Transcript 每 delta 全量扫描拼 `toolIdsKey`（长会话性能） |
| P2 | T222 | `src/webview/bridge.ts:32-46` | `isHostMessage` 只做浅校验：畸形 `ops`/`reset.nodes`/缺 `settings` 会进入业务逻辑/渲染，T181 健壮性目标未达成 |

### P3

| 级别 | T | file:line | 问题 |
| --- | --- | --- | --- |
| P3 | T223 | `host-call.ts:70,73`；`pi-bridge-vscode/extension.ts:266-269`；`shared/agent-roles.ts:79-80,123` | 原型链查表族：`constructor`/`__proto__` 命中 `Object.prototype`；`parseAgentRoleOverrides` 可写穿 `__proto__` |
| P3 | T224 | `src/extension/core/transcript.ts:563-571`、`:625-639` | 工具节点 `ts` 用自增前的 `state.seq`，整体差一 |
| P3 | T225 | `src/extension/core/session-view-model.ts:364` | `addNotice` id 在 20 条封顶后同毫秒碰撞（Toast 去重/React key 错乱） |
| P3 | T226 | `session-pool.ts`、`session.ts` 等 | R7 函数级注释缺失（`active/size/add/get/all/delete/clearIdle`、`isRunning/dialogPorts/doTeardown/clearRestartTimer`、`clearTimers`、`hasChanges`、`setTrusted`）+ 注释错位；`dialog-bridge.ts:64`、`session.ts:76` 重复注释 |
| P3 | T227 | `src/extension/rpc/client.ts:275,314-315,333` | `dispose()` 早退跳过 disposers/`decoder.reset()`；`encodeRecord` 的 params 可覆盖 `id/type`；`getMessages` 抛裸 `Error` |
| P3 | T228 | `src/extension/rpc/supervisor.ts:210-213` | `stop()` 在进程已退出时跳过 `killRemainingGroup`（孤儿孙进程） |
| P3 | T229 | `src/pi-guard/extension.ts:94,141`；`guard-core.ts:1033` | allowlists 首次并发 `tool_call` 各自 new Set 互相覆盖；受保护 glob 用词法路径，工作区内软链可绕过写入硬拦 |
| P3 | T230 | `src/pi-bridge-ask/extension.ts:130-140` | 让位给用户自带 `ask_questions` 时把 `fileToolRule` 一起吞掉 |
| P3 | T231 | `src/extension/vscode-bridge/capabilities.ts:446-449` | 终端等待的 `Promise.race` 定时器不 clear；超时后 stream 仍在后台消费 |
| P3 | T232 | `src/extension/host.ts:1746` | `/export` stat 非 ENOENT 失败后不 return，跳过覆盖确认继续写盘 |
| P3 | T233 | `src/extension/host.ts:2684-2697` | 影响 spawn 参数的 `vscodeToolsEnabled`/`terminalToolEnabled`/`subagentRoles` 不在重启提示清单 |
| P3 | T234 | `src/extension/host.ts:1317-1323` | `openHistoryPanel` await 后缺会话身份守卫（旧会话 entryId 交给新会话 fork） |
| P3 | T235 | `src/extension/views/settings-panel.ts:97` | `postMessage` 未吞 rejection（面板关闭/销毁时 unhandledRejection） |
| P3 | T236 | `src/extension/views/sidebar.ts:71-84` + `host.ts:243-246` | 回退空态时状态栏与视图 badge 残留上一会话数据 |
| P3 | T237 | `src/extension/copilot/participant.ts:71,98,106` | 无工作区文件夹时把绝对路径塞进 `@pi` prompt（隐私口径） |
| P3 | T238 | `src/extension/core/thumbnails.ts:38-41` | 工作区边界只做词法 `relative()`（软链可越界 + `..foo.png` 误伤） |
| P3 | T239 | `src/extension/core/subagent.ts:196-206` | `timeoutMs=0` 时子进程只发 `exit` 不发 `close` 会永久挂起（单飞锁不释放） |
| P3 | T240 | `src/extension/core/session-tree.ts:78-104` | `walk()` / `markActivePath` 递归无深度上限（畸形 `get_tree` 可爆栈） |
| P3 | T241 | `src/extension/core/dialog-bridge.ts:312-323` | 后台提案的 120s 兜底定时器在会话被激活后不撤销 |
| P3 | T242 | `src/webview/surfaces/GoalBar.tsx:33` 等 | 其余 webview P3 族：GoalBar `title` 丢 objective、AskForm pending/aria、drawer 键盘高度不落盘、方向键在选项按钮上失效、缺 assertive 播报、copy await 后卸载建 timer、Toasts 无 +N/键盘关闭、错误页未 i18n/`lang`、`addImages` 新批次作废旧批次、`/` 空结果无提示 |

## 三、确认无问题（已抽查）

- `framing.ts`（只按 LF 拆帧、U+2028/2029、64MB 字节上限）、`records.ts` 窄化、`client.ts`
  pending 生命周期与背压、`supervisor.ts` 关停阶梯与无 shell 注入、`guard-core.ts` 危险命令/
  受保护路径/越界顺序、`approvals.ts` fail-closed、`spool.ts` 清理、`atomic-write.ts`、
  `session-file.ts`、`session-index.ts`、`settings-values.ts`（忽略 workspace 覆盖）、
  `prompt-builder.ts` 图片校验、`editor-actions.ts`、`system-prompt.ts`、动态面板 CSP 与转义、
  `approval-ledger.ts`、0.0.17 已登记的 P1/P2 修复项。
