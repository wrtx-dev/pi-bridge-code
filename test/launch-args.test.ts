/**
 * 启动参数：guard 与命令 shim 都用 `-e` 显式加载，顺序固定、缺失时不影响其它参数。
 */
import { describe, expect, it } from "vitest";
import { buildPiArgs, type LaunchConfig } from "../src/extension/core/launch-args";

function config(overrides: Partial<LaunchConfig> = {}): LaunchConfig {
  return {
    provider: "",
    model: "",
    thinkingLevel: "",
    enabledModels: [],
    agentDir: "",
    sessionDir: "",
    sessionPersistence: true,
    extraArgs: [],
    ...overrides,
  };
}

describe("buildPiArgs", () => {
  it("最小参数只有 --mode rpc", () => {
    expect(buildPiArgs(config())).toEqual(["--mode", "rpc"]);
  });

  it("guard 与命令 shim 各用一个 -e，顺序固定", () => {
    const args = buildPiArgs(config({ guardScript: "/x/pi-guard.js", commandScript: "/x/pi-bridge-agent.js" }));
    expect(args).toEqual(["--mode", "rpc", "-e", "/x/pi-guard.js", "-e", "/x/pi-bridge-agent.js"]);
  });

  it("shim 缺失时 guard 仍然加载", () => {
    const args = buildPiArgs(config({ guardScript: "/x/pi-guard.js" }));
    expect(args.filter((arg) => arg === "-e")).toHaveLength(1);
  });

  it("extraTools 用 + 前缀追加，不覆盖默认工具", () => {
    const args = buildPiArgs(config({ extraTools: ["grep", "find", "ls"] }));
    expect(args).toEqual(["--mode", "rpc", "--tools", "+grep,+find,+ls"]);
  });

  it("extraTools 丢弃 -、空、逗号与通配符，避免整组工具失效", () => {
    const args = buildPiArgs(
      config({ extraTools: ["+grep", "-read", "", "grep,find", "mcp__*", "  ls  "] }),
    );
    expect(args).toEqual(["--mode", "rpc", "--tools", "+grep,+ls"]);
  });

  it("用户额外参数排在注入项之后", () => {
    const args = buildPiArgs(
      config({ guardScript: "/g.js", commandScript: "/c.js", askScript: "/a.js", extraArgs: ["--no-extensions"] }),
    );
    expect(args.slice(-3)).toEqual(["-e", "/a.js", "--no-extensions"]);
    expect(args).toContain("/c.js");
  });
});
