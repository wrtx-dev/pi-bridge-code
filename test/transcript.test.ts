import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MessageNode } from "../src/shared/protocol";
import { toPiEvent, type PiEvent, type PiMessage } from "../src/extension/rpc/records";
import {
  createTranscriptState,
  MAX_TRANSCRIPT_MESSAGES,
  reduceTranscript,
  stripVscodeContext,
  resetAbortMarker,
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

describe("transcript 工具终态", () => {
  it("迟到的 update 不改回 running；settle 收尾丢失 end 的工具", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "t1",
      toolName: "pi_subagent",
      args: {},
    });
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "t1",
      toolName: "pi_subagent",
      text: "done",
      isError: false,
    });
    state = reduceTranscript(state, {
      type: "tool_execution_update",
      toolCallId: "t1",
      toolName: "pi_subagent",
      text: "late",
    });
    expect(state.messages[0]?.kind === "tool" && state.messages[0].status).toBe("ok");

    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "t2",
      toolName: "pi_subagent",
      args: {},
    });
    state = reduceTranscript(state, { type: "agent_settled", aborted: false });
    const second = state.messages[1];
    expect(second?.kind === "tool" && second.status).toBe("error");
  });

  it("运行中的 tool_execution_update 可以带 trace（子代理边跑边看）", () => {
    let state = reduceTranscript(createTranscriptState(), {
      type: "tool_execution_start",
      toolCallId: "sub-1",
      toolName: "pi_subagent",
      args: { task: "review" },
    });
    state = reduceTranscript(state, {
      type: "tool_execution_update",
      toolCallId: "sub-1",
      toolName: "pi_subagent",
      text: "",
      details: { trace: [{ kind: "tool", id: "s1", tool: "grep", args: {}, status: "running" }] },
    });
    const node = state.messages[0];
    expect(node?.kind === "tool" && node.status).toBe("running");
    expect(node?.kind === "tool" && node.trace?.length).toBe(1);
  });

  it("settle 不动本地 bash 卡；终态卡不被迟到的 start 复活", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "bash-1",
      toolName: "bash",
      args: { command: "sleep 5" },
    });
    state = reduceTranscript(state, { type: "agent_settled", aborted: false });
    expect(state.messages[0]?.kind === "tool" && state.messages[0].status).toBe("running");

    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "bash-1",
      toolName: "bash",
      text: "done",
      isError: false,
    });
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "bash-1",
      toolName: "bash",
      args: {},
    });
    expect(state.messages[0]?.kind === "tool" && state.messages[0].status).toBe("ok");
  });
});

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

  it("contentIndex 越界/非整数的流式更新被忽略，不破坏消息树（T148）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 2, stopReason: "pending" },
    });
    const before = state.messages[0];
    const beforeVersion = state;
    for (const bad of [1e9, -1, 1.5, Number.NaN, "1" as unknown as number]) {
      const next = reduceTranscript(state, {
        type: "message_update",
        update: { type: "text_delta", contentIndex: bad, delta: "x" },
      });
      expect(next).toBe(beforeVersion);
    }
    // 稀疏数组没有产生：消息仍只有一条，blocks 未增长
    expect(state.messages).toHaveLength(1);
    const node = state.messages[0];
    if (node?.kind !== "assistant") throw new Error("expected assistant");
    expect(node.blocks).toEqual([]);
    expect(before).toBe(node);
  });

  it("records 把越界/非数值 contentIndex 的 message_update 归为 unknown（T148）", () => {
    for (const bad of [1e9, 64, -1, 1.5, "1", null, true]) {
      const event = toPiEvent({
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", contentIndex: bad, delta: "x" },
      });
      expect(event.type, String(bad)).toBe("unknown");
    }
    const missing = toPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", delta: "x" },
    });
    expect(missing.type).toBe("message_update");
    const ok = toPiEvent({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", contentIndex: 63, delta: "x" },
    });
    expect(ok.type).toBe("message_update");
  });

  it("流式文本无限累加时有上限并标注截断（T148）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 2, stopReason: "pending" },
    });
    state = reduceTranscript(state, { type: "message_update", update: { type: "text_start", contentIndex: 0 } });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 0, delta: "a".repeat(200_001) },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 0, delta: "b" },
    });
    const node = state.messages[0];
    if (node?.kind !== "assistant") throw new Error("expected assistant");
    const block = node.blocks[0];
    if (block?.kind !== "text") throw new Error("expected text block");
    expect(block.text.length).toBeLessThan(200_100);
    expect(block.text.endsWith("（已截断）")).toBe(true);
    // 再追 delta 不再增长
    const capped = block.text;
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 0, delta: "c" },
    });
    const again = (state.messages[0] as Extract<MessageNode, { kind: "assistant" }>).blocks[0];
    expect(again?.kind === "text" ? again.text : "").toBe(capped);
    // text_end 权威覆盖也遵守上限
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_end", contentIndex: 0, content: "z".repeat(250_000) },
    });
    const ended = (state.messages[0] as Extract<MessageNode, { kind: "assistant" }>).blocks[0];
    expect(ended?.kind === "text" ? ended.text.length : 0).toBeLessThan(200_100);
    expect(ended?.kind === "text" && ended.text.endsWith("（已截断）")).toBe(true);
  });

  it("toolcall_end 与 message_end 的完整内容也遵守流式上限（T148）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 2, stopReason: "pending" },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: {
        type: "toolcall_end",
        contentIndex: 0,
        toolCall: { id: "tc-1", name: "write", arguments: { content: "q".repeat(250_000) } },
      },
    });
    const tc = (state.messages[0] as Extract<MessageNode, { kind: "assistant" }>).blocks[0];
    expect(tc?.kind === "toolcall" ? tc.argsJson.length : 0).toBeLessThan(200_100);

    state = reduceTranscript(state, {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "w".repeat(250_000) }],
        timestamp: 2,
        stopReason: "stop",
      },
    });
    const ended = (state.messages[0] as Extract<MessageNode, { kind: "assistant" }>).blocks[0];
    expect(ended?.kind === "text" ? ended.text.length : 0).toBeLessThan(200_100);
    expect(ended?.kind === "text" && ended.text.endsWith("（已截断）")).toBe(true);
  });

  it("裁剪后无时间戳消息的合成 id 不回退撞车（T153）", () => {
    let state = createTranscriptState();
    const push = (content: string, timestamp?: number): void => {
      const message: PiMessage = { role: "user", content, ...(timestamp !== undefined ? { timestamp } : {}) };
      state = reduceTranscript(state, { type: "message_start", message });
    };
    for (let index = 0; index < 2000; index += 1) push(`m${index}`, index + 1);
    // 触发一次裁剪（丢最旧 200 条并加一条 trimmed 分隔条）：长度 2001-200+1=1802
    push("trigger-1", 3001);
    expect(state.messages.length).toBe(1802);
    expect(state.messages[0]?.kind === "divider" ? state.messages[0].variant : "").toBe("trimmed");

    push("dup");
    const firstId = state.messages.at(-1)?.id ?? "";
    expect(firstId.startsWith("user-")).toBe(true);

    // 恰好再填 199 条，使下一次裁剪把长度收回 1802：旧公式（用 messages.length）会算出相同 id 而被去重丢弃
    for (let index = 0; index < 199; index += 1) push(`n${index}`, 4000 + index);
    expect(state.messages.length).toBe(1802);
    push("dup");
    const secondId = state.messages.at(-1)?.id ?? "";
    expect(secondId).not.toBe(firstId);
    expect(state.indexes.has(firstId)).toBe(true);
    expect(state.indexes.has(secondId)).toBe(true);
    const dups = state.messages.filter((node) => node.kind === "user" && node.text === "dup");
    expect(dups).toHaveLength(2);
  });

  it("无时间戳的流式助手保留 pending 序号，裁剪后不撞 id（T153）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: undefined, stopReason: "pending" },
    });
    const pendingId = state.activeAssistantId ?? "";
    const pendingSuffix = /(\d+)$/.exec(pendingId)?.[1] ?? "";
    state = reduceTranscript(state, {
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text: "hi" }], stopReason: "stop" },
    });
    const finalId = state.messages.at(-1)?.id ?? "";
    expect(finalId.endsWith(`-${pendingSuffix}`)).toBe(true);
    expect(state.messages).toHaveLength(1);
    // 第二条无时间戳 pending 用下一个序号（不覆盖上一条）
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: undefined, stopReason: "pending" },
    });
    expect(state.activeAssistantId).not.toBe(pendingId);
  });

  it("compaction/error/aborted 节点 id 也单调，不因无新消息而互相覆盖（T172）", () => {
    let state = createTranscriptState();
    // 两次压缩分隔条（中间无新消息）：旧公式会用同一个 id 覆盖
    state = reduceTranscript(state, { type: "compaction_start", reason: "manual" });
    state = reduceTranscript(state, {
      type: "compaction_end",
      reason: "manual",
      aborted: false,
      tokensBefore: 10,
      estimatedTokensAfter: 5,
    });
    state = reduceTranscript(state, { type: "compaction_start", reason: "manual" });
    state = reduceTranscript(state, {
      type: "compaction_end",
      reason: "manual",
      aborted: false,
      tokensBefore: 10,
      estimatedTokensAfter: 5,
    });
    expect(state.messages.filter((node) => node.kind === "divider" && node.variant === "compaction")).toHaveLength(2);

    // 两次扩展错误（同一长度）：不能覆盖
    state = reduceTranscript(state, {
      type: "extension_error",
      extensionPath: "/ext",
      event: "a",
      error: "boom1",
    });
    state = reduceTranscript(state, {
      type: "extension_error",
      extensionPath: "/ext",
      event: "b",
      error: "boom2",
    });
    expect(state.messages.filter((node) => node.kind === "error")).toHaveLength(2);

    // 两次中止分隔条（同一长度）：不能覆盖
    state = reduceTranscript(state, { type: "agent_settled", aborted: true });
    state = resetAbortMarker(state);
    state = reduceTranscript(state, { type: "agent_settled", aborted: true });
    expect(state.messages.filter((node) => node.kind === "divider" && node.variant === "aborted")).toHaveLength(2);
  });

  it("超过 2000 条时按批丢弃最旧节点并保持索引可用", () => {
    let state = createTranscriptState();
    for (let index = 0; index < MAX_TRANSCRIPT_MESSAGES + 250; index += 1) {
      const message: PiMessage = { role: "user", content: `消息 ${index}`, timestamp: index };
      state = reduceTranscript(state, { type: "message_start", message });
      state = reduceTranscript(state, { type: "message_end", message });
    }

    const visible = state.messages.filter((node) => !(node.kind === "divider" && node.variant === "trimmed"));
    expect(visible.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_MESSAGES);
    expect(state.messages.filter((node) => node.kind === "divider" && node.variant === "trimmed")).toHaveLength(1);
    const first = state.messages[0];
    expect(first?.kind === "divider" ? first.variant : "").toBe("trimmed");
    expect(first?.kind === "divider" ? first.detail : "").toBe(String(state.dropped));
    const last = state.messages.at(-1);
    expect(last?.kind === "user" ? last.text : "").toBe(`消息 ${MAX_TRANSCRIPT_MESSAGES + 249}`);
    expect(state.indexes.size).toBe(state.messages.length);
    for (let index = 0; index < state.messages.length; index += 1) {
      const node = state.messages[index];
      if (node) expect(state.indexes.get(node.id)).toBe(index);
    }

    // 再触发一次裁剪：折叠标记必须更新而不是堆叠。
    for (let index = 0; index < 250; index += 1) {
      const message: PiMessage = { role: "user", content: `追加 ${index}`, timestamp: index };
      state = reduceTranscript(state, { type: "message_start", message });
      state = reduceTranscript(state, { type: "message_end", message });
    }
    const markers = state.messages.filter((node) => node.kind === "divider" && node.variant === "trimmed");
    expect(markers).toHaveLength(1);
    // 统计真实的 user 消息节点，避免用 state.dropped 自证。
    const realDropped = MAX_TRANSCRIPT_MESSAGES + 250 + 250 - state.messages.filter((node) => node.kind === "user").length;
    expect(markers[0]?.kind === "divider" ? markers[0].detail : "").toBe(String(realDropped));
    expect(state.dropped).toBe(realDropped);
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

  it("agent_settled 收尾时清理空文本占位并标 done（T250）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 8 },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_start", contentIndex: 1 },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 1, delta: "内容" },
    });
    state = reduceTranscript(state, { type: "agent_settled", aborted: true });
    const assistant = state.messages.find((node) => node.kind === "assistant");
    if (assistant?.kind !== "assistant") throw new Error("expected assistant");
    expect(assistant.blocks).toHaveLength(1);
    expect(assistant.blocks[0]).toMatchObject({ kind: "text", done: true });
  });

  it("非 aborted 的 agent_settled 也会把流式节点收尾", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 7, stopReason: "pending" },
    });
    state = reduceTranscript(state, { type: "agent_settled", aborted: false });
    const assistant = state.messages.find((node) => node.kind === "assistant");
    expect(assistant?.kind === "assistant" ? assistant.streaming : true).toBe(false);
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

  it("tool_execution_end 带上 details.trace / error 时写进卡片", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "call-sub",
      toolName: "pi_subagent",
      args: { task: "找入口", role: "review" },
    });
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "call-sub",
      toolName: "pi_subagent",
      text: "报告正文",
      isError: true,
      details: {
        error: "pi exited with code 1",
        trace: [
          { kind: "text", text: "先看路由" },
          { kind: "tool", id: "t1", tool: "grep", args: { pattern: "login" }, status: "ok", output: "hit" },
        ],
      },
    });

    const tool = state.messages[0];
    expect(tool?.kind).toBe("tool");
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.output).toBe("报告正文");
    expect(tool.agentError).toBe("pi exited with code 1");
    expect(tool.trace?.map((step) => step.kind)).toEqual(["text", "tool"]);
    expect(tool.trace?.at(1)).toMatchObject({ tool: "grep", status: "ok" });
  });

  it("message_update 的 contentIndex 跳号不会留下稀疏 blocks 洞（T250）", () => {
    let state = reduceTranscript(createTranscriptState(), {
      type: "message_start",
      message: { role: "assistant", content: [], timestamp: 1 },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_start", contentIndex: 0 },
    });
    state = reduceTranscript(state, {
      type: "message_update",
      update: { type: "text_delta", contentIndex: 2, delta: "后面的" },
    });
    const node = state.messages[0];
    if (node?.kind !== "assistant") throw new Error("expected assistant");
    expect(node.blocks).toHaveLength(3);
    expect(node.blocks.every((block) => block !== undefined && block !== null)).toBe(true);
    expect(structuredClone(node.blocks).every((block) => block !== undefined && block !== null)).toBe(true);
    expect(node.blocks[2]).toMatchObject({ kind: "text", text: "后面的" });
  });

  it("tool_execution_update 的 details.trace 与 end 同套窄化（T250）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "call-up",
      toolName: "pi_subagent",
      args: { task: "x" },
    });
    state = reduceTranscript(state, {
      type: "tool_execution_update",
      toolCallId: "call-up",
      toolName: "pi_subagent",
      text: "",
      details: {
        trace: [
          { kind: "text", text: "步骤" },
          { kind: "tool", id: 1 },
          { kind: "tool", id: "bad", tool: "grep", args: [], status: "ok" },
          { kind: "tool", id: "ok", tool: "grep", args: { pattern: "x" }, status: "ok", output: "hit", durationMs: Infinity },
        ],
      },
    });
    const tool = state.messages[0];
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.trace).toEqual([
      { kind: "text", text: "步骤" },
      { kind: "tool", id: "ok", tool: "grep", args: { pattern: "x" }, status: "ok", output: "hit" },
    ]);
  });

  it("非法 details.trace 不会写进卡片", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "call-bad",
      toolName: "pi_subagent",
      text: "",
      isError: false,
      details: { trace: [{ kind: "tool", id: 1 }, "x"] },
    });
    const tool = state.messages[0];
    expect(tool?.kind === "tool" ? tool.trace : []).toBeUndefined();
  });

  it("MCP 工具：content 与 structuredContent-only 都能取到输出", () => {
    const withContent = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-1",
      toolName: "mcp__mock__echo",
      result: { content: [{ type: "text", text: "echo: hi" }], details: { server: "mock", tool: "echo" } },
      isError: false,
    });
    if (withContent.type !== "tool_execution_end") throw new Error("expected end");
    expect(withContent.text).toBe("echo: hi");

    const structured = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-2",
      toolName: "mcp__mock__echo",
      result: { content: [], structuredContent: { echoed: "hi" } },
      isError: false,
    });
    if (structured.type !== "tool_execution_end") throw new Error("expected end");
    expect(structured.text).toContain('"echoed":"hi"');
  });

  it("MCP 图片-only 结果给出占位；structuredContent 超限被截断", () => {
    const imageOnly = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-img",
      toolName: "mcp__mock__shot",
      result: { content: [{ type: "image", data: "AAAA", mimeType: "image/png" }] },
      isError: false,
    });
    if (imageOnly.type !== "tool_execution_end") throw new Error("expected end");
    expect(imageOnly.text).toBe("(1 image block)");

    const huge = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-huge",
      toolName: "mcp__mock__big",
      result: { content: [], structuredContent: { blob: "x".repeat(60_000) } },
      isError: false,
    });
    if (huge.type !== "tool_execution_end") throw new Error("expected end");
    expect(huge.text.length).toBeLessThan(21_000);
    expect(huge.text).toContain("已截断");
  });

  it("structuredContent 的边界：原始值包一层、output 超限截断、空对象不输出", () => {
    const primitive = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-p",
      toolName: "mcp__mock__echo",
      result: { content: [], structuredContent: "hi" },
      isError: false,
    });
    if (primitive.type !== "tool_execution_end") throw new Error("expected end");
    expect(primitive.text).toBe('{"value":"hi"}');

    const bigOutput = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-o",
      toolName: "mcp__mock__echo",
      result: { content: [], structuredContent: { output: "y".repeat(40_000) } },
      isError: false,
    });
    if (bigOutput.type !== "tool_execution_end") throw new Error("expected end");
    expect(bigOutput.text.length).toBeLessThan(21_000);
    expect(bigOutput.text).toContain("已截断");

    const empty = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "mcp-e",
      toolName: "mcp__mock__echo",
      result: { content: [], structuredContent: {} },
      isError: false,
    });
    if (empty.type !== "tool_execution_end") throw new Error("expected end");
    expect(empty.text).toBe("");
  });

  it("重放 structuredContent-only 的 MCP 结果不空白；字符串 args 会被解析", () => {
    const state = seedTranscript([
      {
        role: "assistant",
        timestamp: 1,
        content: [{ type: "toolCall", id: "mcp-s", name: "mcp__mock__echo", arguments: '{"text":"hi"}' }],
      },
      {
        role: "toolResult",
        timestamp: 2,
        toolCallId: "mcp-s",
        toolName: "mcp__mock__echo",
        isError: false,
        content: [],
        structuredContent: { echoed: "hi" },
      },
    ] as unknown as PiMessage[]);
    const card = state.messages.find((node) => node.kind === "tool");
    if (card?.kind !== "tool") throw new Error("expected tool");
    expect(card.args).toEqual({ text: "hi" });
    expect(card.output).toContain('"echoed":"hi"');
  });

  it("MCP 工具在消息树里同样生成卡片（含重放）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "mcp-1",
      toolName: "mcp__mock__echo",
      args: { text: "hello" },
    });
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "mcp-1",
      toolName: "mcp__mock__echo",
      text: "echo: hello",
      isError: false,
      durationMs: 5,
    });
    const card = state.messages[0];
    if (card?.kind !== "tool") throw new Error("expected tool");
    expect(card.toolName).toBe("mcp__mock__echo");
    expect(card.output).toBe("echo: hello");

    const replay = seedTranscript([
      {
        role: "assistant",
        timestamp: 1,
        content: [{ type: "toolCall", id: "mcp-1", name: "mcp__mock__echo", arguments: { text: "hello" } }],
      },
      {
        role: "toolResult",
        timestamp: 2,
        toolCallId: "mcp-1",
        toolName: "mcp__mock__echo",
        isError: false,
        content: [{ type: "text", text: "echo: hello" }],
      },
    ] as unknown as PiMessage[]);
    const replayCard = replay.messages.find((node) => node.kind === "tool");
    if (replayCard?.kind !== "tool") throw new Error("expected tool");
    expect(replayCard.args).toEqual({ text: "hello" });
    expect(replayCard.output).toBe("echo: hello");
  });

  it("toPiEvent 解析扩展工具的 result.content 与 details", () => {
    const event = toPiEvent({
      type: "tool_execution_end",
      toolCallId: "call-x",
      toolName: "pi_subagent",
      result: {
        content: [{ type: "text", text: "子代理报告" }],
        details: { role: "review", trace: [] },
      },
      isError: false,
      durationMs: 12,
    });
    expect(event).toMatchObject({
      type: "tool_execution_end",
      text: "子代理报告",
      details: { role: "review" },
      durationMs: 12,
    });
  });

  it("message_end 解析 toolResult 的 toolCallId/toolName/details", () => {
    const event = toPiEvent({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "c1",
        toolName: "pi_subagent",
        isError: true,
        durationMs: 9,
        content: [{ type: "text", text: "报告" }],
        details: { trace: [{ kind: "text", text: "x" }], error: "boom" },
      },
    });
    expect(event.type).toBe("message_end");
    if (event.type !== "message_end") throw new Error("expected message_end");
    expect(event.message).toMatchObject({
      role: "toolResult",
      toolCallId: "c1",
      toolName: "pi_subagent",
      isError: true,
      durationMs: 9,
    });
    expect(event.message.details).toMatchObject({ error: "boom" });
  });

  it("历史重放（经 message_end 窄化）：子代理卡片保留 trace/error", () => {
    const assistant = toPiEvent({
      type: "message_end",
      message: {
        role: "assistant",
        timestamp: 1,
        content: [{ type: "toolCall", id: "c9", name: "pi_subagent", arguments: { task: "x" } }],
      },
    });
    const result = toPiEvent({
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "c9",
        toolName: "pi_subagent",
        isError: true,
        content: [{ type: "text", text: "报告" }],
        details: { error: "pi exited with code 1", trace: [{ kind: "text", text: "先看路由" }] },
      },
    });
    if (assistant.type !== "message_end" || result.type !== "message_end") throw new Error("expected message_end");
    const state = seedTranscript([assistant.message, result.message]);
    const tool = state.messages.find((node) => node.kind === "tool");
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.agentError).toBe("pi exited with code 1");
    expect(tool.trace?.[0]).toEqual({ kind: "text", text: "先看路由" });
  });

  it("历史重放：toolResult 的 details 也转发到卡片", () => {
    const messages = [
      {
        role: "assistant",
        timestamp: 1,
        content: [{ type: "toolCall", id: "c1", name: "pi_subagent", arguments: { task: "x" } }],
      },
      {
        role: "toolResult",
        timestamp: 2,
        toolCallId: "c1",
        toolName: "pi_subagent",
        content: [{ type: "text", text: "报告" }],
        details: { trace: [{ kind: "text", text: "先看路由" }], error: "boom" },
      },
    ] as unknown as PiMessage[];
    const state = seedTranscript(messages);
    const tool = state.messages.find((node) => node.kind === "tool");
    expect(tool?.kind).toBe("tool");
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.trace?.length).toBe(1);
    expect(tool.agentError).toBe("boom");
  });

  it("details 字段过长时截断，体积过大时整体忽略", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "c-long",
      toolName: "pi_subagent",
      text: "",
      isError: false,
      details: {
        trace: [{ kind: "text", text: "x".repeat(2_000) }],
        error: "e".repeat(2_000),
      },
    });
    const tool = state.messages[0];
    if (tool?.kind !== "tool") throw new Error("expected tool");
    expect(tool.trace?.[0]?.kind === "text" ? tool.trace[0].text.length : 0).toBeLessThanOrEqual(400);
    expect(tool.agentError?.length).toBeLessThanOrEqual(400);

    state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "c-huge",
      toolName: "pi_subagent",
      text: "",
      isError: false,
      details: { trace: [{ kind: "text", text: "y".repeat(70_000) }] },
    });
    const huge = state.messages[0];
    if (huge?.kind !== "tool") throw new Error("expected tool");
    expect(huge.trace).toBeUndefined();

    // 体积过大只丢 trace，error 仍然保留（失败原因比过程重要）。
    state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "c-huge-err",
      toolName: "pi_subagent",
      text: "",
      isError: true,
      details: { trace: [{ kind: "text", text: "z".repeat(70_000) }], error: "pi exited with code 1" },
    });
    const hugeErr = state.messages[0];
    if (hugeErr?.kind !== "tool") throw new Error("expected tool");
    expect(hugeErr.trace).toBeUndefined();
    expect(hugeErr.agentError).toBe("pi exited with code 1");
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

describe("stripVscodeContext（D30 每轮摘要）", () => {
  const injected = '<vscode_context source="pi-bridge">\ndiagnostics: 1 errors\nactive: none\n</vscode_context>\n\n';

  it("去掉开头的现场摘要块，保留正文与 [[pi-goal]] marker", () => {
    expect(stripVscodeContext(`${injected}[[pi-goal]]keep going`)).toBe("[[pi-goal]]keep going");
    expect(stripVscodeContext("plain text")).toBe("plain text");
    // 只有块、没有正文：不剥（用户可能就是把导出里的整块重发）。
    expect(stripVscodeContext(injected)).toBe(injected);
  });

  it("只剥带来源属性的块：用户手写同名标签不动，正文首行缩进也不动", () => {
    expect(stripVscodeContext("<vscode_context>\nmine\n</vscode_context>")).toBe(
      "<vscode_context>\nmine\n</vscode_context>",
    );
    expect(stripVscodeContext(`${injected}    indented first line`)).toBe("    indented first line");
  });

  it("接线到 reduceTranscript：message_start 建出的节点文本已剥", () => {
    const state = reduceTranscript(createTranscriptState(), {
      type: "message_start",
      message: {
        role: "user",
        content: [{ type: "text", text: `${injected}why does it fail` }],
        timestamp: 1,
      },
    } as unknown as PiEvent);
    expect(state.messages[0]?.kind).toBe("user");
    expect((state.messages[0] as { text: string }).text).toBe("why does it fail");
  });

  it("工具节点 ts 使用自增后的序号（T224）", () => {
    let state = createTranscriptState();
    state = reduceTranscript(state, {
      type: "tool_execution_start",
      toolCallId: "t1",
      toolName: "bash",
      args: {},
    });
    const started = state.messages[0];
    expect(started?.kind === "tool" ? started.ts : null).toBe(1);
    // 无 start 的 end（guard 拒绝）同样取自增后的序号。
    state = reduceTranscript(state, {
      type: "tool_execution_end",
      toolCallId: "t2",
      toolName: "bash",
      text: "ok",
      isError: false,
    });
    const ended = state.messages.at(-1);
    expect(ended?.kind === "tool" ? ended.ts : null).toBe(2);
  });
});
