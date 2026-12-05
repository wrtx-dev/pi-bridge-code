/**
 * 编辑器快捷入口的载荷构造（D25）：把"选中代码 + 诊断"变成对话里的文本。
 *
 * 纯函数，不碰 vscode：宿主负责取编辑器上下文，这里只负责格式化，
 * 因此围栏转义、诊断排序、截断都能直接单测。
 */
import type { Locale } from "../../shared/protocol";

/** 一条诊断的精简形态（从 `vscode.Diagnostic` 窄化而来）。 */
export interface EditorDiagnostic {
  /** 1-based 行号。 */
  line: number;
  /** 1-based 列号。 */
  column: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string;
}

/** 一次编辑器操作要带进对话的上下文。 */
export interface EditorContext {
  /** 展示用路径（`displayDocumentPath` 的结果）：工作区内相对、工作区外 `[external] 名`、untitled `[untitled] 名`。 */
  path: string;
  /** 语言 id，用于代码围栏。 */
  language: string;
  code: string;
  /** 1-based，闭区间。 */
  startLine: number;
  endLine: number;
  diagnostics: readonly EditorDiagnostic[];
}

/** 把诊断严重级的数值窄化成可展示字符串（`vscode.DiagnosticSeverity` 的 0..3）。 */
export function severityNameOf(value: number): EditorDiagnostic["severity"] {
  if (value === 0) return "error";
  if (value === 1) return "warning";
  if (value === 2) return "info";
  return "hint";
}

/** 诊断最多带这么多条：再多会把提示挤出重点。 */
export const MAX_PROBLEMS = 10;

/**
 * 选中整行时去掉尾随换行。
 *
 * `Range(1,0)-(3,0)` 的文本是 `"b\nc\n"`：行号标签已经用 `selectionEndLine` 报了 2-3，
 * 围栏里再留一个换行就会多渲染一行。
 */
export function trimSelectionText(text: string, startLine: number, endLine: number, endCharacter: number): string {
  if (endCharacter !== 0 || endLine <= startLine) return text;
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n")) return text.slice(0, -1);
  return text;
}

/**
 * 选区的结束行（1-based，含）。
 *
 * VS Code 的 Range 选中整行时结束在 `(line, 0)`，那一行其实不含在内：
 * 不处理的话 `#piSelection` / Add / Fix 会多报一行，而参与者拼的围栏块报的是对的。
 *
 * @param startLine 0-based 起始行
 * @param endLine 0-based 结束行
 * @param endCharacter 0-based 结束列
 */
export function selectionEndLine(startLine: number, endLine: number, endCharacter: number): number {
  return endCharacter === 0 && endLine > startLine ? endLine : endLine + 1;
}

/**
 * 按片段里最长的反引号串决定围栏长度。
 *
 * 片段里本来就有 ``` 时，三反引号会被提前闭合——多一个反引号就够了。
 */
export function fenceFor(code: string): string {
  const longest = [...code.matchAll(/`+/g)].reduce((max, match) => Math.max(max, match[0].length), 0);
  return "`".repeat(Math.max(3, longest + 1));
}

/**
 * 把诊断格式化成 `- L12:3 error: msg (tsc)` 的行；超过上限截断。
 *
 * 「还有 N 条」这句话面向**用户**（Add/Fix 会进输入框），所以按 locale 出文案；
 * Copilot 的 `#piSelection` 传 `"en"`（模型面向）。
 *
 * 说明：`Problems:` / `Fix the following problem in …` 这类**标签**固定英文（模型面向）；
 * 只有「还有 N 条」这种**给用户看的尾注**随 locale 变。
 *
 * @param diagnostics 诊断列表
 * @param locale 展示语言（`zh-CN` 出中文尾注）
 */
export function formatProblems(diagnostics: readonly EditorDiagnostic[], locale: Locale = "en"): string {
  const shown = diagnostics.slice(0, MAX_PROBLEMS).map((item) => {
    const source = item.source ? ` (${item.source})` : "";
    return `- L${item.line}:${item.column} ${item.severity}: ${item.message}${source}`;
  });
  if (diagnostics.length > MAX_PROBLEMS) {
    const rest = diagnostics.length - MAX_PROBLEMS;
    shown.push(locale === "zh-CN" ? `- …还有 ${rest} 条` : `- … and ${rest} more`);
  }
  return shown.join("\n");
}

/** 代码块：围栏 + 语言 + 原文。 */
export function codeBlock(context: Pick<EditorContext, "code" | "language">): string {
  const fence = fenceFor(context.code);
  return `${fence}${context.language}\n${context.code}\n${fence}`;
}

/** 行号标签：`L12` 或 `L12-14`。 */
function lineLabel(context: Pick<EditorContext, "startLine" | "endLine">): string {
  return context.startLine === context.endLine
    ? `L${context.startLine}`
    : `L${context.startLine}-${context.endLine}`;
}

/**
 * 路径在载荷里的写法。
 *
 * 工作区内的相对路径才是 pi 能展开的 `@` 引用；`[untitled] …` / `[external] …` 带上 `@`
 * 只会让 pi 白跑一轮“找不到文件”（`copilot/participant.ts` 的引用筛选在有文件夹时只收工作区文件）。
 *
 * @param path `displayDocumentPath` 的结果
 */
function pathReference(path: string): string {
  // 只认这两个标记前缀：工作区里真名以 `[` 开头的文件（如 `[slug].ts`）仍然该带 `@`。
  const marked = path.startsWith("[untitled] ") || path.startsWith("[external] ");
  return marked ? path : `@${path}`;
}

/**
 * 「Add to Pi Bridge」的载荷：路径 + 代码 + （有诊断时）问题列表。
 *
 * 只追加到输入框，不发送——发不发送由用户决定（D25）。
 */
export function buildAddPayload(context: EditorContext, locale: Locale = "en"): string {
  const parts = [pathReference(context.path), codeBlock(context)];
  if (context.diagnostics.length > 0) {
    parts.push(`Problems:\n${formatProblems(context.diagnostics, locale)}`);
  }
  return parts.join("\n\n");
}

/**
 * 「Fix with Pi Bridge」的请求：一句明确的意图 + 代码 + 问题列表。
 *
 * 与 Add 的区别是它**会直接发送**，所以标题里把路径和行号写清楚（模型和用户都看得见）。
 */
export function buildFixPrompt(context: EditorContext, locale: Locale = "en"): string {
  const parts = [
    `Fix the following problem in ${pathReference(context.path)} (${lineLabel(context)}):`,
    codeBlock(context),
  ];
  if (context.diagnostics.length > 0) {
    parts.push(`Problems:\n${formatProblems(context.diagnostics, locale)}`);
  }
  return parts.join("\n\n");
}
