/**
 * 侧边栏 WebviewView：加载 webview 产物、做消息桥接、按帧合并补丁。
 *
 * webview 可以被随时销毁重建（侧边栏隐藏、拖到别处），所以：
 * - 业务状态不放在 webview（铁律 14）
 * - 每次 `webview/ready` 或重新可见都重放快照
 * - 补丁在宿主侧按 16ms 合并，postMessage 不超过每帧一次（performance.md §1.6）
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as vscode from "vscode";
import type {
  ComposerPill,
  HostToWebview,
  PromptMode,
  ThinkingLevel,
  TranscriptOp,
  WebviewToHost,
} from "../../shared/protocol";
import { t } from "../../shared/i18n";
import type { SessionViewModel } from "../core/session-view-model";

/** 合并窗口：一帧的时间，够把一轮 delta 聚成一次 postMessage。 */
const FLUSH_INTERVAL_MS = 16;

export interface SidebarHandlers {
  onMessage(message: WebviewToHost): void;
}

export class SidebarViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewType = "piBridge.chat";

  private view: vscode.WebviewView | null = null;
  private rawHtml: string | null = null;
  private pendingOps: TranscriptOp[] = [];
  private stateDirty = true;
  /** 消息补丁的单调序号（webview 用来发现跳号）。 */
  private transcriptRev = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: () => void;
  private readonly disposables: vscode.Disposable[] = [];
  private vm: SessionViewModel;

  constructor(
    private readonly extensionUri: vscode.Uri,
    vm: SessionViewModel,
    private readonly handlers: SidebarHandlers,
    private readonly log: (line: string) => void,
  ) {
    this.vm = vm;
    this.unsubscribe = this.subscribeVm();
  }

  /** 切换到另一个会话的 VM（多会话 LRU 切换时由宿主调用）。 */
  setViewModel(vm: SessionViewModel): void {
    if (this.vm === vm) return;
    this.unsubscribe();
    this.vm = vm;
    this.unsubscribe = this.subscribeVm();
    this.pendingOps = [];
    this.stateDirty = true;
    this.postSnapshot();
  }

  /** 订阅当前 VM 的增量补丁，并按帧合并。 */
  private subscribeVm(): () => void {
    return this.vm.onChange((change) => {
      this.updateViewMeta();
      for (const op of change.ops) {
        // reset 会作废之前的增量，直接丢掉前面的补丁。
        if (op.kind === "reset") this.pendingOps = [];
        this.pendingOps.push(op);
      }
      this.stateDirty = this.stateDirty || change.stateChanged;
      this.scheduleFlush();
    });
  }

  /** 视图第一次可见时由 VS Code 调用。 */
  async resolveWebviewView(webviewView: vscode.WebviewView): Promise<void> {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "webview")],
    };

    this.disposables.push(
      webviewView.webview.onDidReceiveMessage((message: unknown) => {
        const parsed = parseWebviewMessage(message);
        if (!parsed) {
          this.log(`[webview] 忽略无法识别的消息: ${JSON.stringify(message).slice(0, 200)}`);
          return;
        }
        // ready 与 resync 都表示"给我一份完整快照"：后者由补丁跳号/越界触发。
        if (parsed.kind === "webview/ready" || parsed.kind === "webview/resync") {
          this.postSnapshot();
          return;
        }
        this.handlers.onMessage(parsed);
      }),
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) this.postSnapshot();
      }),
      webviewView.onDidDispose(() => {
        this.view = null;
      }),
    );

    // 先同步塞一个带 CSP 的骨架：VS Code 在 html 为空时会告警
    // "created a webview without a content security policy"（真实内容随后替换）。
    webviewView.webview.html = loadingHtml(webviewView.webview);

    this.updateViewMeta();

    try {
      webviewView.webview.html = await this.renderHtml(webviewView.webview);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.log(`[webview] 加载产物失败: ${text}`);
      // 构建产物缺失是可诊断的明确错误，不用空白页糊过去。
      webviewView.webview.html = `<!doctype html><html><body style="font-family:var(--vscode-font-family);padding:16px">
        <h3>Pi Bridge 的 webview 产物缺失</h3><p>先运行 <code>npm run build</code> 再重载窗口。</p><pre>${escapeHtml(text)}</pre></body></html>`;
    }
  }

  /**
   * 视图标题栏只放动作图标（Cline 同款：view name 为空，避免出现 ": 会话名"）。
   * 会话名由 webview 内的 SessionHeader 显示；这里只维护待处理 badge。
   */
  private updateViewMeta(): void {
    if (!this.view) return;
    const state = this.vm.getState();
    const pending = state.dialogs.length;
    this.view.badge = pending > 0 ? { value: pending, tooltip: t(state.locale, "dialog.pending", { count: pending }) } : undefined;
  }

  /** 向 webview 发消息；视图不可见时静默丢弃（状态仍在宿主，下次快照重放）。 */
  post(message: HostToWebview): void {
    void this.view?.webview.postMessage(message);
  }

  /** 整份重放：状态 + 消息树。用于首帧、重新可见、webview 重建。 */
  postSnapshot(): void {
    if (!this.view) return;
    const snapshot = this.vm.snapshot();
    this.pendingOps = [];
    this.stateDirty = false;
    this.post({ kind: "state", state: snapshot.state });
    this.postTranscript([{ kind: "reset", nodes: [...snapshot.messages] }]);
  }

  /** 发一次消息补丁；`rev` 单调递增，webview 用它发现丢失。 */
  private postTranscript(ops: TranscriptOp[]): void {
    this.transcriptRev += 1;
    this.post({ kind: "transcript", ops, rev: this.transcriptRev });
  }

  /** 把状态变更和消息补丁在 16ms 窗口内合并成一次发送。 */
  private scheduleFlush(): void {
    if (this.flushTimer !== null || !this.view) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (!this.view) return;
      if (this.stateDirty) {
        this.post({ kind: "state", state: this.vm.getState() });
        this.stateDirty = false;
      }
      if (this.pendingOps.length > 0) {
        this.postTranscript(this.pendingOps);
        this.pendingOps = [];
      }
    }, FLUSH_INTERVAL_MS);
  }

  /**
   * 读取 Vite 产物并注入 nonce 与 webview URI。
   *
   * 缓存的是原始 HTML 而不是成品：每次创建 webview 都应该拿到新的 nonce。
   */
  private async renderHtml(webview: vscode.Webview): Promise<string> {
    if (this.rawHtml === null) {
      const htmlPath = vscode.Uri.joinPath(this.extensionUri, "dist", "webview", "index.html");
      this.rawHtml = await readFile(htmlPath.fsPath, "utf8");
    }
    const nonce = randomBytes(16).toString("base64");
    const assetsRoot = vscode.Uri.joinPath(this.extensionUri, "dist", "webview");

    return this.rawHtml
      .replaceAll("{{NONCE}}", nonce)
      .replaceAll("{{CSP_SOURCE}}", webview.cspSource)
      // 相对路径在 vscode-webview:// 下必须换成 asWebviewUri 生成的绝对 URI。
      .replace(/(src|href)="\.\/([^"]+)"/g, (_match, attr: string, path: string) => {
        const uri = webview.asWebviewUri(vscode.Uri.joinPath(assetsRoot, ...path.split("/")));
        return `${attr}="${uri.toString()}"`;
      });
  }

  dispose(): void {
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.unsubscribe();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.view = null;
  }
}

/** 首帧骨架：带 CSP 与主题底色，避免加载产物前出现无 CSP 的空白页。 */
function loadingHtml(webview: vscode.Webview): string {
  const nonce = randomBytes(16).toString("base64");
  return `<!doctype html><html><head><meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<style>body{margin:0;padding:12px;font-family:var(--vscode-font-family);color:var(--vscode-descriptionForeground);background:var(--vscode-sideBar-background);font-size:12px}</style>
</head><body>Pi Bridge…</body></html>`;
}

/** 校验来自 webview 的消息；只接受协议里的 kind，其余丢弃并记日志。 */
/** 导出给测试：新增 WebviewToHost 种类时，白名单必须同步（否则宿主静默丢消息）。 */
export function parseWebviewMessage(message: unknown): WebviewToHost | null {
  if (typeof message !== "object" || message === null) return null;
  const obj = message as Record<string, unknown>;
  switch (obj.kind) {
    case "webview/ready":
      return { kind: "webview/ready" };
    case "webview/resync":
      return { kind: "webview/resync" };
    case "prompt": {
      if (typeof obj.text !== "string") return null;
      const mode: PromptMode = obj.mode === "steer" || obj.mode === "followUp" ? obj.mode : "send";
      return { kind: "prompt", text: obj.text, pills: parsePills(obj.pills), mode };
    }
    case "abort":
      return { kind: "abort" };
    case "completion/request": {
      if (typeof obj.requestId !== "string" || typeof obj.query !== "string") return null;
      if (obj.completionKind !== "file" && obj.completionKind !== "command") return null;
      return {
        kind: "completion/request",
        requestId: obj.requestId,
        completionKind: obj.completionKind,
        query: obj.query,
      };
    }
    case "set-model": {
      if (typeof obj.provider !== "string" || typeof obj.modelId !== "string") return null;
      return { kind: "set-model", provider: obj.provider, modelId: obj.modelId };
    }
    case "approval/mode":
      if (
        (obj.key !== "write" && obj.key !== "bash" && obj.key !== "other") ||
        typeof obj.value !== "string"
      ) {
        return null;
      }
      return { kind: "approval/mode", key: obj.key, value: obj.value };
    case "tool/thumbnail/request":
      return typeof obj.requestId === "string" && typeof obj.path === "string"
        ? { kind: "tool/thumbnail/request", requestId: obj.requestId, path: obj.path }
        : null;
    case "tool/open-diff":
      return typeof obj.toolCallId === "string" ? { kind: "tool/open-diff", toolCallId: obj.toolCallId } : null;
    case "queue/clear":
      return { kind: "queue/clear" };
    case "agent/action": {
      const action = obj.action;
      const allowed = ["cancel", "resend"] as const;
      return typeof action === "string" &&
        (allowed as readonly string[]).includes(action) &&
        typeof obj.toolCallId === "string"
        ? { kind: "agent/action", action: action as (typeof allowed)[number], toolCallId: obj.toolCallId }
        : null;
    }
    case "goal/control": {
      const action = obj.action;
      const allowed = ["stop", "pause", "resume"] as const;
      return typeof action === "string" && (allowed as readonly string[]).includes(action)
        ? { kind: "goal/control", action: action as (typeof allowed)[number] }
        : null;
    }
    case "retry/abort":
      return { kind: "retry/abort" };
    case "session/open":
      return typeof obj.file === "string" ? { kind: "session/open", file: obj.file } : null;
    case "composer/attach":
      return { kind: "composer/attach" };
    case "link/open":
      return typeof obj.url === "string" ? { kind: "link/open", url: obj.url } : null;
    case "set-thinking": {
      const level = obj.level;
      const allowed = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
      return typeof level === "string" && (allowed as readonly string[]).includes(level)
        ? { kind: "set-thinking", level: level as ThinkingLevel }
        : null;
    }
    case "dialog/dismiss":
      return typeof obj.id === "string" ? { kind: "dialog/dismiss", id: obj.id } : null;
    case "dialog/open-editor":
      return typeof obj.id === "string" ? { kind: "dialog/open-editor", id: obj.id } : null;
    case "dialog/open-diff":
      return typeof obj.id === "string" ? { kind: "dialog/open-diff", id: obj.id } : null;
    case "dialog/respond": {
      const response = obj.response;
      if (typeof obj.id !== "string" || typeof response !== "object" || response === null) return null;
      const value = response as Record<string, unknown>;
      if (value.cancelled === true) return { kind: "dialog/respond", id: obj.id, response: { cancelled: true } };
      if (typeof value.confirmed === "boolean") {
        return { kind: "dialog/respond", id: obj.id, response: { confirmed: value.confirmed } };
      }
      if (typeof value.value === "string") {
        return { kind: "dialog/respond", id: obj.id, response: { value: value.value } };
      }
      return null;
    }
    case "action": {
      const action = obj.action;
      const allowed = [
        "detect",
        "new-session",
        "restart",
        "open-output",
        "open-settings",
        "revert",
        "trust",
        "open-history",
        "open-settings-panel",
      ] as const;
      return typeof action === "string" && (allowed as readonly string[]).includes(action)
        ? { kind: "action", action: action as (typeof allowed)[number] }
        : null;
    }
    default:
      return null;
  }
}

/** 校验来自 webview 的 pill 数组；非法项直接丢弃，不让宿主拿到坏数据。 */
function parsePills(value: unknown): ComposerPill[] {
  if (!Array.isArray(value)) return [];
  const pills: ComposerPill[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const pill = entry as Record<string, unknown>;
    if (typeof pill.id !== "string") continue;
    if (pill.kind === "selection") {
      if (
        typeof pill.path === "string" &&
        typeof pill.code === "string" &&
        typeof pill.startLine === "number" &&
        typeof pill.endLine === "number" &&
        typeof pill.language === "string" &&
        typeof pill.label === "string"
      ) {
        pills.push({
          id: pill.id,
          kind: "selection",
          path: pill.path,
          startLine: pill.startLine,
          endLine: pill.endLine,
          language: pill.language,
          code: pill.code,
          label: pill.label,
        });
      }
      continue;
    }
    if (pill.kind === "image") {
      if (
        typeof pill.mimeType === "string" &&
        typeof pill.data === "string" &&
        typeof pill.name === "string" &&
        typeof pill.bytes === "number"
      ) {
        pills.push({
          id: pill.id,
          kind: "image",
          mimeType: pill.mimeType,
          data: pill.data,
          name: pill.name,
          bytes: pill.bytes,
        });
      }
    }
  }
  return pills;
}

/** 把构建错误里的尖括号转义掉，避免破坏 HTML。 */
function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char] ?? char);
}
