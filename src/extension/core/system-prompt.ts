/**
 * 当前会话的"系统提示词"还原（D31）。
 *
 * RPC 没有 `get_system_prompt`，但 `get_messages` 返回的是 pi **当前上下文**的消息
 * （已按当前分支与压缩边界重建，含 `role: "system"` 的消息）。系统提示词不是一个字段，
 * 而是把所有 system 消息按顺序 replay 出来的结果 —— 与 pi 自己的 `getCurrentSystemPrompt`
 * 同一套语义：
 *
 * - `content`（字符串或 text block）按出现顺序拼接，段间 `\n\n`；
 * - `sections` 按名字打补丁，后写的覆盖前面的，`null` 表示删除该段；
 * - `toolsAdded` / `toolsRemoved` 按名字增删工具（只用于展示）。
 *
 * 所以这里只做"replay"，不猜造内容、不写盘、不注入对话。
 * 语义参考 pi-ai 的 `getCurrentSystemMessage` / `getSystemMessageText`。
 */

/** 一条工具声明（`toolsAdded` 里是对象，不是字符串）。 */
export interface SystemPromptTool {
  name: string;
}

/** 还原后的提示词。 */
export interface SystemPromptRecord {
  /** 正文：`content` 拼接 + 各分段，按 pi 的渲染方式用 `\n\n` 连接。 */
  text: string;
  /** 所有 system 消息的 `content` 部分（拼接后），面板作为第一段展示。 */
  content: string;
  /** 分段（按 replay 后的插入序；被 `null` 删掉的不出现）。 */
  sections: Array<{ name: string; text: string }>;
  /** replay 中保留下来的工具名（`toolsRemoved` 生效后的结果）。 */
  tools: string[];
  /** 首条 system 消息的时间戳（毫秒，可能为 0）。 */
  timestamp: number;
  /** 参与 replay 的 system 消息条数（>1 说明发生过补丁）。 */
  systemMessageCount: number;
}

/** 读不到提示词的原因（宿主会翻成文案）。 */
export type SystemPromptUnavailable = "no-session" | "no-messages" | "no-system-message" | "read-failed";

/** 解析结果 + 降级信息。 */
export interface SystemPromptRead {
  record: SystemPromptRecord | null;
  unavailable?: SystemPromptUnavailable;
  /** `unavailable` 的补充细节（错误信息等），可为空。 */
  detail?: string;
}

/** 单段展示的上限：再长就在面板里折叠并标注（复制仍是完整文本）。 */
export const SYSTEM_PROMPT_SECTION_DISPLAY_CHARS = 40_000;

/** 把 `content`（字符串或 text block 数组）取成文本。 */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  // 与 pi 一致：只取 `type: "text"` 的块，按块序用 `\n` 拼接（不过滤镜空文本块）。
  return content
    .map((block) => {
      if (typeof block !== "object" || block === null) return null;
      const record = block as Record<string, unknown>;
      return record.type === "text" && typeof record.text === "string" ? record.text : null;
    })
    .filter((text): text is string => text !== null)
    .join("\n");
}

/** `toolsAdded` / `toolsRemoved` 里的工具名（pi 放的是对象）。 */
function toolName(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const name = (value as { name?: unknown }).name;
    return typeof name === "string" ? name : "";
  }
  return "";
}

/** 是否是 system 消息。 */
function isSystemMessage(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && (value as { role?: unknown }).role === "system";
}

/**
 * 按 pi 的语义 replay 一串消息里的 system 消息。
 *
 * @param messages `get_messages` 返回的当前上下文消息
 */
export function replaySystemPrompt(messages: readonly unknown[]): SystemPromptRead {
  const contents: string[] = [];
  const sections = new Map<string, string>();
  const tools = new Map<string, SystemPromptTool>();
  let timestamp: number | undefined;
  let count = 0;

  for (const message of messages) {
    if (!isSystemMessage(message)) continue;
    count += 1;
    const value = message.timestamp;
    // 与 pi 的 `??=` 略有差异：这里 0 也视为“还没拿到”，继续找后面的 timestamp。
    if (typeof value === "number" && (timestamp === undefined || timestamp === 0)) timestamp = value;
    const text = contentText(message.content);
    if (text.length > 0) contents.push(text);
    const patch = message.sections;
    if (typeof patch === "object" && patch !== null) {
      for (const [name, value] of Object.entries(patch as Record<string, unknown>)) {
        if (value === null) sections.delete(name);
        else if (typeof value === "string") sections.set(name, value);
      }
    }
    if (Array.isArray(message.toolsRemoved)) {
      for (const item of message.toolsRemoved) {
        const name = toolName(item);
        if (name) tools.delete(name);
      }
    }
    if (Array.isArray(message.toolsAdded)) {
      for (const item of message.toolsAdded) {
        const name = toolName(item);
        if (name) tools.set(name, { name });
      }
    }
  }

  if (count === 0) return { record: null, unavailable: "no-system-message" };

  const ordered = [...sections.entries()].map(([name, text]) => ({ name, text }));
  // 与 pi 的 `getSystemMessageText` 一致：content 在前，分段按插入序，空值丢掉。
  const content = contents.join("\n\n");
  const text = [content, ...ordered.map((section) => section.text)].filter((part) => part.length > 0).join("\n\n");
  if (text.length === 0) {
    // 纯工具补丁（`sections` 未变、`content` 为空）：没有可展示的提示词正文。
    return { record: null, unavailable: "no-system-message" };
  }

  return {
    record: {
      text,
      content,
      sections: ordered,
      tools: [...tools.keys()],
      timestamp: timestamp ?? 0,
      systemMessageCount: count,
    },
  };
}

/** 面板里的一段（`displaySections` 的结果，可能已折叠）。 */
export interface SystemPromptDisplaySection {
  name: string;
  text: string;
  truncated: boolean;
  totalChars: number;
}

/** 面板需要的全部数据（宿主算好后整页渲染）。 */
export interface SystemPromptPanelData {
  sessionName: string;
  modelName: string;
  messageCount: number;
  /** replay 结果；`record` 为 null 时按 `unavailable` 给说明。 */
  read: SystemPromptRead;
  /** 展示用分段（单段超限已折叠）。 */
  sections: SystemPromptDisplaySection[];
  /** 是否有分段被折叠展示（复制仍是完整文本）。 */
  displayTruncated: boolean;
}

/** 面板数据的数据源（宿主侧能拿到的那几项）。 */
export interface SystemPromptSource {
  sessionName: string;
  modelName: string;
  /** 会话消息数（`state.counts.messages`，与状态抽屉同一口径）。 */
  messageCount: number;
  /** 有没有活动会话。 */
  hasSession: boolean;
  /** `get_messages` 的结果；拿不到时用 `error`。 */
  messages?: readonly unknown[];
  error?: string;
}

/**
 * 把宿主拿到的原始信息组装成面板数据。
 *
 * 纯函数：降级分支（无会话 / 无消息 / 无 system 消息 / 拉取失败）都在这里定，
 * 宿主只负责取数据和渲染。
 *
 * @param source 会话元信息 + 消息或错误
 */
export function buildSystemPromptPanelData(source: SystemPromptSource): SystemPromptPanelData {
  const base: SystemPromptPanelData = {
    sessionName: source.sessionName,
    modelName: source.modelName,
    messageCount: source.messageCount,
    read: { record: null, unavailable: source.hasSession ? "no-messages" : "no-session" },
    sections: [],
    displayTruncated: false,
  };
  if (!source.hasSession) return base;
  if (source.error) return { ...base, read: { record: null, unavailable: "read-failed", detail: source.error } };
  const messages = source.messages ?? [];
  if (messages.length === 0) return base;
  const read = replaySystemPrompt(messages);
  const sections = read.record ? displaySections(read.record) : [];
  return { ...base, read, sections, displayTruncated: sections.some((section) => section.truncated) };
}

/**
 * 面板动作要写进剪贴板的文本；`null` 表示没有可复制的内容。
 *
 * 关键：`copy` 用**完整的** `record.text`（不是展示折叠后的分段），
 * `copy-json` 用 replay 结果的 JSON。
 *
 * @param data 面板当前数据
 * @param action 复制种类
 */
export function systemPromptCopyText(
  data: SystemPromptPanelData,
  action: "copy" | "copy-json",
): string | null {
  const record = data.read.record;
  if (!record) return null;
  return action === "copy-json" ? JSON.stringify(record, null, 2) : record.text;
}

/**
 * 展示用的分段：content 作为第一段，超限时折叠并标注。
 *
 * 只影响展示：`record.text` 始终完整，「复制全文」用它。
 *
 * @param record replay 结果
 */
export function displaySections(record: SystemPromptRecord): Array<{
  name: string;
  text: string;
  truncated: boolean;
  totalChars: number;
}> {
  // 与 pi 的渲染顺序一致：content 在前，分段按插入序；空文本的分段不占位。
  const sections = [
    // content 段用 `content` 做 slug（不用 `prompt`，避开 pi 将来可能出现的同名分段）。
    ...(record.content.length > 0 ? [{ name: "content", text: record.content }] : []),
    ...record.sections,
  ].filter((section) => section.text.length > 0);
  // 没有分段、也没有 content（理论上已在 replay 里判过）时，用整段 `text` 兜底。
  // 段名用 `text`，不用 `prompt`：避免与 pi 将来可能出现的同名分段撞名。
  const list = sections.length > 0 ? sections : [{ name: "text", text: record.text }];
  return list.map((section) => ({
    name: section.name,
    text:
      section.text.length > SYSTEM_PROMPT_SECTION_DISPLAY_CHARS
        ? section.text.slice(0, SYSTEM_PROMPT_SECTION_DISPLAY_CHARS)
        : section.text,
    truncated: section.text.length > SYSTEM_PROMPT_SECTION_DISPLAY_CHARS,
    totalChars: section.text.length,
  }));
}

/** 是否有任一分段被展示折叠（面板内只用 `displayTruncated`，这里给测试与调用方一个直接入口）。 */
export function isDisplayTruncated(record: SystemPromptRecord): boolean {
  return displaySections(record).some((section) => section.truncated);
}
