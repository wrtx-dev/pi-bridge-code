/**
 * 编辑器快捷入口的载荷构造（D25）：只测纯函数。
 *
 * 真实编辑器上下文由宿主重建（`src/extension/editor-actions.ts`），这里保证格式稳定：
 * 围栏能容纳内含 ``` 的片段、诊断带行号与级别、Add 与 Fix 的意图区分清楚。
 */
import { describe, expect, it } from "vitest";
import {
  buildAddPayload,
  buildFixPrompt,
  codeBlock,
  fenceFor,
  formatProblems,
  MAX_PROBLEMS,
  selectionEndLine,
  trimSelectionText,
  type EditorContext,
} from "../src/extension/core/editor-actions";

function context(overrides: Partial<EditorContext> = {}): EditorContext {
  return {
    path: "src/auth.ts",
    language: "typescript",
    code: "const a = 1;",
    startLine: 12,
    endLine: 12,
    diagnostics: [],
    ...overrides,
  };
}

describe("围栏与诊断格式", () => {
  it("围栏长度比片段里最长的反引号串多 1（至少 3）", () => {
    expect(fenceFor("no backticks")).toBe("```");
    expect(fenceFor("has ``` inside")).toBe("````");
    expect(fenceFor("has `````` inside")).toBe("```````");
  });

  it("代码块带语言标签，内含 ``` 也不破坏格式", () => {
    const block = codeBlock({ code: "```js\nconst a = 1;\n```", language: "markdown" });
    expect(block.startsWith("````markdown")).toBe(true);
    expect(block.endsWith("````")).toBe(true);
  });

  it("诊断格式：行:列 + 级别 + 来源；超过上限截断", () => {
    expect(
      formatProblems([{ line: 12, column: 3, severity: "error", message: "unused var", source: "ts" }]),
    ).toBe("- L12:3 error: unused var (ts)");

    const many = Array.from({ length: MAX_PROBLEMS + 2 }, (_, index) => ({
      line: index + 1,
      column: 1,
      severity: "warning" as const,
      message: `w${index}`,
    }));
    const text = formatProblems(many);
    expect(text.split("\n")).toHaveLength(MAX_PROBLEMS + 1);
    // 默认（en）用英文尾注；Add/Fix 在 zh-CN 下走中文。
    expect(text).toContain("and 2 more");
    expect(formatProblems(many, "zh-CN")).toContain("还有 2 条");
    // 透传：Add/Fix 的载荷要跟着调用方语言走（zh-CN 进输入框时不能说英文）。
    const withProblems = context({ diagnostics: many });
    expect(buildAddPayload(withProblems, "zh-CN")).toContain("还有 2 条");
    expect(buildFixPrompt(withProblems, "zh-CN")).toContain("还有 2 条");
    expect(buildFixPrompt(withProblems, "en")).toContain("and 2 more");
  });
});

describe("选区行号与文本的边界", () => {
  it("选中整行时结束行不多算，且去掉尾随换行", () => {
    expect(selectionEndLine(1, 3, 0)).toBe(3);
    expect(trimSelectionText("b\nc\n", 1, 3, 0)).toBe("b\nc");
  });

  it("CRLF 也只去一个换行（Windows 文档）", () => {
    expect(selectionEndLine(1, 3, 0)).toBe(3);
    expect(trimSelectionText("b\r\nc\r\n", 1, 3, 0)).toBe("b\r\nc");
  });

  it("结束列不为 0 时不 trim（单行或部分选中）", () => {
    expect(selectionEndLine(1, 3, 1)).toBe(4);
    expect(trimSelectionText("b\r\nc", 1, 2, 1)).toBe("b\r\nc");
    expect(trimSelectionText("", 0, 0, 0)).toBe("");
  });
});

describe("Add / Fix 的载荷", () => {
  it("Add：路径 + 代码 + 诊断，不包含发送意图", () => {
    const payload = buildAddPayload(
      context({ diagnostics: [{ line: 12, column: 3, severity: "error", message: "boom" }] }),
    );
    expect(payload.startsWith("@src/auth.ts")).toBe(true);
    expect(payload).toContain("```typescript\nconst a = 1;\n```");
    expect(payload).toContain("Problems:\n- L12:3 error: boom");
    expect(payload).not.toMatch(/^Fix the following/m);
  });

  it("非工作区路径不加 @（`@[untitled] X` 会让 pi 白跑一轮找文件）", () => {
    for (const path of ["[untitled] Untitled-1", "[external] other.ts"]) {
      const add = buildAddPayload(context({ path }));
      expect(add.startsWith(path)).toBe(true);
      expect(add).not.toContain("@");
      const fix = buildFixPrompt(context({ path }));
      expect(fix).toContain(`in ${path} (L12):`);
    }
  });

  it("Fix：明确意图 + 行号 + 问题列表", () => {
    const prompt = buildFixPrompt(
      context({
        startLine: 12,
        endLine: 14,
        diagnostics: [{ line: 13, column: 5, severity: "error", message: "exp may be undefined" }],
      }),
    );
    expect(prompt.startsWith("Fix the following problem in @src/auth.ts (L12-14):")).toBe(true);
    expect(prompt).toContain("- L13:5 error: exp may be undefined");
  });

  it("没有诊断时不带 Problems 段", () => {
    expect(buildAddPayload(context())).not.toContain("Problems:");
    expect(buildFixPrompt(context())).not.toContain("Problems:");
  });
});
