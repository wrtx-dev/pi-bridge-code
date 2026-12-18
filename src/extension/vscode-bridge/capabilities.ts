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
import {
  decideShellCommand,
  DEFAULT_BASH_DENY_PATTERNS,
  DEFAULT_PROTECTED_GLOBS,
  resolveInsideCwd,
} from "../../pi-guard/guard-core";
import { homedir } from "node:os";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { VSCODE_CONTEXT_CLOSE, VSCODE_CONTEXT_OPEN } from "../../shared/host-call";

/** 校验 true 路径仍在工作区内（软链逃逸防护，T211 复审）；区分不存在与越界。 */
async function checkRealCwd(root: string, target: string): Promise<"ok" | "missing" | "outside"> {
  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    return "missing";
  }
  try {
    const realRoot = await realpath(root);
    const rel = relative(realRoot, realTarget);
    return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) ? "ok" : "outside";
  } catch {
    return "outside";
  }
}

/** 摘要里最多列几个脏文件（再多只报数量）。 */
const SUMMARY_DIRTY_LIMIT = 5;

/** 终端能力没有审批通道：受保护 glob 只保留敏感路径，放行日常 `rm -rf node_modules`（T210）。 */
const TERMINAL_PROTECTED_GLOBS = DEFAULT_PROTECTED_GLOBS.filter((glob) => !glob.includes("node_modules"));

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
/** 写类能力（rename/format）的审批与收尾端口（T188）：由宿主接入 diff 面板与 ApprovalLedger。 */
export interface VscodeCapabilityDeps {
  approveWrite?(files: Array<{ path: string; before: string; after: string }>, title: string): Promise<boolean>;
  onApplied?(files: Array<{ path: string }>): void;
  /** 注册清理回调（目前用于扩展停用时关闭自建终端，T211）。 */
  registerDisposable?(dispose: () => void): void;
}

export function createVscodeCapabilities(deps: VscodeCapabilityDeps = {}): HostCapabilities {
  let ownTerminal: vscode.Terminal | null = null;
  // 扩展停用时释放自建终端，避免残留“Pi Bridge”终端（T211 复审）。
  deps.registerDisposable?.(() => {
    ownTerminal?.dispose();
    ownTerminal = null;
  });

  /** 把 TextEdit[] 应用到字符串（用行起始偏移）得到 after 文本（T188）。 */
  const applyEditsToString = (before: string, edits: readonly vscode.TextEdit[]): string => {
    const lines = before.split("\n");
    const offsets: number[] = [];
    let acc = 0;
    for (const line of lines) {
      offsets.push(acc);
      acc += line.length + 1;
    }
    const offsetOf = (pos: vscode.Position): number =>
      Math.min(before.length, (offsets[pos.line] ?? before.length) + Math.min(pos.character, (lines[pos.line] ?? "").length));
    const sorted = [...edits].sort((a, b) => offsetOf(b.range.start) - offsetOf(a.range.start));
    let out = before;
    for (const edit of sorted) {
      out = out.slice(0, offsetOf(edit.range.start)) + edit.newText + out.slice(offsetOf(edit.range.end));
    }
    return out;
  };
  /**
   * WorkspaceEdit → 每文件 before/after，交宿主审批（T188）；任何文件越界/非普通文件都拒绝（T212）。
   * 注意边界：`WorkspaceEdit.entries()` 只包含文本编辑；create/rename/delete 文件操作不在其中，
   * 不在本校验覆盖范围（LSP rename/format 当前返回的 edit 均为文本编辑）。
   */
  const filesOfEdit = async (
    edit: vscode.WorkspaceEdit,
  ): Promise<Array<{ path: string; before: string; after: string }> | { error: string }> => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) return { error: "vscode_lsp: edit requires a workspace folder" };
    const files: Array<{ path: string; before: string; after: string }> = [];
    for (const [uri, edits] of edit.entries()) {
      if (uri.scheme !== "file" || !resolveInsideCwd(root, uri.fsPath)) {
        return { error: "vscode_lsp: edit targets a file outside the workspace" };
      }
      const real = await checkRealCwd(root, uri.fsPath);
      if (real === "missing") return { error: "vscode_lsp: edit target does not exist on disk" };
      if (real !== "ok") return { error: "vscode_lsp: edit targets a file outside the workspace" };
      const document = await vscode.workspace.openTextDocument(uri);
      const before = document.getText();
      files.push({
        path: displayDocumentPath(uri, uri.fsPath),
        before,
        after: applyEditsToString(before, edits),
      });
    }
    return files;
  };

  /** 参数里的 path → Uri（相对工作区，必须落在工作区内）；缺省取活动编辑器（T212）。 */
  const targetUri = (path: unknown): vscode.Uri | { error: string } | null => {
    if (path !== undefined) {
      if (typeof path !== "string" || !path.trim()) {
        return { error: "vscode_lsp: `path` must be a non-empty string" };
      }
      const root = vscode.workspace.workspaceFolders?.[0]?.uri;
      if (!root) return { error: "vscode_lsp: `path` requires a workspace folder" };
      const resolved = resolveInsideCwd(root.fsPath, path.trim());
      if (!resolved) return { error: `vscode_lsp: path is outside the workspace: ${path.trim()}` };
      return vscode.Uri.file(resolved.abs);
    }
    const activeEditor = vscode.window.activeTextEditor;
    return activeEditor && isFileEditor(activeEditor) ? activeEditor.document.uri : null;
  };
  /** 位置（1-based，默认 1:1）。 */
  const positionOf = (params: Record<string, unknown>): vscode.Position => {
    const line = typeof params.line === "number" && Number.isFinite(params.line) ? Math.max(1, Math.floor(params.line)) - 1 : 0;
    const column =
      typeof params.column === "number" && Number.isFinite(params.column) ? Math.max(1, Math.floor(params.column)) - 1 : 0;
    return new vscode.Position(line, column);
  };
  /** Location / LocationLink 列表 → 行文本（T187）。 */
  const formatLocations = (items: unknown[]): string => {
    const lines: string[] = [];
    for (const item of items) {
      const record = item as { uri?: vscode.Uri; range?: vscode.Range; targetUri?: vscode.Uri; targetRange?: vscode.Range };
      const uri = record.targetUri ?? record.uri;
      const range = record.targetRange ?? record.range;
      if (!uri || !range) continue;
      lines.push(
        `${displayDocumentPath(uri, uri.fsPath)}:${range.start.line + 1}:${range.start.character + 1}`,
      );
      if (lines.length >= 50) break;
    }
    return lines.length > 0 ? lines.join("\n") : "No results.";
  };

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

    /** LSP 导航 + 写类（T187/T188）：导航只读；rename/format 先询问再 applyEdit。 */
    "vscode_lsp": async (params) => {
      const action = typeof params.action === "string" ? params.action : "";
      const unsupported = (label: string): { text: string } => ({
        text: `vscode_lsp: ${label} is unavailable for this file (language server missing or provider not registered); fall back to grep/read.`,
      });
      if (action === "workspaceSymbol") {
        const query = typeof params.query === "string" ? params.query : "";
        const symbols = (await vscode.commands.executeCommand<unknown[]>("vscode.executeWorkspaceSymbolProvider", query)) ?? [];
        const lines = symbols.slice(0, 50).map((raw, index) => {
          const item = raw as { name?: string; containerName?: string; location?: { uri?: vscode.Uri } };
          return `${index + 1}. ${item.name ?? "?"} (${item.containerName ?? ""}) ${item.location?.uri?.fsPath ?? ""}`;
        });
        return { text: lines.length > 0 ? lines.join("\n") : "No symbols found." };
      }
      const target = targetUri(params.path);
      if (target && "error" in target) return { text: target.error };
      const uri = target;
      const pos = positionOf(params);
      if (!uri) return { text: "vscode_lsp: no active file editor; pass `path`." };
      try {
        if (action === "definition") {
          const result = (await vscode.commands.executeCommand<unknown[]>(
            "vscode.executeDefinitionProvider",
            uri,
            pos,
          )) ?? [];
          return { text: formatLocations(Array.isArray(result) ? result : [result]) };
        }
        if (action === "references") {
          const result = (await vscode.commands.executeCommand<unknown[]>(
            "vscode.executeReferenceProvider",
            uri,
            pos,
          )) ?? [];
          return { text: formatLocations(Array.isArray(result) ? result : [result]) };
        }
        if (action === "documentSymbol") {
          const result = (await vscode.commands.executeCommand<unknown[]>(
            "vscode.executeDocumentSymbolProvider",
            uri,
          )) ?? [];
          const lines: string[] = [];
          const walk = (items: unknown[], depth: number): void => {
            for (const raw of items) {
              const symbol = raw as {
                name?: string;
                children?: unknown[];
                range?: vscode.Range;
                selectionRange?: vscode.Range;
                location?: { range?: vscode.Range };
              };
              if (symbol.name) {
                const line = (symbol.selectionRange ?? symbol.range ?? symbol.location?.range)?.start.line;
                lines.push(`${"  ".repeat(depth)}${symbol.name}${line !== undefined ? ` :${line + 1}` : ""}`);
                if (lines.length >= 100) return;
              }
              if (Array.isArray(symbol.children)) walk(symbol.children, depth + 1);
            }
          };
          walk(Array.isArray(result) ? result : [], 0);
          return { text: lines.length > 0 ? lines.join("\n") : "No symbols." };
        }
        if (action === "hover") {
          const hovers = (await vscode.commands.executeCommand<unknown[]>("vscode.executeHoverProvider", uri, pos)) ?? [];
          const texts = hovers.flatMap((raw) => {
            const record = raw as { contents?: Array<{ value?: string } | string> };
            return (record.contents ?? [])
              .map((content) => (typeof content === "string" ? content : content.value ?? ""))
              .filter(Boolean);
          });
          return { text: texts.length > 0 ? texts.join("\n") : "No hover information." };
        }
        if (action === "rename") {
          const newName = typeof params.newName === "string" ? params.newName.trim() : "";
          if (!newName) return { text: "vscode_lsp: `newName` is required for rename." };
          const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit | undefined>(
            "vscode.executeDocumentRenameProvider",
            uri,
            pos,
            newName,
          );
          if (!edit) return unsupported("rename");
          const files = await filesOfEdit(edit);
          if ("error" in files) return { text: files.error };
          if (!deps.approveWrite) {
            return { text: "vscode_lsp: rename needs approval, but diff approval is unavailable; use edit instead." };
          }
          if (!(await deps.approveWrite(files, `重命名 → ${newName}`))) {
            return { text: "Rename rejected by user." };
          }
          const applied = await vscode.workspace.applyEdit(edit);
          if (!applied) return { text: "Rename failed to apply." };
          deps.onApplied?.(files);
          return { text: `Renamed to ${newName} (${files.length} file(s)).` };
        }
        if (action === "format") {
          const edits = await vscode.commands.executeCommand<vscode.TextEdit[] | undefined>(
            "vscode.executeFormatDocumentProvider",
            uri,
            {},
          );
          if (!edits) return unsupported("format");
          if (edits.length === 0) return { text: "Already formatted." };
          const edit = new vscode.WorkspaceEdit();
          for (const item of edits) edit.replace(uri, item.range, item.newText);
          const files = await filesOfEdit(edit);
          if ("error" in files) return { text: files.error };
          if (!deps.approveWrite) {
            return { text: "vscode_lsp: format needs approval, but diff approval is unavailable; use edit instead." };
          }
          if (!(await deps.approveWrite(files, "格式化文件"))) {
            return { text: "Format rejected by user." };
          }
          const applied = await vscode.workspace.applyEdit(edit);
          if (!applied) return { text: "Format failed to apply." };
          deps.onApplied?.(files);
          return { text: `Formatted with ${edits.length} edit(s).` };
        }
        return { text: `vscode_lsp: unknown action "${action}".` };
      } catch (error) {
        return unsupported(`${action} (${error instanceof Error ? error.message : String(error)})`);
      }
    },

    /** 集成终端（T189）：只在 Pi Bridge 自己的可见终端里跑；不可逆命令硬拒。 */
    "vscode_terminal": async (params) => {
      const command = typeof params.command === "string" ? params.command.trim() : "";
      if (!command) return { text: "vscode_terminal: `command` is required." };
      // 终端能力没有审批通道：用与 guard/`!` 同一套完整 shell 策略，非 allow 一律硬拒（T210）。
      // 无工作区时回退到 homedir；cwd 参数必须落在工作区内（含软链真实路径校验，T211）。
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      let terminalCwd = workspaceRoot ?? homedir();
      if (params.cwd !== undefined) {
        if (typeof params.cwd !== "string") return { text: "vscode_terminal: `cwd` must be a string." };
        if (!params.cwd.trim()) return { text: "vscode_terminal: `cwd` must be a non-empty string." };
        if (!workspaceRoot) return { text: "vscode_terminal: `cwd` requires a workspace folder." };
        const resolved = resolveInsideCwd(workspaceRoot, params.cwd.trim());
        if (!resolved) return { text: `vscode_terminal: cwd is outside the workspace: ${params.cwd}` };
        const real = await checkRealCwd(workspaceRoot, resolved.abs);
        if (real === "missing") return { text: `vscode_terminal: cwd does not exist: ${params.cwd}` };
        if (real === "outside") {
          return { text: `vscode_terminal: cwd is outside the workspace: ${params.cwd}` };
        }
        terminalCwd = resolved.abs;
      }
      const decision = decideShellCommand(command, {
        bashApproval: "deny-dangerous",
        bashDenyPatterns: DEFAULT_BASH_DENY_PATTERNS,
        allowUnsafe: false,
        locale: "en",
        protectedGlobs: TERMINAL_PROTECTED_GLOBS,
        cwd: terminalCwd,
        homeDir: homedir(),
      });
      if (decision.kind !== "allow") {
        const rule = decision.kind === "dangerous" ? decision.rule : decision.kind;
        return { text: `vscode_terminal: rejected irreversible/dangerous command (${rule}): ${command}` };
      }
      const waitMs =
        typeof params.waitMs === "number" && Number.isFinite(params.waitMs)
          ? Math.min(120_000, Math.max(1_000, Math.floor(params.waitMs)))
          : 15_000;
      // 复用单一终端（cwd 变化不重建：新终端 shell integration 尚未就绪会必失败），
      // 需要子目录时在命令前加 `cd -- '<path>' &&`（路径已做工作区包含校验，T211）。
      if (!ownTerminal || ownTerminal.exitStatus !== undefined) {
        ownTerminal = vscode.window.createTerminal({ name: "Pi Bridge", cwd: workspaceRoot ?? homedir() });
      }
      ownTerminal.show(true);
      const integration = ownTerminal.shellIntegration;
      if (!integration) {
        // 无 shell integration 不降级为 sendText：拿不到退出码/输出，明确报错（T189 复审）。
        return {
          text: "vscode_terminal: shell integration unavailable; cannot capture exit code/output. Ask the user to run it or enable terminal shell integration.",
        };
      }
      // 每次都显式回到目标 cwd：终端是单一复用的，上一条命令的 `cd` 会改变后续调用的工作目录。
      const cdPrefix = `cd -- '${terminalCwd.replaceAll("'", "'\\''")}' && `;
      const execution = integration.executeCommand(`${cdPrefix}${command}`);
      let tail = "";
      const stream = execution.read();
      const reader = (async () => {
        for await (const chunk of stream) {
          tail = `${tail}${chunk}`;
          if (tail.length > 8_000) tail = tail.slice(-8_000);
        }
      })();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), waitMs);
      });
      let timedOut = false;
      try {
        timedOut = await Promise.race([reader.then(() => false), timeoutPromise]);
      } finally {
        // reader 先完成或抛错时都要清掉定时器（否则残留最长 120s，T231）。
        if (timer !== null) clearTimeout(timer);
      }
      // 超时后后台 reader 需自己吃掉异常，避免未处理拒绝。
      void reader.catch(() => undefined);
      const code = timedOut ? "(timeout)" : String((execution as { exitCode?: number }).exitCode ?? "unknown");
      return { text: `exit=${code}\n${tail.trimEnd()}` };
    },
  };
}
