/**
 * 轻量 Markdown 解析（白名单，不引入第三方库）。
 *
 * 只识别对话里常见的结构：标题、段落、列表、引用、分隔线、围栏代码块，以及行内的
 * 粗体/斜体/删除线/行内代码/链接。**不解析内联 HTML、不解析图片**（离线安全、无 XSS 面）。
 * 流式期间未闭合的围栏会作为代码块渲染，结束后不会"跳变"。
 */

export type MarkdownBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "hr" };

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "strike"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string };

/** 把 Markdown 文本切成块。 */
export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = input.split("\n");
  let paragraph: string[] = [];
  let code: string[] | null = null;
  let lang = "";
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] | null = null;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    const text = paragraph.join("\n").trim();
    if (text) blocks.push({ kind: "paragraph", text });
    paragraph = [];
  };
  const flushList = (): void => {
    if (!list) return;
    blocks.push({ kind: "list", ordered: list.ordered, items: list.items });
    list = null;
  };
  const flushQuote = (): void => {
    if (!quote) return;
    blocks.push({ kind: "quote", text: quote.join("\n").trim() });
    quote = null;
  };
  const flushAll = (): void => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    const fence = /^\s*```(.*)$/.exec(line);
    if (fence) {
      if (code === null) {
        flushAll();
        code = [];
        lang = (fence[1] ?? "").trim();
      } else {
        blocks.push({ kind: "code", lang, code: code.join("\n") });
        code = null;
        lang = "";
      }
      continue;
    }
    if (code !== null) {
      code.push(line);
      continue;
    }

    if (line.trim().length === 0) {
      flushAll();
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushAll();
      blocks.push({ kind: "heading", level: (heading[1] ?? "#").length, text: (heading[2] ?? "").trim() });
      continue;
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushAll();
      blocks.push({ kind: "hr" });
      continue;
    }

    const quoteMatch = /^\s*>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      flushParagraph();
      flushList();
      quote ??= [];
      quote.push(quoteMatch[1] ?? "");
      continue;
    }
    flushQuote();

    const item = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      flushParagraph();
      const ordered = /\d+\./.test(item[1] ?? "");
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push(item[2] ?? "");
      continue;
    }
    flushList();

    paragraph.push(line);
  }

  if (code !== null) blocks.push({ kind: "code", lang, code: code.join("\n") });
  flushAll();
  return blocks;
}

/** 只允许 http(s) 链接，避免 `javascript:` 之类的协议。 */
function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

/** 把一行文本切成行内 token（粗体/斜体/删除线/代码/链接）。 */
export function tokenizeInline(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let rest = input;

  const patterns: Array<{ kind: InlineToken["kind"]; regex: RegExp; render: (m: RegExpExecArray) => InlineToken }> = [
    { kind: "code", regex: /`([^`]+)`/, render: (m) => ({ kind: "code", text: m[1] ?? "" }) },
    { kind: "strong", regex: /\*\*([^*]+)\*\*/, render: (m) => ({ kind: "strong", text: m[1] ?? "" }) },
    { kind: "strike", regex: /~~([^~]+)~~/, render: (m) => ({ kind: "strike", text: m[1] ?? "" }) },
    { kind: "em", regex: /\*([^*]+)\*/, render: (m) => ({ kind: "em", text: m[1] ?? "" }) },
    {
      kind: "link",
      regex: /\[([^\]]+)\]\(([^)\s]+)\)/,
      render: (m) => ({ kind: "link", text: m[1] ?? "", href: safeHref(m[2] ?? "") ?? "" }),
    },
  ];

  while (rest.length > 0) {
    let best: { index: number; match: RegExpExecArray; pattern: (typeof patterns)[number] } | null = null;
    for (const pattern of patterns) {
      const match = pattern.regex.exec(rest);
      if (!match || match.index < 0) continue;
      if (!best || match.index < best.index) best = { index: match.index, match, pattern };
    }
    if (!best) {
      tokens.push({ kind: "text", text: rest });
      break;
    }
    if (best.index > 0) tokens.push({ kind: "text", text: rest.slice(0, best.index) });
    const token = best.pattern.render(best.match);
    // 不安全协议的链接降级成纯文本。
    tokens.push(token.kind === "link" && token.href === "" ? { kind: "text", text: best.match[0] } : token);
    rest = rest.slice(best.index + best.match[0].length);
  }

  return tokens;
}
