# 性能与资源预算

扩展寄生在用户的编辑器里：抢 CPU 用户会禁用你，占内存 VS Code 会变卡，RPC 打太密会把 pi 进程打满。所以预算必须是**可测、可回归、超标即阻断**的硬指标，而不是"尽量快"。

> 这些数字是**约束**，不是目标。不达标就是 bug，和功能缺陷同级。

## 1. 硬预算表

### 1.1 启动

| 指标 | 预算 | 测量方式 | 超标处理 |
| --- | --- | --- | --- |
| `activate()` 到注册完成 | ≤ 80ms | `performance.now()` 打点 | 阻断：把重活移到首次交互后 |
| `spawn` 到 `get_state` 首次响应 | ≤ 800ms (p50) / 1500ms (p95) | 三次冷启动取中位数 | 提示 + 记录到 OutputChannel |
| 打开侧边栏到可输入 | ≤ 1.2s (p50) / 2.0s (p95) | 首帧绘制时间戳 | 阻断（M1 起进 CI） |
| 首帧 patch 应用耗时 | ≤ 100ms | webview 侧 performance mark | 阻断：改为分片 patch |

### 1.2 空闲与 CPU

| 指标 | 预算 | 说明 |
| --- | --- | --- |
| 空闲 CPU（无运行时，10 分钟平均） | ≤ 0.5% 单核 | 空闲时**不允许**任何轮询；统计刷新只在 `agent_settled` 触发 |
| 常驻 `setInterval` | ≤ 2 个（且必须有明确的清理路径） | 优先改事件驱动 |
| 单次同步阻塞 | ≤ 50ms | 超过必须分片到 `setImmediate` 或 worker |
| 流式期间 CPU | ≤ 25% 单核 | 节流不足时的上限 |

### 1.3 内存

| 对象 | 预算 | 说明 |
| --- | --- | --- |
| extension host 增量 | ≤ 60MB | 空工作区 + 1 个空闲会话 |
| webview 堆 | ≤ 120MB（2000 条消息） | DevTools Memory 取 snapshot |
| 单会话消息节点 | 2000 条窗口，超出按批丢弃最旧（一次 200 条）并提示 | 归约器强制；补丁退化为一次 reset 后继续增量 |
| 单条工具输出驻留 | ≤ 200KB，超出截断 + 全文落临时文件 | 全文路径可点开 |
| 图片附件 | 单张 ≤ 5MB，单条消息 ≤ 4 张 | 超出即拒绝并提示 |
| pi 子进程 | **不是我们的预算**，但必须在状态抽屉展示 RSS | > 1.5GB 时提供"重启会话"入口；mac/Linux 用 `ps`，Windows 用 `tasklist`；采样不可用时隐藏该行 |

### 1.4 进程与句柄

| 指标 | 预算 |
| --- | --- |
| pi 进程总数 | 活跃 1 + 后台 ≤ `piBridge.maxIdleProcesses`（默认 2） |
| RSS 采样短命进程 | 每次采样 1 个 `ps`/`tasklist`（≤1s 超时）；只在握手与 `agent_settled` 触发，空闲零轮询 |
| 空闲进程回收 | 10 分钟（`idleTimeoutMs`），LRU |
| 未释放的监听器 / 定时器 / 子进程 | **0**（`dispose()` 必须可重入且被断言） |
| 打开的 WebviewPanel | ≤ 3（diff / 历史 / 设置），超出复用 |

### 1.5 渲染

| 指标 | 预算 |
| --- | --- |
| 流式刷新合并 | 最多 16ms 一帧（`requestAnimationFrame`） |
| 流式帧率 | ≥ 50fps（单条消息 5000 字符时） |
| 1000 条消息滚动 | ≥ 50fps（基准脚本） |
| 长列表渲染 | 2000 条窗口 + 行级 memo；不使用 `content-visibility`（实测会造成滚动条抖动） |
| 首屏渲染 | 只渲染可视区，不渲染全量历史 |

### 1.6 RPC 与带宽

| 指标 | 预算 |
| --- | --- |
| `get_session_stats` | ≤ 0.5 次/秒/会话（实际按 `agent_settled` + 2s 节流） |
| `get_state` | 不做定时轮询，仅握手/切换/`agent_settled` |
| 非 `prompt` 命令 | ≤ 20 次/秒/会话 |
| 单条 stdout 记录 | > 64MB 视为协议失步 → 记日志并重启进程 |
| postMessage 频率 | ≤ 1 次/帧；payload 必须增量 patch，禁止整份 transcript |

### 1.7 体积

| 产物 | 预算 |
| --- | --- |
| `dist/extension.js` | ≤ 1.5MB（未压缩） |
| webview bundle | ≤ 400KB gzip |
| 第三方 UI 控件增量 | ≤ 60KB gzip（D14 的退出条款） |
| `.vsix` | ≤ 15MB |
| 图标资源 | 单个 ≤ 100KB（PNG 已压缩） |

### 1.8 磁盘

| 项 | 预算 |
| --- | --- |
| 审批 spool | ≤ 20MB / 会话，24h 后清理 |
| 日志 | 滚动 3 份，每份 ≤ 5MB |
| 临时导出 | 用户目录 `.pi-bridge/exports/`，不自动清理，但每次导出提示位置 |
| 会话文件 | 由 pi 管理，扩展不复制 |

## 2. 启动预算分解

| 阶段 | 预算 | 优化手段 |
| --- | --- | --- |
| `activate` 注册命令/视图 | ≤ 80ms | 懒加载 webview bundle、延迟读配置 |
| `spawn` pi 子进程 | ≤ 300ms | 不做同步探测（如 `which`），失败再回退探测 |
| 握手（`get_state` + 能力探测） | ≤ 800ms | 四个探测命令并发，不串行 |
| webview 首帧 | ≤ 100ms | 先渲染骨架，数据到了再 patch |
| 合计（打开侧边栏 → 可输入） | ≤ 1.2s | 不阻塞在能力探测上，先允许输入 |

## 3. 降级阶梯

超标或用户机器较弱时，**按顺序**降级，每一步都可单独开关（`piBridge.performance.level`）。

> `piBridge.performance.level` 配置项是 M5 的计划项，当前尚未实现；M5 之前按 L0 运行。

| 级别 | 动作 | 影响 |
| --- | --- | --- |
| L0 正常 | — | — |
| L1 | 工具输出默认折叠到 8 行 | 无 |
| L2 | 关闭 thinking 块渲染（只留标记） | 看不到推理过程 |
| L3 | 流式刷新从 16ms 放宽到 32ms | 视觉略卡 |
| L4 | 虚拟列表 overscan ±20 → ±8 | 快速滚动可能有空白 |
| L5 | 状态刷新降到 5s，关闭自动 `get_messages` | 数字略滞后 |
| L6 | 释放 webview DOM，保留 VM，重新挂载时重放 | 切回时有 ≤200ms 白屏 |

**不允许**的降级：跳过审批、跳过协议校验、把事件丢掉不渲染。

## 4. 测量与回归

| 手段 | 何时 | 内容 |
| --- | --- | --- |
| `npm run bench` | M3 起，手动 + CI 夜间 | 流式吞吐、1000 条滚动、启动计时 |
| bundle 断言 | 每次 CI | 解析 `dist` 体积，超预算失败 |
| 手工基线 | 每个里程碑 | DevTools Performance + Memory snapshot，数字进 PR |
| 用户侧自检 | 设置面板「诊断」 | 显示 RSS、CPU 采样、RPC 计数，便于报问题 |

- `npm run bench` 读取 `bench-baseline.json` 比对：体积超基线 20% 失败，时间超 3 倍失败
  （时间受机器与负载影响大，3x 只兜底严重回归；体积是确定性指标）。
  更新基线用 `npm run bench:update`，并在 PR 里说明原因。
- 性能 PR 必须附**前后数字**与测量方法，不接受"感觉快了"。
- 回归阻断口径以 `bench.mjs` 为准：**体积 > 基线 1.2x**（确定性指标）或**时间 > 基线 3x**（机器差异兜底）
  即阻断合并；两者之外的人工观察不作为阻断依据，但要写进 PR 说明。

## 5. 反模式（出现即返工）

1. 在 `message_update` 上触发 `get_session_stats`（每条 delta 一次 RPC）。
2. 每个 delta 都 `setState`（必须 rAF 合并）。
3. 整棵消息树重渲染（必须 `key` + `memo` + 虚拟化）。
4. 把整份 transcript 反复 `postMessage`（必须增量 patch）。
5. 用 `setInterval` 轮询状态（必须事件驱动）。
6. 在 webview 里做 diff 计算（大文件放 Node 侧）。
7. 在 extension host 同步读大文件（`readFileSync`）。
8. 为"实时感"提高刷新频率而不做节流。
9. 未 `dispose` 的监听器（重启 pi 时累积）。
10. 把工具输出全量塞进 VM 后再决定折叠（先截断再入 VM）。

## 6. 资源生命周期

| 资源 | 建立 | 释放 |
| --- | --- | --- |
| pi 子进程 | 会话激活 | 空闲 10 分钟 / 会话关闭 / 扩展 deactivate |
| RPC 监听器 | 进程建立 | 进程销毁时统一 dispose |
| Webview | 视图可见 | 隐藏 5 分钟释放 DOM（保留 VM） |
| 定时器 | 需要时创建 | 每次 `agent_settled` 后清理 |
| spool 文件 | 每次审批 | 24h 清理任务（activate 时跑一次） |
| 临时输出 | 截断发生时 | 会话结束时清理 |

## 7. 验收（进 roadmap）

- [ ] M1：`activate` ≤ 80ms、打开侧边栏到可输入 ≤ 1.2s、bundle 在预算内
- [ ] M2：流式 ≥ 50fps、`get_session_stats` 调用 ≤ 0.5/s（埋点验证）
- [ ] M3：1000 条滚动 ≥ 50fps、内存 ≤ 120MB、无未释放监听器（`dispose` 断言）
- [ ] M4：进程数受 LRU 约束、空闲 10 分钟 CPU ≤ 0.5%
- [ ] M5：`npm run bench` 纳入 CI、性能回归 > 20% 阻断


### 1.9 2000 条长列表实测（2026-12-01）

- 数据：2000 条 assistant 消息，每条约 5 行 Markdown；滚动活跃窗口 9.65s。
- `content-visibility` 版本：DrawFrame 59.2fps、p95 帧间隔 22.5ms、主线程最长任务 10.2ms；但滚动条 thumb 明显上下抖动。
- 回退 `content-visibility` 后：人工确认无空白、无跳位；保留 2000 条窗口 + 行级 memo。
- 结论：A2 视觉验收通过；回退后的 FPS trace 未重录，必要时用 `npm run bench:render` + DevTools 复测。
