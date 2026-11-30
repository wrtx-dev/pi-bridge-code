/**
 * 极简 Markdown：只认围栏代码块，其余按纯文本渲染。
 *
 * 不引入 markdown 库的原因：渲染必须白名单化（ui-and-state.md §5），
 * 而 M1 只需要"代码块 + 保留换行的文本"；React 的文本节点天然不会执行 HTML。
 * TODO(M2): 支持行内代码、链接与标题（仍保持白名单）。
 */
import type { ReactNode } from "react";
import styles from "../styles/app.module.css";
import { CodeBlock } from "./CodeBlock";

export type MarkdownSegment =
  | { type: "text"; text: string }
  | { type: "code"; lang: string; code: string };

/** 按 ``` 围栏切分；未闭合的围栏按代码块渲染，保证流式中途也稳定。 */
export function parseMarkdown(input: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  let textLines: string[] = [];
  let codeLines: string[] | null = null;
  let lang = "";

  const flushText = (): void => {
    if (textLines.length === 0) return;
    const text = textLines.join("\n");
    if (text.trim().length > 0) segments.push({ type: "text", text });
    textLines = [];
  };

  for (const line of input.split("\n")) {
    const match = /^\s*```(.*)$/.exec(line);
    if (match) {
      if (codeLines === null) {
        flushText();
        codeLines = [];
        lang = (match[1] ?? "").trim();
      } else {
        segments.push({ type: "code", lang, code: codeLines.join("\n") });
        codeLines = null;
        lang = "";
      }
      continue;
    }
    if (codeLines) codeLines.push(line);
    else textLines.push(line);
  }

  if (codeLines) segments.push({ type: "code", lang, code: codeLines.join("\n") });
  flushText();
  return segments;
}

/** 文本与代码块渲染；纯文本用 `white-space: pre-wrap` 保留排版。 */
export function Markdown({ text }: { text: string }): ReactNode {
  const segments = parseMarkdown(text);
  return (
    <>
      {segments.map((segment, index) =>
        segment.type === "code" ? (
          <CodeBlock key={`code-${index}`} code={segment.code} lang={segment.lang} />
        ) : (
          <div key={`text-${index}`} className={styles.markdownText}>
            {segment.text}
          </div>
        ),
      )}
    </>
  );
}
