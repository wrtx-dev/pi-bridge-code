/**
 * 工作区文件索引：`@` 补全的数据源。
 *
 * 走 VS Code 默认排除（`files.exclude` + `search.exclude`）；上限 5000 项
 * （docs/architecture.md §6.2）。不能自己传 exclude，否则会覆盖用户设置（R2-9）。
 * 只返回相对路径，内容交给 pi 展开（决策 D5）。
 */
import * as vscode from "vscode";
import type { CompletionItem } from "../../shared/protocol";
import { filterFileCandidates } from "../core/completions";

const MAX_FILES = 5000;

export class WorkspaceFileIndex {
  private cache: string[] | null = null;

  /** 文件增删后失效；watcher 由宿主注册。 */
  invalidate(): void {
    this.cache = null;
  }

  /** 按查询词返回相对路径候选。 */
  async search(query: string, limit = 20, locale: "zh-CN" | "en" = "en"): Promise<CompletionItem[]> {
    return filterFileCandidates(await this.load(), query, limit, locale);
  }

  /** 懒加载一次，之后命中缓存；不做定时刷新。 */
  private async load(): Promise<string[]> {
    if (this.cache) return this.cache;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!root) {
      this.cache = [];
      return this.cache;
    }
    const found = await vscode.workspace.findFiles("**/*", undefined, MAX_FILES);
    this.cache = found.map((uri) => vscode.workspace.asRelativePath(uri, false)).sort();
    return this.cache;
  }
}
