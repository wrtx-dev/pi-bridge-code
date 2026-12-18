/**
 * 宿主侧宿主调用分发（纯逻辑，不 import vscode）。
 *
 * 职责只有三件（D30）：
 * - 未知工具、抛错、超时都转成**可读错误回包**，绝不让 pi 侧工具挂起；
 * - 给每次调用加超时（`Promise.race`），宿主慢不能拖住对话；
 * - 把结果文本压到上限内（`MAX_HOST_CALL_RESULT_CHARS`）。
 *
 * 具体能力由 `src/extension/vscode-bridge/` 注册，这里只管协议与边界。
 */
import {
  HOST_CALL_TIMEOUT_MS,
  MAX_HOST_CALL_RESULT_CHARS,
  resolveHostCallTimeout,
  type HostCallReply,
  type HostCallRequest,
} from "../../shared/host-call";

/** 一个能力：吃参数、吐给模型看的文本。 */
export type HostCapability = (params: Record<string, unknown>) => Promise<{ text: string }>;

/** 分发表的形态。 */
export type HostCapabilities = Record<string, HostCapability>;

export interface HostCallOptions {
  /** 诊断日志（只记工具名/耗时/错误，不记参数正文）。 */
  log: (line: string) => void;
  /** 结果上限（测试可调小）。 */
  maxChars?: number;
  /**
   * 未按开关筛过的**完整**能力表：用来区分“用户把开关关了”与“宿主根本没有这个能力”。
   * 名字只在全量表里找得到 → 回“被开关关掉了”而不是“能力不存在”，
   * 否则模型会把用户的选择读成“宿主实现缺失”，反复重试或改用 bash 重跑编译。
   */
  knownCapabilities?: HostCapabilities;
}

/** 能力名 → 控制它的设置项（关掉时回包要指向具体的开关）。 */
export function switchFor(tool: string): string {
  return tool === "vscode_terminal" ? "terminalToolEnabled" : "vscodeToolsEnabled";
}

/** 被开关关掉时的回包：告诉模型“这是用户的决定，不是宿主缺失”，并给出降级路线。 */
function disabledReply(tool: string): HostCallReply {
  return {
    ok: false,
    error:
      `${tool} is turned off in VS Code settings (piBridge.${switchFor(tool)}). ` +
      `Ask the user to re-enable it and restart pi; meanwhile use read/grep instead of retrying.`,
  };
}

/** 超时回包：模型看到"宿主没响应"，可以决定降级。 */
function timeoutReply(tool: string, timeoutMs: number): HostCallReply {
  return { ok: false, error: `${tool} timed out after ${timeoutMs}ms; fall back to reading files or grep` };
}

/**
 * 执行一次宿主调用。
 *
 * @param request 已解码的请求
 * @param capabilities 已注册的能力表
 * @param options 日志与上限
 */
export async function runHostCall(
  request: HostCallRequest,
  capabilities: HostCapabilities,
  options: HostCallOptions,
): Promise<HostCallReply> {
  // 原型链查找会让 constructor/__proto__ 命中 Object.prototype（T223）：只认自有属性。
  const capability = Object.prototype.hasOwnProperty.call(capabilities, request.tool)
    ? capabilities[request.tool]
    : undefined;
  if (!capability) {
    // 先看全量表：能查到就说明是开关的事，不是“宿主没实现这个能力”。
    const known =
      options.knownCapabilities && Object.prototype.hasOwnProperty.call(options.knownCapabilities, request.tool)
        ? options.knownCapabilities[request.tool]
        : undefined;
    if (known) {
      options.log(`[host-call] ${request.tool} disabled by settings`);
      return disabledReply(request.tool);
    }
    return { ok: false, error: `unknown VS Code capability: ${request.tool}` };
  }
  const timeoutMs = resolveHostCallTimeout(request.timeoutMs ?? HOST_CALL_TIMEOUT_MS);
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timedOut = Symbol("host-call-timeout");
    const result = await Promise.race([
      capability(request.params),
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => {
          options.log(`[host-call] ${request.tool} timeout ${timeoutMs}ms`);
          resolve(timedOut);
        }, timeoutMs);
      }),
    ]);
    if (result === timedOut) return timeoutReply(request.tool, timeoutMs);
    const text = typeof result.text === "string" ? result.text : String(result.text);
    const limit = options.maxChars ?? MAX_HOST_CALL_RESULT_CHARS;
    const clipped =
      text.length <= limit
        ? text
        : `${text.slice(0, limit)}\n… (truncated, ${text.length - limit} chars omitted; narrow the request)`;
    options.log(`[host-call] ${request.tool} ok ${Date.now() - startedAt}ms${text.length > limit ? " (clipped)" : ""}`);
    return { ok: true, data: { text: clipped } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    options.log(`[host-call] ${request.tool} failed ${Date.now() - startedAt}ms: ${message}`);
    return { ok: false, error: `${request.tool} failed: ${message}` };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
