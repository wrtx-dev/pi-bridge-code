/**
 * 注入 pi 进程的 guard 扩展入口。
 *
 * 只做三件事：读环境变量里的配置、把 pi 的 ctx 适配成 GuardHost、把决策交给
 * `guard-core`（所有逻辑与异常处理都在那里，便于单测）。
 *
 * 由宿主以 `-e <extensionPath>/dist/pi-guard.js` 显式加载；配置走
 * `PI_BRIDGE_GUARD_CONFIG`（见 docs/rpc-adapter.md §4.2）。
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import {
  handleToolCall,
  parseGuardConfig,
  type GuardConfig,
  type GuardDecision,
  type GuardHost,
  type ToolCallEvent,
} from "./guard-core";
import { safeProposalPath } from "./proposal-path";

/** pi 扩展 API 的最小结构；不引入 pi 的包，避免运行时依赖（AGENTS §5）。 */
interface GuardExtensionApi {
  on(
    event: "tool_call",
    handler: (event: ToolCallEvent, ctx: GuardContext) => Promise<GuardDecision | undefined>,
  ): void;
}

interface GuardContext {
  cwd?: string;
  ui: {
    /** pi 的 select 支持超时；带上它，宿主才能在超时前主动取消（rpc-adapter §5.4）。 */
    select(
      title: string,
      options: string[],
      opts?: { timeout?: number; blockedKind?: "permission" | "question" | "auth" },
    ): Promise<string | undefined>;
  };
  sessionManager?: {
    getSessionId?: () => string;
  };
}

export default function piBridgeGuard(pi: GuardExtensionApi): void {
  const allowlist = new Set<string>();
  const inlineConfig = process.env.PI_BRIDGE_GUARD_CONFIG;
  const configFile = process.env.PI_BRIDGE_GUARD_CONFIG_FILE;

  /** 每次 tool_call 重新读配置：客户端改审批策略不需要重启 pi（C 层立即生效）。 */
  const loadConfig = async (): Promise<GuardConfig> => {
    if (configFile) {
      try {
        return parseGuardConfig(await readFile(configFile, "utf8"));
      } catch {
        // 文件缺失或损坏时退回启动时的内联配置。
      }
    }
    return parseGuardConfig(inlineConfig);
  };

  pi.on("tool_call", async (event, ctx) => {
    const config = await loadConfig();
    const spoolRoot = config.spoolDir || join(tmpdir(), "pi-bridge-guard-spool");
    const host: GuardHost = {
      cwd: typeof ctx.cwd === "string" && ctx.cwd.length > 0 ? ctx.cwd : process.cwd(),
      sessionId: ctx.sessionManager?.getSessionId?.() ?? "session",
      now: () => Date.now(),

      // 区分"文件不存在 / 可读 / 过大"三种状态：过大时不算 diff，避免审批路径上读爆内存。
      readTextFile: async (absPath) => {
        try {
          const info = await stat(absPath);
          if (info.size > config.maxBeforeBytes) {
            return { existed: true, content: null, truncated: true };
          }
          const buffer = await readFile(absPath);
          return { existed: true, content: buffer.toString("utf8"), truncated: false };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return { existed: false, content: null, truncated: false };
          }
          throw error;
        }
      },

      writeProposal: async (relativePath, contents) => {
        const target = safeProposalPath(spoolRoot, relativePath);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, contents, { encoding: "utf8", mode: 0o600 });
      },

      askSelect: (title, options) =>
        ctx.ui.select(title, [...options], {
          timeout: config.timeoutMs,
          blockedKind: "permission",
        }),
    };

    return handleToolCall(event, config, host, allowlist);
  });
}
