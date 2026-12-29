/**
 * 系统提示可见性：按相对 `ttlMs` 过期并在到期时触发重渲染（D33）。
 *
 * 过期点按 webview 本地时钟计算，避免远程工作区宿主/webview 时钟偏移导致提示立刻消失或迟迟不消失。
 * 展示层只负责隐藏；宿主 `SessionViewModel.getState()` 会在后续快照里按自己的时钟剪掉过期项。
 */
import { useEffect, useMemo, useState } from "react";
import type { Notice } from "../shared/protocol";

/** 提示在 webview 内的唯一定位键：跨会话 id 可能重复，必须拼上 ts（T257）。 */
export function noticeKey(notice: Notice): string {
  return `${notice.id}:${notice.ts}`;
}

/** 本地首次见到某条提示时记录的过期点（`noticeKey` → epoch ms）。 */
const localDeadlines = new Map<string, number>();

/** 取提示的本地过期点；没有 ttlMs 返回 undefined（常驻）。 */
function deadlineOf(notice: Notice, now: number): number | undefined {
  if (notice.ttlMs === undefined) return undefined;
  const key = noticeKey(notice);
  let deadline = localDeadlines.get(key);
  if (deadline === undefined) {
    deadline = now + Math.max(0, notice.ttlMs);
    localDeadlines.set(key, deadline);
    // 防止长期运行累积已不存在的 id。
    if (localDeadlines.size > 200) {
      for (const [id, expiry] of localDeadlines) {
        if (expiry <= now) localDeadlines.delete(id);
      }
    }
  }
  return deadline;
}

/**
 * 返回当前仍可见的系统提示；最近一条到期时安排定时器触发重渲染。
 *
 * `ttlMs` 缺省的提示不过期（错误等必要提示）。
 */
export function useVisibleNotices(notices: readonly Notice[]): Notice[] {
  const [now, setNow] = useState(() => Date.now());
  const { visible, nextExpiry } = useMemo(() => {
    // 只保留当前仍出现在状态里的提示的 deadline，防止 Map 随长会话无限增长。
    // 注意：只有宿主也移除该提示后才裁剪，避免宿主时钟落后时把它当成“首次见到”重新计时。
    const activeKeys = new Set(notices.map(noticeKey));
    for (const key of localDeadlines.keys()) {
      if (!activeKeys.has(key)) localDeadlines.delete(key);
    }
    // `now` 是到期定时器推进的版本；实际比较取两者较大值，避免新提示到达时用陈旧时钟。
    const current = Math.max(now, Date.now());
    const list: Notice[] = [];
    let next: number | null = null;
    for (const notice of notices) {
      const deadline = deadlineOf(notice, current);
      if (deadline !== undefined && deadline <= current) continue;
      list.push(notice);
      if (deadline !== undefined && (next === null || deadline < next)) next = deadline;
    }
    return { visible: list, nextExpiry: next };
  }, [notices, now]);

  useEffect(() => {
    if (nextExpiry === null) return;
    // 定时器可能提前触发：now 必然推进，依赖 now 重新安排剩余时间，避免提示永久滞留。
    const delay = Math.min(Math.max(0, nextExpiry - Date.now()), 2_147_483_647);
    const timer = setTimeout(
      () => setNow((previous) => Math.max(previous + 1, Date.now())),
      delay,
    );
    return () => clearTimeout(timer);
  }, [nextExpiry, now]);

  return visible;
}
