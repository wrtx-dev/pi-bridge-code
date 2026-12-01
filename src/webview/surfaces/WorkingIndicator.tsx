/**
 * 运行中的 working 行（T30）：输入框上方提示行左侧的一段。
 *
 * 阶段与开始时间来自 `ChatState.phase` / `runStartedAt`（宿主按事件合成），
 * 这里只做渲染 + 1s 计时；空闲时组件不渲染，也就没有定时器（性能预算 §1.2）。
 */
import { useEffect, useState, type ReactNode } from "react";
import { formatDuration } from "../../shared/format";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";
import { cx } from "../styles/classnames";

export function WorkingIndicator(): ReactNode {
  const t = useT();
  const run = useAppStore((store) => store.state.run);
  const phase = useAppStore((store) => store.state.phase);
  const startedAt = useAppStore((store) => store.state.runStartedAt);
  const running = run === "running" || run === "waiting-user";
  const [now, setNow] = useState(() => Date.now());

  // 只在"运行中且有起点"时每秒 tick 一次；等待回答（runStartedAt 为 null）不需要计时。
  useEffect(() => {
    if (!running || startedAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, startedAt]);

  if (!running) return null;

  const label =
    phase?.kind === "tool"
      ? t("working.tool", { tool: phase.tool })
      : phase?.kind === "compacting"
        ? t("working.compacting")
        : phase?.kind === "retrying"
          ? t("working.retrying", { attempt: phase.attempt, max: phase.maxAttempts })
          : phase?.kind === "waiting"
            ? t("working.waiting")
            : t("working.thinking");

  const elapsed = startedAt === null ? null : formatDuration(Math.max(0, now - startedAt));

  return (
    <span className={cx(styles.working, run === "waiting-user" ? styles.workingWaiting : "")}>
      <span className={styles.workingDot} aria-hidden="true" />
      <span className={styles.workingLabel}>{label}</span>
      {elapsed ? <span className={styles.workingElapsed}>{elapsed}</span> : null}
    </span>
  );
}
