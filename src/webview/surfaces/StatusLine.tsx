/**
 * 状态行：上下文占用 · 费用 · token（原型的 ⑥）。
 * 数字来自 `get_session_stats`，由宿主节流刷新；组件只格式化，不计算。
 */
import type { ReactNode } from "react";
import { formatContextUsage, formatCost, formatPercent, formatTokens } from "../../shared/format";
import { useT } from "../i18n";
import { postToHost } from "../bridge";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

export function StatusLine(): ReactNode {
  const stats = useAppStore((store) => store.state.stats);
  const statusOpen = useAppStore((store) => store.statusOpen);
  const git = useAppStore((store) => store.state.git);
  const run = useAppStore((store) => store.state.run);
  const chips = useAppStore((store) => store.state.chips);
  const toggleStatus = useAppStore((store) => store.toggleStatus);
  const t = useT();
  // 运行中也要渲染：状态点是运行态的一部分，不能等 stats 到达才出现（T30）。
  if (!stats && !statusOpen && git.revertableFiles === 0 && run === "idle" && chips.length === 0) return null;

  const percent = stats?.context?.percent ?? null;
  const percentClass =
    percent !== null && percent >= 90 ? styles.statusDanger : percent !== null && percent >= 70 ? styles.statusWarn : "";
  const used = stats?.context?.tokens ?? null;
  const window = stats?.context?.contextWindow ?? null;
  // 圆环按百分比画；没有百分比时只画底环。
  const circumference = 2 * Math.PI * 5;
  const dash = percent === null ? 0 : (Math.max(0, Math.min(100, percent)) / 100) * circumference;

  return (
    <div className={styles.statusLine}>
      {run !== "idle" ? (
        <span className={styles.contextUsage}>
          <span
            className={cx(
              styles.dot,
              run === "waiting-user" ? styles.waiting : run === "running" ? styles.running : "",
            )}
          />
          {t(
            run === "running" ? "state.running" : run === "waiting-user" ? "state.waiting" : "state.aborted",
          )}
        </span>
      ) : null}
      {chips.map((chip) => (
        <span key={chip.key} className={styles.chip} title={chip.key}>
          {chip.text}
        </span>
      ))}
      <span
        className={cx(styles.contextUsage, percentClass)}
        title={t("status.context", { value: formatPercent(percent) })}
        aria-label={t("status.context", { value: formatContextUsage(used, window) })}
      >
        <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true" className={styles.contextIcon}>
          <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2" />
          {dash > 0 ? (
            <circle
              cx="7"
              cy="7"
              r="5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${dash} ${circumference}`}
              transform="rotate(-90 7 7)"
            />
          ) : null}
        </svg>
        <span className="tabular-nums">{formatContextUsage(used, window)}</span>
      </span>
      {stats ? (
        <>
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
