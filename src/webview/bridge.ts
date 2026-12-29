/**
 * webview ↔ extension host 的收发口。
 *
 * webview 只发意图、只收补丁；不做协议解析，也不持有业务状态（铁律 14）。
 * 宿主消息在进入 store 之前统一做形状校验与清洗：单条坏节点只丢该节点，不能连坐整包。
 */
import type {
  AgentTraceStep,
  Block,
  ChatState,
  ComposerPill,
  HostToWebview,
  MessageNode,
  TranscriptOp,
  UsageSummary,
  WebviewToHost,
} from "../shared/protocol";

const api = acquireVsCodeApi();

/** 发一条意图消息给宿主。 */
export function postToHost(message: WebviewToHost): void {
  api.postMessage(message);
}

/** 畸形消息告警的节流窗口（5s），现场诊断用且不刷屏。 */
const DROP_WARN_INTERVAL_MS = 5_000;
let lastDropWarnAt = -DROP_WARN_INTERVAL_MS;

/** 限频记录一条被丢弃的畸形宿主消息；不参与业务状态。 */
function warnDropped(reason: string): void {
  const now = Date.now();
  if (now - lastDropWarnAt < DROP_WARN_INTERVAL_MS) return;
  lastDropWarnAt = now;
  console.warn(`[pi-bridge] 忽略畸形宿主消息: ${reason}`);
}

/** 订阅宿主消息；返回注销函数。 */
export function onHostMessage(handler: (message: HostToWebview) => void): () => void {
  const listener = (event: MessageEvent<unknown>): void => {
    const message = parseHostMessage(event.data);
    if (!message) return;
    handler(message);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

/** 普通对象（排除 null 与数组）。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 有限数字。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 可空字符串。 */
function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

/** 字符串数组。 */
function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** 枚举字符串成员判定。 */
function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

const CONNECTIONS = ["starting", "ready", "crashed", "missing"] as const;
const RUN_STATES = ["idle", "running", "waiting-user", "aborted"] as const;
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const GUIDE_REASONS = ["pi-missing", "handshake-failed", "startup-failed", "no-workspace"] as const;
const APPROVAL_WRITE = ["preview", "perTool", "autoApprove", "auto"] as const;
const APPROVAL_BASH = ["deny-dangerous", "confirm", "autoApprove", "auto"] as const;
const APPROVAL_OTHER = ["off", "confirm", "autoApprove"] as const;
const NOTICE_LEVELS = ["info", "warn", "error"] as const;
const TOOL_STATUSES = ["pending", "running", "ok", "error"] as const;
const TOOL_APPROVALS = ["applied", "approved", "rejected", "auto"] as const;
const TRACE_STATUSES = ["running", "ok", "error"] as const;
const DIVIDER_VARIANTS = ["compaction", "aborted", "branch", "trimmed"] as const;
const COMMAND_SOURCES = ["prompt", "skill", "extension", "local"] as const;
const GOAL_STATUSES = ["active", "paused", "complete"] as const;

/** 校验并拷贝一个流式内容块；字段不合法返回 null。 */
function normalizeBlock(value: unknown): Block | null {
  if (!isPlainObject(value)) return null;
  if (value.kind === "text") {
    if (typeof value.text !== "string" || typeof value.done !== "boolean") return null;
    return { kind: "text", text: value.text, done: value.done };
  }
  if (value.kind === "thinking") {
    if (typeof value.text !== "string" || typeof value.done !== "boolean") return null;
    if (value.redacted !== undefined && typeof value.redacted !== "boolean") return null;
    return value.redacted
      ? { kind: "thinking", text: value.text, done: value.done, redacted: true }
      : { kind: "thinking", text: value.text, done: value.done };
  }
  if (value.kind === "toolcall") {
    if (
      typeof value.toolCallId !== "string" ||
      typeof value.name !== "string" ||
      typeof value.argsJson !== "string" ||
      typeof value.done !== "boolean"
    ) {
      return null;
    }
    return {
      kind: "toolcall",
      toolCallId: value.toolCallId,
      name: value.name,
      argsJson: value.argsJson,
      done: value.done,
    };
  }
  return null;
}

/**
 * 清洗 assistant.blocks：跳过 null/undefined 洞（结构化克隆可能产生），
 * 但真正的畸形 block 让整个节点作废（由 op 层过滤），避免错误内容进渲染。
 *
 * 压缩后 webview 的 block 下标不与宿主 `contentIndex` 一一对应：渲染只按顺序展示，
 * 不要跨侧拿下标做增量写入。
 */
function normalizeBlocks(value: readonly unknown[]): Block[] | null {
  const blocks: Block[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const raw = value[index];
    if (raw === undefined || raw === null) continue;
    const block = normalizeBlock(raw);
    if (!block) return null;
    blocks.push(block);
  }
  return blocks;
}

/** 校验可选 usage；字段不完整/不是有限数字时丢弃该可选字段。 */
function normalizeUsage(value: unknown): UsageSummary | undefined {
  if (!isPlainObject(value)) return undefined;
  if (
    !isFiniteNumber(value.input) ||
    !isFiniteNumber(value.output) ||
    !isFiniteNumber(value.total) ||
    !isFiniteNumber(value.cost)
  ) {
    return undefined;
  }
  return { input: value.input, output: value.output, total: value.total, cost: value.cost };
}

/** 校验并拷贝一条子代理 trace 步骤；非法返回 null。 */
function normalizeTraceStep(value: unknown): AgentTraceStep | null {
  if (!isPlainObject(value)) return null;
  if (value.kind === "text") {
    return typeof value.text === "string" ? { kind: "text", text: value.text } : null;
  }
  if (value.kind !== "tool") return null;
  if (
    typeof value.id !== "string" ||
    typeof value.tool !== "string" ||
    !isPlainObject(value.args) ||
    !isOneOf(value.status, TRACE_STATUSES)
  ) {
    return null;
  }
  const step: Extract<AgentTraceStep, { kind: "tool" }> = {
    kind: "tool",
    id: value.id,
    tool: value.tool,
    args: value.args,
    status: value.status,
  };
  if (typeof value.output === "string") step.output = value.output;
  if (isFiniteNumber(value.durationMs)) step.durationMs = value.durationMs;
  return step;
}

/** 清洗可选 trace：非法数组/步骤丢弃，保证渲染端只看到合法步骤。 */
function normalizeTrace(value: unknown): AgentTraceStep[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const steps: AgentTraceStep[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const step = normalizeTraceStep(value[index]);
    if (step) steps.push(step);
  }
  return steps.length > 0 ? steps : undefined;
}

/**
 * 按 kind 完整校验并拷贝一个消息节点；非法返回 null。
 *
 * 调用方（op 层）只丢弃该节点/该 op，不连坐同包其它节点（T248/T250）。
 */
function normalizeNode(value: unknown): MessageNode | null {
  if (!isPlainObject(value) || typeof value.id !== "string" || typeof value.kind !== "string") {
    return null;
  }
  switch (value.kind) {
    case "user": {
      if (typeof value.text !== "string" || !isFiniteNumber(value.ts)) return null;
      const node: Extract<MessageNode, { kind: "user" }> = {
        kind: "user",
        id: value.id,
        text: value.text,
        ts: value.ts,
      };
      if (isFiniteNumber(value.imageCount)) node.imageCount = value.imageCount;
      return node;
    }
    case "error":
      return typeof value.text === "string"
        ? { kind: "error", id: value.id, text: value.text }
        : null;
    case "assistant": {
      if (
        !isFiniteNumber(value.ts) ||
        typeof value.streaming !== "boolean" ||
        !Array.isArray(value.blocks)
      ) {
        return null;
      }
      const blocks = normalizeBlocks(value.blocks);
      if (!blocks) return null;
      const node: Extract<MessageNode, { kind: "assistant" }> = {
        kind: "assistant",
        id: value.id,
        blocks,
        streaming: value.streaming,
        ts: value.ts,
      };
      if (typeof value.stopReason === "string") node.stopReason = value.stopReason;
      if (typeof value.errorMessage === "string") node.errorMessage = value.errorMessage;
      const usage = normalizeUsage(value.usage);
      if (usage) node.usage = usage;
      return node;
    }
    case "tool": {
      if (
        !isFiniteNumber(value.ts) ||
        typeof value.toolCallId !== "string" ||
        typeof value.toolName !== "string" ||
        !isPlainObject(value.args) ||
        !isOneOf(value.status, TOOL_STATUSES)
      ) {
        return null;
      }
      const node: Extract<MessageNode, { kind: "tool" }> = {
        kind: "tool",
        id: value.id,
        toolCallId: value.toolCallId,
        toolName: value.toolName,
        args: value.args,
        status: value.status,
        ts: value.ts,
      };
      if (typeof value.output === "string") node.output = value.output;
      if (typeof value.outputTruncated === "boolean") node.outputTruncated = value.outputTruncated;
      if (typeof value.isError === "boolean") node.isError = value.isError;
      if (isFiniteNumber(value.durationMs)) node.durationMs = value.durationMs;
      const trace = normalizeTrace(value.trace);
      if (trace) node.trace = trace;
      if (typeof value.agentError === "string") node.agentError = value.agentError;
      if (isOneOf(value.approval, TOOL_APPROVALS)) node.approval = value.approval;
      return node;
    }
    case "divider": {
      if (!isOneOf(value.variant, DIVIDER_VARIANTS)) return null;
      const node: Extract<MessageNode, { kind: "divider" }> = {
        kind: "divider",
        id: value.id,
        variant: value.variant,
      };
      if (typeof value.detail === "string") node.detail = value.detail;
      return node;
    }
    default:
      return null;
  }
}

/** 清洗单条 transcript 补丁；返回 null 表示丢弃该 op（不连坐同包其它 op）。 */
function normalizeTranscriptOp(value: unknown): TranscriptOp | null {
  if (!isPlainObject(value)) {
    warnDropped("transcript op 不是对象");
    return null;
  }
  if (value.kind === "reset") {
    if (!Array.isArray(value.nodes)) {
      warnDropped("reset.nodes 不是数组");
      return null;
    }
    const nodes: MessageNode[] = [];
    let dropped = 0;
    for (let index = 0; index < value.nodes.length; index += 1) {
      const node = normalizeNode(value.nodes[index]);
      if (node) nodes.push(node);
      else dropped += 1;
    }
    if (dropped > 0) warnDropped(`reset 丢弃 ${dropped} 个非法节点`);
    return { kind: "reset", nodes };
  }
  if (value.kind === "upsert") {
    if (!Number.isInteger(value.index) || (value.index as number) < 0) {
      warnDropped("upsert.index 不是非负整数");
      return null;
    }
    const node = normalizeNode(value.node);
    if (!node) {
      warnDropped("upsert.node 不合法");
      return null;
    }
    return { kind: "upsert", index: value.index as number, node };
  }
  warnDropped("未知的 transcript op");
  return null;
}

/** 校验并拷贝 ComposerPill（字段与 Rendering/宿主使用一致，T250）。 */
function normalizePill(value: unknown): ComposerPill | null {
  if (!isPlainObject(value) || typeof value.id !== "string") return null;
  if (value.kind === "selection") {
    if (
      typeof value.path !== "string" ||
      typeof value.label !== "string" ||
      typeof value.language !== "string" ||
      typeof value.code !== "string" ||
      !isFiniteNumber(value.startLine) ||
      !isFiniteNumber(value.endLine)
    ) {
      return null;
    }
    return {
      id: value.id,
      kind: "selection",
      path: value.path,
      startLine: value.startLine,
      endLine: value.endLine,
      language: value.language,
      code: value.code,
      label: value.label,
    };
  }
  if (value.kind === "image") {
    if (
      typeof value.mimeType !== "string" ||
      typeof value.data !== "string" ||
      typeof value.name !== "string" ||
      !isFiniteNumber(value.bytes)
    ) {
      return null;
    }
    return {
      id: value.id,
      kind: "image",
      mimeType: value.mimeType,
      data: value.data,
      name: value.name,
      bytes: value.bytes,
    };
  }
  return null;
}

/** 校验模型信息。 */
function isModelInfo(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.provider === "string" &&
    isFiniteNumber(value.contextWindow) &&
    isFiniteNumber(value.maxTokens) &&
    typeof value.reasoning === "boolean" &&
    isPlainObject(value.cost) &&
    isFiniteNumber(value.cost.input) &&
    isFiniteNumber(value.cost.output) &&
    isFiniteNumber(value.cost.cacheRead) &&
    isFiniteNumber(value.cost.cacheWrite)
  );
}

/** 校验客户端设置（含三段审批模式）。 */
function isClientSettings(value: unknown): boolean {
  if (!isPlainObject(value) || !isPlainObject(value.approval)) return false;
  const approval = value.approval;
  return (
    typeof value.showThinking === "boolean" &&
    isOneOf(value.streamingDefault, ["steer", "followUp"] as const) &&
    isFiniteNumber(value.maxPromptImages) &&
    isOneOf(value.sendKey, ["enter", "mod+enter"] as const) &&
    isOneOf(value.queueModifier, ["alt", "mod"] as const) &&
    isOneOf(value.notifyOnComplete, ["never", "unfocused", "always"] as const) &&
    isOneOf(value.extensionUiLayout, ["auto", "inline", "drawer"] as const) &&
    isFiniteNumber(value.drawerHeight) &&
    isOneOf(approval.write, APPROVAL_WRITE) &&
    isOneOf(approval.bash, APPROVAL_BASH) &&
    isOneOf(approval.other, APPROVAL_OTHER)
  );
}

/** 校验引导页数据。 */
function isGuideInfo(value: unknown): boolean {
  if (value === null) return true;
  if (!isPlainObject(value)) return false;
  return (
    isOneOf(value.reason, GUIDE_REASONS) &&
    (value.detail === undefined || typeof value.detail === "string") &&
    typeof value.installCommand === "string"
  );
}

/** 校验自动重试状态。 */
function isRetryState(value: unknown): boolean {
  if (value === null) return true;
  if (!isPlainObject(value)) return false;
  return (
    isFiniteNumber(value.attempt) &&
    isFiniteNumber(value.maxAttempts) &&
    isFiniteNumber(value.delayMs) &&
    typeof value.errorMessage === "string" &&
    isFiniteNumber(value.startedAt)
  );
}

/** 校验会话统计。 */
function isSessionStats(value: unknown): boolean {
  if (value === null) return true;
  if (!isPlainObject(value) || !isPlainObject(value.tokens)) return false;
  const tokens = value.tokens;
  if (
    !isFiniteNumber(tokens.input) ||
    !isFiniteNumber(tokens.output) ||
    !isFiniteNumber(tokens.cacheRead) ||
    !isFiniteNumber(tokens.cacheWrite) ||
    !isFiniteNumber(tokens.total) ||
    !isFiniteNumber(value.cost)
  ) {
    return false;
  }
  if (value.toolCalls !== undefined && !isFiniteNumber(value.toolCalls)) return false;
  if (value.context === null) return true;
  if (!isPlainObject(value.context)) return false;
  return (
    (value.context.tokens === null || isFiniteNumber(value.context.tokens)) &&
    isFiniteNumber(value.context.contextWindow) &&
    (value.context.percent === null || isFiniteNumber(value.context.percent))
  );
}

/** 校验运行子阶段。 */
function isRunPhase(value: unknown): boolean {
  if (value === null) return true;
  if (!isPlainObject(value)) return false;
  switch (value.kind) {
    case "thinking":
    case "compacting":
    case "waiting":
      return true;
    case "tool":
      return typeof value.tool === "string";
    case "retrying":
      return isFiniteNumber(value.attempt) && isFiniteNumber(value.maxAttempts);
    default:
      return false;
  }
}

/** 校验一个通知。 */
function isNotice(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    isOneOf(value.level, NOTICE_LEVELS) &&
    typeof value.text === "string" &&
    isFiniteNumber(value.ts) &&
    (value.ttlMs === undefined ||
      (isFiniteNumber(value.ttlMs) && Number.isInteger(value.ttlMs) && value.ttlMs >= 0)) &&
    (value.afterId === undefined || (typeof value.afterId === "string" && value.afterId.length > 0))
  );
}

/** 校验状态 chip。 */
function isStatusChip(value: unknown): boolean {
  return isPlainObject(value) && typeof value.key === "string" && typeof value.text === "string";
}

/** 校验编辑器 widget。 */
function isWidgetState(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.key === "string" &&
    isOneOf(value.placement, ["aboveEditor", "belowEditor"] as const) &&
    isStringArray(value.lines)
  );
}

/** 校验 `/` 补全命令。 */
function isSlashCommand(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.name === "string" &&
    typeof value.description === "string" &&
    isOneOf(value.source, COMMAND_SOURCES)
  );
}

/** 校验目标状态。 */
function isGoalState(value: unknown): boolean {
  if (value === null) return true;
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.objective === "string" &&
    isOneOf(value.status, GOAL_STATUSES) &&
    (value.reason === undefined || typeof value.reason === "string") &&
    isFiniteNumber(value.rounds) &&
    isFiniteNumber(value.maxRounds) &&
    isFiniteNumber(value.stalls) &&
    typeof value.boot === "string" &&
    isFiniteNumber(value.updatedAt)
  );
}

/** 校验提案文件摘要。 */
function isProposalFile(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.path === "string" &&
    typeof value.existed === "boolean" &&
    isFiniteNumber(value.additions) &&
    isFiniteNumber(value.deletions) &&
    (value.approximate === undefined || typeof value.approximate === "boolean") &&
    (value.truncated === undefined || typeof value.truncated === "boolean")
  );
}

/** 校验写盘/未知工具提案摘要。 */
function isProposalSummary(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.toolName === "string" &&
    (value.command === null || typeof value.command === "string") &&
    Array.isArray(value.files) &&
    value.files.every(isProposalFile) &&
    (value.reason === undefined || typeof value.reason === "string") &&
    (value.argsPreview === undefined || typeof value.argsPreview === "string")
  );
}

/** 校验问卷选项。 */
function isAskFormOption(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.label === "string" &&
    (value.description === undefined || typeof value.description === "string")
  );
}

/** 校验问卷单题。 */
function isAskFormQuestion(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.question === "string" &&
    (value.header === undefined || typeof value.header === "string") &&
    Array.isArray(value.options) &&
    value.options.every(isAskFormOption) &&
    (value.multiSelect === undefined || typeof value.multiSelect === "boolean") &&
    (value.allowOther === undefined || typeof value.allowOther === "boolean")
  );
}

/** 校验多选表单选项。 */
function isMultiSelectOption(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.label === "string" &&
    (value.description === undefined || typeof value.description === "string")
  );
}

/** 校验扩展交互请求（9 种方法中的全部线上/内部形态）。 */
function isDialogRequest(value: unknown): boolean {
  if (
    !isPlainObject(value) ||
    typeof value.id !== "string" ||
    typeof value.title !== "string" ||
    typeof value.method !== "string" ||
    (value.timeout !== undefined && !isFiniteNumber(value.timeout))
  ) {
    return false;
  }
  switch (value.method) {
    case "confirm":
      return value.message === undefined || typeof value.message === "string";
    case "select":
      return (
        isStringArray(value.options) &&
        (value.proposal === undefined || isProposalSummary(value.proposal))
      );
    case "input":
      return value.placeholder === undefined || typeof value.placeholder === "string";
    case "editor":
      return value.prefill === undefined || typeof value.prefill === "string";
    case "askForm":
      return Array.isArray(value.questions) && value.questions.every(isAskFormQuestion);
    case "multiSelect":
      return (
        typeof value.question === "string" &&
        Array.isArray(value.options) &&
        value.options.every(isMultiSelectOption) &&
        (value.instructions === undefined || typeof value.instructions === "string")
      );
    default:
      return false;
  }
}

/** 完整校验 ChatState 的渲染必需字段与嵌套结构（T250）。 */
function isChatState(value: unknown): value is ChatState {
  if (!isPlainObject(value)) return false;
  if (value.locale !== "en" && value.locale !== "zh-CN") return false;
  if (!isOneOf(value.connection, CONNECTIONS) || !isOneOf(value.run, RUN_STATES)) return false;
  if (!isGuideInfo(value.guide) || !isRetryState(value.retry) || !isSessionStats(value.stats)) {
    return false;
  }
  if (!isRunPhase(value.phase) || !isGoalState(value.goal)) return false;
  if (!isPlainObject(value.identity)) return false;
  if (
    !isNullableString(value.identity.sessionId) ||
    !isNullableString(value.identity.sessionFile) ||
    !isNullableString(value.identity.name)
  ) {
    return false;
  }
  if (!isPlainObject(value.counts)) return false;
  if (!isFiniteNumber(value.counts.messages) || !isFiniteNumber(value.counts.pending)) return false;
  if (!isPlainObject(value.git)) return false;
  if (
    !(value.git.isRepo === null || typeof value.git.isRepo === "boolean") ||
    !isFiniteNumber(value.git.revertableFiles)
  ) {
    return false;
  }
  if (typeof value.trusted !== "boolean" || !isNullableString(value.remoteName)) return false;
  if (!(value.runStartedAt === null || isFiniteNumber(value.runStartedAt))) return false;
  if (!isPlainObject(value.modes)) return false;
  if (
    !isOneOf(value.modes.steering, ["all", "one-at-a-time"] as const) ||
    !isOneOf(value.modes.followUp, ["all", "one-at-a-time"] as const)
  ) {
    return false;
  }
  if (!isPlainObject(value.automation)) return false;
  if (
    !(value.automation.autoCompaction === null || typeof value.automation.autoCompaction === "boolean") ||
    typeof value.automation.autoRetry !== "boolean"
  ) {
    return false;
  }
  if (
    !Array.isArray(value.recentSessions) ||
    !value.recentSessions.every(
      (item) =>
        isPlainObject(item) &&
        typeof item.file === "string" &&
        typeof item.label === "string" &&
        typeof item.meta === "string",
    )
  ) {
    return false;
  }
  if (value.model !== null && !isModelInfo(value.model)) return false;
  if (!isPlainObject(value.thinking)) return false;
  if (
    !(value.thinking.current === null || isOneOf(value.thinking.current, THINKING_LEVELS)) ||
    !Array.isArray(value.thinking.available) ||
    !value.thinking.available.every((level) => isOneOf(level, THINKING_LEVELS))
  ) {
    return false;
  }
  if (!isPlainObject(value.queue)) return false;
  if (!isStringArray(value.queue.steering) || !isStringArray(value.queue.followUp)) return false;
  if (!Array.isArray(value.dialogs) || !value.dialogs.every(isDialogRequest)) return false;
  if (
    !Array.isArray(value.chips) ||
    !value.chips.every(isStatusChip) ||
    !Array.isArray(value.widgets) ||
    !value.widgets.every(isWidgetState) ||
    !Array.isArray(value.notices) ||
    !value.notices.every(isNotice)
  ) {
    return false;
  }
  if (!isPlainObject(value.capabilities)) return false;
  if (
    typeof value.capabilities.models !== "boolean" ||
    typeof value.capabilities.thinking !== "boolean" ||
    !isFiniteNumber(value.capabilities.commands)
  ) {
    return false;
  }
  if (!isPlainObject(value.process)) return false;
  if (
    !(value.process.pid === null || isFiniteNumber(value.process.pid)) ||
    !isFiniteNumber(value.process.restarts) ||
    !isNullableString(value.process.executable) ||
    (value.process.rssBytes !== undefined &&
      value.process.rssBytes !== null &&
      !isFiniteNumber(value.process.rssBytes))
  ) {
    return false;
  }
  if (!isClientSettings(value.settings)) return false;
  if (!Array.isArray(value.models) || !value.models.every(isModelInfo)) return false;
  if (!Array.isArray(value.commands) || !value.commands.every(isSlashCommand)) return false;
  return true;
}

/** 校验并清洗一条宿主 → webview 消息；畸形返回 null。 */
function parseHostMessage(value: unknown): HostToWebview | null {
  if (!isPlainObject(value)) {
    warnDropped("消息不是对象");
    return null;
  }
  switch (value.kind) {
    case "state":
      if (!isChatState(value.state)) {
        warnDropped("state 形状不合法");
        return null;
      }
      return { kind: "state", state: value.state };
    case "transcript": {
      if (!Array.isArray(value.ops)) {
        warnDropped("transcript.ops 不是数组");
        return null;
      }
      if (value.rev !== undefined && !isFiniteNumber(value.rev)) {
        warnDropped("transcript.rev 不合法");
        return null;
      }
      const ops: TranscriptOp[] = [];
      for (const raw of value.ops) {
        const op = normalizeTranscriptOp(raw);
        if (op) ops.push(op);
      }
      // 测试/旧夹具允许不带 rev：store 会跳过顺序校验。
      return value.rev === undefined
        ? { kind: "transcript", ops }
        : { kind: "transcript", ops, rev: value.rev };
    }
    case "composer/text":
    case "composer/append":
      return typeof value.text === "string" ? { kind: value.kind, text: value.text } : null;
    case "composer/pill": {
      const pill = normalizePill(value.pill);
      return pill ? { kind: "composer/pill", pill } : null;
    }
    case "composer/mention":
      return typeof value.path === "string" ? { kind: "composer/mention", path: value.path } : null;
    case "completion/result":
      if (
        typeof value.requestId !== "string" ||
        !Array.isArray(value.items) ||
        !value.items.every(
          (item) =>
            isPlainObject(item) &&
            typeof item.label === "string" &&
            typeof item.detail === "string" &&
            typeof item.insertText === "string",
        )
      ) {
        return null;
      }
      return {
        kind: "completion/result",
        requestId: value.requestId,
        items: value.items as Array<{ label: string; detail: string; insertText: string }>,
      };
    case "tool/thumbnail":
      if (
        typeof value.requestId !== "string" ||
        !(value.dataUrl === null || typeof value.dataUrl === "string")
      ) {
        return null;
      }
      return { kind: "tool/thumbnail", requestId: value.requestId, dataUrl: value.dataUrl };
    default:
      return null;
  }
}
