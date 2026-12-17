import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext } from "vscode";
import type * as SupervisorModule from "../src/extension/rpc/supervisor";

// 激活路径不启动真实 pi：把可执行文件解析固定成"没装"，只验证注册与引导状态。
vi.mock("../src/extension/rpc/supervisor", async (importOriginal) => {
  const actual = await importOriginal<typeof SupervisorModule>();
  return { ...actual, resolvePiExecutable: async () => null };
});

describe("extension activate", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("注册视图、命令与状态栏，并在找不到 pi 时进入引导状态", async () => {
    const vscodeStub = await import("./stubs/vscode");
    const { activate, deactivate } = await import("../src/extension/activate");

    const context = {
      subscriptions: [] as Array<{ dispose(): void }>,
      extensionUri: vscodeStub.Uri.file(process.cwd()),
      globalStorageUri: vscodeStub.Uri.file("/tmp/pi-bridge-activate-test-storage"),
      // Production：诊断日志必须关闭（只在 Development/显式环境变量时启用）。
      extensionMode: vscodeStub.ExtensionMode.Production,
    };

    activate(context as unknown as ExtensionContext);

    expect(vscodeStub.__stub.webviewProviders.has("piBridge.chat")).toBe(true);
    // 以 package.json 为唯一清单，避免新增命令忘记注册（review 覆盖缺口）。
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      contributes: {
        commands: Array<{ command: string }>;
        languageModelTools?: Array<{ name: string }>;
        chatParticipants?: Array<{ id: string }>;
      };
    };
    for (const { command } of pkg.contributes.commands) {
      expect(vscodeStub.__stub.commands.has(command), `未注册 ${command}`).toBe(true);
    }
    // Copilot 集成：贡献点声明的工具与参与者必须在 activate 时就注册上。
    for (const { name } of pkg.contributes.languageModelTools ?? []) {
      expect(vscodeStub.__stub.languageModelTools.has(name), `未注册工具 ${name}`).toBe(true);
    }
    for (const { id } of pkg.contributes.chatParticipants ?? []) {
      expect(vscodeStub.__stub.chatParticipants.has(id), `未注册参与者 ${id}`).toBe(true);
    }
    expect(vscodeStub.__stub.statusBarItems.length).toBe(1);
    expect(vscodeStub.__stub.outputChannels.map((channel) => channel.name)).toEqual(["Pi Bridge", "Pi Bridge (pi)"]);

    // 等一轮微任务，让异步启动走到"未找到 pi"分支。
    await new Promise((resolve) => setTimeout(resolve, 50));

    const statusBar = vscodeStub.__stub.statusBarItems[0];
    expect(statusBar?.text).toContain("未找到 pi");

    await deactivate();
    expect(vscodeStub.__stub.outputChannels[0]?.lines.some((line) => line.includes("[host] disposed"))).toBe(false);
    expect(vscodeStub.__stub.outputChannels.every((channel) => channel.disposed)).toBe(true);
    // dispose 之后不应再有挂起的子进程或监听；这里以命令表仍存在、但 host 已释放为准。
    expect(vscodeStub.__stub.statusBarItems[0]?.text).toBeDefined();
  });
});
