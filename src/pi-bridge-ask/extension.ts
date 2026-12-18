/**
 * Pi Bridge 问卷扩展（`-e dist/pi-bridge-ask.js`）。
 *
 * RPC 只有 select/confirm/input；这里把多问题表单编码进一次 `input`，由 Pi Bridge
 * 识别前缀后渲染成表单卡片。工具描述与系统提示都要求模型优先用它而不是 TUI 的
 * ask_user_question。
 */
import { encodeAskForm, sanitizeAskQuestions, type AskFormQuestion } from "../shared/ask-form";
import { ownBundleName, toolOwnedByOtherExtension } from "../shared/tool-owner";

interface AskContext {
  hasUI?: boolean;
  ui?: {
    input(title: string, placeholder?: string, options?: { blockedKind?: string }): Promise<string | undefined>;
  };
}

interface AskApi {
  registerTool?(tool: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    execute: (
      toolCallId: string,
      params: { questions?: unknown },
      signal?: AbortSignal,
      onUpdate?: unknown,
      ctx?: AskContext,
    ) => Promise<{ content: Array<{ type: "text"; text: string }>; isError?: boolean }>;
  }): void;
  /** 会话开始/每轮前再注册（不在 load 阶段注册，见 `src/shared/tool-owner.ts`）。 */
  on?(event: "session_start", handler: (event: { reason?: unknown }) => void): void;
  on?(event: "before_agent_start", handler: (event: { systemPromptOptions?: { promptGuidelines?: string[] } }) => void): void;
  getAllTools?(): Array<{ name?: unknown; sourceInfo?: { path?: unknown } }>;
}

const TOOL_NAME = "ask_questions";

export default function piBridgeAsk(pi: AskApi): void {
  let registered = false;
  let warnedForeign = false;

  /** 同名工具是否已由别的扩展提供（pi ≥1.8 同名冲突会直接杀掉 pi）。 */
  const ownedByOther = (): boolean =>
    toolOwnedByOtherExtension(pi.getAllTools?.(), TOOL_NAME, ownBundleName("ask"), registered);

  /** 注册工具（幂等）；已被别的扩展占名时让位。 */
  const register = (reregister = false): void => {
    if (!pi.registerTool) return;
    // 恢复/切换会话后 transcript 会把工具表还原成旧的 loadout：会话开始时要重新注册一次。
    if (registered && !reregister) return;
    // 已注册过 + 条目无路径（旧版 pi）算自己；带路径的条目仍按 basename 判归属。
    if (ownedByOther()) {
      if (!warnedForeign) {
        warnedForeign = true;
        process.stderr.write(`[ask] ${TOOL_NAME} 已由另一个扩展提供，本 shim 跳过注册\n`);
      }
      return;
    }
    try {
      pi.registerTool({
    name: TOOL_NAME,
    label: "Ask questions",
    description:
      "Ask the user one or more questions in a single form (options, multi-select, optional free text). " +
      "Prefer this tool whenever you need to clarify requirements or let the user choose. " +
      "Do not ask the same question with ask_user_question or as plain assistant text.",
    parameters: {
      type: "object",
      properties: {
        questions: {
          type: "array",
          description: "1-4 questions.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Stable id used in the answer object." },
              header: { type: "string", description: "Short label, e.g. '数据库'." },
              question: { type: "string" },
              options: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    label: { type: "string" },
                    description: { type: "string" },
                  },
                  required: ["label"],
                  additionalProperties: false,
                },
              },
              multiSelect: { type: "boolean" },
              allowOther: { type: "boolean" },
            },
            required: ["id", "question"],
            additionalProperties: false,
          },
        },
      },
      required: ["questions"],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
      const questions: AskFormQuestion[] = sanitizeAskQuestions(params.questions);
      if (questions.length === 0) {
        return { content: [{ type: "text", text: "ask_questions: at least one valid question is required" }], isError: true };
      }
      if (!ctx?.ui || ctx.hasUI === false) {
        return { content: [{ type: "text", text: "ask_questions: no interactive UI available" }], isError: true };
      }
      if (signal?.aborted) return { content: [{ type: "text", text: "ask_questions: aborted" }], isError: true };
      const value = await ctx.ui.input(encodeAskForm(questions), "", { blockedKind: "question" });
      if (value === undefined) return { content: [{ type: "text", text: "User cancelled the questions." }] };
      return { content: [{ type: "text", text: `User answers (JSON):\n${value}` }] };
    },
  });
    registered = true;
    } catch {
      // 注册失败不影响 pi 运行（与 vscode shim 一致）。
    }
  }

  // 不在 load 阶段注册：session_start（或首轮前）再注册，并先让位同名工具。
  pi.on?.("session_start", () => register(true));

  // 系统提示里明确偏好；工具描述之外再给一条 guideline（模型更容易遵守）。
  pi.on?.("before_agent_start", (event) => {
    register();
    // 文件工具纪律与本扩展是否让位无关：先推，再判 ask_questions 是否归本扩展（T230）。
    const guidelines = event.systemPromptOptions?.promptGuidelines;
    const fileToolRule =
      "Use read/edit/write to inspect or change file contents; never use bash (cat, sed, rg, python heredocs, redirection) for file reads or edits.";
    if (Array.isArray(guidelines) && !guidelines.includes(fileToolRule)) guidelines.push(fileToolRule);
    if (!registered) return;
    // 工具不在工具表里（--tools 过滤 / 注册失败）时不能教模型调用它。
    const all = pi.getAllTools?.();
    if (all && !all.some((tool) => tool.name === TOOL_NAME)) return;
    const text =
      "When you need to ask the user a question, prefer the ask_questions tool (Pi Bridge form) over ask_user_question or plain text.";
    if (Array.isArray(guidelines) && !guidelines.includes(text)) guidelines.push(text);
  });
}
