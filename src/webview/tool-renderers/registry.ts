/**
 * 工具卡片注册表（docs/architecture.md §11.2）。
 *
 * 新增一种工具 = 在这里注册一个摘要函数，**不改** ToolCard 或 transcript。
 * 未知工具走兜底卡片，永不抛错。
 */
import type { ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import type { TFn } from "../i18n";

export type ToolNode = Extract<MessageNode, { kind: "tool" }>;

export interface ToolRenderer {
  /** 头部一行摘要：做了什么、对哪个目标。 */
  summary: (node: ToolNode) => string;
  /**
   * 卡片是否铺输出（`ui-and-state.md §4.4`）。
   *
   * `false` 用于"输出不是用户想看的东西"的工具（`read` 是喂给模型的文件内容，
   * `write`/`edit` 的细节在 diff 面板）。失败时仍会展示错误文本，与这里无关。
   */
  output?: boolean;
  /** 卡片内的额外区域（M3 的 diff 预览入口会挂在这里）。 */
  extra?: (node: ToolNode, t: TFn) => ReactNode;
}

/** 取字符串参数；用于各工具的摘要。 */
function arg(node: ToolNode, ...keys: string[]): string {
  for (const key of keys) {
    const value = node.args[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value.join(" ");
  }
  return "";
}

const registry = new Map<string, ToolRenderer>();

/** 注册一个渲染器；同名后者覆盖，便于将来用户自定义。 */
export function registerToolRenderer(names: readonly string[], renderer: ToolRenderer): void {
  for (const name of names) registry.set(name, renderer);
}

/** 查表；未注册返回 undefined，由 ToolCard 用兜底摘要。 */
export function getToolRenderer(name: string): ToolRenderer | undefined {
  const direct = registry.get(name);
  if (direct) return direct;
  // MCP 工具的命名是 `mcp__<server>__<tool>`，统一走一个渲染器。
  if (name.startsWith("mcp__")) return registry.get("mcp__*");
  return undefined;
}

registerToolRenderer(["read"], {
  summary: (node) => arg(node, "path", "file_path", "file"),
  // 读文件的结果是给模型的上下文，用户要看内容会直接开文件或看 diff。
  output: false,
});

registerToolRenderer(["write", "edit"], {
  summary: (node) => arg(node, "path", "file_path", "file"),
  // 改动的细节属于 diff 面板，卡片里再铺一遍只会在 400px 宽度里堆两屏文本。
  output: false,
});

registerToolRenderer(["bash"], {
  summary: (node) => arg(node, "command"),
});

registerToolRenderer(["grep"], {
  summary: (node) => [arg(node, "pattern", "query"), arg(node, "path")].filter(Boolean).join(" · "),
});

registerToolRenderer(["find", "glob"], {
  summary: (node) => [arg(node, "pattern"), arg(node, "path")].filter(Boolean).join(" · "),
});

registerToolRenderer(["ls"], {
  summary: (node) => arg(node, "path") || ".",
});

registerToolRenderer(["mcp__*"], {
  summary: (node) => node.toolName,
});
