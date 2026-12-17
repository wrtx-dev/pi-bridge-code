/**
 * 宿主桥的线上协议（pi 进程 ↔ 扩展宿主，零协议扩展）。
 *
 * 形态：shim 用 `ctx.ui.input` 发一条 `pi-bridge:host:<json>`，宿主在**入队前**分流执行，
 * 再用 `{value: <json>}` 回包。与 ask 表单同一套"标题即载荷"的做法（D29 的成熟路径）。
 *
 * 约束（`docs/proposals/vscode-capabilities.md §6.1`）：
 * - 宿主必须回包（成功 / 错误 / 取消都是回包），否则 pi 侧工具永久挂起；
 * - 结果 JSON 有上限，超出截断并标注，避免把整份诊断倒进上下文；
 * - 载荷只放参数，不放正文。
 */

/** 标题前缀；宿主据此在对话框 FIFO 之前分流。 */
export const HOST_CALL_PREFIX = "pi-bridge:host:";

/**
 * 每轮摘要块的边界。
 *
 * 带上来源属性：`transcript` 只剥"我们自己注入的那一块"，
 * 用户手写的同名标签不会被误删。
 */
export const VSCODE_CONTEXT_OPEN = '<vscode_context source="pi-bridge">';
export const VSCODE_CONTEXT_CLOSE = "</vscode_context>";

/** 单次结果**文本**的字符上限（64k 字符；CJK 下字节更多）。超出截断并标注。 */
export const MAX_HOST_CALL_RESULT_CHARS = 64_000;

/** 宿主侧默认超时：LSP/诊断偶尔会让语言服务忙，给足但不无限等。 */
export const HOST_CALL_TIMEOUT_MS = 10_000;

/** 一次宿主调用的请求。 */
export interface HostCallRequest {
  /** 协议版本；不认识就回错误，避免静默错解。 */
  v: 1;
  /** 工具名，与 shim 注册的工具一一对应。 */
  tool: string;
  params: Record<string, unknown>;
  /** 宿主侧超时；缺省 `HOST_CALL_TIMEOUT_MS`。 */
  timeoutMs?: number;
}

/** 回包载荷：成功带数据，失败带可读错误（模型据此决定是否降级）。 */
export type HostCallReply = { ok: true; data: unknown } | { ok: false; error: string };

/** 是否是这个前缀的标题（宿主分流用）。 */
export function isHostCallTitle(title: string): boolean {
  return title.startsWith(HOST_CALL_PREFIX);
}

/** 把请求编码成 `input` 的标题。 */
export function encodeHostCall(request: HostCallRequest): string {
  return `${HOST_CALL_PREFIX}${JSON.stringify(request)}`;
}

/** 解析标题；不是宿主调用或 JSON 坏掉时返回 null（宿主按普通对话框处理）。 */
export function decodeHostCall(title: string): HostCallRequest | null {
  if (!isHostCallTitle(title)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(title.slice(HOST_CALL_PREFIX.length)) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (record.v !== 1) return null;
  if (typeof record.tool !== "string" || !record.tool.trim()) return null;
  const params = record.params;
  if (typeof params !== "object" || params === null || Array.isArray(params)) return null;
  const timeoutMs = typeof record.timeoutMs === "number" && Number.isFinite(record.timeoutMs) ? record.timeoutMs : undefined;
  return { v: 1, tool: record.tool, params: params as Record<string, unknown>, ...(timeoutMs ? { timeoutMs } : {}) };
}

/** 把回包编码成 `value`；宿主侧永远返回一个可解析的字符串。 */
export function encodeHostReply(reply: HostCallReply): string {
  return JSON.stringify(reply);
}

/** 解析回包；shim 侧用，坏数据当作错误。 */
export function decodeHostReply(value: string | undefined): HostCallReply {
  if (typeof value !== "string" || !value) return { ok: false, error: "host returned no payload" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    return { ok: false, error: "host returned malformed JSON" };
  }
  if (typeof parsed !== "object" || parsed === null) return { ok: false, error: "host returned unexpected payload" };
  const record = parsed as Record<string, unknown>;
  if (record.ok === true) return { ok: true, data: record.data };
  const error = typeof record.error === "string" && record.error ? record.error : "host call failed";
  return { ok: false, error };
}

/** 归一化超时：非法/负数回退默认，上限 30s。 */
export function resolveHostCallTimeout(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return HOST_CALL_TIMEOUT_MS;
  return Math.min(30_000, Math.max(100, Math.floor(value)));
}
