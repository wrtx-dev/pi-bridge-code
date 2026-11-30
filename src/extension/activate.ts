/**
 * 扩展入口。
 *
 * 这里只做三件事：注册、计时、登记 dispose。任何会阻塞的 I/O
 * （探测 pi、启动子进程、读 webview 产物）都必须发生在首次交互之后。
 */
import type * as vscode from "vscode";
import { createDiagnosticLogger, type DiagnosticLogger } from "./diagnostics";
import { PiBridgeHost } from "./host";

let host: PiBridgeHost | null = null;
let diagnosticLog: DiagnosticLogger | null = null;

/**
 * 激活扩展。
 *
 * @param context 扩展上下文；所有 disposable 都登记在 host 里统一释放
 */
export function activate(context: vscode.ExtensionContext): void {
  const startedAt = performance.now();
  diagnosticLog = createDiagnosticLogger(context.globalStorageUri.fsPath);
  diagnosticLog("activate:start");
  try {
    host = new PiBridgeHost(context);
    context.subscriptions.push(host);
    host.initialize();
    const elapsedMs = performance.now() - startedAt;
    host.reportActivation(elapsedMs);
    diagnosticLog("activate:ready", { elapsedMs });
  } catch (error) {
    diagnosticLog("activate:error", { error: error instanceof Error ? error.stack ?? error.message : String(error) });
    throw error;
  }
}

/** 释放子进程与监听器；VS Code 关闭窗口时等待它完成。 */
export async function deactivate(): Promise<void> {
  diagnosticLog?.("deactivate:start");
  await host?.dispose();
  host = null;
  diagnosticLog?.("deactivate:complete");
  diagnosticLog = null;
}
