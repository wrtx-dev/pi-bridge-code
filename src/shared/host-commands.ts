/**
 * 宿主命令清单（D28）：只列"RPC / 本地文件能实现"的 TUI 命令。
 *
 * 只放元数据与解析（纯函数）；执行在 `host.runHostCommand`。
 * `get_commands` 里同名时以 pi 为准（`session.hasRemoteCommand`）。
 */

import type { RunState } from "./protocol";

export interface HostCommandInfo {
  name: string;
  /** 补全里的一行说明（暂用中文，随设置面板一起 i18n）。 */
  description: string;
  /** 需要会话空闲（fork / clone / resume / import）。 */
  requiresIdle?: boolean;
}

/**
 * 现在是否该拒掉 `requiresIdle` 的命令。
 *
 * 只看“真在跑”的两态：`aborted` 是一轮**已经结束**（用户按了 Esc），它要等到下一轮 `agent_start`
 * （或 `setStreaming(false)` / `resetTranscript`）才回到 `idle`；fork/clone/切换后由 `get_state.isStreaming`
 * 经 `applyState` 归位。
 * 中止后接着 fork / 换会话是最常见的路径，不能拒。
 *
 * 白名单式：将来 `RunState` 新增一态时，这里的 `never` 会被编译器拦下，必须显式决定新态算不算忙。
 *
 * @param run 当前会话的运行状态
 */
export function blocksIdleCommand(run: RunState): boolean {
  switch (run) {
    case "running":
    case "waiting-user":
      return true;
    case "idle":
    case "aborted":
      return false;
    default: {
      const unhandled: never = run;
      void unhandled;
      // 未知值（跨进程/旧版 webview）宁可当“忙”：放行会话替换比误拒更贵。
      return true;
    }
  }
}

export const HOST_COMMANDS: readonly HostCommandInfo[] = [
  { name: "model", description: "切换模型（可跟 provider/id）" },
  { name: "thinking", description: "切换 thinking 等级" },
  { name: "name", description: "查看/设置会话名" },
  { name: "copy", description: "复制最后一条助手消息" },
  { name: "session", description: "查看会话信息与用量" },
  { name: "export", description: "导出会话（HTML/JSONL）" },
  { name: "fork", description: "从某条消息分叉（历史面板）", requiresIdle: true },
  { name: "clone", description: "克隆当前分支", requiresIdle: true },
  { name: "resume", description: "切换会话（历史面板）", requiresIdle: true },
  { name: "tree", description: "查看会话树（历史面板）" },
  { name: "import", description: "导入 JSONL 会话", requiresIdle: true },
  { name: "settings", description: "打开 Pi Bridge 设置面板" },
];

/** 解析 `/name rest`；只接受清单里的命令，未知返回 null。 */
export function matchHostCommand(text: string): { command: HostCommandInfo; args: string } | null {
  const match = /^\/([a-zA-Z0-9:_-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const name = (match[1] ?? "").toLowerCase();
  const command = HOST_COMMANDS.find((item) => item.name === name);
  if (!command) return null;
  return { command, args: (match[2] ?? "").trim() };
}
