/**
 * 宿主控制器：把配置、会话、视图、命令、状态栏接成一个 Job。
 *
 * `activate()` 只做注册（≤ 80ms，docs/performance.md §2）；探测可执行文件、
 * 启动 pi、握手全部异步进行，首帧先渲染骨架。
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, realpath, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { dirname, isAbsolute, join, resolve } from "node:path";
import * as vscode from "vscode";
import { resolveLocale, t } from "../shared/i18n";
import {
  type ComposerPill,
  type DialogRequest,
  type GoalState,
  type Locale,
  type MessageNode,
  type DialogResponse,
  type PromptMode,
  type ThinkingLevel,
  type WebviewToHost,
} from "../shared/protocol";
import { noopDiagnosticLogger, type DiagnosticLogger } from "./diagnostics";
import { decideShellCommand } from "../pi-guard/guard-core";
import { readProposal, readProposalDetail } from "./core/approvals";
import { ApprovalLedger, approvalMarkFor, proposalToolCallId } from "./core/approval-ledger";
import { SessionPool, type SessionPoolEntry } from "./core/session-pool";
import { SingleFlight } from "./core/single-flight";
import { listSessions } from "./core/session-index";
import { diffFileFromProposal } from "./core/diff";
import { formatRelativeTime, formatTokens } from "../shared/format";
import { cleanUntracked, isGitRepo, isTracked, restoreFiles } from "./core/git";
import { filterCommandCandidates } from "./core/completions";
import { buildPiArgs } from "./core/launch-args";
import { DEFAULT_MAX_ROUNDS } from "./core/goal";
import { goalKey, pruneMissingGoalKeys } from "./core/goal-store";
import { shouldNotify, shouldNotifyComplete } from "./core/notify";
import { pruneProposalSpool } from "./core/spool";
import { writeFileAtomic } from "./core/atomic-write";
import { readSessionFileHeader } from "./core/session-file";
import { resolveSubagentTimeout, SubagentRun, SUBAGENT_TIMEOUT_MS } from "./core/subagent";
import {
  buildSubagentPrompt,
  parseAgentArgs,
  parseAgentRoleOverrides,
  resolveAgentRole,
} from "../shared/agent-roles";
import { buildPrompt } from "./core/prompt-builder";
import { parseSlashIntent } from "./core/slash";
import { blocksIdleCommand, matchHostCommand, type HostCommandInfo } from "../shared/host-commands";
import {
  GUARD_SETTING_KEYS,
  readClientSettings,
  readGuardSettings,
  readLaunchConfig,
  readPromptLimits,
} from "./core/settings-values";
import { autoApproveCategory, planAutoApproval } from "./core/auto-approve";
import { registerEditorActions } from "./editor-actions";
import { displayDocumentPath, isFileEditor } from "./copilot/workspace-uri";
import { selectionEndLine, trimSelectionText } from "./core/editor-actions";
import { registerCopilotIntegration } from "./copilot";
import { runHostCall } from "./core/host-call";
import { createVscodeCapabilities, dirtyFilePaths, readOnlyHostTools, selectCapabilities } from "./vscode-bridge/capabilities";
import { loadThumbnail } from "./core/thumbnails";
import { exportOpenBehavior, remoteLabel } from "./core/remote";
import { PiSession } from "./core/session";
import { SessionViewModel } from "./core/session-view-model";
import { resolvePiExecutable } from "./rpc/supervisor";
import { DiffPanel } from "./views/diff-panel";
import { HistoryPanel, type HistoryPanelAction } from "./views/history-panel";
import { SystemPromptPanel, type SystemPromptAction } from "./views/system-prompt-panel";
import {
  buildSystemPromptPanelData,
  systemPromptCopyText,
  type SystemPromptPanelData,
  type SystemPromptSource,
} from "./core/system-prompt";
import type { HistoryPanelData } from "./views/history-panel-html";
import { SettingsPanel } from "./views/settings-panel";
import { SessionPanel } from "./views/session-panel";
import {
  buildSettingsGroups,
  isUnregisteredSettingError,
  writableKeys,
  type SettingField,
} from "./views/settings-schema";
import type { DiffFileView } from "./views/diff-panel-html";
import { EditorDialogPanel } from "./views/editor-dialog-panel";
import { WorkspaceFileIndex } from "./views/file-index";
import { createOutputs, type Outputs } from "./views/output";
import { SidebarViewProvider } from "./views/sidebar";
import { StatusBar } from "./views/status-bar";

const INSTALL_COMMAND = "npm i -g @earendil-works/pi-coding-agent";
/** 非必要原生通知自动消失时长（状态栏消息，D33）。 */
const TRANSIENT_NOTIFY_MS = 6_000;

/**
 * Copilot 入口的硬超时上限（5 分钟）。
 *
 * `piBridge.subagentTimeoutMs = 0` 在侧边栏里意味着"用户自己会按停止"；
 * Copilot 侧没有停止入口，`0` 会让单飞锁在 pi 卡住时被永久占住（只能重载窗口）。
 */
const COPILOT_RUN_MAX_TIMEOUT_MS = 300_000;

const execFileAsync = promisify(execFile);

interface SessionEntry extends SessionPoolEntry {
  session: PiSession;
  vm: SessionViewModel;
  /** 审批账本按会话隔离：撤销/自动批复不能跨会话串。 */
  ledger: ApprovalLedger;
}

export class PiBridgeHost implements vscode.Disposable {
  private readonly diagnostics: DiagnosticLogger;
  private readonly fallbackVm: SessionViewModel;
  /** 会话池：活跃会话 + 后台 LRU 候选（core/session-pool）。 */
  private readonly pool: SessionPool<SessionEntry>;
  /** 当前活跃会话的审批账本（已应用/新建文件与 toolCall 结果）。 */
  private ledger: ApprovalLedger;
  /** 按会话保存账本：会话被移出池子后的迟到事件也不能串到 fallback。 */
  private readonly ledgerByVm = new Map<SessionViewModel, ApprovalLedger>();
  /** 无活跃会话时的兜底账本。 */
  private fallbackLedger: ApprovalLedger;
  private activeVmSubscription: (() => void) | null = null;
  private newSessionSeq = 0;
  private readonly outputs: Outputs;
  private readonly statusBar: StatusBar;
  private readonly provider: SidebarViewProvider;
  private readonly fileIndex = new WorkspaceFileIndex();
  private readonly editorPanel: EditorDialogPanel;
  private readonly diffPanel: DiffPanel;
  private readonly historyPanel: HistoryPanel;
  private readonly systemPromptPanel: SystemPromptPanel;
  private readonly settingsPanel: SettingsPanel;
  private readonly sessionPanel: SessionPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private startInFlight: Promise<void> | null = null;
  /** 按 sessionFile 合并并发打开，避免双击起两个 pi 进程（R3-1）。 */
  private readonly openInFlight = new SingleFlight<string>();
  private guardSpoolDir = "";
  private guardConfigPath = "";
  /** guard 配置写入串行链（避免并发写同一原子临时文件）。 */
  private guardWriteChain: Promise<boolean> = Promise.resolve(true);
  /** 最近一次 guard 写失败的通知（同文 5s 内只报一次，避免面板与监听器各报一次）。 */
  private lastGuardError = { text: "", at: 0 };
  /** 面板刚写过的设置键：监听器用它避免同一保存弹两条重启提示。 */
  private readonly panelWrites = new Map<string, number>();

  /** 正在跑的只读子代理：按会话单飞（后台会话互不影响）。 */
  private readonly subagents = new Map<SessionViewModel, { run: SubagentRun; toolCallId: string }>();
  private subagentSeq = 0;
  /** Copilot Chat 集成句柄（工具 + 参与者）。 */
  private copilot: vscode.Disposable | null = null;
  /** Copilot 发起的只读进程：单飞，并在宿主停用时统一取消。 */
  private readonly copilotRuns = new Set<SubagentRun>();
  /** VS Code 能力表（D30）：lazy 建一次，进程内复用。 */
  private capabilities: ReturnType<typeof createVscodeCapabilities> | null = null;
  /** LSP 写类（rename/format）的待审批回调（T188）：按临时 id 路由 DiffPanel 决定。 */
  private readonly pendingLspApprovals = new Map<string, (ok: boolean) => void>();
  private lspApprovalSeq = 0;
  /** 单飞锁：在探测 pi 之前就置位，避免并发请求各开一个进程。 */
  private copilotBusy = false;
  /** 工具入口（subagent）排队链：一个轮里并发多个 #piSubagent 时依次跑而不是报 busy（T193）。 */
  private copilotChain: Promise<void> = Promise.resolve();
  private workspaceCwd: string | null = null;
  private disposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    options: { diagnostics?: DiagnosticLogger } = {},
  ) {
    this.diagnostics = options.diagnostics ?? noopDiagnosticLogger;
    this.fallbackVm = new SessionViewModel(this.currentLocale());
    this.fallbackVm.setRemoteName(remoteLabel(vscode.env.remoteName));
    this.outputs = createOutputs();
    this.statusBar = new StatusBar();
    this.editorPanel = new EditorDialogPanel({
      onRespond: (id, value) => this.session?.respondDialog(id, { value }),
      onCancel: (id) => this.session?.cancelDialog(id),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.diffPanel = new DiffPanel({
      onDecision: (id, response) => this.onDiffDecision(id, response),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.historyPanel = new HistoryPanel({
      onAction: (action) => void this.handleHistoryAction(action),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.systemPromptPanel = new SystemPromptPanel({
      onAction: (action) => void this.handleSystemPromptAction(action),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.sessionPanel = new SessionPanel({
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.settingsPanel = new SettingsPanel({
      onSet: (key, kind, value) => void this.applySetting(key, kind, value),
      onOpen: (target) => void this.openSettingsTarget(target),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.provider = new SidebarViewProvider(context.extensionUri, this.fallbackVm, {
      onMessage: (message) => this.handleWebviewMessage(message),
    }, (line) => this.outputs.log(line));
    this.pool = new SessionPool<SessionEntry>({
      getIdleTimeout: () => vscode.workspace.getConfiguration("piBridge").get<number>("idleTimeoutMs", 600_000),
      getMaxIdle: () => vscode.workspace.getConfiguration("piBridge").get<number>("maxIdleProcesses", 2),
      // 与宿主命令同一个“忙”口径：`aborted` 不算忙（否则中止过的后台会话永远不回收）。
      isBusy: (entry) => blocksIdleCommand(entry.vm.getState().run),
      onDeactivate: (entry) => {
        entry.session.cancelDialogs();
        // 后台会话不能继续自动推进目标/跑子代理；否则切走后仍在花 token。
        entry.session.suspendBackground();
        // 只取消、不先删条目：让 finishSubagent 把「已取消」写回卡片后再释放（T215）。
        this.subagents.get(entry.vm)?.run.cancel();
        // 面板属于某个会话的提案/对话框：切走就关，避免 Apply 落到新会话。
        this.editorPanel.close();
        this.diffPanel.close();
        this.sessionPanel.close();
        // 系统提示词面板展示的是当前会话的上下文：切走就关，避免“看着 A 复制出 B”。
        this.systemPromptPanel.close();
      },
      onActivate: (entry) => {
        this.bindActiveVm(entry.vm);
        // 后台会话可能停留在旧语言/旧设置/旧 trust/git：切换时统一切到当前值。
        entry.vm.setLocale(this.currentLocale());
        entry.vm.setSettings(this.readClientSettings());
        entry.vm.setTrusted(vscode.workspace.isTrusted);
        entry.vm.setGit({ isRepo: entry.vm.getState().git.isRepo, revertableFiles: entry.ledger.count });
        this.provider.setViewModel(entry.vm);
        this.statusBar.update(entry.vm.getState());
        // 后台提案的 120s 兜底定时器在回到前台后撤销（T241）。
        entry.session.onSessionActivated();
        this.diagnostics("session:activate", { key: entry.key });
      },
      onNoActive: () => {
        this.bindActiveVm(this.fallbackVm);
        this.provider.setViewModel(this.fallbackVm);
        // 回退空态时状态栏也要回到 fallback 数据，不能残留上一会话（T236）。
        this.statusBar.update(this.fallbackVm.getState());
      },
      log: (line) => this.outputs.log(line),
      dispose: async (entry, reason) => {
        // 会话被回收（空闲超时/关闭）时，它名下的子代理也停掉。
        const running = this.subagents.get(entry.vm);
        // 只取消、不先删：run 结算时 finishSubagent 会把卡片写成终态并删除（T215）。
        running?.run.cancel();
        this.diagnostics("session:dispose", { key: entry.key, reason });
        await entry.session.dispose();
        // session 关停后再移除账本：期间到达的迟到事件仍能找到自己的账本。
        this.ledgerByVm.delete(entry.vm);
      },
    });
    this.fallbackLedger = this.createLedger(this.fallbackVm);
    this.ledger = this.fallbackLedger;
    this.bindActiveVm(this.fallbackVm);

    this.disposables.push(
      this.statusBar,
      this.provider,
      this.editorPanel,
      this.diffPanel,
      this.historyPanel,
      this.systemPromptPanel,
      this.settingsPanel,
      this.sessionPanel,
      { dispose: () => this.activeVmSubscription?.() },
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChanged(event)),
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        this.fallbackVm.setTrusted(true);
        for (const entry of this.pool?.all() ?? []) entry.vm.setTrusted(true);
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        // 开发宿主可能先于工作区分配完成激活；只在还没有可用会话时补启动，
        // 避免用户增删多根目录时把正在跑的 pi 进程重启。
        if (this.active === null || this.vm.getState().connection === "missing") void this.start();
      }),
      vscode.workspace.onDidCreateFiles(() => this.fileIndex.invalidate()),
      vscode.workspace.onDidDeleteFiles(() => this.fileIndex.invalidate()),
      vscode.workspace.onDidRenameFiles(() => this.fileIndex.invalidate()),
      ...(() => {
        // 脏文件集合变化时刷新 guard-config.json（T186）：guard 每次 tool_call 重读。
        let lastKey: string | null = null;
        const syncDirty = (): void => {
          const key = dirtyFilePaths().join("\u0000");
          if (key === lastKey) return;
          lastKey = key;
          void this.writeGuardConfig();
        };
        return [
          vscode.workspace.onDidChangeTextDocument((event) => {
            if (event.document.isDirty) syncDirty();
          }),
          vscode.workspace.onDidOpenTextDocument(syncDirty),
          vscode.workspace.onDidCloseTextDocument(syncDirty),
          vscode.workspace.onDidSaveTextDocument(syncDirty),
        ];
      })(),
    );
  }

  /** 当前活跃会话；池子内部管理，读取统一走这里。 */
  private get active(): SessionEntry | null {
    return this.pool.active;
  }

  /** 当前活跃会话的 VM；没有活跃会话时用占位 VM（引导页/空态）。 */
  private get vm(): SessionViewModel {
    return this.active?.vm ?? this.fallbackVm;
  }

  /** 当前活跃会话的进程；后台会话不在这里。 */
  private get session(): PiSession | null {
    return this.active?.session ?? null;
  }

  /** 重新绑定状态栏到当前活跃 VM。 */
  private bindActiveVm(vm: SessionViewModel): void {
    this.activeVmSubscription?.();
    this.activeVmSubscription = vm.onChange(() => this.statusBar.update(vm.getState()));
    // 活跃 VM 一定有账本；拿不到时保持当前账本，绝不退回 fallback（否则写入会跨会话）。
    const resolved = this.ledgerFor(vm);
    if (resolved) this.ledger = resolved;
  }

  /** 按会话创建审批账本；账本变更只回写自己的 VM。 */
  private createLedger(vm: SessionViewModel): ApprovalLedger {
    const ledger = new ApprovalLedger({
      readProposal: async (toolCallId) => {
        const detail = await readProposalDetail(
          this.guardSpoolDir,
          toolCallId,
          vm.getState().identity.sessionId ?? undefined,
        );
        return detail ? { files: detail.files } : null;
      },
      isTracked: async (path) => (this.workspaceCwd ? isTracked(this.workspaceCwd, path) : false),
      restore: async (paths) => (this.workspaceCwd ? restoreFiles(this.workspaceCwd, paths) : 0),
      clean: async (paths) => (this.workspaceCwd ? cleanUntracked(this.workspaceCwd, paths) : 0),
      onChange: (count) => vm.setGit({ isRepo: vm.getState().git.isRepo, revertableFiles: count }),
    });
    this.ledgerByVm.set(vm, ledger);
    return ledger;
  }

  /**
   * 找到某个会话的账本；未知会话返回 null。
   *
   * 不能落到 fallback：会话销毁后的迟到事件若写进兜底账本，撤销会跨会话误删文件。
   */
  private ledgerFor(vm: SessionViewModel): ApprovalLedger | null {
    if (vm === this.fallbackVm) return this.fallbackLedger;
    return this.ledgerByVm.get(vm) ?? null;
  }

  /** 注册视图与命令并开始启动流程；不 await 任何 I/O。 */
  initialize(): void {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(SidebarViewProvider.viewType, this.provider, {
        webviewOptions: { retainContextWhenHidden: false },
      }),
    );
    this.registerCommands();
    this.registerEditorEntrypoints();
    this.registerCopilot();
    this.vm.setSettings(this.readClientSettings());
    this.statusBar.update(this.vm.getState());
    // 审批提案只对当前审批有用：激活时清一次（24h / 20MB 预算），避免磁盘与隐私面长期累积。
    this.guardSpoolDir = join(this.context.globalStorageUri.fsPath, "spool");
    this.guardConfigPath = join(this.context.globalStorageUri.fsPath, "guard-config.json");
    void pruneProposalSpool(this.guardSpoolDir)
      .then((result) => {
        if (result.removed > 0) this.outputs.log(`[spool] 清理 ${result.removed} 个过期提案`);
      })
      .catch((error: unknown) => {
        this.outputs.log(`[spool] 清理失败: ${error instanceof Error ? error.message : String(error)}`);
      });
    // 会话文件已被外部删除时顺手清理残留的目标持久化键（T243）。
    try {
      const removed = pruneMissingGoalKeys(this.context.workspaceState, (file) => existsSync(file));
      if (removed.length > 0) this.outputs.log(`[goal] 清理 ${removed.length} 个已删会话的目标键`);
    } catch {
      // workspaceState 不可用不影响启动。
    }
    void this.start();
  }

  /**
   * 记录激活耗时；只在超预算时写日志（docs/performance.md §1.1 预算 80ms）。
   * 正常路径不刷日志，避免每次都写一行噪声。
   */
  reportActivation(elapsedMs: number): void {
    if (elapsedMs > 80) this.outputs.log(`[activate] ${elapsedMs.toFixed(1)}ms 超过 80ms 预算`);
  }

  /** 当前语言设置解析结果。 */
  private currentLocale(): Locale {
    const setting = vscode.workspace.getConfiguration("piBridge").get<string>("language", "auto");
    const explicit = setting === "zh-CN" || setting === "en" ? setting : "auto";
    return resolveLocale(vscode.env.language, explicit);
  }

  private registerCommands(): void {
    const register = (id: string, handler: () => void | Promise<void>): void => {
      this.disposables.push(vscode.commands.registerCommand(id, handler));
    };
    register("piBridge.openChat", async () => {
      await vscode.commands.executeCommand("piBridge.chat.focus");
    });
    register("piBridge.newSession", () => this.newSession());
    register("piBridge.restartPi", () => this.restart());
    register("piBridge.detectPi", () => this.start());
    register("piBridge.showOutput", () => this.outputs.show());
    register("piBridge.openSettings", async () => {
      await vscode.commands.executeCommand("workbench.action.openSettings", "piBridge");
    });
    register("piBridge.referenceSelection", () => this.referenceSelection());
    register("piBridge.revertLastChange", () => this.revertLastChange());
    register("piBridge.openHistory", () => this.openHistoryPanel());
    register("piBridge.showSystemPrompt", () => this.openSystemPromptPanel());
    register("piBridge.openSettingsPanel", () => this.openSettingsPanel());
    register("piBridge.cycleModel", () => this.session?.cycleModel());
    register("piBridge.cycleThinking", () => this.session?.cycleThinking());
    // `@pi` 的「在 Pi Bridge 中继续」：带参数，所以单独注册（register 简写只收无参处理）。
    this.disposables.push(
      vscode.commands.registerCommand("piBridge.continueInChat", (text?: unknown) => {
        this.continueInSidebar(typeof text === "string" ? text : "");
      }),
    );
  }

  /**
   * 编辑器快捷入口（D25）：快速修复动作 + Add / Fix 两个命令。
   *
   * 命令不携带参数（CodeAction 的 commands 缓存会失效），上下文由处理器自己重建。
   */
  private registerEditorEntrypoints(): void {
    const locale = (): Locale => this.vm.getState().locale;
    this.disposables.push(
      ...registerEditorActions({
        appendToComposer: (text) => this.provider.appendComposer(text),
        sendPrompt: async (text) => {
          if (this.vm.getState().connection !== "ready" || !this.session) return false;
          await this.applyPrompt(text, [], "send");
          return true;
        },
        focusChat: async () => {
          await vscode.commands.executeCommand("piBridge.chat.focus");
        },
        warn: (reason) => {
          const key =
            reason === "no-editor" || reason === "no-selection" ? "composer.selectionOnly" : "composer.disabled.connecting";
          this.vm.flash("warn", t(locale(), key));
        },
        log: (line) => this.outputs.log(line),
        getLocale: () => this.vm.getState().locale,
      }),
    );
  }

  /** webview 的意图分派；所有副作用都在宿主侧发生。 */
  private handleWebviewMessage(message: WebviewToHost): void {
    switch (message.kind) {
      case "prompt":
        void this.applyPrompt(message.text, message.pills, message.mode);
        return;
      case "abort":
        void this.session?.abort();
        return;
      case "completion/request":
        void this.complete(message.requestId, message.completionKind, message.query);
        return;
      case "session/open":
        void this.openSessionFile(message.file);
        return;
      case "composer/attach":
        void this.attachFiles();
        return;
      case "link/open":
        void this.openLink(message.url);
        return;
      case "set-model":
        void this.session?.setModel(message.provider, message.modelId);
        return;
      case "set-thinking":
        void this.session?.setThinking(message.level);
        return;
      case "tool/open-diff":
        void this.openProposalDiff(message.toolCallId);
        return;
      case "tool/thumbnail/request":
        void this.sendThumbnail(message.requestId, message.path);
        return;
      case "approval/mode":
        void this.setApprovalMode(message);
        return;
      case "dialog/drawer-height": {
        const height = Math.min(80, Math.max(30, Math.round(message.height)));
        void vscode.workspace
          .getConfiguration("piBridge")
          .update("drawerHeight", height, vscode.ConfigurationTarget.Global);
        return;
      }
      case "queue/clear":
        void this.session?.clearQueueToComposer();
        return;
      case "goal/control":
        this.session?.controlGoal(message.action);
        return;
      case "agent/action":
        if (message.action === "cancel") this.subagents.get(this.vm)?.run.cancel();
        else this.resendAgentOutput(message.toolCallId);
        return;
      case "retry/abort":
        void this.session?.abortRetry();
        return;
      case "dialog/respond":
        this.respondDialog(message.id, message.response);
        this.editorPanel.close();
        this.diffPanel.close();
        return;
      case "dialog/dismiss":
        this.session?.cancelDialog(message.id);
        this.editorPanel.close();
        this.diffPanel.close();
        return;
      case "dialog/open-editor": {
        const dialog = this.vm.getState().dialogs.find((item) => item.id === message.id);
        if (dialog?.method === "editor") this.editorPanel.open(dialog);
        return;
      }
      case "dialog/open-diff":
        void this.openDiff(message.id);
        return;
      case "action":
        switch (message.action) {
          case "detect":
            void this.start();
            return;
          case "new-session":
            void this.newSession();
            return;
          case "restart":
            void this.restart();
            return;
          case "open-output":
            this.outputs.show();
            return;
          case "open-settings":
            void vscode.commands.executeCommand("workbench.action.openSettings", "piBridge");
            return;
          case "revert":
            void this.revertLastChange();
            return;
          case "trust":
            void vscode.commands.executeCommand("workbench.trust.manage");
            return;
          case "open-history":
            void this.openHistoryPanel();
            return;
          case "open-settings-panel":
            this.openSettingsPanel();
            return;
          default:
            return;
        }
      default:
        return;
    }
  }

  /** 实验性 `/pi-agent` 是否启用（默认关）。 */
  private isAgentEnabled(): boolean {
    return vscode.workspace.getConfiguration("piBridge").get<boolean>("subagentEnabled", false);
  }

  /**
   * 执行 `/pi-agent`：探索任务 → 一次性只读子进程 → 本地卡片。
   *
   * 单飞：已有子代理在跑时拒绝新任务（用户先取消或等它结束）。
   * 取消：`/pi-agent cancel` 或卡片上的取消按钮。
   */
  private async runAgentCommand(rest: string): Promise<void> {
    const locale = this.vm.getState().locale;
    if (!this.isAgentEnabled()) {
      this.vm.flash("info", t(locale, "agent.disabled"));
      return;
    }
    const parsed = parseAgentArgs(rest);
    const task = parsed.task;
    if (task.toLowerCase() === "cancel") {
      const running = this.subagents.get(this.vm);
      if (!running) this.vm.flash("info", t(locale, "agent.none"));
      else running.run.cancel();
      return;
    }
    if (!task) {
      this.vm.flash("warn", t(locale, "agent.usage"));
      return;
    }
    // 单飞按会话算：别的会话在跑不影响这里，但同一会话只允许一个（T216）。
    const ownerVm = this.vm;
    if (this.subagents.has(ownerVm)) {
      ownerVm.flash("warn", t(locale, "agent.busy"));
      return;
    }

    const config = this.readConfig();
    const probe = await resolvePiExecutable({ configured: config.executablePath });
    if (!probe) {
      this.report("error", t(locale, "agent.noPi"));
      return;
    }
    // 离开过活跃会话（切换/替换/回收）：不为已不在前台的会话启动子代理（T216）。
    if (ownerVm !== this.vm) {
      ownerVm.flash("info", t(locale, "agent.switched"));
      return;
    }
    // await 之后再复查一次：两次并发调用可能同时通过上面的检查（T216）。
    if (this.subagents.has(ownerVm)) {
      ownerVm.flash("warn", t(locale, "agent.busy"));
      return;
    }

    const role = resolveAgentRole(parsed.roleId, this.agentRoleOverrides());
    const model = ownerVm.getState().model;
    const id = `pi-agent-${++this.subagentSeq}`;
    const node: Extract<MessageNode, { kind: "tool" }> = {
      kind: "tool",
      id,
      toolCallId: id,
      toolName: "pi-agent",
      args: { task, role: role.id },
      status: "running",
      ts: Date.now(),
    };
    ownerVm.upsertLocalNode(node);

    const timeoutMs = vscode.workspace
      .getConfiguration("piBridge")
      .get<number>("subagentTimeoutMs", SUBAGENT_TIMEOUT_MS);
    // 过程更新必须写到发起它的会话：用户切走后不能把卡片写进别的会话。
    let live = node;
    let run: SubagentRun | null = null;
    run = new SubagentRun(
      {
        executable: probe.path,
        cwd: this.workspaceCwd ?? process.cwd(),
        agentDir: config.agentDir,
        provider: model?.provider,
        model: model?.id,
        tools: role.tools,
      },
      buildSubagentPrompt(task, role),
      resolveSubagentTimeout(timeoutMs),
      // 运行中就把过程刷到卡片：用户不等结束也能看到做到哪一步。
      (trace) => {
        if (!run || this.subagents.get(ownerVm)?.run !== run) return;
        live = { ...live, trace: [...trace] };
        ownerVm.upsertLocalNode(live);
      },
    );
    this.subagents.set(ownerVm, { run, toolCallId: id });
    void run.promise.then((result) => this.finishSubagent(ownerVm, run as SubagentRun, live, task, result));
  }

  /** 子代理结束：更新卡片、提示结果、释放单飞锁。 */
  private finishSubagent(
    ownerVm: SessionViewModel,
    run: SubagentRun,
    node: Extract<MessageNode, { kind: "tool" }>,
    task: string,
    result: Awaited<SubagentRun["promise"]>,
  ): void {
    const current = this.subagents.get(ownerVm);
    if (!current || current.run !== run) return;
    this.subagents.delete(ownerVm);
    // 卡片写到发起它的那个会话：用户可能已经切走，结果不能丢。
    ownerVm.upsertLocalNode({
      ...node,
      // 用户取消是中性结果，不该显示成红色错误。
      status: result.status === "ok" || result.status === "cancelled" ? "ok" : "error",
      output: result.output || result.stderr || (result.status === "cancelled" ? "（已取消）" : ""),
      isError: result.status !== "ok" && result.status !== "cancelled",
      durationMs: result.durationMs,
      outputTruncated: result.truncated,
      trace: result.trace,
      ...(result.error ? { agentError: result.error } : {}),
    });
    // 只有发起它的会话在前台时才写系统提示（后台会话的提示会串台）。
    if (ownerVm !== this.vm) return;
    const locale = this.vm.getState().locale;
    if (result.status === "ok") this.vm.flash("info", t(locale, "agent.done", { task: task.slice(0, 40) }));
    else if (result.status === "cancelled") this.vm.flash("info", t(locale, "agent.cancelled"));
    else if (result.status === "timeout") this.vm.flash("warn", t(locale, "agent.timeout"));
    else this.vm.flash("warn", t(locale, "agent.failed", { reason: result.stderr.slice(0, 120) || "error" }));
  }

  /**
   * VS Code 能力表（D30）。按当前设置过滤：终端能力只有开关打开时才进表，
   * 否则 pi 进程里任何扩展都能用 `pi-bridge:host:` 直接调用它（绕过 env 白名单）。
   */
  private vscodeCapabilities(): ReturnType<typeof createVscodeCapabilities> {
    this.capabilities ??= createVscodeCapabilities({
      approveWrite: (files, title) => this.requestLspWrite(files, title),
      onApplied: (files) => {
        const ledger = this.ledgerFor(this.vm);
        if (!ledger) return;
        for (const file of files) void ledger.recordAuto(file.path, true);
      },
      registerDisposable: (dispose) => this.context.subscriptions.push({ dispose }),
    });
    const settings = vscode.workspace.getConfiguration("piBridge");
    return selectCapabilities(this.capabilities, {
      vscodeToolsEnabled: settings.get<boolean>("vscodeToolsEnabled", true),
      terminalToolEnabled: settings.get<boolean>("terminalToolEnabled", false),
    });
  }

  /** 用户配置的角色覆盖（`piBridge.subagentRoles`）。 */
  private agentRoleOverrides(): ReturnType<typeof parseAgentRoleOverrides> {
    return parseAgentRoleOverrides(vscode.workspace.getConfiguration("piBridge").get<unknown>("subagentRoles", {}));
  }

  /**
   * Copilot Chat 集成（T107/T108）：只读工具 + `@pi` 参与者。
   *
   * 逆向通道是附加能力：注册失败只写日志，不允许影响侧边栏
   * （`docs/proposals/vscode-capabilities.md §5`）。
   */
  private registerCopilot(): void {
    this.copilot = registerCopilotIntegration({
      log: (line) => this.outputs.log(line),
      isSubagentEnabled: () => this.isAgentEnabled(),
      runSubagent: (task, roleId, token) => this.runCopilotSubagent(task, roleId, token),
      runReadOnly: (prompt, options) => this.runCopilotReadOnly(prompt, options),
      continueInSidebar: (prompt) => this.continueInSidebar(prompt),
      getLocale: () => this.currentLocale(),
    });
    this.disposables.push(this.copilot);
  }

  /** `@pi` 的「在 Pi Bridge 中继续」：只追加到输入框并聚焦，不自动发送（D25 的手动口径）。 */
  private continueInSidebar(prompt: string): void {
    // 走 appendComposer：侧边栏可能从未打开过，直接 post 会丢掉这句话。
    this.provider.appendComposer(prompt);
    void vscode.commands.executeCommand("piBridge.chat.focus");
  }

  /** Copilot 工具入口：与 `/pi-agent` 共用角色定义与提示词。 */
  private async runCopilotSubagent(
    task: string,
    roleId: string | undefined,
    token: vscode.CancellationToken,
  ): Promise<{ status: string; output: string; error?: string }> {
    if (!this.isAgentEnabled()) {
      return { status: "error", output: "", error: "subagent disabled (piBridge.subagentEnabled)" };
    }
    const role = resolveAgentRole(roleId, this.agentRoleOverrides());
    return this.runReadOnlyProcess(buildSubagentPrompt(task, role), {
      token,
      label: `subagent:${role.id}`,
      ...(role.tools ? { tools: role.tools } : {}),
    });
  }

  /** Copilot 参与者入口：只读一次性进程，文本增量交给参与者流式写出。 */
  private async runCopilotReadOnly(
    prompt: string,
    options: { onDelta(text: string): void; token: vscode.CancellationToken },
  ): Promise<{ status: string; text: string; error?: string }> {
    const result = await this.runReadOnlyProcess(prompt, {
      token: options.token,
      onDelta: options.onDelta,
      label: "participant",
    });
    return {
      status: result.status,
      text: result.output,
      ...(result.error ? { error: result.error } : {}),
    };
  }

  /**
   * 跑一次只读 pi 进程（Copilot 两个入口共用）。
   *
   * 单飞：Copilot 侧同一时刻只允许一个进程 —— 连点按钮不该开出多个 pi，
   * 也不该把用户的 token 花在并行探索上。
   */
  private async runReadOnlyProcess(
    prompt: string,
    options: {
      onDelta?: (delta: string) => void;
      token?: vscode.CancellationToken;
      tools?: readonly string[];
      label: string;
    },
  ): Promise<{ status: string; output: string; error?: string }> {
    // 单飞锁必须在第一次 await 之前就地打上：两个调用同时到这里时，
    // 若只看 `copilotRuns.size`，探测 pi 的窗口里两边都会通过。
    // 参与者入口保持 busy 语义；工具（subagent）入口排队依次执行（T193）。
    const queue = options.label.startsWith("subagent");
    if (this.copilotBusy && !queue) {
      return { status: "busy", output: "", error: "another read-only pi request is still running" };
    }
    const release = await this.acquireCopilotSlot(queue);
    if (!release) {
      return { status: "busy", output: "", error: "another read-only pi request is still running" };
    }
    try {
      if (this.disposed) return { status: "cancelled", output: "", error: "extension is shutting down" };
      // 已取消的 token 不能再开进程：模型一次发多个工具调用后用户按停止，
      // 后到的调用拿到的就是已取消的 token，而订阅只覆盖"之后发生的取消"。
      if (options.token?.isCancellationRequested) {
        return { status: "cancelled", output: "", error: "cancelled before start" };
      }
      const config = this.readConfig();
      const probe = await resolvePiExecutable({ configured: config.executablePath });
      if (!probe) {
        return {
          status: "error",
          output: "",
          error: "pi executable not found: install pi or set piBridge.executablePath",
        };
      }
      // 探测期间窗口可能已经关闭：不再为一次已经没人等的请求开进程。
      if (this.disposed) return { status: "cancelled", output: "", error: "extension is shutting down" };
      const timeoutMs = vscode.workspace
        .getConfiguration("piBridge")
        .get<number>("subagentTimeoutMs", SUBAGENT_TIMEOUT_MS);
      // `0` = 不超时：只对侧边栏成立（用户能按停止）。Copilot 入口没有停止入口，
      // 所以既不接受"永不超时"，也不接受超过硬上限的值，否则单飞锁会被长期占住。
      const resolvedTimeout = resolveSubagentTimeout(timeoutMs);
      const effectiveTimeout =
        resolvedTimeout === 0 ? COPILOT_RUN_MAX_TIMEOUT_MS : Math.min(resolvedTimeout, COPILOT_RUN_MAX_TIMEOUT_MS);
      const model = this.vm.getState().model;
      const run = new SubagentRun(
        {
          executable: probe.path,
          cwd: this.workspaceCwd ?? process.cwd(),
          agentDir: config.agentDir,
          provider: model?.provider,
          model: model?.id,
          ...(options.tools ? { tools: options.tools } : {}),
        },
        prompt,
        effectiveTimeout,
        undefined,
        options.onDelta,
      );
      this.copilotRuns.add(run);
      const subscription = options.token?.onCancellationRequested(() => run.cancel());
      // 订阅之前就可能已经取消（与上面同一窗口）：补一次显式检查。
      if (options.token?.isCancellationRequested) run.cancel();
      this.outputs.log(`[copilot] ${options.label} 启动`);
      try {
        const result = await run.promise;
        this.outputs.log(`[copilot] ${options.label} 结束 status=${result.status} ${result.durationMs}ms`);
        return { status: result.status, output: result.output, ...(result.error ? { error: result.error } : {}) };
      } finally {
        subscription?.dispose();
        this.copilotRuns.delete(run);
      }
    } finally {
      release();
    }
  }

  /** 获取只读进程单飞锁；非排队模式被占时返回 null（T193）。 */
  private async acquireCopilotSlot(queue: boolean): Promise<(() => void) | null> {
    if (!queue && this.copilotBusy) return null;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const previous = this.copilotChain;
    this.copilotChain = previous.then(() => gate);
    await previous;
    this.copilotBusy = true;
    return () => {
      this.copilotBusy = false;
      releaseGate();
    };
  }

  /** 卡片「发给 pi」：把子代理输出作为一条用户消息发进主会话。 */
  private resendAgentOutput(toolCallId: string): void {
    const locale = this.vm.getState().locale;
    const node = this.vm.getMessages().find((message) => message.kind === "tool" && message.toolCallId === toolCallId);
    if (!node || node.kind !== "tool" || !node.output) {
      this.vm.flash("warn", t(locale, "agent.empty"));
      return;
    }
    // 运行中发送会被 pi 拒绝或排队；但 `aborted` 是一轮已结束（Esc 中止后仍停在该态），不能拒。
    if (blocksIdleCommand(this.vm.getState().run)) {
      this.vm.flash("warn", t(locale, "agent.waitIdle"));
      return;
    }
    void this.session?.prompt(node.output);
  }

  /**
   * 发送消息：先执行本地斜杠命令，其余走 prompt / steer / follow_up。
   * 选区与图片在这里组装成最终载荷（webview 不接触协议）。
   */
  private async applyPrompt(text: string, pills: readonly ComposerPill[], mode: PromptMode): Promise<void> {
    const session = this.session;
    if (!session) {
      this.vm.addNotice("error", t(this.vm.getState().locale, "composer.disabled.crashed"));
      return;
    }

    const trimmed = text.trim();

    // `/pi-agent` 由宿主执行（spawn 只读子进程 + 本地卡片），不发给 pi。
    // 运行中 Composer 发的是 steer/followUp，同样要拦截，否则斜杠命令会变成 prompt 文本。
    if (trimmed.startsWith("/")) {
      const intent = parseSlashIntent(trimmed);
      if (intent.kind === "agent") {
        void this.runAgentCommand(intent.rest);
        return;
      }
    }

    // 宿主命令（D28）：只拦截 pi 侧没有同名命令的项，绝不发给 pi。
    if (trimmed.startsWith("/")) {
      const match = matchHostCommand(trimmed);
      if (match && session.canDispatchHostCommands() && !session.hasRemoteCommand(match.command.name)) {
        await this.runHostCommand(match.command, match.args);
        return;
      }
    }

    // `!` 前缀 → 直接跑 shell，输出进入 pi 的上下文。
    // RPC 的 bash 不经过 guard 的 tool_call，所以这里用同一套策略先过一遍。
    if (mode === "send" && trimmed.startsWith("!")) {
      const excludeFromContext = trimmed.startsWith("!!");
      const command = trimmed.slice(excludeFromContext ? 2 : 1).trim();
      const locale = this.vm.getState().locale;
      if (!command) {
        this.vm.flash("warn", t(locale, "composer.bashEmpty"));
        this.restoreComposer(text);
        return;
      }
      if (pills.length > 0) {
        this.vm.flash("warn", t(locale, "composer.bashPillsIgnored"));
      }

      const decision = decideShellCommand(command, {
        ...this.readGuardConfig(),
        cwd: this.workspaceCwd ?? undefined,
      });

      // 危险命令：交给用户决定，且允许改一版再跑（T25）。
      if (decision.kind === "dangerous") {
        const choice = await this.confirmDangerousShell(command, decision, locale);
        if (choice === "cancel") {
          this.vm.flash("info", t(locale, "shell.cancelled"));
          this.restoreComposer(text);
          return;
        }
        if (choice === "edit") {
          const edited = await this.editShellCommand(command, locale);
          if (!edited || !(await this.runCheckedShell(edited, locale, 0, excludeFromContext))) {
            this.vm.flash("info", t(locale, "shell.cancelled"));
            this.restoreComposer(text);
          }
          return;
        }
      } else if (decision.kind === "confirm") {
        const run = t(locale, "shell.run");
        const choice = await vscode.window.showWarningMessage(
          t(locale, "shell.confirmTitle"),
          { modal: true, detail: command },
          run,
        );
        if (choice !== run) {
          this.vm.flash("info", t(locale, "shell.cancelled"));
          this.restoreComposer(text);
          return;
        }
      }
      await session.runBash(command, excludeFromContext);
      return;
    }

    // 本地命令在所有模式都拦截：运行中 `/stop`、`/model` 等不应作为 steer 文本发给 pi。
    if (trimmed.startsWith("/") && session.canDispatchHostCommands()) {
      const result = await session.runLocalCommand(text, mode);
      if (result !== "not-handled") {
        if (result === "failed") this.restoreComposer(text);
        return;
      }
    }

    const built = buildPrompt(text, pills, this.promptLimits());
    const locale = this.vm.getState().locale;
    for (const warning of built.warnings) {
      if (warning.reason === "selectionTruncated") {
        this.vm.flash(
          "warn",
          t(locale, "notice.selectionTooLong", { label: warning.detail, limit: warning.limit }),
        );
      } else if (warning.reason === "imageTooMany") {
        this.vm.flash("warn", t(locale, "notice.imageTooMany", { count: warning.limit }));
      } else if (warning.reason === "imageInvalid") {
        this.vm.flash("warn", t(locale, "notice.imageInvalid", { name: warning.detail }));
      } else {
        this.vm.flash("warn", t(locale, "notice.imageTooLarge", { name: warning.detail, mb: warning.limit }));
      }
    }
    // 纯图片消息：pi 接受空 message + images（已用真实 pi 验证），不能静默退回输入框。
    if (!built.message && built.images.length === 0) {
      this.restoreComposer(text);
      return;
    }

    const accepted = await session.prompt(built.message, { images: built.images, mode });
    if (!accepted) this.restoreComposer(text);
  }

  /** 发送失败（被拦截/被 pi 拒绝）时把原文还给输入框，最多丢失 pills 与图片。 */
  private restoreComposer(text: string): void {
    this.provider.postWhenReady({ kind: "composer/text", text });
  }

  /** `/` 与 `@` 的补全：命令走缓存，文件走工作区索引。 */
  private async complete(
    requestId: string,
    completionKind: "file" | "command",
    query: string,
  ): Promise<void> {
    if (completionKind === "command") {
      this.provider.post({
        kind: "completion/result",
        requestId,
        items: filterCommandCandidates(this.vm.getState().commands, query, 20),
      });
      return;
    }
    this.provider.post({
      kind: "completion/result",
      requestId,
      items: await this.fileIndex.search(query, 20, this.vm.getState().locale),
    });
  }

  /** 异步探测 git 仓库并更新撤销能力（不阻塞启动路径）。 */
  private async detectGit(cwd: string, vm: SessionViewModel = this.vm, ledger: ApprovalLedger = this.ledger): Promise<void> {
    const repo = await isGitRepo(cwd);
    vm.setGit({ isRepo: repo, revertableFiles: ledger.count });
  }

  /** 打开设置面板；数据每次从配置重新读取。 */
  private openSettingsPanel(): void {
    this.settingsPanel.show(this.settingsGroups());
  }

  /** 按设置发送完成通知（never / 失焦时 / 总是）；目标进行中不发（T201）。 */
  private notifyComplete(vm: SessionViewModel): void {
    const state = vm.getState();
    if (!shouldNotifyComplete(state.settings.notifyOnComplete, vscode.window.state.focused, state.goal?.status === "active")) {
      return;
    }
    const name = state.identity.name ?? t(state.locale, "header.session.untitled");
    void vscode.window.showInformationMessage(t(state.locale, "notify.complete", { name }));
  }

  /** 目标暂停时按完成通知策略弹系统通知（自动暂停：评审 blocked/paused、无进展、预算、崩溃，T202）。 */
  private notifyGoalPaused(vm: SessionViewModel, goal: GoalState): void {
    const state = vm.getState();
    if (!shouldNotify(state.settings.notifyOnComplete, vscode.window.state.focused)) return;
    const name = state.identity.name ?? t(state.locale, "header.session.untitled");
    void vscode.window.showInformationMessage(
      t(state.locale, "notify.goalPaused", { name, reason: goal.reason ?? "" }),
    );
  }

  /** 目标达成时按完成通知策略弹系统通知（与 agent_settled 同一份开关）。 */
  private notifyGoal(vm: SessionViewModel): void {
    const state = vm.getState();
    if (!shouldNotify(state.settings.notifyOnComplete, vscode.window.state.focused)) return;
    const name = state.identity.name ?? t(state.locale, "header.session.untitled");
    void vscode.window.showInformationMessage(t(state.locale, "notify.goalDone", { name }));
  }

  /**
   * 目标评审：独立 `pi --print --no-tools` 进程（对齐 opencode 的 reviewer）。
   *
   * 用独立进程而不是主会话的 `prompt`：评审不能改历史、不能调工具，也不能把自己的
   * 话写进消息流。`--no-extensions` 避免 guard 等钩子介入；`--no-session` 不落盘。
   *
   * @param prompt 已组装好的评审提示词（含目标与证据摘要）
   * @returns 评审的原始输出（由调用方解析 JSON）
   */
  private async runGoalReview(vm: SessionViewModel, prompt: string, signal?: AbortSignal): Promise<string> {
    const config = this.readConfig();
    const probe = await resolvePiExecutable({ configured: config.executablePath });
    if (!probe) throw new Error("pi executable not found");
    const args = [
      "--print",
      "--no-session",
      "--no-tools",
      "--no-extensions",
      "--no-mcp",
      "--no-skills",
      "--no-context-files",
      "--no-prompt-templates",
    ];
    if (config.agentDir.trim()) args.push("--agent-dir", config.agentDir.trim());
    const state = vm.getState();
    if (state.model) args.push("--provider", state.model.provider, "--model", state.model.id);
    args.push(prompt);
    const { stdout } = await execFileAsync(probe.path, args, {
      cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd(),
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      env: process.env,
      ...(signal ? { signal } : {}),
    });
    return stdout;
  }

  /** 面板数据：配置 + 当前队列模式（L1 值来自 VM）。 */
  private settingsGroups(): ReturnType<typeof buildSettingsGroups> {
    return buildSettingsGroups(
      this.configReader(),
      this.vm.getState().locale,
      this.vm.getState().modes,
      this.vm.getState().automation,
    );
  }

  /** 配置读取端口（面板与 schema 共用）；带 `inspect` 以便忽略 workspace 级覆盖（T135）。 */
  private configReader(): {
    get<T>(key: string, fallback: T): T;
    inspect<T>(key: string):
      | { defaultValue?: T; globalValue?: T; workspaceValue?: T; workspaceFolderValue?: T }
      | undefined;
  } {
    const config = vscode.workspace.getConfiguration("piBridge");
    return {
      get: <T>(key: string, fallback: T): T => config.get<T>(key, fallback),
      inspect: <T>(key: string) => {
        const inspected = config.inspect<T>(key);
        if (!inspected) return undefined;
        return {
          defaultValue: inspected.defaultValue,
          globalValue: inspected.globalValue,
          workspaceValue: inspected.workspaceValue,
          workspaceFolderValue: inspected.workspaceFolderValue,
        };
      },
    };
  }

  /** 面板写配置：只允许 C/L2，按 schema 做类型与枚举校验。 */
  private async applySetting(
    key: string,
    kind: SettingField["kind"],
    raw: string | number | boolean | string[],
  ): Promise<void> {
    if (key === "steeringMode" || key === "followUpMode") {
      if (typeof raw !== "string" || (raw !== "all" && raw !== "one-at-a-time")) return;
      if (!this.session) {
        this.flashConnectionIssue();
        this.settingsPanel.syncValues(this.settingsGroups(), [key]);
        return;
      }
      if (key === "steeringMode") await this.session.setSteeringMode(raw);
      else await this.session.setFollowUpMode(raw);
      this.settingsPanel.syncValues(this.settingsGroups(), [key]);
      return;
    }
    if (key === "autoCompaction" || key === "autoRetry") {
      if (typeof raw !== "boolean") return;
      if (!this.session) {
        this.flashConnectionIssue();
        this.settingsPanel.syncValues(this.settingsGroups(), [key]);
        return;
      }
      if (key === "autoCompaction") await this.session.setAutoCompaction(raw);
      else await this.session.setAutoRetry(raw);
      this.settingsPanel.syncValues(this.settingsGroups(), [key]);
      return;
    }

    const groups = this.settingsGroups();
    const field = writableKeys(groups).get(key);
    if (!field || kind !== field.kind) return;

    let value: string | number | boolean | string[];
    if (kind === "boolean") {
      if (typeof raw !== "boolean") return;
      value = raw;
    }
    else if (kind === "number") {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return;
      value = raw;
    } else if (kind === "stringArray") {
      if (!Array.isArray(raw)) return;
      value = raw.map((item) => item.trim()).filter(Boolean);
    } else {
      if (typeof raw !== "string") return;
      if (kind === "enum" && !(field.options ?? []).some((option) => option.value === raw)) return;
      value = raw;
    }
    const beforeClamp = value;
    if (kind === "number" && typeof value === "number") {
      const range: Record<string, [number, number]> = {
        maxSelectionLines: [1, 5000],
        maxPromptImages: [1, 20],
        subagentTimeoutMs: [0, 600_000],
        idleTimeoutMs: [0, Number.MAX_SAFE_INTEGER],
        maxIdleProcesses: [0, 10],
        drawerHeight: [30, 80],
        dialogTimeoutMs: [0, Number.MAX_SAFE_INTEGER],
      };
      const limits = range[key];
      if (limits) value = Math.round(Math.min(limits[1], Math.max(limits[0], value)));
    }
    const clamped = JSON.stringify(beforeClamp) !== JSON.stringify(value);

    try {
      const config = vscode.workspace.getConfiguration("piBridge");
      // 写入前先查覆盖：被 workspace/folder 覆盖时绝不污染 Global。
      const inspected =
        typeof config.inspect === "function" ? config.inspect<unknown>(key) : undefined;
      if (
        inspected?.workspaceFolderValue !== undefined ||
        inspected?.workspaceValue !== undefined ||
        inspected?.workspaceFolderLanguageValue !== undefined ||
        inspected?.workspaceLanguageValue !== undefined
      ) {
        this.report("warn", t(this.vm.getState().locale, "settings.scopeOverride", { key }));
        this.settingsPanel.syncValues(this.settingsGroups(), [key]);
        return;
      }
      this.panelWrites.set(key, Date.now());
      await config.update(key, value, vscode.ConfigurationTarget.Global);
      // 重新取 configuration，避免用 update 前的快照判断 effective。
      const effective = vscode.workspace.getConfiguration("piBridge").get(key);
      if (JSON.stringify(effective) !== JSON.stringify(value)) {
        this.report("warn", t(this.vm.getState().locale, "settings.scopeOverride", { key }));
        this.settingsPanel.syncValues(this.settingsGroups(), [key]);
        return;
      }
      // 设置面板保存后立刻刷新 guard 配置：只依赖 onConfigurationChanged 的异步写入，
      // 同一轮里紧接着的 tool_call 仍可能读到旧文件（表现为"turn 内不生效"）。
      // 监听器可能也会写一次（同文错误 5s 去重），不能因为面板路径就跳过外部变更。
      const guardWritten = this.isGuardSetting(key) ? await this.writeGuardConfig() : true;
      const locale = this.vm.getState().locale;
      if (guardWritten) {
        this.vm.flash(
          "info",
          field.layer === "L2"
            ? t(locale, "settings.restart", { key })
            : t(locale, "settings.saved", { key }),
        );
      }
      if (clamped) {
        this.report("warn", t(locale, "settings.clamped", { key, value: String(value) }));
        this.settingsPanel.syncValues(this.settingsGroups(), [key]);
      }
      // 不整页重渲染：否则每次修改都会丢焦点/滚动位置，并覆盖正在输入的另一项。
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 扩展刚安装/更新时窗口的配置注册表可能还是旧的：给一个能立刻解决的动作，
      // 而不是把 VS Code 的原始报错丢给用户。
      if (isUnregisteredSettingError(message)) {
        const locale = this.vm.getState().locale;
        const action = await vscode.window.showWarningMessage(
          t(locale, "settings.notRegistered", { key }),
          t(locale, "settings.reloadWindow"),
        );
        if (action) await vscode.commands.executeCommand("workbench.action.reloadWindow");
        return;
      }
      this.report("error", message);
    }
  }

  /** 打开 pi 的 settings.json 或 VS Code 设置页。 */
  private async openSettingsTarget(target: "pi-settings" | "vscode-settings"): Promise<void> {
    if (target === "vscode-settings") {
      await vscode.commands.executeCommand("workbench.action.openSettings", "piBridge");
      return;
    }

    const file = join(this.agentRoot(), "settings.json");
    try {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      await vscode.window.showTextDocument(document, { preview: true });
    } catch {
      this.vm.flash("warn", t(this.vm.getState().locale, "settings.openPi"));
      await vscode.commands.executeCommand("workbench.action.openSettings", "piBridge");
    }
  }

  /** Markdown 链接：只放行 http(s)，交给系统浏览器。 */
  private async openLink(url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url)) {
      this.vm.flash("warn", t(this.vm.getState().locale, "link.blocked"));
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  /** 📎 添加文件：打开文件选择器，把路径以 `@path` 插入输入框。 */
  private async attachFiles(): Promise<void> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: true,
      openLabel: t(this.vm.getState().locale, "composer.attachLabel"),
      defaultUri: root,
    });
    if (!picked) return;
    for (const uri of picked) {
      this.provider.postWhenReady({
        kind: "composer/mention",
        // 工作区内用相对路径；工作区外**故意保留绝对路径**：附件是用户亲手选的文件，
        // pi 靠这个路径去读它，改成 `[external] 文件名` 反而读不到（与 D16 的“显示路径”不同语义）。
        // 已知限制：多根工作区下 pi 的 cwd 只有第一个 root，第二个 root 里的相对路径可能解析错，
        // 但单根是架构约定（D9），且这里不比改动前更差。
        path: vscode.workspace.getWorkspaceFolder(uri)
          ? vscode.workspace.asRelativePath(uri, false)
          : uri.fsPath,
      });
    }
  }

  /** 打开历史面板：当前会话信息 + 可 fork 的用户消息。 */
  private async openHistoryPanel(): Promise<void> {
    // await 期间切换/替换会话时丢弃结果，避免旧会话的 entryId 交给新会话 fork（T234）。
    const session = this.session;
    const sessionId = this.vm.getState().identity.sessionId;
    const data = await this.historyData();
    if (this.session !== session || this.vm.getState().identity.sessionId !== sessionId) return;
    if (!data) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "composer.disabled.crashed"));
      return;
    }
    this.historyPanel.show(data);
  }

  /**
   * 打开系统提示词面板（D31）：拉当前会话的上下文并把 system 消息 replay 成提示词。
   * 不新增 RPC、不写盘；拉不到时面板内部给可操作提示。
   */
  private async openSystemPromptPanel(): Promise<void> {
    // 用 sessionId 做快照：fork / clone / switch / import 在同一个 PiSession 实例上换会话，
    // 但 sessionId 会变；`this.session` 不变，不能只比对象。
    const sessionId = this.vm.getState().identity.sessionId;
    const session = this.session;
    const data = await this.systemPromptData();
    if (this.session !== session || this.vm.getState().identity.sessionId !== sessionId) return;
    this.systemPromptPanel.show(data);
  }

  /**
   * 组当前会话的系统提示词面板数据。
   *
   * 数据源是 RPC `get_messages`（pi 已按当前分支与压缩边界重建的上下文，含 system 消息），
   * 组装与降级都在 `buildSystemPromptPanelData` 里，宿主只负责取和渲染。
   */
  private async systemPromptData(): Promise<SystemPromptPanelData> {
    const state = this.vm.getState();
    const session = this.session;
    const source: SystemPromptSource = {
      sessionName: state.identity.name ?? "",
      modelName: state.model?.name ?? state.model?.id ?? "",
      // 与状态抽屉/状态行同一个权威数字（D16），不再自己数 user 节点。
      messageCount: state.counts.messages,
      hasSession: session !== null,
    };
    if (!session) return buildSystemPromptPanelData(source);
    try {
      source.messages = await session.fetchRawMessages();
    } catch (error) {
      source.error = error instanceof Error ? error.message : String(error);
    }
    return buildSystemPromptPanelData(source);
  }

  /** 面板动作：复制用面板当前数据（不再重拉），刷新才重新拉。 */
  private async handleSystemPromptAction(action: SystemPromptAction): Promise<void> {
    const locale = this.vm.getState().locale;
    if (action === "refresh") {
      const sessionId = this.vm.getState().identity.sessionId;
      const session = this.session;
      const epoch = this.systemPromptPanel.epoch;
      const data = await this.systemPromptData();
      if (this.session !== session || this.vm.getState().identity.sessionId !== sessionId) return;
      // 刷新期间用户关掉面板（或重建了新面板）：不能把旧刷新结果重新弹出来（T185）。
      if (epoch !== this.systemPromptPanel.epoch) return;
      this.systemPromptPanel.show(data);
      return;
    }
    // 复制用面板里的那份数据：长会话每次点复制都重走 `get_messages` 是浪费，
    // 而且会把“看的是哪一份”变得不可预测（要新的就点刷新）。
    const data = this.systemPromptPanel.data ?? (await this.systemPromptData());
    const text = systemPromptCopyText(data, action);
    if (text === null) {
      this.vm.flash("warn", t(locale, "systemPrompt.noMessage"));
      return;
    }
    await vscode.env.clipboard.writeText(text).then(
      () => {
        this.vm.flash("info", t(locale, "systemPrompt.copied"));
        this.outputs.log(`[system-prompt] copied ${action} (${text.length} chars)`);
      },
      (error: unknown) => {
        // 剪贴板可能被系统拒绝：不能静默，否则用户以为复制成功了。
        const reason = error instanceof Error ? error.message : String(error);
        this.outputs.log(`[system-prompt] clipboard failed: ${reason}`);
        this.vm.flash("warn", t(locale, "systemPrompt.copyFailed"));
      },
    );
  }

  /** 组装历史面板数据；无会话时返回 null。 */
  private async historyData(): Promise<HistoryPanelData | null> {
    const session = this.session;
    if (!session) return null;
    const state = this.vm.getState();
    const forks = await session.fetchForkMessages();
    const tree = await session.fetchForkTree();
    const sessions = await listSessions({
      root: await this.sessionRoot(),
      currentFile: state.identity.sessionFile,
      limit: 30,
    });

    return {
      name: state.identity.name ?? "",
      sessionId: state.identity.sessionId ?? "",
      modelName: state.model?.name ?? "",
      messageCount: state.counts.messages,
      forkMessages: forks.map((fork) => ({
        entryId: fork.entryId,
        label: fork.text.replace(/\s+/g, " ").slice(0, 160) || "(empty)",
      })),
      tree: tree.rows.map((row) => ({
        entryId: row.entryId,
        label: row.label,
        depth: row.depth,
        active: row.onActivePath,
      })),
      treeTruncated: tree.truncated,
      sessions: sessions.map((item) => ({
        file: item.file,
        label: item.name || item.firstUserMessage || (item.cwd ? basename(item.cwd) : item.id),
        meta: `${item.model || "—"} · ${item.tokens === null ? "—" : formatTokens(item.tokens)} · ${formatRelativeTime(item.modifiedAt, state.locale)}`,
        current: item.isCurrent,
      })),
    };
  }

  /** pi 的 agent 目录：`agentDir` 配置 > `PI_CODING_AGENT_DIR` > `~/.pi/agent`（支持 `~` 展开）。 */
  private agentRoot(): string {
    const configured = this.readConfig().agentDir;
    const fromEnv = process.env.PI_CODING_AGENT_DIR?.trim();
    const expandedEnv = fromEnv ? this.resolvedPath(fromEnv) : "";
    return configured || expandedEnv || join(homedir(), ".pi", "agent");
  }

  /** 读 pi `settings.json` 里的 `sessionDir`（相对路径按工作区根解析）；读不到返回空串。 */
  private async readPiSessionDir(agentDir: string): Promise<string> {
    try {
      const raw = await readFile(join(agentDir, "settings.json"), "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return "";
      const value = (parsed as Record<string, unknown>).sessionDir;
      if (typeof value !== "string") return "";
      return this.resolvedPath(value);
    } catch {
      return "";
    }
  }

  /**
   * pi 的 session 目录：`sessionDir` 配置 > `PI_CODING_AGENT_SESSION_DIR` > pi settings.json
   * > `agentDir/sessions`。
   *
   * 启动参数会传 `--agent-dir`/`--session-dir`（或继承同名环境变量），pi 会话落在对应目录；
   * 只扫默认目录会在自定义 agentDir 或 pi 侧设了 sessionDir 时把历史全部读丢（T247）。
   */
  private async sessionRoot(): Promise<string> {
    const configured = this.readConfig().sessionDir;
    if (configured) return configured;
    const fromEnv = process.env.PI_CODING_AGENT_SESSION_DIR?.trim();
    const expandedEnv = fromEnv ? this.resolvedPath(fromEnv) : "";
    if (expandedEnv) return expandedEnv;
    const agentDir = this.agentRoot();
    const fromPi = await this.readPiSessionDir(agentDir);
    if (fromPi) return fromPi;
    return join(agentDir, "sessions");
  }

  /** 切换会话：复用池里的进程；没有则新进程 + `--session`（D1）。运行中拒绝（T191）。 */
  private openSessionFile(file: string): Promise<void> {
    if (!file) return Promise.resolve();
    if (blocksIdleCommand(this.vm.getState().run)) {
      this.vm.flash("warn", t(this.vm.getState().locale, "command.busy"));
      return Promise.resolve();
    }
    return this.openInFlight.run(file, () => this.openSessionFileOnce(file));
  }

  /** 打开会话的实际流程；同一 file 的并发调用已被 SingleFlight 合并。 */
  private async openSessionFileOnce(file: string): Promise<void> {
    this.historyPanel.close();
    this.systemPromptPanel.close();
    const existing = this.pool
      .all()
      .find((entry) => entry.key === file || entry.vm.getState().identity.sessionFile === file);
    if (existing) {
      this.pool.activate(existing);
    } else if (!(await this.createSessionSafe(file))) {
      // 切换失败不能提示已切换（pi 缺失/握手失败/无工作区都返回 false）。
      this.vm.flash("error", t(this.vm.getState().locale, "history.switchFailed"));
      return;
    }
    // 一次性确认也进消息流系统提示（D33）；不再使用浮层 toast。
    this.vm.flash("info", t(this.vm.getState().locale, "history.switched"));
  }

  /** 历史面板动作：改完数据后刷新面板与侧边栏。 */
  private async handleHistoryAction(action: HistoryPanelAction): Promise<void> {
    const session = this.session;
    if (!session) return;
    const locale = this.vm.getState().locale;
    // 会话替换类动作（fork/clone/切会话）在运行中拒绝（T191）：aborted 算空闲。
    if (
      (action.action === "fork" || action.action === "clone" || action.action === "open-session") &&
      blocksIdleCommand(this.vm.getState().run)
    ) {
      this.vm.flash("warn", t(locale, "command.busy"));
      return;
    }

    switch (action.action) {
      case "open-session":
        await this.openSessionFile(action.file);
        return;
      case "rename":
        await session.renameSession(action.value);
        break;
      case "fork":
        if (action.entryId && (await session.forkFrom(action.entryId))) {
          this.vm.flash("info", t(locale, "history.forked"));
          this.diffPanel.close();
        }
        break;
      case "clone":
        if (await session.cloneSession()) {
          this.vm.flash("info", t(locale, "history.forked"));
          this.diffPanel.close();
        }
        break;
      case "export": {
        const path = await session.exportSession();
        if (path) {
          // 远端工作区里文件在服务器上，客户端应用打不开：定位 + 提示路径可复制。
          if (exportOpenBehavior(vscode.env.remoteName) === "open") {
            this.vm.flash("info", t(locale, "history.exported", { path }));
            void vscode.env.openExternal(vscode.Uri.file(path));
          } else {
            this.vm.flash("info", t(locale, "history.exportedRemote", { path }));
            void vscode.commands.executeCommand("revealInExplorer", vscode.Uri.file(path));
          }
        } else {
          this.vm.flash("warn", t(locale, "command.export.failed"));
        }
        break;
      }
      case "compact":
        await session.compactSession(action.value);
        break;
    }

    const data = await this.historyData();
    if (data) this.historyPanel.refresh(data);
  }

  /** 会话被替换后的宿主编排：关面板、停子代理、清账本（账本按 VM，必须显式重置）。 */
  private onSessionReplaced(vm: SessionViewModel): void {
    this.diffPanel.close();
    this.editorPanel.close();
    this.sessionPanel.close();
    // 进程内换会话（fork / clone / switch / import）不走进程池的 onDeactivate：
    // 这里也要关，否则面板还是旧会话的上下文，“复制”会拿错东西。
    this.systemPromptPanel.close();
    const running = this.subagents.get(vm);
    // 只取消、不先删：run 结算时 finishSubagent 会把取消态写回卡片（T215）。
    running?.run.cancel();
    this.ledgerFor(vm)?.reset();
  }

  /** 进程内换会话后重排池 key；冲突时先回收占位进程，再把当前 entry 挪过去。 */
  private async rekeySessionEntry(vm: SessionViewModel, previousFile: string | null): Promise<void> {
    const entry = this.pool?.all().find((item) => item.vm === vm);
    const next = vm.getState().identity.sessionFile;
    if (!entry || !next || next === entry.key) return;
    // 原子抢占 key：不再"先查冲突、await 关闭、再 rekey"，避免 await 期间留下过期 key。
    const displaced = this.pool?.rekeyForce(entry, next);
    if (displaced && displaced !== entry) {
      // 同一会话文件被两个进程打开：保留当前刚切换的这个，回收旧的。
      this.diagnostics("session:duplicate", { key: next, previous: previousFile ?? null });
      // 先切到当前 entry，让 displaced 走正常的 onDeactivate（关面板/暂停目标），
      // 而不是 dispose 时直接把 UI 丢回空态。
      if (this.pool?.active === displaced) this.pool?.activate(entry);
      await this.pool?.disposeEntry(displaced, "duplicate-session");
      if (!this.pool?.active) this.pool?.activate(entry);
      vm.flash("warn", t(vm.getState().locale, "session.duplicateReaped"));
    }
  }

  /** 用户输入路径：去引号、展开 `~`，其余原样（绝对/相对由调用方处理）。 */
  private userPath(raw: string): string {
    let value = raw.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (value === "~") return homedir();
    if (value.startsWith("~/") || value.startsWith("~\\")) return join(homedir(), value.slice(2));
    return value;
  }

  /**
   * 配置/环境变量路径归一：去引号、展开 `~`，相对路径按工作区根解析。
   *
   * 扫描历史与传给 pi 的参数必须用同一份绝对路径（pi 子进程的 cwd 是工作区根），
   * 否则相对路径下 pi 写入 A、侧边栏扫 B（T247）。
   */
  private resolvedPath(raw: string): string {
    const expanded = this.userPath(raw);
    if (!expanded) return "";
    if (isAbsolute(expanded)) return expanded;
    const base = this.workspaceCwd ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
    return resolve(base, expanded);
  }

  /**
   * 宿主命令执行（D28）。
   *
   * 只做 RPC / 本地文件能实现的事：不模拟 TUI，不把命令发给 pi。
   */
  private async runHostCommand(command: HostCommandInfo, args: string): Promise<void> {
    const session = this.session;
    if (!session) {
      this.vm.flash("error", t(this.vm.getState().locale, "composer.disabled.crashed"));
      return;
    }
    const locale = this.vm.getState().locale;
    if (command.requiresIdle && blocksIdleCommand(this.vm.getState().run)) {
      this.vm.flash("warn", t(locale, "command.busy"));
      return;
    }

    try {
    switch (command.name) {
      case "model": {
        const models = this.vm.getState().models;
        if (models.length === 0) {
          this.vm.flash("warn", t(locale, "command.noModels"));
          return;
        }
        let target = undefined as (typeof models)[number] | undefined;
        if (args) {
          // 必须先按完整 provider/id 匹配，再退回 id/name；否则 id 自带 "/" 的模型会被截错。
          target =
            models.find((model) => `${model.provider}/${model.id}` === args) ??
            models.find((model) => model.id === args || model.name === args);
          if (!target) {
            const slash = args.indexOf("/");
            if (slash > 0) {
              const provider = args.slice(0, slash);
              const id = args.slice(slash + 1);
              target = models.find((model) => model.provider === provider && (model.id === id || model.name === id));
            }
          }
          if (!target) {
            this.vm.flash("warn", t(locale, "command.modelNotFound", { model: args }));
            return;
          }
        } else {
          const pick = await vscode.window.showQuickPick(
            models.map((model) => ({ label: model.id, description: model.provider, detail: model.name })),
            { placeHolder: t(locale, "command.model.pick") },
          );
          if (!pick) return;
          target = models.find((model) => model.id === pick.label && model.provider === pick.description);
          if (!target) return;
        }
        await session.setModel(target.provider, target.id);
        if (
          this.vm.getState().model?.id === target.id &&
          this.vm.getState().model?.provider === target.provider
        ) {
          this.vm.flash("info", t(locale, "command.modelSet", { model: target.id }));
        } else {
          this.vm.flash("warn", t(locale, "command.failed"));
        }
        return;
      }
      case "thinking": {
        const available = this.vm.getState().thinking.available;
        if (available.length === 0) {
          this.vm.flash("warn", t(locale, "command.noThinking"));
          return;
        }
        let level = args.toLowerCase() as ThinkingLevel | "";
        if (!level) {
          const pick = await vscode.window.showQuickPick(
            available.map((item) => ({ label: item })),
            { placeHolder: t(locale, "command.thinking.pick") },
          );
          if (!pick) return;
          level = pick.label as ThinkingLevel;
        }
        if (!available.includes(level as ThinkingLevel)) {
          this.vm.flash("warn", t(locale, "command.thinkingInvalid", { levels: available.join(", ") }));
          return;
        }
        await session.setThinking(level as ThinkingLevel);
        if (this.vm.getState().thinking.current === level) {
          this.vm.flash("info", t(locale, "command.thinkingSet", { level }));
        } else {
          this.vm.flash("warn", t(locale, "command.failed"));
        }
        return;
      }
      case "name": {
        let name = args;
        if (!name) {
          const current = this.vm.getState().identity.name ?? "";
          const input = await vscode.window.showInputBox({
            prompt: t(locale, "command.name.prompt"),
            value: current,
          });
          if (input === undefined) return;
          name = input.trim();
        }
        if (!name) {
          this.vm.flash("warn", t(locale, "command.nameEmpty"));
          return;
        }
        await session.renameSession(name);
        if (this.vm.getState().identity.name === name) {
          this.vm.flash("info", t(locale, "command.nameSet", { name }));
        } else {
          this.vm.flash("warn", t(locale, "command.failed"));
        }
        return;
      }
      case "copy": {
        const text = await session.readLastAssistantText();
        if (!text.trim()) {
          this.vm.flash("warn", t(locale, "command.nothingToCopy"));
          return;
        }
        try {
          await vscode.env.clipboard.writeText(text);
          this.vm.flash("info", t(locale, "command.copied"));
        } catch (error) {
          this.report("error", error instanceof Error ? error.message : String(error));
        }
        return;
      }
      case "export": {
        const identity = this.vm.getState().identity;
        let target = this.userPath(args);
        if (!target) {
          const picked = await vscode.window.showSaveDialog({
            title: t(locale, "command.export.pick"),
            saveLabel: t(locale, "command.export.save"),
            defaultUri: vscode.Uri.file(
              join(
                this.workspaceCwd ?? process.cwd(),
                `pi-bridge-${identity.sessionId ?? "session"}.html`,
              ),
            ),
            filters: { HTML: ["html"], JSONL: ["jsonl"] },
          });
          if (!picked) return;
          target = picked.fsPath;
        } else if (!isAbsolute(target)) {
          // 相对路径按工作区解析，避免交给 pi 后按它的 cwd 解析出另一个位置。
          target = resolve(this.workspaceCwd ?? process.cwd(), target);
        }
        try {
          await mkdir(dirname(target), { recursive: true });
        } catch (error) {
          this.report("error", `export: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        try {
          const info = await stat(target);
          if (info.isDirectory()) {
            this.vm.flash("warn", t(locale, "command.export.targetIsDirectory", { path: target }));
            return;
          }
          if (info.isFile()) {
            const overwrite = await vscode.window.showWarningMessage(
              t(locale, "command.export.overwrite", { path: target }),
              { modal: true },
              t(locale, "command.export.overwriteRun"),
            );
            if (overwrite !== t(locale, "command.export.overwriteRun")) return;
          }
        } catch (error) {
          // 只有"目标不存在"可以继续；其它 fs 错误（权限/只读）必须报出来并中止（T232）。
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "ENOENT") {
            this.report("error", `export: ${error instanceof Error ? error.message : String(error)}`);
            return;
          }
        }
        if (target.toLowerCase().endsWith(".jsonl")) {
          if (!identity.sessionFile) {
            this.vm.flash("warn", t(locale, "command.export.noSessionFile"));
            return;
          }
          try {
            await copyFile(identity.sessionFile, target);
            this.vm.flash("info", t(locale, "command.exported", { path: target }));
          } catch (error) {
            this.report("error", `export jsonl: ${error instanceof Error ? error.message : String(error)}`);
          }
          return;
        }
        const path = await session.exportSession(target);
        if (path) this.vm.flash("info", t(locale, "command.exported", { path }));
        else this.vm.flash("warn", t(locale, "command.export.failed"));
        return;
      }
      case "import": {
        let source = this.userPath(args);
        if (source && !isAbsolute(source)) source = resolve(this.workspaceCwd ?? process.cwd(), source);
        if (!source) {
          const picked = await vscode.window.showOpenDialog({
            title: t(locale, "command.import.pick"),
            canSelectMany: false,
            filters: { JSONL: ["jsonl"] },
            openLabel: t(locale, "command.import.open"),
          });
          source = picked?.[0]?.fsPath ?? "";
          if (!source) return;
        }
        let header = null as Awaited<ReturnType<typeof readSessionFileHeader>>;
        try {
          header = await readSessionFileHeader(source);
        } catch (error) {
          this.report("error", t(locale, "command.import.readFailed", {
            reason: error instanceof Error ? error.message : String(error),
          }));
          return;
        }
        if (!header) {
          this.vm.flash("warn", t(locale, "command.import.invalid"));
          return;
        }
        const mismatch = this.workspaceCwd !== null && header.cwd !== this.workspaceCwd;
        const confirm = await vscode.window.showWarningMessage(
          mismatch
            ? t(locale, "command.import.cwdMismatch", { path: source, cwd: header.cwd })
            : t(locale, "command.import.confirm", { path: source }),
          { modal: true },
          t(locale, "command.import.run"),
        );
        if (confirm !== t(locale, "command.import.run")) return;
        if (await session.switchSession(source)) this.vm.flash("info", t(locale, "command.imported"));
        return;
      }
      case "settings":
        this.openSettingsPanel();
        return;
      case "session": {
        const state = this.vm.getState();
        this.sessionPanel.show({
          name: state.identity.name,
          file: state.identity.sessionFile,
          id: state.identity.sessionId,
          connection: state.connection,
          model: state.model ? `${state.model.provider}/${state.model.id}` : "—",
          thinking: state.thinking.current ?? "—",
          messages: state.counts.messages,
          pending: state.counts.pending,
          stats: state.stats,
          process: state.process,
          remote: state.remoteName,
        });
        return;
      }
      case "fork":
      case "resume":
      case "tree":
        await this.openHistoryPanel();
        return;
      case "clone": {
        const confirm = await vscode.window.showWarningMessage(
          t(locale, "command.clone.confirm"),
          { modal: true },
          t(locale, "command.clone.run"),
        );
        if (confirm !== t(locale, "command.clone.run")) return;
        if (await session.cloneSession()) this.vm.flash("info", t(locale, "command.cloned"));
        return;
      }
      default:
        this.vm.flash("warn", t(locale, "command.notImplemented", { name: command.name }));
    }
    } catch (error) {
      this.report("error", `/${command.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** DiffPanel 决定路由：LSP 写类审批（T188）走临时回调，其余仍进对话框回包。 */
  private onDiffDecision(id: string, response: DialogResponse): void {
    const pending = this.pendingLspApprovals.get(id);
    if (pending) {
      this.pendingLspApprovals.delete(id);
      const approved =
        "value" in response && (response.value === "Apply" || response.value === "Apply all");
      pending(approved);
      return;
    }
    this.respondDialog(id, response);
  }

  /** LSP 写类能力的审批：用 DiffPanel 展示每文件 before/after，等待 Apply/Reject（T188）。 */
  private requestLspWrite(
    files: Array<{ path: string; before: string; after: string }>,
    title: string,
  ): Promise<boolean> {
    const id = `lsp-write-${++this.lspApprovalSeq}`;
    const viewFiles: DiffFileView[] = files.map((file) =>
      diffFileFromProposal({ path: file.path, existed: true, before: file.before, after: file.after }),
    );
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pendingLspApprovals.delete(id)) return;
        resolve(false);
      }, 120_000);
      this.pendingLspApprovals.set(id, (ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
      try {
        this.diffPanel.show({ id, title, toolName: "vscode_lsp", command: null, files: viewFiles });
      } catch {
        clearTimeout(timer);
        this.pendingLspApprovals.delete(id);
        resolve(false);
      }
    });
  }

  /** 统一的审批回包入口：Apply / Apply all 时记住文件，供 git 撤销。 */
  private respondDialog(id: string, response: DialogResponse): void {
    const dialog = this.vm.getState().dialogs.find((item) => item.id === id);

    // 危险命令里选「编辑后运行」：先把选择的语义回给 guard（原调用按 block 结算），
    // 再拿修改后的命令走 `bash` RPC 执行（T25）。
    const shellProposal = dialog?.method === "select" ? dialog.proposal : undefined;
    if (shellProposal && "value" in response && response.value === "Edit & run") {
      this.session?.respondDialog(id, response);
      void this.editAndRunShell(shellProposal.command, this.vm.getState().locale);
      return;
    }
    // 选项值 → 卡片标记：`Run` / `Run anyway` 是"已批准"，不是拒绝。
    // shell 审批也会带提案（files 为空），所以按"有没有文件"区分 applied/approved。
    let mark: ReturnType<typeof approvalMarkFor> = null;
    if (dialog?.method === "select" && dialog.proposal && "value" in response) {
      mark = approvalMarkFor(response.value, dialog.proposal.files.length);
      const toolCallId = proposalToolCallId(dialog.title);
      if (toolCallId && mark) this.ledger.mark(toolCallId, mark);
    }
    if (mark === "applied" && dialog) {
      const toolCallId = proposalToolCallId(dialog.title);
      if (toolCallId) void this.ledger.rememberProposal(toolCallId);
    }
    this.session?.respondDialog(id, response);
  }

  /**
   * 审批结束后回看 diff（F01）：按 toolCallId 读 spool，用只读面板打开。
   *
   * 提案在 spool 里只保留 24 小时，过期就给明确提示，而不是打开一个空白面板。
   */
  private async openProposalDiff(toolCallId: string): Promise<void> {
    const locale = this.vm.getState().locale;
    const detail = await readProposalDetail(
      this.guardSpoolDir,
      toolCallId,
      this.vm.getState().identity.sessionId ?? undefined,
    );
    if (!detail) {
      this.vm.flash("warn", t(locale, "approval.expired"));
      return;
    }

    const files: DiffFileView[] = detail.files.map(diffFileFromProposal);

    this.diffPanel.show({
      id: toolCallId,
      title: `${t(locale, "approval.title")} · ${detail.toolName}`,
      toolName: detail.toolName,
      command: detail.command,
      files,
      readOnly: true,
    });
  }

  /**
   * 工具卡片的图片缩略图（T28）：按需读盘，失败静默回 null。
   *
   * 只读工作区内、≤ 400KB 的图片；边界与错误处理都在 `core/thumbnails.ts`。
   */
  private async sendThumbnail(requestId: string, path: string): Promise<void> {
    const cwd = this.workspaceCwd;
    if (!cwd) {
      this.provider.post({ kind: "tool/thumbnail", requestId, dataUrl: null });
      return;
    }
    const loaded = await loadThumbnail(path, {
      cwd,
      readFile,
      realpath: (target) => realpath(target),
      stat: async (target) => {
        const info = await stat(target);
        return { size: info.size };
      },
    });
    this.provider.post({ kind: "tool/thumbnail", requestId, dataUrl: loaded?.dataUrl ?? null });
  }

  /**
   * 输入区快捷开关写自动批复三连（T26）。
   *
   * 走 `workspace.getConfiguration().update`，与设置面板同一条路径；
   * 写完立刻刷新 VM，界面上的开关与状态抽屉读的是同一份状态（D16）。
   */
  private async setApprovalMode(message: {
    key: "write" | "bash" | "other";
    value: string;
  }): Promise<void> {
    const configKey =
      message.key === "write" ? "editApproval" : message.key === "bash" ? "bashApproval" : "otherApproval";
    const allowed: Record<string, string[]> = {
      editApproval: ["preview", "perTool", "autoApprove", "auto"],
      bashApproval: ["deny-dangerous", "confirm", "autoApprove", "auto"],
      otherApproval: ["off", "confirm", "autoApprove"],
    };
    if (!(allowed[configKey] ?? []).includes(message.value)) return;
    const config = vscode.workspace.getConfiguration("piBridge");
    const inspected =
      typeof config.inspect === "function" ? config.inspect<string>(configKey) : undefined;
    if (inspected?.workspaceFolderValue !== undefined || inspected?.workspaceValue !== undefined) {
      this.report("warn", t(this.vm.getState().locale, "settings.scopeOverride", { key: configKey }));
      return;
    }
    const previous = config.get<string>(configKey);
    try {
      await config.update(configKey, message.value, vscode.ConfigurationTarget.Global);
      if (config.get<string>(configKey) !== message.value) {
        this.report("warn", t(this.vm.getState().locale, "settings.scopeOverride", { key: configKey }));
        return;
      }
      if (!(await this.writeGuardConfig())) {
        // guard 没拿到新模式：回滚配置，不能只改 UI 让策略看起来生效。
        await config.update(configKey, previous, vscode.ConfigurationTarget.Global);
        return;
      }
      const settings = this.readClientSettings();
      this.fallbackVm.setSettings(settings);
      for (const entry of this.pool?.all() ?? []) entry.vm.setSettings(settings);
      // 快捷条改了配置：设置面板若开着要同步，否则两边显示不一致。
      this.settingsPanel.syncValues(this.settingsGroups(), [
        "editApproval",
        "bashApproval",
        "otherApproval",
      ]);
      this.vm.flash("info", t(this.vm.getState().locale, "approval.modeSet", { mode: message.value }));
    } catch (error) {
      this.vm.addNotice("error", error instanceof Error ? error.message : String(error));
    }
  }

/**
   * 危险 shell 的模态确认（T25）：返回用户的选择。
   *
   * `always`（不可逆）要多问一次；`Edit & run` 交给调用方去拿修改后的命令。
   */
  private async confirmDangerousShell(
    command: string,
    decision: Extract<ReturnType<typeof decideShellCommand>, { kind: "dangerous" }>,
    locale: Locale,
  ): Promise<"run" | "edit" | "cancel"> {
    const runLabel = decision.level === "always" ? t(locale, "approval.runAnyway") : t(locale, "approval.run");
    const editLabel = t(locale, "approval.editRun");
    const cancelLabel = t(locale, "dialog.select.cancel");
    const [primary, secondary, cancel] = [runLabel, editLabel, cancelLabel];

    const detail = `${command}\n\n${t(locale, "guard.dangerous.reason", { rule: decision.rule })}`;
    const choice = await vscode.window.showWarningMessage(
      t(locale, "approval.dangerTitle"),
      { modal: true, detail },
      primary,
      secondary,
      cancel,
    );
    if (choice === cancel || choice === undefined) return "cancel";
    if (choice === secondary) return "edit";

    if (decision.level === "always") {
      const confirm = await vscode.window.showWarningMessage(
        t(locale, "approval.irreversibleTitle"),
        { modal: true, detail: command },
        t(locale, "guard.dangerous.confirmRun"),
      );
      if (confirm !== t(locale, "guard.dangerous.confirmRun")) return "cancel";
    }
    return "run";
  }

  /**
   * 执行前复检并运行：编辑后的命令同样要过 `decideShellCommand`。
   *
   * 没有这一步，"把危险命令改一版再跑"就成了绕过策略的后门（T25 的安全边界）。
   * 改出来的命令若仍然危险，就再问一次；最多回环 3 次，之后按取消处理。
   */
  private async runCheckedShell(
    command: string,
    locale: Locale,
    depth = 0,
    excludeFromContext = false,
  ): Promise<boolean> {
    const session = this.session;
    if (!session) return false;

    const decision = decideShellCommand(command, {
      ...this.readGuardConfig(),
      cwd: this.workspaceCwd ?? undefined,
    });

    if (decision.kind === "dangerous") {
      if (depth >= 3) return false;
      const choice = await this.confirmDangerousShell(command, decision, locale);
      if (choice === "edit") {
        const edited = await this.editShellCommand(command, locale);
        return edited ? this.runCheckedShell(edited, locale, depth + 1, excludeFromContext) : false;
      }
      if (choice !== "run") return false;
    } else if (decision.kind === "confirm") {
      const run = await vscode.window.showWarningMessage(
        t(locale, "shell.confirmTitle"),
        { modal: true, detail: command },
        t(locale, "shell.run"),
      );
      if (run !== t(locale, "shell.run")) return false;
    }

    await session.runBash(command, excludeFromContext);
    return true;
  }

  /** 让用户改一版命令；取消返回 null。 */
  private async editShellCommand(command: string, locale: Locale): Promise<string | null> {
    const edited = await vscode.window.showInputBox({
      title: t(locale, "approval.editTitle"),
      prompt: t(locale, "approval.editPrompt"),
      value: command,
      ignoreFocusOut: true,
    });
    const trimmed = edited?.trim();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  }

  /** 审批卡里选「编辑后运行」：编辑 → 复检 → 执行修改版。 */
  private async editAndRunShell(command: string | null, locale: Locale): Promise<void> {
    if (!command) return;
    const edited = await this.editShellCommand(command, locale);
    if (!edited) return;
    if (!(await this.runCheckedShell(edited, locale))) {
      this.vm.flash("info", t(locale, "shell.cancelled"));
    }
  }

  /**
   * 自动批复判定（D23）：只处理写盘/命令提案，策略每次重读所以改设置立即生效。
   *
   * 返回 `true` 前必须先把账本记成 `auto` 并登记撤销文件——桥随后会回 Apply，
   * 之后 `onToolExecutionEnd` 用这份账本把卡片标成「自动应用」。
   */
  private autoApproveRequest(vm: SessionViewModel, request: DialogRequest): boolean {
    const policy = this.readClientSettings().approval;
    const toolCallId = planAutoApproval(request, policy);
    if (!toolCallId) {
      // 只在确实开了自动批复时记录"为什么没批"，避免正常审批刷日志。
      if (policy.write !== "preview" || policy.bash !== "deny-dangerous" || policy.other !== "off") {
        const proposal = request.method === "select" ? request.proposal : undefined;
        const why = !proposal
          ? "no proposal"
          : proposal.reason
            ? `proposal reason: ${proposal.reason}`
            : `policy ${autoApproveCategory(proposal.toolName)}=off`;
        this.outputs.log(`[auto-approve] skip ${proposal?.toolName ?? request.method}: ${why}`);
      }
      return false;
    }
    const ledger = this.ledgerFor(vm);
    if (!ledger) return false;
    ledger.mark(toolCallId, "auto");
    void ledger.rememberProposal(toolCallId);
    return true;
  }

  /**
   * 工具结束时收尾：标注审批结果；auto 模式下把文件纳入撤销集合。
   *
   * auto 模式现在也写只读提案（用于 diff/撤销），existed 从提案里取；拿不到再退回 args。
   */
  private onToolExecutionEnd(vm: SessionViewModel, toolCallId: string, toolName: string): void {
    const ledger = this.ledgerFor(vm);
    if (!ledger) return;
    const approval = ledger.take(toolCallId);
    if (approval) {
      vm.markToolApproval(toolCallId, approval);
      // auto-approve 路径的 rememberProposal 是异步且可能读不到 spool；结束时再登记一次（幂等）。
      if (approval === "auto") void ledger.rememberProposal(toolCallId);
      return;
    }
    if (toolName !== "edit" && toolName !== "write") return;
    if (this.readGuardConfig().editApproval !== "auto") return;

    const node = vm
      .getMessages()
      .find((message) => message.kind === "tool" && message.toolCallId === toolCallId);
    if (!node || node.kind !== "tool") return;
    const raw = node.args.path ?? node.args.file_path ?? node.args.file;
    if (typeof raw !== "string" || raw.trim().length === 0) return;

    const path = raw.trim();
    vm.markToolApproval(toolCallId, "auto");
    void this.recordAutoChange(ledger, vm, toolCallId, path);
  }

  /** auto 模式收尾：优先用提案里的 existed 判断"原来是否存在"，避免误删未跟踪旧文件。 */
  private async recordAutoChange(
    ledger: ApprovalLedger,
    vm: SessionViewModel,
    toolCallId: string,
    path: string,
  ): Promise<void> {
    const detail = await readProposalDetail(
      this.guardSpoolDir,
      toolCallId,
      vm.getState().identity.sessionId ?? undefined,
    );
    const file = detail?.files[0];
    await ledger.recordAuto(path, file?.existed ?? true);
  }

  /** 用 git 撤销已应用的文件；非 git 仓库明确拒绝。 */
  private async revertLastChange(): Promise<void> {
    if (!this.ledger.hasChanges || !this.workspaceCwd) return;
    const locale = this.vm.getState().locale;
    if (this.vm.getState().git.isRepo === false) {
      this.report("warn", t(locale, "revert.notGit"));
      return;
    }

    try {
      const count = await this.ledger.revert();
      this.vm.flash("info", t(locale, "revert.done", { count }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.report("error", t(locale, "revert.failed", { error: message }));
    }
  }

  /**
   * 打开写盘审批的 diff 面板：读完整提案 → 计算行级 hunks → 渲染。
   *
   * 提案读不到时退化成"仅文件列表"，不阻塞审批。
   */
  private async openDiff(id: string): Promise<void> {
    const dialog = this.vm.getState().dialogs.find((item) => item.id === id);
    if (!dialog || dialog.method !== "select" || !dialog.proposal) return;

    const toolCallId = proposalToolCallId(dialog.title);
    const detail = toolCallId
      ? await readProposalDetail(
          this.guardSpoolDir,
          toolCallId,
          this.vm.getState().identity.sessionId ?? undefined,
        )
      : null;

    const files: DiffFileView[] = detail
      ? detail.files.map(diffFileFromProposal)
      : dialog.proposal.files.map((file) => ({ path: file.path, hunks: [], ...(file.truncated ? { truncated: true } : {}) }));

    this.diffPanel.show({
      id,
      title: `${t(this.vm.getState().locale, "approval.title")} · ${dialog.proposal.toolName}`,
      toolName: dialog.proposal.toolName,
      command: detail?.command ?? dialog.proposal.command,
      files,
    });
  }

  /** 「引用选区」命令：读编辑器选区，变成带 path/lines 的 pill（docs/architecture.md §6.1）。 */
  private async referenceSelection(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    // 与 `vscode_editor` / `#piSelection` / Add-Fix 同一份口径：Output/webview/git diff
    // 也有 `activeTextEditor`，把日志当成“选中的代码”送进对话是错的（D16）。
    if (!isFileEditor(editor) || !editor) {
      this.vm.flash("warn", t(this.vm.getState().locale, "composer.selectionOnly"));
      return;
    }
    if (editor.selection.isEmpty) {
      this.vm.flash("warn", t(this.vm.getState().locale, "composer.selectionOnly"));
      return;
    }

    const document = editor.document;
    const selection = editor.selection;
    const code = trimSelectionText(
      document.getText(selection),
      selection.start.line,
      selection.end.line,
      selection.end.character,
    );
    // 路径口径只留一份：工作区外不报绝对路径，untitled 标出来（R5）。
    const path = displayDocumentPath(document.uri, document.fileName ?? document.uri.fsPath);
    const startLine = selection.start.line + 1;
    // 与 `#piSelection` / Add / Fix 同口径：选中整行时不多报一行。
    const endLine = selectionEndLine(selection.start.line, selection.end.line, selection.end.character);

    const pill: ComposerPill = {
      id: `selection-${Date.now()}`,
      kind: "selection",
      path,
      startLine,
      endLine,
      language: document.languageId,
      code,
      label: `${path}:${startLine}-${endLine}`,
    };
    this.provider.postWhenReady({ kind: "composer/pill", pill });
    await vscode.commands.executeCommand("piBridge.chat.focus");
  }

  /** 没有会话时按连接状态给出准确提示（不是永远"正在连接"）。 */
  private flashConnectionIssue(): void {
    const state = this.vm.getState();
    const key =
      state.connection === "missing"
        ? "composer.disabled.missing"
        : state.connection === "crashed"
          ? "composer.disabled.crashed"
          : "composer.disabled.connecting";
    this.vm.flash("warn", t(state.locale, key));
  }

  /** 是否影响 guard 配置（C 层，每次 tool_call 从文件读取）。 */
  private isGuardSetting(key: string): boolean {
    return (GUARD_SETTING_KEYS as readonly string[]).includes(key);
  }

  /** 读 guard 配置（C 层）：审批策略、保护路径、危险命令、spool/超时。 */
  private readGuardConfig(): ReturnType<typeof readGuardSettings> & { readOnlyTools: string[]; dirtyPaths: string[] } {
    return {
      ...readGuardSettings(this.configReader(), this.guardSpoolDir, this.currentLocale()),
      // 只读的 `vscode_*` 不该进审批链（D30）：白名单由能力表派生，新增执行类工具不会被顺带放行。
      readOnlyTools: readOnlyHostTools(this.vscodeCapabilities()),
      // 脏缓冲区保护（T186）：命中的 edit/write 必须弹审批卡。
      dirtyPaths: dirtyFilePaths(),
    };
  }

  /** 原子写 guard 配置；写失败返回 false（guard 继续使用旧文件，调用方不得报"已保存"）。 */
  private writeGuardConfig(config = this.readGuardConfig()): Promise<boolean> {
    // 串行化：设置面板保存与 onConfigurationChanged 会同时触发，并发写同一文件会撞临时名。
    const run = async (): Promise<boolean> => {
      try {
        const json = `${JSON.stringify(config)}\n`;
        // 面板保存与配置监听会各触发一次；磁盘内容已相同就不重复写（也避免重复报错）。
        // 必须读文件比较：多个窗口共享同一个 globalStorage，内存缓存会把别人的写当成自己的。
        if (existsSync(this.guardConfigPath)) {
          try {
            if ((await readFile(this.guardConfigPath, "utf8")) === json) return true;
          } catch {
            // 读失败就继续走覆盖写。
          }
        }
        await mkdir(dirname(this.guardConfigPath), { recursive: true });
        // 原子写：guard 可能正在读，不能让它看到半截 JSON 后静默退回旧配置。
        await writeFileAtomic(this.guardConfigPath, json);
        this.lastGuardError = { text: "", at: 0 };
        return true;
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        this.outputs.log(`[guard] 配置写入失败: ${text}`);
        // 安全开关可能没生效：必须系统通知，不能只写日志；面板保存与监听器会各写一次，同文去重。
        const message = t(this.currentLocale(), "guard.configWriteFailed", { reason: text });
        if (message !== this.lastGuardError.text || Date.now() - this.lastGuardError.at > 5000) {
          this.lastGuardError = { text: message, at: Date.now() };
          this.report("error", message);
        }
        return false;
      }
    };
    this.guardWriteChain = this.guardWriteChain.then(run, run);
    return this.guardWriteChain;
  }

  /** C 层设置里的输入限制（每次读取，改配置立即生效）。 */
  private promptLimits(): ReturnType<typeof readPromptLimits> {
    return readPromptLimits(this.configReader());
  }

  /** 启动：没有活跃会话时创建；已有活跃会话则不打断（detect/重载走这里）。 */
  private start(): Promise<void> {
    if (this.startInFlight) return this.startInFlight;
    this.startInFlight = this.ensureSession().finally(() => {
      this.startInFlight = null;
    });
    return this.startInFlight;
  }

  /** 初始激活/重新检测：只在没有活跃会话时新建。 */
  private async ensureSession(): Promise<void> {
    if (this.active) return;
    await this.createSessionSafe();
  }

  /**
   * 启动/切换会话的异常收口，返回是否未抛错。
   *
   * 调用方可能是 `void` 包的命令/回调，抛出去会变 unhandledRejection 且 UI 停在 starting（T247）。
   */
  private async createSessionSafe(sessionFile?: string): Promise<boolean> {
    try {
      return await this.createSession(sessionFile);
    } catch (error) {
      this.reportStartFailure(error);
      return false;
    }
  }

  /** 启动异常收口：完整错误（含栈）进输出通道；无活跃会话时把可见 VM 置为「启动失败」引导（T247）。 */
  private reportStartFailure(error: unknown): void {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    this.outputs.log(`[session] 启动失败: ${message}`);
    if (!this.active && !this.disposed) {
      this.fallbackVm.setConnection("crashed");
      this.fallbackVm.setGuide({ reason: "startup-failed", installCommand: INSTALL_COMMAND });
    }
  }

  /**
   * 组装一次 spawn 的 argv/env（每次 start/restart 都调用）。
   *
   * 关键：shim 注入、`PI_BRIDGE_*` 环境变量、guard 配置都必须在**每次启动时现读**，
   * 不能在 createSession 里冻结——否则改开关后"重启 pi"仍用旧参数，恢复会话复用旧进程
   * 时更是完全没有 shim。
   */
  private async buildSessionLaunch(
    executable: string,
    cwd: string,
    sessionFile: string | undefined,
    vm: SessionViewModel,
  ): Promise<{ args: string[]; extraEnv: Record<string, string>; executable: string }> {
    const config = this.readConfig();
    const guardScript = join(this.context.extensionUri.fsPath, "dist", "pi-guard.js");
    const guardAvailable = existsSync(guardScript);
    const guardConfig = this.readGuardConfig();
    if (guardAvailable) await this.writeGuardConfig(guardConfig);
    else this.outputs.log("[guard] dist/pi-guard.js 不存在，写入不受拦截");

    const goalEnabled = vscode.workspace.getConfiguration("piBridge").get<boolean>("goalEnabled", false);
    const agentEnabled = vscode.workspace.getConfiguration("piBridge").get<boolean>("subagentEnabled", false);
    const commandScript = join(this.context.extensionUri.fsPath, "dist", "pi-bridge-agent.js");
    const askScript = join(this.context.extensionUri.fsPath, "dist", "pi-bridge-ask.js");
    const askAvailable = existsSync(askScript);
    const commandFlags = [goalEnabled ? "goal" : "", agentEnabled ? "agent" : ""].filter(Boolean).join(",");
    const commandAvailable = commandFlags.length > 0 && existsSync(commandScript);

    // VS Code 能力（D30）：主开关默认开。开关的两个分支都在 `vscodeCapabilities()` 里
    // （主开关 + 终端专用开关），这里只读"筛选后的表"。
    const vscodeToolsEnabled = vscode.workspace
      .getConfiguration("piBridge")
      .get<boolean>("vscodeToolsEnabled", true);
    const vscodeScript = join(this.context.extensionUri.fsPath, "dist", "pi-bridge-vscode.js");
    // 能力表是唯一真源：新增能力只需改 capabilities.ts，这里自动跟进。
    const capabilityNames = Object.keys(this.vscodeCapabilities()).filter((name) => name.startsWith("vscode_"));
    // 能力表已在 `vscodeCapabilities()` 里按开关筛过，这里只把名字翻成短名。
    const vscodeTools = capabilityNames.map((name) => name.replace(/^vscode_/, "")).join(",");
    const vscodeAvailable = vscodeToolsEnabled && vscodeTools.length > 0 && existsSync(vscodeScript);

    const liveModel = vm.getState().model;
    const args = buildPiArgs({
      ...config,
      provider: liveModel?.provider || config.provider,
      model: liveModel?.id || config.model,
      thinkingLevel: vm.getState().thinking.current ?? config.thinkingLevel,
      guardScript: guardAvailable ? guardScript : undefined,
      commandScript: commandAvailable ? commandScript : undefined,
      askScript: askAvailable ? askScript : undefined,
      vscodeScript: vscodeAvailable ? vscodeScript : undefined,
      // 让 pi 认为搜索工具齐备，避免它自动加 "Use bash for file operations"。
      extraTools: ["grep", "find", "ls"],
    });
    if (sessionFile && config.sessionPersistence !== false) args.push("--session", sessionFile);

    const extraEnv: Record<string, string> = {};
    if (guardAvailable) {
      extraEnv.PI_BRIDGE_GUARD_CONFIG_FILE = this.guardConfigPath;
      extraEnv.PI_BRIDGE_GUARD_CONFIG = JSON.stringify(guardConfig);
    }
    if (commandAvailable) extraEnv.PI_BRIDGE_COMMANDS = commandFlags;
    if (vscodeAvailable) extraEnv.PI_BRIDGE_VSCODE_TOOLS = vscodeTools;
    if (commandAvailable && agentEnabled) {
      const model = vm.getState().model;
      extraEnv.PI_BRIDGE_SUBAGENT = JSON.stringify({
        executable,
        cwd,
        agentDir: config.agentDir,
        provider: model?.provider ?? config.provider,
        model: model?.id ?? config.model,
        timeoutMs: vscode.workspace
          .getConfiguration("piBridge")
          .get<number>("subagentTimeoutMs", SUBAGENT_TIMEOUT_MS),
        roles: vscode.workspace.getConfiguration("piBridge").get<unknown>("subagentRoles", {}),
      });
      // 诊断只在显式开启时写（避免生产环境持续写 globalStorage）。
      if (process.env.PI_BRIDGE_DIAGNOSTICS === "1") {
        extraEnv.PI_BRIDGE_AGENT_DIAG = "1";
        extraEnv.PI_BRIDGE_DIAG_DIR = this.context.globalStorageUri.fsPath;
      }
    }
    this.outputs.log(
      `[commands] shim=${commandAvailable ? commandScript : "off"} ask=${askAvailable ? askScript : "off"} flags=${commandFlags || "-"} subagentEnv=${agentEnabled ? "on" : "off"} vscode=${vscodeAvailable ? vscodeTools : "off"}`,
    );
    return { args, extraEnv, executable };
  }

  /**
   * 创建一个会话进程并激活；旧会话保留为后台，由 LRU 在超出上限或空闲超时回收。
   *
   * @param sessionFile 要恢复的会话文件；省略则新建会话
   */
  private async createSession(sessionFile?: string): Promise<boolean> {
    this.diagnostics("session:create", { sessionFile: sessionFile ?? null });
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!cwd) {
      this.diagnostics("session:no-workspace");
      // 有活跃会话时不能把它的 connection/guide 改掉（失败只影响本次新建）。
      if (!this.active) {
        this.fallbackVm.setConnection("missing");
        this.fallbackVm.setGuide({ reason: "no-workspace", installCommand: INSTALL_COMMAND });
      }
      return false;
    }

    this.workspaceCwd = cwd;
    // 无活跃会话时界面绑定的是 fallbackVm：启动/握手可能耗时甚至失败，
    // 先写入 starting 状态与当前目录历史，避免“像没连上 pi”时既无引导也无历史（T247）。
    if (!this.active) {
      this.fallbackVm.setConnection("starting");
      this.fallbackVm.setGuide(null);
      void this.refreshRecentSessions(this.fallbackVm, cwd);
    }
    this.vm.setTrusted(vscode.workspace.isTrusted);
    // 每个会话一套独立的 VM：必须在 detectGit/创建 session 之前建好，否则状态写到旧 VM。
    const vm = new SessionViewModel(this.currentLocale());
    vm.setSettings(this.readClientSettings());
    vm.setTrusted(vscode.workspace.isTrusted);
    vm.setRemoteName(remoteLabel(vscode.env.remoteName));
    const ledger = this.createLedger(vm);
    // git 探测不阻塞 pi 启动（远端盘/大仓库时 git 可能很慢）。
    void this.detectGit(cwd, vm, ledger);

    const config = this.readConfig();
    const probe = await resolvePiExecutable({ configured: config.executablePath });
    if (!probe) {
      this.diagnostics("session:pi-not-found");
      this.outputs.log("[pi] 未找到可执行文件（config → PI_BIN → PATH → ~/.pi/agent/bin/pi）");
      if (!this.active) {
        this.fallbackVm.setConnection("missing");
        this.fallbackVm.setGuide({ reason: "pi-missing", installCommand: INSTALL_COMMAND });
      }
      return false;
    }
    if (this.disposed) return false;

    this.diagnostics("session:pi-found", { source: probe.source });
    this.outputs.log(`[pi] executable=${probe.path} (${probe.source})`);

    // guard 配置在每次 spawn 前重建；shim 的注入与 env 由 buildSessionLaunch 现读配置。
    this.guardSpoolDir = join(this.context.globalStorageUri.fsPath, "spool");
    this.guardConfigPath = join(this.context.globalStorageUri.fsPath, "guard-config.json");
    const launch = await this.buildSessionLaunch(probe.path, cwd, sessionFile, vm);
    const args = launch.args;
    const extraEnv = launch.extraEnv ?? {};
    this.outputs.log(`[pi] argv=${JSON.stringify([launch.executable, ...args])}`);

    const session: PiSession = new PiSession({
      vm,
      executable: launch.executable,
      cwd,
      args,
      initialLaunch: launch,
      getLocale: () => vm.getState().locale,
      log: (line) => this.outputs.log(line),
      logPi: (chunk) => this.outputs.logPi(chunk),
      report: (level, text) => this.report(level, text),
      notify: (level, text) => this.notify(level, text),
      onComposerText: (text) => this.provider.postWhenReady({ kind: "composer/text", text }),
      getDialogTimeoutMs: () => vscode.workspace.getConfiguration("piBridge").get<number>("dialogTimeoutMs", 0),
      onLocalNewSession: () => void this.newSession(),
      openEditorDialog: (request) => this.editorPanel.open(request),
      extraEnv,
      buildLaunch: async () => {
        // 重启/恢复时重新解析可执行文件与配置；sessionFile 取当前身份（fork/switch 后会变）。
        const current = await resolvePiExecutable({ configured: this.readConfig().executablePath });
        const file = vm.getState().identity.sessionFile ?? sessionFile;
        return this.buildSessionLaunch(current?.path ?? probe.path, cwd, file, vm);
      },
      loadProposal: (toolCallId) =>
        readProposal(this.guardSpoolDir, toolCallId, vm.getState().identity.sessionId ?? undefined),
      onProposalAttached: (id) => {
        if (!vscode.workspace.getConfiguration("piBridge").get<boolean>("autoOpenDiffPanel", true)) return;
        // 只有带文件的提案才有 diff 可看；MCP / 未知工具的提案只有参数摘要（F03），别弹空面板。
        const dialog = vm.getState().dialogs.find((item) => item.id === id);
        if (dialog?.method !== "select" || !dialog.proposal || dialog.proposal.files.length === 0) return;
        void this.openDiff(id);
      },
      autoDecide: (request) => this.autoApproveRequest(vm, request),
      onToolExecutionEnd: (toolCallId, toolName) => this.onToolExecutionEnd(vm, toolCallId, toolName),
      onAgentSettled: () => this.notifyComplete(vm),
      getGoalMaxRounds: () =>
        vscode.workspace.getConfiguration("piBridge").get<number>("goalMaxRounds", DEFAULT_MAX_ROUNDS),
      isGoalEnabled: () => vscode.workspace.getConfiguration("piBridge").get<boolean>("goalEnabled", false),
      runReview: (prompt, signal) => this.runGoalReview(vm, prompt, signal),
      onGoalFinished: () => this.notifyGoal(vm),
      onGoalPaused: (goal) => this.notifyGoalPaused(vm, goal),
      // 目标跨窗口持久化（T190）：按会话文件存 workspaceState；重载后以 paused 恢复。
      loadGoal: (file) => {
        if (!file) return null;
        try {
          if (!existsSync(file)) {
            // 会话文件已删：顺手清掉残留的目标键（T243）。
            const pending = this.context.workspaceState?.update(goalKey(file), undefined);
            void Promise.resolve(pending).then(undefined, () => undefined);
            return null;
          }
          return this.context.workspaceState?.get<GoalState>(goalKey(file)) ?? null;
        } catch {
          return null;
        }
      },
      onGoalChanged: (goal, file) => {
        // 只用会话传下来的目标所属文件（T199）：切换会话时 VM 身份可能已更新，现取会写错 key。
        if (!file) return;
        try {
          const pending = this.context.workspaceState?.update(goalKey(file), goal ?? undefined);
          void pending?.then(undefined, () => undefined);
        } catch {
          // 持久化失败不影响当前会话。
        }
      },
      onSessionReplaced: () => this.onSessionReplaced(vm),
      onSessionFileChanged: (previousFile) => void this.rekeySessionEntry(vm, previousFile),
      isActive: (): boolean => this.active?.session === session,
      hostCall: (request) => {
        // 先取筛选后的表：它同时把全量表填好（`this.capabilities ??=`），供“被开关关掉”的判定用。
        const table = this.vscodeCapabilities();
        return runHostCall(request, table, {
          log: (line) => this.outputs.log(line),
          knownCapabilities: this.capabilities ?? {},
        });
      },
    });

    const entry: SessionEntry = {
      key: sessionFile ?? `new-${++this.newSessionSeq}`,
      session,
      vm,
      ledger,
      lastUsed: Date.now(),
      idleTimer: null,
    };
    this.pool.add(entry);

    let ok = false;
    try {
      ok = await session.start();
    } catch (error) {
      // start() 意外 reject（理论上内部已收口）：先按身份回收池子与子进程，再交给上层收口（T247）。
      this.pool.remove(entry);
      await session.dispose();
      throw error;
    }
    this.diagnostics("session:start-result", { ok, key: entry.key });
    if (!ok) {
      // 失败状态落在临时 VM 上；没有活跃会话时把它回写 fallbackVm，
      // 否则侧边栏永远停在初始 starting、无引导，用户只能重载窗口（T247）。
      if (!this.active && !this.disposed) {
        this.fallbackVm.setConnection(vm.getState().connection);
        this.fallbackVm.setGuide(vm.getState().guide);
      }
      // 按身份移除：此时 entry.key 可能已与别的会话共享。
      this.pool.remove(entry);
      await session.dispose();
      return false;
    }

    const file = vm.getState().identity.sessionFile;
    if (file) {
      const existing = this.pool.rekey(entry, file);
      if (existing) {
        // 并发打开了同一个会话：保留已在池里的进程，新进程立即回收。
        this.diagnostics("session:duplicate", { key: file });
        await this.pool.disposeEntry(entry, "duplicate-session");
        this.pool.activate(existing);
        this.fallbackVm.setGuide(null);
        this.fallbackVm.setConnection("ready");
        this.vm.flash("warn", t(this.vm.getState().locale, "session.alreadyRunning"));
        return true;
      }
    }
    this.pool.activate(entry);
    // 切换成功后 fallback 回到可用的空态，避免之后 onNoActive 时卡在 starting（T247）。
    this.fallbackVm.setGuide(null);
    this.fallbackVm.setConnection("ready");
    void this.refreshRecentSessions(vm, cwd);
    return true;
  }

  /**
   * 空态展示当前目录的最近会话（最多 5 条）。
   *
   * cwd 过滤交给 listSessions 在截断前完成：先取全局 top-N 再筛选，
   * 其它目录的新会话会把当前目录历史挤掉（T247）。
   */
  private async refreshRecentSessions(vm: SessionViewModel, cwd: string): Promise<void> {
    try {
      const sessions = await listSessions({
        root: await this.sessionRoot(),
        currentFile: vm.getState().identity.sessionFile,
        cwd,
        limit: 5,
      });
      vm.setRecentSessions(
        sessions.map((item) => ({
          file: item.file,
          label: item.name || item.firstUserMessage || (item.cwd ? basename(item.cwd) : item.id),
          meta: `${item.model || "—"} · ${formatRelativeTime(item.modifiedAt, vm.getState().locale)}`,
        })),
      );
    } catch (error) {
      this.outputs.log(
        `[sessions] 最近会话读取失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** 新建会话 = 新进程 + 新 VM；旧会话保留为后台，由 LRU 管理（D1）。 */
  private async newSession(): Promise<void> {
    if (!(await this.createSessionSafe())) {
      this.vm.flash("error", t(this.vm.getState().locale, "session.startFailed"));
    }
  }

  /** 手动重启：优先原地重启当前进程；失败则关闭后用同一会话文件重建。 */
  private async restart(): Promise<void> {
    const active = this.active;
    if (active) {
      try {
        await active.session.restart();
      } catch (error) {
        this.outputs.log(
          `[restart] 失败: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (active.session.isRunning) return;
      const file = active.vm.getState().identity.sessionFile ?? undefined;
      await this.pool.disposeEntry(active, "restart-failed");
      if (!(await this.createSessionSafe(file))) {
        this.vm.flash("error", t(this.vm.getState().locale, "session.startFailed"));
      }
      return;
    }
    await this.start();
  }

  /** 配置变更：语言立即生效，其余提示"需重启 pi"（settings-mapping.md §0）。 */
  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (!event.affectsConfiguration("piBridge")) return;
    if (event.affectsConfiguration("piBridge.language")) {
      const locale = this.currentLocale();
      this.fallbackVm.setLocale(locale);
      for (const entry of this.pool?.all() ?? []) entry.vm.setLocale(locale);
      // 标签/枚举文案都要换语言：这是唯一需要整页重绘的设置。
      this.settingsPanel.refresh(this.settingsGroups());
    }
    if (GUARD_SETTING_KEYS.some((key) => event.affectsConfiguration(`piBridge.${key}`))) {
      // guard 每次 tool_call 重新读这个文件，所以 C 层策略改完立即生效。
      // 设置面板自己已经 await 写入并报错，这里静默避免一次保存两条通知。
      const nextGuard = this.readGuardConfig();
      void this.writeGuardConfig(nextGuard).then((written) => {
        // 写失败时 guard 仍在用旧策略，不能再报"守卫已关闭"。
        if (written && nextGuard.allowUnsafe) {
          // 关闭全部写入/命令拦截属于安全相关状态，用 error 级常驻通知提醒。
          this.report("error", t(this.vm.getState().locale, "notice.allowUnsafe"));
        }
      });
    }
    if (
      event.affectsConfiguration("piBridge.showThinking") ||
      event.affectsConfiguration("piBridge.streamingDefault") ||
      event.affectsConfiguration("piBridge.maxPromptImages") ||
      event.affectsConfiguration("piBridge.sendKey") ||
      event.affectsConfiguration("piBridge.queueModifier") ||
      event.affectsConfiguration("piBridge.notifyOnComplete") ||
      event.affectsConfiguration("piBridge.extensionUiLayout") ||
      event.affectsConfiguration("piBridge.drawerHeight") ||
      event.affectsConfiguration("piBridge.editApproval") ||
      event.affectsConfiguration("piBridge.bashApproval") ||
      event.affectsConfiguration("piBridge.otherApproval")
    ) {
      const settings = this.readClientSettings();
      this.fallbackVm.setSettings(settings);
      for (const entry of this.pool?.all() ?? []) entry.vm.setSettings(settings);
    }
    if (
      event.affectsConfiguration("piBridge.executablePath") ||
      event.affectsConfiguration("piBridge.extraArgs") ||
      event.affectsConfiguration("piBridge.provider") ||
      event.affectsConfiguration("piBridge.model") ||
      event.affectsConfiguration("piBridge.thinkingLevel") ||
      event.affectsConfiguration("piBridge.enabledModels") ||
      event.affectsConfiguration("piBridge.agentDir") ||
      event.affectsConfiguration("piBridge.sessionDir") ||
      event.affectsConfiguration("piBridge.sessionPersistence") ||
      event.affectsConfiguration("piBridge.goalEnabled") ||
      event.affectsConfiguration("piBridge.subagentEnabled") ||
      event.affectsConfiguration("piBridge.subagentTimeoutMs") ||
      event.affectsConfiguration("piBridge.vscodeToolsEnabled") ||
      event.affectsConfiguration("piBridge.terminalToolEnabled") ||
      event.affectsConfiguration("piBridge.subagentRoles")
    ) {
      // 这些项进入 argv/env（模型、--agent-dir、-e shim 开关）。按契约不静默重启，
      // 只提示；`restartPi` 现在会重新组装参数，所以点"重启"是真的生效。
      const now = Date.now();
      for (const [key, at] of this.panelWrites) {
        if (now - at > 1500) this.panelWrites.delete(key);
      }
      const fromPanel = [...this.panelWrites].some(
        ([key, at]) => now - at <= 1500 && event.affectsConfiguration(`piBridge.${key}`),
      );
      if (!fromPanel) {
        this.vm.flash("warn", t(this.vm.getState().locale, "settings.restartNotice"));
      }
    }
  }

  /** 读取 C 层客户端设置（立即生效，不重启 pi）。 */
  private readClientSettings(): ReturnType<typeof readClientSettings> {
    return readClientSettings(this.configReader());
  }

  /** 读取并归一化扩展配置：路径类设置统一展开 `~`/去引号，相对路径按工作区根解析，保证扫描与传参同源。 */
  private readConfig(): ReturnType<typeof readLaunchConfig> {
    const config = readLaunchConfig(this.configReader());
    return {
      ...config,
      agentDir: this.resolvedPath(config.agentDir),
      sessionDir: this.resolvedPath(config.sessionDir),
    };
  }

  /**
   * 重要事件上报（T52）：OutputChannel + VS Code 原生通知。
   * error 常驻原生错误通知；warn 用自动消失的状态栏消息（D33）。
   */
  private report(level: "info" | "warn" | "error", text: string): void {
    this.outputs.log(`[${level}] ${text}`);
    this.notify(level, text);
  }

  /**
   * 宿主原生通知（D33）：error 走常驻错误通知；info/warn 用状态栏消息定时消失，
   * 不占用通知中心（非必要不常驻）。
   */
  private notify(level: "info" | "warn" | "error", text: string): void {
    if (level === "error") {
      void vscode.window.showErrorMessage(text);
      return;
    }
    const message = level === "warn" ? `$(warning) ${text}` : text;
    vscode.window.setStatusBarMessage(message, TRANSIENT_NOTIFY_MS);
  }

  /** 释放全部会话进程（扩展停用 / 窗口关闭）。 */
  private async disposeAllSessions(): Promise<void> {
    this.editorPanel.close();
    this.diffPanel.close();
    this.historyPanel.close();
    this.systemPromptPanel.close();
    await this.pool.disposeAll("dispose");
  }

  /** 释放：命令、视图、状态栏、子进程。可重入。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    // 子代理与 Copilot 只读进程是独立进程：宿主停用/窗口关闭时必须收掉，别留孤儿。
    for (const running of this.subagents.values()) running.run.cancel();
    this.subagents.clear();
    for (const run of this.copilotRuns) run.cancel();
    this.copilotRuns.clear();
    this.copilot?.dispose();
    this.copilot = null;
    await this.disposeAllSessions();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.outputs.dispose();
  }
}
