/**
 * `@pi` Copilot Chat 参与者（`contributes.chatParticipants`）。
 *
 * 边界（`docs/proposals/vscode-capabilities.md §5.4`）：
 * - 只读：跑一次性只读 pi（`--no-session --no-extensions --no-mcp`，工具 `read,grep,find,ls`）；
 * - 只复用协议：走 `--mode rpc` 读 `text_delta` 流式写入，不新造通道；
 * - 写盘必须回侧边栏：结束时给一个按钮把原话送进输入框，那里才有 diff/Apply/撤销。
 */
import * as vscode from "vscode";
import { t } from "../../shared/i18n";
import { MAX_MODEL_TEXT } from "../../shared/agent-roles";
import type { Locale } from "../../shared/protocol";
import { buildParticipantPrompt, formatSubagentReport, type ParticipantReference } from "../core/copilot";
import { selectionEndLine, trimSelectionText } from "../core/editor-actions";
import { displayDocumentPath, isFileUri, isWorkspaceEntry } from "./workspace-uri";

/** 参与者的 chat id；`contributes.chatParticipants[].id` 必须与此一致。 */
export const PARTICIPANT_ID = "piBridge.pi";

/** 参与者依赖的宿主能力（`host.ts` 注入）。 */
export interface ParticipantDeps {
  /** 写入 OutputChannel。 */
  log(line: string): void;
  /** 跑一次只读 pi；`onDelta` 收到的是文本增量。 */
  runReadOnly(
    prompt: string,
    options: { onDelta(text: string): void; token: vscode.CancellationToken },
  ): Promise<{ status: string; text: string; error?: string }>;
  /** 把同一句话送回侧边栏输入框（写盘的唯一入口）。 */
  continueInSidebar(prompt: string): void;
  /** 当前语言（宿主侧 getter：语言设置可随时变）。 */
  getLocale(): Locale;
}

/**
 * 引用是否可以直接交给 pi。
 *
 * 与 `#piProblems` 用同一份归属判断（`workspace-uri.ts`）：
 * 工作区外的文件 `asRelativePath` 会给绝对路径，`untitled:` 会给 `Untitled-1`，
 * 两者都会让 pi 的 `@` 展开失败，白跑一轮。
 */
function usableReference(uri: vscode.Uri): boolean {
  if ((vscode.workspace.workspaceFolders?.length ?? 0) > 0) return isWorkspaceEntry(uri);
  return isFileUri(uri);
}

/** 选区结束列是 0 时，`endLine` 实际上不含那一行。 */
function endLineOf(range: vscode.Range): number {
  return selectionEndLine(range.start.line, range.end.line, range.end.character);
}

/**
 * 把 Copilot 的引用变成 pi 能理解的形态（文件 → `@path`，选区 → 围栏代码块）。
 *
 * @returns `references` 可用的引用；`dropped` 被忽略的引用数（要在 Chat 里告诉用户）
 */
async function toReferences(
  references: readonly vscode.ChatPromptReference[],
  log: (line: string) => void,
): Promise<{ references: ParticipantReference[]; dropped: number }> {
  const out: ParticipantReference[] = [];
  let dropped = 0;
  for (const reference of references) {
    const value = reference.value;
    if (value instanceof vscode.Uri) {
      if (!usableReference(value)) {
        log(`[copilot] 跳过工作区外的引用: ${displayDocumentPath(value, value.fsPath)}`);
        dropped += 1;
        continue;
      }
      out.push({ kind: "file", path: displayDocumentPath(value, value.fsPath) });
      continue;
    }
    // 选区引用是一个 Location：要把文本真的读出来，pi 才看得到内容。
    if (value && typeof value === "object" && "uri" in value && "range" in value) {
      const location = value as vscode.Location;
      if (!usableReference(location.uri)) {
        log(`[copilot] 跳过工作区外的选区: ${displayDocumentPath(location.uri, location.uri.fsPath)}`);
        dropped += 1;
        continue;
      }
      try {
        const document = await vscode.workspace.openTextDocument(location.uri);
        const code = trimSelectionText(
          document.getText(location.range),
          location.range.start.line,
          location.range.end.line,
          location.range.end.character,
        );
        // 空白选区（只含空行/0 长度）：带了也没有信息，计入 dropped 让用户知道。
        if (!code.trim()) {
          log(`[copilot] 跳过空选区: ${displayDocumentPath(location.uri, location.uri.fsPath)}`);
          dropped += 1;
          continue;
        }
        out.push({
          kind: "selection",
          path: displayDocumentPath(location.uri, location.uri.fsPath),
          language: document.languageId,
          startLine: location.range.start.line + 1,
          endLine: endLineOf(location.range),
          code,
        });
      } catch (error) {
        // 读不到正文时至少把路径交出去（pi 自己还能读）。
        out.push({ kind: "file", path: displayDocumentPath(location.uri, location.uri.fsPath) });
        void error;
      }
      continue;
    }
    // 其它形态（变量、诊断、Location[] …）本轮不消费：记日志并计入 dropped，
    // 用户至少能在 Chat 里看到"有引用没带上"。
    log(`[copilot] 跳过不支持的引用形态: ${typeof value}`);
    dropped += 1;
  }
  return { references: out, dropped };
}

/** 把状态映射成用户看得懂的原因；`busy`/`cancelled` 是本地文案，其余用宿主给的英文原因。 */
function failureReason(locale: Locale, status: string, error: string | undefined): string {
  if (status === "busy") return t(locale, "copilot.busy");
  if (status === "cancelled") return t(locale, "copilot.cancelled");
  return error?.trim() || status;
}

/**
 * 写 Chat 回答流，并吞掉"流已关闭"的异常。
 *
 * 用户取消 / 请求结束后流会关闭，此时 `markdown`/`button` 会抛；让它冒出去就变成
 * handler reject（Chat 显示红色错误气泡），而实际上 pi 只是被取消了。
 */
function writeSafely(deps: ParticipantDeps, write: () => void): void {
  try {
    write();
  } catch (error) {
    // 既可能是流已关闭，也可能是参数/类型错：把真实原因写进日志，别一律报"已关闭"。
    const reason = error instanceof Error ? error.message : String(error);
    deps.log(`[copilot] 写入回答流失败（可能已关闭）: ${reason}`);
  }
}

/**
 * 注册 `@pi` 参与者。
 *
 * @returns 参与者 disposable；宿主没有 chat API 时返回 null
 */
export function registerPiParticipant(deps: ParticipantDeps): vscode.Disposable | null {
  if (typeof vscode.chat?.createChatParticipant !== "function") {
    deps.log("[copilot] 宿主不支持 chatParticipants，跳过 @pi 注册");
    return null;
  }

  const participant = vscode.chat.createChatParticipant(PARTICIPANT_ID, async (request, _context, stream, token) => {
    const locale = deps.getLocale();
    // 引用解析与重组也算"工具调用路径"：任何异常都要变成可读文本，不能让 handler reject。
    let prompt = "";
    let dropped = 0;
    try {
      const resolved = await toReferences(request.references ?? [], deps.log);
      dropped = resolved.dropped;
      prompt = buildParticipantPrompt(request.prompt, resolved.references);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      deps.log(`[copilot] @pi 重组请求失败: ${reason}`);
      writeSafely(deps, () => stream.markdown(`_${t(locale, "copilot.stopped", { reason })}_`));
      return {};
    }
    if (dropped > 0) {
      // 被丢弃的引用必须在 Chat 里可见：否则用户会以为 pi 看过了那些文件。
      writeSafely(deps, () => stream.markdown(`_${t(locale, "copilot.refsDropped", { count: dropped })}_\n\n`));
    }
    if (!prompt.trim()) {
      writeSafely(deps, () => stream.markdown(t(locale, "copilot.empty")));
      return {};
    }

    // 不再单独发 `stream.progress`：Chat 自带的 spinner 已经表示"在处理"，
    // 而 progress 行会一直留在回答上方（VS Code 不主动收），反而误导。
    let streamed = 0;
    try {
      let streamBroken = false;
      const result = await deps.runReadOnly(prompt, {
        token,
        onDelta: (delta) => {
          if (!delta || streamBroken) return;
          // 先写后记账：写入抛错时 `streamed` 仍为 0，回退分支才会生效（T179）。
          try {
            stream.markdown(delta);
            streamed += delta.length;
          } catch (error) {
            streamBroken = true;
            deps.log(`[copilot] 流式写入失败: ${error instanceof Error ? error.message : String(error)}`);
          }
        },
      });
      // 没有增量（例如模型只回了工具调用就停下）：走与 `#piSubagent` 同一份守卫，
      // 否则会把 RPC 的 JSONL 当成回答整段写进 Chat（`SubagentRun` 拿不到助手文本时会退化成 stdout）。
      if (streamed === 0) {
        if (result.status === "ok") {
          writeSafely(deps, () =>
            stream.markdown(formatSubagentReport({ status: "ok", output: result.text }, MAX_MODEL_TEXT, "pi").text),
          );
        } else if (result.status === "busy" || result.status === "cancelled") {
          const reason = failureReason(locale, result.status, result.error);
          writeSafely(deps, () => stream.markdown(`_${t(locale, "copilot.stopped", { reason })}_`));
        } else {
          writeSafely(deps, () =>
            stream.markdown(
              formatSubagentReport(
                { status: result.status, output: result.text, ...(result.error ? { error: result.error } : {}) },
                MAX_MODEL_TEXT,
                "pi",
              ).text,
            ),
          );
        }
      } else if (result.status !== "ok") {
        // 已经流出内容：只补一句停止原因，不重复已写出的文本。
        const reason = failureReason(locale, result.status, result.error);
        writeSafely(deps, () => stream.markdown(`\n\n_${t(locale, "copilot.stopped", { reason })}_`));
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      deps.log(`[copilot] @pi 失败: ${reason}`);
      writeSafely(deps, () => stream.markdown(`_${t(locale, "copilot.stopped", { reason })}_`));
    }

    // 写盘只能回侧边栏：这里给一条明确的出口，而不是在 Chat 里假装能改文件。
    // 传重组后的 prompt（含引用）：按钮语义是"把同一个请求接着做"，不是"只重发现文本"。
    // 流可能已关闭（用户取消）：button 抛错不能变成 handler reject。
    writeSafely(deps, () =>
      stream.button({
        command: "piBridge.continueInChat",
        title: t(locale, "copilot.continue"),
        arguments: [prompt],
      }),
    );
    return {};
  });

  deps.log(`[copilot] 注册参与者 ${PARTICIPANT_ID}`);
  return participant;
}
