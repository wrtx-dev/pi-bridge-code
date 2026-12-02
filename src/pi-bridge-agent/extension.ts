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

import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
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
  /** 会话恢复后会按 transcript 还原工具表，需要在会话/轮次开始时补回本工具。 */
  on?(event: "session_start", handler: (event: { reason?: unknown }) => void): void;
  on?(event: "before_provider_request", handler: (event: { payload?: unknown }) => void): void;
  on?(
    event: "before_agent_start",
    handler: (event: { messageType?: unknown; systemPromptOptions?: { selectedTools?: string[] } }) => void,
  ): void;
  getActiveTools?(): string[];
  getAllTools?(): Array<{ name?: unknown }>;
  setActiveTools?(names: string[]): void;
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
  let toolRegistered = false;
  let subagentConfig: ReturnType<typeof parseSubagentToolConfig> = null;
  if (enabled.has("agent")) {
    subagentConfig = parseSubagentToolConfig(process.env);
    if (subagentConfig) {
      try {
        pi.registerTool?.(createSubagentTool(subagentConfig));
        toolRegistered = true;
      } catch {
        // 工具注册失败不影响命令与 pi 运行。
      }
    }
  }

  /**
   * 恢复已有会话时，pi 会按 transcript 里记录的 system message 还原"激活的工具"，
   * 那时 `pi_subagent` 还不存在，于是注册了也不会出现在工具表里。
   * 在 session_start / 每轮开始前把它补回去（只在确实注册成功时）。
   */
  /**
   * 一次性诊断：把当前 active/all 工具写到扩展的 globalStorage（非 pi 目录），
   * 用于定位"恢复会话后工具不出现"到底卡在注册、激活还是声明刷新。
   */
  const diag = (where: string, reason?: unknown): void => {
    if (process.env.PI_BRIDGE_AGENT_DIAG !== "1") return;
    const dir = process.env.PI_BRIDGE_DIAG_DIR;
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      const active = pi.getActiveTools?.() ?? [];
      const all = (pi.getAllTools?.() ?? []).map((tool) => tool.name);
      const file = `${dir}/agent-diag.log`;
      // 简单上限：>256KB 清空重建，避免诊断日志无限增长。
      try {
        if (statSync(file).size > 256 * 1024) writeFileSync(file, "");
      } catch {
        // 文件不存在。
      }
      appendFileSync(
        file,
        `${JSON.stringify({ ts: Date.now(), where, reason, registered: toolRegistered, active, all })}\n`,
      );
    } catch {
      // 诊断失败忽略。
    }
  };

  const ensureToolActive = (reregister: boolean): boolean => {
    if (!toolRegistered || !subagentConfig) return false;
    try {
      // 恢复会话时旧 transcript loadout 可能把工具判定为 removed；只在会话开始时
      // 重新 register（替换）强制刷新，避免每轮都替换工具造成提示词抖动。
      if (reregister) pi.registerTool?.(createSubagentTool(subagentConfig));
      const all = pi.getAllTools?.();
      if (all && !all.some((tool) => tool.name === "pi_subagent")) {
        // 工具被 --tools/--no-tools 过滤或注册失败：留一行可检索的诊断。
        process.stderr.write("[agent] pi_subagent is not registered (check --tools/--no-tools or extension load errors)\n");
        return false;
      }
      const active = pi.getActiveTools?.() ?? [];
      if (!active.includes("pi_subagent")) {
        if (!pi.setActiveTools) return false;
        pi.setActiveTools([...new Set([...active, "pi_subagent"])]);
      }
      // 拿不到 getAllTools 的旧版 pi 视为"无法确认"，但主动 set 成功即认为可用。
      return true;
    } catch {
      // 工具补激活失败不影响 pi；用户仍可通过新会话获得工具。
      return false;
    }
  };
  if (toolRegistered) {
    diag("load");
    pi.on?.("session_start", (event) => {
      diag("session_start:before", event.reason);
      ensureToolActive(true);
      diag("session_start:after", event.reason);
    });
    /**
     * 恢复会话时仅 setActiveTools 不足以让模型看到新工具：system prompt 的 selectedTools
     * 仍来自 transcript。before_agent_start 里把它补进去，pi 会同时更新工具声明与提示词。
     */
    // 临时诊断：记录真正发给 provider 的工具名（不是 active 列表）。
    pi.on?.("before_provider_request", (event) => {
      const payload = (event.payload ?? {}) as { tools?: Array<{ name?: unknown; function?: { name?: unknown } }> };
      const tools = Array.isArray(payload.tools)
        ? payload.tools.map((tool) => tool.name ?? tool.function?.name ?? "?")
        : [];
      diag("provider", tools);
    });
    pi.on?.("before_agent_start", (event) => {
      const reason = event.messageType;
      diag("before_agent_start:before", reason);
      const activeNow = ensureToolActive(false);
      const selected = event.systemPromptOptions?.selectedTools;
      // 工具被 --tools 过滤时不能再写进 selectedTools，否则模型会看到不可调用的声明。
      if (activeNow && Array.isArray(selected) && !selected.includes("pi_subagent")) selected.push("pi_subagent");
      diag("before_agent_start:after", reason);
    });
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
