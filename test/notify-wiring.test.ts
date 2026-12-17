/**
 * 宿主通知接线（T201/T202）：目标 active 抑制通用完成通知；达成/暂停各自发一次通知。
 */
import { describe, expect, it } from "vitest";
import type { ExtensionContext } from "vscode";
import type { GoalState } from "../src/shared/protocol";
import type { SessionViewModel } from "../src/extension/core/session-view-model";

/** 造一个只含通知所需字段的假 VM。 */
function fakeVm(goal: GoalState | null, policy: "never" | "unfocused" | "always" = "always"): SessionViewModel {
  const state = {
    locale: "en" as const,
    identity: { name: "Test Session" },
    settings: { notifyOnComplete: policy },
    goal,
  };
  return { getState: () => state } as unknown as SessionViewModel;
}

describe("host 通知接线（T201/T202）", () => {
  it("目标 active 时不发通用完成通知；达成/暂停各发一次目标通知", async () => {
    const vscode = await import("./stubs/vscode");
    const { PiBridgeHost } = await import("../src/extension/host");
    vscode.__stub.infoMessages.length = 0;
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(`${process.cwd()}/.tmp-notify-wiring`),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    const internals = host as unknown as {
      notifyComplete(vm: SessionViewModel): void;
      notifyGoal(vm: SessionViewModel): void;
      notifyGoalPaused(vm: SessionViewModel, goal: GoalState): void;
    };
    const activeGoal: GoalState = {
      id: "g1",
      objective: "完成 X",
      status: "active",
      rounds: 1,
      maxRounds: 50,
      stalls: 0,
      boot: "b",
      updatedAt: 1,
    };
    const vm = fakeVm(activeGoal);
    internals.notifyComplete(vm);
    expect(vscode.__stub.infoMessages).toEqual([]);
    internals.notifyGoal(vm);
    expect(vscode.__stub.infoMessages).toHaveLength(1);
    expect(vscode.__stub.infoMessages[0]).toContain("Goal reached");
    const paused = { ...activeGoal, status: "paused" as const, reason: "预算用尽" };
    internals.notifyGoalPaused(vm, paused);
    expect(vscode.__stub.infoMessages).toHaveLength(2);
    expect(vscode.__stub.infoMessages[1]).toContain("Goal paused");
    expect(vscode.__stub.infoMessages[1]).toContain("预算用尽");
    // 目标结束/清除后，通用完成通知恢复。
    internals.notifyComplete(fakeVm(null));
    expect(vscode.__stub.infoMessages).toHaveLength(3);
    expect(vscode.__stub.infoMessages[2]).toContain("finished");
    host.dispose();
  });
});
