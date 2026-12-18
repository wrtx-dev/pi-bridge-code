/**
 * `/pi-agent` 的一次性只读子代理（`pi --mode rpc` 子进程）。
 *
 * 设计约束（`docs/proposals/loop-goal-subagents.md §5`）：
 * - v1 只读：工具固定 `read,grep,find,ls`，不写盘、不跑 shell；
 * - 一次性：跑完即退，不占 RPC 会话、不进主会话上下文；
 * - 单飞：同一时间只允许一个（由宿主保证），可取消、有超时；
 * - 零写入：`--no-session` + 关闭扩展/MCP/技能/上下文文件，避免读用户 pi 配置里的东西。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { READONLY_SUBAGENT_TOOLS } from "../../shared/agent-roles";
import type { AgentTraceStep } from "../../shared/protocol";
import { toPiEvent } from "../rpc/records";

/** 只读子代理允许的工具（与角色定义共用一份）。 */
export const SUBAGENT_TOOLS = READONLY_SUBAGENT_TOOLS;

/** 默认超时：120s。探索型任务够用，卡死也不会拖住面板。 */
export const SUBAGENT_TIMEOUT_MS = 120_000;

/** 超时/取消后给进程的宽限期，再 SIGKILL。 */
const KILL_GRACE_MS = 3_000;

/** stdout 驻留上限（与工具输出上限一致）。 */
const MAX_OUTPUT_CHARS = 200_000;

/** 执行过程最多保留多少步（长任务只留尾部，避免卡片无限长）。 */
const MAX_TRACE_STEPS = 120;

/**
 * 归一化超时：`0` 表示不超时；负数/非数字回退默认。
 *
 * 宿主与 pi 进程内的工具共用这一条规则（曾因为宿主侧 `Math.max(5000, …)`
 * 把用户的 0 变成了 5s）。
 */
export function resolveSubagentTimeout(value: unknown, fallback = SUBAGENT_TIMEOUT_MS): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return value >= 0 ? value : fallback;
}

/** 子代理进程的启动配置。 */
export interface SubagentConfig {
  executable: string;
  cwd: string;
  /** pi 的配置目录（复用登录与模型目录）；空串则用 pi 默认。 */
  agentDir?: string;
  provider?: string;
  model?: string;
  /**
   * 仅测试/包装器：插在 pi 参数最前面的脚本路径。
   * 生产环境走真实可执行文件，留空。
   */
  script?: string;
  /** 仅测试：传给脚本的参数（真机为空）。 */
  scriptArgs?: readonly string[];
  /** 本次允许的工具（角色可以收窄）；缺省用只读全集。 */
  tools?: readonly string[];
}

/** 子代理的最终状态。 */
export interface SubagentResult {
  status: "ok" | "error" | "timeout" | "cancelled";
  /** stdout（截断到上限）；失败时也保留已产生的部分。 */
  output: string;
  /** stderr 摘要；`status=error` 时用于卡片上的原因。 */
  stderr: string;
  /** stdout 是否被截断（卡片上标注）。 */
  truncated: boolean;
  /** 执行过程：文字与工具调用（卡片展开可见）。 */
  trace: AgentTraceStep[];
  /** 失败原因（仅 status !== "ok"）：给卡片单独一行显示。 */
  error?: string;
  durationMs: number;
}

/**
 * 生成子代理的完整参数（不含可执行文件本身）。
 *
 * 用 `--mode rpc` 而不是 `--print`：要拿到工具调用与文字流，才能在卡片里展示
 * 「执行过程」；任务通过 stdin 的 `prompt` 命令发送。
 */
export function buildSubagentArgs(config: SubagentConfig): string[] {
  const args: string[] = config.script ? [config.script] : [];
  if (config.script && config.scriptArgs) args.push(...config.scriptArgs);
  args.push(
    "--mode",
    "rpc",
    "--no-session",
    "--no-extensions",
    "--no-mcp",
    "--no-skills",
    "--no-context-files",
    "--no-prompt-templates",
    "--tools",
    (config.tools && config.tools.length > 0 ? config.tools : SUBAGENT_TOOLS).join(","),
  );
  if (config.agentDir?.trim()) args.push("--agent-dir", config.agentDir.trim());
  if (config.provider?.trim() && config.model?.trim()) {
    args.push("--provider", config.provider.trim(), "--model", config.model.trim());
  }
  return args;
}

/** 发送 prompt 的请求 id（只有一个请求，固定值即可）。 */
const PROMPT_ID = "pi-agent-prompt";

/**
 * 启动一个子代理并返回可取消的句柄。
 *
 * 进程树用 detached 启动，取消时先 SIGTERM，宽限期后 SIGKILL（与 supervisor 同策略）。
 * 正常结束时也会主动关掉子进程：RPC 模式不会自己退出。
 */
export class SubagentRun {
  readonly promise: Promise<SubagentResult>;
  private child: ChildProcess | null = null;
  private cancelled = false;
  private settled = false;
  /** 进程已经 close：不要再对 pid 发信号（可能被系统复用）。 */
  private exited = false;
  /** stdout 是否因上限被截断（与 assistant 文本截断分开记录）。 */
  private stdoutTruncated = false;
  /** 消费者抛过一次错：不再转发文本增量（流已关，继续写只会重复抛）。 */
  private textDeltaBroken = false;
  private killTimer: ReturnType<typeof setTimeout> | null = null;
  private timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private closeGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private buffer = "";
  /** 超出缓冲上限后正在丢弃未完成的那一行，直到下一个换行重新对齐（T167）。 */
  private discardingLine = false;
  private stdout = "";
  private stderr = "";
  private lastText = "";
  private readonly trace: AgentTraceStep[] = [];
  private readonly toolIndex = new Map<string, number>();
  private readonly startedAt = Date.now();
  private lastPublish = 0;

  constructor(
    private readonly config: SubagentConfig,
    prompt: string,
    private readonly timeoutMs = SUBAGENT_TIMEOUT_MS,
    /** 运行中的过程更新（节流后回调），用于卡片实时展示。 */
    private readonly onTrace?: (trace: readonly AgentTraceStep[]) => void,
    /** 助手文本增量；Copilot 参与者用它流式写入 ChatResponseStream。 */
    private readonly onTextDelta?: (delta: string) => void,
  ) {
    this.promise = new Promise<SubagentResult>((resolve) => {
      const finish = (status: SubagentResult["status"], extra?: string): void => {
        if (this.settled) return;
        this.settled = true;
        this.clearTimeoutTimer();
        // 先清超时定时器再 kill()；若反过来用 clearTimers()，会把 kill() 刚建的 SIGKILL 宽限定时器一并清掉，失去兜底（T146）。
        this.kill();
        const partial = this.lastText || this.trace.flatMap((step) => (step.kind === "text" ? [step.text] : [])).join("\n\n");
        const out = clip(partial || this.stdout);
        const detail = clip(this.stderr + (extra ? `\n${extra}` : ""), 4_000).text;
        resolve({
          status,
          output: out.text,
          stderr: detail,
          truncated: out.truncated || this.stdoutTruncated,
          trace: [...this.trace],
          durationMs: Date.now() - this.startedAt,
          ...(status === "ok" ? {} : { error: detail.trim() || defaultFailure(status, this.timeoutMs) }),
        });
      };

      try {
        this.child = spawn(this.config.executable, buildSubagentArgs(this.config), {
          cwd: this.config.cwd,
          env: process.env,
          stdio: ["pipe", "pipe", "pipe"],
          detached: true,
        });
      } catch (error) {
        finish("error", error instanceof Error ? error.message : String(error));
        return;
      }

      this.child.stdout?.setEncoding("utf8");
      this.child.stdout?.on("data", (chunk: string) => {
        const remaining = MAX_OUTPUT_CHARS - this.stdout.length;
        if (remaining > 0) this.stdout += chunk.slice(0, remaining);
        if (chunk.length > remaining) this.stdoutTruncated = true;
        this.consume(chunk, finish);
      });
      this.child.stderr?.setEncoding("utf8");
      this.child.stderr?.on("data", (chunk: string) => {
        if (this.stderr.length < 4_000) this.stderr += chunk;
      });
      this.child.on("error", (error) => finish("error", error.message));
      this.child.on("exit", (code, signal) => {
        // exit 早于 close（如孙进程继承 stdio）：pid 已回收，不再向它发信号（T146）。
        // 只清 SIGKILL 宽限定时器；保留超时定时器，否则 close 被孙进程拖住时 promise 永不结算。
        this.exited = true;
        if (this.killTimer !== null) {
          clearTimeout(this.killTimer);
          this.killTimer = null;
        }
        // close 可能永远不来（孙进程继承 stdio / timeoutMs=0）：宽限期后按退出结算（T215/T239）。
        if (!this.settled && this.closeGraceTimer === null) {
          this.closeGraceTimer = setTimeout(() => {
            this.closeGraceTimer = null;
            if (this.settled) return;
            this.clearTimers();
            const why = signal ? `signal ${signal}` : `code ${code ?? "unknown"}`;
            if (this.cancelled) finish("cancelled");
            else finish("error", `pi exited (${why}) before closing streams`);
          }, EXIT_CLOSE_GRACE_MS);
          (this.closeGraceTimer as unknown as { unref?: () => void }).unref?.();
        }
      });
      this.child.on("close", (code) => {
        this.exited = true;
        // 进程已退出：SIGKILL 宽限定时器与超时定时器都不需要了（T146）。
        this.clearTimers();
        if (this.cancelled) finish("cancelled");
        else finish("error", `pi exited with code ${code ?? "signal"} before finishing`);
      });

      // 子进程可能在写入前就退出（坏参数/包装器）：EPIPE 不能冒成未捕获异常。
      this.child.stdin?.on("error", () => undefined);
      this.child.stdin?.write(`${JSON.stringify({ id: PROMPT_ID, type: "prompt", message: prompt })}\n`);

      // `0` = 不设超时（用户可以显式关掉）。
      if (this.timeoutMs > 0) {
        this.timeoutTimer = setTimeout(() => finish("timeout"), this.timeoutMs);
        (this.timeoutTimer as unknown as { unref?: () => void }).unref?.();
      }
    });
  }

  /** 取消：标记后杀进程；promise 会以 `cancelled` 结束。 */
  cancel(): void {
    if (this.settled) return;
    this.cancelled = true;
    // 取消先停超时：否则子进程拒绝 TERM 的宽限期内超时先到，结果会被错报成 timeout（T146）。
    this.clearTimeoutTimer();
    this.kill();
  }

  /** 解析 JSONL（只按 LF 拆帧，与协议铁律一致）。 */
  private consume(chunk: string, finish: (status: SubagentResult["status"], extra?: string) => void): void {
    let text = chunk;
    if (this.discardingLine) {
      const nl = text.indexOf("\n");
      if (nl === -1) return;
      text = text.slice(nl + 1);
      this.discardingLine = false;
      if (!text) return;
    }
    // 单条 JSONL 没有换行时不能无限涨：超过 2 倍上限丢弃当前未完成行直到下一个换行，
    // 保留同一 chunk 里后续完整帧（含 agent_settled/response），不能整段清空丢掉它们（T167）。
    if (this.buffer.length + text.length > MAX_OUTPUT_CHARS * 2) {
      this.stdoutTruncated = true;
      const combined = this.buffer + text;
      const nl = combined.indexOf("\n");
      this.buffer = "";
      if (nl === -1) {
        this.discardingLine = true;
        return;
      }
      text = combined.slice(nl + 1);
    }
    this.buffer += text;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      if (!line.trim()) continue;
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (record.type === "response" && record.id === PROMPT_ID) {
        if (record.success === false) finish("error", typeof record.error === "string" ? record.error : "prompt rejected");
        continue;
      }
      const event = toPiEvent(record);
      switch (event.type) {
        case "tool_execution_start": {
          const step: AgentTraceStep = {
            kind: "tool",
            id: event.toolCallId,
            tool: event.toolName,
            args: event.args,
            status: "running",
          };
          this.toolIndex.set(event.toolCallId, this.trace.length);
          this.trace.push(step);
          break;
        }
        case "tool_execution_end": {
          const at = this.toolIndex.get(event.toolCallId);
          if (at === undefined || at >= this.trace.length) break;
          const existing = this.trace[at];
          if (!existing || existing.kind !== "tool") break;
          this.trace[at] = {
            kind: "tool",
            id: event.toolCallId,
            tool: event.toolName,
            args: existing.args,
            status: event.isError ? "error" : "ok",
            output: clip(event.text, 2_000).text,
            ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
          };
          break;
        }
        case "message_update": {
          // 只转发正文增量：thinking_delta 不应出现在对话里（Copilot 侧没有折叠位）。
          // `finish()` 可能先于进程 close：已结算后的管道数据不能再往已经结束的流里写。
          if (!this.settled && !this.textDeltaBroken && event.update.type === "text_delta") {
            try {
              this.onTextDelta?.(event.update.delta);
            } catch {
              // 消费者（ChatResponseStream）可能已关闭：不能让它抛进 stdout 监听器，
              // 那会变成扩展宿主的未捕获异常。一次失败后就不再转发。
              this.textDeltaBroken = true;
            }
          }
          break;
        }
        case "message_end": {
          // 只认助手文本：toolResult / user / system 的内容不是"子代理的结论"，
          // 混进来会把文件内容当成输出（曾出现失败原因只剩文件开头的 `/**`）。
          if (event.message.role === "assistant") {
            const text = textOfMessage(event.message);
            if (text.trim()) {
              this.lastText = text;
              this.trace.push({ kind: "text", text: clip(text, 2_000).text });
            }
          }
          break;
        }
        case "agent_settled":
          finish("ok");
          break;
        default:
          break;
      }
      if (this.trace.length > MAX_TRACE_STEPS) {
        const removed = this.trace.length - MAX_TRACE_STEPS;
        this.trace.splice(0, removed);
        // 下标整体左移：不重建就会把后续 tool_end 写到错误位置/数组空洞。
        this.toolIndex.clear();
        for (let at = 0; at < this.trace.length; at += 1) {
          const step = this.trace[at];
          if (step?.kind === "tool") this.toolIndex.set(step.id, at);
        }
      }
      this.publishTrace();
    }
  }

  /** 运行中把过程推给宿主（节流，避免每行事件都刷 webview）。 */
  private publishTrace(): void {
    if (!this.onTrace || this.settled) return;
    const now = Date.now();
    if (now - this.lastPublish < 250) return;
    this.lastPublish = now;
    this.onTrace([...this.trace]);
  }

  /** 杀掉进程树（先 TERM，宽限期后 KILL）。 */
  private kill(): void {
    const child = this.child;
    const pid = child?.pid;
    if (!child || pid === undefined || this.exited) return;
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    if (this.killTimer !== null) return;
    this.killTimer = setTimeout(() => {
      // 已退出（含 finish 后 close）：不能向可能被系统复用的 pid 发 SIGKILL。
      if (this.exited) return;
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, KILL_GRACE_MS);
    // 不把这个宽限定时器吊住测试/宿主事件循环。
    (this.killTimer as unknown as { unref?: () => void }).unref?.();
  }

  /** 只清超时定时器（finish 时用：SIGKILL 宽限定时器由 close / exit 清）。 */
  private clearTimeoutTimer(): void {
    if (this.timeoutTimer !== null) clearTimeout(this.timeoutTimer);
    this.timeoutTimer = null;
  }

  /** 清掉所有与子进程生命周期相关的定时器（超时 / SIGKILL 宽限 / close 宽限）。 */
  private clearTimers(): void {
    this.clearTimeoutTimer();
    if (this.killTimer !== null) clearTimeout(this.killTimer);
    this.killTimer = null;
    if (this.closeGraceTimer !== null) clearTimeout(this.closeGraceTimer);
    this.closeGraceTimer = null;
  }
}

/** `exit` 后等待 `close` 的宽限期：孙进程继承 stdio 时 `close` 可能永远不来（T215/T239）。 */
export const EXIT_CLOSE_GRACE_MS = 1_000;

/** 没有 stderr/错误文本时的兜底原因。 */
function defaultFailure(status: Exclude<SubagentResult["status"], "ok">, timeoutMs: number): string {
  if (status === "timeout") return `subagent timed out after ${Math.round(timeoutMs / 1000)}s`;
  if (status === "cancelled") return "subagent cancelled";
  return "pi exited before finishing";
}

/** 取助手消息里的纯文本。 */
function textOfMessage(message: { content?: unknown }): string {
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block) => {
      if (typeof block !== "object" || block === null) return [];
      const record = block as Record<string, unknown>;
      return record.type === "text" && typeof record.text === "string" ? [record.text] : [];
    })
    .join("\n");
}

/** 截断到上限并标注（避免把整段 stdout 塞进 DOM）。 */
function clip(text: string, limit = MAX_OUTPUT_CHARS): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: `${text.slice(0, limit)}\n…（已截断 ${text.length - limit} 字符）`, truncated: true };
}
