/**
 * 输入框左上角的状态指示：只有“工作中 / 等待输入”两态。
 *
 * 不再展示阶段、工具名与计时；阶段细节留在工具卡片里（D16）。
 * 空闲时也显示“等待输入”，让输入区始终有明确状态。
 */
import type { ReactNode } from "react";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";

export function WorkingIndicator(): ReactNode {
  const t = useT();
  const run = useAppStore((store) => store.state.run);
  const connection = useAppStore((store) => store.state.connection);

  // 引导页/连接异常时不显示状态，避免“等待输入”掩盖未就绪。
  if (connection !== "ready") return null;

  const busy = run === "running";
  return (
    <span
      className={cx(styles.working, busy ? "" : styles.workingWaiting)}
    >
      <span className={styles.workingDot} aria-hidden="true" />
      <span className={styles.workingLabel}>{t(busy ? "working.busy" : "working.waitingInput")}</span>
    </span>
  );
}
