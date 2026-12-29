/**
 * 会话归约器：pi 事件 → 消息树。纯函数，同样输入序列永远得到同样结果。
 *
 * 这条性质是回放测试与"侧边栏重建后重放"的基础（docs/architecture.md §4）。
 * 归约规则见 docs/ui-and-state.md §3.1；流式重建见 docs/rpc-adapter.md §11 铁律 8。
 */
import { formatTokens, truncateText } from "../../shared/format";
import type { AgentTraceStep, Block, MessageNode, UsageSummary } from "../../shared/protocol";
import {
  MAX_STREAM_CONTENT_BLOCKS,
  toDetails,
  toolResultText,
  type PiContentBlock,
  type PiEvent,
  type PiMessage,
} from "../rpc/records";

/** `details` 体积上限（按字符计）：超过只丢 trace，error 仍然保留。 */
const MAX_DETAILS_CHARS = 64 * 1024;
/** 失败原因长度上限。 */
const MAX_AGENT_ERROR_CHARS = 400;
/** 过程里单步文字/输出长度上限。 */
const MAX_TRACE_TEXT_CHARS = 400;

/** 粗略体积（只用于 details 的粗筛）。 */
function sizeOf(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/** 单条工具输出驻留上限（performance.md §1.3），超出截断并在卡片上标注。 */
const MAX_TOOL_OUTPUT_CHARS = 200_000;

/** 单条流式文本块（text / thinking / toolcall 参数）的字符上限（T148）：超出截断并标注，不能无限累加。 */
const MAX_STREAM_TEXT_CHARS = 200_000;

/** 追加上限：已到顶就不再增长；越界时截断并标注一次（T148）。 */
function appendCapped(base: string, delta: string, limit = MAX_STREAM_TEXT_CHARS): string {
  if (base.length >= limit) return base;
  const next = base + delta;
  if (next.length <= limit) return next;
  return `${next.slice(0, limit)}\n…（已截断）`;
}

/** `*_end` 的完整内容覆盖：同样遵守流式上限（T148）。 */
function capStreamText(text: string, limit = MAX_STREAM_TEXT_CHARS): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…（已截断）`;
}

/**
 * 单会话消息节点上限（performance.md §1.3）。
 *
 * 超过后按批丢弃最旧的节点：一次减 200，避免每来一条就重排/发 reset；
 * 归约器据此插入唯一的 `trimmed` 分隔条记录累计条数（T99，D33 不再另发系统提示）。
 */
export const MAX_TRANSCRIPT_MESSAGES = 2000;
const TRIM_BATCH = 200;

export interface TranscriptState {
  messages: MessageNode[];
  /** id → messages 下标，避免每次流式更新都线性扫描。 */
  indexes: ReadonlyMap<string, number>;
  /** 当前流式助手消息的 id；`null` 表示没有进行中的消息。 */
  activeAssistantId: string | null;
  /** 当前进行中的压缩分隔条 id。 */
  activeCompactionId: string | null;
  /** 已插入中止分隔条的 agent 生命周期标记，避免重复插入。 */
  abortedDividerPending: boolean;
  /** 单调序号：给没有时间戳的事件造确定性 id / 时间，保证回放结果可复现。 */
  seq: number;
  /** 合成 id 后缀计数器（T153）：单调递增，不用可变的 `messages.length`（裁剪后会回退撞 id）。 */
  idSeq: number;
  /** 因超出上限被丢弃的节点总数（只由 commit 的裁剪累加，去重不计）。 */
  dropped: number;
}

/** 初始空消息树。 */
export function createTranscriptState(): TranscriptState {
  return {
    messages: [],
    indexes: new Map(),
    activeAssistantId: null,
    activeCompactionId: null,
    abortedDividerPending: false,
    seq: 0,
    idSeq: 0,
    dropped: 0,
  };
}

/** 深拷贝成可变草稿：对外仍是不可变接口，内部只复制被改动的层。 */
interface Draft {
  messages: MessageNode[];
  indexes: Map<string, number>;
  activeAssistantId: string | null;
  activeCompactionId: string | null;
  abortedDividerPending: boolean;
  seq: number;
  idSeq: number;
  dropped: number;
}

function draftOf(state: TranscriptState): Draft {
  return {
    messages: [...state.messages],
    indexes: new Map(state.indexes),
    activeAssistantId: state.activeAssistantId,
    activeCompactionId: state.activeCompactionId,
    abortedDividerPending: state.abortedDividerPending,
    seq: state.seq,
    idSeq: state.idSeq,
    dropped: state.dropped,
  };
}

function commit(draft: Draft): TranscriptState {
  // 折叠标记不计入窗口，也不计入“丢弃的真实消息数”。
  const hasMarker = draft.indexes.has("trimmed");
  const overflow = draft.messages.length - (hasMarker ? 1 : 0) - MAX_TRANSCRIPT_MESSAGES;
  if (overflow > 0) {
    const drop = Math.max(TRIM_BATCH, overflow);
    draft.messages = draft.messages.filter(
      (node) => !(node.kind === "divider" && node.variant === "trimmed"),
    );
    draft.messages.splice(0, drop);
    draft.dropped += drop;
    // 常驻提示：让用户知道历史被折叠，而不是误以为工具卡片丢了。
    draft.messages.unshift({
      kind: "divider",
      id: "trimmed",
      variant: "trimmed",
      detail: String(draft.dropped),
    });
    reindex(draft);
  }
  return draft;
}

/** 按 id 写回节点；新节点追加并登记下标。 */
function setNode(draft: Draft, id: string, node: MessageNode): void {
  const index = draft.indexes.get(id);
  if (index === undefined) {
    draft.indexes.set(id, draft.messages.length);
    draft.messages.push(node);
  } else {
    draft.messages[index] = node;
  }
}

/** 读出节点；不存在返回 undefined。 */
function getNode(draft: Draft, id: string): MessageNode | undefined {
  const index = draft.indexes.get(id);
  return index === undefined ? undefined : draft.messages[index];
}

/** 内容指纹：让"同一内容的重放"得到同一 id，不同内容永不撞车。 */
function hashText(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

/**
 * 去掉开头的 `<vscode_context source="pi-bridge">…</vscode_context>` 块（D30 的每轮摘要）。
 *
 * 摘要由 shim 在 `input` 钩子里 prefix 进用户文本，pi 会把它当成用户消息回吐；
 * 剥掉后 `[[pi-goal]]` 仍在开头，目标脚手架与折叠判断都不受影响。
 *
 * 只剥"长得像我们注入的那一块"（首行 `diagnostics:`）且后面仍有正文的消息：
 * 用户手写/粘贴的同名标签、以及把导出里的整块单独重发，都不会被静默吞掉。
 */
const VSCODE_CONTEXT_BLOCK =
  /^\s*<vscode_context source="pi-bridge">\r?\n(diagnostics:[\s\S]*?)<\/vscode_context>(?:\r?\n){0,2}/;

/** 整条消息是否只有我们注入的摘要块（用来判断能否当会话标题，T151）。 */
export function isVscodeContextOnly(text: string): boolean {
  return /^\s*<vscode_context source="pi-bridge">\r?\n(?:diagnostics:[\s\S]*?)<\/vscode_context>\s*$/.test(text);
}

export function stripVscodeContext(text: string): string {
  // 只吃块后最多两个换行（不能用 `\s*`，那会吞掉正文首行缩进）。
  const match = VSCODE_CONTEXT_BLOCK.exec(text);
  if (!match) return text;
  const rest = text.slice(match[0].length);
  return rest.trim().length > 0 ? rest : text;
}

/** 取下一个合成 id 后缀（T153）：独立单调计数器，裁剪后不回退不撞 id。 */
function nextSyntheticSuffix(draft: Draft): number {
  draft.idSeq += 1;
  return draft.idSeq;
}

/**
 * 用户消息 id：内容指纹 + 时间戳。
 *
 * 缺少时间戳时追加单调计数器：连发两条相同的"继续"不会合并，裁剪后也不会撞旧 id。
 * 有时间戳时同一内容的重放得到同一 id（幂等）。
 */
function userMessageId(message: PiMessage, draft: Draft): string {
  const signature = hashText(messageText(message));
  if (message.timestamp !== undefined) return `user-${message.timestamp}-${signature}`;
  return `user-${nextSyntheticSuffix(draft)}-${signature}`;
}

/** 流式助手消息的临时 id（单调计数器）；message_end 时按最终内容重命名。 */
function pendingAssistantId(draft: Draft): string {
  return `assistant-pending-${nextSyntheticSuffix(draft)}`;
}

/**
 * 助手消息的最终 id：时间戳 + 内容块指纹。
 *
 * 同一时间戳的两条不同回复不会被覆盖；重放相同回复时 id 稳定；无时间戳时用单调计数器。
 */
function assistantMessageId(
  draft: Draft,
  message: PiMessage,
  blocks: readonly Block[],
  pendingId: string | null,
): string {
  const signature = hashText(
    blocks
      .map((block) =>
        block.kind === "text"
          ? `t:${block.text}`
          : block.kind === "thinking"
            ? `k:${block.text}`
            : `c:${block.toolCallId}`,
      )
      .join("\u0000"),
  );
  if (message.timestamp !== undefined) return `assistant-${message.timestamp}-${signature}`;
  // 无时间戳：后缀尽可能沿用 pending 的序号（一条消息只占一个序号，裁剪后仍单调）。
  // 注：无 pending 的孤立 message_end（异常注入）会消费新序号；正常事件流总是先有 message_start。
  const fromPending = pendingId ? /^assistant-pending-(\d+)$/.exec(pendingId) : null;
  const suffix = fromPending?.[1] ?? String(nextSyntheticSuffix(draft));
  return `assistant-no-ts-${signature}-${suffix}`;
}

/** 写入一个本地节点（不属于 pi 事件，例如子代理卡片）；同 id 覆盖。 */
export function upsertTranscriptNode(state: TranscriptState, node: MessageNode): TranscriptState {
  const draft = draftOf(state);
  const index = draft.indexes.get(node.id);
  if (index === undefined) {
    draft.indexes.set(node.id, draft.messages.length);
    draft.messages.push(node);
  } else {
    draft.messages[index] = node;
  }
  return commit(draft);
}

/** 从头重建 index（只在删除节点导致下标位移时使用）。 */
function reindex(draft: Draft): void {
  draft.indexes.clear();
  draft.messages.forEach((node, index) => draft.indexes.set(node.id, index));
}

/** 删除一个节点并修正后续下标。 */
function removeNode(draft: Draft, id: string): void {
  const index = draft.indexes.get(id);
  if (index === undefined) return;
  draft.messages.splice(index, 1);
  reindex(draft);
}

/** 内容块 → VM 的 block；文本/思考/工具调用之外的块（图片）在 M1 忽略。 */
function blocksFromMessage(message: PiMessage): Block[] {
  if (typeof message.content === "string") {
    const text = capStreamText(message.content);
    return text.length > 0 ? [{ kind: "text", text, done: true }] : [];
  }
  const blocks: Block[] = [];
  for (const block of message.content) {
    const converted = blockFromContent(block);
    if (converted) blocks.push(converted);
  }
  return blocks;
}

/** 单个内容块的转换；不认识的类型返回 null（不抛错）。 */
function blockFromContent(block: PiContentBlock): Block | null {
  // message_end 的权威覆盖也遵守流式上限，不能绕过（T148）。
  if (block.type === "text") return { kind: "text", text: capStreamText(block.text ?? ""), done: true };
  if (block.type === "thinking") {
    const converted: Block = { kind: "thinking", text: capStreamText(block.thinking ?? ""), done: true };
    if (block.redacted) converted.redacted = true;
    return converted;
  }
  if (block.type === "toolCall") {
    return {
      kind: "toolcall",
      toolCallId: block.id ?? "",
      name: block.name ?? "unknown",
      argsJson: capStreamText(JSON.stringify(block.arguments ?? {})),
      done: true,
    };
  }
  return null;
}

/** 助手消息的用量摘要；缺失时返回 undefined。 */
function usageOf(message: PiMessage): UsageSummary | undefined {
  if (!message.usage) return undefined;
  return {
    input: message.usage.input,
    output: message.usage.output,
    total: message.usage.totalTokens,
    cost: message.usage.cost?.total ?? 0,
  };
}

/** 用户消息里的图片张数（只计数，不把 base64 塞进 VM）。 */
function imageCountOf(message: PiMessage): number {
  if (typeof message.content === "string") return 0;
  return message.content.filter((block) => block.type === "image").length;
}

/** 用户消息的纯文本（图片只记数量）。 */
function messageText(message: PiMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("\n");
}

/** 把任意 JSON 参数裁剪成可结构化克隆的普通对象。 */
function argsOf(value: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * 归约一条事件。
 *
 * 返回值在"这次事件不需要改消息树"时与入参相同，调用方可据引用相等跳过渲染。
 */
export function reduceTranscript(state: TranscriptState, event: PiEvent): TranscriptState {
  switch (event.type) {
    case "message_start":
      return onMessageStart(state, event.message);
    case "message_end":
      return onMessageEnd(state, event.message);
    case "message_update":
      return onMessageUpdate(state, event);
    case "tool_execution_start":
      return onToolStart(state, event);
    case "tool_execution_update":
      return onToolUpdate(state, event);
    case "tool_execution_end":
      return onToolEnd(state, event);
    case "bash_delta":
      return onBashDelta(state, event);
    case "compaction_start":
      return onCompactionStart(state, event.reason);
    case "compaction_end":
      return onCompactionEnd(state, event);
    case "extension_error":
      return onExtensionError(state, event);
    case "agent_settled":
      return onAgentSettled(state, event.aborted);
    default:
      return state;
  }
}

/** `message_start`：只处理 user 与 assistant；system/toolResult 不进消息树。 */
function onMessageStart(state: TranscriptState, message: PiMessage): TranscriptState {
  if (message.role === "user") {
    if (message.timestamp !== undefined) {
      const signature = hashText(messageText(message));
      if (state.indexes.has(`user-${message.timestamp}-${signature}`)) return state;
    }
    const draft = draftOf(state);
    const id = userMessageId(message, draft);
    const images = imageCountOf(message);
    setNode(draft, id, {
      kind: "user",
      id,
      // pi 会把 shim 注入的 <vscode_context> 一起回吐：它是内部现场，不进消息流/目标证据。
      // 注意 `/export` 由 pi 侧生成，带的是原文，仍会包含这块（与 `[[pi-goal]]` 同一取舍）。
      text: stripVscodeContext(messageText(message)),
      ts: message.timestamp ?? 0,
      ...(images > 0 ? { imageCount: images } : {}),
    });
    return commit(draft);
  }

  if (message.role === "assistant") {
    const draft = draftOf(state);
    const id = pendingAssistantId(draft);
    setNode(draft, id, {
      kind: "assistant",
      id,
      blocks: [],
      streaming: true,
      ts: message.timestamp ?? 0,
    });
    draft.activeAssistantId = id;
    return commit(draft);
  }

  return state;
}

/**
 * `message_end`：用整条消息替换流式占位（铁律 8：权威内容永远覆盖）。
 * 助手消息即使 stopReason 是 error/aborted 也要落定，错误文本保留在节点上。
 */
function onMessageEnd(state: TranscriptState, message: PiMessage): TranscriptState {
  if (message.role !== "assistant") return state;

  const blocks = blocksFromMessage(message);
  const draft = draftOf(state);
  const pendingId = state.activeAssistantId;
  const finalId = assistantMessageId(draft, message, blocks, pendingId);
  const pending = pendingId ? getNode(draft, pendingId) : undefined;
  const usage = usageOf(message);

  const node: MessageNode = {
    kind: "assistant",
    id: finalId,
    blocks,
    streaming: false,
    ts: message.timestamp ?? (pending?.kind === "assistant" ? pending.ts : 0),
  };
  if (message.stopReason) node.stopReason = message.stopReason;
  if (message.errorMessage) node.errorMessage = message.errorMessage;
  if (usage) node.usage = usage;

  const existingFinal = getNode(draft, finalId);
  // 同内容的重放：丢弃新起的 pending 节点，更新已有节点（幂等）。
  if (existingFinal && existingFinal.kind === "assistant") {
    if (pendingId && pendingId !== finalId) removeNode(draft, pendingId);
    const index = draft.indexes.get(finalId);
    if (index !== undefined) draft.messages[index] = node;
    draft.activeAssistantId = null;
    return commit(draft);
  }

  if (pendingId && pendingId !== finalId) {
    const index = draft.indexes.get(pendingId);
    if (index !== undefined) {
      draft.indexes.delete(pendingId);
      draft.messages[index] = node;
      draft.indexes.set(finalId, index);
    } else {
      setNode(draft, finalId, node);
    }
  } else {
    setNode(draft, finalId, node);
  }
  draft.activeAssistantId = null;
  return commit(draft);
}

/** `message_update`：delta 追加、`*_end` 覆盖。找不到活动消息时忽略。 */
function onMessageUpdate(state: TranscriptState, event: Extract<PiEvent, { type: "message_update" }>): TranscriptState {
  const id = state.activeAssistantId;
  if (!id) return state;
  const index = state.indexes.get(id);
  if (index === undefined) return state;
  const node = state.messages[index];
  if (!node || node.kind !== "assistant") return state;

  const update = event.update;
  const draft = draftOf(state);
  const blocks = [...node.blocks];
  // 防御性校验：即使绕过 records 窄化，也不能写出字符串键/稀疏数组（T148）。
  const rawAt = "contentIndex" in update ? update.contentIndex : 0;
  if (!Number.isSafeInteger(rawAt) || rawAt < 0 || rawAt >= MAX_STREAM_CONTENT_BLOCKS) return state;
  const at = rawAt;
  // contentIndex 跳号时先补齐空文本占位，保证 blocks 永远是稠密数组：
  // 稀疏数组经结构化克隆可能变成显式 undefined/null，webview 校验会拒收整个节点（T250）。
  while (blocks.length < at) blocks.push({ kind: "text", text: "", done: false });

  switch (update.type) {
    case "text_start":
      blocks[at] = { kind: "text", text: "", done: false };
      break;
    case "text_delta": {
      const block = blocks[at];
      blocks[at] =
        block && block.kind === "text"
          ? { ...block, text: appendCapped(block.text, update.delta), done: false }
          : { kind: "text", text: appendCapped("", update.delta), done: false };
      break;
    }
    case "text_end":
      blocks[at] = { kind: "text", text: capStreamText(update.content), done: true };
      break;
    case "thinking_start":
      blocks[at] = { kind: "thinking", text: "", done: false };
      break;
    case "thinking_delta": {
      const block = blocks[at];
      blocks[at] =
        block && block.kind === "thinking"
          ? { ...block, text: appendCapped(block.text, update.delta), done: false }
          : { kind: "thinking", text: appendCapped("", update.delta), done: false };
      break;
    }
    case "thinking_end":
      blocks[at] = { kind: "thinking", text: capStreamText(update.content), done: true };
      break;
    case "toolcall_start":
      blocks[at] = {
        kind: "toolcall",
        toolCallId: update.id,
        name: update.toolName,
        argsJson: "",
        done: false,
      };
      break;
    case "toolcall_delta": {
      const block = blocks[at];
      blocks[at] =
        block && block.kind === "toolcall"
          ? { ...block, argsJson: appendCapped(block.argsJson, update.delta), done: false }
          : { kind: "toolcall", toolCallId: "", name: "unknown", argsJson: appendCapped("", update.delta), done: false };
      break;
    }
    case "toolcall_end":
      blocks[at] = {
        kind: "toolcall",
        toolCallId: update.toolCall.id,
        name: update.toolCall.name,
        argsJson: capStreamText(JSON.stringify(update.toolCall.arguments ?? {})),
        done: true,
      };
      break;
    default:
      return state;
  }

  draft.messages[index] = { ...node, blocks };
  return commit(draft);
}

/** `tool_execution_start`：插入工具卡片（幂等，重复 start 只刷新状态）。 */
function onToolStart(
  state: TranscriptState,
  event: Extract<PiEvent, { type: "tool_execution_start" }>,
): TranscriptState {
  const id = `tool-${event.toolCallId}`;
  const draft = draftOf(state);
  const existing = getNode(draft, id);
  if (existing && existing.kind === "tool") {
    // 已终态的卡片不能被迟到的 start 复活（否则状态行会捡起旧的 running）。
    if (existing.status !== "running") return state;
    const index = draft.indexes.get(id);
    if (index !== undefined) draft.messages[index] = { ...existing, status: "running" };
    return commit(draft);
  }
  const seq = (draft.seq += 1);
  setNode(draft, id, {
    kind: "tool",
    id,
    toolCallId: event.toolCallId,
    toolName: event.toolName,
    args: argsOf(event.args),
    status: "running",
    ts: seq,
  });
  return commit(draft);
}

/** `tool_execution_update`：partialResult 是最新完整片段，直接替换。 */
function onToolUpdate(
  state: TranscriptState,
  event: Extract<PiEvent, { type: "tool_execution_update" }>,
): TranscriptState {
  const id = `tool-${event.toolCallId}`;
  const index = state.indexes.get(id);
  if (index === undefined) return state;
  const node = state.messages[index];
  if (!node || node.kind !== "tool") return state;
  // 结束事件之后迟到的 update 不能把终态卡片改回 running。
  if (node.status !== "running") return state;
  // details 属于不可信输入：与 onToolEnd 走同一套 trace 窄化与体积上限（T250）。
  const details = event.details;
  const trace =
    details?.trace !== undefined && sizeOf(details) <= MAX_DETAILS_CHARS
      ? parseAgentTrace(details.trace)
      : undefined;
  if (event.text.length === 0 && !trace) return state;

  const truncated = truncateText(event.text, MAX_TOOL_OUTPUT_CHARS);
  const draft = draftOf(state);
  draft.messages[index] = {
    ...node,
    status: "running",
    ...(event.text.length > 0 ? { output: truncated.text } : {}),
    ...(truncated.truncated ? { outputTruncated: true } : {}),
    ...(trace ? { trace } : {}),
  };
  return commit(draft);
}

/** `tool_execution_end`：落定状态、输出与耗时。 */
function onToolEnd(
  state: TranscriptState,
  event: Extract<PiEvent, { type: "tool_execution_end" }>,
): TranscriptState {
  const id = `tool-${event.toolCallId}`;
  const index = state.indexes.get(id);
  const truncated = truncateText(event.text, MAX_TOOL_OUTPUT_CHARS);
  const draft = draftOf(state);
  // 扩展工具返回的 details 里可能带执行过程/失败原因（pi_subagent 走这条路径）。
  // details 属于不可信输入：过大直接忽略，字段也要截断。
  const details = event.details;
  const agentError =
    typeof details?.error === "string" ? truncateText(details.error, MAX_AGENT_ERROR_CHARS).text : undefined;
  // 体积过大时只丢过程（trace 可能很大）；error 小且重要，仍然保留。
  const trace =
    details?.trace !== undefined && sizeOf(details) <= MAX_DETAILS_CHARS
      ? parseAgentTrace(details.trace)
      : undefined;

  // guard 拒绝时可能没有 tool_execution_start（工具未执行），这里补一张终态卡片，
  // 否则用户只看到助手文本，不知道"被拒绝"发生在哪一步。
  if (index === undefined) {
    const seq = (draft.seq += 1);
    setNode(draft, id, {
      kind: "tool",
      id,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      args: argsOf(event.args),
      status: event.isError ? "error" : "ok",
      output: truncated.text,
      isError: event.isError,
      ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      ...(truncated.truncated ? { outputTruncated: true } : {}),
      ...(trace ? { trace } : {}),
      ...(agentError ? { agentError } : {}),
      ts: seq,
    });
    return commit(draft);
  }

  const node = state.messages[index];
  if (!node || node.kind !== "tool") return state;

  draft.messages[index] = {
    ...node,
    status: event.isError ? "error" : "ok",
    output: truncated.text,
    isError: event.isError,
    ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
    ...(truncated.truncated || node.outputTruncated ? { outputTruncated: true } : {}),
    ...(trace ? { trace } : {}),
    ...(agentError ? { agentError } : {}),
  };
  return commit(draft);
}

/**
 * 裁剪 trace 步骤参数：键数封顶、字符串截断，嵌套值序列化后同样截断，
 * 避免不可信 details 把任意深/大的结构带进卡片（T250）。
 */
function clipArgs(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
    if (typeof item === "string") {
      result[key] = truncateText(item, 300).text;
      continue;
    }
    try {
      const serialized = JSON.stringify(item);
      if (serialized === undefined) continue;
      result[key] = serialized.length > 300 ? `${serialized.slice(0, 300)}…` : (JSON.parse(serialized) as unknown);
    } catch {
      // 不可序列化的值直接丢弃，不让单键弄坏整份 trace。
    }
  }
  return result;
}

/** 窄化 details.trace：只接受我们定义的两种步骤，最多 200 条。 */
function parseAgentTrace(value: unknown): AgentTraceStep[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const steps: AgentTraceStep[] = [];
  for (const raw of value.slice(0, 200)) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Record<string, unknown>;
    if (item.kind === "text" && typeof item.text === "string") {
      steps.push({ kind: "text", text: truncateText(item.text, MAX_TRACE_TEXT_CHARS).text });
      continue;
    }
    if (item.kind !== "tool" || typeof item.id !== "string" || typeof item.tool !== "string") continue;
    if (typeof item.args !== "object" || item.args === null || Array.isArray(item.args)) continue;
    if (item.status !== "running" && item.status !== "ok" && item.status !== "error") continue;
    steps.push({
      kind: "tool",
      id: item.id,
      tool: item.tool,
      args: clipArgs(item.args),
      status: item.status,
      ...(typeof item.output === "string"
        ? { output: truncateText(item.output, MAX_TRACE_TEXT_CHARS).text }
        : {}),
      ...(typeof item.durationMs === "number" && Number.isFinite(item.durationMs)
        ? { durationMs: item.durationMs }
        : {}),
    });
  }
  return steps.length > 0 ? steps : undefined;
}

/** `bash_execution_update`：追加到对应的 bash 卡片（不是整段替换）。 */
function onBashDelta(
  state: TranscriptState,
  event: Extract<PiEvent, { type: "bash_delta" }>,
): TranscriptState {
  const id = `tool-${event.id}`;
  const index = state.indexes.get(id);
  if (index === undefined) return state;
  const node = state.messages[index];
  if (!node || node.kind !== "tool") return state;
  if (node.status !== "running") return state;

  const merged = truncateText(`${node.output ?? ""}${event.delta}`, MAX_TOOL_OUTPUT_CHARS);
  const draft = draftOf(state);
  draft.messages[index] = {
    ...node,
    status: "running",
    output: merged.text,
    ...(merged.truncated ? { outputTruncated: true } : {}),
  };
  return commit(draft);
}

/** `compaction_start`：插入分隔条，等 `compaction_end` 补上数字或错误。 */
function onCompactionStart(state: TranscriptState, reason: string): TranscriptState {
  const draft = draftOf(state);
  const id = `compaction-${nextSyntheticSuffix(draft)}-${reason}`;
  draft.activeCompactionId = id;
  setNode(draft, id, { kind: "divider", id, variant: "compaction", detail: reason });
  return commit(draft);
}

/** `compaction_end`：成功显示 `before → after`，失败显示错误文本。 */
function onCompactionEnd(
  state: TranscriptState,
  event: Extract<PiEvent, { type: "compaction_end" }>,
): TranscriptState {
  const id = state.activeCompactionId;
  if (!id) return state;
  const index = state.indexes.get(id);
  if (index === undefined) return state;
  const node = state.messages[index];
  if (!node || node.kind !== "divider") return state;

  let detail = event.reason;
  if (event.aborted) detail = "aborted";
  else if (event.errorMessage) detail = event.errorMessage;
  else if (event.tokensBefore !== undefined && event.estimatedTokensAfter !== undefined) {
    detail = `${formatTokens(event.tokensBefore)} → ${formatTokens(event.estimatedTokensAfter)}`;
  }

  const draft = draftOf(state);
  draft.messages[index] = { ...node, detail };
  draft.activeCompactionId = null;
  return commit(draft);
}

/** `extension_error`：黄条，不阻断（rpc-adapter.md §7）。 */
function onExtensionError(
  state: TranscriptState,
  event: Extract<PiEvent, { type: "extension_error" }>,
): TranscriptState {
  const draft = draftOf(state);
  const id = `error-${nextSyntheticSuffix(draft)}`;
  setNode(draft, id, {
    kind: "error",
    id,
    text: `${event.extensionPath} · ${event.event}: ${event.error}`,
  });
  return commit(draft);
}

/**
 * 收尾仍标记 running 的“transcript 自有”工具卡片（end 事件可能丢失）。
 *
 * 只处理 `tool-*`：`pi-agent-*` / `bash-*` 是宿主自己的卡片，可能跨 turn 运行，
 * 不能因为主 agent settle 就把它们标成失败。
 */
export function settleTranscript(state: TranscriptState): TranscriptState {
  let changed = false;
  const draft = draftOf(state);
  for (let index = 0; index < draft.messages.length; index += 1) {
    const node = draft.messages[index];
    if (
      node?.kind !== "tool" ||
      node.status !== "running" ||
      !node.id.startsWith("tool-") ||
      // `!` shell 卡片也落在 tool-* 下（toolCallId=bash-N），可能跨 turn 运行。
      node.toolCallId.startsWith("bash-")
    ) {
      continue;
    }
    draft.messages[index] = { ...node, status: "error", isError: true };
    changed = true;
  }
  return changed ? commit(draft) : state;
}

/**
 * 收尾时清理流式占位：空的 text/thinking（redacted 除外）一律丢弃，其余块统一标 done
 * （跳号补齐或 start/end 空内容都会留下空占位，T250）。
 */
function settleBlocks(blocks: readonly Block[]): Block[] {
  return blocks
    .filter(
      (block) =>
        !(
          (block.kind === "text" || (block.kind === "thinking" && !block.redacted)) &&
          block.text.length === 0
        ),
    )
    .map((block) => (block.done ? block : { ...block, done: true }));
}

/** `agent_settled`：清活动消息；被中止时补分隔条，并让仍在流式的消息收尾（铁律 6）。 */
function onAgentSettled(state: TranscriptState, aborted: boolean): TranscriptState {
  const settled = settleTranscript(state);
  const activeId = settled.activeAssistantId;
  if (!aborted) {
    if (activeId === null) return settled;
    const draft = draftOf(settled);
    const index = draft.indexes.get(activeId);
    const node = index === undefined ? undefined : draft.messages[index];
    let changed = false;
    // message_end 可能缺失/迟到：settle 时也要收尾；即使已 non-streaming，也清理可能残留的空占位。
    if (index !== undefined && node && node.kind === "assistant") {
      const blocks = settleBlocks(node.blocks);
      const blocksChanged =
        blocks.length !== node.blocks.length || blocks.some((block, at) => block !== node.blocks[at]);
      if (node.streaming || blocksChanged) {
        draft.messages[index] = { ...node, streaming: false, blocks };
        changed = true;
      }
    }
    if (draft.activeAssistantId !== null) {
      draft.activeAssistantId = null;
      changed = true;
    }
    return changed ? commit(draft) : settled;
  }

  const draft = draftOf(settled);
  if (activeId) {
    const index = draft.indexes.get(activeId);
    const node = index === undefined ? undefined : draft.messages[index];
    if (index !== undefined && node && node.kind === "assistant") {
      draft.messages[index] = {
        ...node,
        streaming: false,
        blocks: settleBlocks(node.blocks),
        stopReason: node.stopReason ?? "aborted",
      };
    }
    draft.activeAssistantId = null;
  }
  if (!draft.abortedDividerPending) {
    const id = `aborted-${nextSyntheticSuffix(draft)}`;
    setNode(draft, id, { kind: "divider", id, variant: "aborted", detail: "aborted" });
    draft.abortedDividerPending = true;
  }
  return commit(draft);
}

/** 助手消息落定后重置中止标记，下一轮中止还能再补分隔条。 */
export function resetAbortMarker(state: TranscriptState): TranscriptState {
  if (!state.abortedDividerPending) return state;
  return { ...state, abortedDividerPending: false };
}

/**
 * 用 `get_messages` 的历史重建消息树（会话恢复 / webview 重建）。
 *
 * 逐条走 `message_start` + `message_end`，保证与实时流走同一套归约逻辑；
 * toolResult 消息没有对应的 tool_execution_* 事件，这里合成一次
 * `tool_execution_end` 重建只读工具卡片（args 不可得，显示为 {}）。
 */
export function seedTranscript(messages: readonly PiMessage[]): TranscriptState {
  let state = createTranscriptState();

  // 历史里 toolResult 只带输出，参数在 assistant 的 toolCall 块上；先建索引再合成卡片。
  const argsById = new Map<string, Record<string, unknown>>();
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type !== "toolCall" || !block.id) continue;
      // 旧/外部 transcript 可能把 arguments 存成 JSON 字符串。
      let parsed: unknown = block.arguments;
      if (typeof parsed === "string") {
        try {
          parsed = JSON.parse(parsed);
        } catch {
          parsed = undefined;
        }
      }
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        argsById.set(block.id, parsed as Record<string, unknown>);
      }
    }
  }

  for (const message of messages) {
    if (message.role === "toolResult") {
      const result = message as PiMessage & { toolCallId?: string; toolName?: string; isError?: boolean; durationMs?: number };
      if (result.toolCallId && result.toolName) {
        const args = argsById.get(result.toolCallId);
        state = reduceTranscript(state, {
          type: "tool_execution_end",
          toolCallId: result.toolCallId,
          toolName: result.toolName,
          text: toolResultText({ content: result.content, structuredContent: result.structuredContent }),
          isError: result.isError === true,
          durationMs: result.durationMs,
          ...(args ? { args } : {}),
          ...(toDetails(result.details) ? { details: toDetails(result.details) ?? {} } : {}),
        });
      }
      continue;
    }
    state = reduceTranscript(state, { type: "message_start", message });
    state = reduceTranscript(state, { type: "message_end", message });
  }
  return state;
}
