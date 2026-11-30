/**
 * 扩展入口。
 *
 * 这里只做三件事：注册、计时、登记 dispose。任何会阻塞的 I/O
 * （探测 pi、启动子进程、读 webview 产物）都必须发生在首次交互之后。
 */
import type * as vscode from "vscode";
import { PiBridgeHost } from "./host";

let host: PiBridgeHost | null = null;

/**
 * 激活扩展。
 *
 * @param context 扩展上下文；所有 disposable 都登记在 host 里统一释放
 */
export function activate(context: vscode.ExtensionContext): void {
  const startedAt = performance.now();
  host = new PiBridgeHost(context);
  context.subscriptions.push(host);
  host.initialize();
  host.reportActivation(performance.now() - startedAt);
}

/** 释放子进程与监听器；VS Code 关闭窗口时等待它完成。 */
export async function deactivate(): Promise<void> {
  await host?.dispose();
  host = null;
}
