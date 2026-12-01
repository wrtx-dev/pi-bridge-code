/**
 * 用户消息：纯文本 + 图片数量标记。
 *
 * 选区已经以 fenced code block 形式进入文本，不需要再渲染 pill；
 * 图片只显示张数，避免把 base64 塞进 DOM。
 */
import type { ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import { useT } from "../i18n";
import styles from "../styles/app.module.css";

export function UserMessage({ node }: { node: Extract<MessageNode, { kind: "user" }> }): ReactNode {
  const t = useT();
  return (
    <div className={styles.user} title={new Date(node.ts).toLocaleString()}>
      {node.text}
      {node.imageCount ? (
        <div className={styles.userMeta}>{t("message.images", { count: node.imageCount })}</div>
      ) : null}
    </div>
  );
}
