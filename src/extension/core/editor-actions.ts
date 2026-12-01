/**
 * 编辑器快捷入口的载荷构造（D25）：把"选中代码 + 诊断"变成对话里的文本。
 *
 * 纯函数，不碰 vscode：宿主负责取编辑器上下文，这里只负责格式化，
 * 因此围栏转义、诊断排序、截断都能直接单测。
 */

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
  /** 工作区相对路径（`@` 引用用这个）。 */
  path: string;
  /** 语言 id，用于代码围栏。 */
  language: string;
  code: string;
  /** 1-based，闭区间。 */
  startLine: number;
  endLine: number;
  diagnostics: readonly EditorDiagnostic[];
}

/** 诊断最多带这么多条：再多会把提示挤出重点。 */
export const MAX_PROBLEMS = 10;

/**
 * 按片段里最长的反引号串决定围栏长度。
 *
 * 片段里本来就有 ``` 时，三反引号会被提前闭合——多一个反引号就够了。
 */
export function fenceFor(code: string): string {
  const longest = [...code.matchAll(/`+/g)].reduce((max, match) => Math.max(max, match[0].length), 0);
  return "`".repeat(Math.max(3, longest + 1));
}

/** 把诊断格式化成 `- L12:3 error: msg (tsc)` 的行；超过上限截断。 */
export function formatProblems(diagnostics: readonly EditorDiagnostic[]): string {
  const shown = diagnostics.slice(0, MAX_PROBLEMS).map((item) => {
    const source = item.source ? ` (${item.source})` : "";
    return `- L${item.line}:${item.column} ${item.severity}: ${item.message}${source}`;
  });
  if (diagnostics.length > MAX_PROBLEMS) {
    shown.push(`- …还有 ${diagnostics.length - MAX_PROBLEMS} 条`);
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
 * 「Add to Pi Bridge」的载荷：路径 + 代码 + （有诊断时）问题列表。
 *
 * 只追加到输入框，不发送——发不发送由用户决定（D25）。
 */
export function buildAddPayload(context: EditorContext): string {
  const parts = [`@${context.path}`, codeBlock(context)];
  if (context.diagnostics.length > 0) {
    parts.push(`Problems:\n${formatProblems(context.diagnostics)}`);
  }
  return parts.join("\n\n");
}

/**
 * 「Fix with Pi Bridge」的请求：一句明确的意图 + 代码 + 问题列表。
 *
 * 与 Add 的区别是它**会直接发送**，所以标题里把路径和行号写清楚（模型和用户都看得见）。
 */
export function buildFixPrompt(context: EditorContext): string {
  const parts = [
    `Fix the following problem in @${context.path} (${lineLabel(context)}):`,
    codeBlock(context),
  ];
  if (context.diagnostics.length > 0) {
    parts.push(`Problems:\n${formatProblems(context.diagnostics)}`);
  }
  return parts.join("\n\n");
}
