import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MessageNode } from "../src/shared/protocol";
import { toPiEvent, type PiEvent, type PiMessage } from "../src/extension/rpc/records";
import {
  createTranscriptState,
  MAX_TRANSCRIPT_MESSAGES,
  reduceTranscript,
  seedTranscript,
  type TranscriptState,
} from "../src/extension/core/transcript";

const FIXTURE = new URL("./fixtures/rpc/pi-1.7.0-bash-ls.jsonl", import.meta.url);

/** 读取录制的真实 pi 输出，转成归一化事件序列（响应记录不参与归约）。 */
function loadFixtureEvents(): PiEvent[] {
  return readFileSync(FIXTURE, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((record) => record.type !== "response")
    .map((record) => toPiEvent(record));
}

/** 回放事件序列。 */
function replay(events: readonly PiEvent[]): TranscriptState {
  return events.reduce<TranscriptState>((state, event) => reduceTranscript(state, event), createTranscriptState());
}

/** 造一条助手消息，减少测试里的样板。 */
function assistantMessage(timestamp: number, text: string, stopReason = "stop"): PiMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    timestamp,
    stopReason,
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { total: 0.01 } },
  };
}

describe("transcript reducer（真实 fixture 回放）", () => {
  const events = loadFixtureEvents();
  const state = replay(events);
  const messages = state.messages;

  it("消息顺序与类型正确：user → assistant(toolCall) → tool → assistant(thinking+text)", () => {
    expect(messages.map((node) => node.kind)).toEqual(["user", "assistant", "tool", "assistant"]);
  });

  it("不渲染 system / toolResult 消息，只保留一条用户消息", () => {
    const users = messages.filter((node) => node.kind === "user");
    expect(users).toHaveLength(1);
    expect(users[0]?.kind === "user" ? users[0].text : "").toContain("列出当前目录");
    expect(messages.filter((node) => node.kind === "assistant")).toHaveLength(2);
  });

  it("工具卡片落定状态、输出与耗时", () => {
    const tool = messages.find((node): node is Extract<MessageNode, { kind: "tool" }> => node.kind === "tool");
    expect(tool).toBeDefined();
    expect(tool?.toolName).toBe("bash");
    expect(tool?.status).toBe("ok");
    expect(tool?.output).toContain("AGENTS.md");
    expect(tool?.durationMs).toBeTypeOf("number");
    expect(tool?.args).toMatchObject({ command: "ls -la" });
  });

  it("思考块与正文都来自权威覆盖，流式标记已收尾", () => {
    const last = messages.at(-1);
    expect(last?.kind).toBe("assistant");
    if (last?.kind !== "assistant") throw new Error("expected assistant");
    expect(last.streaming).toBe(false);
    expect(last.blocks.map((block) => block.kind)).toEqual(["thinking", "text"]);
    const text = last.blocks.find((block) => block.kind === "text");
    expect(text?.kind === "text" ? text.text : "").toContain("当前目录");
    expect(last.usage?.total).toBeGreaterThan(0);
  });

  it("同一事件序列回放两次结果一致（幂等）", () => {
    const twice = replay([...events, ...events]);
    expect(twice.messages).toEqual(state.messages);
  });
});

describe("transcript reducer（边界）", () => {
  it("message_start 重复时按 id 去重", () => {
    const message: PiMessage = { role: "user", content: "hi", timestamp: 1 };
    let state = createTranscriptState();
    state = reduceTranscript(state, { type: "message_start", message });
    state = reduceTranscript(state, { type: "message_start", message });
    expect(state.messages).toHaveLength(1);
  });

  it("delta 之后用 text_end 权威覆盖", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 2, stopReason: "pending" },
    });
    state = reduceTranscript(state, { type: "message_update", update: { type: "text_start", contentIndex: 0 } });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 0, delta: "he" },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 0, delta: "llo" },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_end", contentIndex: 0, content: "hello" },
    });

    const node = state.messages[0];
    expect(node?.kind).toBe("assistant");
    if (node?.kind !== "assistant") throw new Error("expected assistant");
    expect(node.blocks[0]).toEqual({ kind: "text", text: "hello", done: true });
  });

  it("超过 2000 条时按批丢弃最旧节点并保持索引可用", () => {
    let state = createTranscriptState();
    for (let index = 0; index < MAX_TRANSCRIPT_MESSAGES + 250; index += 1) {
      const message: PiMessage = { role: "user", content: `消息 ${index}`, timestamp: index };
      state = reduceTranscript(state, { type: "message_start", message });
      state = reduceTranscript(state, { type: "message_end", message });
    }

    expect(state.messages.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_MESSAGES);
    const last = state.messages.at(-1);
    expect(last?.kind === "user" ? last.text : "").toBe(`消息 ${MAX_TRANSCRIPT_MESSAGES + 249}`);
    expect(state.indexes.size).toBe(state.messages.length);
    for (let index = 0; index < state.messages.length; index += 1) {
      const node = state.messages[index];
      if (node) expect(state.indexes.get(node.id)).toBe(index);
    }
  });

  it("连发两条内容相同的无时间戳消息不会合并", () => {
    let state = createTranscriptState();
    for (let index = 0; index < 2; index += 1) {
      const message: PiMessage = { role: "user", content: "继续" };
      state = reduceTranscript(state, { type: "message_start", message });
      state = reduceTranscript(state, { type: "message_end", message });
    }
    const users = state.messages.filter((node) => node.kind === "user");
    expect(users).toHaveLength(2);
  });

  it("同一时间戳的两条不同助手消息不会互相覆盖", () => {
    let state = createTranscriptState();
    for (const text of ["第一段", "第二段"]) {
      const message: PiMessage = {
        role: "assistant",
        content: [{ type: "text", text }],
        timestamp: 42,
      };
      state = reduceTranscript(state, { type: "message_start", message });
      state = reduceTranscript(state, { type: "message_end", message });
    }
    const texts = state.messages
      .filter((node) => node.kind === "assistant")
      .map((node) => (node.kind === "assistant" ? node.blocks[0] : null))
      .map((block) => (block?.kind === "text" ? block.text : ""));
    expect(texts).toEqual(["第一段", "第二段"]);
  });

  it("seedTranscript 从 toolResult 重建只读工具卡片", () => {
    const state = seedTranscript([
      { role: "user", content: "跑一下", timestamp: 1 },
      {
        role: "assistant",
        content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } }],
        timestamp: 2,
      } as PiMessage,
      {
        role: "toolResult",
        toolCallId: "call-1",
        toolName: "bash",
        content: [{ type: "text", text: "hello\n" }],
        isError: false,
        timestamp: 2,
      } as PiMessage,
    ]);

    const tools = state.messages.filter((node) => node.kind === "tool");
    expect(tools).toHaveLength(1);
    const tool = tools[0];
    expect(tool?.kind === "tool" ? tool.toolName : "").toBe("bash");
    expect(tool?.kind === "tool" ? tool.output : "").toContain("hello");
    expect(tool?.kind === "tool" ? tool.status : "").toBe("ok");
    expect(tool?.kind === "tool" ? tool.args : {}).toEqual({ command: "ls" });
  });

  it("缺少 timestamp 的多条消息不会互相合并", () => {
    const state = seedTranscript([
      { role: "user", content: "A" },
      { role: "user", content: "B" },
      { role: "assistant", content: [{ type: "text", text: "a1" }] },
      { role: "assistant", content: [{ type: "text", text: "a2" }] },
    ]);

    expect(state.messages.map((node) => node.kind)).toEqual(["user", "user", "assistant", "assistant"]);
    expect(state.messages.map((node) => (node.kind === "user" ? node.text : ""))).toEqual(["A", "B", "", ""]);
  });

  it("用户消息只统计图片张数，不把 base64 放进 VM", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: {
        role: "user",
        content: [
          { type: "text", text: "看图" },
          { type: "image" },
          { type: "image" },
        ],
        timestamp: 4,
      },
    });

    const node = state.messages[0];
    expect(node?.kind === "user" ? node.imageCount : 0).toBe(2);
    expect(JSON.stringify(node)).not.toContain("base64");
  });

  it("U+2028 在消息文本里原样保留", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "user", content: "a\u2028b", timestamp: 3 },
    });
    const node = state.messages[0];
    expect(node?.kind === "user" ? node.text : "").toBe("a\u2028b");
  });

  it("abort 后消息收尾并留下中止分隔条", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 4, stopReason: "pending" },
    });
    state = reduceTranscript(state, { type: "agent_settled", aborted: true });

    const assistant = state.messages.find((node) => node.kind === "assistant");
    expect(assistant?.kind === "assistant" ? assistant.streaming : true).toBe(false);
    expect(assistant?.kind === "assistant" ? assistant.stopReason : "").toBe("aborted");
    expect(state.messages.some((node) => node.kind === "divider" && node.variant === "aborted")).toBe(true);
  });

  it("工具输出超过 200KB 时截断并标记", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "call-1",
      toolName: "bash",
      args: { command: "yes" },
    });
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "call-1",
      toolName: "bash",
      text: "x".repeat(210_000),
      isError: false,
    });

    const tool = state.messages[0];
    expect(tool?.kind).toBe("tool");
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.output?.length).toBe(200_000);
    expect(tool.outputTruncated).toBe(true);
  });

  it("bash 直通：start 建卡片，bash_delta 追加输出", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "bash-1",
      toolName: "bash",
      args: { command: "ls" },
    });
    state = reduceTranscript(state, { type: "bash_delta", id: "bash-1", delta: "a.txt\n" });
    state = reduceTranscript(state, { type: "bash_delta", id: "bash-1", delta: "b.txt\n" });

    const node = state.messages[0];
    expect(node?.kind).toBe("tool");
    if (node?.kind !== "tool") throw new Error("expected tool");
    expect(node.output).toBe("a.txt\nb.txt\n");
    expect(node.status).toBe("running");
  });

  it("bash_execution_update 归一化成 bash_delta", () => {
    const event = toPiEvent({ type: "bash_execution_update", id: "bash-1", delta: "x\n" });
    expect(event).toEqual({ type: "bash_delta", id: "bash-1", delta: "x\n" });
  });

  it("auto_retry 事件归一化", () => {
    expect(
      toPiEvent({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: "529" }),
    ).toEqual({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: "529" });
    expect(toPiEvent({ type: "auto_retry_end", success: false, attempt: 2, finalError: "boom" })).toEqual({
      type: "auto_retry_end",
      success: false,
      attempt: 2,
      finalError: "boom",
    });
  });

  it("压缩事件生成一条带 token 数字的分隔条", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, { type: "compaction_start", reason: "threshold" });
    state = reduceTranscript(state, {
      type: "compaction_end",
      reason: "threshold",
      aborted: false,
      tokensBefore: 150_000,
      estimatedTokensAfter: 32_000,
    });

    const divider = state.messages[0];
    expect(divider?.kind).toBe("divider");
    if (divider?.kind !== "divider") throw new Error("expected divider");
    expect(divider.detail).toBe("150k → 32k");
  });

  it("扩展错误进入消息流但不打断归约", () => {
    const state = reduceTranscript(createTranscriptState(), {
      type: "extension_error",
      extensionPath: "/ext/a.ts",
      event: "tool_call",
      error: "boom",
    });
    const node = state.messages[0];
    expect(node?.kind).toBe("error");
    expect(node?.kind === "error" ? node.text : "").toContain("boom");
  });
});

describe("seedTranscript", () => {
  it("用历史消息重建文本与思考块，忽略 system / toolResult", () => {
    const messages: PiMessage[] = [
      { role: "system", content: "system prompt", timestamp: 1 },
      { role: "user", content: "fix it", timestamp: 2 },
      assistantMessage(3, "done"),
      {
        role: "toolResult",
        content: [{ type: "text", text: "tool output" }],
        timestamp: 4,
      },
    ];

    const state = seedTranscript(messages);
    expect(state.messages.map((node) => node.kind)).toEqual(["user", "assistant"]);
    expect(state.activeAssistantId).toBeNull();
  });
});
