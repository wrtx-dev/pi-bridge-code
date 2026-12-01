// @vitest-environment jsdom
/**
 * 审批 → 撤销的 **webview 侧 UI 回环**（`review-0.0.1.md §10.4` 覆盖缺口的另一半）。
 *
 * 宿主侧编排（`readProposalDetail` → 分类 applied/created → `git restore`）已由
 * `approval-ledger.integration.test.ts` 用真实临时 git 仓库覆盖；这里补的是它到界面之间的那段：
 *
 *   提案到达 → 审批卡显示文件与 ±行数 → 点 Apply 发出回包 → 宿主回写「已应用」与撤销计数
 *   → 状态行出现「撤销 N」→ 点它发出 revert 意图 → 非 git 仓库时按钮禁用并说明原因。
 *
 * 断言的是"意图与渲染"，不碰真实 git（用例在仓库目录里跑，不能执行 restore）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  createInitialChatState,
  PROPOSAL_TITLE_PREFIX,
  type ChatState,
  type DialogRequest,
  type MessageNode,
} from "../src/shared/protocol";
import { useAppStore } from "../src/webview/state/store";
import { postMessage } from "./setup-webview";

/** 一条等待审批的 select（标题前缀让界面按审批卡渲染）。 */
const PROPOSAL: DialogRequest = {
  id: "d-1",
  method: "select",
  title: `${PROPOSAL_TITLE_PREFIX}tc-1`,
  options: ["Apply", "Reject", "Apply all"],
  proposal: {
    toolName: "edit",
    command: null,
    files: [
      { path: "src/a.ts", existed: true, additions: 3, deletions: 1 },
      { path: "src/new.ts", existed: false, additions: 12, deletions: 0 },
    ],
  },
};

/** 已应用的工具卡片（宿主在 `tool_execution_end` 时写下 `approval`）。 */
const APPLIED_TOOL: MessageNode = {
  kind: "tool",
  id: "tool-tc-1",
  ts: 1,
  toolCallId: "tc-1",
  toolName: "edit",
  status: "ok",
  args: { path: "src/a.ts" },
  output: "ok",
  approval: "applied",
  durationMs: 120,
};

/** 基础可用状态；`overrides` 用来造"提案在等""撤销计数 > 0""非 git 仓库"。 */
function readyState(overrides: Partial<ChatState> = {}): ChatState {
  return {
    ...createInitialChatState("zh-CN"),
    connection: "ready",
    ...overrides,
  };
}

/** 挂载 App 并推入状态与消息，返回宿主消息分发函数。 */
async function mount(state: ChatState, messages: MessageNode[] = []): Promise<void> {
  const { App } = await import("../src/webview/App");
  render(<App />);
  const dispatch = (data: unknown): void => {
    window.dispatchEvent(new MessageEvent("message", { data }));
  };
  dispatch({ kind: "state", state });
  dispatch({ kind: "transcript", ops: [{ kind: "reset", nodes: messages }] });
}

afterEach(() => {
  cleanup();
  postMessage.mockClear();
  // store 是模块级单例：不重置会让下一条用例继承上一条的状态。
  act(() => {
    useAppStore.setState({ state: createInitialChatState("zh-CN"), messages: [] });
  });
});

describe("审批 → 撤销 webview 回环", () => {
  it("提案卡显示文件与 ±行数，点 Apply 发出带 id 的回包", async () => {
    await mount(readyState({ dialogs: [PROPOSAL] }));

    expect(screen.getByText(/edit/)).toBeTruthy();
    expect(screen.getByText("src/a.ts")).toBeTruthy();
    expect(screen.getByText("src/new.ts")).toBeTruthy();
    // 两个文件各一行 +N −M（\u00a0 不在文案里，直接按文本片段找）。
    expect(screen.getByText("+3")).toBeTruthy();
    expect(screen.getByText("−1")).toBeTruthy();
    expect(screen.getByText("+12")).toBeTruthy();

    // 选项按审批语义本地化，不能把线协议里的 "Apply" 原样丢给用户。
    const apply = screen.getByRole("button", { name: "应用" });
    fireEvent.click(apply);

    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-1",
      response: { value: "Apply" },
    });
  });

  it("点 Reject 回包拒绝值，且不改写选项 id", async () => {
    await mount(readyState({ dialogs: [PROPOSAL] }));
    fireEvent.click(screen.getByRole("button", { name: "驳回" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "d-1",
      response: { value: "Reject" },
    });
  });

  it("Apply 之后宿主回写：卡片标记已应用、状态行出现撤销计数", async () => {
    await mount(readyState({ dialogs: [] }), [APPLIED_TOOL]);
    expect(screen.getByText("已应用")).toBeTruthy();

    // 宿主在审批通过后把 revertableFiles 推进 VM（`ApprovalLedger.rememberProposal`）。
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "state", state: readyState({ git: { isRepo: true, revertableFiles: 2 } }) },
        }),
      );
    });

    const revert = await screen.findByRole("button", { name: "撤销 2" });
    fireEvent.click(revert);
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "revert" });
  });

  it("非 git 仓库：撤销按钮禁用并给出原因，点了也不发消息", async () => {
    await mount(readyState({ git: { isRepo: false, revertableFiles: 3 } }));

    const revert = await screen.findByRole("button", { name: "撤销 3" });
    expect((revert as HTMLButtonElement).disabled).toBe(true);
    expect(revert.getAttribute("title")).toContain("不是 git 仓库");
    fireEvent.click(revert);
    expect(postMessage).not.toHaveBeenCalledWith({ kind: "action", action: "revert" });
  });

  it("没有待撤销文件时不渲染撤销入口", async () => {
    await mount(readyState({ git: { isRepo: true, revertableFiles: 0 } }));
    expect(screen.queryByRole("button", { name: /撤销/ })).toBeNull();
  });
});
