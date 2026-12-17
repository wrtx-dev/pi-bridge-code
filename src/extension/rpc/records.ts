/**
 * pi RPC 记录的镜像类型与窄化逻辑（pi 1.7.0）。
 *
 * 字段名原样保留 pi 的 camelCase（`sessionId`、`stopReason`…），不重命名，
 * 这样升级 pi 时 diff 只出现在这一层（docs/architecture.md §11.3 Normalizer）。
 * 上游权威文档：`rpc-commands.md` / `json.md` / `rpc-extension-ui.md`。
 */
import type { ThinkingLevel } from "../../shared/protocol";

/** `{type:"response", ...}`：命令响应，按 `id` 关联。 */
export interface RpcResponseRecord {
  type: "response";
  id?: string;
  command: string;
  success: boolean;
  error?: string;
  data?: unknown;
}

/** `extension_ui_request`：扩展发起的交互，字段随 method 变化（rpc-extension-ui.md）。 */
export interface ExtensionUiRequestRecord {
  type: "extension_ui_request";
  id: string;
  method: string;
  title?: string;
  message?: string;
  options?: unknown;
  placeholder?: string;
  prefill?: string;
  timeout?: unknown;
  notifyType?: unknown;
  statusKey?: string;
  statusText?: string;
  widgetKey?: string;
  widgetLines?: unknown;
  widgetPlacement?: unknown;
  text?: string;
}

export interface PiUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost?: { total?: number };
}

/** 消息内容块（message-types.md）；只声明我们读取的字段。 */
export interface PiContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  redacted?: boolean;
  id?: string;
  name?: string;
  arguments?: unknown;
}

/** AgentMessage 的窄化镜像；`content` 允许是字符串或块数组。 */
export interface PiMessage {
  role: string;
  content: string | PiContentBlock[];
  timestamp?: number;
  stopReason?: string;
  errorMessage?: string;
  usage?: PiUsage;
  /** toolResult 专用：工具标识与结果（重建卡片需要，见 seedTranscript）。 */
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  durationMs?: number;
  /** toolResult 消息可能带 details（扩展工具的执行过程/失败原因）。 */
  details?: unknown;
  /** MCP 的结构化结果；没有正文文本时用它兜底渲染。 */
  structuredContent?: unknown;
}

/** `message_update.assistantMessageEvent`：线上记录只带 delta（json.md）。 */
export type PiStreamUpdate =
  | { type: "start" }
  | { type: "text_start"; contentIndex: number }
  | { type: "text_delta"; contentIndex: number; delta: string }
  | { type: "text_end"; contentIndex: number; content: string }
  | { type: "thinking_start"; contentIndex: number }
  | { type: "thinking_delta"; contentIndex: number; delta: string }
  | { type: "thinking_end"; contentIndex: number; content: string }
  | { type: "toolcall_start"; contentIndex: number; id: string; toolName: string }
  | { type: "toolcall_delta"; contentIndex: number; delta: string }
  | { type: "toolcall_end"; contentIndex: number; toolCall: { id: string; name: string; arguments: unknown } }
  | { type: "other"; rawType: string };

/** 归一化后的会话事件：reducer 只认识这一组形状。 */
export type PiEvent =
  | { type: "agent_start" }
  | { type: "agent_settled"; aborted: boolean }
  | { type: "turn_start" }
  | { type: "turn_end" }
  | { type: "message_start"; message: PiMessage }
  | { type: "message_end"; message: PiMessage }
  | { type: "message_update"; update: PiStreamUpdate }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool_execution_update";
      toolCallId: string;
      toolName: string;
      text: string;
      /** 扩展工具在运行中回传的 details（如子代理 trace）。 */
      details?: Record<string, unknown>;
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName: string;
      text: string;
      isError: boolean;
      durationMs?: number;
      /** 历史重建时补的参数（实时事件没有）；用于恢复卡片摘要。 */
      args?: Record<string, unknown>;
      /** 扩展工具返回的 details（如子代理的执行过程）；只保留对象。 */
      details?: Record<string, unknown>;
    }
  | { type: "bash_delta"; id: string; delta: string }
  | { type: "auto_retry_start"; attempt: number; maxAttempts: number; delayMs: number; errorMessage: string }
  | { type: "auto_retry_end"; success: boolean; attempt: number; finalError?: string }
  | { type: "queue_update"; steering: string[]; followUp: string[] }
  | { type: "session_info_changed"; name: string | null }
  | { type: "thinking_level_changed"; level: ThinkingLevel }
  | { type: "compaction_start"; reason: string }
  | {
      type: "compaction_end";
      reason: string;
      aborted: boolean;
      tokensBefore?: number;
      estimatedTokensAfter?: number;
      errorMessage?: string;
    }
  | { type: "extension_error"; extensionPath: string; event: string; error: string }
  | { type: "unknown"; raw: Record<string, unknown> };

/** 任意 JSON 值；外部输入的边界类型。 */
type JsonObject = Record<string, unknown>;

/** 安全地把 unknown 收窄成普通对象；数组与 null 被拒绝。 */
export function asObject(value: unknown): JsonObject | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

/** 取可选的字符串字段。 */
function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** 取可选的数字字段。 */
function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** 取可选的布尔字段。 */
function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** 取字符串数组，非法元素被丢弃。 */
function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** 记录分类：命令响应、扩展交互、会话事件。 */
export function isResponseRecord(record: unknown): record is RpcResponseRecord {
  const obj = asObject(record);
  return obj !== null && obj.type === "response" && typeof obj.command === "string";
}

/** 扩展交互请求的判定；`id` 与 `method` 缺一不可，否则无法回包。 */
export function isExtensionUiRequest(record: unknown): record is ExtensionUiRequestRecord {
  const obj = asObject(record);
  return obj !== null && obj.type === "extension_ui_request" && typeof obj.id === "string" && typeof obj.method === "string";
}

/** 读取响应里的 `data`；缺失时返回 null。 */
export function responseData(record: RpcResponseRecord): JsonObject {
  return asObject(record.data) ?? {};
}

/** 把内容块数组转成纯文本（工具结果、系统消息都用它）。 */
export function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    const obj = asObject(block);
    if (!obj) continue;
    if (obj.type === "text" && typeof obj.text === "string") parts.push(obj.text);
  }
  return parts.join("\n");
}

/**
 * `tool_execution_*` 的 result 里既有 `content` 也有 `structuredContent`；
 * 优先用 content 的文本块，空时回退到 structuredContent.output（pi 1.7.0 的 bash 结果）。
 */
/** structuredContent 序列化上限（字符）。 */
const MAX_STRUCTURED_CHARS = 20_000;

export function toolResultText(result: unknown): string {
  const obj = asObject(result);
  if (!obj) return "";
  const fromContent = contentToText(obj.content);
  if (fromContent) return fromContent;

  // 图片-only 的 MCP 结果：正文为空，但要让用户知道"有东西回来了"。
  if (Array.isArray(obj.content)) {
    const images = obj.content.filter((block) => asObject(block)?.type === "image").length;
    if (images > 0) return `(${images} image block${images === 1 ? "" : "s"})`;
  }

  // MCP 工具常见"只有 structuredContent"（如 {echoed:"hi"}）：退化成 JSON，别让卡片空白。
  // 非对象（字符串/数字/布尔）也包一层，避免直接返回空。
  const raw = obj.structuredContent;
  if (raw === undefined || raw === null) return "";
  const structured = Array.isArray(raw)
    ? { items: raw }
    : typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : { value: raw };
  if (Object.keys(structured).length === 0) return "";
  const output = asString(structured.output);
  if (output) return clipStructured(output);
  try {
    const json = JSON.stringify(structured);
    return json === undefined ? "" : clipStructured(json);
  } catch {
    return "";
  }
}

/** structuredContent 序列化上限（字符）；超限截断并标注。 */
function clipStructured(text: string): string {
  return text.length > MAX_STRUCTURED_CHARS
    ? `${text.slice(0, MAX_STRUCTURED_CHARS)}…（structuredContent 已截断）`
    : text;
}

/** details 归一：对象原样；数组包成 items（部分扩展工具直接返回数组）。 */
export function toDetails(value: unknown): Record<string, unknown> | null {
  const obj = asObject(value);
  if (obj) return obj;
  return Array.isArray(value) ? { items: value } : null;
}

/** 消息窄化：只接受带 `role` 的对象。 */
function toPiMessage(value: unknown): PiMessage | null {
  const obj = asObject(value);
  if (!obj || typeof obj.role !== "string") return null;
  const content = obj.content;
  const contentOk =
    typeof content === "string" ||
    (Array.isArray(content) && content.every((block) => asObject(block) !== null));
  if (!contentOk) return null;

  const usage = asObject(obj.usage);
  const message: PiMessage = {
    role: obj.role,
    content: content as string | PiContentBlock[],
    timestamp: asNumber(obj.timestamp),
    stopReason: asString(obj.stopReason),
    errorMessage: asString(obj.errorMessage),
  };
  if (obj.role === "toolResult") {
    const toolCallId = asString(obj.toolCallId);
    const toolName = asString(obj.toolName);
    const durationMs = asNumber(obj.durationMs);
    if (toolCallId) message.toolCallId = toolCallId;
    if (toolName) message.toolName = toolName;
    if (asBoolean(obj.isError) !== undefined) message.isError = asBoolean(obj.isError);
    if (durationMs !== undefined) message.durationMs = durationMs;
    const details = toDetails(obj.details);
    if (details) message.details = details;
    if (obj.structuredContent !== undefined) message.structuredContent = obj.structuredContent;
  }
  if (usage) {
    message.usage = {
      input: asNumber(usage.input) ?? 0,
      output: asNumber(usage.output) ?? 0,
      cacheRead: asNumber(usage.cacheRead) ?? 0,
      cacheWrite: asNumber(usage.cacheWrite) ?? 0,
      totalTokens: asNumber(usage.totalTokens) ?? 0,
      cost: asObject(usage.cost) ? { total: asNumber(asObject(usage.cost)?.total) ?? 0 } : undefined,
    };
  }
  return message;
}

/** 单条流式消息允许的最大 content block 下标 + 1（T148）：越小越安全，防止稀疏数组/越界写入。 */
export const MAX_STREAM_CONTENT_BLOCKS = 64;

/** 流式更新窄化；不认识的子类型或越界的 contentIndex 返回 null（上层归 unknown 并记日志）。 */
function toStreamUpdate(value: unknown): PiStreamUpdate | null {
  const obj = asObject(value);
  if (!obj || typeof obj.type !== "string") return null;
  const rawIndexValue = obj.contentIndex;
  const rawIndex = rawIndexValue === undefined ? 0 : asNumber(rawIndexValue);
  // contentIndex 来自不可信 JSONL：缺省=0；存在则必须是 0..63 的安全整数（否则会写出字符串键/亿级稀疏数组，T148）。
  if (
    rawIndex === undefined ||
    !Number.isSafeInteger(rawIndex) ||
    rawIndex < 0 ||
    rawIndex >= MAX_STREAM_CONTENT_BLOCKS
  ) {
    return null;
  }
  const contentIndex = rawIndex;
  const delta = asString(obj.delta);

  switch (obj.type) {
    case "start":
      return { type: "start" };
    case "text_start":
      return { type: "text_start", contentIndex };
    case "text_delta":
      return delta === undefined ? { type: "other", rawType: obj.type } : { type: "text_delta", contentIndex, delta };
    case "text_end":
      return { type: "text_end", contentIndex, content: asString(obj.content) ?? "" };
    case "thinking_start":
      return { type: "thinking_start", contentIndex };
    case "thinking_delta":
      return delta === undefined
        ? { type: "other", rawType: obj.type }
        : { type: "thinking_delta", contentIndex, delta };
    case "thinking_end":
      return { type: "thinking_end", contentIndex, content: asString(obj.content) ?? "" };
    case "toolcall_start":
      return {
        type: "toolcall_start",
        contentIndex,
        id: asString(obj.id) ?? "",
        toolName: asString(obj.toolName) ?? "unknown",
      };
    case "toolcall_delta":
      return delta === undefined
        ? { type: "other", rawType: obj.type }
        : { type: "toolcall_delta", contentIndex, delta };
    case "toolcall_end": {
      const toolCall = asObject(obj.toolCall);
      if (!toolCall) return { type: "other", rawType: obj.type };
      return {
        type: "toolcall_end",
        contentIndex,
        toolCall: {
          id: asString(toolCall.id) ?? "",
          name: asString(toolCall.name) ?? "unknown",
          arguments: toolCall.arguments,
        },
      };
    }
    default:
      return { type: "other", rawType: obj.type };
  }
}

const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** 把任意字符串收窄成 thinking 等级；无效值返回 null。 */
export function toThinkingLevel(value: unknown): ThinkingLevel | null {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value)
    ? (value as ThinkingLevel)
    : null;
}

/**
 * 把一条 stdout 记录归一化成 `PiEvent`。
 *
 * 未知 `type` 返回 `{type:"unknown"}`：UI 会折叠展示原始 JSON，
 * 而不是抛错中断整条流（rpc-adapter.md §7）。
 */
export function toPiEvent(record: Record<string, unknown>): PiEvent {
  const type = record.type;
  if (typeof type !== "string") return { type: "unknown", raw: record };

  switch (type) {
    case "agent_start":
      return { type: "agent_start" };
    case "agent_settled":
      return { type: "agent_settled", aborted: asBoolean(record.aborted) ?? false };
    case "turn_start":
      return { type: "turn_start" };
    case "turn_end":
      return { type: "turn_end" };
    case "message_start":
    case "message_end": {
      const message = toPiMessage(record.message);
      return message ? { type, message } : { type: "unknown", raw: record };
    }
    case "message_update": {
      const update = toStreamUpdate(record.assistantMessageEvent);
      return update ? { type: "message_update", update } : { type: "unknown", raw: record };
    }
    case "tool_execution_start": {
      const toolCallId = asString(record.toolCallId);
      const toolName = asString(record.toolName);
      if (!toolCallId || !toolName) return { type: "unknown", raw: record };
      return {
        type: "tool_execution_start",
        toolCallId,
        toolName,
        args: asObject(record.args) ?? {},
      };
    }
    case "tool_execution_update": {
      const toolCallId = asString(record.toolCallId);
      const toolName = asString(record.toolName);
      if (!toolCallId || !toolName) return { type: "unknown", raw: record };
      const partial = asObject(record.partialResult);
      const details = asObject(partial?.details);
      return {
        type: "tool_execution_update",
        toolCallId,
        toolName,
        text: toolResultText(record.partialResult),
        ...(details ? { details } : {}),
      };
    }
    case "tool_execution_end": {
      const toolCallId = asString(record.toolCallId);
      const toolName = asString(record.toolName);
      if (!toolCallId || !toolName) return { type: "unknown", raw: record };
      const result = asObject(record.result);
      return {
        type: "tool_execution_end",
        toolCallId,
        toolName,
        text: toolResultText(record.result),
        isError: asBoolean(record.isError) ?? asBoolean(result?.isError) ?? false,
        durationMs: asNumber(record.durationMs),
        ...(toDetails(result?.details) ? { details: toDetails(result?.details) ?? {} } : {}),
      };
    }
    case "bash_execution_update": {
      const id = asString(record.id);
      const delta = asString(record.delta);
      if (!id || delta === undefined) return { type: "unknown", raw: record };
      return { type: "bash_delta", id, delta };
    }
    case "auto_retry_start":
      return {
        type: "auto_retry_start",
        attempt: asNumber(record.attempt) ?? 1,
        maxAttempts: asNumber(record.maxAttempts) ?? 1,
        delayMs: asNumber(record.delayMs) ?? 0,
        errorMessage: asString(record.errorMessage) ?? "",
      };
    case "auto_retry_end":
      return {
        type: "auto_retry_end",
        success: asBoolean(record.success) ?? false,
        attempt: asNumber(record.attempt) ?? 0,
        finalError: asString(record.finalError),
      };
    case "queue_update":
      return {
        type: "queue_update",
        steering: asStringArray(record.steering),
        followUp: asStringArray(record.followUp),
      };
    case "session_info_changed": {
      const name = asString(record.name);
      return { type: "session_info_changed", name: name && name.length > 0 ? name : null };
    }
    case "thinking_level_changed": {
      const level = toThinkingLevel(record.level);
      return level ? { type: "thinking_level_changed", level } : { type: "unknown", raw: record };
    }
    case "compaction_start":
      return { type: "compaction_start", reason: asString(record.reason) ?? "unknown" };
    case "compaction_end": {
      const result = asObject(record.result);
      return {
        type: "compaction_end",
        reason: asString(record.reason) ?? "unknown",
        aborted: asBoolean(record.aborted) ?? false,
        tokensBefore: result ? asNumber(result.tokensBefore) : undefined,
        estimatedTokensAfter: result ? asNumber(result.estimatedTokensAfter) : undefined,
        errorMessage: asString(record.errorMessage),
      };
    }
    case "extension_error":
      return {
        type: "extension_error",
        extensionPath: asString(record.extensionPath) ?? "unknown",
        event: asString(record.event) ?? "unknown",
        error: asString(record.error) ?? "unknown error",
      };
    default:
      return { type: "unknown", raw: record };
  }
}
