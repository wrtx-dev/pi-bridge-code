/**
 * 目标持久化键清理（T243）：会话文件已不存在时删除残留的 `piBridge.goal:<file>`。
 */
import { describe, expect, it } from "vitest";
import { GOAL_KEY_PREFIX, goalKey, pruneMissingGoalKeys } from "../src/extension/core/goal-store";

describe("pruneMissingGoalKeys（T243）", () => {
  it("只清理会话文件已不存在的 goal 键，其它键不动", () => {
    const map = new Map<string, unknown>([
      [goalKey("/sessions/alive.jsonl"), { id: "g1" }],
      [goalKey("/sessions/gone.jsonl"), { id: "g2" }],
      ["piBridge.other", 1],
    ]);
    const store = {
      keys: () => [...map.keys()],
      update: (key: string, value: unknown) => {
        if (value === undefined) map.delete(key);
        else map.set(key, value);
      },
    };
    const removed = pruneMissingGoalKeys(store, (file) => file === "/sessions/alive.jsonl");
    expect(removed).toEqual([`${GOAL_KEY_PREFIX}/sessions/gone.jsonl`]);
    expect(map.has(goalKey("/sessions/alive.jsonl"))).toBe(true);
    expect(map.has(goalKey("/sessions/gone.jsonl"))).toBe(false);
    expect(map.get("piBridge.other")).toBe(1);
  });

  it("单个 update 抛错或异步拒绝不中断其余键清理（T243 复审）", async () => {
    const removedCalls: string[] = [];
    const store = {
      keys: () => [goalKey("/gone/throwing.jsonl"), goalKey("/gone/rejecting.jsonl"), goalKey("/gone/ok.jsonl")],
      update: (key: string) => {
        removedCalls.push(key);
        if (key.includes("throwing")) throw new Error("sync boom");
        if (key.includes("rejecting")) return Promise.reject(new Error("async boom"));
        return undefined;
      },
    };
    const removed = pruneMissingGoalKeys(store, () => false);
    await Promise.resolve();
    expect(removed).toEqual([goalKey("/gone/rejecting.jsonl"), goalKey("/gone/ok.jsonl")]);
    expect(removedCalls).toHaveLength(3);
  });

  it("没有 keys() 的存储/undefined 时安全空转", () => {
    expect(pruneMissingGoalKeys(undefined, () => false)).toEqual([]);
    expect(pruneMissingGoalKeys({ update: () => undefined }, () => false)).toEqual([]);
  });
});
