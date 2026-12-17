/**
 * 轻量 Markdown 解析（白名单，不引入第三方库）。
 *
 * 只识别对话里常见的结构：标题、段落、列表、引用、分隔线、围栏代码块、GFM 表格，以及行内的
 * 粗体/斜体/删除线/行内代码/链接。**不解析内联 HTML、不解析图片**（离线安全、无 XSS 面）。
 * 流式期间未闭合的围栏会作为代码块渲染，结束后不会"跳变"。
 */

export type MarkdownBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "hr" }
  | {
      kind: "table";
      /** 每列对齐：left / center / right（GFM 分隔行决定）。 */
      align: Array<"left" | "center" | "right">;
      header: string[];
      rows: string[][];
      /** 超出展示上限（行/列）时为 true，界面标注"已截断"。 */
      truncated?: boolean;
    };

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "strike"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string };

/** 表格展示上限：超过后截断并在界面标注（避免 5k 行表把 DOM 拖垮）。 */
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_COLS = 20;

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

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex] ?? "";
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

    // GFM 表格：当前行是表头、下一行是分隔行（| --- | :--: |）。
    if (line.includes("|")) {
      const header = splitTableRow(line);
      const separator = lines[lineIndex + 1];
      const aligns = separator === undefined ? null : parseTableSeparator(separator);
      if (header && aligns && header.length === aligns.length) {
        flushAll();
        const rows: string[][] = [];
        let next = lineIndex + 2;
        let truncated = false;
        while (next < lines.length && (lines[next] ?? "").includes("|")) {
          // 遇到新的块级结构（引用/标题/列表/围栏）就结束表格，别把 `> quote | x` 吃掉。
          if (/^\s*(?:>|#{1,6}\s|[-*+]\s|\d+\.\s|```)/.test(lines[next] ?? "")) break;
          const row = splitTableRow(lines[next] ?? "");
          if (!row) break;
          if (rows.length >= MAX_TABLE_ROWS) {
            truncated = true;
            next += 1;
            continue;
          }
          // 列数不齐时按表头截断/补空，避免渲染出歪掉的表。
          rows.push(header.slice(0, MAX_TABLE_COLS).map((_, index) => row[index] ?? ""));
          next += 1;
        }
        if (header.length > MAX_TABLE_COLS) truncated = true;
        blocks.push({
          kind: "table",
          align: aligns.slice(0, MAX_TABLE_COLS),
          header: header.slice(0, MAX_TABLE_COLS),
          rows,
          ...(truncated ? { truncated: true } : {}),
        });
        lineIndex = next - 1;
        continue;
      }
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

/**
 * 拆一行表格：去掉首尾 `|`，按未转义的 `|` 切分，`\\|` 还原成 `|`。
 *
 * 没有任何 `|` 或内容全空时返回 null（交给段落处理）。
 */
function splitTableRow(line: string): string[] | null {
  let body = line.trim();
  if (!body.includes("|")) return null;
  if (body.startsWith("|")) body = body.slice(1);
  // 结尾的 `|` 只有在未被转义时才当边框去掉（`a \|` 里的竖线属于单元格内容）。
  if (body.endsWith("|")) {
    let backslashes = 0;
    for (let at = body.length - 2; at >= 0 && body[at] === "\\"; at -= 1) backslashes += 1;
    if (backslashes % 2 === 0) body = body.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  for (let at = 0; at < body.length; at += 1) {
    const char = body[at];
    if (char === "\\" && body[at + 1] === "|") {
      current += "|";
      at += 1;
      continue;
    }
    // `\\` 是字面反斜杠：它后面的 `|` 仍是分隔符（GFM 规则）。
    if (char === "\\" && body[at + 1] === "\\") {
      current += "\\";
      at += 1;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells.length > 0 && cells.some((cell) => cell.length > 0) ? cells : null;
}

/** 解析 GFM 分隔行；不合法返回 null（这样普通文本不会被误判成表格）。 */
function parseTableSeparator(line: string): Array<"left" | "center" | "right"> | null {
  if (!line.includes("-") || !line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (!cells || cells.length === 0) return null;
  const align: Array<"left" | "center" | "right"> = [];
  for (const cell of cells) {
    const match = /^(:?)(-{1,})(:?)$/.exec(cell.replace(/\s+/g, ""));
    if (!match) return null;
    const left = match[1] === ":";
    const right = match[3] === ":";
    align.push(left && right ? "center" : right ? "right" : "left");
  }
  return align;
}

/** 只允许 http(s) 链接，避免 `javascript:` 之类的协议。 */
function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

/** 行内解析上限（T157）：超长行 / 过多 token 降级为纯文本，防流式长文本把渲染卡死。 */
const MAX_INLINE_CHARS = 20_000;
const MAX_INLINE_TOKENS = 4_000;

/** 行内模式的粘性正则（按原位匹配，不用每轮重扫剩余整串）。 */
const INLINE_PATTERNS: Array<{
  regex: RegExp;
  render: (match: RegExpExecArray) => InlineToken;
}> = [
  { regex: /`([^`]+)`/y, render: (m) => ({ kind: "code", text: m[1] ?? "" }) },
  { regex: /\*\*([^*]+)\*\*/y, render: (m) => ({ kind: "strong", text: m[1] ?? "" }) },
  { regex: /~~([^~]+)~~/y, render: (m) => ({ kind: "strike", text: m[1] ?? "" }) },
  { regex: /\*([^*]+)\*/y, render: (m) => ({ kind: "em", text: m[1] ?? "" }) },
  {
    regex: /\[([^\]]+)\]\(([^)\s]+)\)/y,
    render: (m) => ({ kind: "link", text: m[1] ?? "", href: safeHref(m[2] ?? "") ?? "" }),
  },
];

/** 当前位置的字符是否可能是某个行内标记的开头。 */
function couldStartInline(char: string): boolean {
  return char === "`" || char === "*" || char === "~" || char === "[";
}

/** 把一行文本切成行内 token（粗体/斜体/删除线/代码/链接）。单遍扫描，O(n)（T157）。 */
export function tokenizeInline(input: string): InlineToken[] {
  // 超长行或 token 过多：整行降级为纯文本（保留内容、不做格式）。
  if (input.length > MAX_INLINE_CHARS) return [{ kind: "text", text: input }];
  const tokens: InlineToken[] = [];
  let textStart = 0;
  let index = 0;
  while (index < input.length) {
    const char = input[index] ?? "";
    if (!couldStartInline(char)) {
      index += 1;
      continue;
    }
    let matched: { token: InlineToken; length: number } | null = null;
    for (const pattern of INLINE_PATTERNS) {
      pattern.regex.lastIndex = index;
      const match = pattern.regex.exec(input);
      if (!match) continue;
      const token = pattern.render(match);
      // 不安全协议的链接降级成纯文本。
      matched = {
        token: token.kind === "link" && token.href === "" ? { kind: "text", text: match[0] } : token,
        length: match[0].length,
      };
      break;
    }
    if (!matched) {
      index += 1;
      continue;
    }
    if (index > textStart) tokens.push({ kind: "text", text: input.slice(textStart, index) });
    tokens.push(matched.token);
    if (tokens.length > MAX_INLINE_TOKENS) return [{ kind: "text", text: input }];
    index += matched.length;
    textStart = index;
  }
  if (textStart < input.length) tokens.push({ kind: "text", text: input.slice(textStart) });
  return tokens;
}
