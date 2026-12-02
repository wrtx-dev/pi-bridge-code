/**
 * 注入 pi 进程的命令 shim（`-e` 每进程加载，零写入）。
 *
 * 它做两件事，都只是"声明"：
 * 1. 注册 `/pi-goal`、`/pi-agent` 命令，让 `get_commands` 能返回它们
 *    （`source: "extension"`），从而出现在 Pi Bridge 的 `/` 补全里；
 * 2. agent 功能开启时注册 `pi_subagent` 工具，让主 agent 能主动调用只读子代理。
 *
 * 真正的状态机与审批在宿主；命令 handler 只给"别的客户端"（pi 的 TUI、其它 RPC
 * 客户端）兜底提示。子代理工具则确实会 spawn 一个只读 `pi --print` 子进程——
 * 这是唯一在 pi 进程内执行的动作，且被 `--tools read,grep,find,ls` 限制住。
 *
 * 约束（docs/proposals/loop-goal-subagents.md §3.3、AGENTS D27）：
 * - 不写 pi 的安装目录 / 扩展目录 / 配置目录；
 * - 子进程 `--no-extensions`（避免递归加载本 shim）、`--no-session`（不落盘）；
 * - 任何异常都必须吞掉，加载失败最多是"命令/工具不出现"。
 */

import { createSubagentTool, parseSubagentToolConfig } from "./subagent-tool";

/** pi 扩展 API 的最小结构；不引入 pi 的包，避免运行时依赖（AGENTS §5）。 */
interface CommandExtensionApi {
  registerCommand?(
    name: string,
    options: {
      description: string;
      handler: (args: string, ctx: { ui: { notify(message: string, level?: string): void } }) => unknown;
    },
  ): void;
  /** 只声明我们用到的那部分签名；参数 schema 用普通 JSON Schema。 */
  registerTool?(tool: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    execute: (
      toolCallId: string,
      params: { task?: unknown; role?: unknown },
      signal?: AbortSignal,
    ) => Promise<{
      content: Array<{ type: "text"; text: string }>;
      details: Record<string, unknown>;
      isError?: boolean;
    }>;
  }): void;
}

/** 显示给其它客户端的兜底提示（这些命令需要 Pi Bridge 面板里的状态机）。 */
const HANDLED_BY_PANEL = "Pi Bridge 处理这条命令：请在 VS Code 的 Pi Bridge 面板里使用。";

/**
 * 要注册的命令：宿主用 `PI_BRIDGE_COMMANDS=goal,agent` 告知哪些实验项已开启。
 *
 * 没有这个环境变量（手工 `-e` 加载）时两个都注册，保持"显式加载即声明"的直觉。
 */
function enabledCommands(): Set<string> {
  const raw = process.env.PI_BRIDGE_COMMANDS;
  if (raw === undefined) return new Set(["goal", "agent"]);
  return new Set(raw.split(",").map((item) => item.trim()).filter(Boolean));
}

/**
 * 注册命令的唯一入口。
 *
 * @param pi pi 注入的扩展 API；老版本没有 `registerCommand` 时静默跳过
 */
export default function piBridgeAgent(pi: CommandExtensionApi): void {
  const enabled = enabledCommands();

  // `pi_subagent`：让主 agent 主动调用只读子代理（实验项随 agent 开关一起启用）。
  if (enabled.has("agent")) {
    const config = parseSubagentToolConfig(process.env);
    if (config) {
      try {
        pi.registerTool?.(createSubagentTool(config));
      } catch {
        // 工具注册失败不影响命令与 pi 运行。
      }
    }
  }

  try {
    if (enabled.has("goal")) {
      pi.registerCommand?.("pi-goal", {
        description: "设置完成条件，让 pi 跨轮推进到目标达成（由 Pi Bridge 处理）",
        handler: (_args, ctx) => {
          ctx.ui.notify(HANDLED_BY_PANEL, "info");
        },
      });
    }
    if (enabled.has("agent")) {
      pi.registerCommand?.("pi-agent", {
        description: "只读子代理：跑一个探索任务（由 Pi Bridge 处理）",
        handler: (_args, ctx) => {
          ctx.ui.notify(HANDLED_BY_PANEL, "info");
        },
      });
    }
  } catch {
    // 声明式注册失败不影响 pi 运行；命令只是不出现在补全里。
  }
}
