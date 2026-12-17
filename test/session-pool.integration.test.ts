/**
 * 多会话集成：两个真实假 pi 子进程 + SessionPool 切换。
 *
 * 覆盖 host 的会话池语义：进程复用、切换不杀后台、活跃会话可继续 prompt。
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PiSession } from "../src/extension/core/session";
import { SessionPool, type SessionPoolEntry } from "../src/extension/core/session-pool";
import { SessionViewModel } from "../src/extension/core/session-view-model";
import { blocksIdleCommand } from "../src/shared/host-commands";

const FAKE_PI = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

interface Entry extends SessionPoolEntry {
  session: PiSession;
  vm: SessionViewModel;
}

/** 起一个假 pi 会话。 */
async function startSession(): Promise<Entry> {
  const vm = new SessionViewModel("zh-CN");
  const session = new PiSession({
    vm,
    executable: process.execPath,
    cwd: process.cwd(),
    args: [FAKE_PI, "--mode", "rpc", "--no-session"],
    getLocale: () => "zh-CN",
    log: () => undefined,
    logPi: () => undefined,
    report: () => undefined,
    notify: () => undefined,
    onComposerText: () => undefined,
    getDialogTimeoutMs: () => 0,
    getNotifyToast: () => true,
    onLocalNewSession: () => undefined,
  });
  expect(await session.start()).toBe(true);
  return { key: `s-${Math.random().toString(36).slice(2)}`, session, vm, lastUsed: 0, idleTimer: null };
}

describe("多会话进程池（假 pi 集成）", () => {
  it("两个会话切换复用，不杀后台；活跃会话可继续 prompt", async () => {
    const a = await startSession();
    const b = await startSession();
    const activated: string[] = [];
    const disposed: string[] = [];
    const pool = new SessionPool<Entry>({
      getIdleTimeout: () => 0,
      getMaxIdle: () => 2,
      isBusy: (entry) => blocksIdleCommand(entry.vm.getState().run),
      onDeactivate: () => undefined,
      onActivate: (entry) => activated.push(entry.key),
      onNoActive: () => undefined,
      log: () => undefined,
      dispose: async (entry) => {
        disposed.push(entry.key);
        await entry.session.dispose();
      },
    });

    try {
      pool.add(a);
      pool.activate(a);
      pool.add(b);
      pool.activate(b);
      expect(a.session.isRunning).toBe(true);
      expect(b.session.isRunning).toBe(true);

      pool.activate(a);
      expect(activated).toEqual([a.key, b.key, a.key]);
      expect(pool.active).toBe(a);

      await a.session.prompt("列出当前目录的文件");
      await waitFor(() => a.vm.getState().run === "idle" && a.vm.getMessages().length >= 4);
      expect(a.vm.getMessages().some((node) => node.kind === "tool" && node.toolName === "bash")).toBe(true);

      await pool.disposeAll();
      expect(disposed.sort()).toEqual([a.key, b.key].sort());
      expect(a.session.isRunning).toBe(false);
      expect(b.session.isRunning).toBe(false);
    } finally {
      if (a.session.isRunning) await a.session.dispose();
      if (b.session.isRunning) await b.session.dispose();
    }
  }, 30_000);
});
