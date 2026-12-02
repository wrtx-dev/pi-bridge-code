/**
 * 真实 pi 的端到端冒烟（默认跳过）。
 *
 * 运行：`PI_BRIDGE_LIVE=1 npx vitest run test/live-session.test.ts`
 *
 * 覆盖 spawn → 握手 → prompt → 流式 → 工具卡片 → agent_settled → 优雅关停。
 * 不放进默认 CI：需要已安装并登录的 pi，且会消耗真实 token。
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PiSession } from "../src/extension/core/session";
import type { DialogResponse } from "../src/shared/protocol";
import { SessionViewModel } from "../src/extension/core/session-view-model";
import { resolvePiExecutable } from "../src/extension/rpc/supervisor";

const LIVE = process.env.PI_BRIDGE_LIVE === "1";
/** 交互自检扩展：用 `-e` 显式加载，模拟用户配置 piBridge.extraArgs 的效果。 */
const UI_PROBE = fileURLToPath(new URL("./fixtures/pi-extensions/ui-probe.ts", import.meta.url));
/** 构建产物中的 guard；未构建时跳过相关用例。 */
const GUARD = join(process.cwd(), "dist", "pi-guard.js");

/** 轮询等待条件成立；用于观察事件驱动的状态变化。 */
async function waitFor(predicate: () => boolean, timeoutMs = 90_000, intervalMs = 100): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`等待超时（${timeoutMs}ms）`);
}

/** 起一个 RPC 进程跑 `get_commands`，返回命令名列表（不消耗 token）。 */
function listCommands(executable: string, shim: string, flags: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["--mode", "rpc", "--no-session", "-e", shim], {
      env: { ...process.env, PI_BRIDGE_COMMANDS: flags },
      stdio: ["pipe", "pipe", "ignore"],
    });
    let buffer = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("get_commands 超时"));
    }, 60_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        try {
          const record = JSON.parse(line) as { command?: string; data?: { commands?: Array<{ name?: string }> } };
          if (record.command === "get_commands") {
            clearTimeout(timer);
            child.stdin.end();
            resolve((record.data?.commands ?? []).map((item) => item.name ?? ""));
            return;
          }
        } catch {
          // 非 JSON 行（启动日志）忽略。
        }
      }
    });
    child.on("error", reject);
    child.stdin.write(`${JSON.stringify({ id: "c1", type: "get_commands" })}\n`);
  });
}

describe.skipIf(!LIVE)("live pi session", () => {
  it("命令 shim：按 PI_BRIDGE_COMMANDS 只注册已启用的实验命令", async () => {
    const probe = await resolvePiExecutable({});
    if (!probe) return;
    const shim = join(process.cwd(), "dist", "pi-bridge-agent.js");
    expect(existsSync(shim), "先跑 npm run build:extension").toBe(true);

    const agentOnly = await listCommands(probe.path, shim, "agent");
    expect(agentOnly).toContain("pi-agent");
    expect(agentOnly).not.toContain("pi-goal");

    const goalOnly = await listCommands(probe.path, shim, "goal");
    expect(goalOnly).toContain("pi-goal");
    expect(goalOnly).not.toContain("pi-agent");
  }, 120_000);

  it(
    "启动、发消息、看到工具卡片并回到空闲",
    async () => {
      const probe = await resolvePiExecutable({});
      expect(probe, "找不到 pi 可执行文件").not.toBeNull();
      if (!probe) return;

      const vm = new SessionViewModel("zh-CN");
      const logs: string[] = [];
      const session = new PiSession({
        vm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--no-session"],
        getLocale: () => "zh-CN",
        log: (line) => logs.push(line),
        logPi: () => undefined,
      report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
      });

      try {
        const started = await session.start();
        expect(started, logs.join("\n")).toBe(true);
        expect(vm.getState().connection).toBe("ready");
        expect(vm.getState().model?.id).toBeTruthy();

        await session.prompt("列出当前目录的文件");
        await waitFor(() => vm.getState().run === "running");
        await waitFor(() => vm.getState().run === "idle" && vm.getMessages().length > 0);

        const messages = vm.getMessages();
        expect(messages.some((node) => node.kind === "user")).toBe(true);
        expect(messages.some((node) => node.kind === "tool")).toBe(true);
        const assistant = messages.filter((node) => node.kind === "assistant").at(-1);
        expect(assistant?.kind === "assistant" ? assistant.streaming : true).toBe(false);
      } finally {
        await session.dispose();
      }
    },
    150_000,
  );

  it(
    "用 --session 打开已有会话（切换会话的启动路径）",
    async () => {
      const probe = await resolvePiExecutable({});
      if (!probe) return;

      const dir = await mkdtemp(join(tmpdir(), "pi-bridge-sessions-live-"));
      const firstVm = new SessionViewModel("zh-CN");
      const first = new PiSession({
        vm: firstVm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--session-dir", dir],
        getLocale: () => "zh-CN",
        log: () => undefined,
        logPi: () => undefined,
      report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
      });

      let sessionFile: string | null = null;
      try {
        expect(await first.start()).toBe(true);
        sessionFile = firstVm.getState().identity.sessionFile;
      } finally {
        await first.dispose();
      }

      if (!sessionFile) return;
      const secondVm = new SessionViewModel("zh-CN");
      const second = new PiSession({
        vm: secondVm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--session", sessionFile],
        getLocale: () => "zh-CN",
        log: () => undefined,
        logPi: () => undefined,
      report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
      });

      try {
        expect(await second.start()).toBe(true);
        expect(secondVm.getState().identity.sessionFile).toBe(sessionFile);
      } finally {
        await second.dispose();
        await rm(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it.skipIf(!existsSync(GUARD))(
    "guard 扩展能被真实 pi 加载（ESM + jiti），不影响握手",
    async () => {
      const probe = await resolvePiExecutable({});
      if (!probe) return;

      const dir = await mkdtemp(join(tmpdir(), "pi-bridge-guard-live-"));
      const configPath = join(dir, "guard-config.json");
      await writeFile(
        configPath,
        JSON.stringify({
          editApproval: "auto",
          bashApproval: "deny-dangerous",
          allowUnsafe: false,
          protectedGlobs: [".env*"],
          bashDenyPatterns: ["rm\\s+-rf\\s+/(?:\\s|$)"],
          spoolDir: join(dir, "spool"),
          timeoutMs: 120_000,
          maxBeforeBytes: 524288,
        }),
      );

      const vm = new SessionViewModel("zh-CN");
      const stderr: string[] = [];
      const session = new PiSession({
        vm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--no-session", "-e", GUARD],
        getLocale: () => "zh-CN",
        log: () => undefined,
        logPi: (chunk) => stderr.push(chunk),
        report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
        extraEnv: { PI_BRIDGE_GUARD_CONFIG_FILE: configPath },
      });

      try {
        expect(await session.start()).toBe(true);
        expect(vm.getState().connection).toBe("ready");
        expect(stderr.join("").toLowerCase()).not.toContain("failed to load extension");
      } finally {
        await session.dispose();
        await rm(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it(
    "切换模型与 thinking 立即生效",
    async () => {
      const probe = await resolvePiExecutable({});
      if (!probe) return;

      const vm = new SessionViewModel("zh-CN");
      const session = new PiSession({
        vm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--no-session"],
        getLocale: () => "zh-CN",
        log: () => undefined,
        logPi: () => undefined,
      report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
      });

      try {
        expect(await session.start()).toBe(true);
        const state = vm.getState();
        const other = state.models.find((model) => model.id !== state.model?.id);
        if (!other) return;

        await session.setModel(other.provider, other.id);
        expect(vm.getState().model?.id).toBe(other.id);

        const levels = vm.getState().thinking.available;
        const target = levels.find((level) => level !== vm.getState().thinking.current);
        if (target) {
          await session.setThinking(target);
          expect(vm.getState().thinking.current).toBe(target);
        }
      } finally {
        await session.dispose();
      }
    },
    120_000,
  );

  it(
    "`!` 直通 shell：卡片带命令与输出",
    async () => {
      const probe = await resolvePiExecutable({});
      if (!probe) return;

      const vm = new SessionViewModel("zh-CN");
      const session = new PiSession({
        vm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--no-session"],
        getLocale: () => "zh-CN",
        log: () => undefined,
        logPi: () => undefined,
      report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
      });

      try {
        expect(await session.start()).toBe(true);
        await session.runBash("echo hello-pi-bridge");

        await waitFor(
          () =>
            vm.getMessages().some(
              (node) =>
                node.kind === "tool" &&
                node.toolName === "bash" &&
                node.status === "ok" &&
                (node.output ?? "").includes("hello-pi-bridge"),
            ),
          20_000,
        );
      } finally {
        await session.dispose();
      }
    },
    120_000,
  );

  it(
    "扩展交互：confirm / select / input / editor / notify 在真实 pi 上往返正确",
    async () => {
      const probe = await resolvePiExecutable({});
      if (!probe) return;

      const vm = new SessionViewModel("zh-CN");
      const session = new PiSession({
        vm,
        executable: probe.path,
        cwd: process.cwd(),
        args: ["--mode", "rpc", "--no-session", "-e", UI_PROBE],
        getLocale: () => "zh-CN",
        log: () => undefined,
        logPi: () => undefined,
      report: () => undefined,
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNotifyToast: () => true,
        onLocalNewSession: () => undefined,
      });

      /** 跑一个子命令：等对话框 → 回包 → 等扩展通过 notify 回显它收到的值。 */
      const runCase = async (command: string, response: DialogResponse | null, expected: string): Promise<void> => {
        // pi 先发 extension_ui_request，handler 结束后才回 prompt 响应：
        // 所以不能先 await prompt，否则会与"等用户回答"互相卡死。
        const promptDone = session.prompt(`/ui-probe ${command}`);
        if (response) {
          await waitFor(() => vm.getState().dialogs.length > 0, 20_000);
          const dialog = vm.getState().dialogs.at(-1);
          expect(dialog).toBeDefined();
          if (!dialog) return;
          expect(vm.getState().run).toBe("waiting-user");
          session.respondDialog(dialog.id, response);
        }
        await waitFor(() => vm.getState().notices.some((notice) => notice.text.includes(expected)), 20_000);
        await promptDone;
        await waitFor(() => vm.getState().dialogs.length === 0, 10_000);
      };

      try {
        expect(await session.start()).toBe(true);

        await runCase("confirm", { confirmed: true }, "confirm → true");
        await runCase("confirm", { confirmed: false }, "confirm → false");
        await runCase("select", { value: "预发" }, 'select → "预发"');
        await runCase("input", { value: "hello" }, 'input → "hello"');
        await runCase("editor", { value: "edited line" }, 'editor → "edited line"');

        // notify：三种级别各一条，同文第二条应被 10s 去重。
        await runCase("notify", null, "warning 通知");
        const notices = vm.getState().notices;
        expect(notices.filter((notice) => notice.text.includes("info 通知"))).toHaveLength(1);
        expect(notices.some((notice) => notice.level === "warn" && notice.text.includes("warning 通知"))).toBe(true);
        expect(notices.some((notice) => notice.level === "error" && notice.text.includes("error 通知"))).toBe(true);
      } finally {
        await session.dispose();
      }
    },
    150_000,
  );
});
