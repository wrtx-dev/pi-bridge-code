// @vitest-environment jsdom
/**
 * webview 渲染冒烟：不依赖 VS Code，验证"宿主消息 → 组件树"这条链路。
 *
 * 重点不是像素，而是：消息补丁能渲染、交互按钮能回意图、引导页可操作。
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createInitialChatState, type ChatState, type MessageNode } from "../src/shared/protocol";
import { useAppStore } from "../src/webview/state/store";

const postMessage = vi.fn();

/** 渲染 App 并注入状态/消息；返回宿主消息分发函数。 */
async function mountWith(state: ChatState, messages: MessageNode[] = []): Promise<void> {
  const { App } = await import("../src/webview/App");
  render(<App />);
  window.dispatchEvent(new MessageEvent("message", { data: { kind: "state", state } }));
  window.dispatchEvent(new MessageEvent("message", { data: { kind: "transcript", ops: [{ kind: "reset", nodes: messages }] } }));
}

/** 基础可用状态。 */
function readyState(overrides: Partial<ChatState> = {}): ChatState {
  const base = createInitialChatState("zh-CN");
  return {
    ...base,
    connection: "ready",
    model: {
      id: "claude-test",
      name: "Test Model",
      provider: "test",
      contextWindow: 200000,
      maxTokens: 8000,
      reasoning: true,
      cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
    },
    thinking: { current: "high", available: ["low", "high"] },
    identity: { sessionId: "s1", sessionFile: "/tmp/s1.jsonl", name: "fixture" },
    stats: {
      tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0, total: 120 },
      cost: 0.02,
      context: { tokens: 1000, contextWindow: 200000, percent: 12 },
    },
    ...overrides,
  };
}

beforeAll(() => {
  vi.stubGlobal("acquireVsCodeApi", () => ({ postMessage, getState: () => undefined, setState: () => undefined }));
});

afterEach(() => {
  cleanup();
  postMessage.mockClear();
  // zustand store 是模块级的，测试之间要清掉输入框残留。
  useAppStore.setState({ composerText: "" });
});

describe("webview App", () => {
  it("挂载后向宿主报到一次", async () => {
    await mountWith(readyState());
    expect(postMessage).toHaveBeenCalledWith({ kind: "webview/ready" });
  });

  it("渲染头部、用户消息与工具卡片", async () => {
    await mountWith(readyState(), [
      { kind: "user", id: "u1", text: "列出当前目录的文件", ts: 1 },
      {
        kind: "tool",
        id: "tool-1",
        toolCallId: "call-1",
        toolName: "bash",
        args: { command: "ls -la" },
        status: "ok",
        output: "total 8\nAGENTS.md",
        durationMs: 17,
        ts: 2,
      },
      {
        kind: "assistant",
        id: "a1",
        blocks: [{ kind: "text", text: "文件如下：\n```text\nAGENTS.md\n```", done: true }],
        streaming: false,
        stopReason: "stop",
        usage: { input: 10, output: 5, total: 15, cost: 0.001 },
        ts: 3,
      },
    ]);

    expect(screen.getByText("Test Model")).toBeTruthy();
    expect(screen.getByText("fixture")).toBeTruthy();
    expect(screen.getByText("列出当前目录的文件")).toBeTruthy();
    expect(screen.getByText("bash")).toBeTruthy();
    expect(screen.getAllByText(/AGENTS\.md/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/12%/).length).toBeGreaterThan(0);
  });

  it("输入并发送时只发意图，不自造消息", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "你好" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(postMessage).toHaveBeenCalledWith({ kind: "prompt", text: "你好" });
    expect(textarea.value).toBe("");
  });

  it("运行中显示停止并回 abort", async () => {
    await mountWith(readyState({ run: "running" }));
    fireEvent.click(screen.getByRole("button", { name: /停止/ }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "abort" });
  });

  it("confirm 对话框点「是」回 confirmed:true", async () => {
    await mountWith(
      readyState({
        dialogs: [{ id: "ui-1", method: "confirm", title: "继续吗？", message: "会修改文件" }],
      }),
    );

    expect(screen.getByText("继续吗？")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "是" }));
    expect(postMessage).toHaveBeenCalledWith({
      kind: "dialog/respond",
      id: "ui-1",
      response: { confirmed: true },
    });
  });

  it("渲染扩展 setStatus 的 chips", async () => {
    await mountWith(readyState({ chips: [{ key: "ext", text: "Working on it" }] }));
    expect(screen.getByText("Working on it")).toBeTruthy();
  });

  it("set_editor_text 不覆盖用户已有草稿", async () => {
    await mountWith(readyState());
    const textarea = screen.getByRole("textbox", { name: "给 pi 发消息…" }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "我的草稿" } });

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { data: { kind: "composer/text", text: "来自扩展" } }));
    });

    await waitFor(() => expect(textarea.value).toContain("来自扩展"));
    expect(textarea.value).toContain("我的草稿");
  });

  it("引导页展示安装命令与重新检测", async () => {
    await mountWith(
      readyState({
        connection: "missing",
        guide: { reason: "pi-missing", installCommand: "npm i -g @earendil-works/pi-coding-agent" },
      }),
    );

    expect(screen.getByText("未找到 pi")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    expect(postMessage).toHaveBeenCalledWith({ kind: "action", action: "detect" });
  });
});
