/**
 * 代码块：语言标签 + 复制按钮。高亮按需加载是 M2/M5 的事（ui-and-state.md §5），
 * M1 先用等宽字体，避免为一屏代码引入 200KB 的语法高亮器。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n";
import styles from "../styles/app.module.css";

export function CodeBlock({ code, lang }: { code: string; lang: string }): ReactNode {
  const t = useT();
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 卸载时清定时器，避免对已卸载组件 setState（T183）。
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  /** 重置“已复制/失败”提示，重入时先清上一个定时器。 */
  const flash = (next: "ok" | "failed"): void => {
    setCopied(next);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied("idle"), 1500);
  };

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      flash("ok");
    } catch {
      flash("failed");
    }
  };

  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        <span>{lang || "text"}</span>
        <button type="button" className={styles.bannerLink} onClick={() => void copy()}>
          {copied === "ok" ? t("message.copied") : copied === "failed" ? t("message.copyFailed") : t("message.copy")}
        </button>
      </div>
      <pre className={styles.codeBody}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
