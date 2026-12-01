/**
 * 自动重试条（status-surfaces.md #15）：显示第 N/M 次、倒计时与失败原因。
 *
 * 只在 `state.retry` 存在时渲染；倒计时用 1s 定时器，重试结束立即清理。
 */
import { useEffect, useState, type ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function RetryBar(): ReactNode {
  const retry = useAppStore((store) => store.state.retry);
  const t = useT();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!retry) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [retry]);

  if (!retry) return null;

  const endsAt = retry.startedAt + retry.delayMs;
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));

  return (
    <div className={styles.retryBar} role="status">
      <span className={styles.retryHead}>
        {t("retry.title", { attempt: retry.attempt, max: retry.maxAttempts })}
        {seconds > 0 ? ` · ${t("retry.in", { seconds })}` : ` · ${t("retry.attempting")}`}
      </span>
      <span className={styles.retryError} title={retry.errorMessage}>
        {retry.errorMessage}
      </span>
      <button type="button" className={styles.retryStop} onClick={() => postToHost({ kind: "retry/abort" })}>
        {t("retry.stop")}
      </button>
    </div>
  );
}
