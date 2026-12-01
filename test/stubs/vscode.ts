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
  asRelativePath: (uri: unknown) => String(uri),
};

export const env: { language: string; remoteName?: string } = { language: "zh-cn" };
