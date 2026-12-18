/**
 * 会话生命周期：spawn → 握手 → 能力探测 → 事件流转 → 崩溃重启。
 *
 * 每个会话一个进程（决策 D1）；切换会话由宿主重建本类实例，绝不复用进程承载不同会话。
 * 这里只依赖 VM 与端口回调，不 import vscode，便于用内存通道做集成测试。
 */
import { t } from "../../shared/i18n";
import { readProcessRss } from "./resources";
import { formatTokens } from "../../shared/format";
import { flattenForkTree } from "./session-tree";
import type {
  DialogRequest,
  DialogResponse,
  Locale,
  Notice,
  PromptMode,
  ProposalSummary,
  ThinkingLevel,
} from "../../shared/protocol";
import { systemClock, type ClockPort } from "../ports/clock";
import { RpcClient } from "../rpc/client";
import { CommandRejected, ProtocolError, TimeoutError } from "../rpc/errors";
import type { ImagePayload } from "../rpc/client";
import type { PiMessage } from "../rpc/records";
import { PiSupervisor } from "../rpc/supervisor";
import { DialogBridge, type DialogBridgePorts } from "./dialog-bridge";
import type { HostCallReply, HostCallRequest } from "../../shared/host-call";
import { mergeCommands, parseSlashIntent } from "./slash";
import { blocksIdleCommand } from "../../shared/host-commands";
import {
  buildEvidenceDigest,
  canResume,
  DEFAULT_MAX_ROUNDS,
  goalContinuePrompt,
  goalJudgePrompt,
  goalKickoffPrompt,
  goalResumePrompt,
  goalSummary,
  GOAL_MARKER,
  judgeDigestBudget,
  MAX_OBJECTIVE,
  parseGoalArgs,
  parseVerdict,
  pauseGoal,
  resumeGoal,
  sanitizeGoalState,
  tickGoal,
  type GoalCommand,
  type GoalState,
  type Verdict,
} from "./goal";
import { toModelInfo, toSessionStats, toStateThinkingLevel } from "./model";
import type { SessionViewModel } from "./session-view-model";

/** 重启退避阶梯（architecture.md §3.3）：3 次后停止自动重启，交给用户。 */
const RESTART_DELAYS_MS = [500, 2000, 5000];

/** `get_session_stats` 的最短间隔（status-surfaces.md §3）。 */
const STATS_MIN_INTERVAL_MS = 2000;

export interface SessionDeps {
  vm: SessionViewModel;
  executable: string;
  cwd: string;
  args: string[];
  /** 当前界面语言（getter：设置变更后无需重建会话）。 */
  getLocale: () => Locale;
  /** 扩展自己的诊断日志。 */
  log: (line: string) => void;
  /**
   * 重要事件上报：VS Code 通知（系统级弹窗）+ OutputChannel。
   * 消息流不再承载这类信息（T52）；普通错误仍用 `vm.addNotice`（toast）。
   */
  report: (level: "info" | "warn" | "error", text: string) => void;
  /** pi 的 stderr（独立通道）。 */
  logPi: (chunk: string) => void;
  /** 宿主通知（VS Code 通知 / toast 分发）。 */
  notify: (level: Notice["level"], text: string) => void;
  /** 把文本回填输入框（中止后归还队列文本 / 宿主写入）。 */
  onComposerText: (text: string) => void;
  /** 取客户端对话框超时（getter：C 层设置改完立即生效）。 */
  getDialogTimeoutMs: () => number;
  /** `notify` 是否额外弹 webview toast（getter，T52）。 */
  getNotifyToast: () => boolean;
  /** 本地 `/new` 交给宿主重建会话（这里不直接 spawn）。 */
  onLocalNewSession: () => void;
  /** `editor` 请求交给宿主打开编辑器面板。 */
  openEditorDialog?: (request: Extract<DialogRequest, { method: "editor" }>) => void;
  /** 注入给 pi 进程的环境变量（guard 配置等）。 */
  extraEnv?: Record<string, string>;
  /**
   * 每次 start/restart 重新组装 argv/env。
   *
   * 宿主在进程创建时冻结参数会导致"改开关/重启 pi 仍用旧参数"；这里由 host 现读配置。
   */
  buildLaunch?: () => Promise<{ args: string[]; extraEnv?: Record<string, string>; executable?: string }>;
  /** 首次 start 复用 createSession 已组装好的参数，避免重复读配置/写 guard 文件。 */
  initialLaunch?: { args: string[]; extraEnv?: Record<string, string>; executable?: string };
  /** 读取 guard 提案摘要（写盘审批卡片用）。 */
  loadProposal?: (toolCallId: string) => Promise<ProposalSummary | null>;
  /** 当前会话是否是活跃会话（后台会话的阻塞交互直接取消）。 */
  isActive?: () => boolean;
  /** 宿主桥：`pi-bridge:host:` 调用（D30）。在入队前分流，不进对话框 FIFO。 */
  hostCall?: (request: HostCallRequest) => Promise<HostCallReply>;
  /** 提案附着后回调（宿主按设置自动打开 diff 面板）。 */
  onProposalAttached?: (id: string) => void;
  /** 自动批复判定（D23）：提案就绪后由宿主决定是否代替用户点 Apply。 */
  autoDecide?: (request: DialogRequest) => boolean;
  /** 工具结束回调：宿主用来标注审批结果与 auto 模式的撤销记录。 */
  onToolExecutionEnd?: (toolCallId: string, toolName: string) => void;
  /** agent_settled 回调（宿主按设置决定是否发完成通知）。 */
  onAgentSettled?: () => void;
  /** 实验性 `/pi-goal` 是否启用（默认关；关时不注册、不拦截、不评审）。 */
  isGoalEnabled?: () => boolean;
  /** `/pi-goal` 的兜底轮数上限，来自 `piBridge.goalMaxRounds`（默认 50）。 */
  getGoalMaxRounds?: () => number;
  /** 评审请求：独立进程（`pi --print --no-tools`）；测试注入桩，返回原始文本。 */
  runReview?: (prompt: string, signal?: AbortSignal) => Promise<string>;
  /** 宿主进程标识：重启后旧目标只暂停，不自动续跑（对齐 opencode 的 boot）。 */
  bootId?: string;
  /** 会话被替换（fork/clone/switch/import）后的宿主清理（账本/面板/子代理）。 */
  onSessionReplaced?: () => void;
  /** 进程内换会话后 sessionFile 变了：宿主据此重排进程池 key。 */
  onSessionFileChanged?: (previousFile: string | null) => void;
  /** 目标达成时回调：宿主按完成通知策略弹系统通知。 */
  onGoalFinished?: (goal: GoalState) => void;
  /** 目标暂停时回调（评审判 blocked/paused、无进展、预算用尽）。 */
  onGoalPaused?: (goal: GoalState) => void;
  /** 目标状态变化回调；`sessionFile` 是目标所属会话文件（持久化 key，切换时可能与当前身份不同，T199）。 */
  onGoalChanged?: (goal: GoalState | null, sessionFile: string | null) => void;
  /** 启动/切会话后读取持久化目标（T190）；返回的目标会以 paused 恢复展示。 */
  loadGoal?: (sessionFile: string | null) => GoalState | null;
  clock?: ClockPort;
}

/** 把任意异常转成可展示的一行文本（不吞掉类型信息）。 */
function errorText(error: unknown): string {
  if (error instanceof CommandRejected) return `${error.command}: ${error.message}`;
  if (error instanceof TimeoutError) return error.message;
  if (error instanceof ProtocolError) return `协议错误: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

export class PiSession {
  private supervisor: PiSupervisor | null = null;
  private client: RpcClient | null = null;
  private dialogs: DialogBridge | null = null;
  private readonly clock: ClockPort;
  private disposed = false;
  /** 主动关停期间忽略通道的 close 事件，避免"重启"触发第二次重启。 */
  private tearingDown = false;
  private restartAttempts = 0;
  private restartTimer: unknown | null = null;
  private statsTimer: unknown | null = null;
  private lastStatsAt = 0;
  private lastCloseReason = "";
  /** 本会话进程生命周期内的崩溃次数（不随成功握手清零）。 */
  private crashCount = 0;
  private bashSeq = 0;
  /** 当前目标（null = 没有目标）；`rounds` 自设置/resume 起算（1 基）。 */
  private goal: GoalState | null = null;
  /** 单飞：避免重启按钮与崩溃定时器同时 start，产生两个 supervisor。 */
  private startInFlight: Promise<boolean> | null = null;
  /** 单飞：并发 teardown（双击重启 / dispose 抢入）只执行一次，避免抹掉新 supervisor。 */
  private teardownInFlight: Promise<void> | null = null;
  /** 最近一次实际启动的可执行文件（RSS 刷新不能写回旧值）。 */
  private launchExecutable: string | null = null;
  /** 本轮是否有工具调用（评审的停顿信号之一）。 */
  private toolCallsThisTurn = 0;
  /** 每次 `agent_start` 递增；用于丢弃跨回合的陈旧评审结果（T198）。 */
  private turnSeq = 0;
  /** 已成功下发的外部输入计数（非目标脚手架）；与 `pendingInputs` 相加得到输入代号（T198）。 */
  private inputSeq = 0;
  /** 在飞的外部输入数：失败不计入代号，避免误废在飞评审（T198）。 */
  private pendingInputs = 0;
  /** 本会话的宿主进程标识（目标在此进程内设置）。 */
  private readonly boot: string;
  /**
   * 目标推进串行化：`agent_settled` 与续跑 prompt 的回包顺序交错，
   * 用 promise 链排队而不是"忙则丢弃"，否则会漏掉一轮结算。
   */
  private goalQueue: Promise<void> = Promise.resolve();
  /** 是否已有待执行的推进：已有待执行时不追加排队任务（减少无操作排队；可观测保障由串行 + `turnSeq` 陈旧丢弃提供，T198）。 */
  private goalAdvancePending = false;
  /** 评审代号：每次中止评审递增；即使目标对象被恢复也不能让旧评审结果生效（T199）。 */
  private reviewEpoch = 0;
  /** 在飞评审的取消句柄（T165）：暂停/切换/dispose 时中止评审子进程。 */
  private goalReviewAbort: AbortController | null = null;
  /** 当前目标所属的会话文件（持久化 key）：切换时 `refreshState` 可能先改 VM 身份，不能现取（T199）。 */
  private goalOwnerFile: string | null = null;
  /** pi 侧命令名（优先级高于宿主命令，D28）。 */
  private readonly remoteCommandNames = new Set<string>();
  /** `get_commands` 是否成功跑过：没跑过时宿主命令不抢 pi 的名字。 */
  private commandsProbed = false;

  constructor(private readonly deps: SessionDeps) {
    this.clock = deps.clock ?? systemClock;
    this.boot = deps.bootId ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  /** 当前 pid（状态栏 / 诊断用）。 */
  get pid(): number | null {
    return this.supervisor?.pid ?? null;
  }

  /** 会话进程是否在运行（握手后 client 存在）。 */
  get isRunning(): boolean {
    return this.client !== null;
  }

  /**
   * 启动（或重启）会话进程。
   *
   * @returns 握手是否成功；失败时 VM 已经是 `crashed` 或 `missing`，由 UI 呈现
   */
  async start(): Promise<boolean> {
    if (this.startInFlight) return this.startInFlight;
    // 正在关停时先等在飞的 teardown 完成，否则会与被关停的旧 supervisor 抢句柄。
    const run = (this.teardownInFlight ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.doStart());
    this.startInFlight = run;
    void run.then(
      () => {
        if (this.startInFlight === run) this.startInFlight = null;
      },
      () => {
        if (this.startInFlight === run) this.startInFlight = null;
      },
    );
    return run;
  }

  private async doStart(): Promise<boolean> {
    if (this.disposed) return false;
    // 已在连接/有旧进程时先完整关停，避免覆盖句柄造成孤儿 pi 进程与 bridge 泄漏。
    if (this.supervisor || this.client) await this.teardownProcess();
    if (this.dialogs) {
      this.dialogs.cancelAll(false);
      this.dialogs.dispose();
      this.dialogs = null;
    }
    if (this.disposed) return false;
    this.tearingDown = false;
    // 每次尝试只参考本次进程的退出原因，避免旧 ENOENT 污染诊断/重试判定。
    this.lastCloseReason = "";
    this.clearRestartTimer();
    this.deps.vm.setConnection("starting");
    this.deps.vm.setGuide(null);

    const initial = this.deps.initialLaunch;
    this.deps.initialLaunch = undefined;
    const launch = initial ?? (this.deps.buildLaunch ? await this.deps.buildLaunch() : { args: this.deps.args, extraEnv: this.deps.extraEnv });
    // buildLaunch 里有 await；期间可能被 dispose，不能再拉起一个没人管理的进程。
    if (this.disposed) return false;
    const executable = launch.executable ?? this.deps.executable;
    this.launchExecutable = executable;
    this.supervisor = new PiSupervisor({
      executable,
      args: launch.args,
      cwd: this.deps.cwd,
      env: { ...process.env, ...launch.extraEnv },
      onStderr: this.deps.logPi,
    });

    let channel;
    try {
      channel = this.supervisor.start();
    } catch (error) {
      const message = errorText(error);
      this.deps.log(`[spawn] 失败: ${message}`);
      const missing = /ENOENT|not found/i.test(message);
      await this.failStart(missing ? "pi-missing" : "handshake-failed", message, missing);
      return false;
    }

    this.deps.vm.setProcess({
      pid: this.supervisor.pid,
      restarts: this.crashCount,
      executable,
      rssBytes: null,
    });

    const client = new RpcClient(channel, {
      clock: this.clock,
      onInternalError: (error) => {
        this.deps.log(`[rpc] ${errorText(error)}`);
        // 解析失步是唯一会写进流里的协议级错误，其余只进日志。
        if (error instanceof ProtocolError) this.deps.report("warn", errorText(error));
      },
    });
    this.client = client;

    client.onEvent((event) => {
      this.deps.vm.applyEvent(event);
      // 目标推进的计量：每轮工具调用数用于"无进展自动暂停"，轮次边界由 agent_start 重置。
      if (event.type === "tool_execution_end") this.toolCallsThisTurn += 1;
      if (event.type === "agent_start") {
        this.toolCallsThisTurn = 0;
        this.turnSeq += 1;
      }
      if (event.type === "agent_settled") {
        // 不强制：运行中最多 2s 一次，强制会突破 0.5 次/秒的预算（performance.md §1.6）。
        void this.refreshStats();
        void this.refreshState();
        void this.refreshRss();
      }
      if (event.type === "compaction_end") {
        // 压缩会改变 contextUsage；此时强制刷新一次，否则头部百分比要等下一轮才更新。
        void this.refreshStats(true);
      }
      if (event.type === "tool_execution_end") {
        this.deps.onToolExecutionEnd?.(event.toolCallId, event.toolName);
      }
      if (event.type === "agent_settled") {
        this.deps.onAgentSettled?.();
        // 先让宿主做完成通知，再推进目标：续跑是紧接着的一轮，不该等用户操作。
        void this.advanceGoal();
      }
      // 重试条的开始/结束都由 SessionViewModel.applyEvent 统一维护（T42）。
      if (event.type === "auto_retry_end") {
        // 清理由 VM 统一处理（agent_start / auto_retry_end / agent_settled / message_start 都会清）。
        if (!event.success && event.finalError) {
          this.deps.report("error", event.finalError);
        }
      }
      if (event.type === "unknown") {
        // 先裁掉超大字符串字段再序列化，避免为一条坏记录把整段 delta 拷一遍（T148）。
        const preview = JSON.stringify(event.raw, (_key, value: unknown) =>
          typeof value === "string" && value.length > 200 ? `${value.slice(0, 200)}…` : value,
        ).slice(0, 500);
        this.deps.log(`[rpc] 未识别事件: ${preview}`);
      }
    });
    client.onUiRequest((request) => this.dialogs?.handleRequest(request));
    client.onClose((reason) => this.handleClose(reason));

    this.dialogs = new DialogBridge(this.deps.vm, this.dialogPorts());
    const fileBefore = this.deps.vm.getState().identity.sessionFile;

    try {
      await this.handshake(client);
    } catch (error) {
      const message = errorText(error);
      this.deps.log(`[handshake] 失败: ${message}`);
      const missing = /ENOENT|not found/i.test(message) || /ENOENT/i.test(this.lastCloseReason);
      await this.failStart(missing ? "pi-missing" : "handshake-failed", message, missing);
      return false;
    }

    if (this.disposed) return false;
    const fileAfter = this.deps.vm.getState().identity.sessionFile;
    if (fileAfter !== fileBefore) this.deps.onSessionFileChanged?.(fileBefore);
    // 握手成功说明进程是健康的，重置退避计数（否则偶发崩溃会累积到上限）。
    this.restartAttempts = 0;
    this.deps.vm.setConnection("ready");
    await this.probeCapabilities(client);
    await this.replayMessages(client);
    this.restorePersistedGoal();
    await this.refreshStats(true);
    this.deps.log(`[session] ready pid=${String(this.supervisor.pid)}`);
    return true;
  }

  /**
   * 发送 prompt；返回是否成功交给 pi（失败时由宿主把文本还给输入框）。
   *
   * @param text 已组装好的 prompt 文本（含选区代码块）
   * @param options `mode` 决定走 `prompt` / `steer` / `follow_up`；`images` 单独传；
   *   `internal` 标记目标脚手架（kickoff/续跑/resume），不计入外部输入代号
   */
  async prompt(
    text: string,
    options: { images?: readonly ImagePayload[]; mode?: PromptMode; internal?: boolean } = {},
  ): Promise<boolean> {
    const message = text.trim();
    const images = options.images ?? [];
    if (!message && images.length === 0) return false;
    const client = this.client;
    if (!client) {
      this.deps.vm.addNotice("error", t(this.deps.getLocale(), "composer.disabled.crashed"));
      return false;
    }
    // 外部输入在**下发前**就登记（否则响应先到时评审会抢在自增前抓代号，T198）；
    // 失败时只减 `pendingInputs`，不留下“失败也算新输入”的空洞。
    const isUserInput = options.internal !== true;
    if (isUserInput) this.pendingInputs += 1;
    try {
      if (options.mode === "steer") await client.steer(message, images);
      else if (options.mode === "followUp") await client.followUp(message, images);
      else await client.prompt(message, images);
      if (isUserInput) {
        this.pendingInputs -= 1;
        this.inputSeq += 1;
      }
      return true;
    } catch (error) {
      if (isUserInput) this.pendingInputs -= 1;
      this.deps.vm.addNotice("error", errorText(error));
      return false;
    }
  }

  /** 执行本地斜杠命令（不发给 pi）；failed 表示宿主应把文本还给输入框。 */
  async runLocalCommand(text: string, mode: PromptMode = "send"): Promise<"not-handled" | "handled" | "failed"> {
    const intent = parseSlashIntent(text);
    if (intent.kind === "passthrough") return "not-handled";

    if (intent.kind === "local") {
      // pi 侧有同名命令时让位（D28）。
      if (this.hasRemoteCommand(intent.action)) return "not-handled";
      if (intent.action === "stop") await this.abort();
      else this.deps.onLocalNewSession();
      return "handled";
    }

    if (intent.kind === "goal") {
      // status/pause/clear 不发送 prompt，运行中反而最需要可用；只有 start/resume 要求空闲。
      const parsed = parseGoalArgs(intent.rest, this.deps.getGoalMaxRounds?.() ?? DEFAULT_MAX_ROUNDS);
      // 只有 start/resume 会发 prompt；invalid（tooLong）要报参数错误，不能被忙碌提示盖掉。
      const control = parsed.kind !== "start" && parsed.kind !== "resume";
      if (!control && mode !== "send" && blocksIdleCommand(this.deps.vm.getState().run)) {
        this.deps.vm.flash("warn", t(this.deps.getLocale(), "agent.waitIdle"));
        return "failed";
      }
      return this.runGoalCommand(intent.rest);
    }

    // `/pi-agent` 由宿主执行（要 spawn 子进程、写本地卡片）；这里退回让宿主接管。
    if (intent.kind === "agent") return "not-handled";

    if (this.hasRemoteCommand("compact")) return "not-handled";
    if (mode !== "send" && blocksIdleCommand(this.deps.vm.getState().run)) {
      this.deps.vm.flash("warn", t(this.deps.getLocale(), "agent.waitIdle"));
      return "failed";
    }
    const client = this.client;
    if (!client) return "failed";
    try {
      const result = await client.compact(intent.instructions);
      const before = typeof result.tokensBefore === "number" ? result.tokensBefore : null;
      const after = typeof result.estimatedTokensAfter === "number" ? result.estimatedTokensAfter : null;
      const locale = this.deps.getLocale();
      // 压缩结果已由流内分隔条永久记录（status-surfaces #14），这里只做一次性提示。
      this.deps.vm.flash(
        "info",
        before !== null && after !== null
          ? t(locale, "notice.compactedTokens", { before: formatTokens(before), after: formatTokens(after) })
          : t(locale, "notice.compacted"),
      );
      await this.refreshStats(true);
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
      return "failed";
    }
    return "handled";
  }

  /**
   * 执行 `/pi-goal`：解析参数 → 维护目标状态 → 必要时立即开跑首轮。
   *
   * 命令本身不发给 pi（shim 的 handler 只给别的客户端兜底）；这里发的永远是
   * 组装好的目标提示词，并带 `[[pi-goal]]` 前缀供界面折叠。
   */
  private async runGoalCommand(rest: string): Promise<"handled" | "failed"> {
    const locale = this.deps.getLocale();
    // 实验性功能默认关闭：命令不发给 pi（pi 侧没有这个命令），只提示怎么开。
    if (!(this.deps.isGoalEnabled?.() ?? false)) {
      this.deps.vm.flash("info", t(locale, "goal.disabled"));
      return "handled";
    }
    const command: GoalCommand = parseGoalArgs(rest, this.deps.getGoalMaxRounds?.() ?? DEFAULT_MAX_ROUNDS);

    if (command.kind === "invalid") {
      this.deps.vm.flash("warn", t(locale, "goal.tooLong", { limit: String(MAX_OBJECTIVE) }));
      return "handled";
    }
    if (command.kind === "status") {
      if (!this.goal) this.deps.vm.flash("info", t(locale, "goal.none"));
      else this.deps.vm.flash("info", goalSummary(this.goal, locale));
      return "handled";
    }
    if (command.kind === "pause") {
      if (!this.goal || this.goal.status !== "active") {
        this.deps.vm.flash("info", t(locale, "goal.none"));
        return "handled";
      }
      this.setGoal(pauseGoal(this.goal, t(locale, "goal.reason.userPaused"), this.clock.now()));
      return "handled";
    }
    if (command.kind === "clear") {
      if (!this.goal) {
        this.deps.vm.flash("info", t(locale, "goal.none"));
        return "handled";
      }
      this.setGoal(null);
      this.deps.vm.flash("info", t(locale, "goal.cleared"));
      return "handled";
    }
    if (command.kind === "resume") {
      if (!this.goal || !canResume(this.goal)) {
        this.deps.vm.flash("info", t(locale, "goal.notPaused"));
        return "handled";
      }
      const previous = this.goal;
      const resumed = resumeGoal(previous, this.boot, this.clock.now());
      this.setGoal(resumed);
      this.toolCallsThisTurn = 0;
      if (await this.prompt(`${GOAL_MARKER}${goalResumePrompt(resumed)}`, { internal: true })) return "handled";
      // 续跑未发出：回滚为 paused（不能停在永远不会有 settle 的 active，T143）；
      // 保留 resume 前的轮数/停顿（不能用 paused 快照直接 pauseGoal，那会原样返回旧 reason）。
      const failed = { ...resumed, rounds: previous.rounds, stalls: previous.stalls };
      this.replaceGoal(resumed, pauseGoal(failed, t(locale, "goal.reason.resumeFailed"), this.clock.now()));
      return "failed";
    }

    // start：新目标覆盖旧目标（opencode 同样直接覆盖）。
    const now = this.clock.now();
    const goal: GoalState = {
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      objective: command.objective,
      status: "active",
      // kickoff 算第 1 轮，与 resume 的 rounds=1 对齐（否则 start 会比 resume 多出一轮预算，T196）。
      rounds: 1,
      maxRounds: command.maxRounds,
      stalls: 0,
      boot: this.boot,
      updatedAt: now,
    };
    this.setGoal(goal);
    this.toolCallsThisTurn = 0;
    if (await this.prompt(`${GOAL_MARKER}${goalKickoffPrompt(goal)}`, { internal: true })) return "handled";
    // 首轮没发出去（进程不在）：保留条件但暂停，用户可 `/pi-goal resume`（CAS：期间用户清空/暂停不能覆盖）。
    this.replaceGoal(goal, pauseGoal(goal, t(locale, "goal.reason.startFailed"), this.clock.now()));
    return "failed";
  }

  /**
   * CAS 写入：`id` / `updatedAt` / `status` 都没变才生效。
   *
   * 对齐 opencode 的 `replace()`：评审在 await 期间，用户可能 pause / clear / 换目标，
   * 旧结果不能把它们覆盖回去。
   */
  private replaceGoal(expected: GoalState, next: GoalState): boolean {
    const current = this.goal;
    // 引用相等即可（setGoal 存的就是同一个对象）：同毫秒 leave/resume 不会碰撞（T143 复审）。
    if (!current || current !== expected) return false;
    this.setGoal(next);
    return true;
  }

  /**
   * 一轮结束后推进目标：评审 → 判定（done/blocked/paused → 停顿 → 预算）→ 续跑。
   *
   * 最后一轮也必评审（done 优先于超限，T196）；串行化：`agent_settled` 与续跑回包
   * 交错时用 promise 链排队，不丢结算。
   */
  private advanceGoal(): void {
    // 已有待执行推进时不再追加排队任务（T198）；任务开头再允许下一轮排队。
    if (this.goalAdvancePending) return;
    this.goalAdvancePending = true;
    this.goalQueue = this.goalQueue
      .then(async () => {
        this.goalAdvancePending = false;
        if (this.disposed) return;
        const goal = this.goal;
        if (!goal || goal.status !== "active" || !this.client) return;
        // 运行中的会话不拿陈旧证据评审：等该轮结束的 settle 再触发（T198）。
        if (blocksIdleCommand(this.deps.vm.getState().run)) return;
        await this.advanceGoalOnce(goal);
      })
      .catch((error: unknown) => {
        this.goalAdvancePending = false;
        this.deps.log(`[goal] 推进失败: ${errorText(error)}`);
      });
  }

  /** 单轮推进（由 promise 链保证串行）。 */
  private async advanceGoalOnce(goal: GoalState): Promise<void> {
    const locale = this.deps.getLocale();

    // 预算不在评审前短路：刚结束的这一轮必须先评审，done 优先于超限（T196）。
    // 预算用尽后的暂停由 tickGoal 在 done/blocked/paused 之后判定。
    const usedTools = this.toolCallsThisTurn > 0;
    const turn = this.turnSeq;
    const input = this.inputSeq + this.pendingInputs;
    const reviewToken = this.reviewEpoch;
    const digest = buildEvidenceDigest(this.deps.vm.getMessages(), judgeDigestBudget(goal));
    const verdict = await this.review(goalJudgePrompt(goal, digest));
    // 评审期间被 dispose：不能再用已销毁的 VM 写状态（T165）。
    if (this.disposed) return;

    // 评审期间被中止（暂停/切换/dispose）：结果作废；即使目标对象随后被恢复为 active 也不能生效（T199）。
    if (this.reviewEpoch !== reviewToken) return;
    // 评审期间开了新回合或已下发新输入：这份评审看的是旧证据，丢弃；它的 settle 已排了新的推进（T198）。
    if (this.turnSeq !== turn || this.inputSeq + this.pendingInputs !== input) return;

    // 评审期间目标可能被暂停/清空/替换：以最新状态为准，旧结果作废（引用相等，T143）。
    const latest = this.goal;
    if (!latest || latest !== goal || latest.status !== "active") return;

    const tick = tickGoal(latest, verdict, usedTools, latest.maxRounds, this.clock.now(), locale);
    if (tick.kind === "complete") {
      if (!this.replaceGoal(latest, tick.goal)) return;
      this.deps.vm.flash("info", t(locale, "goal.complete", { reason: tick.goal.reason ?? "" }));
      this.deps.onGoalFinished?.(tick.goal);
      return;
    }
    if (tick.kind === "pause") {
      if (!this.replaceGoal(latest, tick.goal)) return;
      this.deps.vm.flash("warn", t(locale, "goal.paused", { reason: tick.goal.reason ?? "" }));
      this.deps.onGoalPaused?.(tick.goal);
      return;
    }

    // 评审要几秒，期间用户可能已经开始下一轮：别往运行中的会话硬塞续跑，
    // 也不能先扣掉本轮预算（否则没发续跑却白扣 rounds/stalls，T197）。
    const run = this.deps.vm.getState().run;
    if (blocksIdleCommand(run)) return;
    // aborted 是一轮已结束但被中止（`blocksIdleCommand` 视为空闲）：不自动续跑，
    // 按用户中止暂停目标，避免横幅永远卡在 active（T197）。
    if (run === "aborted") {
      const paused = pauseGoal(latest, t(locale, "goal.reason.userStopped"), this.clock.now());
      if (!this.replaceGoal(latest, paused)) return;
      this.deps.vm.flash("warn", t(locale, "goal.paused", { reason: paused.reason ?? "" }));
      this.deps.onGoalPaused?.(paused);
      return;
    }
    if (!this.replaceGoal(latest, tick.goal)) return;
    const text = `${GOAL_MARKER}${goalContinuePrompt(tick.goal, tick.verdict)}`;
    if (!(await this.prompt(text, { internal: true }))) {
      // CAS：期间用户 pause→resume 换成了新对象时不能把新目标暂停掉（T143）。
      const failed = pauseGoal(tick.goal, t(locale, "goal.reason.continueFailed"), this.clock.now());
      if (this.replaceGoal(tick.goal, failed)) {
        // 自动续跑发送失败属自动暂停：要提示并通知宿主（T202）。
        this.deps.vm.flash("warn", t(locale, "goal.paused", { reason: failed.reason ?? "" }));
        this.deps.onGoalPaused?.(failed);
      }
    }
  }

  /** 调一次评审；解析失败重试一次，仍失败返回 undefined（由 tick 暂停）。可被暂停/切换/dispose 中止。 */
  private async review(prompt: string): Promise<Verdict | undefined> {
    const run = this.deps.runReview;
    if (!run) return undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (this.disposed) return undefined;
      const controller = new AbortController();
      this.goalReviewAbort = controller;
      try {
        const verdict = parseVerdict(await run(prompt, controller.signal));
        if (verdict) return verdict;
      } catch (error) {
        this.deps.log(`[goal] 评审失败: ${errorText(error)}`);
        if (controller.signal.aborted) return undefined;
      } finally {
        if (this.goalReviewAbort === controller) this.goalReviewAbort = null;
      }
    }
    return undefined;
  }

  /** 中止在飞的评审请求（暂停/清除/切换/dispose）；递增代号使迟到的旧结果作废（T199）。 */
  private abortGoalReview(): void {
    this.reviewEpoch += 1;
    this.goalReviewAbort?.abort();
    this.goalReviewAbort = null;
  }

  /** 目标状态的唯一写入口：同步 VM 横幅；非 active 时中止在飞评审（T165）；持久化带上目标所属文件（T199）。 */
  private setGoal(goal: GoalState | null, file?: string | null): void {
    const current = this.deps.vm.getState().identity.sessionFile ?? null;
    // 默认沿用目标已有 owner：切换会话时 VM 身份可能已被并发 refreshState 更新，但目标仍属于旧会话。
    const owner = file !== undefined ? file : (this.goalOwnerFile ?? current);
    this.goal = goal;
    this.goalOwnerFile = goal === null ? null : owner;
    if (goal?.status !== "active") this.abortGoalReview();
    this.deps.vm.setGoal(goal);
    this.deps.onGoalChanged?.(goal, owner);
  }

  /** 将当前目标只从内存和 VM 清掉，不触发 `onGoalChanged`（不污染当前 sessionFile 的持久化）。 */
  private clearGoalSilently(): void {
    if (!this.goal) return;
    this.abortGoalReview();
    this.goal = null;
    this.goalOwnerFile = null;
    this.deps.vm.setGoal(null);
  }

  /** 启动/切会话后恢复上一个窗口留下的目标：只以 paused 展示，不自动续跑（T190）。 */
  private restorePersistedGoal(): void {
    if (this.goal) return;
    // 实验开关关闭时不恢复持久化目标（T207）。
    if (!(this.deps.isGoalEnabled?.() ?? false)) return;
    const file = this.deps.vm.getState().identity.sessionFile ?? null;
    const stored = sanitizeGoalState(this.deps.loadGoal?.(file));
    if (!stored) return;
    this.setGoal(pauseGoal(stored, t(this.deps.getLocale(), "goal.reason.restored"), this.clock.now()), file);
  }

  /** 横幅按钮：暂停 / 继续 / 清除（与 `/pi-goal` 同一套写入）。 */
  controlGoal(action: "stop" | "pause" | "resume"): void {
    if (!this.deps.isGoalEnabled?.() && !this.goal) return;
    const goal = this.goal;
    if (!goal) return;
    const locale = this.deps.getLocale();
    if (action === "stop") {
      this.setGoal(null);
      return;
    }
    if (action === "pause") {
      if (goal.status === "active") {
        this.setGoal(pauseGoal(goal, t(locale, "goal.reason.userPaused"), this.clock.now()));
      }
      return;
    }
    if (!canResume(goal)) return;
    // 运行中点横幅 Resume 不能把续跑硬插进当前轮（T143）；aborted 是一轮已结束，不阻。
    if (blocksIdleCommand(this.deps.vm.getState().run)) {
      this.deps.vm.flash("warn", t(locale, "agent.waitIdle"));
      return;
    }
    const previous = goal;
    const resumed = resumeGoal(previous, this.boot, this.clock.now());
    this.setGoal(resumed);
    this.toolCallsThisTurn = 0;
    void this.prompt(`${GOAL_MARKER}${goalResumePrompt(resumed)}`, { internal: true }).then((sent) => {
      if (sent) return;
      const failed = { ...resumed, rounds: previous.rounds, stalls: previous.stalls };
      this.replaceGoal(resumed, pauseGoal(failed, t(locale, "goal.reason.resumeFailed"), this.clock.now()));
    });
  }

  /** 切换模型（L1，立即生效）；成功后同步头部状态。 */
  async setModel(provider: string, modelId: string): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      const model = await client.setModel(provider, modelId);
      this.deps.vm.setModel(toModelInfo(model));
      await this.refreshState();
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 切换 thinking 等级（L1）。 */
  async setThinking(level: ThinkingLevel): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await client.setThinkingLevel(level);
      this.deps.vm.setThinking(level, this.deps.vm.getState().thinking.available);
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 循环模型（快捷键）；只有一个模型时 pi 返回 null，给出提示。 */
  async cycleModel(): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      const data = await client.cycleModel();
      if (!data) {
        this.deps.vm.flash("info", t(this.deps.getLocale(), "notice.singleModel"));
        return;
      }
      const model = toModelInfo(data.model);
      if (model) this.deps.vm.setModel(model);
      const level = toStateThinkingLevel(data.thinkingLevel);
      if (level) this.deps.vm.setThinking(level, this.deps.vm.getState().thinking.available);
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 循环 thinking 等级（快捷键）。 */
  async cycleThinking(): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      const data = await client.cycleThinking();
      const level = data ? toStateThinkingLevel(data.level) : null;
      if (!level) {
        this.deps.vm.flash("info", t(this.deps.getLocale(), "notice.noThinking"));
        return;
      }
      this.deps.vm.setThinking(level, this.deps.vm.getState().thinking.available);
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /**
   * 中止：先 `clear_queue` 把队列文本还给输入框，再 `abort`（铁律 5 的 UI 侧配套）。
   * 挂起的扩展交互一律取消，避免 pi 在等待用户时被 abort 后仍留半截 UI。
   */
  async abort(): Promise<void> {
    const client = this.client;
    if (!client) return;
    // 用户主动中止 = 目标暂停：不能让它在下一次 settle 后自动接着跑。
    if (this.goal?.status === "active") {
      this.setGoal(pauseGoal(this.goal, t(this.deps.getLocale(), "goal.reason.userStopped"), this.clock.now()));
    }
    this.dialogs?.cancelAll(true);
    try {
      const cleared = await client.clearQueue();
      const text = [...cleared.steering, ...cleared.followUp].join("\n\n");
      if (text) this.deps.onComposerText(text);
    } catch (error) {
      this.deps.log(`[abort] clear_queue 失败: ${errorText(error)}`);
    }
    try {
      await client.abort();
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 回应扩展交互；非阻塞/过期请求由桥内部忽略。 */
  respondDialog(id: string, response: DialogResponse): void {
    this.dialogs?.respond(id, response);
  }

  /** 取消扩展交互（面板关闭 / Esc）。 */
  cancelDialog(id: string): void {
    this.dialogs?.cancel(id);
  }

  /**
   * 直接跑 shell（`!` 前缀）：立刻插一张 bash 卡片，输出按 `bash_execution_update` 流式追加。
   *
   * 注意：pi 会把结果放进下一次 prompt 的上下文（见 rpc-commands.md 的 bash 说明）。
   */
  async runBash(command: string, excludeFromContext = false): Promise<void> {
    const trimmed = command.trim();
    if (!trimmed) return;
    const client = this.client;
    if (!client) {
      this.deps.vm.addNotice("error", t(this.deps.getLocale(), "composer.disabled.crashed"));
      return;
    }

    const id = `bash-${++this.bashSeq}`;
    const startedAt = this.clock.now();
    this.deps.vm.applyEvent({
      type: "tool_execution_start",
      toolCallId: id,
      toolName: "bash",
      args: { command: trimmed },
    });

    try {
      const result = await client.bash(trimmed, { id, excludeFromContext });
      const output = typeof result.output === "string" ? result.output : "";
      const exitCode = typeof result.exitCode === "number" ? result.exitCode : 0;
      const cancelled = result.cancelled === true;
      this.deps.vm.applyEvent({
        type: "tool_execution_end",
        toolCallId: id,
        toolName: "bash",
        text: output,
        isError: cancelled || exitCode !== 0,
        durationMs: this.clock.now() - startedAt,
      });
    } catch (error) {
      this.deps.vm.applyEvent({
        type: "tool_execution_end",
        toolCallId: id,
        toolName: "bash",
        text: errorText(error),
        isError: true,
        durationMs: this.clock.now() - startedAt,
      });
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /**
   * 清空排队消息并把文本还给输入框（不改运行状态）。
   *
   * @returns 被清空的文本条数，供调用方提示
   */
  async clearQueueToComposer(): Promise<number> {
    const client = this.client;
    if (!client) return 0;
    try {
      const cleared = await client.clearQueue();
      const items = [...cleared.steering, ...cleared.followUp];
      if (items.length > 0) this.deps.onComposerText(items.join("\n\n"));
      return items.length;
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
      return 0;
    }
  }

  /** 会话树（历史面板的可视 fork 树）；失败返回空。 */
  async fetchForkTree(): Promise<{ rows: ReturnType<typeof flattenForkTree>["rows"]; leafId: string | null; truncated: boolean }> {
    const client = this.client;
    if (!client) return { rows: [], leafId: null, truncated: false };
    try {
      const { tree, leafId } = await client.getTree();
      return flattenForkTree(tree, leafId);
    } catch (error) {
      this.deps.log(`[get_tree] 失败: ${errorText(error)}`);
      return { rows: [], leafId: null, truncated: false };
    }
  }

  /**
   * 当前上下文的原始消息（含 `role: "system"` 的 system 消息）。
   *
   * 给系统提示词面板（D31）用：pi 的 `get_messages` 已按**当前分支与压缩边界**重建，
   * 所以直接 replay 这些 system 消息就能得到“现在真正生效的提示词”，不需要重写 pi 的
   * 上下文构建逻辑。拿不到时抛错，由调用方降级。
   */
  async fetchRawMessages(): Promise<unknown[]> {
    const client = this.client;
    if (!client) throw new Error("pi is not connected");
    return await client.getMessages();
  }

  /** 可 fork 的用户消息列表（历史面板）。 */
  async fetchForkMessages(): Promise<Array<{ entryId: string; text: string }>> {
    const client = this.client;
    if (!client) return [];
    try {
      return await client.getForkMessages();
    } catch (error) {
      this.deps.log(`[get_fork_messages] 失败: ${errorText(error)}`);
      return [];
    }
  }

  /**
   * 从某条用户消息分叉；pi 在进程内切到新会话，随后重新握手 + 重放消息。
   *
   * @returns 是否完成切换
   */
  async forkFrom(entryId: string): Promise<boolean> {
    const client = this.client;
    if (!client) return false;
    const suspended = this.suspendGoalForSwitch();
    try {
      const result = await client.fork(entryId);
      if (result.cancelled) {
        this.restoreGoalAfterCancelledSwitch(suspended);
        return false;
      }
      await this.refreshAfterSwitch();
      return true;
    } catch (error) {
      this.restoreGoalAfterCancelledSwitch(suspended);
      this.deps.vm.addNotice("error", errorText(error));
      return false;
    }
  }

  /** 克隆当前分支（等价于在当前叶 fork）。 */
  async cloneSession(): Promise<boolean> {
    const client = this.client;
    if (!client) return false;
    const suspended = this.suspendGoalForSwitch();
    try {
      const result = await client.clone();
      if (result.cancelled) {
        this.restoreGoalAfterCancelledSwitch(suspended);
        return false;
      }
      await this.refreshAfterSwitch();
      return true;
    } catch (error) {
      this.restoreGoalAfterCancelledSwitch(suspended);
      this.deps.vm.addNotice("error", errorText(error));
      return false;
    }
  }

  /** 重命名当前会话；成功后头部立即更新。 */
  async renameSession(name: string): Promise<void> {
    const client = this.client;
    const trimmed = name.trim();
    if (!client || !trimmed) return;
    try {
      await client.setSessionName(trimmed);
      this.deps.vm.setIdentity({ ...this.deps.vm.getState().identity, name: trimmed });
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** pi 侧是否已有同名命令（宿主命令让位）。 */
  hasRemoteCommand(name: string): boolean {
    return this.remoteCommandNames.has(name.toLowerCase());
  }

  /** 是否可以把命令交给宿主执行（未握手/没探测过命令时不抢）。 */
  canDispatchHostCommands(): boolean {
    return this.client !== null && this.commandsProbed;
  }

  /** 最后一条助手文本（/copy）。 */
  async readLastAssistantText(): Promise<string> {
    const client = this.client;
    if (!client) return "";
    try {
      return await client.getLastAssistantText();
    } catch (error) {
      this.deps.log(`[get_last_assistant_text] 失败: ${errorText(error)}`);
      return "";
    }
  }

  /** 导出当前会话为 HTML；可指定输出路径。 */
  async exportSession(outputPath?: string): Promise<string | null> {
    const client = this.client;
    if (!client) return null;
    try {
      return await client.exportHtml(outputPath);
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
      return null;
    }
  }

  /**
   * 换会话前暂停活动目标：必须在发起 switch/fork/clone RPC **之前**调用（T199），
   * 否则 await 窗口内返回的在飞评审可能把续跑写进正在切过去的新会话。
   *
   * @returns 暂停前后的目标对象（没有 active 目标则 null），供 RPC 取消/失败时恢复
   */
  private suspendGoalForSwitch(): { active: GoalState; paused: GoalState } | null {
    const active = this.goal?.status === "active" ? this.goal : null;
    if (!active) return null;
    const paused = pauseGoal(active, t(this.deps.getLocale(), "goal.reason.switched"), this.clock.now());
    this.setGoal(paused);
    return { active, paused };
  }

  /**
   * 切换 RPC 被取消/失败：把本次暂停的目标恢复为 active 并重新排队推进（T199）。
   * 只在当前目标仍是本次暂停出的对象时才恢复：期间用户 pause/clear/换目标以用户为准。
   */
  private restoreGoalAfterCancelledSwitch(token: { active: GoalState; paused: GoalState } | null): void {
    if (!token) return;
    if (this.goal !== token.paused) return;
    if (!this.replaceGoal(token.paused, token.active)) return;
    this.advanceGoal();
  }

  /** 切换到某个会话文件（进程内），成功后重新握手/重放。 */
  async switchSession(sessionPath: string): Promise<boolean> {
    const client = this.client;
    if (!client) return false;
    const suspended = this.suspendGoalForSwitch();
    try {
      const result = await client.switchSession(sessionPath);
      if (result.cancelled) {
        this.restoreGoalAfterCancelledSwitch(suspended);
        return false;
      }
      await this.refreshAfterSwitch();
      return true;
    } catch (error) {
      this.restoreGoalAfterCancelledSwitch(suspended);
      this.deps.vm.addNotice("error", errorText(error));
      return false;
    }
  }

  /** 切到后台前暂停活动目标（避免后台会话继续自动推进/评审）。 */
  suspendBackground(): void {
    if (this.goal?.status === "active") {
      this.setGoal(
        pauseGoal(this.goal, t(this.deps.getLocale(), "goal.reason.background"), this.clock.now()),
      );
    }
  }

  /** 手动压缩（历史面板用，与 `/compact` 同一实现）。 */
  async compactSession(instructions: string): Promise<void> {
    await this.runLocalCommand(`/compact${instructions.trim() ? ` ${instructions.trim()}` : ""}`);
  }

  /** fork/clone 之后重新握手并重放消息（pi 已切到新会话文件）。 */
  private async refreshAfterSwitch(): Promise<void> {
    const client = this.client;
    if (!client) return;
    // 换会话前先收掉旧会话的副作用：目标暂停（正常已在 RPC 前 suspend，这里再兑一次底）、
    // 待决对话框取消、工具计数清零。
    this.suspendGoalForSwitch();
    this.dialogs?.cancelAll(false);
    this.toolCallsThisTurn = 0;
    // 旧会话的命令集合不能带到新会话：探测失败时也不能继续按旧集合让位。
    this.remoteCommandNames.clear();
    this.commandsProbed = false;
    this.deps.onSessionReplaced?.();
    const previousFile = this.deps.vm.getState().identity.sessionFile;

    try {
      const state = await client.getState();
      this.applyState(state);
      // 进程内换会话后 sessionFile 变了：宿主据此重排进程池的 key（否则旧路径会命中错误进程）。
      this.deps.onSessionFileChanged?.(previousFile);
      // 旧会话目标已在上方暂停并写回旧 sessionFile；这里静默清掉，否则会串到新会话并污染新 key（T199）。
      this.clearGoalSilently();
      await this.replayMessages(client);
      this.restorePersistedGoal();
      await this.refreshStats(true);
      // 新会话的模型/thinking 能力可能不同，下拉与 /model 不能沿用旧列表。
      await this.probeCapabilities(client);
      // 新会话的 extension/prompt/skill 命令可能不同：重新探测，保持"pi 优先"。
      // 探测失败一次时重试一次，避免一次网络/扩展抖动让宿主命令永久不可用。
      await this.refreshCommands(client);
      if (!this.commandsProbed) await this.refreshCommands(client);
    } catch (error) {
      // 半切换状态（已清命令/已暂停目标）不可用：标记 crashed，由重连/重启重建（T169）。
      this.deps.log(`[switch] 刷新失败: ${errorText(error)}`);
      this.deps.vm.setConnection("crashed");
    }
  }

  /** 自动压缩开关（L1）。 */
  async setAutoCompaction(enabled: boolean): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await client.setAutoCompaction(enabled);
      this.deps.vm.setAutomation({ ...this.deps.vm.getState().automation, autoCompaction: enabled });
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 自动重试开关（L1）。 */
  async setAutoRetry(enabled: boolean): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await client.setAutoRetry(enabled);
      this.deps.vm.setAutomation({ ...this.deps.vm.getState().automation, autoRetry: enabled });
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 设置 steering 队列模式（L1，立即生效）。 */
  async setSteeringMode(mode: "all" | "one-at-a-time"): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await client.setSteeringMode(mode);
      this.deps.vm.setModes({ ...this.deps.vm.getState().modes, steering: mode });
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 设置 follow-up 队列模式（L1，立即生效）。 */
  async setFollowUpMode(mode: "all" | "one-at-a-time"): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await client.setFollowUpMode(mode);
      this.deps.vm.setModes({ ...this.deps.vm.getState().modes, followUp: mode });
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 停止自动重试（重试条上的按钮）。 */
  async abortRetry(): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      await client.abortRetry();
      this.deps.vm.setRetry(null);
    } catch (error) {
      this.deps.vm.addNotice("error", errorText(error));
    }
  }

  /** 手动重启：先接管在飞的 start（避免 teardown 把它打成 handshake 失败），再重新握手。 */
  async restart(): Promise<void> {
    const pending = this.startInFlight;
    await this.teardownProcess();
    if (pending) await pending.catch(() => undefined);
    this.restartAttempts = 0;
    await this.start();
  }

  /** 读取状态（握手、agent_settled、切换后）。 */
  async refreshState(): Promise<void> {
    const client = this.client;
    if (!client) return;
    try {
      const state = await client.getState();
      this.applyState(state);
    } catch (error) {
      this.deps.log(`[get_state] 失败: ${errorText(error)}`);
    }
  }

  /**
   * 刷新统计：`agent_settled` 后立即，运行中最多 2s 一次。
   * 由 session 统一节流，组件不得自己调用（status-surfaces.md §3）。
   */
  async refreshStats(force = false): Promise<void> {
    const client = this.client;
    if (!client) return;

    const now = this.clock.now();
    const elapsed = now - this.lastStatsAt;
    if (!force && elapsed < STATS_MIN_INTERVAL_MS) {
      this.scheduleStats(STATS_MIN_INTERVAL_MS - elapsed);
      return;
    }
    this.lastStatsAt = now;
    try {
      const stats = await client.getSessionStats();
      this.deps.vm.setStats(toSessionStats(stats));
    } catch (error) {
      this.deps.log(`[get_session_stats] 失败: ${errorText(error)}`);
    }
  }

  /** 采样 pi 子进程 RSS（握手后 + 每轮 settle），失败静默；性能预算见 performance.md §1.3。 */
  private async refreshRss(): Promise<void> {
    const supervisor = this.supervisor;
    if (!supervisor) return;
    const pid = supervisor.pid;
    if (pid === null) return;
    const rssBytes = await readProcessRss(pid);
    // 采样期间进程可能已经退出/重启，迟到的结果不能覆盖新进程。
    if (supervisor.pid !== pid) return;
    this.deps.vm.setProcess({
      pid,
      restarts: this.crashCount,
      executable: this.launchExecutable ?? this.deps.executable,
      rssBytes,
    });
  }

  /**
   * 切换到后台时取消所有挂起的阻塞交互（回包给 pi，避免挂死）。
   *
   * 只取消对话框：在飞的宿主桥调用（只读诊断/编辑器读取）继续跑完，
   * 否则模型会把"用户切了会话"误判成"宿主不可用"。
   */
  cancelDialogs(): void {
    this.abortGoalReview();
    this.dialogs?.cancelAll(false, { hostCalls: false });
  }

  /** 会话回到前台：撤销后台提案的 120s 兜底定时器（T241）。 */
  onSessionActivated(): void {
    this.dialogs?.onSessionActivated();
  }

  /** 释放：清定时器 → 拒绝挂起命令 → 优雅关停子进程。可重入。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.abortGoalReview();
    this.clearRestartTimer();
    if (this.statsTimer !== null) {
      this.clock.clearTimeout(this.statsTimer);
      this.statsTimer = null;
    }
    // 不在这里提前 dispose 桥：交给 teardownProcess 按「cancelAll（通道还开着先回 cancelled）→ dispose → client.dispose」统一顺序（T166）。
    await this.teardownProcess();
  }

  // ---- 内部 ----

  /** 聊天桥需要的端口集合（对话框超时、通知、宿主桥调用等）。 */
  private dialogPorts(): DialogBridgePorts {
    const deps = this.deps;
    return {
      clock: this.clock,
      getLocale: this.deps.getLocale,
      sendResponse: (id, response) => this.client?.respondUi(id, response),
      notify: (level, text) => this.deps.notify(level, text),
      appendNotice: (level, text, options) => this.deps.vm.addNotice(level, text, options),
      setComposerText: (text) => this.deps.onComposerText(text),
      openEditor: (request) => this.deps.openEditorDialog?.(request),
      loadProposal: (toolCallId) => this.deps.loadProposal?.(toolCallId) ?? Promise.resolve(null),
      onProposalAttached: (id) => this.deps.onProposalAttached?.(id),
      autoDecide: (request) => this.deps.autoDecide?.(request) ?? false,
      isActive: () => this.deps.isActive?.() ?? true,
      hostCall: (request) => this.deps.hostCall?.(request) ?? Promise.resolve({ ok: false, error: "host bridge unavailable" }),
      log: (line) => this.deps.log(line),
      // getter：C 层设置改完立即生效，不需要重启 pi。
      get dialogTimeoutMs() {
        return deps.getDialogTimeoutMs();
      },
      get notifyToast() {
        return deps.getNotifyToast();
      },
    };
  }

  /** 握手：`get_state` 探活并写入会话身份、模型、thinking（architecture.md §3.3）。 */
  private async handshake(client: RpcClient): Promise<void> {
    const state = await client.getState();
    this.applyState(state);
    void this.refreshRss();
  }

  /** 应用 `get_state`：身份 / 模型 / thinking / 运行态。 */
  private applyState(state: Awaited<ReturnType<RpcClient["getState"]>>): void {
    const vm = this.deps.vm;
    vm.setIdentity({
      sessionId: typeof state.sessionId === "string" ? state.sessionId : null,
      sessionFile: typeof state.sessionFile === "string" ? state.sessionFile : null,
      name: typeof state.sessionName === "string" ? state.sessionName : null,
    });
    vm.setCounts({
      messages: typeof state.messageCount === "number" ? state.messageCount : 0,
      pending: typeof state.pendingMessageCount === "number" ? state.pendingMessageCount : 0,
    });
    vm.setModes({
      steering: state.steeringMode === "all" ? "all" : "one-at-a-time",
      followUp: state.followUpMode === "all" ? "all" : "one-at-a-time",
    });
    if (typeof state.autoCompactionEnabled === "boolean") {
      vm.setAutomation({ ...vm.getState().automation, autoCompaction: state.autoCompactionEnabled });
    }
    vm.setModel(toModelInfo(state.model));
    vm.setThinking(
      toStateThinkingLevel(state.thinkingLevel),
      vm.getState().thinking.available,
    );
    vm.setStreaming(state.isStreaming === true);
  }

  /** 能力探测：三个命令并发（models / thinking levels / commands），任一失败只禁用对应控件（rpc-adapter.md §9）。 */
  private async probeCapabilities(client: RpcClient): Promise<void> {
    const [models, levels] = await Promise.allSettled([
      client.getAvailableModels(),
      client.getAvailableThinkingLevels(),
    ]);
    const modelList = models.status === "fulfilled" ? models.value : [];
    const levelList = levels.status === "fulfilled" ? levels.value : [];
    for (const result of [models, levels]) {
      if (result.status === "rejected") this.deps.log(`[capabilities] ${errorText(result.reason)}`);
    }

    const commandCount = await this.refreshCommands(client);
    this.deps.vm.setCapabilities({
      models: modelList.length > 0,
      thinking: levelList.length > 1,
      commands: commandCount,
    });
    this.deps.vm.setThinking(this.deps.vm.getState().thinking.current, levelList);
    const modelsMapped = modelList.map((model) => toModelInfo(model)).filter((model): model is NonNullable<typeof model> => model !== null);
    this.deps.vm.setModels(modelsMapped);
  }

  /** 拉取 pi 侧命令并刷新补全/冲突集合；返回命令数。 */
  private async refreshCommands(client: RpcClient): Promise<number> {
    try {
      const remoteRecords = await client.getCommands();
      const remoteCommands = remoteRecords
        .map((command) => ({
          name: typeof command.name === "string" ? command.name : "",
          description: typeof command.description === "string" ? command.description : "",
          source:
            command.source === "skill"
              ? ("skill" as const)
              : command.source === "extension"
                ? ("extension" as const)
                : ("prompt" as const),
        }))
        .filter((command) => command.name.length > 0);
      this.commandsProbed = true;
      this.remoteCommandNames.clear();
      for (const command of remoteCommands) this.remoteCommandNames.add(command.name.toLowerCase());
      this.deps.vm.setCommands(mergeCommands(remoteCommands));
      return remoteCommands.length;
    } catch (error) {
      this.deps.log(`[get_commands] 失败: ${errorText(error)}`);
      return 0;
    }
  }

  /** 历史回放：用 `get_messages` 重建消息树（不重跑模型）。 */
  private async replayMessages(client: RpcClient): Promise<void> {
    try {
      const messages: PiMessage[] = await client.getMessages();
      // 空数组也要 reset：fork/切换后新分支为空时不能留下上一个会话的消息树。
      this.deps.vm.seedMessages(messages);
    } catch (error) {
      this.deps.log(`[get_messages] 失败: ${errorText(error)}`);
    }
  }

  /** 进程意外退出：取消交互、标记崩溃、按阶梯自动重启。 */
  private handleClose(reason: string): void {
    this.lastCloseReason = reason;
    if (this.disposed || this.tearingDown) return;
    this.deps.log(`[session] ${reason}`);
    this.dialogs?.cancelAll(true);
    this.dialogs?.dispose();
    this.dialogs = null;
    this.client?.dispose(reason);
    this.client = null;
    // 运行态必须收回：不然 working 行会一直转，发送按钮也停在"停止"。
    this.deps.vm.setStreaming(false);
    // 进程没了，目标不能还显示"进行中"：暂停，等用户恢复（避免重连后静默半死）。
    if (this.goal?.status === "active") {
      const locale = this.deps.getLocale();
      const paused = pauseGoal(this.goal, t(locale, "goal.reason.crashed"), this.clock.now());
      this.setGoal(paused);
      this.deps.vm.flash("warn", t(locale, "goal.paused", { reason: paused.reason ?? "" }));
      // 崩溃导致的自动暂停也要通知宿主（T202）。
      this.deps.onGoalPaused?.(paused);
    }
    this.deps.vm.settleTools();
    this.deps.vm.setConnection("crashed");
    this.crashCount += 1;
    this.deps.vm.setProcess({ pid: null, restarts: this.crashCount, executable: null, rssBytes: null });
    this.scheduleRestart(reason);
  }

  /** 按 500/2000/5000ms 退避重启；超过 3 次停止并提示手动重启。 */
  private scheduleRestart(reason: string): void {
    if (this.restartAttempts >= RESTART_DELAYS_MS.length) {
      this.deps.report("error", `${reason} — 已停止自动重启，请手动重启 pi`);
      return;
    }
    const delay = RESTART_DELAYS_MS[this.restartAttempts] ?? 5000;
    this.restartAttempts += 1;
    this.restartTimer = this.clock.setTimeout(() => {
      this.restartTimer = null;
      // 通知放在真正重试时：若 failStart 判定 pi 缺失并取消重试，不会留下"正在重启"的假消息。
      this.deps.vm.addNotice("warn", `上次运行被中断（${reason}），正在重启…`);
      void this.teardownProcess()
        .then(() => this.start())
        .catch((error) => {
          this.deps.log(`[restart] 失败: ${errorText(error)}`);
        });
    }, delay);
  }

  /** 关停当前进程并清空句柄；不改变 disposed 标记（供重启复用）。可重入（单飞）。 */
  private teardownProcess(): Promise<void> {
    if (this.teardownInFlight) return this.teardownInFlight;
    const run = this.doTeardown();
    this.teardownInFlight = run;
    void run.then(
      () => {
        if (this.teardownInFlight === run) this.teardownInFlight = null;
      },
      () => {
        if (this.teardownInFlight === run) this.teardownInFlight = null;
      },
    );
    return run;
  }

  /** 关停前的清理：置 tearingDown、停重启定时器，保证 handleClose 不再安排重启（可重入）。 */
  private async doTeardown(): Promise<void> {
    this.tearingDown = true;
    this.clearRestartTimer();
    // 先把句柄取到局部并置空再 await：后续启动不会再被旧 teardown 抹掉。
    const dialogs = this.dialogs;
    const client = this.client;
    const supervisor = this.supervisor;
    this.dialogs = null;
    this.client = null;
    this.supervisor = null;
    // 通道还开着：先回 cancelled，避免 pi 阻塞在 select 上等关停阶梯。
    dialogs?.cancelAll(false);
    dialogs?.dispose();
    client?.dispose("session restart");
    await supervisor?.stop();
  }

  /** 启动阶段的失败：区分"没装 pi"与"握手失败"，并清掉半启动的进程。 */
  private async failStart(
    reason: "pi-missing" | "handshake-failed",
    detail: string,
    clearRetry = false,
  ): Promise<void> {
    if (this.disposed) return;
    this.tearingDown = true;
    // 由调用方统一判定"pi 不存在"：spawn 失败会先排一个重启定时器，ENOENT 要清掉避免刷屏；
    // 真实崩溃（进程起来后退出）留下的重试必须保留，否则一次握手失败就再也不重启。
    if (clearRetry) this.clearRestartTimer();
    this.client?.dispose("start failed");
    this.client = null;
    this.dialogs?.cancelAll(false);
    this.dialogs?.dispose();
    this.dialogs = null;
    // 先等旧进程真正退出，再排重试；否则 500ms 后会在同一 session file 上拉起第二个 pi。
    const supervisor = this.supervisor;
    this.supervisor = null;
    await supervisor?.stop();

    // 旧进程停稳后再排重试：否则 500ms 后会在同一 session file 上拉起第二个 pi。
    if (!clearRetry && !this.disposed && this.restartTimer === null) {
      this.scheduleRestart(detail);
    }
    this.deps.vm.setConnection(reason === "pi-missing" ? "missing" : "crashed");
    this.deps.vm.setGuide({
      reason,
      detail,
      installCommand: "npm i -g @earendil-works/pi-coding-agent",
    });
  }

  /** 尾随节流：运行中每 2s 最多刷新一次统计。 */
  private scheduleStats(delayMs: number): void {
    if (this.statsTimer !== null) return;
    this.statsTimer = this.clock.setTimeout(() => {
      this.statsTimer = null;
      void this.refreshStats(true);
    }, delayMs);
  }

  /** 取消待触发的自动重启定时器（启动成功/主动关停时）。 */
  private clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      this.clock.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }
}
