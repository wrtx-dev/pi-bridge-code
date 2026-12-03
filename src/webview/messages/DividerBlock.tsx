/**
 * 流内分隔条：压缩 / 中止 / 分支 / 裁剪折叠。文案来自归约器给出的 `detail`。
 */
import type { ReactNode } from "react";
import { useT } from "../i18n";
import type { MessageNode } from "../../shared/protocol";
import styles from "../styles/app.module.css";

export function DividerBlock({ node }: { node: Extract<MessageNode, { kind: "divider" }> }): ReactNode {
  const t = useT();
  const text =
    node.variant === "trimmed"
      ? t("transcript.trimmedDivider", { count: Number(node.detail ?? 0) })
      : (node.detail ?? node.variant);
  return (
    <div className={styles.divider}>
      <span>{text}</span>
    </div>
  );
}
