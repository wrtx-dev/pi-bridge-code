/**
 * 队列条：steering / followUp 分组，各显示首条摘要与计数（原型 ⑤）。
 * 数据来自 `queue_update`（宿主覆盖式写入），这里不做乐观更新。
 */
import type { ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

export function QueueBar(): ReactNode {
  const queue = useAppStore((store) => store.state.queue);
  const t = useT();
  const rows = [
    { label: t("queue.steer"), items: queue.steering },
    { label: t("queue.followUp"), items: queue.followUp },
  ].filter((row) => row.items.length > 0);
  if (rows.length === 0) return null;

  return (
    <div className={styles.queueBar} aria-label={t("queue.aria")}>
      {rows.map((row) => (
        <div className={styles.queueRow} key={row.label}>
          <span className={styles.queueTag}>
            {row.label} {row.items.length > 1 ? `+${row.items.length - 1}` : ""}
          </span>
          <span className={styles.queueText}>{row.items[0] ?? ""}</span>
        </div>
      ))}
      <button type="button" className={styles.bannerLink} onClick={() => postToHost({ kind: "queue/clear" })}>
        {t("queue.clear")}
      </button>
    </div>
  );
}
