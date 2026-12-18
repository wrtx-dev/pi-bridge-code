/**
 * Copilot 集成的纯逻辑：诊断筛选/排序/格式化、选区报告、参与者 prompt 重组、文本裁剪。
 *
 * 这些函数决定了"模型到底看到什么"，所以用断言把口径钉住：
 * 排序、上限、零条时的说法、围栏与路径格式。
 */
import { describe, expect, it } from "vitest";
import {
  buildParticipantPrompt,
  clampProblemLimit,
  clipForModel,
  formatProblemReport,
  formatSelectionReport,
  formatSubagentReport,
  parseProblemSeverity,
  selectProblems,
  type ProblemEntry,
} from "../src/extension/core/copilot";
import type { EditorContext } from "../src/extension/core/editor-actions";

/** 造一条问题；默认是 error。 */
function problem(overrides: Partial<ProblemEntry> = {}): ProblemEntry {
  return {
    path: "src/a.ts",
    line: 1,
    column: 1,
    severity: "error",
    message: "boom",
    source: "tsc",
    ...overrides,
  };
}

describe("selectProblems", () => {
  it("按严重级、路径、行号排序（错误优先）", () => {
    const entries = [
      problem({ path: "src/z.ts", severity: "warning", line: 2 }),
      problem({ path: "src/b.ts", line: 9 }),
      problem({ path: "src/a.ts", line: 3, severity: "hint" }),
    ];
    const selection = selectProblems(entries);
    expect(selection.shown.map((item) => `${item.path}:${item.line}`)).toEqual([
      "src/b.ts:9",
      "src/z.ts:2",
      "src/a.ts:3",
    ]);
  });

  it("severity 与 path 过滤只影响 shown/matched，计数仍是全量", () => {
    const entries = [
      problem({ path: "src/core/a.ts", severity: "error" }),
      problem({ path: "src/core/b.ts", severity: "warning" }),
      problem({ path: "test/c.ts", severity: "error" }),
    ];
    const selection = selectProblems(entries, { severity: "error", path: "src/core" });
    expect(selection.shown).toHaveLength(1);
    expect(selection.matched).toBe(1);
    expect(selection.total).toBe(3);
    expect(selection.counts).toEqual({ error: 2, warning: 1, info: 0, hint: 0 });
  });

  it("limit 截断并给出 truncated", () => {
    const entries = Array.from({ length: 8 }, (_, index) => problem({ line: index + 1 }));
    const selection = selectProblems(entries, { limit: 3 });
    expect(selection.shown).toHaveLength(3);
    expect(selection.matched).toBe(8);
    expect(selection.truncated).toBe(true);
  });

  it("limit 归一化：非法回退默认，越界截到上下限", () => {
    expect(clampProblemLimit(undefined)).toBe(50);
    expect(clampProblemLimit(Number.NaN)).toBe(50);
    expect(clampProblemLimit(0)).toBe(1);
    expect(clampProblemLimit(10_000)).toBe(200);
  });

  it("严重级别名收下常见写法", () => {
    expect(parseProblemSeverity("Errors")).toBe("error");
    expect(parseProblemSeverity("warn")).toBe("warning");
    expect(parseProblemSeverity(" INFORMATION ")).toBe("info");
    expect(parseProblemSeverity("whatever")).toBe("all");
    expect(parseProblemSeverity(undefined)).toBe("all");
  });
});

describe("formatProblemReport", () => {
  it("零条时明确说「LSP 可能未就绪」，而不是断言代码正确", () => {
    const text = formatProblemReport(selectProblems([]));
    expect(text).toContain("may still be starting");
    expect(text).not.toContain("no problems");
  });

  it("有过滤但零匹配时说清总数与过滤条件", () => {
    const selection = selectProblems([problem({ path: "src/a.ts", severity: "warning" })], {
      severity: "error",
    });
    const text = formatProblemReport(selection, { severity: "error" });
    expect(text).toContain("none match severity=error");
    expect(text).toContain("0 errors, 1 warnings");
  });

  it("返回可读行与截断提示", () => {
    const entries = Array.from({ length: 4 }, (_, index) => problem({ line: index + 1 }));
    const query = { limit: 2 };
    const text = formatProblemReport(selectProblems(entries, query), query);
    expect(text).toContain("src/a.ts:1:1 error: boom (tsc)");
    expect(text).toContain("2 more not shown");
  });

  it("200 条长消息也不会超过模型文本预算", () => {
    const entries = Array.from({ length: 200 }, (_, index) =>
      problem({ line: index + 1, message: "m".repeat(500) }),
    );
    const query = { limit: 200 };
    const text = formatProblemReport(selectProblems(entries, query), query);
    // 表头/尾注是常量开销，正文必须被裁到预算内。
    expect(text.length).toBeLessThan(32_000 + 2_000);
    // 字符截断时要报真正的条数（kept），且 tail 与它互补。
    expect(text).toMatch(/Showing [1-9]\d* of 200 matches/);
    const kept = Number(/Showing (\d+)/.exec(text)?.[1]);
    expect(kept).toBeGreaterThan(0);
    expect(text).toContain(`… ${200 - kept} more not shown`);
    // 字符裁剪时不能建议 raise limit（抬 limit 只会更早裁剪）。
    expect(text).not.toContain("raise limit");
  });
});

describe("formatSelectionReport", () => {
  const context: EditorContext = {
    path: "src/a.ts",
    language: "typescript",
    code: "const a = 1;",
    startLine: 3,
    endLine: 3,
    diagnostics: [{ line: 3, column: 7, severity: "error", message: "boom", source: "tsc" }],
  };

  it("没有编辑器时给出可操作提示", () => {
    expect(formatSelectionReport(null)).toContain("No file editor is focused");
  });

  it("带上路径、行号、围栏代码与范围内问题", () => {
    const text = formatSelectionReport(context);
    expect(text).toContain("src/a.ts (L3)");
    expect(text).toContain("```typescript\nconst a = 1;\n```");
    expect(text).toContain("Problems in range:");
    expect(text).toContain("L3:7 error: boom");
  });

  it("多行选区显示闭区间行号", () => {
    const text = formatSelectionReport({ ...context, startLine: 3, endLine: 5, diagnostics: [] });
    expect(text).toContain("src/a.ts (L3-5)");
    expect(text).not.toContain("Problems in range");
  });

  it("超长选区被截断，且标记在围栏外", () => {
    const text = formatSelectionReport({ ...context, code: "x".repeat(20_050) });
    expect(text).toContain("50 chars omitted");
    expect(text).not.toContain("x".repeat(20_050));
    // 标记不能落在代码块里（否则模型会当成源码）。
    const fenceEnd = text.lastIndexOf("```");
    expect(text.indexOf("50 chars omitted")).toBeGreaterThan(fenceEnd);
  });

  it("超过 10 条范围内诊断时带「还有 N 条」（不再静默截到 10）", () => {
    const diagnostics = Array.from({ length: 12 }, (_, index) => ({
      line: index + 1,
      column: 1,
      severity: "error" as const,
      message: `e${index + 1}`,
      source: "tsc",
    }));
    const text = formatSelectionReport({ ...context, diagnostics });
    expect(text).toContain("and 2 more");
  });

  it("单条诊断消息过长时截断", () => {
    const text = formatSelectionReport({
      ...context,
      diagnostics: [{ line: 1, column: 1, severity: "error", message: "y".repeat(800), source: "tsc" }],
    });
    expect(text).toContain("…");
    expect(text).not.toContain("y".repeat(800));
  });
});

describe("buildParticipantPrompt", () => {
  it("只有正文时原样保留", () => {
    expect(buildParticipantPrompt("  explain the retry button  ")).toBe("explain the retry button");
  });

  it("文件引用转 @路径并去重", () => {
    const text = buildParticipantPrompt("look", [
      { kind: "file", path: "src/a.ts" },
      { kind: "file", path: "src/a.ts" },
      { kind: "file", path: "src/b.ts" },
    ]);
    expect(text).toBe("look\n\n@src/a.ts\n\n@src/b.ts");
  });

  it("[external]/[untitled] 标记路径不加 @（T237）", () => {
    const text = buildParticipantPrompt("look", [
      { kind: "file", path: "[external] c.ts" },
      { kind: "file", path: "[untitled] d.ts" },
    ]);
    expect(text).toContain("[external] c.ts");
    expect(text).toContain("[untitled] d.ts");
    expect(text).not.toContain("@[external]");
    expect(text).not.toContain("@[untitled]");
  });

  it("选区引用转带 path/lines 的围栏块", () => {
    const text = buildParticipantPrompt("why", [
      { kind: "selection", path: "src/a.ts", language: "typescript", startLine: 4, endLine: 6, code: "a\nb" },
    ]);
    expect(text).toContain("```typescript path=src/a.ts lines=4-6\na\nb\n```");
  });

  it("围栏比内容里的反引号更长，避免提前闭合", () => {
    const text = buildParticipantPrompt("x", [
      { kind: "selection", path: "a.md", language: "markdown", startLine: 1, endLine: 1, code: "````inner````" },
    ]);
    expect(text).toContain("`````markdown path=a.md lines=1");
  });

  it("超长选区截断并标注", () => {
    const code = "x".repeat(20_005);
    const text = buildParticipantPrompt("x", [
      { kind: "selection", path: "a.ts", language: "typescript", startLine: 1, endLine: 1, code },
    ]);
    expect(text).toContain("truncated, 5 chars omitted");
  });

  it("空引用不影响结果", () => {
    expect(buildParticipantPrompt("hi", [])).toBe("hi");
    expect(buildParticipantPrompt("", [])).toBe("");
  });

  it("多段选区的总量也有预算：超出的只留 @路径", () => {
    const code = "x".repeat(19_000);
    const refs = [1, 2, 3].map((index) => ({
      kind: "selection" as const,
      path: `src/s${index}.ts`,
      language: "typescript",
      startLine: 1,
      endLine: 10,
      code,
    }));
    const text = buildParticipantPrompt("look", refs);
    expect(text).toContain("path=src/s1.ts");
    expect(text).toContain("selection lines=1-10 omitted: prompt budget reached");
    expect(text.length).toBeLessThan(32_000 + 20_000);
  });
});

describe("文本裁剪", () => {
  it("clipForModel 未超限时原样返回", () => {
    expect(clipForModel("short", 10)).toEqual({ text: "short", truncated: false });
  });

  it("clipForModel 超限时标注省略字符数", () => {
    const result = clipForModel("0123456789", 4);
    expect(result.truncated).toBe(true);
    expect(result.text).toContain("6 chars omitted");
  });

  it("子代理成功时给报告，失败时给原因并可带部分输出", () => {
    expect(formatSubagentReport({ status: "ok", output: "found it" }, 100).text).toBe("found it");
    const failed = formatSubagentReport({ status: "timeout", output: "partial", error: "timed out" }, 100);
    expect(failed.text).toContain("did not finish (timed out)");
    expect(failed.text).toContain("Partial output:\npartial");
  });

  it("子代理成功但没有正文时不说自己失败，而是说没有报告", () => {
    const empty = formatSubagentReport({ status: "ok", output: "   " }, 100);
    expect(empty.text).toContain("produced no report");
    expect(empty.text).not.toContain("did not finish");
  });

  it("子代理只回 RPC 协议记录时不当作报告", () => {
    const dump = [
      '{"type":"agent_start"}',
      '{"type":"message_start","message":{"role":"assistant"}}',
      '{"type":"agent_settled"}',
    ].join("\n");
    expect(formatSubagentReport({ status: "ok", output: dump }, 100).text).toContain("protocol records");
  });

  it("首行不是协议记录时仍按正文处理（例如 JSON 形式的答案）", () => {
    const answer = '{"files":["src/a.ts"]}\n\nThat is where the retry lives.';
    expect(formatSubagentReport({ status: "ok", output: answer }, 200).text).toContain("where the retry lives");
  });

  it("JSONL 形式的正常报告（type 不是协议事件）不被误判", () => {
    const findings = [
      '{"type":"finding","file":"src/a.ts"}',
      '{"type":"finding","file":"src/b.ts"}',
      '{"type":"finding","file":"src/c.ts"}',
    ].join("\n");
    expect(formatSubagentReport({ status: "ok", output: findings }, 500).text).toContain("src/b.ts");
  });

  it("失败时若 partial 是协议回放，不把 JSONL 当部分输出", () => {
    const dump = '{"type":"message_start"}\n{"type":"message_end"}';
    const result = formatSubagentReport({ status: "timeout", output: dump, error: "timed out" }, 500);
    expect(result.text).toContain("did not finish (timed out)");
    expect(result.text).not.toContain("Partial output");
  });
});
