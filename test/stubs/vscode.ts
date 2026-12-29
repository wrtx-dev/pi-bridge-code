/**
 * `vscode` 模块的最小桩，供单测验证激活路径（不启动真实编辑器）。
 *
 * 只实现扩展实际用到的 API：视图注册、命令、状态栏、输出通道、配置。
 * 任何新用到的 API 都应当先补在这里——补不上就说明激活路径不可测。
 */
import { join } from "node:path";

export class Uri {
  constructor(
    readonly fsPath: string,
    readonly path: string = fsPath,
  ) {}

  static file(path: string): Uri {
    return new Uri(path);
  }

  static joinPath(base: Uri, ...parts: string[]): Uri {
    return new Uri(join(base.fsPath, ...parts));
  }

  toString(): string {
    return `file://${this.fsPath}`;
  }
}

export const StatusBarAlignment = { Left: 1, Right: 2 } as const;

export const ViewColumn = { Active: -1, Beside: -2, One: 1 } as const;

export const ExtensionMode = { Production: 1, Development: 2, Test: 3 } as const;

export class ThemeColor {
  constructor(readonly id: string) {}
}

export const __stub = {
  /** 编辑器入口用例使用：注入假编辑器与假诊断。 */
  activeTextEditor: undefined as unknown,
  /** 单个文档的诊断（`getDiagnostics(uri)` 的返回）。 */
  diagnostics: [] as unknown[],
  /** 全量诊断（`getDiagnostics()` 的返回）：`[uri, diagnostics[]][]`。 */
  allDiagnostics: [] as Array<[unknown, unknown[]]>,
  /** 编辑器入口用例：记录注册过的 code action provider。 */
  codeActionProviders: [] as unknown[],
  /** 同时记录 provider 的文档选择器（scheme 白名单要能断言）。 */
  codeActionSelectors: [] as unknown[],
  /** Copilot 集成：记录注册过的语言模型工具与参与者。 */
  languageModelTools: new Map<string, unknown>(),
  chatParticipants: new Map<string, { handler: (...args: unknown[]) => unknown; dispose(): void }>(),
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  /** createWebviewPanel 创建的假面板（diff / editor 对话框）。 */
  panels: [] as Array<{
    viewType: string;
    title: string;
    webview: { html: string; cspSource: string };
    __receive: (message: unknown) => void;
  }>,
  webviewProviders: new Map<string, unknown>(),
  statusBarItems: [] as Array<{ text: string; tooltip?: string; command?: string; show(): void; dispose(): void }>,
  outputChannels: [] as Array<{ name: string; lines: string[]; disposed: boolean }>,
  config: new Map<string, unknown>(),
  /** `showInformationMessage` 记录的消息（通知接线用例）。 */
  infoMessages: [] as string[],
  /** `showWarningMessage` / `showErrorMessage` 记录；`setStatusBarMessage` 记录时长。 */
  warningMessages: [] as string[],
  errorMessages: [] as string[],
  statusBarMessages: [] as Array<{ text: string; timeout?: number }>,
  /** `createTerminal` 创建的终端参数记录（T210/T211）。 */
  terminals: [] as Array<{ name: string; cwd: string }>,
  /** 已 dispose 的终端数。 */
  terminalDisposals: 0,
  /** 是否给终端提供可用的 shell integration（T211 测试）。 */
  terminalIntegration: false,
  /** `executeCommand` 收到的命令（含 cd 前缀）。 */
  terminalCommands: [] as string[],
  /** `showOpenDialog` 的返回值：`undefined` = 用户取消。 */
  openDialogResult: undefined as unknown,
};

/** 造一个 disposable；扩展只关心它有没有 dispose。 */
function disposable(): { dispose(): void } {
  return { dispose: () => undefined };
}

/** 编辑器入口（D25）需要的最小桩；测试里没有真实编辑器，activeTextEditor 为 undefined。 */
export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}

export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}
  get start(): { line: number; character: number } {
    return { line: this.startLine, character: this.startCharacter };
  }
  get end(): { line: number; character: number } {
    return { line: this.endLine, character: this.endCharacter };
  }
  intersection(other: Range): Range | undefined {
    const startLine = Math.max(this.startLine, other.startLine);
    const endLine = Math.min(this.endLine, other.endLine);
    return startLine <= endLine ? new Range(startLine, 0, endLine, 0) : undefined;
  }
}

/** 设置写入目标；桩里只记录到内存表，不区分层级。 */
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 } as const;

export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 } as const;

/** 文档换行符（D30 的摘要要用）。 */
export const EndOfLine = { LF: 1, CRLF: 2 } as const;

export const CodeActionKind = { QuickFix: "quickfix" } as const;

export class CodeAction {
  isPreferred = false;
  command?: { command: string; title: string };
  constructor(
    readonly title: string,
    readonly kind: string,
  ) {}
}

export const languages = {
  /** 记录注册过的 provider，测试可以断言"确实挂上了"与选择的文档范围。 */
  registerCodeActionsProvider(selector: unknown, provider: unknown): { dispose(): void } {
    __stub.codeActionSelectors.push(selector);
    __stub.codeActionProviders.push(provider);
    return disposable();
  },
  getDiagnostics(uri?: unknown): unknown {
    // 真机两种签名：带 uri 返回该文档的诊断，不带 uri 返回全量 `[uri, diagnostics[]][]`。
    if (uri === undefined) return __stub.allDiagnostics;
    return __stub.diagnostics;
  },
};

/** 语言模型工具的结果包装（1.95 的两个类）。 */
export class LanguageModelTextPart {
  constructor(readonly value: string) {}
}

export class LanguageModelToolResult {
  constructor(readonly content: LanguageModelTextPart[]) {}
}

/** 只记录注册，测试通过 `__stub.languageModelTools` 取出工具自己调用。 */
export const lm = {
  registerTool(name: string, tool: unknown): { dispose(): void } {
    __stub.languageModelTools.set(name, tool);
    // dispose 真的要注销：否则测不出"释放后注册表为空"。
    return { dispose: () => void __stub.languageModelTools.delete(name) };
  },
};

/** 只记录注册；测试直接调 `handler` 模拟一次聊天请求。 */
export const chat = {
  createChatParticipant(id: string, handler: (...args: unknown[]) => unknown): { dispose(): void } {
    __stub.chatParticipants.set(id, { handler, dispose: () => undefined });
    return { dispose: () => void __stub.chatParticipants.delete(id) };
  },
};

export const commands = {
  registerCommand(id: string, callback: (...args: unknown[]) => unknown): { dispose(): void } {
    __stub.commands.set(id, callback);
    return disposable();
  },
  async executeCommand(id: string, ...args: unknown[]): Promise<unknown> {
    return __stub.commands.get(id)?.(...args);
  },
};

function createOutputChannel(name: string) {
  const channel = { name, lines: [] as string[], disposed: false };
  __stub.outputChannels.push(channel);
  return {
    appendLine(line: string) {
      if (channel.disposed) throw new Error("Channel has been closed");
      channel.lines.push(line);
    },
    append(line: string) {
      if (channel.disposed) throw new Error("Channel has been closed");
      channel.lines.push(line);
    },
    show: () => undefined,
    dispose: () => {
      channel.disposed = true;
    },
  };
}

export const window = {
  /** 编辑器入口（D25）用；测试里通过 __stub.activeTextEditor 注入。 */
  get activeTextEditor(): unknown {
    return __stub.activeTextEditor;
  },
  set activeTextEditor(value: unknown) {
    __stub.activeTextEditor = value;
  },
  /** 可见编辑器（`vscode_editor what=visible`）。 */
  visibleTextEditors: [] as Array<unknown>,
  createOutputChannel,
  createStatusBarItem() {
    const item = {
      name: "",
      text: "",
      tooltip: undefined as string | undefined,
      command: undefined as string | undefined,
      backgroundColor: undefined as unknown,
      show: () => undefined,
      dispose: () => undefined,
    };
    __stub.statusBarItems.push(item);
    return item;
  },
  registerWebviewViewProvider(id: string, provider: unknown) {
    __stub.webviewProviders.set(id, provider);
    return disposable();
  },
  state: { focused: false },
  /** 集成终端桩（`vscode_terminal`）：默认无 shell integration，记录创建参数。 */
  createTerminal(options?: { name?: string; cwd?: string }) {
    const terminal = {
      show: () => undefined,
      dispose: () => {
        __stub.terminalDisposals += 1;
      },
      exitStatus: undefined as unknown,
      shellIntegration: __stub.terminalIntegration
        ? {
            executeCommand: (command: string) => {
              __stub.terminalCommands.push(command);
              return {
                exitCode: 0,
                read: () => ({ [Symbol.asyncIterator]: async function* () {} }),
              };
            },
          }
        : undefined,
    };
    __stub.terminals.push({ name: options?.name ?? "", cwd: options?.cwd ?? "" });
    return terminal;
  },
  showInformationMessage: async (message: string) => {
    __stub.infoMessages.push(message);
    return undefined;
  },
  showWarningMessage: async (message: string) => {
    __stub.warningMessages.push(message);
    return undefined;
  },
  showErrorMessage: async (message: string) => {
    __stub.errorMessages.push(message);
    return undefined;
  },
  setStatusBarMessage(text: string, timeout?: number) {
    __stub.statusBarMessages.push({ text, ...(timeout === undefined ? {} : { timeout }) });
    return disposable();
  },
  /** 文件选择器（📎 附件入口）：测试通过 `__stub.openDialogResult` 注入返回值。 */
  showOpenDialog: async () => __stub.openDialogResult,
  /** 编辑器区面板（diff / editor 对话框）：记录实例，测试通过 `__receive` 注入消息。 */
  createWebviewPanel(viewType: string, title: string) {
    let handler: ((message: unknown) => void) | null = null;
    const disposeHandlers: Array<() => void> = [];
    const panel = {
      viewType,
      title,
      webview: {
        html: "",
        cspSource: "vscode-webview://test",
        onDidReceiveMessage(callback: (message: unknown) => void) {
          handler = callback;
          return disposable();
        },
        postMessage: async () => true,
      },
      reveal: () => undefined,
      onDidDispose(callback: () => void) {
        disposeHandlers.push(callback);
        return disposable();
      },
      dispose: () => {
        for (const callback of disposeHandlers) callback();
      },
      __receive: (message: unknown) => handler?.(message),
    };
    __stub.panels.push(panel);
    return panel;
  },
};

export const workspace = {
  workspaceFolders: [{ uri: Uri.file(process.cwd()), name: "workspace", index: 0 }],
  /** 打开的文档（摘要用的脏文件统计）。 */
  textDocuments: [] as Array<unknown>,
  getConfiguration() {
    return {
      get<T>(key: string, fallback: T): T {
        const value = __stub.config.get(key);
        return (value === undefined ? fallback : value) as T;
      },
      /** 写入落到同一个内存表里，读回保持一致（设置面板 / 快捷开关都走这里）。 */
      async update(key: string, value: unknown): Promise<void> {
        __stub.config.set(key, value);
      },
      inspect<T>(key: string): { workspaceValue?: T; workspaceFolderValue?: T } {
        const workspaceValue = __stub.config.get(`workspace:${key}`) as T | undefined;
        return workspaceValue === undefined ? {} : { workspaceValue };
      },
    };
  },
  onDidChangeConfiguration: () => disposable(),
  onDidChangeTextDocument: () => disposable(),
  onDidOpenTextDocument: () => disposable(),
  onDidCloseTextDocument: () => disposable(),
  onDidSaveTextDocument: () => disposable(),
  onDidGrantWorkspaceTrust: () => disposable(),
  isTrusted: true,
  onDidChangeWorkspaceFolders: () => disposable(),
  onDidCreateFiles: () => disposable(),
  onDidDeleteFiles: () => disposable(),
  onDidRenameFiles: () => disposable(),
  findFiles: async () => [],
  /** Copilot 的问题工具用：模仿真机归属语义（非文件 scheme 不算工作区）。 */
  getWorkspaceFolder(uri: unknown): unknown {
    const record = typeof uri === "object" && uri !== null ? (uri as { fsPath?: unknown; scheme?: unknown }) : {};
    const path = typeof record.fsPath === "string" ? record.fsPath : "";
    const scheme = typeof record.scheme === "string" ? record.scheme : "file";
    const workspaceSchemes = new Set(["file", "vscode-remote", "vscode-vfs"]);
    if (!workspaceSchemes.has(scheme)) return undefined;
    const root = process.cwd();
    return path === root || path.startsWith(`${root}/`) ? { uri: { fsPath: root }, name: "workspace", index: 0 } : undefined;
  },
  openTextDocument: async (uri: unknown) => ({
    languageId: "typescript",
    getText: () => "const answer = 42;",
    uri,
  }),
  asRelativePath: (uri: unknown) => {
    const path = typeof uri === "object" && uri !== null && "fsPath" in uri ? String((uri as { fsPath: string }).fsPath) : String(uri);
    const root = `${process.cwd()}/`;
    return path.startsWith(root) ? path.slice(root.length) : path;
  },
};

export const env: { language: string; remoteName?: string } = { language: "zh-cn" };
