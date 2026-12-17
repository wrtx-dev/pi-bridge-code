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
  /** 失效代际（T175）：在途扫描结束后若代际已变，不能把旧结果写回缓存。 */
  private generation = 0;
  private inFlight: { generation: number; promise: Promise<string[]> } | null = null;

  /** 文件增删后失效；watcher 由宿主注册。 */
  invalidate(): void {
    this.cache = null;
    this.generation += 1;
  }

  /** 按查询词返回相对路径候选。 */
  async search(query: string, limit = 20, locale: "zh-CN" | "en" = "en"): Promise<CompletionItem[]> {
    return filterFileCandidates(await this.load(), query, limit, locale);
  }

  /** 懒加载一次并缓存；并发调用共享同一个在途扫描（T175）。 */
  private async load(): Promise<string[]> {
    if (this.cache) return this.cache;
    if (this.inFlight) return this.inFlight.promise;
    const generation = this.generation;
    const promise = (async (): Promise<string[]> => {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri;
      if (!root) return [];
      try {
        const found = await vscode.workspace.findFiles("**/*", undefined, MAX_FILES);
        const list = found.map((uri) => vscode.workspace.asRelativePath(uri, false)).sort();
        // 代际已变（扫描期间文件变更/失效）：只返回本次结果，不写回缓存。
        if (generation === this.generation) this.cache = list;
        return list;
      } catch {
        // 扫描失败返回空候选，不把失败结果长期缓存。
        return [];
      }
    })();
    this.inFlight = { generation, promise };
    try {
      return await promise;
    } finally {
      if (this.inFlight?.promise === promise) this.inFlight = null;
    }
  }
}
