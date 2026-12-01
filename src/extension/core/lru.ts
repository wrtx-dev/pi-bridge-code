/**
 * 后台会话的 LRU 选择：纯函数，便于单测（宿主只负责真正关闭进程）。
 *
 * 规则：活跃会话永不回收；其余按 lastUsed 升序，超出 `maxIdle` 的最旧者被选中。
 */
export interface LruCandidate {
  key: string;
  lastUsed: number;
}

/**
 * @param entries 全部会话（含活跃）
 * @param activeKey 活跃会话 key（可为 null）
 * @param maxIdle 允许保留的后台进程数
 * @returns 需要回收的 key（从最旧开始）
 */
export function selectLruVictims(
  entries: readonly LruCandidate[],
  activeKey: string | null,
  maxIdle: number,
): string[] {
  const limit = Math.max(0, Math.floor(maxIdle));
  const background = entries
    .filter((entry) => entry.key !== activeKey)
    .slice()
    .sort((a, b) => a.lastUsed - b.lastUsed);

  const victims: string[] = [];
  while (background.length > limit) {
    const victim = background.shift();
    if (!victim) break;
    victims.push(victim.key);
  }
  return victims;
}
