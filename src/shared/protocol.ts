/**
 * 扩展与 webview 之间的唯一通信契约。
 *
 * 两侧都只依赖这里的 discriminated union：extension host 不碰 DOM，
 * webview 不接触 pi 的协议记录（docs/architecture.md §1、§4）。
 * 修改任何字段都要同步 `docs/ui-and-state.md §3`。
 */

import type { AskFormQuestion } from "./ask-form";

/** 界面语言。`auto` 只在宿主侧解析，进入 VM 时一定是具体值。 */
export type Locale = "en" | "zh-CN";

/** pi 的 thinking 等级（docs/rpc-commands.md「Thinking」）。 */
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** 运行态：`waiting-user` 由对话框队列派生，不能显示成"运行中"（rpc-adapter.md §6）。 */
export type RunState = "idle" | "running" | "waiting-user" | "aborted";

/**
 * 运行中的子阶段：TUI 的 working 文案在 RPC 下拿不到，由宿主按事件合成。
 * 当前输入区只显示“工作中/等待输入”两态；该字段保留给状态/诊断使用。
 */
export type RunPhase =
  | { kind: "thinking" }
  | { kind: "tool"; tool: string }
  | { kind: "compacting" }
  | { kind: "retrying"; attempt: number; maxAttempts: number }
  | { kind: "waiting" };

/** 与 pi 进程的连接状态；`missing` 走引导页。 */
export type ConnectionState = "starting" | "ready" | "crashed" | "missing";

/** 模型信息，只保留 UI 需要的字段（完整对象留在宿主侧）。 */
export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface UsageSummary {
  input: number;
  output: number;
  total: number;
  cost: number;
}

/** 助手消息的流式内容块；`done` 为 false 表示仍在增长。 */
export type Block =
  | { kind: "text"; text: string; done: boolean }
  | { kind: "thinking"; text: string; done: boolean; redacted?: boolean }
  | { kind: "toolcall"; toolCallId: string; name: string; argsJson: string; done: boolean };

/** 子代理执行过程的一步（`/pi-agent` 卡片展开可见）。 */
export type AgentTraceStep =
  | { kind: "text"; text: string }
  | {
      kind: "tool";
      id: string;
      tool: string;
      /** 工具参数原样保留，过程里按普通工具卡片渲染。 */
      args: Record<string, unknown>;
      status: "running" | "ok" | "error";
      output?: string;
      durationMs?: number;
    };

/** 消息树节点（docs/ui-and-state.md §3.1）。 */
export type MessageNode =
  | { kind: "user"; id: string; text: string; ts: number; imageCount?: number }
  | {
      kind: "assistant";
      id: string;
      blocks: Block[];
      streaming: boolean;
      stopReason?: string;
      errorMessage?: string;
      usage?: UsageSummary;
      ts: number;
    }
  | {
      kind: "tool";
      id: string;
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
      status: "pending" | "running" | "ok" | "error";
      output?: string;
      outputTruncated?: boolean;
      isError?: boolean;
      durationMs?: number;
      /** 子代理执行过程（`/pi-agent`；工具入口不产生）。 */
      trace?: AgentTraceStep[];
      /** 子代理失败原因（独立一行显示）。 */
      agentError?: string;
      /** 写入审批结果（由宿主在 tool_execution_end 时标注）。 */
      /** 审批结果：写入=applied；shell=approved；自动批复=auto。 */
      approval?: "applied" | "approved" | "rejected" | "auto";
      ts: number;
    }
  | { kind: "divider"; id: string; variant: "compaction" | "aborted" | "branch" | "trimmed"; detail?: string }
  | { kind: "error"; id: string; text: string };

/** 消息流的增量补丁：只发变化的后缀，绝不重发整份 transcript（performance.md §1.6）。 */
export type TranscriptOp =
  | { kind: "upsert"; index: number; node: MessageNode }
  | { kind: "reset"; nodes: MessageNode[] };

/** 写盘审批的 select 标题前缀；guard 与客户端靠它路由（rpc-adapter §4.1）。 */
export const PROPOSAL_TITLE_PREFIX = "pi-bridge:proposal:";

/** 写盘提案摘要（宿主从 spool 读取后附在 select 上，rpc-adapter §4.2）。 */
export interface ProposalFileSummary {
  path: string;
  existed: boolean;
  additions: number;
  deletions: number;
  approximate?: boolean;
  truncated?: boolean;
}

export interface ProposalSummary {
  toolName: string;
  command: string | null;
  files: ProposalFileSummary[];
  /** 危险命令的命中规则（审批卡上展示，T25）。 */
  reason?: string;
  /** MCP / 未知工具的参数摘要（F03）。 */
  argsPreview?: string;
}

/** 多选表单的一个选项（label 必填，description 来自扩展的 `label — description`）。 */
export interface MultiSelectOption {
  label: string;
  description?: string;
}

/** 扩展交互（docs/rpc-adapter.md §5.3）：M1 全部方法都有归属形态。 */
export type DialogRequest =
  | { id: string; method: "confirm"; title: string; message?: string; timeout?: number }
  | {
      id: string;
      method: "select";
      title: string;
      options: string[];
      timeout?: number;
      /** `pi-bridge:proposal:` 路由来的写盘提案。 */
      proposal?: ProposalSummary;
    }
  | { id: string; method: "input"; title: string; placeholder?: string; timeout?: number }
  | { id: string; method: "editor"; title: string; prefill?: string; timeout?: number }
  /** Pi Bridge 问卷：`ask_questions` 把多问题表单编码进 input，客户端升级成卡片。 */
  | {
      id: string;
      method: "askForm";
      title: string;
      questions: AskFormQuestion[];
      timeout?: number;
    }
  /**
   * 多选表单：**不是** pi 的线上方法，而是客户端把 `ask_user_question` 的多选降级
   * （`input` + 编号选项）升级后的内部形态，回包仍是 `{ value }`（§5.9）。
   */
  | {
      id: string;
      method: "multiSelect";
      title: string;
      question: string;
      options: MultiSelectOption[];
      instructions?: string;
      timeout?: number;
    };

/** 对阻塞式交互的回应；`cancelled` 不能与 `confirmed:false` 混用（§5.6）。 */
export type DialogResponse = { value: string } | { confirmed: boolean } | { cancelled: true };

/** `/` 补全条目（来自 `get_commands`，或本地内置命令）。 */
export interface SlashCommandInfo {
  name: string;
  description: string;
  source: "prompt" | "skill" | "extension" | "local";
}

/** `/pi-goal` 的状态（对齐 opencode goal 插件的字段语义）。 */
export interface GoalState {
  /** 目标唯一 id：续跑结果只在 id/updatedAt/status 未变时写回（CAS）。 */
  id: string;
  /** 用户写的完成条件（原样保留；提示词里会转义后包裹）。 */
  objective: string;
  status: "active" | "paused" | "complete";
  /** 为什么变成现在这个状态：评审意见，或暂停/完成的原因。 */
  reason?: string;
  /** 自设置或上次 resume 起算的轮数（1 基：kickoff 与 resume 发出的续跑各算第 1 轮）。 */
  rounds: number;
  /** 兜底上限（默认 50），防止评审失灵时无限跑。 */
  maxRounds: number;
  /** 连续无进展轮数（同理由，或本轮没有工具调用）。 */
  stalls: number;
  /** 设置目标的宿主进程标识：重启后的旧目标只暂停、不自动续跑。 */
  boot: string;
  /** 最近一次写入时间（CAS 用）。 */
  updatedAt: number;
}

/** 输入框里的上下文 pill：选区代码块或图片。 */
export type ComposerPill =
  | {
      id: string;
      kind: "selection";
      /** 路径：工作区内相对工作区根；工作区外 `[external] <文件名>`、untitled 为 `[untitled] <文件名>`。 */
      path: string;
      startLine: number;
      endLine: number;
      language: string;
      code: string;
      label: string;
    }
  | {
      id: string;
      kind: "image";
      mimeType: string;
      /** base64（不含 data: 前缀）；宿主会去空白/补齐并校验真实字节（T150）。 */
      data: string;
      name: string;
      bytes: number;
    };

/** `@` / `/` 补全的候选项。 */
export interface CompletionItem {
  label: string;
  detail: string;
  insertText: string;
}

/** 输入框发送模式：普通发送 / 运行中插入引导 / 排在当前轮之后。 */
export type PromptMode = "send" | "steer" | "followUp";

export interface StatusChip {
  key: string;
  text: string;
}

export interface WidgetState {
  key: string;
  placement: "aboveEditor" | "belowEditor";
  lines: string[];
}

export interface Notice {
  id: string;
  level: "info" | "warn" | "error";
  text: string;
  ts: number;
  /** 相对生存期（毫秒）：info/warn 自动失效；缺省表示常驻（error 等必要提示）。 */
  ttlMs?: number;
  /** 插入位置锚点：创建时消息流最后一条消息的 id（无消息时缺省=插在最前）。 */
  afterId?: string;
}

/** 自动重试状态（status-surfaces.md #15）。 */
export interface RetryState {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  errorMessage: string;
  startedAt: number;
}

export interface SessionStats {
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  cost: number;
  /** 压缩后 `tokens` / `percent` 可能为 null，UI 必须显示 `—` 而不是 0%（status-surfaces.md §2 #10）。 */
  context: { tokens: number | null; contextWindow: number; percent: number | null } | null;
  toolCalls?: number;
}

export interface Capabilities {
  models: boolean;
  thinking: boolean;
  commands: number;
}

export interface ProcessInfo {
  pid: number | null;
  restarts: number;
  executable: string | null;
  /** pi 子进程 RSS（字节）；采样失败/平台不支持时为 null。 */
  rssBytes?: number | null;
}

/** pi 未安装 / 握手失败 / 启动失败 / 无工作区时的引导页数据。 */
export interface GuideInfo {
  reason: "pi-missing" | "handshake-failed" | "startup-failed" | "no-workspace";
  detail?: string;
  installCommand: string;
}

/** 客户端设置（C 层，立即生效；不发给 pi）。 */
export interface ClientSettings {
  showThinking: boolean;
  /** 运行中按 Enter 的默认行为。 */
  streamingDefault: "steer" | "followUp";
  /** 单条消息的图片上限。 */
  maxPromptImages: number;
  /** 发送快捷键：enter 或 mod+enter。 */
  sendKey: "enter" | "mod+enter";
  /** 运行中「排队后续」的修饰键：alt（默认）或 mod（⌘/Ctrl）。sendKey=mod+enter 时强制 alt。 */
  queueModifier: "alt" | "mod";
  /** 完成通知策略。 */
  notifyOnComplete: "never" | "unfocused" | "always";
  /** 扩展交互形态：auto 按规则，inline/drawer 强制。 */
  extensionUiLayout: "auto" | "inline" | "drawer";
  /** 抽屉默认高度（百分比）。 */
  drawerHeight: number;
  /** 审批模式：写盘 / shell / 其它各一套（同一份配置，设置页与快捷条共用）。 */
  approval: ApprovalModes;
}

export type WriteApprovalMode = "preview" | "perTool" | "autoApprove" | "auto";
export type BashApprovalMode = "deny-dangerous" | "confirm" | "autoApprove" | "auto";
export type OtherApprovalMode = "off" | "confirm" | "autoApprove";

/** 三档审批模式；`autoApprove` 保留提案并自动应用，`auto` 直接放行不弹提案。 */
export interface ApprovalModes {
  write: WriteApprovalMode;
  bash: BashApprovalMode;
  other: OtherApprovalMode;
}

/** 宿主侧持有的完整界面状态（不含 transcript，transcript 单独走增量补丁）。 */
export interface ChatState {
  locale: Locale;
  connection: ConnectionState;
  guide: GuideInfo | null;
  identity: { sessionId: string | null; sessionFile: string | null; name: string | null };
  /** 消息 / 待处理计数（status-surfaces.md #7）。 */
  counts: { messages: number; pending: number };
  /** 撤销能力：是否 git 仓库 + 待撤销文件数。 */
  git: { isRepo: boolean | null; revertableFiles: number };
  /** 工作区是否已信任（未信任时展示黄条）。 */
  trusted: boolean;
  /** 远程工作区名（`vscode.env.remoteName`）；本地为 null（status-surfaces #27）。 */
  remoteName: string | null;
  /** 自动重试中；null 表示没有重试。 */
  retry: RetryState | null;
  /** L1 队列模式（get_state / set_*_mode）。 */
  modes: { steering: "all" | "one-at-a-time"; followUp: "all" | "one-at-a-time" };
  /** L1 自动压缩 / 自动重试开关。 */
  automation: { autoCompaction: boolean | null; autoRetry: boolean };
  /** 空态展示的当前目录最近会话（最多 5 条）。 */
  recentSessions: Array<{ file: string; label: string; meta: string }>;
  model: ModelInfo | null;
  thinking: { current: ThinkingLevel | null; available: ThinkingLevel[] };
  run: RunState;
  /** 本轮开始时间（epoch ms）；空闲为 null。输入区不再计时，保留给状态/诊断使用。 */
  runStartedAt: number | null;
  /** 运行中的子阶段；空闲为 null。当前输入区不展示，保留给状态/诊断。 */
  phase: RunPhase | null;
  queue: { steering: string[]; followUp: string[] };
  stats: SessionStats | null;
  dialogs: DialogRequest[];
  chips: StatusChip[];
  widgets: WidgetState[];
  notices: Notice[];
  capabilities: Capabilities;
  process: ProcessInfo;
  settings: ClientSettings;
  /** 可用模型列表（模型下拉的数据源）。 */
  models: ModelInfo[];
  /** 可用 `/` 命令（本地内置 + `get_commands`）。 */
  commands: SlashCommandInfo[];
  /** 当前目标（`/pi-goal`）；无目标为 null。 */
  goal: GoalState | null;
}

/** 宿主 → webview。`state` 很小（不含 transcript），可以整份同步。 */
export type HostToWebview =
  | { kind: "state"; state: ChatState }
  /** `rev` 单调递增：webview 发现跳号/越界会要求重发 reset（避免静默丢一条）。
   * 缺省仅用于同一进程内旧夹具/无 rev 测试，生产宿主总会带上。 */
  | { kind: "transcript"; ops: TranscriptOp[]; rev?: number }
  | { kind: "composer/text"; text: string }
  /** 宿主把文本追加到输入框（编辑器「Add to Pi Bridge」，D25）。 */
  | { kind: "composer/append"; text: string }
  /** 宿主插入一条文件引用（`@` 由 webview 拼接）：工作区内是相对路径，工作区外是用户自选的绝对路径。 */
  | { kind: "composer/mention"; path: string }
  /** 命令「引用选区」等来源把 pill 推进输入框。 */
  | { kind: "composer/pill"; pill: ComposerPill }
  | { kind: "completion/result"; requestId: string; items: CompletionItem[] }
  /** 缩略图回包；`dataUrl` 为 null 表示不可用（越界/太大/非图片/读失败），卡片静默。 */
  | { kind: "tool/thumbnail"; requestId: string; dataUrl: string | null };

/** webview → 宿主。webview 只发意图，不自己改业务状态。 */
export type WebviewToHost =
  | { kind: "webview/ready" }
  /** 补丁跳号/越界：让宿主重发一份完整消息树。 */
  | { kind: "webview/resync" }
  | { kind: "prompt"; text: string; pills: ComposerPill[]; mode: PromptMode }
  | { kind: "abort" }
  | { kind: "completion/request"; requestId: string; completionKind: "file" | "command"; query: string }
  /** 调整模型 / 推理等级（L1，立即生效）。 */
  | { kind: "set-model"; provider: string; modelId: string }
  | { kind: "set-thinking"; level: ThinkingLevel }
  /** 清空排队消息，把文本还回输入框（保留运行状态）。 */
  /** 输入区上方的审批模式快捷切换（写同一个 editApproval/bashApproval/otherApproval）。 */
  | { kind: "approval/mode"; key: "write" | "bash" | "other"; value: string }
  | { kind: "queue/clear" }
  /** 目标横幅上的操作：停止（清空）/ 暂停 / 继续。 */
  | { kind: "goal/control"; action: "stop" | "pause" | "resume" }
  /** 子代理卡片：取消正在跑的，或把结果发回主会话。 */
  | { kind: "agent/action"; action: "cancel" | "resend"; toolCallId: string }
  /** 停止自动重试（保留本次失败结果）。 */
  | { kind: "retry/abort" }
  /** 审批结束后回看 diff（F01）：按 toolCallId 读 spool，不依赖待决 dialog。 */
  | { kind: "tool/open-diff"; toolCallId: string }
  /** 工具卡片请求图片缩略图（T28）；宿主按工作区边界读取后回 `tool/thumbnail`。 */
  | { kind: "tool/thumbnail/request"; requestId: string; path: string }
  /** 空态点击最近会话。 */
  | { kind: "session/open"; file: string }
  /** 📎 添加文件：宿主打开文件选择器后回 `composer/mention`。 */
  | { kind: "composer/attach" }
  /** Markdown 链接：宿主用 openExternal 打开（只放行 http(s)）。 */
  | { kind: "link/open"; url: string }
  | { kind: "dialog/respond"; id: string; response: DialogResponse }
  | { kind: "dialog/dismiss"; id: string }
  /** `editor` 请求：在编辑器区打开多行编辑面板。 */
  | { kind: "dialog/open-editor"; id: string }
  /** 写盘审批：在编辑器区打开 diff 面板。 */
  | { kind: "dialog/open-diff"; id: string }
  | { kind: "dialog/drawer-height"; height: number }
  | {
      kind: "action";
      action:
        | "detect"
        | "new-session"
        | "restart"
        | "open-output"
        | "open-settings"
        | "revert"
        | "trust"
        | "open-history"
        | "open-settings-panel";
    };

/** 初始 VM。宿主与 webview 共用，保证首帧不出现 `undefined`。 */
export function createInitialChatState(locale: Locale): ChatState {
  return {
    locale,
    connection: "starting",
    guide: null,
    identity: { sessionId: null, sessionFile: null, name: null },
    counts: { messages: 0, pending: 0 },
    git: { isRepo: null, revertableFiles: 0 },
    trusted: true,
    remoteName: null,
    retry: null,
    modes: { steering: "one-at-a-time", followUp: "one-at-a-time" },
    automation: { autoCompaction: null, autoRetry: true },
    recentSessions: [],
    model: null,
    thinking: { current: null, available: [] },
    run: "idle",
    runStartedAt: null,
    phase: null,
    queue: { steering: [], followUp: [] },
    stats: null,
    dialogs: [],
    chips: [],
    widgets: [],
    notices: [],
    capabilities: { models: false, thinking: false, commands: 0 },
    process: { pid: null, restarts: 0, executable: null, rssBytes: null },
    settings: {
      showThinking: true,
      streamingDefault: "steer",
      maxPromptImages: 4,
      sendKey: "enter",
      queueModifier: "alt",
      notifyOnComplete: "unfocused",
      extensionUiLayout: "auto",
      drawerHeight: 45,
      approval: { write: "preview", bash: "deny-dangerous", other: "off" },
    },
    models: [],
    commands: [],
    goal: null,
  };
}
