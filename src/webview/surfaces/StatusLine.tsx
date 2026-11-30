/**
 * 状态行：上下文占用 · 费用 · token（原型的 ⑥）。
 * 数字来自 `get_session_stats`，由宿主节流刷新；组件只格式化，不计算。
 */
import type { ReactNode } from "react";
import { formatCost, formatPercent, formatTokens } from "../../shared/format";
import { useT } from "../i18n";
import { postToHost } from "../bridge";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

export function StatusLine(): ReactNode {
  const stats = useAppStore((store) => store.state.stats);
  const statusOpen = useAppStore((store) => store.statusOpen);
  const git = useAppStore((store) => store.state.git);
  const toggleStatus = useAppStore((store) => store.toggleStatus);
  const t = useT();
  if (!stats && !statusOpen && git.revertableFiles === 0) return null;

  const percent = stats?.context?.percent ?? null;
  const percentClass =
    percent !== null && percent >= 90 ? styles.statusDanger : percent !== null && percent >= 70 ? styles.statusWarn : "";

  return (
    <div className={styles.statusLine}>
      {stats ? (
        <>
          <span className={cx(percentClass)}>{t("status.context", { value: formatPercent(percent) })}</span>
          <span>{formatCost(stats.cost)}</span>
          <span>{t("status.tokens", { value: formatTokens(stats.tokens.total) })}</span>
        </>
      ) : (
        <span>—</span>
      )}
      {git.revertableFiles > 0 ? (
        <button
          type="button"
          className={styles.bannerLink}
          disabled={git.isRepo === false}
          title={git.isRepo === false ? t("revert.notGit") : undefined}
          onClick={() => postToHost({ kind: "action", action: "revert" })}
        >
          {t("revert.button", { count: git.revertableFiles })}
        </button>
      ) : null}
      <button
        type="button"
        className={cx(styles.bannerLink, styles.statusToggle)}
        onClick={toggleStatus}
        aria-expanded={statusOpen}
      >
        {t(statusOpen ? "status.hideDetails" : "status.showDetails")}
      </button>
    </div>
  );
}
