/**
 * 宿主链路集成：真实 PiBridgeHost + 假 pi 子进程 + 假 WebviewView。
 *
 * 覆盖 activate 之后的首个会话：启动 → 握手 → webview ready → prompt → 工具卡片 → 空闲。
 * 不启动真实 VS Code，但走的是宿主真实的 SidebarViewProvider/VM/PiSession 路径。
 */
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionContext } from "vscode";
import { afterEach, describe, expect, it } from "vitest";
import type { HostToWebview, MessageNode, TranscriptOp } from "../src/shared/protocol";

const FAKE_PI = fileURLToPath(new URL("./fixtures/fake-pi.mjs", import.meta.url));

/** 轮询等待条件成立。 */
async function waitFor(predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待超时");
}

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("宿主链路（假 pi 集成）", () => {
  it("启动后能通过 webview 发 prompt 并收到工具卡片", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const vscode = await import("./stubs/vscode");

    const temp = await mkdtemp(join(tmpdir(), "pi-bridge-host-"));
    dirs.push(temp);
    const promptLog = join(temp, "prompts.log");
    process.env.FAKE_PI_PROMPT_LOG = promptLog;
    const wrapper = join(temp, "fake-pi.sh");
    await writeFile(wrapper, `#!/bin/sh\nexec '${process.execPath}' '${FAKE_PI}' "$@"\n`);
    await chmod(wrapper, 0o755);

    vscode.__stub.config.clear();
    vscode.__stub.config.set("executablePath", wrapper);
    vscode.__stub.config.set("sessionDir", join(temp, "sessions"));

    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(join(temp, "storage")),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;

    const host = new PiBridgeHost(context);
    const nodes = new Map<string, MessageNode>();
    const posted: HostToWebview[] = [];
    let receive: ((message: unknown) => void) | null = null;
    /** 测试里同步检查 receive 已由 resolveWebviewView 绑定。 */
    const send = (message: unknown): void => {
      if (!receive) throw new Error("webview 尚未绑定");
      receive(message);
    };

    const disposable = { dispose: () => undefined };
    const view = {
      badge: undefined as unknown,
      webview: {
        options: {},
        html: "",
        cspSource: "vscode-webview://host-test",
        asWebviewUri: (uri: { toString(): string }) => uri,
        postMessage: async (message: HostToWebview) => {
          posted.push(message);
          if (message.kind === "transcript") {
            for (const op of message.ops as TranscriptOp[]) {
              if (op.kind === "reset") {
                nodes.clear();
                for (const node of op.nodes) nodes.set(node.id, node);
              } else {
                nodes.set(op.node.id, op.node);
              }
            }
          }
          return true;
        },
        onDidReceiveMessage: (callback: (message: unknown) => void) => {
          receive = callback;
          return disposable;
        },
      },
      onDidChangeVisibility: () => disposable,
      onDidDispose: () => disposable,
    };

    try {
      host.initialize();
      const provider = vscode.__stub.webviewProviders.get("piBridge.chat") as {
        resolveWebviewView: (view: unknown) => Promise<void>;
      };
      await provider.resolveWebviewView(view);
      send({ kind: "webview/ready" });

      await waitFor(() => posted.some((message) => message.kind === "state" && message.state.connection === "ready"));
      // 启动成功后 fallbackVm 不再停留在 starting（T250）。
      expect(
        (host as unknown as { fallbackVm: { getState(): { connection: string } } }).fallbackVm
          .getState().connection,
      ).toBe("ready");
      send({ kind: "prompt", text: "列出当前目录的文件", pills: [], mode: "send" });

      await waitFor(() => [...nodes.values()].some((node) => node.kind === "tool" && node.toolName === "bash"));
      const tool = [...nodes.values()].find((node) => node.kind === "tool");
      expect(tool?.kind === "tool" ? tool.status : "").not.toBe("running");

      // 输入框上方的审批快捷条：写的是设置页同一组枚举。
      send({ kind: "approval/mode", key: "write", value: "autoApprove" });
      await waitFor(
        () =>
          posted.some(
            (message) =>
              message.kind === "state" &&
              message.state.settings.approval.write === "autoApprove" &&
              message.state.settings.approval.bash === "deny-dangerous",
          ),
      );
      expect(vscode.__stub.config.get("editApproval")).toBe("autoApprove");

      // 设置面板保存审批策略后必须立刻刷新 guard 文件，不能等 turn 结束。
      await (host as unknown as {
        applySetting: (key: string, kind: string, value: unknown) => Promise<void>;
      }).applySetting("editApproval", "enum", "auto");
      const guardConfig = JSON.parse(
        await readFile(join(temp, "storage", "guard-config.json"), "utf8"),
      ) as { editApproval?: string; readOnlyTools?: string[] };
      expect(guardConfig.editApproval).toBe("auto");
      // 只读的 vscode_* 必须随配置下发（T121）：丢掉它 guard 会重新拦只读调用。
      expect(guardConfig.readOnlyTools).toEqual(["vscode_diagnostics", "vscode_editor"]);

      // 工作区覆盖时不再写 Global，避免"提示未生效但用户设置已被改"。
      vscode.__stub.config.set("workspace:editApproval", "preview");
      await (host as unknown as {
        applySetting: (key: string, kind: string, value: unknown) => Promise<void>;
      }).applySetting("editApproval", "enum", "autoApprove");
      expect(vscode.__stub.config.get("editApproval")).toBe("auto");

      // 宿主命令（D28）：/model /thinking /name 必须由宿主执行，不能作为消息发给 pi。
      send({ kind: "prompt", text: "/model fake/fake-model", pills: [], mode: "send" });
      await waitFor(
        () =>
          posted.some(
            (message) => message.kind === "state" && message.state.model?.id === "fake-model",
          ),
      );
      // 运行中 Composer 用 steer/followUp：同样必须拦截，不能把斜杠命令发给 pi。
      send({ kind: "prompt", text: "/name 运行中改名", pills: [], mode: "steer" });
      await waitFor(
        () => posted.some((message) => message.kind === "state" && message.state.identity.name === "运行中改名"),
      );
      send({ kind: "prompt", text: "/name 测试会话", pills: [], mode: "send" });
      await waitFor(
        () => posted.some((message) => message.kind === "state" && message.state.identity.name === "测试会话"),
      );
      // fake pi 真正收到的 prompt 才能证明命令没被转发（transcript 里的节点不算）。
      const prompts = await readFile(promptLog, "utf8").catch(() => "");
      expect(prompts).not.toMatch(/^.*\/(model|thinking|name)\b/m);

      // `!!`：命令直通、结果进卡片（excludeFromContext 由 RPC 负载保证）。
      send({ kind: "prompt", text: "!!echo hi", pills: [], mode: "send" });
      await waitFor(() =>
        [...nodes.values()].some(
          (node) => node.kind === "tool" && node.toolName === "bash" && (node.output ?? "").includes("ran: echo hi"),
        ),
      );

      // 「引用选区」：与 `vscode_editor` / `#piSelection` / Add-Fix 共用一份口径。
      const makeEditor = (uri: unknown, code: string) => ({
        document: {
          uri,
          fileName: (uri as { fsPath: string }).fsPath,
          languageId: "typescript",
          getText: () => code,
          lineAt: () => ({ text: code }),
        },
        selection: Object.assign(new vscode.Range(0, 0, 1, 0), { isEmpty: false }),
      });
      const referenceSelection = vscode.__stub.commands.get("piBridge.referenceSelection");
      expect(typeof referenceSelection).toBe("function");

      // 焦点在 Output 面板：当“没有编辑器”，不能把日志当成选中代码。
      const outputUri = Object.assign(vscode.Uri.file(`${process.cwd()}/out.log`), { scheme: "output" });
      vscode.__stub.activeTextEditor = makeEditor(outputUri, "[extension] log line");
      const postedBefore = posted.length;
      await referenceSelection?.();
      // 给异步补发留一拍：将来若改成 pendingPosts 补发，负向断言不能空过。
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(posted.slice(postedBefore).some((message) => message.kind === "composer/pill")).toBe(false);

      // 工作区内文件：pill 的 path 必须是工作区相对路径。
      const lastPillPath = (): string => {
        const found = [...posted].reverse().find((message) => message.kind === "composer/pill");
        if (!found || found.kind !== "composer/pill") return "";
        return found.pill.kind === "selection" ? found.pill.path : "";
      };
      vscode.__stub.activeTextEditor = makeEditor(vscode.Uri.file(`${process.cwd()}/src/a.ts`), "const a = 1;");
      await referenceSelection?.();
      await waitFor(() => lastPillPath() === "src/a.ts");

      // 工作区外文件：不把绝对路径报给模型（R5）。
      vscode.__stub.activeTextEditor = makeEditor(vscode.Uri.file("/elsewhere/other.ts"), "remote");
      await referenceSelection?.();
      await waitFor(() => lastPillPath() === "[external] other.ts");
      vscode.__stub.activeTextEditor = undefined;

      // 📎 附件：工作区内给相对路径；工作区外**保留绝对路径**（用户亲手选的文件，pi 要靠它读）。
      const lastMentionPath = (): string => {
        const found = [...posted].reverse().find((message) => message.kind === "composer/mention");
        return found?.kind === "composer/mention" ? found.path : "";
      };
      vscode.__stub.openDialogResult = [vscode.Uri.file(`${process.cwd()}/src/a.ts`)];
      send({ kind: "composer/attach" });
      await waitFor(() => lastMentionPath() === "src/a.ts");
      vscode.__stub.openDialogResult = [vscode.Uri.file("/elsewhere/other.ts")];
      send({ kind: "composer/attach" });
      await waitFor(() => lastMentionPath() === "/elsewhere/other.ts");
      vscode.__stub.openDialogResult = undefined;
    } finally {
      await host.dispose();
      vscode.__stub.config.clear();
    }
  }, 30_000);

  it("目标通知接线：active 不发通用完成通知，暂停/达成各发一次（T201/T202）", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const vscode = await import("./stubs/vscode");

    const temp = await mkdtemp(join(tmpdir(), "pi-bridge-goal-notify-"));
    dirs.push(temp);
    // 上一个用例会把 FAKE_PI_PROMPT_LOG 指到已被删除的临时目录，不清掉会让假 pi 写日志报错。
    const previousPromptLog = process.env.FAKE_PI_PROMPT_LOG;
    process.env.FAKE_PI_PROMPT_LOG = join(temp, "prompts.log");
    const verdictFile = join(temp, "verdict.json");
    await writeFile(verdictFile, JSON.stringify({ verdict: "paused", reason: "test pause" }));
    const wrapper = join(temp, "fake-pi.sh");
    await writeFile(
      wrapper,
      `#!/bin/sh\nfor a in "$@"; do\n  if [ "$a" = "--print" ]; then\n    cat "${verdictFile}" 2>/dev/null || true\n    exit 0\n  fi\ndone\nexec '${process.execPath}' '${FAKE_PI}' "$@"\n`,
    );
    await chmod(wrapper, 0o755);

    vscode.__stub.config.clear();
    vscode.__stub.config.set("executablePath", wrapper);
    vscode.__stub.config.set("sessionDir", join(temp, "sessions"));
    vscode.__stub.config.set("goalEnabled", true);
    vscode.__stub.config.set("notifyOnComplete", "always");
    vscode.__stub.infoMessages.length = 0;

    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(join(temp, "storage")),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    const posted: HostToWebview[] = [];
    let receive: ((message: unknown) => void) | null = null;
    const send = (message: unknown): void => {
      if (!receive) throw new Error("webview 尚未绑定");
      receive(message);
    };
    const disposable = { dispose: () => undefined };
    const view = {
      badge: undefined as unknown,
      webview: {
        options: {},
        html: "",
        cspSource: "vscode-webview://host-test",
        asWebviewUri: (uri: { toString(): string }) => uri,
        postMessage: async (message: HostToWebview) => {
          posted.push(message);
          return true;
        },
        onDidReceiveMessage: (callback: (message: unknown) => void) => {
          receive = callback;
          return disposable;
        },
      },
      onDidChangeVisibility: () => disposable,
      onDidDispose: () => disposable,
    };
    try {
      host.initialize();
      const provider = vscode.__stub.webviewProviders.get("piBridge.chat") as {
        resolveWebviewView: (view: unknown) => Promise<void>;
      };
      await provider.resolveWebviewView(view);
      send({ kind: "webview/ready" });
      await waitFor(() => posted.some((m) => m.kind === "state" && m.state.connection === "ready"));
      // 等握手后的能力/命令探测完成（commandsProbed 为真）后才拦截宿斜杠命令。
      await waitFor(() => posted.some((m) => m.kind === "state" && m.state.model?.id === "fake-model"));

      send({ kind: "prompt", text: "/pi-goal 通知测试", pills: [], mode: "send" });
      await waitFor(() => vscode.__stub.infoMessages.some((text) => text.includes("目标已暂停")));
      expect(vscode.__stub.infoMessages.some((text) => text.includes("test pause"))).toBe(true);
      expect(vscode.__stub.infoMessages.some((text) => text.includes("pi 已完成"))).toBe(false);

      send({ kind: "prompt", text: "/pi-goal clear", pills: [], mode: "send" });
      await waitFor(() => posted.some((m) => m.kind === "state" && m.state.goal === null));
      await writeFile(verdictFile, JSON.stringify({ verdict: "done", reason: "test done" }));
      send({ kind: "prompt", text: "/pi-goal 第二次目标", pills: [], mode: "send" });
      await waitFor(() => vscode.__stub.infoMessages.some((text) => text.includes("目标已达成")));
      expect(vscode.__stub.infoMessages.some((text) => text.includes("pi 已完成"))).toBe(false);
    } finally {
      await host.dispose();
      vscode.__stub.config.clear();
      if (previousPromptLog === undefined) delete process.env.FAKE_PI_PROMPT_LOG;
      else process.env.FAKE_PI_PROMPT_LOG = previousPromptLog;
    }
  }, 30_000);

  it("握手未完成（starting）时就能读到当前目录历史（T247/T250）", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const vscode = await import("./stubs/vscode");
    const temp = await mkdtemp(join(tmpdir(), "pi-bridge-starting-history-"));
    dirs.push(temp);
    const sessionsRoot = join(temp, "sessions");
    const sessionDir = join(sessionsRoot, "--work--");
    await mkdir(sessionDir, { recursive: true });
    await writeFile(
      join(sessionDir, "history.jsonl"),
      `${JSON.stringify({ type: "session", version: 3, id: "history", cwd: process.cwd() })}\n${JSON.stringify({
        type: "message",
        message: { role: "user", content: "历史问题", timestamp: 1 },
      })}\n`,
    );
    const wrapper = join(temp, "slow-pi.sh");
    await writeFile(wrapper, `#!/bin/sh\nsleep 0.4\nexec '${process.execPath}' '${FAKE_PI}' "$@"\n`);
    await chmod(wrapper, 0o755);
    vscode.__stub.config.clear();
    vscode.__stub.config.set("executablePath", wrapper);
    vscode.__stub.config.set("sessionDir", sessionsRoot);
    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(join(temp, "storage")),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    const posted: HostToWebview[] = [];
    let receive: ((message: unknown) => void) | null = null;
    const send = (message: unknown): void => {
      if (!receive) throw new Error("webview 尚未绑定");
      receive(message);
    };
    const disposable = { dispose: () => undefined };
    const view = {
      badge: undefined as unknown,
      webview: {
        options: {},
        html: "",
        cspSource: "vscode-webview://host-test",
        asWebviewUri: (uri: { toString(): string }) => uri,
        postMessage: async (message: HostToWebview) => {
          posted.push(message);
          return true;
        },
        onDidReceiveMessage: (callback: (message: unknown) => void) => {
          receive = callback;
          return disposable;
        },
      },
      onDidChangeVisibility: () => disposable,
      onDidDispose: () => disposable,
    };
    try {
      host.initialize();
      const provider = vscode.__stub.webviewProviders.get("piBridge.chat") as {
        resolveWebviewView: (view: unknown) => Promise<void>;
      };
      await provider.resolveWebviewView(view);
      send({ kind: "webview/ready" });
      await waitFor(() =>
        posted.some(
          (message) =>
            message.kind === "state" &&
            message.state.connection === "starting" &&
            message.state.recentSessions.some((session) => session.label === "历史问题"),
        ),
      );
    } finally {
      await host.dispose();
      vscode.__stub.config.clear();
    }
  }, 30_000);

  it("启动失败时把失败状态与引导回写可见 VM，且启动中就能读到当前目录历史（T247）", async () => {
    const { PiBridgeHost } = await import("../src/extension/host");
    const vscode = await import("./stubs/vscode");

    const temp = await mkdtemp(join(tmpdir(), "pi-bridge-start-fail-"));
    dirs.push(temp);
    const sessionsRoot = join(temp, "sessions");
    const sessionDir = join(sessionsRoot, "--work--");
    await mkdir(sessionDir, { recursive: true });
    const sessionPath = join(sessionDir, "history.jsonl");
    await writeFile(
      sessionPath,
      `${JSON.stringify({ type: "session", version: 3, id: "history", cwd: process.cwd() })}\n${JSON.stringify({
        type: "message",
        message: { role: "user", content: "历史问题", timestamp: 1 },
      })}\n`,
    );

    const wrapper = join(temp, "fail-pi.sh");
    await writeFile(wrapper, "#!/bin/sh\nexit 1\n");
    await chmod(wrapper, 0o755);

    vscode.__stub.config.clear();
    vscode.__stub.config.set("executablePath", wrapper);
    vscode.__stub.config.set("sessionDir", sessionsRoot);

    const context = {
      subscriptions: [],
      extensionUri: vscode.Uri.file(process.cwd()),
      globalStorageUri: vscode.Uri.file(join(temp, "storage")),
      extensionMode: vscode.ExtensionMode.Production,
    } as unknown as ExtensionContext;
    const host = new PiBridgeHost(context);
    const posted: HostToWebview[] = [];
    let receive: ((message: unknown) => void) | null = null;
    const send = (message: unknown): void => {
      if (!receive) throw new Error("webview 尚未绑定");
      receive(message);
    };
    const disposable = { dispose: () => undefined };
    const view = {
      badge: undefined as unknown,
      webview: {
        options: {},
        html: "",
        cspSource: "vscode-webview://host-test",
        asWebviewUri: (uri: { toString(): string }) => uri,
        postMessage: async (message: HostToWebview) => {
          posted.push(message);
          return true;
        },
        onDidReceiveMessage: (callback: (message: unknown) => void) => {
          receive = callback;
          return disposable;
        },
      },
      onDidChangeVisibility: () => disposable,
      onDidDispose: () => disposable,
    };

    try {
      host.initialize();
      const provider = vscode.__stub.webviewProviders.get("piBridge.chat") as {
        resolveWebviewView: (view: unknown) => Promise<void>;
      };
      await provider.resolveWebviewView(view);
      send({ kind: "webview/ready" });

      await waitFor(() =>
        posted.some(
          (message) =>
            message.kind === "state" &&
            message.state.connection === "crashed" &&
            message.state.guide !== null &&
            message.state.recentSessions.some((session) => session.label === "历史问题"),
        ),
      );

      // 启动失败时点击最近会话：不能弹「已切换会话」，应弹切换失败。
      send({ kind: "session/open", file: sessionPath });
      await waitFor(() =>
        posted.some(
          (message) =>
            message.kind === "state" &&
            message.state.notices.some((notice) => notice.text === "切换会话失败"),
        ),
      );
      expect(
        posted.some(
          (message) =>
            message.kind === "state" &&
            message.state.notices.some((notice) => notice.text === "已切换会话"),
        ),
      ).toBe(false);
    } finally {
      await host.dispose();
      vscode.__stub.config.clear();
    }
  }, 30_000);
});
