import { describe, expect, it } from "vitest";
import { computeDiff, diffFileFromProposal, splitLines } from "../src/extension/core/diff";

describe("splitLines", () => {
  it("空文本零行，末尾换行不产生多余空行", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a\n")).toEqual(["a"]);
    expect(splitLines("a\nb")).toEqual(["a", "b"]);
    expect(splitLines("a\n\n")).toEqual(["a", ""]);
  });
});

describe("computeDiff", () => {
  it("相同内容没有 hunk", () => {
    expect(computeDiff("a\nb\n", "a\nb\n").hunks).toEqual([]);
  });

  it("替换一行产生 del + add，并保留上下文", () => {
    const { hunks } = computeDiff("a\nb\nc\n", "a\nB\nc\n", 1);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.lines.map((line) => `${line.kind}:${line.text}`)).toEqual([
      "context:a",
      "del:b",
      "add:B",
      "context:c",
    ]);
    expect(hunks[0]).toMatchObject({ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3 });
  });

  it("插入与删除", () => {
    const inserted = computeDiff("a\nb\n", "a\nx\nb\n");
    expect(inserted.hunks[0]?.lines.some((line) => line.kind === "add" && line.text === "x")).toBe(true);

    const deleted = computeDiff("a\nx\nb\n", "a\nb\n");
    expect(deleted.hunks[0]?.lines.some((line) => line.kind === "del" && line.text === "x")).toBe(true);
  });

  it("相隔很远的变更拆成多个 hunk", () => {
    const before = Array.from({ length: 30 }, (_, index) => `line${index}`).join("\n");
    const after = before.split("\n").map((line, index) => (index === 1 || index === 25 ? `${line}-changed` : line));
    const { hunks } = computeDiff(before, after.join("\n"), 2);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]?.lines.some((line) => line.text.startsWith("line1"))).toBe(true);
    expect(hunks[1]?.lines.some((line) => line.text.startsWith("line25"))).toBe(true);
  });

  it("大文件返回 tooLarge 而不是做 DP", () => {
    const before = Array.from({ length: 5000 }, () => "x").join("\n");
    expect(computeDiff(before, `${before}\ny`)).toEqual({ hunks: [], tooLarge: true });
  });
});

describe("提案文件 → diff（新建文件不能退化成「已截断」）", () => {
  it("新建文件按 before='' 计算，能看到新增行", () => {
    const file = diffFileFromProposal({
      path: "src/new.ts",
      existed: false,
      before: null,
      after: "export const a = 1;\nexport const b = 2;\n",
    });
    expect(file.truncated).toBeUndefined();
    const added = file.hunks.flatMap((hunk) => hunk.lines).filter((line) => line.kind === "add");
    expect(added.map((line) => line.text.trim())).toEqual(["export const a = 1;", "export const b = 2;"]);
  });

  it("after 读不到时退化为截断；before 缺失但 after 已知时仍展示将写入内容（T139）", () => {
    expect(
      diffFileFromProposal({ path: "a.ts", existed: true, before: "x", after: null }),
    ).toMatchObject({ truncated: true });
    const truncatedBefore = diffFileFromProposal({
      path: "a.ts",
      existed: true,
      before: null,
      after: "new1\nnew2\n",
      truncated: true,
    });
    expect(truncatedBefore.truncated).toBeUndefined();
    expect(truncatedBefore.beforeTruncated).toBe(true);
    expect(
      truncatedBefore.hunks.flatMap((hunk) => hunk.lines).filter((line) => line.kind === "add"),
    ).toHaveLength(2);
  });

  it("修改文件照常给出增删行", () => {
    const file = diffFileFromProposal({
      path: "src/a.ts",
      existed: true,
      before: "old\n",
      after: "new\n",
    });
    const kinds = file.hunks.flatMap((hunk) => hunk.lines.map((line) => line.kind));
    expect(kinds).toContain("del");
    expect(kinds).toContain("add");
  });
});
