/**
 * 投影器：消息树 → webview 增量补丁。
 *
 * 归约器保持未变节点的引用，所以只需扫描引用变化的下标并逐个发送 upsert，
 * 避免每次 delta 都重发整份 transcript（performance.md §5 反模式 4）。
 */
import type { MessageNode, TranscriptOp } from "../../shared/protocol";

/** 计算 prev → next 的最小补丁；长度变短时退化为整份 reset。 */
export function diffMessages(prev: readonly MessageNode[], next: readonly MessageNode[]): TranscriptOp[] {
  if (next.length < prev.length) return [{ kind: "reset", nodes: [...next] }];

  const ops: TranscriptOp[] = [];
  for (let index = 0; index < next.length; index += 1) {
    const node = next[index];
    if (!node) continue;
    if (prev[index] !== node) ops.push({ kind: "upsert", index, node });
  }
  return ops;
}
