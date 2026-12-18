/**
 * Copilot Chat 集成的纯逻辑：诊断筛选/排序/格式化、选区报告、参与者 prompt 重组、子代理文本裁剪。
 *
 * 不 import `vscode`：IO 全在 `src/extension/copilot/`，这里只做可单测的格式化与校验
 * （与 `core/editor-actions.ts` 同一套路，见 `docs/proposals/vscode-capabilities.md §5`）。
 */
import type { EditorContext } from "./editor-actions";
import { codeBlock, formatProblems } from "./editor-actions";
import { MAX_MODEL_TEXT } from "../../shared/agent-roles";

/** 诊断严重级；与 `vscode.DiagnosticSeverity` 的显示口径一致。 */
export type ProblemSeverity = "error" | "warning" | "info" | "hint";

/** 一条可展示的问题（已窄化，1-based 行列）。 */
export interface ProblemEntry {
  /** 工作区相对路径；不在工作区内的 URI 由调用方过滤掉。 */
  path: string;
  line: number;
  column: number;
  severity: ProblemSeverity;
  message: string;
  source: string;
}

/** 工具输入 → 查询条件。 */
export interface ProblemQuery {
  /** `all` 或缺省 = 全部严重级。 */
  severity?: ProblemSeverity | "all";
  /** 路径子串（大小写不敏感），例如 `src/core`。 */
  path?: string;
  limit?: number;
}

/** 默认最多返回多少条：够模型判断"哪一片在报错"，又不至于淹没上下文。 */
export const PROBLEM_LIMIT_DEFAULT = 50;

/** 上限；超过这个数应当改用 `path` 过滤，而不是让模型读几千行。 */
export const PROBLEM_LIMIT_MAX = 200;

/** 排序权重：错误在最前（同组内按路径/行号）。 */
const SEVERITY_RANK: Record<ProblemSeverity, number> = { error: 0, warning: 1, info: 2, hint: 3 };

/** 单条诊断消息的展示上限：少数 LSP 会给出整段类型推导，不截会让一条占满屏幕。 */
const MAX_PROBLEM_MESSAGE_CHARS = 500;

/** 归一化 limit：非法/负数回退默认，超过上限截到上限。 */
export function clampProblemLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return PROBLEM_LIMIT_DEFAULT;
  return Math.min(PROBLEM_LIMIT_MAX, Math.max(1, Math.floor(value)));
}

/** 模型给的大小写/近义词都收下；不认识的值视为 `all`。 */
export function parseProblemSeverity(value: unknown): ProblemSeverity | "all" {
  if (typeof value !== "string") return "all";
  const key = value.trim().toLowerCase();
  if (key === "error" || key === "errors") return "error";
  if (key === "warning" || key === "warnings" || key === "warn") return "warning";
  if (key === "info" || key === "information") return "info";
  if (key === "hint" || key === "hints") return "hint";
  return "all";
}

/** 筛选结果：计数永远基于"工作区全量"，不受 severity/path 过滤影响。 */
export interface ProblemSelection {
  shown: ProblemEntry[];
  /** 满足过滤条件的条数（可能大于 `shown.length`）。 */
  matched: number;
  /** 工作区内的总条数。 */
  total: number;
  /** 各严重级条数（全量）。 */
  counts: Record<ProblemSeverity, number>;
  /** 是否因为 limit 截断。 */
  truncated: boolean;
}

/**
 * 按查询条件筛选并排序问题。
 *
 * @param entries 工作区内的全部问题
 * @param query 严重级 / 路径子串 / 上限
 */
export function selectProblems(entries: readonly ProblemEntry[], query: ProblemQuery = {}): ProblemSelection {
  const counts: Record<ProblemSeverity, number> = { error: 0, warning: 0, info: 0, hint: 0 };
  for (const entry of entries) counts[entry.severity] += 1;

  const severity = query.severity && query.severity !== "all" ? query.severity : null;
  const needle = (query.path ?? "").trim().toLowerCase();
  const matched = entries.filter((entry) => {
    if (severity && entry.severity !== severity) return false;
    if (needle && !entry.path.toLowerCase().includes(needle)) return false;
    return true;
  });

  const sorted = [...matched].sort((left, right) => {
    const bySeverity = SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity];
    if (bySeverity !== 0) return bySeverity;
    if (left.path !== right.path) return left.path < right.path ? -1 : 1;
    if (left.line !== right.line) return left.line - right.line;
    return left.column - right.column;
  });

  const limit = clampProblemLimit(query.limit);
  return {
    shown: sorted.slice(0, limit),
    matched: sorted.length,
    total: entries.length,
    counts,
    truncated: sorted.length > limit,
  };
}

/** 一行问题的展示形态：`src/a.ts:12:5 error: msg (tsc)`。 */
export function formatProblemLine(entry: ProblemEntry): string {
  const source = entry.source ? ` (${entry.source})` : "";
  const message =
    entry.message.length > MAX_PROBLEM_MESSAGE_CHARS
      ? `${entry.message.slice(0, MAX_PROBLEM_MESSAGE_CHARS)}…`
      : entry.message;
  // 一条一行：LSP 消息常带换行与项目符号，压掉后才能保证计数与阅读都不串。
  const flat = message.replace(/\s*\n\s*/g, " ");
  return `- ${entry.path}:${entry.line}:${entry.column} ${entry.severity}: ${flat}${source}`;
}

/**
 * 生成给模型看的诊断报告。
 *
 * 零条时**不**说"没有问题"：语言服务器可能还没起来，把区别说清楚，
 * 否则模型会把"LSP 未就绪"当成"代码是对的"（`docs/proposals/vscode-capabilities.md §3.1 A1`）。
 *
 * @param selection 筛选结果
 * @param query 原始查询条件（用于文案）
 * @param options `noWorkspaceFolder`：窗口没打开文件夹时，零条的含义不同
 */
export function formatProblemReport(
  selection: ProblemSelection,
  query: ProblemQuery = {},
  options: { noWorkspaceFolder?: boolean } = {},
): string {
  const { counts, total, matched, shown } = selection;
  if (total === 0) {
    if (options.noWorkspaceFolder) {
      return "No workspace folder is open; only diagnostics from open editors were considered, and none were found. Open a folder for workspace-wide problems, or read the active file with #piSelection.";
    }
    return "No diagnostics are reported for this workspace right now. Language servers may still be starting or may not be installed; this is not proof that the code is correct.";
  }
  const summary = `${counts.error} errors, ${counts.warning} warnings, ${counts.info} infos, ${counts.hint} hints`;
  const filter = describeProblemFilter(query);
  if (matched === 0) {
    return `Workspace has ${total} diagnostics (${summary}), but none match ${filter}.`;
  }
  const raw = shown.map(formatProblemLine).join("\n");
  // 条数有上限，但 200 条 × 500 字符仍能到十几万：再过一道总字符预算，
  // 否则 `#piProblems limit:200` 一次就能把 Copilot 上下文灌满。
  const body = clipForModel(raw, MAX_MODEL_TEXT);
  // 只统计**完整**落在裁剪点之前的行：裁剪在字符处，半个条不算"已展示"。
  const head = body.truncated ? raw.slice(0, MAX_MODEL_TEXT) : raw;
  // 无换行时 lastIndexOf 返回 -1：那时至少也算一条（但视为不完整，仍会落在 tail 里提示）。
  const cutAt = body.truncated ? head.lastIndexOf("\n") : -1;
  const whole = body.truncated ? (cutAt < 0 ? "" : head.slice(0, cutAt + 1)) : head;
  const kept = whole
    .split("\n")
    .filter((line) => line.startsWith("- ")).length;
  const header = `${options.noWorkspaceFolder ? "Diagnostics (no workspace folder)" : "Workspace diagnostics"}: ${total} total (${summary}); ${matched} match ${filter}.`;
  const scope = body.truncated
    ? `Showing ${kept} of ${matched} matches (clipped to ${MAX_MODEL_TEXT} characters).`
    : `Showing ${kept}.`;
  // 字符裁剪时不能再建议 "raise limit"：抬 limit 只会让裁剪更早触发。
  const advice = body.truncated
    ? "Narrow with severity, path or a smaller limit."
    : `Narrow with path, or raise limit (max ${PROBLEM_LIMIT_MAX}).`;
  const tail = matched - kept > 0 ? `\n… ${matched - kept} more not shown. ${advice}` : "";
  return `${header}\n${scope}\n${body.text}${tail}`;
}

/** 过滤条件的人类可读描述（只出现在给模型的文本里）。 */
function describeProblemFilter(query: ProblemQuery): string {
  const parts: string[] = [];
  if (query.severity && query.severity !== "all") parts.push(`severity=${query.severity}`);
  if ((query.path ?? "").trim()) parts.push(`path contains "${query.path?.trim()}"`);
  return parts.length > 0 ? parts.join(" and ") : "no filter";
}

/**
 * 「读当前选区」工具的结果。
 *
 * 空选中时调用方已展开到光标行（与 D25 一致），所以这里只负责排版：
 * 路径 + 行号 + 围栏代码 + 范围内诊断。
 *
 * 必须有上限：用户在 1 万行的文件里 Ctrl+A 时，整份内容不能直接进 Copilot 上下文
 * （`docs/proposals/vscode-capabilities.md §1`）。
 */
export function formatSelectionReport(context: EditorContext | null): string {
  if (!context) {
    // 焦点可能在 Output/webview/git diff 上（它们也有 activeTextEditor，但不是文件）：
    // 直接说“没有活动编辑器”会让用户误以为窗口里没开文件。
    return "No file editor is focused (focus may be on an output/webview panel). Open a file and select code (or place the cursor on a line) and try again.";
  }
  const lines = context.startLine === context.endLine ? `L${context.startLine}` : `L${context.startLine}-${context.endLine}`;
  const cut = context.code.length > MAX_REFERENCE_CHARS;
  const codeText = cut ? context.code.slice(0, MAX_REFERENCE_CHARS) : context.code;
  const parts = [`${context.path} (${lines})`, codeBlock({ code: codeText, language: context.language })];
  // 截断标记必须放在围栏外：放进围栏里模型会当成源码的一部分。
  if (cut) parts.push(`… the selection was truncated (${context.code.length - MAX_REFERENCE_CHARS} chars omitted).`);
  // 不再预 slice：`formatProblems` 负责上限并补"还有 N 条"，
  // 否则选区恰好 10 条诊断时模型会以为这就是全量。
  if (context.diagnostics.length > 0) {
    const diagnostics = context.diagnostics.map((item) => ({
      ...item,
      message:
        item.message.length > MAX_PROBLEM_MESSAGE_CHARS
          ? `${item.message.slice(0, MAX_PROBLEM_MESSAGE_CHARS)}…`
          : item.message,
    }));
    parts.push(`Problems in range:\n${formatProblems(diagnostics)}`);
  }
  return parts.join("\n\n");
}

/** Copilot 里用户附加的引用：文件，或一段选区。 */
export type ParticipantReference =
  | { kind: "file"; path: string }
  | { kind: "selection"; path: string; language: string; startLine: number; endLine: number; code: string };

/** 单段引用最多带多少字符：超长选区不该把整轮上下文吃掉。 */
export const MAX_REFERENCE_CHARS = 20_000;

/**
 * 把 Copilot 的请求重组成 pi 的输入。
 *
 * 口径与侧边栏一致（D5 / D7 / `architecture.md §6.1`）：
 * - 文件引用原样交给 pi 展开（`@path`），不复制文件内容；
 * - 选区引用转成带 `path=` / `lines=` 的围栏代码块；
 * - 同一路径的文件引用去重，选区不去重（两段不同的选区都有意义）。
 */
export function buildParticipantPrompt(prompt: string, references: readonly ParticipantReference[] = []): string {
  const parts: string[] = [];
  const text = prompt.trim();
  if (text) parts.push(text);

  const seen = new Set<string>();
  let used = text.length;
  for (const reference of references) {
    if (reference.kind === "file") {
      const path = reference.path.trim();
      if (!path || seen.has(path)) continue;
      seen.add(path);
      // `[external] …` / `[untitled] …` 不是 pi 能展开的路径，不能加 `@`（T237）。
      const marked = path.startsWith("[untitled] ") || path.startsWith("[external] ");
      const mention = marked ? path : `@${path}`;
      parts.push(mention);
      used += mention.length;
      continue;
    }
    if (!reference.code.trim()) continue;
    const cut = reference.code.length > MAX_REFERENCE_CHARS;
    const clipped = cut ? reference.code.slice(0, MAX_REFERENCE_CHARS) : reference.code;
    const fence = fenceForText(clipped);
    const lines =
      reference.startLine === reference.endLine
        ? `lines=${reference.startLine}`
        : `lines=${reference.startLine}-${reference.endLine}`;
    const block = `${fence}${reference.language || "text"} path=${reference.path} ${lines}\n${clipped}\n${fence}`;
    // 单段有上限（20k），多段还要守总预算：超出就只留引用，避免把整轮上下文吃掉。
    if (used + block.length > MAX_MODEL_TEXT) {
      const marked = reference.path.startsWith("[untitled] ") || reference.path.startsWith("[external] ");
      parts.push(`${marked ? reference.path : `@${reference.path}`} (selection ${lines} omitted: prompt budget reached)`);
      continue;
    }
    parts.push(block);
    used += block.length;
    // 标记在围栏外：塞进代码块会被当成源码内容。
    if (cut) parts.push(`… (truncated, ${reference.code.length - MAX_REFERENCE_CHARS} chars omitted)`);
  }
  return parts.join("\n\n");
}

/** 围栏长度比内容里最长的反引号串更长（与 `core/editor-actions.ts` 的规则一致）。 */
function fenceForText(code: string): string {
  let longest = 0;
  for (const match of code.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * 裁剪回给模型的文本。
 *
 * 子代理报告可能很长；`pi_subagent` 工具用 32k 上限（T69），Copilot 工具沿用同一口径。
 */
export function clipForModel(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: `${text.slice(0, limit)}\n… (truncated, ${text.length - limit} chars omitted)`, truncated: true };
}

/**
 * 子代理结果的最终文本：成功用报告，失败给一句原因（模型据此决定要不要重试或换角色）。
 *
 * `ok` 但没正文（或只有 RPC 的 JSONL 回放）不算报告：`SubagentRun` 在拿不到助手文本时
 * 会退化成 `stdout`，那是协议记录而不是结论，不能当发现交给模型。
 *
 * @param report 子代理执行结果
 * @param limit 回给模型的字符上限
 */
export function formatSubagentReport(
  report: { status: string; output: string; error?: string },
  limit: number,
  /** 主体名：`#piSubagent` 用默认值，`@pi` 参与者传 "pi"（文案不能串角色）。 */
  subject = "pi subagent",
): { text: string; truncated: boolean } {
  const output = report.output.trim();
  if (report.status === "ok") {
    if (!output) {
      return { text: `The ${subject} finished but produced no report. Retry with a narrower question.`, truncated: false };
    }
    if (looksLikeProtocolDump(output)) {
      return {
        text: `The ${subject} finished but only returned protocol records instead of a report. Retry with a narrower question.`,
        truncated: false,
      };
    }
    return clipForModel(report.output, limit);
  }
  const reason = report.error?.trim() || report.status;
  const partialText = output && !looksLikeProtocolDump(output) ? `\n\nPartial output:\n${report.output}` : "";
  return clipForModel(`The ${subject} did not finish (${reason}).${partialText}`, limit);
}

/** pi RPC 事件名：用来区分"协议回放"与"恰好是 JSON 行的报告"。 */
const PROTOCOL_RECORD_TYPES = new Set([
  "agent_start",
  "agent_before_settle",
  "agent_settled",
  "turn_start",
  "turn_end",
  "message_start",
  "message_update",
  "message_end",
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
  "bash_execution_update",
  "queue_update",
  "compaction_start",
  "compaction_end",
  "auto_retry_start",
  "auto_retry_end",
  "summarization_retry_start",
  "summarization_retry_end",
  "thinking_level_changed",
  "session_info_changed",
  "extension_ui_request",
  "extension_error",
  "response",
]);

/**
 * 只看前几行：首行是已知协议事件名且绝大多数行都是，就判定为协议回放。
 *
 * 白名单而非"任意带 type 的 JSON"：否则 `{"type":"finding"}` 这种 JSONL 形式的
 * 正常报告会被当成垃圾丢掉。比例而非全命中：回放里混进一两条未知记录也要能识别。
 * 多行 pretty-print 的回放识别不了，宁可当成文本。
 */
function looksLikeProtocolDump(text: string): boolean {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (lines.length === 0) return false;
  let hits = 0;
  for (const [index, line] of lines.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(line) as unknown;
    } catch {
      return false;
    }
    if (typeof value !== "object" || value === null) return false;
    const type = (value as { type?: unknown }).type;
    if (typeof type === "string" && PROTOCOL_RECORD_TYPES.has(type)) {
      hits += 1;
      continue;
    }
    // 首行必须是协议事件；后续少量未知记录容忍（见注释）。
    if (index === 0) return false;
  }
  return hits / lines.length >= 0.8;
}
