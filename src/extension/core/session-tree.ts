/**
 * 把 `get_tree` 的原始树摊平成可渲染的行（历史面板用）。
 *
 * 只把 user 消息当作可 fork 的锚点；assistant / tool 节点不单独成行，
 * 但它们的孩子仍然按原层级缩进（保持分支结构可读）。
 */
export interface ForkTreeRow {
  entryId: string;
  depth: number;
  label: string;
  /** 是否是当前叶子所在分支上的节点。 */
  onActivePath: boolean;
}

export interface ForkTreeResult {
  rows: ForkTreeRow[];
  leafId: string | null;
  truncated: boolean;
}

interface RawNode {
  entry?: { id?: unknown; message?: unknown };
  children?: unknown;
}

/** 从 pi 的 message.entry 里取用户文本（字符串或 content blocks）。 */
function entryText(message: unknown): string {
  if (typeof message !== "object" || message === null) return "";
  const obj = message as Record<string, unknown>;
  const content = obj.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (typeof block !== "object" || block === null) return "";
      const item = block as Record<string, unknown>;
      return item.type === "text" && typeof item.text === "string" ? item.text : "";
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * 摊平 fork 树；`leafId` 用于标记当前分支。
 *
 * @param tree `get_tree.data.tree`
 * @param leafId `get_tree.data.leafId`
 * @param maxRows 行数上限（防止超大历史生成过长 HTML）
 */
export function flattenForkTree(tree: unknown, leafId: string | null, maxRows = 200): ForkTreeResult {
  const rows: ForkTreeRow[] = [];
  let truncated = false;

  // 找到 leaf 的路径（不依赖 parentId，测试/旧数据里可能缺失）。
  const active = new Set<string>();
  // 树来自外部输入，children 可能是环；按对象身份去重，避免无限递归（R2-10）。
  const seenActive = new Set<object>();
  const markActivePath = (nodes: unknown, path: string[]): boolean => {
    if (!Array.isArray(nodes)) return false;
    for (const node of nodes) {
      if (typeof node !== "object" || node === null) continue;
      if (seenActive.has(node)) continue;
      seenActive.add(node);
      const raw = node as RawNode;
      const id = typeof raw.entry?.id === "string" ? raw.entry.id : "";
      const nextPath = id ? [...path, id] : path;
      if (id && id === leafId) {
        for (const item of nextPath) active.add(item);
        return true;
      }
      if (markActivePath(raw.children, nextPath)) return true;
    }
    return false;
  };
  if (leafId) markActivePath(tree, []);

  const seen = new Set<object>();
  const walk = (nodes: unknown, depth: number): void => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (rows.length >= maxRows) {
        truncated = true;
        return;
      }
      if (typeof node !== "object" || node === null) continue;
      if (seen.has(node)) continue;
      seen.add(node);
      const raw = node as RawNode;
      const entry = raw.entry ?? {};
      const id = typeof entry.id === "string" ? entry.id : "";
      const message = entry.message;
      const role =
        typeof message === "object" && message !== null
          ? (message as Record<string, unknown>).role
          : undefined;

      let nextDepth = depth;
      if (id && role === "user") {
        const text = entryText(message).replace(/\s+/g, " ").trim();
        rows.push({
          entryId: id,
          depth,
          label: text.slice(0, 140) || "(empty)",
          onActivePath: active.has(id),
        });
        nextDepth = depth + 1;
      }
      walk(raw.children, nextDepth);
    }
  };

  walk(tree, 0);
  return { rows, leafId, truncated };
}
