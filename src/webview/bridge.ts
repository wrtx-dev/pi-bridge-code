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

/** 宿主的消息形状校验：按 kind 校验关键字段，避免畸形记录把渲染打崩（T181）。 */
function isHostMessage(value: unknown): value is HostToWebview {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  switch (kind) {
    case "state":
      return typeof record.state === "object" && record.state !== null;
    case "transcript":
      return Array.isArray(record.ops);
    case "composer/text":
    case "composer/append":
      return typeof record.text === "string";
    case "composer/pill":
      return typeof record.pill === "object" && record.pill !== null;
    case "composer/mention":
      return typeof record.path === "string";
    case "completion/result":
      return typeof record.requestId === "string" && Array.isArray(record.items);
    case "tool/thumbnail":
      return (
        typeof record.requestId === "string" &&
        (record.dataUrl === null || typeof record.dataUrl === "string")
      );
    default:
      return false;
  }
}
