/**
 * 注入 pi 进程的 guard 扩展入口。
 *
 * 只做三件事：读环境变量里的配置、把 pi 的 ctx 适配成 GuardHost、把决策交给
 * `guard-core`（所有逻辑与异常处理都在那里，便于单测）。
 *
 * 由宿主以 `-e <extensionPath>/dist/pi-guard.js` 显式加载；配置走
 * `PI_BRIDGE_GUARD_CONFIG`（见 docs/rpc-adapter.md §4.2）。
 */
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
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

/** 会话 allowlist 上限：超过时按最久未使用淘汰（R9 无界增长按 bug）。 */
const MAX_SESSION_ALLOWLISTS = 32;

/**
 * 取会话 id；拿不到时按 ctx 对象分配一个不共享的隔离桶（T140）。
 *
 * 绝不回落到共享常量：否则 pi 不带 sessionManager 时所有会话会共用一条 allowlist。
 */
function createSessionIdResolver(): (ctx: GuardContext) => string {
  const fallbackIds = new WeakMap<object, string>();
  let seq = 0;
  return (ctx) => {
    const fromApi = ctx.sessionManager?.getSessionId?.();
    if (typeof fromApi === "string" && fromApi.length > 0) return fromApi;
    let id = fallbackIds.get(ctx);
    if (!id) {
      seq += 1;
      id = `unknown-${seq}`;
      fallbackIds.set(ctx, id);
    }
    return id;
  };
}

export default function piBridgeGuard(pi: GuardExtensionApi): void {
  // Apply all 的 allowlist 按会话隔离（T140）：同一进程内的 switch_session / fork / clone / new_session
  // 不共享审批放行；切回旧会话时保留它自己的集合（懒存入，上限 32）。
  const allowlists = new Map<string, Set<string>>();
  const resolveSessionId = createSessionIdResolver();
  const inlineConfig = process.env.PI_BRIDGE_GUARD_CONFIG;
  const configFile = process.env.PI_BRIDGE_GUARD_CONFIG_FILE;

  /** 解析配置；`spoolDir` 为空视为无效（文件被写坏/截短），交给调用方回退另来源（T213）。 */
  const parseValidConfig = (raw: string | undefined): GuardConfig | null => {
    const config = parseGuardConfig(raw);
    return config.spoolDir ? config : null;
  };

  /** 每次 tool_call 重新读配置：客户端改审批策略不需要重启 pi（C 层立即生效）。 */
  const loadConfig = async (): Promise<GuardConfig> => {
    if (configFile) {
      try {
        const fromFile = parseValidConfig(await readFile(configFile, "utf8"));
        if (fromFile) return fromFile;
      } catch {
        // 文件缺失或不可读时退回启动时的内联配置。
      }
    }
    // 文件内容无效/缺字段时也回退 inline 快照（不能静默用 defaults 的 spoolDir 丢失提案）。
    return parseValidConfig(inlineConfig) ?? parseGuardConfig(inlineConfig);
  };

  pi.on("tool_call", async (event, ctx) => {
    const config = await loadConfig();
    const spoolRoot = config.spoolDir || join(tmpdir(), "pi-bridge-guard-spool");
    const sessionId = resolveSessionId(ctx);
    // 入口即取同一个 Set：并发 tool_call 各自 new Set 会互相覆盖 Apply all（T229）。
    let allowlist = allowlists.get(sessionId);
    if (!allowlist) {
      allowlist = new Set<string>();
      allowlists.set(sessionId, allowlist);
      while (allowlists.size > MAX_SESSION_ALLOWLISTS) {
        // 优先淘汰空条目（从未 Apply all），不挤掉真正持有放行记录的会话（T229 复审）。
        let victim: string | undefined;
        for (const [sid, set] of allowlists) {
          if (sid !== sessionId && set.size === 0) {
            victim = sid;
            break;
          }
        }
        if (victim === undefined) {
          for (const sid of allowlists.keys()) {
            if (sid !== sessionId) {
              victim = sid;
              break;
            }
          }
        }
        if (victim === undefined) break;
        allowlists.delete(victim);
      }
    }
    const host: GuardHost = {
      cwd: typeof ctx.cwd === "string" && ctx.cwd.length > 0 ? ctx.cwd : process.cwd(),
      sessionId,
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

      // 符号链接真实路径：目标不存在（新建）返回 null，由 guard-core 向上找祖先（T163）。
      realpath: async (absPath) => {
        try {
          return await realpath(absPath);
        } catch {
          return null;
        }
      },
    };

    const decision = await handleToolCall(event, config, host, allowlist);
    // 懒存入：只有真的产生 Apply all 放行才占条目；重新插入以标记最近使用，并淘汰最旧会话。
    if (allowlist.size > 0) {
      allowlists.delete(sessionId);
      allowlists.set(sessionId, allowlist);
      while (allowlists.size > MAX_SESSION_ALLOWLISTS) {
        const oldest = allowlists.keys().next().value;
        if (oldest === undefined) break;
        allowlists.delete(oldest);
      }
    }
    return decision;
  });
}
