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

/** 未就绪时最多排队多少条宿主 → webview 消息（防止视图永不开时无限积累）。 */
const MAX_PENDING_POSTS = 50;

/** 未就绪时最多保留多少条 transcript 补丁（超出即丢弃全部并置 snapshotNeeded，由整份快照补齐）。 */
const MAX_PENDING_OPS = 200;

export interface SidebarHandlers {
  onMessage(message: WebviewToHost): void;
}

export class SidebarViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewType = "piBridge.chat";

  private view: vscode.WebviewView | null = null;
  private rawHtml: string | null = null;
  private pendingOps: TranscriptOp[] = [];
  private stateDirty = true;
  /** webview 是否已经发过 ready：之前 postMessage 会被丢掉（脚本还没监听）。 */
  private webviewReady = false;
  /** 视图还不存在时的待发消息：等内容就绪后按序补发（输入框追加/pill/mention 等）。 */
  private pendingPosts: HostToWebview[] = [];
  /** "重新可见但无 ready" 的延迟提示；同一视图只保留一个。 */
  private visibilityTimer: ReturnType<typeof setTimeout> | null = null;
  /** 补丁被截断后需要整份快照（见 pendingOps 上限）。 */
  private snapshotNeeded = false;
  /** 消息补丁的单调序号（webview 用来发现跳号）。 */
  private transcriptRev = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: () => void;
  /** 是否已 dispose：之后再来的入口调用直接丢弃。 */
  private disposed = false;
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
    if (this.disposed || this.vm === vm) return;
    this.unsubscribe();
    this.vm = vm;
    this.unsubscribe = this.subscribeVm();
    this.pendingOps = [];
    // 排队中的输入框消息属于旧会话（可能是整段选区）：不能补发到新会话里。
    if (this.pendingPosts.length > 0) {
      this.log(`[webview] 切换会话，丢弃 ${this.pendingPosts.length} 条待发消息`);
    }
    this.pendingPosts = [];
    this.stateDirty = true;
    // 新 VM 的待处理对话框数可能不同：切 VM 时同步 badge（T236）。
    this.updateViewMeta();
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
      // 视图一直不打开时补丁会无限涨（长流式回答数千条）：丢弃全部并置 snapshotNeeded，
      // flush 时改发整份快照（它的 reset 不依赖 rev），避免残缺补丁造成错位。
      if (this.pendingOps.length > MAX_PENDING_OPS) {
        // 丢掉的补丁会让 rev 与实际内容错位（webview 只查跳号）：改为"需要整份快照"，
        // flush 时直接 postSnapshot（它的 reset 不看 rev），不发送残缺补丁。
        this.pendingOps = [];
        this.snapshotNeeded = true;
      }
      this.stateDirty = this.stateDirty || change.stateChanged;
      this.scheduleFlush();
    });
  }

  /** 视图第一次可见时由 VS Code 调用。 */
  async resolveWebviewView(webviewView: vscode.WebviewView): Promise<void> {
    if (this.disposed) return;
    // 重新 resolve 前释放旧视图的订阅，否则每次 Reload Webviews 都累积（T173）。
    this.disposeViewSubscriptions();
    // 新的 webview 文档在它自己发 `webview/ready` 之前不接收消息：
    // Reload Webviews / 再次 resolve 都有这个窗口，必须先复位。
    this.webviewReady = false;
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "webview")],
    };

    this.disposables.push(
      webviewView.webview.onDidReceiveMessage((message: unknown) => {
        // 重新 resolve 后旧文档仍可能发消息：只有当前视图的才算数。
        if (this.view !== webviewView) return;
        const parsed = parseWebviewMessage(message);
        if (!parsed) {
          this.log(`[webview] 忽略无法识别的消息: ${JSON.stringify(message).slice(0, 200)}`);
          return;
        }
        // ready 与 resync 都表示"给我一份完整快照"：后者由补丁跳号/越界触发。
        if (parsed.kind === "webview/ready" || parsed.kind === "webview/resync") {
          this.webviewReady = true;
          this.postSnapshot();
          this.flushPendingPosts();
          return;
        }
        this.handlers.onMessage(parsed);
      }),
      webviewView.onDidChangeVisibility(() => {
        if (this.view !== webviewView) return;
        if (webviewView.visible) {
          this.postSnapshot();
          // 正常情况下隐藏会销毁 webview 文档、显示时重发 ready；若宿主没有重建，
          // 队列会一直压着。给一条可诊断的日志，而不是悄悄丢在 50 条上限里。
          if (!this.webviewReady && this.pendingPosts.length > 0) this.scheduleVisibilityNote(webviewView);
        }
        // 隐藏后 webview 脚本会被销毁（retainContextWhenHidden: false），
        // 下次显示会重新发 ready；在此之前 postMessage 全会被丢掉。
        else this.webviewReady = false;
      }),
      webviewView.onDidDispose(() => {
        if (this.view !== webviewView) return;
        this.view = null;
        this.webviewReady = false;
        if (this.visibilityTimer !== null) {
          clearTimeout(this.visibilityTimer);
          this.visibilityTimer = null;
        }
        // 视图 dispose 后这些监听不再有用：释放掉（T173）。
        this.disposeViewSubscriptions();
      }),
    );

    // 先同步塞一个带 CSP 的骨架：VS Code 在 html 为空时会告警
    // "created a webview without a content security policy"（真实内容随后替换）。
    webviewView.webview.html = loadingHtml(webviewView.webview);

    this.updateViewMeta();

    try {
      const html = await this.renderHtml(webviewView.webview);
      // 等待期间可能已 dispose 或又 resolve 了新视图：不要再写旧 webview。
      if (this.disposed || this.view !== webviewView) return;
      webviewView.webview.html = html;
    } catch (error) {
      if (this.disposed || this.view !== webviewView) return;
      const text = error instanceof Error ? error.message : String(error);
      this.log(`[webview] 加载产物失败: ${text}`);
      // 构建产物缺失是可诊断的明确错误，不用空白页糊过去。
      webviewView.webview.html = `<!doctype html><html><head><meta charset="UTF-8" /><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webviewView.webview.cspSource} 'unsafe-inline';" /></head><body style="font-family:var(--vscode-font-family);padding:16px">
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
    // webview 销毁时 postMessage 会 reject；吞掉避免未处理拒绝（T173）。
    void this.view?.webview.postMessage(message).then(undefined, () => undefined);
  }

  /**
   * 往输入框追加文本（不发送）。
   *
   * 视图还没就绪（从未打开、刚重建、脚本未 ready）时先缓存：
   * `@pi` 的「在 Pi Bridge 中继续」可能在侧边栏从未打开过的情况下被点击，
   * 直接 `post` 会静默丢掉用户那句话。
   */
  appendComposer(text: string): void {
    const value = text.trim();
    if (!value) return;
    this.postWhenReady({ kind: "composer/append", text: value });
  }

  /**
   * 发送一条宿主 → webview 消息；webview 未 ready 时排队。
   *
   * 适用于"触发者可能先于视图存在"的消息（编辑器入口、命令面板、Copilot 按钮）；
   * 状态补丁不走这里 —— 它们由快照重放兜底。
   */
  postWhenReady(message: HostToWebview): void {
    if (this.disposed) return;
    if (this.view && this.webviewReady) {
      this.post(message);
      return;
    }
    // 连续追加合并成一条：ready 后一次插入，光标不会跳两次。
    const last = this.pendingPosts[this.pendingPosts.length - 1];
    if (message.kind === "composer/append" && last?.kind === "composer/append") {
      this.pendingPosts[this.pendingPosts.length - 1] = { kind: "composer/append", text: `${last.text}\n\n${message.text}` };
      return;
    }
    // 视图始终没打开时队列不能无限涨：丢最旧的并记一行（pill 里是整段选区代码）。
    if (this.pendingPosts.length >= MAX_PENDING_POSTS) {
      this.pendingPosts.shift();
      this.log(`[webview] 待发消息超过 ${MAX_PENDING_POSTS} 条，丢弃最早一条`);
    }
    this.pendingPosts.push(message);
  }

  /** 重新可见但迟迟没有 ready：2s 后记一条可诊断日志（同一视图只保留一个定时器）。 */
  private scheduleVisibilityNote(webviewView: vscode.WebviewView): void {
    if (this.visibilityTimer !== null) clearTimeout(this.visibilityTimer);
    this.visibilityTimer = setTimeout(() => {
      this.visibilityTimer = null;
      if (this.view !== webviewView) return;
      if (!this.webviewReady && this.pendingPosts.length > 0) {
        this.log(`[webview] 重新可见后 2s 仍无 ready，${this.pendingPosts.length} 条待发消息可能不会送达`);
      }
    }, 2_000);
  }

  /** ready 之后把排队的消息按序补发。 */
  private flushPendingPosts(): void {
    const queued = this.pendingPosts.splice(0);
    for (const message of queued) this.post(message);
  }

  /** 整份重放：状态 + 消息树。用于首帧、重新可见、webview 重建。 */
  postSnapshot(): void {
    if (!this.view) return;
    // 已经整份重放过，就不再需要"补丁被截断"的标记。
    this.snapshotNeeded = false;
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
      if (this.snapshotNeeded) {
        this.snapshotNeeded = false;
        this.postSnapshot();
        return;
      }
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
      // 按当前 locale 写 html lang（错误页/读屏发音用，T244）；兼容属性顺序/缺失 lang。
      .replace(/<html\b([^>]*)>/i, (_match, attrs: string) => {
        const locale = this.vm.getState().locale;
        const langAttr = /(?:^|\s)lang\s*=\s*("|')[^"']*\1/i;
        const nextAttrs = langAttr.test(attrs)
          ? attrs.replace(langAttr, (match) => match.replace(/("|')[^"']*\1/, `"${locale}"`))
          : ` lang="${locale}"${attrs}`;
        return `<html${nextAttrs}>`;
      })
      .replaceAll("{{NONCE}}", nonce)
      .replaceAll("{{CSP_SOURCE}}", webview.cspSource)
      // 相对路径在 vscode-webview:// 下必须换成 asWebviewUri 生成的绝对 URI。
      .replace(/(src|href)="\.\/([^"]+)"/g, (_match, attr: string, path: string) => {
        const uri = webview.asWebviewUri(vscode.Uri.joinPath(assetsRoot, ...path.split("/")));
        return `${attr}="${uri.toString()}"`;
      });
  }

  /** 释放当前视图的事件订阅（重新 resolve 或视图 dispose 时调用，T173）。 */
  private disposeViewSubscriptions(): void {
    for (const disposable of this.disposables.splice(0)) disposable.dispose();
  }

  dispose(): void {
    this.disposed = true;
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.visibilityTimer !== null) clearTimeout(this.visibilityTimer);
    this.visibilityTimer = null;
    this.unsubscribe();
    this.disposeViewSubscriptions();
    this.view = null;
    this.webviewReady = false;
    // 排队消息属于已经结束的窗口：不能留给下一次激活（文本会串到别的会话）。
    this.pendingPosts = [];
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
    case "dialog/drawer-height": {
      const height = typeof obj.height === "number" && Number.isFinite(obj.height) ? obj.height : null;
      return height === null ? null : { kind: "dialog/drawer-height", height };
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
