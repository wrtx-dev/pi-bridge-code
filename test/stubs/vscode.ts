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

export const ExtensionMode = { Production: 1, Development: 2, Test: 3 } as const;

export class ThemeColor {
  constructor(readonly id: string) {}
}

export const __stub = {
  /** 编辑器入口用例使用：注入假编辑器与假诊断。 */
  activeTextEditor: undefined as unknown,
  diagnostics: [] as unknown[],
  /** 编辑器入口用例：记录注册过的 code action provider。 */
  codeActionProviders: [] as unknown[],
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  webviewProviders: new Map<string, unknown>(),
  statusBarItems: [] as Array<{ text: string; tooltip?: string; command?: string; show(): void; dispose(): void }>,
  outputChannels: [] as Array<{ name: string; lines: string[]; disposed: boolean }>,
  config: new Map<string, unknown>(),
};

/** 造一个 disposable；扩展只关心它有没有 dispose。 */
function disposable(): { dispose(): void } {
  return { dispose: () => undefined };
}

/** 编辑器入口（D25）需要的最小桩；测试里没有真实编辑器，activeTextEditor 为 undefined。 */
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
  /** 记录注册过的 provider，测试可以断言"确实挂上了"。 */
  registerCodeActionsProvider(selector: unknown, provider: unknown): { dispose(): void } {
    void selector;
    __stub.codeActionProviders.push(provider);
    return disposable();
  },
  getDiagnostics(uri?: unknown): unknown[] {
    void uri;
    return __stub.diagnostics;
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
  showInformationMessage: async () => undefined,
  showWarningMessage: async () => undefined,
  showErrorMessage: async () => undefined,
};

export const workspace = {
  workspaceFolders: [{ uri: Uri.file(process.cwd()), name: "workspace", index: 0 }],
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
  onDidGrantWorkspaceTrust: () => disposable(),
  isTrusted: true,
  onDidChangeWorkspaceFolders: () => disposable(),
  onDidCreateFiles: () => disposable(),
  onDidDeleteFiles: () => disposable(),
  onDidRenameFiles: () => disposable(),
  findFiles: async () => [],
  asRelativePath: (uri: unknown) => {
    const path = typeof uri === "object" && uri !== null && "fsPath" in uri ? String((uri as { fsPath: string }).fsPath) : String(uri);
    const root = `${process.cwd()}/`;
    return path.startsWith(root) ? path.slice(root.length) : path;
  },
};

export const env: { language: string; remoteName?: string } = { language: "zh-cn" };
