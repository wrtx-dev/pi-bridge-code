/**
 * VS Code 能力 shim（`-e dist/pi-bridge-vscode.js`）。
 *
 * 只测 shim 自己的契约：按环境变量决定注册哪些工具、调用往返的标题形态、
 * 摘要注入的触发条件（idle 才注入、失败 fail-open）。
 */
import { describe, expect, it } from "vitest";
import baseShim, { TOOLS_ENV, callHost, parseToolNames } from "../src/pi-bridge-vscode/extension";
import { SHIM_TOOL_OWNER_KEY } from "./helpers";
import { decodeHostCall, encodeHostReply } from "../src/shared/host-call";

/** 收集注册的工具与事件处理器。 */
function makeApi(options: { active?: string[]; all?: string[]; omit?: string[]; foreign?: string[]; bare?: string[] } = {}) {
  type Registered = {
    name: string;
    execute: (...args: unknown[]) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
    promptSnippet?: string;
    promptGuidelines?: string[];
  };
  const tools = new Map<string, Registered>();
  const registerCalls: string[] = [];
  const inputs: Array<(event: { text: string; source?: string; streamingBehavior?: string }, ctx?: unknown) => unknown> = [];
  const guidelines: Array<(
    event: { systemPromptOptions?: { promptGuidelines?: string[]; selectedTools?: string[] } },
  ) => void> = [];
  const sessionStarts: Array<(event: { reason?: unknown }) => void> = [];
  let active = [...(options.active ?? [])];
  const setActiveCalls: string[][] = [];
  const api: Record<string, unknown> = {
    registerTool: (tool: unknown) => {
      const typed = tool as Registered;
      tools.set(typed.name, typed);
      registerCalls.push(typed.name);
    },
    on: (event: string, handler: unknown) => {
      if (event === "input") inputs.push(handler as never);
      if (event === "before_agent_start") guidelines.push(handler as never);
      if (event === "session_start") sessionStarts.push(handler as never);
      // 让测试的 shim() 包装器能在加载后触发 session_start（工具不在 load 阶段注册）。
      const registry = ((api as Record<symbol, unknown>)[SHIM_TOOL_OWNER_KEY] ??= [] as unknown[]) as unknown[];
      if (event === "session_start") registry.push(handler);
    },
    getAllTools: () =>
      (options.all ?? [...tools.keys()]).map((name) => ({
        name,
        // 本 shim 注册的工具带自己的产物路径；foreign=其它扩展提供；bare=旧版 pi 省略 sourceInfo。
        ...(options.bare?.includes(name)
          ? {}
          : {
              sourceInfo: {
                path: options.foreign?.includes(name)
                  ? "/extensions/other-provider.js"
                  : name.startsWith("vscode_")
                    ? "/ext/dist/pi-bridge-vscode.js"
                    : "/ext/pi/main.js",
              },
            }),
      })),
    getActiveTools: () => active,
    setActiveTools: (names: string[]) => {
      active = [...names];
      setActiveCalls.push([...names]);
    },
  };
  // 模拟旧版 pi：缺某个 API 时 shim 必须降级而不是崩。
  for (const key of options.omit ?? []) delete api[key];
  return {
    tools,
    inputs,
    guidelines,
    sessionStarts,
    registerCalls,
    setActiveCalls,
    active: () => active,
    api,
  };
}

/**
 * 加载 shim 并模拟一次 `session_start`。
 *
 * 工具现在只在会话开始时注册（pi ≥1.8 的 load 阶段同名工具冲突会直接杀掉 pi），
 * 所以测试也必须先"进入会话"再看工具表。
 */
function shim(api: unknown, env: NodeJS.ProcessEnv): void {
  baseShim(api as never, env);
  const handlers = ((api as Record<symbol, unknown>)[SHIM_TOOL_OWNER_KEY] ?? []) as Array<
    (event: { reason?: unknown }) => void
  >;
  for (const handler of handlers) handler({ reason: "new" });
}

describe("parseToolNames", () => {
  it("逗号分隔、去空白、丢空项", () => {
    expect(parseToolNames("diagnostics, editor,,")).toEqual(["diagnostics", "editor"]);
    expect(parseToolNames(undefined)).toEqual([]);
  });
});

describe("pi-bridge-vscode shim", () => {
  it("只注册环境变量里列出且已实现的工具", () => {
    const { api, tools } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics,editor,lsp" } as NodeJS.ProcessEnv);
    expect([...tools.keys()].sort()).toEqual(["vscode_diagnostics", "vscode_editor", "vscode_lsp"]);
  });

  it("constructor/__proto__ 不能借原型链注册成工具（T223）", () => {
    const { api, tools } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "constructor,__proto__,diagnostics" } as NodeJS.ProcessEnv);
    expect([...tools.keys()]).toEqual(["vscode_diagnostics"]);
  });

  it("开关全关（没有工具）时不注册任何东西", () => {
    const { api, tools } = makeApi();
    shim(api as never, {} as NodeJS.ProcessEnv);
    expect(tools.size).toBe(0);
  });

  it("注册时带 promptSnippet 与点名工具的 guideline（模型才知道有这个工具）", () => {
    const { api, tools } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics,editor" } as NodeJS.ProcessEnv);
    const diagnostics = tools.get("vscode_diagnostics");
    expect(diagnostics?.promptSnippet).toContain("diagnostics");
    expect(diagnostics?.promptGuidelines?.some((line) => line.startsWith("Use vscode_diagnostics"))).toBe(true);
    const editor = tools.get("vscode_editor");
    expect(editor?.promptGuidelines?.some((line) => line.startsWith("Use vscode_editor"))).toBe(true);
  });

  it("工具调用走宿主往返：标题是 pi-bridge:host:，结果原样回给模型", async () => {
    const { api, tools } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    let seen = "";
    const tool = tools.get("vscode_diagnostics");
    const result = await tool!.execute("tc-1", { limit: 3 }, undefined, undefined, {
      hasUI: true,
      ui: {
        input: async (title: string) => {
          seen = title;
          return encodeHostReply({ ok: true, data: { text: "12 errors" } });
        },
      },
    });
    expect(decodeHostCall(seen)).toMatchObject({ tool: "vscode_diagnostics", params: { limit: 3 } });
    expect(result.content[0]?.text).toBe("12 errors");
    expect(result.isError).toBeUndefined();
  });

  it("宿主返回错误时标 isError，模型能读到原因", async () => {
    const { api, tools } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const result = await tools.get("vscode_diagnostics")!.execute("tc-1", {}, undefined, undefined, {
      hasUI: true,
      ui: { input: async () => encodeHostReply({ ok: false, error: "lsp down" }) },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("lsp down");
  });

  it("没有 UI（print 模式）时直接拒绝，不发往返", async () => {
    const { api, tools } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const result = await tools.get("vscode_diagnostics")!.execute("tc-1", {}, undefined, undefined, { hasUI: false });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("no interactive UI");
  });

  it("idle 输入前注入摘要；steer/followUp、斜杠命令、扩展消息都不注入", async () => {
    const { api, inputs } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const handler = inputs[0]!;
    const ctx = {
      hasUI: true,
      ui: { input: async () => encodeHostReply({ ok: true, data: { text: "<vscode_context>ok</vscode_context>" } }) },
    };

    let summaryTitle = "";
    const ctx2 = {
      hasUI: true,
      ui: {
        input: async (title: string) => {
          summaryTitle = title;
          return encodeHostReply({ ok: true, data: { text: "<vscode_context>ok</vscode_context>" } });
        },
      },
    };
    const idle = (await handler({ text: "why does it fail", source: "rpc" }, ctx2)) as { action: string; text?: string };
    expect(idle.action).toBe("transform");
    expect(idle.text).toContain("<vscode_context>ok</vscode_context>");
    expect(idle.text).toContain("why does it fail");
    // 摘要用短预算：漏传就会被拖满工具预算。
    expect(decodeHostCall(summaryTitle)?.timeoutMs).toBe(1200);

    for (const event of [
      { text: "steer this", source: "rpc", streamingBehavior: "steer" },
      { text: "/pi-goal do it", source: "rpc" },
      { text: "from extension", source: "extension" },
      { text: "   ", source: "rpc" },
    ]) {
      const result = (await handler(event, ctx)) as { action: string };
      expect(result.action).toBe("continue");
    }
  });

  it("目标脚手架（[[pi-goal]]）不注入摘要：marker 必须在文本开头", async () => {
    const { api, inputs } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const handler = inputs[0]!;
    const ctx = {
      hasUI: true,
      ui: { input: async () => encodeHostReply({ ok: true, data: { text: "<vscode_context>x</vscode_context>" } }) },
    };
    const result = (await handler({ text: "[[pi-goal]]keep going", source: "rpc" }, ctx)) as { action: string };
    expect(result.action).toBe("continue");
  });

  it("摘要调用失败时 fail-open（原样放行，不阻塞发送）", async () => {
    const { api, inputs } = makeApi();
    shim(api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const handler = inputs[0]!;
    const ctx = {
      hasUI: true,
      ui: {
        input: async () => {
          throw new Error("host gone");
        },
      },
    };
    const result = (await handler({ text: "hello", source: "rpc" }, ctx)) as { action: string };
    expect(result.action).toBe("continue");
  });

  it("同名工具由别的扩展提供时让位：不注册、不写 guideline/selectedTools/激活集（T142）", () => {
    const harness = makeApi({
      active: ["read"],
      all: ["read", "vscode_diagnostics"],
      foreign: ["vscode_diagnostics"],
    });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    expect(harness.registerCalls).toEqual([]);
    const options: { promptGuidelines?: string[]; selectedTools?: string[] } = {
      promptGuidelines: [],
      selectedTools: ["read"],
    };
    harness.guidelines[0]?.({ systemPromptOptions: options });
    expect(options.selectedTools).not.toContain("vscode_diagnostics");
    expect(options.promptGuidelines?.some((line) => line.includes("vscode_diagnostics"))).toBe(false);
    expect(harness.setActiveCalls).toEqual([]);
    // 即使 getActiveTools 缺项也不会把别人的工具塞进激活集
    expect(harness.active()).toEqual(["read"]);
    // 第二轮 session_start 仍不会再注册
    harness.sessionStarts[0]?.({ reason: "resume" });
    expect(harness.registerCalls).toEqual([]);
  });

  it("旧版 pi 条目缺 sourceInfo.path：注册后会话恢复仍能重新注册（T142）", () => {
    const options: { active: string[]; all: string[]; bare: string[] } = {
      active: ["read"],
      all: ["read", "vscode_diagnostics"],
      bare: [],
    };
    const harness = makeApi(options);
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    expect(harness.registerCalls).toEqual(["vscode_diagnostics"]);
    // 模拟旧版 pi：再次会话开始时 getAllTools 的条目不再带 sourceInfo.path
    options.bare.push("vscode_diagnostics");
    harness.sessionStarts[0]?.({ reason: "resume" });
    expect(harness.registerCalls.filter((name) => name === "vscode_diagnostics")).toHaveLength(2);
  });

  it("会话恢复时重新注册工具并补回激活工具与 selectedTools", () => {
    const harness = makeApi({ active: ["read"], all: ["read", "vscode_diagnostics"] });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    expect(harness.registerCalls).toEqual(["vscode_diagnostics"]);

    harness.sessionStarts[0]?.({ reason: "resume" });
    // 恢复会话时重新注册同名工具，强制刷新 pi 的工具表。
    expect(harness.registerCalls.filter((name) => name === "vscode_diagnostics").length).toBe(2);
    expect(harness.active()).toEqual(["read", "vscode_diagnostics"]);

    const options: { promptGuidelines?: string[]; selectedTools?: string[] } = {
      promptGuidelines: [],
      selectedTools: ["read"],
    };
    harness.guidelines[0]?.({ systemPromptOptions: options });
    expect(options.selectedTools).toContain("vscode_diagnostics");
    expect(options.promptGuidelines?.some((line) => line.includes("vscode_diagnostics"))).toBe(true);
  });

  it("工具不在 pi 的工具表里时不写 guideline / selectedTools（避免引导幻觉调用）", () => {
    // 模拟 `--tools` 过滤：shim 注册了，但 pi 的工具表里没有。
    const harness = makeApi({ active: ["read"], all: ["read"] });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics,editor" } as NodeJS.ProcessEnv);
    const options: { promptGuidelines?: string[]; selectedTools?: string[] } = {
      promptGuidelines: [],
      selectedTools: ["read"],
    };
    harness.guidelines[0]?.({ systemPromptOptions: options });
    expect(options.selectedTools).toEqual(["read"]);
    expect(options.promptGuidelines).toEqual([]);
    // 也不能把激活集改成只有我们的工具（会挤掉 read/grep）。
    expect(harness.setActiveCalls).toEqual([]);
  });

  it("guideline 只点名实际激活的工具", () => {
    // 激活集非空（真实会话里还有 read/grep），但工具表里只有 diagnostics。
    const harness = makeApi({ active: ["read"], all: ["read", "vscode_diagnostics"] });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics,editor" } as NodeJS.ProcessEnv);
    const options: { promptGuidelines?: string[]; selectedTools?: string[] } = { promptGuidelines: [] };
    harness.guidelines[0]?.({ systemPromptOptions: options });
    const rule = options.promptGuidelines?.[0] ?? "";
    expect(rule).toContain("vscode_diagnostics");
    expect(rule).not.toContain("vscode_editor");
  });

  it("激活集为空时不改激活集：不能把 read/grep 挤成只剩 shim 工具", () => {
    // 真实宿主里 `getActiveTools()` 返回 [] 意味着一轮还没装载好；此时 setActiveTools
    // 只塞我们的名字会把整份工具集换掉，且后续轮次不会自愈。
    const harness = makeApi({ active: [], all: ["vscode_diagnostics"] });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const options: { promptGuidelines?: string[]; selectedTools?: string[] } = {
      promptGuidelines: [],
      selectedTools: [],
    };
    harness.guidelines[0]?.({ systemPromptOptions: options });
    expect(harness.setActiveCalls).toEqual([]);
    expect(options.selectedTools).toEqual([]);
    expect(options.promptGuidelines).toEqual([]);
  });

  it("补激活是追加而不是替换（read 必须还在）", () => {
    // 这条用例专防回归：把 setActiveTools 写成 `missing` 而非 `[...active, ...missing]` 时必须变红。
    const harness = makeApi({ active: ["read", "grep"], all: ["read", "grep", "vscode_diagnostics"] });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    harness.guidelines[0]?.({ systemPromptOptions: { selectedTools: [] } });
    expect(harness.setActiveCalls).toEqual([["read", "grep", "vscode_diagnostics"]]);
    expect(harness.active()).toEqual(["read", "grep", "vscode_diagnostics"]);
  });

  it("旧版 pi 缺 API：确认了才声明（guideline / selectedTools 分开降级）", () => {
    // 缺 getAllTools / getActiveTools：无法确认激活，但工具是 load 阶段注册的，仍写 selectedTools。
    // 缺 setActiveTools：补不了激活，就不能声明（否则模型看到一个不可调用的名字）。
    const cases: Array<{ omit: string[]; selected: string[] }> = [
      { omit: ["getAllTools"], selected: ["read", "vscode_diagnostics"] },
      { omit: ["getActiveTools"], selected: ["read", "vscode_diagnostics"] },
      { omit: ["setActiveTools"], selected: ["read"] },
    ];
    for (const item of cases) {
      const harness = makeApi({ active: ["read"], all: ["read", "vscode_diagnostics"], omit: item.omit });
      shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
      const options: { promptGuidelines?: string[]; selectedTools?: string[] } = {
        promptGuidelines: [],
        selectedTools: ["read"],
      };
      harness.guidelines[0]?.({ systemPromptOptions: options });
      // 未确认激活：不写点名工具的 guideline（否则又回到“教模型调用不可调用工具”）。
      expect(options.promptGuidelines, item.omit.join()).toEqual([]);
      expect(harness.setActiveCalls, item.omit.join()).toEqual([]);
      expect(options.selectedTools, item.omit.join()).toEqual(item.selected);
    }
  });

  it("pi 根本没有 registerTool：什么都不声明（不写 selectedTools / guideline）", () => {
    const harness = makeApi({ omit: ["registerTool"] });
    shim(harness.api as never, { [TOOLS_ENV]: "diagnostics" } as NodeJS.ProcessEnv);
    const options: { promptGuidelines?: string[]; selectedTools?: string[] } = {
      promptGuidelines: [],
      selectedTools: ["read"],
    };
    harness.guidelines[0]?.({ systemPromptOptions: options });
    expect(options.selectedTools).toEqual(["read"]);
    expect(options.promptGuidelines).toEqual([]);
    expect(harness.setActiveCalls).toEqual([]);
  });

  it("callHost 对取消（undefined）与坏载荷都给出可读结果", async () => {
    expect((await callHost({ input: async () => undefined }, "x", {})).isError).toBe(true);
    expect((await callHost({ input: async () => "{" }, "x", {})).text).toContain("malformed JSON");
  });
});
