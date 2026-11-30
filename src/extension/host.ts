/**
 * 宿主控制器：把配置、会话、视图、命令、状态栏接成一个 Job。
 *
 * `activate()` 只做注册（≤ 80ms，docs/performance.md §2）；探测可执行文件、
 * 启动 pi、握手全部异步进行，首帧先渲染骨架。
 */
import * as vscode from "vscode";
import { resolveLocale, t } from "../shared/i18n";
import type { Locale, ThinkingLevel, WebviewToHost } from "../shared/protocol";
import { buildPiArgs, type LaunchConfig } from "./core/launch-args";
import { PiSession } from "./core/session";
import { SessionViewModel } from "./core/session-view-model";
import { resolvePiExecutable } from "./rpc/supervisor";
import { createOutputs, type Outputs } from "./views/output";
import { SidebarViewProvider } from "./views/sidebar";
import { StatusBar } from "./views/status-bar";

const INSTALL_COMMAND = "npm i -g @earendil-works/pi-coding-agent";

const THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export class PiBridgeHost implements vscode.Disposable {
  private readonly vm: SessionViewModel;
  private readonly outputs: Outputs;
  private readonly statusBar: StatusBar;
  private readonly provider: SidebarViewProvider;
  private readonly disposables: vscode.Disposable[] = [];
  private session: PiSession | null = null;
  private startInFlight: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.vm = new SessionViewModel(this.currentLocale());
    this.outputs = createOutputs();
    this.statusBar = new StatusBar();
    this.provider = new SidebarViewProvider(context.extensionUri, this.vm, {
      onMessage: (message) => this.handleWebviewMessage(message),
    }, (line) => this.outputs.log(line));

    const unsubscribeVm = this.vm.onChange(() => this.statusBar.update(this.vm.getState()));
    this.disposables.push(
      this.statusBar,
      this.provider,
      { dispose: unsubscribeVm },
      vscode.workspace.onDidChangeConfiguration((event) => this.onConfigurationChanged(event)),
    );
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
  }

  /** webview 的意图分派；所有副作用都在宿主侧发生。 */
  private handleWebviewMessage(message: WebviewToHost): void {
    switch (message.kind) {
      case "prompt":
        void this.session?.prompt(message.text);
        return;
      case "abort":
        void this.session?.abort();
        return;
      case "dialog/respond":
        this.session?.respondDialog(message.id, message.response);
        return;
      case "dialog/dismiss":
        this.session?.cancelDialog(message.id);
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
          default:
            return;
        }
      default:
        return;
    }
  }

  /** 启动/重建会话：解析可执行文件 → 构造参数 → 交给 PiSession。 */
  private start(): Promise<void> {
    if (this.startInFlight) return this.startInFlight;
    this.startInFlight = this.startInternal().finally(() => {
      this.startInFlight = null;
    });
    return this.startInFlight;
  }

  private async startInternal(): Promise<void> {
    await this.stopSession();
    if (this.disposed) return;

    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!cwd) {
      this.vm.setConnection("missing");
      this.vm.setGuide({ reason: "no-workspace", installCommand: INSTALL_COMMAND });
      return;
    }

    const config = this.readConfig();
    const probe = await resolvePiExecutable({ configured: config.executablePath });
    if (!probe) {
      this.outputs.log("[pi] 未找到可执行文件（config → PI_BIN → PATH → ~/.pi/agent/bin/pi）");
      this.vm.setConnection("missing");
      this.vm.setGuide({ reason: "pi-missing", installCommand: INSTALL_COMMAND });
      return;
    }
    if (this.disposed) return;

    this.outputs.log(`[pi] executable=${probe.path} (${probe.source})`);
    const args = buildPiArgs(config);
    this.outputs.log(`[pi] argv=${JSON.stringify([probe.path, ...args])}`);

    const session = new PiSession({
      vm: this.vm,
      executable: probe.path,
      cwd,
      args,
      getLocale: () => this.currentLocale(),
      log: (line) => this.outputs.log(line),
      logPi: (chunk) => this.outputs.logPi(chunk),
      notify: (level, text) => this.notify(level, text),
      onComposerText: (text) => this.provider.post({ kind: "composer/text", text }),
      getDialogTimeoutMs: () => vscode.workspace.getConfiguration("piBridge").get<number>("dialogTimeoutMs", 0),
      getNoticesInStream: () => vscode.workspace.getConfiguration("piBridge").get<boolean>("extensionUiNotices", true),
    });
    this.session = session;

    const ok = await session.start();
    if (!ok) {
      // start() 内部已经把 VM 切到 crashed/missing；这里只回收句柄，保留引导页。
      await session.dispose();
      if (this.session === session) this.session = null;
    }
  }

  /** 新建会话 = 换一个 pi 进程（决策 D1），不做进程内 switch_session。 */
  private async newSession(): Promise<void> {
    this.vm.resetTranscript();
    this.vm.setIdentity({ sessionId: null, sessionFile: null, name: null });
    this.vm.setStats(null);
    await this.start();
  }

  /** 手动重启：优先复用同一参数，重启失败则走完整启动流程。 */
  private async restart(): Promise<void> {
    if (this.session) {
      await this.session.restart();
      if (this.session.isRunning) return;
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
      event.affectsConfiguration("piBridge.showThinking") ||
      event.affectsConfiguration("piBridge.maxToolOutputLines")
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
      event.affectsConfiguration("piBridge.sessionPersistence")
    ) {
      this.vm.addNotice("warn", t(this.vm.getState().locale, "settings.restartNotice"));
    }
  }

  /** 读取 C 层客户端设置（立即生效，不重启 pi）。 */
  private readClientSettings(): { showThinking: boolean; maxToolOutputLines: number } {
    const config = vscode.workspace.getConfiguration("piBridge");
    return {
      showThinking: config.get<boolean>("showThinking", true),
      maxToolOutputLines: config.get<number>("maxToolOutputLines", 8),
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

  private async stopSession(): Promise<void> {
    const session = this.session;
    this.session = null;
    if (session) await session.dispose();
  }

  /** 释放：命令、视图、状态栏、子进程。可重入。 */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.stopSession();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.outputs.dispose();
    this.outputs.log("[host] disposed");
  }
}
