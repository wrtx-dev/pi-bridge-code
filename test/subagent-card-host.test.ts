/**
 * 宿主子代理卡片终态（T215）：切会话/会话回收时只取消不先删条目，
 * 让 finishSubagent 把「已取消」写回卡片后再释放单飞锁。
 */
import { describe, expect, it } from "vitest";
import type { ExtensionContext } from "vscode";
import type { MessageNode } from "../src/shared/protocol";
import type { SessionViewModel } from "../src/extension/core/session-view-model";
import type { SubagentResult, SubagentRun } from "../src/extension/core/subagent";

describe("宿主子代理卡片（T215）", () => {
  it("onSessionReplaced 后仍把取消态写回卡片，再释放条目", async () => {
    const vscode = await import("./stubs/vscode");
    const { PiBridgeHost } = await import("../src/extension/host");
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(`${process.cwd()}/.tmp-subagent-card`),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    const nodes: MessageNode[] = [];
    let cancelled = false;
    const fakeVm = {
      upsertLocalNode: (node: MessageNode) => nodes.push(node),
      getState: () => ({
        identity: { sessionFile: null },
        locale: "zh-CN",
        settings: { notifyOnComplete: "unfocused" },
      }),
    } as unknown as SessionViewModel;
    const run = {
      cancel: () => {
        cancelled = true;
      },
    } as unknown as SubagentRun;
    const internals = host as unknown as {
      subagents: Map<SessionViewModel, { run: SubagentRun; toolCallId: string }>;
      onSessionReplaced(vm: SessionViewModel): void;
      pool: {
        ports: {
          onDeactivate(entry: { vm: SessionViewModel; session?: unknown }): void;
          dispose(entry: { vm: SessionViewModel; key: string; session: { dispose(): Promise<void> } }, reason: string): Promise<void>;
        };
      };
      finishSubagent(
        ownerVm: SessionViewModel,
        run: SubagentRun,
        node: Extract<MessageNode, { kind: "tool" }>,
        task: string,
        result: SubagentResult,
      ): void;
    };
    internals.subagents.set(fakeVm, { run, toolCallId: "pi-agent-1" });
    internals.onSessionReplaced(fakeVm);
    expect(cancelled).toBe(true);
    // 关键：取消后条目还在，finishSubagent 才会写终态卡片（旧实现先删会永久显示运行中）。
    expect(internals.subagents.has(fakeVm)).toBe(true);
    const card: Extract<MessageNode, { kind: "tool" }> = {
      kind: "tool",
      id: "pi-agent-1",
      toolCallId: "pi-agent-1",
      toolName: "pi-agent",
      args: { task: "查一下" },
      status: "running",
      ts: 1,
    };
    internals.finishSubagent(fakeVm, run, card, "查一下", {
      status: "cancelled",
      output: "",
      stderr: "",
      truncated: false,
      trace: [],
      durationMs: 12,
    });
    expect(internals.subagents.has(fakeVm)).toBe(false);
    const written = nodes.at(-1);
    expect(written?.kind === "tool" ? written.status : "").toBe("ok");
    expect(written?.kind === "tool" ? written.output : "").toBe("（已取消）");
    // 其余两个取消分支（切后台 / 会话回收）同样只取消不先删条目，且能写出终态卡片。
    internals.subagents.set(fakeVm, { run, toolCallId: "pi-agent-2" });
    internals.pool.ports.onDeactivate({
      vm: fakeVm,
      session: { cancelDialogs: () => undefined, suspendBackground: () => undefined },
    });
    expect(internals.subagents.has(fakeVm)).toBe(true);
    internals.finishSubagent(fakeVm, run, { ...card, id: "pi-agent-2", toolCallId: "pi-agent-2" }, "查一下", {
      status: "cancelled",
      output: "",
      stderr: "",
      truncated: false,
      trace: [],
      durationMs: 5,
    });
    expect(internals.subagents.has(fakeVm)).toBe(false);
    const cardOnDeactivate = nodes.at(-1);
    expect(cardOnDeactivate?.kind === "tool" ? cardOnDeactivate.output : "").toBe("（已取消）");
    internals.subagents.set(fakeVm, { run, toolCallId: "pi-agent-3" });
    await internals.pool.ports.dispose(
      {
        vm: fakeVm,
        key: "k",
        session: { dispose: async () => undefined },
      },
      "test",
    );
    expect(internals.subagents.has(fakeVm)).toBe(true);
    internals.finishSubagent(fakeVm, run, { ...card, id: "pi-agent-3", toolCallId: "pi-agent-3" }, "查一下", {
      status: "cancelled",
      output: "",
      stderr: "",
      truncated: false,
      trace: [],
      durationMs: 6,
    });
    expect(internals.subagents.has(fakeVm)).toBe(false);
    const cardOnDispose = nodes.at(-1);
    expect(cardOnDispose?.kind === "tool" ? cardOnDispose.output : "").toBe("（已取消）");
    host.dispose();
  });

  it("并发 /pi-agent 只允许一个子代理（T216）", async () => {
    const vscode = await import("./stubs/vscode");
    const { PiBridgeHost } = await import("../src/extension/host");
    vscode.__stub.config.clear();
    vscode.__stub.config.set("subagentEnabled", true);
    vscode.__stub.config.set("executablePath", process.execPath);
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(`${process.cwd()}/.tmp-subagent-card2`),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    const nodes: MessageNode[] = [];
    const flashes: string[] = [];
    const fakeVm = {
      upsertLocalNode: (node: MessageNode) => nodes.push(node),
      flash: (_level: string, text: string) => flashes.push(text),
      getState: () => ({
        identity: { sessionFile: null },
        locale: "zh-CN",
        model: { provider: "fake", id: "fake" },
        settings: { notifyOnComplete: "unfocused" },
      }),
    } as unknown as SessionViewModel;
    (host as unknown as { fallbackVm: SessionViewModel }).fallbackVm = fakeVm;
    const internals = host as unknown as {
      runAgentCommand(rest: string): Promise<void>;
      subagents: Map<SessionViewModel, unknown>;
    };
    const waitFor = async (predicate: () => boolean, timeoutMs = 3_000): Promise<void> => {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("wait timeout");
    };
    try {
      await Promise.all([internals.runAgentCommand("任务 A"), internals.runAgentCommand("任务 B")]);
      const ids = new Set(nodes.filter((n) => n.kind === "tool").map((n) => n.id));
      expect(ids.size).toBe(1);
      expect(internals.subagents.size).toBe(1);
      expect(flashes.filter((text) => text.includes("已有子代理")).length).toBe(1);
      // 等假子进程结算释放后再 dispose（不留定时器/进程噪声）。
      await waitFor(() => internals.subagents.size === 0);
    } finally {
      await Promise.resolve(host.dispose());
      vscode.__stub.config.clear();
    }
  });
});
