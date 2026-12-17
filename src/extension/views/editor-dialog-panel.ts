/**
 * `editor` 交互的编辑器区面板（决策 D13 的第三形态）。
 *
 * 复用单个 WebviewPanel：`editor` 请求是 FIFO 队首，同一时刻只会有它。
 * 关闭面板**不取消请求**（docs/ui-and-state.md §4.6）：草稿留在宿主，
 * 侧边栏卡片可以再次打开同一请求。
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import type { DialogRequest, Locale } from "../../shared/protocol";
import { panelMessageMatches, scriptJson } from "./panel-message";

type EditorRequest = Extract<DialogRequest, { method: "editor" }>;

export interface EditorDialogPanelDeps {
  onRespond: (id: string, value: string) => void;
  onCancel: (id: string) => void;
  getLocale: () => Locale;
  log: (line: string) => void;
}

export class EditorDialogPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | null = null;
  private current: { id: string; draft: string } | null = null;

  constructor(private readonly deps: EditorDialogPanelDeps) {}

  /** 打开（或重新聚焦）面板；同一个请求复用宿主侧草稿。 */
  open(request: EditorRequest): void {
    const sameRequest = this.current?.id === request.id;
    if (!sameRequest) {
      this.current = { id: request.id, draft: request.prefill ?? "" };
    }
    const draft = this.current?.draft ?? "";
    if (this.panel) {
      this.panel.title = request.title;
      // 同一请求且面板还活着：只聚焦，不重写 html（否则会把用户正在写的内容退回旧草稿，T160）。
      if (!sameRequest) {
        this.panel.webview.html = this.renderHtml(request, draft);
      }
      this.panel.reveal();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "piBridge.editorDialog",
      request.title,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    this.panel = panel;
    panel.webview.html = this.renderHtml(request, draft);

    panel.webview.onDidReceiveMessage(
      (message: unknown) => {
        const payload = (
          typeof message === "object" && message !== null ? message : {}
        ) as { type?: unknown; value?: unknown; dialogId?: unknown };
        // 消息必须带当前请求 id：旧页面的提交/取消不能落到新请求上（T138）。
        if (!panelMessageMatches(this.current?.id ?? null, payload)) return;
        const id = this.current?.id;
        if (!id) return;
        // 草稿同步（T160）：面板关闭后重开能从最新内容继续，而不是退回 prefill。
        if (payload.type === "draft" && typeof payload.value === "string") {
          this.current = { id, draft: payload.value };
          return;
        }
        if (payload.type === "submit" && typeof payload.value === "string") {
          this.deps.onRespond(id, payload.value);
          this.close();
          return;
        }
        if (payload.type === "cancel") {
          this.deps.onCancel(id);
          this.close();
        }
      },
      undefined,
    );

    panel.onDidDispose(
      () => {
        // 关闭面板不取消请求：草稿与队列都保留，用户可以再次打开。
        this.panel = null;
        this.deps.log("[editor-panel] closed; request kept in queue");
      },
      undefined,
    );
  }

  /** 关闭面板（请求已被回答 / 会话结束）。 */
  close(): void {
    const panel = this.panel;
    this.panel = null;
    this.current = null;
    panel?.dispose();
  }

  dispose(): void {
    this.close();
  }

  /** 面板 HTML：等宽编辑区 + 固定底部动作；CSP 只放行 nonce 脚本。 */
  private renderHtml(request: EditorRequest, prefill: string): string {
    const nonce = randomBytes(16).toString("base64");
    const locale = this.deps.getLocale();
    return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>
  body { margin: 0; padding: 10px 12px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); display: flex; flex-direction: column; height: 100vh; box-sizing: border-box; gap: 8px; }
  .title { font-size: 12px; color: var(--vscode-descriptionForeground); }
  textarea { flex: 1 1 auto; width: 100%; box-sizing: border-box; resize: none; padding: 8px; border-radius: 4px; border: 1px solid var(--vscode-input-border, transparent); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size, 13px); }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); }
  footer { display: flex; justify-content: flex-end; gap: 8px; }
  button { padding: 3px 12px; border: none; border-radius: 2px; cursor: pointer; font-size: 12px; user-select: none; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
</style>
</head>
<body>
<div class="title">${escapeHtml(request.title)}</div>
<textarea id="value" spellcheck="false">${escapeHtml(prefill)}</textarea>
<footer>
  <button id="cancel">${escapeHtml(t(locale, "dialog.select.cancel"))}</button>
  <button id="submit" class="primary">${escapeHtml(t(locale, "dialog.editor.submit"))} (⌘/Ctrl+Enter)</button>
</footer>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const dialogId = ${scriptJson(request.id)};
  const value = document.getElementById("value");
  const submit = () => vscode.postMessage({ type: "submit", dialogId, value: value.value });
  value.addEventListener("input", () => vscode.postMessage({ type: "draft", dialogId, value: value.value }));
  document.getElementById("submit").addEventListener("click", submit);
  document.getElementById("cancel").addEventListener("click", () => vscode.postMessage({ type: "cancel", dialogId }));
  window.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") { event.preventDefault(); vscode.postMessage({ type: "cancel", dialogId }); }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); }
  });
  value.focus();
</script>
</body>
</html>`;
  }
}

/** 面板 HTML 里的文本必须转义，避免扩展标题把标签注入进来。 */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[char] ?? char;
  });
}
