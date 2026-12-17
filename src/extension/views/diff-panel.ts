/**
 * 编辑器区 Diff 面板（决策 D13 的第三形态，用于写盘审批）。
 *
 * 复用单个 WebviewPanel；关闭面板**不取消请求**（请求仍在侧边栏队列里，
 * 可再次点「审阅 diff」打开）。决定通过宿主回给 guard 的 select。
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { DialogResponse, Locale } from "../../shared/protocol";
import { renderDiffPanelHtml, type DiffFileView } from "./diff-panel-html";
import { panelMessageMatches } from "./panel-message";

export interface DiffPanelDeps {
  onDecision: (id: string, response: DialogResponse) => void;
  getLocale: () => Locale;
  log: (line: string) => void;
}

export interface DiffPanelRequest {
  id: string;
  title: string;
  toolName: string;
  command: string | null;
  files: DiffFileView[];
  /** 只读快照（审批后回看，F01）：不出现 Apply / Reject / 评论。 */
  readOnly?: boolean;
}

export class DiffPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private currentId: string | null = null;
  /** 当前面板是不是只读快照（F01）：只读时不接受 decision。 */
  private readOnly = false;

  constructor(private readonly deps: DiffPanelDeps) {}

  /** 打开（或复用）面板并渲染当前提案。 */
  show(request: DiffPanelRequest): void {
    this.readOnly = request.readOnly === true;
    if (this.panel) {
      this.panel.title = request.title;
      this.panel.webview.html = this.render(request, this.panel.webview.cspSource);
      this.panel.reveal();
      this.currentId = request.id;
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "piBridge.diff",
      request.title,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel = panel;
    this.currentId = request.id;
    panel.webview.html = this.render(request, panel.webview.cspSource);

    panel.webview.onDidReceiveMessage(
      (message: unknown) => {
        const payload = (
          typeof message === "object" && message !== null ? message : {}
        ) as { type?: unknown; decision?: unknown; comment?: unknown; dialogId?: unknown };
        if (payload.type === "close") {
          // 旧页面迟到的 close 不能关掉新提案（任何消息都必须带当前请求 id）。
          if (!panelMessageMatches(this.currentId, payload)) return;
          // 关闭面板不取消请求：队列保留，侧边栏卡片仍然可以再次打开。
          this.close();
          return;
        }
        if (payload.type !== "decision") return;
        // 消息必须带当前请求 id：面板复用换页时，旧页面的 Apply 绝不能落到新请求上（T138）。
        if (!panelMessageMatches(this.currentId, payload)) {
          this.deps.log("[diff-panel] 忽略不属于当前请求的决定");
          return;
        }
        const id = this.currentId;
        if (!id) return;
        // 只读快照下没有动作行；即使收到迟到的 decision 也不回包，避免误批。
        if (this.readOnly) return;

        const comment = typeof payload.comment === "string" ? payload.comment.trim() : "";
        let response: DialogResponse;
        if (payload.decision === "apply") response = { value: "Apply" };
        else if (payload.decision === "apply-all") response = { value: "Apply all" };
        else if (payload.decision === "reject") {
          // 评论随回包带给 guard，作为模型看到的拒绝原因。
          response = { value: comment ? `Reject: ${comment}` : "Reject" };
        } else response = { cancelled: true };

        this.deps.onDecision(id, response);
        this.close();
      },
      undefined,
    );

    panel.onDidDispose(
      () => {
        this.panel = null;
        this.currentId = null;
        this.deps.log("[diff-panel] closed");
      },
      undefined,
    );
  }

  /** 关闭面板（决定已提交 / 会话结束）。 */
  close(): void {
    const panel = this.panel;
    this.panel = null;
    this.currentId = null;
    panel?.dispose();
  }

  dispose(): void {
    this.close();
  }

  /** 生成带 nonce 与 cspSource 的页面。 */
  private render(request: DiffPanelRequest, cspSource: string): string {
    return renderDiffPanelHtml({
      nonce: randomBytes(16).toString("base64"),
      cspSource,
      locale: this.deps.getLocale(),
      toolName: request.toolName,
      command: request.command,
      files: request.files,
      readOnly: request.readOnly,
      dialogId: request.id,
    });
  }
}
