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

/** 宿主的消息形状校验；不认识的记录直接丢弃，避免渲染出 `undefined`。 */
function isHostMessage(value: unknown): value is HostToWebview {
  if (typeof value !== "object" || value === null) return false;
  const kind = (value as { kind?: unknown }).kind;
  return (
    kind === "state" ||
    kind === "transcript" ||
    kind === "composer/text" ||
    kind === "composer/pill" ||
    kind === "composer/mention" ||
    kind === "completion/result" ||
    kind === "tool/thumbnail" ||
    kind === "composer/append"
  );
}
