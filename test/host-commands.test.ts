import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { matchHostCommand, HOST_COMMANDS } from "../src/shared/host-commands";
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
});
