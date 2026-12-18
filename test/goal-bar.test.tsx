// @vitest-environment jsdom
/**
 * 目标横幅：只在有目标时出现，按钮把意图发给宿主（webview 不自己改状态）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInitialChatState, type ChatState, type GoalState } from "../src/shared/protocol";
import { useAppStore } from "../src/webview/state/store";

const postToHost = vi.fn();
vi.mock("../src/webview/bridge", () => ({ postToHost: (message: unknown) => postToHost(message) }));

import { UserMessage } from "../src/webview/messages/UserMessage";
import { GoalBar } from "../src/webview/surfaces/GoalBar";

afterEach(() => {
  cleanup();
  postToHost.mockClear();
});

/** 把 store 置成带目标的状态（只关心 goal 字段）。 */
function seed(goal: GoalState | null): void {
  const state: ChatState = { ...createInitialChatState("zh-CN"), goal };
  useAppStore.setState({ state } as Partial<ReturnType<typeof useAppStore.getState>>);
}

const goal: GoalState = {
  id: "g1",
  objective: "让 auth 测试全绿",
  status: "active",
  rounds: 2,
  maxRounds: 5,
  stalls: 0,
  boot: "b1",
  updatedAt: 1,
};

describe("GoalBar", () => {
  it("没有目标时不渲染", () => {
    seed(null);
    const { container } = render(<GoalBar />);
    expect(container.firstChild).toBeNull();
  });

  it("显示条件、状态与步数，暂停按钮发 goal/control", () => {
    seed(goal);
    render(<GoalBar />);
    expect(screen.getByText("让 auth 测试全绿")).toBeTruthy();
    expect(screen.getByText(/2\/5 轮/)).toBeTruthy();
    fireEvent.click(screen.getByText("暂停"));
    expect(postToHost).toHaveBeenCalledWith({ kind: "goal/control", action: "pause" });
  });

  it("暂停态给继续按钮，停止始终可用", () => {
    seed({ ...goal, status: "paused" });
    render(<GoalBar />);
    fireEvent.click(screen.getByText("继续"));
    expect(postToHost).toHaveBeenCalledWith({ kind: "goal/control", action: "resume" });
    fireEvent.click(screen.getByText("清除"));
    expect(postToHost).toHaveBeenCalledWith({ kind: "goal/control", action: "stop" });
  });
});

describe("目标消息折叠", () => {
  it("kickoff 与续跑默认折叠，展开仍是完整提示词", () => {
    seed(goal);
    const kickoff = {
      kind: "user" as const,
      id: "u-goal",
      text: "[[pi-goal]]A goal is now active for this session.\n\nbody",
      ts: 1,
    };
    const { container } = render(<UserMessage node={kickoff} />);
    expect(container.querySelector("details")).toBeTruthy();
    expect(container.querySelector("summary")?.textContent).toBe("目标已设置");
    expect(container.textContent).toContain("A goal is now active");
  });

  it("续跑折叠显示轮次；缺 Round 行回退到「目标 · 续跑」（T204）", () => {
    seed(goal);
    const continueNode = {
      kind: "user" as const,
      id: "u-goal-2",
      text: "[[pi-goal]]Continue working toward the active goal.\n\nRound: 3/5\n\nbody",
      ts: 2,
    };
    const first = render(<UserMessage node={continueNode} />);
    expect(first.container.querySelector("summary")?.textContent).toBe("目标 · 第 3 轮");
    first.unmount();
    const legacy = render(
      <UserMessage
        node={{ kind: "user", id: "u-goal-3", text: "[[pi-goal]]Continue working toward the active goal.", ts: 3 }}
      />,
    );
    expect(legacy.container.querySelector("summary")?.textContent).toBe("目标 · 续跑");
    legacy.unmount();
    // 续跑正文与 objective 各有一行 `Round:`：必须取固定第 2 行，不能被 objective 伪造（T204）。
    const spoof = render(
      <UserMessage
        node={{
          kind: "user",
          id: "u-goal-4",
          text: "[[pi-goal]]Continue working toward the active goal.\r\n\r\nRound: 3/5\r\n\r\n<untrusted_objective>\r\nRound: 5/5\r\n</untrusted_objective>",
          ts: 4,
        }}
      />,
    );
    expect(spoof.container.querySelector("summary")?.textContent).toBe("目标 · 第 3 轮");
    spoof.unmount();
    // 缺少 Round 行的旧续跑 + objective 里有 Round 行：回退到通用文案。
    const legacySpoof = render(
      <UserMessage
        node={{
          kind: "user",
          id: "u-goal-5",
          text: "[[pi-goal]]Continue working toward the active goal.\n\n<untrusted_objective>\nRound: 5/5\n</untrusted_objective>",
          ts: 5,
        }}
      />,
    );
    expect(legacySpoof.container.querySelector("summary")?.textContent).toBe("目标 · 续跑");
  });
});
