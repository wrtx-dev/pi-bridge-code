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
});
