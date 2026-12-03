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

/** 是否是本地/远端文件（没有打开文件夹时，只能靠 scheme 兜底）。 */
export function isFileUri(uri: vscode.Uri): boolean {
  const scheme = (uri as { scheme?: unknown }).scheme;
  // 无文件夹的远端窗口（`code --remote ssh-remote+host file.ts`）URI 是 vscode-remote。
  return typeof scheme !== "string" || scheme === "file" || scheme === "vscode-remote" || scheme === "vscode-vfs";
}
