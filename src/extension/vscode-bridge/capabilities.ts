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
} from "../core/copilot";
import { collectEditorContext } from "../editor-actions";
import { selectionEndLine } from "../core/editor-actions";
import { countProblemEntries, collectProblemEntries, normalizeProblemQuery } from "../copilot/tools";
import { displayDocumentPath, isFileDocument, isFileEditor, isWorkspaceEntry } from "../copilot/workspace-uri";
import type { HostCapabilities } from "../core/host-call";
import { VSCODE_CONTEXT_CLOSE, VSCODE_CONTEXT_OPEN } from "../../shared/host-call";

/** 摘要里最多列几个脏文件（再多只报数量）。 */
const SUMMARY_DIRTY_LIMIT = 5;

/**
 * 宿主桥里**只读**的能力：guard 在 `otherApproval=confirm` 下不该拦它们（D30）。
 *
 * 白名单写在这里而不是 guard 里，是因为 guard 不知道“哪些工具是扩展现加的”；
 * 也不能用 `vscode_` 前缀全放行——`vscode_terminal`（执行）与 `vscode_lsp` 的写动作必须留在审批路径上。
 */
export const VSCODE_READ_ONLY_TOOLS = ["vscode_diagnostics", "vscode_editor"] as const;

/**
 * 当前能力表里的只读工具名（供 guard 配置下发）。
 *
 * @param table 已按开关筛过的能力表；关掉的能力不该出现在白名单里
 */
export function readOnlyHostTools(table: HostCapabilities): string[] {
  return VSCODE_READ_ONLY_TOOLS.filter((name) => name in table);
}

/** EOL 值映射成短名；配置里可能是 "auto"、`\n`、`\r\n`。 */
function eolName(value: string): string {
  if (value === "\r\n") return "crlf";
  if (value === "\n") return "lf";
  return value === "auto" ? "auto" : String(value);
}

/** 当前活动编辑器的一行描述：`src/a.ts L42-48 (typescript)`；非文件编辑器返回 null。 */
function describeActiveEditor(editor: vscode.TextEditor | undefined): string | null {
  if (!isFileEditor(editor)) return null;
  const document = (editor as vscode.TextEditor).document;
  const path = displayDocumentPath(document.uri, document.fileName ?? document.uri.fsPath);
  const selection = (editor as vscode.TextEditor).selection;
  const start = selection.start.line + 1;
  // 与 `#piSelection` / Add / Fix 同口径：整行选中时结束在下一行行首，不多报一行。
  const end = selectionEndLine(selection.start.line, selection.end.line, selection.end.character);
  const ranges = start === end ? `L${start}` : `L${start}-${end}`;
  return `${path} ${ranges} (${document.languageId})`;
}

/**
 * 一个脏缓冲区在摘要里的标签；不属于“这个工作区的文件 + untitled 草稿”时返回 null。
 *
 * 虚拟文档（`git:` / `output:` / `vscode-settings`）与工作区外文件不计：它们都不是
 * “这次改动的工作区文件”（工作区外的相对路径会变成绝对路径，R5）。
 *
 * @param document 打开的文本文档
 */
function dirtyLabel(document: vscode.TextDocument): string | null {
  if (!isFileDocument(document)) return null;
  // untitled 没有归属，但也算用户的草稿；其它文档必须归属于当前工作区。
  if (!document.isUntitled && !isWorkspaceEntry(document.uri)) return null;
  return displayDocumentPath(document.uri, document.fileName ?? document.uri.fsPath);
}

/** 有未保存修改的文件（A3 的读侧）；超出上限只保留数量提示。 */
function dirtyDocuments(): { listed: string[]; total: number } {
  const all = dirtyFilePaths();
  return { listed: all.slice(0, SUMMARY_DIRTY_LIMIT), total: all.length };
}

/** 当前所有脏文件的展示路径（guard 下发用，T186）：最多 64 条，防止配置无限大。 */
export function dirtyFilePaths(): string[] {
  return vscode.workspace.textDocuments
    .filter((document) => document.isDirty)
    .map((document) => dirtyLabel(document))
    .filter((label): label is string => label !== null)
    .slice(0, 64);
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
  // 只要 4 个计数：走 `countProblemEntries`，不为每条诊断构造对象（R9：每轮都要跑）。
  const counts = countProblemEntries();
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
          const path = displayDocumentPath(editor.document.uri, editor.document.fileName ?? editor.document.uri.fsPath);
          return `- ${path} (${editor.document.languageId})${editor.document.isDirty ? " [unsaved]" : ""}`;
        });
        return { text: editors.length > 0 ? `Visible editors:\n${editors.join("\n")}` : "No visible editors." };
      }
      if (what === "selection" || what === "active") {
        const active = vscode.window.activeTextEditor;
        // 没有编辑器 / Output·webview 焦点都不算“用户在看代码”：返回同一句可操作文案
        // （与 `#piSelection` 共用 `formatSelectionReport(null)`，别把日志路径塞给模型）。
        if (!isFileEditor(active)) return { text: formatSelectionReport(null) };
        return { text: formatSelectionReport(collectEditorContext(active)) };
      }
      return { text: `vscode_editor: unknown what "${what}" (use active | visible | selection)` };
    },
  };
}
