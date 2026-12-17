/**
 * Copilot 只读工具（`lm.registerTool` 的三个入口）。
 *
 * 用 `vscode` 桩覆盖真机里只能靠 Copilot 手动触发的那条链路：
 * 注册名、选区结果、诊断报告、子代理门禁与文本上限。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vscode from "./stubs/vscode";
import {
  PROBLEMS_TOOL,
  READ_SELECTION_TOOL,
  SUBAGENT_TOOL,
  normalizeProblemQuery,
  registerCopilotTools,
  type CopilotToolDeps,
} from "../src/extension/copilot/tools";

/** 造一个假的 TextDocument/TextEditor（与 editor-actions 用例同款）。 */
function editorWith(lines: string[], selection?: { start: [number, number]; end: [number, number] }) {
  const text = lines.join("\n");
  const document = {
    uri: vscode.Uri.file(`${process.cwd()}/src/a.ts`),
    languageId: "typescript",
    lineAt: (line: number) => ({ text: lines[line] ?? "" }),
    getText: (range?: { start: { line: number; character: number }; end: { line: number; character: number } }) => {
      if (!range) return text;
      const from = lines.slice(0, range.start.line).reduce((sum, line) => sum + line.length + 1, 0) + range.start.character;
      const to = lines.slice(0, range.end.line).reduce((sum, line) => sum + line.length + 1, 0) + range.end.character;
      return text.slice(from, to);
    },
  };
  const sel = selection ?? { start: [0, 0], end: [0, 0] };
  const [sLine, sChar] = sel.start;
  const [eLine, eChar] = sel.end;
  const range = new vscode.Range(sLine, sChar, eLine, eChar);
  return {
    document,
    selection: Object.assign(range, { isEmpty: sLine === eLine && sChar === eChar, active: { line: eLine, character: eChar } }),
  };
}

/** 一条诊断（行号/列号 0-based，与 VS Code 一致）。 */
function diagnostic(line: number, message: string, severity = 0) {
  return { range: new vscode.Range(line, 2, line, 8), severity, message, source: "tsc" };
}

/** 工具依赖：默认子代理开启并返回固定报告。 */
function deps(overrides: Partial<CopilotToolDeps> = {}): CopilotToolDeps {
  return {
    log: () => undefined,
    isSubagentEnabled: () => true,
    runSubagent: vi.fn(async () => ({ status: "ok", output: "report" })),
    ...overrides,
  };
}

/** 取工具返回的文本（结果只包一段 text part）。 */
function textOf(result: unknown): string {
  const parts = (result as { content: Array<{ value: string }> }).content;
  return parts.map((part) => part.value).join("");
}

afterEach(() => {
  vscode.__stub.activeTextEditor = undefined;
  vscode.__stub.diagnostics = [];
  vscode.__stub.allDiagnostics = [];
  vscode.__stub.languageModelTools.clear();
});

describe("registerCopilotTools", () => {
  it("按贡献点里声明的名字注册三个工具", () => {
    const disposable = registerCopilotTools(deps());
    expect([...vscode.__stub.languageModelTools.keys()].sort()).toEqual(
      [PROBLEMS_TOOL, READ_SELECTION_TOOL, SUBAGENT_TOOL].sort(),
    );
    for (const item of disposable) item.dispose();
  });

  it("没有编辑器时返回可操作提示，而不是抛错", async () => {
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(READ_SELECTION_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    expect(textOf(await tool.invoke({ input: {} }, {}))).toContain("No file editor is focused");
  });

  it("有选区时返回路径、行号与代码", async () => {
    vscode.__stub.activeTextEditor = editorWith(["a", "b", "c"], { start: [1, 0], end: [2, 1] });
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(READ_SELECTION_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const text = textOf(await tool.invoke({ input: {} }, {}));
    expect(text).toContain("src/a.ts (L2-3)");
    expect(text).toContain("b\nc");
  });

  it("焦点在 Output/webview 时不当成选区（与 vscode_editor 同一份口径）", async () => {
    const outputDoc = editorWith(["[extension] log line"]);
    (outputDoc.document.uri as unknown as { scheme: string }).scheme = "output";
    vscode.__stub.activeTextEditor = outputDoc;
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(READ_SELECTION_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const text = textOf(await tool.invoke({ input: {} }, {}));
    expect(text).toContain("No file editor is focused");
    expect(text).not.toContain("log line");
  });
});

describe("problems 工具", () => {
  it("汇总工作区诊断，带严重级计数与行", async () => {
    vscode.__stub.allDiagnostics = [
      [vscode.Uri.file(`${process.cwd()}/src/a.ts`), [diagnostic(0, "boom"), diagnostic(4, "careful", 1)]],
    ];
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(PROBLEMS_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const text = textOf(await tool.invoke({ input: {} }, {}));
    expect(text).toContain("1 errors, 1 warnings");
    expect(text).toContain("src/a.ts:1:3 error: boom (tsc)");
    expect(text).toContain("src/a.ts:5:3 warning: careful (tsc)");
  });

  it("severity/path/limit 生效", async () => {
    vscode.__stub.allDiagnostics = [
      [
        vscode.Uri.file(`${process.cwd()}/src/core/a.ts`),
        [diagnostic(0, "boom"), diagnostic(1, "boom2"), diagnostic(2, "warn", 1)],
      ],
    ];
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(PROBLEMS_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const text = textOf(await tool.invoke({ input: { severity: "error", path: "core", limit: 1 } }, {}));
    expect(text).toContain("2 match severity=error and path contains");
    expect(text).toContain("1 more not shown");
  });

  it("没打开文件夹的窗口：明说没有收集范围，而不是声称工作区无诊断", async () => {
    const folders = vscode.workspace.workspaceFolders;
    (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [];
    try {
      // 无 folder 时只收 file scheme 的诊断（getWorkspaceFolder 全为 undefined）。
      vscode.__stub.allDiagnostics = [[vscode.Uri.file("/tmp/scratch/a.ts"), [diagnostic(0, "kept")]]];
      registerCopilotTools(deps());
      const tool = vscode.__stub.languageModelTools.get(PROBLEMS_TOOL) as {
        invoke(options: unknown, token: unknown): Promise<unknown>;
      };
      expect(textOf(await tool.invoke({ input: {} }, {}))).toContain("kept");

      vscode.__stub.allDiagnostics = [];
      expect(textOf(await tool.invoke({ input: {} }, {}))).toContain("No workspace folder is open");
    } finally {
      (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = folders;
    }
  });

  it("零条时说明语言服务器可能未就绪", async () => {
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(PROBLEMS_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    expect(textOf(await tool.invoke({ input: {} }, {}))).toContain("may still be starting");
  });

  it("只收工作区内的诊断（虚拟文档与工作区外文件不参与，远端 URI 参与）", async () => {
    const inWorkspace = vscode.Uri.file(`${process.cwd()}/src/a.ts`);
    // 远端窗口的文件是 vscode-remote：不能因为它不是 file 就被丢掉（D9）。
    const remote = Object.assign(vscode.Uri.file(`${process.cwd()}/src/remote.ts`), { scheme: "vscode-remote" });
    // git diff / output 面板这类虚拟文档没有工作区归属。
    const virtual = Object.assign(vscode.Uri.file(`${process.cwd()}/src/b.ts`), { scheme: "git" });
    const outside = vscode.Uri.file("/elsewhere/c.ts");
    vscode.__stub.allDiagnostics = [
      [inWorkspace, [diagnostic(0, "keep")]],
      [remote, [diagnostic(0, "keep-remote")]],
      [virtual, [diagnostic(0, "drop-virtual")]],
      [outside, [diagnostic(0, "drop-outside")]],
    ];
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(PROBLEMS_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const text = textOf(await tool.invoke({ input: {} }, {}));
    expect(text).toContain("keep");
    expect(text).toContain("keep-remote");
    expect(text).not.toContain("drop-virtual");
    expect(text).not.toContain("drop-outside");
    expect(text).toContain("2 errors");
  });
});

describe("normalizeProblemQuery", () => {
  it("收下字符串 limit，空串/空白串回退默认而不是钳成 1", () => {
    expect(normalizeProblemQuery({ limit: "3" }).limit).toBe(3);
    expect(normalizeProblemQuery({ limit: "" }).limit).toBeUndefined();
    expect(normalizeProblemQuery({ limit: "   " }).limit).toBeUndefined();
    expect(normalizeProblemQuery({ limit: 10_000 }).limit).toBe(200);
  });

  it("严重级收下近义词，path 保持原字符串", () => {
    expect(normalizeProblemQuery({ severity: "Errors", path: "src/Core" })).toMatchObject({
      severity: "error",
      path: "src/Core",
    });
    expect(normalizeProblemQuery(null)).toEqual({});
  });
});

describe("subagent 工具", () => {
  it("开关关闭时给可操作提示且不启动进程", async () => {
    const run = vi.fn(async () => ({ status: "ok", output: "x" }));
    registerCopilotTools(deps({ isSubagentEnabled: () => false, runSubagent: run }));
    const tool = vscode.__stub.languageModelTools.get(SUBAGENT_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const text = textOf(await tool.invoke({ input: { task: "find x" } }, {}));
    expect(text).toContain("piBridge.subagentEnabled");
    expect(run).not.toHaveBeenCalled();
  });

  it("缺 task 时直接拒绝", async () => {
    registerCopilotTools(deps());
    const tool = vscode.__stub.languageModelTools.get(SUBAGENT_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    expect(textOf(await tool.invoke({ input: {} }, {}))).toContain("`task` is required");
  });

  it("把任务与角色透传给宿主，并返回报告", async () => {
    const run = vi.fn(async () => ({ status: "ok", output: "found in src/core" }));
    registerCopilotTools(deps({ runSubagent: run }));
    const tool = vscode.__stub.languageModelTools.get(SUBAGENT_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) };
    expect(textOf(await tool.invoke({ input: { task: "find x", role: "review" } }, token))).toContain("found in src/core");
    expect(run).toHaveBeenCalledWith("find x", "review", token);
  });

  it("宿主抛错时折成文本（不向 Copilot 抛）", async () => {
    registerCopilotTools(
      deps({
        runSubagent: async () => {
          throw new Error("pi missing");
        },
      }),
    );
    const tool = vscode.__stub.languageModelTools.get(SUBAGENT_TOOL) as {
      invoke(options: unknown, token: unknown): Promise<unknown>;
    };
    expect(textOf(await tool.invoke({ input: { task: "find x" } }, {}))).toContain("pi missing");
  });
});
