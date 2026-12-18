/**
 * 宿主桥协议与分发（D30）：编解码、超时、容量、错误都必须是"可读回包"。
 *
 * 这些用例挡住的是最贵的一类 bug：回包丢了 → pi 侧工具永久挂起。
 */
import { describe, expect, it, vi } from "vitest";
import {
  HOST_CALL_PREFIX,
  decodeHostCall,
  decodeHostReply,
  encodeHostCall,
  encodeHostReply,
  isHostCallTitle,
} from "../src/shared/host-call";
import { runHostCall } from "../src/extension/core/host-call";

describe("宿主桥编解码", () => {
  it("往返一致，前缀固定", () => {
    const title = encodeHostCall({ v: 1, tool: "vscode_diagnostics", params: { limit: 5 }, timeoutMs: 2000 });
    expect(isHostCallTitle(title)).toBe(true);
    expect(title.startsWith(HOST_CALL_PREFIX)).toBe(true);
    expect(decodeHostCall(title)).toEqual({
      v: 1,
      tool: "vscode_diagnostics",
      params: { limit: 5 },
      timeoutMs: 2000,
    });
  });

  it("不是宿主调用、版本不对、参数坏掉都返回 null（交给普通对话框）", () => {
    expect(decodeHostCall("pi-bridge:ask:{...}")).toBeNull();
    expect(decodeHostCall(`${HOST_CALL_PREFIX}{"v":2,"tool":"x","params":{}}`)).toBeNull();
    expect(decodeHostCall(`${HOST_CALL_PREFIX}not json`)).toBeNull();
    expect(decodeHostCall(`${HOST_CALL_PREFIX}{"v":1,"tool":"","params":{}}`)).toBeNull();
    expect(decodeHostCall(`${HOST_CALL_PREFIX}{"v":1,"tool":"x","params":[]}`)).toBeNull();
  });

  it("回包解析：成功/错误/垃圾数据", () => {
    expect(decodeHostReply(encodeHostReply({ ok: true, data: { text: "hi" } }))).toEqual({ ok: true, data: { text: "hi" } });
    expect(decodeHostReply(encodeHostReply({ ok: false, error: "boom" }))).toEqual({ ok: false, error: "boom" });
    expect(decodeHostReply(undefined)).toEqual({ ok: false, error: "host returned no payload" });
    expect(decodeHostReply("{")).toEqual({ ok: false, error: "host returned malformed JSON" });
  });

  it("超限结果由分发器裁剪并标注（回包本体仍是合法 JSON）", async () => {
    const capabilities = { demo: async () => ({ text: "x".repeat(500) }) };
    const reply = await runHostCall({ v: 1, tool: "demo", params: {} }, capabilities, { log: () => undefined, maxChars: 100 });
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    const text = (reply.data as { text: string }).text;
    expect(text.length).toBeLessThan(200);
    // 裁剪点正好在 limit 处，前缀完整保留（回包仍是合法 JSON）。
    expect(text.startsWith("x".repeat(100))).toBe(true);
    expect(text).toContain("omitted; narrow the request");
    expect(() => JSON.parse(encodeHostReply(reply))).not.toThrow();
  });
});

describe("runHostCall", () => {
  const log = () => undefined;

  it("未知能力返回可读错误（不抛）", async () => {
    await expect(runHostCall({ v: 1, tool: "nope", params: {} }, {}, { log })).resolves.toEqual({
      ok: false,
      error: "unknown VS Code capability: nope",
    });
  });

  it("全量表里有、筛选表里没有 → 回“被开关关掉了”而不是“能力不存在”", async () => {
    const full = { vscode_diagnostics: async () => ({ text: "d" }) };
    const reply = await runHostCall({ v: 1, tool: "vscode_diagnostics", params: {} }, {}, {
      log,
      knownCapabilities: full,
    });
    expect(reply.ok).toBe(false);
    if (reply.ok) return;
    expect(reply.error).toContain("turned off");
    expect(reply.error).toContain("piBridge.vscodeToolsEnabled");
    expect(reply.error).toContain("restart pi");
    // 防伪造不放松：全量表里也没有的名字仍然是“未知能力”。
    await expect(
      runHostCall({ v: 1, tool: "vscode_evil", params: {} }, {}, { log, knownCapabilities: full }),
    ).resolves.toEqual({ ok: false, error: "unknown VS Code capability: vscode_evil" });
  });

  it("终端开关名单独指路（terminalToolEnabled）", async () => {
    const reply = await runHostCall({ v: 1, tool: "vscode_terminal", params: {} }, {}, {
      log,
      knownCapabilities: { vscode_terminal: async () => ({ text: "t" }) },
    });
    expect(reply.ok).toBe(false);
    if (reply.ok) return;
    expect(reply.error).toContain("piBridge.terminalToolEnabled");
  });

  it("成功时把文本放进 data.text，并裁剪超限结果", async () => {
    const capabilities = { demo: async () => ({ text: "y".repeat(50) }) };
    const reply = await runHostCall({ v: 1, tool: "demo", params: {} }, capabilities, { log, maxChars: 10 });
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect((reply.data as { text: string }).text).toContain("truncated");
  });

  it("能力抛错转成可读错误", async () => {
    const capabilities = {
      demo: async () => {
        throw new Error("lsp down");
      },
    };
    await expect(runHostCall({ v: 1, tool: "demo", params: {} }, capabilities, { log })).resolves.toEqual({
      ok: false,
      error: "demo failed: lsp down",
    });
  });

  it("原型链属性不算已注册能力（T223）", async () => {
    const log = vi.fn();
    const capabilities = { demo: async () => ({ text: "ok" }) };
    for (const tool of ["constructor", "toString", "__proto__"]) {
      const reply = await runHostCall({ v: 1, tool, params: {} }, capabilities, { log });
      expect(reply.ok).toBe(false);
      if (!reply.ok) expect(reply.error).toContain("unknown VS Code capability");
    }
  });

  it("超时回包（不无限等宿主）", async () => {
    vi.useFakeTimers();
    const capabilities = {
      demo: () => new Promise<{ text: string }>(() => undefined),
    };
    const pending = runHostCall({ v: 1, tool: "demo", params: {}, timeoutMs: 100 }, capabilities, { log });
    await vi.advanceTimersByTimeAsync(150);
    const reply = await pending;
    vi.useRealTimers();
    expect(reply.ok).toBe(false);
    if (reply.ok) return;
    expect(reply.error).toContain("timed out after 100ms");
    expect(reply.error).toContain("fall back");
  });
});
