/**
 * toast：`notify` 的浮层（原型 ⑤）。
 * 最多 3 条；`error` 不自动消失；点击可关闭。流内另有一份记录（Transcript）。
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Notice } from "../../shared/protocol";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import { cx } from "../styles/classnames";
import styles from "../styles/app.module.css";

const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 8000;
/** 只记最近 N 条已关闭 id，长会话里不会无限增长。 */
const MAX_DISMISSED = 100;

export function Toasts(): ReactNode {
  const t = useT();
  const notices = useAppStore((store) => store.state.notices);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const active = notices.filter((notice) => !dismissed.includes(notice.id));
  const visible = active.slice(-MAX_VISIBLE);
  const overflow = active.length - visible.length;

  // useCallback：否则父组件每次渲染都换 onDismiss，Toast 的 8s 计时器会被反复重置。
  const dismiss = useCallback((id: string): void => {
    setDismissed((current) => [...current, id].slice(-MAX_DISMISSED));
  }, []);

  if (visible.length === 0) return null;

  // 每条 toast 自带 role=status/alert；外层不再加 aria-live，避免 alert 被降级为 polite（T244 复审）。
  return (
    <div className={styles.toastLayer}>
      {visible.map((notice) => (
        <Toast key={notice.id} notice={notice} onDismiss={dismiss} />
      ))}
      {overflow > 0 ? (
        <span className={styles.toastOverflow}>{t("toast.more", { count: overflow })}</span>
      ) : null}
    </div>
  );
}

/** 单条 toast：info/warn 自动消失，error 留到用户点掉。 */
function Toast({ notice, onDismiss }: { notice: Notice; onDismiss: (id: string) => void }): ReactNode {
  const t = useT();
  useEffect(() => {
    // 只有 transient（一次性确认）自动消失；需要用户注意的通知留到手动关闭。
    if (!notice.transient || notice.level === "error") return;
    const timer = setTimeout(() => onDismiss(notice.id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [notice.id, notice.level, notice.transient, onDismiss]);

  return (
    <div
      className={cx(styles.toast, notice.level === "warn" ? styles.warn : notice.level === "error" ? styles.error : "")}
      role={notice.level === "error" ? "alert" : "status"}
      onClick={() => onDismiss(notice.id)}
      title={t("toast.dismiss")}
    >
      <span>{notice.text}</span>
      <button
        type="button"
        className={styles.toastClose}
        aria-label={t("toast.dismiss")}
        onClick={(event) => {
          event.stopPropagation();
          onDismiss(notice.id);
        }}
      >
        ×
      </button>
    </div>
  );
}
