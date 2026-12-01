/**
 * 补全候选的纯函数实现（文件 / 命令）。
 *
 * 文件索引在调用方（宿主）构建，这里只做排序与截断，便于单测。
 * 规则：`@` 只插入路径，不内联文件内容（决策 D5）。
 */
import { t } from "../../shared/i18n";
import type { CompletionItem, SlashCommandInfo } from "../../shared/protocol";

/** 大小写无关的包含匹配，返回分数（越小越靠前）；不匹配返回 null。 */
function score(path: string, query: string): number | null {
  if (query.length === 0) return 5;
  const haystack = path.toLowerCase();
  const needle = query.toLowerCase();
  if (haystack === needle) return 0;
  const base = haystack.split("/").pop() ?? haystack;
  if (base.startsWith(needle)) return 1;
  if (base.includes(needle)) return 2;
  if (haystack.startsWith(needle)) return 3;
  if (haystack.includes(needle)) return 4;
  return null;
}

/**
 * 过滤并排序文件候选；`insertText` 是相对路径，不加 `@`（由输入框决定）。
 *
 * `@` 触发词不允许空白，含空格的路径插入后无法继续补全；这里把它们排到末尾，
 * 并在 detail 里说明需要手动处理（R2-7）。
 */
export function filterFileCandidates(
  paths: readonly string[],
  query: string,
  limit = 20,
  locale: "zh-CN" | "en" = "en",
): CompletionItem[] {
  const scored: Array<{ path: string; rank: number; hasSpace: boolean }> = [];
  for (const path of paths) {
    const rank = score(path, query);
    if (rank === null) continue;
    scored.push({ path, rank, hasSpace: /\s/.test(path) });
  }
  scored.sort(
    (a, b) =>
      Number(a.hasSpace) - Number(b.hasSpace) ||
      a.rank - b.rank ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path),
  );
  return scored.slice(0, limit).map(({ path, hasSpace }) => ({
    label: path,
    detail: hasSpace
      ? t(locale, "completion.spacePath")
      : path.includes("/")
        ? path.slice(0, path.lastIndexOf("/"))
        : "",
    insertText: path,
  }));
}

/** 过滤命令候选；`insertText` 带 `/` 与前缀空格，选中后可直接继续输入参数。 */
export function filterCommandCandidates(
  commands: readonly SlashCommandInfo[],
  query: string,
  limit = 20,
): CompletionItem[] {
  const needle = query.toLowerCase();
  return commands
    .filter((command) => command.name.toLowerCase().includes(needle))
    .slice(0, limit)
    .map((command) => ({
      label: `/${command.name}`,
      detail: command.description,
      insertText: `/${command.name} `,
    }));
}
