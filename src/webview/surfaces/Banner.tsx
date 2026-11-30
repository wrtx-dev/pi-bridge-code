/**
 * 横幅：只在进程崩溃时出现（未安装走引导页）。
 * 错误必须可操作：重启 + 看日志，而不是一条消失即忘的 toast（architecture.md §8）。
 */
import type { ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

export function Banner(): ReactNode {
  const state = useAppStore((store) => store.state);
  const t = useT();

  if (state.connection !== "crashed" && state.trusted) return null;

  if (state.connection !== "crashed" && !state.trusted) {
    return (
      <div className={styles.banner} role="status">
        <span className={styles.bannerText}>
          {t("trust.title")} — {t("trust.body")}
        </span>
        <button type="button" className={styles.bannerLink} onClick={() => postToHost({ kind: "action", action: "trust" })}>
          {t("trust.action")}
        </button>
      </div>
    );
  }

  return (
    <div className={cx(styles.banner, styles.error)} role="alert">
      <span className={styles.bannerText}>{t("state.crashed")}</span>
      <button type="button" className={styles.bannerLink} onClick={() => postToHost({ kind: "action", action: "restart" })}>
        {t("error.restart")}
      </button>
      <button type="button" className={styles.bannerLink} onClick={() => postToHost({ kind: "action", action: "open-output" })}>
        {t("error.output")}
      </button>
    </div>
  );
}
