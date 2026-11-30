/**
 * 状态行：上下文占用 · 费用 · token（原型的 ⑥）。
 * 数字来自 `get_session_stats`，由宿主节流刷新；组件只格式化，不计算。
 */
import type { ReactNode } from "react";
import { formatCost, formatPercent, formatTokens } from "../../shared/format";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

export function StatusLine(): ReactNode {
  const stats = useAppStore((store) => store.state.stats);
  const t = useT();
  if (!stats) return null;

  const percent = stats.context?.percent ?? null;
  const percentClass =
    percent !== null && percent >= 90 ? styles.statusDanger : percent !== null && percent >= 70 ? styles.statusWarn : "";

  return (
    <div className={styles.statusLine}>
      <span className={cx(percentClass)}>{t("status.context", { value: formatPercent(percent) })}</span>
      <span>{formatCost(stats.cost)}</span>
      <span>{t("status.tokens", { value: formatTokens(stats.tokens.total) })}</span>
    </div>
  );
}
