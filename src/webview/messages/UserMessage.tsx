/**
 * 用户消息：纯文本 + 时间归属。M1 还没有上下文 pill（那是 M2）。
 */
import type { ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import styles from "../styles/app.module.css";

export function UserMessage({ node }: { node: Extract<MessageNode, { kind: "user" }> }): ReactNode {
  return (
    <div className={styles.user} title={new Date(node.ts).toLocaleString()}>
      {node.text}
    </div>
  );
}
