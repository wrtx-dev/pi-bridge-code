import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext } from "vscode";
import * as vscode from "./stubs/vscode";
import type { SessionViewModel } from "../src/extension/core/session-view-model";

const dirs: string[] = [];

afterEach(async () => {
  vscode.__stub.config.clear();
  vscode.__stub.outputChannels.length = 0;
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** 构造最低限度的扩展上下文。 */
function contextFor(dir: string): ExtensionContext {
  return {
    subscriptions: [],
    extensionUri: vscode.Uri.file(process.cwd()),
    globalStorageUri: vscode.Uri.file(join(dir, "storage")),
    extensionMode: vscode.ExtensionMode.Production,
  } as unknown as ExtensionContext;
}

/** 轮询等待条件成立。 */
async function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

describe("宿主启动失败收口（T250）", () => {
  it("createSessionSafe 捕获异常：fallback 显示启动失败引导且原始错误只进日志", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const dir = await mkdtemp(join(tmpdir(), "pi-bridge-safe-"));
    dirs.push(dir);
    const host = new PiBridgeHost(contextFor(dir));
    try {
      const target = host as unknown as {
        createSession: () => Promise<boolean>;
        createSessionSafe: () => Promise<boolean>;
        fallbackVm: SessionViewModel;
      };
      target.createSession = async () => {
        throw new Error("boom at /tmp/secret");
      };
      await expect(target.createSessionSafe()).resolves.toBe(false);
      const state = target.fallbackVm.getState();
      expect(state.connection).toBe("crashed");
      expect(state.guide).toMatchObject({ reason: "startup-failed" });
      expect(state.guide?.detail).toBeUndefined();
      expect(
        vscode.__stub.outputChannels[0]?.lines.some((line) => line.includes("boom at /tmp/secret")),
      ).toBe(true);
    } finally {
      await host.dispose();
    }
  });

  it("已有活跃会话时新建失败不污染活跃 VM，并提示启动失败", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const { SessionViewModel } = await import("../src/extension/core/session-view-model");
    const dir = await mkdtemp(join(tmpdir(), "pi-bridge-active-"));
    dirs.push(dir);
    const host = new PiBridgeHost(contextFor(dir));
    const vm = new SessionViewModel("zh-CN");
    vm.setConnection("ready");
    vm.setGuide(null);
    const fakeSession = {
      onSessionActivated: () => undefined,
      dispose: async () => undefined,
      cancelDialogs: () => undefined,
      suspendBackground: () => undefined,
    };
    const entry = {
      key: "fake-active",
      session: fakeSession,
      vm,
      ledger: { count: 0 },
      lastUsed: Date.now(),
      idleTimer: null,
    };
    const pool = (host as unknown as {
      pool: { add(entry: unknown): void; activate(entry: unknown): boolean };
    }).pool;
    pool.add(entry);
    expect(pool.activate(entry)).toBe(true);
    const originalFolders = vscode.workspace.workspaceFolders;
    try {
      (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [];
      await (host as unknown as { newSession(): Promise<void> }).newSession();
      let state = vm.getState();
      expect(state.connection).toBe("ready");
      expect(state.guide).toBeNull();
      expect(state.notices.some((notice) => notice.text === "启动 pi 失败")).toBe(true);

      // createSession 直接抛错（有活跃会话）：只记日志 + 提示失败，不污染活跃 VM。
      (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = originalFolders;
      const target = host as unknown as { createSession: () => Promise<boolean> };
      const originalCreate = target.createSession;
      target.createSession = async () => {
        throw new Error("create boom");
      };
      try {
        await (host as unknown as { newSession(): Promise<void> }).newSession();
        state = vm.getState();
        expect(state.connection).toBe("ready");
        expect(state.guide).toBeNull();
        expect(
          vscode.__stub.outputChannels[0]?.lines.some((line) => line.includes("create boom")),
        ).toBe(true);
      } finally {
        target.createSession = originalCreate;
      }
    } finally {
      (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = originalFolders;
      await host.dispose();
    }
  });

  it("restart 重建失败时提示启动失败（T250）", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const { SessionViewModel } = await import("../src/extension/core/session-view-model");
    const dir = await mkdtemp(join(tmpdir(), "pi-bridge-restart-fail-"));
    dirs.push(dir);
    const host = new PiBridgeHost(contextFor(dir));
    const vm = new SessionViewModel("zh-CN");
    vm.setConnection("ready");
    const fakeSession = {
      onSessionActivated: () => undefined,
      dispose: async () => undefined,
      cancelDialogs: () => undefined,
      suspendBackground: () => undefined,
      restart: async () => undefined,
      isRunning: false,
    };
    const entry = {
      key: "fake-restart",
      session: fakeSession,
      vm,
      ledger: { count: 0 },
      lastUsed: Date.now(),
      idleTimer: null,
    };
    const pool = (host as unknown as {
      pool: { add(entry: unknown): void; activate(entry: unknown): boolean };
    }).pool;
    pool.add(entry);
    expect(pool.activate(entry)).toBe(true);
    const originalFolders = vscode.workspace.workspaceFolders;
    try {
      (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [];
      await (host as unknown as { restart(): Promise<void> }).restart();
      const fallback = (host as unknown as { fallbackVm: SessionViewModel }).fallbackVm.getState();
      expect(fallback.notices.some((notice) => notice.text === "启动 pi 失败")).toBe(true);
    } finally {
      (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = originalFolders;
      await host.dispose();
    }
  });

  it("session.start 意外 reject 时回收临时 entry，并由 fallback 展示启动失败引导", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const { PiSession } = await import("../src/extension/core/session");
    const dir = await mkdtemp(join(tmpdir(), "pi-bridge-start-reject-"));
    dirs.push(dir);
    const wrapper = join(dir, "fake-pi.sh");
    await writeFile(wrapper, "#!/bin/sh\nexit 0\n");
    await chmod(wrapper, 0o755);
    vscode.__stub.config.set("executablePath", wrapper);
    vscode.__stub.config.set("sessionDir", join(dir, "sessions"));
    const spy = vi.spyOn(PiSession.prototype, "start").mockRejectedValueOnce(new Error("start boom"));
    const host = new PiBridgeHost(contextFor(dir));
    try {
      host.initialize();
      const internals = host as unknown as {
        fallbackVm: SessionViewModel;
        pool: { size: number; active: unknown };
      };
      await waitFor(() => internals.fallbackVm.getState().guide?.reason === "startup-failed");
      expect(internals.pool.size).toBe(0);
      expect(internals.pool.active).toBeNull();
      expect(
        vscode.__stub.outputChannels[0]?.lines.some((line) => line.includes("start boom")),
      ).toBe(true);
    } finally {
      spy.mockRestore();
      await host.dispose();
    }
  });
});
