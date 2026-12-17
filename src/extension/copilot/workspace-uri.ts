/**
 * Copilot 集成里两个入口共用的 VS Code 归属判断。
 *
 * 单独成文件是因为 `tools.ts` 与 `participant.ts` 都要用同一份口径 ——
 * 诊断的归属与 `@` 引用的归属分开写，迟早会出现"工具说有、参与者说没有"。
 */
import * as vscode from "vscode";

/**
 * 这个 URI 是否属于当前工作区。
 *
 * 用 `getWorkspaceFolder` 而不是 scheme：远端窗口（SSH / devcontainer / WSL）的文件是
 * `vscode-remote`，github.dev 是 `vscode-vfs`，按 scheme 判断会把整片工作区漏掉（D9）。
 */
export function isWorkspaceEntry(uri: vscode.Uri): boolean {
  return vscode.workspace.getWorkspaceFolder(uri) !== undefined;
}

/** `file` / `vscode-remote` / `vscode-vfs`：有磁盘（或远端磁盘）正文的文件：唯一真源。 */
export const FILE_SCHEMES = ["file", "vscode-remote", "vscode-vfs"] as const;

/** 未命名草稿的 scheme：也是“用户在写一份文本”，但没有磁盘路径。 */
export const UNTITLED_SCHEME = "untitled";

/** 快速修复/文档选择器用的 scheme 列表（从真源派生，不再另抄一份）。 */
export const FILE_DOCUMENT_SCHEMES: readonly string[] = [...FILE_SCHEMES, UNTITLED_SCHEME];

/** 是否是本地/远端文件（没有打开文件夹时，只能靠 scheme 兜底）。 */
export function isFileUri(uri: vscode.Uri): boolean {
  const scheme = (uri as { scheme?: unknown } | undefined)?.scheme;
  // 无 scheme 的桩/极旧版 URI：当作文件（真实宿主里总是有 scheme）。
  return typeof scheme !== "string" || (FILE_SCHEMES as readonly string[]).includes(scheme);
}

/**
 * 这个文档是不是“用户在看/在写的一份文本”（编辑器与脏缓冲区共用的底层判断）。
 *
 * @param document 文本文档；`undefined` 视为没有
 */
export function isFileDocument(document: { uri?: unknown } | undefined): boolean {
  if (!document) return false;
  const uri = document.uri;
  // 桩/极旧版 API 没有 uri：当作文件（真实宿主里两者都存在）。
  if (!uri || typeof uri !== "object") return true;
  if ((uri as { scheme?: unknown }).scheme === UNTITLED_SCHEME) return true;
  return isFileUri(uri as vscode.Uri);
}

/**
 * 这个编辑器是不是“用户真的在看/在写一份文本”。
 *
 * Output 面板、webview（比如我们自己的侧边栏）、git diff 也有 `activeTextEditor`，
 * 但把它们的路径/缩进当事实告诉模型会误导（实测：`active: extension-output-…#1-Pi Bridge L1`）。
 * `untitled:` 例外：那是用户正在写的草稿，读它、把选中代码带进对话都是合理需求，只是**没有磁盘路径**。
 * **四个入口必须共用这一份口径**（`vscode_editor` / `#piSelection` / Add-Fix / 「引用选区」）——
 * 各处自己判断，迟早会出现“工具说没有、快速修复说有”（D16）。
 *
 * @param editor 当前活动/可见编辑器；`undefined` 视为“没有在看文件”
 */
export function isFileEditor(editor: vscode.TextEditor | undefined): boolean {
  return isFileDocument((editor as { document?: { uri?: unknown } } | undefined)?.document);
}

/**
 * 给模型/输入框看的路径：工作区内相对路径、工作区外 `[external] 文件名`、untitled `[untitled] 文件名`。
 *
 * `asRelativePath` 对工作区外文件返回**绝对路径**，那等于把宿主路径信息塞出去（R5）；
 * 摘要、`vscode_editor`、Add/Fix 载荷、引用选区 pill 都走这一份口径。
 *
 * @param uri 文档 URI
 * @param fullPath 文件名或绝对路径（用于取最后一段）
 */
export function displayDocumentPath(uri: vscode.Uri, fullPath: string | undefined): string {
  const fallback = fullPath || (uri as { fsPath?: string } | undefined)?.fsPath || "unknown";
  const lastSegment = fallback.split(/[\\/]/).pop() || fallback;
  const scheme = (uri as { scheme?: unknown } | undefined)?.scheme;
  if (scheme === UNTITLED_SCHEME) return `[untitled] ${lastSegment}`;
  // 无 uri（极旧版/桩）：只能给文件名，别去问 workspace。
  if (!uri) return `[external] ${lastSegment}`;
  if (!isWorkspaceEntry(uri)) return `[external] ${lastSegment}`;
  const relative = vscode.workspace.asRelativePath(uri, false);
  return relative.length > 0 ? relative : `[external] ${lastSegment}`;
}
