/**
 * 思考块：默认折叠，一行标题。`showThinking=false` 时整个组件不渲染（由上层决定）。
 * thinkingSignature 是不透明字段，永不展示（status-surfaces.md §5）。
 */
import { useState, type ReactNode } from "react";
import { useT } from "../i18n";
import styles from "../styles/app.module.css";

export function ThinkingBlock({ text, done, redacted }: { text: string; done: boolean; redacted?: boolean }): ReactNode {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button type="button" className={styles.thinkingToggle} onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span>{open ? "▾" : "▸"}</span>
        <span>{t("message.thinking")}</span>
        {!done ? <span>…</span> : null}
      </button>
      {open ? <div className={styles.thoughtSignature}>{redacted ? "redacted" : text}</div> : null}
    </div>
  );
}
