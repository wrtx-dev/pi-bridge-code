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
import { ownBundleName, toolOwnedByOtherExtension } from "../shared/tool-owner";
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
  getAllTools?(): Array<{ name?: unknown; sourceInfo?: { path?: unknown } }>;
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
  // **不在 load 阶段注册**：pi 1.8 起“两个扩展注册同名工具”是致命错误（pi 直接退出），
  // 而用户可能已经装了自己的 `pi_subagents` 扩展（同样叫 `pi_subagent`）。改到
  // `session_start` / 每轮开始前再注册，并先检查工具是否已由**别的扩展**提供。
  let toolRegistered = false;
  /** 工具不在表里的提示只写一次：每轮都写 stderr 会变成噪声。 */
  let warnedMissing = false;
  /** “已被其它扩展占名”的提示也只写一次。 */
  let warnedForeign = false;
  const subagentConfig: ReturnType<typeof parseSubagentToolConfig> = enabled.has("agent")
    ? parseSubagentToolConfig(process.env)
    : null;
  /** 本 shim 的 bundle 文件名：用来以 `sourceInfo.path` 判断工具是谁注册的。 */
  const OWN_TOOL_OWNER = ownBundleName("agent");

  /** 本 shim 是否曾经成功注册过自己的工具（重注册时不再做归属检查，T142）。 */
  let registeredByUs = false;

  /**
   * `pi_subagent` 是否已经被**另一个扩展**注册。
   *
   * pi 1.8 在加载阶段就把同名工具当致命冲突，所以本 shim 不能先注册；
   * 到 `session_start` 时所有扩展都已加载，看 `getAllTools().sourceInfo.path` 即可分辨。
   */
  const ownedByOtherExtension = (): boolean =>
    toolOwnedByOtherExtension(pi.getAllTools?.(), "pi_subagent", OWN_TOOL_OWNER, registeredByUs);

  /**
   * 注册本 shim 的工具；已被别的扩展占名时让位（同名工具只能有一个提供者）。
   *
   * @returns `registered` 本次注册成功；`foreign` 已由别的扩展提供；`failed` 无法注册
   */
  const registerOurTool = (): "registered" | "foreign" | "failed" => {
    if (!subagentConfig) return "failed";
    // 旧版 pi 没有 registerTool：不能把名字塞给模型（会变成不可调用的声明）。
    if (!pi.registerTool) {
      toolRegistered = false;
      return "failed";
    }
    if (ownedByOtherExtension()) {
      if (!warnedForeign) {
        warnedForeign = true;
        // stderr 只给人看，不进协议（rpc-adapter §11 铁律 10 的同类）。
        process.stderr.write(
          "[agent] pi_subagent 已由另一个扩展提供，本 shim 跳过注册（要保持只有一个提供者；不需要本 shim 时把 piBridge.subagentEnabled 关掉）\n",
        );
      }
      toolRegistered = false;
      return "foreign";
    }
    try {
      pi.registerTool(createSubagentTool(subagentConfig));
      registeredByUs = true;
      toolRegistered = true;
      return "registered";
    } catch {
      // 工具注册失败不影响命令与 pi 运行。
      toolRegistered = false;
      return "failed";
    }
  };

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

  /**
   * 确认 `pi_subagent` 在工具表里且已激活；返回是否可写进提示词。
   *
   * 恢复已有会话时，pi 会按 transcript 里记录的 system message 还原“激活的工具”，
   * 那时 `pi_subagent` 还不存在，于是注册了也不会出现在工具表里。
   * 所以在 session_start / 每轮开始前把它补回去（只在确实注册成功时）。
   *
   * @param reregister 是否重新注册（会话开始时刷工具表，避免每轮替换导致提示词抖动）
   */
  const ensureToolActive = (reregister: boolean): boolean => {
    if (!subagentConfig) return false;
    try {
      // 已在别处注册过（或首次）：先注册，别让退化的“工具表里已经有名字”骗过我们。
      // 恢复会话时旧 transcript loadout 可能把工具判定为 removed；重新 register（替换）强制刷新。
      if (!toolRegistered || reregister) {
        const outcome = registerOurTool();
        if (outcome !== "registered") return false;
      }
      const all = pi.getAllTools?.();
      if (all && !all.some((tool) => tool.name === "pi_subagent")) {
        // 工具被 --tools/--no-tools 过滤或注册失败：留一行可检索的诊断（只写一次，避免每轮刷屏）。
        if (!warnedMissing) {
          warnedMissing = true;
          process.stderr.write("[agent] pi_subagent is not registered (check --tools/--no-tools or extension load errors)\n");
        }
        return false;
      }
      const active = pi.getActiveTools?.();
      // 拿不到激活集（旧版 pi）：按“可用”处理（与 vscode shim 一致）。
      if (active === undefined) return true;
      // 激活集为空 = 还没装载好：不能只塞我们的工具（会把 read/grep 挤掉），也不声明。
      if (active.length === 0) return false;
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
  if (subagentConfig) {
    // 不在 load 阶段注册（pi 1.8 的同名工具冲突是致命错）；session_start 时再注册。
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
      // 诊断脚手架：生产不跑（否则每轮都白 map 一遍工具表）。
      if (process.env.PI_BRIDGE_AGENT_DIAG !== "1") return;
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
