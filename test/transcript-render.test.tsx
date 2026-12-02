// @vitest-environment jsdom
/**
 * 渲染范围回归（R3-2）：一次 upsert 只应重新解析真正变化的那段 Markdown。
 *
 * 通过 mock 解析函数计数，验证 MessageRow/AssistantMessage/Markdown 的 memo 链路。
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageNode } from "../src/shared/protocol";
import type * as MarkdownParserModule from "../src/webview/messages/markdown-parser";

vi.mock("../src/webview/messages/markdown-parser", async (importOriginal) => {
  const actual = await importOriginal<typeof MarkdownParserModule>();
  return { ...actual, parseMarkdownBlocks: vi.fn(actual.parseMarkdownBlocks) };
});

import { parseMarkdownBlocks } from "../src/webview/messages/markdown-parser";
import { Transcript } from "../src/webview/surfaces/Transcript";
import { useAppStore } from "../src/webview/state/store";

const parse = vi.mocked(parseMarkdownBlocks);

/** 第 i 条助手消息。 */
function assistant(index: number, text = `内容 ${index}`): MessageNode {
  return {
    kind: "assistant",
    id: `a-${index}`,
    blocks: [{ kind: "text", text, done: true }],
    streaming: false,
    ts: index,
  };
}

afterEach(() => {
  cleanup();
  parse.mockClear();
  useAppStore.setState({ messages: [] });
});

describe("Transcript 渲染范围", () => {
  it("流式 upsert 只重解析变化的消息", () => {
    const nodes = Array.from({ length: 60 }, (_, index) => assistant(index));
    useAppStore.setState({ messages: nodes, transcriptRev: 1 });

    render(<Transcript />);
    expect(parse).toHaveBeenCalledTimes(60);
    parse.mockClear();

    act(() => {
      useAppStore.getState().applyOps([{ kind: "upsert", index: 59, node: assistant(59, "更新后的内容") }], 2);
    });
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenLastCalledWith("更新后的内容");
  });

  it("节点对象变化但文本没变时 Markdown 不再解析", () => {
    useAppStore.setState({ messages: [assistant(0), assistant(1)] });
    render(<Transcript />);
    parse.mockClear();

    const sameText: MessageNode = {
      ...(assistant(1) as Extract<MessageNode, { kind: "assistant" }>),
      usage: { input: 1, output: 2, total: 3, cost: 0.01 },
    };
    act(() => {
      useAppStore.setState({ transcriptRev: 1 });
      useAppStore.getState().applyOps([{ kind: "upsert", index: 1, node: sameText }], 2);
    });
    expect(parse).not.toHaveBeenCalled();
  });
});
