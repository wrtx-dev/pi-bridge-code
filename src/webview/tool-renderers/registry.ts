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

/** 缩略预览的一行：`ctx` 普通、`add` 新增、`del` 删除（T28）。 */
export interface PreviewLine {
  kind: "ctx" | "add" | "del";
  text: string;
}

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
  /**
   * 卡片里的缩略内容（T28）：`read` 显示文件前几行，`edit`/`write` 显示改动片段。
   * 返回空数组表示不显示；真正的完整内容仍然去 diff 面板 / 文件里看。
   */
  preview?: (node: ToolNode) => PreviewLine[];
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


/** 取字符串参数（不带数组拼接，预览用）。 */
function text(node: ToolNode, ...keys: string[]): string {
  for (const key of keys) {
    const value = node.args[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return "";
}

/** 把一个多行文本压成前 `limit` 行非空预览。 */
function head(textValue: string, limit: number): string[] {
  return textValue
    .split("\n")
    .map((line) => line.trimEnd())
    .slice(0, limit);
}

/** `edit` 的改动片段：老内容标记删除、新内容标记新增，最多各两行。 */
function editPreview(node: ToolNode): PreviewLine[] {
  const edits = Array.isArray(node.args.edits) ? (node.args.edits as Array<Record<string, unknown>>) : [];
  const pairs = edits.length > 0
    ? edits.map((edit) => ({
        oldText: typeof edit.oldText === "string" ? edit.oldText : "",
        newText: typeof edit.newText === "string" ? edit.newText : "",
      }))
    : [{ oldText: text(node, "oldText", "old_string"), newText: text(node, "newText", "new_string") }];

  const first = pairs.flatMap((pair) => [
    ...head(pair.oldText, 2).filter(Boolean).map((line): PreviewLine => ({ kind: "del", text: line })),
    ...head(pair.newText, 2).filter(Boolean).map((line): PreviewLine => ({ kind: "add", text: line })),
  ]);
  return first.slice(0, 4);
}

/** `write` 的缩略：前 3 行都算新增。 */
function writePreview(node: ToolNode): PreviewLine[] {
  return head(text(node, "content", "text", "contents"), 3)
    .filter((line) => line.length > 0)
    .map((line): PreviewLine => ({ kind: "add", text: line }));
}

/** `read` 的缩略：工具输出（文件内容）的前 3 行，作为上下文展示。 */
function readPreview(node: ToolNode): PreviewLine[] {
  // 图片走缩略图，不铺文本。
  if (node.toolName === "read" && isImagePath(String(node.args.path ?? node.args.file_path ?? node.args.file ?? ""))) {
    return [];
  }
  return head(node.output ?? "", 3)
    .filter((line) => line.length > 0)
    .map((line): PreviewLine => ({ kind: "ctx", text: line }));
}

/** 粗略判断路径是不是图片（与宿主侧的扩展名表一致）。 */
export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(path.trim());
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
  // 不铺全文，但给 3 行缩略：确认"读的是不是这个文件"通常够用（T28）。
  output: false,
  preview: readPreview,
});

registerToolRenderer(["write", "edit"], {
  summary: (node) => arg(node, "path", "file_path", "file"),
  // 完整改动属于 diff 面板；卡片只留几行缩略，让人一眼知道"改了哪几行"（T28）。
  output: false,
  preview: (node) => (node.toolName === "write" ? writePreview(node) : editPreview(node)),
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
