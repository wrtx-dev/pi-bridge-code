/**
 * RPC 客户端：命令/响应关联、超时、事件分发、扩展 UI 编解码。
 *
 * 上层只看到两样东西：有类型的方法 + 事件回调（docs/rpc-adapter.md §1）。
 * 这里不解析 stderr，也不碰子进程——传输由 `RpcChannel` 提供，
 * 单测用内存 channel 替换（docs/rpc-adapter.md §10）。
 */
import type { DialogResponse, ThinkingLevel } from "../../shared/protocol";
import { systemClock, type ClockPort } from "../ports/clock";
import { CommandRejected, TimeoutError, TransportError } from "./errors";
import { createRecordDecoder, encodeRecord, ProtocolError, type RecordDecoder } from "./framing";
import {
  asObject,
  isExtensionUiRequest,
  isResponseRecord,
  toPiEvent,
  toThinkingLevel,
  type ExtensionUiRequestRecord,
  type PiEvent,
  type PiMessage,
  type RpcResponseRecord,
} from "./records";

/** 传输层端口：一行一条记录，写失败/管道关闭都要能观测到。 */
export interface RpcChannel {
  /** 写一整条记录（含换行）；实现负责背压与换行。 */
  write(line: string): Promise<void>;
  /** 注册数据监听，返回注销函数。 */
  onData(listener: (chunk: Uint8Array | string) => void): () => void;
  /** 注册通道关闭监听，返回注销函数。 */
  onClose(listener: (reason: string) => void): () => void;
}

/** `get_state` 的 data（pi 1.7.0，字段可能缺失）。 */
export interface GetStateData {
  model?: unknown;
  thinkingLevel?: unknown;
  isStreaming?: unknown;
  isCompacting?: unknown;
  steeringMode?: unknown;
  followUpMode?: unknown;
  sessionFile?: unknown;
  sessionId?: unknown;
  sessionName?: unknown;
  autoCompactionEnabled?: unknown;
  messageCount?: unknown;
  pendingMessageCount?: unknown;
}

/** `get_session_stats` 的 data。 */
export interface SessionStatsData {
  tokens?: unknown;
  cost?: unknown;
  contextUsage?: unknown;
  toolCalls?: unknown;
  toolResults?: unknown;
}

/** 模型对象（只声明我们映射的字段）。 */
export interface PiModelRecord {
  id?: unknown;
  name?: unknown;
  provider?: unknown;
  contextWindow?: unknown;
  maxTokens?: unknown;
  reasoning?: unknown;
  input?: unknown;
  cost?: unknown;
}

/** `get_commands` 的命令条目。 */
export interface PiCommandRecord {
  name?: unknown;
  description?: unknown;
  source?: unknown;
}

/** `prompt` / `steer` / `follow_up` 的 data。 */
export interface PromptData {
  disposition?: unknown;
}

/** `prompt.images` 的载荷（pi 的 ImageContent）。 */
export interface ImagePayload {
  type: "image";
  data: string;
  mimeType: string;
}

/** `cycle_model` 的 data；只有一个模型时 pi 返回 null。 */
export interface CycleModelData {
  model?: unknown;
  thinkingLevel?: unknown;
  isScoped?: unknown;
}

/** `bash` 的 data（pi 1.7.0）。 */
export interface BashResultData {
  output?: unknown;
  exitCode?: unknown;
  cancelled?: unknown;
  truncated?: unknown;
  fullOutputPath?: unknown;
}

/** `get_fork_messages` 的条目（pi 1.7.0）。 */
export interface ForkMessage {
  entryId: string;
  text: string;
}

/** `compact` 的 data。 */
export interface CompactData {
  tokensBefore?: unknown;
  estimatedTokensAfter?: unknown;
  summary?: unknown;
}

/** 命令超时表（docs/rpc-adapter.md §8）：读 10s，写 30s，abort 60s，prompt 不设超时。 */
const READ_COMMANDS = new Set([
  "get_state",
  "get_messages",
  "get_session_stats",
  "get_last_assistant_text",
  "get_commands",
  "get_available_models",
  "get_available_thinking_levels",
  "get_fork_messages",
  "get_entries",
  "get_tree",
]);

const COMMAND_TIMEOUTS: Record<string, number | null> = {
  prompt: null,
  steer: null,
  follow_up: null,
  abort: 60_000,
  // shell 可能跑得比普通写命令久；给 2 分钟，仍不是无限等待。
  bash: 120_000,
};

const DEFAULT_READ_TIMEOUT = 10_000;
const DEFAULT_WRITE_TIMEOUT = 30_000;

/** 单个命令的超时毫秒数；null 表示不设超时（由事件流判断结束）。 */
function timeoutFor(command: string): number | null {
  const explicit = COMMAND_TIMEOUTS[command];
  if (explicit !== undefined) return explicit;
  return READ_COMMANDS.has(command) ? DEFAULT_READ_TIMEOUT : DEFAULT_WRITE_TIMEOUT;
}

interface PendingRequest {
  command: string;
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: unknown | null;
}

export interface RpcClientOptions {
  clock?: ClockPort;
  /** 内部错误（孤儿响应、parse 失败）的回调；不影响命令 Promise。 */
  onInternalError?: (error: Error) => void;
}

export class RpcClient {
  private readonly channel: RpcChannel;
  private readonly clock: ClockPort;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly internalError: (error: Error) => void;
  private readonly eventListeners = new Set<(event: PiEvent) => void>();
  private readonly uiListeners = new Set<(request: ExtensionUiRequestRecord) => void>();
  private readonly closeListeners = new Set<(reason: string) => void>();
  private readonly disposers: Array<() => void> = [];
  private readonly decoder: RecordDecoder;
  private nextRequestId = 1;
  private closed = false;
  /** dispose 是否已执行过清理：与 closed（通道关闭）分开，保证清理只跑一次（T227）。 */
  private disposed = false;

  constructor(channel: RpcChannel, options: RpcClientOptions = {}) {
    this.channel = channel;
    this.clock = options.clock ?? systemClock;
    this.internalError = options.onInternalError ?? (() => undefined);

    // 先建解码器再订阅数据：构造完成前到达的字节不会丢（铁律 2：持续读取）。
    this.decoder = createRecordDecoder(
      (record) => this.handleRecord(record),
      {
        onError: (error, line) => {
          this.internalError(error);
          if (line) this.internalError(new ProtocolError(`原始记录: ${line.slice(0, 2000)}`));
        },
      },
    );

    this.disposers.push(
      this.channel.onData((chunk) => {
        // 消费者异常不能击穿到 stdout 的 data 回调（进程边界兜底）。
        try {
          this.decoder.push(chunk);
        } catch (error) {
          this.internalError(
            error instanceof ProtocolError
              ? error
              : new ProtocolError(`事件处理失败: ${error instanceof Error ? error.message : String(error)}`),
          );
        }
      }),
    );
    this.disposers.push(
      this.channel.onClose((reason) => {
        this.failAll(new TransportError(reason));
        this.closed = true;
        for (const listener of this.closeListeners) {
          try {
            listener(reason);
          } catch (error) {
            this.internalError(
              new ProtocolError(`关闭监听器异常: ${error instanceof Error ? error.message : String(error)}`),
            );
          }
        }
      }),
    );
  }

  /** 订阅会话事件；返回注销函数。 */
  onEvent(listener: (event: PiEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** 订阅扩展 UI 请求（阻塞与非阻塞都由上层决定怎么处理）。 */
  onUiRequest(listener: (request: ExtensionUiRequestRecord) => void): () => void {
    this.uiListeners.add(listener);
    return () => this.uiListeners.delete(listener);
  }

  /** 订阅传输关闭（进程退出 / 管道断开）。 */
  onClose(listener: (reason: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  /**
   * 发一条命令并等响应数据；`null` 表示 pi 没给 data。
   *
   * `options.id` 允许调用方指定 id（`bash` 需要用它关联 `bash_execution_update`）。
   */
  async request<T>(
    command: string,
    params: Record<string, unknown> = {},
    options: { id?: string } = {},
  ): Promise<T> {
    if (this.closed) throw new TransportError("RPC 通道已关闭");

    const id = options.id ?? `req-${this.nextRequestId++}`;
    const timeoutMs = timeoutFor(command);

    const promise = new Promise<unknown>((resolve, reject) => {
      const pending: PendingRequest = { command, resolve, reject, timer: null };
      if (timeoutMs !== null) {
        pending.timer = this.clock.setTimeout(() => {
          this.pending.delete(id);
          reject(new TimeoutError(command, timeoutMs));
        }, timeoutMs);
      }
      this.pending.set(id, pending);
    });
    // 写入可能背压很久；期间超时、进程关闭/崩溃或 dispose 都会 reject 这个 promise。
    // 先挂一个空 catch 声明“有处理者”，避开 Node 的 unhandledRejection（T141）；
    // 真正的错误仍由下面竞速/await 抛给调用方。
    void promise.catch(() => undefined);

    let writeResult: Promise<void>;
    try {
      writeResult = this.channel.write(encodeRecord({ ...params, id, type: command }));
    } catch (error) {
      writeResult = Promise.reject(error);
    }
    const writePromise = writeResult.catch((error: unknown) => {
      const failure = new TransportError(
        `写入失败: ${error instanceof Error ? error.message : String(error)}`,
      );
      const pending = this.pending.get(id);
      if (pending && pending.timer !== null && pending.timer !== undefined) {
        this.clock.clearTimeout(pending.timer);
      }
      if (pending) {
        this.pending.delete(id);
        // 同步拒绝内部 promise，避免它悬空（挂空 catch 已经保证不成为未处理拒绝）。
        pending.reject(failure);
      }
      throw failure;
    });
    void writePromise.catch(() => undefined);
    // 与写入并行等：超时/关闭/响应任一先到就立即返回，不因背压永不 drain 而挂住（T141）。
    await Promise.race([writePromise, promise]);
    return (await promise) as T;
  }

  /** 回应阻塞式扩展交互；`id` 原样回传（铁律 9）。 */
  respondUi(id: string, response: DialogResponse): void {
    if (this.closed) return;
    void this.channel
      .write(encodeRecord({ ...response, id, type: "extension_ui_response" }))
      .catch((error: unknown) => this.internalError(new TransportError(`回包失败: ${String(error)}`)));
  }

  /** 尚未收到响应的命令数（测试与诊断用）。 */
  get pendingCount(): number {
    return this.pending.size;
  }

  /** 关闭客户端：拒绝所有挂起命令并停止分发。可重入。 */
  dispose(reason = "client disposed"): void {
    // 通道先关闭时 `closed` 已置 true；清理（disposers/decoder）仍需执行一次（T227）。
    if (this.disposed) return;
    this.disposed = true;
    this.closed = true;
    this.failAll(new TransportError(reason));
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.decoder.reset();
  }

  // ---- 有类型的方法：业务层不接触裸 send()（docs/engineering.md §2）----

  getState(): Promise<GetStateData> {
    return this.request<GetStateData>("get_state");
  }

  getMessages(): Promise<PiMessage[]> {
    return this.request<{ messages?: unknown }>("get_messages").then((data) => {
      // 形状不对时抛错，不要退化成空数组：调用方（历史重放）会把空数组当成“这条分支真的没消息”，
      // 从而清空消息树；系统提示词面板也会把“拿不到”误报成“还没有 system 消息”。
      if (!Array.isArray(data?.messages)) {
        throw new ProtocolError("get_messages returned no messages array");
      }
      return data.messages as PiMessage[];
    });
  }

  getSessionStats(): Promise<SessionStatsData> {
    return this.request<SessionStatsData>("get_session_stats");
  }

  getAvailableModels(): Promise<PiModelRecord[]> {
    return this.request<{ models?: unknown }>("get_available_models").then((data) =>
      Array.isArray(data.models) ? (data.models as PiModelRecord[]) : [],
    );
  }

  getAvailableThinkingLevels(): Promise<ThinkingLevel[]> {
    return this.request<{ levels?: unknown }>("get_available_thinking_levels").then((data) => {
      const levels = Array.isArray(data.levels) ? data.levels : [];
      return levels.map((level) => toThinkingLevel(level)).filter((level): level is ThinkingLevel => level !== null);
    });
  }

  getCommands(): Promise<PiCommandRecord[]> {
    return this.request<{ commands?: unknown }>("get_commands").then((data) =>
      Array.isArray(data.commands) ? (data.commands as PiCommandRecord[]) : [],
    );
  }

  prompt(message: string, images: readonly ImagePayload[] = []): Promise<PromptData> {
    return this.request<PromptData>("prompt", images.length > 0 ? { message, images } : { message });
  }

  steer(message: string, images: readonly ImagePayload[] = []): Promise<PromptData> {
    return this.request<PromptData>("steer", images.length > 0 ? { message, images } : { message });
  }

  followUp(message: string, images: readonly ImagePayload[] = []): Promise<PromptData> {
    return this.request<PromptData>("follow_up", images.length > 0 ? { message, images } : { message });
  }

  setModel(provider: string, modelId: string): Promise<unknown> {
    return this.request("set_model", { provider, modelId });
  }

  setThinkingLevel(level: ThinkingLevel): Promise<void> {
    return this.request("set_thinking_level", { level }).then(() => undefined);
  }

  cycleModel(): Promise<CycleModelData | null> {
    return this.request<CycleModelData | null>("cycle_model");
  }

  cycleThinking(): Promise<{ level?: unknown } | null> {
    return this.request<{ level?: unknown } | null>("cycle_thinking_level");
  }

  /** 直接跑 shell；`id` 用于把 `bash_execution_update` 关联到同一张卡片。 */
  bash(
    command: string,
    options: { id?: string; excludeFromContext?: boolean } = {},
  ): Promise<BashResultData> {
    return this.request<BashResultData>(
      "bash",
      {
        command,
        ...(options.excludeFromContext ? { excludeFromContext: true } : {}),
      },
      options.id ? { id: options.id } : {},
    );
  }

  /** 可 fork 的用户消息（`get_fork_messages`）。 */
  async getForkMessages(): Promise<ForkMessage[]> {
    const data = await this.request<{ messages?: unknown }>("get_fork_messages");
    if (!Array.isArray(data.messages)) return [];
    return data.messages
      .map((raw) => {
        const item = asObject(raw);
        const entryId = item ? (typeof item.entryId === "string" ? item.entryId : "") : "";
        const text = item ? (typeof item.text === "string" ? item.text : "") : "";
        return entryId ? { entryId, text } : null;
      })
      .filter((item): item is ForkMessage => item !== null);
  }

  /** 最后一条助手文本（`/copy`）。 */
  getLastAssistantText(): Promise<string> {
    return this.request<{ text?: unknown }>("get_last_assistant_text").then((data) =>
      typeof data.text === "string" ? data.text : "",
    );
  }

  /** 切换到某个会话文件（进程内换 runtime）。 */
  async switchSession(sessionPath: string): Promise<{ cancelled: boolean }> {
    const data = await this.request<{ cancelled?: unknown }>("switch_session", { sessionPath });
    return { cancelled: data?.cancelled === true };
  }

  /** 完整会话树（`get_tree`）；用于历史面板的可视 fork 树。 */
  async getTree(): Promise<{ tree: unknown; leafId: string | null }> {
    const data = await this.request<{ tree?: unknown; leafId?: unknown }>("get_tree");
    return {
      tree: data?.tree ?? [],
      leafId: typeof data?.leafId === "string" ? data.leafId : null,
    };
  }

  /** 从某条用户消息分叉（进程内切换会话）。 */
  async fork(entryId: string): Promise<{ cancelled: boolean; text: string }> {
    const data = await this.request<{ cancelled?: unknown; text?: unknown }>("fork", { entryId });
    return { cancelled: data?.cancelled === true, text: typeof data?.text === "string" ? data.text : "" };
  }

  /** 克隆当前分支。 */
  async clone(): Promise<{ cancelled: boolean }> {
    const data = await this.request<{ cancelled?: unknown }>("clone");
    return { cancelled: data?.cancelled === true };
  }

  /** 重命名会话。 */
  async setSessionName(name: string): Promise<void> {
    await this.request("set_session_name", { name });
  }

  /** 导出会话 HTML；返回文件路径（pi 可能不给 path）。 */
  async exportHtml(outputPath?: string): Promise<string | null> {
    const data = await this.request<{ path?: unknown }>(
      "export_html",
      outputPath ? { outputPath } : {},
    );
    return typeof data?.path === "string" ? data.path : null;
  }

  /** 自动压缩开关（L1）。 */
  setAutoCompaction(enabled: boolean): Promise<void> {
    return this.request("set_auto_compaction", { enabled }).then(() => undefined);
  }

  /** 自动重试开关（L1）。 */
  setAutoRetry(enabled: boolean): Promise<void> {
    return this.request("set_auto_retry", { enabled }).then(() => undefined);
  }

  /** 设置 steering 队列模式（L1）。 */
  setSteeringMode(mode: "all" | "one-at-a-time"): Promise<void> {
    return this.request("set_steering_mode", { mode }).then(() => undefined);
  }

  /** 设置 follow-up 队列模式（L1）。 */
  setFollowUpMode(mode: "all" | "one-at-a-time"): Promise<void> {
    return this.request("set_follow_up_mode", { mode }).then(() => undefined);
  }

  /** 停止自动重试（`abort_retry`）。 */
  abortRetry(): Promise<void> {
    return this.request("abort_retry").then(() => undefined);
  }

  /** 中止正在运行的 shell 命令。 */
  abortBash(): Promise<void> {
    return this.request("abort_bash").then(() => undefined);
  }

  compact(customInstructions?: string): Promise<CompactData> {
    return this.request<CompactData>(
      "compact",
      customInstructions && customInstructions.trim() ? { customInstructions } : {},
    );
  }

  abort(): Promise<void> {
    return this.request("abort").then(() => undefined);
  }

  clearQueue(): Promise<{ steering: string[]; followUp: string[] }> {
    return this.request<{ steering?: unknown; followUp?: unknown }>("clear_queue").then((data) => ({
      steering: Array.isArray(data.steering) ? (data.steering as string[]) : [],
      followUp: Array.isArray(data.followUp) ? (data.followUp as string[]) : [],
    }));
  }

  // ---- 记录分发 ----

  /** 按 `type` 分流：响应按 id 关联，扩展 UI 单独回调，其余作为会话事件。 */
  private handleRecord(record: unknown): void {
    if (isResponseRecord(record)) {
      this.handleResponse(record);
      return;
    }
    if (isExtensionUiRequest(record)) {
      for (const listener of this.uiListeners) this.safeInvoke(listener, record);
      return;
    }
    const obj = asObject(record);
    if (!obj) {
      this.internalError(new ProtocolError("收到非对象的协议记录"));
      return;
    }
    const event = toPiEvent(obj);
    for (const listener of this.eventListeners) this.safeInvoke(listener, event);
  }

  /** 单个监听器抛错只记日志，不影响其它监听器与后续记录。 */
  private safeInvoke<T>(listener: (value: T) => void, value: T): void {
    try {
      listener(value);
    } catch (error) {
      this.internalError(
        new ProtocolError(`监听器异常: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
  }

  /** 响应关联：不带 id 的响应只可能是 parse 失败，作为内部错误上报。 */
  private handleResponse(record: RpcResponseRecord): void {
    const id = record.id;
    if (!id) {
      this.internalError(
        record.success
          ? new ProtocolError(`收到无 id 的成功响应: ${record.command}`)
          : new ProtocolError(`协议解析失败: ${record.error ?? record.command}`),
      );
      return;
    }

    const pending = this.pending.get(id);
    if (!pending) {
      this.internalError(new ProtocolError(`收到未知 id 的响应: ${id} (${record.command})`));
      return;
    }
    this.pending.delete(id);
    if (pending.timer !== null) this.clock.clearTimeout(pending.timer);

    if (!record.success) {
      pending.reject(new CommandRejected(record.command, record.error ?? `${record.command} 被拒绝`));
      return;
    }
    pending.resolve(record.data ?? null);
  }

  /** 拒绝所有挂起命令（进程退出 / dispose）。 */
  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      if (pending.timer !== null) this.clock.clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}
