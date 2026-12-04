/**
 * VS Code 能力的宿主实现（D30）：诊断、编辑器现场摘要。
 *
 * 与 Copilot 那三个工具**共用同一套格式化**（`core/copilot.ts` + `copilot/tools.ts`），
 * 避免"侧边栏说 12 个错误、pi 说 30 个"这种两处口径（D16）。
 *
 * 只 import vscode：所有参数校验与截断都在 `core/host-call.ts` 完成。
 */
import * as vscode from "vscode";
import {
  formatProblemReport,
  formatSelectionReport,
  selectProblems,
  type ProblemEntry,
} from "../core/copilot";
import { collectEditorContext } from "../editor-actions";
import { selectionEndLine } from "../core/editor-actions";
import { collectProblemEntries, normalizeProblemQuery } from "../copilot/tools";
import type { HostCapabilities } from "../core/host-call";
import { VSCODE_CONTEXT_CLOSE, VSCODE_CONTEXT_OPEN } from "../../shared/host-call";

/** 摘要里最多列几个脏文件（再多只报数量）。 */
const SUMMARY_DIRTY_LIMIT = 5;

/** EOL 值映射成短名；配置里可能是 "auto"、`\n`、`\r\n`。 */
function eolName(value: string): string {
  if (value === "\r\n") return "crlf";
  if (value === "\n") return "lf";
  return value === "auto" ? "auto" : String(value);
}

/** 诊断计数的就地累计。 */
function countEntries(entries: readonly ProblemEntry[]): Record<string, number> {
  const counts: Record<string, number> = { error: 0, warning: 0, info: 0, hint: 0 };
  for (const entry of entries) counts[entry.severity] = (counts[entry.severity] ?? 0) + 1;
  return counts;
}

/**
 * 这个编辑器是否是"用户真的在看一个文件"。
 *
 * Output 面板、webview（比如我们自己的侧边栏）、git diff、untitled 也有 `activeTextEditor`，
 * 但把它们的路径/缩进当事实告诉模型会误导（实测：`active: extension-output-…#1-Pi Bridge L1`）。
 */
function isFileEditor(editor: vscode.TextEditor | undefined): boolean {
  if (!editor) return false;
  const scheme = (editor.document.uri as { scheme?: unknown }).scheme;
  // 桩里的 Uri 没有 scheme：当作文件（测试注入的都是文件）。
  if (typeof scheme !== "string") return true;
  return scheme === "file" || scheme === "vscode-remote" || scheme === "vscode-vfs";
}

/** 当前活动编辑器的一行描述：`src/a.ts L42-48 (typescript)`；非文件编辑器返回 null。 */
function describeActiveEditor(editor: vscode.TextEditor | undefined): string | null {
  if (!isFileEditor(editor)) return null;
  const document = (editor as vscode.TextEditor).document;
  const path = vscode.workspace.asRelativePath(document.uri, false);
  const selection = (editor as vscode.TextEditor).selection;
  const start = selection.start.line + 1;
  // 与 `#piSelection` / Add / Fix 同口径：整行选中时结束在下一行行首，不多报一行。
  const end = selectionEndLine(selection.start.line, selection.end.line, selection.end.character);
  const ranges = start === end ? `L${start}` : `L${start}-${end}`;
  return `${path} ${ranges} (${document.languageId})`;
}

/** 有未保存修改的文件（A3 的读侧）；超出上限只保留数量提示。 */
function dirtyDocuments(): { listed: string[]; total: number } {
  const all = vscode.workspace.textDocuments
    .filter((document) => document.isDirty)
    .map((document) => vscode.workspace.asRelativePath(document.uri, false))
    .filter((path) => path.length > 0);
  return { listed: all.slice(0, SUMMARY_DIRTY_LIMIT), total: all.length };
}

/**
 * 编辑器缩进/EOL（A4）。
 *
 * 有活动编辑器时用**生效值**（`TextEditorOptions` / `TextDocument.eol`），
 * 否则退回配置——`editor.detectIndentation` 默认开，只读配置会和实际文件相反。
 */
function describeEditorConfig(): string {
  // 只看文件编辑器：Output/webview 的 options 与缩进无关，拿它报"生效值"是误导。
  const editor = isFileEditor(vscode.window.activeTextEditor) ? vscode.window.activeTextEditor : undefined;
  const config = vscode.workspace.getConfiguration("editor", editor?.document.uri);
  const tabSize = editor?.options.tabSize ?? config.get<number | string>("tabSize", 4);
  const insertSpaces = editor?.options.insertSpaces ?? config.get<boolean>("insertSpaces", true);
  const trim = config.get<boolean>("trimTrailingWhitespace", false);
  // `"auto"` 是合法值（跟文件走）：此时说 auto，不要假装成 4 空格。
  const size = typeof tabSize === "number" ? String(tabSize) : tabSize === "auto" ? "auto" : String(Number(tabSize) || 4);
  const eol = editor
    ? editor.document.eol === vscode.EndOfLine.CRLF
      ? "crlf"
      : "lf"
    : eolName(vscode.workspace.getConfiguration("files", undefined).get<string>("eol", "auto"));
  const indent = size === "auto" ? "auto" : insertSpaces ? `${size} spaces` : "tab";
  // 没有活动编辑器时这只是全局默认（detectIndentation 默认开）：标注清楚，别让模型当成该文件的事实。
  const scope = editor ? "" : " (global default; files may auto-detect)";
  return `indent=${indent}${scope} · eol=${eol} · trim=${trim ? "on" : "off"}`;
}

/**
 * 现场摘要（每轮 idle 输入前注入一行块）。
 *
 * 没有工作区、没有编辑器时也要给出**有意义**的一句，不能空着——
 * 模型需要知道"这台机器上根本没有这些信息"。
 */
export function buildContextSummary(): string {
  const counts = countEntries(collectProblemEntries());
  const active = describeActiveEditor(vscode.window.activeTextEditor);
  const dirty = dirtyDocuments();
  const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
  const counted = `${counts.error ?? 0} errors, ${counts.warning ?? 0} warnings, ${counts.info ?? 0} infos, ${counts.hint ?? 0} hints`;
  // 兜底：单个值里混进换行（例如 eol 被渲染成真换行）会破坏"一行摘要"的形状。
  const oneLine = (value: string): string => value.replace(/\r?\n/g, " ");
  const lines = [
    VSCODE_CONTEXT_OPEN,
    // 没有工作区时也报计数（只覆盖打开的文件），不要只剩一句 caveat。
    oneLine(hasFolder ? `diagnostics: ${counted}` : `diagnostics: ${counted} (no workspace folder; only open editors)`),
    `active: ${oneLine(active ?? "none")}`,
    oneLine(
      dirty.total === 0
        ? "unsaved changes: none"
        : `unsaved changes: ${dirty.listed.join(", ")}${dirty.total > dirty.listed.length ? ` (+${dirty.total - dirty.listed.length} more)` : ""}`,
    ),
    `editor: ${oneLine(describeEditorConfig())}`,
    VSCODE_CONTEXT_CLOSE,
  ];
  return lines.join("\n");
}

/**
 * 按设置筛能力表。
 *
 * 分发表是**执行权**的唯一关口：关闭主开关时不仅不注入 shim，也不在宿主侧保留
 * `vscode_*` 能力（否则 pi 进程里任何扩展都能用 `pi-bridge:host:` 直接调用）；
 * 终端能力另有独立开关（默认关）。`context.summary` 只在主开关打开时保留。
 */
export function selectCapabilities(
  table: HostCapabilities,
  settings: { vscodeToolsEnabled: boolean; terminalToolEnabled: boolean },
  summaryTool = "context.summary",
): HostCapabilities {
  const out: HostCapabilities = {};
  for (const [name, capability] of Object.entries(table)) {
    if (name === summaryTool) {
      if (settings.vscodeToolsEnabled) out[name] = capability;
      continue;
    }
    // 白名单式：只有 `vscode_*` 与摘要例外，别的名字一律不进表（防止将来新增的
    // 非前缀能力在主开关关闭时仍可被 pi 里任何扩展调起）。
    if (!name.startsWith("vscode_")) continue;
    if (!settings.vscodeToolsEnabled) continue;
    if (name === "vscode_terminal" && !settings.terminalToolEnabled) continue;
    out[name] = capability;
  }
  return out;
}

/**
 * 注册 C1 批次的能力（诊断 + 摘要）。
 *
 * `vscode_editor` / `vscode_lsp` / `vscode_terminal` 在后续批次加入同名 implementation。
 */
export function createVscodeCapabilities(): HostCapabilities {
  return {
    /** 诊断：与 `#piProblems` 同一套筛选/排序/上限/文案。 */
    "vscode_diagnostics": async (params) => {
      const query = normalizeProblemQuery(params);
      const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
      const report = formatProblemReport(selectProblems(collectProblemEntries(), query), query, {
        noWorkspaceFolder: !hasFolder,
      });
      return { text: report };
    },

    /** 摘要：由 shim 的 `input` 钩子调用，不暴露给模型。 */
    "context.summary": async () => ({ text: buildContextSummary() }),

    /** 选区/焦点读取（A2 的只读面；`#piSelection` 用的是同一份格式化）。 */
    "vscode_editor": async (params) => {
      const what = typeof params.what === "string" ? params.what : "active";
      if (what === "visible") {
        const editors = vscode.window.visibleTextEditors.filter(isFileEditor).map((editor) => {
          const path = vscode.workspace.asRelativePath(editor.document.uri, false);
          return `- ${path} (${editor.document.languageId})${editor.document.isDirty ? " [unsaved]" : ""}`;
        });
        return { text: editors.length > 0 ? `Visible editors:\n${editors.join("\n")}` : "No visible editors." };
      }
      if (what === "selection" || what === "active") {
        const active = vscode.window.activeTextEditor;
        if (!active) {
          return { text: formatSelectionReport(collectEditorContext(active)) };
        }
        // Output/webview 焦点不算"用户在看代码"：返回可操作文案，别把日志路径塞给模型。
        if (!isFileEditor(active)) {
          return {
            text:
              "No file editor is focused (focus may be on an output/webview panel). " +
              "Open a file and select code, or use vscode_diagnostics for workspace state.",
          };
        }
        // 同一个格式化函数：无编辑器时它自己会给出可操作文案。
        return { text: formatSelectionReport(collectEditorContext(vscode.window.activeTextEditor)) };
      }
      return { text: `vscode_editor: unknown what "${what}" (use active | visible | selection)` };
    },
  };
}
