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

  it("容忍非法结构", () => {
    expect(flattenForkTree(null, null).rows).toEqual([]);
    expect(flattenForkTree([{ entry: {}, children: [null, 1] }], null).rows).toEqual([]);
  });
});
