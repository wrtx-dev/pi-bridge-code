/**
 * toast：`notify` 的浮层（原型 ⑤）。
 * 最多 3 条；`error` 不自动消失；点击可关闭。流内另有一份记录（Transcript）。
 */
import { useEffect, useState, type ReactNode } from "react";
import type { Notice } from "../../shared/protocol";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 8000;

export function Toasts(): ReactNode {
  const notices = useAppStore((store) => store.state.notices);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const visible = notices.filter((notice) => !dismissed.includes(notice.id)).slice(-MAX_VISIBLE);
  if (visible.length === 0) return null;

  const dismiss = (id: string): void => setDismissed((current) => [...current, id]);

  return (
    <div className={styles.toastLayer} aria-live="polite">
      {visible.map((notice) => (
        <Toast key={notice.id} notice={notice} onDismiss={() => dismiss(notice.id)} />
      ))}
    </div>
  );
}

/** 单条 toast：info/warn 自动消失，error 留到用户点掉。 */
function Toast({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }): ReactNode {
  useEffect(() => {
    if (notice.level === "error") return;
    const timer = setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [notice.level, onDismiss]);

  return (
    <div
      className={cx(styles.toast, notice.level === "warn" ? styles.warn : notice.level === "error" ? styles.error : "")}
      role={notice.level === "error" ? "alert" : "status"}
      onClick={onDismiss}
      title="dismiss"
    >
      {notice.text}
    </div>
  );
}
