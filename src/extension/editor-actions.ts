/**
 * 编辑器快捷入口（D25）：注册快速修复动作并实现两个命令。
 *
 * 参考 Cline 的做法：
 * - CodeActionProvider 挂在 `*`，始终提供「Add to Pi Bridge」，有诊断时多一条「Fix with Pi Bridge」
 * - 动作里的命令**不带参数**（带参数会被 VS Code 的 CommandsConverter 缓存，动作列表销毁后执行失败）
 * - 处理器自己从激活编辑器重建范围/诊断
 */
import * as vscode from "vscode";
import type { Locale } from "../shared/protocol";
import { FILE_DOCUMENT_SCHEMES, displayDocumentPath, isFileEditor } from "./copilot/workspace-uri";
import {
  buildAddPayload,
  buildFixPrompt,
  selectionEndLine,
  severityNameOf,
  trimSelectionText,
  type EditorContext,
  type EditorDiagnostic,
} from "./core/editor-actions";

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
  /** 当前界面语言：Add/Fix 的「还有 N 条」进输入框，要按用户语言输出。 */
  getLocale: () => Locale;
}

/** 诊断严重级别 → 字符串（与 `formatProblems` 的展示一致）。 */
function severityName(severity: vscode.DiagnosticSeverity): EditorDiagnostic["severity"] {
  // 映射只保留一份（core 侧），避免与 Copilot 的 `#piProblems` 口径分叉。
  return severityNameOf(severity);
}

/**
 * 重建当前编辑器上下文。
 *
 * 没有选中时展开到光标所在行（快速修复常见空选中）；诊断只取与范围相交的。
 * 非文件编辑器（Output / webview / git diff）一律返回 `null`：它们同样有
 * `activeTextEditor`，但把日志文本当成“用户选中的代码”送进模型是错的（D16 只允许一份口径，
 * 与 `vscode_editor` 共用 `isFileEditor`）。`untitled:` 草稿仍然可用（路径报 `[untitled] <name>`）。
 *
 * @param editor 当前活动编辑器
 * @returns 可送进对话的上下文；不是文件编辑器时返回 null
 */
export function collectEditorContext(editor: vscode.TextEditor | undefined): EditorContext | null {
  if (!editor || !isFileEditor(editor)) return null;
  const document = editor.document;
  const selection = editor.selection;

  // 空选中 → 光标所在行（不扩展到整文件，避免把无关代码塞进对话）。
  const range = selection.isEmpty
    ? new vscode.Range(selection.active.line, 0, selection.active.line, document.lineAt(selection.active.line).text.length)
    : selection;

  const diagnostics = vscode.languages
    .getDiagnostics(document.uri)
    .filter((item) => item.range.intersection(range) !== undefined)
    // 不在这里截断：上限由 `formatProblems` 统一施加，它还会补一句"还有 N 条"。
    // 因此 `EditorContext.diagnostics` 可能是长列表（快速修复只看前 10 条）。
    .map((item) => ({
      line: item.range.start.line + 1,
      column: item.range.start.character + 1,
      severity: severityName(item.severity),
      message: item.message,
      ...(item.source ? { source: item.source } : {}),
    }));

  return {
    // 路径口径与 `vscode_editor`/摘要一致：工作区外不报绝对路径，untitled 标出来。
    path: displayDocumentPath(document.uri, document.fileName ?? document.uri.fsPath),
    language: document.languageId,
    code: trimSelectionText(document.getText(range), range.start.line, range.end.line, range.end.character),
    startLine: range.start.line + 1,
    endLine: selectionEndLine(range.start.line, range.end.line, range.end.character),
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
    // `context.diagnostics` 是编辑器按**请求范围**挑好的诊断，比自己拿选区去猜更准
    // （快速修复常常是"光标所在行"，此时选区是空的）。
    provideCodeActions(_document, _range, context): vscode.CodeAction[] {
      const add = new vscode.CodeAction("Add to Pi Bridge", vscode.CodeActionKind.QuickFix);
      add.command = { command: "piBridge.addToPiBridge", title: "Add to Pi Bridge" };

      const actions = [add];
      if (context.diagnostics.length > 0) {
        const fix = new vscode.CodeAction("Fix with Pi Bridge", vscode.CodeActionKind.QuickFix);
        fix.isPreferred = true;
        fix.command = { command: "piBridge.fixWithPiBridge", title: "Fix with Pi Bridge" };
        actions.push(fix);
      }
      return actions;
    },
  };

  const disposables: vscode.Disposable[] = [
    // 快速修复要跟着文件走：`file` 之外还要 `untitled`（未命名草稿）与远端/vfs（D9），
    // 否则 Add/Fix 在草稿或远端窗口里永远不出现，与 `isFileUri` 的口径也对不上。
    // 列表从 `workspace-uri.ts` 派生，不在这里另抄一份 scheme 白名单。
    vscode.languages.registerCodeActionsProvider(
      FILE_DOCUMENT_SCHEMES.map((scheme) => ({ scheme })),
      provider,
      {
        providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
      },
    ),
  ];

  disposables.push(
    vscode.commands.registerCommand("piBridge.addToPiBridge", async () => {
      const context = collectEditorContext(vscode.window.activeTextEditor);
      if (!context) {
        ports.warn("no-editor");
        return;
      }
      ports.appendToComposer(buildAddPayload(context, ports.getLocale()));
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
      const prompt = buildFixPrompt(context, ports.getLocale());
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
