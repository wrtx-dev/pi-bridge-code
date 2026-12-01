# v0.0.1 代码审查与测试报告

> 一轮完整 review：四道 CI 门 + 真实 pi 端到端 + 打包产物审计 + 逐模块代码阅读。
> 结论口径：**能跑通不等于契约成立**。本报告只记录"证据 + 影响 + 建议"，修复另开分支。

- 审查对象：`c62ff15`（`fix(guard): 根目录 rm 同时覆盖 // 与 /. 变体`，2026-12-01 11:37）
- 审查环境：macOS arm64 · Node v26.13.0（CI 用 20）· npm 11.20.0 · TypeScript 5.9.3 · Vitest 3.2.7 · 真实 `pi` 1.7.0
- 规模：`src/` 12,354 行（extension 7,9xx / webview 3,xxx / shared+guard）、`test/` 3,972 行、24 个测试文件

---

## 1. 结论摘要

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| `npm run typecheck` | ✅ 通过 | `tsc -b` + `tsc -p tsconfig.test.json` 无输出 |
| `npm run lint` | ✅ 通过 | `eslint .` 无告警 |
| `npm test` | ✅ 199 passed / 6 skipped | 23 个文件通过，`live-session` 默认跳过 |
| `npm run build` | ✅ 通过，体积达标 | `dist/extension.js` 137.7KB / 上限 1536KB；webview gzip 68.3KB / 上限 400KB |
| `PI_BRIDGE_LIVE=1` 真实 pi 冒烟 | ✅ 6/6 通过（10.5s） | 握手 → prompt → 工具卡片 → settled；`--session` 恢复；guard 被真实 pi 加载；confirm/select/input/editor/notify 往返 |
| `npm run bench` | ⚠️ 能跑，无门槛 | framing 0.08ms / 回放 0.03ms / diff 3.57ms / 体积达标；只打印数字，不做回归比对 |
| `npm run package` + 产物审计 | ❌ 有污染 | vsix 里混进了 326KB 的本地截图 `wrong.png`（占包体 34%） |
| 红线抽查（R5 信息卫生） | ✅ 通过 | `git grep` 只命中 `/Users/x/...` 占位符 |
| 红线抽查（R7 注释） | ✅ 通过 | 每个导出函数都有函数级注释，复杂逻辑写了"为什么" |

**总体判断**：工程底子扎实——协议层（framing/records/client）边界清楚，归约器是纯函数且有回放测试，真实 pi 1.7.0 的端到端链路真的通。**当前主要风险不在"能不能用"，而在三个地方**：审批提案可能与实际写入不一致（P1-1）、扩展宿主有未捕获异常路径（P1-2）、发布产物夹带私货（P0-1）。

共 15 项发现：**P0 × 1 / P1 × 3 / P2 × 5 / P3 × 6**。

---

## 2. 测试结果明细

### 2.1 单元与集成（`npm test`）

| 测试文件 | 用例数 | 覆盖的契约 |
| --- | --- | --- |
| `webview.test.tsx` | 34 | 组件渲染、补全触发、抽屉升格、store 补丁 |
| `guard-core.test.ts` | 23 | 路径越界、受保护 glob、危险 shell、fail-safe |
| `transcript.test.ts` | 17 | 归约器纯函数性、流式重建、中止分隔条、回放 |
| `dialog-bridge.test.ts` | 16 | 9 种扩展 UI 方法、FIFO、超时、去重 |
| `rpc-client.test.ts` | 15 | 命令关联、超时、孤儿响应、回包 |
| `prompt-builder.test.ts` | 13 | 选区 fenced block、围栏转义、图片上限 |
| `format-projector.test.ts` / `framing.test.ts` | 11 / 11 | 数字格式化；LF 拆帧、U+2028、UTF-8 跨块 |
| `git.test.ts` / `diff.test.ts` / `settings.test.ts` | 6 / 6 / 6 | 撤销命令、hunk 分组、设置 schema |
| 其余 14 个文件 | 67 | 会话索引、LRU、状态栏、诊断、激活路径 |
| `live-session.test.ts` | 6 | **仅 `PI_BRIDGE_LIVE=1` 时执行**（本次已实测通过） |

### 2.2 真实 pi 端到端（本次实际执行的输出）

```
✓ 启动、发消息、看到工具卡片并回到空闲            7898ms
✓ 用 --session 打开已有会话（切换会话的启动路径）   478ms
✓ guard 扩展能被真实 pi 加载（ESM + jiti）        302ms
✓ 扩展交互：confirm / select / input / editor / notify 往返正确  1385ms
```

这条结果值得强调：它同时验证了 `docs/rpc-adapter.md §11` 里最贵的几条铁律（只按 LF 拆帧、阻塞交互必须回包、`agent_settled` 才算空闲、优雅关停阶梯）在**真实进程**上成立，而不是只在假 pi 上成立。

### 2.3 打包审计（`npx vsce ls` / `unzip -l pi-bridge-0.0.1.vsix`）

```
extension/wrong.png                       326 151 字节   ← 混入
extension/assets/icon-512.png             144 016 字节   ← 市场大图，非运行所需
extension/dist/extension.js               140 990 字节
extension/dist/webview/assets/index-*.js  204 563 字节
合计 18 个文件 / 966 996 字节
```

`wrong.png`（仓库根目录的本地截图，被 `.gitignore` 的 `/*.png` 挡住没入库，但 `.vscodeignore` 没挡）

---

## 3. 问题清单

标签：**P0** 阻断发布 · **P1** 违反核心契约/可致数据或信任损失 · **P2** 预算或一致性违约 · **P3** 打磨项。

### P0-1 · 发布产物夹带本地截图

- **现象**：`wrong.png`（326KB）被打进 vsix，占包体 34%。
- **根因**：`.gitignore` 有 `/*.png`，`.vscodeignore` 只排除了源码/文档/脚本，没有排除根目录图片。`.vscodeignore` 是 vsce 的唯一依据，与 git 无关。
- **影响**：Marketplace 页面上会出现来源不明的资源；包体从 317KB 涨到 643KB。
- **建议**：`.vscodeignore` 增加 `/*.png`、`/ScreenShot*.png`、`assets/README.md`；把 `assets/icon-256.png`、`icon-512.png` 改为仅在 README 用（vsce 允许通过 `!` 反选保留）；CI 的 `package` 之后加一条 `vsce ls` 白名单断言（文件数 + 不含 `*.png` 根文件）。

### P1-1 · 审批 diff 与真实写入可能不一致（`$` 替换模式展开）

- **位置**：`src/pi-guard/guard-core.ts` `applyEdits()` → `text.replace(oldText, newText)`
- **现象**：`String.replace(string, string)` 会把替换串里的 `$&`、`$1`、`` $` ``、`$'`、`$$` 当作替换模式解释。当新内容本身含 `$&`（shell/正则/模板代码里很常见）时，**提案里的 `after` 与 pi 真正写入的内容不同**。
- **复现**（临时用例，已从仓库删除）：

  ```ts
  const proposal = await buildProposal(
    { toolName: "edit", toolCallId: "t1",
      input: { path: "a.txt", oldText: "FOO", newText: "price: $& and $1" } },
    parseGuardConfig(undefined), hostWith("FOO\n"));
  // 期望 "price: $& and $1\n"
  // 实际 "price: FOO and $1\n"
  ```

- **影响**：直接破坏 D3「先审后写」的承诺——用户批准的是 A，写下去的是 B。这是本报告里唯一"审批链路自身失真"的问题。
- **建议**：`text.replace(oldText, () => newText)`；给 `guard-core.test.ts` 补 `$&` / `$1` / `$$` 三个用例；同时把 `applyEdits` 改成"全部匹配替换或首个匹配"的显式语义注释（当前是隐式首个）。

### P1-2 · 事件消费者的异常会击穿到扩展宿主（未捕获异常）

- **位置**：`src/extension/rpc/framing.ts` `createRecordDecoder.push()` → `src/extension/rpc/client.ts` `handleRecord()` → `src/event/core/session.ts` 的 `client.onEvent` → `supervisor.createChannel` 的 `child.stdout.on("data", …)`。整条链**没有一处 try/catch**。
- **现象**（临时用例复现）：给 `RpcClient` 注册一个抛错的监听器，异常会直接从 `decoder.push()` 冒泡；在生产路径上，`push()` 就是 stdout 的 `data` 回调，异常会变成 Node 的未捕获异常，直接打到扩展宿主进程。
- **影响**：`transcript`/`view-model` 里任何一个未被考虑的输入形状（pi 升级、扩展发畸形事件）都可能让**整个扩展宿主**崩掉，而不是"这一条事件降级处理 + 记日志 + 重启会话"。这与 `docs/rpc-adapter.md §7`「未知事件折叠展示、不打断整条流」的设计意图相反。
- **说明**：`framing.ts` 的注释明确写了"消费者的业务异常必须向上冒泡，不能伪装成输入 JSON 损坏"——这个取舍在库层是对的，但**进程边界**（`createChannel`）必须兜住。
- **建议**：在 `createChannel` 的 `onData` 回调里 try/catch：记 `[rpc] 事件处理失败`、把 `ProtocolError` 写进流、按需重启会话；`handleRecord` 内对每个 listener 单独 try/catch，保证一个监听器炸不影响其它监听器。

### P1-3 · 缺少 `timestamp` 的消息会被静默合并

- **位置**：`src/extension/core/transcript.ts` `messageId()` → `${role}-${timestamp ?? 0}`
- **现象**（临时用例复现）：`seedTranscript([{role:"user",content:"A"},{role:"user",content:"B"}])` 只产出 **1** 条消息；两条无时间戳的助手消息同样互相覆盖。
- **影响**：历史回放/会话恢复时丢消息；真实 pi 1.7.0 的事件都带 `timestamp`（fixture 12/12 都有），所以当前是**潜在**问题，但只要上游某次改动或第三方导出数据缺这个字段，症状就是"消息凭空消失"，且极难排查。
- **建议**：id 里加内容指纹或单调序号（`seq` 字段已经在 state 里，可直接用）；或 `message_start` 时如果 id 已存在且内容不同，追加 `-${seq}` 后缀。

### P2-1 · `computeDiff` 在 4000 行时同步阻塞 161ms、分配约 64MB

- **位置**：`src/extension/core/diff.ts`，`MAX_DIFF_LINES = 4000` + `Uint32Array((a+1)*(b+1))`
- **实测**：4000×4000 全改 → **161.2ms** 同步阻塞（`test/review-tmp` 临时基准）。
- **违约**：`docs/performance.md §1.2`「单次同步阻塞 ≤ 50ms」，§1.3 内存预算。且它发生在"点开 diff 面板"这个交互路径上，直接卡扩展宿主线程。
- **建议**：`MAX_DIFF_LINES` 降到 1000–1500（与 guard 的 `diffStats` 上限保持一致），超过即 `tooLarge` 交给 UI 提示；或改用 Myers/histogram 算法（O(ND) 空间）。

### P2-2 · 2000 条消息窗口与虚拟列表未实现，但文档写成了硬预算

- **位置**：`src/extension/core/transcript.ts`（无裁剪）、`src/webview/surfaces/Transcript.tsx`（`messages.map` 全量渲染）
- **违约**：`docs/performance.md §1.3`「单会话消息节点 2000 条窗口，超出丢弃最旧并提示」、§1.5「虚拟列表窗口 ±20 条」「首屏只渲染可视区」。
- **备注**：`docs/roadmap.md` 把虚拟列表排在 M5，所以这是**计划内欠账**；问题在于 performance.md 把同一项写成"超标即 bug"的硬指标，两份文档口径冲突。要么在 performance.md 标注"2000 窗口/虚拟列表自 M5 起生效"，要么提前实现。
- **同类**：`performance.md §3` 的降级阶梯提到 `piBridge.performance.level` 配置项，`package.json` 里**完全没有这个项**。

### P2-3 · `bench` 没有基线对比，"回归 >20% 阻断"未落地

- **位置**：`scripts/bench.mjs`（注释自认"不是严格门槛"）、`.github/workflows/ci.yml`（跑 `npm run bench` 但不解析结果）
- **影响**：`docs/performance.md §4` 承诺的"性能回归 > 20% 阻断合并"目前是空头承诺；CI 里 bench 只是让日志好看。
- **建议**：把基准结果落 JSON（`bench.json`）并与仓库内 `bench-baseline.json` 比对，超阈值 `process.exit(1)`；顺带修掉 `dist-bench` 的 `MODULE_TYPELESS_PACKAGE_JSON` 警告（给 `dist-bench` 加 `package.json {"type":"module"}`）。

### P2-4 · `dialogTimeoutMs` / `extensionUiNotices` 只在会话创建时读一次

- **位置**：`src/extension/core/session.ts` `dialogPorts()` 里 `dialogTimeoutMs: this.deps.getDialogTimeoutMs()`、`noticesInStream: this.deps.getNoticesInStream()`。
- **现象**：注释写"C 层设置改完立即生效"，但 `dialogPorts()` 只在 `start()` 里调用一次，值是快照；改设置后必须重建会话（重启 pi）才生效。
- **建议**：把两个字段改成 getter（`get dialogTimeoutMs()` / `get noticesInStream()`），或让 `DialogBridge` 在 `enqueue` 时回调取值。

### P2-5 · CI 未覆盖 `smoke:vscode`，`host.ts` 几乎无测试

- **现象**：`test/smoke/extension-smoke.cjs` + `npm run smoke:vscode` 存在但不在 CI（需要下载 Electron，可理解）；`src/extension/host.ts` 1,209 行——全项目最大文件——唯一被覆盖的路径是"找不到 pi"的引导分支（`activate.test.ts`）。
- **影响**：多会话 LRU、会话切换、审批回填撤销集合、`!` shell 直通、设置面板写入这些**副作用密集**的逻辑全靠人工验证。
- **建议**：把 `host.ts` 拆成可测单元（`SessionPool` / `ApprovalLedger` / `SettingsWriter`），对它们补用例；`smoke:vscode` 放到 `workflow_dispatch` 或 nightly。

### P3-1 · 状态抽屉整块硬编码英文

`src/webview/surfaces/StatusDrawer.tsx` 的 `Row label` 全是英文（`name`/`session`/`file`/`tokens`/`pi pid`/`restarts`/`binary`/`capabilities`…），还把 `t("header.thinking", {level:"thinking"})` 当标签用（会渲染成"推理 · thinking"）。中文用户在状态抽屉里看到半英半中的界面。建议全部换成 `MESSAGES` 里的新 key。

### P3-2 · guard 的 3 条拒绝原因没走 i18n（key 已经存在）

`guard-core.ts` 的 shell 分支硬编码中文：

- `"用户未响应"` → 应该用 `guard.timeout`
- `"用户拒绝了 shell 命令…"` → 应该用 `guard.reject.shell` / `guard.reject.shellComment`
- `"用户取消了 shell 命令"` → 应该用 `guard.cancel.shell`

这三个 key 已经在 `src/shared/i18n.ts` 里定义好了，属于"写好了没用上"。`en` 语言下模型/用户会收到中文拒绝原因。

### P3-3 · 时间文案存在第二真源

`src/shared/format.ts` 的 `formatRelativeTime()` 内联了一份 `time.*` 的 zh/en 字典，与 `src/shared/i18n.ts` 的 `time.justNow` / `time.minutesAgo` / … 完全重复。两处改一处必然漂移（正是 D16 要消灭的形态）。建议改成读 `MESSAGES`。

### P3-4 · Markdown 链接是死链

`src/webview/messages/Markdown.tsx` 输出 `<a href target="_blank">`，但 webview 里没有 `openExternal` 桥接、也没有 `command:` URI 处理，CSP 的 `default-src 'none'` 也不放行导航。用户点助手回复里的链接不会有任何反应。建议加 `link/open` 消息 → 宿主 `vscode.env.openExternal`（只放行 `http(s)`，解析器已做协议白名单）。

### P3-5 · 若干注释与实现不符（会误导下一位读者）

| 位置 | 注释说 | 实际 |
| --- | --- | --- |
| `session.ts` `probeCapabilities` | "四个命令并发" | 三个（models / levels / commands） |
| `projector.ts` `diffMessages` | "从第一个引用变化处截断后发送" | 全量扫描每个下标 |
| `transcript.ts` `seedTranscript` | `TODO(M2): 从 toolResult 重建工具卡片` | M2 已完成，TODO 已过期；**恢复会话后工具卡片确实消失**（只剩文本），这是真实功能缺口，应提为独立任务而不是留在 TODO |
| `dialog-bridge.ts` `toDialogRequest` | "M1 里正常展示，M3 再转给 ApprovalService" | 已经是 M3+ 的实现 |

### P3-6 · 状态抽屉的 `restarts` 语义混乱

`session.start()` 里先 `setProcess({restarts: this.restartAttempts})`，握手成功后又把 `restartAttempts = 0`，但 VM 里的数字是启动瞬间的快照——于是"重启过 1 次"会永久显示 1。建议把它拆成 `crashesSinceStart`（不清零）与 `consecutiveFailures`（清零），或干脆只在中止后短暂显示。

---

## 4. 覆盖缺口（按价值排序）

| 缺口 | 现状 | 建议 |
| --- | --- | --- |
| `host.ts` 的多会话/审批/撤销编排 | 只有"没装 pi"分支 | 抽 `SessionPool` / `ApprovalLedger` 后单测 |
| 多会话 LRU 真实切换 | `lru.test.ts` 只测纯函数 | 用假 pi 起 3 个会话验证 `dispose` 与 VM 重绑 |
| 审批 Apply → git 撤销 → 撤销计数 的完整链路 | 无 | 假 pi + 临时 git 仓库集成测试 |
| `views/*-panel-html.ts` 的用户输入转义 | 有 `diff-panel-html` / `history` / `settings` 三个测试 | 建议补一条"路径/标题含 `"`、`<`、`&`"的用例（目前 `escapeHtml` 覆盖到位，但只有散测） |
| `activate.test.ts` 的命令清单 | 只断言 6 个命令，`package.json` 声明 12 个 | 改为从 `package.json` 读取清单后逐一断言 |
| webview 侧 12 个 surface 组件 | 经 `webview.test.tsx` 间接渲染 | 对 `DialogLayer` 的键盘路径（Tab/Enter/Esc、抽屉拖拽）单独补用例 |
| 大文件/大输出路径 | `MAX_TOOL_OUTPUT_CHARS` 有实现但无用例 | 补 200KB 截断 + `outputTruncated` 标记的断言 |

---

## 5. 文档 ↔ 实现漂移一览

| 文档 | 承诺 | 实现 | 处置 |
| --- | --- | --- | --- |
| `performance.md §1.3` | 2000 条消息窗口 | 无裁剪 | 实现或标注"自 M5 起" |
| `performance.md §1.5` | 虚拟列表 ±20、首屏只渲染可视区 | 全量渲染 | 同上 |
| `performance.md §3` | `piBridge.performance.level` 降级阶梯 | 配置项不存在 | 实现或从文档移除 |
| `performance.md §4` | 回归 >20% 阻断 | bench 无数值断言 | 加基线比对 |
| `AGENTS.md §5` | i18n = `vscode.l10n` + `package.nls.*` | 无 `package.nls.*`，命令/配置描述仅中文 | M5 补齐（已在 roadmap 里） |
| `status-surfaces.md` | 所有状态文案走 i18n | 状态抽屉硬编码英文 | 见 P3-1 |
| `docs/roadmap.md M1` | 关掉再打开侧边栏历史仍在 | ✅ 成立（VM 在宿主侧） | 无需动作 |
| `docs/roadmap.md M2` | 会话恢复含工具卡片 | ❌ `seedTranscript` 忽略 `toolResult` | 记为独立缺口（P3-5） |

---

## 6. 建议的处理顺序

按"风险 × 修复成本"排序，每个建议独立 commit（R6）：

1. **P0-1 打包污染**（10 分钟）：改 `.vscodeignore` + CI 断言 `vsce ls`。发布前必须做完。
2. **P1-1 `$` 替换**（10 分钟）：一行修复 + 3 个用例。审批链路的信任问题，优先级高于任何新功能。
3. **P1-2 异常边界**（30 分钟）：`createChannel` + `handleRecord` 各一个 try/catch + 一条"监听器抛错不击穿"的用例。
4. **P1-3 消息 id**（30 分钟）：id 去重改为"内容不同则追加序号"+ 用例。
5. **P2-1 diff 上限**（5 分钟）：`MAX_DIFF_LINES` 降到 1200，并让板上 `tooLarge` 文案可读。
6. **P2-4 设置快照**（15 分钟）：`dialogPorts` 改 getter。
7. **P3-1 / P3-2 / P3-3 文案统一**（1 小时）：补 key、删第二真源。
8. **P2-3 bench 基线 / P2-5 host 拆分 / P2-2 虚拟列表**：进入各自里程碑，按 roadmap 走。

---

## 7. 本次验证用到的临时用例（已删除，可原样复现）

`test/review-tmp/` 下的 4 个探针用例在报告完成后已删除，仓库回到 `npm test` 全绿状态。需要复跑时按下表重建（路径相对仓库根）：

| 用例 | 断言 |
| --- | --- |
| `verify-guard.test.ts` | `newText` 含 `$&` 时提案 `after` 应逐字保留 |
| `verify-transcript.test.ts` | 两条无 `timestamp` 的 user/assistant 消息应各自成节点 |
| `verify-client-crash.test.ts` | 监听器抛错是否从 `decoder.push` 冒泡 |
| `verify-diff.test.ts` | 4000×4000 的 `computeDiff` 耗时/内存 |
| `verify-i18n.test.ts` | 中英占位符集合一致（**通过**，作为回归守卫建议入库） |

> `verify-i18n.test.ts` 是唯一"通过且有长期价值"的探针：它能把"新增文案漏翻一列/漏一个占位符"变成 CI 红灯。建议正式收进 `test/i18n.test.ts`。


---

## 8. 修复状态（2026-12-01）

| 项 | 状态 | 说明 |
| --- | --- | --- |
| P0-1 打包污染 | ✅ | `.vscodeignore` + `check:package` 白名单；vsix 183KB / 14 文件 |
| P1-1 `$` 替换展开 | ✅ | `replace(oldText, () => newText)`；`$&`/`$1`/`$$` 用例 |
| P1-2 异常击穿 | ✅ | data 回调与每个监听器独立 try/catch；用例覆盖 |
| P1-3 无 timestamp 合并 | ⚠️ 部分 | 缺失时间戳追加序号；有 timestamp 仍按“同 ts 即同一条”处理，见 §9 R2-1 |
| P2-1 diff 4000 行阻塞 | ✅ | 上限降到 1200 |
| P2-2 虚拟列表/2000 窗口/性能等级 | ✅（文档） | `performance.md` 标注为 M5 计划项 |
| P2-3 bench 无基线 | ✅ | `bench-results.json` 对比 `bench-baseline.json`；体积 1.2x、时间 3x（机器差异） |
| P2-4 设置快照 | ✅ | `dialogPorts` 改为 getter |
| P2-5 host 拆分 / smoke 进 CI | ⏳ | 记入 roadmap 技术债；本次未拆分 host |
| P3-1 状态抽屉文案 | ✅ | 全部走 i18n |
| P3-2 guard shell 拒因 | ✅ | 使用已有 key |
| P3-3 时间文案第二真源 | ✅ | 复用 `shared/i18n` |
| P3-4 Markdown 死链 | ✅ | `link/open` → `openExternal`（仅 http(s)） |
| P3-5 过期注释 / 工具卡片恢复 | ✅ | `seedTranscript` 从 toolResult 重建；四处注释修正 |
| P3-6 restarts 语义 | ✅ | 改为崩溃次数，不随握手清零 |

**未完成（明确留给各自里程碑）**：P2-5 的 `host.ts` 拆分与多会话/审批/撤销的假 pi 集成测试；webview 抽屉拖拽键盘路径的独立用例。

---

# 第二轮审查（2026-12-01，基线 `d75988c`）

> 触发：第一轮报告后代码被改过（`a2ac9d1` / `8586600` / `d75988c`）。这一轮做两件事：
> **① 验证修复是否真的成立、有没有引入回归；② 补读上一轮没细看的模块（webview 全部 surface、views、completions、session-tree、session-index、settings-schema、测试替身）。**

## 9.1 门禁与真机复跑

| 检查项 | 结果 | 说明 |
| --- | --- | --- |
| `typecheck` / `lint` | ✅ | 无输出 |
| `npm test` | ✅ 206 passed / 6 skipped | 比第一轮 +7 个用例 |
| `npm run build` | ✅ | 139.8KB / 68.6KB，预算内 |
| `npm run bench` | ✅ **带门槛** | `✓ 与基线对比通过（体积 ≤1.2x，时间 ≤3x）` |
| `npm run check:package` | ✅ | `✓ vsix 白名单通过（12 个文件）` |
| `PI_BRIDGE_LIVE=1`（真实 pi 1.7.0） | ✅ 6/6（9.3s） | 修复后真机链路仍然通，guard 也仍被 pi 加载 |

**对第一轮三个高危修复的独立验证**

- **P0-1 打包污染**：修得对。`.vscodeignore` 与 `.gitignore` 的职责差异被写进了注释，`check:package` 用 `vsce ls` 做白名单（根图片/源码/测试/map 都拦，缺文件也拦）。实测 vsix 从 643KB/18 文件降到 183KB/12 文件。
- **P1-1 `$&` 替换**：修得对，`replace(oldText, () => newText)` 保持了"首个匹配替换"的原语义，且有用例。
- **P1-2 异常击穿**：修得对，且比建议更细——`onData` 兜底 + 每个 listener `safeInvoke` + close 监听器也兜住。注意副作用：监听器异常现在会以 `ProtocolError` 形式进流（用户可见的警告条），这是可接受的取舍，但要让后面的人知道"界面偶尔出现协议警告"可能来自 UI 层 bug 而不是协议层。

## 9.2 新增发现

### R2-1 · P1-3 的修复只解决了一半：仍会静默丢消息（P1）

`messageId()` 的判定是"id 已存在且内容相同 → 当作重复 start；助手消息只要带 timestamp → 直接复用 base"。两个后果都有复现：

| 输入 | 实际结果 |
| --- | --- |
| 两条**内容相同**的无 `timestamp` 用户消息（经典场景：用户连发两次"继续"） | 只剩 1 条 |
| 两条 **`timestamp` 相同**的助手消息（导入/导出会话、秒级时间戳、批量回放） | 后一条**覆盖**前一条（只看到"第二条"） |

- **根因**：用"内容/时间戳相等"推断"同一条消息"，而这两者都不能证明同一性。
- **影响**：第一轮 P1-3 的症状从"全量合并"缩小到"特定碰撞合并"，但仍是**静默数据丢失**，且新逻辑比旧逻辑更难察觉（旧规则至少只在缺时间戳时出错）。
- **建议**：把幂等判定收窄到"紧邻配对"——维护 `lastStartId`/`lastEndId`，只有 `message_end` 紧跟同名 `start` 时才复用 id；其余情况一律用 `role-ts-fingerprint(内容前 32 字符哈希)-seq`。这样 `message_start`/`message_end` 能对上，不同消息不会互相吞。

### R2-2 · `listSessions` 嘴上说"只读头部"，实际整文件读入（P2）

`session-index.ts` 的 `MAX_PARSE_BYTES` 分支是 `raw = await readFile(file, "utf8")` 之后 `raw.slice(0, MAX_PARSE_BYTES)`——**整份文件已经进内存了**。

实测（单个 19.5MB 会话文件，5000 条 assistant 记录）：

```
listSessions: 9.2ms, 会话 1 条, heapΔ=40.7MB
```

8KB 的 UTF-8 解码膨胀让 19.5MB 文件吃掉 40.7MB 堆。调用点是**每次新建会话**（`refreshRecentSessions`，limit 20）和**每次打开历史面板**（limit 30）——最坏情况是 30 个大会话文件连续读入，扩展宿主瞬时吃掉数百 MB，且全程同步阻塞在事件循环里（只 await 了 I/O，解析在主线程）。

- **建议**：`const handle = await open(file); const buffer = Buffer.alloc(MAX_PARSE_BYTES); await handle.read(buffer, 0, len, 0)`，用 `read` 只取头部；解析器已经支持 `complete=false`（tokens 置 null），语义现成。

### R2-3 · 修复引入了文档格式破坏 + 口径自相矛盾（P2）

`performance.md §3` 的降级阶梯表被插入了一行 blockquote：

```md
| L0 正常 | — | — |

> `piBridge.performance.level` 配置项是 M5 的计划项……

| L1 | 工具输出默认折叠到 8 行 | 无 |
```

GFM 的表格遇到空行/引用块即终止，L1–L6 会渲染成没有表头的散行。**已在本轮修好**（blockquote 移到表前）。

同一文件 §4 结尾仍写着"性能回归 > 20% 即阻断合并"，与新加的"时间 3x"相矛盾，也**已改**为以 `bench.mjs` 的口径为准（体积 1.2x / 时间 3x）。

### R2-4 · RSS / CPU / RPC 计数仍是"文档要求、代码没有"（P2）

`performance.md §1.3`「pi 子进程 … **必须在状态抽屉展示 RSS**，> 1.5GB 提示重启会话」与 §4「用户侧自检：显示 RSS、CPU 采样、RPC 计数」两条都在，但：

- `StatusDrawer` 的行里没有 RSS（只有 pid / restarts / binary / capabilities）；
- 全仓库 `rg "rss\(|memoryUsage|getrusage|cpuUsage"` 为空；
- 没有「诊断」子面板。

这是文档把"安全阀"写成了已交付能力，排查用户"卡"的工单时会立刻露馅。建议要么实现（`process.memoryUsage()` 只能看宿主，pi 的 RSS 需要 `ps`/`pidusage`），要么在 §1.3 标注"M5 计划项"。

### R2-5 · 恢复会话后工具信息重复且退化（P3）

`seedTranscript` 现在会从 `toolResult` 合成工具卡片（P3-5 的修复），但历史里的 assistant 消息**本身带着 `toolCall` 块**，而 `AssistantMessage` 会把 `toolcall` 块渲染成一行只有工具名的 `systemNotice`。结果（探针实测）：

```
节点: ["user", ["toolcall"], "tool"]      // 同一工具出现两次
卡片 args: {}                            // 合成的卡片没有参数，摘要为空
```

卡片摘要退化成 `t("tool.empty")`，用户看到"bash + 空参数 + 输出"，比"只有一行 bash"信息量高不了多少。建议：`seedTranscript` 先按 `toolCallId` 收集 assistant 消息里的 `toolCall.arguments`，再据此合成卡片；`AssistantMessage` 对已存在对应工具卡的 `toolcall` 块不再单渲染。

### R2-6 · 发送即清空输入：被拦截/被拒绝时文本丢失（P3）

`Composer.send()` 里 `postToHost(...)` 之后无条件 `setValue("")` + `clearPills()`。而宿主这几条路径都不会把文本还回来：

- `!` shell 被 `decideShellCommand` 拦成 `block`（直接 `addNotice` 后 return）；
- `prompt` 被 pi 拒绝（`CommandRejected`）；
- `/compact` 等本地命令失败。

用户写了一段长命令，回车，被拦，文字没了。建议：宿主在这些分支里 post `composer/text` 回填（协议里已有这个消息），或 webview 在 `connection !== "ready"` / 出现错误 notice 时暂缓清空。

### R2-7 · 含空格的路径无法用 `@` 补全（P3）

`completions.filterFileCandidates` 的 `insertText` 是裸路径，`Composer.insertItem` 拼成 `@my file.ts`；而 `detectTrigger` 的正则是 `/(^|[\s(])@([^\s@]*)$/`——`@` 后不允许空白，所以插入后立刻失去补全上下文，发出去的也是坏 mention（pi 会看到 `@my` 和 ` file.ts`）。

- **建议**：要么禁止/降权含空格路径，要么插入成 `@path-with-escaped-space` 并在文档里说明 pi 的解析规则；最省事的是把含空格的候选放到列表末尾并给 `detail` 提示"含空格，需手动处理"。

### R2-8 · toast 的 dismiss 列表无上界、计时器被反复重置（P3）

`Toasts` 用 `useState<string[]>` 记录已关闭 id，只增不减；`Toast` 的 `useEffect` 依赖 `[notice.level, onDismiss]`，而 `onDismiss` 是每次父渲染新建的箭头函数——长会话里只要 notices 有更新，8s 自动消失就会被重置，toast 可能永久停在屏幕上。建议 `useCallback` + 只保留最近 N 条 dismissed id。

### R2-9 · `@` 补全不遵守用户的 `files.exclude`（P3）

`file-index.ts` 注释写"遵守 `files.exclude` 与常见构建目录"，但实现是：

```ts
vscode.workspace.findFiles("**/*", HARD_EXCLUDES, MAX_FILES)
```

**显式传 `exclude` 会覆盖 VS Code 的默认排除**（`files.exclude` + `search.exclude`），所以用户隐藏的目录（`vendor/`、`tmp/`、自定义 build 输出）都会出现在 `@` 补全里，还会挤占 5000 条配额。建议：不传 `exclude`（走默认排除）或在文档里明确"HARD_EXCLUDES 是唯一排除来源"。

### R2-10 · `flattenForkTree` 对环形树会栈溢出（P3）

探针（自造环形 `children` + 不存在的 `leafId`）：

```
RangeError: Maximum call stack size exceeded （18ms）
```

`markActivePath` 没有 visited 集合。真实风险低（树来自 pi，且 `PiSession.fetchForkTree` 有 try/catch，最坏是历史面板树为空），但这是"输入即不可信"清单里唯一还没设防的递归。建议加 `visited = new Set()`。

### R2-11 · 对话框的键盘路径会重复回包（P3）

- `input` 卡片：`<input>` 自己处理 Esc（`preventDefault` 但没 `stopPropagation`），卡片根节点的 `onKeyDown` 又处理一次 → 第二次 `respond` 落到"忽略已失效的回包"日志；
- 抽屉：`onKeyDown` 没有 `event.target === event.currentTarget` 判定，在选项按钮上按 Enter 会同时触发原生 click 与抽屉的 Enter 分支 → 两次回包（第二次被丢弃）。

功能不坏，但会给日志制造噪声，也让"回包只发一次"的约定在代码里不成立。建议四处键盘处理器统一走同一个 `handleKey(event, { requireSelfFocus })`。

### R2-12 · guard 写提案的路径校验不对称（P3）

`approvals.readProposalDetail` 用 `isSafeProposalId` 白名单校验 `toolCallId`（防穿越），但写入侧 `pi-guard/extension.ts` 的 `writeProposal` 直接 `join(spoolRoot, `${sessionId}/${toolCallId}.json`)`，对 `sessionId` 不做任何校验。`sessionId` 来自 pi 的 `sessionManager.getSessionId()`，理论上可信，但这等于"读侧设防、写侧不设防"，一旦上游字段变成用户可控（例如 `--session` 文件名），写入就会逃出 spool 目录。建议写入侧复用同一套白名单，非法时落到 `session` 兜底目录。

### R2-13 · 零散的一致性/风格问题（P3）

| 位置 | 问题 |
| --- | --- |
| `views/settings-schema.ts` | `import` 出现在文件中部（`SettingOption` 之后），全仓库唯一的写法 |
| `QueueBar.tsx` | `steer` / `follow-up` 标签硬编码英文，未走 i18n |
| `Composer.tsx` | `aria-label="model"` / `"thinking"`、`Toasts` 的 `title="dismiss"`、`SelectDrawer` 的 `aria-label="resize"` 硬编码英文 |
| `views/status-bar.ts` tooltip | `pending dialogs: N`、`点击打开 Pi Bridge` 中英混排且未走 i18n |
| `views/output.ts` | `performance.md §1.8` 要求"日志滚动 3 份、每份 ≤5MB"，OutputChannel 无任何上限 |
| `bench` 运行输出 | `MODULE_TYPELESS_PACKAGE_JSON` 警告仍在（`dist-bench` 缺 `{"type":"module"}`），第一轮已提过 |

## 9.3 覆盖缺口更新

| 缺口 | 第一轮 | 现在 |
| --- | --- | --- |
| `host.ts` 多会话/审批/撤销编排 | 无 | 仍无（已记入 roadmap 技术债） |
| 命令注册清单校验 | 硬编码 6 个 | ✅ 改为读 `package.json` 逐一断言 |
| 消息 id 碰撞 | 无用例 | ✅ 有（但只覆盖"内容不同"的碰撞，R2-1 的两类仍无） |
| 监听器异常 | 无 | ✅ 有 |
| 链接桥接 | 无 | ✅ 有 |
| 工具卡片恢复 | 无 | ✅ 有（未断言"不重复"） |
| 大文件会话扫描 | 无 | 无（R2-2） |
| 环形/损坏树 | 无 | 无（R2-10） |
| 抽屉拖拽与键盘 | 无 | 仍无 |

## 9.4 第二轮建议顺序

1. **R2-1**（id 碰撞）：仍是数据丢失，且新增的"有 ts 就复用"让症状更隐蔽——优先级高于任何新功能。
2. **R2-2**（大文件整读）：一行改法的性能雷，触发点在新会话与历史面板这两个高频入口。
3. **R2-4**（RSS 缺失）：文档承诺的安全阀。要么实现，要么收敛文档口径（10 分钟）。
4. **R2-6 / R2-7**（输入丢失、含空格路径）：用户每天都会碰到的可用性缺口。
5. **R2-5 / R2-8 / R2-9 / R2-10 / R2-11 / R2-12**：按模块顺手修，各自独立 commit。
6. **R2-13**：随 i18n 收尾（M5）一起做。

> 本轮探针（`test/review2-tmp/`）已删除，仓库 `npm test` 全绿。复现方式：R2-1 用 `seedTranscript` 喂两条同内容/同时间戳消息；R2-2 造一个 20MB `.jsonl` 后调 `listSessions`；R2-10 造环形 `children` + 不存在的 `leafId` 调 `flattenForkTree`。

---

## 9.5 第二轮修复状态（基于 d75988c）

| 项 | 状态 | 说明 |
| --- | --- | --- |
| R2-1 消息 id 碰撞 | ✅ | 用户 id 用内容指纹；助手 start/end 配对、end 按 ts+内容指纹重命名；补两类用例 |
| R2-2 大文件整读 | ✅ | `open` + 2MB 定长 Buffer 只读头部；2.6MB 用例 |
| R2-3 文档格式/口径 | ✅ | 已在审查轮修正；bench 口径保持 1.2x/3x |
| R2-4 RSS 缺失 | ✅ | `ps -o rss=` 采样（握手 + settle），状态抽屉展示，>1.5GB 提示 |
| R2-5 工具信息重复/退化 | ✅ | seed 索引 toolCall 参数；有卡片时不再渲染 toolCall 行；补用例 |
| R2-6 发送失败丢失文本 | ✅ | prompt 返回成功与否、本地命令三态；失败回填 `composer/text` |
| R2-7 含空格路径 | ✅ | 含空格候选排末尾 + i18n 提示 |
| R2-8 toast 计时器/列表 | ✅ | useCallback 稳定引用；关闭列表上限 100；自动消失用例 |
| R2-9 files.exclude | ✅ | 不传 exclude，走 VS Code 默认排除 |
| R2-10 环形树 | ✅ | 两处递归按对象身份去重；环形用例 |
| R2-11 键盘重复回包 | ✅ | input Esc stopPropagation；抽屉只处理自身焦点；两个用例 |
| R2-12 guard 写入路径 | ✅ | shared/safe-id + proposal-path；穿越/非法字符用例 |
| R2-13 零散一致性 | ✅（除文件轮转） | import/aria/QueueBar/tooltip 已改；bench 加 type:module；日志改为"只进 OutputChannel，不落盘"（文档收敛，不做文件轮转） |

**P2-5 已处理**：`SessionPool` 与 `ApprovalLedger` 从 `host.ts` 拆出，端口注入；新增假 pi 双会话切换集成测试与真实 git 仓库的审批→撤销集成测试。`host.ts` 仍保留设置写入/命令/视图编排（`SettingsWriter` 未拆，读取与归一化已到 `settings-values`），已更新 roadmap 技术债。日志文件轮转明确不在本版范围。

---

# 第三轮审查（2026-12-01，基线 `a812e76`）

> 第二轮后又落地 8 个提交（R2-1…R2-13 的修复 + `SessionPool`/`ApprovalLedger`/`settings-values` 拆分 + 两组集成测试）。
> 这一轮：**① 逐项验收第二轮修复；② 审这套重构本身（新模块 + 折叠掉的 host 分支）；③ 补齐前两轮没看的 webview 组件、面板、CSS、脚本。**

## 10.1 门禁与真机（本轮实测）

| 检查项 | 结果 |
| --- | --- |
| `typecheck` / `lint` | ✅ |
| `npm test` | ✅ **242 passed** / 6 skipped（31 个文件；上一轮 206） |
| `npm run build` | ✅ 144.3KB（较上轮 +4.5KB，新增 RSS/拆分模块）/ webview gzip 69.1KB |
| `npm run check:package` | ✅ 12 个文件白名单通过 |
| `npm run bench` | ✅ `✓ 与基线对比通过（体积 ≤1.2x，时间 ≤3x）` |
| `PI_BRIDGE_LIVE=1`（真实 pi 1.7.0） | ✅ 6/6（11.5s） |

**第二轮修复的验收结论**：R2-1…R2-13 **全部成立**，且都补了用例。几处修得比建议更好：

- R2-1：用户消息 id 用"内容指纹"，助手消息 `message_start` 先占 `assistant-pending-*`、`message_end` 按 `ts+内容指纹` 重命名并做节点重定位（`reindex`）——这条路径比"追加序号"的幂等更严格，且旧节点会被正确合并而不是留两条。
- R2-4：RSS 真的接了 OS（`ps -o rss=`），不是拿宿主内存糊弄。
- R2-9：删掉自造 `exclude` 是关键判断（显式传参会覆盖 `files.exclude`/`search.exclude`）。
- P2-5：`host.ts` 1209 → **1089 行**，`SessionPool`（162 行）/`ApprovalLedger`（110 行）/`settings-values`（89 行）端口化，并配了**真实假 pi 双会话**与**真实临时 git 仓库**的集成测试——比"拆了但没人测"强得多。

## 10.2 新增发现

### R3-1 · `SessionPool.rekey` 冲突直接覆盖：并发打开同一会话会让 pi 进程永久泄漏（P2）

`rekey()` 的实现是 `entries.delete(entry.key); entry.key = key; entries.set(key, entry)`——**不检查 `key` 是否已被别的 entry 占用**。

探针（构造两个 parallel 启动的会话，握手后 rekey 到同一个 `sessionFile`）：

```
池内条目: [ 'second(new-2)' ]  size = 1
被 dispose 的: [ 'second(new-2)' ]     ← 第一个 entry 与它的进程永远不会被回收
```

触发路径真实存在：`openSessionFile()` → `createSession(file)` **没有 in-flight 去重**（只有 `initialize/detect` 走的 `start()` 有 `startInFlight`）。空态"最近会话"双击、或历史面板里对同一会话在 pi 启动完成前（~500ms）点两次，就会并行起两个进程。

**连锁更糟**：若第二个会话启动失败，`createSession` 的失败分支执行 `pool.delete(entry.key)`——此时 `entry.key` 已被 rekey 成共享的 `sessionFile`，于是**把第一个健康会话从池里删掉**，它同样变成孤儿进程。

- **建议**：`rekey` 检测冲突（`existing && existing !== entry` → 保留旧 entry，新进程走 `disposeEntry` 并提示"该会话已在运行"）；`openSessionFile` 加按 file 的 in-flight 表（复用 `startInFlight` 的模式）。

### R3-2 · 每个流式 delta 重渲染并重新解析整条消息流（P2）

jsdom 实测（10 次取平均，单次 `upsert` 补丁）：

| 节点数 | 单次补丁渲染 |
| --- | --- |
| 100 | 0.77ms |
| 400 | 2.26ms |
| 1000 | **4.50ms** |

线性增长意味着**每次补丁都在重做全部历史**：`Transcript` 订阅 `messages` 后重建全部子节点，`AssistantMessage` / `Markdown` 没有 `React.memo`，`Markdown` 每次重新跑 `parseMarkdownBlocks` + `tokenizeInline`。reducer 明明保持了未变节点的引用相等（`projector` 就靠这个算补丁），但渲染层把这个优势浪费了。

外推：2000 节点 ≈ 9ms/帧，占 `performance.md` 16ms 帧预算的 55%，而 pi 一帧内常有多条 delta。虚拟列表是 M5 欠账，但**低成本 memo 现在就能做**。

另外，R2-5 的修复给 `AssistantMessage` 加了 `useAppStore((store) => store.messages)` 并每次 `filter+map` 建 `Set`——这让"以后给单条消息加 memo"直接失效（所有 AssistantMessage 都会因 messages 换引用而重渲染）。

- **建议**：`const MessageRow = memo(function MessageRow({ node }) {...})`；`toolCallIds` 在 `Transcript` 里算一次经 props/context 下传（或在 store 里派生）；`Markdown` 按 `text` memo。

### R3-3 · `PiSession.prompt()` 上方堆了两份 JSDoc（P3）

R2-6 引入 `Promise<boolean>` 时新增了一段注释，旧的"发送消息。"块没删：

```ts
  /**
   * 发送消息。
   * @param text …（旧）
   */
  /** 发送 prompt；返回是否成功交给 pi（失败时由宿主把文本还给输入框）。 */
  async prompt(
```

读的时候两份文档互相打断（R7 要求注释准确，这属于注释腐坏）。

### R3-4 · RSS 安全阀只有数字，没有"可以怎么做"（P3）

`performance.md §1.3` 的原话是 "> 1.5GB 时**提示用户重启会话**"。当前实现：抽屉里显示 `1.4 GB`，超阈值时后面加一个 `⚠ 内存偏高`，**没有重启入口**，也没有"采样不可用"的说明。

- Windows 上 `ps` 不存在 → `readProcessRss` 恒返回 `null` → 抽屉恒显示 `—`，用户会以为是 bug。
- **建议**：`⚠` 旁挂一个"重启会话"按钮（面板已有 restart 命令，一行 `postToHost`）；不可用的平台隐藏该行而不是显示 `—`；Windows 补 `tasklist /fi "PID eq <pid>" /fo csv`。

### R3-5 · `readHead` 会在多字节字符中间截断（P3）

`session-index.readHead` 在 2MB 处硬切 `Buffer`，再 `toString("utf8")`：切点落在 UTF-8 序列中间时尾部会产生 U+FFFD，最后一条记录 `JSON.parse` 失败被 `continue` 跳过。当前只取元信息，无害；但注释写的是"只读头部"，将来有人从这里解析 token 就会拿到坏数据。

- **建议**：用 `StringDecoder`，或回退到最后一个 `\n` 之后再 `toString`。

### R3-6 · 观测自身开销没记账（P3）

`readProcessRss` 每次 `agent_settled` **spawn 一个 `ps` 进程**。事件驱动、空闲零轮询（符合 §1.2），但连续多轮任务时等于"每轮 1 个额外进程"，而 `performance.md §1.4` 的进程预算表只列了 pi 进程数。建议在 §1.3/§1.4 记一行采样方式与开销，避免下一个人把它当成"免费的观测"。

## 10.3 本轮复核通过的项（不构成发现，记录以免重复审）

| 项 | 结论 |
| --- | --- |
| CSS 颜色纪律（AGENTS：除 diff 语义色外禁止硬编码） | ✅ 全仓仅 2 处 `rgba()`，且都是 `var(--vscode-widget-shadow, …)` 的兜底值 |
| CSS Modules 类名完整性 | ✅ 脚本比对 100+ 个 `styles.*` 引用，**无缺失类** |
| HTML 面板转义（diff/history/settings/editor） | ✅ 所有外部字符串都过 `escapeHtml`；CSP 均为 `default-src 'none'` + nonce |
| webview 硬编码文案 | ✅ 仅剩 `main.tsx` 的开发者错误信息；`QueueBar`/`StatusDrawer`/`Toasts`/aria 全走 i18n |
| `flattenForkTree` 环形树 | ✅ 两处递归都按对象身份去重 |
| 对话框键盘双回包 | ✅ `input` Esc 加了 `stopPropagation`；抽屉加了 `target === currentTarget` |
| guard 写提案路径 | ✅ 读写共用 `shared/safe-id` + `proposal-path` |
| 文案表完整性 | ✅ `i18n.test.ts` 守住中英占位符与空值 |
| 集成测试真实性 | ✅ 双会话用**真子进程**假 pi；审批撤销用**真实临时 git 仓库**（不是 mock 端口） |
| 协议 `link/open` 两端 | ✅ webview 发、sidebar 校验、host `openExternal`（仅 http(s)） |

## 10.4 覆盖缺口（更新）

| 缺口 | 状态 |
| --- | --- |
| `SessionPool` 并发 rekey | 无用例（R3-1 的复现就是缺这条） |
| 流式渲染性能 | 无基准（`bench` 只测 reducer/diff，没有 webview 渲染） |
| Windows 分支（`ps`/`path`/SIGTERM 阶梯） | 无覆盖，CI 只有 ubuntu |
| `smoke:vscode` | 仍在 CI 之外 |
| 审批 → 撤销的 UI 回环（宿主侧 `respondDialog` → 面板 → 撤销按钮） | 只有 `ApprovalLedger` 的端口级集成测试，没有 webview 侧 |

## 10.5 第三轮结论

两轮修下来，**"会丢数据/会崩宿主/会发出脏包"这一类问题已经清空**，剩下的都是"规模上来了才会疼"和"细节没打磨完"：进程池的并发边界（R3-1）、渲染层的 memo（R3-2）、安全阀的可操作性（R3-4）。这三项都不难，但都应该在"多会话 + 长会话"这个 v1 卖点上先做掉，再谈 M5 的虚拟列表。

建议顺序：**R3-1 → R3-2 → R3-4 → R3-3/R3-5/R3-6**。

> 本轮探针（`test/review3-tmp/`）已删除，仓库 `npm test` 全绿。复现：R3-1 用两个 entry rekey 到同一 key 后看 `pool.all()`；R3-2 用 `@testing-library/react` mount N 组 assistant+tool 节点后连续发 `upsert` 补丁测单次耗时。
> 未验证项（环境限制，不计入结论）：`smoke:vscode`（需下载 Electron）、Windows 行为、Marketplace 实际包装载。

---

## 10.6 第三轮修复状态

| 项 | 状态 | 说明 |
| --- | --- | --- |
| R3-1 并发打开同一会话泄漏进程 | ✅ | `rekey` 冲突返回已有 entry 不覆盖；`openSessionFile` 用 SingleFlight 合并；失败清理改 `remove(entry)` 按身份；补池/SingleFlight 用例 |
| R3-2 每个 delta 重渲染整条流 | ✅ | `MessageRow` / `AssistantMessage` / `Markdown` 三层 memo；`toolCallIds` 由 Transcript 统一派生；新增"只解析变化消息"用例 |
| R3-3 prompt 双 JSDoc | ✅ | 合并为一份，保留参数与返回值说明 |
| R3-4 RSS 无操作入口 / Windows 恒 `—` | ✅ | 超阈值显示"重启会话"按钮；Windows 用 `tasklist` 采样；采样不可用隐藏整行；补解析与点击用例 |
| R3-5 readHead 切断多字节字符 | ✅ | 优先切在 LF；无换行时用 StringDecoder；补跨 2MB 边界用例 |
| R3-6 RSS 采样开销未记账 | ✅ | `performance.md §1.3/§1.4` 记录采样方式、1s 超时、触发点与空闲零轮询 |

**未覆盖（环境限制，继续留在 §10.4）**：Windows CI 分支、`smoke:vscode` nightly、审批→撤销的 webview UI 回环。

---

# 第四轮审查（2026-12-01，基线 `4f05cb6` / 0.0.5）

> 触发：0.0.5 收口后的一轮自查，覆盖 0.0.2 之后新增的模块（F03 审批链、F01 回看 diff、
> 编辑器快捷入口、消息白名单、队列条与重试条）。重点不是"能不能用"，而是**新功能的边界条件**。

## 11.1 门禁

| 检查项 | 结果 |
| --- | --- |
| `typecheck` / `lint` | ✅ |
| `npm test` | ✅ 356 passed / 7 skipped |
| `npm run build` | ✅ guard 39.4KB / webview gzip 75.3KB |
| `npm run smoke:vscode` | ✅ 14 条命令、activate 55ms |
| `npm run smoke:installed` | ✅ 安装 0.0.5 到临时 profile、无 pi 环境激活 77ms（M03 自动化） |
| `PI_BRIDGE_LIVE=1` | ✅ 6/6 |
| CI（main / release/v0.0.5） | ✅ 两个 job 全绿 |

## 11.2 发现与修复

| ID | 级别 | 问题 | 处置 |
| --- | --- | --- | --- |
| R4-1 | P1 | **非文件提案也会弹 diff 面板**：`otherApproval=confirm` 时 MCP 提案没有文件，但 `autoOpenDiffPanel` 仍会打开面板，"审阅 diff"按钮也存在，用户看到的是空面板 | `onProposalAttached` 只在 `proposal.files.length > 0` 时打开；审批卡同条件隐藏入口 |
| R4-2 | P2 | **只读面板可能被迟到的 decision 回包**：面板 HTML 已隐藏动作行，但宿主侧仍接受 `decision` 消息 | `DiffPanel` 记录 `readOnly`，只读时忽略 decision |
| R4-3 | P2 | **快速修复的 Fix 入口依赖选区**：`provideCodeActions` 用 `editor.selection` 判断有没有诊断，而快速修复通常是空选区（光标所在行），导致 Fix 时有时无 | 改用 VS Code 传入的 `context.diagnostics` |
| R4-4 | P3 | **等待回答时 working 行每秒空转**：`runStartedAt` 为 null 时仍起 1s 定时器 | 只在"运行中且有起点"时 tick |
| R4-5 | P3 | **新建文件的 diff 被误判成「已截断」**（收口第二轮发现） | 抽 `diffFileFromProposal`，`before=null` 按空基线计算（已随 0.0.5 修） |

## 11.3 复核通过（记录以免重复审）

| 项 | 结论 |
| --- | --- |
| 消息白名单 vs 协议 | `test/webview-messages.test.ts` 用映射类型强制"每个 kind 都要有样例且能解析"，新增消息忘放行会编译失败 |
| 自动批复与危险命令 | 带 `reason` 的提案不进自动批复（`shouldAutoApprove` 显式排除），并有单测 |
| guard 的 shell/other 分支 | `allowUnsafe` 最优先；`Edit & run` 后的命令会重新过策略（最多 3 轮） |
| 审批后回看 | 按 `toolCallId` 读 spool，不依赖 dialog 队列；过期有明确提示 |
| 缩略图 | 只读工作区内 ≤400KB 图片，失败静默；不进入 transcript 补丁 |
| 队列条 / 重试条 | 队列逐条列出；重试条在 `agent_start`/`auto_retry_end`/`agent_settled`/`message_start` 任一到达即清 |

## 11.4 覆盖缺口（继续留档）

| 缺口 | 说明 |
| --- | --- |
| 远端实机（M04） | 需要 devcontainer / SSH 主机；本机无法自动化 |
| 审批 → 撤销的 webview UI 回环 | 已有端口级集成，仍缺"面板 → 撤销按钮 → 计数"的界面级用例 |
| 编辑器快捷入口的宿主路径 | `collectEditorContext` / CodeActionProvider 只有类型检查，没有真机用例（VS Code API 难以在 jsdom 里桩到完整） |
