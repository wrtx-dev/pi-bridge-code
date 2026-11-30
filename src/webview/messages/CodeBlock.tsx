/**
 * 代码块：语言标签 + 复制按钮。高亮按需加载是 M2/M5 的事（ui-and-state.md §5），
 * M1 先用等宽字体，避免为一屏代码引入 200KB 的语法高亮器。
 */
import { useState, type ReactNode } from "react";
import { useT } from "../i18n";
import styles from "../styles/app.module.css";

export function CodeBlock({ code, lang }: { code: string; lang: string }): ReactNode {
  const t = useT();
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板被 CSP/权限拒绝时保持静默，不弹错误打断阅读。
    }
  };

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <span>{lang || "text"}</span>
        <button type="button" className={styles.bannerLink} onClick={() => void copy()}>
          {copied ? t("message.copied") : t("message.copy")}
        </button>
      </div>
      <pre className={styles.codeBody}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
