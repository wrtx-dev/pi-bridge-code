import { describe, expect, it, vi } from "vitest";
import { CommandRejected, TimeoutError, TransportError } from "../src/extension/rpc/errors";
import { RpcClient, type RpcChannel } from "../src/extension/rpc/client";
import { ProtocolError } from "../src/extension/rpc/framing";
import type { ClockPort } from "../src/extension/ports/clock";

/** 内存通道：把写出的行记下来，把测试喂入的记录按 LF 分发给客户端。 */
function createMemoryChannel(): {
  channel: RpcChannel;
  writes: string[];
  feed: (record: unknown) => void;
  close: (reason: string) => void;
} {
  const dataListeners = new Set<(chunk: Uint8Array | string) => void>();
  const closeListeners = new Set<(reason: string) => void>();
  const writes: string[] = [];

  return {
    channel: {
      async write(line) {
        writes.push(line);
      },
      onData(listener) {
        dataListeners.add(listener);
        return () => dataListeners.delete(listener);
      },
      onClose(listener) {
        closeListeners.add(listener);
        return () => closeListeners.delete(listener);
      },
    },
    writes,
    feed(record) {
      for (const listener of dataListeners) listener(`${JSON.stringify(record)}\n`);
    },
    close(reason) {
      for (const listener of closeListeners) listener(reason);
    },
  };
}

/** 假时钟：让 10s 超时在单测里立即发生。 */
function createFakeClock(): { clock: ClockPort; advance: (ms: number) => void } {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();

  return {
    clock: {
      now: () => now,
      setTimeout(callback, ms) {
        const id = nextId++;
        timers.set(id, { at: now + ms, callback });
        return id;
      },
      clearTimeout(handle) {
        timers.delete(handle as number);
      },
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
  };
}

describe("RpcClient", () => {
  it("按 id 关联响应，不依赖顺序", async () => {
    const { channel, feed, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    const statePromise = client.getState();
    const modelsPromise = client.getAvailableModels();

    // 两条命令各自带唯一 id（铁律 4）。
    const commands = writes.map((line) => JSON.parse(line) as { id: string; type: string });
    expect(commands).toHaveLength(2);
    expect(new Set(commands.map((command) => command.id)).size).toBe(2);

    const modelsId = commands.find((command) => command.type === "get_available_models")?.id;
    const stateId = commands.find((command) => command.type === "get_state")?.id;

    // 故意反序回包。
    feed({ id: modelsId, type: "response", command: "get_available_models", success: true, data: { models: [] } });
    feed({
      id: stateId,
      type: "response",
      command: "get_state",
      success: true,
      data: { sessionId: "s1", isStreaming: false, thinkingLevel: "high" },
    });

    await expect(statePromise).resolves.toMatchObject({ sessionId: "s1" });
    await expect(modelsPromise).resolves.toEqual([]);
    expect(client.pendingCount).toBe(0);
  });

  it("success:false 映射成 CommandRejected 并带命令名", async () => {
    const { channel, feed, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    const promise = client.request("set_model", { provider: "x", modelId: "y" });
    const id = (JSON.parse(writes[0] ?? "{}") as { id?: string }).id;
    feed({ id, type: "response", command: "set_model", success: false, error: "Model not found" });

    await expect(promise).rejects.toBeInstanceOf(CommandRejected);
    await expect(promise).rejects.toThrow("Model not found");
  });

  it("读命令 10s 超时，超时后不再挂起", async () => {
    const fake = createFakeClock();
    const { channel } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: fake.clock });

    const promise = client.getState();
    fake.advance(9_999);
    expect(client.pendingCount).toBe(1);
    fake.advance(1);

    await expect(promise).rejects.toBeInstanceOf(TimeoutError);
    expect(client.pendingCount).toBe(0);
  });

  it("prompt 不设超时（由事件流判断结束）", async () => {
    const fake = createFakeClock();
    const { channel, feed, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: fake.clock });

    const promise = client.prompt("hello");
    fake.advance(600_000);
    expect(client.pendingCount).toBe(1);

    const id = (JSON.parse(writes[0] ?? "{}") as { id?: string }).id;
    feed({ id, type: "response", command: "prompt", success: true, data: { disposition: "started" } });

    await expect(promise).resolves.toEqual({ disposition: "started" });
  });

  it("prompt 带图片时写入 images 字段，steer / follow_up 用各自命令", async () => {
    const { channel, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    void client.prompt("look", [{ type: "image", data: "AAAA", mimeType: "image/png" }]);
    void client.steer("change direction");
    void client.followUp("after this");

    const commands = writes.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(commands[0]).toMatchObject({
      type: "prompt",
      message: "look",
      images: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
    });
    expect(commands[1]).toMatchObject({ type: "steer", message: "change direction" });
    expect(commands[2]).toMatchObject({ type: "follow_up", message: "after this" });
    // 不带图片时不写空数组，避免协议噪音。
    expect(commands[1]).not.toHaveProperty("images");
  });

  it("bash 用指定 id 发送，便于关联 bash_execution_update", async () => {
    const { channel, feed, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    const promise = client.bash("ls -la", { id: "bash-7" });
    expect(JSON.parse(writes[0] ?? "{}")).toEqual({ id: "bash-7", type: "bash", command: "ls -la" });

    feed({
      id: "bash-7",
      type: "response",
      command: "bash",
      success: true,
      data: { output: "total 0", exitCode: 0, cancelled: false, truncated: false },
    });

    await expect(promise).resolves.toMatchObject({ output: "total 0", exitCode: 0 });
  });

  it("自动压缩 / 自动重试命令", async () => {
    const { channel, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });
    void client.setAutoCompaction(false);
    void client.setAutoRetry(true);
    const commands = writes.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(commands[0]).toMatchObject({ type: "set_auto_compaction", enabled: false });
    expect(commands[1]).toMatchObject({ type: "set_auto_retry", enabled: true });
  });

  it("队列模式命令 set_steering_mode / set_follow_up_mode", async () => {
    const { channel, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });
    void client.setSteeringMode("all");
    void client.setFollowUpMode("one-at-a-time");
    const commands = writes.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(commands[0]).toMatchObject({ type: "set_steering_mode", mode: "all" });
    expect(commands[1]).toMatchObject({ type: "set_follow_up_mode", mode: "one-at-a-time" });
  });

  it("会话命令：fork / clone / 重命名 / 导出 / fork 列表", async () => {
    const { channel, feed, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    const forkPromise = client.fork("entry-1");
    const clonePromise = client.clone();
    const namePromise = client.setSessionName("new name");
    const exportPromise = client.exportHtml();
    const listPromise = client.getForkMessages();

    const commands = writes.map((line) => JSON.parse(line) as { id: string; type: string });
    expect(commands.map((command) => command.type)).toEqual([
      "fork",
      "clone",
      "set_session_name",
      "export_html",
      "get_fork_messages",
    ]);
    expect(commands[0]).toMatchObject({ entryId: "entry-1" });
    expect(commands[2]).toMatchObject({ name: "new name" });

    feed({ id: commands[0]?.id, type: "response", command: "fork", success: true, data: { cancelled: false, text: "q" } });
    feed({ id: commands[1]?.id, type: "response", command: "clone", success: true, data: { cancelled: false } });
    feed({ id: commands[2]?.id, type: "response", command: "set_session_name", success: true });
    feed({ id: commands[3]?.id, type: "response", command: "export_html", success: true, data: { path: "/tmp/s.html" } });
    feed({
      id: commands[4]?.id,
      type: "response",
      command: "get_fork_messages",
      success: true,
      data: { messages: [{ entryId: "e1", text: "hi" }, { bad: true }] },
    });

    await expect(forkPromise).resolves.toEqual({ cancelled: false, text: "q" });
    await expect(clonePromise).resolves.toEqual({ cancelled: false });
    await expect(namePromise).resolves.toBeUndefined();
    await expect(exportPromise).resolves.toBe("/tmp/s.html");
    await expect(listPromise).resolves.toEqual([{ entryId: "e1", text: "hi" }]);
  });

  it("扩展 UI 请求单独回调，并可按 id 回包", async () => {
    const { channel, feed, writes } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });
    const received: string[] = [];
    client.onUiRequest((request) => received.push(request.id));

    feed({ type: "extension_ui_request", id: "ui-1", method: "confirm", title: "Continue?", message: "sure" });
    expect(received).toEqual(["ui-1"]);

    client.respondUi("ui-1", { confirmed: true });
    expect(JSON.parse(writes[0] ?? "{}")).toEqual({
      type: "extension_ui_response",
      id: "ui-1",
      confirmed: true,
    });
  });

  it("会话事件归一化后分发，未知类型不抛错", async () => {
    const { channel, feed } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });
    const types: string[] = [];
    client.onEvent((event) => types.push(event.type));

    feed({ type: "agent_start" });
    feed({ type: "totally_unknown_event", payload: 1 });
    feed({ type: "agent_settled", aborted: true });

    expect(types).toEqual(["agent_start", "unknown", "agent_settled"]);
  });

  it("孤儿响应与 parse 失败走 onInternalError，不影响其他命令", async () => {
    const { channel, feed, writes } = createMemoryChannel();
    const errors: string[] = [];
    const client = new RpcClient(channel, {
      clock: createFakeClock().clock,
      onInternalError: (error) => errors.push(error.message),
    });

    feed({ type: "response", command: "parse", success: false, error: "Failed to parse command" });
    feed({ id: "req-999", type: "response", command: "get_state", success: true, data: {} });

    const promise = client.getState();
    const id = (JSON.parse(writes[0] ?? "{}") as { id?: string }).id;
    feed({ id, type: "response", command: "get_state", success: true, data: { sessionId: "ok" } });

    await expect(promise).resolves.toMatchObject({ sessionId: "ok" });
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });

  it("监听器抛错不击穿流，也不影响其它监听器", async () => {
    const { channel, feed } = createMemoryChannel();
    const errors: string[] = [];
    const client = new RpcClient(channel, {
      clock: createFakeClock().clock,
      onInternalError: (error) => errors.push(error.message),
    });

    const seen: string[] = [];
    client.onEvent(() => {
      throw new Error("bad listener");
    });
    client.onEvent((event) => seen.push(event.type));

    expect(() => feed({ type: "agent_start" })).not.toThrow();
    feed({ type: "agent_settled", aborted: false });

    expect(seen).toEqual(["agent_start", "agent_settled"]);
    expect(errors.some((message) => message.includes("bad listener"))).toBe(true);
  });

  it("写入挂起期间命令被结算，不产生 unhandledRejection（T141）", async () => {
    const gate: { release?: () => void } = {};
    const channel: RpcChannel = {
      write: () =>
        new Promise<void>((resolve) => {
          gate.release = resolve;
        }),
      onData: () => () => undefined,
      onClose: () => () => undefined,
    };
    const client = new RpcClient(channel, { clock: createFakeClock().clock });
    const rejections: unknown[] = [];
    /** 收集本轮事件循环的未处理拒绝（修复前这里会收到 TransportError）。 */
    const onUnhandled = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const pending = client.request("get_state").catch((error: unknown) => error);
      // 写入还卡在背压里时进程关闭/崩溃：pending promise 被 reject
      client.dispose("closed while writing");
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(rejections).toEqual([]);
      // 即使写入永不结算（背压），超时/关闭也必须立即把错误抛给调用方
      await expect(pending).resolves.toBeInstanceOf(TransportError);
    } finally {
      gate.release?.();
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("通道关闭时拒绝所有挂起命令", async () => {
    const { channel, close } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    const promise = client.getState();
    close("pi 进程退出");

    await expect(promise).rejects.toBeInstanceOf(TransportError);
    expect(client.pendingCount).toBe(0);
  });

  it("dispose 可重入，且之后不再发命令", async () => {
    const { channel } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });

    client.dispose();
    client.dispose();

    await expect(client.request("get_state")).rejects.toBeInstanceOf(TransportError);
  });

  it("写入失败映射成 TransportError", async () => {
    const { channel } = createMemoryChannel();
    const failing = { ...channel, write: vi.fn().mockRejectedValue(new Error("EPIPE")) };
    const client = new RpcClient(failing, { clock: createFakeClock().clock });

    await expect(client.getState()).rejects.toBeInstanceOf(TransportError);
    expect(client.pendingCount).toBe(0);
  });

  it("params 不能覆盖命令的 id/type（T227）", async () => {
    const { channel, writes, feed } = createMemoryChannel();
    const client = new RpcClient(channel, { clock: createFakeClock().clock });
    const promise = client.request("get_state", { id: "hacked", type: "hacked" });
    const sent = JSON.parse(writes.at(-1) ?? "{}") as { id: string; type: string };
    expect(sent.id).not.toBe("hacked");
    expect(sent.type).toBe("get_state");
    feed({ id: sent.id, type: "response", command: "get_state", success: true, data: {} });
    await expect(promise).resolves.toEqual({});
  });

  it("getMessages 形状异常抛 ProtocolError（T227）", async () => {
    const mem = createMemoryChannel();
    const client = new RpcClient(mem.channel, { clock: createFakeClock().clock });
    const promise = client.getMessages();
    const cmd = JSON.parse(mem.writes.at(-1) ?? "{}") as { id: string };
    mem.feed({ id: cmd.id, type: "response", command: "get_messages", success: true, data: {} });
    await expect(promise).rejects.toBeInstanceOf(ProtocolError);
  });

  it("通道先关闭后 dispose 仍执行清理（T227）", () => {
    const offData = vi.fn();
    const offClose = vi.fn();
    const closeHandlers: Array<(reason: string) => void> = [];
    const dataListeners: Array<(chunk: string) => void> = [];
    const channel: RpcChannel = {
      write: async () => undefined,
      onData: (listener) => {
        dataListeners.push(listener);
        return offData;
      },
      onClose: (listener) => {
        closeHandlers.push(listener);
        return offClose;
      },
    };
    const internalErrors: unknown[] = [];
    const client = new RpcClient(channel, {
      clock: createFakeClock().clock,
      onInternalError: (error) => internalErrors.push(error),
    });
    for (const handler of closeHandlers) handler("exit");
    // 半行缓冲：没有 dispose 的 decoder.reset 时会与后续记录拼成坏 JSON。
    for (const listener of dataListeners) listener('{"partial":');
    client.dispose();
    for (const listener of dataListeners) {
      listener('{"id":"n1","type":"event","event":{"type":"unknown"}}\n');
    }
    expect(offData).toHaveBeenCalled();
    expect(offClose).toHaveBeenCalled();
    expect(internalErrors).toEqual([]);
  });
});
