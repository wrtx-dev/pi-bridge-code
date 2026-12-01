/**
 * 队列条：把**每一条**排队消息都列出来（steering 在前，followUp 在后）。
 *
 * 数据来自 `queue_update`（宿主覆盖式写入），这里不做乐观更新。
 * 行数多时列表内部滚动；单条过长仍用省略号，但 `title` 里是全量文本。
 */
import type { ReactNode } from "react";
import { postToHost } from "../bridge";
import { useT } from "../i18n";
import { useAppStore } from "../state/store";
import styles from "../styles/app.module.css";

/** 一条待发消息：标签 + 原文（保留顺序，用于 ACL 与测试断言）。 */
interface QueueItem {
  kind: "steer" | "followUp";
  text: string;
}

export function QueueBar(): ReactNode {
  const queue = useAppStore((store) => store.state.queue);
  const t = useT();

  const items: QueueItem[] = [
    ...queue.steering.map((text): QueueItem => ({ kind: "steer", text })),
    ...queue.followUp.map((text): QueueItem => ({ kind: "followUp", text })),
  ];
  if (items.length === 0) return null;

  const steerCount = queue.steering.length;
  const followCount = queue.followUp.length;
  const head = [
    steerCount > 0 ? `${t("queue.steer")} ${steerCount}` : null,
    followCount > 0 ? `${t("queue.followUp")} ${followCount}` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <div className={styles.queueBar} aria-label={t("queue.aria")}>
      <div className={styles.queueHead}>
        <span className={styles.queueCount}>{head}</span>
        <button type="button" className={styles.bannerLink} onClick={() => postToHost({ kind: "queue/clear" })}>
          {t("queue.clear")}
        </button>
      </div>
      <div className={styles.queueList}>
        {items.map((item, index) => (
          <div className={styles.queueRow} key={`${item.kind}-${index}`}>
            <span className={styles.queueTag}>{t(item.kind === "steer" ? "queue.steer" : "queue.followUp")}</span>
            <span className={styles.queueText} title={item.text}>
              {item.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
