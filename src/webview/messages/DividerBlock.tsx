/**
 * 流内分隔条：压缩 / 中止 / 分支。文案来自归约器给出的 `detail`。
 */
import type { ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import styles from "../styles/app.module.css";

export function DividerBlock({ node }: { node: Extract<MessageNode, { kind: "divider" }> }): ReactNode {
  return (
    <div className={styles.divider}>
      <span>{node.detail ?? node.variant}</span>
    </div>
  );
}
