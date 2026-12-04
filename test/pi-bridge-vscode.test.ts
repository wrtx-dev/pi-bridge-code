/**
 * VS Code 能力 shim（`-e dist/pi-bridge-vscode.js`）。
 *
 * 只测 shim 自己的契约：按环境变量决定注册哪些工具、调用往返的标题形态、
 * 摘要注入的触发条件（idle 才注入、失败 fail-open）。
 */
import { describe, expect, it } from "vitest";
import shim, { TOOLS_ENV, callHost, parseToolNames } from "../src/pi-bridge-vscode/extension";
import { decodeHostCall, encodeHostReply } from "../src/shared/host-call";

/** 收集注册的工具与事件处理器。 */
function makeApi() {
  type Registered = {
    name: string;
    execute: (...args: unknown[]) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
    promptSnippet?: string;
    promptGuidelines?: string[];
  };
  const tools = new Map<string, Registered>();
  const inputs: Array<(event: { text: string; source?: string; streamingBehavior?: string }, ctx?: unknown) => unknown> = [];
  const guidelines: Array<(event: { systemPromptOptions?: { promptGuidelines?: string[] } }) => void> = [];
  return {
    tools,
    inputs,
    guidelines,
    api: {
      registerTool: (tool: unknown) => {
        const typed = tool as Registered;
        tools.set(typed.name, typed);
      },
      on: (event: string, handler: unknown) => {
        if (event === "input") inputs.push(handler as never);
        if (event === "before_agent_start") guidelines.push(handler as never);
      },
    },
  };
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
    expect([...tools.keys()].sort()).toEqual(["vscode_diagnostics", "vscode_editor"]);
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

  it("callHost 对取消（undefined）与坏载荷都给出可读结果", async () => {
    expect((await callHost({ input: async () => undefined }, "x", {})).isError).toBe(true);
    expect((await callHost({ input: async () => "{" }, "x", {})).text).toContain("malformed JSON");
  });
});
