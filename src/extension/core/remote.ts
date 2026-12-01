/**
 * 远程工作区（SSH / devcontainer / Codespaces）的形态判断。
 *
 * 扩展声明 `extensionKind: ["workspace"]`，所以在远程工作区里跑在**远端**扩展宿主：
 * spawn、HOME、globalStorage、git、ps 全是远端视角，不需要另一套逻辑
 * （`docs/architecture.md §3.4`）。
 *
 * 唯一需要分支的是“把文件交给客户端应用打开”——远端路径客户端访问不到。
 */

/** `vscode.env.remoteName` 在本地工作区是 undefined（或 `"none"`）。 */
export function isRemoteWorkspace(remoteName: string | undefined | null): boolean {
  if (typeof remoteName !== "string") return false;
  const name = remoteName.trim();
  return name.length > 0 && name.toLowerCase() !== "none";
}

/**
 * 产物（导出的 HTML 等）该怎么做：
 * - `open`：交给系统默认应用（本地工作区）
 * - `reveal`：在资源管理器里定位，并把路径交给用户复制（远端）
 */
export function exportOpenBehavior(remoteName: string | undefined | null): "open" | "reveal" {
  return isRemoteWorkspace(remoteName) ? "reveal" : "open";
}

/** 状态抽屉「环境」行要显示的文本；本地返回 `null` 交给 i18n。 */
export function remoteLabel(remoteName: string | undefined | null): string | null {
  if (!isRemoteWorkspace(remoteName)) return null;
  return (remoteName ?? "").trim();
}
