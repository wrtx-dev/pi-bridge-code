import { describe, expect, it } from "vitest";
import { selectLruVictims } from "../src/extension/core/lru";

const entries = [
  { key: "a", lastUsed: 1 },
  { key: "b", lastUsed: 2 },
  { key: "c", lastUsed: 3 },
  { key: "d", lastUsed: 4 },
];

describe("selectLruVictims", () => {
  it("超出上限时从最旧的后台会话开始回收，活跃会话永不回收", () => {
    expect(selectLruVictims(entries, "d", 2)).toEqual(["a"]);
    expect(selectLruVictims(entries, "a", 2)).toEqual(["b"]);
  });

  it("上限为 0 时回收全部后台会话", () => {
    expect(selectLruVictims(entries, "b", 0)).toEqual(["a", "c", "d"]);
  });

  it("没有超出上限时不回收", () => {
    expect(selectLruVictims(entries, "a", 10)).toEqual([]);
  });

  it("没有活跃会话时按 lastUsed 全量排序", () => {
    expect(selectLruVictims(entries, null, 1)).toEqual(["a", "b", "c"]);
  });
});
