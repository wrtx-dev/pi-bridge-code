/**
 * 历史 / fork 面板（编辑器区 WebviewPanel）。
 *
 * 数据由宿主计算后整页重渲染（面板只做展示与转发动作）；关闭面板不影响会话。
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { renderHistoryPanelHtml, type HistoryPanelData } from "./history-panel-html";

export type HistoryActionName = "rename" | "fork" | "clone" | "export" | "compact";

export interface HistoryPanelAction {
  action: HistoryActionName | "open-session";
  value: string;
  entryId: string;
  file: string;
}

export interface HistoryPanelDeps {
  onAction: (action: HistoryPanelAction) => void;
  getLocale: () => Locale;
  log: (line: string) => void;
}

export class HistoryPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private data: HistoryPanelData | null = null;

  constructor(private readonly deps: HistoryPanelDeps) {}

  /** 面板是否打开（用于动作后决定是否刷新）。 */
  get visible(): boolean {
    return this.panel !== null;
  }

  /** 打开或复用面板并渲染最新数据。 */
  show(data: HistoryPanelData): void {
    this.data = data;
    if (this.panel) {
      this.panel.webview.html = this.render(data, this.panel.webview.cspSource);
      this.panel.reveal();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "piBridge.history",
      `Pi Bridge · ${t(this.deps.getLocale(), "history.title")}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel = panel;
    panel.webview.html = this.render(data, panel.webview.cspSource);

    panel.webview.onDidReceiveMessage(
      (message: unknown) => {
        const payload = message as {
          type?: unknown;
          action?: unknown;
          value?: unknown;
          entryId?: unknown;
          file?: unknown;
        };
        if (payload.type !== "action" || typeof payload.action !== "string") return;
        const allowed = ["rename", "fork", "clone", "export", "compact", "open-session"] as const;
        if (!(allowed as readonly string[]).includes(payload.action)) return;
        this.deps.onAction({
          action: payload.action as HistoryPanelAction["action"],
          value: typeof payload.value === "string" ? payload.value : "",
          entryId: typeof payload.entryId === "string" ? payload.entryId : "",
          file: typeof payload.file === "string" ? payload.file : "",
        });
      },
      undefined,
    );

    panel.onDidDispose(
      () => {
        this.panel = null;
        this.deps.log("[history-panel] closed");
      },
      undefined,
    );
  }

  /** 打开时刷新；关闭时静默丢弃（下次打开会重新拉数据）。 */
  refresh(data: HistoryPanelData): void {
    if (!this.panel) return;
    this.show(data);
  }

  close(): void {
    const panel = this.panel;
    this.panel = null;
    this.data = null;
    panel?.dispose();
  }

  dispose(): void {
    this.close();
  }

  private render(data: HistoryPanelData, cspSource: string): string {
    return renderHistoryPanelHtml({
      nonce: randomBytes(16).toString("base64"),
      cspSource,
      locale: this.deps.getLocale(),
      data,
    });
  }
}
