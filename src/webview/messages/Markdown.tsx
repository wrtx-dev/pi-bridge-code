/**
 * Markdown 渲染（白名单）：块级结构 + 行内标记全部由 React 元素输出，
 * 不用 `dangerouslySetInnerHTML`，也不允许内联 HTML / 远程图片。
 *
 * 解析器在 `markdown-parser.ts`（纯函数、可单测）；这里只负责映射成组件。
 */
import { memo, type ReactNode } from "react";
import { useT } from "../i18n";
import styles from "../styles/app.module.css";
import { postToHost } from "../bridge";
import { CodeBlock } from "./CodeBlock";
import { parseMarkdownBlocks, tokenizeInline, type InlineToken } from "./markdown-parser";

/** 行内 token → React 元素。 */
function Inline({ text }: { text: string }): ReactNode {
  const tokens: InlineToken[] = tokenizeInline(text);
  return (
    <>
      {tokens.map((token, index) => {
        switch (token.kind) {
          case "strong":
            return <strong key={index}>{token.text}</strong>;
          case "em":
            return <em key={index}>{token.text}</em>;
          case "strike":
            return <s key={index}>{token.text}</s>;
          case "code":
            return (
              <code key={index} className={styles.inlineCode}>
                {token.text}
              </code>
            );
          case "link":
            return (
              <a
                key={index}
                className={styles.mdLink}
                href={token.href}
                rel="noreferrer"
                onClick={(event) => {
                  // webview 内直接导航会被 CSP/宿主拦截；交给宿主 openExternal。
                  event.preventDefault();
                  postToHost({ kind: "link/open", url: token.href });
                }}
              >
                {token.text}
              </a>
            );
          default:
            return <span key={index}>{token.text}</span>;
        }
      })}
    </>
  );
}

/** 标题按层级选择字号类（只做 1–3 三档，4–6 复用 3）。 */
function headingClass(level: number): string {
  if (level === 1) return styles.mdH1 ?? "";
  if (level === 2) return styles.mdH2 ?? "";
  return styles.mdH3 ?? "";
}

/**
 * 把一段助手文本渲染成块级 Markdown。
 *
 * memo 按 `text` 比较：流式 delta 只让当前变化的那一段重新解析（R3-2）。
 */
export const Markdown = memo(function Markdown({ text }: { text: string }): ReactNode {
  const t = useT();
  const blocks = parseMarkdownBlocks(text);
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "heading":
            return (
              <div key={index} className={`${styles.mdHeading} ${headingClass(block.level)}`}>
                <Inline text={block.text} />
              </div>
            );
          case "code":
            return <CodeBlock key={index} code={block.code} lang={block.lang} />;
          case "list": {
            const items = block.items.map((item, itemIndex) => (
              <li key={itemIndex}>
                <Inline text={item} />
              </li>
            ));
            return block.ordered ? (
              <ol key={index} className={styles.mdList}>
                {items}
              </ol>
            ) : (
              <ul key={index} className={styles.mdList}>
                {items}
              </ul>
            );
          }
          case "quote":
            return (
              <blockquote key={index} className={styles.mdQuote}>
                <Inline text={block.text} />
              </blockquote>
            );
          case "hr":
            return <hr key={index} className={styles.mdHr} />;
          case "table":
            return (
              <div key={index} className={styles.mdTableWrap}>
                <table className={styles.mdTable}>
                  <thead>
                    <tr>
                      {block.header.map((cell, cellIndex) => (
                        <th key={cellIndex} scope="col" style={{ textAlign: block.align[cellIndex] ?? "left" }}>
                          <Inline text={cell} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} style={{ textAlign: block.align[cellIndex] ?? "left" }}>
                            <Inline text={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {block.truncated ? <div className={styles.mdTableNote}>{t("markdown.tableTruncated")}</div> : null}
              </div>
            );
          default:
            return (
              <div key={index} className={styles.markdownText}>
                <Inline text={block.text} />
              </div>
            );
        }
      })}
    </>
  );
});
