/**
 * 宿主控制器：把配置、会话、视图、命令、状态栏接成一个 Job。
 *
 * `activate()` 只做注册（≤ 80ms，docs/performance.md §2）；探测可执行文件、
 * 启动 pi、握手全部异步进行，首帧先渲染骨架。
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as vscode from "vscode";
import { resolveLocale, t } from "../shared/i18n";
import {
  PROPOSAL_TITLE_PREFIX,
  type ComposerPill,
  type Locale,
  type ChatState,
  type DialogResponse,
  type PromptMode,
  type ThinkingLevel,
  type WebviewToHost,
} from "../shared/protocol";
import { noopDiagnosticLogger, type DiagnosticLogger } from "./diagnostics";
import { decideShellCommand } from "../pi-guard/guard-core";
import { readProposal, readProposalDetail } from "./core/approvals";
import { selectLruVictims } from "./core/lru";
import { listSessions } from "./core/session-index";
import { computeDiff } from "./core/diff";
import { formatRelativeTime, formatTokens } from "../shared/format";
import { cleanUntracked, isGitRepo, isTracked, restoreFiles } from "./core/git";
import { filterCommandCandidates } from "./core/completions";
import { buildPiArgs, type LaunchConfig } from "./core/launch-args";
import { buildPrompt, type PromptLimits } from "./core/prompt-builder";
import { PiSession } from "./core/session";
import { SessionViewModel } from "./core/session-view-model";
import { resolvePiExecutable } from "./rpc/supervisor";
import { DiffPanel } from "./views/diff-panel";
import { HistoryPanel, type HistoryPanelAction } from "./views/history-panel";
import type { HistoryPanelData } from "./views/history-panel-html";
import { SettingsPanel } from "./views/settings-panel";
import { buildSettingsGroups, writableKeys, type SettingField } from "./views/settings-schema";
import type { DiffFileView } from "./views/diff-panel-html";
import { EditorDialogPanel } from "./views/editor-dialog-panel";
import { WorkspaceFileIndex } from "./views/file-index";
import { createOutputs, type Outputs } from "./views/output";
import { SidebarViewProvider } from "./views/sidebar";
import { StatusBar } from "./views/status-bar";

const INSTALL_COMMAND = "npm i -g @earendil-works/pi-coding-agent";

const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

interface SessionEntry {
  key: string;
  session: PiSession;
  vm: SessionViewModel;
  lastUsed: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

export class PiBridgeHost implements vscode.Disposable {
  private readonly diagnostics: DiagnosticLogger;
  private readonly fallbackVm: SessionViewModel;
  /** 会话文件/新建 key → 进程与 VM；活跃会话之外的都是后台 LRU 候选。 */
  private readonly pool = new Map<string, SessionEntry>();
  private active: SessionEntry | null = null;
  private activeVmSubscription: (() => void) | null = null;
  private newSessionSeq = 0;
  private readonly outputs: Outputs;
  private readonly statusBar: StatusBar;
  private readonly provider: SidebarViewProvider;
  private readonly fileIndex = new WorkspaceFileIndex();
  private readonly editorPanel: EditorDialogPanel;
  private readonly diffPanel: DiffPanel;
  private readonly historyPanel: HistoryPanel;
  private readonly settingsPanel: SettingsPanel;
  private readonly disposables: vscode.Disposable[] = [];
  private startInFlight: Promise<void> | null = null;
  private guardSpoolDir = "";
  private guardConfigPath = "";
  private workspaceCwd: string | null = null;
  /** 本轮已应用、可 git 撤销的文件（来自被 Apply 的提案）。 */
  private readonly appliedFiles = new Set<string>();
  /** 被 agent 新建的文件：撤销时用 `git clean` 删除，而不是 `git restore`。 */
  private readonly createdFiles = new Set<string>();
  /** toolCallId → 审批结果；工具结束时标到卡片上。 */
  private readonly approvalByToolCall = new Map<string, "applied" | "rejected">();
  private disposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    options: { diagnostics?: DiagnosticLogger } = {},
  ) {
    this.diagnostics = options.diagnostics ?? noopDiagnosticLogger;
    this.fallbackVm = new SessionViewModel(this.currentLocale());
    this.outputs = createOutputs();
    this.statusBar = new StatusBar();
    this.editorPanel = new EditorDialogPanel({
      onRespond: (id, value) => this.session?.respondDialog(id, { value }),
      onCancel: (id) => this.session?.cancelDialog(id),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.diffPanel = new DiffPanel({
      onDecision: (id, response) => this.respondDialog(id, response),
      getLocale: () => this.vm.getState().locale,
      log: (line) => this.outputs.log(line),
    });
    this.historyPanel = new HistoryPanel({
      onAction: (action) => void this.handleHistoryAction(action),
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
    this.bindActiveVm(this.fallbackVm);

    this.disposables.push(
      this.statusBar,
      this.provider,
      this.editorPanel,
      this.diffPanel,
      this.historyPanel,
      this.settingsPanel,
      { dispose: () => this.activeVmSubscription?.() },
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChanged(event)),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.vm.setTrusted(true)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        // 开发宿主可能先于工作区分配完成激活；只在还没有可用会话时补启动，
        // 避免用户增删多根目录时把正在跑的 pi 进程重启。
        if (this.active === null || this.vm.getState().connection === "missing") void this.start();
      }),
      vscode.workspace.onDidCreateFiles(() => this.fileIndex.invalidate()),
      vscode.workspace.onDidDeleteFiles(() => this.fileIndex.invalidate()),
      vscode.workspace.onDidRenameFiles(() => this.fileIndex.invalidate()),
    );
  }

  /** 当前活跃会话的 VM；没有活跃会话时用占位 VM（引导页/空态）。 */
  private get vm(): SessionViewModel {
    return this.active?.vm ?? this.fallbackVm;
  }

  /** 当前活跃会话的进程；后台会话不在这里。 */
  private get session(): PiSession | null {
    return this.active?.session ?? null;
  }

  /** 注册视图与命令并开始启动流程；不 await 任何 I/O。 */
  initialize(): void {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(SidebarViewProvider.viewType, this.provider, {
        webviewOptions: { retainContextWhenHidden: false },
      }),
    );
    this.registerCommands();
    this.vm.setSettings(this.readClientSettings());
    this.statusBar.update(this.vm.getState());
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
    register("piBridge.openSettingsPanel", () => this.openSettingsPanel());
    register("piBridge.cycleModel", () => this.session?.cycleModel());
    register("piBridge.cycleThinking", () => this.session?.cycleThinking());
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
      case "queue/clear":
        void this.session?.clearQueueToComposer();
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

    // `!` 前缀 → 直接跑 shell，输出进入 pi 的上下文。
    // RPC 的 bash 不经过 guard 的 tool_call，所以这里用同一套策略先过一遍。
    if (mode === "send" && trimmed.startsWith("!")) {
      const command = trimmed.slice(1).trim();
      const locale = this.vm.getState().locale;
      if (!command) {
        this.vm.addNotice("warn", t(locale, "composer.bashEmpty"));
        this.restoreComposer(text);
        return;
      }
      if (pills.length > 0) {
        this.vm.addNotice("warn", t(locale, "composer.bashPillsIgnored"));
      }

      const decision = decideShellCommand(command, this.readGuardConfig());
      if (decision.kind === "block") {
        this.vm.addNotice("error", t(locale, "notice.shellBlocked", { reason: decision.reason }));
        this.restoreComposer(text);
        return;
      }
      if (decision.kind === "confirm") {
        const run = t(locale, "shell.run");
        const choice = await vscode.window.showWarningMessage(
          t(locale, "shell.confirmTitle"),
          { modal: true, detail: command },
          run,
        );
        if (choice !== run) {
          this.vm.addNotice("info", t(locale, "shell.cancelled"));
          this.restoreComposer(text);
          return;
        }
      }
      await session.runBash(command);
      return;
    }

    // 本地命令只在普通发送时生效，避免运行中被 `/stop` 之类钻空子。
    if (mode === "send" && trimmed.startsWith("/")) {
      const result = await session.runLocalCommand(text);
      if (result !== "not-handled") {
        if (result === "failed") this.restoreComposer(text);
        return;
      }
    }

    const built = buildPrompt(text, pills, this.promptLimits());
    const locale = this.vm.getState().locale;
    for (const warning of built.warnings) {
      if (warning.reason === "selectionTruncated") {
        this.vm.addNotice(
          "warn",
          t(locale, "notice.selectionTooLong", { label: warning.detail, limit: warning.limit }),
        );
      } else if (warning.reason === "imageTooMany") {
        this.vm.addNotice("warn", t(locale, "notice.imageTooMany", { count: warning.limit }));
      } else {
        this.vm.addNotice("warn", t(locale, "notice.imageTooLarge", { name: warning.detail, mb: warning.limit }));
      }
    }
    if (!built.message) {
      this.restoreComposer(text);
      return;
    }

    const accepted = await session.prompt(built.message, { images: built.images, mode });
    if (!accepted) this.restoreComposer(text);
  }

  /** 发送失败（被拦截/被 pi 拒绝）时把原文还给输入框，最多丢失 pills 与图片。 */
  private restoreComposer(text: string): void {
    this.provider.post({ kind: "composer/text", text });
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
  private async detectGit(cwd: string): Promise<void> {
    const repo = await isGitRepo(cwd);
    this.vm.setGit({ isRepo: repo, revertableFiles: this.appliedFiles.size + this.createdFiles.size });
  }

  /** 打开设置面板；数据每次从配置重新读取。 */
  private openSettingsPanel(): void {
    this.settingsPanel.show(this.settingsGroups());
  }

  /** 按设置发送完成通知（never / 失焦时 / 总是）。 */
  private notifyComplete(vm: SessionViewModel): void {
    const policy = vm.getState().settings.notifyOnComplete;
    if (policy === "never") return;
    if (policy === "unfocused" && vscode.window.state.focused) return;
    const state = vm.getState();
    const name = state.identity.name ?? t(state.locale, "header.session.untitled");
    void vscode.window.showInformationMessage(t(state.locale, "notify.complete", { name }));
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

  /** 配置读取端口（面板与 schema 共用）。 */
  private configReader(): { get<T>(key: string, fallback: T): T } {
    const config = vscode.workspace.getConfiguration("piBridge");
    return {
      get: <T>(key: string, fallback: T): T => config.get<T>(key, fallback),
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
      if (key === "steeringMode") await this.session?.setSteeringMode(raw);
      else await this.session?.setFollowUpMode(raw);
      this.settingsPanel.show(this.settingsGroups());
      return;
    }
    if (key === "autoCompaction" || key === "autoRetry") {
      const enabled = raw === true;
      if (key === "autoCompaction") await this.session?.setAutoCompaction(enabled);
      else await this.session?.setAutoRetry(enabled);
      this.settingsPanel.show(this.settingsGroups());
      return;
    }

    const groups = this.settingsGroups();
    const field = writableKeys(groups).get(key);
    if (!field) return;

    let value: string | number | boolean | string[];
    if (kind === "boolean") value = raw === true;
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

    try {
      await vscode.workspace.getConfiguration("piBridge").update(key, value, vscode.ConfigurationTarget.Global);
      const locale = this.vm.getState().locale;
      this.vm.addNotice(
        "info",
        field.layer === "L2"
          ? t(locale, "settings.restart", { key })
          : t(locale, "settings.saved", { key }),
      );
      if (field.layer === "L2") {
        this.vm.addNotice("warn", t(locale, "settings.restartNotice"));
      }
      this.settingsPanel.show(this.settingsGroups());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.vm.addNotice("error", message);
    }
  }

  /** 打开 pi 的 settings.json 或 VS Code 设置页。 */
  private async openSettingsTarget(target: "pi-settings" | "vscode-settings"): Promise<void> {
    if (target === "vscode-settings") {
      await vscode.commands.executeCommand("workbench.action.openSettings", "piBridge");
      return;
    }

    const agentDir = vscode.workspace.getConfiguration("piBridge").get<string>("agentDir", "");
    const base = agentDir.trim() || join(homedir(), ".pi", "agent");
    const file = join(base, "settings.json");
    try {
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      await vscode.window.showTextDocument(document, { preview: true });
    } catch {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "settings.openPi"));
      await vscode.commands.executeCommand("workbench.action.openSettings", "piBridge");
    }
  }

  /** Markdown 链接：只放行 http(s)，交给系统浏览器。 */
  private async openLink(url: string): Promise<void> {
    if (!/^https?:\/\//i.test(url)) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "link.blocked"));
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }

  /** 📎 添加文件：打开文件选择器，把相对路径以 `@path` 插入输入框。 */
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
      this.provider.post({
        kind: "composer/mention",
        path: vscode.workspace.asRelativePath(uri, false),
      });
    }
  }

  /** 打开历史面板：当前会话信息 + 可 fork 的用户消息。 */
  private async openHistoryPanel(): Promise<void> {
    const data = await this.historyData();
    if (!data) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "composer.disabled.crashed"));
      return;
    }
    this.historyPanel.show(data);
  }

  /** 组装历史面板数据；无会话时返回 null。 */
  private async historyData(): Promise<HistoryPanelData | null> {
    const session = this.session;
    if (!session) return null;
    const state = this.vm.getState();
    const forks = await session.fetchForkMessages();
    const tree = await session.fetchForkTree();
    const sessions = await listSessions({
      root: this.sessionRoot(),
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

  /** pi 的 session 目录：配置 > 环境变量 > `~/.pi/agent/sessions`。 */
  private sessionRoot(): string {
    const configured = vscode.workspace.getConfiguration("piBridge").get<string>("sessionDir", "").trim();
    if (configured) return configured;
    const fromEnv = process.env.PI_CODING_AGENT_SESSION_DIR?.trim();
    return fromEnv || join(homedir(), ".pi", "agent", "sessions");
  }

  /** 切换会话：复用池里的进程；没有则新进程 + `--session`（D1）。 */
  private async openSessionFile(file: string): Promise<void> {
    if (!file) return;
    this.historyPanel.close();
    const existing = [...this.pool.values()].find(
      (entry) => entry.key === file || entry.vm.getState().identity.sessionFile === file,
    );
    if (existing) {
      this.activate(existing);
    } else {
      await this.createSession(file);
    }
    this.vm.addNotice("info", t(this.vm.getState().locale, "history.switched"));
  }

  /** 历史面板动作：改完数据后刷新面板与侧边栏。 */
  private async handleHistoryAction(action: HistoryPanelAction): Promise<void> {
    const session = this.session;
    if (!session) return;
    const locale = this.vm.getState().locale;

    switch (action.action) {
      case "open-session":
        await this.openSessionFile(action.file);
        return;
      case "rename":
        await session.renameSession(action.value);
        break;
      case "fork":
        if (action.entryId && (await session.forkFrom(action.entryId))) {
          this.vm.addNotice("info", t(locale, "history.forked"));
          this.diffPanel.close();
        }
        break;
      case "clone":
        if (await session.cloneSession()) {
          this.vm.addNotice("info", t(locale, "history.forked"));
          this.diffPanel.close();
        }
        break;
      case "export": {
        const path = await session.exportSession();
        if (path) {
          this.vm.addNotice("info", t(locale, "history.exported", { path }));
          void vscode.env.openExternal(vscode.Uri.file(path));
        } else {
          this.vm.addNotice("info", t(locale, "history.exported", { path: "—" }));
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

  /** 统一的审批回包入口：Apply / Apply all 时记住文件，供 git 撤销。 */
  private respondDialog(id: string, response: DialogResponse): void {
    const dialog = this.vm.getState().dialogs.find((item) => item.id === id);
    const applied =
      dialog?.method === "select" &&
      dialog.proposal !== undefined &&
      "value" in response &&
      (response.value === "Apply" || response.value === "Apply all");
    if (dialog?.method === "select" && dialog.proposal && "value" in response) {
      const toolCallId = dialog.title.startsWith(PROPOSAL_TITLE_PREFIX)
        ? dialog.title.slice(PROPOSAL_TITLE_PREFIX.length)
        : "";
      if (toolCallId) {
        const accepted = response.value === "Apply" || response.value === "Apply all";
        this.approvalByToolCall.set(toolCallId, accepted ? "applied" : "rejected");
      }
    }
    if (applied && dialog) void this.rememberApplied(dialog.title);
    this.session?.respondDialog(id, response);
  }

  /** 记录被应用的提案文件；只更新可撤销数量，不打断用户。 */
  private async rememberApplied(title: string): Promise<void> {
    const toolCallId = title.startsWith(PROPOSAL_TITLE_PREFIX) ? title.slice(PROPOSAL_TITLE_PREFIX.length) : "";
    if (!toolCallId) return;
    const detail = await readProposalDetail(this.guardSpoolDir, toolCallId);
    if (!detail) return;
    for (const file of detail.files) {
      if (file.existed) this.appliedFiles.add(file.path);
      else this.createdFiles.add(file.path);
    }
    this.vm.setGit({
      isRepo: this.vm.getState().git.isRepo,
      revertableFiles: this.appliedFiles.size + this.createdFiles.size,
    });
  }

  /**
   * 工具结束时收尾：标注审批结果；auto 模式下把文件纳入撤销集合。
   *
   * auto 模式没有提案，所以只能从工具卡片的 args 里取路径，并用 git 判断是否 tracked。
   */
  private onToolExecutionEnd(vm: SessionViewModel, toolCallId: string, toolName: string): void {
    const approval = this.approvalByToolCall.get(toolCallId);
    if (approval) {
      vm.markToolApproval(toolCallId, approval);
      this.approvalByToolCall.delete(toolCallId);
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
    void this.recordAutoApplied(path);
  }

  /** auto 模式：判断 tracked/新建，加入撤销集合。 */
  private async recordAutoApplied(path: string): Promise<void> {
    if (!this.workspaceCwd) return;
    const tracked = await isTracked(this.workspaceCwd, path);
    if (tracked) this.appliedFiles.add(path);
    else this.createdFiles.add(path);
    this.vm.setGit({
      isRepo: this.vm.getState().git.isRepo,
      revertableFiles: this.appliedFiles.size + this.createdFiles.size,
    });
  }

  /** 用 git 撤销已应用的文件；非 git 仓库明确拒绝。 */
  private async revertLastChange(): Promise<void> {
    const files = [...this.appliedFiles];
    const created = [...this.createdFiles];
    if (files.length + created.length === 0 || !this.workspaceCwd) return;
    const locale = this.vm.getState().locale;
    if (this.vm.getState().git.isRepo === false) {
      this.vm.addNotice("error", t(locale, "revert.notGit"));
      return;
    }

    try {
      const count = (await restoreFiles(this.workspaceCwd, files)) + (await cleanUntracked(this.workspaceCwd, created));
      this.appliedFiles.clear();
      this.createdFiles.clear();
      this.vm.setGit({ isRepo: true, revertableFiles: 0 });
      this.vm.addNotice("info", t(locale, "revert.done", { count }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.vm.addNotice("error", t(locale, "revert.failed", { error: message }));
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

    const toolCallId = dialog.title.startsWith(PROPOSAL_TITLE_PREFIX)
      ? dialog.title.slice(PROPOSAL_TITLE_PREFIX.length)
      : "";
    const detail = toolCallId ? await readProposalDetail(this.guardSpoolDir, toolCallId) : null;

    const files: DiffFileView[] = detail
      ? detail.files.map((file) => {
          if (file.truncated || file.before === null || file.after === null) {
            return { path: file.path, hunks: [], truncated: true };
          }
          const diff = computeDiff(file.before, file.after);
          return { path: file.path, hunks: diff.hunks, ...(diff.tooLarge ? { tooLarge: true } : {}) };
        })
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
    if (!editor) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "composer.selectionOnly"));
      return;
    }
    if (editor.selection.isEmpty) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "composer.selectionOnly"));
      return;
    }

    const document = editor.document;
    const selection = editor.selection;
    const code = document.getText(selection);
    const path = vscode.workspace.asRelativePath(document.uri, false);
    const startLine = selection.start.line + 1;
    const endLine = selection.end.line + 1;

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
    this.provider.post({ kind: "composer/pill", pill });
    await vscode.commands.executeCommand("piBridge.chat.focus");
  }

  /** 读 guard 配置（C 层）：审批策略、保护路径、危险命令、spool/超时。 */
  private readGuardConfig(): {
    editApproval: "preview" | "auto" | "perTool";
    bashApproval: "deny-dangerous" | "confirm" | "auto";
    allowUnsafe: boolean;
    protectedGlobs: string[];
    bashDenyPatterns: string[];
    spoolDir: string;
    timeoutMs: number;
    maxBeforeBytes: number;
    locale: Locale;
  } {
    const config = vscode.workspace.getConfiguration("piBridge");
    const edit = config.get<string>("editApproval", "preview");
    const bash = config.get<string>("bashApproval", "deny-dangerous");
    return {
      editApproval: edit === "auto" || edit === "perTool" ? edit : "preview",
      bashApproval: bash === "confirm" || bash === "auto" ? bash : "deny-dangerous",
      allowUnsafe: config.get<boolean>("allowUnsafe", false),
      protectedGlobs: config.get<string[]>("protectedGlobs", []),
      bashDenyPatterns: config.get<string[]>("bashDenyPatterns", []),
      spoolDir: this.guardSpoolDir,
      timeoutMs: 120_000,
      maxBeforeBytes: 512 * 1024,
      locale: this.currentLocale(),
    };
  }

  /** 原子写 guard 配置；写失败只记日志（guard 会退回环境变量里的快照）。 */
  private async writeGuardConfig(config = this.readGuardConfig()): Promise<void> {
    try {
      await mkdir(dirname(this.guardConfigPath), { recursive: true });
      await writeFile(this.guardConfigPath, `${JSON.stringify(config)}
`, { encoding: "utf8", mode: 0o600 });
    } catch (error) {
      this.outputs.log(`[guard] 配置写入失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** C 层设置里的输入限制（每次读取，改配置立即生效）。 */
  private promptLimits(): PromptLimits {
    const config = vscode.workspace.getConfiguration("piBridge");
    return {
      maxSelectionLines: config.get<number>("maxSelectionLines", 400),
      maxImages: config.get<number>("maxPromptImages", 4),
      maxImageBytes: 5 * 1024 * 1024,
    };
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
    await this.createSession();
  }

  /**
   * 创建一个会话进程并激活；旧会话保留为后台，由 LRU 在超出上限或空闲超时回收。
   *
   * @param sessionFile 要恢复的会话文件；省略则新建会话
   */
  private async createSession(sessionFile?: string): Promise<void> {
    this.diagnostics("session:create", { sessionFile: sessionFile ?? null });
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!cwd) {
      this.diagnostics("session:no-workspace");
      this.vm.setConnection("missing");
      this.vm.setGuide({ reason: "no-workspace", installCommand: INSTALL_COMMAND });
      return;
    }

    this.workspaceCwd = cwd;
    this.vm.setTrusted(vscode.workspace.isTrusted);
    // git 探测不阻塞 pi 启动（远端盘/大仓库时 git 可能很慢）。
    void this.detectGit(cwd);

    const config = this.readConfig();
    const probe = await resolvePiExecutable({ configured: config.executablePath });
    if (!probe) {
      this.diagnostics("session:pi-not-found");
      this.outputs.log("[pi] 未找到可执行文件（config → PI_BIN → PATH → ~/.pi/agent/bin/pi）");
      this.vm.setConnection("missing");
      this.vm.setGuide({ reason: "pi-missing", installCommand: INSTALL_COMMAND });
      return;
    }
    if (this.disposed) return;

    this.diagnostics("session:pi-found", { source: probe.source });
    this.outputs.log(`[pi] executable=${probe.path} (${probe.source})`);

    // guard：显式 -e 注入；配置写独立文件，改审批策略时无需重启 pi。
    const guardScript = join(this.context.extensionUri.fsPath, "dist", "pi-guard.js");
    const guardAvailable = existsSync(guardScript);
    this.guardSpoolDir = join(this.context.globalStorageUri.fsPath, "spool");
    this.guardConfigPath = join(this.context.globalStorageUri.fsPath, "guard-config.json");
    const guardConfig = this.readGuardConfig();
    if (guardAvailable) {
      await this.writeGuardConfig(guardConfig);
    } else {
      this.outputs.log("[guard] dist/pi-guard.js 不存在，写入不受拦截");
    }

    const args = buildPiArgs({ ...config, guardScript: guardAvailable ? guardScript : undefined });
    if (sessionFile) args.push("--session", sessionFile);
    const extraEnv = guardAvailable
      ? {
          PI_BRIDGE_GUARD_CONFIG_FILE: this.guardConfigPath,
          PI_BRIDGE_GUARD_CONFIG: JSON.stringify(guardConfig),
        }
      : undefined;
    this.outputs.log(`[pi] argv=${JSON.stringify([probe.path, ...args])}`);

    // 每个会话一套独立的 VM：切换会话只交换引用，后台会话继续维护自己的状态。
    const vm = new SessionViewModel(this.currentLocale());
    vm.setSettings(this.readClientSettings());
    vm.setTrusted(vscode.workspace.isTrusted);

    const session: PiSession = new PiSession({
      vm,
      executable: probe.path,
      cwd,
      args,
      getLocale: () => vm.getState().locale,
      log: (line) => this.outputs.log(line),
      logPi: (chunk) => this.outputs.logPi(chunk),
      notify: (level, text) => this.notify(level, text),
      onComposerText: (text) => this.provider.post({ kind: "composer/text", text }),
      getDialogTimeoutMs: () => vscode.workspace.getConfiguration("piBridge").get<number>("dialogTimeoutMs", 0),
      getNoticesInStream: () => vscode.workspace.getConfiguration("piBridge").get<boolean>("extensionUiNotices", true),
      onLocalNewSession: () => void this.newSession(),
      openEditorDialog: (request) => this.editorPanel.open(request),
      extraEnv,
      loadProposal: (toolCallId) => readProposal(this.guardSpoolDir, toolCallId),
      onProposalAttached: (id) => {
        if (vscode.workspace.getConfiguration("piBridge").get<boolean>("autoOpenDiffPanel", true)) {
          void this.openDiff(id);
        }
      },
      onToolExecutionEnd: (toolCallId, toolName) => this.onToolExecutionEnd(vm, toolCallId, toolName),
      onAgentSettled: () => this.notifyComplete(vm),
      isActive: (): boolean => this.active?.session === session,
    });

    const entry: SessionEntry = {
      key: sessionFile ?? `new-${++this.newSessionSeq}`,
      session,
      vm,
      lastUsed: Date.now(),
      idleTimer: null,
    };
    this.pool.set(entry.key, entry);

    const ok = await session.start();
    this.diagnostics("session:start-result", { ok, key: entry.key });
    if (!ok) {
      this.pool.delete(entry.key);
      await session.dispose();
      return;
    }

    this.rekeyEntry(entry);
    this.activate(entry);
    void this.refreshRecentSessions(vm, cwd);
  }

  /** 空态展示当前目录的最近会话（最多 5 条）。 */
  private async refreshRecentSessions(vm: SessionViewModel, cwd: string): Promise<void> {
    const sessions = await listSessions({
      root: this.sessionRoot(),
      currentFile: vm.getState().identity.sessionFile,
      limit: 20,
    });
    vm.setRecentSessions(
      sessions
        .filter((item) => !item.cwd || item.cwd === cwd)
        .slice(0, 5)
        .map((item) => ({
          file: item.file,
          label: item.name || item.firstUserMessage || (item.cwd ? basename(item.cwd) : item.id),
          meta: `${item.model || "—"} · ${formatRelativeTime(item.modifiedAt, this.vm.getState().locale)}`,
        })),
    );
  }

  /** 握手后把 entry 的 key 换成真实 sessionFile，便于按文件切换与去重。 */
  private rekeyEntry(entry: SessionEntry): void {
    const file = entry.vm.getState().identity.sessionFile;
    if (!file || file === entry.key) return;
    this.pool.delete(entry.key);
    entry.key = file;
    this.pool.set(file, entry);
  }

  /** 激活会话：交换 VM、重绑状态栏/webview，旧会话转入后台。 */
  private activate(entry: SessionEntry): void {
    if (this.active === entry) return;
    const previous = this.active;
    if (previous) {
      previous.session.cancelDialogs();
      this.scheduleIdle(previous);
    }

    this.active = entry;
    entry.lastUsed = Date.now();
    this.clearIdle(entry);
    this.bindActiveVm(entry.vm);
    this.provider.setViewModel(entry.vm);
    this.statusBar.update(entry.vm.getState());
    this.diagnostics("session:activate", { key: entry.key });
    void this.enforceLru();
  }

  /** 重新绑定状态栏到当前活跃 VM。 */
  private bindActiveVm(vm: SessionViewModel): void {
    this.activeVmSubscription?.();
    this.activeVmSubscription = vm.onChange(() => this.statusBar.update(vm.getState()));
  }

  /** 后台会话的空闲回收计时；被重新激活时取消。 */
  private scheduleIdle(entry: SessionEntry): void {
    this.clearIdle(entry);
    const timeout = vscode.workspace.getConfiguration("piBridge").get<number>("idleTimeoutMs", 600_000);
    if (timeout <= 0) return;
    entry.idleTimer = setTimeout(() => {
      if (this.active === entry) return;
      // 后台还在跑就再等一轮，避免把用户的长任务直接杀掉。
      if (entry.vm.getState().run !== "idle") {
        this.scheduleIdle(entry);
        return;
      }
      this.outputs.log(`[session] 空闲回收 ${entry.key}`);
      void this.disposeEntry(entry, "idle-timeout");
    }, timeout);
  }

  private clearIdle(entry: SessionEntry): void {
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
  }

  /** 后台进程超过 `maxIdleProcesses` 时按 LRU 回收（跳过活跃会话）。 */
  private async enforceLru(): Promise<void> {
    const max = vscode.workspace.getConfiguration("piBridge").get<number>("maxIdleProcesses", 2);
    const victims = selectLruVictims(
      [...this.pool.values()].map((entry) => ({ key: entry.key, lastUsed: entry.lastUsed })),
      this.active?.key ?? null,
      max,
    );
    for (const key of victims) {
      const victim = this.pool.get(key);
      if (!victim) continue;
      this.outputs.log(`[session] LRU 回收 ${key}（上限 ${max}）`);
      await this.disposeEntry(victim, "lru");
    }
  }

  /** 关闭一个会话进程；若它是活跃会话则回退到空 VM。 */
  private async disposeEntry(entry: SessionEntry, reason: string): Promise<void> {
    this.clearIdle(entry);
    this.pool.delete(entry.key);
    if (this.active === entry) {
      this.active = null;
      this.bindActiveVm(this.fallbackVm);
      this.provider.setViewModel(this.fallbackVm);
    }
    this.diagnostics("session:dispose", { key: entry.key, reason });
    await entry.session.dispose();
  }

  /** 新建会话 = 新进程 + 新 VM；旧会话保留为后台，由 LRU 管理（D1）。 */
  private async newSession(): Promise<void> {
    await this.createSession();
  }

  /** 手动重启：优先原地重启当前进程；失败则关闭后用同一会话文件重建。 */
  private async restart(): Promise<void> {
    const active = this.active;
    if (active) {
      await active.session.restart();
      if (active.session.isRunning) return;
      const file = active.vm.getState().identity.sessionFile ?? undefined;
      await this.disposeEntry(active, "restart-failed");
      await this.createSession(file);
      return;
    }
    await this.start();
  }

  /** 配置变更：语言立即生效，其余提示"需重启 pi"（settings-mapping.md §0）。 */
  private onConfigurationChanged(event: vscode.ConfigurationChangeEvent): void {
    if (!event.affectsConfiguration("piBridge")) return;
    if (event.affectsConfiguration("piBridge.language")) {
      this.vm.setLocale(this.currentLocale());
    }
    if (
      event.affectsConfiguration("piBridge.editApproval") ||
      event.affectsConfiguration("piBridge.bashApproval") ||
      event.affectsConfiguration("piBridge.protectedGlobs") ||
      event.affectsConfiguration("piBridge.bashDenyPatterns") ||
      event.affectsConfiguration("piBridge.allowUnsafe")
    ) {
      // guard 每次 tool_call 重新读这个文件，所以 C 层策略改完立即生效。
      void this.writeGuardConfig();
      if (this.readGuardConfig().allowUnsafe) {
        this.vm.addNotice("warn", t(this.vm.getState().locale, "notice.allowUnsafe"));
      }
    }
    if (
      event.affectsConfiguration("piBridge.showThinking") ||
      event.affectsConfiguration("piBridge.maxToolOutputLines") ||
      event.affectsConfiguration("piBridge.streamingDefault") ||
      event.affectsConfiguration("piBridge.maxPromptImages") ||
      event.affectsConfiguration("piBridge.sendKey") ||
      event.affectsConfiguration("piBridge.notifyOnComplete") ||
      event.affectsConfiguration("piBridge.extensionUiLayout") ||
      event.affectsConfiguration("piBridge.drawerHeight")
    ) {
      this.vm.setSettings(this.readClientSettings());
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
      event.affectsConfiguration("piBridge.sessionPersistence")
    ) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "settings.restartNotice"));
    }
  }

  /** 读取 C 层客户端设置（立即生效，不重启 pi）。 */
  private readClientSettings(): ChatState["settings"] {
    const config = vscode.workspace.getConfiguration("piBridge");
    return {
      showThinking: config.get<boolean>("showThinking", true),
      maxToolOutputLines: config.get<number>("maxToolOutputLines", 8),
      streamingDefault: config.get<string>("streamingDefault", "steer") === "followUp" ? "followUp" : "steer",
      maxPromptImages: config.get<number>("maxPromptImages", 4),
      sendKey: config.get<string>("sendKey", "enter") === "mod+enter" ? "mod+enter" : "enter",
      notifyOnComplete:
        config.get<string>("notifyOnComplete", "unfocused") === "always"
          ? "always"
          : config.get<string>("notifyOnComplete", "unfocused") === "never"
            ? "never"
            : "unfocused",
      extensionUiLayout:
        config.get<string>("extensionUiLayout", "auto") === "inline"
          ? "inline"
          : config.get<string>("extensionUiLayout", "auto") === "drawer"
            ? "drawer"
            : "auto",
      drawerHeight: Math.min(80, Math.max(30, config.get<number>("drawerHeight", 45))),
    };
  }

  /** 读取并归一化扩展配置。 */
  private readConfig(): LaunchConfig & { executablePath: string } {
    const config = vscode.workspace.getConfiguration("piBridge");
    const thinking = config.get<string>("thinkingLevel", "");
    return {
      executablePath: config.get<string>("executablePath", ""),
      provider: config.get<string>("provider", ""),
      model: config.get<string>("model", ""),
      thinkingLevel: (THINKING_LEVELS as readonly string[]).includes(thinking) ? (thinking as ThinkingLevel) : "",
      enabledModels: config.get<string[]>("enabledModels", []),
      agentDir: config.get<string>("agentDir", ""),
      sessionDir: config.get<string>("sessionDir", ""),
      sessionPersistence: config.get<boolean>("sessionPersistence", true),
      extraArgs: config.get<string[]>("extraArgs", []),
    };
  }

  /** 扩展 `notify` 的宿主落点：VS Code 通知（流内消息由 DialogBridge 追加）。 */
  private notify(level: "info" | "warn" | "error", text: string): void {
    if (level === "error") void vscode.window.showErrorMessage(text);
    else if (level === "warn") void vscode.window.showWarningMessage(text);
    else void vscode.window.showInformationMessage(text);
  }

  /** 释放全部会话进程（扩展停用 / 窗口关闭）。 */
  private async disposeAllSessions(): Promise<void> {
    this.editorPanel.close();
    this.diffPanel.close();
    this.historyPanel.close();
    for (const entry of [...this.pool.values()]) await this.disposeEntry(entry, "dispose");
  }

  /** 释放：命令、视图、状态栏、子进程。可重入。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.disposeAllSessions();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.outputs.dispose();
  }
}
