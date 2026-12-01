import { describe, expect, it } from "vitest";
import { __stub } from "./stubs/vscode";
import { StatusBar } from "../src/extension/views/status-bar";
import { createInitialChatState, type ChatState } from "../src/shared/protocol";

/** 造一个状态，只覆盖本用例关心的字段。 */
function state(overrides: Partial<ChatState>): ChatState {
  return { ...createInitialChatState("zh-CN"), ...overrides };
}

/** 当前状态栏文字（取最后一次创建的那个 item）。 */
function textOf(bar: StatusBar, value: ChatState): string {
  bar.update(value);
  return __stub.statusBarItems.at(-1)?.text ?? "";
}

describe("StatusBar", () => {
  it("区分「没打开文件夹」与「没装 pi」", () => {
    const bar = new StatusBar();
    expect(textOf(bar, state({ connection: "missing", guide: { reason: "no-workspace", installCommand: "" } }))).toContain(
      "请先打开文件夹",
    );
    expect(textOf(bar, state({ connection: "missing", guide: { reason: "pi-missing", installCommand: "" } }))).toContain(
      "未找到 pi",
    );
  });

  it("运行中 / 等待用户 / 就绪三种状态可区分", () => {
    const bar = new StatusBar();
    expect(textOf(bar, state({ connection: "ready", run: "running" }))).toContain("运行中");
    expect(textOf(bar, state({ connection: "ready", run: "waiting-user" }))).toContain("等待你");
    expect(textOf(bar, state({ connection: "ready", run: "idle" }))).toContain("就绪");
  });

  it("tooltip 带模型与 pid，点击打开聊天", () => {
    const bar = new StatusBar();
    const value = state({
      connection: "ready",
      model: {
        id: "m",
        name: "Model",
        provider: "p",
        contextWindow: 1,
        maxTokens: 1,
        reasoning: false,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
      process: { pid: 123, restarts: 0, executable: "/bin/pi", rssBytes: null },
    });
    bar.update(value);
    const item = __stub.statusBarItems.at(-1);
    expect(item?.tooltip).toContain("p/m");
    expect(item?.tooltip).toContain("123");
    expect(item?.command).toBe("piBridge.openChat");
  });

  it("dispose 可重入", () => {
    const bar = new StatusBar();
    bar.dispose();
    expect(() => bar.dispose()).not.toThrow();
  });
});
