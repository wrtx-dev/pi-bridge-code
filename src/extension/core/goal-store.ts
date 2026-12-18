/**
 * `/pi-goal` 持久化键的清理工具（T243）。
 *
 * 目标按会话文件存在 `workspaceState`（`piBridge.goal:<sessionFile>`）。Pi Bridge 没有
 * 删除会话的入口，所以只在发现会话文件已不存在时顺手清理残留键。
 */
export const GOAL_KEY_PREFIX = "piBridge.goal:";

/** 最小 Memento 接口（VS Code workspaceState / 测试桩）。 */
export interface GoalKeyStore {
  keys?(): readonly string[];
  update(key: string, value: unknown): unknown;
}

/** 某个会话文件对应的 workspaceState 键名。 */
export function goalKey(file: string): string {
  return `${GOAL_KEY_PREFIX}${file}`;
}

/**
 * 清理会话文件已不存在的 goal 键；返回被清理的键列表。
 *
 * @param store workspaceState（无 keys() 时不做任何事）
 * @param exists 判断会话文件是否仍存在
 */
export function pruneMissingGoalKeys(
  store: GoalKeyStore | undefined,
  exists: (file: string) => boolean,
): string[] {
  if (!store || typeof store.keys !== "function") return [];
  const removed: string[] = [];
  for (const key of store.keys()) {
    if (!key.startsWith(GOAL_KEY_PREFIX)) continue;
    const file = key.slice(GOAL_KEY_PREFIX.length);
    if (!file || exists(file)) continue;
    try {
      const pending = store.update(key, undefined);
      // Memento.update 返回 Thenable：写盘失败时吞掉拒绝，不中断其余键清理（T243 复审）。
      void Promise.resolve(pending).then(undefined, () => undefined);
      removed.push(key);
    } catch {
      // 同步抛错也不影响其余键清理。
    }
  }
  return removed;
}
