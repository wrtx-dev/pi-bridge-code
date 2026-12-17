/**
 * 启动参数构造（docs/architecture.md §3.2）。
 *
 * 只拼 argv 数组、不拼 shell 字符串（docs/engineering.md §6）。
 * 顺序：`--mode rpc` → 模型/thinking → 资源目录 → 会话持久化 → 用户额外参数。
 */
import type { ThinkingLevel } from "../../shared/protocol";

export interface LaunchConfig {
  provider: string;
  model: string;
  thinkingLevel: ThinkingLevel | "";
  enabledModels: string[];
  agentDir: string;
  sessionDir: string;
  sessionPersistence: boolean;
  extraArgs: string[];
  /** 额外启用的 pi 内置工具（会自动加 `+` 前缀，保留默认工具与扩展工具）。 */
  extraTools?: readonly string[];
  /** guard 扩展脚本路径；存在时以 `-e` 显式加载。 */
  guardScript?: string;
  /** 命令 shim 路径（只注册 `/pi-goal` 等）；存在时以第二个 `-e` 加载。 */
  commandScript?: string;
  /** 问卷扩展路径（注册 ask_questions）；存在时再以 `-e` 加载。 */
  askScript?: string;
  /** VS Code 能力 shim（D30）；存在且开关打开时以 `-e` 加载。 */
  vscodeScript?: string;
}

/** 生成 `pi` 的完整参数（不含可执行文件本身）。 */
export function buildPiArgs(config: LaunchConfig): string[] {
  const args: string[] = ["--mode", "rpc"];

  if (config.provider.trim()) args.push("--provider", config.provider.trim());
  if (config.model.trim()) args.push("--model", config.model.trim());
  if (config.thinkingLevel) args.push("--thinking", config.thinkingLevel);

  const models = config.enabledModels.map((model) => model.trim()).filter(Boolean);
  if (models.length > 0) args.push("--models", models.join(","));

  if (config.agentDir.trim()) args.push("--agent-dir", config.agentDir.trim());
  if (config.sessionDir.trim()) args.push("--session-dir", config.sessionDir.trim());
  if (!config.sessionPersistence) args.push("--no-session");
  // 补 grep/find/ls：否则 pi 会发出 "Use bash for file operations" 的 system rule。
  const extraTools = (config.extraTools ?? [])
    .map((tool) => tool.trim())
    .filter((tool) => /^\+?[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(tool))
    .map((tool) => (tool.startsWith("+") ? tool : `+${tool}`));
  if (extraTools.length > 0) args.push("--tools", extraTools.join(","));

  // guard 用显式路径加载：不受 --no-extensions 影响，也不依赖用户安装。
  if (config.guardScript) args.push("-e", config.guardScript);
  // 命令 shim 与 guard 分开注入：只声明命令，零写入；缺失时命令不出现在补全里。
  if (config.commandScript) args.push("-e", config.commandScript);
  if (config.askScript) args.push("-e", config.askScript);
  // 宿主桥（D30）：只声明 vscode_* 工具，实际执行全在宿主侧。
  if (config.vscodeScript) args.push("-e", config.vscodeScript);

  args.push(...config.extraArgs.map((arg) => arg.trim()).filter(Boolean));
  return args;
}
