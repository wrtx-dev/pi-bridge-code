/**
 * 会话信息只读面板（`/session`）：打开/复用，不响应交互。
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { renderSessionPanelHtml, type SessionPanelData } from "./session-panel-html";

export class SessionPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;

  constructor(private readonly deps: { getLocale: () => Locale; log: (line: string) => void }) {}

  show(data: SessionPanelData): void {
    const locale = this.deps.getLocale();
    if (this.panel) {
      this.panel.webview.html = renderSessionPanelHtml(data, this.panel.webview.cspSource, locale);
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "piBridge.session",
      `Pi Bridge · ${t(locale, "session.title")}`,
      vscode.ViewColumn.Active,
      { enableScripts: false, retainContextWhenHidden: true },
    );
    this.panel = panel;
    panel.webview.html = renderSessionPanelHtml(data, panel.webview.cspSource, locale);
    panel.onDidDispose(() => {
      this.panel = null;
    });
  }

  close(): void {
    this.panel?.dispose();
    this.panel = null;
  }

  dispose(): void {
    this.close();
  }
}
