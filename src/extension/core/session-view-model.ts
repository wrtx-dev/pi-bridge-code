/**
 * 会话视图模型：extension host 里的唯一状态源。
 *
 * - webview 只是渲染副本，隐藏/重建都不丢状态（铁律 14）
 * - 组件不得自己发 RPC；所有数据经这里进入 `ChatState`（status-surfaces.md §3）
 * - 每次变更给出消息补丁，由视图层按帧合并后 postMessage
 */
import type {
  ChatState,
  DialogRequest,
  Locale,
  MessageNode,
  ModelInfo,
  SlashCommandInfo,
  Notice,
  ProcessInfo,
  RunPhase,
  RunState,
  SessionStats,
  ThinkingLevel,
  TranscriptOp,
  WidgetState,
} from "../../shared/protocol";
import { createInitialChatState } from "../../shared/protocol";
import type { PiEvent } from "../rpc/records";
import { diffMessages } from "./projector";
import {
  createTranscriptState,
  reduceTranscript,
  resetAbortMarker,
  seedTranscript,
  upsertTranscriptNode,
  settleTranscript,
  type TranscriptState,
} from "./transcript";
import type { PiMessage } from "../rpc/records";

export interface VmChange {
  ops: TranscriptOp[];
  stateChanged: boolean;
}

type Listener = (change: VmChange) => void;

/** 运行子阶段的稳定键：用于判断 phase 是否真的变化（引用比较会因重复 end 事件误报，T214）。 */
function phaseKey(phase: RunPhase | null): string {
  return phase === null ? "" : JSON.stringify(phase);
}

/** 内部运行态：`waiting-user` 由对话框队列派生，不单独存。 */
type AgentState = "idle" | "running" | "aborted";

const MAX_NOTICES = 20;
/** info/warn 系统提示自动消失时间（D33）；error 不设过期（必要提示常驻）。 */
const TRANSIENT_NOTICE_TTL_MS = 8_000;
/** 全局单调计数器：每个会话各有独立 VM，但 webview 不重建，id 必须跨 VM 唯一（T225/T257）。 */
let nextNoticeSeq = 0;

export class SessionViewModel {
  private chat: ChatState;
  private transcript: TranscriptState = createTranscriptState();
  private agentState: AgentState = "idle";
  /** 本轮开始时间与子阶段：随 `state` 投影；输入区已只显示两态，字段保留给状态/诊断。 */
  private runStartedAt: number | null = null;
  private phase: RunPhase | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(locale: Locale) {
    this.chat = createInitialChatState(locale);
  }

  /** 当前界面状态（运行态已按对话框队列派生）。 */
  getState(): ChatState {
    const now = Date.now();
    const expired = this.chat.notices.some(
      (notice) => notice.ttlMs !== undefined && now - notice.ts >= notice.ttlMs,
    );
    if (expired) {
      // 过期项从宿主状态中移除，避免后续快照/重建时复活。webview 端的定时器负责即时隐藏。
      this.chat = {
        ...this.chat,
        notices: this.chat.notices.filter(
          (notice) => notice.ttlMs === undefined || now - notice.ts < notice.ttlMs,
        ),
      };
    }
    const waiting = this.chat.dialogs.length > 0;
    const run: RunState = waiting ? "waiting-user" : this.agentState;
    return {
      ...this.chat,
      run,
      runStartedAt: run === "running" ? this.runStartedAt : null,
      phase: waiting ? { kind: "waiting" } : run === "running" ? this.phase : null,
    };
  }

  /** 当前消息树快照，用于重建 webview。 */
  getMessages(): readonly MessageNode[] {
    return this.transcript.messages;
  }

  /** 一次拿全量快照（首帧 / 重建）。 */
  snapshot(): { state: ChatState; messages: readonly MessageNode[] } {
    return { state: this.getState(), messages: this.transcript.messages };
  }

  /** 订阅变更；返回注销函数。 */
  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 应用一条归一化事件。 */
  applyEvent(event: PiEvent): void {
    const before = this.transcript.messages;
    // 非消息树状态（重试条 / 运行子阶段 / 对话等）变化也要置 stateChanged（T214）；
    // 失败例子：message_start 清了 retry 但 changedByEvent 不含它，webview 会一直挂着重试条。
    const chatBefore = this.chat;
    const phaseBefore = phaseKey(this.phase);

    // 重试条什么时候该消失（T42）：重试一旦真的跑起来或本轮结束就立刻清掉，
    // 不能只等 `auto_retry_end`——不同上游发事件的时机并不一致，条子会挂着不走。
    if (
      this.chat.retry !== null &&
      (event.type === "agent_start" ||
        event.type === "agent_settled" ||
        event.type === "auto_retry_end" ||
        event.type === "message_start")
    ) {
      this.chat = { ...this.chat, retry: null };
    }

    if (event.type === "agent_start") {
      this.transcript = resetAbortMarker(this.transcript);
      this.agentState = "running";
      this.runStartedAt = Date.now();
      this.phase = { kind: "thinking" };
    }

    // 运行中的子阶段（T30）：工具、压缩、重试各自更新一次，结束就回到"思考中"。
    if (event.type === "tool_execution_start" && this.agentState === "running") {
      this.phase = { kind: "tool", tool: event.toolName };
    } else if (event.type === "tool_execution_end" && this.agentState === "running") {
      this.phase = { kind: "thinking" };
    } else if (event.type === "compaction_start") {
      this.phase = { kind: "compacting" };
    } else if (event.type === "compaction_end" && this.agentState === "running") {
      this.phase = { kind: "thinking" };
    } else if (event.type === "auto_retry_start") {
      this.phase = { kind: "retrying", attempt: event.attempt, maxAttempts: event.maxAttempts };
      // 重试条的写入也放这里：开始与结束在同一个地方维护，避免"结束事件没来就一直挂"（T42）。
      this.chat = {
        ...this.chat,
        retry: {
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          delayMs: event.delayMs,
          errorMessage: event.errorMessage,
          startedAt: Date.now(),
        },
      };
    } else if (event.type === "auto_retry_end" && this.agentState === "running") {
      this.phase = { kind: "thinking" };
    }

    // 裁剪只在流内用唯一 trimmed 分隔条记录累计条数（T99），不额外写系统提示（D33）。
    this.transcript = reduceTranscript(this.transcript, event);

    switch (event.type) {
      case "agent_settled":
        this.agentState = event.aborted ? "aborted" : "idle";
        this.runStartedAt = null;
        this.phase = null;
        break;
      case "queue_update":
        this.chat = { ...this.chat, queue: { steering: event.steering, followUp: event.followUp } };
        break;
      case "session_info_changed":
        this.chat = { ...this.chat, identity: { ...this.chat.identity, name: event.name } };
        break;
      case "thinking_level_changed":
        this.chat = { ...this.chat, thinking: { ...this.chat.thinking, current: event.level } };
        break;
      default:
        break;
    }

    const ops = diffMessages(before, this.transcript.messages);
    const stateChanged =
      this.changedByEvent(event) || this.chat !== chatBefore || phaseKey(this.phase) !== phaseBefore;
    if (ops.length > 0 || stateChanged) {
      this.emit({ ops, stateChanged });
    }
  }

  /** 事件是否改动了消息树外的状态。 */
  private changedByEvent(event: PiEvent): boolean {
    return (
      event.type === "agent_start" ||
      event.type === "agent_settled" ||
      event.type === "queue_update" ||
      event.type === "session_info_changed" ||
      event.type === "thinking_level_changed" ||
      // 重试条只改 chat.retry、不产生 transcript ops；必须显式 emit。
      event.type === "auto_retry_start" ||
      event.type === "auto_retry_end"
    );
  }

  /** 切换界面语言（`piBridge.language` 变更时立即生效）。 */
  setLocale(locale: Locale): void {
    if (this.chat.locale === locale) return;
    this.chat = { ...this.chat, locale };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 连接状态（starting/ready/crashed/missing）。 */
  setConnection(connection: ChatState["connection"]): void {
    if (this.chat.connection === connection) return;
    this.chat = { ...this.chat, connection };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 引导页数据；null 表示不需要引导。 */
  setGuide(guide: ChatState["guide"]): void {
    this.chat = { ...this.chat, guide };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 会话身份（会话切换 / fork 后重新握手时整份替换）。 */
  setIdentity(identity: ChatState["identity"]): void {
    this.chat = { ...this.chat, identity };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 消息 / 待处理计数（来自 get_state）。 */
  setCounts(counts: ChatState["counts"]): void {
    this.chat = { ...this.chat, counts };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 给工具卡片标审批结果（applied / rejected / auto）。 */
  markToolApproval(toolCallId: string, approval: "applied" | "approved" | "rejected" | "auto"): void {
    const id = `tool-${toolCallId}`;
    const index = this.transcript.indexes.get(id);
    if (index === undefined) return;
    const node = this.transcript.messages[index];
    if (!node || node.kind !== "tool") return;

    const before = this.transcript.messages;
    const messages = [...before];
    messages[index] = { ...node, approval };
    this.transcript = { ...this.transcript, messages };
    this.emit({ ops: diffMessages(before, messages), stateChanged: false });
  }

  /** 空态最近会话列表。 */
  setRecentSessions(sessions: ChatState["recentSessions"]): void {
    this.chat = { ...this.chat, recentSessions: sessions };
    this.emit({ ops: [], stateChanged: true });
  }

  /** L1 自动压缩 / 自动重试状态。 */
  setAutomation(automation: ChatState["automation"]): void {
    this.chat = { ...this.chat, automation };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 队列模式（L1）。 */
  setModes(modes: ChatState["modes"]): void {
    this.chat = { ...this.chat, modes };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 自动重试状态。 */
  setRetry(retry: ChatState["retry"]): void {
    this.chat = { ...this.chat, retry };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 远程工作区名；本地传 null（status-surfaces #27）。 */
  setRemoteName(remoteName: string | null): void {
    if (this.chat.remoteName === remoteName) return;
    this.chat = { ...this.chat, remoteName };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 工作区信任状态（未信任时展示黄条）。 */
  setTrusted(trusted: boolean): void {
    if (this.chat.trusted === trusted) return;
    this.chat = { ...this.chat, trusted };
    this.emit({ ops: [], stateChanged: true });
  }

  /** git 撤销能力（是否仓库 + 待撤销文件数）。 */
  setGit(git: ChatState["git"]): void {
    this.chat = { ...this.chat, git };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 模型信息。 */
  setModel(model: ModelInfo | null): void {
    this.chat = { ...this.chat, model };
    this.emit({ ops: [], stateChanged: true });
  }

  /** thinking 等级与可用集合。 */
  setThinking(current: ThinkingLevel | null, available: ThinkingLevel[]): void {
    this.chat = { ...this.chat, thinking: { current, available } };
    this.emit({ ops: [], stateChanged: true });
  }

  /** token / 费用 / 上下文占用。 */
  setStats(stats: SessionStats | null): void {
    this.chat = { ...this.chat, stats };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 可用模型列表（右下拉数据源）。 */
  setModels(models: ModelInfo[]): void {
    this.chat = { ...this.chat, models };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 当前目标（`/pi-goal`）；null 清空横幅。 */
  setGoal(goal: ChatState["goal"]): void {
    this.chat = { ...this.chat, goal };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 可用斜杠命令（本地内置 + `get_commands`）。 */
  setCommands(commands: SlashCommandInfo[]): void {
    this.chat = { ...this.chat, commands };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 能力探测结果（缺失即禁用控件，不弹错误）。 */
  setCapabilities(capabilities: ChatState["capabilities"]): void {
    this.chat = { ...this.chat, capabilities };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 客户端设置（C 层，立即生效）。 */
  setSettings(settings: ChatState["settings"]): void {
    this.chat = { ...this.chat, settings };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 进程信息（pid / 重启次数 / 可执行文件）。 */
  setProcess(process: ProcessInfo): void {
    this.chat = { ...this.chat, process };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 扩展对话框队列（队首渲染，其余计数）。 */
  setDialogs(dialogs: DialogRequest[]): void {
    this.chat = { ...this.chat, dialogs };
    this.emit({ ops: [], stateChanged: true });
  }

  /** `setStatus`：按 key 覆盖，`text` 为空即清除该 key。 */
  setChip(key: string, text: string | null): void {
    const others = this.chat.chips.filter((chip) => chip.key !== key);
    const chips = text === null ? others : [...others, { key, text }];
    this.chat = { ...this.chat, chips };
    this.emit({ ops: [], stateChanged: true });
  }

  /** `setWidget`：按 key 覆盖；`lines` 为空即清除。 */
  setWidget(key: string, lines: string[] | null, placement: WidgetState["placement"] = "aboveEditor"): void {
    const others = this.chat.widgets.filter((widget) => widget.key !== key);
    const widgets = lines === null || lines.length === 0 ? others : [...others, { key, placement, lines }];
    this.chat = { ...this.chat, widgets };
    this.emit({ ops: [], stateChanged: true });
  }

  /**
   * 追加一条系统提示（渲染在消息流内的系统提示行，保留最近 20 条）。
   *
   * 不弹浮层 toast（D33）；需要跨窗口可见的重要事件走宿主 `report`/`notify`
   * （VS Code 原生通知 + OutputChannel，见 `docs/ui-and-state.md §6.3`）。
   */
  addNotice(level: Notice["level"], text: string): void {
    const now = Date.now();
    const lastMessage = this.transcript.messages.at(-1);
    const notice: Notice = {
      id: `notice-${++nextNoticeSeq}`,
      level,
      text,
      ts: now,
      ...(level === "error" ? {} : { ttlMs: TRANSIENT_NOTICE_TTL_MS }),
      ...(lastMessage ? { afterId: lastMessage.id } : {}),
    };
    const live = this.chat.notices.filter(
      (item) => item.ttlMs === undefined || now - item.ts < item.ttlMs,
    );
    const notices = [...live, notice].slice(-MAX_NOTICES);
    this.chat = { ...this.chat, notices };
    this.emit({ ops: [], stateChanged: true });
  }

  /** 一次性反馈也进消息流系统提示（保留方法名以兼容现有调用点，D33）。 */
  flash(level: Notice["level"], text: string): void {
    this.addNotice(level, text);
  }

  /**
   * 插入/更新一个本地节点（子代理卡片）。
   *
   * 这类节点不属于 pi 的事件流，但和工具卡片同构：用同一棵消息树，
   * 切换会话/重建 webview 时随快照一起恢复。
   */
  upsertLocalNode(node: MessageNode): void {
    const before = this.transcript.messages;
    this.transcript = upsertTranscriptNode(this.transcript, node);
    this.emit({ ops: diffMessages(before, this.transcript.messages), stateChanged: false });
  }

  /**
   * 用历史消息整份替换消息树（恢复 / 切换 / 进程重启后重放；webview 重建走宿主快照，不经过这里）。
   *
   * 只换消息树，不碰运行态（T144）：接管正在跑的会话时，`get_state.isStreaming`
   * 已经在握手/切换时写进了 agentState，这里假设 idle 会把 working 行/停止按钮与真实状态弄反。
   */
  seedMessages(messages: readonly PiMessage[]): void {
    this.transcript = seedTranscript(messages);
    this.emit({ ops: [{ kind: "reset", nodes: [...this.transcript.messages] }], stateChanged: true });
  }

  /** 崩溃/进程退出时收尾 transcript 自有的 running 工具卡（本地 bash/pi-agent 卡不动）。 */
  settleTools(): void {
    const before = this.transcript;
    const next = settleTranscript(before);
    if (next === before) return;
    this.transcript = next;
    this.emit({ ops: diffMessages(before.messages, next.messages), stateChanged: true });
  }

  /**
   * 根据 `get_state.isStreaming` 修正运行态（握手后可能接管一个正在跑的会话）。
   *
   * 进程崩溃时也走这里把运行态收回 idle——否则 working 行会一直转、发送按钮停在"停止"（T31）。
   */
  setStreaming(streaming: boolean): void {
    const next = streaming ? "running" : "idle";
    if (next === "running") {
      // 接管一个已经在跑的会话时没有起点，从现在开始记录诊断起点。
      this.runStartedAt ??= Date.now();
      this.phase ??= { kind: "thinking" };
    } else {
      this.clearRunClock();
    }
    if (this.agentState === next) return;
    this.agentState = next;
    this.emit({ ops: [], stateChanged: true });
  }

  /** 清空消息树并把运行态收回 idle（重置/显式清空；`src/` 内目前只由测试驱动）。 */
  resetTranscript(): void {
    const before = this.transcript.messages;
    this.transcript = createTranscriptState();
    this.agentState = "idle";
    this.clearRunClock();
    this.emit({ ops: diffMessages(before, []), stateChanged: true });
  }

  /** 清掉计时与阶段（空闲 / 崩溃 / 重置时都要做，避免残留诊断状态）。 */
  private clearRunClock(): void {
    this.runStartedAt = null;
    this.phase = null;
  }

  private emit(change: VmChange): void {
    for (const listener of this.listeners) listener(change);
  }
}
