/**
 * 系统提示词面板（编辑器区 WebviewPanel，D31）。
 *
 * 只读：数据由宿主还原后整页重渲染；三个动作（复制全文 / 复制 JSON / 刷新）
 * 交给宿主执行。面板保留当前渲染用的数据，供“复制”直接用（刷新才重拉）。
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import type { Locale } from "../../shared/protocol";
import { renderSystemPromptPanelHtml, type SystemPromptPanelData } from "./system-prompt-panel-html";

/** 面板上可触发的动作。 */
export type SystemPromptAction = "copy" | "copy-json" | "refresh";

export interface SystemPromptPanelDeps {
  onAction: (action: SystemPromptAction) => void;
  getLocale: () => Locale;
  log: (line: string) => void;
}

export class SystemPromptPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  /** 当前渲染用的数据（“复制”直接用它，只有“刷新”才重新拉）。 */
  private current: SystemPromptPanelData | null = null;

  constructor(private readonly deps: SystemPromptPanelDeps) {}

  /** 面板当前展示的数据（未打开时为 null）。 */
  get data(): SystemPromptPanelData | null {
    return this.current;
  }

  /** 打开代际（T185）：关闭/重建都会递增，用于丢弃关闭后的迟到刷新。 */
  private generation = 0;

  /** 当前代际号：异步刷新前捕获，回来时不一致则丢弃。 */
  get epoch(): number {
    return this.generation;
  }

  /** 打开或复用面板并渲染数据。 */
  show(data: SystemPromptPanelData): void {
    this.current = data;
    if (this.panel) {
      this.panel.webview.html = this.render(data, this.panel.webview.cspSource);
      this.panel.reveal(undefined, true);
      this.deps.log("[system-prompt-panel] refreshed");
      return;
    }
    this.generation += 1;

    const panel = vscode.window.createWebviewPanel(
      "piBridge.systemPrompt",
      `Pi Bridge · ${t(this.deps.getLocale(), "systemPrompt.title")}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: false, enableFindWidget: true },
    );
    this.panel = panel;
    panel.webview.html = this.render(data, panel.webview.cspSource);

    panel.webview.onDidReceiveMessage(
      (message: unknown) => {
        const payload = message as { type?: unknown; action?: unknown };
        if (payload.type !== "action" || typeof payload.action !== "string") return;
        const allowed = ["copy", "copy-json", "refresh"] as const;
        if (!(allowed as readonly string[]).includes(payload.action)) return;
        this.deps.onAction(payload.action as SystemPromptAction);
      },
      undefined,
      // 不存进实例数组：VS Code 在面板销毁时自动释放这两个订阅（与 history-panel 一致）。
      undefined,
    );

    panel.onDidDispose(
      () => {
        this.panel = null;
        this.current = null;
        this.generation += 1;
        this.deps.log("[system-prompt-panel] closed");
      },
      undefined,
      undefined,
    );
    this.deps.log("[system-prompt-panel] opened");
  }

  close(): void {
    const panel = this.panel;
    this.panel = null;
    this.current = null;
    this.generation += 1;
    panel?.dispose();
  }

  dispose(): void {
    this.close();
  }

  private render(data: SystemPromptPanelData, cspSource: string): string {
    return renderSystemPromptPanelHtml({
      nonce: randomBytes(16).toString("base64"),
      cspSource,
      locale: this.deps.getLocale(),
      data,
    });
  }
}
