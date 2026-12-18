import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blocksIdleCommand, matchHostCommand, HOST_COMMANDS } from "../src/shared/host-commands";
import type { RunState } from "../src/shared/protocol";
import { mergeCommands } from "../src/extension/core/slash";
import { PiSession } from "../src/extension/core/session";
import { SessionViewModel } from "../src/extension/core/session-view-model";

const FAKE_PI = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));

/** 轮询等待。 */
async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

describe("宿主命令解析（D28）", () => {
  it("识别清单内命令并保留参数", () => {
    expect(matchHostCommand("/model")).toMatchObject({ command: { name: "model" }, args: "" });
    expect(matchHostCommand("/model openai/gpt-5")).toMatchObject({
      command: { name: "model" },
      args: "openai/gpt-5",
    });
    expect(matchHostCommand("/NAME 新名字")).toMatchObject({ command: { name: "name" }, args: "新名字" });
  });

  it("未知命令与本地 pi 命令不归宿主", () => {
    expect(matchHostCommand("/nope")).toBeNull();
    expect(matchHostCommand("/compact x")).toBeNull();
    expect(matchHostCommand("hello")).toBeNull();
  });

  it("补全合并：宿主命令补充，pi 同名优先", () => {
    const merged = mergeCommands([{ name: "model", description: "pi 的 model", source: "extension" }]);
    expect(merged.find((item) => item.name === "model")?.description).toBe("pi 的 model");
    expect(merged.some((item) => item.name === "thinking")).toBe(true);
    expect(HOST_COMMANDS.some((item) => item.name === "session")).toBe(true);
  });

  it("空闲门禁只看 running / waiting-user：aborted 不算在跑（中止后还能 fork/换会话）", () => {
    expect(blocksIdleCommand("running")).toBe(true);
    expect(blocksIdleCommand("waiting-user")).toBe(true);
    expect(blocksIdleCommand("idle")).toBe(false);
    // Esc 中止后 `run` 会停在 aborted（下一轮 agent_start 才回 idle）：此时拒掉 /fork 是错的。
    expect(blocksIdleCommand("aborted")).toBe(false);
    // 未知值（跨进程/旧版 webview）按“忙”处理：误拒比放行会话替换便宜。
    expect(blocksIdleCommand("bogus" as RunState)).toBe(true);
  });
});

describe("宿主命令依赖的 RPC（fake pi）", () => {
  it("模型/thinking/改名/最后文本/导出/切换会话", async () => {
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
    try {
      expect(await session.start()).toBe(true);

      await session.prompt("hi");
      await waitFor(() => vm.getState().run === "idle");
      expect(vm.getState().model?.id).toBe("fake-model");
      await session.setModel("fake", "fake-model");
      await session.setThinking("high");
      expect(vm.getState().thinking.current).toBe("high");

      await session.renameSession("新名字");
      expect(vm.getState().identity.name).toBe("新名字");

      expect(await session.readLastAssistantText()).toContain("fake assistant reply");

      expect(await session.exportSession()).toBe("/tmp/fake-export.html");
      expect(await session.switchSession("/tmp/fake-session.jsonl")).toBe(true);
      expect(await session.cloneSession()).toBe(true);
      expect(await session.forkFrom("entry-1")).toBe(true);
    } finally {
      await session.dispose();
    }
  }, 30_000);

  it("进程内切换会话后更新 sessionFile 并通知宿主重排 key", async () => {
    const vm = new SessionViewModel("zh-CN");
    const switched: Array<string | null> = [];
    const previous = process.env.FAKE_PI_SESSION_FILE;
    process.env.FAKE_PI_SESSION_FILE = "/tmp/old-session.jsonl";
    const session = new PiSession({
      vm,
      executable: process.execPath,
      cwd: process.cwd(),
      args: [FAKE_PI, "--mode", "rpc", "--session", "/tmp/old-session.jsonl"],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: () => undefined,
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      getNotifyToast: () => true,
      onLocalNewSession: () => undefined,
      onSessionFileChanged: (previousFile) => switched.push(previousFile),
    });
    try {
      expect(await session.start()).toBe(true);
      expect(vm.getState().identity.sessionFile).toBe("/tmp/old-session.jsonl");
      expect(await session.switchSession("/tmp/new-session.jsonl")).toBe(true);
      expect(vm.getState().identity.sessionFile).toBe("/tmp/new-session.jsonl");
      // 首次握手（null → 文件）与进程内切换（旧 → 新）都会通知宿主重排 key。
      expect(switched).toEqual([null, "/tmp/old-session.jsonl"]);
    } finally {
      await session.dispose();
      if (previous === undefined) delete process.env.FAKE_PI_SESSION_FILE;
      else process.env.FAKE_PI_SESSION_FILE = previous;
    }
  }, 30_000);

  it("命令探测前不抢命令；pi 同名时 /new 让位", async () => {
    const vm = new SessionViewModel("zh-CN");
    const previous = process.env.FAKE_PI_COMMANDS;
    process.env.FAKE_PI_COMMANDS = JSON.stringify([{ name: "new", description: "pi new", source: "extension" }]);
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
      expect(session.canDispatchHostCommands()).toBe(false);
      expect(await session.start()).toBe(true);
      expect(session.canDispatchHostCommands()).toBe(true);
      expect(session.hasRemoteCommand("new")).toBe(true);
      expect(await session.runLocalCommand("/new")).toBe("not-handled");
    } finally {
      await session.dispose();
      if (previous === undefined) delete process.env.FAKE_PI_COMMANDS;
      else process.env.FAKE_PI_COMMANDS = previous;
    }
  }, 30_000);

  it("!! 把 excludeFromContext 传给 bash", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bash-log-"));
    const log = join(dir, "bash.jsonl");
    const previous = process.env.FAKE_PI_BASH_LOG;
    process.env.FAKE_PI_BASH_LOG = log;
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
    try {
      await session.start();
      await session.runBash("echo hi", true);
      const payload = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1) ?? "{}") as {
        excludeFromContext?: boolean;
      };
      expect(payload.excludeFromContext).toBe(true);
    } finally {
      await session.dispose();
      if (previous === undefined) delete process.env.FAKE_PI_BASH_LOG;
      else process.env.FAKE_PI_BASH_LOG = previous;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("切换会话会暂停旧 goal 且不带到新会话", async () => {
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
      isGoalEnabled: () => true,
      runReview: async () => new Promise<string>(() => undefined),
    });
    try {
      await session.start();
      await session.runLocalCommand("/pi-goal 切换测试");
      expect(vm.getState().goal?.status).toBe("active");
      expect(await session.switchSession("/tmp/fake-session.jsonl")).toBe(true);
      // 旧目标在切会话前已暂停并写回旧文件；新会话没有持久化目标，不得继续挂着旧目标（T199）。
      expect(vm.getState().goal).toBeNull();
    } finally {
      await session.dispose();
    }
  }, 30_000);
});
