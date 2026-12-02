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

/** 收集注册结果的假 pi。 */
function fakePi() {
  const commands: string[] = [];
  const tools: string[] = [];
  return {
    calls: { commands, tools },
    api: {
      registerCommand: (name: string) => commands.push(name),
      registerTool: (tool: { name: string }) => tools.push(tool.name),
    },
  };
}

const subagentConfig = JSON.stringify({ executable: "/bin/pi", timeoutMs: 10_000 });

describe("pi-bridge-agent shim", () => {
  it("agent 开启时注册 pi-agent 与 pi_subagent，不注册 pi-goal", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi();
    piBridgeAgent(api);
    expect(calls.commands).toEqual(["pi-agent"]);
    expect(calls.tools).toEqual(["pi_subagent"]);
  });

  it("goal 开启时不注册子代理工具", () => {
    process.env.PI_BRIDGE_COMMANDS = "goal";
    process.env[SUBAGENT_CONFIG_ENV] = subagentConfig;
    const { api, calls } = fakePi();
    piBridgeAgent(api);
    expect(calls.commands).toEqual(["pi-goal"]);
    expect(calls.tools).toEqual([]);
  });

  it("没有子代理配置时不注册工具", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    delete process.env[SUBAGENT_CONFIG_ENV];
    const { api, calls } = fakePi();
    piBridgeAgent(api);
    expect(calls.commands).toEqual(["pi-agent"]);
    expect(calls.tools).toEqual([]);
  });

  it("没有 PI_BRIDGE_COMMANDS（手工 -e）时两个命令都注册", () => {
    delete process.env.PI_BRIDGE_COMMANDS;
    const { api, calls } = fakePi();
    piBridgeAgent(api);
    expect(calls.commands).toEqual(["pi-goal", "pi-agent"]);
  });

  it("registerCommand/registerTool 缺失时不抛错", () => {
    process.env.PI_BRIDGE_COMMANDS = "agent";
    expect(() => piBridgeAgent({})).not.toThrow();
  });
});
