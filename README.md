# Pi Bridge

<img src="assets/icon.svg" width="72" height="72" alt="Pi Bridge 图标">

在 VS Code 侧边栏与 `pi` coding agent 对话的扩展。pi 以 `pi --mode rpc` 作为子进程运行，双方用 JSONL 协议通信。

```bash
pi --mode rpc --no-session
```

交互参考 Cline（工具调用卡片、写入前 diff 审批、会话分叉）与 GitHub Copilot Chat（侧边栏对话、`@` 文件引用、`/` 斜杠命令、选区引用），但**能力上限严格等于 pi RPC 协议**：协议做不到的事，本扩展不做，也不模拟 pi 的终端界面。

## 文档地图

| 文件 | 内容 |
| --- | --- |
| [`AGENTS.md`](./AGENTS.md) | 唯一的协作契约：决策、目录结构、协议铁律、规范、命令 |
| [`CLAUDE.md`](./CLAUDE.md) | 仅引用 `AGENTS.md` |
| [`docs/architecture.md`](./docs/architecture.md) | 总体形态、进程模型、数据流、审批机制、风险 |
| [`docs/rpc-adapter.md`](./docs/rpc-adapter.md) | 33 条 RPC 命令的 UI 归属、事件映射、状态机、错误分类 |
| [`docs/ui-and-state.md`](./docs/ui-and-state.md) | 组件树、状态模型、交互细则、性能与可访问性 |
| [`docs/settings-mapping.md`](./docs/settings-mapping.md) | 设置三层映射（L1 运行时 / L2 启动参数 / L3 settings.json） |
| [`docs/roadmap.md`](./docs/roadmap.md) | M1–M5 里程碑与可勾选的验收标准 |
| [`docs/status-surfaces.md`](./docs/status-surfaces.md) | 25 项可观测状态 → 呈现位置（唯一清单） |
| [`docs/engineering.md`](./docs/engineering.md) | 编码 / 注释 / 测试 / 构建 / 安全 / 常见坑 |
| [`docs/git-workflow.md`](./docs/git-workflow.md) | 分支、提交（中文）、合并时机、发布与 Marketplace |
| [`docs/prototypes/`](./docs/prototypes/README.md) | 5 个界面的 SVG 原型（明暗两套）+ 编号图例 |
| [`assets/`](./assets/README.md) | 图标真源 `icon.svg` 与派生规则（PNG / 活动栏单色版） |

原型速览：

| 界面 | 深色 | 浅色 |
| --- | --- | --- |
| 主聊天面板 | [chat-main.dark.svg](./docs/prototypes/chat-main.dark.svg) | [chat-main.light.svg](./docs/prototypes/chat-main.light.svg) |
| 扩展交互层 | [extension-ui.dark.svg](./docs/prototypes/extension-ui.dark.svg) | [extension-ui.light.svg](./docs/prototypes/extension-ui.light.svg) |
| Diff 审批视图 | [diff-review.dark.svg](./docs/prototypes/diff-review.dark.svg) | [diff-review.light.svg](./docs/prototypes/diff-review.light.svg) |
| 历史与会话树 | [history-fork.dark.svg](./docs/prototypes/history-fork.dark.svg) | [history-fork.light.svg](./docs/prototypes/history-fork.light.svg) |
| 设置面板 | [settings.dark.svg](./docs/prototypes/settings.dark.svg) | [settings.light.svg](./docs/prototypes/settings.light.svg) |

## 协作约定（摘要）

完整规则见 `AGENTS.md`，这里只列三条最容易踩的：

1. **需求先过契约**：任何需求的增加、修改、删除，先改 `AGENTS.md`；涉及 UI 的同步改原型，然后才写代码。
2. **原型是位置契约**：对齐区域、顺序、宽度与层级，不追求像素级复刻；结构不一致必须先改原型。
3. **分支模型**：`feature/*`（从 `develop` 切出）→ `develop` → 验证评审 → `main`；发布在 `main` 打 `vX.Y.Z` tag 并创建 `release/vX.Y.Z`；hotfix 从 release 切出，修完合回 release → develop → main（详见 `docs/git-workflow.md`）。
4. **提交用中文**：一个功能或一次大改完成就 commit；合并只在必要时进行。
5. **版本号**从 `v0.0.1` 起；tag 带 `v` 前缀，与 `package.json` 的 `version` 一致。

## 当前状态

**设计阶段**：契约、设计文档与原型已完成，代码尚未落地。下一步是 `docs/roadmap.md` 的 M1（最小对话闭环）。

## 重新生成资源

```bash
python3 docs/prototypes/generate.py   # SVG 原型（4 界面 × 明暗两套）
sh scripts/render-icons.sh            # 图标位图（从 assets/icon.svg 派生）
```

两组产物都是生成物，**不要手改**：改 `docs/prototypes/generate.py` 或 `assets/icon.svg` 后重新运行即可。

## 许可证

[MIT](./LICENSE) —— 与 pi 项目一致。本扩展只依赖 pi 的 RPC 协议，不包含 pi 的代码。
