/**
 * 宿主桥能力（D30）：诊断与 `#piProblems` 同口径、摘要结构稳定、编辑器三问。
 *
 * 用 `vscode` 桩跑真机逻辑（与 `copilot-tools.test.ts` 同一套桩），
 * 因为这里最容易漂移的是"文案与计数"，只能靠断言钉住。
 */
import { afterEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import * as vscode from "./stubs/vscode";
import {
  buildContextSummary,
  createVscodeCapabilities,
  readOnlyHostTools,
  selectCapabilities,
  VSCODE_READ_ONLY_TOOLS,
} from "../src/extension/vscode-bridge/capabilities";
import { formatProblemReport, selectProblems } from "../src/extension/core/copilot";
import { collectProblemEntries, countProblemEntries, normalizeProblemQuery } from "../src/extension/copilot/tools";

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
  (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [];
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

  it("只读白名单只含能力表里真实存在的只读工具（guard 靠它跳过审批）", () => {
    expect(VSCODE_READ_ONLY_TOOLS).toEqual(["vscode_diagnostics", "vscode_editor"]);
    expect(readOnlyHostTools(createVscodeCapabilities()).sort()).toEqual(["vscode_diagnostics", "vscode_editor"]);
    // 能力关掉时不该留在白名单里；执行类（terminal）永远不在里边。
    expect(readOnlyHostTools(selectCapabilities(table, { vscodeToolsEnabled: false, terminalToolEnabled: true }))).toEqual([]);
    expect(readOnlyHostTools(selectCapabilities(table, { vscodeToolsEnabled: true, terminalToolEnabled: true }))).toEqual([
      "vscode_diagnostics",
      "vscode_editor",
    ]);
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

  it("计数走只计数路径，结果与物化条目完全一致（不许两处数出两个数）", () => {
    vscode.__stub.allDiagnostics = [
      [
        vscode.Uri.file(`${process.cwd()}/src/a.ts`),
        [diagnostic(0, "e", 0), diagnostic(1, "w", 1), diagnostic(2, "i", 2), diagnostic(3, "h", 3)],
      ],
      // 工作区外文件不计（两个路径必须同一份归属判断）。
      [vscode.Uri.file("/elsewhere/b.ts"), [diagnostic(0, "noise", 0)]],
    ];
    const counts = countProblemEntries();
    const expected: Record<string, number> = { error: 0, warning: 0, info: 0, hint: 0 };
    for (const entry of collectProblemEntries()) expected[entry.severity] = (expected[entry.severity] ?? 0) + 1;
    expect(counts).toEqual(expected);
    expect(counts).toEqual({ error: 1, warning: 1, info: 1, hint: 1 });
  });

  it("没有工作区文件夹时计数走 scheme 兜底（与物化版同口径）", () => {
    (vscode.workspace as { workspaceFolders: unknown }).workspaceFolders = [];
    vscode.__stub.allDiagnostics = [
      [vscode.Uri.file(`${process.cwd()}/src/a.ts`), [diagnostic(0, "e", 0)]],
      [Object.assign(vscode.Uri.file("output:1"), { scheme: "output" }), [diagnostic(0, "log", 2)]],
    ];
    const expected: Record<string, number> = { error: 0, warning: 0, info: 0, hint: 0 };
    for (const entry of collectProblemEntries()) expected[entry.severity] = (expected[entry.severity] ?? 0) + 1;
    expect(countProblemEntries()).toEqual(expected);
    expect(countProblemEntries()).toEqual({ error: 1, warning: 0, info: 0, hint: 0 });
  });

  it("工作区外文件的活动编辑器报 [external] 文件名（不报绝对路径）", () => {
    const editor = editorWith(["x"], { start: [0, 0], end: [0, 1] });
    (editor.document as { uri: unknown }).uri = vscode.Uri.file("/elsewhere/a.ts");
    vscode.__stub.activeTextEditor = editor;
    const text = buildContextSummary();
    expect(text).toContain("active: [external] a.ts L1 (typescript)");
    expect(text).not.toContain("/elsewhere/a.ts");
  });

  it("脏文件只报本工作区的文件：虚拟文档不计、工作区外不给绝对路径、untitled 标 [untitled]", () => {
    const file = (path: string, extra: Record<string, unknown> = {}) => ({
      uri: vscode.Uri.file(path),
      fileName: path,
      isDirty: true,
      ...extra,
    });
    (vscode.workspace as { textDocuments: unknown[] }).textDocuments = [
      file(`${process.cwd()}/src/a.ts`),
      file("/elsewhere/other.ts"),
      file(`${process.cwd()}/out.log`, { uri: Object.assign(vscode.Uri.file(`${process.cwd()}/out.log`), { scheme: "output" }) }),
      file("/tmp/Untitled-1", {
        isUntitled: true,
        uri: Object.assign(vscode.Uri.file("/tmp/Untitled-1"), { scheme: "untitled" }),
      }),
    ];
    const text = buildContextSummary();
    expect(text).toContain("unsaved changes: src/a.ts, [untitled] Untitled-1");
    // 工作区外文件不能把绝对路径塞给模型。
    expect(text).not.toContain("/elsewhere/other.ts");
    expect(text).not.toContain("out.log");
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
    expect(result.text).toContain("No file editor is focused");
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

  it("vscode_terminal 硬拒不可逆/危险命令（T210）", async () => {
    for (const command of [
      "rm -rf ~",
      "rm -rf $HOME/*",
      "rm -rf ..",
      "cd / && rm -rf *",
      "rm -rf /",
      "sudo ls",
      "echo x > .env",
    ]) {
      const result = await capabilities["vscode_terminal"]!({ command });
      expect(result.text).toContain("rejected irreversible/dangerous command");
    }
    // 正常命令（含日常 rm node_modules）不命中拒绝（无 shell integration 时报环境错误而不是拒绝）。
    for (const command of ["ls -la", "rm -rf node_modules && npm i", "rm -rf ./dist"]) {
      const ok = await capabilities["vscode_terminal"]!({ command });
      expect(ok.text).not.toContain("rejected");
      expect(ok.text).toContain("shell integration unavailable");
    }
    // 无工作区：回退 homedir 做策略 cwd，`rm -rf *` 同样被拒，顺手能跑普通命令。
    const workspace = vscode.workspace as unknown as { workspaceFolders: unknown };
    const previousFolders = workspace.workspaceFolders;
    try {
      workspace.workspaceFolders = undefined;
      const blocked = await capabilities["vscode_terminal"]!({ command: "rm -rf *" });
      expect(blocked.text).toContain("rejected irreversible/dangerous command");
      const allowed = await capabilities["vscode_terminal"]!({ command: "ls" });
      expect(allowed.text).not.toContain("rejected");
    } finally {
      workspace.workspaceFolders = previousFolders;
    }
  });

  it("vscode_terminal 支持工作区内 cwd，越界/非法/软链拒绝（T211）", async () => {
    const inside = await capabilities["vscode_terminal"]!({ command: "ls", cwd: "src" });
    expect(inside.text).not.toContain("rejected");
    expect(inside.text).not.toContain("outside the workspace");
    expect(inside.text).not.toContain("does not exist");
    const outside = await capabilities["vscode_terminal"]!({ command: "ls", cwd: "../outside" });
    expect(outside.text).toContain("outside the workspace");
    const missing = await capabilities["vscode_terminal"]!({ command: "ls", cwd: "no-such-dir-xyz" });
    expect(missing.text).toContain("does not exist");
    expect(missing.text).not.toContain("outside the workspace");
    const empty = await capabilities["vscode_terminal"]!({ command: "ls", cwd: "   " });
    expect(empty.text).toContain("non-empty");
    const bad = await capabilities["vscode_terminal"]!({ command: "ls", cwd: 42 });
    expect(bad.text).toContain("`cwd` must be a string");
    // 软链指向工作区外：真实路径校验拒绝；终端释放回调也能 dispose（T211 复审）。
    const root = mkdtempSync(join(tmpdir(), "pi-cwd-"));
    const workspace = vscode.workspace as unknown as { workspaceFolders: unknown };
    const previousFolders = workspace.workspaceFolders;
    try {
      mkdirSync(join(root, "real"));
      symlinkSync(tmpdir(), join(root, "link"), "dir");
      workspace.workspaceFolders = [{ uri: vscode.Uri.file(root), name: "w", index: 0 }];
      const linked = await capabilities["vscode_terminal"]!({ command: "ls", cwd: "link" });
      expect(linked.text).toContain("outside the workspace");
      const real = await capabilities["vscode_terminal"]!({ command: "ls", cwd: "real" });
      expect(real.text).not.toContain("outside the workspace");
    } finally {
      workspace.workspaceFolders = previousFolders;
      rmSync(root, { recursive: true, force: true });
    }
    // 能力表释放时关闭自建终端。
    let cleanup: (() => void) | undefined;
    const disposable = createVscodeCapabilities({ registerDisposable: (fn) => (cleanup = fn) });
    await disposable["vscode_terminal"]!({ command: "ls" });
    const before = vscode.__stub.terminalDisposals;
    cleanup?.();
    expect(vscode.__stub.terminalDisposals).toBe(before + 1);
    // 有 shell integration 时：每次调用都带目标 cwd 的 cd 前缀，且复用同一终端。
    vscode.__stub.terminalIntegration = true;
    try {
      const live = createVscodeCapabilities();
      const terminalsBefore = vscode.__stub.terminals.length;
      const sub = await live["vscode_terminal"]!({ command: "pwd", cwd: "src" });
      expect(sub.text).toContain("exit=0");
      expect(vscode.__stub.terminalCommands.at(-1)).toBe(`cd -- '${join(process.cwd(), "src")}' && pwd`);
      const root = await live["vscode_terminal"]!({ command: "pwd" });
      expect(root.text).toContain("exit=0");
      // 上一条 cd 不得残留：不带 cwd 时仍显式 cd 回工作区根。
      expect(vscode.__stub.terminalCommands.at(-1)).toBe(`cd -- '${process.cwd()}' && pwd`);
      expect(vscode.__stub.terminals.length).toBe(terminalsBefore + 1);
    } finally {
      vscode.__stub.terminalIntegration = false;
    }
  });

  it("vscode_lsp 拒绝工作区外 path，workspaceSymbol 不受 path 影响（T212）", async () => {
    const outside = await capabilities["vscode_lsp"]!({ action: "documentSymbol", path: "../outside.ts" });
    expect(outside.text).toContain("path is outside the workspace");
    const ws = await capabilities["vscode_lsp"]!({ action: "workspaceSymbol", path: "../outside.ts", query: "x" });
    expect(ws.text).not.toContain("outside the workspace");
    const inside = await capabilities["vscode_lsp"]!({ action: "documentSymbol", path: "src/a.ts" });
    expect(inside.text).not.toContain("outside the workspace");
    const badPath = await capabilities["vscode_lsp"]!({ action: "documentSymbol", path: 42 });
    expect(badPath.text).toContain("`path` must be a non-empty string");
    const emptyPath = await capabilities["vscode_lsp"]!({ action: "documentSymbol", path: "   " });
    expect(emptyPath.text).toContain("`path` must be a non-empty string");
    // 无工作区时 path 明确报错；有活动编辑器时 edit 也明确报无工作区。
    const workspace = vscode.workspace as unknown as { workspaceFolders: unknown };
    const previous = workspace.workspaceFolders;
    const previousEditor = vscode.__stub.activeTextEditor;
    const fakeEdit = { entries: () => [[vscode.Uri.file("/outside/secret.ts"), []]] };
    vscode.__stub.commands.set("vscode.executeDocumentRenameProvider", () => fakeEdit);
    try {
      workspace.workspaceFolders = undefined;
      const noWorkspace = await capabilities["vscode_lsp"]!({ action: "documentSymbol", path: "src/a.ts" });
      expect(noWorkspace.text).toContain("requires a workspace folder");
      vscode.__stub.activeTextEditor = editorWith(["const a = 1;"]);
      const noWorkspaceEdit = await capabilities["vscode_lsp"]!({ action: "rename", newName: "b" });
      expect(noWorkspaceEdit.text).toContain("edit requires a workspace folder");
    } finally {
      workspace.workspaceFolders = previous;
      vscode.__stub.activeTextEditor = previousEditor;
    }
    // WorkspaceEdit 的 entry 落到工作区外：拒绝且不泄露绝对路径。
    try {
      const escaped = await capabilities["vscode_lsp"]!({
        action: "rename",
        path: "src/a.ts",
        newName: "b",
      });
      expect(escaped.text).toContain("edit targets a file outside the workspace");
      expect(escaped.text).not.toContain("/outside/secret.ts");
    } finally {
      vscode.__stub.commands.delete("vscode.executeDocumentRenameProvider");
    }
  });
});
