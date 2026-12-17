import { describe, expect, it } from "vitest";
import { parseMarkdownBlocks, tokenizeInline } from "../src/webview/messages/markdown-parser";

describe("parseMarkdownBlocks", () => {
  it("标题 / 段落 / 列表 / 引用 / 分隔线", () => {
    const blocks = parseMarkdownBlocks("# 标题\n\n正文第一行\n正文第二行\n\n- 一\n- 二\n\n1. 甲\n2. 乙\n\n> 引用\n\n---");
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "paragraph",
      "list",
      "list",
      "quote",
      "hr",
    ]);
    expect(blocks[0]).toEqual({ kind: "heading", level: 1, text: "标题" });
    expect(blocks[1]).toEqual({ kind: "paragraph", text: "正文第一行\n正文第二行" });
    expect(blocks[2]).toEqual({ kind: "list", ordered: false, items: ["一", "二"] });
    expect(blocks[3]).toEqual({ kind: "list", ordered: true, items: ["甲", "乙"] });
  });

  it("围栏代码块保留语言与内容；未闭合也能渲染", () => {
    const blocks = parseMarkdownBlocks("说明：\n```ts\nconst a = 1;\n```");
    expect(blocks[1]).toEqual({ kind: "code", lang: "ts", code: "const a = 1;" });

    const streaming = parseMarkdownBlocks("```text\nline1\nline2");
    expect(streaming).toEqual([{ kind: "code", lang: "text", code: "line1\nline2" }]);
  });

  it("空输入与纯空白返回空块", () => {
    expect(parseMarkdownBlocks("")).toEqual([]);
    expect(parseMarkdownBlocks("\n\n")).toEqual([]);
  });
});

describe("GFM 表格", () => {
  it("表头 + 分隔行 + 数据行", () => {
    const blocks = parseMarkdownBlocks("| 名称 | 值 |\n| --- | --- |\n| a | 1 |\n| b | 2 |");
    expect(blocks).toEqual([
      {
        kind: "table",
        align: ["left", "left"],
        header: ["名称", "值"],
        rows: [
          ["a", "1"],
          ["b", "2"],
        ],
      },
    ]);
  });

  it("对齐标记与无首尾竖线", () => {
    const blocks = parseMarkdownBlocks("a | b | c\n:-- | :-: | --:\n1 | 2 | 3");
    expect(blocks[0]).toMatchObject({
      kind: "table",
      align: ["left", "center", "right"],
      header: ["a", "b", "c"],
    });
  });

  it("列数不齐时按表头补空，不渲染歪表", () => {
    const blocks = parseMarkdownBlocks("| a | b |\n| --- | --- |\n| 1 |");
    expect(blocks[0]).toMatchObject({ kind: "table", rows: [["1", ""]] });
  });

  it("没有分隔行的竖线文本仍是段落", () => {
    const blocks = parseMarkdownBlocks("a | b\njust text");
    expect(blocks[0]?.kind).toBe("paragraph");
  });

  it("转义竖线留在单元格里；字面反斜杠后的竖线仍是分隔符", () => {
    const blocks = parseMarkdownBlocks("| a |\n| --- |\n| x \\| y |");
    expect(blocks[0]).toMatchObject({ kind: "table", rows: [["x | y"]] });

    const slashes = parseMarkdownBlocks("| a | b |\n| --- | --- |\n| x \\\\| y |");
    // `\\` 是字面反斜杠（留在单元格里），后面的 `|` 仍是分隔符。
    expect(slashes[0]).toMatchObject({ kind: "table", rows: [["x \\", "y"]] });
  });

  it("表格后面的引用/标题/列表不会被当成数据行", () => {
    const blocks = parseMarkdownBlocks(
      "| a | b |\n| --- | --- |\n| 1 | 2 |\n> 引用 | 还有竖线\n- 列表 | 项",
    );
    expect(blocks[0]).toMatchObject({ kind: "table", rows: [["1", "2"]] });
    expect(blocks.slice(1).map((block) => block.kind)).toEqual(["quote", "list"]);
  });

  it("围栏代码块里的竖线不触发表格", () => {
    const blocks = parseMarkdownBlocks("```text\n| a | b |\n| --- | --- |\n```");
    expect(blocks).toEqual([{ kind: "code", lang: "text", code: "| a | b |\n| --- | --- |" }]);
  });

  it("分隔行列数不匹配时不当作表格", () => {
    const blocks = parseMarkdownBlocks("| a | b |\n| --- |\n| 1 | 2 |");
    expect(blocks[0]?.kind).toBe("paragraph");
  });

  it("流式：分隔行还没到时先按段落，到达后变表格", () => {
    expect(parseMarkdownBlocks("| a | b |")[0]?.kind).toBe("paragraph");
    expect(parseMarkdownBlocks("| a | b |\n| --- | --- |")[0]?.kind).toBe("table");
  });

  it("超宽行按表头截断，超量行标注 truncated", () => {
    const wide = parseMarkdownBlocks("| a | b |\n| --- | --- |\n| 1 | 2 | 3 |");
    expect(wide[0]).toMatchObject({ kind: "table", rows: [["1", "2"]] });

    const header = Array.from({ length: 25 }, (_, index) => `h${index}`).join(" | ");
    const separator = Array.from({ length: 25 }, () => "---").join(" | ");
    const many = parseMarkdownBlocks(`| ${header} |\n| ${separator} |`);
    expect(many[0]).toMatchObject({ kind: "table", truncated: true });
  });
});

describe("tokenizeInline", () => {
  it("粗体 / 斜体 / 删除线 / 行内代码 / 链接", () => {
    expect(tokenizeInline("a **b** *c* ~~d~~ `e` [f](https://x.y)")).toEqual([
      { kind: "text", text: "a " },
      { kind: "strong", text: "b" },
      { kind: "text", text: " " },
      { kind: "em", text: "c" },
      { kind: "text", text: " " },
      { kind: "strike", text: "d" },
      { kind: "text", text: " " },
      { kind: "code", text: "e" },
      { kind: "text", text: " " },
      { kind: "link", text: "f", href: "https://x.y" },
    ]);
  });

  it("不安全协议不产生链接 token，文本内容不丢失", () => {
    const tokens = tokenizeInline("[x](javascript:alert(1))");
    expect(tokens.some((token) => token.kind === "link")).toBe(false);
    expect(tokens.map((token) => token.text).join("")).toBe("[x](javascript:alert(1))");
  });

  it("没有标记时原样返回", () => {
    expect(tokenizeInline("plain text")).toEqual([{ kind: "text", text: "plain text" }]);
  });

  it("超长行或过多 token 降级为纯文本（T157）", () => {
    const long = "a".repeat(20_001);
    expect(tokenizeInline(long)).toEqual([{ kind: "text", text: long }]);
    const many = "*a*".repeat(4_500);
    expect(tokenizeInline(many)).toEqual([{ kind: "text", text: many }]);
    // 大量不闭合标记不应死循环/抛错（之前 O(n²)）
    const stars = "*".repeat(10_000);
    expect(tokenizeInline(stars)).toEqual([{ kind: "text", text: stars }]);
  });
});
