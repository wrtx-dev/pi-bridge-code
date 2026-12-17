/**
 * Copilot 集成入口的容错与释放（`registerCopilotIntegration`）。
 *
 * 逆向通道是附加能力：任何一部分注册失败都不能带走另一部分，
 * 也不能让 activate() 抛错；dispose 必须可重复调用。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vscode from "./stubs/vscode";
import { registerCopilotIntegration, type CopilotIntegrationDeps } from "../src/extension/copilot";

/** 依赖：最小可用实现，日志收集到数组里。 */
function deps(lines: string[], overrides: Partial<CopilotIntegrationDeps> = {}): CopilotIntegrationDeps {
  return {
    log: (line) => lines.push(line),
    isSubagentEnabled: () => true,
    runSubagent: async () => ({ status: "ok", output: "report" }),
    runReadOnly: async () => ({ status: "ok", text: "answer" }),
    continueInSidebar: () => undefined,
    getLocale: () => "en",
    ...overrides,
  };
}

afterEach(() => {
  vscode.__stub.languageModelTools.clear();
  vscode.__stub.chatParticipants.clear();
  vi.restoreAllMocks();
});

describe("registerCopilotIntegration", () => {
  it("工具与参与者都注册", () => {
    const integration = registerCopilotIntegration(deps([]));
    expect(vscode.__stub.languageModelTools.size).toBe(3);
    expect(vscode.__stub.chatParticipants.has("piBridge.pi")).toBe(true);
    integration.dispose();
  });

  it("工具注册抛错时参与者仍然注册，且错误只进日志", () => {
    const lines: string[] = [];
    vi.spyOn(vscode.lm, "registerTool").mockImplementation(() => {
      throw new Error("no lm here");
    });
    const integration = registerCopilotIntegration(deps(lines));
    expect(vscode.__stub.languageModelTools.size).toBe(0);
    expect(vscode.__stub.chatParticipants.has("piBridge.pi")).toBe(true);
    expect(lines.some((line) => line.includes("no lm here"))).toBe(true);
    integration.dispose();
  });

  it("dispose 可重复调用，且真的注销注册", () => {
    const integration = registerCopilotIntegration(deps([]));
    integration.dispose();
    expect(() => integration.dispose()).not.toThrow();
    expect(vscode.__stub.languageModelTools.size).toBe(0);
    expect(vscode.__stub.chatParticipants.size).toBe(0);
  });
});
