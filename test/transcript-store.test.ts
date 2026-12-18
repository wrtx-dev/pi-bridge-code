/**
 * webview 补丁应用：跳号/越界必须返回 false（交给 App 请求 resync），不能静默丢消息。
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { MessageNode, TranscriptOp } from "../src/shared/protocol";
import { useAppStore } from "../src/webview/state/store";

const user = (id: string): MessageNode => ({ kind: "user", id, text: id, ts: 1 });
const upsert = (index: number, node: MessageNode): TranscriptOp => ({ kind: "upsert", index, node });

describe("applyOps rev", () => {
  beforeEach(() => {
    useAppStore.setState({ messages: [], transcriptRev: 0, revision: 0 });
  });

  it("连续 rev 正常应用", () => {
    expect(useAppStore.getState().applyOps([upsert(0, user("a"))], 1)).toBe(true);
    expect(useAppStore.getState().messages).toHaveLength(1);
    expect(useAppStore.getState().applyOps([upsert(1, user("b"))], 2)).toBe(true);
    expect(useAppStore.getState().messages).toHaveLength(2);
  });

  it("跳号拒绝应用，消息保持原样", () => {
    expect(useAppStore.getState().applyOps([upsert(0, user("a"))], 3)).toBe(false);
    expect(useAppStore.getState().messages).toHaveLength(0);
  });

  it("越界 index 拒绝应用", () => {
    expect(useAppStore.getState().applyOps([upsert(0, user("a"))], 1)).toBe(true);
    expect(useAppStore.getState().applyOps([upsert(5, user("x"))], 2)).toBe(false);
    expect(useAppStore.getState().messages).toHaveLength(1);
  });

  it("reset 是权威快照，但迟到旧快照不能覆盖新消息树（T158）", () => {
    expect(useAppStore.getState().applyOps([{ kind: "reset", nodes: [user("r")] }], 9)).toBe(true);
    expect(useAppStore.getState().messages[0]?.id).toBe("r");
    expect(useAppStore.getState().transcriptRev).toBe(9);

    // 迟到的旧快照（rev 8）：丢弃，不覆盖、不回退 rev
    expect(useAppStore.getState().applyOps([{ kind: "reset", nodes: [user("old")] }], 8)).toBe(true);
    expect(useAppStore.getState().messages[0]?.id).toBe("r");
    expect(useAppStore.getState().transcriptRev).toBe(9);
    // 后续正常增量仍可继续
    expect(useAppStore.getState().applyOps([upsert(1, user("next"))], 10)).toBe(true);
    expect(useAppStore.getState().messages).toHaveLength(2);
  });

  it("空补丁也遵守 rev 顺序：跳号要 resync，旧 rev 不倒退（T158）", () => {
    expect(useAppStore.getState().applyOps([upsert(0, user("a"))], 1)).toBe(true);
    expect(useAppStore.getState().applyOps([], 5)).toBe(false);
    expect(useAppStore.getState().transcriptRev).toBe(1);
    expect(useAppStore.getState().applyOps([], 2)).toBe(true);
    expect(useAppStore.getState().transcriptRev).toBe(2);
    expect(useAppStore.getState().applyOps([], 1)).toBe(true);
    expect(useAppStore.getState().transcriptRev).toBe(2);
  });

  it("负下标与非整数下标也拒绝应用（T218）", () => {
    expect(useAppStore.getState().applyOps([{ kind: "upsert", index: -1, node: user("x") }], 1)).toBe(false);
    expect(useAppStore.getState().applyOps([{ kind: "upsert", index: 1.5, node: user("x") }], 1)).toBe(false);
    expect(useAppStore.getState().applyOps([{ kind: "upsert", index: Number.NaN, node: user("x") }], 1)).toBe(false);
    expect(useAppStore.getState().messages).toHaveLength(0);
  });

  it("非空迟到包与同 rev 重复包直接丢弃，不触发 resync（T218）", () => {
    expect(useAppStore.getState().applyOps([upsert(0, user("a"))], 1)).toBe(true);
    expect(useAppStore.getState().applyOps([upsert(1, user("b"))], 2)).toBe(true);
    // 迟到的 rev 1 增量：丢弃且不改消息树/rev
    expect(useAppStore.getState().applyOps([upsert(1, user("stale"))], 1)).toBe(true);
    expect(useAppStore.getState().messages.map((m) => m.id)).toEqual(["a", "b"]);
    expect(useAppStore.getState().transcriptRev).toBe(2);
    // 同 rev 重复包（含 reset）也直接忽略
    expect(useAppStore.getState().applyOps([{ kind: "reset", nodes: [user("dup")] }], 2)).toBe(true);
    expect(useAppStore.getState().messages.map((m) => m.id)).toEqual(["a", "b"]);
    expect(useAppStore.getState().transcriptRev).toBe(2);
  });
});
