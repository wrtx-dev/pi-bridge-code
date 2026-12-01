/**
 * 新会话空态（D21）：当前目录的最近会话 + 新建会话 + 输入提示。
 *
 * 只在消息流为空时出现；会话列表由宿主按当前工作目录过滤后放进 ChatState。
 */
import type { ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function EmptyState(): ReactNode {
  const sessions = useAppStore((store) => store.state.recentSessions);
  const t = useT();

  return (
    <div className={styles.emptyState}>
      <div className={styles.emptyTitle}>{t("empty.title")}</div>
      <div className={styles.emptySub}>{t("empty.subtitle")}</div>

      <div className={styles.recentCard}>
        <div className={styles.recentHeader}>{t("empty.recent")}</div>
        {sessions.length === 0 ? (
          <div className={styles.emptyNoSessions}>{t("empty.noSessions")}</div>
        ) : (
          sessions.map((session) => (
            <button
              key={session.file}
              type="button"
              className={styles.recentRow}
              title={session.file}
              onClick={() => postToHost({ kind: "session/open", file: session.file })}
            >
              <span className={styles.recentName}>{session.label}</span>
              <span className={styles.recentMeta}>{session.meta}</span>
              <span className={styles.recentOpen}>{t("empty.open")}</span>
            </button>
          ))
        )}
      </div>

      <div className={styles.emptyActions}>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          onClick={() => postToHost({ kind: "action", action: "new-session" })}
        >
          {t("empty.newSession")}
        </button>
        <span className={styles.emptyTip}>{t("empty.tip")}</span>
      </div>
    </div>
  );
}
