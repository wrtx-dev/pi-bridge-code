/**
 * 编辑器快捷入口的宿主路径（T47）：`collectEditorContext` + CodeActionProvider + 两个命令。
 *
 * 用可注入的 `vscode` 桩覆盖：真机里这条链路只能靠手点，而它决定了 Add / Fix
 * 到底带不带得上"选中的代码"和"附近的诊断"。
 */
import { afterEach, describe, expect, it } from "vitest";
import * as vscode from "./stubs/vscode";
import { collectEditorContext, registerEditorActions } from "../src/extension/editor-actions";

/** 造一个假的 TextDocument/TextEditor；`lines` 按行给。 */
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

/** 一条诊断（行号 0-based，与 VS Code 一致）。 */
function diagnostic(line: number, message: string) {
  return {
    range: new vscode.Range(line, 0, line, 5),
    severity: 0,
    message,
    source: "tsc",
  };
}

afterEach(() => {
  vscode.__stub.activeTextEditor = undefined;
  vscode.__stub.diagnostics = [];
  vscode.__stub.commands.clear();
});

describe("collectEditorContext", () => {
  it("有选区时取选区文本与行号，诊断按范围过滤", () => {
    vscode.__stub.diagnostics = [diagnostic(1, "boom"), diagnostic(9, "elsewhere")];
    const ctx = collectEditorContext(editorWith(["a", "b", "c", "d"], { start: [1, 0], end: [2, 1] }) as never);

    expect(ctx).toMatchObject({ path: "src/a.ts", language: "typescript", startLine: 2, endLine: 3 });
    expect(ctx?.code).toBe("b\nc");
    expect(ctx?.diagnostics.map((item) => item.message)).toEqual(["boom"]);
  });

  it("选中整行时结束在下一行行首：不多报一行，也不多带尾随换行", () => {
    // Range(1,0)-(3,0) 实际只包含第 2、3 行（1-based）。
    const ctx = collectEditorContext(editorWith(["a", "b", "c", "d"], { start: [1, 0], end: [3, 0] }) as never);
    expect(ctx).toMatchObject({ startLine: 2, endLine: 3 });
    // 标签行数必须与代码行数一致（否则围栏里会多渲染一个空行）。
    expect(ctx?.code).toBe("b\nc");
  });

  it("空选区展开到光标所在行（快速修复的常见形态）", () => {
    const ctx = collectEditorContext(editorWith(["l0", "l1", "l2"], { start: [1, 3], end: [1, 3] }) as never);
    expect(ctx).toMatchObject({ startLine: 2, endLine: 2 });
    expect(ctx?.code).toBe("l1");
  });

  it("没有活动编辑器时返回 null", () => {
    expect(collectEditorContext(undefined)).toBeNull();
  });

  it("非文件编辑器（Output/webview/git diff）返回 null：不能把日志当成选中的代码", () => {
    // #piSelection / Add / Fix 都走这一个入口：口径只能有一份（D16）。
    for (const scheme of ["output", "vscode-webview", "git"]) {
      const editor = editorWith(["log line"]);
      (editor.document.uri as unknown as { scheme: string }).scheme = scheme;
      expect(collectEditorContext(editor as never)).toBeNull();
    }
  });

  it("untitled 草稿仍可用，路径报 [untitled] <文件名>（不抄绝对路径）", () => {
    const editor = editorWith(["draft"], { start: [0, 0], end: [0, 5] });
    const document = editor.document as unknown as { uri: { scheme?: string }; fileName?: string };
    document.uri.scheme = "untitled";
    document.fileName = "/tmp/Untitled-1";
    const context = collectEditorContext(editor as never);
    expect(context?.path).toBe("[untitled] Untitled-1");
    expect(context?.code).toBe("draft");
  });

  it("工作区外文件路径报 [external] <文件名>（不把绝对路径送进对话）", () => {
    const editor = editorWith(["remote"], { start: [0, 0], end: [0, 6] });
    (editor.document as { uri: unknown }).uri = vscode.Uri.file("/elsewhere/other.ts");
    const context = collectEditorContext(editor as never);
    expect(context?.path).toBe("[external] other.ts");
    expect(context?.path).not.toContain("/elsewhere/");
  });
});

describe("CodeActionProvider", () => {
  const ports = {
    appendToComposer: () => undefined,
    sendPrompt: async () => true,
    focusChat: async () => undefined,
    warn: () => undefined,
    log: () => undefined,
    getLocale: () => "zh-CN",
  };

  it("快修挂在 file/untitled/远端三种 scheme 上（否则草稿或远端窗口拿不到 Add/Fix）", () => {
    vscode.__stub.codeActionSelectors.length = 0;
    const disposables = registerEditorActions(ports as never);
    for (const item of disposables) item.dispose();
    const selector = vscode.__stub.codeActionSelectors.at(-1) as Array<{ scheme: string }>;
    expect(selector.map((item) => item.scheme)).toEqual(["file", "vscode-remote", "vscode-vfs", "untitled"]);
  });

  /** 取出注册进来的 provider。 */
  function provider() {
    return vscode.__stub.codeActionProviders.at(-1) as {
      provideCodeActions: (document: unknown, range: unknown, context: { diagnostics: unknown[] }) => Array<{
        title: string;
        isPreferred: boolean;
        command?: { command: string };
      }>;
    };
  }

  it("始终给 Add；诊断非空时多一条 Fix（isPreferred 且排在其后）", () => {
    vscode.__stub.codeActionProviders.length = 0;
    const disposables = registerEditorActions(ports as never);
    const actions = provider().provideCodeActions({}, {}, { diagnostics: [] });
    expect(actions.map((action) => action.title)).toEqual(["Add to Pi Bridge"]);

    const withDiagnostics = provider().provideCodeActions({}, {}, { diagnostics: [diagnostic(0, "boom")] });
    expect(withDiagnostics.map((action) => action.title)).toEqual(["Add to Pi Bridge", "Fix with Pi Bridge"]);
    expect(withDiagnostics[1]?.isPreferred).toBe(true);
    expect(withDiagnostics[1]?.command?.command).toBe("piBridge.fixWithPiBridge");
    disposables.forEach((item) => item.dispose());
  });
});

describe("两个命令", () => {
  const ports = () => {
    const calls = { append: [] as string[], sent: [] as string[], warned: [] as string[] };
    return {
      calls,
      ports: {
        appendToComposer: (text: string) => calls.append.push(text),
        sendPrompt: async (text: string) => {
          calls.sent.push(text);
          return calls.sent.length > 0;
        },
        focusChat: async () => undefined,
        warn: (reason: string) => calls.warned.push(reason),
        log: () => undefined,
        getLocale: () => "zh-CN",
      },
    };
  };

  it("Add：把路径 + 围栏 + 诊断追加到输入框（不发送）", async () => {
    vscode.__stub.diagnostics = [diagnostic(1, "boom")];
    vscode.__stub.activeTextEditor = editorWith(["a", "b"], { start: [1, 0], end: [1, 1] });
    const { calls, ports: p } = ports();
    const disposables = registerEditorActions(p as never);

    await vscode.commands.executeCommand("piBridge.addToPiBridge");
    expect(calls.sent).toEqual([]);
    expect(calls.append[0]).toContain("@src/a.ts");
    expect(calls.append[0]).toContain("```typescript");
    expect(calls.append[0]).toContain("- L2:1 error: boom (tsc)");
    disposables.forEach((item) => item.dispose());
  });

  it("Fix：直接发送；发送不出去时退回追加并提示", async () => {
    vscode.__stub.activeTextEditor = editorWith(["a"], { start: [0, 0], end: [0, 1] });
    const { calls, ports: p } = ports();
    const disposables = registerEditorActions(p as never);

    await vscode.commands.executeCommand("piBridge.fixWithPiBridge");
    expect(calls.sent[0]).toContain("Fix the following problem in @src/a.ts");
    disposables.forEach((item) => item.dispose());

    // 连接未就绪：sendPrompt 返回 false → 退回追加 + 提示
    vscode.__stub.commands.clear();
    const failing = ports();
    const failingPorts = { ...failing.ports, sendPrompt: async () => false };
    const d2 = registerEditorActions(failingPorts as never);
    await vscode.commands.executeCommand("piBridge.fixWithPiBridge");
    expect(failing.calls.append[0]).toContain("Fix the following problem");
    expect(failing.calls.warned).toContain("not-ready");
    d2.forEach((item) => item.dispose());
  });
});
