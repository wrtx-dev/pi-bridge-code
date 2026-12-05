/**
 * 斜杠命令分派：本地命令自己处理，其余原样作为 `prompt.message` 发给 pi。
 *
 * 以 pi 的 `get_commands` 为准（D6）；TUI 内置命令只补 RPC / 本地文件能实现的子集（D28，
 * 见 `shared/host-commands.ts`），不替用户改写命令文本。
 */
import type { SlashCommandInfo } from "../../shared/protocol";
import { HOST_COMMANDS } from "../../shared/host-commands";

/** 本地命令（不发给 pi），与 `get_commands` 的结果合并后展示。 */
export const LOCAL_COMMANDS: readonly SlashCommandInfo[] = [
  { name: "new", description: "新建会话（重启 pi 进程）", source: "local" },
  { name: "stop", description: "中止当前运行", source: "local" },
  { name: "compact", description: "压缩上下文，可跟自定义说明", source: "local" },
  // 兜底项：注入 shim 正常时以 pi 的 `extension` 条目为准（mergeCommands 会让位）。
  { name: "pi-goal", description: "设置完成条件，跨轮推进到达成（Pi Bridge 处理）", source: "local" },
  { name: "pi-agent", description: "只读子代理：跑一个探索任务（Pi Bridge 处理）", source: "local" },
  // TUI 内置命令的宿主补齐（D28）；同名时 pi 优先（mergeCommands 会让位）。
  ...HOST_COMMANDS.map((command): SlashCommandInfo => ({
    name: command.name,
    description: command.description,
    source: "local",
  })),
];

export type SlashIntent =
  | { kind: "local"; action: "new" | "stop" }
  | { kind: "compact"; instructions: string }
  | { kind: "goal"; rest: string }
  | { kind: "agent"; rest: string }
  | { kind: "passthrough" };

/** 解析本地命令；其余（包括未知命令）一律透传给 pi。 */
export function parseSlashIntent(text: string): SlashIntent {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return { kind: "passthrough" };

  const match = /^\/([a-zA-Z0-9:_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return { kind: "passthrough" };
  const name = (match[1] ?? "").toLowerCase();
  const rest = (match[2] ?? "").trim();

  if (name === "new" || name === "stop") return { kind: "local", action: name };
  if (name === "compact") return { kind: "compact", instructions: rest };
  // `/pi-goal` 必须由宿主处理：pi 侧只有一条兜底通知的 handler（shim）。
  if (name === "pi-goal") return { kind: "goal", rest };
  if (name === "pi-agent") return { kind: "agent", rest };
  return { kind: "passthrough" };
}

/** 合并本地命令与 `get_commands` 的结果：同名时保留 pi 的（带描述与来源）。 */
export function mergeCommands(remote: readonly SlashCommandInfo[]): SlashCommandInfo[] {
  const names = new Set(remote.map((command) => command.name));
  return [...LOCAL_COMMANDS.filter((command) => !names.has(command.name)), ...remote];
}
