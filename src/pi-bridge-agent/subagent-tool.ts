/**
 * pi 进程内的 `pi_subagent` 工具：让主 agent 主动调用只读子代理。
 *
 * 与宿主 `/pi-agent` 共用 `SubagentRun` 与角色定义；区别只是入口不同：
 * - 主 agent 调工具 → 输出作为工具结果回到当前这轮（模型自己决定要不要再读）；
 * - 用户发 `/pi-agent` → 输出进本地卡片，不自动进上下文。
 *
 * 安全边界：`--tools read,grep,find,ls`，`--no-extensions` 防止子进程再加载本 shim
 * （否则会无限递归），`--no-session` 不落盘。
 */
import type { AgentRole } from "../shared/agent-roles";
import {
  buildSubagentPrompt,
  MAX_MODEL_TEXT,
  parseAgentRoleOverrides,
  resolveAgentRole,
} from "../shared/agent-roles";
import type { AgentTraceStep } from "../shared/protocol";
import { resolveSubagentTimeout, SubagentRun, type SubagentConfig } from "../extension/core/subagent";

/** 宿主通过该环境变量把子代理配置传进 pi 进程。 */
export const SUBAGENT_CONFIG_ENV = "PI_BRIDGE_SUBAGENT";

/** 工具名：带前缀，避免与用户自己的工具/扩展撞名。 */
export const SUBAGENT_TOOL_NAME = "pi_subagent";

/**
 * 回给主模型的文本上限。
 *
 * 子代理输出可能是长报告；整段塞回上下文会挤爆窗口。卡片/命令入口保留完整输出，
 * 这里只截断"回给模型"的那一份并明确标注。
 *
 * 放在 `shared/` 是因为 Copilot 工具入口也要用同一个上限（`copilot/tools.ts`），
 * 两处各写一个常量迟早会漂。
 */
export const MAX_TOOL_TEXT = MAX_MODEL_TEXT;

/** 环境变量里的配置（宿主组装；缺 executable 表示不注册工具）。 */
export interface SubagentToolConfig extends SubagentConfig {
  timeoutMs: number;
  roles: ReturnType<typeof parseAgentRoleOverrides>;
}

/** 从环境变量解析配置；缺失/损坏返回 null（工具不注册）。 */
export function parseSubagentToolConfig(env: NodeJS.ProcessEnv): SubagentToolConfig | null {
  const raw = env[SUBAGENT_CONFIG_ENV];
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.executable !== "string" || !record.executable.trim()) return null;
  return {
    executable: record.executable,
    cwd: typeof record.cwd === "string" && record.cwd ? record.cwd : process.cwd(),
    agentDir: typeof record.agentDir === "string" ? record.agentDir : undefined,
    provider: typeof record.provider === "string" ? record.provider : undefined,
    model: typeof record.model === "string" ? record.model : undefined,
    timeoutMs: resolveSubagentTimeout(record.timeoutMs),
    roles: parseAgentRoleOverrides(record.roles),
  };
}

/** 执行一次子代理；测试可注入 runner（默认走真实子进程）。 */
export type SubagentRunner = (
  prompt: string,
  options: {
    tools: readonly string[];
    timeoutMs: number;
    onTrace?: (trace: readonly AgentTraceStep[]) => void;
  },
) => { promise: Promise<Awaited<SubagentRun["promise"]>>; cancel: () => void };

/** 工具执行结果：pi 的 tool result 结构（text content + details）。 */
export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  details: Record<string, unknown>;
  /** 失败时置 true：模型看到错误结果，UI 仍能拿到 details（trace/原因）。 */
  isError?: boolean;
}

/**
 * 失败结果：返回 `isError: true` 而不是抛错。
 *
 * 抛错时 pi 不会保留 details，卡片就只剩一行文本；用 isError 结果既让模型看到错误，
 * 又把 trace/原因留给 UI（AgentToolResult.isError 的官方用途）。
 */
function failureResult(
  roleId: string,
  result: Awaited<SubagentRun["promise"]>,
  message: string,
): { content: Array<{ type: "text"; text: string }>; details: Record<string, unknown>; isError: boolean } {
  const text = message.length > MAX_TOOL_TEXT ? message.slice(0, MAX_TOOL_TEXT) : message;
  return {
    content: [{ type: "text", text }],
    details: {
      role: roleId,
      durationMs: result.durationMs,
      truncated: result.truncated,
      trace: compactTrace(result.trace),
      error: message,
    },
    isError: true,
  };
}

/** 回给卡片的执行过程：限 60 步、每步文本/输出各截 400 字符。 */
export function compactTrace(trace: readonly AgentTraceStep[]): unknown[] {
  const clip = (text: string, limit = 400): string => (text.length > limit ? `${text.slice(0, limit)}…` : text);
  return trace.slice(-60).map((step) =>
    step.kind === "text"
      ? { kind: "text", text: clip(step.text) }
      : {
          kind: "tool",
          id: step.id,
          tool: step.tool,
          args: clipRecord(step.args),
          status: step.status,
          ...(step.output ? { output: clip(step.output) } : {}),
          ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
        },
  );
}

/** 参数里的字符串值截断到 300 字符（控制 details 体积）。 */
function clipRecord(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    result[key] = typeof item === "string" && item.length > 300 ? `${item.slice(0, 300)}…` : item;
  }
  return result;
}

/** 工具参数（JSON Schema 之外由 execute 再做一次防御）。 */
export interface SubagentToolParams {
  task?: unknown;
  role?: unknown;
}

/**
 * 构造 `pi_subagent` 的工具定义。
 *
 * 参数用普通 JSON Schema（pi 用 JSON Schema 校验，不要求 TypeBox），
 * 这样 shim 不需要任何运行时依赖。
 */
export function createSubagentTool(
  config: SubagentToolConfig,
  run: SubagentRunner = (prompt, options) =>
    new SubagentRun(
      { ...config, tools: options.tools },
      prompt,
      options.timeoutMs,
      options.onTrace,
    ),
): {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (
    toolCallId: string,
    params: SubagentToolParams,
    signal?: AbortSignal,
    onUpdate?: (update: {
      content: Array<{ type: "text"; text: string }>;
      details: Record<string, unknown>;
    }) => void,
  ) => Promise<ToolResult>;
} {
  return {
    name: SUBAGENT_TOOL_NAME,
    label: "Subagent",
    description:
      "Run a read-only subagent to explore or review code in isolation. It can read, grep, find and list files but cannot modify anything. Use it when a task needs broad searching or reading, to keep the main context small. Returns the subagent's report.",
    parameters: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description: "What the subagent should investigate or report on.",
        },
        role: {
          type: "string",
          description: "Optional role: explore (default), review, test, or a configured role id.",
        },
      },
      required: ["task"],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params, signal, onUpdate) => {
      const task = typeof params.task === "string" ? params.task.trim() : "";
      if (!task) {
        return {
          content: [{ type: "text", text: "pi_subagent: task is required" }],
          details: { error: "pi_subagent: task is required", trace: [] },
          isError: true,
        };
      }
      const roleId = typeof params.role === "string" ? params.role : undefined;
      const role: AgentRole = resolveAgentRole(roleId, config.roles);
      const prompt = buildSubagentPrompt(task, role);
      if (signal?.aborted) {
        return {
          content: [{ type: "text", text: "pi_subagent: aborted" }],
          details: { error: "pi_subagent: aborted", trace: [] },
          isError: true,
        };
      }
      const running = run(prompt, {
        tools: role.tools ?? [],
        timeoutMs: config.timeoutMs,
        // 运行中把 trace 作为 partialResult 推给 pi，卡片才能边跑边展开。
        onTrace: onUpdate
          ? (trace) => onUpdate({ content: [{ type: "text", text: "" }], details: { trace: compactTrace(trace) } })
          : undefined,
      });
      const onAbort = (): void => running.cancel();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const result = await running.promise;
        if (signal?.aborted) return failureResult(role.id, result, "pi_subagent: aborted");
        if (result.status === "cancelled") return failureResult(role.id, result, "pi_subagent: cancelled");
        if (result.status === "timeout") {
          return failureResult(
            role.id,
            result,
            `pi_subagent timed out after ${Math.round(config.timeoutMs / 1000)}s`,
          );
        }
        if (result.status === "error") {
          return failureResult(role.id, result, `pi_subagent failed: ${result.stderr || result.output || "unknown error"}`);
        }
        const text = result.output.trim() || "(subagent returned no output)";
        const clipped =
          text.length > MAX_TOOL_TEXT
            ? `${text.slice(0, MAX_TOOL_TEXT)}\n…（输出过长，已截断 ${text.length - MAX_TOOL_TEXT} 字符；需要完整内容请让子代理缩小范围后重跑）`
            : text;
        return {
          content: [{ type: "text", text: clipped }],
          details: {
            role: role.id,
            durationMs: result.durationMs,
            truncated: result.truncated || clipped !== text,
            // 卡片要能展开执行过程：details 会被转发到 tool_execution_end。
            trace: compactTrace(result.trace),
          },
        };
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
