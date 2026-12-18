/**
 * 目标横幅（`/pi-goal`）：条件、轮次、状态与操作。
 *
 * 位置契约：贴在消息流上方，不做模态——目标是一个长期状态，用户要在读对话的同时看到它。
 * 信息量对齐 opencode 的 goal 对话框：objective / rounds / reason 都在这里能读到。
 */
import type { ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

/** 状态 → 样式类；完成/暂停只用边条强调，文字本身已经说明状态（不依赖颜色语义）。 */
function toneClass(status: string): string | undefined {
  if (status === "complete") return styles.goalDone;
  if (status === "paused") return styles.goalPaused;
  return undefined;
}

export function GoalBar(): ReactNode {
  const goal = useAppStore((store) => store.state.goal);
  const t = useT();
  if (!goal) return null;

  const rounds = t("goal.rounds", { rounds: String(goal.rounds), max: String(goal.maxRounds) });
  const status = t(`goal.status.${goal.status}` as Parameters<typeof t>[0]);

  return (
    <div
      className={cx(styles.goalBar, toneClass(goal.status))}
      role="status"
      title={goal.reason ? `${goal.objective}\n${goal.reason}` : goal.objective}
    >
      <span className={styles.goalTag}>{t("goal.label")}</span>
      <span className={styles.goalCondition}>{goal.objective}</span>
      <span className={styles.goalMeta}>
        {status} · {rounds}
      </span>
      {goal.status === "active" ? (
        <button
          type="button"
          className={styles.bannerLink}
          onClick={() => postToHost({ kind: "goal/control", action: "pause" })}
        >
          {t("goal.pause")}
        </button>
      ) : goal.status === "paused" ? (
        <button
          type="button"
          className={styles.bannerLink}
          onClick={() => postToHost({ kind: "goal/control", action: "resume" })}
        >
          {t("goal.resume")}
        </button>
      ) : null}
      <button
        type="button"
        className={styles.bannerLink}
        onClick={() => postToHost({ kind: "goal/control", action: "stop" })}
      >
        {t("goal.stop")}
      </button>
    </div>
  );
}
