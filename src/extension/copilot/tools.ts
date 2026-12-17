/**
 * Copilot Chat 的只读工具（`contributes.languageModelTools` + `lm.registerTool`）。
 *
 * 边界（`docs/proposals/vscode-capabilities.md §5.2`）：
 * - 只读：读选区、读诊断、跑只读子代理；写盘与审批仍只在侧边栏（D3/D4/D11）；
 * - 不抛错：任何异常都折成可读文本，避免污染 Copilot 的工具调用界面；
 * - 可缺失：`vscode.lm` 不存在（旧宿主/衍生编辑器）时整块跳过，不影响侧边栏。
 */
import * as vscode from "vscode";
import { collectEditorContext } from "../editor-actions";
import { isFileUri, isWorkspaceEntry, displayDocumentPath } from "./workspace-uri";
import { severityNameOf } from "../core/editor-actions";
import {
  clampProblemLimit,
  formatProblemReport,
  formatSelectionReport,
  formatSubagentReport,
  parseProblemSeverity,
  selectProblems,
  type ProblemEntry,
  type ProblemQuery,
} from "../core/copilot";
import { MAX_MODEL_TEXT } from "../../shared/agent-roles";

/** 工具 `name`：与 `package.json` 的 `contributes.languageModelTools[].name` 必须逐字一致。 */
export const READ_SELECTION_TOOL = "pi-bridge_readSelection";
export const PROBLEMS_TOOL = "pi-bridge_problems";
export const SUBAGENT_TOOL = "pi-bridge_subagent";

/** 宿主能力：全部由 `host.ts` 注入，便于单测替换。 */
export interface CopilotToolDeps {
  /** 写入 OutputChannel（不打扰用户）。 */
  log(line: string): void;
  /** `piBridge.subagentEnabled`；关闭时工具返回可操作提示而不是报错。 */
  isSubagentEnabled(): boolean;
  /** 跑一次只读子代理；异常由本层转成文本。 */
  runSubagent(
    task: string,
    role: string | undefined,
    token: vscode.CancellationToken,
  ): Promise<{ status: string; output: string; error?: string }>;
}

/**
 * 这个 URI 的诊断是否进“工作区口径”。
 *
 * 归属判断交给 `getWorkspaceFolder`（见 `workspace-uri.ts`）；没有打开文件夹时
 * （`code file.ts` / diff 窗口）退回只看 `file` scheme，不能把所有诊断都丢掉。
 * 计数与物化两条路径必须共用它：两处各写一遍，迟早“摘要说 12”而“工具说 30”（D16）。
 */
function includeUri(uri: vscode.Uri, hasFolder: boolean): boolean {
  if (hasFolder ? !isWorkspaceEntry(uri) : !isFileUri(uri)) return false;
  return vscode.workspace.asRelativePath(uri, false).length > 0;
}

/**
 * 只数诊断条数（按严重级分组），不构造条目。
 *
 * 每轮摘要只要 4 个数字：走 `collectProblemEntries()` 会为**每条**诊断构造对象、
 * 对每个 URI 算一次相对路径。语言服务未就绪/大仓库时诊断可达数万条，而这是
 * “用户每发一条消息都要跑一次”的路径（R9），所以单独留一条只计数的循环。
 */
export function countProblemEntries(): Record<string, number> {
  const counts: Record<string, number> = { error: 0, warning: 0, info: 0, hint: 0 };
  const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
  for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
    if (!includeUri(uri, hasFolder)) continue;
    for (const diagnostic of diagnostics) {
      const severity = severityNameOf(diagnostic.severity);
      counts[severity] = (counts[severity] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * 收集工作区内的全部诊断。
 *
 * 归属判断交给 `getWorkspaceFolder`（见 `workspace-uri.ts`）；没有打开文件夹时
 * （`code file.ts` / diff 窗口）退回只看 `file` scheme，不能把所有诊断都丢掉。
 * 路径：有工作区文件夹时用相对路径；没有文件夹时（`code file.ts`）只能用原路径
 * （`asRelativePath` 此时返回绝对路径，与 T115 “无工作区文件夹要明说” 配套）。
 */
export function collectProblemEntries(): ProblemEntry[] {
  const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
  const entries: ProblemEntry[] = [];
  for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
    if (!includeUri(uri, hasFolder)) continue;
    // 无工作区文件夹时不能用 asRelativePath（会回绝绝对路径），走 displayDocumentPath（T177）。
    const relative = hasFolder
      ? vscode.workspace.asRelativePath(uri, false)
      : displayDocumentPath(uri, undefined);
    for (const diagnostic of diagnostics) {
      entries.push({
        path: relative,
        line: diagnostic.range.start.line + 1,
        column: diagnostic.range.start.character + 1,
        severity: severityNameOf(diagnostic.severity),
        message: diagnostic.message,
        source: diagnostic.source ?? "",
      });
    }
  }
  return entries;
}

/** 任意输入对象 → 查询条件（模型可能给 `"errors"`、字符串 limit 之类的变体）。 */
export function normalizeProblemQuery(input: unknown): ProblemQuery {
  if (typeof input !== "object" || input === null) return {};
  const record = input as Record<string, unknown>;
  const rawLimit = record.limit;
  const limit =
    typeof rawLimit === "number"
      ? rawLimit
      : typeof rawLimit === "string" && rawLimit.trim()
        ? Number(rawLimit)
        : undefined;
  return {
    severity: parseProblemSeverity(record.severity),
    path: typeof record.path === "string" ? record.path : undefined,
    limit: limit === undefined || Number.isNaN(limit) ? undefined : clampProblemLimit(limit),
  };
}

/** 统一的工具结果包装：只读文本，永不抛错。 */
function textResult(text: string): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

/** 错误 → 一行可读文本。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 选区工具：空选中时 `collectEditorContext` 已展开到光标行（与 D25 一致）。 */
function readSelectionTool(deps: CopilotToolDeps): vscode.LanguageModelTool<unknown> {
  return {
    async invoke() {
      try {
        const context = collectEditorContext(vscode.window.activeTextEditor);
        return textResult(formatSelectionReport(context));
      } catch (error) {
        deps.log(`[copilot] readSelection 失败: ${describeError(error)}`);
        return textResult(`Reading the selection failed: ${describeError(error)}`);
      }
    },
    prepareInvocation() {
      return { invocationMessage: "Reading the current selection" };
    },
  };
}

/** 诊断工具：先把工作区全量收集起来，再按查询条件筛选。 */
function problemsTool(deps: CopilotToolDeps): vscode.LanguageModelTool<unknown> {
  return {
    async invoke(options) {
      try {
        const query = normalizeProblemQuery(options.input);
        const hasFolder = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
        const report = formatProblemReport(selectProblems(collectProblemEntries(), query), query, {
          noWorkspaceFolder: !hasFolder,
        });
        return textResult(report);
      } catch (error) {
        deps.log(`[copilot] problems 失败: ${describeError(error)}`);
        return textResult(`Reading problems failed: ${describeError(error)}`);
      }
    },
    prepareInvocation() {
      return { invocationMessage: "Reading workspace problems" };
    },
  };
}

/** 子代理工具：与 `pi_subagent` 同一套角色与文本上限（T69）。 */
function subagentTool(deps: CopilotToolDeps): vscode.LanguageModelTool<unknown> {
  return {
    async invoke(options, token) {
      try {
        const input =
          typeof options.input === "object" && options.input !== null ? (options.input as Record<string, unknown>) : {};
        const task = typeof input.task === "string" ? input.task.trim() : "";
        if (!task) return textResult("pi-bridge_subagent: `task` is required.");
        if (!deps.isSubagentEnabled()) {
          return textResult(
            "The pi subagent is disabled. Ask the user to enable `piBridge.subagentEnabled` before delegating exploration.",
          );
        }
        const role = typeof input.role === "string" && input.role.trim() ? input.role.trim() : undefined;
        const report = await deps.runSubagent(task, role, token);
        const clipped = formatSubagentReport(report, MAX_MODEL_TEXT);
        return textResult(clipped.text);
      } catch (error) {
        deps.log(`[copilot] subagent 失败: ${describeError(error)}`);
        return textResult(`The pi subagent failed: ${describeError(error)}`);
      }
    },
    prepareInvocation(options) {
      const input = typeof options.input === "object" && options.input !== null ? (options.input as Record<string, unknown>) : {};
      // 模型传入的 role 只作纯文本短字段展示，不拼 markdown/不信任（T177）。
      const rawRole = typeof input.role === "string" ? input.role.trim() : "";
      const safeRole = rawRole.replace(/[`*_()<>\r\n]|\[|\]/g, "").slice(0, 64);
      return { invocationMessage: `Exploring with pi${safeRole ? ` (${safeRole})` : ""}` };
    },
  };
}

/**
 * 注册三个只读工具。
 *
 * @returns 注册出来的 disposable；宿主不支持语言模型工具时返回空数组
 */
export function registerCopilotTools(deps: CopilotToolDeps): vscode.Disposable[] {
  if (typeof vscode.lm?.registerTool !== "function") {
    deps.log("[copilot] 宿主不支持 languageModelTools，跳过工具注册");
    return [];
  }
  const disposables: vscode.Disposable[] = [];
  const register = (name: string, tool: vscode.LanguageModelTool<unknown>): void => {
    try {
      disposables.push(vscode.lm.registerTool(name, tool));
    } catch (error) {
      // 一个工具注册失败不该带走其余两个，更不该影响侧边栏。
      deps.log(`[copilot] 注册 ${name} 失败: ${describeError(error)}`);
    }
  };
  register(READ_SELECTION_TOOL, readSelectionTool(deps));
  register(PROBLEMS_TOOL, problemsTool(deps));
  register(SUBAGENT_TOOL, subagentTool(deps));
  deps.log(`[copilot] 注册工具 ${disposables.length}/3`);
  return disposables;
}
