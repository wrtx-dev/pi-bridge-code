# 0.0.17 全量评审记录

范围：功能缺口评审（未实现/未完成功能）+ 全量静态 code review（`src/` 全部代码，按 5 个分片并行审查）。
审查角色 `reviewer`（只读）。评审结论已逐项登记到 `docs/todo.md` §1.44（批次四十五）。

## 一、功能缺口（未实现 / 未完成）

| 级别 | 项 | 结论 |
| --- | --- | --- |
| P1 | T116② A3 脏缓冲区保护 | 未实现：`src/pi-guard/` 无 `dirty`/`isDirty` 处理；`vscode-bridge/capabilities.ts` 未把脏文件清单下发给 guard |
| P1 | T117 `vscode_lsp` 只读导航 | 未实现：能力表只有 `vscode_diagnostics` / `vscode_editor` / 摘要，`pi-bridge-vscode/extension.ts` 只剩别名占位 |
| P1 | T118 `vscode_lsp` rename/format | 未实现，前置缺口（`host-call.ts` 无 `AbortSignal`）也未补 |
| P1 | T119 `vscode_terminal` | 未实现，但 `package.json` 已 contributes `piBridge.terminalToolEnabled`（设置项空转） |
| P2 | T63 `/pi-goal` 跨窗口持久化 | 未实现：全库无 `workspaceState` 命中 |
| P2 | T129 会话替换空闲门禁 | 未实现：`host-commands.ts` 的 `tree` 无 `requiresIdle`；`host.ts` 历史面板 / `handleHistoryAction`、`session.ts` 切会话路径未用 `blocksIdleCommand` |
| P2 | T113 `@pi` 上游迁移 | 未做：`chatParticipants` 已弃用（Local 计划 2027-02 移除） |
| P3 | T110 / T112 硬化项 | 未做（单飞对工具入口返回 busy、`#piProblems` 全量物化、冒烟脚本硬化等） |
| P3 | 批次 43/44 登记的 P3 遗留 | 未做（`prompt-builder` `path=` 引号、队列条清空、Esc 优先级用例、系统提示词面板宿主守卫用例、`tool-owner.ts` 用例等） |
| P3 | T128 收尾 | `package.json` 仍是 0.0.16，0.0.17 未升版/未合 develop |

## 二、文档 ↔ 实现漂移

| 级别 | 位置 | 问题 |
| --- | --- | --- |
| P2 | `docs/todo.md` T49–T53 五行 | 表头 5 列但行有 7 个单元格（残留旧证据列），渲染时状态列错位，已完成项显示成 `⬜ 未开始` |
| P2 | `docs/roadmap.md` | 与 todo 矛盾：hotfix 演练（T49 已 ✅）、A3 状态、vsix 体积/文件数、C1 是否随 0.0.17 交付；各里程碑验收清单几乎全是 `- [ ]` |
| P2 | `AGENTS.md §3.1` | 把未交付的脏缓冲区保护 / LSP 导航 / 集成终端列为 v1 必须做到，与进度表矛盾 |
| P2 | `docs/todo.md` T116 | 状态 ⬜ 掩盖已交付部分（`vscode_editor` 三问 + 摘要脏文件数已在 C1 交付） |
| P3 | `docs/todo.md` T54 | 状态 `🟨 待评审` 已过期（子项均已 ✅） |
| P3 | `docs/todo.md §2.1` F02 | 未标 `🚫`，与 §3「明确不做」口径不一致 |
| P3 | `docs/todo.md §4 变更记录` | 已不按日期单调（新增行在表尾） |

## 三、全量 code review

### P1

| # | file:line | 问题 |
| --- | --- | --- |
| 1 | `src/pi-guard/guard-core.ts:140-157` | 危险 `rm` 规则只认以 `/` 开头的绝对路径：`rm -rf ~` / `"$HOME"` / `..` / `../..` / `cd / && rm -rf *` 在任何档位都不命中，默认直接放行 |
| 2 | `src/extension/core/settings-values.ts:116-140`、`:96-113` + `package.json` | 安全与启动设置全部无 `scope`，仓库 `.vscode/settings.json` 可覆盖 `allowUnsafe` / `editApproval` / `bashApproval` / `otherApproval` / `protectedGlobs` / `bashDenyPatterns` / `executablePath` / `extraArgs`，并污染跨工作区共用的 `guard-config.json` |
| 3 | `src/extension/core/session.ts:1245-1255`、`:288` | `teardownProcess()` 无防重入且 `await stop()` 后才 `supervisor = null`；并发重启会抹掉新 supervisor（孤儿 pi 进程）。`doStart()` 也不检查/清理已有 supervisor/dialogs |
| 4 | `src/webview/surfaces/Composer.tsx:249-268`、`323-340` | `onKeyDown` 未判 IME 合成态（`isComposing` / keyCode 229）：候选上屏的 Enter/↑↓ 被补全/发送逻辑抢走 |
| 5 | `src/webview/surfaces/DialogLayer.tsx:394-405`、`438-455` | `multiSelect` / `input` 内联 `onKeyDown` 的 Enter/Escape 无合成态判断，可把半成品回包 |
| 6 | `src/extension/views/diff-panel.ts:57-105` + `diff-panel-html.ts` + `editor-dialog-panel.ts:49-70` | 审批响应不带请求 id，宿主依赖可变的 `currentId`；面板复用换页时 A 的 Apply 会被当成对 B 的批准 |

### P2

| # | file:line | 问题 |
| --- | --- | --- |
| 1 | `src/pi-guard/guard-core.ts:405` | 超过 `maxBeforeBytes`（512KB）的文件在所有档位（含 `auto`）都被 block；`ProposalFile.truncated` 从未赋值，与 §4.2 契约相反 |
| 2 | `src/pi-guard/extension.ts:47` | `Apply all` allowlist 是进程级 Set，`switch_session`/`fork`/`clone`/`new_session` 后仍生效（跨会话审批绕过） |
| 3 | `src/extension/rpc/client.ts:258-278` | pending Promise 在 `await channel.write()` 期间被 settle 会 unhandledRejection |
| 4 | `src/shared/tool-owner.ts:43-44` + `src/pi-bridge-agent/extension.ts:107` | 拿不到 `sourceInfo.path` 时返回 false（继续注册），正好复现同名工具致命冲突；自身归属名硬编码 |
| 5 | `src/extension/core/session.ts:444-453`、`496-503` | goal resume 失败不回滚（永久 active）；`controlGoal` 的 resume 丢弃结果且不查 idle |
| 6 | `src/extension/core/session.ts:308`、`:929` + `session-view-model.ts:397-402` | `seedMessages` 无条件把 `agentState` 置 idle，接管运行中会话时运行态错位 |
| 7 | `src/extension/core/dialog-bridge.ts:92-131` | 宿主桥调用没有本端超时（`resolveHostCallTimeout` 未用），宿主 promise 不 settle 时永久挂起 |
| 8 | `src/extension/core/subagent.ts:145-150`、`:189`、`kill()` | `finish()` 先 `clearTimers()` 再 `kill()` 会新建 3s SIGKILL timer 且永不清理；回调无 `exited` 判断 |
| 9 | `src/extension/core/dialog-bridge.ts:295-318` | 自动批复靠猜接受值（可能回不在 options 里的值）；后台会话（`isActive()===false`）也自动批复 |
| 10 | `src/extension/core/transcript.ts:424-431` | `contentIndex` 未校验（字符串键/稀疏数组/OOM）；流式文本无上限 |
| 11 | `src/extension/core/approvals.ts:126-145` | `sessionId` 存在但非法/缺失时回退全局跨会话扫描，可读到别会话提案全文 |
| 12 | `src/extension/core/prompt-builder.ts:69-85` | 图片大小信任 webview 的 `bytes`，不校验 `data` 实际长度与 mime，可绕过 `maxImageBytes` |
| 13 | `src/extension/core/session-index.ts:105-127`、`:84-86` | 会话标题会泄出 `<vscode_context>` 注入块；`name` 被任意 entry 类型覆盖 |
| 14 | `src/extension/core/spool.ts:44-58` + `approvals.ts:126-145` | 清理只遍历一级子目录，平铺提案永不清；删除失败不计入 `kept`/`bytes` |
| 15 | `src/extension/core/transcript.ts:100-158` | 合成 id 后缀用可变 `messages.length`，裁剪后回退会撞 id/静默丢消息 |
| 16 | `src/webview/surfaces/DialogLayer.tsx:121-131` | 多题单选 radio 无 `name`，选第 2 题会原生取消第 1 题，显示与提交不一致 |
| 17 | `src/webview/surfaces/Composer.tsx:137-141`、`:207-216` | 补全回包只按 ref 认领、不校验 query；`!detected` 时不清 debounce |
| 18 | `src/webview/surfaces/Composer.tsx:97-111` | 订阅整个 `messages`，每个流式 delta 重渲染整个 Composer（含 history 全量扫描） |
| 19 | `src/webview/messages/markdown-parser.ts:232-258` | 内联分词每 token 5 条正则重扫，O(n²)，长文本可卡死渲染 |
| 20 | `src/webview/state/store.ts:66-77` | `reset`/空补丁接受任意 rev，迟到旧快照可倒退 `transcriptRev` → resync 抖动 |
| 21 | `src/extension/views/system-prompt-panel-html.ts:36-39` | `SECTION_LABEL_KEYS[name]` 查原型链，section 名为 `constructor` 等时渲染崩溃 |
| 22 | `src/extension/views/editor-dialog-panel.ts:29-38` | 重开同一请求重新写 `html`，`draft` 从未更新 → 草稿丢 |

### P3

| # | file:line | 问题 |
| --- | --- | --- |
| 1 | `src/extension/rpc/framing.ts:58-86` | `onRecord` 抛错会卡住已缓冲整行并跳过超大缓冲守卫 |
| 2 | `src/extension/rpc/framing.ts:39,73` | 64MB 上限按 UTF-16 字符数算，中文/emoji 实际字节可达 ~3 倍 |
| 3 | `src/extension/rpc/supervisor.ts:20,135,157-158` | stderr 限长按 chunk 数不是行/字节，最坏保留数 MB |
| 4 | `src/extension/rpc/supervisor.ts:181-192` | `stop()` 只给 `child.pid` 发信号，pi 派生的工具子进程会孤儿化 |
| 5 | `src/pi-guard/guard-core.ts:226-234` | `resolveInsideCwd` 不解析符号链接，工作区内软链可把写入带出 cwd |
| 6 | `src/shared/format.ts:81-84` | `truncateText` 按 UTF-16 单元切，会劈开代理对 |
| 7 | `src/extension/core/session.ts:496-503`、`:545-560` | `goalQueue` 在 `dispose()`/挂起后仍继续，评审进程不可取消 |
| 8 | `src/extension/core/session.ts:1077` | `dispose()` 在 `teardownProcess()` 之前调 `dialogs.dispose()`（不回包），顺序不一致 |
| 9 | `src/extension/core/subagent.ts:212-216` | 超限整段清空 `buffer`，会丢尚未切分的完整帧（含 `agent_settled`/`response`） |
| 10 | `src/extension/core/session.ts:481-492` | goal CAS 令牌只用毫秒 `updatedAt`，同毫秒迁移会碰撞 |
| 11 | `src/extension/core/session.ts:910-935` | `refreshAfterSwitch` 在首个 await 前已落副作用，失败留下半切换状态 |
| 12 | `src/extension/host.ts:~1505` | `excludeFromContext` 参数被接收但从未消费 |
| 13 | `src/extension/core/transcript.ts:584-620` | `compaction/error/aborted` id 用 `messages.length`，裁剪后复用会覆盖旧节点 |
| 14 | `src/extension/core/session-file.ts:33-45` | `open` 无 try/catch、固定 8KB 缓冲会截断长首行、未剥 BOM |
| 15 | `src/extension/views/sidebar.ts:117-160`、`:205,230-240` | 每次 resolve 累积订阅不释放；`postMessage` 无 catch；兜底 HTML 无 CSP |
| 16 | `src/extension/views/output.ts:27-30` | `logPi` 按 chunk 打时间戳，时间戳插在行中间 / 拼接同行 |
| 17 | `src/extension/views/file-index.ts:29-41` | 无 in-flight 去重；`invalidate` 与在途扫描竞态可写回旧缓存；拒绝未兜 |
| 18 | `src/extension/views/session-panel-html.ts:22-24` | 本地 `esc()` 不转义 `'`；缺 `lang` 与 `script-src 'none'` |
| 19 | `src/extension/copilot/tools.ts:78-86`、`:193-198` | 无工作区文件夹时把绝对路径交给模型；`role` 原样拼进 invocationMessage |
| 20 | `src/extension/views/history-panel-html.ts:~63` | `depth` 未校验直接入 style 算术 |
| 21 | `src/extension/copilot/participant.ts:~199-203` | `onDelta` 的 `stream.markdown` 未 try/catch，异常可能留空转子进程 |
| 22 | `src/webview/surfaces/DialogLayer.tsx:538-564` | drawer 高度不持久化、不响应宿主设置变化、未 setPointerCapture |
| 23 | `src/webview/bridge.ts:17-40`、`main.tsx:12-14` | host 消息无结构校验；无 ErrorBoundary |
| 24 | `src/webview/surfaces/Composer.tsx:349-395` | `addImages` 用闭包 `pills` 计数可超限；`setImageError` 未做 gen 校验 |
| 25 | `src/webview/messages/CodeBlock.tsx:12-19`、`surfaces/Guide.tsx:29-36` | copy 定时器无清理；失败静默 |
| 26 | `src/webview/surfaces/Transcript.tsx:58-66`、`:98-103` | 容器 `aria-live` 流式刷屏；`toolCallIds` 选择器每 patch O(n) 分配 |
| 27 | `src/extension/views/system-prompt-panel.ts:40` 等 | 宿主守卫用例缺失、「刷新」await 期间关面板仍会重建面板 |

## 四、处理原则

- 所有条目按 R1/R11 登记进 `docs/todo.md §1.44`，逐项修复；每项单独提交（R6：中文提交信息），每次 commit 前以暂存树跑四道门并做只读 subagent review（R13），无未解决 P0/P1/P2 才提交，提交后立即 push（R12）。
- 代码 / 缺陷 / 性能类条目（T134–T185）与需要实现的功能项（T186–T194）必须先补失败用例（`docs/engineering.md §4`）；文档 / 评估 / 收口类（T133、T192、T195）只要求可复现证据（grep、diff、结论文档）。
