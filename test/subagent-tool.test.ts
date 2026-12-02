/**
 * 主 agent 的 `pi_subagent` 工具：配置解析、参数校验、角色透传、失败与取消。
 */
import { describe, expect, it, vi } from "vitest";
import {
  createSubagentTool,
  MAX_TOOL_TEXT,
  parseSubagentToolConfig,
  SUBAGENT_CONFIG_ENV,
  SUBAGENT_TOOL_NAME,
} from "../src/pi-bridge-agent/subagent-tool";

/** 最小可用配置。 */
function config(overrides: Record<string, unknown> = {}) {
  return {
    executable: "/usr/local/bin/pi",
    cwd: "/work",
    timeoutMs: 60_000,
    roles: {},
    ...overrides,
  };
}

describe("parseSubagentToolConfig", () => {
  it("缺环境变量/坏 JSON/无 executable 都不注册", () => {
    expect(parseSubagentToolConfig({})).toBeNull();
    expect(parseSubagentToolConfig({ [SUBAGENT_CONFIG_ENV]: "{" })).toBeNull();
    expect(parseSubagentToolConfig({ [SUBAGENT_CONFIG_ENV]: '{"cwd":"/x"}' })).toBeNull();
  });

  it("解析出可执行文件、模型、超时与角色覆盖", () => {
    const parsed = parseSubagentToolConfig({
      [SUBAGENT_CONFIG_ENV]: JSON.stringify({
        executable: "/bin/pi",
        provider: "p",
        model: "m",
        timeoutMs: 10_000,
        roles: { review: { title: "R" } },
      }),
    });
    expect(parsed).toMatchObject({ executable: "/bin/pi", provider: "p", model: "m", timeoutMs: 10_000 });
    expect(parsed?.roles).toEqual({ review: { title: "R" } });
  });

  it("超时可以设成 0（不超时）；负数回退默认", () => {
    expect(
      parseSubagentToolConfig({
        [SUBAGENT_CONFIG_ENV]: JSON.stringify({ executable: "/bin/pi", timeoutMs: 0 }),
      })?.timeoutMs,
    ).toBe(0);
    expect(
      parseSubagentToolConfig({
        [SUBAGENT_CONFIG_ENV]: JSON.stringify({ executable: "/bin/pi", timeoutMs: -1 }),
      })?.timeoutMs,
    ).toBe(120_000);
  });
});

describe("createSubagentTool", () => {
  it("暴露稳定的工具名与 JSON Schema 参数", () => {
    const tool = createSubagentTool(config());
    expect(tool.name).toBe(SUBAGENT_TOOL_NAME);
    expect(tool.parameters).toMatchObject({ type: "object", required: ["task"] });
  });

  it("把角色指令与工具子集传进 runner，并返回文本结果", async () => {
    const seen = { prompt: "", tools: [] as readonly string[], timeoutMs: 0 };
    const tool = createSubagentTool(config(), (prompt, options) => {
      seen.prompt = prompt;
      seen.tools = options.tools;
      seen.timeoutMs = options.timeoutMs;
      return {
        promise: Promise.resolve({
          status: "ok",
          output: "入口在 src/auth.ts",
          stderr: "",
          truncated: false,
          trace: [{ kind: "text", text: "先看路由" }],
          durationMs: 12,
        }),
        cancel: () => undefined,
      };
    });

    const result = await tool.execute("tc-1", { task: "找登录入口", role: "review" });
    expect(result.content[0]?.text).toContain("src/auth.ts");
    expect(result.details).toMatchObject({ role: "review" });
    // 卡片需要执行过程：details.trace 必须随工具结果回传。
    expect(Array.isArray(result.details.trace)).toBe(true);
    expect(seen.prompt).toContain("Reviewer");
    expect(seen.prompt).toContain("找登录入口");
    expect(seen.tools).toContain("read");
    expect(seen.timeoutMs).toBe(60_000);
  });

  it("超长输出回给模型前截断，卡片仍保留完整内容", async () => {
    const tool = createSubagentTool(config(), () => ({
      promise: Promise.resolve({
        status: "ok",
        output: "x".repeat(MAX_TOOL_TEXT + 100),
        stderr: "",
        truncated: false,
        trace: [],
        durationMs: 1,
      }),
      cancel: () => undefined,
    }));
    const result = await tool.execute("tc-1", { task: "x" });
    const text = result.content[0]?.text ?? "";
    expect(text.length).toBeLessThan(MAX_TOOL_TEXT + 200);
    expect(text).toContain("已截断");
    expect(result.details.truncated).toBe(true);
  });

  it("空任务直接返回 isError 结果，不启动子进程", async () => {
    const run = vi.fn();
    const tool = createSubagentTool(config(), run);
    const result = await tool.execute("tc-1", { task: "  " });
    expect(result.isError).toBe(true);
    expect(result.details.error).toContain("task is required");
    expect(run).not.toHaveBeenCalled();
  });

  it("超时/失败返回 isError 结果并保留 details（不再抛错丢 trace）", async () => {
    const timeoutTool = createSubagentTool(config(), () => ({
      promise: Promise.resolve({
        status: "timeout",
        output: "partial",
        stderr: "",
        truncated: false,
        trace: [{ kind: "text", text: "做了一半" }],
        durationMs: 1,
      }),
      cancel: () => undefined,
    }));
    const timedOut = await timeoutTool.execute("tc-1", { task: "x" });
    expect(timedOut.isError).toBe(true);
    expect(timedOut.content[0]?.text).toContain("timed out");
    expect(timedOut.details.error).toContain("timed out");
    expect(Array.isArray(timedOut.details.trace)).toBe(true);

    const failTool = createSubagentTool(config(), () => ({
      promise: Promise.resolve({ status: "error", output: "", stderr: "boom", truncated: false, trace: [], durationMs: 1 }),
      cancel: () => undefined,
    }));
    const failed = await failTool.execute("tc-1", { task: "x" });
    expect(failed.isError).toBe(true);
    expect(failed.details.error).toContain("boom");
  });

  it("abort 信号会取消子进程，并以 isError 返回", async () => {
    const cancel = vi.fn();
    const controller = new AbortController();
    const tool = createSubagentTool(config(), () => ({
      promise: new Promise((resolve) =>
        setTimeout(
          () => resolve({ status: "cancelled", output: "", stderr: "", truncated: false, trace: [], durationMs: 1 }),
          50,
        ),
      ),
      cancel,
    }));
    const pending = tool.execute("tc-1", { task: "x" }, controller.signal);
    controller.abort();
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(cancel).toHaveBeenCalled();
  });
});
