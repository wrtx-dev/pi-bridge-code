/**
 * Pi Bridge 问卷扩展（`-e dist/pi-bridge-ask.js`）。
 *
 * RPC 只有 select/confirm/input；这里把多问题表单编码进一次 `input`，由 Pi Bridge
 * 识别前缀后渲染成表单卡片。工具描述与系统提示都要求模型优先用它而不是 TUI 的
 * ask_user_question。
 */
import { encodeAskForm, sanitizeAskQuestions, type AskFormQuestion } from "../shared/ask-form";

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
  on?(event: "before_agent_start", handler: (event: { systemPromptOptions?: { promptGuidelines?: string[] } }) => void): void;
}

const TOOL_NAME = "ask_questions";

export default function piBridgeAsk(pi: AskApi): void {
  let registered = false;
  pi.registerTool?.({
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

  // 系统提示里明确偏好；工具描述之外再给一条 guideline（模型更容易遵守）。
  pi.on?.("before_agent_start", (event) => {
    if (!registered) return;
    const guidelines = event.systemPromptOptions?.promptGuidelines;
    const text =
      "When you need to ask the user a question, prefer the ask_questions tool (Pi Bridge form) over ask_user_question or plain text.";
    if (Array.isArray(guidelines) && !guidelines.includes(text)) guidelines.push(text);
    const fileToolRule =
      "Use read/edit/write to inspect or change file contents; never use bash (cat, sed, rg, python heredocs, redirection) for file reads or edits.";
    if (Array.isArray(guidelines) && !guidelines.includes(fileToolRule)) guidelines.push(fileToolRule);
  });
}
