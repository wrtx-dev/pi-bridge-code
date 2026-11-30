/**
 * 扩展错误 / 协议错误：黄条式内联块，不阻断消息流（rpc-adapter.md §7、§8）。
 */
import type { ReactNode } from "react";
import type { MessageNode } from "../../shared/protocol";
import styles from "../styles/app.module.css";

export function ErrorBlock({ node }: { node: Extract<MessageNode, { kind: "error" }> }): ReactNode {
  return <div className={styles.errorBlock}>{node.text}</div>;
}
