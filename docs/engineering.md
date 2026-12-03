# 工程规范

> 本文件是 `AGENTS.md` 的展开层（渐进式披露的第二层）。红线在 `AGENTS.md`，这里是落地细节。

## 1. 语言与命名

| 项 | 规则 |
| --- | --- |
| 语言 | TypeScript 5.x，`strict: true`，`noUncheckedIndexedAccess: true` |
| 文件 | `kebab-case.ts`；React 组件文件用 `PascalCase.tsx` |
| 类型 / 组件 | `PascalCase` |
| 函数 / 变量 | `camelCase` |
| 常量 | `SCREAMING_SNAKE_CASE`（仅真正的编译期常量） |
| 协议字段 | **原样保留** pi 的 `snake_case`（`session_id` 一律不改成 `sessionId`），不得重命名 |
| 事件名 | 保留 pi 的字符串字面量（`agent_settled`、`tool_execution_end`…），不包装成驼峰枚举 |

## 2. 类型与错误

- 禁止 `any`；外部 JSON 的边界用 `unknown` + 手写 type guard（`isSessionEvent(rec): rec is SessionEvent`）。
- 协议类型集中在 `src/shared/protocol.ts`，**一处定义，双向复用**；`records.ts` 只做 pi 侧的镜像与窄化。
- 与 `vscode` 的交互只在 `src/extension/**`；`webview/**` 与 `shared/**` 不得 import `vscode`（构建期用 ESLint 规则拦截）。
- 每个 RPC 命令封装成一个方法（`client.setModel(provider, modelId)`），不把裸 `send()` 暴露给业务层。
- 错误必须分类：`ProtocolError`（解析/失步）、`CommandRejected`（`success:false`）、`TransportError`（进程/管道）、`TimeoutError`。四类在 UI 上的表现不同（见 `docs/rpc-adapter.md §8`）。
- 不用 `catch (e) {}` 吞异常。要么处理，要么带上下文重抛。

## 3. 注释规范（强制）

**函数级注释是硬要求**，行内注释按需但不得缺失关键推理。

```ts
/**
 * 把 pi 的 JSONL 字节流切成记录。
 *
 * 只按 LF(0x0A) 切分：pi 的字符串里可能出现 U+2028 / U+2029，
 * 用 readline 或 splitLines 会错误拆帧（见 docs/rpc-adapter.md §11 铁律 1）。
 *
 * @param onRecord 每解析出一条记录调用一次；解析失败时抛 ProtocolError
 * @returns push 与 reset 两个方法，调用方负责在 dispose 时 reset
 */
export function createRecordDecoder(onRecord: (rec: unknown) => void): RecordDecoder {
  // 用 string 累积而非 Buffer 拼接：解码是流式的，避免多字节字符被切开
  let buf = "";
  ...
}
```

要求：

1. **每个导出函数 / 类 / 常量组必须有 TSDoc**：一句话说明做什么、为什么这么设计（若有非显而易见的选择）、参数与返回值、抛什么。
2. **每个非导出但超过 10 行的函数也要有注释**，可以只有两行。
3. **行内注释写"为什么"**：协议怪癖（标注 pi 版本）、绕过某个浏览器怪癖、性能取舍、失败模式。不要写"// 循环数组"。
4. **协议相关注释必须标注 pi 版本**：`// pi 1.7.0: compaction_end.result 在 aborted 时缺失`。
5. **TODO 必须带责任与条件**：`// TODO(M3): guard 未加载时退回只读，见 docs/roadmap.md#M3`。无主体的 TODO 不允许合入。
6. 不给显而易见的代码加注释；不为满足行数而写注释。

React 组件同样适用：组件顶部写清「渲染什么 + 数据来源 + 交互副作用」。

## 3.1 工具使用纪律（R14）

查看文件用 `read`，改文件用 `edit`/`write`；`bash` 只用于测试、构建、git、进程/网络探测等真正的命令操作。
禁止用 `cat`、`sed`、`python3 - <<` 等 shell 手段替代文件读写编辑，避免会话审计里只剩 bash 卡片，
也避免绕过编辑工具的 diff/审批链路。

## 4. 测试

| 层 | 工具 | 覆盖要求 |
| --- | --- | --- |
| 纯函数（framing / transcript / diff / 格式化的数字） | Vitest | 必须有；边界用例优先 |
| RPC 客户端 | Vitest + 内存流 | 必须有：id 关联、并发、超时、`success:false`、dialog 回包 |
| guard 扩展 | Vitest + 桩 `ctx.ui` | 必须有：allow / block / 异常 / allowlist |
| webview 组件 | Vitest + Testing Library | 关键交互（抽屉打开、内联确认、队列条） |
| 端到端 | `@vscode/test-electron` + 假 pi 回放 | M3 起，覆盖一条完整链路 |

- 所有协议 fixture 放 `test/fixtures/rpc/*.jsonl`，文件名带 pi 版本：`pi-1.7.0-stream-text.jsonl`。
- 断言 VM 快照，而不是断言 DOM 文本。
- 修复 bug 必须先加一个失败用例。

### 4.1 交付前的 subagent 审查（R13）

**触发**：**每一次 commit 之前**。先 `git add -A`（忽略项照旧忽略），以**暂存树**跑四道门
（`typecheck → lint → test → build`），再把 `git diff --cached` 正文和 `git status --short` 交给只读 subagent 审查。
审查不通过不得 commit。

**前提**：当前 agent 环境支持 subagent（Pi Bridge 的 `/pi-agent` 或 `pi_subagent`）。subagent 默认关闭（D27），
环境支持但**未开启或临时不可用**（含临时模型不可用）视为未交付：先开启/恢复后必须跑。subagent 只有 `read/grep/find/ls`，
不能执行 git，所以主 agent 必须把本次 diff 正文贴进任务，而不是只给文件列表。

**怎么跑**：

```bash
/pi-agent --role review "审查本次 commit 的 diff（正文如下）+ 受影响的契约文档。按 review 角色检查正确性、回归、
边界与测试缺口、竞态、资源泄漏、安全边界、契约漂移、门禁条款自洽性。只报具体问题（file:line + 级别 + 影响 + 修法），
没有问题就明确说 No findings。\n\n<git diff --cached 正文>"
```

**"干净"的判据**：

1. **P0/P1/P2 当轮修完，不得登记成欠账**；P3 要么当轮修掉，要么登记进 `docs/todo.md` 并写理由。
2. **任何文件改动之后**（含 P3 修复、补证据、格式调整）：先 `git add -A`，以**暂存树**重跑四道门，
   重新取 `git diff --cached` 重跑 review；唯一无需重跑的情况是零文件改动且结论不变。
3. 直到某一轮**没有未解决的 P0/P1/P2** 才允许 commit；复审重复命中原项算阻断，不算"新增"。

**证据**：提交说明正文写 `review: <role>/<轮次>/<结论或 No findings>`；详情写进 `docs/todo.md`
对应项的证据列 + §4 变更记录一行；问题多时落到 `docs/review-<version>.md`。
例外：规则落地/收尾提交允许把本轮结论只写进提交说明，并在**紧邻的下一个提交**补证据列；
该下一提交同样要重跑门禁与本 review。

**例外**：仅当**宿主完全不支持** subagent（例如未安装 pi、`pi --print` 无法运行；需附命令与报错）时，
提交说明正文写「未跑 subagent review：<命令与报错>」。`subagentEnabled=false` 或临时模型不可用不属于此类：
先恢复/开启后必须跑，否则视为未交付，不得 commit。

**边界**：subagent 只读、不给写权限；它的结论仍需主 agent 复核——它可能误报，也可能漏报；
主 agent 仍对最终质量负责。

## 5. 构建与产物

| 产物 | 命令 | 说明 |
| --- | --- | --- |
| `dist/extension.js` | esbuild | 单文件、CommonJS、`external: vscode` |
| `dist/webview/*` | Vite | 带 hash 的静态资源，CSP nonce 注入 |
| `dist/pi-guard.js` | esbuild | 注入给 pi 的扩展，独立产物、无 vscode 依赖 |
| `assets/icon-*.png` | `scripts/render-icons.sh` | 由 `assets/icon.svg` 派生 |
| `docs/prototypes/*.svg` | `docs/prototypes/generate.py` | 位置契约原型 |

- 四份 TS 配置：`tsconfig.extension.json`、`tsconfig.webview.json`、`tsconfig.json`（引用两者）、`tsconfig.test.json`（测试专用，含 DOM 与 Node 两种 lib，不参与构建）。
- 体积预算：`dist/extension.js` ≤ 1.5MB；webview gzip ≤ 400KB；新增运行时依赖按 `AGENTS.md §5` 的依赖白名单审批。
- sourcemap 只在 `--watch` 与预发布包中生成。

## 6. 安全

- 默认保守：工作区未信任时 `edit` / `write` / `bash` 一律需要批准；破坏性命令走审批，不可逆命令需二次确认。
- 保护路径默认：`.git/**`、`node_modules/**`、`.env*`、`**/*.pem`、`**/*.key`、`**/.ssh/**`。
- 不读取、不存储、不代理 API key；认证全部交给 pi。
- `spawn` 而非 `exec`；`cwd` 固定为工作区根；不拼 shell 字符串。
- 导出/分享前提示可能含敏感内容。
- 不发送任何遥测。

## 7. 性能与资源

**所有数字的唯一出处是 `docs/performance.md`**（启动、CPU、内存、进程、渲染、RPC 频率、体积、磁盘、降级与明确不做、反模式）。本文件不复制预算表，避免两处数字不一致。

写代码时只需要记住三条：

1. 空闲时**零轮询**，一切事件驱动。
2. 渲染**按帧合并**，状态**按需刷新**（`agent_settled` + 2s 节流）。
3. 新功能上线前跑一次 `npm run bench`，数字写进 PR。

## 7.1 调试启动

`.vscode/launch.json` 有两套配置：

| 配置 | 参数 | 用途 |
| --- | --- | --- |
| 隔离（默认，F5 第一个） | `--disable-extensions` | 只加载本扩展与内置扩展；排查"扩展宿主被杀/闪退"时先切到这里 |
| 隔离 + 调试器 | `--disable-extensions` | 需要在启动阶段就挂调试器时尝试；若扩展宿主被终止，改用下面的 attach |
| Attach to Dev Host (9229) | `pwa-node` attach + `preLaunchTask: npm: dev:host:debug` | 调试断点：一条配置完成源码构建、起宿主、等待 inspector、attach 并继续；默认非暂停式，激活阶段断点用 `--break`；Reload 后再次 F5 复用现有 inspector |

`extensionHost` 调试启动在本机 VS Code 上不可靠：扩展宿主会先正常加载，随后在 ~2s 内被终止（`main.log` 里 `exited with code: 15`/`killed`，内置 Copilot 等即使隔离也会加载）。断点调试统一走 attach 配置；`extensionHost` 的两条配置只用于快速冒烟。

`npm run dev:host` 的 profile **必须放在工作区之外**（默认 `~/.pi-bridge-dev-profile`）。把 VS Code 的 user-data-dir 放进被打开的工作区，会让它监听自己的日志/SQLite/缓存，表现为超长任务、卡死或窗口直接消失；脚本对这种情况会拒绝启动。

## 7.2 启动诊断日志（仅调试）

诊断日志**默认关闭**：生产安装与普通运行不创建目录、不写盘、不产生 I/O。只有以下情况启用：

| 日志 | 启用条件 | 位置 |
| --- | --- | --- |
| 扩展激活/会话阶段 | `ExtensionMode.Development`（F5、`npm run dev:host`）或显式 `PI_BRIDGE_DIAGNOSTICS=1` | `<globalStorage>/diagnostics.log` |
| 开发宿主启动器 | `npm run dev:host -- --trace` 或 `PI_BRIDGE_TRACE=1` | `<profile>/diagnostics/launcher.log`（同时给 VS Code 加 `--log trace`） |
| VS Code trace | launch.json 的「隔离 + 详细日志」配置，或启动器的 `--trace` | 对应 user-data-dir 的 `logs/<session>/` |

记录只包含阶段事件、子进程 PID/退出信息、inspector 等待结果，不记录 prompt、会话内容或环境变量。

若扩展的 `diagnostics.log` 不存在，说明宿主可能在扩展激活入口前已退出。此时给 `dev:host` 加 `--trace` 重跑，并查看对应 user-data-dir 的 `logs/<session>/main.log`、`exthost.log` 与操作系统崩溃报告。

## 8. 常见坑（踩过就别再踩）

1. 用 `readline` 解析 stdout → 遇到 `U+2028` 拆帧崩溃。
2. 以为 `agent_end` 就是结束 → UI 提前解锁，下一条 prompt 撞上 "already streaming"。
3. 流式收尾时把累积文本再叠加一次 delta → 内容重复。**权威内容永远覆盖**。
4. 忘记给命令带 `id` → 并发下响应错配（例如模型选择串台）。
5. `abort` 前不先 `clear_queue` → 队列里的消息继续执行，用户以为"停了"。
6. 在 `tool_call` 里同步返回审批结果 → guard 拿不到用户决策，只能一律放行。
7. 把 `extension_ui_request` 当普通事件忽略 → pi 一直等，表现为"卡死无输出"。
8. 会话切换时复用旧进程 → 消息历史串台。切换必须换进程（D1）。
9. 在 webview 里存业务状态 → 侧边栏隐藏/重建后丢状态。状态只在 extension host。
10. 硬编码颜色 → 亮色主题下白字白底。
11. 并行弹多个扩展交互 → 用户回答 A 时 B 已超时。必须 FIFO 串行。
12. 只实现 `confirm` 就以为"对话框做完了" → 用 `select`/`editor` 的扩展直接卡死。
13. 在 `message_update` 上触发 `get_session_stats` → 每条 delta 一次 RPC，进程被打满。
14. 把状态数字在两处各算一遍 → 必然不同步（见 `docs/status-surfaces.md` 开头的规则）。
