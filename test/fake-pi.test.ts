/**
 * 假 pi 集成测试：不安装 pi、不花 token，覆盖
 * spawn → 握手 → 能力探测 → prompt → 回放 fixture → agent_settled → 关闭。
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PiSession } from "../src/extension/core/session";
import { SessionViewModel } from "../src/extension/core/session-view-model";

const FAKE_PI = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));

/** 轮询等待条件成立。 */
async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

describe("fake pi 集成", () => {
  it("已在运行时再 start 会先关停旧进程（不泄漏 supervisor）", async () => {
    const vm = new SessionViewModel("zh-CN");
    let builds = 0;
    const session = new PiSession({
      vm,
      executable: process.execPath,
      cwd: process.cwd(),
      args: [],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: () => undefined,
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      getNotifyToast: () => true,
      onLocalNewSession: () => undefined,
      buildLaunch: async () => {
        builds += 1;
        return { args: [FAKE_PI, "--mode", "rpc", "--no-session"] };
      },
    });
    try {
      expect(await session.start()).toBe(true);
      const firstPid = session.pid;
      expect(firstPid).not.toBeNull();
      expect(await session.start()).toBe(true);
      expect(builds).toBe(2);
      expect(session.pid).not.toBe(firstPid);
      // 旧进程必须已退出（不泄漏）
      await waitFor(() => {
        try {
          process.kill(firstPid as number, 0);
          return false;
        } catch {
          return true;
        }
      });
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("并发 restart 单飞 teardown，最终只有一个可用进程", async () => {
    const vm = new SessionViewModel("zh-CN");
    let builds = 0;
    const session = new PiSession({
      vm,
      executable: process.execPath,
      cwd: process.cwd(),
      args: [],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: () => undefined,
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      getNotifyToast: () => true,
      onLocalNewSession: () => undefined,
      buildLaunch: async () => {
        builds += 1;
        return { args: [FAKE_PI, "--mode", "rpc", "--no-session"] };
      },
    });
    try {
      expect(await session.start()).toBe(true);
      const beforePid = session.pid;
      await Promise.all([session.restart(), session.restart()]);
      expect(session.isRunning).toBe(true);
      expect(session.pid).not.toBeNull();
      expect(session.pid).not.toBe(beforePid);
      expect(builds).toBe(2);
      expect(vm.getState().connection).toBe("ready");
      await waitFor(() => {
        try {
          process.kill(beforePid as number, 0);
          return false;
        } catch {
          return true;
        }
      });
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("restart 撞上进行中的 start 时不会把旧 handshake 判成失败", async () => {
    const vm = new SessionViewModel("zh-CN");
    let builds = 0;
    const gate: { release?: () => void } = {};
    const session = new PiSession({
      vm,
      executable: process.execPath,
      cwd: process.cwd(),
      args: [],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: () => undefined,
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      getNotifyToast: () => true,
      onLocalNewSession: () => undefined,
      buildLaunch: async () => {
        builds += 1;
        if (builds === 1 && !gate.release) {
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
        }
        return { args: [FAKE_PI, "--mode", "rpc", "--no-session"] };
      },
    });
    try {
      const first = session.start();
      await waitFor(() => gate.release !== undefined);
      gate.release?.();
      const restarting = session.restart();
      await Promise.all([first.catch(() => false), restarting]);
      expect(session.isRunning).toBe(true);
      expect(session.pid).not.toBeNull();
      expect(vm.getState().connection).toBe("ready");
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("每次 start/restart 都重新组装启动参数（不冻结）", async () => {
    const vm = new SessionViewModel("zh-CN");
    let builds = 0;
    let version = "v1";
    const session = new PiSession({
      vm,
      executable: process.execPath,
      cwd: process.cwd(),
      args: [],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: () => undefined,
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      getNotifyToast: () => true,
      onLocalNewSession: () => undefined,
      buildLaunch: async () => {
        builds += 1;
        return { args: [FAKE_PI, "--mode", "rpc", "--no-session", `--name=${version}`] };
      },
    });
    try {
      expect(await session.start()).toBe(true);
      expect(builds).toBe(1);
      version = "v2";
      await session.restart();
      expect(builds).toBe(2);
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("并发 start 单飞，只启动一次", async () => {
    const vm = new SessionViewModel("zh-CN");
    let builds = 0;
    const session = new PiSession({
      vm,
      executable: process.execPath,
      cwd: process.cwd(),
      args: [],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: () => undefined,
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      getNotifyToast: () => true,
      onLocalNewSession: () => undefined,
      buildLaunch: async () => {
        builds += 1;
        return { args: [FAKE_PI, "--mode", "rpc", "--no-session"] };
      },
    });
    try {
      const [a, b] = await Promise.all([session.start(), session.start()]);
      expect(a).toBe(true);
      expect(b).toBe(true);
      expect(builds).toBe(1);
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("纯图片 prompt 可以发送；空历史会清空旧消息树", async () => {
    const vm = new SessionViewModel("zh-CN");
    vm.seedMessages([{ role: "user", content: "stale", timestamp: 1 }]);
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
    try {
      expect(await session.start()).toBe(true);
      // fake pi 的 get_messages 返回 []：旧消息必须被清掉。
      expect(vm.getMessages()).toHaveLength(0);
      expect(await session.prompt("", {})).toBe(false);
      expect(
        await session.prompt("", { images: [{ type: "image", data: "AAAA", mimeType: "image/png" }] }),
      ).toBe(true);
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("启动、握手、prompt 回放与空闲", async () => {
    const vm = new SessionViewModel("zh-CN");
    const session = new PiSession({
      vm,
      // 用 node 直接跑假 pi，参数形状与真实 pi 一致。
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

    try {
      expect(await session.start()).toBe(true);
      expect(vm.getState().connection).toBe("ready");
      expect(vm.getState().model?.id).toBe("fake-model");

      await session.prompt("列出当前目录的文件");
      await waitFor(() => vm.getState().run === "idle" && vm.getMessages().length >= 4);

      const messages = vm.getMessages();
      expect(messages.some((node) => node.kind === "user")).toBe(true);
      expect(messages.some((node) => node.kind === "tool" && node.toolName === "bash")).toBe(true);
      const assistant = messages.filter((node) => node.kind === "assistant").at(-1);
      expect(assistant?.kind === "assistant" ? assistant.streaming : true).toBe(false);
    } finally {
      await session.dispose();
    }
  }, 30_000);
});
