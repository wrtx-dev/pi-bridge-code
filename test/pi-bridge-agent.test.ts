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
function fakePi(options: { active?: string[]; all?: string[]; omit?: string[]; foreign?: string[] } = {}) {
  const commands: string[] = [];
  const tools: string[] = [];
  let active = [...(options.active ?? [])];
  const handlers = new Map<string, (event: unknown) => void>();
  const setActiveCalls: string[][] = [];
  const api: Record<string, unknown> = {
    registerCommand: (name: string) => commands.push(name),
    registerTool: (tool: { name: string }) => tools.push(tool.name),
    getAllTools: () =>
      (options.all ?? [...tools]).map((name) => ({
        name,
        // 同名工具可能由别的扩展提供（pi 1.8 把它当致命冲突）：用路径区分归属。
        ...(options.foreign?.includes(name)
          ? { sourceInfo: { path: "/extensions/pi-subagents/index.ts" } }
          : { sourceInfo: { path: "/ext/dist/pi-bridge-agent.js" } }),
      })),
    getActiveTools: () => active,
    setActiveTools: (names: string[]) => {
      active = [...names];
      setActiveCalls.push([...names]);
    },
    on: (event: string, handler: (event: unknown) => void) => {
      handlers.set(event, handler);
    },
  };
  // 模拟旧版 pi：缺某个 API 时 shim 必须降级而不是崩。
  for (const key of options.omit ?? []) delete api[key];
  return {
    calls: { commands, tools, handlers, setActiveCalls, active: () => active },
    api,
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
    // 不在 load 阶段注册（pi 1.8 的同名工具冲突是致命错误）。
    expect(calls.tools).toEqual([]);

    calls.handlers.get("session_start")?.({ reason: "resume" });
    expect(calls.tools).toEqual(["pi_subagent"]);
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

  it("激活集为空时不调 setActiveTools，也不写 selectedTools（否则主会话只剩子代理工具）", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi({ active: [], all: ["read", "pi_subagent"] });
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    calls.handlers.get("session_start")?.({ reason: "resume" });
    expect(calls.setActiveCalls).toEqual([]);
    const options: { selectedTools?: string[] } = { selectedTools: ["read"] };
    calls.handlers.get("before_agent_start")?.({ systemPromptOptions: options });
    expect(options.selectedTools).toEqual(["read"]);
  });

  it("旧版 pi 缺 API：不崩、不覆盖激活集，声明与激活能力分开降级", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;

    // 缺 getActiveTools：工具是 load 阶段注册的，按可用处理 → 写 selectedTools。
    const noActive = fakePi({ active: ["read"], all: ["read", "pi_subagent"], omit: ["getActiveTools"] });
    piBridgeAgent(noActive.api as unknown as Parameters<typeof piBridgeAgent>[0]);
    const options1: { selectedTools?: string[] } = { selectedTools: ["read"] };
    noActive.calls.handlers.get("before_agent_start")?.({ systemPromptOptions: options1 });
    expect(options1.selectedTools).toEqual(["read", "pi_subagent"]);
    expect(noActive.calls.setActiveCalls).toEqual([]);

    // 缺 setActiveTools：补不了激活 → 不能声明。
    const noSet = fakePi({ active: ["read"], all: ["read", "pi_subagent"], omit: ["setActiveTools"] });
    piBridgeAgent(noSet.api as unknown as Parameters<typeof piBridgeAgent>[0]);
    const options2: { selectedTools?: string[] } = { selectedTools: ["read"] };
    noSet.calls.handlers.get("before_agent_start")?.({ systemPromptOptions: options2 });
    expect(options2.selectedTools).toEqual(["read"]);
  });

  it("agent 开启时注册 pi-agent；工具在 session_start 才注册（不在 load 阶段）", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi();
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    expect(calls.commands).toEqual(["pi-agent"]);
    expect(calls.tools).toEqual([]);
    calls.handlers.get("session_start")?.({ reason: "new" });
    expect(calls.tools).toEqual(["pi_subagent"]);
  });

  it("同名工具已由别的扩展提供时让位：不注册、不写 selectedTools", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi({ active: ["read"], all: ["read", "pi_subagent"], foreign: ["pi_subagent"] });
    piBridgeAgent(api as unknown as Parameters<typeof piBridgeAgent>[0]);
    calls.handlers.get("session_start")?.({ reason: "resume" });
    // pi 1.8 里“两个扩展注册同名工具”会直接杀掉 pi：宁可让位（对方的工具照常可用）。
    expect(calls.tools).toEqual([]);
    const options: { selectedTools?: string[] } = { selectedTools: ["read"] };
    calls.handlers.get("before_agent_start")?.({ systemPromptOptions: options });
    expect(options.selectedTools).toEqual(["read"]);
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
