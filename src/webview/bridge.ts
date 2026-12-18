/**
 * webview ↔ extension host 的收发口。
 *
 * webview 只发意图、只收补丁；不做协议解析，也不持有业务状态（铁律 14）。
 */
import type { HostToWebview, WebviewToHost } from "../shared/protocol";

const api = acquireVsCodeApi();

/** 发一条意图消息给宿主。 */
export function postToHost(message: WebviewToHost): void {
  api.postMessage(message);
}

/** 订阅宿主消息；返回注销函数。 */
export function onHostMessage(handler: (message: HostToWebview) => void): () => void {
  const listener = (event: MessageEvent<unknown>): void => {
    const message = event.data;
    if (!isHostMessage(message)) return;
    handler(message);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

/** 已知的消息节点 kind（与 `MessageNode` 联合体一致）。 */
const NODE_KINDS = new Set(["user", "assistant", "tool", "divider", "error"]);

/** assistant 节点的 block 最小校验（text/thinking 需 text 字符串，toolcall 需关键字符串字段，T222）。 */
function isBlock(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const block = value as Record<string, unknown>;
  if (block.kind === "text" || block.kind === "thinking") return typeof block.text === "string";
  if (block.kind === "toolcall") {
    return (
      typeof block.toolCallId === "string" &&
      typeof block.name === "string" &&
      typeof block.argsJson === "string"
    );
  }
  return false;
}

/** 消息节点的最小渲染字段校验（按 kind，T222）。 */
function isNode(value: unknown): value is { kind: string; id: string } {
  if (typeof value !== "object" || value === null) return false;
  const node = value as Record<string, unknown>;
  if (typeof node.kind !== "string" || !NODE_KINDS.has(node.kind) || typeof node.id !== "string") {
    return false;
  }
  if (typeof node.ts !== "number" || !Number.isFinite(node.ts)) return false;
  switch (node.kind) {
    case "user":
    case "error":
      return typeof node.text === "string";
    case "assistant":
      return (
        Array.isArray(node.blocks) &&
        node.blocks.every(isBlock) &&
        typeof node.streaming === "boolean"
      );
    case "tool":
      return (
        typeof node.toolCallId === "string" &&
        typeof node.toolName === "string" &&
        typeof node.args === "object" &&
        node.args !== null &&
        (node.status === "pending" ||
          node.status === "running" ||
          node.status === "ok" ||
          node.status === "error")
      );
    case "divider":
      return (
        node.variant === "compaction" ||
        node.variant === "aborted" ||
        node.variant === "branch" ||
        node.variant === "trimmed"
      );
    default:
      return false;
  }
}

/** TranscriptOp 校验：reset 需 nodes 数组，upsert 需整数 index 与合法节点（T222）。 */
function isTranscriptOp(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const op = value as Record<string, unknown>;
  if (op.kind === "reset") {
    return Array.isArray(op.nodes) && op.nodes.every(isNode);
  }
  if (op.kind === "upsert") {
    return (
      typeof op.index === "number" &&
      Number.isInteger(op.index) &&
      op.index >= 0 &&
      isNode(op.node)
    );
  }
  return false;
}

/** ComposerPill 最小形状校验（T222）。 */
function isPill(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const pill = value as Record<string, unknown>;
  if (typeof pill.id !== "string") return false;
  if (pill.kind === "selection") {
    return typeof pill.path === "string" && typeof pill.label === "string";
  }
  if (pill.kind === "image") {
    return typeof pill.mimeType === "string" && typeof pill.data === "string";
  }
  return false;
}

/** ChatState 最小形状校验：必须带设置/身份/对话框/语言等关键字段（T222）。 */
function isChatState(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Record<string, unknown>;
  return (
    typeof state.locale === "string" &&
    typeof state.identity === "object" &&
    state.identity !== null &&
    typeof state.settings === "object" &&
    state.settings !== null &&
    Array.isArray(state.dialogs) &&
    Array.isArray(state.models)
  );
}

/** 宿主的消息形状校验：按 kind 校验关键字段，避免畸形记录把渲染打崩（T181/T222）。 */
function isHostMessage(value: unknown): value is HostToWebview {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  switch (kind) {
    case "state":
      return isChatState(record.state);
    case "transcript":
      return (
        Array.isArray(record.ops) &&
        record.ops.every(isTranscriptOp) &&
        (record.rev === undefined ||
          (typeof record.rev === "number" && Number.isFinite(record.rev)))
      );
    case "composer/text":
    case "composer/append":
      return typeof record.text === "string";
    case "composer/pill":
      return isPill(record.pill);
    case "composer/mention":
      return typeof record.path === "string";
    case "completion/result":
      return (
        typeof record.requestId === "string" &&
        Array.isArray(record.items) &&
        record.items.every((item) => {
          if (typeof item !== "object" || item === null) return false;
          const entry = item as Record<string, unknown>;
          return typeof entry.label === "string" && typeof entry.insertText === "string";
        })
      );
    case "tool/thumbnail":
      return (
        typeof record.requestId === "string" &&
        (record.dataUrl === null || typeof record.dataUrl === "string")
      );
    default:
      return false;
  }
}
