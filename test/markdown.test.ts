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
});
