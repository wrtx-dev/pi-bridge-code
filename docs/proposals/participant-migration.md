# `@pi` 迁移评估（T192 / T113）

> 触发：VS Code Copilot Chat 在默认 Copilot harness 中弃用 `chatParticipants`（Local harness 计划 2027-02 移除），
> 当前 `@pi` 参与者依赖 `contributes.chatParticipants`。本文件只给出结论与选项，**不实现迁移**，等待用户决策。

## 现状

- `@pi`（`src/extension/copilot/participant.ts`）只做**只读一次性进程**：转发文本/引用/选区到 `pi --print` 或
  `runReadOnly`，流式回 `ChatResponseStream`，结尾给「在 Pi Bridge 中继续」按钮；不写盘、不审批。
- 只读能力已经同时以 **language model tools**（`#piProblems` / `#piSelection` / `#piSubagent`）暴露给 Copilot
  harness，三者不依赖 `chatParticipants`。
- 把同一请求送回侧边栏的按钮命令 `piBridge.continueInChat` 与参与者无耦合。

## 可选项

| 方案 | 内容 | 成本 | 收益 / 风险 |
| --- | --- | --- | --- |
| A. 保持现状 + 跟踪 | 继续使用 `@pi`，等上游移除前只维护只读 tools | 最低（当下 0） | 2027-02 后在默认 harness 中 `@pi` 失效；Local harness 仍可用；失败面可接受（工具仍在、侧边栏仍完整） |
| B. 迁移为 Copilot agent plugin（skills + MCP/extension tools） | 发布独立 plugin 包，skill 说明「何时用 Pi Bridge 工具」，长任务走 `#piSubagent`，写盘路径不搬（仍只在侧边栏） | 中高：需新发布物、市场审核、版本与本仓库同步，且 RPC 能力之外的只读能力需重包 | 不依赖 `chatParticipants`；但「在 Copilot 里继续做」的入口消失，必须走侧边栏 |
| C. 只保留 extension tools，移除 `@pi` | 删除参与者与对应测试/命令按钮，引导用户在 Chat 里显式调用 `#piSelection`/`#piProblems`/`#piSubagent` | 低（删代码+文档/冒烟调整） | 无弃用风险；失去自由文本问答入口，Copilot 用户必须知道工具名 |

## 建议（待用户决策）

- **短期（现在）**：不做迁移；按 D27/D30 维护只读 tools（方案 A）。`@pi` 在 Local harness 继续可用，
  并在文档/CHANGELOG 标注默认 harness 的限制（已有 M09 人工验收项）。
- **触发再评估**：当 VS Code 稳定版开始对 `@pi` 报弃用/禁用，或用户明确要求在默认 harness 内继续问答时，
  优先选 **B**（若要保住自然语言入口）或 **C**（若接受显式工具调用）。两者都**不**将写盘/审批迁出侧边栏。

## 边界

- 不新增 `chatParticipants` 内部依赖，不依赖提案 API（T111 已修复）。
- 若将来选 B/C，需按 R1 先改 `AGENTS.md §3.1/§3.2`/D27 与 `docs/proposals/vscode-capabilities.md`，再动代码。
