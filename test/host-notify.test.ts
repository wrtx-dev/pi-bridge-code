/**
 * 宿主原生通知策略（D33）：info/warn 自动消失（状态栏消息），error 常驻。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ConfigurationChangeEvent, ExtensionContext } from "vscode";

/** 造一个 host，只测私有 notify/report 的原生通道映射。 */
async function makeHost() {
  const vscode = await import("./stubs/vscode");
  const { PiBridgeHost } = await import("../src/extension/host");
  const context = {
    subscriptions: [],
    extensionUri: vscode.Uri.file(process.cwd()),
    globalStorageUri: vscode.Uri.file(`${process.cwd()}/.tmp-host-notify`),
    extensionMode: vscode.ExtensionMode.Production,
  } as unknown as ExtensionContext;
  const host = new PiBridgeHost(context);
  const internals = host as unknown as {
    notify(level: "info" | "warn" | "error", text: string): void;
    report(level: "info" | "warn" | "error", text: string): void;
  };
  vscode.__stub.infoMessages.length = 0;
  vscode.__stub.warningMessages.length = 0;
  vscode.__stub.errorMessages.length = 0;
  vscode.__stub.statusBarMessages.length = 0;
  return { host, internals };
}

describe("host 原生通知", () => {
  it("info/warn 走自动消失的状态栏消息，error 走常驻错误通知", async () => {
    const { host, internals } = await makeHost();
    try {
      internals.notify("info", "saved");
      internals.notify("warn", "careful");
      internals.notify("error", "boom");
      const vscode = await import("./stubs/vscode");
      expect(vscode.__stub.statusBarMessages).toEqual([
        { text: "saved", timeout: 6000 },
        { text: "$(warning) careful", timeout: 6000 },
      ]);
      expect(vscode.__stub.errorMessages).toEqual(["boom"]);
      expect(vscode.__stub.infoMessages).toEqual([]);
      expect(vscode.__stub.warningMessages).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  it("report 仍写 OutputChannel，但 warn 自动消失、error 常驻", async () => {
    const { host, internals } = await makeHost();
    try {
      internals.report("warn", "warn report");
      internals.report("error", "error report");
      const vscode = await import("./stubs/vscode");
      expect(vscode.__stub.statusBarMessages.at(-1)?.text).toContain("warn report");
      expect(vscode.__stub.errorMessages).toContain("error report");
      expect(
        vscode.__stub.outputChannels.some((channel) =>
          channel.lines.some((line) => line.includes("warn report")),
        ),
      ).toBe(true);
    } finally {
      await host.dispose();
    }
  });

  it("开启 allowUnsafe 走 error 级常驻通知，而不是只闪现状态栏", async () => {
    const vscode = await import("./stubs/vscode");
    const { PiBridgeHost } = await import("../src/extension/host");
    const dir = await mkdtemp(join(tmpdir(), "pi-bridge-notify-"));
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(join(dir, "storage")),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    vscode.__stub.errorMessages.length = 0;
    vscode.__stub.statusBarMessages.length = 0;
    vscode.__stub.config.set("allowUnsafe", true);
    const host = new PiBridgeHost(context);
    try {
      const internals = host as unknown as {
        guardConfigPath: string;
        guardSpoolDir: string;
        onConfigurationChanged(event: ConfigurationChangeEvent): void;
      };
      internals.guardConfigPath = join(dir, "guard-config.json");
      internals.guardSpoolDir = join(dir, "spool");
      internals.onConfigurationChanged({
        affectsConfiguration: (section: string) =>
          section === "piBridge" || section === "piBridge.allowUnsafe",
      } as ConfigurationChangeEvent);
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline && vscode.__stub.errorMessages.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(
        vscode.__stub.errorMessages.some((message) => message.includes("allowUnsafe")),
      ).toBe(true);
    } finally {
      vscode.__stub.config.clear();
      await host.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("PiSession 的 ProtocolError 走 error 级 report", async () => {
    const { PiSession } = await import("../src/extension/core/session");
    const { SessionViewModel } = await import("../src/extension/core/session-view-model");
    const fakePi = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));
    const reports: Array<{ level: string; text: string }> = [];
    const session = new PiSession({
      vm: new SessionViewModel("zh-CN"),
      executable: process.execPath,
      cwd: process.cwd(),
      args: [],
      getLocale: () => "zh-CN",
      log: () => undefined,
      logPi: () => undefined,
      report: (level, text) => reports.push({ level, text }),
      notify: () => undefined,
      onComposerText: () => undefined,
      getDialogTimeoutMs: () => 0,
      onLocalNewSession: () => undefined,
      buildLaunch: async () => ({ args: [fakePi, "--mode", "rpc", "--no-session"] }),
    });
    try {
      expect(await session.start()).toBe(true);
      const client = (session as unknown as { client: { handleRecord(record: unknown): void } }).client;
      client.handleRecord({
        id: "unknown-id",
        type: "response",
        command: "get_state",
        success: true,
        data: {},
      });
      expect(reports.some((item) => item.level === "error")).toBe(true);
      expect(reports.every((item) => item.level === "error")).toBe(true);
    } finally {
      await session.dispose();
    }
  }, 30_000);
});
