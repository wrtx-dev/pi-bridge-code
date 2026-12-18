import { describe, expect, it } from "vitest";
import askExtension from "../src/pi-bridge-ask/extension";

describe("pi-bridge-ask 扩展", () => {
  it("注册 ask_questions、注入 guideline，并把表单答案作为工具结果返回", async () => {
    let tool: Parameters<NonNullable<Parameters<typeof askExtension>[0]["registerTool"]>>[0] | undefined;
    let guideline: string[] = [];
    const handlers: Array<(event: { systemPromptOptions?: { promptGuidelines?: string[] } }) => void> = [];
    const sessionStarts: Array<() => void> = [];
    const api = {
      registerTool: (value: NonNullable<typeof tool>) => {
        tool = value;
      },
      on: (event: string, value: unknown) => {
        if (event === "session_start") sessionStarts.push(value as () => void);
        else handlers.push(value as (typeof handlers)[number]);
      },
    };
    askExtension(api as unknown as Parameters<typeof askExtension>[0]);
    // 工具不在 load 阶段注册（pi ≥1.8 同名冲突致命）：先进入会话。
    expect(tool).toBeUndefined();
    sessionStarts[0]?.();
    const runHandler = handlers[0];
    runHandler?.({ systemPromptOptions: { promptGuidelines: (guideline = []) } });
    const firstLength = guideline.length;
    runHandler?.({ systemPromptOptions: { promptGuidelines: guideline } });
    expect(guideline.length).toBe(firstLength);
    expect(tool?.name).toBe("ask_questions");
    expect(guideline.some((line) => line.includes("inspect or change file contents"))).toBe(true);
    expect(guideline.some((line) => line.includes("ask_questions"))).toBe(true);

    let asked = "";
    const result = await tool!.execute(
      "tc-1",
      { questions: [{ id: "a", question: "选一个", options: [{ label: "A" }] }] },
      undefined,
      undefined,
      {
        hasUI: true,
        ui: {
          input: async (title: string) => {
            asked = title;
            return JSON.stringify({ a: "A" });
          },
        },
      },
    );
    expect(asked.startsWith("pi-bridge:ask:")).toBe(true);
    expect(result.content[0]?.text).toContain('"a":"A"');
  });

  it("同名工具由别的扩展提供时让位（T142）", () => {
    const registerCalls: string[] = [];
    const sessionStarts: Array<() => void> = [];
    const api = {
      registerTool: (value: { name: string }) => registerCalls.push(value.name),
      getAllTools: () => [
        { name: "ask_questions", sourceInfo: { path: "/extensions/other-provider.js" } },
      ],
      on: (event: string, value: unknown) => {
        if (event === "session_start") sessionStarts.push(value as () => void);
      },
    };
    askExtension(api as unknown as Parameters<typeof askExtension>[0]);
    sessionStarts[0]?.();
    // 第二轮：外来扩展带路径接管同名，即使早已注册过也不能再注册
    sessionStarts[0]?.();
    expect(registerCalls).toEqual([]);
  });

  it("已注册过自己后，外来扩展带路径接管同名时不再注册（T142）", () => {
    const registerCalls: string[] = [];
    const sessionStarts: Array<() => void> = [];
    let allTools: Array<{ name: string; sourceInfo?: { path?: string } }> = [];
    const api = {
      registerTool: (value: { name: string }) => registerCalls.push(value.name),
      getAllTools: () => allTools,
      on: (event: string, value: unknown) => {
        if (event === "session_start") sessionStarts.push(value as () => void);
      },
    };
    askExtension(api as unknown as Parameters<typeof askExtension>[0]);
    sessionStarts[0]?.();
    expect(registerCalls).toEqual(["ask_questions"]);
    // 第二轮：自己的条目消失、换成别的扩展提供的同名工具
    allTools = [{ name: "ask_questions", sourceInfo: { path: "/extensions/other-provider.js" } }];
    sessionStarts[0]?.();
    expect(registerCalls).toEqual(["ask_questions"]);
  });

  it("让位给外部 ask_questions 时仍注入文件工具纪律（T230）", () => {
    const handlers: Array<(event: { systemPromptOptions?: { promptGuidelines?: string[] } }) => void> = [];
    const sessionStarts: Array<() => void> = [];
    const api = {
      registerTool: () => undefined,
      getAllTools: () => [
        { name: "ask_questions", sourceInfo: { path: "/extensions/other-provider.js" } },
      ],
      on: (event: string, value: unknown) => {
        if (event === "session_start") sessionStarts.push(value as () => void);
        else handlers.push(value as (typeof handlers)[number]);
      },
    };
    askExtension(api as unknown as Parameters<typeof askExtension>[0]);
    sessionStarts[0]?.();
    const guidelines: string[] = [];
    handlers[0]?.({ systemPromptOptions: { promptGuidelines: guidelines } });
    expect(guidelines.some((line) => line.includes("inspect or change file contents"))).toBe(true);
    expect(guidelines.some((line) => line.includes("ask_questions"))).toBe(false);
  });
});
