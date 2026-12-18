/**
 * guard 扩展入口的会话隔离用例（T140）：Apply all 的 allowlist 按 sessionId 隔离，
 * 同一进程内 switch_session / fork / clone 不共享审批放行。
 */
import { symlinkSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import piBridgeGuard from "../src/pi-guard/extension";
import type { GuardDecision } from "../src/pi-guard/guard-core";

type Handler = (
  event: { toolName: string; toolCallId: string; input: Record<string, unknown> },
  ctx: unknown,
) => Promise<GuardDecision | undefined>;

describe("guard 扩展：Apply all allowlist 按会话隔离（T140）", () => {
  let root = "";
  let spoolDir = "";
  let savedConfig: string | undefined;
  let savedConfigFile: string | undefined;

  beforeEach(async () => {
    savedConfig = process.env.PI_BRIDGE_GUARD_CONFIG;
    savedConfigFile = process.env.PI_BRIDGE_GUARD_CONFIG_FILE;
    root = await mkdtemp(join(tmpdir(), "pi-bridge-guard-ext-"));
    spoolDir = join(root, "spool");
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src", "a.ts"), "a\n", "utf8");
    // 只覆盖 spoolDir，其余走默认；configFile 不设置，避免读盘。
    process.env.PI_BRIDGE_GUARD_CONFIG = JSON.stringify({ spoolDir });
    delete process.env.PI_BRIDGE_GUARD_CONFIG_FILE;
  });

  afterEach(async () => {
    if (savedConfig === undefined) delete process.env.PI_BRIDGE_GUARD_CONFIG;
    else process.env.PI_BRIDGE_GUARD_CONFIG = savedConfig;
    if (savedConfigFile === undefined) delete process.env.PI_BRIDGE_GUARD_CONFIG_FILE;
    else process.env.PI_BRIDGE_GUARD_CONFIG_FILE = savedConfigFile;
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("会话 A 的 Apply all 不会放行会话 B，切回 A 后仍生效", async () => {
    let handler: Handler | null = null;
    piBridgeGuard({
      on: (_event, value) => {
        handler = value as unknown as Handler;
      },
    });
    expect(handler).not.toBeNull();

    let sessionId = "session-A";
    const asks: string[] = [];
    let answer = "Apply all";
    const ctx = {
      cwd: root,
      ui: {
        select: async (title: string) => {
          asks.push(title);
          return answer;
        },
      },
      sessionManager: { getSessionId: () => sessionId },
    };
    /** 发一次 edit 工具调用，返回 guard 决策。 */
    const call = (id: string) =>
      handler!(
        { toolName: "edit", toolCallId: id, input: { path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] } },
        ctx,
      );

    // 会话 A：第一次询问并选择 Apply all
    await expect(call("tc-a1")).resolves.toBeUndefined();
    expect(asks).toHaveLength(1);
    // 会话 A 第二次：allowlist 生效，不再询问
    await expect(call("tc-a2")).resolves.toBeUndefined();
    expect(asks).toHaveLength(1);

    // 切到会话 B：必须重新询问（进程级 allowlist 会泄漏审批放行）
    sessionId = "session-B";
    answer = "Reject";
    await expect(call("tc-b1")).resolves.toMatchObject({ block: true });
    expect(asks).toHaveLength(2);

    // 切回会话 A：其自己的 allowlist 仍保留
    sessionId = "session-A";
    await expect(call("tc-a3")).resolves.toBeUndefined();
    expect(asks).toHaveLength(2);
  });

  it("拿不到 sessionId 时不共享隔离桶：同 ctx 复用、不同 ctx 重新询问", async () => {
    let handler: Handler | null = null;
    piBridgeGuard({
      on: (_event, value) => {
        handler = value as unknown as Handler;
      },
    });
    const asks: string[] = [];
    const makeCtx = () => ({
      cwd: root,
      ui: {
        select: async (title: string) => {
          asks.push(title);
          return "Apply all";
        },
      },
    });
    const ctxA = makeCtx();
    const ctxB = makeCtx();
    /** 用指定上下文（无 sessionManager）发一次 edit 工具调用。 */
    const call = (id: string, ctx: unknown) =>
      handler!(
        { toolName: "edit", toolCallId: id, input: { path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] } },
        ctx,
      );
    await expect(call("tc-u1", ctxA)).resolves.toBeUndefined();
    expect(asks).toHaveLength(1);
    // 同一个 ctx 对象：Apply all 生效（不重复询问）
    await expect(call("tc-u2", ctxA)).resolves.toBeUndefined();
    expect(asks).toHaveLength(1);
    // 另一个 ctx（另一个会话）：必须重新询问，不能共享 "session" 全局桶
    await expect(call("tc-u3", ctxB)).resolves.toBeUndefined();
    expect(asks).toHaveLength(2);
  });

  it("配置文件为空对象或坏 JSON 时回退内联快照（T213）", async () => {
    // 内联快照是 auto：如果错误地回退到 defaults（preview）就会弹审批。
    process.env.PI_BRIDGE_GUARD_CONFIG = JSON.stringify({ spoolDir, editApproval: "auto" });
    const configFile = join(root, "guard-config.json");
    process.env.PI_BRIDGE_GUARD_CONFIG_FILE = configFile;
    await writeFile(configFile, "{}", "utf8");
    let handler: Handler | null = null;
    piBridgeGuard({
      on: (_event, value) => {
        handler = value as unknown as Handler;
      },
    });
    const asks: string[] = [];
    const ctx = {
      cwd: root,
      ui: {
        select: async (title: string) => {
          asks.push(title);
          return "Reject";
        },
      },
    };
    const call = (id: string) =>
      handler!(
        { toolName: "edit", toolCallId: id, input: { path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] } },
        ctx,
      );
    await expect(call("tc-v1")).resolves.toBeUndefined();
    await writeFile(configFile, "{broken", "utf8");
    await expect(call("tc-v2")).resolves.toBeUndefined();
    expect(asks).toHaveLength(0);
    // 有效配置文件优先于 inline（改为 preview 应弹审批）。
    await writeFile(configFile, JSON.stringify({ spoolDir, editApproval: "preview" }), "utf8");
    await expect(call("tc-v3")).resolves.toMatchObject({ block: true });
    expect(asks).toHaveLength(1);
  });

  it("工作区内软链指向受保护文件时仍硬拦（T229）", async () => {
    await writeFile(join(root, ".env"), "SECRET=1\n", "utf8");
    await mkdir(join(root, "data"), { recursive: true });
    symlinkSync(join(root, ".env"), join(root, "data", "cfg.txt"));
    let handler: Handler | null = null;
    piBridgeGuard({
      on: (_event, value) => {
        handler = value as unknown as Handler;
      },
    });
    const decision = await handler!(
      { toolName: "edit", toolCallId: "tc-link", input: { path: "data/cfg.txt", edits: [{ oldText: "SECRET=1", newText: "x" }] } },
      { cwd: root, ui: { select: async () => "Apply" } },
    );
    expect(decision).toMatchObject({ block: true });
    expect(decision?.block ? decision.reason : "").toContain(".env");
    // 软链目录 + 新建文件：真实路径仍命中受保护目录（T229 复审）。
    await mkdir(join(root, ".git", "hooks"), { recursive: true });
    symlinkSync(join(root, ".git"), join(root, "g"));
    const viaDir = await handler!(
      { toolName: "write", toolCallId: "tc-dir", input: { path: "g/hooks/pre-commit", content: "#!/bin/sh\n" } },
      { cwd: root, ui: { select: async () => "Apply" } },
    );
    expect(viaDir).toMatchObject({ block: true });
    expect(viaDir?.block ? viaDir.reason : "").toContain(".git");
  });

  it("并发 tool_call 共享同一个 allowlist，不互相覆盖 Apply all（T229）", async () => {
    let handler: Handler | null = null;
    piBridgeGuard({
      on: (_event, value) => {
        handler = value as unknown as Handler;
      },
    });
    const gate: { release?: () => void } = {};
    const gatePromise = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const asks: string[] = [];
    const ctx = {
      cwd: root,
      ui: {
        select: async (title: string) => {
          asks.push(title);
          if (title.includes("tc-w")) {
            await gatePromise;
            return "Apply all";
          }
          return "Apply all";
        },
      },
    };
    const callEdit = (id: string) =>
      handler!(
        { toolName: "edit", toolCallId: id, input: { path: "src/a.ts", edits: [{ oldText: "a", newText: "b" }] } },
        ctx,
      );
    const callWrite = (id: string) =>
      handler!(
        { toolName: "write", toolCallId: id, input: { path: "src/b.ts", content: "x\n" } },
        ctx,
      );
    const first = callWrite("tc-w");
    const second = callEdit("tc-e");
    await second;
    gate.release?.();
    await first;
    const askedBefore = asks.length;
    // 两个工具都在同一会话的 allowlist 里：后续同名调用不再询问。
    await expect(callEdit("tc-e2")).resolves.toBeUndefined();
    await expect(callWrite("tc-w2")).resolves.toBeUndefined();
    expect(asks.length).toBe(askedBefore);
    // 大量只点 Reject 的空会话不得挤掉真正持有放行记录的会话（T229 复审）。
    for (let index = 0; index < 40; index += 1) {
      const otherCtx = {
        cwd: root,
        ui: { select: async () => "Reject" },
      };
      await handler!(
        { toolName: "write", toolCallId: `tc-other-${index}`, input: { path: "src/other.ts", content: "x\n" } },
        otherCtx,
      );
    }
    const beforeEmpty = asks.length;
    await expect(callEdit("tc-e3")).resolves.toBeUndefined();
    expect(asks.length).toBe(beforeEmpty);
  });
});
