/**
 * 宿主桥能力（D30）：诊断与 `#piProblems` 同口径、摘要结构稳定、编辑器三问。
 *
 * 用 `vscode` 桩跑真机逻辑（与 `copilot-tools.test.ts` 同一套桩），
 * 因为这里最容易漂移的是"文案与计数"，只能靠断言钉住。
 */
import { afterEach, describe, expect, it } from "vitest";
import * as vscode from "./stubs/vscode";
import {
  buildContextSummary,
  createVscodeCapabilities,
  selectCapabilities,
} from "../src/extension/vscode-bridge/capabilities";
import { formatProblemReport, selectProblems } from "../src/extension/core/copilot";
import { collectProblemEntries, normalizeProblemQuery } from "../src/extension/copilot/tools";

/** 一条诊断（0-based 行列）。 */
function diagnostic(line: number, message: string, severity = 0) {
  return { range: new vscode.Range(line, 2, line, 8), severity, message, source: "tsc" };
}

/** 造一个假编辑器（供 active/selection 使用）。 */
function editorWith(lines: string[], selection?: { start: [number, number]; end: [number, number] }) {
  const text = lines.join("\n");
  const document = {
    uri: vscode.Uri.file(`${process.cwd()}/src/a.ts`),
    languageId: "typescript",
    isDirty: false,
    eol: 1,
    lineAt: (line: number) => ({ text: lines[line] ?? "" }),
    getText: (range?: { start: { line: number; character: number }; end: { line: number; character: number } }) => {
      if (!range) return text;
      const from = lines.slice(0, range.start.line).reduce((sum, line) => sum + line.length + 1, 0) + range.start.character;
      const to = lines.slice(0, range.end.line).reduce((sum, line) => sum + line.length + 1, 0) + range.end.character;
      return text.slice(from, to);
    },
  };
  const [sLine, sChar] = selection?.start ?? [0, 0];
  const [eLine, eChar] = selection?.end ?? [0, 0];
  const range = new vscode.Range(sLine, sChar, eLine, eChar);
  return {
    document,
    options: { tabSize: 2, insertSpaces: true },
    selection: Object.assign(range, { isEmpty: sLine === eLine && sChar === eChar, active: { line: eLine, character: eChar } }),
  };
}

const capabilities = createVscodeCapabilities();

afterEach(() => {
  vscode.__stub.activeTextEditor = undefined;
  vscode.__stub.diagnostics = [];
  vscode.__stub.allDiagnostics = [];
  vscode.__stub.config.clear();
  (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [
    { uri: vscode.Uri.file(process.cwd()), name: "workspace", index: 0 },
  ];
});

describe("selectCapabilities", () => {
  const table = {
    "vscode_diagnostics": async () => ({ text: "d" }),
    "vscode_editor": async () => ({ text: "e" }),
    "vscode_terminal": async () => ({ text: "t" }),
    "context.summary": async () => ({ text: "s" }),
  };

  it("主开关关闭：宿主侧连分发表都不留（防 pi 里其它扩展绕过 shim 白名单）", () => {
    expect(Object.keys(selectCapabilities(table, { vscodeToolsEnabled: false, terminalToolEnabled: true }))).toEqual([]);
  });

  it("终端能力默认不进口（即使主开关打开）", () => {
    const kept = selectCapabilities(table, { vscodeToolsEnabled: true, terminalToolEnabled: false });
    expect(Object.keys(kept).sort()).toEqual(["context.summary", "vscode_diagnostics", "vscode_editor"]);
  });

  it("终端开关打开后才出现，且摘要始终随主开关", () => {
    const kept = selectCapabilities(table, { vscodeToolsEnabled: true, terminalToolEnabled: true });
    expect(Object.keys(kept).sort()).toEqual(["context.summary", "vscode_diagnostics", "vscode_editor", "vscode_terminal"]);
  });
});

describe("vscode_diagnostics", () => {
  it("与 #piProblems 对同一份诊断逐字相同", async () => {
    vscode.__stub.allDiagnostics = [
      [
        vscode.Uri.file(`${process.cwd()}/src/a.ts`),
        [diagnostic(0, "boom"), diagnostic(4, "careful", 1)],
      ],
    ];
    const params = { severity: "error", path: "src", limit: 5 };
    const result = await capabilities["vscode_diagnostics"]!(params);
    const query = normalizeProblemQuery(params);
    const expected = formatProblemReport(selectProblems(collectProblemEntries(), query), query, {
      noWorkspaceFolder: false,
    });
    expect(result.text).toBe(expected);
  });

  it("无工作区文件夹时沿用同一份文案", async () => {
    (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [];
    const result = await capabilities["vscode_diagnostics"]!({});
    expect(result.text).toContain("No workspace folder is open");
  });
});

describe("context.summary", () => {
  it("五段结构齐全，无编辑器/无脏文件时有确定性文案", async () => {
    vscode.__stub.allDiagnostics = [];
    const text = await capabilities["context.summary"]!({}).then((result) => result.text);
    expect(text.startsWith('<vscode_context source="pi-bridge">')).toBe(true);
    expect(text.endsWith("</vscode_context>")).toBe(true);
    expect(text).toContain("active: none");
    expect(text).toContain("unsaved changes: none");
    expect(text).toContain("indent=4 spaces (global default; files may auto-detect)");
    expect(text).toContain("eol=");
    // 一行一块：除首尾标签行外不允许出现额外换行。
    expect(text.split("\n").length).toBe(6);
  });

  it("无编辑器时退回 files.eol，且把真换行映射成短名", () => {
    vscode.__stub.config.set("eol", "\n");
    const text = buildContextSummary();
    expect(text).toContain("eol=lf");
    expect(text.split("\n").length).toBe(6);
  });

  it("缩进用编辑器生效值，而不是用户设置值（detectIndentation 场景）", () => {
    vscode.__stub.config.set("tabSize", 8);
    vscode.__stub.config.set("insertSpaces", false);
    vscode.__stub.activeTextEditor = editorWith(["a"], { start: [0, 0], end: [0, 1] });
    // editor.options 是 {tabSize:2, insertSpaces:true}（见 editorWith）。
    expect(buildContextSummary()).toContain("indent=2 spaces");
  });

  it("不在摘要里塞真换行（eol 值被映射成短名）", () => {
    vscode.__stub.activeTextEditor = editorWith(["a"], { start: [0, 0], end: [0, 1] });
    const text = buildContextSummary();
    expect(text).toContain("eol=lf");
    expect(text.split("\n").some((line) => line.trim() === "")).toBe(false);
  });

  it("焦点在 Output 面板时不当成文件：active 为 none、缩进退回全局默认", () => {
    const outputDoc = editorWith(["log line"]);
    (outputDoc.document.uri as unknown as { scheme: string }).scheme = "output";
    vscode.__stub.activeTextEditor = outputDoc;
    const text = buildContextSummary();
    expect(text).toContain("active: none");
    expect(text).toContain("(global default; files may auto-detect)");
  });

  it("诊断计数包含 hints，并标出焦点文件与行号", () => {
    vscode.__stub.activeTextEditor = editorWith(["a", "b", "c"], { start: [1, 0], end: [2, 0] });
    vscode.__stub.allDiagnostics = [
      [vscode.Uri.file(`${process.cwd()}/src/a.ts`), [diagnostic(0, "e", 0), diagnostic(1, "h", 3)]],
    ];
    const text = buildContextSummary();
    expect(text).toContain("1 errors");
    expect(text).toContain("1 hints");
    expect(text).toContain("active: src/a.ts L2 (typescript)");
  });
});

describe("vscode_editor", () => {
  it("active/selection 走与 #piSelection 同一份格式化", async () => {
    vscode.__stub.activeTextEditor = editorWith(["a", "b", "c"], { start: [1, 0], end: [2, 1] });
    const active = await capabilities["vscode_editor"]!({ what: "active" });
    expect(active.text).toContain("src/a.ts (L2-3)");
    expect(active.text).toContain("b\nc");
    const selection = await capabilities["vscode_editor"]!({ what: "selection" });
    expect(selection.text).toBe(active.text);
  });

  it("没有编辑器时给出可操作文案", async () => {
    const result = await capabilities["vscode_editor"]!({});
    expect(result.text).toContain("No active editor");
  });

  it("焦点在非文件面板（outpu/webview）时明确说没有文件编辑器", async () => {
    const outputDoc = editorWith(["log line"]);
    (outputDoc.document.uri as unknown as { scheme: string }).scheme = "output";
    vscode.__stub.activeTextEditor = outputDoc;
    const result = await capabilities["vscode_editor"]!({});
    expect(result.text).toContain("No file editor is focused");
    expect(result.text).not.toContain("log line");
  });

  it("visible 列出编辑器并标注未保存", async () => {
    const editor = editorWith(["a"]);
    (editor.document as { isDirty: boolean }).isDirty = true;
    (vscode.window as unknown as { visibleTextEditors: unknown[] }).visibleTextEditors = [editor];
    try {
      const result = await capabilities["vscode_editor"]!({ what: "visible" });
      expect(result.text).toContain("- src/a.ts (typescript) [unsaved]");
    } finally {
      (vscode.window as unknown as { visibleTextEditors: unknown[] }).visibleTextEditors = [];
    }
  });

  it("未知 what 给出用法提示（不抛）", async () => {
    const result = await capabilities["vscode_editor"]!({ what: "nope" });
    expect(result.text).toContain("unknown what");
  });
});
