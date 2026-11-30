/**
 * 真实 pi 的端到端冒烟（默认跳过）。
 *
 * 运行：`PI_BRIDGE_LIVE=1 npx vitest run test/live-session.test.ts`
 *
 * 覆盖 spawn → 握手 → prompt → 流式 → 工具卡片 → agent_settled → 优雅关停。
 * 不放进默认 CI：需要已安装并登录的 pi，且会消耗真实 token。
 */
import { describe, expect, it } from "vitest";
import { PiSession } from "../src/extension/core/session";
import { SessionViewModel } from "../src/extension/core/session-view-model";
import { resolvePiExecutable } from "../src/extension/rpc/supervisor";

const LIVE = process.env.PI_BRIDGE_LIVE === "1";

/** 轮询等待条件成立；用于观察事件驱动的状态变化。 */
async function waitFor(predicate: () => boolean, timeoutMs = 90_000, intervalMs = 100): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`等待超时（${timeoutMs}ms）`);
}

describe.skipIf(!LIVE)("live pi session", () => {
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
        notify: () => undefined,
        onComposerText: () => undefined,
        getDialogTimeoutMs: () => 0,
        getNoticesInStream: () => true,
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
});
