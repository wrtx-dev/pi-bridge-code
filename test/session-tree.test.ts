import { describe, expect, it } from "vitest";
import { flattenForkTree } from "../src/extension/core/session-tree";

/** 造一个最小 get_tree 结构。 */
function node(id: string, role: string | null, text: string, children: unknown[] = []): unknown {
  return {
    entry:
      role === null
        ? { id, type: "model_change" }
        : { id, type: "message", message: { role, content: [{ type: "text", text }] } },
    children,
  };
}

describe("flattenForkTree", () => {
  it("环形 children 不会栈溢出", () => {
    interface CyclicNode {
      entry: { id: string; message: { role: string; content: string } };
      children: CyclicNode[];
    }
    const root: CyclicNode = {
      entry: { id: "a", message: { role: "user", content: "循环" } },
      children: [],
    };
    root.children = [root];
    expect(() => flattenForkTree([root], null)).not.toThrow();
    expect(flattenForkTree([root], null).rows).toHaveLength(1);
  });

  it("只把 user 消息作为 fork 锚点，保留分支缩进并标记当前分支", () => {
    const tree = [
      node("u1", "user", "first", [
        node("a1", "assistant", "answer", [
          node("u2", "user", "second", [node("a2", "assistant", "answer2")]),
        ]),
        node("u3", "user", "abandoned branch"),
      ]),
    ];

    const result = flattenForkTree(tree, "a2");
    expect(result.rows.map((row) => row.entryId)).toEqual(["u1", "u2", "u3"]);
    expect(result.rows.map((row) => row.depth)).toEqual([0, 1, 1]);
    expect(result.rows.find((row) => row.entryId === "u2")?.onActivePath).toBe(true);
    expect(result.rows.find((row) => row.entryId === "u3")?.onActivePath).toBe(false);
  });

  it("超出行数上限时标记 truncated", () => {
    const tree = [node("u1", "user", "a", [node("u2", "user", "b", [node("u3", "user", "c")])])];
    const result = flattenForkTree(tree, null, 2);
    expect(result.rows).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("恰好达到行数上限且尾部只有 assistant 子节点时不误标 truncated（T240）", () => {
    const tree = [
      node("u1", "user", "a", [node("a1", "assistant", "答")]),
      node("u2", "user", "b", [node("a2", "assistant", "答")]),
    ];
    const result = flattenForkTree(tree, null, 2);
    expect(result.rows).toHaveLength(2);
    expect(result.truncated).toBe(false);
  });

  it("容忍非法结构", () => {
    expect(flattenForkTree(null, null).rows).toEqual([]);
    expect(flattenForkTree([{ entry: {}, children: [null, 1] }], null).rows).toEqual([]);
  });

  it("异常深层树不爆栈，合法长线性会话不被截断（T240）", () => {
    let deep: unknown = node("a-leaf", "assistant", "leaf");
    for (let index = 0; index < 5000; index += 1) {
      deep = node(`a-${index}`, "assistant", "x", [deep]);
    }
    expect(() => flattenForkTree([deep], "a-leaf")).not.toThrow();
    // 合法线性会话：150 轮 user/assistant 嵌套链全部保留，leaf 路径标记正确。
    let linear: unknown = node("u-150", "user", "第 150 轮");
    for (let index = 150; index >= 1; index -= 1) {
      linear = node(`u-${index}`, "user", `第 ${index} 轮`, [
        node(`a-${index}`, "assistant", "答", index === 150 ? [] : [linear]),
      ]);
    }
    const result = flattenForkTree([linear], "u-150");
    expect(result.truncated).toBe(false);
    expect(result.rows).toHaveLength(150);
    expect(result.rows.at(-1)?.entryId).toBe("u-150");
    expect(result.rows.every((row) => row.onActivePath)).toBe(true);
  });
});
