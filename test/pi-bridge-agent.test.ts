/**
 * 命令 shim 的注册面：按 `PI_BRIDGE_COMMANDS` 只声明已启用的命令/工具。
 */
import { afterEach, describe, expect, it } from "vitest";
import piBridgeAgent from "../src/pi-bridge-agent/extension";
import { SUBAGENT_CONFIG_ENV } from "../src/pi-bridge-agent/subagent-tool";

const KEYS = ["PI_BRIDGE_COMMANDS", SUBAGENT_CONFIG_ENV] as const;
const saved: Record<string, string | undefined> = {};
for (const key of KEYS) saved[key] = process.env[key];

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

/** 收集注册结果的假 pi；带最小的工具表 API 以便测试会话恢复补激活。 */
function fakePi(options: { active?: string[]; all?: string[] } = {}) {
  const commands: string[] = [];
  const tools: string[] = [];
  let active = [...(options.active ?? [])];
  const handlers = new Map<string, (event: unknown) => void>();
  const setActiveCalls: string[][] = [];
  return {
    calls: { commands, tools, handlers, setActiveCalls, active: () => active },
    api: {
      registerCommand: (name: string) => commands.push(name),
      registerTool: (tool: { name: string }) => tools.push(tool.name),
      getAllTools: () => (options.all ?? [...tools]).map((name) => ({ name })),
      getActiveTools: () => active,
      setActiveTools: (names: string[]) => {
        active = [...names];
        setActiveCalls.push([...names]);
      },
      on: (event: string, handler: (event: unknown) => void) => {
        handlers.set(event, handler);
      },
    },
  };
}

const subagentConfig = JSON.stringify({ executable: "/bin/pi", timeoutMs: 10_000 });

describe("pi-bridge-agent shim", () => {
  it("会话恢复时把 pi_subagent 补回激活工具与 selectedTools", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    // 模拟 resume：transcript 还原出的 active 里没有新注册的工具。
    const { api, calls } = fakePi({ active: ["read"], all: ["read", "pi_subagent"] });
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    expect(calls.tools).toContain("pi_subagent");

    calls.handlers.get("session_start")?.({ reason: "resume" });
    // 恢复会话时会重新注册同名工具以强制刷新扩展工具表。
    expect(calls.tools.filter((name) => name === "pi_subagent").length).toBeGreaterThanOrEqual(2);
    expect(calls.active()).toContain("pi_subagent");

    const options: { selectedTools?: string[] } = { selectedTools: ["read"] };
    calls.handlers.get("before_agent_start")?.({ systemPromptOptions: options });
    expect(options.selectedTools).toContain("pi_subagent");
  });

  it("工具被 --tools 过滤时不把 pi_subagent 写进 selectedTools", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi({ active: ["read"], all: ["read"] });
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    const options: { selectedTools?: string[] } = { selectedTools: ["read"] };
    calls.handlers.get("before_agent_start")?.({ systemPromptOptions: options });
    expect(options.selectedTools).toEqual(["read"]);
  });

  it("agent 开启时注册 pi-agent 与 pi_subagent，不注册 pi-goal", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi();
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    expect(calls.commands).toEqual(["pi-agent"]);
    expect(calls.tools).toEqual(["pi_subagent"]);
  });

  it("goal 开启时不注册子代理工具", () => {
    process.env.PI_BRIDGE_COMMANDS = "goal";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi();
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    expect(calls.commands).toEqual(["pi-goal"]);
    expect(calls.tools).toEqual([]);
  });

  it("没有子代理配置时不注册工具", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    delete process.env[SUBAGENT_CONFIG_ENV];
    const { api, calls } = fakePi();
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    expect(calls.commands).toEqual(["pi-agent"]);
    expect(calls.tools).toEqual([]);
  });

  it("没有 PI_BRIDGE_COMMANDS（手工 -e）时两个命令都注册", () => {
    delete process.env.PI_BRIDGE_COMMANDS;
    const { api, calls } = fakePi();
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    expect(calls.commands).toEqual(["pi-goal", "pi-agent"]);
  });

  it("registerCommand/registerTool 缺失时不抛错", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    expect(() => piBridgeAgent({})).not.toThrow();
  });
});
