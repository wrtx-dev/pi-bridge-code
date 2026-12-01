/**
 * 编辑器快捷入口（D25）：注册快速修复动作并实现两个命令。
 *
 * 参考 Cline 的做法：
 * - CodeActionProvider 挂在 `*`，始终提供「Add to Pi Bridge」，有诊断时多一条「Fix with Pi Bridge」
 * - 动作里的命令**不带参数**（带参数会被 VS Code 的 CommandsConverter 缓存，动作列表销毁后执行失败）
 * - 处理器自己从激活编辑器重建范围/诊断
 */
import * as vscode from "vscode";
import { buildAddPayload, buildFixPrompt, type EditorContext, type EditorDiagnostic } from "./core/editor-actions";

/** 宿主需要提供给编辑器入口的能力（便于单测替换）。 */
export interface EditorActionPorts {
  /** 把文本追加到输入框（不发送）。 */
  appendToComposer: (text: string) => void;
  /** 生成并发送一条 prompt；返回是否已发送。 */
  sendPrompt: (text: string) => Promise<boolean>;
  /** 聚焦侧边栏聊天视图。 */
  focusChat: () => Promise<void>;
  /** 提示用户（本地化在宿主侧完成）。 */
  warn: (reason: "no-editor" | "no-selection" | "not-ready") => void;
  /** 诊断日志。 */
  log: (line: string) => void;
}

/** 诊断严重级别 → 字符串（与 `formatProblems` 的展示一致）。 */
function severityName(severity: vscode.DiagnosticSeverity): EditorDiagnostic["severity"] {
  switch (severity) {
    case vscode.DiagnosticSeverity.Error:
      return "error";
    case vscode.DiagnosticSeverity.Warning:
      return "warning";
    case vscode.DiagnosticSeverity.Information:
      return "info";
    default:
      return "hint";
  }
}

/**
 * 重建当前编辑器上下文。
 *
 * 没有选中时展开到光标所在行（快速修复常见空选中）；诊断只取与范围相交的。
 */
export function collectEditorContext(editor: vscode.TextEditor | undefined): EditorContext | null {
  if (!editor) return null;
  const document = editor.document;
  const selection = editor.selection;

  // 空选中 → 光标所在行（不扩展到整文件，避免把无关代码塞进对话）。
  const range = selection.isEmpty
    ? new vscode.Range(selection.active.line, 0, selection.active.line, document.lineAt(selection.active.line).text.length)
    : selection;

  const diagnostics = vscode.languages
    .getDiagnostics(document.uri)
    .filter((item) => item.range.intersection(range) !== undefined)
    .slice(0, 10)
    .map((item) => ({
      line: item.range.start.line + 1,
      column: item.range.start.character + 1,
      severity: severityName(item.severity),
      message: item.message,
      ...(item.source ? { source: item.source } : {}),
    }));

  return {
    path: vscode.workspace.asRelativePath(document.uri, false),
    language: document.languageId,
    code: document.getText(range),
    startLine: range.start.line + 1,
    endLine: range.end.line + 1,
    diagnostics,
  };
}

/**
 * 注册快速修复提供者与两个命令；返回 disposable 供宿主统一释放。
 *
 * @param ports 宿主能力（追加、发送、聚焦、提示）
 */
export function registerEditorActions(ports: EditorActionPorts): vscode.Disposable[] {
  const provider: vscode.CodeActionProvider = {
    provideCodeActions(): vscode.CodeAction[] {
      const add = new vscode.CodeAction("Add to Pi Bridge", vscode.CodeActionKind.QuickFix);
      add.command = { command: "piBridge.addToPiBridge", title: "Add to Pi Bridge" };

      const actions = [add];
      // 只有当前范围真的有诊断时才提供"修复"：否则用户点进去会看到空问题列表。
      const editor = vscode.window.activeTextEditor;
      const hasDiagnostics = editor
        ? vscode.languages
            .getDiagnostics(editor.document.uri)
            .some((item) => item.range.intersection(editor.selection) !== undefined)
        : false;
      if (hasDiagnostics) {
        const fix = new vscode.CodeAction("Fix with Pi Bridge", vscode.CodeActionKind.QuickFix);
        fix.isPreferred = true;
        fix.command = { command: "piBridge.fixWithPiBridge", title: "Fix with Pi Bridge" };
        actions.push(fix);
      }
      return actions;
    },
  };

  const disposables: vscode.Disposable[] = [
    vscode.languages.registerCodeActionsProvider({ scheme: "file" }, provider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
  ];

  disposables.push(
    vscode.commands.registerCommand("piBridge.addToPiBridge", async () => {
      const context = collectEditorContext(vscode.window.activeTextEditor);
      if (!context) {
        ports.warn("no-editor");
        return;
      }
      ports.appendToComposer(buildAddPayload(context));
      ports.log(`[editor] add-to-pi-bridge ${context.path}:${context.startLine}-${context.endLine}`);
      await ports.focusChat();
    }),
  );

  disposables.push(
    vscode.commands.registerCommand("piBridge.fixWithPiBridge", async () => {
      const context = collectEditorContext(vscode.window.activeTextEditor);
      if (!context) {
        ports.warn("no-editor");
        return;
      }
      const prompt = buildFixPrompt(context);
      ports.log(`[editor] fix-with-pi-bridge ${context.path}:${context.startLine}-${context.endLine}`);
      const sent = await ports.sendPrompt(prompt);
      if (!sent) {
        // 连接未就绪：退化成"填进输入框"，用户随时可以按 Enter。
        ports.appendToComposer(prompt);
        ports.warn("not-ready");
      }
      await ports.focusChat();
    }),
  );

  return disposables;
}
