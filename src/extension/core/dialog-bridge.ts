/**
 * 扩展交互桥：把 pi 扩展的 `extension_ui_request` 变成 UI 队列与回包。
 *
 * 硬约束（docs/rpc-adapter.md §5.4、§11 铁律 9）：
 * - 阻塞方法必须回包，`id` 原样回传；
 * - 交互 FIFO 串行，任何时刻只有一个等待用户；
 * - 队列存在 extension host，webview 隐藏不丢包；
 * - 进程退出 / 运行中止时对全部 pending 回 `{cancelled:true}`。
 */
import {
  PROPOSAL_TITLE_PREFIX,
  type DialogRequest,
  type DialogResponse,
  type Locale,
  type Notice,
  type ProposalSummary,
} from "../../shared/protocol";
import { t } from "../../shared/i18n";
import type { ClockPort } from "../ports/clock";
import { asObject, type ExtensionUiRequestRecord } from "../rpc/records";
import { decodeAskForm } from "../../shared/ask-form";
import { parseMultiSelectRequest } from "../../shared/multi-select";
import type { SessionViewModel } from "./session-view-model";

/** 交互桥依赖的宿主能力；用端口注入便于单测（不 import vscode）。 */
export interface DialogBridgePorts {
  clock: ClockPort;
  /** 取当前语言（getter：语言设置可随时变）。 */
  getLocale: () => Locale;
  /** 回包通道；进程已退出时实现方自行忽略。 */
  sendResponse(id: string, response: DialogResponse): void;
  /** 展示 VS Code 通知（`notify` 方法）。 */
  notify(level: Notice["level"], text: string): void;
  /** 追加通知；transient 时只弹 toast（不长期留在消息流）。 */
  appendNotice(level: Notice["level"], text: string, options?: { transient?: boolean }): void;
  /** 写入输入框（`set_editor_text`）。 */
  setComposerText(text: string): void;
  /** `editor` 请求：在编辑器区打开面板（关闭面板不取消请求）。 */
  openEditor?(request: Extract<DialogRequest, { method: "editor" }>): void;
  /** 读 guard 落盘的写盘提案；失败返回 null（退化成普通 select）。 */
  loadProposal?(toolCallId: string): Promise<ProposalSummary | null>;
  /** 提案摘要已附着到队首时回调（宿主可自动打开 diff 面板）。 */
  onProposalAttached?(id: string): void;
  /**
   * 是否自动批复该提案（D23）。返回 `true` 时桥自己回 `{value:"Apply"}`，
   * 走的是与用户点 Apply 完全相同的路径；策略判定与账本记录由宿主负责。
   */
  autoDecide?(request: DialogRequest): boolean;
  /** 该会话是否是当前活跃会话；非活跃时非提案请求直接取消，提案保留到审批超时。 */
  isActive?(): boolean;
  /** 诊断日志（`setTitle` 等单向方法的落点）。 */
  log(line: string): void;
  /** 无 timeout 的请求在此毫秒后主动取消；0 表示一直等。 */
  dialogTimeoutMs: number;
  /** `notify` 是否额外弹 webview toast（消息流不承载通知，T52）。 */
  /** `notify` 是否额外弹 webview toast（false 时只弹 VS Code 通知，T52）。 */
  notifyToast: boolean;
}

/** 通知去重窗口（rpc-adapter.md §5.3：同文 10s 内不重复弹）。 */
const NOTIFY_DEDUPE_MS = 10_000;

interface QueuedDialog {
  wire: ExtensionUiRequestRecord;
  request: DialogRequest;
  timer: unknown | null;
}

export class DialogBridge {
  private readonly queue: QueuedDialog[] = [];
  private readonly lastNotified = new Map<string, number>();
  private disposed = false;

  constructor(
    private readonly vm: SessionViewModel,
    private readonly ports: DialogBridgePorts,
  ) {}

  /** 处理一条扩展 UI 请求；阻塞方法入队，单向方法就地生效。 */
  handleRequest(wire: ExtensionUiRequestRecord): void {
    if (this.disposed) return;
    switch (wire.method) {
      case "confirm":
      case "select":
      case "input":
      case "editor":
        if (this.ports.isActive && !this.ports.isActive()) {
          // 写盘/命令提案不立即拒绝：后台会话没有界面，直接 cancelled 会让模型
          // 以为用户拒绝写入。留在队列由 wire.timeout（guard 的审批超时）兜底。
          const proposal =
            wire.method === "select" && (wire.title ?? "").startsWith(PROPOSAL_TITLE_PREFIX);
          if (!proposal) {
            // 其它交互没有可渲染的界面，必须立即回包，否则 pi 会一直等。
            this.ports.sendResponse(wire.id, { cancelled: true });
            this.ports.log(`[extension-ui] 后台会话的 ${wire.method} 已自动取消`);
            return;
          }
        }
        this.enqueue(wire);
        return;
      case "notify":
        this.handleNotify(wire);
        return;
      case "setStatus":
        this.vm.setChip(wire.statusKey ?? "default", wire.statusText ?? null);
        return;
      case "setWidget": {
        const key = wire.widgetKey ?? "default";
        const lines = Array.isArray(wire.widgetLines)
          ? wire.widgetLines.filter((line): line is string => typeof line === "string")
          : [];
        const placement = wire.widgetPlacement === "belowEditor" ? "belowEditor" : "aboveEditor";
        this.vm.setWidget(key, lines, placement);
        return;
      }
      case "setTitle":
        // 不劫持 VS Code 标题，只记录（rpc-adapter.md §5.3）。
        this.ports.log(`[extension:setTitle] ${wire.title ?? ""}`);
        return;
      case "set_editor_text":
        this.ports.setComposerText(wire.text ?? "");
        return;
      default:
        this.ports.log(`[extension-ui] 未识别的方法: ${wire.method}`);
    }
  }

  /** 用户对队首（或指定）请求的反应；过期回包直接忽略。 */
  respond(id: string, response: DialogResponse): void {
    const index = this.queue.findIndex((item) => item.wire.id === id);
    if (index === -1) {
      this.ports.log(`[extension-ui] 忽略已失效的回包: ${id}`);
      return;
    }
    const [item] = this.queue.splice(index, 1);
    if (!item) return;
    this.clearTimer(item);
    // 客户端回包按请求 method 再校验一次，避免 {confirmed} 混进 input 等（§5.6）。
    const normalized = normalizeDialogResponse(item.request.method, response);
    if (!("value" in normalized) && !("confirmed" in normalized) && !("cancelled" in normalized)) {
      this.ports.log(`[extension-ui] 非法回包 ${id}`);
    }
    this.ports.sendResponse(id, normalized);
    this.syncQueue();
  }

  /** 用户点了取消按钮 / Esc：统一按 cancelled 回包。 */
  cancel(id: string): void {
    this.respond(id, { cancelled: true });
  }

  /**
   * 进程退出、会话切换、运行中止时清空队列。
   *
   * @param notifyUser 是否在流里留下一条"交互已取消"记录
   */
  cancelAll(notifyUser: boolean): void {
    if (this.queue.length === 0) return;
    const pending = [...this.queue];
    this.queue.length = 0;
    for (const item of pending) {
      this.clearTimer(item);
      this.ports.sendResponse(item.wire.id, { cancelled: true });
    }
    this.syncQueue();
    if (notifyUser) {
      this.ports.appendNotice("info", t(this.ports.getLocale(), "dialog.cancelled"));
    }
  }

  /** 队列长度（状态面 #21）。 */
  get pendingCount(): number {
    return this.queue.length;
  }

  /** 释放：不再回包（通道已关闭），只清理定时器与队列。 */
  dispose(): void {
    this.disposed = true;
    for (const item of this.queue) this.clearTimer(item);
    this.queue.length = 0;
    this.vm.setDialogs([]);
  }

  /** 入队并启动客户端超时；形态选择留给 webview（D13）。 */
  private enqueue(wire: ExtensionUiRequestRecord): void {
    const request = toDialogRequest(wire);
    if (!request) {
      // 字段不完整时宁可立即取消，也不让 pi 永久阻塞。
      this.ports.sendResponse(wire.id, { cancelled: true });
      this.ports.appendNotice("warn", `${wire.method}: 请求缺少必要字段，已自动取消`);
      return;
    }

    const item: QueuedDialog = { wire, request, timer: null };
    const timeout = resolveTimeout(wire, this.ports.dialogTimeoutMs);
    if (timeout !== null) {
      // 在 pi 侧超时前 500ms 主动取消，避免两边同时动作（§5.4）。
      const localTimeout = Math.max(0, timeout - 500);
      item.timer = this.ports.clock.setTimeout(() => {
        // 超时是一次性结果：只弹 toast，不留在消息流里等用户点掉。
        this.ports.appendNotice("info", t(this.ports.getLocale(), "dialog.timedOut"), { transient: true });
        this.respond(wire.id, { cancelled: true });
      }, localTimeout);
    } else if (
      request.method === "select" &&
      request.title.startsWith(PROPOSAL_TITLE_PREFIX) &&
      this.ports.isActive &&
      !this.ports.isActive()
    ) {
      // 后台提案没有 wire timeout 时也必须兜底，否则队列/进程会一直挂着。
      item.timer = this.ports.clock.setTimeout(() => {
        this.ports.appendNotice("info", t(this.ports.getLocale(), "dialog.timedOut"), { transient: true });
        this.respond(wire.id, { cancelled: true });
      }, 120_000);
    }

    this.queue.push(item);
    // `editor` 走编辑器面板；面板关闭不取消请求，队列里仍然保留。
    if (request.method === "editor") this.ports.openEditor?.(request);
    // 写盘审批：先读提案再发布，避免自动批复时先闪一帧审批卡/等待态。
    if (request.method === "select" && request.title.startsWith(PROPOSAL_TITLE_PREFIX)) {
      void this.attachProposal(item).catch((error) => {
        this.ports.log(`[extension-ui] 提案读取失败: ${String(error)}`);
        this.respond(item.wire.id, { cancelled: true });
      });
      return;
    }
    this.syncQueue();
    // 到达不写流：待决状态已由卡片/抽屉、头部「还有 N 个」与视图标题栏 badge 表达。
    // 早先在这里 appendNotice("dialog.queueNotice") ，每处理一个请求就永久多一行，
    // 长会话里会堆成噪声（rpc-adapter.md §5.4）。
  }

  /** 读提案并附加到对应队列项；请求可能已被回答，需重新定位。 */
  private async attachProposal(item: QueuedDialog): Promise<void> {
    const toolCallId = item.request.title.slice(PROPOSAL_TITLE_PREFIX.length);
    const proposal = await this.ports.loadProposal?.(toolCallId);
    if (!proposal) {
      this.syncQueue();
      return;
    }
    const index = this.queue.findIndex((queued) => queued.wire.id === item.wire.id);
    if (index === -1) return;
    const current = this.queue[index];
    if (!current || current.request.method !== "select") return;
    current.request = { ...current.request, proposal };
    // 自动批复放在提案就绪之后：没有 proposal 就没有可审计的目标，不能盲批（§4.5）。
    // 顺序很重要：先自动批复再开 diff 面板。反过来会让"已经自动应用"的写盘
    // 仍然弹出一个带 Apply/Reject 的面板，用户点了却因为请求已结束而被忽略。
    if (this.ports.autoDecide?.(current.request)) {
      this.ports.log(`[auto-approve] ${proposal.toolName} ${toolCallId}`);
      // 用请求自己的"接受值"：写入是 Apply，shell 是 Run（没有就退回 Apply）。
      const accept = current.request.options.includes("Apply")
        ? "Apply"
        : (current.request.options.find((option) => !option.startsWith("Reject")) ?? "Apply");
      this.respond(current.request.id, { value: accept });
      return;
    }
    // 先发布提案再通知宿主：宿主按 vm.dialogs 查找，顺序反了就拿不到提案。
    this.syncQueue();
    this.ports.onProposalAttached?.(current.request.id);
  }

  /** 把队列投影成 VM 的可渲染形态（队首 + 计数）。 */
  private syncQueue(): void {
    this.vm.setDialogs(this.queue.map((item) => item.request));
  }

  /** `notify`：VS Code 通知 + 流内消息，同文 10s 去重。 */
  private handleNotify(wire: ExtensionUiRequestRecord): void {
    const text = wire.message ?? "";
    if (!text) return;

    const now = this.ports.clock.now();
    const last = this.lastNotified.get(text);
    if (last !== undefined && now - last < NOTIFY_DEDUPE_MS) return;
    this.lastNotified.set(text, now);
    // 防止长期运行后 map 无限增长。
    if (this.lastNotified.size > 100) this.lastNotified.clear();

    const level = notifyLevel(wire.notifyType);
    this.ports.notify(level, text);
    if (this.ports.notifyToast) this.ports.appendNotice(level, text);
  }

  private clearTimer(item: QueuedDialog): void {
    if (item.timer !== null) {
      this.ports.clock.clearTimeout(item.timer);
      item.timer = null;
    }
  }
}

/** `notifyType` → 内部级别；缺省 info（rpc-extension-ui.md）。 */
function notifyLevel(value: unknown): Notice["level"] {
  return value === "warning" ? "warn" : value === "error" ? "error" : "info";
}

/** 请求自带 timeout 优先，否则用客户端配置；0 / 缺失表示不超时。 */
function resolveTimeout(wire: ExtensionUiRequestRecord, fallbackMs: number): number | null {
  if (typeof wire.timeout === "number" && Number.isFinite(wire.timeout) && wire.timeout > 0) return wire.timeout;
  return fallbackMs > 0 ? fallbackMs : null;
}

/**
 * 把线上请求窄化成可渲染的对话框。
 *
 * `pi-bridge:proposal:` 前缀由宿主读 spool 提案后升级为审批卡（rpc-adapter.md §5.5）。
 */
export function toDialogRequest(wire: ExtensionUiRequestRecord): DialogRequest | null {
  const title = wire.title ?? wire.method;
  const timeout = typeof wire.timeout === "number" ? wire.timeout : undefined;

  switch (wire.method) {
    case "confirm": {
      const message = wire.message;
      return message ? { id: wire.id, method: "confirm", title, message, timeout } : { id: wire.id, method: "confirm", title, timeout };
    }
    case "select": {
      const options = Array.isArray(wire.options)
        ? wire.options.filter((option): option is string => typeof option === "string")
        : [];
      // 没有任何选项的 select 无法回答，按无效请求取消，不让用户面对一个只有"取消"的弹窗。
      if (options.length === 0) return null;
      return { id: wire.id, method: "select", title, options, timeout };
    }
    case "input": {
      const placeholder = wire.placeholder;
      // Pi Bridge 问卷：标题里是 JSON；识别后升级成多问题表单。
      const questions = decodeAskForm(title);
      if (questions) {
        return { id: wire.id, method: "askForm", title: questions[0]?.question ?? "", questions, timeout };
      }
      // 多选降级（ask_user_question）：识别得到的升级成 checkbox 表单，回包仍是 `{value}`。
      const multi = parseMultiSelectRequest(title, placeholder);
      if (multi) {
        return {
          id: wire.id,
          method: "multiSelect",
          title: multi.question,
          question: multi.question,
          options: multi.options,
          ...(multi.instructions ? { instructions: multi.instructions } : {}),
          timeout,
        };
      }
      return placeholder
        ? { id: wire.id, method: "input", title, placeholder, timeout }
        : { id: wire.id, method: "input", title, timeout };
    }
    case "editor": {
      const prefill = wire.prefill;
      return prefill
        ? { id: wire.id, method: "editor", title, prefill, timeout }
        : { id: wire.id, method: "editor", title, timeout };
    }
    default:
      return null;
  }
}

/** 供宿主侧做轻量校验：确保回包形状与 method 匹配（§5.6 不得混用）。 */
export function normalizeDialogResponse(method: string, response: DialogResponse): DialogResponse {
  if ("cancelled" in response) return { cancelled: true };
  if (method === "confirm" && "confirmed" in response) return { confirmed: response.confirmed };
  if (
    (method === "select" ||
      method === "input" ||
      method === "editor" ||
      method === "multiSelect" ||
      method === "askForm") &&
    "value" in response
  ) {
    return { value: response.value };
  }
  return { cancelled: true };
}

/** 判断一个对象是否是合法的扩展 UI 请求（webview 侧不使用，留作边界校验）。 */
export function isUiRequestShape(value: unknown): value is ExtensionUiRequestRecord {
  const obj = asObject(value);
  return obj !== null && typeof obj.id === "string" && typeof obj.method === "string";
}
