/**
 * 宿主命令清单（D28）：只列"RPC / 本地文件能实现"的 TUI 命令。
 *
 * 只放元数据与解析（纯函数）；执行在 `host.runHostCommand`。
 * `get_commands` 里同名时以 pi 为准（`session.hasRemoteCommand`）。
 */

export interface HostCommandInfo {
  name: string;
  /** 补全里的一行说明（暂用中文，随设置面板一起 i18n）。 */
  description: string;
  /** 需要会话空闲（fork/clone/import/tree 跳转）。 */
  requiresIdle?: boolean;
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
