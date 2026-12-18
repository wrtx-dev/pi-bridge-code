/**
 * `/pi-agent` 子进程：参数拼装、正常输出、超时与取消。
 */
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildSubagentArgs,
  resolveSubagentTimeout,
  SubagentRun,
  SUBAGENT_TIMEOUT_MS,
  SUBAGENT_TOOLS,
} from "../src/extension/core/subagent";

const FAKE = fileURLToPath(new URL("./fixtures/fake-subagent.mjs", import.meta.url));
/** 会按 RPC 回放事件的假 pi（用于"正常完成 + 执行过程"用例）。 */
const FAKE_PI = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));
const FAKE_MANY = fileURLToPath(new URL("./fixtures/fake-subagent-many.mjs", import.meta.url));
const FAKE_FLOOD = fileURLToPath(new URL("./fixtures/fake-subagent-flood.mjs", import.meta.url));

function config(overrides: Partial<Parameters<typeof buildSubagentArgs>[0]> = {}) {
  return {
    executable: process.execPath,
    cwd: process.cwd(),
    script: FAKE,
    ...overrides,
  };
}

describe("buildSubagentArgs", () => {
  it("RPC 模式、只读工具、隔离资源", () => {
    const args = buildSubagentArgs(config({ agentDir: "/tmp/agent", script: undefined }));
    expect(args).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--no-extensions",
      "--no-mcp",
      "--no-skills",
      "--no-context-files",
      "--no-prompt-templates",
      "--tools",
      SUBAGENT_TOOLS.join(","),
      "--agent-dir",
      "/tmp/agent",
    ]);
  });

  it("provider/model 成对出现才拼", () => {
    expect(buildSubagentArgs(config({ provider: "p" }))).not.toContain("--provider");
    const args = buildSubagentArgs(config({ provider: "p", model: "m" }));
    expect(args.slice(-4)).toEqual(["--provider", "p", "--model", "m"]);
  });

  it("测试脚本参数插在 pi 参数之前", () => {
    const args = buildSubagentArgs(config({ scriptArgs: ["__hang__"] }));
    expect(args[0]).toBe(FAKE);
    expect(args[1]).toBe("__hang__");
    expect(args[2]).toBe("--mode");
  });
});

describe("resolveSubagentTimeout", () => {
  it("0 保持 0（不超时），负数/非数字回退默认", () => {
    expect(resolveSubagentTimeout(0)).toBe(0);
    expect(resolveSubagentTimeout(30_000)).toBe(30_000);
    expect(resolveSubagentTimeout(-1)).toBe(SUBAGENT_TIMEOUT_MS);
    expect(resolveSubagentTimeout(undefined)).toBe(SUBAGENT_TIMEOUT_MS);
    expect(resolveSubagentTimeout(Number.NaN)).toBe(SUBAGENT_TIMEOUT_MS);
  });
});

describe("SubagentRun", () => {
  it("正常结束：输出只取助手文本，过程含工具与文字", async () => {
    const updates: number[] = [];
    const run = new SubagentRun(config({ script: FAKE_PI }), "列出文件", 8_000, (trace) => {
      updates.push(trace.length);
    });
    const result = await run.promise;
    expect(result.status).toBe("ok");
    // 只认 assistant 消息：不能把 toolResult（文件内容）当成子代理结论。
    expect(result.output).toContain("当前目录");
    expect(result.output.startsWith("/**")).toBe(false);
    expect(result.trace.some((step) => step.kind === "tool")).toBe(true);
    expect(result.trace.some((step) => step.kind === "text")).toBe(true);
    expect(result.error).toBeUndefined();
    // 运行中至少推送过一次过程。
    expect(updates.length).toBeGreaterThan(0);
  }, 20_000);

  it("正常完成后不残留 SIGKILL 宽限定时器（T146）", async () => {
    const created = new Map<ReturnType<typeof setTimeout>, { cleared: boolean; ms?: number }>();
    const origSet = globalThis.setTimeout;
    const origClear = globalThis.clearTimeout;
    // 只跟踪 3000ms 的 SIGKILL 宽限定时器（其他定时器不干涉）。
    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const handle = origSet(fn, ms, ...args);
      if (ms === 3_000) created.set(handle, { cleared: false, ms });
      return handle;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((handle: ReturnType<typeof setTimeout>) => {
      const item = created.get(handle);
      if (item) item.cleared = true;
      return origClear(handle);
    }) as typeof clearTimeout;
    try {
      const run = new SubagentRun(config({ script: FAKE_PI }), "列出文件", 8_000);
      const result = await run.promise;
      expect(result.status).toBe("ok");
      // 轮询等 close 事件跑完（最多 1s，不固定 sleep）
      const deadline = Date.now() + 1_000;
      while (Date.now() < deadline && [...created.values()].some((item) => !item.cleared)) {
        await new Promise((resolve) => origSet(resolve, 10));
      }
      // kill() 确实建过宽限定时器（否则兜底已丢），并且 close 后已全部清除
      expect(created.size).toBeGreaterThanOrEqual(1);
      const leaked = [...created.values()].filter((item) => !item.cleared);
      expect(leaked).toEqual([]);
    } finally {
      globalThis.setTimeout = origSet;
      globalThis.clearTimeout = origClear;
      for (const handle of created.keys()) origClear(handle);
    }
  }, 20_000);

  it("非零退出：error 并保留 stderr", async () => {
    const run = new SubagentRun(config({ scriptArgs: ["__fail__"] }), "x", 5_000);
    const result = await run.promise;
    expect(result.status).toBe("error");
    expect(result.stderr).toContain("boom");
    // 失败原因单独给出，不能是空串或文件内容。
    expect(result.error).toContain("boom");
  });

  it("超时：status=timeout", async () => {
    const run = new SubagentRun(config({ scriptArgs: ["__hang__"] }), "x", 300);
    const result = await run.promise;
    expect(result.status).toBe("timeout");
    expect(result.error).toContain("timed out");
  }, 10_000);

  it("输出缓冲超限只丢未完成行，保留后续 agent_settled 帧（T167）", async () => {
    const run = new SubagentRun(config({ script: FAKE_FLOOD }), "x", 8_000);
    const result = await run.promise;
    // 旧行为：整段清空 buffer 并 return，会把同 chunk 的 agent_settled 一起丢掉（拖到超时）
    expect(result.status).toBe("ok");
    expect(result.output).toBe("完成");
  }, 15_000);

  it("超过 120 步时 trace 截断且下标不错位（无空洞）", async () => {
    const run = new SubagentRun(config({ script: FAKE_MANY }), "x", 10_000);
    const result = await run.promise;
    expect(result.status).toBe("ok");
    expect(result.trace.length).toBeLessThanOrEqual(120);
    // 截断后仍必须是紧凑数组，且最后一步是已完成的工具调用（不是 running）。
    expect(result.trace.every((step) => step !== undefined)).toBe(true);
    const lastTool = result.trace.filter((step) => step.kind === "tool").at(-1);
    expect(lastTool?.status).toBe("ok");
  }, 20_000);

  it("timeout=0 表示不超时：正常任务仍然完成", async () => {
    const run = new SubagentRun(config({ script: FAKE_PI }), "列出文件", 0);
    const result = await run.promise;
    expect(result.status).toBe("ok");
  }, 20_000);

  it("文本增量消费者抛错时不影响整体结果（不能冒成未捕获异常）", async () => {
    const run = new SubagentRun(
      config({ script: FAKE_PI }),
      "列出文件",
      8_000,
      undefined,
      () => {
        // 模拟 ChatResponseStream 在请求取消后再写就抛。
        throw new Error("stream closed");
      },
    );
    const result = await run.promise;
    expect(result.status).toBe("ok");
    // 增量被丢弃，但结论文本仍在（message_end 路径不受影响）。
    expect(result.output).toContain("当前目录");
  }, 20_000);

  it("取消：status=cancelled", async () => {
    const run = new SubagentRun(config({ scriptArgs: ["__hang__"] }), "x", 30_000);
    setTimeout(() => run.cancel(), 100);
    const result = await run.promise;
    expect(result.status).toBe("cancelled");
    expect(result.error).toContain("cancelled");
  }, 10_000);

  it("exit 后 close 被孙进程拖住：宽限后结算，不悬挂（T215/T239）", async () => {
    const pidFile = join(tmpdir(), `fake-subagent-orphan-${process.pid}-${Date.now()}.pid`);
    process.env.FAKE_SUBAGENT_PID_FILE = pidFile;
    try {
      const run = new SubagentRun(config({ scriptArgs: ["__orphan__"] }), "x", 0);
      const startedAt = Date.now();
      const result = await run.promise;
      expect(result.status).toBe("error");
      expect(result.error).toContain("before closing streams");
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    } finally {
      delete process.env.FAKE_SUBAGENT_PID_FILE;
      try {
        process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
      } catch {
        // 已退出或无 pid 文件。
      }
      rmSync(pidFile, { force: true });
    }
  }, 15_000);
});
